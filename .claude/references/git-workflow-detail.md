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

Observed: a handoff doc pushed onto the #495 branch after that PR merged,
orphaned at `8ca86e5`, recovered only because someone went looking for it.

### What to do with each result

| Result | Action |
|---|---|
| No PR, or PR open | Push. |
| **Merged** | The branch is finished. Start again from the default branch and move the commit: `git fetch origin main && git checkout -B <branch> origin/main && git cherry-pick <sha>`. |
| **Closed, not merged** | Stop and ask. Someone decided against this change; re-pushing silently resumes work that may have been abandoned on purpose. |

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

- A transient `gh api` failure is swallowed and reports "no PR — safe to push".
  Closing this means separating an empty result from a failed call on exit status.
- An open PR whose branch is behind a squash-merged ancestor has the same
  silent-orphan shape. Detecting it means comparing merge-base against the default
  branch, with false positives on legitimately stale branches.
