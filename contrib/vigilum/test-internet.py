#!/usr/bin/env python3
# Copyright (c) 2026-present The Vigilum Core developers
# Distributed under the MIT software license, see the accompanying
# file COPYING or http://www.opensource.org/licenses/mit-license.php.
"""A small internet on one computer: two starting points with a public address, and homes behind a router (NAT), with
delay and lost packets on every line. Checks that a new node finds the others with only the name of the seed, that blocks
and payments of homes spread, and that the network goes on without one of the starting points.

    sudo contrib/vigilum/test-internet.py <empty folder>

Nothing reaches the real internet. It needs a build of this source and iproute2, iptables and tc.
"""
import json
import os
import re
import signal
import socket
import struct
import subprocess
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
BIN = ROOT / "build" / "bin"
DELAY, JITTER, LOSS = 40, 10, 1 # ms and percent, for each line and direction
NAME = "seed.vigilum.network"
SEED, HELPER, DNS = "60.1.1.10", "61.2.2.7", "62.3.3.53" # ordinary addresses: the node does not use ones for tests
MINER = "raw(0020" + "11" * 32 + ")"
bad = []


def sh(command, check=True, **kwargs):
    return subprocess.run(command, shell=True, check=check, capture_output=True, text=True, **kwargs).stdout


def ok(name, good, info=""):
    print("ok  " if good else "BAD ", name, info, flush=True)
    if not good:
        bad.append(name)


def until(check, seconds):
    start = time.time()
    while time.time() - start < seconds:
        if check():
            return round(time.time() - start, 1)
        time.sleep(0.3)
    return None


def answer_names():
    """A name server that knows only the two starting points: with x9., that asks for a full node, and without."""
    s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    s.bind(("0.0.0.0", 53))
    while True:
        data, who = s.recvfrom(999)
        labels, i = [], 12
        while data[i]:
            labels.append(data[i + 1:i + 1 + data[i]].decode())
            i += 1 + data[i]
        kind, name = struct.unpack(">H", data[i + 1:i + 3])[0], ".".join(labels).lower()
        known = name in KNOWN
        found = known and kind == 1
        head = data[:2] + struct.pack(">HHHHH", 0x8180 if known else 0x8183, 1, 2 * found, 0, 0)
        s.sendto(head + data[12:i + 5] + (b"".join(b"\xc0\x0c" + struct.pack(">HHIH", 1, 1, 60, 4) + socket.inet_aton(a) for a in (SEED, HELPER)) if found else b""), who)


KNOWN = {f"x9.{NAME}", NAME}


class Node:
    def __init__(self, folder, name, *options):
        self.name, self.dir, self.options = name, folder / name, options
        self.dir.mkdir()

    def start(self):
        subprocess.run(["ip", "netns", "exec", self.name, BIN / "vigilumd", "-testnet4", f"-datadir={self.dir}", "-daemonwait", "-disablewallet", *self.options], check=True, stdout=subprocess.DEVNULL)

    def cli(self, *args):
        r = subprocess.run(["ip", "netns", "exec", self.name, BIN / "vigilum-cli", "-testnet4", f"-datadir={self.dir}", "-rpcclienttimeout=60", *map(str, args)], capture_output=True, text=True)
        try:
            return json.loads(r.stdout)
        except ValueError:
            return r.stdout.strip()

    def tip(self):
        return self.cli("getbestblockhash")

    def mine(self, blocks):
        descriptor = f"{MINER}#{self.cli('getdescriptorinfo', MINER)['checksum']}"
        self.cli("generatetodescriptor", blocks, descriptor, 1000000)

    def peers(self):
        return self.cli("getpeerinfo") or []


def network(names):
    """names: name -> public address. Homes have a router with that address, and all the same address inside."""
    sh("ip netns add net; ip -n net link set lo up; ip netns exec net sysctl -qw net.ipv4.ip_forward=1")
    for i, (name, address) in enumerate(names.items()):
        home = name.startswith("home")
        outside = f"{name}r" if home else name
        conf = Path("/etc/netns") / name
        conf.mkdir(parents=True)
        (conf / "resolv.conf").write_text(f"nameserver {DNS}\noptions timeout:2 attempts:3\n")
        (conf / "nsswitch.conf").write_text("hosts: files dns\n")
        for space in {name, outside}:
            sh(f"ip netns add {space}; ip -n {space} link set lo up")
        sh(f"""ip link add w{i} netns net type veth peer name wan netns {outside}
            ip -n net addr add 100.64.{i}.1 peer {address} dev w{i}; ip -n net link set w{i} up
            ip -n {outside} addr add {address} peer 100.64.{i}.1 dev wan; ip -n {outside} link set wan up; ip -n {outside} route add default via 100.64.{i}.1
            ip netns exec net tc qdisc add dev w{i} root netem delay {DELAY}ms {JITTER}ms loss {LOSS}%
            ip netns exec {outside} tc qdisc add dev wan root netem delay {DELAY}ms {JITTER}ms loss {LOSS}%""")
        if home:
            sh(f"""ip link add lan netns {outside} type veth peer name lan netns {name}
                ip -n {outside} addr add 192.168.1.1/24 dev lan; ip -n {outside} link set lan up; ip -n {name} addr add 192.168.1.20/24 dev lan; ip -n {name} link set lan up
                ip -n {name} route add default via 192.168.1.1; ip netns exec {outside} sysctl -qw net.ipv4.ip_forward=1
                ip netns exec {outside} iptables -t nat -A POSTROUTING -o wan -j MASQUERADE
                ip netns exec {outside} iptables -A FORWARD -i wan -m state --state NEW -j DROP""")


