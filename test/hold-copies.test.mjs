// The owner holds a clip, not a file: three files of one recording, the second linked to the first before
import assert from 'node:assert/strict';
import path from 'node:path';
import { test, before, after } from 'node:test';
import { everyRead, given } from './every-read.mjs';
import { boardGet, ownerPost, startTestDaemon, tool } from './helpers.mjs';
import { makePrivateFilm } from './private-made.mjs';
import { tempDir } from './temp-folder.mjs';
import { DAEMON, extractorActor, openStore } from '../src/store.mjs';
import { holdWithFiles } from '../src/held-copies.mjs';
import { createOwnerIngest } from '../src/ingest/owner.mjs';

const MARKED = /marmoset[a-z]+/gi;
const [FIRST, BEFORE, LATER] = ['aa1a1a1a1a1a1a1a1', 'ab2b2b2b2b2b2b2b2', 'ac3c3c3c3c3c3c3c3'];
const FILES = { [FIRST]: 'first', [BEFORE]: 'before', [LATER]: 'later' };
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
  return film.made('propose', { project: 'film', branches: [{ scene: film.opening, label: `Of the ${FILES[id]} file`, rationale: 'it opens calmly', ranges: [`cut0://range/${id}/0-2`, `cut0://range/${film.b}/0-1`] }] });
}
const linked = (id, of) => d.store.observe(d.store.startRun(look, 'film', { asset: id, params: { clips: 1 } }), [{ name: 'copy.of', value: { of, offset_s: 0, sound_offset_s: 0, by: ['pictures'], numbers: {}, looked: [{ asset: of, same: true }] } }]);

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
  assert.deepEqual(report(await told()), {}, 'an agent of this film');
  assert.deepEqual(report(await told('maker')), {}, 'the agent that made versions of it');
  for (const id of Object.keys(FILES)) {
    // A preview of it is black and silent where it is held, and what it says names no other file.
    const r = await tool(d, key('inside'), 'preview', { project: 'film', recipe: 'range', of: { asset: id, in: 0, out: 1 } });
    assert.doesNotMatch(r.text, MARKED);
    assert.deepEqual(Object.keys(FILES).filter((x) => x !== id && r.text.includes(x)), []);
    assert.equal((await boardGet(d, `/api/board/asset/${id}/record?project=film`)).json.hold, true, 'he sees that it is held');
  }
  const { clips, copies, matching, total } = (await boardGet(d, '/api/board/media?project=film&kind=video&index=1')).json;
  const shown = clips.map(([id]) => id).filter((id) => id in FILES);
  const files = (await boardGet(d, '/api/board/media?project=film')).json.total;
  assert.deepEqual([shown.length, [...shown, ...copies[shown[0]]].sort(), matching, total], [1, Object.keys(FILES), clips.length, files - 2]);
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
    const apart = (id, of) => s.observe(s.startRun(look, 'film', { asset: id, params: { whole: true } }), [{ name: 'copy.of', value: { of: null, undone: { of, why: 'sound', numbers: {} }, looked: [{ asset: of, same: false }] } }]);
    return { s, link, apart, held: () => IDS.map((id) => s.heldOf(id)), hold: (asset, hold) => s.ownerHold({ asset, hold }), letGo: (x) => s.ownerRelease(x), again: () => { s.close(); return open(); } };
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

