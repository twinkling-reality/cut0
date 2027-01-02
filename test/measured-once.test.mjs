// A file that is in two films of this Mac is measured once, and each film has its own records of what was found in it: as
// private as they were, none of a clip with something held back in it, and with nothing in them that tells of the other
// film. What was measured by another version of a step, or with other settings, is measured again.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { makeMedia, mint, startTestDaemon, tmpDir, tool } from './helpers.mjs';
import { printsFile } from '../src/frame-lookup.mjs';
import { createIngest } from '../src/ingest.mjs';
import { ASKED } from '../src/ingest/asked.mjs';
import { DAEMON, extractorActor, openStore } from '../src/store.mjs';
import { SIGLIP2_DIM, SIGLIP2_MODEL, upsertVisualEmbeddings } from '../src/visual-search.mjs';

const KINDS = ['loudness', 'motion', 'sound', 'speech', 'vision', 'faces', 'prints', 'shots', 'marks', 'follow'];
const NAMES = ['loudness.summary', 'loudness.momentary', 'motion.ydif', 'motion.held', 'motion.summary', 'sound.windows', 'sound.speech', 'speech.text', 'speech.turn', 'vision.frames', 'vision.labels', 'vision.people',
  'vision.faces', 'frame.prints', 'clip.shots', 'clip.marks', 'clip.words', 'clip.follow'];

// Every step made up, each saying which one was asked, with answers that differ from one asking to the next: what is the same in
// two films was not measured twice.
function measures() {
  const asked = []; const os = { is: 'made' }; let n = 0;
  const step = (kind, answer) => async (...args) => { asked.push(kind); n += 1; await new Promise((r) => { setTimeout(r, 15); }); return answer(n / 1000, ...args); };
  const frames = (more) => [0, 1, 2, 3].map((t) => ({ t, ...more }));
  return {
    asked, os, of: (kind) => asked.filter((k) => k === kind).length,
    info: async () => ({ extract: 'made', os: os.is, ffmpeg: 'made', speech_available: true }), wav: async (file) => file, dropWav: async () => {}, closeWorkers() {},
    loudness: step('loudness', (x) => ({ integrated: -23 + x, lra: 1, true_peak: -1, integrated_blocks: -23, momentary: { t0: 0.4, step: 0.05, values: [-23 + x] } })),
    motion: step('motion', (x) => ({ times: [0, 1, 2], ydif: [0, 1 + x, 2], held: [] })),
    sound: step('sound', (x) => ({ classifier: 'made', windows: Array.from({ length: 7 }, (_, i) => ({ t: i / 2, d: 1, speech: i < 4 ? 0.9 + x : 0, top: [['speech', 0.9]] })) })),
    speech: step('speech', (x, pieces) => ({ locale: 'en-US', turns: [{ t: 0.5, t_end: 1.5, speaker: 1, words_count: 2 }], files: pieces.map((p) => ({ segments: [{ t: p.offset + 0.5, t_end: p.offset + 1.5, text: `a made-up line ${x}`, words: [[p.offset + 0.5, p.offset + 1, 'a']] }] })) })),
    vision: step('vision', (x) => ({ ms_per_frame: 1, frames: frames({ labels: [['water', 0.9]], people: 1, faces: 0, aesthetics: x, utility: false }) })),
    faces: step('faces', (x) => ({ dims: 2, frames: frames({ faces: [{ print: [x, 1], box: [0.1, 0.1, 0.2, 0.2] }] }) })),
    prints: step('prints', (x, file, { out }) => { fs.writeFileSync(out, `made up ${x}`); return { entries: 4, frames: 4, dims: 2, revision: 1, ms_per_entry: 1 }; }),
    shots: step('shots', (x) => ({ changes: [{ t: 1 + x, how: 'cut' }] })),
    marks: step('marks', (x) => ({ pictures: [], text: [], words: [{ in_s: 0, out_s: 1, text: `a made-up sign ${x}` }] })),
    follow: step('follow', (x) => ({ step: 0.1, looked: 40, wall_s: 1, moves: [[0, x]], who: [] })),
    mouths: async () => ({ frames: [], fps: 15 }),
  };
}

