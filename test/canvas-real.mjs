// A synthetic film on a real test daemon, for the canvas to read as the daemon answers it: media made
// by ffmpeg from lavfi sources, a Final Cut library read written as the connector writes one, the
// owner's first cut and scene changes sent as the board sends them, and lanes that propose versions,
// a scene change and a thread. No real footage and no real library.
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { tmpDir, makeMedia, startTestDaemon, ownerPost, tool, request, bearer } from './helpers.mjs';
import { inspect } from '../src/media.mjs';
import { probeOf } from '../src/ingest.mjs';
import { extractorActor, DAEMON } from '../src/store.mjs';
import { recordsOf, sequenceAssetId, EXTRACTOR, TOOL } from '../src/fcp/connector.mjs';

export const PROJECT = 'film';
const ok = (res, what) => { if (res.status >= 300) throw new Error(`${what}: ${res.status} ${res.text}`); return res.json; };
const range = (asset, a, b) => ({ asset, in: a, out: b });

// Three sections, each a project of one clip: the opening and the ending from the 30 fps clip, the
// middle from the 25 fps one.
function libraryRead(d, ids) {
  const env = extractorActor(EXTRACTOR, TOOL, `${TOOL} test`);
  const clip = (id, uid, length, from) => ({ kind: 'clip', id, lane: 0, startR: '0s', durationR: `${length}s`, sourceStartR: `${from}s`, assetUIDs: [uid], tc: '00:00:00:00' });
  const project = (id, length, item) => ({ id, durationR: `${length}s`, duration: length, frameDuration: '1/30s', fps: 30, frameSize: [320, 180], timeline: [item] });
  const doc = {
    library: { libraryID: 'CANVAS-LIBRARY' },
    assets: [
      { uid: 'U-30', startR: '0s', durationR: '4s', uttype: 'public.mpeg-4', fps: 30, video: true, audio: true },
      { uid: 'U-25', startR: '0s', durationR: '3s', uttype: 'com.apple.quicktime-movie', fps: 25, video: true, audio: true },
    ],
    projects: [
      project('P-OPEN', 4, clip('A', 'U-30', 4, 0)),
      project('P-MID', 3, clip('B', 'U-25', 3, 0)),
      project('P-END', 2, clip('C', 'U-30', 2, 1)),
    ],
  };
  const files = { 'U-30': { content_id: ids['clip30.mp4'], size: 1 }, 'U-25': { content_id: ids['clip25.mov'], size: 1 } };
  const { assets, items } = recordsOf(doc, { files });
  const run = d.store.startRun(env, PROJECT, { params: { library: doc.library.libraryID, digest: 'canvas', names: false } });
  for (const a of assets) d.store.recordAsset(env, PROJECT, { id: a.id, path: a.path, reference: true, type: a.type, probe: a.probe });
  d.store.observe(run, items);
}

// The daemon, its film and who did what: { d, ids, scenes, lanes, proposal, thread }.
export async function realFilm(name = 'canvas-real', opts = {}) {
  const dir = tmpDir(name);
  const footage = path.join(dir, 'footage');
  const media = await makeMedia(footage, ['clip30.mp4', 'clip25.mov']);
  const d = await startTestDaemon(name, { dataDir: path.join(dir, 'data'), loadLimit: 1000, fcpWatch: false, ...opts });
  d.store.createProject(DAEMON, { id: PROJECT });
  d.store.addFolder(DAEMON, PROJECT, { path: footage });
  const env = extractorActor('probe', 'ffprobe', 'test');
  const ids = {};
  for (const [file, at] of Object.entries(media)) {
    const info = await inspect(at);
    ids[file] = info.hash;
    d.store.recordAsset(env, PROJECT, { id: info.hash, path: at, type: info.type, probe: probeOf(info) });
    d.store.assetMedia(env, info.hash, { status: 'ready', serve: at, proxy: false });
  }
  libraryRead(d, ids);
  // The owner's first cut: the three projects as sections, then the opening divided in three.
  ok(await ownerPost(d, 'film', { project: PROJECT, sequences: ['P-OPEN', 'P-MID', 'P-END'].map(sequenceAssetId), names: ['Opening', 'Middle', 'Ending'] }), 'film');
  const read = async () => ok(await request(`http://127.0.0.1:${d.port}/api/board/story?project=${PROJECT}`, { headers: (await import('./helpers.mjs')).board(d) }), 'story');
  let s = await read();
  const [opening, middle, ending] = s.film.children;
  ok(await ownerPost(d, 'scene', { project: PROJECT, action: 'divide', scene: opening.id, at_s: [1.5, 3], names: ['The oven', 'The square', 'Three bakers'] }), 'divide');
  s = await read();
  const [oven, square, bakers] = s.film.children[0].children;
  // Lanes: one given the middle, one given a thread; versions of the middle and of the oven.
  const lanes = {};
  for (const [lane, body] of [['lane-pace', { project: PROJECT, scene: middle.id, role: 'pacing', title: 'Pacing' }], ['lane-music', { project: PROJECT, role: 'music', title: 'Music' }]]) {
    lanes[lane] = ok(await request(`${d.api}/api/tokens`, { method: 'POST', body: { lane, ...body }, headers: bearer(d.leadToken) }), `mint ${lane}`).token;
  }
  const propose = async (lane, lists) => ok(await tool(d, lanes[lane], 'propose', { project: PROJECT, ...lists }), `propose ${lane}`).records;
  const [c30, c25] = [ids['clip30.mp4'], ids['clip25.mov']];
  await propose('lane-pace', { branches: [{ scene: middle.id, label: 'tighter', rationale: 'drops the pause', ranges: [range(c25, 0, 2)] }] });
  await propose('lane-pace', { branches: [{ scene: middle.id, label: 'slower', rationale: 'gives the walk its time', ranges: [range(c25, 0, 3)] }] });
  await propose('lane-music', { branches: [{ scene: oven.id, label: 'on the beat', rationale: 'cuts on the downbeat', ranges: [range(c30, 0, 1.5)] }] });
  const proposal = (await propose('lane-music', { scenes: [{ action: 'split', scene: ending.id, at_s: 1, names: ['The last loaf', 'Credits'], reason: 'the credits start at 1 s' }] })).scenes?.[0];
  // A thread across the film, made by the owner, and a note on the middle.
  ok(await ownerPost(d, 'thread', { project: PROJECT, action: 'add', name: 'The music', purpose: 'one song through the film', spans: [{ scene: oven.id, line: 'starts on the oven' }, { scene: ending.id, line: 'fades out' }] }), 'thread');
  ok(await ownerPost(d, 'precedent', { project: PROJECT, kind: 'note', text: 'Keep the slow walk in.', scene: middle.id }), 'note');
  return { d, ids, dir, lanes, scenes: { opening: opening.id, middle: middle.id, ending: ending.id, oven: oven.id, square: square.id, bakers: bakers.id }, proposal, read, stop: () => d.stop() };
}

