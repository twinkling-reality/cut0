//
//
// Items are named i1, i2, ... in the order the reader walks them (each storyline in order, each
// item before what it holds and what is connected to it), so a listing and an edit name the same

import { readFcpxml } from '../fcpxml.mjs';
import { walkItems } from './diff.mjs';
import { placementsOf } from './steps.mjs';
import { Timeline, PRIMARY } from './timeline.mjs';
import { Refusal } from '../refusal.mjs';
import { Q, seconds, readTv, ratSeconds, ratOf, tv, isOnGrid } from '../time.mjs';

const ZERO = new Q(0n);
// Elements that may say where their sound starts and how long it runs (the FCPXML 1.14 DTD gives
// audioStart and audioDuration to asset-clip, clip, ref-clip, mc-clip and sync-clip, "to define J/L
// cuts (i.e., split edits) on composite A/V clips").
const SPLIT = new Set(['asset-clip', 'clip', 'ref-clip', 'mc-clip', 'sync-clip']);
const time = (v, field) => {
  try { return typeof v === 'string' && v.endsWith('s') ? ratSeconds(v) : seconds(v); } catch { throw new Refusal({ field, fix: `${JSON.stringify(v)} is not a time: give seconds ("12.5", "1001/30000") or an FCPXML time ("1001/30000s").` }); }
};
// The element that holds an item's own time: an audition's active pick (its first item), or the item.
const PICKS = new Set(['asset-clip', 'clip', 'ref-clip', 'sync-clip', 'mc-clip', 'video', 'audio', 'title', 'gap']);
const ownOf = (el) => (el.tag === 'audition' ? el.children.find((c) => PICKS.has(c.tag)) ?? el : el);
const attr = (el, k) => (el.attrs.has(k) ? el.attrs.get(k) : null);
const timeOf = (el, k, dflt = ZERO) => { const v = attr(el, k); return v === null ? dflt : readTv(v); };

function open(text, { label } = {}) {
  const src = String(text ?? '').replace(/\r\n?/g, '\n');
  const model = readFcpxml(src, { at: true, label });
  let n = 0;
  walkItems(model.timeline, (it) => { it.id = `i${++n}`; });
  model.markers.forEach((m, i) => { m.id = `m${i + 1}`; m.on = m.owner.id; });
  const placements = placementsOf(model);
  const marks = model.markers.map((m) => ({ id: m.id, on: m.on, local: ratSeconds(m.tR).sub(placements.get(m.on).start) }));
  const rate = seconds(model.rate);
  const frame = new Q(1n).div(rate);
  const W = new Timeline(placements, marks, { left: Infinity }, frame);
  const resources = new Map();
  for (const r of model._doc.root.children.find((c) => c.tag === 'resources')?.children ?? []) if (attr(r, 'id') !== null) resources.set(attr(r, 'id'), r);
  return { src, model, placements, W, rate, frame, resources };
}

// The items of a timeline as an export names them: id, kind, lane, what holds it (in: the storyline
// it is in; on: the item it is connected to), its place in the timeline (at) and its length, its own
// time at its first frame as FCPXML gives it (start: the time an edit's start is in), the first
export function itemsOf(text, { label } = {}) {
  const { placements } = open(text, { label });
  return [...placements.values()].map((p) => {
    const own = p.kind === 'transition' ? null : ownOf(p.item._el);
    return {
      id: p.id, kind: p.kind, lane: p.lane, ...(p.parent ? { [p.rel === 'connected' ? 'on' : 'in']: p.parent } : {}),
      at: ratOf(p.start), duration: ratOf(p.duration), ...(own && p.kind !== 'storyline' ? { start: tv(timeOf(own, 'start')) } : {}),
      ...(p.sourceIn !== null ? { source: ratOf(p.sourceIn) } : {}), ...(p.assets?.length ? { asset: p.assets[0] } : {}),
    };
  });
}

