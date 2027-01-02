// How well footage is known, as four marks (src/known.mjs): seen in stills, seen in motion, heard clearly, confirmed by a person. Each case
// of each mark on a made-up day at a lake, then what an agent and the person are told of it: never one number, never that a clip which
// was described from stills is understood, and nothing of what is held back.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { CLEAR_ALIKE, CLEAR_DB, unsureOf } from '../src/footage/doubt.mjs';
import { sheetsOf, writeForm } from '../src/happenings/write.mjs';
import { clipLine, knownLine, knownOf, knownOfClip, knownOfHappenings, shortLine } from '../src/known.mjs';
import { DAEMON, agentActor, extractorActor } from '../src/store.mjs';
import { assetOf, madeTrip } from './happenings-made.mjs';
import { boardGet, mint, ownerPost, startTestDaemon, tool } from './helpers.mjs';

const NAMES = ['stills', 'motion', 'partly', 'nothing', 'sure', 'unsure', 'unmeasured', 'mumble', 'silent', 'faint', 'held', 'copied', 'half'];
const C = Object.fromEntries(NAMES.map((k, i) => [k, assetOf(i)])); const COPY = assetOf(900); const PHOTO = assetOf(901);
const mine = { owner: false, seen: (p, cls) => cls === 'D', shown: () => true, speechSeen: () => true, lane: 'looker' };
let d; let store; let token; let made; let lake; let dock;
const read = async (uri) => { const r = await tool(d, token, 'read', { uri }); assert.equal(r.status, 200, r.text.slice(0, 400)); return r.json; };
const put = (name, asset, items) => { const run = store.startRun(extractorActor(name, 'made', 'test'), 'lake', { asset, params: {} }); if (items.length) store.observe(run, items); };
const moved = (asset, spans, left, per_s = 4) => put('moments', asset, [{ name: 'clip.motion', about: { asset }, value: { per_s, spans, left, by: 'agent', model: 'made' } }]);
const heard = (asset, spans) => put('sound', asset, [{ name: 'sound.speech', about: { asset }, value: { spans } }]);
const said = (asset, lines) => { heard(asset, [[0, 4]]); put('speech', asset, lines.map(([a, b, text, alike, over_db = 20]) => ({ name: 'speech.text', class: 'P', about: { asset, in: String(a), out: String(b) }, value: { text, words: [], speaker: 'speaker-1', ...(alike === undefined ? {} : { clear: { over_db, alike } }) }, text }))); };

before(async () => {
  d = await startTestDaemon('known', { workFolders: false, claudeCode: false, fcpWatch: false }); store = d.store; await d.ingest.stop();
  made = madeTrip(store, 'lake', [{ name: 'lake', at: '2024-06-01T09:00:00+02:00', clips: NAMES.length }, { name: 'dock', at: '2024-06-02T18:00:00+02:00', clips: 3 }]);
  const probe = extractorActor('probe', 'ffprobe', 'test');
  store.recordAsset(probe, 'lake', { id: COPY, path: '/made/lake/copy.mp4', type: 'video', probe: { duration: made.clips[11].long, width: 1280, height: 720, fps: 25, rate: '25', audio: 'aac' } });
  put('copies', COPY, [{ name: 'copy.of', about: { asset: COPY }, value: { of: C.copied, offset_s: 0, by: ['sound', 'pictures'], numbers: { looks: 0.99 }, looked: [{ asset: C.copied, same: true }] } }]);
  store.recordAsset(probe, 'lake', { id: PHOTO, path: '/made/lake/P1.JPG', type: 'image', probe: { width: 4000, height: 3000 } });
  put('vision', PHOTO, [{ name: 'meta.taken', about: { asset: PHOTO }, value: { time: '2024-06-02T18:00:40+02:00' } }]);
  // A model wrote of two clips at the lake, an agent of all there is of the dock: both from stills.
  for (const k of ['stills', 'motion']) put('vlm', C[k], [{ name: 'vlm.shot', about: { asset: C[k], in: '0', out: '4' }, value: { shot_description: 'A boat turns.', action: '', framing: 'wide', camera_motion: 'locked', place_setting: 'lake', backend: 'local' }, text: 'A boat turns.' }]);
  const s = sheetsOf(store, 'lake', mine).find((x) => x.h.clips.some((c) => c.asset === made.of('dock')[0]));
  writeForm(store, agentActor('looker', { tool: 'test' }), 'lake', `A ${s.h.id}.${s.code} | The lanterns | They light the lanterns one by one\nA1-${s.rows.length} | a lantern is lit | 2 | wide | lantern`, mine);
  moved(C.motion, [[0, 3]], 0); moved(C.partly, [[0, 3]], 2); moved(C.nothing, [], 0); moved(C.silent, [[0, 3]], 0, 1); // stills a second apart are no motion
  said(C.sure, [[0, 2, 'the kettle is on', 0.95], [2, 4, 'two sugars', CLEAR_ALIKE, CLEAR_DB]]);
  said(C.unsure, [[0, 2, 'mind the rope', 1], [2, 4, 'purple ladder soup', 0.4]]); said(C.unmeasured, [[0, 2, 'who took my hat']]);
  heard(C.mumble, [[1, 3]]); put('speech', C.mumble, []); heard(C.silent, []);
  said(C.faint, [[0, 3, 'thank you for watching', 1]]); put('sound', C.faint, [{ name: 'sound.windows', about: { asset: C.faint }, value: { windows: Array.from({ length: 5 }, (_, t) => ({ t, d: 1, speech: 0, top: [['wind', 0.9]] })) } }]);
  said(C.held, [[0, 2, 'nobody may hear this', 0.2]]); moved(C.held, [[0, 3]], 0);
  said(COPY, [[0, 2, 'cast off', 1]]); moved(COPY, [[0, 3]], 0);
  said(C.half, [[0, 1, 'all aboard', 1], [3, 4, 'a private grumble', 0.1]]);
  store.hold(DAEMON, { asset: C.held, hold: true }); store.hold(DAEMON, { asset: C.half, hold: [[2.5, 5]] });
  token = await mint(d, 'cutter', ['read']); assert.ok((await ownerPost(d, 'setting', { project: 'lake', name: 'share.speech', value: true })).status < 300);
  const list = (await boardGet(d, '/api/board/story/happenings?project=lake')).json.happenings; [lake, dock] = ['stills', 0].map((k) => list.find((h) => h.clips.some((c) => c.asset === (k ? C[k] : made.of('dock')[0]))).id);
});
after(() => d?.stop());

