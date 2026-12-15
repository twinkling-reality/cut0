// "Show me how": the changes between two versions as steps in Final Cut Pro's own commands, with
// the guide page each comes from. Synthetic FCPXML pairs, frame exact on 23.976, 25 and 29.97.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { grid, doc, clipOf, el } from './fcpxml-fixtures.mjs';
import { finalCutHow, GUIDE_PAGES, SKIMMING } from '../src/fcp/steps.mjs';
import { timecodeOf } from '../src/time.mjs';

const ALL = new Set(JSON.parse(fs.readFileSync(new URL('../src/concepts.json', import.meta.url), 'utf8')).concepts.map((c) => c.id));
const GRIDS = [['23.976', false], ['25', false], ['29.97', true]];
const how = (a, b, opts = {}) => finalCutHow(a, b, { concepts: ALL, evidence: ['x2', 'x1'], ...opts });
// the steps of a guide's edits, after the first that turns off skimming
const edits = (r) => r.subgoals.filter((sg) => sg.label !== SKIMMING);
const steps = (r) => edits(r).flatMap((sg) => sg.steps.map((s) => ({ ...s, pages: sg.why_source })));
const tcOf = (g, drop) => (n) => timecodeOf(g.rate.mul(0).add(n).div(g.rate), g.rate, { drop });
const page = (k) => GUIDE_PAGES[k];

test('every guide page is a Final Cut Pro 13.0 User Guide page', () => {
  for (const url of Object.values(GUIDE_PAGES)) assert.match(url, /^https:\/\/support\.apple\.com\/guide\/final-cut-pro\/[a-z0-9-]+\/13\.0\/mac\/27$/);
});

test('a blade, at the frame, on 23.976, 25 and 29.97 drop frame', () => {
  for (const [name, drop] of GRIDS) {
    const g = grid(name);
    const tc = tcOf(g, drop);
    const a = doc(g, [clipOf(g, 1, { at: 0, frames: 100 }), clipOf(g, 2, { at: 100, frames: 50 })], { drop });
    const b = doc(g, [clipOf(g, 1, { at: 0, frames: 37 }), clipOf(g, 1, { at: 37, from: 37, frames: 63 }), clipOf(g, 2, { at: 100, frames: 50 })], { drop });
    const r = how(a, b);
    assert.equal(edits(r).length, 1, name);
    const [s] = steps(r);
    assert.equal(s.control, 'Trim > Blade');
    assert.equal(s.at, tc(37));
    assert.equal(s.do, `Move the playhead to ${tc(37)} (press Control-P, type ${tc(37).replace(/[:;]/g, '')}, press Return), select the clip under it, and choose Trim > Blade (Command-B).`);
    assert.deepEqual(s.pages, [page('blade'), page('timecode')]);
    assert.equal(s.who, 'owner');
    assert.deepEqual(s.evidence, ['x2', 'x1']);
    assert.ok(s.why && s.check);
  }
  assert.equal(tcOf(grid('29.97'), true)(37), '00:00:01;07');
  assert.equal(tcOf(grid('23.976'), false)(37), '00:00:01:13');
});

test('steps that work at the playhead start by turning skimming off, since with it on an edit made by its shortcut goes to the skimmer', () => {
  const g = grid('25');
  const a = doc(g, [clipOf(g, 1, { at: 0, frames: 100 }), clipOf(g, 2, { at: 100, frames: 50 })]);
  const r = how(a, doc(g, [clipOf(g, 1, { at: 0, frames: 37 }), clipOf(g, 1, { at: 37, from: 37, frames: 63 }), clipOf(g, 2, { at: 100, frames: 50 })]));
  const [first] = r.subgoals;
  assert.equal(first.label, 'Turn off skimming');
  assert.deepEqual(first.why_source, [page('skimming'), page('insert')]);
  assert.deepEqual(first.steps.map((x) => [x.control, x.do, x.at]), [['View > Skimming', 'If the Skimming button is highlighted, click it to turn skimming off (or choose View > Skimming, or press S).', '00:00:00:00']]);
  assert.deepEqual(r.subgoals.slice(1).flatMap((sg) => sg.steps).map((x) => x.control), ['Trim > Blade']);
  // Replace with Gap works on the clip selected, wherever the playhead is
  const gap = how(a, doc(g, [el('gap', { offset: '0s', duration: g.f(100) }), clipOf(g, 2, { at: 100, frames: 50 })]));
  assert.deepEqual(gap.subgoals.flatMap((sg) => sg.steps).map((x) => x.control), ['Edit > Replace with Gap']);
});

test('a section taken out of a clip: two blades and a ripple delete, linked to the jump cut', () => {
  for (const [name, drop] of GRIDS) {
    const g = grid(name);
    const tc = tcOf(g, drop);
    const a = doc(g, [clipOf(g, 1, { at: 0, frames: 100 })], { drop });
    const b = doc(g, [clipOf(g, 1, { at: 0, frames: 30 }), clipOf(g, 1, { at: 30, from: 60, frames: 40 })], { drop });
    const r = how(a, b);
    const s = steps(r);
    assert.deepEqual(s.map((x) => [x.control, x.at]), [['Trim > Blade', tc(30)], ['Trim > Blade', tc(60)], ['Edit > Delete', tc(30)]], name);
    assert.equal(s[2].technique, 'jump-cut');
    assert.ok(s[2].pages.includes(page('remove')));
  }
});

test('a clip at 200% cut in two, and a jump cut out of it: lengths in the timeline come through its time map', () => {
  for (const [name, drop] of GRIDS) {
    const g = grid(name);
    const tc = tcOf(g, drop);
    // Final Cut keeps the clip's time map on each piece; the second starts later in the map's time.
    const map = () => el('timeMap', {}, el('timept', { time: g.f(0), value: g.f(0), interp: 'linear' }), el('timept', { time: g.f(100), value: g.f(200), interp: 'linear' }));
    const a = doc(g, [clipOf(g, 1, { at: 0, frames: 100, children: [map()] })], { drop });
    const cut = doc(g, [clipOf(g, 1, { at: 0, frames: 40, children: [map()] }), clipOf(g, 1, { at: 40, from: 40, frames: 60, children: [map()] })], { drop });
    const r = how(a, cut);
    assert.deepEqual(steps(r).map((x) => [x.control, x.at]), [['Trim > Blade', tc(40)]], name);
    assert.deepEqual(r.unsupported, [], name);
    // 20 frames of the timeline (40 of the source) taken out at 40
    const jumped = doc(g, [clipOf(g, 1, { at: 0, frames: 40, children: [map()] }), clipOf(g, 1, { at: 40, from: 60, frames: 40, children: [map()] })], { drop });
    const j = how(a, jumped);
    const s = steps(j);
    assert.deepEqual(s.map((x) => [x.control, x.at]), [['Trim > Blade', tc(40)], ['Trim > Blade', tc(60)], ['Edit > Delete', tc(40)]], name);
    assert.match(s[2].do, /^Select the 20 frames? piece between/, name);
    assert.deepEqual(j.unsupported, [], name);
  }
});

test('trims: the start shortened to the playhead, the end lengthened by typing frames', () => {
  for (const [name, drop, typed] of [['23.976', false, '106'], ['25', false, '105'], ['29.97', true, '100']]) {
    const g = grid(name);
    const tc = tcOf(g, drop);
    const a = doc(g, [clipOf(g, 1, { at: 0, frames: 100 }), clipOf(g, 2, { at: 100, frames: 50 })], { drop });
    const b = doc(g, [clipOf(g, 1, { at: 0, from: 12, frames: 88 }), clipOf(g, 2, { at: 88, frames: 80 })], { drop });
    const s = steps(how(a, b));
    assert.deepEqual(s.map((x) => [x.control, x.at]), [['Trim > Trim Start', tc(12)], ['Clip edge, then + or - and a duration', tc(138)]], name);
    assert.match(s[1].do, new RegExp(`type \\+${typed} \\(30 frames\\), and press Return`));
    assert.equal(s[1].do, `Click the end edge of the clip at ${tc(88)} (at ${tc(138)}) so it highlights, type +${typed} (30 frames), and press Return.`, name);
    assert.ok(s[0].pages.includes(page('trim')));
  }
});

