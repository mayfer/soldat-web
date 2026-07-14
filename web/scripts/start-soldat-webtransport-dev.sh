#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
WEB_DIR=$(cd -- "$SCRIPT_DIR/.." && pwd)

if [[ -n ${WT_CERT_FILE:-} || -n ${WT_KEY_FILE:-} ]]; then
  if [[ -z ${WT_CERT_FILE:-} || -z ${WT_KEY_FILE:-} ]]; then
    echo "WT_CERT_FILE and WT_KEY_FILE must be set together" >&2
    exit 2
  fi
  if [[ ! -s $WT_CERT_FILE || ! -s $WT_KEY_FILE ]]; then
    echo "WT_CERT_FILE and WT_KEY_FILE must point to readable files" >&2
    exit 2
  fi
else
  CERT_DIR=${WT_CERT_DIR:-${TMPDIR:-/tmp}/soldat-webtransport}
  mkdir -p -- "$CERT_DIR"
  umask 077
  WT_CERT_FILE="$CERT_DIR/localhost.crt"
  WT_KEY_FILE="$CERT_DIR/localhost.key"

  if [[ ! -s $WT_CERT_FILE || ! -s $WT_KEY_FILE ]] || \
    ! openssl x509 -checkend 86400 -noout -in "$WT_CERT_FILE" >/dev/null 2>&1; then
    openssl genpkey \
      -algorithm EC \
      -pkeyopt ec_paramgen_curve:P-256 \
      -out "$WT_KEY_FILE"
    openssl req -new -x509 \
      -sha256 -days 13 \
      -key "$WT_KEY_FILE" \
      -out "$WT_CERT_FILE" \
      -subj "/CN=localhost" \
      -addext "subjectAltName=DNS:localhost,IP:127.0.0.1" \
      -addext "basicConstraints=critical,CA:FALSE" \
      -addext "keyUsage=critical,digitalSignature" \
      -addext "extendedKeyUsage=serverAuth"
    echo "Generated a 13-day P-256 development certificate: $WT_CERT_FILE"
  else
    echo "Reusing development certificate: $WT_CERT_FILE"
  fi
fi

export WT_CERT_FILE WT_KEY_FILE
export WT_PORT=${WT_PORT:-4433}
# The native development listener binds IPv4; use an explicit loopback URL so
# browsers do not choose ::1 for localhost on dual-stack systems.
export WT_PUBLIC_URL=${WT_PUBLIC_URL:-https://127.0.0.1:${WT_PORT}${WT_PATH:-/wt}}

cd -- "$WEB_DIR"
exec bun run src/server/index.ts
