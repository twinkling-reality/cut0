// Changes between two copies of the same Final Cut project, as a list of steps.
//
// Both copies are read in one process with one name table, so placeholders (asset-12) agree, and
// with one random key for title-text and marker-text digests, so a text change is detected
// without the text or any digest of it leaving the process. Items are matched by their library
// object id (ZIDENTIFIER), which stays the same across backups.
//
// Step names: cut0 names ("clip.added"), each with the C2PA 2.5 action that fits
// (C2PA Technical Specification 2.5, section 16.4.1.1, table 4):
// c2pa.created, c2pa.converted, c2pa.placed, c2pa.deleted, c2pa.trimmed, c2pa.changedSpeed, c2pa.adjustedColor, c2pa.cropped,
// c2pa.orientation, c2pa.filtered, c2pa.enhanced, c2pa.addedText, c2pa.edited, c2pa.edited.metadata.
// Where no C2PA action fits (a move, an effect removed) the action is a cut0 name. C2PA asks for
// entity-specific names to start with a reverse domain; cut0 has none yet, so the prefix is a
// constant to change in one place.
//
// A ripple (everything after a trim moves along) is not a move: items whose only change is their
// project start are counted under "shifted". Moves are reorders in a storyline (the items left out
// of the longest common order), a change of parent, a change of lane, or a connected item sliding
// along its parent.

import crypto from 'node:crypto';
import { Library, Names, isUnder, MOVIES } from './reader.mjs';
import { readFcpxml } from '../fcpxml.mjs';
import { ratSeconds } from '../time.mjs';

export const CUT0 = 'cut0';
export const MAX_DIFF_ITEMS = 50000;
const n = (x) => `${CUT0}.${x}`;

const VIDEO_COLOR = /color|colour|balance|curves|hue|wheels|board|lut/i;
function actionForEffect(e, added) {
  const name = String(e.name ?? e.id ?? '');
  const type = String(e.type ?? '');
  if (type === 'effect.video.title') return 'c2pa.addedText';
  if (/Retim/.test(name) || /FFRetime/.test(String(e.id))) return 'c2pa.changedSpeed';
  if (name === 'Crop') return 'c2pa.cropped';
  if (name === 'Transform') return 'c2pa.orientation';
  if (name === 'Stabilization') return 'c2pa.enhanced';
  if (VIDEO_COLOR.test(name)) return 'c2pa.adjustedColor';
  if (type.startsWith('effect.video.filter')) return added ? 'c2pa.filtered' : 'c2pa.edited';
  return 'c2pa.edited';
}

// Position is stored as percent of frame height: stored x 10.8 = inspector pixels at 1080 lines
// (checked on 14 values). Other frame heights are not verified, so the label says so.
function displayHint(effect, param, frameHeight) {
  if (effect === 'Transform' && /Position\/(X|Y)$/.test(param)) {
    if (!frameHeight) return { unit: 'percent of frame height (partly verified); frame height unknown', factor: null };
    const f = frameHeight / 100;
    return { unit: `percent of frame height; x${f} gives inspector pixels at ${frameHeight} lines${frameHeight === 1080 ? "" : " (not verified at this height)"}`, factor: f };
  }
  if (effect === 'Transform' && /Scale/.test(param)) return { unit: 'scale factor; 1.06 shows as 106%', factor: 100 };
  // Position keys keep their interpolation as values of this channel, one per key: 1 on keys set
  // to Linear, 15 on keys left at Final Cut 13's Ease default; a last key read 17 (16 + 1).
  // Partly verified: one Linear example.
  if (effect === 'Transform' && /Position\/Speed$/.test(param)) return { unit: 'interpolation code per Position key: 1 Linear, 15 Ease (partly verified); +16 seen on a last key', factor: null };
  return null;
}

const frameHeightOf = (p) => (Array.isArray(p.frameSize) ? p.frameSize[1] : null);

// Every item of a timeline, each before the items it holds: visit(it, { parent, rel, prev, list }),
// with the item holding it (null in the primary storyline), how ('contained' in a storyline or
// 'connected'), the item before it in its storyline (transitions left out; null when connected)
// and the list it is in. A visit that returns false skips the items this one holds.
export function walkItems(timeline, visit) {
  const walk = (items, parent, rel) => {
    let prev = null;
    for (const it of items) {
      const go = visit(it, { parent, rel, prev: rel === 'contained' ? prev : null, list: items });
      if (rel === 'contained' && it.kind !== 'transition') prev = it;
      if (go === false) continue;
      if (it.items) walk(it.items, it, 'contained');
      if (it.connected) walk(it.connected, it, 'connected');
    }
  };
  walk(timeline ?? [], null, 'contained');
}

function flatten(project, maxItems = MAX_DIFF_ITEMS) {
  const nodes = new Map();
  const seqs = new Map(); // storyline id -> ordered ids of its contained items
  walkItems(project.timeline, (it, { parent, rel }) => {
    if (!it.id) return false;
    if (nodes.size >= maxItems) throw new Error(`project timeline holds more than ${maxItems} items; split the timeline before comparing`);
    const pid = parent ? parent.id : 'spine';
    nodes.set(it.id, { it, parent: pid, rel });
    if (rel === 'contained') { if (!seqs.has(pid)) seqs.set(pid, []); seqs.get(pid).push(it.id); }
    return true;
  });
  return { nodes, seqs };
}

// The longest run of ids two orders of the same ids keep in order: the longest rising run of
// each id's place in a, taken in b's order, the earliest in b of the longest. n log n time and
// linear memory, however long the storyline.
function lcs(a, b) {
  const at = new Map(a.map((id, i) => [id, i]));
  const x = b.map((id) => at.get(id));
  // from[i]: the longest rising run that starts at i, found from the end
  const from = new Uint32Array(x.length);
  const tops = []; // tops[k]: the highest place that starts a run of k + 1
  for (let i = x.length - 1; i >= 0; i--) {
    let lo = 0; let hi = tops.length;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (tops[mid] > x[i]) lo = mid + 1; else hi = mid; }
    tops[lo] = x[i];
    from[i] = lo + 1;
  }
  const keep = new Set();
  let need = tops.length; let last = -1;
  for (let i = 0; i < x.length && need > 0; i++) if (from[i] === need && x[i] > last) { keep.add(b[i]); last = x[i]; need--; }
  return keep;
}

const at = (it) => ({ tc: it.tc, start: it.start ?? it.at, lane: it.lane });
const same = (x, y) => JSON.stringify(x) === JSON.stringify(y);
const fmtVal = (p) => ('keyframes' in p ? { keyframes: p.keyframes, times: p.projectTimes ?? p.times, values: p.values, interpolation: p.interpolation } : { value: p.value });

