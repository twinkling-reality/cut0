// The working copy the Final Cut steps are made on: each edit as Final Cut does it, with connected
// clips and markers anchored in their item's own time, as FCPXML has them.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Q, ratSeconds } from '../src/time.mjs';
import { Timeline, PRIMARY } from '../src/fcp/timeline.mjs';
import { placementsOf } from '../src/fcp/steps.mjs';
import { readFcpxml } from '../src/fcpxml.mjs';
import { Refusal } from '../src/refusal.mjs';
import { grid, doc, clipOf, el } from './fcpxml-fixtures.mjs';

const g = grid('25');
const f = (k) => new Q(BigInt(k), 25n);
const fx = { effects: [['e2', 'Cross Dissolve', 'FxPlug:CrossDissolve']] };
const tr = (at) => el('transition', { offset: g.f(at), duration: g.f(10) }, el('filter-video', { ref: 'e2', name: 'Cross Dissolve' }));
const mark = (at) => el('marker', { start: g.f(at), duration: g.f(1), value: 'm' });
// A timeline from FCPXML, and the ids of its items in storyline order. work: as Timeline takes it.
function of(text, work) {
  const model = readFcpxml(text);
  for (const [i, it] of model.timeline.entries()) it.id ??= `p${i}`;
  let n = 0;
  const walk = (list) => { for (const it of list) { it.id ??= `x${++n}`; walk(it.items ?? []); walk(it.connected ?? []); } };
  walk(model.timeline);
  model.markers.forEach((m, i) => { m.id = `k${i}`; m.on = m.owner.id; });
  const pl = placementsOf(model);
  const marks = model.markers.map((m) => ({ id: m.id, on: m.on, local: ratSeconds(m.tR).sub(pl.get(m.on).start) }));
  return { W: new Timeline(pl, marks, work), pl, ids: model.timeline.filter((x) => x.kind !== 'transition').map((x) => x.id) };
}
const frames = (t) => Number(t.mul(25n));
const near = (x, y) => Math.abs(Q.of(x).sub(Q.of(y)).toNumber()) < 0.0015;

test('a connected clip hangs on its parent\'s own time: a trim of the parent\'s start keeps it on the same frame of the parent', () => {
  const { W, ids } = of(doc(g, [clipOf(g, 1, { at: 0, frames: 50 }), clipOf(g, 2, { at: 50, from: 100, frames: 80, children: [clipOf(g, 3, { at: 130, frames: 20, lane: 1 }), mark(140)] })]));
  const [kid] = W.get(ids[1]).kids;
  assert.equal(frames(W.start(kid)), 80);
  W.trimStart(ids[1], f(5));
  assert.deepEqual([frames(W.start(ids[1])), frames(W.start(kid)), frames(W.markAt('k0'))], [50, 75, 85]);
  assert.equal(frames(W.length), 125);
});

test('a start trim that takes whole frames off where its source moves less: the clip, what rides on it and what follows go by those frames', () => {
  const { W, ids } = of(doc(g, [clipOf(g, 1, { at: 0, frames: 50 }), clipOf(g, 2, { at: 50, from: 100, frames: 80, children: [clipOf(g, 3, { at: 130, frames: 20, lane: 1 }), mark(140)] }), clipOf(g, 4, { at: 130, frames: 10 })]));
  const [kid] = W.get(ids[1]).kids;
  const src = W.get(ids[1]).src;
  W.trimStart(ids[1], f(5).sub(new Q(1n, 100n)), f(5));
  assert.deepEqual([frames(W.start(ids[1])), frames(W.duration(ids[1])), frames(W.start(kid)), frames(W.markAt('k0')), frames(W.start(ids[2]))], [50, 75, 75, 85, 125]);
  assert.ok(W.get(ids[1]).src.eq(src.add(f(5)).sub(new Q(1n, 100n))));
});

test('delete ripples and takes the item\'s connected clips, markers and edge transitions; Replace with Gap keeps them on the gap', () => {
  const text = doc(g, [clipOf(g, 1, { at: 0, frames: 50 }), tr(45), clipOf(g, 2, { at: 50, frames: 50, children: [clipOf(g, 3, { at: 10, frames: 20, lane: 1 }), mark(20)] }), clipOf(g, 4, { at: 100, frames: 50 })], fx);
  const a = of(text);
  const kid = a.W.get(a.ids[1]).kids[0];
  const edges = [...a.W.trans.keys()];
  assert.equal(edges.length, 1);
  assert.deepEqual(a.W.delete(a.ids[1]).sort(), [kid, 'k0', ...edges].sort());
  assert.deepEqual([a.W.line(PRIMARY).length, frames(a.W.start(a.ids[2])), a.W.trans.size, a.W.marks.size], [2, 50, 0, 0]);
  const b = of(text);
  b.W.replaceWithGap(b.ids[1], 'gap');
  assert.deepEqual([b.W.get('gap').kind, b.W.get('gap').kids.length, frames(b.W.start(b.W.get('gap').kids[0])), b.W.trans.size], ['gap', 1, 60, 1]);
});

