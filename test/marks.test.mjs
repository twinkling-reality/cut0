// The moments a person liked and turned down, read from lists an agent keeps beside the versions, and held
// against every film: which lost one, which showed one after a no, and what the agent hears once the person
// made them theirs. Every film, clip and word here is made up.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readMoments, wayOf } from '../src/work-folders/moment-lists.mjs';
import { whenOf } from '../src/work-folders/said-when.mjs';
import { alongTheLine, inOrder, lineAt, lineOver, standsIn } from '../src/marks.mjs';
import { enoughOf, holdingOf } from '../src/keeps.mjs';

const LIST = 'media\tin\tout\tsaid\nsea.mp4\t8.2\t9.6\tthe light, keep that\nboat.mov\t4.5\t6\t\n';
const tell = (r) => r && r.rows.map((x) => [x.way, x.media, x.in, x.out, x.words]);
const clip = (n) => (/\.(mp4|mov)$/.test(n) ? { rate: 25 } : null);

test('a list says which way it points in its name or in a column, and one that says neither is not read', () => {
  assert.deepEqual(tell(readMoments(LIST, 'liked')), [['liked', 'sea.mp4', 8.2, 9.6, 'the light, keep that'], ['liked', 'boat.mov', 4.5, 6, null]]);
  const ways = Object.fromEntries(['LIKED', 'moments he liked', 'keep', 'yes-list', 'favourites', 'turned-down', 'turned down moments', 'rejected', 'not liked', 'never', 'out', 'liked-v2'].map((n) => [n, readMoments(LIST, n)?.rows[0].way ?? null]));
  assert.deepEqual(ways, { LIKED: 'liked', 'moments he liked': 'liked', keep: 'liked', 'yes-list': 'liked', favourites: 'liked', 'turned-down': 'turned-down', 'turned down moments': 'turned-down', rejected: 'turned-down', 'not liked': 'turned-down', never: 'turned-down', out: 'turned-down', 'liked-v2': 'liked' });
  for (const n of ['moments', 'selects', 'no-music-clips', 'keep-the-harbour', 'liked and rejected', 'opening-v3']) assert.equal(readMoments(LIST, n), null, n);
  const both = 'clip,in,out,verdict,quote\nsea.mp4,1,2,liked,"yes, this"\nsea.mp4,5,6,no,too long\nboat.mov,3,4,,\n';
  assert.deepEqual(tell(readMoments(both, 'moments')), [['liked', 'sea.mp4', 1, 2, 'yes, this'], ['turned-down', 'sea.mp4', 5, 6, 'too long']]);
  assert.deepEqual(readMoments(both, 'moments').left_out, [3], 'a row that says nothing is left out, and said');
  assert.deepEqual(tell(readMoments('clip,in,out,rejected\nsea.mp4,1,2,yes\nsea.mp4,5,6,no\n', 'moments')), [['turned-down', 'sea.mp4', 1, 2, null]], 'not rejected is no like');
  assert.equal(wayOf(['turned', 'down']), 'turned-down');
});

test('an edit, a version and a list without times are no list of moments', () => {
  assert.equal(readMoments('media\tsrc_in\tsrc_out\trec_in\trec_out\tnote\nsea.mp4\t1\t2\t0\t24\tx\n', 'liked'), null, 'it has places in a film');
  assert.equal(readMoments('media\tin\tout\twhy\nsea.mp4\t1\t2\tx\n', 'opening-rejected', { named: { part: true } }), null, 'a cut of a part that was turned down');
  assert.ok(readMoments(LIST, 'opening-liked', { named: { part: true } }), 'with their words in it, it is a list of that part');
  assert.equal(readMoments(LIST, 'opening-v3-rejected', { named: { version: true } }), null);
  assert.equal(readMoments('media\tsaid\nsea.mp4\tnice\n', 'liked'), null);
  assert.equal(readMoments('media\tin\tout\nsea.mp4\tx\ty\nsea.mp4\tx\ty\nsea.mp4\t1\t2\n', 'liked'), null, 'mostly unreadable');
});

test('times are seconds of the clip, or frames and timecode at its rate', () => {
  assert.deepEqual(tell(readMoments('clip\tin\tout\nsea.mp4\t0:08.2\t0:09.6\nsea.mp4\t00:00:10:05\t00:00:11:00\nsea.mp4\t12\t13s\n', 'liked', { clip })).map((x) => x.slice(2, 4)), [[8.2, 9.6], [10.2, 11], [12, 13]]);
  assert.deepEqual(tell(readMoments('clip\tin_f\tout_f\nsea.mp4\t50\t75\n', 'liked', { clip })).map((x) => x.slice(2, 4)), [[2, 3]]);
});