function snapshot(W) {
  const pos = W.layout();
  const out = new Map();
  for (const [id, x] of W.items) out.set(id, { start: pos.get(id), own0: x.own0, dur: W.duration(id), rel: relOf(W, id, pos) });
  const trans = new Map();
  for (const [id, t] of W.trans) trans.set(id, { point: W.pointOf(id).sub(origin(W, t.line, pos)), dur: t.dur });
  return { items: out, trans, length: W.length };
}
function origin(W, line, pos) {
  if (line === PRIMARY) return ZERO;
  const x = W.get(line);
  return (pos.get(line) ?? W.start(line)).sub(x.kind === 'storyline' ? ZERO : x.own0);
}
function relOf(W, id, pos) {
  const x = W.get(id);
  if (x.line !== null) return pos.get(id).sub(origin(W, x.line, pos));
  return x.anchor;
}

function apply(t, e, i) {
  const field = `edits[${i}]`;
  const { W, placements, rate, frame } = t;
  if (!e || typeof e !== 'object' || Array.isArray(e) || typeof e.item !== 'string') throw new Refusal({ field, fix: 'each edit is {"item": "i3", "start", "duration", "audioStart", "audioDuration"}, its item an id from the timeline\'s listing.' });
  const known = ['item', 'start', 'duration', 'audioStart', 'audioDuration'];
  const extra = Object.keys(e).filter((k) => !known.includes(k));
  if (extra.length) throw new Refusal({ field, fix: `${extra.join(', ')} ${extra.length === 1 ? 'is' : 'are'} not something an edit changes: give ${known.slice(1).join(', ')}.` });
  if (!W.has(e.item)) throw new Refusal({ field, fix: `${e.item} is not an item of this timeline: name one from its listing (i1, i2, ...).` }, 404);
  if (t.edited.has(e.item)) throw new Refusal({ field, fix: `${e.item} has an edit already: give each item one edit, with all it changes.` });
  t.edited.add(e.item);
  const p = placements.get(e.item);
  const x = W.get(e.item);
  const el = p.item._el;
  const own = ownOf(el);
  const what = `${e.item} (${x.kind})`;
  if (x.kind === 'storyline') throw new Refusal({ field, fix: `${what} is a storyline: its length is its clips'; edit them instead.` });
  if (x.map) throw new Refusal({ field, fix: `${what} has a speed change: cut0 does not yet trim a retimed clip, since its source runs through its time map. Trim it in Final Cut Pro.` });
  const mediaRate = p.sourceRate ?? rate;
  if (e.start !== undefined) {
    const s = time(e.start, `${field}.start`);
    if (s.n < 0n) throw new Refusal({ field: `${field}.start`, fix: `a start is a time from 0s on; ${what} starts at ${attr(own, 'start') ?? '0s'}.` });
    const k = s.sub(timeOf(own, 'start'));
    if (!isOnGrid(k, mediaRate)) throw new Refusal({ field: `${field}.start`, fix: `${what} starts on frames of its media (${mediaRate} a second): give a start a whole number of those frames from ${attr(own, 'start') ?? '0s'}.` });
    if (x.line === null && !isOnGrid(k, rate)) throw new Refusal({ field: `${field}.start`, fix: `${what} is a connected clip, so trimming its start moves it in the timeline: the trim must be whole frames of the project (${rate} a second)${mediaRate.eq(rate) ? '' : ' and of its media'}, so it stays on the project's frames.` });
    if (k.n !== 0n) {
      if (k.cmp(W.duration(e.item)) >= 0) throw new Refusal({ field: `${field}.start`, fix: `${what} is ${ratOf(W.duration(e.item))} long: a start that far in leaves nothing of it.` });
      W.trimStart(e.item, k);
    }
  }
  if (e.duration !== undefined) {
    const d = time(e.duration, `${field}.duration`);
    if (d.n <= 0n || !isOnGrid(d, rate)) throw new Refusal({ field: `${field}.duration`, fix: `a length is a whole number of the project's frames (${rate} a second), at least one: ${ratOf(frame)}, ${ratOf(frame.mul(2))}, ...` });
    W.setDuration(e.item, d);
  }
  if (e.audioStart !== undefined || e.audioDuration !== undefined) {
    if (!SPLIT.has(own.tag)) throw new Refusal({ field, fix: `${what} is a <${own.tag}>; FCPXML gives a split edit (audioStart, audioDuration) only to clips that hold picture and sound: asset-clip, clip, ref-clip, mc-clip and sync-clip.` });
  }
  return { id: e.item, own, split: e.audioStart !== undefined || e.audioDuration !== undefined ? { start: e.audioStart, duration: e.audioDuration } : null };
}

