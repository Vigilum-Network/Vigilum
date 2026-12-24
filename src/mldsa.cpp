// Copyright (c) 2026-present The Vigilum Core developers
// Distributed under the MIT software license, see the accompanying
// file COPYING or http://www.opensource.org/licenses/mit-license.php.

#include <mldsa.h>

#define MLD_CONFIG_PARAMETER_SET 44
#define MLD_CONFIG_NAMESPACE_PREFIX vigilum_mldsa44
#define MLD_CONFIG_NO_RANDOMIZED_API
#include <mldsa-native/mldsa/mldsa_native.h>

#include <array>

namespace mldsa {

static_assert(SEED_SIZE == MLDSA44_SEEDBYTES);
static_assert(PUBLIC_KEY_SIZE == MLDSA44_PUBLICKEYBYTES);
static_assert(SECRET_KEY_SIZE == MLDSA44_SECRETKEYBYTES);
static_assert(SIGNATURE_SIZE == MLDSA44_BYTES);
static_assert(RANDOMNESS_SIZE == MLDSA44_RNDBYTES);

bool Verify(std::span<const unsigned char, SIGNATURE_SIZE> sig, std::span<const unsigned char> message,
            std::span<const unsigned char> context, std::span<const unsigned char, PUBLIC_KEY_SIZE> public_key)
{
    return vigilum_mldsa44_verify(sig.data(), message.data(), message.size(), context.data(), context.size(), public_key.data()) == 0;
}

bool MakeKey(std::span<unsigned char, PUBLIC_KEY_SIZE> public_key, std::span<unsigned char, SECRET_KEY_SIZE> secret_key,
             std::span<const unsigned char, SEED_SIZE> seed)
{
    return vigilum_mldsa44_keypair_internal(public_key.data(), secret_key.data(), seed.data()) == 0;
}

bool Sign(std::span<unsigned char, SIGNATURE_SIZE> sig, std::span<const unsigned char> message,
          std::span<const unsigned char> context, std::span<const unsigned char, RANDOMNESS_SIZE> randomness,
          std::span<const unsigned char, SECRET_KEY_SIZE> secret_key)
{
    // As in the library's own signing function, but with the caller's randomness.
    std::array<unsigned char, MLD_DOMAIN_SEPARATION_MAX_BYTES> prefix;
    const size_t prefix_size{vigilum_mldsa44_prepare_domain_separation_prefix(prefix.data(), nullptr, 0, context.data(), context.size(), MLD_PREHASH_NONE)};
    if (prefix_size == 0) return false;
    return vigilum_mldsa44_signature_internal(sig.data(), message.data(), message.size(), prefix.data(), prefix_size, randomness.data(), secret_key.data(), /*externalmu=*/0) == 0;
}

} // namespace mldsa
