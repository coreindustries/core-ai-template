#!/usr/bin/env bash
# -----------------------------------------------------------------------------
# assert-dependency-age.sh
# -----------------------------------------------------------------------------
# Fails if any dependency added or upgraded in the current branch was
# published to its registry less than MIN_AGE_HOURS ago (default: 72 = 3 days).
#
# Checks: package-lock.json, uv.lock, poetry.lock, Cargo.lock, go.sum and
# workflow `uses:` refs. Packages not from the public registry are logged as SKIP.
# Not parsed: pnpm-lock.yaml, yarn.lock, requirements*.txt.
#
# Enforces .claude/rules/dependency-security.md Rule 2.
# -----------------------------------------------------------------------------
set -euo pipefail

MIN_AGE_HOURS=${MIN_AGE_HOURS:-72}  # the one source of the cooldown length
BASE_REF=${BASE_REF:-origin/main}
NOW_EPOCH=$(date -u +%s)
MIN_AGE_SECONDS=$((MIN_AGE_HOURS * 3600))

RED=$'\033[0;31m'
YELLOW=$'\033[0;33m'
GREEN=$'\033[0;32m'
RESET=$'\033[0m'

command -v jq >/dev/null 2>&1 || { echo "${RED}ERROR:${RESET} jq is required"; exit 2; }
command -v curl >/dev/null 2>&1 || { echo "${RED}ERROR:${RESET} curl is required"; exit 2; }
command -v node >/dev/null 2>&1 || { echo "${RED}ERROR:${RESET} node is required"; exit 2; }
LOCK_ENTRIES="$(cd "$(dirname "$0")" && pwd)/lock-entries.mjs"

if ! git rev-parse "$BASE_REF" >/dev/null 2>&1; then
  echo "${YELLOW}WARN:${RESET} base ref $BASE_REF not found. Skipping age check."
  exit 0
fi

CHANGED=$(git diff --name-only "$BASE_REF"...HEAD -- \
  ':(glob)**/package-lock.json' ':(glob)**/pnpm-lock.yaml' ':(glob)**/yarn.lock' \
  ':(glob)**/uv.lock' ':(glob)**/poetry.lock' ':(glob)**/requirements*.txt' \
  ':(glob)**/Cargo.lock' ':(glob)**/go.mod' ':(glob)**/go.sum' \
  '.github/workflows/*.yml' '.github/workflows/*.yaml' 2>/dev/null || true)

if [[ -z "$CHANGED" ]]; then
  echo "${GREEN}OK:${RESET} no lockfile or workflow changes."
  exit 0
fi

OFFENDERS=()
SKIPPED=0

# -- helpers ------------------------------------------------------------------

_check_age() {
  # $1=ecosystem  $2=package  $3=version  $4=iso8601-publish-time
  local eco=$1 pkg=$2 ver=$3 published=$4
  local pub_epoch
  pub_epoch=$(date -u -d "$published" +%s 2>/dev/null || \
              date -u -jf "%Y-%m-%dT%H:%M:%S" "${published%.*}" +%s 2>/dev/null || echo 0)
  [[ "$pub_epoch" -eq 0 ]] && return 0
  local age=$((NOW_EPOCH - pub_epoch))
  if (( age < MIN_AGE_SECONDS )); then
    local hours=$((age / 3600))
    OFFENDERS+=("$eco: $pkg@$ver — published ${hours}h ago (< ${MIN_AGE_HOURS}h)")
  fi
}

_verify() {
  # $1=ecosystem $2=package $3=version $4=registry URL $5=jq filter for the
  # publish time ($v is the version). Fails closed: a lookup that errors or
  # returns no time is reported as an offender.
  local published
  if ! published=$(curl -fsSL "$4" | jq -r --arg v "$3" "$5") || [[ -z "$published" ]]; then
    OFFENDERS+=("$1: $2@$3 — could not verify its publish time ($4)")
    return 0
  fi
  _check_age "$1" "$2" "$3" "$published"
}

_changed_named() {
  # Changed files with basename $1, at any depth.
  grep -E "(^|/)${1//./\\.}\$" <<< "$CHANGED" || true
}

_check_lock() {
  # $1=lockfile  $2=ecosystem  $3=jq filter for the publish time. Checks the
  # (name, version) pairs that were not there at the merge base; comparing whole
  # files catches a version-only bump.
  local base old new name ver url skip
  base=$(git merge-base "$BASE_REF" HEAD)
  old=$( (git show "$base:$1" 2>/dev/null || true) | node "$LOCK_ENTRIES" "${1##*/}" | sort -u) \
    && new=$(node "$LOCK_ENTRIES" "${1##*/}" < "$1" | sort -u) || {
    echo "${RED}ERROR:${RESET} cannot read $1 (now or at the merge base); nothing in it was checked."
    echo "Next step: regenerate it with its package manager; see the parser error above (TOML needs python3 >= 3.11)."
    exit 2
  }
  while IFS=$'\t' read -r name ver url skip; do
    [[ -z "$name" ]] && continue
    if [[ -n "$skip" ]]; then
      echo "${YELLOW}SKIP:${RESET} $2: $name@$ver in $1 — $skip; no cooldown check"
      SKIPPED=$((SKIPPED + 1))
    else
      _verify "$2" "$name" "$ver" "$url" "$3"
    fi
  done < <(comm -13 <(echo "$old") <(echo "$new"))
}

