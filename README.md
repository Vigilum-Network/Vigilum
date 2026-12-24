Vigilum Core (VGLM), "the Arctic chain"
=======================================

Vigilum is a proof-of-work blockchain in development. It is a code fork of
[Bitcoin Core](https://github.com/bitcoin/bitcoin) 32.1 with its own network and
its own genesis block. No Bitcoin balances are carried over and there is no premine.

> **Vigilum has not been audited.** Mainnet is not live, and the software refuses
> to start on it. Coins on the test networks have no value.

Status
------

Phase 1 of 6: own network parameters and genesis blocks on a local testnet.

| Part | Now | Planned |
|---|---|---|
| Mining | SHA-256 (inherited) | RandomX, phase 3 |
| Difficulty | Bitcoin's rule, once a day (testnet: hourly) | ASERT every block, phase 3 |
| Issuance | Bitcoin's schedule (inherited) | 54,000,000 VGLM over 54 years, phase 2 |
| Signatures | ECDSA/Schnorr (inherited, **not quantum-safe**) | ML-DSA-44 only, phase 4 |

The design and all decisions are in [doc/vigilum/00-ontwerp.md](doc/vigilum/00-ontwerp.md) (Dutch).

| Network | Option | P2P port | RPC port | Address prefix |
|---|---|---:|---:|---|
| Mainnet (blocked) | none | 5454 | 5453 | `vglm1` |
| Testnet | `-testnet4` | 15454 | 15453 | `tvglm1` |
| Regtest (developers) | `-regtest` | 25454 | 25453 | `bcrt1` until phase 4 |

Build and try it (Ubuntu 24.04)
-------------------------------

    sudo apt install build-essential cmake ninja-build pkgconf python3 python3-zmq ccache libevent-dev libboost-dev libsqlite3-dev
    cmake -B build -GNinja -DENABLE_IPC=OFF
    cmake --build build -j4
    contrib/vigilum/local-testnet.sh start
    contrib/vigilum/local-testnet.sh mine 101
    contrib/vigilum/local-testnet.sh send 5
    contrib/vigilum/local-testnet.sh stop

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
