// A few lines put into another program's settings file and taken out again, with every other character of the
// file left where it is. Two kinds of file: JSON, also with comments and a comma after the last thing in it
// (what Zed, Cursor and others read), and text a marked block is added to at its end (TOML, Markdown).
//
// Nothing is parsed and written back: a file is only read to find the place, and one that cannot be read to
// its end is refused, so that cut0 never makes a person's settings worse than they were.
import { Said } from '../cli-said.mjs';

const isObject = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const wrong = (why) => Object.assign(new Error(why), { settings: true });

// ---------- JSON, with where each thing in it stands ----------

// { kind: 'object'|'array'|'plain', start, end, value, members: [{ key, start, end, node }] | items: [node] }.
// after: where the comma behind a member or an item ends, or null.
export function readJson(text) {
  let i = 0;
  const skip = () => {
    for (;;) {
      if (/[\s\uFEFF]/.test(text[i] ?? '')) i++;
      else if (text.startsWith('//', i)) { while (i < text.length && text[i] !== '\n') i++; }
      else if (text.startsWith('/*', i)) { const e = text.indexOf('*/', i + 2); if (e < 0) throw wrong('a comment has no end'); i = e + 2; }
      else return;
    }
  };
  const string = () => {
    const m = /"(?:[^"\\\u0000-\u001f]|\\.)*"/y;
    m.lastIndex = i;
    const s = m.exec(text)?.[0];
    if (!s) throw wrong(`a name or a text is not closed at character ${i + 1}`);
    i += s.length;
    try { return JSON.parse(s); } catch { throw wrong(`a text is not written as JSON at character ${i + 1}`); }
  };
  const node = (deep) => {
    if (deep > 60) throw wrong('it is nested too deep');
    skip();
    const start = i;
    const open = text[i];
    if (open === '"') { const value = string(); return { kind: 'plain', start, end: i, value }; }
    if (open === '{' || open === '[') {
      const list = open === '{';
      const close = list ? '}' : ']';
      const parts = [];
      const value = list ? {} : [];
      i++;
      for (;;) {
        skip();
        if (text[i] === close) { i++; return { kind: list ? 'object' : 'array', start, end: i, value, ...(list ? { members: parts } : { items: parts }) }; }
        const at = i;
        let key = null;
        if (list) {
          if (text[i] !== '"') throw wrong(`a name is missing at character ${i + 1}`);
          key = string();
          if (Object.hasOwn(value, key)) throw wrong(`it says ${JSON.stringify(key).slice(0, 80)} twice`);
          skip();
          if (text[i] !== ':') throw wrong(`a colon is missing at character ${i + 1}`);
          i++;
        }
        const n = node(deep + 1);
        if (list) Object.defineProperty(value, key, { value: n.value, enumerable: true, writable: true, configurable: true }); else value.push(n.value);
        const part = { key, start: at, end: i, node: n, after: null };
        parts.push(part);
        skip();
        if (text[i] === ',') { i++; part.after = i; } else if (text[i] !== close) throw wrong(`a comma is missing at character ${i + 1}`);
      }
    }
    const m = /true|false|null|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/y;
    m.lastIndex = i;
    const s = m.exec(text)?.[0];
    if (!s) throw wrong(`something is not JSON at character ${i + 1}`);
    i += s.length;
    return { kind: 'plain', start, end: i, value: JSON.parse(s) };
  };
  const top = node(0);
  skip();
  if (i < text.length) throw wrong(`something follows its end at character ${i + 1}`);
  return top;
}
const partsOf = (n) => n.members ?? n.items;
// The value a file holds; a file with nothing in it holds an empty object.
export const jsonValue = (text) => (text === null || !text.trim() ? {} : readJson(text).value);

// How the file is laid out: what one step in is, or null for one with everything on one line.
function stepOf(text) {
  if (!text.includes('\n')) return null;
  return /\n([ \t]+)\S/.exec(text)?.[1] ?? '  ';
}
const lineIndent = (text, at) => /^[ \t]*/.exec(text.slice(text.lastIndexOf('\n', at - 1) + 1, at))[0];

// One thing put first in an object or a list: { text }.
function first(text, box, piece, step) {
  const at = box.start + 1;
  const others = partsOf(box).length > 0;
  if (step === null) return `${text.slice(0, at)}${piece(null, '')}${others ? ',' : ''}${text.slice(at)}`;
  const outer = lineIndent(text, box.start);
  const inner = outer + step;
  const rest = text.slice(at);
  const bare = !others && /^\s*[}\]]/.test(rest);
  return `${text.slice(0, at)}\n${inner}${piece(step, inner)}${others ? ',' : ''}${bare ? `\n${outer}${rest.trimStart()}` : rest}`;
}
const written = (value, step, inner) => (step === null ? JSON.stringify(value) : JSON.stringify(value, null, step).replaceAll('\n', `\n${inner}`));

