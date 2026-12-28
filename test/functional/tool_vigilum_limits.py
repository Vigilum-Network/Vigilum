#!/usr/bin/env python3
# Copyright (c) 2026-present The Vigilum Core developers
# Distributed under the MIT software license, see the accompanying
# file COPYING or http://www.opensource.org/licenses/mit-license.php.
"""Attack the website: hidden requests, too many requests, visitors that pretend to be others, and slow ones."""
import hashlib
import importlib.util
import json
import os
import re
import socket
import sqlite3
import subprocess
import sys
import time
import zipfile
from concurrent.futures import ThreadPoolExecutor

from test_framework.test_framework import BitcoinTestFramework
from test_framework.util import assert_equal, p2p_port, rpc_port

HIDDEN = b"GET /api/names HTTP/1.1\r\nHost: x\r\n\r\n"


class LimitsTest(BitcoinTestFramework):
    def set_test_params(self):
        self.setup_clean_chain = True
        self.num_nodes = 1
        self.wallet_names = []
        self.extra_args = [["-testmldsa"]]

    def start_server(self, port, *more):
        log = os.path.join(self.options.tmpdir, f"server{port}.log")
        server = subprocess.Popen([sys.executable, "-I", os.path.join(self.contrib, "web", "server.py"), "--port", str(port), "--rpc-port", str(rpc_port(0)), "--interval", "0.2",
                                   "--cookie", str(self.nodes[0].chain_path / ".cookie"), "--database", os.path.join(self.options.tmpdir, f"{port}.sqlite"), *more], stdout=subprocess.DEVNULL, stderr=open(log, "w"))
        self.servers.append(server)
        self.wait_until(lambda: self.up(port))
        assert_equal(server.poll(), None)
        return server, log

    def up(self, port):
        try:
            return self.codes(b"GET /api/blocks HTTP/1.1\r\nConnection: close\r\n\r\n", port) == [200]
        except OSError:
            return False

    def raw(self, data, port=None, wait=10):
        """Everything that the server says on one connection."""
        with socket.create_connection(("127.0.0.1", port or self.port), timeout=wait) as s:
            s.sendall(data)
            answer = b""
            try:
                while part := s.recv(65536):
                    answer += part
            except TimeoutError:
                answer += b" (open)"
            except ConnectionResetError:
                pass
            return answer

    def codes(self, data, port=None, wait=10):
        return [int(c) for c in re.findall(rb"HTTP/1\.1 (\d{3}) ", self.raw(data, port, wait))]

    def ask(self, path="/api/names", port=None, extra=""):
        return self.codes(f"GET {path} HTTP/1.1\r\nHost: x\r\n{extra}Connection: close\r\n\r\n".encode(), port)[0]

    def burst(self, n, port, extra=lambda i: "", path="/api/names"):
        with ThreadPoolExecutor(16) as pool:
            codes = list(pool.map(lambda i: self.ask(path, port, extra(i)), range(n)))
        return {code: codes.count(code) for code in set(codes)}

    def run_test(self):
        self.servers = []
        try:
            self.attack()
            self.downloads()
        finally:
            for server in self.servers:
                server.kill()
                server.wait()

    def downloads(self):
        self.log.info("Downloads: only what is in the list, and the page tells what there is")
        folder = os.path.join(self.options.tmpdir, "downloads")
        os.mkdir(folder)
        files = {"vigilum-extension.zip": os.urandom(3_000_000), "small.txt": b"x", "not-in-list.txt": b"secret", ".hidden": b"secret"}
        for name, data in files.items():
            with open(os.path.join(folder, name), "wb") as f:
                f.write(data)
        os.symlink("/etc/passwd", os.path.join(self.options.tmpdir, "outside"))
        port = p2p_port(8)
        lines = [f"{hashlib.sha256(files[n]).hexdigest()}  {n}" for n in ("vigilum-extension.zip", "small.txt", ".hidden")]
        lines += [f"{'0' * 64}  gone.zip", f"{'0' * 64}  ../outside", f"{'0' * 64}  /etc/passwd", "nonsense"]
        with open(os.path.join(folder, "SHA256SUMS"), "w") as f:
            f.write("\n".join(lines) + "\n")
        self.start_server(port, "--downloads", folder, "--contact", "leak@example.org")

        def get(path, method="GET"):
            head, _, body = self.raw(f"{method} {path} HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n".encode(), port).partition(b"\r\n\r\n")
            return head, body
        about = json.loads(get("/about.json")[1])
        assert_equal(about, {"wallet": None, "contact": "leak@example.org", "signed": False, "downloads": [{"name": n, "size": len(files[n]), "sha256": hashlib.sha256(files[n]).hexdigest()} for n in ("vigilum-extension.zip", "small.txt")]})
        head, body = get("/download/vigilum-extension.zip")
        assert body == files["vigilum-extension.zip"]
        assert b"Content-Disposition: attachment" in head and b"nosniff" in head
        head, body = get("/download/vigilum-extension.zip", "HEAD")
        assert b"Content-Length: 3000000" in head and not body
        for name in ("not-in-list.txt", ".hidden", "gone.zip", "../outside", "%2e%2e/outside", "/etc/passwd", "SHA256SUMS", "SHA256SUMS.sig", "", "..", "vigilum-extension.zip/"):
            assert_equal(self.ask(f"/download/{name}", port), 404)

        self.log.info("The signature is there only when all its files are")
        for name in ("SHA256SUMS.sig", "vigilum-signers"):
            assert_equal(json.loads(get("/about.json")[1])["signed"], False)
            assert_equal(self.ask("/download/SHA256SUMS", port), 404)
            with open(os.path.join(folder, name), "wb") as f:
                f.write(name.encode())
        assert_equal(json.loads(get("/about.json")[1])["signed"], True)
        assert_equal(get("/download/SHA256SUMS")[1].decode(), "\n".join(lines) + "\n")
        for name in ("SHA256SUMS.sig", "vigilum-signers"):
            assert_equal(get(f"/download/{name}")[1], name.encode())
        assert_equal(self.ask("/download/not-in-list.txt", port), 404)

        self.log.info("The version of the wallet: only from a good file in a signed list, and never something else")
        extension = os.path.join(folder, "vigilum-extension.zip")

        def offered(manifest, name="vigilum-extension/manifest.json"):
            if manifest is not None:
                with zipfile.ZipFile(extension, "w") as archive:
                    archive.writestr(name, manifest)
            return json.loads(get("/about.json")[1])["wallet"]
        assert_equal(offered(None), None) # not a zip file
        assert_equal(offered('{"version": "0.11.3"}'), "0.11.3")
        os.rename(os.path.join(folder, "SHA256SUMS.sig"), os.path.join(folder, "away"))
        assert_equal(offered(None), None)
        os.rename(os.path.join(folder, "away"), os.path.join(folder, "SHA256SUMS.sig"))
        assert_equal(offered('{"version": "0.11.10"}'), "0.11.10")
        for bad in ('{"version": "<b>1.0</b>"}', '{"version": 5}', "{}", "[]", "x", '{"version": "1.0\\n"}'):
            assert_equal(offered(bad), None)
        assert_equal(offered('{"version": "1.0"}', "manifest.json"), None)
        with open(extension, "wb") as f:
            f.write(files["vigilum-extension.zip"])

        self.log.info("Slow downloads take only their own places")
        slow = []
        for _ in range(40):
            s = socket.create_connection(("127.0.0.1", port), timeout=10)
            s.setsockopt(socket.SOL_SOCKET, socket.SO_RCVBUF, 4096)
            s.sendall(b"GET /download/vigilum-extension.zip HTTP/1.1\r\nHost: x\r\n\r\n")
            slow.append(s)
        self.wait_until(lambda: self.ask("/download/small.txt", port) == 503)
        assert_equal(self.ask("/api/names", port), 200)
        assert_equal(self.ask("/join", port), 200)
        for s in slow:
            s.close()
        self.wait_until(lambda: self.ask("/download/small.txt", port) == 200)

        self.log.info("Without a folder there are no downloads, and that is no error")
        self.start_server(p2p_port(9))
        assert b'{"downloads": [], "signed": false, "contact": null, "wallet": null}' in self.raw(b"GET /about.json HTTP/1.1\r\nConnection: close\r\n\r\n", p2p_port(9))
        assert_equal(self.ask("/download/small.txt", p2p_port(9)), 404)

        self.log.info("Visitors are forgotten as soon as there is no reason to remember them")
        spec = importlib.util.spec_from_file_location("server", os.path.join(self.contrib, "web", "server.py"))
        module = importlib.util.module_from_spec(spec)
        sys.dont_write_bytecode = True
        spec.loader.exec_module(module)
        limiter = module.Limiter(100, 10)
        for i in range(50):
            limiter.allow(f"visitor {i}")
        time.sleep(0.2)
        limiter.allow("last")
        assert_equal(list(limiter.left), ["last"])

    def attack(self):
        self.contrib = os.path.join(self.config["environment"]["SRCDIR"], "contrib", "vigilum")
        self.port, proxied = p2p_port(5), p2p_port(6)
        self.generatetodescriptor(self.nodes[0], 3, "raw(0020" + "11" * 32 + ")")
        server, log = self.start_server(self.port)
        behind, behind_log = self.start_server(proxied, "--behind-proxy")

        self.log.info("A request cannot hide another one")
        answers = []
        for request in (
            b"GET /api/pot HTTP/1.1\r\nContent-Length: %d\r\n\r\n" % len(HIDDEN), b"GET /api/pot HTTP/1.1\r\nTransfer-Encoding: chunked\r\n\r\n", b"HEAD / HTTP/1.1\r\nContent-Length: 9\r\n\r\n",
            b"POST /api/tx HTTP/1.1\r\nTransfer-Encoding: chunked\r\nContent-Length: 2\r\n\r\nzz", b"POST /api/tx HTTP/1.1\r\nContent-Length: 2\r\nContent-Length: 9\r\n\r\nzz",
            b"POST /api/tx HTTP/1.1\r\n\r\n", b"POST /api/tx HTTP/1.1\r\nContent-Length: \xb2\r\n\r\nzz", b"POST /api/tx HTTP/1.1\r\nContent-Length: +2\r\n\r\nzz",
            b"POST /api/tx HTTP/1.1\r\nContent-Length: 1000001\r\n\r\nzz", b"POST /api/pot HTTP/1.1\r\nContent-Length: 2\r\n\r\nzz",
        ):
            # The server hangs up with something unread, so its answer can get lost on the way. There is never a second one.
            answers.append(self.codes(request + HIDDEN))
            assert answers[-1] in ([400], []), (request, answers[-1])
        assert answers.count([400]) >= 5, answers
        assert_equal(self.codes(HIDDEN + HIDDEN.replace(b"Host: x", b"Connection: close")), [200, 200]) # two ordinary ones on a connection are fine

        self.log.info("What the server does not understand gets a short answer, with the same rules for browsers")
        for request, code in ((b"DELETE / HTTP/1.1\r\n\r\n", 501), (b"GET / HTTP/9.9\r\n\r\n", 505), (b"GET /" + b"a" * 65532, 414), (b"GET / HTTP/1.1\r\n" + b"a: b\r\n" * 101, 431)):
            answer = self.raw(request)
            assert re.findall(rb"HTTP/1\.1 (\d{3}) ", answer) == [str(code).encode()], (code, request[:40], answer[:300])
            assert b"Content-Security-Policy: default-src 'self'" in answer and b"<" not in answer
        for path in ("/../server.py", "/..%2fserver.py", "/header.html", "//etc/passwd", "/server.py", "/%00"):
            assert_equal((path, self.ask(path)), (path, 404))
        for path in ("/api/blocks?before=x", "/api/block/1?page=-1", "/api/tokens?page=", "/api/miners?address=%27", "/api/network?range=%00"):
            assert (code := self.ask(path)) in (200, 400), (path, code)

        self.log.info("Too many requests of one visitor; another one does not notice")
        me, other = "X-Forwarded-For: 192.0.2.1\r\n", "X-Forwarded-For: 192.0.2.2\r\n"
        start = time.time()
        codes = self.burst(500, proxied, lambda i: me)
        assert 300 <= codes[200] <= 300 + 20 * (time.time() - start) + 1, codes
        assert_equal(codes[200] + codes[429], 500)
        answer = self.raw(b"GET /api/names HTTP/1.1\r\nX-Forwarded-For: 192.0.2.1\r\nConnection: close\r\n\r\n" * 1, proxied)
        assert b" 200 " in answer or b"Retry-After: 1" in answer
        assert_equal(self.ask(port=proxied, extra=other), 200)
        time.sleep(1.5)
        assert_equal(self.ask(port=proxied, extra=me), 200) # it gets new ones by waiting

        self.log.info("Nobody can pretend to be somebody else")
        codes = self.burst(500, proxied, lambda i: f"X-Forwarded-For: 198.51.100.{i % 250}, 192.0.2.3\r\n") # the proxy wrote the last one
        assert codes.get(429, 0) > 50, codes
        codes = self.burst(500, proxied, lambda i: f"X-Forwarded-For: 2001:db8:1:2::{i + 1:x}\r\n") # one home, many addresses
        assert codes.get(429, 0) > 50, codes
        assert_equal(self.ask(port=proxied, extra="X-Forwarded-For: 2001:db8:1:3::1\r\n"), 200)
        codes = self.burst(500, self.port, lambda i: f"X-Forwarded-For: 192.0.2.{i % 250}\r\n") # without a proxy the header says nothing
        assert codes.get(429, 0) > 50, codes

        self.log.info("Payments and pages have limits of their own")
        send = lambda i: self.codes(b"POST /api/tx HTTP/1.1\r\nX-Forwarded-For: 192.0.2.9\r\nContent-Length: 2\r\nConnection: close\r\n\r\n00", proxied)[0]
        with ThreadPoolExecutor(8) as pool:
            codes = list(pool.map(send, range(100)))
        assert_equal(set(codes), {400, 429})
        assert 60 <= codes.count(400) <= 75, codes.count(400)
        assert_equal(self.ask(port=proxied, extra="X-Forwarded-For: 192.0.2.9\r\n"), 200)
        codes = self.burst(1000, proxied, lambda i: "X-Forwarded-For: 192.0.2.10\r\n", "/icon.png")
        assert codes.get(429, 0) > 50, codes

        self.log.info("Many slow visitors do not take the server down, and are cut off")
        slow = []
        for _ in range(300):
            s = socket.create_connection(("127.0.0.1", proxied), timeout=5)
            s.sendall(b"GET / HTTP/1.1\r\n")
            slow.append(s)
        threads = len(os.listdir(f"/proc/{behind.pid}/task"))
        assert threads <= 256 + 5, threads
        for s in slow[:100]:
            s.close()
        self.wait_until(lambda: self.up(proxied), timeout=10)
        for s in slow[100:]:
            s.close()

        self.log.info("A question to the index that takes too long stops")
        sys.path.insert(0, os.path.join(self.contrib, "web"))
        sys.dont_write_bytecode = True
        import server as code
        explorer = code.Explorer(None, os.path.join(self.options.tmpdir, "own.sqlite"))
        start = time.time()
        try:
            explorer.connect(0.3).execute("WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n) SELECT COUNT(*) FROM n").fetchone()
            raise AssertionError("it did not stop")
        except sqlite3.OperationalError:
            assert time.time() - start < 3
        limiter = code.Limiter(1, 1)
        for i in range(code.MAX_VISITORS + 50):
            limiter.allow(i)
        assert_equal(len(limiter.left), code.MAX_VISITORS)

        self.log.info("The settings for a server allow what the website asks the node, and nothing else")
        with open(os.path.join(self.contrib, "server", "vigilum.conf"), encoding="utf-8") as f:
            allowed = re.findall(r"^rpcwhitelist=__cookie__:(.*)$", f.read(), re.M)
        with open(os.path.join(self.contrib, "web", "server.py"), encoding="utf-8") as f:
            used = set(re.findall(r'rpc\("([a-z]+)"', f.read()))
        assert_equal([set(line.split(",")) for line in allowed], [used])

        self.log.info("Nothing of this gave an error in the server")
        for process, name in ((server, log), (behind, behind_log)):
            assert_equal(process.poll(), None)
            process.terminate()
            process.wait()
            with open(name, encoding="utf-8") as f:
                assert_equal(f.read(), "")


if __name__ == "__main__":
    LimitsTest(__file__).main()
