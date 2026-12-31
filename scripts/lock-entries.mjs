// lock-entries.mjs — used by assert-dependency-age.sh. Reads a lockfile on stdin
// and prints one tab-separated line per package:
//   name  version  registry-lookup-URL|-  skip-reason (public packages: empty)
// Usage: node scripts/lock-entries.mjs <lockfile basename>
import { readFileSync } from 'node:fs';

const NPM = /^https:\/\/registry\.(npmjs\.org|yarnpkg\.com)\//;
const CRATES = ['registry+https://github.com/rust-lang/crates.io-index', 'sparse+https://index.crates.io/'];
const PYPI = /^https:\/\/pypi\.org\/simple\/?$/;

const file = process.argv[2];
const text = readFileSync(0, 'utf8');

const row = (name, version, url, skip = '') => [name, version, skip ? '-' : url, skip].join('\t');

function npm() {
  const lock = JSON.parse(text);
  if (!lock.packages) return [row('(lockfile)', '1', '', 'lockfileVersion 1 is not parsed')];
  return Object.entries(lock.packages).flatMap(([key, entry]) => {
    if (!key || !entry.version) return [];
    const name = entry.name ?? key.replace(/^(.*\/)?node_modules\//, '');
    let skip = '';
    if (!/(^|\/)node_modules\//.test(key)) skip = 'workspace package';
    else if (entry.resolved && !NPM.test(entry.resolved)) skip = 'not resolved from the public npm registry';
    return [row(name, entry.version, `https://registry.npmjs.org/${name}`, skip)];
  });
}

// uv.lock, poetry.lock, Cargo.lock: [[package]] tables and their sub-tables.
function tomlPackages() {
  const packages = [];
  let pkg = null;
  let table = '';
  for (const line of text.split('\n')) {
    const header = line.match(/^\[\[?([\w."'-]+)\]\]?\s*(#.*)?$/);
    if (header) {
      table = header[1];
      if (line.startsWith('[[package]]')) packages.push(pkg = {});
      else if (!table.startsWith('package.')) pkg = null;
      continue;
    }
    const pair = pkg && line.match(/^(name|version|source|type|url) = (.*)$/);
    if (!pair) continue;
    const [, key, value] = pair;
    const plain = value.replace(/^"|"$/g, '');
    if (table === 'package') pkg[key] = plain;
    else if (table === 'package.source') pkg[`source.${key}`] = plain;
  }
  return packages.filter((p) => p.name && p.version);
}

function skipReason(p) {
  if (file === 'Cargo.lock') {
    if (!p.source) return 'workspace or path crate';
    return CRATES.includes(p.source) ? '' : 'not from crates.io';
  }
  if (p.version.includes('+')) return 'local version, not on PyPI';
  // uv: source = { registry = "..." } or { git | url | path | editable | ... }
  if (p.source && !PYPI.test(p.source.match(/^\{ registry = "([^"]*)"/)?.[1] ?? '')) {
    return 'not from PyPI (uv source)';
  }
  // poetry: a [package.source] table only for packages that are not from PyPI
  if (p['source.type'] && !PYPI.test(p['source.url'] ?? '')) return 'not from PyPI (poetry source)';
  return '';
}

function toml() {
  return tomlPackages().map((p) => {
    const url = file === 'Cargo.lock'
      ? `https://crates.io/api/v1/crates/${p.name}/${p.version}`
      : `https://pypi.org/pypi/${p.name}/${p.version}/json`;
    return row(p.name, p.version, url, skipReason(p));
  });
}

// go.sum does not say where a module came from; GOPRIVATE is how Go is told.
function gomod() {
  const globs = (process.env.GOPRIVATE ?? '').split(',').filter(Boolean).map((glob) => {
    const pattern = glob.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '[^/]*').replace(/\?/g, '[^/]');
    return new RegExp(`^${pattern}(/|$)`);
  });
  // The module proxy spells an uppercase letter as "!" + lowercase.
  const escape = (s) => s.replace(/[A-Z]/g, (c) => `!${c.toLowerCase()}`);
  return text.split('\n').filter(Boolean).map((line) => {
    const [mod, ver] = line.split(' ');
    const version = ver.replace(/\/go\.mod$/, '');
    const skip = globs.some((g) => g.test(mod)) ? 'matches GOPRIVATE' : '';
    return row(mod, version, `https://proxy.golang.org/${escape(mod)}/@v/${escape(version)}.info`, skip);
  });
}

const parse = { 'package-lock.json': npm, 'go.sum': gomod }[file] ?? toml;
if (text.trim()) console.log(parse().join('\n'));
