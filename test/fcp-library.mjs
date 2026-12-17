// Synthetic Final Cut libraries for the connector tests: a small binary plist writer (layout as in
// Apple's CFBinaryPList.c, the source plist.mjs follows), an NSKeyedArchiver archive builder, a
// bundle of empty databases for the copy tests, and a library whose SQLite databases hold
// objects, their metadata archives and their relationships in the shape Final Cut 13 writes them.
// Nothing here comes from a real library.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { UID } from '../src/fcp/plist.mjs';

export class Real { constructor(v, single = false) { this.v = v; this.single = single; } }
export class PDate { constructor(sec) { this.sec = sec; } }

// value -> bplist00 bytes. Supports null, booleans, integers (BigInt for 8 bytes), Real, PDate,
// strings (ASCII or UTF-16BE), Uint8Array, UID, arrays and Maps (or plain objects).
export function bplist(top) {
  const objs = [];
  const add = (v) => {
    const i = objs.length; objs.push(null);
    let enc;
    if (v === null) enc = [Buffer.from([0x00])];
    else if (v === false) enc = [Buffer.from([0x08])];
    else if (v === true) enc = [Buffer.from([0x09])];
    else if (typeof v === 'number' && !Number.isInteger(v)) return objs.pop(), add(new Real(v));
    else if (typeof v === 'number' || typeof v === 'bigint') {
      const n = BigInt(v);
      if (n >= 0n && n < 256n) enc = [Buffer.from([0x10, Number(n)])];
      else if (n >= 0n && n < 65536n) { const b = Buffer.alloc(3); b[0] = 0x11; b.writeUInt16BE(Number(n), 1); enc = [b]; }
      else if (n >= 0n && n < 2n ** 32n) { const b = Buffer.alloc(5); b[0] = 0x12; b.writeUInt32BE(Number(n), 1); enc = [b]; }
      else { const b = Buffer.alloc(9); b[0] = 0x13; b.writeBigInt64BE(n, 1); enc = [b]; }
    } else if (v instanceof Real) {
      const b = Buffer.alloc(v.single ? 5 : 9); b[0] = v.single ? 0x22 : 0x23;
      if (v.single) b.writeFloatBE(v.v, 1); else b.writeDoubleBE(v.v, 1);
      enc = [b];
    } else if (v instanceof PDate) { const b = Buffer.alloc(9); b[0] = 0x33; b.writeDoubleBE(v.sec, 1); enc = [b]; }
    else if (typeof v === 'string') {
      const ascii = /^[\x00-\x7f]*$/.test(v);
      const body = ascii ? Buffer.from(v, 'latin1') : Buffer.from(v, 'utf16le').swap16();
      enc = [len(ascii ? 0x50 : 0x60, ascii ? body.length : body.length / 2), body];
    } else if (v instanceof Uint8Array) enc = [len(0x40, v.length), Buffer.from(v)];
    else if (v instanceof UID) enc = [Buffer.from([0x80, v.data])];
    else if (Array.isArray(v)) { const refs = v.map(add); enc = [len(0xa0, refs.length), Buffer.from(refs)]; }
    else {
      const entries = v instanceof Map ? [...v] : Object.entries(v);
      const ks = entries.map(([k]) => add(k)); const vs = entries.map(([, x]) => add(x));
      enc = [len(0xd0, entries.length), Buffer.from([...ks, ...vs])];
    }
    objs[i] = Buffer.concat(enc);
    return i;
  };
  const len = (marker, n) => (n < 15 ? Buffer.from([marker | n]) : Buffer.from([marker | 0x0f, 0x10, n]));
  add(top);
  if (objs.length > 255) throw new Error('helper supports at most 255 objects');
  const head = Buffer.from('bplist00', 'latin1');
  const offsets = []; let pos = head.length;
  for (const o of objs) { offsets.push(pos); pos += o.length; }
  const offSize = pos < 256 ? 1 : 2;
  const table = Buffer.alloc(objs.length * offSize);
  offsets.forEach((o, i) => (offSize === 1 ? table.writeUInt8(o, i) : table.writeUInt16BE(o, i * 2)));
  const trailer = Buffer.alloc(32);
  trailer[6] = offSize; trailer[7] = 1;
  trailer.writeBigUInt64BE(BigInt(objs.length), 8);
  trailer.writeBigUInt64BE(0n, 16);
  trailer.writeBigUInt64BE(BigInt(pos), 24);
  return Buffer.concat([head, ...objs, table, trailer]);
}

