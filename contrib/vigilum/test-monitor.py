#!/usr/bin/env python3
# Copyright (c) 2026-present The Vigilum Core developers
# Distributed under the MIT software license, see the accompanying
# file COPYING or http://www.opensource.org/licenses/mit-license.php.
"""Break a website and see what monitor.py tells about it. It needs nothing else: python3 contrib/vigilum/test-monitor.py"""
import json
import socket
import subprocess
import sys
import tempfile
import threading
import time
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
sys.dont_write_bytecode = True
import monitor  # noqa: E402

status, told, accept = {}, [], True


class Handler(BaseHTTPRequestHandler):
    def do_GET(self):
        self.send_response(status.get("code", 200))
        self.end_headers()
        self.wfile.write(status["body"] if "body" in status else json.dumps({"height": 7, "time": time.time() - status.get("age", 5), "peers": status.get("peers", 3)}).encode())

    def do_POST(self):
        text = self.rfile.read(int(self.headers["Content-Length"])).decode()
        if accept:
            told.append(text)
        self.send_response(200 if accept else 500)
        self.end_headers()

    def log_message(self, *args):
        pass


def look(*more, ok=0):
    """One run, and the new messages."""
    told.clear()
    r = subprocess.run([sys.executable, "-I", HERE / "monitor.py", "--state", T / "state", "--notify-file", T / "notify", "--site", base, *more], capture_output=True, text=True, timeout=40)
    assert (r.returncode == 0) == (ok == 0), r
    assert "secret-topic" not in r.stdout + r.stderr, "the address for messages is in the log"
    return list(told)


def expect(name, got, *parts):
    assert len(got) == (1 if parts else 0) and all(p in got[0] for p in parts), (name, got)
    print("ok  ", name)


with tempfile.TemporaryDirectory() as folder:
    T = Path(folder)
    server = HTTPServer(("127.0.0.1", 0), Handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    base = f"http://127.0.0.1:{server.server_port}"
    (T / "notify").write_text(f"{base}/secret-topic\n")

    expect("all is well", look() + look())
    for name, broken, text in (("no new blocks", {"age": 3000}, "50 minuten geen nieuw blok"), ("no connections", {"peers": 0}, "0 verbindingen"),
                               ("an error", {"code": 503}, "antwoordt niet goed (503)"), ("not what it should be", {"body": b"<html>"}, "antwoordt niet goed"), ("a list", {"body": b"[1]"}, "antwoordt niet goed")):
        status = broken
        expect(f"{name}: once is no message", look())
        expect(f"{name}: twice is", look(), "Probleem: ", text)
        expect(f"{name}: and then it is quiet", look())
        status = {}
        expect(f"{name}: works again", look(), "Opgelost na ", text)
        expect(f"{name}: quiet again", look())
    status = {"age": 3000}
    look() + look()
    status = {"code": 503}
    look()
    got = look()
    expect("a site that goes down does not solve the older problem", got, "antwoordt niet goed")
    assert "Opgelost" not in got[0], got
    status = {}
    expect("both work again", look(), "geen nieuw blok", "antwoordt niet goed")
    status = {"age": 3000}
    expect("blocks can be left out", look("--max-age", "0") + look("--max-age", "0"))
    status = {}

    with socket.create_server(("127.0.0.1", 0)) as listener:
        port = f"127.0.0.1:{listener.getsockname()[1]}"
        expect("a node that answers", look("--node", port) + look("--node", port))
    look("--node", port)
    expect("a node that is gone", look("--node", port), f"De node {port} is niet bereikbaar")
    look()
    look("--disk", folder, "--min-free", "101")
    expect("a full disk", look("--disk", folder, "--min-free", "101"), "De schijf is bijna vol")
    look()

    status = {"code": 500}
    look()
    accept = False
    expect("a message that does not arrive", look())
    accept = True
    expect("is sent again", look(), "Probleem: ")
    status = {}
    look()
    (T / "state").write_text("{broken")
    expect("a broken memory is no problem", look())
    expect("a test message", look("--test"), "Testbericht")
    (T / "notify").write_text("http://example.org/secret-topic")
    expect("no messages without HTTPS", look(ok=1))
    (T / "notify").write_text("")
    status = {"code": 500}
    expect("without an address only the log", look() + look())
    expect("a test message needs an address", look("--test", ok=1))

    status = {}
    (T / "notify").write_text(f"{base}/secret-topic")
    (T / "state").unlink()
    status = {"body": b'{"waiting": 0, "height": 7, "time": 9999999999, "peers": 3}'}
    expect("no logos", look("--logos", base) + look("--logos", base))
    status = {"body": b'{"waiting": 2, "height": 7, "time": 9999999999, "peers": 3}'}
    look("--logos", base)
    got = look("--logos", base)
    expect("logos wait", got, "Er wachten 2 logo's op je goedkeuring.")
    assert "Probleem" not in got[0], got
    status = {"body": b'{"waiting": 0, "height": 7, "time": 9999999999, "peers": 3}'}
    expect("and nothing when that is done", look("--logos", base))
    status = {}

    # Time, without waiting for it.
    messages, state = monitor.step({}, {"a": "x"}, 0)
    messages, state = monitor.step(state, {"a": "x"}, 60)
    assert messages == ["Probleem: x"]
    assert not monitor.step(state, {"a": "x"}, 60 + monitor.REMIND - 1)[0]
    assert monitor.step(state, {"a": "x"}, 60 + monitor.REMIND)[0] == ["Nog steeds: x"]
    assert monitor.step(state, {}, 600)[0] == ["Opgelost na 10 minuten: x"]
    assert monitor.step({}, {}, 0) == ([], {})
    print("ok   a reminder after 6 hours")
    server.shutdown()
print("ALL OK")
