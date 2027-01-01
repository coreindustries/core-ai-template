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
const CRATES = '"registry+https://github.com/rust-lang/crates.io-index"';
const PYPI = '{ registry = "https://pypi.org/simple" }';
const toml = (version, extra = '', name = 'left-pad') =>
  `[[package]]\nname = "${name}"\nversion = "${version}"\n${extra}`;
const tomlLock = (version, path = 'uv.lock') =>
  toml(version, `source = ${path.endsWith('Cargo.lock') ? CRATES : PYPI}\n`);
// A uv/Cargo project's own package: it is on no registry.
const ownUv = (version) => toml(version, 'source = { editable = "." }\n', 'app');
const ownCargo = (version) => toml(version, '', 'app');

function run(t, path, contents, { before, curlFails = false, env = {} } = {}) {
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
    env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, BASE_REF: 'base', ...env },
  });
}

for (const [path, contents] of [
  ['package-lock.json', npmLock('2.0.0')],
  ['apps/web/package-lock.json', npmLock('2.0.0')],
  ['uv.lock', tomlLock('2.0.0', 'uv.lock')],
  ['services/api/uv.lock', tomlLock('2.0.0', 'services/api/uv.lock')],
  ['services/api/poetry.lock', tomlLock('2.0.0', 'services/api/poetry.lock')],
  ['crates/cli/Cargo.lock', tomlLock('2.0.0', 'crates/cli/Cargo.lock')],
]) {
  test(`cooldown rejects a just-published dependency in ${path}`, (t) => {
    const r = run(t, path, contents);
    assert.equal(r.status, 1, r.stdout + r.stderr);
    assert.match(r.stdout, /left-pad@2\.0\.0/);
  });
}

for (const path of ['uv.lock', 'services/api/poetry.lock', 'Cargo.lock']) {
  test(`cooldown rejects a version-only bump in ${path}`, (t) => {
    const r = run(t, path, tomlLock('2.0.0', path), { before: tomlLock('1.0.0', path) });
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
  ['Cargo.lock', tomlLock('2.0.0', 'Cargo.lock'), 'left-pad@2.0.0'],
  ['go.sum', 'example.com/left-pad v2.0.0 h1:x=\nexample.com/left-pad v2.0.0/go.mod h1:y=\n', 'example.com/left-pad@v2.0.0'],
]) {
  test(`cooldown names the package when the registry lookup for ${path} fails`, (t) => {
    const r = run(t, path, contents, { curlFails: true });
    assert.equal(r.status, 1, r.stdout + r.stderr);
    assert.ok(r.stdout.includes(name), r.stdout + r.stderr);
    assert.match(r.stdout, /could not verify/);
  });
}

test('cooldown case-encodes Go module paths for the proxy', (t) => {
  const mod = 'github.com/BurntSushi/toml';
  const r = run(t, 'go.sum', `${mod} v1.0.0-RC1 h1:x=\n`, { curlFails: true });
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.ok(r.stdout.includes('proxy.golang.org/github.com/!burnt!sushi/toml/@v/v1.0.0-!r!c1.info'), r.stdout);
});

test('cooldown skips a Go module matched by GOPRIVATE', (t) => {
  const r = run(t, 'go.sum', 'git.corp.example/team/lib v1.0.0 h1:x=\n',
    { curlFails: true, env: { GOPRIVATE: 'git.corp.example/*' } });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /SKIP.*git\.corp\.example\/team\/lib@v1\.0\.0.*GOPRIVATE/);
});

const npmEntry = (key, entry) => JSON.stringify({ packages: { '': { name: 'root' }, [key]: entry } }, null, 2);
const dep = (resolved) => npmEntry('node_modules/dep', { version: '2.0.0', resolved });

for (const [label, path, contents] of [
  ['npm workspace', 'package-lock.json', npmEntry('packages/dep', { name: 'dep', version: '2.0.0' })],
  ['npm git', 'package-lock.json', dep('git+ssh://git@github.com/o/dep.git#abc')],
  ['npm file', 'package-lock.json', dep('file:../dep')],
  ['npm private registry', 'package-lock.json', dep('https://npm.corp.example/dep/-/dep-2.0.0.tgz')],
  ['uv git', 'uv.lock', toml('2.0.0', 'source = { git = "https://github.com/o/dep" }\n', 'dep')],
  ['uv url', 'uv.lock', toml('2.0.0', 'source = { url = "https://example.com/dep.tar.gz" }\n', 'dep')],
  ['uv private index', 'uv.lock', toml('2.0.0', 'source = { registry = "https://pypi.corp.example/simple" }\n', 'dep')],
  ['torch local version', 'uv.lock', toml('2.0.0+cu121', `source = ${PYPI}\n`, 'dep')],
  ['poetry git', 'poetry.lock', toml('2.0.0', '\n[package.source]\ntype = "git"\nurl = "https://github.com/o/dep"\n', 'dep')],
  ['poetry private index', 'poetry.lock', toml('2.0.0', '\n[package.source]\ntype = "legacy"\nurl = "https://pypi.corp.example/simple"\n', 'dep')],
  ['cargo git', 'Cargo.lock', toml('2.0.0', 'source = "git+https://github.com/o/dep#abc"\n', 'dep')],
  ['cargo private registry', 'Cargo.lock', toml('2.0.0', 'source = "registry+https://crates.corp.example/index"\n', 'dep')],
  ['cargo workspace', 'Cargo.lock', toml('2.0.0', '', 'dep')],
]) {
  test(`cooldown skips and names a ${label} package`, (t) => {
    const r = run(t, path, contents, { curlFails: true });
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.match(r.stdout, /SKIP.*dep@2\.0\.0/);
  });
}