test('a removed clip is a ripple delete; a gap in its place is Replace with Gap', () => {
  const g = grid('25');
  const a = doc(g, [clipOf(g, 1, { at: 0, frames: 50 }), clipOf(g, 2, { at: 50, frames: 50 }), clipOf(g, 3, { at: 100, frames: 50 })]);
  const rippled = doc(g, [clipOf(g, 1, { at: 0, frames: 50 }), clipOf(g, 3, { at: 50, frames: 50 })]);
  const lifted = doc(g, [clipOf(g, 1, { at: 0, frames: 50 }), el('gap', { offset: g.f(50), duration: g.f(50) }), clipOf(g, 3, { at: 100, frames: 50 })]);
  assert.deepEqual(steps(how(a, rippled)).map((x) => [x.control, x.at]), [['Edit > Delete', '00:00:02:00']]);
  assert.deepEqual(steps(how(a, lifted)).map((x) => [x.control, x.at]), [['Edit > Replace with Gap', '00:00:02:00']]);
});

test('roll, slip and slide edits with the Trim tool', () => {
  const g = grid('29.97');
  const tc = tcOf(g, true);
  const a = doc(g, [clipOf(g, 1, { at: 0, frames: 50 }), clipOf(g, 2, { at: 50, frames: 50 })], { drop: true });
  const rolled = doc(g, [clipOf(g, 1, { at: 0, frames: 60 }), clipOf(g, 2, { at: 60, from: 10, frames: 40 })], { drop: true });
  const roll = steps(how(a, rolled));
  assert.deepEqual(roll.map((x) => [x.control, x.at]), [['Trim > Extend Edit', tc(60)]]);
  assert.match(roll[0].do, new RegExp(`click the edit point at ${tc(50)}`));
  assert.ok(roll[0].pages.includes(page('roll')));
  const slipped = doc(g, [clipOf(g, 1, { at: 0, from: 20, frames: 50 }), clipOf(g, 2, { at: 50, frames: 50 })], { drop: true });
  const slip = steps(how(a, slipped));
  assert.deepEqual(slip.map((x) => x.control), ['Trim tool']);
  assert.match(slip[0].do, /until the first frame is 00:00:00;20 of its source/);
  const three = doc(g, [clipOf(g, 1, { at: 0, frames: 50 }), clipOf(g, 2, { at: 50, frames: 30 }), clipOf(g, 3, { at: 80, frames: 50 })], { drop: true });
  const slid = doc(g, [clipOf(g, 1, { at: 0, frames: 60 }), clipOf(g, 2, { at: 60, frames: 30 }), clipOf(g, 3, { at: 90, from: 10, frames: 40 })], { drop: true });
  const slide = steps(how(three, slid));
  assert.deepEqual(slide.map((x) => [x.control, x.at]), [['Trim tool (Option-drag)', tc(60)]]);
  assert.ok(slide[0].pages.includes(page('slide')));
});

test('insert, append and connect, with the source range marked in the browser: each storyline first, then what connects to it', () => {
  const g = grid('23.976');
  const tc = tcOf(g, false);
  const a = doc(g, [clipOf(g, 1, { at: 0, frames: 50 }), clipOf(g, 2, { at: 50, frames: 50 })]);
  const b = doc(g, [
    clipOf(g, 1, { at: 0, frames: 50, children: [clipOf(g, 5, { at: 10, frames: 10, lane: 1 })] }),
    clipOf(g, 3, { at: 50, from: 100, frames: 25 }), clipOf(g, 2, { at: 75, frames: 50 }), clipOf(g, 4, { at: 125, frames: 25 }),
  ]);
  const s = steps(how(a, b));
  assert.deepEqual(s.map((x) => [x.control, x.at]), [
    ['Mark > Set Range Start, Mark > Set Range End', tc(50)], ['Edit > Insert', tc(50)],
    ['Mark > Set Range Start, Mark > Set Range End', tc(125)], ['Edit > Append to Storyline', tc(125)],
    ['Mark > Set Range Start, Mark > Set Range End', tc(10)], ['Edit > Connect to Primary Storyline', tc(10)],
  ]);
  assert.match(s[0].do, new RegExp(`starts on frame ${tc(100)} and ends with frame ${tc(124)} of its source`));
  assert.ok(s[1].pages.includes(page('insert')) && s[3].pages.includes(page('append')) && s[5].pages.includes(page('connect')));
  // A first version from nothing: every clip appended in order.
  const first = steps(how(null, a));
  assert.deepEqual(first.filter((x) => x.control.startsWith('Edit')).map((x) => [x.control, x.at]), [['Edit > Append to Storyline', tc(0)], ['Edit > Append to Storyline', tc(50)]]);
});

test('a new clip comes with its settings: the source range it uses, its speed, then its sound and effects', () => {
  const g = grid('25');
  const tc = tcOf(g, false);
  const fx = [['e2', 'Gaussian Blur', 'FFGaussianBlur']];
  const a = doc(g, [clipOf(g, 1, { at: 0, frames: 50 })], { effects: fx });
  const b = doc(g, [clipOf(g, 1, { at: 0, frames: 50 }), clipOf(g, 2, { at: 50, from: 10, frames: 100, audioRole: 'dialogue', children: [
    el('timeMap', {}, el('timept', { time: g.f(10), value: g.f(10), interp: 'linear' }), el('timept', { time: g.f(110), value: g.f(60), interp: 'linear' })),
    el('adjust-volume', { amount: '-6dB' }), el('filter-video', { ref: 'e2' })] })], { effects: fx });
  const s = steps(how(a, b));
  assert.deepEqual(s.map((x) => [x.control, x.at, x.value ?? null]), [
    ['Mark > Set Range Start, Mark > Set Range End', tc(50), null], ['Edit > Append to Storyline', tc(50), null], ['Retime > Custom', tc(50), '50%'],
    ['Audio inspector > Volume', tc(50), '-6 dB'], ['Effects browser', tc(50), 'Gaussian Blur'],
  ]);
  assert.match(s[0].do, /starts on frame 00:00:00:10 and ends with frame 00:00:02:09 of its source, 00:00:02:00 \(50 frames\) long/);
});

test('a clip moved in its storyline, and one lifted out of it', () => {
  const g = grid('25');
  const a = doc(g, [clipOf(g, 1, { at: 0, frames: 50 }), clipOf(g, 2, { at: 50, frames: 50 }), clipOf(g, 3, { at: 100, frames: 50 })]);
  const moved = doc(g, [clipOf(g, 2, { at: 0, frames: 50 }), clipOf(g, 3, { at: 50, frames: 50 }), clipOf(g, 1, { at: 100, frames: 50 })]);
  const m = steps(how(a, moved));
  assert.deepEqual(m.map((x) => [x.control, x.at]), [['Drag in the timeline', '00:00:04:00']]);
  assert.ok(m[0].pages.includes(page('arrange')));
  const lifted = doc(g, [clipOf(g, 1, { at: 0, frames: 50 }), el('gap', { offset: g.f(50), duration: g.f(50) }, clipOf(g, 2, { at: 0, frames: 50, lane: 1 })), clipOf(g, 3, { at: 100, frames: 50 })]);
  assert.deepEqual(steps(how(a, lifted)).map((x) => x.control), ['Edit > Lift from Storyline']);
});

