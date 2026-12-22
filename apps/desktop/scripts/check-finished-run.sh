#!/usr/bin/env bash
# Checks that a release can be drafted from an earlier run of release-app.yml,
# and prints its version and tag as step outputs:
#
#   GITHUB_REPOSITORY=<owner/repo> GITHUB_REF=refs/heads/main check-finished-run.sh <run id>
#
# The run must be a tag's own run of that workflow, with every installer built,
# and the tag must still point at the commit it built.
set -euo pipefail

fail() { echo "::error::$1" >&2; exit 1; }

run="${1:-}"
api="repos/$GITHUB_REPOSITORY"
[[ "$run" =~ ^[0-9]+$ ]] || fail "finish_run must be a run's id (the number in its address)"
[ "$GITHUB_REF" = refs/heads/main ] || fail "Finish a release from main, not $GITHUB_REF"

IFS=$'\t' read -r event workflow tag sha < <(gh api "$api/actions/runs/$run" --jq '[.event, .path, .head_branch, .head_sha] | @tsv')
[ "$event" = push ] && [ "$workflow" = .github/workflows/release-app.yml ] || fail "Run $run isn't a tagged desktop release"
[[ "$tag" =~ ^klose-app-v[0-9]+\.[0-9]+\.[0-9]+$ ]] || fail "Run $run is for $tag, not a klose-app-v tag"

now="$(gh api "$api/commits/$tag" --jq .sha)"
[ "$now" = "$sha" ] || fail "$tag points at $now now, but run $run built $sha"

built="$(gh api "$api/actions/runs/$run/jobs?per_page=100" --jq '[.jobs[] | select(.name | startswith("build (")) | select(.conclusion == "success")] | length')"
[ "$built" -eq 3 ] || fail "Run $run built $built of 3 installers"

echo "version=${tag#klose-app-v}"
echo "tag=$tag"