function paramMap(groups, field) {
  const m = new Map();
  for (const g of groups || []) {
    const eff = g.effect ?? g.name ?? g.id;
    for (const p of g[field] || []) m.set(`${eff}\u0000${p.key ?? ''}\u0000${p.param}`, { effect: eff, p });
  }
  return m;
}

// Keyframe times are compared from the item's start, so neither a ripple (the item moves) nor a
// slip (its source moves under it) reads as a parameter change. Times are rounded to 1 ms on
// both sides, hence the 2 ms tolerance.
function sameParam(pa, pb, sa, sb) {
  if (!pa || !pb) return !pa && !pb;
  if (('keyframes' in pa) !== ('keyframes' in pb)) return false;
  if (!('keyframes' in pa)) return same(pa.value, pb.value);
  if (pa.keyframes !== pb.keyframes || !same(pa.values, pb.values) || !same(pa.interpolation, pb.interpolation)) return false;
  if (pa.projectTimes && pb.projectTimes && sa !== null && sb !== null) {
    return pa.projectTimes.length === pb.projectTimes.length && pa.projectTimes.every((t, i) => Math.abs((t - sa) - (pb.projectTimes[i] - sb)) <= 0.0021);
  }
  return same(pa.times, pb.times);
}

function compareParams(steps, base, mA, mB, frameHeight, actionFor, sa = null, sb = null) {
  for (const k of new Set([...mA.keys(), ...mB.keys()])) {
    const a = mA.get(k); const b = mB.get(k);
    if (sameParam(a?.p, b?.p, sa, sb)) continue;
    const va = a ? fmtVal(a.p) : 'default'; const vb = b ? fmtVal(b.p) : 'default';
    const { effect, p } = a || b;
    // c2pa.orientation is "changes to the direction and position of content": Position and
    // Rotation; a scale change within the frame has no closer C2PA action than c2pa.edited
    let action = actionFor(effect);
    if (action === 'c2pa.orientation' && !/Position|Rotation/.test(String(p.param ?? ''))) action = 'c2pa.edited';
    const step = { ...base, step: 'parameter.changed', action, effect, param: p.param ?? null, from: va, to: vb };
    const hint = displayHint(effect, p.param ?? '', frameHeight);
    if (hint) step.unit = hint.unit;
    if (hint && hint.factor) {
      const conv = (v) => (v === 'default' ? v : 'value' in v ? +(v.value * hint.factor).toFixed(2) : v.values.map((x) => +(x * hint.factor).toFixed(2)));
      step.display = { from: conv(va), to: conv(vb) };
    }
    steps.push(step);
  }
}

function compareItem(steps, a, b, ctx) {
  const base = { kind: b.kind, id: b.id, ...at(b) };
  // trims
  if ('sourceStart' in b || 'sourceStart' in a) {
    const inA = a.sourceStartR ?? a.sourceStart; const inB = b.sourceStartR ?? b.sourceStart;
    const durSame = (a.durationR ?? a.duration) === (b.durationR ?? b.duration);
    if (inA !== inB || !durSame) {
      // same length, new source range: a slip (both ends trimmed by the same amount)
      steps.push({ ...base, step: durSame ? 'clip.slipped' : 'clip.trimmed', action: 'c2pa.trimmed',
        from: { in: a.sourceStart, out: round3(a.sourceStart + a.duration), duration: a.duration },
        to: { in: b.sourceStart, out: round3(b.sourceStart + b.duration), duration: b.duration } });
    }
  } else if ((a.durationR ?? a.duration) !== (b.durationR ?? b.duration)) {
    const step = b.kind === 'transition' ? 'transition.changed' : b.kind === 'gap' ? 'gap.resized' : `${b.kind}.trimmed`;
    steps.push({ ...base, step, action: b.kind === 'transition' ? 'c2pa.edited' : 'c2pa.trimmed', from: { duration: a.duration }, to: { duration: b.duration } });
  }
  if (!same(a.assetUIDs, b.assetUIDs)) steps.push({ ...base, step: 'clip.sourceChanged', action: 'c2pa.placed', from: { assets: a.assets }, to: { assets: b.assets } });
  if ((a.enabled ?? true) !== (b.enabled ?? true)) steps.push({ ...base, step: b.enabled === false ? 'clip.disabled' : 'clip.enabled', action: 'c2pa.edited' });
  // which of its source's video and audio a clip plays (FCPXML srcEnable): both, or one of them
  const plays = (x) => x._look?.only ?? 'all';
  if (plays(a) !== plays(b)) steps.push({ ...base, step: 'clip.playsChanged', action: 'c2pa.edited', from: plays(a), to: plays(b) });
  if (!same(a.roles, b.roles)) steps.push({ ...base, step: 'role.changed', action: 'c2pa.edited.metadata', from: a.roles ?? null, to: b.roles ?? null });
  if (a.template !== b.template) steps.push({ ...base, step: 'template.changed', action: 'c2pa.edited', from: a.template ?? null, to: b.template ?? null });
  if (a._textDigest && b._textDigest && a._textDigest !== b._textDigest) steps.push({ ...base, step: 'title.textChanged', action: 'c2pa.edited', note: 'text not read; detected by a keyed digest that never leaves the process' });
  // parts the model leaves out (FCPXML: multicam angles, audio channels, text styles, a compound
  // clip's contents), compared by keyed digests
  for (const part of new Set([...Object.keys(a._unread ?? {}), ...Object.keys(b._unread ?? {})])) {
    if (a._unread?.[part] !== b._unread?.[part]) steps.push({ ...base, step: 'unread.changed', action: 'c2pa.edited', part, note: 'not read; detected by a keyed digest that never leaves the process' });
  }
  if (a.spatialConformType !== b.spatialConformType) steps.push({ ...base, step: 'conform.changed', action: 'c2pa.edited', from: a.spatialConformType ?? null, to: b.spatialConformType ?? null });
  if (!same(a.rateConform, b.rateConform)) steps.push({ ...base, step: 'rateConform.changed', action: 'c2pa.changedSpeed', from: a.rateConform ?? null, to: b.rateConform ?? null });
  // volume
  if (!same(a.volume, b.volume)) {
    // keyframe values: dB in FCPXML, the gain a library stores
    const v = (x) => (!x ? 'default (0 dB)' : 'db' in x ? { db: x.db } : { keyframes: x.keyframes, times: x.times, [x.unit === 'dB' ? 'db' : 'gain']: x.values });
    steps.push({ ...base, step: 'volume.changed', action: 'c2pa.edited', from: v(a.volume), to: v(b.volume), unit: b.volume?.unit === 'dB' ? 'dB' : 'dB from linear gain (Final Cut display not verified)' });
  }
  if (!same(a.audioFades ?? null, b.audioFades ?? null)) steps.push({ ...base, step: 'audio.fadeChanged', action: 'c2pa.edited', from: a.audioFades ?? null, to: b.audioFades ?? null, unit: 'seconds' });
  // a split edit made, changed or undone: how far the sound starts before and runs on after the picture
  const split = (x) => (x.audio ? { lead: x.audio.lead, trail: x.audio.trail } : null);
  if (!same(split(a), split(b))) steps.push({ ...base, step: 'audio.splitChanged', action: 'c2pa.trimmed', from: split(a), to: split(b), unit: 'seconds the sound starts before (lead) and runs on after (trail) the picture' });
  // effects, matched by the effect object's id; on a replaced clip the effect objects are new, so
  // they are matched by effect and order instead
  const ekey = (list) => { const seen = new Map(); return (e) => { const k = `${e.id}#${seen.get(e.id) || 0}`; seen.set(e.id, (seen.get(e.id) || 0) + 1); return ctx.replacement || !e.key ? k : e.key; }; };
  const ka = ekey(); const kb = ekey();
  const ea = new Map((a.effects || []).map((e) => [ka(e), e]));
  const eb = new Map((b.effects || []).map((e) => [kb(e), e]));
  for (const [k, e] of eb) if (!ea.has(k)) steps.push({ ...base, step: 'effect.added', action: actionForEffect(e, true), effect: e.name ?? e.id, set: [...(e.params || []), ...(e.values || [])].map((p) => ({ param: p.param, ...fmtVal(p) })) });
  for (const [k, e] of ea) if (!eb.has(k)) steps.push({ ...base, step: 'effect.removed', action: n('effectRemoved'), effect: e.name ?? e.id });
  for (const [k, e] of eb) {
    const x = ea.get(k);
    if (!x) continue;
    const act = () => actionForEffect(e, false);
    compareParams(steps, base, paramMap([{ effect: x.name ?? x.id, params: x.params }], 'params'), paramMap([{ effect: e.name ?? e.id, params: e.params }], 'params'), ctx.frameHeight, act, a.start, b.start);
    compareParams(steps, base, paramMap([{ effect: x.name ?? x.id, values: x.values }], 'values'), paramMap([{ effect: e.name ?? e.id, values: e.values }], 'values'), ctx.frameHeight, act, a.start, b.start);
  }
  // built-in adjustments (Transform, Crop, Distort, Compositing, Retiming, Stabilization)
  compareParams(steps, base, paramMap(a.adjusted, 'params'), paramMap(b.adjusted, 'params'), ctx.frameHeight, (eff) => actionForEffect({ name: eff, type: 'effect.video.filter' }, false), a.start, b.start);
  // title and generator template numbers
  const tA = [{ effect: a.template, params: a.templateParams, values: a.templateValues }];
  const tB = [{ effect: b.template, params: b.templateParams, values: b.templateValues }];
  compareParams(steps, base, paramMap(tA, 'params'), paramMap(tB, 'params'), ctx.frameHeight, () => 'c2pa.edited', a.start, b.start);
  compareParams(steps, base, paramMap(tA, 'values'), paramMap(tB, 'values'), ctx.frameHeight, () => 'c2pa.edited', a.start, b.start);
}

