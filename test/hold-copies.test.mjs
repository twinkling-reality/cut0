// The owner holds a clip, not a file: three files of one recording, the second linked to the first before
// he holds it and the third after, and a fourth that could not be told from them. Every address, tool and route
// an agent can read is read (every-read.mjs), and none of them says a word, a name or the id of any of the four,
// until he lets the clip go.
import assert from 'node:assert/strict';
import path from 'node:path';
import { test, before, after } from 'node:test';
import { everyRead, given } from './every-read.mjs';
import { bearer, boardGet, forged, ownerPost, request, startTestDaemon, tool } from './helpers.mjs';
import { makePrivateFilm } from './private-made.mjs';
import { tempDir } from './temp-folder.mjs';
import { DAEMON, extractorActor, openStore } from '../src/store.mjs';
import { filesOf, holdWithFiles, likeOf } from '../src/held-copies.mjs';
import { createOwnerIngest } from '../src/ingest/owner.mjs';

const MARKED = /marmoset[a-z]+/gi;
const [FIRST, BEFORE, LATER, ALIKE] = ['aa1a1a1a1a1a1a1a1', 'ab2b2b2b2b2b2b2b2', 'ac3c3c3c3c3c3c3c3', 'ad4d4d4d4d4d4d4d4'];
const FILES = { [FIRST]: 'first', [BEFORE]: 'before', [LATER]: 'later', [ALIKE]: 'alike' };
let d, film, every;
const probe = extractorActor('probe', 'ffprobe', 'test'), look = extractorActor('copy', 'cut0 copy look', '1');
const own = async (op, body) => { const r = await ownerPost(d, op, { project: 'film', ...body }); assert.equal(r.status, 201, `${op}: ${r.text}`); return r.json; };
// An agent of this film, and the one that made the versions that play the clip.
const key = (lane) => d.store.mintToken(DAEMON, { lane, scopes: ['read', 'propose'], classes: ['D', 'P'], budget: { calls_per_minute: 100000, project: 'film' } }).token;

// One file of the clip, with a marked word in all that is said of it.
async function file(id) {
  const w = (kind) => `marmoset${kind}${FILES[id]}`;
  const { store } = d;
  store.recordAsset(probe, 'film', { id, path: `/made-up/${w('folder')}/${w('file')}.mp4`, type: 'video', probe: { duration: 4, rate: '30', width: 320, height: 180, sound: true } });
  const ran = (name, items) => store.observe(store.startRun(extractorActor(name, 'made', '1'), 'film', { asset: id, params: { muted: [], held: [] } }), items);
  ran('speech', [{ name: 'speech.text', class: 'P', about: { asset: id, in: '1', out: '2' }, value: { text: `${w('said')} softly`, speaker: 'speaker-1', words: [[1, 1.5, w('said')], [1.5, 2, 'softly']] }, text: `${w('said')} softly` }]);
  ran('vision', [{ name: 'vision.labels', value: { labels: [[w('seen'), 0.9], ['boat', 0.8]] }, text: w('seen') }, { name: 'vision.frames', value: { frames: [0.5, 1.5, 2.5].map((t) => ({ t, people: 1, faces: 1, labels: [[w('frame'), 0.9]] })) } }]);
  ran('sound', [{ name: 'sound.labels', value: { labels: [[w('heard'), 0.9]] }, text: w('heard') }]);
  ran('segment', [{ name: 'segment.moment', about: { asset: id, in: '0', out: '2' }, value: { why: [w('moment')], speech: w('moment') }, text: w('moment') }]);
  ran('vlm', [{ name: 'vlm.caption', about: { asset: id, in: '0', out: '2' }, value: { text: w('caption'), caption: w('caption') }, text: w('caption') }]);
  await own('asset_label', { asset: id, label: w('label') });
  await own('tag', { asset: id, tag: w('tag') });
  await own('range_fact', { asset: id, from_s: 0, to_s: 2, kind: 'mood', label: w('fact'), note: w('note') });
  await film.made('propose', { project: 'film', scene: film.opening, claims: [{ subject: `cut0://range/${id}/0-2`, predicate: 'mood', value: w('claim'), confidence: 0.5 }] });
  return film.made('propose', { project: 'film', branches: [{ scene: film.opening, label: `Of the ${FILES[id]} file`, rationale: `it opens calmly on the ${FILES[id]} file`, ranges: [`cut0://range/${id}/0-2`, `cut0://range/${film.b}/0-1`] }] });
}
const linked = (id, of) => d.store.observe(d.store.startRun(look, 'film', { asset: id, params: { clips: 1 } }), [{ name: 'copy.of', value: { of, offset_s: 0, sound_offset_s: 0, by: ['pictures'], numbers: {}, looked: [{ asset: of, same: true }] } }]);

