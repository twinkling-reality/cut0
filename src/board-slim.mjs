// What a view leaves out of a read. The board's reads answer whole; a view that shows a part of one
// asks for that part, so that opening it stays quick however much footage there is. Two words, on
// every GET /api/board/ read that answers JSON:
//
//   fields=a,b    of each item of the answer's own lists (the arrays at its top) only these fields
//   without=a,.b  none of these fields: a wherever in the answer it stands, .b only at its top
//
// Neither changes what is said, only how much of it: without them the answer is the same as ever.
import { Refusal } from './refusal.mjs';
import { attachJsonBuf } from './media.mjs';

const NAMES = { fields: /^[A-Za-z_]\w{0,39}(?:,[A-Za-z_]\w{0,39}){0,39}$/, without: /^\.?[A-Za-z_]\w{0,39}(?:,\.?[A-Za-z_]\w{0,39}){0,39}$/ };
// What was made of an answer, while the read keeps that answer: the same body and the same words
// give the same bytes.
const made = new WeakMap();

function names(q, word) {
  if (!q.has(word)) return null;
  const v = q.get(word);
  if (!NAMES[word].test(v)) throw new Refusal({ field: word, fix: `${word} is one to forty field names with commas between them.` });
  q.delete(word);
  return v;
}

// Takes the two words out of a read's query, so that the read itself never sees them, and gives what
// makes its answer smaller; null when the query has neither.
export function slimOf(q) {
  const fields = names(q, 'fields');
  const without = names(q, 'without');
  if (!fields && !without) return null;
  const only = fields?.split(',') ?? null;
  const left = without?.split(',') ?? [];
  const drop = new Set(left.filter((k) => !k.startsWith('.')));
  const top = new Set(left.filter((k) => k.startsWith('.')).map((k) => k.slice(1)));
  const row = (x) => (x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(only.filter((k) => x[k] !== undefined).map((k) => [k, x[k]])) : x);
  const slim = (body) => {
    if (!body || typeof body !== 'object') return body;
    const key = `${fields}\n${without}`;
    if (!made.has(body)) made.set(body, new Map());
    const of = made.get(body);
    if (!of.has(key)) {
      const part = only || top.size ? Object.fromEntries(Object.entries(body).filter(([k]) => !top.has(k)).map(([k, v]) => [k, only && Array.isArray(v) ? v.map(row) : v])) : body;
      of.set(key, attachJsonBuf({}, Buffer.from(JSON.stringify(part, drop.size ? (k, v) => (drop.has(k) ? undefined : v) : undefined))));
    }
    return of.get(key);
  };
  // What is left out wherever it stands, for a read that then need not work it out.
  slim.without = drop;
  return slim;
}
