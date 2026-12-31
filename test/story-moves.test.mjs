// What a change does to a story, what plays so that it is heard, where everything stands on the Story page
// (src/board/story-moves.js, story-path.js, story-days.js): worked out in the page, without a page.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { against, bothAt, changed, cutOtherwise, otherwise, feltIn, finder, inShort, laterOf, madeOf, partnerOf, saidOfOrder, takeOf, takeOfClip, withAndWithout } from '../src/board/story-moves.js';
import { between, doesAt, feelsOf, jobAt, jobsShown, layPath, pathOf, placeAt } from '../src/board/story-path.js';
import { byDay, dayWords, layDays, strongest } from '../src/board/story-days.js';
import { layStory } from '../src/board/story-page.js';

const m = (happening, more = {}) => ({ happening, job: null, feel: null, why: 'It is why.', technique: null, to: null, instead: [], take: null, ...more });
const ids = (list) => list.map((x) => x.happening);
const agents = () => ({ id: 'sw1', name: 'The boat', state: 'offered', from: null, changed: null, moments: [m('a', { job: 'The wish', feel: 0.1, to: 'd' }), m('b', { feel: -0.6, instead: ['x', 'y'] }), m('c', { feel: -0.8 }), m('d', { feel: 0.9 })] });
const title = (x) => x.toUpperCase();

test('the first change makes one of their own beside the agent\'s, which stays as it was; a later one goes on in it', () => {
  const s = agents();
  const one = changed([s, { ...agents(), id: 'sw2' }], 'sw1', { do: 'swap', happening: 'b', for: 'x' }, title);
  assert.deepEqual(one.stories.map((x) => x.id), ['sw1', 'new:sw1', 'sw2']);
  assert.deepEqual(ids(one.stories[0].moments), ['a', 'b', 'c', 'd']);
  assert.deepEqual([one.story.state, one.story.from, ids(one.story.moments), one.story.changed.what], ['yours', 'sw1', ['a', 'x', 'c', 'd'], ['X in place of B']]);
  // The place keeps how it goes there; why that one stood there does not hold for the other.
  assert.deepEqual([one.story.moments[1].feel, one.story.moments[1].why, one.story.moments[1].instead], [-0.6, null, ['b', 'y']]);
  const two = changed(one.stories, 'sw1', { do: 'put', happening: 'e', at: 2 }, title);
  assert.deepEqual([two.stories.length, ids(two.story.moments), two.story.changed.what], [3, ['a', 'x', 'e', 'c', 'd'], ['X in place of B', 'E put in']]);
  // What was tied to the one that went is tied to the one that came.
  assert.equal(changed([s], 'sw1', { do: 'swap', happening: 'd', for: 'x' }, title).story.moments[0].to, 'x');
});

test('moved, taken out, another clip, and what is said of a place; what changes nothing makes no story', () => {
  const s = agents();
  const did = (what) => changed([s], 'sw1', what, title).story;
  assert.deepEqual(ids(did({ do: 'move', happening: 'd', at: 0 }).moments), ['d', 'a', 'b', 'c']);
  assert.deepEqual(ids(did({ do: 'out', happening: 'b' }).moments), ['a', 'c', 'd']);
  assert.deepEqual(did({ do: 'take', happening: 'b', take: { asset: 'q', in_s: 1, out_s: 2 } }).moments[1].take, { asset: 'q', in_s: 1, out_s: 2 });
  const higher = did({ do: 'set', happening: 'b', feel: 0.3 });
  assert.deepEqual([higher.moments[1].feel, higher.moments[1].why, higher.changed.what], [0.3, 'It is why.', ['B goes better']]);
  assert.deepEqual(did({ do: 'set', happening: 'b', job: 'The turn' }).changed.what, ['B: The turn']);
  for (const what of [{ do: 'move', happening: 'a', at: 0 }, { do: 'put', happening: 'a', at: 2 }, { do: 'out', happening: 'z' }, { do: 'swap', happening: 'a', for: 'b' }, { do: 'set', happening: 'b', feel: -0.6 }]) assert.equal(did(what), null, JSON.stringify(what));
});

