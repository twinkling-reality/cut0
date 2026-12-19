// What the version page says of what the owner keeps, locks and asks back (src/board/kept.js), with no
// browser: which shots are gone and in which order, how much of a kept one is lost, what a version
// changes of a locked part, whether a shot was asked back, who can hear him, and why an act was
// refused. Made-up names and ids only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { branchOf, clockOf, byYou, goneOf, shorterOf, lostWords, lockBroken, worstWords, brokeWords, hisCount, askFor, receiverOf, hearerOf, waitsWords, fieldWords, backWords, refusalLine } from '../src/board/kept.js';

// A text in pieces, the ones in the fault colour in brackets.
const said = (pieces) => pieces.map((x) => (x.fault ? `[${x.text}]` : x)).join('');
const clean = (...said) => { for (const s of said) assert.doesNotMatch(String(s), /null|undefined|NaN/, String(s)); };

test('only a version cut0 keeps under an id of its own can be acted on', () => {
  assert.equal(branchOf({ branch: 'b12', id: 'x' }), 'b12');
  assert.equal(branchOf({ branch: null, id: 'b7' }), 'b7');
  for (const v of [{ branch: 'part:now' }, { id: 'wf0a1b2c3d4e5f' }, {}, null, { branch: 'b12x' }]) assert.equal(branchOf(v), null);
});

test('when: the hour today, the day with it before that, and no time said when there is none', () => {
  const now = new Date(2026, 11, 18, 23, 5);
  assert.equal(clockOf(new Date(2026, 11, 18, 9, 4).toISOString(), now), '09:04');
  assert.equal(clockOf(new Date(2026, 11, 17, 22, 58).toISOString(), now), '17 Dec 22:58');
  assert.deepEqual([null, undefined, '', 'soon'].map((t) => clockOf(t, now)), [null, null, null, null]);
  assert.equal(byYou(null), 'By you');
  // Saved again since: the read's own line after it, and nothing where the read gives none.
  const time = new Date().toISOString();
  assert.equal(byYou(time, { at: time, line: 'changed since you said this' }), `${byYou(time)}, changed since you said this`);
  assert.equal(byYou(time, {}), byYou(time));
});

test('the gone shots: kept ones first, then liked, then the rest; a kept one that is in both lists is one', () => {
  const removed = [{ shot: 2, clip: 'a' }, { shot: 4, clip: 'b', liked: true }, { shot: 8, clip: 'c' }];
  const broken = [
    { state: 'gone', check: 'q1', clip: 'c', in_s: 1, out_s: 2, stood: { version: 'b12', shot: 8 } },
    { state: 'gone', check: 'q2', clip: 'z', in_s: 3, out_s: 5, what: 'A door', stood: { version: 'b9', shot: 1 } },
    { state: 'gone', check: 'q3', clip: 'y', in_s: 0, out_s: 1, what: null, stood: null },
    { state: 'shortened', check: 'q4', shot: 3 },
  ];
  const gone = goneOf(removed, broken, ['b12', 'wf1'], (x) => !!x.liked);
  assert.deepEqual(gone.map((g) => [g.clip, g.kept?.check ?? null, g.from ?? null]), [['c', 'q1', null], ['z', 'q2', 'b9'], ['y', 'q3', null], ['b', null, null], ['a', null, null]]);
  assert.deepEqual([gone[1].shot, gone[1].source_in_s, gone[1].source_out_s, gone[1].what], [1, 3, 5, 'A door']);
  assert.deepEqual(goneOf(removed, undefined, [], () => false), removed, 'with nothing kept the list is as it was');
  assert.deepEqual([...shorterOf(broken).keys()], [3]);
  assert.equal(shorterOf(null).size, 0);
  // Gone from the version he kept it from, whose file was saved again: no other version it stood in.
  const own = goneOf([], [{ state: 'gone', check: 'q5', clip: 'c', in_s: 1, out_s: 2, stood: { version: 'b12', shot: 3, changed: true } }], [], () => false);
  assert.deepEqual([own[0].own, own[0].from], [true, null]);
});

test('how much of a kept shot is lost, and at which end', () => {
  const at = (a, z) => said(lostWords({ lost_s: a + z, lost_start_s: a, lost_end_s: z }));
  assert.deepEqual([at(0, 0.8), at(0.5, 0), at(0.5, 0.7), at(0, 0.04)], ['0.8 s [at its end]', '0.5 s [at its start]', '1.2 s [at both ends]', '0.1 s [at its end]']);
});

