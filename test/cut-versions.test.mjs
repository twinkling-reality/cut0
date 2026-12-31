// The ways a part was tried, as the Film page lays them out (src/board/cut-versions.js): which row stands where, what each
// is called and what it is just now, how a long reason ends, and what differs in words a person hears.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cutsWords, differsWords, endsWell, inWords, layTree, namesOf, stateOf } from '../src/board/cut-versions.js';
import { heardWords, measuredWords } from '../src/board/version-words.js';

const day = (n) => new Date(Date.UTC(2026, 0, 1) + n * 3600e3).toISOString();
const NAMES = ['cut-3', 'cut-2', 'cut-1'];
const film = { id: 'film', cuts: ['cut-3'], from: 'two', first: day(30) };
const two = { id: 'two', cuts: ['cut-2'], from: null, first: day(20) };
const one = { id: 'one', cuts: ['cut-1'], from: null, first: day(10) };
const look = ({ rows, rest }) => [rows.map((r) => `${' '.repeat(r.lane)}${r.id}>${r.to ?? ''}`), rest];

test('the newest stands first whatever became of it, and what the film had is one line down to the first', () => {
  const nodes = [film, two, one,
    { id: 'quieter', cuts: [], from: 'film', first: day(31) }, { id: 'alone', cuts: [], from: 'quieter', first: day(32) }, { id: 'loud', cuts: [], from: 'quieter', first: day(33) },
    { id: 'early', cuts: [], from: 'one', first: day(12) }, { id: 'nobody says', cuts: [], from: null, first: day(22) }];
  const at = layTree(nodes);
  assert.deepEqual(at.rows.map((r) => [r.id, r.to]), [['loud', 'quieter'], ['alone', 'quieter'], ['quieter', 'film'], ['film', 'two'], ['nobody says', null], ['two', 'one'], ['early', 'one'], ['one', null]]);
  for (const id of ['film', 'two', 'one']) assert.equal(at.rows.find((r) => r.id === id).lane, 0, id);
  const order = at.rows.map((r) => r.id);
  // Chosen, in the hand, or taken by a cut since: each stays where it stood.
  const now = (change, x) => layTree(nodes.map((n) => ({ ...n, ...change[n.id] })), x).rows.map((r) => r.id);
  assert.deepEqual(now({ early: { wanted: 't1' } }), order);
  assert.deepEqual(now({}, { hand: 'early' }), order);
  assert.deepEqual(now({ film: { cuts: ['cut-3'] }, early: { cuts: ['cut-4'] } }), order);
  // Made by files that name each other in a ring, every one is there all the same.
  const ring = layTree([film, { id: 'a', cuts: [], from: 'b', first: day(31) }, { id: 'b', cuts: [], from: 'a', first: day(32) }]).rows;
  assert.deepEqual(ring.map((r) => [r.id, r.to]), [['b', 'a'], ['a', null], ['film', null]]);
});

test('a line never runs through the dot of a version it is not of', () => {
  // Tries of several versions in turns, and a try a cut took: each line keeps clear of the dots between its two ends.
  const from = [null, 0, 1, 0, 2, 1, 4, 3, 0, 5, 8, 2, 6, 9];
  const nodes = from.map((f, i) => ({ id: `n${i}`, cuts: i in { 0: 1, 4: 1, 9: 1 } ? [NAMES[2 - [0, 4, 9].indexOf(i)]] : [], from: f === null ? null : `n${f}`, first: day(i) }));
  const { rows } = layTree(nodes, { hand: 'n13', most: 20 });
  assert.deepEqual(rows.map((r) => r.id), nodes.map((n) => n.id).reverse());
  const at = (id) => rows.findIndex((r) => r.id === id);
  for (const r of rows) {
    if (r.via === null) continue;
    for (let i = at(r.id) + 1; i < at(r.to); i++) assert.notEqual(rows[i].lane, r.via, `${r.id} to ${r.to} passes ${rows[i].id}`);
  }
  assert.ok(rows.every((r) => r.lane <= 3));
});

test('of fifty the newest stand there, the one in the film, the one in hand and the chosen one among them, and ten more at a press', () => {
  const tries = Array.from({ length: 47 }, (_, i) => ({ id: `v${i}`, cuts: [], from: i ? `v${i - 1}` : null, first: day(i / 5), wanted: i === 5 ? 'x' : null }));
  const nodes = [film, two, one, ...tries];
  const at = layTree(nodes, { hand: 'v20' });
  assert.equal(at.rows.length, 8);
  assert.equal(at.rest, 42);
  const ids = at.rows.map((r) => r.id);
  for (const id of ['film', 'two', 'v20', 'v19', 'v5']) assert.ok(ids.includes(id), id);
  // One that is not shown is passed over: the line goes on to the next that is, and what differs says from which.
  const v19 = at.rows.find((r) => r.id === 'v19');
  assert.deepEqual([v19.to, v19.direct], ['v5', false]);
  let [n, seen] = [0, at];
  while (seen.rest) { const before = seen.rows.length; n += 10; seen = layTree(nodes, { hand: 'v20', more: n }); assert.equal(seen.rows.length - before, Math.min(10, 50 - before)); }
  assert.equal(new Set(seen.rows.map((r) => r.id)).size, 50);
});

