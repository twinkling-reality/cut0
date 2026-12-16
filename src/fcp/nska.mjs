// NSKeyedArchiver archives to plain values, decoded as the Python reader fcplib_read 0.1 decodes them.
//
// Format: a binary plist dict with "$archiver", "$version" (100000), "$top" and "$objects".
// "$objects" starts with the string "$null" at index 0; references between objects are UIDs
// (plist marker 0x8n) that index "$objects"; each archived object is a dict whose "$class" UID
// points at a dict with "$classname" and "$classes". NSArray and NSSet keep their members under
// "NS.objects"; NSDictionary keeps "NS.keys" and "NS.objects".
// Source: Apple's swift-corelibs-foundation, NSKeyedArchiver.swift (finishEncoding,
// _classDictionary, NSKeyedArchivePlistVersion = 100000, "$null" at index 0), NSArray.swift and
// NSDictionary.swift (encode(with:) using "NS.objects" and "NS.keys").
//   https://github.com/swiftlang/swift-corelibs-foundation/tree/main/Sources/Foundation
//
// Result types: dicts are Maps, arrays are Arrays, data is Uint8Array, NSDate is Map {"$date": seconds},
// NSNull is null, other classes are Maps with "$class" set to the class name.

import { parsePlist, UID } from './plist.mjs';
import { pyStr } from './py.mjs';

export class NskaError extends Error {}

// 100,000 expanded nodes per metadata archive leaves generous headroom for large role tables
// and clip metadata dictionaries while stopping cyclic and diamond-DAG archives immediately.
export const MAX_NSKA_NODES = 100000;
const MAX_NSKA_DEPTH = 80;

const isMap = (x) => x instanceof Map;
const limitErr = (msg) => Object.assign(new NskaError(msg), { limit: true });

export function nskaDecode(blob, { maxNodes = MAX_NSKA_NODES } = {}) {
  const d = parsePlist(blob);
  if (!(isMap(d) && d.has('$objects'))) return d;
  const objs = d.get('$objects');
  if (!Array.isArray(objs)) throw new NskaError('invalid $objects in NSKeyedArchiver archive');
  const top = d.get('$top');
  if (!isMap(top)) throw new NskaError('invalid $top in NSKeyedArchiver archive');
  const memo = new Map();
  const sizes = new Map();
  const visiting = new Set();
  let nodes = 0;

  const charge = (k = 1) => {
    nodes += k;
    if (nodes > maxNodes) throw limitErr(`NSKeyedArchiver archive exceeds the ${maxNodes}-node limit`);
  };

  function res(v, depth = 0) {
    if (depth > MAX_NSKA_DEPTH) throw limitErr(`NSKeyedArchiver nesting exceeds ${MAX_NSKA_DEPTH} levels`);
    if (v instanceof UID) {
      const i = v.data;
      if (typeof i !== 'number' || !Number.isInteger(i) || i < 0 || i >= objs.length) throw new NskaError('UID out of range');
      if (visiting.has(i)) throw limitErr('cyclic reference in NSKeyedArchiver archive');
      if (memo.has(i)) {
        charge(sizes.get(i));
        return memo.get(i);
      }
      const before = nodes;
      charge(1);
      visiting.add(i);
      let out;
      try {
        const o = objs[i];
        out = o === '$null' ? null : build(o, depth + 1);
      } finally {
        visiting.delete(i);
      }
      memo.set(i, out);
      sizes.set(i, Math.max(1, nodes - before));
      return out;
    }
    charge(1);
    if (Array.isArray(v)) return v.map((x) => res(x, depth + 1));
    if (isMap(v)) return build(v, depth + 1);
    return v;
  }

  function build(o, depth) {
    if (!isMap(o)) return o;
    const cls = o.get('$class');
    let cname = null;
    if (cls instanceof UID) {
      const ci = cls.data;
      if (typeof ci !== 'number' || !Number.isInteger(ci) || ci < 0 || ci >= objs.length) throw new NskaError('class UID out of range');
      const co = objs[ci];
      if (!isMap(co)) throw new NskaError('class reference is not a dict');
      cname = co.has('$classname') ? co.get('$classname') : null;
    }
    if (o.has('NS.keys') && o.has('NS.objects')) {
      const ks = o.get('NS.keys'); const vs = o.get('NS.objects');
      if (!Array.isArray(ks) || !Array.isArray(vs)) throw new NskaError('malformed NSDictionary in archive');
      const out = new Map();
      const len = Math.min(ks.length, vs.length);
      for (let j = 0; j < len; j++) {
        const k = pyStr(res(ks[j], depth));
        out.set(k, res(vs[j], depth));
      }
      return out;
    }
    if (o.has('NS.objects')) {
      const arr = o.get('NS.objects');
      if (!Array.isArray(arr)) throw new NskaError('malformed NSArray in archive');
      return arr.map((x) => res(x, depth));
    }
    if (o.has('NS.time')) return new Map([['$date', o.get('NS.time')]]);
    if (o.has('NS.string')) return o.get('NS.string');
    if (o.has('NS.data') || o.has('NS.bytes')) return o.has('NS.data') ? o.get('NS.data') : o.get('NS.bytes');
    if (cname === 'NSNull') return null;
    const out = new Map([['$class', cname]]);
    for (const [k, v] of o) if (k !== '$class') out.set(k, res(v, depth));
    return out;
  }

  return res(top.has('root') ? top.get('root') : top.values().next().value);
}
