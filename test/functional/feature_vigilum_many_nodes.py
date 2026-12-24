#!/usr/bin/env python3
# Copyright (c) 2026-present The Vigilum Core developers
# Distributed under the MIT software license, see the accompanying
# file COPYING or http://www.opensource.org/licenses/mit-license.php.
"""Run a network of 16 nodes through chaos: forks, splits, crashes and payments at the same time.

In the end all nodes must agree on every coin, and no coin may have been made or lost.
The random seed is in the log. Use --randomseed to repeat a run.
"""
from decimal import Decimal
import random

from test_framework.authproxy import JSONRPCException
from test_framework.test_framework import BitcoinTestFramework
from test_framework.util import assert_equal, assert_greater_than

ROUNDS = 45
WALLETS = 6


class ManyNodesTest(BitcoinTestFramework):
    def set_test_params(self):
        self.setup_clean_chain = True
        self.num_nodes = 16
        self.wallet_names = []
        self.extra_args = [["-testmldsa", "-testblocksperyear=30", "-keypool=10", "-dbcache=4", "-par=1", "-maxconnections=40", "-debug=0"]] * self.num_nodes

    def skip_test_if_missing_module(self):
        self.skip_if_no_wallet()

    def setup_network(self):
        self.setup_nodes()
        self.links = set()
        for i in range(self.num_nodes):
            self.links.add((i, (i + 1) % self.num_nodes))
        while len(self.links) < self.num_nodes * 2:
            a, b = random.sample(range(self.num_nodes), 2)
            if (a, b) not in self.links and (b, a) not in self.links:
                self.links.add((a, b))
        self.cut = set()
        for a, b in self.links:
            self.connect_nodes(a, b)

    def mine(self, index, count):
        address = self.addresses[random.randrange(WALLETS)]
        self.generatetoaddress(self.nodes[index], count, address, sync_fun=self.no_op)

    def pay(self):
        source, target = random.sample(range(WALLETS), 2)
        wallet = self.wallets[source]
        try:
            if wallet.getbalance() > 10:
                wallet.sendtoaddress(self.wallets[target].getnewaddress(), Decimal(random.randrange(1, 1000)) / 100)
                self.paid += 1
        except JSONRPCException as e:
            # All coins can be waiting for a confirmation, or be replaced on another branch.
            assert "Insufficient funds" in e.error["message"] or "mempool" in e.error["message"], e.error

    def split(self):
        group = set(random.sample(range(self.num_nodes), random.randrange(1, self.num_nodes // 2)))
        self.cut = {(a, b) for a, b in self.links if (a in group) != (b in group)}
        for a, b in self.cut:
            self.disconnect_nodes(a, b)
        self.splits += 1

    def heal(self):
        for a, b in self.cut:
            self.connect_nodes(a, b)
        self.cut = set()
        # Two chains can have the same amount of work. Nodes then keep the one they saw first, until the next block.
        self.wait_until(lambda: len({n.getblockchaininfo()["chainwork"] for n in self.nodes}) == 1, timeout=120)

    def crash(self):
        index = random.randrange(self.num_nodes)
        self.nodes[index].kill_process()
        self.start_node(index)
        if index < WALLETS:
            self.nodes[index].loadwallet("w")
            self.wallets[index] = self.nodes[index].get_wallet_rpc("w")
        for a, b in self.links - self.cut:
            if index in (a, b):
                self.connect_nodes(a, b)
        self.crashes += 1

    def audit(self):
        n0 = self.nodes[0]
        tips = {n.getbestblockhash() for n in self.nodes}
        assert_equal(len(tips), 1)
        coins = {n.gettxoutsetinfo()["hash_serialized_3"] for n in self.nodes}
        assert_equal(len(coins), 1)
        supply = n0.getsupplyinfo()
        assert all(n.getsupplyinfo() == supply for n in self.nodes)
        total = n0.gettxoutsetinfo("none")["total_amount"]
        assert_equal(total + supply["pot"], supply["issued"])
        return total, supply

    def run_test(self):
        self.paid = self.splits = self.crashes = 0
        self.wallets = []
        for n in self.nodes[:WALLETS]:
            n.createwallet("w", load_on_startup=False)
            self.wallets.append(n.get_wallet_rpc("w"))
        self.addresses = [w.getnewaddress() for w in self.wallets]
        for i in range(WALLETS):
            self.generatetoaddress(self.nodes[i], 2, self.addresses[i])
        self.generatetoaddress(self.nodes[0], 100, self.addresses[0])

        self.log.info("Forks, splits, crashes and payments")
        forks = 0
        for r in range(ROUNDS):
            for _ in range(random.randrange(6)):
                self.pay()
            what = random.random()
            if what < 0.35:
                # Two miners find a block at the same time.
                for i in random.sample(range(self.num_nodes), 2):
                    self.mine(i, 1)
                forks += 1
            else:
                self.mine(random.randrange(self.num_nodes), random.randrange(1, 4))
            if self.cut and random.random() < 0.4:
                self.heal()
            elif not self.cut and random.random() < 0.35:
                self.split()
            if random.random() < 0.15:
                self.crash()
        self.heal()
        # One more block decides between chains that are equally long.
        self.generatetoaddress(self.nodes[7], 1, self.addresses[0], sync_fun=self.sync_blocks)
        self.log.info(f"{forks} forks, {self.splits} splits, {self.crashes} crashes, {self.paid} payments, height {self.nodes[0].getblockcount()}")
        assert_greater_than(self.paid, 20)
        self.audit()

        self.log.info("Let every payment confirm. The wallets together hold exactly all coins")
        for n in self.nodes[:WALLETS]:
            # Loading a wallet sends its unconfirmed payments again.
            n.unloadwallet("w")
            n.loadwallet("w")
        for _ in range(30):
            pending = [t for n in self.nodes for t in n.getrawmempool()]
            if not pending:
                break
            for i in range(self.num_nodes):
                self.generatetoaddress(self.nodes[i], 1, self.addresses[0], sync_fun=self.sync_blocks)
        assert_equal(pending, [])
        total, supply = self.audit()
        held = 0
        for w in self.wallets:
            w.syncwithvalidationinterfacequeue()
            mine = w.getbalances()["mine"]
            held += mine["trusted"] + mine["untrusted_pending"] + mine["immature"]
        assert_equal(held, total)
        assert_greater_than(supply["pot"], 0)


if __name__ == '__main__':
    ManyNodesTest(__file__).main()
