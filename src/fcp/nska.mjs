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

const isMap = (x) => x instanceof Map;

export function nskaDecode(blob) {
  const d = parsePlist(blob);
  if (!(isMap(d) && d.has('$objects'))) return d;
  const objs = d.get('$objects');
  const memo = new Map();

  function res(v, depth = 0) {
    if (depth > 80) return null;
    if (v instanceof UID) {
      const i = v.data;
      if (memo.has(i)) return memo.get(i);
      if (typeof i !== 'number' || i < 0 || i >= objs.length) throw new RangeError('UID out of range');
      const o = objs[i];
      const out = o === '$null' ? null : build(o, depth + 1);
      memo.set(i, out);
      return out;
    }
    if (Array.isArray(v)) return v.map((x) => res(x, depth + 1));
    if (isMap(v)) return build(v, depth + 1);
    return v;
  }

  function build(o, depth) {
    if (!isMap(o)) return o;
    const cls = o.get('$class');
    let cname = null;
    if (cls instanceof UID) {
      const co = objs[cls.data];
      if (!isMap(co)) throw new TypeError('class reference is not a dict');
      cname = co.has('$classname') ? co.get('$classname') : null;
    }
    if (o.has('NS.keys') && o.has('NS.objects')) {
      const ks = o.get('NS.keys'); const vs = o.get('NS.objects');
      const out = new Map();
      const len = Math.min(ks.length, vs.length);
      for (let j = 0; j < len; j++) {
        const k = pyStr(res(ks[j], depth));
        out.set(k, res(vs[j], depth));
      }
      return out;
    }
    if (o.has('NS.objects')) return o.get('NS.objects').map((x) => res(x, depth));
    if (o.has('NS.time')) return new Map([['$date', o.get('NS.time')]]);
    if (o.has('NS.string')) return o.get('NS.string');
    if (o.has('NS.data') || o.has('NS.bytes')) return o.has('NS.data') ? o.get('NS.data') : o.get('NS.bytes');
    if (cname === 'NSNull') return null;
    const out = new Map([['$class', cname]]);
    for (const [k, v] of o) if (k !== '$class') out.set(k, res(v, depth));
    return out;
  }

  const top = d.get('$top');
  return res(top.has('root') ? top.get('root') : top.values().next().value);
}