const round3 = (x) => (typeof x === 'number' ? Math.round(x * 1000) / 1000 : null);

// What a new item brings with it beyond its place: its speed, sound, effects, roles and other
// settings, as the changes from the same item with none of them. Roles an item gets by default
// (video and dialogue, titles for a title) and the default spatial conform (fit) are not changes.
const BARE = ['effects', 'adjusted', 'volume', 'audioFades', 'audio', 'rateConform', 'templateParams', 'templateValues', 'enabled', 'roles', 'spatialConformType'];
// A new item's own settings, as changes from a new item's defaults; from: the clip a piece was cut
// from, whose settings the piece starts with (its keyframes as FCPXML gives them, from the
// piece's start).
export function settingsOf(it, { frameHeight = null, from = null } = {}) {
  const bare = Object.fromEntries(Object.entries(it).filter(([k]) => !BARE.includes(k)));
  if (from) {
    const shift = (it.sourceStart ?? 0) - (from.sourceStart ?? 0);
    const seen = (p) => ('keyframes' in p && !p.projectTimes && Array.isArray(p.times) ? { ...p, times: p.times.map((t) => Math.round((t - shift) * 1000) / 1000) } : p);
    const fx = (list) => list.map((e) => ({ ...e, ...(e.params ? { params: e.params.map(seen) } : {}), ...(e.values ? { values: e.values.map(seen) } : {}) }));
    for (const k of BARE) if (k in from) bare[k] = from[k];
    if (from.effects) bare.effects = fx(from.effects);
    if (from.adjusted) bare.adjusted = fx(from.adjusted);
    if (from.templateParams) bare.templateParams = from.templateParams.map(seen);
    if (from.volume?.unit === 'dB' && from.volume.times) bare.volume = seen(from.volume);
    if (from._unread) Object.defineProperty(bare, '_unread', { value: from._unread, enumerable: false });
  } else {
    const roles = (it.roles ?? []).filter((r) => (it.kind === 'title' ? r === 'titles' : r === 'video' || r === 'dialogue'));
    if (roles.length) bare.roles = roles;
    if (it.spatialConformType === 'fit') bare.spatialConformType = 'fit';
  }
  const steps = [];
  compareItem(steps, bare, it, { frameHeight, replacement: !!from });
  return steps;
}

function addedStep(it, parent) {
  const step = it.kind === 'title' ? 'title.added' : it.kind === 'transition' ? 'transition.added' : it.kind === 'gap' ? 'gap.added' : `${it.kind === 'clip' ? 'clip' : it.kind}.added`;
  const action = it.kind === 'title' ? 'c2pa.addedText' : it.kind === 'transition' || it.kind === 'gap' ? 'c2pa.edited' : 'c2pa.placed';
  const s = { kind: it.kind, id: it.id, ...at(it), step, action, duration: it.duration };
  if (parent && parent !== 'spine') s.connectedTo = parent;
  if (it.assets) s.assets = it.assets;
  if ('sourceStart' in it) s.in = it.sourceStart;
  if (it.template) s.template = it.template;
  const fx = [...(it.effects || []).map((e) => e.name ?? e.id), ...(it.adjusted || []).map((e) => e.effect)];
  if (fx.length) s.effects = fx;
  if (it.volume) s.volume = it.volume.db ?? `${it.volume.keyframes} keyframes`;
  return s;
}

