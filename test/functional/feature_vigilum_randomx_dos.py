#!/usr/bin/env python3
# Copyright (c) 2026-present The Vigilum Core developers
# Distributed under the MIT software license, see the accompanying
# file COPYING or http://www.opensource.org/licenses/mit-license.php.
"""Attack a node through RandomX, whose keys and hashes are expensive to calculate.

An attacker sends headers and blocks without proof of work. Each one names another week, and so
another RandomX key of 256 MB. The node has to refuse them without preparing those keys.
"""
import time

from test_framework.blocktools import create_block, create_coinbase
from test_framework.messages import CBlockHeader, HeaderAndShortIDs, msg_block, msg_cmpctblock, msg_headers, msg_sendcmpct
from test_framework.p2p import P2PInterface
from test_framework.test_framework import BitcoinTestFramework
from test_framework.util import assert_equal

DAY = 24 * 3600
WEEK = 7 * DAY
ATTACKS = 12


class RandomXDosTest(BitcoinTestFramework):
    def set_test_params(self):
        self.setup_clean_chain = True
        self.num_nodes = 2
        self.extra_args = [["-testrandomx", "-testmldsa", "-testblocksperyear=1000"]] * 2
        self.rpc_timeout = 240

    def make_block(self, parent, height, ntime, nonce=1):
        block = create_block(int(parent, 16), create_coinbase(height), ntime=ntime)
        block.nBits = 0x1d00ffff # practically impossible
        block.nNonce = nonce
        block.hashMerkleRoot = block.calc_merkle_root()
        return block

    def attack(self, name, message, ignored=True):
        """Send one message on each new connection, and show how long the node was busy."""
        node = self.nodes[0]
        spent = 0
        for i in range(ATTACKS):
            peer = node.add_p2p_connection(P2PInterface())
            peer.send_and_ping(msg_sendcmpct(announce=False, version=2))
            data = message(i)
            start = time.time()
            if ignored:
                with node.assert_debug_log(["ignoring "], unexpected_msgs=["high-hash", "invalid proof of work"]):
                    peer.send_and_ping(data)
            else:
                peer.send_without_ping(data)
                peer.wait_for_disconnect()
            spent += time.time() - start
            node.disconnect_p2ps()
        self.log.info(f"{name}: {1000 * spent / ATTACKS:.0f} ms for each message")
        return spent / ATTACKS

    def run_test(self):
        node = self.nodes[0]
        # The last day of a week: headers of three weeks are then close by.
        self.now = (int(time.time()) // WEEK - 1) * WEEK + 6 * DAY + 12 * 3600
        for n in self.nodes:
            n.setmocktime(self.now)
        script = "raw(0020" + "11" * 32 + ")"
        self.generatetodescriptor(node, 5, script)
        assert_equal(node.getblockchaininfo()["initialblockdownload"], False)
        tip, height = node.getbestblockhash(), node.getblockcount()
        old = lambda i: self.now - (3 + i) * WEEK

        self.attack("Headers with old keys", lambda i: msg_headers([CBlockHeader(self.make_block(tip, height + 1, old(i)))]))
        self.attack("Blocks with old keys", lambda i: msg_block(self.make_block(tip, height + 1, old(i))))
        self.attack("Blocks with future keys", lambda i: msg_block(self.make_block(tip, height + 1, self.now + (3 + i) * WEEK)))

        def compact(i):
            message = HeaderAndShortIDs()
            message.initialize_from_block(self.make_block(tip, height + 1, old(i)), prefill_list=[0], use_witness=True)
            return msg_cmpctblock(message.to_p2p())
        self.attack("Compact blocks with old keys", compact)
        self.attack("Blocks without a known parent", lambda i: msg_block(self.make_block("77" * 32, 9, old(i))))
        self.attack("Headers with the present key", lambda i: msg_headers([CBlockHeader(self.make_block(tip, height + 1, self.now, nonce=i))]), ignored=False)

        self.attack("Headers with the key of last week", lambda i: msg_headers([CBlockHeader(self.make_block(tip, height + 1, self.now - 6 * DAY - 13 * 3600, nonce=i))]))
        # Two keys stay in memory, so changing between them costs nothing after the first time.
        for name in ("first time", "again"):
            times = [self.now - 5 * DAY + 60, self.now, self.now + 23 * 3600]
            seconds = self.attack(f"Headers with every key that is allowed, {name}", lambda i: msg_headers([CBlockHeader(self.make_block(tip, height + 1, times[i % 3], nonce=100 + i))]), ignored=False)
        assert seconds < 1, seconds

        self.log.info("The node still follows the chain")
        assert_equal(node.getbestblockhash(), tip)
        self.generatetodescriptor(self.nodes[1], 1, script)
        assert_equal(node.getblockcount(), height + 1)

        self.log.info("A node that was away for a month still catches up")
        self.stop_node(1)
        for week in range(1, 5):
            node.setmocktime(self.now + week * WEEK)
            self.generatetodescriptor(node, 2, script, sync_fun=self.no_op)
        self.start_node(1)
        self.nodes[1].setmocktime(self.now + 4 * WEEK)
        self.connect_nodes(0, 1)
        self.sync_blocks()


if __name__ == '__main__':
    RandomXDosTest(__file__).main()
