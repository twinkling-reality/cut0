#!/usr/bin/env node
// The tests, side by side: the longest first, each file in a process of its own and inside the limits of
// this Mac that heavy work has (src/heavy/gate.mjs), the speed checks by themselves at the end.
//
//   node scripts/test-all.mjs                      every test
//   node scripts/test-all.mjs --near changed       those near what changed on this branch and is not yet elsewhere
//   node scripts/test-all.mjs --near src/a.mjs ... those near these files
//   node scripts/test-all.mjs chats canvas-1       these files, or all whose name begins so with a * at its end
//   node scripts/test-all.mjs --again              those that were not clean the last time
//
//   --parts <n>    how many run side by side        --most <n>    with --near, at most this many (40)
//   --far          with --near, all that reach it   --since <ref> what "changed" is measured from
//   --list         only say what would run          --out <dir>   where each test's own output goes
//   --learn        also write down which test ran which function, for --near
//
// It says at its end what failed, what was cut off, and what was skipped and why. It ends with 1 unless all ran
// and passed. A test says how it wants to run in a comment line of its own: "test-all: alone" (it measures how
// long something takes) or "test-all: many programs" (it starts more at once than one job of this Mac may).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createGate } from '../src/heavy/gate.mjs';
import { MOST_PROGRAMS, limitsFor, readLimits, thisMac, gateFolder } from '../src/heavy/limits.mjs';
import { adopt, jobNow } from '../src/heavy/job.mjs';
import { changedFiles, nearTests, readGraph, stepsTo } from './tests-near.mjs';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const BROWSER = 'test/cdp.mjs';
// How long one file may take before it is cut off.
const FILE_MINUTES = 15;
// With --near, at least this many of the tests that reach the change.
const LEAST_NEAR = 10;

// ---------- what is asked ----------

const TAKES = { parts: Number, most: Number, since: String, out: String };
const FLAGS = ['near', 'far', 'list', 'learn', 'again', 'help'];
export function readArgs(argv) {
  const a = { names: [] };
  for (let i = 0; i < argv.length; i++) {
    const m = /^--([a-z]+)(?:=(.*))?$/.exec(argv[i]);
    if (!m) { a.names.push(argv[i]); continue; }
    if (FLAGS.includes(m[1]) && m[2] === undefined) a[m[1]] = true;
    else if (TAKES[m[1]]) {
      a[m[1]] = TAKES[m[1]](m[2] ?? argv[++i]);
      if (a[m[1]] === undefined || Number.isNaN(a[m[1]]) || (TAKES[m[1]] === Number && a[m[1]] < 1)) throw new Error(`--${m[1]} needs a value`);
    } else throw new Error(`no such option: ${argv[i]}`);
  }
  if (a.near && !a.names.length) a.names.push('changed');
  return a;
}
const nameOf = (f) => path.basename(f).replace(/\.test\.mjs$/, '');
// The files that names mean: "chats", "test/chats.test.mjs", "canvas*". A name of nothing is an error, never a quiet nothing.
export function named(all, names) {
  const out = new Set();
  for (const n of names) {
    const want = nameOf(n);
    const hit = all.filter((f) => (want.endsWith('*') ? nameOf(f).startsWith(want.slice(0, -1)) : nameOf(f) === want));
    if (!hit.length) throw new Error(`no test is named ${n}`);
    for (const f of hit) out.add(f);
  }
  return all.filter((f) => out.has(f));
}

// ---------- what is known of each test ----------

