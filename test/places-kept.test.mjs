// The copy of each place that the person liked or turned down (src/place-copies.mjs), when it is made and what stays (src/places-kept.mjs),
// and what an agent and the command on this Mac are told of it. The film, its movie and the words are made up.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { likeBefore } from '../src/like-before.mjs';
import { lovedOnMac, watchLoved } from '../src/loved.mjs';
import { placeCopy, placeKey } from '../src/place-copies.mjs';
import { createPlaceCopies } from '../src/places-kept.mjs';
import { placesOf } from '../src/places.mjs';
import { agentActor } from '../src/store.mjs';
import { createTries, writeTries } from '../src/tries.mjs';
import { board, request, startTestDaemon, waitFor } from './helpers.mjs';
import { FPS, listFilm } from './list-film.mjs';

const CUT = { Start: { shots: [['a', 0, 4], ['b', 0, 4]] }, Town: { shots: [['c', 0, 4], ['d', 0, 4]] }, Home: { shots: [['e', 0, 4]] } };
const SEEN = ['testsrc', 'smptehdbars', 'mandelbrot', 'rgbtestsrc', 'pal100bars'];
const MARKS = ['Cut, and the sound comes in with it', 'The camera comes closer, half again as near at the end'];
const sizeOf = (file) => JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-print_format', 'json', '-show_entries', 'stream=codec_type,width,height,duration', file]).toString()).streams;
// Five shots of four seconds, each a picture of its own, and a tone from 8 s on.
function movie(to) {
  const inputs = SEEN.flatMap((c) => ['-f', 'lavfi', '-t', '4', '-i', `${c}=s=960x540:r=${FPS}`]);
  execFileSync('ffmpeg', ['-nostdin', '-v', 'error', '-y', ...inputs, '-f', 'lavfi', '-i', 'aevalsrc=if(gte(t\\,8)\\,0.4*sin(1800*t)\\,0):s=48000:d=20', '-filter_complex', `${SEEN.map((_, i) => `[${i}]format=yuv420p,setsar=1[v${i}]`).join(';')};${SEEN.map((_, i) => `[v${i}]`).join('')}concat=n=5:v=1:a=0[v]`, '-map', '[v]', '-map', '5:a', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', to]);
}
function made(t, o = {}) {
  const film = listFilm(t, { name: 'places-kept', project: 'harbour', title: 'The harbour', ...o });
  film.send('cut-1', CUT);
  movie(path.join(film.root, 'renders/cut-1.mp4'));
  watchLoved({ store: film.store });
  const dataDir = path.dirname(film.store.db.location());
  const say = (v) => film.relay({ version: 'cut-1', ...v }).items[0].id;
  const press = (input) => { const { challenge, events } = film.store.ownerBegin([{ project: 'harbour', ...input }], null); return film.store.ownerFinish({ challenge, events })[0].ref; };
  return { ...film, dataDir, say, press, place: (id) => placesOf(film.store, 'harbour').find((p) => p.said.some((w) => w.id === id)) };
}

test('a place they liked is kept with its movie, its pictures and what was measured, and is told when its film is gone', { timeout: 600000 }, async (t) => {
  const f = made(t);
  const love = f.say({ t: '0:06 to 0:11', verdict: 'yes', text: 'the change into the town, so good' });
  const keeper = createPlaceCopies({ store: f.store, dataDir: f.dataDir });
  t.after(() => keeper.close());
  assert.equal(placeCopy(f.store, 'harbour', f.place(love)), null);
  assert.equal(await keeper.go(), 1);
  const copy = placeCopy(f.store, 'harbour', f.place(love));
  const [v, a] = ['video', 'audio'].map((k) => sizeOf(copy.movie).find((s) => s.codec_type === k));
  assert.ok(v.width === 640 && v.height === 360 && Math.abs(v.duration - 5) < 0.1 && a, JSON.stringify(v));
  assert.deepEqual([copy.sheet.every_s, copy.sheet.count, copy.sheet.across], [0.5, 10, 10]);
  assert.deepEqual([sizeOf(copy.sheet.file)[0].width, sizeOf(copy.picture)[0].width], [3200, 640]);
  // The third picture is one that the camera goes into.
  assert.deepEqual([copy.marks.map((m) => m.what), copy.marks[0].t, copy.marks[1].until > 4], [MARKS, 2, true], JSON.stringify(copy.marks));
  // Nothing new, nothing done; and the same words written down anew by an agent keep it.
  assert.equal(await keeper.go(), 0);
  // The film goes, as it does when it is rendered anew.
  fs.rmSync(path.join(f.root, 'renders/cut-1.mp4'));
  const on = lovedOnMac(f.store, love);
  assert.ok(on.liked && on.copy.path === copy.movie && !on.movie?.there, JSON.stringify(on));
  assert.match(on.line, /^t\d+, a change from one part to the next they liked\. They said "the change into the town, so good"\.\n/);
  assert.match(on.line, /is not on this Mac any more\. It was at 0:06 to 0:11 there\.\nThe place alone: .+place\.mp4, 5 s, and its pictures on one sheet, one each 0\.5 s: /);
  assert.match(on.line, /Measured in it by cut0, by the same clock:\n {2}0:08 Cut, and the sound comes in with it\n {2}0:08 to 0:1\d The camera comes closer, half again as near at the end$/);
  const [like] = likeBefore(f.store, 'harbour', { idea: 'From the boat into the town', where: 'change' }).build_it_like;
  assert.deepEqual([like.id, like.measured.map((m) => m.what), like.measured[0].after_s], [love, MARKS, 2]);
});

test('kept for all their films it is told to another film by its own seconds, and a place nobody named is none', { timeout: 600000 }, async (t) => {
  const f = made(t);
  const love = f.say({ t: '0:06 to 0:11', verdict: 'yes', text: 'the change into the town, so good' });
  const no = f.say({ t: 14, verdict: 'no', text: 'the white is ugly' });
  const kept = f.press({ op: 'keep_for_all', place: love });
  const keeper = createPlaceCopies({ store: f.store, dataDir: f.dataDir });
  t.after(() => keeper.close());
  assert.equal(await keeper.go(), 2);
  listFilm(t, { store: f.store, root: path.join(f.dataDir, 'other'), project: 'island', title: 'The island' });
  const [like] = likeBefore(f.store, 'island', { idea: 'The boat comes in, and then the town', where: 'change' }).build_it_like;
  assert.deepEqual([like.id, like.measured.map((m) => m.what), like.measured[0].after_s], [kept, MARKS, 2]);
  assert.match(lovedOnMac(f.store, kept).line, /\nThe place alone: /);
  assert.match(lovedOnMac(f.store, no).line, /^t\d+, .+ they turned down\. They said "the white is ugly"\.\nWatch it: /);
  for (const id of ['t9999', 'z77', 'nothing', f.say({ t: 2, verdict: 'note', text: 'who is that' })]) assert.throws(() => lovedOnMac(f.store, id), /is no place of a film that they liked or turned down/, id);
  const own = f.relay({ version: 'cut-1', t: 18, verdict: 'no', text: 'my own thought', class: 'P' }).items[0].id;
  assert.throws(() => lovedOnMac(f.store, own), /is no place/, 'what they keep to themselves is not told');
});

test('what cannot be made is said once and tried again later, an older one is measured again from itself, and room is made from those turned down', { timeout: 600000 }, async (t) => {
  const f = made(t);
  const said = [];
  let clock = Date.now();
  const calls = [];
  const fake = async (from, to, o) => { calls.push([path.basename(from), o.from_s, o.until_s]); if (from.endsWith('cut-1.mp4') && o.from_s === 1) throw new Error('made up'); fs.mkdirSync(to, { recursive: true }); fs.writeFileSync(path.join(to, 'place.mp4'), 'x'.repeat(1000)); fs.writeFileSync(path.join(to, 'shape.json'), JSON.stringify({ v: 1, long_s: 3, movie: 'place.mp4', picture: 'p.jpg', sheet: { file: 's.jpg' }, marks: [] })); };
  const keeper = createPlaceCopies({ store: f.store, dataDir: f.dataDir, make: fake, log: (l) => said.push(l), now: () => clock, keptBytes: 2500 });
  t.after(() => keeper.close());
  const bad = f.say({ t: '0:01 to 0:03', verdict: 'yes', text: 'I love this one' });
  assert.equal(await keeper.go(), 0);
  assert.deepEqual([said.length, /a place of harbour could not be kept: made up/.test(said[0])], [1, true]);
  assert.equal(await keeper.again(), 0);
  assert.equal(calls.length, 1, 'not again at once');
  clock += 2 * 3600000;
  await keeper.again();
  assert.equal(calls.length, 2);
  // Two turned down and one liked: more than there is room for, so the older no goes, and is not made again and again.
  const first = f.say({ t: '0:05 to 0:07', verdict: 'no', text: 'this is ugly' });
  await keeper.go();
  fs.utimesSync(path.join(keeper.dir, placeKey('harbour', f.place(first))), 1, 1);
  const second = f.say({ t: '0:09 to 0:11', verdict: 'no', text: 'this is ugly too' });
  const love = f.say({ t: '0:13 to 0:15', verdict: 'yes', text: 'I love this' });
  await keeper.go();
  const have = (id) => !!placeCopy(f.store, 'harbour', f.place(id));
  assert.deepEqual([first, second, love, bad].map(have), [false, true, true, false]);
  const before = calls.length;
  await keeper.again();
  assert.equal(calls.length, before);
  // One of an older measuring is read again from its own copy, whole.
  const dir = path.join(keeper.dir, placeKey('harbour', f.place(love)));
  fs.writeFileSync(path.join(dir, 'shape.json'), JSON.stringify({ v: 0, long_s: 2, movie: 'place.mp4', picture: 'p.jpg', sheet: { file: 's.jpg' } }));
  await keeper.again();
  assert.deepEqual(calls.at(-1), ['place.mp4', 0, 2]);
  // One that no film knows any more stays a month.
  fs.cpSync(dir, path.join(keeper.dir, '0'.repeat(24)), { recursive: true });
  await keeper.again();
  assert.ok(fs.existsSync(path.join(keeper.dir, '0'.repeat(24))));
  clock += 40 * 24 * 3600000;
  await keeper.again();
  assert.ok(!fs.existsSync(path.join(keeper.dir, '0'.repeat(24))) && have(love));
});

// A copy that costs nothing: its shape as the real one has it, and no movie in it.
const bare = async (_, to, { more }) => { fs.mkdirSync(to, { recursive: true }); fs.writeFileSync(path.join(to, 'shape.json'), JSON.stringify({ v: 1, ...more, long_s: 3, movie: 'place.mp4', picture: 'p.jpg', sheet: { file: 's.jpg' }, marks: [] })); };
// What was sent in a chat and is no place they spoke of: each a movie of twelve seconds.
function sentToo(f, many) {
  fs.mkdirSync(path.join(f.root, 'tries'), { recursive: true });
  const one = (n) => { fs.writeFileSync(path.join(f.root, `tries/try-${n}.mp4`), 'made up'); return { n, at: `2026-05-0${n}T10:00:00.000Z`, files: [{ file: `tries/try-${n}.mp4`, long_s: 12 }], said: [], answer: 'liked' }; };
  writeTries(f.root, { tries: Array.from({ length: many }, (_, i) => one(i + 1)), chats: {} });
  return createTries({ rootOf: () => f.root, projects: () => ['harbour'] });
}

test('what was stopped for somebody who waits is made a little later with all that comes after it, and one over its own limit holds up no other', async (t) => {
  const f = made(t); const tries = sentToo(f, 5); const said = []; const copies = []; const asked = [];
  // The second one makes room, the fourth one takes more memory than it may.
  const over = { 2: 'turn', 4: 'memory' };
  const heavy = { run: async (_, fn) => { asked.push(1); const why = over[asked.length]; if (why) throw Object.assign(new Error(`stopped: ${why}`), { over: { why } }); return fn(); } };
  const keeper = createPlaceCopies({ store: f.store, dataDir: f.dataDir, tries, heavy, make: bare, log: (l) => said.push(l), made: (x) => copies.push(x.place.file), afterMs: 5, waitMs: 5 });
  t.after(() => keeper.close());
  keeper.soon();
  await new Promise((r) => { setTimeout(r, 60); });
  assert.equal(asked.length, 0, 'not before cut0 has its start behind it');
  keeper.begin(5);
  await waitFor(() => copies.length === 4, { timeoutMs: 10000 });
  assert.deepEqual([copies, said], [[5, 3, 1, 4].map((n) => `tries/try-${n}.mp4`), ['a place of harbour could not be kept: stopped: memory']]);
});

test('one that has to make room each time comes after the others, less and less often, and is made once there is room', async (t) => {
  const f = made(t); const tries = sentToo(f, 4); const said = []; const begun = []; let room = false;
  // The newest of them comes first, and does not get through.
  const make = async (movie, to, o) => { begun.push([o.more.in_file, Date.now()]); if (o.more.in_file === 'tries/try-4.mp4' && !room) throw Object.assign(new Error('stopped: mac'), { over: { why: 'mac' } }); return bare(movie, to, o); };
  const copies = []; const keeper = createPlaceCopies({ store: f.store, dataDir: f.dataDir, tries, make, log: (l) => said.push(l), made: (x) => copies.push(x.place.file), afterMs: 5, waitMs: 20 });
  t.after(() => keeper.close());
  keeper.begin(5);
  await waitFor(() => begun.length === 8, { timeoutMs: 10000 });
  assert.deepEqual([begun.map(([file]) => file), said], [[4, 3, 2, 1, 4, 4, 4, 4].map((n) => `tries/try-${n}.mp4`), []]);
  const [second, , , last] = begun.slice(4).map(([, at]) => at);
  assert.ok(last - second >= 40 + 80 + 160 - 10, `${last - second} ms`);
  // Something new is said: nobody waits for that long wait to end.
  room = true; const at = Date.now(); keeper.soon();
  await waitFor(() => copies.length === 4, { timeoutMs: 10000 });
  assert.ok(Date.now() - at < 300, `${Date.now() - at} ms`);
});

test('a film whose folder is away keeps its copies, however long it is, and what was taken back goes once its movie is there', async (t) => {
  const f = made(t); sentToo(f, 1); let clock = Date.now(); const said = [];
  const love = f.say({ t: '0:06 to 0:11', verdict: 'yes', text: 'the change into the town, so good' });
  // At one time alone: how much is shown of it is in the list of the shots, which is away with the folder.
  const no = f.say({ t: 15, verdict: 'no', text: 'this one is too long' });
  // Another film of theirs is there all the time.
  const other = listFilm(t, { store: f.store, project: 'island', title: 'The island', name: 'places-kept-other' });
  other.send('cut-1', CUT); fs.mkdirSync(path.join(other.root, 'renders'), { recursive: true }); fs.writeFileSync(path.join(other.root, 'renders/cut-1.mp4'), 'made up');
  other.relay({ version: 'cut-1', t: '0:06 to 0:11', verdict: 'yes', text: 'I love this' });
  // Each time as after a new start of cut0.
  const look = async () => {
    const tries = createTries({ rootOf: () => (fs.existsSync(f.root) ? f.root : null), projects: () => ['harbour'] });
    const keeper = createPlaceCopies({ store: f.store, dataDir: f.dataDir, tries, make: bare, now: () => clock, log: (l) => said.push(l) });
    await keeper.go(); await keeper.close();
    return fs.readdirSync(keeper.dir).map((k) => { const x = JSON.parse(fs.readFileSync(path.join(keeper.dir, k, 'shape.json'), 'utf8')); return `${x.project} ${x.cut ?? x.in_file} ${x.film_from_s}`; }).sort();
  };
  const all = await look();
  assert.deepEqual(all, ['harbour cut-1 12', 'harbour cut-1 6', 'harbour tries/try-1.mp4 0', 'island cut-1 6']);
  fs.renameSync(f.root, `${f.root}-away`);
  clock += 40 * 24 * 3600000;
  assert.deepEqual(await look(), all);
  fs.renameSync(`${f.root}-away`, f.root);
  assert.deepEqual(await look(), all);
  // Taken back, and out of the list of what was sent: after a month their copies go.
  f.press({ op: 'precedent', kind: 'reversal', scope: 'item', supersedes: [love, no], text: 'not any more' });
  writeTries(f.root, { tries: [], chats: {} });
  assert.deepEqual([await look(), said], [['island cut-1 6'], []]);
});

test('cut0 keeps it by itself soon after the words, and gives it to their page alone', { timeout: 600000 }, async (t) => {
  const d = await startTestDaemon('places-kept-page', { placesMs: 50 });
  t.after(() => d.stop());
  const f = made(t, { store: d.store });
  const love = f.say({ t: '0:06 to 0:11', verdict: 'yes', text: 'the change into the town, so good' });
  await waitFor(() => placeCopy(d.store, 'harbour', f.place(love)), { timeoutMs: 90000 });
  const key = placeKey('harbour', f.place(love));
  const get = (q, headers = board(d)) => request(`http://127.0.0.1:${d.port}/api/board/film-place?${q}`, { headers });
  for (const [what, type] of [['movie', 'video/mp4'], ['sheet', 'image/jpeg'], ['picture', 'image/jpeg']]) {
    const r = await get(`key=${key}&what=${what}`);
    assert.deepEqual([r.status, r.headers['content-type']], [200, type], what);
    assert.notEqual((await get(`key=${key}&what=${what}`, {})).status, 200, `${what} without their session`);
  }
  for (const q of ['key=nothing', `key=${key}&what=shape.json`, 'key=../../cut0', `key=${'f'.repeat(24)}`]) assert.equal((await get(q)).status, 404, q);
});
