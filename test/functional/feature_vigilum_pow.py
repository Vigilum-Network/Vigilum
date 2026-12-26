#!/usr/bin/env python3
# Copyright (c) 2026-present The Vigilum Core developers
# Distributed under the MIT software license, see the accompanying
# file COPYING or http://www.opensource.org/licenses/mit-license.php.
"""Test proof of work with RandomX, ASERT and the protection against deep reorganizations."""
import shutil
import time

from test_framework.messages import CTransaction, CTxIn, CTxOut, COutPoint, CBlockHeader, from_hex, msg_headers
from test_framework.p2p import P2PInterface
from test_framework.script import CScript, OP_CHECKSEQUENCEVERIFY, OP_DROP, OP_TRUE
from test_framework.script_util import script_to_p2sh_script
from test_framework.test_framework import BitcoinTestFramework
from test_framework.util import assert_equal, assert_greater_than, assert_raises_rpc_error
from test_framework.wallet import MiniWallet

HOUR = 3600
CSV_LATE = 100000


class VigilumPowTest(BitcoinTestFramework):
    def set_test_params(self):
        self.setup_clean_chain = True
        self.num_nodes = 3
        # Real issuance rules too, with short years. Node 2 does not know OP_CHECKSEQUENCEVERIFY,
        # so that it can mine a chain that turns out to be invalid for the others.
        self.rules = ["-testrandomx", "-testblocksperyear=1000"]
        self.extra_args = [self.rules, self.rules, self.rules + [f"-testactivationheight=csv@{CSV_LATE}"]]
        self.rpc_timeout = 240

    def set_time(self, t):
        self.now = t
        for n in self.nodes:
            if n.running:
                n.setmocktime(t)

    def isolate(self, node):
        for n in self.nodes:
            if n is not node:
                self.disconnect_nodes(min(n.index, node.index), max(n.index, node.index))

    def mine(self, node, count):
        return self.generate(node, count, sync_fun=self.no_op)

    def difficulty(self, node):
        return node.getdifficulty() / self.floor

    def run_test(self):
        n0, n1, n2 = self.nodes
        self.set_time(int(time.time()) // HOUR * HOUR)
        self.floor = n0.getdifficulty()

        self.log.info("Blocks far ahead of schedule become harder")
        self.generate(n0, 1)
        first = self.now
        for _ in range(8):
            self.generate(n0, 108)
        assert 2.5 < self.difficulty(n0) < 3.5
        assert_equal(n0.getblockheader(n0.getblockhash(1))["difficulty"], self.floor)

        self.check_headers(n0, first)
        self.check_maturity(n0)
        self.check_invalid_long_chain(n0, n1, n2)
        self.check_reorg_limit(n0, n1)

    def check_headers(self, node, first):
        self.log.info("Refuse blocks without proof of work, with another difficulty or from the future")
        template = self.generateblock(node, output="raw(51)", transactions=[], submit=False, sync_fun=self.no_op)
        good = from_hex(CBlockHeader(), template["hex"][:160])
        rest = template["hex"][160:]
        node_header = node.getblockheader(node.getbestblockhash())
        assert_greater_than(node_header["time"], first - 1)

        results = set()
        for nonce in range(good.nNonce + 1, good.nNonce + 9):
            bad = from_hex(CBlockHeader(), template["hex"][:160])
            bad.nNonce = nonce
            # The dry run of getblocktemplate skips proof of work, submitblock does not.
            result = node.submitblock(bad.serialize().hex() + rest)
            results.add(result)
            if result is None:
                node.invalidateblock(node.getbestblockhash())
        assert "high-hash" in results
        assert results <= {"high-hash", None}

        for change, reason in (("nBits", "bad-diffbits"), ("nTime", "time-too-new")):
            while True:
                bad = from_hex(CBlockHeader(), template["hex"][:160])
                if change == "nBits":
                    bad.nBits = 0x207fffff
                else:
                    bad.nTime = self.now + 601
                # Try until the proof of work happens to be right.
                self.nonce = getattr(self, "nonce", 0) + 1
                bad.nNonce = self.nonce
                result = node.submitblock(bad.serialize().hex() + rest)
                if result != "high-hash":
                    break
            assert_equal(result, reason)

        self.log.info("A peer that sends headers without proof of work is disconnected")
        peer = node.add_p2p_connection(P2PInterface())
        bad = from_hex(CBlockHeader(), template["hex"][:160])
        bad.nBits = 0x1d00ffff
        with node.assert_debug_log(["header with invalid proof of work"]):
            peer.send_without_ping(msg_headers([bad]))
            peer.wait_for_disconnect()
        self.log.info("Headers from the far future are ignored without calculating")
        peer = node.add_p2p_connection(P2PInterface())
        bad.nTime = self.now + 30 * 24 * HOUR
        with node.assert_debug_log(["ignoring headers from the far future or past"], unexpected_msgs=["invalid proof of work"]):
            peer.send_and_ping(msg_headers([bad]))
        node.disconnect_p2ps()
        assert_equal(node.submitblock(template["hex"]), None)
        # Other nodes may have seen another block of this height first; one more block decides.
        self.generate(node, 1)

    def check_maturity(self, node):
        self.log.info("Mined coins can be spent after 720 blocks")
        wallet = MiniWallet(node)
        self.generate(wallet, 1)
        utxo = wallet.get_utxo(txid=node.getblock(node.getbestblockhash())["tx"][0])
        tx = wallet.create_self_transfer(utxo_to_spend=utxo)["hex"]
        # Nodes drop peers that are silent for 20 minutes, so reconnect after the jump.
        self.disconnect_nodes(0, 1)
        self.disconnect_nodes(1, 2)
        self.set_time(self.now + 720 * 20)
        self.connect_nodes(0, 1)
        self.connect_nodes(1, 2)
        for count in [102] * 7 + [4]:
            self.generate(node, count)
        assert_equal(node.testmempoolaccept([tx])[0]["reject-reason"], "bad-txns-premature-spend-of-coinbase")
        self.generate(node, 1)
        assert_equal(node.testmempoolaccept([tx])[0]["allowed"], True)
        self.wallet = wallet
        self.utxo = utxo

    def check_invalid_long_chain(self, n0, n1, n2):
        self.log.info("Return to our own chain when a longer one is invalid after more than 180 blocks")
        # Create a coin that only node 2 can spend.
        script = CScript([500, OP_CHECKSEQUENCEVERIFY, OP_DROP, OP_TRUE])
        fund = self.wallet.create_self_transfer(utxo_to_spend=self.utxo)["tx"]
        fund.vout[0].scriptPubKey = script_to_p2sh_script(script)
        fund_hex = fund.serialize().hex()
        n0.sendrawtransaction(fund_hex)
        self.generate(n0, 1)
        assert_equal(n0.getrawmempool(), [])
        spend = CTransaction()
        spend.vin = [CTxIn(COutPoint(int(fund.txid_hex, 16), 0), CScript([bytes(script)]), nSequence=1)]
        spend.vout = [CTxOut(fund.vout[0].nValue - 100000, CScript([OP_TRUE]))]
        spend.version = 2
        # Exactly the mandatory fee: generateblock does not collect tips, and a block must do that.
        spend.vout[0].nValue = fund.vout[0].nValue - 10 * len(spend.serialize())

        self.isolate(n2)
        self.disconnect_nodes(0, 1)
        fork = n0.getblockcount()
        self.mine(n0, 174)
        own_tip = n0.getbestblockhash()
        # Node 2 is five hours later. Its blocks are easier, so it needs more of them for the same work.
        self.set_time(self.now + 5 * HOUR)
        self.mine(n2, 222)
        self.generateblock(n2, output="raw(51)", transactions=[spend.serialize().hex()], sync_fun=self.no_op)
        bad = n2.getbestblockhash()
        work_before_bad = int(n2.getblockheader(n2.getblockhash(fork + 222))["chainwork"], 16)
        own_work = int(n0.getblockheader(own_tip)["chainwork"], 16)
        assert_greater_than(own_work, work_before_bad)
        while int(n2.getblockheader(n2.getbestblockhash())["chainwork"], 16) <= own_work:
            self.mine(n2, 10)
        for h in range(fork + 1, n2.getblockcount() + 1):
            n0.submitblock(n2.getblock(n2.getblockhash(h), 0))
        assert_equal(n0.getblockheader(bad)["confirmations"], -1)
        assert "invalid" in [t["status"] for t in n0.getchaintips()]
        assert_equal(n0.getbestblockhash(), own_tip)
        self.stop_node(2)
        self.connect_nodes(0, 1)
        self.sync_blocks([n0, n1])

    def check_reorg_limit(self, n0, n1):
        for depth, accepted in ((180, True), (181, False)):
            self.log.info(f"A heavier chain that replaces {depth} blocks is {'followed' if accepted else 'refused'}")
            self.disconnect_nodes(0, 1)
            fork = n0.getblockcount()
            self.mine(n0, depth)
            self.mine(n1, depth + 3)
            tip0, tip1 = n0.getbestblockhash(), n1.getbestblockhash()
            self.connect_nodes(0, 1)
            if accepted:
                self.sync_blocks([n0, n1])
                assert_equal(n0.getbestblockhash(), tip1)
                assert "refused" not in str(n0.getblockchaininfo()["warnings"])
            else:
                self.wait_until(lambda: "was refused" in str(n0.getblockchaininfo()["warnings"]))
                assert_equal(n0.getbestblockhash(), tip0)
                assert_equal(n1.getbestblockhash(), tip1)

        self.log.info("The node keeps following its own chain, also after a restart")
        self.mine(n0, 1)
        assert_equal(n0.getblockhash(fork + 181), tip0)
        self.restart_node(0, extra_args=self.rules + [f"-mocktime={self.now}"])
        assert_equal(n0.getblockhash(fork + 181), tip0)
        self.connect_nodes(0, 1)
        self.wait_until(lambda: "was refused" in str(n0.getblockchaininfo()["warnings"]))

        self.log.info("Mining on the heavier chain does not change that")
        self.mine(n1, 5)
        self.wait_until(lambda: any(t["hash"] == n1.getbestblockhash() for t in n0.getchaintips()))
        assert_equal(n0.getblockcount(), fork + 182)

        self.log.info("The user can choose the other chain by hand")
        n0.invalidateblock(n0.getblockhash(fork + 1))
        self.sync_blocks([n0, n1])
        self.wait_until(lambda: "refused" not in str(n0.getblockchaininfo()["warnings"]))

        self.log.info("A new node downloads and checks the whole chain")
        shutil.rmtree(self.nodes[2].chain_path)
        self.start_node(2, extra_args=self.rules + [f"-mocktime={self.now}"])
        assert_equal(self.nodes[2].getblockcount(), 0)
        self.connect_nodes(0, 2)
        self.sync_blocks(timeout=300)  # it calculates every block, which is slow on a small server
        assert_equal(len({n.gettxoutsetinfo()["hash_serialized_3"] for n in self.nodes}), 1)
        assert_raises_rpc_error(-8, "Block height out of range", n0.getblockhash, n0.getblockcount() + 1)


if __name__ == '__main__':
    VigilumPowTest(__file__).main()
