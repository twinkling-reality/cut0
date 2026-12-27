// What a person asked for of a film, as they wrote it, kept wish by wish: `cut0 kit begin --asked <file>` takes the whole
// message, so that nobody writes each wish down again. The words stay theirs, letter for letter; only where one wish ends and
// the next begins is read here: a point of a list is one, with the line that stands over the list, and so is a paragraph, or
// a sentence or two of one that is long.
export const MOST_WISH = 150; // letters, as many as every chat is told of one (agent-loop/stands.mjs): what is longer is told by its sentences, so that no end of it is lost
export const MOST_WISHES = 50; // as many as relay takes at once
const POINT = /^\s*(?:[-*\u2022\u2013\u2014\u00b7]|\d{1,2}[.)])\s+(.*)$/s; const NUMBER = /^\s*(\d{1,2})\.\s/;
// A line that says itself that it holds in every cut.
const RULE = /^\s*rule:\s*/i;

function sentencesOf(text) {
  // Only where a space follows: the dot of 3.5 seconds or of a file's name ends nothing.
  const all = text.split(/(?<=[.!?\u2026]["'\u201d\u2019)]*)\s+/u).filter(Boolean); const out = [];
  for (const s of all) { if (out.length && out.at(-1).length + s.length < MOST_WISH) out[out.length - 1] += ` ${s}`; else out.push(s); }
  return out;
}

// [{ text, verdict: 'note' | 'rule' }], in the order they were said.
export function wishesIn(message) {
  const out = []; let head = null; let open = null; // head: the line over the list that is being read; open: { point, text }
  const put = (text) => { const t = text.replace(RULE, '').replace(/\s+/g, ' ').trim(); if (t) out.push({ text: t, verdict: RULE.test(text) ? 'rule' : 'note' }); };
  const isHead = (x) => x && !x.point && /:\s*$/.test(x.text);
  const close = () => {
    if (open) { const all = open.point && head && !RULE.test(open.text) ? `${head} ${open.text}` : open.text; (all.length > MOST_WISH && !RULE.test(all) ? sentencesOf(all) : [all]).forEach(put); }
    open = null;
  };
  const lines = String(message).replace(/\r\n?/g, '\n').split('\n'); const numbers = new Set(lines.map((l) => Number(NUMBER.exec(l)?.[1])).filter(Boolean));
  // A number with a dot counts a list that begins at 1; else it is a day, as in "12. June", and stays.
  const isDay = (l) => { const n = Number(NUMBER.exec(l)?.[1] ?? 0); return n > 0 && (n === 1 ? !numbers.has(2) : Array.from({ length: n - 1 }, (_, i) => i + 1).some((k) => !numbers.has(k))); };
  for (const line of lines) {
    // A line that ends with a colon may stand over a list, also with an empty line under it: it waits for what comes.
    if (!line.trim()) { if (!isHead(open)) close(); continue; }
    if (RULE.test(line)) { close(); head = null; put(line); continue; }
    const point = isDay(line) ? null : POINT.exec(line);
    if (point) { if (isHead(open)) { head = open.text.trim(); open = null; } else { if (open && !open.point) head = null; close(); } open = { point: true, text: point[1] }; continue; }
    if (open && !isHead(open)) open.text += ` ${line.trim()}`; else { close(); head = null; open = { point: false, text: line.trim() }; }
  }
  close();
  return joined(out);
}
// More than are taken at once: the shortest neighbours go together until they are few enough.
function joined(list) {
  const out = [...list];
  while (out.length > MOST_WISHES) { let at = 1; for (let i = 1; i < out.length; i++) if (out[i].verdict === out[i - 1].verdict && out[i].text.length + out[i - 1].text.length < out[at].text.length + out[at - 1].text.length) at = i; out.splice(at - 1, 2, { ...out[at - 1], text: `${out[at - 1].text} ${out[at].text}` }); }
  return out;
}
