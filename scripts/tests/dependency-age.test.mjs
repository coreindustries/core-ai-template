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
const tomlLock = (version, source = 'registry+https://example.com/index') =>
  `[[package]]\nname = "left-pad"\nversion = "${version}"\nsource = "${source}"\n`;
// A uv/Cargo project's own package: it is on no registry.
const ownUv = (version) => `[[package]]\nname = "app"\nversion = "${version}"\nsource = { editable = "." }\n`;
const ownCargo = (version) => `[[package]]\nname = "app"\nversion = "${version}"\n`;

function run(t, path, contents, { before, curlFails = false } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'dep-age-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const repo = join(dir, 'repo');
  const bin = join(dir, 'bin');
  mkdirSync(repo);
  mkdirSync(bin);

  const now = new Date().toISOString();
  const payload = JSON.stringify({
    time: { '2.0.0': now },
    Time: now,
    urls: [{ upload_time_iso_8601: now }],
    version: { created_at: now },
  });
  writeFileSync(join(bin, 'curl'), curlFails ? '#!/bin/sh\nexit 22\n' : `#!/bin/sh\nprintf '%s' '${payload}'\n`);
  chmodSync(join(bin, 'curl'), 0o755);

  const git = (...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com',
    '-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=/dev/null', ...args], { cwd: repo });
  git('init', '-q');
  mkdirSync(dirname(join(repo, path)), { recursive: true });
  if (before !== undefined) {
    writeFileSync(join(repo, path), before);
    git('add', path);
  }
  git('commit', '-q', '--allow-empty', '-m', 'base');
  git('branch', 'base');
  writeFileSync(join(repo, path), contents);
  git('add', path);
  git('commit', '-q', '-m', 'change lockfile');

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

for (const path of ['uv.lock', 'services/api/poetry.lock', 'Cargo.lock']) {
  test(`cooldown rejects a version-only bump in ${path}`, (t) => {
    const r = run(t, path, tomlLock('2.0.0'), { before: tomlLock('1.0.0') });
    assert.equal(r.status, 1, r.stdout + r.stderr);
    assert.match(r.stdout, /left-pad@2\.0\.0/);
  });
}

for (const [path, lock] of [['uv.lock', ownUv], ['Cargo.lock', ownCargo]]) {
  test(`cooldown ignores the project's own version bump in ${path}`, (t) => {
    const r = run(t, path, lock('2.0.0'), { before: lock('1.0.0'), curlFails: true });
    assert.equal(r.status, 0, r.stdout + r.stderr);
  });
}

for (const [path, contents, name] of [
  ['package-lock.json', npmLock('2.0.0'), 'left-pad@2.0.0'],
  ['uv.lock', tomlLock('2.0.0'), 'left-pad@2.0.0'],
  ['Cargo.lock', tomlLock('2.0.0'), 'left-pad@2.0.0'],
  ['go.sum', 'example.com/left-pad v2.0.0 h1:x=\nexample.com/left-pad v2.0.0/go.mod h1:y=\n', 'example.com/left-pad@v2.0.0'],
]) {
  test(`cooldown names the package when the registry lookup for ${path} fails`, (t) => {
    const r = run(t, path, contents, { curlFails: true });
    assert.equal(r.status, 1, r.stdout + r.stderr);
    assert.ok(r.stdout.includes(name), r.stdout + r.stderr);
    assert.match(r.stdout, /could not verify/);
  });
}