async function films(t, name) {
  const dir = tmpDir(name); const media = path.join(dir, 'footage');
  const { 'clip30.mp4': file } = await makeMedia(media, ['clip30.mp4']);
  const store = openStore(path.join(dir, 'cut0.db')); const m = measures(); const log = [];
  for (const p of ['winter', 'other']) store.createProject(DAEMON, { id: p, title: p });
  const owner = (project, op, input) => { const b = store.ownerBegin([{ op, project, ...input }], null); return store.ownerFinish({ challenge: b.challenge, events: b.events }); };
  const faces = (project) => owner(project, 'setting', { name: 'vision.faces', value: true });
  const ingest = createIngest({ store, extractor: m, dataDir: dir, pollMs: 10, loadLimit: Infinity, pressure: async () => 1, log: (l) => log.push(l) });
  t.after(async () => { await ingest.stop(); store.close(); });
  const take = async (project) => { ingest.folder(project, media); await ingest.idle(); return store.listAssets(project)[0].id; };
  const job = (project, kind, id) => store.jobFor(kind, id, project);
  const of = (project, id, n) => store.listObservations({ project, asset: id, name: n, full: true });
  const again = async (project, kind, id) => { m.asked.length = 0; ingest.remake(kind, project, id); await ingest.idle(); assert.equal(job(project, kind, id).status, 'done', job(project, kind, id).error); return [...m.asked]; };
  return { dir, file, media, store, m, log, ingest, owner, faces, take, job, of, again };
}
// What a film knows of a clip, without the ids, which are its own.
const said = (f, project, id) => Object.fromEntries(NAMES.map((n) => [n, f.of(project, id, n).map((o) => [o.about, o.class, o.value, o.text ?? null])]));

test('each step is measured once for a file that is in two films, and the second film has the same answers as records of its own', async (t) => {
  const f = await films(t, 'once'); f.faces('winter'); f.faces('other');
  f.ingest.start();
  const id = await f.take('winter');
  assert.deepEqual([...f.m.asked].sort(), [...KINDS].sort(), f.log.join('\n'));
  for (const kind of KINDS) assert.equal(f.job('winter', kind, id).status, 'done', f.job('winter', kind, id).error);
  assert.equal(await f.take('other'), id);
  assert.deepEqual([...f.m.asked].sort(), [...KINDS].sort(), 'nothing is measured a second time');
  const [first, second] = [said(f, 'winter', id), said(f, 'other', id)];
  for (const n of NAMES) assert.ok(first[n].length, `${n} was found`);
  assert.deepEqual(second, first);
  assert.deepEqual([f.of('other', id, 'speech.text')[0].class, f.of('other', id, 'clip.words')[0].class], ['P', 'P'], 'as private as they were');
  // Nothing in it tells of the other film.
  const mine = new Set(f.store.db.prepare('SELECT id FROM observations WHERE project = ?').all('other').map((r) => r.id));
  const theirs = f.store.db.prepare("SELECT id FROM runs WHERE project = 'winter' UNION SELECT id FROM observations WHERE project = 'winter'").all().map((r) => r.id);
  for (const r of f.store.db.prepare("SELECT id, params FROM runs WHERE project = 'other'").all()) assert.ok(!r.params.includes('winter') && !theirs.some((x) => r.params.includes(`"${x}"`)), r.params);
  for (const o of f.store.listObservations({ project: 'other', asset: id, full: true })) assert.ok((o.derived_from ?? []).every((x) => mine.has(x)), `${o.name} rests on records of its own film`);
  for (const kind of KINDS) assert.match(f.job('other', kind, id).note, /^this file was (measured|listened to) before/, kind);
  // Its moments come out the same, though nobody carried them.
  assert.deepEqual(f.of('other', id, 'segment.moment').map((o) => o.value), f.of('winter', id, 'segment.moment').map((o) => o.value));
  // Asked for again in one film it is measured, and then the other takes that.
  assert.deepEqual(await f.again('other', 'motion', id), ['motion']);
  assert.deepEqual(await f.again('winter', 'motion', id), []);
  assert.deepEqual(said(f, 'winter', id)['motion.ydif'], said(f, 'other', id)['motion.ydif']);
});

