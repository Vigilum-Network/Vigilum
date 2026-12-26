// Copyright (c) 2026-present The Vigilum Core developers
// Distributed under the MIT software license, see the accompanying
// file COPYING or http://www.opensource.org/licenses/mit-license.php.

#include <consensus/mldsa_rules.h>
#include <chainparams.h>
#include <coins.h>
#include <consensus/issuance.h>
#include <consensus/pool.h>
#include <consensus/token.h>
#include <consensus/vote.h>
#include <interfaces/chain.h>
#include <core_io.h>
#include <key_io.h>
#include <mldsakey.h>
#include <rpc/util.h>
#include <univalue.h>
#include <util/moneystr.h>
#include <util/translation.h>
#include <util/vector.h>
#include <policy/policy.h>
#include <util/string.h>
#include <wallet/airdrop.h>
#include <wallet/coincontrol.h>
#include <wallet/receive.h>
#include <wallet/rpc/util.h>
#include <wallet/spend.h>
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

namespace {
//! What a wallet has of one token.
struct WalletToken {
    int64_t units{0};
    int64_t pending{0};
    std::vector<std::pair<COutPoint, int64_t>> coins; //!< that can be spent now
    std::optional<Consensus::TokenLaunch> launch;     //!< if the transaction that made the token is in this wallet
};

std::map<uint256, WalletToken> GetTokens(const CWallet& wallet) EXCLUSIVE_LOCKS_REQUIRED(wallet.cs_wallet)
{
    std::map<uint256, WalletToken> tokens;
    std::set<Txid> trusted_parents;
    for (const auto& [outpoint, txo] : wallet.GetTXOs()) {
        const auto token{Consensus::GetToken(txo.GetTxOut().scriptPubKey)};
        if (!token || wallet.IsSpent(outpoint)) continue;
        const CWalletTx& wtx{txo.GetWalletTx()};
        if (CachedTxIsTrusted(wallet, wtx, trusted_parents)) {
            WalletToken& mine{tokens[token->id]};
            mine.units += token->amount;
            if (!wallet.IsLockedCoin(outpoint)) mine.coins.emplace_back(outpoint, token->amount);
        } else if (wtx.InMempool()) {
            tokens[token->id].pending += token->amount;
        }
    }
    for (const auto& [_, wtx] : wallet.mapWallet) {
        const auto launch{Consensus::GetTokenLaunch(*wtx.GetTx())};
        if (!launch) continue;
        const auto it{tokens.find(Consensus::GetNewTokenId(wtx.GetTx()->vin[0].prevout))};
        if (it != tokens.end()) it->second.launch = launch;
    }
    return tokens;
}

/** An output with tokens also needs a few coins, or nodes do not relay it. */
CRecipient TokenRecipient(const CWallet& wallet, const Consensus::TokenAmount& token, const CTxDestination& owner)
{
    const CScript script{Consensus::MakeTokenScript(token, GetScriptForDestination(owner))};
    return {CNoDestination{script}, GetDustThreshold(CTxOut{0, script}, wallet.chain().relayDustFee()), /*fSubtractFeeFromAmount=*/false};
}

/** Choose coins with these tokens, and add an output for the tokens that are left. */
CCoinControl SelectTokens(CWallet& wallet, const Consensus::TokenAmount& token, std::vector<CRecipient>& recipients) EXCLUSIVE_LOCKS_REQUIRED(wallet.cs_wallet)
{
    auto tokens{GetTokens(wallet)};
    auto& coins{tokens[token.id].coins};
    // The largest first, so that a transaction does not need many inputs.
    std::ranges::sort(coins, std::greater{}, &std::pair<COutPoint, int64_t>::second);
    CCoinControl coin_control;
    int64_t selected{0};
    for (const auto& [outpoint, amount] : coins) {
        if (selected >= token.amount) break;
        coin_control.Select(outpoint);
        selected += amount;
    }
    if (selected < token.amount) throw JSONRPCError(RPC_WALLET_INSUFFICIENT_FUNDS, strprintf("This wallet can spend only %d units of this token", selected));
    coin_control.m_allow_other_inputs = true;
    if (selected > token.amount) {
        const auto change{wallet.GetNewChangeDestination(OutputType::BECH32)};
        if (!change) throw JSONRPCError(RPC_WALLET_KEYPOOL_RAN_OUT, util::ErrorString(change).original);
        recipients.push_back(TokenRecipient(wallet, {token.id, selected - token.amount}, *change));
    }
    return coin_control;
}
} // namespace

