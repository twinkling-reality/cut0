// Read a copied Final Cut Pro library (10.8 to 13.0) as JSON, read only, with Node 24 built-ins.
// Its compat mode gives exactly the output of the Python reader fcplib_read 0.1.
//
// Safety: it opens only copies, with SQLite URI flags mode=ro&immutable=1 (no locks, no journal),
// refuses any folder under ~/Movies, and never contacts Final Cut Pro. Output is redacted by
// default: no clip, project, event, marker, title or custom role names, and no media paths.
//
// Modes:
//   compat: true   the exact shape of fcplib_read.py 0.1 (used to prove equality)
//   default        the same, plus fields the Python reader lacks: Motion-template parameter
//                  numbers ("values", "templateValues"), keyframe interpolation codes, marker ids,
//                  effect ids, and exact rational times ("startR", "durationR", "sourceStartR").
//                  Title text is never read in any mode.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { pathToFileURL } from 'node:url';
import { nskaDecode, NskaError } from './nska.mjs';
import { parsePlist, PlistError, MAX_PLIST_BYTES } from './plist.mjs';
import { parseXml, XmlError, find, findall, findtext, attr } from './xml.mjs';
import {
  Fraction, pyRound, pyFloat, pyInt, pyFloatRepr, pyStr, truthy, or, eqNum, pyLen, sortedStrings,
  Counter, dictFrom, PyDate,
} from './py.mjs';

export const VERSION = '0.1';
export const PORT_VERSION = '0.2.0';
export const MOVIES = (() => { const p = path.join(os.homedir(), 'Movies'); try { return fs.realpathSync(p); } catch { return p; } })();
const STANDARD_ROLES = new Set(['video', 'titles', 'dialogue', 'music', 'effects']);
const IGNORE_PARAMS = new Set(['Link Dimensions', 'Can Apply Speed', 'Ease In On First Keyframe']);
const MAX_REF_DEPTH = 8;
const MAX_ITEM_DEPTH = 64;
// 50,000 timeline items leaves generous headroom for multi-dozen-project Final Cut libraries
// while bounding read time, child JSON output and event-log growth.
export const MAX_ITEMS = 50000;
const AUDIO_SOURCE_TYPES = new Set(['FFAnchoredAngleAudioComponentSource', 'FFAnchoredClipAudioComponentSource']);
const EXPLICIT_VIDEO_ANGLE_KEYS = ['activeVideoAngleID', 'mcActiveVideoAngleID', 'videoAngleID', 'videoAngle'];
const EXPLICIT_AUDIO_SINGLE_KEYS = ['activeAudioAngleID', 'mcActiveAudioAngleID', 'audioAngleID', 'audioAngle'];
const EXPLICIT_AUDIO_LIST_KEYS = ['audioAngleIDs', 'activeAudioAngleIDs', 'audioAngles', 'activeAudioComponentSources'];
const GENERIC_ANGLE_KEYS = ['angleID', 'angleId'];
const AUDIO_COMPONENT_ANGLE_KEYS = ['angleID', 'angleId', 'audioAngleID', 'sourceAngleID', 'activeAudioAngleID', 'mcActiveAudioAngleID'];
const BUILTIN_MOTION_CATEGORIES = new Set([
  '3D', '3D Cinematic', 'All', 'Backgrounds', 'Basics', 'Blur', 'Build In:Out', 'Bumper:Opener',
  'Color', 'Comic', 'Credits', 'Dissolves', 'Distortion', 'Elements', 'Keying', 'Light', 'Lights',
  'Looks', 'Lower Thirds', 'Masks', 'Movements', 'Objects', 'Social', 'Solids', 'Stylize',
  'Textures', 'Video', 'Wipes',
]);
const BUILTIN_MOTION_TEMPLATES = new Set([
  '50s TV', 'Bad TV', 'Band', 'Barndoor', 'Basic Lower Third', 'Basic Title', 'Black & White',
  'Bloom', 'Broadcast Safe', 'Camcorder', 'Center', 'Checkerboard', 'Chevron', 'Circle', 'Clock',
  'Clouds', 'Color Solid', 'Comic', 'Counting', 'Cross Blur', 'Cross Dissolve', 'Cross Zoom',
  'Custom', 'Dip to Color', 'Directional', 'Draw Mask', 'Drift', 'Fade', 'Fade to Color',
  'Film Grain', 'Flash', 'Flow', 'Focus', 'Gaussian', 'Glitch', 'Glow', 'Gradient',
  'Graduated Mask', 'Handheld', 'Keyer', 'Letterbox', 'Light Noise', 'Lower Third',
  'Lower Third Bars', 'Luma Keyer', 'Mask', 'Mosaic', 'Noise', 'Page Curl', 'Pan', 'Placeholder',
  'Prism', 'Pull Focus', 'Push', 'Reveal', 'Ripple', 'Scrolling', 'Security', 'Sepia',
  'Shape Mask', 'Shapes', 'Sharpen', 'Simple', 'Slide', 'Sliding', 'Soft Focus', 'Spin',
  'Standard', 'Star', 'Stars', 'Swap', 'Swirl', 'Ticker', 'Timecode', 'Twist', 'Underwater',
  'Vignette', 'Whirlpool', 'Wipe', 'Zoom',
]);
const BUILTIN_MOTION_ROOTS = new Set(['Titles', 'Effects', 'Generators', 'Transitions']);
const stripLocalized = (s) => s.replace(/\.localized$/i, '');
// An effect or template that comes with Final Cut Pro (or a plug-in), by its id; any other is a
// template or custom effect of the owner's own, whose name is class P.
export function builtInEffect(id) {
  if (typeof id !== 'string' || !id) return false;
  if (id === 'FFEffect' || id === 'FFMotionEffect') return false;
  if (['FxPlug:', 'AudioUnit:', 'FF', 'HE'].some((x) => id.startsWith(x)) || id.endsWith('.effectBundle')) return true;
  if (!id.startsWith('.../')) return false;
  const parts = id.slice(4).split('/');
  if (parts.some((p) => !p || p === '.' || p === '..')) return false;
  if (!BUILTIN_MOTION_ROOTS.has(stripLocalized(parts[0]))) return false;
  const leaf = parts[parts.length - 1].replace(/\.(moef|motn|moti|motr|mot)$/i, '');
  if (!BUILTIN_MOTION_TEMPLATES.has(leaf)) return false;
  if (parts.length === 3) return stripLocalized(parts[1]) === leaf;
  if (parts.length === 4) return BUILTIN_MOTION_CATEGORIES.has(stripLocalized(parts[1])) && stripLocalized(parts[2]) === leaf;
  return false;
}

export function realish(p) {
  // resolve as much of the path as exists, like Path.resolve()
  let cur = path.resolve(p); const tail = [];
  for (;;) {
    try { return path.join(fs.realpathSync(cur), ...tail.reverse()); } catch {
      const parent = path.dirname(cur);
      if (parent === cur) return path.resolve(p);
      tail.push(path.basename(cur)); cur = parent;
    }
  }
}
export function isUnder(p, root) {
  const a = realish(p); const r = realish(root);
  return a === r || a.startsWith(r.endsWith(path.sep) ? r : r + path.sep);
}

// ------------------------------------------------------------------ small helpers (fcplib_read)

const isMap = (x) => x instanceof Map;
const get = (m, k, d = null) => (isMap(m) && m.has(k) ? m.get(k) : d);
const isBytes = (x) => x instanceof Uint8Array;
const startsWithBytes = (b, s) => Buffer.from(b.buffer, b.byteOffset, b.byteLength).subarray(0, s.length).toString('latin1') === s;
const hasBytes = (b, s) => Buffer.from(b.buffer, b.byteOffset, b.byteLength).indexOf(s, 0, 'latin1') >= 0;
const UTF8 = new TextDecoder('utf-8', { fatal: false, ignoreBOM: true });

const MAX_OZML_BYTES = 4 * 1024 * 1024;

export function frac(s) {
  if (s === null || s === undefined) return null;
  if (typeof s === 'number' || typeof s === 'boolean' || typeof s === 'bigint') return Fraction.of(s);
  if (typeof s !== 'string') return null;
  const trimmed = s.trim();
  let k = trimmed.length;
  while (k > 0 && trimmed.charCodeAt(k - 1) === 115) k--;
  const t = k === trimmed.length ? trimmed : trimmed.slice(0, k);
  if (!t || t.length > 256) return null;
  let m = /^(-?\d+)\/(\d+)$/.exec(t);
  if (m) return BigInt(m[2]) ? new Fraction(BigInt(m[1]), BigInt(m[2])) : null;
  if (/^-?\d+$/.test(t)) return new Fraction(BigInt(t));
  return null;
}

export function pair(s) {
  if (typeof s !== 'string') return null;
  const t = s.trim();
  if (!t.startsWith('{(') || !t.endsWith(')}')) return null;
  const mid = t.indexOf('),(', 2);
  if (mid < 0) return null;
  const a = t.slice(2, mid);
  const b = t.slice(mid + 3, t.length - 2);
  if (a.includes('\n') || b.includes('\n')) return null;
  return [frac(a), frac(b)];
}

function parsePixelBounds(vp) {
  if (!isMap(vp)) return null;
  const raw = String(get(vp, 'PB') ?? '').trim();
  if (!raw || raw.length > 256) return null;
  const pb = /\{\{\s*-?\d+,\s*-?\d+\},\s*\{(\d+),\s*(\d+)\}\}/.exec(raw);
  return pb ? [Number(pb[1]), Number(pb[2])] : null;
}

export function secs(x, nd = 3) {
  if (x === null || x === undefined) return null;
  return pyRound(x instanceof Fraction ? x.toNumber() : Number(x), nd);
}

