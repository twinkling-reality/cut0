// Moments (src/moments-read.mjs): what was before, what turns and what comes after, each with its seconds. Where to look is measured,
// what turned is said by a model, which is a stand-in here: no picture is read. Every clip, word and person is made up.
import '../src/daemon.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createMoments } from '../src/ingest/handlers/moments.mjs';
import { BY_AGENT, askTurn, cameraOnly, eachOnce, leftMoving, lookMoving, momentFrom, momentsIn, placesOf, toLook } from '../src/moments-read.mjs';
import { parseTurns, tellTurns } from '../src/moments-told.mjs';
import { readClip } from '../src/clip-seconds.mjs';
import { movingByClip } from '../src/seen-moving.mjs';
import { DAEMON, openStore } from '../src/store.mjs';
import { madeClip } from './moments-made.mjs';
import { tempDir } from './temp-folder.mjs';

const film = (name) => { const dir = tempDir(name); const store = openStore(path.join(dir, 'cut0.db')); store.createProject(DAEMON, { id: 'trip', title: 'Trip' }); return { dir, store }; };
const HEARS = Object.freeze({ owner: false, seen: () => true, shown: () => true, speechSeen: () => true }); const DEAF = Object.freeze({ owner: false, seen: (_p, c) => c === 'D', shown: () => true, speechSeen: () => false });
// The stand-in: say(first, last, n) gives what the model answers of the stretch from first to last.
const model = (say) => { const m = { asked: [], shown: [] }; m.stills = async ({ hold, times, px }) => { m.shown.push({ hold, times, px }); return { frames: times.map((t) => ({ t, path: 'none' })), cleanup: async () => {} }; }; m.ask = async ({ frames, prompt }) => { m.asked.push(prompt); const a = say(frames.map((f) => f.t), m.asked.length); return typeof a === 'string' ? a : JSON.stringify(a); }; return m; };
const NO = { before: 'they walk', after: 'they walk', turn: null, turn_from: null, turn_to: null, who: [], reaction: 'none', kind: 'none', know_first: 'none' };
const fallsAt = (t) => (times) => { const k = times.findIndex((x) => x >= t); return k > 0 && times[0] < t ? { before: 'a man in a red hat stands on a log', turn: 'he falls into the water', after: 'only the hat floats', turn_from: k, turn_to: k + 2, who: ['man in a red hat'], reaction: 'the others laugh', kind: 'joke', know_first: 'he said he never falls' } : NO; };
const look = (store, id, m, more = {}) => lookMoving(store, 'trip', id, { file: '/made', stills: m.stills, ask: m.ask, ...more });

test('it looks where something was measured, with room before and after, and nowhere else; long talk in parts that lie over each other', () => {
  const { store } = film('turns-places'); const one = madeClip(store, 'trip', { n: 1, long: 30, bursts: [[20, 9]] }); const places = placesOf(readClip(store, 'trip', one));
  assert.ok(places.some((p) => p.from_s <= 17.6 && p.to_s >= 22.4), JSON.stringify(places)); assert.ok(places.every((p) => p.from_s > 10), 'nothing is measured before');
  const talk = madeClip(store, 'trip', { n: 2, long: 40, said: [[2, 'speaker-1', Array.from({ length: 100 }, (_, i) => `word${i}`).join(' ')]] }); const parts = placesOf(readClip(store, 'trip', talk));
  assert.ok(parts.length >= 5 && parts.every((p) => p.to_s - p.from_s <= 8.01)); assert.ok(parts.slice(1).every((p, i) => parts[i].to_s - p.from_s >= 1.5), 'no turn falls between two');
  store.close();
});

test('it is shown four pictures a second and the words heard beside them, by the number of the picture, and is asked for no second', async () => {
  const { store } = film('turns-asked'); const id = madeClip(store, 'trip', { n: 1, long: 12, said: [[4, 'speaker-1', 'I never fall off this']], bursts: [[7, 9]] }); const m = model(fallsAt(7)); await look(store, id, m);
  for (const s of m.shown) for (const [i, t] of s.times.entries()) if (i) assert.ok(t - s.times[i - 1] <= 0.26, `${t}`); assert.match(m.asked[0], /picture \d+ to \d+: somebody says "I never fall off this"/); assert.match(m.asked[0], /name no times/); assert.doesNotMatch(m.asked[0], /\d\.\d+ s/);
  store.close();
});

