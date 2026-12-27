#!/usr/bin/env bash
# Copyright (c) 2026-present The Vigilum Core developers
# Distributed under the MIT software license, see the accompanying
# file COPYING or http://www.opensource.org/licenses/mit-license.php.
#
# Give the testnet a new first block: a new, empty chain. It changes the source; build everything again after it.
#   new-genesis.sh <text in the block, for example a headline of today> [folder of a build, for RandomX]
# The time in the block is now. Everybody can see in the text that nobody mined before that day.
export LC_ALL=C.UTF-8
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
TEXT="${1:?the text in the block}" BUILD="${2:-$ROOT/build}"
TMP="$(mktemp -d)"
trap 'rm -r "$TMP"' EXIT
[ -f "$BUILD/src/randomx/librandomx.a" ] || { echo "Build Vigilum first: librandomx.a is missing in $BUILD"; exit 1; }

cat > "$TMP/search.cpp" <<'C'
// Find the first nonce that is good enough, from the one in the header. Arguments: the header, the key and the limit, in hex.
#include <randomx.h>
#include <cstdio>
#include <cstring>
#include <string>
#include <vector>
static std::vector<unsigned char> Hex(const std::string& s)
{
    std::vector<unsigned char> bytes;
    for (size_t i = 0; i < s.size(); i += 2) bytes.push_back(std::stoi(s.substr(i, 2), nullptr, 16));
    return bytes;
}
int main(int argc, char** argv)
{
    if (argc != 4) return 1;
    auto header = Hex(argv[1]), key = Hex(argv[2]), limit = Hex(argv[3]);
    if (header.size() != 80 || key.size() != 32 || limit.size() != 32) return 1;
    auto* cache = randomx_alloc_cache(RANDOMX_FLAG_V2);
    if (!cache) return 1;
    randomx_init_cache(cache, key.data(), key.size());
    auto* vm = randomx_create_vm(RANDOMX_FLAG_V2, cache, nullptr);
    if (!vm) return 1;
    unsigned nonce;
    std::memcpy(&nonce, &header[76], 4);
    for (const unsigned end = nonce + 1000000; nonce < end; ++nonce) {
        std::memcpy(&header[76], &nonce, 4);
        unsigned char hash[32], big[32];
        randomx_calculate_hash(vm, header.data(), header.size(), hash);
        for (int i = 0; i < 32; ++i) big[i] = hash[31 - i];
        if (std::memcmp(big, limit.data(), 32) > 0) continue;
        std::printf("%u\n", nonce);
        return 0;
    }
    return 1;
}
C
g++ -O2 "$TMP/search.cpp" -I"$ROOT/src/randomx/src" "$BUILD/src/randomx/librandomx.a" -lpthread -o "$TMP/search"

python3 - "$ROOT" "$TEXT" "$TMP/search" <<'P'
import hashlib, re, struct, subprocess, sys, time
from pathlib import Path
root, text, search = Path(sys.argv[1]), sys.argv[2], sys.argv[3]
sys.path.insert(0, str(root / "test/functional"))
from test_framework.messages import CBlock, COutPoint, CTransaction, CTxIn, CTxOut

if not (text.isascii() and text.isprintable() and 20 <= len(text) <= 90) or re.search(r'["\\]', text):
    sys.exit("The text must be 20 to 90 plain characters, without \" and \\.")

def block(text, when, nonce, bits):
    tx = CTransaction()
    tx.version = 1
    message = text.encode()
    size = bytes([len(message)]) if len(message) < 76 else bytes([76, len(message)])
    tx.vin = [CTxIn(COutPoint(0, 0xffffffff), bytes.fromhex("04ffff001d0104") + size + message, 0xffffffff)]
    tx.vout = [CTxOut(0, bytes([0x6a]))] # nobody can spend it
    b = CBlock()
    b.nVersion, b.hashPrevBlock, b.nTime, b.nBits, b.nNonce, b.vtx = 1, 0, when, bits, nonce, [tx]
    b.hashMerkleRoot = b.calc_merkle_root()
    return b

params = root / "src/kernel/chainparams.cpp"
source = params.read_text()
pattern = re.compile(r'(class CTestNet4Params .*?CreateVigilumGenesisBlock\()"([^"]*)", (\d+), (\d+), (0x[0-9a-f]{8})(\);.*?hashGenesisBlock == uint256\{")([0-9a-f]{64})("\}\);.*?hashMerkleRoot == uint256\{")([0-9a-f]{64})("\}\);)', re.S)
found = pattern.search(source)
if not found:
    sys.exit("The first block of the testnet is not where it should be in chainparams.cpp.")
_, old_text, old_time, old_nonce, bits, _, old_hash, _, old_root, _ = found.groups()
bits = int(bits, 16)

# First make the block that is there now again: then this calculates in the same way as the node.
old = block(old_text, int(old_time), int(old_nonce), bits)
assert (old.hash_hex, f"{old.hashMerkleRoot:064x}") == (old_hash, old_root), "this does not calculate like the node"
limit = f"{(bits & 0x7fffff) << 8 * ((bits >> 24) - 3):064x}"
def find(b):
    """The key of RandomX changes every week, see pow_randomx.cpp."""
    label = b"Vigilum RandomX key"
    key = hashlib.sha256(bytes([len(label)]) + label + struct.pack("<q", b.nTime // (7 * 86400))).hexdigest()
    return int(subprocess.run([search, b.serialize()[:80].hex(), key, limit], check=True, capture_output=True, text=True).stdout)
assert find(old) == int(old_nonce), "the proof of work of the block that is there is not what this calculates"

when = int(time.time())
nonce = find(block(text, when, 0, bits))
new = block(text, when, nonce, bits)
new_hash, new_root = new.hash_hex, f"{new.hashMerkleRoot:064x}"
source = source[:found.start()] + pattern.sub(lambda m: f'{m[1]}"{text}", {when}, {nonce}, {m[5]}{m[6]}{new_hash}{m[8]}{new_root}{m[10]}', found.group(0)) + source[found.end():]
params.write_text(source)
for name in ("test/functional/data/util/getchainparams-testnet4.json", "test/functional/feature_vigilum_network.py"):
    file = root / name
    content = file.read_text()
    assert content.count(old_hash) == 1, name
    file.write_text(content.replace(old_hash, new_hash))
print(f"Text:  {text}\nTime:  {when}\nNonce: {nonce}\nHash:  {new_hash}\nThe block before: {old_hash}")
P
echo "Now build everything again, and run the tests."
