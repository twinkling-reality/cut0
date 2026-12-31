#!/usr/bin/env node
// Whether cut0 finds what turns in a clip, held against drawn clips of which it is known (clips.mjs): five with a turn and seven
// in which all goes on as it began. They are taken into a cut0 of their own as any footage is, measured, listened to, and looked
// at by the model on this Mac. Told: how many turns were found within half a second, how many were told where there is none, and
// how long it takes. Drawn clips are plainer than life: what is wrong here is wrong, what is right here is not yet right in filmed ones.
//
//   node scripts/moments-eval/run.mjs --models <cut0's data folder>/models [--clips <folder>] [--only gull,walk] [--others | --said | --all]
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startTestDaemon, waitFor } from '../../test/helpers.mjs';
import { DAEMON } from '../../src/store.mjs';
import { OWNER_READER } from '../../src/footage/common.mjs';
import { momentsIn, toLook } from '../../src/moments-read.mjs';
import { movingByClip } from '../../src/seen-moving.mjs';
import { CLIPS, OTHERS, SAID_ONES } from './clips.mjs';
import { draw } from './draw.mjs';

const args = process.argv.slice(2); const opt = (k, d = null) => { const i = args.indexOf(`--${k}`); return i < 0 ? d : args[i + 1]; };
const models = opt('models'); if (!models || !fs.existsSync(path.join(models, 'qwen3-vl-8b'))) { console.error('say --models <folder with qwen3-vl-8b in it>'); process.exit(1); }
const only = opt('only')?.split(','); const clips = (args.includes('--all') ? [...CLIPS, ...OTHERS, ...SAID_ONES] : args.includes('--others') ? OTHERS : args.includes('--said') ? SAID_ONES : CLIPS).filter((c) => !only || only.includes(c.id)); const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'cut0-moments-eval-'))); const NEAR = 0.5;
const took = (t) => `${((Date.now() - t) / 1000).toFixed(0)} s`;
let d = null;
try {
  const files = await draw(opt('clips') ?? path.join(dir, 'drawn'), clips); const film = path.join(dir, 'film'); fs.mkdirSync(film); for (const [id, f] of files) fs.copyFileSync(f, path.join(film, `${id}.mp4`));
  const data = path.join(dir, 'data'); fs.mkdirSync(path.join(data, 'models'), { recursive: true, mode: 0o700 }); fs.symlinkSync(path.join(models, 'qwen3-vl-8b'), path.join(data, 'models', 'qwen3-vl-8b'));
  d = await startTestDaemon('moments-eval', { dataDir: data }); const { store, ingest } = d; let t = Date.now();
  store.createProject(DAEMON, { id: 'film', title: 'Drawn' }); ingest.folder('film', film);
  const busy = () => store.listJobs({ project: 'film' }).filter((j) => ['queued', 'running'].includes(j.status));
  const broken = () => { const j = store.listJobs({ project: 'film' }).find((x) => x.kind === 'scan' && x.status === 'failed'); if (j) throw new Error(j.error); };
  await waitFor(() => { broken(); return store.listAssets('film').length === clips.length && !busy().length; }, { timeoutMs: 900000, everyMs: 500 }); console.log(`taken in and measured: ${took(t)}`);
  const bad = store.listJobs({ project: 'film' }).filter((j) => j.status === 'failed'); if (bad.length) console.log('failed:', [...new Set(bad.map((j) => `${j.kind}: ${j.error}`))].join('; ').slice(0, 500));
  const idOf = new Map(store.listAssets('film').map((a) => [path.basename(store.assetPaths(a.id, 'film')[0].path, '.mp4'), a.id]));
  let places = 0; let looked = 0; for (const c of clips) for (const p of toLook(store, 'film', idOf.get(c.id))?.places ?? []) { places += 1; looked += p.to_s - p.from_s; }
  t = Date.now(); ingest.reanalyseLayer('film', 'moments'); await waitFor(() => !busy().length, { timeoutMs: 1800000, everyMs: 300 }); const ms = Date.now() - t; const footage = clips.reduce((n, c) => n + c.dur, 0);
  const job = store.listJobs({ project: 'film' }).find((j) => j.kind === 'moments'); if (job.status !== 'done') console.log(job.status, job.error ?? job.note);
  let [found, turns, wrong, kinds, whats] = [0, 0, 0, 0, 0]; const states = movingByClip(store, 'film');
  for (const c of clips) {
    const got = momentsIn(store, 'film', OWNER_READER, { asset: idOf.get(c.id) }); const hit = c.turn && got.find((m) => m.turn.at_s >= c.turn[0] - NEAR && m.turn.at_s <= c.turn[1] + NEAR);
    if (c.turn) turns += 1; if (hit) { found += 1; if (c.kinds.includes(hit.kind)) kinds += 1; if (c.has.some((w) => [hit.before.what, hit.turn.what, hit.after.what].join(' ').toLowerCase().includes(w))) whats += 1; } wrong += got.length - (hit ? 1 : 0);
    console.log(`${c.id.padEnd(6)} ${(c.turn ? `turns ${c.turn[0]} to ${c.turn[1]} s` : 'no turn').padEnd(20)} ${(states.get(idOf.get(c.id))?.state ?? 'not looked at').padEnd(17)} ${got.map((m) => `${m.turn.at_s} s (${m.turn.at_by}, ${m.kind}${m.cause ? `, because of what is heard at ${m.cause.from_s} s` : ''}) ${m.before.what} > ${m.turn.what} > ${m.after.what}`).join(' || ') || '-'}`);
  }
  console.log(`\nturns found within ${NEAR} s: ${found} of ${turns}; told where nothing turns: ${wrong}; what turned named rightly: ${whats} of ${found}; kind fits: ${kinds} of ${found}`);
  console.log(`${footage} s of footage, ${looked.toFixed(0)} s of it looked at in ${places} stretches: ${(ms / 1000).toFixed(0)} s, which is ${((ms / 1000 / footage) * 60).toFixed(0)} minutes for an hour of footage like this`);
  // Asked again, nothing is looked at twice.
  t = Date.now(); ingest.reanalyseLayer('film', 'moments'); await waitFor(() => !busy().length, { timeoutMs: 60000, everyMs: 100 }); console.log(`asked again: ${store.listJobs({ project: 'film' }).filter((j) => j.kind === 'moments').sort((a, b) => b.id - a.id)[0].note}, ${took(t)}`);
} finally { await d?.close?.(); fs.rmSync(dir, { recursive: true, force: true }); }
process.exit(0);
