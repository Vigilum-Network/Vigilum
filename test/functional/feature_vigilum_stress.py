#!/usr/bin/env python3
# Copyright (c) 2026-present The Vigilum Core developers
# Distributed under the MIT software license, see the accompanying
# file COPYING or http://www.opensource.org/licenses/mit-license.php.
"""Full blocks of 4 MB: ordinary payments with ML-DSA-44 signatures, and the most expensive scripts possible.

Shows how long nodes need for them. The assertions leave a lot of room, for slow computers.
"""
import time

from test_framework.blocktools import add_witness_commitment, create_block, create_coinbase
from test_framework.messages import COIN, COutPoint, CTransaction, CTxIn, CTxInWitness, CTxOut, tx_from_hex
from test_framework.script import CScript, OP_2DROP, OP_3DUP, OP_DROP, OP_RETURN, OP_RIPEMD160, OP_TRUE
from test_framework.script_util import script_to_p2wsh_script
from test_framework.test_framework import BitcoinTestFramework
from test_framework.util import assert_equal, assert_greater_than, assert_raises_rpc_error

MAX_BLOCK = 1_333_333
PAYMENTS = 2 * 1030


class StressTest(BitcoinTestFramework):
    def set_test_params(self):
        self.setup_clean_chain = True
        self.num_nodes = 4
        self.wallet_names = []
        args = ["-testmldsa", "-testblocksperyear=1000", "-keypool=100", "-debug=0", "-checkmempool=0"]
        # Node 3 only sees blocks, so it checks every signature when the block arrives.
        self.extra_args = [args + ["-limitclustercount=64"]] * 3 + [args + ["-blocksonly"]]
        self.rpc_timeout = 240

    def skip_test_if_missing_module(self):
        self.skip_if_no_wallet()

    def setup_network(self):
        self.setup_nodes()
        for i in range(3):
            self.connect_nodes(i, i + 1) # a line

    def spread(self, name):
        """Time until each of the nodes in the line has the best block of node 0."""
        start, tip = time.time(), self.nodes[0].getbestblockhash()
        times = []
        for n in self.nodes[1:]:
            self.wait_until(lambda: n.getbestblockhash() == tip, timeout=120, check_interval=0.02)
            times.append(time.time() - start)
        self.log.info(f"{name}: reached the next nodes after " + ", ".join(f"{t:.2f}" for t in times) + " s")
        return times

    def make_block(self, txs, value=None):
        node = self.nodes[0]
        template = node.getblocktemplate({"rules": ["segwit"]})
        height = template["height"]
        coinbase = create_coinbase(height)
        coinbase.vout[0].scriptPubKey = self.script
        coinbase.vout[0].nValue = node.getsupplyinfo()["next_reward"] * COIN if value is None else value
        coinbase.vout[0].nValue = int(coinbase.vout[0].nValue)
        return create_block(int(node.getbestblockhash(), 16), coinbase, ntime=template["curtime"], txlist=txs)

    def finish(self, block):
        add_witness_commitment(block)
        block.solve()
        return block

    def run_test(self):
        n0 = self.nodes[0]
        n0.createwallet("w")
        w = n0.get_wallet_rpc("w")
        self.script = script_to_p2wsh_script(CScript([OP_TRUE]))
        self.generatetoaddress(n0, 3, w.getnewaddress())
        self.generatetodescriptor(n0, 100, f"raw({self.script.hex()})")
        self.test_payments(w)
        self.test_expensive_scripts()
        self.test_small_mempool(w)

    def test_payments(self, w):
        n0 = self.nodes[0]
        self.log.info(f"{PAYMENTS} payments, each with its own signature")
        addresses = [w.getnewaddress() for _ in range(PAYMENTS)]
        for i in range(0, PAYMENTS, 1030):
            w.sendmany("", {a: 1 for a in addresses[i:i + 1030]}, fee_rate=20)
        self.generatetodescriptor(n0, 1, f"raw({self.script.hex()})", sync_fun=self.no_op)
        self.sync_blocks()
        coins = [c for c in w.listunspent() if c["amount"] == 1]
        assert_equal(len(coins), PAYMENTS)
        start = time.time()
        signed = []
        for i, coin in enumerate(coins):
            raw = w.createrawtransaction([{"txid": coin["txid"], "vout": coin["vout"]}], [{coin["address"]: 0.4}, {addresses[i - 1] if addresses[i - 1] != coin["address"] else addresses[i - 2]: 0.5995}])
            signed.append(w.signrawtransactionwithwallet(raw)["hex"])
        self.log.info(f"Making and signing: {1000 * (time.time() - start) / PAYMENTS:.1f} ms for each payment")
        start = time.time()
        for tx in signed:
            n0.sendrawtransaction(tx)
        self.log.info(f"Accepting: {1000 * (time.time() - start) / PAYMENTS:.1f} ms for each payment")
        start = time.time()
        self.sync_mempools(self.nodes[:3], timeout=240)
        self.log.info(f"All payments reached node 2 after {time.time() - start:.1f} s more")
        assert_equal(self.nodes[3].getmempoolinfo()["size"], 0)
        full = 0
        while n0.getmempoolinfo()["size"]:
            start = time.time()
            block = self.generatetodescriptor(n0, 1, f"raw({self.script.hex()})", sync_fun=self.no_op)[0]
            self.log.info(f"Building the block took {time.time() - start:.2f} s")
            stats = n0.getblock(block)
            times = self.spread(f"Block with {stats['nTx']} transactions and {stats['size']} bytes")
            assert stats["size"] <= MAX_BLOCK
            full += stats["size"] > 0.97 * MAX_BLOCK
            assert times[-1] < 60
        assert_greater_than(full, 0)

    def test_expensive_scripts(self):
        n0 = self.nodes[0]
        self.log.info("A full block that makes nodes calculate as much as possible")
        # Nearly 201 operations that hash an element of the largest size.
        ops = ([OP_3DUP] + [OP_RIPEMD160, OP_DROP] * 3) * 28 + [OP_DROP] * 3
        assert len(ops) <= 201 # the most that a script may have
        script = CScript(ops)
        element = bytes(2421)
        # Three copies of the element are needed; the script only leaves them.
        count = 170
        fund = CTransaction()
        coin = self.block_coin(1)
        fund.vin = [CTxIn(coin[0])]
        value = (coin[1] - 100_000_000) // count
        fund.vout = [CTxOut(value, script_to_p2wsh_script(script))] * count
        fund.wit.vtxinwit = [CTxInWitness()]
        fund.wit.vtxinwit[0].scriptWitness.stack = [CScript([OP_TRUE])]
        fund.vout[0] = CTxOut(value + (coin[1] - 100_000_000) - value * count, fund.vout[0].scriptPubKey)
        n0.sendrawtransaction(fund.serialize().hex(), 0)
        self.generatetodescriptor(n0, 1, f"raw({self.script.hex()})", sync_fun=self.no_op)
        self.sync_blocks()

        spend = CTransaction()
        spend.vin = [CTxIn(COutPoint(fund.txid_int, i)) for i in range(count)]
        spend.wit.vtxinwit = [CTxInWitness() for _ in range(count)]
        for wit in spend.wit.vtxinwit:
            wit.scriptWitness.stack = [bytes([1]), element, element, element, script]
        total = sum(o.nValue for o in fund.vout)
        spend.vout = [CTxOut(1, self.script), CTxOut(0, CScript([OP_RETURN, b""]))]
        block = self.finish(self.make_block([spend]))
        # Fill the block up to the very last byte.
        padding = MAX_BLOCK - len(block.serialize())
        assert_greater_than(padding, 300)
        for size in range(padding - 10, padding + 1):
            spend.vout[1].scriptPubKey = CScript([OP_RETURN, bytes(size)])
            spend.vout[0].nValue = total - 10 * len(spend.serialize())
            block = self.make_block([spend])
            add_witness_commitment(block)
            if len(block.serialize()) == MAX_BLOCK:
                break
        assert_equal(len(block.serialize()), MAX_BLOCK)
        block.solve()
        start = time.time()
        assert_equal(n0.submitblock(block.serialize().hex()), None)
        seconds = time.time() - start
        self.log.info(f"{count} inputs, {count * 84 * 2421 // 10**6} MB to hash: node 0 needed {seconds:.2f} s")
        assert_equal(n0.getbestblockhash(), block.hash_hex)
        self.spread(f"Expensive block of exactly {MAX_BLOCK:,} bytes")
        assert seconds < 60

        self.log.info("One byte more is refused")
        coin = self.block_coin(2)
        tx = CTransaction()
        tx.vin = [CTxIn(coin[0])]
        tx.wit.vtxinwit = [CTxInWitness()]
        tx.wit.vtxinwit[0].scriptWitness.stack = [CScript([OP_TRUE])]
        for size in (MAX_BLOCK, MAX_BLOCK + 1):
            tx.vout = [CTxOut(1, self.script), CTxOut(0, CScript([OP_RETURN, bytes(9000)]))]
            while True:
                block = self.make_block([tx])
                add_witness_commitment(block)
                missing = size - len(block.serialize())
                if missing == 0:
                    break
                tx.vout[1].scriptPubKey = CScript(bytes(tx.vout[1].scriptPubKey) + bytes(missing)) if missing > 0 else CScript(bytes(tx.vout[1].scriptPubKey)[:missing])
            tx.vout[0].nValue = coin[1] - 10 * len(tx.serialize())
            block = self.finish(self.make_block([tx]))
            assert_equal(len(block.serialize()), size)
            if size > MAX_BLOCK:
                assert n0.submitblock(block.serialize().hex()) in ("bad-blk-length", "bad-blk-weight")

    def block_coin(self, height):
        """The reward of an early block that anyone can spend."""
        height += 3
        tx = self.nodes[0].getblock(self.nodes[0].getblockhash(height), 2)["tx"][0]
        return COutPoint(int(tx["txid"], 16), 0), int(tx["vout"][0]["value"] * COIN)

    def test_small_mempool(self, w):
        self.log.info("A small memory pool drops the cheapest payments, and refuses what pays less")
        node = self.nodes[2]
        self.restart_node(2, extra_args=self.extra_args[2] + ["-maxmempool=5"])
        coins = [c for c in w.listunspent() if c["amount"] < 1][:1700]
        before = node.getmempoolinfo()["mempoolminfee"]
        accepted = refused = 0
        for i, coin in enumerate(coins):
            fee = (10 + i / 50) * 4000 / COIN
            raw = w.createrawtransaction([{"txid": coin["txid"], "vout": coin["vout"]}], [{coin["address"]: round(float(coin["amount"]) - fee, 8)}])
            tx = w.signrawtransactionwithwallet(raw)["hex"]
            if i == 0:
                cheapest = tx
            accepted += node.testmempoolaccept([tx])[0]["allowed"]
            node.sendrawtransaction(tx)
        info = node.getmempoolinfo()
        self.log.info(f"{accepted} payments sent, {info['size']} kept, {info['usage'] // 1000} kB of memory, lowest fee {before} -> {info['mempoolminfee']}")
        assert info["usage"] <= 5_000_000
        assert_greater_than(accepted, info["size"])
        assert_greater_than(info["mempoolminfee"], before)
        assert_raises_rpc_error(-26, "mempool min fee not met", node.sendrawtransaction, cheapest)


if __name__ == '__main__':
    StressTest(__file__).main()
