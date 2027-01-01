#!/usr/bin/env bash
# Builds the evcc that the integration tests run, from a pinned commit: the
# commit id covers the sources, and evcc's go.sum covers the modules.
# Usage: scripts/evcc/build.sh <output binary>
set -euo pipefail

version=0.322.0
commit=7439b37eed6564b1c5710f03df46992b89ebc97e

mkdir -p "$(dirname "${1:?output binary}")"
out=$(realpath "$1")
src=$(mktemp -d)
trap 'rm -rf "$src"' EXIT

git -C "$src" init --quiet
git -C "$src" fetch --quiet --depth 1 https://github.com/evcc-io/evcc.git "$commit"
git -C "$src" checkout --quiet FETCH_HEAD

# The web interface is not built, but evcc embeds dist/ and needs a page there.
mkdir -p "$src/dist"
echo '<!doctype html>' >"$src/dist/index.html"

# Without the release tag, evcc reads its translations from the source folder.
cd "$src"
CGO_ENABLED=0 go build -trimpath -tags release -o "$out" \
  -ldflags "-X github.com/evcc-io/evcc/util.Version=$version" .
"$out" --version