export function diffProjects(pa, pb, opts = {}) {
  const maxItems = opts.maxItems ?? MAX_DIFF_ITEMS;
  const A = flatten(pa, maxItems); const B = flatten(pb, maxItems);
  const frameHeight = frameHeightOf(pb);
  const steps = [];
  const added = [...B.nodes.keys()].filter((id) => !A.nodes.has(id));
  const removed = [...A.nodes.keys()].filter((id) => !B.nodes.has(id));
  // a removed and an added item of the same kind, lane and start under the same parent: a
  // replacement. The start is exact and in the parent's own source time, so one whose parent moved
  // or was trimmed still counts. Under a new parent that replaces the old one, or under the gap
  // Replace with Gap leaves of it, the start is from that parent's start. Parents come before what
  // they hold, so a parent is paired first. Under any other parent the two are a removal and an
  // addition, as Final Cut makes them.
  const replaced = new Map();
  const exact = (r) => (typeof r === 'string' ? ratSeconds(r) : null);
  // Replace with Gap attaches a clip's connected items to the gap it leaves (remove-clips-from-
  // projects-verc5d34129): a new gap of the primary storyline on a removed item's start, of its length
  const heir = new Map();
  const gapKey = (it) => {
    const s = exact(it.startR); const d = exact(it.durationR);
    return s && d ? `${s}|${d}` : null;
  };
  const gapsByPlace = new Map();
  for (const a of added) {
    const nb = B.nodes.get(a);
    if (nb.parent !== 'spine' || nb.it.kind !== 'gap') continue;
    const k = gapKey(nb.it);
    if (!k) continue;
    if (!gapsByPlace.has(k)) gapsByPlace.set(k, []);
    gapsByPlace.get(k).push(a);
  }
  for (const r of removed) {
    const na = A.nodes.get(r);
    if (na.parent !== 'spine' || na.it.kind === 'gap') continue;
    const k = gapKey(na.it);
    const bucket = k ? gapsByPlace.get(k) : null;
    if (bucket && bucket.length) heir.set(bucket.shift(), r);
  }
  const place = (x, nodes, own) => {
    const p = nodes.get(x.parent)?.it;
    const t = exact(x.it.startR ?? x.it.atR); const from = exact(p?.startR ?? p?.atR);
    return `${own}|${x.it.kind}|${x.it.lane}|${t && from ? t.sub(from).add((own && exact(p.sourceStartR)) || 0) : x.it.start ?? x.it.at}`;
  };
  const addedAt = new Map();
  for (const a of added) for (const own of [true, false]) { const k = place(B.nodes.get(a), B.nodes, own); if (!addedAt.has(k)) addedAt.set(k, []); addedAt.get(k).push(a); }
  for (const r of removed) {
    const x = A.nodes.get(r);
    const same = (addedAt.get(place(x, A.nodes, true)) ?? []).filter((a) => B.nodes.get(a).parent === x.parent);
    const paired = (addedAt.get(place(x, A.nodes, false)) ?? []).filter((a) => (replaced.get(B.nodes.get(a).parent) ?? heir.get(B.nodes.get(a).parent)) === x.parent);
    const hit = [...same, ...paired].find((a) => !replaced.has(a));
    if (hit) replaced.set(hit, r);
  }
  const replacedOld = new Set(replaced.values());
  for (const id of added) {
    const { it, parent } = B.nodes.get(id);
    if (replaced.has(id)) {
      const old = A.nodes.get(replaced.get(id)).it;
      steps.push({ kind: it.kind, id, ...at(it), step: `${it.kind === 'clip' ? 'clip' : it.kind}.replaced`, action: 'c2pa.placed', replaces: old.id });
      compareItem(steps, old, it, { frameHeight, replacement: true });
    } else steps.push(addedStep(it, parent));
  }
  for (const id of removed) {
    if (replacedOld.has(id)) continue;
    const { it } = A.nodes.get(id);
    steps.push({ kind: it.kind, id, ...at(it), step: it.kind === 'title' ? 'title.removed' : it.kind === 'transition' ? 'transition.removed' : `${it.kind === 'clip' ? 'clip' : it.kind}.removed`, action: 'c2pa.deleted', duration: it.duration, in: it.sourceStart });
  }
  // moves: reorders inside a storyline, new parent, new lane, a connected item sliding on its parent
  const moved = new Set();
  for (const [sid, orderB] of B.seqs) {
    const orderA = A.seqs.get(sid);
    if (!orderA) continue;
    const inA = new Set(orderA);
    const common = new Set(orderB.filter((id) => inA.has(id)));
    const keep = lcs(orderA.filter((id) => common.has(id)), orderB.filter((id) => common.has(id)));
    for (const id of common) if (!keep.has(id)) moved.add(id);
  }
  let shifted = 0;
  for (const [id, nb] of B.nodes) {
    const na = A.nodes.get(id);
    if (!na) continue;
    const a = na.it; const b = nb.it;
    const from = at(a); const to = at(b);
    // a parent that was replaced by a new clip in the same place counts as the same parent
    const sameParent = na.parent === nb.parent || replaced.get(nb.parent) === na.parent;
    if (!sameParent) {
      steps.push({ kind: b.kind, id, ...to, step: 'item.moved', action: n('moved'), why: 'new parent', from: { ...from, parent: na.parent }, to: { ...to, parent: nb.parent } });
    } else if (moved.has(id)) {
      steps.push({ kind: b.kind, id, ...to, step: 'item.moved', action: n('moved'), why: 'new place in its storyline', from, to });
    } else if (a.lane !== b.lane) {
      steps.push({ kind: b.kind, id, ...to, step: 'item.moved', action: n('moved'), why: 'new lane', from, to });
    } else if (nb.rel === 'connected') {
      const pa2 = A.nodes.get(na.parent)?.it; const pb2 = B.nodes.get(nb.parent)?.it;
      // the anchor's place in the parent's own source time; for a replaced parent, its place from the parent's start
      const useSource = na.parent === nb.parent;
      const off = (x, p) => (p ? (x.start ?? 0) - (p.start ?? 0) + (useSource ? (p.sourceStart ?? 0) : 0) : null);
      const oa = off(a, pa2); const ob = off(b, pb2);
      if (oa !== null && ob !== null && Math.abs(oa - ob) > 0.0015) {
        steps.push({ kind: b.kind, id, ...to, step: 'item.moved', action: n('moved'), why: 'slid along the item it is connected to', from, to });
      } else if ((a.start ?? a.at) !== (b.start ?? b.at)) shifted++;
    } else if ((a.start ?? a.at) !== (b.start ?? b.at)) shifted++;
    compareItem(steps, a, b, { frameHeight });
  }
  // markers, matched by id; one that keeps its frame of its item's source has not moved, wherever a trim puts that frame
  const sourceOf = (k) => (k.local ?? 0) + (k.owner?.sourceStart ?? 0);
  const sameFrame = (x, m) => Math.abs(sourceOf(x) - sourceOf(m)) < 0.0005;
  const ma = new Map((pa.markers || []).filter((m) => m.id).map((m) => [m.id, m]));
  const mb = new Map((pb.markers || []).filter((m) => m.id).map((m) => [m.id, m]));
  for (const [id, m] of mb) {
    const x = ma.get(id);
    const base = { kind: m.kind, id, tc: m.tc, start: m.t, on: m.on };
    if (!x) { steps.push({ ...base, step: `${m.kind}.added`, action: 'c2pa.edited.metadata', textChars: m.nameChars ?? null }); continue; }
    if (x.on !== m.on || !sameFrame(x, m)) steps.push({ ...base, step: `${m.kind}.moved`, action: 'c2pa.edited.metadata', from: { tc: x.tc, on: x.on, local: x.local }, to: { tc: m.tc, on: m.on, local: m.local } });
    if (x.kind !== m.kind) steps.push({ ...base, step: 'marker.kindChanged', action: 'c2pa.edited.metadata', from: x.kind, to: m.kind });
    if ((x._digest && m._digest && x._digest !== m._digest) || x.nameChars !== m.nameChars) steps.push({ ...base, step: `${m.kind}.textChanged`, action: 'c2pa.edited.metadata', from: { textChars: x.nameChars ?? null }, to: { textChars: m.nameChars ?? null } });
    if (x.duration !== m.duration) steps.push({ ...base, step: `${m.kind}.resized`, action: 'c2pa.edited.metadata', from: x.duration, to: m.duration });
  }
  for (const [id, m] of ma) if (!mb.has(id)) steps.push({ kind: m.kind, id, tc: m.tc, start: m.t, on: m.on, step: `${m.kind}.removed`, action: 'c2pa.edited.metadata' });
  steps.sort((x, y) => (x.start ?? 0) - (y.start ?? 0) || String(x.lane ?? 0).localeCompare(String(y.lane ?? 0)));
  const counts = {};
  for (const s of steps) counts[s.step] = (counts[s.step] || 0) + 1;
  return {
    project: { old: { id: pa.id, name: pa.name, modDate: pa.modDate, duration: pa.durationTC, stats: pa.stats }, new: { id: pb.id, name: pb.name, modDate: pb.modDate, duration: pb.durationTC, stats: pb.stats } },
    items: { old: A.nodes.size, new: B.nodes.size, sameId: [...B.nodes.keys()].filter((id) => A.nodes.has(id)).length },
    shifted, counts, steps,
  };
}