test('speed: slow motion, a speed ramp, a hold and a reverse, each linked to its technique', () => {
  const g = grid('25');
  const map = (...pts) => el('timeMap', {}, ...pts.map(([t, v]) => el('timept', { time: g.f(t), value: `${v < 0 ? '-' : ''}${g.f(Math.abs(v))}`, interp: 'linear' })));
  const a = doc(g, [clipOf(g, 1, { at: 0, frames: 100 })]);
  const slow = doc(g, [clipOf(g, 1, { at: 0, frames: 200, children: [map([0, 0], [200, 100])] })]);
  const s1 = steps(how(a, slow));
  assert.deepEqual(s1.map((x) => [x.control, x.value, x.technique]), [['Retime > Custom', '50%', 'slow-motion']]);
  assert.ok(s1[0].pages.includes(page('speed')));
  // Two speeds that change at once are not a ramp; a speed transition between them makes one.
  const abrupt = doc(g, [clipOf(g, 1, { at: 0, frames: 150, children: [map([0, 0], [50, 50], [150, 100])] })]);
  const s2 = steps(how(a, abrupt));
  assert.deepEqual(s2.map((x) => x.control), ['Retime > Show Retime Editor', 'Retime > Blade Speed', 'Retime > Custom', 'Retime > Custom']);
  assert.deepEqual(s2.slice(2).map((x) => [x.value, x.technique ?? null]), [['100%', null], ['50%', 'slow-motion']]);
  assert.ok(s2.every((x) => x.technique !== 'speed-ramp'));
  const pt = (t, v, extra = {}) => el('timept', { time: g.f(t), value: g.f(v), interp: 'smooth2', ...extra });
  const ramp = doc(g, [clipOf(g, 1, { at: 0, frames: 150, children: [el('timeMap', {}, pt(0, 0), pt(50, 50, { inTime: g.f(5), outTime: g.f(5) }), pt(150, 100))] })]);
  const s4 = steps(how(a, ramp));
  assert.deepEqual(s4.slice(-1).map((x) => [x.control, x.technique]), [['Retime > Speed Transitions', 'speed-ramp']]);
  assert.ok(s4.at(-1).pages.includes(page('speedTransitions')));
  const hold = doc(g, [clipOf(g, 1, { at: 0, frames: 125, children: [map([0, 0], [50, 50], [75, 50], [125, 100])] })]);
  const s3 = steps(how(a, hold));
  assert.deepEqual(s3.map((x) => [x.control, x.at, x.technique ?? null]), [['Retime > Hold', '00:00:02:00', 'freeze-frame']]);
  const back = doc(g, [clipOf(g, 1, { at: 0, frames: 100, children: [map([0, 100], [100, 0])] })]);
  assert.deepEqual(steps(how(a, back)).map((x) => x.control), ['Retime > Reverse Clip']);
  // Backwards at twice the speed keeps its rate: the Custom Speed window has the direction and the rate.
  const fast = steps(how(a, doc(g, [clipOf(g, 1, { at: 0, frames: 50, children: [map([0, 100], [50, 0])] })])));
  assert.deepEqual(fast.map((x) => [x.control, x.value]), [['Retime > Custom', '-200%']]);
  assert.match(fast[0].do, /select Reverse as the direction, with Ripple selected, set Rate to 200%/);
});

test('transitions: a cross dissolve, a dip to colour, a fade from black, one removed, one longer', () => {
  const g = grid('29.97');
  const tc = tcOf(g, true);
  const fx = [['e1', 'Cross Dissolve', 'FxPlug:CrossDissolve'], ['e2', 'Fade To Color', 'FxPlug:FadeToColor']];
  const tr = (ref, at, frames) => el('transition', { name: ref === 'e1' ? 'Cross Dissolve' : 'Fade To Color', offset: g.f(at), duration: g.f(frames) }, el('filter-video', { ref }));
  const base = [clipOf(g, 1, { at: 0, frames: 60 }), clipOf(g, 2, { at: 60, frames: 60 }), clipOf(g, 3, { at: 120, frames: 60 })];
  const a = doc(g, base, { drop: true, effects: fx });
  const b = doc(g, [tr('e1', 0, 30), base[0], tr('e1', 45, 30), base[1], tr('e2', 105, 30), base[2]], { drop: true, effects: fx });
  const s = steps(how(a, b));
  assert.deepEqual(s.filter((x) => x.control !== 'Modify > Change Duration').map((x) => [x.control, x.at, x.technique]), [
    ['Edit > Add Cross Dissolve', tc(0), 'fade'], ['Edit > Add Cross Dissolve', tc(60), 'dissolve'], ['Transitions browser', tc(120), 'dip-to-color'],
  ]);
  assert.ok(s.every((x) => x.pages.includes(page('transition'))));
  const longer = doc(g, [tr('e1', 0, 30), base[0], tr('e1', 40, 40), base[1], tr('e2', 105, 30), base[2]], { drop: true, effects: fx });
  assert.deepEqual(steps(how(b, longer)).map((x) => [x.control, x.value]), [['Modify > Change Duration', '00:00:01;10 (40 frames)']]);
  const removed = steps(how(b, doc(g, [tr('e1', 0, 30), base[0], base[1], tr('e2', 105, 30), base[2]], { drop: true, effects: fx })));
  assert.deepEqual(removed.map((x) => [x.control, x.at, x.technique]), [['Delete', tc(60), 'hard-cut']]);
});

test('sound: volume, silence, keyframes, fades, and J and L cuts', () => {
  const g = grid('25');
  const tc = tcOf(g, false);
  const a = doc(g, [clipOf(g, 1, { at: 0, frames: 100 }), clipOf(g, 2, { at: 100, frames: 100 }), clipOf(g, 3, { at: 200, from: 50, frames: 100 })]);
  const vol = (amount, ...kids) => el('adjust-volume', { amount }, ...kids);
  const b = doc(g, [
    clipOf(g, 1, { at: 0, frames: 100, children: [vol('-6dB', el('param', { name: 'amount' }, el('fadeIn', { type: 'linear', duration: g.f(10) })))] }),
    clipOf(g, 2, { at: 100, frames: 100, children: [vol('-96dB')] }),
    clipOf(g, 3, { at: 200, from: 50, frames: 100, audioStart: g.f(38), audioDuration: g.f(124) }),
  ]);
  const s = steps(how(a, b));
  const pick = (c) => s.filter((x) => x.control === c).map((x) => [x.at, x.value ?? null, x.technique ?? null]);
  assert.deepEqual(pick('Audio inspector > Volume'), [[tc(0), '-6 dB', null]]);
  assert.deepEqual(pick('Modify > Adjust Volume > Silence'), [[tc(100), null, 'silence']]);
  assert.deepEqual(pick('Fade handle'), [[tc(0), 'fade in 10 frames, Linear', null]]);
  assert.deepEqual(pick('Clip > Expand Audio').map(([t]) => t), [tc(200)]);
  const edges = s.filter((x) => x.control === 'Audio edge');
  assert.deepEqual(edges.map((x) => [x.value, x.technique]), [['starts 12 frames before the picture', 'j-cut'], ['ends 12 frames after the picture', 'l-cut']]);
  assert.ok(edges.every((x) => x.pages.includes(page('split'))));
});

test('titles, roles, disabling, effects, transform, crop and markers', () => {
  const g = grid('25');
  const tc = tcOf(g, false);
  const fx = [['e1', 'Basic Title'], ['e2', 'Gaussian Blur', 'FFGaussianBlur'], ['e3', 'Color Board', 'FFColorBoard'], ['e4', 'Lower Third Bars']];
  const title = (words, at, ref = 'e1') => el('title', { ref, lane: 1, offset: g.f(at), duration: g.f(50) }, el('text', {}, el('text-style', {}, words)));
  const a = doc(g, [clipOf(g, 1, { at: 0, frames: 100, children: [title('Kumquat one', 10)] }), clipOf(g, 2, { at: 100, frames: 100 })], { effects: fx });
  const b = doc(g, [
    clipOf(g, 1, { at: 0, frames: 100, audioRole: 'music', children: [title('Kumquat two', 10), title('Kumquat three', 60, 'e4'),
      el('adjust-transform', { position: '10 0', scale: '1.2 1.2' }), el('adjust-crop', { mode: 'trim' }, el('trim-rect', { left: '5' })),
      el('marker', { start: g.f(20), duration: g.f(1), value: 'Zebra' }), el('filter-video', { ref: 'e3' })] }),
    clipOf(g, 2, { at: 100, frames: 100, enabled: '0', children: [el('filter-video', { ref: 'e3' }), el('filter-video', { ref: 'e2' }, el('param', { name: 'Amount', value: '30' }))] }),
  ], { effects: fx });
  const s = steps(how(a, b));
  const by = (c) => s.filter((x) => x.control === c);
  assert.equal(by('Edit > Connect Title > Basic Title').length, 0, 'the first title changed text, not template');
  assert.deepEqual(by('Text inspector').map((x) => x.at), [tc(10)]);
  assert.deepEqual(by('Titles and Generators sidebar').map((x) => [x.at, x.technique]), [[tc(60), 'title-card']]);
  // another template in a title's place: Replace from Start keeps its length, which Change Duration then sets
  const c2 = doc(g, [clipOf(g, 1, { at: 0, frames: 100, children: [title('Kumquat one', 10, 'e4')] }), clipOf(g, 2, { at: 100, frames: 100 })], { effects: fx });
  const swapped = steps(how(a, c2));
  assert.deepEqual(swapped.map((x) => x.control), ['Replace from Start', 'Modify > Change Duration']);
  assert.match(swapped[0].do, /drag it onto the title at 00:00:00:10, and choose Replace from Start;/);
  assert.ok(swapped[1].pages.includes(GUIDE_PAGES.trim) && swapped[0].pages.includes(GUIDE_PAGES.replace));
  assert.deepEqual(by('Modify > Assign Audio Roles').map((x) => x.value), ['Music']);
  assert.deepEqual(by('Clip > Disable').map((x) => x.at), [tc(100)]);
  assert.deepEqual(by('Effects browser').map((x) => [x.value, x.technique ?? null]), [['Color Board', 'color-grade'], ['Color Board', 'color-grade'], ['Gaussian Blur', null]], 'a colour effect across two shots is a grade');
  assert.deepEqual(by('Video inspector > Gaussian Blur > Amount').map((x) => x.value), ['30']);
  assert.deepEqual(by('Video inspector > Transform > Position X').map((x) => x.value), ['108 px']);
  assert.deepEqual(by('Video inspector > Transform > Scale (All)').map((x) => x.value), ['120%']);
  assert.deepEqual(by('Video inspector > Crop > Left').map((x) => x.value), ['54 px']);
  assert.deepEqual(by('Mark > Markers > Add Marker').map((x) => x.at), [tc(20)]);
  assert.ok(!JSON.stringify(s).includes('Kumquat') && !JSON.stringify(s).includes('Zebra') && !JSON.stringify(s).includes('Volumes'), 'no title or marker text, no path');
});

