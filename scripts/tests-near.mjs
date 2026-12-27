// Which tests to run for a change, nearest first. Known are what each file imports or names, and, once a
// run has written it down (node scripts/test-all.mjs --learn), which tests ran which functions. A test
// that ran a changed function that few others run is near it; one that only starts a cut0, as most do, is far.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const CODE = /\.(mjs|cjs|js)$/;
const git = (root, ...args) => { try { return execFileSync('git', ['-C', root, ...args], { encoding: 'utf8', maxBuffer: 1 << 26, stdio: ['ignore', 'pipe', 'ignore'] }).trim(); } catch { return ''; } };
const lines = (text) => text.split('\n').filter(Boolean);

// What changed here: files not yet committed, and what was committed since this branch left the others.
export function changedFiles(root, since = null) {
  const base = since ?? leftAt(root);
  return [...new Set([...(base ? lines(git(root, 'diff', '--name-only', base)) : lines(git(root, 'diff', '--name-only', 'HEAD'))), ...lines(git(root, 'ls-files', '--others', '--exclude-standard'))])];
}
// The last commit that this branch has in common with any other. All of it, where another branch has it all.
export function leftAt(root) {
  const here = git(root, 'rev-parse', 'HEAD');
  const own = git(root, 'symbolic-ref', '-q', 'HEAD');
  if (lines(git(root, 'for-each-ref', '--format=%(refname)', '--contains', here, 'refs/heads')).some((b) => b !== own)) return here;
  let best = null;
  for (const b of new Set(lines(git(root, 'for-each-ref', '--format=%(objectname)', 'refs/heads')))) {
    const at = git(root, 'merge-base', here, b);
    if (!at || at === here) continue;
    const n = Number(git(root, 'rev-list', '--count', `${at}..${here}`));
    if (!best || n < best.n) best = { at, n };
  }
  return best?.at ?? here;
}

function walk(dir, out = []) {
  let list = [];
  try { list = fs.readdirSync(dir, { withFileTypes: true }); } catch { return out; }
  for (const e of list) if (e.isDirectory()) walk(path.join(dir, e.name), out); else out.push(path.join(dir, e.name));
  return out;
}

