#!/usr/bin/env python3
# Copyright (c) 2026-present The Vigilum Core developers
# Distributed under the MIT software license, see the accompanying
# file COPYING or http://www.opensource.org/licenses/mit-license.php.
"""Pools and swaps on Vigilum with real wallets and nodes, and attempts to rob them."""
from copy import deepcopy
from decimal import Decimal

from test_framework.blocktools import add_witness_commitment, create_block, create_coinbase
from test_framework.messages import COIN, COutPoint, CTransaction, CTxIn, CTxInWitness, CTxOut, tx_from_hex
from test_framework.test_framework import BitcoinTestFramework
from test_framework.util import assert_approx, assert_equal, assert_greater_than, assert_greater_than_or_equal, assert_raises_rpc_error

HONEST = "raw(0020" + "11" * 32 + ")"
SETTLEMENT = 56
SUPPLY = 1_000_000_00  # units; two decimals


class PoolsTest(BitcoinTestFramework):
    def set_test_params(self):
        self.setup_clean_chain = True
        self.num_nodes = 3
        self.wallet_names = []
        self.noban_tx_relay = True
        self.extra_args = [["-testmldsa", "-testblocksperyear=1000", "-keypool=20", "-coinstatsindex=1", "-txindex=1"]] * 3

    def skip_test_if_missing_module(self):
        self.skip_if_no_wallet()

    def mine(self, count=1, node=2):
        self.sync_mempools()
        return self.generatetodescriptor(self.nodes[node], count, HONEST)

    def units(self, wallet, token):
        return sum(int(t["units"]) for t in wallet.listtokens() if t["token"] == token)

    def pool(self, token=None, node=0):
        p = self.nodes[node].getpool(token or self.ice)
        return int(p["coins"] * COIN), int(p["units"]), int(p["shares"])

    def tip(self, node=0):
        return self.nodes[node].getblock(self.nodes[node].getbestblockhash(), 2)

    def check_books(self):
        """No coins and no tokens were made or lost, and all nodes agree."""
        node = self.nodes[0]
        supply = node.getsupplyinfo()
        for source in ("none", "muhash"):
            info = [n.gettxoutsetinfo(source) for n in self.nodes]
            unspendable = Decimal(0)
            assert_equal(info[0]["total_amount"] + unspendable, supply["circulating"])
            assert_equal(len({str(sorted((k, v) for k, v in i.items() if k != "disk_size")) for i in info}), 1)
        # The index counts block by block, and must agree with a count of all coins.
        self.wait_until(lambda: node.getindexinfo("coinstatsindex")["coinstatsindex"]["best_block_height"] == node.getblockcount())
        a, b = (node.gettxoutsetinfo("muhash", None, use) for use in (True, False))
        assert_equal((a["muhash"], a["txouts"], a["total_amount"]), (b["muhash"], b["txouts"], b["total_amount"]))
        for token, wallets in ((self.ice, SUPPLY),):
            total = self.units(self.alice, token) + self.units(self.bob, token) + self.pool(token)[1]
            assert_equal(total, wallets)

    def run_test(self):
        for i, name in enumerate(("alice", "bob")):
            self.nodes[i].createwallet(name)
        self.alice, self.bob = (n.get_wallet_rpc(w) for n, w in zip(self.nodes, ("alice", "bob")))
        self.generatetoaddress(self.nodes[0], 20, self.alice.getnewaddress())
        self.generatetoaddress(self.nodes[1], 20, self.bob.getnewaddress())
        self.mine(100)
        self.test_start()
        self.test_swaps()
        self.test_limits()
        self.test_forged_settlements()
        self.test_steal()
        self.test_site_fee()
        self.test_site_attacks()
        self.test_huge_order_pushes_nobody_out()
        self.test_liquidity()
        self.test_many_small_coins()
        self.test_reorganization()
        self.test_many_orders()
        self.test_restart()

    def test_start(self):
        self.log.info("Start a pool")
        self.ice = self.alice.createtoken("ICE", "Ice token", SUPPLY // 100, 2)["token"]
        self.mine()
        assert_raises_rpc_error(-8, "no pool", self.nodes[0].getpool, self.ice)
        assert_raises_rpc_error(-4, "no pool", self.alice.buytoken, self.ice, 1)
        assert_raises_rpc_error(-8, "too little", self.alice.addliquidity, self.ice, 10, "0.00000010")
        assert_raises_rpc_error(-6, "can spend only 0", self.bob.addliquidity, self.ice, 100, 1)
        before = self.alice.getbalance()
        order = self.alice.addliquidity(self.ice, 10_000_00, 100)
        # The order is an ordinary transaction until it is in a block. The pool starts in that same block.
        self.sync_mempools()
        assert_equal(self.nodes[2].getmempoolinfo()["size"], 1)
        vout = next(o for o in self.nodes[2].getrawtransaction(order["txid"], 1)["vout"] if "order" in o)
        assert_equal((vout["order"]["kind"], vout["order"]["token"], vout["order"]["amount"], vout["order"]["second"]), ("add", self.ice, "1000000", str(100 * COIN)))
        assert "address" not in vout["scriptPubKey"]
        self.mine()
        block = self.tip()
        assert_equal(len(block["tx"]), 3)
        settlement = block["tx"][-1]
        assert_equal((settlement["version"], settlement["vin"][0]["txid"]), (SETTLEMENT, order["txid"]))
        self.share = self.nodes[0].getpool(self.ice)["share_id"]
        assert_equal(settlement["vout"][0]["pool"], {"token": self.ice, "units": "1000000", "shares": "100000000"})
        assert_equal(self.pool(), (100 * COIN, 1_000_000, 100_000_000))
        shares = next(t for t in self.alice.listtokens() if t["token"] == self.share)
        assert_equal((shares["units"], shares["shares_of"]), (str(100_000_000 - 1000), self.ice))
        assert_equal(shares["units"], order["expected"])
        assert_greater_than(Decimal("0.005"), before - 100 - self.alice.getbalance())
        self.check_books()

    def test_swaps(self):
        self.log.info("Swap in both directions; the result comes in the same block")
        quote = self.nodes[0].getpool(self.ice, "coins", COIN)
        assert_equal(quote["get"], str(997_000 * 1_000_000 * 100 // (10_000_000_000 + 99_700_000)))
        assert_approx(quote["impact"], 0.987, 0.01)
        coins, tokens, shares = self.pool()
        before = self.bob.getbalance()
        order = self.bob.buytoken(self.ice, 1)
        assert_equal(order["expected"], quote["get"])
        self.mine()
        assert_equal(self.units(self.bob, self.ice), int(quote["get"]))
        assert_equal(self.pool(), (coins + COIN, tokens - int(quote["get"]), shares))
        assert_greater_than(Decimal("0.005"), before - 1 - self.bob.getbalance())
        # Bob can use the tokens at once, and sells half.
        before = self.bob.getbalance()
        half = int(quote["get"]) // 2
        order = self.bob.selltoken(self.ice, half)
        self.mine()
        assert_approx(self.bob.getbalance() - before, Decimal(order["expected"]) / COIN, Decimal("0.003"))
        assert_equal(self.units(self.bob, self.ice), int(quote["get"]) - half)
        # Large swaps need a limit from the user.
        assert_raises_rpc_error(-4, "large for the pool", self.bob.buytoken, self.ice, 5)
        # The fee cannot be changed afterwards, and the wallet shows no conflicts between results from one pool.
        order = self.bob.buytoken(self.ice, "0.5")
        assert_raises_rpc_error(-4, "cannot be changed", self.bob.bumpfee, order["txid"])
        self.mine()
        for tx in self.bob.listtransactions("*", 100):
            assert_greater_than(tx["confirmations"], 0)
            assert_equal(tx["walletconflicts"], [])
        self.check_books()

    def test_limits(self):
        self.log.info("Too bad a price: everything comes back in the same block")
        before = self.bob.getbalance(), self.units(self.bob, self.ice), self.pool()
        self.bob.buytoken(self.ice, "0.5", 10**9)
        self.bob.selltoken(self.ice, 100, 50)
        self.mine()
        assert_equal((self.units(self.bob, self.ice), self.pool()), before[1:])
        fees = before[0] - self.bob.getbalance()
        assert_greater_than(Decimal("0.01"), fees)
        assert_equal(self.nodes[1].getmempoolinfo()["size"], 0)
        self.check_books()

    def draft(self):
        """A good block with everything in the mempool, that is not sent yet."""
        template = self.nodes[0].getblocktemplate({"rules": ["segwit"]})
        coinbase = create_coinbase(template["height"])
        coinbase.vout[0].nValue = template["coinbasevalue"]
        coinbase.vout[0].scriptPubKey = bytes.fromhex("0020" + "11" * 32)
        block = create_block(coinbase=coinbase, tmpl=template, txlist=[tx_from_hex(t["data"]) for t in template["transactions"]])
        add_witness_commitment(block)
        return block

    def refused(self, block, reason):
        node = self.nodes[0]
        tip = node.getbestblockhash()
        coinbase = block.vtx[0]
        coinbase.vout = [o for o in coinbase.vout if not bytes(o.scriptPubKey).startswith(bytes.fromhex("6a24aa21a9ed"))]
        add_witness_commitment(block)
        block.solve()
        answer = node.submitblock(block.serialize().hex())
        assert reason in str(answer), answer
        assert_equal(node.getbestblockhash(), tip)

    def test_forged_settlements(self):
        self.log.info("A miner forges, changes or leaves out the settlement")
        self.bob.buytoken(self.ice, "0.5")
        self.bob.selltoken(self.ice, 100)
        self.sync_mempools()
        good = self.draft()
        assert_equal((len(good.vtx), good.vtx[-1].version), (4, SETTLEMENT))
        template = self.nodes[0].getblocktemplate({"rules": ["segwit"]})["transactions"]
        assert_equal([(t["fee"], tx_from_hex(t["data"]).version) for t in template][-1], (0, SETTLEMENT))
        mine = bytes.fromhex("0020" + "11" * 32)

        def attack(change, reason="bad-settlement"):
            block = deepcopy(good)
            change(block)
            self.refused(block, reason)

        def out(n, **kwargs):
            def change(block):
                for key, value in kwargs.items():
                    setattr(block.vtx[-1].vout[n], key, value(getattr(block.vtx[-1].vout[n], key)) if callable(value) else value)
            return change

        attack(lambda b: b.vtx.pop())
        for n in range(3):
            attack(out(n, nValue=lambda v: v + 1))
            attack(out(n, nValue=lambda v: v - 1))
        attack(out(1, scriptPubKey=mine))
        attack(out(2, scriptPubKey=mine))
        attack(out(0, scriptPubKey=mine))
        attack(lambda b: b.vtx[-1].vout.pop(0))
        attack(lambda b: b.vtx[-1].vout.pop())
        attack(lambda b: b.vtx[-1].vout.reverse())
        attack(lambda b: b.vtx[-1].vout.append(CTxOut(0, mine)))
        attack(lambda b: b.vtx[-1].vin.reverse())
        attack(lambda b: b.vtx[-1].vin.pop())
        attack(lambda b: setattr(b.vtx[-1], "nLockTime", 1))
        attack(lambda b: setattr(b.vtx[-1].vin[0], "nSequence", 5))

        def with_witness(block):
            block.vtx[-1].wit.vtxinwit = [CTxInWitness() for _ in block.vtx[-1].vin]
            block.vtx[-1].wit.vtxinwit[0].scriptWitness.stack = [b"x"]
        attack(with_witness)
        # Not at the end, twice, or for other orders than those in the block.
        attack(lambda b: b.vtx.insert(1, b.vtx.pop()), "bad-")
        attack(lambda b: b.vtx.append(deepcopy(b.vtx[-1])), "bad-")
        # A second one that takes the pool, or that makes coins from nothing. Every place in the block is checked.
        for place in (1, 2, 3):
            attack(lambda b: b.vtx.insert(place, self.fake_settlement()), "bad-txns-settlement")
            rich = self.fake_settlement()
            rich.vin = [CTxIn(deepcopy(good.vtx[1].vin[0].prevout))]
            rich.vout[0].nValue = 1_000_000 * COIN
            attack(lambda b: b.vtx.insert(place, rich), "bad-txns-")
        attack(lambda b: b.vtx.pop(1))
        attack(lambda b: (b.vtx.pop(1), b.vtx.pop(1)))
        # The settlement of an older block.
        old = self.settlement_with_pool()
        attack(lambda b: b.vtx.__setitem__(-1, old), "bad-")
        # The block that all of this was made from is good.
        assert_equal(self.nodes[0].submitblock(self.solved(good)), None)
        self.sync_all()
        # Without orders there is no settlement, so the pool stays as it is.
        empty = self.draft()
        empty.vtx.append(self.fake_settlement())
        self.refused(empty, "bad-settlement")
        self.check_books()

    def solved(self, block):
        block.solve()
        return block.serialize().hex()

    def settlement_with_pool(self):
        node = self.nodes[0]
        for height in range(node.getblockcount(), 0, -1):
            tx = node.getblock(node.getblockhash(height), 2)["tx"][-1]
            if tx["version"] == SETTLEMENT:
                return tx_from_hex(tx["hex"])

    def fake_settlement(self, version=SETTLEMENT):
        """Give the whole pool to the miner."""
        tx = CTransaction()
        tx.version = version
        old = self.settlement_with_pool()
        self.place = old.vin[0].prevout
        tx.vin = [CTxIn(COutPoint(self.place.hash, self.place.n))]
        tx.vout = [CTxOut(self.pool()[0] - 100_000, bytes.fromhex("0020" + "11" * 32))]
        return tx

    def test_steal(self):
        self.log.info("Spend a pool or an order with an ordinary transaction")
        node = self.nodes[0]
        theft = self.fake_settlement(version=2)
        coin = node.gettxout(f"{self.place.hash:064x}", self.place.n)
        assert_equal(int(coin["value"] * COIN), self.pool()[0])
        result = node.testmempoolaccept([theft.serialize().hex()], 0)[0]
        assert_equal(result["allowed"], False)
        assert "bad-txns-spends-pool" in result["reject-reason"], result
        block = self.draft()
        block.vtx.append(theft)
        self.refused(block, "bad-txns-spends-pool")
        # A settlement is never relayed.
        result = node.testmempoolaccept([self.fake_settlement().serialize().hex()], 0)[0]
        assert_equal(result["allowed"], False)

        # A miner spends the order of Bob in the same block, before the settlement.
        self.mine()  # so that the node does not give the template of a moment ago
        order = self.bob.buytoken(self.ice, "0.5")
        self.sync_mempools()
        raw = node.getrawtransaction(order["txid"])
        tx = tx_from_hex(raw)
        n = next(i for i, o in enumerate(tx.vout) if len(o.scriptPubKey) == 93)
        theft = CTransaction()
        theft.version = 2
        theft.vin = [CTxIn(COutPoint(int(order["txid"], 16), n))]
        theft.vout = [CTxOut(tx.vout[n].nValue - 100_000, bytes.fromhex("0020" + "11" * 32))]
        block = self.draft()
        block.vtx.insert(2, theft)
        self.refused(block, "bad-txns-spends-pool")
        assert_equal(node.testmempoolaccept([theft.serialize().hex()], 0)[0]["allowed"], False)

        # Somebody changes the limit or the owner of the order: the signature no longer fits.
        for at in (50, 70):
            changed = tx_from_hex(raw)
            script = bytearray(changed.vout[n].scriptPubKey)
            script[at] ^= 1
            changed.vout[n].scriptPubKey = bytes(script)
            result = node.testmempoolaccept([changed.serialize().hex()], 0)[0]
            assert_equal(result["allowed"], False)
        self.mine()
        self.check_books()

    def paid_to(self, address):
        """The payments to an address in the settlement of the last block, in units."""
        return [int(o["value"] * COIN) for o in self.tip()["tx"][-1]["vout"] if o["scriptPubKey"].get("address") == address]

    def test_site_fee(self):
        self.log.info("A site gets its fee in the same block, and only if the swap is carried out")
        self.nodes[2].createwallet("site")
        self.site_wallet = self.nodes[2].get_wallet_rpc("site")
        site = self.site = self.site_wallet.getnewaddress()
        for args, reason in (((site,), "Give both"), ((None, 20), "Give both"), (("x", 20), "Invalid address"), ((site, 0), "from 1 to 100"), ((site, 101), "from 1 to 100")):
            assert_raises_rpc_error(None, reason, self.bob.buytoken, self.ice, "0.5", None, *args)
        # Buy: the fee comes on top, and the pool does not notice it.
        quote, pool = self.nodes[0].getpool(self.ice, "coins", COIN // 2)["get"], self.pool()
        before = self.bob.getbalance(), self.units(self.bob, self.ice)
        order = self.bob.buytoken(self.ice, "0.5", None, site, 20)
        assert_equal((order["expected"], order["site_fee"]), (quote, "100000"))
        self.sync_mempools()
        raw = self.nodes[2].getrawtransaction(order["txid"], 1)
        shown = next(o["order"] for o in raw["vout"] if "order" in o)
        assert_equal((shown["site"], shown["site_rate"]), (site, 20))
        assert_equal(self.site_wallet.getbalance(), 0)
        self.mine()
        assert_equal(self.paid_to(site), [100_000])
        assert_equal(self.site_wallet.getbalance(), Decimal("0.001"))
        assert_equal(self.units(self.bob, self.ice), before[1] + int(quote))
        assert_equal(self.pool()[0], pool[0] + COIN // 2)
        network = before[0] - self.bob.getbalance() - Decimal("0.501")
        assert_greater_than(network, 0)
        assert_greater_than(Decimal("0.005"), network)
        # Sell: it goes off the result, and the limit counts after the fee.
        quote = int(self.nodes[0].getpool(self.ice, "tokens", 4_000)["get"])
        fee = quote * 20 // 10_000
        for minimum in (quote - fee + 1, quote - fee):
            before, tokens = self.bob.getbalance(), self.units(self.bob, self.ice)
            order = self.bob.selltoken(self.ice, 4_000, Decimal(minimum) / COIN, site, 20)
            assert_equal((order["expected"], order["minimum"], order["site_fee"]), (str(quote - fee), str(minimum), str(fee)))
            self.mine()
            done = minimum == quote - fee
            assert_equal(self.paid_to(site), [fee] if done else [])
            assert_equal(tokens - self.units(self.bob, self.ice), 4_000 if done else 0)
            assert_approx(self.bob.getbalance() - before, Decimal(quote - fee if done else 0) / COIN, Decimal("0.002"))
        # Refused: the fee for the site comes back too.
        before = self.bob.getbalance()
        self.bob.buytoken(self.ice, 2, 10**9, site, 100)
        self.mine()
        assert_equal(self.paid_to(site), [])
        assert_approx(self.bob.getbalance(), before, Decimal("0.005"))
        # Two people, one site: one payment. Another site with its own fee, and somebody without a site.
        other = self.site_wallet.getnewaddress()
        self.bob.buytoken(self.ice, "0.5", 0, site, 20)
        self.alice.buytoken(self.ice, "0.3", 0, site, 20)
        self.alice.buytoken(self.ice, "0.4", 0, other, 100)
        self.bob.buytoken(self.ice, "0.5", 0)
        self.mine()
        assert_equal((self.paid_to(site), self.paid_to(other)), ([160_000], [400_000]))
        # The site can spend it like any other coin.
        have = self.site_wallet.getbalance()
        assert_greater_than(have, Decimal("0.0055"))
        self.site_wallet.sendtoaddress(self.alice.getnewaddress(), Decimal("0.004"))
        self.mine()
        assert_greater_than(have - Decimal("0.004"), self.site_wallet.getbalance())
        self.check_books()

    def test_site_attacks(self):
        self.log.info("A miner or somebody on the way wants the fee of the site")
        node, mine = self.nodes[0], bytes.fromhex("0020" + "11" * 32)
        order = self.bob.buytoken(self.ice, "0.5", 0, self.site, 100)
        self.alice.selltoken(self.ice, 5_000, 0, self.site, 100)
        self.sync_mempools()
        good = self.draft()
        fee = good.vtx[-1].vout[-1]
        assert_equal(bytes(fee.scriptPubKey).hex(), node.validateaddress(self.site)["scriptPubKey"])
        assert_greater_than(fee.nValue, COIN // 200)

        def change(tx, **values):
            for key, value in values.items():
                setattr(tx.vout[-1], key, value)

        for attack in (
            lambda tx: change(tx, scriptPubKey=mine),
            lambda tx: change(tx, nValue=fee.nValue + 1),
            lambda tx: change(tx, nValue=fee.nValue - 1),
            lambda tx: tx.vout.pop(),
            lambda tx: tx.vout.append(deepcopy(fee)),
            lambda tx: tx.vout.insert(0, tx.vout.pop()),
            lambda tx: tx.vout.__setitem__(slice(-1, None), [CTxOut(fee.nValue // 2, fee.scriptPubKey), CTxOut(fee.nValue - fee.nValue // 2, fee.scriptPubKey)]),
            lambda tx: tx.vout.__setitem__(slice(-1, None), [CTxOut(fee.nValue // 2, fee.scriptPubKey), CTxOut(fee.nValue - fee.nValue // 2, mine)]),
        ):
            block = deepcopy(good)
            attack(block.vtx[-1])
            self.refused(block, "bad-settlement")

        # Another site, another fee, or an order without the site: the signature no longer fits. The block shows the real reason.
        raw = node.getrawtransaction(order["txid"])
        n, script = next((i, bytes(o.scriptPubKey)) for i, o in enumerate(tx_from_hex(raw).vout) if len(o.scriptPubKey) == 128)
        plain = bytes([57]) + script[2:59] + script[93:]
        for changed in (script[:59] + mine[2:] + script[91:], script[:91] + b"\x01\x00" + script[93:], plain):
            tx = tx_from_hex(raw)
            tx.vout[n].scriptPubKey = changed
            result = node.testmempoolaccept([tx.serialize().hex()], 0)[0]
            assert_equal(result["allowed"], False)
            block = deepcopy(good)
            place = next(i for i, t in enumerate(block.vtx) if t.txid_hex == order["txid"])
            block.vtx[place] = tx
            # The miner also makes the settlement that belongs to the changed order. So only the signature is wrong.
            settlement = block.vtx[-1]
            for txin in settlement.vin:
                if f"{txin.prevout.hash:064x}" == order["txid"]:
                    txin.prevout.hash = tx.txid_int
            settlement.vout[-1].nValue -= int(order["site_fee"])
            if changed[59:91] == mine[2:]:
                settlement.vout[-1:] = sorted([settlement.vout[-1], CTxOut(int(order["site_fee"]), mine)], key=lambda o: bytes(o.scriptPubKey))
            else:
                next(o for o in settlement.vout[1:] if len(o.scriptPubKey) > 34).nValue += int(order["site_fee"])
            # A shorter order has a lower mandatory fee, so more of its fee is for the miner.
            block.vtx[0].vout[0].nValue += 10 * (len(script) - len(changed))
            self.refused(block, "script-verify")

        # Orders that are signed but not valid: too high a fee, no fee, a fee that is not in the output, a site for another kind.
        def signed(new_script, value=None):
            tx = tx_from_hex(raw)
            total = sum(int(node.gettxout(f"{i.prevout.hash:064x}", i.prevout.n, False)["value"] * COIN) for i in tx.vin)
            tx.vout = [CTxOut(value or total - 200_000, new_script)]
            if value:
                tx.vout.append(CTxOut(total - value - 200_000, bytes.fromhex(self.bob.getaddressinfo(self.bob.getnewaddress())["scriptPubKey"])))
            tx.wit.vtxinwit = []
            answer = self.bob.signrawtransactionwithwallet(tx.serialize().hex())
            assert_equal(answer["complete"], True)
            return answer["hex"]

        rate = lambda r: script[:91] + r.to_bytes(2, "little") + script[93:]
        bad = [signed(rate(r)) for r in (0, 101, 10_000, 65_535)]
        bad.append(signed(script, COIN // 2 + COIN // 200 - 1))
        for kind in (3, 4, 0, 5):
            bad.append(signed(script[:2] + bytes([kind]) + script[3:]))
        bad.append(signed(script[:35] + (2**63 - 1).to_bytes(8, "little") + script[43:]))
        bad.append(signed(bytes([0x4d, 91, 0]) + script[2:]))
        for hexed in bad:
            result = node.testmempoolaccept([hexed], 0)[0]
            assert_equal(result["allowed"], False)
            assert result["reject-reason"] in ("bad-txns-output-type", "scriptpubkey"), result
            block = deepcopy(good)
            block.vtx.insert(1, tx_from_hex(hexed))
            self.refused(block, "bad-txns-output-type")
        # The same way of signing gives a valid order if the numbers are right.
        fine = signed(script, COIN // 2 + COIN // 200)
        assert "bad-txns-output" not in node.testmempoolaccept([fine], 0)[0].get("reject-reason", ""), node.testmempoolaccept([fine], 0)

        assert_equal(node.submitblock(self.solved(good)), None)
        self.sync_all()
        assert_equal(self.paid_to(self.site), [fee.nValue])

        self.log.info("Another branch takes back the payment to a site")
        have = self.site_wallet.getbalance()
        tip = self.nodes[2].getbestblockhash()
        self.nodes[2].invalidateblock(tip)
        assert_equal(self.site_wallet.getbalance(), have - Decimal(fee.nValue) / COIN)
        self.nodes[2].reconsiderblock(tip)
        self.wait_until(lambda: self.site_wallet.getbalance() == have)
        self.check_books()

    def test_huge_order_pushes_nobody_out(self):
        self.log.info("A huge order that can never be carried out does not stop others")
        have = self.units(self.bob, self.ice)
        self.alice.buytoken(self.ice, 200, 10**15)
        order = self.bob.buytoken(self.ice, "0.5")
        self.mine()
        assert_equal(self.units(self.bob, self.ice), have + int(order["expected"]))

        self.log.info("A sandwich in one block earns nothing: everybody has the same price")
        coins = self.pool()[0]
        have = self.units(self.alice, self.ice)
        self.alice.buytoken(self.ice, 20, 1)
        self.alice.selltoken(self.ice, 180_000, 0)
        self.bob.buytoken(self.ice, "0.5", 1)
        before = self.alice.getbalance()
        self.mine()
        got = self.alice.getbalance() - before + 20 * 0
        value = got + Decimal(self.units(self.alice, self.ice) - have) * self.pool()[0] / self.pool()[1] / COIN
        assert_greater_than(Decimal(20), value)
        assert_greater_than(self.pool()[0], coins)
        self.check_books()

    def test_liquidity(self):
        self.log.info("Two owners of a pool")
        coins, tokens, shares = self.pool()
        assert_equal(self.units(self.bob, self.share), 0)
        order = self.bob.addliquidity(self.ice, 5_000, 50)
        have = self.units(self.bob, self.ice)
        balance = self.bob.getbalance()
        self.mine()
        added = self.pool()
        assert_equal(added[1] - tokens, 5_000)
        assert_equal(self.units(self.bob, self.share), int(order["expected"]))
        assert_equal(added[2] - shares, int(order["expected"]))
        # The coins that did not fit came back.
        assert_greater_than(self.bob.getbalance() - balance, Decimal(49))
        # Shares are tokens: Bob gives half to Alice, and both leave.
        half = int(order["expected"]) // 2
        self.bob.sendtoken(self.alice.getnewaddress(), self.share, half)
        self.mine()
        assert_raises_rpc_error(-6, "can spend only", self.bob.removeliquidity, self.ice, int(order["expected"]))
        rest = self.units(self.bob, self.share)
        self.bob.removeliquidity(self.ice, rest)
        have = self.units(self.bob, self.ice)
        self.mine()
        assert_approx(self.units(self.bob, self.ice) - have, 2_500, 2)
        assert_equal(self.units(self.bob, self.share), 0)
        # Alice asks too much, and keeps her shares.
        mine = self.units(self.alice, self.share)
        self.alice.removeliquidity(self.ice, mine, 500, 0)
        self.mine()
        assert_equal(self.units(self.alice, self.share), mine)
        self.alice.removeliquidity(self.ice, mine)
        self.mine()
        left = self.pool()
        assert_equal((left[2], self.units(self.alice, self.share)), (1000, 0))
        assert_greater_than(left[0], 0)
        assert_raises_rpc_error(-8, None, self.alice.removeliquidity, self.ice, 1)
        self.check_books()
        self.alice.addliquidity(self.ice, 500_000, 50)
        self.mine()
        self.check_books()

    def test_many_small_coins(self):
        self.log.info("A miner with hundreds of small coins can still fill a pool")
        self.nodes[1].createwallet("miner")
        miner = self.nodes[1].get_wallet_rpc("miner")
        for amount, count in ((1.5, 100), (1.5, 100), (1.5, 100), (38, 15)):
            self.bob.sendmany("", {miner.getnewaddress(): amount for _ in range(count)})
            self.mine()
        self.bob.sendtoken(miner.getnewaddress(), self.ice, 8_000)
        self.mine()
        # The tokens are chosen first. The wallet must count their size when it chooses the coins.
        for amount in (500, 30, 20, 10):
            before = self.pool()
            miner.addliquidity(self.ice, 1_000, amount)
            self.mine()
            assert_greater_than(self.pool()[2], before[2])
        # Everything goes back to Bob, so that the books of the other tests stay simple.
        miner.sendtoken(self.bob.getnewaddress(), self.share, self.units(miner, self.share))
        miner.sendtoken(self.bob.getnewaddress(), self.ice, self.units(miner, self.ice))
        self.mine()
        self.check_books()

    def test_reorganization(self):
        self.log.info("Another branch takes back swaps, a new pool and their results")
        node = self.nodes[0]
        self.snow = self.alice.createtoken("SNOW", "Snow", 100_000, 0)["token"]
        self.mine()
        height, pool = node.getblockcount(), self.pool()
        state = node.gettxoutsetinfo("muhash", None, False)
        balances = self.alice.getbalance(), self.units(self.alice, self.ice)
        self.disconnect_nodes(0, 1)
        self.disconnect_nodes(1, 2)
        self.alice.addliquidity(self.snow, 1_000, 10)
        self.alice.buytoken(self.ice, "0.1")
        self.generatetodescriptor(node, 1, HONEST, sync_fun=self.no_op)
        assert_equal(self.pool(self.snow)[1], 1_000)
        first = self.pool()
        # Go on with a result that only exists in this branch.
        self.alice.selltoken(self.ice, 50)
        self.alice.buytoken(self.snow, "0.05")
        self.generatetodescriptor(node, 1, HONEST, sync_fun=self.no_op)
        assert_greater_than(self.units(self.alice, self.snow), 99_000)

        # Take the blocks back one by one: the pools are exactly what they were.
        tip = node.getbestblockhash()
        back = node.getblockhash(height + 1)
        node.invalidateblock(tip)
        assert_equal(self.pool(), first)
        node.invalidateblock(back)
        assert_equal(self.pool(), pool)
        assert_raises_rpc_error(-8, "no pool", node.getpool, self.snow)
        after = node.gettxoutsetinfo("muhash", None, False)
        assert_equal((after["muhash"], after["total_amount"]), (state["muhash"], state["total_amount"]))
        node.reconsiderblock(back)
        assert_equal(node.getbestblockhash(), tip)

        # A longer branch in which Bob swaps first.
        self.bob.buytoken(self.ice, "0.2")
        self.generatetodescriptor(self.nodes[1], 4, HONEST, sync_fun=self.no_op)
        self.connect_nodes(0, 1)
        self.wait_until(lambda: node.getblockcount() == height + 4)
        assert_equal(self.pool(), self.pool(node=1))
        # The orders of Alice wait again, and are carried out at the new price.
        assert_greater_than_or_equal(node.getmempoolinfo()["size"], 2)
        self.generatetodescriptor(node, 1, HONEST, sync_fun=lambda: self.sync_blocks(self.nodes[:2]))
        assert_equal(self.pool(self.snow, node=1)[1] + self.units(self.alice, self.snow), 100_000)
        self.connect_nodes(1, 2)
        self.sync_blocks()
        self.mine()
        self.check_books()
        # The settlements of the old branch are gone, and nothing in the wallet still counts them.
        for tx in self.alice.listtransactions("*", 1000):
            if tx["confirmations"] == 0:
                assert_equal(tx["abandoned"], True)
        assert_greater_than(balances[0], self.alice.getbalance())
        total = self.units(self.alice, self.ice) + self.units(self.bob, self.ice) + self.pool()[1]
        assert_equal(total, SUPPLY)

    def test_many_orders(self):
        self.log.info("Many orders in one block")
        self.mine()
        address = self.bob.getnewaddress()
        self.bob.sendmany("", {self.bob.getnewaddress(): 1 for _ in range(60)})
        self.bob.sendtoken(address, self.ice, 100)
        self.mine()
        pool = self.pool()
        for _ in range(60):
            self.bob.buytoken(self.ice, "0.001", 0)
        # Everything in one block, and the other nodes only need the short version of the block.
        self.sync_mempools()
        block = self.mine()[0]
        for node in self.nodes:
            found = node.getblock(block, 1)
            assert_equal(len(found["tx"]), 62)
        assert_equal(self.pool()[0], pool[0] + 60 * COIN // 1000)
        self.check_books()

    def test_restart(self):
        self.log.info("Restart, build the coins again from the blocks, and restore the wallet from its words")
        pool, snow = self.pool(), self.pool(self.snow)
        tokens = {t["token"]: t["units"] for t in self.alice.listtokens()}
        balance = self.alice.getbalance()
        words = self.alice.getrecoverywords()
        self.restart_node(0, extra_args=self.extra_args[0] + ["-reindex-chainstate", "-checklevel=4", "-checkblocks=0"])
        assert_equal((self.pool(), self.pool(self.snow)), (pool, snow))
        self.restart_node(0, extra_args=self.extra_args[0] + ["-checklevel=4", "-checkblocks=0"])
        assert_equal(self.nodes[0].verifychain(4, 0), True)
        self.nodes[0].loadwallet("alice")
        self.alice = self.nodes[0].get_wallet_rpc("alice")
        assert_equal(self.alice.getbalance(), balance)
        self.nodes[0].createwallet("again", blank=True)
        again = self.nodes[0].get_wallet_rpc("again")
        again.restorewords(words)
        for wallet in (self.alice, again):
            assert_equal({t["token"]: t["units"] for t in wallet.listtokens()}, tokens)
        assert_equal(again.getbalance(), balance)
        self.connect_nodes(0, 1)
        self.sync_blocks()
        self.check_books()


if __name__ == '__main__':
    PoolsTest(__file__).main()