// Beside the repository's own records, so that every working copy of it shares them and none is committed.
export function keptIn(root = ROOT) {
  try { return path.join(path.resolve(root, execFileSync('git', ['-C', root, 'rev-parse', '--git-common-dir'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()), 'cut0-tests'); } catch { return path.join(os.tmpdir(), 'cut0-tests'); }
}
const readJson = (file, or) => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return or; } };
function writeJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.part-${process.pid}`;
  fs.writeFileSync(tmp, JSON.stringify(value));
  fs.renameSync(tmp, file);
}
export const wants = (text) => ({ alone: /^\/\/.*test-all: .*\balone\b/m.test(text), many: /^\/\/.*test-all: .*\bmany programs\b/m.test(text) });
// How long a file takes, in seconds: as it last did, else a guess by what it starts.
export const guess = (steps, f) => (steps.browser.has(f) ? 30 : steps.daemon.has(f) ? 5 : 1);

// How many run side by side when nobody says: three quarters of the cores and never more than one for every 4 GB. Inside
// a job of this Mac (cut0 run) it is one job among others and keeps small.
export function partsFor({ cores, memory_gb: gb }, inside = false) {
  const n = Math.max(1, Math.min(Math.round(cores * 0.75), Math.floor(gb / 4)));
  return inside ? Math.min(3, n) : n;
}

// ---------- one file ----------

// What a test file's own report (TAP) says: the counts, and each test that failed, was cut off or was skipped.
export function readReport(text) {
  const count = Object.fromEntries(['tests', 'pass', 'fail', 'cancelled', 'skipped', 'todo'].map((k) => [k, Number(new RegExp(`^# ${k} (\\d+)`, 'm').exec(text)?.[1] ?? NaN)]));
  const failed = [], skipped = [];
  const lines = text.split('\n');
  for (const [i, l] of lines.entries()) {
    const m = /^( *)(not )?ok \d+ - (.*?)(?: # (SKIP|TODO) ?(.*))?$/.exec(l);
    if (!m || m[3].endsWith('.test.mjs')) continue;
    const name = m[3].replace(/\\(.)/g, '$1');
    if (m[4] === 'SKIP') skipped.push({ name, why: m[5].replace(/\\(.)/g, '$1') || 'no reason given' });
    if (!m[2] || m[4]) continue;
    const own = [];
    for (let k = i + 1; k < lines.length && !/^ *\.\.\.$/.test(lines[k]); k++) own.push(lines[k].slice(m[1].length));
    const said = own.join('\n');
    const kind = /failureType: '([^']+)'/.exec(said)?.[1];
    // One that failed because of a test inside it is told by that one.
    if (kind === 'subtestsFailed') continue;
    const error = /^ {2}error: (?:\|-\n((?: {4}.*\n?)+)|'?(.*?)'?$)/m.exec(said);
    failed.push({ name, cut: kind === 'cancelledByParent' || kind === 'testTimeoutFailure', error: (error?.[1]?.replace(/^ {4}/gm, '') ?? error?.[2] ?? '').replace(/\n\s*\n/g, '\n').trim(), at: /file:\/\/\S+?\/((?:test|src|bin|scripts)\/\S+?:\d+)/.exec(said)?.[1] ?? /location: '.*?\/(test\/[^']+)'/.exec(said)?.[1] ?? '' });
  }
  return { count, failed, skipped, whole: Number.isFinite(count.fail) };
}

// No test reaches the person's own Claude Code, their keys or a window of their Mac (test/helpers.mjs does the same).
function env(root) {
  const e = { ...process.env, CUT0_CHOOSER: '0', PATH: [path.join(root, 'test', 'fixtures', 'no-agent'), process.env.PATH].filter(Boolean).join(path.delimiter) };
  for (const k of ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'CLAUDE_CODE_OAUTH_TOKEN', 'NODE_TEST_CONTEXT']) delete e[k];
  return e;
}
async function runFile(file, { root, gate, out, stop, extra = {} }) {
  const log = path.join(out, `${nameOf(file)}.txt`);
  const r = { file, log, ms: 0, cpu: null, stopped: null, code: null, left: 0 };
  if (stop.signal.aborted) return { ...r, stopped: 'the run was stopped' };
  const fd = fs.openSync(log, 'w');
  const used = path.join(out, `.${nameOf(file)}.time`);
  try {
    const turn = await gate.ask({ kind: 'test', place: false, signal: stop.signal });
    const t0 = performance.now();
    try {
      await turn.run(async () => {
        const job = jobNow();
        // time(1) counts what the file and everything it waited for took of the processor.
        const child = spawn('/usr/bin/time', ['-p', '-o', used, process.execPath, '--test', '--test-reporter=tap', file], { cwd: root, env: { ...env(root), ...extra }, stdio: ['ignore', fd, fd], detached: true });
        adopt(child, job, { group: true });
        const end = () => { try { process.kill(-child.pid, 'SIGTERM'); } catch { /* ended */ } };
        stop.signal.addEventListener('abort', end, { once: true });
        r.code = await new Promise((go) => { child.once('error', () => go(127)); child.once('exit', (c, s) => go(c ?? s)); });
        stop.signal.removeEventListener('abort', end);
        r.ms = performance.now() - t0;
        if (!job.over) r.left = (await gate.rest(job)).found;
      });
    } catch (e) {
      if (!e?.over) throw e;
      r.ms = performance.now() - t0;
      r.stopped = e.message;
    } finally { turn.release(); }
  } catch (e) {
    if (e?.name !== 'AbortError') throw e;
    r.stopped = 'the run was stopped';
  } finally { fs.closeSync(fd); }
  if (stop.signal.aborted) r.stopped ??= 'the run was stopped';
  try { const t = fs.readFileSync(used, 'utf8'); r.cpu = Number(/^user ([\d.]+)/m.exec(t)[1]) + Number(/^sys ([\d.]+)/m.exec(t)[1]); } catch { /* it was stopped */ }
  fs.rmSync(used, { force: true });
  Object.assign(r, readReport(fs.readFileSync(log, 'utf8')));
  r.clean = !r.stopped && r.code === 0 && r.whole && !r.count.fail && !r.count.cancelled;
  return r;
}

