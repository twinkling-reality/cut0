// What a hold covers. A hold is true (the whole file) or a list of [t, t_end] ranges in seconds.
// It covers the media and everything derived from it: an observation, moment, transcript line,
// claim or owner words about a held range is never given out, and a series measured over the
// whole file (loudness, motion, sound windows, Vision frames, beats) loses its samples inside held ranges
// and what it says of the whole file (a song's meter).
// A summary of the whole file is given out only while no part of the file is held.

import { mergeHolds } from './records.mjs';
import { withoutParts } from './song-cutter.mjs';

export const overlaps = (a, b, ranges) => ranges.some(([s, e]) => a < e && b > s);
const within = (t, ranges) => ranges.some(([s, e]) => t >= s && t < e);
const upTo = (t, ranges) => ranges.some(([s, e]) => t >= s && t <= e);
// Momentary loudness is measured over the 400 ms before each sample.
const LOUDNESS_WINDOW = 0.4;
// A song's stop, lift or drop is told from the 4 s on either side of it (4.5 s with the blocks and
// windows it is measured in), a section's bounds from the 6 s on either side of them: a hold on
// those seconds covers the mark or the section too. The music analysis never hears a held range (it
// is silent in what the analysis reads, with the sound a decode can carry out of it), so nothing it
// reports depends on one: a music run keeps the ranges it had silent (`muted` in its params) and the
// ranges held when it was made (`held`), and none of a run is given out under
// a hold on any other range, until the song is measured again with it silent: once more after a job
// that ran while the hold changed or was released, and at start for a run that heard part of what is
// held or had silent what is no longer held.
const HEARD_AROUND = { 'music.mark': 4.5, 'music.section': 6, 'music.phrase': 6, 'music.ending': 4.5, 'music.entry': 4.5 };
export const heardRange = (name, a, b) => [a - (HEARD_AROUND[name] ?? 0), b + (HEARD_AROUND[name] ?? 0)];
// Whether a music or speech run heard part of a hold: a held range not inside the ranges it had
// silent. The other way round, whether it had silent a range no longer held.
export function heardHeld(hold, muted) {
  if (!Array.isArray(hold)) return false;
  const silent = mergeHolds(null, muted ?? [], { cap: false }) ?? [];
  return hold.some(([s, e]) => !silent.some(([a, b]) => a <= s && b >= e));
}
// The ranges each music run had silent, read once per run.
export function mutedBy(store) {
  const seen = new Map();
  return (run) => {
    if (!seen.has(run)) seen.set(run, store.getRun(run)?.params?.muted ?? []);
    return seen.get(run);
  };
}

// Things with a start and an end, cut to what is outside of the ranges.
const clear = (list, r) => list.flatMap((x) => (x.out_s - x.in_s > 0.05 ? spansOutside([[x.in_s, x.out_s]], r) : overlaps(x.in_s, x.out_s + 1e-6, r) ? [] : [[x.in_s, x.out_s]]).map(([in_s, out_s]) => ({ ...x, in_s, out_s })));

const SERIES = {
  'loudness.momentary': (v, r) => ({ ...v, values: v.values.map((x, k) => (overlaps(v.t0 + k * v.step - LOUDNESS_WINDOW, v.t0 + k * v.step, r) ? null : x)) }),
  'music.heard': (v, r) => withoutParts(v, r),
  // Each value is the change from the frame before: the first after a held range is from a held frame.
  'motion.ydif': (v, r) => {
    const keep = v.times.map((t, k) => !within(t, r) && !(k > 0 && within(v.times[k - 1], r)));
    return { ...v, times: v.times.filter((_, k) => keep[k]), values: v.values.filter((_, k) => keep[k]) };
  },
  'motion.held': (v, r) => { const frames = (v.frames ?? []).filter((f) => !within(f.t, r)); return { ...v, count: frames.length, frames }; },
  // Where a shot ends inside what is held is not told, nor a change that begins or ends there.
  'clip.shots': (v, r) => ({ ...v, changes: (v.changes ?? []).filter((c) => !overlaps(c.from_s - 1e-6, c.to_s + 1e-6, r)), flashes: (v.flashes ?? []).filter((f) => !overlaps(f.from_s, f.to_s, r)) }),
  // What was put on a clip is told for the seconds that are not held, and no words of those that are.
  'clip.marks': (v, r) => ({ ...v, pictures: clear(v.pictures ?? [], r), text: clear(v.text ?? [], r), logos: clear(v.logos ?? [], r) }),
  // Each row tells what moved since the frame before: the first after a held range tells of a held frame too.
  'clip.follow': (v, r) => ({ ...v, moves: (v.moves ?? []).filter((m) => !overlaps(m[0] - (v.step ?? 0.1) * 3, m[0] + 1e-6, r)), people: (v.people ?? []).filter((p) => !upTo(p.t, r)) }),
  'clip.words': (v, r) => ({ ...v, lines: (v.lines ?? []).filter((l) => !overlaps(l.in_s, l.out_s + 1e-6, r)) }),
  'vision.frames': (v, r) => ({ ...v, frames: (v.frames ?? []).filter((f) => !within(f.t, r)) }),
  'sound.windows': (v, r) => ({ ...v, windows: (v.windows ?? []).filter((w) => !overlaps(w.t, w.t + w.d, r)) }),
  // A beat at a range's very end is the sound coming back, which the silence made: none is kept.
  'music.beats': (v, r) => ({ ...v, beats: (v.beats ?? []).filter((t) => !upTo(t, r)), downbeats: (v.downbeats ?? []).filter((t) => !upTo(t, r)), meter: null }),
  'speech.voice': (v, r) => ({ ...v, stretches: (v.stretches ?? []).filter(([s, e]) => !overlaps(s, e, r)) }),
  'speech.also': (v, r) => ({ ...v, lines: (v.lines ?? []).filter(([s, e]) => !overlaps(s, e, r)), ...(v.perhaps ? { perhaps: v.perhaps.filter(([s, e]) => !overlaps(s, e, r)) } : {}) }),
  'sound.speech': (v, r) => {
    const spans = (v.spans ?? []).filter(([s, e]) => !overlaps(s, e, r));
    return { ...v, spans, seconds: Math.round(spans.reduce((a, [s, e]) => a + e - s, 0) * 1e6) / 1e6 };
  },
};
export const isSeries = (name) => Object.hasOwn(SERIES, name);

