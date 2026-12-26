#!/usr/bin/env bash
# Join the public testnet of Vigilum. See README.txt.
cd "$(dirname "${BASH_SOURCE[0]}")" || exit 1
VIGILUM_PUBLIC=1 VIGILUM_SECOND_DIR="${VIGILUM_SECOND_DIR:-$HOME/.vigilum-public-testnet}" exec bash ./join.sh