// A look that could not say: nothing moves, and the sound is the same.
const unsure = (id, of) => d.store.observe(d.store.startRun(look, 'film', { asset: id, params: { clips: 1 } }), [{ name: 'copy.of', value: { of: null, looked: [{ asset: of, same: false, pictures: 'nothing', sound: 'same' }] } }]);

// What an agent of this film is told of the files: each marked word and each id, with the first reads
// that gave it. The id a read was asked with is no answer.
async function told(lane = 'inside') {
  const { answers, broken } = await given(d, key(lane), every.addresses(), every.calls());
  assert.deepEqual(broken, []);
  const out = new Map();
  const note = (w, asked) => out.set(w, [...(out.get(w) ?? []), asked]);
  for (const [asked, text] of answers) {
    for (const w of new Set((text.match(MARKED) ?? []).map((x) => x.toLowerCase()))) if (!asked.toLowerCase().includes(w)) note(w, asked);
    for (const id of Object.keys(FILES)) if (text.includes(id) && !asked.includes(id)) note(id, asked);
  }
  return out;
}
const report = (words) => Object.fromEntries([...words].sort().map(([w, at]) => [w, `${at.length}: ${at.slice(0, 3).join('  ')}`]));

before(async () => {
  const dir = tempDir('hold-copies');
  d = await startTestDaemon('hold-copies', { dataDir: path.join(dir, 'data'), keyDir: path.join(dir, 'keys'), claudeProjects: path.join(dir, 'none') });
  film = { ...await makePrivateFilm(d, dir), more: Object.keys(FILES) };
  for (const name of ['share.speech', 'share.private']) await own('setting', { name, value: true });
  for (const id of Object.keys(FILES)) await file(id);
  linked(BEFORE, FIRST);
  every = await everyRead(d, film);
});
after(() => d?.stop());