RPCMethod createtoken()
{
    return RPCMethod{
        "createtoken",
        "Launch a new token. This makes the whole supply at once and gives it to this wallet. More can never be made.\n"
        "It costs at most " + FormatMoney(Consensus::TOKEN_LAUNCH_FEE) + " " + CURRENCY_UNIT + " on top of the normal fee, and cannot be undone. See getvoteinfo for the cost now.\n"
        "Others can launch a token with the same symbol and name: only the id is unique." + HELP_REQUIRING_PASSPHRASE,
        {
            {"symbol", RPCArg::Type::STR, RPCArg::Optional::NO, strprintf("At most %d capital letters and digits", Consensus::MAX_TOKEN_SYMBOL)},
            {"name", RPCArg::Type::STR, RPCArg::Optional::NO, strprintf("At most %d ordinary characters", Consensus::MAX_TOKEN_NAME)},
            {"supply", RPCArg::Type::NUM, RPCArg::Optional::NO, "The number of whole tokens"},
            {"decimals", RPCArg::Type::NUM, RPCArg::Default{Consensus::MAX_TOKEN_DECIMALS}, strprintf("In how many decimals a token can be divided, at most %d", Consensus::MAX_TOKEN_DECIMALS)},
        },
        RPCResult{RPCResult::Type::OBJ, "", "", {
            {RPCResult::Type::STR_HEX, "token", "The id of the token"},
            {RPCResult::Type::STR_HEX, "txid", "The transaction that makes it"},
        }},
        RPCExamples{HelpExampleCli("createtoken", "\"ICE\" \"Ice token\" 1000000")},
        [](const RPCMethod& self, const JSONRPCRequest& request) -> UniValue
{
    const std::shared_ptr<CWallet> pwallet{GetWalletForJSONRPCRequest(request)};
    if (!pwallet) return UniValue::VNULL;
    EnsureVigilumRules();
    pwallet->BlockUntilSyncedToCurrentChain();
    const auto decimals{self.Arg<uint64_t>("decimals")};
    if (decimals > Consensus::MAX_TOKEN_DECIMALS) throw JSONRPCError(RPC_INVALID_PARAMETER, strprintf("A token has at most %d decimals", Consensus::MAX_TOKEN_DECIMALS));
    int64_t one{1};
    for (uint64_t i{0}; i < decimals; ++i) one *= 10;
    const int64_t whole{request.params[2].getInt<int64_t>()};
    if (whole < 1 || whole > Consensus::MAX_TOKEN_SUPPLY / one) {
        throw JSONRPCError(RPC_INVALID_PARAMETER, strprintf("With %d decimals the supply must be from 1 to %d", decimals, Consensus::MAX_TOKEN_SUPPLY / one));
    }
    const Consensus::TokenLaunch launch{.symbol = std::string{self.Arg<std::string_view>("symbol")}, .name = std::string{self.Arg<std::string_view>("name")},
                                        .decimals = static_cast<uint8_t>(decimals), .supply = whole * one};
    if (!launch.IsValid()) throw JSONRPCError(RPC_INVALID_PARAMETER, "The symbol or the name is too long, empty or has characters that are not allowed");

    LOCK(pwallet->cs_wallet);
    EnsureWalletIsUnlocked(*pwallet);
    const auto dest{pwallet->GetNewChangeDestination(OutputType::BECH32)};
    if (!dest) throw JSONRPCError(RPC_WALLET_KEYPOOL_RAN_OUT, util::ErrorString(dest).original);

    // The id depends on the first input, and the cost is a fee. So first let the wallet choose coins for a transaction
    // with the cost as an output and an empty id, and then fill in both. That does not change its size.
    const CScript description{Consensus::MakeTokenLaunchScript(launch)};
    const std::vector<CRecipient> recipients{
        {CNoDestination{description}, pwallet->chain().nextBlockFeeRules().token_launch_fee, /*fSubtractFeeFromAmount=*/false},
        TokenRecipient(*pwallet, {uint256{}, launch.supply}, *dest),
    };
    const auto created{CreateTransaction(*pwallet, recipients, /*change_pos=*/std::nullopt, CCoinControl{}, /*sign=*/false)};
    if (!created) throw JSONRPCError(RPC_WALLET_ERROR, util::ErrorString(created).original);
    CMutableTransaction tx{*created->tx};
    const uint256 id{Consensus::GetNewTokenId(tx.vin.at(0).prevout)};
    for (CTxOut& out : tx.vout) {
        if (out.scriptPubKey == description) out.nValue = 0;
        if (Consensus::IsTokenScript(out.scriptPubKey)) out.scriptPubKey = Consensus::MakeTokenScript({id, launch.supply}, GetScriptForDestination(*dest));
    }
    if (!pwallet->SignTransaction(tx)) throw JSONRPCError(RPC_WALLET_ERROR, "Signing transaction failed");
    const CTransactionRef result{MakeTransactionRef(std::move(tx))};
    pwallet->CommitTransaction(result);
    UniValue obj{UniValue::VOBJ};
    obj.pushKV("token", id.GetHex());
    obj.pushKV("txid", result->GetHash().GetHex());
    return obj;
},
    };
}

