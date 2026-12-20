// What is read by address fits in one answer of a chat, whatever the size of the film, and the rest has an
// address of its own: beside a list that is cut stands <list>_left_out, { count, read }, and read is the
// same address with more=<list>:<how many were given>. It gives the entries after those, cut the same way,
// so an agent that goes on reading has every one of them once.
//
// Where the number comes from. The programs agents work in cut a longer answer off, or put it in a file
// the agent has to open: Claude Code gives a shell command's output up to 30,000 characters
// (BASH_MAX_OUTPUT_LENGTH, code.claude.com/docs/en/env-vars), warns of a tool's answer above 10,000 tokens,
// about as many characters of JSON, and puts one longer than 50,000 characters in a file
// (code.claude.com/docs/en/mcp); claude.ai and Claude Desktop take about 150,000
// (claude.com/docs/connectors/building). Read on 19 December 2026. The smallest of them holds everywhere.
import { Refusal } from './refusal.mjs';
import { asTyped } from './own-film.mjs';

export const CEILING = 30000;

// An answer as it goes out, for measuring it: an id of a film the reader does not hear of is another, longer
// one until then (own-film.mjs), and where the answer is cut would tell that there is such a film.
export const asItGoes = (x) => asTyped(JSON.stringify(x) ?? '');
const lengthOf = (x) => asItGoes(x).length;
// A key of a path as it stands in an address: the dot and the colon part a path, so none is in a key.
const written = (key) => encodeURIComponent(String(key)).replace(/\./g, '%2E').replace(/:/g, '%3A');
export const restAt = (uri, path, n) => `${uri}${uri.includes('?') ? '&' : '?'}more=${[].concat(path).map(written).join('.')}:${n}`;

// { uri, path, from, limit } of an address that asks for the rest of a list, or null: uri is the read it is
// the rest of.
export function splitMore(uri) {
  if (typeof uri !== 'string' || !/[?&]more=/.test(uri)) return null;
  const at = uri.indexOf('?');
  const given = uri.slice(at + 1).split('&');
  const m = /^more=(.+):(\d{1,7})$/.exec(decodeColon(given.find((x) => x.startsWith('more='))));
  let path = null;
  try { path = m && m[1].split('.').map(decodeURIComponent); } catch { /* refused below */ }
  if (!path) throw new Refusal({ field: 'more', fix: 'more is <list>:<how many you have>, as an answer that was cut gives it in <list>_left_out, e.g. more=matches:40.' });
  const limit = Number(given.find((x) => /^limit=[1-9]\d{0,6}$/.test(x))?.slice(6)) || null;
  const rest = given.filter((x) => x && !/^(?:more|limit)=/.test(x));
  return { uri: `${uri.slice(0, at)}${rest.length ? `?${rest.join('&')}` : ''}`, path, from: Number(m[2]), limit };
}
// The colon before the number may have been written as %3A by the program that sent the address.
const decodeColon = (x) => String(x).replace(/%3A(\d+)$/i, ':$1');

const isMap = (x) => !!x && typeof x === 'object' && !Array.isArray(x);
const held = (x, path) => path.reduce((v, k) => (v !== null && typeof v === 'object' && Object.hasOwn(v, k) ? v[k] : undefined), x);
// x with another value at a path: what is on the way is copied, so a read another agent shares stays whole.
function withAt(x, [key, ...rest], set) {
  const out = Array.isArray(x) ? [...x] : { ...x };
  if (rest.length) out[key] = withAt(x[key], rest, set);
  else set(out, key);
  return out;
}
// The longest list in an answer that has more than one entry, outside every other list; where all have
// one entry alone, the longest inside the longest of those.
function longest(x) {
  const lists = [];
  const walk = (v, path) => { for (const [k, w] of Object.entries(v)) { if (Array.isArray(w)) lists.push({ path: [...path, k], list: w, size: lengthOf(w) }); else if (isMap(w)) walk(w, [...path, k]); } };
  walk(x, []);
  lists.sort((a, b) => b.size - a.size);
  const many = lists.find((l) => l.list.length > 1);
  const one = lists.find((l) => l.list.length === 1 && isMap(l.list[0]));
  if (many && (!one || many.size * 2 > one.size)) return many;
  const inner = one && longest(one.list[0]);
  return inner ? { ...inner, path: [...one.path, '0', ...inner.path] } : many ?? null;
}