test('each version has a name of its own, that stays whatever becomes of it', () => {
  const nodes = [
    { id: 'film', cuts: ['cut-3'], tried: true, called: 'nobody in it' }, { id: 'two', cuts: ['cut-2'], called: 'v43' }, { id: 'one', cuts: ['cut-1'], called: 'Ending v1', known: { label: 'Ending v1' } },
    { id: 'n', cuts: [], called: 'v43' }, { id: 's', cuts: [], called: 'Ending v2 slower', known: { label: 'Ending v2 slower' } }, { id: 'm', cuts: [], called: 'calmer', making: true },
  ];
  const names = (list, of = NAMES) => { const x = namesOf(list, 'Ending', of); return list.map((n) => x.get(n.id).name); };
  assert.deepEqual(names(nodes), ['Nobody in it', 'The second one', 'The first one', 'Version 43', 'Version 2 slower', 'Calmer']);
  // A cut later: the same names.
  assert.deepEqual(names([{ id: 'film', cuts: ['cut-4'], tried: true, called: 'quieter' }, { ...nodes[0], id: 'three' }, ...nodes.slice(1, 3)], ['cut-4', ...NAMES]), ['Quieter', 'Nobody in it', 'The second one', 'The first one']);
  const many = Array.from({ length: 23 }, (_, i) => ({ id: `n${i}`, cuts: [`c${i}`] }));
  const last = names(many, many.map((n) => n.cuts[0]).reverse());
  assert.deepEqual([last[0], last[9], last[10], last[11], last[20], last[21], last[22]], ['The first one', 'The tenth one', 'The 11th one', 'The 12th one', 'The 21st one', 'The 22nd one', 'The 23rd one']);
  assert.deepEqual([inWords({ name: 'Quieter', given: true }), inWords({ name: 'The first one', given: false }), inWords({ name: 'Version 43', given: false })], ['Quieter', 'the first one', 'version 43']);
});

test('what a version is just now is a word beside its name', () => {
  const x = { newest: 'cut-3', names: NAMES, hand: null };
  const state = (n, y = {}) => stateOf({ id: 'a', cuts: [], ...n }, { ...x, ...y });
  assert.equal(state({ cuts: ['cut-3', 'cut-2'] }), 'In the Film');
  assert.equal(state({ wanted: 't1' }), 'In the Next Cut');
  assert.equal(state({ wanted: 't1', cuts: ['cut-1'] }), 'In the Next Cut');
  assert.equal(state({ making: true }), 'Being Made');
  assert.equal(state({}), null);
  assert.equal(state({ cuts: ['cut-2', 'cut-1'] }), null);
  assert.equal(state({ cuts: ['cut-2', 'cut-1'] }, { hand: 'a' }), 'Was in cuts 1 and 2');
  assert.equal(cutsWords(['cut-3', 'cut-2', 'cut-1'], NAMES), 'In cuts 1 to 3');
  assert.equal(cutsWords(['The lake before'], ['The lake before']), 'In the lake before');
});

test('a long reason ends where a thought ends, never in dots', () => {
  const wide = (t) => t.length; // one for each letter
  const ends = (t, w = 30) => endsWell(t, w, wide);
  assert.equal(ends('Short enough.'), 'Short enough.');
  assert.equal(ends('The song steps back after the jetty, so the still water is what you hear last.'), 'The song steps back after the jetty');
  assert.equal(ends('The laughing comes last. After that nothing is said any more, by anybody.'), 'The laughing comes last. After that nothing is said any more');
  assert.equal(ends('Faster: every shot half as long to see whether the song carries it that far'), 'Faster: every shot half as long');
  assert.equal(ends('One two three four five six seven eight nine ten eleven twelve thirteen'), 'One two three four five six seven eight nine ten eleven');
});

test('what differs is said in words a person hears', () => {
  const says = (against, shots = 10) => heardWords({ shots, against: { shots: 0, duration_s: 0, new: 0, moved: 0, trimmed: 0, same_pictures: false, sound: null, ...against } });
  assert.equal(says({ same_pictures: true, sound: true, music_db: -9, fades_s: 4 }), 'Same shots. The music is much quieter and fades out at the end.');
  assert.equal(says({ same_pictures: true, sound: true, music_db: 3, clips_db: 3 }), 'Same shots. Everything is a little louder.');
  assert.equal(says({ shots: -4, duration_s: -9 }), '4 shots fewer and 9 s shorter.');
  assert.equal(says({ new: 2 }), '2 shots are different.');
  assert.equal(says({ new: 1, duration_s: 2 }), '1 shot is different. 2 s longer.');
  assert.equal(says({ duration_s: 2 }), '2 s longer.');
  assert.equal(says({ new: 10, music: { other: true } }), 'All shots are different. The song is another one.');
  assert.equal(says({ same_pictures: true, sound: true }), 'Same shots. The sound is different.');
  assert.equal(heardWords({ shots: 10, against: null }), null);
  assert.doesNotMatch(measuredWords({ shots: 3, against: { same_pictures: true, sound: true, music_db: -6 } }), /dB/);
  // From the one it came from; where that one is not under it, or nobody says which it was, by its name.
  const name = (id) => ({ film: { in: 'in the film', of: 'the film' }, v3: { in: 'version 3', of: 'version 3' } })[id];
  const n = { id: 'x', shots: 10, was: { id: 'v3', against: { shots: 1, duration_s: 0 } }, against: { shots: 2, duration_s: 38 } };
  assert.equal(differsWords(n, true, name), '1 shot more.');
  assert.equal(differsWords(n, false, name), '1 shot more than version 3.');
  assert.equal(differsWords({ ...n, was: null }, true, name), '2 shots more and 38 s longer than in the film.');
  assert.equal(differsWords({ ...n, id: 'film' }, true, name), '1 shot more than version 3.');
  const beside = (against) => differsWords({ ...n, was: null, against }, true, name);
  assert.equal(beside({ same_pictures: true, music_db: 6 }), 'Same shots as in the film. The music is louder.');
  assert.equal(beside({ new: 2, duration_s: -3 }), '2 shots are different from the film. 3 s shorter.');
  assert.equal(beside({ duration_s: -3 }), '3 s shorter than in the film.');
});
