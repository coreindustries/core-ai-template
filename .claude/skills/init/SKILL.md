---
name: init
description: >-
  Initialize a new project from this template: directory structure, configuration, and
  boilerplate, after researching existing solutions and writing prd/00_brief.md. Use once, on a fresh clone, before
  any feature work. Do not use on an initialized project — adding a module later is
  `/scaffold`.
---

# /init

Initialize a new project with structure, configuration, and boilerplate.

## Usage

```
/init <project_name> [--template <template>] [--stack <stack>]
```

## Arguments

- `project_name`: Name for the new project (kebab-case)
- `--template`: Project template (api, cli, library, fullstack)
- `--stack`: Technology stack (python, typescript, go, swift)

## Instructions

When this skill is invoked:

### Agent Behavior

**Autonomy:**
- After the user agrees the brief, complete setup end-to-end: choose technology
  that fits the brief and configure tooling without further prompting

**Quality:**
- Follow best practices for the chosen stack
- Include comprehensive .gitignore
- Set up quality tooling (linting, testing, formatting)

### Initialization Process

Steps 1 and 2 come before any product code. CI (`node scripts/ratchet.mjs`) fails
once product code exists without a filled-in brief.

1. **Research existing solutions**: search open source AND commercial options for
   the goal. Open each source; do not rely on memory. Record options, links and
   why each does or does not fit, then one decision: `adopt` (use an open source
   project), `buy` (a commercial product) or `build`. Build only with a stated
   reason the others fail. If the decision is to adopt or buy, scaffold only the
   integration, or stop.

2. **Write the brief**: fill `prd/00_brief.md` (goal, measurable success metrics,
   security limits, architecture, the decision above). Ask the user for what you
   cannot infer; do not invent metrics or limits. Get their agreement before
   continuing. Later design changes edit this file in place.

3. **Validate project name**:
   - Must be kebab-case
   - Must not conflict with existing directories
   - Must be valid package name

4. **Determine stack** (if not specified):
   - Ask user preference
   - Or detect from context

5. **Create project structure**

6. **Initialize version control**:
   ```bash
   git init
   git add .
   git commit -m "chore: initial project setup"
   ```

7. **Install dependencies**

8. **Verify setup**:
   ```bash
   {test_command}
   {lint_command}
   {build_command}
   ```

### Project Templates

#### API (`--template api`)

REST/GraphQL API service:

```
project-name/
├── src/
│   ├── api/              # Route handlers
│   ├── services/         # Business logic
│   ├── models/           # Data models
│   ├── middleware/       # Request middleware
│   ├── config/           # Configuration
│   └── main.{ext}        # Entry point
├── tests/
│   ├── unit/
│   └── integration/
├── docs/
├── .env.example
├── .gitignore
├── README.md
└── {package_config}
```

#### CLI (`--template cli`)

Command-line application:

```
project-name/
├── src/
│   ├── commands/         # CLI commands
│   ├── utils/            # Utilities
│   └── main.{ext}        # Entry point
├── tests/
├── .gitignore
├── README.md
└── {package_config}
```

#### Library (`--template library`)

Reusable library/package:

```
project-name/
├── src/
│   ├── index.{ext}       # Public API
│   └── lib/              # Implementation
├── tests/
├── docs/
├── .gitignore
├── README.md
├── LICENSE
└── {package_config}
```

#### Fullstack (`--template fullstack`)

Full-stack web application:

```
project-name/
├── apps/
│   ├── api/              # Backend API
│   └── web/              # Frontend app
├── packages/
│   └── shared/           # Shared code
├── .gitignore
├── README.md
└── {monorepo_config}
```

### Stack Configuration

#### Python (`--stack python`)

```yaml
Package Manager: uv
Framework: FastAPI (api), Click (cli), none (library)
Testing: pytest, pytest-cov
Linting: ruff
Type Checking: mypy
```

**Files created:**
- `pyproject.toml`
- `.python-version`
- `src/{project}/__init__.py`
- `tests/conftest.py`

#### TypeScript (`--stack typescript`)

```yaml
Runtime: Node.js / Bun
Package Manager: bun
Framework: Hono (api), Commander (cli), none (library)
Testing: vitest
Linting: eslint, prettier
Type Checking: tsc
```