def main():
    folder = Path(sys.argv[1]).resolve()
    folder.mkdir()
    names = {"seed": SEED, "helper": HELPER, "dns": DNS, "home1": "63.4.4.1", "home2": "64.5.5.1", "home3": "65.6.6.1"}
    names_process = None
    nodes = {}
    script = None
    try:
        network(names)
        ping = sh(f"ip netns exec home1 ping -c 5 -i 0.2 {SEED}", check=False)
        ok("the lines are slow", (m := re.search(r"= [\d.]+/([\d.]+)/", ping)) and 100 < float(m[1]) < 250, f"{m and m[1]} ms to the seed and back")
        names_process = subprocess.Popen(["ip", "netns", "exec", "dns", sys.executable, __file__, "names"])
        nodes = {"seed": Node(folder, "seed", f"-externalip={SEED}", "-dnsseed=0", "-natpmp=0"), "helper": Node(folder, "helper", f"-externalip={HELPER}", "-natpmp=0"),
                 "home1": Node(folder, "home1", "-natpmp=0"), "home2": Node(folder, "home2", "-listen=0", "-natpmp=0")}
        seed, helper, one, two = nodes.values()
        seed.start()
        seed.mine(40)

        # The first one that joins: nobody else is there yet, and one of the two starting points is down.
        one.start()
        t = until(lambda: one.tip() == seed.tip(), 90)
        ok("the first home finds the network with only the name, and gets all blocks", t is not None, f"{t} s")
        ok("the home has a lasting connection with the seed", any(p["addr"].startswith(SEED) and p["connection_type"] == "outbound-full-relay" for p in one.peers()), [p["connection_type"] for p in one.peers()])
        one.mine(1)
        t = until(lambda: seed.tip() == one.tip(), 30)
        ok("a block of a home behind a router reaches the seed", t is not None, f"{t} s")
        ok("nobody can connect to the home from outside", subprocess.run(["ip", "netns", "exec", "helper", "timeout", "4", "bash", "-c", "</dev/tcp/63.4.4.1/15454"], capture_output=True).returncode != 0)

        # The other starting point, and another home. There must be more than one: a node tells others about itself only now and
        # then, and gives the same list of addresses for a day. So in a small network a home can know only what the name gives.
        helper.start()
        t = until(lambda: helper.tip() == seed.tip(), 90)
        ok("the second starting point joins", t is not None, f"{t} s")
        two.start()
        t = until(lambda: two.tip() == seed.tip(), 90)
        ok("a second home joins", t is not None, f"{t} s")
        knows = lambda n: any(p["addr"].startswith(HELPER) for p in n.peers())
        t = until(lambda: knows(one) and knows(two), 200)
        ok("the homes connect to the second starting point too", t is not None, f"{t} s")

        times = []
        for n in (one, two, helper, one, two):
            n.mine(1)
            times.append(until(lambda: len({x.tip() for x in nodes.values()}) == 1, 30))
        ok("blocks spread over the whole network", None not in times, f"{times} s")

        # Somebody that uses the script, with the miner.
        package = folder / "package"
        package.mkdir()
        sh(f"cp {ROOT}/contrib/vigilum/second-computer.sh {package}/join.sh; cd {package}; tar -czf programma.tar.gz -C {BIN} vigilumd vigilum-cli vigilum-miner; sha256sum programma.tar.gz > programma.sha256")
        address = helper.cli("getdescriptorinfo", MINER) and helper.cli("decodescript", "0020" + "11" * 32)["address"]
        out = open(folder / "script.log", "w")
        script = subprocess.Popen(["ip", "netns", "exec", "home3", "env", "VIGILUM_PUBLIC=1", f"VIGILUM_SECOND_DIR={folder}/home3", "VIGILUM_LIGHT=1", "VIGILUM_THREADS=1", "bash", package / "join.sh"], stdin=subprocess.PIPE, stdout=out, stderr=out, text=True, start_new_session=True)
        script.stdin.write(address + "\n")
        script.stdin.flush()
        before = seed.cli("getblockcount")
        t = until(lambda: seed.cli("getblockcount") > before, 150)
        log = (folder / "script.log").read_text()
        ok("the script joins, waits for all blocks and only then mines", t is not None and re.search(rf"Connected\. Block {before}\.", log), f"{t} s")
        script.terminate()
        ok("the script stops the miner and the node", script.wait(60) == 0 and "Vigilum stopt" in (folder / "script.log").read_text())
        until(lambda: len({x.tip() for x in nodes.values()}) == 1, 30)

        # The seed is only needed to find others.
        seed.cli("stop")
        t = until(lambda: not any(p["addr"].startswith(SEED) for n in (one, two, helper) for p in n.peers()), 60)
        one.mine(1)
        t = until(lambda: two.tip() == one.tip() == helper.tip(), 30)
        ok("without the seed a block of one home reaches the other", t is not None, f"{t} s")
        two.cli("stop")
        time.sleep(4)
        one.mine(2)
        two.start()
        t = until(lambda: two.tip() == one.tip(), 120)
        ok("a home that comes back finds the network without the seed", t is not None, f"{t} s")
        seed.start()
        t = until(lambda: seed.tip() == one.tip(), 200)
        ok("the seed comes back and catches up", t is not None, f"{t} s")
    finally:
        if script and script.poll() is None:
            os.killpg(script.pid, signal.SIGTERM)
            script.wait(60)
        for n in nodes.values():
            n.cli("stop")
        time.sleep(3)
        if names_process:
            names_process.terminate()
        for name in ("net", *names, *(f"{n}r" for n in names if n.startswith("home"))):
            sh(f"ip netns del {name}", check=False)
            sh(f"rm -rf /etc/netns/{name}", check=False)
    print("ALL OK" if not bad else f"FAILED: {bad}")
    return bool(bad)


if __name__ == "__main__":
    if sys.argv[1:] == ["names"]:
        answer_names()
    sys.exit(main())
