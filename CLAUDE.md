# CLAUDE.md

Apply [Simplest complete solution](.claude/rules/code-quality.md#simplest-complete-solution)
to planning, implementation, documentation and review.

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What This Is

This is a **project template** for AI agent-assisted development. There is no `src/` or `tests/` directory yet — those are created when the template is used for a specific project. A new project starts with `/init`: research existing solutions, fill in `prd/00_brief.md`, then `prd/00_technology.md` and the `{placeholder}` commands.

## Document Hierarchy

Understanding how the pieces fit together is critical:

```
CLAUDE.md (this file)          → Top-level guidance, commands, architecture
├── CONTRIBUTING.md            → Contributor workflow and standards
├── Makefile                   → One-command setup, dev, test, quality
├── scripts/                   → Utility scripts (scan-secrets.sh, statusline/)
├── .gitleaks.toml             → Secret & PII scanning config (gitleaks)
├── prd/
│   ├── 00_index.md            → Feature tracking, tech stack summary
│   ├── 00_brief.md            → Goal, metrics, security, architecture (CI-gated)
│   ├── 00_technology.md       → TEMPLATE: technology choices + all commands
│   ├── _prd_template.md       → PRD template for new features
│   ├── _task_template.md      → Task tracking template
│   ├── _changelog_template.md → Changelog with breaking change policy
│   └── tasks/                 → Long-running feature progress tracking
├── docs/
│   ├── codex.md                → Codex runtime guide: skills, subagents, worktrees, hooks
│   ├── adopt-best-practices.md → Self-contained kit to land into ANY existing repo
│   ├── decisions/              → ADRs: read before proposing architectural changes
│   ├── coordination/           → Cross-repo coordination tracking (incoming/outgoing)
│   └── solutions/              → Knowledge capture from /compound skill
├── .claude/rules/             → 17 universal rules: 10 always loaded, 7 path-scoped
├── .claude/rules-available/   → 11 opt-in rules (symlink to enable)
├── .claude/references/        → On-demand references (loaded by skills)
├── .claude/skills/            → 43 slash commands (invoke with /name)
├── .claude/agents/            → 11 specialized agents (see _template.md for structure)
├── .claude/agent-lanes.json   → Agent lanes config (environment ladder, PRD layout, name prefix)
├── .claude/mcp.json           → MCP server configuration template
├── .agents/skills             → Symlink to .claude/skills, for Codex's skill discovery
└── .codex/hooks.json          → Codex project hooks (UserPromptSubmit lane-role adapter)
```

**Key**: `.claude/rules/*.md` files are **automatically loaded** into context — those with `paths:` frontmatter (testing, dependency security, database migrations, Claude API, runtime confirmation, Node error handling, UI QA gate) only when a matching file is read or edited. Do not duplicate their content here. They are the **source of truth** for universal standards (code quality, testing, error handling, git workflow, security-core, secrets hygiene, dependency security, database migrations, delivery contract, AI agent patterns, Claude API, runtime confirmation, Node error handling, UI QA gate, quality checks, task management, guardrails). Long rationale and examples live in `.claude/references/*-detail.md`. Native acceptance uses `/apple-verify`; storage details live in `.claude/references/apple-persistence.md`. Native Apple guidance shares `apple-native.md` across the macOS and iOS presets, with model selection in `.claude/references/apple-ai-models.md`. Platform-specific rules live in `rules-available/` and must be symlinked into `rules/` to activate. Use `make enable-web`, `make enable-python`, `make enable-api`, `make enable-apple`, `make enable-macos`, `make enable-ios`, `make enable-android`, `make enable-mobile`, or `make enable-docker`.

## Commands

All commands are defined in `prd/00_technology.md` and wrapped by `Makefile`. Run `make help` for the full list. Key targets:

```bash
make setup          # First-time project setup
make dev            # Start development server
make test           # Run all tests
make quality        # Full pipeline: lint + typecheck + security + secrets + tests
make scan-secrets   # Secret & PII scanning (gitleaks)
make pr-check BODY=body.md  # PR gates locally, before a push (run with -C <pr-worktree>)
make lanes-init     # Agent lanes: validate .claude/agent-lanes.json, create labels
make lanes-test     # Agent lanes: tooling + hook tests (no network)
```

For individual commands (`{lint_fix}`, `{test_unit}`, etc.), see `prd/00_technology.md`.

## Architecture

**Directory structure** (after project setup):
```
src/{project_name}/              # Source code
├── api/                         # Routes (thin — delegate to services)
├── services/                    # Business logic
├── models/                      # Request/response schemas
├── db/                          # Database singleton + utilities
└── logging/                     # Structured + audit logging
tests/
├── unit/                        # No I/O, mock externals
└── integration/                 # Real database, use fixtures
docs/
├── decisions/                   # ADRs (read before proposing architecture changes)
└── solutions/                   # Knowledge capture from /compound skill
```

**Key patterns**: Database singleton, environment-based config, structured logging with separate audit logger, service-layer business logic.

## Architectural Decisions

Before proposing changes to project architecture, patterns, or dependencies, check `docs/decisions/` for existing ADRs. These document why current patterns exist and what must not change. Run `/adr` to capture new decisions.

## Agent Routing

**Default model:** `sonnet` (set in `.claude/settings.json`). Opus and fable are reserved for the three-stage design chain below — do not override any other agent upward to Opus.

**Model pins use short-form aliases** (`fable` / `opus` / `sonnet` / `haiku` / `inherit`), never dated IDs like `claude-sonnet-5`. An alias tracks the current generation, so a model upgrade needs no edit and no agent silently pins to a retired version. Dated IDs belong only in application code and API examples, where the alias is not a valid model identifier. The pins live in `.claude/agent-models.json` and are written into agent frontmatter by `node scripts/sync-agent-models.mjs`; edit the config, not the frontmatter. CI enforces that they match.

**Proportionate delegation.** Handle direct lookups and routine edits locally. Delegate bounded independent work when useful, retain shared mutations and synthesis with the parent, and use the design-chain routing below. The mandatory judge remains the final gate.

**Opus routing — the design chain, and nothing else.** Three stages, each answering a different question. Run them in order; skip `architect` and `planner` when they don't apply, never skip `judge`, and never reorder them.

- **`architect` agent — "what should exist?"** Invoke *before* planning a feature that adds a module, a dependency, or a schema change. Returns the smallest shape that fully delivers the requirement, naming the **reuse rung** it landed on: configuration → existing dependency's capability → composing existing first-party modules → new code. Landing on "new code" without a stated reason the three rungs above it failed is a finding against the proposal. Also names superseded mechanisms to retire when replacing an existing responsibility; a new feature need not invent unrelated deletion. Do NOT invoke for a change whose shape is already agreed.
- **`planner` agent — "in what order?"** Invoke after the shape is agreed, for any task touching more than two modules, involving schema changes, or with non-obvious sequencing. Produces ordered, file-level steps. Do NOT invoke for single-file changes, and do not use it to decide the shape — that is `architect`.
- **`judge` agent — "what does it break?"** Invoke on **every** change before its PR leaves draft (or before the final commit when there is no PR), and again after fixing its P1/P2 findings. There is no size exemption: one-line fixes are where "obviously safe" goes unchecked, and on a small diff the review is short, so it costs little. Reviews the diff adversarially for new failure modes, not for whether it does what the author claims. Produces P1/P2/P3 findings with `file:line` citations; the verdict goes in the PR body.

Each agent's file carries role boundaries. Invoke architect and planner at the decision points above; judge remains mandatory for every change. Cost or productivity claims require actual usage records, not model-tier assumptions.

**Subagent cost discipline — the cheapest tier that can do the job.** Walk this ladder top-down and stop at the first rung that fits:

1. **No agent.** If it is one `Grep`/`Glob`/`Read`/`Bash` away, do it directly.
2. **`haiku`** — lookups, listing, scanning, formatting: `codebase-researcher`, or `Agent` with `model: "haiku"`. Do NOT use `general-purpose` for lookups.
3. **`sonnet`** — implementation, tests, multi-file research, reviews other than `judge`: `Explore`, the sonnet-pinned project agents, or `Agent` with `model: "sonnet"`. This is the default for any subagent that writes code.
4. **`opus` / `fable`** — only `architect`, `planner`, `judge`, through their pins (`architect` and `judge` on `fable`, `planner` on `opus`).

- **Always pass `model:` explicitly** when calling a built-in agent (`general-purpose`, `Explore`, `Plan`). Without it the agent inherits the session model, which may be Opus if the user switched, and that quietly moves routine work up a tier.
- **Delegate bounded work, keep the verdict.** Independent research or implementation may use subagents; avoid delegation merely because more than two files need reading. The parent integrates compact evidence and retains shared mutations.
- **Project agents** (`.claude/agents/`) have their models pinned in frontmatter. Never override one upward.
- Rules for code-writing subagents (worktree isolation, what a brief states) are in `.claude/rules/ai-agent-patterns.md` → "Delegating to Subagents".

## PR / Issue Labels

The canonical label set lives in `.github/labels.yml` and is reconciled with the live repo by `.github/workflows/labels-sync.yml`. Path-based area labels (`area/python`, `area/database`, etc.) are auto-applied by `.github/workflows/labeler.yml` based on `.github/labeler.yml` rules.

When opening a PR, apply at minimum:
- One **type** label (`feature`, `bug`, `docs`, `chore`, `refactor`, `test`, `performance`, `security`, `breaking`).
- One **priority** label (`P0`–`P3`) if not P3 default. The same four labels prioritize issues, including agent-lane issues; there is no `priority/*` set.
- `codex` if requesting cross-model review.

The PR template includes a Labels checklist. Agent-lane labels (`lane:*`, `state:*`, `agent:*`, `needs-deploy`) are defined in the "Agent lanes" section of `labels.yml`; `make lanes-init` creates them plus `P0`–`P3` in a fresh repo before labels-sync has run.

## Agent Lanes

A session whose first prompt is "You are the Release Manager", "You are the Feature manager", "You handle bug fixes" or "You are the PRD manager" becomes a standing lane agent (hook: `.claude/hooks/agent-role.sh`). It follows `.claude/skills/_shared/agent-protocol.md` plus its lane skill, coordinates only through GitHub Issues via `scripts/dev/board/board.sh`, and reads every project-specific value from `.claude/agent-lanes.json`. Setup and launch: README.md, "Running the agent lanes".

## Cross-Repo Coordination

When work crosses a repository boundary (a schema change in another repo blocks shipping here, an ops task another team must complete first, etc.), open a coordination doc under `docs/coordination/` rather than rely on chat. See `docs/coordination/README.md` for the lifecycle and frontmatter schema, and `_template.md` for the blank.

Don't open a coordination doc for inside-one-repo work — issues and PRs are the right tool there.

## Adopt Into Any Existing Repo

`docs/adopt-best-practices.md` is a **self-contained markdown file** that any Claude Code (or compatible) agent can use to land this template's tooling discipline into another existing repo. Hand it to the agent in the target repo; it inlines all hook scripts, configs, workflows, and document templates so no external fetches are needed.

Use cases: onboarding an existing repo to the kit's secret-scan / commit / PR-template / ADR / PRD / coordination workflows in one PR.

## Skills (Slash Commands)

44 skills available in `.claude/skills/`. Each is auto-discovered from its `SKILL.md` frontmatter — invoke with `/name`. See README.md for the full catalog with descriptions.

## CI/CD

The active pipeline (`.github/workflows/ci.yml`) runs on push/PR to main with 5 gates: **Lint → Type Check → Test (66% coverage min) → Security → Build**. A generic template exists at `ci.yml.example`. See `.github/README.md` for customization. `.github/workflows/agent-lanes.yml` runs the agent-lanes tooling tests when those paths change; `board-project-sync.yml` stays idle until `BOARD_PROJECT_NUMBER` is set.

## Context Recovery

When resuming after context compression, use `/resume` or follow manually:
1. Read `prd/00_index.md` → find "In Progress" features
2. Read `prd/tasks/{feature}_tasks.md` → load progress
3. Start from "Next Session Priorities"

## Template Setup

See README.md "Getting Started" for the full 7-step setup. Key steps: fill in `prd/00_brief.md` and `prd/00_technology.md`, replace `{placeholder}` values, enable platform rules (`make enable-*`), run `make setup`.

## Current State
<!-- MACHINE UPDATED — do not edit manually -->
<!-- Last updated by: claude on 2026-11-04 -->

**Active feature:** fallow complexity report and simplicity guidance (issue #77) — PR #78 open
**Last action:** merged #81 (3-day dependency cooldown, ADR `2026-11-04-three-day-dependency-cooldown`) and #82 (org-specific strings replaced with placeholders)
**Blockers:** none
**Next action:** merge PR #78; then fix the runtime Slack message `needs Core review` at `.github/workflows/auto-fix.yml:148` (judge P2 left open on #82); the waiver-label gap is tracked in #80
**Worktree:** genericize-org-specifics (branch docs/refresh-current-state), remove after this merges