const rat = (x) => (x instanceof Fraction ? (x.d === 1n ? `${x.n}s` : `${x.n}/${x.d}s`) : null);

function date(v) {
  if (isMap(v) && v.has('$date') && v.get('$date') !== null) {
    return PyDate.fromAppleSeconds(Number(v.get('$date'))).isoformat('seconds');
  }
  return null;
}

export function ozTime(s) {
  const parts = (s || '').split(/\s+/).filter(Boolean);
  if (parts.length >= 2 && parts[1] !== '0') {
    const a = pyInt(parts[0]); const b = pyInt(parts[1]);
    if (a === null || b === null || b === 0n) return null;
    return new Fraction(a, b);
  }
  return null;
}

export function num(v) {
  const f = pyFloat(v);
  if (f === null) return v ?? null;
  return Number.isFinite(f) ? pyRound(f, 4) : String(v);
}

// Changed parameters and keyframes in an OZML channel blob. Parameter names come from Apple.
export function ozmlParams(data, opts = {}) {
  if (!isBytes(data) || !startsWithBytes(data, '<?xml') || hasBytes(data, '<!ENTITY')) return [];
  if (data.byteLength > MAX_OZML_BYTES) return [{ param: '?', error: 'unparsed' }];
  let root;
  try {
    root = parseXml(UTF8.decode(data).replaceAll('<!DOCTYPE ozxmlscene>', ''));
  } catch (e) {
    if (e instanceof XmlError || e instanceof RangeError) return [{ param: '?', error: 'unparsed' }];
    throw e;
  }
  const out = [];
  const walk = (el, trail) => {
    for (const p of findall(el, 'parameter')) {
      const name = or(or(attr(p, 'name'), attr(p, 'id')), '?');
      const pth = [...trail, name];
      const c = find(p, 'curve');
      if (c !== null && !IGNORE_PARAMS.has(name)) {
        const kps = findall(c, 'keypoint');
        if (kps.length) {
          const ent = {
            param: pth.join('/'), keyframes: kps.length,
            times: kps.slice(0, 12).map((k) => secs(ozTime(findtext(k, 'time')))),
            values: kps.slice(0, 12).map((k) => num(findtext(k, 'value'))),
          };
          if (opts.interp) ent.interpolation = kps.slice(0, 12).map((k) => { const v = pyInt(attr(k, 'interpolation') ?? ''); return v === null ? null : Number(v); });
          out.push(ent);
        } else if (attr(c, 'value') !== null && attr(c, 'value') !== attr(c, 'default')) {
          out.push({ param: pth.join('/'), value: num(attr(c, 'value')) });
        }
      }
      walk(p, pth);
    }
  };
  walk(root, []);
  return out;
}

// ------------------------------------------------------------------ store

export class Store {
  constructor(file) {
    this.path = file;
    const st = fs.lstatSync(file);
    if (st.isSymbolicLink() || !st.isFile()) throw new Error('refusing: library database must be a regular file, not a symbolic link');
    if (isUnder(file, MOVIES)) throw new Error('refusing: pass a folder of copies outside ~/Movies (copy the library first)');
    const url = new URL(`${pathToFileURL(file).href}?mode=ro&immutable=1`);
    const db = new DatabaseSync(url, { readOnly: true });
    try {
      const bad = db.prepare("SELECT type FROM sqlite_master WHERE type IN ('view', 'trigger') LIMIT 1").get();
      if (bad) throw new Error(`library database contains a ${bad.type}, which Final Cut Pro databases do not use`);
      const vtab = db.prepare("SELECT 1 FROM pragma_table_list WHERE type = 'virtual' LIMIT 1").get();
      if (vtab) throw new Error('library database contains a virtual table, which Final Cut Pro databases do not use');
      const gen = db.prepare("SELECT 1 FROM pragma_table_list tl JOIN pragma_table_xinfo(tl.name) ti WHERE tl.type = 'table' AND ti.hidden IN (2, 3) LIMIT 1").get();
      if (gen) throw new Error('library database contains a generated column, which Final Cut Pro databases do not use');
      this.quickCheck = Object.values(db.prepare('pragma quick_check').get())[0];
      this.rows = new Map();
      for (const r of db.prepare('select Z_PK, ZTYPE, ZNAME, ZIDENTIFIER, ZMETADATA from ZCOLLECTION').all()) {
        this.rows.set(r.Z_PK, [r.ZTYPE, r.ZNAME, r.ZIDENTIFIER, r.ZMETADATA]);
      }
      this.blobs = new Map();
      for (const r of db.prepare('select Z_PK, ZDICTIONARYDATA from ZCOLLECTIONMD').all()) this.blobs.set(r.Z_PK, r.ZDICTIONARYDATA);
      this.kids = new Map();
      for (const r of db.prepare('select Z_3PARENTCOLLECTIONS p, Z_3CHILDCOLLECTIONS c from Z_3CHILDCOLLECTIONS').all()) {
        if (!this.kids.has(r.p)) this.kids.set(r.p, []);
        this.kids.get(r.p).push(r.c);
      }
      const meta = db.prepare('select Z_UUID from Z_METADATA').get();
      this.storeUUID = meta ? meta.Z_UUID : null;
      this.catalog = new Map();
      const row = db.prepare('select ZDICTIONARYDATA from ZCATALOGROOTMD').get();
      if (row) {
        try { this.catalog = or(nskaDecode(row.ZDICTIONARYDATA), new Map()); } catch (e) {
          if (e instanceof NskaError || e?.limit) throw e;
          this.catalog = new Map();
        }
      }
    } finally {
      db.close();
    }
    this._meta = new Map();
  }
  row(pk) {
    const r = this.rows.get(pk);
    if (!r) throw new Error(`missing collection row ${pk}`);
    return r;
  }
  type(pk) { return this.row(pk)[0]; }
  ident(pk) { return this.row(pk)[2]; }
  meta(pk) {
    if (!this._meta.has(pk)) {
      const md = this.row(pk)[3];
      let m = new Map();
      if (this.blobs.has(md)) {
        try { const b = this.blobs.get(md); m = isBytes(b) ? nskaDecode(b) : new Map(); } catch (e) {
          if (e instanceof NskaError || e?.limit) throw e;
          m = new Map();
        }
      }
      this._meta.set(pk, isMap(m) ? m : new Map());
    }
    return this._meta.get(pk);
  }
  rel(pk, name) {
    const out = [];
    const seen = new Set();
    for (const c of this.kids.get(pk) || []) {
      const [typ, rel] = this.row(c);
      if (rel !== name) continue;
      const targets = [...new Set(this.kids.get(c) || [])];
      if (typ === 'NSArray') {
        const order = or(get(this.meta(c), '$order'), []);
        const pos = new Map();
        (Array.isArray(order) ? order : [...order]).forEach((u, i) => { if (!pos.has(u)) pos.set(u, i); });
        const key = (t) => { const id = this.row(t)[2]; return pos.has(id) ? pos.get(id) : 1 << 30; };
        targets.sort((a, b) => key(a) - key(b));
      }
      for (const t of targets) {
        if (!seen.has(t)) { seen.add(t); out.push(t); }
      }
    }
    return out;
  }
  one(pk, name) { const r = this.rel(pk, name); return r.length ? r[0] : null; }
  ofType(typ) { const out = []; for (const [pk, r] of this.rows) if (r[0] === typ) out.push(pk); return out; }
}

// ------------------------------------------------------------------ naming

export class Names {
  constructor(keep) { this.keep = keep; this.counters = new Counter(); this.seen = new Map(); }
  name(kind, key, real) {
    if (this.keep) return real;
    const k = `${kind}\u0000${key === null || key === undefined ? 'N' : `${typeof key}:${String(key)}`}`;
    if (!this.seen.has(k)) { this.counters.add(kind); this.seen.set(k, `${kind}-${this.counters.get(kind)}`); }
    return this.seen.get(k);
  }
}

// ------------------------------------------------------------------ library reader

