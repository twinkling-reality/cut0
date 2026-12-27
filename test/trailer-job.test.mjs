// A trailer cut from clips other people edited before: 8 clips of several shots each, a first cut of 40 pieces of
// them. Six pieces run a few frames into another shot of their clip or begin a few frames early; four play over a cut of
// their clip on purpose. The agent that saves the cut hears of the six, with the frames to use instead, and of nothing
// else, without asking.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { boardGet, tool, waitFor } from './helpers.mjs';
import { P, madeFilm } from './loop-made.mjs';
import { CAMERA, place, walkers, writeClip } from './cut-clips-made.mjs';

const FPS = 24; const S = { session: 'aaaaaaaa-1' };
let f; let chat; const made = new Map();
const KINDS = ['land', 'street', 'room', 'dots'];
// Six shots of 40 to 60 frames, each its own place, joined as said.
const clip = (n, rate, joins = []) => ({
  rate, seed: n + 1, joins,
  shots: Array.from({ length: 6 }, (_, k) => ({ place: place(900 + n * 17 + k * 5, KINDS[(n + k) % KINDS.length]), camera: k % 2 ? CAMERA.pan({ x: 0.2, vx: 0.05 }) : CAMERA.hand({ seed: n * 7 + k }), frames: 40 + ((n * 5 + k * 7) % 21), people: k % 3 ? [] : walkers(n * 3 + k, 2) })),
});
const CLIPS = [clip(0, 24), clip(1, 24), clip(2, 25), clip(3, 30), clip(4, 24000 / 1001), clip(5, 24, [{ kind: 'dissolve', frames: 12 }, { kind: 'cut' }, { kind: 'dissolve', frames: 16 }]), clip(6, 24, [{ kind: 'fade', out: 8, dark: 6, in: 8 }]), clip(7, 25)];

before(async () => {
  f = await madeFilm('trailer', { parts: ['Trailer'] });
  const folder = path.join(f.root, 'edited'); fs.mkdirSync(folder);
  for (const [n, spec] of CLIPS.entries()) made.set(n, { ...(await writeClip(path.join(folder, `edit-${n}.mp4`), spec)), rate: spec.rate, name: `edit-${n}.mp4` });
  chat = await f.chat(); await f.look(); await f.hear(chat.token, 'session_brief', S);
  assert.equal((await tool(f.d, f.d.leadToken, 'ingest', { project: P, folder })).status, 200);
  await waitFor(() => { const j = f.d.store.jobSummary(P); return j.total > 40 && j.idle; }, { timeoutMs: 400000 });
  for (const [n, m] of made) m.asset = f.d.store.db.prepare('SELECT asset FROM asset_paths WHERE path = ?').get(path.join(folder, `edit-${n}.mp4`)).asset;
});
after(async () => { await f?.d.stop(); });

// The clean frames of shot k of clip n: from its first to the one after its last.
const shotOf = (n, k) => { const { truth, total } = made.get(n); return [k ? truth[k - 1].to : 0, k < truth.length ? truth[k].from : total]; };
const piece = (n, a, b, what) => ({ n, a, b, what });

