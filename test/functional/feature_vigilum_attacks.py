#!/usr/bin/env python3
# Copyright (c) 2026-present The Vigilum Core developers
# Distributed under the MIT software license, see the accompanying
# file COPYING or http://www.opensource.org/licenses/mit-license.php.
"""Attack a Vigilum network with broken copies of blocks and floods of junk."""
from copy import deepcopy
import time

from test_framework.blocktools import add_witness_commitment, create_block, create_coinbase
from test_framework.messages import COIN, from_hex, CBlock, msg_block, msg_tx, tx_from_hex
from test_framework.p2p import P2PInterface
from test_framework.test_framework import BitcoinTestFramework
from test_framework.util import assert_equal, assert_greater_than, assert_raises_rpc_error

HONEST = "raw(0020" + "11" * 32 + ")"
FLOOD = 300


class AttacksTest(BitcoinTestFramework):
    def set_test_params(self):
        self.setup_clean_chain = True
        self.num_nodes = 3
        self.wallet_names = []
        self.extra_args = [["-testmldsa", "-testblocksperyear=1000", "-keypool=100", "-checkmempool=0"]] * 3

    def skip_test_if_missing_module(self):
        self.skip_if_no_wallet()

    def run_test(self):
        self.nodes[0].createwallet("attacker")
        self.attacker = self.nodes[0].get_wallet_rpc("attacker")
        self.generatetoaddress(self.nodes[0], 5, self.attacker.getnewaddress())
        self.generatetodescriptor(self.nodes[0], 100, HONEST)
        self.test_broken_blocks()
        self.test_transaction_floods()

    def test_broken_blocks(self):
        self.log.info("Broken copies of a good block do not stop the good block")
        node = self.nodes[1]
        self.disconnect_nodes(0, 1)
        self.attacker.sendtoaddress(self.attacker.getnewaddress(), 1)
        block = from_hex(CBlock(), self.nodes[0].getblock(self.generatetodescriptor(self.nodes[0], 1, HONEST, sync_fun=self.no_op)[0], 0))
        assert_equal(len(block.vtx), 2)

        def changed_signature(b):
            stack = b.vtx[1].wit.vtxinwit[0].scriptWitness.stack
            stack[0] = bytes([stack[0][0] ^ 1]) + stack[0][1:]

        def extra_data(b):
            b.vtx[1].wit.vtxinwit[0].scriptWitness.stack.insert(0, b"x" * 1000)

        def no_signatures(b):
            b.vtx[1].wit.vtxinwit = []

        def double_transaction(b):
            b.vtx.append(b.vtx[1])

        def other_amount(b):
            b.vtx[1].vout[0].nValue += 1

        def missing_transaction(b):
            b.vtx.pop()

        for change in (changed_signature, extra_data, no_signatures, double_transaction, other_amount, missing_transaction):
            bad = deepcopy(block)
            change(bad)
            assert_equal(bad.hash_hex, block.hash_hex)
            peer = node.add_p2p_connection(P2PInterface())
            with node.assert_debug_log(["mutated block"]):
                peer.send_without_ping(msg_block(bad))
                peer.wait_for_disconnect()
            assert node.submitblock(bad.serialize().hex()) not in (None, "duplicate", "inconclusive")
            assert_equal(node.getblockcount(), self.nodes[0].getblockcount() - 1)
        peer = node.add_p2p_connection(P2PInterface())
        peer.send_and_ping(msg_block(block))
        assert_equal(node.getbestblockhash(), block.hash_hex)
        node.disconnect_p2ps()

        self.log.info("A block with real proof of work and a false signature is refused")
        height = node.getblockcount()
        raw = self.attacker.createrawtransaction([], [{self.attacker.getnewaddress(): 1}])
        tx = tx_from_hex(self.attacker.signrawtransactionwithwallet(self.attacker.fundrawtransaction(raw)["hex"])["hex"])
        stack = tx.wit.vtxinwit[0].scriptWitness.stack
        stack[0] = stack[0][:100] + bytes([stack[0][100] ^ 1]) + stack[0][101:]
        coinbase = create_coinbase(height + 1)
        coinbase.vout[0].nValue = int(node.getsupplyinfo()["next_reward"] * COIN)
        coinbase.vout[0].scriptPubKey = bytes.fromhex("0020" + "11" * 32)
        bad = create_block(int(node.getbestblockhash(), 16), coinbase, ntime=block.nTime + 1, txlist=[tx])
        add_witness_commitment(bad)
        bad.solve()
        peer = node.add_p2p_connection(P2PInterface())
        peer.send_without_ping(msg_block(bad))
        peer.wait_for_disconnect()
        assert_equal(node.getbestblockhash(), block.hash_hex)
        assert "invalid" in [t["status"] for t in node.getchaintips()]
        self.connect_nodes(0, 1)
        self.sync_blocks()

    def test_transaction_floods(self):
        node = self.nodes[1]
        raw = self.attacker.createrawtransaction([], [{self.attacker.getnewaddress(): 1}])
        good = tx_from_hex(self.attacker.signrawtransactionwithwallet(self.attacker.fundrawtransaction(raw)["hex"])["hex"])

        def flood(name, make):
            peer = node.add_p2p_connection(P2PInterface())
            messages = [msg_tx(make(i)) for i in range(FLOOD)]
            memory = node.getmemoryinfo()["locked"]["used"]
            start = time.time()
            for message in messages:
                peer.send_without_ping(message)
            peer.sync_with_ping(timeout=240)
            size = sum(len(m.serialize()) for m in messages)
            self.log.info(f"{name}: {1000 * (time.time() - start) / FLOOD:.2f} ms and {size // FLOOD} bytes for each transaction")
            assert_equal(node.getmempoolinfo()["size"], 0)
            assert_equal(node.getmemoryinfo()["locked"]["used"], memory)
            node.disconnect_p2ps()

        def false_signature(i):
            tx = deepcopy(good)
            stack = tx.wit.vtxinwit[0].scriptWitness.stack
            stack[0] = i.to_bytes(4, "little") + stack[0][4:]
            return tx

        def orphan(i):
            tx = deepcopy(good)
            tx.vin[0].prevout.hash = i + 1
            return tx

        def no_fee(i):
            tx = deepcopy(good)
            tx.vout[0].nValue += 10**9
            tx.nLockTime = i
            return tx

        self.log.info(f"Floods of {FLOOD} junk transactions")
        flood("False signatures", false_signature)
        flood("Too little fee", no_fee)
        flood("Unknown coins", orphan)
        assert len(node.getorphantxs()) <= 100
        self.log.info("After the floods the real payment is still accepted")
        txid = node.sendrawtransaction(good.serialize().hex())
        assert txid in node.getrawmempool()
        self.sync_mempools()
        self.generatetodescriptor(self.nodes[2], 1, HONEST)
        assert_greater_than(node.gettxout(txid, 0)["confirmations"], 0)


if __name__ == '__main__':
    AttacksTest(__file__).main()