// Lists in the shapes agents write them: a column of times beside one of words, and one of the agent's own reasons.
const TIMED = ['media\tin\tout\tsaid\tquote', 'harbour-\t8.2\t9.6\t19 Dec 23:41\tthe light on the water, that is the whole morning and it stays in', 'ferry-ar\t4.5\t6\t20 Dec 00:12\t"yes, this one"', 'market-d\t12\t13.5\t31 Dec 09:05\t', ''].join('\n');
const REASONED = ['media\tin\tout\twhy', 'harbour-\t30\t31\ttoo shaky, and the horizon is not level', 'ferry-ar\t2\t3.5\twe have seen the same door twice', ''].join('\n');

test('a column of times is no words: they come from the column that has the words, whatever stands before it', () => {
  const { rows, left_out } = readMoments(TIMED, 'LIKED');
  assert.deepEqual(left_out, []);
  assert.deepEqual(rows.map((r) => [r.words, r.quoted]), [['the light on the water, that is the whole morning and it stays in', true], ['yes, this one', true], [null, false]], 'and not the marks of a quotation twice');
  const times = (cells) => readMoments(['media\tin\tout\tsaid', ...cells.map((c, i) => `sea.mp4\t${i}\t${i + 1}\t${c}`)].join('\n'), 'liked').rows.map((r) => r.words);
  assert.deepEqual(times(['19 Dec 2026, 23:41', 'Dec 19 11:41 PM', '2026-12-19T23:41:10Z', '2026-12-19 23:41', '19.12. 23:41', '19/12/2026', '23:41', 'yesterday 14:05', 'Sat 19 Dec at 23:41']).filter(Boolean), [], 'no day and no time is ever his words');
  assert.deepEqual(times(['keep 2 of these', 'at 4 the light is best', 'may I have this one']), ['keep 2 of these', 'at 4 the light is best', 'may I have this one']);
  const both = readMoments('media,in,out,why,said,feedback,words\nsea.mp4,1,2,a,b,c,d\nsea.mp4,3,4,a,b,c,\nsea.mp4,5,6,a,b,,\nsea.mp4,7,8,a,,,\n', 'liked').rows;
  assert.deepEqual(both.map((r) => [r.words, r.quoted]), [['d', true], ['c', true], ['b', true], ['a', false]], 'the column that names words best, row by row');
});

test('what an agent noted of a moment is not in the person\'s mouth', () => {
  assert.deepEqual(readMoments(REASONED, 'TURNED-DOWN').rows.map((r) => [r.way, r.words, r.quoted]), [['turned-down', 'too shaky, and the horizon is not level', false], ['turned-down', 'we have seen the same door twice', false]]);
  for (const name of ['why', 'reason', 'note', 'comment', 'remark']) assert.equal(readMoments(`media\tin\tout\t${name}\nsea.mp4\t1\t2\tx\n`, 'liked').rows[0].quoted, false, name);
  for (const name of ['quote', 'words', 'said', 'feedback']) assert.equal(readMoments(`media\tin\tout\t${name}\nsea.mp4\t1\t2\tx\n`, 'liked').rows[0].quoted, true, name);
});

test('a time says when a moment was said: a day without a year is the newest before the list was saved', () => {
  const saved = new Date(2026, 11, 20, 1, 0).getTime();
  const local = (...x) => new Date(...x).getTime();
  const at = (cell) => whenOf(cell, saved)?.at;
  assert.equal(at('19 Dec 23:41'), local(2026, 11, 19, 23, 41));
  assert.equal(at('20 Dec 00:12'), local(2026, 11, 20, 0, 12));
  assert.equal(at('31 Dec 09:05'), local(2025, 11, 31, 9, 5), 'this year it is still to come');
  assert.equal(at('20 Dec 09:00'), saved, 'a clock that runs ahead: never after the list held it');
  assert.equal(at('Dec 19, 2026 11:41 PM'), local(2026, 11, 19, 23, 41));
  assert.equal(at('19.12. 23:41'), local(2026, 11, 19, 23, 41));
  assert.equal(at('2026-12-19T23:41:10Z'), Math.min(saved, Date.UTC(2026, 11, 19, 23, 41, 10)));
  assert.equal(at('19 Dec'), local(2026, 11, 19, 23, 59, 59, 999), 'from the end of a day without a time');
  for (const cell of ['23:41', 'yesterday 14:05', '5/6/2026', '31 Feb 2026']) assert.equal(at(cell), null, cell);
  for (const cell of ['', 'keep the boat', '12.5', '7 May the boat', 'Saturday', null]) assert.equal(whenOf(cell, saved), null, String(cell));
});

