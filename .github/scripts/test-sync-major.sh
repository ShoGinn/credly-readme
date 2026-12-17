#!/usr/bin/env bash
set -euo pipefail
sha=1111111111111111111111111111111111111111
gh() {
  case "$*" in
    *'/releases?'*) printf '%s\n' v1.2.9 v1.2.10 v2.0.0 v1.3.0-rc ;;
    *'/commits/tags/v1.2.10 '*) echo "$sha" ;;
    *'/git/matching-refs/tags/v1 '*) echo "$current_value" ;;
    *'/git/ref/tags/v1 '*) echo "$sha" ;;
    'api -X '*) echo "$3"; if [[ "$deny" == true ]]; then exit 1; fi ;;
    *) return 1 ;;
  esac
}
sync_tag() (
  current_value=$1
  deny=$2
  source .github/scripts/sync-major.sh v1 "${3:-}"
)
[[ "$(sync_tag "$sha" false)" == 'v1 already points to v1.2.10 '* ]]
[[ "$(sync_tag '' false)" == *POST ]]
[[ "$(sync_tag old false)" == *PATCH ]]
if result=$(sync_tag old true 2>&1); then exit 1; fi
[[ "$result" == *PATCH* && "$result" != *POST* ]]
[[ "$(GITHUB_OUTPUT=/dev/stdout sync_tag old false --check)" == pending=true ]]
