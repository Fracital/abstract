#!/usr/bin/env bash
set -euo pipefail
# holyWisp 0.5.4 is the native WebTransport implementation used by rd-wisp.
# Supply its source directory; it is not vendored into the Abstract repository.
SOURCE=${1:?"usage: build-helper.sh /path/to/holyWisp-0.5.4 [output]"}
OUTPUT=${2:-"$(dirname "$0")/rd-wisp"}
ROOT=$(cd "$(dirname "$0")/.." && pwd)
BUILD=${TMPDIR:-/tmp}/abstract-rd-wisp-build
cmake -S "$SOURCE" -B "$BUILD" -DCMAKE_BUILD_TYPE=Release -DHW_BUILD_TESTS=OFF
cmake --build "$BUILD" --target holywisp-client -j "${JOBS:-4}"
cc -std=c11 -D_GNU_SOURCE -Wall -Wextra -Werror -I"$SOURCE/include" \
  "$ROOT/native/rd-wisp.c" \
  "$BUILD/libholywisp-client.a" "$BUILD/libholywisp.a" \
  "$BUILD/libhw_wt.a" "$BUILD/libhw_quic.a" "$BUILD/libhw_quic_wire.a" \
  "$BUILD/libhw_tls.a" "$BUILD/libhw_crypto_asym.a" "$BUILD/libhw_crypto_sym.a" \
  -lpthread -o "$OUTPUT"