RPCMethod vote()
{
    return RPCMethod{
        "vote",
        "Vote about the cost of launching a token. See getvoteinfo for the vote that is open now.\n"
        "Your coins stay in this wallet: it pays them to itself, with your answer. They count if they stay there until the votes are counted.\n"
        "This wallet does not use them for payments until then. This replaces what the wallet voted before in the same vote.\n"
        "Everyone can see which coins vote, and that the coins in one ballot have the same owner." + HELP_REQUIRING_PASSPHRASE,
        {
            {"answer", RPCArg::Type::STR, RPCArg::Optional::NO, "\"halve\", \"keep\" or \"double\" the cost, or \"withdraw\" to take your votes back"},
            {"amount", RPCArg::Type::AMOUNT, RPCArg::DefaultHint{"only allowed to be left out for \"withdraw\""}, "How many coins vote in " + CURRENCY_UNIT},
        },
        RPCResult{RPCResult::Type::OBJ, "", "", {
            {RPCResult::Type::NUM, "vote", "The number of the vote"},
            {RPCResult::Type::STR_AMOUNT, "amount", "How many coins of this wallet vote now"},
            {RPCResult::Type::ARR, "txids", "The transactions. There are several if the wallet has many small coins", {{RPCResult::Type::STR_HEX, "txid", ""}}},
        }},
        RPCExamples{HelpExampleCli("vote", "\"halve\" 25") + HelpExampleCli("vote", "\"withdraw\"")},
        [](const RPCMethod& self, const JSONRPCRequest& request) -> UniValue
{
    const std::shared_ptr<CWallet> pwallet{GetWalletForJSONRPCRequest(request)};
    if (!pwallet) return UniValue::VNULL;
    EnsureVigilumRules();
    pwallet->BlockUntilSyncedToCurrentChain();
    static const std::map<std::string_view, std::optional<Consensus::VoteAnswer>> ANSWERS{
        {"halve", Consensus::VoteAnswer::HALVE}, {"keep", Consensus::VoteAnswer::KEEP}, {"double", Consensus::VoteAnswer::DOUBLE}, {"withdraw", std::nullopt}};
    const auto found{ANSWERS.find(self.Arg<std::string_view>("answer"))};
    if (found == ANSWERS.end()) throw JSONRPCError(RPC_INVALID_PARAMETER, "The answer must be halve, keep, double or withdraw");
    const auto answer{found->second};
    if (answer.has_value() == request.params[1].isNull()) throw JSONRPCError(RPC_INVALID_PARAMETER, answer ? "Say how many coins vote" : "Without an amount: this takes all your votes back");
    const CAmount amount{answer ? AmountFromValue(request.params[1]) : 0};

    LOCK(pwallet->cs_wallet);
    EnsureWalletIsUnlocked(*pwallet);
    const Consensus::VoteSchedule& schedule{Params().GetConsensus().votes};
    const int next{pwallet->GetLastBlockHeight() + 1};
    const int number{schedule.Vote(next)};
    if (number < 0 || schedule.Position(next) >= (answer ? schedule.voting : schedule.count)) {
        throw JSONRPCError(RPC_MISC_ERROR, schedule.first == 0 ? "There are no votes on this network" : strprintf("There is no vote open now. The next one starts at block %d", schedule.Start(number + 1)));
    }

    // Take all coins that vote already, and then the largest others.
    const CCoinControl any_coin; // needed for coins that are not in a block yet
    std::vector<COutput> coins{AvailableCoins(*pwallet, &any_coin, /*feerate=*/std::nullopt, {.skip_unclaimed_airdrop = true}).All()};
    const auto votes{[&](const COutput& coin) {
        const auto ballot{Consensus::GetBallot(coin.txout.scriptPubKey)};
        return ballot && ballot->vote == number;
    }};
    std::ranges::sort(coins, [&](const COutput& a, const COutput& b) { return std::pair{votes(a), a.txout.nValue} > std::pair{votes(b), b.txout.nValue}; });

    // A signature is large, so one transaction can spend only about 25 coins.
    constexpr size_t MAX_COINS{20};
    constexpr CAmount ROOM_FOR_FEE{COIN / 50}, TOO_SMALL{COIN / 1000};
    if (answer && amount < TOO_SMALL) throw JSONRPCError(RPC_INVALID_PARAMETER, "Vote with at least " + FormatMoney(TOO_SMALL) + " " + CURRENCY_UNIT);
    std::vector<CTransactionRef> txs;
    CAmount left{amount};
    size_t used{0};
    while (used < coins.size() && (left >= TOO_SMALL || votes(coins[used]))) {
        CCoinControl control;
        control.m_allow_other_inputs = false;
        CAmount sum{0};
        for (size_t n{0}; n < MAX_COINS && used < coins.size() && (votes(coins[used]) || sum < left + ROOM_FOR_FEE); ++n, ++used) {
            control.Select(coins[used].outpoint);
            sum += coins[used].txout.nValue;
        }
        const auto dest{pwallet->GetNewChangeDestination(OutputType::BECH32)};
        if (!dest) throw JSONRPCError(RPC_WALLET_KEYPOOL_RAN_OUT, util::ErrorString(dest).original);
        const CScript owner{GetScriptForDestination(*dest)};
        const bool ballot{left >= TOO_SMALL};
        const bool with_change{ballot && sum >= left + ROOM_FOR_FEE};
        const CScript script{ballot ? Consensus::MakeBallotScript({number, *answer}, owner) : owner};
        const auto created{CreateTransaction(*pwallet, {{CNoDestination{script}, with_change ? left : sum, /*fSubtractFeeFromAmount=*/!with_change}}, /*change_pos=*/std::nullopt, control)};
        if (!created) throw JSONRPCError(RPC_WALLET_ERROR, util::ErrorString(created).original);
        txs.push_back(created->tx);
        for (const CTxOut& out : created->tx->vout) {
            if (Consensus::IsBallotScript(out.scriptPubKey)) left -= out.nValue;
        }
    }
    if (left >= TOO_SMALL) throw JSONRPCError(RPC_WALLET_INSUFFICIENT_FUNDS, "This wallet does not have so many coins that it can spend now, with the fee");
    if (!answer && txs.empty()) throw JSONRPCError(RPC_WALLET_ERROR, "This wallet has no votes to take back");
    UniValue txids{UniValue::VARR};
    for (const CTransactionRef& tx : txs) {
        pwallet->CommitTransaction(tx);
        txids.push_back(tx->GetHash().GetHex());
    }
    UniValue obj{UniValue::VOBJ};
    obj.pushKV("vote", number);
    obj.pushKV("amount", ValueFromAmount(amount - left));
    obj.pushKV("txids", std::move(txids));
    return obj;
},
    };
}

