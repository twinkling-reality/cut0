// Door output filter and write-shape guard: blocks class N file paths and media file names from
// leaving cut0, blanks any matching fields iteratively with prototype-pollution protection, and
// refuses agent-written strings shaped like paths or media file names.
import { songPaths } from './film-songs.mjs';
import path from 'node:path';
import { Refusal } from './refusal.mjs';
import { VIDEO_EXT, STILL_EXT, AUDIO_EXT, attachJsonBuf } from './media.mjs';

// Anything shaped like an absolute path on this Mac, even cut short, counts as class N.
const LOCAL_PATH = /(^|[^\w.])\/(Users|Volumes|private|var|tmp|home|Library|System)\//;
const LOCAL_PATH_ALL = /(^|[^\w.])\/(?:Users|Volumes|private|var|tmp|home|Library|System)\/\S*/g;

export const WITHHELD = '[withheld: path]';
// What a file path or a media file name looks like: an extension of a media file anywhere, a path of
// two or more parts from / or ~ or ./, a home path, a Windows drive, or a file: URL.
const MEDIA_EXTS = [...VIDEO_EXT, ...STILL_EXT, ...AUDIO_EXT, '.m3u8', '.m3u', '.fcpxml', '.fcpbundle', '.braw', '.r3d', '.ari', '.crm'].map((e) => e.slice(1));
const NAME_SHAPE = new RegExp(`\\.(?:${MEDIA_EXTS.join('|')})(?![\\p{L}\\p{N}_])`, 'iu');
// A word (a run of characters no file name is cut at), and the part of one up to its last media
// extension. Both run in time linear in the text: a word is matched once, and the name in it is
// looked for from the word's start only.
const WORD_ALL = /[^\s"'<>()[\]{},;:/\\]+/g;
const NAME_HEAD = new RegExp(`^[^]*\\.(?:${MEDIA_EXTS.join('|')})(?![\\p{L}\\p{N}_])`, 'iu');
// Scrubbed text is cut to this many characters first: a refusal or an error never needs more.
const SCRUB_MAX = 4096;
const PATH_SHAPE = /(?<![\p{L}\p{N}_:/.~\\])(?:~|\.{1,2})?\/[^\s/]+\//u;
const HOME_SHAPE = /(?<![\p{L}\p{N}_:/.])~\/[^\s/]/u;
const DRIVE_SHAPE = /(?<![\p{L}\p{N}_])[A-Za-z]:\\/u;
const FILE_URL = /\bfile:\/\//i;
export const hasFolders = (s) => PATH_SHAPE.test(s) || HOME_SHAPE.test(s) || DRIVE_SHAPE.test(s) || FILE_URL.test(s) || LOCAL_PATH.test(s);
export const looksLikeFile = (s) => NAME_SHAPE.test(s) || hasFolders(s);
const NAME_ALL = new RegExp(NAME_SHAPE.source, 'giu');
// Where the names of media files in a text end.
export const nameEnds = (s) => [...s.matchAll(NAME_ALL)].map((m) => m.index + m[0].length);
const SHAPE_FIX = 'this looks like a file path or a media file name. Name media by asset id or a cut0:// address, and describe it in words, never by its path or file name.';

// Refuses the first string (or key) in what an agent writes that looks like a file path or name.
export function checkShape(value, field) {
  const stack = [[value, field]];
  while (stack.length) {
    const [v, f] = stack.pop();
    if (typeof v === 'string') { if (looksLikeFile(v)) throw new Refusal({ field: f, fix: SHAPE_FIX }); continue; }
    if (Array.isArray(v)) { for (let i = v.length - 1; i >= 0; i--) stack.push([v[i], `${f}[${i}]`]); continue; }
    if (v && typeof v === 'object') {
      const entries = Object.entries(v);
      for (let i = entries.length - 1; i >= 0; i--) {
        const [k, x] = entries[i];
        if (looksLikeFile(k)) throw new Refusal({ field: f, fix: SHAPE_FIX });
        stack.push([x, `${f}.${k}`]);
      }
    }
  }
}

const GRAM = 5;
// What JSON writes otherwise inside a string: a quote, a backslash, a control character, a surrogate.
const ESCAPED = /[\u0000-\u001f"\\\ud800-\udfff]/;

// Build a one-pass matcher over a set of values (raw and JSON-escaped) using a 2-byte Wu-Manber
// shift table over 5-char anchor grams: zero string allocations in the fast skip path and zero false negatives.
export function buildMatcher(values) {
  const all = new Set();
  for (const v of values) { all.add(v); if (ESCAPED.test(v)) all.add(JSON.stringify(v).slice(1, -1)); }
  if (!all.size) return () => false;
  const tail = (p) => Math.max(0, p.length - GRAM - 11);
  const shared = new Map();
  for (const p of all) for (let i = tail(p); i + GRAM <= p.length; i++) { const g = p.slice(i, i + GRAM); shared.set(g, (shared.get(g) ?? 0) + 1); }
  const at = new Map();
  for (const p of all) {
    let best = tail(p);
    let fewest = shared.get(p.slice(best, best + GRAM));
    for (let i = best + 1; i + GRAM <= p.length; i++) { const n = shared.get(p.slice(i, i + GRAM)); if (n < fewest) { best = i; fewest = n; } }
    const g = p.slice(best, best + GRAM);
    if (!at.has(g)) at.set(g, []);
    at.get(g).push([p, best]);
  }
  const shift = new Uint8Array(65536);
  shift.fill(GRAM - 1);
  for (const g of at.keys()) {
    for (let j = 0; j <= GRAM - 2; j++) {
      const k = ((g.charCodeAt(j) & 0xff) << 8) | (g.charCodeAt(j + 1) & 0xff);
      const d = (GRAM - 2) - j;
      if (d < shift[k]) shift[k] = d;
    }
  }
  return (text) => {
    const end = text.length - GRAM;
    for (let i = 0; i <= end;) {
      const k = ((text.charCodeAt(i + 3) & 0xff) << 8) | (text.charCodeAt(i + 4) & 0xff);
      const d = shift[k];
      if (d > 0) { i += d; continue; }
      const hits = at.get(text.slice(i, i + GRAM));
      if (hits) for (const [p, off] of hits) if (i >= off && text.startsWith(p, i - off)) return true;
      i += 1;
    }
    return false;
  };
}

export function createOutputFilter({ store, dataDir, keyDir = null, footage = [], notes = [], log = () => {} }) {
  let nCache = { head: null, values: [] };
  function nValues() {
    // By its hash: after a write that failed, the next event takes the same number.
    const h = store.head().hash;
    if (nCache.head === h) return nCache.values;
    const set = new Set([dataDir, keyDir, ...footage, ...notes].filter(Boolean));
    const folders = new Set(store.allFolders());
    // Every folder and media file path, and each file's name with its extension (names can carry people's names).
    for (const p of [...store.allPaths(), ...store.allMediaPaths(), ...songPaths(store)]) {
      set.add(p);
      if (!folders.has(p) && path.extname(p)) set.add(path.basename(p));
    }
    const values = [...set].filter((s) => typeof s === 'string' && s.length >= 5);
    // The same values as before are the same list, so what is made of them is made once.
    const same = values.length === nCache.values.length && values.every((v, i) => v === nCache.values[i]);
    nCache = { head: h, values: same ? nCache.values : values };
    return nCache.values;
  }

  let finder = { values: null, find: () => false };
  function findsAny(values) {
    if (finder.values === values) return finder.find;
    const find = buildMatcher(values);
    finder = { values, find };
    return find;
  }

  // Each text field of a result that would carry class N data (a path, or a file's name) is replaced
  // with "[withheld: path]"; the rest of the result still goes out.
  const carries = (text) => LOCAL_PATH.test(text) || findsAny(nValues())(text);

  function blank(root, count) {
    if (typeof root === 'string') { if (carries(root)) { count.n++; return WITHHELD; } return root; }
    if (!root || typeof root !== 'object' || ArrayBuffer.isView(root)) return root;
    const setKey = (o, k, v) => {
      if (k === '__proto__') Object.defineProperty(o, k, { value: v, enumerable: true, writable: true, configurable: true });
      else o[k] = v;
    };
    const active = new WeakSet();
    const done = new WeakMap();
    const first = Array.isArray(root) ? new Array(root.length) : {};
    done.set(root, first);
    const stack = [{ src: root, dst: first }];
    while (stack.length) {
      const frame = stack.pop();
      if (frame.exit) { active.delete(frame.exit); continue; }
      const { src, dst } = frame;
      active.add(src);
      stack.push({ exit: src });
      if (Array.isArray(src)) {
        for (let i = 0; i < src.length; i++) {
          const x = src[i];
          if (typeof x === 'string') { if (carries(x)) { count.n++; dst[i] = WITHHELD; } else dst[i] = x; }
          else if (x && typeof x === 'object' && !ArrayBuffer.isView(x)) {
            if (active.has(x)) { dst[i] = '[circular]'; continue; }
            if (done.has(x)) { dst[i] = done.get(x); continue; }
            const sub = Array.isArray(x) ? new Array(x.length) : {};
            done.set(x, sub);
            dst[i] = sub;
            stack.push({ src: x, dst: sub });
          } else dst[i] = x;
        }
      } else {
        for (const [k, x] of Object.entries(src)) {
          if (typeof x === 'string') { if (carries(x)) { count.n++; setKey(dst, k, WITHHELD); } else setKey(dst, k, x); }
          else if (x && typeof x === 'object' && !ArrayBuffer.isView(x)) {
            if (active.has(x)) { setKey(dst, k, '[circular]'); continue; }
            if (done.has(x)) { setKey(dst, k, done.get(x)); continue; }
            const sub = Array.isArray(x) ? new Array(x.length) : {};
            done.set(x, sub);
            setKey(dst, k, sub);
            stack.push({ src: x, dst: sub });
          } else setKey(dst, k, x);
        }
      }
    }
    return first;
  }

  const guardedClean = new WeakMap();
  const nHead = () => { nValues(); return nCache.head; };
  function markClean(obj, buf = null) {
    if (obj && typeof obj === 'object') {
      guardedClean.set(obj, nHead());
      if (buf) attachJsonBuf(obj, buf);
    }
    return obj;
  }

  function guard(result) {
    if (result && typeof result === 'object' && guardedClean.get(result) === nHead()) return result;
    const str = JSON.stringify(result) ?? '';
    if (!carries(str)) {
      if (result && typeof result === 'object') guardedClean.set(result, nCache.head);
      return result;
    }
    const count = { n: 0 };
    const out = blank(result, count);
    log(`output filter blanked ${count.n} field${count.n === 1 ? '' : 's'} that carried a file path or name`);
    if (out && typeof out === 'object') guardedClean.set(out, nCache.head);
    return out;
  }

  // Text with every file path and name blanked: those cut0 knows, any absolute local path, and any
  // word that ends in a media file's extension.
  const scrub = (text) => {
    const t = String(text);
    const cut = t.length > SCRUB_MAX ? `${t.slice(0, SCRUB_MAX)} (cut short)` : t;
    // A text that holds none of the values is left as it is, without trying each.
    return (findsAny(nValues())(cut) ? nValues().reduce((s, v) => s.split(v).join('<file>'), cut) : cut).replace(LOCAL_PATH_ALL, '$1<path>')
      .replace(WORD_ALL, (w) => w.replace(NAME_HEAD, '<file>'));
  };

  // The same for refusal text.
  function redact(e) {
    if (!(e instanceof Refusal)) return e;
    e.problems = e.problems.map((p) => ({ ...p, fix: scrub(p.fix) }));
    if (e.mend) e.mend = scrub(e.mend);
    return e;
  }

  return { nValues, nHead, carries, blank, guard, markClean, scrub, redact };
}
