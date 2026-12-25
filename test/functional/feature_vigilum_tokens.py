#!/usr/bin/env python3
# Copyright (c) 2026-present The Vigilum Core developers
# Distributed under the MIT software license, see the accompanying
# file COPYING or http://www.opensource.org/licenses/mit-license.php.
"""Launch, send, trade and steal tokens on Vigilum, with real wallets and nodes."""
from decimal import Decimal
import re

from test_framework.authproxy import JSONRPCException
from test_framework.blocktools import add_witness_commitment, create_block, create_coinbase
from test_framework.messages import COIN, tx_from_hex
from test_framework.test_framework import BitcoinTestFramework
from test_framework.util import assert_equal, assert_greater_than, assert_raises_rpc_error

HONEST = "raw(0020" + "11" * 32 + ")"
LAUNCH_FEE = 10
SUPPLY = 1_000_000


class TokensTest(BitcoinTestFramework):
    def set_test_params(self):
        self.setup_clean_chain = True
        self.num_nodes = 3
        self.wallet_names = []
        self.noban_tx_relay = True
        self.extra_args = [["-testmldsa", "-testblocksperyear=1000", "-keypool=20"]] * 3

    def skip_test_if_missing_module(self):
        self.skip_if_no_wallet()

    def mine(self, count=1, node=2):
        self.sync_mempools()
        return self.generatetodescriptor(self.nodes[node], count, HONEST)

    def units(self, wallet, token):
        return sum(int(t["units"]) for t in wallet.listtokens() if t["token"] == token)

    def token_vout(self, txid):
        return next(o["n"] for o in self.alice.gettransaction(txid, True, True)["decoded"]["vout"] if "token" in o)

    def token_script(self, token, units, address):
        owner = self.nodes[0].validateaddress(address)["scriptPubKey"]
        return "28" + bytes.fromhex(token)[::-1].hex() + units.to_bytes(8, "little").hex() + "75" + owner

    def token_coins(self, wallet, token):
        """All outputs with this token that the wallet can spend."""
        found = [t["coins"] for t in wallet.listtokens() if t["token"] == token]
        return [{"txid": c["txid"], "vout": c["vout"]} for c in found[0]] if found else []

    def build(self, wallet, inputs, outputs, *, sign=True):
        """A signed transaction. An output is (script in hex, coins)."""
        tx = tx_from_hex(wallet.createrawtransaction(inputs, [{wallet.getnewaddress(): 1} for _ in outputs]))
        for out, (script, value) in zip(tx.vout, outputs):
            out.scriptPubKey = bytes.fromhex(script)
            out.nValue = int(Decimal(value) * COIN)
        if not sign:
            return tx.serialize().hex()
        signed = wallet.signrawtransactionwithwallet(tx.serialize().hex())
        assert signed["complete"], signed
        return signed["hex"]

    def refused(self, raw, reason="bad-txns-tokens"):
        """Neither the mempool nor a block accepts this transaction."""
        node = self.nodes[0]
        result = node.testmempoolaccept([raw], 0)[0]
        assert_equal(result["allowed"], False)
        assert reason in result["reject-reason"], result
        tip = node.getbestblockhash()
        try:
            node.generateblock(HONEST, [raw], called_by_framework=True)
            raise AssertionError("The block was accepted")
        except JSONRPCException as e:
            answer = e.error["message"]
        if "bad-cb-amount-low" in answer:
            # The signatures are checked last. So first give the miner exactly the fees that it must take.
            block = create_block(int(tip, 16), create_coinbase(node.getblockcount() + 1), ntime=node.getblock(tip)["time"] + 1, txlist=[tx_from_hex(raw)])
            block.vtx[0].vout[0].scriptPubKey = bytes.fromhex("0020" + "11" * 32)
            block.vtx[0].vout[0].nValue = int(re.search(r"required=(\d+)", answer)[1])
            add_witness_commitment(block)
            block.solve()
            answer = node.submitblock(block.serialize().hex())
        assert reason in answer, answer
        assert_equal(node.getbestblockhash(), tip)

    def run_test(self):
        for i, name in enumerate(("alice", "bob")):
            self.nodes[i].createwallet(name)
        self.alice, self.bob = (n.get_wallet_rpc(w) for n, w in zip(self.nodes, ("alice", "bob")))
        self.generatetoaddress(self.nodes[0], 5, self.alice.getnewaddress())
        self.generatetoaddress(self.nodes[1], 5, self.bob.getnewaddress())
        self.mine(100)
        self.test_launch()
        self.test_send()
        self.test_attacks()
        self.test_coins_stay_apart()
        self.test_trade()
        self.test_reorganization()
        self.test_restore()

    def test_launch(self):
        self.log.info("Launch a token")
        for args in (("ice", "Ice", 1), ("ICE", "", 1), ("ICE", "\u0406ce", 1), ("ICE", "Ice", 0), ("ICE", "Ice", 1, 9), ("ICE", "Ice", 10**11, 8), ("TOOLONGSYMB", "Ice", 1)):
            assert_raises_rpc_error(-8, None, self.alice.createtoken, *args)
        pot = self.nodes[0].getsupplyinfo()["pot"]
        before = self.alice.getbalance()
        launch = self.alice.createtoken("ICE", "Ice token", SUPPLY, 2)
        self.ice = launch["token"]
        fee = -self.alice.gettransaction(launch["txid"])["fee"]
        assert_greater_than(fee, LAUNCH_FEE)
        assert_greater_than(LAUNCH_FEE + Decimal("0.01"), fee)
        # The mempool of another node accepts it too, and the cost goes to the pot and not to the miner.
        self.mine()
        assert_greater_than(self.nodes[1].getsupplyinfo()["pot"], pot + LAUNCH_FEE - Decimal("0.001"))
        mine = self.alice.listtokens()
        assert_equal(mine[0].pop("coins"), [{"txid": launch["txid"], "vout": self.token_vout(launch["txid"]), "units": str(SUPPLY * 100)}])
        assert_equal(mine, [{"token": self.ice, "units": str(SUPPLY * 100), "pending": "0", "symbol": "ICE", "name": "Ice token", "decimals": 2}])
        assert_greater_than(Decimal("0.001"), before - fee - self.alice.getbalance())

        tx = self.nodes[2].getrawtransaction(launch["txid"], 1, self.nodes[2].getbestblockhash())
        described = [o["token_launch"] for o in tx["vout"] if "token_launch" in o]
        assert_equal(described, [{"id": self.ice, "symbol": "ICE", "name": "Ice token", "decimals": 2, "supply": str(SUPPLY * 100)}])
        out = next(o for o in tx["vout"] if "token" in o)
        assert_equal((out["token"]["id"], out["token"]["units"]), (self.ice, str(SUPPLY * 100)))
        assert "address" not in out["scriptPubKey"]
        self.launch_tx = launch["txid"]

        # Everybody can use the same name, but the id is different.
        copy = self.bob.createtoken("ICE", "Ice token", 5, 0)["token"]
        assert copy != self.ice
        self.fake = copy
        self.mine()

    def test_send(self):
        self.log.info("Send tokens, with change")
        address = self.bob.getnewaddress()
        txid = self.alice.sendtoken(address, self.ice, 12_345)
        self.sync_mempools()
        assert_equal(next(t for t in self.bob.listtokens() if t["token"] == self.ice)["pending"], "12345")
        assert_equal(self.units(self.bob, self.ice), 0)
        assert_raises_rpc_error(-6, "only 0 units", self.bob.sendtoken, address, self.ice, 1)
        # Alice can go on at once with her change.
        self.alice.sendtoken(address, self.ice, 5)
        self.mine()
        assert_equal(self.units(self.bob, self.ice), 12_350)
        assert_equal(self.units(self.alice, self.ice), SUPPLY * 100 - 12_350)
        assert_equal(self.nodes[2].getrawtransaction(txid, 1, self.nodes[2].getblockhash(self.nodes[2].getblockcount()))["confirmations"], 1)
        # From two coins at once, without change.
        self.bob.sendtoken(self.alice.getnewaddress(), self.ice, 12_350)
        self.mine()
        assert_equal(self.units(self.bob, self.ice), 0)
        assert_equal(self.units(self.alice, self.ice), SUPPLY * 100)

        assert_raises_rpc_error(-6, "can spend only", self.alice.sendtoken, address, self.ice, SUPPLY * 100 + 1)
        assert_raises_rpc_error(-8, "at least 1", self.alice.sendtoken, address, self.ice, 0)
        assert_raises_rpc_error(-5, "Invalid Vigilum address", self.alice.sendtoken, "nonsense", self.ice, 1)
        self.alice.sendtoken(address, self.ice, 1000)
        txid = self.alice.sendtoken(address, self.ice, 1000)
        assert_raises_rpc_error(-4, "cannot be changed", self.alice.bumpfee, txid)
        self.mine()

    def test_attacks(self):
        self.log.info("Try to make, lose and steal tokens")
        alice, ice = self.alice, self.ice
        coin = self.token_coins(alice, ice)[0]
        have = int(self.nodes[0].getrawtransaction(coin["txid"], 1, self.find_block(coin["txid"]))["vout"][coin["vout"]]["token"]["units"])
        pay = [c for c in alice.listunspent() if c["amount"] > 20]
        cash = {"txid": pay[0]["txid"], "vout": pay[0]["vout"]}
        address = alice.getnewaddress()
        plain = alice.getaddressinfo(address)["scriptPubKey"]

        def holds(units, token=ice):
            return self.token_script(token, units, address), "0.01"

        assert_equal(self.nodes[0].testmempoolaccept([self.build(alice, [coin, cash], [holds(have)])], 0)[0]["allowed"], True)
        for outputs in ([holds(have + 1)], [holds(have), holds(1)], [holds(have - 1)], [(plain, "0.01")], [holds(have, "ab" * 32)], [holds(have), holds(1, self.fake)]):
            self.refused(self.build(alice, [coin, cash], outputs))
        self.refused(self.build(alice, [cash], [holds(1)]))
        for units in (0, 10**18 + 1, 2**63, 2**64 - 1):
            self.refused(self.build(alice, [coin, cash], [holds(have), holds(units)]), "bad-txns-output-type")
        # Amounts that together are more than 64 bits can hold.
        self.refused(self.build(alice, [coin, cash], [holds(10**18)] * 19 + [holds(have)]))

        # A second launch with the same coins as the first is the only way to the same id, and those are spent.
        old = tx_from_hex(alice.gettransaction(self.launch_tx)["hex"])
        self.refused(old.serialize().hex(), "")

        # A launch with one unit too many, without paying, or twice.
        description = next(o.scriptPubKey for o in old.vout if o.scriptPubKey[0] == 0x6a).hex()
        draft = self.build(alice, [cash], [(description, 0), holds(SUPPLY * 100), (plain, "0.5")])
        new_id = self.nodes[0].decoderawtransaction(draft)["vout"][0]["token_launch"]["id"]
        good = [(description, 0), holds(SUPPLY * 100, new_id), (plain, "0.5")]
        assert_equal(self.nodes[0].testmempoolaccept([self.build(alice, [cash], good)], 0)[0]["allowed"], True)
        self.refused(draft)
        self.refused(self.build(alice, [cash], [(description, 0), holds(SUPPLY * 100 + 1, new_id), (plain, "0.5")]))
        self.refused(self.build(alice, [cash], [(description, 0), (plain, "0.5")]))
        self.refused(self.build(alice, [cash], [(description, 0), (description, 0), holds(SUPPLY * 100, new_id)]))
        self.refused(self.build(alice, [cash], [holds(SUPPLY * 100, new_id), (plain, "0.5")]))
        self.refused(self.build(alice, [cash], [(description, 0), holds(SUPPLY * 100, new_id), (plain, pay[0]["amount"] - Decimal("9.99"))]), "bad-txns-fee-below-minimum")

        # Bob signs for tokens of Alice.
        stolen = self.bob.signrawtransactionwithwallet(self.build(alice, [coin, cash], [(self.token_script(ice, have, self.bob.getnewaddress()), "0.01")], sign=False))
        assert_equal(stolen["complete"], False)
        self.refused(stolen["hex"], "script-verify-flag")
        # Somebody changes the amount after the signature.
        tx = tx_from_hex(self.build(alice, [coin, cash], [holds(have - 1), holds(1)]))
        tx.vout[0].scriptPubKey, tx.vout[1].scriptPubKey = (bytes.fromhex(holds(n)[0]) for n in (1, have - 1))
        self.refused(tx.serialize().hex(), "script-verify-flag")

        # A miner gives itself tokens.
        node = self.nodes[0]
        block = create_block(int(node.getbestblockhash(), 16), create_coinbase(node.getblockcount() + 1, nValue=0), ntime=node.getblock(node.getbestblockhash())["time"] + 1)
        block.vtx[0].vout[0].scriptPubKey = bytes.fromhex(holds(1)[0])
        block.vtx[0].vout[0].nValue = 0
        block.hashMerkleRoot = block.calc_merkle_root()
        block.solve()
        assert "output-type" in str(node.submitblock(block.serialize().hex()))

    def find_block(self, txid):
        return self.alice.gettransaction(txid)["blockhash"]

    def test_coins_stay_apart(self):
        self.log.info("Ordinary payments never use the coins with tokens")
        have = self.units(self.alice, self.ice)
        coins = self.token_coins(self.alice, self.ice)
        assert_greater_than(len(coins), 0)
        assert not any({"txid": c["txid"], "vout": c["vout"]} in coins for c in self.alice.listunspent(0))
        assert_raises_rpc_error(-4, "hold tokens", self.alice.send, [{self.bob.getnewaddress(): 1}], None, "unset", None, {"inputs": coins[:1], "add_inputs": True})
        assert_raises_rpc_error(-8, "hold tokens", self.alice.sendall, [self.bob.getnewaddress()], inputs=coins[:1])
        self.alice.sendall([self.alice.getnewaddress()])
        self.mine()
        assert_equal(self.units(self.alice, self.ice), have)

    def test_trade(self):
        self.log.info("Trade tokens for coins in one transaction: both happen or neither does")
        alice, bob, node = self.alice, self.bob, self.nodes[0]
        alice.sendtoken(alice.getnewaddress(), self.ice, 777)
        self.mine()
        coin = next(c for c in self.token_coins(alice, self.ice) if self.coin_units(c) == 777)
        cash = next(c for c in bob.listunspent() if c["amount"] > 20)
        price = Decimal(20)
        to_alice = alice.getaddressinfo(alice.getnewaddress())["scriptPubKey"]
        bob_address = bob.getnewaddress()
        bob_change = bob.getaddressinfo(bob.getnewaddress())["scriptPubKey"]
        raw = self.build(alice, [coin, {"txid": cash["txid"], "vout": cash["vout"]}],
                         [(to_alice, price), (self.token_script(self.ice, 777, bob_address), "0.001"), (bob_change, cash["amount"] - price - Decimal("0.01"))], sign=False)
        half = alice.signrawtransactionwithwallet(raw)
        assert_equal(half["complete"], False)
        whole = bob.signrawtransactionwithwallet(half["hex"])
        assert_equal(whole["complete"], True)
        before = alice.getbalance(), self.units(alice, self.ice), self.units(bob, self.ice)
        node.sendrawtransaction(whole["hex"])
        self.mine()
        assert_equal((alice.getbalance(), self.units(alice, self.ice), self.units(bob, self.ice)), (before[0] + price, before[1] - 777, before[2] + 777))

    def coin_units(self, coin):
        return int(self.nodes[0].getrawtransaction(coin["txid"], 1, self.find_block(coin["txid"]))["vout"][coin["vout"]]["token"]["units"])

    def test_reorganization(self):
        self.log.info("Another branch takes back a launch and a payment with tokens")
        total = self.units(self.alice, self.ice) + self.units(self.bob, self.ice)
        assert_equal(total, SUPPLY * 100)
        height = self.nodes[0].getblockcount()
        self.disconnect_nodes(0, 1)
        self.disconnect_nodes(1, 2)
        snow = self.alice.createtoken("SNOW", "Snow", 50, 0)["token"]
        self.alice.sendtoken(self.bob.getnewaddress(), self.ice, 100)
        self.generatetodescriptor(self.nodes[0], 1, HONEST, sync_fun=self.no_op)
        assert_equal(self.units(self.alice, snow), 50)
        had = self.units(self.alice, self.ice)
        self.generatetodescriptor(self.nodes[1], 3, HONEST, sync_fun=self.no_op)
        # Do not send the payments to the other side: Alice's node forgets them if it restarts without its mempool.
        self.connect_nodes(0, 1)
        self.wait_until(lambda: self.nodes[0].getblockcount() == height + 3)
        # They are back in the mempool, and come in a block again.
        assert_equal(self.nodes[0].getmempoolinfo()["size"], 2)
        self.generatetodescriptor(self.nodes[0], 1, HONEST, sync_fun=lambda: self.sync_blocks(self.nodes[:2]))
        assert_equal((self.units(self.alice, snow), self.units(self.alice, self.ice)), (50, had))
        assert_equal(self.units(self.alice, self.ice) + self.units(self.bob, self.ice), SUPPLY * 100)
        self.connect_nodes(1, 2)
        self.sync_blocks()
        assert_equal(len({n.gettxoutsetinfo()["hash_serialized_3"] for n in self.nodes}), 1)

    def sorted_tokens(self, wallet):
        tokens = wallet.listtokens()
        for token in tokens:
            token["coins"].sort(key=lambda c: (c["txid"], c["vout"]))
        return tokens

    def test_restore(self):
        self.log.info("The 24 words also bring back the tokens")
        words = self.alice.getrecoverywords()
        node = self.nodes[2]
        node.createwallet("again", blank=True)
        again = node.get_wallet_rpc("again")
        again.restorewords(words)
        assert_equal(self.sorted_tokens(again), self.sorted_tokens(self.alice))
        self.restart_node(0)
        self.nodes[0].loadwallet("alice")
        assert_equal(self.sorted_tokens(self.nodes[0].get_wallet_rpc("alice")), self.sorted_tokens(again))


if __name__ == '__main__':
    TokensTest(__file__).main()
