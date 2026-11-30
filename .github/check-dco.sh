#!/usr/bin/env bash
set -euo pipefail

commits=$(git rev-list "$1..$2")
for commit in $commits; do
  author=$(git show -s --format='%an <%ae>' "$commit")
  trailers=$(git show -s --format='%B' "$commit" | git interpret-trailers --parse)
  if ! grep -Fxiq "Signed-off-by: $author" <<< "$trailers"; then
    printf 'Missing author sign-off for %s (%s)\n' "$commit" "$author" >&2
    exit 1
  fi
done
