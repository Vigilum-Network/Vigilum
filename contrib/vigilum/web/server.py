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
import contextlib
import hashlib
import html
import http.client
import ipaddress
import json
import math
import os
import re
import secrets
import shutil
import sqlite3
import sys
import threading
import time
import traceback
import unicodedata
import zipfile
import zlib
from collections import OrderedDict
from decimal import Decimal
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from fractions import Fraction
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

STATIC = Path(__file__).resolve().parent / "static"
TYPES = {".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".png": "image/png", ".webp": "image/webp", ".svg": "image/svg+xml", ".json": "application/json"}
PAGES = {"/": "index.html", "/explorer": "explorer.html", **{f"/{name}": f"{name}.html" for name in ("dao", "network", "coins", "trade", "how", "document", "join", "privacy")}}
PARTS = {b"<!-- header -->": "header.html", b"<!-- footer -->": "footer.html"} # the same on all pages
SWAP_PAGES = {"/": "swap.html"} # of a swap site, that can run beside this one or alone
HASH = re.compile(r"[0-9a-f]{64}")
SETTLEMENT = 56 # version of the transaction that carries out the orders for pools
ADDRESS = re.compile(r"(vglm|tvglm|bcrt)1[02-9ac-hj-np-z]{20,80}")
HEIGHT = re.compile(r"[0-9]{1,9}")
PAGE = 25
POT_WORDS = {"feepot", "pot", "spaarpot", "kostenpot"} # what people type to find the fee pot, that has no address
VOTE_WORDS = {"vote", "votes", "voting", "stem", "stemmen", "stemming", "dao"}
POT_BLOCKS = 10
MAX_COINS = 2000
MAX_TX_HEX = 1_000_000
# What one visitor can ask. A wallet with many addresses asks them all at once, and waits when it is too fast.
RATE, BURST = 20, 300 # requests for data per second, and how many can be saved up
PAGE_RATE, PAGE_BURST = 50, 500 # pages and pictures
SEND_RATE, SEND_BURST = 1, 60 # payments: a vote of a wallet with many small coins has tens of them
MAX_VISITORS = 20_000 # that the limits remember
MAX_CONNECTIONS = 256
MAX_WORK = 12 # requests for data at the same time, fewer than the node has threads
WORK_WAIT = 5 # seconds to wait for one of these
QUERY_TIME = 5 # seconds for the questions of one request to the index
MAX_MEMPOOL = 5000
MAX_DOWNLOADS = 32 # at the same time. On the internet Caddy sends these files, not this server
SIGNATURE = ("SHA256SUMS", "SHA256SUMS.sig", "vigilum-signers")
DOWNLOAD = re.compile(r"([0-9a-f]{64})  ([A-Za-z0-9][A-Za-z0-9._-]{0,79})")
SCHEMA = """
CREATE TABLE IF NOT EXISTS blocks (height INTEGER PRIMARY KEY, hash TEXT UNIQUE NOT NULL, time INTEGER NOT NULL, txs INTEGER NOT NULL, size INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS txs (txid TEXT PRIMARY KEY, height INTEGER NOT NULL, pos INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS txs_height ON txs (height);
CREATE TABLE IF NOT EXISTS coins (txid TEXT NOT NULL, n INTEGER NOT NULL, kind INTEGER NOT NULL, address TEXT NOT NULL, token TEXT, units INTEGER,
    value INTEGER NOT NULL, height INTEGER NOT NULL, coinbase INTEGER NOT NULL, spent_txid TEXT, spent_height INTEGER, PRIMARY KEY (txid, n)) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS coins_token ON coins (token, kind, height) WHERE token IS NOT NULL;
CREATE INDEX IF NOT EXISTS coins_pool ON coins (value) WHERE kind = 3 AND spent_txid IS NULL;
CREATE TABLE IF NOT EXISTS tokens (id TEXT PRIMARY KEY, symbol TEXT, name TEXT, decimals INTEGER, supply INTEGER, shares_of TEXT, txid TEXT NOT NULL, height INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS tokens_height ON tokens (height);
CREATE TABLE IF NOT EXISTS locks (address TEXT NOT NULL, txid TEXT NOT NULL, until INTEGER NOT NULL, owner TEXT NOT NULL, height INTEGER NOT NULL, PRIMARY KEY (address, txid));
CREATE INDEX IF NOT EXISTS locks_owner ON locks (owner);
CREATE INDEX IF NOT EXISTS locks_height ON locks (height);
CREATE INDEX IF NOT EXISTS coins_address ON coins (address, height);
CREATE INDEX IF NOT EXISTS coins_mined ON coins (height, address) WHERE coinbase = 1;
CREATE INDEX IF NOT EXISTS coins_miner ON coins (address, height) WHERE coinbase = 1;
CREATE INDEX IF NOT EXISTS coins_height ON coins (height);
DROP INDEX IF EXISTS coins_spent;
CREATE INDEX IF NOT EXISTS coins_spent_by ON coins (spent_height, spent_txid);
CREATE TABLE IF NOT EXISTS waits (hash TEXT PRIMARY KEY, waited REAL NOT NULL, measured INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS stats (height INTEGER PRIMARY KEY, work TEXT NOT NULL, waited REAL NOT NULL, measured INTEGER NOT NULL, payments INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS advice (txid TEXT PRIMARY KEY, question TEXT NOT NULL, answer INTEGER NOT NULL, height INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS advice_question ON advice (question, height);
CREATE INDEX IF NOT EXISTS advice_height ON advice (height);
CREATE TABLE IF NOT EXISTS volumes (token TEXT NOT NULL, height INTEGER NOT NULL, coins INTEGER NOT NULL, PRIMARY KEY (token, height)) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS volumes_height ON volumes (height);
CREATE INDEX IF NOT EXISTS blocks_time ON blocks (time);
"""
VERSION = 7 # an index of another version is made again
TARGET = 20 # seconds between blocks
CHART_BLOCKS = 60
MATURITY = 720 # a reward can be spent in this block after its own
MINERS = 10
CHART_POINTS = 240
RATE_BLOCKS = 30
PRICE_RANGES = {"hour": (60, 60), "day": (900, 96), "week": (7200, 84), "month": (28800, 90)} # the same for the price of a token
PRICE_STEPS = (60, 300, 900, 3600, 7200, 14400, 28800, 86400, 259200, 604800, 2592000)
RANGES = {"day": (1800, 48), "week": (10800, 56), "month": (43200, 60), "fortnight": (86400, 14)} # seconds in a point of a chart, and how many points
HOLDERS = 5
LATEST = 10
PAST_VOTES = 12
MAX_LOCKS = 50
ADVICE_NOTE = "6a27" + b"VGLMA1".hex() # OP_RETURN, the name, 32 bytes with the id of a question, and 1 byte with the answer
MAX_QUESTIONS = 50
LOCK_RECORD = "6a0a" + b"VGLML1".hex() # OP_RETURN, the name, and 4 bytes with the moment
BIO_LENGTH = 280
BIO_HIDDEN = re.compile("[\u0000-\u001f\u007f-\u009f\u00ad\u061c\u200b\u200e\u200f\u2028-\u202e\u2060-\u206f\ufeff\ufff9-\ufffb\ud800-\udfff]") # these can make a text look different from what it is
MAX_BIO = 12_000 # bytes of a request with a text and its signature
LOGO_SIZE = 128 # pixels, both ways
MAX_LOGO = 100_000 # bytes of a request with a logo and its signature
BIO_LATE = 600 # seconds that the clock of a visitor can be wrong
LOCK_FROM = 500_000_000 # a lower number is the height of a block, not a moment
LOCK_TO = 0x7fffffff
# The address of 32 zeros. Nobody can have a key for it, and everybody can see that: it was not made from a key. What is there, is gone.
BURN = {"mainnet": "vglm1q" + "q" * 52 + "7u0qda", "testnet": "tvglm1q" + "q" * 52 + "pamr2k", "regtest": "bcrt1q" + "q" * 52 + "3xueyj"}
BURNED = tuple(BURN.values())
LATEST_BLOCKS = 5000 # how far back to look for payments, if there are few
# What is in an output. In the index, "address" is the owner of the first three and of a ballot, and the script of the others.
PLAIN, TOKEN, ORDER, POOL, OTHER, BALLOT = range(6)
ANSWERS = ("halve", "keep", "double")
LOWEST_SITE_FEE = 12_000 # for a launch: a smaller output is not worth spending


def tagged_hash(tag, token):
    start = hashlib.sha256(tag).digest()
    return hashlib.sha256(start + start + bytes.fromhex(token)[::-1]).digest()[::-1].hex()


def token_id(txid, n):
    """The id of a token that is launched with this coin as the first."""
    start = hashlib.sha256(b"Vigilum/token").digest()
    return hashlib.sha256(start + start + bytes.fromhex(txid)[::-1] + n.to_bytes(4, "little")).digest()[::-1].hex()


def bio_hash(token, address, when, text):
    """What the maker of a token signs, as in bioHash() of the extension."""
    start = hashlib.sha256(b"Vigilum/bio").digest()
    return hashlib.sha256(start + start + bytes.fromhex(token)[::-1] + bytes([len(address)]) + address.encode("ascii") + when.to_bytes(8, "little") + text.encode()).hexdigest()


def logo_hash(token, address, when, image):
    """The same for a logo, as in logoHash() of the extension."""
    start = hashlib.sha256(b"Vigilum/logo").digest()
    return hashlib.sha256(start + start + bytes.fromhex(token)[::-1] + bytes([len(address)]) + address.encode("ascii") + when.to_bytes(8, "little") + hashlib.sha256(image).digest()).hexdigest()


def png(kind, raw):
    chunk = lambda name, data: len(data).to_bytes(4, "big") + name + data + zlib.crc32(name + data).to_bytes(4, "big")
    head = LOGO_SIZE.to_bytes(4, "big") * 2 + bytes([8, kind, 0, 0, 0])
    return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", head) + chunk(b"IDAT", zlib.compress(raw, 9)) + chunk(b"IEND", b"")


def clean_logo(image):
    """The same picture, made again from only its pixels: so nothing else can hide in the file. ValueError if it is not a PNG of the right size."""
    if image[:8] != b"\x89PNG\r\n\x1a\n":
        raise ValueError("logo")
    at, kind, packed, name = 8, None, b"", None
    while name != b"IEND":
        size, name = int.from_bytes(image[at:at + 4], "big"), image[at + 4:at + 8]
        data, check = image[at + 8:at + 8 + size], image[at + 8 + size:at + 12 + size]
        if len(name) != 4 or len(data) != size or check != zlib.crc32(name + data).to_bytes(4, "big") or (kind is None) != (name == b"IHDR"):
            raise ValueError("logo")
        if name == b"IHDR":
            kind = data[9] if size == 13 and data[:9] == LOGO_SIZE.to_bytes(4, "big") * 2 + b"\x08" and data[9] in (2, 6) and data[10:] == bytes(3) else -1
            if kind < 0:
                raise ValueError("logo")
        elif name == b"IDAT":
            packed += data
        elif name != b"IEND" and not name[0] & 32: # a part that a viewer may not skip
            raise ValueError("logo")
        at += 12 + size
    line = 1 + LOGO_SIZE * (3 if kind == 2 else 4)
    try:
        unpack = zlib.decompressobj()
        raw = unpack.decompress(packed, line * LOGO_SIZE + 1) # never more, whatever the file says
    except zlib.error as e:
        raise ValueError("logo") from e
    if len(raw) != line * LOGO_SIZE or not unpack.eof or any(raw[y * line] > 4 for y in range(LOGO_SIZE)):
        raise ValueError("logo")
    return png(kind, raw)


def logo_name(image):
    return hashlib.sha256(image).hexdigest()[:16]


class Bios:
    """What the makers of tokens wrote about them, and their logos. This is not on the chain, so it has a file of its own: the index can be made again, this cannot."""

    def __init__(self, file, hidden=None):
        self.file, self.hidden, self.lock = file, hidden, threading.Lock()
        with self.open() as db:
            db.execute("CREATE TABLE IF NOT EXISTS bios (token TEXT PRIMARY KEY, time INTEGER NOT NULL, text TEXT NOT NULL, public_key TEXT NOT NULL, signature TEXT NOT NULL)")
            # A logo waits until whoever runs this site approves it. Until then the old one stays.
            db.execute("CREATE TABLE IF NOT EXISTS logos (token TEXT PRIMARY KEY, time INTEGER NOT NULL, waiting BLOB, shown BLOB)")

    @contextlib.contextmanager
    def open(self):
        db = sqlite3.connect(self.file, timeout=5)
        try:
            with db:
                yield db
        finally:
            db.close()

    def is_hidden(self, token):
        """Whether whoever runs this site does not want to show it."""
        try:
            return bool(self.hidden) and token in self.hidden.read_text(encoding="ascii", errors="replace").split()
        except OSError:
            return False

    def get(self, token):
        if self.is_hidden(token):
            return ""
        with self.open() as db:
            row = db.execute("SELECT text FROM bios WHERE token = ?", (token,)).fetchone()
        return row[0] if row else ""

    def put(self, token, when, text, public_key, signature):
        """Only a newer text replaces another: so nobody can send an old one again."""
        with self.lock, self.open() as db:
            old = db.execute("SELECT time FROM bios WHERE token = ?", (token,)).fetchone()
            if old and old[0] >= when:
                raise ValueError("older")
            db.execute("REPLACE INTO bios VALUES (?, ?, ?, ?, ?)", (token, when, text, public_key, signature))

    def put_logo(self, token, when, image):
        """A new logo waits. Without a picture, the maker takes the logo away, and that needs no approval."""
        with self.lock, self.open() as db:
            old = db.execute("SELECT time, shown FROM logos WHERE token = ?", (token,)).fetchone()
            if old and old[0] >= when:
                raise ValueError("older")
            db.execute("REPLACE INTO logos VALUES (?, ?, ?, ?)", (token, when, image or None, old[1] if old and image else None))

    def logo(self, token):
        """The approved logo, or None."""
        if self.is_hidden(token):
            return None
        with self.open() as db:
            row = db.execute("SELECT shown FROM logos WHERE token = ?", (token,)).fetchone()
        return row[0] if row else None

    def logo_names(self, tokens):
        """For each token: the name of its approved logo, or None. The name changes with the picture."""
        return {token: logo_name(image) if image else None for token in tokens for image in [self.logo(token)]}

    def all_logos(self):
        with self.open() as db:
            return db.execute("SELECT token, waiting, shown FROM logos WHERE waiting IS NOT NULL OR shown IS NOT NULL ORDER BY time DESC").fetchall()

    def decide(self, token, name, action):
        """name: of the picture that was looked at. If the maker sent another one meanwhile, nothing happens. Returns whether it is done."""
        with self.lock, self.open() as db:
            row = db.execute("SELECT waiting, shown FROM logos WHERE token = ?", (token,)).fetchone()
            image = row and row[action == "hide"]
            if not image or logo_name(image) != name:
                return False
            change = {"approve": "shown = waiting, waiting = NULL", "refuse": "waiting = NULL", "hide": "shown = NULL"}[action]
            db.execute(f"UPDATE logos SET {change} WHERE token = ?", (token,))
        return True


def pool_places(tx):
    """The place of the coin of every pool that a settlement changes, and its token."""
    if tx["version"] != SETTLEMENT:
        return {}
    return {tagged_hash(b"Vigilum/pool", out["pool"]["token"]): out["pool"]["token"] for out in tx["vout"] if "pool" in out}


def describe(out):
    """The kind of an output, its owner or script, its token and the units of that. A ballot has its vote and answer there."""
    script = out["scriptPubKey"]
    if "token" in out:
        return TOKEN, out["token"]["address"], out["token"]["id"], int(out["token"]["units"])
    if "order" in out:
        return ORDER, out["order"]["address"], out["order"]["token"], None
    if "pool" in out:
        return POOL, script["hex"], out["pool"]["token"], int(out["pool"]["units"])
    if "ballot" in out:
        return BALLOT, out["ballot"]["address"], None, out["ballot"]["vote"] * 4 + ANSWERS.index(out["ballot"]["answer"])
    return (PLAIN, script["address"], None, None) if "address" in script else (OTHER, script["hex"], None, None)


def swapped_coins(coins, tokens, orders):
    """How many coins the swaps of one block moved in one pool, both ways together, without the fee of a site.
    orders: (buys, amount, minimum), as they are in the block. The same steps as SwapAll() in src/consensus/pool.cpp."""
    net = [amount - amount // 10000 * 30 - (amount % 10000 * 30 + 9999) // 10000 for _, amount, _ in orders]
    least = [max(1, minimum) for _, _, minimum in orders]
    # The swaps with the widest limit get their turn first.
    rank = lambda i: (-Fraction(net[i] * (tokens ** 2 if orders[i][0] else coins ** 2), least[i]), -orders[i][1], not orders[i][0], i)
    waiting, accepted, tight, top, bottom, again = sorted((i for i in range(len(orders)) if net[i] > 0), key=rank), [], {}, coins, tokens, True
    while again:
        again, left = False, []
        for i in waiting:
            buys = orders[i][0]
            new_top, new_bottom = top + (net[i] if buys else 0), bottom + (0 if buys else net[i])
            other = tight.get(buys)
            limits = {**tight, buys: i if other is None or least[i] * net[other] > least[other] * net[i] else other}
            if any(net[j] * (new_bottom if way else new_top) < least[j] * (new_top if way else new_bottom) for way, j in limits.items()):
                left.append(i)
                continue
            top, bottom, tight, again = new_top, new_bottom, limits, True
            accepted.append(i)
        waiting = left
    return sum(orders[i][1] if orders[i][0] else net[i] * top // bottom for i in accepted)


def ballot(number):
    return {"vote": number // 4, "answer": ANSWERS[number % 4]}


def pool_state(coins, units, script):
    """Amounts of tokens are text, because they can be too large for JavaScript."""
    return {"coins": coins, "units": str(units), "shares": str(int.from_bytes(bytes.fromhex(script)[41:49], "little"))}


def lock_record(out):
    """The moment that a transaction says it locks something until. Not checked yet."""
    script = out["scriptPubKey"]["hex"]
    if script.startswith(LOCK_RECORD) and len(script) == len(LOCK_RECORD) + 8:
        until = int.from_bytes(bytes.fromhex(script[-8:]), "little")
        return until if LOCK_FROM <= until <= LOCK_TO else None
    return None


def advice_note(tx):
    """The answer to a question for advice in a transaction: (question, answer from 0), or None. The coins in its first output count."""
    if describe(tx["vout"][0])[0] == PLAIN:
        for script in (out["scriptPubKey"]["hex"] for out in tx["vout"][1:]):
            if script.startswith(ADVICE_NOTE) and len(script) == len(ADVICE_NOTE) + 66 and script[-2:] != "00":
                return script[-66:-2], int(script[-2:], 16) - 1
    return None


def question_id(network, q):
    """A question is its text: with another word or date it is another question, and the answers to this one do not count for it.
    The extension calculates the same from what it shows."""
    both = lambda text: [text["nl"], text["en"]]
    parts = ["VGLMA1", network, q["from"], q["start"], q["voting_ends"], q["count"], *both(q["title"]), *both(q["text"]), *([a[lang] for a in q["answers"]] for lang in ("nl", "en"))]
    return hashlib.sha256(json.dumps(parts, ensure_ascii=False, separators=(",", ":")).encode()).hexdigest()


def read_question(network, q):
    """Check a question from the file, and give only what belongs in it. Raises ValueError, KeyError or TypeError."""
    def text(value, most):
        # No characters that you cannot see, or that change the order of others.
        if not isinstance(value, str) or not 1 <= len(value) <= most or value != value.strip() or any(unicodedata.category(c) in ("Cc", "Cf", "Cs", "Co", "Zl", "Zp") for c in value):
            raise ValueError(f"not a good text: {value!r}")
        return value
    both = lambda value, most: {lang: text(value[lang], most) for lang in ("nl", "en")}
    result = {"from": text(q["from"], 40), **{key: q[key] for key in ("start", "voting_ends", "count")}, "title": both(q["title"], 120), "text": both(q["text"], 1500), "answers": [both(a, 80) for a in q["answers"]]}
    if any(type(result[key]) is not int for key in ("start", "voting_ends", "count")) or not 0 < result["start"] <= result["voting_ends"] < result["count"] < 2**31:
        raise ValueError("not a good period")
    if not 2 <= len(result["answers"]) <= 6 or any(len({a[lang] for a in result["answers"]}) != len(result["answers"]) for lang in ("nl", "en")):
        raise ValueError("a question has 2 to 6 different answers")
    done = q.get("done") # what the one who asked did with the result. Not a part of the question.
    if done:
        done = {**both(done, 600), "txid": done.get("txid")}
        if done["txid"] is not None and not HASH.fullmatch(done["txid"]):
            raise ValueError("not a good txid")
    return {"id": question_id(network, result), **result, "done": done or None}


def find_locks(tx):
    """The addresses in a transaction that are really locked: (address, until, input with the same key).

    Anybody can write that something is locked, so calculate it. An address is a hash of a script. An input shows the script of
    the payer, <key> OP_CHECKSIG. With <until> OP_CHECKLOCKTIMEVERIFY OP_DROP before it, it must give the address in the output."""
    until = next(filter(None, map(lock_record, tx["vout"])), None)
    if not until:
        return []
    before, found = b"\x04" + until.to_bytes(4, "little") + b"\xb1\x75", {}
    for vin in tx["vin"]:
        witness = vin.get("txinwitness", [])
        if len(witness) == 2 and len(witness[1]) == 2632 and witness[1].startswith("4d2005") and witness[1].endswith("ac"):
            found[hashlib.sha256(before + bytes.fromhex(witness[1])).hexdigest()] = vin
    places = [(describe(out), out["scriptPubKey"]["hex"]) for out in tx["vout"]]
    return [(address, until, found[script[-64:]]) for (kind, address, _, _), script in places if kind in (PLAIN, TOKEN) and script[-68:-64] == "0020" and script[-64:] in found]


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
        self.swap_list = None # the list of swap sites, if it is not the file
        self.rpc = rpc
        self.database = str(database)
        self.lock = threading.Lock() # one writer
        self.mempool = {}
        self.unconfirmed = ({}, {}) # the outputs of waiting payments, by owner, and the coins that they spend
        self.arrived = {} # when the node saw each waiting payment
        self.stats_cache = (0, None)
        self.network_cache = {}
        self.hardest = None # the block that needed the most attempts so far: {height, time, work}
        self.looked_at = None # up to which block that is known: (height, hash, work of the whole chain)
        self.overview_cache = (0, None, None)
        self.chain = None # its name
        self.names_file = None # names of other miners, for example a second computer
        self.miners_file = None # the addresses of the miner on this computer, if it wants to show them
        self.status_cache = (0, None, None)
        self.pot_cache = (None, None)
        self.names, self.notes_file = [], None # names of addresses that this server knows, and what their payments were for
        self.supply = self.votes = None # at the last block in the index
        self.past_votes = (None, None)
        self.questions_file, self.questions_read = None, (None, []) # questions for advice
        self.questions_cache = (None, None, None)
        with self.connect() as db:
            if db.execute("PRAGMA user_version").fetchone()[0] != VERSION:
                # How long payments waited is not in the blocks, so keep what was measured.
                db.execute("CREATE TABLE IF NOT EXISTS waits (hash TEXT PRIMARY KEY, waited REAL NOT NULL, measured INTEGER NOT NULL)")
                if db.execute("SELECT COUNT(*) AS n FROM sqlite_master WHERE name IN ('stats', 'blocks')").fetchone()["n"] == 2:
                    db.execute("INSERT OR REPLACE INTO waits SELECT hash, waited, measured FROM stats JOIN blocks USING (height) WHERE measured > 0")
                for table in ("blocks", "txs", "coins", "stats", "tokens", "locks", "advice"):
                    db.execute(f"DROP TABLE IF EXISTS {table}")
                db.execute(f"PRAGMA user_version = {VERSION}")
            db.executescript(SCHEMA)

    def connect(self, limit=None):
        db = sqlite3.connect(self.database, timeout=30)
        db.row_factory = sqlite3.Row
        db.execute("PRAGMA journal_mode=WAL")
        db.execute("PRAGMA synchronous=NORMAL")
        if limit: # a question that takes too long stops with an error
            end = time.monotonic() + limit
            db.set_progress_handler(lambda: time.monotonic() > end, 10_000)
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
                        self.supply, self.votes = supply, self.rpc("getvoteinfo", tip["hash"])
                        break
                    block = self.rpc("getblock", self.rpc("getblockhash", height), 2)
                    if tip and block["previousblockhash"] != tip["hash"]:
                        continue
                    with db:
                        self.add_block(db, block)
                        waits = [max(0, time.time() - self.arrived[tx["txid"]]) for tx in block["tx"] if tx["txid"] in self.arrived]
                        kept = db.execute("SELECT waited, measured FROM waits WHERE hash = ?", (block["hash"],)).fetchone()
                        if kept and not waits: # of an older index
                            waits = [kept["waited"] / kept["measured"]] * kept["measured"]
                        db.execute("INSERT INTO stats VALUES (?, ?, ?, ?, ?)", (height, block["chainwork"], sum(waits), len(waits), sum(tx["version"] != SETTLEMENT for tx in block["tx"][1:])))
                self.find_hardest(db)
                self.sync_mempool()
            finally:
                db.close()

    @staticmethod
    def disconnect(db, height):
        db.execute("UPDATE coins SET spent_txid = NULL, spent_height = NULL WHERE spent_height = ?", (height,))
        for table in ("coins", "txs", "blocks", "stats", "tokens", "locks", "advice", "volumes"):
            db.execute(f"DELETE FROM {table} WHERE height = ?", (height,))

    @staticmethod
    def add_block(db, block):
        height = block["height"]
        db.execute("INSERT INTO blocks VALUES (?, ?, ?, ?, ?)", (height, block["hash"], block["time"], block["nTx"], block["size"]))
        if height == 0:
            return # the genesis block has no coins that exist
        swaps = {} # of each token, in the order of the block
        for tx in block["tx"][1:]:
            for out in tx["vout"]:
                if (order := out.get("order")) and order["kind"] in ("buy", "sell"):
                    swaps.setdefault(order["token"], []).append((order["kind"] == "buy", int(order["amount"]), int(order["minimum"])))
        for token, orders in swaps.items():
            # The transactions of this block are not in the index yet, so this is the pool as it was before.
            if (pool := db.execute("SELECT value, units FROM coins WHERE token = ? AND kind = ? AND spent_txid IS NULL", (token, POOL)).fetchone()) and (volume := swapped_coins(pool["value"], pool["units"], orders)):
                db.execute("INSERT INTO volumes VALUES (?, ?, ?)", (token, height, volume))
        for pos, tx in enumerate(block["tx"]):
            db.execute("INSERT INTO txs VALUES (?, ?, ?)", (tx["txid"], height, pos))
            pools = pool_places(tx)
            for vin in tx["vin"]:
                if vin.get("txid") in pools:
                    # A pool is not at the id of a transaction. In the index it is, so look for the only one that is not spent.
                    changed = db.execute("UPDATE coins SET spent_txid = ?, spent_height = ? WHERE token = ? AND kind = ? AND spent_txid IS NULL", (tx["txid"], height, pools[vin["txid"]], POOL))
                    assert changed.rowcount == 1, "a pool is missing from the index"
                elif "txid" in vin:
                    changed = db.execute("UPDATE coins SET spent_txid = ?, spent_height = ? WHERE txid = ? AND n = ? AND spent_txid IS NULL", (tx["txid"], height, vin["txid"], vin["vout"]))
                    assert changed.rowcount == 1, "a spent coin is missing from the index"
            for out in tx["vout"]:
                if out["scriptPubKey"]["type"] != "nulldata":
                    db.execute("INSERT INTO coins VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL)", (tx["txid"], out["n"], *describe(out), units(out["value"]), height, pos == 0))
                if launch := out.get("token_launch"):
                    db.execute("INSERT INTO tokens VALUES (?, ?, ?, ?, ?, NULL, ?, ?)", (launch["id"], launch["symbol"], launch["name"], launch["decimals"], int(launch["supply"]), tx["txid"], height))
                if pool := out.get("pool"):
                    # The first settlement of a pool also makes its shares.
                    db.execute("INSERT OR IGNORE INTO tokens VALUES (?, NULL, NULL, 0, NULL, ?, ?, ?)", (tagged_hash(b"Vigilum/share", pool["token"]), pool["token"], tx["txid"], height))

            if note := advice_note(tx):
                db.execute("INSERT INTO advice VALUES (?, ?, ?, ?)", (tx["txid"], *note, height))
            for address, until, vin in find_locks(tx):
                owner = db.execute("SELECT address FROM coins WHERE txid = ? AND n = ?", (vin["txid"], vin["vout"])).fetchone()["address"]
                db.execute("INSERT OR IGNORE INTO locks VALUES (?, ?, ?, ?, ?)", (address, tx["txid"], until, owner, height))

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
        waiting, spending = {}, {}
        for txid, tx in fresh.items():
            for vin in tx["vin"]:
                spending[vin["txid"], vin["vout"]] = txid
            note = advice_note(tx)
            for out in tx["vout"]:
                kind, owner, token, amount = describe(out)
                waiting.setdefault(owner, []).append({"txid": txid, "n": out["n"], "kind": kind, "token": token, "units": amount, "value": units(out["value"]), "order": out.get("order"), "advice": note if out["n"] == 0 else None})
        self.mempool, self.arrived, self.unconfirmed = fresh, arrived, (waiting, spending)

    def follow(self, seconds):
        while True:
            try:
                self.sync()
            except (OSError, RPCError, ValueError, http.client.HTTPException, sqlite3.Error) as e:
                print(f"waiting for the node: {e}", flush=True)
            time.sleep(seconds)

    # --- answers ---

    def status(self):
        when, about, answer = self.status_cache
        if time.time() - when < 2 and about is self.supply: # never older than the last block
            return answer
        # Everything is about the last block in the index, not that of the node: it must fit with the answers about addresses.
        supply = self.supply
        if not supply:
            raise OSError("the index is not ready")
        db = self.connect(QUERY_TIME)
        try:
            transactions = db.execute("SELECT SUM(payments) AS n FROM stats").fetchone()["n"]
            recent = db.execute("SELECT time, work FROM blocks JOIN stats USING (height) WHERE height > 0 ORDER BY height DESC LIMIT 31").fetchall()
        finally:
            db.close()
        chain = self.rpc("getblockchaininfo")
        rate, at_most = self.power_now([(row["time"], int(row["work"], 16)) for row in recent], time.time())
        answer = {
            "network": self.network_name(),
            "height": supply["height"], "time": chain["time"], "syncing": chain["initialblockdownload"],
            "hashrate": rate, "hashrate_at_most": at_most, "peers": self.rpc("getconnectioncount"), "mempool": len(self.mempool), "transactions": transactions or 0,
            "year": supply["year"], "min_fee_rate": 10, "token_fee": units(self.votes["token_fee"]),
            "vote": self.votes["vote"]["number"] if self.votes["phase"] in ("voting", "holding") else None, # coins that vote in this one must not move
            "questions": [q["id"] for q in self.questions(supply)["questions"] if q["phase"] in ("voting", "holding")], # the same for these
            **{key: units(supply[key]) for key in ("max_supply", "issued", "pot", "circulating", "next_reward")},
        }
        self.status_cache = (time.time(), supply, answer)
        return answer

    @staticmethod
    def power_now(blocks, now):
        """An estimate of the attempts per second right now, and whether it is only an upper limit. `blocks` has the time and
        the work of the whole chain at the latest blocks, newest first. The node only looks at the time between blocks, so its number stays the
        same when miners leave. Here the time since the last block counts too. If three times the work of a block did not give
        one, the power is almost certainly (95%) lower than that."""
        if len(blocks) < 2:
            return 0.0, False
        average = (blocks[0][1] - blocks[-1][1]) / max(1, now - blocks[-1][0])
        limit = 3 * (blocks[0][1] - blocks[1][1]) / max(1, now - blocks[0][0])
        return (limit, True) if limit < average else (average, False)

    @staticmethod
    def schedule(db):
        """Where the schedule starts: the time of block 1, as in GetNextWorkASERT, and the attempts that block 1 needed."""
        first = db.execute("SELECT time, work FROM blocks JOIN stats USING (height) WHERE height = 1").fetchone()
        if not first:
            return None, None
        return first["time"], int(first["work"], 16) - int(db.execute("SELECT work FROM stats WHERE height = 0").fetchone()["work"], 16)

    def find_hardest(self, db):
        """Look at the blocks that are new since the last time. If blocks were replaced, look at all of them again."""
        if self.looked_at and not db.execute("SELECT 1 FROM blocks WHERE height = ? AND hash = ?", self.looked_at[:2]).fetchone():
            self.looked_at = None
        height, before, best = (self.looked_at[0], self.looked_at[2], self.hardest) if self.looked_at else (-1, None, None)
        for row in db.execute("SELECT height, hash, time, work FROM blocks JOIN stats USING (height) WHERE height > ? ORDER BY height", (height,)):
            total = int(row["work"], 16)
            if before is not None and (best is None or total - before > best["work"]):
                best = {"height": row["height"], "time": row["time"], "work": total - before}
            before = total
            self.looked_at = (row["height"], row["hash"], total)
        self.hardest = best

    def stats(self):
        """The numbers of the charts: seconds per block, how long payments waited, and hashes per second."""
        when, answer = self.stats_cache
        if time.time() - when < 2:
            return answer
        db = self.connect(QUERY_TIME)
        try:
            rows = db.execute("SELECT height, time, work, payments FROM blocks JOIN stats USING (height) WHERE height > 0 ORDER BY height DESC LIMIT ?", (CHART_POINTS + RATE_BLOCKS,)).fetchall()[::-1]
            paid = db.execute("SELECT height, waited / measured AS seconds, measured AS count FROM stats WHERE measured > 0 ORDER BY height DESC LIMIT ?", (CHART_BLOCKS,)).fetchall()[::-1]
            begin, start_work = self.schedule(db)
        finally:
            db.close()
        # How many seconds the chain is ahead at each block, and how many attempts that block needed on average.
        ahead = [{"height": b["height"], "lead": TARGET * (b["height"] - 1) - (b["time"] - begin), "work": int(b["work"], 16) - int(a["work"], 16)} for a, b in zip(rows, rows[1:])][-CHART_POINTS:]
        rates = []
        for i in range(max(1, len(rows) - CHART_POINTS), len(rows)):
            first, last = rows[max(0, i - RATE_BLOCKS)], rows[i]
            work = int(last["work"], 16) - int(first["work"], 16)
            rates.append({"height": last["height"], "rate": work / max(1, last["time"] - first["time"])})
        # Miners write the time in their block, so a block can seem older than the one before it.
        intervals = [{"height": b["height"], "seconds": max(0, b["time"] - a["time"])} for a, b in zip(rows, rows[1:])][-CHART_BLOCKS:]
        answer = {"target": TARGET, "start_work": start_work, "hardest": self.hardest, "schedule": ahead, "intervals": intervals, "payments": [dict(row) for row in paid], "hashrate": rates, "transactions": [{"height": row["height"], "count": row["payments"]} for row in rows[-CHART_BLOCKS:]]}
        self.stats_cache = (time.time(), answer)
        return answer

    def network(self, name):
        """The same numbers over time. Each point is a part of the period, also if no block came in it."""
        if name not in (*RANGES, "all"):
            raise ValueError(name)
        when, answer, tip = self.network_cache.get(name, (0, None, None))
        if time.time() - when < 10 and tip == self.supply:
            return answer
        supply, now, db = self.supply, time.time(), self.connect(QUERY_TIME)
        try:
            if name == "all":
                first = db.execute("SELECT time FROM blocks WHERE height = 1").fetchone()
                step, count = max(1800, math.ceil((now - (first["time"] if first else now)) / 60 / 1800) * 1800), 61
                start = int((first["time"] if first else now) // step * step)
                count = min(count, max(1, math.ceil((now - start) / step)))
            else:
                step, count = RANGES[name]
                start = int(math.ceil(now / step) - count) * step
            rows = {row["slot"]: row for row in db.execute("""SELECT (time - ?) / ? AS slot, COUNT(*) AS blocks, SUM(payments) AS payments, SUM(waited) AS waited, SUM(measured) AS measured, MAX(height) AS last
                FROM blocks JOIN stats USING (height) WHERE time >= ? AND height > 0 GROUP BY slot""", (start, step, start))}
            before = db.execute("SELECT height, work FROM blocks JOIN stats USING (height) WHERE time < ? ORDER BY height DESC LIMIT 1", (start,)).fetchone() or db.execute("SELECT height, work FROM stats WHERE height = 0").fetchone()
            begin, start_work = self.schedule(db)
            height = before["height"] if before else 0
            done, points = int(before["work"], 16) if before else 0, []
            for slot in range(count):
                # The clock of a miner can be a little ahead: what is in the future belongs to the last point.
                found = [rows[k] for k in ([slot] if slot < count - 1 else sorted(k for k in rows if k >= slot)) if k in rows]
                total = {key: sum(row[key] for row in found) for key in ("blocks", "payments", "waited", "measured")}
                work = done
                if found:
                    height = max(height, *(row["last"] for row in found))
                    work = max(done, int(db.execute("SELECT work FROM stats WHERE height = ?", (max(row["last"] for row in found),)).fetchone()["work"], 16))
                seconds = max(1, min(step, now - start - slot * step))
                points.append({"time": start + slot * step, "seconds": seconds, "rate": (work - done) / seconds, "work": work - done,
                               "lead": TARGET * (height - 1) - (start + slot * step + seconds - begin) if height > 0 else None, **total})
                done = work
        finally:
            db.close()
        answer = {"target": TARGET, "start_work": start_work, "hardest": self.hardest, "step": step, "points": points}
        self.network_cache[name] = (time.time(), answer, supply)
        return answer

    def local_miner(self):
        try:
            words = self.miners_file.read_text(encoding="utf-8").split() if self.miners_file else []
        except OSError: # none yet
            words = []
        named = self.miner_names()
        return [word for word in words if ADDRESS.fullmatch(word) and word not in named][:MAX_COINS]

    def miner_names(self):
        """Each line has an address and a name. Such a miner is shown apart, also if its rewards go to the wallet on this computer."""
        try:
            lines = self.names_file.read_text(encoding="utf-8").splitlines() if self.names_file else []
        except (OSError, UnicodeDecodeError):
            lines = []
        pairs = [line.split(maxsplit=1) for line in lines]
        return {pair[0]: pair[1].strip()[:30] for pair in pairs if len(pair) == 2 and ADDRESS.fullmatch(pair[0])}

    @staticmethod
    def mined(db, addresses, day):
        """What a miner earned. A reward is new coins and tips; it can be spent after some hours."""
        tip = db.execute("SELECT MAX(height) AS height FROM blocks").fetchone()["height"] or 0
        rows = db.execute(f"""SELECT height, time, SUM(value) AS value, SUM(CASE WHEN spent_txid IS NULL THEN value ELSE 0 END) AS left FROM coins JOIN blocks USING (height)
            WHERE coinbase = 1 AND address IN ({", ".join("?" * len(addresses))}) GROUP BY height ORDER BY height DESC""", addresses).fetchall()
        today, ready = [row for row in rows if row["time"] >= day], tip + 1 - MATURITY
        return {"blocks": len(rows), "mined": sum(row["value"] for row in rows), "day_blocks": len(today), "day_mined": sum(row["value"] for row in today),
                "waiting": sum(row["left"] for row in rows if row["height"] > ready), "latest": [{key: row[key] for key in ("height", "time", "value")} for row in rows[:5]]}

    def miners(self, address):
        """The miners of the last 24 hours, and what one of them earned: an address, or the miner on this computer."""
        if address and not ADDRESS.fullmatch(address):
            raise ValueError(address)
        db, day, local = self.connect(QUERY_TIME), time.time() - 86400, self.local_miner()
        names = self.miner_names()
        try:
            rows = db.execute("""SELECT address, COUNT(DISTINCT height) AS blocks, SUM(value) AS value FROM blocks JOIN coins USING (height)
                WHERE coinbase = 1 AND time >= ? GROUP BY address""", (day,)).fetchall()
            groups = {}
            for row in rows:
                here = row["address"] in local
                group = groups.setdefault("" if here else row["address"], {"address": None if here else row["address"], "name": None if here else names.get(row["address"]), "blocks": 0, "mined": 0})
                group["blocks"] += row["blocks"]
                group["mined"] += row["value"]
            chosen = [address] if address else local
            return {"blocks": db.execute("SELECT COUNT(*) AS n FROM blocks WHERE time >= ? AND height > 0", (day,)).fetchone()["n"], "count": len(groups),
                    "miners": sorted(groups.values(), key=lambda g: -g["blocks"])[:MINERS], "one": self.mined(db, chosen, day) if chosen else None}
        finally:
            db.close()

    def blocks(self, before):
        db = self.connect(QUERY_TIME)
        try:
            rows = db.execute("SELECT * FROM blocks WHERE height < ? ORDER BY height DESC LIMIT ?", (before, PAGE)).fetchall()
            return {"blocks": [{**dict(row), **self.mined_by(db, row["height"])} for row in rows]}
        finally:
            db.close()

    def mined_by(self, db, height):
        """Who made a block, and what they got: new coins and tips."""
        rows = db.execute("SELECT address, SUM(value) AS value FROM coins WHERE coinbase = 1 AND height = ? GROUP BY address ORDER BY value DESC", (height,)).fetchall()
        miner = rows[0]["address"] if rows and ADDRESS.fullmatch(rows[0]["address"]) else None
        return {"miner": miner, "miner_name": self.miner_names().get(miner), "reward": sum(row["value"] for row in rows)}

    KINDS = """CASE WHEN EXISTS (SELECT 1 FROM tokens WHERE tokens.txid = txs.txid AND shares_of IS NULL) THEN 'launch'
        WHEN EXISTS (SELECT 1 FROM coins WHERE coins.txid = txs.txid AND kind = 3) THEN 'settlement'
        WHEN EXISTS (SELECT 1 FROM coins WHERE coins.txid = txs.txid AND kind = 2) THEN 'order'
        WHEN EXISTS (SELECT 1 FROM coins WHERE coins.txid = txs.txid AND kind = 5) OR EXISTS (SELECT 1 FROM advice WHERE advice.txid = txs.txid) THEN 'vote'
        WHEN EXISTS (SELECT 1 FROM coins WHERE coins.txid = txs.txid AND kind = 1) THEN 'token' ELSE 'payment' END"""

    def listed(self, db, rows):
        """What a list shows about transactions: the kind, the tokens, who paid, who got it, and the fee. rows: txid, height and pos."""
        result = []
        for row in rows:
            key = (row["txid"],)
            kind = db.execute(f"SELECT {self.KINDS} AS kind FROM txs WHERE txid = ?", key).fetchone()["kind"] if row["pos"] else "reward"
            made = db.execute("SELECT kind, address, token, value FROM coins WHERE txid = ? ORDER BY n", key).fetchall()
            spent = db.execute("SELECT kind, address, value FROM coins WHERE spent_height = ? AND spent_txid = ?", (row["height"], row["txid"])).fetchall()
            tokens = {c["token"]: None for c in made if c["token"]}
            symbols = [db.execute("SELECT id, symbol FROM tokens WHERE id = (SELECT COALESCE(shares_of, id) FROM tokens WHERE id = ?)", (token,)).fetchone() for token in list(tokens)[:LATEST]]
            people = lambda coins: list(dict.fromkeys(c["address"] for c in coins if c["kind"] in (0, 1, 5) and ADDRESS.fullmatch(c["address"])))
            senders, receivers, value = people(spent), people(made), sum(c["value"] for c in made)
            result.append({"txid": row["txid"], "height": row["height"], "time": row["time"], "kind": kind, "value": value, "fee": sum(c["value"] for c in spent) - value if spent else None,
                           "tokens": [{"id": i, "symbol": name} for i, name in dict((t["id"], t["symbol"]) for t in symbols if t).items()][:3],
                           "from": senders[:2], "from_count": len(senders), "to": receivers[:2], "to_count": len(receivers)})
        return result

    def latest(self, before, limit):
        """The last transactions that are not a reward for a miner. before: (height, place in the block), of the last one on the page before."""
        db = self.connect(QUERY_TIME)
        try:
            tip = db.execute("SELECT MAX(height) FROM blocks").fetchone()[0] or 0
            height, pos = before or (tip + 1, 0)
            low = min(height, tip + 1) - LATEST_BLOCKS
            rows = db.execute("""SELECT txid, height, pos, time FROM txs JOIN blocks USING (height) WHERE pos > 0 AND height >= ? AND height <= ? AND (height < ? OR pos < ?)
                ORDER BY height DESC, pos DESC LIMIT ?""", (low, height, height, pos, limit)).fetchall()
            following = f"{rows[-1]['height']}.{rows[-1]['pos']}" if len(rows) == limit else f"{low}.0" if low > 1 else None
            return {"transactions": self.listed(db, rows), "next": following}
        finally:
            db.close()

    def overview(self):
        """The numbers at the top of the explorer that status() does not have."""
        when, about, answer = self.overview_cache
        if time.time() - when < 10 and about is self.supply:
            return answer
        about, db = self.supply, self.connect(QUERY_TIME)
        try:
            day = db.execute("SELECT COUNT(*) AS blocks, COALESCE(SUM(payments), 0) AS payments FROM blocks JOIN stats USING (height) WHERE time >= ? AND height > 0", (time.time() - 86400,)).fetchone()
            last = [row["time"] for row in db.execute("SELECT time FROM blocks WHERE height > 0 ORDER BY height DESC LIMIT 101")]
            answer = {"day_blocks": day["blocks"], "day_transactions": day["payments"], "target": TARGET,
                      "seconds": (last[0] - last[-1]) / (len(last) - 1) if len(last) > 1 else None, "measured": max(0, len(last) - 1),
                      "tokens": db.execute("SELECT COUNT(*) FROM tokens WHERE shares_of IS NULL").fetchone()[0],
                      "pools": db.execute("SELECT COUNT(*) FROM coins WHERE kind = 3 AND spent_txid IS NULL").fetchone()[0]}
        finally:
            db.close()
        self.overview_cache = (time.time(), about, answer)
        return answer

    def block(self, key, page):
        db = self.connect(QUERY_TIME)
        try:
            row = db.execute(f"SELECT * FROM blocks WHERE {'height' if HEIGHT.fullmatch(key) else 'hash'} = ?", (key,)).fetchone()
            if not row:
                raise NotFound("block")
            tip = db.execute("SELECT MAX(height) FROM blocks").fetchone()[0]
            txs = db.execute("SELECT txid, height, pos, time FROM txs JOIN blocks USING (height) WHERE height = ? ORDER BY pos LIMIT ? OFFSET ?", (row["height"], PAGE, page * PAGE)).fetchall()
            transactions, mined = self.listed(db, txs), self.mined_by(db, row["height"])
        finally:
            db.close()
        header = self.rpc("getblockheader", row["hash"])
        return {**dict(row), **mined, "confirmations": tip - row["height"] + 1, "difficulty": float(header["difficulty"]), "previous": header.get("previousblockhash"),
                "transactions": [{**t, "coinbase": t["kind"] == "reward"} for t in transactions]}

    def transaction(self, txid):
        db = self.connect(QUERY_TIME)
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
            pools = pool_places(raw)
            for vin in raw["vin"]:
                if "txid" not in vin:
                    inputs.append({"coinbase": True})
                    continue
                if vin["txid"] in pools:
                    coin = db.execute("SELECT value FROM coins WHERE token = ? AND kind = ? AND spent_txid = ?", (pools[vin["txid"]], POOL, txid)).fetchone()
                    inputs.append({"txid": vin["txid"], "n": vin["vout"], "address": None, "value": coin["value"] if coin else None, "token": None, "pool": True})
                    continue
                coin = db.execute("SELECT kind, address, token, units, value FROM coins WHERE txid = ? AND n = ?", (vin["txid"], vin["vout"])).fetchone()
                if not coin and vin["txid"] in self.mempool:
                    out = self.mempool[vin["txid"]]["vout"][vin["vout"]]
                    coin = {**dict(zip(("kind", "address", "token", "units"), describe(out))), "value": units(out["value"])}
                kind = coin["kind"] if coin else OTHER
                inputs.append({"txid": vin["txid"], "n": vin["vout"], "address": coin["address"] if kind in (PLAIN, BALLOT) else None, "ballot": ballot(coin["units"]) if kind == BALLOT else None, "value": coin["value"] if coin else None,
                               "token": {"id": coin["token"], "units": str(coin["units"]), "address": coin["address"]} if kind == TOKEN else None, "order": kind == ORDER})
            outputs, note = [], advice_note(raw)
            for out in raw["vout"]:
                spent = db.execute("SELECT spent_txid FROM coins WHERE txid = ? AND n = ?", (txid, out["n"])).fetchone()
                outputs.append({"n": out["n"], "value": units(out["value"]), "address": out["scriptPubKey"].get("address") or out.get("ballot", {}).get("address"), "ballot": {key: out["ballot"][key] for key in ("vote", "answer")} if "ballot" in out else None,
                                "advice": {"question": note[0], "answer": note[1]} if note and out["n"] == 0 else None,
                                "token": {**out["token"], "until": self.locked_until(db, out["token"]["address"])} if "token" in out else None, "lock": lock_record(out), "launch": out.get("token_launch"), "order": out.get("order"), "pool": out.get("pool"),
                                "data": out["scriptPubKey"]["hex"] if out["scriptPubKey"]["type"] == "nulldata" else None, "spent_by": spent["spent_txid"] if spent else None})
        finally:
            db.close()
        # The airdrop gives a claim (version 55) more than it spends, so there the difference is not a fee.
        known = all(i.get("value") is not None for i in inputs)
        claim = raw["version"] == 55
        return {"txid": txid, "size": raw["size"], "claim": claim, "settlement": raw["version"] == SETTLEMENT, "height": row["height"] if row else None, "block": row["hash"] if row else None, "time": row["time"] if row else None,
                "confirmations": tip - row["height"] + 1 if row else 0, "inputs": inputs, "outputs": outputs,
                "fee": sum(i["value"] for i in inputs) - sum(o["value"] for o in outputs) if known and not claim else None}

    def snapshot(self):
        """Waiting payments and the index, that fit together. Waiting payments go first: one that got into a block after that is
        in the index and is not counted twice. The other way around it would be in neither."""
        unconfirmed, db = self.unconfirmed, self.connect(QUERY_TIME)
        db.execute("BEGIN") # everything that is read from here on is from one moment
        return unconfirmed, db

    @staticmethod
    def pending(unconfirmed, db, address):
        """The outputs of an address in waiting payments, that no other waiting payment spends."""
        # Just after a new block the mempool can still have transactions that are in that block.
        waiting, spending = unconfirmed
        return [out for out in waiting.get(address, []) if (out["txid"], out["n"]) not in spending
                and not db.execute("SELECT 1 FROM txs WHERE txid = ?", (out["txid"],)).fetchone()]

    def address(self, address, page):
        """The balance does not count the few coins that are in an output beside tokens. Orders are gone from it at once: their result is a payment of its own."""
        unconfirmed, db = self.snapshot()
        spending = unconfirmed[1]
        try:
            count, confirmed, received = db.execute("""SELECT COUNT(*), COALESCE(SUM(CASE WHEN spent_txid IS NULL AND kind IN (0, 5) THEN value END), 0), COALESCE(SUM(CASE WHEN kind IN (0, 5) THEN value END), 0)
                FROM coins WHERE address = ?""", (address,)).fetchone()
            changes = """SELECT txid, height, kind, token, units, value FROM coins WHERE address = :a AND kind IN (0, 1, 5)
                UNION ALL SELECT spent_txid, spent_height, kind, token, -units, -value FROM coins WHERE address = :a AND kind IN (0, 1, 5) AND spent_txid IS NOT NULL"""
            rows = db.execute(f"SELECT txid, height, time, change, {self.KINDS} AS kind FROM (SELECT txid, height, SUM(CASE WHEN kind IN (0, 5) THEN value ELSE 0 END) AS change FROM ({changes}) GROUP BY txid, height) JOIN txs USING (txid, height) JOIN blocks USING (height) ORDER BY height DESC, txid LIMIT :l OFFSET :o",
                              {"a": address, "l": PAGE, "o": page * PAGE}).fetchall()
            transactions = {row["txid"]: {**dict(row), "tokens": []} for row in rows}
            if rows:
                moved = db.execute(f"SELECT txid, token, SUM(units) AS units FROM ({changes}) WHERE kind = 1 AND height BETWEEN :first AND :last GROUP BY txid, token HAVING SUM(units) != 0",
                                   {"a": address, "first": rows[-1]["height"], "last": rows[0]["height"]})
                for row in moved:
                    if row["txid"] in transactions:
                        transactions[row["txid"]]["tokens"].append({"token": row["token"], "units": str(row["units"])})
            named = self.name_of(address)
            if named: # money that came back as change did not come in, and did not go out
                came, went = db.execute(f"SELECT COALESCE(SUM(MAX(change, 0)), 0), COALESCE(SUM(MIN(change, 0)), 0) FROM (SELECT SUM(value) AS change FROM ({changes}) WHERE kind IN (0, 5) GROUP BY txid)", {"a": address}).fetchone()
                named = {"name": named, "in": came, "out": -went, "count": db.execute(f"SELECT COUNT(DISTINCT txid) FROM ({changes})", {"a": address}).fetchone()[0], "notes": self.notes([*transactions, *(unconfirmed[1].values() if not page else ())])}
            tokens = db.execute("SELECT token, SUM(units) AS units FROM coins WHERE address = ? AND kind = 1 AND spent_txid IS NULL GROUP BY token", (address,)).fetchall()
            waiting, orders = {}, []
            locks = {}
            for row in db.execute("""SELECT address, until, token, units, txid, n, value FROM (SELECT DISTINCT address, until FROM locks WHERE owner = ?) JOIN coins USING (address)
                    WHERE kind = 1 AND spent_txid IS NULL ORDER BY units DESC LIMIT ?""", (address, PAGE * 10)):
                if (row["txid"], row["n"]) not in spending:
                    lock = locks.setdefault((row["address"], row["token"]), {**{key: row[key] for key in ("address", "until", "token")}, "units": 0, "coins": []})
                    lock["units"] += row["units"]
                    lock["coins"].append({"txid": row["txid"], "n": row["n"], "value": row["value"], "units": str(row["units"])})
            until = self.locked_until(db, address, True)
            ripe = (db.execute("SELECT MAX(height) FROM blocks").fetchone()[0] or 0) + 1 - MATURITY # mined up to this block can be spent in the next one
            young, first = db.execute("SELECT COALESCE(SUM(value), 0), MIN(height) FROM coins WHERE coinbase = 1 AND address = ? AND height > ?", (address, ripe)).fetchone()
            def change(txid, kind, token, amount, value):
                entry = waiting.setdefault(txid, {"txid": txid, "change": 0, "tokens": {}})
                if kind in (PLAIN, BALLOT):
                    entry["change"] += value
                else:
                    entry["tokens"][token] = entry["tokens"].get(token, 0) + amount
            for out in self.pending(unconfirmed, db, address):
                if out["kind"] == ORDER:
                    orders.append({"txid": out["txid"], **out["order"]})
                elif out["kind"] in (PLAIN, TOKEN, BALLOT):
                    change(out["txid"], out["kind"], out["token"], out["units"], out["value"])
            for coin in db.execute("SELECT txid, n, kind, token, units, value FROM coins WHERE address = ? AND kind IN (0, 1, 5) AND spent_txid IS NULL", (address,)) if spending else ():
                if spender := spending.get((coin["txid"], coin["n"])):
                    change(spender, coin["kind"], coin["token"], -(coin["units"] or 0), -coin["value"])
            # What votes, also in payments that wait. Not what is on its way to somewhere else.
            ballots = [(b["units"], b["value"]) for b in db.execute("SELECT txid, n, units, value FROM coins WHERE address = ? AND kind = ? AND spent_txid IS NULL", (address, BALLOT)) if (b["txid"], b["n"]) not in spending]
            advice = [(a["question"], a["answer"], a["value"]) for a in db.execute("SELECT txid, n, question, answer, value FROM coins JOIN advice USING (txid) WHERE address = ? AND n = 0 AND spent_txid IS NULL", (address,)) if (a["txid"], a["n"]) not in spending]
            advice += [(*out["advice"], out["value"]) for out in self.pending(unconfirmed, db, address) if out["advice"]]
            ballots += [(out["units"], out["value"]) for out in self.pending(unconfirmed, db, address) if out["kind"] == BALLOT]
        finally:
            db.close()
        text = lambda tokens: [{"token": token, "units": str(amount)} for token, amount in tokens.items() if amount]
        return {"address": address, "balance": confirmed, "young": young, "young_until": first and first + MATURITY - 1, "received": received, "used": count > 0 or bool(waiting) or bool(orders), "tokens": text({t["token"]: t["units"] for t in tokens}),
                "ballots": [{**ballot(number), "value": value} for number, value in ballots], "advice": [{"question": question, "answer": answer, "value": value} for question, answer, value in advice], "orders": orders, "until": until, "locks": [{**lock, "units": str(lock["units"])} for lock in locks.values()], "pending": [{**entry, "tokens": text(entry["tokens"])} for entry in waiting.values()], "transactions": list(transactions.values()), **({"named": named} if named else {})}

    @staticmethod
    def locked_until(db, address, always=False):
        """Until when nobody can spend from an address, or None. always: also if that moment is over. For the burn address the last moment there is."""
        if address in BURNED:
            return LOCK_TO
        row = db.execute("SELECT until FROM locks WHERE address = ? LIMIT 1", (address,)).fetchone()
        return row["until"] if row and (always or row["until"] > time.time()) else None

    @staticmethod
    def pool_locks(db, token):
        """How many shares in the pool of a token are locked now, and until when. forever: at the burn address."""
        burned = Explorer.burned(db, tagged_hash(b"Vigilum/share", token))
        rows = db.execute("""SELECT until, SUM(units) AS units FROM (SELECT DISTINCT address, until FROM locks WHERE until > ?) JOIN coins USING (address)
            WHERE token = ? AND kind = 1 AND spent_txid IS NULL GROUP BY until ORDER BY SUM(units) DESC LIMIT ?""", (time.time(), tagged_hash(b"Vigilum/share", token), MAX_LOCKS))
        return [*([{"until": LOCK_TO, "units": str(burned), "forever": True}] if burned else []), *({"until": row["until"], "units": str(row["units"])} for row in rows)]

    @staticmethod
    def burned(db, token):
        """The units of a token at the burn address."""
        return db.execute("SELECT COALESCE(SUM(units), 0) FROM coins WHERE token = ? AND address IN (?, ?, ?) AND kind = 1 AND spent_txid IS NULL", (token, *BURNED)).fetchone()[0]

    def name_of(self, address):
        return next((n["name"] for n in self.names if n["address"] == address), None)

    def notes(self, txids):
        """What the owner of the treasury wrote about payments. It is only a text: nothing on the chain proves it."""
        try:
            notes = json.loads(self.notes_file.read_text(encoding="utf-8")) if self.notes_file else {}
            return {txid: {lang: str(notes[txid][lang])[:300] for lang in ("nl", "en")} for txid in txids if txid in notes}
        except (OSError, ValueError, KeyError, TypeError): # none yet, or not right
            return {}

    def pot(self):
        """The fee pot, and the last blocks that put something in it. Every node keeps this number: it is not an address."""
        supply = self.supply
        if not supply:
            raise OSError("the index is not ready")
        cached, answer = self.pot_cache
        if cached != supply["blockhash"]:
            db = self.connect(QUERY_TIME)
            try:
                rows = db.execute("SELECT height, time FROM blocks WHERE txs > 1 AND height <= ? ORDER BY height DESC LIMIT ?", (supply["height"], POT_BLOCKS)).fetchall()
            finally:
                db.close()
            blocks = []
            for row in rows:
                after, before = (units(self.rpc("getsupplyinfo", row["height"] - n)["pot"]) for n in (0, 1))
                blocks.append({**dict(row), "change": after - before, "pot": after})
            answer = {"height": supply["height"], "year": supply["year"], **{key: units(supply[key]) for key in ("pot", "pot_miners", "pot_airdrop", "issued", "circulating")}, "blocks": blocks}
            self.pot_cache = (supply["blockhash"], answer)
        return answer

    @staticmethod
    def vote_numbers(info):
        """An answer of the node about votes, with whole units."""
        result = {"height": info["height"], "phase": info["phase"], **{key: units(info[key]) for key in ("token_fee", "next_token_fee", "lowest", "highest")}}
        if vote := info.get("vote"):
            result["vote"] = {key: units(value) if isinstance(value, Decimal) else value for key, value in vote.items()}
        return result

    def vote(self):
        """What a token costs, the vote about that, and the results of the ones before. The node counts, not this server."""
        votes, supply = self.votes, self.supply
        if not votes or not supply:
            raise OSError("the index is not ready")
        answer = {**self.vote_numbers(votes), "circulating": units(supply["circulating"]), "past": []}
        if "vote" in answer:
            vote, length = answer["vote"], answer["vote"]["next"] - answer["vote"]["start"]
            last = vote["number"] - (vote["count"] > votes["height"]) # the last one that was counted
            key = (last, self.rpc("getblockhash", vote["count"] - (vote["number"] - last) * length) if last >= 0 else None)
            if self.past_votes[0] != key:
                results = [self.vote_numbers(self.rpc("getvoteinfo", vote["count"] - (vote["number"] - n) * length)) for n in range(last, max(-1, last - PAST_VOTES), -1)]
                self.past_votes = key, results
            answer["past"] = self.past_votes[1]
        return answer

    def read_questions(self, network):
        """The questions in the file. One that is wrong is left out."""
        try:
            changed = self.questions_file.stat().st_mtime_ns if self.questions_file else None
        except OSError: # none yet
            changed = None
        if self.questions_read[0] != (changed, network):
            found = {}
            try:
                for q in json.loads(self.questions_file.read_text(encoding="utf-8")) if changed else ():
                    try:
                        question = read_question(network, q)
                        found[question["id"]] = question
                    except (ValueError, KeyError, TypeError, AttributeError) as e:
                        print(f"a question was left out: {type(e).__name__} {e}", flush=True)
            except (OSError, ValueError, TypeError) as e:
                print(f"the file with questions is not right: {e}", flush=True)
            self.questions_read = (changed, network), sorted(found.values(), key=lambda q: -q["start"])[:MAX_QUESTIONS]
        return self.questions_read[1]

    def questions(self, supply=None):
        """The questions for advice, with a count of the coins. The node does not know them: everybody can count them in the blocks.
        A coin counts if it came in a block from start up to voting_ends, and nobody spent it up to and with the block "count"."""
        supply = supply or self.supply
        if not supply:
            raise OSError("the index is not ready")
        network = self.network_name()
        questions, height = self.read_questions(network), supply["height"]
        if self.questions_cache[0] is supply and self.questions_cache[1] is questions:
            return self.questions_cache[2]
        answers, db = [], self.connect(QUERY_TIME)
        try:
            for q in questions:
                until = min(height, q["count"])
                votes = [0] * len(q["answers"])
                if height >= q["start"]:
                    for row in db.execute("""SELECT answer, SUM(value) AS value FROM advice JOIN coins USING (txid) WHERE n = 0 AND question = ? AND advice.height BETWEEN ? AND ?
                            AND (spent_height IS NULL OR spent_height > ?) GROUP BY answer""", (q["id"], q["start"], min(until, q["voting_ends"]), until)):
                        if row["answer"] < len(votes):
                            votes[row["answer"]] = row["value"]
                circulating = units((supply if until == height else self.rpc("getsupplyinfo", until))["circulating"])
                phase = "before" if height + 1 < q["start"] else "voting" if height < q["voting_ends"] else "holding" if height < q["count"] else "counted"
                answers.append({**q, "phase": phase, "votes": votes, "needed": (circulating + 9) // 10})
        finally:
            db.close()
        answer = {"height": height, "network": network, "questions": answers}
        self.questions_cache = (supply, questions, answer)
        return answer

    def network_name(self):
        if not self.chain:
            chain = self.rpc("getblockchaininfo")["chain"]
            self.chain = {"main": "mainnet", "testnet4": "testnet"}.get(chain, chain)
        return self.chain

    def site_launch(self, fee):
        """What a swap site asks for a launch. It goes down and up with the cost of the chain, so it stays the same part of it."""
        votes = self.votes
        return max(LOWEST_SITE_FEE, fee * units(votes["token_fee"]) // units(votes["highest"])) if fee and votes else fee

    def coins(self, address):
        """What a wallet needs to make a payment. Coins with tokens are apart, so that they are never spent as ordinary ones."""
        result = {PLAIN: [], TOKEN: [], BALLOT: []}
        unconfirmed, db = self.snapshot()
        spending = unconfirmed[1]
        try:
            notes = {(row["txid"], 0): (row["question"], row["answer"]) for row in db.execute("SELECT txid, question, answer FROM coins JOIN advice USING (txid) WHERE address = ? AND n = 0", (address,))}
            notes |= {(out["txid"], 0): out["advice"] for out in unconfirmed[0].get(address, []) if out["advice"]}
            for kind, coins in result.items():
                for row in db.execute("SELECT txid, n, token, units, value, height, coinbase FROM coins WHERE address = ? AND kind = ? AND spent_txid IS NULL ORDER BY height LIMIT ?", (address, kind, MAX_COINS)):
                    if (row["txid"], row["n"]) not in spending:
                        coins.append({**dict(row), "coinbase": bool(row["coinbase"])})
            for out in self.pending(unconfirmed, db, address):
                if out["kind"] in result:
                    result[out["kind"]].append({key: out[key] for key in ("txid", "n", "token", "units", "value")} | {"height": None, "coinbase": False})
        finally:
            db.close()
        for coin in result[PLAIN]:
            del coin["token"], coin["units"]
            if note := notes.get((coin["txid"], coin["n"])):
                coin["advice"] = {"question": note[0], "answer": note[1]}
        for coin in result[TOKEN]:
            coin["units"] = str(coin["units"])
        for coin in result[BALLOT]:
            del coin["token"]
            coin.update(ballot(coin.pop("units")))
        return {"coins": result[PLAIN], "tokens": result[TOKEN], "ballots": result[BALLOT]}

    TOKEN_QUERY = """SELECT tokens.*, coins.value AS coins, coins.units AS units, coins.address AS script FROM tokens
        LEFT JOIN coins ON coins.token = COALESCE(shares_of, id) AND coins.kind = 3 AND coins.spent_txid IS NULL"""

    @staticmethod
    def token_facts(row):
        return {**{key: row[key] for key in ("id", "symbol", "name", "decimals", "shares_of", "txid", "height")}, "supply": str(row["supply"]) if row["supply"] else None,
                "pool": pool_state(row["coins"], row["units"], row["script"]) if row["script"] else None}

    def tokens(self, page, text):
        """The tokens with the most coins in their pool first. That says nothing about how good or real they are."""
        db = self.connect(QUERY_TIME)
        try:
            rows = db.execute(f"{self.TOKEN_QUERY} WHERE shares_of IS NULL AND (:q = '' OR symbol = UPPER(:q) OR id = LOWER(:q)) ORDER BY coins.value IS NULL, coins.value DESC, tokens.height DESC, id LIMIT :l OFFSET :o",
                              {"q": text, "l": PAGE, "o": page * PAGE}).fetchall()
            logos = self.bios.logo_names([row["id"] for row in rows])
            return {"tokens": [{**self.token_facts(row), "logo": logos[row["id"]], "holder_count": self.count_holders(db, row["id"]), "volume": self.day_volume(db, row["id"]), "change": self.day_change(db, row), "locks": self.pool_locks(db, row["id"]) if row["script"] else []} for row in rows]}
        finally:
            db.close()

    @staticmethod
    def day_volume(db, token):
        """The coins in the swaps of the last 24 hours."""
        return db.execute("SELECT COALESCE(SUM(coins), 0) FROM volumes JOIN blocks USING (height) WHERE token = ? AND time >= ?", (token, time.time() - 86400)).fetchone()[0]

    @staticmethod
    def day_change(db, row):
        """How many percent more or less a token costs than 24 hours ago, or None if it had no pool then."""
        if not row["units"]:
            return None
        old = db.execute("SELECT value * 1.0 / units AS price FROM coins JOIN blocks USING (height) WHERE token = ? AND kind = 3 AND units > 0 AND time < ? ORDER BY height DESC LIMIT 1",
                         (row["id"], time.time() - 86400)).fetchone()
        return round((row["coins"] / row["units"] / old["price"] - 1) * 100, 2) if old and old["price"] else None

    @staticmethod
    def count_holders(db, token):
        """The burn address is not a holder."""
        return db.execute("SELECT COUNT(DISTINCT address) FROM coins WHERE token = ? AND kind = 1 AND spent_txid IS NULL AND address NOT IN (?, ?, ?)", (token, *BURNED)).fetchone()[0]

    # Everything that touched a token: it was made, sent, put in an order, or paid by a settlement.
    MOVES = "SELECT txid, height FROM coins WHERE token = :t UNION SELECT spent_txid, spent_height FROM coins WHERE token = :t AND spent_txid IS NOT NULL"

    def holders(self, token, page):
        """All addresses with a token, the largest first. What is in the pool has no address, and is not in this list."""
        db = self.connect(QUERY_TIME)
        try:
            if not db.execute("SELECT 1 FROM tokens WHERE id = ?", (token,)).fetchone():
                raise NotFound("token")
            rows = db.execute("SELECT address, SUM(units) AS units FROM coins WHERE token = ? AND kind = 1 AND spent_txid IS NULL GROUP BY address ORDER BY SUM(units) DESC, address LIMIT ? OFFSET ?", (token, PAGE, page * PAGE)).fetchall()
            return {"holders": [{"address": row["address"], "units": str(row["units"]), "until": self.locked_until(db, row["address"])} for row in rows], "count": self.count_holders(db, token) + (self.burned(db, token) > 0)}
        finally:
            db.close()

    def moves(self, token, page):
        """The transactions of a token, the last first. units: what they gave to addresses, with change, or what an order put in."""
        db = self.connect(QUERY_TIME)
        try:
            db.execute("BEGIN")
            if not db.execute("SELECT 1 FROM tokens WHERE id = ?", (token,)).fetchone():
                raise NotFound("token")
            count = db.execute(f"SELECT COUNT(*) FROM ({self.MOVES})", {"t": token}).fetchone()[0]
            rows = db.execute(f"SELECT txid, height, time, {self.KINDS} AS kind FROM ({self.MOVES}) JOIN txs USING (txid, height) JOIN blocks USING (height) ORDER BY height DESC, pos DESC LIMIT :l OFFSET :o",
                              {"t": token, "l": PAGE, "o": page * PAGE}).fetchall()
            result = []
            for row in rows:
                to = db.execute("SELECT address, SUM(units) AS units FROM coins WHERE txid = ? AND token = ? AND kind = 1 GROUP BY address ORDER BY SUM(units) DESC, address", (row["txid"], token)).fetchall()
                units = sum(r["units"] for r in to)
                if row["kind"] == "order":
                    units = db.execute("SELECT COALESCE(SUM(units), 0) FROM coins WHERE token = ? AND kind = 1 AND spent_height = ? AND spent_txid = ?", (token, row["height"], row["txid"])).fetchone()[0] - units
                result.append({**dict(row), "units": str(units), "to": [{"address": r["address"], "units": str(r["units"])} for r in to[:HOLDERS]], "to_count": len(to)})
        finally:
            db.close()
        return {"transactions": result, "count": count}

    def token(self, token):
        unconfirmed, db = self.snapshot()
        try:
            row = db.execute(f"{self.TOKEN_QUERY} WHERE id = ?", (token,)).fetchone()
            if not row:
                raise NotFound("token")
            holders = lambda which: [{"address": h["address"], "units": str(h["units"]), "until": self.locked_until(db, h["address"])} for h in db.execute(
                "SELECT address, SUM(units) AS units FROM coins WHERE token = ? AND kind = 1 AND spent_txid IS NULL GROUP BY address ORDER BY SUM(units) DESC, address LIMIT ?", (which, HOLDERS))]
            result = {**self.token_facts(row), "burned": str(self.burned(db, token)), "burn_address": BURN.get(self.network_name()), "holders": holders(token), "holder_count": self.count_holders(db, token), "volume": self.day_volume(db, token),
                      "time": db.execute("SELECT time FROM blocks WHERE height = ?", (row["height"],)).fetchone()["time"], "locks": self.pool_locks(db, token) if row["script"] and not row["shares_of"] else [],
                      "move_count": db.execute(f"SELECT COUNT(*) FROM ({self.MOVES})", {"t": token}).fetchone()[0]}
            if not row["shares_of"]:
                result["bio"], result["founder"] = self.bios.get(token), self.founder(db, token)
                result["logo"] = self.bios.logo_names([token])[token]
                result["share"] = tagged_hash(b"Vigilum/share", token)
                result["share_holders"] = holders(result["share"])
                orders = [out["order"] for outs in unconfirmed[0].values() for out in outs if out["kind"] == ORDER and out["token"] == token
                          and not db.execute("SELECT 1 FROM txs WHERE txid = ?", (out["txid"],)).fetchone()]
                result["waiting"] = [{key: order[key] for key in ("kind", "amount", "second", "minimum")} for order in orders]
        finally:
            db.close()
        return result

    def prices(self, token, name):
        """What one token costs over time, both in their smallest units. Each candle is a part of the period in which the pool changed."""
        if name not in (*PRICE_RANGES, "all"):
            raise ValueError(name)
        now, db = time.time(), self.connect(QUERY_TIME)
        states = "FROM coins JOIN blocks USING (height) WHERE token = ? AND kind = 3 AND units > 0"
        try:
            first = db.execute(f"SELECT time {states} ORDER BY height LIMIT 1", (token,)).fetchone()
            if not first:
                raise NotFound("pool")
            if name == "all":
                step = next((s for s in PRICE_STEPS if (now - first["time"]) / s < 95), PRICE_STEPS[-1])
                start = first["time"] // step * step
                count = max(1, math.ceil((now - start) / step))
            else:
                step, count = PRICE_RANGES[name]
                start = (math.ceil(now / step) - count) * step
            begin = db.execute("SELECT MIN(height) AS height FROM blocks WHERE time >= ?", (start,)).fetchone()["height"]
            old = db.execute(f"SELECT value * 1.0 / units AS price {states} AND time < ? ORDER BY height DESC LIMIT 1", (token, start)).fetchone()
            at = lambda height: db.execute(f"SELECT value * 1.0 / units AS price {states} AND height = ?", (token, height)).fetchone()["price"]
            before, candles = old["price"] if old else None, []
            # The clock of a miner can be a little ahead: what is in the future belongs to the last candle.
            rows = db.execute(f"""SELECT MIN((time - ?) / ?, ?) AS slot, MIN(value * 1.0 / units) AS low, MAX(value * 1.0 / units) AS high, MIN(height) AS first, MAX(height) AS last,
                SUM(COALESCE((SELECT coins FROM volumes WHERE volumes.token = coins.token AND volumes.height = coins.height), 0)) AS volume
                {states} AND height >= ? AND time >= ? GROUP BY slot ORDER BY slot""", (start, step, count - 1, token, begin, start)) if begin is not None else ()
            last = before
            for row in rows:
                opened, last = at(row["first"]) if last is None else last, at(row["last"])
                candles.append({"time": start + row["slot"] * step, "open": opened, "high": max(opened, row["high"]), "low": min(opened, row["low"]), "close": last, "volume": row["volume"]})
        finally:
            db.close()
        return {"start": start, "step": step, "count": count, "before": before, "candles": candles}

    def search(self, text):
        text = text.strip()
        if HEIGHT.fullmatch(text):
            self.block(text, 0)
            return {"type": "block", "id": text}
        text = text.lower()
        word = re.sub(r"[^a-z0-9]", "", text)
        if word in POT_WORDS:
            return {"type": "pot"}
        if word in VOTE_WORDS:
            return {"type": "vote"}
        for name in self.names:
            if word in name["words"]:
                return {"type": "address", "id": name["address"], "name": name["name"]}
        if ADDRESS.fullmatch(text) and self.rpc("validateaddress", text)["isvalid"]:
            return {"type": "address", "id": text}
        if HASH.fullmatch(text):
            for kind, find in (("block", lambda: self.block(text, 0)), ("tx", lambda: self.transaction(text)), ("token", lambda: self.token(text))):
                try:
                    find()
                    return {"type": kind, "id": text}
                except NotFound:
                    pass
        raise NotFound(text)

    def founder(self, db, token):
        """The address that paid for the launch of a token with its first coin. The id is made from that coin, so this can never change."""
        row = db.execute("SELECT txid, height FROM tokens WHERE id = ? AND shares_of IS NULL", (token,)).fetchone()
        if row:
            return next((c["address"] for c in db.execute("SELECT txid, n, address FROM coins WHERE spent_height = ? AND spent_txid = ?", (row["height"], row["txid"])) if token_id(c["txid"], c["n"]) == token), None)
        for tx in list(self.mempool.values()): # a launch that is not in a block yet
            first = tx["vin"][0]
            if "vout" in first and token_id(first["txid"], first["vout"]) == token and any(describe(out)[0] == TOKEN and describe(out)[2] == token for out in tx["vout"]):
                coin = db.execute("SELECT address FROM coins WHERE txid = ? AND n = ? AND kind = 0", (first["txid"], first["vout"])).fetchone()
                if coin:
                    return coin["address"]
                before = self.mempool.get(first["txid"])
                return describe(before["vout"][first["vout"]])[1] if before else None
        return None

    @staticmethod
    def from_maker(raw, what):
        """The fields of a request from the maker of a token. what: the name of the field that is not always there."""
        try:
            asked = json.loads(raw)
        except RecursionError as e:
            raise ValueError("request") from e
        if not isinstance(asked, dict) or set(asked) != {"token", "time", what, "public_key", "signature"}:
            raise ValueError("request")
        if not all(isinstance(asked[key], str) for key in ("token", what, "public_key", "signature")) or not HASH.fullmatch(asked["token"]) or type(asked["time"]) is not int:
            raise ValueError("request")
        if not 0 < asked["time"] <= time.time() + BIO_LATE:
            raise ValueError("time")
        return asked

    def check_maker(self, asked, signed):
        """Whether who launched the token signed this. The node checks the signature. signed: makes the hash from the address of the maker."""
        token = asked["token"]
        db = self.connect(QUERY_TIME)
        try:
            address = self.founder(db, token)
        finally:
            db.close()
        if not address:
            raise NotFound("token")
        if self.rpc("verifymldsa", address, asked["public_key"], asked["signature"], signed(address)) is not True:
            raise ValueError("signature")

    def write_bio(self, raw):
        """Keep the text about a token."""
        asked = self.from_maker(raw, "text")
        token, when, text = asked["token"], asked["time"], asked["text"]
        if len(text) > BIO_LENGTH or BIO_HIDDEN.search(text) or text != " ".join(text.split()):
            raise ValueError("text")
        self.check_maker(asked, lambda address: bio_hash(token, address, when, text))
        self.bios.put(token, when, text, asked["public_key"], asked["signature"])
        return {"saved": True}

    def write_logo(self, raw):
        """Keep the logo of a token until somebody approves it. An empty one takes it away."""
        asked = self.from_maker(raw, "image")
        token, when = asked["token"], asked["time"]
        image = base64.b64decode(asked["image"], validate=True) # its error is a ValueError
        clean = clean_logo(image) if image else b""
        self.check_maker(asked, lambda address: logo_hash(token, address, when, image))
        self.bios.put_logo(token, when, clean)
        return {"saved": True}

    def symbols(self, tokens):
        db = self.connect(QUERY_TIME)
        try:
            return {token: row for token in tokens for row in db.execute("SELECT symbol, name FROM tokens WHERE id = ?", (token,))}
        finally:
            db.close()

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
            case ["miners"]:
                return self.miners(query.get("address", [None])[0])
            case ["network"]:
                return self.network(query.get("range", ["day"])[0])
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
            case ["names"]:
                return {"names": [{"name": n["name"], "address": n["address"]} for n in self.names]}
            case ["pot"]:
                return self.pot()
            case ["vote"]:
                return self.vote()
            case ["questions"]:
                return self.questions()
            case ["latest"]:
                return self.latest(None, LATEST)
            case ["transactions"]:
                before = query.get("before", [None])[0]
                if before and not re.fullmatch(r"[0-9]{1,9}\.[0-9]{1,9}", before):
                    raise ValueError("before")
                return self.latest(tuple(map(int, before.split("."))) if before else None, PAGE)
            case ["overview"]:
                return self.overview()
            case ["token", token, "holders"] if HASH.fullmatch(token):
                return self.holders(token, page)
            case ["token", token, "transactions"] if HASH.fullmatch(token):
                return self.moves(token, page)
            case ["token", token, "prices"] if HASH.fullmatch(token):
                return self.prices(token, query.get("range", ["day"])[0])
            case ["tokens"]:
                return self.tokens(page, query.get("q", [""])[0][:64])
            case ["token", token] if HASH.fullmatch(token):
                return self.token(token)
            case ["search"]:
                return self.search(query.get("q", [""])[0][:100])
        raise NotFound(path)


class Limiter:
    """How much each visitor asked. Everybody gets RATE per second, and can save up BURST."""
    def __init__(self, rate, burst):
        self.rate, self.burst = rate, burst
        self.lock = threading.Lock()
        self.left = OrderedDict() # the one that asked last is at the end

    def allow(self, visitor):
        with self.lock:
            now = time.monotonic()
            left, when = self.left.pop(visitor, (self.burst, now))
            left = min(self.burst, left + (now - when) * self.rate)
            while self.left and next(iter(self.left.values()))[1] + self.burst / self.rate < now:
                self.left.popitem(last=False) # it has everything back, so there is no reason to remember who it was
            allowed = left >= 1
            self.left[visitor] = (left - allowed, now)
            if len(self.left) > MAX_VISITORS:
                self.left.popitem(last=False)
            return allowed


def visitor_of(address):
    """One home or server has a whole /64 of IPv6 addresses, so that counts as one visitor."""
    try:
        ip = ipaddress.ip_address(address.strip())
    except ValueError:
        return "unknown" # these share one limit
    if ip.version == 6 and ip.ipv4_mapped:
        ip = ip.ipv4_mapped
    return str(ip) if ip.version == 4 else str(ipaddress.ip_network((ip, 64), strict=False))


class Limits:
    """Shared by the sites of this server. proxy: a web server on this computer passes on who the visitor is."""
    def __init__(self, proxy=False):
        self.proxy = proxy
        self.asks, self.pages, self.sends = Limiter(RATE, BURST), Limiter(PAGE_RATE, PAGE_BURST), Limiter(SEND_RATE, SEND_BURST)
        self.work = threading.BoundedSemaphore(MAX_WORK)
        self.downloads = threading.BoundedSemaphore(MAX_DOWNLOADS)


class Server(ThreadingHTTPServer):
    """No more than MAX_CONNECTIONS at the same time: each one is a thread."""
    request_queue_size = 128

    def __init__(self, *args):
        self.places = threading.BoundedSemaphore(MAX_CONNECTIONS)
        super().__init__(*args)

    def process_request(self, request, client_address):
        if not self.places.acquire(blocking=False):
            return self.shutdown_request(request)
        try:
            super().process_request(request, client_address)
        except BaseException:
            self.places.release()
            raise

    def process_request_thread(self, request, client_address):
        try:
            super().process_request_thread(request, client_address)
        finally:
            self.places.release()

    def handle_error(self, request, client_address):
        if not isinstance(sys.exc_info()[1], OSError): # a visitor that went away is not an error
            traceback.print_exc()


def downloads(folder):
    """The files that contrib/vigilum/downloads.sh made: only what is in its list."""
    try:
        lines = (folder / "SHA256SUMS").read_text(encoding="ascii").splitlines() if folder else []
        found = [m for m in map(DOWNLOAD.fullmatch, lines) if m]
        return [{"name": m[2], "size": (folder / m[2]).stat().st_size, "sha256": m[1]} for m in found if (folder / m[2]).is_file()]
    except (OSError, ValueError):
        return []


def signed(folder):
    """Whether the owner put a signature next to the list. It is for visitors to check: this server could say anything."""
    return bool(folder) and all((folder / name).is_file() for name in SIGNATURE)


WALLET_VERSION = re.compile(r"[0-9]{1,4}(\.[0-9]{1,4}){1,3}")
wallet_seen = (None, None) # which file was read, and the version in it


def wallet_version(folder):
    """The version of the extension that people can download here, or None. Only if the list is signed: before that, nobody has to update.
    Wallets that are older show a notice. They take nothing else from this answer."""
    global wallet_seen
    if not signed(folder):
        return None
    file = folder / "vigilum-extension.zip"
    try:
        facts = file.stat()
        about = (str(file), facts.st_mtime_ns, facts.st_size)
        if wallet_seen[0] != about:
            version = None
            with contextlib.suppress(zipfile.BadZipFile, KeyError, ValueError, TypeError, RuntimeError, NotImplementedError, zlib.error):
                with zipfile.ZipFile(file) as archive, archive.open("vigilum-extension/manifest.json") as manifest:
                    text = json.loads(manifest.read(20000))["version"]
                    if WALLET_VERSION.fullmatch(text):
                        version = text
            wallet_seen = (about, version)
        return wallet_seen[1]
    except OSError:
        return None


def make_handler(explorer, pages, site=None, limits=None, folder=None, contact=None):
    limits = limits or Limits()

    class Handler(BaseHTTPRequestHandler):
        protocol_version = "HTTP/1.1"
        timeout = 20
        server_version = "Vigilum"
        sys_version = ""

        def reply(self, code, body, kind, cache="no-store"):
            self.start(code, len(body), kind, cache)
            if self.command != "HEAD":
                self.wfile.write(body)

        def start(self, code, size, kind, cache="no-store", *more):
            self.send_response(code)
            self.send_header("Content-Type", kind)
            self.send_header("Content-Length", str(size))
            for name, value in more:
                self.send_header(name, value)
            self.send_header("Cache-Control", cache)
            self.send_header("X-Content-Type-Options", "nosniff")
            self.send_header("Referrer-Policy", "no-referrer")
            self.send_header("Permissions-Policy", "camera=(), geolocation=(), microphone=(), payment=(), usb=()")
            self.send_header("Cross-Origin-Opener-Policy", "same-origin")
            if self.close_connection:
                self.send_header("Connection", "close")
            if code == 429:
                self.send_header("Retry-After", "1")
            self.send_header("Content-Security-Policy", "default-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'")
            if getattr(self, "path", "").startswith("/api/"):
                self.send_header("Access-Control-Allow-Origin", "*") # public data, for wallets
            self.end_headers()

        def reply_json(self, code, value):
            self.reply(code, json.dumps(value).encode(), "application/json")

        def send_error(self, code, message=None, explain=None):
            """For requests that this server does not understand."""
            self.close_connection, self.request_version = True, "HTTP/1.1" # it can come before the version is known
            self.reply(code, b"Bad request", "text/plain")

        def refuse(self):
            self.close_connection = True
            self.reply_json(400, {"error": "bad request"})

        def visitor(self):
            # Only the last address in this header is from our own web server. Anybody can write the ones before it.
            passed = self.headers.get_all("X-Forwarded-For") if limits.proxy else None
            return visitor_of(passed[-1].split(",")[-1] if passed else self.client_address[0])

        def handle_api(self, work, limiter=limits.asks):
            if not limiter.allow(self.visitor()):
                return self.reply_json(429, {"error": "too many requests"})
            if not limits.work.acquire(timeout=WORK_WAIT):
                return self.reply_json(503, {"error": "the server is busy"})
            try:
                self.answer_api(work)
            finally:
                limits.work.release()

        def download(self, name):
            if name not in {file["name"] for file in downloads(folder)} and not (name in SIGNATURE and signed(folder)):
                return self.reply(404, b"Not found", "text/plain")
            if not limits.downloads.acquire(blocking=False):
                return self.reply(503, b"The server is busy", "text/plain")
            try:
                with open(folder / name, "rb") as file:
                    self.start(200, os.fstat(file.fileno()).st_size, "application/octet-stream", "no-store", ("Content-Disposition", "attachment"))
                    if self.command != "HEAD":
                        shutil.copyfileobj(file, self.wfile)
            finally:
                limits.downloads.release()

        def answer_api(self, work):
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
            # What is left unread would become the next request: of somebody else, if a web server in front shares this connection.
            if "Content-Length" in self.headers or "Transfer-Encoding" in self.headers:
                return self.refuse()
            url = urlsplit(self.path)
            if url.path == "/api/status":
                return self.handle_api(lambda: {**explorer.answer(url.path, {}), "wallet": wallet_version(folder)})
            if url.path.startswith("/api/"):
                return self.handle_api(lambda: explorer.answer(url.path, parse_qs(url.query)))
            if not limits.pages.allow(self.visitor()):
                return self.reply(429, b"Too many requests", "text/plain")
            if url.path == "/site.json" and site:
                return self.reply_json(200, {**site, "launch": explorer.site_launch(site["launch"]), "chain": units(explorer.votes["token_fee"]) if explorer.votes else 1_000_000_000})
            if url.path == "/about.json" and not site:
                return self.reply_json(200, {"downloads": downloads(folder), "signed": signed(folder), "contact": contact, "wallet": wallet_version(folder)})
            if url.path.startswith("/download/") and not site:
                return self.download(url.path[len("/download/"):])
            logo = re.fullmatch("/logo/([0-9a-f]{64})/([0-9a-f]{16})", url.path)
            if logo:
                image = explorer.bios.logo(logo[1])
                if not image or logo_name(image) != logo[2]:
                    return self.reply(404, b"Not found", "text/plain")
                return self.reply(200, image, "image/png", "max-age=300")
            name = pages.get(url.path, url.path[1:])
            file = STATIC / name
            # Only files directly in the folder, by exact name.
            if name not in {f.name for f in STATIC.iterdir()} or file.suffix not in TYPES or file.suffix == ".html" and url.path not in pages:
                return self.reply(404, b"Not found", "text/plain")
            body = explorer.swap_list if name == "swap-sites.json" and explorer.swap_list else file.read_bytes()
            for mark, part in PARTS.items() if file.suffix == ".html" else ():
                if mark in body:
                    body = body.replace(mark, (STATIC / part).read_bytes())
            self.reply(200, body, TYPES[file.suffix], "max-age=300")

        do_HEAD = do_GET

        def do_POST(self):
            size = self.headers.get_all("Content-Length", [])
            most = {"/api/tx": MAX_TX_HEX, "/api/bio": MAX_BIO, "/api/logo": MAX_LOGO}.get(self.path, -1)
            if "Transfer-Encoding" in self.headers or len(size) != 1 or not re.fullmatch("[0-9]{1,7}", size[0]) or int(size[0]) > most:
                return self.refuse()
            if self.path in ("/api/bio", "/api/logo"):
                body, write = self.rfile.read(int(size[0])), explorer.write_bio if self.path == "/api/bio" else explorer.write_logo
                return self.handle_api(lambda: write(body), limits.sends)
            raw = self.rfile.read(int(size[0])).decode("ascii", "replace").strip()
            if not re.fullmatch(r"([0-9a-f]{2})+", raw):
                return self.reply_json(400, {"error": "bad request"})
            self.handle_api(lambda: explorer.send(raw), limits.sends)

        def log_message(self, *args):
            pass # no logs of visitors

    return Handler


REVIEW = """<!doctype html><html lang="nl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Vigilum logo's</title><style>
:root{color-scheme:dark}body{margin:0 auto;max-width:900px;padding:24px;background:#030b1a;color:#e9f6ff;font:17px/1.5 "Segoe UI",system-ui,sans-serif}
article{display:flex;flex-wrap:wrap;gap:20px;align-items:center;background:#07182f;border-radius:12px;padding:18px;margin:0 0 14px}img{width:128px;height:128px;background:#0d2a46}
img.small{width:44px;height:44px;border-radius:50%%}article div{flex:1 1 320px;min-width:0}small{display:block;color:#a9c4dc;overflow-wrap:anywhere}form{display:inline}
button{font:inherit;font-weight:600;min-height:44px;padding:8px 18px;margin:10px 10px 0 0;border-radius:8px;border:1px solid #4fd2ff;background:none;color:inherit;cursor:pointer}button.main{background:#4fd2ff;color:#02101f}
</style></head><body><h1>Logo's van tokens</h1>%s</body></html>"""


def make_review(explorer):
    """A page to approve logos, for whoever runs this site. It only listens on this computer: from elsewhere it needs a tunnel, such as ssh -L."""
    ticket = secrets.token_hex(16) # another website that is open in the same browser does not know it

    class Review(BaseHTTPRequestHandler):
        timeout = 20
        server_version = "Vigilum"
        sys_version = ""

        def reply(self, code, body, kind="text/plain; charset=utf-8", *more):
            self.send_response(code)
            for name, value in (("Content-Type", kind), ("Content-Length", str(len(body))), ("Cache-Control", "no-store"), ("X-Content-Type-Options", "nosniff"), ("Referrer-Policy", "same-origin"),
                                ("Content-Security-Policy", "default-src 'none'; img-src data:; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'"), *more):
                self.send_header(name, value)
            self.end_headers()
            self.wfile.write(body)

        def here(self):
            """The name in the address bar. Any other name is a website that points to this computer."""
            return re.fullmatch(r"(localhost|127\.0\.0\.1)(:[0-9]{1,5})?", self.headers.get("Host", "")) is not None

        def do_GET(self):
            if not self.here() or self.path not in ("/", "/waiting"):
                return self.reply(404, b"Not found")
            rows = explorer.bios.all_logos()
            if self.path == "/waiting":
                return self.reply(200, json.dumps({"waiting": sum(row[1] is not None for row in rows)}).encode(), "application/json")
            names = explorer.symbols([row[0] for row in rows])

            def card(token, image, *buttons):
                symbol, name = names.get(token) or ("?", "nog niet in een blok")
                source = "data:image/png;base64," + base64.b64encode(image).decode()
                forms = "".join(f'<form method="post" action="/decide"><input type="hidden" name="ticket" value="{ticket}"><input type="hidden" name="token" value="{token}"><input type="hidden" name="name" value="{logo_name(image)}">'
                                f'<button name="action" value="{action}"{" class=main" if action == "approve" else ""}>{text}</button></form>' for action, text in buttons)
                return f'<article><img src="{source}" alt=""><img class="small" src="{source}" alt=""><div><strong>{html.escape(symbol)}</strong> {html.escape(name)}<small>{token}</small>{forms}</div></article>'

            waiting = [card(token, new, ("approve", "Goedkeuren"), ("refuse", "Weigeren")) for token, new, _ in rows if new]
            shown = [card(token, old, ("hide", "Weghalen")) for token, _, old in rows if old]
            page = "<h2>Wacht op jou</h2>" + ("".join(waiting) or "<p>Er wacht niets.</p>") + "<p>Lijkt een logo op dat van een bekend merk of token, of is het grof of verboden? Weiger het.</p><h2>Nu zichtbaar</h2>" + ("".join(shown) or "<p>Nog geen.</p>")
            self.reply(200, (REVIEW % page).encode(), "text/html; charset=utf-8")

        def do_POST(self):
            size = self.headers.get("Content-Length", "")
            if not self.here() or self.path != "/decide" or self.headers.get("Origin") != "http://" + self.headers["Host"] or not re.fullmatch("[0-9]{1,3}", size):
                return self.reply(403, b"Not allowed")
            asked = {key: value[0] for key, value in parse_qs(self.rfile.read(int(size)).decode("ascii", "replace")).items()}
            if not secrets.compare_digest(asked.get("ticket", "").encode(), ticket.encode()):
                return self.reply(403, "Deze pagina is verouderd. Ga terug en herlaad ze.".encode())
            if asked.get("action") not in ("approve", "refuse", "hide") or not HASH.fullmatch(asked.get("token", "")):
                return self.reply(400, b"Bad request")
            if not explorer.bios.decide(asked["token"], asked.get("name"), asked["action"]):
                return self.reply(409, "Dit logo is intussen veranderd. Ga terug en herlaad de pagina.".encode())
            self.reply(303, b"", "text/plain", ("Location", "/"))

        def log_message(self, *args):
            pass

    return Review


def swap_site(parser, args):
    """What the pages of a swap site need to know. rate: its fee for a swap, in hundredths of a percent. launch: its fee for a launch, in units, when the chain asks the most: see site_launch(). 0 for none."""
    sites = json.loads((STATIC / "swap-sites.json").read_text(encoding="utf-8"))
    site = next((s for s in sites if args.swap_name in (None, s["name"])), None)
    if not site:
        parser.error(f"{args.swap_name} is not in swap-sites.json")
    if type(site["rate"]) is not int or not 0 <= site["rate"] <= 100:
        parser.error("the fee of a swap site is 0 to 100 hundredths of a percent")
    if type(site["launch"]) is not int or site["launch"] and not 12_000 <= site["launch"] <= 1_000_000_000:
        parser.error("the fee of a swap site for a launch is 0, or 12000 to 1000000000 units")
    paid = site["rate"] or site["launch"]
    if paid and not ADDRESS.fullmatch(args.swap_address or ""):
        parser.error("--swap-address must be the address that gets the fee")
    if args.swap_url and not re.fullmatch(r"https?://[A-Za-z0-9.-]+(:[0-9]{1,5})?/", args.swap_url):
        parser.error("--swap-url must look like https://swap.example.org/")
    return {"name": site["name"], "rate": site["rate"], "launch": site["launch"], "address": args.swap_address if paid else None, "explorer": args.explorer_url.rstrip("/")}


def treasury(site):
    """The name of the address of a swap site, and what people type to find it. It comes from the settings of this server, never from the chain: there
    anybody could take the name."""
    name = f"{site['name']} Treasury"
    return {"name": name, "address": site["address"], "words": {"treasury", re.sub(r"[^a-z0-9]", "", name.lower())}}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--listen", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=8054)
    parser.add_argument("--rpc-host", default="127.0.0.1")
    parser.add_argument("--rpc-port", type=int, required=True)
    parser.add_argument("--cookie", required=True, help="the .cookie file of the node")
    parser.add_argument("--database", required=True, help="where to keep the index")
    parser.add_argument("--swap-port", type=int, help="also start a swap site on this port, that asks a fee")
    parser.add_argument("--swap-address", help="who gets the fee of the swap site. Only an address: never put a key on a server")
    parser.add_argument("--swap-name", help="which swap site of static/swap-sites.json this is; the first by default")
    parser.add_argument("--swap-url", help="where visitors find the swap site, if that is not what static/swap-sites.json says")
    parser.add_argument("--miner-addresses", type=Path, help="a file with the addresses of the miner on this computer, to show what it earned")
    parser.add_argument("--miner-names", type=Path, help="a file with names of other miners: an address and a name on each line")
    parser.add_argument("--treasury-notes", type=Path, help="a file with what payments of the swap site were for: {txid: {nl: text, en: text}}")
    parser.add_argument("--questions", type=Path, help="a file with questions for advice: see doc/vigilum/08-stemmen.md")
    parser.add_argument("--bios", type=Path, help="where to keep what the makers of tokens wrote about them; next to the index by default. Make a backup of this file: it is not on the chain")
    parser.add_argument("--hidden-bios", type=Path, help="a file with the ids of tokens whose text this site does not show, for example after a complaint. This also hides their logos")
    parser.add_argument("--review-port", type=int, help="a page to approve the logos of tokens, that only this computer can open. Without it, no logo is ever shown")
    parser.add_argument("--downloads", type=Path, help="a folder made by contrib/vigilum/downloads.sh, to offer on the page to join")
    parser.add_argument("--contact", help="the e-mail address on the page about privacy")
    parser.add_argument("--explorer-url", default="http://localhost:8054", help="where the swap site finds the explorer")
    parser.add_argument("--interval", type=float, default=3, help="seconds between looking for new blocks")
    parser.add_argument("--behind-proxy", action="store_true", help="a web server on this computer is in front of this one, and gives the address of the visitor in X-Forwarded-For. Without such a server, never use this: then anybody can pretend to be somebody else")
    args = parser.parse_args()
    if args.contact and not re.fullmatch(r"[A-Za-z0-9._-]+@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+", args.contact):
        parser.error("--contact must be an e-mail address")
    limits = Limits(args.behind_proxy)
    site = swap_site(parser, args) if args.swap_port else None
    explorer = Explorer(RPC(args.rpc_host, args.rpc_port, args.cookie), args.database)
    explorer.bios = Bios(args.bios or args.database + "-bios", args.hidden_bios)
    explorer.miners_file, explorer.names_file, explorer.questions_file = args.miner_addresses, args.miner_names, args.questions
    if site and args.swap_url:
        sites = json.loads((STATIC / "swap-sites.json").read_text(encoding="utf-8"))
        explorer.swap_list = json.dumps([{**s, "url": args.swap_url} if s["name"] == site["name"] else s for s in sites]).encode()
    if site and site["address"]:
        explorer.names, explorer.notes_file = [treasury(site)], args.treasury_notes
    threading.Thread(target=explorer.follow, args=(args.interval,), daemon=True).start()
    if site:
        swap = Server((args.listen, args.swap_port), make_handler(explorer, SWAP_PAGES, site, limits))
        threading.Thread(target=swap.serve_forever, daemon=True).start()
        print(f"{site['name']}: http://{args.listen}:{args.swap_port}", flush=True)
    if args.review_port:
        threading.Thread(target=ThreadingHTTPServer(("127.0.0.1", args.review_port), make_review(explorer)).serve_forever, daemon=True).start()
    print(f"http://{args.listen}:{args.port}", flush=True)
    Server((args.listen, args.port), make_handler(explorer, PAGES, limits=limits, folder=args.downloads, contact=args.contact)).serve_forever()


if __name__ == "__main__":
    main()
