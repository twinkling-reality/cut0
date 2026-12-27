// What counts as a way somebody wants things (learned-ways.mjs), and what they said, did and changed it is read from
// (learned-seen.mjs): often enough, in more than one cut, of shots that have something in common, and not what an agent did.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { leaningsOf } from '../src/leaning.mjs';
import { occasionsOf, signsOf, wordsNamed } from '../src/learned-seen.mjs';
import { offered, waysOf } from '../src/learned-ways.mjs';
import { cutOf, faceAt, facesFilm } from './faces-longer.mjs';
import { clipId } from './list-film.mjs';
import { extractorActor } from '../src/store.mjs';
import { youSaid } from '../src/learned.mjs';

let n = 0;
// Said of a shot of the cut `cut`; signs: what is in it.
const said = (cut, dir, signs = {}, more = {}) => ({ id: `t${++n}`, event: n, how: 'said', by: 'person', time: `2026-01-0${cut}T01:${String(n % 60).padStart(2, '0')}:00.000Z`, cut: `v${cut}`, nth: cut - 1, key: `clip ${n}`, axis: 'long', dir, of: 'here', name: null, text: 'made up', signs: { face: false, people: false, ...signs }, words: new Set(), then: 1, ...more });
const FACE = { face: true, people: true };
// A film of ten shots in which two have a face.
const cuts = [1, 2, 3, 4, 5].map((k) => ({ name: `v${k}`, time: `2026-01-0${k}T00:00:00.000Z`, long: 20, shots: Array.from({ length: 10 }, (_, i) => ({ index: i + 1, long: 2, at_s: i * 2, signs: { face: i < 2, people: i < 2 } })) }));
const ways = (list, o) => waysOf({ list: list.sort((a, b) => (a.time < b.time ? -1 : 1)), cuts }, o);
const keys = (list, o) => ways(list, o).map((w) => w.key);

test('a way is said in three places and two cuts at the least, and not against the last two they said', () => {
  assert.deepEqual(keys([said(1, 1, FACE), said(1, 1, FACE), said(1, 1, FACE)]), [], 'one sitting');
  assert.deepEqual(keys([said(1, 1, FACE), said(2, 1, FACE)]), [], 'twice');
  assert.deepEqual(keys([said(1, 1, FACE, { key: 'a 1' }), said(2, 1, FACE, { key: 'a 1' }), said(3, 1, FACE, { key: 'a 1' })]), [], 'the same shot said three times');
  const three = [said(1, 1, FACE), said(1, 1, FACE), said(2, 1, FACE)];
  assert.deepEqual(keys(three), ['long:here:more:face']);
  assert.ok(offered(ways(three)[0]));
  const twelve = () => [1, 2, 3, 4].flatMap((cut) => [said(cut, 1), said(cut, 1, FACE), said(cut, 1)]);
  assert.deepEqual(keys([...twelve(), said(5, -1)]), ['long:here:more'], 'once the other way after twelve times');
  assert.deepEqual(keys([...twelve(), said(5, -1), said(5, -1, FACE)]), [], 'the newest two are the other way, however often it was said before');
});

test('what the shots have in common is said only where it is not common, and one thing here and one there is none', () => {
  // All they said was of all kinds of shots: it holds for all.
  assert.deepEqual(keys([said(1, -1), said(1, -1, FACE), said(2, -1), said(3, -1), said(3, -1, FACE)]), ['long:here:less']);
  // Faces longer, all else shorter: the one that is clear is said, and of the rest nothing yet, as most shots are like that.
  assert.deepEqual(keys([said(1, 1, FACE), said(1, -1), said(2, 1, FACE), said(2, -1), said(3, 1, FACE), said(3, -1), said(4, 1, FACE), said(4, -1)]), ['long:here:more:face']);
  assert.deepEqual(keys([said(1, 1), said(1, -1, FACE), said(2, 1, FACE), said(3, -1), said(4, 1), said(4, -1, FACE)]), []);
});

