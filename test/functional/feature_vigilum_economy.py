#!/usr/bin/env python3
# Copyright (c) 2026-present The Vigilum Core developers
# Distributed under the MIT software license, see the accompanying
# file COPYING or http://www.opensource.org/licenses/mit-license.php.
"""Run real nodes through all 108 years of Vigilum's issuance and fee pot.

A year lasts 10 blocks here instead of 1,577,880. The rules are the same.
audit() recomputes every amount from the raw blocks, independently of the C++ code.
"""
from decimal import Decimal

from test_framework.blocktools import add_witness_commitment, create_block, create_coinbase
from test_framework.messages import COIN
from test_framework.test_framework import BitcoinTestFramework
from test_framework.util import assert_equal, assert_greater_than, assert_raises_rpc_error
from test_framework.wallet import MiniWallet

YEAR = 10
SNAPSHOT = 54 * YEAR
CLAIM_END = 59 * YEAR
END = 108 * YEAR
TOTAL = 54_000_000 * COIN
CLAIM_VERSION = 55
MIN_FEE = 10


def units(amount):
    return int(Decimal(str(amount)) * COIN)


def reward_table():
    def years(first):
        rewards = [first]
        while len(rewards) < 54:
            rewards.append(rewards[-1] * 96 // 100)
        return rewards
    first = 0
    for bit in reversed(range(60)):
        if sum(years(first + (1 << bit))) * YEAR <= TOTAL:
            first += 1 << bit
    table = [0] + [r for r in years(first) for _ in range(YEAR)]
    table[-1] += TOTAL - sum(table)
    return table


class VigilumEconomyTest(BitcoinTestFramework):
    def set_test_params(self):
        self.setup_clean_chain = True
        self.num_nodes = 2
        self.noban_tx_relay = True
        args = [f"-testblocksperyear={YEAR}", "-minrelaytxfee=0.00000001"]
        self.extra_args = [args, args + ["-coinstatsindex"]]

    def audit(self, node):
        """Recompute the whole chain from its blocks and compare with what the node says."""
        issued = pot_miners = pot_airdrop = snapshot = 0
        claims = 0
        for height in range(1, node.getblockcount() + 1):
            block = node.getblock(node.getblockhash(height), 3)
            reward = self.rewards[height] if height <= SNAPSHOT else 0
            issued += reward
            locked = tips = claimed = total_fee = 0
            for tx in block["tx"][1:]:
                value_in = 0
                for vin in tx["vin"]:
                    value = units(vin["prevout"]["value"])
                    value_in += value
                    if tx["version"] == CLAIM_VERSION and SNAPSHOT < height <= CLAIM_END and vin["prevout"]["height"] <= SNAPSHOT:
                        bonus = value * (snapshot * 5 // 100) // (TOTAL - snapshot)
                        value_in += bonus
                        claimed += bonus
                        claims += 1
                fee = value_in - sum(units(out["value"]) for out in tx["vout"])
                minimum = MIN_FEE * tx["vsize"]
                assert fee >= minimum
                total_fee += fee
                assert_equal("fee" in tx, tx["version"] != CLAIM_VERSION)
                if height <= SNAPSHOT:
                    locked += minimum
                    tips += fee - minimum
                else:
                    tips += fee
            payout = 0
            if height <= SNAPSHOT:
                pot_miners += locked
                if height == SNAPSHOT:
                    snapshot = pot_miners
                    pot_airdrop = snapshot * 5 // 100
                    pot_miners -= pot_airdrop
            else:
                pot_airdrop -= claimed
                assert pot_airdrop >= 0
                if height <= END:
                    payout = pot_miners // (END - height + 1)
                    pot_miners -= payout
                if height == CLAIM_END:
                    pot_miners += pot_airdrop
                    pot_airdrop = 0
            assert_equal(sum(units(out["value"]) for out in block["tx"][0]["vout"]), reward + tips + payout)

            if len(block["tx"]) > 1:
                assert_equal(node.getblockstats(height, ["totalfee"])["totalfee"], total_fee)

            info = node.getsupplyinfo(height)
            assert_equal(units(info["issued"]), issued)
            assert_equal(units(info["pot_miners"]), pot_miners)
            assert_equal(units(info["pot_airdrop"]), pot_airdrop)
            assert_equal(units(info["circulating"]), issued - pot_miners - pot_airdrop)
            assert_equal(info["year"], (height - 1) // YEAR + 1)
            assert issued <= TOTAL
        # The coins that really exist, counted by the node from its coin database.
        assert_equal(units(node.gettxoutsetinfo("none")["total_amount"]), issued - pot_miners - pot_airdrop)
        return {"pot": pot_miners + pot_airdrop, "airdrop": pot_airdrop, "snapshot": snapshot, "claims": claims}

    def mine_until(self, height):
        while self.nodes[0].getblockcount() < height:
            self.generate(self.wallet, min(50, height - self.nodes[0].getblockcount()), sync_fun=self.no_op)
        self.sync_blocks()

    def make_tx(self, coin, *, fee=None, claim_bonus=None, vsize=0):
        """Spend one coin. By default the fee is exactly the mandatory minimum."""
        tx = self.wallet.create_self_transfer(utxo_to_spend=coin, target_vsize=vsize, fee=Decimal("0.5"))["tx"]
        fee = MIN_FEE * tx.get_vsize() if fee is None else fee
        tx.vout[0].nValue = units(coin["value"]) - fee
        if claim_bonus is not None:
            tx.version = CLAIM_VERSION
            tx.vout[0].nValue += claim_bonus
        return tx

    def send(self, tx):
        return self.nodes[0].sendrawtransaction(tx.serialize().hex(), 0)

    def raw_block(self, txs, coinbase_value):
        node = self.nodes[0]
        height = node.getblockcount() + 1
        coinbase = create_coinbase(height)
        coinbase.vout[0].nValue = coinbase_value
        tip = node.getblockheader(node.getbestblockhash())
        block = create_block(int(tip["hash"], 16), coinbase, ntime=tip["mediantime"] + 1, txlist=txs)
        if txs:
            add_witness_commitment(block)
        block.solve()
        return block.serialize().hex()

    def bonus(self, coin):
        return units(coin["value"]) * (self.snapshot * 5 // 100) // (TOTAL - self.snapshot)

    def run_test(self):
        self.rewards = reward_table()
        assert_equal(sum(self.rewards), TOTAL)
        n0, n1 = self.nodes
        self.wallet = MiniWallet(n0)
        self.mine_until(12 * YEAR)
        coins = self.wallet.get_utxos(mark_as_spent=False)
        coins = [self.wallet.get_utxo(txid=c["txid"], vout=c["vout"]) for c in coins]
        self.test_fees(coins)
        self.fill_pot(coins)
        self.test_snapshot_and_claims()
        self.test_reorg_over_snapshot()
        self.test_end_of_claims()
        self.test_restart_and_reindex()
        self.test_years_60_to_108()

    def test_fees(self, coins):
        n0 = self.nodes[0]
        self.log.info("The mandatory minimum fee goes to the pot, the tip to the miner")
        assert_equal(n0.getmempoolinfo()["minrelaytxfee"], Decimal("0.00010000"))
        coin = coins.pop()
        minimum = MIN_FEE * self.make_tx(coin).get_vsize()
        too_low = self.make_tx(coin, fee=minimum - 1)
        assert_raises_rpc_error(-26, "bad-txns-fee-below-minimum", self.send, too_low)
        reward = self.rewards[n0.getblockcount() + 1]
        assert_equal(n0.submitblock(self.raw_block([too_low], reward)), "bad-txns-fee-below-minimum")

        self.log.info("A miner must take exactly its reward")
        with_tip = self.make_tx(coin, fee=minimum + 12345)
        for txs, right in (([], reward), ([with_tip], reward + 12345)):
            assert_equal(n0.submitblock(self.raw_block(txs, right + 1)), "bad-cb-amount")
            assert_equal(n0.submitblock(self.raw_block(txs, right - 1)), "bad-cb-amount-low")
        self.send(with_tip)
        template = n0.getblocktemplate({"rules": ["segwit"]})
        assert_equal(template["coinbasevalue"], reward + 12345)
        assert_equal(template["transactions"][0]["fee"], 12345)
        before = n0.getsupplyinfo()
        assert_equal(n0.submitblock(self.raw_block([with_tip], reward + 12345)), None)
        assert_equal(units(n0.getsupplyinfo()["pot"]), units(before["pot"]) + minimum)
        self.sync_blocks()

    def fill_pot(self, coins):
        self.log.info("Fill the pot with large transactions")
        for _ in range(20):
            for coin in coins[:5]:
                self.send(self.make_tx(coin, vsize=90_000))
            coins = coins[5:]
            self.generate(self.wallet, 1)
            if len(coins) < 5:
                coins += [self.wallet.get_utxo(confirmed_only=True) for _ in range(5)]
        self.audit(self.nodes[0])
        assert_greater_than(units(self.nodes[0].getsupplyinfo()["pot"]), 50_000_000)

    def test_snapshot_and_claims(self):
        n0, n1 = self.nodes
        self.log.info("No claims before the end of year 54")
        self.mine_until(SNAPSHOT - 1)
        self.old = [self.wallet.get_utxo(confirmed_only=True) for _ in range(12)]
        assert_equal(n0.getsupplyinfo()["next_can_claim"], False)
        assert_raises_rpc_error(-26, "bad-txns-in-belowout", self.send, self.make_tx(self.old[0], claim_bonus=10_000))
        pot = units(n0.getsupplyinfo()["pot"])
        self.mine_until(SNAPSHOT)
        info = n0.getsupplyinfo()
        self.snapshot = pot
        assert_equal(units(info["pot"]), pot)
        assert_equal(units(info["pot_airdrop"]), pot * 5 // 100)
        assert_equal(units(info["issued"]), TOTAL)
        assert_equal(info["next_reward"], 0)
        assert_equal(info["next_can_claim"], True)

        self.log.info("Coins of the snapshot get exactly their share, once")
        coin = self.old.pop()
        assert_greater_than(self.bonus(coin), 10_000)
        assert_raises_rpc_error(-26, "bad-txns-fee-below-minimum", self.send, self.make_tx(coin, claim_bonus=self.bonus(coin) + 1))
        cheat = self.make_tx(coin, claim_bonus=self.bonus(coin) + 1)
        payout = units(info["next_payout"])
        assert_equal(n0.submitblock(self.raw_block([cheat], payout + MIN_FEE * cheat.get_vsize())), "bad-txns-fee-below-minimum")
        claim = self.make_tx(coin, claim_bonus=self.bonus(coin))
        txid = self.first_claim = self.send(claim)
        self.log.info("An unconfirmed coin gets no second bonus")
        claimed_coin = {"txid": txid, "vout": 0, "value": Decimal(claim.vout[0].nValue) / COIN, "height": 0, "coinbase": False}
        assert_raises_rpc_error(-26, "bad-txns-fee-below-minimum", self.send, self.make_tx(claimed_coin, claim_bonus=1))
        self.sync_mempools()
        assert txid in n1.getrawmempool()
        self.generate(n1, 1)
        assert_equal(n0.getmempoolinfo()["size"], 0)
        assert_equal(units(n0.getsupplyinfo()["pot_airdrop"]), pot * 5 // 100 - self.bonus(coin))
        self.log.info("A confirmed claim cannot be claimed again, and a normal payment gets no bonus")
        assert_raises_rpc_error(-26, "bad-txns-fee-below-minimum", self.send, self.make_tx(claimed_coin, claim_bonus=1))
        self.send(self.make_tx(self.old.pop()))
        self.generate(n0, 1)
        assert_equal(self.audit(n0)["claims"], 1)

    def test_reorg_over_snapshot(self):
        n0, n1 = self.nodes
        self.log.info("A reorg over the snapshot changes the airdrop and removes old claims")
        self.disconnect_nodes(0, 1)
        coin = self.old.pop()
        txid = self.send(self.make_tx(coin, claim_bonus=self.bonus(coin)))
        old_supply = n0.getsupplyinfo(SNAPSHOT)
        n0.invalidateblock(n0.getblockhash(SNAPSHOT))
        assert txid not in n0.getrawmempool()
        assert_equal(n0.getsupplyinfo()["pot_airdrop"], 0)
        # One extra transaction before the new snapshot.
        self.send(self.make_tx(self.old.pop(), vsize=90_000))
        self.generate(n0, 1, sync_fun=self.no_op)
        new_supply = n0.getsupplyinfo(SNAPSHOT)
        assert_greater_than(new_supply["pot"], old_supply["pot"])
        self.snapshot = units(new_supply["pot"])

        self.log.info("A reorg after the snapshot keeps claims")
        claim = self.make_tx(coin, claim_bonus=self.bonus(coin))
        txid = self.send(claim)
        self.generate(n0, 1, sync_fun=self.no_op)
        assert_equal(n0.getmempoolinfo()["size"], 0)
        n0.invalidateblock(n0.getbestblockhash())
        assert txid in n0.getrawmempool()
        # Another address, or the node would build the block it just invalidated.
        self.generate(self.wallet, 6, sync_fun=self.no_op)
        self.connect_nodes(0, 1)
        self.sync_blocks()
        assert_equal(n0.getsupplyinfo(), n1.getsupplyinfo())
        self.log.info("A claim that lost its block can still be mined, because the airdrop only grew")
        assert_equal(n1.getrawmempool(), [self.first_claim])
        n0.sendrawtransaction(n1.getrawtransaction(self.first_claim), 0)
        self.generate(n0, 1)
        assert_equal(n1.getrawmempool(), [])
        assert_greater_than(self.audit(n0)["claims"], 0)
        self.audit(n1)

    def test_end_of_claims(self):
        n0, n1 = self.nodes
        self.log.info("What is not claimed in year 59 goes to the miners")
        self.mine_until(CLAIM_END - 1)
        coin = self.old.pop()
        txid = self.send(self.make_tx(coin, claim_bonus=self.bonus(coin)))
        self.sync_mempools()
        before = n0.getsupplyinfo()
        assert_greater_than(before["pot_airdrop"], 0)
        # The last block of year 59 leaves the claim out.
        self.generateblock(n0, output="raw(51)", transactions=[])
        for node in self.nodes:
            assert txid not in node.getrawmempool()
            info = node.getsupplyinfo()
            assert_equal(info["pot_airdrop"], 0)
            assert_equal(info["pot_miners"], before["pot"] - before["next_payout"])
            assert_equal(info["next_can_claim"], False)
        assert_raises_rpc_error(-26, "bad-txns-in-belowout", self.send, self.make_tx(coin, claim_bonus=self.bonus(coin)))
        self.generate(n0, 1)

    def test_restart_and_reindex(self):
        self.log.info("The pot survives a restart, a crash and a reindex")
        n0, n1 = self.nodes
        expected = n0.getsupplyinfo()
        self.restart_node(0)
        assert_equal(n0.getsupplyinfo(), expected)
        self.restart_node(1, extra_args=self.extra_args[1] + ["-reindex-chainstate"])
        self.wait_until(lambda: n1.getblockcount() == expected["height"])
        assert_equal(n1.getsupplyinfo(), expected)
        self.connect_nodes(0, 1)
        self.generate(n0, 3)
        expected = n1.getsupplyinfo()
        n1.kill_process()
        self.start_node(1)
        self.connect_nodes(0, 1)
        self.sync_blocks()
        assert_equal(n1.getsupplyinfo(), expected)

        self.log.info("UTXO snapshots are refused, because they do not contain the pot")
        path = n0.dumptxoutset("utxos.dat", "latest")["path"]
        assert_raises_rpc_error(-32603, "UTXO snapshots are not supported on Vigilum yet", n0.loadtxoutset, path)

    def test_years_60_to_108(self):
        n0, n1 = self.nodes
        self.log.info("Years 60-108: equal parts, and all new fees go to the miner")
        payout = units(n0.getsupplyinfo()["next_payout"])
        assert_greater_than(payout, 0)
        tx = self.make_tx(self.old.pop(), fee=50_000)
        self.send(tx)
        block = n0.getblock(self.generate(n0, 1)[0], 2)
        assert_equal(units(block["tx"][0]["vout"][0]["value"]), payout + 50_000)
        self.mine_until(END - 1)
        assert abs(units(n0.getsupplyinfo()["next_payout"]) - payout) <= 1
        assert_equal(n0.getsupplyinfo()["pot"], n0.getsupplyinfo()["next_payout"])
        self.mine_until(END)

        self.log.info("End of year 108: the pot is empty and exactly 54,000,000 VGLM exist")
        for node in self.nodes:
            info = node.getsupplyinfo()
            assert_equal(info["year"], 108)
            assert_equal(info["pot"], 0)
            assert_equal(info["circulating"], 54_000_000)
            assert_equal(node.gettxoutsetinfo("none")["total_amount"], 54_000_000)

        self.log.info("Year 109: miners only receive fees")
        self.send(self.make_tx(self.old.pop(), fee=70_000))
        block = n0.getblock(self.generate(n0, 1)[0], 2)
        assert_equal(units(block["tx"][0]["vout"][0]["value"]), 70_000)
        assert_equal(n0.submitblock(self.raw_block([], 1)), "bad-cb-amount")
        assert_equal(self.audit(n0)["pot"], 0)
        self.wait_until(lambda: n1.getindexinfo()["coinstatsindex"]["synced"])
        stats = n1.gettxoutsetinfo("muhash")
        assert_equal(stats["total_amount"], 54_000_000)
        assert_equal(stats["total_unspendable_amount"], 0)


if __name__ == '__main__':
    VigilumEconomyTest(__file__).main()
