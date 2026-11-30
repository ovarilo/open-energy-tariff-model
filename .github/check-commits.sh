#!/usr/bin/env bash
set -euo pipefail

header_pattern='^[[:alpha:]][[:alnum:]-]*(\([^()[:cntrl:]]+\))?!?: [^[:space:]].*$'
commits=$(git rev-list "$1..$2")
for commit in $commits; do
  message=$(git show -s --format='%B' "$commit")
  subject=${message%%$'\n'*}
  remainder=${message#*$'\n'}
  if [[ ! $subject =~ $header_pattern ]] ||
    [[ $subject != "$message" && $remainder != $'\n'* ]]; then
    printf 'Invalid Conventional Commit %s (%s)\n' "$commit" "$subject" >&2
    printf 'Use "type(scope): description" and a blank line before any body or footers.\n' >&2
    exit 1
  fi
done
