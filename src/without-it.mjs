// A place in a cut without its one technique: the same shots, the same seconds and the same song, laid out twice, once
// as the cut has them and once with that one thing taken away. Both are drawn by the film kit's own renderer from lists
// of rows (kit/render-part.mjs), so that nothing else can differ; without-made.mjs makes and keeps the two clips.
//
//   layOf(parts, fps)                     the rows of a cut's lists as one film: { fps, pics, sounds, titles, end }, in frames
//   planOf(concept, lay, place, help)     { with, without, start, marks, film } or { none: why there is nothing honest to show }
//   tableOf(side, lay, { movie, film })   one of the two as a list the kit draws
//
// with and without: { pics, sounds, frames }, both from the same first frame, `start` in the film. marks: { from, with_to, without_to }, the
// stretch in which the two differ, in frames of each; before it they are one and the same, and after it again. film:
// every picture of both is in the film's own movie, so it is taken from there, as it was graded and titled.
//
// A file nobody can read (`lost` says why, by a word of craft-words.json) stops only a place it is seen or heard in, and
// not even that where the movie has it: a picture is taken from where it stands there (`there`), and what is heard from there for as
// long as the lost sound plays, where nothing else is heard than in the film (`heard`: [{ at, end, from }], in frames of the clip
// and of the film). Under a sound that is taken away there is no movie to take it from. meter: a stretch of the film without a
// lost sound, by which the rest is brought to how loud the movie is.
//
// Where taking a technique away would take an invention (a camera that never stood still, a speed the lists do not
// hold), nothing is made: `none` says which it is, by a word of craft-words.json.
import { markAt, marksMoved, marksOf } from './loudness-marks.mjs';
import { EDIT_TABLE_COLUMNS } from './edit-table-parse.mjs';

// How long before the place it begins and after it it ends, in seconds, and the most of either clip.
const BEFORE_S = 2.5;
const AFTER_S = 2.5;
const MOST_S = 20;
// A sound cut in the middle would click: it comes up and goes down over this many frames.
const SOFT = 2;
const OFF_DB = -96;
const HEARD_DB = -90;
// A sound is as loud as in the film to this many dB. A stretch to measure how loud the film is by has at least this many
// seconds, needs no more than that, and is looked for this far around the place.
const SAME_DB = 1;
const METER_S = 1;
const METER_MOST_S = 10;
const METER_NEAR_S = 30;
// A stretch in which the camera is calm that is shorter than its shot is shown when it is at least this long.
const CALM_LEAST_S = 2;
// How late a cut comes that is moved off its beat, where the beats are not known, and one moved off its hit.
const OFF_BEAT_S = 0.25;
const LATE_S = 1;
const NEAR_BEAT = 2;
// A shot shorter than this is no shot any more.
const LEAST = 6;

