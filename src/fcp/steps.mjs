//
//

import { Q, seconds, timecodeOf, nearestFrame, frameAtOrBefore, onGrid, ratSeconds, rateOf } from '../time.mjs';
import { diffFcpxml, rematchFcpxml, settingsOf, walkItems } from './diff.mjs';
import { Timeline, PRIMARY, Spent } from './timeline.mjs';

const PAGE = (slug) => `https://support.apple.com/guide/final-cut-pro/${slug}/13.0/mac/27`;
export const GUIDE_PAGES = Object.freeze({
  blade: PAGE('cut-clips-in-two-ver4e30479'),
  trim: PAGE('extend-or-shorten-clips-ver9847ec25'),
  roll: PAGE('make-roll-edits-ver1632d9ae'),
  slip: PAGE('make-slip-edits-ver1632d8e4'),
  slide: PAGE('make-slide-edits-ver1632caff'),
  remove: PAGE('remove-clips-from-projects-verc5d34129'),
  arrange: PAGE('arrange-clips-in-the-timeline-verc147f195'),
  insert: PAGE('insert-clips-ver4e2eff6'),
  append: PAGE('append-clips-to-your-project-ver7a77f584'),
  connect: PAGE('connect-clips-ver7a77ef9e'),
  replace: PAGE('replace-clips-ver4e2fcf0'),
  range: PAGE('select-ranges-ver28cca92'),
  timecode: PAGE('navigate-using-timecode-ver1632d762'),
  speed: PAGE('change-clip-speed-ver40b00150'),
  ramp: PAGE('create-variable-speed-effects-ver95783cbbc'),
  speedTransitions: PAGE('add-speed-transitions-ver41a2cd3ae'),
  hold: PAGE('create-hold-segments-ver4c2173c9'),
  reverse: PAGE('reverse-or-rewind-clips-ver15f879b3'),
  transition: PAGE('add-transitions-and-fades-ver761c7432'),
  transitionTime: PAGE('adjust-transitions-in-the-timeline-vercf3c662c'),
  transitionDelete: PAGE('delete-transitions-ver761c6cec'),
  volume: PAGE('adjust-volume-verc1fabb77'),
  volumeKeys: PAGE('keyframe-audio-effects-ver717f5914'),
  fades: PAGE('fade-audio-in-and-out-ver39580fed'),
  split: PAGE('create-split-edits-ver1632d82c'),
  title: PAGE('add-titles-ver4e3251c'),
  roles: PAGE('view-and-reassign-roles-verb71cbb80'),
  transform: PAGE('resize-move-and-rotate-clips-verfc8a4713'),
  crop: PAGE('crop-clips-verb8e5db98'),
  conform: PAGE('conform-frame-sizes-and-rates-ver3363b44e'),
  effectAdd: PAGE('add-video-effects-ver4e33bc9'),
  effectAdjust: PAGE('adjust-effects-ver4e3296f'),
  effectRemove: PAGE('remove-or-turn-off-effects-ver4e321d5'),
  keyframes: PAGE('add-video-effect-keyframes-ver8e3f20ea'),
  disable: PAGE('solo-or-disable-clips-ver4e2fbd2'),
  markers: PAGE('add-and-remove-markers-verf3fd3b5c'),
  markerEdit: PAGE('edit-and-move-markers-ver39727e41'),
  storyline: PAGE('add-storylines-ver8e3f1748'),
  skimming: PAGE('skim-media-vere9ba3609'),
});
export const APP = Object.freeze({ name: 'Final Cut Pro', version: '13.0' });

const NOT_COVERED = 'The Final Cut Pro User Guide does not cover';
export const SKIMMING = 'Turn off skimming';
// what an item is called in a step, when it is not a clip of a medium cut0 names
const KIND_NAMES = { compound: 'compound clip', reference: 'compound clip', gap: 'gap', title: 'title', generator: 'generator', caption: 'caption', storyline: 'storyline', audition: 'audition', multicam: 'multicam clip' };
const MEDIA = new Set(['clip', 'compound', 'reference']);
const REPLACES = new Set(['clip.replaced', 'clip.sourceChanged', 'template.changed']);
const ZERO = new Q(0n);
const MARKS = { marker: 'marker', todo: 'to-do marker', 'todo-done': 'completed to-do marker', chapter: 'chapter marker' };
const ROLE_NAMES = { video: ['Video', 'video'], titles: ['Titles', 'video'], dialogue: ['Dialogue', 'audio'], music: ['Music', 'audio'], effects: ['Effects', 'audio'] };
const SAMPLING = { floor: 'Fast (Floor)', 'nearest-neighbor': 'Fast (Nearest Frame)', 'frame-blending': 'Good (Frame Blending)' };
const CROP_TYPES = { trim: 'Trim', crop: 'Crop', pan: 'Ken Burns' };
const SPATIAL = { fit: 'Fit', fill: 'Fill', none: 'None' };
const UNREAD = {
  'multicam angles': 'the multicam angles', 'audio channels': 'the audio channel settings', 'audio roles of its parts': 'the audio roles of its parts',
  'text styles': 'the text style (font, size, colour)', 'sub-roles': 'the sub-roles', 'compound clip contents': 'what is inside the compound clip', 'multicam clip contents': 'what is inside the multicam clip',
};
// Lines on connected items that share time: an item over this many others or more is said in one
// line; past what the last step's check holds, at most MOST_LOOKS steps of their own, the last of
// them counting the rest.
const MOST_PAIRS = 3;
const MOST_LOOKS = 3;
const ROWS = 'look at where Final Cut Pro puts them, as it draws connected clips that share time in rows of its own';
const NEAR = 0.0015;
const LIMITS = { do: 2000, why: 2000, check: 2000, panel: 300, control: 300, value: 300, at: 300 };
const REORDERED = 'new place in its storyline';
const NEW_LANE = 'new lane';
// The most items a version may hold, and the most clips that may change places in one storyline,
// for cut0 to give the steps: past them, matching the clips takes seconds and the drags are more
// than anyone would follow.
export const MOST_ITEMS = 5000;
export const MOST_DRAGS = 100;
const MOST_LEFT = 10;
// An item's own settings, as the inspector shows them (diff.mjs compares the same), with the
// parts cut0 does not read (sub-roles among them): one string, equal for two items whose settings are.
const OWN = ['effects', 'adjusted', 'volume', 'audioFades', 'audio', 'rateConform', 'templateParams', 'templateValues', 'spatialConformType', 'template'];
const ownOf = (it) => JSON.stringify([...OWN.map((k) => it[k] ?? null), it._unread ?? null], (k, v) => (k === 'key' ? undefined : v));
const MOST_SPEED = 100000;
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
const tooMany = (n) => ({ subgoals: [], unsupported: [{ step: 'timeline', text: `cut0 cannot turn this change into Final Cut steps: a version holds ${n} items, and cut0 gives the steps for timelines of up to ${MOST_ITEMS}.` }] });
// The work the steps of one guide may take, in items the working copy looks at: about a second.
// Past it there are no steps, so a guide never holds up the rest of cut0 for long.
export const MOST_WORK = 3_000_000;
const tooMuch = Object.defineProperty(
  { subgoals: [], unsupported: [{ step: 'timeline', text: 'cut0 cannot turn this change into Final Cut steps: there is more in it to work out than cut0 takes on for one guide.' }] },
  '_left', { value: Infinity, enumerable: false },
);
// What a lane is, said once in a guide whose steps name one: as FCPXML documents it, and what cut0
// takes it to be on screen, which Apple does not document.
const LANES = 'In these steps, a lane is the number Final Cut Pro keeps for where a connected clip sits (the lane of FCPXML): lane 1 and up are above the primary storyline (the main storyline), lane -1 and down are below it, and a video clip in a higher lane plays over one in a lower lane. Apple does not say that a lane number is a row on screen: cut0 counts lane 1 as the first row above the primary storyline and lane -1 as the first row below it, and connected clips that share time may be drawn in rows of Final Cut Pro\'s own, so check where each one is.';

// Where each item of a version sits: kind, lane, parent, the item before it in its storyline,
// exact start and end, media and source in-point. model: a project model (reader or FCPXML).
export function placementsOf(model) {
  const out = new Map();
  walkItems(model?.timeline, (it, { parent, rel, prev }) => {
    const start = ratSeconds(it.startR ?? it.atR ?? it.start ?? it.at ?? 0);
    const duration = ratSeconds(it.durationR ?? it.duration ?? 0);
    const src = it.sourceStartR ?? it.sourceStart;
    const sourceIn = src === undefined || src === null ? null : ratSeconds(src);
    out.set(it.id, {
      id: it.id, kind: it.kind, lane: it.lane ?? 0, parent: parent?.id ?? null, rel, prev: prev?.id ?? null, start, duration,
      end: it.kind === 'transition' ? start : start.add(duration), assets: it.assets ?? null,
      sourceIn, sourceOut: sourceIn === null ? null : it.sourceEndR ? ratSeconds(it.sourceEndR) : sourceIn.add(duration), edge: it.edge ?? null, item: it,
      sourceRate: it.sourceRate ? seconds(it.sourceRate) : null, sourceDrop: it.sourceDrop ?? null,
    });
  });
  return out;
}

