// A made-up film on a running cut0 whose Final Cut project still plays an older cut than the version that is in the
// film now: each clip one colour, so that a picture or what plays says which clip it is of. Everything is made up.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { boardGet, ownerPost, startTestDaemon, tmpDir, tool, waitFor } from './helpers.mjs';
import { DAEMON, extractorActor } from '../src/store.mjs';
import { freePort } from './free-port.mjs';
import { saver, wide } from './edit-lists-made.mjs';

export const P = 'harbour';
export const COLOURS = { boat: '#c02020', gull: '#20a040', net: '#2040c0', lamp: '#d0c020', rope: '#a020a0' };
export const ok = (r, status = [200, 201]) => { assert.ok([].concat(status).includes(r.status), `${r.status} ${r.text?.slice(0, 600)}`); return r.json; };

// Final Cut plays an old cut of Opening and Market, all lamp; two whole films were saved since, of which the second is
// in the film now, with one shot of its Opening held far longer than those around it. Evening is in Final Cut alone,
// and nobody made it anew.
// `movies: false`: clips cut0 knows and whose files are not there.
export async function replaced(name, { movies = true } = {}) {
  const root = tmpDir(name);
  const d = await startTestDaemon(name, { workFolders: false, workFoldersSettleMs: 0, claudeCode: false, fcpWatch: false, dataDir: path.join(root, 'data'), keyDir: path.join(root, 'keys'), port: await freePort(), claudeProjects: path.join(root, 'chats') });
  try { return await filled(d, root, movies); } catch (e) { await d.stop(); throw e; }
}
async function filled(d, root, movies) {
  const CLIPS = {};
  const own = async (op, body) => ok(await ownerPost(d, op, { project: P, ...body }));
  d.store.createProject(DAEMON, { id: P, title: 'Harbour morning' });
  const card = path.join(root, 'card');
  fs.mkdirSync(card);
  const probe = extractorActor('probe', 'ffprobe', 'test');
  for (const [i, [name, colour]] of Object.entries(COLOURS).entries()) {
    if (!movies) d.store.recordAsset(probe, P, { id: (CLIPS[name] = `a00000000000088${i}0`), path: path.join(card, `${name}.mov`), type: 'video', probe: { duration: 12, width: 320, height: 180, fps: 24, rate: '24', audio: 'aac' } });
    else execFileSync('ffmpeg', ['-nostdin', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', `color=c=${colour.replace('#', '0x')}:s=320x180:r=24:d=12`, '-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo', '-shortest', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', path.join(card, `${name}.mov`)]);
  }
  if (movies) {
    ok(await tool(d, d.leadToken, 'ingest', { project: P, folder: card }));
    await waitFor(() => { const jobs = d.store.listJobs({ project: P, limit: 200 }); return jobs.length > 1 && jobs.every((x) => ['done', 'failed', 'skipped'].includes(x.status)); }, { timeoutMs: 120000 });
    for (const x of d.store.db.prepare('SELECT path, asset FROM asset_paths WHERE project = ?').all(P)) CLIPS[path.parse(x.path).name] = x.asset;
  }
  const fcp = extractorActor('fcp-library', 'test', '1');
  const current = {};
  for (const [i, [part, clip, a, b]] of [['Opening', 'lamp', 1, 9], ['Market', 'lamp', 2, 6], ['Evening', 'rope', 1, 4]].entries()) {
    const id = (current[part] = `a${String(i + 1).padStart(16, 'f')}`);
    d.store.recordAsset(fcp, P, { id, path: `fcp://library/made/project/${part}`, type: 'sequence', probe: { duration: b - a, rate: '24' } });
    const run = d.store.startRun(fcp, P, { asset: id, params: { library: `made ${part}` } });
    const ref = `cut0://range/${CLIPS[clip]}/${a}-${b}`;
    d.store.observe(run, [
      { name: 'fcp.sequence', about: { asset: id, in: null, out: null }, value: { project: part, frame_duration: '1/24', fps: 24, duration: b - a, saved: '2026-01-05T10:00:00Z' } },
      { name: 'fcp.placement', about: { asset: id, in: '0', out: String(b - a) }, value: { item: 'i0', kind: 'clip', lane: 0, connected_to: null, files: [ref], sources: [ref] } },
    ]);
  }
  ok(await tool(d, d.leadToken, 'film_parts', { project: P, parts: Object.keys(current).map((name) => ({ name, current: current[name] })) }));
  const work = path.join(root, 'project');
  fs.mkdirSync(work);
  await own('work_folder', { folder: work, on: true });
  const save = saver(work);
  for (const [film, ago, cuts] of [['v1', 400, { OPENING: [['gull', 2, 9]], MARKET: [['gull', 3, 8]] }], ['v2', 300, { OPENING: [['net', 0, 1], ['net', 2, 3], ['net', 4, 10], ['net', 1, 2], ['net', 3, 4]], MARKET: [['boat', 1, 9]] }]]) {
    for (const [part, cut] of Object.entries(cuts)) save(`film-${film}/${part}.tsv`, wide(cut.map(([clip, a, b]) => [`${clip}.mov`, a, b, 'made up'])), ago);
    d.workFolders.tick(true); await d.workFolders.idle(); d.workFolders.tick(true);
  }
  const story = async () => ok(await boardGet(d, `/api/board/story?project=${P}`));
  const S = Object.fromEntries(d.store.sceneRows(P).map((x) => [x.name, x.id]));
  // The version a whole film has of a part, as the story gives it.
  const option = (read, part, film) => read.film.children.find((c) => c.name === part).choices[0].options.find((o) => o.label.includes(film));
  ok(await ownerPost(d, 'connect', { project: P }), 201);
  return { d, own, S, CLIPS, story, option };
}
