// How well the rows of a word index fit the words asked for, as FTS5's own bm25() has it, worked out here so
// that it can be said which rows count.
//
// bm25() weighs a word by how many rows of its index hold it, and a row by how long the others are: over an
// index that also holds rows a reader may not read, how many of them there are, how long they are and which words they
// say move the order of the ones he may read. So the rows everybody may read have an index of their own
// (search), where bm25() is right as it is. The others are weighed here: by what the open ones say, which tells
// nothing of them and is the same measure, so that the two stand in one list; or, where few rows are in an index, by
// those of them this reader may read.
const K1 = 1.2, B = 0.75, LEAST = 1e-6;

// The numbers FTS5 packs into a value: seven bits a byte, the high ones first, and all eight of a ninth.
export function numbers(packed) {
  const out = [];
  let n = 0, bytes = 0;
  for (const b of packed ?? []) {
    bytes++;
    n = bytes === 9 ? n * 256 + b : n * 128 + (b & 127);
    if (b < 128 || bytes === 9) { out.push(n); n = bytes = 0; }
  }
  return out;
}
const sum = (list) => list.reduce((a, b) => a + b, 0);

// All rows of an index: how many, of how many words, and how many of them hold each phrase.
export function countsOf(db, table, phrases) {
  const [rows = 0, ...words] = numbers(db.prepare(`SELECT block FROM ${table}_data WHERE id = 1`).get()?.block);
  const holds = db.prepare(`SELECT count(*) AS n FROM ${table} WHERE ${table} MATCH ?`);
  return { rows, words: sum(words), holds: phrases.map((p) => holds.get(p).n) };
}
// The same of those rows alone that may be read: which of them hold a phrase, the rows found say.
export function countsOver(db, table, may) {
  let rows = 0, words = 0;
  for (const r of db.prepare(`SELECT id, sz FROM ${table}_docsize`).iterate()) if (may(r.id)) { rows++; words += sum(numbers(r.sz)); }
  return { rows, words };
}
// And of the rows found.
const countsIn = (found) => ({ rows: found.length, words: found.reduce((n, r) => n + r.words, 0) });

// The words of a text as an index with no stems of words has them.
const PLAIN = /^[\0-\x7f]*$/;
const wordsOf = (text) => (PLAIN.test(text) ? text.toLowerCase().match(/[a-z0-9]+/g)
  : text.normalize('NFD').replace(/\p{M}+/gu, '').toLowerCase().match(/[\p{L}\p{N}\p{Co}]+/gu)) ?? [];
// How often each phrase stands in a text: count(text) gives { words, times: [phrase, times, ...] }.
function counter(phrases) {
  const whole = new Map();
  const others = [];
  for (const [i, p] of phrases.entries()) {
    const words = wordsOf(p), begins = p.endsWith('*');
    if (words.length === 1 && !begins) whole.set(words[0], [...(whole.get(words[0]) ?? []), i]);
    else if (words.length) others.push({ i, words, last: words.length - 1, begins });
  }
  const times = new Array(phrases.length).fill(0);
  return (text) => {
    const words = wordsOf(text);
    for (let at = 0; at < words.length; at++) {
      const is = whole.get(words[at]);
      if (is) for (const i of is) times[i]++;
      for (const o of others) if (o.words.every((x, k) => (k === o.last && o.begins ? words[at + k]?.startsWith(x) : words[at + k] === x))) times[o.i]++;
    }
    const out = [];
    for (let i = 0; i < times.length; i++) if (times[i]) { out.push(i, times[i]); times[i] = 0; }
    return { words: words.length, times: out };
  };
}

// The rows of an index that match, best first, each with its number (at), its fields and its score, lower for a better fit
// as bm25() gives it. phrases: what is asked for, any of them unless match says how they go together. columns: those
// that are searched, all of them, as they stand in the table. stems: whether the index keeps the stems of words: then
// it is asked itself where a phrase stands, which takes longer than counting the words of a text. where, args: which rows are
// looked at. may(at): whether this reader may read it. counts(found): what the words are weighed by, the rows found
// where it is not given.
export function fitting(db, { table, columns, phrases, match = phrases.join(' OR '), stems = false, fields, where = '1 = 1', args = [], may = () => true, counts = countsIn, limit = Infinity }) {
  const found = [];
  if (stems) {
    const byRow = new Map();
    for (const { at, size, ...row } of db.prepare(`SELECT ${[`${table}.rowid AS at`, 'size.sz AS size', ...fields].join(', ')} FROM ${table} CROSS JOIN ${table}_docsize size ON size.id = ${table}.rowid WHERE ${table} MATCH ? AND ${where}`).iterate(match, ...args)) {
      if (may(at)) byRow.set(at, { at, words: sum(numbers(size)), times: [], row });
    }
    const holding = db.prepare(`SELECT rowid AS at, ${columns.map((c, i) => `length(highlight(${table}, ${i}, char(1), '')) - length(${c})`).join(' + ')} AS n FROM ${table} WHERE ${table} MATCH ? AND ${where}`);
    if (byRow.size) for (const [i, p] of phrases.entries()) for (const { at, n } of holding.iterate(p, ...args)) byRow.get(at)?.times.push(i, Math.max(1, n));
    found.push(...byRow.values());
  } else {
    const count = counter(phrases);
    const texts = db.prepare(`SELECT rowid, ${columns.join(" || ' ' || ")} FROM ${table} WHERE ${table} MATCH ? AND ${where}`);
    texts.setReturnArrays(true);
    for (const [at, text] of texts.iterate(match, ...args)) if (may(at)) found.push({ at, ...count(text) });
  }
  if (!found.length) return found;
  const { rows: all, words, holds = holdsIn(found, phrases) } = counts(found);
  const usual = words / all || 1;
  const weighs = holds.map((n) => { const w = Math.log((all - n + 0.5) / (n + 0.5)); return w > 0 ? w : LEAST; });
  for (const r of found) {
    const long = K1 * (1 - B + B * r.words / usual);
    r.score = 0;
    for (let k = 0; k < r.times.length; k += 2) r.score -= weighs[r.times[k]] * (r.times[k + 1] * (K1 + 1)) / (r.times[k + 1] + long);
  }
  const one = stems ? null : db.prepare(`SELECT ${fields.join(', ')} FROM ${table} WHERE rowid = ?`);
  return found.sort((a, b) => a.score - b.score || a.at - b.at).slice(0, limit).map(({ at, score, row }) => ({ at, ...(row ?? one.get(at)), score }));
}
function holdsIn(found, phrases) {
  const holds = new Array(phrases.length).fill(0);
  for (const r of found) for (let k = 0; k < r.times.length; k += 2) holds[r.times[k]]++;
  return holds;
}
