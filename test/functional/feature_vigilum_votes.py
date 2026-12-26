#!/usr/bin/env python3
# Copyright (c) 2026-present The Vigilum Core developers
# Distributed under the MIT software license, see the accompanying
# file COPYING or http://www.opensource.org/licenses/mit-license.php.
"""Vote about the cost of a token on Vigilum, with real wallets and nodes.

In this test one block is a day. A vote has 14 blocks to vote and then 7 in which the coins must stay where they are. The
new cost starts after 28 blocks, and the next vote after 40. At many moments, the test counts all votes again from the
blocks alone, with its own code, and compares that with the node.
"""
from decimal import Decimal
import re

from test_framework.authproxy import JSONRPCException
from test_framework.blocktools import add_witness_commitment, create_block, create_coinbase
from test_framework.messages import COIN, tx_from_hex
from test_framework.test_framework import BitcoinTestFramework
from test_framework.util import assert_equal, assert_greater_than, assert_raises_rpc_error

FIRST, INTERVAL, VOTING, COUNT, CHANGE = 221, 40, 14, 21, 28
HONEST = "raw(0020" + "11" * 32 + ")"
ANSWERS = {"halve": 1, "keep": 2, "double": 3}


class VotesTest(BitcoinTestFramework):
    def set_test_params(self):
        self.setup_clean_chain = True
        self.num_nodes = 3
        self.wallet_names = []
        self.noban_tx_relay = True
        self.extra_args = [["-testmldsa", "-testblocksperyear=1000", f"-testfirstvote={FIRST}", "-keypool=20"]] * 3

    def skip_test_if_missing_module(self):
        self.skip_if_no_wallet()

    def mine(self, count=1, node=2):
        """Mine for Alice and Bob in turn, so that they own nearly everything."""
        self.sync_mempools()
        for _ in range(count):
            self.miners.reverse()
            self.generatetodescriptor(self.nodes[node], 1, self.miners[0], sync_fun=self.no_op)
        self.sync_blocks()

    def mine_until(self, height):
        """The next block after this has this height."""
        count = height - 1 - self.nodes[2].getblockcount()
        assert count >= 0, count
        if count > 3:
            for wallet in (self.alice, self.bob):
                self.gather(wallet)
        if count:
            self.mine(count)

    def start_of(self, vote):
        return FIRST + vote * INTERVAL

    def info(self, node=0):
        return self.nodes[node].getvoteinfo()

    def votes(self, node=0):
        vote = self.info(node)["vote"]
        return [vote[a] for a in ANSWERS]

    def ballot_script(self, wallet, vote, answer):
        owner = wallet.getaddressinfo(wallet.getnewaddress())["scriptPubKey"]
        return "05" + vote.to_bytes(4, "little").hex() + f"{ANSWERS.get(answer, answer):02x}" + "75" + owner

    def build(self, wallet, inputs, outputs):
        """A signed transaction. An output is (script in hex, coins)."""
        tx = tx_from_hex(wallet.createrawtransaction([{"txid": i["txid"], "vout": i["vout"]} for i in inputs], [{wallet.getnewaddress(): 1} for _ in outputs]))
        for out, (script, value) in zip(tx.vout, outputs):
            out.scriptPubKey = bytes.fromhex(script)
            out.nValue = int(Decimal(value) * COIN)
        signed = wallet.signrawtransactionwithwallet(tx.serialize().hex())
        assert signed["complete"], signed
        return signed["hex"]

    def coin(self, wallet, largest=False):
        """An ordinary coin that was not used before, the smallest or the largest one."""
        coins = sorted((c for c in wallet.listunspent() if c["txid"] not in self.used and c["amount"] > 1000 and "address" in c), key=lambda c: c["amount"])
        coin = coins[-1 if largest else 0]
        self.used.add(coin["txid"])
        return coin

    def gather(self, wallet):
        """A signature is large, so a transaction can spend about 25 coins. Turn many coins from mining into a few large ones."""
        coins = [c for c in wallet.listunspent() if "address" in c and 1000 < c["amount"] < 20_000]
        for i in range(0, len(coins) - 19, 20):
            plain = wallet.getaddressinfo(wallet.getnewaddress())["scriptPubKey"]
            wallet.sendrawtransaction(self.build(wallet, coins[i:i + 20], [(plain, sum(c["amount"] for c in coins[i:i + 20]) - Decimal("0.01"))]), 0)

    def vote(self, wallet, vote, answer, part=0):
        """Vote with this part of all coins, or with one coin from mining. Returns the ballot."""
        want = (Decimal(part) * self.nodes[0].getsupplyinfo()["circulating"]).quantize(Decimal("0.01"))
        inputs = [self.coin(wallet, largest=want > 0)]
        while sum(c["amount"] for c in inputs) < want + 1:
            inputs.append(self.coin(wallet, largest=True))
        have = sum(c["amount"] for c in inputs) - Decimal("0.01")
        value = want or have
        outputs = [(self.ballot_script(wallet, vote, answer), value)]
        if have > value:
            outputs.append((wallet.getaddressinfo(wallet.getnewaddress())["scriptPubKey"], have - value))
        txid = wallet.sendrawtransaction(self.build(wallet, inputs, outputs), 0)
        ballot = {"txid": txid, "vout": 0}
        wallet.lockunspent(False, [ballot])
        return ballot | {"amount": value}

    def spend(self, wallet, ballot):
        wallet.lockunspent(True, [{"txid": ballot["txid"], "vout": ballot["vout"]}])
        plain = wallet.getaddressinfo(wallet.getnewaddress())["scriptPubKey"]
        return wallet.sendrawtransaction(self.build(wallet, [ballot], [(plain, ballot["amount"] - Decimal("0.01"))]), 0)

    def launch(self, wallet, cost, coin=None):
        """A token that pays this on top of the fee for its size, without asking the wallet what it costs."""
        coin = coin or self.coin(wallet)
        name = b"VGLMT1" + bytes([0]) + (5).to_bytes(8, "little") + b"\x03ICEIce"
        description = "6a" + bytes([len(name)]).hex() + name.hex()
        owner = wallet.getaddressinfo(wallet.getnewaddress())["scriptPubKey"]
        token = None
        size = 0
        for _ in range(3):  # the id and the size are known only once it is built
            script = "28" + (bytes.fromhex(token)[::-1].hex() if token else "00" * 32) + (5).to_bytes(8, "little").hex() + "75" + owner
            raw = self.build(wallet, [coin], [(description, 0), (script, "0.01"), (owner, coin["amount"] - Decimal("0.01") - Decimal(cost) - Decimal(size * 10) / COIN)])
            decoded = self.nodes[0].decoderawtransaction(raw)
            token, size = decoded["vout"][0]["token_launch"]["id"], decoded["vsize"]
        return raw

    def allowed(self, raw, node=0):
        result = self.nodes[node].testmempoolaccept([raw], 0)[0]
        assert result["allowed"] or "bad-txns-fee-below-minimum" in result["reject-reason"], result
        return result["allowed"]

    def block_with(self, raw, node=0):
        """Offer a block with this transaction to a node, without its mempool. Returns the reason if it is refused."""
        node = self.nodes[node]
        tip = node.getbestblockhash()
        value = 1
        while True:
            block = create_block(int(tip, 16), create_coinbase(node.getblockcount() + 1), ntime=node.getblock(tip)["time"] + 1, txlist=[tx_from_hex(raw)])
            block.vtx[0].vout[0].scriptPubKey = bytes.fromhex("0020" + "11" * 32)
            block.vtx[0].vout[0].nValue = value
            add_witness_commitment(block)
            block.solve()
            answer = node.submitblock(block.serialize().hex())
            if answer is None or not answer.startswith("bad-cb-amount-low"):
                return answer
            required = re.search(r"required=(\d+)", answer)
            if not required:  # the reason alone; ask the node for the amount
                try:
                    # The node finds nothing wrong with its own block, so offer that one.
                    return node.submitblock(node.generateblock(HONEST, [raw], called_by_framework=True, submit=False)["hex"])
                except JSONRPCException as e:
                    required = re.search(r"required=(\d+)", e.error["message"])
            value = int(required[1])

    def recount(self, node=0):
        """Follow the rules with the blocks alone, and compare every block with the node."""
        node = self.nodes[node]
        fee = coming = 10 * COIN
        ballots = {}
        shown = [0, 0, 0]
        for height in range(1, node.getblockcount() + 1):
            for tx in node.getblock(node.getblockhash(height), 2)["tx"]:
                for i in tx["vin"]:
                    ballots.pop((i.get("txid"), i.get("vout")), None)
                for o in tx["vout"]:
                    script = bytes.fromhex(o["scriptPubKey"]["hex"])
                    if len(script) == 41 and script[0] == 5:
                        assert_equal(o["ballot"]["vote"], int.from_bytes(script[1:5], "little"))
                        assert_equal(ANSWERS[o["ballot"]["answer"]], script[5])
                        ballots[(tx["txid"], o["n"])] = (height, int.from_bytes(script[1:5], "little"), script[5], int(o["value"] * COIN))
            vote, position = divmod(height - FIRST, INTERVAL)
            if vote >= 0:
                if position < COUNT:
                    start = height - position
                    shown = [sum(value for h, v, a, value in ballots.values() if start <= h < start + VOTING and v == vote and a == answer) for answer in (1, 2, 3)]
                if position == COUNT - 1:
                    self.results[vote] = "nothing"
                    if sum(shown) * 10 >= int(node.getsupplyinfo(height)["circulating"] * COIN):
                        for answer, new in ((1, max(fee // 2, COIN // 100)), (2, fee), (3, min(fee * 2, 10 * COIN))):
                            if shown[answer - 1] * 3 >= sum(shown) * 2:
                                coming = new
                                self.results[vote] = answer
                if position == CHANGE - 1:
                    fee = coming
            info = node.getvoteinfo(height)
            assert_equal((int(info["token_fee"] * COIN), int(info["next_token_fee"] * COIN)), (fee, coming))
            next_vote, next_position = divmod(height + 1 - FIRST, INTERVAL)
            assert_equal([int(info["vote"][a] * COIN) for a in ANSWERS], [0, 0, 0] if next_position == 0 or next_vote < 0 else shown)
            phase = "before" if next_vote < 0 else "voting" if next_position < VOTING else "holding" if next_position < COUNT else "counted" if next_position < CHANGE else "waiting"
            assert_equal((info["phase"], info["vote"]["number"]), (phase, max(next_vote, 0)))
        return self.results

    def run_test(self):
        self.used, self.results = set(), {}
        for i, name in enumerate(("alice", "bob")):
            self.nodes[i].createwallet(name)
        self.alice, self.bob = (n.get_wallet_rpc(w) for n, w in zip(self.nodes, ("alice", "bob")))
        for wallet, node in ((self.alice, self.nodes[0]), (self.bob, self.nodes[1])):
            self.generatetoaddress(node, 55, wallet.getnewaddress(), sync_fun=self.no_op if node is self.nodes[0] else None)
            self.sync_blocks()
        self.miners = [f"raw({w.getaddressinfo(w.getnewaddress())['scriptPubKey']})" for w in (self.alice, self.bob)]
        self.test_before()
        self.test_first_vote()
        self.test_replaced_blocks()
        self.test_more_expensive()
        self.test_no_result()
        self.test_attacks()
        self.test_other_history()
        self.test_restart()
        self.test_wallet()

    def test_before(self):
        self.log.info("Before the first vote, the cost is fixed and votes do not count")
        self.mine_until(FIRST - 12)
        self.mine_until(FIRST - 2)
        info = self.info()
        assert_equal((info["token_fee"], info["next_token_fee"], info["lowest"], info["highest"], info["phase"]), (10, 10, Decimal("0.01"), 10, "before"))
        assert_equal([info["vote"][k] for k in ("number", "start", "voting_ends", "count", "change", "next")], [0, 221, 234, 241, 249, 261])
        self.early = self.vote(self.alice, 0, "double", "0.03")
        self.mine(2)
        assert_equal(self.votes(), [0, 0, 0])

    def test_first_vote(self):
        self.log.info("A vote to halve the cost")
        # In the first block. What came one block too early does not count, also not when it moves.
        first = self.vote(self.alice, 0, "halve", "0.15")
        self.spend(self.alice, self.early)
        wrong = self.vote(self.alice, 1, "double", "0.02")
        self.mine()
        assert_equal(self.votes(), [first["amount"], 0, 0])
        assert_greater_than(first["amount"], self.info()["vote"]["needed"])
        # Bob votes against it, and changes his mind.
        against = self.vote(self.bob, 0, "double", "0.12")
        self.mine()
        assert_equal(self.votes(), [first["amount"], 0, against["amount"]])
        self.bob.lockunspent(True, [{"txid": against["txid"], "vout": 0}])
        changed = self.build(self.bob, [against], [(self.ballot_script(self.bob, 0, "halve"), 100), (self.ballot_script(self.bob, 0, "keep"), against["amount"] - Decimal("100.01"))])
        self.bob.sendrawtransaction(changed, 0)
        self.mine()
        assert_equal(self.votes(), [first["amount"] + 100, against["amount"] - Decimal("100.01"), 0])
        rest = {"txid": self.nodes[1].decoderawtransaction(changed)["txid"], "vout": 1, "amount": against["amount"] - Decimal("100.01")}
        self.bob.lockunspent(False, [{"txid": rest["txid"], "vout": n} for n in (0, 1)])
        # Voted and spent in the same block
        self.spend(self.bob, self.vote(self.bob, 0, "keep"))
        self.mine()
        assert_equal(self.votes(), [first["amount"] + 100, rest["amount"], 0])
        # In the last block that counts, and one later
        self.mine_until(FIRST + VOTING - 1)
        last = self.vote(self.alice, 0, "halve")
        self.mine()
        with_last = self.votes()
        assert_equal(with_last, [first["amount"] + 100 + last["amount"], rest["amount"], 0])
        assert_equal(self.info()["phase"], "holding")
        self.vote(self.bob, 0, "keep", "0.02")
        self.mine()
        assert_equal(self.votes(), with_last)
        # Coins that move while they should stay take their vote with them, up to the last block before the count.
        self.spend(self.alice, last)
        self.mine_until(FIRST + COUNT - 1)
        assert_equal(self.votes(), [first["amount"] + 100, rest["amount"], 0])
        self.spend(self.bob, rest)
        self.mine()
        assert_equal(self.votes(), [first["amount"] + 100, 0, 0])
        info = self.info()
        assert_equal((info["token_fee"], info["next_token_fee"], info["phase"]), (10, 5, "counted"))
        # After that, everybody can do what they like with their coins.
        self.spend(self.alice, first)
        self.spend(self.alice, wrong)
        self.mine()
        assert_equal(self.votes(), [first["amount"] + 100, 0, 0])

        self.log.info("The new cost starts exactly at the right block, for the mempool, for blocks and for the wallet")
        cheap = self.launch(self.alice, 5)
        self.mine_until(FIRST + CHANGE - 1)
        assert_equal(self.allowed(cheap), False)
        assert_equal(self.block_with(cheap), "bad-txns-fee-below-minimum")
        self.mine()
        assert_equal(self.info()["token_fee"], 5)
        assert_equal(self.info()["phase"], "waiting")
        assert_equal(self.allowed(cheap), True)
        too_cheap = self.launch(self.bob, Decimal("4.99999999"))
        assert_equal(self.allowed(too_cheap), False)
        assert_equal(self.block_with(too_cheap), "bad-txns-fee-below-minimum")
        pot = self.nodes[0].getsupplyinfo()["pot"]
        assert_equal(self.block_with(cheap), None)
        self.sync_blocks()
        added = self.nodes[0].getsupplyinfo()["pot"] - pot
        assert 5 < added < Decimal("5.01"), added
        txid = self.bob.createtoken("SNOW", "Snow", 5, 0)["txid"]
        fee = -self.bob.gettransaction(txid)["fee"]
        assert 5 < fee < Decimal("5.01"), fee
        # Whoever pays the old cost pays too much, and the miner gets that.
        self.nodes[0].sendrawtransaction(self.launch(self.alice, 10), 0)
        self.mine()
        assert_equal(self.recount(), {0: 1})

    def test_replaced_blocks(self):
        self.log.info("Replaced blocks take their votes with them, also over the count and the change")
        node = self.nodes[0]
        expected = [node.getvoteinfo(h) for h in range(1, node.getblockcount() + 1)]
        tip = node.getbestblockhash()
        for back in (FIRST + CHANGE, FIRST + CHANGE - 1, FIRST + COUNT - 1, FIRST + 3, FIRST):
            self.disconnect_nodes(0, 1)
            self.disconnect_nodes(1, 2)
            old = node.getblockhash(back)
            # A launch that waits no longer pays enough once the block that starts the new cost is gone.
            waiting = node.sendrawtransaction(self.launch(self.alice, 5), 0) if back < FIRST + CHANGE else None
            node.invalidateblock(old)
            assert waiting not in node.getrawmempool()
            assert_equal(node.getvoteinfo(), expected[back - 2])
            # Whatever is left in the mempool must be good for the next block.
            node.generatetodescriptor(1, HONEST, called_by_framework=True)
            node.reconsiderblock(old)
            assert_equal(node.getbestblockhash(), tip)
            assert_equal([node.getvoteinfo(h) for h in range(1, node.getblockcount() + 1)], expected)
            self.connect_nodes(0, 1)
            self.connect_nodes(1, 2)
        self.sync_all()

    def test_more_expensive(self):
        self.log.info("A vote to double the cost: what still pays the old cost leaves the mempool")
        self.mine_until(self.start_of(1))
        assert_equal(self.info()["phase"], "voting")
        # Coins of the last vote do not count again. Only a new ballot does.
        self.mine()
        assert_equal(self.votes(), [0, 0, 0])
        ballot = self.vote(self.bob, 1, "double", "0.15")
        self.mine_until(self.start_of(1) + CHANGE - 1)
        assert_equal((self.info()["token_fee"], self.info()["next_token_fee"]), (5, 10))
        # Two launches wait: one of them and what depends on it cannot be mined any more.
        enough, not_enough = (self.nodes[0].sendrawtransaction(self.launch(self.alice, cost), 0) for cost in (10, 5))
        out = self.nodes[0].decoderawtransaction(self.nodes[0].getrawtransaction(not_enough))["vout"][2]
        plain = self.alice.getaddressinfo(self.alice.getnewaddress())["scriptPubKey"]
        child = self.nodes[0].sendrawtransaction(self.build(self.alice, [{"txid": not_enough, "vout": 2}], [(plain, out["value"] - Decimal("0.01"))]), 0)
        self.sync_mempools()
        assert_equal(set(self.nodes[2].getrawmempool()), {enough, not_enough, child})
        # This block is made by hand and has none of them.
        block = self.nodes[2].generateblock(HONEST, [], called_by_framework=True)["hash"]
        self.sync_blocks()
        for node in self.nodes:
            assert_equal(node.getrawmempool(), [enough])
        assert_equal(self.info()["token_fee"], 10)
        # Back before the change, the cheap one is good again. And after it, it goes once more.
        node = self.nodes[2]
        node.invalidateblock(block)
        assert_equal(node.getvoteinfo()["token_fee"], 5)
        cheap = self.launch(self.alice, 5)
        cheap_id = node.sendrawtransaction(cheap, 0)
        assert cheap_id in node.getrawmempool()
        node.reconsiderblock(block)
        assert_equal(node.getrawmempool(), [enough])
        self.mine()
        self.spend(self.bob, ballot)
        assert_equal(self.recount(), {0: 1, 1: 3})

    def test_no_result(self):
        self.log.info("Too few votes, or no majority: nothing changes")
        self.mine_until(self.start_of(2))
        self.vote(self.alice, 2, "halve")
        self.mine_until(self.start_of(2) + CHANGE)
        assert_greater_than(self.info()["vote"]["needed"], self.votes()[0])
        assert_equal((self.info()["token_fee"], self.recount()[2]), (10, "nothing"))
        self.mine_until(self.start_of(3))
        # Here it is about 11 against 9.
        halves = [self.vote(self.alice, 3, "halve", "0.11"), self.vote(self.bob, 3, "keep", "0.09")]
        self.mine_until(self.start_of(3) + CHANGE)
        assert_greater_than(sum(self.votes()), self.info()["vote"]["needed"])
        assert_equal((self.info()["token_fee"], self.recount()[3]), (10, "nothing"))
        for wallet, ballot in zip((self.alice, self.bob), halves):
            self.spend(wallet, ballot)
        self.mine_until(self.start_of(4))

    def test_attacks(self):
        self.log.info("Ballots that are wrong, stolen or made by a miner")
        node = self.nodes[0]
        ballot = self.vote(self.alice, 4, "halve", "0.12")
        self.mine()
        counted = self.votes()
        assert_equal(counted, [ballot["amount"], 0, 0])
        cash = self.coin(self.bob)
        good = self.ballot_script(self.bob, 4, "keep")
        for script in (self.ballot_script(self.bob, 4, 0), self.ballot_script(self.bob, 4, 4), self.ballot_script(self.bob, 4, 255), self.ballot_script(self.bob, 2**31, 1),
                       "06" + good[2:12] + "0075" + good[14:], good + "51", good[:-2], good[:12] + "61" + good[14:]):
            raw = self.build(self.bob, [cash], [(script, cash["amount"] - Decimal("0.01"))])
            reason = node.testmempoolaccept([raw], 0)[0]["reject-reason"]
            assert "bad-txns-output-type" in reason or reason == "scriptpubkey", reason  # the mempool can stop at the form
            assert_equal(self.block_with(raw), "bad-txns-output-type")
        # Bob signs for the ballot of Alice.
        prev = self.nodes[0].getrawtransaction(ballot["txid"], 1, node.getblockhash(node.getblockcount()))["vout"][0]
        tx = tx_from_hex(self.build(self.alice, [ballot], [(good, ballot["amount"] - Decimal("0.01"))]))
        real = tx.wit.vtxinwit[0].scriptWitness.stack
        tx.wit.vtxinwit = []
        stolen = self.bob.signrawtransactionwithwallet(tx.serialize().hex(), [{"txid": ballot["txid"], "vout": 0, "scriptPubKey": prev["scriptPubKey"]["hex"], "amount": ballot["amount"], "witnessScript": real[-1].hex()}])
        assert_equal(stolen["complete"], False)
        assert node.testmempoolaccept([stolen["hex"]], 0)[0]["allowed"] is False
        assert self.block_with(stolen["hex"]) is not None
        # A real signature of Alice cannot be used for another answer.
        moved = tx_from_hex(self.build(self.alice, [ballot], [(good, ballot["amount"] - Decimal("0.01"))]))
        script = bytearray(moved.vout[0].scriptPubKey)
        script[5] = 3
        moved.vout[0].scriptPubKey = bytes(script)
        assert node.testmempoolaccept([moved.serialize().hex()], 0)[0]["allowed"] is False
        assert self.block_with(moved.serialize().hex()) is not None
        assert_equal(self.votes(), counted)
        # A miner votes with new coins, which cannot be spent yet. They are coins like all others.
        script = self.ballot_script(self.bob, 4, "keep")
        self.generatetodescriptor(self.nodes[2], 2, f"raw({script})")
        reward = self.nodes[2].getblock(self.nodes[2].getbestblockhash(), 2)["tx"][0]["vout"][0]["value"]
        assert_equal(self.votes(), [ballot["amount"], reward * 2, 0])
        self.mine()
        # Many ballots in one block, with nothing in some of them
        coin = self.coin(self.bob)
        each = (coin["amount"] - 1) // 200
        outputs = [(self.ballot_script(self.bob, 4 + (n % 5 == 0), "keep"), each if n % 7 else 0) for n in range(200)]
        raw = self.build(self.bob, [coin], outputs + [(self.bob.getaddressinfo(self.bob.getnewaddress())["scriptPubKey"], coin["amount"] - 1 - each * 200)])
        assert_equal(self.block_with(raw), None)
        self.sync_blocks()
        assert_equal(self.votes()[1], reward * 2 + sum(value for n, (_, value) in enumerate(outputs) if n % 5))
        self.recount()

    def test_other_history(self):
        self.log.info("Two groups of nodes with other votes: afterwards they agree about everything")
        self.mine_until(self.start_of(5))
        assert_equal(self.recount()[4], 1)  # Alice had two thirds
        self.disconnect_nodes(1, 2)
        self.disconnect_nodes(0, 1)
        halve = self.vote(self.alice, 5, "halve", "0.13")
        self.vote(self.bob, 5, "keep", "0.13")
        # On the side of Alice the cost goes down. Bob's side has a longer chain, and there it stays.
        self.generatetodescriptor(self.nodes[0], CHANGE, HONEST, sync_fun=self.no_op)
        self.generatetodescriptor(self.nodes[1], CHANGE + 2, HONEST, sync_fun=self.no_op)
        assert_equal((self.info(0)["token_fee"], self.info(1)["token_fee"]), (Decimal("2.5"), 5))
        cheap = self.nodes[0].sendrawtransaction(self.launch(self.alice, Decimal("2.5")), 0)
        self.nodes[0].generatetodescriptor(1, HONEST, called_by_framework=True)
        assert_equal(self.nodes[0].getrawmempool(), [])
        self.connect_nodes(0, 1)
        self.connect_nodes(1, 2)
        self.sync_blocks()
        assert_equal([n.getvoteinfo()["token_fee"] for n in self.nodes], [5] * 3)
        # The ballot of Alice is valid as a payment, but it came too late here. Her launch does not pay enough.
        assert_equal(cheap in self.nodes[0].getrawmempool(), False)
        assert halve["txid"] in self.nodes[0].getrawmempool()
        self.connect_nodes(0, 2)
        self.generatetodescriptor(self.nodes[0], 1, HONEST)  # only this node has the ballot
        assert_equal(self.nodes[0].getrawmempool(), [])
        assert_equal(self.votes()[0], 0)
        assert_equal(len({str(n.getvoteinfo()) for n in self.nodes}), 1)
        self.recount()

    def test_restart(self):
        self.log.info("The count survives a restart, a crash and a complete new check of the chain, in the middle of a vote")
        self.mine_until(self.start_of(6))
        ballot = self.vote(self.alice, 6, "halve", "0.12")
        self.mine(3)
        node = self.nodes[0]
        expected = [node.getvoteinfo(h) for h in range(1, node.getblockcount() + 1)]
        for args in ([], ["-reindex-chainstate"], ["-reindex"]):
            self.restart_node(0, extra_args=self.extra_args[0] + args)
            self.wait_until(lambda: node.getblockcount() == len(expected))
            assert_equal([node.getvoteinfo(h) for h in range(1, node.getblockcount() + 1)], expected)
        assert_equal(node.verifychain(4, 0), True)
        node.kill_process()
        self.start_node(0)
        if "alice" not in node.listwallets():
            node.loadwallet("alice")
        self.alice = node.get_wallet_rpc("alice")
        self.alice.lockunspent(False, [{"txid": ballot["txid"], "vout": 0}])
        self.connect_nodes(0, 1)
        self.connect_nodes(0, 2)
        self.sync_blocks()
        assert_equal(node.getvoteinfo(), expected[-1])
        # The ballot from before the restart still counts, and can still be taken back.
        assert_equal(self.votes()[0], ballot["amount"])
        self.spend(self.alice, ballot)
        self.mine()
        assert_equal(self.votes()[0], 0)
        self.recount()

        assert_raises_rpc_error(-8, "after current tip", node.getvoteinfo, 100_000)

    def test_wallet(self):
        self.log.info("Vote with the wallet")
        alice, bob, node = self.alice, self.bob, self.nodes[0]
        number = (node.getblockcount() - FIRST) // INTERVAL + 1
        self.mine_until(self.start_of(number) - 1)
        assert_raises_rpc_error(-1, f"starts at block {self.start_of(number)}", alice.vote, "halve", 100)
        self.mine_until(self.start_of(number))
        for args in (("yes", 1), ("halve",), ("withdraw", 1), ("halve", "0.0001"), ("halve", 0)):
            assert_raises_rpc_error(None, None, alice.vote, *args)
        assert_raises_rpc_error(-6, "does not have so many coins", alice.vote, "halve", 40_000_000)
        assert_raises_rpc_error(-4, "no votes to take back", alice.vote, "withdraw")
        assert_equal(node.getrawmempool(), [])
        result = alice.vote("halve", "12345.678")
        assert_equal((result["vote"], result["amount"], len(result["txids"])), (number, Decimal("12345.678"), 1))
        assert_raises_rpc_error(-4, "cannot be changed", alice.bumpfee, result["txids"][0])
        self.mine()
        assert_equal(self.votes(), [Decimal("12345.678"), 0, 0])
        # Other payments leave the vote alone, even if they need nearly everything else.
        spendable = sum(c["amount"] for c in alice.listunspent()) - Decimal("12345.678")
        assert_raises_rpc_error(-6, None, alice.sendtoaddress, bob.getnewaddress(), spendable + 1)
        alice.sendtoaddress(bob.getnewaddress(), 5)
        alice.createtoken("VOTE", "Vote", 1, 0)
        self.mine()
        assert_equal(self.votes(), [Decimal("12345.678"), 0, 0])
        # Another answer replaces the first one, also if it is not in a block yet.
        alice.vote("double", 500)
        alice.vote("keep", 700)
        self.mine()
        assert_equal(self.votes(), [0, 700, 0])
        # Many coins need several transactions.
        many = sum(c["amount"] for c in bob.listunspent()) - 100
        result = bob.vote("double", many)
        assert_greater_than(len(result["txids"]), 1)
        assert_greater_than(Decimal("0.001"), abs(many - result["amount"]))
        self.mine()
        assert_equal(self.votes(), [0, 700, result["amount"]])
        assert_equal(alice.vote("withdraw")["amount"], 0)
        self.mine()
        assert_equal(self.votes(), [0, 0, result["amount"]])
        # Too late to vote, but not to take it back.
        self.mine(self.start_of(number) + VOTING - 1 - node.getblockcount())
        assert_equal(self.info()["phase"], "holding")
        assert_raises_rpc_error(-1, "no vote open", bob.vote, "halve", 1)
        bob.vote("withdraw")
        self.mine()
        assert_equal(self.votes(), [0, 0, 0])
        alice.unloadwallet()
        self.recount()
        self.stop_node(1)
        self.nodes[1].assert_start_raises_init_error(["-testfirstvote=5"], "Error: -testfirstvote must be between 1 and 1000000, and needs -testblocksperyear and -testmldsa.")


if __name__ == "__main__":
    VotesTest(__file__).main()
