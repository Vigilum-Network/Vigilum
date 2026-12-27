#!/usr/bin/env python3
# Copyright (c) 2026-present The Vigilum Core developers
# Distributed under the MIT software license, see the accompanying
# file COPYING or http://www.opensource.org/licenses/mit-license.php.
"""A slow device, such as a phone, keeps its peer while it checks many headers.

Checking 2000 headers with RandomX takes minutes there. Meanwhile the node cannot look at the blocks that it asked for.
To make this computer slow, the test stops the process for more than a minute in the middle of that check. A second node
is stopped for as long while it only waits for blocks: it still has to drop the peer.
"""
import signal
import time

from test_framework.messages import CBlockHeader, from_hex, msg_headers
from test_framework.p2p import P2PInterface, p2p_lock
from test_framework.test_framework import BitcoinTestFramework

FIRST = 20
MORE = 480
STOPPED = 65 # seconds. A block has to arrive within 60.


class SlowDeviceTest(BitcoinTestFramework):
    def set_test_params(self):
        self.setup_clean_chain = True
        self.num_nodes = 3
        self.extra_args = [["-testrandomx", "-testmldsa", "-testblocksperyear=10000"]] * 3
        self.rpc_timeout = 240

    def setup_network(self):
        self.setup_nodes()

    def run_test(self):
        source, checks, waits = self.nodes
        # Every 20 seconds a block, until now. Otherwise mining gets harder. The other nodes use the real clock.
        start = int(time.time()) - (FIRST + MORE) * 20
        for height in range(0, FIRST + MORE, 20):
            source.setmocktime(start + height * 20)
            self.generatetodescriptor(source, 20, "raw(0020" + "11" * 32 + ")", sync_fun=self.no_op)
        hashes = source.batch([source.getblockhash.get_request(height) for height in range(1, FIRST + MORE + 1)])
        hashes = [reply["result"] for reply in hashes]
        headers = source.batch([source.getblockheader.get_request(block, False) for block in hashes])
        headers = [from_hex(CBlockHeader(), reply["result"]) for reply in headers]

        self.log.info("Both nodes ask for blocks, and do not get them")
        peers = []
        for node in (checks, waits):
            peer = node.add_p2p_connection(P2PInterface())
            peer.send_and_ping(msg_headers(headers[:FIRST]))
            peer.wait_until(lambda: "getdata" in peer.last_message)
            peers.append(peer)

        self.log.info("One of them stops while it checks headers, the other one while it waits")
        peers[0].send_without_ping(msg_headers(headers[FIRST:]))
        time.sleep(0.1)
        assert checks.getblockchaininfo()["headers"] == FIRST, "This computer is too fast for this test"
        for node in (checks, waits):
            node.process.send_signal(signal.SIGSTOP)
        time.sleep(STOPPED)
        with waits.assert_debug_log(["Timeout downloading block"], timeout=20):
            for node in (checks, waits):
                node.process.send_signal(signal.SIGCONT)
        peers[1].wait_for_disconnect()

        self.log.info("The node that checked headers keeps its peer")
        with checks.assert_debug_log([], unexpected_msgs=["Timeout downloading block"]):
            self.wait_until(lambda: checks.getblockchaininfo()["headers"] == FIRST + MORE, timeout=120)
            peers[0].sync_with_ping()
            time.sleep(3)
        with p2p_lock:
            assert peers[0].is_connected


if __name__ == '__main__':
    SlowDeviceTest(__file__).main()