// An observation as it may be given out under a hold, or null when the hold covers it.
// `o` has name, about ({ in_s, out_s } for a range) and value; `mutedOf` (from mutedBy) gives the
// ranges a music run had silent, for an observation read back with its run.
export function underHold(o, hold, mutedOf = null) {
  if (!hold) return o;
  if (hold === true) return null;
  if (mutedOf && (o.name.startsWith('music.') || o.name.startsWith('speech.')) && heardHeld(hold, mutedOf(o.run))) return null;
  if (o.about && o.about.in_s !== null && o.about.in_s !== undefined) return overlaps(...heardRange(o.name, o.about.in_s, o.about.out_s), hold) ? null : o;
  if (!isSeries(o.name)) return null;
  return o.value === undefined ? o : { ...o, value: SERIES[o.name](o.value, hold) };
}

// A claim or owner words about an asset: given out unless the hold covers what it is about.
export function recordUnderHold(about, hold) {
  if (!hold) return true;
  if (hold === true) return false;
  if (about && about.in_s !== null && about.in_s !== undefined) return !overlaps(about.in_s, about.out_s, hold);
  return true;
}

// Speech spans with held ranges cut out, so held speech is never transcribed.
export function spansOutside(spans, hold) {
  if (!Array.isArray(hold)) return spans;
  const out = [];
  for (const [s, e] of spans) {
    let parts = [[s, e]];
    for (const [hs, he] of hold) {
      parts = parts.flatMap(([a, b]) => (a < he && b > hs ? [[a, Math.min(b, hs)], [Math.max(a, he), b]].filter(([x, y]) => y - x > 0.05) : [[a, b]]));
    }
    out.push(...parts);
  }
  return out;
}

const PLACEMENT_RANGE = /^cut0:\/\/range\/(a[0-9a-f]{16})\/(-?\d+(?:[./]\d+)?)s?-(-?\d+(?:[./]\d+)?)s?$/;
const PLACEMENT_ASSET = /^cut0:\/\/asset\/(a[0-9a-f]{16})$/;

function parsePlacementNum(s) {
  const i = s.indexOf('/');
  if (i < 0) return Number(s);
  const den = Number(s.slice(i + 1));
  return den ? Number(s.slice(0, i)) / den : NaN;
}

// Whether an fcp.placement observation's value touches held media: whole hold or a source range
// overlapping a partial hold, on video or split audio, under either asset-key or path-key holds.
export function placementHeld(v, heldOf) {
  if (!v || typeof v !== 'object' || typeof heldOf !== 'function') return false;
  if (typeof v.ref_sequence === 'string' && heldOf(v.ref_sequence) === true) return true;
  const uris = [
    ...(Array.isArray(v.files) ? v.files : []),
    ...(Array.isArray(v.sources) ? v.sources : []),
    ...(Array.isArray(v.audio?.files) ? v.audio.files : []),
    ...(Array.isArray(v.audio?.sources) ? v.audio.sources : []),
  ];
  for (const u of uris) {
    if (typeof u !== 'string') continue;
    let m = PLACEMENT_RANGE.exec(u);
    if (m) {
      const h = heldOf(m[1]);
      if (!h) continue;
      if (h === true) return true;
      const a = parsePlacementNum(m[2]);
      const b = parsePlacementNum(m[3]);
      if (!Number.isFinite(a) || !Number.isFinite(b) || overlaps(a, b, h)) return true;
      continue;
    }
    m = PLACEMENT_ASSET.exec(u);
    if (m && heldOf(m[1])) return true;
  }
  return false;
}
