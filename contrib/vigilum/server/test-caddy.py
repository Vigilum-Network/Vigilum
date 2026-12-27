#!/usr/bin/env python3
# Copyright (c) 2026-present The Vigilum Core developers
# Distributed under the MIT software license, see the accompanying
# file COPYING or http://www.opensource.org/licenses/mit-license.php.
"""Attack the website through Caddy, with the real settings and ports, in a network of its own that nothing else can reach:

    sudo unshare -n contrib/vigilum/server/test-caddy.py <caddy> <empty folder>

It needs a build of this source, curl and openssl, and takes about a minute and a half.
"""
import concurrent.futures as cf
import os
import re
import socket
import ssl
import subprocess
import sys
import time
from pathlib import Path

CADDY, T = os.path.abspath(sys.argv[1]), os.path.abspath(sys.argv[2])
S = str(Path(__file__).resolve().parents[1])
B = str(Path(S).parents[1] / "build" / "bin")
if {name for _, name in socket.if_nameindex()} - {"lo"}: # the ports of a real site must not be used
    sys.exit("start this with unshare -n")
os.makedirs(T+"/node")
subprocess.run(["ip","link","set","lo","up"],check=True)
ps=[]; H="vigilum.localhost"; bad=[]
def ok(name,good,info=""):
    print(("ok  " if good else "BAD"),name,info,flush=True); good or bad.append(name)
def run(*a): return subprocess.run(a,capture_output=True,text=True)
def curl(*a,url="/",src="127.0.0.1",host=H,scheme="https"):
    port=443 if scheme=="https" else 80
    return run("curl","-sk","-m","15","--interface",src,"--resolve",f"{host}:{port}:127.0.0.1",*a,f"{scheme}://{host}{url}").stdout
code=lambda *a,**k: curl("-o","/dev/null","-w","%{http_code}",*a,**k)
ctx=ssl.create_default_context(); ctx.check_hostname=False; ctx.verify_mode=ssl.CERT_NONE
def tls(src="127.0.0.1",wait=40):
    s=socket.create_connection(("127.0.0.1",443),timeout=wait,source_address=(src,0)); return ctx.wrap_socket(s,server_hostname=H)
def raw(data,src="127.0.0.1"):
    with tls(src,8) as s:
        s.sendall(data); d=b""
        try:
            while x:=s.recv(65536): d+=x
        except OSError: pass
        return d