test('a place that was changed is found in both: what stands there now, and what the agent had there', () => {
  const was = agents().moments;
  const after = (...steps) => steps.reduce((s, what) => changed([s], s.id, what).story, agents()).moments;
  const both = (mine, id) => { const b = bothAt(mine, was, id); return b && [ids(b.mine), ids(b.was)]; };
  assert.deepEqual(both(after({ do: 'swap', happening: 'b', for: 'x' }), 'x'), [['a', 'x', 'c'], ['a', 'b', 'c']]);
  assert.deepEqual(both(after({ do: 'put', happening: 'x', at: 2 }), 'x'), [['b', 'x', 'c'], ['b', 'c']]);
  assert.deepEqual(both(after({ do: 'out', happening: 'c' }), 'c'), [['b', 'd'], ['b', 'c', 'd']], 'one that is out stands where it stood');
  assert.deepEqual(both(after({ do: 'move', happening: 'd', at: 0 }), 'd'), [['d', 'a'], ['c', 'd']]);
  assert.deepEqual(both(after({ do: 'put', happening: 'x', at: 0 }, { do: 'put', happening: 'y', at: 1 }), 'x'), [['x', 'y'], ['a']], 'at the beginning: up to the first that both have');
  assert.deepEqual(both(after({ do: 'take', happening: 'b', take: { asset: 'q', in_s: 0, out_s: 1 } }), 'b'), [['a', 'b', 'c'], ['a', 'b', 'c']]);
  assert.equal(both(after({ do: 'swap', happening: 'd', for: 'x' }), 'a'), null, 'nothing is different here');
  assert.equal(both(was, 'nowhere'), null);
});

test('a technique is two places with it, and without it the later of them after what else came before', () => {
  const list = agents().moments;
  const two = (one, other) => { const x = withAndWithout(list, list[one], list[other]); return [ids(x.with), x.without && ids(x.without)]; };
  assert.deepEqual(two(3, 0), [['a', 'd'], ['c', 'd']]);
  assert.deepEqual(two(0, 3), [['a', 'd'], ['c', 'd']], 'from either of the two');
  assert.deepEqual(two(2, 1), [['b', 'c'], ['a', 'c']]);
  assert.deepEqual(two(1, 0), [['a', 'b'], ['b']], 'with nothing else before it, it stands alone');
  const alone = withAndWithout(list, list[2], undefined);
  assert.deepEqual([ids(alone.with), alone.without], [['c'], null]);
  assert.equal(partnerOf(list, 'a').happening, 'd');
  assert.equal(partnerOf(list, 'd').happening, 'a', 'also from the end that says nothing of it');
  const like = [m('a', { technique: { id: 'contrast' } }), m('b'), m('c', { technique: { id: 'contrast' } }), m('d', { technique: { id: 'contrast' } })];
  assert.equal(partnerOf(like, 'a').happening, 'c', 'else the nearest that does the same');
  assert.equal(partnerOf(like, 'b'), null);
});

test('a story says what it leaves out of what they keep, and what it plays of what they turned down', () => {
  const list = [m('a'), m('b', { take: { asset: 'q', in_s: 0, out_s: 2 } })];
  const kept = new Map([['a', [{}]], ['z', [{}]]]);
  const plays = (x) => x.take;
  assert.deepEqual(against(list, { kept, down: new Map() }, plays), { out: ['z'], in: [] });
  const down = (x) => against(list, { kept: new Map(), down: new Map([['b', [x]]]) }, plays).in;
  assert.deepEqual([down({ asset: 'q', in_s: 1, out_s: 5 }), down({ asset: 'q', in_s: 3, out_s: 5 }), down({ asset: 'r', in_s: 0, out_s: 5 })], [['b'], [], []], 'other seconds of it, or another clip, are not what they turned down');
});