// Read two copies and diff every project they share by id (or one named pair). opts.models keeps
// the two project models on each project's diff, with the frame rate of each medium of the newer
// copy by its id, as a property that is not serialised.
export function diffCopies(oldFolder, newFolder, opts = {}) {
  for (const f of [oldFolder, newFolder]) if (isUnder(f, MOVIES)) throw new Error('refusing: copy the library first; folders under ~/Movies are not read');
  const names = new Names(!!opts.keepNames);
  const textDigestKey = crypto.randomBytes(32);
  const read = (folder) => new Library(folder, { keepNames: opts.keepNames, names, textDigestKey }).read();
  return diffLibraryDocs(read(oldFolder), read(newFolder), opts);
}

export function diffLibraryDocs(A, B, opts = {}) {
  const media = new Map((B.assets ?? []).map((a) => [a.uid, a.fps]));
  const pick = (doc, id) => doc.projects.filter((p) => !id || String(p.id).startsWith(id));
  const diffOf = (pa, pb) => {
    const r = diffProjects(pa, pb);
    return opts.models ? Object.defineProperty(r, 'models', { value: { old: pa, new: pb, media } }) : r;
  };
  const out = { old: { catalogVersion: A.library.catalogVersion, backupDate: A.library.backupDate }, new: { catalogVersion: B.library.catalogVersion, backupDate: B.library.backupDate }, projects: [] };
  if (opts.project && opts.newProject) {
    const [pa] = pick(A, opts.project); const [pb] = pick(B, opts.newProject);
    if (!pa || !pb) throw new Error('project not found');
    out.projects.push(diffOf(pa, pb));
  } else {
    const bIds = new Map(B.projects.map((p) => [p.id, p]));
    const matchedA = new Set();
    const matchedB = new Set();
    const relinked = [];
    for (const pa of pick(A, opts.project)) {
      const pb = bIds.get(pa.id);
      if (pb) {
        matchedA.add(pa.id);
        matchedB.add(pb.id);
        out.projects.push(diffOf(pa, pb));
      }
    }
    if (!opts.project) {
      // Pair moved projects whose FFLibraryItem.identifier changed while storeUUID or sequenceUID
      // remained unique and stable across the two library copies.
      const pairBy = (field) => {
        const remA = A.projects.filter((p) => !matchedA.has(p.id) && typeof p[field] === 'string' && p[field]);
        const remB = B.projects.filter((p) => !matchedB.has(p.id) && typeof p[field] === 'string' && p[field]);
        const countA = new Map();
        const countB = new Map();
        for (const p of remA) countA.set(p[field], (countA.get(p[field]) ?? 0) + 1);
        for (const p of remB) countB.set(p[field], (countB.get(p[field]) ?? 0) + 1);
        const mapB = new Map(remB.filter((p) => countB.get(p[field]) === 1).map((p) => [p[field], p]));
        for (const pa of remA) {
          if (countA.get(pa[field]) !== 1) continue;
          const pb = mapB.get(pa[field]);
          if (!pb || matchedB.has(pb.id)) continue;
          matchedA.add(pa.id);
          matchedB.add(pb.id);
          relinked.push({ from: pa.id, to: pb.id, by: field });
          out.projects.push(diffOf(pa, pb));
        }
      };
      pairBy('storeUUID');
      pairBy('sequenceUID');
    }
    out.onlyOld = A.projects.filter((p) => !matchedA.has(p.id)).map((p) => p.id);
    out.onlyNew = B.projects.filter((p) => !matchedB.has(p.id)).map((p) => p.id);
    if (relinked.length) out.relinked = relinked;
  }
  // library-level steps: projects that appear, disappear or relink, and a catalog upgrade (Final Cut
  // rewrites the library when a newer version opens it; that is not an edit by the owner)
  out.library = [];
  if (A.library.catalogVersion !== B.library.catalogVersion) out.library.push({ step: 'library.upgraded', action: 'c2pa.converted', from: A.library.catalogVersion, to: B.library.catalogVersion });
  for (const r of out.relinked || []) out.library.push({ step: 'project.relinked', action: 'c2pa.edited.metadata', id: r.to, from: r.from, to: r.to, by: r.by });
  for (const id of out.onlyNew || []) out.library.push({ step: 'project.added', action: 'c2pa.created', id });
  for (const id of out.onlyOld || []) out.library.push({ step: 'project.removed', action: n('projectRemoved'), id });
  return out;
}