test('a blade gives connected clips and markers to the piece under their anchor; the transition after the clip goes with the second piece', () => {
  const { W, ids } = of(doc(g, [clipOf(g, 1, { at: 0, frames: 100, children: [clipOf(g, 3, { at: 10, frames: 20, lane: 1 }), clipOf(g, 4, { at: 70, frames: 20, lane: 1 }), mark(80)] }), tr(95), clipOf(g, 2, { at: 100, frames: 50 })], fx));
  W.blade(ids[0], f(50), ids[0], 'piece');
  assert.deepEqual([W.get(ids[0]).kids.length, W.get('piece').kids.length, W.marks.get('k0').on, frames(W.start('piece'))], [1, 1, 'piece', 50]);
  assert.equal([...W.trans.values()][0].l, 'piece');
  assert.ok(W.differences(of(doc(g, [clipOf(g, 1, { at: 0, frames: 100 })])).pl, [], near).some((d) => d.what === 'order'));
});

test('an insert at an edit point drops its transition; Connect goes to the later clip at an edit point; a moved clip connects to what is under its first frame', () => {
  const { W, ids } = of(doc(g, [clipOf(g, 1, { at: 0, frames: 50 }), tr(45), clipOf(g, 2, { at: 50, frames: 50 })], fx));
  W.connect({ id: 'c', kind: 'clip', assets: null, src: f(0), dur: f(10) }, f(50), 1);
  assert.equal(W.get('c').parent, ids[1]);
  W.move('c', f(20), 2);
  assert.deepEqual([W.get('c').parent, W.get('c').lane, frames(W.start('c'))], [ids[0], 2, 20]);
  assert.deepEqual(W.insert(PRIMARY, 1, { id: 'new', kind: 'clip', assets: null, src: f(0), dur: f(25) }).length, 1);
  assert.deepEqual([W.trans.size, frames(W.start(ids[1])), frames(W.start('c'))], [0, 75, 20]);
});

test('a drag to another place in the storyline drops the transitions on its edges; Lift from Storyline leaves a gap with the clip above it', () => {
  const a = of(doc(g, [clipOf(g, 1, { at: 0, frames: 50 }), tr(45), clipOf(g, 2, { at: 50, frames: 50 }), clipOf(g, 3, { at: 100, frames: 50 })], fx));
  a.W.moveAfter(a.ids[0], a.ids[2], PRIMARY);
  assert.deepEqual([a.W.line(PRIMARY), a.W.trans.size], [[a.ids[1], a.ids[2], a.ids[0]], 0]);
  const b = of(doc(g, [clipOf(g, 1, { at: 0, frames: 50 }), clipOf(g, 2, { at: 50, frames: 50 })]));
  b.W.lift(b.ids[1], 'gap');
  assert.deepEqual([b.W.get(b.ids[1]).parent, b.W.get(b.ids[1]).lane, frames(b.W.start(b.ids[1])), b.W.get('gap').kind], ['gap', 1, 50, 'gap']);
});

test('a version against itself has no differences; one trimmed differs in that clip\'s length and what comes after it', () => {
  const text = doc(g, [clipOf(g, 1, { at: 0, frames: 50 }), clipOf(g, 2, { at: 50, frames: 50, children: [mark(10)] })]);
  const a = of(text);
  assert.deepEqual(a.W.differences(a.pl, [], near).filter((d) => !d.what.includes('marker')), []);
  a.W.setDuration(a.ids[0], f(40));
  assert.deepEqual(a.W.differences(a.pl, [], near).filter((d) => !d.what.includes('marker')).map((d) => [d.id, d.what]), [[a.ids[0], 'length'], [a.ids[1], 'start']]);
});