test('a moment has a before, a turn and an after with their seconds, the turn at what was measured in it, and is told with who, why and of what kind', async () => {
  const { store } = film('turns-one'); const id = madeClip(store, 'trip', { n: 1, long: 14, bursts: [[7.1, 9]] }); const r = await look(store, id, model(fallsAt(7))); assert.equal(r.moments, 1); const [m] = momentsIn(store, 'trip');
  assert.ok(Math.abs(m.turn.at_s - 7.1) <= 0.15 && m.turn.at_by === 'measured', JSON.stringify(m.turn)); assert.ok(m.before.from_s < m.before.to_s && m.before.to_s === m.turn.from_s && m.turn.to_s === m.after.from_s && m.after.from_s < m.after.to_s);
  assert.deepEqual([m.before.what, m.turn.what, m.after.what, m.who, m.reaction, m.kind, m.know_first], ['a man in a red hat stands on a log', 'he falls into the water', 'only the hat floats', ['man in a red hat'], 'the others laugh', 'joke', 'he said he never falls']);
  store.close();
});

test('a moment without a turn is no moment: nothing changes, the end is as the beginning, or it was so from the first picture', () => {
  const p = { from_s: 0, to_s: 4, said: [], sounds: [] }; const times = Array.from({ length: 16 }, (_, i) => 0.125 + i / 4); const of = (o) => momentFrom(JSON.stringify({ ...NO, ...o }), p, times);
  assert.equal(of({}), null); assert.equal(of({ turn: 'none', turn_from: 3, turn_to: 4 }), null); assert.equal(of({ before: 'A man walks.', after: 'The same man is still walks', turn: 'he walks', turn_from: 3, turn_to: 4 })?.turn ?? null, null, 'the same before and after');
  assert.equal(of({ after: 'they sit', turn: 'they sit down', turn_from: 1, turn_to: 1 }), null, 'nobody saw it as it was before'); assert.ok(of({ after: 'they sit', turn: 'they sit down', turn_from: 6, turn_to: 5, kind: 'ritual' })); assert.equal(of({ after: 'they sit', turn: 'they sit down', turn_from: 99, turn_to: null }), null, 'no such picture');
  const sad = { after: 'they sit', turn: 'they sit down', turn_from: 6, turn_to: 7, kind: 'sad' }; assert.equal(of(sad), null, 'nothing was measured in it and it is of no kind'); assert.equal(momentFrom(JSON.stringify({ ...NO, ...sad }), p, times, [{ at_s: 1.6, weight: 2 }]).kind, null, 'a kind there is not is none'); assert.throws(() => momentFrom('I cannot say', p, times)); assert.throws(() => momentFrom('{"what":"a man"}', p, times));
});

test('what the camera does is no moment: it is asked once more what somebody does or says, and one told before is not told again', async () => {
  for (const x of ['The camera pans to show a rainy street.', 'The view shifts to the boats', 'camera slowly tilts up', 'The camera is turned to the sea', 'The camera dips underwater, then resurfaces.']) assert.ok(cameraOnly(x), x);
  for (const x of ['She splashes water at the camera.', 'He turns to face the camera and speaks.', 'The camera falls into the water', 'The cameraman turns his head', 'A man on the boat hands over a camera']) assert.ok(!cameraOnly(x), x);
  const { store } = film('turns-camera'); const id = madeClip(store, 'trip', { n: 1, long: 12, bursts: [[6, 9]] }); const pans = { before: 'a park', turn: 'The camera pans to show the beach.', after: 'a beach', turn_from: 5, turn_to: 7, who: [], reaction: 'none', kind: 'wonder', know_first: 'none' };
  let n = 0; const m = model((t) => (n++ ? fallsAt(6)(t) : pans)); await look(store, id, m); assert.equal(m.asked.length, 2); assert.match(m.asked[1], /said before that the camera moves/); assert.doesNotMatch(m.asked[0], /said before/); assert.match(momentsIn(store, 'trip')[0].turn.what, /falls/);
  const other = madeClip(store, 'trip', { n: 2, long: 12, bursts: [[6, 9]] }); const still = model(() => pans); const r = await look(store, other, still); assert.equal(still.asked.length, 2, 'once more and no oftener'); assert.deepEqual([r.moments, r.no_answer], [0, 0]); assert.equal(movingByClip(store, 'trip').get(other).state, 'seen');
  store.close();
});