test('a file queued in both films is measured once, never in both at the same time, also where both waited before cut0 started', async (t) => {
  const f = await films(t, 'once-both'); const { store } = f;
  f.ingest.start(); const id = await f.take('winter'); await f.ingest.stop();
  const put = store.db.prepare("DELETE FROM jobs WHERE kind <> 'scan'"); put.run();
  store.recordAsset(extractorActor('probe', 'ffprobe', 'test'), 'other', { id, path: f.file, type: 'video', probe: store.getAsset(id) });
  // An older version of every step measured it, so that both films wait for the new one.
  f.m.os.is = 'newer'; f.m.asked.length = 0;
  for (const p of ['winter', 'other']) for (const kind of ['motion', 'vision', 'sound', 'follow', 'loudness']) store.enqueueJob({ project: p, ref: id, kind });
  let most = 0; const look = setInterval(() => { const r = store.listJobs({ status: 'running' }); most = Math.max(most, ...r.map((j) => r.filter((x) => x.kind === j.kind).length)); }, 1);
  f.ingest.start(); await f.ingest.idle(); clearInterval(look);
  assert.deepEqual(['vision', 'sound', 'follow'].map(f.m.of), [1, 1, 1], 'once each');
  assert.ok(most <= 1, `${most} at once`);
  for (const n of ['vision.frames', 'sound.windows', 'clip.follow']) assert.deepEqual(said(f, 'other', id)[n], said(f, 'winter', id)[n], n);
  // These go by the version of ffmpeg, which is the same: the first film is asked again, and the other has the answer it had.
  assert.deepEqual([f.m.of('motion'), f.m.of('loudness')], [1, 1]);
});

test('at a start what was measured for one film is written for the other at once, before anything is measured', async (t) => {
  const f = await films(t, 'once-start'); const { store } = f;
  f.ingest.start(); const id = await f.take('winter'); await f.ingest.stop(); f.m.asked.length = 0;
  store.recordAsset(extractorActor('probe', 'ffprobe', 'test'), 'other', { id, path: f.file, type: 'video', probe: store.getAsset(id) });
  const wait = ['loudness', 'motion', 'sound', 'vision', 'prints', 'shots', 'follow'].map((kind) => store.enqueueJob({ project: 'other', ref: id, kind }).id);
  wait.push(store.enqueueJob({ project: 'other', ref: id, kind: 'speech', after: [store.jobFor('sound', id, 'other').id] }).id, store.enqueueJob({ project: 'other', ref: id, kind: 'marks', after: [store.jobFor('shots', id, 'other').id] }).id);
  // The memory is short for all but a step that takes none: nothing could be measured now.
  const heavy = { limits: () => ({ jobs_at_once: 4 }), short: async ({ small = false } = {}) => (small ? null : 'memory'), ask: async ({ small, spare, signal }) => (small ? { run: (fn) => fn(), release() {} } : spare ? null : new Promise((_, no) => { signal.addEventListener('abort', () => no(Object.assign(new Error('stopped'), { name: 'AbortError' }))); })), running: () => [], places: null };
  const again = createIngest({ store, extractor: f.m, dataDir: f.dir, pollMs: 10, loadLimit: Infinity, pressure: async () => 1, heavy });
  t.after(() => again.stop());
  again.start();
  const until = Date.now() + 20000; while (wait.some((x) => store.getJob(x).status !== 'done') && Date.now() < until) await new Promise((r) => { setTimeout(r, 20); });
  assert.deepEqual(wait.map((x) => store.getJob(x)).filter((j) => j.status !== 'done').map((j) => [j.kind, j.status]), []);
  assert.deepEqual(f.m.asked, []);
  await again.stop();
});

