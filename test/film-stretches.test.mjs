// What is new in a film and what is not (src/film-stretches.mjs), on films laid out by hand: every few shots another
// place, person or picture comes, but for the stretches that are planted in them.
import assert from 'node:assert/strict';
import test from 'node:test';
import { seeded } from '../src/film-shape.mjs';
import { comesBack, kindOf, newThings, nothingNew, seenTwice, STRETCH } from '../src/film-stretches.mjs';

const WORDS = ['tent', 'boat', 'fire', 'dog', 'bicycle', 'bridge', 'bread', 'train', 'snow', 'market', 'piano', 'horse', 'lamp', 'ladder', 'kite', 'well'];
// A film of so many shots of 3 to 5 seconds. Every third shot shows another thing at another place, in turn, so that each is
// away for more than a minute before it is seen again. dull: [from, to], the shots between which all of it stays at one place.
function film({ shots = 100, dull = null, seed = 1, change = {} } = {}) {
  const random = seeded(seed);
  const out = [];
  let t = 0;
  for (let k = 0; k < shots; k++) {
    const long = 3 + 2 * random();
    const at = dull && k >= dull[0] && k <= dull[1] ? Math.floor(dull[0] / 3) : Math.floor(k / 3);
    const word = WORDS[at % WORDS.length];
    out.push({
      index: k, kind: 'pic', in_s: t, out_s: t + long, clip: `c${k}`, src_in: 0, src_out: long, known: true, places: [`p${at % WORDS.length}`], people: null, someone: true,
      things: { outdoor: 0.9, [word]: 0.8 }, light: null, moves: 4 + random(), ...change[k],
    });
    t += long;
  }
  return { duration_s: t, shots: out };
}

test('the planted stretch is the longest with nothing new, from the shot after the last new one to the next', () => {
  for (let seed = 1; seed <= 20; seed++) {
    const f = film({ dull: [39, 53], seed });
    const [first, ...others] = nothingNew(f);
    assert.ok(first, `film ${seed} has it`);
    assert.ok(Math.abs(first.from_s - f.shots[39].out_s) < 0.2, `film ${seed}: from ${first.from_s}, planted from ${f.shots[39].out_s}`);
    assert.ok(Math.abs(first.to_s - f.shots[54].in_s) < 0.2, `film ${seed}: to ${first.to_s}, planted to ${f.shots[54].in_s}`);
    assert.equal(first.shots, 14);
    assert.deepEqual(first.same.places, ['p13']);
    assert.deepEqual(others, [], `film ${seed} has no other`);
  }
});

test('a film in which something new comes every few shots has no such stretch', () => {
  for (let seed = 1; seed <= 20; seed++) assert.deepEqual(nothingNew(film({ seed })), []);
});

test('each thing that can be measured ends it: a person, talk, a song, its drop, a title, another pace, another loudness', () => {
  const base = film({ dull: [39, 53] });
  const at = base.shots[46].in_s;
  const long = (f) => nothingNew(f)[0]?.long_s ?? 0;
  const all = long(base);
  const loud = { t0: 0, step: 0.5, values: Array.from({ length: Math.ceil(base.duration_s * 2) }, (_, i) => (i / 2 < at ? -30 : -18)) };
  for (const [what, more] of [
    ['a person', film({ dull: [39, 53], change: Object.fromEntries(base.shots.map((_, k) => [k, { people: [k < 46 ? 'f1' : 'f2'] }])) })],
    ['talk', { ...base, talk: [[at, at + 3]] }],
    ['a song', { ...base, songs: [{ asset: 's1', from_s: at, to_s: base.duration_s, marks: [] }] }],
    ['a drop', { ...base, songs: [{ asset: 's1', from_s: 0, to_s: base.duration_s, marks: [{ at_s: at, what: 'drop' }] }] }],
    ['a title', film({ dull: [39, 53], change: { 46: { kind: 'title' } } })],
    ['the light', film({ dull: [39, 53], change: Object.fromEntries(base.shots.map((_, k) => [k, { light: k < 46 ? 'day' : 'night' }])) })],
    ['another loudness', { ...base, loud }],
  ]) assert.ok(long(more) < all * 0.7, `${what}: ${long(more)} of ${all}`);
  const quick = film({ dull: [39, 60] });
  let t = quick.shots[46].in_s;
  for (const s of quick.shots.slice(46)) { const d = s.out_s - s.in_s; s.in_s = t; s.out_s = t += d * 0.4; }
  assert.ok(newThings({ ...quick, duration_s: t }).some((e) => e.what === 'pace' && Math.abs(e.at_s - quick.shots[46].in_s) < 6));
});