test('the agent hears of the six pieces that run into another shot, with the right frames, and of nothing else', async () => {
  const planted = []; const list = []; const fault = (p, edge, frame, frames) => { planted.push({ ...p, edge, frame, frames, at: list.length + 1 }); list.push(p); };
  // Thirty clean ones: from inside a shot, some up to its very last frame, some from its very first.
  for (let i = 0; i < 30; i++) {
    const n = i % 8; const k = (i * 5 + 1) % 6; const [a, b] = shotOf(n, k); const inset = i % 3;
    const [from, to] = inset === 0 ? [a, b] : inset === 1 ? [a + 4, b] : [a, b - 5];
    if (i === 3) { const [, e] = shotOf(0, 1); fault(piece(0, e - 24, e + 3), 'end', e, 3); }
    if (i === 8) { const [, e] = shotOf(3, 2); fault(piece(3, e - 30, e + 5), 'end', e, 4); }
    if (i === 12) { const [s] = shotOf(1, 3); fault(piece(1, s - 2, s + 30), 'start', s, 2); }
    if (i === 17) { const [, e] = shotOf(4, 0); fault(piece(4, e - 20, e + 1), 'end', e, 1); }
    if (i === 22) { const [, e] = shotOf(5, 0); fault(piece(5, e - 24, e + 5), 'end', e, 5); }
    if (i === 26) { const [, e] = shotOf(6, 0); fault(piece(6, e - 26, e + 6), 'end', e, 6); }
    // On purpose: a good piece on both sides of a cut, over two cuts, over a whole dissolve, over black.
    if (i === 5) { const [, e] = shotOf(7, 0); list.push(piece(7, e - 28, e + 30)); }
    if (i === 14) { const [, e] = shotOf(2, 1); const [, g] = shotOf(2, 2); list.push(piece(2, e - 25, g + 28)); }
    if (i === 20) { const [, e] = shotOf(5, 2); const [s] = shotOf(5, 3); list.push(piece(5, e - 20, s + 24)); }
    if (i === 24) { const [, e] = shotOf(6, 0); const [s] = shotOf(6, 1); list.push(piece(6, e - 24, s + 24)); }
    list.push(piece(n, from, to));
  }
  assert.equal(list.length, 40); assert.equal(planted.length, 6);
  let at = 0; const sec = (n, x) => Math.round((x / made.get(n).rate) * 1e6) / 1e6;
  const shots = list.map((p, i) => { const len = Math.round((sec(p.n, p.b) - sec(p.n, p.a)) * FPS); const s = { num: String(i + 1), rec: [at, at + len], media: made.get(p.n).name, in: sec(p.n, p.a), out: sec(p.n, p.b), what: `piece ${i + 1}`, why: `the ${['walkers', 'dots', 'hills', 'lamps'][i % 4]} of piece ${i + 1} go on where the one before stops`, sound_in: 0, sound_out: 0 }; p.at_s = at / FPS; at += len; return s; });
  const file = f.write('trailer-v1', shots, { fps: FPS }); const text = await f.hear(chat.token, 'version_faults', { ...S, at: 'step', cwd: f.work, files: [file] });
  const branch = f.branch('trailer-v1'); assert.ok(branch, text);

  const read = (await boardGet(f.d, `/api/board/continuity?project=${P}&version=${branch}`)).json; const got = read.shot_ends;
  assert.deepEqual(got.map((x) => [x.shot, x.detail.ends.map((e) => [e.edge, e.at_frame, e.frames])]), planted.map((p) => [p.at, [[p.edge, p.frame, p.frames]]]), JSON.stringify(got.map((x) => [x.shot, x.message])));
  assert.equal(read.shots_unread, undefined);

  assert.ok(text.length < 1000, `${text.length} letters`); if (process.env.SHOW) console.log(text.length, text);
  // Unasked, as it is saved.
  const line = text.split('\n').find((l) => /another shot of the same clip/.test(l)); assert.ok(line, text);
  assert.match(line, /^- 6 pieces have a few frames of another shot of the same clip/);
  for (const p of planted) {
    const right = sec(p.n, p.frame); const s3 = String(Math.round(right * 1000) / 1000);
    const said = line.split('; ').find((x) => x.includes(`shot ${p.at} (`)); assert.ok(said, `shot ${p.at}: ${line}`);
    assert.ok(said.includes(p.edge === 'end' ? `end it at ${s3} s (frame ${p.frame})` : `start it at ${s3} s (frame ${p.frame})`), said);
  }
  assert.equal(text.split('\n').filter((l) => l.startsWith('- ')).length, 1, text);

  // Put right as it says: nothing is left to say.
  for (const x of got) { const s = shots[x.shot - 1]; const u = x.detail.same_length ?? x.detail.use; const [a, b] = s.rec; if (x.detail.same_length) Object.assign(s, { in: u.in_s, out: u.out_s }); else { Object.assign(s, { in: u.in_s, out: u.out_s }); s.rec = [a, b]; } }
  let t = 0; for (const s of shots) { const len = Math.round((s.out - s.in) * FPS); s.rec = [t, t + len]; t += len; }
  f.write('trailer-v1', shots, { fps: FPS });
  assert.match(await f.hear(chat.token, 'version_faults', { ...S, at: 'step', cwd: f.work, files: [file] }), /what it found before is put right\.$/);
  const now = (await boardGet(f.d, `/api/board/continuity?project=${P}&version=${f.branch('trailer-v1')}`)).json; assert.deepEqual([now.shot_ends, now.counts.shot_ends], [[], 0], 'and nobody who looks at it now reads of them');
});
