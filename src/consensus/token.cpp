// Copyright (c) 2026-present The Vigilum Core developers
// Distributed under the MIT software license, see the accompanying
// file COPYING or http://www.opensource.org/licenses/mit-license.php.

#include <consensus/token.h>

#include <consensus/pool.h>
#include <consensus/vote.h>
#include <crypto/common.h>
#include <hash.h>
#include <primitives/transaction.h>
#include <util/check.h>

#include <algorithm>
#include <string_view>
#include <vector>

namespace Consensus {
namespace {
constexpr size_t DATA_SIZE{32 + 8};
constexpr size_t PREFIX_SIZE{1 + DATA_SIZE + 1};
constexpr size_t TOKEN_SCRIPT_SIZE{PREFIX_SIZE + 2 + 32};
//! Starts the description of a new token. The last character is the version.
constexpr std::string_view LAUNCH_MARKER{"VGLMT1"};
} // namespace

bool IsTokenScript(const CScript& script)
{
    return script.size() == TOKEN_SCRIPT_SIZE && script[0] == DATA_SIZE && script[PREFIX_SIZE - 1] == OP_DROP &&
           script[PREFIX_SIZE] == OP_0 && script[PREFIX_SIZE + 1] == 32;
}

std::optional<TokenAmount> GetToken(const CScript& script)
{
    if (!IsTokenScript(script)) return std::nullopt;
    TokenAmount token;
    std::copy_n(script.data() + 1, 32, token.id.begin());
    const uint64_t amount{ReadLE64(script.data() + 1 + 32)};
    // CheckOutputTypes() refuses these outputs, so they never exist on the chain.
    if (amount == 0 || amount > uint64_t{MAX_TOKEN_SUPPLY}) return std::nullopt;
    token.amount = static_cast<int64_t>(amount);
    return token;
}

CScript WithoutToken(const CScript& script)
{
    return IsTokenScript(script) ? CScript(script.begin() + PREFIX_SIZE, script.end()) : WithoutBallot(script);
}

CScript MakeTokenScript(const TokenAmount& token, const CScript& owner)
{
    Assert(owner.IsPayToWitnessScriptHash());
    std::vector<unsigned char> data(DATA_SIZE);
    std::copy(token.id.begin(), token.id.end(), data.begin());
    WriteLE64(data.data() + 32, static_cast<uint64_t>(token.amount));
    CScript script;
    script << data << OP_DROP;
    script.insert(script.end(), owner.begin(), owner.end());
    return script;
}

bool TokenLaunch::IsValid() const
{
    const auto symbol_char{[](char c) { return (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9'); }};
    const auto name_char{[](char c) { return c >= ' ' && c <= '~'; }};
    return !symbol.empty() && symbol.size() <= MAX_TOKEN_SYMBOL && std::ranges::all_of(symbol, symbol_char) &&
           !name.empty() && name.size() <= MAX_TOKEN_NAME && std::ranges::all_of(name, name_char) &&
           name.front() != ' ' && name.back() != ' ' &&
           decimals <= MAX_TOKEN_DECIMALS && supply > 0 && supply <= MAX_TOKEN_SUPPLY;
}

CScript MakeTokenLaunchScript(const TokenLaunch& launch)
{
    // marker (6), decimals (1), supply (8), length of the symbol (1), symbol, name
    std::vector<unsigned char> data(LAUNCH_MARKER.begin(), LAUNCH_MARKER.end());
    data.push_back(launch.decimals);
    data.resize(data.size() + 8);
    WriteLE64(data.data() + data.size() - 8, static_cast<uint64_t>(launch.supply));
    data.push_back(static_cast<unsigned char>(launch.symbol.size()));
    data.insert(data.end(), launch.symbol.begin(), launch.symbol.end());
    data.insert(data.end(), launch.name.begin(), launch.name.end());
    return CScript{} << OP_RETURN << data;
}

std::optional<TokenLaunch> GetTokenLaunch(const CScript& script)
{
    constexpr size_t FIXED{LAUNCH_MARKER.size() + 1 + 8 + 1};
    if (script.empty() || script[0] != OP_RETURN) return std::nullopt;
    CScript::const_iterator pc{script.begin() + 1};
    opcodetype opcode;
    std::vector<unsigned char> data;
    if (!script.GetOp(pc, opcode, data) || pc != script.end() || data.size() < FIXED) return std::nullopt;
    if (!std::equal(LAUNCH_MARKER.begin(), LAUNCH_MARKER.end(), data.begin())) return std::nullopt;
    const size_t symbol_size{data[FIXED - 1]};
    const uint64_t supply{ReadLE64(data.data() + LAUNCH_MARKER.size() + 1)};
    if (data.size() < FIXED + symbol_size || supply > uint64_t{MAX_TOKEN_SUPPLY}) return std::nullopt;
    TokenLaunch launch{
        .symbol = std::string(data.begin() + FIXED, data.begin() + FIXED + symbol_size),
        .name = std::string(data.begin() + FIXED + symbol_size, data.end()),
        .decimals = data[LAUNCH_MARKER.size()],
        .supply = static_cast<int64_t>(supply),
    };
    // There is only one way to write a launch.
    if (!launch.IsValid() || MakeTokenLaunchScript(launch) != script) return std::nullopt;
    return launch;
}

std::optional<TokenLaunch> GetTokenLaunch(const CTransaction& tx)
{
    if (tx.IsCoinBase()) return std::nullopt;
    for (const CTxOut& out : tx.vout) {
        if (auto launch{GetTokenLaunch(out.scriptPubKey)}) return launch;
    }
    return std::nullopt;
}

uint256 GetNewTokenId(const COutPoint& first_input)
{
    return (TaggedHash("Vigilum/token") << first_input).GetSHA256();
}

bool TokenTally::Spend(const CScript& script)
{
    const auto token{GetToken(script)};
    if (!token) return true;
    // All outputs with one token together are at most its supply, so this cannot fail for outputs from the chain.
    int64_t& sum{m_left[token->id]};
    if (token->amount > MAX_TOKEN_SUPPLY - sum) return false;
    sum += token->amount;
    return true;
}

bool TokenTally::Check(const CTransaction& tx)
{
    bool launched{false};
    for (const CTxOut& out : tx.vout) {
        const auto launch{GetTokenLaunch(out.scriptPubKey)};
        if (!launch) continue;
        if (launched) return false;
        launched = true;
        // Nobody can have these tokens already, because the first input can be spent only once.
        if (!m_left.emplace(GetNewTokenId(tx.vin[0].prevout), launch->supply).second) return false;
    }
    for (const CTxOut& out : tx.vout) {
        auto token{GetToken(out.scriptPubKey)};
        if (const auto order{GetOrder(out)}) token = order->Tokens();
        if (!token) continue;
        const auto it{m_left.find(token->id)};
        if (it == m_left.end() || it->second < token->amount) return false;
        it->second -= token->amount;
    }
    return std::ranges::all_of(m_left, [](const auto& entry) { return entry.second == 0; });
}

} // namespace Consensus
