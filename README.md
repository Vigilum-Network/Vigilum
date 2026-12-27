Vigilum Core (VGLM), "the Arctic chain"
=======================================

Vigilum is a proof-of-work blockchain in development. It is a code fork of
[Bitcoin Core](https://github.com/bitcoin/bitcoin) 32.1 with its own network and
its own genesis block. No Bitcoin balances are carried over and there is no premine.

> **Vigilum has not been audited.** Mainnet is not live, and the software refuses
> to start on it. Coins on the test networks have no value.

Status
------

The public testnet started on 27 December 2026. It has its own network, issuance, fee pot, RandomX mining, quantum-safe signatures, a wallet for the command line and one for the browser, tokens, pools with swaps, and binding votes. It was tested with many nodes, full blocks, fuzzing and attacks on closed networks. The testnet can be restarted; its coins have no value.

- Website, explorer and downloads: https://vigilum.network
- Swap site: https://arcticowl.vigilum.network
- The downloads are signed. The fingerprint of the key is `SHA256:uEPZ6tCkRhvdPsyP21HBzl7TmvvKSEyI1CX4cwZNF2g`; the page to join says how to check it.

| Part | Now | Planned |
|---|---|---|
| Mining | RandomX v2 on CPUs, with Vigilum's own configuration (**v2 has no known independent audit**) | 64-bit phones |
| Difficulty | ASERT, adjusted at every block, 3 hours half-life | done |
| Attacks | At most 180 blocks reorg, 720 blocks maturity, 10 minutes clock tolerance. **A small chain stays vulnerable to 51% attacks** | the public testnet shows how it goes |
| Simple miner | `vigilum-miner`, see [03-minen.md](doc/vigilum/03-minen.md) | signed Windows version |
| Browser extension | see [04-extensie.md](doc/vigilum/04-extensie.md), tested in Chrome, Edge and Firefox | in browser stores |
| Website and explorer | [contrib/vigilum/web](contrib/vigilum/web), on https://vigilum.network | done |
| Blocks | One every 20 seconds on average, at most 1.33 MB | the public testnet shows how it goes |
| Tokens | Anyone can launch a token with a fixed supply; see [05-dex.md](doc/vigilum/05-dex.md) | done, with pools and swaps in the chain |
| Issuance | Exactly 54,000,000 VGLM over 54 years, 4% less each year | done |
| Fees | Mandatory minimum locked in the fee pot, tip to the miner; paid out in years 55-108 | done |
| Airdrop | Claims in years 55-59, with `claimairdrop` in the wallet | done |
| Signatures | ML-DSA-44 only, from block 0, with mldsa-native 2.1.0 (**no known independent audit**). ECDSA and Schnorr are invalid | done |
| Wallet | Command line: one type of address, 24 recovery words, encryption | mobile app |

The design and all decisions are in [doc/vigilum/00-ontwerp.md](doc/vigilum/00-ontwerp.md), and the wallet guide is
[doc/vigilum/01-wallet.md](doc/vigilum/01-wallet.md). How to test and fuzz is in
[doc/vigilum/02-testen.md](doc/vigilum/02-testen.md) (all in Dutch).

| Network | Option | P2P port | RPC port | Address prefix |
|---|---|---:|---:|---|
| Mainnet (blocked) | none | 5454 | 5453 | `vglm1` |
| Testnet | `-testnet4` | 15454 | 15453 | `tvglm1` |
| Regtest (developers) | `-regtest` | 25454 | 25453 | `bcrt1` |

Build and try it (Ubuntu 24.04)
-------------------------------

    sudo apt install build-essential cmake ninja-build pkgconf python3 python3-zmq ccache libevent-dev libboost-dev libsqlite3-dev
    cmake -B build -GNinja -DENABLE_IPC=OFF
    cmake --build build -j4
    contrib/vigilum/local-testnet.sh start
    contrib/vigilum/local-testnet.sh mine 241
    contrib/vigilum/local-testnet.sh send 1
    contrib/vigilum/local-testnet.sh stop

`vigilum-cli getsupplyinfo` shows how many coins exist and what the fee pot holds. The money
rules are in [src/consensus/issuance.h](src/consensus/issuance.h).

On regtest, Bitcoin's reward schedule is the default, because the inherited tests need it. Add
`-testblocksperyear=10` to use Vigilum's rules with very short years. In the same way,
`-testrandomx` turns on RandomX, ASERT and the protection against attacks, and `-testmldsa` turns
on ML-DSA-44 signatures and turns off everything from Bitcoin that is not quantum-safe.

A node needs 256 to 512 MB of memory for RandomX, on top of what Bitcoin Core uses. See
[src/randomx/README-VIGILUM.md](src/randomx/README-VIGILUM.md) for the exact version. The signature
library is described in [src/mldsa-native/README-VIGILUM.md](src/mldsa-native/README-VIGILUM.md).

Tests
-----

    ctest --test-dir build -j4
    build/test/functional/test_runner.py -j6

Three inherited tests are skipped on purpose: `feature_signet.py` and `tool_signet_miner.py`
(Vigilum has no signet) and `mining_mainnet.py` (it replays Bitcoin mainnet blocks).

License
-------

MIT, see [COPYING](COPYING). Most of this code was written by the Bitcoin Core
developers. They are not involved in Vigilum and do not endorse it.