RPCMethod sendtoken()
{
    return RPCMethod{
        "sendtoken",
        "Send tokens to an address." + HELP_REQUIRING_PASSPHRASE,
        {
            {"address", RPCArg::Type::STR, RPCArg::Optional::NO, "The address of the receiver"},
            {"token", RPCArg::Type::STR_HEX, RPCArg::Optional::NO, "The id of the token"},
            {"units", RPCArg::Type::NUM, RPCArg::Optional::NO, "The amount in the smallest units. For a token with 2 decimals, 150 units are 1.50 tokens"},
        },
        RPCResult{RPCResult::Type::STR_HEX, "txid", "The transaction id"},
        RPCExamples{HelpExampleCli("sendtoken", "\"" + EXAMPLE_ADDRESS[0] + "\" \"id\" 150")},
        [](const RPCMethod& self, const JSONRPCRequest& request) -> UniValue
{
    const std::shared_ptr<CWallet> pwallet{GetWalletForJSONRPCRequest(request)};
    if (!pwallet) return UniValue::VNULL;
    EnsureVigilumRules();
    pwallet->BlockUntilSyncedToCurrentChain();
    const CTxDestination dest{DecodeDestination(std::string{self.Arg<std::string_view>("address")})};
    if (!GetScriptForDestination(dest).IsPayToWitnessScriptHash()) throw JSONRPCError(RPC_INVALID_ADDRESS_OR_KEY, "Invalid Vigilum address");
    const uint256 id{ParseHashV(request.params[1], "token")};
    const int64_t units{request.params[2].getInt<int64_t>()};
    if (units < 1) throw JSONRPCError(RPC_INVALID_PARAMETER, "units must be at least 1");

    LOCK(pwallet->cs_wallet);
    EnsureWalletIsUnlocked(*pwallet);
    std::vector<CRecipient> recipients{TokenRecipient(*pwallet, {id, units}, dest)};
    const CCoinControl coin_control{SelectTokens(*pwallet, {id, units}, recipients)};
    const auto created{CreateTransaction(*pwallet, recipients, /*change_pos=*/std::nullopt, coin_control)};
    if (!created) throw JSONRPCError(RPC_WALLET_ERROR, util::ErrorString(created).original);
    pwallet->CommitTransaction(created->tx);
    return created->tx->GetHash().GetHex();
},
    };
}

