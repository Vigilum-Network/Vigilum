// Copyright (c) 2026-present The Vigilum Core developers
// Distributed under the MIT software license, see the accompanying
// file COPYING or http://www.opensource.org/licenses/mit-license.php.

#include <arith_uint256.h>
#include <chain.h>
#include <chainparams.h>
#include <common/args.h>
#include <headerssync.h>
#include <pow.h>
#include <pow_randomx.h>
#include <primitives/block.h>
#include <randomx.h>
#include <streams.h>
#include <test/data/asert_vectors.json.h>
#include <test/util/json.h>
#include <test/util/random.h>
#include <test/util/setup_common.h>
#include <test/util/time.h>
#include <univalue.h>
#include <util/chaintype.h>
#include <util/strencodings.h>
#include <validation.h>

#include <boost/test/unit_test.hpp>

#include <cmath>
#include <deque>
#include <thread>
#include <vector>

BOOST_FIXTURE_TEST_SUITE(vigilum_pow_tests, BasicTestingSetup)

static arith_uint256 Target(uint32_t bits) { return arith_uint256{}.SetCompact(bits); }

/** Regtest with Vigilum's proof of work: about two hashes per block. */
static std::unique_ptr<const CChainParams> EasyParams()
{
    ArgsManager args;
    args.ForceSetArg("-testrandomx", "1");
    return CreateChainParams(args, ChainType::REGTEST);
}

BOOST_AUTO_TEST_CASE(asert_official_vectors)
{
    // https://download.bitcoincashnode.org/misc/data/asert/test_vectors
    size_t count{0};
    const UniValue runs{read_json(json_tests::asert_vectors)};
    BOOST_REQUIRE_EQUAL(runs.size(), 12U);
    for (const UniValue& run : runs.getValues()) {
        const uint64_t anchor_height{run[0].getInt<uint64_t>()};
        const int64_t anchor_parent_time{run[1].getInt<int64_t>()};
        const arith_uint256 ref{Target(run[2].getInt<uint32_t>())};
        for (const UniValue& row : run[3].getValues()) {
            const uint32_t bits{CalculateASERT(ref, 600, row[1].getInt<int64_t>() - anchor_parent_time, static_cast<int64_t>(row[0].getInt<uint64_t>() - anchor_height), Target(0x1d00ffff), 172800)};
            if (bits != row[2].getInt<uint32_t>()) BOOST_ERROR("wrong difficulty at height " + row[0].getValStr());
            ++count;
        }
    }
    BOOST_CHECK_EQUAL(count, 14000U);
}