test('which seconds play for one: those taken here, else its best; of a clip, around where it is seen what happens', () => {
  const x = { best: { asset: 'q', in_s: 1, out_s: 4 } };
  assert.equal(takeOf(x), x.best);
  assert.deepEqual(takeOf(x, { take: { asset: 'r' } }), { asset: 'r' });
  assert.deepEqual(takeOfClip({ asset: 'q', s: 20, at_s: 10 }), { asset: 'q', in_s: 7.75, out_s: 12.25 });
  assert.deepEqual(takeOfClip({ asset: 'q', s: 20, at_s: 19.5 }), { asset: 'q', in_s: 15.5, out_s: 20 });
  assert.deepEqual(takeOfClip({ asset: 'q', s: 2, at_s: null }), { asset: 'q', in_s: 0, out_s: 2 });
});

test('a place among those that can be seen is a place among all of them', () => {
  const all = [m('a'), m('gone'), m('b'), m('c')];
  const seen = all.filter((x) => x.happening !== 'gone');
  assert.deepEqual([0, 1, 2, 3].map((at) => laterOf(all, seen, at)), [0, 2, 3, 4]);
});

test('a search finds by every word at its beginning, in what is known of a happening and its clips, and without accents', () => {
  const list = [{ id: '1', title: 'The dog finds the ball', clips: [{ what: 'She digs', words: ['Café'] }], who: [{ name: 'Teo', looks: 'in orange' }] }, { id: '2', title: 'Hotdogs', clips: [] }];
  const find = finder(list);
  const got = (t) => find(t) && [...find(t)];
  assert.deepEqual([got('dog'), got('DOG ba'), got('cafe'), got('teo'), got('dog cat'), got('  ')], [['1'], ['1'], ['1'], ['1'], [], null]);
});

test('well is high and wrong is low on one scale, few begin at the left, and nobody said is between the two beside it', () => {
  assert.deepEqual(feelsOf([m('a'), m('b', { feel: 0.4 }), m('c'), m('d', { feel: -0.4 }), m('e')]), [0.2, 0.4, 0, -0.4, -0.2]);
  // One of theirs that they lowered lowers itself, and not the whole story.
  assert.deepEqual(feelsOf([m('a', { feel: -0.75 }), m('b'), m('c')]), [-0.75, -0.5, -0.25]);
  assert.deepEqual(feelsOf([m('a'), m('b')]), [0, 0]);
  const lay = layPath([m('a', { feel: 0.5 }), m('b', { feel: 0 }), m('c', { feel: -0.5 })], 1300, 300, 0.5);
  assert.ok(lay.at[0].y < lay.at[1].y && lay.at[1].y < lay.at[2].y);
  assert.equal(lay.at[1].y, lay.zero);
  assert.ok(lay.at[2].x < 700, 'three do not stand over the whole of it');
  // A height says how well it goes, and back.
  for (const f of [0.5, 0.25, 0, -0.5]) assert.equal(lay.feel(lay.y(f)), f);
  assert.deepEqual([lay.feel(-1000), lay.feel(1000)], [0.5, -0.5]);
  const many = layPath(Array.from({ length: 30 }, (_, i) => m(`h${i}`)), 1000, 260);
  assert.ok(many.at.at(-1).x + many.pw / 2 <= 1000 && many.at[0].x - many.pw / 2 >= 0 && many.pw >= 26);
});

