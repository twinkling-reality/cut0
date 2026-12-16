// An export over the owner's own timeline: the FCPXML file the owner exported from Final Cut Pro,
// with only a version's edits in it. The file is read with where each element sits in its text
// (fcpxml.mjs readFcpxml with { at: true }), its items become the working copy the Final Cut steps
// are made on (timeline.mjs), each edit is done on that copy, and the file is written back from its
// own text: an element the edits do not touch is copied byte for byte, one they touch keeps its own
// text with only the changed attribute values in it, a deleted one is left out, a moved one is
// copied to its new place, the pieces of a blade are copies of the clip (each with ids of its own),
// and only a new clip is written fresh. So an effect's parameters, a title's text and style,
// keywords, roles, metadata and elements cut0 has never seen come out as they went in, and a file
// read and written with no edit is the same file.
//
// Times are exact. Every item an edit touches, and what hangs on it, sits on the sequence's frames
// and is whole frames long; a clip's start sits on its media's frames, on the project's frames, or
// whole project frames from its base start (as a blade or start trim in a mixed-rate timeline
// produces), and inside its media; rate-scaled clips (conform-rate with scaleEnabled, 1 by default)
// are carried untouched like retimed clips. An edit that cannot keep to that, or that would cut
// through what cut0 cannot carry correctly, is refused with what to do instead, and nothing is
// written: cut0 never writes a change it did not make. What an edit takes with it (a transition on
// an edit point that goes, a marker on a clip that goes) is said in the answer. Every file is
// checked before it is answered (sound): each id once, each reference to an id that is there, each
// time an FCPXML time, and the primary storyline on the project's frames; a file that fails is
// refused, never written.
//
// Items are named i1, i2, ... in the order the reader walks them (each storyline in order, each
// item before what it holds and what is connected to it), so a listing and an edit name the same
// item of the same file; a blade's second piece is <item>-2 (or the id given), a new clip n1, n2, ...
// A listing holds kinds, lanes, times and cut0 asset ids only: no names, notes or words.
//
// Held media (the hold rule): an item that plays a file the caller says an agent may not edit (one
// the owner holds whole, or one cut0 cannot resolve to its own files; opaque(asset) is true) is
// kept: carried byte for byte, listed by id, kind, lane, place and length alone, left out of the
// version, and never named, cut, moved or deleted by an edit. Edits around it may move where it
// sits; nothing else of it changes, and the file written is checked for that before it is answered.

import path from 'node:path';
import { readFcpxml, resourceMaker } from '../fcpxml.mjs';
import { parseXml } from './xml.mjs';
import { walkItems } from './diff.mjs';
import { placementsOf } from './steps.mjs';
import { Timeline, PRIMARY } from './timeline.mjs';
import { Refusal, unknownFields } from '../refusal.mjs';
import { Q, seconds, readTv, ratSeconds, ratOf, tv, isOnGrid, nearestFrame, frameAtOrBefore, onGrid, conformName } from '../time.mjs';

const ZERO = new Q(0n);
// The versions of FCPXML an export carries: those whose DTD cut0 checks against.
export const CARRIED = Object.freeze(['1.10', '1.11', '1.12', '1.13', '1.14', '1.15']);
// What one call may carry: edits, or ranges of a version, and items in a base. A long film's
// timeline holds a few thousand items; these leave room for that and keep one call's work bounded.
export const MOST_EDITS = 2000;
export const MOST_RANGES = 2000;
export const MOST_ITEMS = 20000;
// Clips of one file that overlap the same ranges, past which a version is not matched to them: the
// pairing by overlap is exact up to this many, and cut0 does not guess beyond it.
const MOST_ALIKE = 300;
// Elements that may say where their sound starts and how long it runs (the FCPXML 1.14 DTD gives
// audioStart and audioDuration to asset-clip, clip, ref-clip, mc-clip and sync-clip, "to define J/L
// cuts (i.e., split edits) on composite A/V clips").
const SPLIT = new Set(['asset-clip', 'clip', 'ref-clip', 'mc-clip', 'sync-clip']);
// The element that holds an item's own time: an audition's active pick (its first item), or the item.
const PICKS = new Set(['asset-clip', 'clip', 'ref-clip', 'sync-clip', 'mc-clip', 'video', 'audio', 'title', 'gap']);
const ANCHORS = new Set(['audio', 'video', 'clip', 'title', 'caption', 'mc-clip', 'ref-clip', 'sync-clip', 'asset-clip', 'audition', 'spine', 'live-drawing']);
const MARKS = new Set(['marker', 'chapter-marker']);
// A clip's own children that are not on its frames: what it is, not what is on it.
const NOT_ON = new Set(['conform-rate', 'timeMap', 'note', 'metadata']);
// The attributes the FCPXML DTD declares as IDREF, and those that hold a time.
const IDREFS = ['ref', 'format', 'tracking', 'dataLocator', 'projectRef'];
const TIMES = ['offset', 'start', 'duration', 'audioStart', 'audioDuration', 'tcStart', 'frameDuration'];
const OPS = Object.freeze({ trim: ['item', 'start', 'duration', 'audioStart', 'audioDuration'], delete: ['item'], blade: ['item', 'at', 'as'], insert: ['after', 'asset', 'in', 'out', 'audioStart', 'audioDuration', 'as'], move: ['item', 'after'] });
const KEPT_FIX = 'is kept as it is in this timeline: cut0 does not edit it. Edit what is around it, or leave it.';

// A time on a grid of frames: the frame it is within cut0's rounding of (a microsecond, as cut0's
// own times in seconds are rounded to six places), else the frame at or before it.
const TOLERANCE = new Q(1n, 1000000n);
const close = (a, b) => { const d = a.sub(b); return (d.n < 0n ? ZERO.sub(d) : d).cmp(TOLERANCE) <= 0; };
function near(q, grid) {
  const at = onGrid(nearestFrame(q, grid), grid);
  return close(at, q) ? at : q;
}
const snap = (q, grid) => onGrid(frameAtOrBefore(near(q, grid), grid), grid);
const isScaled = (item) => (item?.rateConform ?? []).includes('scaled');

const ownOf = (el) => (el.tag === 'audition' ? el.children.find((c) => PICKS.has(c.tag)) ?? el : el);
const attr = (el, k) => (el.attrs.has(k) ? el.attrs.get(k) : null);
const timeOf = (el, k, dflt = ZERO) => { const v = attr(el, k); return v === null ? dflt : readTv(v); };
// Frame rate from a <format> element's frameDuration; null when missing or 0s.
function formatRate(fmt) {
  const v = fmt && attr(fmt, 'frameDuration');
  if (v === null || v === undefined) return null;
  const fd = readTv(v);
  return fd.n > 0n ? new Q(1n).div(fd) : null;
}
const laneOf = (el) => Number(attr(el, 'lane') ?? 0);
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const time = (v, field) => {
  try { return typeof v === 'string' && v.endsWith('s') ? ratSeconds(v) : seconds(v); } catch { throw new Refusal({ field, fix: `${typeof v === 'string' || typeof v === 'number' ? JSON.stringify(v) : 'that'} is not a time: give seconds ("12.5", "1001/30000") or an FCPXML time ("1001/30000s").` }); }
};
// A time in the file cut0 cannot read is the file's fault, said as such, not a failure of cut0.
function readable(fn) {
  try { return fn(); } catch (e) {
    if (e instanceof RangeError && /not an FCPXML time|not a time/.test(e.message)) throw new Refusal({ field: 'base', fix: 'the timeline holds a time that is not an FCPXML time, so cut0 cannot carry it exactly: export it from Final Cut Pro again.' });
    throw e;
  }
}

// The timeline of an FCPXML file, ready for edits. opaque(asset): whether an item that plays a file
// (by its cut0 asset id; null for one cut0 cannot resolve) is kept as it is.
function open(text, { label, opaque = () => false } = {}) {
  let src = String(text ?? '');
  const bom = src.startsWith('﻿');
  if (bom) src = src.slice(1);
  src = src.replace(/\r\n?/g, '\n');
  const model = readFcpxml(src, { at: true, label });
  const version = attr(model._doc.root, 'version');
  if (!CARRIED.includes(version)) throw new Refusal({ field: 'base', fix: `the timeline is FCPXML ${version}; cut0 carries ${CARRIED[0]} to ${CARRIED.at(-1)} faithfully. Export it from Final Cut Pro again in one of those versions, or export without a base.` });
  let n = 0;
  walkItems(model.timeline, (it) => { it.id = `i${++n}`; });
  if (n > MOST_ITEMS) throw new Refusal({ field: 'base', fix: `the timeline holds ${n} items; a base holds at most ${MOST_ITEMS}. Export a shorter project (or one part of it) from Final Cut Pro.` }, 413);
  model.markers.forEach((m, i) => { m.id = `m${i + 1}`; m.on = m.owner.id; });
  const placements = placementsOf(model);
  const marks = model.markers.map((m) => ({ id: m.id, on: m.on, local: ratSeconds(m.tR).sub(placements.get(m.on).start), el: m._el }));
  const rate = seconds(model.rate);
  const frame = new Q(1n).div(rate);
  const W = new Timeline(placements, marks, { left: Infinity }, frame);
  const resources = model._doc.root.children.find((c) => c.tag === 'resources');
  const byId = new Map();
  for (const r of resources?.children ?? []) if (attr(r, 'id') !== null) byId.set(attr(r, 'id'), r);
  const parent = new Map();
  const ids = new Set();
  const walk = (el) => { for (const c of el.children) { parent.set(c, el); if (attr(c, 'id') !== null) ids.add(attr(c, 'id')); walk(c); } };
  walk(model._doc.root);
  // where each item came from: its element, the element of its own time, and its own time then
  const from = new Map();
  for (const [id, p] of placements) if (p.kind !== 'transition') from.set(id, { el: p.item._el, own: ownOf(p.item._el), own0: W.get(id).own0, rate: p.sourceRate ?? rate });
  const tcStart = ratSeconds(model.tcStart);
  const t = { src, bom, model, placements, W, rate, frame, resources, byId, parent, ids, from, tcStart, label, fresh: new Map(), touched: new Set(), edited: new Set(), notes: [], made: [], newRes: null, split: new Map(), next: new Map() };
  // each transition's offset less its edit point, in its storyline's time
  t.lead = new Map([...W.trans].map(([id, tr]) => [id, timeOf(placements.get(id).item._el, 'offset').sub(lineTime(t, tr.line, W.pointOf(id)))]));
  t.shown = new Map([...W.trans].map(([id]) => [id, placements.get(id).start.sub(W.pointOf(id))]));
  t.anchor0 = new Map([...W.items].map(([id, x]) => [id, x.anchor]));
  keptOf(t, opaque);
  return t;
}