// ---------- all of them ----------

const time = (ms) => { const s = Math.round(ms / 1000); return s < 90 ? `${s} s` : `${Math.floor(s / 60)} min ${s % 60} s`; };
const many = (n, one, more = `${one}s`) => `${n} ${n === 1 ? one : more}`;

export async function runTests(plan, { root = ROOT, parts, out, say = console.log, stop = new AbortController(), minutes = FILE_MINUTES, extra = () => ({}) }) {
  fs.mkdirSync(out, { recursive: true });
  // The owner's own limits for this Mac hold here too; its places are not taken, since this counts its own.
  const mac = thisMac();
  const limits = () => ({ ...limitsFor(mac, readLimits(gateFolder(null), mac)), job_minutes: minutes });
  const gates = [MOST_PROGRAMS, 2000].map((most) => createGate({ dir: path.join(out, '.gate'), limits, most }));
  const results = [];
  const t0 = performance.now();
  const done = async (f) => {
    const r = await runFile(f.file, { root, gate: gates[f.many ? 1 : 0], out, stop, extra: extra(f.file) });
    results.push(r);
    if (!r.clean) say(`not clean: ${nameOf(f.file)} (${results.length} of ${plan.length} done)`);
    if (r.left) say(`${nameOf(f.file)} left ${many(r.left, 'program')} running, now stopped`);
  };
  try {
    const line = plan.filter((f) => !f.alone);
    await Promise.all(Array.from({ length: Math.min(parts, line.length) }, async () => { while (line.length && !stop.signal.aborted) await done(line.shift()); }));
    for (const f of plan.filter((x) => x.alone)) if (!stop.signal.aborted) await done(f);
  } finally { for (const g of gates) g.close(); fs.rmSync(path.join(out, '.gate'), { recursive: true, force: true }); }
  const ran = new Set(results.map((r) => r.file));
  for (const f of plan) if (!ran.has(f.file)) results.push({ file: f.file, stopped: 'never started', clean: false, ms: 0, cpu: null, failed: [], skipped: [], count: {} });
  return { results, ms: performance.now() - t0, parts: Math.min(parts, plan.length) };
}

// What a person or an agent reads at the end: first whether all is well, then each thing that is not.
export function told({ results, ms, parts }) {
  const sum = (k) => results.reduce((n, r) => n + (r.count?.[k] || 0), 0);
  const bad = results.filter((r) => !r.clean);
  const lines = [`${bad.length ? `NOT CLEAN: ${bad.length} of ${many(results.length, 'file')}` : `All clean: ${many(results.length, 'file')}`}, ${many(sum('tests'), 'test')}, ${sum('pass')} passed, ${sum('fail')} failed, ${sum('cancelled')} cut off, ${sum('skipped')} skipped, in ${time(ms)} with ${parts} side by side.`];
  for (const r of bad) {
    lines.push('', `${nameOf(r.file)}${r.stopped ? `: stopped: ${r.stopped}` : !r.whole ? ': it ended before its report did' : ''}  ${r.log ?? ''}`);
    for (const f of r.failed.slice(0, 8)) lines.push(`  ${f.cut ? 'cut off' : 'failed'}: ${f.name}${f.at ? ` (${f.at})` : ''}`, ...f.error.split('\n').slice(0, 6).map((l) => `    ${l.slice(0, 240)}`));
    if (r.failed.length > 8) lines.push(`  and ${r.failed.length - 8} more`);
  }
  const why = new Map();
  for (const r of results) for (const s of r.skipped ?? []) why.set(s.why, [...(why.get(s.why) ?? []), nameOf(r.file)]);
  if (why.size) lines.push('', 'Skipped:', ...[...why].map(([w, fs_]) => `  ${fs_.length} in ${[...new Set(fs_)].slice(0, 4).join(', ')}${new Set(fs_).size > 4 ? ' and others' : ''}: ${w}`));
  if (bad.length) lines.push('', 'Only these again: node scripts/test-all.mjs --again');
  return lines.join('\n');
}

