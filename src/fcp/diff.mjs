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

export const CUT0 = 'cut0';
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

function flatten(project) {
  const nodes = new Map();
  const seqs = new Map(); // storyline id -> ordered ids of its contained items
  const walk = (items, parent, rel) => {
    const order = [];
    for (const it of items) {
      if (!it.id) continue;
      nodes.set(it.id, { it, parent, rel });
      if (rel === 'contained') order.push(it.id);
      if (it.items) walk(it.items, it.id, 'contained');
      if (it.connected) walk(it.connected, it.id, 'connected');
    }
    if (rel === 'contained') seqs.set(parent, order);
  };
  walk(project.timeline || [], 'spine', 'contained');
  return { nodes, seqs };
}

function lcs(a, b) {
  const m = a.length; const k = b.length;
  const dp = Array.from({ length: m + 1 }, () => new Uint32Array(k + 1));
  for (let i = m - 1; i >= 0; i--) for (let j = k - 1; j >= 0; j--) dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
  const keep = new Set();
  let i = 0; let j = 0;
  while (i < m && j < k) {
    if (a[i] === b[j]) { keep.add(a[i]); i++; j++; } else if (dp[i + 1][j] >= dp[i][j + 1]) i++; else j++;
  }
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
  if (!same(a.roles, b.roles)) steps.push({ ...base, step: 'role.changed', action: 'c2pa.edited.metadata', from: a.roles ?? null, to: b.roles ?? null });
  if (a.template !== b.template) steps.push({ ...base, step: 'template.changed', action: 'c2pa.edited', from: a.template ?? null, to: b.template ?? null });
  if (a._textDigest && b._textDigest && a._textDigest !== b._textDigest) steps.push({ ...base, step: 'title.textChanged', action: 'c2pa.edited', note: 'text not read; detected by a keyed digest that never leaves the process' });
  if (a.spatialConformType !== b.spatialConformType) steps.push({ ...base, step: 'conform.changed', action: 'c2pa.edited', from: a.spatialConformType ?? null, to: b.spatialConformType ?? null });
  if (!same(a.rateConform, b.rateConform)) steps.push({ ...base, step: 'rateConform.changed', action: 'c2pa.changedSpeed', from: a.rateConform ?? null, to: b.rateConform ?? null });
  // volume
  if (!same(a.volume, b.volume)) {
    const v = (x) => (!x ? 'default (0 dB)' : 'db' in x ? { db: x.db } : { keyframes: x.keyframes, times: x.times, gain: x.values });
    steps.push({ ...base, step: 'volume.changed', action: 'c2pa.edited', from: v(a.volume), to: v(b.volume), unit: 'dB from linear gain (Final Cut display not verified)' });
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
  const A = flatten(pa); const B = flatten(pb);
  const frameHeight = frameHeightOf(pb);
  const steps = [];
  const added = [...B.nodes.keys()].filter((id) => !A.nodes.has(id));
  const removed = [...A.nodes.keys()].filter((id) => !B.nodes.has(id));
  // a removed and an added item of the same kind, lane and start under the same parent: a replacement
  const replaced = new Map();
  for (const r of removed) {
    const x = A.nodes.get(r);
    const hit = added.find((a) => {
      const y = B.nodes.get(a);
      return !replaced.has(a) && y.it.kind === x.it.kind && y.it.lane === x.it.lane && (y.it.start ?? y.it.at) === (x.it.start ?? x.it.at)
        && (y.parent === x.parent || (A.nodes.has(y.parent) ? y.parent === x.parent : true));
    });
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
    const common = new Set(orderB.filter((id) => orderA.includes(id)));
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
  // markers, matched by id
  const ma = new Map((pa.markers || []).filter((m) => m.id).map((m) => [m.id, m]));
  const mb = new Map((pb.markers || []).filter((m) => m.id).map((m) => [m.id, m]));
  for (const [id, m] of mb) {
    const x = ma.get(id);
    const base = { kind: m.kind, id, tc: m.tc, start: m.t, on: m.on };
    if (!x) { steps.push({ ...base, step: `${m.kind}.added`, action: 'c2pa.edited.metadata', textChars: m.nameChars ?? null }); continue; }
    if (x.on !== m.on || x.local !== m.local) steps.push({ ...base, step: `${m.kind}.moved`, action: 'c2pa.edited.metadata', from: { tc: x.tc, on: x.on }, to: { tc: m.tc, on: m.on } });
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

// Read two copies and diff every project they share by id (or one named pair).
export function diffCopies(oldFolder, newFolder, opts = {}) {
  for (const f of [oldFolder, newFolder]) if (isUnder(f, MOVIES)) throw new Error('refusing: copy the library first; folders under ~/Movies are not read');
  const names = new Names(!!opts.keepNames);
  const textDigestKey = crypto.randomBytes(32);
  const read = (folder) => new Library(folder, { keepNames: opts.keepNames, names, textDigestKey }).read();
  const A = read(oldFolder); const B = read(newFolder);
  const pick = (doc, id) => doc.projects.filter((p) => !id || String(p.id).startsWith(id));
  const out = { old: { catalogVersion: A.library.catalogVersion, backupDate: A.library.backupDate }, new: { catalogVersion: B.library.catalogVersion, backupDate: B.library.backupDate }, projects: [] };
  if (opts.project && opts.newProject) {
    const [pa] = pick(A, opts.project); const [pb] = pick(B, opts.newProject);
    if (!pa || !pb) throw new Error('project not found');
    out.projects.push(diffProjects(pa, pb));
  } else {
    const bIds = new Map(B.projects.map((p) => [p.id, p]));
    for (const pa of pick(A, opts.project)) {
      const pb = bIds.get(pa.id);
      if (pb) out.projects.push(diffProjects(pa, pb));
    }
    out.onlyOld = A.projects.filter((p) => !bIds.has(p.id)).map((p) => p.id);
    const aIds = new Set(A.projects.map((p) => p.id));
    out.onlyNew = B.projects.filter((p) => !aIds.has(p.id)).map((p) => p.id);
  }
  // library-level steps: projects that appear or disappear, and a catalog upgrade (Final Cut
  // rewrites the library when a newer version opens it; that is not an edit by the owner)
  out.library = [];
  if (A.library.catalogVersion !== B.library.catalogVersion) out.library.push({ step: 'library.upgraded', action: 'c2pa.converted', from: A.library.catalogVersion, to: B.library.catalogVersion });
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