test('a word of theirs names a thing where it stands as one, in more than one sentence of theirs, and of a shot', () => {
  const named = (text) => [...wordsNamed(text, leaningsOf(text)[0])];
  for (const [text, words] of [['longer on the kids please', ['kid']], ['kids too short', ['kid']], ['Lena is too short here', ['lena']], ['too long, the harbour again', ['harbour']],
    ['I wanted to see more of that, it is gone too quickly', []], ['make it lighter, too dark', []], ['this drags', []], ['trim this a bit', []]]) assert.deepEqual(named(text), words, text);
  const of = (texts, more) => texts.map((text, i) => said(i + 1, 1, i % 2 ? FACE : {}, { text, words: new Set(['kid']), ...more }));
  // Faces or none, and all else they said is of other things: it is about the kids.
  const other = [said(1, -1), said(2, -1, FACE), said(3, -1)];
  assert.deepEqual(keys([...of(['longer on the kids', 'the kids are gone too fast, longer', 'kids too short', 'more time with the kids']), ...other]).filter((k) => k.includes(':more')), ['long:here:more:word-kid']);
  assert.deepEqual(keys([...of(['the kids are too short', 'The kids are too short!', 'the kids are too short', 'the kids are too short']), ...other]).filter((k) => k.includes(':more')), [], 'one sentence again and again');
  assert.ok(!keys(of(['the kids do not hear it', 'louder, the kids speak', 'kids too quiet', 'the kids again'], { axis: 'loud', of: 'voice' })).some((k) => k.includes('kid')), 'of a sound it says why');
});

test('four of one thing with nothing against them are a way, and are none yet of somebody who says much of many things', () => {
  const four = () => [1, 2, 3, 4].map((cut) => said(cut, -1, {}, { axis: 'loud', of: 'song' }));
  const much = (axis) => [1, 2, 3, 4].map((cut) => said(cut, cut % 2 ? 1 : -1, {}, { axis }));
  assert.deepEqual(keys(four()), ['loud:song:less']);
  assert.deepEqual(keys([...four(), ...['bright', 'fast', 'close', 'warm'].flatMap(much)]), []);
});

test('somebody who turned round is taken at their newest word', () => {
  const l = [said(1, 1), said(1, 1, FACE), said(2, 1), said(3, -1), said(3, -1, FACE), said(4, -1), said(4, -1, FACE), said(5, -1), said(5, -1, FACE)];
  assert.deepEqual(keys(l), ['long:here:less']);
  assert.deepEqual(keys(l, { until: Date.parse('2026-01-03T00:00:00.000Z'), least: 1.7 }), ['long:here:more'], 'and before it, at the one before');
});

test('a shot is thrown out for what is in it, and never for where it stands', () => {
  const out = (cut, signs) => said(cut, -1, { ...signs, 'in lake': true, begins: true }, { axis: 'in' });
  assert.deepEqual(keys([out(1, {}), out(1, FACE), out(2, {}), out(3, FACE), out(4, {})]), []);
  assert.deepEqual(keys([out(1, FACE), out(1, FACE), out(2, FACE), out(3, FACE)]), ['in:here:less:face']);
});

test('what an agent changed from one cut to the next is counted apart, and is never told to the person as theirs', (t) => {
  const f = facesFilm(t);
  for (let k = 1; k <= 4; k++) {
    const film = cutOf(0); for (const p of Object.values(film)) p.shots[1][2] = p.shots[1][1] + 1 + 0.7 * k;
    f.send(`v${k}`, film);
  }
  const seen = occasionsOf(f.store, f.project);
  assert.equal(seen.list.length, 12); // nine shots made longer, and the film three times
  assert.ok(seen.list.every((o) => o.how === 'changed' && o.by === 'agent'));
  assert.deepEqual(waysOf(seen), []);
  assert.deepEqual(waysOf(seen, { changed: 'all' }).map((w) => w.key), ['long:here:more:face']);
});

test('what they say of a shot is read with what is in that shot; the last they say of it holds; an answer to cut0 is no new wish', (t) => {
  const f = facesFilm(t); f.send('v1', cutOf(1));
  f.relay({ text: 'The picture I had you take out: I miss it after all. Put it back where it was.', verdict: 'note', t: 0.5, version: 'v1' });
  f.relay({ text: 'too short', verdict: 'note', t: faceAt(0), version: 'v1' });
  f.store.addPrecedent({ actor: 'relayed', type: 'agent', relayed_by: 'lead', of_suggestion: true }, f.project, { kind: 'note', scope: 'item', text: 'no, longer please', words_kind: 'verbatim', question: 'Q', origin: 'suggestion:long:here:less' });
  const l = occasionsOf(f.store, f.project).list.map((o) => [o.axis, o.dir, o.signs.face]);
  assert.deepEqual(l, [['in', 1, false], ['long', 1, true]]);
});

test('what an agent may not see is not among it', (t) => {
  const f = facesFilm(t); f.send('v1', cutOf(1));
  f.relay({ text: 'too short', verdict: 'note', t: faceAt(0), version: 'v1', class: 'P' }, { text: 'too short', verdict: 'note', t: faceAt(1), version: 'v1' });
  const clip = occasionsOf(f.store, f.project).list.at(-1).clip;
  const reader = { owner: false, seen: (_p, c) => c !== 'P', speechSeen: () => false, shown: (r) => r.asset !== clip };
  assert.equal(occasionsOf(f.store, f.project).list.length, 2);
  assert.deepEqual(occasionsOf(f.store, f.project, { reader }).list, []);
  assert.deepEqual(occasionsOf(f.store, f.project, { reader: { ...reader, shown: () => true } }).list.map((o) => o.private), [false]);
});