// A synthetic library bundle: two small SQLite databases, plists, a symlink like the ones in
// Original Media, and optionally a backup info plist or a leftover SQLite journal.
export function makeBundle(dir, opts = {}) {
  fs.mkdirSync(path.join(dir, 'Event 1', 'Original Media'), { recursive: true });
  for (const rel of ['CurrentVersion.flexolibrary', 'Event 1/CurrentVersion.fcpevent']) {
    const db = new DatabaseSync(path.join(dir, rel));
    db.exec('create table ZCOLLECTION (Z_PK integer primary key, ZNAME text); insert into ZCOLLECTION (ZNAME) values (\'x\');');
    db.close();
  }
  const plist = (body) => `<?xml version="1.0" encoding="UTF-8"?>\n<plist version="1.0">${body}</plist>\n`;
  fs.writeFileSync(path.join(dir, 'CurrentVersion.plist'), plist('<dict><key>v</key><integer>1</integer></dict>'));
  fs.writeFileSync(path.join(dir, 'Settings.plist'), plist('<dict><key>libraryID</key><string>00000000-0000-0000-0000-000000000001</string></dict>'));
  if (opts.backupDate) fs.writeFileSync(path.join(dir, '__BackupInfo.plist'), plist(`<dict><key>backupDate</key><date>${opts.backupDate}</date></dict>`));
  if (opts.journal) fs.writeFileSync(path.join(dir, 'CurrentVersion.flexolibrary-journal'), 'x');
  fs.writeFileSync(path.join(dir, 'Event 1', 'Original Media', 'clip.mov'), 'not media');
  fs.symlinkSync(path.join(dir, 'Event 1', 'Original Media', 'clip.mov'), path.join(dir, 'Event 1', 'link.fcpevent'));
  return dir;
}

// An NSKeyedArchiver archive of a dictionary of plain values (strings, numbers, arrays of those).
export function keyedArchive(dict) {
  const objects = ['$null'];
  const ref = (o) => { objects.push(o); return new UID(objects.length - 1); };
  const classRef = (name, chain) => ref(new Map([['$classname', name], ['$classes', chain]]));
  const enc = (v) => {
    if (Array.isArray(v)) {
      const m = new Map([['NS.objects', []]]);
      const u = ref(m);
      m.set('NS.objects', v.map(enc));
      m.set('$class', classRef('NSArray', ['NSArray', 'NSObject']));
      return u;
    }
    if (v instanceof Map || (v && typeof v === 'object' && !(v instanceof Uint8Array))) {
      const entries = v instanceof Map ? [...v] : Object.entries(v);
      const m = new Map();
      const u = ref(m);
      m.set('NS.keys', entries.map(([k]) => enc(k)));
      m.set('NS.objects', entries.map(([, x]) => enc(x)));
      m.set('$class', classRef('NSDictionary', ['NSDictionary', 'NSObject']));
      return u;
    }
    if (v === null) return new UID(0);
    return ref(v);
  };
  const root = enc(dict);
  return bplist(new Map([['$version', 100000], ['$archiver', 'NSKeyedArchiver'], ['$top', new Map([['root', root]])], ['$objects', objects]]));
}

const xmlPlist = (body) => `<?xml version="1.0" encoding="UTF-8"?>\n<plist version="1.0">${body}</plist>\n`;
const uuid = () => crypto.randomUUID().toUpperCase();