function check(t, before, done) {
  const { W, placements } = t;
  const problems = [];
  const touched = new Set(done.map((d) => d.id));
  for (const id of touched) {
    const x = W.get(id);
    const was = before.items.get(id);
    const own = done.find((d) => d.id === id).own;
    const p = placements.get(id);
    const ref = attr(own, 'ref');
    const asset = ref ? t.resources.get(ref) : null;
    if (asset?.tag === 'asset' && x.src !== null) {
      const a0 = timeOf(asset, 'start');
      const ad = attr(asset, 'duration') === null ? null : timeOf(asset, 'duration');
      const s = timeOf(own, 'start').add(x.own0.sub(was.own0));
      if (s.cmp(a0) < 0 || (ad && s.add(x.dur).cmp(a0.add(ad)) > 0)) problems.push({ field: id, fix: `${id} would play ${ratOf(s)} to ${ratOf(s.add(x.dur))} of its media, which runs ${ratOf(a0)} to ${ad ? ratOf(a0.add(ad)) : 'its end'}: keep the trim inside the media.` });
    }
    // what hangs on it stays on it
    for (const k of x.kids) {
      const c = W.get(k);
      const off = c.anchor.sub(x.own0);
      if (off.n < 0n || off.cmp(W.duration(id)) > 0) problems.push({ field: id, fix: `this trim of ${id} cuts off the frame where ${k} (${c.kind}, lane ${c.lane}) is connected, and Final Cut Pro would move ${k} to a clip and place cut0 cannot be sure of. Move or delete ${k} first, or trim ${id} less.` });
    }
    const el = p.item._el;
    const hasSplit = ['audioStart', 'audioDuration'].some((k) => attr(own, k) !== null) || (el !== own && ['audioStart', 'audioDuration'].some((k) => attr(el, k) !== null));
    const d = done.find((v) => v.id === id);
    if (hasSplit && !d.split && (!x.own0.eq(was.own0) || !x.dur.eq(was.dur))) problems.push({ field: id, fix: `${id} has a split edit (its sound starts or ends apart from its picture): give its audioStart and audioDuration with the trim, so cut0 does not guess where its sound goes.` });
  }
  for (const [id, tr] of W.trans) {
    for (const side of [tr.l, tr.r]) {
      if (side === null || !touched.has(side)) continue;
      if (W.duration(side).cmp(tr.dur) < 0) problems.push({ field: side, fix: `${side} would be ${ratOf(W.duration(side))} long, shorter than the ${ratOf(tr.dur)} transition on its edge: shorten or delete the transition in Final Cut Pro first, or trim less.` });
    }
  }
  if (problems.length) throw new Refusal(problems);
}