// The items kept as they are, and the resources they play: an item is kept when what it plays, by
// its own element and the compound or multicam media it names (connected items and storylines
// inside it aside, as they are items of their own), holds a file opaque says so of.
function keptOf(t, opaque) {
  const items = new Set([...t.from.values()].map((f) => f.el));
  const refs = new Set(); // resource ids an agent may not edit: assets, and media that play one
  const assetIs = new Map(); // asset resource id -> what the reader calls its media: its cut0 asset id, or a placeholder
  for (const [id, r] of t.byId) {
    if (r.tag !== 'asset') continue;
    const reps = r.children.filter((c) => c.tag === 'media-rep');
    const file = attr(reps.find((m) => attr(m, 'kind') !== 'proxy-media') ?? reps[0] ?? r, 'src');
    assetIs.set(id, t.model._doc.media.get(id)?.label ?? null);
    if (opaque(file ? t.label?.(file) ?? null : null)) refs.add(id);
  }
  const mediaKept = new Map();
  const inner = (el, seen) => {
    const ref = attr(el, 'ref');
    if (ref !== null && (refs.has(ref) || (t.byId.get(ref)?.tag === 'media' && mediaHolds(ref, seen)))) return true;
    return el.children.some((c) => inner(c, seen));
  };
  const mediaHolds = (id, seen = new Set()) => {
    if (mediaKept.has(id)) return mediaKept.get(id);
    if (seen.has(id)) return false;
    seen.add(id);
    const v = inner(t.byId.get(id), seen);
    mediaKept.set(id, v);
    if (v) refs.add(id);
    return v;
  };
  for (const [id, r] of t.byId) if (r.tag === 'media') mediaHolds(id);
  const plays = (el) => {
    const ref = attr(el, 'ref');
    if (ref !== null && refs.has(ref)) return true;
    return el.children.some((c) => !items.has(c) && plays(c));
  };
  t.assetIs = assetIs;
  t.keptRefs = refs;
  const kept = new Set([...t.from].filter(([, f]) => plays(f.el)).map(([id]) => id));
  // what is inside a kept item or connected to it is carried with it, and kept too
  const els = new Set([...kept].map((id) => t.from.get(id).el));
  const inside = (el) => { for (let p = t.parent.get(el); p; p = t.parent.get(p)) if (els.has(p)) return true; return false; };
  t.keptTop = [...kept].filter((id) => !inside(t.from.get(id).el));
  for (const [id, f] of t.from) if (!kept.has(id) && inside(f.el)) kept.add(id);
  t.kept = kept;
}

// A time of the timeline in a storyline's own time: the primary storyline's runs from the
// sequence's tcStart; a connected storyline's from 0 at its start.
function lineTime(t, line, at) { return line === PRIMARY ? t.tcStart.add(at) : at.sub(t.W.start(line)); }

// The items of a timeline as an export names them: id, kind, lane, what holds it (in: the storyline
// it is in; on: the item it is connected to), its place in the timeline (at) and its length, its own
// time at its first frame as FCPXML gives it (start: the time an edit's start is in), the first
// frame of its media it shows (source), and its media as a cut0 asset id (asset) when known. A kept
// item is id, kind, lane, place and length alone, with kept: true.
export function itemsOf(text, opts = {}) { return readable(() => itemsOfT(open(text, opts))); }
function itemsOfT(t) {
  return [...t.placements.values()].map((p) => {
    if (t.kept.has(p.id)) return { id: p.id, kind: p.kind, lane: p.lane, at: ratOf(p.start), duration: ratOf(p.duration), kept: true };
    const own = p.kind === 'transition' ? null : ownOf(p.item._el);
    return {
      id: p.id, kind: p.kind, lane: p.lane, ...(p.parent ? { [p.rel === 'connected' ? 'on' : 'in']: p.parent } : {}),
      at: ratOf(p.start), duration: ratOf(p.duration), ...(own && p.kind !== 'storyline' ? { start: tv(timeOf(own, 'start')) } : {}),
      ...(p.sourceIn !== null ? { source: ratOf(p.sourceIn) } : {}), ...(p.assets?.length ? { asset: p.assets[0] } : {}),
      ...(p.item.retimed ? { retimed: true } : {}), ...(isScaled(p.item) ? { rateScaled: true } : {}),
    };
  });
}

// A base described once: its items, its version and what a drop keeps of it (sound, or refused).
export function describe(text, opts = {}) {
  return readable(() => {
    const t = open(text, opts);
    const problems = soundness(t.bom ? text.slice(1) : text);
    if (problems.length) throw new Refusal({ field: 'base', fix: `the file is not one cut0 can carry exactly (${problems[0]}): export it from Final Cut Pro again.` });
    return { items: itemsOfT(t), version: versionOfT(t), count: t.placements.size };
  });
}

// ---------- edits ----------

export function unknownEditFields(e, field) {
  if (!e || typeof e !== 'object' || Array.isArray(e)) return [];
  const op = e.op ?? 'trim';
  if (typeof op !== 'string' || !Object.hasOwn(OPS, op)) return [];
  const allowed = ['op', ...OPS[op]];
  return unknownFields(e, allowed, { prefix: field }).map((p) => {
    const k = p.field.slice(field.length + 1);
    return {
      ...p,
      fix: `${k} is not something ${op === 'trim' ? 'a trim' : `a ${op}`} takes. Accepted fields: ${allowed.join(', ')}.`,
    };
  });
}

function opOf(e, field) {
  const op = e.op ?? 'trim';
  if (typeof op !== 'string' || !Object.hasOwn(OPS, op)) throw new Refusal({ field: `${field}.op`, fix: `op is one of ${Object.keys(OPS).join(', ')} (trim when left out).` });
  const bad = unknownEditFields(e, field);
  if (bad.length) throw new Refusal(bad);
  // a trim says what it changes; one that names the item alone is a slip, never "1 edit"
  if (op === 'trim' && !OPS.trim.some((k) => k !== 'item' && e[k] !== undefined)) throw new Refusal({ field, fix: 'a trim gives the item and what it changes: start, duration, audioStart or audioDuration.' });
  return op;
}
function need(t, id, field) {
  if (typeof id !== 'string' || !t.W.has(id)) throw new Refusal({ field, fix: `${JSON.stringify(id)} is not an item of this timeline: name one from its listing (i1, i2, ...).` }, 404);
  if (t.kept.has(id)) throw new Refusal({ field, fix: `${id} ${KEPT_FIX}` });
  return t.W.get(id);
}
const named = (t, id) => `${id} (${t.W.get(id).kind})`;
// A new id: the one given, or the first free one of make(1), make(2), ..., counted on from the last
// one made, so many edits cost no more each.
const newId = (t, field, as, make) => {
  let id = as ?? null;
  if (id === null) {
    const key = make(0);
    let n = t.next.get(key) ?? 1;
    while (t.W.has(make(n)) || t.from.has(make(n)) || t.ids.has(make(n))) n++;
    t.next.set(key, n + 1);
    id = make(n);
  }
  if (typeof id !== 'string' || !/^[\w-]{1,40}$/.test(id) || t.W.has(id) || (as !== undefined && t.from.has(id))) throw new Refusal({ field: `${field}.as`, fix: `as names what the edit makes: a new id like "${make(2)}".` });
  return id;
};

