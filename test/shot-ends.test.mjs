// A piece of a clip that has frames of another shot of it, as each place that reads a cut says it: a version as it is
// saved, the one list of problems, a film made from lists; what is held back from agents, and clips not read yet.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { boardGet, bearer, request, tmpDir } from './helpers.mjs';
import { CLIPS, P, madeFilm } from './loop-made.mjs';
import { CAMERA, place, writeClip } from './cut-clips-made.mjs';
import { DAEMON, extractorActor, openStore } from '../src/store.mjs';
import { shotEndsInFilm } from '../src/continuity/shot-ends.mjs';
import { inspectFilmKit } from '../src/kit/preview.mjs';
import { initFilmKit } from '../src/kit/init.mjs';
import { EDIT_TABLE_COLUMNS } from '../src/edit-table.mjs';
import { readSentFilmTimeline } from '../src/sent-films.mjs';

const RATE = 25; const S = { session: 'aaaaaaaa-1' };
// What the reading of a clip of 20 s says: hard cuts at these frames, or [from, to] of a dissolve.
const shotsAt = (...at) => ({ frames: 500, rate: RATE, first_s: 0, end_s: 20, changes: at.map((x) => { const [from, to] = [].concat(x, x); return { kind: Array.isArray(x) ? 'dissolve' : 'cut', from, to, from_s: from / RATE, to_s: to / RATE }; }), flashes: [] });
const readClip = (store, project, asset, value) => store.observe(store.startRun(extractorActor('shots', 'cut0-shots', 'test'), project, { asset }), [{ name: 'clip.shots', about: { asset }, value }]);
let f; let chat;
const step = (files) => f.hear(chat.token, 'version_faults', { ...S, at: 'step', cwd: f.work, files: files.map((n) => f.file(n)) });
const read = async (branch) => (await boardGet(f.d, `/api/board/continuity?project=${P}&version=${branch}`)).json;
const asAgent = async (uri) => { const r = await request(`${f.d.api}/api/read?uri=${encodeURIComponent(uri)}`, { headers: bearer(chat.token) }); assert.equal(r.status, 200, r.text); return r.json; };
before(async () => {
  f = await madeFilm('ends', { parts: ['Opening', 'Market', 'Evening'] });
  chat = await f.chat(); await f.look(); await f.hear(chat.token, 'session_brief', S);
  readClip(f.d.store, P, CLIPS.boat, shotsAt(100, [200, 212], 300));
  readClip(f.d.store, P, CLIPS.gull, shotsAt());
  readClip(f.d.store, P, CLIPS.net, shotsAt(50, 150));
});
after(async () => { await f?.d.stop(); });

test('it is told as the version is saved, once; it stands in the checks and in the list of problems', async () => {
  const b = await f.save('opening-v1', f.cut(['boat', 2, 4.12], ['gull', 1, 4], ['net', 1.96, 5], ['boat', 6, 10]));
  const text = await step(['opening-v1']);
  assert.match(text, /- 2 pieces have a few frames of another shot of the same clip \(times and frames of the clip\): shot 1 \(0:02\.0\) has 3 frames of the next shot at its end: end it at 4 s \(frame 100\), or play 1\.88 to 4 s; shot 3 \(0:05\.1\) has 1 frame of the shot before at its start: start it at 2 s \(frame 50\), or play 2 to 5\.04 s\./);
  assert.doesNotMatch(text, /shot 4 /, 'a dissolve in the middle of a piece is meant');
  assert.equal(await step(['opening-v1']), '');
  const c = await read(b);
  assert.deepEqual(c.shot_ends.map((x) => [x.shot, x.asset, x.film_at_s, x.frames, x.detail.use]), [[1, CLIPS.boat, 2, 3, { in_s: 2, out_s: 4 }], [3, CLIPS.net, 5.12, 1, { in_s: 2, out_s: 5 }]]);
  assert.equal(c.counts.shot_ends, 2); assert.equal(c.shots_unread, undefined);
  assert.deepEqual(c.shot_ends.map((x) => [x.pin.film_s, x.pin.clip.asset]), [[2, CLIPS.boat], [5.12, CLIPS.net]]);
  assert.deepEqual(c.findings.filter((x) => x.check === 'shot_ends'), [], 'counted, and no rule judges it');
  const p = await asAgent(`cut0://problems/${P}/${b}`);
  assert.deepEqual(p.problems.filter((x) => x.check === 'shot_ends').map((x) => [x.blocking, x.at_s, x.says, x.clips]), [
    [false, 2, 'This shot has 3 frames of the next shot of its clip at its end: end it at 4 s (frame 100), or play 1.88 to 4 s to keep its length.', [CLIPS.boat]],
    [false, 5.12, 'This shot has 1 frame of the shot before of its clip at its start: start it at 2 s (frame 50), or play 2 to 5.04 s to keep its length.', [CLIPS.net]],
  ]);
  assert.equal(p.checked.cut, 'checked');
});

