#!/usr/bin/env python3
# Copyright (c) 2026-present The Vigilum Core developers
# Distributed under the MIT software license, see the accompanying
# file COPYING or http://www.opensource.org/licenses/mit-license.php.
"""Test vigilum-miner: blocks with and without payments, a new tip, a restart of the node and mistakes of the user."""

import signal
import subprocess
import time

from test_framework.test_framework import BitcoinTestFramework
from test_framework.util import assert_equal, assert_greater_than

RULES = ["-testrandomx", "-testmldsa", "-testblocksperyear=1000"]


class VigilumMinerTest(BitcoinTestFramework):
    def set_test_params(self):
        self.setup_clean_chain = True
        self.num_nodes = 1
        self.wallet_names = []
        self.rpc_timeout = 240
        self.extra_args = [RULES + ["-keypool=20", "-fallbackfee=0.001"]]

    def skip_test_if_missing_module(self):
        self.skip_if_no_wallet()

    def command(self, address, *args):
        # One thread in light mode: tests must also run on small computers.
        return [self.config_binary, "-regtest", *RULES, f"-datadir={self.nodes[0].datadir_path}", "-light", "-threads=1", f"-address={address}", *args]

    def mine(self, address, blocks, *args):
        result = subprocess.run(self.command(address, f"-blocks={blocks}", *args), capture_output=True, text=True, timeout=240)
        assert_equal((result.returncode, result.stderr), (0, ""))
        assert_equal(result.stdout.count("FOUND BLOCK"), blocks)
        assert "has not been audited" in result.stdout
        return result.stdout

    def refuse(self, address, message, *args):
        result = subprocess.run(self.command(address, *args), capture_output=True, text=True, timeout=60)
        assert_equal(result.returncode, 1)
        assert message in result.stderr, result.stderr

    def run_test(self):
        node = self.nodes[0]
        self.config_binary = self.binary_paths.vigilumminer
        node.createwallet("miner")
        address = node.getnewaddress()

        self.log.info("Mistakes of the user get a clear answer")
        self.refuse("nonsense", "not an address of this network")
        self.refuse("tvglm1qqqqsyqcyq5rqwzqfpg9scrgwpugpzysnzs23v9ccrydpk8qarc0sen5jzx", "not an address of this network")
        self.refuse("bcrt1qw508d6qejxtdg4y5r3zarvary0c5xw7kygt080", "not a")
        self.refuse(address, "-threads must be", "-threads=0")

        self.log.info("Mine blocks and receive the rewards")
        self.mine(address, 5)
        assert_equal(node.getblockcount(), 5)
        for height in range(1, 6):
            coinbase = node.getblock(node.getblockhash(height), 2)["tx"][0]
            assert_equal(coinbase["vout"][0]["scriptPubKey"]["address"], address)

        self.log.info("A block with a payment and its fee")
        for _ in range(15): # 750 blocks: rewards can be spent after 720
            self.generatetoaddress(node, 50, address)
        payment = node.sendtoaddress(node.getnewaddress(), 1)
        self.mine(address, 1, "-threads=2")
        assert payment in node.getblock(node.getbestblockhash())["tx"]
        assert_greater_than(node.getsupplyinfo()["pot"], 0)

        self.log.info("Keep mining when the node restarts")
        with subprocess.Popen(self.command(address), stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True) as miner:
            try:
                height = node.getblockcount()
                self.wait_until(lambda: node.getblockcount() > height)
                self.stop_node(0)
                time.sleep(3)
                self.start_node(0)
                node.loadwallet("miner")
                height = node.getblockcount()
                self.wait_until(lambda: node.getblockcount() > height + 1)
                miner.send_signal(signal.SIGINT)
                output = miner.communicate(timeout=60)[0]
            finally:
                if miner.poll() is None:
                    miner.kill()
        assert_equal(miner.returncode, 0)
        for text in ("Waiting: ", "The node answers again", "Stopped."):
            assert text in output, output
        assert "refused" not in output


if __name__ == "__main__":
    VigilumMinerTest(__file__).main()
