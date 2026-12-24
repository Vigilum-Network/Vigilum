# Copyright (c) 2026-present The Vigilum Core developers
# Distributed under the MIT software license, see the accompanying
# file COPYING or https://opensource.org/license/mit/.

# RandomX sets its own compiler flags, in its own directory. See src/randomx/README-VIGILUM.md.
function(add_randomx)
  # An unoptimized build would make proof of work checks far too slow.
  if(NOT CMAKE_BUILD_TYPE OR CMAKE_BUILD_TYPE STREQUAL "Debug")
    set(CMAKE_BUILD_TYPE Release)
  endif()
  set(BUILD_SHARED_LIBS OFF)
  set(CMAKE_POSITION_INDEPENDENT_CODE ON)
  add_subdirectory(randomx EXCLUDE_FROM_ALL)
endfunction()
add_randomx()