test('a storyline under the id the other version gives it keeps its clips, its place and its length; an item the copy does not hold is refused', () => {
  const story = el('spine', { lane: 1, offset: g.f(10) }, clipOf(g, 2, { at: 0, frames: 20 }), clipOf(g, 3, { at: 20, frames: 30 }));
  const { W, ids } = of(doc(g, [clipOf(g, 1, { at: 0, frames: 100, children: [story] })]));
  const [st] = W.get(ids[0]).kids;
  const [a, b] = W.line(st);
  W.rename(st, 'story');
  W.rename(a, 'first');
  assert.deepEqual([W.line('story'), W.get('first').line, W.get(b).line, frames(W.start(b)), frames(W.duration('story'))], [['first', b], 'story', 'story', 30, 50]);
  assert.throws(() => W.start('nothing'), (e) => e instanceof Refusal && e.problems[0].field === 'timeline');
});

test('the copy finds what holds a stretch of a lane; a move, connect, trim or lift that puts a connected item over another there is made, and the pair is noted', () => {
  const story = el('spine', { lane: 2, offset: g.f(60) }, clipOf(g, 5, { at: 0, frames: 20 }), clipOf(g, 6, { at: 20, frames: 30 }));
  const fresh = () => of(doc(g, [clipOf(g, 1, { at: 0, frames: 100, children: [clipOf(g, 3, { at: 10, frames: 20, lane: 1 }), clipOf(g, 4, { at: 40, frames: 20, lane: 1 }), story] }), clipOf(g, 2, { at: 100, frames: 50 })]));
  const { W, ids } = fresh();
  const [a, b, st] = W.get(ids[0]).kids;
  // touching is not overlapping; a storyline holds its lane over all its clips
  assert.deepEqual([W.holding(1, f(30), f(40)), W.holding(1, f(25), f(45)).sort(), W.holding(2, f(100), f(101)), W.holding(1, f(0), f(100), [a, b])], [[], [a, b].sort(), [st], []]);
  const noted = (make) => { const x = fresh(); const [p, q] = x.W.get(x.ids[0]).kids; make(x.W, p, q, x.ids); return x.W.noted; };
  assert.deepEqual(noted((V, p) => V.move(p, f(35), 1)), [[a, b, true]]);
  assert.deepEqual(noted((V) => V.connect({ id: 'n', kind: 'clip', assets: null, src: f(0), dur: f(20) }, f(45), 1)), [['n', b, true]]);
  assert.deepEqual(noted((V, p) => V.setDuration(p, f(40))), [[a, b, true]]);
  // an edit on one of a pair that stays over each other works on the pair, and does not make it
  assert.deepEqual(noted((V, p) => { V.setDuration(p, f(40)); V.noted.length = 0; V.setDuration(p, f(45)); }), [[a, b, false]]);
  assert.deepEqual(noted((V, p, q) => V.trimStart(q, f(-20))), [[b, a, true]]);
  assert.deepEqual(noted((V, p, q, ids2) => { V.connect({ id: 'n', kind: 'clip', assets: null, src: f(0), dur: f(40) }, f(105), 1); V.lift(ids2[1], 'gap'); }), [[ids[1], 'n', true]]);
  // a move to a free stretch of the lane notes nothing
  W.move(a, f(70), 1);
  assert.deepEqual([frames(W.start(a)), W.get(a).lane, W.noted], [70, 1, []]);
});

test('two connected items share time when they share a frame or more of the project: less is a touch, at 23.976, 25 and 29.97', () => {
  for (const [rate, num, den] of [['23.976', 1001n, 24000n], ['25', 1n, 25n], ['29.97', 1001n, 30000n]]) {
    const r = grid(rate); const frame = new Q(num, den);
    // a sound clip in lane -1 that ends between frames, a frame less a millisecond, or a frame, into the next
    const at = (k) => readFcpxml(doc(r, [clipOf(r, 1, { at: 0, frames: 200, children: [clipOf(r, 2, { at: 10, frames: 50, lane: -1 }), clipOf(r, 3, { at: 60, frames: 30, lane: -1 })] })]));
    const lanes = (shift) => {
      const model = at();
      let n = 0;
      const walk = (list) => { for (const it of list) { it.id ??= `x${++n}`; walk(it.items ?? []); walk(it.connected ?? []); } };
      walk(model.timeline);
      const pl = placementsOf(model);
      const [p, q] = model.timeline[0].connected.map((x) => x.id);
      const P = pl.get(p);
      pl.set(p, { ...P, duration: P.duration.add(shift), end: P.end.add(shift) });
      const W = new Timeline(pl, [], undefined, frame);
      const s = W.start(q);
      return [W.overlaps().length, W.holding(-1, s, s.add(f(10)), [q]).length, W.over(p, q)];
    };
    const ms = new Q(1n, 1000n);
    assert.deepEqual([lanes(ms.mul(5)), lanes(frame.sub(ms)), lanes(frame), lanes(frame.add(ms))], [[0, 0, false], [0, 0, false], [1, 1, true], [1, 1, true]], rate);
  }
});

