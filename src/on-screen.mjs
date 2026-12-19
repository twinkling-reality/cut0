// What is seen in a version, stretch by stretch: which clip, which of its seconds, and where in the
// version. Counting who or what is in a version starts here, so that a clip laid over another one
// counts and the one under it does not, a slowed shot is counted for as long as it plays, and a still
// or a held frame for as long as it stands.
//
// Each stretch is { at, end, asset, from, to, way }. way says what is known of the clip's seconds:
//   'range'  from..to play, evenly, over at..end (slower or faster where the two differ in length)
//   'still'  the one picture at from, or a photo, all the while
//   'some'   some of from..to plays, and it is not said which: a shot whose speed was changed in Final
//            Cut, where only the length on the timeline is known, or a list that gives a longer range
//   'black'  nothing is seen
//   'unread' something is seen that this reader may not be told, or that cut0 has no clip of
// What is in all of from..to is there whichever part of it plays, so 'some' can be counted for that.
import { overlaps } from './holds.mjs';

const num = (x) => (x === null || x === undefined ? null : typeof x === 'number' ? x : x.toNumber());
const NO_PICTURE = new Set(['gap', 'transition']);
// Two pictures whose shapes are this near to each other fill each other.
const SAME_SHAPE = 0.1;
// Something in all of a range but this much at either end is in all of it.
const SOME_EDGE = 0.1;

// The items of a timeline that were made smaller, moved, cropped or see-through, in one read of it.
function adjustedIn(db, project, sequence, run) {
  const out = new Map();
  if (!sequence || !run) return out;
  const rows = db.prepare("SELECT json_extract(value, '$.item') AS item, value FROM observations WHERE project = ? AND asset = ? AND run = ? AND name = 'fcp.effect' AND json_extract(value, '$.intrinsic') = 1").all(project, sequence, run);
  for (const r of rows) { const v = JSON.parse(r.value); out.set(String(r.item), [...(out.get(String(r.item)) ?? []), v]); }
  return out;
}
// Whether a clip laid over another one hides it. In doubt it does not: both are then counted.
function hides(o, ctx, adjusted) {
  if (o.kind === 'title') return false;
  for (const a of adjusted.get(String(o.item ?? '').split('/')[0]) ?? []) {
    if (!['Transform', 'Crop', 'Distort', 'Compositing'].includes(a.name)) continue;
    const scale = (a.params ?? []).filter((p) => /Transform\/Scale/.test(p?.param ?? ''));
    if (a.name !== 'Transform' || !scale.length || scale.some((p) => !(Number(p.value) >= 1))) return false;
  }
  const [a, b] = [ctx.assetOf(o.asset ?? o.libAsset), ctx.assetOf(o.sequence)];
  if (!(a?.width > 0 && a?.height > 0 && b?.width > 0 && b?.height > 0)) return true;
  return Math.abs((a.width / a.height) / (b.width / b.height) - 1) <= SAME_SHAPE;
}

const without = (spans, [a, b]) => spans.flatMap(([s, e]) => (b <= s || a >= e ? [[s, e]] : [[s, Math.max(s, a)], [Math.min(e, b), e]].filter(([x, y]) => y > x + 1e-9)));

function stretch(it, at, end, ctx, isOwner) {
  if (it.kind === 'gap') return { at, end, asset: null, way: it.held && !isOwner ? 'unread' : 'black' };
  const asset = ctx.canonicalAsset(it.asset ?? it.libAsset);
  const media = asset ? ctx.assetOf(asset) : null;
  if ((it.held && !isOwner) || !media || media.type === 'sequence') return { at, end, asset: null, way: 'unread' };
  if (media.type === 'audio') return { at, end, asset: null, way: 'black' };
  if (media.type === 'image') return { at, end, asset, from: 0, to: 0, way: 'still' };
  const duration = Number(media.duration) > 0 ? Number(media.duration) : null;
  const [from, to] = [num(it.sourceIn), num(it.sourceOut)];
  if (it.retimed || from === null || to === null) return duration ? { at, end, asset, from: 0, to: duration, way: 'some' } : { at, end, asset: null, way: 'unread' };
  if (to <= from) return { at, end, asset, from, to: from, way: 'still' };
  if (it.some) return { at, end, asset, from, to, way: 'some' };
  const [a, b] = [num(it.at), num(it.end) ?? num(it.at) + num(it.duration)];
  const k = (to - from) / (b - a);
  return { at, end, asset, from: from + (at - a) * k, to: from + (end - a) * k, way: 'range' };
}

