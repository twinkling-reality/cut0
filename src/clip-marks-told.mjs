// What was put on a clip before it came here (clip-marks.mjs), as it is told: with the clip, to a person and to an agent,
// and to the agent that uses the clip in a cut. It is said and never judged: subtitles may be what somebody wants.
//
//   marksTold(record, { words, within })    [{ what, where, box, picture, in_s, out_s, words }], or null while it was not looked at
//   markWords(entry)                        "subtitles at the bottom from 0.3 to 9 s"
import { WHAT, whereOf } from './board/on-clip.js';
import { readable } from './clip-cuts.mjs';
import { round6 } from './records.mjs';

export const MARKS = 'clip.marks'; // what, where and when
export const MARK_WORDS = 'clip.words'; // what the words say: a private measurement, shared with share.private
const MOST_LINES = 12;

export function clipMarks(db, project, asset) {
  if (!asset) return null;
  const row = db.prepare('SELECT value FROM observations WHERE project = ? AND asset = ? AND name = ? ORDER BY event DESC LIMIT 1').get(project, asset, MARKS);
  const value = row ? readable(row.value) : null;
  return Array.isArray(value?.text) ? value : null;
}

// put: only what was put on it; words in the scene, and those of which it cannot be told, are left out.
export function marksTold(record, { words = null, within: [from, to] = [-Infinity, Infinity], put = false } = {}) {
  if (!record) return null;
  // A thing is seen from one look to another: it may have been there for half the time to the next.
  const slack = (record.every_s ?? 0) / 2; const there = (x) => x.in_s - slack < to && x.out_s + slack > from; const [first, last] = record.looked ?? []; const span = (x) => ({ in_s: round6(x.in_s), out_s: round6(x.out_s), ...(x.in_s <= first && x.out_s >= last ? { all_along: true } : {}) });
  const lines = (n) => { const said = (words?.lines ?? []).filter((l) => l.text === n && there(l)); return said.length ? { words: said.slice(0, MOST_LINES).map((l) => l.words), ...(said.length > MOST_LINES ? { more_words: said.length - MOST_LINES } : {}) } : {}; };
  return [
    ...record.pictures.filter(there).map((x) => ({ what: x.kind, put_on: true, picture: { x: x.px[0], y: x.px[1], w: x.px[2], h: x.px[3] }, ...span(x) })),
    ...record.text.filter((x) => there(x) && (!put || x.kind === 'put on')).map((x) => ({ what: x.kind === 'put on' ? WHAT[x.what] : x.kind === 'in the scene' ? 'words in the scene' : 'words', put_on: x.kind === 'put on' ? true : x.kind === 'in the scene' ? false : 'not told', where: whereOf(x.box), box: x.box, ...span(x), ...lines(x.n) })),
    ...(record.logos ?? []).filter(there).map((x) => ({ what: 'a logo', put_on: true, where: whereOf(x.box), box: x.box, ...span(x) })),
  ];
}
const s1 = (x) => String(Math.round(x * 10) / 10);
export function markWords(x) {
  const when = x.all_along ? '' : x.out_s - x.in_s < 0.05 ? ` at ${s1(x.in_s)} s` : ` from ${s1(x.in_s)} to ${s1(x.out_s)} s`;
  if (x.picture) return `${x.what} (its picture is ${x.picture.w} by ${x.picture.h} at ${x.picture.x}, ${x.picture.y})${when}`;
  return `${x.what} ${x.where}${when}`;
}
