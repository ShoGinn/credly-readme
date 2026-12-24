#!/usr/bin/env bash
set -euo pipefail
sha=1111111111111111111111111111111111111111
GITHUB_REPOSITORY=example/badges
gh() {
  case "$*" in
    *'/releases?'*) printf '%s\n' v1.2.9 v1.2.10 v2.0.0 v1.3.0-rc ;;
    *'/commits/tags/v1.2.10 '*) echo "$sha" ;;
    *'/git/matching-refs/tags/v1 '*) echo "$current_value" ;;
    *'/git/ref/tags/v1 '*) echo "$readback" ;;
    'api -X '*)
      echo "$3"
      if [[ "$deny" == true ]]; then exit 1; fi
      [[ " $* " == *" sha=$sha "* ]] || return 1
      case "$3" in
        POST) [[ "$4" == "repos/$GITHUB_REPOSITORY/git/refs" && " $* " == *' ref=refs/tags/v1 '* ]] ;;
        PATCH) [[ "$4" == "repos/$GITHUB_REPOSITORY/git/refs/tags/v1" && " $* " == *' force=true '* ]] ;;
        *) return 1 ;;
      esac
      ;;
    *) return 1 ;;
  esac
}
sync_tag() (
  current_value=$1
  deny=$2
  readback=${4:-$sha}
  source .github/scripts/sync-major.sh v1 "${3:-}"
)
[[ "$(sync_tag "$sha" false)" == 'v1 already points to v1.2.10 '* ]]
result=$(sync_tag '' false)
[[ "$result" == *POST ]]
result=$(sync_tag old false)
[[ "$result" == *PATCH ]]
if result=$(sync_tag old true 2>&1); then exit 1; fi
[[ "$result" == *PATCH* && "$result" != *POST* ]]
if sync_tag old false '' 2222222222222222222222222222222222222222 >/dev/null; then
  echo 'Expected a mismatched tag readback to fail' >&2
  exit 1
fi
(
  output=$(mktemp)
  trap 'rm -f "$output"' EXIT
  GITHUB_OUTPUT="$output" sync_tag old true --check
  [[ "$(<"$output")" == pending=true ]]
)
