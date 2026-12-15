//
//

import { Q, seconds, timecodeOf, nearestFrame, onGrid, ratSeconds, rateOf } from '../time.mjs';
import { diffFcpxml, settingsOf, walkItems } from './diff.mjs';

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
});
export const APP = Object.freeze({ name: 'Final Cut Pro', version: '13.0' });

const NOT_COVERED = 'The Final Cut Pro User Guide does not cover';
const MEDIA = new Set(['clip', 'compound', 'reference']);
const MARKS = { marker: 'marker', todo: 'to-do marker', 'todo-done': 'completed to-do marker', chapter: 'chapter marker' };
const ROLE_NAMES = { video: ['Video', 'video'], titles: ['Titles', 'video'], dialogue: ['Dialogue', 'audio'], music: ['Music', 'audio'], effects: ['Effects', 'audio'] };
const SAMPLING = { floor: 'Fast (Floor)', 'nearest-neighbor': 'Fast (Nearest Frame)', 'frame-blending': 'Good (Frame Blending)' };
const CROP_TYPES = { trim: 'Trim', crop: 'Crop', pan: 'Ken Burns' };
const SPATIAL = { fit: 'Fit', fill: 'Fill', none: 'None' };
const UNREAD = {
  'multicam angles': 'the multicam angles', 'audio channels': 'the audio channel settings', 'audio roles of its parts': 'the audio roles of its parts',
  'text styles': 'the text style (font, size, colour)', 'compound clip contents': 'what is inside the compound clip', 'multicam clip contents': 'what is inside the multicam clip',
};
const NEAR = 0.0015;
const SLID = 'slid along the item it is connected to';
const LIMITS = { do: 2000, why: 2000, check: 2000, panel: 300, control: 300, value: 300, at: 300 };
const REORDERED = 'new place in its storyline';
// The most items a version may hold, and the most clips that may change places in one storyline,
// for cut0 to give the steps: past them, matching the clips takes seconds and the drags are more
// than anyone would follow.
export const MOST_ITEMS = 5000;
export const MOST_DRAGS = 100;
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
const tooMany = (n) => ({ subgoals: [], unsupported: [{ step: 'timeline', text: `cut0 cannot turn this change into Final Cut steps: a version holds ${n} items, and cut0 gives the steps for timelines of up to ${MOST_ITEMS}.` }] });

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
export function finalCutSteps({ changes: found, before, after, frameDuration, drop = false, tcStart = '0s', frameHeight = null, concepts = new Set(), evidence = [], library = false }) {
  const R = new Q(1n).div(ratSeconds(frameDuration));
  const T0 = ratSeconds(tcStart);
  const onFrame = (t, rate) => onGrid(nearestFrame(t, rate), rate);
  const tc = (t) => timecodeOf(onFrame(T0.add(t), R), R, { drop });
  const srcTc = (t, p) => {
    const own = p?.sourceRate ?? null;
    // a medium at the project's rate whose timecode format the version does not give has the project's
    return own ? timecodeOf(onFrame(t, own), own, { drop: p.sourceDrop ?? (own.eq(R) && drop) }) : timecodeOf(onFrame(t, R), R, { drop });
  };
  const nFrames = (d) => Number(nearestFrame(d, R));
  const fr = (d) => plural(nFrames(d), 'frame');
  const len = (d) => `${timecodeOf(onFrame(d, R), R, { drop })} (${fr(d)})`;
  const typed = (d) => timecodeOf(onFrame(d, R), R, { drop }).replace(/[:;]/g, '').replace(/^0+(?=\d)/, '');
  const goto = (t) => `Move the playhead to ${tc(t)} (press Control-P, type ${tc(t).replace(/[:;]/g, '')}, press Return)`;
  const technique = (id) => (id && concepts.has(id) ? id : undefined);
  const near = (a, b) => a !== null && b !== null && a !== undefined && b !== undefined && Math.abs(Q.of(a).sub(Q.of(b)).toNumber()) < NEAR;
  const named = (p) => { const a = p?.assets?.[0]; return a && /^a[0-9a-f]{16}$/.test(a) ? `the clip of ${a}` : `the ${p?.kind === 'compound' || p?.kind === 'reference' ? 'compound clip' : 'clip'}`; };
  // The name of an effect or template as the steps may show it: never one of the owner's own.
  const ownEffect = (p, name) => (p?.item?.effects ?? []).some((e) => (e.name ?? e.id) === name && e._own);
  const shown = (p, name, what = 'effect') => (ownEffect(p, name) || (p?.item?.template === name && p.item._ownTemplate) ? `the ${what} of your own (cut0 does not show its name)` : `"${name}"`);
  const plain = (p, name, what = 'effect') => (shown(p, name, what).startsWith('"') ? name : `your ${what}`);
  // A clip whose source cut0 cannot follow frame by frame: its frames are scaled to the project's rate.
  const scaled = (p) => (p?.item?.rateConform ?? []).includes('scaled');
  const SCALED = 'its frames are scaled to the project\'s rate (FCPXML conform-rate with scaleEnabled), which cut0 does not turn into steps';
  const src = (p) => ({ in: p.sourceIn, out: p.sourceOut });
  const mine = (c, verb, kinds = MEDIA) => kinds.has(c.kind) && c.step === `${c.kind}.${verb}`;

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
    if (!o || !n || o.sourceIn === null || scaled(n)) continue;
    const so = src(o); const sn = src(n);
    const piece = (pieces.get(`${n.parent}|${n.assets?.[0]}`) ?? []).find((x) => !taken.has(x.a)
      && ((near(sn.in, so.in) && near(x.p.start, n.end) && near(src(x.p).out, so.out) && Q.of(x.p.sourceIn).cmp(sn.out) >= 0)
        || (near(sn.out, so.out) && near(x.p.end, n.start) && near(x.p.sourceIn, so.in) && (near(src(x.p).out, sn.in) || src(x.p).out.cmp(sn.in) < 0))));
    if (!piece) continue;
    taken.add(piece.a);
    cuts.push({ t, piece, n, first: near(sn.in, so.in) ? n : piece.p });
  }
  const cameFrom = new Map(cuts.map(({ t, piece }) => [piece.a.id, before.get(t.id).item]));
  const changes = found.flatMap((c) => (c.step === `${c.kind}.added` && c.kind !== 'transition' && after.get(c.id)?.item ? [c, ...settingsOf(after.get(c.id).item, { frameHeight, from: cameFrom.get(c.id) })] : [c]));
  const used = new Set();
  const edits = [];
  const unsupported = [];
  const index = new Map(changes.map((c, i) => [c, i]));
  const byId = new Map();
  for (const c of changes) { if (!byId.has(c.id)) byId.set(c.id, []); byId.get(c.id).push(c); }
  const others = (c) => (byId.get(c.id) ?? []).filter((x) => x !== c && !used.has(x));
  const step = (o) => {
    const s = { do: o.do, why: o.why, check: o.check, panel: o.panel, control: o.control, ...(o.value !== undefined ? { value: String(o.value) } : {}), at: tc(o.at), who: 'owner' };
    for (const [k, max] of Object.entries(LIMITS)) if (typeof s[k] === 'string') s[k] = s[k].slice(0, max);
    const t = technique(o.technique);
    if (t) s.technique = t;
    if (evidence.length) s.evidence = evidence;
    return s;
  };
  const edit = (at, label, pages, list, ...consumed) => {
    for (const c of consumed) used.add(c);
    edits.push({ at: Q.of(at), away: false, early: false, order: Math.min(...consumed.map((c) => index.get(c))), label: label.slice(0, 300), why_source: [...new Set(pages.map((k) => GUIDE_PAGES[k]))], steps: list.map(step) });
  };
  const away = (...args) => { edit(...args); edits.at(-1).away = true; };
  const early = (...args) => { edit(...args); Object.assign(edits.at(-1), { early: true, order: edits.length }); };
  const cannot = (c, what) => { used.add(c); unsupported.push({ step: c.step, ...(c.tc ? { at: c.tc } : {}), text: `cut0 cannot turn this change into Final Cut steps: ${what}` }); };
  const of = (name, kinds = null) => changes.filter((c) => !used.has(c) && (typeof name === 'string' ? c.step === name : name.test(c.step)) && (!kinds || kinds.has(c.kind)));
  const frameKey = (p, t) => `${p}|${nearestFrame(t, R)}`;
  const keyAt = (n, t) => (library ? seconds(t) : n.start.add(seconds(t)));
  const volumeAt = (n, t) => n.start.add(seconds(t)).sub(library ? n.sourceIn : 0);
  const partial = (c, n, k, what) => {
    const kept = k.times?.length ?? 0;
    if (Number.isInteger(k.keyframes) && k.keyframes > kept) unsupported.push({ step: c.step, at: tc(n.start), text: `cut0 reads the first ${kept} of the ${k.keyframes} keyframes of ${what} on ${named(n)} at ${tc(n.start)}: set the other ${k.keyframes - kept} as the new version has them.` });
  };

  const kidsOf = new Map();
  for (const p of before.values()) if (p.parent) { if (!kidsOf.has(p.parent)) kidsOf.set(p.parent, []); kidsOf.get(p.parent).push(p); }
  const markersOn = new Map();
  for (const c of changes) if (MARKS[c.kind] && c.step === `${c.kind}.removed` && c.on) { if (!markersOn.has(c.on)) markersOn.set(c.on, []); markersOn.get(c.on).push(c); }
  const heirs = new Map();
  const graved = new Set([...before.values()].filter((p) => p.rel === 'contained' && !after.has(p.id) && (kidsOf.get(p.id) ?? []).some((x) => x.rel === 'connected' && after.has(x.id))).map((p) => p.id));
  const heir = (was, now) => was === now || graved.has(was) || !!heirs.get(was)?.has(now);
  const inherit = (was, now) => { if (!heirs.has(was)) heirs.set(was, new Set()); heirs.get(was).add(now); };
  const lines = new Map();
  for (const p of before.values()) if (p.rel === 'contained' && p.kind !== 'transition') { const k = p.parent ?? ''; if (!lines.has(k)) lines.set(k, []); lines.get(k).push(p.id); }
  const prevOf = new Map();

  const wasAt = (id) => {
    const p = before.get(id);
    if (!p) return new Q(0n);
    if (p.rel === 'connected') return connectedWas(p);
    const back = (x) => (prevOf.has(x) ? prevOf.get(x) : before.get(x)?.prev ?? null);
    let prev = back(id);
    while (prev && !(after.get(prev)?.rel === 'contained' && after.get(prev).parent === p.parent)) prev = back(prev);
    if (prev) return after.get(prev).end;
    if (p.parent) return after.has(p.parent) ? after.get(p.parent).start : wasAt(p.parent);
    return new Q(0n);
  };
  const connectedWas = (o) => {
    const was = o.parent && before.get(o.parent);
    if (!was) return o.start;
    return (after.has(o.parent) ? after.get(o.parent).start : wasAt(o.parent)).add(o.start.sub(was.start));
  };
  const fromOf = (o, n) => (!o ? n.start : o.rel === 'connected' ? connectedWas(o) : wasAt(o.id));
  const within = (id) => (kidsOf.get(id) ?? []).flatMap((x) => [x, ...within(x.id)]);
  const goneWith = (id) => [id, ...within(id).filter((x) => !after.has(x.id)).map((x) => x.id)].flatMap((x) => [
    ...(x === id ? [] : (byId.get(x) ?? []).filter((y) => !used.has(y) && y.step === `${y.kind}.removed`)), ...(markersOn.get(x) ?? []).filter((y) => !used.has(y))]);
  const lastOld = new Map();
  for (const x of after.values()) {
    if (x.rel !== 'contained' || x.kind === 'transition' || !before.has(x.id)) continue;
    if (!lastOld.has(x.parent) || x.start.cmp(lastOld.get(x.parent)) > 0) lastOld.set(x.parent, x.start);
  }

  const reorders = new Map();
  for (const m of of('item.moved')) {
    const o = before.get(m.id);
    if (m.why !== REORDERED || o?.rel !== 'contained' || o.kind === 'transition') continue;
    const k = o.parent ?? '';
    if (!reorders.has(k)) reorders.set(k, new Map());
    reorders.get(k).set(m.id, m);
  }
  const linesNow = new Map();
  for (const x of after.values()) if (x.rel === 'contained' && x.kind !== 'transition') { const k = x.parent ?? ''; if (!linesNow.has(k)) linesNow.set(k, []); linesNow.get(k).push(x.id); }
  for (const k of [...lines.keys()].sort((x, y) => (x === '') - (y === ''))) {
    const S = [...lines.get(k)];
    const moving = reorders.get(k) ?? new Map();
    if (moving.size) {
      const was = new Set(S);
      const order = (linesNow.get(k) ?? []).filter((id) => was.has(id));
      const base = before.get(S[0]).start;
      const startOf = (id) => { let t = base; for (const x of S) { if (x === id) return t; t = t.add(before.get(x).duration); } return t; };
      const many = moving.size > MOST_DRAGS;
      const where = k ? `storyline at ${tc(base)}` : 'primary storyline';
      order.forEach((id, i) => {
        if (!moving.has(id)) return;
        const pred = i ? order[i - 1] : null;
        const o = before.get(id); const p = pred && before.get(pred);
        const from = many ? null : startOf(id); const predAt = many || !pred ? null : startOf(pred);
        S.splice(S.indexOf(id), 1);
        S.splice(pred ? S.indexOf(pred) + 1 : 0, 0, id);
        if (many) { used.add(moving.get(id)); return; }
        const now = startOf(id);
        early(now, `Move ${named(o)} to ${tc(now)}`, ['arrange'], [{
          do: `Drag ${named(o)}${o.sourceIn !== null ? ` (the one that opens on ${srcTc(o.sourceIn, o)} of its source)` : ''} at ${tc(from)} ${p ? `to just after ${named(p)} at ${tc(predAt)}` : `to the start of the ${where}`}, so it starts at ${tc(now)}.`,
          why: 'the new version plays it in another place in its storyline; clips that change places are moved first, while the rest of the timeline is as it was', check: `${named(o)} starts at ${tc(now)}`,
          panel: 'timeline', control: 'Drag in the timeline', at: now,
        }], moving.get(id));
      });
      if (many) unsupported.push({ step: 'item.moved', at: tc(base), text: `cut0 cannot turn this change into Final Cut steps: ${moving.size} clips change places in the ${where}, more than the ${MOST_DRAGS} drags cut0 gives. Before the other steps, put the clips of the ${where} in the new version's order.` });
    }
    S.forEach((id, i) => prevOf.set(id, i ? S[i - 1] : null));
  }

  for (const { t, piece, n, first } of cuts) {
    const second = first === n ? piece.p : n;
    const cut = first.end;
    const gap = Q.of(second.sourceIn).sub(src(first).out);
    const blade = (at) => ({
      do: `${goto(at)}, select the clip under it, and choose Trim > Blade (Command-B).`, why: `to cut ${named(first)} in two at ${tc(at)}`,
      check: `a new edit point shows at ${tc(at)}, with the same media on both sides`, panel: 'timeline', control: 'Trim > Blade', at,
    });
    inherit(t.id, piece.a.id);
    if (gap.toNumber() < NEAR) {
      edit(cut, `Cut ${named(first)} in two at ${tc(cut)}`, ['blade', 'timecode'], [blade(cut)], t, piece.a);
    } else {
      away(cut, `Take ${len(gap)} out of ${named(first)} at ${tc(cut)}`, ['blade', 'timecode', 'remove'], [
        blade(cut), blade(cut.add(gap)),
        { do: `Select the ${fr(gap)} piece between ${tc(cut)} and ${tc(cut.add(gap))} and choose Edit > Delete (Delete).`, why: `to take out the moment between ${srcTc(src(first).out, first)} and ${srcTc(second.sourceIn, second)} of its source, so two moments of the same shot meet`,
          check: `at ${tc(cut)} the clip jumps from ${srcTc(src(first).out, first)} to ${srcTc(second.sourceIn, second)} of its source`, panel: 'timeline', control: 'Edit > Delete', at: cut, technique: 'jump-cut' },
      ], t, piece.a);
    }
  }

  const gaps = new Map();
  for (const g of of('gap.added')) { const p = after.get(g.id); if (!p) continue; const k = frameKey(p.parent, p.start); if (!gaps.has(k)) gaps.set(k, []); gaps.get(k).push({ g, p }); }
  for (const r of of(/\.removed$/, MEDIA).filter((c) => mine(c, 'removed'))) {
    const o = before.get(r.id);
    if (!o || o.rel !== 'contained') continue;
    const w = wasAt(r.id);
    const hit = (gaps.get(frameKey(o.parent, w)) ?? []).find((x) => !used.has(x.g) && x.p.parent === o.parent && near(x.p.start, w) && near(x.p.duration, o.duration));
    if (!hit) continue;
    inherit(r.id, hit.g.id);
    away(w, `Replace ${named(o)} at ${tc(w)} with a gap`, ['remove'], [{
      do: `Select ${named(o)} at ${tc(w)} and choose Edit > Replace with Gap (Shift-Delete).`, why: 'to take the clip out without moving what comes after it or the clips connected to it',
      check: `a ${len(o.duration)} gap is at ${tc(w)} and the clips after it have not moved`, panel: 'timeline', control: 'Edit > Replace with Gap', at: w,
    }], r, hit.g, ...(markersOn.get(r.id) ?? []));
  }
  const newGaps = new Map(of('gap.added').map((g) => [g.id, g]));
  for (const m of of('item.moved')) {
    const o = before.get(m.id); const n = after.get(m.id);
    if (!o || !n || o.rel !== 'contained' || n.rel !== 'connected' || n.lane !== 1) continue;
    const g = newGaps.get(n.parent); const p = g && after.get(g.id);
    if (!p || used.has(g) || !near(p.start, n.start) || !near(p.duration, o.duration) || !near(wasAt(m.id), n.start)) continue;
    edit(n.start, `Lift ${named(o)} out of the storyline at ${tc(n.start)}`, ['arrange'], [{
      do: `Select ${named(o)} at ${tc(n.start)} and choose Edit > Lift from Storyline (Option-Command-Up Arrow).`, why: 'to keep the clip where it plays, connected above the storyline, with a gap in its place',
      check: `the clip is connected above a gap at ${tc(n.start)}`, panel: 'timeline', control: 'Edit > Lift from Storyline', at: n.start,
    }], m, g);
  }

  const trims = of(/\.trimmed$/, MEDIA).map((c) => ({ c, o: before.get(c.id), n: after.get(c.id) })).filter((x) => x.o && x.n && x.o.sourceIn !== null && x.n.rel === 'contained');
  const trimAt = new Map(trims.map((y) => [frameKey(y.n.parent, y.n.start), y]));
  const itemAt = new Map([...after.values()].filter((z) => z.rel === 'contained' && z.kind !== 'transition').map((z) => [frameKey(z.parent, z.start), z]));
  for (const x of trims) {
    if (used.has(x.c) || !near(x.o.sourceIn, x.n.sourceIn)) continue;
    const d = x.n.duration.sub(x.o.duration);
    const fits = (y) => y && !used.has(y.c) && y !== x && y.n.parent === x.n.parent && near(src(y.o).out, src(y.n).out) && near(y.n.sourceIn.sub(y.o.sourceIn), d);
    const y = trimAt.get(frameKey(x.n.parent, x.n.end));
    if (fits(y)) {
      const from = x.n.end.sub(d);
      edit(x.n.end, `Roll the edit point at ${tc(from)} to ${tc(x.n.end)}`, ['roll', 'trim'], [{
        do: `Press T for the Trim tool, click the edit point at ${tc(from)} so both sides are selected, move the playhead to ${tc(x.n.end)}, and choose Trim > Extend Edit (Shift-X).`,
        why: `to move the cut ${fr(d)} ${d.n > 0n ? 'later' : 'earlier'} without changing the length of the timeline`,
        check: `the edit point is at ${tc(x.n.end)} and the timeline is as long as before`, panel: 'timeline', control: 'Trim > Extend Edit', at: x.n.end,
      }], x.c, y.c);
      continue;
    }
    const mid = itemAt.get(frameKey(x.n.parent, x.n.end));
    const z = mid && before.has(mid.id) && trimAt.get(frameKey(x.n.parent, mid.end));
    if (fits(z) && near(z.n.start, mid.end) && near(mid.start.sub(before.get(mid.id).start), d)) {
      edit(mid.start, `Slide ${named(mid)} ${fr(d)} ${d.n > 0n ? 'later' : 'earlier'}`, ['slide'], [{
        do: `Press T for the Trim tool and Option-drag ${named(mid)} at ${tc(mid.start.sub(d))} ${d.n > 0n ? 'right' : 'left'} until it starts at ${tc(mid.start)}.`,
        why: 'to move the clip along the timeline while the clips on each side give or take the frames',
        check: `the clip starts at ${tc(mid.start)}, keeps its frames, and the timeline is as long as before`, panel: 'timeline', control: 'Trim tool (Option-drag)', at: mid.start,
      }], x.c, z.c);
    }
  }

  for (const c of of('parameter.changed').filter((x) => /retim/i.test(x.effect ?? ''))) {
    const n = after.get(c.id);
    if (!n || library) { cannot(c, `the speed of ${n ? named(n) : 'an item'} at ${c.tc}${library ? ': cut0 does not read the speed of a clip from a library read' : ''}`); continue; }
    const trimmed = others(c).find((x) => /\.trimmed$/.test(x.step) && before.get(x.id) && near(before.get(x.id).sourceIn, n.sourceIn));
    const go = goto(n.start);
    const done = (list, label, pages) => edit(n.start, label, pages, list, c, ...(trimmed ? [trimmed] : []));
    const to = c.to;
    if (c.param === 'Speed') {
      const speeds = to === 'default' ? [100] : 'values' in to ? to.values : [to.value];
      const times = to === 'default' || !('times' in to) ? [0] : to.times;
      const rate = (v) => `with Ripple selected, set Rate to ${Math.abs(v)}%, and press Return`;
      if (speeds.length === 1 && speeds[0] === -100) {
        done([{ do: `${go}, select the clip, then click the Retime pop-up menu below the viewer and choose Reverse Clip.`, why: 'to play the clip backwards', check: 'the clip plays backwards; its retime bar shows the reverse', panel: 'Retime pop-up', control: 'Retime > Reverse Clip', at: n.start }],
          `Reverse ${named(n)}`, ['reverse']);
      } else if (speeds.length === 1) {
        const v = speeds[0];
        done([{ do: `${go}, select the clip, then click the Retime pop-up menu below the viewer, choose Custom, select ${v < 0 ? 'Reverse' : 'Forward'} as the direction, ${rate(v)}.`,
          why: v < 0 ? `to play the clip backwards at ${-v}%` : v < 100 ? 'to slow the action down' : v > 100 ? 'to speed the action up' : 'to play the clip at normal speed',
          check: `the clip plays ${v < 0 ? 'backwards ' : ''}at ${Math.abs(v)}% and is ${len(n.duration)} long`, panel: 'Retime pop-up', control: 'Retime > Custom', value: `${v}%`, at: n.start, technique: v > 0 && v < 100 ? 'slow-motion' : undefined }],
        v < 0 ? `Reverse ${named(n)} at ${-v}%` : `Play ${named(n)} at ${v}%`, v < 0 ? ['speed', 'reverse'] : ['speed']);
      } else if (speeds.length === 3 && speeds[1] === 0 && speeds[0] === 100 && speeds[2] === 100) {
        const at = n.start.add(seconds(times[1]));
        const held = seconds(times[2]).sub(seconds(times[1]));
        done([{ do: `${goto(at)}, select the clip, then click the Retime pop-up menu below the viewer and choose Hold (Shift-H). In the retime editor, drag the end of the hold until it is ${len(held)} long.`,
          why: 'to stop the action on one frame', check: `the picture holds still from ${tc(at)} for ${fr(held)}`, panel: 'Retime pop-up', control: 'Retime > Hold', at, technique: 'freeze-frame' }],
        `Hold ${named(n)} at ${tc(at)}`, ['hold']);
      } else {
        const list = [{ do: `${go}, select the clip, and choose Show Retime Editor from the Retime pop-up menu below the viewer (Command-R).`, why: 'to see the clip\'s speed segments', check: 'the retime editor shows above the clip', panel: 'Retime pop-up', control: 'Retime > Show Retime Editor', at: n.start }];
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
        done(list, `Change the speed within ${named(n)}`, ['ramp', 'speedTransitions', 'speed']);
      }
    } else if (c.param === 'Preserve Pitch') {
      done([{ do: `${go}, select the clip, and choose Preserve Pitch from the Retime pop-up menu below the viewer.`, why: to === 'default' ? 'so the sound keeps its pitch at the new speed' : 'so the pitch of the sound follows the speed', check: `Preserve Pitch is ${to === 'default' ? 'on' : 'off'} in the Retime pop-up menu`, panel: 'Retime pop-up', control: 'Retime > Preserve Pitch', at: n.start }],
      `Set Preserve Pitch on ${named(n)}`, ['speed']);
    } else if (c.param === 'Frame Sampling') samplingStep(c, n, to === 'default' ? 'floor' : to.value, done);
    else cannot(c, `the retime setting ${c.param} of the clip at ${tc(n.start)} (${JSON.stringify(c.from)} to ${JSON.stringify(to)})`);
  }
  function samplingStep(c, n, value, done) {
    const name = SAMPLING[value];
    done([{ do: name ? `Select ${named(n)} at ${tc(n.start)}; in the Video inspector (Command-4), under Rate Conform, choose ${name} from the Frame Sampling pop-up menu.`
      : `Select ${named(n)} at ${tc(n.start)} and open the Video inspector (Command-4). ${NOT_COVERED} which of its Frame Sampling choices FCPXML writes as ${value}.`,
    why: 'to set how frames are made when the clip\'s rate differs from the project\'s', check: name ? `Frame Sampling reads ${name}` : `Frame Sampling is the choice FCPXML writes as ${value}`,
    panel: 'Video inspector', control: 'Video inspector > Rate Conform > Frame Sampling', ...(name ? { value: name } : {}), at: n.start }], `Set the frame sampling of ${named(n)}`, ['conform']);
  }

  for (const c of of('audio.splitChanged')) {
    const n = after.get(c.id);
    if (!n) { cannot(c, `a split edit at ${c.tc}`); continue; }
    const from = c.from ?? { lead: 0, trail: 0 }; const to = c.to ?? { lead: 0, trail: 0 };
    const list = [{ do: `Select ${named(n)} at ${tc(n.start)} and choose Clip > Expand Audio (Control-S).`, why: 'to show the sound apart from the picture, so its edges can move on their own', check: 'the clip\'s sound shows below its picture', panel: 'timeline', control: 'Clip > Expand Audio', at: n.start }];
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
    edit(n.start, `Split the sound of ${named(n)} from its picture`, ['split'], list, c);
  }

  for (const c of of('effect.added', new Set(['transition']))) {
    const n = after.get(c.id);
    const gone = others(c).filter((x) => x.step === 'effect.removed');
    edit(n.start, `Change the transition at ${tc(n.start)} to ${plain(n, c.effect, 'transition')}`, ['transition'], [{
      do: `Open the Transitions browser (Control-Command-5), find ${shown(n, c.effect, 'transition')}, and drag it onto the transition at ${tc(n.start)}: it replaces it.`, why: `to join the two shots with ${plain(n, c.effect, 'transition')}`,
      check: `the transition at ${tc(n.start)} is ${plain(n, c.effect, 'transition')}`, panel: 'Transitions browser', control: 'Transitions browser', value: ownEffect(n, c.effect) ? undefined : c.effect, at: n.start, technique: transitionTechnique(c.effect, n),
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

  for (const c of changes) {
    if (used.has(c)) continue;
    const kind = c.kind;
    const verb = c.step.slice(c.step.indexOf('.') + 1);
    const own = c.step.startsWith(`${kind}.`);
    const n = after.get(c.id); const o = before.get(c.id);
    if ((n ?? o)?.kind === 'caption') { cannot(c, `${c.step} on a caption${c.tc ? ` at ${c.tc}` : ''}: cut0 does not turn caption changes into steps`); continue; }
    if (MARKS[kind]) { markerStep(c, verb); continue; }
    if (own && verb === 'added' && n) { addedStep(c, n); continue; }
    if (own && verb === 'removed' && o) { removedStep(c, o); continue; }
    if (!n) { cannot(c, `${c.step} on a ${kind ?? 'item'}${c.tc ? ` at ${c.tc}` : ''}`); continue; }
    if (c.step === 'unread.changed') { cannot(c, `${UNREAD[c.part] ?? c.part} of the ${n.kind} at ${tc(n.start)}, which cut0 does not read: match it to the new version`); continue; }
    if (verb === 'replaced') { replacedStep(c, n); continue; }
    if (verb === 'trimmed' || verb === 'resized' || (verb === 'changed' && kind === 'transition')) { lengthStep(c, o, n); continue; }
    if (verb === 'slipped') { slipStep(c, n); continue; }
    if (c.step === 'item.moved') { moveStep(c, o, n); continue; }
    if (c.step === 'clip.disabled' || c.step === 'clip.enabled') {
      const on = c.step === 'clip.enabled';
      edit(n.start, `${on ? 'Enable' : 'Disable'} ${named(n)} at ${tc(n.start)}`, ['disable'], [{ do: `Select ${named(n)} at ${tc(n.start)} and choose Clip > ${on ? 'Enable' : 'Disable'} (V).`, why: on ? 'to see and hear the clip again' : 'to keep the clip in place without seeing or hearing it',
        check: on ? 'the clip shows in colour and plays' : 'the clip is dimmed and does not play', panel: 'timeline', control: `Clip > ${on ? 'Enable' : 'Disable'}`, at: n.start }], c);
      continue;
    }
    if (c.step === 'role.changed') { roleStep(c, n); continue; }
    if (c.step === 'volume.changed') { volumeStep(c, n); continue; }
    if (c.step === 'audio.fadeChanged') { fadeStep(c, n); continue; }
    if (c.step === 'title.textChanged') {
      edit(n.start, `Change the text of the title at ${tc(n.start)}`, ['title'], [{ do: `Select the title at ${tc(n.start)} and change its text in the viewer or in the Text inspector (cut0 does not read title text).`, why: 'the new version has other words in this title',
        check: 'the title shows the new words', panel: 'Text inspector', control: 'Text inspector', at: n.start }], c);
      continue;
    }
    if (c.step === 'template.changed') { replacedStep(c, n); continue; }
    if (c.step === 'clip.sourceChanged') { replacedStep(c, n); continue; }
    if (c.step === 'conform.changed') {
      const v = SPATIAL[c.to];
      if (!v) { cannot(c, `the spatial conform of the clip at ${tc(n.start)} (${JSON.stringify(c.from)} to ${JSON.stringify(c.to)})`); continue; }
      edit(n.start, `Set ${named(n)} to ${v}`, ['conform'], [{ do: `Select ${named(n)} at ${tc(n.start)}; in the Video inspector (Command-4), under Spatial Conform, choose ${v} from the Type pop-up menu.`, why: 'to set how the clip fills the frame',
        check: `Spatial Conform Type reads ${v}`, panel: 'Video inspector', control: 'Video inspector > Spatial Conform > Type', value: v, at: n.start }], c);
      continue;
    }
    if (c.step === 'rateConform.changed') {
      if ([c.from, c.to].some((x) => Array.isArray(x) && x.includes('scaled'))) { cannot(c, `the rate conform of the clip at ${tc(n.start)}: ${SCALED}`); continue; }
      const v = Array.isArray(c.to) && c.to.length === 1 && /^[a-z-]+$/.test(c.to[0]) ? c.to[0] : c.to === null ? 'floor' : null;
      if (!v) { cannot(c, `the rate conform of the clip at ${tc(n.start)} (${JSON.stringify(c.from)} to ${JSON.stringify(c.to)})`); continue; }
      samplingStep(c, n, v, (list, label, pages) => edit(n.start, label, pages, list, c));
      continue;
    }
    if (c.step === 'effect.added' || c.step === 'effect.removed') { effectStep(c, o, n, c.step === 'effect.added'); continue; }
    if (c.step === 'parameter.changed') { paramStep(c, n); continue; }
    cannot(c, `${c.step} on a ${kind ?? 'item'} at ${tc(n.start)}`);
  }

  // The source range of a clip to add, by its first and last frame of the source: the guide does
  // not say whether the end O sets takes in the frame under the playhead, so the steps name the
  function markStep(n, why) {
    const own = n.sourceRate ?? R;
    const span = n.sourceOut.sub(n.sourceIn);
    const frames = nearestFrame(span, own);
    const last = onGrid(nearestFrame(n.sourceIn, own) + (frames > 1n ? frames : 1n) - 1n, own);
    const long = own.eq(R) ? `, ${len(span)} long` : '';
    return { do: `In the browser, select ${named(n)} and mark the range that starts on frame ${srcTc(n.sourceIn, n)} and ends with frame ${srcTc(last, n)} of its source${long}: press I on its first frame, then O to end the range with its last frame.`, why,
      check: `the range runs from ${srcTc(n.sourceIn, n)} through ${srcTc(last, n)}${long}`, panel: 'browser', control: 'Mark > Set Range Start, Mark > Set Range End', at: n.start };
  }
  function addedStep(c, n) {
    const t = n.start; const d = n.duration;
    if (MEDIA.has(n.kind)) {
      if (n.sourceIn === null) { cannot(c, `a new ${n.kind} at ${tc(t)} whose source range is not known`); return; }
      if (scaled(n)) { cannot(c, `a new ${n.kind} at ${tc(t)}: ${SCALED}`); return; }
      const span = n.sourceOut.sub(n.sourceIn);
      const parent = n.parent ? after.get(n.parent) : null;
      let cmd;
      let pages;
      if (n.rel === 'connected') {
        const lane = n.lane === 1 ? '' : n.lane > 1 ? ` Then drag it up to lane ${n.lane}.` : ` Then drag it below the primary storyline, to lane ${n.lane}.`;
        cmd = { do: `${goto(t)}, then choose Edit > Connect to Primary Storyline (Q).${lane}`, why: 'to place the clip over the storyline at this time', check: `the clip is connected at ${tc(t)}, ${len(span)} long`, control: 'Edit > Connect to Primary Storyline' };
        pages = ['range', 'connect', 'timecode'];
      } else if (!parent && !(lastOld.get(n.parent)?.cmp(t) > 0)) {
        cmd = { do: 'Choose Edit > Append to Storyline (E).', why: 'to add the clip at the end of the storyline', check: `the clip is at ${tc(t)}, ${len(span)} long, at the end of the storyline`, control: 'Edit > Append to Storyline' };
        pages = ['range', 'append'];
      } else {
        cmd = { do: `${goto(t)}${parent ? `, select the storyline at ${tc(parent.start)}` : ''}, then choose Edit > Insert (W).`, why: 'to add the clip here and move what comes after it later', check: `the clip is at ${tc(t)}, ${len(span)} long, and what was there now starts ${fr(span)} later`, control: 'Edit > Insert' };
        pages = ['range', 'insert', 'timecode'];
      }
      edit(t, `Add ${named(n)} at ${tc(t)}`, pages, [markStep(n, 'to pick the part of the source the new version uses'), { ...cmd, panel: 'timeline', at: t }], c);
      return;
    }
    if (n.kind === 'title' || n.kind === 'generator') {
      const tpl = n.item?.template ?? c.template ?? null;
      const what = n.kind === 'title' ? 'title template' : 'generator';
      const mine = !tpl || n.item?._ownTemplate;
      const basic = mine ? null : { 'Basic Title': ['Edit > Connect Title > Basic Title', 'Control-T'], 'Basic Lower Third': ['Edit > Connect Title > Basic Lower Third', 'Control-Shift-T'] }[tpl];
      const add = n.kind === 'title' && basic
        ? { do: `${goto(t)}, select the clip under it, then choose ${basic[0]} (${basic[1]}) and type the title's text (cut0 does not read title text).`, control: basic[0], panel: 'timeline' }
        : { do: `Open the Titles and Generators sidebar (Option-Command-1), find ${mine ? `the ${what} of your own the new version uses (cut0 does not show its name)` : `"${tpl}"`}, and drag it above the clip at ${tc(t)}${n.kind === 'title' ? '; then type the title\'s text (cut0 does not read title text)' : ''}.`,
          control: 'Titles and Generators sidebar', value: mine ? undefined : tpl, panel: 'Titles and Generators sidebar' };
      edit(t, `Add ${n.kind === 'title' ? 'a title' : 'a generator'} at ${tc(t)}`, ['title', 'trim'], [
        { ...add, why: n.kind === 'title' ? 'to put words on screen here' : 'to add the generator here', check: `${mine ? `the ${n.kind}` : `"${tpl}"`} is at ${tc(t)}`, at: t, technique: n.kind === 'title' ? 'title-card' : undefined },
        { do: `Select it, choose Modify > Change Duration (Control-D), type ${typed(d)}, and press Return.`, why: 'to give it the new version\'s length', check: `it is ${len(d)} long`, panel: 'timeline', control: 'Modify > Change Duration', value: len(d), at: t },
      ], c);
      return;
    }
    if (n.kind === 'gap') {
      edit(t, `Add a gap at ${tc(t)}`, ['insert', 'trim', 'timecode'], [
        { do: `${goto(t)}, then choose Edit > Insert Generator > Gap (Option-W).`, why: 'to leave room with nothing in it', check: `a gap starts at ${tc(t)}`, panel: 'timeline', control: 'Edit > Insert Generator > Gap', at: t },
        { do: `Select the gap, choose Modify > Change Duration (Control-D), type ${typed(d)}, and press Return.`, why: 'to give it the new version\'s length', check: `the gap is ${len(d)} long`, panel: 'timeline', control: 'Modify > Change Duration', value: len(d), at: t },
      ], c);
      return;
    }
    if (n.kind === 'transition') {
      const name = n.item?.effects?.[0]?.name ?? c.effects?.[0] ?? null;
      const mine = name && ownEffect(n, name);
      const add = /^cross dissolve$/i.test(name ?? '')
        ? { do: `Click the edit point at ${tc(t)}, then choose Edit > Add Cross Dissolve (Command-T).`, control: 'Edit > Add Cross Dissolve', panel: 'timeline' }
        : { do: `Open the Transitions browser (Control-Command-5), find ${name ? shown(n, name, 'transition') : 'the transition'}, and drag it to the edit point at ${tc(t)}.`, control: 'Transitions browser', value: name && !mine ? name : undefined, panel: 'Transitions browser' };
      const settings = (n.item?.effects?.[0]?.params ?? []).filter((p) => 'value' in p).map((p) => ({
        do: `In the Transition inspector, set ${p.param} to ${p.value} (the value as cut0 read it; how Final Cut shows it is not documented).`, why: 'to match the new version\'s setting',
        check: `${p.param} reads ${p.value}`, panel: 'Transition inspector', control: `Transition inspector > ${plain(n, name, 'transition')} > ${p.param}`, value: p.value, at: t,
      }));
      edit(t, `Add ${name ? `a ${plain(n, name, 'transition')}` : 'a transition'} at ${tc(t)}`, ['transition', 'transitionTime'], [
        { ...add, why: n.edge ? `to ${n.edge === 'start' ? 'open' : 'close'} the film with a transition` : 'to join the two shots gradually', check: `a transition covers the edit point at ${tc(t)}`, at: t, technique: transitionTechnique(name, n) },
        { do: `Select the transition, choose Modify > Change Duration (Control-D), type ${typed(d)}, and press Return.`, why: 'to give it the new version\'s length', check: `the transition is ${len(d)} long`, panel: 'timeline', control: 'Modify > Change Duration', value: len(d), at: t },
        ...settings,
      ], c);
      return;
    }
    if (n.kind === 'storyline') {
      edit(t, `Make a storyline at ${tc(t)}`, ['storyline'], [{ do: `Select the connected clips that start at ${tc(t)} and choose Clip > Create Storyline (Command-G).`, why: 'to keep the connected clips together in one storyline', check: `a gray border holds the clips from ${tc(t)}`, panel: 'timeline', control: 'Clip > Create Storyline', at: t }], c);
      return;
    }
    cannot(c, `a new ${n.kind} at ${tc(t)}`);
  }

  function removedStep(c, o) {
    const w = wasAt(c.id);
    if (o.kind === 'transition') {
      away(w, `Remove the transition at ${tc(w)}`, ['transitionDelete'], [{ do: `Select the transition at ${tc(w)} and press Delete.`, why: o.edge ? `to ${o.edge === 'start' ? 'open' : 'close'} with no transition` : 'to cut straight from one shot to the next',
        check: o.edge ? `no transition is at ${tc(w)}` : `the shots meet at ${tc(w)} with no transition`, panel: 'timeline', control: 'Delete', at: w, technique: o.edge ? undefined : 'hard-cut' }], c);
      return;
    }
    if (o.kind === 'storyline') {
      const kept = (kidsOf.get(c.id) ?? []).some((x) => after.has(x.id));
      away(w, `Break apart the storyline at ${tc(w)}`, kept ? ['storyline'] : ['remove'], [kept
        ? { do: `Select the storyline at ${tc(w)} by its gray border and choose Clip > Break Apart Clip Items (Shift-Command-G).`, why: 'to keep its clips as connected clips of their own', check: 'the clips are connected one by one', panel: 'timeline', control: 'Clip > Break Apart Clip Items', at: w }
        : { do: `Select the storyline at ${tc(w)} by its gray border and press Delete.`, why: 'the new version has nothing there', check: `nothing is connected at ${tc(w)}`, panel: 'timeline', control: 'Delete', at: w }], c, ...(kept ? [] : goneWith(c.id)));
      return;
    }
    const what = MEDIA.has(o.kind) ? named(o) : `the ${o.kind}`;
    const ripples = o.rel === 'contained' && !o.parent;
    const closes = ripples ? `what came after it now starts at ${tc(w)}, ${fr(o.duration)} earlier` : `${what} at ${tc(w)} is gone`;
    if (graved.has(c.id)) {
      away(w, `Delete ${what} at ${tc(w)} and keep the clips connected to it`, ['connect', 'remove'], [{
        do: `While pressing and holding the Grave Accent (\`) key, select ${what} at ${tc(w)} and press Delete (or press Option-Command-Delete).`, why: 'the new version does without it, but keeps the clips connected to it',
        check: `${closes}, and the clips that were connected to it stay where they were`, panel: 'timeline', control: 'Grave Accent (`) and Delete', at: w,
      }], c, ...(markersOn.get(c.id) ?? []));
      return;
    }
    const gone = goneWith(c.id);
    const also = (kidsOf.get(c.id) ?? []).some((x) => x.rel === 'connected') ? ', and the clips connected to it are gone' : '';
    if (ripples) {
      away(w, `Delete ${what} at ${tc(w)}`, ['remove'], [{ do: `Select ${what} at ${tc(w)} and choose Edit > Delete (Delete).`, why: 'the new version does without it', check: `${closes}${also}`, panel: 'timeline', control: 'Edit > Delete', at: w }], c, ...gone);
    } else {
      away(w, `Delete ${what} at ${tc(w)}`, ['remove'], [{ do: `Select ${what} at ${tc(w)} and press Delete.`, why: 'the new version does without it', check: `${closes}${also}`, panel: 'timeline', control: 'Delete', at: w }], c, ...gone);
    }
  }

  function replacedStep(c, n) {
    const extra = others(c);
    const slip = extra.find((x) => x.step === 'clip.slipped');
    if (c.step === 'clip.replaced' && slip && extra.length === 1) { slipStep(slip, n, c); return; }
    if (n.kind === 'title' || n.kind === 'generator') {
      const tpl = n.item?.template ?? null;
      const mine = !tpl || n.item?._ownTemplate;
      const what = n.kind === 'title' ? 'title template' : 'generator';
      edit(n.start, `Change the ${n.kind} at ${tc(n.start)} to ${mine ? `a ${what} of your own` : `"${tpl}"`}`, ['remove', 'title'], [
        { do: `Select the ${n.kind} at ${tc(n.start)} and press Delete.`, why: `the new version uses another ${what} here`, check: `no ${n.kind} is at ${tc(n.start)}`, panel: 'timeline', control: 'Delete', at: n.start },
        { do: `Open the Titles and Generators sidebar (Option-Command-1), find ${mine ? `the ${what} of your own the new version uses (cut0 does not show its name)` : `"${tpl}"`}, and drag it above the clip at ${tc(n.start)}${n.kind === 'title' ? '; then type the title\'s text (cut0 does not read title text)' : ''}.`, why: 'to put the new template in its place',
          check: `${mine ? `the ${n.kind}` : `"${tpl}"`} is at ${tc(n.start)}`, panel: 'Titles and Generators sidebar', control: 'Titles and Generators sidebar', value: mine ? undefined : tpl, at: n.start, technique: n.kind === 'title' ? 'title-card' : undefined },
      ], c, ...extra.filter((x) => ['template.changed', 'title.textChanged'].includes(x.step)));
      return;
    }
    if (n.sourceIn === null) { cannot(c, `a replaced ${n.kind} at ${tc(n.start)} whose source range is not known`); return; }
    if (scaled(n)) { cannot(c, `a replaced ${n.kind} at ${tc(n.start)}: ${SCALED}`); return; }
    // Replace gives the clip the length of the range marked, so its trim and new source are made by it.
    const span = n.sourceOut.sub(n.sourceIn);
    edit(n.start, `Replace the clip at ${tc(n.start)}`, ['replace', 'range'], [
      markStep(n, 'to pick the part of the source that goes in its place'),
      { do: `Drag it onto the clip at ${tc(n.start)} and choose Replace (or select the clip and press Shift-R).`, why: 'to swap the clip for the range marked, at the range\'s length', check: `${named(n)} is at ${tc(n.start)}, ${len(span)} long`, panel: 'timeline', control: 'Replace', at: n.start },
    ], c, ...extra.filter((x) => ['clip.trimmed', 'clip.slipped', 'clip.sourceChanged'].includes(x.step)));
  }

  function lengthStep(c, o, n) {
    if (MEDIA.has(n.kind) && o && o.sourceIn !== null && n.sourceIn !== null) {
      if (o.item.retimed || n.item.retimed) { cannot(c, `a trim of the retimed clip at ${tc(n.start)}, from ${JSON.stringify(c.from)} to ${JSON.stringify(c.to)} in seconds of its source: cut0 does not work out the timeline frames of a trim through a speed change`); return; }
      if (scaled(n)) { cannot(c, `a trim of the clip at ${tc(n.start)}: ${SCALED}`); return; }
      const list = [];
      const moves = [];
      const dIn = n.sourceIn.sub(o.sourceIn);
      const connected = n.rel === 'connected' && o.rel === 'connected';
      const from = connected ? n.start.sub(dIn) : n.start;
      if (connected) {
        const mv = others(c).find((x) => x.step === 'item.moved');
        const was = connectedWas(o);
        if (mv) moves.push(mv);
        if (mv || !near(was, from)) list.push(...moveList(mv ?? c, o, n, from));
      }
      if (!near(dIn, 0)) {
        list.push(dIn.n > 0n
          ? { do: `${goto(connected ? n.start : n.start.add(dIn))} (the frame that now opens the clip), select the clip, and choose Trim > Trim Start (Option-[).`, why: `to start the clip ${fr(dIn)} later in its source, at ${srcTc(n.sourceIn, n)}`,
            check: `the clip starts at ${tc(n.start)} with ${srcTc(n.sourceIn, n)} of its source`, panel: 'timeline', control: 'Trim > Trim Start', at: connected ? n.start : n.start.add(dIn) }
          : { do: `Click the start of the clip at ${tc(from)} (the edge highlights), type -${typed(dIn.mul(-1))} (${fr(dIn.mul(-1))}), and press Return.`, why: `to start the clip ${fr(dIn.mul(-1))} earlier in its source, at ${srcTc(n.sourceIn, n)}`,
            check: `the clip starts${connected ? ` at ${tc(n.start)}` : ''} with ${srcTc(n.sourceIn, n)} of its source`, panel: 'timeline', control: 'Clip edge, then + or - and a duration', at: from });
      }
      const outO = o.sourceIn.add(o.duration); const outN = n.sourceIn.add(n.duration);
      const dOut = outN.sub(outO);
      if (!near(dOut, 0)) {
        const edge = n.start.add(o.duration.sub(dIn));
        list.push(dOut.n < 0n
          ? { do: `${goto(n.end)}, select the clip, and choose Trim > Trim End (Option-]).`, why: `to end the clip ${fr(dOut.mul(-1))} sooner`, check: `the clip ends at ${tc(n.end)}, ${len(n.duration)} long`, panel: 'timeline', control: 'Trim > Trim End', at: n.end }
          : { do: `Click the end of the clip at ${tc(edge)} (the edge highlights), type +${typed(dOut)} (${fr(dOut)}), and press Return.`, why: `to let the clip run ${fr(dOut)} longer`, check: `the clip ends at ${tc(n.end)}, ${len(n.duration)} long`, panel: 'timeline', control: 'Clip edge, then + or - and a duration', at: edge });
      }
      if (list.length) edit(n.start, `Trim ${named(n)} at ${tc(n.start)}`, ['trim', 'timecode', ...(moves.length ? ['arrange'] : [])], list, c, ...moves);
      else used.add(c);
      return;
    }
    const what = n.kind === 'transition' ? 'the transition' : `the ${n.kind}`;
    edit(n.start, `Make ${what} at ${tc(n.start)} ${len(n.duration)} long`, [n.kind === 'transition' ? 'transitionTime' : 'trim'], [{
      do: `Select ${what} at ${tc(n.start)}, choose Modify > Change Duration (Control-D), type ${typed(n.duration)}, and press Return.`, why: 'to give it the new version\'s length',
      check: `${what} is ${len(n.duration)} long`, panel: 'timeline', control: 'Modify > Change Duration', value: len(n.duration), at: n.start,
    }], c);
  }

  function slipStep(c, n, ...also) {
    const s = n.sourceIn ?? null;
    if (s === null) { cannot(c, `a slip at ${tc(n.start)} whose source is not known`); return; }
    if (scaled(n)) { cannot(c, `a slip of the clip at ${tc(n.start)}: ${SCALED}`); return; }
    edit(n.start, `Slip ${named(n)} at ${tc(n.start)}`, ['slip'], [{
      do: `Press T for the Trim tool and drag inside ${named(n)} at ${tc(n.start)} until the first frame is ${srcTc(s, n)} of its source (Comma and Period move it a frame at a time).`,
      why: 'to show another part of the source without moving or resizing the clip', check: `the clip still starts at ${tc(n.start)} and is ${len(n.duration)} long, opening on ${srcTc(s, n)} of its source`,
      panel: 'timeline', control: 'Trim tool', at: n.start,
    }], c, ...also);
  }

  function moveList(c, o, n, to = n.start) {
    const what = n.kind === 'clip' ? 'clip' : n.kind;
    const parent = n.parent ? after.get(n.parent) : null;
    const onto = parent ? `${named(parent)} at ${tc(parent.start)}` : 'the primary storyline';
    if (o && o.rel === 'connected' && n.rel === 'connected') {
      const was = connectedWas(o);
      if (o.lane === n.lane && heir(o.parent, n.parent) && near(to, was)) return [];
      if (c.why === SLID || (o.parent === n.parent && o.lane === n.lane)) {
        const d = to.sub(was);
        return near(d, 0) ? [] : [{
          do: `Select the connected ${what} at ${tc(was)}, type ${d.n < 0n ? '-' : '+'}${typed(d.n < 0n ? d.mul(-1) : d)} (${fr(d.n < 0n ? d.mul(-1) : d)}), and press Return.`,
          why: 'to play it at another moment over the same clip', check: `it starts at ${tc(to)}`, panel: 'timeline', control: 'Plus or Minus and a duration', at: to,
        }];
      }
      return [{
        do: `Drag the connected ${what} at ${tc(was)}${o.lane !== n.lane ? ` in lane ${o.lane}` : ''} to ${tc(to)} in lane ${n.lane}, so it connects to ${onto}.`,
        why: 'the new version plays it here, over another clip', check: `${named(n)} starts at ${tc(to)} in lane ${n.lane}, connected to ${onto}`,
        panel: 'timeline', control: 'Drag in the timeline', at: to,
      }];
    }
    const was = fromOf(o, n);
    const it = o ?? n;
    const here = `${named(it)}${it.sourceIn !== null ? ` (the one that opens on ${srcTc(it.sourceIn, it)} of its source)` : ''} at ${tc(was)}`;
    if (n.rel === 'connected') {
      return [
        { do: `Drag ${here} ${n.lane > 0 ? 'up' : 'down'} out of its storyline, into lane ${n.lane}.`, why: 'the new version plays it over the storyline, not in it', check: 'the clips that came after it in the storyline close up behind it', panel: 'timeline', control: 'Drag in the timeline', at: was },
        { do: `Drag it to ${tc(to)} in lane ${n.lane}, so it connects to ${onto}.`, why: 'the new version plays it here', check: `${named(n)} starts at ${tc(to)} in lane ${n.lane}, connected to ${onto}`, panel: 'timeline', control: 'Drag in the timeline', at: to },
      ];
    }
    const prev = n.prev ? after.get(n.prev) : null;
    return [{
      do: `Drag ${here} ${prev ? `to just after ${named(prev)} at ${tc(prev.start)}` : `to the start of the ${n.parent ? `storyline at ${tc(parent.start)}` : 'primary storyline'}`}, so it starts at ${tc(to)}.`,
      why: 'the new version plays it here', check: `${named(n)} starts at ${tc(to)}`, panel: 'timeline', control: 'Drag in the timeline', at: to,
    }];
  }
  function moveStep(c, o, n) {
    if (o && o.rel === 'connected' && n.rel === 'contained' && !n.parent) {
      edit(n.start, `Put ${named(n)} into the storyline at ${tc(n.start)}`, ['arrange'], [{
        do: `Select the connected ${named(n)} and choose Edit > Overwrite to Primary Storyline (Option-Command-Down Arrow).`, why: 'to make it part of the primary storyline where it plays',
        check: `the clip is in the primary storyline at ${tc(n.start)}`, panel: 'timeline', control: 'Edit > Overwrite to Primary Storyline', at: n.start,
      }], c);
      return;
    }
    const connected = o && o.rel === 'connected' && n.rel === 'connected';
    const trim = connected && others(c).find((x) => /\.trimmed$/.test(x.step));
    if (trim) { lengthStep(trim, o, n); return; }
    const list = moveList(c, o, n);
    if (!list.length) { used.add(c); return; }
    const from = fromOf(o, n);
    edit(from.cmp(n.start) < 0 ? from : n.start, connected ? `Move the connected ${n.kind === 'clip' ? 'clip' : n.kind} at ${tc(from)} to ${tc(n.start)}` : `Move ${named(n)} to ${tc(n.start)}`, ['arrange'], list, c);
  }

  function roleStep(c, n) {
    const had = new Set(c.from ?? []);
    const list = (c.to ?? []).filter((r) => !had.has(r)).map((r) => {
      const [name, side] = ROLE_NAMES[r] ?? [`${r} (a role of your own; cut0 does not read its name)`, null];
      const menu = side === 'video' ? 'Modify > Assign Video Roles' : 'Modify > Assign Audio Roles';
      return { do: `Select ${named(n)} at ${tc(n.start)} and choose ${menu} > ${name}${side ? '' : ' (or the video roles, if it is one)'}.`, why: 'so the clip sorts, exports and mixes with that role',
        check: `the Info inspector's Roles shows ${name}`, panel: 'timeline', control: menu, value: name, at: n.start };
    });
    if (list.length) edit(n.start, `Assign a role to ${named(n)}`, ['roles'], list, c);
    else used.add(c);
  }

  function volumeStep(c, n) {
    const to = c.to;
    const go = `Select ${named(n)} at ${tc(n.start)}`;
    if (to && typeof to === 'object' && 'keyframes' in to) {
      if (library && n.sourceIn === null) { cannot(c, `the volume keyframes of the ${n.kind} at ${tc(n.start)}: cut0 does not know where its own time starts`); return; }
      // FCPXML gives the levels in dB; a library, as the gain it stores
      const db = Array.isArray(to.db);
      const vals = (db ? to.db : to.gain) ?? [];
      if (vals.some((v) => !Number.isFinite(Number(v)))) { cannot(c, `the volume keyframes of the ${n.kind} at ${tc(n.start)}: not every level is a number (${JSON.stringify(vals)})`); return; }
      const unit = db ? ' dB' : ' (gain as the library stores it)';
      partial(c, n, to, 'the volume');
      edit(n.start, `Animate the volume of ${named(n)}`, ['volumeKeys'], (to.times ?? []).map((t, i) => {
        const at = volumeAt(n, t);
        return { do: `${go}, Option-click its volume line at ${tc(at)} to add a keyframe, and drag the keyframe to ${vals[i]}${unit}.`, why: 'to change the level over time', check: `a keyframe at ${tc(at)} reads ${vals[i]}${unit}`, panel: 'timeline', control: 'Volume keyframe', value: `${vals[i]}${unit}`, at };
      }), c);
      return;
    }
    const db = to && typeof to === 'object' ? to.db : 0;
    if (db === '-inf' || (typeof db === 'number' && db <= -96)) {
      edit(n.start, `Silence ${named(n)}`, ['volume'], [{ do: `${go} and choose Modify > Adjust Volume > Silence (-∞).`, why: 'to drop its sound out entirely', check: 'its volume line is at the bottom', panel: 'timeline', control: 'Modify > Adjust Volume > Silence', at: n.start, technique: 'silence' }], c);
    } else if (typeof db === 'number') {
      edit(n.start, `Set the volume of ${named(n)} to ${db} dB`, ['volume'], [{ do: `${go}, open the Audio inspector (Command-4), and set Volume to ${db} dB (or choose Modify > Adjust Volume > Absolute (Control-Option-L), type ${db}, and press Return).`,
        why: 'to set how loud the clip plays', check: `Volume reads ${db} dB`, panel: 'Audio inspector', control: 'Audio inspector > Volume', value: `${db} dB`, at: n.start }], c);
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
    if (list.length) edit(n.start, `Fade the sound of ${named(n)}`, ['fades'], list, c);
    else used.add(c);
  }

  function markerStep(c, verb) {
    const at = seconds(c.start ?? 0);
    const kind = MARKS[c.kind];
    if (verb === 'added') {
      const extra = c.kind === 'todo' ? ' Control-click the marker and make it a to-do item.' : c.kind === 'chapter' ? ' Control-click the marker and make it a chapter marker.' : c.kind === 'todo-done' ? ' Control-click the marker, make it a to-do item, and mark it completed.' : '';
      edit(at, `Add a ${kind} at ${c.tc}`, ['markers', 'markerEdit', 'timecode'], [{ do: `${goto(at)}, then choose Mark > Markers > Add Marker (M).${extra} Name it as you like (cut0 does not read marker text${Number.isInteger(c.textChars) ? `; the new version's has ${plural(c.textChars, 'character')}` : ''}).`,
        why: 'to mark this moment', check: `a ${kind} is at ${c.tc}`, panel: 'timeline', control: 'Mark > Markers > Add Marker', at }], c);
    } else if (verb === 'removed') {
      away(at, `Delete the ${kind} at ${c.tc}`, ['markers', 'timecode'], [{ do: `${goto(at)}, then choose Mark > Markers > Delete Marker (Control-M).`, why: 'the new version has no marker here', check: `no marker is at ${c.tc}`, panel: 'timeline', control: 'Mark > Markers > Delete Marker', at }], c);
    } else if (verb === 'moved') {
      const on = c.from?.on;
      const was = on && (after.has(on) || before.has(on)) && Number.isFinite(c.from.local) ? (after.has(on) ? after.get(on).start : wasAt(on)).add(seconds(c.from.local)) : null;
      edit(at, `Move the ${kind} to ${c.tc}`, ['markerEdit'], [{ do: `Drag the ${kind} at ${was ? tc(was) : c.from?.tc ?? 'its place'} to ${c.to?.tc ?? c.tc} (or select it and press Control-Period or Control-Comma to move it a frame at a time).`, why: 'to mark the moment the new version marks', check: `the ${kind} is at ${c.to?.tc ?? c.tc}`, panel: 'timeline', control: 'Drag the marker', at }], c);
    } else if (c.step === 'marker.kindChanged') {
      edit(at, `Make the marker at ${c.tc} a ${MARKS[c.to] ?? c.to}`, ['markerEdit'], [{ do: `Control-click the marker at ${c.tc} and make it a ${MARKS[c.to] ?? c.to}.`, why: 'the new version marks it so', check: `the marker at ${c.tc} is a ${MARKS[c.to] ?? c.to}`, panel: 'timeline', control: 'Marker shortcut menu', at }], c);
    } else {
      edit(at, `Change the ${kind} at ${c.tc}`, ['markerEdit'], [{ do: `${NOT_COVERED} ${verb === 'textChanged' ? 'renaming a marker' : 'changing the length of a marker'} on the pages cut0 cites: change the ${kind} at ${c.tc} as the new version has it (cut0 does not read marker text).`,
        why: 'the new version changed this marker', check: `the ${kind} at ${c.tc} matches the new version`, panel: 'timeline', control: 'Marker', at }], c);
    }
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
      edit(n.start, `Remove ${label} from ${named(n)}`, ['effectRemove'], [{ do: `Select ${named(n)} at ${tc(n.start)}; in the ${where} (Command-4), select ${shown(p, name)} and press Delete.`, why: 'the new version does without this effect', check: `${label} is no longer in the ${where}`, panel: where, control: `${where} > ${label}`, at: n.start }], c);
      return;
    }
    const grade = c.action === 'c2pa.adjustedColor' && (graded.get(name)?.size ?? 0) > 1;
    const list = [{ do: `Open the Effects browser (Command-5), find ${shown(p, name)}, and drag it onto ${named(n)} at ${tc(n.start)}.`, why: `to apply ${label} to the clip`, check: `${label} shows in the ${where}`, panel: 'Effects browser', control: 'Effects browser', value: ownEffect(p, name) ? undefined : name, at: n.start, technique: grade ? 'color-grade' : undefined }];
    for (const s of c.set ?? []) {
      if ('keyframes' in s) { partial(c, n, s, `${label} > ${s.param}`); list.push(...keyframeSteps(n, `${where} > ${label} > ${s.param}`, s, where)); continue; }
      if (/(^|\/)Enabled$/.test(s.param)) continue;
      list.push({ do: `In the ${where}, set ${label} > ${s.param} to ${s.value} (the value as cut0 read it; how Final Cut shows it is not documented).`, why: 'to match the new version\'s setting', check: `${s.param} reads ${s.value}`, panel: where, control: `${where} > ${label} > ${s.param}`, value: s.value, at: n.start });
    }
    edit(n.start, `Add ${label} to ${named(n)}`, ['effectAdd', 'effectAdjust'], list, c);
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
      edit(n.start, `Turn ${off ? 'off' : 'on'} ${label} on ${named(n)}`, ['effectRemove'], [{ do: `Select ${named(n)} at ${tc(n.start)}; in the ${panel}, ${off ? 'deselect' : 'select'} the checkbox beside ${label}.`, why: off ? 'to keep the effect but not use it' : 'to use the effect again',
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
        edit(n.start, `Animate Transform > ${xy[1]} on ${named(n)}`, [page, 'keyframes'], list, c, mate);
        return;
      }
      const list = keyframeSteps(n, control, to, panel, (v) => show(v) ?? v);
      // a push-in or pull-back scales the picture evenly: Scale (All)
      if (control.endsWith('Scale (All)') && list.length) list.at(-1).technique = rising ? 'push-in' : falling ? 'pull-back' : undefined;
      edit(n.start, `Animate ${control.split(' > ').slice(1).join(' > ')} on ${named(n)}`, [page, 'keyframes'], list, c);
      return;
    }
    const v = to === 'default' ? null : to.value;
    const value = v === null ? 'its default' : (show(v) ?? String(v));
    // A punch-in: the shot just before is the same medium, and this one is scaled evenly closer than it.
    const prev = n.prev ? after.get(n.prev) : null;
    const scaleOf = (q) => { const x = (q.item?.adjusted ?? []).find((a) => a.effect === 'Transform')?.params?.find((y) => y.param === p); return !x ? 1 : 'value' in x ? Number(x.value) : null; };
    const punch = control.endsWith('Scale (All)') && v !== null && prev && prev.assets?.[0] && prev.assets[0] === n.assets?.[0] && near(prev.end, n.start) && scaleOf(prev) !== null && Number(v) > scaleOf(prev);
    edit(n.start, `Set ${control.split(' > ').slice(1).join(' > ')} of ${named(n)}`, [page], [{
      do: `Select ${named(n)} at ${tc(n.start)}; in the ${panel} (Command-4), set ${control.split(' > ').slice(1).join(' > ')} to ${value}${page === 'effectAdjust' && e !== 'Compositing' ? ' (the value as cut0 read it; how Final Cut shows it is not documented)' : ''}.`,
      why: 'to match the new version\'s setting', check: `${control.split(' > ').at(-1)} reads ${value}`, panel, control, value, at: n.start, technique: punch ? 'punch-in' : undefined,
    }], c);
  }

  edits.sort((a, b) => (b.early - a.early) || (a.early ? 0 : a.at.cmp(b.at) || (b.away - a.away)) || a.order - b.order);
  return { subgoals: edits.map(({ label, why_source, steps }) => ({ label, why_source, steps })), unsupported };
}

// The steps between two FCPXML files. oldText null: from an empty timeline. label(src): a cut0
// asset id for a media file (in-process only). concepts: the concept ids cut0 has.
export function finalCutHow(oldText, newText, { label, concepts, evidence = [] } = {}) {
  const d = diffFcpxml(oldText, newText, { label, most: MOST_ITEMS });
  if (!d.diff) return { ...tooMany(d.items), counts: {}, duration: { from: d.old.durationTC ?? null, to: d.new.durationTC } };
  return {
    ...finalCutSteps({
      changes: d.diff.steps, before: placementsOf(d.old), after: placementsOf(d.new), frameDuration: d.new.frameDuration, drop: d.new.drop, tcStart: d.new.tcStart,
      frameHeight: d.new.frameSize?.[1] ?? null, concepts, evidence,
    }),
    counts: d.diff.counts, duration: { from: d.old.durationTC ?? null, to: d.new.durationTC },
  };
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
  return {
    ...finalCutSteps({
      changes: p.steps, before, after, frameDuration: fd,
      frameHeight: p.models.new.frameSize?.[1] ?? null, concepts, library: true,
    }),
    notes: READ_NOTES,
  };
}