test('a lane where one long item shares time with many: a search passes over the runs that do not reach it', () => {
  const N = 2000;
  const kids = (i) => [clipOf(g, 6, { at: 50 * i + 10, from: 20 * i, frames: 20, lane: -1 }), ...(i ? [] : [clipOf(g, 5, { at: 0, frames: 50 * N, lane: -1 })])];
  const work = { left: 1e9 };
  const { W } = of(doc(g, Array.from({ length: N }, (_, i) => clipOf(g, 1 + (i % 5), { at: 50 * i, from: 50 * i, frames: 50, children: kids(i) }))), work);
  W.holding(-1, f(50 * N), f(50 * N + 1));
  const before = work.left;
  const found = Array.from({ length: 100 }, (_, i) => W.holding(-1, f(50 * (N - 100 + i) + 15), f(50 * (N - 100 + i) + 20)).length);
  const searched = before - work.left;
  assert.deepEqual([found.every((n) => n === 2), W.overlaps().length], [true, N]);
  // each looks at about one run in 64 and the run it ends in, not at every item the long one is over
  assert.ok(searched > 0 && searched < 100 * 200, `100 searches looked at ${searched} items`);
});

test('Break Apart Clip Items leaves a storyline\'s clips connected where they play, in its lane; a clip dragged from a connected storyline into the primary storyline is inserted there', () => {
  const story = () => el('spine', { lane: 2, offset: g.f(60) }, clipOf(g, 5, { at: 0, frames: 20 }), clipOf(g, 6, { at: 20, frames: 30 }));
  const a = of(doc(g, [clipOf(g, 1, { at: 0, frames: 70, children: [story()] }), clipOf(g, 2, { at: 70, frames: 50 })]));
  const [st] = a.W.get(a.ids[0]).kids;
  const [x, y] = a.W.line(st);
  a.W.breakApart(st);
  assert.deepEqual([a.W.has(st), a.W.get(x).parent, a.W.get(y).parent, a.W.get(x).lane, a.W.get(y).lane, frames(a.W.start(x)), frames(a.W.start(y))], [false, a.ids[0], a.ids[1], 2, 2, 60, 80]);
  const b = of(doc(g, [clipOf(g, 1, { at: 0, frames: 70, children: [story()] }), clipOf(g, 2, { at: 70, frames: 50 })]));
  const [st2] = b.W.get(b.ids[0]).kids;
  const [, y2] = b.W.line(st2);
  b.W.moveIn(y2, PRIMARY, 1);
  assert.deepEqual([b.W.line(PRIMARY), b.W.line(st2).length, frames(b.W.start(b.ids[1])), frames(b.W.duration(st2))], [[b.ids[0], y2, b.ids[1]], 1, 100, 20]);
});

test('an edit tried on a trial leaves the timeline as it was; the trial names the connected items it puts over each other', () => {
  const { W, ids } = of(doc(g, [clipOf(g, 1, { at: 0, frames: 50, children: [clipOf(g, 3, { at: 40, frames: 20, lane: 1 })] }), clipOf(g, 2, { at: 50, frames: 50 }), clipOf(g, 4, { at: 100, frames: 50, children: [clipOf(g, 5, { at: 0, frames: 20, lane: 1 })] })]));
  const [a] = W.get(ids[0]).kids; const [b] = W.get(ids[2]).kids;
  const t = W.trial();
  t.delete(ids[1]);
  const u = W.trial();
  u.setDuration(ids[1], f(60));
  assert.deepEqual([t.clash(), u.clash(), frames(t.start(b)), frames(u.start(b)), W.overlaps(), W.line(PRIMARY).length, frames(W.start(b))], [[a, b], null, 50, 110, [], 3, 100]);
});

