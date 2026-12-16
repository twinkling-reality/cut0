// Changes between two versions of a Final Cut project: synthetic cases for each rule.
import test from 'node:test';
import assert from 'node:assert/strict';
import { diffProjects, MAX_DIFF_ITEMS } from '../src/fcp/diff.mjs';

const clip = (id, start, duration, extra = {}) => ({ kind: 'clip', id, lane: 0, start, tc: `t${start}`, duration, sourceStart: 0,
  startR: `${Math.round(start * 1000)}/1000s`, durationR: `${Math.round(duration * 1000)}/1000s`, sourceStartR: '0s', ...extra });
const project = (timeline, extra = {}) => ({ id: 'P', name: 'project-1', modDate: 'x', durationTC: 'x', timeline, markers: [], ...extra });

test('a trim with a ripple is one trim step; the rippled clip is only shifted', () => {
  const a = project([clip('a', 0, 2), clip('b', 2, 3)]);
  const b = project([clip('a', 0, 1, { durationR: '1s' }), clip('b', 1, 3)]);
  const d = diffProjects(a, b);
  assert.deepEqual(d.steps.map((s) => [s.step, s.action, s.id]), [['clip.trimmed', 'c2pa.trimmed', 'a']]);
  assert.equal(d.shifted, 1);
});

test('a reorder is a move, not a delete and add', () => {
  const a = project([clip('a', 0, 1), clip('b', 1, 1), clip('c', 2, 1)]);
  const b = project([clip('b', 0, 1), clip('c', 1, 1), clip('a', 2, 1)]);
  const d = diffProjects(a, b);
  assert.deepEqual(d.steps.map((s) => [s.step, s.id, s.why]), [['item.moved', 'a', 'new place in its storyline']]);
});

test('same length, new in-point is a slip; a new id in the same place is a replacement', () => {
  const a = project([clip('a', 0, 1, { sourceStart: 5, sourceStartR: '5s' })]);
  const b = project([clip('z', 0, 1, { sourceStart: 9, sourceStartR: '9s' })]);
  const d = diffProjects(a, b);
  assert.deepEqual(d.steps.map((s) => s.step), ['clip.replaced', 'clip.slipped']);
  assert.equal(d.steps[0].replaces, 'a');
});

test('a new item in a removed one\'s place is a replacement: on the same frame of the same parent, or of the new parent that replaces its own or the gap Replace with Gap leaves of it', () => {
  const kid = (id, start) => clip(id, start, 1, { lane: 1 });
  const of = (a, b, id) => diffProjects(a, b).steps.filter((s) => s.id === id).map((s) => [s.step, s.replaces]);
  // the parent starts 1 s later in its source and 2 s later in the timeline: the new clip is on the same frame of it
  const a = project([clip('p', 0, 10, { connected: [kid('a', 4)] })]);
  const b = project([clip('p', 2, 9, { sourceStart: 1, sourceStartR: '1s', connected: [kid('z', 5)] })]);
  assert.deepEqual(of(a, b, 'z'), [['clip.replaced', 'a']]);
  // the parent replaced by another clip in its place: the new clip on the same frame of that one replaces the old
  const c = project([clip('p', 0, 10, { connected: [kid('a', 4)] })]);
  const d = project([clip('q', 0, 10, { sourceStart: 3, sourceStartR: '3s', connected: [kid('z', 4)] })]);
  assert.deepEqual(of(c, d, 'z'), [['clip.replaced', 'a']]);
  // a new parent that replaces nothing, or a parent that went, does not pair: Final Cut deletes the
  // old with its parent or by itself, and the new one is added
  const e = project([clip('p', 0, 10, { connected: [kid('a', 0)] }), clip('q', 10, 10)]);
  const f = project([clip('p', 0, 10), clip('q', 10, 10), clip('r', 20, 8, { connected: [kid('z', 20)] })]);
  assert.deepEqual(of(e, f, 'z'), [['clip.added', undefined]]);
  const g = project([clip('p', 0, 10, { connected: [kid('a', 4)] }), clip('q', 10, 10)]);
  const h = project([clip('q', 0, 10, { connected: [kid('z', 4)] })]);
  assert.deepEqual(of(g, h, 'z'), [['clip.added', undefined]]);
  // Replace with Gap attaches a clip's connected items to the gap: the gap of its start and length is its heir
  const gap = (id, start, duration, extra = {}) => ({ ...clip(id, start, duration, extra), kind: 'gap', sourceStart: undefined, sourceStartR: undefined });
  assert.deepEqual(of(g, project([gap('v', 0, 10, { connected: [kid('z', 4)] }), clip('q', 10, 10)]), 'z'), [['clip.replaced', 'a']]);
  // a gap of another length, or one somewhere else, is not one Replace with Gap leaves
  assert.deepEqual(of(g, project([gap('v', 0, 8, { connected: [kid('z', 4)] }), clip('q', 8, 10)]), 'z'), [['clip.added', undefined]]);
  assert.deepEqual(of(g, project([clip('q', 0, 10), gap('v', 10, 10, { connected: [kid('z', 14)] })]), 'z'), [['clip.added', undefined]]);
});