function loadPlist(p) {
  let fd;
  try {
    fd = fs.openSync(p, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
    const st = fs.fstatSync(fd);
    if (!st.isFile()) return new Map();
    if (st.size > MAX_PLIST_BYTES) throw Object.assign(new PlistError(`plist exceeds the ${MAX_PLIST_BYTES} byte limit`), { limit: true });
    return parsePlist(fs.readFileSync(fd));
  } catch (e) {
    if (e?.limit) throw e;
    if (e instanceof PlistError || e instanceof XmlError || e.code) return new Map();
    if (e instanceof TypeError || e instanceof RangeError) return new Map();
    throw e;
  } finally {
    if (fd !== undefined) try { fs.closeSync(fd); } catch { /* ignore */ }
  }
}

function roleTable(blob, names) {
  const table = new Map(); const listing = [];
  if (!isBytes(blob)) return [table, listing];
  let roles;
  try { roles = nskaDecode(blob); } catch (e) {
    if (e instanceof NskaError || e?.limit) throw e;
    return [table, listing];
  }
  if (isMap(roles)) roles = or(roles.get('mainRoles'), [...roles.values()]);
  for (const r of (truthy(roles) ? (typeof roles === 'string' ? [...roles] : roles) : [])) {
    if (!isMap(r)) continue;
    const main = or(get(r, 'name'), '?');
    const mainLabel = (STANDARD_ROLES.has(main) || names.keep) ? main : names.name('role', get(r, 'uuid'), main);
    table.set(get(r, 'uuid'), mainLabel);
    const subs = [];
    for (const s of or(get(r, 'subRoles'), [])) {
      if (!isMap(s)) continue;
      let label;
      if (truthy(get(s, 'isSystemGeneratedSubRole')) || !truthy(get(s, 'name'))) label = mainLabel;
      else label = `${pyStr(mainLabel)}.${pyStr(names.keep ? s.get('name') : names.name('subrole', get(s, 'uuid'), s.get('name')))}`;
      table.set(get(s, 'uuid'), label);
      subs.push(label);
    }
    listing.push({ role: mainLabel, subroles: subs.length, subrole_labels: subs });
  }
  return [table, listing];
}

function lenPy(x) {
  if (x === null || x === undefined) return 0;
  if (typeof x === 'string') return pyLen(x);
  if (isMap(x)) return x.size;
  return x.length ?? 0;
}

const strId = (v) => (typeof v === 'string' && v.length > 0 ? v : null);

function firstKey(map, keys) {
  if (!isMap(map)) return null;
  for (const k of keys) {
    const v = strId(get(map, k));
    if (v) return v;
  }
  const sub = get(map, 'metadata');
  if (isMap(sub)) {
    for (const k of keys) {
      const v = strId(get(sub, k));
      if (v) return v;
    }
  }
  return null;
}

function isEnabledMap(m) {
  if (!isMap(m)) return true;
  if (eqNum(get(m, 'playEnable'), 0)) return false;
  if (get(m, 'enabled') === false || eqNum(get(m, 'enabled'), 0)) return false;
  return true;
}

function collectAudioAngles(v, out, depth = 0) {
  if (depth > 4) return;
  const s = strId(v);
  if (s) { out.push(s); return; }
  if (Array.isArray(v) || v instanceof Set) {
    for (const el of v) collectAudioAngles(el, out, depth + 1);
    return;
  }
  if (isMap(v)) {
    if (!isEnabledMap(v)) return;
    const hit = firstKey(v, AUDIO_COMPONENT_ANGLE_KEYS);
    if (hit) { out.push(hit); return; }
    for (const val of v.values()) {
      if (isMap(val) || Array.isArray(val) || val instanceof Set) collectAudioAngles(val, out, depth + 1);
    }
  }
}

function sequenceKind(rst, rpk, prim) {
  const sm = rst.meta(rpk);
  const pt = prim ? rst.type(prim) : null;
  const pm = prim ? rst.meta(prim) : new Map();
  if (
    pt === 'FFAnchoredStack'
    || truthy(get(pm, 'isMultiCamClip'))
    || truthy(get(sm, 'isMultiCamClip'))
    || (prim !== null && rst.rel(prim, 'multiCamItems').length > 0)
    || (prim !== null && rst.rel(prim, 'containedItems').some((c) => rst.type(c) === 'FFAnchoredAngle'))
  ) return 'multicam';
  if (
    truthy(get(pm, 'isSyncronized'))
    || truthy(get(sm, 'isSyncronized'))
    || truthy(get(pm, 'isSynchronized'))
    || truthy(get(sm, 'isSynchronized'))
  ) return 'sync';
  if (truthy(get(pm, 'isCompoundClip')) || truthy(get(sm, 'isCompoundClip'))) return 'compound';
  if (truthy(get(pm, 'isProject')) || truthy(get(sm, 'isProject'))) return 'project';
  return 'sequence';
}

function extractMulticamAngles(st, pk, isMulticamRef) {
  const m = st.meta(pk);
  let videoAngle = firstKey(m, EXPLICIT_VIDEO_ANGLE_KEYS);
  const audioAngles = [];
  let hasHint = !!videoAngle;
  const pullExplicitAudio = (map) => {
    if (!isMap(map)) return;
    for (const k of EXPLICIT_AUDIO_SINGLE_KEYS) {
      const v = firstKey(map, [k]);
      if (v) { audioAngles.push(v); hasHint = true; }
    }
    for (const k of EXPLICIT_AUDIO_LIST_KEYS) {
      if (map.has(k)) { collectAudioAngles(map.get(k), audioAngles); hasHint = true; }
      const sub = get(map, 'metadata');
      if (isMap(sub) && sub.has(k)) { collectAudioAngles(sub.get(k), audioAngles); hasHint = true; }
    }
  };
  pullExplicitAudio(m);
  for (const med of st.rel(pk, 'media')) {
    const mm = st.meta(med);
    if (!isEnabledMap(mm)) continue;
    if (!videoAngle) { const v = firstKey(mm, EXPLICIT_VIDEO_ANGLE_KEYS); if (v) { videoAngle = v; hasHint = true; } }
    pullExplicitAudio(mm);
  }
  const seenComp = new Set();
  const visitAudioSource = (c) => {
    if (seenComp.has(c)) return;
    seenComp.add(c);
    const cm = st.meta(c);
    if (!isEnabledMap(cm)) return;
    hasHint = true;
    const hit = firstKey(cm, AUDIO_COMPONENT_ANGLE_KEYS);
    if (hit) { audioAngles.push(hit); return; }
    for (const med of st.rel(c, 'media')) {
      const mm = st.meta(med);
      if (!isEnabledMap(mm)) continue;
      const mh = firstKey(mm, AUDIO_COMPONENT_ANGLE_KEYS);
      if (mh) audioAngles.push(mh);
    }
  };
  for (const relName of ['activeAudioComponentSources', 'audioComponentSources']) {
    for (const c of st.rel(pk, relName)) visitAudioSource(c);
  }
  for (const c of st.rel(pk, 'anchoredItems')) {
    if (AUDIO_SOURCE_TYPES.has(st.type(c))) visitAudioSource(c);
  }
  for (const c of st.rel(pk, 'containedItems')) {
    const ct = st.type(c);
    const cm = st.meta(c);
    if (AUDIO_SOURCE_TYPES.has(ct)) { visitAudioSource(c); continue; }
    if (ct !== 'FFAnchoredMediaComponent') continue;
    if (isEnabledMap(cm)) {
      if (!videoAngle) { const v = firstKey(cm, EXPLICIT_VIDEO_ANGLE_KEYS); if (v) { videoAngle = v; hasHint = true; } }
      pullExplicitAudio(cm);
      for (const med of st.rel(c, 'media')) {
        const mm = st.meta(med);
        if (!isEnabledMap(mm)) continue;
        if (!videoAngle) { const v = firstKey(mm, EXPLICIT_VIDEO_ANGLE_KEYS); if (v) { videoAngle = v; hasHint = true; } }
        pullExplicitAudio(mm);
      }
      if (isMulticamRef) {
        const psk = String(get(cm, 'providerSourceKey') ?? '').toLowerCase();
        const isAudioComp = psk.includes('audio') || psk === 'a' || (cm.has('anchoredLane') && Number(cm.get('anchoredLane')) < 0);
        const gid = firstKey(cm, GENERIC_ANGLE_KEYS);
        if (gid) {
          if (isAudioComp) audioAngles.push(gid);
          else if (!videoAngle) videoAngle = gid;
        }
      }
    }
    for (const a of st.rel(c, 'anchoredItems')) {
      const at = st.type(a);
      if (AUDIO_SOURCE_TYPES.has(at)) { visitAudioSource(a); continue; }
      if (at === 'FFAnchoredMediaComponent') {
        const am = st.meta(a);
        if (isEnabledMap(am)) {
          pullExplicitAudio(am);
          for (const med of st.rel(a, 'media')) {
            const mm = st.meta(med);
            if (isEnabledMap(mm)) pullExplicitAudio(mm);
          }
          if (isMulticamRef) {
            const gid = firstKey(am, GENERIC_ANGLE_KEYS);
            if (gid) audioAngles.push(gid);
          }
        }
      }
    }
  }
  if (!isMulticamRef && !hasHint) return { videoAngle: null, audioAngles: [] };
  if (!videoAngle && isMulticamRef) {
    videoAngle = firstKey(m, GENERIC_ANGLE_KEYS);
    if (!videoAngle) {
      for (const med of st.rel(pk, 'media')) {
        videoAngle = firstKey(st.meta(med), GENERIC_ANGLE_KEYS);
        if (videoAngle) break;
      }
    }
  }
  return { videoAngle, audioAngles: [...new Set(audioAngles)] };
}

export class Library {
  constructor(folder, opts = {}) {
    this.folder = path.resolve(folder);
    this.keep = !!opts.keepNames;
    this.names = opts.names || new Names(this.keep);
    this._privateNames = new Names(false);
    this.brief = !!opts.brief;
    this.compat = !!opts.compat;
    this.textKey = opts.textDigestKey || null;
    this.maxItems = opts.maxItems ?? MAX_ITEMS;
    this._itemCount = 0;
    this._visitedPlaced = new Set();
    this._visitedStorylines = new Set();
    this.stores = new Map();
    this.assets = new Map();
    this.assetLabel = new Map();
    this.sequences = new Map();
    this.references = new Map();
    this._refStack = new Set();
    this._inlineStack = new Set();
    this._refDepth = 0;
    this.notes = [];
  }

  inside(rel) {
    const p = path.resolve(this.folder, rel);
    if (!p.startsWith(this.folder + path.sep)) return null;
    const parts = path.relative(this.folder, p).split(path.sep);
    let cur = this.folder;
    for (const part of parts) {
      cur = path.join(cur, part);
      let st;
      try { st = fs.lstatSync(cur); } catch (e) { if (e.code === 'ENOENT') return p; throw e; }
      if (st.isSymbolicLink()) throw new Error('refusing: library path is a symbolic link');
    }
    return p;
  }

  store(rel) {
    if (!this.stores.has(rel)) {
      const p = this.inside(rel);
      if (!p) throw new Error('a database path points outside the copy folder');
      this.stores.set(rel, new Store(p));
    }
    return this.stores.get(rel);
  }

  // ---- library level
  read() {
    const out = { reader: { name: 'fcplib_read', version: VERSION, mode: this.keep ? 'names' : 'redacted', read_at: localIso() } };
    if (!this.compat) { out.reader.port = `fcp-connector ${PORT_VERSION}`; out.reader.extended = true; }
    const cv = loadPlist(path.join(this.folder, 'CurrentVersion.plist'));
    const settings = loadPlist(path.join(this.folder, 'Settings.plist'));
    const backup = loadPlist(path.join(this.folder, '__BackupInfo.plist'));
    const bd = get(backup, 'backupDate');
    out.library = {
      catalogVersion: get(cv, 'catalogVersion'),
      catalogVersionBase: get(cv, 'catalogVersionBase'),
      libraryID: get(settings, 'libraryID'),
      isAutomaticBackup: truthy(backup),
      backupDate: bd instanceof PyDate ? bd.isoformat() : null,
    };
    const lib = this.store('CurrentVersion.flexolibrary');
    out.library.storeUUID = lib.storeUUID;
    out.library.catalogClientVersion = get(lib.catalog, '$catalogClientVersion');
    const libPk = lib.ofType('FFLibrary')[0] ?? null;
    const lm = libPk ? lib.meta(libPk) : new Map();
    const [roles, roleListing] = roleTable(get(lm, 'roleSetData'), this.names);
    this.roles = roles;
    out.library.colorProcessingMode = get(lm, 'colorProcessingMode');
    out.library.roles = roleListing;
    out.library.smartCollections = lib.ofType('FFMediaEventSmartCollection').length;
    out.library.quickCheck = lib.quickCheck;

    const events = [];
    for (const evPk of lib.ofType('FFEventRecord')) {
      const em = lib.meta(evPk);
      const projects = [];
      for (const sqPk of lib.rel(evPk, 'childItems')) {
        const sm = lib.meta(sqPk);
        projects.push({ id: get(or(get(sm, 'metadata'), new Map()), 'FFLibraryItem.identifier'), folder: get(sm, 'relativePath') });
      }
      events.push({ id: get(or(get(em, 'metadata'), new Map()), 'FFLibraryItem.identifier'), folder: get(em, 'relativePath'), projects });
    }
    // read every event database first so assets and compound clips resolve across events
    const pairs = [];
    for (const ev of events) {
      const rel = truthy(ev.folder) ? `${ev.folder}/CurrentVersion.fcpevent` : null;
      const p = rel && this.inside(rel);
      if (!p || !fs.existsSync(p)) { this.notes.push('event database missing in copy'); continue; }
      pairs.push([ev, this.readEvent(ev)]);
    }
    const outProjects = [];
    for (const [ev, oev] of pairs) {
      for (const pr of ev.projects) {
        const rel = `${ev.folder}/${pr.folder ?? ''}/CurrentVersion.fcpevent`;
        const p = this.inside(rel);
        if (!truthy(pr.folder) || !p || !fs.existsSync(p)) { this.notes.push('project database missing in copy'); continue; }
        const proj = this.readProject(`${ev.folder}/${pr.folder}/CurrentVersion.fcpevent`, pr.id, oev.name);
        outProjects.push(proj);
        oev.projects.push(proj.name);
      }
    }
    out.events = pairs.map(([, oev]) => oev);
    out.projects = outProjects;
    if (!this.compat && this.references.size) out.references = [...this.references.values()];
    const assets = [...this.assets.values()];
    if (!this.keep) assets.sort((a, b) => Number(String(a.ref).split('-')[1]) - Number(String(b.ref).split('-')[1]));
    out.assets = assets;
    out.notes = sortedStrings(new Set(this.notes));
    return out;
  }

  // ---- events
  labelAsset(uid, real = null) {
    if (!this.assetLabel.has(uid)) {
      this.assetLabel.set(uid, !this.names.keep ? this.names.name('asset', uid, or(real, uid)) : or(real, uid));
    }
    return this.assetLabel.get(uid);
  }

  readEvent(ev) {
    const st = this.store(`${ev.folder}/CurrentVersion.fcpevent`);
    const ep = st.ofType('FFMediaEventProject')[0] ?? null;
    const em = ep ? st.meta(ep) : new Map();
    const name = this.names.name('event', ev.id, get(em, 'displayName'));
    const uttypes = new Counter(); const rates = new Counter();
    let total = new Fraction(0n);
    for (const a of st.ofType('FFAsset')) {
      const m = st.meta(a);
      const uid = get(m, 'mediaIdentifier');
      const mr = pair(get(m, 'mediaRange'));
      const dur = mr ? mr[1] : null;
      if (truthy(dur)) total = total.add(dur);
      const fd = frac(get(m, 'timecodeFrameDuration'));
      const rate = truthy(fd) ? pyRound(new Fraction(1n).div(fd).toNumber(), 3) : null;
      uttypes.add(get(m, 'uttype'));
      if (truthy(get(m, 'hasVideo'))) rates.add(rate === null ? 'None' : pyFloatRepr(rate));
      const vf = get(m, 'videoFormatName');
      this.assets.set(uid, {
        ref: this.labelAsset(uid, get(m, 'displayName')),
        uid,
        event: name,
        uttype: get(m, 'uttype'),
        duration: secs(dur),
        fps: rate,
        video: truthy(get(m, 'hasVideo')),
        audio: truthy(get(m, 'hasAudio')),
        audioRate: get(m, 'audioSampleRate'),
        audioChannels: get(m, 'audioChannelCount'),
        rotation: get(m, 'rotationDegrees'),
        format: typeof vf === 'string' && vf.startsWith('FF') ? vf : null,
      });
      // extended: the asset's own time starts at its start timecode, not at zero (a camera
      // clip can start at 24017.785 s), and clip in-points are on that time line
      if (!this.compat && mr) Object.assign(this.assets.get(uid), { startR: rat(mr[0]), durationR: rat(mr[1]) });
    }
    const marks = new Counter(); const analysis = new Counter();
    for (const typ of ['FFAnchoredFavoriteMarker', 'FFAnchoredKeywordMarker', 'FFAnchoredAnalysisKeywordMarker', 'FFAnchoredSelectionMarker', 'FFAnchoredCaption']) {
      for (const pk of st.ofType(typ)) {
        const m = st.meta(pk);
        if (typ === 'FFAnchoredFavoriteMarker') marks.add(`rating:${pyStr(get(or(get(m, 'metadata'), new Map()), 'category'))}`);
        else if (typ === 'FFAnchoredAnalysisKeywordMarker') {
          marks.add('analysisKeywordRanges');
          for (const k of or(get(or(get(m, 'metadata'), new Map()), 'keywords'), [])) analysis.add(k);
        } else if (typ === 'FFAnchoredKeywordMarker') marks.add('keywordRanges');
        else if (typ === 'FFAnchoredSelectionMarker') marks.add('savedRangeSelections');
        else marks.add('captions');
      }
    }
    const clips = new Counter();
    for (const pk of st.ofType('FFAnchoredSequence')) {
      const m = st.meta(pk);
      if (truthy(get(m, 'mediaIdentifier'))) this.sequences.set(m.get('mediaIdentifier'), [st, pk]);
      const prim = st.one(pk, 'primaryObject');
      if (prim === null) continue;
      const pt = st.type(prim); const pm = st.meta(prim);
      if (pt === 'FFAnchoredClip') clips.add('referenceClips');
      else if (truthy(get(pm, 'isCompoundClip'))) clips.add('compoundClips');
      else if (truthy(get(pm, 'isProject'))) clips.add('projectStubs');
      else clips.add('browserClips');
    }
    const info = or(get(em, 'eventInfo'), new Map());
    return {
      id: ev.id, storeUUID: st.storeUUID, name,
      assets: uttypes.values().reduce((a, b) => a + b, 0),
      assetTypes: dictFrom(uttypes.mostCommon()),
      videoFrameRates: dictFrom(rates.mostCommon()),
      mediaDuration: secs(total, 1),
      clips: dictFrom(clips.entries()),
      ratingsKeywordsRanges: dictFrom(marks.entries()),
      analysisKeywords: dictFrom(analysis.mostCommon()),
      effectsReferenced: lenPy(or(get(em, 'effectReferences'), [])),
      modDate: date(get(em, 'modDate')),
      countOfClipsFromEventInfo: isMap(info) ? get(info, 'countOfClips') : null,
      quickCheck: st.quickCheck,
      projects: [],
    };
  }

  // ---- projects
  readProject(rel, recordId, eventName) {
    const st = this.store(rel);
    const ep = st.ofType('FFMediaEventProject')[0] ?? null;
    const em = ep ? st.meta(ep) : new Map();
    const seqPks = st.ofType('FFAnchoredSequence');
    const seq = seqPks.find((p) => st.one(p, 'primaryObject')) ?? (seqPks.length ? seqPks[0] : null);
    const sm = seq ? st.meta(seq) : new Map();
    const infoPk = seq ? st.one(seq, 'sequenceInfo') : null;
    const im = infoPk ? st.meta(infoPk) : new Map();
    const mr = pair(get(im, 'mediaRange'));
    const fd = frac(get(im, 'timecodeFrameDuration'));
    this.fd = fd;
    const name = this.names.name('project', recordId, or(get(sm, 'displayName'), get(em, 'displayName')));
    this.stats = new Counter(); this.lanes = new Counter();
    this.effectsUsed = new Map(); this.markers = []; this.assetsUsed = new Set();
    const spinePk = seq ? st.one(seq, 'primaryObject') : null;
    const seqUID = get(sm, 'mediaIdentifier');
    let timeline = []; let spineEnd = null;
    if (spinePk) {
      const spm = st.meta(spinePk);
      const origin = or(frac(get(spm, 'unclippedStart')), new Fraction(0n));
      if (!this.compat && truthy(seqUID)) this._refStack.add(seqUID);
      try {
        [timeline, spineEnd] = this.storyline(st, spinePk, origin, new Fraction(0n), 0);
      } finally {
        if (!this.compat && truthy(seqUID)) this._refStack.delete(seqUID);
      }
    }
    const vp = get(im, 'videoProps');
    const lanes = this.lanes.entries().sort((a, b) => a[0] - b[0]);
    const proj = {
      id: recordId,
      storeUUID: st.storeUUID,
      sequenceUID: get(sm, 'mediaIdentifier'),
      name,
      event: eventName,
      format: or(get(im, 'videoFormatKey'), isMap(vp) ? get(vp, 'FFVideoFormat.name') : null),
      fps: truthy(fd) ? pyRound(new Fraction(1n).div(fd).toNumber(), 3) : null,
      frameDuration: truthy(fd) ? `${fd.n}/${fd.d}s` : null,
      audioRate: or(get(im, 'audioSampleRate'), get(sm, 'audioSampleRate')),
      duration: mr ? secs(mr[1]) : null,
      durationTC: mr ? this.tc(mr[1]) : null,
      spineSum: secs(spineEnd),
      modDate: date(get(sm, 'modDate')),
      quickCheck: st.quickCheck,
      stats: dictFrom(this.stats.entries()),
      lanes: dictFrom(lanes.map(([k, v]) => [pyStr(k), v])),
      assetsUsed: this.assetsUsed.size,
      effectsUsed: [...this.effectsUsed.values()].sort((a, b) => b.count - a.count).map((e) => ({
        ...e, paramsChanged: dictFrom(e.paramsChanged.entries()), keyframedParams: dictFrom(e.keyframedParams.entries()),
      })),
      markers: !this.brief ? this.markers : dictFrom(this.markers.reduce((c, m) => c.add(m.kind), new Counter()).entries()),
    };
    if (!this.compat) {
      if (mr) proj.durationR = rat(mr[1]);
      // a custom format keeps its pixel bounds as "{{0, 0}, {w, h}}"
      const pb = parsePixelBounds(vp);
      const named = /(\d{3,4})p/.exec(String(proj.format ?? ''));
      proj.frameSize = pb ?? (named ? [null, Number(named[1])] : null);
    }
    // self check: the stored sequence duration against the latest end of anything placed
    const ends = [0.0];
    const walk = (items) => {
      for (const x of items) {
        const s = or('start' in x ? x.start : x.at ?? null, 0);
        if (x.kind !== 'transition') ends.push(s + or(x.duration, 0));
        walk(x.connected || []);
        walk(x.items || []);
      }
    };
    walk(timeline);
    const stored = mr ? secs(mr[1]) : null;
    const maxEnd = ends.reduce((a, b) => (b > a ? b : a), -Infinity);
    proj.timingCheck = {
      storedDuration: stored, computedEnd: pyRound(maxEnd, 3),
      match: stored !== null && Math.abs(stored - maxEnd) < 0.002,
      startsWithTransition: timeline.length > 0 && timeline[0].kind === 'transition',
    };
    if (!this.brief) proj.timeline = timeline;
    return proj;
  }

  tc(t) {
    if (t === null || t === undefined || !truthy(this.fd)) return null;
    const fps = new Fraction(1n).div(this.fd).roundEven();
    const T = Fraction.of(t);
    const sign = T.lt(0n) ? '-' : '';
    const frames = T.abs().div(this.fd).add(new Fraction(1n, 1000n)).floor();
    const p = (x) => String(x).padStart(2, '0');
    const f = frames % fps; let s = frames / fps;
    const m0 = s / 60n; s %= 60n; const h = m0 / 60n; const m = m0 % 60n;
    return `${sign}${p(h)}:${p(m)}:${p(s)}:${p(f)}`;
  }

  noteEffect(ent, intrinsic) {
    const key = `${ent.class}\u0000${ent.id}`;
    if (!this.effectsUsed.has(key)) {
      this.effectsUsed.set(key, { id: ent.id, uid: ent.uid ?? null, class: ent.class, name: ent.name, type: ent.type, intrinsic, count: 0, paramsChanged: new Counter(), keyframedParams: new Counter() });
    }
    const e = this.effectsUsed.get(key);
    e.count += 1;
    for (const p of ent.params) if (p.param != null) ('keyframes' in p ? e.keyframedParams : e.paramsChanged).add(p.param);
  }

  // one effect object: id, name, type, stored parameters (and, unless compat, Motion-template numbers)
  effectEntry(st, pk) {
    const m = st.meta(pk);
    const rawEid = get(m, 'effectID');
    const eid = or(rawEid, st.type(pk));
    const isBuiltIn = builtInEffect(rawEid);
    let rawShort = typeof eid === 'string' ? eid.split('/').pop() : pyStr(eid);
    rawShort = rawShort.replace(/\.(moef|motn|moti|motr|mot)$/i, '');
    const isTemplateFile = typeof rawEid === 'string' && /\.(moef|motn|moti|motr|mot)$/i.test(rawEid);
    const kindTag = isTemplateFile || st.type(pk) === 'FFMotionEffect' ? 'template' : 'effect';
    const placeholder = this._privateNames.name(kindTag, or(rawEid, st.ident(pk), pk), rawShort);
    const short = isBuiltIn ? rawShort : (this.keep ? rawShort : placeholder);
    const rawName = get(m, 'displayName');
    const name = isBuiltIn ? rawName : (this.keep ? rawName : null);
    let params = ozmlParams(get(m, 'channelData'), { interp: !this.compat });
    for (const inner of st.rel(pk, 'innerCorrection')) params = params.concat(ozmlParams(get(st.meta(inner), 'channelData'), { interp: !this.compat }));
    if (!isBuiltIn && !this.keep) params = params.map((p) => (p.error ? p : { ...p, param: null }));
    const parts = [];
    for (const part of st.rel(pk, 'effectBundleParts')) {
      for (const e of st.rel(part, 'effects')) {
        const pid = get(st.meta(e), 'effectID');
        parts.push(this.keep || builtInEffect(pid) ? pid : 'user-template');
      }
    }
    const ent = { class: st.type(pk), id: short, name, type: get(m, 'effectType'), params };
    if (typeof eid === 'string' && (this.keep || isBuiltIn)) ent.uid = eid;
    else ent.uid = 'user-template';
    Object.defineProperty(ent, '_own', { value: !isBuiltIn, enumerable: false });
    Object.defineProperty(ent, '_ref', { value: placeholder, enumerable: false });
    if (parts.length) ent.parts = parts;
    if (st.type(pk) === 'FFMotionEffect') {
      const vals = st.rel(pk, 'effectValues');
      ent.valueCount = vals.length;
      if (!this.compat) ent._values = this.motionValues(st, vals, !isBuiltIn);
      if (this.textKey) ent._digest = textDigest(this.textKey, st, vals);
    }
    Object.defineProperty(ent, '_oid', { value: st.ident(pk), enumerable: false });
    return ent;
  }

  // Motion-template parameter numbers from FFMotionEffectValue rows. Only <parameter><curve> numbers
  // are read; text, fonts and scene nodes are never parsed into the output. A user's own template
  // can carry its own parameter names, so those are dropped unless --names.
  motionValues(st, valuePks, userTemplate) {
    const out = [];
    for (const v of valuePks) {
      const vm = st.meta(v);
      const key = get(vm, 'key');
      for (const p of ozmlParams(get(vm, 'data'), { interp: true })) {
        if (p.error) continue;
        const nums = 'keyframes' in p ? p.values : [p.value];
        if (!nums.every((x) => typeof x === 'number')) continue;
        const ent = { ...p };
        if (userTemplate && !this.keep) ent.param = null;
        if (typeof key === 'string' && /^[0-9/]+$/.test(key)) ent.key = key;
        out.push(ent);
      }
    }
    return out;
  }

  customEffect(st, ownerPk) {
    for (const relname of ['effectStack', 'videoEffects', 'audioEffects']) {
      for (const s of st.rel(ownerPk, relname)) {
        const ce = st.rel(s, 'customEffect');
        if (ce.length) return ce[0];
      }
    }
    return null;
  }

  stackEffects(st, stackPk) {
    const user = []; const intrinsic = []; let volume = null;
    for (const e of st.rel(stackPk, 'effects')) user.push(this.effectEntry(st, e));
    for (const e of st.rel(stackPk, 'intrinsicEffects')) {
      const ent = this.effectEntry(st, e);
      ent.params = ent.params.filter((p) => !['Rate Conform/', 'Rate Conform'].includes(p.param));
      if (ent.params.length) intrinsic.push(ent);
    }
    const acd = get(st.meta(stackPk), 'audioChannelsData');
    if (isMap(acd) && get(acd, 'audioLevelChannelData') !== null) {
      for (const p of ozmlParams(acd.get('audioLevelChannelData'), { interp: !this.compat })) {
        if (String(p.param ?? '').endsWith('Volume')) {
          if ('keyframes' in p) volume = this.compat ? { keyframes: p.keyframes } : { keyframes: p.keyframes, times: p.times, values: p.values };
          else if (p.value !== null && p.value !== undefined && typeof p.value === 'number') {
            const v = p.value;
            volume = { db: v > 0 ? pyRound(20 * Math.log10(v), 2) : '-inf' };
          }
        }
      }
    }
    const fades = !this.compat && isMap(acd) ? audioFades(get(acd, 'audioLevelChannelData')) : null;
    return [user, intrinsic, volume, fades];
  }

  // components, assets, roles, effects and volume of one timeline item (not its connected items)
  clipDetails(st, pk, item) {
    let stacks = [];
    for (const relname of ['videoEffects', 'audioEffects', 'effectStack']) stacks.push(...st.rel(pk, relname));
    const comps = st.type(pk) === 'FFAnchoredCollection' && !truthy(get(st.meta(pk), 'isSpine')) ? st.rel(pk, 'containedItems') : [];
    const roles = []; const kinds = []; const assets = [];
    const todo = [pk, ...comps]; const seen = new Set();
    while (todo.length) {
      const c = todo.shift();
      if (seen.has(c)) continue;
      seen.add(c);
      const cm = st.meta(c);
      const ct = st.type(c);
      if (ct === 'FFAnchoredMediaComponent' || ct === 'FFAnchoredGeneratorComponent') {
        if (truthy(get(cm, 'roleUID'))) roles.push(this.roles.has(cm.get('roleUID')) ? this.roles.get(cm.get('roleUID')) : 'unknown-role');
        if (truthy(get(cm, 'providerSourceKey'))) kinds.push(cm.get('providerSourceKey'));
        for (const relname of ['effectStack', 'videoEffects', 'audioEffects']) stacks.push(...st.rel(c, relname));
        for (const med of st.rel(c, 'media')) {
          const mm = st.meta(med);
          if (st.type(med) === 'FFAssetRef' && truthy(get(mm, 'mediaIdentifier'))) assets.push(mm.get('mediaIdentifier'));
          else if (st.type(med) === 'FFClipRef' && truthy(get(mm, 'mediaIdentifier'))) item.ref = mm.get('mediaIdentifier');
        }
        // audio components anchored to the video component belong to the same clip
        for (const a of st.rel(c, 'anchoredItems')) if (st.type(a) === 'FFAnchoredMediaComponent') todo.push(a);
      }
    }
    if (st.type(pk) === 'FFAnchoredClip') {
      for (const med of st.rel(pk, 'media')) {
        const mm = st.meta(med);
        if (truthy(get(mm, 'mediaIdentifier'))) item.ref = mm.get('mediaIdentifier');
      }
    }
    let user = []; let changed = []; let vol = null; let fades = null;
    for (const s of new Set(stacks)) {
      const [u, ch, v, f] = this.stackEffects(st, s);
      user = user.concat(u); changed = changed.concat(ch); vol = or(vol, v); fades = fades || f;
    }
    if (fades) item.audioFades = fades;
    if (assets.length) {
      const uniq = [...new Set(assets)];
      item.assets = uniq.map((u) => this.labelAsset(u));
      item.assetUIDs = uniq;
      for (const u of uniq) this.assetsUsed.add(u);
    }
    if (roles.length) item.roles = sortedStrings(new Set(roles));
    if (kinds.length) item.components = sortedStrings(new Set(kinds));
    if (user.length) {
      item.effects = user.map((e) => {
        const o = { id: e.id, name: e.name, type: e.type };
        if (e.params.length && !this.brief) o.params = e.params;
        if (!this.compat) {
          o.key = e._oid;
          if (e._values && e._values.length && !this.brief) o.values = e._values;
          if (e._own) { o.own = true; o.ref = e._ref; }
        }
        if (e._digest) Object.defineProperty(o, '_digest', { value: e._digest, enumerable: false });
        if (e._own) Object.defineProperty(o, '_own', { value: true, enumerable: false });
        return o;
      });
      for (const e of user) this.noteEffect(e, false);
    }
    if (changed.length) {
      const adjusted = [];
      for (const e of changed) {
        this.noteEffect(e, true);
        if (e.id === 'FFRetime' || e.id === 'FFRetimeAudio') item.retimed = true;
        if (e.id === 'FFRateConformVideo') {
          // the parameter name itself describes the conform, for example "59.94 converted to 60"
          item.rateConform = sortedStrings(new Set(e.params.map((p) => { const i = p.param.indexOf('/'); return i < 0 ? p.param : p.param.slice(i + 1); })));
          continue;
        }
        if (e.id === 'FFRateConformAudio') continue;
        if (e.id === 'HEConform') {
          const vals = e.params.filter((p) => p.param === 'Spatial Conform/Type').map((p) => p.value ?? null);
          if (vals.length) item.spatialConformType = vals[0];
          continue;
        }
        adjusted.push({ effect: or(e.name, e.id), params: e.params });
      }
      if (adjusted.length) item.adjusted = adjusted;
    }
    if (vol) item.volume = vol;
    const gens = [pk, ...comps].filter((c) => st.type(c) === 'FFAnchoredGeneratorComponent').slice(0, 1);
    for (const g of gens) {
      const ce = this.customEffect(st, g);
      if (ce) {
        const ent = this.effectEntry(st, ce);
        item.template = ent.id;
        if (ent._own) {
          Object.defineProperty(item, '_ownTemplate', { value: true, enumerable: false });
          if (!this.compat) { item.ownTemplate = true; item.templateRef = ent._ref; }
        }
        item.templateType = ent.type;
        // title text lives in these values; only the count is reported, never the text
        item.textValues = ent.valueCount ?? 0;
        if (ent.params.length && !this.brief) item.templateParams = ent.params;
        if (!this.compat && ent._values && ent._values.length && !this.brief) item.templateValues = ent._values;
        if (ent._digest) Object.defineProperty(item, '_textDigest', { value: ent._digest, enumerable: false });
        this.noteEffect(ent, false);
      }
    }
  }

  // A split edit: the audio components anchored to a clip's video component (its expanded audio)
  // cover another part of the clip's own time than its picture does, as in a J or an L cut. Returns
  // the span of those components (the earliest in point to the latest out point) in project time
  // and in the clip's own time, or null when there are none or they match the picture.
  splitAudio(st, pk, localStart, dur, projectStart) {
    let a0 = null; let a1 = null; let parts = 0;
    for (const c of st.rel(pk, 'containedItems')) {
      if (st.type(c) !== 'FFAnchoredMediaComponent') continue;
      for (const a of st.rel(c, 'anchoredItems')) {
        if (st.type(a) !== 'FFAnchoredMediaComponent') continue;
        const am = st.meta(a);
        const acr = pair(get(am, 'clippedRange'));
        if (!acr || !acr[1].cmp(0n)) continue;
        const ap = pair(get(am, 'anchorPair')) || [new Fraction(0n), new Fraction(0n)];
        const s = ap[1].add(acr[0].sub(ap[0]));
        const e = s.add(acr[1]);
        if (a0 === null || s.lt(a0)) a0 = s;
        if (a1 === null || a1.lt(e)) a1 = e;
        parts++;
      }
    }
    if (a0 === null) return null;
    const end = localStart.add(dur);
    if (!a0.cmp(localStart) && !a1.cmp(end)) return null;
    const at = projectStart.add(a0.sub(localStart));
    const len = a1.sub(a0);
    return {
      start: secs(at), duration: secs(len), sourceStart: secs(a0), startR: rat(at), durationR: rat(len), sourceStartR: rat(a0),
      // how far the sound starts before the picture (a J cut) and runs on after it (an L cut); negative when inside it
      lead: secs(localStart.sub(a0)), trail: secs(a1.sub(end)), leadR: rat(localStart.sub(a0)), trailR: rat(a1.sub(end)), parts,
    };
  }

  findSequence(st, refId) {
    if (this.sequences.has(refId)) return this.sequences.get(refId);
    for (const pk of st.ofType('FFAnchoredSequence')) {
      if (get(st.meta(pk), 'mediaIdentifier') === refId) return [st, pk];
    }
    return null;
  }

  withIsolatedState(fd, fn) {
    const saved = {
      fd: this.fd, stats: this.stats, lanes: this.lanes,
      effectsUsed: this.effectsUsed, markers: this.markers, assetsUsed: this.assetsUsed,
    };
    this.fd = fd || this.fd;
    this.stats = new Counter();
    this.lanes = new Counter();
    this.effectsUsed = new Map();
    this.markers = [];
    this.assetsUsed = new Set();
    try {
      return fn();
    } finally {
      Object.assign(this, saved);
    }
  }

  _countItem() {
    this._itemCount++;
    if (this._itemCount > this.maxItems) {
      throw new Error(`the library holds more than ${this.maxItems} timeline items; split older projects into another library before importing`);
    }
  }

  placeContainerAnchored(st, pk, origin, out) {
    for (const a of st.rel(pk, 'anchoredItems')) {
      const at = st.type(a);
      if (String(at).endsWith('Marker') && at !== 'FFAnchoredMediaComponent') continue;
      if (AUDIO_SOURCE_TYPES.has(at)) continue;
      const am = st.meta(a);
      const ap = pair(get(am, 'anchorPair')) || [new Fraction(0n), new Fraction(0n)];
      const acr = pair(get(am, 'clippedRange'));
      const aLocal = acr ? acr[0] : new Fraction(0n);
      const tParent = ap[1].add(aLocal.sub(ap[0]));
      const tProj = tParent.sub(origin);
      let alane = am.has('anchoredLane') ? am.get('anchoredLane') : 0;
      alane = eqNum(alane, 999999) ? 0 : alane;
      const placed = this.place(st, a, alane, tProj, 1, 0);
      if (placed) out.push(placed);
    }
  }

  readReference(rst, rpk, refId) {
    if (this.compat || this.brief) return null;
    if (this.references.has(refId)) return this.references.get(refId);
    if (this._refDepth >= MAX_REF_DEPTH || this._refStack.has(refId)) return null;
    this._refStack.add(refId);
    this._refDepth++;
    try {
      const sm = rst.meta(rpk);
      const infoPk = rst.one(rpk, 'sequenceInfo');
      const im = infoPk ? rst.meta(infoPk) : new Map();
      const mr = pair(get(im, 'mediaRange'));
      const ownFd = frac(get(im, 'timecodeFrameDuration'));
      const fd = ownFd || this.fd;
      const vp = get(im, 'videoProps');
      const format = or(get(im, 'videoFormatKey'), isMap(vp) ? get(vp, 'FFVideoFormat.name') : null);
      const pb = parsePixelBounds(vp);
      const named = /(\d{3,4})p/.exec(String(format ?? ''));
      const frameSize = pb ?? (named ? [null, Number(named[1])] : null);
      const audioRate = or(get(im, 'audioSampleRate'), get(sm, 'audioSampleRate'));
      const prim = rst.one(rpk, 'primaryObject');
      const pt = prim ? rst.type(prim) : null;
      const pm = prim ? rst.meta(prim) : new Map();
      const kind = sequenceKind(rst, rpk, prim);
      const origin = or(frac(get(pm, 'unclippedStart')), mr ? mr[0] : null) ?? new Fraction(0n);
      const displayName = get(sm, 'displayName');
      const base = {
        id: refId,
        kind,
        ...(this.names.keep && truthy(displayName) ? { name: displayName } : {}),
        format,
        fps: truthy(fd) ? pyRound(new Fraction(1n).div(fd).toNumber(), 3) : null,
        frameDuration: truthy(fd) ? `${fd.n}/${fd.d}s` : null,
        frameSize,
        audioRate,
        originR: rat(origin),
      };
      const entry = this.withIsolatedState(fd, () => {
        if (kind === 'multicam') {
          const mc = prim ? rst.rel(prim, 'multiCamItems') : [];
          const ci = prim ? rst.rel(prim, 'containedItems') : [];
          const anglePks = mc.length ? [...new Set([...mc, ...ci])] : ci;
          const angles = [];
          let maxEnd = new Fraction(0n);
          for (const apk of anglePks) {
            const am = rst.meta(apk);
            const at = rst.type(apk);
            const angleId = or(get(am, 'angleID'), or(get(am, 'angleId'), rst.ident(apk)));
            const angleEnabled = !eqNum(get(am, 'playEnable'), 0);
            const angleOrigin = or(frac(get(am, 'unclippedStart')), origin);
            const kids = rst.rel(apk, 'containedItems');
            const isDirectClip = at !== 'FFAnchoredAngle' && !truthy(get(am, 'isSpine')) && (
              at !== 'FFAnchoredCollection'
              || (kids.length > 0 && kids.every((c) => rst.type(c) === 'FFAnchoredMediaComponent' || rst.type(c) === 'FFAnchoredGeneratorComponent'))
            );
            let angleTimeline = [];
            let angleEnd = null;
            if (isDirectClip) {
              const aKey = `${rst.path ?? ''}\u0000${apk}`;
              this._inlineStack.add(aKey);
              try {
                const one = this.place(rst, apk, 0, new Fraction(0n), 0, 0);
                if (one) {
                  if (one.kind === 'compound' && !one.ref && one.assetUIDs?.length) one.kind = 'clip';
                  angleTimeline = [one];
                  angleEnd = frac(one.durationR) ?? new Fraction(0n);
                }
              } finally {
                this._inlineStack.delete(aKey);
              }
            } else {
              [angleTimeline, angleEnd] = this.storyline(rst, apk, angleOrigin, new Fraction(0n), 0, 0);
              this.placeContainerAnchored(rst, apk, angleOrigin, angleTimeline);
            }
            if (angleEnd) {
              const relEnd = angleOrigin.sub(origin).add(angleEnd);
              if (maxEnd.lt(relEnd)) maxEnd = relEnd;
            }
            angles.push({
              id: angleId,
              ...(this.names.keep && truthy(get(am, 'displayName')) ? { name: am.get('displayName') } : {}),
              enabled: angleEnabled,
              originR: rat(angleOrigin),
              timeline: angleTimeline,
            });
          }
          const dur = mr ? mr[1] : maxEnd;
          return { ...base, durationR: rat(dur), duration: secs(dur), angles };
        }
        let timeline = [];
        let end = null;
        if (prim !== null) {
          const primKids = rst.rel(prim, 'containedItems');
          const isDirectClip = pt === 'FFAnchoredClip'
            || pt === 'FFAnchoredMediaComponent'
            || pt === 'FFAnchoredGeneratorComponent'
            || (pt === 'FFAnchoredCollection' && !truthy(get(pm, 'isSpine')) && primKids.length > 0
              && primKids.every((c) => rst.type(c) === 'FFAnchoredMediaComponent' || rst.type(c) === 'FFAnchoredGeneratorComponent'));
          if (isDirectClip) {
            const pKey = `${rst.path ?? ''}\u0000${prim}`;
            this._inlineStack.add(pKey);
            try {
              const one = this.place(rst, prim, 0, new Fraction(0n), 0, 0);
              if (one) {
                if (one.kind === 'compound' && !one.ref && one.assetUIDs?.length) one.kind = 'clip';
                timeline = [one];
                end = frac(one.durationR) ?? new Fraction(0n);
              }
            } finally {
              this._inlineStack.delete(pKey);
            }
          } else {
            [timeline, end] = this.storyline(rst, prim, origin, new Fraction(0n), 0, 0);
            this.placeContainerAnchored(rst, prim, origin, timeline);
          }
        }
        const dur = mr ? mr[1] : (end ?? new Fraction(0n));
        return { ...base, durationR: rat(dur), duration: secs(dur), timeline };
      });
      this.references.set(refId, entry);
      return entry;
    } finally {
      this._refDepth--;
      this._refStack.delete(refId);
    }
  }

  // one item at a known project start time, with its connected items and markers
  place(st, pk, lane, projectStart, depth, parentIndex) {
    if (depth > MAX_ITEM_DEPTH) throw new Error(`timeline item nesting exceeds ${MAX_ITEM_DEPTH} levels`);
    const visitKey = `${st.path ?? ''}\u0000${pk}`;
    if (this._visitedPlaced.has(visitKey)) return null;
    this._visitedPlaced.add(visitKey);
    this._countItem();
    const m = st.meta(pk);
    const typ = st.type(pk);
    const cr = pair(get(m, 'clippedRange'));
    const localStart = cr ? cr[0] : new Fraction(0n);
    const dur = cr ? cr[1] : frac(get(m, 'duration'));
    let kind = { FFAnchoredGapGeneratorComponent: 'gap', FFAnchoredTransition: 'transition', FFAnchoredClip: 'reference', FFAnchoredMediaComponent: 'component' }[typ] ?? null;
    let gens = typ === 'FFAnchoredGeneratorComponent' ? [pk] : [];
    if (typ === 'FFAnchoredCollection') {
      kind = truthy(get(m, 'isSpine')) ? 'storyline' : (truthy(get(m, 'isCompoundClip')) ? 'compound' : 'clip');
      const inner = st.rel(pk, 'containedItems');
      if (kind === 'clip' && inner.length && inner.every((c) => st.type(c) === 'FFAnchoredGeneratorComponent')) gens = inner.slice(0, 1);
    }
    if (gens.length) {
      const ce = this.customEffect(st, gens[0]);
      const et = ce ? get(st.meta(ce), 'effectType') : null;
      kind = et === 'effect.video.title' ? 'title' : 'generator';
    }
    kind = or(kind, typ);
    const item = { kind, id: st.ident(pk), lane, start: secs(projectStart), tc: this.tc(projectStart), duration: secs(dur) };
    if (['clip', 'component', 'compound', 'reference'].includes(kind)) item.sourceStart = secs(localStart);
    if (!this.compat) {
      item.startR = rat(projectStart); item.durationR = rat(dur);
      if ('sourceStart' in item) item.sourceStartR = rat(localStart);
    }
    if (eqNum(get(m, 'playEnable'), 0)) item.enabled = false;
    if (this.names.keep && truthy(get(m, 'displayName'))) item.name = m.get('displayName');
    this.stats.add(kind);
    this.lanes.add(lane);
    if (kind !== 'storyline') {
      this.clipDetails(st, pk, item);
      if (!this.compat && kind === 'clip') {
        const split = this.splitAudio(st, pk, localStart, dur, projectStart);
        if (split) item.audio = split;
      }
      // keyframe times are stored in the item's own time; add project times (approximate when retimed)
      const groups = [...(item.adjusted || []), ...(item.effects || [])];
      for (const group of groups) {
        for (const p of [...(group.params || []), ...(this.compat ? [] : group.values || [])]) {
          if (truthy(p.times)) {
            p.projectTimes = p.times.filter((x) => x !== null).map((x) => secs(projectStart.add(Fraction.of(x).limitDenominator(1000000n).sub(localStart))));
          }
        }
      }
      if (this.compat) {
        if (truthy(item.ref) && this.sequences.has(item.ref)) {
          const [rst, rpk] = this.sequences.get(item.ref);
          const prim = rst.one(rpk, 'primaryObject');
          const pm = prim ? rst.meta(prim) : new Map();
          item.refKind = truthy(get(pm, 'isCompoundClip')) ? 'compound' : (truthy(get(pm, 'isProject')) ? 'project' : 'sequence');
          item.refItems = prim ? rst.rel(prim, 'containedItems').length : 0;
        }
      } else {
        if (truthy(item.ref)) {
          const found = this.findSequence(st, item.ref);
          if (found) {
            const [rst, rpk] = found;
            const prim = rst.one(rpk, 'primaryObject');
            item.refKind = sequenceKind(rst, rpk, prim);
            const mc = prim ? rst.rel(prim, 'multiCamItems') : [];
            item.refItems = prim ? (mc.length || rst.rel(prim, 'containedItems').length) : 0;
            this.readReference(rst, rpk, item.ref);
          }
        }
        if (kind === 'reference' || kind === 'compound' || item.refKind === 'multicam') {
          const mcAngles = extractMulticamAngles(st, pk, item.refKind === 'multicam');
          if (mcAngles.videoAngle) item.videoAngle = mcAngles.videoAngle;
          if (mcAngles.audioAngles.length) item.audioAngles = mcAngles.audioAngles;
        }
        if (!this.brief && kind === 'compound' && !truthy(item.ref) && typ === 'FFAnchoredCollection') {
          const inlineKids = st.rel(pk, 'containedItems');
          const inlineKey = `${st.path ?? ''}\u0000${pk}`;
          if (inlineKids.length && this._refDepth < MAX_REF_DEPTH && !this._inlineStack.has(inlineKey)) {
            this._inlineStack.add(inlineKey);
            this._refDepth++;
            try {
              const innerOrigin = or(frac(get(m, 'unclippedStart')), new Fraction(0n));
              const [innerTimeline, innerEnd] = this.withIsolatedState(this.fd, () => this.storyline(st, pk, innerOrigin, new Fraction(0n), 0, 0));
              if (innerTimeline.length) {
                item.inner = { originR: rat(innerOrigin), durationR: rat(innerEnd ?? new Fraction(0n)), timeline: innerTimeline };
              }
            } finally {
              this._refDepth--;
              this._inlineStack.delete(inlineKey);
            }
          }
        }
      }
    }
    if (kind === 'storyline') {
      const origin = or(frac(get(m, 'unclippedStart')), new Fraction(0n));
      const [inner] = this.storyline(st, pk, origin, projectStart.sub(localStart.sub(origin)), depth + 1, lane);
      item.items = inner;
    }
    // connected items and markers hang off this item, placed through anchorPair
    const connected = [];
    for (const a of st.rel(pk, 'anchoredItems')) {
      const at = st.type(a);
      const am = st.meta(a);
      const ap = pair(get(am, 'anchorPair')) || [new Fraction(0n), new Fraction(0n)];
      const acr = pair(get(am, 'clippedRange'));
      const aLocal = acr ? acr[0] : new Fraction(0n);
      const tParent = ap[1].add(aLocal.sub(ap[0]));
      const tProj = projectStart.add(tParent.sub(localStart));
      if (String(at).endsWith('Marker') && at !== 'FFAnchoredMediaComponent') {
        this.marker(st, a, tProj, dur, tParent.sub(localStart), false, pk);
        continue;
      }
      if (at === 'FFAnchoredMediaComponent' && typ !== 'FFAnchoredCollection') continue; // a clip's own audio component
      if (!this.compat && AUDIO_SOURCE_TYPES.has(at)) continue;
      let alane = am.has('anchoredLane') ? am.get('anchoredLane') : 0;
      alane = eqNum(alane, 999999) ? 0 : alane;
      const placed = this.place(st, a, alane, tProj, depth + 1, parentIndex);
      if (placed) connected.push(placed);
    }
    // markers on the clip's own components
    if (kind === 'clip' || kind === 'compound') {
      for (const c of st.rel(pk, 'containedItems')) {
        for (const a of st.rel(c, 'anchoredItems')) {
          if (String(st.type(a)).endsWith('Marker')) {
            const am = st.meta(a);
            const ap = pair(get(am, 'anchorPair')) || [new Fraction(0n), new Fraction(0n)];
            this.marker(st, a, projectStart.add(ap[1].sub(localStart)), dur, ap[1].sub(localStart), true, pk);
          }
        }
      }
    }
    if (connected.length) item.connected = connected;
    return item;
  }

  // items of a storyline in order; returns [items, end time in project seconds]
  storyline(st, pk, origin, projectOrigin, depth, lane = 0) {
    const storyKey = `${st.path ?? ''}\u0000${pk}`;
    if (this._visitedStorylines.has(storyKey)) return [[], null];
    this._visitedStorylines.add(storyKey);
    const items = [];
    let t = projectOrigin;
    let prevEnd = null;
    st.rel(pk, 'containedItems').forEach((c, i) => {
      const m = st.meta(c);
      const cr = pair(get(m, 'clippedRange'));
      const dur = cr ? cr[1] : new Fraction(0n);
      if (st.type(c) === 'FFAnchoredTransition') {
        const tKey = `${st.path ?? ''}\u0000${c}`;
        if (this._visitedPlaced.has(tKey)) return;
        this._visitedPlaced.add(tKey);
        this._countItem();
        // transitions overlap neighbours and do not move the storyline forward
        this.stats.add('transition');
        const fx = [];
        for (const s of [...st.rel(c, 'videoEffects'), ...st.rel(c, 'audioEffects')]) {
          for (const e of [...st.rel(s, 'customEffect'), ...st.rel(s, 'effects')]) {
            const ent = this.effectEntry(st, e);
            const fxEnt = { id: ent.id, name: ent.name, type: ent.type };
            if (!this.compat && ent._own) { fxEnt.own = true; fxEnt.ref = ent._ref; }
            fx.push(Object.defineProperty(fxEnt, '_own', { value: ent._own, enumerable: false }));
            this.noteEffect(ent, false);
          }
        }
        const tr = { kind: 'transition', id: st.ident(c), lane, at: secs(t), tc: this.tc(t), duration: secs(dur), effects: fx };
        if (!this.compat) { tr.atR = rat(t); tr.durationR = rat(dur); }
        items.push(tr);
        if (i === 0) {
          // a transition at the head of a storyline sits half before the first clip (inferred, not documented)
          let half = dur.div(2n);
          if (truthy(this.fd)) half = new Fraction(half.div(this.fd).add(new Fraction(1n, 2n)).floor()).mul(this.fd);
          tr.headShift = secs(half);
          t = t.add(half);
        }
        return;
      }
      const item = this.place(st, c, lane, t, depth, i);
      if (!item) return;
      item.index = i;
      items.push(item);
      t = t.add(dur);
      prevEnd = t;
    });
    return [items, prevEnd];
  }

  marker(st, pk, tProj, parentDur, tInParent, approx, ownerPk) {
    const m = st.meta(pk);
    const typ = st.type(pk);
    let kind = { FFAnchoredTimeMarker: 'marker', FFAnchoredFavoriteMarker: 'rating', FFAnchoredKeywordMarker: 'keyword', FFAnchoredAnalysisKeywordMarker: 'analysis-keyword', FFAnchoredSelectionMarker: 'saved-range' }[typ] ?? typ;
    if (truthy(get(m, 'isChapter'))) kind = 'chapter';
    else if (truthy(get(m, 'isTodo'))) kind = truthy(get(m, 'isCompleted')) || truthy(get(m, 'completed')) ? 'todo-done' : 'todo';
    const name = or(get(m, 'displayName'), '');
    const entry = { kind, t: secs(tProj), tc: this.tc(tProj), duration: secs(frac(get(m, 'duration'))) };
    if (this.names.keep) entry.name = name; else entry.nameChars = pyLen(name);
    if (parentDur !== null && !(new Fraction(0n).le(tInParent) && tInParent.le(parentDur))) entry.outsideParentRange = true;
    if (approx) entry.approx = true;
    if (!this.compat) {
      entry.id = st.ident(pk); entry.on = st.ident(ownerPk); entry.local = secs(tInParent);
      entry.tR = rat(tProj); entry.durationR = rat(frac(get(m, 'duration')));
    }
    if (this.textKey) Object.defineProperty(entry, '_digest', { value: crypto.createHmac('sha256', this.textKey).update(String(name)).digest('hex'), enumerable: false });
    this.markers.push(entry);
  }
}

// Audio fade handles stored beside the volume curve (fadeInOffset, fadeOutOffset as OZML times,
// seconds here). The Python reader does not read them; a fade change between two backups shows
// up only as changed bytes in the audio level blob.
function audioFades(data) {
  if (!isBytes(data) || !startsWithBytes(data, '<?xml') || hasBytes(data, '<!ENTITY')) return null;
  let root;
  try { root = parseXml(UTF8.decode(data).replaceAll('<!DOCTYPE ozxmlscene>', '')); } catch { return null; }
  const out = {};
  const walk = (el) => {
    if (/^fade/.test(el.tag) && el.text !== null) {
      const t = ozTime(el.text);
      if (t) out[el.tag] = secs(t);
      else { const f = pyFloat(el.text); if (f !== null && Number.isFinite(f)) out[el.tag] = f; }
    }
    el.children.forEach(walk);
  };
  walk(root);
  return Object.keys(out).length ? out : null;
}

// A keyed digest of a template's value blobs, so two versions can be compared for a text change
// without the text, or any digest of it, leaving the process. The key is random per diff run.
function textDigest(key, st, valuePks) {
  const h = crypto.createHmac('sha256', key);
  for (const v of valuePks) {
    const vm = st.meta(v);
    h.update(String(get(vm, 'key'))); h.update('\u0000');
    const d = get(vm, 'data');
    if (isBytes(d)) h.update(d);
    h.update('\u0001');
  }
  return h.digest('hex');
}

function localIso() {
  const d = new Date();
  const off = -d.getTimezoneOffset();
  const p = (n) => String(Math.trunc(Math.abs(n))).padStart(2, '0');
  const local = new Date(d.getTime() + off * 60000).toISOString().slice(0, 19);
  return `${local}${off >= 0 ? '+' : '-'}${p(off / 60)}:${p(off % 60)}`;
}

// JSON with the conversions json.dumps(default=finish) makes
export function toJson(obj, indent = 1) {
  return JSON.stringify(obj, (k, v) => {
    if (v instanceof Map) return dictFrom([...v.entries()]);
    if (v instanceof Uint8Array) return `<${v.length} bytes>`;
    if (typeof v === 'bigint') return JSON.rawJSON(v.toString());
    if (v instanceof Fraction) return v.toNumber();
    if (v instanceof PyDate) return v.isoformat();
    return v;
  }, indent);
}

// Read a folder of copies. Refuses ~/Movies: a library there must be copied first (copy.mjs).
export function readLibrary(folder, opts = {}) {
  if (isUnder(folder, MOVIES)) throw new Error('refusing: pass a folder of copies outside ~/Movies (copy the library first)');
  const lib = new Library(folder, opts);
  const out = lib.read();
  out.reader.copy = opts.copyReport || { source_kind: 'copies' };
  out.reader.copyFolder = opts.keepNames ? path.resolve(folder) : path.basename(path.resolve(folder));
  return out;
}