test('a shot whose clip was never looked at may show anything: nothing is said across it', () => {
  const f = film({ dull: [39, 53], change: { 46: { known: false, places: [], things: null } } });
  assert.ok(nothingNew(f).every((s) => s.to_s <= f.shots[46].in_s + 0.1 || s.from_s >= f.shots[46].out_s - 0.1));
});

test('a stretch is only where every second is of a clip that was looked at: words, black, a still, a ready-made piece and what no list names break it', () => {
  const f = film({ dull: [39, 60] });
  const at = f.shots[50];
  const from = (list) => list.map((s) => [s.from_s, s.to_s]);
  const either = (list) => { assert.ok(list.length); for (const [a, b] of from(list)) assert.ok(b <= at.in_s + 0.1 || a >= at.out_s - 0.1, `${a} to ${b} goes over ${at.in_s} to ${at.out_s}`); };
  for (const change of [{ kind: 'title' }, { kind: 'gap' }, { still: true }, { made: true }, { known: false }]) either(nothingNew({ ...f, shots: f.shots.map((s) => (s === at ? { ...s, ...change } : s)) }));
  either(nothingNew({ ...f, shots: f.shots.filter((s) => s !== at) }));
  either(nothingNew({ ...f, over: [[at.in_s, at.out_s]] }));
  // Credits after the last shot, and a film with no picture at all.
  assert.deepEqual(from(nothingNew({ ...f, duration_s: f.duration_s + 120 })), from(nothingNew(f)));
  assert.deepEqual(nothingNew({ duration_s: 300, shots: [] }), []);
});

test('two shots of the same kind of thing are alike, and what most shots have counts for little', () => {
  const { shots } = film();
  const alike = kindOf(shots);
  assert.ok(alike(shots[0], shots[1]) > 0.95);
  assert.ok(alike(shots[0], shots[9]) < 0.2, `${alike(shots[0], shots[9])}`);
  assert.equal(alike({ things: null }, shots[1]), null);
});

test('the same moment twice is found wherever it is, and one clip again nearby', () => {
  const f = film({ change: { 70: { clip: 'c10', src_in: 1, src_out: 3 }, 24: { clip: 'c20', src_in: 9, src_out: 12 }, 31: { clip: 'c30', src_in: 5, src_out: 9 } } });
  f.shots[30].src_out = 5;
  const { moments, close } = seenTwice(f);
  assert.deepEqual(moments.map((m) => m.shots), [[10, 70]]);
  assert.deepEqual(close.map((c) => c.shots), [[20, 24]], 'a clip that only goes on after a cut is not told');
});

test('what comes back after a long time away is found, and what is there all along is not', () => {
  const change = { 5: { people: ['f1'], things: { outdoor: 0.9, canoe: 0.9 } }, 90: { people: ['f1'], things: { outdoor: 0.9, canoe: 0.9 } } };
  const f = film({ shots: 100, change: Object.fromEntries(Array.from({ length: 100 }, (_, k) => [k, { places: ['p1'], people: ['f9'], things: { outdoor: 0.9 }, ...change[k] }])) });
  const back = comesBack({ ...f, names: new Map([['f1', 'Ada']]) });
  assert.deepEqual(back.map((b) => [b.what, b.name, b.first.shots, b.back.shots]), [['person', 'Ada', [5], [90]]], 'two shots tell one return');
  assert.ok(back[0].away_s > STRETCH.AWAY_S);
});

test('a song that starts again much later comes back', () => {
  const f = film({ shots: 100 });
  const back = comesBack({ ...f, shots: [], songs: [{ asset: 's1', from_s: 0, to_s: 40 }, { asset: 's2', from_s: 40, to_s: 300 }, { asset: 's1', from_s: 300, to_s: 380 }], names: new Map([['s1', 'Slow Harbour']]) });
  assert.deepEqual(back.map((b) => [b.what, b.name, b.first.from_s, b.back.from_s]), [['song', 'Slow Harbour', 0, 300]]);
});