// A film of `count` scenes (500 by default) on a real test daemon: three Final Cut projects of one
// 40 s synthetic clip (a frame counter and a tone), chosen as the film's sections, each divided
// into scenes of 0.24 s. Returns { d, read, stop }.
export async function bigFilm(name = 'canvas-big', count = 500) {
  const dir = tmpDir(name);
  const footage = path.join(dir, 'footage');
  fs.mkdirSync(footage, { recursive: true });
  const file = path.join(footage, 'long.mp4');
  await promisify(execFile)('nice', ['-n', '10', 'ffmpeg', '-nostdin', '-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=s=320x180:r=25:d=40',
    '-f', 'lavfi', '-i', 'sine=frequency=330:sample_rate=48000:duration=40', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-g', '12', '-c:a', 'aac', '-shortest', '-movflags', '+faststart', file]);
  const d = await startTestDaemon(name, { dataDir: path.join(dir, 'data'), loadLimit: 1000, fcpWatch: false, ...opts });
  d.store.createProject(DAEMON, { id: PROJECT });
  d.store.addFolder(DAEMON, PROJECT, { path: footage });
  const info = await inspect(file);
  const env = extractorActor('probe', 'ffprobe', 'test');
  d.store.recordAsset(env, PROJECT, { id: info.hash, path: file, type: info.type, probe: probeOf(info) });
  d.store.assetMedia(env, info.hash, { status: 'ready', serve: file, proxy: false });
  const fcp = extractorActor(EXTRACTOR, TOOL, `${TOOL} test`);
  const clip = { kind: 'clip', id: 'A', lane: 0, startR: '0s', durationR: '40s', sourceStartR: '0s', assetUIDs: ['U-LONG'], tc: '00:00:00:00' };
  const doc = {
    library: { libraryID: 'CANVAS-BIG' },
    assets: [{ uid: 'U-LONG', startR: '0s', durationR: '40s', uttype: 'public.mpeg-4', fps: 25, video: true, audio: true }],
    projects: ['P-1', 'P-2', 'P-3'].map((id) => ({ id, durationR: '40s', duration: 40, frameDuration: '1/25s', fps: 25, frameSize: [320, 180], timeline: [clip] })),
  };
  const { assets, items } = recordsOf(doc, { files: { 'U-LONG': { content_id: info.hash, size: 1 } } });
  const run = d.store.startRun(fcp, PROJECT, { params: { library: doc.library.libraryID, digest: 'big', names: false } });
  for (const a of assets) d.store.recordAsset(fcp, PROJECT, { id: a.id, path: a.path, reference: true, type: a.type, probe: a.probe });
  d.store.observe(run, items);
  ok(await ownerPost(d, 'film', { project: PROJECT, sequences: ['P-1', 'P-2', 'P-3'].map(sequenceAssetId), names: ['One', 'Two', 'Three'] }), 'film');
  const read = async () => ok(await request(`http://127.0.0.1:${d.port}/api/board/story?project=${PROJECT}`, { headers: (await import('./helpers.mjs')).board(d) }), 'story');
  const sections = (await read()).film.children;
  let left = count;
  for (const [i, section] of sections.entries()) {
    const n = Math.min(Math.ceil(left / (sections.length - i)), 167);
    left -= n;
    ok(await ownerPost(d, 'scene', { project: PROJECT, action: 'divide', scene: section.id, at_s: Array.from({ length: n - 1 }, (_, k) => Number(((k + 1) * 0.24).toFixed(2))) }), `divide ${section.id}`);
  }
  return { d, read, stop: () => d.stop() };
}

// The story read as JSON, written beside the test's data for a person to look at.
export function dump(dir, name, body) { fs.writeFileSync(path.join(dir, name), JSON.stringify(body, null, 2)); }