// library: the changes come from two library reads, whose effect keyframes are in project time
// and whose volume keyframes are in the clip's own time (FCPXML gives both from the item's start).
// work: the most work the steps may take (MOST_WORK); past it, there are none.
export function finalCutSteps({ work = MOST_WORK, ...o }) {
  try { return stepsOf({ ...o, work: { left: work } }); } catch (e) { if (e instanceof Spent) return tooMuch; throw e; }
}
function stepsOf({ work, changes: found, before, after, marks = { before: [], after: [] }, frameDuration, drop = false, tcStart = '0s', frameHeight = null, concepts = new Set(), evidence = [], library = false }) {
  const R = new Q(1n).div(ratSeconds(frameDuration));
  const T0 = ratSeconds(tcStart);
  const onFrame = (t, rate) => onGrid(nearestFrame(t, rate), rate);
  const tc = (t) => timecodeOf(onFrame(T0.add(t), R), R, { drop });
  const srcTc = (t, p) => {
    const own = p?.sourceRate ?? null;
    // a medium at the project's rate whose timecode format the version does not give has the project's
    return own ? timecodeOf(onFrame(t, own), own, { drop: p.sourceDrop ?? (own.eq(R) && drop) }) : timecodeOf(onFrame(t, R), R, { drop });
  };
  // Where a clip that starts at t of its source starts, as a check says it: at another rate than
  // the project's, the frame of its source it starts in, which a start between two frames does not
  // round up from.
  const startsWith = (t, p) => {
    const own = p?.sourceRate ?? null;
    return own && !own.eq(R) ? `in frame ${timecodeOf(onGrid(frameAtOrBefore(t, own), own), own, { drop: p.sourceDrop ?? false })}` : `with ${srcTc(t, p)}`;
  };
  const nFrames = (d) => Number(nearestFrame(d, R));
  const fr = (d) => plural(nFrames(d), 'frame');
  const lengthTc = (d) => timecodeOf(onFrame(d, R), R, { drop }); // a length as a timecode from zero
  const len = (d) => `${lengthTc(d)} (${fr(d)})`;
  const typed = (d) => timecodeOf(onFrame(d, R), R, { drop }).replace(/[:;]/g, '').replace(/^0+(?=\d)/, '');
  let playhead = false; // whether a step works where the playhead is
  const playheadTo = (t) => { playhead = true; return `move the playhead to ${tc(t)} (press Control-P, type ${tc(t).replace(/[:;]/g, '')}, press Return)`; };
  const goto = (t) => `M${playheadTo(t).slice(1)}`;
  const technique = (id) => (id && concepts.has(id) ? id : undefined);
  const near = (a, b) => a !== null && b !== null && a !== undefined && b !== undefined && Math.abs(Q.of(a).sub(Q.of(b)).toNumber()) < NEAR;
  const named = (p) => { const a = p?.assets?.[0]; return a && /^a[0-9a-f]{16}$/.test(a) ? `the clip of ${a}` : `the ${KIND_NAMES[p?.kind] ?? 'clip'}`; };
  // The name of an effect or template as the steps may show it: never one of the owner's own.
  const ownEffect = (p, name) => (p?.item?.effects ?? []).some((e) => (e.name ?? e.id) === name && e._own);
  const shown = (p, name, what = 'effect') => (ownEffect(p, name) || (p?.item?.template === name && p.item._ownTemplate) ? `the ${what} of your own (cut0 does not show its name)` : `"${name}"`);
  const plain = (p, name, what = 'effect') => (shown(p, name, what).startsWith('"') ? name : `your ${what}`);
  // A clip whose source cut0 cannot follow frame by frame: its frames are scaled to the project's rate.
  const scaled = (p) => (p?.item?.rateConform ?? []).includes('scaled');
  const SCALED = 'its frames are scaled to the project\'s rate (FCPXML conform-rate with scaleEnabled), which cut0 does not turn into steps';

  const src = (p) => ({ in: p.sourceIn, out: p.sourceOut });
  const mine = (c, verb, kinds = MEDIA) => kinds.has(c.kind) && c.step === `${c.kind}.${verb}`;
  const has = (x) => x !== null && x !== undefined;

  // The working copy: every step reads its times and targets from it and is done on it as it is made.
  const F = ratSeconds(frameDuration);
  const W = new Timeline(before, marks.before, work, F);
  const want = new Timeline(after, marks.after, work, F);
  W.log = [];
  // Two connected items a version holds over each other in one lane (a library may, below the
  // primary storyline) are taken as they are: the steps may leave them, or put them, over each
  // other in that lane, and say so where a step does (sharing).
  W.allow([...W.overlaps(), ...want.overlaps()]);
  const markAfter = new Map(marks.after.map((m) => [m.id, m]));
  const placeOf = (id) => { const x = W.get(id); return x.line === PRIMARY ? 'primary' : x.line !== null ? 'storyline' : 'connected'; };
  const laneOf = (id) => { const x = W.get(id); return x.line === null ? x.lane : x.line === PRIMARY ? 0 : W.get(x.line).lane; };
  // Where a clip opens in its source as the owner has it: a start trim from a medium at another rate
  // moves its start by whole frames of the project (the working copy's length and start follow
  // them), which may land it less than half a frame of its source from the in-point the working
  // copy has, until its source changes again.
  const landedAt = new Map();
  const landing = (id) => { const x = W.get(id); const l = landedAt.get(id); return l && has(x.src) && l.src.eq(x.src) ? l : null; };
  const opensAt = (id) => landing(id)?.from ?? W.get(id).src;
  // An item of the working copy as an action points at it: what the owner sees of it in the timeline.
  const target = (id) => {
    const x = W.get(id);
    const told = twins(id).some((k) => laneOf(k) === laneOf(id) && !near(W.duration(k), W.duration(id)));
    const by = tellOf(id);
    return { kind: x.kind, asset: x.assets?.[0] ?? null, at: tc(W.start(id)), place: placeOf(id), lane: laneOf(id), source: has(x.src) ? srcTc(opensAt(id), x) : null, ...(told ? { length: lengthTc(W.duration(id)) } : {}),
      ...(by?.shown ? { shown: by.shown } : by?.alike ? { alike: by.alike } : {}) };
  };
  // The other items of the same kind and media that start with an item.
  const twins = (id) => {
    const x = W.get(id); const t = W.start(id); const u = t.toNumber();
    const alike = (y) => y.kind === x.kind && (y.assets?.[0] ?? null) === (x.assets?.[0] ?? null);
    // connected items far from it are ruled out by where they start as a float
    return W.nearby(t, near, (y, k) => alike(y) && Math.abs(W.roughStart(k) - u) < 2 * NEAR).filter((k) => k !== id && alike(W.get(k)) && near(W.start(k), t));
  };
  const looks = new Map();
  const lookOf = (id) => {
    if (looks.has(id)) return looks.get(id);
    const o = before.get(id)?.item ?? cameFrom.get(id);
    if (o) return { off: o.enabled === false, only: o._look?.only ?? null, roles: o.roles ?? [], name: o._look?.name ?? null, own: ownOf(o) };
    const r = before.get(replaced.get(id))?.item;
    if (r) return { off: r.enabled === false, only: r._look?.only ?? null, roles: r.roles ?? [], name: r._look?.name ?? null, own: id };
    const n = after.get(id)?.item;
    return { off: false, only: null, roles: (n?.roles ?? []).filter((x) => (n.kind === 'title' ? x === 'titles' : x === 'video' || x === 'dialogue')), name: n?._look?.name ?? null, own: ownOf({}) };
  };
  const relook = (id, change) => looks.set(id, { ...lookOf(id), ...change });
  const standard = (id) => lookOf(id).roles.map((r) => r.split('.')[0]).filter((r) => ROLE_NAMES[r]);
  // Two items alike in all the owner sees.
  const alikeAll = (a, b) => {
    const x = W.get(a); const y = W.get(b); const la = lookOf(a); const lb = lookOf(b);
    return near(W.duration(a), W.duration(b)) && (has(x.src) ? has(y.src) && near(x.src, y.src) : !has(y.src))
      && la.off === lb.off && la.only === lb.only && la.roles.join() === lb.roles.join() && la.name === lb.name && la.own === lb.own;
  };
  const tellOf = (id) => {
    const by = twins(id).filter((k) => laneOf(k) === laneOf(id));
    if (!by.length || by.every((k) => alikeAll(k, id))) return null;
    const x = W.get(id); const d = W.duration(id); const src = has(x.src) ? srcTc(opensAt(id), x) : null;
    const L = lookOf(id); const mine = standard(id);
    const theirs = [...new Set(by.flatMap(standard))].filter((r) => !mine.includes(r));
    const ways = [
      { is: (k) => near(W.duration(k), d), words: `the one ${len(d)} long` },
      ...(src ? [{ is: (k) => { const y = W.get(k); return has(y.src) && srcTc(opensAt(k), y) === src; }, words: `the one that opens on ${src} of its source` }] : []),
      { is: (k) => lookOf(k).off === L.off, words: L.off ? 'the disabled one' : 'the enabled one', shown: L.off ? 'disabled' : 'enabled' },
      { is: (k) => lookOf(k).only === L.only, words: L.only ? `the ${L.only} only one` : 'the one with both video and audio', shown: L.only ? `${L.only} only` : 'video and audio' },
      ...mine.map((r) => ({ is: (k) => standard(k).includes(r), words: `the one with the ${ROLE_NAMES[r][0]} role`, shown: `role ${r}` })),
      ...theirs.map((r) => ({ is: (k) => !standard(k).includes(r), words: `the one without the ${ROLE_NAMES[r][0]} role`, shown: `not role ${r}` })),
    ];
    const way = ways.find((w) => by.every((k) => !w.is(k))) ?? ways.find((w) => by.some((k) => !w.is(k)) && by.filter(w.is).every((k) => alikeAll(k, id)));
    return way ?? { alike: by.length + 1 };
  };
  const toldAlike = new Set();
  const here = (id, { lane = false } = {}) => {
    const x = W.get(id); const t = W.start(id);
    const others = twins(id);
    const at = `${named(x)} at ${tc(t)}${!lane && !others.length ? '' : placeOf(id) === 'primary' ? ' in the primary storyline' : ` in lane ${laneOf(id)}`}`;
    const by = tellOf(id);
    if (!by) return at;
    if (by.words) return `${at} (${by.words})`;
    const key = `${tc(t)}|${laneOf(id)}|${x.assets?.[0]}`;
    if (!toldAlike.has(key)) {
      toldAlike.add(key);
      unsupported.push({ step: 'clip.alike', at: tc(t), text: `${named(x)} at ${tc(t)} in lane ${laneOf(id)} is one of ${by.alike} there alike in all cut0 shows: only a name, a role or sub-role of your own, or a setting such as its volume, an effect or a transform, tells them apart. Where a step names one of them, pick it by those in the inspector, as the new version has the clip the step is for.` });
    }
    return `${at} (one of ${by.alike} alike here: see the pitfalls)`;
  };
  const connectedName = (x) => named(x).replace(/^the /, 'the connected ');
  const connectedHere = (id, opts) => here(id, opts).replace(/^the /, 'the connected ');
  // The items under the playhead at a time, other than storylines themselves.
  const covering = (t) => W.nearby(t, near).filter((k) => W.get(k).kind !== 'storyline' && W.start(k).cmp(t) < 0 && W.end(k).cmp(t) > 0);
  // An item of the new version where it is in the working copy.
  const now = (id) => { const p = after.get(id); return p && W.has(id) ? { ...p, start: W.start(id), end: W.end(id) } : p; };
  // Where the new version has an item, to check by: its start, length, source and what holds it.
  const asNew = (id) => {
    const n = after.get(id); const p = n.parent ? after.get(n.parent) : null;
    const held = n.rel === 'connected' ? `connected to ${named(p)} at ${tc(p.start)} in lane ${n.lane}` : p ? `in the storyline at ${tc(p.start)}` : 'in the primary storyline';
    return `it starts at ${tc(n.start)}, is ${len(n.kind === 'storyline' ? want.duration(id) : n.duration)} long${n.sourceIn !== null ? `, opens on ${srcTc(n.sourceIn, n)} of its source` : ''}, and is ${held}`;
  };

  // Blades, and a section taken out of a clip (the jump cut): a clip trimmed where a new piece of
  // the same medium goes on from it. Found first, since a piece cut from a clip starts with the
  // clip's settings.
  const pieces = new Map(); // new pieces of media, by storyline and medium
  for (const a of found) {
    const p = mine(a, 'added') && after.get(a.id);
    if (!p || p.sourceIn === null) continue;
    const k = `${p.parent}|${p.assets?.[0]}`;
    if (!pieces.has(k)) pieces.set(k, []);
    pieces.get(k).push({ a, p });
  }
  const cuts = [];
  const taken = new Set();
  for (const t of found) {
    const o = mine(t, 'trimmed') && before.get(t.id); const n = after.get(t.id);
    if (!o || !n || o.sourceIn === null || scaled(n) || o.rel !== 'contained' || n.rel !== 'contained') continue;
    const so = src(o); const sn = src(n);
    const pool = (pieces.get(`${n.parent}|${n.assets?.[0]}`) ?? []).filter((x) => !taken.has(x.a));
    const later = near(sn.in, so.in);
    if (!later && !near(sn.out, so.out)) continue;
    const chain = [];
    let edge = later ? n.end : n.start; let at = later ? sn.out : sn.in;
    const onward = (x) => (later ? near(x.p.start, edge) && (near(x.p.sourceIn, at) || Q.of(x.p.sourceIn).cmp(at) > 0) && (near(src(x.p).out, so.out) || src(x.p).out.cmp(so.out) < 0)
      : near(x.p.end, edge) && (near(src(x.p).out, at) || src(x.p).out.cmp(at) < 0) && (near(x.p.sourceIn, so.in) || Q.of(x.p.sourceIn).cmp(so.in) > 0));
    while (!near(at, later ? so.out : so.in)) {
      const x = pool.find((y) => !chain.includes(y) && onward(y));
      if (!x) break;
      chain.push(x);
      edge = later ? x.p.end : x.p.start; at = later ? src(x.p).out : x.p.sourceIn;
    }
    if (!chain.length || !near(at, later ? so.out : so.in)) continue;
    for (const x of chain) taken.add(x.a);
    const parts = later ? [{ id: t.id, p: n }, ...chain.map((x) => ({ id: x.a.id, p: x.p }))] : [...chain.reverse().map((x) => ({ id: x.a.id, p: x.p })), { id: t.id, p: n }];
    cuts.push({ t, chain, n, parts, later });
  }
  const cameFrom = new Map(cuts.flatMap(({ t, chain }) => chain.map((x) => [x.a.id, before.get(t.id).item])));
  const changes = found.flatMap((c) => (c.step === `${c.kind}.added` && c.kind !== 'transition' && after.get(c.id)?.item ? [c, ...settingsOf(after.get(c.id).item, { frameHeight, from: cameFrom.get(c.id) })] : [c]));
  const used = new Set();
  const replaced = new Map(changes.filter((c) => c.replaces && c.replaces !== c.id).map((c) => [c.id, c.replaces]));
  const edits = [];
  const unsupported = [];
  const cannotIds = new Set();
  const byId = new Map();
  for (const c of changes) { if (!byId.has(c.id)) byId.set(c.id, []); byId.get(c.id).push(c); }
  const others = (c) => (byId.get(c.id) ?? []).filter((x) => x !== c && !used.has(x));
  const step = (o) => {
    const s = { do: o.do, why: o.why, check: o.check, panel: o.panel, control: o.control, ...(o.value !== undefined ? { value: String(o.value) } : {}), at: tc(o.at), who: 'owner' };
    for (const [k, max] of Object.entries(LIMITS)) if (typeof s[k] === 'string') s[k] = s[k].slice(0, max);
    const t = technique(o.technique);
    if (t) s.technique = t;
    if (evidence.length) s.evidence = evidence;
    s.action = o.action;
    return s;
  };
  const edit = (label, pages, list, ...consumed) => {
    for (const c of consumed) used.add(c);
    const on = consumed.find((c) => W.has(c.id))?.id;
    for (const s of list) s.action ??= { op: 'set', target: on ? target(on) : null };
    const shared = sharing();
    if (shared.length && list.length) {
      const last = list.at(-1); const more = [];
      for (const x of shared) { if (more.length || `${last.check}; ${x.text}`.length > LIMITS.check) more.push(x); else last.check = `${last.check}; ${x.text}`; }
      const look = (check) => list.push({ do: 'Look in the timeline at the connected clips this check names.', why: 'the step before puts more connected clips over others than one check holds', check, panel: 'timeline', control: 'Timeline', at: last.at, action: { op: 'look' } });
      const joined = (xs) => xs.map((x) => x.text).join('; ');
      const looks = [];
      let i = 0;
      while (looks.length < MOST_LOOKS && i < more.length) {
        const one = [more[i++]];
        while (i < more.length && `${joined(one)}; ${more[i].text}`.length <= LIMITS.check) one.push(more[i++]);
        looks.push(one);
      }
      const rest = more.slice(i);
      const counted = () => {
        const lanes = [...new Set(rest.map((x) => x.lane))].sort((a, b) => a - b);
        const from = rest.map((x) => x.from).reduce((a, b) => (b.cmp(a) < 0 ? b : a)); const to = rest.map((x) => x.to).reduce((a, b) => (b.cmp(a) > 0 ? b : a));
        return { text: `${plural(rest.reduce((n, x) => n + x.pairs, 0), 'more pair')} of connected items share time in lane${lanes.length > 1 ? 's' : ''} ${lanes.join(', ')} between ${tc(from)} and ${tc(to)}: ${ROWS}` };
      };
      if (rest.length) {
        const end = looks.at(-1);
        while (end.length && `${joined(end)}; ${counted().text}`.length > LIMITS.check) rest.unshift(end.pop());
        end.push(counted());
      }
      for (const one of looks) look(joined(one));
    }
    edits.push({ label: label.slice(0, 300), why_source: [...new Set(pages.map((k) => GUIDE_PAGES[k]))], steps: list.map(step) });
    for (const k of back.splice(0)) if (W.has(k)) { const r = settle(k); if (r !== true) { if (ended) blocked(k, r); else late.set(k, r); } }
  };
  const back = [];
  const said = new Set();
  const pairKey = (p, q) => [p, q].sort().join('\n');
  function sharing() {
    const pairs = []; const now = new Set();
    for (const [p, q, made] of W.noted.splice(0)) {
      const key = pairKey(p, q);
      if (now.has(key) || (!made && said.has(key)) || !W.has(p) || !W.has(q) || !W.over(p, q)) continue;
      now.add(key);
      pairs.push(W.start(p).cmp(W.start(q)) <= 0 ? [p, q] : [q, p]);
    }
    const count = new Map();
    for (const pq of pairs) for (const k of pq) count.set(k, (count.get(k) ?? 0) + 1);
    const out = []; const done = new Set();
    const least = (xs) => xs.reduce((a, b) => (b.cmp(a) < 0 ? b : a)); const most = (xs) => xs.reduce((a, b) => (b.cmp(a) > 0 ? b : a));
    for (const [p] of [...count].filter(([, n]) => n >= MOST_PAIRS).sort((x, y) => y[1] - x[1] || W.start(x[0]).cmp(W.start(y[0])))) {
      if (pairs.filter((pq) => pq.includes(p) && !done.has(pairKey(...pq))).length < MOST_PAIRS) continue;
      const lane = W.get(p).lane;
      const with_ = W.holding(lane, W.start(p), W.end(p), [p]).filter((k) => W.over(p, k));
      const from = least(with_.map((k) => most([W.start(p), W.start(k)]))); const to = most(with_.map((k) => least([W.end(p), W.end(k)])));
      for (const k of with_) { done.add(pairKey(p, k)); said.add(pairKey(p, k)); }
      out.push({ text: `${here(p)} shares time with ${with_.length} connected items in lane ${lane} from ${tc(from)} to ${tc(to)}: ${ROWS}`, lane, from, to, pairs: with_.length });
    }
    for (const [a, b] of pairs) {
      const key = pairKey(a, b);
      if (done.has(key)) continue;
      said.add(key);
      const lane = W.get(a).lane;
      out.push({ text: `${here(a)} and ${here(b)} share time in lane ${lane}: ${ROWS}`, lane, from: W.start(b), to: least([W.end(a), W.end(b)]), pairs: 1 });
    }
    return out;
  }
  let pending = null;
  const staged = (give, run) => { const was = pending; pending = give; const out = run(); pending = was; return out; };
  const flush = () => { const give = pending; pending = null; give?.(); };
  const cannot = (c, what) => { used.add(c); cannotIds.add(c.id); unsupported.push({ step: c.step, ...(c.tc ? { at: c.tc } : {}), text: `cut0 cannot turn this change into Final Cut steps: ${what}` }); };
  const of = (name, kinds = null) => changes.filter((c) => !used.has(c) && (typeof name === 'string' ? c.step === name : name.test(c.step)) && (!kinds || kinds.has(c.kind)));
  const takes = (gone) => { for (const k of gone) for (const y of byId.get(k) ?? []) if (y.step === `${y.kind}.removed`) used.add(y); };
  const keyAt = (n, t) => (library ? seconds(t) : n.start.add(seconds(t)));
  const volumeAt = (n, t) => n.start.add(seconds(t)).sub(library ? n.sourceIn : 0);
  const partial = (c, n, k, what) => {
    const kept = k.times?.length ?? 0;
    if (Number.isInteger(k.keyframes) && k.keyframes > kept) unsupported.push({ step: c.step, at: tc(n.start), text: `cut0 reads the first ${kept} of the ${k.keyframes} keyframes of ${what} on ${named(n)} at ${tc(n.start)}: set the other ${k.keyframes - kept} as the new version has them.` });
  };

  // ---- what each change is, found before any step is made ----
  const linesOf = (pl) => {
    const m = new Map();
    for (const p of pl.values()) if (p.rel === 'contained' && p.kind !== 'transition') { const k = p.parent ?? PRIMARY; if (!m.has(k)) m.set(k, []); m.get(k).push(p.id); }
    return m;
  };
  const oldLines = linesOf(before); const newLines = linesOf(after);
  const both = (id) => before.has(id) && after.has(id);
  const slot = (id, pl, lines) => {
    const k = pl.get(id).parent ?? PRIMARY; const L = lines.get(k) ?? []; const i = L.indexOf(id);
    return `${k}|${L.slice(0, i).reverse().find(both) ?? ''}|${L.slice(i + 1).find(both) ?? ''}`;
  };
  const newGaps = of('gap.added').filter((g) => after.get(g.id)?.rel === 'contained');
  const paired = new Set();
  const gapFor = new Map();
  for (const r of of(/\.removed$/, MEDIA).filter((c) => mine(c, 'removed') && before.get(c.id)?.rel === 'contained')) {
    const k = slot(r.id, before, oldLines); const o = before.get(r.id);
    const g = newGaps.find((x) => { const p = after.get(x.id); return !paired.has(x) && near(p.duration, o.duration) && (slot(x.id, after, newLines) === k || (p.parent === o.parent && near(p.start, o.start))); });
    if (g) { paired.add(g); gapFor.set(g.id, r); }
  }
  const liftFor = new Map();
  for (const m of of('item.moved')) {
    const o = before.get(m.id); const n = after.get(m.id);
    if (!o || !n || o.rel !== 'contained' || n.rel !== 'connected' || n.lane !== 1 || W.get(m.id)?.kids.length) continue;
    const g = newGaps.find((x) => x.id === n.parent && !paired.has(x));
    if (!g || slot(m.id, before, oldLines) !== slot(g.id, after, newLines) || !near(after.get(g.id).duration, o.duration) || !near(after.get(g.id).start, n.start)) continue;
    paired.add(g); liftFor.set(g.id, m);
  }
  const sameGap = new Map();
  for (const r of of('gap.removed').filter((c) => before.get(c.id)?.rel === 'contained')) {
    const k = slot(r.id, before, oldLines);
    const g = newGaps.find((x) => !paired.has(x) && slot(x.id, after, newLines) === k);
    if (g) { paired.add(g); sameGap.set(g.id, r); }
  }
  const rolls = new Map(); const slides = new Map();
  {
    const trims = of(/\.trimmed$/, MEDIA).map((c) => ({ c, o: before.get(c.id), n: after.get(c.id) })).filter((x) => x.o && x.n && x.o.sourceIn !== null && x.n.rel === 'contained' && x.o.rel === 'contained' && !cuts.some((y) => y.t === x.c));
    const frameKey = (p, t) => `${p}|${nearestFrame(t, R)}`;
    const trimAt = new Map(trims.map((y) => [frameKey(y.n.parent, y.n.start), y]));
    const itemAt = new Map([...after.values()].filter((z) => z.rel === 'contained' && z.kind !== 'transition').map((z) => [frameKey(z.parent, z.start), z]));
    const done = new Set();
    for (const x of trims) {
      if (done.has(x) || !near(x.o.sourceIn, x.n.sourceIn)) continue;
      const d = x.n.duration.sub(x.o.duration);
      const fits = (y) => y && !done.has(y) && y !== x && y.n.parent === x.n.parent && near(src(y.o).out, src(y.n).out) && near(y.n.sourceIn.sub(y.o.sourceIn), d);
      const y = trimAt.get(frameKey(x.n.parent, x.n.end));
      if (fits(y)) { done.add(x); done.add(y); rolls.set(x.c.id, { x, y, d }); continue; }
      const mid = itemAt.get(frameKey(x.n.parent, x.n.end));
      const z = mid && before.has(mid.id) && trimAt.get(frameKey(x.n.parent, mid.end));
      if (fits(z) && near(z.n.start, mid.end) && near(mid.start.sub(before.get(mid.id).start), d)) { done.add(x); done.add(z); slides.set(x.c.id, { x, mid, z, d }); }
    }
  }
  const reorders = new Map();
  for (const m of of('item.moved')) {
    const o = before.get(m.id);
    if (m.why !== REORDERED || o?.rel !== 'contained' || o.kind === 'transition') continue;
    const k = o.parent ?? PRIMARY;
    if (!reorders.has(k)) reorders.set(k, new Map());
    reorders.get(k).set(m.id, m);
  }
  const lifted = new Set(liftFor.values());
  const outOf = new Map(of('item.moved').filter((m) => !lifted.has(m) && before.get(m.id)?.rel === 'contained' && after.get(m.id)?.rel === 'connected').map((m) => [m.id, m]));
  const keptOld = new Set([...gapFor.values(), ...sameGap.values()].map((r) => r.id));
  const cutOf = new Map(cuts.flatMap((x) => [[x.t.id, x], ...x.chain.map((y) => [y.a.id, x])]));
  const STRUCTURE = /\.(trimmed|resized|replaced|slipped|sourceChanged|moved)$|^template\.changed$/;

  // ---- 1. transitions the new version does without, where they are before anything moves ----
  function removeTransition(c) {
    const o = before.get(c.id);
    const w = W.pointOf(c.id);
    W.deleteTransition(c.id);
    edit(`Remove the transition at ${tc(w)}`, ['transitionDelete'], [{ do: `Select the transition at ${tc(w)} and press Delete.`, why: o?.edge ? `to ${o.edge === 'start' ? 'open' : 'close'} with no transition` : 'to cut straight from one shot to the next',
      check: o?.edge ? `no transition is at ${tc(w)}` : `the shots meet at ${tc(w)} with no transition`, panel: 'timeline', control: 'Delete', at: w, technique: o?.edge ? undefined : 'hard-cut', action: { op: 'deleteTransition', at: tc(w) } }], c);
  }

  // ---- 2. clips that change places in their storyline: one drag each, connected storylines first ----
  function reorderPass() {
    for (const k of [...reorders.keys()].sort((x, y) => (x === PRIMARY) - (y === PRIMARY))) {
      const moving = reorders.get(k);
      if (!W.lines.has(k)) { for (const m of moving.values()) cannot(m, `a clip that changes places in a storyline cut0 cannot follow, at ${m.tc}`); continue; }
      const there = new Set(W.line(k));
      const order = (newLines.get(k) ?? []).filter((id) => there.has(id));
      const where = k === PRIMARY ? 'primary storyline' : `storyline at ${tc(W.start(k))}`;
      const many = moving.size > MOST_DRAGS;
      if (many) unsupported.push({ step: 'item.moved', at: tc(W.start(W.line(k)[0])), text: `cut0 cannot turn this change into Final Cut steps: ${moving.size} clips change places in the ${where}, more than the ${MOST_DRAGS} drags cut0 gives. Before the other steps, put the clips of the ${where} in the new version's order.` });
      order.forEach((id, i) => {
        if (!moving.has(id)) return;
        const pred = i ? order[i - 1] : null;
        // past the drags cut0 gives, the working copy is put in order with no step
        if (many) { takes(W.moveAfter(id, pred, k)); used.add(moving.get(id)); return; }
        const o = W.get(id); const opens = has(o.src) ? srcTc(opensAt(id), o) : null;
        const from = W.start(id); const tg = target(id);
        const onto = pred ? `to just after ${here(pred)}` : `to the start of the ${where}`;
        const action = { op: 'moveAfter', target: tg, after: pred ? target(pred) : null, line: k === PRIMARY ? null : tc(W.start(k)) };
        takes(ripple((t) => t.moveAfter(id, pred, k), id));
        const at = W.start(id);
        edit(`Move ${named(o)} to ${tc(at)}`, ['arrange'], [{
          do: `Drag ${named(o)}${opens ? ` (the one that opens on ${opens} of its source)` : ''} at ${tc(from)} ${onto}, so it starts at ${tc(at)}.`,
          why: 'the new version plays it in another place in its storyline; clips that change places are moved first', check: `${named(o)} starts at ${tc(at)}`,
          panel: 'timeline', control: 'Drag in the timeline', at, action: { ...action, to: tc(at) },
        }], moving.get(id));
      });
    }
  }

  // ---- 3. each storyline, from its start to its end, in the new version's order ----
  function blade(at, on) {
    const which = covering(at).length > 1 ? `select ${here(on)}` : 'select the clip under it';
    return { do: `${goto(at)}, ${which}, and choose Trim > Blade (Command-B).`, why: `to cut ${named(W.get(on))} in two at ${tc(at)}`,
      check: `a new edit point shows at ${tc(at)}, with the same media on both sides`, panel: 'timeline', control: 'Trim > Blade', at, action: { op: 'blade', at: tc(at), target: target(on) } };
  }
  // A cut clip, from its first piece to its last: a blade at each edit point, and two blades and a
  // delete where a moment of the source between two pieces is taken out (a jump cut). The moment
  // taken out is as long in the timeline as in the clip's own time, which a time map turns into
  // more or less of the source.
  const ownIn = (p) => p.item?._retime?.start ?? p.sourceIn;
  const ownOut = (p) => (p.item?._retime ? p.item._retime.start.add(p.duration) : p.sourceOut);
  function doCut(cut) {
    const { t, chain, n, parts, later } = cut;
    cut.done = true;
    const id = t.id;
    if (!W.has(id)) { cannot(t, `a blade of a clip cut0 cannot follow, at ${t.tc}`); for (const x of chain) used.add(x.a); return; }
    if (W.get(id).item?.retimed && !W.get(id).map) { cannot(t, `a blade of the retimed clip at ${tc(W.start(id))}: cut0 does not read the speed of a clip from a library read`); for (const x of chain) used.add(x.a); return; }
    // Settings every piece has are made on the clip before the blades, so each piece has them.
    if (later && chain.every((x) => !settingsOf(x.p.item, { frameHeight, from: n.item }).length)) {
      for (const c of others(t)) if (!STRUCTURE.test(c.step)) setting(c);
      for (const x of chain) for (const c of others(x.a)) if (!STRUCTURE.test(c.step)) used.add(c);
    }
    let rest = id;
    parts.forEach((part, i) => {
      if (i === parts.length - 1) return;
      const next = parts[i + 1];
      const last = i === parts.length - 2;
      const restId = last ? next.id : `${id}#${i + 1}`;
      const k = part.p.duration;
      const gap = Q.of(ownIn(next.p)).sub(ownOut(part.p));
      const at = W.start(rest).add(k);
      const what = named(part.p);
      const one = blade(at, rest);
      const consumed = last ? [t, ...chain.map((x) => x.a)] : [];
      if (gap.toNumber() < NEAR) {
        W.blade(rest, k, part.id, restId);
        rest = restId;
        edit(`Cut ${what} in two at ${tc(at)}`, ['blade', 'timecode'], [one], ...consumed);
        return;
      }
      const mid = `${id}#${i + 1}r`; const out = `${id}#${i + 1}out`;
      W.blade(rest, k, part.id, mid);
      const two = blade(at.add(gap), mid);
      W.blade(mid, gap, out, restId);
      rest = restId;
      const del = { do: `Select the ${fr(gap)} piece between ${tc(at)} and ${tc(at.add(gap))} and choose Edit > Delete (Delete).`, why: `to take out the moment between ${srcTc(src(part.p).out, part.p)} and ${srcTc(next.p.sourceIn, next.p)} of its source, so two moments of the same shot meet`,
        check: `at ${tc(at)} the clip jumps from ${srcTc(src(part.p).out, part.p)} to ${srcTc(next.p.sourceIn, next.p)} of its source`, panel: 'timeline', control: 'Edit > Delete', at, technique: 'jump-cut', action: { op: 'delete', target: target(out) } };
      // Delete takes a clip's connected items with it (remove-clips-from-projects-verc5d34129): what
      // the new version keeps on the piece that goes is dragged to its place first, and a storyline
      // on it that the new version does without gives up the clips it keeps
      const keep = () => W.get(out).kids.filter((x) => after.has(x) && W.has(after.get(x).parent));
      const kept = (y) => W.line(y).filter((k) => outOf.has(k) && W.has(after.get(k).parent));
      const holds = W.get(out).kids.filter((y) => W.get(y).kind === 'storyline' && !after.has(y) && kept(y).length);
      if (keep().length || holds.length) {
        edit(`Cut ${what} at ${tc(at)} and ${tc(at.add(gap))}`, ['blade', 'timecode'], [one, two]);
        for (const y of holds) if (!breakOne(y)) for (const k of kept(y)) dragOut(outOf.get(k));
        for (const x of keep()) {
          const n = after.get(x); const T = connectAt(n); const end = T.add(W.duration(x));
          const moves = (byId.get(x) ?? []).filter((c) => !used.has(c) && c.step === 'item.moved');
          if (makeRoom(n.lane, T, end, x)) shift(x, T, n.lane, null, moves);
          else shift(x, T, freeLane(W.get(x).lane, T, end, x), 'to take it off the piece that goes while its place is held; it goes to its place next');
        }
        takes(ripple((t) => t.delete(out), out));
        edit(`Take ${len(gap)} out of ${what} at ${tc(at)}`, ['remove'], [del], ...consumed);
        return;
      }
      const blades = [one, two];
      takes(staged(() => edit(`Cut ${what} at ${tc(at)} and ${tc(at.add(gap))}`, ['blade', 'timecode'], blades.splice(0)), () => ripple((t) => t.delete(out), out)));
      edit(`Take ${len(gap)} out of ${what} at ${tc(at)}`, blades.length ? ['blade', 'timecode', 'remove'] : ['remove'], [...blades, del], ...consumed);
    });
  }
  const addedOf = (id) => (byId.get(id) ?? []).filter((x) => x.step === `${x.kind}.added`);
  function doGap(gid) {
    const r = gapFor.get(gid);
    if (!W.has(r.id)) { cannot(r, `a clip replaced with a gap that cut0 cannot follow, at ${r.tc}`); return; }
    const w = W.start(r.id); const what = here(r.id); const tg = target(r.id); const d = W.get(r.id).dur; const x = W.get(r.id);
    takes(W.replaceWithGap(r.id, gid, after.get(gid).item));
    edit(`Replace ${named(x)} at ${tc(w)} with a gap`, ['remove'], [{
      do: `Select ${what} and choose Edit > Replace with Gap (Shift-Delete).`, why: 'to take the clip out without moving what comes after it or the clips connected to it',
      check: `a ${len(d)} gap is at ${tc(w)} and the clips after it have not moved`, panel: 'timeline', control: 'Edit > Replace with Gap', at: w, action: { op: 'replaceWithGap', target: tg },
    }], r, ...addedOf(gid));
  }
  function doLift(gid) {
    const m = liftFor.get(gid);
    const x = W.get(m.id); const w = W.start(m.id); const what = here(m.id); const tg = target(m.id);
    // it goes to lane 1 over its place: what holds that moves first
    if (!makeRoom(1, w, w.add(x.dur), m.id)) { cannot(m, `${what} lifted out of the storyline into lane 1, where ${holders(1, w, w.add(x.dur)).map((k) => here(k)).join(' and ')} stays. Check: ${asNew(m.id)}.`); return; }
    W.lift(m.id, gid, after.get(gid).item);
    edit(`Lift ${named(x)} out of the storyline at ${tc(w)}`, ['arrange'], [{
      do: `Select ${what} and choose Edit > Lift from Storyline (Option-Command-Up Arrow).`, why: 'to keep the clip where it plays, connected above the storyline, with a gap in its place',
      check: `the clip is connected above a gap at ${tc(w)}`, panel: 'timeline', control: 'Edit > Lift from Storyline', at: w, action: { op: 'lift', target: tg },
    }], m, ...addedOf(gid));
  }
  function doSameGap(gid) {
    const r = sameGap.get(gid);
    W.rename(r.id, gid);
    for (const c of [r, ...addedOf(gid)]) used.add(c);
    if (!near(W.get(gid).dur, after.get(gid).duration)) changeDuration(gid, after.get(gid).duration, null);
  }
  function changeDuration(id, d, c) {
    keepMarks(id, ZERO, d);
    const what = here(id); const tg = target(id); const s0 = W.start(id); const x = W.get(id);
    along(id, (t) => t.setDuration(id, d));
    edit(`Make ${named(x)} at ${tc(s0)} ${len(d)} long`, [x.kind === 'transition' ? 'transitionTime' : 'trim'], [{
      do: `Select ${what}, choose Modify > Change Duration (Control-D), type ${typed(d)}, and press Return.`, why: 'to give it the new version\'s length',
      check: `${named(x)} is ${len(d)} long`, panel: 'timeline', control: 'Modify > Change Duration', value: len(d), at: s0, action: { op: 'changeDuration', target: tg, frames: nFrames(d) },
    }], ...(c ? [c] : []));
  }
  function doRoll({ x, y, d }) {
    // not side by side yet (a clip between them goes later): each is trimmed on its own
    if (W.after(x.c.id) !== y.c.id) return;
    keepMarks(x.c.id, ZERO, W.get(x.c.id).dur.add(d));
    keepMarks(y.c.id, d, W.get(y.c.id).dur);
    const from = W.end(x.c.id); const to = from.add(d);
    ripple((t) => t.roll(x.c.id, d), x.c.id, y.c.id);
    edit(`Roll the edit point at ${tc(from)} to ${tc(to)}`, ['roll', 'trim'], [{
      do: `Press T for the Trim tool, click the edit point at ${tc(from)} so both sides are selected, move the playhead to ${tc(to)}, and choose Trim > Extend Edit (Shift-X).`,
      why: `to move the cut ${fr(d)} ${d.n > 0n ? 'later' : 'earlier'} without changing the length of the timeline`,
      check: `the edit point is at ${tc(to)} and the timeline is as long as before`, panel: 'timeline', control: 'Trim > Extend Edit', at: to, action: { op: 'roll', at: tc(from), to: tc(to) },
    }], x.c, y.c);
  }
  function doSlide({ x, mid, z, d }) {
    if (W.before(mid.id) !== x.c.id || W.after(mid.id) !== z.c.id) return;
    keepMarks(x.c.id, ZERO, W.get(x.c.id).dur.add(d));
    keepMarks(z.c.id, d, W.get(z.c.id).dur);
    const from = W.start(mid.id); const what = here(mid.id); const tg = target(mid.id);
    ripple((t) => t.slide(mid.id, d), mid.id);
    const at = W.start(mid.id);
    edit(`Slide ${named(mid)} ${fr(d)} ${d.n > 0n ? 'later' : 'earlier'}`, ['slide'], [{
      do: `Press T for the Trim tool and Option-drag ${what} ${d.n > 0n ? 'right' : 'left'} until it starts at ${tc(at)}.`,
      why: 'to move the clip along the timeline while the clips on each side give or take the frames',
      check: `the clip starts at ${tc(at)}, keeps its frames, and the timeline is as long as before`, panel: 'timeline', control: 'Trim tool (Option-drag)', at, action: { op: 'slide', target: tg, frames: Number(nearestFrame(d, R)) },
    }], x.c, z.c);
  }
  // A kept item of a storyline: its replacement, speed, trims and slip, as the working copy has it.
  function structure(id) {
    if (rolls.has(id)) doRoll(rolls.get(id));
    if (slides.has(id)) doSlide(slides.get(id));
    if (W.get(id).kind === 'gap') {
      for (const c of (byId.get(id) ?? []).filter((y) => !used.has(y))) if (c.step.startsWith('gap.')) used.add(c);
      if (!near(W.get(id).dur, after.get(id).duration)) changeDuration(id, after.get(id).duration, null);
      return;
    }
    const list = () => (byId.get(id) ?? []).filter((c) => !used.has(c));
    for (const c of list()) if (!used.has(c) && REPLACES.has(c.step)) replacedStep(c, id);
    for (const c of list()) if (!used.has(c) && c.step === 'parameter.changed' && /retim/i.test(c.effect ?? '')) speedStep(c, id);
    for (const c of list()) if (!used.has(c) && /\.(trimmed|resized)$/.test(c.step)) lengthStep(c, id);
    for (const c of list()) if (!used.has(c) && c.step === 'clip.slipped') slipStep(c, id);
  }
  function storylinePass() {
    for (const [k, ids] of newLines) {
      if (!W.lines.has(k)) continue;
      for (const id of ids) {
        if (cutOf.has(id)) { if (!cutOf.get(id).done) doCut(cutOf.get(id)); continue; }
        if (gapFor.has(id)) { doGap(id); continue; }
        if (liftFor.has(id)) { doLift(id); continue; }
        if (sameGap.has(id)) { doSameGap(id); continue; }
        if (W.has(id)) { const x = W.get(id); if (x.line === k || ((x.line === null || (k === PRIMARY && x.line !== PRIMARY)) && dragIn(id, k))) structure(id); continue; }
        if (!before.has(id)) for (const c of addedOf(id)) if (!used.has(c)) addInto(c, id, k);
      }
    }
  }

  // A connected clip, or a clip of a connected storyline, the new version plays in the primary
  // storyline: dragged to the edit point just after the item before it there, which inserts it
  // (its trims follow, as a kept item's).
  function dragIn(id, k) {
    const moves = (byId.get(id) ?? []).filter((c) => !used.has(c) && c.step === 'item.moved');
    if (k !== PRIMARY) { for (const c of moves) cannot(c, `${named(W.get(id))} at ${tc(W.start(id))} goes from its connected place into a connected storyline`); return false; }
    const L = W.line(k);
    const order = newLines.get(k);
    let i = order.indexOf(id) - 1;
    while (i >= 0 && !L.includes(order[i])) i--;
    const pred = i < 0 ? null : order[i];
    const index = pred === null ? 0 : L.indexOf(pred) + 1;
    const t = pred === null ? W.base : W.end(pred);
    const x = W.get(id); const what = x.line === null ? connectedHere(id, { lane: true }) : here(id); const tg = target(id); const opens = has(x.src) ? srcTc(opensAt(id), x) : null;
    const onto = pred === null ? 'at the start of the primary storyline' : `just after ${here(pred)}`;
    takes(ripple((t) => t.moveIn(id, k, index), id, k));
    edit(`Move ${named(x)} into the primary storyline at ${tc(t)}`, ['arrange'], [{
      do: `Drag ${what}${opens ? ` (the one that opens on ${opens} of its source)` : ''} into the primary storyline, to the edit point at ${tc(t)} ${onto}.`,
      why: 'the new version plays it in the primary storyline; dragged to an edit point there, it is inserted', check: `${named(x)} starts at ${tc(t)} in the primary storyline, and what came after it there starts ${fr(x.dur)} later`,
      panel: 'timeline', control: 'Drag in the timeline', at: t, action: { op: 'dragIn', target: tg, at: tc(t) },
    }], ...moves);
    return true;
  }

  // The source range of a clip to add, by its first and last frame of the source: the guide does
  // not say whether the end O sets takes in the frame under the playhead, so the steps name the
  // last frame the range holds. Its length is the clip's in the timeline before any speed change;
  // from a medium at another rate, the range comes to the nearest whole frame of the project's
  // rate (length), which fit() then makes the clip's.
  function markStep(n, why) {
    const own = n.sourceRate ?? R;
    const span = n.sourceOut.sub(n.sourceIn);
    const want = nFrames(span);
    const inTimeline = (k) => Number(onGrid(k, own).mul(R).roundHalfUp());
    const near0 = nearestFrame(span, own);
    const frames = [near0, near0 - 1n, near0 + 1n].find((k) => k > 0n && inTimeline(k) === want) ?? (near0 > 1n ? near0 : 1n);
    const last = onGrid(nearestFrame(n.sourceIn, own) + frames - 1n, own);
    const length = onGrid(inTimeline(frames), R);
    const long = own.eq(R) ? `, ${len(span)} long` : `, which is ${len(length)} in the timeline`;
    return { length, do: `In the browser, select ${named(n)} and mark the range that starts on frame ${srcTc(n.sourceIn, n)} and ends with frame ${srcTc(last, n)} of its source${long}: press I on its first frame, then O to end the range with its last frame.`, why,
      check: `the range runs from ${srcTc(n.sourceIn, n)} through ${srcTc(last, n)}${long}`, panel: 'browser', control: 'Mark > Set Range Start, Mark > Set Range End', at: n.start,
      action: { op: 'mark', asset: n.assets?.[0] ?? null, first: srcTc(n.sourceIn, n), last: srcTc(last, n) } };
  }
  // A clip from a range whose length in the timeline is not the new version's: its end trimmed to it.
  function fit(id, span, at) {
    const d = span.sub(W.get(id).dur);
    if (near(d, 0)) return [];
    const by = d.n < 0n ? d.mul(-1) : d;
    const step = { do: `Trim the end of ${here(id)} until it is ${len(span)} long: click its end edge (at ${tc(W.end(id))}) so it highlights, type ${d.n < 0n ? '-' : '+'}${typed(by)} (${fr(by)}), and press Return.`, why: 'whole frames of its source do not come to the new version\'s length at the project\'s frame rate',
      check: `the clip is ${len(span)} long`, panel: 'timeline', control: 'Clip edge, then + or - and a duration', at, action: { op: 'trimEdge', target: target(id), edge: 'end', frames: (d.n < 0n ? -1 : 1) * nFrames(by) } };
    along(id, (t) => t.setDuration(id, span));
    return [step];
  }
  // A new item of a storyline, just after the item before it in the new version, which is there by now.
  function addInto(c, id, k) {
    const n = after.get(id);
    const L = W.line(k);
    const order = newLines.get(k);
    let i = order.indexOf(id) - 1;
    while (i >= 0 && !L.includes(order[i])) i--;
    const index = i < 0 ? 0 : L.indexOf(order[i]) + 1;
    const t = index === 0 ? (k === PRIMARY ? W.base : W.start(k)) : W.end(L[index - 1]);
    const story = k === PRIMARY ? '' : `, select the storyline at ${tc(W.start(k))}`;
    const storyline = k === PRIMARY ? null : tc(W.start(k));
    const node = { id, kind: n.kind, assets: n.assets, src: n.sourceIn, item: n.item, sourceRate: n.sourceRate, sourceDrop: n.sourceDrop };
    if (MEDIA.has(n.kind)) {
      if (n.sourceIn === null) { cannot(c, `a new ${n.kind} at ${tc(t)} whose source range is not known`); return; }
      if (scaled(n)) { cannot(c, `a new ${n.kind} at ${tc(t)}: ${SCALED}`); return; }
      const span = n.sourceOut.sub(n.sourceIn);
      const mark = markStep({ ...n, start: t }, 'to pick the part of the source the new version uses');
      const append = k === PRIMARY && index === L.length;
      const cmd = append
        ? { do: 'Choose Edit > Append to Storyline (E).', why: 'to add the clip at the end of the storyline', check: `the clip is at ${tc(t)}, ${len(mark.length)} long, at the end of the storyline`, control: 'Edit > Append to Storyline', action: { op: 'append' } }
        : { do: `${goto(t)}${story}, then choose Edit > Insert (W).`, why: 'to add the clip here and move what comes after it later', check: `the clip is at ${tc(t)}, ${len(mark.length)} long, and what was there now starts ${fr(mark.length)} later`, control: 'Edit > Insert', action: { op: 'insert', at: tc(t), storyline } };
      takes(ripple((t) => t.insert(k, index, { ...node, dur: mark.length }), k));
      const label = `Add ${named(n)} at ${tc(t)}`; const pages = append ? ['range', 'append'] : ['range', 'insert', 'timecode'];
      const made = [mark, { ...cmd, panel: 'timeline', at: t }];
      const trim = staged(() => edit(label, pages, made.splice(0), c), () => fit(id, span, t));
      edit(made.length ? label : `Trim ${named(n)} at ${tc(W.start(id))}`, made.length ? pages : ['trim'], [...made, ...trim], c);
      for (const s of others(c)) if (s.step === 'parameter.changed' && /retim/i.test(s.effect ?? '')) speedStep(s, id);
      return;
    }
    const d = n.duration;
    const length = { do: `Select it, choose Modify > Change Duration (Control-D), type ${typed(d)}, and press Return.`, why: 'to give it the new version\'s length', check: `it is ${len(d)} long`, panel: 'timeline', control: 'Modify > Change Duration', value: len(d), at: t, action: { op: 'changeDuration', target: null, frames: nFrames(d) } };
    if (n.kind === 'gap') {
      takes(ripple((t) => t.insert(k, index, { ...node, src: null, dur: d }), k));
      edit(`Add a gap at ${tc(t)}`, ['insert', 'trim', 'timecode'], [
        { do: `${goto(t)}${story}, then choose Edit > Insert Generator > Gap (Option-W).`, why: 'to leave room with nothing in it', check: `a gap starts at ${tc(t)}`, panel: 'timeline', control: 'Edit > Insert Generator > Gap', at: t, action: { op: 'insertGap', at: tc(t), storyline } },
        length,
      ], c);
      return;
    }
    if (n.kind === 'title' || n.kind === 'generator') {
      const tpl = n.item?.template ?? c.template ?? null;
      const what = n.kind === 'title' ? 'title template' : 'generator';
      const own = !tpl || n.item?._ownTemplate;
      takes(ripple((t) => t.insert(k, index, { ...node, src: null, dur: d }), k));
      edit(`Add ${n.kind === 'title' ? 'a title' : 'a generator'} at ${tc(t)}`, ['title', 'trim'], [
        { do: `Open the Titles and Generators sidebar (Option-Command-1), find ${own ? `the ${what} of your own the new version uses (cut0 does not show its name)` : `"${tpl}"`}, and drag it to the edit point at ${tc(t)}${story ? ` in the storyline at ${storyline}` : ''}${n.kind === 'title' ? '; then type the title\'s text (cut0 does not read title text)' : ''}.`,
          why: n.kind === 'title' ? 'to put words on screen here, in the storyline' : 'to add the generator here, in the storyline', check: `${own ? `the ${n.kind}` : `"${tpl}"`} is in the storyline at ${tc(t)}`,
          panel: 'Titles and Generators sidebar', control: 'Titles and Generators sidebar', value: own ? undefined : tpl, at: t, technique: n.kind === 'title' ? 'title-card' : undefined, action: { op: 'insertTitle', at: tc(t), storyline, kind: n.kind } },
        length,
      ], c);
      return;
    }
    cannot(c, `a new ${n.kind} at ${tc(t)}`);
  }
  function replacedStep(c, id) {
    const n = now(id);
    const extra = others(c);
    const slip = extra.find((x) => x.step === 'clip.slipped');
    if (c.step === 'clip.replaced' && slip && extra.length === 1) { slipStep(slip, id, c); return; }
    const w = W.start(id); const what = here(id); const tg = target(id);
    if (n.kind === 'title' || n.kind === 'generator') {
      const tpl = n.item?.template ?? null;
      const own = !tpl || n.item?._ownTemplate;
      const kind = n.kind === 'title' ? 'title template' : 'generator';
      along(id, (t) => t.replace(id, { assets: null, src: null, dur: n.duration, item: n.item }));
      edit(`Change the ${n.kind} at ${tc(w)} to ${own ? `a ${kind} of your own` : `"${tpl}"`}`, ['title', 'replace', 'trim'], [
        { do: `Open the Titles and Generators sidebar (Option-Command-1), find ${own ? `the ${kind} of your own the new version uses (cut0 does not show its name)` : `"${tpl}"`}, drag it onto ${what}, and choose Replace from Start${n.kind === 'title' ? '; then type the title\'s text (cut0 does not read title text)' : ''}.`, why: `to put the new template in its place at the length the ${n.kind} has, as the guide gives no length for a new one`,
          check: `${own ? `the ${n.kind}` : `"${tpl}"`} is at ${tc(w)}`, panel: 'Titles and Generators sidebar', control: 'Replace from Start', value: own ? undefined : tpl, at: w, technique: n.kind === 'title' ? 'title-card' : undefined, action: { op: 'replaceTitle', target: tg } },
        { do: `Select it, choose Modify > Change Duration (Control-D), type ${typed(n.duration)}, and press Return.`, why: 'to give it the new version\'s length', check: `it is ${len(n.duration)} long`, panel: 'timeline', control: 'Modify > Change Duration', value: len(n.duration), at: w, action: { op: 'changeDuration', target: null, frames: nFrames(n.duration) } },
      ], c, ...extra.filter((x) => ['template.changed', 'title.textChanged', 'title.resized'].includes(x.step)));
      return;
    }
    if (n.sourceIn === null) { cannot(c, `a replaced ${n.kind} at ${tc(w)} whose source range is not known`); return; }
    if (scaled(n)) { cannot(c, `a replaced ${n.kind} at ${tc(w)}: ${SCALED}`); return; }
    // Replace gives the clip the length of the range marked, so its trim and new source are made by it.
    const span = n.sourceOut.sub(n.sourceIn);
    const mark = markStep({ ...n, start: w }, 'to pick the part of the source that goes in its place');
    along(id, (t) => t.replace(id, { assets: n.assets, src: n.sourceIn, dur: mark.length, item: n.item, sourceRate: n.sourceRate, sourceDrop: n.sourceDrop }));
    const made = [mark,
      { do: `Drag it onto ${what} and choose Replace (or select that clip and press Shift-R).`, why: 'to swap the clip for the range marked, at the range\'s length', check: `${named(n)} is at ${tc(w)}, ${len(mark.length)} long`, panel: 'timeline', control: 'Replace', at: w, action: { op: 'replace', target: tg } }];
    const also = extra.filter((x) => ['clip.trimmed', 'clip.slipped', 'clip.sourceChanged'].includes(x.step));
    const trim = staged(() => edit(`Replace the clip at ${tc(w)}`, ['replace', 'range'], made.splice(0), c, ...also), () => fit(id, span, w));
    edit(made.length ? `Replace the clip at ${tc(w)}` : `Trim ${named(n)} at ${tc(W.start(id))}`, made.length ? ['replace', 'range'] : ['trim'], [...made, ...trim], c, ...also);
  }
  // A trim, from where the clip's edges are in the working copy. A clip in a storyline ripples: its
  // start stays put and what comes after it moves. A connected clip does not: trimming its start
  // moves its start.
  function lengthStep(c, id) {
    const n = after.get(id); const x = W.get(id);
    if (!MEDIA.has(n.kind) || !has(x.src) || n.sourceIn === null) { changeDuration(id, n.duration, c); return; }
    if (before.get(id)?.item.retimed || n.item.retimed) { cannot(c, `a trim of the retimed clip at ${tc(W.start(id))}, from ${JSON.stringify(c.from)} to ${JSON.stringify(c.to)} in seconds of its source: cut0 does not work out the timeline frames of a trim through a speed change`); return; }
    if (scaled(n)) { cannot(c, `a trim of the clip at ${tc(W.start(id))}: ${SCALED}`); return; }
    const list = [];
    const connected = x.line === null;
    const dIn = n.sourceIn.sub(x.src);
    // A trim moves an edge by whole frames of the project. From a medium at another rate, the
    // nearest whole number of them lands less than half a frame of the source away, or the trim is
    // named: at half a frame, which source frame it lands on is a tie.
    const off = dIn.sub(onGrid(nFrames(dIn), R));
    if ((off.n < 0n ? off.mul(-1) : off).cmp(new Q(1n).div(n.sourceRate ?? R).div(2n)) >= 0) {
      const s0 = W.start(id); const end = (connected ? s0.add(dIn) : s0).add(n.duration); const mark = markStep({ ...n, start: s0 }, '');
      cannot(c, `a trim of the start of the clip at ${tc(s0)} to ${srcTc(n.sourceIn, n)} of its source, ${Math.abs(dIn.mul(R).toNumber()).toFixed(2)} frames from where it starts: not a whole number of the project's frames, and the nearest whole number lands half a frame of its source or more away, so cut0 does not say which frame Final Cut Pro lands on. Check: it opens on ${srcTc(n.sourceIn, n)} of its source and ends at ${tc(end)}, ${len(n.duration)} long. Replace lands it there exactly: in the browser, select ${named(n)} and mark the range that starts on frame ${mark.action.first} and ends with frame ${mark.action.last} of its source, then select the clip in the timeline and press Shift-R${near(mark.length, n.duration) ? '' : `, and trim its end until it is ${len(n.duration)} long`}.`);
      return;
    }
    keepMarks(id, dIn, dIn.add(n.duration));
    const give = () => { if (list.length) edit(`Trim ${named(n)} at ${tc(W.start(id))}`, ['trim', 'timecode'], list.splice(0), c); };
    if (!near(dIn, 0)) {
      const s0 = W.start(id); const tg = target(id); const what = here(id);
      // the trim moves the start by the whole frames of the project the step names, which from a
      // medium at another rate may land it between two frames of its source, less than half a frame
      // from the new version's in-point: the clip opens where it lands (opensAt), and what rides on
      // it moves by those frames
      const whole = dIn.n > 0n ? onFrame(T0.add(s0).add(dIn), R).sub(onFrame(T0.add(s0), R)) : onFrame(dIn.mul(-1), R).mul(-1);
      const from = x.src.add(whole);
      const lands = startsWith(from, n);
      let one;
      if (dIn.n > 0n) {
        // what is connected to its content moves back with it: one the trim would take before the
        // timeline's start moves later first, so the trim leaves it where it is
        if (!connected) for (const k of [...W.get(id).kids]) if (W.start(k).sub(whole).cmp(W.base) < 0) nudgeConnected(k, whole, 'so the trim, which takes it back with the clip\'s content, leaves it where it is');
        const at = s0.add(whole);
        one = { do: `${goto(at)} (the frame that now opens the clip), select ${what}, and choose Trim > Trim Start (Option-[).`, why: `to start the clip ${fr(dIn)} later in its source, at ${srcTc(n.sourceIn, n)}`,
          check: `the clip ${connected ? `starts at ${tc(at)}` : `starts at ${tc(s0)}`} ${lands} of its source`, panel: 'timeline', control: 'Trim > Trim Start', at, action: { op: 'trimStart', target: tg, at: tc(at) } };
      } else {
        one = { do: `Click the start edge of ${what} so it highlights, type -${typed(dIn.mul(-1))} (${fr(dIn.mul(-1))}), and press Return.`, why: `to start the clip ${fr(dIn.mul(-1))} earlier in its source, at ${srcTc(n.sourceIn, n)}`,
          check: `the clip starts${connected ? ` at ${tc(s0.add(whole))}` : ''} ${lands} of its source`, panel: 'timeline', control: 'Clip edge, then + or - and a duration', at: s0, action: { op: 'trimEdge', target: tg, edge: 'start', frames: -nFrames(dIn.mul(-1)) } };
      }
      staged(give, () => { along(id, (t) => t.trimStart(id, dIn, whole)); if (!from.eq(W.get(id).src)) landedAt.set(id, { from, src: W.get(id).src }); });
      list.push(one);
    }
    const dOut = n.sourceIn.add(n.duration).sub(W.get(id).src.add(W.get(id).dur));
    if (!near(dOut, 0)) {
      const tg = target(id); const e = W.end(id); const what = here(id);
      // from the length the owner has, which a start trim between frames of the source leaves
      const at = W.start(id).add(n.duration); const more = n.duration.sub(W.duration(id));
      const two = more.n < 0n
        ? { do: `${goto(at)}, select ${what}, and choose Trim > Trim End (Option-]).`, why: `to end the clip ${fr(more.mul(-1))} sooner`, check: `the clip ends at ${tc(at)}, ${len(n.duration)} long`, panel: 'timeline', control: 'Trim > Trim End', at, action: { op: 'trimEnd', target: tg, at: tc(at) } }
        : { do: `Click the end edge of ${what} (at ${tc(e)}) so it highlights, type +${typed(more)} (${fr(more)}), and press Return.`, why: `to let the clip run ${fr(more)} longer`, check: `the clip ends at ${tc(at)}, ${len(n.duration)} long`, panel: 'timeline', control: 'Clip edge, then + or - and a duration', at: e, action: { op: 'trimEdge', target: tg, edge: 'end', frames: nFrames(more) } };
      staged(give, () => along(id, (t) => t.setDuration(id, n.duration)));
      if (nFrames(more) !== 0) list.push(two);
    }
    give();
    used.add(c);
  }
  function slipStep(c, id, ...also) {
    const n = after.get(id);
    if (!has(n.sourceIn)) { cannot(c, `a slip at ${tc(W.start(id))} whose source is not known`); return; }
    if (scaled(n)) { cannot(c, `a slip of the clip at ${tc(W.start(id))}: ${SCALED}`); return; }
    const w = W.start(id); const what = here(id); const tg = target(id);
    W.slip(id, n.sourceIn, n.item?._retime ?? null);
    edit(`Slip ${named(n)} at ${tc(w)}`, ['slip'], [{
      do: `Press T for the Trim tool and drag inside ${what} until the first frame is ${srcTc(n.sourceIn, n)} of its source (Comma and Period move it a frame at a time).`,
      why: 'to show another part of the source without moving or resizing the clip', check: `the clip still starts at ${tc(w)} and is ${len(W.get(id).dur)} long, opening on ${srcTc(n.sourceIn, n)} of its source`,
      panel: 'timeline', control: 'Trim tool', at: w, action: { op: 'slip', target: tg, source: srcTc(n.sourceIn, n) },
    }], c, ...also);
  }

  // ---- 4. connected items: what goes, what comes, and what moves, now each storyline is in place ----
  // Final Cut Pro moves a connected item that lands over another in its lane to another lane, and
  // its guide does not say which. So a step puts a connected item only where its lane is free over
  // it: what holds that place moves first, and of two that take each other's place, one waits in a
  // lane neither version uses. Two that share time in that lane in either version may be over each
  // other; the step that puts them so says to look where Final Cut Pro puts them.
  const usedLanes = [...before.values(), ...after.values()].filter((p) => p.rel === 'connected').map((p) => p.lane);
  const TOP = Math.max(1, ...usedLanes); const BOTTOM = Math.min(-1, ...usedLanes);
  const placed = new Set(); // connected items done with, in the new version's place
  let listed = false; // whether the connected pass has listed the items it puts in their place
  // What holds a stretch of a lane against an item (the first of except): not one that shares
  // time with it in that lane in either version, which it may be over.
  const holders = (lane, from, to, ...except) => W.holding(lane, from, to, except).filter((k) => !W.shared(except[0] ?? null, k, lane));
  const later = (...xs) => xs.reduce((a, b) => (b.cmp(a) > 0 ? b : a));
  // a connected item still to be put in its place
  const toPlace = (k) => !placed.has(k) && after.get(k)?.rel === 'connected' && W.get(k).line === null && W.has(after.get(k).parent);
  // one the new version does without that can go now: not a storyline holding a clip it keeps
  const spare = (k) => !after.has(k) && !W.line(k).some((y) => after.has(y));
  // one that can move out of the way: still to be put in its place, or going later
  const movable = (k) => toPlace(k) || !after.has(k);
  // an item whose own time changes against its start in a step still to come (a start trim, a
  // speed, a cut): what is connected to it is not yet where it stays on it
  const shaping = (p) => (byId.get(p) ?? []).some((c) => !used.has(c) && (/\.trimmed$/.test(c.step) || (c.step === 'parameter.changed' && /retim/i.test(c.effect ?? '')))) || (cutOf.has(p) && !cutOf.get(p).done);
  // A lane neither version uses, out from the primary storyline on one side, free over a stretch;
  // and, with a timeline an edit is tried on (t), free there over where the edit takes the item.
  const freeLane = (side, from, to, id, t = null) => {
    const free = (lane) => !holders(lane, from, to, id).length && (!t || !t.holding(lane, t.start(id), t.end(id), [id]).length);
    let lane = side > 0 ? TOP + 1 : BOTTOM - 1;
    while (!free(lane)) lane += side > 0 ? 1 : -1;
    return lane;
  };
  const inside = (t, w) => t.cmp(W.base) >= 0 && t.add(w).cmp(W.base.add(W.length)) <= 0;
  // Frees a stretch of a lane: what the new version does without goes, what is still to be put in
  // its place goes there first if it can, or out of the way. False when what holds it stays there.
  function makeRoom(lane, from, to, id) {
    const held = holders(lane, from, to, id);
    if (!held.every(movable)) return false;
    for (const k of held) {
      if (spare(k)) deleteConnected(k);
      else if (!(toPlace(k) && !shaping(after.get(k).parent) && settle(k) === true)) aside(k);
    }
    return !holders(lane, from, to, id).length;
  }
  // A step that moves what comes after it in a storyline moves what is connected there too. It is
  // tried on a copy first: where it would put two connected items over each other in one lane that
  // share time in neither version, the one the new version does without goes, or one of them goes to its place first or out of the
  // way; never the storyline the step works in (on: the items it works on, or the storyline), as
  // the step names it where it is. make(t) makes the edit on a timeline t.
  function ripple(make, ...on) {
    if (!W.conn.size) return make(W);
    const keep = new Set(on.map((y) => (W.conn.has(y) ? y : W.get(y)?.line)));
    let noted = [];
    for (let n = 0; n <= W.conn.size; n++) {
      const t = W.trial();
      make(t);
      const pair = t.clash();
      noted = t.noted;
      if (!pair) break;
      flush();
      const free = pair.filter((y) => !keep.has(y));
      const k = free.find(spare) ?? free.find(toPlace) ?? free.find((y) => !after.has(y)) ?? free.at(-1);
      if (spare(k)) { deleteConnected(k); continue; }
      if (toPlace(k) && !shaping(after.get(k).parent) && settle(k) === true) continue;
      // one already in its place goes back to it once the step is given
      if (placed.delete(k) && listed) back.push(k);
      aside(k, t);
    }
    const out = make(W);
    W.noted.push(...noted);
    return out;
  }
  // an edit of an item: one of a storyline is tried first, as it moves what comes after it
  const along = (id, make) => (W.get(id).line === null ? make(W) : ripple(make, id));
  // A connected item out of the way of another: to a free lane, at the same time (and free where an
  // edit tried on trial takes it).
  function aside(k, trial = null) {
    const x = W.get(k); const t = W.start(k); const from = x.lane;
    const lane = freeLane(from, t, W.end(k), k, trial);
    const it = connectedHere(k, { lane: true }); const tg = target(k); const onto = here(W.under(t));
    W.move(k, t, lane);
    edit(`Move ${connectedName(x)} at ${tc(t)} to lane ${lane}`, ['arrange'], [{
      do: `Drag ${it} to ${tc(t)} in lane ${lane}, so it connects to ${onto}.`,
      why: `to free its place in lane ${from} first: a connected clip dropped over another in its lane goes to another lane, and Final Cut Pro's guide does not say which`,
      check: `${named(x)} starts at ${tc(t)} in lane ${lane}, connected to ${onto}`, panel: 'timeline', control: 'Drag in the timeline', at: t, action: { op: 'moveConnected', target: tg, at: tc(t), lane },
    }]);
  }
  // A connected item to a time and lane: a duration typed over the same clip in the same lane, a
  // drag otherwise. why: what the step is for, when it is not the item's place in the new version.
  function shift(id, T, lane, why = null, moves = []) {
    const x = W.get(id); const was = W.start(id); const host = W.under(T);
    for (const c of moves) used.add(c);
    // a storyline's clips are in its lane: its move to the new version's lane is theirs
    if (x.kind === 'storyline' && lane === after.get(id)?.lane) for (const k of W.line(id)) for (const c of byId.get(k) ?? []) if (c.step === 'item.moved' && c.why === NEW_LANE) used.add(c);
    if (x.parent === host && x.lane === lane && near(was, T)) return;
    const tg = target(id); const what = connectedName(x); const onto = here(host);
    const it = connectedHere(id, { lane: x.lane !== lane });
    if (x.parent === host && x.lane === lane) {
      const d = T.sub(was); const by = d.n < 0n ? d.mul(-1) : d;
      W.move(id, T, lane);
      edit(`Move ${what} at ${tc(was)} to ${tc(T)}`, ['arrange'], [{
        do: `Select ${it}, type ${d.n < 0n ? '-' : '+'}${typed(by)} (${fr(by)}), and press Return.`, why: why ?? 'to play it at another moment over the same clip', check: `it starts at ${tc(T)}`,
        panel: 'timeline', control: 'Plus or Minus and a duration', at: T, action: { op: 'nudge', target: tg, frames: (d.n < 0n ? -1 : 1) * nFrames(by) },
      }], ...moves);
      return;
    }
    W.move(id, T, lane);
    edit(`Move ${what} at ${tc(was)} to ${tc(T)}`, ['arrange'], [{
      do: `Drag ${it} to ${tc(T)} in lane ${lane}, so it connects to ${onto}.`, why: why ?? 'the new version plays it here', check: `${named(x)} starts at ${tc(T)} in lane ${lane}, connected to ${onto}`,
      panel: 'timeline', control: 'Drag in the timeline', at: T, action: { op: 'moveConnected', target: tg, at: tc(T), lane },
    }], ...moves);
  }
  function deleteConnected(id) {
    const x = W.get(id); const w = W.start(id); const tg = target(id); const what = here(id);
    const c = (byId.get(id) ?? []).find((y) => y.step === `${y.kind}.removed` && !used.has(y));
    takes(W.delete(id));
    const story = x.kind === 'storyline';
    edit(`Delete ${named(x)} at ${tc(w)}`, ['remove'], [{
      do: story ? `Select the storyline at ${tc(w)} by its gray border and press Delete.` : `Select ${what} and press Delete.`, why: 'the new version does without it',
      check: story ? `nothing is connected at ${tc(w)}` : `${named(x)} at ${tc(w)} is gone`, panel: 'timeline', control: 'Delete', at: w, action: { op: 'delete', target: tg },
    }], ...(c ? [c] : []));
  }
  // Where a connected item of the new version goes in the working copy: as far into the item it
  // is connected to as the new version has it.
  const connectAt = (n) => W.start(n.parent).add(n.start.sub(after.get(n.parent).start));
  // The stretch a connected item that is not there yet waits on, as its waits: what holds it.
  const waiting = (held) => held.filter((k) => !spare(k));
  // A new connected item. Connect puts it in lane 1, so it is connected where lane 1 is free, from
  // its time or the nearest stretch of lane 1 that is, then dragged to its place. It waits while
  // what holds its place, or lane 1 at its time, is still to move.
  function addConnected(c, id) {
    const n = after.get(id);
    const T = connectAt(n);
    const media = MEDIA.has(n.kind); const title = n.kind === 'title' || n.kind === 'generator';
    if (media && n.sourceIn === null) { cannot(c, `a new ${n.kind} at ${tc(T)} whose source range is not known`); return true; }
    if (media && scaled(n)) { cannot(c, `a new ${n.kind} at ${tc(T)}: ${SCALED}`); return true; }
    if (!media && !title) { cannot(c, `a new connected ${n.kind} at ${tc(T)}`); return true; }
    const held = holders(n.lane, T, T.add(n.duration), id);
    if (waiting(held).length) return waiting(held);
    const mark = media ? markStep({ ...n, start: T }, 'to pick the part of the source the new version uses') : null;
    const span = media ? n.sourceOut.sub(n.sourceIn) : n.duration;
    // The stretch of lane 1 it needs from where it comes in: a clip as long as it comes in, is
    // fitted and is at its speed. A title or generator comes in at a length the guide does not
    // give, so lane 1 must be empty from there to the end (null); Change Duration then gives its length.
    const w = media ? later(mark.length, span, n.duration) : null;
    const to = (u) => (media ? u.add(w) : null);
    const lane1 = holders(1, T, to(T), id);
    const wait = media ? lane1.filter((k) => !spare(k) && movable(k)) : [];
    if (wait.length) return wait;
    for (const k of new Set([...held, ...lane1])) if (spare(k)) deleteConnected(k);
    let t = T; let out = [];
    if (holders(1, T, to(T), id).length) {
      const end = W.base.add(W.length);
      const fits = (u) => (media ? inside(u, w) : u.cmp(W.base) >= 0 && u.cmp(end) < 0) && !holders(1, u, to(u), id).length;
      // the nearest time that fits: for a clip, a stretch of lane 1 as long as it; for a title or
      // generator, after all that is in lane 1 (or the timeline's start)
      const last = media ? null : W.lastEnd(1);
      t = (media ? W.freeNear(1, T, w, W.base, end, fits) : [W.base, ...(last ? [last] : [])].filter(fits).sort((a, b) => Math.abs(a.sub(T).toNumber()) - Math.abs(b.sub(T).toNumber()))[0]) ?? T;
      // no stretch of lane 1 is free: what holds it at the new item's time waits in a free lane
      if (t === T) { out = holders(1, T, to(T), id); for (const k of out) aside(k); }
    }
    const host = here(W.under(t));
    const node = { id, kind: n.kind, assets: n.assets, src: n.sourceIn, item: n.item, sourceRate: n.sourceRate, sourceDrop: n.sourceDrop };
    if (media) {
      W.connect({ ...node, dur: mark.length }, t, 1);
      edit(`Add ${named(n)} at ${tc(T)}`, ['range', 'connect', 'timecode'], [mark, {
        do: `${goto(t)}, then choose Edit > Connect to Primary Storyline (Q).`, why: t === T ? 'to place the clip over the storyline at this time' : 'to connect the clip where lane 1 is free; it is dragged to its place next',
        check: `the clip is connected to ${host} at ${tc(t)} in lane 1, ${len(mark.length)} long`, panel: 'timeline', control: 'Edit > Connect to Primary Storyline', at: t, action: { op: 'connect', at: tc(t), lane: 1 },
      }, ...fit(id, span, t)], c);
      for (const s of others(c)) if (s.step === 'parameter.changed' && /retim/i.test(s.effect ?? '')) speedStep(s, id);
    } else {
      const tpl = n.item?.template ?? c.template ?? null;
      const what = n.kind === 'title' ? 'title template' : 'generator';
      const own = !tpl || n.item?._ownTemplate;
      const basic = own ? null : { 'Basic Title': ['Edit > Connect Title > Basic Title', 'Control-T'], 'Basic Lower Third': ['Edit > Connect Title > Basic Lower Third', 'Control-Shift-T'] }[tpl];
      const add = n.kind === 'title' && basic
        ? { do: `${goto(t)}, then choose ${basic[0]} (${basic[1]}) and type the title's text (cut0 does not read title text).`, control: basic[0], panel: 'timeline' }
        : { do: `Open the Titles and Generators sidebar (Option-Command-1), find ${own ? `the ${what} of your own the new version uses (cut0 does not show its name)` : `"${tpl}"`}, and drag it above ${host} so it starts at ${tc(t)}${n.kind === 'title' ? '; then type the title\'s text (cut0 does not read title text)' : ''}.`,
          control: 'Titles and Generators sidebar', value: own ? undefined : tpl, panel: 'Titles and Generators sidebar' };
      W.connect({ ...node, src: null, dur: n.duration }, t, 1);
      edit(`Add ${n.kind === 'title' ? 'a title' : 'a generator'} at ${tc(T)}`, ['title', 'trim'], [
        { ...add, why: n.kind === 'title' ? 'to put words on screen here' : 'to add the generator here', check: `${own ? `the ${n.kind}` : `"${tpl}"`} is at ${tc(t)} in lane 1, connected to ${host}`, at: t, technique: n.kind === 'title' ? 'title-card' : undefined, action: { op: 'connectTitle', at: tc(t), lane: 1, kind: n.kind } },
        { do: `Select it, choose Modify > Change Duration (Control-D), type ${typed(n.duration)}, and press Return.`, why: 'to give it the new version\'s length', check: `it is ${len(n.duration)} long`, panel: 'timeline', control: 'Modify > Change Duration', value: len(n.duration), at: t, action: { op: 'changeDuration', target: null, frames: nFrames(n.duration) } },
      ], c);
    }
    placed.add(id); W.log.push(id);
    shift(id, T, n.lane, t === T ? `to put it in lane ${n.lane}: Connect puts a clip in lane 1` : null);
    for (const k of out) shift(k, W.start(k), 1, 'back to its place in lane 1, which the new item has left');
    return true;
  }
  // How far the changes still to make on a connected item take it, from its start before them:
  // the earliest its start goes, the latest its end goes, and where its start ends up. A start
  // trim moves a connected clip's start by whole project frames (as lengthStep does), so mixed-rate
  // clips are placed before their trim by those whole frames rather than the unrounded source delta.
  function reach(id) {
    const n = after.get(id); const x = W.get(id); const d0 = W.duration(id);
    const list = (byId.get(id) ?? []).filter((c) => !used.has(c));
    const media = MEDIA.has(n.kind) && n.sourceIn !== null;
    if (list.some((c) => REPLACES.has(c.step))) return { lo: ZERO, hi: later(d0, n.duration, media ? markStep(n, '').length : n.duration), at: ZERO };
    if (!list.some((c) => /\.(trimmed|resized)$/.test(c.step))) return { lo: ZERO, hi: d0, at: ZERO };
    const dIn = media && has(x.src) ? n.sourceIn.sub(x.src) : ZERO;
    const off = dIn.sub(onGrid(nFrames(dIn), R));
    const trimmable = !near(dIn, 0) && !(before.get(id)?.item.retimed || n.item.retimed) && !scaled(n)
      && (off.n < 0n ? off.mul(-1) : off).cmp(new Q(1n).div(n.sourceRate ?? R).div(2n)) < 0;
    const by = !trimmable ? ZERO : dIn.n > 0n ? onFrame(dIn, R) : onFrame(dIn.mul(-1), R).mul(-1);
    return { lo: by.n < 0n ? by : ZERO, hi: later(d0, by.add(n.duration)), at: by };
  }
  // A connected item moved later by a duration typed; where that is held, to a free lane at that time.
  function nudgeConnected(id, by, why) {
    const x = W.get(id); const T = W.start(id).add(by); const end = T.add(W.duration(id));
    shift(id, T, makeRoom(x.lane, T, end, id) ? x.lane : freeLane(x.lane, T, end, id), why);
  }
  // A connected item both versions have, to its place. Its changes are made where its lane is free
  // over all they take it through: where it is, where they leave it at its place, or a lane neither
  // version uses. It waits (what holds its place is returned) while what holds its place is still to move.
  function settle(id) {
    const n = after.get(id); const T = connectAt(n);
    const held = holders(n.lane, T, T.add(want.duration(id)), id);
    if (waiting(held).length) return waiting(held);
    for (const k of held) deleteConnected(k);
    const r = reach(id);
    const fits = (e, lane) => e.add(r.lo).cmp(W.base) >= 0 && e.cmp(W.base.add(W.length)) < 0 && !holders(lane, e.add(r.lo), e.add(r.hi), id).length;
    const s = W.start(id); const lane = W.get(id).lane;
    if (!fits(s, lane)) {
      const e = T.sub(r.at);
      if (fits(e, n.lane)) shift(id, e, n.lane, r.at.n < 0n ? `its start, trimmed ${fr(r.at.mul(-1))} earlier next, is then where the new version plays it` : 'to make its changes at its place, where its lane is free');
      else { const u = later(s, W.base.sub(r.lo)); shift(id, u, freeLane(lane, u.add(r.lo), u.add(r.hi), id), 'to make its changes in a lane no other clip is in; it goes to its place next'); }
    }
    return finish(id);
  }
  // A connected item's changes where it is: what replaces it, its trims and its slip; then its
  // place, or what holds it (it waits there).
  function finish(id) {
    const n = after.get(id);
    const list = () => (byId.get(id) ?? []).filter((y) => !used.has(y));
    const moves = list().filter((c) => c.step === 'item.moved');
    for (const c of list().filter((y) => REPLACES.has(y.step))) if (!used.has(c)) replacedStep(c, id);
    for (const c of list().filter((y) => /\.(trimmed|resized)$/.test(y.step))) lengthStep(c, id);
    for (const c of list().filter((y) => y.step === 'clip.slipped')) slipStep(c, id);
    const T = connectAt(n); const e = T.add(W.duration(id));
    if (!makeRoom(n.lane, T, e, id)) return holders(n.lane, T, e, id);
    placed.add(id); W.log.push(id);
    shift(id, T, n.lane, null, moves);
    return true;
  }
  // A connected item that cannot go to its place: what holds it there stays, so it is named.
  function blocked(id, held, c = null) {
    const n = after.get(id);
    cannot(c ?? (byId.get(id) ?? []).find((y) => !used.has(y)) ?? { id, step: 'item.moved', kind: n.kind }, `${named(n)} goes in lane ${n.lane} at ${tc(connectAt(n))}, where ${held.map((k) => here(k)).join(' and ')} stays. Check: ${asNew(id)}.`);
    for (const y of byId.get(id) ?? []) if (STRUCTURE.test(y.step) || y.step === `${y.kind}.added`) used.add(y);
  }
  // A clip of a storyline the new version connects: dragged out (the storyline closes up) and put
  // down where its changes leave it at its place, or, where that is held, in a free lane. It goes
  // once nothing is connected to it.
  function dragOut(m) {
    const id = m.id; const n = after.get(id);
    if (W.get(id).kids.length) { cannot(m, `${named(n)} at ${tc(W.start(id))} goes out of its storyline with clips still connected to it`); return true; }
    const w = W.start(id); const what = here(id); const tg = target(id); const x = W.get(id); const opens = has(x.src) ? srcTc(opensAt(id), x) : null;
    const r = reach(id);
    const { node, gone } = ripple((t) => t.takeOut(id), id);
    takes(gone);
    outOf.delete(id);
    const at = connectAt(n);
    const fits = (e, lane) => e.add(r.lo).cmp(W.base) >= 0 && e.cmp(W.base.add(W.length)) < 0 && !holders(lane, e.add(r.lo), e.add(r.hi), id).length;
    let e = [at.sub(r.at), at].find((u) => fits(u, n.lane)); let lane = n.lane;
    if (!e) { e = later(at, W.base.sub(r.lo)); lane = freeLane(n.lane, e.add(r.lo), e.add(r.hi)); }
    const host = here(W.under(e));
    W.connect({ ...node, kids: [] }, e, lane);
    const why = lane !== n.lane ? 'to make its changes in a lane no other clip is in; it goes to its place next' : near(e, at) ? 'the new version plays it here' : `its start, trimmed ${fr(r.at.n < 0n ? r.at.mul(-1) : r.at)} ${r.at.n < 0n ? 'earlier' : 'later'} next, is then where the new version plays it`;
    edit(`Move ${named(x)} out of the storyline to ${tc(e)}`, ['arrange'], [
      { do: `Drag ${what}${opens ? ` (the one that opens on ${opens} of its source)` : ''} ${lane > 0 ? 'up' : 'down'} out of its storyline, into lane ${lane}.`, why: 'the new version plays it over the storyline, not in it', check: `${named(x)} is out of its storyline, in lane ${lane}, and the clips that came after it in the storyline close up behind it`, panel: 'timeline', control: 'Drag in the timeline', at: w, action: { op: 'dragOut', target: tg, lane } },
      { do: `Drag it to ${tc(e)} in lane ${lane}, so it connects to ${host}.`, why, check: `${named(n)} starts at ${tc(e)} in lane ${lane}, connected to ${host}`, panel: 'timeline', control: 'Drag in the timeline', at: e, action: { op: 'dragTo', at: tc(e), lane } },
    ], m);
    return finish(id);
  }
  // Connected items the new version does without go first: they hold no place in a storyline, so
  // nothing moves, and no trim of their parent can take them before the timeline's start. One on
  // an item the new version does without goes in the connected pass, once a step has put it on one
  // the new version keeps (Replace with Gap leaves a clip's connected items on the gap); a
  // storyline goes once the clips it holds that the new version keeps are out of it.
  function connectedDeletes() {
    for (const id of [...W.items.keys()]) {
      const x = W.get(id);
      if (x && x.line === null && !after.has(id) && after.has(x.parent) && spare(id)) deleteConnected(id);
    }
  }
  // A connected storyline the new version does without, all of whose clips it keeps as connected
  // clips: broken apart, its clips are connected clips where they play (Add storylines). True when it is.
  function breakOne(id) {
    const x = W.get(id);
    if (!x || x.kind !== 'storyline' || after.has(id)) return false;
    const L = W.line(id);
    if (!L.length || !L.every((k) => after.get(k)?.rel === 'connected')) return false;
    const w = W.start(id); const tg = target(id);
    const c = (byId.get(id) ?? []).find((y) => y.step === `${y.kind}.removed` && !used.has(y));
    takes(W.breakApart(id));
    for (const k of L) outOf.delete(k);
    // the guide does not say where the clips go: the check says where each must now be
    const where = L.map((k) => `${named(W.get(k))} starts at ${tc(W.start(k))} in lane ${W.get(k).lane}, connected to ${here(W.get(k).parent)}`).join('; ');
    edit(`Break apart the storyline at ${tc(w)}`, ['storyline'], [{
      do: `Select the storyline at ${tc(w)} by its gray border and choose Clip > Break Apart Clip Items (Shift-Command-G).`, why: 'the new version keeps its clips as connected clips, not in a storyline',
      check: `no storyline is at ${tc(w)}, and its clips are connected clips where they played: ${where}`, panel: 'timeline', control: 'Clip > Break Apart Clip Items', at: w, action: { op: 'breakApart', target: tg },
    }], ...(c ? [c] : []));
    return true;
  }
  // One connected item to its place: true when done with, or what it waits on.
  function run(id) {
    if (placed.has(id)) return true;
    if (outOf.has(id)) return dragOut(outOf.get(id));
    if (W.has(id)) return settle(id);
    const c = addedOf(id).find((y) => !used.has(y));
    if (c) return addConnected(c, id);
    // one both versions have that is gone: a step deleted the item it was on while its place was held
    const n = after.get(id);
    cannot((byId.get(id) ?? []).find((y) => !used.has(y)) ?? { id, step: 'item.moved', kind: n.kind }, `${named(n)} goes in lane ${n.lane} at ${tc(connectAt(n))}, but the steps delete it with the item it was connected to before its place there is free. Check: ${asNew(id)}.`);
    return true;
  }
  // Connected items to their places, as many as can go: one whose place is held waits for what
  // holds it to move; where each waits on another, one that holds a place goes to a free lane
  // first. One that waits is tried again once what it waits on moves, changes or is put in its
  // place (W.log), as until then it waits on the same. What still waits is returned, with what it
  // waits on.
  function place(tasks) {
    const waits = new Map(); const on = new Map(); // what each waits on, and who waits on each
    // the tasks that wait, in their order
    const order = new Map(tasks.map((id, i) => [id, i]));
    const queue = [];
    const slot = (id) => { let lo = 0; let hi = queue.length; while (lo < hi) { const mid = (lo + hi) >> 1; if (order.get(queue[mid]) < order.get(id)) lo = mid + 1; else hi = mid; } return lo; };
    const wait = (id, r) => { waits.set(id, r); queue.splice(slot(id), 0, id); for (const k of r) { if (!on.has(k)) on.set(k, new Set()); on.get(k).add(id); } };
    const unwait = (id) => { if (!waits.has(id)) return; for (const k of waits.get(id)) on.get(k).delete(id); waits.delete(id); queue.splice(slot(id), 1); };
    const woken = () => {
      W.spend(W.log.length);
      const all = W.log.includes(PRIMARY); const w = new Set(W.log.flatMap((k) => [...(on.get(k) ?? [])]));
      W.log.length = 0;
      if (all) { W.spend(queue.length); return [...queue]; }
      W.spend(w.size);
      return [...w].sort((x, y) => order.get(x) - order.get(y));
    };
    W.log.length = 0;
    for (let wake = tasks; ;) {
      let done = false;
      for (const id of wake) {
        unwait(id);
        const r = run(id);
        if (r === true) done = true; else wait(id, r);
      }
      if (done) { wake = woken(); if (wake.length) continue; }
      // where each waits on another, one that holds a place goes to a free lane
      let k;
      for (const id of queue) { W.spend(1); k = waits.get(id).find((y) => W.has(y) && movable(y)); if (k !== undefined) break; }
      if (k === undefined) return new Map(queue.map((id) => [id, waits.get(id)]));
      aside(k);
      wake = woken();
    }
  }

  // Each connected item to its place, in the new version's order, then the clips dragged out of a
  // storyline. One whose place a storyline still holds may go once the items the new version does
  // without are deleted (late).
  let late = new Map(); let ended = false;
  function connectedPass() {
    for (const id of [...W.conn]) breakOne(id);
    connectedDeletes();
    const tasks = [];
    listed = true;
    for (const n of after.values()) {
      if (n.rel !== 'connected' || outOf.has(n.id)) continue;
      if (!W.has(n.parent)) { for (const c of (byId.get(n.id) ?? []).filter((y) => !used.has(y))) cannot(c, `${named(n)} at ${c.tc ?? tc(n.start)} is connected to an item the steps do not make`); continue; }
      if (!W.has(n.id) ? addedOf(n.id).some((c) => !used.has(c)) : W.get(n.id).line === null) tasks.push(n.id);
    }
    for (const n of after.values()) if (outOf.has(n.id) && W.has(n.parent) && W.has(n.id)) tasks.push(n.id);
    late = place(tasks);
    connectedDeletes();
  }

  // ---- 5. what the new version does without, from the start of each storyline ----
  // Each storyline's items to delete wait in its order; the one that starts first goes first (of
  // two at one time, the one the old version has first).
  function deletePass() {
    const order = new Map([...before.keys()].map((k, i) => [k, i]));
    const queues = [...W.lines].map(([key, L]) => ({ key, q: L.filter((k) => !after.has(k)), i: 0 })).filter((x) => x.q.length);
    for (;;) {
      let id = null; let at = null;
      for (const x of queues) {
        while (x.i < x.q.length && W.get(x.q[x.i])?.line !== x.key) x.i++;
        if (x.i === x.q.length) continue;
        const k = x.q[x.i]; const t = W.start(k); const c = at === null ? -1 : t.cmp(at);
        if (c < 0 || (c === 0 && order.get(k) < order.get(id))) { id = k; at = t; }
      }
      if (id === null) return;
      const x = W.get(id); const w = W.start(id); const what = here(id); const tg = target(id);
      const c = (byId.get(id) ?? []).find((y) => y.step === `${y.kind}.removed` && !used.has(y));
      const kids = x.kids.length;
      const primary = x.line === PRIMARY;
      takes(ripple((t) => t.delete(id), id));
      const check = `${primary ? `what came after it now starts at ${tc(w)}, ${fr(x.dur)} earlier` : `${named(x)} at ${tc(w)} is gone`}${kids ? ', and the clips connected to it are gone' : ''}`;
      edit(`Delete ${named(x)} at ${tc(w)}`, ['remove'], [primary
        ? { do: `Select ${what} and choose Edit > Delete (Delete).`, why: 'the new version does without it', check, panel: 'timeline', control: 'Edit > Delete', at: w, action: { op: 'delete', target: tg } }
        : { do: `Select ${what} and press Delete.`, why: 'the new version does without it', check, panel: 'timeline', control: 'Delete', at: w, action: { op: 'delete', target: tg } }], ...(c ? [c] : []));
    }
  }

  // ---- 6. transitions, on the edit points as they now are ----
  const effectName = (item) => item?.effects?.[0]?.name ?? null;
  function transitionPass() {
    for (const [id, t] of want.trans) {
      let g = W.trans.get(id);
      if (g && (g.line !== t.line || g.l !== t.l || g.r !== t.r)) { removeTransition({ id, step: 'transition.removed', kind: 'transition' }); g = null; }
      // one on the same edit point, of the same transition, is that one
      const h = g ? null : W.transitionAt(t.line, t.l, t.r);
      if (h && !want.trans.has(h.id) && effectName(h.item) === effectName(t.item)) {
        for (const y of byId.get(h.id) ?? []) if (/\.removed$/.test(y.step)) used.add(y);
        for (const y of addedOf(id)) used.add(y);
        W.trans.delete(h.id); h.id = id; W.trans.set(id, h); g = h;
      } else if (h) removeTransition((byId.get(h.id) ?? []).find((y) => !used.has(y) && y.step === 'transition.removed') ?? { id: h.id, step: 'transition.removed', kind: 'transition' });
      if (g) {
        const at = W.pointOf(id);
        for (const c of (byId.get(id) ?? []).filter((y) => !used.has(y) && y.step === 'effect.added')) transitionChanged(c, at);
        for (const c of (byId.get(id) ?? []).filter((y) => !used.has(y) && y.step === 'transition.replaced')) used.add(c);
        const length = (byId.get(id) ?? []).filter((y) => !used.has(y) && y.step === 'transition.changed');
        if (near(g.dur, t.dur)) { for (const c of length) used.add(c); continue; }
        W.setTransition(id, t.dur);
        edit(`Make the transition at ${tc(at)} ${len(t.dur)} long`, ['transitionTime'], [{
          do: `Select the transition at ${tc(at)}, choose Modify > Change Duration (Control-D), type ${typed(t.dur)}, and press Return.`, why: 'to give it the new version\'s length',
          check: `the transition is ${len(t.dur)} long`, panel: 'timeline', control: 'Modify > Change Duration', value: len(t.dur), at, action: { op: 'transitionDuration', at: tc(at), frames: nFrames(t.dur) },
        }], ...length);
        continue;
      }
      const L = W.line(t.line);
      const i = t.l === null ? -1 : L.indexOf(t.l); const j = t.r === null ? L.length : L.indexOf(t.r);
      const c = addedOf(id)[0] ?? { id, step: 'transition.added', kind: 'transition' };
      if ((t.l !== null && i < 0) || (t.r !== null && j < 0) || j !== i + 1) { cannot(c, `a transition between items the steps do not put side by side, at ${tc(want.pointOf(id))}`); continue; }
      const at = t.r !== null ? W.start(t.r) : W.end(t.l);
      const n = { ...after.get(id), start: at };
      const name = n.item?.effects?.[0]?.name ?? c.effects?.[0] ?? null;
      const own = name && ownEffect(n, name);
      const add = /^cross dissolve$/i.test(name ?? '')
        ? { do: `Click the edit point at ${tc(at)}, then choose Edit > Add Cross Dissolve (Command-T).`, control: 'Edit > Add Cross Dissolve', panel: 'timeline' }
        : { do: `Open the Transitions browser (Control-Command-5), find ${name ? shown(n, name, 'transition') : 'the transition'}, and drag it to the edit point at ${tc(at)}.`, control: 'Transitions browser', value: name && !own ? name : undefined, panel: 'Transitions browser' };
      const settings = (n.item?.effects?.[0]?.params ?? []).filter((p) => 'value' in p).map((p) => ({
        do: `In the Transition inspector, set ${p.param} to ${p.value} (the value as cut0 read it; how Final Cut shows it is not documented).`, why: 'to match the new version\'s setting',
        check: `${p.param} reads ${p.value}`, panel: 'Transition inspector', control: `Transition inspector > ${plain(n, name, 'transition')} > ${p.param}`, value: p.value, at, action: { op: 'set', target: null },
      }));
      W.addTransition({ id, line: t.line, l: t.l, r: t.r, dur: t.dur, item: n.item });
      edit(`Add ${name ? `a ${plain(n, name, 'transition')}` : 'a transition'} at ${tc(at)}`, ['transition', 'transitionTime'], [
        { ...add, why: n.edge ? `to ${n.edge === 'start' ? 'open' : 'close'} the film with a transition` : 'to join the two shots gradually', check: `a transition covers the edit point at ${tc(at)}`, at, technique: transitionTechnique(name, n), action: { op: 'addTransition', at: tc(at), name } },
        { do: `Select the transition, choose Modify > Change Duration (Control-D), type ${typed(t.dur)}, and press Return.`, why: 'to give it the new version\'s length', check: `the transition is ${len(t.dur)} long`, panel: 'timeline', control: 'Modify > Change Duration', value: len(t.dur), at, action: { op: 'changeDuration', target: null, frames: nFrames(t.dur) } },
        ...settings,
      ], c, ...(byId.get(id) ?? []));
    }
    for (const g of [...W.trans.values()]) {
      if (want.trans.has(g.id)) continue;
      const c = (byId.get(g.id) ?? []).find((y) => y.step === 'transition.removed' && !used.has(y)) ?? { id: g.id, step: 'transition.removed', kind: 'transition' };
      removeTransition(c);
    }
  }

  // ---- 8. settings, one change at a time, where each item now is ----
  // A setting changed: the item's own settings are then unlike any other's (lookOf).
  function setting(c) {
    const was = used.has(c);
    settingOf(c);
    if (!was && W.has(c.id) && !['clip.disabled', 'clip.enabled', 'role.changed'].includes(c.step)) relook(c.id, { own: c.id });
  }
  function settingOf(c) {
    if (used.has(c)) return;
    const kind = c.kind;
    const n = now(c.id); const o = before.get(c.id);
    if ((n ?? o)?.kind === 'caption') { cannot(c, `${c.step} on a caption${c.tc ? ` at ${c.tc}` : ''}: cut0 does not turn caption changes into steps`); return; }
    if (MARKS[kind]) { if (!want.marks.has(c.id) && !W.marks.has(c.id)) used.add(c); else cannot(c, `a ${MARKS[kind]} change at ${c.tc} cut0 cannot follow`); return; }
    if (!n) { cannot(c, `${c.step} on a ${kind ?? 'item'}${c.tc ? ` at ${c.tc}` : ''}`); return; }
    if (!W.has(c.id)) { cannot(c, `${c.step} on ${named(n)}${c.tc ? ` at ${c.tc}` : ''}, which these steps do not keep. Check: add it so ${asNew(c.id)}.`); return; }
    if (c.step === 'unread.changed') { cannot(c, `${UNREAD[c.part] ?? c.part} of the ${n.kind} at ${tc(n.start)}, which cut0 does not read: match it to the new version`); return; }
    if (c.step === 'clip.disabled' || c.step === 'clip.enabled') {
      const on = c.step === 'clip.enabled';
      edit(`${on ? 'Enable' : 'Disable'} ${named(n)} at ${tc(n.start)}`, ['disable'], [{ do: `Select ${here(c.id)} and choose Clip > ${on ? 'Enable' : 'Disable'} (V).`, why: on ? 'to see and hear the clip again' : 'to keep the clip in place without seeing or hearing it',
        check: on ? 'the clip shows in colour and plays' : 'the clip is dimmed and does not play', panel: 'timeline', control: `Clip > ${on ? 'Enable' : 'Disable'}`, at: n.start, action: { op: 'set', target: target(c.id), enabled: on } }], c);
      relook(c.id, { off: !on });
      return;
    }
    if (c.step === 'role.changed') { roleStep(c, n); return; }
    if (c.step === 'clip.playsChanged') {
      const plays = { all: 'its video and audio', video: 'its video only', audio: 'its audio only' };
      cannot(c, `the clip at ${tc(n.start)} plays ${plays[c.to]} in the new version, and ${plays[c.from]} before: cut0 does not give the steps for that; make it play as the new version has it`);
      return;
    }
    if (c.step === 'volume.changed') { volumeStep(c, n); return; }
    if (c.step === 'audio.fadeChanged') { fadeStep(c, n); return; }
    if (c.step === 'audio.splitChanged') { splitStep(c, n); return; }
    if (c.step === 'title.textChanged') {
      edit(`Change the text of the title at ${tc(n.start)}`, ['title'], [{ do: `Select ${here(c.id)} and change its text in the viewer or in the Text inspector (cut0 does not read title text).`, why: 'the new version has other words in this title',
        check: 'the title shows the new words', panel: 'Text inspector', control: 'Text inspector', at: n.start }], c);
      return;
    }
    if (c.step === 'conform.changed') {
      const v = SPATIAL[c.to];
      if (!v) { cannot(c, `the spatial conform of the clip at ${tc(n.start)} (${JSON.stringify(c.from)} to ${JSON.stringify(c.to)})`); return; }
      edit(`Set ${named(n)} to ${v}`, ['conform'], [{ do: `Select ${here(c.id)}; in the Video inspector (Command-4), under Spatial Conform, choose ${v} from the Type pop-up menu.`, why: 'to set how the clip fills the frame',
        check: `Spatial Conform Type reads ${v}`, panel: 'Video inspector', control: 'Video inspector > Spatial Conform > Type', value: v, at: n.start }], c);
      return;
    }
    if (c.step === 'rateConform.changed') {
      if ([c.from, c.to].some((x) => Array.isArray(x) && x.includes('scaled'))) { cannot(c, `the rate conform of the clip at ${tc(n.start)}: ${SCALED}`); return; }
      const v = Array.isArray(c.to) && c.to.length === 1 && /^[a-z-]+$/.test(c.to[0]) ? c.to[0] : c.to === null ? 'floor' : null;
      if (!v) { cannot(c, `the rate conform of the clip at ${tc(n.start)} (${JSON.stringify(c.from)} to ${JSON.stringify(c.to)})`); return; }
      samplingStep(c, n, v, (list, label, pages) => edit(label, pages, list, c));
      return;
    }
    if (c.step === 'effect.added' && kind === 'transition') { transitionChanged(c, W.pointOf(c.id)); return; }
    if (c.step === 'effect.added' || c.step === 'effect.removed') { effectStep(c, o, n, c.step === 'effect.added'); return; }
    if (c.step === 'parameter.changed' && /retim/i.test(c.effect ?? '')) { speedStep(c, c.id); return; }
    if (c.step === 'parameter.changed') { paramStep(c, n); return; }
    cannot(c, `${c.step} on ${here(c.id)}. Check: ${asNew(c.id)}.`);
  }

  function samplingStep(c, n, value, done) {
    const name = SAMPLING[value];
    done([{ do: name ? `Select ${here(n.id)}; in the Video inspector (Command-4), under Rate Conform, choose ${name} from the Frame Sampling pop-up menu.`
      : `Select ${here(n.id)} and open the Video inspector (Command-4). ${NOT_COVERED} which of its Frame Sampling choices FCPXML writes as ${value}.`,
    why: 'to set how frames are made when the clip\'s rate differs from the project\'s', check: name ? `Frame Sampling reads ${name}` : `Frame Sampling is the choice FCPXML writes as ${value}`,
    panel: 'Video inspector', control: 'Video inspector > Rate Conform > Frame Sampling', ...(name ? { value: name } : {}), at: n.start }], `Set the frame sampling of ${named(n)}`, ['conform']);
  }

  // Speed: one item's time map, with the length it gives the clip.
  function speedStep(c, id) {
    const n = now(id);
    if (!n || library) { cannot(c, `the speed of ${n ? named(n) : 'an item'} at ${c.tc}${library ? ': cut0 does not read the speed of a clip from a library read' : ''}`); return; }
    const trimmed = others(c).find((x) => /\.trimmed$/.test(x.step) && before.get(x.id) && near(before.get(x.id).sourceIn, n.sourceIn));
    const go = goto(n.start);
    const what = here(id);
    const length = after.get(id).duration;
    const action = { op: 'speed', target: target(id), frames: nFrames(length) };
    const done = (list, label, pages) => { list[0].action = action; along(id, (t) => t.retime(id, length, after.get(id).item?._retime ?? null)); edit(label, pages, list, c, ...(trimmed ? [trimmed] : [])); };
    const to = c.to;
    if (c.param === 'Speed') {
      const speeds = to === 'default' ? [100] : 'values' in to ? to.values : [to.value];
      const times = to === 'default' || !('times' in to) ? [0] : to.times;
      if (speeds.some((v) => !Number.isFinite(Number(v)) || Math.abs(Number(v)) > MOST_SPEED)) { cannot(c, `the speed of ${what}: ${speeds.join('%, ')}% is not a speed Final Cut gives`); return; }
      const rate = (v) => `with Ripple selected, set Rate to ${Math.abs(v)}%, and press Return`;
      if (speeds.length === 1 && speeds[0] === -100) {
        done([{ do: `${go}, select ${what}, then click the Retime pop-up menu below the viewer and choose Reverse Clip.`, why: 'to play the clip backwards', check: 'the clip plays backwards; its retime bar shows the reverse', panel: 'Retime pop-up', control: 'Retime > Reverse Clip', at: n.start }],
          `Reverse ${named(n)}`, ['reverse']);
      } else if (speeds.length === 1) {
        const v = speeds[0];
        done([{ do: `${go}, select ${what}, then click the Retime pop-up menu below the viewer, choose Custom, select ${v < 0 ? 'Reverse' : 'Forward'} as the direction, ${rate(v)}.`,
          why: v < 0 ? `to play the clip backwards at ${-v}%` : v < 100 ? 'to slow the action down' : v > 100 ? 'to speed the action up' : 'to play the clip at normal speed',
          check: `the clip plays ${v < 0 ? 'backwards ' : ''}at ${Math.abs(v)}% and is ${len(length)} long`, panel: 'Retime pop-up', control: 'Retime > Custom', value: `${v}%`, at: n.start, technique: v > 0 && v < 100 ? 'slow-motion' : undefined }],
        v < 0 ? `Reverse ${named(n)} at ${-v}%` : `Play ${named(n)} at ${v}%`, v < 0 ? ['speed', 'reverse'] : ['speed']);
      } else if (speeds.length === 3 && speeds[1] === 0 && speeds[0] === 100 && speeds[2] === 100) {
        const at = n.start.add(seconds(times[1]));
        const held = seconds(times[2]).sub(seconds(times[1]));
        done([{ do: `${goto(at)}, select ${what}, then click the Retime pop-up menu below the viewer and choose Hold (Shift-H). In the retime editor, drag the end of the hold until it is ${len(held)} long.`,
          why: 'to stop the action on one frame', check: `the picture holds still from ${tc(at)} for ${fr(held)}`, panel: 'Retime pop-up', control: 'Retime > Hold', at, technique: 'freeze-frame' }],
        `Hold ${named(n)} at ${tc(at)}`, ['hold']);
      } else {
        const list = [{ do: `${go}, select ${what}, and choose Show Retime Editor from the Retime pop-up menu below the viewer (Command-R).`, why: 'to see the clip\'s speed segments', check: 'the retime editor shows above the clip', panel: 'Retime pop-up', control: 'Retime > Show Retime Editor', at: n.start }];
        for (const t of times.slice(1)) {
          const at = n.start.add(seconds(t));
          list.push({ do: `${goto(at)} and choose Blade Speed from the Retime pop-up menu (Shift-B).`, why: 'to start a new speed segment there', check: `a new speed segment starts at ${tc(at)}`, panel: 'Retime pop-up', control: 'Retime > Blade Speed', at });
        }
        speeds.forEach((v, i) => {
          const at = n.start.add(seconds(times[i]));
          list.push({ do: `Select the speed segment that starts at ${tc(at)}, choose Custom from the Retime pop-up menu, select ${v < 0 ? 'Reverse' : 'Forward'} as the direction, ${rate(v)}.`, why: `to play this part at ${v}%`, check: `the segment's bar reads ${v}%`, panel: 'Retime pop-up', control: 'Retime > Custom', value: `${v}%`, at,
            technique: v === 0 ? 'freeze-frame' : v > 0 && v < 100 ? 'slow-motion' : undefined });
        });
        // A speed transition makes the change between segments gradual: a ramp. Segments made by hand have none.
        const ramps = (x) => (x !== 'default' && Array.isArray(x?.interpolation) ? x.interpolation.includes('speed transition') : false);
        if (ramps(to) !== ramps(c.from)) {
          list.push({ do: `Select the clip and choose Speed Transitions from the Retime pop-up menu, so it is ${ramps(to) ? 'checked' : 'not checked'}${ramps(to) ? '; to make a transition longer or shorter, drag its edges in the retime editor (cut0 does not give its length)' : ''}.`,
            why: ramps(to) ? 'so each speed changes gradually into the next' : 'so each speed changes at once', check: ramps(to) ? 'shaded bars show on both sides of each border between segments' : 'no shaded bars show between the segments', panel: 'Retime pop-up', control: 'Retime > Speed Transitions', at: n.start,
            technique: ramps(to) && new Set(speeds).size > 1 ? 'speed-ramp' : undefined });
        }
        list.at(-1).check += `; the clip is ${len(length)} long`;
        done(list, `Change the speed within ${named(n)}`, ['ramp', 'speedTransitions', 'speed']);
      }
    } else if (c.param === 'Preserve Pitch') {
      edit(`Set Preserve Pitch on ${named(n)}`, ['speed'], [{ do: `${go}, select ${what}, and choose Preserve Pitch from the Retime pop-up menu below the viewer.`, why: to === 'default' ? 'so the sound keeps its pitch at the new speed' : 'so the pitch of the sound follows the speed', check: `Preserve Pitch is ${to === 'default' ? 'on' : 'off'} in the Retime pop-up menu`, panel: 'Retime pop-up', control: 'Retime > Preserve Pitch', at: n.start }], c);
    } else if (c.param === 'Frame Sampling') samplingStep(c, n, to === 'default' ? 'floor' : to.value, (list, label, pages) => edit(label, pages, list, c));
    else cannot(c, `the retime setting ${c.param} of the clip at ${tc(n.start)} (${JSON.stringify(c.from)} to ${JSON.stringify(to)})`);
  }

  // Split edits: the sound starts before or runs on after the picture.
  function splitStep(c, n) {
    const from = c.from ?? { lead: 0, trail: 0 }; const to = c.to ?? { lead: 0, trail: 0 };
    const list = [{ do: `Select ${here(n.id)} and choose Clip > Expand Audio (Control-S).`, why: 'to show the sound apart from the picture, so its edges can move on their own', check: 'the clip\'s sound shows below its picture', panel: 'timeline', control: 'Clip > Expand Audio', at: n.start }];
    if (!near(from.lead ?? 0, to.lead ?? 0)) {
      const lead = seconds(to.lead ?? 0);
      list.push({ do: lead.n > 0n ? `Drag the start of the clip's audio left until it starts ${fr(lead)} before the picture, at ${tc(n.start.sub(lead))}.` : `Drag the start of the clip's audio to the start of its picture, at ${tc(n.start)}.`,
        why: lead.n > 0n ? 'so the next shot is heard before it is seen' : 'so the sound starts with the picture', check: `the sound starts at ${tc(n.start.sub(lead))}`, panel: 'timeline', control: 'Audio edge',
        value: lead.n > 0n ? `starts ${fr(lead)} before the picture` : 'starts with the picture', at: n.start.sub(lead), technique: lead.cmp(seconds(from.lead ?? 0)) > 0 ? 'j-cut' : undefined });
    }
    if (!near(from.trail ?? 0, to.trail ?? 0)) {
      const trail = seconds(to.trail ?? 0);
      list.push({ do: trail.n > 0n ? `Drag the end of the clip's audio right until it ends ${fr(trail)} after the picture, at ${tc(n.end.add(trail))}.` : `Drag the end of the clip's audio to the end of its picture, at ${tc(n.end)}.`,
        why: trail.n > 0n ? 'so the shot is still heard after the cut' : 'so the sound ends with the picture', check: `the sound ends at ${tc(n.end.add(trail))}`, panel: 'timeline', control: 'Audio edge',
        value: trail.n > 0n ? `ends ${fr(trail)} after the picture` : 'ends with the picture', at: n.end.add(trail), technique: trail.cmp(seconds(from.trail ?? 0)) > 0 ? 'l-cut' : undefined });
    }
    edit(`Split the sound of ${named(n)} from its picture`, ['split'], list, c);
  }

  // A transition replaced: its effect changed in place.
  function transitionChanged(c, at) {
    const n = { ...after.get(c.id), start: at };
    const gone = others(c).filter((x) => x.step === 'effect.removed');
    edit(`Change the transition at ${tc(at)} to ${plain(n, c.effect, 'transition')}`, ['transition'], [{
      do: `Open the Transitions browser (Control-Command-5), find ${shown(n, c.effect, 'transition')}, and drag it onto the transition at ${tc(at)}: it replaces it.`, why: `to join the two shots with ${plain(n, c.effect, 'transition')}`,
      check: `the transition at ${tc(at)} is ${plain(n, c.effect, 'transition')}`, panel: 'Transitions browser', control: 'Transitions browser', value: ownEffect(n, c.effect) ? undefined : c.effect, at, technique: transitionTechnique(c.effect, n), action: { op: 'set', target: null },
    }], c, ...gone);
  }
  // Fade: from or to black at the start or end of the film, so a dissolve or fade there; a dip and
  // a dissolve between two shots by their names. At the edge of a connected storyline it is over
  // the picture below, not black: none. A wipe or any other transition links none.
  function transitionTechnique(name, p) {
    if (ownEffect(p, name)) return undefined;
    if (p.edge) return !p.parent && /dissolve|fade/i.test(name ?? '') ? 'fade' : undefined;
    if (/fade to colou?r|dip/i.test(name ?? '')) return 'dip-to-color';
    if (/dissolve/i.test(name ?? '')) return 'dissolve';
    return undefined;
  }

  // A colour effect is a grade when it gives more than one shot its look: added to clips of two or more media.
  const graded = new Map();
  for (const c of changes) {
    if (c.step !== 'effect.added' || c.action !== 'c2pa.adjustedColor') continue;
    if (!graded.has(c.effect)) graded.set(c.effect, new Set());
    graded.get(c.effect).add(after.get(c.id)?.assets?.[0] ?? c.id);
  }

  // ---- the steps, in the order they are made ----
  // an item the new version puts in another's place is that item, under the new version's id
  for (const c of changes) {
    if (!c.replaces || c.replaces === c.id) continue;
    if (W.has(c.replaces) && !W.has(c.id)) W.rename(c.replaces, c.id);
    else if (W.trans.has(c.replaces) && !W.trans.has(c.id)) { const t = W.trans.get(c.replaces); W.trans.delete(t.id); t.id = c.id; W.trans.set(c.id, t); }
  }
  // a storyline in another's place is that storyline: what changes in it makes the steps
  for (const c of of('storyline.replaced')) if (W.has(c.id)) used.add(c);
  if (!W.line(PRIMARY).length && want.line(PRIMARY).length && before.size) cannot({ step: 'timeline', id: null }, 'the old version has no primary storyline to make the new one in');
  for (const c of of('transition.removed')) {
    const g = W.trans.get(c.id);
    if (!g) { used.add(c); continue; }
    // one on the edge of an item that is deleted goes with it; one on an item cut in two or
    // replaced with a gap stays on the same edit point
    if ([g.l, g.r].some((x) => x !== null && (!after.has(x) || cutOf.has(x) || keptOld.has(x)))) continue;
    removeTransition(c);
  }
  connectedDeletes();
  reorderPass();
  storylinePass();
  connectedPass();
  deletePass();
  for (const [id, held] of place([...late.keys()])) blocked(id, held);
  ended = true;
  transitionPass();
  markerPass();
  for (const c of changes) if (!used.has(c)) setting(c);

  // With skimming on, an edit made by its keyboard shortcut happens at the skimmer, not at the
  // playhead the steps move: it is turned off first.
  if (playhead) {
    edits.unshift({ label: SKIMMING, why_source: [GUIDE_PAGES.skimming, GUIDE_PAGES.insert], steps: [step({
      do: 'If the Skimming button is highlighted, click it to turn skimming off (or choose View > Skimming, or press S).', why: 'with skimming on, an edit made with its keyboard shortcut happens at the skimmer, not at the playhead these steps move',
      check: 'the Skimming button is not highlighted', panel: 'timeline', control: 'View > Skimming', at: W.base, action: { op: 'skimming', on: false },
    })] });
  }
  // What the steps leave unlike the new version is named, never left for the owner to find.
  const allLeft = W.differences(after, marks.after, near);
  const left = allLeft.filter((d) => !cannotIds.has(d.id));
  const shownLeft = left.some((d) => d.what !== 'start') ? left.filter((d) => d.what !== 'start') : left;
  for (const d of shownLeft.slice(0, MOST_LEFT)) unsupported.push({ step: 'timeline', text: leftText(d) });
  if (shownLeft.length > MOST_LEFT) unsupported.push({ step: 'timeline', text: `${shownLeft.length - MOST_LEFT} more places where these steps leave the timeline unlike the new version: compare it with the new version.` });
  const lanes = [...edits.flatMap((e) => e.steps.map((st) => `${st.do} ${st.check}`)), ...unsupported.map((u) => u.text)].some((t) => /\blanes? -?\d/.test(t));
  return Object.defineProperty(
    { subgoals: edits.map(({ label, why_source, steps }) => ({ label, why_source, steps })), unsupported, notes: lanes ? [LANES] : [] },
    '_left', { value: allLeft.length, enumerable: false },
  );

  // Markers the new version does without go first, so no two are on one frame while they move.
  // A marker deleted where it is now.
  function deleteMarker(id, why) {
    const c = (byId.get(id) ?? []).find((y) => !used.has(y) && /\.removed$/.test(y.step));
    const at = W.markAt(id); const kind = MARKS[W.marks.get(id).item?.kind] ?? 'marker';
    W.deleteMark(id);
    edit(`Delete the ${kind} at ${tc(at)}`, ['markers', 'timecode'], [{ do: `${goto(at)}, then choose Mark > Markers > Delete Marker (Control-M).`, why, check: `no marker is at ${tc(at)}`, panel: 'timeline', control: 'Mark > Markers > Delete Marker', at, action: { op: 'deleteMarker', at: tc(at) } }], ...(c ? [c] : []));
  }
  // Before a trim that leaves an item from..to of its own time (from its start as it is), the
  // markers it takes off the item go, while each is still where the playhead finds it: a marker off
  // its item is at no time on it. One the new version keeps elsewhere is added there later.
  function keepMarks(id, from, to) {
    const x = W.get(id);
    for (const m of W.marksOn(id).map((k) => W.marks.get(k))) {
      const k = m.at.sub(x.own0);
      if (k.cmp(from) < 0 || k.cmp(to) >= 0) deleteMarker(m.id, 'the trim next takes its frame off the clip');
    }
  }
  function markerPass() {
    for (const id of [...W.marks.keys()]) if (!want.marks.has(id)) deleteMarker(id, 'the new version has no marker here');
    for (const [id, w] of want.marks) {
      const list = (byId.get(id) ?? []).filter((y) => !used.has(y));
      const mk = markAfter.get(id);
      const kind = MARKS[mk.kind] ?? 'marker';
      if (!W.has(w.on)) { for (const c of list) cannot(c, `a ${kind} at ${mk.tc} on an item the steps do not make`); if (!list.length) cannot({ step: `${mk.kind}.added`, id }, `a ${kind} at ${mk.tc} on an item the steps do not make`); continue; }
      const there = W.start(w.on).add(w.at.sub(W.get(w.on).own0));
      const added = list.find((y) => y.step === `${y.kind}.added`) ?? null;
      const moved = list.filter((y) => y.step === `${y.kind}.moved`);
      if (!W.marks.has(id)) addMarker(id, w.on, there, mk, added, ...moved);
      else if (W.marks.get(id).on !== w.on || !near(W.markAt(id), there)) moveMarker(id, w.on, there, kind, ...moved);
      else for (const c of moved) used.add(c);
      for (const c of (byId.get(id) ?? []).filter((y) => !used.has(y))) markerChange(c, there);
    }
  }
  function addMarker(id, on, there, mk, c, ...also) {
    const kind = MARKS[mk.kind] ?? 'marker';
    const extra = mk.kind === 'todo' ? ' Control-click the marker and make it a to-do item.' : mk.kind === 'chapter' ? ' Control-click the marker and make it a chapter marker.' : mk.kind === 'todo-done' ? ' Control-click the marker, make it a to-do item, and mark it completed.' : '';
    // the item is selected first, so the marker goes on it and not on a clip a step before left selected
    const action = { op: 'addMarker', at: tc(there), on: target(on) };
    const what = here(on);
    W.addMark(id, on, there, mk);
    edit(`Add a ${kind} at ${tc(there)}`, ['markers', 'markerEdit', 'timecode'], [{ do: `Select ${what}, then ${playheadTo(there)}, and choose Mark > Markers > Add Marker (M).${extra} Name it as you like (cut0 does not read marker text${Number.isInteger(mk.nameChars) ? `; the new version's has ${plural(mk.nameChars, 'character')}` : ''}).`,
      why: 'to mark this moment', check: `a ${kind} is at ${tc(there)}`, panel: 'timeline', control: 'Mark > Markers > Add Marker', at: there, action }], ...(c ? [c] : []), ...also);
  }
  function moveMarker(id, on, there, kind, ...also) {
    const at = W.markAt(id);
    const action = { op: 'moveMarker', at: tc(at), to: tc(there) };
    if (W.marks.get(id).on !== on) {
      // a marker goes with the item it is on: one that changes items is made again on the other
      const mk = markAfter.get(id);
      W.deleteMark(id);
      edit(`Delete the ${kind} at ${tc(at)}`, ['markers', 'timecode'], [{ do: `${goto(at)}, then choose Mark > Markers > Delete Marker (Control-M).`, why: 'the new version has it on another item', check: `no marker is at ${tc(at)}`, panel: 'timeline', control: 'Mark > Markers > Delete Marker', at, action: { op: 'deleteMarker', at: tc(at) } }]);
      addMarker(id, on, there, mk, null, ...also);
      return;
    }
    W.moveMark(id, on, there);
    edit(`Move the ${kind} to ${tc(there)}`, ['markerEdit'], [{ do: `Drag the ${kind} at ${tc(at)} to ${tc(there)} (or select it and press Control-Period or Control-Comma to move it a frame at a time).`, why: 'to mark the moment the new version marks', check: `the ${kind} is at ${tc(there)}`, panel: 'timeline', control: 'Drag the marker', at: there, action }], ...also);
  }
  function markerChange(c, at) {
    const kind = MARKS[c.kind] ?? 'marker';
    const verb = c.step.slice(c.step.indexOf('.') + 1);
    if (c.step === 'marker.kindChanged') {
      edit(`Make the marker at ${tc(at)} a ${MARKS[c.to] ?? c.to}`, ['markerEdit'], [{ do: `Control-click the marker at ${tc(at)} and make it a ${MARKS[c.to] ?? c.to}.`, why: 'the new version marks it so', check: `the marker at ${tc(at)} is a ${MARKS[c.to] ?? c.to}`, panel: 'timeline', control: 'Marker shortcut menu', at, action: { op: 'set', target: null } }], c);
      return;
    }
    if (verb !== 'textChanged' && verb !== 'resized') { used.add(c); return; }
    edit(`Change the ${kind} at ${tc(at)}`, ['markerEdit'], [{ do: `${NOT_COVERED} ${verb === 'textChanged' ? 'renaming a marker' : 'changing the length of a marker'} on the pages cut0 cites: change the ${kind} at ${tc(at)} as the new version has it (cut0 does not read marker text).`,
      why: 'the new version changed this marker', check: `the ${kind} at ${tc(at)} matches the new version`, panel: 'timeline', control: 'Marker', at, action: { op: 'set', target: null } }], c);
  }

  // A place where the steps leave the timeline unlike the new version, with how to check it.
  function leftText(d) {
    const n = after.get(d.id);
    const at = n ? tc(n.start) : null;
    const where = (x) => `${named(x)}${x.rel === 'connected' ? ` in lane ${x.lane}` : ''}`;
    const head = 'These steps leave the timeline unlike the new version';
    switch (d.what) {
      case 'order': {
        // the new version's order, from the first item out of place
        const first = d.want.findIndex((id, i) => d.got[i] !== id);
        const from = first < 0 ? [] : d.want.slice(first);
        const items = from.slice(0, MOST_LEFT).map((id) => { const p = after.get(id); return `${named(p)}${p.sourceIn !== null ? ` that opens on ${srcTc(p.sourceIn, p)}` : ''}, ${fr(want.duration(id))} (${W.has(id) ? `now at ${tc(W.start(id))}` : 'not there'})`; });
        const more = from.length > MOST_LEFT ? `; then ${plural(from.length - MOST_LEFT, 'more item')} in the new version's order` : '';
        // or, with the new version's items all in place, what the storyline still holds after them
        const rest = d.got.slice(d.want.length, d.want.length + MOST_LEFT).map((id) => here(id));
        const order = from.length ? `from ${tc(after.get(from[0]).start)} they go: ${items.join('; then ')}${more}`
          : `${d.want.length ? `after ${tc(want.end(d.want.at(-1)))}, ` : ''}it holds ${rest.join('; then ')}, which the new version does not play there`;
        return `${head}: the items of the ${d.id === null ? 'primary storyline' : `storyline at ${tc(after.get(d.id).start)}`} are not in the new version's order. Check: ${order}.`;
      }
      case 'missing': return `${head}: ${where(n)} at ${at} is not there. Check: add it so ${asNew(d.id)}.`;
      case 'extra': return `${head}: ${W.has(d.id) ? here(d.id) : 'an item'} is not in the new version. Check: delete it.`;
      case 'transition': {
        const t = want.trans.get(d.id); const name = effectName(t.item); const p = tc(want.pointOf(d.id));
        return `${head}: the transition at ${p} is not as the new version has it. Check: the edit point at ${p} has ${name ? shown(t, name, 'transition') : 'a transition'}, ${len(t.dur)} long.`;
      }
      case 'extra transition': { const p = tc(W.pointOf(d.id)); return `${head}: the transition at ${p} is not in the new version. Check: no transition is on the edit point at ${p}.`; }
      case 'marker': {
        const m = want.marks.get(d.id); const kind = MARKS[m.item?.kind] ?? 'marker'; const p = after.get(m.on); const to = tc(want.markAt(d.id));
        const now = W.marks.has(d.id) ? `, not at ${tc(W.markAt(d.id))}` : '';
        return `${head}: a ${kind} is not at ${to}, where the new version has it. Check: a ${kind} is at ${to}, on ${named(p)} at ${tc(p.start)}${now}.`;
      }
      case 'extra marker': { const kind = MARKS[W.marks.get(d.id).item?.kind] ?? 'marker'; const p = tc(W.markAt(d.id)); return `${head}: the ${kind} at ${p} is not in the new version. Check: no ${kind} is at ${p}.`; }
      default: return `${head}: ${where(n)} at ${at} differs in its ${{ media: 'media', source: 'source', length: 'length', start: 'start', connection: 'connection' }[d.what]}. Check: ${asNew(d.id)}.`;
    }
  }

  function roleStep(c, n) {
    const had = new Set(c.from ?? []);
    const list = (c.to ?? []).filter((r) => !had.has(r)).map((r) => {
      const [name, side] = ROLE_NAMES[r] ?? [`${r} (a role of your own; cut0 does not read its name)`, null];
      const menu = side === 'video' ? 'Modify > Assign Video Roles' : 'Modify > Assign Audio Roles';
      return { do: `Select ${here(n.id)} and choose ${menu} > ${name}${side ? '' : ' (or the video roles, if it is one)'}.`, why: 'so the clip sorts, exports and mixes with that role',
        check: `the Info inspector's Roles shows ${name}`, panel: 'timeline', control: menu, value: name, at: n.start, action: { op: 'set', target: target(n.id), role: ROLE_NAMES[r] ? r : null } };
    });
    if (list.length) edit(`Assign a role to ${named(n)}`, ['roles'], list, c);
    else used.add(c);
    relook(n.id, { roles: c.to ?? [] });
  }

  function volumeStep(c, n) {
    const to = c.to;
    const go = `Select ${here(n.id)}`;
    if (to && typeof to === 'object' && 'keyframes' in to) {
      if (library && n.sourceIn === null) { cannot(c, `the volume keyframes of the ${n.kind} at ${tc(n.start)}: cut0 does not know where its own time starts`); return; }
      // FCPXML gives the levels in dB; a library, as the gain it stores
      const db = Array.isArray(to.db);
      const vals = (db ? to.db : to.gain) ?? [];
      if (vals.some((v) => !Number.isFinite(Number(v)))) { cannot(c, `the volume keyframes of the ${n.kind} at ${tc(n.start)}: not every level is a number (${JSON.stringify(vals)})`); return; }
      const unit = db ? ' dB' : ' (gain as the library stores it)';
      partial(c, n, to, 'the volume');
      edit(`Animate the volume of ${named(n)}`, ['volumeKeys'], (to.times ?? []).map((t, i) => {
        const at = volumeAt(n, t);
        return { do: `${go}, Option-click its volume line at ${tc(at)} to add a keyframe, and drag the keyframe to ${vals[i]}${unit}.`, why: 'to change the level over time', check: `a keyframe at ${tc(at)} reads ${vals[i]}${unit}`, panel: 'timeline', control: 'Volume keyframe', value: `${vals[i]}${unit}`, at };
      }), c);
      return;
    }
    const db = to && typeof to === 'object' ? to.db : 0;
    if (db === '-inf' || (typeof db === 'number' && db <= -96)) {
      edit(`Silence ${named(n)}`, ['volume'], [{ do: `${go} and choose Modify > Adjust Volume > Silence (-∞).`, why: 'to drop its sound out entirely', check: 'its volume line is at the bottom', panel: 'timeline', control: 'Modify > Adjust Volume > Silence', at: n.start, technique: 'silence' }], c);
    } else if (typeof db === 'number') {
      edit(`Set the volume of ${named(n)} to ${db} dB`, ['volume'], [{ do: `${go}, open the Audio inspector (Command-4), and set Volume to ${db} dB (or choose Modify > Adjust Volume > Absolute (Control-Option-L), type ${db}, and press Return).`,
        why: 'to set how loud the clip plays', check: `Volume reads ${db} dB`, panel: 'Audio inspector', control: 'Audio inspector > Volume', value: `${db} dB`, at: n.start, action: { op: 'set', target: target(n.id), volume: db } }], c);
    } else cannot(c, `the volume of the clip at ${tc(n.start)} (${JSON.stringify(c.from)} to ${JSON.stringify(to)})`);
  }

  function fadeStep(c, n) {
    const to = c.to ?? {};
    const from = c.from ?? {};
    if (Object.keys({ ...to, ...from }).some((k) => /Offset$/.test(k))) { cannot(c, `the audio fade handles of the clip at ${tc(n.start)} (as the library stores them: ${JSON.stringify(c.from)} to ${JSON.stringify(to)})`); return; }
    const list = [];
    for (const [k, word] of [['fadeIn', 'in'], ['fadeOut', 'out']]) {
      if (to[`${k}R`] === from[`${k}R`] && to[`${k}Type`] === from[`${k}Type`]) continue;
      const d = ratSeconds(to[`${k}R`] ?? 0);
      const type = to[`${k}Type`];
      const shape = type === 'linear' ? 'Linear' : null;
      const at = word === 'in' ? n.start : n.end;
      list.push({
        do: `Drag the fade-${word} handle at the ${word === 'in' ? 'start' : 'end'} of the clip's audio until the fade is ${fr(d)}${shape ? `, then Control-click the handle and choose ${shape}` : type ? `. ${NOT_COVERED} which fade shape FCPXML writes as ${type}` : ''}.`,
        why: `to fade the sound ${word} over ${fr(d)}`, check: `the fade ${word} is ${fr(d)} long`, panel: 'timeline', control: 'Fade handle', value: `fade ${word} ${fr(d)}${shape ? `, ${shape}` : ''}`, at,
      });
    }
    if (list.length) edit(`Fade the sound of ${named(n)}`, ['fades'], list, c);
    else used.add(c);
  }

  function inspectorOf(p, name) {
    if (p?.item?.template === name) return 'Title inspector';
    const e = (p?.item?.effects ?? []).find((x) => (x.name ?? x.id) === name);
    return String(e?.type ?? '').includes('audio') ? 'Audio inspector' : 'Video inspector';
  }
  function effectStep(c, o, n, added) {
    const name = c.effect;
    const p = added ? n : (o ?? n);
    const where = inspectorOf(p, name);
    const label = plain(p, name);
    if (!added) {
      edit(`Remove ${label} from ${named(n)}`, ['effectRemove'], [{ do: `Select ${here(n.id)}; in the ${where} (Command-4), select ${shown(p, name)} and press Delete.`, why: 'the new version does without this effect', check: `${label} is no longer in the ${where}`, panel: where, control: `${where} > ${label}`, at: n.start }], c);
      return;
    }
    const grade = c.action === 'c2pa.adjustedColor' && (graded.get(name)?.size ?? 0) > 1;
    const list = [{ do: `Open the Effects browser (Command-5), find ${shown(p, name)}, and drag it onto ${here(n.id)}.`, why: `to apply ${label} to the clip`, check: `${label} shows in the ${where}`, panel: 'Effects browser', control: 'Effects browser', value: ownEffect(p, name) ? undefined : name, at: n.start, technique: grade ? 'color-grade' : undefined }];
    for (const s of c.set ?? []) {
      if ('keyframes' in s) { partial(c, n, s, `${label} > ${s.param}`); list.push(...keyframeSteps(n, `${where} > ${label} > ${s.param}`, s, where)); continue; }
      if (/(^|\/)Enabled$/.test(s.param)) continue;
      list.push({ do: `In the ${where}, set ${label} > ${s.param} to ${s.value} (the value as cut0 read it; how Final Cut shows it is not documented).`, why: 'to match the new version\'s setting', check: `${s.param} reads ${s.value}`, panel: where, control: `${where} > ${label} > ${s.param}`, value: s.value, at: n.start });
    }
    edit(`Add ${label} to ${named(n)}`, ['effectAdd', 'effectAdjust'], list, c);
  }

  function keyframeSteps(n, control, p, panel, show = (v) => v) {
    return (p.times ?? []).map((t, i) => {
      const at = keyAt(n, t);
      return { do: `${goto(at)}, click the Keyframe button beside ${control.split(' > ').slice(1).join(' > ')} in the ${panel} (or press Option-K), and set it to ${show(p.values[i])}.`, why: 'to change the setting over time', check: `a keyframe at ${tc(at)} reads ${show(p.values[i])}`, panel, control, value: show(p.values[i]), at };
    });
  }

  // Transform, crop, compositing and effect settings, in the inspector's own names.
  function paramStep(c, n) {
    const e = c.effect; const p = c.param ?? '';
    const H = frameHeight;
    const pct = (v) => `${+(Number(v) * 100).toFixed(2)}%`;
    const px = (v) => (H ? `${+(Number(v) * H / 100).toFixed(2)} px` : null);
    const label = plain(n, e);
    let control; let show; let page;
    let numeric = true; // a setting whose values are numbers
    if (e === 'Transform') {
      const k = /Position\/(X|Y)$/.exec(p)?.[1] ? `Position ${/Position\/(X|Y)$/.exec(p)[1]}` : /Scale/.test(p) ? `Scale ${/(X|Y)$/.exec(p)?.[1] ?? '(All)'}` : /Rotation$/.test(p) ? 'Rotation' : /Anchor\/(X|Y)$/.test(p) ? `Anchor ${/Anchor\/(X|Y)$/.exec(p)[1]}` : null;
      if (k && /^Scale (X|Y)$/.test(k)) {
        const other = others(c).find((x) => x.step === 'parameter.changed' && x.effect === 'Transform' && /Scale/.test(x.param ?? '') && x.param !== c.param && JSON.stringify(x.to) === JSON.stringify(c.to));
        if (other) { used.add(other); control = 'Video inspector > Transform > Scale (All)'; }
      }
      control ??= k ? `Video inspector > Transform > ${k}` : null;
      show = /Position|Anchor/.test(p) ? (H ? px : null) : /Scale/.test(p) ? pct : /Rotation$/.test(p) ? (v) => `${v}°` : null;
      page = 'transform';
    } else if (e === 'Crop') {
      const k = /Crop\/(Type|Left|Right|Top|Bottom)$/.exec(p)?.[1];
      control = k ? `Video inspector > Crop > ${k}` : null;
      show = k === 'Type' ? (v) => CROP_TYPES[v] ?? null : H ? px : null;
      numeric = k !== 'Type';
      page = 'crop';
    } else if (e === 'Compositing') {
      const k = /Opacity$/.test(p) ? 'Opacity' : /Blend Mode$/.test(p) ? 'Blend Mode' : null;
      control = k ? `Video inspector > Compositing > ${k}` : null;
      show = k === 'Opacity' ? pct : (v) => v;
      numeric = k === 'Opacity';
      page = 'effectAdjust';
    } else if (/^adjust-/.test(e ?? '')) {
      cannot(c, `the ${e} setting ${p} of the clip at ${tc(n.start)} (${JSON.stringify(c.from)} to ${JSON.stringify(c.to)}): cut0 does not know the inspector control for it`);
      return;
    } else {
      const where = inspectorOf(n, e);
      control = `${where} > ${label} > ${p}`;
      show = (v) => v;
      numeric = false;
      page = 'effectAdjust';
    }
    if (!control || !show) { cannot(c, `${label} ${p} on the clip at ${tc(n.start)} (${JSON.stringify(c.from)} to ${JSON.stringify(c.to)})`); return; }
    const panel = control.split(' > ')[0];
    const to = c.to;
    const values = to === 'default' ? [] : 'keyframes' in to ? to.values : [to.value];
    if (numeric && values.some((v) => v === null || v === '' || !Number.isFinite(Number(v)))) { cannot(c, `${label} ${p} on the clip at ${tc(n.start)}: not every value is a number (${JSON.stringify(c.to)})`); return; }
    if (/(^|\/)Enabled$/.test(p)) {
      const off = to !== 'default' && to?.value === '0';
      edit(`Turn ${off ? 'off' : 'on'} ${label} on ${named(n)}`, ['effectRemove'], [{ do: `Select ${here(n.id)}; in the ${panel}, ${off ? 'deselect' : 'select'} the checkbox beside ${label}.`, why: off ? 'to keep the effect but not use it' : 'to use the effect again',
        check: `${label} is ${off ? 'off' : 'on'}`, panel, control: `${panel} > ${label}`, at: n.start }], c);
      return;
    }
    if (to !== 'default' && 'keyframes' in to) {
      if (library && e === n.item?.template) { cannot(c, `the keyframes of ${label} > ${p} on the ${n.kind} at ${tc(n.start)}: cut0 does not know where a template's keyframes fall in a library read`); return; }
      partial(c, n, to, control.split(' > ').slice(1).join(' > '));
      const vals = to.values.map(Number);
      const rising = vals.every((v, i) => i === 0 || v >= vals[i - 1]) && vals.at(-1) > vals[0];
      const falling = vals.every((v, i) => i === 0 || v <= vals[i - 1]) && vals.at(-1) < vals[0];
      // Position and Anchor keyframe X and Y together, with one Keyframe button each.
      const xy = /(Position|Anchor)\/(X|Y)$/.exec(p);
      const mate = xy && others(c).find((x) => x.step === 'parameter.changed' && x.effect === 'Transform' && x.param === p.replace(/[XY]$/, xy[2] === 'X' ? 'Y' : 'X')
        && x.to !== 'default' && 'keyframes' in x.to && JSON.stringify(x.to.times) === JSON.stringify(to.times));
      if (mate) {
        used.add(mate);
        const [xs, ys] = xy[2] === 'X' ? [to.values, mate.to.values] : [mate.to.values, to.values];
        const both = `Video inspector > Transform > ${xy[1]}`;
        const list = keyframeSteps(n, both, { times: to.times, values: xs.map((v, i) => `X ${show(v)}, Y ${show(ys[i])}`) }, panel);
        edit(`Animate Transform > ${xy[1]} on ${named(n)}`, [page, 'keyframes'], list, c, mate);
        return;
      }
      const list = keyframeSteps(n, control, to, panel, (v) => show(v) ?? v);
      // a push-in or pull-back scales the picture evenly: Scale (All)
      if (control.endsWith('Scale (All)') && list.length) list.at(-1).technique = rising ? 'push-in' : falling ? 'pull-back' : undefined;
      edit(`Animate ${control.split(' > ').slice(1).join(' > ')} on ${named(n)}`, [page, 'keyframes'], list, c);
      return;
    }
    const v = to === 'default' ? null : to.value;
    const value = v === null ? 'its default' : (show(v) ?? String(v));
    // A punch-in: the shot just before is the same medium, and this one is scaled evenly closer than it.
    const prev = n.prev ? after.get(n.prev) : null;
    const scaleOf = (q) => { const x = (q.item?.adjusted ?? []).find((a) => a.effect === 'Transform')?.params?.find((y) => y.param === p); return !x ? 1 : 'value' in x ? Number(x.value) : null; };
    const punch = control.endsWith('Scale (All)') && v !== null && prev && prev.assets?.[0] && prev.assets[0] === n.assets?.[0] && near(prev.end, n.start) && scaleOf(prev) !== null && Number(v) > scaleOf(prev);
    edit(`Set ${control.split(' > ').slice(1).join(' > ')} of ${named(n)}`, [page], [{
      do: `Select ${here(n.id)}; in the ${panel} (Command-4), set ${control.split(' > ').slice(1).join(' > ')} to ${value}${page === 'effectAdjust' && e !== 'Compositing' ? ' (the value as cut0 read it; how Final Cut shows it is not documented)' : ''}.`,
      why: 'to match the new version\'s setting', check: `${control.split(' > ').at(-1)} reads ${value}`, panel, control, value, at: n.start, technique: punch ? 'punch-in' : undefined,
    }], c);
  }
}