test('a sentence can bring a moment about: it is told by its seconds, never by its words', async () => {
  const { store } = film('turns-because'); const id = madeClip(store, 'trip', { n: 1, long: 12, said: [[4, 'speaker-1', 'It looks like a wet mop']] }); let by = 'A';
  const m = model((t) => ({ ...fallsAt(6)(t), before: 'they stand', turn: 'she teases him', after: 'both laugh', kind: 'none', because_of: by })); await look(store, id, m); assert.match(m.asked[0], /A\. picture \d+ to \d+: somebody says "It looks like a wet mop"/); assert.match(m.asked[0], /"because_of"/);
  const [x] = momentsIn(store, 'trip'); assert.equal(x.cause.by, 'words'); assert.ok(Math.abs(x.cause.from_s - 4) < 0.3 && x.cause.to_s > x.cause.from_s); assert.doesNotMatch(JSON.stringify(x), /mop/); assert.equal(x.kind, null, 'of no kind, but something heard brings it about');
  assert.doesNotMatch(JSON.stringify(tellTurns(store, 'trip', parseTurns(new URLSearchParams()), DEAF)), /teases|cause/);
  by = 'Q'; const two = madeClip(store, 'trip', { n: 2, long: 12, said: [[4, 'speaker-1', 'It looks like a wet mop']] }); await look(store, two, m); assert.equal(momentsIn(store, 'trip', undefined, { asset: two }).length, 0, 'a letter nothing has is no cause');
  assert.doesNotMatch(askTurn({ from_s: 0, to_s: 3, said: [], sounds: [] }, [0, 1, 2]), /because_of/); store.close();
});

test('a turn that two stretches saw is told once, by the one that saw more around it', () => {
  const m = (a, t, b) => ({ before: { from_s: a, to_s: t - 0.2 }, turn: { from_s: t - 0.2, to_s: t + 0.2, at_s: t }, after: { from_s: t + 0.2, to_s: b } }); const out = eachOnce([m(0, 7, 8), m(6, 7.1, 14), m(4, 7, 12), m(6, 12, 14)]); assert.deepEqual(out.map((x) => [x.before.from_s, x.turn.at_s]), [[4, 7], [6, 12]]);
});

test('nothing is looked at twice: asked again it does nothing, stopped it goes on where it was, and only new words have a stretch looked at anew', async () => {
  const { store } = film('turns-once'); const id = madeClip(store, 'trip', { n: 1, long: 60, bursts: [[8, 9], [30, 9], [52, 9]] }); const all = toLook(store, 'trip', id).left.length; assert.ok(all >= 3);
  const first = model(fallsAt(8)); let n = 0; const r = await look(store, id, first, { stop: () => n++ >= 1 }); assert.equal(r.looked, 1); assert.equal(movingByClip(store, 'trip').get(id).state, 'partly'); assert.equal(momentsIn(store, 'trip').length, 1);
  const then = model(fallsAt(52)); assert.equal((await look(store, id, then)).looked, all - 1); assert.equal(first.asked.length + then.asked.length, all); assert.equal(momentsIn(store, 'trip').length, 2, 'what was found before is kept'); assert.equal(movingByClip(store, 'trip').get(id).state, 'seen');
  const third = model(() => NO); assert.deepEqual(await look(store, id, third), { skipped: 'seen' }); assert.equal(third.asked.length, 0); assert.deepEqual(await leftMoving(store, 'trip'), []);
  // The very same file in another film: what is known of it is taken over, and nothing is asked.
  store.createProject(DAEMON, { id: 'other', title: 'Other' }); madeClip(store, 'other', { n: 1, long: 60, bursts: [[8, 9], [30, 9], [52, 9]] }); const there = model(() => NO); const o = await lookMoving(store, 'other', id, { file: '/made', stills: there.stills, ask: there.ask }); assert.equal(o.looked, 0); assert.equal(there.asked.length, 0); assert.equal(momentsIn(store, 'other').length, 2);
  store.close();
});

