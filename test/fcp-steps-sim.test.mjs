// The Final Cut steps done on a model of the old version, by the checker in fcp-sim.mjs, written
// apart from the emitter's own working copy: they must give the new version. Over random edits
// at mixed frame rates, and in the small cases where steps once went wrong.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Q, RATES, onGrid } from '../src/time.mjs';
import { finalCutHow, SKIMMING, GUIDE_PAGES, MOST_WORK } from '../src/fcp/steps.mjs';
import { perform, toFcpxml, label, canon, compare, ASSUME } from './fcp-sim.mjs';
import { makeOld, edit, rng } from './fcp-sim-gen.mjs';
import { grid, doc, clipOf, el } from './fcpxml-fixtures.mjs';

// The steps between two models, done on the first: what they leave unlike the second.
function check(old, nu, work = undefined) {
  const how = finalCutHow(toFcpxml(old), toFcpxml(nu), { label, concepts: new Set(), work });
  const sim = perform(old, how);
  return { how, left: [...sim.problems, ...compare(canon(sim.state), canon(nu), old)] };
}

test('random edits, at mixed frame rates and at one, with connected clips that share time: the steps, done as Final Cut does them, give the new version', () => {
  const missed = [];
  let named = 0;
  // and clips with several connected clips each, those below the primary storyline sharing time
  const shared = { share: true, many: true };
  // and some of those with a clip alike in medium, place and length beside them
  const twins = { ...shared, twins: true };
  const seeds = [...Array.from({ length: 300 }, (_, i) => [1 + i, true]), ...Array.from({ length: 100 }, (_, i) => [2000 + i, false]), ...Array.from({ length: 150 }, (_, i) => [70000 + i, true, shared]),
    ...Array.from({ length: 100 }, (_, i) => [80000 + i, true, twins])];
  for (const [seed, mixed, features] of seeds) {
    const r = rng(seed);
    const old = makeOld(r, { mixed, features });
    const { s: nu, done } = edit(old, r, r.int(1, 4));
    const { how, left } = check(old, nu);
    if (!left.length) continue;
    // clips told apart only by a name or role of the owner's own: the checker, which cannot pick
    // by those, may pick the other one; the guide says how to pick
    if (features?.twins && how.unsupported.length && how.unsupported.every((u) => u.step === 'clip.alike')) continue;
    // a step cut0 cannot give is named in the guide, with what to check
    if (how.unsupported.length) { named++; continue; }
    missed.push(`seed ${seed} (${done.join(', ')}): ${left.join('; ')}`);
  }
  assert.deepEqual(missed, []);
  assert.equal(named, 0);
});

test('the checker says where Final Cut\'s guide is silent and what it takes Final Cut to do there', () => {
  assert.ok(Object.keys(ASSUME).length >= 10);
  assert.ok(Object.values(ASSUME).every((x) => typeof x === 'string' && x.length > 20));
});

// ---- cases where steps went wrong, each as small as it goes ----
const R = RATES['25'];
const media = Object.fromEntries([1, 2, 3, 4, 5, 6].map((m) => [m, { rate: R, start: new Q(0n), drop: false }]));
let n = 0;
const c = (m, from, dur, o = {}) => ({ kind: 'clip', m, src: onGrid(from, R), dur, uid: `u${++n}`, conn: o.conn ?? [], marks: o.marks ?? [] });
const g = (dur, o = {}) => ({ kind: 'gap', m: null, src: null, dur, uid: `u${++n}`, conn: o.conn ?? [], marks: [] });
const k = (m, from, dur, off, lane = 1) => ({ ...c(m, from, dur), off, lane });
const model = (primary, trans = []) => ({ R, drop: false, tc0: 0, media, primary, trans });
const edits = (how) => how.subgoals.filter((sg) => sg.label !== SKIMMING);
const exact = (old, nu) => { const { how, left } = check(old, nu); assert.deepEqual(left, []); assert.deepEqual(how.unsupported, []); return edits(how).flatMap((sg) => sg.steps); };

test('two clips side by side, each replaced with a gap', () => {
  const s = exact(model([c(1, 100, 40), c(2, 200, 30), c(3, 300, 50)]), model([g(40), g(30), c(3, 300, 50)]));
  assert.deepEqual(s.map((x) => [x.control, x.at]), [['Edit > Replace with Gap', '00:00:00:00'], ['Edit > Replace with Gap', '00:00:01:15']]);
});

test('a clip deleted while its connected clip stays: the connected clip is dragged to what it stays on, then the clip goes', () => {
  // a gap after it
  const s = exact(model([c(1, 100, 48, { conn: [k(4, 50, 17, 3, -1)] }), g(51), c(2, 200, 100)]), model([g(51, { conn: [k(4, 50, 17, 3, -1)] }), c(2, 200, 100)]));
  assert.deepEqual(s.map((x) => x.control), ['Drag in the timeline', 'Edit > Delete']);
  assert.ok(s.every((x) => !/Grave Accent|Option-Command-Delete/.test(x.do)));
  // two clips in a row
  exact(model([c(1, 100, 40, { conn: [k(4, 50, 20, 30, -1)] }), c(2, 200, 30), c(3, 300, 50)]), model([c(3, 300, 50, { conn: [k(4, 50, 20, 30, -1)] })]));
  // a clip before a gap that holds a connected clip, and one before a plain gap
  exact(model([c(1, 100, 40), g(30, { conn: [k(4, 50, 20, 5)] }), c(2, 200, 50)]), model([g(30, { conn: [k(4, 50, 20, 5)] }), c(2, 200, 50)]));
  exact(model([c(1, 100, 40), g(30), c(2, 200, 50)]), model([g(30), c(2, 200, 50)]));
});

test('a clip whose start trim lands between two frames of its source is found by the next step', () => {
  // at 30 fps on a 25 fps timeline, the new version opens on 0.105 s, 3.15 frames of its source:
  // three timeline frames (0.12 s, 3.6 frames of its source) are the nearest, and the end trim
  // after names the clip by where it opens
  const m = { ...media, 6: { rate: RATES['30'], start: new Q(0n), drop: false } };
  const at = (primary) => ({ ...model(primary), media: m });
  const s = exact(at([c(1, 100, 40), { ...c(6, 0, 50) }]), at([c(1, 100, 40), { ...c(6, 0, 40), src: new Q(21n, 200n) }]));
  assert.deepEqual(s.map((x) => x.control), ['Trim > Trim Start', 'Trim > Trim End']);
  // the check names the frame of its source the clip starts in after the guide's own trim, not
  // the one nearest the new version's in-point: 3.4 and 3.55 frames both land on 3.6, in frame 3
  for (const [n, d] of [[17n, 150n], [71n, 600n]]) {
    const t = exact(at([c(1, 100, 40), { ...c(6, 0, 50) }]), at([c(1, 100, 40), { ...c(6, 0, 40), src: new Q(n, d) }]));
    assert.equal(t[0].check, 'the clip starts at 00:00:01:15 in frame 00:00:00:03 of its source');
  }
  // 18 frames of a 23.976 source earlier on a 29.97 timeline, 22.5 frames of it: the trim of 23
  // leaves the clip 72 frames long, so the end runs 17 frames longer to 89, not 18
  const m24 = { ...media, 3: { rate: RATES['23.976'], start: new Q(0n), drop: false } };
  const on = (primary) => ({ R: RATES['29.97'], drop: false, tc0: 0, media: m24, primary, trans: [] });
  const at24 = (from, dur) => ({ kind: 'clip', m: 3, src: onGrid(from, RATES['23.976']), dur, uid: 'y', conn: [], marks: [] });
  const e = exact(on([c(1, 0, 30), at24(919, 49)]), on([c(1, 0, 30), at24(901, 89)]));
  assert.deepEqual(e.map((x) => x.action.frames), [-23, 17]);
});

