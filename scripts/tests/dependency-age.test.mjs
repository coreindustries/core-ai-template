// dependency-age.test.mjs — scripts/assert-dependency-age.sh must see lockfiles
// at any depth, not only the repo root.
//
// curl is stubbed to report every package as published just now, so any
// lockfile entry the script actually reads must fail the cooldown.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, chmodSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname, resolve } from 'node:path';

const SCRIPT = resolve('scripts/assert-dependency-age.sh');

const npmLock = (version) => JSON.stringify(
  { packages: { 'node_modules/left-pad': { version } } }, null, 2,
);
const tomlLock = (version) => `[[package]]\nname = "left-pad"\nversion = "${version}"\n`;

function run(t, path, contents) {
  const dir = mkdtempSync(join(tmpdir(), 'dep-age-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const repo = join(dir, 'repo');
  const bin = join(dir, 'bin');
  mkdirSync(repo);
  mkdirSync(bin);

  const now = new Date().toISOString();
  const payload = JSON.stringify({
    time: { '2.0.0': now },
    urls: [{ upload_time_iso_8601: now }],
    version: { created_at: now },
  });
  writeFileSync(join(bin, 'curl'), `#!/bin/sh\nprintf '%s' '${payload}'\n`);
  chmodSync(join(bin, 'curl'), 0o755);

  const git = (...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com',
    '-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=/dev/null', ...args], { cwd: repo });
  git('init', '-q');
  git('commit', '-q', '--allow-empty', '-m', 'base');
  git('branch', 'base');
  mkdirSync(dirname(join(repo, path)), { recursive: true });
  writeFileSync(join(repo, path), contents);
  git('add', path);
  git('commit', '-q', '-m', 'add lockfile');

  return spawnSync('bash', [SCRIPT], {
    cwd: repo,
    encoding: 'utf8',
    timeout: 30000,
    env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, BASE_REF: 'base' },
  });
}

for (const [path, contents] of [
  ['package-lock.json', npmLock('2.0.0')],
  ['apps/web/package-lock.json', npmLock('2.0.0')],
  ['uv.lock', tomlLock('2.0.0')],
  ['services/api/uv.lock', tomlLock('2.0.0')],
  ['services/api/poetry.lock', tomlLock('2.0.0')],
  ['crates/cli/Cargo.lock', tomlLock('2.0.0')],
]) {
  test(`cooldown rejects a just-published dependency in ${path}`, (t) => {
    const r = run(t, path, contents);
    assert.equal(r.status, 1, r.stdout + r.stderr);
    assert.match(r.stdout, /left-pad@2\.0\.0/);
  });
}