test('a trial does not name two connected items that were over each other before it, and notes two that it puts over each other that may be', () => {
  // in lane -1: a long sound clip on the first clip, one inside it, and one on the third clip that a
  // delete of the second brings inside it
  const build = () => of(doc(g, [clipOf(g, 1, { at: 0, frames: 100, children: [clipOf(g, 5, { at: 0, frames: 150, lane: -1 }), clipOf(g, 6, { at: 20, frames: 10, lane: -1 })] }), clipOf(g, 2, { at: 100, frames: 50 }), clipOf(g, 3, { at: 150, frames: 50, children: [clipOf(g, 4, { at: 10, frames: 20, lane: -1 })] })]));
  const { W, ids } = build();
  const [bed, inside] = W.get(ids[0]).kids; const [late] = W.get(ids[2]).kids;
  assert.deepEqual(W.overlaps().map((p) => p.join()), [[bed, inside, -1].join()]);
  // the clip the pair hangs on gets longer: they move alike, nothing to say
  const t = W.trial(); t.setDuration(ids[0], f(120));
  // the delete moves the last one 50 frames earlier, under the long one
  const u = W.trial(); u.delete(ids[1]);
  assert.deepEqual([t.clash(), t.noted, u.clash()], [null, [], [bed, late]]);
  const V = build().W;
  V.allow([[bed, late, -1]]);
  const v = V.trial(); v.delete(ids[1]);
  assert.deepEqual([v.clash(), v.noted], [null, [[late, bed, true]]]);
  // one hung further on, which the delete also moves under the long one
  const far = of(doc(g, [clipOf(g, 1, { at: 0, frames: 100, children: [clipOf(g, 5, { at: 0, frames: 150, lane: -1 })] }), clipOf(g, 2, { at: 100, frames: 50 }), clipOf(g, 3, { at: 150, frames: 20 }), clipOf(g, 4, { at: 170, frames: 50, children: [clipOf(g, 6, { at: 0, frames: 20, lane: -1 })] })]));
  const x = far.W.trial(); x.delete(far.ids[1]);
  assert.deepEqual(x.clash(), [far.W.get(far.ids[0]).kids[0], far.W.get(far.ids[3]).kids[0]]);
});

test('an insert that moves what comes after it later brings it over a connected clip left past the end of the clip it is on', () => {
  // the first clip trimmed to 35 frames leaves its connected clip at 45 to 50, past its end; the
  // second clip's connected clip, then at 37 to 45, moves 5 frames later with the insert, over it
  const { W, ids } = of(doc(g, [clipOf(g, 1, { at: 0, frames: 50, children: [clipOf(g, 2, { at: 45, frames: 5, lane: 1 })] }), clipOf(g, 4, { at: 50, frames: 50, children: [clipOf(g, 3, { at: 2, frames: 8, lane: 1 })] }), clipOf(g, 5, { at: 100, frames: 50 })]));
  const [x] = W.get(ids[0]).kids; const [y] = W.get(ids[1]).kids;
  W.setDuration(ids[0], f(35));
  const gap = { id: 'n', kind: 'gap', assets: null, src: null, dur: f(5) };
  const t = W.trial(); t.insert(PRIMARY, 1, gap);
  assert.deepEqual([frames(W.start(y)), frames(t.start(y)), t.clash()], [37, 42, [y, x]]);
  // a pair the versions hold is noted instead
  W.allow([[x, y, 1]]);
  const v = W.trial(); v.insert(PRIMARY, 1, gap);
  assert.deepEqual([v.clash(), v.noted], [null, [[x, y, true]]]);
});

test('a lane is looked up by time: searches and an edit near one place look at the items near it, not at every connected item', () => {
  const N = 2000;
  const clips = Array.from({ length: N }, (_, i) => clipOf(g, 1 + (i % 5), { at: 50 * i, from: 50 * i, frames: 50, children: [clipOf(g, 6, { at: 50 * i + 10, from: 20 * i, frames: 20, lane: 1 })] }));
  const work = { left: 1e9 };
  const { W, ids } = of(doc(g, clips), work);
  W.holding(1, f(50 * N), f(50 * N + 1));
  const before = work.left;
  const found = Array.from({ length: 100 }, (_, i) => W.holding(1, f(50 * (N - 100 + i) + 15), f(50 * (N - 100 + i) + 20)).length);
  const searched = before - work.left;
  W.setDuration(ids[N - 50], f(40));
  const t = W.trial(); t.delete(ids[N - 40]);
  const last = [t.clash(), W.holding(1, f(50 * N - 40), f(50 * N - 30))];
  const edited = before - searched - work.left;
  assert.deepEqual([found.every((n) => n === 1), last], [true, [null, [W.get(ids[N - 1]).kids[0]]]]);
  assert.ok(searched > 0 && searched < 1000, `100 searches looked at ${searched} items`);
  assert.ok(edited > 0 && edited < 1000, `an edit, a trial and a search looked at ${edited} items`);
});