test('a start trim at another rate takes whole frames off the clip: what rides on it moves as many, and the step after it counts from them', () => {
  // 2 frames of a 23.976 source are 2.5 frames of a 29.97 timeline: Final Cut trims a whole
  // number of them, and the connected clip on it moves with its content by that number
  const m24 = { ...media, 3: { rate: RATES['23.976'], start: new Q(0n), drop: false } };
  const on = (primary) => ({ R: RATES['29.97'], drop: false, tc0: 0, media: m24, primary, trans: [] });
  const at24 = (from, dur, conn = []) => ({ kind: 'clip', m: 3, src: onGrid(from, RATES['23.976']), dur, uid: 'y', conn, marks: [] });
  const kid = (src, dur, off) => ({ ...c(4, src, dur), uid: 'z', off, lane: 1 });
  for (const off of [20, 21, 22]) {
    const s = exact(on([c(1, 0, 30), at24(100, 60, [kid(10, 20, off)])]), on([c(1, 0, 30), at24(102, 57, [kid(10, 20, off - 3)])]));
    assert.deepEqual(s.map((x) => x.control), ['Trim > Trim Start'], `off ${off}`);
  }
  // a connected clip of the same medium trimmed too, 2.5 frames at its start and then at its end:
  // each trim counts from the frames the one before it took
  const kid24 = (from, dur, off) => ({ ...at24(from, dur), uid: 'z', off, lane: 1 });
  for (const dur of [17, 18, 19]) {
    const s = exact(on([c(1, 0, 30), at24(100, 60, [kid24(10, 24, 20)])]), on([c(1, 0, 30), at24(102, 57, [kid24(12, dur, 20)])]));
    assert.deepEqual(s.map((x) => x.control), ['Trim > Trim Start', 'Trim > Trim Start', ...(dur === 24 - 3 ? [] : [dur < 21 ? 'Trim > Trim End' : 'Clip edge, then + or - and a duration'])], `${dur}: ${s.map((x) => x.do).join(' / ')}`);
  }
});

test('a connected clip moved on a parent whose start is trimmed lands where the trim leaves its parent', () => {
  exact(model([c(1, 100, 40), c(2, 200, 80, { conn: [k(4, 50, 20, 30)] })]), model([c(1, 100, 40), c(2, 205, 75, { conn: [k(4, 50, 20, 30 - 5 - 8)] })]));
});

test('a blade gives the connected clip and the marker to the pieces under them; a start trim keeps a marker on its frame', () => {
  const s = exact(model([c(1, 100, 48, { conn: [k(4, 50, 20, 3, -1)], marks: [25] })]), model([c(1, 100, 8, { conn: [k(4, 50, 20, 3, -1)] }), c(1, 108, 40, { marks: [17] })]));
  assert.deepEqual(s.map((x) => x.control), ['Trim > Blade']);
  assert.deepEqual(exact(model([c(1, 100, 40), c(2, 200, 80, { marks: [30] })]), model([c(1, 100, 40), c(2, 205, 75, { marks: [25] })])).map((x) => x.control), ['Trim > Trim Start']);
});

test('clips taken out of the primary storyline land in the order of the new version, each where it is meant to', () => {
  exact(model([c(1, 100, 40), c(2, 200, 30), c(3, 300, 50), c(4, 400, 20)]), model([c(1, 100, 40, { conn: [k(4, 400, 20, 5)] }), c(3, 300, 50, { conn: [k(2, 200, 30, 20)] })]));
});

test('a connected clip moved later, past a clip inserted before its new parent', () => {
  exact(model([c(1, 100, 50, { conn: [k(4, 400, 20, 10)] }), c(2, 200, 50), c(3, 300, 50)]), model([c(1, 100, 50), c(5, 500, 20), c(2, 200, 50), c(3, 300, 50, { conn: [k(4, 400, 20, 10)] })]));
});

test('a title in the primary storyline is dragged to its edit point, not connected above it', () => {
  const title = { kind: 'title', m: null, src: null, dur: 25, uid: 'title', conn: [], marks: [] };
  const { how, left } = check(model([c(1, 100, 40), c(2, 200, 30)]), model([c(1, 100, 40), title, c(2, 200, 30)]));
  assert.deepEqual(left, []);
  // the one thing named: the title's text style, which cut0 does not read
  assert.deepEqual(how.unsupported.map((u) => u.step), ['unread.changed']);
  const s = edits(how).flatMap((sg) => sg.steps);
  assert.deepEqual(s.map((x) => [x.control, x.at]), [['Titles and Generators sidebar', '00:00:01:15'], ['Modify > Change Duration', '00:00:01:15']]);
  assert.match(s[0].do, /drag it to the edit point at 00:00:01:15/);
});

test('one clip cut in three, and a jump cut beside a blade, each at the frame it is at by then', () => {
  exact(model([c(1, 100, 90)]), model([c(1, 100, 20), c(1, 120, 30), c(1, 150, 40)]));
  exact(model([c(1, 100, 90), c(2, 0, 30)]), model([c(1, 100, 20), c(1, 130, 20), c(1, 150, 40), c(2, 0, 30)]));
});

test('a clip from a medium at another rate is trimmed to the new version\'s length when whole frames of its source do not come to it', () => {
  const R2 = RATES['29.97'];
  const m24 = { ...media, 3: { rate: RATES['24'], start: new Q(0n), drop: false } };
  const old = { R: R2, drop: false, tc0: 0, media: m24, primary: [c(1, 0, 54)], trans: [] };
  const nu = { ...old, primary: [c(1, 0, 54), { kind: 'clip', m: 3, src: onGrid(100, RATES['24']), dur: 108, uid: 'x', conn: [], marks: [] }] };
  const { how, left } = check(old, nu);
  assert.deepEqual(left, []);
  const s = edits(how).flatMap((sg) => sg.steps);
  assert.deepEqual(s.map((x) => x.control), ['Mark > Set Range Start, Mark > Set Range End', 'Edit > Append to Storyline', 'Clip edge, then + or - and a duration']);
  assert.match(s[0].do, /which is 00:00:03:17 \(107 frames\) in the timeline/);
  assert.equal(s[2].do, 'Trim the end of the clip of a0000000000000003 at 00:00:01:24 until it is 00:00:03:18 (108 frames) long: click its end edge (at 00:00:05:11) so it highlights, type +1 (1 frame), and press Return.');
});

test('a setting on one piece of a cut clip is made on that piece, after the blade; one on both, before it', () => {
  const g25 = grid('25');
  const fx = { effects: [['e1', 'Gaussian Blur', 'FFGaussianBlur']] };
  const blur = () => el('filter-video', { ref: 'e1', name: 'Gaussian Blur' });
  const vol = () => el('adjust-volume', { amount: '-6dB' });
  const one = doc(g25, [clipOf(g25, 1, { at: 0, frames: 200 })], fx);
  const on = (first, second) => edits(finalCutHow(one, doc(g25, [clipOf(g25, 1, { at: 0, frames: 100, children: first }), clipOf(g25, 1, { at: 100, from: 100, frames: 100, children: second })], fx), { concepts: new Set() }))
    .flatMap((sg) => sg.steps).map((x) => [x.control, x.action.op === 'blade' ? x.action.at : x.action.target.at]);
  assert.deepEqual(on([blur()], []), [['Trim > Blade', '00:00:04:00'], ['Effects browser', '00:00:00:00']]);
  assert.deepEqual(on([], [vol()]), [['Trim > Blade', '00:00:04:00'], ['Audio inspector > Volume', '00:00:04:00']]);
  assert.deepEqual(on([vol()], []), [['Trim > Blade', '00:00:04:00'], ['Audio inspector > Volume', '00:00:00:00']]);
  assert.deepEqual(on([vol()], [vol()]), [['Audio inspector > Volume', '00:00:00:00'], ['Trim > Blade', '00:00:04:00']]);
});

test('a marker goes on the clip its step selects, whatever the step before left selected', () => {
  const X = k(4, 100, 60, 10);
  const s = exact(model([c(1, 100, 100, { conn: [X] })]), model([c(1, 100, 100, { conn: [{ ...X, off: 15 }], marks: [30] })]));
  assert.deepEqual(s.map((x) => x.control), ['Plus or Minus and a duration', 'Mark > Markers > Add Marker']);
  assert.match(s[1].do, /^Select the clip of a0000000000000001 at 00:00:00:00, then move the playhead to 00:00:01:05 /);
});

test('a connected clip the new version plays in the primary storyline is dragged to its edit point, then trimmed', () => {
  const s = exact(model([c(1, 100, 100, { conn: [k(5, 300, 40, 20, 2)] }), c(2, 200, 50)]), model([c(1, 100, 100), c(5, 290, 110), c(2, 200, 50)]));
  assert.deepEqual(s.map((x) => [x.control, x.at]), [['Drag in the timeline', '00:00:04:00'], ['Clip edge, then + or - and a duration', '00:00:04:00'], ['Clip edge, then + or - and a duration', '00:00:06:00']]);
  assert.equal(s[0].do, 'Drag the connected clip of a0000000000000005 at 00:00:00:20 in lane 2 (the one that opens on 00:00:12:00 of its source) into the primary storyline, to the edit point at 00:00:04:00 just after the clip of a0000000000000001 at 00:00:00:00.');
});

