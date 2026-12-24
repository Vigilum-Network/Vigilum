// Copyright (c) 2009-2010 Satoshi Nakamoto
// Copyright (c) 2009-present The Bitcoin Core developers
// Distributed under the MIT software license, see the accompanying
// file COPYING or http://www.opensource.org/licenses/mit-license.php.

#include <pow.h>

#include <pow_randomx.h>

#include <arith_uint256.h>
#include <chain.h>
#include <primitives/block.h>
#include <uint256.h>
#include <util/check.h>

#include <common/system.h>
#include <cuckoocache.h>
#include <sync.h>
#include <atomic>
#include <shared_mutex>
#include <thread>
#include <vector>

unsigned int GetNextWorkRequired(const CBlockIndex* pindexLast, const CBlockHeader *pblock, const Consensus::Params& params)
{
    assert(pindexLast != nullptr);
    if (params.asert_half_life > 0) {
        const CBlockIndex* anchor{pindexLast->nHeight > 0 ? pindexLast->GetAncestor(1) : pindexLast};
        return GetNextWorkASERT(params, pindexLast->nHeight, pindexLast->GetBlockTime(), Assert(anchor)->GetBlockTime());
    }
    unsigned int nProofOfWorkLimit = UintToArith256(params.powLimit).GetCompact();

    // Only change once per difficulty adjustment interval
    if ((pindexLast->nHeight+1) % params.DifficultyAdjustmentInterval() != 0)
    {
        if (params.fPowAllowMinDifficultyBlocks)
        {
            // Special difficulty rule for testnet:
            // If the new block's timestamp is more than 2* 10 minutes
            // then it MUST be a min-difficulty block.
            if (pblock->GetBlockTime() > pindexLast->GetBlockTime() + params.nPowTargetSpacing*2)
                return nProofOfWorkLimit;
            else
            {
                // Return the last non-special-min-difficulty-rules-block
                const CBlockIndex* pindex = pindexLast;
                while (pindex->pprev && pindex->nHeight % params.DifficultyAdjustmentInterval() != 0 && pindex->nBits == nProofOfWorkLimit)
                    pindex = pindex->pprev;
                return pindex->nBits;
            }
        }
        return pindexLast->nBits;
    }

    // Go back by what we want to be 14 days worth of blocks
    int nHeightFirst = pindexLast->nHeight - (params.DifficultyAdjustmentInterval()-1);
    assert(nHeightFirst >= 0);
    const CBlockIndex* pindexFirst = pindexLast->GetAncestor(nHeightFirst);
    assert(pindexFirst);

    return CalculateNextWorkRequired(pindexLast, pindexFirst->GetBlockTime(), params);
}

unsigned int CalculateNextWorkRequired(const CBlockIndex* pindexLast, int64_t nFirstBlockTime, const Consensus::Params& params)
{
    if (params.fPowNoRetargeting)
        return pindexLast->nBits;

    // Limit adjustment step
    int64_t nActualTimespan = pindexLast->GetBlockTime() - nFirstBlockTime;
    if (nActualTimespan < params.nPowTargetTimespan/4)
        nActualTimespan = params.nPowTargetTimespan/4;
    if (nActualTimespan > params.nPowTargetTimespan*4)
        nActualTimespan = params.nPowTargetTimespan*4;

    // Retarget
    const arith_uint256 bnPowLimit = UintToArith256(params.powLimit);
    arith_uint256 bnNew;

    // Special difficulty rule for Testnet4
    if (params.enforce_BIP94) {
        // Here we use the first block of the difficulty period. This way
        // the real difficulty is always preserved in the first block as
        // it is not allowed to use the min-difficulty exception.
        int nHeightFirst = pindexLast->nHeight - (params.DifficultyAdjustmentInterval()-1);
        const CBlockIndex* pindexFirst = pindexLast->GetAncestor(nHeightFirst);
        bnNew.SetCompact(pindexFirst->nBits);
    } else {
        bnNew.SetCompact(pindexLast->nBits);
    }

    bnNew *= nActualTimespan;
    bnNew /= params.nPowTargetTimespan;

    if (bnNew > bnPowLimit)
        bnNew = bnPowLimit;

    return bnNew.GetCompact();
}