function write(t, before, done) {
  const { W, src, model } = t;
  const after = snapshot(W);
  const edits = [];
  const set = (el, k, q, id) => {
    if (q.n < 0n) throw new Refusal({ field: id, fix: `this edit would put the ${k} of ${id} at ${ratOf(q)}, before 0s, which FCPXML cannot say: trim less.` });
    const v = tv(q);
    if (attr(el, k) === v) return;
    const span = el.at.values.get(k);
    edits.push(span ? { from: span[0], to: span[1], text: v } : { from: el.at.close, to: el.at.close, text: ` ${k}="${v}"` });
  };
  const changed = [];
  for (const [id, a] of after.items) {
    const b = before.items.get(id);
    const p = t.placements.get(id);
    const el = p.item._el;
    const own = ownOf(el);
    let any = false;
    if (!a.rel.eq(b.rel)) { set(el, 'offset', timeOf(el, 'offset').add(a.rel.sub(b.rel)), id); any = true; }
    if (!a.own0.eq(b.own0)) { set(own, 'start', timeOf(own, 'start').add(a.own0.sub(b.own0)), id); any = true; }
    if (!a.dur.eq(b.dur) && W.get(id).kind !== 'storyline') { set(own, 'duration', a.dur, id); any = true; }
    const d = done.find((v) => v.id === id);
    if (d?.split) {
      const start = timeOf(own, 'start').add(a.own0.sub(b.own0));
      const s = d.split.start === undefined ? (attr(own, 'audioStart') === null ? start : timeOf(own, 'audioStart')) : time(d.split.start, `${id}.audioStart`);
      const len = d.split.duration === undefined ? (attr(own, 'audioDuration') === null ? a.dur : timeOf(own, 'audioDuration')) : time(d.split.duration, `${id}.audioDuration`);
      splitCheck(t, id, { start, dur: a.dur, at: a.start, audioStart: s, audioDuration: len, line: W.get(id).line, own });
      set(own, 'audioStart', s, id);
      set(own, 'audioDuration', len, id);
      any = true;
    }
    if (any) changed.push(id);
  }
  for (const [id, a] of after.trans) {
    const b = before.trans.get(id);
    const el = t.placements.get(id).item._el;
    if (!a.point.eq(b.point)) set(el, 'offset', timeOf(el, 'offset').add(a.point.sub(b.point)), id);
  }
  const seq = model._doc.sequence;
  if (!after.length.eq(before.length) && attr(seq, 'duration') !== null) set(seq, 'duration', timeOf(seq, 'duration').add(after.length.sub(before.length)), 'sequence');
  edits.sort((x, y) => y.from - x.from);
  let out = src;
  for (const e of edits) out = out.slice(0, e.from) + e.text + out.slice(e.to);
  return { text: out, changed };
}

function splitCheck(t, id, { start, at, audioStart, audioDuration, line, own }) {
  const { rate } = t;
  const field = `${id}.audioStart`;
  if (!isOnGrid(audioStart.sub(start), rate) || !isOnGrid(audioDuration, rate) || audioDuration.n <= 0n) throw new Refusal({ field, fix: `the sound of ${id} starts and ends on the project's frames (${rate} a second): give audioStart a whole number of frames from its start (${tv(start)}) and an audioDuration of at least one frame.` });
  const asset = t.resources.get(attr(own, 'ref'));
  if (asset?.tag === 'asset') {
    const a0 = timeOf(asset, 'start');
    const end = attr(asset, 'duration') === null ? null : a0.add(timeOf(asset, 'duration'));
    if (audioStart.cmp(a0) < 0 || (end && audioStart.add(audioDuration).cmp(end) > 0)) throw new Refusal({ field, fix: `the sound of ${id} would run ${ratOf(audioStart)} to ${ratOf(audioStart.add(audioDuration))} of its media, which runs ${ratOf(a0)} to ${end ? ratOf(end) : 'its end'}: keep audioStart and audioDuration inside the media.` });
  }
  if (line === PRIMARY && at.add(audioStart.sub(start)).n < 0n) throw new Refusal({ field, fix: `the sound of ${id} would start ${ratOf(start.sub(audioStart))} before its picture, which is before the timeline starts: start it no earlier than ${tv(start.sub(at))}.` });
}

export function exportOver(text, edits = [], { label } = {}) {
  if (!Array.isArray(edits)) throw new Refusal({ field: 'edits', fix: 'edits is a list: [{"item": "i3", "start": "10s", "duration": "4s"}].' });
  const t = { ...open(text, { label }), edited: new Set() };
  const before = snapshot(t.W);
  const done = edits.map((e, i) => apply(t, e, i));
  check(t, before, done);
  const { text: out, changed } = write(t, before, done);
  return { text: out, info: { edits: edits.length, changed } };
}
