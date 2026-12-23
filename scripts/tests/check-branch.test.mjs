// check-branch.test.mjs — scripts/check-branch.sh must fail closed.
//
// The guard's only job is to refuse a push to a branch whose PR is gone, so the
// failure that matters is a FALSE GREEN: exit 0 with "safe to push" when it is
// not safe. Two shipped as P1s (judge review, PR #100) and are pinned here:
//   - any `gh api` failure was swallowed and reported as "no PR — safe to push"
//   - `(echo …; exit 1)` on detached HEAD exited only the subshell, so the
//     recipe continued and reported the repo's newest PR as OPEN
// `legacy false green` below is the negative control for both: it runs the old
// logic and asserts these cases really did exit 0, so a regression to that
// shape cannot pass while these tests do.
//
// Hermetic: `git` and `gh` are stubbed on PATH; no network, no real repo.
// gh payload shapes are real captures from coreindustries/core-ai-template
// (`gh api repos/.../pulls/99` → state=closed merged_at=2026-12-17T00:24:32Z).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, chmodSync, rmSync, symlinkSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';

const SCRIPT = resolve('scripts/check-branch.sh');

// The stub dir is the ENTIRE PATH, so `gh` is present only when this file puts
// it there. Leaving a system dir on PATH made the "gh missing" case pass
// locally (no gh in /usr/bin) and fail on CI runners (gh in /usr/bin) — the
// test was asserting against the host, not the script. `sed` is the only real
// binary the script needs besides the stubs; everything else is a bash builtin.
const SED = execFileSync('sh', ['-c', 'command -v sed'], { encoding: 'utf8' }).trim();
const BASH = execFileSync('sh', ['-c', 'command -v bash'], { encoding: 'utf8' }).trim();

