#!/usr/bin/env node
// Tests for ratchet.mjs's repo-wide kinds, "file-lines" and "brief", run
// against the checks as shipped in .claude/ratchets.json.
//
// Run: node --test 'scripts/tests/*.test.mjs'

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync, spawnSync } from 'node:child_process';

const here = dirname(fileURLToPath(import.meta.url));
const ratchetScript = join(here, '..', 'ratchet.mjs');
const realRepoRoot = join(here, '..', '..');
const shipped = JSON.parse(readFileSync(join(realRepoRoot, '.claude', 'ratchets.json'), 'utf8'));
const briefTemplate = readFileSync(join(realRepoRoot, 'prd', '00_brief.md'), 'utf8');

const shippedCheck = (id) => structuredClone(shipped.checks.find((c) => c.id === id));
const sizeCheck = (ceilings = {}) => ({ ...shippedCheck('file-length'), ceilings });
const briefCheck = () => shippedCheck('project-brief-before-code');

const lines = (n) => 'x\n'.repeat(n);

function repo(t, check, files) {
  const dir = mkdtempSync(join(tmpdir(), 'ratchet-limits-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  execFileSync('git', ['init', '-q'], { cwd: dir });
  const all = { '.claude/ratchets.json': JSON.stringify({ roots: ['src'], checks: [check] }), ...files };
  for (const [path, content] of Object.entries(all)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), content);
  }
  execFileSync('git', ['add', '-A'], { cwd: dir });
  return dir;
}

function run(dir, ...args) {
  const r = spawnSync('node', [ratchetScript, ...args], { cwd: dir, encoding: 'utf8', timeout: 10000 });
  return { status: r.status, out: r.stdout + r.stderr };
}

const filledBrief = `# Project brief

## Goal

Ada's bakery can see tomorrow's orders in one list.

## Success metrics

Order list loads in under 2 seconds.

## Security limits

Only staff accounts can read orders. No card data stored.

## Architecture

One web app and one database.

## Research and decision

- https://example.com/open-source-option (open source): no offline mode
- https://example.com/commercial-option (commercial): costs more than the budget

Decision: build
`;

test('file-lines: the shipped cap is 1000', () => {
  assert.equal(sizeCheck().maxLines, 1000);
});

test('file-lines: 1000 lines pass, 1001 fail, with or without a trailing newline', (t) => {
  for (const [content, status] of [
    [lines(1000), 0],
    [lines(1000).slice(0, -1), 0],
    [lines(1001), 1],
    [lines(1001).slice(0, -1), 1],
  ]) {
    const r = run(repo(t, sizeCheck(), { 'src/a.ts': content }));
    assert.equal(r.status, status, r.out);
  }
});

test('file-lines: applies outside "roots"; skips non-code and excluded files', (t) => {
  assert.equal(run(repo(t, sizeCheck(), { 'apps/web/page.tsx': lines(1001) })).status, 1);
  const r = run(repo(t, sizeCheck(), { 'docs/long.md': lines(5000), 'vendor/lib.js': lines(5000) }));
  assert.equal(r.status, 0, r.out);
});

test('file-lines: a recorded ceiling holds, and growth past it fails', (t) => {
  assert.equal(run(repo(t, sizeCheck({ 'src/big.py': 1200 }), { 'src/big.py': lines(1200) })).status, 0);
  assert.equal(run(repo(t, sizeCheck({ 'src/big.py': 1200 }), { 'src/big.py': lines(1201) })).status, 1);
});

test('file-lines: --update lowers and removes ceilings, never raises or adds', (t) => {
  const dir = repo(t, sizeCheck({ 'src/a.py': 1500, 'src/b.py': 1500, 'src/gone.py': 1500, 'src/grew.py': 1100 }), {
    'src/a.py': lines(1200),
    'src/b.py': lines(900),
    'src/grew.py': lines(1101),
    'src/new.py': lines(1001),
  });
  assert.equal(run(dir, '--update').status, 1);
  const cfg = JSON.parse(readFileSync(join(dir, '.claude', 'ratchets.json'), 'utf8'));
  assert.deepEqual(cfg.checks[0].ceilings, { 'src/a.py': 1200, 'src/grew.py': 1100 });
});