// One library database: objects with a metadata archive each, and named relationships whose
// targets are ordered by the relationship's $order when it is an NSArray.
class ObjectDb {
  constructor() { this.rows = []; this.blobs = []; this.kids = []; }
  obj(type, meta = {}, ident = uuid()) {
    const pk = this.rows.length + 1;
    const md = this.blobs.push(keyedArchive(meta));
    this.rows.push([pk, type, null, ident, md]);
    return pk;
  }
  ident(pk) { return this.rows[pk - 1][3]; }
  rel(parent, name, targets) {
    const pk = this.rows.length + 1;
    const md = this.blobs.push(keyedArchive({ $order: targets.map((t) => this.ident(t)) }));
    this.rows.push([pk, 'NSArray', name, uuid(), md]);
    this.kids.push([parent, pk], ...targets.map((t) => [pk, t]));
    return pk;
  }
  write(file) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const db = new DatabaseSync(file);
    db.exec(`CREATE TABLE ZCOLLECTION (Z_PK INTEGER PRIMARY KEY, ZTYPE TEXT, ZNAME TEXT, ZIDENTIFIER TEXT, ZMETADATA INTEGER);
      CREATE TABLE ZCOLLECTIONMD (Z_PK INTEGER PRIMARY KEY, ZDICTIONARYDATA BLOB);
      CREATE TABLE Z_3CHILDCOLLECTIONS (Z_3PARENTCOLLECTIONS INTEGER, Z_3CHILDCOLLECTIONS INTEGER);
      CREATE TABLE Z_METADATA (Z_VERSION INTEGER, Z_UUID TEXT);
      CREATE TABLE ZCATALOGROOTMD (Z_PK INTEGER PRIMARY KEY, ZDICTIONARYDATA BLOB);`);
    db.exec('BEGIN');
    const row = db.prepare('INSERT INTO ZCOLLECTION VALUES (?, ?, ?, ?, ?)');
    for (const r of this.rows) row.run(...r);
    const blob = db.prepare('INSERT INTO ZCOLLECTIONMD VALUES (?, ?)');
    this.blobs.forEach((b, i) => blob.run(i + 1, b));
    const kid = db.prepare('INSERT INTO Z_3CHILDCOLLECTIONS VALUES (?, ?)');
    for (const k of this.kids) kid.run(...k);
    db.prepare('INSERT INTO Z_METADATA VALUES (1, ?)').run(uuid());
    db.prepare('INSERT INTO ZCATALOGROOTMD VALUES (1, ?)').run(keyedArchive({ $catalogClientVersion: '13.0' }));
    db.exec('COMMIT');
    db.close();
  }
}

const ozml = (params) => Buffer.from(`<?xml version="1.0" encoding="UTF-8"?>\n<scene>${Object.entries(params).map(([k, v]) => `<parameter name="${k}"><curve value="${v}" default="0"/></parameter>`).join('')}</scene>\n`);

// The example library: one event with two clips' media and a still, and one project:
//   clip c1 from media m1 (in 2 s after its start timecode of 1 h, 2 s long) with a Gaussian Blur,
//   clip c2 from media m2 (3 s long), a title connected to c1 at 1 s on lane 1, a marker on c1 at 0.5 s.
// opts.v2 trims c1 to 1.5 s and sets the blur's Amount from 10 to 20, as a later save would.
// opts.media ({ m1, m2, still }: files) gives the assets media reps at "Original Media/<name>", with
// links there to the files, as Final Cut keeps them. opts.originalURL goes in the backup info.
export const IDS = Object.freeze({
  library: '0F0F0F0F-0000-4000-8000-000000000001', event: 'E0000000-0000-4000-8000-000000000001', project: 'P0000000-0000-4000-8000-000000000001',
  m1: 'A1A1A1A1A1A1A1A1A1A1A1A1A1A1A1A1', m2: 'B2B2B2B2B2B2B2B2B2B2B2B2B2B2B2B2', still: 'C3C3C3C3C3C3C3C3C3C3C3C3C3C3C3C3',
  c1: 'CL100000-0000-4000-8000-000000000001', c2: 'CL200000-0000-4000-8000-000000000002', title: 'TI100000-0000-4000-8000-000000000001',
  blur: 'FX100000-0000-4000-8000-000000000001', marker: 'MK100000-0000-4000-8000-000000000001',
});
export const NAMES = Object.freeze({ event: 'Holiday Event', project: 'Ocean Cut', m1: 'Beach Walk', m2: 'Harbour Pan', still: 'Sunset Still', marker: 'Check this wave', title: 'Opening Title' });

