#!/usr/bin/env bash
# check-branch.sh — refuse to green-light a push to a branch whose PR is gone.
#
# A squash merge leaves the source branch open and git accepts a later push to
# it: the push succeeds, prints a normal ref update, and the commit lands where
# the default branch never sees it. Nothing errors, so nothing prompts a second
# look. See .claude/references/git-workflow-detail.md.
#
# Exit 0 ONLY on a confirmed OPEN PR or a confirmed absence of one. Every other
# outcome — including any failure to determine the state — exits non-zero. A
# check that green-lights because its lookup broke reproduces the very failure
# it exists to prevent.
#
# Usage: scripts/check-branch.sh

set -uo pipefail

die() { echo "  $*" >&2; exit 1; }

command -v gh >/dev/null 2>&1 \
  || die "gh not installed — cannot verify PR state. See .claude/rules/git-workflow.md"

branch=$(git branch --show-current)
[[ -n "$branch" ]] || die "detached HEAD — check out a branch first"

remote=$(git remote get-url origin 2>/dev/null) \
  || die "no 'origin' remote — cannot resolve the PR"

# Accept only github.com remotes; anything else (GHE, a proxy URL) would yield a
# garbage slug and silently query the wrong repo.
slug=$(sed -E 's#^git@github\.com:##; s#^ssh://git@github\.com/##; s#^https://([^@/]*@)?github\.com/##; s#\.git$##; s#/$##' <<< "$remote")
[[ "$slug" != "$remote" && "$slug" =~ ^[A-Za-z0-9._-]+/[A-Za-z0-9._-]+$ ]] \
  || die "origin is not a github.com repo ($remote) — check PR state by hand"

# A PR opened from a fork lives in the upstream repo, so querying the fork would
# report "no PR" for a branch whose upstream PR is merged.
repo_json=$(gh api "repos/$slug" --jq '"\(.fork) \(.parent.full_name // "")"' 2>&1) \
  || die "could not read repos/$slug — ${repo_json//$'\n'/ }"
read -r is_fork parent <<< "$repo_json"
head_owner=${slug%%/*}
query_slug=$slug
if [[ "$is_fork" == "true" && -n "$parent" && "$parent" != "null" ]]; then
  query_slug=$parent
fi

# -X GET with -f puts the params in the query string URL-encoded, so a branch
# containing & # or + cannot truncate the query.
pr=$(gh api -X GET "repos/$query_slug/pulls" \
       -f "head=$head_owner:$branch" -f state=all -f per_page=1 \
       --jq '.[0] // empty | "\(.number) \(.state) \(.merged_at)"' 2>&1) \
  || die "PR lookup failed for $query_slug ($branch) — ${pr//$'\n'/ }"

if [[ -z "$pr" ]]; then
  echo "  no PR for $branch — safe to push"
  exit 0
fi

read -r number state merged_at <<< "$pr"
if [[ "$merged_at" != "null" ]]; then
  echo "  PR #$number is MERGED ($merged_at) — do not push." >&2
  echo "  Move the commit to a NEW branch off the default branch:" >&2
  echo "    .claude/references/git-workflow-detail.md" >&2
  exit 1
elif [[ "$state" == "closed" ]]; then
  die "PR #$number is CLOSED and not merged — stop and ask before pushing."
fi

echo "  PR #$number is OPEN — safe to push"
