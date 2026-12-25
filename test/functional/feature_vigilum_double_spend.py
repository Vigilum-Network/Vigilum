#!/usr/bin/env python3
# Copyright (c) 2026-present The Vigilum Core developers
# Distributed under the MIT software license, see the accompanying
# file COPYING or http://www.opensource.org/licenses/mit-license.php.
"""Pay a shop, and reverse the payment with more computing power than the rest of the network.

Node 0 belongs to the attacker, node 1 to the shop and node 2 to an honest miner. This works up to
180 blocks (an hour), as on any small chain with proof of work. Deeper payments are safe at nodes that were online.
"""
import time

from test_framework.test_framework import BitcoinTestFramework
from test_framework.util import assert_equal, assert_greater_than

HONEST = "raw(0020" + "11" * 32 + ")"


class DoubleSpendTest(BitcoinTestFramework):
    def set_test_params(self):
        self.setup_clean_chain = True
        self.num_nodes = 3
        self.wallet_names = []
        self.extra_args = [["-testrandomx", "-testmldsa", "-testblocksperyear=1000", "-keypool=20"]] * 3
        self.rpc_timeout = 240

    def skip_test_if_missing_module(self):
        self.skip_if_no_wallet()

    def mine(self, node, count, start):
        """Mine a block every 20 seconds after the given time, which keeps the difficulty the same."""
        for i in range(count):
            node.setmocktime(start + 20 * (i + 1))
            self.generatetodescriptor(node, 1, HONEST, sync_fun=self.no_op)

    def set_time(self, now):
        self.now = now
        for n in self.nodes:
            n.setmocktime(now)

    def run_test(self):
        attacker, shop, honest = self.nodes
        attacker.createwallet("attacker")
        shop.createwallet("shop")
        self.attacker, self.shop = attacker.get_wallet_rpc("attacker"), shop.get_wallet_rpc("shop")
        self.set_time(int(time.time()))
        self.generatetoaddress(attacker, 3, self.attacker.getnewaddress())
        self.set_time(self.now + 740 * 20)
        self.mine(attacker, 725, self.now - 730 * 20)
        self.set_time(self.now)
        self.sync_blocks(timeout=120)
        for confirmations, works in ((6, True), (180, True), (181, False)):
            self.double_spend(attacker, shop, honest, confirmations, works)

    def double_spend(self, attacker, shop, honest, confirmations, works):
        self.log.info(f"Reverse a payment with {confirmations} confirmations: {'works' if works else 'is refused'}")
        coin = self.attacker.listunspent()[0]
        spend = [{"txid": coin["txid"], "vout": coin["vout"]}]
        to_shop, to_self = [self.attacker.signrawtransactionwithwallet(self.attacker.createrawtransaction(spend, [{w.getnewaddress(): coin["amount"] - 1}]))["hex"] for w in (self.shop, self.attacker)]
        self.disconnect_nodes(0, 1)
        payment = shop.sendrawtransaction(to_shop, 0)
        honest.sendrawtransaction(to_shop, 0) # relay between nodes waits for the clock, which stands still here
        start = self.now
        self.set_time(start + (confirmations + 5) * 20)
        self.mine(honest, confirmations, start)
        self.set_time(self.now)
        self.sync_blocks([shop, honest])
        assert_equal(self.shop.gettransaction(payment)["confirmations"], confirmations)
        honest_tip = shop.getbestblockhash()
        old_work = int(shop.getblockchaininfo()["chainwork"], 16)

        attacker.sendrawtransaction(to_self, 0)
        self.mine(attacker, confirmations + 2, start)
        self.set_time(self.now)
        assert_greater_than(int(attacker.getblockchaininfo()["chainwork"], 16), old_work)
        self.connect_nodes(0, 1)
        if works:
            self.sync_blocks()
            assert self.shop.gettransaction(payment)["confirmations"] < 0
            assert_equal(shop.getbestblockhash(), attacker.getbestblockhash())
        else:
            self.wait_until(lambda: any(t["hash"] == attacker.getbestblockhash() for t in shop.getchaintips()))
            self.wait_until(lambda: any("replaces more than 180 blocks" in w for w in shop.getblockchaininfo()["warnings"]))
            assert_equal(shop.getbestblockhash(), honest_tip)
            assert_equal(honest.getbestblockhash(), honest_tip)
            assert_equal(self.shop.gettransaction(payment)["confirmations"], confirmations)


if __name__ == '__main__':
    DoubleSpendTest(__file__).main()
