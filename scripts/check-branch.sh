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
# it exists to prevent, so every value parsed here is validated before it is
# trusted, and stderr is never merged into a parsed value.
#
# Usage: scripts/check-branch.sh

set -uo pipefail

ERRFILE=$(mktemp)
trap 'rm -f "$ERRFILE"' EXIT

die() { echo "  $*" >&2; exit 1; }
gh_err() { tr '\n' ' ' < "$ERRFILE" | sed 's/[[:space:]]*$//'; }

command -v gh >/dev/null 2>&1 \
  || die "gh not installed — cannot verify PR state. See .claude/rules/git-workflow.md"

branch=$(git branch --show-current)
[[ -n "$branch" ]] || die "detached HEAD — check out a branch first"

remote=$(git remote get-url origin 2>/dev/null) \
  || die "no 'origin' remote — cannot resolve the PR"

# Accept only github.com remotes; anything else (GHE, a proxy URL) would yield a
# garbage slug and silently query the wrong repo.
slug=$(sed -E 's#^git@github\.com:##; s#^ssh://git@github\.com/##; s#^https://([^@/]*@)?github\.com/##; s#/+$##; s#\.git$##; s#/+$##' <<< "$remote")
[[ "$slug" != "$remote" && "$slug" =~ ^[A-Za-z0-9._-]+/[A-Za-z0-9._-]+$ ]] \
  || die "origin is not a github.com repo ($remote) — check PR state by hand"

# Probe the repo for two reasons: a PR opened from a fork lives in the upstream
# repo, and `.full_name` is the repo's CURRENT slug, so a renamed or transferred
# repo with a stale origin URL resolves to the right owner instead of querying
# `head=<old-owner>:<branch>` and finding nothing.
probe=$(gh api "repos/$slug" --jq '"\(.full_name)\t\(.fork)\t\(.parent.full_name // "")"' 2>"$ERRFILE") \
  || die "could not read repos/$slug — $(gh_err)"
IFS=$'\t' read -r full_name is_fork parent <<< "$probe"

[[ "$full_name" =~ ^[A-Za-z0-9._-]+/[A-Za-z0-9._-]+$ ]] \
  || die "unexpected repo response for $slug (full_name='$full_name') — check PR state by hand"
[[ "$is_fork" == "true" || "$is_fork" == "false" ]] \
  || die "unexpected repo response for $slug (fork='$is_fork') — check PR state by hand"

head_owner=${full_name%%/*}
query_slug=$full_name
if [[ "$is_fork" == "true" ]]; then
  [[ -n "$parent" && "$parent" =~ ^[A-Za-z0-9._-]+/[A-Za-z0-9._-]+$ ]] \
    || die "$full_name is a fork with no readable parent — check PR state by hand"
  query_slug=$parent
fi

# -X GET with -f puts the params in the query string URL-encoded, so a branch
# containing & # or + cannot truncate the query. state=all is required: the
# default is open-only, which would hide every merged PR — the whole point here.
pr=$(gh api -X GET "repos/$query_slug/pulls" \
       -f "head=$head_owner:$branch" -f state=all -f per_page=1 \
       --jq '.[0] // empty | "\(.number)\t\(.state)\t\(.merged_at)"' 2>"$ERRFILE") \
  || die "PR lookup failed for $query_slug ($head_owner:$branch) — $(gh_err)"

if [[ -z "${pr//[[:space:]]/}" ]]; then
  echo "  no PR for $branch — safe to push"
  exit 0
fi

IFS=$'\t' read -r number state merged_at <<< "$pr"
[[ "$number" =~ ^[0-9]+$ ]] \
  || die "unexpected PR response for $head_owner:$branch (number='$number') — check by hand"

if [[ "$merged_at" != "null" ]]; then
  echo "  PR #$number is MERGED ($merged_at) — do not push." >&2
  echo "  Move the commit to a NEW branch off the default branch:" >&2
  echo "    .claude/references/git-workflow-detail.md" >&2
  exit 1
elif [[ "$state" == "closed" ]]; then
  die "PR #$number is CLOSED and not merged — stop and ask before pushing."
elif [[ "$state" != "open" ]]; then
  die "PR #$number has an unexpected state ('$state') — check by hand."
fi

echo "  PR #$number is OPEN — safe to push"
