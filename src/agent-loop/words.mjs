// The words an agent hears by itself (news.mjs, faults.mjs, brief.mjs), and how text someone else wrote
// is put into them.
//
// An agent reads these lines in front of its turn and takes them as cut0's. So nothing that came out of
// a record may look like a line of cut0's own, or like the owner's words when the owner did not say
// them: a title an agent gave, a name from a file and a note are always inside double quotes, on one
// line, with who wrote them said before the quote, and no quote of any kind is left inside to end it
// early. Marks that cannot be seen, and those that turn text around, are taken out; angle brackets are
// turned into other marks, so no text can open or close a tag of the program the agent runs in.
import os from 'node:os';

// What an agent is told of one record of the owner's, and of a title, at the most.
export const MOST_WORDS = 280;
export const MOST_TITLE = 60;

// Line ends and everything else that moves the pen become a space.
const BREAKS = /[\u0000-\u001f\u007f-\u009f\u2028\u2029\u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]+/g;
// Characters nobody sees, and those that change the direction of what is around them.
const UNSEEN = /[\u00ad\u034f\u061c\u115f\u1160\u17b4\u17b5\u180b-\u180f\u200b-\u200f\u202a-\u202e\u2060-\u206f\u3164\ufe00-\ufe0f\ufeff\uffa0\ufff0-\uffff]|[\u{e0000}-\u{e0fff}]/gu;
const DOUBLE = /["\u201c-\u201f\u2033\u2036\u275d\u275e\u301d-\u301f\uff02\u02ba\u02dd\u00ab\u00bb]/g;

export function plain(text) {
  return String(text ?? '').toWellFormed().replace(UNSEEN, '').replace(BREAKS, ' ').replace(DOUBLE, "'").replace(/[<\uff1c]/g, '\u2039').replace(/[>\uff1e]/g, '\u203a').replace(/ {2,}/g, ' ').trim();
}

// Text in double quotes, cut at `most` characters on a word where there is one; '' for no text.
export function quoted(text, most = MOST_WORDS) {
  const t = plain(text);
  if (!t) return '';
  if ([...t].length <= most) return `"${t}"`;
  const cut = [...t].slice(0, most - 3).join('');
  const word = cut.lastIndexOf(' ');
  return `"${(word > most / 2 ? cut.slice(0, word) : cut).trimEnd()}..."`;
}

const two = (n) => String(n).padStart(2, '0');
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
// When something was said, by this Mac's clock: "14:02", with the day when it was another one.
export function clock(time, now = Date.now()) {
  const d = new Date(time);
  if (Number.isNaN(d.getTime())) return 'a time not known';
  const n = new Date(now);
  const day = d.getFullYear() === n.getFullYear() && d.getMonth() === n.getMonth() && d.getDate() === n.getDate();
  return `${day ? '' : `${d.getDate()} ${MONTHS[d.getMonth()]}${d.getFullYear() === n.getFullYear() ? '' : ` ${d.getFullYear()}`}, `}${two(d.getHours())}:${two(d.getMinutes())}`;
}

// A place in a version, to a tenth of a second: 0:04.2
export function place(s) {
  const tenths = Math.max(0, Math.round((Number(s) || 0) * 10));
  return `${Math.floor(tenths / 600)}:${two(Math.floor((tenths % 600) / 10))}.${tenths % 10}`;
}

// 1, 2, 3 and 7 as "1 to 3 and 7", the first `most` runs of them and how many numbers are left.
export function numbers(list, most = 6) {
  const runs = [];
  for (const n of [...new Set(list)].sort((a, b) => a - b)) {
    const last = runs.at(-1);
    if (last && n === last[1] + 1) last[1] = n; else runs.push([n, n]);
  }
  const shown = runs.slice(0, most).flatMap(([a, b]) => (a === b ? [String(a)] : b === a + 1 ? [String(a), String(b)] : [`${a} to ${b}`]));
  const left = runs.slice(most).reduce((n, [a, b]) => n + b - a + 1, 0);
  return listed(left ? [...shown, `${left} more`] : shown);
}
export const listed = (words) => (words.length > 1 ? `${words.slice(0, -1).join(', ')} and ${words.at(-1)}` : words[0] ?? '');
export const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
export const round2 = (x) => Math.round(Number(x) * 100) / 100;

// The lines that fit in `most` characters, in the order given, and how many did not. The first always
// goes, whatever its length.
export function fitting(lines, most) {
  let size = 0;
  let n = 0;
  for (const l of lines) {
    size += l.length + os.EOL.length;
    if (n && size > most) break;
    n++;
  }
  return { lines: lines.slice(0, n), left: lines.length - n };
}

// The same two for the words of a person, an agent or a file, under the door's own rule that no path and
// no name of a file leaves it: one that holds such a thing is held back whole, as in every other answer,
// and looked at before it is cut. So one note with a path in it never blanks what stands beside it.
export const WITHHELD = '[withheld: path]';
export const safeWords = (carries) => {
  // As it was written, and as it reads once the marks nobody sees are gone.
  const held = (s) => carries(String(s ?? '')) || carries(plain(s));
  return {
    plain: (s) => (held(s) ? WITHHELD : plain(s)),
    quoted: (s, most) => (held(s) ? WITHHELD : quoted(s, most)),
    // A line that holds one all the same, put together from its parts.
    clean: (text) => text.split('\n').map((l) => (carries(l) ? `- ${WITHHELD}` : l)).join('\n'),
  };
};