try:
    N=["-regtest",f"-datadir={T}/node","-rpcport=19999"]
    subprocess.run([B+"/vigilumd",*N,"-daemonwait","-listen=0","-testmldsa","-disablewallet"],check=True,stdout=subprocess.DEVNULL)
    subprocess.run([B+"/vigilum-cli",*N,"generatetodescriptor","5","raw(0020"+"11"*32+")#"+run(B+"/vigilum-cli",*N,"getdescriptorinfo","raw(0020"+"11"*32+")").stdout.split('"checksum": "')[1][:8]],check=True,stdout=subprocess.DEVNULL)
    ps.append(subprocess.Popen([sys.executable,"-I",S+"/web/server.py","--behind-proxy","--rpc-port","19999","--cookie",T+"/node/regtest/.cookie","--database",T+"/x.sqlite","--interval","1","--swap-port","8055","--swap-address","bcrt1q"+"q"*52,"--explorer-url","https://"+H],stdout=subprocess.DEVNULL,stderr=open(T+"/site.log","w")))
    conf=open(S+"/server/Caddyfile").read().replace("admin off","admin off\n\tskip_install_trust"); open(T+"/Caddyfile","w").write(conf)
    env={**os.environ,"XDG_DATA_HOME":T+"/d","XDG_CONFIG_HOME":T+"/c","VIGILUM_SITE":H,"VIGILUM_WWW":"www."+H,"VIGILUM_SWAP":"swap."+H,"VIGILUM_DOWNLOADS":T+"/downloads"}
    os.mkdir(T+"/downloads"); open(T+"/downloads/a.zip","wb").write(os.urandom(20_000_000)); open(T+"/outside","w").write("secret")
    ps.append(subprocess.Popen([CADDY,"run","--config",T+"/Caddyfile","--adapter","caddyfile"],env=env,stdout=subprocess.DEVNULL,stderr=open(T+"/caddy.log","w")))
    for _ in range(40):
        if code(url="/api/status")=="200": break
        time.sleep(.5)
    long=subprocess.Popen(["curl","-sk","-m","150","--limit-rate","200k","--interface","127.0.0.7","--resolve",f"{H}:443:127.0.0.1","-o",T+"/slow.zip","-w","%{http_code} %{time_total}",f"https://{H}/download/a.zip"],stdout=subprocess.PIPE,text=True)
    head=curl("-D","-","-o","/dev/null").lower()
    ok("page over HTTPS"," 200" in head.split("\n")[0]); ok("HTTP/2","http/2" in head.split("\n")[0])
    ok("rules for browsers",all(x in head for x in("strict-transport-security: max-age=31536000","content-security-policy: default-src 'self'","x-content-type-options: nosniff")) and "\nserver:" not in head)
    h=curl("-D","-","-o","/dev/null",scheme="http"); ok("http goes to https","308" in h and f"https://{H}/" in h.lower())
    h=curl("-D","-","-o","/dev/null",host="www."+H,url="/dao"); ok("www goes to the ordinary name"," 301" in h and "https://vigilum.network/dao" in h)
    h=curl("-D","-",host="swap."+H); low=h.lower(); ok("the swap site has a name of its own"," 200" in low.split("\n")[0] and "swap.js" in h and "strict-transport-security" in low and "content-security-policy" in low)
    ok("its fee and its explorer",all(x in curl(host="swap."+H,url="/site.json") for x in('"ArcticOwl"','"https://'+H+'"')) and code(host="swap."+H,url="/api/tokens")=="200" and code(host="swap."+H,url="/explorer")=="404")
    ok("a text about a token reaches the site",code("--data-binary","{}",host="swap."+H,url="/api/bio")=="400" and "bad request" in curl("--data-binary","{}",host="swap."+H,url="/api/bio"))
    h=curl("-D","-","-o","/dev/null",host="swap."+H,scheme="http"); ok("http goes to https there too","308" in h and "https://swap."+H+"/" in h.lower())
    ok("the list links to it",'"https://arcticowl.vigilum.network/"' in curl(url="/swap-sites.json"))
    for v,good in(("-tls1_1",False),("-tls1_2",True),("-tls1_3",True)):
        r=subprocess.run(["openssl","s_client","-connect","127.0.0.1:443","-servername",H,v],input="",capture_output=True,text=True); ok(f"{v[1:]} {'allowed' if good else 'refused'}",("Cipher is TLS" in r.stdout or "Cipher is ECDHE" in r.stdout)==good)
    h=curl("-D","-","-o",T+"/a.zip",url="/download/a.zip").lower(); ok("a download","content-disposition: attachment" in h and "nosniff" in h and open(T+"/a.zip","rb").read()==open(T+"/downloads/a.zip","rb").read())
    for p in("/download/","/download/../outside","/download/%2e%2e/outside","/download/x"): ok(f"not {p}",(c:=code("--path-as-is",url=p))!="200" and "secret" not in curl("--path-as-is",url=p),c)
    ok("compressed","zstd" in curl("-H","Accept-Encoding: zstd","-D","-","-o","/dev/null").lower())
    for p in("/","/explorer","/dao","/network","/api/blocks","/api/stats","/icon.png"): code(url=p)=="200" or bad.append(p)
    ok("all pages",not[b for b in bad if b[0]=="/"])
    open(T+"/big","w").write("0"*1_100_000); ok("a payment that is too large",(c:=code("--data-binary","@"+T+"/big",url="/api/tx")) in("413","400"),c)
    ok("a payment reaches the node","error" in curl("--data-binary","00",url="/api/tx"))
    ok("headers that are too large",(c:=code("--http1.1","-H","X: "+"a"*40000))=="431",c)
    ok("headers that are too large, HTTP/2",(c:=code("-H","X: "+"a"*40000))!="200" and code()=="200",c)
    hid=b"GET /api/names HTTP/1.1\r\nHost: "+H.encode()+b"\r\n\r\n"
    for name,r in(("with a length",b"GET /api/pot HTTP/1.1\r\nHost: "+H.encode()+b"\r\nContent-Length: %d\r\n\r\n"%len(hid)+hid),("in chunks",b"GET /api/pot HTTP/1.1\r\nHost: "+H.encode()+b"\r\nTransfer-Encoding: chunked\r\n\r\n%x\r\n"%len(hid)+hid+b"\r\n0\r\n\r\n"),("with both",b"POST /api/tx HTTP/1.1\r\nHost: "+H.encode()+b"\r\nContent-Length: 5\r\nTransfer-Encoding: chunked\r\n\r\n0\r\n\r\n"+hid)):
        a=raw(r); n=[int(x) for x in re.findall(rb"HTTP/1\.1 (\d{3})",a)]; ok(f"hidden request {name}",n[:1]!=[200] and (len(n)<2 or name=="with both" and n[0]!=200),n)
    with cf.ThreadPoolExecutor(24) as pool: mix=list(pool.map(lambda i: (i%2 and raw(b"GET /api/blocks HTTP/1.1\r\nHost: "+H.encode()+b"\r\nContent-Length: %d\r\n\r\n"%len(hid)+hid,"127.0.0.5") and None) or curl(url="/api/blocks",src=f"127.0.0.{10+i%40}"),range(80)))
    ok("nobody gets the answer of another visitor",all('"blocks"' in m for i,m in enumerate(mix) if not i%2))
    def flood(i):
        return code("-H",f"X-Forwarded-For: 198.51.100.{i%250}",url="/api/names",src="127.0.0.2")
    with cf.ThreadPoolExecutor(32) as pool: c=list(pool.map(flood,range(900)))
    ok("limit, also with a false address",c.count("429")>50 and c.count("200")>=300,{x:c.count(x) for x in set(c)}); ok("another visitor does not notice",code(url="/api/names",src="127.0.0.3")=="200")
    slow=[]
    for i in range(600):
        s=tls("127.0.0.4"); s.sendall(b"GET / HTTP/1.1\r\nHost: x\r\n"); slow.append(s)
    t=time.time(); times=[]
    for _ in range(10):
        a=time.time(); good=code(url="/api/blocks",src="127.0.0.3")=="200"; times.append(time.time()-a); good or bad.append("slow")
    ok("600 slow visitors: the site still works","slow" not in bad,f"slowest {max(times)*1000:.0f} ms")
    body=tls("127.0.0.4"); body.sendall(b"POST /api/tx HTTP/1.1\r\nHost: "+H.encode()+b"\r\nContent-Length: 1000\r\n\r\n"); start=time.time()
    while time.time()-t<13: time.sleep(.5)
    gone=0
    for s in slow:
        s.settimeout(.05)
        try: gone+=not s.recv(1) or True
        except TimeoutError: pass
        except OSError: gone+=1
    ok("slow visitors are cut off after 10 s",gone>=590,gone)
    end=None
    try:
        body.settimeout(1)
        while time.time()-start<30:
            try: body.sendall(b"0")
            except OSError: end=time.time()-start; break
            try:
                if not body.recv(999) or True: end=time.time()-start; break
            except TimeoutError: pass
    except OSError: end=time.time()-start
    ok("a slow payment is cut off",end and end<25,f"after {end and round(end)} s")
    said=long.communicate(timeout=150)[0].split(); ok("a download over a slow line",said[0]=="200" and float(said[1])>60 and open(T+"/slow.zip","rb").read()==open(T+"/downloads/a.zip","rb").read(),said)
    ps[0].terminate(); ps[0].wait(); ok("without the website there is an error",(c:=code(url="/api/names?word=private",src="127.0.0.9")) in("502","503"),c); time.sleep(1)
    log=open(T+"/caddy.log").read(); ok("nobody is in the log",'"status":502' in log and not re.search(r"127\.0\.0\.(9|7|5|4|2)\b|remote_ip|client_ip|User-Agent|word=private",log))
    for f in("site.log",): ok("no errors in the website",not open(f"{T}/{f}").read())
finally:
    for p in ps: p.terminate(); p.wait()
    run(B+"/vigilum-cli","-regtest",f"-datadir={T}/node","-rpcport=19999","stop")
print("ALL OK" if not bad else f"FAILED: {bad}")
if bad: print(open(T+"/caddy.log").read()[-1500:])
