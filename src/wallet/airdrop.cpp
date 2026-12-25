// Copyright (c) 2026-present The Vigilum Core developers
// Distributed under the MIT software license, see the accompanying
// file COPYING or http://www.opensource.org/licenses/mit-license.php.

#include <wallet/airdrop.h>

#include <coins.h>
#include <consensus/validation.h>
#include <policy/feerate.h>
#include <interfaces/chain.h>
#include <consensus/token.h>
#include <mldsakey.h>
#include <policy/policy.h>
#include <util/check.h>
#include <util/rbf.h>
#include <util/translation.h>
#include <wallet/receive.h>
#include <wallet/wallet.h>

namespace wallet {
namespace {
//! Size of a transaction with one signed input and one output.
int64_t ClaimSize() { return 4 + 2 + 1 + (32 + 4 + 1 + 4) + 1 + (8 + 1 + 34) + GetMLDSAWitnessSize() + 4; }
} // namespace

CAmount GetClaimableBonus(const CWalletTx& wtx, const CTxOut& out, const Consensus::FeeRules& rules)
{
    if (!rules.claim) return 0;
    const auto* confirmed{wtx.state<TxStateConfirmed>()};
    if (!confirmed) return 0;
    const CAmount bonus{Consensus::GetAirdropBonus(out.nValue, confirmed->confirmed_block_height, *rules.claim)};
    return bonus > rules.minimum_per_vbyte * ClaimSize() ? bonus : 0;
}

std::vector<ClaimableCoin> ListClaimableCoins(const CWallet& wallet)
{
    AssertLockHeld(wallet.cs_wallet);
    std::vector<ClaimableCoin> coins;
    const Consensus::FeeRules rules{wallet.chain().nextBlockFeeRules()};
    if (!rules.claim) return coins;
    for (const auto& [outpoint, txo] : wallet.GetTXOs()) {
        const CWalletTx& wtx{txo.GetWalletTx()};
        if (Consensus::IsTokenScript(txo.GetTxOut().scriptPubKey)) continue;
        if (wallet.IsSpent(outpoint) || wallet.IsLockedCoin(outpoint) || wallet.IsTxImmatureCoinBase(wtx)) continue;
        if (const CAmount bonus{GetClaimableBonus(wtx, txo.GetTxOut(), rules)}) coins.push_back({outpoint, txo.GetTxOut(), bonus});
    }
    return coins;
}

util::Result<CTransactionRef> ClaimAirdrop(CWallet& wallet, const ClaimableCoin& coin)
{
    AssertLockHeld(wallet.cs_wallet);
    // There are five years to claim, so the lowest fee that nodes accept is enough.
    const CFeeRate fee_rate{std::max({CFeeRate{Consensus::MINIMUM_FEE_PER_VBYTE * 1000}, wallet.chain().relayMinFee(), wallet.chain().mempoolMinFee()})};
    const CAmount fee{fee_rate.GetFee(ClaimSize())};
    if (coin.bonus <= fee) return util::Error{_("The airdrop for this coin is worth less than the transaction fee")};

    const auto dest{wallet.GetNewChangeDestination(OutputType::BECH32)};
    if (!dest) return util::Error{util::ErrorString(dest)};
    CMutableTransaction tx;
    tx.version = Consensus::CLAIM_TX_VERSION;
    tx.vin.emplace_back(coin.outpoint, CScript{}, MAX_BIP125_RBF_SEQUENCE);
    tx.vout.emplace_back(coin.out.nValue + coin.bonus - fee, GetScriptForDestination(*dest));

    if (!wallet.SignTransaction(tx)) return util::Error{_("Signing transaction failed")};
    const CTransactionRef result{MakeTransactionRef(std::move(tx))};
    Assume(GetVirtualTransactionSize(*result) == ClaimSize());
    wallet.CommitTransaction(result);
    return result;
}

} // namespace wallet
