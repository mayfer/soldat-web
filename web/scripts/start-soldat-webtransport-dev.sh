#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
WEB_DIR=$(cd -- "$SCRIPT_DIR/.." && pwd)

HTTPS_ENABLED=0
while (($# > 0)); do
  case "$1" in
    --https)
      HTTPS_ENABLED=1
      ;;
    -h|--help)
      echo "Usage: bun run dev [--https]"
      echo "  --https  Serve HTTPS/WSS and include the public IPv4 in the dev certificate"
      exit 0
      ;;
    *)
      echo "Unknown development-server option: $1" >&2
      exit 2
      ;;
  esac
  shift
done

valid_ipv4() {
  local ip=$1 a b c d extra octet
  IFS=. read -r a b c d extra <<<"$ip"
  [[ -z ${extra:-} ]] || return 1
  for octet in "$a" "$b" "$c" "$d"; do
    [[ $octet =~ ^[0-9]{1,3}$ ]] || return 1
    ((10#$octet <= 255)) || return 1
  done
}

cert_has_dns() {
  local certificate=$1 name=$2
  openssl x509 -noout -text -in "$certificate" 2>/dev/null |
    grep -E "(^|[,[:space:]])DNS:${name}([,[:space:]]|$)" >/dev/null
}

cert_has_ip() {
  local certificate=$1 ip=$2 escaped_ip
  escaped_ip=${ip//./\\.}
  openssl x509 -noout -text -in "$certificate" 2>/dev/null |
    grep -E "(^|[,[:space:]])IP Address:${escaped_ip}([,[:space:]]|$)" >/dev/null
}

if ((HTTPS_ENABLED)); then
  if [[ -z ${PUBLIC_IPV4:-} ]]; then
    if ! command -v curl >/dev/null 2>&1; then
      echo "--https needs curl to detect the public IPv4; set PUBLIC_IPV4 explicitly" >&2
      exit 2
    fi
    PUBLIC_IPV4=$(curl -4 -fsS --max-time 5 https://api.ipify.org) || {
      echo "Could not detect the public IPv4; set PUBLIC_IPV4 explicitly" >&2
      exit 2
    }
  fi
  if ! valid_ipv4 "$PUBLIC_IPV4"; then
    echo "PUBLIC_IPV4 must be a valid IPv4 address (received: $PUBLIC_IPV4)" >&2
    exit 2
  fi
  export PUBLIC_IPV4
fi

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

  CERT_VALID=1
  if [[ ! -s $WT_CERT_FILE || ! -s $WT_KEY_FILE ]] || \
    ! grep -q '^-----BEGIN EC PRIVATE KEY-----' "$WT_KEY_FILE" || \
    ! openssl x509 -checkend 86400 -noout -in "$WT_CERT_FILE" >/dev/null 2>&1 || \
    ! cert_has_dns "$WT_CERT_FILE" localhost || \
    ! cert_has_ip "$WT_CERT_FILE" 127.0.0.1; then
    CERT_VALID=0
  fi
  if ((HTTPS_ENABLED)) && ! cert_has_ip "$WT_CERT_FILE" "$PUBLIC_IPV4"; then
    CERT_VALID=0
  fi

  if ((CERT_VALID == 0)); then
    SUBJECT_ALT_NAME="DNS:localhost,IP:127.0.0.1"
    if ((HTTPS_ENABLED)); then
      SUBJECT_ALT_NAME+=",IP:$PUBLIC_IPV4"
    fi
    # Traditional SEC1 encoding is accepted by both Bun/BoringSSL and the
    # native QUIC adapter on macOS; LibreSSL's PKCS#8 output is not.
    openssl ecparam -name prime256v1 -genkey -noout -out "$WT_KEY_FILE"
    openssl req -new -x509 \
      -sha256 -days 13 \
      -key "$WT_KEY_FILE" \
      -out "$WT_CERT_FILE" \
      -subj "/CN=localhost" \
      -addext "subjectAltName=$SUBJECT_ALT_NAME" \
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
if ((HTTPS_ENABLED)); then
  if ! cert_has_ip "$WT_CERT_FILE" "$PUBLIC_IPV4"; then
    echo "The supplied certificate does not cover public IPv4 $PUBLIC_IPV4" >&2
    exit 2
  fi
  export HTTPS_CERT_FILE=$WT_CERT_FILE
  export HTTPS_KEY_FILE=$WT_KEY_FILE
  export WT_PUBLIC_URL=${WT_PUBLIC_URL:-https://${PUBLIC_IPV4}:${WT_PORT}${WT_PATH:-/wt}}
  echo "HTTPS development URL: https://${PUBLIC_IPV4}:${PORT:-3000}"
else
  export WT_PUBLIC_URL=${WT_PUBLIC_URL:-https://127.0.0.1:${WT_PORT}${WT_PATH:-/wt}}
fi

cd -- "$WEB_DIR"
exec bun run src/server/index.ts