test('three shots that share one of the many things seen in them are told of and not asked about, a fourth is', () => {
  const lamp = (cut) => said(cut, 1, { 'seen lamp': true });
  const three = [lamp(1), lamp(1), lamp(2)];
  assert.deepEqual(ways(three).map((w) => [w.key, offered(w)]), [['long:here:more:seen-lamp', false]]);
  assert.deepEqual(ways([...three, lamp(3)]).map((w) => [w.key, offered(w)]), [['long:here:more:seen-lamp', true]]);
});

test('somebody speaks in a shot where the newest reading of its clip hears it, and where they are heard with no word written down it is not known', (t) => {
  const { store } = facesFilm(t); const speech = extractorActor('speech', 'apple', 'test');
  const read = (c, list) => store.observe(store.startRun(speech, 'made', { asset: clipId(c) }), list.map(([a, b]) => ({ name: 'speech.text', about: { asset: clipId(c), in: a, out: b }, class: 'P', value: { text: 'made up' } })));
  const heard = (c, spans) => store.observe(store.startRun(extractorActor('sound', 'apple', 'test'), 'made', { asset: clipId(c) }), [{ name: 'sound.windows', about: { asset: clipId(c) }, value: { windows: [] } }, { name: 'sound.speech', about: { asset: clipId(c) }, value: { spans } }]);
  const speaks = (c) => signsOf(store, 'made')(clipId(c), 0, 10).speech ?? null;
  assert.equal(speaks('a'), null, 'nobody listened');
  // Two seconds of ten, however often the clip is read.
  read('a', [[0, 2]]); assert.equal(speaks('a'), false);
  read('a', [[0, 2]]); assert.equal(speaks('a'), false, 'read again');
  read('b', [[0, 9]]); assert.equal(speaks('b'), true);
  read('b', [[20, 22]]); assert.equal(speaks('b'), false, 'heard elsewhere since');
  heard('c', [[0, 10]]); assert.equal(speaks('c'), null, 'heard, and no word of it');
  heard('d', []); assert.equal(speaks('d'), false);
});

test('a thing seen in every shot that was looked at is not what a few of them have in common, though most were not looked at yet', () => {
  const lamp = { face: false, people: false, 'seen lamp': true };
  const film = (looked) => cuts.map((c) => ({ ...c, shots: c.shots.map((s, i) => ({ ...s, signs: i < looked ? lamp : { photo: false, opening: false } })) }));
  const list = [1, 1, 2, 3].map((cut) => said(cut, 1, lamp));
  for (const looked of [10, 3]) assert.deepEqual(waysOf({ list, cuts: film(looked) }).map((w) => w.key), ['long:here:more'], `${looked} of 10 looked at`);
});

test('what was the other way is said once: how often, or that it was so before', () => {
  const other = (cut) => said(cut, -1, {}, { key: 'clip x' });
  const line = (list) => youSaid(ways(list)[0]).replace(/^[^.]*\. ?/, '');
  const more = (...at) => at.map((cut) => said(cut, 1));
  assert.equal(line([...more(1, 1, 3, 3, 4, 4, 5, 5, 5), other(2), other(3)]), 'Once it was the other way.', 'of one shot, twice');
  assert.equal(line([other(1), other(2), ...more(2, 3, 3, 4, 4, 5, 5, 5)]), 'Before that it was the other way.');
  assert.equal(line(more(1, 2, 3, 4)), '');
});

test('where those shots have two things in common, either could be meant: it is told, and is no rule to ask them about yet', () => {
  const film = cuts.map((c) => ({ ...c, shots: c.shots.map((s, i) => ({ ...s, signs: { ...s.signs, speech: i < 2 } })) }));
  const of = (list) => waysOf({ list, cuts: film }).map((w) => [w.key, offered(w)]);
  const both = () => [1, 1, 2, 3].map((cut) => said(cut, 1, { ...FACE, speech: true }));
  assert.deepEqual(of(both()), [['long:here:more:face', false]]);
  // The one without the other: now it is clear which.
  assert.deepEqual(of([...both(), said(4, 1, { ...FACE, speech: false }), said(5, 1, { ...FACE, speech: false })]), [['long:here:more:face', true]]);
});
