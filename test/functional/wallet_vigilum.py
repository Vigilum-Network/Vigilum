#!/usr/bin/env python3
# Copyright (c) 2026-present The Vigilum Core developers
# Distributed under the MIT software license, see the accompanying
# file COPYING or http://www.opensource.org/licenses/mit-license.php.
"""Test Vigilum's wallet: ML-DSA-44 keys, recovery words, sending, and claiming the airdrop.

A year lasts 10 blocks here, so that the airdrop can be reached.
"""
from decimal import Decimal

from test_framework.blocktools import add_witness_commitment, create_block, create_coinbase
from test_framework.messages import COIN, CTxOut, tx_from_hex
from test_framework.script import CScript, OP_0, OP_1, OP_CHECKSIG
from test_framework.script_util import key_to_p2pk_script, key_to_p2pkh_script, key_to_p2wpkh_script, output_key_to_p2tr_script, script_to_p2sh_script, script_to_p2wsh_script
from test_framework.test_framework import BitcoinTestFramework
from test_framework.util import assert_equal, assert_greater_than, assert_raises_rpc_error

YEAR = 10
SNAPSHOT = 54 * YEAR
CLAIM_END = 59 * YEAR
TOTAL = 54_000_000 * COIN
PASSPHRASE = "a long passphrase"
# One input and two outputs, or one output.
SIZE_1_IN_2_OUT = 3882
SIZE_1_IN_1_OUT = 3839


def units(amount):
    return int(Decimal(str(amount)) * COIN)