test('Position X shows inspector pixels from the stored frame size', () => {
  const fx = (x) => [{ effect: 'Transform', params: [{ param: 'Transform/Position/X', value: x }] }];
  const a = project([clip('a', 0, 1, { adjusted: fx(-22.3148) })], { frameSize: [1440, 1080] });
  const b = project([clip('a', 0, 1, { adjusted: fx(11.875) })], { frameSize: [1440, 1080] });
  const [s] = diffProjects(a, b).steps;
  assert.equal(s.step, 'parameter.changed');
  assert.equal(s.action, 'c2pa.orientation');
  assert.deepEqual(s.display, { from: -241, to: 128.25 });
  const unknown = diffProjects({ ...a, frameSize: null }, { ...b, frameSize: null }).steps[0];
  assert.equal(unknown.display, undefined, 'no pixels when the frame height is unknown');
});

// ---------- two FCPXML versions: the same engine, after matching their items ----------

test('two FCPXML versions: trims, a blade, a removal, a reorder and a new clip, by the library diff engine', async () => {
  const { diffFcpxml } = await import('../src/fcp/diff.mjs');
  const { grid, doc, clipOf } = await import('./fcpxml-fixtures.mjs');
  const g = grid('25');
  const before = doc(g, [clipOf(g, 1, { at: 0, frames: 100 }), clipOf(g, 2, { at: 100, frames: 50 }), clipOf(g, 3, { at: 150, frames: 50 }), clipOf(g, 4, { at: 200, frames: 50 })]);
  const after = doc(g, [
    clipOf(g, 1, { at: 0, frames: 40 }), clipOf(g, 1, { at: 40, from: 40, frames: 60 }), // clip 1 cut in two at frame 40
    clipOf(g, 4, { at: 100, frames: 50 }), clipOf(g, 2, { at: 150, from: 10, frames: 40 }), // clip 4 moved before clip 2, whose start is trimmed
    clipOf(g, 5, { at: 190, frames: 25 }), // clip 3 removed, clip 5 added
  ]);
  const { diff } = diffFcpxml(before, after);
  const steps = diff.steps.map((s) => [s.step, s.tc, s.assets?.[0] ?? null]);
  assert.deepEqual(steps.filter(([k]) => k !== 'item.moved').sort(), [
    // clip 1 keeps its identity in the piece that holds most of its source
    ['clip.added', '00:00:00:00', 'media-1'], ['clip.added', '00:00:07:15', 'media-5'], ['clip.removed', '00:00:06:00', null], ['clip.trimmed', '00:00:01:15', null], ['clip.trimmed', '00:00:06:00', null],
  ].sort());
  assert.equal(diff.steps.filter((s) => s.step === 'item.moved').length, 1, 'one of clips 2 and 4 moved');
});

