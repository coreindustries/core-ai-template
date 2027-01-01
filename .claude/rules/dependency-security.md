---
paths:
  - "**/package.json"
  - "**/package-lock.json"
  - "**/npm-shrinkwrap.json"
  - "**/yarn.lock"
  - "**/pnpm-lock.yaml"
  - "**/pnpm-workspace.yaml"
  - "**/bun.lock"
  - "**/bun.lockb"
  - "**/requirements*.txt"
  - "**/pyproject.toml"
  - "**/uv.lock"
  - "**/poetry.lock"
  - "**/Pipfile"
  - "**/Pipfile.lock"
  - "**/Cargo.toml"
  - "**/Cargo.lock"
  - "**/go.mod"
  - "**/go.sum"
  - "**/composer.json"
  - "**/composer.lock"
  - "**/Gemfile"
  - "**/Gemfile.lock"
  - "**/build.gradle"
  - "**/build.gradle.kts"
  - "**/gradle/libs.versions.toml"
  - "**/Podfile"
  - "**/Podfile.lock"
  - "**/Package.swift"
  - "**/Package.resolved"
  - "**/Dockerfile*"
  - "**/docker-compose*.yml"
  - "**/compose*.yml"
  - "**/.github/workflows/**"
  - "**/.github/actions/**"
  - "**/.github/dependabot.yml"
---

# Dependency Security — Pin Versions, Cooldown New Releases

Loaded when a matching file is read or edited. Applies to all package-manager ecosystems (npm, pip, uv, poetry, cargo, gomod, composer, Docker base images, GitHub Actions).

## Core Directive

**Every dependency — direct and transitive — must be locked to an exact, auditable version.** No floating ranges. No `latest`. No unpinned base images.

**Every new version added to the lockfile must be at least 3 days old at merge time.** This window lets the ecosystem catch a freshly-published malicious release before it lands in our build.

The threat model is identical to `.claude/rules/secrets-hygiene.md`: a malicious package runs with full user permissions at install time (`npm install`, `uv sync`, `pip install`, `docker build`). Documented supply chain attacks — `xz` (2024), `chalk`/`debug` / `color` (Sept 2025 npm), `ctx` / `phpass` on PyPI, multiple typosquats — had their malicious versions yanked within hours to a day or two of publish. A 3-day cooldown is the single cheapest control that eliminates the zero-day exposure.

---

## Rule 1 — Pin direct dependencies to exact versions

No ranges in manifests for direct dependencies. No `^`, `~`, `>=`, `*`, `latest`, `main`, `master`, or branch refs.

| Ecosystem | Wrong | Right |
|---|---|---|
| npm / pnpm / yarn / bun (`package.json`) | `"react": "^18.3.0"` | `"react": "18.3.1"` |
| pip / uv / poetry (`pyproject.toml`) | `fastapi = "^0.115"` | `fastapi = "==0.115.6"` |
| cargo (`Cargo.toml`) | `serde = "1"` | `serde = "=1.0.210"` |
| gomod (`go.mod`) | (already pins) | `require foo v1.2.3` with `go.sum` committed |
| Docker (`Dockerfile`) | `FROM node:22` | `FROM node:22.11.0-alpine@sha256:abc…` |
| GitHub Actions | `uses: actions/checkout@v4` | `uses: actions/checkout@11bd71901bbe5b1630ceea73d27597364c9af683 # v4.2.2` |

- **Docker**: pin to an image digest (`@sha256:...`), not just a tag. Tags are mutable; digests are not.
- **GitHub Actions**: pin to a commit SHA (full 40-character), with the tag as a trailing comment for readability. Dependabot understands this and will bump the SHA.
- **Transitive pinning**: lockfile commits are mandatory (`package-lock.json`, `pnpm-lock.yaml`, `yarn.lock`, `uv.lock`, `poetry.lock`, `Cargo.lock`, `go.sum`).
- **Installs must use the lockfile exclusively**: `npm ci`, `pnpm install --frozen-lockfile`, `uv sync --frozen`, `poetry install --no-update`, `cargo build --locked`. Never plain `install` in CI or production images. For npm-family installs also pass `--ignore-scripts` (Rule 7).