// An answer within the room: its longest lists give way first, from their end, each at least one entry
// long. where(path, n) is the address of what comes after the first n of the list at path.
function fitTo(answer, where, room) {
  let out = answer;
  for (let over; (over = lengthOf(out) - room) > 0;) {
    const at = longest(out);
    if (!at) break;
    let left = at.size - Math.min(over, at.size / 2);
    let n = 0;
    while (n < at.list.length && (left -= lengthOf(at.list[n]) + 1) >= 0) n++;
    n = Math.min(Math.max(1, n), at.list.length - 1);
    out = cutTo(out, at.path, n, where);
  }
  return out;
}
export function cutTo(out, path, n, where) {
  return withAt(out, path, (parent, key) => {
    const was = parent[key].length;
    const count = was - n + (parent[`${key}_left_out`]?.count ?? 0);
    parent[key] = parent[key].slice(0, n);
    parent[`${key}_left_out`] = { ...parent[`${key}_left_out`], count, read: where(path, n) };
    // A count and a line that say how many of all are here say it of what is here.
    if (parent.count === was) parent.count = n;
    if (typeof parent.line === 'string') parent.line = parent.line.replace(new RegExp(`^${was} (?=of \\d)`), `${n} `);
  });
}
// The first n entries of one list of an answer, with the count and the address of the rest.
export const firstOf = (out, key, n) => (Array.isArray(out[key]) && out[key].length > n ? cutTo(out, [key], n, (path, k) => restAt(out.uri, path, k)) : out);

// Lines of a Markdown view, as many as fit.
function fitLines(out, uri, from, room) {
  const lines = out.markdown.split('\n');
  const read = (n) => restAt(uri, 'markdown', from + n);
  const saying = (n) => ({ ...out, markdown: `${lines.slice(0, n).join('\n')}\n\n${lines.length - n} more lines: read ${read(n)}`, markdown_left_out: { count: lines.length - n, read: read(n) } });
  let n = lines.length;
  let now = out;
  while (n > 1 && lengthOf(now) > room) { n = Math.max(1, Math.min(n - 1, Math.floor(n * (room / lengthOf(now))))); now = saying(n); }
  return now;
}

// A read as a chat can take it.
export function fitAnswer(res, uri, room = CEILING) {
  if (!isMap(res) || lengthOf(res) <= room) return res;
  if (typeof res.markdown === 'string') return fitLines(res, uri, 0, room);
  return fitTo(res, (path, n) => restAt(uri, path, n), room);
}

// The rest of one list of a read, from the read with nothing left out.
export function restOf(whole, { uri, path, from, limit }, room = CEILING) {
  const here = restAt(uri, path, from);
  const list = held(whole, path);
  const said = whole?.not_shared ? { not_shared: whole.not_shared } : {};
  if (path.length === 1 && typeof list === 'string' && whole.mimeType === 'text/markdown') {
    return fitLines({ uri: here, ...said, mimeType: whole.mimeType, markdown: list.split('\n').slice(from, limit ? from + limit : undefined).join('\n') }, uri, from, room);
  }
  if (!Array.isArray(list)) throw new Refusal({ field: 'more', fix: `${uri} has no list ${path.join('.')}: read it, and take more= from <list>_left_out.` }, 404);
  const key = path.at(-1);
  const part = list.slice(from, limit ? from + limit : undefined);
  const out = { uri: here, ...(whole.project ? { project: whole.project } : {}), ...said, of: list.length, [key]: part, ...(limit && from + limit < list.length ? { [`${key}_left_out`]: { count: list.length - from - limit, read: restAt(uri, path, from + limit) } } : {}) };
  // Inside the answer the list stands under its own name: an address still names it from the read it is of.
  const named = ([, ...inner], n) => (inner.length ? restAt(uri, [...path, from + Number(inner[0]), ...inner.slice(1)], n) : restAt(uri, path, from + n));
  return fitTo(out, named, room);
}
