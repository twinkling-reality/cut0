// The shape of a story read: what keys each object has and what type each value is, with the
// elements of a list merged into one. Two reads of different films have the same shape when the
// daemon sends the same kinds of thing, whatever the ids, names and times.
const kind = (v) => (v === null ? 'null' : Array.isArray(v) ? 'list' : typeof v);

export function shapeOf(v) {
  const k = kind(v);
  if (k === 'list') return { list: v.reduce((m, x) => merge(m, shapeOf(x)), null) };
  if (k === 'object') return { object: Object.fromEntries(Object.keys(v).sort().map((key) => [key, shapeOf(v[key])])) };
  return { types: [k] };
}

function merge(a, b) {
  if (!a) return b;
  if (!b) return a;
  const out = {};
  const types = [...new Set([...(a.types ?? []), ...(b.types ?? [])])].sort();
  if (types.length) out.types = types;
  if (a.list !== undefined || b.list !== undefined) out.list = merge(a.list ?? null, b.list ?? null);
  if (a.object || b.object) {
    const keys = [...new Set([...Object.keys(a.object ?? {}), ...Object.keys(b.object ?? {})])].sort();
    out.object = Object.fromEntries(keys.map((key) => [key, merge(a.object?.[key] ?? null, b.object?.[key] ?? null)]));
  }
  return out;
}

// Where `part` (a fixture's shape) sends what `whole` (the daemon's) does not: one line a place, as
// "film.children[].plays.version: string, the daemon sends object". A null is any type, as the
// daemon sends null for what it does not know; a list or an object of none is any list or object.
export function outside(part, whole, at = '') {
  if (!part) return [];
  if (!whole) return [`${at || '(top)'}: the daemon never sends it`];
  const lines = [];
  const has = (t) => (whole.types ?? []).includes(t) || (t === 'list' && whole.list !== undefined) || (t === 'object' && whole.object !== undefined);
  for (const t of part.types ?? []) if (t !== 'null' && !has(t)) lines.push(`${at}: ${t}, the daemon sends ${[...(whole.types ?? []), ...(whole.list !== undefined ? ['list'] : []), ...(whole.object ? ['object'] : [])].join(' or ')}`);
  if (part.list !== undefined) {
    if (whole.list === undefined) lines.push(`${at}: list, the daemon sends ${(whole.types ?? ['object']).join(' or ')}`);
    else lines.push(...outside(part.list, whole.list, `${at}[]`));
  }
  if (part.object) {
    if (!whole.object) lines.push(`${at}: object, the daemon sends ${(whole.types ?? ['list']).join(' or ')}`);
    else for (const [key, s] of Object.entries(part.object)) lines.push(...outside(s, whole.object[key], at ? `${at}.${key}` : key));
  }
  return lines;
}
