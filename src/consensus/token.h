// Copyright (c) 2026-present The Vigilum Core developers
// Distributed under the MIT software license, see the accompanying
// file COPYING or http://www.opensource.org/licenses/mit-license.php.

#ifndef BITCOIN_CONSENSUS_TOKEN_H
#define BITCOIN_CONSENSUS_TOKEN_H

#include <consensus/amount.h>
#include <script/script.h>
#include <uint256.h>

#include <cstdint>
#include <map>
#include <optional>
#include <string>

class COutPoint;
class CTransaction;

/**
 * Tokens on Vigilum.
 *
 * An output holds tokens if its script is
 *     <40 bytes: id of the token (32), amount (8, little endian)> OP_DROP OP_0 <32 bytes: hash of the script of the owner>
 * The last part is an ordinary Vigilum address and its script alone decides who can spend the output. Because the tokens
 * are in the script of the output, every signature covers them and no other data format changes.
 *
 * A transaction can neither make nor lose tokens: for every token, what goes in must come out. The only exception is the
 * transaction that launches a token. It has one OP_RETURN output that describes the token, and makes the whole supply at
 * once. More can never be made. The id of the token is a hash of the first coin that the transaction spends. A coin can be
 * spent only once, so nobody can launch the same id again.
 */
namespace Consensus {

//! What launching a token costs at the start, on top of the normal mandatory fee. Goes to the fee pot. Votes can lower
//! it and raise it again, but never above this: see vote.h.
inline constexpr CAmount TOKEN_LAUNCH_FEE{10 * COIN};
//! Units of a token, so with all its decimals.
inline constexpr int64_t MAX_TOKEN_SUPPLY{1'000'000'000'000'000'000};
inline constexpr uint8_t MAX_TOKEN_DECIMALS{8};
inline constexpr size_t MAX_TOKEN_SYMBOL{10};
inline constexpr size_t MAX_TOKEN_NAME{40};

struct TokenAmount {
    uint256 id;
    int64_t amount{0};
    friend bool operator==(const TokenAmount&, const TokenAmount&) = default;
};

struct TokenLaunch {
    std::string symbol; //!< 1-10 capital letters and digits. NOT unique: anyone can take the same symbol.
    std::string name;   //!< 1-40 characters of ASCII, so that no letters can look like others
    uint8_t decimals{0};
    int64_t supply{0};
    bool IsValid() const;
    friend bool operator==(const TokenLaunch&, const TokenLaunch&) = default;
};

/** Whether an output has the form of an output with tokens. The amount can still be invalid. */
bool IsTokenScript(const CScript& script);
/** The tokens in an output, or nullopt if there are none. */
std::optional<TokenAmount> GetToken(const CScript& script);
/** The script that decides who can spend an output: without the part about tokens or a vote, if there is one. */
CScript WithoutToken(const CScript& script);
CScript MakeTokenScript(const TokenAmount& token, const CScript& owner);

std::optional<TokenLaunch> GetTokenLaunch(const CScript& script);
CScript MakeTokenLaunchScript(const TokenLaunch& launch);
/** The launch in this transaction, or nullopt if there is none. */
std::optional<TokenLaunch> GetTokenLaunch(const CTransaction& tx);
/** The id of a token that is launched by a transaction with this first input. */
uint256 GetNewTokenId(const COutPoint& first_input);

/** Checks that all tokens that go into a transaction come out again, and that a launch makes exactly its supply. */
class TokenTally
{
    //! For every token: what went in, minus what came out.
    std::map<uint256, int64_t> m_left;

public:
    /** Add the output that an input spends. */
    [[nodiscard]] bool Spend(const CScript& script);
    /** Call after Spend() for all inputs. */
    [[nodiscard]] bool Check(const CTransaction& tx);
};

} // namespace Consensus

#endif // BITCOIN_CONSENSUS_TOKEN_H