test('FCPXML matching: new resource ids and orders, transitions by what they join, titles by template and text', async () => {
  const { diffFcpxml } = await import('../src/fcp/diff.mjs');
  const { grid, doc, clipOf, el } = await import('./fcpxml-fixtures.mjs');
  const g = grid('29.97');
  const title = (words, at) => el('title', { ref: 'e1', lane: 1, offset: g.f(at), duration: g.f(30) }, el('text', {}, el('text-style', {}, words)));
  const before = doc(g, [
    clipOf(g, 1, { at: 0, frames: 60, children: [title('Hello', 10)] }),
    el('transition', { name: 'Cross Dissolve', offset: g.f(45), duration: g.f(30) }, el('filter-video', { ref: 'e2', name: 'Cross Dissolve' })),
    clipOf(g, 2, { at: 60, frames: 60 }),
  ], { effects: [['e1', 'Basic Title'], ['e2', 'Cross Dissolve', 'FxPlug:CrossDissolve']] });
  // The same timeline with the media declared in another order, and the title's text changed.
  const after = doc(g, [
    clipOf(g, 1, { at: 0, frames: 60, children: [title('Hello there', 10)] }),
    el('transition', { name: 'Cross Dissolve', offset: g.f(45), duration: g.f(30) }, el('filter-video', { ref: 'e2', name: 'Cross Dissolve' })),
    clipOf(g, 2, { at: 60, frames: 60 }),
  ].map((x) => x.replace(/ref="m1"/g, 'ref="TMP"').replace(/ref="m2"/g, 'ref="m1"').replace(/ref="TMP"/g, 'ref="m2"')), { effects: [['e1', 'Basic Title'], ['e2', 'Cross Dissolve', 'FxPlug:CrossDissolve']] })
    .replace('shot-1.mov', 'TMP').replace('shot-2.mov', 'shot-1.mov').replace('TMP', 'shot-2.mov');
  const { diff } = diffFcpxml(before, after);
  assert.deepEqual(diff.steps.map((s) => s.step), ['title.textChanged'], 'nothing else changed');
  assert.ok(!JSON.stringify(diff).includes('Hello') && !JSON.stringify(diff).includes('Volumes') && !JSON.stringify(diff).includes('Private'), 'no text, path or project name in the diff');
  const longer = after.replace(`offset="${g.f(45)}" duration="${g.f(30)}"`, `offset="${g.f(40)}" duration="${g.f(40)}"`);
  assert.deepEqual(diffFcpxml(before, longer).diff.steps.map((s) => s.step).sort(), ['title.textChanged', 'transition.changed']);
});

test('FCPXML matching: a gap in place of a clip, markers moved and added, and a clip that keeps none of its source', async () => {
  const { diffFcpxml } = await import('../src/fcp/diff.mjs');
  const { grid, doc, clipOf, el } = await import('./fcpxml-fixtures.mjs');
  const g = grid('23.976');
  const mark = (at, words) => el('marker', { start: g.f(at), duration: g.f(1), value: words });
  const before = doc(g, [clipOf(g, 1, { at: 0, frames: 48, children: [mark(10, 'one'), mark(20, 'two')] }), clipOf(g, 2, { at: 48, frames: 48 }), clipOf(g, 3, { at: 96, from: 0, frames: 24 })]);
  const after = doc(g, [clipOf(g, 1, { at: 0, frames: 48, children: [mark(12, 'one'), mark(20, 'two'), mark(30, 'three')] }), el('gap', { offset: g.f(48), duration: g.f(48) }), clipOf(g, 3, { at: 96, from: 500, frames: 24 })]);
  const { diff } = diffFcpxml(before, after);
  assert.deepEqual(diff.steps.map((s) => [s.step, s.tc]).sort(), [
    // the clip that keeps none of its source is a new clip of the same media in its place: a replacement
    ['clip.replaced', '00:00:04:00'], ['clip.slipped', '00:00:04:00'], ['clip.removed', '00:00:02:00'], ['gap.added', '00:00:02:00'], ['marker.added', '00:00:01:06'], ['marker.moved', '00:00:00:12'],
  ].sort());
});

test('FCPXML matching: a marker that keeps its frame of the source has not moved when a trim moves that frame', async () => {
  const { diffFcpxml } = await import('../src/fcp/diff.mjs');
  const { grid, doc, clipOf, el } = await import('./fcpxml-fixtures.mjs');
  const g = grid('25');
  const mark = (at) => el('marker', { start: g.f(at), duration: g.f(1), value: 'm' });
  const before = doc(g, [clipOf(g, 1, { at: 0, frames: 50 }), clipOf(g, 2, { at: 50, from: 100, frames: 80, children: [mark(130)] })]);
  const trimmed = doc(g, [clipOf(g, 1, { at: 0, frames: 50 }), clipOf(g, 2, { at: 50, from: 105, frames: 75, children: [mark(130)] })]);
  assert.deepEqual(diffFcpxml(before, trimmed).diff.steps.map((s) => s.step), ['clip.trimmed']);
  const moved = doc(g, [clipOf(g, 1, { at: 0, frames: 50 }), clipOf(g, 2, { at: 50, from: 105, frames: 75, children: [mark(140)] })]);
  assert.deepEqual(diffFcpxml(before, moved).diff.steps.map((s) => s.step).sort(), ['clip.trimmed', 'marker.moved']);
});