const short = (v) => (v === undefined ? '' : JSON.stringify(v));
export function formatSteps(r) {
  const lines = [`old: catalog ${r.old.catalogVersion}, backup ${r.old.backupDate ?? 'none'}; new: catalog ${r.new.catalogVersion}, backup ${r.new.backupDate ?? 'none'}`];
  for (const s of r.library || []) lines.push(`${s.step} [${s.action}]${s.id ? ` ${s.id.slice(0, 8)}` : ` ${short(s.from)} -> ${short(s.to)}`}`);
  for (const p of r.projects) {
    lines.push('', `project ${p.project.old.name} ${p.project.old.id.slice(0, 8)} -> ${p.project.new.name} ${p.project.new.id.slice(0, 8)}`);
    lines.push(`  saved ${p.project.old.modDate} -> ${p.project.new.modDate}; duration ${p.project.old.duration} -> ${p.project.new.duration}`);
    lines.push(`  items ${p.items.old} -> ${p.items.new} (${p.items.sameId} same id); ${p.steps.length} steps; ${p.shifted} items only shifted by ripple`);
    for (const s of p.steps) {
      const where = `${s.kind} at ${s.tc}${s.lane !== undefined ? ` lane ${s.lane}` : ''}`;
      let detail = '';
      if (s.step === 'parameter.changed') detail = ` ${s.effect} ${s.param}: ${short(s.from)} -> ${short(s.to)}${s.display ? ` (display ${short(s.display.from)} -> ${short(s.display.to)})` : ''}`;
      else if (s.from !== undefined || s.to !== undefined) detail = ` ${short(s.from)} -> ${short(s.to)}`;
      if (s.effect && s.step !== 'parameter.changed') detail += ` ${s.effect}`;
      if (s.template) detail += ` template ${s.template}`;
      if (s.replaces) detail += ` replaces ${s.replaces.slice(0, 8)}`;
      if (s.connectedTo) detail += ` connected to ${s.connectedTo.slice(0, 8)}`;
      if (s.set?.length) detail += ` set ${short(s.set)}`;
      lines.push(`  ${s.step} [${s.action}] ${where}${detail}`);
    }
  }
  return lines.join('\n');
}

// ---------- two FCPXML versions ----------
//
// FCPXML items have no ids, so the items of two versions are matched first, then diffProjects
// compares them as it compares two library copies. Place comes first: an item pairs with one in
// the same place (the same lane, held by or connected to items of the same media or template, up
// to the primary storyline) before one anywhere else. Then a clip pairs with the clip of the same
// media whose source range overlaps it most, and a title, generator or caption with one of the
// same template, the same text first. Ties go to the nearer place in storyline order, never the
// nearer time, which every ripple shifts. A gap pairs with one in the paired storyline after the
// paired item; a storyline with the one holding most of its clips; a transition with the one
// between the same two items; a marker on the same item with the same text first, then in order.
// Anything unpaired was added or removed. A clip's candidates come from an index of its medium's
// source ranges, and clips of one range in one place between the same neighbours count only for
// the nearest few, so a long timeline matches in about linear time unless many of its clips
// overlap in one stretch of one medium with ranges that differ.

const KEEP = 8; // candidates kept for each item before the best are paired

// The items of a version in storyline order, each with its place (sig), its rank among the items
// of its kind in that place and its index in the whole timeline, both counted from each end, and
// what its neighbours in its storyline are.
function flatItems(p) {
  const out = [];
  const sigs = new Map();
  const last = new Map(); // each storyline's latest item so far
  walkItems(p.timeline, (it, { parent, rel, prev, list }) => {
    const sig = `${parent ? `${sigs.get(parent)}/${parent.kind}:${parent.assetUIDs?.[0] ?? parent.template ?? ''}` : ''}@${it.lane ?? 0}`;
    sigs.set(it, sig);
    const x = { it, parent, prev, list, sig, idx: out.length, next: null };
    if (rel === 'contained' && it.kind !== 'transition') { if (last.has(list)) last.get(list).next = it; last.set(list, x); }
    out.push(x);
  });
  const ranks = new Map();
  for (const x of out) { const k = `${x.sig}|${x.it.kind}`; x.rank = ranks.get(k) ?? 0; ranks.set(k, x.rank + 1); }
  const what = (it) => (it ? `${it.kind}|${it.assetUIDs?.[0] ?? it.template ?? ''}|${it.sourceStartR ?? ''}|${it.durationR ?? ''}` : '');
  for (const x of out) {
    x.back = ranks.get(`${x.sig}|${x.it.kind}`) - 1 - x.rank;
    x.idxBack = out.length - 1 - x.idx;
    x.around = [what(x.prev), what(x.next)];
  }
  return out;
}

const better = (s, t) => { for (let i = 0; i < s.length; i++) if (s[i] !== t[i]) return s[i] > t[i]; return false; };

// Pairs the items of each group: every item's best candidates, best first across all groups, then
// for an item left over the best candidate left. group.each(a, fn) calls fn(b) for a's candidates;
// group.few(a, fn), when a group has it, calls it for no fewer of the best of them than KEEP, in
// the order each gives them. score(a, b) is an array compared in order, higher better, or null
// when they cannot pair.
function pairUp(groups, score, pair, free) {
  const cands = [];
  for (const g of groups) {
    for (const a of g.as) {
      const best = [];
      const keep = (b) => {
        const s = score(a, b);
        if (!s) return;
        let i = best.length;
        while (i > 0 && better(s, best[i - 1].s)) i--;
        if (i < KEEP) { best.splice(i, 0, { a, b, s }); if (best.length > KEEP) best.pop(); }
      };
      if (g.few) g.few(a, keep); else g.each(a, keep);
      cands.push(...best);
    }
  }
  cands.sort((x, y) => (better(x.s, y.s) ? -1 : better(y.s, x.s) ? 1 : 0));
  for (const c of cands) if (free(c.a) && free(c.b)) pair(c.a, c.b);
  for (const g of groups) {
    for (const a of g.as) {
      if (!free(a)) continue;
      let best = null;
      g.each(a, (b) => { const s = free(b) && score(a, b); if (s && (!best || better(s, best.s))) best = { b, s }; });
      if (best) pair(a, best.b);
    }
  }
}

