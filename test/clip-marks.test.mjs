// What was put on a clip before it came here: subtitles, a title, a name, a logo, bars, told from the words that stand in
// the scene by what moves with it. On clips drawn in code (marked-clips-made.mjs), read as ingest reads them; then told with
// the clip, held back with it, and said to the agent that uses the clip in a cut.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { bearer, boardGet, request, tmpDir, tool, waitFor } from './helpers.mjs';
import { P, madeFilm } from './loop-made.mjs';
import { markedClip, scoreMarks, writeMarked } from './marked-clips-made.mjs';
import { sameWords } from '../src/clip-marks.mjs';
import { clipMarks, markWords, marksTold } from '../src/clip-marks-told.mjs';
import { onClip } from '../src/board/on-clip.js';
import { underHold } from '../src/holds.mjs';
import { DAEMON } from '../src/store.mjs';

const S = { session: 'aaaaaaaa-1' };
const KINDS = ['subtitles, by hand', 'words on a card', 'sign, by hand', 'sign, somebody passes', 'sign and subtitles', 'logo over cuts', 'no logo over cuts', 'bars above and below', 'window in a blurred frame', 'dark, no bars', 'quick subtitles', 'title among signs'];
let f; let chat; const made = new Map(); const nameOf = (kind) => `clip-${KINDS.indexOf(kind)}.mp4`;
const asAgent = async (uri) => { const r = await request(`${f.d.api}/api/read?uri=${encodeURIComponent(uri)}`, { headers: bearer(chat.token) }); assert.equal(r.status, 200, r.text); return r.json; };
before(async () => {
  f = await madeFilm('marks', { parts: ['Trailer'] }); const folder = path.join(f.root, 'edited'); fs.mkdirSync(folder);
  for (const kind of KINDS) made.set(kind, await writeMarked(path.join(folder, nameOf(kind)), markedClip(kind, 0, path.join(f.root, 'words'))));
  chat = await f.chat(); await f.look(); await f.hear(chat.token, 'session_brief', S);
  assert.equal((await tool(f.d, f.d.leadToken, 'ingest', { project: P, folder })).status, 200);
  await waitFor(() => { const j = f.d.store.jobSummary(P); return j.total > 40 && j.idle; }, { timeoutMs: 400000 });
  for (const [kind, m] of made) m.asset = f.d.store.db.prepare('SELECT asset FROM asset_paths WHERE path = ?').get(path.join(folder, nameOf(kind))).asset;
});
after(async () => { await f?.d.stop(); });
const wordsOf = (asset) => { const row = f.d.store.listObservations({ project: P, asset, name: 'clip.words', full: true })[0]; if (row) assert.equal(row.class, 'P', 'what words say is private'); return row?.value.lines ?? []; };

test('what was put on a clip is found with its place and its seconds, and the words of the scene are not taken for it', () => {
  for (const [kind, m] of made) {
    const found = clipMarks(f.d.store.db, P, m.asset); assert.ok(found, `${kind}: looked at`);
    assert.deepEqual(scoreMarks({ ...found, words: wordsOf(m.asset) }, m.truth, sameWords).bad, [], kind);
  }
  const said = (kind) => marksTold(clipMarks(f.d.store.db, P, made.get(kind).asset), { put: true }).map((x) => x.what);
  assert.deepEqual(said('subtitles, by hand'), ['subtitles']); assert.deepEqual(said('sign and subtitles'), ['subtitles']); assert.deepEqual(said('sign, by hand'), []);
  // The picture's true rectangle, in the clip's own pixels.
  const [bars] = clipMarks(f.d.store.db, P, made.get('bars above and below').asset).pictures; const t = made.get('bars above and below').truth.picture;
  assert.ok(Math.abs(bars.px[1] - t.y * 360) <= 3 && Math.abs(bars.px[3] - t.h * 360) <= 5 && bars.px[0] === 0 && bars.px[2] === 640, JSON.stringify([bars, t]));
  assert.equal(onClip(clipMarks(f.d.store.db, P, made.get('subtitles, by hand').asset)), 'Subtitles at the bottom');
  // Nothing waits for it.
  const jobs = f.d.store.listJobs({ project: P, limit: 500 }); const ids = new Set(jobs.filter((j) => j.kind === 'marks').map((j) => j.id)); assert.equal(ids.size, KINDS.length); for (const j of jobs) assert.ok(!(j.after ?? []).some((x) => ids.has(x)), `${j.kind} waits for it`);
});

