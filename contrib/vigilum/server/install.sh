#!/usr/bin/env bash
# Copyright (c) 2026-present The Vigilum Core developers
# Distributed under the MIT software license, see the accompanying
# file COPYING or http://www.opensource.org/licenses/mit-license.php.
#
# Put the node and the website on a server with Ubuntu, or update them. Run it as root:
#   install.sh <folder with vigilumd and vigilum-cli> [caddy]
# The node has no connections and Caddy does not start until you say so: see doc/vigilum/10-server.md
export LC_ALL=C
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
BIN="${1:?a folder with vigilumd and vigilum-cli}" CADDY="${2:-}"
[ "$(id -u)" = 0 ] || { echo "Run this as root."; exit 1; }

command -v python3 >/dev/null || { echo "python3 is missing"; exit 1; }
getent group vigilum >/dev/null || groupadd --system vigilum
id vigilum >/dev/null 2>&1 || useradd --system --gid vigilum --home-dir /var/lib/vigilum --shell /usr/sbin/nologin vigilum
id vigilum-site >/dev/null 2>&1 || useradd --system --gid vigilum --home-dir /var/lib/vigilum-site --shell /usr/sbin/nologin vigilum-site

# Programs belong to root, so that a site or node that is taken over cannot change them. A new one takes the place of the old one at once.
install -d -m 755 /opt/vigilum/bin /etc/vigilum
for program in vigilumd vigilum-cli; do
  strip -o "/opt/vigilum/bin/$program.new" "$BIN/$program" 2>/dev/null || cp "$BIN/$program" "/opt/vigilum/bin/$program.new"
  chmod 755 "/opt/vigilum/bin/$program.new"
  mv "/opt/vigilum/bin/$program.new" "/opt/vigilum/bin/$program"
done
rm -rf /opt/vigilum/web.new
cp -r --no-preserve=mode,ownership "$HERE/../web" /opt/vigilum/web.new
rm -rf /opt/vigilum/web.new/__pycache__ /opt/vigilum/web
mv /opt/vigilum/web.new /opt/vigilum/web

install -m 644 "$HERE/../monitor.py" /opt/vigilum/monitor.py
install -d -m 755 /opt/vigilum/downloads # put here what downloads.sh makes

# Settings that are there already are yours, so they stay.
[ -e /etc/vigilum/monitor.conf ] || install -m 644 "$HERE/monitor.conf" /etc/vigilum/monitor.conf
[ -e /etc/vigilum/notify ] || install -m 600 /dev/null /etc/vigilum/notify
[ -e /etc/vigilum/vigilum.conf ] || install -m 644 "$HERE/vigilum.conf" /etc/vigilum/vigilum.conf
[ -e /etc/vigilum/questions.json ] || echo "[]" > /etc/vigilum/questions.json
install -m 644 "$HERE/vigilum-node.service" "$HERE/vigilum-site.service" "$HERE/vigilum-monitor.service" "$HERE/vigilum-monitor.timer" /etc/systemd/system/

if [ -n "$CADDY" ]; then
  id caddy >/dev/null 2>&1 || useradd --system --user-group --home-dir /var/lib/caddy --shell /usr/sbin/nologin caddy
  install -m 755 "$CADDY" /usr/local/bin/caddy
  install -d -m 755 /etc/caddy
  [ -e /etc/caddy/Caddyfile ] || install -m 644 "$HERE/Caddyfile" /etc/caddy/Caddyfile
  install -m 644 "$HERE/caddy.service" /etc/systemd/system/
fi

systemctl daemon-reload
systemctl enable --quiet vigilum-node vigilum-site
systemctl restart vigilum-node
systemctl restart vigilum-site
systemctl --no-pager --lines=0 status vigilum-node vigilum-site | grep -E "service -|Active:"