test('what cut0 measured of an order is told with what the places are for, and what they moved behind what it sets up first', () => {
  const s = { state: 'yours', moments: [m('b', { job: 'It goes wrong' }), m('c'), m('d', { job: 'It runs' }), m('a', { job: 'The wish' })], measured: [
    { places: [1, 3], line: 'Places 1 to 3 go about equally well, one after the other.' }, { places: [1, 2], line: 'Places 1 and 2 go about equally well, one after the other.' }, { places: [4, 3], line: 'Place 4 sets up place 3, and stands after it now.' }] };
  assert.deepEqual(saidOfOrder(s, title), ['\u201cThe wish\u201d sets up \u201cIt runs\u201d, and stands after it now.', '\u201cIt goes wrong\u201d to \u201cIt runs\u201d go about equally well, one after the other.']);
  assert.deepEqual(saidOfOrder({ ...s, state: 'offered' }, title), ['\u201cThe wish\u201d sets up \u201cIt runs\u201d, and stands after it now.'], 'of what an agent offers only what does not hold together');
  assert.deepEqual(saidOfOrder({ moments: [] }, title), []);
  // It was of the order before: a change takes it away until cut0 has measured again.
  assert.deepEqual(changed([{ ...s, id: 'sw9' }], 'sw9', { do: 'out', happening: 'c' }, title).story.measured, []);
});

test('two places that belong together say it once, and a picture moved step by step is one move', () => {
  const s = { state: 'yours', moments: [m('d', { job: 'It runs' }), m('a', { job: 'The wish' })], measured: [{ places: [1, 2], line: 'Place 1 answers place 2, and stands before it now.' }, { places: [2, 1], line: 'Place 2 sets up place 1, and stands after it now.' }] };
  assert.deepEqual(saidOfOrder(s, title), ['\u201cIt runs\u201d answers \u201cThe wish\u201d, and stands before it now.']);
  assert.deepEqual(inShort(['The boat moved from place 1 to place 2', 'The boat moved from place 2 to place 3', 'The ferry taken out', 'The boat moved from place 3 to place 2', 'The boat moved']), ['The boat moved', 'The ferry taken out', 'The boat moved']);
  assert.deepEqual(inShort(['The boat moved from place 1 to place 2', 'The boat moved from place 2 to place 1']), [], 'back where it stood');
  assert.deepEqual(inShort(['said of The boat: goes wrong (-0.4)', 'said of The ferry: neither goes well nor wrong (0)']), ['said of The boat: goes wrong', 'said of The ferry: neither goes well nor wrong']);
  assert.deepEqual(inShort(['The cake put in', 'The cake moved from place 9 to place 4', 'The cake: “Still a party”', 'The ferry put in', 'The boat moved from place 1 to place 2', 'The ferry taken out']), ['The cake put in', 'The cake: “Still a party”', 'The boat moved'], 'put in and moved was put in; put in and taken out is neither');
  assert.deepEqual(inShort(null), []);
  const of = (...ids) => ({ moments: ids.map((happening) => ({ happening })) });
  assert.deepEqual([otherwise(of('a', 'b', 'c'), of('a', 'd', 'c')), otherwise(of('a', 'b', 'c'), of('b', 'a', 'c')).moved], [{ out: ['b'], in: ['d'], moved: false }, true], 'what one has not of the other, and besides');
});

test('a story is made once the newest cut was made of it, whatever others are in the same order, until it is another one', () => {
  const at = '2026-06-20T12:00:00Z';
  const cut = (more = {}) => ({ id: 'cut-3', name: 'cut-3', state: 'in the film', by: { kind: 'cut', time: at }, laid_from: 'sw1', moments: agents().moments.map((x) => ({ ...x, take: { asset: `clip-${x.happening}` } })), ...more });
  const is = (...stories) => { const r = madeOf(stories); return r && [r.story.id, r.stays]; };
  const twin = { ...agents(), id: 'sw2' };
  assert.deepEqual(is(twin, agents(), cut()), ['sw1', true]);
  assert.equal(is(twin, agents(), cut({ laid_from: undefined })), null, 'the same order alone says nothing');
  assert.equal(is(twin, cut()), null, 'the story it was made of is gone');
  // Something could not be laid: it is that story all the same.
  assert.deepEqual(is(agents(), cut({ moments: cut().moments.slice(1) })), ['sw1', true]);
  const theirs = (what, time) => ({ ...agents(), state: 'yours', moments: what, changed: { what: ['x'], ...(time ? { steps: [{ time }] } : {}) } });
  const other = [...agents().moments].reverse();
  assert.deepEqual(is(theirs(other, '2026-06-20T11:00:00Z'), cut()), ['sw1', true], 'changed before it was cut');
  assert.deepEqual(is(theirs(other, '2026-06-20T13:00:00Z'), cut()), ['sw1', false], 'changed since');
  assert.deepEqual(is(theirs(other), cut()), ['sw1', false], 'changed this moment');
  assert.deepEqual(is(theirs(agents().moments, '2026-06-20T13:00:00Z'), cut()), ['sw1', true], 'and back again');
  assert.deepEqual(is(theirs(agents().moments.map((x, i) => (i ? x : { ...x, take: { asset: 'another' } })), '2026-06-20T13:00:00Z'), cut()), ['sw1', false], 'another clip since');
});

