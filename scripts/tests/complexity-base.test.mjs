// complexity-base.test.mjs — `make complexity-check` may only fall back to HEAD~1
// when there is no base at all; a real base that was not fetched must fail.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const MAKEFILE = resolve('Makefile');

function check(t, base) {
  const dir = mkdtempSync(join(tmpdir(), 'complexity-base-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const git = (...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com',
    '-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=/dev/null', ...args], { cwd: dir });
  git('init', '-q');
  git('commit', '-q', '--allow-empty', '-m', 'one');
  git('commit', '-q', '--allow-empty', '-m', 'two');
  return spawnSync('make', ['-f', MAKEFILE, 'complexity-check', 'RUFF=true', 'FALLOW=echo',
    `COMPLEXITY_BASE=${base}`], { cwd: dir, encoding: 'utf8', timeout: 30000 });
}

for (const base of ['', '0'.repeat(40), 'origin/main']) {
  test(`complexity gate falls back to HEAD~1 for base '${base}'`, (t) => {
    const r = check(t, base);
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.match(r.stdout, /audit --base HEAD~1/);
  });
}

for (const base of ['1'.repeat(40), 'origin/release']) {
  test(`complexity gate fails for an unfetched base '${base}'`, (t) => {
    const r = check(t, base);
    assert.notEqual(r.status, 0, r.stdout + r.stderr);
    assert.match(r.stderr, /fetch-depth: 0/);
  });
}