// Groups of A and B items by key; each(a, fn) visits all of a group's B items unless given.
function groupsOf(A, B, keyOf) {
  const m = new Map();
  for (const [list, side] of [[A, 'as'], [B, 'bs']]) {
    for (const x of list) {
      const k = keyOf(x);
      if (k === null) continue;
      if (!m.has(k)) m.set(k, { as: [], bs: [], each(a, fn) { this.bs.forEach(fn); } });
      m.get(k)[side].push(x);
    }
  }
  return [...m.values()];
}

// byLook: clips alike in place and source pair by what the owner sees of them before their
// neighbours (false: after them, as the last tie-break). Gives pairs, the pairing as a string: two
// matches with the same pairs gave the same ids.
export function matchFcpxml(pa, pb, { byLook = true } = {}) {
  const A = flatItems(pa); const B = flatItems(pb);
  const pairOf = new Map(); // A item -> B item, and B item -> A item
  const pair = (a, b) => { pairOf.set(a.it, b.it); pairOf.set(b.it, a.it); };
  const free = (x) => !pairOf.has(x.it);
  const place = (a, b) => (a.sig === b.sig ? 1 : 0);
  // Ties: the same neighbours, then the nearest rank, counted from both ends of the storyline (or
  // of the timeline, in another place).
  const around = (a, b) => (a.around[0] === b.around[0] ? 1 : 0) + (a.around[1] === b.around[1] ? 1 : 0);
  const near = (a, b) => -(a.sig === b.sig ? Math.abs(a.rank - b.rank) + Math.abs(a.back - b.back) : Math.abs(a.idx - b.idx) + Math.abs(a.idxBack - b.idxBack));
  // Media: the most source in common, from each medium's ranges sorted by their start.
  const media = groupsOf(A, B, (x) => {
    if (!x.it.assetUIDs?.length || x.it.sourceStartR === undefined || x.it.kind === 'generator') return null;
    x.s0 = ratSeconds(x.it.sourceStartR).toNumber();
    x.s1 = x.it.sourceEndR ? ratSeconds(x.it.sourceEndR).toNumber() : x.s0 + ratSeconds(x.it.durationR).toNumber();
    return `${x.it.kind}|${x.it.assetUIDs[0]}`;
  });
  for (const g of media) {
    g.bs.sort((x, y) => x.s0 - y.s0);
    const longest = g.bs.reduce((m, b) => Math.max(m, b.s1 - b.s0), 0);
    const from = (list, a) => { let lo = 0; let hi = list.length; while (lo < hi) { const mid = (lo + hi) >> 1; if (list[mid].s0 < a.s0 - longest) lo = mid + 1; else hi = mid; } return lo; };
    g.each = (a, fn) => { for (let i = from(g.bs, a); i < g.bs.length && g.bs[i].s0 < a.s1; i++) fn(g.bs[i]); };
    // B items of one range, in one place and between the same neighbours score alike against an
    // item but for how near they are; nearness falls off each way from the nearest, so each such
    // class gives only its KEEP nearest (the earlier first when two are as near).
    const classes = new Map();
    g.bs.forEach((b, i) => {
      b.order = i;
      const k = `${b.s0}|${b.s1}|${b.sig}|${b.around[0]}|${b.around[1]}`;
      if (!classes.has(k)) classes.set(k, { s0: b.s0, sig: b.sig, bs: [] });
      classes.get(k).bs.push(b);
    });
    const list = [...classes.values()].sort((x, y) => x.s0 - y.s0 || x.bs[0].order - y.bs[0].order);
    g.few = (a, fn) => {
      const picked = [];
      for (let c = from(list, a); c < list.length && list[c].s0 < a.s1; c++) picked.push(...nearest(list[c], a));
      picked.sort((x, y) => x.order - y.order).forEach(fn);
    };
  }
  // near(a, b) for b of a class is -(|x - p| + |x - q|), x rising along the class: its rank in its
  // place, or its index in another; p and q from a and the class.
  const nearest = (c, a) => {
    const same = c.sig === a.sig; const b0 = c.bs[0];
    const x = (b) => (same ? b.rank : b.idx);
    const p = same ? a.rank : a.idx;
    const q = same ? b0.rank + b0.back - a.back : b0.idx + b0.idxBack - a.idxBack;
    const f = (b) => Math.abs(x(b) - p) + Math.abs(x(b) - q);
    let lo = 0; let hi = c.bs.length;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (x(c.bs[mid]) < Math.min(p, q)) lo = mid + 1; else hi = mid; }
    const out = [];
    let l = lo - 1; let r = lo;
    while (out.length < KEEP && (l >= 0 || r < c.bs.length)) {
      if (r < c.bs.length && (l < 0 || f(c.bs[r]) < f(c.bs[l]))) out.push(c.bs[r++]); else out.push(c.bs[l--]);
    }
    return out;
  };
  // Between clips alike in place and source: the one that looks the same (enabled, roles, audio
  // or video only, name), as a step names a clip by what the owner sees of it. Track whether look
  // ever distinguishes two candidates in a media group with the same place and overlap: when it
  // does not, byLook: false produces the exact same pairing and needs no second pass.
  const look = (a, b) => (a.it.enabled === b.it.enabled ? 1 : 0) + (same(a.it.roles, b.it.roles) ? 1 : 0)
    + (a.it._look?.only === b.it._look?.only ? 1 : 0) + (a.it._look?.name === b.it._look?.name ? 1 : 0);
  let lookMatters = false;
  const seenByGroup = byLook ? new Map() : null;
  if (seenByGroup) {
    for (const g of media) {
      const seen = new Map();
      for (const a of g.as) seenByGroup.set(a, seen);
    }
  }
  pairUp(media, (a, b) => {
    const overlap = Math.round((Math.min(a.s1, b.s1) - Math.max(a.s0, b.s0)) * 1e6);
    if (overlap <= 0) return null;
    const pl = place(a, b);
    const lk = look(a, b);
    if (seenByGroup && !lookMatters) {
      const seen = seenByGroup.get(a);
      const k = `${pl}|${overlap}`;
      const prev = seen.get(k);
      if (prev === undefined) seen.set(k, lk);
      else if (prev !== lk) lookMatters = true;
    }
    return byLook ? [pl, overlap, lk, around(a, b), near(a, b)] : [pl, overlap, around(a, b), near(a, b), lk];
  }, pair, free);
  // Titles, generators and captions: the same template, the same text first.
  const titles = groupsOf(A, B, (x) => (['title', 'generator', 'caption'].includes(x.it.kind) ? `${x.it.kind}|${x.it.template ?? ''}` : null));
  pairUp(titles, (a, b) => [place(a, b), a.it._textDigest && a.it._textDigest === b.it._textDigest ? 1 : 0, near(a, b)], pair, free);
  // Storylines: the one holding most of the clips this one holds.
  const stories = groupsOf(A, B, (x) => (x.it.kind === 'storyline' ? 'storyline' : null));
  pairUp(stories, (a, b) => {
    const shared = a.it.items.filter((i) => b.it.items.includes(pairOf.get(i))).length;
    return shared ? [shared, place(a, b), near(a, b)] : null;
  }, pair, free);
  // Gaps: in the paired storyline, after the paired item.
  const at = new Map(B.map((x, i) => [x.it, i]));
  const where = (parent, prev) => `${parent ? at.get(parent) ?? 'none' : 'top'}|${prev ? at.get(prev) ?? 'none' : 'first'}`;
  const gapsB = new Map(B.filter((x) => x.it.kind === 'gap').map((x) => [where(x.parent, x.prev), x]));
  for (const a of A.filter((x) => x.it.kind === 'gap')) {
    const b = gapsB.get(where(a.parent && pairOf.get(a.parent), a.prev && pairOf.get(a.prev)));
    if (b && free(b) && (!a.parent || pairOf.has(a.parent)) && (!a.prev || pairOf.has(a.prev))) pair(a, b);
  }
  // Ids: shared for pairs, own for the rest.
  let n = 0;
  for (const a of A) { a.it.id = pairOf.has(a.it) ? `i${++n}` : `a${++n}`; if (pairOf.has(a.it)) pairOf.get(a.it).id = a.it.id; }
  for (const b of B) if (!b.it.id) b.it.id = `b${++n}`;
  // Transitions: named by the two items they join.
  for (const x of [...A, ...B]) {
    if (x.it.kind !== 'transition') continue;
    const i = x.list.indexOf(x.it);
    const next = x.list.slice(i + 1).find((y) => y.kind !== 'transition');
    x.it.id = `t:${x.prev?.id ?? 'start'}>${next?.id ?? 'end'}`;
  }
  // Markers: on the same item, the same text first, then in order.
  const byOwner = (p) => { const m = new Map(); for (const k of p.markers) { const l = m.get(k.owner.id) ?? []; l.push(k); m.set(k.owner.id, l); } return m; };
  const ma = byOwner(pa); const mb = byOwner(pb);
  for (const p of [pa, pb]) for (const k of p.markers) k.on = k.owner.id;
  for (const [owner, la] of ma) {
    const lb = [...(mb.get(owner) ?? [])];
    const left = [];
    for (const k of la) {
      const j = lb.findIndex((x) => x._digest === k._digest);
      if (j >= 0) { k.id = `k${++n}`; lb.splice(j, 1)[0].id = k.id; } else left.push(k);
    }
    left.forEach((k, j) => { k.id = `k${++n}`; if (lb[j]) lb[j].id = k.id; });
  }
  for (const p of [pa, pb]) for (const k of p.markers) k.id ??= `k${++n}`;
  const index = new Map(B.map((x, i) => [x.it, i]));
  return { pa, pb, pairs: A.map((a) => index.get(pairOf.get(a.it)) ?? -1).join(), lookMatters };
}