_check_github_actions() {
  # Extract newly added/changed `uses: owner/repo@ref` refs from workflow files.
  # Actions are SHA-pinned with a `# vX.Y.Z` trailing comment (see
  # dependency-security.md Rule 1), so prefer the release tag's publish time and
  # fall back to the pinned commit's author date.
  # Every pipeline below is `|| true`-guarded: under `set -euo pipefail` a grep
  # that matches nothing (no workflow change, no `# vX.Y.Z` comment) or a curl
  # that 404s would otherwise kill the script silently with exit 1.
  local lines
  lines=$(git diff "$BASE_REF"...HEAD -- \
    '.github/workflows/*.yml' '.github/workflows/*.yaml' 2>/dev/null \
    | grep '^+[^+]' \
    | grep -E 'uses:[[:space:]]+[^./[:space:]][^/[:space:]]*/[^@[:space:]]+@[A-Za-z0-9]' \
    | sed 's/^+//' | sort -u || true)
  [[ -z "$lines" ]] && return 0

  # Seeded with the Accept header so the array is never empty — an empty
  # "${arr[@]}" is an unbound-variable error under `set -u` on bash < 4.4 (macOS).
  local -a curl_args=(-fsSL -H "Accept: application/vnd.github+json")
  [[ -n "${GITHUB_TOKEN:-}" ]] && curl_args+=(-H "Authorization: Bearer ${GITHUB_TOKEN}")

  while IFS= read -r line; do
    [[ -z "$line" ]] && continue
    local uses_val tag owner_repo ref published=""
    uses_val=$(sed -E 's/.*uses:[[:space:]]+([^[:space:]#]+).*/\1/' <<< "$line")
    tag=$(grep -oE '#[[:space:]]*v[0-9][^[:space:]]*' <<< "$line" \
      | sed -E 's/#[[:space:]]*//' | head -1 || true)
    owner_repo=${uses_val%%@*}
    ref=${uses_val#*@}
    [[ -z "$owner_repo" || -z "$ref" || "$owner_repo" == "$uses_val" ]] && continue

    # Reusable workflows (`owner/repo/.github/workflows/x.yml@ref`) → trim to owner/repo
    owner_repo=$(cut -d/ -f1,2 <<< "$owner_repo")

    [[ -z "$tag" && "$ref" =~ ^v[0-9] ]] && tag="$ref"
    if [[ -n "$tag" ]]; then
      published=$(curl "${curl_args[@]}" \
        "https://api.github.com/repos/${owner_repo}/releases/tags/${tag}" 2>/dev/null \
        | jq -r '.published_at // empty' || true)
    fi
    if [[ -z "$published" ]]; then
      published=$(curl "${curl_args[@]}" \
        "https://api.github.com/repos/${owner_repo}/commits/${ref}" 2>/dev/null \
        | jq -r '.commit.author.date // empty' || true)
    fi

    if [[ -n "$published" ]]; then
      _check_age "github-actions" "$owner_repo" "${tag:-${ref:0:12}}" "$published"
    fi
  done <<< "$lines"
  return 0
}

# -- run checks ---------------------------------------------------------------

# A deleted lockfile still shows in the diff; it has nothing to check.
_check_each() {
  # $1=lockfile basename  $2=ecosystem  $3=jq filter
  local file
  while IFS= read -r file; do
    if [[ -f "$file" ]]; then _check_lock "$file" "$2" "$3"; fi
  done < <(_changed_named "$1")
}

_check_each package-lock.json npm '.time[$v] // empty'
_check_each uv.lock pypi '.urls[0].upload_time_iso_8601 // empty'
_check_each poetry.lock pypi '.urls[0].upload_time_iso_8601 // empty'
_check_each Cargo.lock crates '.version.created_at // empty'
_check_each go.sum gomod '.Time // empty'
_check_github_actions

if [[ ${#OFFENDERS[@]} -gt 0 ]]; then
  echo "${RED}ERROR:${RESET} dependencies that fail the ${MIN_AGE_HOURS}h cooldown:"
  for f in "${OFFENDERS[@]}"; do
    echo "  ${YELLOW}✗${RESET} $f"
  done
  echo ""
  echo "See .claude/rules/dependency-security.md Rule 2."
  echo ""
  echo "Next step:"
  echo "  - Too new: wait until ${MIN_AGE_HOURS}h after publish and re-run the job, or pin the"
  echo "    previous version. An urgent security fix has no in-repo bypass: ask a"
  echo "    repository admin to merge over the red check, with the advisory ID in the PR."
  echo "  - Could not verify: re-run if the registry was unreachable; otherwise pin a"
  echo "    version the public registry has. For a private Go module, set GOPRIVATE in"
  echo "    that step's env."
  exit 1
fi

echo "${GREEN}OK:${RESET} all checked deps are ≥ ${MIN_AGE_HOURS}h old; $SKIPPED entries skipped (see SKIP lines)."
exit 0