test('whether a version changes a locked part', () => {
  assert.equal(lockBroken({ locked: [{ changes: 0 }, { changes: 4 }] }).changes, 4);
  assert.equal(lockBroken({ locked: [{ changes: 0 }] }), null, 'a version that changes nothing');
  assert.equal(lockBroken({ locked: [{ changes: null }] }), null, 'one cut0 cannot read');
  assert.equal(lockBroken(null), null);
  assert.equal(lockBroken({ locked: [{ changes: 4, version: 'b12' }] }, 'b12'), null, 'the version it is locked as, saved again');
});

test('the film\'s one line for a version that broke something: a kept shot that went, else the lock, else one cut short', () => {
  const gone = { state: 'gone' };
  const short = { state: 'shortened' };
  const locked = [{ changes: 4 }];
  assert.deepEqual([{ broken: [gone, short], locked }, { broken: [gone, gone] }, { broken: [short], locked }, { broken: [short] }, { broken: [short, short], locked: [{ changes: 0 }] }].map((k) => brokeWords(k)[0]),
    ['A kept shot is gone', '2 kept shots are gone', 'Changes a locked part', 'A kept shot is shorter', '2 kept shots are shorter']);
  for (const none of [null, undefined, { broken: [], locked: [] }, { kept: 2, broken: [], locked: [{ changes: 0 }] }]) assert.equal(brokeWords(none), null);
});

test('an ask is for that range of that clip in that part, while it is open', () => {
  const g = { clip: 'a', source_in_s: 1.5, source_out_s: 3 };
  const ask = (o = {}, s = {}) => ({ id: 'k1', status: 'open', scene: 'p2', ...o, shot_back: { clip: 'a', in_s: 1.5, out_s: 3, ...s } });
  assert.equal(askFor([ask()], g, 'p2')?.id, 'k1');
  for (const other of [ask({ status: 'answered' }), ask({ scene: 'p3' }), ask({}, { clip: 'b' }), ask({}, { out_s: 2.5 })]) assert.equal(askFor([other], g, 'p2'), null);
  assert.equal(askFor([{ id: 'k2', status: 'open', scene: 'p2' }], g, 'p2'), null, 'an ordinary ask');
  assert.equal(askFor(null, g, 'p2'), null);
});

test('the worst of what is his in one line, and how many of a count are his: the first of his in the fault colour, no number ever', () => {
  assert.deepEqual([worstWords({ liked: 1 }), worstWords({ liked: 2 })[0], worstWords({ shorter: 1, liked: 1 })[0], worstWords({})], [['A liked shot is gone', 'Liked shot gone'], '2 liked shots are gone', 'A kept shot is shorter', null]);
  const gone = (n, kept, liked) => said(hisCount(n, { kept, liked }));
  assert.deepEqual([gone(5, 1, 1), gone(3, 0, 1), gone(3, 0, 0), gone(1, 1, 0), gone(1, 0, 1), gone(2, 2, 0), gone(4, 4, 0), gone(0, 0, 0)],
    ['5, 1 [you kept], 1 liked', '3, 1 [liked]', '3', '1, [you kept it]', '1, [you liked it]', '2, [you kept both]', '4, [you kept them all]', '']);
  const changed = (n, kept, liked, all = true) => said(hisCount(n, { kept, liked, changed: true, all }));
  assert.deepEqual([changed(3, 1, 0), changed(5, 2, 1), changed(3, 0, 1), changed(1, 0, 1), changed(1, 1, 0)], ['3, 1 [you kept is shorter]', '5, 2 [you kept are shorter], 1 liked', '3, 1 liked', '1, you liked it', '1, [you kept it]']);
  // One cut short since an older version than the one the count is against: never said to be the one.
  assert.deepEqual([changed(1, 1, 0, false), changed(0, 1, 0, false)], ['1, 1 [you kept is shorter]', '1 [you kept is shorter]']);
});

