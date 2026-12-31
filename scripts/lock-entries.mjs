// lock-entries.mjs — used by assert-dependency-age.sh. Reads a lockfile on stdin
// and prints one tab-separated line per package:
//   name  version  registry-lookup-URL|-  skip-reason (public packages: empty)
// Usage: node scripts/lock-entries.mjs <lockfile basename>
// Exits non-zero on anything it cannot read: a line it dropped would pass unchecked.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const NPM_HOSTS = ['registry.npmjs.org', 'registry.yarnpkg.com'];
const CRATES = ['registry+https://github.com/rust-lang/crates.io-index', 'sparse+https://index.crates.io/'];
// URL lowercases the host and drops a default port.
const url = (s) => (URL.canParse(s) ? new URL(s) : null);
const isNpm = (s) => /^https?:$/.test(url(s)?.protocol) && NPM_HOSTS.includes(url(s).hostname);
const isPypi = (s) => url(s)?.hostname === 'pypi.org' && /^\/simple\/?$/.test(url(s).pathname);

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
    else if (entry.resolved && !isNpm(entry.resolved)) skip = 'not resolved from the public npm registry';
    return [row(name, entry.version, `https://registry.npmjs.org/${name}`, skip)];
  });
}

// uv.lock, poetry.lock, Cargo.lock. Python's tomllib (3.11+) is the parser; -I
// keeps a tomllib.py in the checkout from being imported.
function tomlPackages() {
  const toJson = 'import json,sys,tomllib; json.dump(tomllib.loads(sys.stdin.read()), sys.stdout, default=str)';
  const out = execFileSync('python3', ['-I', '-c', toJson], { input: text, encoding: 'utf8', maxBuffer: 2 ** 28 });
  return (JSON.parse(out).package ?? []).map((p) => {
    // uv records no version for a local project whose version is dynamic.
    const local = p.source?.editable ?? p.source?.virtual ?? p.source?.directory;
    const version = p.version ?? (local === undefined ? undefined : 'dynamic');
    if (typeof p.name !== 'string' || typeof version !== 'string') {
      throw new Error(`[[package]] without a name and version: ${JSON.stringify(p).slice(0, 200)}`);
    }
    return { ...p, version };
  });
}

function skipReason(p) {
  if (file === 'Cargo.lock') {
    if (!p.source) return 'workspace or path crate';
    return CRATES.includes(p.source) ? '' : 'not from crates.io';
  }
  if (p.version.includes('+')) return 'local version, not on PyPI';
  // uv: source = { registry | git | url | path | editable | ... }. poetry: a
  // [package.source] table (type, url) only for packages that are not from PyPI.
  if (!p.source) return '';
  const index = p.source.type ? p.source.url : p.source.registry;
  return isPypi(index ?? '') ? '' : 'not from PyPI';
}

function toml() {
  return tomlPackages().map((p) => {
    const lookup = file === 'Cargo.lock'
      ? `https://crates.io/api/v1/crates/${p.name}/${p.version}`
      : `https://pypi.org/pypi/${p.name}/${p.version}/json`;
    return row(p.name, p.version, lookup, skipReason(p));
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