test('holding one file of a clip holds every other: no answer an agent gets names one, and letting one go lets all go', { timeout: 900000 }, async () => {
  const open = await told();
  assert.deepEqual([...every.missing], []);
  for (const [id, name] of Object.entries(FILES)) {
    assert.ok(open.has(id), `${name} is told of while nothing is held`);
    assert.ok([...open.keys()].filter((w) => w.endsWith(name)).length >= 8, `${name}: ${[...open.keys()].join(' ')}`);
  }
  await own('hold', { asset: FIRST, hold: true });
  linked(LATER, FIRST);
  unsure(ALIKE, FIRST);
  assert.deepEqual(report(await told()), {}, 'an agent of this film');
  assert.deepEqual(report(await told('maker')), {}, 'the agent that made versions of it');
  for (const id of Object.keys(FILES)) {
    // A preview of it is black and silent where it is held, and what it says names no other file.
    const r = await tool(d, key('inside'), 'preview', { project: 'film', recipe: 'range', of: { asset: id, in: 0, out: 1 } });
    assert.doesNotMatch(r.text, MARKED);
    assert.deepEqual(Object.keys(FILES).filter((x) => x !== id && r.text.includes(x)), []);
    assert.equal((await boardGet(d, `/api/board/asset/${id}/record?project=film`)).json.hold, true, 'he sees that it is held');
  }
  // In his library the clip is one card, which knows its other files; the one that looks like it is another,
  // and says so to him alone.
  const { clips, copies, matching, total } = (await boardGet(d, '/api/board/media?project=film&kind=video&index=1')).json;
  const shown = clips.map(([id]) => id).filter((id) => id in FILES && id !== ALIKE);
  const files = (await boardGet(d, '/api/board/media?project=film')).json.total;
  assert.deepEqual([shown.length, [...shown, ...copies[shown[0]]].sort(), matching, total], [1, [FIRST, BEFORE, LATER], clips.length, files - 2]);
  const { assets } = (await boardGet(d, `/api/board/media?project=film&ids=${FIRST},${ALIKE},${film.b}&fields=id,held,like`)).json;
  const card = Object.fromEntries(assets.map((a) => [a.id, a]));
  const like = { id: FIRST, name: 'marmosetlabelfirst' };
  assert.deepEqual([card[FIRST], card[ALIKE], card[film.b]], [{ id: FIRST, held: 'held' }, { id: ALIKE, held: 'held', like }, { id: film.b, held: 'open' }]);
  assert.deepEqual((await boardGet(d, `/api/board/asset/${ALIKE}/record?project=film`)).json.like, like);
  // No agent can let it go: its key opens no way in, and it has no tool for it.
  for (const way of ['begin', 'finish', 'hold', 'release']) {
    for (const headers of [bearer(key('inside')), { ...forged(d), ...bearer(key('inside')) }]) {
      const r = await request(`http://127.0.0.1:${d.port}/api/owner/${way}`, { method: 'POST', headers, body: { ops: [{ op: 'release', project: 'film', asset: ALIKE }] } });
      assert.ok([401, 403].includes(r.status), `${way}: ${r.status}`);
    }
  }
  assert.deepEqual(Object.keys(FILES).map((id) => d.store.heldOf(id)), [true, true, true, true]);
  await own('release', { asset: LATER });
  const again = await told();
  assert.deepEqual([...again.keys()].sort(), [...open.keys()].sort(), 'all of it is told again');
});

// What holds which file, in a log of its own.
const IDS = ['a', 'b', 'c', 'e'].map((x) => `a${x.repeat(16)}`);
const [A, B, C, E] = IDS;
function clips(name) {
  const file = path.join(tempDir(name), 'cut0.db');
  const open = () => {
    const s = openStore(file);
    const link = (id, of, offset = 0, sound = offset) => s.observe(s.startRun(look, 'film', { asset: id, params: { clips: 1 } }), [{ name: 'copy.of', value: { of, offset_s: offset, sound_offset_s: sound, by: ['pictures'], numbers: {}, looked: [{ asset: of, same: true }] } }]);
    const unsure = (id, of, more = {}) => s.observe(s.startRun(look, 'film', { asset: id, params: { clips: 1 } }), [{ name: 'copy.of', value: { of: null, looked: [of].flat().map((asset) => ({ asset, same: false, pictures: 'nothing', sound: 'same', ...more })) } }]);
    const apart = (id, of) => s.observe(s.startRun(look, 'film', { asset: id, params: { whole: true } }), [{ name: 'copy.of', value: { of: null, undone: { of, why: 'sound', numbers: {} }, looked: [{ asset: of, same: false }] } }]);
    return { s, link, unsure, apart, held: () => IDS.map((id) => s.heldOf(id)), hold: (asset, hold) => s.ownerHold({ asset, hold }), letGo: (x) => s.ownerRelease(x), again: () => { s.close(); return open(); } };
  };
  const m = open();
  m.s.createProject(DAEMON, { id: 'film', title: 'Film' });
  for (const [k, id] of IDS.entries()) m.s.recordAsset(probe, 'film', { id, path: `/made-up/${k}.mp4`, type: 'video', probe: { duration: 20, rate: '30', width: 320, height: 180 } });
  return m;
}