test('who hears him: the maker while it is there, the one on the part, whoever asks next, else no one', () => {
  const now = Date.parse('2026-12-18T20:00:00Z');
  const h = (n) => new Date(now - n * 3600000).toISOString();
  const lane = (name, { called = h(1), minted = h(30), live = 1, ...more } = {}) => ({ lane: name, scopes: ['read'], tokens: { live, revoked: 0, minted }, last_call: called, work: null, budget: null, ...more });
  const who = (o) => receiverOf({ project: 'film', around: ['p2', 'film'], now, nameOf: (l) => ({ 'lane-a': 'Story agent' }[l] ?? null), ...o });
  const says = (r) => [r.kind, waitsWords(r), fieldWords(r)];
  assert.deepEqual(says(who({ lane: 'lane-a', lanes: [lane('lane-a'), lane('lane-b')] })), ['maker', 'Story agent', 'Add words for Story agent']);
  // A lane with no role has no name of its own on the page.
  assert.deepEqual(says(who({ lane: 'lane-b', lanes: [lane('lane-b')] })), ['maker', 'The agent that made it', 'Add words for the agent that made it']);
  const next = ['next', 'The next chat that asks cut0', 'Add words for the next chat that asks cut0'];
  // The maker has gone: its token was taken back, ran out, or it was last seen over a day ago.
  for (const gone of [lane('lane-a', { live: 0 }), lane('lane-a', { called: h(25) })]) assert.deepEqual(says(who({ lane: 'lane-a', lanes: [gone, lane('lane-b')] })), next);
  assert.deepEqual(says(who({ lane: null, lanes: [lane('lane-b')] })), next, 'a version read from a folder has no maker to ask');
  assert.equal(who({ lanes: [lane('lane-a', { work: { project: 'film', scene: 'p2' } })] }).name, 'Story agent', 'the one on the part, by its name');
  assert.equal(who({ lanes: [lane('lane-b', { work: { project: 'film', scene: 'p2' } })] }).name, 'the agent on this part');
  assert.equal(who({ lanes: [lane('lane-b', { work: { project: 'film', scene: 'p4' } })] }).kind, 'next', 'on another part of this film');
  const none = ['none', 'No chat is connected', 'No chat is connected to this film'];
  for (const lanes of [[], null, [lane('lane-b', { called: h(40) })], [lane('lane-b', { called: null, minted: h(1) })], [lane('run-7')], [lane('lane-b', { budget: { project: 'other' } })], [lane('lane-b', { work: { project: 'other', scene: 's1' } })], [lane('lane-b', { scopes: ['post'] })]]) {
    assert.deepEqual(says(who({ lanes })), none);
  }
  // An ask already sent, the same on the film and on the version page.
  const waits = (ask, lanes) => hearerOf(ask, { root: 'film', project: 'film', lanes, now, nameOf: (l) => ({ 'lane-a': 'Story agent' }[l] ?? null) }).name;
  const on = (scene) => lane('lane-b', { work: { project: 'film', scene } });
  assert.deepEqual([waits({ scene: 'p2' }, [on('p2')]), waits({ scene: 'p2' }, [on('film')]), waits({ scene: 'p2' }, [on('p4')]), waits({}, [on('p2')]), waits({ scene: 'p2' }, [])],
    ['the agent on this part', 'the agent on this part', 'the next chat that asks cut0', 'the next chat that asks cut0', null]);
  // Sent to a chat that has gone: a shot asked back goes on to the next one, any other ask waits for it.
  assert.deepEqual([waits({ lane: 'lane-a', scene: 'p2', shot_back: {} }, [lane('lane-b')]), waits({ lane: 'lane-a', scene: 'p2' }, [lane('lane-b')]), waits({ role: 'sound' }, [lane('lane-b')])], ['the next chat that asks cut0', 'Story agent', 'the agent it was sent to']);
});

test('what is sent, and why an act was refused, in words he knows', () => {
  assert.equal(backWords({ shot: 4, from: 'First crossing', lost: 'Slower crossing' }), 'Put back shot 4 of First crossing, which Slower crossing lost.');
  assert.equal(backWords({ shot: 4, from: 'Slower crossing', lost: 'Slower crossing', own: true }), 'Put back shot 4 of Slower crossing, which it lost since I kept it.');
  const names = (id) => ({ b14: 'Slower crossing' }[id] ?? null);
  const no = (fix, line = `Refused: ${fix}`) => refusalLine({ line, problems: fix ? [{ field: 'shot', fix }] : [] }, names);
  assert.equal(no('this shot is kept already (q7).'), 'This shot is kept already.');
  assert.equal(no('b14 plays this shot already, as shot 3.'), 'Slower crossing plays this shot already, as shot 3.');
  assert.equal(no('b99 has no shot 4 that cut0 can read; it has 2.'), 'That version has no shot 4 that cut0 can read; it has 2.');
  assert.equal(refusalLine({ line: 'Nothing was changed: the passkey was not given.', problems: [] }), 'Nothing was changed: the passkey was not given.');
  assert.equal(refusalLine(new TypeError('Failed to fetch')), 'cut0 could not be reached. Nothing was changed.');
  clean(no('x'), refusalLine({}), refusalLine(null));
});