test('each step is timed on the timeline as the steps before it leave it: a clip deleted after an insert is where the insert moved it', () => {
  const g = grid('25');
  const a = doc(g, [clipOf(g, 1, { at: 0, frames: 250 }), clipOf(g, 2, { at: 250, frames: 250 }), clipOf(g, 3, { at: 500, frames: 250 })]);
  const b = doc(g, [clipOf(g, 1, { at: 0, frames: 225 }), clipOf(g, 4, { at: 225, frames: 150 }), clipOf(g, 3, { at: 375, frames: 250 })]);
  assert.deepEqual(steps(how(a, b)).map((x) => [x.control, x.at]), [
    ['Trim > Trim End', '00:00:09:00'], ['Mark > Set Range Start, Mark > Set Range End', '00:00:09:00'], ['Edit > Insert', '00:00:09:00'], ['Edit > Delete', '00:00:15:00'],
  ]);
});

test('a clip pairs with one in the same place first, then in storyline order, never by the nearer time', () => {
  const g = grid('25');
  // The primary clip keeps only frames 200 to 250; more of the same media comes in connected elsewhere.
  const a = doc(g, [clipOf(g, 1, { at: 0, frames: 250 }), clipOf(g, 2, { at: 250, frames: 500 })]);
  const b = doc(g, [clipOf(g, 1, { at: 0, from: 200, frames: 50 }), clipOf(g, 2, { at: 50, frames: 500, children: [clipOf(g, 1, { at: 300, from: 0, frames: 150, lane: 1 })] })]);
  assert.deepEqual(steps(how(a, b)).map((x) => x.control), ['Trim > Trim Start', 'Mark > Set Range Start, Mark > Set Range End', 'Edit > Connect to Primary Storyline']);
  // 80 pieces of one shot, each a frame shorter at its start: 80 trims, no moves, however far the ripple goes.
  const g2 = grid('29.97');
  const c = doc(g2, Array.from({ length: 80 }, (_, i) => clipOf(g2, 1, { at: i * 60, frames: 60 })));
  const d = doc(g2, Array.from({ length: 80 }, (_, i) => clipOf(g2, 1, { at: i * 59, from: 1, frames: 59 })));
  assert.deepEqual(how(c, d).counts, { 'clip.trimmed': 80 });
});

test('times at 1001 rates land on their frame: keyframes, a hold and a J cut on 23.976, 29.97 and 59.94', () => {
  for (const [name, drop] of [['23.976', false], ['29.97', true], ['59.94', true]]) {
    const g = grid(name);
    const tc = tcOf(g, drop);
    const a = doc(g, [clipOf(g, 1, { at: 0, frames: 100 })], { drop });
    const keys = (...pairs) => el('keyframeAnimation', {}, ...pairs.map(([f, value]) => el('keyframe', { time: g.f(f), value })));
    const kf = doc(g, [clipOf(g, 1, { at: 0, frames: 100, children: [el('adjust-transform', {}, el('param', { name: 'position' }, keys([2, '0 0'], [7, '10 0'])))] })], { drop });
    assert.deepEqual(steps(how(a, kf)).map((x) => [x.control, x.at, x.value]), [['Video inspector > Transform > Position', tc(2), 'X 0 px, Y 0 px'], ['Video inspector > Transform > Position', tc(7), 'X 108 px, Y 0 px']], name);
    const map = (...pts) => el('timeMap', {}, ...pts.map(([t, v]) => el('timept', { time: g.f(t), value: g.f(v), interp: 'linear' })));
    const hold = doc(g, [clipOf(g, 1, { at: 0, frames: 123, children: [map([0, 0], [52, 52], [75, 52], [123, 100])] })], { drop });
    assert.deepEqual(steps(how(a, hold)).map((x) => x.at), [tc(52)], name);
    const a2 = doc(g, [clipOf(g, 1, { at: 0, frames: 100 }), clipOf(g, 2, { at: 100, from: 50, frames: 100 })], { drop });
    const j = doc(g, [clipOf(g, 1, { at: 0, frames: 100 }), clipOf(g, 2, { at: 100, from: 50, frames: 100, audioStart: g.f(43), audioDuration: g.f(107) })], { drop });
    assert.deepEqual(steps(how(a2, j)).filter((x) => x.control === 'Audio edge').map((x) => x.at), [tc(93)], name);
  }
});

test('source times are in the media\'s own rate and timecode, whatever the project\'s', () => {
  const g = grid('23.976');
  const fmts = { formats: [['f25', '1/25s'], ['f2997', '1001/30000s']], assets: { m1: { format: 'f25', start: '3600s' }, m2: { format: 'f2997', start: '107999892/30000s' } } };
  const b = doc(g, [clipOf(g, 1, { at: 0, frames: 60, start: '3610s', tcFormat: 'NDF' }), clipOf(g, 2, { at: 60, frames: 48, start: '107999892/30000s', tcFormat: 'DF' })], fmts);
  const marks = steps(how(null, b)).filter((x) => x.panel === 'browser').map((x) => /starts on frame (\S+) and/.exec(x.do)[1]);
  assert.deepEqual(marks, ['01:00:10:00', '01:00:00;00']);
});

test('a connected clip: trimming its start moves its start, and a move to another clip names that clip and lane', () => {
  const g = grid('25');
  const a = doc(g, [clipOf(g, 1, { at: 0, frames: 100, children: [clipOf(g, 2, { at: 10, from: 0, frames: 20, lane: 1 })] })]);
  const b = doc(g, [clipOf(g, 1, { at: 0, frames: 100, children: [clipOf(g, 2, { at: 15, from: 5, frames: 15, lane: 1 })] })]);
  const s = steps(how(a, b));
  assert.deepEqual(s.map((x) => [x.control, x.at]), [['Trim > Trim Start', '00:00:00:15']], 'one Trim Start on source frame 5, where the clip now starts');
  const c = doc(g, [clipOf(g, 1, { at: 0, frames: 100, children: [clipOf(g, 5, { at: 10, frames: 20, lane: 1 })] }), clipOf(g, 2, { at: 100, frames: 100 })]);
  const d = doc(g, [clipOf(g, 1, { at: 0, frames: 100 }), clipOf(g, 2, { at: 100, frames: 100, children: [clipOf(g, 5, { at: 50, frames: 20, lane: 2 })] })]);
  const [mv] = steps(how(c, d));
  assert.equal(mv.do, 'Drag the connected clip at 00:00:00:10 in lane 1 to 00:00:06:00 in lane 2, so it connects to the clip at 00:00:04:00.');
  // two connected clips of one medium start together: the one that moves is named by its lane
  const e = doc(g, [clipOf(g, 1, { at: 0, frames: 100, children: [clipOf(g, 4, { at: 0, from: 100, frames: 60, lane: -1 })] })]);
  const f = doc(g, [clipOf(g, 1, { at: 0, frames: 100, children: [clipOf(g, 4, { at: 0, from: 300, frames: 50, lane: 1 }), clipOf(g, 4, { at: 31, from: 100, frames: 60, lane: -1 })] })]);
  assert.equal(steps(how(e, f)).find((x) => x.control === 'Plus or Minus and a duration').do, 'Select the connected clip at 00:00:00:00 in lane -1, type +106 (31 frames), and press Return.');
  const h = doc(g, [clipOf(g, 1, { at: 0, frames: 100, children: [clipOf(g, 4, { at: 0, from: 300, frames: 50, lane: 1 }), clipOf(g, 4, { at: 31, from: 100, frames: 60, lane: 2 })] })]);
  assert.equal(steps(how(e, h)).find((x) => x.control === 'Drag in the timeline').do, 'Drag the connected clip at 00:00:00:00 in lane -1 to 00:00:01:06 in lane 2, so it connects to the clip at 00:00:00:00.');
});

