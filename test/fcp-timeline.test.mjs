// The working copy the Final Cut steps are made on: each edit as Final Cut does it, with connected
// clips and markers anchored in their item's own time, as FCPXML has them.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Q, ratSeconds } from '../src/time.mjs';
import { Timeline, PRIMARY } from '../src/fcp/timeline.mjs';
import { placementsOf } from '../src/fcp/steps.mjs';
import { readFcpxml } from '../src/fcpxml.mjs';
import { grid, doc, clipOf, el } from './fcpxml-fixtures.mjs';

const g = grid('25');
const f = (k) => new Q(BigInt(k), 25n);
const fx = { effects: [['e2', 'Cross Dissolve', 'FxPlug:CrossDissolve']] };
const tr = (at) => el('transition', { offset: g.f(at), duration: g.f(10) }, el('filter-video', { ref: 'e2', name: 'Cross Dissolve' }));
const mark = (at) => el('marker', { start: g.f(at), duration: g.f(1), value: 'm' });
function of(text) {
  const model = readFcpxml(text);
  for (const [i, it] of model.timeline.entries()) it.id ??= `p${i}`;
  let n = 0;
  const walk = (list) => { for (const it of list) { it.id ??= `x${++n}`; walk(it.items ?? []); walk(it.connected ?? []); } };
  walk(model.timeline);
  model.markers.forEach((m, i) => { m.id = `k${i}`; m.on = m.owner.id; });
  const pl = placementsOf(model);
  const marks = model.markers.map((m) => ({ id: m.id, on: m.on, local: ratSeconds(m.tR).sub(pl.get(m.on).start) }));
  return { W: new Timeline(pl, marks), pl, ids: model.timeline.filter((x) => x.kind !== 'transition').map((x) => x.id) };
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
