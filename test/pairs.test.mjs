// Pairs to look at (src/pairs.mjs): something said and what came otherwise. How many of the planted ones come back and how many of the
// false ones, and that nothing of it, not even that there is one, reaches an agent the owner has not shared the words with.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { DAEMON } from '../src/store.mjs';
import { countsIn, saysAfterAll, sentencesOf, setUpsIn } from '../src/pairs-said.mjs';
import { mint, ownerPost, startTestDaemon, tool } from './helpers.mjs';
import { clipId, madeClip } from './moments-made.mjs';
import { LEARNT, SECOND, heldAgainst, madeCases } from './pairs-made.mjs';
import { FIRST, NEXT, THIRD } from './pairs-others.mjs';

// The fewest that may come back of each.
const SETS = { learnt: [LEARNT, 14], second: [SECOND, 14], first: [FIRST, 19], next: [NEXT, 18], third: [THIRD, 15] };
let d; let token; const made = {};
before(async () => {
  d = await startTestDaemon('pairs', { workFolders: false, claudeCode: false, fcpWatch: false }); const { store } = d; let first = 1;
  for (const [project, [cases]] of Object.entries(SETS)) { store.createProject(DAEMON, { id: project, title: 'Made up' }); made[project] = madeCases(store, project, cases, { first }); first += 500; }
  store.createProject(DAEMON, { id: 'half', title: 'Made up' });
  madeClip(store, 'half', { n: 9001, at: '2024-06-01T19:30:00+02:00', said: [[1, 'speaker-1', 'hello over there']] }); madeClip(store, 'half', { n: 9002, at: '2024-06-01T19:32:00+02:00', said: [[1, 'speaker-1', 'Watch this!']], read: false });
  token = await mint(d, 'cutter', ['read']);
});
after(() => d?.stop());
const read = async (uri, status = 200) => { const r = await tool(d, token, 'read', { uri }); assert.equal(r.status, status, `${uri}: ${r.text.slice(0, 500)}`); return r.json; };
const share = (project, value) => ownerPost(d, 'setting', { project, name: 'share.speech', value });
const says = (text) => sentencesOf([{ speaker: 'speaker-1', segment_in_s: 0, segment_out_s: 3, text, words: [] }]);
const kinds = (text) => says(text).flatMap(setUpsIn).map((x) => x.kind);

test('without the words shared an agent learns neither a pair nor how many nor that there is one', async () => {
  const none = await read('cut0://pairs/half'); const many = await read('cut0://pairs/learnt'); const bare = ({ uri, project, ...r }) => r;
  assert.deepEqual(bare(many), bare(none), 'the same whatever is said'); assert.deepEqual(many.pairs, []); assert.match(many.words, /share\.speech/); assert.equal(many.total, undefined);
  assert.doesNotMatch(JSON.stringify(many), /boast|raft|a0000|"kind"/);
});

test('the planted pairs come back and none of the false ones', async (t) => {
  for (const [project, [cases, floor]] of Object.entries(SETS)) {
    await share(project, true); const r = await read(`cut0://pairs/${project}?limit=60`); const h = heldAgainst(made[project], r.pairs);
    t.diagnostic(`${project}: ${h.hits.length} of ${h.planted} planted pairs, ${h.wrong.length} wrong, of ${cases.length - h.planted} cases with none`);
    assert.deepEqual(h.wrong, [], project); assert.ok(h.hits.length >= floor, `${project} misses ${h.missed.join(', ')}`);
  }
});