## Rule 2 — 3-day cooldown on new versions

A package version must be publicly available for **at least 3 days (72 hours)** before we merge a PR that adds or upgrades to it. This applies to:

- Direct dependencies (primary target)
- Transitive dependencies when a lockfile resolution changes the version
- Docker base images
- GitHub Actions pins (SHA bumps)

Enforcement layers (defense in depth):

| Layer | Mechanism | Fails on |
|---|---|---|
| Dependabot | `cooldown.default-days: 3` in `.github/dependabot.yml` — PRs aren't opened until a version is ≥ 3 days old | N/A (prevents at source) |
| Renovate (if used) | `minimumReleaseAge: "3 days"` | N/A (prevents at source) |
| CI gate | `scripts/assert-dependency-age.sh` queries public registry APIs for added/changed lockfile entries; logs `SKIP` for other sources | PR merging a dep younger than 3 days (the length lives in the script's `MIN_AGE_HOURS` default) |
| Manual review | Reviewer checks `npm view <pkg>@<ver> time` or equivalent for any suspicious bump | Human backstop |

### Waiver process

A dependency bump inside the 3-day window is permitted only when:

1. The bump is a published **security advisory** fix (GHSA / CVE with a defined affected range that includes the currently-pinned version).
2. The incident commander (or merging reviewer) documents the waiver in the PR description with:
   - The advisory ID
   - The CVSS score
   - Why the 3-day wait is worse than the advisory exposure
3. A repository admin merges over the red check. Nothing in the repo turns the check off; the `security-hotfix-waiver` label only marks the PR for audit (no more than N per month per repo).

Do not waive the cooldown for "urgent feature" bumps. A feature can wait.

## Rule 3 — Review every new direct dependency before adding

The 3-day cooldown does not replace review; it buys time for review to happen.

**Checklist before adding a new direct dependency:**

- [ ] Maintainer history: at least 6 months, multiple committers, not a single-maintainer brand-new package. (Typosquats and new-account attacks are the majority of active PyPI/npm compromise vectors.)
- [ ] Download / star count: not a ghost package. Sub-100-weekly-downloads packages are high-risk.
- [ ] Security advisories: `npm audit`, `pip-audit`, `cargo audit`, `govulncheck` clean on the target version.
- [ ] Install scripts: check for `postinstall`, `preinstall`, `prepare` (npm) or `setup.py` / build scripts (PyPI) that run arbitrary code. If present, read them. If unreadable / obfuscated, reject.
- [ ] License compatibility.
- [ ] Is it already transitively installed? Prefer adding it as a direct pin of the existing version over pulling a new tree.
- [ ] Could the functionality live in ~50 LoC of first-party code? If yes, prefer that.

Document the decision in the PR description ("Why this package, what did you check"). This is also how the ADR system is fed.

## Rule 4 — Lockfile integrity

- Lockfiles are source of truth; never hand-edit.
- `make deps-audit` fails CI if:
  - A lockfile exists but the manifest has unlocked ranges not reflected in the lock
  - A lockfile has been modified without the manifest changing (unexplained drift — often malware installer behavior)
  - The lockfile integrity hash (npm's `integrity:`, uv's hash block) is missing on any entry

## Rule 5 — Containers & supply chain artifacts

**Scope:** applies to a project that builds a container image or publishes a release artifact. CI builds an image (`push: false`) once a `Dockerfile` exists but never publishes one, and the template has no release workflow, so no check below is enforced by CI yet. Whoever adds a `Dockerfile` or any publish/release step owns adding the checks below, and the PR that does so records the evidence under `delivery-contract.md`.

Container images (when the project has a `Dockerfile`):

- Base images: pinned by digest, rebuilt weekly (Dependabot `docker` ecosystem will bump digests on a schedule).
- Multi-stage builds: every stage's `FROM` is digest-pinned.
- CI uses minimal base images (`distroless`, `alpine`, `scratch`). Do not install shell utilities "just in case" in production images.

Release artifacts (when the project publishes tagged releases or images):

- SBOM generated on every release build (`syft` or `cyclonedx`), uploaded as a workflow artifact and attached to the GitHub Release for tagged releases.
- Provenance: GitHub Release tarballs get `gh attestation` (or equivalent). Container images are signed with `cosign`, and the deploy step verifies the signature before rollout.

## Rule 6 — Agent behavior

An AI agent editing dependency files must:

- **Never** use the latest-by-default when adding a package; look up the version that's at least 3 days old.
- **Never** remove a pin to "fix" a resolution error. Diagnose the conflict.
- **Never** add a package post-install script or shell-out command without calling it out in the PR description.
- **When asked** to update a dep to a just-released version, respond:
  > "That version published <N days> ago. Our cooldown rule is 3 days. I'll wait, or you can file a security-hotfix waiver if this is a published advisory fix."

- **When asked** to add a package, propose the pin and version plus the review checklist from Rule 3.
- **When asked** to use an unpinned base image or action, refuse and pin to digest/SHA.

If the agent discovers a floating-range dependency or an unpinned base image during unrelated work: flag it in the PR body, do not silently fix it (out-of-scope changes are hard to review).

## Rule 7 — Install scripts and MCP servers run code on your machine

**Install scripts.** npm lifecycle scripts (`preinstall`, `install`, `postinstall`, `prepare`) run arbitrary code the moment a package is installed, before any review of what it does.

- Install with scripts off by default: `npm ci --ignore-scripts`, `pnpm install --frozen-lockfile --ignore-scripts`, `yarn install --immutable --mode=skip-build`. Applies to CI, Makefile targets, Dockerfiles and docs.
- A package that genuinely needs a build step is allow-listed by name and version in the PR (pnpm: `onlyBuiltDependencies`; npm: run `npm rebuild <pkg>` as a separate, named step), with the Rule 3 install-script review.
- Known gap: `auto-fix.yml` still installs the exact-pinned Claude Code CLI globally with scripts on, because `--ignore-scripts` has not been tested against it. It is CI-only and never ships in an artifact; test and close this gap when bumping the pin.

**MCP servers** (`.claude/mcp.json`). A server runs with the developer's permissions and feeds output to the agent, so it is a dependency like any other.

- Pin an exact version at least 3 days old; never `npx -y <pkg>` unpinned.
- Adding or bumping a server is a reviewed change; the PR names the package, version, publish date and the credentials it receives (by `${VAR}` reference only).
- Prefer a maintained server; an abandoned one is a Rule 3 finding.

## Enforcement summary

| Control | Where | Fails on |
|---|---|---|
| `.github/dependabot.yml` `cooldown:` | Source (prevents PR creation) | New versions younger than 3 days |
| `scripts/assert-dependency-age.sh` | CI (`make deps-audit` locally) | Lockfile entries whose registry publish time is < 3 days old |
| `make deps-audit` | Local + CI | Unpinned manifests, missing lockfile integrity, unreviewed new deps |
| Pre-commit: gitleaks + assert-no-plaintext-env + optional dep-age | Pre-commit hook | Local fast feedback |
| `scripts/check-workflow-security.mjs` | CI lint + `make quality` | Workflow without `permissions:`, checkout without `persist-credentials: false`, `pull_request_target` that checks out code, unguarded `workflow_run` |
| Install-script and MCP pin rules (Rule 7) | Manual review | Not CI-enforced yet |
| Review checklist (PR template) | Manual | Anything the above missed |

## References

- [Dependabot cooldown](https://docs.github.com/en/code-security/dependabot/working-with-dependabot/dependabot-options-reference#cooldown--)
- [Renovate `minimumReleaseAge`](https://docs.renovatebot.com/configuration-options/#minimumreleaseage)
- [OpenSSF Scorecard](https://github.com/ossf/scorecard) — automated signals on maintainer health
- [SLSA](https://slsa.dev/) — supply chain integrity framework
- NIST SP 800-161 Rev. 1 — Cybersecurity Supply Chain Risk Management
- OWASP Top 10 CI/CD Security Risks: Insufficient Credential Hygiene, Third-Party Services