test('diffProjects uses linear-space LIS on 16,000 reversed items and enforces MAX_DIFF_ITEMS', () => {
  assert.equal(MAX_DIFF_ITEMS, 50000);
  // 16,000 reversed items verify linear-space LIS memory and speed
  const N = 16000;
  const items = Array.from({ length: N }, (_, i) => ({ kind: 'gap', id: `I${i}`, lane: 0, start: i, duration: 1, tc: null }));
  const pa = { id: 'P', timeline: items, markers: [] };
  const pb = { id: 'P', timeline: [...items].reverse(), markers: [] };
  const ab0 = process.memoryUsage().arrayBuffers;
  const t0 = performance.now();
  const r = diffProjects(pa, pb);
  const dt = performance.now() - t0;
  const abDelta = process.memoryUsage().arrayBuffers - ab0;
  assert.equal(r.steps.length, N - 1, '15,999 items moved in a reversed 16,000-item storyline');
  assert.ok(dt < 500, `expected linear-space LIS under 500 ms, took ${dt.toFixed(1)} ms`);
  assert.ok(abDelta < 64 * 1024 * 1024, `expected small ArrayBuffer usage, delta was ${(abDelta / 1048576).toFixed(1)} MiB`);

  // Item cap refuses timelines past maxItems
  assert.throws(() => diffProjects(pa, pb, { maxItems: 100 }), /items/);

  // Indexed spine gap-heir matching stays fast at scale (4,000 clips replaced with gaps)
  const M = 4000;
  const clips = Array.from({ length: M }, (_, i) => clip(`c${i}`, i, 1));
  const gaps = Array.from({ length: M }, (_, i) => ({ kind: 'gap', id: `g${i}`, lane: 0, start: i, duration: 1, startR: `${i}s`, durationR: '1s', tc: `t${i}` }));
  const t1 = performance.now();
  const rg = diffProjects(project(clips), project(gaps));
  assert.equal(rg.steps.length, 2 * M);
  assert.ok(performance.now() - t1 < 500, 'indexed spine gap matching runs in linear time');
});

test('rematchFcpxml re-pairs already-parsed models without re-parsing XML and reports when look breaks no tie', async () => {
  const { diffFcpxml, rematchFcpxml } = await import('../src/fcp/diff.mjs');
  const { grid, doc, clipOf } = await import('./fcpxml-fixtures.mjs');
  const g = grid('25');
  // Distinct media / no conflicting look ties: _lookMatters is false and rematchFcpxml returns null
  const plainA = doc(g, [clipOf(g, 1, { at: 0, frames: 50 }), clipOf(g, 2, { at: 50, frames: 50 })]);
  const plainB = doc(g, [clipOf(g, 1, { at: 0, frames: 40 }), clipOf(g, 2, { at: 40, frames: 50 })]);
  const dPlain = diffFcpxml(plainA, plainB);
  assert.equal(dPlain._lookMatters, false);
  assert.equal(rematchFcpxml(dPlain, { byLook: false }), null);

  // Two clips of the same media and range swap look (enabled vs disabled): _lookMatters is true,
  // and rematchFcpxml matches diffFcpxml(..., { byLook: false }) without mutating d.old or d.new.
  const swapA = doc(g, [
    clipOf(g, 1, { at: 0, frames: 50 }),
    clipOf(g, 3, { at: 50, from: 10, frames: 40 }),
    clipOf(g, 2, { at: 90, frames: 50 }),
    clipOf(g, 3, { at: 140, from: 10, frames: 40, enabled: '0' }),
    clipOf(g, 4, { at: 180, frames: 50 }),
  ]);
  const swapB = doc(g, [
    clipOf(g, 1, { at: 0, frames: 50 }),
    clipOf(g, 3, { at: 50, from: 10, frames: 40, enabled: '0' }),
    clipOf(g, 2, { at: 90, frames: 50 }),
    clipOf(g, 3, { at: 140, from: 10, frames: 40 }),
    clipOf(g, 4, { at: 180, frames: 50 }),
  ]);
  const dSwap = diffFcpxml(swapA, swapB);
  const oldIdsBefore = dSwap.old.timeline.map((it) => it.id);
  const newIdsBefore = dSwap.new.timeline.map((it) => it.id);
  assert.equal(dSwap._lookMatters, true);
  const rematched = rematchFcpxml(dSwap, { byLook: false });
  const freshFalse = diffFcpxml(swapA, swapB, { byLook: false });
  assert.ok(rematched);
  assert.equal(rematched.pairs, freshFalse.pairs);
  assert.deepEqual(rematched.diff.steps, freshFalse.diff.steps);
  assert.deepEqual(dSwap.old.timeline.map((it) => it.id), oldIdsBefore, 'd.old ids not mutated');
  assert.deepEqual(dSwap.new.timeline.map((it) => it.id), newIdsBefore, 'd.new ids not mutated');
});
