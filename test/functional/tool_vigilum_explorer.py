#!/usr/bin/env python3
# Copyright (c) 2026-present The Vigilum Core developers
# Distributed under the MIT software license, see the accompanying
# file COPYING or http://www.opensource.org/licenses/mit-license.php.
"""Test the block explorer against the coins of a node: payments, claims of peers, reorgs and bad requests."""
import http.client
import json
import os
import random
import re
import sqlite3
import subprocess
import sys
import time

from test_framework.messages import COIN
from test_framework.segwit_addr import encode_segwit_address
from test_framework.test_framework import BitcoinTestFramework
from test_framework.util import assert_approx, assert_equal, assert_raises_rpc_error, p2p_port, rpc_port

HONEST = "raw(0020" + "11" * 32 + ")"


class ExplorerTest(BitcoinTestFramework):
    def set_test_params(self):
        self.setup_clean_chain = True
        self.num_nodes = 2
        self.wallet_names = []
        self.extra_args = [["-testmldsa", "-testblocksperyear=1000", "-keypool=20"]] * 2

    def skip_test_if_missing_module(self):
        self.skip_if_no_wallet()

    def ask(self, path, body=None, code=200, port=None):
        connection = http.client.HTTPConnection("127.0.0.1", port or self.port, timeout=30)
        connection.request("POST" if body is not None else "GET", path, body)
        response = connection.getresponse()
        data = response.read()
        connection.close()
        if response.status == 429: # this test asks more than one visitor may
            time.sleep(0.5)
            return self.ask(path, body, code, port)
        assert_equal((path, response.status), (path, code))
        return json.loads(data) if path.startswith("/api/") else data

    def wait_for_tip(self):
        self.wait_until(lambda: self.ask("/api/blocks")["blocks"][:1] and self.ask("/api/blocks")["blocks"][0]["hash"] == self.nodes[0].getbestblockhash())

    def check_all_coins(self):
        """The index has exactly the coins of the node."""
        import sqlite3
        db = sqlite3.connect(self.database)
        coins, total = db.execute("SELECT COUNT(*), SUM(value) FROM coins WHERE spent_txid IS NULL").fetchone()
        db.close()
        info = self.nodes[0].gettxoutsetinfo("none")
        assert_equal((coins, total), (info["txouts"], int(info["total_amount"] * COIN)))

    def check_power_now(self, node):
        """The present computing power also falls if no block comes."""
        import importlib.util
        spec = importlib.util.spec_from_file_location("server", os.path.join(self.config["environment"]["SRCDIR"], "contrib", "vigilum", "web", "server.py"))
        server = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(server)
        now = next(getattr(c, "power_now") for c in vars(server).values() if hasattr(c, "power_now"))
        blocks = [(1000 - 20 * i, 1_000_000 - 2000 * i) for i in range(31)] # every 20 seconds 2000 attempts
        assert_equal(now(blocks, 1000), (100, False))
        assert_equal(now(blocks, 1020), (60000 / 620, False))
        assert_equal(now(blocks, 1600), (10, True)) # ten minutes nothing: at most 3 * 2000 / 600
        assert_equal(now(blocks, 990)[1], False) # a clock that is behind
        assert_equal(now(blocks[:1], 1000), (0, False))
        assert_equal(now([], 1000), (0, False))
        status = self.ask("/api/status")
        assert status["hashrate"] > 0
        assert_equal(type(status["hashrate_at_most"]), bool)

    def check_hardest(self):
        """The highest difficulty so far, also when blocks are replaced."""
        db = sqlite3.connect(":memory:")
        db.row_factory = sqlite3.Row
        db.execute("CREATE TABLE blocks (height INTEGER PRIMARY KEY, hash TEXT, time INTEGER)")
        db.execute("CREATE TABLE stats (height INTEGER PRIMARY KEY, work TEXT)")
        import importlib.util
        spec = importlib.util.spec_from_file_location("server", os.path.join(self.config["environment"]["SRCDIR"], "contrib", "vigilum", "web", "server.py"))
        server = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(server)
        explorer = server.Explorer.__new__(server.Explorer)
        explorer.hardest = explorer.looked_at = None
        def chain(start, works, name):
            for table in ("blocks", "stats"):
                db.execute(f"DELETE FROM {table} WHERE height >= ?", (start,))
            total = int(db.execute("SELECT work FROM stats WHERE height = ?", (start - 1,)).fetchone()["work"], 16) if start else 0
            for height, work in enumerate(works, start):
                total += work
                db.execute("INSERT INTO blocks VALUES (?, ?, ?)", (height, f"{name}{height}", 1000 + height))
                db.execute("INSERT INTO stats VALUES (?, ?)", (height, f"{total:064x}"))
            explorer.find_hardest(db)
            return explorer.hardest and (explorer.hardest["height"], explorer.hardest["work"], explorer.hardest["time"])
        assert_equal(chain(0, [], "a"), None)
        assert_equal(chain(0, [900], "a"), None) # the first block of all was not mined on this chain
        assert_equal(chain(1, [5, 9, 9, 4], "a"), (2, 9, 1002))
        assert_equal(chain(5, [3], "a"), (2, 9, 1002))
        assert_equal(chain(6, [12], "a"), (6, 12, 1006))
        assert_equal(chain(6, [7], "b"), (2, 9, 1002)) # replaced: it does not count any more
        assert_equal(chain(1, [6, 1, 8], "c"), (3, 8, 1003))
        db.close()

    def check_stats(self, node):
        self.check_hardest()
        self.check_power_now(node)
        stats = self.ask("/api/stats")
        tip = node.getblockcount()
        assert_equal([b["height"] for b in stats["intervals"]], list(range(tip - 59, tip + 1)))
        times = {h: node.getblockheader(node.getblockhash(h))["time"] for h in range(1, tip + 1)}
        assert_equal([b["seconds"] for b in stats["intervals"]], [max(0, times[b["height"]] - times[b["height"] - 1]) for b in stats["intervals"]])
        assert_equal([b["height"] for b in stats["hashrate"]], list(range(2, tip + 1)))
        for b in stats["hashrate"][29:]:
            assert_approx(b["rate"], float(node.getnetworkhashps(30, b["height"])), 0.001)
        # The schedule and the difficulty: counted from block 1, as the rule for the difficulty does.
        chainwork = {h: int(node.getblockheader(node.getblockhash(h))["chainwork"], 16) for h in range(tip + 1)}
        assert_equal(stats["start_work"], chainwork[1] - chainwork[0])
        assert_equal(stats["schedule"], [{"height": h, "lead": 20 * (h - 1) - (times[h] - times[1]), "work": chainwork[h] - chainwork[h - 1]} for h in range(2, tip + 1)])
        most = max(range(1, tip + 1), key=lambda h: chainwork[h] - chainwork[h - 1]) # the first one, if there are more
        assert_equal(stats["hardest"], {"height": most, "time": times[most], "work": chainwork[most] - chainwork[most - 1]})
        # The same over time: every block and every payment is in one point, and the work is that of all blocks together.
        blocks = [node.getblock(node.getblockhash(h), 2) for h in range(1, tip + 1)]
        paid = {b["height"]: sum(tx["version"] != 56 for tx in b["tx"][1:]) for b in blocks}
        assert_equal(stats["transactions"], [{"height": h, "count": paid[h]} for h in range(tip - 59, tip + 1)])
        for name in ("day", "week", "month", "all"):
            answer = self.ask(f"/api/network?range={name}")
            points, step = answer["points"], answer["step"]
            assert all(b["time"] - a["time"] == step for a, b in zip(points, points[1:]))
            inside = [b for b in blocks if b["time"] >= points[0]["time"]]
            if name == "all":
                assert_equal(len(inside), tip)
            assert_equal((sum(p["blocks"] for p in points), sum(p["payments"] for p in points)), (len(inside), sum(paid[b["height"]] for b in inside)))
            assert_equal(answer["start_work"], stats["start_work"])
            assert_equal(answer["hardest"], stats["hardest"])
            for p in points[:-1]:
                end = p["time"] + step
                last = max((h for h in times if times[h] < end), default=0)
                assert_equal(p["lead"], 20 * (last - 1) - (end - times[1]) if last else None)
                assert_equal(p["blocks"], sum(p["time"] <= b["time"] < p["time"] + step for b in inside))
            if inside:
                work = int(inside[-1]["chainwork"], 16) - int(node.getblock(node.getblockhash(inside[0]["height"] - 1))["chainwork"], 16)
                assert_approx(sum(p["rate"] * p["seconds"] for p in points), work, work * 1e-6)
                assert_equal(sum(p["work"] for p in points), work)
        self.ask("/api/network?range=year", code=400)

    def run_test(self):
        node = self.nodes[0]
        self.port, self.swap_port = p2p_port(5), p2p_port(6)
        self.database = os.path.join(self.options.tmpdir, "explorer.sqlite")
        server = os.path.join(self.config["environment"]["SRCDIR"], "contrib", "vigilum", "web", "server.py")
        self.notes, self.miners = node.datadir_path / "notes.json", node.datadir_path / "miners.txt"
        self.miner_names = node.datadir_path / "miner-names.txt"
        node.createwallet("w")
        self.site = node.get_wallet_rpc("w").getnewaddress() # of the swap site
        self.check_allowed(server)
        self.check_swap_settings(server)
        self.server = subprocess.Popen([sys.executable, server, "--port", str(self.port), "--swap-port", str(self.swap_port), "--swap-address", self.site, "--swap-url", "http://localhost:8055/", "--treasury-notes", str(self.notes), "--miner-addresses", str(self.miners), "--miner-names", str(self.miner_names), "--rpc-port", str(rpc_port(0)), "--interval", "0.2",
                                        "--cookie", str(node.chain_path / ".cookie"), "--database", self.database], stdout=subprocess.DEVNULL)
        try:
            self.run_explorer(node)
        finally:
            self.server.terminate()
            self.server.wait()

    def check_allowed(self, server):
        self.log.info("The node of the public server allows everything that the site asks, and nothing else")
        folder = os.path.dirname(os.path.dirname(server))
        with open(server, encoding="utf-8") as f:
            asked = set(re.findall(r'\brpc\(\s*"([a-z]+)"', f.read()))
        with open(os.path.join(folder, "server", "vigilum.conf"), encoding="utf-8") as f:
            allowed = set(re.search(r"^rpcwhitelist=__cookie__:(.*)$", f.read(), re.M)[1].split(","))
        assert_equal(asked, allowed)
        with open(os.path.join(folder, "server", "vigilum-site.service"), encoding="utf-8") as f:
            assert "--miner-" not in f.read() # the public site shows miners only by their address

    def check_swap_settings(self, server):
        self.log.info("A swap site does not start with a wrong address or name")
        for extra, error in (([], "--swap-address"), (["--swap-address", "x"], "--swap-address"), (["--swap-address", self.site, "--swap-name", "Nobody"], "swap-sites.json"), (["--swap-address", self.site, "--swap-url", "javascript:alert(1)"], "--swap-url")):
            result = subprocess.run([sys.executable, server, "--rpc-port", "1", "--cookie", "x", "--database", "x", "--swap-port", "1", *extra], capture_output=True, text=True)
            assert_equal((result.returncode, error in result.stderr), (2, True))

    def block_volume(self, node, token, height):
        """The coins that swaps moved in this block: from what the settlement paid, not calculated like the explorer does."""
        block = node.getblock(node.getblockhash(height), 2)
        orders = [(tx["txid"], out["n"], out["order"]) for tx in block["tx"][1:] for out in tx["vout"] if out.get("order", {}).get("token") == token]
        swaps = [order for order in orders if order[2]["kind"] in ("buy", "sell")]
        if not swaps:
            return 0
        assert_equal(len(swaps), len(orders)) # then each order has one payment
        settlement, before = block["tx"][-1], None
        while before is None: # the pool as an earlier block left it
            height -= 1
            before = next((out for out in node.getblock(node.getblockhash(height), 2)["tx"][-1]["vout"] if "pool" in out), None)
        assert_equal([(i["txid"], i["vout"]) for i in settlement["vin"][1:]], [order[:2] for order in orders])
        paid = settlement["vout"][1:]
        bought = sum(int(order["amount"]) for (_, _, order), out in zip(orders, paid) if order["kind"] == "buy" and "token" in out)
        # What went in and did not stay in the pool went to those who sold.
        return bought + int(before["value"] * COIN) + bought - int(settlement["vout"][0]["value"] * COIN)

    def check_prices(self, node, token, heights):
        """The candles are those of the pool in the blocks with these heights. Calculated here in another way."""
        import sqlite3
        def states():
            found = []
            for height in heights:
                block = node.getblock(node.getblockhash(height))
                pool = next(o["pool"] for o in self.ask("/api/tx/" + block["tx"][-1])["outputs"] if o["pool"])
                value = next(o["value"] for o in self.ask("/api/tx/" + block["tx"][-1])["outputs"] if o["pool"])
                found.append((height, times.get(height, block["time"]), value / int(pool["units"]), self.block_volume(node, token, height)))
            return found

        def check(name):
            answer = self.ask(f"/api/token/{token}/prices?range={name}")
            start, step, end = answer["start"], answer["step"], answer["start"] + answer["step"] * answer["count"]
            assert start % step == 0 and end - step <= time.time() + 1 and time.time() - 5 <= end
            assert answer["count"] <= 96
            last, expected = None, {}
            for _, when, price, volume in states():
                if when < start:
                    last = price
                    continue
                slot = min((when - start) // step, answer["count"] - 1) * step + start
                candle = expected.setdefault(slot, {"time": slot, "open": last or price, "high": last or price, "low": last or price, "volume": 0})
                candle["volume"] += volume
                candle["high"], candle["low"], candle["close"] = max(candle["high"], price), min(candle["low"], price), price
                last = price
            assert_equal(answer["candles"], list(expected.values()))
            return answer
        def day_change():
            return next(x for x in self.ask(f"/api/tokens?q={token}")["tokens"] if x["id"] == token)["change"]
        times = {}
        assert_equal(day_change(), None) # no pool 24 hours ago
        for name in ("hour", "day", "week", "month", "all"):
            assert check(name)["candles"]
        assert_equal(check("all")["before"], None)
        assert_equal(self.ask(f"/api/token/{token}/prices?range=year", code=400), {"error": "bad request"})
        if len(heights) > 1:
            # As if the pool started three hours ago: then the last hour begins with the price of before.
            db = sqlite3.connect(self.database)
            real = db.execute("SELECT time FROM blocks WHERE height = ?", (heights[0],)).fetchone()[0]
            for change in (3 * 3600, 40 * 86400):
                times[heights[0]] = real - change
                db.execute("UPDATE blocks SET time = ? WHERE height = ?", (times[heights[0]], heights[0]))
                db.commit()
                hour, everything = check("hour"), check("all")
                # check() compared the candles themselves. Swaps on both sides of a whole minute give more than one.
                assert_equal((hour["before"], everything["before"]), (states()[0][2], None))
                assert 1 <= len(hour["candles"]) < len(heights) and 2 <= len(everything["candles"]) <= len(heights)
                check("week")
                known = states()
                assert_equal(day_change(), None if change < 86400 else round((known[-1][2] / known[0][2] - 1) * 100, 2))
            db.execute("UPDATE blocks SET time = ? WHERE height = ?", (real, heights[0]))
            db.commit()
            db.close()

    def check_overview(self, node):
        """The lists of blocks and transactions are those of the node, on every page."""
        found, cursor = [], None
        while True:
            page = self.ask("/api/transactions" + (f"?before={cursor}" if cursor else ""))
            assert len(page["transactions"]) <= 25
            found += page["transactions"]
            cursor = page["next"]
            if not cursor:
                break
        expected, users = [], 0
        for height in range(node.getblockcount(), 0, -1):
            block = node.getblock(node.getblockhash(height), 2)
            reward = block["tx"][0]
            mine = self.ask(f"/api/block/{height}")
            assert_equal(mine["reward"], sum(int(o["value"] * COIN) for o in reward["vout"]))
            assert mine["miner"] in [o["scriptPubKey"].get("address") for o in reward["vout"]]
            assert_equal((mine["transactions"][0]["kind"], mine["transactions"][0]["fee"], mine["transactions"][0]["from"]), ("reward", None, []))
            expected += [(tx["txid"], height, int(tx["fee"] * COIN)) for tx in reversed(block["tx"][1:])]
        assert_equal([(x["txid"], x["height"], x["fee"]) for x in found], expected)
        for x in found:
            whole = self.ask("/api/tx/" + x["txid"])
            assert_equal(x["value"], sum(o["value"] for o in whole["outputs"]))
            assert set(x["from"]) <= {i.get("address") or (i.get("token") or {}).get("address") for i in whole["inputs"]}
            assert set(x["to"]) <= {o.get("address") or (o.get("token") or {}).get("address") for o in whole["outputs"]}
            users += not whole["settlement"]
        blocks = self.ask("/api/blocks")["blocks"][0]
        assert_equal((blocks["miner"], blocks["reward"]), tuple(self.ask(f"/api/block/{blocks['height']}")[key] for key in ("miner", "reward")))
        self.wait_until(lambda: self.ask("/api/overview")["day_transactions"] == users)
        overview, tokens = self.ask("/api/overview"), self.ask("/api/tokens")["tokens"]
        assert_equal((overview["tokens"], overview["pools"]), (len(tokens), sum(1 for x in tokens if x["pool"])))
        assert_equal(overview["day_blocks"], node.getblockcount())
        assert_equal(len(self.ask("/api/network?range=fortnight")["points"]), 14)
        for bad in ("x", "1", "1.x", "-1.0", "1.2.3"):
            self.ask("/api/transactions?before=" + bad, code=400)

    def check_lists(self, node, token, supply):
        """All holders and all transactions of a token, compared with the blocks of the node."""
        owned, moves = {}, {}
        coins = {}
        for height in range(1, node.getblockcount() + 1):
            for tx in node.getblock(node.getblockhash(height), 2)["tx"]:
                touched = False
                for vin in tx["vin"]:
                    touched |= bool(coins.pop((vin.get("txid"), vin.get("vout")), None))
                for out in tx["vout"]:
                    if out.get("token", {}).get("id") == token:
                        coins[tx["txid"], out["n"]] = (out["token"]["address"], int(out["token"]["units"]))
                        touched = True
                    elif token in (out.get("pool", {}).get("token"), out.get("order", {}).get("token")):
                        coins[tx["txid"], out["n"]] = None
                        touched = True
                if touched:
                    moves[tx["txid"]] = height
        for address, units in filter(None, coins.values()):
            owned[address] = owned.get(address, 0) + units
        listed, page = [], 0
        while found := self.ask(f"/api/token/{token}/holders?page={page}"):
            assert_equal(found["count"], len(owned))
            if not found["holders"]:
                break
            listed, page = listed + [(h["address"], int(h["units"])) for h in found["holders"]], page + 1
        assert_equal(listed, sorted(owned.items(), key=lambda h: (-h[1], h[0])))
        pool = self.ask(f"/api/token/{token}")["pool"]
        assert_equal(sum(units for _, units in listed) + (int(pool["units"]) if pool else 0), supply)
        seen, page = {}, 0
        while (found := self.ask(f"/api/token/{token}/transactions?page={page}"))["transactions"]:
            assert_equal(found["count"], len(moves))
            seen.update({x["txid"]: x["height"] for x in found["transactions"]})
            page += 1
        assert_equal(seen, moves)
        assert_equal(list(seen.values()), sorted(seen.values(), reverse=True))
        facts = self.ask(f"/api/token/{token}")
        assert_equal((facts["holder_count"], facts["move_count"]), (len(set(owned) - {encode_segwit_address("bcrt", 0, bytes(32))}), len(moves)))

    def check_treasury(self, node, w):
        self.log.info("Names: the treasury of the swap site, and the fee pot that has no address")
        assert_equal(self.ask("/api/names"), {"names": [{"name": "ArcticOwl Treasury", "address": self.site}]})
        for text in ("treasury", "ArcticOwl%20Treasury", "arcticowltreasury", "Arctic-Owl%20TREASURY"):
            assert_equal(self.ask(f"/api/search?q={text}"), {"type": "address", "id": self.site, "name": "ArcticOwl Treasury"})
        for text in ("fee%20pot", "Feepot", "spaarpot"):
            assert_equal(self.ask(f"/api/search?q={text}"), {"type": "pot"})
        for text in ("arcticowl%20treasury2", "treasur", "fee"):
            self.ask(f"/api/search?q={text}", code=404)
        assert "named" not in self.ask(f"/api/address/{w.getnewaddress()}")

        self.log.info("What came into the treasury and went out, without change that came back")
        before = self.ask(f"/api/address/{self.site}")["named"]
        first = w.sendtoaddress(self.site, 2)
        second = w.sendtoaddress(self.site, 1)
        self.wait_until(lambda: {p["txid"] for p in self.ask(f"/api/address/{self.site}")["pending"]} == {first, second})
        self.generatetodescriptor(node, 1, HONEST, sync_fun=self.no_op)
        coin = next({"txid": first, "vout": out["n"]} for out in w.gettransaction(first, verbose=True)["decoded"]["vout"] if out["scriptPubKey"].get("address") == self.site)
        spent = node.sendrawtransaction(w.signrawtransactionwithwallet(node.createrawtransaction([coin], [{w.getnewaddress(): 0.5}, {self.site: 1.499}]))["hex"])
        self.generatetodescriptor(node, 1, HONEST, sync_fun=self.no_op)
        self.wait_for_tip()
        answer = self.ask(f"/api/address/{self.site}")
        assert_equal((answer["named"]["in"] - before["in"], answer["named"]["out"] - before["out"], answer["named"]["count"] - before["count"]), (300_000_000, 50_100_000, 3))
        assert_equal(answer["named"]["in"] - answer["named"]["out"], answer["balance"])
        assert_equal([(x["change"], x["kind"]) for x in answer["transactions"] if x["txid"] == spent], [(-50_100_000, "payment")])

        self.log.info("Explanations of payments: only from the file, and a wrong file does no harm")
        assert_equal(answer["named"]["notes"], {})
        note = {"nl": "server <b>januari</b>", "en": "server, January"}
        self.notes.write_text(json.dumps({spent: note, "00" * 32: note}), encoding="utf-8")
        assert_equal(self.ask(f"/api/address/{self.site}")["named"]["notes"], {spent: note})
        for wrong in ("{", "[]", "3", json.dumps({spent: 5}), json.dumps({spent: {"nl": "x"}})):
            self.notes.write_text(wrong, encoding="utf-8")
            assert_equal(self.ask(f"/api/address/{self.site}")["named"]["notes"], {})

        self.log.info("The fee pot is what the node says, block by block")
        self.wait_until(lambda: self.ask("/api/pot")["height"] == node.getblockcount())
        pot, supply = self.ask("/api/pot"), node.getsupplyinfo()
        for key in ("pot", "pot_miners", "pot_airdrop", "issued", "circulating"):
            assert_equal(pot[key], int(supply[key] * COIN))
        assert_equal(pot["pot"] + pot["circulating"], pot["issued"])
        expected, height = [], node.getblockcount()
        while len(expected) < 10 and height:
            if node.getblock(node.getblockhash(height))["nTx"] > 1:
                after, earlier = (int(node.getsupplyinfo(height - n)["pot"] * COIN) for n in (0, 1))
                expected.append((height, after - earlier, after))
            height -= 1
        assert_equal([(b["height"], b["change"], b["pot"]) for b in pot["blocks"]], expected)
        assert expected[0][1] > 0

    def run_explorer(self, node):
        def ready():
            try:
                return self.ask("/api/status")
            except (OSError, AssertionError): # not started, or the index is not ready (503)
                return False
        self.wait_until(ready)
        w = node.get_wallet_rpc("w")
        address = w.getnewaddress()
        self.generatetoaddress(node, 3, address)
        self.generatetodescriptor(node, 100, HONEST)
        self.wait_for_tip()
        self.check_all_coins()

        self.log.info("Status, blocks and search")
        self.wait_until(lambda: self.ask("/api/status")["height"] == 103) # kept for two seconds
        status, supply = self.ask("/api/status"), node.getsupplyinfo()
        assert_equal(status["issued"], int(supply["issued"] * COIN))
        assert_equal(status["wallet"], None) # no downloads here
        assert_equal([b["height"] for b in self.ask("/api/blocks?before=50")["blocks"]], list(range(49, 24, -1)))
        assert_equal(self.ask("/api/search?q=7"), {"type": "block", "id": "7"})
        assert_equal(self.ask(f"/api/search?q={address.upper()}")["type"], "address")
        assert_equal(self.ask("/api/block/0")["transactions"], [])

        self.log.info("A payment, before and after its block")
        target = w.getnewaddress()
        before = self.ask(f"/api/address/{address}")
        # Of the miner: what was mined less than 720 blocks ago cannot be spent, and the next part is ready at the block that is told.
        assert_equal(before["young"], before["balance"] if node.getblockcount() < 720 else 0)
        assert_equal(before["young_until"], 720 if node.getblockcount() < 720 else None)
        assert_equal(before["balance"], sum(int(node.getblock(node.getblockhash(h), 2)["tx"][0]["vout"][0]["value"] * COIN) for h in (1, 2, 3)))
        assert_equal(len(self.ask(f"/api/address/{address}/coins")["coins"]), 3)
        raw = w.signrawtransactionwithwallet(w.fundrawtransaction(w.createrawtransaction([], [{target: 1.5}]))["hex"])["hex"]
        txid = self.ask("/api/tx", body=raw)["txid"]
        assert txid in node.getrawmempool()
        tx = self.ask(f"/api/tx/{txid}")
        assert_equal((tx["confirmations"], tx["height"]), (0, None))
        assert_equal(tx["fee"], int(-w.gettransaction(txid)["fee"] * COIN))
        assert_equal(self.ask(f"/api/address/{target}")["pending"], [{"txid": txid, "change": 150_000_000, "tokens": []}])
        assert_equal(self.ask(f"/api/address/{target}/coins")["coins"][0]["height"], None)
        assert_equal(len(self.ask(f"/api/address/{address}/coins")["coins"]), 3 - len(tx["inputs"]))
        issued = {103: int(node.getsupplyinfo()["issued"] * COIN)}
        self.generatetodescriptor(node, 1, HONEST)
        issued[104] = int(node.getsupplyinfo()["issued"] * COIN)
        # A payment is never missing or counted twice while the new block is processed.
        for _ in range(200):
            status = self.ask("/api/status")
            height = status["height"]
            assert_equal(status["issued"], issued[height])
            answer = self.ask(f"/api/address/{target}")
            assert_equal(answer["balance"] + sum(p["change"] for p in answer["pending"]), 150_000_000)
            assert_equal(len(self.ask(f"/api/address/{target}/coins")["coins"]), 1)
            if height == 104:
                assert_equal(answer["balance"], 150_000_000)
        self.wait_for_tip()
        assert_equal(self.ask(f"/api/tx/{txid}")["confirmations"], 1)
        answer = self.ask(f"/api/address/{target}")
        assert_equal((answer["balance"], answer["pending"], len(answer["transactions"])), (150_000_000, [], 1))
        assert_equal(self.ask(f"/api/search?q={txid}")["type"], "tx")
        self.check_all_coins()

        self.log.info("The numbers of the charts")
        self.wait_until(lambda: self.ask("/api/stats")["intervals"][-1]["height"] == 104) # kept for two seconds
        self.check_stats(node)
        paid = self.ask("/api/stats")["payments"]
        assert_equal([(p["height"], p["count"]) for p in paid], [(104, 1)])
        assert 0 <= paid[0]["seconds"] < 60

        self.log.info("Blocks that are replaced disappear")
        tip = node.getbestblockhash()
        node.invalidateblock(node.getblockhash(100))
        self.generatetodescriptor(node, 8, "raw(0020" + "22" * 32 + ")", sync_fun=self.no_op)
        self.wait_for_tip()
        self.ask(f"/api/block/{tip}", code=404)
        self.wait_until(lambda: self.ask("/api/stats")["intervals"][-1]["height"] == 107)
        self.check_stats(node)
        self.check_all_coins()

        self.log.info("Outputs with tokens are not shown as ordinary coins")
        launch = w.createtoken("ICE", "Ice token", 1000, 2)
        owner = w.getnewaddress()
        sent = w.sendtoken(owner, launch["token"], 150)
        # The other node can still hold the payment of the replaced block, so do not compare the mempools.
        self.generatetodescriptor(node, 1, HONEST, sync_fun=self.no_op)
        self.wait_for_tip()
        described = [o["launch"] for o in self.ask(f"/api/tx/{launch['txid']}")["outputs"] if o["launch"]]
        assert_equal(described, [{"id": launch["token"], "symbol": "ICE", "name": "Ice token", "decimals": 2, "supply": "100000"}])
        tx = self.ask(f"/api/tx/{sent}")
        assert_equal(sorted(o["token"]["units"] for o in tx["outputs"] if o["token"]), ["150", "99850"])
        assert_equal([(i["token"]["id"], i["token"]["units"]) for i in tx["inputs"] if i["token"]], [(launch["token"], "100000")])
        assert all(o["address"] is None for o in tx["outputs"] if o["token"])
        mine = self.ask(f"/api/address/{owner}")
        token = launch["token"]
        assert_equal((mine["balance"], mine["received"], mine["used"], mine["tokens"]), (0, 0, True, [{"token": token, "units": "150"}]))
        assert_equal([(p["txid"], p["change"], p["tokens"]) for p in mine["transactions"]], [(sent, 0, [{"token": token, "units": "150"}])])
        mine = self.ask(f"/api/address/{owner}/coins")
        assert_equal((mine["coins"], [(c["txid"], c["token"], c["units"]) for c in mine["tokens"]]), ([], [(sent, token, "150")]))
        facts = self.ask(f"/api/token/{token}")
        assert_equal([facts[key] for key in ("symbol", "name", "decimals", "supply", "pool", "waiting")], ["ICE", "Ice token", 2, "100000", None, []])
        assert_equal(self.ask(f"/api/token/{token}/prices", code=404), {"error": "not found"})
        assert_equal([h["units"] for h in facts["holders"]], ["99850", "150"])
        assert_equal(facts["holders"][1]["address"], owner)
        self.check_lists(node, token, 100_000)
        assert_equal([(x["txid"], x["kind"], x["units"], x["to_count"]) for x in self.ask(f"/api/token/{token}/transactions")["transactions"]], [(sent, "token", "100000", 2), (launch["txid"], "launch", "100000", 1)])
        latest = self.ask("/api/latest")["transactions"]
        assert_equal([(x["txid"], x["kind"]) for x in latest[:2]], [(sent, "token"), (launch["txid"], "launch")])
        self.check_all_coins()

        self.log.info("A pool and its settlements, also when blocks are replaced")
        order = w.addliquidity(token, 50_000, 5)
        self.wait_until(lambda: self.ask(f"/api/token/{token}")["waiting"] == [{"kind": "add", "amount": "50000", "second": "500000000", "minimum": order["minimum"]}])
        place = next(o["order"]["address"] for o in self.ask(f"/api/tx/{order['txid']}")["outputs"] if o["order"])
        mine = self.ask(f"/api/address/{place}")
        assert_equal((mine["used"], mine["balance"], [o["txid"] for o in mine["orders"]]), (True, 0, [order["txid"]]))
        self.generatetodescriptor(node, 1, HONEST, sync_fun=self.no_op)
        start = node.getblockcount()
        site = w.getnewaddress()
        swap = w.buytoken(token, "0.05", None, site, 100)
        self.generatetodescriptor(node, 1, HONEST, sync_fun=self.no_op)
        self.wait_for_tip()
        assert_equal([(o["order"]["site"], o["order"]["site_rate"]) for o in self.ask(f"/api/tx/{swap['txid']}")["outputs"] if o["order"]], [(site, 100)])
        assert_equal(self.ask(f"/api/address/{site}")["balance"], 50_000)
        assert_equal([o["order"]["kind"] for o in self.ask(f"/api/tx/{order['txid']}")["outputs"] if o["order"]], ["add"])
        first, second = (self.ask("/api/tx/" + node.getblock(node.getblockhash(h))["tx"][-1]) for h in (start, start + 1))
        assert_equal((first["settlement"], first["fee"], first["inputs"][0].get("pool"), first["inputs"][0]["order"]), (True, 0, None, True))
        assert_equal((second["settlement"], second["fee"], second["inputs"][0]["pool"], second["inputs"][0]["value"]), (True, 0, True, 500_000_000))
        assert_equal((first["outputs"][0]["pool"]["units"], first["outputs"][0]["spent_by"]), ("50000", second["txid"]))
        self.check_all_coins()

        self.log.info("Pools, prices and owners are those of the node")
        def check_pool(points):
            facts, pool = self.ask(f"/api/token/{token}"), node.getpool(token)
            now = {"coins": int(pool["coins"] * COIN), "units": pool["units"], "shares": pool["shares"]}
            assert_equal((facts["pool"], facts["share"], facts["waiting"]), (now, pool["share_id"], []))
            self.check_prices(node, token, points)
            assert_equal(sum(int(h["units"]) for h in facts["share_holders"]), int(pool["shares"]) - 1000)
            assert_equal([t["pool"] for t in self.ask("/api/tokens")["tokens"]], [now])
            assert_equal(self.ask(f"/api/token/{pool['share_id']}")["shares_of"], token)
        check_pool([start, start + 1])
        self.check_lists(node, token, 100_000)
        assert_equal([(x["kind"], x["units"]) for x in self.ask(f"/api/token/{token}/transactions")["transactions"]][-3:-2], [("order", "50000")] if order["txid"] else [])
        assert_equal([x["kind"] for x in self.ask("/api/latest")["transactions"][:4]], ["settlement", "order", "settlement", "order"])
        for text, found in (("ice", 1), (token, 1), ("ICES", 0), ("%25", 0), ("%27%20OR%201=1--", 0)):
            assert_equal(len(self.ask(f"/api/tokens?q={text}")["tokens"]), found)
        assert_equal(self.ask(f"/api/search?q={token}")["type"], "token")
        node.invalidateblock(node.getblockhash(start + 1))
        self.generatetodescriptor(node, 2, "raw(0020" + "33" * 32 + ")", sync_fun=self.no_op)
        self.wait_for_tip()
        self.check_all_coins()
        check_pool([start] + [h for h in (start + 1, start + 2) if len(node.getblock(node.getblockhash(h))["tx"]) > 1])

        self.log.info("Burned tokens and shares: counted, not a holder, and never to be spent")
        burn, before = encode_segwit_address("bcrt", 0, bytes(32)), self.ask(f"/api/token/{token}")
        assert_equal((before["burned"], before["burn_address"], before["locks"]), ("0", burn, []))
        w.sendtoken(burn, token, 1_234)
        w.sendtoken(burn, before["share"], 300)
        self.generatetodescriptor(node, 1, HONEST, sync_fun=self.no_op)
        self.wait_for_tip()
        facts, held = self.ask(f"/api/token/{token}"), self.ask(f"/api/token/{token}/holders")
        assert_equal((facts["burned"], facts["supply"], facts["pool"]), ("1234", "100000", before["pool"]))
        assert_equal((facts["holder_count"], held["count"]), (len(held["holders"]) - 1, len(held["holders"])))
        assert_equal([(h["units"], h["until"]) for h in held["holders"] if h["address"] == burn], [("1234", 0x7fffffff)])
        assert_equal(facts["locks"], [{"until": 0x7fffffff, "units": "300", "forever": True}])
        assert_equal(self.ask("/api/tokens")["tokens"][0]["locks"], facts["locks"])
        assert_equal([(h["units"], h["until"]) for h in facts["share_holders"] if h["address"] == burn], [("300", 0x7fffffff)])
        gone = self.ask(f"/api/address/{burn}")
        assert_equal((gone["balance"], {i["token"]: i["units"] for i in gone["tokens"]}), (0, {token: "1234", facts["share"]: "300"}))
        self.check_all_coins()

        self.log.info("The lists on the first pages of the explorer")
        self.check_overview(node)

        self.log.info("Long lists of holders and transactions")
        for _ in range(6): # together more than a page
            for _ in range(5):
                w.sendtoken(w.getnewaddress(), token, 7)
            self.generatetodescriptor(node, 1, HONEST, sync_fun=self.no_op)
        self.wait_for_tip()
        self.check_lists(node, token, 100_000)
        start_lists = node.getblockcount()
        node.invalidateblock(node.getblockhash(start_lists))
        self.generatetodescriptor(node, 2, "raw(0020" + "44" * 32 + ")", sync_fun=self.no_op)
        self.wait_for_tip()
        self.check_lists(node, token, 100_000)

        self.log.info("The swap site: its own page and fee, the same data")
        site = self.ask("/site.json", port=self.swap_port)
        assert_equal([s["url"] for s in json.loads(self.ask("/swap-sites.json"))], ["http://localhost:8055/"]) # what --swap-url says
        assert_equal({**json.loads(site), "explorer": None}, {"name": "ArcticOwl", "rate": 20, "launch": 540_000_000, "chain": 1_000_000_000, "address": self.site, "explorer": None})
        assert b"swap.js" in self.ask("/", port=self.swap_port)
        assert_equal(self.ask("/api/tokens", port=self.swap_port), self.ask("/api/tokens"))
        for path in ("/explorer", "/explorer.html", "/index.html", "/server.py"):
            self.ask(path, port=self.swap_port, code=404)
        for path in ("/site.json", "/swap.html", "/dex", "/dex.html"):
            self.ask(path, code=404)
        for name in ("holders", "transactions"):
            self.ask(f"/api/token/{'0' * 64}/{name}", code=404)
            self.ask(f"/api/token/{token}/{name}?page=-1", code=400)
            self.ask(f"/api/token/{token}/{name}?page=x", code=400)
            assert_equal(self.ask(f"/api/token/{token}/{name}?page=999999")[name], [])

        self.check_treasury(node, w)

        self.log.info("What miners earned, also if a reward was spent or a block was replaced")
        tip, rewards = node.getblockcount(), {}
        for height in range(1, tip + 1):
            for out in node.getblock(node.getblockhash(height), 2)["tx"][0]["vout"]:
                if address := out["scriptPubKey"].get("address"):
                    rewards.setdefault(address, []).append((height, int(out["value"] * COIN)))
        def check_miner(answer, addresses):
            mine = sorted({pair for a in addresses for pair in rewards[a]}, reverse=True)
            assert_equal((answer["one"]["blocks"], answer["one"]["mined"]), (len(mine), sum(value for _, value in mine)))
            assert_equal([(b["height"], b["value"]) for b in answer["one"]["latest"]], mine[:5])
        some = sorted(rewards)
        assert len(some) > 1
        for address in some:
            check_miner(self.ask(f"/api/miners?address={address}"), [address])
        assert_equal(self.ask("/api/miners")["one"], None)
        self.miners.write_text("\n".join([*some[:2], "<script>", ""]), encoding="utf-8")
        answer = self.ask("/api/miners")
        check_miner(answer, some[:2])
        assert not any(m["address"] in some[:2] for m in answer["miners"])
        assert_equal([m["name"] for m in answer["miners"]], [None] * len(answer["miners"]))
        self.miner_names.write_text(f"{some[0]} My laptop <b>\nwrong\n{some[1]}\n", encoding="utf-8") # a miner with a name is shown apart
        named = self.ask("/api/miners")
        check_miner(named, [some[1]])
        assert_equal([m["address"] for m in named["miners"] if m["name"] == "My laptop <b>"], [some[0]])
        assert_equal(sum(m["blocks"] for m in named["miners"]), sum(m["blocks"] for m in answer["miners"]))
        assert_equal(self.ask("/api/miners?address=" + w.getnewaddress())["one"]["blocks"], 0)
        self.ask("/api/miners?address=%27x", code=400)

        self.log.info("Volume: many swaps in one block, both ways, some with a limit that is not reached")
        heights, refused = [h for h in range(start, node.getblockcount() + 1) if len(node.getblock(node.getblockhash(h))["tx"]) > 1 and any("pool" in out for out in node.getblock(node.getblockhash(h), 2)["tx"][-1]["vout"])], 0
        for seed in range(6):
            dice, pool = random.Random(seed), node.getpool(token)
            coins, units = float(pool["coins"]), int(pool["units"])
            for _ in range(8):
                strict = dice.choice((.8, .97, .995, 1.02))
                if dice.random() < .5:
                    amount = round(dice.uniform(.01, coins / 12), 4)
                    w.buytoken(token, amount, int(units * amount / (coins + amount) * strict), *dice.choice(((), (w.getnewaddress(), 100))))
                else:
                    amount = dice.randint(100, units // 12)
                    w.selltoken(token, amount, round(coins * amount / (units + amount) * strict, 6))
            self.generatetodescriptor(node, 1, HONEST, sync_fun=self.no_op)
            heights.append(node.getblockcount())
            block = node.getblock(node.getblockhash(heights[-1]), 2)
            for order, out in zip([out["order"] for tx in block["tx"][1:] for out in tx["vout"] if "order" in out], block["tx"][-1]["vout"][1:]):
                refused += (order["kind"] == "sell") == ("token" in out)
        assert 5 <= refused <= 43, refused # so both happened
        self.wait_for_tip()
        self.check_prices(node, token, heights)
        volume = lambda: sum(self.block_volume(node, token, h) for h in heights)
        assert volume() > 0
        for path in (f"/api/token/{token}", "/api/tokens"):
            facts = self.ask(path)
            assert_equal((facts["tokens"][0] if "tokens" in facts else facts)["volume"], volume())
        # A block that is replaced by one without these swaps takes its volume along.
        node.invalidateblock(node.getblockhash(heights.pop()))
        for _ in range(2):
            self.generateblock(node, output=f"raw(0020{'55' * 32})", transactions=[], sync_fun=self.no_op)
        self.wait_for_tip()
        assert_equal(self.ask(f"/api/token/{token}")["volume"], volume())

        self.log.info("Bad requests")
        for path in ("/api/token/" + "0" * 64, "/api/token/ICE", "/api/block/999999", "/api/tx/" + "0" * 64, "/api/search?q=hello", "/api/nothing", "/api/address/bc1qinvalid"):
            self.ask(path, code=404)
        self.ask("/api/blocks?before=x", code=400)
        self.ask("/api/address/%27%20OR%201=1--", code=404)
        for path in ("/../server.py", "/server.py", "/%2e%2e/server.py", "/static/../../server.py"):
            self.ask(path, code=404)
        good = {"token": "0" * 64, "time": 1_800_000_000, "text": "x", "public_key": "00", "signature": "00"}
        assert_raises_rpc_error(-8, "Wrong size", self.nodes[0].verifymldsa, self.nodes[0].getnewaddress(), "00", "00", "00" * 32)
        assert_raises_rpc_error(-5, "Invalid address", self.nodes[0].verifymldsa, "x", "00", "00", "00" * 32)
        for body, code in ((json.dumps(good | {"time": 1}), 404), ("{}", 400), ("[]", 400), ("x", 400), ("\xff", 400), ("[" * 9000, 400), (json.dumps(good | {"time": 10**30}), 400), (json.dumps(good | {"time": True}), 400), (json.dumps(good | {"text": "a\u202eb", "time": 1}), 400)):
            self.ask("/api/bio", body=body, code=code)
        for body in ("{}", "[]", "x", json.dumps({"token": "0" * 64, "time": 1, "image": "AAAA", "public_key": "00", "signature": "00"})):
            self.ask("/api/logo", body=body, code=400)
        self.ask("/logo/" + "0" * 64 + "/" + "0" * 16, code=404)
        for body in ("", "zz", raw[:-2], "00" * 600_000):
            try:
                self.ask("/api/tx", body=body, code=400)
            except (BrokenPipeError, ConnectionResetError):
                assert len(body) > 1_000_000 # refused before it was sent
        for path in ("/", "/explorer", "/dao", "/network", "/coins", "/trade", "/how", "/document", "/join", "/privacy"):
            page = self.ask(path)
            assert_equal([page.count(part) for part in (b"<html", b"<nav>", b"<footer>", b"</html>", b"<!-- ")], [1, 1, 1, 1, 0])
        for path in ("/header.html", "/footer.html", "/network.html"):
            self.ask(path, code=404)


if __name__ == '__main__':
    ExplorerTest(__file__).main()