test('a part held in one file is held in the others, at the moment they show it, and no hold grows by itself', () => {
  let m = clips('hold-part');
  m.link(B, A, 0.04, 0);
  m.hold(A, [[5, 6]]);
  assert.deepEqual(m.held(), [[[5, 6]], [[4.9, 6.14]], null, null]);
  m.link(C, B, -1);
  assert.deepEqual(m.held()[2], [[3.9, 5.14]], 'a copy of the copy');
  m.hold(C, [[10, 11]]);
  assert.deepEqual(m.held(), [[[5, 6], [10.86, 12.1]], [[4.9, 6.14], [10.9, 12.1]], [[3.9, 5.14], [10, 11]], null]);
  // Nothing more is written for what is held already: not after another look, nor at a start.
  const before = m.held(), n = () => m.s.db.prepare("SELECT count(*) AS n FROM events WHERE kind = 'hold'").get().n, was = n();
  m.link(B, A, 0.04, 0);
  assert.deepEqual([m.held(), n(), holdWithFiles(m.s)], [before, was, []]);
  m.s.rebuild();
  m = m.again();
  assert.deepEqual(m.held(), before, 'as the log says');
  m.letGo({ asset: B });
  assert.deepEqual(m.held(), [null, null, null, null]);
  m.s.close();
});

test('a link that is undone leaves both files held until he lets each go', () => {
  const m = clips('hold-undone');
  m.link(B, A);
  m.hold(A, true);
  m.apart(B, A);
  assert.deepEqual(m.held(), [true, true, null, null]);
  m.letGo({ asset: A });
  assert.deepEqual(m.held(), [null, true, null, null], 'the other is a clip of its own now');
  m.link(C, B);
  assert.deepEqual(m.held(), [null, true, true, null], 'and is held with its own files');
  m.letGo({ asset: B });
  assert.deepEqual(m.held(), [null, null, null, null]);
  m.s.close();
});

test('a clip whose voice was made clean, or under which other sound lies, is held with the clip it was made of: it shows the same', () => {
  // The look links the two, and once both are measured from end to end the link is undone, for their sound (ingest/handlers/copy.mjs stands).
  const m = clips('hold-cleaned'); const made = (id, of, numbers) => m.s.observe(m.s.startRun(look, 'film', { asset: id, params: { whole: true } }), [{ name: 'copy.of', value: { of: null, undone: { of, why: 'sound', numbers: { loud_off: 6.1, ...numbers } }, looked: [{ asset: of, same: false, pictures: 'same', sound: 'same' }] } }]);
  const same = { motion: 1, motion_varies: 1.04, motion_apart: 0 };
  made(B, A, same); m.hold(A, [[5, 6]]);
  assert.deepEqual(m.held(), [[[5, 6]], [[4.75, 6.25]], null, null], 'a part of the clip, held after the clean one came');
  m.hold(A, true); made(C, A, same); made(E, A, { motion: 0.4, motion_varies: 1.04, motion_apart: 1.7 });
  assert.deepEqual(m.held(), [true, true, true, null], 'and a clean one that comes later; not one whose pictures part ways with it');
  m.letGo({ asset: A });
  assert.deepEqual(m.held(), [null, null, null, null], 'and it goes when the clip goes');
  made(E, A, { motion: 0.4, motion_varies: 0.2, motion_apart: 1.7 }); m.hold(A, true);
  assert.deepEqual(m.held()[3], true, 'where too little moves to tell the two apart it is held as well');
  m.s.close();
});

test('whoever holds it and however files are told to be one clip, all of it is held', () => {
  const m = clips('hold-ways');
  const lane = { actor: 'maker', type: 'agent' };
  m.link(B, A);
  // An agent's post holds a file by its path too, and a release of that path alone lets go of what it held.
  m.s.hold(lane, { path: '/made-up/0.mp4', hold: true });
  assert.deepEqual(m.held(), [true, true, null, null]);
  m.letGo({ path: '/made-up/0.mp4' });
  assert.deepEqual(m.held(), [null, null, null, null]);
  m.s.hold(lane, { asset: B, path: '/made-up/1.mp4', hold: true });
  assert.deepEqual(m.held(), [true, true, null, null]);
  m.letGo({ path: '/made-up/1.mp4' });
  assert.deepEqual(m.held(), [true, true, null, null], 'the file itself is held still');
  // Told by what is kept of both, when the second is measured.
  const measured = (id) => {
    const at = (k) => Math.abs(Math.sin(k / 17) + Math.sin(k / 41 + 2)) * 4;
    m.s.observe(m.s.startRun(extractorActor('loudness', 'made', '1'), 'film', { asset: id }), [{ name: 'loudness.momentary', value: { t0: 0, step: 0.1, values: Array.from({ length: 200 }, (_, k) => -40 + 4 * at(3 * k)) } }]);
    m.s.observe(m.s.startRun(extractorActor('motion', 'made', '1'), 'film', { asset: id }), [{ name: 'motion.ydif', value: { times: Array.from({ length: 600 }, (_, k) => k / 30), values: Array.from({ length: 600 }, (_, k) => at(k)) } }]);
  };
  measured(C); m.hold(C, [[2, 3]]);
  assert.deepEqual(m.held()[3], null);
  measured(E);
  assert.deepEqual(m.held()[3], [[1.9, 3.1]]);
  m.s.close();
});

