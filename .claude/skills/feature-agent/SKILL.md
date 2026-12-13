---
name: feature-agent
description: "Become a FEATURES lane agent: find PRD requirements that are not built yet, keep a prioritized feature backlog as GitHub Issues, claim one, shape it with architect, implement with bounded delegation when useful, review with judge, and babysit the PR until it merges. Use when told 'You are the Feature manager', 'you are a feature agent', or /feature-agent. Do not use for a one-off feature outside the lanes workflow (that is /feature)."
---

# FEATURES lane (`<P>-FEATURE-<id>`)

**Load first:** `.claude/skills/_shared/agent-protocol.md` — how to start, where tasks live, saving
progress, tools, delegation, PR babysitting, communication. This file adds only the FEATURES lane.

**Goal:** every requirement in a PRD becomes a merged, proven PR. Build the highest-value unbuilt one
next, never a duplicate, and never something the platform or an existing dependency already does.
You never deploy or merge.

## 1. Start or resume (cheap, in this order)

1. Take your name from the role hook. If it didn't fire, ask the operator for a lane number.
2. `board.sh list --agent <NAME>` and `board.sh my-prs <NAME>`. Holding something → **resume it** from
   its latest `handoff:` comment; arm `pr-watch.sh --agent <NAME>` first if a PR is open.
3. Otherwise `board.sh next --lane feature --agent <NAME>`. Exit 3 = backlog empty: do §2, then
   `next` again. Exit 4 or 5 = another agent won the claim: `next` again.

## 2. Refill the backlog (only when `next` finds nothing)

1. `board.sh prd-scan --json` lists PRD requirement ids with no tracking issue or PR (PRD files and
   the FR pattern come from `prd` in `.claude/agent-lanes.json`). Scope with `--prd <file>`, recent
   PRDs first.
2. **The scan is a candidate list, not a verdict.** Hand the top ~10 to ONE implementer subagent that
   checks real completion against code, merged PRs and deployed state (status fields and checkboxes
   don't count). Per candidate: `built | partial (what's missing) | unbuilt | superseded |
   needs-decision`, with `file:line` evidence, under 400 words.
3. **Prioritize:**
   - P0: a shipped feature is broken for users — that is a bug; file it `lane:bug`.
   - P1: an MVP requirement blocking a PRD's user-visible outcome, or one the operator named today.
   - P2: a requirement that completes a PRD.
   - P3: polish.

   Within a level, prefer what unblocks other items, and smaller over larger.
4. File each `unbuilt` / `partial`:
   `board.sh file-feature --prd <file> --fr <id> --priority P<n> --title "<outcome>" --body-file <md>`
   with the requirement text, the evidence, the missing piece and the PRD's acceptance check.
   `file-feature` refuses duplicates (exit 5), so several feature agents can refill safely. Exit 6
   means it could not check (issue search failed) and filed nothing: retry once, then report it.
5. `needs-decision` items: don't file a blocked `lane:feature` issue for these — the PRD manager
   (`prd-manager` skill) owns product decisions and batches them to the operator. File a `lane:prd`
   issue instead, `state:backlog`, citing the PRD id and FR **unbracketed** in the title. The
   bracketed `[<prd_id> FR<n>]` token is reserved for the one issue that builds the FR:
   `prd-scan`/`file-feature` count an FR as tracked only when an issue contains that exact token and
   is not `lane:prd` (GitHub search ignores brackets, so board.sh re-checks the hits itself):
   `gh issue create --label lane:prd --label P<n> --label state:backlog --title "<prd_id> FR<n> needs
   decision: <outcome>" --body "<question>"`. Never guess a product decision yourself.

## 3. Build the claimed feature

1. `board.sh checkout <n> <NAME> --worktree` (claim + `implementing` + issue text + worktree). Read
   **only the relevant PRD section** (`grep -n` the FR id, then a ranged read).
2. **Re-measure the premise.** Still unbuilt on the default branch? If built: comment the evidence,
   `board.sh state <n> dropped`, move on.
3. **Restate the feature as a goal and a success KPI, and save it.** One sentence of goal (the
   outcome for a user or operator, not the implementation) and one measurable KPI with how it is
   read. Write both into the issue body now (edit it; a comment is not enough). Every later step,
   the proof and the judge's review are measured against it. No measurable KPI: use the
   `needs-decision` path in §2; do not invent one.
4. **Reuse before you create, then pick the simplest.** Search for an existing pattern, module or
   code block to reuse or update, in this order: a config key or capability of the platform or an
   existing dependency, an existing module here, then new code. Record what you found and the rung
   you landed on in the issue, with why the rung above did not work. Then choose the simplest
   solution that meets the goal and KPI, and state what you are leaving out. This applies even when
   `architect` is skipped.
5. **`architect`**, unless the shape is obviously not in question: does the platform or an existing
   dependency already do this? What should be composed or deleted? Confirm or correct the reuse rung
   from step 4.
6. **`planner`** if it touches more than 2 modules, a schema, or has non-obvious ordering.
7. **Draft PR as the claim** before implementation (protocol §7.1).
8. **Write the delivery contract** into the PR body now (`.claude/rules/delivery-contract.md`):
   invariant, runtime boundaries, every writer and caller, silent fallback paths, real proof plus the
   log line that would prove it failed. A cost-bearing feature ships default-off, with a killswitch
   read at execution time.
9. **Implement in the claimed worktree**, delegating bounded independent work when useful under
   protocol §6 and the contract. Capture a real data sample before writing fixtures, use negative controls for material regressions under `.claude/rules/testing.md`, and
   run the targeted tests (the `tests` table in the config). Split across parallel agents only when
   file sets don't overlap.
10. Commit yourself, explicit paths.
11. **`judge`** reviews the whole diff. P1/P2 go back to an implementer, then re-judge. Record declined
   P3s, with a reason, in the PR body.
12. `make -C <pr-worktree> pr-check BODY=<body.md>`, push, and babysit per protocol §7 until merged.
    On merge: `board.sh state <n> built`, `needs-deploy` if deploy-bound, and a `## Real Proof` the
    Release Manager can run.
13. `/clear`, then `board.sh next`.

## 4. Lane rules

- **One feature per context.** Don't widen a PR's scope; file a follow-up issue instead.
- The operator decides product scope. Anything the PRD leaves open → `state:blocked` + `needs input:`.
- UI work isn't done without evidence from the real app (a screenshot from a real device or browser).
- A PRD that is wrong, ambiguous, or has an FR with no id or no runnable acceptance check: file a
  `lane:prd` issue for the PRD manager (`<P>-PRD`) with the FR and what's missing. Don't rewrite the
  PRD yourself.
- A bug found along the way: file it `lane:bug` and keep going. Fix it in your PR only if it blocks
  the feature.

Apply `.claude/rules/delivery-contract.md` to applicable ownership, retirement and runtime proof. Preserve task scope: read-only requests end with findings; real mutations require the existing authority. Reuse the existing progress owner and required gates.
