// macOS's own names for what it sees and hears, in plain words: every reader says the word, two names
// with one word are one thing, what is stored stays, and a clip is found by the old name, by the new word
// and by each half of a double one.
import assert from 'node:assert/strict';
import test, { after, before } from 'node:test';
import { boardGet, mint, startTestDaemon, tool } from './helpers.mjs';
import { DAEMON, extractorActor } from '../src/store.mjs';
import { presenceOfProject } from '../src/presence.mjs';
import { rangeUri } from '../src/records.mjs';
import { LABEL_WORDS, labelKey, plainLabel, plainLabels } from '../src/board/label-words.js';

let d; let token;
const id = (i) => `a${String(i).padStart(16, '0')}`;
// What was seen in each second of a clip, and heard in it.
const CLIPS = {
  dusk: { seen: [['sunset_sunrise', 0.9], ['outdoor', 0.8]], heard: 'violin_fiddle' },
  field: { seen: [['ungulates', 0.9], ['coyote_wolf', 0.5]], heard: 'dog_bow_wow' },
  yard: { seen: [['christmas_tree', 0.7]], heard: 'dog_bark', then: 'dog_bow_wow' },
  kitchen: { seen: [['kitchen_room', 0.9], ['kitchen', 0.8], ['laundry_machine', 0.7], ['new_kind_of_thing', 0.6]], heard: 'water_tap_faucet' },
  party: { seen: [['cake', 0.9], ['cake_regular', 0.8], ['deejay', 0.7]], heard: 'speech' },
};
const NAMES = Object.keys(CLIPS);
const nameOf = (asset) => NAMES.find((_, i) => id(i + 1) === asset);

before(async () => {
  d = await startTestDaemon('label-words', { workFolders: false, claudeCode: false, fcpWatch: false });
  d.store.createProject(DAEMON, { id: 'film', title: 'Film' });
  NAMES.forEach((name, i) => {
    const asset = id(i + 1); const c = CLIPS[name];
    d.store.recordAsset(extractorActor('probe', 'probe', '1'), 'film', { id: asset, path: `/made-up/clip_${i}.mov`, type: 'video', probe: { type: 'video', bytes: 1000, width: 1920, height: 1080, duration: 4, duration_exact: '4', fps: 25, rate: '25' } });
    const run = (tool_, items) => d.store.observe(d.store.startRun(extractorActor(tool_, tool_, '1'), 'film', { asset, params: {} }), items);
    const spaces = (l) => l.map(([x]) => x.replace(/_/g, ' ')).join(' ');
    run('vision', [{ name: 'vision.frames', value: { frames: [0, 1, 2, 3].map((t) => ({ t, labels: c.seen, people: 0, faces: 0 })) } }, { name: 'vision.labels', value: { labels: c.seen }, text: spaces(c.seen) }]);
    const top = (t) => [[t >= 2 && c.then ? c.then : c.heard, 0.9]];
    run('sound', [{ name: 'sound.windows', value: { windows: [0, 1, 2, 3].map((t) => ({ t, d: 1, top: top(t), speech: 0 })) } }, { name: 'sound.labels', value: { labels: top(0) }, text: spaces(top(0)) }]);
  });
  token = await mint(d, 'cutter', ['read', 'propose']);
});
after(() => d?.stop());

