#!/usr/bin/env bash
set -eu

ROOT=$(cd "$(dirname "$0")/../.." && pwd)
BASE_TARGET=${SOLDAT_BASE_ROOT:-"$ROOT/soldat-base-master"}
SOURCE_TARGET=${SOLDAT_SOURCE_ROOT:-"$ROOT/soldat-source"}
BASE_TAG=v0.2
SOURCE_REVISION=967097b7623f6e8b24b3bc7ad10d97a9367a99f0

if [ -d "$BASE_TARGET/shared/maps" ]; then
  echo "Soldat base already present at $BASE_TARGET"
elif [ -e "$BASE_TARGET" ]; then
  echo "Refusing to replace non-base path: $BASE_TARGET" >&2
  exit 1
else
  git clone --depth 1 --branch "$BASE_TAG" https://github.com/opensoldat/base.git "$BASE_TARGET"
fi

if [ -f "$SOURCE_TARGET/UPSTREAM_REVISION" ] && [ "$(cat "$SOURCE_TARGET/UPSTREAM_REVISION")" = "$SOURCE_REVISION" ] && [ -f "$SOURCE_TARGET/shared/mechanics/Sprites.pas" ]; then
  echo "Bundled OpenSoldat reference source already present at $SOURCE_TARGET"
elif [ -d "$SOURCE_TARGET/.git" ] && [ "$(git -C "$SOURCE_TARGET" rev-parse HEAD)" = "$SOURCE_REVISION" ]; then
  echo "OpenSoldat reference source already pinned at $SOURCE_TARGET"
elif [ -e "$SOURCE_TARGET" ]; then
  echo "Refusing to replace a different source checkout: $SOURCE_TARGET" >&2
  exit 1
else
  git clone --filter=blob:none --no-checkout https://github.com/soldat/soldat.git "$SOURCE_TARGET"
  git -C "$SOURCE_TARGET" fetch --depth 1 origin "$SOURCE_REVISION"
  git -C "$SOURCE_TARGET" checkout --detach "$SOURCE_REVISION"
fi
