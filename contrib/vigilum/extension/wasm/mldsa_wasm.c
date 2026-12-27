// Copyright (c) 2026-present The Vigilum Core developers
// Distributed under the MIT software license, see the accompanying
// file COPYING or http://www.opensource.org/licenses/mit-license.php.

// Makes the same unmodified mldsa-native library that the node uses available to JavaScript.
// All cryptography is in the library; this file only passes data on.
#include <stddef.h>
#include <stdint.h>
#include <string.h>

#include "mldsa_native.h"

#define EXPORT(name) __attribute__((export_name(#name))) name

static uint8_t g_seed[MLDSA44_SEEDBYTES], g_public_key[MLDSA44_PUBLICKEYBYTES], g_secret_key[MLDSA44_SECRETKEYBYTES];
static uint8_t g_message[32], g_randomness[MLDSA44_RNDBYTES], g_signature[MLDSA44_BYTES];
static const uint8_t TX_CONTEXT[] = {'V', 'i', 'g', 'i', 'l', 'u', 'm', ' ', 't', 'x'}; // mldsa::TX_CONTEXT in src/mldsa.h
static const uint8_t MESSAGE_CONTEXT[] = {'V', 'i', 'g', 'i', 'l', 'u', 'm', ' ', 'm', 'e', 's', 's', 'a', 'g', 'e'}; // mldsa::MESSAGE_CONTEXT

uint8_t* EXPORT(seed)(void) { return g_seed; }
uint8_t* EXPORT(public_key)(void) { return g_public_key; }
uint8_t* EXPORT(message)(void) { return g_message; }
uint8_t* EXPORT(randomness)(void) { return g_randomness; }
uint8_t* EXPORT(signature)(void) { return g_signature; }

int EXPORT(make_key)(void) { return vigilum_mldsa44_keypair_internal(g_public_key, g_secret_key, g_seed); }

// As in src/mldsa.cpp and MLDSAKey::Sign(): sign with fresh randomness and check the result.
static int sign_for(const uint8_t* context, size_t context_size)
{
    uint8_t prefix[MLD_DOMAIN_SEPARATION_MAX_BYTES];
    const size_t size = vigilum_mldsa44_prepare_domain_separation_prefix(prefix, NULL, 0, context, context_size, MLD_PREHASH_NONE);
    if (size == 0) return -1;
    if (vigilum_mldsa44_signature_internal(g_signature, g_message, sizeof(g_message), prefix, size, g_randomness, g_secret_key, 0) != 0) return -1;
    return vigilum_mldsa44_verify(g_signature, g_message, sizeof(g_message), context, context_size, g_public_key);
}
int EXPORT(sign)(void) { return sign_for(TX_CONTEXT, sizeof(TX_CONTEXT)); }
int EXPORT(sign_message)(void) { return sign_for(MESSAGE_CONTEXT, sizeof(MESSAGE_CONTEXT)); } // never valid in a transaction

void EXPORT(wipe)(void)
{
    volatile uint8_t* secret[] = {g_seed, g_secret_key, g_randomness};
    const size_t sizes[] = {sizeof(g_seed), sizeof(g_secret_key), sizeof(g_randomness)};
    for (size_t i = 0; i < 3; ++i) for (size_t j = 0; j < sizes[i]; ++j) secret[i][j] = 0;
}

void* memcpy(void* to, const void* from, size_t size)
{
    uint8_t* t = to;
    const uint8_t* f = from;
    for (size_t i = 0; i < size; ++i) t[i] = f[i];
    return to;
}
void* memmove(void* to, const void* from, size_t size)
{
    uint8_t* t = to;
    const uint8_t* f = from;
    if (t < f) for (size_t i = 0; i < size; ++i) t[i] = f[i];
    else for (size_t i = size; i > 0; --i) t[i - 1] = f[i - 1];
    return to;
}
void* memset(void* to, int value, size_t size)
{
    uint8_t* t = to;
    for (size_t i = 0; i < size; ++i) t[i] = (uint8_t)value;
    return to;
}
int memcmp(const void* a, const void* b, size_t size)
{
    const uint8_t *x = a, *y = b;
    for (size_t i = 0; i < size; ++i) if (x[i] != y[i]) return x[i] < y[i] ? -1 : 1;
    return 0;
}