function apply(t, e, i) {
  const field = `edits[${i}]`;
  if (!e || typeof e !== 'object' || Array.isArray(e)) throw new Refusal({ field, fix: 'each edit is an object: {"item": "i3", "start", "duration"} (a trim), or {"op": "delete" | "blade" | "insert" | "move", ...}.' });
  const op = opOf(e, field);
  const { W } = t;
  if (op === 'insert') { insert(t, e, field); return; }
  const x = need(t, e.item, `${field}.item`);
  if (op === 'delete') {
    const inner = [...W.kidsDeep(e.item), ...(x.kind === 'storyline' ? W.line(e.item) : [])];
    const keep = inner.find((k) => t.kept.has(k));
    if (keep) throw new Refusal({ field: `${field}.item`, fix: `deleting ${e.item} takes ${keep} with it, and ${keep} ${KEPT_FIX}` });
    const gone = W.delete(e.item);
    // the transitions of a storyline that goes go with it
    for (const [k, tr] of W.trans) if (tr.line !== PRIMARY && !W.lines.has(tr.line)) { W.trans.delete(k); gone.push(k); }
    for (const k of gone) {
      if (t.lead.has(k)) t.notes.push(`The transition ${k} on an edge of ${e.item} goes with it.`);
      else if (/^m\d+$/.test(k)) t.notes.push(`The marker ${k} on ${e.item} goes with it.`);
      else t.notes.push(`${k}, ${x.kind === 'storyline' ? 'in' : 'connected to'} ${e.item}, goes with it.`);
    }
    t.touched.add(e.item);
    return;
  }
  if (op === 'move') {
    if (x.line !== PRIMARY) throw new Refusal({ field, fix: `${named(t, e.item)} is not in the primary storyline: cut0 moves clips of the primary storyline, to just after another (after) or to its start (after: null).` });
    const after = e.after ?? null;
    if (after !== null && (typeof after !== 'string' || !W.has(after) || W.get(after).line !== PRIMARY || after === e.item)) throw new Refusal({ field: `${field}.after`, fix: 'after is another item of the primary storyline, or null for its start.' }, typeof after === 'string' && !W.has(after) ? 404 : 422);
    // a move to where it is already changes nothing, and takes nothing with it
    if (W.before(e.item) === after) { t.notes.push(`${e.item} is already there: the move changes nothing.`); return; }
    for (const k of W.moveAfter(e.item, after, PRIMARY)) t.notes.push(`The transition ${k} on an edit point ${e.item} leaves or comes to goes.`);
    t.touched.add(e.item);
    return;
  }
  if (x.kind === 'storyline') throw new Refusal({ field, fix: `${named(t, e.item)} is a storyline: its length is its clips'; edit them instead.` });
  if (x.map) throw new Refusal({ field, fix: `${named(t, e.item)} has a speed change: cut0 does not trim or blade a retimed clip, since its source runs through its time map. Do it in Final Cut Pro, or leave this clip as it is.` });
  if (isScaled(x.item)) throw new Refusal({ field, fix: `${named(t, e.item)} has scaled rate conform (conform-rate with scaleEnabled): cut0 does not trim or blade a rate-scaled clip, since its playback speed is scaled to the project's rate. Do it in Final Cut Pro, or leave this clip as it is.` });
  if (op === 'blade') {
    if (x.line === null) throw new Refusal({ field, fix: `${named(t, e.item)} is connected: cut0 blades the clips of a storyline. Blade a connected clip in Final Cut Pro, or trim it.` });
    if (t.from.get(e.item).el?.tag === 'audition') throw new Refusal({ field, fix: `${named(t, e.item)} is an audition: cut0 does not blade one, since each of its takes would need cutting. Do it in Final Cut Pro.` });
    const s0 = startOf(t, e.item);
    const k = time(e.at, `${field}.at`).sub(s0);
    if (k.n <= 0n || k.cmp(W.duration(e.item)) >= 0) throw new Refusal({ field: `${field}.at`, fix: `at is a time of ${e.item}'s own time (as its start is) inside it, after its first frame: between ${tv(s0)} and ${tv(s0.add(W.duration(e.item)))}.` });
    if (!isOnGrid(k, t.rate)) throw new Refusal({ field: `${field}.at`, fix: `at falls between two of the project's frames: give a whole number of frames (${ratOf(t.frame)} each) from ${e.item}'s start, ${tv(s0)}.` });
    const as = newId(t, field, e.as, (n) => `${e.item}-${n + 1}`);
    W.blade(e.item, k, e.item, as);
    t.from.set(as, { ...t.from.get(e.item), piece: true });
    if (t.fresh.has(e.item)) t.fresh.set(as, t.fresh.get(e.item));
    t.touched.add(e.item).add(as);
    t.made.push(as);
    return;
  }
  if (t.edited.has(e.item)) throw new Refusal({ field, fix: `${e.item} has a trim already: give each item one trim, with all it changes.` });
  t.edited.add(e.item);
  if (e.start !== undefined) {
    const s = time(e.start, `${field}.start`);
    const now = startOf(t, e.item);
    if (s.n < 0n) throw new Refusal({ field: `${field}.start`, fix: `a start is a time from 0s on; ${e.item} starts at ${tv(now)}.` });
    const k = s.sub(now);
    if (k.cmp(W.duration(e.item)) >= 0) throw new Refusal({ field: `${field}.start`, fix: `${named(t, e.item)} is ${ratOf(W.duration(e.item))} long: a start that far in leaves nothing of it.` });
    if (k.n !== 0n) W.trimStart(e.item, k);
  }
  if (e.duration !== undefined) W.setDuration(e.item, time(e.duration, `${field}.duration`));
  if (e.audioStart !== undefined || e.audioDuration !== undefined) {
    const f = t.from.get(e.item);
    if (f.fresh) {
      const r = t.fresh.get(e.item).res;
      if (!r.video || !r.sound) throw new Refusal({ field, fix: `${named(t, e.item)} has ${r.video ? 'no sound' : 'no picture'}, so its sound cannot start or end apart from its picture.` });
    } else if (!SPLIT.has(f.own.tag)) throw new Refusal({ field, fix: `${named(t, e.item)} is a <${f.own.tag}>; FCPXML gives a split edit (audioStart, audioDuration) only to clips that hold picture and sound: asset-clip, clip, ref-clip, mc-clip and sync-clip.` });
    t.split.set(e.item, { start: e.audioStart === undefined ? undefined : time(e.audioStart, `${field}.audioStart`), duration: e.audioDuration === undefined ? undefined : time(e.audioDuration, `${field}.audioDuration`) });
  }
  t.touched.add(e.item);
}

// An item's own time at its first frame as the file will give it (its start attribute).
function startOf(t, id) {
  const f = t.from.get(id);
  const x = t.W.get(id);
  return f.fresh ? x.own0 : timeOf(f.own, 'start').add(x.own0.sub(f.own0));
}

// The resource a new clip plays: the timeline's own asset of that media, or a new one.
function resourceFor(t, asset, field) {
  for (const [id, a] of t.assetIs) {
    if (a !== asset || a === null || t.keptRefs.has(id)) continue;
    const r = t.byId.get(id);
    const f = t.byId.get(attr(r, 'format'));
    const fr = formatRate(f);
    const video = attr(r, 'hasVideo') === '1' || (attr(r, 'hasVideo') === null && attr(r, 'hasAudio') !== '1' && Boolean(fr));
    return { id, start: timeOf(r, 'start'), whole: attr(r, 'duration') === null ? null : timeOf(r, 'duration'), grid: fr && video ? fr : t.rate, video, sound: attr(r, 'hasAudio') === '1', fmt: attr(r, 'format'), name: attr(r, 'name') ?? id };
  }
  const m = typeof asset === 'string' ? t.media?.(asset) : null;
  if (!m) throw new Refusal({ field: `${field}.asset`, fix: `${JSON.stringify(asset)} is not media of this timeline or of the project: give a cut0 asset id from find.` }, 404);
  if (m.asset.type === 'image' || (m.asset.type === 'video' && !m.asset.rate)) throw new Refusal({ field: `${field}.asset`, fix: `${asset} is a still or has no frame rate in its probe: a clip of video or sound goes in.` });
  if (!t.newRes) {
    let n = 0;
    t.newRes = resourceMaker(() => { let id; do id = `r${++n}`; while (t.ids.has(id)); t.ids.add(id); return id; });
  }
  const a = t.newRes.assetFor({ asset: m.asset, src: m.src });
  return { id: a.id, start: a.start, whole: a.whole, grid: m.asset.type === 'video' ? a.grid : t.rate, video: m.asset.type === 'video', sound: !!m.asset.sound, fmt: a.fmt, name: path.parse(m.src).name, tc: /;|,/.test(m.asset.timecode ?? '') ? 'DF' : 'NDF' };
}

// A new clip after an item of the primary storyline (null: at its start), from a range of a medium:
// in and out in seconds on it, as a version's range gives them; its in-point on the medium's frame
// at or before it, its length the nearest whole number of the project's frames, as the ranges
// export does.
function insert(t, e, field) {
  const { W } = t;
  if (e.after !== null && e.after !== undefined && (typeof e.after !== 'string' || !W.has(e.after) || W.get(e.after).line !== PRIMARY)) throw new Refusal({ field: `${field}.after`, fix: 'after is an item of the primary storyline, or null for its start.' }, typeof e.after === 'string' && !W.has(e.after) ? 404 : 422);
  const r = resourceFor(t, e.asset, field);
  const tIn = time(e.in, `${field}.in`);
  const tOut = time(e.out, `${field}.out`);
  let frames = nearestFrame(tOut.sub(tIn), t.rate);
  if (tIn.n < 0n || frames < 1n) throw new Refusal({ field, fix: 'in is a time from 0 on, and out at least a frame later.' });
  const from = snap(tIn, r.grid);
  // rounding to whole frames of the project can pass the media's end by a frame: it ends on its last whole frame, as the ranges export does
  if (r.whole) { const room = frameAtOrBefore(r.whole.sub(from), t.rate); if (frames > room && frames - room <= 1n && room >= 1n) frames = room; }
  const own = r.start.add(from);
  const as = newId(t, field, e.as, (n) => `n${n}`);
  const L = W.line(PRIMARY);
  const index = e.after === null || e.after === undefined ? 0 : L.indexOf(e.after) + 1;
  for (const k of W.insert(PRIMARY, index, { id: as, kind: 'clip', assets: [e.asset], src: own, own0: own, dur: onGrid(frames, t.rate), sourceRate: r.grid })) t.notes.push(`The transition ${k} on the edit point where ${as} comes in goes.`);
  t.fresh.set(as, { res: r });
  t.from.set(as, { own0: own, rate: r.grid, fresh: true });
  if (e.audioStart !== undefined || e.audioDuration !== undefined) {
    if (!r.video || !r.sound) throw new Refusal({ field, fix: `${e.asset} has ${r.video ? 'no sound' : 'no picture'}, so its sound cannot start or end apart from its picture.` });
    const aIn = e.audioStart === undefined ? tIn : time(e.audioStart, `${field}.audioStart`);
    const aLen = e.audioDuration === undefined ? tOut.sub(aIn) : time(e.audioDuration, `${field}.audioDuration`);
    // the sound's edges on the project's frames from the picture's
    t.split.set(as, { start: own.sub(onGrid(nearestFrame(tIn.sub(aIn), t.rate), t.rate)), duration: onGrid(nearestFrame(aLen, t.rate), t.rate) });
  }
  t.touched.add(as);
  t.made.push(as);
}

// ---------- what cut0 cannot carry ----------

// The media of an item: its asset resource's start and length, when it has one.
function mediaAt(t, id) {
  const f = t.from.get(id);
  if (f.fresh) { const r = t.fresh.get(id).res; return { a0: r.start, whole: r.whole }; }
  const asset = t.byId.get(attr(f.own, 'ref'));
  if (asset?.tag !== 'asset') return { a0: null, whole: null };
  return { a0: timeOf(asset, 'start'), whole: attr(asset, 'duration') === null ? null : timeOf(asset, 'duration') };
}