test('a name is said in its word, one that is not in the list with spaces, and a word stays itself', () => {
  assert.equal(plainLabel('sunset_sunrise'), 'sunset or sunrise');
  assert.equal(plainLabel('door_slam'), 'door slam');
  assert.equal(plainLabel('a_name_macOS_adds_later'), 'a name macOS adds later');
  assert.deepEqual(plainLabels(['cake', 'cake_regular', 'sky']), ['cake', 'sky']);
  for (const [name, word] of LABEL_WORDS) {
    assert.ok(/^[A-Za-z][A-Za-z' ,-]*$/.test(word) && /^[a-z]+(_[a-z]+)*$/.test(name), `${name}: ${word}`);
    assert.notEqual(word, name.replace(/_/g, ' '), `${name} needs no line`);
    assert.equal(plainLabel(word), word);
    assert.equal(plainLabel(labelKey(name)), word, 'its capitals are kept');
  }
});

test('the owner finds a clip by the old name, the new word and each half of a double one', async () => {
  const find = async (q) => { const r = await boardGet(d, `/api/board/search?project=film&q=${encodeURIComponent(q)}`); assert.equal(r.status, 200, r.text); return r.json.groups.map((g) => [nameOf(g.asset.id), g.moments.map((m) => [m.text, ...m.marks.map(([a, b]) => m.text.slice(a, b))])]); };
  for (const q of ['sunset', 'sunrise', 'sunset sunrise', 'sunset or sunrise']) {
    const r = await find(q);
    assert.deepEqual(r.map(([n]) => n), ['dusk'], q);
    assert.equal(r[0][1][0][0], 'sunset or sunrise', 'said in the new word');
  }
  assert.deepEqual(await find('sunrise'), [['dusk', [['sunset or sunrise', 'sunrise']]]], 'what was asked for is marked in it');
  assert.deepEqual(await find('washing machine'), [['kitchen', [['washing machine', 'washing', 'machine']]]]);
  assert.deepEqual(await find('wash'), [['kitchen', [['washing machine', 'washing']]]], 'as it is typed');
  assert.deepEqual((await find('laundry')).map(([n, m]) => [n, m[0][0]]), [['kitchen', 'washing machine']], 'the old name still finds it');
  assert.deepEqual((await find('hoofed animal')).map(([n]) => n), ['field']);
  assert.deepEqual((await find('fiddle')).map(([n, m]) => [n, m[0][0]]), [['dusk', 'violin']]);
  const only = await boardGet(d, '/api/board/search?project=film&q=washing&kind=sound');
  assert.equal(only.json.assets, 0, 'a search in the sounds alone looks at no picture');
});

test('an agent finds the same by the same words', async () => {
  const seen = async (q) => { const r = await tool(d, token, 'read', { uri: `cut0://footage/film?${q}` }); assert.equal(r.status, 200, r.text.slice(0, 300)); return [...new Set(r.json.matches.map((m) => nameOf(m.asset)))].sort(); };
  for (const w of ['sunset_sunrise', 'sunset sunrise', 'sunset or sunrise', 'sunrise']) assert.deepEqual(await seen(`seen=${encodeURIComponent(w)}`), ['dusk'], w);
  assert.deepEqual(await seen('seen=washing%20machine'), ['kitchen']);
  assert.deepEqual(await seen('seen=cake%20regular'), ['party'], 'a name that shares its word with another is found by its own');
  assert.deepEqual(await seen('sound=dog%20bow%20wow'), ['field', 'yard']);
  assert.deepEqual(await seen('sound=dog%20bark'), ['field', 'yard']);
  assert.deepEqual(await seen('not_seen=hoofed&seen=coyote,cake'), ['party']);
  const facts = async (q) => (await boardGet(d, `/api/board/facts?project=film&${q}`)).json.facts.map((f) => [nameOf(f.asset), f.label]);
  assert.deepEqual(await facts('kind=sound_event&label=dog%20bow%20wow'), [['field', 'dog bark'], ['yard', 'dog bark']]);
  for (const q of ['washing machine', 'laundry machine', 'sunset or sunrise', 'running tap', 'fiddle']) assert.ok(d.store.search({ text: q, project: 'film' }).length, q);
  assert.equal(d.store.search({ text: 'washing up', project: 'film' }).length, 0, 'all the words are still asked for');
  const any = d.store.search({ text: 'is the washing machine or something in it', project: 'film', types: ['observation'], any: true });
  assert.deepEqual([...new Set(any.map((h) => nameOf(h.asset)))], ['kitchen'], 'small words ask for nothing');
});

test('what is seen is one thing where two names have one word, and a place where its word is one', () => {
  const unused = presenceOfProject(d.store, 'film').unused;
  const labels = (kind) => unused[kind].map((o) => [o.label, o.seconds]).sort();
  assert.deepEqual(labels('places'), [['kitchen', 3.5], ['outdoor', 3.5]]);
  assert.deepEqual(labels('objects'), ['Christmas tree', 'DJ', 'cake', 'coyote or wolf', 'hoofed animal', 'new kind of thing', 'sunset or sunrise', 'washing machine'].map((w) => [w, 3.5]));
});

test('the clips say it, in their label, what was seen and what was heard', async () => {
  const r = await boardGet(d, '/api/board/media?project=film');
  const of = Object.fromEntries(r.json.assets.map((a) => [nameOf(a.id), a]));
  assert.deepEqual(of.kitchen.seen.map((s) => [s.label, s.ranges]), [['kitchen', [[0, 3.5]]], ['washing machine', [[0, 3.5]]], ['new kind of thing', [[0, 3.5]]]]);
  assert.equal(of.kitchen.label_parts.where, 'kitchen');
  assert.equal(of.kitchen.label_parts.what, 'washing machine and new kind of thing');
  assert.equal(of.party.label_parts.what, 'cake and DJ');
  assert.deepEqual(of.yard.sound.top.map((s) => [s.label, s.ranges]), [['dog bark', [[0, 4]]]]);
  const range = await tool(d, token, 'read', { uri: rangeUri(id(4), '0', '2') });
  assert.deepEqual([range.json.vision.labels, range.json.sound.labels], [['kitchen', 'washing machine', 'new kind of thing'], ['running tap']], 'and an agent that reads a range');
  const kept = d.store.listObservations({ asset: id(1), project: 'film', name: 'vision.labels', full: true })[0].value;
  assert.deepEqual(kept.labels[0], ['sunset_sunrise', 0.9], 'what is stored is as macOS said it');
});