test('nothing of a clip with a stretch held back crosses, nor what was measured while it was, nor a record for the owner alone', async (t) => {
  const f = await films(t, 'once-held'); const { store } = f;
  f.ingest.start(); const id = await f.take('winter');
  store.recordAsset(extractorActor('probe', 'ffprobe', 'test'), 'other', { id, path: f.file, type: 'video', probe: store.getAsset(id) });
  // A record that never leaves this Mac stands in the newest look of the first film.
  const last = f.of('winter', id, 'vision.frames')[0]; const run = store.getRun(last.run);
  const secret = store.startRun(extractorActor('vision', run.tool, run.version), 'winter', { asset: id, params: run.params });
  store.observe(secret, [{ name: 'vision.frames', value: last.value }, { name: 'vision.labels', value: { labels: [['for the owner alone', 1]] }, class: 'N' }]);
  assert.deepEqual(await f.again('other', 'vision', id), ['vision'], 'it is looked at for itself');
  assert.ok(!JSON.stringify(store.listObservations({ project: 'other', asset: id, full: true })).includes('for the owner alone'));
  // Held in one film it is held in both, and measured without that stretch.
  f.owner('winter', 'hold', { asset: id, hold: [[1.5, 2.5]] });
  assert.deepEqual(await f.again('winter', 'follow', id), ['follow']);
  assert.deepEqual(await f.again('other', 'follow', id), ['follow'], 'with a part held each film measures it');
  assert.deepEqual(await f.again('winter', 'motion', id), ['motion']);
  // Let go again, what was measured with the gap is no answer, and what is measured now is.
  await f.ingest.stop(); f.owner('winter', 'release', { asset: id });
  f.ingest.start(); f.m.asked.length = 0;
  for (const kind of ['motion', 'follow']) store.enqueueJob({ project: 'other', ref: id, kind });
  f.ingest.kick(); await f.ingest.idle();
  assert.deepEqual([f.m.of('follow'), f.m.of('motion')], [1, 1], 'measured from end to end');
  assert.deepEqual(said(f, 'winter', id)['motion.ydif'], said(f, 'other', id)['motion.ydif'], 'and that is what both films have, without being asked for');
});

test('faces are taken over only where the owner has them looked for in that film', async (t) => {
  const f = await films(t, 'once-faces'); f.faces('winter');
  f.ingest.start(); const id = await f.take('winter'); await f.take('other');
  assert.deepEqual([f.m.of('faces'), f.of('winter', id, 'vision.faces').length, f.of('other', id, 'vision.faces').length], [1, 1, 0]);
  f.store.enqueueJob({ project: 'other', ref: id, kind: 'faces' }); f.ingest.kick(); await f.ingest.idle();
  assert.deepEqual([f.job('other', 'faces', id).status, f.of('other', id, 'vision.faces').length], ['skipped', 0], 'nor when it is asked for');
  f.faces('other'); assert.deepEqual(await f.again('other', 'faces', id), []); assert.equal(f.of('other', id, 'vision.faces').length, 1);
});

test('which face says a turn is taken over where both films found the same faces and the same turns, on records of its own film', async (t) => {
  const f = await films(t, 'once-mouths'); f.faces('winter'); f.faces('other'); const { store } = f;
  f.ingest.start(); const id = await f.take('winter'); await f.take('other');
  const [turn] = f.of('winter', id, 'speech.turn'); const from = [f.of('winter', id, 'vision.faces')[0].id, turn.id];
  const run = store.startRun(extractorActor('speech-face', ASKED['speech-face']().tool, store.getRun(f.of('winter', id, 'clip.follow')[0].run).version), 'winter', { asset: id, params: ASKED['speech-face']().params });
  store.observe(run, [{ name: 'speech.face', about: { asset: id, in: '0.5', out: '1.5' }, value: { t: 1, box: [0.1, 0.1, 0.2, 0.2] }, class: 'P', derived: from }]);
  await f.again('other', 'speech', id);
  const [face] = f.of('other', id, 'speech.face');
  assert.deepEqual([face?.value, face?.class], [f.of('winter', id, 'speech.face')[0].value, 'P']);
  assert.deepEqual([...face.derived_from].sort(), [f.of('other', id, 'vision.faces')[0].id, f.of('other', id, 'speech.turn')[0].id].sort());
});