test('techniques only where their definition holds; names of the owner\'s own templates are never shown', () => {
  const g = grid('25');
  const fx = [['w1', 'Wipe', 'FxPlug:wipe'], ['d1', 'Cross Dissolve', 'FxPlug:dissolve'], ['c1', 'Color Board', 'FFColorBoard'], ['t1', 'Basic Title'],
    ['m1', 'Our Wedding Title', '~/Movies/Motion Templates.localized/Titles.localized/Our Wedding Title/Our Wedding Title.moti'], ['m2', 'Grandma Glow', '~/Movies/Motion Templates.localized/Effects.localized/Grandma Glow/Grandma Glow.moef']];
  const a = doc(g, [clipOf(g, 1, { at: 0, frames: 100 }), clipOf(g, 2, { at: 100, frames: 100 })], { effects: fx });
  const b = doc(g, [
    el('transition', { ref: 'w1', offset: '0s', duration: g.f(10) }, el('filter-video', { ref: 'w1' })),
    clipOf(g, 1, { at: 0, frames: 100, children: [el('filter-video', { ref: 'c1' }), el('filter-video', { ref: 'm2' }),
      el('title', { ref: 't1', lane: 1, offset: g.f(10), duration: g.f(20), role: 'titles' }, el('text', {}, 'A')),
      el('title', { ref: 'm1', lane: 2, offset: g.f(40), duration: g.f(20) }, el('text', {}, 'B'))] }),
    clipOf(g, 2, { at: 100, frames: 100 }),
    el('transition', { ref: 'd1', offset: g.f(190), duration: g.f(10) }, el('filter-video', { ref: 'd1' })),
  ], { effects: fx });
  const r = how(a, b);
  const s = steps(r);
  assert.deepEqual(s.filter((x) => /Transitions browser|Add Cross Dissolve/.test(x.control)).map((x) => x.technique ?? null), [null, 'fade'], 'a wipe that opens the film is no fade; a dissolve that closes it is');
  assert.deepEqual(s.filter((x) => x.value === 'Color Board').map((x) => x.technique ?? null), [null], 'a colour effect on one shot is no grade');
  assert.equal(s.filter((x) => /Assign Video Roles/.test(x.control)).length, 0, 'a title has the Titles role by default');
  const text = JSON.stringify(r);
  assert.ok(!/Wedding|Grandma|Motion Templates/.test(text), 'no name of the owner\'s own templates or effects');
  assert.ok(s.some((x) => /the title template of your own/.test(x.do)) && s.some((x) => /the effect of your own/.test(x.do)));
});

test('what cut0 does not read is named as a pitfall: multicam angles, audio channels, text styles, compound contents, captions', () => {
  const g = grid('25');
  const multicam = (angle) => el('media', { id: 'mc1', uid: 'MC-1' }, el('multicam', { format: 'f1' }, el('mc-angle', { name: 'A', angleID: 'A1' }, clipOf(g, angle, { at: 0, frames: 100 }))));
  const fx = [['t1', 'Basic Title']];
  const v = (angle, src, ch, font, words) => doc(g, [
    clipOf(g, 1, { at: 0, frames: 50, children: [el('audio-channel-source', { srcCh: ch }), el('caption', { lane: 1, offset: g.f(10), duration: g.f(20) }, el('text', {}, words)),
      el('title', { ref: 't1', lane: 2, offset: g.f(10), duration: g.f(20) }, el('text', {}, el('text-style', { ref: 'ts1' }, 'Words')), el('text-style-def', { id: 'ts1' }, el('text-style', { font })))] }),
    el('mc-clip', { ref: 'mc1', offset: g.f(50), duration: g.f(50) }, el('mc-source', { angleID: src, srcEnable: 'all' })),
  ], { effects: fx, resources: [multicam(angle)] });
  assert.deepEqual(how(v(2, 'A1', '1', 'Helvetica', 'same'), v(2, 'A1', '1', 'Helvetica', 'same')).unsupported, [], 'nothing changed, nothing to say');
  const r = how(v(2, 'A1', '1', 'Helvetica', 'one'), v(3, 'A2', '2', 'Futura', 'two'));
  const said = r.unsupported.map((u) => u.text).join('\n');
  for (const re of [/the audio channel settings of the clip at 00:00:00:00/, /the text style \(font, size, colour\) of the title at 00:00:00:10/, /the multicam angles of the clip at 00:00:02:00/, /what is inside the multicam clip/, /on a caption at 00:00:00:10/]) assert.match(said, re);
  assert.ok(!/Futura|Helvetica|two/.test(JSON.stringify(r)));
});

test('an animated transform gives a keyframe step for each key; a steady zoom in is a push-in', () => {
  const g = grid('25');
  const a = doc(g, [clipOf(g, 1, { at: 0, frames: 100 })]);
  const b = doc(g, [clipOf(g, 1, { at: 0, frames: 100, children: [el('adjust-transform', {}, el('param', { name: 'scale' }, el('keyframeAnimation', {}, el('keyframe', { time: g.f(2), value: '1 1' }), el('keyframe', { time: g.f(7), value: '1.2 1.2' }))))] })]);
  const r = how(a, b);
  assert.deepEqual(r.unsupported, []);
  assert.deepEqual(steps(r).map((x) => [x.control, x.at, x.value, x.technique ?? null]), [
    ['Video inspector > Transform > Scale (All)', '00:00:00:02', '100%', null], ['Video inspector > Transform > Scale (All)', '00:00:00:07', '120%', 'push-in'],
  ]);
});