test('a line is unsure for one reason, and one nobody measured is not called clear', () => {
  assert.equal(unsureOf({ alike: 1, over_db: 20 }), null); assert.equal(unsureOf({ alike: CLEAR_ALIKE, over_db: CLEAR_DB }), null);
  assert.equal(unsureOf({ alike: 1, over_db: 3.6 }), 'only 3 dB louder than the noise around it'); assert.equal(unsureOf({ alike: 1, over_db: -2.3 }), 'no louder than the noise around it');
  assert.equal(unsureOf({ alike: 0.4, over_db: 20 }, null), 'both recognisers agree on 40 of 100 words'); assert.equal(unsureOf({ alike: 0.799 }, null), 'both recognisers agree on 79 of 100 words');
  for (const c of [null, undefined, {}, { over_db: 20 }, { alike: 1 }, { alike: null }]) assert.equal(unsureOf(c, null), 'not measured');
});

test('each clip has its own four marks, a file of the same clip counts for it, and a held one has none', () => {
  const of = (k) => knownOfClip(store, 'lake', C[k] ?? k); const has = (k, o) => { const x = of(k); assert.deepEqual(Object.fromEntries(Object.keys(o).map((n) => [n, x[n]])), o, k); };
  has('stills', { stills: true, motion: 'not_looked', words: 'not_listened', person: false });
  has('motion', { stills: true, motion: 'seen', person: false }); has('partly', { stills: false, motion: 'partly' }); has('nothing', { motion: 'nothing_measured' });
  has('sure', { words: 'clear', lines: 2, unsure: 0 }); has('unsure', { words: 'unsure', lines: 2, unsure: 1 }); has('unmeasured', { words: 'not_measured', lines: 1 });
  has('mumble', { words: 'no_words' }); has('silent', { words: 'nobody', motion: 'not_looked' }); has('faint', { words: 'unsure', unsure: 1 });
  has('copied', { motion: 'seen', words: 'clear' }); assert.equal(of(COPY), of('copied'));
  has('half', { words: 'clear', lines: 1 }); has(PHOTO, { motion: 'photo', words: 'photo' });
  assert.equal(of('held'), null); assert.equal(of('a00000000000000ff'), null);
  assert.equal(clipLine(of('unsure')), 'Known of this clip: not seen in stills, not seen in motion, words unsure in 1 of 2 lines, not confirmed by a person.');
});