export function planOf(root, a, { kept = keptIn(root), all = fs.readdirSync(path.join(root, 'test')).filter((f) => f.endsWith('.test.mjs')).sort().map((f) => `test/${f}`) } = {}) {
  const seconds = readJson(path.join(kept, 'seconds.json'), {});
  let notes = '';
  let files = all;
  const graph = readGraph(root);
  if (a.near) {
    const changed = a.names.flatMap((n) => (n === 'changed' ? changedFiles(root, a.since) : [path.relative(root, path.resolve(root, n))]));
    for (const f of changed) if (!a.names.includes('changed') && !graph.files.has(f)) throw new Error(`no such file here: ${f}`);
    const map = readJson(path.join(kept, 'ran.json'), null);
    const reach = nearTests(root, changed, { graph, map });
    // Few or none that name the file says little: the next ones that reach it run as well, never a quiet nothing.
    const near = a.far ? reach : reach.slice(0, Math.min(a.most ?? 40, Math.max(LEAST_NEAR, reach.filter((x) => x.near >= 1).length)));
    files = near.map((x) => x.test);
    notes = `${many(changed.length, 'changed file')}: ${files.length} of the ${reach.length} tests that reach ${changed.length === 1 ? 'it' : 'them'}, the nearest${a.far ? ' and the far ones' : reach.length > files.length ? ' (all: --far)' : ''}.`;
  } else if (a.again) files = (readJson(path.join(kept, 'again.json'), {})[root] ?? []).filter((f) => all.includes(f));
  else if (a.names.length) files = named(all, a.names);
  const by = { users: graph.importers };
  const steps = { browser: stepsTo(by, BROWSER), daemon: stepsTo(by, 'src/daemon.mjs') };
  const plan = files.map((file) => ({ file, seconds: seconds[nameOf(file)] ?? guess(steps, file), browser: steps.browser.has(file), ...wants(fs.readFileSync(path.join(root, file), 'utf8')) }));
  return { plan: plan.sort((x, y) => y.seconds - x.seconds || (x.file < y.file ? -1 : 1)), notes };
}

async function main(argv) {
  let a;
  try { a = readArgs(argv); } catch (e) { console.error(e.message); return 2; }
  if (a.help) { console.log(fs.readFileSync(fileURLToPath(import.meta.url), 'utf8').split('\n').slice(1).filter((l, i, all) => all.slice(0, i + 1).every((x) => x.startsWith('//'))).map((l) => l.replace(/^\/\/ ?/, '')).join('\n')); return 0; }
  const kept = keptIn();
  let planned;
  try { planned = planOf(ROOT, a, { kept }); } catch (e) { console.error(e.message); return 2; }
  const { plan, notes } = planned;
  if (notes) console.log(notes);
  if (a.list) { for (const f of plan) console.log(`${nameOf(f.file)}  ${f.seconds.toFixed(0)} s${f.browser ? '  browser' : ''}${f.alone ? '  alone' : ''}`); return 0; }
  if (!plan.length) { console.log(a.again ? 'Nothing was left unclean the last time.' : 'No test to run.'); return 0; }
  const parts = a.parts ?? partsFor(thisMac(), !!process.env.CUT0_RUN);
  const out = a.out ? path.resolve(a.out) : fs.mkdtempSync(path.join(os.tmpdir(), 'cut0-test-run-'));
  const stop = new AbortController();
  for (const s of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.once(s, () => stop.abort());
  console.log(`${many(plan.length, 'file')}, ${Math.min(parts, plan.length)} side by side, the longest first. What each says goes to ${out}`);
  const whole = await runTests(plan, { parts, out, stop });
  const { results } = whole;
  // What each took, for the order of the next run. Read again first: another run may have written.
  const file = path.join(kept, 'seconds.json');
  writeJson(file, { ...readJson(file, {}), ...Object.fromEntries(results.filter((r) => r.clean).map((r) => [nameOf(r.file), Math.round(r.ms / 100) / 10])) });
  // What is still not clean here: of the files that did not run now, what was said of them before.
  const again = readJson(path.join(kept, 'again.json'), {});
  const now = new Set(results.map((r) => r.file));
  writeJson(path.join(kept, 'again.json'), { ...again, [ROOT]: [...(again[ROOT] ?? []).filter((f) => !now.has(f)), ...results.filter((r) => !r.clean).map((r) => r.file)] });
  writeJson(path.join(out, 'results.json'), results.map((r) => ({ file: nameOf(r.file), clean: r.clean, seconds: Math.round(r.ms) / 1000, processor: r.cpu, ...r.count, stopped: r.stopped, left: r.left })));
  console.log(told(whole));
  const clean = results.every((r) => r.clean);
  if (clean && !a.out) fs.rmSync(out, { recursive: true, force: true });
  return clean ? 0 : 1;
}
if (process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = await main(process.argv.slice(2));