// text: the file, or null where there is none. path: the names down to the object or the list it goes in.
// put: { key, value } in an object, { value } in a list. Gives { text, made }: how many of the names in path
// were not there before, so that they can go again with it.
export function putIn(text, path, { key = null, value }) {
  const had = text === null || !text.trim() ? '{}\n' : text;
  const step = text === null || !text.trim() ? '  ' : stepOf(had) ?? (had.trim() === '{}' ? '  ' : null);
  let box = readJson(had);
  if (box.kind !== 'object') throw wrong('it is not a list of settings by name');
  let n = 0;
  for (; n < path.length; n++) {
    const m = box.members?.find((x) => x.key === path[n]);
    if (!m) break;
    box = m.node;
    const last = n === path.length - 1;
    if (box.kind !== (last && key === null ? 'array' : 'object')) throw wrong(`its ${path.slice(0, n + 1).join(', ')} is something else than cut0 can add to`);
  }
  if (n === path.length) {
    if (key !== null && box.members.some((m) => m.key === key)) throw Object.assign(wrong(`it has a ${key} already`), { taken: true });
    return { text: first(had, box, (s, i) => `${key === null ? '' : `${JSON.stringify(key)}: `}${written(value, s, i)}`, step), made: 0 };
  }
  // The names that are missing come with it, one in the other.
  let v = key === null ? [value] : { [key]: value };
  for (const name of path.slice(n + 1).reverse()) v = { [name]: v };
  return { text: first(had, box, (s, i) => `${JSON.stringify(path[n])}: ${written(v, s, i)}`, step), made: path.length - n };
}

