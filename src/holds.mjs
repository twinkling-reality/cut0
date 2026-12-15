// What a hold covers. A hold is true (the whole file) or a list of [t, t_end] ranges in seconds.
// It covers the media and everything derived from it: an observation, moment, transcript line,
// claim or owner words about a held range is never given out, and a series measured over the
// whole file (loudness, motion, sound windows, Vision frames) loses its samples inside held ranges.
// A summary of the whole file is given out only while no part of the file is held.

export const overlaps = (a, b, ranges) => ranges.some(([s, e]) => a < e && b > s);
const within = (t, ranges) => ranges.some(([s, e]) => t >= s && t < e);
// Momentary loudness is measured over the 400 ms before each sample.
const LOUDNESS_WINDOW = 0.4;

const SERIES = {
  'loudness.momentary': (v, r) => ({ ...v, values: v.values.map((x, k) => (overlaps(v.t0 + k * v.step - LOUDNESS_WINDOW, v.t0 + k * v.step, r) ? null : x)) }),
  // Each value is the change from the frame before: the first after a held range is from a held frame.
  'motion.ydif': (v, r) => {
    const keep = v.times.map((t, k) => !within(t, r) && !(k > 0 && within(v.times[k - 1], r)));
    return { ...v, times: v.times.filter((_, k) => keep[k]), values: v.values.filter((_, k) => keep[k]) };
  },
  'motion.held': (v, r) => { const frames = (v.frames ?? []).filter((f) => !within(f.t, r)); return { ...v, count: frames.length, frames }; },
  'vision.frames': (v, r) => ({ ...v, frames: (v.frames ?? []).filter((f) => !within(f.t, r)) }),
  'sound.windows': (v, r) => ({ ...v, windows: (v.windows ?? []).filter((w) => !overlaps(w.t, w.t + w.d, r)) }),
  'sound.speech': (v, r) => {
    const spans = (v.spans ?? []).filter(([s, e]) => !overlaps(s, e, r));
    return { ...v, spans, seconds: Math.round(spans.reduce((a, [s, e]) => a + e - s, 0) * 1e6) / 1e6 };
  },
};
export const isSeries = (name) => Object.hasOwn(SERIES, name);

// An observation as it may be given out under a hold, or null when the hold covers it.
// `o` has name, about ({ in_s, out_s } for a range) and value.
export function underHold(o, hold) {
  if (!hold) return o;
  if (hold === true) return null;
  if (o.about && o.about.in_s !== null && o.about.in_s !== undefined) return overlaps(o.about.in_s, o.about.out_s, hold) ? null : o;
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
