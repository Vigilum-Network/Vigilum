RandomX in Vigilum
==================

- Source: https://github.com/tevador/RandomX, commit d59ab58 (v2.0.1 plus the fixes made up to
  14 December 2026). The algorithm is RandomX v2.
- Changed: only `src/configuration.h`, so that standard RandomX software and rented hashrate do not
  work directly. The salt is `Vigilum\x01`. The frequencies of three pairs of equivalent instructions
  differ (IROR_R/IROL_R 6/4, FADD_R/FSUB_R 15/17, FADD_M/FSUB_M 4/6). `doc/configuration.md` names
  exactly these pairs as safe to change.
- Left out: the audit reports. Four audits of RandomX **v1** from 2019 are in the source repository.
  We found **no independent audit of v2**.
- Upstream's `randomx-tests` contain hashes for the standard configuration and fail here by design.
  Vigilum's own check values are in `src/test/vigilum_pow_tests.cpp`.
