// One version's shots as /api/board/shots gives them, where each is in the version's movie, the shot on screen at a time
// of it, and what the page says of a shot's techniques: what the Shots page (shots.js) and the Film page's player
// (chapters.js, while a part plays) both read, so the two say the same of the same shot.
import { HIDDEN } from './version-words.js';

export const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
// Words from the read on one line, or null for none.
export const plain = (s) => (typeof s === 'string' && s.replace(/\s+/g, ' ').trim() ? s.replace(/\s+/g, ' ').trim() : null);
// A short value the read may give as words or as a thing with a label.
export const said = (v) => plain(v) ?? plain(v?.label) ?? plain(v?.name) ?? null;
// What the engine gives in place of a line or a reason it keeps back until the owner picks
// (src/reasons.mjs HIDDEN): not the version's or the shot's words.
export const told = (s) => { const t = plain(s); return t === HIDDEN ? null : t; };
export const keptBack = (s) => plain(s) === HIDDEN;
// Where one is kept back the page says so, pale, in the film screen's words for it (chapters.js); "No reason
// recorded" is said only where there truly is none.
export const KEPT_BACK = 'Hidden until picked';
// A place in the film: 2:14, or 1:02:14 past an hour; to a tenth (0:01.5) where a version's shots
// are too short to tell apart by the second.
export const time = (t) => {
  const s = Math.max(0, Math.round(Number(t) || 0));
  const m = Math.floor(s / 60);
  return m >= 60 ? `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}` : `${m}:${String(s % 60).padStart(2, '0')}`;
};
export const stamp = (t, fine) => {
  if (!fine) return time(t);
  const d = Math.floor(Math.max(0, Number(t) || 0) * 10 + 1e-6);
  return `${time(Math.floor(d / 10))}.${d % 10}`;
};
// A shot the read places in the film: both of its times, the end not before the start.
export const timedShot = (x) => num(x?.film_in_s) != null && num(x?.film_out_s) != null && x.film_out_s >= x.film_in_s;

// A version's shots read: the ones with a place in the film in film order, then the ones the read gives no time for,
// in the order the read lists them (the file's). Its count and its length as the read says them; where it says no
// length, the length of its shots when every one has a time, else none: it is not known.
export function shotsRead(s) {
  const all = (Array.isArray(s?.shots) ? s.shots : []).filter((x) => x && typeof x === 'object');
  const timed = all.filter(timedShot).sort((a, b) => a.film_in_s - b.film_in_s || (num(a.index) ?? 0) - (num(b.index) ?? 0));
  const list = [...timed, ...all.filter((x) => !timedShot(x))];
  const total = num(s?.total_shots) ?? list.length;
  const dur = num(s?.duration_s) ?? (timed.length < list.length ? null : timed.length ? timed.at(-1).film_out_s - timed[0].film_in_s : 0);
  const fine = timed.some((x, i) => i && time(x.film_in_s) === time(timed[i - 1].film_in_s));
  // One frame of the version in seconds, when the read gives its rate: two lengths no further
  // apart are the same length, as the engine reads two ranges (changes.mjs).
  const frame = num(s?.fps) > 0 ? 1 / s.fps : 0;
  // Where the version's first shot stands in its part and how far into the part its movie
  // begins, when the read says (a version picked up from a work folder, placed by its frames).
  const start = num(s?.start_s);
  return { list, total: Math.max(total, list.length), dur, fine, frame, start, from: num(s?.preview_from_s) ?? 0, techniques: s?.techniques_changed ?? null };
}

// Where the movie starts in the film, as the page guesses it where the read does not say: the
// start of its part (`at`). A version's shots may begin some seconds into it and end some seconds before
// it does.
// A version picked up from a work folder times its shots from its own start, not the film's: when
// the first shot starts before the part does, the movie starts at 0.
const baseOf = (list, at) => {
  const first = list.find(timedShot)?.film_in_s;
  return first != null && first < at - 0.05 ? 0 : at;
};
// Where a shot is in the version's movie, from the movie's start: its start and its end in
// seconds, or null where that is not known (a shot with no time). `read`: shotsRead's; `made`: the movie is one cut0
// makes on request (its preview carries one); `at`: where the part starts in the film.
// For a version picked up from a work folder the engine says it (follower.mjs shots): on each shot
// movie_in_s and movie_out_s, when its file's frames place the shots; and on the read start_s,
// where the version's first shot stands in its part, and preview_from_s, how far into the part its
// movie begins, from which a shot's place follows where the shot itself does not carry it. The
// page's own guess (baseOf) only where the read gives none of these.
export function inMovie(s, { read, made, at = 0 }) {
  const list = read?.list ?? [];
  const [a, b] = [num(s?.movie_in_s), num(s?.movie_out_s)];
  // A movie cut0 made of a version from a folder (it has a request) is its shots end to end, those cut0 has
  // no clip of left out: the file's movie times are of another movie, the one saved beside it.
  if (made && (a != null || read?.start != null)) {
    const held = (x) => timedShot(x) && !x.missing && !x.unusable;
    if (!held(s)) return null;
    const from = list.slice(0, list.indexOf(s)).filter(held).reduce((n, x) => n + x.film_out_s - x.film_in_s, 0);
    return [from, from + s.film_out_s - s.film_in_s];
  }
  if (a != null && b != null && b >= a) return [a, b];
  if (!timedShot(s)) return null;
  const by = read?.start != null ? read.start - read.from : -baseOf(list, at);
  return [s.film_in_s + by, s.film_out_s + by];
}
// The shot on screen at a time in the movie; -1 where no shot is listed (before the first, after
// the last, between two). A shot with no time is never the one on screen: where it is in the
// movie is not known.
export function shotAt(t, of) {
  return (of.read?.list ?? []).findIndex((s) => { const m = inMovie(s, of); return !!m && t >= m[0] - 1e-6 && t < m[1] - 1e-6; });
}

// The techniques of a shot, as rows: those cut0 found first, the most telling before the others, two at
// most, each by its name and then what it does there in one line, with how the version before had it where
// that differs; one the version before had and this one has not says so. Then the one its agent names, as
// the agent's word, unless cut0 found that very one.
export const TECHNIQUES = 2;
export function techniquesOf(read, s) {
  const { changes = [] } = read.techniques ?? {};
  const words = (label, line) => [{ text: label, name: true }, ` ${plain(line)}`];
  const here = changes.filter((x) => x.shot === s.index);
  const found = Array.isArray(s.techniques) ? s.techniques : [];
  const rows = [
    ...found.map((t) => words(t.label, here.find((x) => x.concept === t.concept)?.line ?? t.line)),
    ...here.filter((x) => !x.now).map((x) => words(`No ${x.label} now`, x.line)),
  ].slice(0, TECHNIQUES).map((t, i) => [i ? 'Also' : 'Technique', t, i ? 'also' : 'technique']);
  const word = said(s.method)?.replace(/\.$/, '');
  if (word && !found.some((t) => t.label.toLowerCase() === word.toLowerCase())) rows.push([rows.length ? 'Also' : 'Technique', `${word}, its agent says`, 'agent-technique']);
  return rows;
}