test('an agent that reads the clip, or a stretch of it, has what is on it; what the words say only where that is shared', async () => {
  const { asset, truth } = made.get('sign and subtitles'); const all = await asAgent(`cut0://asset/${asset}`);
  assert.deepEqual(all.on_the_picture.map((x) => [x.what, x.put_on, x.where]).sort(), [['subtitles', true, 'at the bottom'], ['words in the scene', false, 'at the top']].sort());
  assert.ok(all.on_the_picture.every((x) => !x.words)); assert.ok(!JSON.stringify(all).includes(truth.text[1].words), 'what is said stays with the owner');
  const late = await asAgent(`cut0://range/${asset}/0-0.2`); assert.deepEqual(late.on_the_picture.map((x) => x.what), ['words in the scene']);
  assert.deepEqual((await asAgent(`cut0://asset/${made.get('no logo over cuts').asset}`)).on_the_picture, [], 'looked at, and nothing on it');
  await f.owned('setting', { name: 'share.private', value: true });
  assert.ok((await asAgent(`cut0://asset/${asset}`)).on_the_picture.find((x) => x.what === 'subtitles').words.some((w) => sameWords(w, truth.text[1].words) > 0.7));
});

test('the agent that uses such a clip in a cut hears of it as it saves, once, as something to know', async () => {
  const piece = (kind, a, b) => ({ media: nameOf(kind), in: a, out: b }); const list = [piece('sign, by hand', 0.5, 2.5), piece('subtitles, by hand', 0.4, 2.4), piece('no logo over cuts', 0.2, 1.2), piece('bars above and below', 0.2, 1.2), piece('sign and subtitles', 0, 0.2)];
  let at = 0; const why = ['the boat is still tied up', 'she says she is leaving', 'the street before the rain', 'the harbour from above', 'the shop is closed']; const shots = list.map((p, i) => { const len = Math.round((p.out - p.in) * 24); const s = { num: String(i + 1), rec: [at, at + len], ...p, what: `piece ${i + 1}`, why: why[i] }; at += len; return s; });
  const file = f.write('trailer-v1', shots, { fps: 24 }); const text = await f.hear(chat.token, 'version_faults', { ...S, at: 'step', cwd: f.work, files: [file] });
  const line = text.split('\n').find((l) => /before it came here/.test(l)); assert.ok(line, text); if (process.env.SHOW) console.log(line);
  assert.match(line, /to know and no fault/); assert.ok(line.includes(`${made.get('subtitles, by hand').asset} has subtitles at the bottom from `) && line.includes('seen in shot 2 (0:02.0)'), line);
  assert.match(line, new RegExp(`${made.get('bars above and below').asset} has bars above and below \\(its picture is 640 by \\d+ at 0, \\d+\\)`));
  for (const kind of ['sign, by hand', 'no logo over cuts', 'sign and subtitles']) assert.ok(!line.includes(made.get(kind).asset), `${kind}: ${line}`);
  // Said once: a version made from this one has nothing new on it.
  const next = f.write('trailer-v2', shots.slice(0, 4).map((s) => ({ ...s, why: `${s.why}, and shorter` })), { fps: 24, from: 'trailer-v1' });
  assert.doesNotMatch(await f.hear(chat.token, 'version_faults', { ...S, at: 'step', cwd: f.work, files: [next] }), /before it came here/);
  // It is no fault of the cut: nothing the checks count.
  const read = (await boardGet(f.d, `/api/board/continuity?project=${P}&version=${f.branch('trailer-v1')}`)).json; assert.equal(read.put_on, undefined); assert.ok(!read.findings.some((x) => x.check === 'put_on'));
});

