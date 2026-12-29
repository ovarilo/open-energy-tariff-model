#!/usr/bin/env bash
set -euo pipefail

# Dependabot signs off with another address than its commit author address.
dependabot_author='dependabot[bot] <49699333+dependabot[bot]@users.noreply.github.com>'
dependabot_signer='dependabot[bot] <support@github.com>'

commits=$(git rev-list "$1..$2")
for commit in $commits; do
  author=$(git show -s --format='%an <%ae>' "$commit")
  signer=$author
  if [[ $author == "$dependabot_author" ]]; then
    signer=$dependabot_signer
  fi
  # --no-divider: a `---` line in the body, as in Dependabot messages, does not end the message.
  trailers=$(git show -s --format='%B' "$commit" | git interpret-trailers --parse --no-divider)
  if ! grep -Fxiq "Signed-off-by: $signer" <<< "$trailers"; then
    printf 'Missing author sign-off for %s (%s)\n' "$commit" "$author" >&2
    exit 1
  fi
done