class VigilumWalletTest(BitcoinTestFramework):
    def set_test_params(self):
        self.setup_clean_chain = True
        self.num_nodes = 2
        self.noban_tx_relay = True
        self.wallet_names = []
        self.extra_args = [["-testmldsa", f"-testblocksperyear={YEAR}", "-keypool=20"]] * 2

    def skip_test_if_missing_module(self):
        self.skip_if_no_wallet()

    def mine(self, count=1, address=None):
        return self.generatetoaddress(self.nodes[0], count, address or self.burn)

    def run_test(self):
        n0, n1 = self.nodes
        n1.createwallet("miner")
        self.other = n1.get_wallet_rpc("miner")
        self.burn = self.other.getnewaddress()
        self.test_create_and_encrypt()
        self.test_addresses()
        self.test_send()
        self.test_old_outputs()
        self.test_psbt_and_bumpfee()
        self.test_restart_and_backup()
        self.test_recovery_words()
        self.test_airdrop()

    def test_create_and_encrypt(self):
        n0 = self.nodes[0]
        self.log.info("Creating a wallet warns about a missing passphrase and the missing audit")
        result = n0.createwallet("plain")
        assert any("no passphrase" in w for w in result["warnings"])
        assert any("not been audited" in w for w in result["warnings"])
        plain = n0.get_wallet_rpc("plain")
        self.log.info("Encrypting later keeps the recovery words and the addresses")
        words = plain.getrecoverywords()
        assert_equal(len(words.split()), 24)
        address = plain.getnewaddress()
        plain.encryptwallet(PASSPHRASE)
        assert_raises_rpc_error(-13, "Please enter the wallet passphrase", plain.getrecoverywords)
        assert_raises_rpc_error(-14, "incorrect", plain.walletpassphrase, "wrong", 10)
        plain.walletpassphrase(PASSPHRASE, 600)
        assert_equal(plain.getrecoverywords(), words)
        assert_equal(plain.getaddressinfo(address)["ismine"], True)
        plain.unloadwallet()

        result = n0.createwallet("main", passphrase=PASSPHRASE)
        assert_equal(len(result["warnings"]), 1)
        self.wallet = n0.get_wallet_rpc("main")
        self.wallet.walletpassphrase(PASSPHRASE, 60000)
        self.words = self.wallet.getrecoverywords()
        assert self.words != words
        assert_raises_rpc_error(-4, "does not support", n0.createwallet, "watch", True)

    def test_addresses(self):
        w = self.wallet
        self.log.info("There is one type of address, and each one is new")
        addresses = [w.getnewaddress() for _ in range(30)]
        assert_equal(len(set(addresses)), 30)
        for a in addresses:
            info = w.getaddressinfo(a)
            assert_equal((info["ismine"], info["iswitness"], info["witness_version"], len(info["witness_program"]), info["ischange"]), (True, True, 0, 64, False))
        change = w.getrawchangeaddress()
        assert_equal(w.getaddressinfo(change)["ismine"], True)
        for kind in ("legacy", "p2sh-segwit", "bech32m"):
            assert_raises_rpc_error(None, None, w.getnewaddress, "", kind)
        self.log.info("Bitcoin's commands for keys are switched off")
        for command, args in (("listdescriptors", []), ("importdescriptors", [[]]), ("signmessage", [addresses[0], "x"]), ("gethdkeys", []),
                              ("createmultisig", [1, []]), ("signrawtransactionwithkey", ["", []])):
            assert_raises_rpc_error(-32601, "not quantum-safe", getattr(w, command), *args)

    def test_send(self):
        w, other = self.wallet, self.other
        self.log.info("Send with a fee for the real size")
        self.mine(5, w.getnewaddress())
        self.mine(100)
        before = w.getbalance()
        assert_greater_than(before, 0)
        address = other.getnewaddress()
        txid = w.sendtoaddress(address, 12)
        entry = w.getmempoolentry(txid)
        assert_equal(entry["vsize"], SIZE_1_IN_2_OUT)
        assert_equal(entry["weight"], 4 * SIZE_1_IN_2_OUT)
        assert_greater_than(units(entry["fees"]["base"]) + 1, 10 * SIZE_1_IN_2_OUT)
        self.sync_mempools()
        self.mine()
        assert_equal(w.getbalance(), before - 12 - entry["fees"]["base"])
        assert_equal(other.getreceivedbyaddress(address), 12)

        self.log.info("A locked wallet gives addresses but cannot send")
        w.walletlock()
        assert_equal(w.getaddressinfo(w.getnewaddress())["ismine"], True)
        assert_raises_rpc_error(-13, "Please enter the wallet passphrase", w.sendtoaddress, address, 1)
        w.walletpassphrase(PASSPHRASE, 60000)

        self.log.info("Coins from both chains of keys can be spent together")
        coins = w.listunspent()
        assert any(w.getaddressinfo(c["address"])["ischange"] for c in coins) or len(coins) > 1
        result = w.sendall([w.getnewaddress()], fee_rate=20)
        tx = w.gettransaction(result["txid"], verbose=True)["decoded"]
        assert_equal(len(tx["vin"]), len(coins))
        assert_equal(units(-w.gettransaction(result["txid"])["fee"]), 20 * tx["vsize"])
        self.sync_mempools()
        self.mine()
        assert_equal(len(w.listunspent()), 1)
        w.sendmany("", {w.getnewaddress(): 1000 + i for i in range(6)})
        self.sync_mempools()
        self.mine()

    def test_old_outputs(self):
        n0, w = self.nodes[0], self.wallet
        self.log.info("Payments to Bitcoin's types of output are refused, in the mempool and in blocks")
        pubkey = bytes.fromhex("0279be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798")
        old = [
            key_to_p2pk_script(pubkey), key_to_p2pkh_script(pubkey), key_to_p2wpkh_script(pubkey), output_key_to_p2tr_script(pubkey[1:]),
            script_to_p2sh_script(CScript([OP_1])), CScript([OP_1]), CScript([OP_1, b"\x4e\x73"]), CScript([OP_0, bytes(31)]), CScript(),
        ]
        coin = w.listunspent()[0]
        raw = w.createrawtransaction([{"txid": coin["txid"], "vout": coin["vout"]}], {w.getnewaddress(): coin["amount"] - Decimal("0.001")})
        for script in old:
            tx = tx_from_hex(raw)
            tx.vout[0].scriptPubKey = script
            signed = w.signrawtransactionwithwallet(tx.serialize().hex())
            assert_equal(signed["complete"], True)
            assert n0.testmempoolaccept([signed["hex"]])[0]["reject-reason"] in ("scriptpubkey", "bad-txns-output-type")
            assert_equal(self.submit([tx_from_hex(signed["hex"])]), "bad-txns-output-type")
            coinbase_script = lambda cb, script=script: setattr(cb.vout[0], "scriptPubKey", script)
            assert_equal(self.submit([], coinbase_script), "bad-txns-output-type")
        for address in ("bcrt1qw508d6qejxtdg4y5r3zarvary0c5xw7kygt080", "mipcBbFg9gMiCh81Kj8tqqdgoZub1ZJRfn"):
            assert_equal(n0.validateaddress(address)["isvalid"], False)
            assert_raises_rpc_error(-5, None, w.sendtoaddress, address, 1)

        self.log.info("A coin cannot be spent with Bitcoin's keys, a changed signature or no signature")
        signed = tx_from_hex(w.signrawtransactionwithwallet(raw)["hex"])
        signature, script = signed.wit.vtxinwit[0].scriptWitness.stack
        p2pk = bytes(CScript([pubkey, OP_CHECKSIG]))
        for stack in ([bytes(71), p2pk], [signature[:-1] + bytes([signature[-1] ^ 1]), script], [b"", script], [signature], []):
            signed.wit.vtxinwit[0].scriptWitness.stack = stack
            assert_equal(n0.testmempoolaccept([signed.serialize().hex()])[0]["allowed"], False)
            result = self.submit([signed], fee=100_000)
            assert "script-verify" in result, result
        signed.wit.vtxinwit[0].scriptWitness.stack = [signature, script]
        assert_equal(n0.testmempoolaccept([signed.serialize().hex()])[0]["allowed"], True)

        self.log.info("A coin that was locked with a Bitcoin key in a script can never be spent")
        tx = tx_from_hex(raw)
        tx.vout = [CTxOut(units(coin["amount"]) - 100_000, script_to_p2wsh_script(p2pk))]
        txid = n0.sendrawtransaction(w.signrawtransactionwithwallet(tx.serialize().hex())["hex"])
        self.sync_mempools()
        self.mine()
        spend = tx_from_hex(w.createrawtransaction([{"txid": txid, "vout": 0}], {w.getnewaddress(): 1}))
        spend.wit.vtxinwit = [type(signed.wit.vtxinwit[0])()]
        spend.wit.vtxinwit[0].scriptWitness.stack = [bytes([0x30]) + bytes(70), p2pk]
        result = self.submit([spend], fee=units(coin["amount"]) - 100_000 - COIN)
        assert "public key" in result.lower(), result

    def submit(self, txs, change_coinbase=None, fee=0):
        """Offer a block without using the node's own checks for new blocks. The miner gets the fee above the minimum."""
        node = self.nodes[0]
        assert_equal(node.getrawmempool(), [])
        template = node.getblocktemplate({"rules": ["segwit"]})
        self.reward = template["coinbasevalue"]
        coinbase = create_coinbase(template["height"])
        coinbase.vout[0].nValue = self.reward + (fee - sum(10 * len(tx.serialize()) for tx in txs) if fee else 0)
        coinbase.vout[0].scriptPubKey = CScript(bytes.fromhex(node.validateaddress(self.burn)["scriptPubKey"]))
        if change_coinbase:
            change_coinbase(coinbase)
        block = create_block(int(node.getbestblockhash(), 16), coinbase, ntime=template["curtime"], txlist=txs)
        add_witness_commitment(block)
        block.solve()
        return node.submitblock(block.serialize().hex())

    def test_psbt_and_bumpfee(self):
        n0, w, other = self.nodes[0], self.wallet, self.other
        self.log.info("PSBT")
        funded = w.walletcreatefundedpsbt([], {other.getnewaddress(): 3})
        assert_equal(other.walletprocesspsbt(funded["psbt"])["complete"], False)
        done = w.walletprocesspsbt(funded["psbt"])
        assert_equal(done["complete"], True)
        n0.sendrawtransaction(n0.finalizepsbt(done["psbt"])["hex"])
        self.log.info("Raise the fee of a payment")
        txid = w.sendtoaddress(other.getnewaddress(), 4, fee_rate=20)
        bumped = w.bumpfee(txid, fee_rate=50)
        assert_equal(units(bumped["fee"]), 50 * w.getmempoolentry(bumped["txid"])["vsize"])
        assert txid not in n0.getrawmempool()
        self.sync_mempools()
        self.mine()
        assert_equal(n0.getrawmempool(), [])

    def test_restart_and_backup(self):
        n0, w = self.nodes[0], self.wallet
        self.log.info("Keys survive a restart, and a backup of the file works")
        balance, address = w.getbalance(), w.getnewaddress()
        w.backupwallet(n0.datadir_path / "main.bak")
        self.restart_node(0)
        self.connect_nodes(0, 1)
        n0.loadwallet("main")
        w = self.wallet = n0.get_wallet_rpc("main")
        assert_equal(w.getbalance(), balance)
        assert_equal(w.getaddressinfo(address)["ismine"], True)
        assert_equal(w.getwalletinfo()["unlocked_until"], 0)
        w.walletpassphrase(PASSPHRASE, 60000)
        assert_equal(w.getrecoverywords(), self.words)
        n0.restorewallet("copy", n0.datadir_path / "main.bak")
        copy = n0.get_wallet_rpc("copy")
        assert_equal(copy.getbalance(), balance)
        copy.unloadwallet()

    def test_recovery_words(self):
        n1, w = self.nodes[1], self.wallet
        self.log.info("The words bring back all coins, also past the stock of addresses")
        # The stock is 20 addresses. Pay to address 15 of each new stock.
        for _ in range(3):
            for _ in range(15):
                address = w.getnewaddress()
            w.sendtoaddress(address, 5)
            self.sync_mempools()
            self.mine()
        self.log.info("More unused addresses in a row than the stock (30 here): coins stay hidden until the stock is larger")
        n1.createwallet("small", blank=True)
        small = n1.get_wallet_rpc("small")
        assert_greater_than(w.getbalance(), small.restorewords(self.words)["balance"])
        small.unloadwallet()
        self.restart_node(1, extra_args=self.extra_args[1] + ["-keypool=40"])
        self.connect_nodes(0, 1)
        n1.loadwallet("miner")
        self.other = n1.get_wallet_rpc("miner")
        n1.createwallet("restored", blank=True, passphrase="other passphrase")
        restored = n1.get_wallet_rpc("restored")
        assert_raises_rpc_error(-13, None, restored.restorewords, self.words)
        restored.walletpassphrase("other passphrase", 600)
        words = self.words.split()
        assert_raises_rpc_error(-8, "not valid recovery words", restored.restorewords, " ".join(["vigilum"] + words[1:]))
        assert_raises_rpc_error(-8, "not valid recovery words", restored.restorewords, " ".join(words[:23]))
        assert_equal(restored.restorewords(self.words)["balance"], w.getbalance())
        key = lambda coins: sorted((c["txid"], c["vout"], c["amount"]) for c in coins)
        assert_equal(key(restored.listunspent()), key(w.listunspent()))
        assert_raises_rpc_error(-4, "only be restored in a new wallet", restored.restorewords, self.words)
        assert_equal(restored.getrecoverywords(), self.words)
        assert_equal(restored.getnewaddress(), w.getnewaddress())
        self.log.info("The restored wallet can spend")
        n1.sendrawtransaction(restored.signrawtransactionwithwallet(restored.createrawtransaction(
            [{"txid": c["txid"], "vout": c["vout"]} for c in restored.listunspent()[:1]], {restored.getnewaddress(): restored.listunspent()[0]["amount"] - Decimal("0.001")}))["hex"])
        self.sync_mempools()
        self.mine()
        restored.unloadwallet()

    def test_airdrop(self):
        n0, w, other = self.nodes[0], self.wallet, self.other
        self.log.info("Fill the pot and make coins of different sizes")
        assert_equal(w.claimairdrop(True)["open"], False)
        while n0.getblockcount() < 250:
            self.mine(min(50, 250 - n0.getblockcount()), w.getnewaddress())
        self.mine(100)
        while len(w.listunspent()) > 3:
            coins = [{"txid": c["txid"], "vout": c["vout"]} for c in w.listunspent()[:25]]
            w.sendall([w.getnewaddress()], fee_rate=20, inputs=coins)
            self.sync_mempools()
            self.mine()
        w.sendmany("", {w.getnewaddress(): 7_000_000, w.getnewaddress(): 8_000_000, w.getnewaddress(): 1})
        self.sync_mempools()
        while n0.getblockcount() < SNAPSHOT:
            self.mine(min(50, SNAPSHOT - n0.getblockcount()))

        self.log.info("Only coins with a bonus above the fee are listed")
        snapshot = units(n0.getsupplyinfo()["pot"])
        bonus = lambda coin: units(coin["amount"]) * (snapshot * 5 // 100) // (TOTAL - snapshot)
        coins = w.listunspent()
        listed = [c for c in coins if bonus(c) > 10 * SIZE_1_IN_1_OUT]
        assert_greater_than(len(listed), 1)
        assert_greater_than(len(coins), len(listed))
        preview = w.claimairdrop(True)
        assert_equal((preview["open"], preview["coins"], units(preview["bonus"]), preview["txids"]), (True, len(listed), sum(bonus(c) for c in listed), []))

        self.log.info("A payment does not give up a bonus by accident")
        assert_raises_rpc_error(None, "airdrop has not been claimed", w.sendtoaddress, other.getnewaddress(), 3_000_000)
        assert_raises_rpc_error(-4, "airdrop of some coins has not been claimed", w.sendall, [other.getnewaddress()])
        w.sendtoaddress(other.getnewaddress(), Decimal("0.5"))
        # Coins that the user chooses can still be spent.
        chosen = [{"txid": listed[0]["txid"], "vout": listed[0]["vout"]}]
        assert_equal(w.sendall([w.getnewaddress()], fee_rate=20, inputs=chosen, add_to_wallet=False)["complete"], True)

        self.log.info("Claim: each coin gets its own transaction to a new address")
        first = w.claimairdrop(False, 1)["txids"]
        assert_equal(len(first), 1)
        txids = first + w.claimairdrop()["txids"]
        assert_equal(len(txids), len(listed))
        outputs = set()
        for txid in txids:
            tx = w.gettransaction(txid, verbose=True)["decoded"]
            assert_equal((tx["version"], len(tx["vin"]), len(tx["vout"]), tx["vsize"]), (55, 1, 1, SIZE_1_IN_1_OUT))
            coin = next(c for c in listed if (c["txid"], c["vout"]) == (tx["vin"][0]["txid"], tx["vin"][0]["vout"]))
            outputs.add(tx["vout"][0]["scriptPubKey"]["address"])
            assert_greater_than(units(tx["vout"][0]["value"]), units(coin["amount"]))
            assert units(tx["vout"][0]["value"]) <= units(coin["amount"]) + bonus(coin) - 10 * SIZE_1_IN_1_OUT
        assert_equal(len(outputs), len(listed))
        assert_raises_rpc_error(-4, "claim cannot be changed", w.bumpfee, txids[0])
        self.sync_mempools()
        before = units(n0.getsupplyinfo()["pot_airdrop"])
        self.mine()
        assert_equal(n0.getrawmempool(), [])
        assert_equal(units(n0.getsupplyinfo()["pot_airdrop"]), before - sum(bonus(c) for c in listed))
        assert_equal(w.claimairdrop()["coins"], 0)

        self.log.info("After the claim the coins can be spent as usual")
        w.sendtoaddress(other.getnewaddress(), 500_000)
        self.sync_mempools()
        while n0.getblockcount() < CLAIM_END:
            self.mine(min(50, CLAIM_END - n0.getblockcount()))
        assert_equal(w.claimairdrop(True)["open"], False)


if __name__ == '__main__':
    VigilumWalletTest(__file__).main()
