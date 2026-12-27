// The other guesses of the recogniser. For each few words it writes one thing down and has up to four others beside it: "fill me", and
// "film me" as the second. For what is said they are no help, and nobody is shown them. Where a sentence that is missed does harm
// (somebody asks to stay out of the video, asks-out.mjs), each sentence is read with them as well.
//
//   readings(list) -> { lines: [[in_s, out_s, text]], perhaps: [[in_s, out_s, text]] }
//
// list: [[in_s, out_s, text, [others]]] of one piece of sound, as cut0-voice guesses has them. lines: its sentences as it wrote them
// down. perhaps: those that ask to stay out where one or two of the parts are read by another guess, with that reading.
import { asksToStayOut } from './asks-out-words.mjs';

const PAUSE_S = 0.8; const MOST_TRIED = 2000;
const plain = (text) => text.trim().toLowerCase();
const joined = (texts) => texts.join('').replace(/\s+/g, ' ').trim();

function sentencesOf(list) {
  const out = [];
  for (const x of list) { const was = out.at(-1)?.at(-1); if (was && !/[.!?\u3002\uff01\uff1f]\s*$/.test(was[2]) && x[0] - was[1] < PAUSE_S) out.at(-1).push(x); else out.push([x]); }
  return out;
}
// The first reading that asks for it: as it is written down, then with one part read otherwise, then with two.
function asking(sentence) {
  const as = sentence.map((x) => x[2]); const first = joined(as); if (asksToStayOut(first)) return first;
  const others = sentence.flatMap(([, , text, more], i) => (more ?? []).filter((o) => o.trim() && plain(o) !== plain(text)).map((o) => [i, o]));
  let tried = 0;
  const read = (with_) => { if (++tried > MOST_TRIED) return null; const texts = [...as]; for (const [i, o] of with_) texts[i] = o; const text = joined(texts); return asksToStayOut(text) ? text : null; };
  for (const a of others) { const text = read([a]); if (text) return text; }
  for (const [n, a] of others.entries()) for (const b of others.slice(n + 1)) if (a[0] !== b[0]) { const text = read([a, b]); if (text) return text; }
  return null;
}

export function readings(list) {
  const sentences = sentencesOf(list ?? []); const span = (s, text) => [s[0][0], s.at(-1)[1], text];
  const perhaps = []; const told = sentences.map(asking);
  sentences.forEach((s, i) => {
    if (told[i]) return perhaps.push(span(s, told[i]));
    // One sentence may be written as two, where a pause is in the middle of it.
    const next = sentences[i + 1]; if (!next || told[i + 1] || told[i - 1] || /[.!?\u3002\uff01\uff1f]\s*$/.test(s.at(-1)[2]) || next[0][0] - s.at(-1)[1] >= 1.2) return;
    const both = [...s, ...next]; const text = asking(both); if (text) perhaps.push(span(both, text));
  });
  return { lines: sentences.map((s) => span(s, joined(s.map((x) => x[2])))).filter((l) => l[2] && l[1] > l[0]), perhaps };
}