test('the film has four counts, each out of its own, and what an agent wrote confirms nothing', () => {
  const k = knownOf(store, 'lake');
  assert.deepEqual(k, { clips: 16, photos: 1, seen_in_stills: 6, seen_in_motion: 2, watched: 2, talk: 6, lines: 8, heard_clearly: 5, confirmed_by_person: 0, motion_partly: 1, motion_nothing_measured: 1, words_not_measured: 1, not_listened: 7, voice_without_words: 1 });
  assert.equal(knownLine(k), 'Known of 16 clips: seen in stills 6, seen in motion 2 of 15 videos (1 more in part), heard clearly 5 of 8 lines in 6 clips (1 not measured, 7 not listened to yet), confirmed by a person 0.');
  assert.equal(knownOf(store, 'lake'), k, 'counted once as long as nothing changes');
  assert.equal(knownOf(store, 'lake', undefined, new Set([C.copied, COPY, C.held])).clips, 1);
  const h = knownOfHappenings(store, 'lake').get(lake); assert.equal(h.clips, 12); assert.equal(h.person, false); assert.match(shortLine(h), /^stills 2 of 12, motion 2 of 12, heard clearly \d of \d+ lines, \d not listened to, person no$/);
});

test('only what a person said of what happens confirms it, no title, and it goes when they take it back', async () => {
  const say = async (more) => { const r = await ownerPost(d, 'happening_say', { project: 'lake', happening: dock, ...more }); assert.equal(r.status, 201, r.text); return knownOf(store, 'lake').confirmed_by_person; };
  assert.equal(await say({ title: 'Evening at the dock' }), 0); assert.equal(await say({ asset: made.of('dock')[0], what: 'My aunt drops the lantern' }), 1);
  assert.equal(knownOfHappenings(store, 'lake').get(dock).person, false); assert.match(shortLine(knownOfHappenings(store, 'lake').get(dock)), /person 1 of 4 clips$/);
  assert.equal(await say({ what: 'We say goodbye to the lake' }), 4); assert.equal(knownOfHappenings(store, 'lake').get(dock).person, true);
  assert.equal(knownOfClip(store, 'lake', made.of('dock')[2]).person, true); assert.equal(await say({ what: null }), 1);
});

const BIG = /\b(done|complete|completed|understood)\b|%/i;
test('every answer to an agent that says how much was searched has the four, in one line, and nothing of what is held back', async () => {
  const line = knownLine(knownOf(store, 'lake', mine)); assert.doesNotMatch(line, BIG);
  const found = await read('cut0://footage/lake?q=boat'); assert.ok(found.looked.includes(line), found.looked); assert.doesNotMatch(found.looked, /[Ll]ooked through|described in words/);
  const film = await read('cut0://happenings/lake'); assert.ok(film.line.endsWith(line) || film.line.includes(line), film.line); assert.ok(film.happenings.every((h) => /^stills \d+ of \d+, motion \d+ of \d+, .*person /.test(h.known)), JSON.stringify(film.happenings));
  const one = await read(`cut0://happenings/lake/${lake}`); assert.ok(JSON.stringify(one).includes('seen in motion only in part'));
  const clip = await read(`cut0://asset/${C.unsure}`); assert.equal(clip.known, clipLine(knownOfClip(store, 'lake', C.unsure)));
  for (const x of [found, film, one, clip]) { const t = JSON.stringify(x); assert.ok(!t.includes(C.held) && !/nobody may hear|private grumble/.test(t)); }
});

test('an unsure line says why beside itself, a sure one says nothing', async () => {
  const lines = async (k) => (await read(`cut0://speech/lake?asset=${C[k]}`)).hits.map((h) => h.unsure ?? null);
  assert.deepEqual(await lines('sure'), [null, null]); assert.deepEqual((await lines('unsure')).toSorted(), ['both recognisers agree on 40 of 100 words', null]); assert.deepEqual(await lines('unmeasured'), ['not measured']);
  assert.match((await lines('faint'))[0], /speech is/);
  const found = await read('cut0://footage/lake?speech_q=ladder'); assert.equal(found.matches[0].unsure, 'both recognisers agree on 40 of 100 words'); assert.equal((await read('cut0://footage/lake?speech_q=kettle')).matches[0].unsure, undefined);
  const clip = JSON.stringify(await read(`cut0://asset/${C.unsure}`)); assert.equal(clip.split('both recognisers agree on 40').length - 1, 1, clip);
});

test('the person\'s pages get the same counts, the marks of a clip and why a line is unsure', async () => {
  const r = (await boardGet(d, '/api/board/story/happenings?project=lake')).json; assert.deepEqual(r.known, knownOf(store, 'lake'));
  const rec = async (id) => (await boardGet(d, `/api/board/asset/${id}/record?project=lake&known=1`)).json;
  const one = await rec(C.unsure); assert.deepEqual(one.known, { stills: false, motion: 'not_looked', words: 'unsure', lines: 2, unsure: 1, person: false });
  assert.deepEqual(one.observations.filter((o) => o.name === 'speech.text').map((o) => o.unsure ?? null).toSorted(), ['both recognisers agree on 40 of 100 words', null]);
  assert.equal((await rec(C.held)).known, null);
});