// Every file that a file of code names: what it imports, and what it opens, starts or reads by a path in quotes.
export function readGraph(root) {
  const files = ['src', 'bin', 'scripts', 'test', 'native', 'docs', 'skills', 'tools'].flatMap((d) => walk(path.join(root, d))).concat(['README.md', 'package.json', 'THIRD_PARTY_NOTICES.md'].map((f) => path.join(root, f)));
  const rel = (f) => path.relative(root, f);
  const known = new Set(files.map(rel));
  const users = new Map();
  const importers = new Map();
  const add = (f, by, to = users) => { if (f !== by && known.has(f)) (to.get(f) ?? to.set(f, new Set()).get(f)).add(by); };
  for (const f of files.filter((x) => CODE.test(x))) {
    const text = fs.readFileSync(f, 'utf8');
    const by = rel(f);
    for (const m of text.matchAll(/(?:from|import)\s*\(?\s*['"](\.{1,2}\/[^'"]+)['"]/g)) add(rel(path.resolve(path.dirname(f), m[1])), by, importers);
    for (const m of text.matchAll(/['"`](\.{1,2}\/[^'"`\s]+)['"`]/g)) add(rel(path.resolve(path.dirname(f), m[1])), by);
    for (const m of text.matchAll(/['"`]((?:src|bin|scripts|test|native|docs|skills|tools)\/[^'"`\s]+)['"`]/g)) add(m[1], by);
    for (const m of text.matchAll(/path\.join\((?:ROOT|root|REPO),\s*((?:['"][^'"]+['"],?\s*)+)\)/g)) add([...m[1].matchAll(/['"]([^'"]+)['"]/g)].map((x) => x[1]).join('/'), by);
  }
  return { users, importers, files: known };
}

// How many steps from a changed file to each test: 1 where a test (or what only tests use) names it, 2 where it
// names a file that does, and so on. A step inside test/ is none: a helper is part of its test.
export function stepsTo({ users }, file) {
  const at = new Map([[file, file.startsWith('test/') ? 1 : 0]]);
  for (let q = [file]; q.length;) {
    const next = [];
    for (const f of q) for (const by of users.get(f) ?? []) {
      const d = at.get(f) + (f.startsWith('test/') ? 0 : 1);
      if (!(at.get(by) <= d)) { at.set(by, d); next.push(by); }
    }
    q = next;
  }
  return new Map([...at].filter(([f]) => /^test\/[^/]+\.test\.mjs$/.test(f)));
}

const stem = (f) => path.basename(f).replace(/\.(test\.)?[a-z]+$/, '').replace(/-\d+$/, '');

// The functions of a file that a change touched, by the places they had when the map was made. null: not known.
function touched(root, map, file) {
  const known = map?.files?.[file];
  if (!known || !map.commit) return null;
  const was = git(root, 'show', `${map.commit}:${file}`);
  const diff = git(root, 'diff', '-U0', '--no-color', map.commit, '--', file);
  if (!was) return null;
  const starts = [0];
  for (let i = was.indexOf('\n'); i >= 0; i = was.indexOf('\n', i + 1)) starts.push(i + 1);
  const hit = new Set();
  for (const m of diff.matchAll(/^@@ -(\d+)(?:,(\d+))? \+/gm)) {
    const a = Number(m[1]), n = m[2] === undefined ? 1 : Number(m[2]);
    // An added line belongs where it was put: between line a and the next.
    const from = starts[(n ? a : a + 1) - 1] ?? was.length, to = n ? (starts[a - 1 + n] ?? was.length + 1) - 1 : from;
    // The smallest function around it.
    let in_ = null;
    for (const [i, [s, e]] of known.entries()) if (s <= from && e >= to && (!in_ || e - s < in_.size)) in_ = { i, size: e - s };
    if (in_) hit.add(in_.i);
    // And every function that lies within what changed.
    for (const [i, [s, e]] of known.entries()) if (s >= from && e <= to) hit.add(i);
  }
  return hit;
}

// The tests a change reaches, nearest first: [{ test, near, why }]. near is 1 and more for what is to be run, less
// for what only starts the changed code on its way.
export function nearTests(root, changed, { map = null, graph = readGraph(root) } = {}) {
  const tests = [...graph.files].filter((f) => /^test\/[^/]+\.test\.mjs$/.test(f));
  const best = new Map();
  const say = (t, near, why) => { if (!(best.get(t)?.near >= near)) best.set(t, { test: t, near, why }); };
  for (const f of changed) {
    if (tests.includes(f)) { say(f, 100, 'it changed itself'); continue; }
    const steps = stepsTo(graph, f);
    for (const [t, d] of steps) {
      if (d <= 1) say(t, f === 'test/helpers.mjs' ? 0.5 : 10, `uses ${f}`);
      else say(t, 1 / (d * 10), `starts ${f} on its way`);
    }
    for (const t of tests) if (stem(t) === stem(f) || stem(t).startsWith(`${stem(f)}-`)) say(t, 20, `is named as ${f}`);
    // kit-voices for src/kit/voices.mjs, voices-page for it too: a test that has all the words of the file's name in its own.
    if (/^(?:src|scripts|bin|native|tools)\//.test(f)) for (const t of tests) if (stem(f).split('-').every((w) => w.length > 2 && stem(t).split('-').includes(w))) say(t, 15, `is named after ${f}`);
    const hit = touched(root, map, f);
    if (hit) {
      const ran = map.files[f];
      const score = new Map();
      for (const i of hit) for (const t of ran[i][2]) score.set(t, (score.get(t) ?? 0) + 1 / ran[i][2].length);
      const top = Math.max(0, ...score.values());
      for (const [t, s] of score) { const name = `test/${map.tests[t]}.test.mjs`; if (graph.files.has(name)) say(name, Math.max(s * 40, 5 * (s / top)), `ran what changed in ${f}`); }
    }
  }
  return [...best.values()].sort((a, b) => b.near - a.near || (a.test < b.test ? -1 : 1));
}
