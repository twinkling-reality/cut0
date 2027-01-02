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
// And for a moment of a clip, whether a cut has it or not: a yes, a no or a note to those seconds, or, as an answer of its own, that
// they are not sure about it (a note too, with words or without). { clip, in_s, out_s, unsure? }, or null.
export const ofMoment = (clip, in_s, out_s) => `keep:${clip}:${in_s}-${out_s}`;
export const ofUnsure = (clip, in_s, out_s) => `unsure:${clip}:${in_s}-${out_s}`;
export function parseMoment(origin) {
  const m = typeof origin === 'string' ? /^(keep|unsure):([^:]+):(\d+(?:\.\d+)?)-(\d+(?:\.\d+)?)$/.exec(origin) : null;
  return m ? { clip: m[2], in_s: Number(m[3]), out_s: Number(m[4]), ...(m[1] === 'unsure' ? { unsure: true } : {}) } : null;
}
// And for what they said of a place of a film they liked or turned down, by its id or by that of a word on it: whether it is for all their films
// (place-said.mjs), and what makes it work, or why it does not, in their own words (places.mjs). Both are told with the place, and in no
// list of what there is to do. { asked: 'films' | 'works', of }, or null.
export const ofFilms = (id) => `films:${id}`;
export const ofWorks = (id) => `works:${id}`;
export function parseOfPlace(origin) {
  const m = typeof origin === 'string' ? /^(films|works):([a-z]\d+)$/.exec(origin) : null;
  return m ? { asked: m[1], of: m[2] } : null;
}
// And for what they said in cut0 of a movie they were sent in a chat, by its number in the film's list of those (tries.mjs). Its context says which
// that is, for an agent that reads the words. The number, or null.
export const ofTry = (n) => `try:${n}`;
export function parseTry(origin) {
  const m = typeof origin === 'string' ? /^try:([1-9]\d{0,8})$/.exec(origin) : null;
  return m ? Number(m[1]) : null;
}
const cent = (s) => Math.round(s * 100) / 100;
export const momentWords = ({ clip, in_s, out_s }) => `${cent(in_s)} to ${cent(out_s)} s of ${clip}`;