// The markers of a version, each on its item, as far into it as it is (exact, from its timeline time).
export function marksOf(model, placements) {
  return (model?.markers ?? []).filter((m) => m.id && placements.has(m.on)).map((m) => ({
    id: m.id, on: m.on, kind: m.kind, tc: m.tc, nameChars: m.nameChars ?? null,
    local: (m.tR ? ratSeconds(m.tR) : seconds(m.t)).sub(placements.get(m.on).start),
  }));
}

// The steps between two FCPXML files. oldText null: from an empty timeline. label(src): a cut0
// asset id for a media file (in-process only). concepts: the concept ids cut0 has.
export function finalCutHow(oldText, newText, { label, concepts, evidence = [], work } = {}) {
  const d = diffFcpxml(oldText, newText, { label, most: MOST_ITEMS });
  if (!d.diff) return { ...tooMany(d.items), counts: {}, duration: { from: d.old.durationTC ?? null, to: d.new.durationTC } };
  const howOf = (x) => {
    const [before, after] = [placementsOf(x.old), placementsOf(x.new)];
    return finalCutSteps({
      changes: x.diff.steps, before, after, marks: { before: marksOf(x.old, before), after: marksOf(x.new, after) }, frameDuration: x.new.frameDuration, drop: x.new.drop, tcStart: x.new.tcStart,
      frameHeight: x.new.frameSize?.[1] ?? null, concepts, evidence, work,
    });
  };
  const size = (h) => (h === tooMuch ? Infinity : h.subgoals.reduce((n, sg) => n + sg.steps.length, 0) + h.unsupported.length);
  const leftOf = (h) => (h === tooMuch ? Infinity : (h._left ?? 0));
  const betterGuide = (a, b) => leftOf(a) < leftOf(b) || (leftOf(a) === leftOf(b) && size(a) < size(b));
  let [x, how] = [d, howOf(d)];
  if (oldText != null && oldText !== newText && d._lookMatters && (leftOf(how) > 0 || size(how) > 0)) {
    const e = rematchFcpxml(d, { byLook: false });
    if (e) {
      const other = howOf(e);
      if (betterGuide(other, how)) [x, how] = [e, other];
    }
  }
  return { ...how, counts: x.diff.counts, duration: { from: d.old.durationTC ?? null, to: d.new.durationTC } };
}

