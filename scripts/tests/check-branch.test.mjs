// check-branch.test.mjs — scripts/check-branch.sh must fail closed.
//
// The guard's only job is to refuse a push to a branch whose PR is gone, so the
// failure that matters is a FALSE GREEN: exit 0 with "safe to push" when it is
// not safe. Three shipped and are pinned here (judge review, PR #100):
//   - any `gh api` failure was swallowed and reported as "no PR — safe to push"
//   - `(echo …; exit 1)` on detached HEAD exited only the subshell, so the
//     recipe continued and reported the repo's newest PR as OPEN
//   - `2>&1` merged stderr into the parsed value, so one warning line on an
//     otherwise-successful probe made `is_fork` garbage, queried the fork, and
//     printed "safe to push"
// `negative control` below covers the first two: it runs the old logic and
// asserts those cases really did exit 0, so a regression to that shape cannot
// pass while these tests do.
//
// The stub RECORDS ITS ARGV, because a stub that ignores arguments lets the
// script query anything and still pass — an earlier version of this file did
// exactly that, and three false-green mutations (never redirecting to the
// parent, a wrong head, dropping state=all) passed it 12/12.
//
// Hermetic: PATH is the stub dir alone, so `gh` is present only when a test
// puts it there. Leaving a system dir on PATH made "gh missing" pass locally
// (gh in /usr/local/bin) and fail on CI runners (gh in /usr/bin) — it was
// asserting against the host, not the script.
//
// Payload shapes are real captures from coreindustries/core-ai-template
// (`gh api repos/.../pulls/99` → state=closed, merged_at=2026-12-17T00:24:32Z).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, readFileSync, chmodSync, rmSync, symlinkSync, existsSync } from 'node:fs';
import { join, resolve, basename } from 'node:path';
import { tmpdir } from 'node:os';

const SCRIPT = resolve('scripts/check-branch.sh');
const which = (c) => execFileSync('sh', ['-c', `command -v ${c}`], { encoding: 'utf8' }).trim();
const BASH = which('bash');
// The only real binaries the script needs; everything else is a bash builtin.
const REAL = ['sed', 'tr', 'mktemp', 'rm'].map(which);

/**
 * Run the guard against stubbed git/gh.
 * @returns {{code:number, stdout:string, stderr:string, calls:string[][]}}
 *   `calls` holds each `gh` invocation's argv, in order.
 */