// After the edits: each item they touched, and what hangs on it, on the project's frames, inside
// its media, with what is connected to it on its frames and each transition within its clips and
// their media; else a refusal in plain words with what to do.
function check(t) {
  const { W, rate } = t;
  const problems = [];
  const pos = W.layout();
  const look = new Set();
  const add = (id) => {
    if (!W.has(id) || look.has(id)) return;
    look.add(id);
    const x = W.get(id);
    for (const k of x.kids) add(k);
    if (x.kind === 'storyline') for (const k of W.line(id)) add(k);
  };
  for (const id of t.touched) add(id);
  for (const id of look) {
    const x = W.get(id);
    const f = t.from.get(id);
    const say = named(t, id);
    if (x.kind !== 'storyline') {
      if (x.dur.n <= 0n || !isOnGrid(x.dur, rate)) problems.push({ field: id, fix: `${say} would be ${ratOf(x.dur)} long: a length is a whole number of the project's frames (${rate} a second), at least one (${ratOf(t.frame)}).` });
      else if (!isOnGrid(pos.get(id), rate)) problems.push({ field: id, fix: `${say} would start between two of the project's frames (at ${ratOf(pos.get(id))}): cut by whole frames of the project (${ratOf(t.frame)} each).` });
    } else if (x.parent && !isOnGrid(pos.get(id), rate)) {
      problems.push({ field: id, fix: `${say} would start between two of the project's frames (at ${ratOf(pos.get(id))}): cut by whole frames of the project (${ratOf(t.frame)} each).` });
    }
    // its own start, on its media's frames or the project's frames (or whole project frames from
    // its base start, as a blade or start trim in a mixed-rate project produces), and inside its media
    const { a0, whole } = mediaAt(t, id);
    const start = startOf(t, id);
    if (!x.own0.eq(f.own0) || f.piece) {
      const oldStart = f.fresh ? f.own0 : timeOf(f.own, 'start');
      const base = a0 ?? oldStart;
      const on = isOnGrid(start.sub(base), f.rate) || isOnGrid(start.sub(oldStart), rate) || isOnGrid(start.sub(base), rate);
      if (!on) problems.push({ field: id, fix: `${say} would start at ${ratOf(start)}, between two frames of its media (${f.rate} a second)${f.rate.eq(rate) ? '' : ` and of the project (${rate} a second)`}: give a start a whole number of frames from ${ratOf(base)}${f.rate.eq(rate) ? '' : ` or from its start (${ratOf(oldStart)})`}.` });
    }
    if (a0 !== null && !x.map && !isScaled(x.item) && (start.cmp(a0) < 0 || (whole && start.add(x.dur).cmp(a0.add(whole)) > 0))) problems.push({ field: id, fix: `${say} would play ${ratOf(start)} to ${ratOf(start.add(x.dur))} of its media, which runs ${ratOf(a0)} to ${whole ? ratOf(a0.add(whole)) : 'its end'}: keep it inside the media.` });
    // a connected item hangs on a frame of what it is connected to
    if (x.parent && W.has(x.parent) && !(t.anchor0.get(id)?.eq?.(x.anchor))) {
      const off = x.anchor.sub(W.get(x.parent).own0);
      if (off.n < 0n || off.cmp(W.duration(x.parent)) > 0) problems.push({ field: id, fix: `this edit of ${id} would connect it ${off.n < 0n ? 'before the first frame' : 'after the last frame'} of ${named(t, x.parent)}, where nothing can hang: cut ${id} less, or move it in Final Cut Pro.` });
    }
    // what hangs on it stays on it
    for (const k of x.kids) {
      const off = W.get(k).anchor.sub(x.own0);
      if (off.n < 0n || off.cmp(W.duration(id)) > 0) problems.push({ field: id, fix: `this edit of ${id} cuts off the frame where ${named(t, k)}, lane ${W.get(k).lane}, is connected, so where ${k} would go is not sure. Move or delete ${k} first, or cut ${id} less.` });
    }
    // a split edit it has keeps its sound where it was only when told where it goes
    if (!f.fresh && ['audioStart', 'audioDuration'].some((k) => attr(f.own, k) !== null) && !t.split.has(id) && (!x.own0.eq(f.own0) || f.piece || !x.dur.eq(t.placements.get(id).duration))) {
      problems.push({ field: id, fix: `${say} has a split edit (its sound starts or ends apart from its picture): give its audioStart and audioDuration with the edit, so cut0 does not guess where its sound goes.` });
    }
    // footage it did not play before: what is on the whole clip covers it now, and the answer says so
    if (!f.fresh && !f.piece && x.kind !== 'storyline' && f.own.children.some((c) => !NOT_ON.has(c.tag))) {
      const was0 = timeOf(f.own, 'start'); const was1 = was0.add(t.placements.get(id).duration);
      const now1 = start.add(x.dur);
      if (start.cmp(was0) < 0 || now1.cmp(was1) > 0) t.notes.push(`${id} now plays ${start.cmp(was0) < 0 ? `${ratOf(start)} to ${ratOf(was0)}` : ''}${start.cmp(was0) < 0 && now1.cmp(was1) > 0 ? ' and ' : ''}${now1.cmp(was1) > 0 ? `${ratOf(was1)} to ${ratOf(now1)}` : ''} of its own time, which it did not play before: what is on the whole clip (its effects and adjustments) covers that footage too, while its markers and connected items stay on the frames they were on.`);
    }
  }
  for (const [id, tr] of W.trans) {
    for (const side of [tr.l, tr.r]) if (side !== null && look.has(side) && W.duration(side).cmp(tr.dur) < 0) problems.push({ field: side, fix: `${named(t, side)} would be ${ratOf(W.duration(side))} long, shorter than the ${ratOf(tr.dur)} transition ${id} on its edge: shorten or delete the transition in Final Cut Pro first, or cut less.` });
    // the media a transition plays past the edit point, from the clip on each side
    const lead = t.lead.get(id);
    if (!lead) continue;
    const after = lead.add(tr.dur); const before = ZERO.sub(lead);
    for (const [side, want, end] of [[tr.l, after, true], [tr.r, before, false]]) {
      if (side === null || !look.has(side) || want.n <= 0n || W.get(side).kind !== 'clip' || W.get(side).map || isScaled(W.get(side).item)) continue;
      const { a0, whole } = mediaAt(t, side);
      if (a0 === null || (end && !whole)) continue;
      const have = (s, d) => (end ? a0.add(whole).sub(s.add(d)) : s.sub(a0));
      const f = t.from.get(side);
      const now = have(startOf(t, side), W.duration(side));
      const was = f.fresh || f.piece ? null : have(timeOf(f.own, 'start'), t.placements.get(side).duration);
      if (now.cmp(want) < 0 && (was === null || now.cmp(was) < 0)) problems.push({ field: side, fix: `${named(t, side)} would have ${ratOf(now.n < 0n ? ZERO : now)} of media ${end ? 'after its end' : 'before its start'}, and the transition ${id} on that edge plays ${ratOf(want)} of it: cut less, or delete the transition in Final Cut Pro first.` });
    }
  }
  for (const [id, s] of t.split) if (W.has(id)) problems.push(...splitProblems(t, id, s, pos));
  if (problems.length) throw new Refusal(problems);
}

// A split edit: the sound from audioStart for audioDuration in the clip's own time, its edges on the
// project's frames, at least a frame long, inside its media, and in the primary storyline no earlier
// than the timeline's start. A split edit the clip has already is no change.
function splitProblems(t, id, s, pos) {
  const { W, rate } = t;
  const x = W.get(id);
  const f = t.from.get(id);
  const start = startOf(t, id);
  s.at = s.start ?? (f.fresh || attr(f.own, 'audioStart') === null ? start : timeOf(f.own, 'audioStart'));
  s.len = s.duration ?? (f.fresh || attr(f.own, 'audioDuration') === null ? x.dur : timeOf(f.own, 'audioDuration'));
  const field = `${id}.audioStart`;
  if (!isOnGrid(s.at.sub(start), rate) || !isOnGrid(s.len, rate) || s.len.n <= 0n) return [{ field, fix: `the sound of ${id} starts and ends on the project's frames (${rate} a second): give audioStart a whole number of frames from its start (${tv(start)}) and an audioDuration of at least one frame.` }];
  const { a0, whole } = mediaAt(t, id);
  if (a0 !== null && (s.at.cmp(a0) < 0 || (whole && s.at.add(s.len).cmp(a0.add(whole)) > 0))) return [{ field, fix: `the sound of ${id} would run ${ratOf(s.at)} to ${ratOf(s.at.add(s.len))} of its media, which runs ${ratOf(a0)} to ${whole ? ratOf(a0.add(whole)) : 'its end'}: keep audioStart and audioDuration inside the media.` }];
  if (x.line === PRIMARY && pos.get(id).add(s.at.sub(start)).n < 0n) return [{ field, fix: `the sound of ${id} would start ${ratOf(start.sub(s.at))} before its picture, which is before the timeline starts: start it no earlier than ${tv(start.sub(pos.get(id)))}.` }];
  return [];
}

// ---------- writing ----------

// The white space, comments and processing instructions between two children, or null for text.
const between = (w) => (/^(?:\s|<!--[\s\S]*?-->|<\?[\s\S]*?\?>)*$/.test(w) ? w : null);
const trailingSpace = (w) => /\s*$/.exec(w)[0];

