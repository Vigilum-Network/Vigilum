#!/usr/bin/env python3
# Copyright (c) 2026-present The Vigilum Core developers
# Distributed under the MIT software license, see the accompanying
# file COPYING or http://www.opensource.org/licenses/mit-license.php.
"""Website and block explorer of Vigilum.

Reads blocks from a node over RPC and keeps an index of addresses in SQLite. It never holds keys. It needs only
Python's standard library. By default it listens on this computer only; put a web server with HTTPS in front of it.
Amounts in the API are whole units: 1 VGLM = 100,000,000 units.
"""
import argparse
import base64
import hashlib
import http.client
import json
import re
import sqlite3
import threading
import time
from decimal import Decimal
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

STATIC = Path(__file__).resolve().parent / "static"
TYPES = {".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".png": "image/png", ".svg": "image/svg+xml"}
HASH = re.compile(r"[0-9a-f]{64}")
TOKEN = re.compile("28[0-9a-f]{80}750020[0-9a-f]{64}")
ORDER = re.compile("39[0-9a-f]{114}750020[0-9a-f]{64}")
SETTLEMENT = 56 # version of the transaction that carries out the orders for pools
ADDRESS = re.compile(r"(vglm|tvglm|bcrt)1[02-9ac-hj-np-z]{20,80}")
HEIGHT = re.compile(r"[0-9]{1,9}")
PAGE = 25
MAX_COINS = 2000
MAX_TX_HEX = 1_000_000
MAX_MEMPOOL = 5000
SCHEMA = """
CREATE TABLE IF NOT EXISTS blocks (height INTEGER PRIMARY KEY, hash TEXT UNIQUE NOT NULL, time INTEGER NOT NULL, txs INTEGER NOT NULL, size INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS txs (txid TEXT PRIMARY KEY, height INTEGER NOT NULL, pos INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS txs_height ON txs (height);
CREATE TABLE IF NOT EXISTS coins (txid TEXT NOT NULL, n INTEGER NOT NULL, address TEXT NOT NULL, value INTEGER NOT NULL, height INTEGER NOT NULL,
    coinbase INTEGER NOT NULL, spent_txid TEXT, spent_height INTEGER, PRIMARY KEY (txid, n)) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS coins_address ON coins (address, height);
CREATE INDEX IF NOT EXISTS coins_height ON coins (height);
CREATE INDEX IF NOT EXISTS coins_spent ON coins (spent_height);
CREATE TABLE IF NOT EXISTS stats (height INTEGER PRIMARY KEY, work TEXT NOT NULL, waited REAL NOT NULL, measured INTEGER NOT NULL);
"""
VERSION = 2 # an index of another version is made again
TARGET = 20 # seconds between blocks
CHART_BLOCKS = 60
CHART_POINTS = 240
RATE_BLOCKS = 30


def pool_scripts(tx):
    """For every pool that a settlement changes: the place of its coin, and the first and last script that it can have."""
    if tx["version"] != SETTLEMENT:
        return {}
    result = {}
    tag = hashlib.sha256(b"Vigilum/pool").digest()
    for out in tx["vout"]:
        if "pool" in out:
            token = bytes.fromhex(out["pool"]["token"])[::-1]
            result[hashlib.sha256(tag + tag + token).digest()[::-1].hex()] = f"30{token.hex()}", f"30{token.hex()}g"
    return result


class RPCError(Exception):
    def __init__(self, error):
        super().__init__(error.get("message", "unknown error"))
        self.code = error.get("code")


class NotFound(Exception):
    pass


def units(value):
    return int(value * 100_000_000)


class RPC:
    def __init__(self, host, port, cookie):
        self.host, self.port, self.cookie = host, port, Path(cookie)

    def __call__(self, method, *params):
        auth = base64.b64encode(self.cookie.read_bytes().strip()).decode()
        connection = http.client.HTTPConnection(self.host, self.port, timeout=60)
        try:
            connection.request("POST", "/", json.dumps({"id": 0, "method": method, "params": params}), {"Authorization": f"Basic {auth}", "Content-Type": "application/json"})
            answer = json.loads(connection.getresponse().read(), parse_float=Decimal)
        finally:
            connection.close()
        if answer.get("error"):
            raise RPCError(answer["error"])
        return answer["result"]


class Explorer:
    def __init__(self, rpc, database):
        self.rpc = rpc
        self.database = str(database)
        self.lock = threading.Lock() # one writer
        self.mempool = {}
        self.arrived = {} # when the node saw each waiting payment
        self.stats_cache = (0, None)
        self.status_cache = (0, None)
        self.supply = None # at the last block in the index
        with self.connect() as db:
            if db.execute("PRAGMA user_version").fetchone()[0] != VERSION:
                for table in ("blocks", "txs", "coins", "stats"):
                    db.execute(f"DROP TABLE IF EXISTS {table}")
                db.execute(f"PRAGMA user_version = {VERSION}")
            db.executescript(SCHEMA)

    def connect(self):
        db = sqlite3.connect(self.database, timeout=30)
        db.row_factory = sqlite3.Row
        db.execute("PRAGMA journal_mode=WAL")
        db.execute("PRAGMA synchronous=NORMAL")
        return db

    # --- index ---

    def sync(self):
        """Follow the best chain of the node, also when blocks are replaced."""
        with self.lock:
            db = self.connect()
            try:
                while True:
                    tip = db.execute("SELECT height, hash FROM blocks ORDER BY height DESC LIMIT 1").fetchone()
                    best = self.rpc("getblockcount")
                    if tip and (tip["height"] > best or self.rpc("getblockhash", tip["height"]) != tip["hash"]):
                        with db:
                            self.disconnect(db, tip["height"])
                        continue
                    height = tip["height"] + 1 if tip else 0
                    if height > best:
                        supply = self.rpc("getsupplyinfo")
                        if supply["blockhash"] != tip["hash"]:
                            continue # a new block came in between
                        self.supply = supply
                        break
                    block = self.rpc("getblock", self.rpc("getblockhash", height), 2)
                    if tip and block["previousblockhash"] != tip["hash"]:
                        continue
                    with db:
                        self.add_block(db, block)
                        waits = [max(0, time.time() - self.arrived[tx["txid"]]) for tx in block["tx"] if tx["txid"] in self.arrived]
                        db.execute("INSERT INTO stats VALUES (?, ?, ?, ?)", (height, block["chainwork"], sum(waits), len(waits)))
                self.sync_mempool()
            finally:
                db.close()

    @staticmethod
    def disconnect(db, height):
        db.execute("UPDATE coins SET spent_txid = NULL, spent_height = NULL WHERE spent_height = ?", (height,))
        for table in ("coins", "txs", "blocks", "stats"):
            db.execute(f"DELETE FROM {table} WHERE height = ?", (height,))

    @staticmethod
    def add_block(db, block):
        height = block["height"]
        db.execute("INSERT INTO blocks VALUES (?, ?, ?, ?, ?)", (height, block["hash"], block["time"], block["nTx"], block["size"]))
        if height == 0:
            return # the genesis block has no coins that exist
        for pos, tx in enumerate(block["tx"]):
            db.execute("INSERT INTO txs VALUES (?, ?, ?)", (tx["txid"], height, pos))
            pools = pool_scripts(tx)
            for vin in tx["vin"]:
                if vin.get("txid") in pools:
                    # A pool is not at the id of a transaction. In the index it is, so look for the only one that is not spent.
                    changed = db.execute("UPDATE coins SET spent_txid = ?, spent_height = ? WHERE address BETWEEN ? AND ? AND spent_txid IS NULL", (tx["txid"], height, *pools[vin["txid"]]))
                    assert changed.rowcount == 1, "a pool is missing from the index"
                elif "txid" in vin:
                    changed = db.execute("UPDATE coins SET spent_txid = ?, spent_height = ? WHERE txid = ? AND n = ? AND spent_txid IS NULL", (tx["txid"], height, vin["txid"], vin["vout"]))
                    assert changed.rowcount == 1, "a spent coin is missing from the index"
            for out in tx["vout"]:
                if out["scriptPubKey"]["type"] != "nulldata":
                    address = out["scriptPubKey"].get("address", out["scriptPubKey"]["hex"])
                    db.execute("INSERT INTO coins VALUES (?, ?, ?, ?, ?, ?, NULL, NULL)", (tx["txid"], out["n"], address, units(out["value"]), height, pos == 0))

    def sync_mempool(self):
        txids = self.rpc("getrawmempool")[:MAX_MEMPOOL]
        known = self.mempool
        fresh, arrived = {}, {}
        for txid in txids:
            try:
                arrived[txid] = self.arrived.get(txid) or self.rpc("getmempoolentry", txid)["time"]
                fresh[txid] = known.get(txid) or self.rpc("getrawtransaction", txid, 1)
            except RPCError:
                pass # mined or replaced in the meantime
        self.mempool, self.arrived = fresh, arrived

    def follow(self, seconds):
        while True:
            try:
                self.sync()
            except (OSError, RPCError, ValueError, http.client.HTTPException, sqlite3.Error) as e:
                print(f"waiting for the node: {e}", flush=True)
            time.sleep(seconds)

    # --- answers ---

    def status(self):
        when, answer = self.status_cache
        if time.time() - when < 2:
            return answer
        # Everything is about the last block in the index, not that of the node: it must fit with the answers about addresses.
        supply = self.supply
        if not supply:
            raise OSError("the index is not ready")
        chain, mining = self.rpc("getblockchaininfo"), self.rpc("getmininginfo")
        answer = {
            "network": {"main": "mainnet", "testnet4": "testnet"}.get(chain["chain"], chain["chain"]),
            "height": supply["height"], "time": chain["time"], "syncing": chain["initialblockdownload"],
            "hashrate": float(mining["networkhashps"]), "peers": self.rpc("getconnectioncount"), "mempool": len(self.mempool),
            "year": supply["year"], "min_fee_rate": 10,
            **{key: units(supply[key]) for key in ("max_supply", "issued", "pot", "circulating", "next_reward")},
        }
        self.status_cache = (time.time(), answer)
        return answer

    def stats(self):
        """The numbers of the charts: seconds per block, how long payments waited, and hashes per second."""
        when, answer = self.stats_cache
        if time.time() - when < 2:
            return answer
        db = self.connect()
        try:
            rows = db.execute("SELECT height, time, work FROM blocks JOIN stats USING (height) WHERE height > 0 ORDER BY height DESC LIMIT ?", (CHART_POINTS + RATE_BLOCKS,)).fetchall()[::-1]
            paid = db.execute("SELECT height, waited / measured AS seconds, measured AS count FROM stats WHERE measured > 0 ORDER BY height DESC LIMIT ?", (CHART_BLOCKS,)).fetchall()[::-1]
        finally:
            db.close()
        rates = []
        for i in range(max(1, len(rows) - CHART_POINTS), len(rows)):
            first, last = rows[max(0, i - RATE_BLOCKS)], rows[i]
            work = int(last["work"], 16) - int(first["work"], 16)
            rates.append({"height": last["height"], "rate": work / max(1, last["time"] - first["time"])})
        # Miners write the time in their block, so a block can seem older than the one before it.
        intervals = [{"height": b["height"], "seconds": max(0, b["time"] - a["time"])} for a, b in zip(rows, rows[1:])][-CHART_BLOCKS:]
        answer = {"target": TARGET, "intervals": intervals, "payments": [dict(row) for row in paid], "hashrate": rates}
        self.stats_cache = (time.time(), answer)
        return answer

    def blocks(self, before):
        db = self.connect()
        try:
            rows = db.execute("SELECT * FROM blocks WHERE height < ? ORDER BY height DESC LIMIT ?", (before, PAGE)).fetchall()
        finally:
            db.close()
        return {"blocks": [dict(row) for row in rows]}

    def block(self, key, page):
        db = self.connect()
        try:
            row = db.execute(f"SELECT * FROM blocks WHERE {'height' if HEIGHT.fullmatch(key) else 'hash'} = ?", (key,)).fetchone()
            if not row:
                raise NotFound("block")
            tip = db.execute("SELECT MAX(height) FROM blocks").fetchone()[0]
            txs = db.execute("SELECT txid, pos FROM txs WHERE height = ? ORDER BY pos LIMIT ? OFFSET ?", (row["height"], PAGE, page * PAGE)).fetchall()
            made = {t["txid"]: db.execute("SELECT COALESCE(SUM(value), 0) FROM coins WHERE txid = ?", (t["txid"],)).fetchone()[0] for t in txs}
        finally:
            db.close()
        header = self.rpc("getblockheader", row["hash"])
        return {**dict(row), "confirmations": tip - row["height"] + 1, "difficulty": float(header["difficulty"]), "previous": header.get("previousblockhash"),
                "transactions": [{"txid": t["txid"], "coinbase": t["pos"] == 0, "value": made[t["txid"]]} for t in txs]}

    def transaction(self, txid):
        db = self.connect()
        try:
            row = db.execute("SELECT txs.height, blocks.hash, blocks.time FROM txs JOIN blocks USING (height) WHERE txid = ?", (txid,)).fetchone()
            tip = db.execute("SELECT MAX(height) FROM blocks").fetchone()[0]
            if row:
                raw = self.rpc("getrawtransaction", txid, 1, row["hash"])
            else:
                raw = self.mempool.get(txid)
                if not raw:
                    raise NotFound("transaction")
            inputs = []
            pools = pool_scripts(raw)
            for vin in raw["vin"]:
                if "txid" not in vin:
                    inputs.append({"coinbase": True})
                    continue
                if vin["txid"] in pools:
                    coin = db.execute("SELECT value FROM coins WHERE address BETWEEN ? AND ? AND spent_txid = ?", (*pools[vin["txid"]], txid)).fetchone()
                    inputs.append({"txid": vin["txid"], "n": vin["vout"], "address": None, "value": coin["value"] if coin else None, "token": None, "pool": True})
                    continue
                coin = db.execute("SELECT address, value FROM coins WHERE txid = ? AND n = ?", (vin["txid"], vin["vout"])).fetchone()
                if not coin and vin["txid"] in self.mempool:
                    out = self.mempool[vin["txid"]]["vout"][vin["vout"]]
                    coin = {"address": out["scriptPubKey"].get("address", ""), "value": units(out["value"])}
                # Outputs without an address are in the index with their script. If that holds tokens, the first part is the id and the amount.
                script = coin["address"] if coin and not ADDRESS.fullmatch(coin["address"]) else ""
                token = {"id": bytes.fromhex(script[2:66])[::-1].hex(), "units": str(int.from_bytes(bytes.fromhex(script[66:82]), "little"))} if TOKEN.fullmatch(script) else None
                inputs.append({"txid": vin["txid"], "n": vin["vout"], "address": coin["address"] if coin and not script else None, "value": coin["value"] if coin else None, "token": token,
                               "order": bool(ORDER.fullmatch(script))})
            outputs = []
            for out in raw["vout"]:
                spent = db.execute("SELECT spent_txid FROM coins WHERE txid = ? AND n = ?", (txid, out["n"])).fetchone()
                outputs.append({"n": out["n"], "value": units(out["value"]), "address": out["scriptPubKey"].get("address"),
                                "token": out.get("token"), "launch": out.get("token_launch"), "order": out.get("order"), "pool": out.get("pool"),
                                "data": out["scriptPubKey"]["hex"] if out["scriptPubKey"]["type"] == "nulldata" else None, "spent_by": spent["spent_txid"] if spent else None})
        finally:
            db.close()
        # The airdrop gives a claim (version 55) more than it spends, so there the difference is not a fee.
        known = all(i.get("value") is not None for i in inputs)
        claim = raw["version"] == 55
        return {"txid": txid, "size": raw["size"], "claim": claim, "settlement": raw["version"] == SETTLEMENT, "height": row["height"] if row else None, "block": row["hash"] if row else None, "time": row["time"] if row else None,
                "confirmations": tip - row["height"] + 1 if row else 0, "inputs": inputs, "outputs": outputs,
                "fee": sum(i["value"] for i in inputs) - sum(o["value"] for o in outputs) if known and not claim else None}

    def pending(self, db, address):
        """Unconfirmed coins of an address, and the coins that unconfirmed transactions spend."""
        spent = {(vin["txid"], vin["vout"]): txid for txid, tx in self.mempool.items() for vin in tx["vin"] if "txid" in vin}
        # Just after a new block the mempool can still have transactions that are in that block.
        coins = [{"txid": txid, "n": out["n"], "value": units(out["value"]), "height": None, "coinbase": False}
                 for txid, tx in self.mempool.items() for out in tx["vout"] if out["scriptPubKey"].get("address") == address and (txid, out["n"]) not in spent
                 and not db.execute("SELECT 1 FROM txs WHERE txid = ?", (txid,)).fetchone()]
        return coins, spent

    def address(self, address, page):
        db = self.connect()
        try:
            confirmed, received, count = db.execute("SELECT COALESCE(SUM(CASE WHEN spent_txid IS NULL THEN value END), 0), COALESCE(SUM(value), 0), COUNT(*) FROM coins WHERE address = ?", (address,)).fetchone()
            rows = db.execute("""SELECT txid, height, SUM(change) AS change FROM (
                SELECT txid, height, value AS change FROM coins WHERE address = :a
                UNION ALL SELECT spent_txid, spent_height, -value FROM coins WHERE address = :a AND spent_txid IS NOT NULL)
                GROUP BY txid, height ORDER BY height DESC, txid LIMIT :l OFFSET :o""", {"a": address, "l": PAGE, "o": page * PAGE}).fetchall()
            new, spent = self.pending(db, address)
            waiting = {}
            for coin in new:
                waiting[coin["txid"]] = waiting.get(coin["txid"], 0) + coin["value"]
            for (txid, n), spender in spent.items():
                coin = db.execute("SELECT value FROM coins WHERE txid = ? AND n = ? AND address = ? AND spent_txid IS NULL", (txid, n, address)).fetchone()
                if coin:
                    waiting[spender] = waiting.get(spender, 0) - coin["value"]
        finally:
            db.close()
        return {"address": address, "balance": confirmed, "received": received, "used": count > 0 or bool(waiting), "pending": [{"txid": t, "change": c} for t, c in waiting.items()], "transactions": [dict(row) for row in rows]}

    def coins(self, address):
        """What a wallet needs to make a payment."""
        db = self.connect()
        try:
            rows = db.execute("SELECT txid, n, value, height, coinbase FROM coins WHERE address = ? AND spent_txid IS NULL ORDER BY height LIMIT ?", (address, MAX_COINS)).fetchall()
            new, spent = self.pending(db, address)
        finally:
            db.close()
        return {"coins": [{**dict(row), "coinbase": bool(row["coinbase"])} for row in rows if (row["txid"], row["n"]) not in spent] + new}

    def search(self, text):
        text = text.strip()
        if HEIGHT.fullmatch(text):
            self.block(text, 0)
            return {"type": "block", "id": text}
        text = text.lower()
        if ADDRESS.fullmatch(text) and self.rpc("validateaddress", text)["isvalid"]:
            return {"type": "address", "id": text}
        if HASH.fullmatch(text):
            for kind, find in (("block", lambda: self.block(text, 0)), ("tx", lambda: self.transaction(text))):
                try:
                    find()
                    return {"type": kind, "id": text}
                except NotFound:
                    pass
        raise NotFound(text)

    def send(self, raw):
        txid = self.rpc("sendrawtransaction", raw)
        self.sync()
        return {"txid": txid}

    def answer(self, path, query):
        parts = path.strip("/").split("/")[1:]
        page = int(query.get("page", ["0"])[0][:6])
        if page < 0:
            raise ValueError("page")
        match parts:
            case ["status"]:
                return self.status()
            case ["stats"]:
                return self.stats()
            case ["blocks"]:
                return self.blocks(int(query.get("before", ["1000000000"])[0][:10]))
            case ["block", key] if HASH.fullmatch(key) or HEIGHT.fullmatch(key):
                return self.block(key, page)
            case ["tx", txid] if HASH.fullmatch(txid):
                return self.transaction(txid)
            case ["address", address] if ADDRESS.fullmatch(address):
                return self.address(address, page)
            case ["address", address, "coins"] if ADDRESS.fullmatch(address):
                return self.coins(address)
            case ["search"]:
                return self.search(query.get("q", [""])[0][:100])
        raise NotFound(path)


def make_handler(explorer):
    class Handler(BaseHTTPRequestHandler):
        protocol_version = "HTTP/1.1"
        timeout = 20
        server_version = "Vigilum"
        sys_version = ""

        def reply(self, code, body, kind, cache="no-store"):
            self.send_response(code)
            self.send_header("Content-Type", kind)
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", cache)
            self.send_header("X-Content-Type-Options", "nosniff")
            self.send_header("Referrer-Policy", "no-referrer")
            self.send_header("Content-Security-Policy", "default-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'")
            if self.path.startswith("/api/"):
                self.send_header("Access-Control-Allow-Origin", "*") # public data, for wallets
            self.end_headers()
            if self.command != "HEAD":
                self.wfile.write(body)

        def reply_json(self, code, value):
            self.reply(code, json.dumps(value).encode(), "application/json")

        def handle_api(self, work):
            try:
                self.reply_json(200, work())
            except NotFound:
                self.reply_json(404, {"error": "not found"})
            except (ValueError, KeyError):
                self.reply_json(400, {"error": "bad request"})
            except RPCError as e:
                self.reply_json(400, {"error": str(e)})
            except (OSError, http.client.HTTPException, sqlite3.Error):
                self.reply_json(503, {"error": "the node does not answer"})

        def do_GET(self):
            url = urlsplit(self.path)
            if url.path.startswith("/api/"):
                return self.handle_api(lambda: explorer.answer(url.path, parse_qs(url.query)))
            name = {"/": "index.html", "/explorer": "explorer.html"}.get(url.path, url.path[1:])
            file = STATIC / name
            # Only files directly in the folder, by exact name.
            if name not in {f.name for f in STATIC.iterdir()} or file.suffix not in TYPES:
                return self.reply(404, b"Not found", "text/plain")
            self.reply(200, file.read_bytes(), TYPES[file.suffix], "max-age=300")

        do_HEAD = do_GET

        def do_POST(self):
            size = self.headers.get("Content-Length", "")
            if self.path != "/api/tx" or not size.isdigit() or int(size) > MAX_TX_HEX:
                self.close_connection = True
                return self.reply_json(400, {"error": "bad request"})
            raw = self.rfile.read(int(size)).decode("ascii", "replace").strip()
            if not re.fullmatch(r"([0-9a-f]{2})+", raw):
                return self.reply_json(400, {"error": "bad request"})
            self.handle_api(lambda: explorer.send(raw))

        def log_message(self, *args):
            pass # no logs of visitors

    return Handler


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--listen", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=8054)
    parser.add_argument("--rpc-host", default="127.0.0.1")
    parser.add_argument("--rpc-port", type=int, required=True)
    parser.add_argument("--cookie", required=True, help="the .cookie file of the node")
    parser.add_argument("--database", required=True, help="where to keep the index")
    parser.add_argument("--interval", type=float, default=3, help="seconds between looking for new blocks")
    args = parser.parse_args()
    explorer = Explorer(RPC(args.rpc_host, args.rpc_port, args.cookie), args.database)
    threading.Thread(target=explorer.follow, args=(args.interval,), daemon=True).start()
    print(f"http://{args.listen}:{args.port}", flush=True)
    ThreadingHTTPServer((args.listen, args.port), make_handler(explorer)).serve_forever()


if __name__ == "__main__":
    main()
