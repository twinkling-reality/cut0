// What the first minute after a start of cut0 costs with a film as large as a real one (test/cold-start-made.mjs), measured through the
// daemon as it runs: each line is a start of its own.
//
//   node scripts/bench-start.mjs --dir <folder> --make        makes the film there, which takes some minutes and about 1.5 GB
//   node scripts/bench-start.mjs --dir <folder> [--only find] starts cut0 with it, once for each line, and prints the table
//
// A stretch is a time in which cut0 answers nothing: a timer of 10 ms inside it says when it was not called. thread_ms is how much of it the
// thread itself worked, which is the same on a busy Mac.
import { fork } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const arg = (name) => { const i = process.argv.indexOf(`--${name}`); return i < 0 ? null : process.argv[i + 1]; }; const has = (name) => process.argv.includes(`--${name}`);
const dir = path.resolve(arg('dir') ?? 'bench-start'); const dataDir = path.join(dir, 'data'); const self = fileURLToPath(import.meta.url); const HOLES_MS = 50;
const { boardGet, mint, tool } = await import('../test/helpers.mjs');
const start = async (opts = {}) => { const { startDaemon } = await import('../src/daemon.mjs'); return startDaemon({ port: 0, dataDir, keyDir: `${dataDir}-keys`, quiet: true, readerMs: null, workFolders: false, claudeCode: false, fcpWatch: false, backup: false, heavy: { mac: { ram_gb: 16, cpus: 8 } }, ...opts }); };

if (has('make')) {
  fs.mkdirSync(dataDir, { recursive: true }); const { makeColdStart } = await import('../test/cold-start-made.mjs'); const d = await start(); await d.ingest.stop(); const t = performance.now();
  makeColdStart(d.store, { ...(arg('events') ? { events: Number(arg('events')) } : {}), ...(arg('clips') ? { clips: Number(arg('clips')) } : {}) });
  console.log(`${d.store.head().id} events in ${Math.round((performance.now() - t) / 1000)} s`); await d.stop();
}
if (has('make') || has('token')) { 
  const d = await start(); await d.ingest.stop();
  // No file is behind any clip: whatever a start would still measure is marked as done.
  const done = d.store.db.prepare("INSERT INTO jobs (project, ref, kind, status, after, progress, attempts, data, created, ended, resource, tier, waiting) VALUES (?, ?, ?, 'done', '[]', 1, 1, '{}', ?, ?, 'cpu', 2, 0)"); const now = new Date().toISOString();
  d.store.atomic(() => { for (const c of d.store.listAssets('film')) for (const kind of ['prints', 'twin', 'links', 'marks', 'shots', 'follow', 'music']) done.run('film', c.id, kind, now, now); });
  fs.writeFileSync(path.join(dir, 'token'), await mint(d, 'cutter', ['read', 'propose'])); await d.stop(); process.exit(0);
}

const token = () => fs.readFileSync(path.join(dir, 'token'), 'utf8'); const ok = (r) => { if (r.status >= 300) throw new Error(r.text.slice(0, 300)); return r; }; const wait = (ms) => new Promise((go) => { setTimeout(go, ms); });
const board = async (d, list) => { await Promise.all(list.map((p) => boardGet(d, `/api/board/${p}`).then(ok))); };
const DO = {
  nothing: { says: 'nobody asks anything, 45 s', run: () => wait(45000) },
  find: { says: 'first find', run: async (d) => ok(await tool(d, token(), 'find', { project: 'film', phrasings: ['somebody jumps into the water'] })) },
  page: { says: 'the page is opened', run: (d) => board(d, ['state?project=film', 'films', 'story?project=film', 'clip-questions?project=film', 'story/happenings?project=film']) },
  questions: { says: 'first questions', run: (d) => board(d, ['clip-questions?project=film']) },
  links: { says: 'first links', run: async (d) => ok(await tool(d, token(), 'read', { uri: 'cut0://links/film' })) },
  later: { says: 'first find, 15 s after the start', before: 15000, run: async (d) => ok(await tool(d, token(), 'find', { project: 'film', phrasings: ['somebody jumps into the water'] })) },
};
if (process.send) {
  const began = performance.now(); const holes = []; let last = performance.now(); let up = null; let busy = process.threadCpuUsage(); const own = () => { const x = process.threadCpuUsage(busy); busy = process.threadCpuUsage(); return Math.round((x.user + x.system) / 1000); }; setInterval(() => { const now = performance.now(); const cpu = own(); if (now - last - 10 > HOLES_MS) holes.push([Math.round(last - began), Math.round(now - last - 10), cpu]); last = now; }, 10);
  const what = DO[process.argv.at(-1)]; let prof = null;
  if (process.env.PROF) { const { Session } = await import('node:inspector/promises'); prof = new Session(); prof.connect(); await prof.post('Profiler.enable'); await prof.post('Profiler.start'); }
  const d = await start(); up = Math.round(performance.now() - began); if (what.before) await wait(what.before); const from = performance.now(); const cpu = process.threadCpuUsage(); await what.run(d); const used = process.threadCpuUsage(cpu); const took = Math.round(performance.now() - from); await wait(100);
  if (prof) fs.writeFileSync(process.env.PROF, JSON.stringify((await prof.post('Profiler.stop')).profile));
  process.send({ up, took, cpu: Math.round((used.user + used.system) / 1000), holes: holes.filter(([at]) => at >= 0), rss: Math.round(process.memoryUsage().rss / 1e6) }); await d.stop(); process.exit(0);
}
const rows = []; const only = arg('only')?.split(',') ?? Object.keys(DO);
for (const name of only) {
  const r = await new Promise((resolve, reject) => { const p = fork(self, ['--dir', dir, name], { execArgv: ['--no-warnings'] }); p.once('message', resolve); p.once('exit', (c) => (c ? reject(new Error(`${name} ended with ${c}`)) : null)); });
  // What holds the thread before cut0 is up is the start itself.
  const after = r.holes.filter(([at, ms]) => at + ms > r.up); const worst = [...after].sort((a, b) => b[1] - a[1]);
  rows.push({ measured: DO[name].says, up_ms: r.up, took_ms: r.took, thread_ms: r.cpu, longest_ms: worst[0]?.[1] ?? 0, longest_thread_ms: Math.max(0, ...after.map((x) => x[2])), over_150: after.filter(([, ms]) => ms > 150).length, stretches: worst.slice(0, 6).map(([at, ms]) => `${ms}@${((at - r.up) / 1000).toFixed(1)}s`).join(' '), rss_mb: r.rss });
}
console.table(rows); process.exit(0);