test('cooldown still checks a public npm package with a resolved URL', (t) => {
  const r = run(t, 'package-lock.json', dep('https://registry.npmjs.org/dep/-/dep-2.0.0.tgz'), { curlFails: true });
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stdout, /dep@2\.0\.0.*could not verify/);
  assert.match(r.stdout, /Next step/);
  assert.doesNotMatch(r.stdout, /security-hotfix-waiver' label on the PR/);
});

for (const header of ['[[patch.unused]]', '[metadata]']) {
  test(`cooldown ends a Cargo package at ${header}`, (t) => {
    const lock = `${tomlLock('2.0.0', 'Cargo.lock')}\n${header}\nname = "other"\nversion = "9.9.9"\n`;
    const r = run(t, 'Cargo.lock', lock);
    assert.equal(r.status, 1, r.stdout + r.stderr);
    assert.match(r.stdout, /left-pad@2\.0\.0/);
    assert.doesNotMatch(r.stdout, /9\.9\.9/);
  });
}

test('cooldown attributes an npm version bump to the package that changed', (t) => {
  const lock = (version) => JSON.stringify({ packages: {
    'node_modules/aaa': { version: '2.0.0' },
    'node_modules/zzz': { version },
  } }, null, 2);
  const r = run(t, 'package-lock.json', lock('2.0.0'), { before: lock('1.0.0'), curlFails: true });
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stdout, /zzz@2\.0\.0/);
  assert.doesNotMatch(r.stdout, /aaa@/);
});

for (const [label, lock] of [
  ['CRLF line endings', tomlLock('2.0.0').replaceAll('\n', '\r\n')],
  ['no spaces around =', `[[package]]\nname="left-pad"\nversion="2.0.0"\n`],
  ['quoted keys', `[[package]]\n"name" = "left-pad"\n"version" = "2.0.0"\n`],
]) {
  test(`cooldown reads a lockfile with ${label}`, (t) => {
    const r = run(t, 'uv.lock', lock);
    assert.equal(r.status, 1, r.stdout + r.stderr);
    assert.match(r.stdout, /left-pad@2\.0\.0/);
  });
}

for (const [label, lock] of [
  ['garbage', `${tomlLock('2.0.0')}not toml {{{\n`],
  ['a package without a version', '[[package]]\nname = "left-pad"\n'],
  ['a package without a name', '[[package]]\nversion = "2.0.0"\n'],
]) {
  test(`cooldown fails closed on ${label}`, (t) => {
    const r = run(t, 'uv.lock', lock);
    assert.notEqual(r.status, 0, r.stdout + r.stderr);
    assert.match(r.stdout, /cannot read uv\.lock/);
  });
}

test('cooldown skips the uv project itself when its version is dynamic', (t) => {
  const r = run(t, 'uv.lock', '[[package]]\nname = "app"\nsource = { editable = "." }\n', { curlFails: true });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /SKIP.*app@/);
});

test('cooldown counts skipped entries in its OK line', (t) => {
  const r = run(t, 'uv.lock', toml('2.0.0', 'source = { git = "https://github.com/o/dep" }\n', 'dep'), { curlFails: true });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /OK:.*1 entries skipped/);
});

test('cooldown checks other spellings of the public npm registry host', (t) => {
  const r = run(t, 'package-lock.json', dep('http://Registry.NPMJS.org:80/dep/-/dep-2.0.0.tgz'), { curlFails: true });
  assert.equal(r.status, 1, r.stdout + r.stderr);
});

test('cooldown offers no in-repo bypass', (t) => {
  const r = run(t, 'uv.lock', tomlLock('2.0.0'));
  assert.match(r.stdout, /repository admin/);
  assert.doesNotMatch(r.stdout, /set MIN_AGE_HOURS/);
});