// Check that on difficulty adjustments, the new difficulty does not increase
// or decrease beyond the permitted limits.
bool PermittedDifficultyTransition(const Consensus::Params& params, int64_t height, uint32_t old_nbits, uint32_t new_nbits)
{
    if (params.fPowAllowMinDifficultyBlocks) return true;

    if (height % params.DifficultyAdjustmentInterval() == 0) {
        int64_t smallest_timespan = params.nPowTargetTimespan/4;
        int64_t largest_timespan = params.nPowTargetTimespan*4;

        const arith_uint256 pow_limit = UintToArith256(params.powLimit);
        arith_uint256 observed_new_target;
        observed_new_target.SetCompact(new_nbits);

        // Calculate the largest difficulty value possible:
        arith_uint256 largest_difficulty_target;
        largest_difficulty_target.SetCompact(old_nbits);
        largest_difficulty_target *= largest_timespan;
        largest_difficulty_target /= params.nPowTargetTimespan;

        if (largest_difficulty_target > pow_limit) {
            largest_difficulty_target = pow_limit;
        }

        // Round and then compare this new calculated value to what is
        // observed.
        arith_uint256 maximum_new_target;
        maximum_new_target.SetCompact(largest_difficulty_target.GetCompact());
        if (maximum_new_target < observed_new_target) return false;

        // Calculate the smallest difficulty value possible:
        arith_uint256 smallest_difficulty_target;
        smallest_difficulty_target.SetCompact(old_nbits);
        smallest_difficulty_target *= smallest_timespan;
        smallest_difficulty_target /= params.nPowTargetTimespan;

        if (smallest_difficulty_target > pow_limit) {
            smallest_difficulty_target = pow_limit;
        }

        // Round and then compare this new calculated value to what is
        // observed.
        arith_uint256 minimum_new_target;
        minimum_new_target.SetCompact(smallest_difficulty_target.GetCompact());
        if (minimum_new_target > observed_new_target) return false;
    } else if (old_nbits != new_nbits) {
        return false;
    }
    return true;
}

// Bypasses the actual proof of work check during fuzz testing with a simplified validation checking whether
// the most significant bit of the last byte of the hash is set.
bool CheckProofOfWork(uint256 hash, unsigned int nBits, const Consensus::Params& params)
{
    if (EnableFuzzDeterminism()) return (hash.data()[31] & 0x80) == 0 || hash == params.hashGenesisBlock;
    return CheckProofOfWorkImpl(hash, nBits, params);
}

std::optional<arith_uint256> DeriveTarget(unsigned int nBits, const uint256 pow_limit)
{
    bool fNegative;
    bool fOverflow;
    arith_uint256 bnTarget;

    bnTarget.SetCompact(nBits, &fNegative, &fOverflow);

    // Check range
    if (fNegative || bnTarget == 0 || fOverflow || bnTarget > UintToArith256(pow_limit))
        return {};

    return bnTarget;
}

bool CheckProofOfWorkImpl(uint256 hash, unsigned int nBits, const Consensus::Params& params)
{
    auto bnTarget{DeriveTarget(nBits, params.powLimit)};
    if (!bnTarget) return false;

    // Check proof of work matches claimed amount
    if (UintToArith256(hash) > bnTarget)
        return false;

    return true;
}

unsigned int CalculateASERT(const arith_uint256& ref_target, int64_t spacing, int64_t time_diff, int64_t height_diff, const arith_uint256& pow_limit, int64_t half_life)
{
    assert(ref_target > 0 && ref_target <= pow_limit);
    assert(height_diff >= 0 && half_life > 0);

    // target = ref_target * 2^(exponent / 65536)
    const int64_t exponent{((time_diff - spacing * (height_diff + 1)) * 65536) / half_life};
    int64_t shifts{exponent >> 16};
    const uint64_t frac{static_cast<uint64_t>(exponent - shifts * 65536)};
    assert(frac < 65536);
    // 65536 * 2^(frac / 65536), approximated by a cubic polynomial with an error below 0.013%.
    const uint32_t factor = 65536 + ((195766423245049ULL * frac + 971821376ULL * frac * frac + 5127ULL * frac * frac * frac + (1ULL << 47)) >> 48);

    // The specification needs a limit below 2^224, or the multiplication overflows. Vigilum starts
    // with easier targets. A target comes from 24 significant bits, so the low bits of a large one
    // are zero, and leaving them out until the end changes nothing.
    arith_uint256 target{ref_target};
    if (target.bits() > 224) {
        target >>= 32;
        shifts += 32;
    }
    target *= factor;
    shifts -= 16;
    if (shifts <= 0) {
        target >>= static_cast<unsigned int>(std::min<int64_t>(-shifts, 256));
    } else {
        if (target.bits() + shifts > 256) return pow_limit.GetCompact();
        target <<= static_cast<unsigned int>(shifts);
    }
    if (target == 0) return arith_uint256{1}.GetCompact();
    if (target > pow_limit) return pow_limit.GetCompact();
    return target.GetCompact();
}