/** Run the guard with stubbed git/gh. Returns {code, stdout, stderr}. */
function run({ branch = 'feat/x', remote = 'https://github.com/acme/app.git',
              repoJson = 'false ', prJson = '', ghFails = false, pullsFails = false,
              noGh = false } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'cb-'));
  try {
    const git = `#!/bin/sh
case "$1 $2" in
  "branch --show-current") printf '%s' "${branch}"; echo ;;
  "remote get-url") [ -n "${remote}" ] || exit 1; echo "${remote}" ;;
esac
exit 0
`;
    writeFileSync(join(dir, 'git'), git); chmodSync(join(dir, 'git'), 0o755);
    symlinkSync(SED, join(dir, 'sed'));

    if (!noGh) {
      // $@ contains "repos/<slug>" for the fork probe and "repos/<slug>/pulls"
      // (with -X GET) for the PR lookup; branch into them on that.
      const gh = `#!/bin/sh
if ${ghFails ? 'true' : 'false'}; then echo "HTTP 403: forbidden" >&2; exit 1; fi
for a in "$@"; do case "$a" in
  */pulls)
    if ${pullsFails ? 'true' : 'false'}; then echo "HTTP 429: rate limit exceeded" >&2; exit 1; fi
    printf '%s' '${prJson}'; [ -n '${prJson}' ] && echo; exit 0 ;;
esac; done
echo '${repoJson}'
exit 0
`;
      writeFileSync(join(dir, 'gh'), gh); chmodSync(join(dir, 'gh'), 0o755);
    }

    try {
      const stdout = execFileSync(BASH, [SCRIPT], {
        env: { PATH: dir }, encoding: 'utf8', stdio: 'pipe',
      });
      return { code: 0, stdout, stderr: '' };
    } catch (e) {
      return { code: e.status, stdout: e.stdout ?? '', stderr: e.stderr ?? '' };
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test('no PR for the branch — safe to push', () => {
  const r = run({ prJson: '' });
  assert.equal(r.code, 0);
  assert.match(r.stdout, /no PR for feat\/x — safe to push/);
});

test('open PR — safe to push', () => {
  const r = run({ prJson: '12 open null' });
  assert.equal(r.code, 0);
  assert.match(r.stdout, /PR #12 is OPEN/);
});

test('merged PR — refuses the push', () => {
  const r = run({ prJson: '99 closed 2026-12-17T00:24:32Z' });
  assert.equal(r.code, 1);
  assert.match(r.stderr, /PR #99 is MERGED/);
  assert.doesNotMatch(r.stdout, /safe to push/);
});

test('closed but unmerged PR — refuses the push', () => {
  const r = run({ prJson: '34 closed null' });
  assert.equal(r.code, 1);
  assert.match(r.stderr, /CLOSED and not merged/);
});

// --- the two P1 false greens -------------------------------------------------

test('P1: a failing gh api call never reports safe to push', () => {
  const r = run({ ghFails: true });
  assert.equal(r.code, 1);
  assert.doesNotMatch(r.stdout, /safe to push/);
  assert.match(r.stderr, /403/, 'the real error must surface, not be swallowed');
});

test('P1: a failing PR lookup never reports safe to push', () => {
  // Distinct from the case above: the repo probe succeeds and only the pulls
  // call fails (rate limit mid-sequence). This is the path that actually
  // exercises the lookup's own guard — the 403 case above is caught earlier by
  // the repo probe, so it alone does not prove the lookup fails closed.
  const r = run({ pullsFails: true });
  assert.equal(r.code, 1);
  assert.doesNotMatch(r.stdout, /safe to push/);
  assert.match(r.stderr, /PR lookup failed/);
  assert.match(r.stderr, /429/, 'the real error must surface, not be swallowed');
});

test('P1: detached HEAD never reports safe to push', () => {
  const r = run({ branch: '' });
  assert.equal(r.code, 1);
  assert.doesNotMatch(r.stdout, /safe to push/);
  assert.match(r.stderr, /detached HEAD/);
});

test('negative control: the legacy logic really did produce those false greens', () => {
  // The shape that shipped in 306bf3c, reduced to the two defective lines.
  const legacy = `
branch=$(git branch --show-current)
test -n "$branch" || (echo "  detached HEAD" && exit 1)
pr=$(gh api "repos/acme/app/pulls" --jq '.[0]' 2>/dev/null)
if [ -z "$pr" ]; then echo "  no PR for $branch — safe to push"; else echo "  PR is OPEN"; fi
`;
  const dir = mkdtempSync(join(tmpdir(), 'cb-legacy-'));
  try {
    writeFileSync(join(dir, 'git'), '#!/bin/sh\nexit 0\n');       // empty branch
    writeFileSync(join(dir, 'gh'), '#!/bin/sh\nexit 1\n');        // api failure
    chmodSync(join(dir, 'git'), 0o755); chmodSync(join(dir, 'gh'), 0o755);
    const out = execFileSync(BASH, ['-c', legacy], {
      env: { PATH: dir }, encoding: 'utf8', stdio: 'pipe',
    });
    assert.match(out, /safe to push/,
      'control must reproduce the false green; if it stops doing so, these tests prove nothing');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// --- lookup correctness ------------------------------------------------------

test('a non-github.com remote is refused rather than guessed at', () => {
  const r = run({ remote: 'https://ghe.internal.example.com/acme/app.git' });
  assert.equal(r.code, 1);
  assert.match(r.stderr, /not a github\.com repo/);
  assert.doesNotMatch(r.stdout, /safe to push/);
});

test('ssh and https remotes both resolve', () => {
  for (const remote of ['git@github.com:acme/app.git', 'ssh://git@github.com/acme/app',
                        'https://github.com/acme/app', 'https://github.com/acme/app/']) {
    const r = run({ remote, prJson: '12 open null' });
    assert.equal(r.code, 0, `remote ${remote} should resolve`);
  }
});

test('a fork queries the upstream repo, not the fork', () => {
  // prJson is only returned for the */pulls call, so reaching OPEN proves the
  // lookup ran; the fork branch is exercised by repoJson naming a parent.
  const r = run({ repoJson: 'true upstream/app', prJson: '7 open null' });
  assert.equal(r.code, 0);
  assert.match(r.stdout, /PR #7 is OPEN/);
});

test('gh missing — fails closed', () => {
  const r = run({ noGh: true });
  assert.equal(r.code, 1);
  assert.match(r.stderr, /gh not installed/);
  assert.doesNotMatch(r.stdout, /safe to push/);
});