test('a lead says what was said, what was measured, why, what is not known and where to look', async () => {
  const r = await read('cut0://pairs/learnt?kind=count'); assert.match(r.line, /Each is a lead.*None is a joke that was found/); assert.match(r.looked, /Looked through what is said in/);
  const p = r.pairs.find((x) => x.set_up.said === 'bend on two, jump on three'); assert.deepEqual([p.set_up.asset, p.set_up.from_s, p.set_up.by, p.pay_off.said], [clipId(1), 1, 'speaker-1', 'one[6] two[7] three[8]']);
  assert.match(p.pay_off.measured[0], /at 7\.1 s, on "two"/); assert.match(p.why, /"jump on three", and what moves most does not move on "three"/); assert.match(p.look_at, /^Not known: /); assert.match(p.apart, /^4\.\d s$/);
  const row = (await read(p.clock[0])).rows.find((x) => x.s <= 7.05 && x.s > 6.5); assert.match(row.said, /two\[7-7\.28\]/); assert.match(row.moves, /x usual/);
  const one = await read(`cut0://pairs/learnt/${p.happening.id}`); assert.deepEqual([one.total, one.pairs[0].set_up.said], [1, p.set_up.said]);
  assert.equal((await read('cut0://pairs/learnt?limit=3')).pairs.length, 3); assert.match((await read('cut0://pairs/learnt?kind=joke', 422)).problems[0].fix, /count, warning/); await read('cut0://pairs/learnt/hp0000000000', 404);
});

test('words that are not read yet are counted, and an empty answer does not say there is none', async () => {
  await share('half', true); const r = await read('cut0://pairs/half'); assert.equal(r.total, 0); assert.match(r.looked, /What is said in 1 more .*is not read yet/); assert.match(r.line, /not that there is nothing/);
});

test('a clip that was listened to and in which nobody talks is not called unread', async () => {
  const { store } = d; store.createProject(DAEMON, { id: 'calm', title: 'Made up' }); madeClip(store, 'calm', { n: 9101, at: '2024-06-01T19:30:00+02:00', said: [[1, 'speaker-1', 'hello over there']] }); madeClip(store, 'calm', { n: 9102, at: '2024-06-01T19:32:00+02:00', read: false });
  await share('calm', true); const r = await read('cut0://pairs/calm'); assert.match(r.looked, /Looked through what is said in 2 clips/); assert.doesNotMatch(r.looked, /not read yet/);
});

test('what is held back is in no pair, and taking the words back takes the pairs back', async () => {
  const of = (r, name) => r.pairs.some((p) => made.learnt.find((c) => c.name === name).ids.includes(p.set_up.asset)); const all = () => read('cut0://pairs/learnt?limit=60'); const was = await all(); const id = (name, k = 0) => made.learnt.find((c) => c.name === name).ids[k];
  for (const name of ['he touches it', 'how hard can it be', 'watch this', 'they jump on two']) assert.ok(of(was, name), name);
  await ownerPost(d, 'hold', { asset: id('he touches it'), hold: [[5.5, 7.8]] }); await ownerPost(d, 'hold', { asset: id('how hard can it be', 1), hold: true }); await ownerPost(d, 'hold', { asset: id('watch this'), hold: true });
  const now = await all(); for (const name of ['he touches it', 'how hard can it be', 'watch this']) assert.ok(!of(now, name), name); assert.ok(of(now, 'they jump on two')); assert.equal(now.total, was.total - 3);
  await share('learnt', false); assert.deepEqual((await all()).pairs, []);
});

test('words are read as English said aloud and not as pieces of text', () => {
  assert.deepEqual(kinds('Everybody jumps on three.'), ['count']); assert.deepEqual(kinds("Don't touch it."), ['warning']); assert.deepEqual(kinds('I’ll never swim in there.'), ['never']); assert.deepEqual(kinds("We've got this."), ['boast']);
  for (const x of ['We went there on two occasions.', "Don't you love it?", "Don't worry about it.", 'I have never seen that.', 'Take it easy.', 'She said do not touch it.', 'Never mind.', 'I bet it is four.', 'A watch this small is rare.', 'He is so careless.']) assert.deepEqual(kinds(x), [], x);
  assert.deepEqual(countsIn(says('one two three')).map((c) => c.beats.map(([w]) => w)), [['one', 'two', 'three']]); assert.deepEqual(countsIn(says('one of the two')), []);
  assert.ok(saysAfterAll(says('It is so cold!')[0], 'cold')); assert.ok(!saysAfterAll(says('Is it cold?')[0], 'cold')); assert.ok(!saysAfterAll(says('It is not cold.')[0], 'cold'));
});