test('a cut that went on is that story as long as most of it is, and says what it has not and has besides', () => {
  const cut = (...list) => ({ id: 'cut-3', name: 'cut-3', state: 'in the film', laid_from: 'sw1', by: { kind: 'cut', time: '2026-06-20T12:00:00Z' }, moments: list.map((x) => m(x)) });
  const is = (...list) => { const r = madeOf([agents(), cut(...list)]); return [r.same, r.stays, ...Object.values(cutOtherwise(r)).map((x) => x.join(''))]; };
  assert.deepEqual(is('a', 'b', 'c', 'd'), [true, true, '', '']);
  assert.deepEqual(is('a', 'b', 'd'), [false, true, 'c', ''], 'one of it is not in the cut');
  assert.deepEqual(is('d', 'a', 'x', 'c', 'b'), [false, true, '', 'x']);
  assert.deepEqual(is('a', 'x', 'y', 'z', 'q'), [false, false, 'bcd', 'xyzq'], 'one part of it is left in another film');
  assert.deepEqual(is('a', 'x', 'b', 'y', 'c', 'z', 'd', 'q'), [false, false, '', 'xyzq'], 'half of the cut is of something else');
});

test('what a place does for a story by where it stands has a word, and one on the way has none', () => {
  const words = (...feels) => feels.map((feel, i, all) => doesAt(all.map((f, k) => m(`h${k}`, { feel: f })), i)?.word ?? null);
  assert.deepEqual(words(0.2, 0.5, -0.3, -0.8, 0.1, 0.9, 0.2), ['Opening', null, 'Turning Point', 'Low Point', null, 'Climax', 'Last Image']);
  assert.deepEqual(words(null, null, null), ['Opening', null, 'Last Image'], 'nobody said how it goes');
  assert.deepEqual([words(0.3), words(0.3, -0.3), words(0, -0.4, 0), words(0, 0.4, 0)], [['Opening'], ['Opening', 'Last Image'], ['Opening', 'Low Point', 'Last Image'], ['Opening', 'Climax', 'Last Image']]);
  // Short enough for the field, and one sentence or two.
  for (let i = 0; i < 7; i++) { const d = doesAt([0.2, 0.5, -0.3, -0.8, 0.1, 0.9, 0.2].map((f, k) => m(`h${k}`, { feel: f })), i); if (d) assert.ok(d.word.length <= 16 && d.line.length <= 80, d.line); }
});

test('a place nobody spoke of stands as high as the same thing does in another story, by an agent\'s word before theirs', () => {
  const felt = feltIn([{ state: 'yours', moments: [m('b', { feel: 1 }), m('z', { feel: 0.3 }), m('n')] }, agents(), { state: 'in the film', moments: [m('a', { feel: -1 }), m('n')] }]);
  assert.deepEqual([...felt].sort(), [['a', 0.1], ['b', -0.6], ['c', -0.8], ['d', 0.9], ['z', 0.3]]);
  assert.deepEqual([...feltIn(null)], []);
});