unsigned int GetNextWorkASERT(const Consensus::Params& params, int64_t last_height, int64_t last_time, int64_t anchor_time)
{
    if (last_height == 0) return params.asert_start_bits;
    const auto start{Assert(DeriveTarget(params.asert_start_bits, params.powLimit))};
    // Block 1 is on schedule by definition, as if its parent came exactly one interval earlier.
    const int64_t anchor_parent_time{anchor_time - params.nPowTargetSpacing};
    return CalculateASERT(*start, params.nPowTargetSpacing, last_time - anchor_parent_time, last_height - 1, UintToArith256(params.powLimit), params.asert_half_life);
}

namespace {
/** Block IDs are SHA-256d hashes, so their bytes can be used as they are. */
struct BlockIdHasher {
    template <uint8_t i>
    uint32_t operator()(const uint256& id) const
    {
        static_assert(i < 8);
        return ReadLE32(id.data() + 4 * i);
    }
};

/** Headers with valid RandomX proof of work: about a million, or two years. */
class VerifiedHeaders
{
    std::shared_mutex m_mutex;
    CuckooCache::cache<uint256, BlockIdHasher> m_cache;

public:
    VerifiedHeaders() { m_cache.setup_bytes(32 << 20); }
    bool Contains(const uint256& id)
    {
        std::shared_lock lock{m_mutex};
        return m_cache.contains(id, /*erase=*/false);
    }
    void Add(const uint256& id)
    {
        std::unique_lock lock{m_mutex};
        m_cache.insert(uint256{id});
    }
};

VerifiedHeaders& GetVerifiedHeaders()
{
    static VerifiedHeaders headers;
    return headers;
}
} // namespace

bool CheckProofOfWork(const CBlockHeader& header, const Consensus::Params& params)
{
    if (!params.pow_randomx) return CheckProofOfWork(header.GetHash(), header.nBits, params);
    if (EnableFuzzDeterminism()) return CheckProofOfWork(header.GetHash(), header.nBits, params);

    const auto target{DeriveTarget(header.nBits, params.powLimit)};
    if (!target) return false;
    const uint256 id{header.GetHash()}; // commits to the whole header
    if (GetVerifiedHeaders().Contains(id)) return true;
    if (UintToArith256(GetRandomXHash(header)) > *target) return false;
    GetVerifiedHeaders().Add(id);
    return true;
}

bool MineRandomX(CBlockHeader& header, const Consensus::Params& params, uint64_t& max_tries, const std::function<bool()>& interrupted)
{
    assert(params.pow_randomx);
    std::atomic<uint64_t> next{0};
    std::atomic<bool> found{false};
    const uint32_t first{header.nNonce};
    const uint64_t limit{std::min<uint64_t>(max_tries, uint64_t{std::numeric_limits<uint32_t>::max()} - first)};
    uint32_t nonce{0};
    const auto work{[&, candidate = header]() mutable {
        while (!found && !interrupted()) {
            const uint64_t i{next++};
            if (i >= limit) return;
            candidate.nNonce = first + static_cast<uint32_t>(i);
            if (CheckProofOfWork(candidate, params) && !found.exchange(true)) nonce = candidate.nNonce;
        }
    }};
    std::vector<std::thread> threads;
    for (int i{1}; i < GetNumCores(); ++i) threads.emplace_back(work);
    auto own_work{work};
    own_work();
    for (auto& thread : threads) thread.join();
    max_tries -= std::min<uint64_t>(next, limit);
    if (found) header.nNonce = nonce;
    return found;
}