const MINUTE = 60000;
const shots = (...list) => { let at = 0; return { pieces: [], shots: list.map(([asset, a, b, speed = 1], i) => { const s = { shot: i + 1, asset, in: a, out: b, at, end: at + (b - a) / speed }; at = s.end; return s; }) }; };
const moment = (clipId, from_s, to_s) => ({ clip: clipId, from_s, to_s });

test('a moment stands in a version that shows half of it or half a second, whichever is less', () => {
  assert.deepEqual([enoughOf(moment('a', 0, 4)), enoughOf(moment('a', 0, 0.6))], [0.5, 0.3]);
  const m = moment('a', 10, 12);
  assert.deepEqual(standsIn(shots(['b', 0, 2], ['a', 9, 10.5]), m), { shot: 2, at_s: 3 }, 'from its own first frame there');
  assert.equal(standsIn(shots(['a', 9, 10.4]), m), null);
  assert.equal(standsIn(shots(['b', 10, 12]), m), null, 'another clip');
  assert.deepEqual(standsIn(shots(['a', 9, 10.3], ['a', 10.3, 10.6]), m), { shot: 1, at_s: 1 }, 'two shots that go on without a break');
  assert.equal(standsIn(shots(['a', 9, 10.3], ['b', 0, 1], ['a', 10.3, 10.6]), m), null, 'something stands between them');
  assert.deepEqual(standsIn(shots(['a', 11, 11.6, 0.5]), m), { shot: 1, at_s: 0 }, 'a slowed shot by the seconds of its clip');
  const piece = { shots: [{ shot: 1, asset: null, in: 0, out: 3, at: 0, end: 3 }, { shot: 2, asset: 'r', in: 0, out: 4, at: 3, end: 7 }], pieces: [{ at: 3, end: 7, shots: [{ shot: 1, asset: 'b', in: 0, out: 2, at: 3, end: 5 }, { shot: 2, asset: 'a', in: 10, out: 12, at: 5, end: 7 }] }] };
  assert.deepEqual(standsIn(piece, m), { shot: 2, at_s: 5 }, 'inside a rendered piece, by the shot that shows it');
  // The same of what the owner keeps, so that the page and the agent's line never differ.
  const c = { asset: 'a', in_s: 10, out_s: 12 };
  assert.deepEqual([[9, 10.5], [9, 10.4]].map(([a, b]) => holdingOf(c, [{ asset: 'a', in: a, out: b }], { least: enoughOf(m) }).state), ['kept', 'shortened']);
  assert.equal(holdingOf(c, [{ asset: 'a', in: 9, out: 10.5 }]).state, 'shortened', 'a kept shot still has to stand whole');
});

test('a moment counts only against what was made after the list held it, and a loss is named once', () => {
  const at = (id, t, ...has) => ({ id, label: id, at: t * MINUTE, film: true, has: new Map(has.map((x) => [x, {}])) });
  const two = [{ id: 'x', seen: 25 * MINUTE }, { id: 'y', seen: 25 * MINUTE }];
  const liked = alongTheLine('liked', two, [at('v1', 10, 'x', 'y'), at('v2', 20, 'x'), at('v3', 30, 'x', 'y'), at('v4', 40, 'y'), at('v5', 50, 'y'), at('v6', 60, 'x', 'y')]);
  assert.deepEqual(liked.versions.map((v) => [v.id, v.broke, v.still, v.early, v.before]), [
    ['v1', [], [], [], true], ['v2', [], [], ['y'], true], ['v3', [], [], [], false], ['v4', ['x'], ['x'], [], false], ['v5', [], ['x'], [], false], ['v6', [], [], [], false]]);
  assert.deepEqual([liked.held_since, liked.held], ['v6', 2]);
  const down = alongTheLine('turned-down', two, [at('v1', 10, 'x'), at('v2', 20), at('v3', 30, 'y'), at('v4', 40, 'y')]);
  assert.deepEqual(down.versions.map((v) => [v.broke, v.still, v.early]), [[[], [], ['x']], [[], [], []], [['y'], ['y'], []], [[], ['y'], []]]);
  assert.deepEqual([down.held_since, down.held], [null, 0], 'the newest still shows one');
  const never = alongTheLine('liked', [{ id: 'z', seen: 1 * MINUTE }, two[0]], [at('v1', 10, 'x'), at('v2', 20, 'x')]);
  assert.deepEqual([never.held_since, never.held, never.versions.flatMap((v) => [...v.still, ...v.early])], ['v1', 1, []], 'one that never was in a film was not lost');
});