test('an answer nobody can read leaves the stretch not seen, says so, and is not asked for again and again', async () => {
  const { store } = film('turns-silent'); const id = madeClip(store, 'trip', { n: 1, long: 12, bursts: [[6, 9]] }); const m = model(() => 'I am sorry'); const r = await look(store, id, m); assert.equal(r.no_answer, m.asked.length); assert.equal(movingByClip(store, 'trip').get(id).state, 'partly'); const asked = m.asked.length;
  assert.deepEqual(await look(store, id, m), { skipped: 'seen' }); assert.equal(m.asked.length, asked); store.close();
});

test('nothing held back is shown, told, or written when it is held while the model looks', async () => {
  const { store } = film('turns-held'); const made = (n) => madeClip(store, 'trip', { n, long: 20, bursts: [[4, 9], [15, 9]] }); const [a, b, c] = [made(1), made(2), made(3)]; store.ownerHold({ asset: a, hold: [[13, 17]] }); store.ownerHold({ asset: b, hold: true });
  const m = model(fallsAt(4)); await look(store, a, m); assert.ok(m.shown.length && m.shown.every((s) => s.times.every((t) => t < 12.5 || t > 17.5))); assert.deepEqual(await look(store, b, m), { skipped: 'held' });
  const slow = model((t) => { store.ownerHold({ asset: c, hold: [[14, 16]] }); return fallsAt(4)(t); }); assert.deepEqual(await look(store, c, slow), { skipped: 'held' }); assert.equal(momentsIn(store, 'trip', undefined, { asset: c }).length, 0);
  assert.equal(momentsIn(store, 'trip').length, 1); store.ownerHold({ asset: a, hold: [[3, 5]] }); assert.equal(momentsIn(store, 'trip').length, 0); store.close();
});

test('what was told with spoken words beside it is given to nobody who may not have the words: only its seconds and its kind', async () => {
  const { store } = film('turns-words'); const id = madeClip(store, 'trip', { n: 1, long: 12, said: [[4, 'speaker-1', 'I never fall off this']], bursts: [[7, 9]] }); await look(store, id, model(fallsAt(7)));
  const heard = tellTurns(store, 'trip', parseTurns(new URLSearchParams()), HEARS); assert.match(heard.moments[0].turn.what, /falls into/); assert.match(heard.moments[0].words, /cut0:\/\/speech\/trip/); assert.match(heard.by, /look before you rely/);
  const deaf = tellTurns(store, 'trip', parseTurns(new URLSearchParams()), DEAF); assert.equal(deaf.moments.length, 1); assert.equal(deaf.moments[0].kind, 'joke'); assert.ok(deaf.moments[0].turn.at_s); assert.doesNotMatch(JSON.stringify(deaf), /never|falls|\bhat\b/); assert.match(deaf.line, /does not share/);
  assert.doesNotMatch(JSON.stringify(store.listObservations({ project: 'trip', name: 'moment.turn', full: true }).map((o) => o.class)), /D/); store.close();
});

test('the answer says how many clips were seen in motion and how many not, finds by kind and by word, and how to have the rest looked at', async () => {
  const { store } = film('turns-told'); const [a, b] = [madeClip(store, 'trip', { n: 1, long: 12, bursts: [[6, 9]] }), madeClip(store, 'trip', { n: 2, long: 12, bursts: [[6, 9]] })]; await look(store, a, model(fallsAt(6))); const ask = (q) => tellTurns(store, 'trip', parseTurns(new URLSearchParams(q)), DEAF);
  assert.match(ask('').line, /^1 moment from 2 videos: 1 seen in motion, 0 in part, 1 not yet; .*nobody knows of/); assert.match(ask('').look, /"layer": "moments"/); assert.equal(ask('kind=joke&q=hat').moments.length, 1); assert.equal(ask('kind=tender').moments.length, 0); assert.equal(ask('q=camel').moments.length, 0); assert.equal(ask(`asset=${b}`).moments.length, 0);
  for (const q of ['kind=sad', 'limit=0', 'asset=x', 'color=red']) assert.throws(() => ask(q), (e) => e.status >= 400 || !!e.fixes || /is|takes/.test(e.message), q);
  assert.throws(() => tellTurns(store, 'trip', parseTurns(new URLSearchParams('asset=a0000000000000000')), DEAF)); store.close();
});

