#!/usr/bin/env python3
# Copyright (c) 2026-present The Vigilum Core developers
# Distributed under the MIT software license, see the accompanying
# file COPYING or http://www.opensource.org/licenses/mit-license.php.
"""The treasury of a swap site: one public address, in a wallet of its own.

What is left of a payment goes back to the same address, so that everybody can follow the money. Each payment gets an explanation,
that the explorer shows.

  treasury.py address                                    the address; the first time it makes the wallet
  treasury.py pay ADDRESS AMOUNT "server, januari" "server, January"
  treasury.py explain TXID "server, januari" "server, January"

For a private testnet: the wallet has no password. For real money use an address for which 2 of 3 people must sign.
"""
import argparse
import json
import os
import re
import shlex
import subprocess
import sys
from decimal import Decimal, InvalidOperation
from pathlib import Path

HERE = Path(__file__).resolve().parent
WALLET = "treasury"


class Treasury:
    def __init__(self, folder, cli):
        self.address_file, self.notes_file, self.command = folder / "treasury-address", folder / "treasury-notes.json", cli

    def cli(self, *args, wallet=True):
        result = subprocess.run([*self.command, *([f"-rpcwallet={WALLET}"] if wallet else []), *args], capture_output=True, text=True)
        if result.returncode:
            sys.exit("Dat lukte niet: " + (result.stderr or result.stdout).strip())
        return result.stdout.strip()

    def address(self):
        if not self.address_file.exists():
            if WALLET not in json.loads(self.cli("listwallets", wallet=False)):
                self.cli("-named", "createwallet", f"wallet_name={WALLET}", "load_on_startup=true", wallet=False)
            write(self.address_file, self.cli("getnewaddress") + "\n")
        return self.address_file.read_text(encoding="utf-8").strip()

    def notes(self):
        return json.loads(self.notes_file.read_text(encoding="utf-8")) if self.notes_file.exists() else {}

    def explain(self, txid, nl, en):
        if not re.fullmatch(r"[0-9a-f]{64}", txid):
            sys.exit("Dit is geen kenmerk van een betaling.")
        self.cli("gettransaction", txid) # it must be a payment of this wallet
        write(self.notes_file, json.dumps({**self.notes(), txid: {"nl": nl, "en": en}}, ensure_ascii=False, indent=1) + "\n")

    def pay(self, address, amount, nl, en):
        try:
            value = Decimal(amount.replace(",", "."))
        except InvalidOperation:
            value = Decimal(0)
        if not value.is_finite() or value <= 0 or value != round(value, 8):
            sys.exit("Dit is geen goed bedrag.")
        if not re.fullmatch(r"[0-9a-z]+", address):
            sys.exit("Dit is geen adres.")
        self.notes() # if this file cannot be read, stop before money moves
        own = self.address()
        if address == own:
            sys.exit("Dit is het adres van de treasury zelf.")
        sent = json.loads(self.cli("-named", "send", f'outputs={{"{address}": {value:f}}}', "options=" + json.dumps({"change_address": own})))
        self.explain(sent["txid"], nl, en)
        return sent["txid"]


def write(file, text):
    """Never leave half a file."""
    new = file.with_name(file.name + ".new")
    new.write_text(text, encoding="utf-8")
    os.replace(new, file)


def text(value):
    value = value.strip()
    if not 3 <= len(value) <= 200:
        raise argparse.ArgumentTypeError("3 to 200 characters")
    return value


def main():
    folder = os.environ.get("VIGILUM_LOCAL_DIR", str(Path.home() / ".vigilum-local"))
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--dir", type=Path, default=Path(folder), help="where the address and the explanations are")
    parser.add_argument("--cli", type=shlex.split, default=[str(HERE / "local-testnet.sh"), "cli", "0"], help="the command for vigilum-cli")
    commands = parser.add_subparsers(dest="command", required=True)
    commands.add_parser("address")
    for name, first in (("pay", ("address", "amount")), ("explain", ("txid",))):
        command = commands.add_parser(name)
        for argument in first:
            command.add_argument(argument)
        command.add_argument("nl", type=text)
        command.add_argument("en", type=text)
    args = parser.parse_args()
    treasury = Treasury(args.dir, args.cli)
    if args.command == "address":
        print(treasury.address())
    elif args.command == "pay":
        print(treasury.pay(args.address, args.amount, args.nl, args.en))
    else:
        treasury.explain(args.txid, args.nl, args.en)


if __name__ == "__main__":
    main()
