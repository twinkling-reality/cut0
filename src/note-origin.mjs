// Where a note points, as it is kept beside its words: a time or a stretch of a cut that was sent, or a cut as a whole.
// Never rounded up: a moment just before a cut would be the shot after it.
const cents = (t) => (Math.floor(t * 100 + 1e-6) / 100).toFixed(2);
export const noteOrigin = (film, t, until = null) => `watch:${film}:${cents(t)}${until === null ? '' : `-${cents(until)}`}`;
// until: where they named a stretch ("0:20 to 0:27"), its end.
export function parseNoteOrigin(origin) {
  const m = typeof origin === 'string' ? /^watch:(.+):(\d+(?:\.\d+)?)(?:-(\d+(?:\.\d+)?))?$/.exec(origin) : null;
  return m ? { film: m[1], t: Number(m[2]), ...(m[3] ? { until: Number(m[3]) } : {}) } : null;
}
// The same for what was said of a cut as a whole.
export const ofCut = (name) => `cut:${name}`;
// And for a moment of a clip, whether a cut has it or not: a yes or a no to those seconds. { clip, in_s, out_s }, or null.
export const ofMoment = (clip, in_s, out_s) => `keep:${clip}:${in_s}-${out_s}`;
export function parseMoment(origin) {
  const m = typeof origin === 'string' ? /^keep:([^:]+):(\d+(?:\.\d+)?)-(\d+(?:\.\d+)?)$/.exec(origin) : null;
  return m ? { clip: m[1], in_s: Number(m[2]), out_s: Number(m[3]) } : null;
}
const cent = (s) => Math.round(s * 100) / 100;
export const momentWords = ({ clip, in_s, out_s }) => `${cent(in_s)} to ${cent(out_s)} s of ${clip}`;