test('the step looks at the clip with a laugh first, steps back after a clip when something else is to be done, ends when it is asked to, and goes on where it was', async () => {
  const { dir, store } = film('turns-step'); const ids = [1, 2, 3].map((n) => madeClip(store, 'trip', { n, long: 12, bursts: [[6, 9]], ...(n === 3 ? { said: [[2, 'speaker-1', 'watch this']], heard: [[6.5, 8, 'laughter', 0.9]] } : {}) }));
  const models = path.join(dir, 'models', 'qwen3-vl-8b'); let up = 0; let down = 0; let back = null; const seen = []; let last = null; let then = () => {};
  const h = createMoments({ store, dataDir: dir, dirs: { work: dir }, log() {}, localFile: (_p, id) => `/made/${id}` }, { stepBack: () => back, start: async () => { up += 1; return { url: 'http://127.0.0.1:1', stop: async () => { down += 1; } }; }, stills: async ({ file, timestamps, close, maxPx }) => { last = path.basename(file); if (seen.at(-1) !== last) seen.push(last); assert.ok(close >= 8 && maxPx === 448); return { frames: timestamps.map((t) => ({ t, path: 'none' })), cleanup: async () => {} }; }, call: async ({ numbered }) => { assert.equal(numbered, true); then(); return { text: JSON.stringify(NO) }; } });
  const run = (job) => h.moments({ project: 'trip', data: {}, ...job }); assert.equal((await run({ id: 1 })).status, 'skipped', 'the model is not here'); assert.equal(h.queue('trip'), null);
  fs.mkdirSync(models, { recursive: true }); for (const x of ['Qwen3-VL-8B-Instruct-Q4_K_M.gguf', 'mmproj-F16.gguf']) fs.writeFileSync(path.join(models, x), '');
  back = 'first'; assert.match((await run({ id: 1 })).steppedBack, /nothing else/); assert.equal(up, 0, 'the model is not even begun'); back = null;
  const job = h.queue('trip'); assert.equal(h.queue('trip').id, job.id, 'once at a time'); store.db.prepare("UPDATE main.jobs SET status = 'running' WHERE id = ?").run(job.id); then = () => { back = 'memory'; }; const r = await run({ id: job.id }); then = () => {}; assert.match(r.steppedBack, /memory/); assert.deepEqual(seen, [ids[2]], 'the one with a laugh, and no other yet'); assert.equal(up, down);
  back = null; assert.equal(h.stop('trip'), 1); assert.match((await run({ id: job.id })).note, /^0 clips/); store.db.prepare("UPDATE main.jobs SET status = 'done' WHERE id = ?").run(job.id); const done = await run({ id: 99 }); assert.match(done.note, /2 clips looked at in motion, 0 moments/); assert.deepEqual([...seen].sort(), [...ids].sort(), 'each once'); assert.equal(up, down); store.close();
});