test('a marker of one character says so', () => {
  const g = grid('23.976');
  const a = doc(g, [clipOf(g, 1, { at: 0, frames: 100 })]);
  const b = doc(g, [clipOf(g, 1, { at: 0, frames: 100, children: [el('marker', { start: g.f(2), duration: g.f(1), value: 'm' })] })]);
  const [s] = steps(how(a, b));
  assert.equal(s.at, '00:00:00:02');
  assert.match(s.do, /the new version's has 1 character\)/);
});

test('what the guide does not cover says so, and what cut0 cannot turn into steps is listed, not guessed', () => {
  const g = grid('25');
  const a = doc(g, [clipOf(g, 1, { at: 0, frames: 100 })]);
  const b = doc(g, [clipOf(g, 1, { at: 0, frames: 100, children: [el('conform-rate', { scaleEnabled: '0', frameSampling: 'optical-flow-frc' }), el('adjust-stabilization', { type: 'smoothCam' })] })]);
  const r = how(a, b);
  const s = steps(r);
  assert.equal(s.length, 1);
  assert.equal(s[0].control, 'Video inspector > Rate Conform > Frame Sampling');
  assert.match(s[0].do, /The Final Cut Pro User Guide does not cover which of its Frame Sampling choices FCPXML writes as optical-flow-frc/);
  assert.deepEqual(r.unsupported.map((u) => u.step), ['parameter.changed']);
  assert.match(r.unsupported[0].text, /adjust-stabilization/);
});

test('concept links only to concepts cut0 has, and steps run from the start of the timeline to its end', () => {
  const g = grid('25');
  const a = doc(g, [clipOf(g, 1, { at: 0, frames: 100 }), clipOf(g, 2, { at: 100, frames: 100 })]);
  const b = doc(g, [clipOf(g, 1, { at: 0, frames: 30 }), clipOf(g, 1, { at: 30, from: 60, frames: 40 }), clipOf(g, 2, { at: 70, from: 10, frames: 90 })]);
  const r = how(a, b, { concepts: new Set(['hold']) });
  assert.ok(steps(r).every((x) => x.technique === undefined));
  const ats = edits(r).map((sg) => sg.steps[0].at);
  assert.deepEqual(ats, [...ats].sort());
});

test('a piece cut from a clip starts with the clip\'s effects, sound and keyframes: only what differs from them is a step', () => {
  const g = grid('25');
  const fx = { effects: [['e1', 'Gaussian Blur', 'FFGaussianBlur']] };
  const blur = (amount) => el('filter-video', { ref: 'e1', name: 'Gaussian Blur' }, el('param', { name: 'Amount', key: '9999/1', value: amount }));
  const zoom = () => el('adjust-transform', {}, el('param', { name: 'scale' }, el('keyframeAnimation', {}, el('keyframe', { time: g.f(10), value: '1 1' }), el('keyframe', { time: g.f(190), value: '1.2 1.2' }))));
  const has = (amount = '20') => [blur(amount), el('adjust-volume', { amount: '-6dB' }), zoom()];
  const a = doc(g, [clipOf(g, 1, { at: 0, frames: 200, children: has() })], fx);
  const bladed = doc(g, [clipOf(g, 1, { at: 0, frames: 100, children: has() }), clipOf(g, 1, { at: 100, from: 100, frames: 100, children: has() })], fx);
  assert.deepEqual(steps(how(a, bladed)).map((x) => x.control), ['Trim > Blade']);
  const jumped = doc(g, [clipOf(g, 1, { at: 0, frames: 100, children: has() }), clipOf(g, 1, { at: 100, from: 150, frames: 50, children: has('40') })], fx);
  assert.deepEqual(steps(how(a, jumped)).map((x) => [x.control, x.at, x.value ?? null]), [
    ['Trim > Blade', '00:00:04:00', null], ['Trim > Blade', '00:00:06:00', null], ['Edit > Delete', '00:00:04:00', null], ['Video inspector > Gaussian Blur > Amount', '00:00:04:00', '40'],
  ]);
});

test('a clip replaced by one of another length is one Replace at the length of the range marked, with its speed after it', () => {
  const g = grid('25');
  const a = doc(g, [clipOf(g, 1, { at: 0, frames: 250 }), clipOf(g, 2, { at: 250, frames: 250 }), clipOf(g, 3, { at: 500, frames: 250 })]);
  const b = doc(g, [clipOf(g, 1, { at: 0, frames: 250 }), clipOf(g, 4, { at: 250, from: 30, frames: 150 }), clipOf(g, 3, { at: 400, frames: 250 })]);
  const s = steps(how(a, b));
  assert.deepEqual(s.map((x) => x.control), ['Mark > Set Range Start, Mark > Set Range End', 'Replace']);
  assert.match(s[1].check, /is at 00:00:10:00, 00:00:06:00 \(150 frames\) long/);
  // backwards at 200%: Replace with the 100 frames of source, then the speed makes them 50
  const map = el('timeMap', {}, el('timept', { time: g.f(0), value: g.f(300), interp: 'linear' }), el('timept', { time: g.f(50), value: g.f(200), interp: 'linear' }));
  const r = steps(how(doc(g, [clipOf(g, 1, { at: 0, from: 100, frames: 100 })]), doc(g, [clipOf(g, 1, { at: 0, frames: 50, children: [map] })])));
  assert.deepEqual(r.map((x) => [x.control, x.value ?? null]), [['Mark > Set Range Start, Mark > Set Range End', null], ['Replace', null], ['Retime > Custom', '-200%']]);
  assert.match(r[0].do, /starts on frame 00:00:08:00 and ends with frame 00:00:11:24 of its source/);
  assert.match(r[1].check, /00:00:04:00 \(100 frames\) long/);
});

test('clips that change places are dragged first, at the old version\'s times, so what comes after works on the right clip', () => {
  const g = grid('25');
  const label = (u) => { const m = /shot-(\d)/.exec(u); return m ? `a000000000000000${m[1]}` : null; };
  const row = (...ms) => doc(g, ms.map((m, i) => clipOf(g, m, { at: i * 100, frames: 100 })));
  const go = (a, b) => steps(how(a, b, { label })).map((x) => x.do);
  const shot = (m) => `the clip of a000000000000000${m} (the one that opens on 00:00:00:00 of its source)`;
  assert.deepEqual(go(row(1, 2, 3, 4), row(2, 1, 4)), [
    `Drag ${shot(1)} at 00:00:00:00 to just after the clip of a0000000000000002 at 00:00:04:00, so it starts at 00:00:04:00.`,
    'Select the clip of a0000000000000003 at 00:00:08:00 and choose Edit > Delete (Delete).',
  ]);
  assert.deepEqual(go(row(1, 2, 3, 4), row(2, 3, 4, 1)), [`Drag ${shot(1)} at 00:00:00:00 to just after the clip of a0000000000000004 at 00:00:12:00, so it starts at 00:00:12:00.`]);
  assert.deepEqual(go(row(1, 2, 3, 4, 5), row(4, 5, 1, 2, 3)), [
    `Drag ${shot(4)} at 00:00:12:00 to the start of the primary storyline, so it starts at 00:00:00:00.`,
    `Drag ${shot(5)} at 00:00:16:00 to just after the clip of a0000000000000004 at 00:00:00:00, so it starts at 00:00:04:00.`,
  ]);
  // the same stretch of a shot used twice, the first use deleted: one delete, no drag
  assert.deepEqual(steps(how(row(1, 2, 1), row(2, 1))).map((x) => [x.control, x.at]), [['Edit > Delete', '00:00:00:00']]);
});

test('a clip taken out of its storyline is lifted only when a gap is left in its place; otherwise it is dragged out and the storyline closes up', () => {
  const g = grid('25');
  const a = doc(g, [clipOf(g, 1, { at: 0, frames: 100 }), clipOf(g, 2, { at: 100, frames: 100 }), clipOf(g, 3, { at: 200, frames: 100 })]);
  const b = doc(g, [clipOf(g, 2, { at: 0, frames: 100, children: [clipOf(g, 1, { at: 10, frames: 100, lane: 1 })] }), clipOf(g, 3, { at: 100, frames: 100 })]);
  const s = steps(how(a, b));
  assert.deepEqual(s.map((x) => [x.control, x.at]), [['Drag in the timeline', '00:00:00:00'], ['Drag in the timeline', '00:00:00:10']]);
  assert.match(s[0].do, /at 00:00:00:00 \(the one that opens on 00:00:00:00 of its source\) up out of its storyline, into lane 1\.$/);
  assert.match(s[1].check, /starts at 00:00:00:10 in lane 1, connected to the clip at 00:00:00:00$/);
});

test('a clip deleted while a clip connected to it stays: the connected clip is dragged to the clip it stays on first, then the clip is deleted; after a blade or Replace with Gap the connected clips stay put', () => {
  const g = grid('25');
  const conn = (at) => clipOf(g, 4, { at, frames: 20, lane: 1 });
  const a = doc(g, [clipOf(g, 1, { at: 0, frames: 100 }), clipOf(g, 2, { at: 100, frames: 100, children: [conn(10)] }), clipOf(g, 3, { at: 200, frames: 100 })]);
  const kept = steps(how(a, doc(g, [clipOf(g, 1, { at: 0, frames: 100 }), clipOf(g, 3, { at: 100, frames: 100, children: [conn(10)] })])));
  assert.deepEqual(kept.map((x) => [x.control, x.at]), [['Drag in the timeline', '00:00:08:10'], ['Edit > Delete', '00:00:04:00']]);
  assert.equal(kept[0].do, 'Drag the connected clip at 00:00:04:10 to 00:00:08:10 in lane 1, so it connects to the clip at 00:00:08:00.');
  assert.ok(kept.every((x) => !/Grave Accent|Option-Command-Delete/.test(x.do)));
  // kept on another clip: dragged there from where it is, then its clip goes
  const moved = steps(how(a, doc(g, [clipOf(g, 1, { at: 0, frames: 100, children: [conn(30)] }), clipOf(g, 3, { at: 100, frames: 100 })])));
  assert.deepEqual(moved.map((x) => [x.control, x.at]), [['Drag in the timeline', '00:00:01:05'], ['Edit > Delete', '00:00:04:00']]);
  assert.match(moved[0].do, /^Drag the connected clip at 00:00:04:10 to 00:00:01:05 in lane 1, so it connects to the clip at 00:00:00:00\.$/);
  // nothing kept: a plain Delete takes the clips connected to it and its markers with it
  const marked = doc(g, [clipOf(g, 1, { at: 0, frames: 100 }), clipOf(g, 2, { at: 100, frames: 100, children: [conn(10), el('marker', { start: g.f(50), duration: g.f(1), value: 'x' })] }), clipOf(g, 3, { at: 200, frames: 100 })]);
  const gone = steps(how(marked, doc(g, [clipOf(g, 1, { at: 0, frames: 100 }), clipOf(g, 3, { at: 100, frames: 100 })])));
  assert.deepEqual(gone.map((x) => x.control), ['Edit > Delete']);
  assert.match(gone[0].check, /and the clips connected to it are gone$/);
  // Replace with Gap: the connected clip hangs on the gap; a blade: on the piece under it
  const gapped = doc(g, [clipOf(g, 1, { at: 0, frames: 100 }), el('gap', { offset: g.f(100), duration: g.f(100) }, conn(10)), clipOf(g, 3, { at: 200, frames: 100 })]);
  assert.deepEqual(steps(how(a, gapped)).map((x) => x.control), ['Edit > Replace with Gap']);
  const one = doc(g, [clipOf(g, 1, { at: 0, frames: 200, children: [conn(150)] })]);
  const cut = doc(g, [clipOf(g, 1, { at: 0, frames: 100 }), clipOf(g, 1, { at: 100, from: 100, frames: 100, children: [conn(150)] })]);
  assert.deepEqual(steps(how(one, cut)).map((x) => x.control), ['Trim > Blade']);
});

test('a marker moved within its clip is dragged from where it is once the steps before it are done', () => {
  const g = grid('25');
  const beat = (at) => el('marker', { start: g.f(at), duration: g.f(1), value: 'beat' });
  const a = doc(g, [clipOf(g, 1, { at: 0, frames: 100 }), clipOf(g, 2, { at: 100, frames: 100, children: [beat(20)] })]);
  const b = doc(g, [clipOf(g, 1, { at: 0, frames: 75 }), clipOf(g, 2, { at: 75, frames: 100, children: [beat(25)] })]);
  const s = steps(how(a, b));
  assert.deepEqual(s.map((x) => x.control), ['Trim > Trim End', 'Drag the marker']);
  assert.match(s[1].do, /^Drag the marker at 00:00:03:20 to 00:00:04:00 /);
});

test('FCPXML volume keyframes are levels in dB; a value that is not a number is named, never shown', () => {
  const g = grid('25');
  const key = (...ks) => el('adjust-volume', {}, el('param', { name: 'amount' }, el('keyframeAnimation', {}, ...ks.map(([t, v]) => el('keyframe', { time: g.f(t), value: v })))));
  const a = doc(g, [clipOf(g, 1, { at: 0, from: 50, frames: 100 })]);
  const b = doc(g, [clipOf(g, 1, { at: 0, from: 50, frames: 100, children: [key([60, '0dB'], [80, '-12dB'])] })]);
  assert.deepEqual(steps(how(a, b)).map((x) => [x.at, x.value]), [['00:00:00:10', '0 dB'], ['00:00:01:05', '-12 dB']]);
  const odd = how(a, doc(g, [clipOf(g, 1, { at: 0, from: 50, frames: 100, children: [key([60, 'loud'], [80, '-3dB']), el('adjust-blend', { amount: 'abc' })] })]));
  assert.deepEqual(odd.subgoals, []);
  assert.deepEqual(odd.unsupported.map((u) => u.step).sort(), ['parameter.changed', 'volume.changed']);
});

test('techniques by their definitions: a punch-in against the shot before, a push-in scaled evenly, no hard cut for an opening fade taken out, no fade inside a connected storyline', () => {
  const g = grid('25');
  const scaled = (v) => [el('adjust-transform', { scale: v })];
  const a = doc(g, [clipOf(g, 1, { at: 0, frames: 200 })]);
  const tech = (b, control) => steps(how(a, b)).filter((x) => x.control === control).map((x) => x.technique ?? null);
  const both = doc(g, [clipOf(g, 1, { at: 0, frames: 100, children: scaled('1.2 1.2') }), clipOf(g, 1, { at: 100, from: 100, frames: 100, children: scaled('1.2 1.2') })]);
  assert.deepEqual(tech(both, 'Video inspector > Transform > Scale (All)'), [null], 'set once, before the blade, and as close as the shot before: no punch-in');
  const closer = doc(g, [clipOf(g, 1, { at: 0, frames: 100 }), clipOf(g, 1, { at: 100, from: 100, frames: 100, children: scaled('1.2 1.2') })]);
  assert.deepEqual(tech(closer, 'Video inspector > Transform > Scale (All)'), ['punch-in']);
  const wide = doc(g, [clipOf(g, 1, { at: 0, frames: 200, children: [el('adjust-transform', {}, el('param', { name: 'scale' }, el('keyframeAnimation', {}, el('keyframe', { time: '0s', value: '1 1' }), el('keyframe', { time: g.f(50), value: '1.5 1' }))))] })]);
  assert.deepEqual(tech(wide, 'Video inspector > Transform > Scale X'), [null, null], 'a stretch along one side is no push-in');
  const fx = { effects: [['e2', 'Cross Dissolve', 'FxPlug:CrossDissolve']] };
  const tr = (at) => el('transition', { offset: g.f(at), duration: g.f(10) }, el('filter-video', { ref: 'e2', name: 'Cross Dissolve' }));
  const two = [clipOf(g, 1, { at: 0, frames: 100 }), clipOf(g, 2, { at: 100, frames: 100 })];
  assert.deepEqual(steps(how(doc(g, [tr(0), ...two], fx), doc(g, two, fx))).map((x) => [x.control, x.technique ?? null]), [['Delete', null]]);
  const story = (...first) => doc(g, [clipOf(g, 1, { at: 0, frames: 200, children: [el('spine', { lane: 1, offset: g.f(50) }, ...first, clipOf(g, 2, { at: 0, frames: 50 }), clipOf(g, 3, { at: 50, frames: 50 }))] })], fx);
  assert.deepEqual(steps(how(story(), story(tr(0)))).filter((x) => x.control === 'Edit > Add Cross Dissolve').map((x) => x.technique ?? null), [null]);
});

test('a new clip\'s Append or Insert check gives its length before its speed changes it', () => {
  const g = grid('25');
  const map = el('timeMap', {}, el('timept', { time: '0s', value: g.f(100), interp: 'linear' }), el('timept', { time: g.f(50), value: g.f(200), interp: 'linear' }));
  const s = steps(how(null, doc(g, [clipOf(g, 1, { at: 0, frames: 50, children: [map] })])));
  assert.deepEqual(s.map((x) => x.control), ['Mark > Set Range Start, Mark > Set Range End', 'Edit > Append to Storyline', 'Retime > Custom']);
  assert.match(s[1].check, /00:00:04:00 \(100 frames\) long/);
  assert.match(s[2].check, /is 00:00:02:00 \(50 frames\) long/);
});

test('past what anyone would follow, the steps say so: more clips changing places than drags, more items than cut0 matches', async () => {
  const { MOST_DRAGS, MOST_ITEMS } = await import('../src/fcp/steps.mjs');
  const g = grid('25');
  const run = (order) => doc(g, order.map((k, i) => clipOf(g, 1, { at: i * 10, from: k * 10, frames: 10 })));
  const ids = Array.from({ length: MOST_DRAGS + 2 }, (_, i) => i);
  const r = how(run(ids), run([...ids].reverse()));
  assert.deepEqual(r.subgoals, []);
  assert.match(r.unsupported[0].text, new RegExp(`${MOST_DRAGS + 1} clips change places in the primary storyline, more than the ${MOST_DRAGS} drags cut0 gives`));
  const t = how(null, run(Array.from({ length: MOST_ITEMS + 1 }, (_, i) => i)));
  assert.deepEqual(t.subgoals, []);
  assert.match(t.unsupported[0].text, new RegExp(`a version holds ${MOST_ITEMS + 1} items, and cut0 gives the steps for timelines of up to ${MOST_ITEMS}`));
});

// ---- from two library reads: the reader's own times ----

test('from two library reads: effect keyframes are project times, volume keyframes the clip\'s own, speed and a 12-keyframe cut are named', async () => {
  const { diffProjects } = await import('../src/fcp/diff.mjs');
  const { finalCutStepsOfRead } = await import('../src/fcp/steps.mjs');
  // A clip at 10 s whose own time starts at 100 s; the reader gives keyframe times in that own time
  // and, for effects, in project time too.
  const clip = (extra = {}) => ({ kind: 'clip', id: 'c1', lane: 0, start: 10, tc: '00:00:10:00', duration: 5, sourceStart: 100, startR: '10s', durationR: '5s', sourceStartR: '100s', assets: ['asset-1'], assetUIDs: ['u1'], ...extra });
  const first = { kind: 'clip', id: 'c0', lane: 0, start: 0, duration: 10, sourceStart: 0, startR: '0s', durationR: '10s', sourceStartR: '0s', assets: ['asset-0'], assetUIDs: ['u0'] };
  const model = (c, ...more) => ({ id: 'p', frameDuration: '100/2500s', frameSize: [1920, 1080], timeline: [first, c, ...more], markers: [] });
  const media = new Map([['u0', 25], ['u1', 25], ['u2', 29.97]]);
  const read = (before, after) => {
    const d = diffProjects(before, after);
    return finalCutStepsOfRead(Object.defineProperty({ ...d }, 'models', { value: { old: before, new: after, media } }), { concepts: ALL });
  };
  const blur = { id: 'FFGaussianBlur', name: 'Gaussian Blur', type: 'effect.video.filter', key: 'e1', params: [{ param: 'Amount', keyframes: 2, times: [100, 101], projectTimes: [10, 11], values: [0, 50] }] };
  const r = read(model(clip()), model(clip({ effects: [blur], volume: { keyframes: 2, times: [100, 101], values: [1, 0.5] } })));
  const s = edits(r).flatMap((sg) => sg.steps);
  assert.deepEqual(s.filter((x) => x.control === 'Video inspector > Gaussian Blur > Amount').map((x) => x.at), ['00:00:10:00', '00:00:11:00']);
  assert.deepEqual(s.filter((x) => x.control === 'Volume keyframe').map((x) => x.at), ['00:00:10:00', '00:00:11:00']);
  assert.match(r.notes.join(' '), /Times count from 00:00:00:00, non-drop frame: cut0 does not read the project's start timecode/);
  // A medium at 29.97 in a 25p project: its source timecodes are at its own rate.
  const other = { ...clip(), id: 'c2', start: 15, startR: '15s', durationR: '2s', duration: 2, sourceStart: 3600, sourceStartR: '3600s', assets: ['asset-2'], assetUIDs: ['u2'] };
  const added = edits(read(model(clip()), model(clip(), other))).flatMap((sg) => sg.steps).filter((x) => x.panel === 'browser');
  assert.deepEqual(added.map((x) => /starts on frame (\S+) and ends with frame (\S+) of its source/.exec(x.do).slice(1)), [['00:59:56:12', '00:59:58:11']]);
  // A retimed clip's speed from a library read is named, never turned into a sampling or keyframe step.
  const retime = (values) => clip({ retimed: true, adjusted: [{ effect: 'Retime', params: [{ param: 'Time Map', keyframes: 2, times: [100, 105], projectTimes: [10, 15], values }] }] });
  const sp = read(model(retime([100, 105])), model(retime([100, 102.5])));
  assert.deepEqual(sp.subgoals, []);
  assert.match(sp.unsupported[0].text, /cut0 does not read the speed of a clip from a library read/);
  // 15 keyframes, of which the reader keeps 12.
  const many = { ...blur, params: [{ param: 'Amount', keyframes: 15, times: Array.from({ length: 12 }, (_, i) => 100 + i / 4), projectTimes: Array.from({ length: 12 }, (_, i) => 10 + i / 4), values: Array.from({ length: 12 }, (_, i) => i) }] };
  const cut = read(model(clip()), model(clip({ effects: [many] })));
  assert.match(cut.unsupported.map((u) => u.text).join(' '), /cut0 reads the first 12 of the 15 keyframes of Gaussian Blur > Amount on the clip at 00:00:10:00: set the other 3/);
});

test('from two library reads: connected clips that share time in a lane below the primary storyline still give a guide', async () => {
  const { diffProjects } = await import('../src/fcp/diff.mjs');
  const { finalCutStepsOfRead } = await import('../src/fcp/steps.mjs');
  // primary clips of 10 s; connected clips by [id, lane, start, length] in project time, on the clip under their start
  const kid = ([id, lane, start, duration]) => ({ kind: 'clip', id, lane, start, duration, startR: `${start}s`, durationR: `${duration}s`, sourceStart: 0, sourceStartR: '0s', assets: [`asset-${id}`], assetUIDs: ['u0'] });
  const model = (n, kids, trim = 0) => ({ id: 'p', frameDuration: '100/2500s', frameSize: [1920, 1080], markers: [], timeline: Array.from({ length: n }, (_, i) => {
    const d = i === n - 1 ? 10 - trim : 10;
    return { kind: 'clip', id: `c${i}`, lane: 0, start: 10 * i, duration: d, startR: `${10 * i}s`, durationR: `${d}s`, sourceStart: 0, sourceStartR: '0s', assets: [`asset-c${i}`], assetUIDs: ['u0'],
      connected: kids.filter((k) => Math.floor(k[2] / 10) === i).map(kid) };
  }) });
  const read = (before, after) => {
    const d = diffProjects(before, after);
    return finalCutStepsOfRead(Object.defineProperty({ ...d }, 'models', { value: { old: before, new: after, media: new Map([['u0', 25]]) } }), { concepts: ALL });
  };
  const moved = [['k', 1, 2, 3]]; const there = [['k', 1, 5, 3]];
  const pair = [['a', -1, 1, 5], ['b', -1, 3, 5]];
  // an untouched pair changes nothing in the guide of the other changes
  const plain = read(model(3, moved), model(3, there, 2));
  assert.ok(edits(plain).length >= 2);
  assert.deepEqual(read(model(3, [...moved, ...pair]), model(3, [...there, ...pair], 2)), plain);
  // so does a pair less than a frame over each other (a touch), in either version
  const touch = [['a', -1, 1, 2.02], ['b', -1, 3, 5]];
  assert.deepEqual(read(model(3, [...moved, ...touch]), model(3, [...there, ...touch], 2)), plain);
  // a pair only the new version has: the step that makes it says so
  const made = read(model(3, [['a', -1, 1, 1], ['b', -1, 3, 5]]), model(3, [['a', -1, 1, 5], ['b', -1, 3, 5]]));
  const checks = edits(made).flatMap((sg) => sg.steps).map((x) => x.check).join(' ');
  assert.match(checks, /share time in lane -1: look at where Final Cut Pro puts them/);
  assert.deepEqual(made.unsupported, []);
  // a project of 500 items, its connected clips sharing time in lanes -1 to -5, with clips trimmed and moved
  const many = (shift) => Array.from({ length: 100 }, (_, i) => Array.from({ length: 4 }, (_, j) => [`k${i}_${j}`, -1 - ((i + j) % 5), 10 * i + 1 + j + (shift && i % 7 === 0 && j === 0 ? 0.4 : 0), 4 + (i % 3 === 0 && j === 1 ? 6 : 0)])).flat();
  const big = read(model(100, many(false)), model(100, many(true), 3));
  assert.ok(edits(big).length > 0);
  assert.deepEqual(big.unsupported, []);
});

test('a connected clip deleted with the clip it was on, while its new place was held, is named in the guide', () => {
  const g = grid('25');
  const a = doc(g, [clipOf(g, 1, { at: 0, frames: 100, children: [clipOf(g, 3, { at: 10, frames: 20, lane: 1 }), clipOf(g, 4, { at: 80, frames: 60, lane: 1 })] }), clipOf(g, 2, { at: 100, frames: 100 })]);
  // the clip the second connected clip goes to is one cut0 does not add, so it stays until its clip goes
  const b = doc(g, [clipOf(g, 2, { at: 0, frames: 100, children: [clipOf(g, 3, { at: 10, frames: 20, lane: 1 })] }), clipOf(g, 5, { at: 100, frames: 100, children: [el('conform-rate', { scaleEnabled: '1', srcFrameRate: '30' }), clipOf(g, 4, { at: 0, frames: 60, lane: 1 })] })]);
  assert.ok(how(a, b).unsupported.some((u) => /goes in lane 1 at 00:00:00:10, but the steps delete it with the item it was connected to before its place there is free\. Check: it starts at 00:00:00:10/.test(u.text)));
});

test('past the work one guide may take, there are no steps, and the guide says so', () => {
  const g = grid('25');
  const a = doc(g, [clipOf(g, 1, { at: 0, frames: 100, children: [clipOf(g, 3, { at: 10, frames: 20, lane: 1 })] })]);
  const b = doc(g, [clipOf(g, 1, { at: 0, frames: 100, children: [clipOf(g, 3, { at: 40, frames: 20, lane: 1 })] })]);
  const r = how(a, b, { work: 0 });
  assert.ok(how(a, b).subgoals.length);
  assert.deepEqual([r.subgoals, r.unsupported.map((u) => u.text)], [[], ['cut0 cannot turn this change into Final Cut steps: there is more in it to work out than cut0 takes on for one guide.']]);
});