// The stretches of a timeline as expandSegments and resolveRef give it: what lies on its own line, less
// what is laid over it, and what is laid over it, less what lies above that.
// under: also what lies under another clip, whose sound may well be heard.
export function onScreen(ctx, { items, overlays = [] }, { isOwner = false, under = false } = {}) {
  const reads = new Map();
  const adjustedOf = (o) => {
    const k = `${o.sequence}\0${o.run}`;
    if (!reads.has(k)) reads.set(k, adjustedIn(ctx.store.db, ctx.project, o.sequence, o.run));
    return reads.get(k);
  };
  const over = overlays.filter((o) => !NO_PICTURE.has(o.kind) && o.kind !== 'title')
    .map((o) => ({ o, at: num(o.at), end: num(o.end), lane: o.lane ?? 1, hides: hides(o, ctx, adjustedOf(o)) })).filter((x) => x.end > x.at);
  const out = [];
  const lay = (it, at, end, lane) => {
    let left = [[at, end]];
    for (const x of over) if (!under && x.hides && x.lane > lane && x.o !== it) left = without(left, [x.at, x.end]);
    for (const [a, b] of left) out.push(stretch(it, a, b, ctx, isOwner));
  };
  for (const it of items) {
    if (!it || it.kind === 'transition') continue;
    const at = num(it.at);
    const end = num(it.end) ?? at + num(it.duration);
    if (end > at) lay(it.enabled === false ? { ...it, kind: 'gap' } : it, at, end, 0);
  }
  for (const x of over) lay(x.o, x.at, x.end, x.lane);
  return out.sort((a, b) => a.at - b.at || a.end - b.end);
}

const overHold = (s, hold) => hold === true || (Array.isArray(hold) && overlaps(s.in, s.out, hold));

// The shots of a version that is a list in a file, cut or not yet, the same way: { stretches, duration,
// open }. open: how many shots have no length in the file, so that from there nothing can be placed.
export function onScreenOfList(ctx, shots, place) {
  const out = [];
  let cursor = 0;
  let open = 0;
  for (const s of shots) {
    const has = typeof s.in === 'number' && typeof s.out === 'number' && s.out >= s.in;
    if (!place.placed && !has) { open++; continue; }
    const at = place.placed ? (s.rec[0] - place.first) / place.fps : cursor;
    const end = place.placed ? (s.rec[1] - place.first) / place.fps : at + (s.out - s.in);
    cursor = Math.max(cursor, end);
    if (!(end > at)) continue;
    if (!s.asset || s.unusable || !has) { out.push({ at, end, asset: null, way: 'unread' }); continue; }
    // A range as long as its place plays from end to end, and so does one the file gives the speed for.
    // Of any other it is not said which part plays.
    const [length, asked] = [end - at, s.out - s.in];
    const speed = Math.abs(Number(s.speed)) / 100;
    const near = (place.placed ? 1 / place.fps : 0.04) + 1e-6;
    const whole = Math.abs(asked - length) <= near || (speed > 0 && Math.abs(length * speed - asked) <= near * (1 + speed));
    const held = overHold(s, ctx.mergedHoldOf(s.asset));
    out.push(stretch({ asset: s.asset, kind: 'clip', sourceIn: s.in, sourceOut: s.out, at, end, held, some: asked > 0 && !whole }, at, end, ctx, ctx.reader.owner));
  }
  return { stretches: out, duration: place.placed ? (place.last - place.first) / place.fps : cursor, open };
}

// What a file says is inside its rendered pieces (version-shots.mjs shownBy), in the place of what lies
// under them: a piece is seen there, and its clips are. One that does not say changes nothing.
export function withPieces(ctx, stretches, pieces) {
  const part = (x, [at, end]) => {
    if (x.way !== 'range') return { ...x, at, end };
    const k = (x.to - x.from) / (x.end - x.at);
    return { ...x, at, end, from: x.from + (at - x.at) * k, to: x.from + (end - x.at) * k };
  };
  let out = stretches;
  for (const p of pieces.filter((x) => x.shots)) {
    out = out.flatMap((x) => without([[x.at, x.end]], [p.at, p.end]).map((at) => part(x, at)));
    for (const s of p.shots) {
      const at = [Math.max(s.at, p.at), Math.min(s.end, p.end)];
      if (!(at[1] > at[0])) continue;
      const held = overHold(s, ctx.mergedHoldOf(s.asset));
      out.push(part(stretch({ asset: s.asset, kind: 'clip', sourceIn: s.in, sourceOut: s.out, at: s.at, end: s.end, held }, s.at, s.end, ctx, ctx.reader.owner), at));
    }
  }
  return out.sort((a, b) => a.at - b.at || a.end - b.end);
}

// Where in the version something is seen that is in these seconds of the clip ([[from, to]], apart and
// in order): [[at, end]].
export function seenIn(spans, x) {
  if (x.way === 'still') return spans.some(([a, b]) => x.from >= a - 1e-6 && x.from <= b + 1e-6) ? [[x.at, x.end]] : [];
  if (x.way === 'some') return spans.some(([a, b]) => a <= x.from + SOME_EDGE && b >= x.to - SOME_EDGE) ? [[x.at, x.end]] : [];
  if (x.way !== 'range') return [];
  const k = (x.end - x.at) / (x.to - x.from);
  return spans.filter(([a, b]) => b > x.from && a < x.to).map(([a, b]) => [x.at + (Math.max(a, x.from) - x.from) * k, x.at + (Math.min(b, x.to) - x.from) * k]);
}