test('an agent that reads the clip has its shots, and with a stretch of it those the stretch touches', async () => {
  assert.deepEqual((await asAgent(`cut0://asset/${CLIPS.boat}`)).shots, { count: 4, each: [[0, 4], [4, 8], [8.48, 12], [12, 20]] });
  assert.deepEqual((await asAgent(`cut0://range/${CLIPS.boat}/3-5`)).shots, { count: 2, each: [[0, 4], [4, 8]] });
  assert.deepEqual((await asAgent(`cut0://asset/${CLIPS.gull}`)).shots, { count: 1, each: [[0, 20]] });
  assert.equal((await asAgent(`cut0://asset/${CLIPS.lamp}`)).shots, undefined, 'not read yet');
});

test('what is held back from agents is not said to them, nor given as a stretch to use instead', async () => {
  f.d.store.hold(DAEMON, { asset: CLIPS.boat, hold: [[1, 1.9]], project: P });
  const b = await f.save('market-v1', f.cut(['boat', 2, 4.12], ['gull', 1, 4]));
  assert.match(await step(['market-v1']), /shot 1 \(0:02\.0\) has 3 frames of the next shot at its end: end it at 4 s \(frame 100\)\./);
  f.d.store.hold(DAEMON, { asset: CLIPS.boat, hold: [[3, 5]], project: P });
  assert.doesNotMatch(JSON.stringify(await asAgent(`cut0://continuity/${P}?version=${b}`)), /next shot/);
  assert.equal((await read(b)).shot_ends.length, 1, 'the owner sees it');
  assert.deepEqual((await asAgent(`cut0://asset/${CLIPS.boat}`)).shots.each, [[8.48, 12], [12, 20]], 'no shot that reaches into it');
  f.d.store.hold(DAEMON, { asset: CLIPS.boat, hold: false, project: P });
});

test('of a clip that is not read yet only that is said, and what is found is told once it is read', async () => {
  const b = await f.save('evening-v1', f.cut(['lamp', 1, 4.08], ['gull', 5, 7]));
  assert.doesNotMatch(await step(['evening-v1']), /another shot|where the shots end/, 'nobody is reading it: nothing an agent can wait for');
  assert.deepEqual((await read(b)).shots_unread, { waiting: 0, not_read: 1 });
  assert.match((await asAgent(`cut0://problems/${P}/${b}`)).checked.cut, /^in part: where the shots end inside 1 clip of it is not read yet$/);
  readClip(f.d.store, P, CLIPS.lamp, shotsAt(100));
  assert.match(await step(['evening-v1']), /One piece has a few frames of another shot .*shot 1 \(0:03\.0\) has 2 frames of the next shot at its end: end it at 4 s/);
  assert.equal(await step(['evening-v1']), '');
});

test('a clip that is being read is said to be, once, and then what was found', async (t) => {
  // One that waits for another thing first, so that nothing takes it up here.
  const { lastInsertRowid: job } = f.d.store.db.prepare("INSERT INTO jobs (project, ref, kind, status, waiting, after, data, created) VALUES (?, ?, 'shots', 'queued', 1, '[]', '{}', ?)").run(P, CLIPS.rope, new Date().toISOString());
  t.after(() => f.d.store.db.prepare('DELETE FROM jobs WHERE id = ?').run(job));
  const b = await f.save('evening-v2', f.cut(['rope', 1, 4.08], ['gull', 5, 7]));
  assert.match(await step(['evening-v2']), /- Not known yet for 1 clip of it: whether a piece runs into the next shot\. cut0 is still reading where the shots end inside it\./);
  assert.deepEqual((await read(b)).shots_unread, { waiting: 1, not_read: 0 });
  assert.equal(await step(['evening-v2']), '');
  readClip(f.d.store, P, CLIPS.rope, shotsAt(100));
  assert.match(await step(['evening-v2']), /One piece has a few frames of another shot /);
});