test('what an older version of a step found, or one with other settings, is measured again', async (t) => {
  const f = await films(t, 'once-changed'); const { store } = f;
  f.ingest.start(); const id = await f.take('winter');
  store.recordAsset(extractorActor('probe', 'ffprobe', 'test'), 'other', { id, path: f.file, type: 'video', probe: store.getAsset(id) });
  // The same version, but it looked half as often.
  const frames = f.of('winter', id, 'vision.frames')[0]; const run = store.getRun(frames.run);
  store.observe(store.startRun(extractorActor('vision', run.tool, run.version), 'winter', { asset: id, params: { ...run.params, every_s: 2 } }), [{ name: 'vision.frames', value: frames.value }]);
  assert.deepEqual(await f.again('other', 'vision', id), ['vision']);
  // What is said goes by what was heard: a film that heard something else has it written down for itself.
  assert.deepEqual(await f.again('other', 'sound', id), []);
  store.observe(store.startRun(extractorActor('sound', 'SoundAnalysis', 'test'), 'other', { asset: id, params: {} }), [{ name: 'sound.speech', value: { spans: [[0, 1]], seconds: 1, gate: 0.5 } }]);
  assert.deepEqual(await f.again('other', 'speech', id), ['speech']);
  // Prints that are not on the disk any more are made again.
  fs.rmSync(printsFile(f.dir, id));
  assert.deepEqual(await f.again('other', 'prints', id), ['prints']);
  // Another version of the step.
  f.m.os.is = 'newer';
  assert.deepEqual(await f.again('other', 'follow', id), ['follow']);
});

test('the pictures a film can be searched by are taken over for the moments it looked at itself', async (t) => {
  const f = await films(t, 'once-pictures'); const { store } = f;
  f.ingest.start(); const id = await f.take('winter'); await f.take('other');
  const vec = (x) => Float32Array.from({ length: SIGLIP2_DIM }, (_, i) => Math.sin(i * x));
  upsertVisualEmbeddings(store, 'winter', id, [0, 1, 2, 3, 3.5].map((t) => ({ t, vec: vec(t + 1) })));
  const rows = (p) => store.db.prepare('SELECT t, vec FROM visual_embeddings WHERE project = ? AND asset = ? AND model = ? ORDER BY t').all(p, id, SIGLIP2_MODEL).map((r) => [r.t, Buffer.from(r.vec).toString('hex')]);
  store.enqueueJob({ project: 'other', ref: id, kind: 'visual-embed' }); f.ingest.kick(); await f.ingest.idle();
  assert.equal(f.job('other', 'visual-embed', id).status, 'done', f.job('other', 'visual-embed', id).note);
  assert.deepEqual(rows('other'), rows('winter').slice(0, 4), 'none of a moment it did not look at');
});

test('a chat that reads how something was measured is not told that it was measured for another film', async (t) => {
  const d = await startTestDaemon('once-door'); t.after(() => d.stop());
  const lane = await mint(d, 'lane-one'); const E = extractorActor('motion', 'made', 'test'); const id = `a${'1'.padStart(16, '0')}`;
  for (const p of ['winter', 'other']) { d.store.createProject(DAEMON, { id: p, title: p }); d.store.recordAsset(extractorActor('probe', 'ffprobe', 'test'), p, { id, path: `/made-up/${p}.mov`, type: 'video', probe: { type: 'video', duration: 4 } }); }
  const first = d.store.startRun(E, 'winter', { asset: id, params: { scale: 320 } });
  for (const more of [{ read_before: true }, { carried_from: { asset: id, run: first } }]) {
    const r = await tool(d, lane, 'read', { uri: `cut0://run/${d.store.startRun(E, 'other', { asset: id, params: { scale: 320, ...more } })}` });
    assert.deepEqual([r.status, r.json.run.params], [200, { scale: 320 }]);
  }
});