test('a log from before this: its held clips are held with all their files at the next start', () => {
  let m = clips('hold-before');
  const own = m.s.holdFilesOf;
  m.s.holdFilesOf = () => [];
  m.link(B, A); m.link(C, A);
  m.hold(A, true);
  m.hold(E, [[1, 2]]);
  assert.deepEqual(m.held(), [true, null, null, [[1, 2]]], 'as it was');
  m.s.holdFilesOf = own;
  assert.deepEqual(holdWithFiles(m.s).sort(), [B, C]);
  m = m.again();
  assert.deepEqual([m.held(), holdWithFiles(m.s)], [[true, true, true, [[1, 2]]], []]);
  m.s.close();
});

test('a file whose folder is out of the film is held with the rest of the clip, and is held when it is back', () => {
  const m = clips('hold-out');
  const at = path.join(tempDir('hold-out-files'));
  createOwnerIngest({ store: m.s, ingest: { stopHidden() {}, folder: () => ({ id: 1 }), needs: null }, dataDir: at });
  const F = '/made-up/first', G = '/made-up/edit', X = `a${'7'.repeat(16)}`, Y = `a${'8'.repeat(16)}`, Z = `a${'9'.repeat(16)}`;
  for (const folder of [F, G]) m.s.addFolder(DAEMON, 'film', { path: folder });
  const add = (id, folder) => m.s.recordAsset(probe, 'film', { id, path: `${folder}/${id}.mov`, type: 'video', probe: { duration: 20, rate: '30', width: 320, height: 180 } });
  const takeOut = (folder) => { const b = m.s.ownerBegin([{ op: 'take_out', project: 'film', folder }]); m.s.ownerFinish({ challenge: b.challenge, events: b.events }); };
  add(X, F); add(Y, G);
  m.link(Y, X);
  takeOut(F);
  assert.deepEqual([m.s.inProject('film', X), m.s.inProject('film', Y)], [false, true]);
  // Held while the first is out: it is held too, before its folder is back.
  m.hold(Y, true);
  assert.deepEqual([m.s.heldOf(X), m.s.heldOf(Y)], [true, true]);
  m.s.addFolder(DAEMON, 'film', { path: F });
  assert.deepEqual([m.s.inProject('film', X), m.s.heldOf(X)], [true, true]);
  // One that comes in while the other is out is held with it, and letting it go lets the one that is out go.
  takeOut(G);
  add(Z, F); m.link(Z, Y);
  assert.deepEqual([m.s.inProject('film', Y), m.s.heldOf(Z)], [false, true]);
  m.letGo({ asset: Z });
  assert.deepEqual([X, Y, Z].map((id) => m.s.heldOf(id)), [null, null, null]);
  m.s.close();
});