test('file-lines: a stale ceiling (shrunk or deleted file) fails without --strict', (t) => {
  assert.equal(run(repo(t, sizeCheck({ 'src/gone.py': 1500 }), {})).status, 1);
  assert.equal(run(repo(t, sizeCheck({ 'src/a.py': 1500 }), { 'src/a.py': lines(1200) })).status, 1);
});

test('file-lines: SQL and CR-only line endings are counted', (t) => {
  assert.equal(run(repo(t, sizeCheck(), { 'db/seed.sql': lines(1001) })).status, 1);
  assert.equal(run(repo(t, sizeCheck(), { 'src/a.js': 'x\r'.repeat(1001) })).status, 1);
});

test('ci.yml.example keeps every declared test runner wired after it replaces ci.yml', () => {
  const example = readFileSync(join(realRepoRoot, '.github', 'workflows', 'ci.yml.example'), 'utf8');
  assert.match(example, /node scripts\/ratchet\.mjs/);
  for (const { by } of shippedCheck('orphaned-test-files').runners) {
    if (by.startsWith('node ')) assert.ok(example.includes(by), by);
  }
});

test('brief: not required while only template tooling and spikes exist', (t) => {
  const r = run(repo(t, briefCheck(), { 'scripts/x.mjs': 'x', 'spikes/try.py': 'x', 'prd/00_brief.md': briefTemplate }));
  assert.equal(r.status, 0, r.out);
});

test('brief: product code with no brief fails, wherever the code lives', (t) => {
  for (const path of ['src/app.py', 'apps/web/page.tsx', 'main.go']) {
    const r = run(repo(t, briefCheck(), { [path]: 'x' }));
    assert.equal(r.status, 1, r.out);
    assert.match(r.out, /missing/);
  }
});

test('brief: the shipped unfilled template fails once code exists', (t) => {
  const r = run(repo(t, briefCheck(), { 'src/app.py': 'x', 'prd/00_brief.md': briefTemplate }));
  assert.equal(r.status, 1);
  assert.match(r.out, /TBD/);
});

test('brief: a filled brief passes, including CRLF', (t) => {
  for (const brief of [filledBrief, filledBrief.replace(/\n/g, '\r\n')]) {
    const r = run(repo(t, briefCheck(), { 'src/app.py': 'x', 'prd/00_brief.md': brief }));
    assert.equal(r.status, 0, r.out);
  }
});

test('brief: an emptied or removed section, no source link, or no decision fails', (t) => {
  for (const [broken, expected] of [
    [filledBrief.replace('One web app and one database.', '<!-- later -->'), /Architecture" is empty/],
    [filledBrief.replace('## Security limits', '## Notes'), /Security limits" is missing/],
    [filledBrief.replace('under 2 seconds', 'fast'), /Success metrics" must match/],
    [filledBrief.replaceAll('https://', ''), /must match/],
    [filledBrief.replace('Decision: build', 'We will see.'), /must match/],
    [filledBrief.replace('Decision: build', 'Decision: adopt | buy | build'), /must match/],
    [filledBrief.replace('Decision: build', 'Decision: adopt or build'), /must match/],
  ]) {
    const r = run(repo(t, briefCheck(), { 'src/app.py': 'x', 'prd/00_brief.md': broken }));
    assert.equal(r.status, 1, r.out);
    assert.match(r.out, expected);
  }
});

test('brief: the shipped template passes once every TBD is filled in', (t) => {
  const brief = briefTemplate.replace('Decision: TBD', 'Decision: adopt').replaceAll('TBD', 'https://example.com 2');
  const r = run(repo(t, briefCheck(), { 'src/app.py': 'x', 'prd/00_brief.md': brief }));
  assert.equal(r.status, 0, r.out);
});

test('repo-wide kinds reject a non-zero baseline and a malformed ceiling', (t) => {
  assert.equal(run(repo(t, { ...sizeCheck(), baseline: 1 }, {})).status, 1);
  assert.equal(run(repo(t, sizeCheck({ 'src/a.py': 'lots' }), {})).status, 1);
});