// One part of an object or a list taken out, with the comma and the line that were its own.
function without(text, box, part) {
  const parts = partsOf(box);
  const i = parts.indexOf(part);
  if (parts.length === 1) {
    const rest = text.slice(box.start + 1, part.start) + text.slice(part.after ?? part.end, box.end - 1);
    return rest.trim() ? text.slice(0, part.start).replace(/\s+$/, '') + text.slice(part.after ?? part.end) : text.slice(0, box.start + 1) + text.slice(box.end - 1);
  }
  const from = (() => { let k = part.start; while (/\s/.test(text[k - 1] ?? '')) k--; return k; })();
  if (part.after !== null) return text.slice(0, from) + text.slice(part.after);
  // The last of several: the comma before it goes too.
  const before = parts[i - 1];
  return text.slice(0, before.after - 1) + text.slice(before.after, from) + text.slice(part.end);
}
// ours(value, key): whether a part is the one. path may count into a list too. made: as putIn gave it. Gives { text, took }.
export function takeOut(text, path, ours, made = 0) {
  let out = text;
  let took = 0;
  const boxAt = (names) => {
    let box = readJson(out);
    for (const name of names) { box = box.members?.find((m) => m.key === name)?.node ?? box.items?.[name]?.node; if (!box) return null; }
    return box;
  };
  for (;;) {
    const box = boxAt(path);
    const part = box && partsOf(box)?.find((p) => ours(p.node.value, p.key));
    if (!part) break;
    out = without(out, box, part);
    took++;
  }
  for (let n = path.length; took && n > path.length - made; n--) {
    const box = boxAt(path.slice(0, n));
    if (!box || partsOf(box)?.length !== 0) break;
    const over = boxAt(path.slice(0, n - 1));
    out = without(out, over, over.members.find((m) => m.key === path[n - 1]));
  }
  return { text: out, took };
}
export const isEmptyJson = (text) => { const v = jsonValue(text); return isObject(v) && !Object.keys(v).length && !/\/[/*]/.test(text); };

// ---------- TOML, only as far as which tables it has and where ----------

// The tables of a TOML text by their names, each with the names that are set in it: [{ names, list, start, end, keys }],
// the first of them what stands before any. start: where its line begins, end: where what is set last in it ends. A text
// or a list that is not closed, and a line that is neither, is refused.
export function readToml(text) {
  let i = 0;
  const bad = (what) => wrong(`${what} at character ${i + 1}`);
  const space = () => { while (text[i] === ' ' || text[i] === '\t') i++; };
  const comment = () => { if (text[i] === '#') while (i < text.length && text[i] !== '\n') i++; };
  const string = () => {
    const q = text[i];
    const start = i;
    const long = text.startsWith(q.repeat(3), i);
    for (i += long ? 3 : 1; !(long ? text.startsWith(q.repeat(3), i) : text[i] === q); i++) {
      if (q === '"' && text[i] === '\\') i++;
      if (i >= text.length || (!long && text[i] === '\n')) { i = start; throw bad('a text is not closed'); }
    }
    if (long) { for (i += 3; text[i] === q; i++); return null; }
    i++;
    const s = text.slice(start, i);
    try { return q === '"' ? JSON.parse(s) : s.slice(1, -1); } catch { return s.slice(1, -1); }
  };
  const names = () => {
    const out = [];
    for (;;) {
      space();
      const m = /[A-Za-z0-9_-]+/y;
      m.lastIndex = i;
      const bare = m.exec(text)?.[0];
      if (bare) i += bare.length; else if (text[i] !== '"' && text[i] !== "'") throw bad('a name is missing');
      out.push(bare ?? string());
      space();
      if (text[i] !== '.') return out;
      i++;
    }
  };
  const value = () => {
    const start = i;
    let deep = 0;
    for (;;) {
      if (i >= text.length || (text[i] === '\n' && !deep)) break;
      if (text[i] === '"' || text[i] === "'") string();
      else if (text[i] === '#') { if (!deep) break; comment(); } else {
        if (text[i] === '[' || text[i] === '{') deep++;
        if ((text[i] === ']' || text[i] === '}') && --deep < 0) throw bad('something is closed that was not open');
        i++;
      }
    }
    if (deep) { i = start; throw bad('a list is not closed'); }
    if (!text.slice(start, i).trim()) throw bad('a value is missing');
  };
  const out = [{ names: [], list: false, start: 0, end: 0, keys: [] }];
  for (;;) {
    while (/[\s\uFEFF]/.test(text[i] ?? '')) i++;
    if (i >= text.length) return out;
    if (text[i] === '#') { comment(); continue; }
    const start = i;
    if (text[i] === '[') {
      const list = text[i + 1] === '[';
      i += list ? 2 : 1;
      const of = names();
      if (!text.startsWith(list ? ']]' : ']', i)) throw bad('the name of a table is not closed');
      i += list ? 2 : 1;
      out.push({ names: of, list, start, end: i, keys: [] });
    } else {
      const of = names();
      if (text[i] !== '=') throw bad('an equals sign is missing');
      i++;
      value();
      out.at(-1).keys.push(of);
    }
    space();
    comment();
    if (i < text.length && !/[\r\n]/.test(text[i])) throw bad('something follows what a line says');
    out.at(-1).end = i;
  }
}
const under = (names, path) => path.every((n, i) => names[i] === n);
// Whether a table of these names can be added: 'free', 'taken' where it is there, or 'other' where what is over it is no table.
export function tableFree(text, path) {
  for (const t of readToml(text)) {
    if (t.list && under(path, t.names)) return 'other';
    for (const names of [t.names, ...t.keys.map((k) => [...t.names, ...k])]) if (under(names, path)) return 'taken';
    if (t.keys.some((k) => under(path, [...t.names, ...k]))) return 'other';
  }
  return 'free';
}
// A table of cut0's taken out with what is under it, wherever it stands now, and the lines that marked it: what else the
// person or their program wrote between those stays. ours(text): whether it is the one.
export function takeTable(text, path, ours, marks, had = '') {
  const all = readToml(text).filter((t) => under(t.names, path));
  if (!all.length || !ours(all.map((t) => text.slice(t.start, t.end)).join('\n'))) return { text, took: 0 };
  let out = text;
  for (const t of all.reverse()) out = out.slice(0, t.start) + out.slice(t.end).replace(/^\r?\n/, '');
  const [a, b] = marks.map((m) => lineOf(out, m));
  if (b) out = out.slice(0, b[0]) + out.slice(b[1]);
  return { text: a ? joined(out.slice(0, startOf(out, a[0], had)), out.slice(a[1])) : out, took: 1 };
}

// ---------- a marked block at the end of a text ----------

// marks: the line it begins and the line it ends with.
export function putBlock(text, [from, to], body) {
  const had = text ?? '';
  if (had.includes(from)) throw Object.assign(wrong('it has cut0\'s lines already'), { taken: true });
  return `${had}${!had ? '' : had.endsWith('\n\n') ? '' : had.endsWith('\n') ? '\n' : '\n\n'}${from}\n${body}\n${to}\n`;
}
// Two pieces of a text put together again where something between them went: never two lines made into one.
const joined = (a, b) => (a && b.trim() && !a.endsWith('\n') ? `${a}\n${b}` : a + b);
// The line a mark is, from its first character to the first of the next line: [from, to], or null.
function lineOf(text, mark, from = 0) {
  const a = text.indexOf(mark, from);
  return a < 0 ? null : [a, a + mark.length + (/^\r?\n/.exec(text.slice(a + mark.length, a + mark.length + 2))?.[0].length ?? 0)];
}
// Where a block begins: with what stood between the text and it when it was put in (had), which goes with it.
const startOf = (text, a, had) => (had && text.slice(0, a).endsWith(had) ? a - had.length : a);
// own(line): whether a line in the block is cut0's. One the person wrote in there stays.
export function takeBlock(text, [from, to], had = '', own = () => true) {
  const a = lineOf(text, from);
  if (!a) return { text, took: 0 };
  const b = lineOf(text, to, a[1]);
  if (!b) throw wrong('the line that ends cut0\'s part of it is gone');
  const theirs = text.slice(a[1], b[0]).split(/(?<=\n)/).filter((l) => l.trim() && !own(l.replace(/\r?\n$/, ''))).join('');
  return { text: joined(text.slice(0, startOf(text, a[0], had)), theirs + text.slice(b[1])), took: 1 };
}
export const gapBefore = (text) => (!text ? '' : text.endsWith('\n\n') ? '' : text.endsWith('\n') ? '\n' : '\n\n');
// What went wrong with a file, as one line for the person.
export const saidOf = (e, file) => (e?.settings ? new Said(`cut0 could not add to ${file}: ${e.message}. Nothing was changed.`) : e);