test('a storyline the steps leave out of order is named with the order it needs, from the first item out of place', () => {
  const X = k(2, 1700, 60, 6);
  const old = { ...model([c(3, 100, 13, { conn: [X] }), g(59), c(1, 1029, 119)]), tc0: 90000 };
  const nu = { ...model([g(59), c(3, 100, 13, { conn: [{ ...X, off: 6 }] }), c(1, 1435, 83), g(119)]), tc0: 90000 };
  const { how } = check(old, nu);
  assert.deepEqual(how.unsupported.map((u) => u.text), ['These steps leave the timeline unlike the new version: the items of the primary storyline are not in the new version\'s order. Check: from 01:00:02:22 they go: the clip of a0000000000000001 that opens on 00:00:57:10, 83 frames (now at 01:00:07:16); then the gap, 119 frames (now at 01:00:02:22).']);
});

test('what the steps leave is named so it can be finished by hand: where each item is and goes, a storyline\'s length, a marker\'s place', () => {
  const g25 = grid('25');
  const mark = () => el('marker', { start: g25.f(5), duration: g25.f(1), value: 'm' });
  // a connected clip moved into a connected storyline, which cut0 does not give steps for
  const a = doc(g25, [clipOf(g25, 1, { at: 0, frames: 200, children: [clipOf(g25, 2, { at: 10, from: 0, frames: 20, lane: 1, children: [mark()] }), el('spine', { lane: 2, offset: g25.f(50) }, clipOf(g25, 4, { at: 0, frames: 30 }))] })]);
  const b = doc(g25, [clipOf(g25, 1, { at: 0, frames: 200, children: [el('spine', { lane: 2, offset: g25.f(50) }, clipOf(g25, 4, { at: 0, frames: 30 }), clipOf(g25, 2, { at: 30, from: 0, frames: 20, children: [mark()] }))] })]);
  const head = 'These steps leave the timeline unlike the new version';
  assert.deepEqual(finalCutHow(a, b, { concepts: new Set() }).unsupported.filter((u) => u.step === 'timeline').map((u) => u.text), [
    `${head}: the items of the storyline at 00:00:02:00 are not in the new version's order. Check: from 00:00:03:05 they go: the clip that opens on 00:00:00:00, 20 frames (now at 00:00:00:10).`,
    `${head}: the storyline in lane 2 at 00:00:02:00 differs in its length. Check: it starts at 00:00:02:00, is 00:00:02:00 (50 frames) long, and is connected to the clip at 00:00:00:00 in lane 2.`,
    `${head}: a marker is not at 00:00:03:10, where the new version has it. Check: a marker is at 00:00:03:10, on the clip at 00:00:03:05, not at 00:00:00:15.`,
  ]);
  // a clip of the primary storyline into a connected one: the primary storyline still ends with it
  const c2 = doc(g25, [clipOf(g25, 1, { at: 0, frames: 200, children: [el('spine', { lane: 1, offset: g25.f(50) }, clipOf(g25, 4, { at: 0, frames: 30 }))] }), clipOf(g25, 2, { at: 200, frames: 40 })]);
  const d2 = doc(g25, [clipOf(g25, 1, { at: 0, frames: 200, children: [el('spine', { lane: 1, offset: g25.f(50) }, clipOf(g25, 4, { at: 0, frames: 30 }), clipOf(g25, 2, { at: 30, frames: 40 }))] })]);
  assert.ok(finalCutHow(c2, d2, { concepts: new Set() }).unsupported.some((u) => u.text === `${head}: the items of the primary storyline are not in the new version's order. Check: after 00:00:08:00, it holds the clip at 00:00:08:00, which the new version does not play there.`));
});

test('a connected storyline whose clips all change media stays that storyline: each clip is replaced in it, then its volume set', () => {
  const st = (items) => ({ kind: 'story', uid: `u${++n}`, lane: 1, off: 10, items, conn: [], marks: [] });
  const old = model([c(1, 0, 100, { conn: [st([c(2, 40, 20), c(3, 80, 30)])] }), c(4, 0, 50)]);
  const nu = model([c(1, 0, 100, { conn: [st([{ ...c(5, 40, 20), vol: -6 }, { ...c(6, 120, 30), vol: -3 }])] }), c(4, 0, 50)]);
  const s = exact(old, nu);
  assert.ok(s.filter((x) => x.control === 'Replace').length === 2 && s.filter((x) => x.control === 'Audio inspector > Volume').length === 2, s.map((x) => x.control).join(', '));
  // its clip moved too: a place is the start from the parent's, so it is still that storyline
  const moved = model([c(4, 0, 50), c(1, 0, 100, { conn: [st([c(2, 40, 20), c(3, 80, 30)])] })]);
  const there = model([c(1, 0, 100, { conn: [st([{ ...c(5, 40, 20), vol: -6 }, c(6, 120, 30)])] }), c(4, 0, 50)]);
  assert.ok(exact(moved, there).some((x) => x.control === 'Replace'));
});

test('a clip replaced with a gap leaves what is connected to it on the gap, where a connected storyline or clip given other media is replaced', () => {
  const st = (items) => ({ kind: 'story', uid: `u${++n}`, lane: 1, off: 15, items, conn: [], marks: [] });
  const s = exact(model([c(6, 100, 22, { conn: [st([c(2, 40, 13), c(6, 80, 23)])] }), c(1, 0, 44)]), model([g(22, { conn: [st([c(4, 40, 13), c(2, 120, 15)])] }), c(1, 0, 44)]));
  assert.deepEqual(s.map((x) => x.control).filter((x) => /Gap|^Replace$/.test(x)), ['Edit > Replace with Gap', 'Replace', 'Replace']);
  // with the clip after it deleted
  const t = exact(model([c(1, 0, 30), c(2, 100, 20, { conn: [k(5, 40, 30, 0)] }), c(4, 0, 50)]), model([c(1, 0, 30), g(20, { conn: [k(6, 80, 30, 0)] })]));
  assert.deepEqual(t.map((x) => x.control).filter((x) => /Gap|^Replace$/.test(x)), ['Edit > Replace with Gap', 'Replace']);
  // and with the clip after it taken out of the storyline, so the gap has no neighbour after it: on
  // the clip's start, of its length, it is still the gap Replace with Gap leaves
  const u = exact(model([c(1, 0, 30), c(2, 100, 20, { conn: [k(5, 40, 30, 0)] }), c(4, 0, 50)]), model([c(1, 0, 30, { conn: [k(4, 0, 50, 5, 2)] }), g(20, { conn: [k(6, 80, 30, 0)] })]));
  assert.deepEqual(u.map((x) => x.control).filter((x) => /Gap|^Replace$/.test(x)), ['Edit > Replace with Gap', 'Replace']);
});

test('a connected clip replaced in place is replaced where it is, at the length of the range marked', () => {
  const controls = (old, nu) => exact(old, nu).map((x) => x.control);
  const range = 'Mark > Set Range Start, Mark > Set Range End';
  const P = (conn) => model([c(1, 100, 50, { conn }), c(2, 200, 50)]);
  assert.deepEqual(controls(P([k(5, 300, 20, 10)]), P([k(6, 500, 20, 10)])), [range, 'Replace']);
  assert.deepEqual(controls(P([k(5, 300, 20, 10)]), P([k(6, 500, 30, 10)])), [range, 'Replace']);
  // its parent moved: the clip goes with it, replaced on it
  assert.deepEqual(controls(P([k(5, 300, 20, 10)]), model([c(2, 200, 50), c(1, 100, 50, { conn: [k(6, 500, 20, 10)] })])).slice(-2), [range, 'Replace']);
  // on a parent that is itself replaced: the parent first, then the clip on it
  const s = exact(P([k(5, 300, 20, 10)]), model([c(3, 100, 50, { conn: [k(6, 500, 20, 10)] }), c(2, 200, 50)]));
  assert.deepEqual(s.filter((x) => x.control === 'Replace').map((x) => x.at), ['00:00:00:00', '00:00:00:10']);
});

