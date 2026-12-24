# mldsa-native in Vigilum

This is [mldsa-native](https://github.com/pq-code-package/mldsa-native) **v2.1.0** (commit `c9999d77599a9f0f0281ad745ad59a83f177b22c`), an implementation of
ML-DSA (FIPS 204) by the Post-Quantum Cryptography Alliance of the Linux Foundation.

- The code is **unmodified**. The assembly backends (`mldsa/src/native`, `mldsa/src/fips202/native`,
  `mldsa/mldsa_native_asm.S`) are left out: Vigilum uses the portable C code everywhere.
- All settings are compiler definitions in `cmake/mldsa.cmake`. Vigilum uses ML-DSA-44 only.
- Vigilum's code calls it only through `src/mldsa.h`.
- **No independent audit of mldsa-native is known** (checked December 2026). Its C code is checked with a
  model checker for memory errors and undefined behaviour, see `SOUNDNESS.md`.
- `src/test/mldsa_tests.cpp` checks it with NIST's official ACVP vectors.
