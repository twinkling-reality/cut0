// Read a copied Final Cut Pro library (10.8 to 13.0) as JSON, read only, with Node 24 built-ins.
// Its compat mode gives the output in the form of version 0.1, number for number.
//
// Safety: it opens only copies, with SQLite URI flags mode=ro&immutable=1 (no locks, no journal),
// refuses any folder under ~/Movies, and never contacts Final Cut Pro. Output is redacted by
// default: no clip, project, event, marker, title or custom role names, and no media paths.
// Effects/OZML parsing lives in effects.mjs; multicam and reference sequences live in multicam.mjs.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { pathToFileURL } from 'node:url';
import { readRegularNoFollow } from '../io-safe.mjs';
import { nskaDecode, NskaError } from './nska.mjs';
import { parsePlist, PlistError, MAX_PLIST_BYTES } from './plist.mjs';
import { XmlError } from './xml.mjs';
import {
  Fraction, pyRound, pyFloatRepr, pyStr, truthy, or, eqNum, pyLen, sortedStrings,
  Counter, dictFrom, PyDate,
} from './py.mjs';
import {
  isMap, get, isBytes, frac, pair, parsePixelBounds, secs, rat, ozTime, num,
  builtInEffect, ozmlParams, noteEffect, effectEntry, motionValues, customEffect, stackEffects,
} from './effects.mjs';
import {
  MAX_REF_DEPTH, AUDIO_SOURCE_TYPES, sequenceKind, extractMulticamAngles, readReferenceSequence,
} from './multicam.mjs';

export { builtInEffect, frac, pair, secs, ozTime, num, ozmlParams };

export const VERSION = '0.1';
export const PORT_VERSION = '0.2.0';
export const MOVIES = (() => { const p = path.join(os.homedir(), 'Movies'); try { return fs.realpathSync(p); } catch { return p; } })();
const STANDARD_ROLES = new Set(['video', 'titles', 'dialogue', 'music', 'effects']);
const MAX_ITEM_DEPTH = 64;
// 50,000 timeline items leaves generous headroom for multi-dozen-project Final Cut libraries
// while bounding read time, child JSON output and event-log growth.
export const MAX_ITEMS = 50000;

export function realish(p) {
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

function date(v) {
  if (isMap(v) && v.has('$date') && v.get('$date') !== null) {
    return PyDate.fromAppleSeconds(Number(v.get('$date'))).isoformat('seconds');
  }
  return null;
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
  try {
    return parsePlist(readRegularNoFollow(p, { maxBytes: MAX_PLIST_BYTES }));
  } catch (e) {
    if (e?.code === 'EIO_TOO_LARGE') throw Object.assign(new PlistError(`plist exceeds the ${MAX_PLIST_BYTES} byte limit`), { limit: true });
    if (e?.limit) throw e;
    if (e instanceof PlistError || e instanceof XmlError || e.code) return new Map();
    if (e instanceof TypeError || e instanceof RangeError) return new Map();
    throw e;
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

export class Library {
  constructor(folder, opts = {}) {
    this.folder = path.resolve(folder);
    this.keep = !!opts.keepNames;
    this.keepProjectNames = !!(opts.keepProjectNames ?? opts.keepNames);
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
    const rawEventName = or(get(em, 'displayName'), typeof ev.folder === 'string' && ev.folder ? path.basename(ev.folder) : null);
    const name = this.keepProjectNames && typeof rawEventName === 'string' && rawEventName.trim()
      ? rawEventName.trim()
      : this.names.name('event', ev.id, rawEventName);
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
    const rawProjName = or(get(sm, 'displayName'), get(em, 'displayName'));
    const name = this.keepProjectNames && typeof rawProjName === 'string' && rawProjName.trim()
      ? rawProjName.trim()
      : this.names.name('project', recordId, rawProjName);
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
      const pb = parsePixelBounds(vp);
      const named = /(\d{3,4})p/.exec(String(proj.format ?? ''));
      proj.frameSize = pb ?? (named ? [null, Number(named[1])] : null);
    }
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

  noteEffect(ent, intrinsic) { noteEffect(this.effectsUsed, ent, intrinsic); }
  effectEntry(st, pk) { return effectEntry(this, st, pk); }
  motionValues(st, valuePks, userTemplate) { return motionValues(this, st, valuePks, userTemplate); }
  customEffect(st, ownerPk) { return customEffect(st, ownerPk); }
  stackEffects(st, stackPk) { return stackEffects(this, st, stackPk); }

  clipDetails(st, pk, item) {
    const stacks = [];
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
        item.textValues = ent.valueCount ?? 0;
        if (ent.params.length && !this.brief) item.templateParams = ent.params;
        if (!this.compat && ent._values && ent._values.length && !this.brief) item.templateValues = ent._values;
        if (ent._digest) Object.defineProperty(item, '_textDigest', { value: ent._digest, enumerable: false });
        this.noteEffect(ent, false);
      }
    }
  }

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
    return readReferenceSequence(this, rst, rpk, refId);
  }

  // One item at a known project start time, with its connected items and markers.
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
      if (at === 'FFAnchoredMediaComponent' && typ !== 'FFAnchoredCollection') continue;
      if (!this.compat && AUDIO_SOURCE_TYPES.has(at)) continue;
      let alane = am.has('anchoredLane') ? am.get('anchoredLane') : 0;
      alane = eqNum(alane, 999999) ? 0 : alane;
      const placed = this.place(st, a, alane, tProj, depth + 1, parentIndex);
      if (placed) connected.push(placed);
    }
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

  // Items of a storyline in order; returns [items, end time in project seconds].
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

function localIso() {
  const d = new Date();
  const off = -d.getTimezoneOffset();
  const p = (n) => String(Math.trunc(Math.abs(n))).padStart(2, '0');
  const local = new Date(d.getTime() + off * 60000).toISOString().slice(0, 19);
  return `${local}${off >= 0 ? '+' : '-'}${p(off / 60)}:${p(off % 60)}`;
}

// JSON with the conversions json.dumps(default=finish) makes.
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
