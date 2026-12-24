// Copyright (c) 2026-present The Vigilum Core developers
// Distributed under the MIT software license, see the accompanying
// file COPYING or http://www.opensource.org/licenses/mit-license.php.

#include <consensus/mldsa_rules.h>
#include <core_io.h>
#include <key_io.h>
#include <mldsakey.h>
#include <rpc/util.h>
#include <univalue.h>
#include <util/moneystr.h>
#include <util/translation.h>
#include <wallet/airdrop.h>
#include <wallet/receive.h>
#include <wallet/rpc/util.h>
#include <wallet/wallet.h>
#include <wallet/walletdb.h>

namespace wallet {
namespace {
void EnsureVigilumRules()
{
    if (!Consensus::g_mldsa_rules) throw JSONRPCError(RPC_WALLET_ERROR, "This command needs a network with Vigilum's rules");
}
} // namespace

RPCMethod getrecoverywords()
{
    return RPCMethod{
        "getrecoverywords",
        "Show the 24 words that can restore all keys in this wallet.\n"
        "Anyone who has these words can spend all your coins. Write them on paper, and never type them on a website.\n"
        "The words do not contain labels or notes. Use backupwallet for those." + HELP_REQUIRING_PASSPHRASE,
        {},
        RPCResult{RPCResult::Type::STR, "words", "The recovery words"},
        RPCExamples{HelpExampleCli("getrecoverywords", "")},
        [](const RPCMethod& self, const JSONRPCRequest& request) -> UniValue
{
    const std::shared_ptr<const CWallet> pwallet{GetWalletForJSONRPCRequest(request)};
    if (!pwallet) return UniValue::VNULL;
    EnsureVigilumRules();
    LOCK(pwallet->cs_wallet);
    EnsureWalletIsUnlocked(*pwallet);
    const auto seed{pwallet->GetMLDSASeed()};
    if (!seed) throw JSONRPCError(RPC_WALLET_ERROR, "This wallet has no keys");
    const SecureString words{MLDSASeedToWords(*seed)};
    return std::string{words.begin(), words.end()};
},
    };
}

RPCMethod restorewords()
{
    return RPCMethod{
        "restorewords",
        "Restore keys from 24 recovery words, and look for their transactions in the whole blockchain.\n"
        "This needs a new wallet without keys: createwallet \"name\" blank=true passphrase=\"...\"\n"
        "Check the balance afterwards: about 1 in 256 mistakes in the order of the words is not noticed, and gives an empty wallet.\n"
        "The wallet looks 1000 addresses ahead (see the -keypool option). If you gave out more addresses in a row that were never\n"
        "paid, start vigilumd with a larger -keypool before you restore, or coins will be missing.\n"
        "To keep the words out of your command history, use: vigilum-cli -stdin restorewords" + HELP_REQUIRING_PASSPHRASE,
        {
            {"words", RPCArg::Type::STR, RPCArg::Optional::NO, "The 24 words, separated by spaces"},
            {"rescan", RPCArg::Type::BOOL, RPCArg::Default{true}, "Look for transactions. Without this, use rescanblockchain later"},
        },
        RPCResult{RPCResult::Type::OBJ, "", "", {
            {RPCResult::Type::STR_AMOUNT, "balance", "The confirmed balance that was found in " + CURRENCY_UNIT},
        }},
        RPCExamples{HelpExampleCli("-stdin restorewords", "")},
        [](const RPCMethod& self, const JSONRPCRequest& request) -> UniValue
{
    const std::shared_ptr<CWallet> pwallet{GetWalletForJSONRPCRequest(request)};
    if (!pwallet) return UniValue::VNULL;
    EnsureVigilumRules();
    pwallet->BlockUntilSyncedToCurrentChain();

    const std::string_view text{request.params[0].get_str()};
    const auto seed{MLDSASeedFromWords(SecureString{text.begin(), text.end()})};
    if (!seed) throw JSONRPCError(RPC_INVALID_PARAMETER, "These are not valid recovery words. Check the spelling and the order of all 24 words.");

    WalletRescanReserver reserver(*pwallet);
    if (!reserver.reserve(/*with_passphrase=*/true)) throw JSONRPCError(RPC_WALLET_ERROR, "Wallet is currently rescanning. Abort existing rescan or wait.");
    // The relock lock keeps the wallet unlocked, so that it can make more addresses during the scan.
    LOCK(pwallet->m_relock_mutex);
    {
        LOCK(pwallet->cs_wallet);
        if (!pwallet->GetAllScriptPubKeyMans().empty() || pwallet->IsWalletFlagSet(WALLET_FLAG_DISABLE_PRIVATE_KEYS)) {
            throw JSONRPCError(RPC_WALLET_ERROR, "Recovery words can only be restored in a new wallet, made with blank=true");
        }
        EnsureWalletIsUnlocked(*pwallet);
        // The words do not say when the keys were made, so assume that they are as old as the chain.
        if (!RunWithinTxn(pwallet->GetDatabase(), "restore recovery words", [&](WalletBatch& batch) EXCLUSIVE_LOCKS_REQUIRED(pwallet->cs_wallet) {
                pwallet->SetupMLDSAScriptPubKeyMans(batch, *seed, /*creation_time=*/1);
                return true;
            })) throw JSONRPCError(RPC_DATABASE_ERROR, "Could not write to the wallet file");
        pwallet->ConnectScriptPubKeyManNotifiers();
    }
    if (request.params[1].isNull() || request.params[1].get_bool()) {
        const auto result{pwallet->ScanForWalletTransactions(pwallet->chain().getBlockHash(0), 0, /*max_height=*/{}, reserver, /*save_progress=*/false)};
        if (result.status != CWallet::ScanResult::SUCCESS) throw JSONRPCError(RPC_MISC_ERROR, "The keys were restored, but looking for transactions did not finish. Use rescanblockchain.");
    }
    UniValue obj{UniValue::VOBJ};
    LOCK(pwallet->cs_wallet);
    obj.pushKV("balance", ValueFromAmount(GetBalance(*pwallet).m_mine_trusted));
    return obj;
},
    };
}

RPCMethod claimairdrop()
{
    return RPCMethod{
        "claimairdrop",
        "Claim the airdrop for the coins in this wallet. This is possible in years 55 to 59, for coins that existed at the end of year 54.\n"
        "Every coin is sent to a new address in this wallet, together with its bonus. Coins with a bonus below the transaction fee are skipped.\n"
        "Only claim here, never on a website." + HELP_REQUIRING_PASSPHRASE,
        {
            {"dry_run", RPCArg::Type::BOOL, RPCArg::Default{false}, "Only show what can be claimed"},
            {"max_claims", RPCArg::Type::NUM, RPCArg::Default{1000}, "Claim at most this many coins now"},
        },
        RPCResult{RPCResult::Type::OBJ, "", "", {
            {RPCResult::Type::BOOL, "open", "Whether the airdrop can be claimed now"},
            {RPCResult::Type::NUM, "coins", "Number of coins with a bonus that is worth claiming"},
            {RPCResult::Type::STR_AMOUNT, "bonus", "The bonus for these coins in " + CURRENCY_UNIT + ", before fees"},
            {RPCResult::Type::ARR, "txids", "The claims that were sent", {{RPCResult::Type::STR_HEX, "txid", ""}}},
        }},
        RPCExamples{HelpExampleCli("claimairdrop", "true") + HelpExampleCli("claimairdrop", "")},
        [](const RPCMethod& self, const JSONRPCRequest& request) -> UniValue
{
    const std::shared_ptr<CWallet> pwallet{GetWalletForJSONRPCRequest(request)};
    if (!pwallet) return UniValue::VNULL;
    EnsureVigilumRules();
    pwallet->BlockUntilSyncedToCurrentChain();
    const bool dry_run{self.Arg<bool>("dry_run")};
    const int max_claims{self.Arg<int>("max_claims")};
    if (max_claims < 1) throw JSONRPCError(RPC_INVALID_PARAMETER, "max_claims must be at least 1");

    LOCK(pwallet->cs_wallet);
    if (!dry_run) EnsureWalletIsUnlocked(*pwallet);
    const std::vector<ClaimableCoin> coins{ListClaimableCoins(*pwallet)};
    CAmount bonus{0};
    for (const ClaimableCoin& coin : coins) bonus += coin.bonus;
    UniValue txids{UniValue::VARR};
    if (!dry_run) {
        std::string error;
        for (const ClaimableCoin& coin : coins) {
            if (txids.size() >= static_cast<size_t>(max_claims)) break;
            const auto tx{ClaimAirdrop(*pwallet, coin)};
            if (!tx) {
                error = util::ErrorString(tx).original;
                continue;
            }
            txids.push_back((*tx)->GetHash().GetHex());
        }
        if (txids.empty() && !error.empty()) throw JSONRPCError(RPC_WALLET_ERROR, error);
    }
    UniValue obj{UniValue::VOBJ};
    obj.pushKV("open", pwallet->chain().nextBlockFeeRules().claim.has_value());
    obj.pushKV("coins", coins.size());
    obj.pushKV("bonus", ValueFromAmount(bonus));
    obj.pushKV("txids", std::move(txids));
    return obj;
},
    };
}
} // namespace wallet
