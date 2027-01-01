---
paths:
  - "**/*.{js,cjs,mjs,jsx,ts,cts,mts,tsx,vue,svelte,py,sh,go,rs,rb,java,kt,swift,dart,php,cs,sql}"
  - "**/package.json"
  - "**/pyproject.toml"
---

# Ground Rules

**Scope:** The ten standing rules for source code. Security rules
(`security-core.md`) and [simplest complete solution](code-quality.md#simplest-complete-solution)
win over rules 5-7.

1. **Keep complexity low.** CI runs `make complexity-check`. fallow fails JS/TS
   findings you introduce or worsen. ruff fails all Python findings, inherited
   ones included: baseline those with a per-line `noqa` or per-file ignores.
   Never use either to pass code you write or worsen; simplify it.
2. **No source file over 750 lines.** CI: `file-length` in `.claude/ratchets.json`.
   Recorded ceilings only go down.
3. **Keep it DRY.** See [code-quality.md](code-quality.md#dry-principle-dont-repeat-yourself).
4. **Reuse over invent.** Configuration, then an existing dependency, then
   existing first-party modules, then new code.
5. **Run independent work in parallel** (I/O, queries, CI jobs, tests). Bound the
   concurrency; keep dependent steps and shared-state writes ordered.
6. **Cache everything possible:** builds, installs, fetches, expensive reads and
   computations. Each cache needs a key, an invalidation or expiry rule and a
   size bound. Never cache secrets, or serve one user's data to another.
7. **Use indexes and stored procedures when possible.** Index the columns real
   queries filter, join and sort on. Schema changes go through
   [database-migrations.md](database-migrations.md); queries stay parameterized.
8. **Every PR gets a separate security scan:** the `security` job in `ci.yml` and
   `dependency-audit.yml`. Do not fold it into tests or skip it.
9. **Limit shared libraries.** Prefer the standard library or a little
   first-party code; see the review checklist in
   [dependency-security.md](dependency-security.md).
10. **Adopt a shared library version only after 3 days.** See
    [dependency-security.md](dependency-security.md).