// The new text, from the old. A node is an element of the old text written from its own text, with
// changed attribute values (attrs) and, when what it holds changes, the children given (kids: nodes,
// or new text); or a new clip (fresh).
function write(t) {
  const { W, src, rate } = t;
  const plans = new Map(); // element -> its node, for an element changed in its own place
  const dirty = new Set(); // the elements around one that changes
  const plan = (el) => {
    if (!plans.has(el)) { plans.set(el, { el, attrs: new Map() }); for (let p = t.parent.get(el); p && !dirty.has(p); p = t.parent.get(p)) dirty.add(p); }
    return plans.get(el);
  };
  // an attribute is written where it changes; one the element leaves out (FCPXML gives it a
  // value then: 0s for an offset or a start, the media's length for an asset-clip's duration) stays
  // left out while its value is that one
  const set = (attrs, el, k, q, id, implied = ZERO) => {
    if (q.n < 0n) throw new Refusal({ field: id, fix: `this edit would put the ${k} of ${id} at ${ratOf(q)}, before 0s, which FCPXML cannot say: cut less.` });
    if (!el) { attrs.set(k, tv(q)); return; }
    if (attr(el, k) === null) { if (implied === null || !q.eq(implied)) attrs.set(k, tv(q)); return; }
    if (!readTv(attr(el, k)).eq(q)) attrs.set(k, tv(q));
  };
  const pos = W.layout();
  const nodes = new Map(); // item id -> the node it is written as
  // the pieces of each clip cut in pieces, and the transitions on each edit point
  const pieces = new Map();
  for (const k of W.items.keys()) { const f = t.from.get(k); if (!f.fresh) { if (!pieces.has(f.el)) pieces.set(f.el, []); pieces.get(f.el).push(k); } }
  const onPoint = new Map();
  for (const [k, tr] of W.trans) { const key = `${tr.line}\u0000${tr.l}\u0000${tr.r}`; if (!onPoint.has(key)) onPoint.set(key, []); onPoint.get(key).push(k); }

  // each item's place, start, length and sound
  for (const [id, x] of W.items) {
    const f = t.from.get(id);
    const offset = x.line !== null ? lineTime(t, x.line, pos.get(id)) : startOf(t, x.parent).add(x.anchor.sub(W.get(x.parent).own0));
    if (f.fresh) { nodes.set(id, { fresh: id, offset }); continue; }
    const node = f.piece ? { el: f.el, attrs: new Map(), piece: id } : plan(f.el);
    const ownAttrs = f.piece || f.el === f.own ? node.attrs : plan(f.own).attrs;
    const was = (el) => (f.piece ? null : el);
    set(node.attrs, was(f.el), 'offset', offset, id);
    if (x.kind !== 'storyline') {
      set(ownAttrs, was(f.own), 'start', startOf(t, id), id);
      set(ownAttrs, was(f.own), 'duration', x.dur, id, t.placements.get(id)?.duration ?? null);
    }
    const s = t.split.get(id);
    if (s) { set(ownAttrs, was(f.own), 'audioStart', s.at, id, null); set(ownAttrs, was(f.own), 'audioDuration', s.len, id, null); }
    nodes.set(id, f.piece ? node : { el: f.el });
  }
  for (const [id, tr] of W.trans) {
    const el = t.placements.get(id).item._el;
    set(plan(el).attrs, el, 'offset', lineTime(t, tr.line, W.pointOf(id)).add(t.lead.get(id)), id);
  }

  // what an element holds, where that changes: a clip's connected items and markers, each where
  // it was among the clip's own children (a piece of a clip holds those on it, and the clip's
  // settings and effects all, with ids of its own); each storyline's items, with its transitions on
  // their edit points
  for (const [id, x] of W.items) {
    const f = t.from.get(id);
    if (f.fresh || x.kind === 'storyline') continue;
    const kids = new Set(x.kids.map((k) => t.from.get(k).el));
    const marks = new Set([...(W.marked.get(id) ?? [])].map((k) => W.marks.get(k).item.el));
    const copy = pieceOf(t, id, pieces.get(f.el));
    const held = (c) => (ANCHORS.has(c.tag) && laneOf(c) !== 0 ? kids.has(c) : MARKS.has(c.tag) ? marks.has(c) : true);
    if (!f.piece && !copy && f.own.children.every(held)) continue;
    const node = f.piece ? nodes.get(id) : plan(f.own);
    node.kids = f.own.children.filter(held).map((c) => ((ANCHORS.has(c.tag) && laneOf(c) !== 0) || MARKS.has(c.tag) ? { el: c } : copy?.(c) ?? { el: c }));
  }
  for (const [key, L] of W.lines) {
    const el = key === PRIMARY ? t.model._doc.sequence.children.find((c) => c.tag === 'spine') : t.from.get(key)?.el;
    const want = [];
    const at = (l, r) => (onPoint.get(`${key}\u0000${l}\u0000${r}`) ?? []).map((k) => ({ el: t.placements.get(k).item._el }));
    if (L.length) want.push(...at(null, L[0]));
    L.forEach((id, i) => want.push(nodes.get(id), ...at(id, L[i + 1] ?? null)));
    const orig = el.children.filter((c) => c.tag === 'transition' || (laneOf(c) === 0 && (ANCHORS.has(c.tag) || c.tag === 'gap')));
    if (want.length === orig.length && want.every((n, i) => n.el === orig[i] && !n.piece && !n.fresh)) continue;
    const origSet = new Set(orig);
    plan(el).kids = [...want, ...el.children.filter((c) => !origSet.has(c)).map((c) => ({ el: c }))];
  }
  // the sequence's length, and the media new clips play
  const seq = t.model._doc.sequence;
  if (attr(seq, 'duration') !== null && !W.length.eq(t.length0)) set(plan(seq).attrs, seq, 'duration', timeOf(seq, 'duration').add(W.length.sub(t.length0)), 'sequence');
  if (t.newRes?.lines.length) plan(t.resources).kids = [...t.resources.children.map((c) => ({ el: c })), ...t.newRes.lines.map((l) => ({ text: l.split('\n').map((x) => x.replace(/^ {4}/, '')).join('\n') }))];

  // ---- render ----
  const pretty = /\n[ \t]+</.test(src);
  const indentOf = (el) => { const i = src.lastIndexOf('\n', el.at.start) + 1; const w = src.slice(i, el.at.start); return /^[ \t]*$/.test(w) ? w : ''; };
  const head = (el, attrs) => {
    let h = src.slice(el.at.start, el.at.close);
    for (const [from, to, v] of [...attrs].filter(([k]) => el.at.values.has(k)).map(([k, v]) => [...el.at.values.get(k), v]).sort((p, q) => q[0] - p[0])) h = h.slice(0, from - el.at.start) + esc(v) + h.slice(to - el.at.start);
    for (const [k, v] of attrs) if (!el.at.values.has(k)) h += ` ${k}="${esc(v)}"`;
    return h;
  };
  const fresh = (id, offset, indent) => {
    const x = W.get(id);
    const r = t.fresh.get(id).res;
    const s = t.split.get(id);
    const conform = r.video && !r.grid.eq(rate) ? conformName(r.grid) : null;
    const a = { ref: r.id, offset: tv(offset), name: r.name, start: tv(x.own0), duration: tv(x.dur), ...(s ? { audioStart: tv(s.at), audioDuration: tv(s.len) } : {}), ...(r.fmt ? { format: r.fmt } : {}), tcFormat: r.tc ?? 'NDF' };
    const open0 = `<asset-clip${Object.entries(a).map(([k, v]) => ` ${k}="${esc(v)}"`).join('')}`;
    return conform ? `${open0}>\n${indent}  <conform-rate scaleEnabled="0" srcFrameRate="${conform}"/>\n${indent}</asset-clip>` : `${open0}/>`;
  };
  const render = (node, indent) => {
    if (node.text !== undefined) return node.text.replace(/\n/g, `\n${indent}`);
    if (node.fresh) return fresh(node.fresh, node.offset, indent);
    const { el } = node;
    const p = node.attrs ? node : plans.get(el);
    if (!p && !dirty.has(el)) return src.slice(el.at.start, el.at.end);
    const h = head(el, p?.attrs ?? new Map());
    const closed = src.startsWith('/>', el.at.close);
    const closeAt = closed ? el.at.end : src.lastIndexOf('</', el.at.end - 1);
    const closeTag = closed ? `</${el.tag}>` : src.slice(closeAt, el.at.end);
    if (!p?.kids) {
      if (closed) return `${h}/>`;
      // the end of the start tag, and what comes before each child, stay as they were
      let out = h; let at = el.at.close;
      for (const c of el.children) { out += src.slice(at, c.at.start) + render({ el: c }, indentOf(c)); at = c.at.end; }
      return out + src.slice(at, el.at.end);
    }
    if (!p.kids.length) return `${h}/>`;
    // what the element has between its children (white space and comments), kept with the child it
    // comes before; a child new to it gets the white space before its first child (or, for one that
    // had none, a new line and its indent)
    const own = indentOf(el);
    const first = el.children[0];
    const lead0 = first && !closed ? between(src.slice(el.at.close + 1, first.at.start)) : null;
    const lead = lead0 !== null ? trailingSpace(lead0) || (pretty ? `\n${own}  ` : '') : (pretty ? `\n${own}  ` : '');
    const inner = lead.replace(/^\n/, '');
    const index = new Map(el.children.map((c, i) => [c, i]));
    const gapBefore = (i) => between(src.slice(i ? el.children[i - 1].at.end : el.at.close + 1, el.children[i].at.start));
    // the comments before a child that is not written stay, before the next child that was there
    const stays = new Set(p.kids.filter((n) => n.el && !n.piece && t.parent.get(n.el) === el).map((n) => n.el));
    const carried = new Map();
    let pending = '';
    el.children.forEach((c, i) => {
      if (stays.has(c)) { if (pending) { carried.set(c, pending); pending = ''; } return; }
      for (const m of (gapBefore(i) ?? '').match(/<!--[\s\S]*?-->|<\?[\s\S]*?\?>/g) ?? []) pending += lead + m;
    });
    const before = (n) => {
      const i = n.el && !n.piece && t.parent.get(n.el) === el ? index.get(n.el) : -1;
      return (carried.get(n.el) ?? '') + ((i === undefined || i < 0 ? null : gapBefore(i)) ?? lead);
    };
    const last = el.children.at(-1);
    const tail = (last && !closed ? between(src.slice(last.at.end, closeAt)) : null) ?? (pretty ? `\n${own}` : '');
    return `${h}>${p.kids.map((n) => before(n) + render(n, inner)).join('')}${pending}${tail}${closeTag}`;
  };
  const root = t.model._doc.root;
  return (t.bom ? '﻿' : '') + src.slice(0, root.at.start) + render({ el: root }, '') + src.slice(root.at.end);
}

// For a clip cut in pieces, how its own children that are not connected items or markers are
// written: as the clip has them, but a piece that does not start the clip has no fade in, and one
// that does not end it no fade out, so the sound runs on through the cut; and every piece after the
// first has its own ids (a title's text style, say), with its references to them. Null when the
// clip is not cut.
function pieceOf(t, id, all) {
  if (!all || all.length < 2) return null;
  const x = t.W.get(id);
  const f = t.from.get(id);
  const own0s = all.map((k) => t.W.get(k).own0).sort((p, q) => p.cmp(q));
  const drop = new Set([...(x.own0.eq(own0s[0]) ? [] : ['fadeIn']), ...(x.own0.eq(own0s.at(-1)) ? [] : ['fadeOut'])]);
  const rename = new Map();
  if (f.piece) {
    const walk = (el) => {
      const v = attr(el, 'id');
      if (v !== null) { let n = `${v}-${id}`; for (let k = 2; t.ids.has(n); k++) n = `${v}-${id}-${k}`; t.ids.add(n); rename.set(v, n); }
      el.children.forEach(walk);
    };
    for (const c of f.own.children) if (!(ANCHORS.has(c.tag) && laneOf(c) !== 0) && !MARKS.has(c.tag)) walk(c);
  }
  const fades = (el) => drop.has(el.tag) || el.children.some(fades);
  const refers = (el) => [...el.attrs].some(([k, v]) => (k === 'id' || IDREFS.includes(k)) && rename.has(v)) || el.children.some(refers);
  const node = (el, inVolume) => {
    const strip = inVolume && fades(el);
    if (!strip && !(rename.size && refers(el))) return { el };
    const attrs = new Map();
    for (const [k, v] of el.attrs) if ((k === 'id' || IDREFS.includes(k)) && rename.has(v)) attrs.set(k, rename.get(v));
    return { el, attrs, kids: el.children.filter((c) => !(inVolume && drop.has(c.tag))).map((c) => node(c, inVolume)) };
  };
  return (c) => {
    const n = node(c, c.tag === 'adjust-volume');
    return n.attrs ? n : null;
  };
}

