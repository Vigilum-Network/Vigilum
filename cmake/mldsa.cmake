# Copyright (c) 2026-present The Vigilum Core developers
# Distributed under the MIT software license, see the accompanying
# file COPYING or https://opensource.org/license/mit/.

# mldsa-native, unmodified. See src/mldsa-native/README-VIGILUM.md. The portable C code is used on every
# platform, so all nodes run the same code. Its own randomness is off: the caller provides it.
add_library(mldsa_native OBJECT EXCLUDE_FROM_ALL mldsa-native/mldsa/mldsa_native.c)
target_compile_definitions(mldsa_native PRIVATE
  MLD_CONFIG_PARAMETER_SET=44
  MLD_CONFIG_NAMESPACE_PREFIX=vigilum_mldsa44
  MLD_CONFIG_NO_RANDOMIZED_API
  MLD_CONFIG_INTERNAL_API_QUALIFIER=static
)
target_include_directories(mldsa_native PRIVATE mldsa-native/mldsa)
set_target_properties(mldsa_native PROPERTIES POSITION_INDEPENDENT_CODE ON)
if(NOT CMAKE_BUILD_TYPE OR CMAKE_BUILD_TYPE STREQUAL "Debug")
  target_compile_options(mldsa_native PRIVATE $<$<NOT:$<C_COMPILER_ID:MSVC>>:-O2>)
endif()
