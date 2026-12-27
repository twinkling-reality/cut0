// The form that is filled in by whoever looks at the footage: a line for each happening, a line for each row of its sheet,
// and the people by how they look. In lines and not as JSON, since it is written four hundred times for a film.
export const HOW = `A | title | what happens, one or two sentences with the turn in it | how it feels | what it could do in a story | things in it that may come back, by commas | the place
A1 | what happens in this clip, one sentence | second it happens at | size; how the camera moves | other things to be seen, by commas | what is wrong with the picture
A2-4 | one line for several rows that show the same
N1 = somebody who is on no list yet, in words you would know them by again: the bald bearded one in orange. Then write N1 in the lines, P1 for those on the list.
All after the sentence may be left out. Write what is to be seen, no guess: "seems to" where you are not sure. No names, no words that are said.`;
// What somebody can say besides, about what is written and which clips belong together.
export const ALSO = `P7 = P2 (one person) | P2 is Teo: "that's Teo" (only with what the person said) | P2 = better words for how they look
join A B | part A5 (from A5 on it is another happening) | part A5-7 | move A3 to B | take back A (its words) | take back A3 (its line)`;

const HEAD = /^([A-Z]{1,2})\s+(hp[0-9a-f]{10})(?:\.([0-9a-f]{4}))?\s*(?:\([^)|]*\)\s*)?(?:\|(.*))?$/;
const PLAIN_HEAD = /^([A-Z]{1,2})\s*\|(.*)$/;
const ROW = /^([A-Z]{1,2})(\d{1,3})(?:\s*[-\u2013]\s*(?:[A-Z]{1,2})?(\d{1,3}))?\s*\|(.*)$/;
const ONE = '([A-Z]{1,2})(\\d{1,3})(?:\\s*[-\\u2013]\\s*(?:[A-Z]{1,2})?(\\d{1,3}))?'; const GROUP = '([A-Z]{1,2}|hp[0-9a-f]{10})';
const SAYS = [
  ['same', /^(P\d{1,3})\s*=\s*(P\d{1,3})$/, (m) => ({ key: m[1], as: m[2] })],
  ['new', /^(N\d{1,3})\s*[=:]\s*(.+)$/, (m) => ({ key: m[1], looks: m[2].trim() })],
  ['looks', /^(P\d{1,3})\s*=\s*(.+)$/, (m) => ({ key: m[1], looks: m[2].trim() })],
  ['name', /^([PN]\d{1,3})\s+is\s+([^:|"]+?)\s*(?:[:|]\s*(.+))?$/i, (m) => ({ key: m[1].toUpperCase(), name: m[2].trim(), said: m[3]?.trim().replace(/^["\u201c]|["\u201d]$/g, '') ?? null })],
  ['join', new RegExp(`^join\\s+${GROUP}((?:[\\s,]+(?:and\\s+)?${GROUP})+)$`, 'i'), (m) => ({ of: [m[1], ...m[2].split(/[\s,]+|and\s/).filter((x) => x && x !== 'and')] })],
  ['part', new RegExp(`^part\\s+${ONE}(?:\\s+from\\s+.*)?$`, 'i'), (m) => ({ of: m[1], from: Number(m[2]), to: m[3] ? Number(m[3]) : null })],
  ['move', new RegExp(`^move\\s+${ONE}\\s+to\\s+${GROUP}$`, 'i'), (m) => ({ of: m[1], from: Number(m[2]), to: Number(m[3] ?? m[2]), into: m[4] })],
  ['back_line', new RegExp(`^take\\s+back\\s+${ONE}$`, 'i'), (m) => ({ of: m[1], from: Number(m[2]), to: Number(m[3] ?? m[2]) })],
  ['back', new RegExp(`^take\\s+back\\s+${GROUP}$`, 'i'), (m) => ({ of: m[1] })],
];
const cells = (t) => t.split('|').map((x) => x.trim()); const list = (t) => (t ?? '').split(/[,;]/).map((x) => x.trim()).filter(Boolean); const none = (t) => !t || /^[-\u2013.]+$|^(none|no|ok|fine|nothing|usable|good)$/i.test(t);

// -> { groups: [{ letter, id, code, line, said: null | { title, ... } }], rows: [{ of, from, to, line, ... }], says: [{ act, line, ... }], faults: [{ line, what }] }.
export function readForm(text) {
  const groups = new Map(); const rows = []; const says = []; const faults = [];
  String(text ?? '').split(/\r?\n/).forEach((raw, i) => {
    const line = i + 1; const t = raw.replace(/^\s*[-*]\s+/, '').replace(/^\s*\|/, '').replace(/^`+|`+$/g, '').trim(); if (!t || t.startsWith('#') || /^(people|happenings|clips)\s*:?$/i.test(t)) return;
    let m = HEAD.exec(t);
    const words = (c) => { const [title, what, feels, good_for, comes_back, place, ...more] = cells(c); if (more.some(Boolean)) faults.push({ line, what: `has ${6 + more.length} fields after the letter, and there are 6: title | what | feels | good for | comes back | place. A line that stands inside a field needs another sign than |.` }); return { title: none(title) ? null : title, what: none(what) ? null : what, feels: none(feels) ? null : feels, good_for: none(good_for) ? null : good_for, comes_back: none(comes_back) ? [] : list(comes_back), place: none(place) ? null : place }; };
    if (m) { if (groups.has(m[1]) && groups.get(m[1]).id !== m[2]) { faults.push({ line, what: `${m[1]} is ${groups.get(m[1]).id} already: give another letter.` }); return; } const g = groups.get(m[1]) ?? { letter: m[1], id: m[2], code: m[3] ?? null, line, said: null }; g.code ??= m[3] ?? null; if (m[4]?.trim()) { g.said = words(m[4]); g.at = line; } groups.set(m[1], g); return; }
    m = PLAIN_HEAD.exec(t);
    if (m) { const g = groups.get(m[1]); if (!g) faults.push({ line, what: `no line says which happening ${m[1]} is: "${m[1]} hp0123456789.ab12", as it was given to you.` }); else if (g.said) faults.push({ line, what: `${m[1]} was said already in line ${g.at}.` }); else { g.said = words(m[2]); g.at = line; } return; }
    m = ROW.exec(t);
    if (m) {
      const [what, at, how, seen, wrong, ...more] = cells(m[4]); if (more.some(Boolean)) faults.push({ line, what: `has ${5 + more.length} fields after the row, and there are 5: what | second | how | words | wrong.` });
      const s = none(at) ? null : Number(/^(?:\d+:)?\d+(?:[.,]\d+)?/.exec(at)?.[0].replace(',', '.').split(':').reduce((a, b) => a * 60 + Number(b), 0) ?? NaN);
      if (s !== null && !Number.isFinite(s)) faults.push({ line, what: `the second is ${JSON.stringify(at.slice(0, 20))}, and has to be a number as it stands on a still, or nothing.` });
      const unseen = what === '?'; if (none(what)) faults.push({ line, what: 'says nothing of what happens in it. ? says that it could not be seen.' });
      rows.push({ of: m[1], from: Number(m[2]), to: Number(m[3] ?? m[2]), line, ...(unseen ? { unseen } : {}), what, at_s: Number.isFinite(s) ? s : null, how: none(how) ? null : how, words: none(seen) ? [] : list(seen), wrong: none(wrong) ? null : wrong }); return;
    }
    for (const [act, r, of] of SAYS) { const x = r.exec(t); if (x) { says.push({ act, line, ...of(x) }); return; } }
    faults.push({ line, what: `is not read: ${JSON.stringify(t.slice(0, 60))}. It begins with a letter and |, a row such as A3 |, or somebody such as N1 =.` });
  });
  return { groups: [...groups.values()], rows, says, faults };
}