RPCMethod listtokens()
{
    return RPCMethod{
        "listtokens",
        "List the tokens in this wallet.",
        {},
        RPCResult{RPCResult::Type::ARR, "", "", {
            {RPCResult::Type::OBJ, "", "", {
                {RPCResult::Type::STR_HEX, "token", "The id of the token"},
                {RPCResult::Type::STR, "units", "The amount, in the smallest units"},
                {RPCResult::Type::STR, "pending", "Units that are on their way to this wallet, but not in a block yet"},
                {RPCResult::Type::ARR, "coins", "The outputs that can be spent now", {
                    {RPCResult::Type::OBJ, "", "", {
                        {RPCResult::Type::STR_HEX, "txid", "The transaction id"},
                        {RPCResult::Type::NUM, "vout", "The number of the output"},
                        {RPCResult::Type::STR, "units", "The amount, in the smallest units"},
                    }},
                }},
                {RPCResult::Type::STR_HEX, "shares_of", /*optional=*/true, "Only for shares in a pool: the id of the token in that pool"},
                {RPCResult::Type::STR, "symbol", /*optional=*/true, "The symbol, if this wallet launched the token"},
                {RPCResult::Type::STR, "name", /*optional=*/true, "The name, if this wallet launched the token"},
                {RPCResult::Type::NUM, "decimals", /*optional=*/true, "The number of decimals, if this wallet launched the token"},
            }},
        }},
        RPCExamples{HelpExampleCli("listtokens", "")},
        [](const RPCMethod& self, const JSONRPCRequest& request) -> UniValue
{
    const std::shared_ptr<const CWallet> pwallet{GetWalletForJSONRPCRequest(request)};
    if (!pwallet) return UniValue::VNULL;
    EnsureVigilumRules();
    pwallet->BlockUntilSyncedToCurrentChain();
    LOCK(pwallet->cs_wallet);
    // Shares came from a settlement, and that also holds the pool.
    std::map<uint256, uint256> pools;
    for (const auto& [_, wtx] : pwallet->mapWallet) {
        if (!Consensus::IsSettlement(*wtx.GetTx())) continue;
        for (const CTxOut& out : wtx.GetTx()->vout) {
            if (const auto pool{Consensus::GetPool(out)}) pools.emplace(Consensus::GetShareId(pool->first), pool->first);
        }
    }
    UniValue result{UniValue::VARR};
    for (const auto& [id, token] : GetTokens(*pwallet)) {
        UniValue obj{UniValue::VOBJ};
        obj.pushKV("token", id.GetHex());
        obj.pushKV("units", util::ToString(token.units));
        obj.pushKV("pending", util::ToString(token.pending));
        UniValue coins{UniValue::VARR};
        for (const auto& [outpoint, units] : token.coins) {
            UniValue coin{UniValue::VOBJ};
            coin.pushKV("txid", outpoint.hash.GetHex());
            coin.pushKV("vout", outpoint.n);
            coin.pushKV("units", util::ToString(units));
            coins.push_back(std::move(coin));
        }
        obj.pushKV("coins", std::move(coins));
        if (const auto it{pools.find(id)}; it != pools.end()) obj.pushKV("shares_of", it->second.GetHex());
        if (token.launch) {
            obj.pushKV("symbol", token.launch->symbol);
            obj.pushKV("name", token.launch->name);
            obj.pushKV("decimals", token.launch->decimals);
        }
        result.push_back(std::move(obj));
    }
    return result;
},
    };
}

