#!/usr/bin/env python3
# Copyright (c) 2026-present The Vigilum Core developers
# Distributed under the MIT software license, see the accompanying
# file COPYING or http://www.opensource.org/licenses/mit-license.php.
"""Measure how long a block takes to reach all nodes, over an imitated internet.

Every node runs in its own Linux network namespace. The kernel (tc netem) delays every packet between nodes and limits
their upload speed. A second network without delay is only for the commands of this script. The nodes run the real software
with regtest rules.

Run as root on Linux:  measure-spreading.py [--delay 100] [--mbit 20]
"""
import argparse
import hashlib
import math
import pathlib
import random
import re
import shutil
import signal
import statistics
import subprocess
import sys
import tempfile
import time

ROOT = pathlib.Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "test/functional"))
from test_framework.authproxy import AuthServiceProxy  # noqa: E402
from test_framework.messages import COutPoint, CTransaction, CTxIn, CTxInWitness, CTxOut  # noqa: E402

parser = argparse.ArgumentParser()
parser.add_argument("--delay", type=int, default=100, help="milliseconds that a packet is on its way, in one direction")
parser.add_argument("--mbit", type=int, default=20, help="upload speed of every node")
parser.add_argument("--nodes", type=int, default=12)
parser.add_argument("--payments", type=int, default=330, help="payments in a full block")
parser.add_argument("--slow-payments", action="store_true", help="also measure payments, which nodes do not pass on at once")
parser.add_argument("--randomx", action="store_true", help="measure empty blocks with real proof of work; needs 300 MB for every node")
parser.add_argument("--net", type=int, default=77, help="use another number to run this more than once at the same time")
args = parser.parse_args()
N, P, SPACING = args.nodes, f"vs{args.net}n", 20
random.seed(1)
data = pathlib.Path(tempfile.mkdtemp(prefix="spreading-"))


def sh(command, check=True):
    return subprocess.run(command, shell=True, check=check, capture_output=True, text=True).stdout.strip()


def start_nodes():
    sh(f"ip link add {P}a type bridge && ip link set {P}a up && ip link add {P}b type bridge && ip link set {P}b up && ip addr add 10.{args.net}.1.254/24 dev {P}b")
    for i in range(N):
        sh(f"ip netns add {P}{i} && ip -n {P}{i} link set lo up")
        for bridge, net in (("a", 0), ("b", 1)):
            sh(f"""ip link add {P}{bridge}{i} type veth peer name net{net} netns {P}{i} && ip link set {P}{bridge}{i} master {P}{bridge} up &&
                ip -n {P}{i} addr add 10.{args.net}.{net}.{i + 1}/24 dev net{net} && ip -n {P}{i} link set net{net} up""")
        sh(f"tc -n {P}{i} qdisc add dev net0 root netem limit 50000 delay {args.delay}ms rate {args.mbit}mbit")
        (data / str(i)).mkdir()
    # Every node makes two connections, as in a small network. So most have four, and a block needs a few steps.
    for i in range(N):
        neighbours = {(i + 1) % N, random.choice([x for x in range(N) if x not in (i, (i + 1) % N)])}
        connect = " ".join(f"-addnode=10.{args.net}.0.{p + 1}:18444" for p in neighbours)
        sh(f"ip netns exec {P}{i} {ROOT}/build/bin/vigilumd -regtest -testmldsa {"-testrandomx" if args.randomx else ""} -daemonwait -datadir={data}/{i} "
           f"-bind=10.{args.net}.0.{i + 1}:18444 -rpcbind=10.{args.net}.1.{i + 1}:18443 -rpcallowip=10.{args.net}.1.0/24 -rpcuser=u -rpcpassword=p "
           f"-listenonion=0 -dnsseed=0 -discover=0 -logtimemicros -debug=mempool -par=1 -dbcache=20 -rpcservertimeout=600 -disablewallet {"" if args.slow_payments else f"-whitelist=noban,in,out@10.{args.net}.0.0/24"} {connect}")
    return [AuthServiceProxy(f"http://u:p@10.{args.net}.1.{i + 1}:18443", timeout=60) for i in range(N)]


def clean():
    for i in range(N):
        sh(f"ip netns pids {P}{i} | xargs -r kill", check=False)
    time.sleep(3)
    for i in range(N):
        sh(f"ip netns del {P}{i}", check=False)
    sh(f"ip link del {P}a; ip link del {P}b", check=False)
    shutil.rmtree(data, ignore_errors=True)


def wait_until(check, what):
    end = time.time() + 90
    while not check():
        if time.time() > end:
            raise SystemExit(f"Waited too long for {what}")
        time.sleep(0.2)


def arrival(node, block):
    """The time at which a node made this block its best block."""
    log = (data / str(node) / "regtest/debug.log").read_text()
    found = re.search(rf"^\S+T(\d+):(\d+):([\d.]+)Z .*UpdateTip: new best={block} ", log, re.M)
    return int(found[1]) * 3600 + int(found[2]) * 60 + float(found[3])


