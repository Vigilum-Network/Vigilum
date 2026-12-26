#!/usr/bin/env python3
# Copyright (c) 2026-present The Vigilum Core developers
# Distributed under the MIT software license, see the accompanying
# file COPYING or http://www.opensource.org/licenses/mit-license.php.
"""Test what the block explorer says about votes, against a count of all blocks: also after reorgs and a new index."""
import http.client
import json
import os
import subprocess
import sys
import time

from test_framework.messages import COIN
from test_framework.test_framework import BitcoinTestFramework
from test_framework.util import assert_equal, p2p_port, rpc_port

FIRST, INTERVAL, VOTING, COUNT, CHANGE = 221, 40, 14, 21, 28
ANSWERS = ("halve", "keep", "double")


class ExplorerVotesTest(BitcoinTestFramework):
    def set_test_params(self):
        self.setup_clean_chain = True
        self.num_nodes = 1
        self.wallet_names = []
        self.extra_args = [["-testmldsa", "-testblocksperyear=1000", f"-testfirstvote={FIRST}", "-keypool=20"]]

    def skip_test_if_missing_module(self):
        self.skip_if_no_wallet()

    def ask(self, path, code=200, port=None):
        connection = http.client.HTTPConnection("127.0.0.1", port or self.port, timeout=60)
        try:
            connection.request("GET", path)
            response = connection.getresponse()
            body = response.read()
        finally:
            connection.close()
        if response.status == 429: # this test asks more than one visitor may
            time.sleep(0.5)
            return self.ask(path, code, port)
        assert_equal(response.status, code)
        return json.loads(body)

    def start_server(self):
        server = os.path.join(self.config["environment"]["SRCDIR"], "contrib", "vigilum", "web", "server.py")
        self.server = subprocess.Popen([sys.executable, server, "--port", str(self.port), "--swap-port", str(self.swap_port), "--swap-address", self.site, "--rpc-port", str(rpc_port(0)), "--interval", "0.2",
                                        "--cookie", str(self.nodes[0].chain_path / ".cookie"), "--database", os.path.join(self.options.tmpdir, "explorer.sqlite")], stdout=subprocess.DEVNULL)

    def stop_server(self):
        self.server.terminate()
        self.server.wait()

    def ready(self):
        """The index is at the last block of the node."""
        node = self.nodes[0]
        try:
            status = self.ask("/api/status")
            return self.ask("/api/vote")["height"] == status["height"] == node.getblockcount() and self.ask("/api/blocks")["blocks"][0]["hash"] == node.getbestblockhash()
        except (OSError, AssertionError):
            return False

    def mine_until(self, height):
        """The next block has this height."""
        self.generatetoaddress(self.nodes[0], height - 1 - self.nodes[0].getblockcount(), self.miner)
        self.wait_until(self.ready)

    def check(self):
        """Compare everything with a count of the blocks, made here."""
        node, coins, states, fee, following = self.nodes[0], {}, {}, 10 * COIN, 10 * COIN
        votes = [0, 0, 0]
        tip = node.getblockcount()
        for height in range(1, tip + 1):
            vote, place = divmod(height - FIRST, INTERVAL)
            if place == 0:
                votes = [0, 0, 0]
            for tx in node.getblock(node.getblockhash(height), 2)["tx"]:
                for vin in tx["vin"]:
                    old = coins.pop((vin.get("txid"), vin.get("vout")), None)
                    if old and old["counts"] and vote == old["vote"] and place < COUNT:
                        votes[old["answer"]] -= old["value"]
                for out in tx["vout"]:
                    if ballot := out.get("ballot"):
                        coin = {"vote": ballot["vote"], "answer": ANSWERS.index(ballot["answer"]), "value": int(out["value"] * COIN), "address": ballot["address"], "txid": tx["txid"], "n": out["n"], "height": height}
                        coin["counts"] = vote == coin["vote"] and place < VOTING
                        if coin["counts"]:
                            votes[coin["answer"]] += coin["value"]
                        coins[tx["txid"], out["n"]] = coin
            if vote >= 0 and place == COUNT - 1:
                supply = node.getsupplyinfo(height)
                needed = int(supply["circulating"] * COIN) / 10
                following = fee
                if sum(votes) >= needed:
                    if votes[0] * 3 >= sum(votes) * 2:
                        following = max(fee // 2, COIN // 100)
                    if votes[2] * 3 >= sum(votes) * 2:
                        following = min(fee * 2, 10 * COIN)
                states[vote] = (votes[:], fee, following)
            if vote >= 0 and place == CHANGE - 1:
                fee = following
        answer = self.ask("/api/vote")
        assert_equal((answer["token_fee"], answer["next_token_fee"], self.ask("/api/status")["token_fee"]), (fee, following, fee))
        vote, place = divmod(tip + 1 - FIRST, INTERVAL)
        phase = "before" if vote < 0 else "voting" if place < VOTING else "holding" if place < COUNT else "counted" if place < CHANGE else "waiting"
        assert_equal((answer["phase"], answer["vote"]["number"]), (phase, max(vote, 0)))
        assert_equal(self.ask("/api/status")["vote"], vote if phase in ("voting", "holding") else None)
        assert_equal([answer["vote"][key] for key in ANSWERS], [0, 0, 0] if place == 0 or vote < 0 else votes)
        assert_equal([(p["vote"]["number"], [p["vote"][key] for key in ANSWERS], p["token_fee"], p["next_token_fee"]) for p in answer["past"]], [(n, *states[n]) for n in sorted(states, reverse=True)][:12])
        assert_equal(self.ask("/site.json", port=self.swap_port), {**self.ask("/site.json", port=self.swap_port), "launch": fee * 54 // 100, "chain": fee})
        # Every ballot, at its own address: a part of the balance, and with what a wallet needs to spend it.
        for coin in coins.values():
            mine, spendable = self.ask(f"/api/address/{coin['address']}"), self.ask(f"/api/address/{coin['address']}/coins")
            facts = {"vote": coin["vote"], "answer": ANSWERS[coin["answer"]]}
            assert_equal((mine["balance"], mine["ballots"]), (coin["value"], [{**facts, "value": coin["value"]}]))
            assert_equal((spendable["coins"], spendable["ballots"]), ([], [{"txid": coin["txid"], "n": coin["n"], "value": coin["value"], "height": coin["height"], "coinbase": False, **facts}]))
        return coins

    def run_test(self):
        node = self.nodes[0]
        self.port, self.swap_port = p2p_port(5), p2p_port(6)
        node.createwallet("w")
        self.miner = node.getnewaddress()
        self.site = node.getnewaddress()
        self.start_server()
        try:
            self.run_votes(node)
        finally:
            self.stop_server()

    def run_votes(self, node):
        self.log.info("Before the first vote")
        self.mine_until(FIRST - 1)
        self.check()
        self.mine_until(FIRST)
        self.check()

        self.log.info("A vote that waits, and one in a block")
        txid = node.vote("halve", 1000)["txids"][0]
        self.wait_until(lambda: self.ask("/api/status")["mempool"] == 1)
        out = next(o for o in self.ask(f"/api/tx/{txid}")["outputs"] if o["ballot"])
        assert_equal((out["ballot"], out["value"]), ({"vote": 0, "answer": "halve"}, 1000 * COIN))
        mine = self.ask(f"/api/address/{out['address']}")
        assert_equal((mine["balance"], mine["ballots"], mine["pending"]), (0, [{"vote": 0, "answer": "halve", "value": 1000 * COIN}], [{"txid": txid, "change": 1000 * COIN, "tokens": []}]))
        assert_equal(self.ask(f"/api/address/{out['address']}/coins")["ballots"][0]["height"], None)
        self.mine_until(FIRST + 1)
        assert_equal(len(self.check()), 1)
        assert_equal([(x["txid"], x["kind"]) for x in self.ask("/api/latest")["transactions"][:1]], [(txid, "vote")])

        self.log.info("Another answer replaces it: the old ballot is an input of the new one")
        self.vote_again = node.vote("double", 2000)["txids"][0]
        self.mine_until(FIRST + 2)
        assert {"vote": 0, "answer": "halve"} in [i["ballot"] for i in self.ask(f"/api/tx/{self.vote_again}")["inputs"]]
        self.check()

        self.log.info("Enough votes to halve the cost")
        node.vote("halve", int(node.getsupplyinfo()["circulating"] * 11 / 100))
        for height in (FIRST + 3, FIRST + VOTING, FIRST + COUNT - 1, FIRST + COUNT, FIRST + CHANGE - 1, FIRST + CHANGE, FIRST + INTERVAL):
            self.mine_until(height)
            self.check()
        assert_equal(self.ask("/api/vote")["token_fee"], 5 * COIN)

        self.log.info("A second vote without a result, and blocks that are replaced over the count and the change")
        node.vote("keep", 500)
        self.mine_until(FIRST + INTERVAL + CHANGE + 2)
        self.check()
        for back in (FIRST + INTERVAL + COUNT - 1, FIRST + CHANGE - 1, FIRST + COUNT - 1):
            old = node.getblockhash(back)
            node.invalidateblock(old)
            self.wait_until(self.ready)
            self.check()
            node.reconsiderblock(old)
            self.wait_until(self.ready)
            self.check()

        self.log.info("A new index gives the same")
        before = self.ask("/api/vote")
        self.stop_server()
        for name in ("explorer.sqlite", "explorer.sqlite-wal", "explorer.sqlite-shm"):
            path = os.path.join(self.options.tmpdir, name)
            if os.path.exists(path):
                os.remove(path)
        self.start_server()
        self.wait_until(self.ready)
        assert_equal(self.ask("/api/vote"), before)
        self.check()

        self.log.info("Search")
        for text in ("vote", "Stemmen", "DAO"):
            assert_equal(self.ask(f"/api/search?q={text}"), {"type": "vote"})
        self.ask("/api/vote/1", code=404)


if __name__ == '__main__':
    ExplorerVotesTest(__file__).main()
