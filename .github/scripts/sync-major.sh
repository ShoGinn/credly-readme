#!/usr/bin/env bash
set -euo pipefail

major=${1:?Usage: bash .github/scripts/sync-major.sh v1}
[[ "$major" =~ ^v[0-9]+$ ]] || { echo 'Expected a major tag such as v1' >&2; exit 1; }
repo="repos/${GITHUB_REPOSITORY:-ShoGinn/credly-readme}"
releases=$(gh api --paginate "$repo/releases?per_page=100" --jq '.[] | select(.draft == false and .prerelease == false) | .tag_name')
latest=$(grep -Ex "$major\.[0-9]+\.[0-9]+" <<< "$releases" | sort -V | tail -1)
sha=$(gh api "$repo/commits/tags/$latest" --jq .sha)
[[ "$sha" =~ ^[0-9a-f]{40}$ ]]
current=$(gh api "$repo/git/matching-refs/tags/$major" --jq ".[] | select(.ref == \"refs/tags/$major\") | .object.sha")
if [[ "$current" == "$sha" ]]; then
  echo "$major already points to $latest ($sha)"
  exit 0
fi

if [[ "${2:-}" == --check ]]; then
  echo "pending=true" >> "$GITHUB_OUTPUT"
  exit 0
fi
echo "Syncing $major to $latest ($sha)"
if [[ -z "$current" ]]; then
  args=(-X POST "$repo/git/refs" -f "ref=refs/tags/$major")
else
  args=(-X PATCH "$repo/git/refs/tags/$major" -F force=true)
fi
gh api "${args[@]}" -f "sha=$sha" --silent
[[ "$(gh api "$repo/git/ref/tags/$major" --jq .object.sha)" == "$sha" ]]