const speedOf = (p) => (Number.isFinite(p.speed) && p.speed > 0 ? p.speed / 100 : 1);
const secondsOf = (p, frames, fps) => (frames / fps) * speedOf(p);
const lengthOf = (p) => p.end - p.at;
const median = (list) => { const s = [...list].sort((a, b) => a - b); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const dissolveOf = (trans) => Number(/^dissolve\s*:\s*(\d+)$/i.exec(String(trans ?? '').trim())?.[1] ?? 0);
const fadeOf = (trans) => Number(/^fade\s*:\s*(\d+)$/i.exec(String(trans ?? '').trim())?.[1] ?? 0);
const isMusic = (s) => /^(?:music|song|score)\b/i.test(s.role ?? '');

// ---------- the cut as one film ----------

// A list counts the marks of a loudness by the frames of its part. Here they count from where the sound itself begins, so that
// they go with it wherever it is put, and tableOf counts them by the part again.
// parts: [{ from, rows, pieces }]: where each part starts in the film, in frames, the rows of its list
// (edit-table-parse.mjs) and the pieces made in the place of shots ([{ file, from, to }], in frames of the part).
// sounding(file): whether a file has sound; a shot that is not muted is heard with its picture, as the kit plays it. A row
// whose sound is read from another file than its picture names it (`heard`); one whose file cannot be read has none, and
// says why (`lost`), which clip or file it is all the same (`key`), and whether it is known to have no sound (`mute`).
export function layOf(parts, fps, { sounding = () => true } = {}) {
  const lay = { fps, pics: [], sounds: [], titles: [], end: 0 };
  for (const { from, rows, pieces = [] } of parts) {
    for (const r of rows) {
      if (!Number.isFinite(r.rec_in) || !Number.isFinite(r.rec_out) || r.rec_out <= r.rec_in) continue;
      const [at, end] = [from + r.rec_in, from + r.rec_out];
      lay.end = Math.max(lay.end, end);
      const x = {
        at, end, file: r.file, key: r.key ?? r.asset ?? r.file ?? r.media, in: r.src_in ?? 0, speed: r.speed ?? 100, lane: r.lane ?? 0,
        level: r.level_db === 'mute' ? OFF_DB : r.level_db ?? null, keys: marksMoved(r.keys, -r.rec_in), fade_in: r.fade_in || 0, fade_out: r.fade_out || 0,
        channels: r.channels ?? null, role: r.role ?? null,
      };
      if (r.kind === 'title') lay.titles.push({ at, end });
      // The kit plays every sound at its own speed.
      const heard = r.heard ?? r.file ?? null;
      const sound = () => { if (heard || !muted(x)) lay.sounds.push({ ...x, file: heard, speed: 100, was: { at, in: x.in }, ...(heard ? {} : { lost: r.lost }) }); };
      if (r.kind === 'snd' && (heard || r.lost)) sound();
      if (r.kind !== 'pic') continue;
      const piece = pieces.find((p) => r.rec_in >= p.from && r.rec_out <= p.to) ?? null;
      const pic = { ...x, trans: r.trans_out ?? 'cut', look: Object.fromEntries(['framing', 'scale', 'pos_x', 'pos_y', 'crop_l', 'crop_r', 'crop_t', 'crop_b'].map((k) => [k, r[k] ?? null])), piece: piece ? { file: piece.file, at: from + piece.from } : null };
      const lost = piece ? piece.lost : r.file ? null : r.lost;
      if (lost) pic.lost = lost;
      lay.pics.push(pic);
      if (!piece && !muted(x) && (r.file ? sounding(r.file) : r.lost && !r.mute)) sound();
    }
  }
  lay.pics = seenOf(lay.pics, fps);
  lay.sounds.sort((a, b) => a.at - b.at);
  return lay;
}
const muted = (x) => x.level !== null && x.level <= HEARD_DB;
// The pictures as they are seen: one on an upper lane hides what is under it. Every one remembers where it stands in the
// film as it was sent, so that what is left of it can be taken from there.
function seenOf(pics, fps) {
  const list = [...pics].sort((a, b) => a.at - b.at || a.lane - b.lane);
  const edges = [...new Set(list.flatMap((p) => [p.at, p.end]))].sort((a, b) => a - b);
  const out = [];
  for (let i = 0; i + 1 < edges.length; i++) {
    const top = list.filter((p) => p.at <= edges[i] && p.end >= edges[i + 1]).sort((a, b) => b.lane - a.lane)[0];
    const last = out.at(-1);
    if (!top) continue;
    if (last?.of === top && last.end === edges[i]) last.end = edges[i + 1]; else out.push({ of: top, at: edges[i], end: edges[i + 1] });
  }
  return out.map(({ of, at, end }) => {
    const from = of.in + secondsOf(of, at - of.at, fps);
    return { ...of, at, end, in: from, trans: end === of.end ? of.trans : 'cut', was: { at, end, in: from } };
  });
}

// ---------- which sound is a shot's own ----------

// The sound of the same clip that runs with its picture, to a frame and a half, where the two touch.
const inStep = (s, p, fps) => s.key === p.key && speedOf(s) === 1 && speedOf(p) === 1 && Math.abs((s.in - s.at / fps) - (p.in - p.at / fps)) <= 1.5 / fps;
const ownSounds = (lay, p) => lay.sounds.filter((s) => inStep(s, p, lay.fps) && s.end >= p.at - 1 && s.at <= p.end + 1);

// A sound from a to b alone: what it plays at each frame stays what it was.
export function cutSound(s, a, b, fps) {
  const [at, end] = [Math.max(s.at, a), Math.min(s.end, b)];
  if (end <= at) return null;
  const gone = at - s.at;
  return {
    ...s, at, end, in: s.in + (gone / fps) * speedOf(s), keys: marksMoved(s.keys, -gone),
    fade_in: gone ? Math.max(SOFT, s.fade_in - gone) : s.fade_in, fade_out: end < s.end ? Math.max(SOFT, s.fade_out - (s.end - end)) : s.fade_out,
  };
}
const longerSound = (s, { at = s.at, end = s.end }, fps) => ({ ...s, in: s.in - ((s.at - at) / fps) * speedOf(s), at, end, keys: marksMoved(s.keys, s.at - at) });
const swap = (list, was, ...now) => list.flatMap((x) => (x === was ? now.filter(Boolean) : [x]));

// ---------- the techniques, each taken away ----------

const indexAt = (lay, at) => { const i = lay.pics.findIndex((p) => p.at === at); return i >= 0 ? i : lay.pics.findIndex((p) => at >= p.at && at < p.end); };
// Whether a shot has this much more of its clip: from its start on, so many frames in all.
const lasts = (p, frames, lay, help) => !p.piece && p.in + secondsOf(p, frames, lay.fps) <= (help.lasts?.(p) ?? -1) + 1e-3;
const none = (why, of = null) => ({ none: why, ...(of ? { of } : {}) });
const OF_ITS_CLIP = new Set(['short', 'alike', 'moves', 'unseen']);

// Sound and picture change together at the cut before the shot k. early: the sound of k that came before its picture
// waits for it, and that of the shot before is heard to its last picture; else that of the shot before ends with its
// picture, and that of k is there from its first.
function soundWithPicture(lay, k, early) {
  const { fps } = lay;
  const [p, n] = [lay.pics[k - 1], lay.pics[k]];
  if (!p || !n || p.end !== n.at) return none('unknown');
  const cut = n.at;
  let sounds = lay.sounds;
  let [from, to] = [cut, cut];
  for (const s of ownSounds(lay, early ? n : p)) {
    if (early ? s.at >= cut : s.end <= cut) continue;
    // Where the same shot stands on the screen a little earlier, or later, its sound is there with it.
    const there = early ? lay.pics.findLast((q, i) => i < k - 1 && inStep(s, q, fps) && q.end > s.at) : lay.pics.find((q, i) => i > k && inStep(s, q, fps) && q.at < s.end);
    sounds = early ? swap(sounds, s, there && cutSound(s, s.at, there.end, fps), cutSound(s, cut, s.end, fps)) : swap(sounds, s, cutSound(s, s.at, cut, fps), there && cutSound(s, there.at, s.end, fps));
    from = Math.min(from, early ? there?.end ?? s.at : cut);
    to = Math.max(to, early ? cut : there?.at ?? s.end);
  }
  if (sounds === lay.sounds) return none('unknown');
  for (const s of ownSounds(lay, early ? p : n)) {
    if (early && s.end < cut && s.end > p.at) { sounds = swap(sounds, s, longerSound(s, { end: cut }, fps)); from = Math.min(from, s.end - s.fade_out); }
    if (!early && s.at > cut && s.at < n.end) { sounds = swap(sounds, s, longerSound(s, { at: cut }, fps)); to = Math.max(to, s.at + s.fade_in); }
  }
  return { pics: lay.pics, sounds, from, to };
}

// The shot k ends `d` frames sooner and everything after it comes that much sooner; the song plays on as it was.
function sooner(lay, k, d) {
  const { fps } = lay;
  const p = lay.pics[k];
  const after = lay.pics.slice(k + 1);
  const sounds = lay.sounds.flatMap((s) => {
    const mine = inStep(s, p, fps) && s.end > p.at && s.at < p.end + 1;
    if (after.some((q) => inStep(s, q, fps) && s.end >= q.at - 1 && s.at <= q.end + 1) && !mine) return [{ ...s, at: s.at - d, end: s.end - d }];
    if (!mine) return [s];
    // What went on under the next shot goes on under it as long.
    return [cutSound(s, s.at, s.end >= p.end - 1 ? s.end - d : Math.min(s.end, p.end - d), fps)].filter(Boolean);
  });
  return { pics: [...lay.pics.slice(0, k), { ...p, end: p.end - d }, ...after.map((q) => ({ ...q, at: q.at - d, end: q.end - d }))], sounds, from: p.end - d, to: p.end, gone: d };
}

const TAKEN = {
  'j-cut': (lay, k) => soundWithPicture(lay, k, true),
  'l-cut': (lay, k) => soundWithPicture(lay, k, false),
  // As long as the shots around it are.
  hold(lay, k) {
    const near = [-2, -1, 1, 2].map((d) => lay.pics[k + d]).filter(Boolean);
    if (!near.length) return none('unknown');
    const pace = Math.max(LEAST, Math.round(median(near.map(lengthOf))));
    const d = lengthOf(lay.pics[k]) - pace;
    return d < LEAST ? none('unknown') : sooner(lay, k, d);
  },
  // The shot before plays straight on.
  'jump-cut'(lay, k, place, help) {
    const [p, n] = [lay.pics[k - 1], lay.pics[k]];
    if (!p || p.key !== n.key) return none('unknown');
    if (!lasts(p, n.end - p.at, lay, help)) return none('short');
    const [a, b] = [ownSounds(lay, p), ownSounds(lay, n)];
    let sounds = lay.sounds;
    if (a.length && b.length) {
      for (const s of b) sounds = swap(sounds, s, null);
      const last = a.reduce((m, s) => (s.end > m.end ? s : m));
      sounds = swap(sounds, last, longerSound({ ...last, fade_out: b.at(-1).fade_out }, { end: n.end }, lay.fps));
    }
    return { pics: swap(swap(lay.pics, n, null), p, { ...p, end: n.end, trans: n.trans }), sounds, from: n.at, to: n.end };
  },
  // The picture stays where it was.
  cutaway(lay, k, place, help) {
    const [p, x] = [lay.pics[k - 1], lay.pics[k]];
    if (!p) return none('unknown');
    if (!lasts(p, x.end - p.at, lay, help)) return none('short');
    return { pics: swap(swap(lay.pics, x, null), p, { ...p, end: x.end }), sounds: lay.sounds, from: x.at, to: x.end };
  },
  // The same two shots, the second from a moment of it at which the camera does something else.
  'match-cut'(lay, k, place, help) {
    const n = lay.pics[k];
    const other = n.piece ? null : help.unlike?.(lay.pics[k - 1], n, secondsOf(n, lengthOf(n), lay.fps)) ?? null;
    return other === null ? none('alike') : { pics: swap(lay.pics, n, { ...n, in: other }), sounds: lay.sounds, from: n.at, to: n.end };
  },
  // The view stays as wide as it was.
  'punch-in'(lay, k) {
    const [p, n] = [lay.pics[k - 1], lay.pics[k]];
    if (!p || n.piece) return none(n.piece ? 'made' : 'unknown');
    return { pics: swap(lay.pics, n, { ...n, look: p.look }), sounds: lay.sounds, from: n.at, to: n.end };
  },
  dissolve(lay, k) {
    // It lies over the end of one shot: that of the cut nearest to it.
    const p = [lay.pics[k - 1], lay.pics[k]].find((x) => x && dissolveOf(x.trans));
    if (!p || p.piece) return none(p ? 'made' : 'unknown');
    const half = Math.ceil(dissolveOf(p.trans) / 2);
    return { pics: swap(lay.pics, p, { ...p, trans: 'cut' }), sounds: lay.sounds, from: p.end - half, to: p.end + half };
  },
  fade(lay, k) {
    const p = [lay.pics[k], lay.pics[k - 1]].find((x) => x && fadeOf(x.trans));
    if (!p || p.piece) return none(p ? 'made' : 'rises');
    return { pics: swap(lay.pics, p, { ...p, trans: 'cut' }), sounds: lay.sounds, from: p.end - fadeOf(p.trans), to: p.end };
  },
  'slow-motion': (lay, k, place, help) => atItsSpeed(lay, k, help),
  'time-lapse': (lay, k, place, help) => atItsSpeed(lay, k, help),
  // Every cut that lands on a beat around here lands between two.
  'cut-on-beat'(lay, k, place, help) {
    const beats = help.beats ?? [];
    const step = beats.length > 1 ? (beats.at(-1) - beats[0]) / (beats.length - 1) : OFF_BEAT_S * 2 * lay.fps;
    const d = Math.max(3, Math.round(step / 2));
    const near = (at) => beats.some((b) => Math.abs(b - at) <= NEAR_BEAT);
    const [a, b] = [lay.pics[k].at - Math.round(BEFORE_S * lay.fps), lay.pics[k].at + Math.round(AFTER_S * lay.fps)];
    let now = lay;
    const moved = [];
    for (let i = 1; i < lay.pics.length; i++) {
      const { at } = lay.pics[i];
      if (at < a || at > b || !(i === k || near(at))) continue;
      const next = roll(now, i, d, help);
      if (next) { now = { ...now, ...next }; moved.push(at); } else if (i === k) return none('short');
    }
    return { pics: now.pics, sounds: now.sounds, from: moved[0], to: moved.at(-1) + d };
  },
  // What the shot shows comes a second after the music.
  'hit-point'(lay, k, place, help) {
    const [p, n] = [lay.pics[k - 1], lay.pics[k]];
    const d = Math.min(Math.round(LATE_S * lay.fps), lengthOf(n) - LEAST);
    if (!p || d < LEAST || p.end !== n.at) return none('unknown');
    if (!lasts(p, lengthOf(p) + d, lay, help)) return none('short');
    const mine = new Set(ownSounds(lay, n));
    const sounds = lay.sounds.flatMap((s) => (mine.has(s) ? [cutSound({ ...s, at: s.at + d, end: s.end + d }, 0, n.end, lay.fps)].filter(Boolean) : [s]));
    return { pics: swap(swap(lay.pics, p, { ...p, end: n.at + d }), n, { ...n, at: n.at + d }), sounds, from: n.at, to: n.end };
  },
  // Its first shots, long enough to fill it.
  montage(lay, k, place, help) {
    const last = place.last === undefined ? k : indexAt(lay, place.last);
    const run = lay.pics.slice(k, last + 1);
    const [a, b] = [run[0].at, Math.min(run.at(-1).end, run[0].at + Math.round((MOST_S - BEFORE_S - AFTER_S) * lay.fps))];
    const want = Math.ceil((b - a) / Math.max(1, Math.ceil(run.length / 4)));
    const filled = [];
    let at = a;
    for (const p of run) {
      if (at >= b) break;
      const all = help.lasts?.(p);
      const have = p.piece ? lengthOf(p) : Math.floor((((all ?? 0) - p.in) / speedOf(p)) * lay.fps);
      const n = Math.min(want, have, b - at);
      if (n < LEAST) continue;
      // What is left is too short for a shot of its own.
      const end = b - (at + n) < LEAST * 2 && have >= b - at ? b : at + n;
      filled.push({ ...p, at, end, trans: 'cut' });
      at = end;
    }
    if (at < b || filled.length >= run.length) return none('short');
    const rest = run.filter((p) => p.at < b && p.end > b).map((p) => ({ ...p, in: p.in + secondsOf(p, b - p.at, lay.fps), at: b }));
    return { pics: [...lay.pics.slice(0, k), ...filled, ...rest, ...lay.pics.slice(k + run.findLastIndex((p) => p.at < b) + 1)], sounds: lay.sounds, from: a, to: b };
  },
  // It begins with its title.
  'cold-open'(lay) {
    const title = lay.titles.reduce((m, t) => (m && m.at <= t.at ? m : t), null);
    return !title || title.at < LEAST ? none('unknown') : { opens: title.at };
  },
  'freeze-frame'(lay, k, place, help) {
    const p = lay.pics[k];
    if (!p.still) return none('unsaid');
    const moving = { ...p, still: false, speed: 100 };
    return lasts(moving, lengthOf(p), lay, help) ? { pics: swap(lay.pics, p, moving), sounds: lay.sounds, from: p.at, to: p.end } : none('short');
  },
  'speed-ramp': () => none('unsaid'),
  'dip-to-color': () => none('unsaid'),
};
// The camera stands still instead: from another moment of the same clip, where there is one. Else it is much calmer there;
// and where it is so for less long than the shot, both clips end when that ends.
for (const id of ['pan-tilt', 'push-in', 'pull-back', 'handheld']) {
  TAKEN[id] = (lay, k, place, help) => {
    const p = lay.pics[k];
    if (p.piece) return none('made');
    const long = secondsOf(p, lengthOf(p), lay.fps);
    const from = (at, more) => ({ pics: swap(lay.pics, p, { ...p, in: at }), sounds: lay.sounds, from: p.at, to: p.end, ...more });
    const still = help.still?.(p, long) ?? null;
    if (still !== null) return from(still);
    const calm = help.calm?.(p, long) ?? null;
    if (calm !== null) return from(calm, { calm: true });
    const some = long > CALM_LEAST_S ? help.calmFor?.(p, long, CALM_LEAST_S * speedOf(p)) ?? null : null;
    if (some) return from(some.at, { ...(some.still ? {} : { calm: true }), ends: p.at + Math.floor((some.lasts / speedOf(p)) * lay.fps) });
    return none(help.seen?.(p) === false ? 'unseen' : 'moves');
  };
}
// The techniques that can be taken away at all, for the table in docs/reference/techniques.md.
export const TAKEN_AWAY = Object.freeze(Object.keys(TAKEN));

function atItsSpeed(lay, k, help) {
  const p = lay.pics[k];
  if (p.piece || speedOf(p) === 1) return none(p.piece ? 'made' : 'unknown');
  const real = { ...p, speed: 100 };
  if (lasts(real, lengthOf(p), lay, help)) return { pics: swap(lay.pics, p, real), sounds: lay.sounds, from: p.at, to: p.end };
  // The clip has no more: what it shows is over sooner.
  const short = Math.floor(lengthOf(p) * speedOf(p));
  if (short < LEAST || speedOf(p) > 1) return none('short');
  const out = sooner(lay, k, lengthOf(p) - short);
  return { ...out, pics: out.pics.map((q, i) => (i === k ? { ...q, speed: 100 } : q)), from: p.at };
}
// The cut before the shot i comes d frames later, or sooner where the shot before has no more; null where neither does.
function roll(lay, i, d, help) {
  const [p, n] = [lay.pics[i - 1], lay.pics[i]];
  if (p.end !== n.at || p.piece || n.piece) return null;
  const by = lengthOf(n) - d >= LEAST && lasts(p, lengthOf(p) + d, lay, help) ? d : lengthOf(p) - d >= LEAST && n.in - secondsOf(n, d, lay.fps) >= 0 ? -d : 0;
  if (!by) return null;
  const at = n.at + by;
  const sounds = lay.sounds.flatMap((s) => {
    if (isMusic(s)) return [s];
    if (s.end === n.at && inStep(s, p, lay.fps)) return [longerSound(s, { end: at }, lay.fps)];
    if (s.at === n.at && inStep(s, n, lay.fps)) return [longerSound(s, { at }, lay.fps)];
    return [s];
  });
  return { pics: swap(swap(lay.pics, p, { ...p, end: at }), n, { ...n, at, in: n.in + secondsOf(n, by, lay.fps) }), sounds };
}

// ---------- the two clips ----------

// place: { at, last?, sound_to? }: the first frame of the technique's shot in the film, of a montage also that of its last.
// help: what only the clips can say: lasts(pic) how long its clip is, still(pic, s), calm(pic, s) and unlike(before, pic, s) from where
// in its clip the camera stands still, is much calmer than in the shot, or moves otherwise, for that long (null where nowhere),
// calmFor(pic, s, least) { at, lasts, still } where it is one of the first two for as long as can be, seen(pic) whether anybody looked at how the
// camera moves in it, beats of the song in frames. movie: { pictures, sound }: whether the film's own movie can be had for each.
export function planOf(concept, lay, place, help = {}) {
  const k = indexAt(lay, place.at);
  if (k < 0 || !TAKEN[concept]) return none('unknown');
  const taken = TAKEN[concept](lay, k, place, help);
  if (taken.none) {
    // Of a clip nobody can read nothing is known, which is no word about the clip.
    const lost = OF_ITS_CLIP.has(taken.none) ? [lay.pics[k], lay.pics[k - 1]].find((p) => p?.lost) : null;
    return lost ? none(lost.lost, 'picture') : taken;
  }
  const { fps } = lay;
  const [before, after, most] = [BEFORE_S, AFTER_S, MOST_S].map((s) => Math.round(s * fps));
  if (taken.opens !== undefined) {
    const long = Math.min(lay.end, taken.opens + 2 * after);
    if (long > most * 2) return none('long');
    return finish(lay, help, { of: lay, a: 0, b: long }, { of: lay, a: taken.opens, b: long }, { from: 0, with_to: taken.opens, without_to: 0 });
  }
  const gone = taken.gone ?? 0;
  // Of a hold all of it is watched, though the two differ only from where the shorter one ends.
  const a = Math.max(0, (concept === 'hold' ? lay.pics[k].at : taken.from) - before);
  let b = Math.min(lay.end, taken.to + after, taken.ends ?? Infinity);
  if (gone && b - a > most * 2) return none('long');
  if (!gone && b - a > most) b = Math.max(taken.from + after, a + most);
  const to = Math.min(b, taken.to);
  const plan = finish(lay, help, { of: lay, a, b }, { of: taken, a, b: b - gone }, { from: taken.from - a, with_to: to - a, without_to: to - a - gone });
  return taken.calm && !plan.none ? { ...plan, calm: true } : plan;
}
// one and other: { of: the rows, a, b: from which frame to which of them }.
function finish(lay, help, one, other, marks) {
  const two = [one, other].map((x) => ({ ...x, side: windowOf(x.of, x.a, x.b, lay.fps) }));
  const film = two.every(({ side }) => side.pics.every((p) => inFilm(p, lay)) && side.pics.every((p, i) => !i || joinsAsThere(side.pics[i - 1], p, lay)));
  for (const { side } of two) {
    const lost = picturesThere(side, lay, help.movie?.pictures);
    if (lost) return none(lost.lost, 'picture');
  }
  const plan = { with: two[0].side, without: two[1].side, start: one.a, marks, film };
  if (!two.some(({ side }) => side.sounds.some((s) => s.lost))) return plan;
  if (two.some(({ side }) => side.sounds.some((s) => s.lost === 'held' && !muted(s)))) return none('held', 'sound');
  // Where nothing of the sound is another in the two, all of it is the film's.
  const all = help.movie?.sound && two.every((x) => sameThere(x.of.sounds, lay, x.a, x.b, 0));
  const heard = two.map((x) => (all ? { from: [{ at: 0, end: x.b - x.a, from: x.a }] } : heardThere(x, lay, help.movie?.sound)));
  const lost = heard.find((h) => h.lost);
  if (lost) return none(lost.lost.lost, 'sound');
  two.forEach(({ side }, i) => { side.heard = heard[i].from; side.sounds = side.sounds.filter((s) => !s.lost).flatMap((s) => around(s, side.heard, lay.fps)); });
  return { ...plan, meter: two.some(({ side }) => side.sounds.length) ? meterOf(lay, one.a, one.b) : null };
}

// ---------- what only the film's own movie has ----------

// Which pictures of a side are taken from the movie one by one: those nobody can read, and those one of them dissolves
// into or out of. Gives one that cannot be had there, or null. One that is held back is had from nowhere.
function picturesThere(side, lay, movie) {
  const take = (p) => { if (!movie || filmAt(p, lay) === null) return false; p.there = true; return true; };
  for (const p of side.pics) if (p.lost && (p.lost === 'held' || !take(p))) return p;
  for (let again = true; again;) {
    again = false;
    for (let i = 1; i < side.pics.length; i++) {
      const [p, n] = [side.pics[i - 1], side.pics[i]];
      if (!dissolveOf(p.trans) || !!p.there === !!n.there) continue;
      const [had, not] = p.there ? [p, n] : [n, p];
      if (!take(not)) return had;
      again = true;
    }
  }
  return null;
}

// How loud a sound is at a frame, in dB.
export function loudAt(s, f) {
  const fades = [s.fade_in ? (f - s.at) / s.fade_in : 1, s.fade_out ? (s.end - f) / s.fade_out : 1].map((x) => Math.max(0, Math.min(1, x)));
  return (s.level ?? 0) + markAt(marksOf(s.keys), f - s.at) + 20 * Math.log10(fades[0] * fades[1] + 1e-9);
}
// Whether from a to b nothing else is heard in these rows than in the film `by` frames later, each sound as loud.
function sameThere(sounds, lay, a, b, by) {
  const near = (list, from, to) => list.filter((s) => s.at < to && s.end > from && !muted(s));
  const [here, there] = [near(sounds, a, b), near(lay.sounds, a + by, b + by)];
  const phase = (s) => s.in * lay.fps - s.at;
  for (let f = a; f < b; f++) {
    const on = (list, t) => list.filter((s) => s.at <= t && s.end > t).map((s) => ({ s, db: loudAt(s, t) })).filter((x) => x.db > HEARD_DB);
    const film = on(there, f + by);
    for (const x of on(here, f)) {
      const i = film.findIndex((y) => y.s.key === x.s.key && y.s.channels === x.s.channels && Math.abs(phase(x.s) - phase(y.s) - by) <= 1 && Math.abs(x.db - y.db) <= SAME_DB);
      if (i < 0) return false;
      film.splice(i, 1);
    }
    if (film.length) return false;
  }
  return true;
}
// The stretches of a side in which the movie is heard: { from: [{ at, end, from }] }, or { lost }, a sound it does not have so.
function heardThere({ of, a, b }, lay, movie) {
  const lost = of.sounds.filter((s) => s.lost && s.at < b && s.end > a && !muted(s));
  if (!lost.length) return { from: [] };
  if (!movie) return { lost: lost[0] };
  const out = [];
  for (const s of lost) {
    const by = s.was.at + Math.round((s.in - s.was.in) * lay.fps) - s.at;
    const [from, to] = [Math.max(a, s.at), Math.min(b, s.end)];
    // Where it is cut it goes down, and the movie does so with it.
    if (!sameThere(of.sounds, lay, from + (s.at > a ? SOFT : 0), to - (s.end < b ? SOFT : 0), by)) return { lost: s };
    const [early, late] = [Math.max(a, from - SOFT), Math.min(b, to + SOFT)];
    out.push({ at: sameThere(of.sounds, lay, early, from + SOFT, by) ? early : from, end: sameThere(of.sounds, lay, to - SOFT, late, by) ? late : to, core: [from, to], by });
  }
  out.sort((x, y) => x.at - y.at);
  const from = [];
  for (const x of out) {
    const last = from.at(-1);
    if (last && last.end > x.at - 2 * SOFT && last.by === x.by && (last.end >= x.at || sameThere(of.sounds, lay, last.end, x.at, x.by))) { last.end = Math.max(last.end, x.end); last.core[1] = Math.max(last.core[1], x.core[1]); continue; }
    if (last && last.end > x.at) { last.end = Math.min(last.end, last.core[1]); x.at = Math.max(x.at, x.core[0]); }
    from.push(x);
  }
  return { from: from.map((x) => ({ at: x.at - a, end: x.end - a, from: x.at + x.by })) };
}
// What is left of a sound where the movie is not heard, the one going down as the other comes up.
function around(s, heard, fps) {
  let rest = [s];
  for (const h of heard) {
    rest = rest.flatMap((x) => (x.end <= h.at || x.at >= h.end ? [x] : [x.at < h.at ? cutSound(x, x.at, h.at + SOFT, fps) : null, x.end > h.end ? cutSound(x, h.end - SOFT, x.end, fps) : null].filter(Boolean)));
  }
  return rest;
}
// The longest stretch of the film in which one sound is heard and no lost one, in the place itself or near it.
function meterOf(lay, a, b) {
  const lost = lay.sounds.filter((s) => s.lost);
  const known = lay.sounds.filter((s) => !s.lost && !muted(s));
  const longest = (from, to) => {
    let best = { from: 0, to: 0 };
    let at = from;
    const end = (t) => { for (const s of known) if (Math.min(s.end, t) - Math.max(s.at, at) > best.to - best.from) best = { from: Math.max(s.at, at), to: Math.min(s.end, t) }; };
    for (const s of lost) { if (s.end <= at || s.at >= to) continue; if (s.at > at) end(s.at); at = Math.max(at, s.end); }
    if (at < to) end(to);
    return best;
  };
  const here = longest(a, b);
  const is = here.to - here.from >= METER_S * lay.fps ? here : longest(Math.max(0, a - METER_NEAR_S * lay.fps), Math.min(lay.end, b + METER_NEAR_S * lay.fps));
  if (is.to <= is.from) return null;
  const to = Math.min(is.to, is.from + Math.round(METER_MOST_S * lay.fps));
  return { from: is.from, to, sounds: windowOf({ pics: [], sounds: known }, is.from, to, lay.fps).sounds };
}
// What of it plays between two frames, from its first on.
function windowOf({ pics, sounds }, a, b, fps) {
  return {
    frames: b - a,
    pics: pics.filter((p) => p.end > a && p.at < b).map((p) => {
      const at = Math.max(p.at, a);
      return { ...p, in: p.in + secondsOf(p, at - p.at, fps), at: at - a, end: Math.min(p.end, b) - a, trans: p.end <= b ? p.trans : 'cut' };
    }),
    sounds: sounds.map((s) => cutSound(s, a, b, fps)).filter(Boolean).map((s) => ({ ...s, at: s.at - a, end: s.end - a })),
  };
}

// Where in the film as it was sent a picture is, by its first frame there; null when it shows what the film does not.
function filmAt(p, lay) {
  const from = Math.round(((p.in - p.was.in) / speedOf(p)) * lay.fps);
  const at = p.was.at + from;
  const is = lay.pics.find((q) => q.was.at === p.was.at);
  return is && is.still === p.still && from >= 0 && at + lengthOf(p) <= p.was.end && speedOf(is) === speedOf(p) && is.look === p.look && (is.trans === p.trans || at + lengthOf(p) < p.was.end) ? at : null;
}
const inFilm = (p, lay) => filmAt(p, lay) !== null;
// Whether two pictures meet as they do in the film, or where nothing runs from one into the other there.
function joinsAsThere(p, n, lay) {
  const [a, b] = [filmAt(p, lay) + lengthOf(p), filmAt(n, lay)];
  if (a === b) return true;
  const over = lay.pics.some((q) => (dissolveOf(q.trans) || fadeOf(q.trans)) && [a, b].some((t) => Math.abs(q.was.end - t) <= Math.max(dissolveOf(q.trans), fadeOf(q.trans))));
  return !over;
}

// One side as a list the kit draws (kit/render-part.mjs). movie: the film's own, where all its pictures are taken from
// it; film: the same, for the pictures and the sounds that only it has. louder: the gain of every other sound, to be as
// loud as the film is.
export function tableOf(side, lay, { movie = null, film = movie, louder = 0 } = {}) {
  const { fps } = lay;
  const rows = [];
  const n = (x) => String(Math.round(x * 1e6) / 1e6);
  // A tenth of a frame early, so that a rounded time never misses the frame it means.
  const there = (r, i) => ({ kind: 'pic', row: `V${i + 1}`, file: film, src_in: n(Math.max(0, (r.from - 0.1) / fps)), rec_in: r.at, rec_out: r.end, level_db: OFF_DB, framing: 'fill', trans_out: 'cut' });
  if (movie) {
    // Pictures that follow one another in the film are one stretch of it.
    for (const p of side.pics) {
      const from = filmAt(p, lay);
      const last = rows.at(-1);
      if (last && last.from + last.end - last.at === from && last.end === p.at) last.end = p.end; else rows.push({ from, at: p.at, end: p.end });
    }
    rows.forEach((r, i) => { rows[i] = there(r, i); });
  } else {
    side.pics.forEach((p, i) => rows.push(p.there ? there({ from: filmAt(p, lay), at: p.at, end: p.end }, i) : {
      kind: 'pic', row: `V${i + 1}`, file: p.piece?.file ?? p.file, src_in: n(p.piece ? (p.was.at - p.piece.at) / fps + (p.in - p.was.in) / speedOf(p) : p.in),
      rec_in: p.at, rec_out: p.end, level_db: OFF_DB, ...(p.piece ? { framing: 'fill' } : { ...p.look, speed: p.speed }), trans_out: p.trans,
    }));
  }
  side.sounds.forEach((s, i) => rows.push({
    kind: 'snd', row: `A${i + 1}`, file: s.file, src_in: n(s.in), rec_in: s.at, rec_out: s.end, lane: -1 - i, level_db: s.level === null && !louder ? null : n((s.level ?? 0) + (s.level !== null && s.level <= -90 ? 0 : louder)),
    keys: marksMoved(s.keys, s.at), fade_in: s.fade_in || null, fade_out: s.fade_out || null, channels: s.channels,
  }));
  for (const [i, h] of (side.heard ?? []).entries()) {
    rows.push({ kind: 'snd', row: `F${i + 1}`, file: film, src_in: n(h.from / fps), rec_in: h.at, rec_out: h.end, lane: -1 - side.sounds.length - i, fade_in: SOFT, fade_out: SOFT });
  }
  return `${[EDIT_TABLE_COLUMNS.join('\t'), ...rows.map((r) => EDIT_TABLE_COLUMNS.map((c) => String(r[c] ?? '')).join('\t'))].join('\n')}\n`;
}