// The file with the edits done, or a Refusal that says why not. media(asset): { asset, src } of a
// cut0 asset a new clip plays that the timeline does not hold yet. info: the number of edits, the
// ids they made, what they took with them (notes), the listing after them, and what the file plays
// (laid: its clips of known media in the primary storyline, from the timeline's start and in its
// frames, as buildFcpxml lays its own, for a preview and the owner's noes; played: the same as
// ranges, for the checks; duration and rate).
export function exportOver(text, edits = [], opts = {}) {
  return readable(() => {
    if (!Array.isArray(edits)) throw new Refusal({ field: 'edits', fix: 'edits is a list: [{"item": "i3", "start": "10s", "duration": "4s"}].' });
    // the cap is on what a caller sends; a version's own edits are bounded by its ranges and the base
    if (!opts.derived && edits.length > MOST_EDITS) throw new Refusal({ field: 'edits', fix: `${edits.length} edits; one export carries at most ${MOST_EDITS}. Give a version (ranges) instead, or export in steps.` }, 413);
    const t = open(text, opts);
    t.media = opts.media;
    t.length0 = t.W.length;
    edits.forEach((e, i) => apply(t, e, i));
    check(t);
    const out = write(t);
    const problems = soundness(out, { was: t.bom ? text.slice(1) : text });
    if (problems.length) throw new Refusal({ field: 'edits', fix: `the file these edits make would not be sound FCPXML (${problems[0]}), so it is not written. Give the edits another way, or export without a base.` });
    keptSame(t, out);
    return { text: out, info: { edits: edits.length, made: t.made, notes: t.notes, items: listing(t), ...plays(t) } };
  });
}

// What an item is, in words for a count: never its name, its file or what it holds.
const TAGS = { 'sync-clip': 'synced clip', 'mc-clip': 'multicam clip', 'ref-clip': 'compound clip', audition: 'audition', clip: 'clip of clips', 'asset-clip': 'clip' };
function sort(t, id) {
  const x = t.W.get(id);
  if (t.kept.has(id)) return 'item of media the owner holds';
  if (['title', 'generator', 'compound', 'gap', 'storyline'].includes(x.kind)) return x.kind === 'compound' ? 'compound clip' : x.kind;
  if (t.from.get(id)?.fresh) return 'clip';
  const tag = t.from.get(id)?.el?.tag;
  if (tag === 'asset-clip' && x.map) return 'retimed clip';
  if ((tag === 'asset-clip' || tag === 'video' || tag === 'audio') && isScaled(x.item)) return 'rate-scaled clip';
  if (tag === 'asset-clip' || tag === 'video' || tag === 'audio') return t.assetIs.get(attr(t.from.get(id).el, 'ref')) ? 'clip' : 'clip of a file cut0 does not have';
  return TAGS[tag] ?? tag ?? x.kind;
}

// What the edited timeline plays: every item of its storyline as a shot (its place and length, of
// whatever kind), its clips of media cut0 knows and an agent may see (laid, for a preview; played, as
// ranges for the checks that read content), and what plays that cut0 cannot read (unread: counts by
// kind, connected items included); its length and rate.
function plays(t) {
  const pos = t.W.layout();
  const laid = []; const played = []; const shots = [];
  const unread = new Map();
  const miss = (what) => unread.set(what, (unread.get(what) ?? 0) + 1);
  for (const id of t.W.line(PRIMARY)) {
    const x = t.W.get(id);
    const at = pos.get(id).sub(t.W.base);
    const c = clipOf(t, id, { fresh: true });
    shots.push({ item: id, kind: sort(t, id), at: tv(at), duration: tv(t.W.duration(id)) });
    if (!c) { if (x.kind !== 'gap') miss(sort(t, id)); continue; }
    laid.push({ asset: c.asset, in: c.s.toString(), offset: tv(at), duration: tv(c.e.sub(c.s)), frames: Number(t.W.duration(id).mul(t.rate).floor()) });
    played.push({ asset: c.asset, in: ratOf(c.s), out: ratOf(c.e) });
  }
  const connected = (id) => { if (!['gap', 'storyline'].includes(t.W.get(id).kind)) miss(`connected ${sort(t, id)}`); };
  for (const id of t.W.conn) { connected(id); if (t.W.get(id).kind === 'storyline') for (const k of t.W.line(id)) connected(k); }
  return { laid, played, shots, unread: [...unread].map(([what, count]) => ({ what, count })), duration: tv(t.W.length), rate: t.rate.toString() };
}