def measure(name, rounds, make_block):
    slowest, average = [], []
    for _ in range(rounds):
        miner, block = make_block()
        wait_until(lambda: all(n.getbestblockhash() == block for n in nodes), "a block")
        start = arrival(miner, block)
        delays = [arrival(i, block) - start for i in range(N) if i != miner]
        slowest.append(max(delays))
        average.append(statistics.mean(delays))
    size = nodes[0].getblock(block)["size"]
    mean = statistics.mean(average)
    # Work is done twice if somebody else finds a block while this one is still on its way.
    print(f"  {name:<34}{size / 1000:6.0f} kB   average {mean:5.2f} s   last node {statistics.mean(slowest):5.2f} s   "
          f"double work {100 * (1 - math.exp(-mean / SPACING)):4.1f}%", flush=True)


# Payments with a script that throws 3,740 bytes away are as large as real payments with a signature, but quick to make.
SCRIPT = bytes.fromhex("757551")
LOCK = bytes([0, 32]) + hashlib.sha256(SCRIPT).digest()


def payment(coin, value):
    tx = CTransaction()
    tx.version = 2
    tx.vin = [CTxIn(coin)]
    tx.vout = [CTxOut(value - 100_000, LOCK), CTxOut(50_000, LOCK)]
    tx.wit.vtxinwit = [CTxInWitness()]
    tx.wit.vtxinwit[0].scriptWitness.stack = [random.randbytes(1870), random.randbytes(1870), SCRIPT]
    return tx.serialize().hex()


signal.signal(signal.SIGTERM, lambda *_: sys.exit(1))  # so that finally runs
try:
    nodes = start_nodes()
    target = f"raw({LOCK.hex()})"
    first = nodes[0].getblock(nodes[0].generatetodescriptor(110, target)[0], 2)["tx"][0]
    wait_until(lambda: all(n.getblockcount() == 110 for n in nodes), "the first blocks")

    print(f"{N} nodes, {args.delay} ms delay in each direction, {args.mbit} Mbit/s upload", flush=True)

    def empty_block():
        miner = random.randrange(N)
        return miner, nodes[miner].generatetodescriptor(1, target)[0]

    for _ in range(6):  # in which the nodes learn which neighbours are fast
        block = empty_block()[1]
        wait_until(lambda: all(n.getbestblockhash() == block for n in nodes), "a block")
    measure("empty block", 10, empty_block)
    if args.randomx:
        raise SystemExit  # with these rules mined coins cannot be spent before block 721, so there are no payments

    # Coins that are in a block already, so that the payments do not depend on each other.
    count = args.payments * 5
    split = CTransaction()
    split.version = 2
    split.vin = [CTxIn(COutPoint(int(first["txid"], 16), 0))]
    value = 1_000_000
    split.vout = [CTxOut(value, LOCK)] * count
    split.wit.vtxinwit = [CTxInWitness()]
    split.wit.vtxinwit[0].scriptWitness.stack = [b"", b"", SCRIPT]
    nodes[0].generateblock(target, [split.serialize().hex()])
    coins = [COutPoint(split.txid_int, n) for n in range(count)]

    def full_block():
        mine, coins[:] = coins[:args.payments], coins[args.payments:]
        for coin in mine:
            nodes[0].sendrawtransaction(payment(coin, value))
        wait_until(lambda: all(n.getmempoolinfo()["size"] == args.payments for n in nodes), "the payments")
        time.sleep(1)
        return empty_block()

    def unknown_block():
        mine, coins[:] = coins[:args.payments], coins[args.payments:]
        return 0, nodes[0].generateblock(target, [payment(coin, value) for coin in mine])["hash"]

    if args.slow_payments:
        delays, sent, seen = [], {}, [set() for _ in range(N)]
        for coin in coins[-20:]:
            sent[nodes[0].sendrawtransaction(payment(coin, value))] = time.time()
            time.sleep(0.2)
        while sum(len(s) for s in seen[1:]) < len(sent) * (N - 1):
            for i in range(1, N):
                # The time comes from the node itself, so this loop does not have to be fast.
                for txid, entry in nodes[i].getrawmempool(True).items():
                    seen[i].add(txid)
            time.sleep(0.5)
        for i in range(1, N):
            log = (data / str(i) / "regtest/debug.log").read_text()
            for txid, start in sent.items():
                h, m, s = re.search(rf"T(\d+):(\d+):([\d.]+)Z .*accepted {txid}", log).groups()
                delays.append((int(h) * 3600 + int(m) * 60 + float(s) - start) % 86400)
        print(f"  payment{'':27}{3.9:6} kB   average {statistics.mean(delays):5.2f} s   slowest {max(delays):5.2f} s", flush=True)
        raise SystemExit
    measure("full block", 3, full_block)
    measure("full block that nobody has seen", 2, unknown_block)
finally:
    clean()