export function makeLibrary(dir, opts = {}) {
  const v2 = !!opts.v2;
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'CurrentVersion.plist'), xmlPlist('<dict><key>catalogVersion</key><integer>1220</integer><key>catalogVersionBase</key><integer>1220</integer></dict>'));
  fs.writeFileSync(path.join(dir, 'Settings.plist'), xmlPlist(`<dict><key>libraryID</key><string>${IDS.library}</string></dict>`));
  if (opts.backupDate) {
    const url = opts.originalURL ? `<key>originalURL</key><string>${opts.originalURL}</string>` : '';
    fs.writeFileSync(path.join(dir, '__BackupInfo.plist'), xmlPlist(`<dict><key>backupDate</key><date>${opts.backupDate}</date>${url}</dict>`));
  }

  const lib = new ObjectDb();
  lib.obj('FFLibrary', {});
  const seqRec = lib.obj('FFSequenceRecord', { metadata: { 'FFLibraryItem.identifier': IDS.project }, relativePath: 'Project 1' });
  const ev = lib.obj('FFEventRecord', { metadata: { 'FFLibraryItem.identifier': IDS.event }, relativePath: 'Event 1' });
  lib.rel(ev, 'childItems', [seqRec]);
  lib.write(path.join(dir, 'CurrentVersion.flexolibrary'));

  const event = new ObjectDb();
  event.obj('FFMediaEventProject', { displayName: NAMES.event });
  const asset = (uid, name, start, dur, uttype, video = true) => event.obj('FFAsset', {
    mediaIdentifier: uid, displayName: name, mediaRange: `{(${start}),(${dur})}`, timecodeFrameDuration: '1001/24000s', uttype,
    hasVideo: video ? 1 : 0, hasAudio: 1, audioSampleRate: 48000, audioChannelCount: 2,
  });
  const assets = {
    m1: asset(IDS.m1, NAMES.m1, '86486400/24000s', '240240/24000s', 'com.apple.quicktime-movie'),
    m2: asset(IDS.m2, NAMES.m2, '0s', '120120/24000s', 'public.mpeg-4'),
    still: asset(IDS.still, NAMES.still, '0s', '0s', 'public.jpeg'),
    ...(opts.media?.song ? { song: asset('D4D4D4D4D4D4D4D4D4D4D4D4D4D4D4D4', 'Theme Song', '0s', '288288/24000s', 'com.microsoft.waveform-audio', false) } : {}),
  };
  const links = [];
  for (const [k, file] of Object.entries(opts.media ?? {})) {
    const name = `${k}${path.extname(file)}`;
    const rep = event.obj('FFMediaRep', { projectRelativePath: `Original Media/${name}`, remoteURL: null, fileSize: fs.statSync(file).size, repType: 'original-media' });
    event.rel(assets[k], 'originalMediaRep', [rep]);
    links.push([file, name]);
  }
  event.write(path.join(dir, 'Event 1', 'CurrentVersion.fcpevent'));

  const p = new ObjectDb();
  const ref = (uid) => p.obj('FFAssetRef', { mediaIdentifier: uid });
  // A clip's video component; with split ([lead, trail] in 1/24000 s), its expanded audio: an audio
  // component anchored to it, starting lead before the picture and ending trail after it.
  const component = (uid, { split = null, at = 0, dur = 0 } = {}) => {
    const c = p.obj('FFAnchoredMediaComponent', {});
    p.rel(c, 'media', [ref(uid)]);
    if (split) {
      const a = p.obj('FFAnchoredMediaComponent', { anchorPair: `{(${at}/24000s),(${at}/24000s)}`, clippedRange: `{(${at - split[0]}/24000s),(${dur + split[0] + split[1]}/24000s)}`, anchoredLane: -1 });
      p.rel(a, 'media', [ref(uid)]);
      p.rel(c, 'anchoredItems', [a]);
    }
    return c;
  };
  // opts.split: { c1: [lead, trail], c2: [lead, trail] }; clip 2 then starts 1.001 s into its media,
  // so its sound can start before its picture.
  const split = opts.split ?? {};
  const c2in = opts.split ? 24024 : 0;
  // clip 1: in-point 2 s after the media's start timecode (3600 s on the 1001/24000 grid)
  const c1in = 86486400 + 48048;
  const c1dur = v2 ? 36036 : 48048;
  const c1 = p.obj('FFAnchoredCollection', { displayName: NAMES.m1, clippedRange: `{(${c1in}/24000s),(${c1dur}/24000s)}` }, IDS.c1);
  p.rel(c1, 'containedItems', [component(IDS.m1, { split: split.c1, at: c1in, dur: c1dur })]);
  const blur = p.obj('FFEffect', { effectID: 'FxPlug:GAUSSIAN-BLUR-TEST', displayName: 'Gaussian Blur', effectType: 'effect.video.filter', channelData: ozml({ Amount: v2 ? 20 : 10 }) }, IDS.blur);
  const stack = p.obj('FFEffectStack', {});
  p.rel(stack, 'effects', [blur]);
  p.rel(c1, 'effectStack', [stack]);
  // a title on lane 1, 1 s into clip 1, and a marker 0.5 s into clip 1
  const tEffect = p.obj('FFMotionEffect', { effectID: '.../Titles.localized/Basic Title.localized/Basic Title.moti', displayName: 'Basic Title', effectType: 'effect.video.title' });
  const tStack = p.obj('FFEffectStack', {});
  p.rel(tStack, 'customEffect', [tEffect]);
  const title = p.obj('FFAnchoredGeneratorComponent', { displayName: NAMES.title, anchorPair: `{(0s),(${c1in + 24024}/24000s)}`, clippedRange: '{(0s),(48048/24000s)}', anchoredLane: 1 }, IDS.title);
  p.rel(title, 'effectStack', [tStack]);
  const marker = p.obj('FFAnchoredTimeMarker', { displayName: NAMES.marker, anchorPair: `{(0s),(${c1in + 12012}/24000s)}`, duration: '1001/24000s' }, IDS.marker);
  p.rel(c1, 'anchoredItems', [title, marker]);
  const c2 = p.obj('FFAnchoredCollection', { displayName: NAMES.m2, clippedRange: `{(${c2in}/24000s),(72072/24000s)}` }, IDS.c2);
  p.rel(c2, 'containedItems', [component(IDS.m2, { split: split.c2, at: c2in, dur: 72072 })]);
  const spine = p.obj('FFAnchoredCollection', { isSpine: 1, unclippedStart: '0s' });
  p.rel(spine, 'containedItems', [c1, c2]);
  const total = (v2 ? 36036 : 48048) + 72072;
  const info = p.obj('FFSequenceInfo', { mediaRange: `{(0s),(${total}/24000s)}`, timecodeFrameDuration: '1001/24000s', videoFormatKey: 'FFVideoFormat1080p2398', audioSampleRate: 48000 });
  const seq = p.obj('FFAnchoredSequence', { displayName: NAMES.project, mediaIdentifier: 'SEQ00000-0000-4000-8000-000000000001' });
  p.rel(seq, 'primaryObject', [spine]);
  p.rel(seq, 'sequenceInfo', [info]);
  p.write(path.join(dir, 'Event 1', 'Project 1', 'CurrentVersion.fcpevent'));
  // media folders and links as Final Cut keeps them, which a copy must skip
  fs.mkdirSync(path.join(dir, 'Event 1', 'Original Media'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'Event 1', 'Original Media', 'clip.mov'), 'not media');
  fs.symlinkSync(path.join(dir, 'Event 1', 'Original Media', 'clip.mov'), path.join(dir, 'Event 1', 'link.mov'));
  for (const [file, name] of links) fs.copyFileSync(file, path.join(dir, 'Event 1', 'Original Media', name));
  return dir;
}
