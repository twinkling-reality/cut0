// A version in words, the same wherever the board names one: its own name without its part's, and what
// it does differently from the version in the film. Its maker's words come first; where it has none, what
// cut0 measures of it against the version in the film (src/against.mjs), never both.

// What the engine writes in place of words it keeps back until the owner picks (src/reasons.mjs HIDDEN).
export const HIDDEN = 'hidden until you pick';

// A length as the Breakdown says it: seconds, minutes and seconds, hours and minutes.
export const lengthWords = (t) => { const x = Math.max(0, Number(t) || 0); if (x > 0 && x < 0.5) return 'under 1 s'; const s = Math.round(x); if (s < 60) return `${s} s`; if (s < 3600) return `${Math.floor(s / 60)} min${s % 60 ? ` ${s % 60} s` : ''}`; const m = Math.round(s / 60); return `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ''}`; };
// A length of time that lies ahead, which nobody knows to the minute: "25 min", "2 h 30 min".
export const roughly = (s) => (s < 60 ? 'a minute' : lengthWords(s < 600 ? Math.ceil(s / 60) * 60 : s < 5400 ? Math.round(s / 300) * 300 : Math.round(s / 1800) * 1800));
// A length on a clock: "2:14".
export const clockWords = (t) => { const s = Math.round(t); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
const shotsWords = (n) => `${n} ${n === 1 ? 'shot' : 'shots'}`;

// The engine's key for a name (work-folders/version-file.mjs nameKey): case, spaces and dashes aside.
const nameKey = (s) => String(s ?? '').toLowerCase().replace(/[\s\-\u2010-\u2015]+/g, '');
// A label with its part's name taken off the front: only where the front, up to a space, a dash or a
// comma, is the part's name by the engine's own key, and something stands after it. Else null.
export function offFront(label, part) {
  const k = nameKey(part);
  if (!k) return null;
  for (let i = 1; i < label.length; i++) {
    if (!/[\s,:\-\u2010-\u2015]/.test(label[i]) || nameKey(label.slice(0, i)) !== k) continue;
    return label.slice(i).replace(/^[\s,:\-\u2010-\u2015]+/, '') || null;
  }
  return null;
}
// What a version is called under its part: the name its file gives, else its label without the part's name
// ("Valley walk" under Valley is "Walk"; "Valley v2" is "v2").
export function shortName(v, part) {
  if (v.own) return v.own;
  const t = offFront(v.label ?? '', part);
  return t ? (/^v\d/.test(t) ? t : t[0].toUpperCase() + t.slice(1)) : v.label ?? '';
}

// What cut0 measures of a version, in words: against the version in the film ("4 shots fewer, 12 s
// shorter, music from the start"), or, for the one in the film itself, its shots and its length.
// `row`: the version's row of the read, or null; null when there is nothing to say.
export function measuredWords(row) {
  if (!row || !(row.shots > 0)) return null;
  const a = row.against;
  const said = [];
  if (!a) said.push(shotsWords(row.shots), ...(row.duration_s > 0 ? [lengthWords(row.duration_s)] : []));
  else {
    const by = Math.round(Math.abs(a.duration_s ?? 0));
    const length = by ? `${lengthWords(by)} ${a.duration_s < 0 ? 'shorter' : 'longer'}` : null;
    const music = !a.music ? null : a.music.none ? 'no music' : a.music.other ? 'another song' : a.music.at_s > 0.25 ? `music from ${clockWords(a.music.at_s)}` : 'music from the start';
    if (a.same_pictures) said.push(music || a.sound ? 'same shots' : 'same shots as in the film');
    else if (a.new === row.shots) said.push('all shots differ');
    else if (a.shots) said.push(`${shotsWords(Math.abs(a.shots))} ${a.shots < 0 ? 'fewer' : 'more'}`);
    else if (a.new) said.push(`${shotsWords(a.new)} replaced`);
    else if (a.moved) said.push(`${shotsWords(a.moved)} moved`);
    else if (!length) said.push(`${shotsWords(a.trimmed)} cut differently`);
    if (length) said.push(length);
    said.push(music ?? (a.same_pictures && a.sound ? 'other sound' : null));
  }
  const t = said.filter(Boolean).join(', ');
  return t ? t[0].toUpperCase() + t.slice(1) : null;
}

// What a version does differently: its file's own line, else the way its maker says it takes the part,
// else what cut0 measures, else why it was made.
export const doesWords = (v, row) => v.line ?? v.direction ?? measuredWords(row) ?? v.reason ?? null;

// What a version is called on its card: `does`, its maker's words for it, else the words of its own name ("v2 slower"
// is "Slower"), else what cut0 measures of it; and `number`, small at the end, the rest of its name. With none of
// these its name alone.
const NUMBER = /^(?:(?:v|version|cut|take|draft)\s?\d+(?:\.\d+)*[a-z]{0,2}(?![a-z])|\d+$)/i;
export function calledOf(v, part, row = null) {
  const own = shortName(v, part);
  const number = NUMBER.exec(own)?.[0] ?? null;
  const rest = own.slice(number?.length ?? 0).replace(/^[\s,:\-\u2010-\u2015]+/, '');
  const named = /\p{L}{2}/u.test(rest) ? rest[0].toUpperCase() + rest.slice(1) : null;
  const said = v.line ?? v.direction ?? (named ? null : doesWords(v, row));
  return said ? { does: said, number: number ?? own } : named ? { does: named, number } : { does: own, number: null };
}
// Its name at its shortest: its number where it has one.
export const numberOf = (v, part) => NUMBER.exec(shortName(v, part))?.[0] ?? shortName(v, part);
export const isNumber = (t) => NUMBER.exec(t)?.[0] === t;