test('the clips are looked at in the order somebody gives, without those they leave out or an agent watched, and the same asked twice is one', async () => {
  const { dir, store } = film('turns-order'); const ids = [1, 2, 3, 4].map((n) => madeClip(store, 'trip', { n, long: 12, bursts: [[6, 9]], ...(n === 3 ? { heard: [[6.5, 8, 'laughter', 0.9]] } : {}) })); const left = async (o) => (await leftMoving(store, 'trip', o)).map((x) => x.asset); const named = [ids[3], ids[2], ids[0]];
  assert.equal((await left({}))[0], ids[2], 'the one with a laugh first'); assert.equal((await left({ assets: named }))[0], ids[2]); assert.deepEqual(await left({ assets: named, inOrder: true }), named);
  assert.deepEqual((await left({ but: [ids[2], ids[0]] })).sort(), [ids[1], ids[3]].sort()); assert.equal((await left({ but: BY_AGENT })).length, 4, 'nobody watched one yet');
  // What an agent watches while it waits is left out when it goes on.
  const models = path.join(dir, 'models', 'qwen3-vl-8b'); fs.mkdirSync(models, { recursive: true }); for (const x of ['Qwen3-VL-8B-Instruct-Q4_K_M.gguf', 'mmproj-F16.gguf']) fs.writeFileSync(path.join(models, x), ''); const seen = [];
  const h = createMoments({ store, dataDir: dir, dirs: { work: dir }, log() {}, localFile: (_p, id) => `/made/${id}` }, { start: async () => ({ url: 'http://127.0.0.1:1', stop: async () => {} }), stills: async ({ file, timestamps }) => { if (seen.at(-1) !== path.basename(file)) seen.push(path.basename(file)); return { frames: timestamps.map((t) => ({ t, path: '' })), cleanup() {} }; }, call: async () => ({ text: JSON.stringify(NO) }) });
  const job = h.queue('trip', null, { but: BY_AGENT }); assert.deepEqual(job.data, { but: BY_AGENT }); store.addRangeFact({ actor: 'chat-1', type: 'agent' }, 'trip', { asset: ids[1], from_s: 0, to_s: 12, kind: 'watched', label: 'a pier', value: { how: 'stills, 4 a second', moments: 0 } });
  const given = h.queue('trip', [ids[3], ids[0]], { inOrder: true }); assert.deepEqual(given.data, { assets: [ids[3], ids[0]], few: true, in_order: true }); assert.match((await h.moments({ ...given, project: 'trip' })).note, /^2 clips looked at/); assert.deepEqual(seen, [ids[3], ids[0]]);
  store.db.prepare("UPDATE main.jobs SET status = 'done' WHERE id = ?").run(given.id); assert.match((await h.moments({ ...job, project: 'trip' })).note, /^1 clip looked at/); assert.deepEqual(seen, [ids[3], ids[0], ids[2]], 'the one an agent watched is not looked at');
  const many = Array.from({ length: 40 }, (_, i) => `a${String(i).padStart(16, '0')}`); const [one, two] = ['x', 'y'].map((end) => h.queue('trip', [...many, end])); assert.notEqual(one.id, two.id, 'two lists that begin alike'); assert.equal(h.queue('trip', ['x', ...many]).id, one.id); assert.notEqual(h.queue('trip', ['x', ...many], { inOrder: true }).id, one.id); store.close();
});

test('a few clips asked for by name go before what is made up for old clips, a whole film behind it, and both behind new footage', async () => {
  const { dir, store } = film('turns-few'); const ids = [1, 2].map((n) => madeClip(store, 'trip', { n, long: 12, bursts: [[6, 9]] })); const models = path.join(dir, 'models', 'qwen3-vl-8b'); fs.mkdirSync(models, { recursive: true }); for (const x of ['Qwen3-VL-8B-Instruct-Q4_K_M.gguf', 'mmproj-F16.gguf']) fs.writeFileSync(path.join(models, x), '');
  let up = 0; const h = createMoments({ store, dataDir: dir, dirs: { work: dir }, log() {}, localFile: (_p, id) => `/made/${id}` }, { start: async () => { up += 1; return { url: 'http://127.0.0.1:1', stop: async () => {} }; }, stills: async ({ timestamps }) => ({ frames: timestamps.map((t) => ({ t, path: '' })), cleanup() {} }), call: async () => ({ text: '{"turn":null}' }) });
  const put = (more) => store.enqueueJob({ project: 'trip', ref: ids[0], kind: 'faces-reid', ...more }); const old = put({ later: true }); const whole = h.queue('trip'); assert.equal(store.nextJob().id, old.id, 'the whole film waits');
  const few = h.queue('trip', [ids[1]]); assert.equal(store.nextJob().id, few.id); const run = (job) => h.moments({ ...job, project: 'trip' });
  assert.match((await run(whole)).steppedBack, /nothing else/); assert.equal(up, 0); assert.match((await run(few)).note, /^1 clip looked at/); assert.equal(h.queue('trip', Array.from({ length: 101 }, (_, i) => `a${i}`)).data.few, undefined, 'many are no few');
  const now = put({ ref: ids[1] }); assert.equal(store.nextJob().id, now.id); assert.match((await run(few)).steppedBack ?? 'none left', /nothing else|none left/); store.close();
});
