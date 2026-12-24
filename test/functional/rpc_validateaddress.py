#!/usr/bin/env python3
# Copyright (c) 2023-present The Bitcoin Core developers
# Distributed under the MIT software license, see the accompanying
# file COPYING or http://www.opensource.org/licenses/mit-license.php.
"""Test validateaddress for main chain"""

from test_framework.test_framework import BitcoinTestFramework

from test_framework.util import assert_equal

# Upstream's (BIP173/BIP350) cases for "bc", carried over to "tvglm" with the same errors.
INVALID_DATA = [
    (
        "tc1qw508d6qejxtdg4y5r3zarvary0c5xw7kg3g4ty",
        "Invalid or unsupported Segwit (Bech32) or Base58 encoding.",
        [],
    ),
    (
        "tvglm1qw508d6qejxtdg4y5r3zarvary0c5xw7k5f02af",
        "Invalid Bech32 checksum",
        [44],
    ),
    (
        "TVGLM13W508D6QEJXTDG4Y5R3ZARVARY0C5XW7KTMF4LH",
        "Version 1+ witness address must use Bech32m checksum",
        [],
    ),
    (
        "tvglm1rw5xw8lcf",
        "Version 1+ witness address must use Bech32m checksum",
        [],
    ),
    (
        "tvglm10w508d6qejxtdg4y5r3zarvary0c5xw7kw508d6qejxtdg4y5r3zarvary0c5xw7kw5rx8llr",
        "Version 1+ witness address must use Bech32m checksum",
        [],
    ),
    (
        "TVGLM1QR508D6QEJXTDG4Y5R3ZARVARYVFDECR5",
        "Invalid Bech32 v0 address program size (16 bytes), per BIP141",
        [],
    ),
    (
        "tb1qrp33g0q5c5txsp9arysrx4k6zdkfs4nce4xj0gdcccefvpysxf3q0sL5k7",
        "Invalid or unsupported Segwit (Bech32) or Base58 encoding.",
        [],
    ),
    (
        "TVGLM1QW508D6QEJXTDG4Y5R3ZARVARY0C5XW7KV8F3t4",
        "Invalid character or mixed case",
        [43],
    ),
    (
        "tvglm1zw508d6qejxtdg4y5r3zarvaryvqld9afm",
        "Version 1+ witness address must use Bech32m checksum",
        [],
    ),
    (
        "tb1qrp33g0q5c5txsp9arysrx4k6zdkfs4nce4xj0gdcccefvpysxf3pjxtptv",
        "Invalid or unsupported Segwit (Bech32) or Base58 encoding.",
        [],
    ),
    (
        "tvglm1mtxrpj",
        "Empty Bech32 data section",
        [],
    ),
    (
        "tc1p0xlxvlhemja6c4dqv22uapctqupfhlxm9h8z3k2e72q4k9hcz7vq5zuyut",
        "Invalid or unsupported Segwit (Bech32) or Base58 encoding.",
        [],
    ),
    (
        "tvglm1p0xlxvlhemja6c4dqv22uapctqupfhlxm9h8z3k2e72q4k9hcz7vqaqldku",
        "Version 1+ witness address must use Bech32m checksum",
        [],
    ),
    (
        "tb1z0xlxvlhemja6c4dqv22uapctqupfhlxm9h8z3k2e72q4k9hcz7vqglt7rf",
        "Invalid or unsupported Segwit (Bech32) or Base58 encoding.",
        [],
    ),
    (
        "TVGLM1S0XLXVLHEMJA6C4DQV22UAPCTQUPFHLXM9H8Z3K2E72Q4K9HCZ7VQ7L427W",
        "Version 1+ witness address must use Bech32m checksum",
        [],
    ),
    (
        "tvglm1qw508d6qejxtdg4y5r3zarvary0c5xw7kp4lxc2",
        "Version 0 witness address must use Bech32 checksum",
        [],
    ),
    (
        "tb1q0xlxvlhemja6c4dqv22uapctqupfhlxm9h8z3k2e72q4k9hcz7vq24jc47",
        "Invalid or unsupported Segwit (Bech32) or Base58 encoding.",
        [],
    ),
    (
        "tvglm1p38j9r5y49hruaue7wxjce0updqjuyyx0kh56v8s25huc6995vvpql3jow4",
        "Invalid Base 32 character",
        [62],
    ),
    (
        "TVGLM130XLXVLHEMJA6C4DQV22UAPCTQUPFHLXM9H8Z3K2E72Q4K9HCZ7VQ5G4RXJ",
        "Invalid Bech32 address witness version",
        [],
    ),
    (
        "tvglm1pw5hk95xj",
        "Invalid Bech32 address program size (1 byte)",
        [],
    ),
    (
        "tvglm1p0xlxvlhemja6c4dqv22uapctqupfhlxm9h8z3k2e72q4k9hcz7v8n0nx0muaewav253mak8q",
        "Invalid Bech32 address program size (41 bytes)",
        [],
    ),
    (
        "TVGLM1QR508D6QEJXTDG4Y5R3ZARVARYVFDECR5",
        "Invalid Bech32 v0 address program size (16 bytes), per BIP141",
        [],
    ),
    (
        "tb1p0xlxvlhemja6c4dqv22uapctqupfhlxm9h8z3k2e72q4k9hcz7vq47Zagq",
        "Invalid or unsupported Segwit (Bech32) or Base58 encoding.",
        [],
    ),
    (
        "tvglm1p0xlxvlhemja6c4dqv22uapctqupfhlxm9h8z3k2e72q4k9hcz7v07q9pm5jv",
        "Invalid padding in Bech32 data section",
        [],
    ),
    (
        "tb1p0xlxvlhemja6c4dqv22uapctqupfhlxm9h8z3k2e72q4k9hcz7vpggkg4j",
        "Invalid or unsupported Segwit (Bech32) or Base58 encoding.",
        [],
    ),
    (
        "tvglm1mtxrpj",
        "Empty Bech32 data section",
        [],
    ),
]
# Correct in Bitcoin, but these types of address do not exist in Vigilum.
OLD_TYPES = [
    (
        "TVGLM1QW508D6QEJXTDG4Y5R3ZARVARY0C5XW7K5F02AG",
        "0014751e76e8199196d454941c45d1b3a323f1433bd6",
    ),
    (
        "tvglm1pw508d6qejxtdg4y5r3zarvary0c5xw7kw508d6qejxtdg4y5r3zarvary0c5xw7k60l6ld",
        "5128751e76e8199196d454941c45d1b3a323f1433bd6751e76e8199196d454941c45d1b3a323f1433bd6",
    ),
    (
        "TVGLM1SW50QZGJFT9",
        "6002751e",
    ),
    (
        "tvglm1zw508d6qejxtdg4y5r3zarvaryv3vht79",
        "5210751e76e8199196d454941c45d1b3a323",
    ),
    (
        "tvglm1pqqqqp399et2xygdj5xreqhjjvcmzhxw4aywxecjdzew6hylgvses5n605x",
        "5120000000c4a5cad46221b2a187905e5266362b99d5e91c6ce24d165dab93e86433",
    ),
    (
        "tvglm1p0xlxvlhemja6c4dqv22uapctqupfhlxm9h8z3k2e72q4k9hcz7vqgu0pn7",
        "512079be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798",
    ),
    (
        "tvglm1pfees6xddh7",
        "51024e73",
    ),
]
VALID_DATA = [
    (
        "tvglm1qrp33g0q5c5txsp9arysrx4k6zdkfs4nce4xj0gdcccefvpysxf3qjjjgdq",
        "00201863143c14c5166804bd19203356da136c985678cd4d27a1b8c6329604903262",
    ),
    (
        "tvglm1qqqqqp399et2xygdj5xreqhjjvcmzhxw4aywxecjdzew6hylgvses7y6xv6",
        "0020000000c4a5cad46221b2a187905e5266362b99d5e91c6ce24d165dab93e86433",
    ),
]


class ValidateAddressTest(BitcoinTestFramework):
    def set_test_params(self):
        self.setup_clean_chain = True
        self.chain = "testnet4"
        self.num_nodes = 1
        self.extra_args = [["-prune=899"]] * self.num_nodes

    def check_valid(self, addr, spk):
        info = self.nodes[0].validateaddress(addr)
        assert_equal(info["isvalid"], True)
        assert_equal(info["scriptPubKey"], spk)
        assert "error" not in info
        assert "error_locations" not in info

    def check_invalid(self, addr, error_str, error_locations):
        res = self.nodes[0].validateaddress(addr)
        assert_equal(res["isvalid"], False)
        assert_equal(res["error"], error_str)
        assert_equal(res["error_locations"], error_locations)

    def test_validateaddress(self):
        for (addr, error, locs) in INVALID_DATA:
            self.check_invalid(addr, error, locs)
        for (addr, _) in OLD_TYPES:
            self.check_invalid(addr, "Not a Vigilum address: this type of address is not quantum-safe", [])
        for (addr, spk) in VALID_DATA:
            self.check_valid(addr, spk)

    def run_test(self):
        self.test_validateaddress()


if __name__ == "__main__":
    ValidateAddressTest(__file__).main()