test('a film made from lists says it as it is looked at', () => {
  const dir = tmpDir('ends-kit'); const root = path.join(dir, 'film');
  initFilmKit(root, { title: 'Made up', fps: '24', parts: ['Opening'], width: 320, height: 180 });
  const store = openStore(path.join(dir, 'cut0.db'));
  try {
    store.createProject(DAEMON, { id: 'made', title: 'Made up' });
    const [a, b] = ['a0000000000000001', 'a0000000000000002'];
    for (const [id, n] of [[a, 'a'], [b, 'b']]) store.recordAsset(extractorActor('probe', 'made', 'test'), 'made', { id, path: `/made/clip-${n}.mov`, type: 'video', probe: { duration: 20, width: 320, height: 180, rate: '25' } });
    readClip(store, 'made', a, shotsAt(100, 200));
    let at = 0; const row = (r) => EDIT_TABLE_COLUMNS.map((c) => r[c] ?? '').join('\t');
    const rows = [['a', 2, 4 + 3 / 24], ['b', 1, 3], ['a', 2, 6]].map(([n, from, to], i) => { const len = Math.round((to - from) * 24); at += len; return row({ kind: 'pic', row: String(i + 1), file: `/made/clip-${n}.mov`, src_in: from, src_out: to, rec_in: at - len, rec_out: at, lane: 0 }); });
    fs.writeFileSync(path.join(root, 'film/v1/OPENING.tsv'), `${[EDIT_TABLE_COLUMNS.join('\t'), ...rows].join('\n')}\n`);
    const out = inspectFilmKit(root, { store, project: 'made' });
    assert.deepEqual(out.shot_ends.found.map((x) => [x.shot, x.part, x.film_at_s, x.use]), [[1, 'Opening', 2, { in_s: 2, out_s: 4 }]]);
    assert.match(out.line, /One piece has a few frames of another shot of the same clip .*shot 1 \(Opening, 0:00\S*\) has 3 frames of the next shot at its end: end it at 4 s \(frame 100\), or play 1\.875 to 4 s\. Where the shots end inside one clip of it is not read yet\.$/);
    store.hold(DAEMON, { asset: a, hold: [[2, 3]], project: 'made' });
    assert.deepEqual(shotEndsInFilm(store, 'made', readSentFilmTimeline(store, 'made', { working: true, root })).found, []);
  } finally { store.close(); }
});

test('a cut that is sent with such a piece is answered with it at once, and with nothing when it is put right', async () => {
  const root = tmpDir('ends-sent'); const footage = path.join(root, 'footage'); fs.mkdirSync(footage); const film = path.join(root, 'film'); const data = path.join(root, 'data'); fs.mkdirSync(data);
  const file = path.join(footage, 'edited.mp4'); const { truth } = await writeClip(file, { rate: 24, seed: 3, size: [320, 180], shots: [0, 1].map((k) => ({ place: place(40 + k, 'street'), camera: CAMERA.still(), frames: 60 })) });
  initFilmKit(film, { title: 'Made up', project: 'made', fps: '24', parts: ['Opening'] }); const store = openStore(path.join(data, 'cut0.db')); const a = 'a0000000000000001';
  try {
    store.createProject(DAEMON, { id: 'made', title: 'Made up' }); store.recordAsset(extractorActor('probe', 'made', 'test'), 'made', { id: a, path: file, type: 'video', probe: { duration: 5, width: 320, height: 180, rate: '24' } });
    readClip(store, 'made', a, { frames: 120, rate: 24, first_s: 0, end_s: 5, changes: truth.map((x) => ({ ...x, from_s: x.from / 24, to_s: x.to / 24 })), flashes: [] });
  } finally { store.close(); }
  const send = (name, frames, told) => {
    fs.writeFileSync(path.join(film, 'film/v1/OPENING.tsv'), `${[EDIT_TABLE_COLUMNS, EDIT_TABLE_COLUMNS.map((c) => ({ kind: 'pic', row: '1', media: 'edited.mp4', file, src_in: 1, src_out: 1 + frames / 24, rec_in: 0, rec_out: frames, lane: 0, framing: 'fill', scale: 100, speed: 100, trans_out: 'cut', role: 'video' })[c] ?? '')].map((r) => r.join('\t')).join('\n')}\n`);
    return execFileSync(process.execPath, [path.join(import.meta.dirname, '../bin/cut0.mjs'), 'kit', 'send', film, '--name', name, '--told', told, '--data', data, '--keys', path.join(root, 'keys'), '--project', 'made'], { encoding: 'utf8' });
  };
  assert.match(send('cut-1', 39, 'One street, held.'), /One piece has a few frames of another shot of the same clip .*shot 1 \(Opening, 0:00\S*\) has 3 frames of the next shot at its end: end it at 2\.5 s \(frame 60\)/);
  assert.doesNotMatch(send('cut-2', 36, 'The street ends before the next shot begins.'), /another shot/);
});