// Clone an FCPXML model so matchFcpxml can assign fresh ids without mutating the first pairing or
// re-parsing the XML; non-enumerable properties (_look, _unread, _retime, _textDigest, _digest,
// _own, _ownTemplate) are preserved and marker.owner is relinked to the cloned item.
function cloneModel(p) {
  const map = new Map();
  const cloneItem = (it) => {
    const desc = Object.getOwnPropertyDescriptors(it);
    delete desc.id;
    const copy = Object.defineProperties({}, desc);
    if (it.items) copy.items = it.items.map(cloneItem);
    if (it.connected) copy.connected = it.connected.map(cloneItem);
    map.set(it, copy);
    return copy;
  };
  const timeline = (p.timeline ?? []).map(cloneItem);
  const markers = (p.markers ?? []).map((m) => {
    const desc = Object.getOwnPropertyDescriptors(m);
    delete desc.id;
    delete desc.on;
    if (desc.owner && map.has(m.owner)) desc.owner = { ...desc.owner, value: map.get(m.owner) };
    return Object.defineProperties({}, desc);
  });
  return { ...p, timeline, markers };
}

// Re-pair two already-parsed FCPXML models (from diffFcpxml) without parsing the XML again.
// Returns null when the pairing is unchanged, skipping diffProjects as well.
export function rematchFcpxml(d, { byLook = false } = {}) {
  if (!d?.diff) return null;
  const pa = cloneModel(d.old);
  const pb = cloneModel(d.new);
  const { pairs } = matchFcpxml(pa, pb, { byLook });
  if (pairs === d.pairs) return null;
  return { diff: diffProjects(pa, pb), old: pa, new: pb, pairs };
}

// Two FCPXML files: the steps between them, with the two models whose items carry shared ids.
// label(src): a cut0 asset id for a media file, or null (in-process only).
// With no old text, the new version is compared with an empty timeline. most: the most items a
// version may hold; past it the two are not compared (diff is null) and items says how many the
// larger holds.
export function diffFcpxml(oldText, newText, { label, most = Infinity, byLook = true } = {}) {
  const key = crypto.randomBytes(32);
  const names = new Names(false);
  const pa = oldText === null || oldText === undefined ? { id: null, name: null, timeline: [], markers: [] } : readFcpxml(oldText, { key, names, label });
  const pb = readFcpxml(newText, { key, names, label });
  const items = Math.max(...[pa, pb].map((p) => { let k = 0; walkItems(p.timeline, () => { k++; }); return k; }));
  if (items > most) return { diff: null, items, old: pa, new: pb };
  const { pairs, lookMatters } = matchFcpxml(pa, pb, { byLook });
  return Object.defineProperty({ diff: diffProjects(pa, pb), old: pa, new: pb, pairs }, '_lookMatters', { value: lookMatters, enumerable: false });
}
