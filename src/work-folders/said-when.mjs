// A cell that says when something was said and not what: "19 Dec 23:41", "Dec 19, 2026 11:41 PM",
// "2026-12-19 23:41", "19.12. 23:41", "yesterday 14:05". A time without a zone is this Mac's own.
const NAMES = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
const MONTH = '(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\\.?';
const DAY = '(\\d{1,2})(?:st|nd|rd|th|\\.)?';
const YEAR = "(?:,?[\\s/-]*(?:(\\d{4})|'(\\d\\d)))?";
const CLOCK = /(?<![\d:.])(\d{1,2})(?:[:h](\d\d)(?::(\d\d)(?:[.,]\d+)?)?)?\s*([ap])\.?m\b\.?|(?<![\d:.])(\d{1,2})[:h](\d\d)(?::(\d\d)(?:[.,]\d+)?)?(?![\d:])/;
const ZONED = /^(\d{4}-\d\d-\d\d)[t ](\d\d:\d\d(?::\d\d(?:\.\d+)?)?)\s*(z|utc|gmt|[+-]\d\d:?\d\d)$/;
const FORMS = [
  [/(?<!\d)(\d{4})([-/.])(\d\d?)\2(\d\d?)(?!\d)/, (m) => [m[1], m[3], m[4]]],
  [new RegExp(`(?<!\\d)${DAY}[\\s-]*${MONTH}${YEAR}(?![\\w])`), (m) => [yearOf(m[3], m[4]), monthOf(m[2]), m[1]]],
  [new RegExp(`\\b${MONTH}[\\s-]*${DAY}${YEAR}(?![\\w])`), (m) => [yearOf(m[3], m[4]), monthOf(m[1]), m[2]]],
  // Which of two numbers is the day: the first with dots between them, else the one a month cannot be.
  [/(?<!\d)(\d\d?)([./-])(\d\d?)(?:\2(\d{4}|\d\d)|\.)?(?!\d)/, (m, clock) => {
    if (!m[4] && !clock && !m[0].endsWith('.')) return null;
    const [a, b] = [Number(m[1]), Number(m[3])];
    const year = m[4]?.length === 2 ? `20${m[4]}` : m[4];
    return m[2] === '.' || a > 12 || a === b ? [year, b, a] : b > 12 ? [year, a, b] : [year, null, null];
  }],
];
const yearOf = (whole, short) => whole ?? (short ? `20${short}` : undefined);
const monthOf = (w) => NAMES.findIndex((n) => n.startsWith(w.slice(0, 3))) + 1;
// What may stand beside a day and a time without being anybody's words.
const BESIDE = new Set('mon tue tues wed thu thur thurs fri sat sun monday tuesday wednesday thursday friday saturday sunday at on the of about around ca said o clock uhr local time today yesterday tonight this morning evening afternoon night noon chat call message'.split(' '));
const RELATIVE = new Set(['today', 'yesterday', 'tonight']);

const dayOf = (y, m, d) => { const at = new Date(y, m - 1, d); return at.getFullYear() === y && at.getMonth() === m - 1 && at.getDate() === d ? at : null; };

// { at } when the cell is a time or a date: at in ms, never after `by`, the time the list held it; null in it
// when the cell does not say which day. A day without a year is the newest such day not after `by`; one
// without a time counts from its end, so that no film of that day is held against it. Null for anything else.
export function whenOf(cell, by = Date.now()) {
  const text = String(cell ?? '').normalize('NFKC').replace(/\s+/g, ' ').trim().toLowerCase();
  if (!text || text.length > 60) return null;
  const zoned = ZONED.exec(text);
  if (zoned) {
    const zone = /\d/.test(zoned[3]) ? zoned[3].replace(/^(...):?(..)$/, '$1:$2') : 'Z';
    const at = Date.parse(`${zoned[1]}T${zoned[2]}${zone}`);
    return { at: Number.isFinite(at) ? Math.min(at, by) : null };
  }
  let rest = text.replace(/(\d)t(?=\d\d:)/, '$1 ');
  const clock = CLOCK.exec(rest);
  if (clock) rest = rest.replace(clock[0], ' ');
  let date = null;
  for (const [form, read] of FORMS) {
    const m = form.exec(rest);
    date = m && read(m, clock);
    if (date) { rest = rest.replace(m[0], ' '); break; }
  }
  const beside = rest.split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  if (!beside.every((w) => BESIDE.has(w)) || !(clock || date || beside.some((w) => RELATIVE.has(w)))) return null;
  let h = Number(clock?.[1] ?? clock?.[5] ?? 0);
  if (clock?.[4]) h = (h % 12) + (clock[4] === 'p' ? 12 : 0);
  const [min, sec] = [Number(clock?.[2] ?? clock?.[6] ?? 0), Number(clock?.[3] ?? clock?.[7] ?? 0)];
  if (h > 23 || min > 59 || sec > 59) return null;
  if (!date) return { at: null };
  const [month, day] = [Number(date[1]), Number(date[2])];
  const own = date[0] ? Number(date[0]) : null;
  let at = null;
  if (own) at = dayOf(own, month, day);
  else for (let y = new Date(by).getFullYear(), n = 0; !at && n < 9; n++) { const x = dayOf(y - n, month, day); if (x && x.getTime() <= by) at = x; }
  if (!at) return { at: null };
  at.setHours(...(clock ? [h, min, sec, 0] : [23, 59, 59, 999]));
  return { at: Math.min(at.getTime(), by) };
}

// Whether a column says when: most of its cells that say anything do.
export function saysWhen(cells) {
  const full = cells.filter((x) => String(x ?? '').trim());
  return full.length > 0 && full.filter((x) => whenOf(x)).length * 2 > full.length;
}