// The kept items as written: each comes out as it went in, byte for byte, with all it holds and
// all connected to it, its own place (offset) aside, which edits around it may move. Else the edits
// changed a kept item, which apply() refuses; this is the check of that on the file written.
const placeless = (text, close) => text.slice(0, close).replace(/(\soffset=")[^"]*(")/, '$1$2') + text.slice(close);
function keptSame(t, out) {
  if (!t.keptTop.length) return;
  const want = new Map(); // tag and text -> how many
  for (const id of t.keptTop) {
    const el = t.from.get(id).el;
    const k = placeless(t.src.slice(el.at.start, el.at.end), el.at.close - el.at.start);
    want.set(k, (want.get(k) ?? 0) + 1);
  }
  const text = out.startsWith('\uFEFF') ? out.slice(1) : out;
  const tags = new Set(t.keptTop.map((id) => t.from.get(id).el.tag));
  const got = new Map();
  const walk = (el) => {
    for (const c of el.children) {
      if (c.tag === 'resources') continue;
      if (tags.has(c.tag)) {
        const k = placeless(text.slice(c.at.start, c.at.end), c.at.close - c.at.start);
        if (want.has(k)) { got.set(k, (got.get(k) ?? 0) + 1); continue; }
      }
      walk(c);
    }
  };
  walk(parseXml(text, { at: true }));
  for (const [k, n] of want) {
    const m = got.get(k) ?? 0;
    if (m < n) throw new Refusal({ field: 'edits', fix: `these edits would change an item that ${KEPT_FIX}` });
    if (m > n) throw new Refusal({ field: 'edits', fix: `these edits would copy an item that ${KEPT_FIX}` });
  }
}

// Whether a file is sound FCPXML, without the DTD: each id once, each reference to an id that is
// there, each time an FCPXML time (never negative, never in decimals), and when the file it came
// from (was) had its primary storyline on the project's frames, this one too. The problems, in words.
export function soundness(text, { was = null } = {}) {
  let root;
  try { root = parseXml(String(text).replace(/^\uFEFF/, '')); } catch (e) { return [`it does not read as XML: ${e.message}`]; }
  const out = [];
  const ids = new Set();
  const refs = [];
  const walk = (el) => {
    for (const [k, v] of el.attrs) {
      if (k === 'id') { if (ids.has(v)) out.push(`the id ${JSON.stringify(v)} is given twice`); ids.add(v); }
      else if (IDREFS.includes(k)) refs.push(v);
      else if (TIMES.includes(k) && !/^\d{1,18}(?:\/\d{1,18})?s$/.test(v)) out.push(`${el.tag} has ${k}="${v}", not an FCPXML time`);
      else if (TIMES.includes(k) && /\/0+s$/.test(v)) out.push(`${el.tag} has ${k}="${v}", not an FCPXML time`);
    }
    el.children.forEach(walk);
  };
  walk(root);
  for (const r of refs) if (!ids.has(r)) { out.push(`a reference to ${JSON.stringify(r)}, which no element has`); break; }
  if (!out.length && was !== null) {
    const off = gridProblems(root);
    if (off.length) { let before; try { before = gridProblems(parseXml(was)); } catch { before = ['not read']; } if (!before.length) out.push(...off); }
  }
  return out;
}
// The primary storyline off the project's frames: an item's place or length between two frames.
function gridProblems(root) {
  const out = [];
  const seqs = [];
  const find = (el) => { for (const c of el.children) { if (c.tag === 'sequence' && el.tag === 'project') seqs.push(c); else if (c.tag !== 'resources') find(c); } };
  find(root);
  const res = root.children.find((c) => c.tag === 'resources');
  for (const seq of seqs) {
    const fmt = res?.children.find((c) => c.tag === 'format' && attr(c, 'id') === attr(seq, 'format'));
    if (!fmt || attr(fmt, 'frameDuration') === null) continue;
    const fd = readTv(attr(fmt, 'frameDuration'));
    if (fd.n <= 0n) { out.push('the sequence\'s format has frameDuration 0s'); continue; }
    const on = (q) => q.div(fd).isInteger();
    const t0 = timeOf(seq, 'tcStart');
    if (attr(seq, 'duration') !== null && !on(timeOf(seq, 'duration'))) out.push('the sequence\'s length is between two frames');
    const spine = seq.children.find((c) => c.tag === 'spine');
    for (const c of spine?.children ?? []) {
      if (laneOf(c) !== 0 || attr(c, 'offset') === null) continue;
      if (!on(timeOf(c, 'offset').sub(t0)) || (attr(c, 'duration') !== null && !on(timeOf(c, 'duration')))) { out.push(`a <${c.tag}> of the primary storyline is between two frames`); break; }
    }
  }
  return out;
}

// The timeline after the edits, listed as itemsOf lists a file, under the names the edits use.
function listing(t) {
  const { W } = t;
  const pos = W.layout();
  const out = [];
  const onPoint = new Map();
  for (const [k, v] of W.trans) { const key = `${v.line}\u0000${v.l}\u0000${v.r}`; if (!onPoint.has(key)) onPoint.set(key, []); onPoint.get(key).push(k); }
  const visit = (id) => {
    const x = W.get(id);
    if (t.kept.has(id)) out.push({ id, kind: x.kind, lane: x.lane, at: ratOf(pos.get(id)), duration: ratOf(W.duration(id)), kept: true });
    else {
      out.push({
        id, kind: x.kind, lane: x.lane, ...(x.parent ? { on: x.parent } : x.line !== null && x.line !== PRIMARY ? { in: x.line } : {}),
        at: ratOf(pos.get(id)), duration: ratOf(W.duration(id)), ...(x.kind !== 'storyline' ? { start: tv(startOf(t, id)) } : {}),
        ...(x.src !== null && x.src !== undefined ? { source: ratOf(x.src) } : {}), ...(x.assets?.length ? { asset: x.assets[0] } : {}),
        ...(x.item?.retimed ? { retimed: true } : {}), ...(isScaled(x.item) ? { rateScaled: true } : {}),
      });
    }
    for (const k of x.kids) visit(k);
    if (x.kind === 'storyline') walk(id);
  };
  const walk = (line) => {
    const L = W.line(line);
    const tr = (l, r) => { for (const k of onPoint.get(`${line}\u0000${l}\u0000${r}`) ?? []) out.push({ id: k, kind: 'transition', lane: line === PRIMARY ? 0 : W.get(line).lane, ...(line !== PRIMARY ? { in: line } : {}), at: ratOf(W.pointOf(k).add(t.shown.get(k))), duration: ratOf(W.trans.get(k).dur) }); };
    if (L.length) tr(null, L[0]);
    L.forEach((id, i) => { visit(id); tr(id, L[i + 1] ?? null); });
  };
  walk(PRIMARY);
  return out;
}

// ---------- a version made of ranges ----------
//
// An agent's version is a list of ranges of media, in order ({ asset, in, out } in seconds on the
// asset, from its first frame, with audioStart and audioDuration for a split edit). Over the owner's
// timeline it becomes the edits that make the primary storyline play those ranges in that order,
// with each clip keeping its own footage: each range is paired with a clip of the timeline of the
// same media that plays some of it, a clip that plays exactly that range first, then the pairing
// that overlaps most over all clips of the file; a clip is never paired with a range it plays none
// of. A paired clip is trimmed to its range, where it differs (and when that takes it onto footage
// it did not play, the answer says so); a clip two ranges are cut out of, in its order, is bladed
// where the second starts; of the paired clips, as many as can be stay where they are (the longest
// run in the version's order) and the rest are moved; a clip no range plays is deleted; a range no
// clip plays is a new clip. So the clips keep their effects, titles, markers and what is connected
// to them, on the footage they were on.
//
// Only clips cut0 can match to a range are paired: plain clips of media cut0 knows (by its asset
// id), not retimed and not kept. Everything else in the primary storyline (gaps, titles, generators,
// compound, multicam and sync clips, auditions, retimed clips, kept items) stays where it is, after
// the clip it came after, and the answer lists it (carried): a range cannot name it, so the version
// says nothing of it, and cut0 does not take it out unasked. A clip moved or new goes just after the
// clip before it in the version (at the start for the first).

// The clips of media in the primary storyline, in order, as a version's ranges: item, asset, in and
// out (seconds on the asset), and audioStart and audioDuration where the clip has a split edit.
export function versionOf(text, opts = {}) { return readable(() => versionOfT(open(text, opts))); }
function versionOfT(t) {
  return clips(t).map((c) => ({
    item: c.id, asset: c.asset, in: ratOf(c.s), out: ratOf(c.e),
    ...(['audioStart', 'audioDuration'].some((k) => attr(c.el, k) !== null) ? { audioStart: ratOf(timeOf(c.el, 'audioStart', c.a0.add(c.s)).sub(c.a0)), audioDuration: ratOf(timeOf(c.el, 'audioDuration', c.e.sub(c.s))) } : {}),
  }));
}

// The clips of the primary storyline a range can match: { id, asset, el, a0 (its asset's start),
// grid (its media's frames), whole (its asset's length), s, e (what it plays, seconds on the asset) }.
function clips(t) {
  const out = [];
  for (const id of t.W.line(PRIMARY)) {
    const c = clipOf(t, id);
    if (c) out.push(c);
  }
  return out;
}
function clipOf(t, id, { fresh = false } = {}) {
  const x = t.W.get(id);
  const f = t.from.get(id);
  if (f.fresh) {
    if (!fresh) return null;
    const r = t.fresh.get(id).res;
    const s = x.own0.sub(r.start);
    return { id, asset: x.assets[0], s, e: s.add(x.dur) };
  }
  if (t.kept.has(id) || f.el !== f.own || f.el.tag !== 'asset-clip' || x.map || isScaled(x.item) || !x.assets?.length) return null;
  const asset = t.assetIs.get(attr(f.el, 'ref'));
  if (!asset) return null;
  const r = t.byId.get(attr(f.el, 'ref'));
  const video = attr(r, 'hasVideo') === '1' || (attr(r, 'hasVideo') === null && attr(r, 'hasAudio') !== '1');
  const grid = (video && (formatRate(t.byId.get(attr(r, 'format'))) ?? formatRate(t.byId.get(attr(f.el, 'format'))))) || t.rate;
  const a0 = timeOf(r, 'start');
  const s = startOf(t, id).sub(a0);
  return { id, asset, el: f.el, a0, grid, whole: attr(r, 'duration') === null ? null : timeOf(r, 'duration'), s, e: s.add(t.W.duration(id)) };
}

// The frames of a file the timeline plays (by its cut0 asset id): its format's when it has picture,
// else the project's; null when the timeline does not play it.
function gridOf(t, asset) {
  t.grids ??= new Map();
  if (t.grids.has(asset)) return t.grids.get(asset);
  t.grids.set(asset, gridIn(t, asset));
  return t.grids.get(asset);
}
function gridIn(t, asset) {
  for (const [id, a] of t.assetIs) {
    if (a !== asset || a === null) continue;
    const r = t.byId.get(id);
    const fmt = t.byId.get(attr(r, 'format'));
    const video = attr(r, 'hasVideo') === '1' || (attr(r, 'hasVideo') === null && attr(r, 'hasAudio') !== '1');
    return (video && formatRate(fmt)) || t.rate;
  }
  return null;
}

// The pairing of ranges with clips of the same file, by overlap: each range that a clip plays
// exactly, with that clip (in order, for alike ones); then, among the clips and ranges of a file
// that overlap one another, the pairing with the most overlap in all (the Hungarian method), the
// one that keeps their order where two are as good. Returns range index -> clip.
function pairing(pieces, V) {
  const match = new Map();
  const used = new Set();
  const key = (asset, s, e) => `${asset}\u0000${s}\u0000${e}`;
  const exact = new Map();
  for (const p of pieces) { const k = key(p.asset, p.s, p.e); if (!exact.has(k)) exact.set(k, []); exact.get(k).push(p); }
  for (const v of V) { const k = key(v.asset, v.s, v.e); const l = exact.get(k); if (l?.length) { const p = l.shift(); match.set(v.i, p); used.add(p); } }
  // the rest, by file: who overlaps whom, in groups that overlap one another
  const byAsset = new Map();
  const put = (a, side, x) => { if (!byAsset.has(a)) byAsset.set(a, { p: [], v: [] }); byAsset.get(a)[side].push(x); };
  pieces.forEach((p, i) => { if (!used.has(p)) put(p.asset, 'p', { x: p, i, s: p.s.toNumber(), e: p.e.toNumber() }); });
  for (const v of V) if (!match.has(v.i)) put(v.asset, 'v', { x: v, i: v.i, s: v.s.toNumber(), e: v.e.toNumber() });
  for (const { p, v } of byAsset.values()) {
    if (!p.length || !v.length) continue;
    // groups: a sweep over the ends of all of them
    const all = [...p.map((x) => ({ ...x, side: 'p' })), ...v.map((x) => ({ ...x, side: 'v' }))].sort((a, b) => a.s - b.s);
    let group = []; let end = -Infinity;
    const groups = [];
    for (const x of all) { if (x.s >= end && group.length) { groups.push(group); group = []; } group.push(x); end = Math.max(end, x.e); }
    if (group.length) groups.push(group);
    for (const g of groups) {
      const gp = g.filter((x) => x.side === 'p').sort((a, b) => a.i - b.i);
      const gv = g.filter((x) => x.side === 'v').sort((a, b) => a.i - b.i);
      if (!gp.length || !gv.length) continue;
      if (gp.length > MOST_ALIKE || gv.length > MOST_ALIKE) throw new Refusal({ field: 'ranges', fix: `${gp.length} clips of one file in the timeline and ${gv.length} ranges of it in the version overlap one another, more than cut0 pairs (${MOST_ALIKE}) without guessing which is which: give edits instead.` });
      const over = (a, b) => { const o = Math.min(a.e, b.e) - Math.max(a.s, b.s); return o > 0 && a.x.s.cmp(b.x.e) < 0 && b.x.s.cmp(a.x.e) < 0 ? o : 0; };
      // the weight of a pair: its overlap, less a hair for each place its order differs
      const w = gv.map((b, j) => gp.map((a, i) => { const o = over(a, b); return o > 0 ? o - 1e-9 * Math.abs(i / gp.length - j / gv.length) : 0; }));
      for (const [j, i] of hungarian(w)) if (w[j][i] > 0) { match.set(gv[j].x.i, gp[i].x); used.add(gp[i].x); }
    }
  }
  return match;
}

// The most weight a pairing of rows with columns can have (w[row][col] >= 0): [row, col] pairs.
// The Hungarian method on costs (the most weight less each), O(n^2 m) for n rows and m columns.
function hungarian(w) {
  const tall = w.length > w[0].length;
  const a = tall ? w[0].map((_, i) => w.map((r) => r[i])) : w;
  const n = a.length; const m = a[0].length;
  let top = 0;
  for (const r of a) for (const v of r) if (v > top) top = v;
  const cost = (i, j) => top - a[i - 1][j - 1];
  const u = new Float64Array(n + 1); const v = new Float64Array(m + 1);
  const p = new Int32Array(m + 1); const way = new Int32Array(m + 1);
  for (let i = 1; i <= n; i++) {
    p[0] = i;
    let j0 = 0;
    const minv = new Float64Array(m + 1).fill(Infinity);
    const usedC = new Uint8Array(m + 1);
    do {
      usedC[j0] = 1;
      const i0 = p[j0];
      let delta = Infinity; let j1 = 0;
      for (let j = 1; j <= m; j++) {
        if (usedC[j]) continue;
        const cur = cost(i0, j) - u[i0] - v[j];
        if (cur < minv[j]) { minv[j] = cur; way[j] = j0; }
        if (minv[j] < delta) { delta = minv[j]; j1 = j; }
      }
      for (let j = 0; j <= m; j++) {
        if (usedC[j]) { u[p[j]] += delta; v[j] -= delta; } else minv[j] -= delta;
      }
      j0 = j1;
    } while (p[j0] !== 0);
    do { const j1 = way[j0]; p[j0] = p[j1]; j0 = j1; } while (j0);
  }
  const out = [];
  for (let j = 1; j <= m; j++) if (p[j]) out.push(tall ? [j - 1, p[j] - 1] : [p[j] - 1, j - 1]);
  return out;
}

// The longest run of numbers that rises, in n log n: which of them are in it.
function rising(xs) {
  const tails = []; const tailAt = []; const prev = new Int32Array(xs.length).fill(-1);
  xs.forEach((x, k) => {
    let lo = 0; let hi = tails.length;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (tails[mid] < x) lo = mid + 1; else hi = mid; }
    tails[lo] = x; tailAt[lo] = k;
    if (lo > 0) prev[k] = tailAt[lo - 1];
  });
  const keep = new Set();
  for (let k = tailAt[tails.length - 1] ?? -1; k >= 0; k = prev[k]) keep.add(k);
  return keep;
}

// A matched clip's new in-point (seconds from asset start): unchanged when within a microsecond of
// the clip's own start; shifted by whole project frames when the clip has connected items (keeping
// their timeline positions on the project's edit frames); else exact on the media grid, on the
// project grid, or shifted by project frames, otherwise floored to the media's frame grid.
function pickStart(s, c, rate) {
  if (close(s, c.s)) return c.s;
  const shift = near(s.sub(c.s), rate);
  if (c.hasKids) {
    const out = c.s.add(onGrid(frameAtOrBefore(shift, rate), rate));
    return out.n >= 0n ? out : snap(s, c.grid);
  }
  if (isOnGrid(s, c.grid)) return s;
  if (isOnGrid(shift, rate)) return c.s.add(shift);
  if (isOnGrid(s, rate)) return s;
  return snap(s, c.grid);
}

// The edits that make the timeline play a version, and the file they make; or a Refusal that says
// why it cannot be done without loss, with the plain export offered.
export function overVersion(text, ranges, opts = {}) {
  return readable(() => {
    if (!Array.isArray(ranges) || !ranges.length) throw new Refusal({ field: 'ranges', fix: 'a version is a list of ranges: [{"asset", "in", "out"}].' });
    if (ranges.length > MOST_RANGES) throw new Refusal({ field: 'ranges', fix: `${ranges.length} ranges; one export carries at most ${MOST_RANGES}.` }, 413);
    const t = open(text, opts);
    const { rate } = t;
    const base = clips(t);
    const exactBase = new Map();
    const byBase = new Map();
    for (const c of base) {
      const k = `${c.asset}\u0000${c.s}\u0000${c.e}`;
      if (exactBase.has(k)) continue;
      exactBase.set(k, c);
      if (!byBase.has(c.asset)) byBase.set(c.asset, []);
      byBase.get(c.asset).push({ c, s: c.s.toNumber(), e: c.e.toNumber() });
    }
    for (const list of byBase.values()) list.sort((x, y) => x.s - y.s || x.e - y.e);
    const hitBase = (asset, a, b) => {
      const ex = exactBase.get(`${asset}\u0000${a}\u0000${b}`);
      if (ex) return ex;
      const list = byBase.get(asset);
      if (!list) return null;
      const an = a.toNumber(); const bn = b.toNumber();
      let lo = 0; let hi = list.length;
      while (lo < hi) { const mid = (lo + hi) >> 1; if (list[mid].s < an - 2e-6) lo = mid + 1; else hi = mid; }
      for (let j = lo; j < list.length && list[j].s <= an + 2e-6; j++) {
        if (Math.abs(list[j].e - bn) <= 2e-6 && close(a, list[j].c.s) && close(b, list[j].c.e)) return list[j].c;
      }
      return null;
    };
    const snapNear = (q, g) => {
      const m = g ? near(q, g) : q;
      return m !== q ? m : near(q, rate);
    };
    const V = ranges.map((r, i) => {
      if (!r || typeof r !== 'object' || typeof r.asset !== 'string') throw new Refusal({ field: `ranges[${i}]`, fix: 'each range is {"asset", "in", "out"}, in seconds on the asset.' });
      const a = time(r.in, `ranges[${i}].in`);
      const b = time(r.out, `ranges[${i}].out`);
      if (a.n < 0n || b.cmp(a) <= 0) throw new Refusal({ field: `ranges[${i}]`, fix: 'in is a time from 0 on, and out later than in.' });
      const hit = hitBase(r.asset, a, b);
      if (hit) return { i, r, asset: r.asset, s: hit.s, e: hit.e };
      const g = gridOf(t, r.asset);
      return { i, r, asset: r.asset, s: snapNear(a, g), e: snapNear(b, g) };
    });
    const over = (c, v) => c.asset === v.asset && c.s.cmp(v.e) < 0 && v.s.cmp(c.e) < 0;
    const edits = [];
    // a range some clip plays exactly is that clip's
    const exactly = new Set(base.map((c) => `${c.asset}\u0000${c.s}\u0000${c.e}`));
    const own = (v) => exactly.has(`${v.asset}\u0000${v.s}\u0000${v.e}`);
    const asked = new Set(V.map((v) => `${v.asset}\u0000${v.s}\u0000${v.e}`));

    // 1. a clip two or more ranges are cut from, in its own order and apart (ranges another clip
    // plays exactly aside): bladed where each later one starts
    const pieces = [];
    const byAsset = new Map();
    for (const v of V) { if (own(v)) continue; if (!byAsset.has(v.asset)) byAsset.set(v.asset, []); byAsset.get(v.asset).push(v); }
    for (const c of base) {
      const origKids = t.W.get(c.id).kids.map((k) => t.W.get(k).anchor.sub(c.a0));
      const on = (byAsset.get(c.asset) ?? []).filter((v) => over(c, v));
      const cuts = [];
      let ok = on.length > 1 && !asked.has(`${c.asset}\u0000${c.s}\u0000${c.e}`);
      for (let k = 1; ok && k < on.length; k++) {
        ok = on[k - 1].e.cmp(on[k].s) <= 0;
        let n = frameAtOrBefore(near(on[k].s.sub(c.s), rate), rate);
        if (n <= (cuts.at(-1) ?? 0n)) n = nearestFrame(on[k].s.sub(c.s), rate);
        ok &&= n > (cuts.at(-1) ?? 0n) && onGrid(n, rate).cmp(c.e.sub(c.s)) < 0;
        cuts.push(n);
      }
      if (!ok) { pieces.push({ ...c, hasKids: origKids.length > 0 }); continue; }
      let id = c.id;
      let from = c.s;
      for (const [k, n] of cuts.entries()) {
        const as = `${c.id}-${k + 2}`;
        const at = onGrid(n, rate);
        const cut = c.s.add(at);
        edits.push({ op: 'blade', item: id, at: tv(c.a0.add(cut)), as });
        pieces.push({ ...c, id, s: from, e: cut, hasKids: origKids.some((a) => (k === 0 || a.cmp(from) >= 0) && a.cmp(cut) < 0) });
        id = as; from = cut;
      }
      pieces.push({ ...c, id, s: from, e: c.e, hasKids: origKids.some((a) => a.cmp(from) >= 0) });
    }

    // 2. each range with the clip that plays most of it, over all clips of its file
    const match = pairing(pieces, V);
    // 3. of the paired clips, the longest run in the version's order stays; the rest move
    const order = new Map(pieces.map((p, i) => [p, i]));
    const paired = V.filter((v) => match.has(v.i));
    const stays = rising(paired.map((v) => order.get(match.get(v.i))));
    const moved = new Set(paired.filter((v, k) => !stays.has(k)).map((v) => match.get(v.i)));
    const used = new Set(match.values());
    // 4. a clip no range plays: deleted
    for (const p of pieces) if (!used.has(p)) edits.push({ op: 'delete', item: p.id });
    // 5. each clip a range plays, trimmed to it where it differs
    for (const v of V) {
      const c = match.get(v.i);
      if (!c) continue;
      const from = pickStart(v.s, c, rate);
      let frames = nearestFrame(v.e.sub(v.s), rate);
      if (frames < 1n) frames = 1n;
      if (c.whole) { const room = frameAtOrBefore(c.whole.sub(from), rate); if (frames > room && frames - room <= 1n && room >= 1n) frames = room; }
      const e = { item: c.id };
      if (!from.eq(c.s)) e.start = tv(c.a0.add(from));
      // a new start changes the length by as much: the length is given whenever the start is
      if (e.start || !onGrid(frames, rate).eq(c.e.sub(c.s))) e.duration = tv(onGrid(frames, rate));
      // a split edit given that the clip has already is no edit
      const hasStart = attr(c.el, 'audioStart'); const hasLen = attr(c.el, 'audioDuration');
      // the sound's edges on the project's frames from the picture's, as an insert's
      if (v.r.audioStart !== undefined) {
        const aIn = time(v.r.audioStart, `ranges[${v.i}].audioStart`);
        const same = !e.start && !e.duration && hasStart !== null && close(c.a0.add(aIn), readTv(hasStart));
        const q = same ? readTv(hasStart) : c.a0.add(from).sub(onGrid(nearestFrame(v.s.sub(aIn), rate), rate));
        if (hasStart === null || !readTv(hasStart).eq(q) || e.start || e.duration) e.audioStart = tv(q);
      }
      if (v.r.audioDuration !== undefined) {
        const aLen = time(v.r.audioDuration, `ranges[${v.i}].audioDuration`);
        const same = !e.start && !e.duration && hasLen !== null && close(aLen, readTv(hasLen));
        const q = same ? readTv(hasLen) : onGrid(nearestFrame(aLen, rate), rate);
        if (hasLen === null || !readTv(hasLen).eq(q) || e.start || e.duration || e.audioStart) e.audioDuration = tv(q);
      }
      if (e.audioStart && !e.audioDuration && hasLen !== null) e.audioDuration = hasLen;
      if (e.audioDuration && !e.audioStart && hasStart !== null) e.audioStart = hasStart;
      if (Object.keys(e).length > 1) edits.push(e);
    }
    // 6. in the version's order: a moved clip, or a new one, just after the one before it
    let prev = null;
    let fresh = 0;
    for (const v of V) {
      const c = match.get(v.i);
      if (c && !moved.has(c)) { prev = c.id; continue; }
      if (c) { edits.push({ op: 'move', item: c.id, after: prev }); prev = c.id; continue; }
      let as;
      do as = `n${++fresh}`; while (t.W.has(as) || t.ids.has(as));
      edits.push({ op: 'insert', after: prev, asset: v.asset, in: ratOf(v.s), out: ratOf(v.e), ...(v.r.audioStart !== undefined ? { audioStart: v.r.audioStart } : {}), ...(v.r.audioDuration !== undefined ? { audioDuration: v.r.audioDuration } : {}), as });
      prev = as;
    }
    const carried = t.W.line(PRIMARY).filter((id) => !clipOf(t, id)).map((id) => ({ id, kind: t.W.get(id).kind }));
    try {
      const { text: out, info } = exportOver(text, edits, { ...opts, derived: true });
      return { edits, text: out, info: { ...info, carried } };
    } catch (e) {
      if (!(e instanceof Refusal)) throw e;
      throw new Refusal([...e.problems, { field: 'base', fix: 'this version cannot be written over the timeline without losing or guessing what the line above says; fix that, or export without a base: the plain export writes the version as it is, without the timeline\'s titles and effects.' }], e.status);
    }
  });
}