test('of a stretch that is held back nothing is told, and the rest is', () => {
  const value = { every_s: 0.5, looked: [0, 10], pictures: [{ kind: 'bars above and below', box: { x: 0, y: 0.1, w: 1, h: 0.8 }, px: [0, 36, 640, 288], in_s: 0, out_s: 10 }], text: [{ n: 0, kind: 'put on', what: 'words', box: { x: 0.4, y: 0.4, w: 0.2, h: 0.1 }, in_s: 4, out_s: 4.5 }], logos: [] };
  const left = underHold({ name: 'clip.marks', value }, [[3, 6]]).value; assert.deepEqual([left.pictures.map((x) => [x.in_s, x.out_s]), left.text], [[[0, 3], [6, 10]], []]);
  assert.deepEqual(underHold({ name: 'clip.words', value: { lines: [{ text: 0, words: 'A', in_s: 4, out_s: 4.5 }, { text: 1, words: 'B', in_s: 7, out_s: 7 }] } }, [[3, 6]]).value.lines.map((l) => l.words), ['B']);
  assert.equal(underHold({ name: 'clip.marks', value }, true), null);
  const [bars] = marksTold(value); assert.equal(markWords(bars), 'bars above and below (its picture is 640 by 288 at 0, 36)'); assert.equal(bars.all_along, true);
  const { asset } = made.get('subtitles, by hand'); f.d.store.hold(DAEMON, { asset, hold: true, project: P }); assert.equal(f.d.store.heldOf(asset), true);
});

test('a clip of half a minute is looked at all along, and place by place gives the same as from end to end', async () => {
  const dir = tmpDir('marks-long'); const { readMarks } = await import('../src/clip-marks-read.mjs');
  for (const [seconds, from, to] of [[40, 12, 25], [9, 3, 6]]) {
    const file = path.join(dir, `${seconds}.mp4`); const bar = (y) => `drawbox=y=${y}:h=20:c=black:t=fill:enable='gte(n,${from * 10})*lt(n,${to * 10})'`;
    execFileSync('ffmpeg', ['-nostdin', '-v', 'error', '-y', '-f', 'lavfi', '-i', `testsrc2=s=320x180:r=10:d=${seconds},hue=b=2,${bar(0)},${bar(160)}`, '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', file]);
    const frames = []; const cut = (s) => ({ kind: 'cut', from: s * 10, to: s * 10, from_s: s, to_s: s }); const asked = [];
    const read = (more) => readMarks(file, { width: 320, height: 180, rate: 10, duration: seconds, workDir: dir, shots: { frames: seconds * 10, rate: 10, first_s: 0, end_s: seconds, changes: [cut(from), cut(to)], flashes: [] }, words: async (at, w, h, list) => { asked.push(...list); frames.push(fs.readFileSync(at)); return []; }, ...more }); const found = await read();
    if (seconds < 10) { assert.deepEqual(await read({ wholeTo: 0 }), found); assert.ok(frames[0].equals(frames[1]), 'the very same frames'); }
    assert.ok(asked.length >= seconds * 1.5, `${asked.length} looks`); assert.ok(found.looked[0] < 1 && found.looked[1] > seconds - 1, JSON.stringify(found.looked));
    assert.deepEqual(found.pictures.map((x) => [x.kind, x.px, x.in_s >= from && x.in_s < from + 2, x.out_s < to && x.out_s > to - 2]), [['bars above and below', [0, 20, 320, 140], true, true]], JSON.stringify(found.pictures)); assert.deepEqual(fs.readdirSync(dir).filter((n) => n.startsWith('cut0-marks')), [], 'no frames are left behind');
  }
});