test('no step names a time before the timeline starts: connected clips the new version does without go first, and one a trim would take there moves first', () => {
  const before0 = (s) => s.filter((x) => /-\d\d:\d\d:\d\d[:;]\d\d/.test(x.do)).map((x) => x.do);
  // the parent's start trimmed past the connected clip, which goes
  assert.deepEqual(before0(exact(model([c(1, 100, 73, { conn: [k(2, 300, 60, 47)] }), c(3, 0, 50)]), model([c(1, 150, 23), c(3, 0, 50)]))), []);
  // a connected clip at the timeline's start that starts earlier in its source
  const s = exact(model([c(1, 100, 50, { conn: [k(4, 100, 20, 0)] })]), model([c(1, 100, 50, { conn: [k(4, 95, 25, 0)] })]));
  assert.deepEqual(before0(s), []);
  assert.deepEqual(s.map((x) => x.control), ['Plus or Minus and a duration', 'Clip edge, then + or - and a duration']);
  // a clip lifted out of the primary storyline at its start, then started earlier in its source
  const t = exact(model([c(4, 100, 33), c(6, 200, 55)]), model([g(36, { conn: [k(4, 97, 36, 0)] }), c(6, 200, 55)]));
  assert.deepEqual(before0(t), []);
  assert.deepEqual(t.filter((x) => x.control === 'Plus or Minus and a duration'), [], 'it is dragged to where its trim leaves it');
  // a clip connected near the timeline's start, kept where it is while its parent's start is trimmed past it
  const u = exact(model([c(6, 100, 17, { conn: [k(5, 300, 60, 2)] }), c(2, 200, 50)]), model([c(6, 107, 10, { conn: [k(5, 300, 60, 2)] }), c(2, 200, 50)]));
  assert.deepEqual(before0(u), []);
  assert.deepEqual(u.map((x) => x.control), ['Plus or Minus and a duration', 'Trim > Trim Start']);
});