BOOST_AUTO_TEST_CASE(asert_vigilum)
{
    for (const ChainType chain : {ChainType::MAIN, ChainType::TESTNET4}) {
        const auto chainparams{CreateChainParams(ArgsManager{}, chain)};
        const auto& params{chainparams->GetConsensus()};
        BOOST_CHECK(params.pow_randomx);
        BOOST_CHECK_EQUAL(params.nPowTargetSpacing, 20);
        BOOST_CHECK_EQUAL(params.asert_half_life, 3 * 60 * 60);
        BOOST_CHECK_EQUAL(params.coinbase_maturity, 720);
        BOOST_CHECK_EQUAL(params.max_reorg_depth, 180);
        BOOST_CHECK_EQUAL(params.max_future_block_time, 600);
        BOOST_CHECK(!params.fPowAllowMinDifficultyBlocks);
        const uint32_t limit{UintToArith256(params.powLimit).GetCompact()};
        const int64_t start{1'800'000'000};
        // Block 1 has the starting difficulty, however long after the genesis block it comes.
        BOOST_CHECK_EQUAL(GetNextWorkASERT(params, 0, start - 1'000'000, 0), params.asert_start_bits);
        // On schedule nothing changes.
        for (const int h : {1, 2, 1000, 56'803'680}) {
            BOOST_CHECK_EQUAL(GetNextWorkASERT(params, h, start + (h - 1) * int64_t{20}, start), params.asert_start_bits);
        }
        // Three hours ahead of schedule is twice as hard, six hours four times.
        for (int n{1}; n < 40; ++n) {
            const auto bits{GetNextWorkASERT(params, 1 + 540 * n, start, start)};
            BOOST_CHECK_EQUAL(bits, arith_uint256(Target(params.asert_start_bits) >> n).GetCompact());
        }
        // Behind schedule it becomes easier again, but never easier than the limit.
        BOOST_CHECK_EQUAL(GetNextWorkASERT(params, 1 + 1080, start + 540 * 20, start), arith_uint256(Target(params.asert_start_bits) >> 1).GetCompact());
        BOOST_CHECK_EQUAL(GetNextWorkASERT(params, 2, start + 365 * 24 * 3600, start), limit);
        BOOST_CHECK_EQUAL(GetNextWorkASERT(params, 2, std::numeric_limits<uint32_t>::max(), 0), limit);
        // The hardest possible target is 1, never 0.
        BOOST_CHECK_EQUAL(GetNextWorkASERT(params, 56'803'680, start, start), arith_uint256{1}.GetCompact());
    }
}

BOOST_AUTO_TEST_CASE(asert_precision)
{
    // Compare with floating point, also for targets where the reference implementation would overflow.
    for (const uint32_t limit_bits : {0x1d00ffffU, 0x1f00ffffU, 0x200fffffU, 0x207fffffU}) {
        const arith_uint256 limit{Target(limit_bits)};
        double worst{0};
        for (int i{0}; i < 20000; ++i) {
            const arith_uint256 ref{Target(arith_uint256(limit >> m_rng.randrange(60)).GetCompact())};
            const int64_t height{m_rng.randrange<int64_t>(3000)};
            const int64_t time{height * 20 + m_rng.randrange<int64_t>(400'000) - 200'000};
            const double expected{std::min(ref.getdouble() * std::exp2((time - 20.0 * (height + 1)) / 10800), limit.getdouble())};
            const double result{Target(CalculateASERT(ref, 20, time, height, limit, 10800)).getdouble()};
            worst = std::max(worst, std::abs(result / expected - 1));
        }
        BOOST_CHECK_LT(worst, 0.0003);
    }
}

BOOST_AUTO_TEST_CASE(randomx_fixed_values)
{
    // If one of these values changes, the network splits.
    BOOST_CHECK_EQUAL(HexStr(GetRandomXKey(2973)), "519daa7344f5bb0e98c563fc7280d8bbc3de142737db3682fa32a64b826c20be");
    const auto testnet{CreateChainParams(ArgsManager{}, ChainType::TESTNET4)};
    // The first block of a network must have proof of work too, whatever block that is.
    BOOST_CHECK(UintToArith256(GetRandomXHash(testnet->GenesisBlock())) <= UintToArith256(testnet->GetConsensus().powLimit));
    // A block that never changes: the first one of the private testnet of 25 December 2026.
    CBlockHeader genesis;
    genesis.nVersion = 1;
    genesis.hashMerkleRoot = uint256{"dc762530f73ec4bcd07b3cfbae0bab9627e7d73bfb2a0af98b32b7de38fad248"};
    genesis.nTime = 1798153200;
    genesis.nBits = 0x200fffff;
    genesis.nNonce = 28;
    BOOST_CHECK_EQUAL(genesis.GetHash().ToString(), "4d6a40cef9f82c48a5c9b7b5d89e9b951813e5633f54e8e3931e4402fc9e9478");
    BOOST_CHECK_EQUAL(GetRandomXEpoch(genesis), 2973);
    BOOST_CHECK_EQUAL(GetRandomXHash(genesis).ToString(), "0539ebe93381cb8ee4448722c02bc0d6c6a2e9d93c87cc0682ff32065eb7d494");
    BOOST_CHECK(GetRandomXHash(genesis) != genesis.GetHash());

    // The key changes at the first second of a new week.
    CBlockHeader last{genesis}, first{genesis};
    last.nTime = 2974 * RANDOMX_KEY_SECONDS - 1;
    first.nTime = 2974 * RANDOMX_KEY_SECONDS;
    BOOST_CHECK_EQUAL(GetRandomXEpoch(last), 2973);
    BOOST_CHECK_EQUAL(GetRandomXEpoch(first), 2974);
    BOOST_CHECK(GetRandomXKey(2973) != GetRandomXKey(2974));

    // The slow interpreter, without generated code or special processor instructions, must agree.
    const uint256 key{GetRandomXKey(2973)};
    randomx_cache* cache{randomx_alloc_cache(RANDOMX_FLAG_V2)};
    BOOST_REQUIRE(cache);
    randomx_init_cache(cache, key.data(), key.size());
    randomx_vm* vm{randomx_create_vm(RANDOMX_FLAG_V2, cache, nullptr)};
    BOOST_REQUIRE(vm);
    for (int i{0}; i < 5; ++i) {
        CBlockHeader header{genesis};
        header.nNonce = m_rng.rand32();
        DataStream stream;
        stream << header;
        BOOST_CHECK_EQUAL(stream.size(), 80U);
        uint256 hash;
        randomx_calculate_hash(vm, stream.data(), stream.size(), hash.data());
        BOOST_CHECK_EQUAL(hash.ToString(), GetRandomXHash(header).ToString());
    }
    randomx_destroy_vm(vm);
    randomx_release_cache(cache);
}

BOOST_AUTO_TEST_CASE(randomx_threads)
{
    // Several threads that use three keys at once. Only two are kept, so keys are dropped while in use.
    std::vector<CBlockHeader> headers(12);
    std::vector<uint256> expected, result(headers.size());
    for (size_t i{0}; i < headers.size(); ++i) {
        headers[i].nTime = 1'800'000'000 + (i % 3) * RANDOMX_KEY_SECONDS;
        headers[i].nNonce = i;
    }
    for (const auto& header : headers) expected.push_back(GetRandomXHash(header));
    std::vector<std::thread> threads;
    for (size_t t{0}; t < 3; ++t) {
        threads.emplace_back([&, t] { for (size_t i{t}; i < headers.size(); i += 3) result[i] = GetRandomXHash(headers[i]); });
    }
    for (auto& thread : threads) thread.join();
    BOOST_CHECK(result == expected);
}

BOOST_AUTO_TEST_CASE(proof_of_work_check)
{
    const auto testnet{CreateChainParams(ArgsManager{}, ChainType::TESTNET4)};
    const auto& params{testnet->GetConsensus()};
    CBlockHeader header{testnet->GenesisBlock()};
    BOOST_CHECK(CheckProofOfWork(header, params));
    BOOST_CHECK(CheckProofOfWork(header, params)); // from memory
    // The result must follow the RandomX hash, and not the block ID.
    int valid{0};
    for (header.nNonce = 1000; header.nNonce < 1060; ++header.nNonce) {
        const bool expected{UintToArith256(GetRandomXHash(header)) <= Target(header.nBits)};
        BOOST_CHECK_EQUAL(CheckProofOfWork(header, params), expected);
        valid += expected;
    }
    BOOST_CHECK_LT(valid, 30);
    // Impossible or too easy difficulties are refused without hashing.
    header = testnet->GenesisBlock();
    for (const uint32_t bits : {0U, 0x00800000U, 0x201fffffU, 0x207fffffU, 0xff123456U}) {
        header.nBits = bits;
        BOOST_CHECK(!CheckProofOfWork(header, params));
    }
    // The inherited regtest rules still use SHA-256d.
    const auto regtest{CreateChainParams(ArgsManager{}, ChainType::REGTEST)};
    BOOST_CHECK(!regtest->GetConsensus().pow_randomx);
    BOOST_CHECK(CheckProofOfWork(regtest->GenesisBlock(), regtest->GetConsensus()));
}

BOOST_AUTO_TEST_CASE(batch_check)
{
    const auto chainparams{EasyParams()};
    const auto& params{chainparams->GetConsensus()};
    // The key changes in the middle of the batch.
    std::vector<CBlockHeader> headers(24);
    for (size_t i{0}; i < headers.size(); ++i) {
        headers[i].nBits = params.asert_start_bits;
        headers[i].nTime = 2980 * RANDOMX_KEY_SECONDS + (int64_t(i) - 13) * 60;
        uint64_t tries{1000};
        BOOST_REQUIRE(MineRandomX(headers[i], params, tries, [] { return false; }));
        BOOST_CHECK_LT(tries, 1000U);
    }
    BOOST_CHECK(HasValidProofOfWork(headers, params));
    BOOST_CHECK(HasValidProofOfWork({}, params));
    for (const size_t bad : {0, 1, 12, 13, 14, 23}) {
        auto copy{headers};
        while (UintToArith256(GetRandomXHash(copy[bad])) <= Target(copy[bad].nBits)) ++copy[bad].nNonce;
        BOOST_CHECK(!HasValidProofOfWork(copy, params));
    }
    uint64_t tries{0};
    CBlockHeader header{headers[0]};
    BOOST_CHECK(!MineRandomX(header, params, tries, [] { return false; }));
    tries = 1000;
    BOOST_CHECK(!MineRandomX(header, params, tries, [] { return true; }));
}

BOOST_AUTO_TEST_CASE(headers_sync_checks_difficulty)
{
    // During the first sync of a new node, before headers are stored, every difficulty must be exact.
    const auto chainparams{CreateChainParams(ArgsManager{}, ChainType::TESTNET4)};
    const auto& params{chainparams->GetConsensus()};
    CBlockIndex genesis{chainparams->GenesisBlock()};
    const uint256 genesis_hash{chainparams->GenesisBlock().GetHash()};
    FakeNodeClock clock{std::chrono::seconds{genesis.nTime + 400'000}};
    genesis.phashBlock = &genesis_hash;
    genesis.nChainWork = GetBlockProof(genesis);

    std::vector<CBlockHeader> headers(500);
    std::deque<CBlockIndex> index;
    std::deque<uint256> hashes;
    uint256 prev{genesis_hash};
    for (size_t i{0}; i < headers.size(); ++i) {
        auto& header{headers[i]};
        header.hashPrevBlock = prev;
        // Blocks come too fast, so the difficulty rises, they are irregular, and there is a gap of two days.
        header.nTime = genesis.nTime + i * 5 + m_rng.randrange(300) + (i > 300 ? 172'800 : 0);
        header.nBits = GetNextWorkRequired(i ? &index.back() : &genesis, &header, params);
        prev = header.GetHash();
        auto& entry{index.emplace_back(header)};
        entry.phashBlock = &hashes.emplace_back(prev);
        entry.nHeight = i + 1;
        entry.pprev = i ? &index[i - 1] : &genesis;
        entry.BuildSkip();
    }
    BOOST_CHECK(headers[299].nBits != headers[0].nBits && headers[400].nBits != headers[299].nBits);
    const HeadersSyncParams sync_params{.commitment_period = 50, .redownload_buffer_size = 100};
    arith_uint256 work{genesis.nChainWork};
    for (const auto& header : headers) work += GetBlockProof(header);
    const auto sync{[&](const std::vector<CBlockHeader>& first, const std::vector<CBlockHeader>& second) {
        HeadersSyncState state{0, params, sync_params, genesis, work};
        size_t accepted{0};
        auto r{state.ProcessNextHeaders(first, true)};
        if (r.success && r.request_more) {
            for (size_t i{0}; i < second.size() && r.success; i += 125) {
                r = state.ProcessNextHeaders(std::span{second}.subspan(i, 125), true);
                accepted += r.pow_validated_headers.size();
            }
        }
        return accepted;
    }};
    BOOST_CHECK_EQUAL(sync(headers, headers), 500U);
    for (const size_t bad : {0, 1, 250, 301, 499}) {
        auto fake{headers};
        fake[bad].nBits -= 1; // slightly harder than the rules say
        for (size_t i{bad + 1}; i < fake.size(); ++i) fake[i].hashPrevBlock = fake[i - 1].GetHash();
        BOOST_CHECK_EQUAL(sync(fake, fake), 0U);
        BOOST_CHECK_LT(sync(headers, fake), 500U);
    }

    // Also when the sync starts at a block that we already know.
    const CBlockIndex& start{index[199]};
    for (const bool good : {true, false}) {
        HeadersSyncState state{0, params, sync_params, start, work};
        std::vector<CBlockHeader> rest{headers.begin() + 200, headers.end()};
        if (!good) rest[0].nBits -= 1;
        BOOST_CHECK_EQUAL(state.ProcessNextHeaders(std::span{rest}.first(1), true).success, good);
    }
}

BOOST_AUTO_TEST_SUITE_END()