const READ_NOTES = Object.freeze([
  'Times count from 00:00:00:00, non-drop frame: cut0 does not read the project\'s start timecode or drop frame setting from a library. If the project starts at another timecode, add it to each time.',
  'Source timecodes are at each medium\'s own frame rate, non-drop frame: cut0 does not read a medium\'s timecode format from a library.',
]);
export function finalCutStepsOfRead(p, { concepts } = {}) {
  const fd = p.models.new.frameDuration;
  if (!/^[1-9]\d*(\/[1-9]\d*)?s$/.test(fd ?? '')) return null;
  const [before, after] = [placementsOf(p.models.old), placementsOf(p.models.new)];
  if (Math.max(before.size, after.size) > MOST_ITEMS) return { ...tooMany(Math.max(before.size, after.size)), notes: READ_NOTES };
  for (const x of [...before.values(), ...after.values()]) x.sourceRate ??= rateOf(p.models.media?.get(x.item.assetUIDs?.[0]) ?? null);
  const how = finalCutSteps({
    changes: p.steps, before, after, marks: { before: marksOf(p.models.old, before), after: marksOf(p.models.new, after) }, frameDuration: fd,
    frameHeight: p.models.new.frameSize?.[1] ?? null, concepts, library: true,
  });
  return { ...how, notes: [...READ_NOTES, ...(how.notes ?? [])] };
}
