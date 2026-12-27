#!/usr/bin/env python3
# Copyright (c) 2026-present The Vigilum Core developers
# Distributed under the MIT software license, see the accompanying
# file COPYING or http://www.opensource.org/licenses/mit-license.php.
"""Look once whether the website and the nodes work, and send a message when something breaks or works again.

A timer starts it every minute: see vigilum-monitor.timer. A problem counts when it is there twice in a row, so that a restart gives no
message. While it lasts, there is a reminder every 6 hours. The message goes with HTTPS to the address in --notify-file, as plain text:
services such as ntfy work that way. That address is a secret: whoever knows it can read or send messages. Without it, messages only
go to the log. A computer that is off cannot warn anybody, so let another one look at the site too, with --site.
It needs only Python's standard library.
"""
import argparse
import json
import os
import shutil
import socket
import ssl
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path
from urllib.parse import urlsplit

TIMEOUT = 10
REMIND = 6 * 3600


def answer_of(url):
    request = urllib.request.Request(url, headers={"User-Agent": "vigilum-monitor"})
    with urllib.request.urlopen(request, timeout=TIMEOUT) as response:
        return json.loads(response.read(1_000_000))


def site(base, max_age, min_peers):
    """Problems of a website and the node behind it, by name."""
    name = urlsplit(base).netloc
    try:
        status = answer_of(f"{base}/api/status")
        height, age, peers = int(status["height"]), time.time() - status["time"], int(status["peers"])
    except (OSError, ValueError, KeyError, TypeError) as e:
        code = f" ({e.code})" if isinstance(e, urllib.error.HTTPError) else ""
        return {f"site {name}": f"De website {name} antwoordt niet goed{code}."}
    found = {}
    if max_age and age > max_age:
        found[f"blocks {name}"] = f"{name}: al {int(age / 60)} minuten geen nieuw blok. Laatste blok: {height}."
    if peers < min_peers:
        found[f"peers {name}"] = f"{name}: de node heeft {peers} verbindingen, minder dan {min_peers}."
    return found


def certificate(base, days):
    """Browsers refuse a site when its certificate is too old. Caddy renews it about 30 days before that."""
    url = urlsplit(base)
    if url.scheme != "https":
        return {}
    try:
        with socket.create_connection((url.hostname, url.port or 443), TIMEOUT) as s, ssl.create_default_context().wrap_socket(s, server_hostname=url.hostname) as tls:
            left = (ssl.cert_time_to_seconds(tls.getpeercert()["notAfter"]) - time.time()) / 86400
    except ssl.SSLCertVerificationError:
        return {f"certificate {url.netloc}": f"Het certificaat van {url.netloc} is niet geldig."}
    except OSError:
        return {} # site() tells it
    return {f"certificate {url.netloc}": f"Het certificaat van {url.netloc} verloopt over {int(left)} dagen."} if left < days else {}


def node(place):
    host, _, port = place.rpartition(":")
    try:
        socket.create_connection((host.strip("[]"), int(port)), TIMEOUT).close()
        return {}
    except OSError:
        return {f"node {place}": f"De node {place} is niet bereikbaar."}


def disk(path, percent):
    usage = shutil.disk_usage(path)
    free = 100 * usage.free / usage.total
    return {f"disk {path}": f"De schijf is bijna vol: nog {free:.0f}% vrij."} if free < percent else {}


def logos(base):
    """Not a problem, but somebody must look at it."""
    try:
        count = int(answer_of(f"{base}/waiting")["waiting"])
    except (OSError, ValueError, KeyError, TypeError):
        return {f"site {base}": "De pagina om logo's goed te keuren antwoordt niet."}
    return {"logos": "Er wacht een logo op je goedkeuring." if count == 1 else f"Er wachten {count} logo's op je goedkeuring."} if count else {}


def send(address, text):
    """Whether the message went out."""
    if not address:
        return True
    try:
        request = urllib.request.Request(address, data=text.encode(), headers={"Content-Type": "text/plain; charset=utf-8", "User-Agent": "vigilum-monitor"})
        with urllib.request.urlopen(request, timeout=TIMEOUT):
            return True
    except (OSError, ValueError) as e:
        print(f"The message could not be sent: {type(e).__name__}", flush=True) # not the address: it is a secret
        return False


def step(state, found, now):
    """What to tell. state: name -> {text, since, told}, where told is when the last message went out, or 0."""
    messages, after = [], {}
    for name, text in found.items():
        old = state.get(name)
        after[name] = {"text": text, "since": old["since"] if old else now, "told": old["told"] if old else 0}
        if old and (not old["told"] or now - old["told"] >= REMIND):
            messages.append(("" if name == "logos" else "Nog steeds: " if old["told"] else "Probleem: ") + text)
            after[name]["told"] = now
    for name, old in state.items():
        if name not in found and old["told"] and name != "logos":
            minutes = max(1, round((now - old["since"]) / 60))
            messages.append(f"Opgelost na {minutes} {'minuut' if minutes == 1 else 'minuten'}: {old['text']}")
    return messages, after


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--site", action="append", default=[], help="a website to look at, such as https://vigilum.network")
    parser.add_argument("--node", action="append", default=[], help="host:port of a node that others must be able to reach")
    parser.add_argument("--disk", action="append", default=[], help="a folder on a disk that must not get full")
    parser.add_argument("--logos", help="the page to approve logos of a website on this computer")
    parser.add_argument("--max-age", type=int, default=900, help="seconds without a new block that are too many, or 0 to not look")
    parser.add_argument("--min-peers", type=int, default=1, help="how many connections the node behind a site must have")
    parser.add_argument("--min-free", type=int, default=10, help="percent of the disk")
    parser.add_argument("--min-days", type=int, default=14, help="days that the certificate must still be valid")
    parser.add_argument("--state", type=Path, required=True, help="a file to remember what is wrong")
    parser.add_argument("--notify-file", type=Path, help="a file with the HTTPS address for messages")
    parser.add_argument("--test", action="store_true", help="only send a test message")
    args = parser.parse_args()

    address = args.notify_file.read_text(encoding="utf-8").strip() if args.notify_file and args.notify_file.exists() else ""
    if address and not address.startswith("https://") and urlsplit(address).hostname != "127.0.0.1":
        sys.exit("the address for messages must start with https://")
    if args.test:
        if not address:
            sys.exit("there is no address for messages")
        sys.exit(0 if send(address, "Testbericht van de bewaking van Vigilum.") else 1)

    found = {}
    for base in args.site:
        found |= site(base.rstrip("/"), args.max_age, args.min_peers) | certificate(base, args.min_days)
    for place in args.node:
        found |= node(place)
    if args.logos:
        found |= logos(args.logos)
    for path in args.disk:
        found |= disk(path, args.min_free)
    try:
        state = json.loads(args.state.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        state = {}
    for name, old in state.items():
        kind, _, place = name.partition(" ")
        if kind in ("blocks", "peers") and f"site {place}" in found:
            found[name] = old["text"] # a site that is down does not tell, so this is not solved
    messages, after = step(state, found, int(time.time()))
    for text in messages:
        print(text, flush=True)
    if messages and not send(address, "Vigilum\n" + "\n".join(messages)):
        return # keep the old state, so that the next time tries again
    new = args.state.with_suffix(".new")
    new.write_text(json.dumps(after), encoding="utf-8")
    os.replace(new, args.state)


if __name__ == "__main__":
    main()