test('a film saved in the minute a moment was said, or copied in one go with another, lost nothing', () => {
  const at = (id, t, has = [], more = {}) => ({ id, label: id, at: t * MINUTE, film: true, has: new Map(has.map((x) => [x, {}])), ...more });
  const said = [{ id: 'x', seen: 20 * MINUTE }];
  const broke = (...points) => alongTheLine('liked', said, points).versions.map((v) => [v.broke.length, v.early.length]);
  assert.deepEqual(broke(at('v1', 10, ['x']), at('v2', 20.9)), [[0, 0], [0, 1]], 'in the same minute, it may have been said of that very film');
  assert.deepEqual(broke(at('v1', 10, ['x']), at('v2', 21)), [[0, 0], [1, 0]]);
  // Older films copied at once have the time of the copy, and stand by their names.
  const films = inOrder([['v10', 30.2], ['v9', 30.9], ['v2', 30], ['v1', 10], ['v11', 40]].map(([name, t]) => ({ name, made: t * MINUTE })));
  assert.deepEqual(films.map((f) => [f.name, f.copied]), [['v1', false], ['v2', true], ['v9', true], ['v10', true], ['v11', false]]);
  assert.deepEqual(broke(at('v1', 10, ['x']), at('v2', 30, [], { copied: true }), at('v3', 40)), [[0, 0], [0, 1], [1, 0]], 'the next film that stands by itself is told');
});

test('what cut0 cannot tell is in no count', () => {
  const at = (id, t, has, unsure = []) => ({ id, label: id, at: t * MINUTE, film: true, has: new Map(has.map((x) => [x, {}])), unsure: new Set(unsure) });
  const moments = ['a', 'b', 'c'].map((id) => ({ id, seen: 0, now: {}, known: id !== 'c' }));
  const line = (points, of = moments) => { const l = { way: 'liked', moments: of, ...alongTheLine('liked', of.filter((m) => m.known), points) }; return lineOver(l); };
  assert.equal(line([at('v1', 1, ['a', 'b']), at('v2', 2, ['a', 'b'])]), 'All 2 in every film since you said it', 'one clip is not known');
  assert.equal(line([at('v1', 1, ['a', 'b']), at('v2', 2, ['a'], ['b']), at('v3', 3, ['a', 'b'])]), 'All 2 in every film since you said it', 'two pieces of v2 have that name');
  assert.equal(line([at('v1', 1, [])], [moments[2]]), null);
});

// What the line says at rest and at each version, of films in which some of the moments a to d stand. A bar in
// the list is where the person said it.
function says(way, films, ids = 'abcd', film = true, label = (i) => `v${i}`) {
  const bar = films.indexOf('|');
  const list = films.filter((x) => x !== '|').map((has, i) => ({ id: `f${i + 1}`, label: label(i + 1), at: (i + 1) * MINUTE, film: typeof film === 'function' ? film(i + 1) : film, has: new Map([...has].map((id) => [id, {}])) }));
  const moments = [...ids].map((id) => ({ id, seen: (bar < 0 ? 0.5 : bar + 0.5) * MINUTE, now: list.at(-1)?.has.get(id) ?? null }));
  const got = { way, moments, ...alongTheLine(way, moments, list) };
  return [lineOver(got), ...got.versions.map((_, i) => lineAt(got, i)).filter(Boolean)];
}