namespace {
//! A wallet does not swap at a much worse price than the user saw, unless the user says so.
constexpr int64_t DEFAULT_SLIPPAGE{50}; // 0.5%, in units of 1/10000
constexpr double MAX_DEFAULT_IMPACT{1}; // percent

int64_t WithSlippage(int64_t amount) { return amount - amount / 10'000 * DEFAULT_SLIPPAGE - amount % 10'000 * DEFAULT_SLIPPAGE / 10'000; }

std::optional<Consensus::Pool> FindPool(const CWallet& wallet, const uint256& token)
{
    const COutPoint outpoint{Consensus::GetPoolOutPoint(token)};
    std::map<COutPoint, Coin> coins{{outpoint, Coin{}}};
    wallet.chain().findCoins(coins);
    const auto pool{Consensus::GetPool(coins.at(outpoint).out)};
    if (!pool) return std::nullopt;
    return pool->second;
}

Consensus::Pool NeedPool(const CWallet& wallet, const uint256& token)
{
    const auto pool{FindPool(wallet, token)};
    if (!pool) throw JSONRPCError(RPC_WALLET_ERROR, "This token has no pool yet");
    return *pool;
}

/** Fill in the owner and send the order. */
UniValue SendOrder(CWallet& wallet, Consensus::Order order, const std::string& expected_name, int64_t expected) EXCLUSIVE_LOCKS_REQUIRED(wallet.cs_wallet)
{
    EnsureWalletIsUnlocked(wallet);
    const auto dest{wallet.GetNewChangeDestination(OutputType::BECH32)};
    if (!dest) throw JSONRPCError(RPC_WALLET_KEYPOOL_RAN_OUT, util::ErrorString(dest).original);
    order.owner = GetScriptForDestination(*dest);
    const CScript script{Consensus::MakeOrderScript(order)};
    // The result can have two outputs with tokens. The coins for those come back with them.
    const CAmount beside{2 * GetDustThreshold(CTxOut{0, script}, wallet.chain().relayDustFee())};
    // Whoever makes an order also pays for its place in the settlement. First let the wallet choose coins for a
    // transaction with this fee in the output, and then take it out. That does not change its size.
    const CAmount extra_fee{Consensus::ORDER_SETTLEMENT_VBYTES * Consensus::MINIMUM_FEE_PER_VBYTE};
    std::vector<CRecipient> recipients{{CNoDestination{script}, order.Vglm() + beside + extra_fee, /*fSubtractFeeFromAmount=*/false}};
    CCoinControl coin_control;
    if (const auto tokens{order.Tokens()}) coin_control = SelectTokens(wallet, *tokens, recipients);
    const auto created{CreateTransaction(wallet, recipients, /*change_pos=*/std::nullopt, coin_control, /*sign=*/false)};
    if (!created) throw JSONRPCError(RPC_WALLET_ERROR, util::ErrorString(created).original);
    CMutableTransaction tx{*created->tx};
    for (CTxOut& out : tx.vout) {
        if (out.scriptPubKey == script) out.nValue -= extra_fee;
    }
    if (!wallet.SignTransaction(tx)) throw JSONRPCError(RPC_WALLET_ERROR, "Signing transaction failed");
    const CTransactionRef result{MakeTransactionRef(std::move(tx))};
    wallet.CommitTransaction(result);
    UniValue obj{UniValue::VOBJ};
    obj.pushKV("txid", result->GetHash().GetHex());
    obj.pushKV(expected_name, util::ToString(expected));
    obj.pushKV("minimum", util::ToString(order.minimum));
    return obj;
}

RPCResult SwapResult(const std::string& what)
{
    return RPCResult{RPCResult::Type::OBJ, "", "", {
        {RPCResult::Type::STR_HEX, "txid", "The transaction with the order. The result comes in the same block"},
        {RPCResult::Type::STR, "expected", "What you would get if nobody else swaps, after all fees: " + what + ", in the smallest units"},
        {RPCResult::Type::STR, "minimum", "What you get at least, after all fees. With less than this, everything comes back except the fee of the network"},
        {RPCResult::Type::STR, "site_fee", /*optional=*/true, "What the site would get if nobody else swaps, in the smallest units of " + CURRENCY_UNIT},
    }};
}

std::vector<RPCArg> SiteArgs()
{
    return {
        {"site", RPCArg::Type::STR, RPCArg::Optional::OMITTED, "The address of the site that you swap with, if it asks a fee"},
        {"site_rate", RPCArg::Type::NUM, RPCArg::Optional::OMITTED, "That fee, in units of 0.01% of the coins in the swap. At most " + util::ToString(Consensus::MAX_SITE_RATE) + ". You pay it only if the swap is carried out"},
    };
}

RPCResult OrderResult(const std::string& expected_name, const std::string& what)
{
    return RPCResult{RPCResult::Type::OBJ, "", "", {
        {RPCResult::Type::STR_HEX, "txid", "The transaction with the order. The result comes in the same block"},
        {RPCResult::Type::STR, expected_name, "What this would give if nobody else swaps: " + what + ", in the smallest units"},
        {RPCResult::Type::STR, "minimum", "With less than this, everything comes back except the fee"},
    }};
}

UniValue SendSwap(const JSONRPCRequest& request, bool buys, int64_t amount, const UniValue& minimum_arg)
{
    const std::shared_ptr<CWallet> pwallet{GetWalletForJSONRPCRequest(request)};
    if (!pwallet) return UniValue::VNULL;
    EnsureVigilumRules();
    pwallet->BlockUntilSyncedToCurrentChain();
    const uint256 token{ParseHashV(request.params[0], "token")};
    if (amount < 1 || amount > (buys ? MAX_MONEY : Consensus::MAX_TOKEN_SUPPLY)) throw JSONRPCError(RPC_INVALID_PARAMETER, "Invalid amount");
    Consensus::Order order{.kind = buys ? Consensus::OrderKind::BUY : Consensus::OrderKind::SELL, .token = token, .amount = amount, .second = 0, .minimum = 0, .owner = {}};
    if (request.params[3].isNull() != request.params[4].isNull()) throw JSONRPCError(RPC_INVALID_PARAMETER, "Give both site and site_rate, or none");
    if (!request.params[3].isNull()) {
        order.site = GetScriptForDestination(DecodeDestination(request.params[3].get_str()));
        order.site_rate = request.params[4].getInt<int64_t>();
        if (!order.site.IsPayToWitnessScriptHash()) throw JSONRPCError(RPC_INVALID_ADDRESS_OR_KEY, "Invalid address of the site");
        if (order.site_rate < 1 || order.site_rate > Consensus::MAX_SITE_RATE) throw JSONRPCError(RPC_INVALID_PARAMETER, strprintf("site_rate must be from 1 to %d", Consensus::MAX_SITE_RATE));
    }
    Consensus::Pool pool{NeedPool(*pwallet, token)};
    const double impact{Consensus::GetPriceImpact(pool, buys, amount)};
    const Consensus::Swap swap{buys, amount, 0};
    auto expected{Consensus::SwapAll(pool, {&swap, 1})[0]};
    if (!expected) throw JSONRPCError(RPC_INVALID_PARAMETER, "This amount is too small to swap");
    // All that people see here is after the fee of the site.
    const CAmount site_fee{order.SiteFee(buys ? amount : *expected)};
    if (!buys) *expected -= site_fee;
    int64_t minimum{WithSlippage(*expected)};
    if (!minimum_arg.isNull()) {
        minimum = buys ? minimum_arg.getInt<int64_t>() : AmountFromValue(minimum_arg);
        if (minimum < 0) throw JSONRPCError(RPC_INVALID_PARAMETER, "minimum cannot be negative");
    } else if (impact > MAX_DEFAULT_IMPACT) {
        throw JSONRPCError(RPC_WALLET_ERROR, strprintf("This swap is large for the pool: the price gets %.1f%% worse. Use smaller parts, or give the minimum that you accept. Expected now: %d", impact, *expected));
    }
    LOCK(pwallet->cs_wallet);
    order.minimum = buys ? minimum : Consensus::GetMinimumBeforeSiteFee(order, minimum);
    UniValue result{SendOrder(*pwallet, order, "expected", *expected)};
    result.pushKV("minimum", util::ToString(minimum));
    if (order.site_rate > 0) result.pushKV("site_fee", util::ToString(site_fee));
    return result;
}
} // namespace

RPCMethod buytoken()
{
    return RPCMethod{
        "buytoken",
        "Pay " + CURRENCY_UNIT + " to the pool of a token and get tokens. It happens in one block, or everything comes back except the fee." + HELP_REQUIRING_PASSPHRASE,
        Cat<std::vector<RPCArg>>({
            {"token", RPCArg::Type::STR_HEX, RPCArg::Optional::NO, "The id of the token"},
            {"coins", RPCArg::Type::AMOUNT, RPCArg::Optional::NO, "What to pay in " + CURRENCY_UNIT + ", without the fee of a site"},
            {"minimum", RPCArg::Type::NUM, RPCArg::DefaultHint{"0.5% less than expected"}, "The least number of units that you accept"},
        }, SiteArgs()),
        SwapResult("tokens"),
        RPCExamples{HelpExampleCli("buytoken", "\"id\" 2.5")},
        [](const RPCMethod& self, const JSONRPCRequest& request) -> UniValue
{
    return SendSwap(request, /*buys=*/true, AmountFromValue(request.params[1]), request.params[2]);
},
    };
}

RPCMethod selltoken()
{
    return RPCMethod{
        "selltoken",
        "Pay tokens to their pool and get " + CURRENCY_UNIT + ". It happens in one block, or everything comes back except the fee." + HELP_REQUIRING_PASSPHRASE,
        Cat<std::vector<RPCArg>>({
            {"token", RPCArg::Type::STR_HEX, RPCArg::Optional::NO, "The id of the token"},
            {"units", RPCArg::Type::NUM, RPCArg::Optional::NO, "What to pay, in the smallest units"},
            {"minimum", RPCArg::Type::AMOUNT, RPCArg::DefaultHint{"0.5% less than expected"}, "The least " + CURRENCY_UNIT + " that you accept, after the fee of a site"},
        }, SiteArgs()),
        SwapResult(CURRENCY_UNIT),
        RPCExamples{HelpExampleCli("selltoken", "\"id\" 150")},
        [](const RPCMethod& self, const JSONRPCRequest& request) -> UniValue
{
    return SendSwap(request, /*buys=*/false, request.params[1].getInt<int64_t>(), request.params[2]);
},
    };
}

RPCMethod addliquidity()
{
    return RPCMethod{
        "addliquidity",
        "Put " + CURRENCY_UNIT + " and tokens in a pool and get shares. Shares earn a part of the 0.30% that every swap costs.\n"
        "If the token has no pool yet, this starts one, and these amounts are its first price.\n"
        "Otherwise what does not fit the price comes back.\n"
        "You can lose with this: if the price changes, the shares can be worth less than the coins and tokens that you put in." + HELP_REQUIRING_PASSPHRASE,
        {
            {"token", RPCArg::Type::STR_HEX, RPCArg::Optional::NO, "The id of the token"},
            {"units", RPCArg::Type::NUM, RPCArg::Optional::NO, "At most this many tokens, in the smallest units"},
            {"coins", RPCArg::Type::AMOUNT, RPCArg::Optional::NO, "At most this many " + CURRENCY_UNIT},
            {"minimum", RPCArg::Type::NUM, RPCArg::DefaultHint{"0.5% less than expected"}, "The least number of shares that you accept"},
        },
        OrderResult("expected", "shares"),
        RPCExamples{HelpExampleCli("addliquidity", "\"id\" 100000 50")},
        [](const RPCMethod& self, const JSONRPCRequest& request) -> UniValue
{
    const std::shared_ptr<CWallet> pwallet{GetWalletForJSONRPCRequest(request)};
    if (!pwallet) return UniValue::VNULL;
    EnsureVigilumRules();
    pwallet->BlockUntilSyncedToCurrentChain();
    const uint256 token{ParseHashV(request.params[0], "token")};
    const int64_t units{request.params[1].getInt<int64_t>()};
    const CAmount coins{AmountFromValue(request.params[2])};
    if (units < 1 || units > Consensus::MAX_TOKEN_SUPPLY || coins < 1) throw JSONRPCError(RPC_INVALID_PARAMETER, "Invalid amount");
    Consensus::Pool pool{FindPool(*pwallet, token).value_or(Consensus::Pool{})};
    const auto expected{Consensus::AddLiquidity(pool, coins, units, 0)};
    if (!expected) throw JSONRPCError(RPC_INVALID_PARAMETER, "This is too little for the pool");
    const int64_t minimum{request.params[3].isNull() ? WithSlippage(expected->shares) : request.params[3].getInt<int64_t>()};
    if (minimum < 0) throw JSONRPCError(RPC_INVALID_PARAMETER, "minimum cannot be negative");
    LOCK(pwallet->cs_wallet);
    return SendOrder(*pwallet, {.kind = Consensus::OrderKind::ADD, .token = token, .amount = units, .second = coins, .minimum = minimum, .owner = {}}, "expected", expected->shares);
},
    };
}

RPCMethod removeliquidity()
{
    return RPCMethod{
        "removeliquidity",
        "Give back shares in a pool and get " + CURRENCY_UNIT + " and tokens." + HELP_REQUIRING_PASSPHRASE,
        {
            {"token", RPCArg::Type::STR_HEX, RPCArg::Optional::NO, "The id of the token in the pool, not that of the shares"},
            {"shares", RPCArg::Type::NUM, RPCArg::Optional::NO, "The number of shares"},
            {"min_coins", RPCArg::Type::AMOUNT, RPCArg::DefaultHint{"0.5% less than expected"}, "The least " + CURRENCY_UNIT + " that you accept"},
            {"min_units", RPCArg::Type::NUM, RPCArg::DefaultHint{"0.5% less than expected"}, "The least number of units that you accept"},
        },
        RPCResult{RPCResult::Type::OBJ, "", "", {
            {RPCResult::Type::STR_HEX, "txid", "The transaction with the order. The result comes in the same block"},
            {RPCResult::Type::STR, "expected", "The tokens that this would give if nobody else swaps, in the smallest units"},
            {RPCResult::Type::STR, "minimum", "With less than this, the shares come back"},
            {RPCResult::Type::STR_AMOUNT, "expected_coins", "The " + CURRENCY_UNIT + " that this would give if nobody else swaps"},
            {RPCResult::Type::STR_AMOUNT, "minimum_coins", "With less than this, the shares come back"},
        }},
        RPCExamples{HelpExampleCli("removeliquidity", "\"id\" 5000")},
        [](const RPCMethod& self, const JSONRPCRequest& request) -> UniValue
{
    const std::shared_ptr<CWallet> pwallet{GetWalletForJSONRPCRequest(request)};
    if (!pwallet) return UniValue::VNULL;
    EnsureVigilumRules();
    pwallet->BlockUntilSyncedToCurrentChain();
    const uint256 token{ParseHashV(request.params[0], "token")};
    const int64_t shares{request.params[1].getInt<int64_t>()};
    if (shares < 1 || shares > Consensus::MAX_TOKEN_SUPPLY) throw JSONRPCError(RPC_INVALID_PARAMETER, "Invalid number of shares");
    Consensus::Pool pool{NeedPool(*pwallet, token)};
    const auto expected{Consensus::RemoveLiquidity(pool, shares, 0, 0)};
    if (!expected) throw JSONRPCError(RPC_INVALID_PARAMETER, "This is too little, or more shares than there are");
    const CAmount min_coins{request.params[2].isNull() ? WithSlippage(expected->vglm) : AmountFromValue(request.params[2])};
    const int64_t min_units{request.params[3].isNull() ? WithSlippage(expected->tokens) : request.params[3].getInt<int64_t>()};
    if (min_units < 0) throw JSONRPCError(RPC_INVALID_PARAMETER, "min_units cannot be negative");
    LOCK(pwallet->cs_wallet);
    UniValue result{SendOrder(*pwallet, {.kind = Consensus::OrderKind::REMOVE, .token = token, .amount = shares, .second = min_coins, .minimum = min_units, .owner = {}}, "expected", expected->tokens)};
    result.pushKV("expected_coins", ValueFromAmount(expected->vglm));
    result.pushKV("minimum_coins", ValueFromAmount(min_coins));
    return result;
},
    };
}
} // namespace wallet
