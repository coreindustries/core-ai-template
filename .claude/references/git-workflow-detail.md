# Git Workflow — Detail

Loaded on demand. The always-loaded rule is `.claude/rules/git-workflow.md`.

## Pushing to a branch that already has a PR

`make check-branch` resolves the current branch's PR and fails closed on anything
but OPEN or no-PR. Re-run it before **every** push to a branch that has a PR, not
just the first.

### Why the check exists

The failure it prevents is silent. A squash merge does not close the source
branch, and git does not reject a later push to it — the push succeeds, prints a
normal ref update, and the commit lands where the default branch will never see
it. Nothing errors, so nothing prompts a second look.

Observed in another repository: a handoff doc pushed onto a branch after its PR
had merged, orphaned on a commit no branch pointed at, found only because someone
went looking for it. The PR and commit ids are not from this repo; don't look them
up here.

### What to do with each result

| Result | Action |
|---|---|
| No PR, or PR open | Push. |
| **Merged** | The branch is finished. Move the commit to a **new** branch — reusing the name leaves the merged PR as the newest one for that head, so `check-branch` would refuse it forever. |
| **Closed, not merged** | Stop and ask. Someone decided against this change; re-pushing silently resumes work that may have been abandoned on purpose. |

### Recovering a commit from a merged branch

```bash
git remote set-head origin --auto      # a fresh clone often has no origin/HEAD
base=$(git symbolic-ref --short refs/remotes/origin/HEAD | sed 's#^origin/##')
git fetch origin "$base"
git checkout -b <new-branch-name> "origin/$base"
git cherry-pick <sha>
```

Use a name you have not used before. `check-branch` resolves a branch's PR by
head name, so a recreated branch still matches its merged PR.

### Checking by hand

Use REST, not porcelain — `gh pr view` needs GraphQL, which these sessions cannot
reach (`HTTP 403: GitHub GraphQL is not available from Claude Code sessions`).

REST reports a merged PR as `state: "closed"` with `merged_at` set, so read
`merged_at`. `state` alone cannot separate merged from closed-unmerged, which is
the whole distinction above:

```bash
gh api "repos/{owner}/{repo}/pulls?head={owner}:{branch}&state=all&per_page=1" \
  --jq '.[0] // empty | "#\(.number) state=\(.state) merged_at=\(.merged_at)"'
```

`// empty` is load-bearing: without it, `.[0]` on an empty array interpolates
nulls into the literal string `"null null null"`, which a naive caller reads as a
PR numbered `null` in state `null` — a fabricated green light.

### Known gaps

The check fails closed: anything it cannot determine exits non-zero rather than
reporting "safe to push". These are cases it reports nothing useful about.

- An open PR whose branch is behind a squash-merged ancestor has the same
  silent-orphan shape. Detecting it means comparing merge-base against the default
  branch, with false positives on legitimately stale branches.
- A PR opened in a fork against that same fork reads as "no PR": the check
  redirects to `.parent` whenever the repo is a fork. A fork of a fork is not
  followed to `.source` either.
- The local branch name is what gets queried, so a branch configured to push to a
  differently named upstream is checked under the wrong name.