test('a loss that was put right is named with the film it came back in, and not hidden behind the newest', () => {
  assert.deepEqual(says('liked', ['abcd', 'abcd', 'abc', 'abc', 'abcd']), ['v3 lost 1, back in v5', 'v3 lost 1, back in v5']);
  assert.deepEqual(says('liked', ['abcd', 'abc', 'abcd', 'abcd'])[0], 'v2 lost 1, back in v3', 'one film after it came back is not enough');
  assert.deepEqual(says('turned-down', ['', 'ab', 'a', '']), ['v2 shows 2 of them, gone again in v4', 'v2 shows 2 of them, gone again in v4']);
});

test('all of them in every film since one that at least two came after', () => {
  assert.deepEqual(says('liked', ['abcd', 'ab', 'abcd', 'abcd', 'abcd']), ['All 4 in every film since v3', 'v2 lost 2, back in v3']);
  assert.equal(says('turned-down', ['', 'a', '', '', ''])[0], 'None of the 4 in any film since v3');
  assert.equal(says('liked', ['a', '', 'a', 'a', 'a'], 'a', false)[0], 'It is in every version since v3');
  assert.equal(says('turned-down', ['', 'a', '', '', ''], 'a')[0], 'In no film since v3');
});

test('with nothing ever lost, all of them in every film since they said it', () => {
  assert.deepEqual(says('liked', ['abcd', '|', 'abcd', 'abcd']), ['All 4 in every film since you said it']);
  assert.deepEqual(says('liked', ['abc', '|', 'abc', 'abc']), ['3 of 4 in every film since you said it'], 'one that never was in a film was not lost');
  assert.deepEqual(says('turned-down', ['ab', '|', '', '', '']), ['None of the 4 in any film since you said it', 'v1 shows 2 of them']);
});

test('a loss that has not come back is named by the film that lost it', () => {
  assert.deepEqual(says('liked', ['abcd', 'abcd', 'abc']), ['v3 lost 1', 'v3 lost 1']);
  assert.equal(says('liked', ['abcd', 'abc', 'abc'])[0], 'v2 lost 1, still gone in v3');
  assert.equal(says('liked', ['abcd', 'ab', 'abc'])[0], 'v2 lost 2, 1 still gone in v3');
  assert.equal(says('liked', ['abcd', 'abc', 'ab', 'abc'])[0], 'v2 lost 1, still gone in v4', 'what is still gone comes before what was lost after it');
  assert.equal(says('turned-down', ['', '', 'ab'])[0], 'v3 shows 2 of them');
  assert.equal(says('turned-down', ['', 'ab', 'a'])[0], 'v2 shows 2 of them, 1 still there in v3');
});

test('what was so before they said it is nobody\'s loss, and the line only says it', () => {
  assert.deepEqual(says('liked', ['abcd', 'ab', 'abcd', '|']), ['All 4 in v3', 'v2 does not have 2 of them']);
  assert.deepEqual(says('liked', ['abcd', 'ab', '|']), ['v2 does not have 2 of them', 'v2 does not have 2 of them']);
  assert.deepEqual(says('liked', ['abcd', 'ab', '|', 'ab', 'abcd']), ['v3 is still without 2 of them, back in v4', 'v2 does not have 2 of them', 'v3 is still without 2 of them, back in v4']);
  assert.deepEqual(says('turned-down', ['ab', '', '|']), ['None of the 4 in v2', 'v1 shows 2 of them']);
  assert.equal(says('turned-down', ['a', '', '|'], 'a')[0], 'Not in v2');
  assert.equal(says('turned-down', ['a', '|', 'a', ''], 'a')[0], 'v2 still shows 1 of them, gone again in v3');
  assert.equal(says('liked', []).length, 1);
  assert.equal(says('liked', [])[0], null);
});

test('a version is called by its short name where all of the line are called so', () => {
  assert.equal(says('liked', ['abcd', 'abcd', 'abc'], 'abcd', true, (i) => `The film v${i}`)[0], 'v3 lost 1');
  assert.equal(says('liked', ['abcd', 'abc'], 'abcd', false, (i) => `${i === 1 ? 'Day A' : 'Intro'} v1`)[0], 'Intro v1 lost 1');
  // Whole films, and after them a version of one part.
  const mixed = [(i) => i < 4, (i) => (i < 4 ? `v${i}` : 'Intro v5')];
  assert.equal(says('liked', ['abcd', 'abcd', 'abcd', 'abc'], 'abcd', ...mixed)[0], 'Intro v5 lost 1');
  assert.equal(says('liked', ['abcd', 'abcd', 'abcd', 'abcd'], 'abcd', ...mixed)[0], 'All 4 in every film since you said it');
});