test('the line goes through every picture, and the point that goes along it is on it', () => {
  const pts = [{ x: 0, y: 10 }, { x: 100, y: 50 }];
  assert.equal(pathOf(pts), 'M0.0 10.0C50.0 10.0 50.0 50.0 100.0 50.0');
  assert.deepEqual([between(...pts, 0), between(...pts, 1), between(...pts, 0.5)], [pts[0], pts[1], { x: 50, y: 30 }]);
  // One carried along takes the place it is nearest to.
  assert.deepEqual([-5, 49, 51, 149, 900].map((x) => placeAt(x, [0, 100, 200])), [0, 0, 1, 1, 2]);
});

test('a job that would lie over another or over a picture is left out, never that of the one in hand', () => {
  const at = Array.from({ length: 8 }, (_, i) => ({ x: 40 + i * 50, y: 100 }));
  const wide = at.map(() => 120);
  const got = Object.keys(jobsShown({ at, pw: 40, ph: 30 }, wide, 3)).map(Number);
  assert.ok(got.includes(3));
  for (const a of got) for (const b of got) if (a < b) assert.ok(jobAt(at[b].x, 120, Infinity) - jobAt(at[a].x, 120, Infinity) >= 120, `${a} and ${b}`);
  assert.equal(jobAt(10, 100, 500), 58);
  assert.equal(jobAt(495, 100, 500), 442);
});

test('the days in their order, what has no date last, and of a day that does not fit the strongest in their own order', () => {
  const days = byDay([{ id: '3', day: '2026-06-02', from: '2026-06-02T09:00' }, { id: 'n', day: null }, { id: '2', day: '2026-06-01', from: '2026-06-01T12:00' }, { id: '1', day: '2026-06-01', from: '2026-06-01T08:00' }]);
  assert.deepEqual(days.map((d) => [d.day, d.list.map((x) => x.id).join()]), [['2026-06-01', '1,2'], ['2026-06-02', '3'], ['', 'n']]);
  assert.deepEqual([dayWords('2026-06-01'), dayWords('2026-06-01', true), dayWords(null)], ['Mon 1 Jun', '1 Jun 26', 'No Date']);
  assert.deepEqual(strongest([5, 1, 9, 7], 2, (x) => x), [9, 7]);
});

test('as large as the box lets them be, all of them open; more than fit, a row for each day', () => {
  const few = layDays([4, 6, 3], 640, 320);
  assert.deepEqual([few.folded, few.cw > 90], [false, true]);
  const lots = layDays(Array(14).fill(18), 640, 900);
  assert.equal(lots.folded, true);
  assert.ok(lots.cols >= 6 && 14 * (lots.ch + 8) - 8 <= 900);
  // A few more than fit: the pictures are a little smaller, and nearly all of them are there.
  const five = [7, 10, 7, 10, 8];
  const near = layDays(five, 600, 290);
  assert.ok(near.folded && five.reduce((s, n) => s + (n > near.cols ? near.cols - 1 : n), 0) >= 32, JSON.stringify(near));
  assert.deepEqual(layDays([20], 370, 0, true).cols, 4);
});

test('nothing on the page stands on another thing or outside the window, at any size from 1000 to 1900', () => {
  for (const [w, h] of [[1000, 640], [1000, 720], [1211, 908], [1380, 800], [1600, 900], [1900, 1080]]) {
    for (const how of [{}, { own: true }, { bare: true }, { plays: true }, { plays: true, own: true }]) {
      const lay = layStory(w, h, how);
      const boxes = Object.entries({ names: lay.names, card: lay.card, pool: lay.pool, side: lay.side, ...(how.own ? { own: lay.own } : {}) }).filter(([k]) => !(how.bare && k === 'names'));
      for (const [k, b] of boxes) assert.ok(b.x >= 0 && b.y >= 0 && b.w > 60 && b.h > 20 && b.x + b.w <= w && b.y + b.h <= h, `${k} at ${w}x${h} ${JSON.stringify(how)}: ${JSON.stringify(b)}`);
      for (const [i, [ka, a]] of boxes.entries()) for (const [kb, b] of boxes.slice(i + 1)) assert.ok(a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y, `${ka} on ${kb} at ${w}x${h} ${JSON.stringify(how)}`);
    }
  }
});