test('a start trim that is not a whole number of the project\'s frames is named, not rounded to one', () => {
  const m50 = { ...media, 3: { rate: RATES['50'], start: new Q(0n), drop: false } };
  const at50 = (from, dur) => ({ kind: 'clip', m: 3, src: onGrid(from, RATES['50']), dur, uid: 'x', conn: [], marks: [] });
  const old = { R: RATES['23.976'], drop: false, tc0: 0, media: m50, primary: [c(1, 0, 48), at50(400, 71)], trans: [] };
  // 16 frames of a 50 fps source earlier: 7.67 frames of the project
  const { how } = check(old, { ...old, primary: [c(1, 0, 48), at50(384, 65)] });
  assert.ok(how.unsupported.some((u) => u.step === 'clip.trimmed' && /not a whole number of the project's frames/.test(u.text)), how.unsupported.map((u) => u.text).join(' | '));
  assert.ok(!edits(how).some((sg) => sg.steps.some((x) => x.action?.op === 'trimEdge' && x.action.edge === 'start')));
  // 27 frames of a 24p project and half a frame of the 50 fps source: which source frame it lands on is a tie
  const tie = { R: RATES['24'], drop: false, tc0: 0, media: m50, primary: [c(1, 0, 48), at50(950, 91)], trans: [] };
  const { how: halfway } = check(tie, { ...tie, primary: [c(1, 0, 48), { ...at50(950, 64), src: new Q(4027n, 200n) }] });
  assert.ok(halfway.unsupported.some((u) => /not a whole number of the project's frames, and the nearest whole number lands half a frame of its source or more away/.test(u.text)), halfway.unsupported.map((u) => u.text).join(' | '));
});

test('a moment taken out of a clip: a connected clip on it that the new version keeps is dragged off it first, since Delete takes a clip\'s connected clips with it', () => {
  const s = exact(model([c(1, 100, 100, { conn: [k(4, 50, 10, 45)] })]), model([c(1, 100, 40), c(1, 160, 40, { conn: [k(4, 50, 10, 0)] })]));
  assert.deepEqual(s.map((x) => x.control), ['Trim > Blade', 'Trim > Blade', 'Drag in the timeline', 'Edit > Delete']);
  // one it does without goes first, by itself
  assert.deepEqual(exact(model([c(1, 100, 100, { conn: [k(4, 50, 10, 45)] })]), model([c(1, 100, 40), c(1, 160, 40)])).map((x) => x.control), ['Delete', 'Trim > Blade', 'Trim > Blade', 'Edit > Delete']);
});

test('connected clips are never put over each other in one lane: what holds a place moves first, two that trade places go by a free lane, and a new clip is connected where lane 1 is free', () => {
  const drags = (steps) => steps.filter((x) => x.action.op === 'moveConnected').map((x) => [x.action.target.at, x.action.at, x.action.lane]);
  // a moment taken out of a clip: the clip kept from the piece that goes lands where another is, which goes to lane 2 first
  const k2 = k(5, 0, 20, 60); const k3 = k(6, 0, 20, 110);
  const j6 = exact(model([c(1, 0, 150, { conn: [k2, k3] })]), model([c(1, 0, 50), c(1, 100, 50, { conn: [{ ...k2, off: 0 }, { ...k3, off: 10, lane: 2 }] })]));
  assert.deepEqual(j6.map((x) => x.control), ['Trim > Blade', 'Trim > Blade', 'Drag in the timeline', 'Drag in the timeline', 'Edit > Delete']);
  assert.deepEqual(drags(j6), [['00:00:04:10', '00:00:04:10', 2], ['00:00:02:10', '00:00:04:00', 1]]);
  // a new clip where one is that moves to lane 2: that one moves first
  const A = k(5, 0, 60, 3);
  const add = exact(model([c(1, 0, 100, { conn: [A, k(2, 0, 52, 11, 2)] })]), model([c(1, 0, 100, { conn: [k(6, 0, 96, 3), { ...A, off: 11, lane: 2 }] })]));
  assert.deepEqual(add.map((x) => x.control), ['Delete', 'Drag in the timeline', 'Mark > Set Range Start, Mark > Set Range End', 'Edit > Connect to Primary Storyline']);
  // two that trade places: one waits in a lane neither version uses
  const X = k(5, 0, 20, 10); const Y = k(6, 0, 20, 40);
  const swap = exact(model([c(1, 0, 100, { conn: [X, Y] })]), model([c(1, 0, 100, { conn: [{ ...X, off: 40 }, { ...Y, off: 10 }] })]));
  assert.deepEqual(swap.map((x) => x.control), ['Drag in the timeline', 'Plus or Minus and a duration', 'Drag in the timeline']);
  assert.deepEqual(drags(swap), [['00:00:01:15', '00:00:01:15', 2], ['00:00:01:15', '00:00:00:10', 1]]);
  // a drag to a free lane says where the clip must now be, so the owner sees if Final Cut Pro put it elsewhere
  assert.equal(swap[0].check, 'the clip of a0000000000000006 starts at 00:00:01:15 in lane 2, connected to the clip of a0000000000000001 at 00:00:00:00');
  // a new clip in lane 2 over one that stays in lane 1: connected where lane 1 is free, then dragged to its lane
  const up = exact(model([c(1, 0, 100, { conn: [k(5, 0, 40, 10)] })]), model([c(1, 0, 100, { conn: [k(5, 0, 40, 10), k(6, 0, 20, 20, 2)] })]));
  assert.deepEqual(up.map((x) => [x.control, x.at]), [['Mark > Set Range Start, Mark > Set Range End', '00:00:00:20'], ['Edit > Connect to Primary Storyline', '00:00:02:00'], ['Drag in the timeline', '00:00:00:20']]);
  assert.equal(up[2].do, 'Drag the connected clip of a0000000000000006 at 00:00:02:00 in lane 1 to 00:00:00:20 in lane 2, so it connects to the clip of a0000000000000001 at 00:00:00:00.');
  const ops = (steps) => steps.map((x) => `${x.action.op}${x.action.lane ? ` ${x.action.lane}` : ''}`);
  // lane 1 held all along: what holds it waits in a free lane while the new clip comes in
  const K5 = k(5, 0, 100, 0);
  assert.deepEqual(ops(exact(model([c(1, 0, 100, { conn: [K5] })]), model([c(1, 0, 100, { conn: [{ ...K5 }, k(6, 0, 20, 30, 2)] })]))), ['moveConnected 3', 'mark', 'connect 1', 'moveConnected 2', 'moveConnected 1']);
  // a trim that brings a clip connected further on over one still to move: that one waits aside first
  const K7 = k(5, 0, 25, 20); const K8 = k(6, 0, 20, 5);
  assert.deepEqual(ops(exact(model([c(1, 0, 50, { conn: [K7] }), c(2, 0, 50, { conn: [K8] })]), model([c(1, 0, 35, { conn: [{ ...K7, off: 0 }] }), c(2, 0, 50, { conn: [{ ...K8 }] })]))), ['moveConnected 2', 'trimEnd', 'moveConnected 1']);
  // a storyline longer while its clips are replaced than before or after: the clip it reaches waits aside until the old clips go
  const st = (items) => ({ kind: 'story', uid: `u${++n}`, lane: 1, off: 10, items, conn: [], marks: [] });
  const K9 = k(6, 0, 20, 60);
  assert.deepEqual(ops(exact(model([c(1, 0, 100, { conn: [st([c(4, 0, 20), c(5, 0, 20)]), K9] })]), model([c(1, 0, 100, { conn: [st([c(2, 0, 30), c(3, 0, 15)]), { ...K9 }] })]))), ['mark', 'replace', 'moveConnected 2', 'mark', 'insert', 'delete', 'moveConnected 1']);
  // the storyline a step works in stays where the step names it: the clip it reaches moves instead
  const K10 = k(3, 0, 20, 71); const keepClip = c(1, 0, 24);
  const inStory = exact(model([c(4, 0, 200, { conn: [{ ...st([c(6, 0, 20), keepClip]), off: 23 }, K10] })]), model([c(4, 0, 200, { conn: [{ ...st([c(2, 0, 29), { ...keepClip }]), off: 23 }, { ...K10, src: K10.src.add(onGrid(5, R)), dur: 15, off: 76, lane: 2 }] })]));
  assert.deepEqual(inStory.filter((x) => x.action.op === 'moveConnected').map((x) => x.action.target.kind), ['clip']);
  // a new title, whose length the guide does not give: connected where lane 1 is empty from there on,
  // given its length, then dragged to its place
  const title = { kind: 'title', m: null, src: null, dur: 50, uid: `u${++n}`, conn: [], marks: [], off: 10, lane: 2 };
  const K11 = k(5, 0, 60, 300);
  const th = check(model([c(1, 0, 500, { conn: [K11] })]), model([c(1, 0, 500, { conn: [{ ...K11 }, title] })]));
  // the one thing named: the title's text style, which cut0 does not read
  assert.deepEqual([th.left, th.how.unsupported.map((u) => u.step)], [[], ['unread.changed']]);
  const titled = edits(th.how).flatMap((sg) => sg.steps);
  assert.deepEqual(titled.map((x) => [x.action.op, x.at]), [['connectTitle', '00:00:14:10'], ['changeDuration', '00:00:14:10'], ['moveConnected', '00:00:00:10']]);
  // the checker names a step that puts a clip over another in its lane
  const how = { subgoals: [{ label: 'x', steps: [{ do: 'drag', action: { op: 'moveConnected', target: { kind: 'clip', asset: 'a0000000000000006', at: '00:00:00:20', place: 'connected', lane: 2, source: '00:00:00:00' }, at: '00:00:00:20', lane: 1 } }] }] };
  assert.match(perform(model([c(1, 0, 100, { conn: [k(5, 0, 40, 10), k(6, 0, 20, 20, 2)] })]), how).problems.join(), /two connected items over each other: .* in lane 1/);
});

test('a connected storyline the new version does without, holding clips it keeps: they go out of it first, or, all kept as connected clips, it is broken apart', () => {
  const story = (items, off) => ({ kind: 'story', uid: `u${++n}`, lane: 1, off, items, conn: [], marks: [] });
  const X = c(4, 0, 20); const Y = c(5, 0, 30);
  const old = () => model([c(1, 0, 100, { conn: [story([{ ...X }, { ...Y }], 10)] }), c(2, 0, 50)]);
  // one kept as a connected clip on the next clip: dragged out, then the storyline goes
  const out = exact(old(), model([c(1, 0, 100), c(2, 0, 50, { conn: [{ ...X, off: 5, lane: 1 }] })]));
  assert.deepEqual(out.map((x) => x.action.op), ['dragOut', 'dragTo', 'delete']);
  assert.equal(out[0].check, 'the clip of a0000000000000004 is out of its storyline, in lane 1, and the clips that came after it in the storyline close up behind it');
  // one kept in the primary storyline: dragged into it, then the storyline goes
  assert.deepEqual(exact(old(), model([c(1, 0, 100), { ...Y }, c(2, 0, 50)])).map((x) => x.action.op), ['dragIn', 'delete']);
  // both kept as connected clips where they play: Break Apart Clip Items
  const { how, left } = check(old(), model([c(1, 0, 100, { conn: [{ ...X, off: 10, lane: 1 }, { ...Y, off: 30, lane: 1 }] }), c(2, 0, 50)]));
  assert.deepEqual([left, how.unsupported], [[], []]);
  assert.deepEqual(edits(how).map((sg) => [sg.steps.map((x) => x.control), sg.why_source]), [[['Clip > Break Apart Clip Items'], [GUIDE_PAGES.storyline]]]);
  // the guide does not say where Break Apart puts the clips: the step says where each must now be
  assert.equal(edits(how)[0].steps[0].check, 'no storyline is at 00:00:00:10, and its clips are connected clips where they played: the clip of a0000000000000004 starts at 00:00:00:10 in lane 1, connected to the clip of a0000000000000001 at 00:00:00:00; the clip of a0000000000000005 starts at 00:00:01:05 in lane 1, connected to the clip of a0000000000000001 at 00:00:00:00');
  // one the new version has in another lane: one drag, which takes its clips with it
  const lane2 = check(old(), model([c(1, 0, 100, { conn: [{ ...story([{ ...X }, { ...Y }], 10), lane: 2 }] }), c(2, 0, 50)]));
  assert.deepEqual([lane2.left, lane2.how.unsupported, edits(lane2.how).map((sg) => sg.steps.map((x) => x.action.op))], [[], [], [['moveConnected']]]);
  // on a piece a jump cut takes out: the clip it keeps goes out of it before the piece goes
  const Z = c(4, 0, 20);
  assert.deepEqual(exact(model([c(1, 0, 150, { conn: [story([Z, c(5, 0, 30)], 60)] })]), model([c(1, 0, 50), c(1, 100, 50, { conn: [{ ...Z, off: 10, lane: 1 }] })])).map((x) => x.action.op), ['blade', 'blade', 'dragOut', 'dragTo', 'delete']);
});

test('what cut0 cannot make is named in full: where the new version has the item, and how a start trim between frames lands exactly', () => {
  const g25 = grid('25');
  // a clip of the primary storyline into a connected one
  const a = doc(g25, [clipOf(g25, 1, { at: 0, frames: 200, children: [el('spine', { lane: 1, offset: g25.f(50) }, clipOf(g25, 4, { at: 0, frames: 30 }))] }), clipOf(g25, 2, { at: 200, frames: 40 })]);
  const b = doc(g25, [clipOf(g25, 1, { at: 0, frames: 200, children: [el('spine', { lane: 1, offset: g25.f(50) }, clipOf(g25, 4, { at: 0, frames: 30 }), clipOf(g25, 2, { at: 30, frames: 40 }))] })]);
  assert.ok(finalCutHow(a, b, { concepts: new Set() }).unsupported.some((u) => u.text === 'cut0 cannot turn this change into Final Cut steps: item.moved on the clip at 00:00:08:00. Check: it starts at 00:00:03:05, is 00:00:01:15 (40 frames) long, opens on 00:00:00:00 of its source, and is in the storyline at 00:00:02:00.'));
  // a start trim between frames: the length and end it needs, and the range Replace lands it on
  const m50 = { ...media, 3: { rate: RATES['50'], start: new Q(0n), drop: false } };
  const at50 = (from, dur) => ({ kind: 'clip', m: 3, src: onGrid(from, RATES['50']), dur, uid: 'x', conn: [], marks: [] });
  const old = { R: RATES['23.976'], drop: false, tc0: 0, media: m50, primary: [c(1, 0, 48), at50(400, 71)], trans: [] };
  const { how } = check(old, { ...old, primary: [c(1, 0, 48), at50(384, 65)] });
  assert.match(how.unsupported.find((u) => u.step === 'clip.trimmed').text, /Check: it opens on 00:00:07:34 of its source and ends at 00:00:04:17, 00:00:02:17 \(65 frames\) long\. Replace lands it there exactly: in the browser, select the clip of a0000000000000003 and mark the range that starts on frame 00:00:07:34 and ends with frame 00:00:10:19 of its source, then select the clip in the timeline and press Shift-R\./);
});

test('a clip with two connected clips dragged to a later place: what it passed in their lane is still found', () => {
  // four clips with two connected clips each in lane 1; the third goes after the fourth, whose two trade places
  const P = [0, 1, 2, 3].map((i) => c(1 + i, 10 * (1 + i), 50, { conn: [k(2, 100 + i, 8, 2), k(3, 200 + i, 8, 12)] }));
  const nu = [0, 1, 3, 2].map((i) => ({ ...P[i], conn: i === 3 ? [{ ...P[i].conn[0], off: 12 }, { ...P[i].conn[1], off: 2 }] : P[i].conn.map((x) => ({ ...x })) }));
  exact(model(P), model(nu));
});

test('many clips moved, each taking its connected clips along: the work grows with the clips, not faster', () => {
  // clips trimmed past their connected clips, which keep their time on the next clip: hundreds
  // hang outside the clip they are on at once
  const N = 300;
  const prim = Array.from({ length: N }, (_, i) => c(1 + (i % 5), 10 * (i % 50), 50, { conn: [k(2, i, 4, 45)] }));
  const np = prim.map((p) => ({ ...p, dur: 40, conn: [] }));
  prim.forEach((p, i) => { if (i + 1 < N) np[i + 1].conn.push({ ...p.conn[0], off: 5 }); });
  const trimmed = check(model(prim), model(np), 100_000);
  assert.deepEqual([trimmed.left, trimmed.how.unsupported], [[], []]);
  // the first clip, with two connected clips, dragged to the end, and every connected clip nudged
  const P = Array.from({ length: N }, (_, i) => c(1 + (i % 5), 10 * (i % 50), 50, { conn: [k(2, i, 8, 2), k(3, i, 8, 12)] }));
  const late = check(model(P), model([...P.slice(1), P[0]].map((p) => ({ ...p, conn: p.conn.map((x) => ({ ...x, off: x.off + 2 })) }))), 100_000);
  assert.deepEqual([late.left, late.how.unsupported], [[], []]);
});

test('a marker the start trim of its clip leaves off the clip is deleted before the trim, where it is', () => {
  for (const [old, nu, at] of [
    [[c(1, 0, 50, { marks: [5] }), c(2, 0, 50)], [c(1, 10, 40), c(2, 0, 50)], '00:00:00:05'],
    [[c(1, 0, 50, { marks: [20] }), c(2, 0, 50, { marks: [5] })], [c(1, 0, 50, { marks: [20] }), c(2, 10, 40)], '00:00:02:05'],
  ]) {
    const s = exact(model(old), model(nu.map((x, i) => ({ ...x, uid: old[i].uid }))));
    const del = s.find((x) => x.action.op === 'deleteMarker');
    const trim = s.findIndex((x) => /^trim/.test(x.action.op));
    assert.ok(del && s.indexOf(del) < trim, s.map((x) => x.do).join('\n'));
    assert.equal(del.at, at);
  }
});

test('a clip inserted after one whose connected clip is left past its end moves what comes after it later: no step puts the two over each other unnamed', () => {
  // the first clip is trimmed to 35 frames, leaving its connected clip x (at 45) past its end; a
  // clip of 5 frames goes in after it, and y, on the next clip, goes to 40 frames into it
  const shape = (xlen) => {
    const x = k(2, 100, xlen, 45); const y = k(3, 200, 8, 2);
    const A = c(1, 0, 50, { conn: [x] }); const B = c(4, 0, 50, { conn: [y] }); const Z = c(5, 0, 50);
    return [model([A, B, Z]), model([{ ...A, dur: 35, conn: [] }, c(6, 0, 5), { ...B, conn: [{ ...y, off: 40 }, { ...x, off: 5 }] }, Z])];
  };
  // they share time in neither version: the way is cleared before the insert
  const s = exact(...shape(5));
  assert.ok(!s.some((x) => /share time/.test(x.check)));
  // they share time in the old version: the trim parts them and the insert makes them share time
  // again, which its check says
  const t = exact(...shape(10));
  const ins = t.find((x) => x.action.op === 'insert');
  assert.match(ins.check, /the clip of a0000000000000003 at 00:00:01:17 and the clip of a0000000000000002 at 00:00:01:20 share time in lane 1: look at where Final Cut Pro puts them/);
});

test('an edit that puts a connected clip over many others says so in one line, with how many and when', () => {
  const bed = Array.from({ length: 24 }, (_, i) => k(2, 10 * i, 10, 20 * i, -1));
  const long = k(3, 0, 480, 0, -2);
  const s = exact(model([c(1, 0, 500, { conn: [...bed, long] })]), model([c(1, 0, 500, { conn: [...bed, { ...long, lane: -1 }] })]));
  assert.deepEqual(s.map((x) => x.action.op), ['moveConnected']);
  assert.ok(s[0].check.endsWith('; the clip of a0000000000000003 at 00:00:00:00 shares time with 24 connected items in lane -1 from 00:00:00:00 to 00:00:18:20: look at where Final Cut Pro puts them, as it draws connected clips that share time in rows of its own'), s[0].check);
});

test('an edit that makes more pairs than a few checks hold names them in at most three steps of their own, the last counting the rest', () => {
  // long clips on the first clip reach past it; the gap after it goes, and the clip after the gap
  // comes under them with its short clips
  const longs = Array.from({ length: 40 }, (_, i) => k(4, i, 1100, 0, -1));
  const beds = Array.from({ length: 60 }, (_, i) => k(2, 10 * i, 8, 10 * i, -1));
  const s = exact(model([c(1, 0, 600, { conn: longs }), g(600), c(3, 0, 600, { conn: beds })]), model([c(1, 0, 600, { conn: longs }), c(3, 0, 600, { conn: beds })]));
  assert.deepEqual(s.map((x) => x.action.op), ['delete', 'look', 'look', 'look']);
  assert.match(s.at(-1).check, /; \d+ more pairs of connected items share time in lane -1 between \S+ and \S+: look at where Final Cut Pro puts them/);
  assert.ok(s.every((x) => x.check.length <= 2000));
});

test('two connected clips of one medium that start together in one lane are told apart by their length', () => {
  const a = k(2, 0, 20, 10); const b = k(2, 0, 30, 10);
  const s = exact(model([c(1, 0, 100, { conn: [a, b] })]), model([c(1, 0, 100, { conn: [a, { ...b, off: 40 }] })]));
  assert.equal(s[0].do, 'Select the connected clip of a0000000000000002 at 00:00:00:10 in lane 1 (the one 00:00:01:05 (30 frames) long), type +105 (30 frames), and press Return.');
  assert.equal(s[0].action.target.length, '00:00:01:05');
});

test('two connected clips of one medium alike in length and source that start together in one lane are told apart by what the owner sees of them, never by a name of their own', () => {
  const twin = (look, mine = {}) => { const a = { ...k(2, 0, 30, 10), ...mine }; const b = { ...k(2, 0, 30, 10), ...look }; return [model([c(1, 0, 100, { conn: [a, b] })]), model([c(1, 0, 100, { conn: [a, { ...b, off: 40 }] })])]; };
  const said = (look) => exact(...twin(look))[0];
  const at = 'Select the connected clip of a0000000000000002 at 00:00:00:10 in lane 1';
  assert.equal(said({ dis: true }).do, `${at} (the disabled one), type +105 (30 frames), and press Return.`);
  assert.equal(said({ only: 'audio' }).do, `${at} (the audio only one), type +105 (30 frames), and press Return.`);
  assert.equal(said({ only: 'video' }).action.target.shown, 'video only');
  assert.equal(said({ role: 'music' }).do, `${at} (the one with the Music role), type +105 (30 frames), and press Return.`);
  // the other one moves: it is told by what the moved one lacks
  const [o] = twin({ role: 'music' });
  const [plain, music] = o.primary[0].conn;
  assert.equal(exact(o, model([c(1, 0, 100, { conn: [{ ...plain, off: 40 }, music] })]))[0].do, `${at} (the one without the Music role), type +105 (30 frames), and press Return.`);
  // alike in all the owner sees: the same words as ever
  assert.equal(said({}).do, `${at}, type +105 (30 frames), and press Return.`);
  // told apart only by a name, a role or sub-role of the owner's own, or a setting such as the
  // volume: the step says there are two, and the pitfalls say how to pick, with no name shown
  for (const [look, mine] of [[{ name: 'Interview take 2' }], [{ role: 'ownrole' }], [{ vol: -6 }], [{ role: 'dialogue.Zebra-Boom' }, { role: 'dialogue.Mango-Lav' }]]) {
    const { how } = check(...twin(look, mine));
    const step = edits(how).flatMap((sg) => sg.steps)[0];
    assert.equal(step.do, `${at} (one of 2 alike here: see the pitfalls), type +105 (30 frames), and press Return.`);
    assert.deepEqual(how.unsupported.map((u) => [u.step, u.at]), [['clip.alike', '00:00:00:10']]);
    assert.match(how.unsupported[0].text, /^the clip of a0000000000000002 at 00:00:00:10 in lane 1 is one of 2 there alike in all cut0 shows: only a name, a role or sub-role of your own, or a setting such as its volume, an effect or a transform, tells them apart/);
    assert.ok(!/Interview|ownrole|Zebra|Mango/.test(JSON.stringify(how)));
  }
});

test('a clip\'s sub-roles, the owner\'s own names, are compared but never shown: a change to them is a pitfall', () => {
  const a = { ...k(2, 0, 30, 10), role: 'dialogue.Boom-Left' };
  const { how } = check(model([c(1, 0, 100, { conn: [a] })]), model([c(1, 0, 100, { conn: [{ ...a, role: 'dialogue.Lav-Right' }] })]));
  assert.deepEqual(how.unsupported.map((u) => u.step), ['unread.changed']);
  assert.match(how.unsupported[0].text, /the sub-roles of the clip at 00:00:00:10, which cut0 does not read/);
  assert.ok(!/Boom|Lav/.test(JSON.stringify(how)));
});

test('two clips of one medium and range that trade how they look: paired by what the owner sees, unless pairing by their neighbours takes fewer steps', () => {
  const ctl = (old, nu) => exact(old, nu).map((x) => x.control);
  // disabled one and enabled one trade places: two drags, or disable one and enable the other;
  // as many steps either way, so they pair by look
  const swap = (x, y, kids = [[], []]) => [model([c(1, 0, 50), { ...c(3, 10, 40, { conn: kids[0] }), ...x }, c(2, 0, 50), { ...c(3, 10, 40), ...y }, c(4, 0, 50)]),
    model([c(1, 0, 50), { ...c(3, 10, 40, { conn: kids[1] }), ...y }, c(2, 0, 50), { ...c(3, 10, 40), ...x }, c(4, 0, 50)])];
  assert.deepEqual(ctl(...swap({}, { dis: true })), ['Drag in the timeline', 'Drag in the timeline']);
  // a connected clip stays where it is: the drags would take it along and need a third step, so
  // the clips pair by their neighbours
  const kid = k(5, 0, 20, 5);
  assert.deepEqual(ctl(...swap({}, { dis: true }, [[kid], [kid]])), ['Clip > Disable', 'Clip > Enable']);
  // which of video and audio a clip plays is not a step cut0 gives: it is a pitfall, so the drags
  assert.deepEqual(ctl(...swap({ only: 'audio' }, {})), ['Drag in the timeline', 'Drag in the timeline']);
  const { how } = check(model([c(1, 0, 50), c(3, 10, 40)]), model([c(1, 0, 50), { ...c(3, 10, 40), only: 'audio' }]));
  assert.deepEqual(how.unsupported.map((u) => u.step), ['clip.playsChanged']);
  assert.match(how.unsupported[0].text, /the clip at 00:00:02:00 plays its audio only in the new version, and its video and audio before/);
});

test('a disabled clip enabled, beside one like it: the step says which, and the checker sees it done', () => {
  const a = k(2, 0, 30, 10); const b = { ...k(2, 0, 30, 10), dis: true };
  const s = exact(model([c(1, 0, 100, { conn: [a, b] })]), model([c(1, 0, 100, { conn: [a, { ...b, dis: false }] })]));
  assert.deepEqual(s.map((x) => [x.do, x.action.op]), [['Select the clip of a0000000000000002 at 00:00:00:10 in lane 1 (the disabled one) and choose Clip > Enable (V).', 'set']]);
});

test('the checker looks after each step: a pair one step of an edit makes and a later one parts must be named too', () => {
  const X = k(6, 0, 30, 10, 1); const Y = k(5, 0, 30, 10, 2);
  const old = model([c(1, 0, 100, { conn: [X, Y] })]);
  const at = (lane) => ({ kind: 'clip', asset: 'a0000000000000006', at: '00:00:00:10', place: 'connected', lane, source: '00:00:00:00' });
  const step = (from, to) => ({ do: 'Drag it.', why: 'w', check: 'it moved', action: { op: 'moveConnected', target: at(from), at: '00:00:00:10', lane: to } });
  const there = perform(old, { subgoals: [{ label: 'Move', steps: [step(1, 2), step(2, 1)] }], unsupported: [] });
  assert.deepEqual(there.problems.map((x) => x.replace(/^.*: /, '')), [`${X.uid} and ${Y.uid} in lane 2`].map((x) => x.split(' and ').sort().join(' and ')));
});

test('connected items a version holds over each other in one lane: the steps take them as they are, and a step that puts or leaves an item over another says so', () => {
  const X = k(6, 0, 30, 10, -1); const Y = k(5, 0, 30, 30, -1);
  const apart = model([c(1, 0, 100, { conn: [X, { ...Y, lane: -2 }] })]);
  const over = model([c(1, 0, 100, { conn: [X, Y] })]);
  const line = 'the clip of a0000000000000006 at 00:00:00:10 and the clip of a0000000000000005 at 00:00:01:05 share time in lane -1: look at where Final Cut Pro puts them, as it draws connected clips that share time in rows of its own';
  // the new version puts them over each other: the drag says so
  const s = exact(apart, over);
  assert.deepEqual(s.map((x) => x.action.op), ['moveConnected']);
  assert.ok(s[0].check.endsWith(`; ${line}`), s[0].check);
  // the old version has them over each other and the new does not: the drag away is plain
  assert.ok(!/share time/.test(exact(over, apart).map((x) => x.check).join()));
  // untouched: nothing to do, nothing said; a trim of the primary clip after them leaves them be
  assert.deepEqual(exact(over, over), []);
  const longer = exact(model([c(1, 0, 100, { conn: [X, Y] }), c(2, 0, 50)]), model([c(1, 0, 100, { conn: [X, Y] }), c(2, 0, 40)]));
  assert.deepEqual([longer.length, /^trim/.test(longer[0].action.op), /share time/.test(longer[0].check)], [1, true, false]);
  // a trim of one of them that keeps it over the other says so
  const t = exact(over, model([c(1, 0, 100, { conn: [X, { ...Y, dur: 25 }] })]));
  assert.deepEqual([t.length, /^trim/.test(t[0].action.op)], [1, true]);
  assert.ok(t[0].check.endsWith(`; ${line}`), t[0].check);
  // a long clip in lane -1 under every clip, sharing time with one on each, which is moved and
  // trimmed: each pair is named once, at the first step on it
  const N = 6;
  const bed = k(2, 0, 50 * N - 1, 0, -1);
  const kids = Array.from({ length: N }, (_, i) => k(3, 10 * i, 10, 5, -1));
  const under = (f) => model(Array.from({ length: N }, (_, i) => c(1 + (i % 5), 10 * i, 50, { conn: [...(i ? [] : [bed]), f(kids[i])] })));
  const b = exact(under((x) => x), under((x) => ({ ...x, off: 25, dur: 8 })));
  const said = b.map((x) => (x.check.match(/share time in lane -1/g) ?? []).length);
  // two steps on each: a trim, then a nudge
  assert.equal(b.length, 2 * N);
  assert.deepEqual(said, Array.from({ length: N }, () => [1, 0]).flat());
});

test('a guide whose steps name a lane says once what a lane is; one whose steps name none does not', () => {
  const X = k(6, 0, 30, 10, 1);
  const moved = check(model([c(1, 0, 100, { conn: [X] })]), model([c(1, 0, 100, { conn: [{ ...X, lane: 2 }] })]));
  const trimmed = check(model([c(1, 0, 100)]), model([c(1, 0, 90)]));
  assert.deepEqual([moved.left, moved.how.notes.length, trimmed.how.notes], [[], 1, []]);
  // it says what FCPXML documents, and does not promise a lane number is a row on screen
  assert.match(moved.how.notes[0], /lane 1 and up are above the primary storyline \(the main storyline\), lane -1 and down are below it/);
  assert.match(moved.how.notes[0], /Apple does not say that a lane number is a row on screen/);
});

test('every connected item of a long timeline to another lane: the steps take less than the work one guide may take, and give the new version', () => {
  const N = 200; const L = 5;
  const prim = Array.from({ length: N }, (_, i) => c(1, 60 * i, 50, { conn: Array.from({ length: L }, (_, l) => k(2 + ((i + l) % 5), 100 * (l + 1) + i, 30, 10, l + 1)) }));
  const nu = prim.map((p) => ({ ...p, conn: p.conn.map((x) => ({ ...x, lane: (x.lane % L) + 1 })) }));
  assert.ok(MOST_WORK > 0);
  const { how, left } = check(model(prim), model(nu));
  assert.deepEqual([left, how.unsupported], [[], []]);
});

test('a connected clip trimmed earlier or later at another frame rate is placed before the trim by the whole project frames the trim takes', () => {
  // 1 frame of 24 fps media on a 60 fps timeline (and 23.976 on 59.94) is 2.5 timeline frames:
  // the trim moves the start by 3 whole frames, so reach() places the clip 3 frames ahead of its
  // target start (not 2.5), leaving no bogus 1-frame nudge and an exact landing check.
  for (const [projRate, medRate] of [['60', '24'], ['59.94', '23.976']]) {
    const Rp = RATES[projRate];
    const Rm = RATES[medRate];
    const m = {
      1: { rate: Rp, start: new Q(0n), drop: false },
      2: { rate: Rp, start: new Q(0n), drop: false },
      3: { rate: Rm, start: new Q(0n), drop: false },
    };
    const mk = (primary) => ({ R: Rp, drop: false, tc0: 0, media: m, primary, trans: [] });
    const pclip = (id, dur, conn = []) => ({ kind: 'clip', m: id, src: new Q(0n), dur, uid: `p${id}`, conn, marks: [] });
    const c24 = (srcF, dur, off, lane = 1, uid = 'k1') => ({ kind: 'clip', m: 3, src: onGrid(srcF, Rm), dur, uid, off, lane, conn: [], marks: [] });
    const blocker = { kind: 'clip', m: 2, src: new Q(0n), dur: 15, uid: 'blk', off: 0, lane: 1, conn: [], marks: [] };

    // Case 1: connected clip starts at frame 0, blocked from trimming earlier before timeline start
    // (1 source frame earlier = -2.5 project frames -> whole = -3 project frames).
    const sNeg = exact(
      mk([pclip(1, 120, [c24(10, 20, 0, 1)])]),
      mk([pclip(1, 120, [c24(9, 23, 0, 1)])]),
    );
    assert.deepEqual(sNeg.map((x) => x.action.op), ['nudge', 'trimEdge'], `${projRate}/${medRate} neg`);
    assert.equal(sNeg[0].action.frames, 3, `${projRate}/${medRate} placed 3 whole frames ahead`);
    assert.equal(sNeg[1].action.frames, -3, `${projRate}/${medRate} trimmed 3 whole frames earlier`);
    assert.match(sNeg[1].check, /starts at 00:00:00:00 /, `${projRate}/${medRate} check names frame 0`);

    // Case 2: connected clip blocked in lane 1 at its old spot, trimmed 1 source frame later (+3 whole frames).
    const sPos = exact(
      mk([pclip(1, 120, [blocker, c24(10, 20, 15, 1)])]),
      mk([pclip(1, 120, [blocker, c24(11, 17, 18, 2)])]),
    );
    assert.ok(sPos.some((x) => x.action.op === 'trimStart'), `${projRate}/${medRate} pos trimStart`);

    // Case 3: primary clip dragged out to a connected clip at frame 0 and trimmed 1 source frame earlier.
    const sDrag = exact(
      mk([pclip(1, 120), { kind: 'clip', m: 3, src: onGrid(10, Rm), dur: 20, uid: 'd1', conn: [], marks: [] }]),
      mk([pclip(1, 120, [c24(9, 23, 0, 1, 'd1')])]),
    );
    assert.ok(sDrag.some((x) => x.action.op === 'dragOut'), `${projRate}/${medRate} dragOut`);
    const trimStep = sDrag.find((x) => x.action.op === 'trimEdge');
    assert.equal(trimStep.action.frames, -3);
    assert.match(trimStep.check, /starts at 00:00:00:00 /);

    // Case 4: seed 555 mixed-rate sweep at 60 on 24 and 59.94 on 23.976 (non-drop).
    const missed = [];
    for (const seed of [555, 556, 557, 558, 559, 560]) {
      const r = rng(seed);
      const old = makeOld(r, { mixed: true });
      old.R = Rp;
      old.drop = false;
      for (const id of Object.keys(old.media)) {
        old.media[id].rate = Rm;
        old.media[id].drop = false;
        old.media[id].start = new Q(0n);
      }
      const { s: nu, done } = edit(old, r, r.int(1, 4));
      const { how, left } = check(old, nu);
      if (left.length && !how.unsupported.length) missed.push(`${projRate}/${medRate} seed ${seed} (${done.join(', ')}): ${left.join('; ')}`);
    }
    assert.deepEqual(missed, []);
  }
});

test('two-guide comparison checks the working copy before picking the shorter guide', () => {
  const g25 = grid('25');
  const retime = [el('timeMap', {}, el('timept', { time: g25.f(0), value: g25.f(0) }), el('timept', { time: g25.f(10), value: g25.f(10) }), el('timept', { time: g25.f(30), value: g25.f(25) }), el('timept', { time: g25.f(50), value: g25.f(50) }))];
  const kids = (count) => Array.from({ length: count }, (_, i) => clipOf(g25, 2, { at: 15 + (i % 4) * 4, from: i * 10, frames: 4, lane: i + 1 }));
  // Two clips of media 3 with identical source range (10..50) swap places; one is disabled and retimed,
  // the other is enabled and trimmed. Pairing by neighbours (byLook: false) is shorter (10 steps + 1
  // unsupported = 11) than pairing by look (16 steps, 0 unsupported), yet byLook: false cannot trim
  // the retimed clip and leaves the working copy unlike the new version. finalCutHow must keep the
  // guide whose working copy matches the new version.
  const oldXml = doc(g25, [
    clipOf(g25, 1, { at: 0, frames: 50 }),
    clipOf(g25, 3, { at: 50, from: 10, frames: 40, enabled: '0', children: retime }),
    clipOf(g25, 2, { at: 90, frames: 50 }),
    clipOf(g25, 3, { at: 140, from: 10, frames: 40, children: kids(12) }),
    clipOf(g25, 4, { at: 180, frames: 50 }),
  ]);
  const newXml = doc(g25, [
    clipOf(g25, 1, { at: 0, frames: 50 }),
    clipOf(g25, 3, { at: 50, from: 11, frames: 39 }),
    clipOf(g25, 2, { at: 89, frames: 50 }),
    clipOf(g25, 3, { at: 139, from: 10, frames: 40, enabled: '0', children: [...retime, ...kids(12)] }),
    clipOf(g25, 4, { at: 179, frames: 50 }),
  ]);
  const how = finalCutHow(oldXml, newXml, { concepts: new Set() });
  assert.deepEqual(how.unsupported, [], 'working-copy-clean guide beats shorter guide with working-copy differences');
  assert.equal(how.subgoals.reduce((sum, sg) => sum + sg.steps.length, 0), 16);

  // Reverse: byLook: true leaves working-copy differences (cannot trim the retimed clip), while
  // byLook: false reaches the new version cleanly even with more steps.
  const oldRev = doc(g25, [
    clipOf(g25, 1, { at: 0, frames: 50 }),
    clipOf(g25, 3, { at: 50, from: 10, frames: 40, enabled: '0' }),
    clipOf(g25, 2, { at: 90, frames: 50 }),
    clipOf(g25, 3, { at: 140, from: 10, frames: 40, children: [...retime, ...kids(4)] }),
    clipOf(g25, 4, { at: 180, frames: 50 }),
  ]);
  const newRev = doc(g25, [
    clipOf(g25, 1, { at: 0, frames: 50 }),
    clipOf(g25, 3, { at: 50, from: 11, frames: 39 }),
    clipOf(g25, 2, { at: 89, frames: 50 }),
    clipOf(g25, 3, { at: 139, from: 10, frames: 40, enabled: '0', children: [...retime, ...kids(4)] }),
    clipOf(g25, 4, { at: 179, frames: 50 }),
  ]);
  const howRev = finalCutHow(oldRev, newRev, { concepts: new Set() });
  assert.deepEqual(howRev.unsupported, [], 'working-copy-clean byLook:false guide beats broken byLook:true guide');
});