function run({ branch = 'feat/x', remote = 'https://github.com/acme/app.git',
               probe = 'acme/app\tfalse\t', prJson = '',
               probeStderr = '', ghFails = false, pullsFails = false,
               noGh = false } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'cb-'));
  try {
    for (const real of REAL) symlinkSync(real, join(dir, basename(real)));

    writeFileSync(join(dir, 'git'), `#!/bin/sh
case "$1 $2" in
  "branch --show-current") printf '%s\\n' "${branch}" ;;
  "remote get-url") [ -n "${remote}" ] || exit 1; echo "${remote}" ;;
esac
exit 0
`);
    chmodSync(join(dir, 'git'), 0o755);

    if (!noGh) {
      // Log argv, then answer as either the repo probe or the PR lookup.
      // `printf '%b'` turns the \t in the payloads into real tabs.
      writeFileSync(join(dir, 'gh'), `#!/bin/sh
for a in "$@"; do printf '%s\\n' "$a" >> "${dir}/argv.log"; done
printf -- '--\\n' >> "${dir}/argv.log"
if ${ghFails ? 'true' : 'false'}; then echo "HTTP 403: forbidden" >&2; exit 1; fi
for a in "$@"; do case "$a" in
  */pulls)
    if ${pullsFails ? 'true' : 'false'}; then echo "HTTP 429: rate limit exceeded" >&2; exit 1; fi
    printf '%b' '${prJson}'; [ -n '${prJson}' ] && echo; exit 0 ;;
esac; done
[ -n '${probeStderr}' ] && echo '${probeStderr}' >&2
printf '%b\\n' '${probe}'
exit 0
`);
      chmodSync(join(dir, 'gh'), 0o755);
    }

    let res;
    try {
      res = { code: 0, stderr: '',
              stdout: execFileSync(BASH, [SCRIPT], { env: { PATH: dir }, encoding: 'utf8', stdio: 'pipe' }) };
    } catch (e) {
      res = { code: e.status, stdout: e.stdout ?? '', stderr: e.stderr ?? '' };
    }

    const log = existsSync(join(dir, 'argv.log')) ? readFileSync(join(dir, 'argv.log'), 'utf8') : '';
    res.calls = log.split('--\n').filter((b) => b.trim()).map((b) => b.trim().split('\n'));
    return res;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** argv of the `gh` call that hit the pulls endpoint, or undefined. */
const pullsCall = (r) => r.calls.find((c) => c.some((a) => a.endsWith('/pulls')));

// --- the four states the check reports ---------------------------------------

test('no PR for the branch — safe to push', () => {
  const r = run({ prJson: '' });
  assert.equal(r.code, 0);
  assert.match(r.stdout, /no PR for feat\/x — safe to push/);
});

test('open PR — safe to push', () => {
  const r = run({ prJson: '12\topen\tnull' });
  assert.equal(r.code, 0);
  assert.match(r.stdout, /PR #12 is OPEN/);
});

test('merged PR — refuses the push', () => {
  const r = run({ prJson: '99\tclosed\t2026-12-17T00:24:32Z' });
  assert.equal(r.code, 1);
  assert.match(r.stderr, /PR #99 is MERGED/);
  assert.doesNotMatch(r.stdout, /safe to push/);
});

test('closed but unmerged PR — refuses the push', () => {
  const r = run({ prJson: '34\tclosed\tnull' });
  assert.equal(r.code, 1);
  assert.match(r.stderr, /CLOSED and not merged/);
  assert.doesNotMatch(r.stdout, /safe to push/);
});

// --- the query itself; without these the fork and lookup tests are vacuous ---

test('the lookup asks the right repo, head and state', () => {
  const r = run({ prJson: '12\topen\tnull' });
  const call = pullsCall(r);
  assert.ok(call, 'the pulls endpoint must be queried');
  assert.ok(call.includes('repos/acme/app/pulls'), `queried ${call.join(' ')}`);
  assert.ok(call.includes('head=acme:feat/x'), `head must be owner:branch; got ${call.join(' ')}`);
  assert.ok(call.includes('state=all'),
    'state=all is required — the default is open-only, which hides every merged PR');
});

test('a fork queries the upstream repo under the fork owner', () => {
  const r = run({ remote: 'https://github.com/me/app.git',
                  probe: 'me/app\ttrue\tupstream/app', prJson: '7\topen\tnull' });
  assert.equal(r.code, 0);
  const call = pullsCall(r);
  assert.ok(call.includes('repos/upstream/app/pulls'),
    `a fork's PR lives upstream; queried ${call.join(' ')}`);
  assert.ok(call.includes('head=me:feat/x'),
    'the head owner stays the fork, which is what GitHub matches on');
});

test('a renamed repo is queried under its current slug, not the stale remote', () => {
  const r = run({ remote: 'https://github.com/acme/old-name.git',
                  probe: 'acme/new-name\tfalse\t', prJson: '12\topen\tnull' });
  const call = pullsCall(r);
  assert.ok(call.includes('repos/acme/new-name/pulls'), `queried ${call.join(' ')}`);
  assert.ok(call.includes('head=acme:feat/x'));
});

test('a fork with no readable parent fails closed', () => {
  const r = run({ probe: 'me/app\ttrue\t' });
  assert.equal(r.code, 1);
  assert.doesNotMatch(r.stdout, /safe to push/);
});

// --- false-green paths -------------------------------------------------------

test('P1: a failing repo probe never reports safe to push', () => {
  const r = run({ ghFails: true });
  assert.equal(r.code, 1);
  assert.doesNotMatch(r.stdout, /safe to push/);
  assert.match(r.stderr, /403/, 'the real error must surface, not be swallowed');
});

test('P1: a failing PR lookup never reports safe to push', () => {
  // Distinct from the case above: the probe succeeds and only the pulls call
  // fails (a rate limit mid-sequence). This is the path that exercises the
  // lookup's own guard; a 403 on the first call is caught by the probe's.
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

test('P2: stderr on a successful probe is not parsed as repo data', () => {
  const r = run({ probeStderr: 'warning: something deprecated', prJson: '' });
  assert.equal(r.code, 0, 'a warning alone must not break the check');
  assert.ok(pullsCall(r).includes('repos/acme/app/pulls'),
    'stderr must not corrupt the slug and send the query to the wrong repo');
});

test('a garbled repo response fails closed rather than being parsed', () => {
  for (const probe of ['warning:\twarning:\t', '\t\t', 'acme/app\tmaybe\t', '']) {
    const r = run({ probe, prJson: '12\topen\tnull' });
    assert.equal(r.code, 1, `probe ${JSON.stringify(probe)} should fail closed`);
    assert.doesNotMatch(r.stdout, /safe to push/);
  }
});

test('a non-numeric PR number is refused rather than reported', () => {
  const r = run({ prJson: 'warning:\tclosed\t' });
  assert.equal(r.code, 1);
  assert.doesNotMatch(r.stdout, /safe to push/);
  assert.match(r.stderr, /number=/);
});

test('an unrecognized PR state is not treated as open', () => {
  const r = run({ prJson: '55\tsomething-new\tnull' });
  assert.equal(r.code, 1);
  assert.doesNotMatch(r.stdout, /safe to push/);
});

test('negative control: the legacy logic really did produce those false greens', () => {
  // The shape that shipped in 306bf3c, reduced to its two defective lines.
  const legacy = `
branch=$(git branch --show-current)
test -n "$branch" || (echo "  detached HEAD" && exit 1)
pr=$(gh api "repos/acme/app/pulls" --jq '.[0]' 2>/dev/null)
if [ -z "$pr" ]; then echo "  no PR for $branch — safe to push"; else echo "  PR is OPEN"; fi
`;
  const dir = mkdtempSync(join(tmpdir(), 'cb-legacy-'));
  try {
    writeFileSync(join(dir, 'git'), '#!/bin/sh\nexit 0\n');   // empty branch
    writeFileSync(join(dir, 'gh'), '#!/bin/sh\nexit 1\n');    // api failure
    chmodSync(join(dir, 'git'), 0o755); chmodSync(join(dir, 'gh'), 0o755);
    const out = execFileSync(BASH, ['-c', legacy], { env: { PATH: dir }, encoding: 'utf8', stdio: 'pipe' });
    assert.match(out, /safe to push/,
      'the control must reproduce the false green; if it stops doing so, these tests prove nothing');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// --- remote parsing ----------------------------------------------------------

test('a remote that is not a github.com repo is refused rather than guessed at', () => {
  for (const remote of ['https://ghe.internal.example.com/acme/app.git',
                        'git://github.com/acme/app.git',
                        'https://github.com/acme/app/extra/segments',
                        'https://notgithub.com/acme/app.git']) {
    const r = run({ remote, prJson: '12\topen\tnull' });
    assert.equal(r.code, 1, `${remote} should be refused`);
    assert.doesNotMatch(r.stdout, /safe to push/);
  }
});

test('ssh and https remotes resolve, with or without .git and trailing slash', () => {
  for (const remote of ['git@github.com:acme/app.git', 'ssh://git@github.com/acme/app',
                        'https://github.com/acme/app', 'https://github.com/acme/app/',
                        'https://github.com/acme/app.git/']) {
    const r = run({ remote, prJson: '12\topen\tnull' });
    assert.equal(r.code, 0, `remote ${remote} should resolve`);
    assert.ok(pullsCall(r).includes('repos/acme/app/pulls'), `remote ${remote} resolved wrong`);
  }
});

test('no origin remote — fails closed', () => {
  const r = run({ remote: '' });
  assert.equal(r.code, 1);
  assert.doesNotMatch(r.stdout, /safe to push/);
});

test('gh missing — fails closed', () => {
  const r = run({ noGh: true });
  assert.equal(r.code, 1);
  assert.match(r.stderr, /gh not installed/);
  assert.doesNotMatch(r.stdout, /safe to push/);
});
