#!/usr/bin/env python3
# Copyright (c) 2026-present The Vigilum Core developers
# Distributed under the MIT software license, see the accompanying
# file COPYING or http://www.opensource.org/licenses/mit-license.php.
"""Test the separate Vigilum network.

Three nodes run the Vigilum testnet with real proof of work. They must share
blocks and transactions, agree on every balance, and refuse other networks.
"""
from decimal import Decimal

from test_framework.messages import MAGIC_BYTES
from test_framework.p2p import P2PInterface
from test_framework.test_framework import BitcoinTestFramework
from test_framework.util import assert_equal, assert_greater_than

GENESIS = "4d6a40cef9f82c48a5c9b7b5d89e9b951813e5633f54e8e3931e4402fc9e9478"


class VigilumNetworkTest(BitcoinTestFramework):
    def set_test_params(self):
        self.setup_clean_chain = True
        self.num_nodes = 3
        self.chain = "testnet4"
        self.uses_wallet = True
        self.rpc_timeout = 240 # RandomX is slow

    def init_wallet(self, *, node):
        # The framework's own keys are Bitcoin keys, which this network does not have.
        self.nodes[node].createwallet(self.default_wallet_name, load_on_startup=True)

    def skip_test_if_missing_module(self):
        self.skip_if_no_wallet()

    def mine(self, node, count, address):
        done = 0
        while done < count:
            done += len(node.generatetoaddress(min(10, count - done), address, 50_000_000, called_by_framework=True))
        self.sync_blocks()

    def run_test(self):
        n0, n1, n2 = self.nodes
        self.log.info("All nodes start from the same genesis block, which holds no coins")
        for n in self.nodes:
            assert_equal(n.getblockhash(0), GENESIS)
            assert_equal(n.getblockcount(), 0)
            assert_equal(n.gettxoutsetinfo()["total_amount"], 0)
            assert "/Vigilum:" in n.getnetworkinfo()["subversion"]
        assert_equal(n0.getblock(GENESIS, 2)["tx"][0]["vout"][0]["value"], 0)

        self.log.info("Mining is shared by all nodes and rewards are spendable")
        addr0, addr1 = n0.getnewaddress(), n1.getnewaddress()
        assert addr0.startswith("tvglm1") and addr1.startswith("tvglm1")
        self.mine(n0, 721, addr0)
        assert_equal({n.getbestblockhash() for n in self.nodes}, {n0.getbestblockhash()})
        assert_greater_than(n0.getbalance(), 0)

        self.log.info("A payment reaches the other node and is mined by a third")
        txid = n0.sendtoaddress(addr1, 1)
        self.sync_mempools()
        self.mine(n2, 1, addr0)
        assert_equal(n1.getbalance(), Decimal(1))
        assert_equal(n1.gettransaction(txid)["confirmations"], 1)
        assert_equal(len({n.gettxoutsetinfo()["hash_serialized_3"] for n in self.nodes}), 1)

        self.log.info("A Bitcoin address is not accepted")
        assert_equal(n0.validateaddress("tb1qw508d6qejxtdg4y5r3zarvary0c5xw7kxpjzsx")["isvalid"], False)

        self.log.info("A peer that speaks Bitcoin's network magic is disconnected")
        # With v2 transport off, the node reads the magic at once and says why it hangs up.
        self.restart_node(0, extra_args=["-v2transport=0"])
        ours = MAGIC_BYTES["testnet4"]
        MAGIC_BYTES["testnet4"] = b"\xf9\xbe\xb4\xd9"
        try:
            with n0.assert_debug_log(["Header error: Wrong MessageStart f9beb4d9 received"], timeout=10):
                n0.add_p2p_connection(P2PInterface(), wait_for_verack=False, supports_v2_p2p=False, expect_success=False)
            self.wait_until(lambda: all(p["version"] != 0 for p in n0.getpeerinfo()))
        finally:
            MAGIC_BYTES["testnet4"] = ours

        self.log.info("Mainnet and the Bitcoin test chains refuse to start")
        self.stop_node(2)
        self.stop_node(1)
        node = self.nodes[2]
        for chain, message in (("main", "Vigilum mainnet is not live yet"), ("test", "This chain is not available"), ("signet", "This chain is not available")):
            node.replace_in_config([("testnet4=1", f"chain={chain}"), ("[testnet4]", f"[{chain}]")])
            node.assert_start_raises_init_error(expected_msg=f"Error: {message} in Vigilum. Use -testnet4 (Vigilum testnet) or -regtest." if chain != "main" else f"Error: {message}. Use -testnet4 (Vigilum testnet) or -regtest.")
            node.replace_in_config([(f"chain={chain}", "testnet4=1"), (f"[{chain}]", "[testnet4]")])


if __name__ == '__main__':
    VigilumNetworkTest(__file__).main()