test('beside a held clip, a file that could not be told from it is held too, and beside any other it is not', () => {
  const m = clips('hold-like');
  // Nothing is linked and nothing is held while he holds neither.
  m.unsure(B, A);
  assert.deepEqual([m.held(), filesOf(m.s, B).size], [[null, null, null, null], 1]);
  m.hold(A, [[5, 6]]);
  assert.deepEqual(m.held(), [[[5, 6]], [[4.75, 6.25]], null, null], 'one that was here already, at about the same time');
  m.unsure(C, A);
  assert.deepEqual(m.held()[2], [[4.75, 6.25]], 'one that comes in later');
  // What only looks like something that only looks like it is not held for that.
  m.unsure(E, C);
  assert.deepEqual([m.held()[3], likeOf(m.s, B), likeOf(m.s, A)], [null, A, null]);
  m.hold(A, true);
  assert.deepEqual(m.held(), [true, true, true, null], 'and it follows the clip');
  // What was sure is no doubt: another recording, by its sound or its pictures.
  for (const more of [{ sound: 'other' }, { pictures: 'other' }, { pictures: undefined, sound: undefined }]) m.unsure(E, A, more);
  assert.equal(m.held()[3], null);
  // The same pictures with another sound under them show what is held.
  m.unsure(E, A, { pictures: 'same', sound: 'other' });
  assert.equal(m.held()[3], true);
  m.s.close();
});

test('two silent files that could not be told apart: the time of recording says it, where both have one', () => {
  const m = clips('hold-silent');
  const add = (n, taken) => { const id = `a${String(n).repeat(16)}`; m.s.recordAsset(probe, 'film', { id, path: `/made-up/s${n}.mov`, type: 'video', probe: { duration: 20, rate: '30', width: 320, height: 180, ...(taken ? { taken } : {}) } }); return id; };
  const first = add(1, '2024-03-02T10:00:00+0100');
  m.hold(first, true);
  const held = (n, taken) => { const id = add(n, taken); m.unsure(id, first, { sound: 'nothing' }); return m.s.heldOf(id); };
  assert.deepEqual([held(2, '2024-03-02T09:00:01Z'), held(3, '2024-03-02T10:05:00+0100'), held(4), held(5, '2024-03-02 10:05:00')], [true, null, true, true], 'the same, another, none, and one in no time zone');
  // A camera that names itself gives the time in what is read of the file after.
  const late = add(6);
  m.s.observe(m.s.startRun(extractorActor('meta', 'made', '1'), 'film', { asset: late }), [{ name: 'meta.taken', value: { time: '2024-03-02T11:00:00.000000Z' } }]);
  m.unsure(late, first, { sound: 'nothing' });
  assert.equal(m.s.heldOf(late), null);
  m.s.close();
});

test('letting go what only looked like a held clip lets go that one alone, for good', () => {
  let m = clips('hold-like-go');
  m.link(E, B);
  m.unsure(B, A); m.unsure(C, A);
  m.hold(A, true);
  assert.deepEqual(m.held(), [true, true, true, true], 'the other file of it too');
  m.letGo({ asset: B });
  assert.deepEqual(m.held(), [true, null, true, null], 'with its own other file');
  // Not held again: not by another look, at a start, by its other file, nor when the first is held anew.
  m.unsure(B, A); m.unsure(E, A); m.link(E, B);
  assert.deepEqual([holdWithFiles(m.s), m.held()], [[], [true, null, true, null]]);
  m.s.rebuild();
  m = m.again();
  assert.deepEqual([holdWithFiles(m.s), m.held()], [[], [true, null, true, null]]);
  // The clip itself let go, what is held only for looking like it goes with it.
  m.letGo({ asset: A });
  assert.deepEqual(m.held(), [null, null, null, null]);
  m.hold(A, true);
  assert.deepEqual(m.held(), [true, null, true, null]);
  // One he holds himself as well stays, and once he has let it go it stays gone.
  m.hold(C, true);
  m.letGo({ asset: A });
  assert.deepEqual(m.held(), [null, null, true, null]);
  m.hold(A, true);
  m.letGo({ asset: C });
  assert.deepEqual([holdWithFiles(m.s), m.held()], [[], [true, null, null, null]]);
  m.s.close();
});

test('a log from before this: what could not be told from a held clip is held at the next start', () => {
  const m = clips('hold-like-before');
  const own = m.s.holdFilesOf;
  m.s.holdFilesOf = () => {};
  m.unsure(B, A); m.hold(A, true); m.link(C, B);
  assert.deepEqual(m.held(), [true, null, null, null], 'as it was');
  m.s.holdFilesOf = own;
  assert.deepEqual(holdWithFiles(m.s).sort(), [B, C]);
  m.s.close();
});
