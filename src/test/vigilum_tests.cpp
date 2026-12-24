// Copyright (c) 2026-present The Vigilum Core developers
// Distributed under the MIT software license, see the accompanying
// file COPYING or http://www.opensource.org/licenses/mit-license.php.

#include <chainparams.h>
#include <chainparamsbase.h>
#include <common/args.h>
#include <consensus/merkle.h>
#include <pow.h>
#include <primitives/block.h>
#include <script/script.h>
#include <test/util/setup_common.h>
#include <util/chaintype.h>
#include <util/strencodings.h>

#include <boost/test/unit_test.hpp>

#include <set>

BOOST_FIXTURE_TEST_SUITE(vigilum_tests, BasicTestingSetup)

static constexpr ChainType VIGILUM_CHAINS[]{ChainType::MAIN, ChainType::TESTNET4, ChainType::REGTEST};

BOOST_AUTO_TEST_CASE(genesis_has_no_premine)
{
    std::set<uint256> hashes;
    for (const ChainType chain : VIGILUM_CHAINS) {
        const auto params{CreateChainParams(ArgsManager{}, chain)};
        const CBlock& genesis{params->GenesisBlock()};
        BOOST_REQUIRE_EQUAL(genesis.vtx.size(), 1U);
        BOOST_REQUIRE_EQUAL(genesis.vtx[0]->vout.size(), 1U);
        BOOST_CHECK_EQUAL(genesis.vtx[0]->GetValueOut(), 0);
        BOOST_CHECK(genesis.vtx[0]->vout[0].scriptPubKey.IsUnspendable());
        BOOST_CHECK(genesis.hashMerkleRoot == BlockMerkleRoot(genesis));
        BOOST_CHECK(CheckProofOfWork(genesis.GetHash(), genesis.nBits, params->GetConsensus()));
        BOOST_CHECK(genesis.GetHash() == params->GetConsensus().hashGenesisBlock);
        hashes.insert(genesis.GetHash());
    }
    BOOST_CHECK_EQUAL(hashes.size(), 3U);
}

BOOST_AUTO_TEST_CASE(network_is_separate_from_bitcoin)
{
    const std::set<std::string> bitcoin_magics{"f9beb4d9", "0b110907", "1c163f28", "0a03cf40", "fabfb5da"};
    const std::set<int> bitcoin_ports{8332, 8333, 18332, 18333, 48332, 48333, 38332, 38333, 18443, 18444};
    const std::set<std::string> bitcoin_genesis{
        "000000000019d6689c085ae165831e934ff763ae46a2a6c172b3f1b60a8ce26f",
        "00000000da84f2bafbbc53dee25a72ae507ff4914b867c565be350b0da8bf043",
        "0f9188f13cb7b2c71f2a335e3a4fc328bf5beb436012afca590b1a11466e2206"};
    std::set<std::string> magics;
    std::set<int> ports;
    for (const ChainType chain : VIGILUM_CHAINS) {
        const auto params{CreateChainParams(ArgsManager{}, chain)};
        const int rpc_port{CreateBaseChainParams(chain)->RPCPort()};
        const std::string magic{HexStr(params->MessageStart())};
        BOOST_CHECK(!bitcoin_magics.contains(magic));
        BOOST_CHECK(!bitcoin_ports.contains(params->GetDefaultPort()));
        BOOST_CHECK(!bitcoin_ports.contains(rpc_port));
        BOOST_CHECK(!bitcoin_genesis.contains(params->GetConsensus().hashGenesisBlock.ToString()));
        BOOST_CHECK(params->FixedSeeds().empty());
        magics.insert(magic);
        ports.insert(params->GetDefaultPort());
        ports.insert(rpc_port);
    }
    BOOST_CHECK_EQUAL(magics.size(), 3U);
    BOOST_CHECK_EQUAL(ports.size(), 6U);
    BOOST_CHECK_EQUAL(CreateChainParams(ArgsManager{}, ChainType::MAIN)->Bech32HRP(), "vglm");
    BOOST_CHECK_EQUAL(CreateChainParams(ArgsManager{}, ChainType::TESTNET4)->Bech32HRP(), "tvglm");
}

BOOST_AUTO_TEST_CASE(one_minute_blocks)
{
    for (const ChainType chain : {ChainType::MAIN, ChainType::TESTNET4}) {
        BOOST_CHECK_EQUAL(CreateChainParams(ArgsManager{}, chain)->GetConsensus().nPowTargetSpacing, 60);
    }
}

BOOST_AUTO_TEST_SUITE_END()