**Files created:**
- `package.json`
- `tsconfig.json`
- `.eslintrc.js`
- `.prettierrc`
- `src/index.ts`

### Generated Files

**Always included:**
- `.gitignore` (comprehensive for stack)
- `README.md` (with getting started)
- `.env.example` (if config needed)
- `LICENSE` (MIT default)

**AI Agent support:**
- `CLAUDE.md` (from template)
- `.claude/rules/` (universal rules, from template)
- `.claude/rules-available/` (platform rules, from template)
- `.claude/references/` (on-demand references, from template)
- `.claude/skills/` (from template)

### Enable Platform Rules

Based on the chosen template and stack, symlink relevant rules from `rules-available/` into `rules/`:

**Web / Fullstack (Next.js, React):**
```bash
ln -s ../rules-available/nextjs.md .claude/rules/nextjs.md
ln -s ../rules-available/security-web.md .claude/rules/security-web.md
ln -s ../rules-available/security-owasp.md .claude/rules/security-owasp.md
```

**Python (uv / FastAPI):**
```bash
ln -s ../rules-available/python.md .claude/rules/python.md
ln -s ../rules-available/security-owasp.md .claude/rules/security-owasp.md
```

**API (any stack, minimal):**
```bash
ln -s ../rules-available/security-owasp.md .claude/rules/security-owasp.md
```

**Native Apple (Swift):**
Select macOS, iOS/iPadOS, or both from the requested deployment targets. Use the native
Xcode/Swift build and test commands in `prd/00_technology.md`; do not substitute web tooling.
Read `.claude/references/apple-ai-models.md` when the app uses AI. The common rule owns
performance, media persistence, security and inference requirements.

```bash
ln -s ../rules-available/apple-native.md .claude/rules/apple-native.md
# macOS target (make enable-macos):
ln -s ../rules-available/macos.md .claude/rules/macos.md
# iOS/iPadOS target (make enable-ios):
ln -s ../rules-available/ios.md .claude/rules/ios.md
```
Do not enable an unrequested platform. Confirm SDK/deployment-target availability and name
real-device checks separately from simulator/unit proof before claiming setup is complete.

**Android (Kotlin / Compose):**
```bash
ln -s ../rules-available/android.md .claude/rules/android.md
ln -s ../rules-available/security-owasp.md .claude/rules/security-owasp.md
```

**Dockerized project:**
```bash
ln -s ../rules-available/docker.md .claude/rules/docker.md
ln -s ../rules-available/security-owasp.md .claude/rules/security-owasp.md
```

**Mobile (React Native):**
```bash
ln -s ../rules-available/security-mobile.md .claude/rules/security-mobile.md
ln -s ../rules-available/security-web.md .claude/rules/security-web.md
ln -s ../rules-available/security-owasp.md .claude/rules/security-owasp.md
```

### Post-Init Checklist

- [ ] `prd/00_brief.md` filled in, with research sources and the decision
- [ ] Project structure created
- [ ] Platform-specific rules symlinked
- [ ] Dependencies installed
- [ ] Git initialized
- [ ] Tests pass
- [ ] Linting passes
- [ ] README accurate

## Example Output

```
$ /init my-api --template api --stack python

Creating project: my-api

Template: API
Stack: Python (uv + FastAPI)

Creating directory structure...
  ✅ src/my_api/
  ✅ src/my_api/api/
  ✅ src/my_api/services/
  ✅ src/my_api/models/
  ✅ tests/unit/
  ✅ tests/integration/

Creating configuration files...
  ✅ pyproject.toml
  ✅ .python-version (3.13)
  ✅ .gitignore
  ✅ .env.example
  ✅ README.md
  ✅ CLAUDE.md

Installing dependencies...
  ✅ uv sync

Initializing git...
  ✅ git init
  ✅ Initial commit created

Running verification...
  ✅ Tests pass (2/2)
  ✅ Linting passes
  ✅ Type checking passes

Project created successfully!

Next steps:
1. cd my-api
2. cp .env.example .env
3. Edit .env with your configuration
4. uv run uvicorn src.my_api.main:app --reload
5. Visit http://localhost:8000/docs

Happy coding!
```
