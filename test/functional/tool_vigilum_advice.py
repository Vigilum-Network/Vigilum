#!/usr/bin/env python3
# Copyright (c) 2026-present The Vigilum Core developers
# Distributed under the MIT software license, see the accompanying
# file COPYING or http://www.opensource.org/licenses/mit-license.php.
"""Test questions for advice in the block explorer, against a count of all blocks: borders of the period, tricks, reorgs and changed questions."""
import http.client
import json
import os
import subprocess
import sys
import time
from decimal import Decimal

from test_framework.messages import COIN, CTxOut, tx_from_hex
from test_framework.test_framework import BitcoinTestFramework
from test_framework.util import assert_equal, p2p_port, rpc_port

START, ENDS, COUNT = 210, 215, 220
NOTE = b"VGLMA1".hex()


def question(number=1, **changes):
    both = lambda text: {"nl": f"{text} {number} é", "en": f"{text} {number}"}
    return {"from": "ArcticOwl", "start": START, "voting_ends": ENDS, "count": COUNT, "title": both("Title"), "text": both("A longer text"), "answers": [both("Yes"), both("No"), both("Other")]} | changes


class AdviceTest(BitcoinTestFramework):
    def set_test_params(self):
        self.setup_clean_chain = True
        self.num_nodes = 1
        self.wallet_names = []
        self.extra_args = [["-testmldsa", "-testblocksperyear=1000", "-keypool=20"]]

    def skip_test_if_missing_module(self):
        self.skip_if_no_wallet()

    def ask(self, path):
        connection = http.client.HTTPConnection("127.0.0.1", self.port, timeout=60)
        try:
            connection.request("GET", path)
            response = connection.getresponse()
            body = response.read()
        finally:
            connection.close()
        if response.status == 429: # this test asks more than one visitor may
            time.sleep(0.5)
            return self.ask(path)
        assert_equal(response.status, 200)
        return json.loads(body)

    def start_server(self):
        server = os.path.join(self.config["environment"]["SRCDIR"], "contrib", "vigilum", "web", "server.py")
        self.server = subprocess.Popen([sys.executable, server, "--port", str(self.port), "--rpc-port", str(rpc_port(0)), "--interval", "0.2", "--questions", self.file,
                                        "--cookie", str(self.nodes[0].chain_path / ".cookie"), "--database", os.path.join(self.options.tmpdir, "explorer.sqlite")], stdout=subprocess.DEVNULL)
        self.wait_until(self.ready)

    def stop_server(self):
        self.server.terminate()
        self.server.wait()

    def ready(self):
        node = self.nodes[0]
        try:
            return self.ask("/api/questions")["height"] == node.getblockcount() and self.ask("/api/blocks")["blocks"][0]["hash"] == node.getbestblockhash()
        except (OSError, AssertionError):
            return False

    def write(self, value):
        with open(self.file + ".new", "w", encoding="utf-8") as f:
            f.write(value if isinstance(value, str) else json.dumps(value))
        os.replace(self.file + ".new", self.file)

    def mine_until(self, height):
        """The next block has this height."""
        self.generatetoaddress(self.nodes[0], height - 1 - self.nodes[0].getblockcount(), self.miner)
        self.wait_until(self.ready)

    def give(self, notes, value=100, spend=None, ballot=False):
        """An answer, by hand: a coin to this wallet and notes after it. notes: data in hex."""
        node = self.nodes[0]
        outputs = [{node.getnewaddress(): value}, *[{"data": note} for note in notes[:1]]]
        inputs = [spend] if spend else []
        funded = node.fundrawtransaction(node.createrawtransaction(inputs, outputs), {"changePosition": len(outputs), "lockUnspents": True, "add_inputs": True})
        tx = tx_from_hex(funded["hex"])
        for note in notes[1:]: # the node makes only one
            tx.vout.insert(-1, CTxOut(0, bytes.fromhex("6a" + f"{len(note) // 2:02x}" + note)))
            tx.vout[-1].nValue -= 2000 # for the fee
        if ballot:
            tx.vout[0].scriptPubKey = bytes.fromhex("05" + "00000000" + "0275") + tx.vout[0].scriptPubKey
            tx.vout[-1].nValue -= 2000
        txid = node.sendrawtransaction(node.signrawtransactionwithwallet(tx.serialize().hex())["hex"])
        node.lockunspent(False, [{"txid": txid, "vout": 0}])
        return {"txid": txid, "vout": 0}

    def spend(self, coin):
        node = self.nodes[0]
        node.lockunspent(True, [coin])
        value = node.gettxout(coin["txid"], coin["vout"])["value"]
        raw = node.createrawtransaction([coin], [{node.getnewaddress(): value - Decimal("0.001")}])
        return node.sendrawtransaction(node.signrawtransactionwithwallet(raw)["hex"])

    def check(self, expected=None):
        """Compare every question with a count made here from the blocks."""
        node, answer = self.nodes[0], self.ask("/api/questions")
        tip = node.getblockcount()
        blocks = [node.getblock(node.getblockhash(h), 2) for h in range(1, tip + 1)]
        spent = {(vin["txid"], vin["vout"]): b["height"] for b in blocks for tx in b["tx"] for vin in tx["vin"] if "txid" in vin}
        for q in answer["questions"]:
            votes = [0] * len(q["answers"])
            for b in blocks[q["start"] - 1:q["voting_ends"]]:
                for tx in b["tx"]:
                    notes = [o["scriptPubKey"]["hex"][4:] for o in tx["vout"][1:] if o["scriptPubKey"]["hex"].startswith("6a27" + NOTE)]
                    notes = [n for n in notes if len(n) == 78 and n[-2:] != "00"]
                    first = tx["vout"][0]
                    if notes and notes[0][12:76] == q["id"] and "address" in first["scriptPubKey"] and int(notes[0][-2:], 16) <= len(votes) and spent.get((tx["txid"], 0), 10**9) > min(q["count"], tip):
                        votes[int(notes[0][-2:], 16) - 1] += int(first["value"] * COIN)
            assert_equal(q["votes"], votes)
            phase = "before" if tip + 1 < q["start"] else "voting" if tip < q["voting_ends"] else "holding" if tip < q["count"] else "counted"
            assert_equal(q["phase"], phase)
            assert_equal(q["needed"], -(-int(node.getsupplyinfo(min(tip, q["count"]))["circulating"] * COIN) // 10))
        assert_equal(self.ask("/api/status")["questions"], [q["id"] for q in answer["questions"] if q["phase"] in ("voting", "holding")])
        if expected is not None:
            assert_equal([v // COIN for v in next(q for q in answer["questions"] if q["title"]["en"] == "Title 1")["votes"]], expected)

    def run_test(self):
        node = self.nodes[0]
        self.port, self.file = p2p_port(5), os.path.join(self.options.tmpdir, "questions.json")
        node.createwallet("w")
        self.miner = node.getnewaddress()
        self.generatetoaddress(node, START - 4, self.miner)
        self.start_server()
        try:
            self.run_questions(node)
        finally:
            self.stop_server()

    def run_questions(self, node):
        titles = lambda: [q["title"]["en"] for q in self.ask("/api/questions")["questions"]]

        self.log.info("No file, a wrong file, and wrong questions beside a good one")
        assert_equal(titles(), [])
        for wrong in ("", "{", "5", "[5, null, \"x\"]", "{\"a\": 1}"):
            self.write(wrong)
            assert_equal(titles(), [])
        both = lambda text: {"nl": text, "en": text}
        self.write([question(9, **c) for c in ({"start": 0}, {"start": "5"}, {"start": True}, {"voting_ends": START - 1}, {"count": ENDS}, {"count": 2**31}, {"from": ""}, {"from": "x" * 41}, {"title": "x"}, {"title": {"nl": "x"}},
                                                {"title": both("a\nb")}, {"title": both("a\u202eb")}, {"title": both("a\u200bb")}, {"title": both(" a")}, {"title": both("x" * 121)}, {"text": both("x" * 1501)}, {"answers": []}, {"answers": [both("a")]},
                                                {"answers": [both("a"), both("a")]}, {"answers": [both(str(i)) for i in range(7)]}, {"done": both("")}, {"done": {**both("a"), "txid": "x"}})] + [question()])
        assert_equal(titles(), ["Title 1"])

        self.log.info("The id is that of the extension: the same question is in extension/test.mjs")
        q = self.ask("/api/questions")["questions"][0]
        assert_equal(q["id"], "ab30447972d45923d65f4104a5a5d745fc9e516197b1348e408eb72866453b7b")
        self.write([question(), question(2, start=START + 2), question(3, start=ENDS + 20, voting_ends=ENDS + 30, count=ENDS + 40)])
        assert_equal(titles(), ["Title 3", "Title 2", "Title 1"])
        note = lambda answer, id=q["id"]: NOTE + id + f"{answer + 1:02x}"
        second = self.ask("/api/questions")["questions"][1]["id"]

        self.log.info("Too early does not count, the first block does")
        self.give([note(0)], 1000)
        self.mine_until(START)
        self.check([0, 0, 0])
        a = self.give([note(0)], 10)
        self.wait_until(lambda: self.ask("/api/status")["mempool"] == 1)
        address = node.gettransaction(a["txid"], verbose=True)["decoded"]["vout"][0]["scriptPubKey"]["address"]
        facts = {"question": q["id"], "answer": 0}
        assert_equal(self.ask(f"/api/address/{address}")["advice"], [{**facts, "value": 10 * COIN}])
        assert_equal(self.ask(f"/api/address/{address}/coins")["coins"], [{"txid": a["txid"], "n": 0, "value": 10 * COIN, "height": None, "coinbase": False, "advice": facts}])
        self.check([0, 0, 0]) # not in a block yet
        self.mine_until(START + 1)
        self.check([10, 0, 0])
        assert_equal(self.ask(f"/api/address/{address}/coins")["coins"], [{"txid": a["txid"], "n": 0, "value": 10 * COIN, "height": START, "coinbase": False, "advice": facts}])
        assert_equal(self.ask(f"/api/address/{address}")["balance"], 10 * COIN)
        assert_equal(self.ask(f"/api/tx/{a['txid']}")["outputs"][0]["advice"], facts)
        assert_equal(self.ask("/api/latest")["transactions"][0]["kind"], "vote")

        self.log.info("Another answer with the same coin replaces it")
        a = self.give([note(1)], 9, spend=a)
        self.mine_until(START + 2)
        self.check([0, 9, 0])

        self.log.info("Tricks: other notes, wrong notes, two notes, and a coin in the vote about the cost")
        self.give([note(3)], 500) # there is no fourth answer
        self.give([NOTE + q["id"] + "00"], 500)
        self.give([note(0) + "00"], 500)
        self.give([note(0)[:-2]], 500)
        self.give([note(0).replace(NOTE, b"VGLMA2".hex())], 500)
        self.give([note(2), note(0)], 7) # only the first one counts
        self.give([note(0)], 500, ballot=True)
        self.give([note(1, second)], 50) # of another question
        self.give(["00" * 5, note(2)], 5) # another note before it does no harm
        self.mine_until(START + 3)
        self.check([0, 9, 12])

        self.log.info("The last block counts, the one after it does not")
        self.mine_until(ENDS)
        late, stays = self.give([note(0)], 20), self.give([note(0)], 40)
        gone = self.give([note(0)], 80)
        self.mine_until(ENDS + 1)
        self.check([140, 9, 12])
        self.give([note(0)], 160)
        self.mine_until(ENDS + 2)
        self.check([140, 9, 12])

        self.log.info("Coins that move before the count do not count, after it they do")
        self.spend(late)
        self.mine_until(COUNT)
        self.check([120, 9, 12])
        self.spend(gone) # in the last block before the count
        self.mine_until(COUNT + 1)
        self.check([40, 9, 12])
        self.spend(stays)
        self.mine_until(COUNT + 3)
        self.check([40, 9, 12])

        self.log.info("Blocks that are replaced")
        for back in (COUNT + 1, COUNT, ENDS, START):
            block = node.getblockhash(back)
            node.invalidateblock(block)
            self.wait_until(self.ready)
            self.check()
            node.reconsiderblock(block)
            self.wait_until(self.ready)
            self.check([40, 9, 12])

        self.log.info("What the owner did can be added. Another word or date in the question makes it another question, without votes")
        done = {"nl": "Gedaan", "en": "Done", "txid": stays["txid"]}
        self.write([question(done=done)])
        found, = self.ask("/api/questions")["questions"]
        assert_equal((found["id"], found["done"]), (q["id"], done))
        self.check([40, 9, 12])
        for changes in ({"title": {"nl": "Title 1 é", "en": "Title 1"}, "text": {"nl": "Anders", "en": "Different"}}, {"answers": question()["answers"][::-1]}, {"count": COUNT + 1}, {"from": "Arcticowl"}):
            self.write([question(**changes)])
            assert_equal([(x["id"] != q["id"], sum(x["votes"])) for x in self.ask("/api/questions")["questions"]], [(True, 0)])
        self.write([question()])

        self.log.info("A new index gives the same")
        before = self.ask("/api/questions")
        self.stop_server()
        for name in os.listdir(self.options.tmpdir):
            if name.startswith("explorer.sqlite"):
                os.remove(os.path.join(self.options.tmpdir, name))
        self.start_server()
        assert_equal(self.ask("/api/questions"), before)


if __name__ == '__main__':
    AdviceTest(__file__).main()
