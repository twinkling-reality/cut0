// Compound, multicam and synchronized clips: reader expansion (with compat mode unchanged),
// connector records, preview planning and rendering, stills, film listing exclusion, and
// scene range expansion with holds enforced. Synthetic libraries and ffmpeg media only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { DatabaseSync } from 'node:sqlite';
import { tmpDir, startTestDaemon, request, bearer, board, forged, ownerPost, mint, tool } from './helpers.mjs';
import { keyedArchive } from './fcp-library.mjs';
import { readLibrary, toJson } from '../src/fcp/reader.mjs';
import { diffCopies } from '../src/fcp/diff.mjs';
import { recordsOf, sequenceAssetId, refSequenceAssetId, mediaAssetId } from '../src/fcp/connector.mjs';
import { PLAN_VERSION, sequenceVersion, cutWindow } from '../src/preview-plan.mjs';
import { inspect } from '../src/media.mjs';
import { probeOf } from '../src/ingest.mjs';
import { extractorActor, DAEMON } from '../src/store.mjs';
import { seconds } from '../src/time.mjs';

const run = promisify(execFile);
const ff = (args) => run('nice', ['-n', '10', 'ffmpeg', '-nostdin', '-hide_banner', '-loglevel', 'error', '-y', ...args], { maxBuffer: 1 << 26, encoding: 'buffer' });
const dir = tmpDir('fcp-compound');
const colour = (c, d = 8) => ['-f', 'lavfi', '-i', `color=c=${c}:s=320x180:r=25:d=${d}`];
const sine = (f, d = 8) => ['-f', 'lavfi', '-i', `sine=frequency=${f}:sample_rate=48000:duration=${d}`];
const H264 = ['-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-movflags', '+faststart'];
const MEDIA = {
  'red.mp4': [...colour('red'), ...sine(440), ...H264, '-c:a', 'aac', '-shortest'],
  'blue.mp4': [...colour('blue'), ...sine(880), ...H264, '-c:a', 'aac', '-shortest'],
  'green.mp4': [...colour('green'), ...H264],
  'yellow.mp4': [...colour('yellow'), ...sine(550), ...H264, '-c:a', 'aac', '-shortest'],
  'tone.wav': [...sine(660), '-c:a', 'pcm_s16le'],
  // Frame N has luminance (N * 8) mod 256, so a 1-second or 2-second source offset is verifiable.
  'ramp.mp4': ['-f', 'lavfi', '-i', 'color=c=black:s=320x180:r=25:d=8,geq=lum=\'mod(N*8,256)\':cb=128:cr=128', ...H264],
};

const xmlPlist = (body) => `<?xml version="1.0" encoding="UTF-8"?>\n<plist version="1.0">${body}</plist>\n`;
const uuid = () => crypto.randomUUID().toUpperCase();
const ozmlVol = (gain, fadeIn = 0, fadeOut = 0) => Buffer.from(
  `<?xml version="1.0" encoding="UTF-8"?>\n<scene><parameter name="Volume"><curve value="${gain}" default="1"/></parameter>`
  + `${fadeIn ? `<fadeInOffset>${Math.round(fadeIn * 25)} 25 1 0</fadeInOffset>` : ''}`
  + `${fadeOut ? `<fadeOutOffset>${Math.round(fadeOut * 25)} 25 1 0</fadeOutOffset>` : ''}</scene>\n`,
);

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

const CIDS = Object.freeze({
  library: '1F1F1F1F-0000-4000-8000-000000000001',
  event: 'EV100000-0000-4000-8000-000000000001',
  red: 'AA111111111111111111111111111111',
  blue: 'BB222222222222222222222222222222',
  green: 'CC333333333333333333333333333333',
  yellow: 'DD444444444444444444444444444444',
  tone: 'EE555555555555555555555555555555',
  ramp: 'FF666666666666666666666666666666',
  refComp: 'REF-COMP-0001',
  refMulti: 'REF-MULTI-0001',
  refSync: 'REF-SYNC-0001',
  refSyncDirect: 'REF-SYNC-DIRECT-0001',
  refNest1: 'REF-NEST-0001',
  refNest2: 'REF-NEST-0002',
  refNest3: 'REF-NEST-0003',
  refCycA: 'REF-CYC-A',
  refCycB: 'REF-CYC-B',
  refHeldMix: 'REF-HELD-MIX',
  refHeldOnly: 'REF-HELD-ONLY',
  angleA: 'ANGLE-A-ID',
  angleB: 'ANGLE-B-ID',
  angleC: 'ANGLE-C-ID',
  pComp: 'P-COMP-0001',
  pInline: 'P-INLINE-0001',
  pMultiA: 'P-MULTI-A-0001',
  pMultiB: 'P-MULTI-B-0001',
  pSync: 'P-SYNC-0001',
  pSyncDirect: 'P-SYNC-DIRECT-0001',
  pNested: 'P-NESTED-0001',
  pCycle: 'P-CYCLE-0001',
  pHeldMix: 'P-HELD-MIX-0001',
  pHeldOnly: 'P-HELD-ONLY-0001',
  pDisabled: 'P-DISABLED-0001',
});

const SECRETS = Object.freeze({
  event: 'Secret Event Title',
  comp: 'Secret Compound Title',
  inline: 'Secret Inline Compound',
  multi: 'Secret Multicam Clip',
  angleA: 'Secret Cam A Name',
  angleB: 'Secret Cam B Name',
  angleC: 'Secret Cam C Name',
  sync: 'Secret Sync Clip',
  red: 'Secret Red Shot',
  blue: 'Secret Blue Shot',
});

function addMediaClip(db, uid, srcStart, dur, { id = uuid(), name = null, lane = null, anchor = null, connected = [], gain = null, fadeIn = 0, fadeOut = 0 } = {}) {
  const meta = { clippedRange: `{(${srcStart}),(${dur})}` };
  if (name) meta.displayName = name;
  if (lane !== null) meta.anchoredLane = lane;
  if (anchor !== null) meta.anchorPair = anchor;
  const clip = db.obj('FFAnchoredCollection', meta, id);
  const comp = db.obj('FFAnchoredMediaComponent', {});
  db.rel(comp, 'media', [db.obj('FFAssetRef', { mediaIdentifier: uid })]);
  db.rel(clip, 'containedItems', [comp]);
  if (gain !== null || fadeIn || fadeOut) {
    const stack = db.obj('FFEffectStack', { audioChannelsData: { audioLevelChannelData: ozmlVol(gain ?? 1, fadeIn, fadeOut) } });
    db.rel(clip, 'effectStack', [stack]);
  }
  if (connected.length) db.rel(clip, 'anchoredItems', connected);
  return clip;
}

function addRefClip(db, refUid, srcStart, dur, { id = uuid(), name = null, lane = null, anchor = null, extra = {}, connected = [], components = [], gain = null, fadeIn = 0, fadeOut = 0, disabled = false } = {}) {
  const meta = { clippedRange: `{(${srcStart}),(${dur})}`, ...extra };
  if (name) meta.displayName = name;
  if (lane !== null) meta.anchoredLane = lane;
  if (anchor !== null) meta.anchorPair = anchor;
  if (disabled) meta.playEnable = 0;
  const clip = db.obj('FFAnchoredClip', meta, id);
  db.rel(clip, 'media', [db.obj('FFClipRef', { mediaIdentifier: refUid })]);
  if (gain !== null || fadeIn || fadeOut) {
    const stack = db.obj('FFEffectStack', { audioChannelsData: { audioLevelChannelData: ozmlVol(gain ?? 1, fadeIn, fadeOut) } });
    db.rel(clip, 'effectStack', [stack]);
  }
  const anchored = [...connected, ...components];
  if (anchored.length) db.rel(clip, 'anchoredItems', anchored);
  return clip;
}

function makeCompoundLibrary(bundleDir, mediaFiles, { v2 = false } = {}) {
  fs.mkdirSync(bundleDir, { recursive: true });
  fs.writeFileSync(path.join(bundleDir, 'CurrentVersion.plist'), xmlPlist('<dict><key>catalogVersion</key><integer>1220</integer><key>catalogVersionBase</key><integer>1220</integer></dict>'));
  fs.writeFileSync(path.join(bundleDir, 'Settings.plist'), xmlPlist(`<dict><key>libraryID</key><string>${CIDS.library}</string></dict>`));

  const projectDefs = [
    [CIDS.pComp, 'Proj Comp', 'ProjComp'],
    [CIDS.pInline, 'Proj Inline', 'ProjInline'],
    [CIDS.pMultiA, 'Proj Multi A', 'ProjMultiA'],
    [CIDS.pMultiB, 'Proj Multi B', 'ProjMultiB'],
    [CIDS.pSync, 'Proj Sync', 'ProjSync'],
    [CIDS.pSyncDirect, 'Proj Sync Direct', 'ProjSyncDirect'],
    [CIDS.pNested, 'Proj Nested', 'ProjNested'],
    [CIDS.pCycle, 'Proj Cycle', 'ProjCycle'],
    [CIDS.pHeldMix, 'Proj Held Mix', 'ProjHeldMix'],
    [CIDS.pHeldOnly, 'Proj Held Only', 'ProjHeldOnly'],
    [CIDS.pDisabled, 'Proj Disabled', 'ProjDisabled'],
  ];

  const lib = new ObjectDb();
  lib.obj('FFLibrary', {});
  const seqRecs = projectDefs.map(([id, , folder]) => lib.obj('FFSequenceRecord', { metadata: { 'FFLibraryItem.identifier': id }, relativePath: folder }));
  const ev = lib.obj('FFEventRecord', { metadata: { 'FFLibraryItem.identifier': CIDS.event }, relativePath: 'Event 1' });
  lib.rel(ev, 'childItems', seqRecs);
  lib.write(path.join(bundleDir, 'CurrentVersion.flexolibrary'));

  // Event database: assets + compound, multicam, sync, nested, cyclic and held reference sequences.
  const event = new ObjectDb();
  event.obj('FFMediaEventProject', { displayName: SECRETS.event });
  const asset = (uid, name, start, dur, uttype, { video = true, audio = true } = {}) => event.obj('FFAsset', {
    mediaIdentifier: uid, displayName: name, mediaRange: `{(${start}),(${dur})}`, timecodeFrameDuration: '1/25s', uttype,
    hasVideo: video ? 1 : 0, hasAudio: audio ? 1 : 0, audioSampleRate: 48000, audioChannelCount: 2,
  });
  const assets = {
    'red.mp4': asset(CIDS.red, SECRETS.red, '3600s', '8s', 'public.mpeg-4'),
    'blue.mp4': asset(CIDS.blue, SECRETS.blue, '0s', '8s', 'public.mpeg-4'),
    'green.mp4': asset(CIDS.green, 'Green', '0s', '8s', 'public.mpeg-4', { audio: false }),
    'yellow.mp4': asset(CIDS.yellow, 'Yellow', '0s', '8s', 'public.mpeg-4'),
    'tone.wav': asset(CIDS.tone, 'Tone', '0s', '8s', 'com.microsoft.waveform-audio', { video: false, audio: true }),
    'ramp.mp4': asset(CIDS.ramp, 'Ramp', '0s', '8s', 'public.mpeg-4', { audio: false }),
  };
  fs.mkdirSync(path.join(bundleDir, 'Event 1', 'Original Media'), { recursive: true });
  for (const [fname, file] of Object.entries(mediaFiles)) {
    const rep = event.obj('FFMediaRep', { projectRelativePath: `Original Media/${fname}`, remoteURL: null, fileSize: fs.statSync(file).size, repType: 'original-media' });
    event.rel(assets[fname], 'originalMediaRep', [rep]);
    fs.copyFileSync(file, path.join(bundleDir, 'Event 1', 'Original Media', fname));
  }

  // 1) Referenced compound clip (unclippedStart = 3600s):
  //    0..4s red (with inner green overlay on lane 1 at 1..3s and inner tone on lane -1 at 0..4s)
  //    4..8s blue
  {
    const overlay = addMediaClip(event, CIDS.green, '0s', '2s', { id: 'INNER-GREEN', lane: 1, anchor: '{(0s),(3601s)}' });
    const innerAudio = addMediaClip(event, CIDS.tone, '0s', '4s', { id: 'INNER-TONE', lane: -1, anchor: '{(0s),(3600s)}' });
    const cRed = addMediaClip(event, CIDS.red, '3600s', '4s', { id: 'INNER-RED', name: SECRETS.red, connected: [overlay, innerAudio] });
    const cBlue = addMediaClip(event, CIDS.blue, '0s', '4s', { id: 'INNER-BLUE', name: SECRETS.blue });
    const prim = event.obj('FFAnchoredCollection', { isCompoundClip: 1, isSpine: 1, unclippedStart: '3600s' });
    event.rel(prim, 'containedItems', [cRed, cBlue]);
    const info = event.obj('FFSequenceInfo', { mediaRange: '{(3600s),(8s)}', timecodeFrameDuration: '1/25s', videoFormatKey: 'FFVideoFormat1080p25', audioSampleRate: 48000 });
    const seq = event.obj('FFAnchoredSequence', { displayName: SECRETS.comp, mediaIdentifier: CIDS.refComp });
    event.rel(seq, 'primaryObject', [prim]);
    event.rel(seq, 'sequenceInfo', [info]);
  }

  // 2) Multicam clip (FFAnchoredStack, unclippedStart = 10s):
  //    Angle A (red + 440Hz, origin 10s), Angle B (blue + 880Hz, origin 10s), Angle C (green + tone 660Hz, origin 11s)
  {
    const a1 = event.obj('FFAnchoredAngle', { angleID: CIDS.angleA, displayName: SECRETS.angleA, unclippedStart: '10s' });
    event.rel(a1, 'containedItems', [addMediaClip(event, CIDS.red, '3600s', '6s', { id: 'MC-A-RED' })]);
    const a2 = event.obj('FFAnchoredAngle', { angleID: CIDS.angleB, displayName: SECRETS.angleB, unclippedStart: '10s' });
    event.rel(a2, 'containedItems', [addMediaClip(event, CIDS.blue, '0s', '6s', { id: 'MC-B-BLUE' })]);
    const a3 = event.obj('FFAnchoredAngle', { angleID: CIDS.angleC, displayName: SECRETS.angleC, unclippedStart: '11s' });
    const a3Tone = addMediaClip(event, CIDS.tone, '0s', '5s', { id: 'MC-C-TONE', lane: -1, anchor: '{(0s),(0s)}' });
    event.rel(a3, 'containedItems', [addMediaClip(event, CIDS.green, '0s', '5s', { id: 'MC-C-GREEN', connected: [a3Tone] })]);
    const stack = event.obj('FFAnchoredStack', { unclippedStart: '10s' });
    event.rel(stack, 'multiCamItems', [a1, a2, a3]);
    const info = event.obj('FFSequenceInfo', { mediaRange: '{(10s),(6s)}', timecodeFrameDuration: '1/25s', videoFormatKey: 'FFVideoFormat1080p25', audioSampleRate: 48000 });
    const seq = event.obj('FFAnchoredSequence', { displayName: SECRETS.multi, mediaIdentifier: CIDS.refMulti });
    event.rel(seq, 'primaryObject', [stack]);
    event.rel(seq, 'sequenceInfo', [info]);
  }

  // 3) Synchronized clip (storyline shape, isSyncronized: 1): green video + synced 660Hz tone on lane -1
  {
    const syncedAudio = addMediaClip(event, CIDS.tone, '0s', '4s', { id: 'SYNC-AUDIO', lane: -1, anchor: '{(0s),(0s)}' });
    const syncedVideo = addMediaClip(event, CIDS.green, '0s', '4s', { id: 'SYNC-VIDEO', connected: [syncedAudio] });
    const prim = event.obj('FFAnchoredCollection', { isSyncronized: 1, isSpine: 1, unclippedStart: '0s' });
    event.rel(prim, 'containedItems', [syncedVideo]);
    const info = event.obj('FFSequenceInfo', { mediaRange: '{(0s),(4s)}', timecodeFrameDuration: '1/25s', videoFormatKey: 'FFVideoFormat1080p25', audioSampleRate: 48000 });
    const seq = event.obj('FFAnchoredSequence', { displayName: SECRETS.sync, mediaIdentifier: CIDS.refSync });
    event.rel(seq, 'primaryObject', [prim]);
    event.rel(seq, 'sequenceInfo', [info]);
  }

  // 3b) Synchronized clip (direct clip-collection shape, isSyncronized: 1, containedItems = media component, anchoredItems = synced audio)
  {
    const syncedAudio = addMediaClip(event, CIDS.tone, '0s', '4s', { id: 'SYNCD-AUDIO', lane: -1, anchor: '{(0s),(0s)}' });
    const prim = event.obj('FFAnchoredCollection', { isSyncronized: 1, unclippedStart: '0s', clippedRange: '{(0s),(4s)}' }, 'SYNCD-VIDEO');
    const comp = event.obj('FFAnchoredMediaComponent', {});
    event.rel(comp, 'media', [event.obj('FFAssetRef', { mediaIdentifier: CIDS.green })]);
    event.rel(prim, 'containedItems', [comp]);
    event.rel(prim, 'anchoredItems', [syncedAudio]);
    const info = event.obj('FFSequenceInfo', { mediaRange: '{(0s),(4s)}', timecodeFrameDuration: '1/25s', videoFormatKey: 'FFVideoFormat1080p25', audioSampleRate: 48000 });
    const seq = event.obj('FFAnchoredSequence', { displayName: SECRETS.sync, mediaIdentifier: CIDS.refSyncDirect });
    event.rel(seq, 'primaryObject', [prim]);
    event.rel(seq, 'sequenceInfo', [info]);
  }

  // 4) Nested compounds depth 3: refNest1 -> refNest2 -> refNest3 -> blue clip (with -3 dB inner gain)
  {
    const p3 = event.obj('FFAnchoredCollection', { isCompoundClip: 1, isSpine: 1, unclippedStart: '0s' });
    event.rel(p3, 'containedItems', [addMediaClip(event, CIDS.blue, '0s', '4s', { id: 'NEST3-BLUE', gain: 0.7079 })]);
    const s3 = event.obj('FFAnchoredSequence', { mediaIdentifier: CIDS.refNest3 });
    event.rel(s3, 'primaryObject', [p3]);

    const p2 = event.obj('FFAnchoredCollection', { isCompoundClip: 1, isSpine: 1, unclippedStart: '0s' });
    event.rel(p2, 'containedItems', [addRefClip(event, CIDS.refNest3, '0s', '4s', { id: 'NEST2-REF' })]);
    const s2 = event.obj('FFAnchoredSequence', { mediaIdentifier: CIDS.refNest2 });
    event.rel(s2, 'primaryObject', [p2]);

    const p1 = event.obj('FFAnchoredCollection', { isCompoundClip: 1, isSpine: 1, unclippedStart: '0s' });
    event.rel(p1, 'containedItems', [addRefClip(event, CIDS.refNest2, '0s', '4s', { id: 'NEST1-REF' })]);
    const s1 = event.obj('FFAnchoredSequence', { mediaIdentifier: CIDS.refNest1 });
    event.rel(s1, 'primaryObject', [p1]);
  }

  // 5) Cyclic compounds: refCycA -> refCycB -> refCycA
  {
    const pa = event.obj('FFAnchoredCollection', { isCompoundClip: 1, isSpine: 1, unclippedStart: '0s' });
    event.rel(pa, 'containedItems', [addRefClip(event, CIDS.refCycB, '0s', '4s', { id: 'CYC-A-REF' })]);
    const sa = event.obj('FFAnchoredSequence', { mediaIdentifier: CIDS.refCycA });
    event.rel(sa, 'primaryObject', [pa]);

    const pb = event.obj('FFAnchoredCollection', { isCompoundClip: 1, isSpine: 1, unclippedStart: '0s' });
    event.rel(pb, 'containedItems', [addRefClip(event, CIDS.refCycA, '0s', '4s', { id: 'CYC-B-REF' })]);
    const sb = event.obj('FFAnchoredSequence', { mediaIdentifier: CIDS.refCycB });
    event.rel(sb, 'primaryObject', [pb]);
  }

  // 6) Held media inside compounds: refHeldMix (0..2s yellow held, 2..4s blue), refHeldOnly (0..4s yellow held)
  {
    const pm = event.obj('FFAnchoredCollection', { isCompoundClip: 1, isSpine: 1, unclippedStart: '0s' });
    event.rel(pm, 'containedItems', [
      addMediaClip(event, CIDS.yellow, '0s', '2s', { id: 'HELD-INNER-Y' }),
      addMediaClip(event, CIDS.blue, '0s', '2s', { id: 'HELD-INNER-B' }),
    ]);
    const sm = event.obj('FFAnchoredSequence', { mediaIdentifier: CIDS.refHeldMix });
    event.rel(sm, 'primaryObject', [pm]);

    const po = event.obj('FFAnchoredCollection', { isCompoundClip: 1, isSpine: 1, unclippedStart: '0s' });
    event.rel(po, 'containedItems', [addMediaClip(event, CIDS.yellow, '0s', '4s', { id: 'HELD-ONLY-Y' })]);
    const so = event.obj('FFAnchoredSequence', { mediaIdentifier: CIDS.refHeldOnly });
    event.rel(so, 'primaryObject', [po]);
  }

  event.write(path.join(bundleDir, 'Event 1', 'CurrentVersion.fcpevent'));

  function writeProject(folder, projId, name, totalSec, buildSpine) {
    const p = new ObjectDb();
    const items = buildSpine(p);
    const spine = p.obj('FFAnchoredCollection', { isSpine: 1, unclippedStart: '0s' });
    p.rel(spine, 'containedItems', items);
    const info = p.obj('FFSequenceInfo', { mediaRange: `{(0s),(${totalSec}s)}`, timecodeFrameDuration: '1/25s', videoFormatKey: 'FFVideoFormat1080p25', audioSampleRate: 48000 });
    const seq = p.obj('FFAnchoredSequence', { displayName: name, mediaIdentifier: `SEQ-${projId}` });
    p.rel(seq, 'primaryObject', [spine]);
    p.rel(seq, 'sequenceInfo', [info]);
    p.write(path.join(bundleDir, 'Event 1', folder, 'CurrentVersion.fcpevent'));
  }

  // P-COMP: starts on referenced compound at sourceStart 3600s for 5s (v2 trims to 4s).
  // Inner: 0..4s red, 1..3s inner lane 1 green, 0..4s inner lane -1 tone, 4..5s blue.
  // Outer connected clip on lane 1: blue at 2..3s (must sit ABOVE inner lane 1 green!).
  writeProject('ProjComp', CIDS.pComp, 'Proj Comp', v2 ? 4 : 5, (p) => {
    const outerOver = addMediaClip(p, CIDS.blue, '0s', '1s', { id: 'OUTER-BLUE', lane: 1, anchor: '{(0s),(3602s)}' });
    return [addRefClip(p, CIDS.refComp, '3600s', v2 ? '4s' : '5s', { id: 'OUTER-COMP', connected: [outerOver] })];
  });

  // P-INLINE: inline FFAnchoredCollection with isCompoundClip: 1, unclippedStart: 100s, clippedRange: {(102s),(3s)}.
  // Inner ramp clip starts at 0s (corresponding to 100s) -> outer starts 2s into ramp (frame 50: lum = (50*8) mod 256 = 144)!
  writeProject('ProjInline', CIDS.pInline, 'Proj Inline', 3, (p) => {
    const inline = p.obj('FFAnchoredCollection', {
      isCompoundClip: 1, displayName: SECRETS.inline, unclippedStart: '100s', clippedRange: '{(102s),(3s)}',
    }, 'INLINE-COMP');
    p.rel(inline, 'containedItems', [addMediaClip(p, CIDS.ramp, '0s', '6s', { id: 'INLINE-RAMP' })]);
    return [inline];
  });

  // P-MULTI-A: multicam clip, activeVideo = Angle A (red), activeAudio = Angle B (880Hz), sourceStart = 10s, dur = 4s.
  writeProject('ProjMultiA', CIDS.pMultiA, 'Proj Multi A', 4, (p) => [
    addRefClip(p, CIDS.refMulti, '10s', '4s', {
      id: 'OUTER-MC-A',
      extra: { activeVideoAngleID: CIDS.angleA, activeAudioAngleID: CIDS.angleB },
    }),
  ]);

  // P-MULTI-B: two multicam cuts in sequence:
  //   0..2s: mcActiveVideoAngleID = Angle B (blue), audio via FFAnchoredAngleAudioComponentSource = Angle A (440Hz)
  //   2..4s: activeVideoAngleID = Angle C (green, origin 11s -> at sourceStart 11s plays 0..2s of Angle C + 660Hz tone)
  writeProject('ProjMultiB', CIDS.pMultiB, 'Proj Multi B', 4, (p) => {
    const audioComp = p.obj('FFAnchoredAngleAudioComponentSource', { angleID: CIDS.angleA, anchorPair: '{(10s),(10s)}', anchoredLane: -1 });
    return [
      addRefClip(p, CIDS.refMulti, '10s', '2s', { id: 'OUTER-MC-B1', extra: { mcActiveVideoAngleID: CIDS.angleB }, components: [audioComp] }),
      addRefClip(p, CIDS.refMulti, '11s', '2s', { id: 'OUTER-MC-B2', extra: { activeVideoAngleID: CIDS.angleC } }),
    ];
  });

  // P-SYNC & P-SYNC-DIRECT: synchronized clips (green video + synced 660Hz audio)
  writeProject('ProjSync', CIDS.pSync, 'Proj Sync', 4, (p) => [
    addRefClip(p, CIDS.refSync, '0s', '4s', { id: 'OUTER-SYNC' }),
  ]);
  writeProject('ProjSyncDirect', CIDS.pSyncDirect, 'Proj Sync Direct', 4, (p) => [
    addRefClip(p, CIDS.refSyncDirect, '0s', '4s', { id: 'OUTER-SYNCD' }),
  ]);

  // P-NESTED: depth-3 nested compound with outer -6 dB gain (0.5012) + inner -3 dB -> ~-9 dB, plus fade in (0.4s = 10/25 exact frames)
  writeProject('ProjNested', CIDS.pNested, 'Proj Nested', 4, (p) => [
    addRefClip(p, CIDS.refNest1, '0s', '4s', { id: 'OUTER-NEST', gain: 0.5012, fadeIn: 0.4 }),
  ]);

  // P-CYCLE: cyclic compound reference
  writeProject('ProjCycle', CIDS.pCycle, 'Proj Cycle', 4, (p) => [
    addRefClip(p, CIDS.refCycA, '0s', '4s', { id: 'OUTER-CYC' }),
  ]);

  // P-HELD-MIX & P-HELD-ONLY
  writeProject('ProjHeldMix', CIDS.pHeldMix, 'Proj Held Mix', 4, (p) => [
    addRefClip(p, CIDS.refHeldMix, '0s', '4s', { id: 'OUTER-HELD-MIX' }),
  ]);
  writeProject('ProjHeldOnly', CIDS.pHeldOnly, 'Proj Held Only', 4, (p) => [
    addRefClip(p, CIDS.refHeldOnly, '0s', '4s', { id: 'OUTER-HELD-ONLY' }),
  ]);

  // P-DISABLED: disabled compound clip (playEnable: 0) over nothing, followed by red clip
  writeProject('ProjDisabled', CIDS.pDisabled, 'Proj Disabled', 4, (p) => [
    addRefClip(p, CIDS.refComp, '3600s', '2s', { id: 'OUTER-DISABLED', disabled: true }),
    addMediaClip(p, CIDS.red, '3600s', '2s', { id: 'AFTER-DISABLED' }),
  ]);

  return bundleDir;
}

const files = {};
const ids = {};
let bundleV1;
let bundleV2;
let d;

async function meanOf(file) {
  const { stdout } = await ff(['-i', file, '-frames:v', '1', '-vf', 'scale=1:1:flags=area', '-f', 'rawvideo', '-pix_fmt', 'rgb24', 'pipe:1']);
  return [...stdout.subarray(0, 3)];
}
function nameOf([r, g, b]) {
  if (Math.max(r, g, b) < 40) return 'black';
  if (r > 150 && g > 150 && b < 90) return 'yellow';
  if (r > 150 && g < 90 && b < 90) return 'red';
  if (b > 150 && r < 90 && g < 90) return 'blue';
  if (g > 90 && r < 90 && b < 90) return 'green';
  return `rgb(${r},${g},${b})`;
}
async function colourAt(file, t) {
  const { stdout } = await ff(['-ss', String(t), '-i', file, '-frames:v', '1', '-vf', 'scale=1:1:flags=area', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-']);
  return nameOf(stdout);
}
async function soundOf(file) {
  const { stdout } = await ff(['-i', file, '-vn', '-ac', '1', '-ar', '8000', '-f', 'f32le', '-']);
  const x = new Float32Array(stdout.buffer, stdout.byteOffset, stdout.byteLength / 4);
  return (t, f, w = 0.2) => {
    const a = Math.round(t * 8000);
    const n = Math.round(w * 8000);
    const k = 2 * Math.cos((2 * Math.PI * f) / 8000);
    let s1 = 0; let s2 = 0;
    for (let i = a; i < a + n && i < x.length; i++) { const s = x[i] + k * s1 - s2; s2 = s1; s1 = s; }
    return Math.sqrt(Math.max(0, s1 * s1 + s2 * s2 - k * s1 * s2)) / (n / 2);
  };
}
const toneAt = (hear, t) => {
  const p = Object.fromEntries([440, 550, 660, 880].map((f) => [f, hear(t, f)]));
  const [f, top] = Object.entries(p).sort((a, b) => b[1] - a[1])[0];
  return top > 0.02 ? Number(f) : null;
};

const api = (p, opts = {}) => request(`http://127.0.0.1:${d.port}${p}`, opts);
async function settledStills(list) {
  const t0 = Date.now();
  for (;;) {
    const r = await api('/api/board/stills', { method: 'POST', body: { stills: list }, headers: board(d) });
    assert.equal(r.status, 200, r.text);
    if (!r.json.stills.some((x) => x.status === 'pending' || x.status === 'waiting') || Date.now() - t0 > 120000) return r.json.stills;
    await new Promise((res) => setTimeout(res, 50));
  }
}
async function fetchStill(url, name) {
  const res = await api(url, { headers: forged(d) });
  assert.equal(res.status, 200, `${url}: ${res.status}`);
  const file = path.join(dir, name);
  fs.writeFileSync(file, res.body);
  return file;
}

before(async () => {
  fs.mkdirSync(path.join(dir, 'footage'), { recursive: true });
  for (const [name, args] of Object.entries(MEDIA)) {
    files[name] = path.join(dir, 'footage', name);
    await ff([...args, files[name]]);
  }
  bundleV1 = makeCompoundLibrary(path.join(dir, 'V1', 'Compound.fcpbundle'), files);
  bundleV2 = makeCompoundLibrary(path.join(dir, 'V2', 'Compound.fcpbundle'), files, { v2: true });
  d = await startTestDaemon('fcp-compound', { loadLimit: 1000, fcpWatch: false });
  d.store.createProject(DAEMON, { id: 'film' });
  d.store.addFolder(DAEMON, 'film', { path: path.join(dir, 'footage') });
  const env = extractorActor('probe', 'ffprobe', 'test');
  for (const [name, file] of Object.entries(files)) {
    const info = await inspect(file);
    ids[name] = info.hash;
    d.store.recordAsset(env, 'film', { id: info.hash, path: file, type: info.type, probe: probeOf(info) });
    if (name !== 'tone.wav') d.store.assetMedia(env, info.hash, { status: 'ready', serve: file, proxy: false });
  }
  // Hold yellow.mp4 wholly.
  assert.equal((await ownerPost(d, 'hold', { asset: ids['yellow.mp4'], hold: true })).status, 201);
});

after(async () => { await d?.stop(); });

test('reader records referenced compound, multicam, sync and inline compound clips with cycle guard, keeps compat mode identical and leaks no class P names', () => {
  const compat = JSON.parse(toJson(readLibrary(bundleV1, { compat: true })));
  assert.equal(compat.references, undefined, 'compat mode has no references');
  const compatInline = compat.projects.find((p) => p.id === CIDS.pInline).timeline[0];
  assert.equal(compatInline.inner, undefined, 'compat mode has no inline inner');
  const compatMulti = compat.projects.find((p) => p.id === CIDS.pMultiA).timeline[0];
  assert.equal(compatMulti.videoAngle, undefined, 'compat mode has no videoAngle');
  assert.equal(compatMulti.audioAngles, undefined, 'compat mode has no audioAngles');

  const doc = JSON.parse(toJson(readLibrary(bundleV1)));
  // No class P names leaked in redacted mode.
  const raw = JSON.stringify(doc);
  for (const secret of Object.values(SECRETS)) assert.ok(!raw.includes(secret), `leaked class P name: ${secret}`);

  // All projects keep timingCheck matching and outer compound/reference items intact.
  assert.equal(doc.projects.length, 11);
  for (const p of doc.projects) assert.equal(p.timingCheck.match, true, `timingCheck for ${p.id}: ${JSON.stringify(p.timingCheck)}`);

  // Deduplicated doc.references with accurate kinds, originR, and multicam angles.
  assert.ok(Array.isArray(doc.references) && doc.references.length >= 9);
  const byRef = new Map(doc.references.map((r) => [r.id, r]));
  assert.equal(byRef.get(CIDS.refComp).kind, 'compound');
  assert.equal(byRef.get(CIDS.refComp).originR, '3600s');
  assert.equal(byRef.get(CIDS.refComp).timeline.length, 2);
  assert.equal(byRef.get(CIDS.refSync).kind, 'sync');
  assert.equal(byRef.get(CIDS.refSyncDirect).kind, 'sync');
  assert.equal(byRef.get(CIDS.refSyncDirect).timeline.length, 1);
  assert.equal(byRef.get(CIDS.refSyncDirect).timeline[0].connected?.length, 1);

  const mc = byRef.get(CIDS.refMulti);
  assert.equal(mc.kind, 'multicam');
  assert.equal(mc.originR, '10s');
  assert.deepEqual(mc.angles.map((a) => [a.id, a.enabled, a.originR]), [
    [CIDS.angleA, true, '10s'],
    [CIDS.angleB, true, '10s'],
    [CIDS.angleC, true, '11s'],
  ]);
  assert.ok(mc.angles.every((a) => a.name === undefined), 'angle names are class P and redacted');

  // Outer item metadata: refKind and multicam active video/audio angles.
  const pMultiA = doc.projects.find((p) => p.id === CIDS.pMultiA).timeline[0];
  assert.deepEqual([pMultiA.refKind, pMultiA.videoAngle, pMultiA.audioAngles], ['multicam', CIDS.angleA, [CIDS.angleB]]);
  const pMultiB = doc.projects.find((p) => p.id === CIDS.pMultiB).timeline;
  assert.deepEqual([pMultiB[0].refKind, pMultiB[0].videoAngle, pMultiB[0].audioAngles], ['multicam', CIDS.angleB, [CIDS.angleA]]);
  assert.deepEqual([pMultiB[1].refKind, pMultiB[1].videoAngle], ['multicam', CIDS.angleC]);

  // Inline compound carries inner storyline and originR.
  const pInline = doc.projects.find((p) => p.id === CIDS.pInline).timeline[0];
  assert.equal(pInline.kind, 'compound');
  assert.equal(pInline.inner.originR, '100s');
  assert.equal(pInline.inner.timeline.length, 1);

  // Cyclic reference terminates safely and is present without infinite recursion.
  assert.ok(byRef.has(CIDS.refCycA) && byRef.has(CIDS.refCycB));

  // diffCopies still works cleanly on projects with compound clips.
  const diff = diffCopies(bundleV1, bundleV2);
  const compDiff = diff.projects.find((p) => p.project.new.id === CIDS.pComp);
  assert.ok(compDiff && compDiff.steps.some((s) => s.step === 'clip.trimmed' && s.id === 'OUTER-COMP'));
});

test('connector emits distinct reference sequence assets, observations, and outer ref_sequence links; import counts only real projects', async () => {
  assert.equal(PLAN_VERSION, 3);
  assert.notEqual(refSequenceAssetId(CIDS.pComp), sequenceAssetId(CIDS.pComp));
  const res = await request(`http://127.0.0.1:${d.port}/api/import/fcp`, {
    method: 'POST', headers: bearer(d.leadToken), body: { project: 'film', bundle: bundleV1 },
  });
  assert.equal(res.status, 201, res.text);
  assert.equal(res.json.sequences, 11, 'only real projects counted as sequences');
  assert.equal(res.json.assets.added, 6, 'only media assets counted');

  // Check outer placement carries ref_sequence, source_start, video_angle, audio_angles.
  const multiAPlacements = d.store.listObservations({ project: 'film', asset: sequenceAssetId(CIDS.pMultiA), name: 'fcp.placement', full: true });
  assert.equal(multiAPlacements.length, 1);
  assert.deepEqual(
    [multiAPlacements[0].value.ref_sequence, multiAPlacements[0].value.source_start, multiAPlacements[0].value.video_angle, multiAPlacements[0].value.audio_angles],
    [refSequenceAssetId(CIDS.refMulti), '10', CIDS.angleA, [CIDS.angleB]],
  );

  // Check reference sequence fcp.sequence observation carries is_reference: true, ref_kind, origin, angles.
  const [mcSeq] = d.store.listObservations({ project: 'film', asset: refSequenceAssetId(CIDS.refMulti), name: 'fcp.sequence', full: true });
  assert.equal(mcSeq.value.is_reference, true);
  assert.equal(mcSeq.value.ref_kind, 'multicam');
  assert.equal(mcSeq.value.origin, '10');
  assert.equal(mcSeq.value.angles.length, 3);
});

test('GET /api/board/film excludes reference sequences and lists only real projects', async () => {
  const res = await api('/api/board/film?project=film', { headers: board(d) });
  assert.equal(res.status, 200, res.text);
  const seqs = res.json.projects.map((p) => p.sequence);
  assert.equal(seqs.length, 11);
  assert.ok(!seqs.includes(refSequenceAssetId(CIDS.refComp)));
  assert.ok(!seqs.includes(refSequenceAssetId(CIDS.refMulti)));
  assert.ok(!seqs.includes(refSequenceAssetId(CIDS.refSync)));
  // Owner film op refuses a reference sequence id.
  const bad = await ownerPost(d, 'film', { project: 'film', sequences: [refSequenceAssetId(CIDS.refComp)] });
  assert.equal(bad.status, 404);
});

test('preview planner expands compound, inline, nested, sync and multicam clips with hierarchical lanes, volume/disabled propagation, cycle fallback and holds', () => {
  const runId = d.store.listObservations({ project: 'film', asset: sequenceAssetId(CIDS.pComp), name: 'fcp.sequence' })[0].run;

  // 1) P-COMP: 0..1 red, 1..2 inner green (lane [0,1]), 2..3 outer blue (lane [1] > [0,1]), 3..4 red, 4..5 blue.
  const vComp = sequenceVersion(d.store, 'film', sequenceAssetId(CIDS.pComp), runId);
  const wComp = cutWindow(vComp, seconds(0), seconds(5));
  const pics = wComp.pictures.map((p) => [p.from.toString(), p.to.toString(), p.black ?? Object.keys(ids).find((k) => ids[k] === p.file)]);
  assert.deepEqual(pics, [
    ['0', '1', 'red.mp4'],
    ['1', '2', 'green.mp4'],
    ['2', '3', 'blue.mp4'],
    ['3', '4', 'red.mp4'],
    ['4', '5', 'blue.mp4'],
  ]);
  // Inner lane -1 tone (0..4s) is heard along with clip audio.
  assert.ok(wComp.sounds.some((s) => s.file === ids['tone.wav'] && s.from.toString() === '0' && s.to.toString() === '4'));

  // 2) P-NESTED: depth 3 expands to blue with combined gain (~-9 dB) and outer fadeIn 0.4s.
  const vNest = sequenceVersion(d.store, 'film', sequenceAssetId(CIDS.pNested), runId);
  const wNest = cutWindow(vNest, seconds(0), seconds(4));
  assert.equal(wNest.pictures[0].file, ids['blue.mp4']);
  assert.ok(wNest.sounds.length === 1 && wNest.sounds[0].gain < -8.5 && wNest.sounds[0].gain > -9.5, `combined dB: ${wNest.sounds[0]?.gain}`);
  assert.equal(wNest.sounds[0].fade?.in, 0.4);

  // 3) P-CYCLE: safe fallback to opaque ('not expanded') without hanging.
  const vCyc = sequenceVersion(d.store, 'film', sequenceAssetId(CIDS.pCycle), runId);
  const wCyc = cutWindow(vCyc, seconds(0), seconds(4));
  assert.equal(wCyc.pictures[0].black, 'not expanded');

  // 4) P-DISABLED: 0..2s disabled compound plays nothing; 2..4s red plays.
  const vDis = sequenceVersion(d.store, 'film', sequenceAssetId(CIDS.pDisabled), runId);
  const wDis = cutWindow(vDis, seconds(0), seconds(4));
  assert.deepEqual(wDis.pictures.map((p) => [p.from.toString(), p.to.toString(), p.black ?? Object.keys(ids).find((k) => ids[k] === p.file)]), [
    ['0', '2', 'nothing'],
    ['2', '4', 'red.mp4'],
  ]);

  // 5) Held media inside compound is blacked and silenced by cutWindow.
  const holdOf = (f) => d.store.heldOf(f);
  const vHeld = sequenceVersion(d.store, 'film', sequenceAssetId(CIDS.pHeldMix), runId);
  const wHeld = cutWindow(vHeld, seconds(0), seconds(4), { holdOf });
  assert.deepEqual(wHeld.pictures.map((p) => [p.from.toString(), p.to.toString(), p.black ?? Object.keys(ids).find((k) => ids[k] === p.file)]), [
    ['0', '2', 'held'],
    ['2', '4', 'blue.mp4'],
  ]);
  assert.ok(wHeld.sounds.every((s) => s.file !== ids['yellow.mp4']), 'held sound silenced');
});

test('POST /api/board/stills draws projects starting on compound, inline, multicam, sync and nested clips, enforces holds and falls back on cycles', async () => {
  const ask = (pid, out = 4) => ({ project: 'film', recipe: 'range', of: { asset: sequenceAssetId(pid), in: 0, out } });
  const batch = [
    ask(CIDS.pComp, 5),
    ask(CIDS.pInline, 3),
    ask(CIDS.pMultiA, 4),
    ask(CIDS.pMultiB, 4),
    ask(CIDS.pSync, 4),
    ask(CIDS.pSyncDirect, 4),
    ask(CIDS.pNested, 4),
    ask(CIDS.pCycle, 4),
    ask(CIDS.pHeldMix, 4),
    ask(CIDS.pHeldOnly, 4),
  ];
  const res = await settledStills(batch);
  assert.equal(res[0].status, 'ready', JSON.stringify(res[0]));
  assert.equal(res[1].status, 'ready', JSON.stringify(res[1]));
  assert.equal(res[2].status, 'ready', JSON.stringify(res[2]));
  assert.equal(res[3].status, 'ready', JSON.stringify(res[3]));
  assert.equal(res[4].status, 'ready', JSON.stringify(res[4]));
  assert.equal(res[5].status, 'ready', JSON.stringify(res[5]));
  assert.equal(res[6].status, 'ready', JSON.stringify(res[6]));
  assert.deepEqual([res[7].status, res[7].why], ['none', 'not opened'], 'cyclic compound answers not opened');
  assert.equal(res[8].status, 'ready', 'held-mix skips held first clip and draws second blue clip');
  assert.deepEqual([res[9].status, res[9].why], ['none', 'held'], 'held-only compound answers held');

  const rgb = async (idx, name) => meanOf(await fetchStill(res[idx].url, name));
  assert.equal(nameOf(await rgb(0, 'comp.jpg')), 'red', 'P-COMP first frame is red');
  // P-INLINE starts 2s into ramp (102s - 100s = 2s = frame 50 -> luminance (50*8) % 256 = 144).
  const rampRgb = await rgb(1, 'inline.jpg');
  assert.ok(Math.abs(rampRgb[0] - ((50 * 8) % 256)) < 24, `inline sourceStart - unclippedStart frame 50: ${rampRgb}`);
  assert.equal(nameOf(await rgb(2, 'multi-a.jpg')), 'red', 'P-MULTI-A active video is Angle A (red)');
  assert.equal(nameOf(await rgb(3, 'multi-b.jpg')), 'blue', 'P-MULTI-B active video is Angle B (blue)');
  assert.equal(nameOf(await rgb(4, 'sync.jpg')), 'green', 'P-SYNC first frame is green');
  assert.equal(nameOf(await rgb(5, 'syncd.jpg')), 'green', 'P-SYNC-DIRECT first frame is green');
  assert.equal(nameOf(await rgb(6, 'nested.jpg')), 'blue', 'P-NESTED depth-3 first frame is blue');
  assert.equal(nameOf(await rgb(8, 'held-mix.jpg')), 'blue', 'P-HELD-MIX skips held yellow to blue');
});

test('rendered previews verify multicam active video and separate audio angles, angle switching, sync audio and compound layers', async () => {
  const makePrev = async (pid, out) => {
    const r = await api('/api/board/preview', {
      method: 'POST', headers: board(d),
      body: { project: 'film', recipe: 'range', of: { asset: sequenceAssetId(pid), in: 0, out } },
    });
    assert.equal(r.status, 201, r.text);
    await d.previews.idle();
    const st = d.previews.status(r.json.id);
    assert.equal(st.status, 'ready', JSON.stringify(st));
    return st.file;
  };

  // P-MULTI-A: red video (Angle A) + 880 Hz audio (Angle B).
  const fA = await makePrev(CIDS.pMultiA, 3);
  assert.equal(await colourAt(fA, 1), 'red');
  assert.equal(toneAt(await soundOf(fA), 1), 880);

  // P-MULTI-B: 0..2s blue video (Angle B) + 440 Hz audio (Angle A via FFAnchoredAngleAudioComponentSource);
  //            2..4s green video (Angle C, origin 11s) + 660 Hz tone (Angle C).
  const fB = await makePrev(CIDS.pMultiB, 4);
  assert.deepEqual([await colourAt(fB, 1), await colourAt(fB, 3)], ['blue', 'green']);
  const hB = await soundOf(fB);
  assert.deepEqual([toneAt(hB, 1), toneAt(hB, 3)], [440, 660]);

  // P-SYNC: green video + synced 660 Hz audio.
  const fSync = await makePrev(CIDS.pSync, 3);
  assert.equal(await colourAt(fSync, 1), 'green');
  assert.equal(toneAt(await soundOf(fSync), 1), 660);

  // P-COMP: 0.5 red, 1.5 inner green, 2.5 outer blue (above inner green), 3.5 red, 4.5 blue.
  const fComp = await makePrev(CIDS.pComp, 5);
  assert.deepEqual(
    await Promise.all([0.5, 1.5, 2.5, 3.5, 4.5].map((t) => colourAt(fComp, t))),
    ['red', 'green', 'blue', 'red', 'blue'],
  );
});

test('sceneRanges expands compound, multicam and sync placements and withholds held inner media from agents', async () => {
  const chosen = await ownerPost(d, 'film', {
    project: 'film',
    sequences: [CIDS.pComp, CIDS.pMultiA, CIDS.pHeldMix].map(sequenceAssetId),
    names: ['Comp Section', 'Multi Section', 'Held Section'],
  });
  assert.equal(chosen.status, 201, chosen.text);
  const story = (await api('/api/board/story?project=film', { headers: board(d) })).json;
  const [compScene, multiScene, heldScene] = story.film.children;

  // Owner reads Comp Section: expanded inner clips + outer lane 1 clip.
  const ownerComp = (await api(`/api/board/scene?project=film&scene=${compScene.id}`, { headers: board(d) })).json;
  assert.ok(ownerComp.ranges.some((r) => r.sources.some((u) => u.includes(mediaAssetId(CIDS.red)))), JSON.stringify(ownerComp.ranges));
  assert.ok(ownerComp.ranges.some((r) => r.sources.some((u) => u.includes(mediaAssetId(CIDS.green))) && r.lane === 1), 'inner lane 1 overlay');
  assert.ok(ownerComp.ranges.some((r) => r.sources.some((u) => u.includes(mediaAssetId(CIDS.blue))) && r.scene_in_s === 4 && r.scene_out_s === 5), 'inner second clip 4..5s');

  // Owner reads Multi Section: active Angle A (red) and active audio Angle B (blue), NOT inactive Angle C (green/tone).
  const ownerMulti = (await api(`/api/board/scene?project=film&scene=${multiScene.id}`, { headers: board(d) })).json;
  const multiText = JSON.stringify(ownerMulti.ranges);
  assert.ok(multiText.includes(mediaAssetId(CIDS.red)), 'Angle A present');
  assert.ok(multiText.includes(mediaAssetId(CIDS.blue)), 'Angle B present');
  assert.ok(!multiText.includes(mediaAssetId(CIDS.green)) && !multiText.includes(mediaAssetId(CIDS.tone)), 'inactive Angle C excluded');

  // Agent reads Held Section: held yellow clip inside compound is withheld, unheld blue clip is visible!
  const agent = await mint(d, 'agent-compound', ['read']);
  const agentHeld = await tool(d, agent, 'read', { uri: `cut0://scene/film/${heldScene.id}` });
  assert.equal(agentHeld.status, 200, agentHeld.text);
  assert.ok(!agentHeld.text.includes(ids['yellow.mp4']), 'held file id must not leak');
  assert.ok(!agentHeld.text.includes(mediaAssetId(CIDS.yellow)), 'held media id must not leak');
  assert.ok(agentHeld.json.ranges.some((r) => r.withheld && r.scene_in_s === 0 && r.scene_out_s === 2), JSON.stringify(agentHeld.json.ranges));
  assert.ok(agentHeld.json.ranges.some((r) => !r.withheld && r.scene_in_s === 2 && r.scene_out_s === 4 && r.files.some((u) => u.includes(ids['blue.mp4']))), JSON.stringify(agentHeld.json.ranges));
});

test('depth past MAX_REF_DEPTH, multicam default enabled angle, Flexo audio source dicts, outer lane 1 compound stacking, and held multicam angle', async () => {
  const bDir = path.join(dir, 'Extra', 'Extra.fcpbundle');
  fs.mkdirSync(bDir, { recursive: true });
  fs.writeFileSync(path.join(bDir, 'CurrentVersion.plist'), xmlPlist('<dict><key>catalogVersion</key><integer>1220</integer><key>catalogVersionBase</key><integer>1220</integer></dict>'));
  fs.writeFileSync(path.join(bDir, 'Settings.plist'), xmlPlist('<dict><key>libraryID</key><string>2F2F2F2F-0000-4000-8000-000000000002</string></dict>'));

  const lib = new ObjectDb();
  lib.obj('FFLibrary', {});
  const pDefs = [
    ['P-DEEP', 'ProjDeep'],
    ['P-MC-DEFAULT', 'ProjMcDefault'],
    ['P-MC-HELD', 'ProjMcHeld'],
    ['P-LANE1-COMP', 'ProjLane1Comp'],
  ];
  const recs = pDefs.map(([id, folder]) => lib.obj('FFSequenceRecord', { metadata: { 'FFLibraryItem.identifier': id }, relativePath: folder }));
  const ev = lib.obj('FFEventRecord', { metadata: { 'FFLibraryItem.identifier': 'EV-EXTRA' }, relativePath: 'Event 1' });
  lib.rel(ev, 'childItems', recs);
  lib.write(path.join(bDir, 'CurrentVersion.flexolibrary'));

  const event = new ObjectDb();
  event.obj('FFMediaEventProject', { displayName: 'Extra Event' });
  const mkAsset = (uid, name, uttype, audio = true) => event.obj('FFAsset', {
    mediaIdentifier: uid, displayName: name, mediaRange: '{(0s),(8s)}', timecodeFrameDuration: '1/25s', uttype,
    hasVideo: 1, hasAudio: audio ? 1 : 0, audioSampleRate: 48000, audioChannelCount: 2,
  });
  const aMap = {
    'red.mp4': mkAsset(CIDS.red, 'Red', 'public.mpeg-4'),
    'blue.mp4': mkAsset(CIDS.blue, 'Blue', 'public.mpeg-4'),
    'green.mp4': mkAsset(CIDS.green, 'Green', 'public.mpeg-4', false),
    'yellow.mp4': mkAsset(CIDS.yellow, 'Yellow', 'public.mpeg-4'),
  };
  fs.mkdirSync(path.join(bDir, 'Event 1', 'Original Media'), { recursive: true });
  for (const [fn, pk] of Object.entries(aMap)) {
    const rep = event.obj('FFMediaRep', { projectRelativePath: `Original Media/${fn}`, remoteURL: null, fileSize: fs.statSync(files[fn]).size, repType: 'original-media' });
    event.rel(pk, 'originalMediaRep', [rep]);
    fs.copyFileSync(files[fn], path.join(bDir, 'Event 1', 'Original Media', fn));
  }

  // Chain of depth 10: DEEP-0 -> DEEP-1 -> ... -> DEEP-9 -> red.mp4
  for (let i = 9; i >= 0; i--) {
    const prim = event.obj('FFAnchoredCollection', { isCompoundClip: 1, isSpine: 1, unclippedStart: '0s' });
    event.rel(prim, 'containedItems', [i === 9 ? addMediaClip(event, CIDS.red, '0s', '4s', { id: 'DEEP-LEAF' }) : addRefClip(event, `DEEP-${i + 1}`, '0s', '4s', { id: `DEEP-REF-${i}` })]);
    const s = event.obj('FFAnchoredSequence', { mediaIdentifier: `DEEP-${i}` });
    event.rel(s, 'primaryObject', [prim]);
  }

  // Multicam with disabled angle 0 (yellow), enabled angle 1 (green), enabled angle 2 (yellow held).
  {
    const a0 = event.obj('FFAnchoredAngle', { angleID: 'ANG-DIS', playEnable: 0, displayName: 'Disabled Secret' });
    event.rel(a0, 'containedItems', [addMediaClip(event, CIDS.red, '0s', '4s', { id: 'A0-R' })]);
    const a1 = event.obj('FFAnchoredAngle', { angleID: 'ANG-EN1', displayName: 'Enabled Secret' });
    event.rel(a1, 'containedItems', [addMediaClip(event, CIDS.green, '0s', '4s', { id: 'A1-G' })]);
    const a2 = event.obj('FFAnchoredAngle', { angleID: 'ANG-HELD', displayName: 'Held Secret' });
    event.rel(a2, 'containedItems', [addMediaClip(event, CIDS.yellow, '0s', '4s', { id: 'A2-Y' })]);
    const stack = event.obj('FFAnchoredStack', { unclippedStart: '0s' });
    event.rel(stack, 'containedItems', [a0, a1, a2]);
    const seq = event.obj('FFAnchoredSequence', { displayName: 'MC Default Secret', mediaIdentifier: 'REF-MC-DEF' });
    event.rel(seq, 'primaryObject', [stack]);
  }

  // Compound for outer lane 1 stacking test: inner lane 0 green (0..4s), inner lane 1 red (1..3s).
  {
    const over = addMediaClip(event, CIDS.red, '0s', '2s', { id: 'L1-IN-RED', lane: 1, anchor: '{(0s),(1s)}' });
    const base = addMediaClip(event, CIDS.green, '0s', '4s', { id: 'L1-IN-GREEN', connected: [over] });
    const prim = event.obj('FFAnchoredCollection', { isCompoundClip: 1, isSpine: 1, unclippedStart: '0s' });
    event.rel(prim, 'containedItems', [base]);
    const seq = event.obj('FFAnchoredSequence', { mediaIdentifier: 'REF-L1-COMP' });
    event.rel(seq, 'primaryObject', [prim]);
  }
  event.write(path.join(bDir, 'Event 1', 'CurrentVersion.fcpevent'));

  const writeP = (folder, pid, build) => {
    const p = new ObjectDb();
    const spine = p.obj('FFAnchoredCollection', { isSpine: 1, unclippedStart: '0s' });
    p.rel(spine, 'containedItems', build(p));
    const info = p.obj('FFSequenceInfo', { mediaRange: '{(0s),(4s)}', timecodeFrameDuration: '1/25s', videoFormatKey: 'FFVideoFormat1080p25', audioSampleRate: 48000 });
    const seq = p.obj('FFAnchoredSequence', { displayName: pid, mediaIdentifier: `SEQ-${pid}` });
    p.rel(seq, 'primaryObject', [spine]);
    p.rel(seq, 'sequenceInfo', [info]);
    p.write(path.join(bDir, 'Event 1', folder, 'CurrentVersion.fcpevent'));
  };

  writeP('ProjDeep', 'P-DEEP', (p) => [addRefClip(p, 'DEEP-0', '0s', '4s', { id: 'OUTER-DEEP' })]);
  // Default video angle (none specified -> skips disabled ANG-DIS, selects ANG-EN1 = green), audio via disabled + enabled FFAnchoredClipAudioComponentSource + activeAudioComponentSources dict.
  writeP('ProjMcDefault', 'P-MC-DEFAULT', (p) => {
    const disAudio = p.obj('FFAnchoredClipAudioComponentSource', { angleID: 'ANG-DIS', playEnable: 0, anchorPair: '{(0s),(0s)}', anchoredLane: -1 });
    const enAudio = p.obj('FFAnchoredClipAudioComponentSource', { angleID: 'ANG-EN1', anchorPair: '{(0s),(0s)}', anchoredLane: -1 });
    return [addRefClip(p, 'REF-MC-DEF', '0s', '4s', { id: 'OUTER-MC-DEF', components: [disAudio, enAudio] })];
  });
  // Held multicam angle selected via angleID.
  writeP('ProjMcHeld', 'P-MC-HELD', (p) => [addRefClip(p, 'REF-MC-DEF', '0s', '4s', { id: 'OUTER-MC-HELD', extra: { angleID: 'ANG-HELD' } })]);
  // Outer lane 0 blue (0..4s), compound on outer lane 1 (0..4s: inner 0 green, inner 1 red at 1..3s), outer lane 2 blue at 2..3s.
  writeP('ProjLane1Comp', 'P-LANE1-COMP', (p) => {
    const compOnLane1 = addRefClip(p, 'REF-L1-COMP', '0s', '4s', { id: 'COMP-L1', lane: 1, anchor: '{(0s),(0s)}' });
    const topOnLane2 = addMediaClip(p, CIDS.blue, '0s', '1s', { id: 'TOP-L2', lane: 2, anchor: '{(0s),(2s)}' });
    return [addMediaClip(p, CIDS.blue, '0s', '4s', { id: 'BASE-L0', connected: [compOnLane1, topOnLane2] })];
  });

  // Check keepNames: true stores reference/angle names ONLY in class P fcp.name observations, never in class D.
  const namedDoc = JSON.parse(toJson(readLibrary(bDir, { keepNames: true })));
  const namedRecs = recordsOf(namedDoc, { keepNames: true });
  const classD = JSON.stringify(namedRecs.items.filter((o) => o.class !== 'P'));
  assert.ok(!classD.includes('MC Default Secret') && !classD.includes('Enabled Secret'), 'reference/angle names never enter class D records');
  assert.ok(namedRecs.items.some((o) => o.name === 'fcp.name' && o.class === 'P' && o.value.of === 'reference' && o.text === 'MC Default Secret'));
  assert.ok(namedRecs.items.some((o) => o.name === 'fcp.name' && o.class === 'P' && o.value.of === 'angle' && o.text === 'Enabled Secret'));

  // Import into the daemon and verify stills + planner + agent hold on multicam.
  const imp = await request(`http://127.0.0.1:${d.port}/api/import/fcp`, {
    method: 'POST', headers: bearer(d.leadToken), body: { project: 'film', bundle: bDir },
  });
  assert.equal(imp.status, 201, imp.text);
  assert.equal(imp.json.sequences, 4);

  const ask = (pid) => ({ project: 'film', recipe: 'range', of: { asset: sequenceAssetId(pid), in: 0, out: 4 } });
  const [stDeep, stDef, stHeld] = await settledStills([ask('P-DEEP'), ask('P-MC-DEFAULT'), ask('P-MC-HELD')]);
  assert.deepEqual([stDeep.status, stDeep.why], ['none', 'not opened'], 'depth > 8 safely falls back to not opened');
  assert.equal(stDef.status, 'ready', JSON.stringify(stDef));
  assert.equal(nameOf(await meanOf(await fetchStill(stDef.url, 'mc-def.jpg'))), 'green', 'default multicam skips disabled angle 0 and draws angle 1 (green)');
  assert.deepEqual([stHeld.status, stHeld.why], ['none', 'held'], 'held multicam angle answers held');

  // Verify outer lane 1 compound stacking: 0..1 green ([1,0]), 1..2 red ([1,1]), 2..3 blue ([2] > [1,1]), 3..4 green ([1,0]).
  const runId = d.store.listObservations({ project: 'film', asset: sequenceAssetId('P-LANE1-COMP'), name: 'fcp.sequence' })[0].run;
  const vL1 = sequenceVersion(d.store, 'film', sequenceAssetId('P-LANE1-COMP'), runId);
  const wL1 = cutWindow(vL1, seconds(0), seconds(4));
  assert.deepEqual(
    wL1.pictures.map((p) => [p.from.toString(), p.to.toString(), Object.keys(ids).find((k) => ids[k] === p.file)]),
    [['0', '1', 'green.mp4'], ['1', '2', 'red.mp4'], ['2', '3', 'blue.mp4'], ['3', '4', 'green.mp4']],
  );
  // Check disabled audio source was skipped and enabled audio source kept.
  const [mcDefPlace] = d.store.listObservations({ project: 'film', asset: sequenceAssetId('P-MC-DEFAULT'), name: 'fcp.placement', full: true });
  assert.deepEqual(mcDefPlace.value.audio_angles, ['ANG-EN1']);
});

test('multicam angles containing compound and sync clips preserve angle_id, angle origins, effect notes, and hold isolation; disabled media components never leak explicit angle keys', async () => {
  const bDir = path.join(dir, 'McNested', 'McNested.fcpbundle');
  fs.mkdirSync(bDir, { recursive: true });
  fs.writeFileSync(path.join(bDir, 'CurrentVersion.plist'), xmlPlist('<dict><key>catalogVersion</key><integer>1220</integer><key>catalogVersionBase</key><integer>1220</integer></dict>'));
  fs.writeFileSync(path.join(bDir, 'Settings.plist'), xmlPlist('<dict><key>libraryID</key><string>3F3F3F3F-0000-4000-8000-000000000003</string></dict>'));

  const lib = new ObjectDb();
  lib.obj('FFLibrary', {});
  const pDefs = [
    ['P-MC-COMP-SPLIT', 'ProjMcCompSplit'],
    ['P-MC-COMP-HELD', 'ProjMcCompHeld'],
    ['P-MC-COMP-BONLY', 'ProjMcCompBOnly'],
    ['P-MC-DIS-COMP', 'ProjMcDisComp'],
  ];
  const recs = pDefs.map(([id, folder]) => lib.obj('FFSequenceRecord', { metadata: { 'FFLibraryItem.identifier': id }, relativePath: folder }));
  const ev = lib.obj('FFEventRecord', { metadata: { 'FFLibraryItem.identifier': 'EV-MCNEST' }, relativePath: 'Event 1' });
  lib.rel(ev, 'childItems', recs);
  lib.write(path.join(bDir, 'CurrentVersion.flexolibrary'));

  const event = new ObjectDb();
  event.obj('FFMediaEventProject', { displayName: 'McNested Event' });
  const mkAsset = (uid, name, uttype, { video = true, audio = true } = {}) => event.obj('FFAsset', {
    mediaIdentifier: uid, displayName: name, mediaRange: '{(0s),(8s)}', timecodeFrameDuration: '1/25s', uttype,
    hasVideo: video ? 1 : 0, hasAudio: audio ? 1 : 0, audioSampleRate: 48000, audioChannelCount: 2,
  });
  const aMap = {
    'blue.mp4': mkAsset(CIDS.blue, 'Blue', 'public.mpeg-4'),
    'yellow.mp4': mkAsset(CIDS.yellow, 'Yellow', 'public.mpeg-4'),
    'tone.wav': mkAsset(CIDS.tone, 'Tone', 'com.microsoft.waveform-audio', { video: false, audio: true }),
    'ramp.mp4': mkAsset(CIDS.ramp, 'Ramp', 'public.mpeg-4', { video: true, audio: false }),
  };
  fs.mkdirSync(path.join(bDir, 'Event 1', 'Original Media'), { recursive: true });
  for (const [fn, pk] of Object.entries(aMap)) {
    const rep = event.obj('FFMediaRep', { projectRelativePath: `Original Media/${fn}`, remoteURL: null, fileSize: fs.statSync(files[fn]).size, repType: 'original-media' });
    event.rel(pk, 'originalMediaRep', [rep]);
    fs.copyFileSync(files[fn], path.join(bDir, 'Event 1', 'Original Media', fn));
  }

  const addEffect = (db, clipPk, id, name) => {
    const fx = db.obj('FFEffect', { effectID: `FxPlug:${id}`, displayName: name, effectType: 'effect.video.filter' });
    const stack = db.obj('FFEffectStack', {});
    db.rel(stack, 'effects', [fx]);
    db.rel(clipPk, 'effectStack', [stack]);
  };

  // Compound A: ramp.mp4 (0..6s) + tone.wav (660 Hz, lane -1, 0..6s).
  {
    const aTone = addMediaClip(event, CIDS.tone, '0s', '6s', { id: 'MCA-TONE', lane: -1, anchor: '{(0s),(0s)}' });
    const aRamp = addMediaClip(event, CIDS.ramp, '0s', '6s', { id: 'MCA-RAMP', connected: [aTone] });
    const prim = event.obj('FFAnchoredCollection', { isCompoundClip: 1, isSpine: 1, unclippedStart: '0s' });
    event.rel(prim, 'containedItems', [aRamp]);
    const seq = event.obj('FFAnchoredSequence', { mediaIdentifier: 'REF-COMP-A' });
    event.rel(seq, 'primaryObject', [prim]);
  }
  // Sync B: blue.mp4 (blue + 880 Hz, 0..6s).
  {
    const bBlue = addMediaClip(event, CIDS.blue, '0s', '6s', { id: 'MCB-BLUE' });
    const prim = event.obj('FFAnchoredCollection', { isSyncronized: 1, isSpine: 1, unclippedStart: '0s' });
    event.rel(prim, 'containedItems', [bBlue]);
    const seq = event.obj('FFAnchoredSequence', { mediaIdentifier: 'REF-SYNC-B' });
    event.rel(seq, 'primaryObject', [prim]);
  }
  // Compound C (HELD): yellow.mp4 (held + 550 Hz, 0..6s).
  {
    const cHeld = addMediaClip(event, CIDS.yellow, '0s', '6s', { id: 'MCC-HELD' });
    const prim = event.obj('FFAnchoredCollection', { isCompoundClip: 1, isSpine: 1, unclippedStart: '0s' });
    event.rel(prim, 'containedItems', [cHeld]);
    const seq = event.obj('FFAnchoredSequence', { mediaIdentifier: 'REF-COMP-HELD' });
    event.rel(seq, 'primaryObject', [prim]);
  }
  // Multicam with stack origin 0s, Angle A origin 100s (compound A + BlurA), Angle B origin 101s (sync B + BloomB), Angle C origin 100s (held compound C + HeldFxC).
  {
    const refA = addRefClip(event, 'REF-COMP-A', '0s', '6s', { id: 'ANG-A-COMP' });
    addEffect(event, refA, 'BLURA', 'BlurA');
    const aA = event.obj('FFAnchoredAngle', { angleID: 'MC-COMP-A', unclippedStart: '100s' });
    event.rel(aA, 'containedItems', [refA]);

    const refB = addRefClip(event, 'REF-SYNC-B', '0s', '6s', { id: 'ANG-B-SYNC' });
    addEffect(event, refB, 'BLOOMB', 'BloomB');
    const aB = event.obj('FFAnchoredAngle', { angleID: 'MC-COMP-B', unclippedStart: '101s' });
    event.rel(aB, 'containedItems', [refB]);

    const refC = addRefClip(event, 'REF-COMP-HELD', '0s', '6s', { id: 'ANG-C-HELD' });
    addEffect(event, refC, 'HELDFXC', 'HeldFxC');
    const aC = event.obj('FFAnchoredAngle', { angleID: 'MC-COMP-C', unclippedStart: '100s' });
    event.rel(aC, 'containedItems', [refC]);

    const stack = event.obj('FFAnchoredStack', { unclippedStart: '0s' });
    event.rel(stack, 'multiCamItems', [aA, aB, aC]);
    const info = event.obj('FFSequenceInfo', { mediaRange: '{(0s),(6s)}', timecodeFrameDuration: '1/25s', videoFormatKey: 'FFVideoFormat1080p25', audioSampleRate: 48000 });
    const seq = event.obj('FFAnchoredSequence', { mediaIdentifier: 'REF-MC-COMP' });
    event.rel(seq, 'primaryObject', [stack]);
    event.rel(seq, 'sequenceInfo', [info]);
  }
  event.write(path.join(bDir, 'Event 1', 'CurrentVersion.fcpevent'));

  const writeP = (folder, pid, build) => {
    const p = new ObjectDb();
    const spine = p.obj('FFAnchoredCollection', { isSpine: 1, unclippedStart: '0s' });
    p.rel(spine, 'containedItems', build(p));
    const info = p.obj('FFSequenceInfo', { mediaRange: '{(0s),(3s)}', timecodeFrameDuration: '1/25s', videoFormatKey: 'FFVideoFormat1080p25', audioSampleRate: 48000 });
    const seq = p.obj('FFAnchoredSequence', { displayName: pid, mediaIdentifier: `SEQ-${pid}` });
    p.rel(seq, 'primaryObject', [spine]);
    p.rel(seq, 'sequenceInfo', [info]);
    p.write(path.join(bDir, 'Event 1', folder, 'CurrentVersion.fcpevent'));
  };

  // Split video/audio: video Angle A (origin 100s -> 102s-100s = 2s into ramp, frame 50 -> lum 144), audio Angle B (origin 101s -> 102s-101s = 1s into blue 880 Hz).
  writeP('ProjMcCompSplit', 'P-MC-COMP-SPLIT', (p) => [
    addRefClip(p, 'REF-MC-COMP', '102s', '3s', { id: 'MC-SPLIT', extra: { activeVideoAngleID: 'MC-COMP-A', activeAudioAngleID: 'MC-COMP-B' } }),
  ]);
  // Active held Angle C: must stay held, never fall through to Angle A or B.
  writeP('ProjMcCompHeld', 'P-MC-COMP-HELD', (p) => [
    addRefClip(p, 'REF-MC-COMP', '102s', '3s', { id: 'MC-HELD', extra: { activeVideoAngleID: 'MC-COMP-C', activeAudioAngleID: 'MC-COMP-C' } }),
  ]);
  // Angle B only: blue video + 880 Hz audio, only BloomB in lines (no BlurA, no HeldFxC).
  writeP('ProjMcCompBOnly', 'P-MC-COMP-BONLY', (p) => [
    addRefClip(p, 'REF-MC-COMP', '102s', '3s', { id: 'MC-BONLY', extra: { activeVideoAngleID: 'MC-COMP-B' } }),
  ]);
  // Disabled FFAnchoredMediaComponent with explicit video & audio angle keys pointing at held Angle C, alongside enabled component pointing at Angle B video + Angle A audio.
  writeP('ProjMcDisComp', 'P-MC-DIS-COMP', (p) => {
    const col = p.obj('FFAnchoredCollection', { clippedRange: '{(102s),(3s)}' }, 'MC-DIS-COL');
    const disComp = p.obj('FFAnchoredMediaComponent', { playEnable: 0, activeVideoAngleID: 'MC-COMP-C', audioAngleID: 'MC-COMP-C' });
    p.rel(disComp, 'media', [p.obj('FFClipRef', { mediaIdentifier: 'REF-MC-COMP', activeAudioAngleID: 'MC-COMP-C' })]);
    const enComp = p.obj('FFAnchoredMediaComponent', { activeVideoAngleID: 'MC-COMP-B', audioAngleID: 'MC-COMP-A' });
    p.rel(enComp, 'media', [p.obj('FFClipRef', { mediaIdentifier: 'REF-MC-COMP' })]);
    p.rel(col, 'containedItems', [disComp, enComp]);
    return [col];
  });

  // Verify reader ignores disabled FFAnchoredMediaComponent explicit angle keys.
  const doc = JSON.parse(toJson(readLibrary(bDir)));
  const disItem = doc.projects.find((p) => p.id === 'P-MC-DIS-COMP').timeline[0];
  assert.equal(disItem.videoAngle, 'MC-COMP-B', `disabled component leaked videoAngle: ${disItem.videoAngle}`);
  assert.deepEqual(disItem.audioAngles, ['MC-COMP-A'], `disabled component leaked audioAngles: ${JSON.stringify(disItem.audioAngles)}`);

  // Import into a dedicated project so we can also test sceneRanges on these sequences.
  d.store.createProject(DAEMON, { id: 'mcnest' });
  d.store.addFolder(DAEMON, 'mcnest', { path: path.join(dir, 'footage') });
  const env = extractorActor('probe', 'ffprobe', 'test');
  for (const name of ['blue.mp4', 'yellow.mp4', 'tone.wav', 'ramp.mp4']) {
    const info = await inspect(files[name]);
    d.store.recordAsset(env, 'mcnest', { id: info.hash, path: files[name], type: info.type, probe: probeOf(info) });
    if (name !== 'tone.wav') d.store.assetMedia(env, info.hash, { status: 'ready', serve: files[name], proxy: false });
  }
  const imp = await request(`http://127.0.0.1:${d.port}/api/import/fcp`, {
    method: 'POST', headers: bearer(d.leadToken), body: { project: 'mcnest', bundle: bDir },
  });
  assert.equal(imp.status, 201, imp.text);

  const holdOf = (f) => d.store.heldOf(f);
  const runId = d.store.listObservations({ project: 'mcnest', asset: sequenceAssetId('P-MC-COMP-SPLIT'), name: 'fcp.sequence' })[0].run;

  // 1) Split video (Angle A, origin 100s) + audio (Angle B, origin 101s), inactive held Angle C isolated.
  const vSplit = sequenceVersion(d.store, 'mcnest', sequenceAssetId('P-MC-COMP-SPLIT'), runId);
  const wSplit = cutWindow(vSplit, seconds(0), seconds(3), { holdOf });
  assert.equal(wSplit.pictures.length, 1);
  assert.equal(wSplit.pictures[0].black, undefined, `inactive held angle leaked into active video: ${wSplit.pictures.map((p) => p.black ?? p.file).join(', ')}`);
  assert.equal(wSplit.pictures[0].file, ids['ramp.mp4']);
  assert.equal(wSplit.pictures[0].src.toString(), '2', 'angle A origin 100s: 102s - 100s = 2s');
  assert.equal(wSplit.sounds.length, 1);
  assert.equal(wSplit.sounds[0].file, ids['blue.mp4'], 'audio from Angle B only');
  assert.equal(wSplit.sounds[0].src.toString(), '1', 'angle B origin 101s: 102s - 101s = 1s');
  const splitLines = wSplit.lines.join('\n');
  assert.match(splitLines, /BlurA/, 'active video angle effect kept');
  assert.match(splitLines, /BloomB/, 'active audio angle effect kept');
  assert.doesNotMatch(splitLines, /HeldFxC|held media/, 'inactive held angle effect and hold must not leak');

  // 2) Active held Angle C stays held, never falls through to Angle A or B.
  const vHeld = sequenceVersion(d.store, 'mcnest', sequenceAssetId('P-MC-COMP-HELD'), runId);
  const wHeld = cutWindow(vHeld, seconds(0), seconds(3), { holdOf });
  assert.deepEqual(wHeld.pictures.map((p) => p.black), ['held']);
  assert.deepEqual(wHeld.sounds, []);
  assert.doesNotMatch(wHeld.lines.join('\n'), /BlurA|BloomB/);

  // 3) Angle B only: only BloomB in lines, blue video + 880 Hz audio.
  const vBOnly = sequenceVersion(d.store, 'mcnest', sequenceAssetId('P-MC-COMP-BONLY'), runId);
  const wBOnly = cutWindow(vBOnly, seconds(0), seconds(3), { holdOf });
  assert.equal(wBOnly.pictures[0].file, ids['blue.mp4']);
  assert.equal(wBOnly.sounds[0].file, ids['blue.mp4']);
  assert.match(wBOnly.lines.join('\n'), /BloomB/);
  assert.doesNotMatch(wBOnly.lines.join('\n'), /BlurA|HeldFxC/);

  // 4) Disabled component project: Angle B blue video + Angle A 660 Hz tone, no held leak.
  const vDis = sequenceVersion(d.store, 'mcnest', sequenceAssetId('P-MC-DIS-COMP'), runId);
  const wDis = cutWindow(vDis, seconds(0), seconds(3), { holdOf });
  assert.equal(wDis.pictures[0].file, ids['blue.mp4']);
  assert.equal(wDis.sounds[0].file, ids['tone.wav']);
  assert.doesNotMatch(wDis.lines.join('\n'), /HeldFxC|held media/);

  // 5) Live stills + rendered preview verification.
  const ask = (pid) => ({ project: 'mcnest', recipe: 'range', of: { asset: sequenceAssetId(pid), in: 0, out: 3 } });
  const [stSplit, stHeld, stDis] = await settledStills([ask('P-MC-COMP-SPLIT'), ask('P-MC-COMP-HELD'), ask('P-MC-DIS-COMP')]);
  assert.equal(stSplit.status, 'ready', JSON.stringify(stSplit));
  const splitRgb = await meanOf(await fetchStill(stSplit.url, 'mc-comp-split.jpg'));
  assert.ok(Math.abs(splitRgb[0] - ((50 * 8) % 256)) < 24, `ramp frame 50 luminance: ${splitRgb}`);
  assert.deepEqual([stHeld.status, stHeld.why], ['none', 'held']);
  assert.equal(stDis.status, 'ready', JSON.stringify(stDis));
  assert.equal(nameOf(await meanOf(await fetchStill(stDis.url, 'mc-dis-comp.jpg'))), 'blue');

  const prev = await api('/api/board/preview', { method: 'POST', headers: board(d), body: ask('P-MC-COMP-SPLIT') });
  assert.equal(prev.status, 201, prev.text);
  await d.previews.idle();
  assert.equal(toneAt(await soundOf(d.previews.status(prev.json.id).file), 1), 880, 'split preview audio is 880 Hz from Angle B sync clip');

  // 6) sceneRanges through agent door: split scene exposes only Angle A & B (never Angle C held); held scene withholds Angle C with zero leak.
  assert.equal((await ownerPost(d, 'film', {
    project: 'mcnest',
    sequences: ['P-MC-COMP-SPLIT', 'P-MC-COMP-HELD'].map(sequenceAssetId),
    names: ['Split Angle Comp', 'Held Angle Comp'],
  })).status, 201);
  const mStory = (await api('/api/board/story?project=mcnest', { headers: board(d) })).json;
  const [splitSc, heldSc] = mStory.film.children;
  const agent = await mint(d, 'agent-mcnest', ['read']);
  const agSplit = await tool(d, agent, 'read', { uri: `cut0://scene/mcnest/${splitSc.id}` });
  assert.equal(agSplit.status, 200, agSplit.text);
  assert.ok(!agSplit.text.includes(ids['yellow.mp4']) && !agSplit.text.includes(mediaAssetId(CIDS.yellow)), 'inactive held angle must not leak in sceneRanges');
  assert.ok(agSplit.json.ranges.every((r) => !r.withheld), `inactive held angle should not produce withheld entry: ${agSplit.text}`);
  assert.ok(agSplit.json.ranges.some((r) => r.files.some((u) => u.includes(`${ids['ramp.mp4']}/2-5`))), agSplit.text);
  assert.ok(agSplit.json.ranges.some((r) => r.files.some((u) => u.includes(`${ids['blue.mp4']}/1-4`))), agSplit.text);

  const agHeld = await tool(d, agent, 'read', { uri: `cut0://scene/mcnest/${heldSc.id}` });
  assert.equal(agHeld.status, 200, agHeld.text);
  assert.ok(!agHeld.text.includes(ids['yellow.mp4']) && !agHeld.text.includes(mediaAssetId(CIDS.yellow)));
  assert.ok(!agHeld.text.includes(ids['ramp.mp4']) && !agHeld.text.includes(ids['blue.mp4']), 'inactive angles must not appear in held scene');
  assert.ok(agHeld.json.ranges.length === 1 && agHeld.json.ranges[0].withheld, agHeld.text);
});

test('songMarks rolls up music.section and music.mark inside trimmed compound clips to exact project times', async () => {
  // Project P-SONG-COMP plays compound REF-SONG-COMP at 10s..16s starting at source_start 3602s (origin 3600s -> compound 2s..8s).
  // Inside REF-SONG-COMP, tone.wav is placed at 0s..8s (media 0s..8s), so project 10s..16s plays tone.wav 2s..8s.
  // Song marks on tone.wav:
  //   1s (trimmed away -> must NOT appear)
  //   3.5s music.section -> project time 10 + (3.5 - 2) = 11.5s
  //   6s music.mark -> project time 10 + (6 - 2) = 14s
  const projSeq = sequenceAssetId('P-SONG-COMP');
  const compSeq = refSequenceAssetId('REF-SONG-COMP');
  const doc = {
    library: { libraryID: 'LIB-SONG-COMP' },
    assets: [
      { uid: 'U-SONG-VIDEO', startR: '0s', durationR: '20s', uttype: 'public.mpeg-4', fps: 25, video: true, audio: false, ref: 'red.mp4', file: ids['red.mp4'] },
      { uid: 'U-SONG-AUDIO', startR: '0s', durationR: '20s', uttype: 'com.microsoft.waveform-audio', fps: 25, video: false, audio: true, ref: 'tone.wav', file: ids['tone.wav'] },
    ],
    references: [{
      id: 'REF-SONG-COMP', kind: 'compound', name: 'Song Compound', originR: '3600s', durationR: '8s', frameDuration: '1/25s', fps: 25, frameSize: [320, 180], audioRate: 48000,
      timeline: [
        { kind: 'clip', id: 'in-vid', lane: 0, startR: '0s', durationR: '8s', sourceStartR: '0s', assetUIDs: ['U-SONG-VIDEO'] },
        { kind: 'clip', id: 'in-song', lane: -1, connectedTo: 'in-vid', startR: '0s', durationR: '8s', sourceStartR: '0s', assetUIDs: ['U-SONG-AUDIO'] },
      ],
    }],
    projects: [{
      id: 'P-SONG-COMP', name: 'Song Comp Project', event: 'Main', durationR: '16s', duration: 400, frameDuration: '1/25s', fps: 25, frameSize: [320, 180], modDate: '2026-10-01T10:00:00Z',
      timeline: [
        { kind: 'clip', id: 'lead-in', lane: 0, startR: '0s', durationR: '10s', sourceStartR: '0s', assetUIDs: ['U-SONG-VIDEO'] },
        { kind: 'compound', id: 'comp-1', lane: 0, startR: '10s', durationR: '6s', sourceStartR: '3602s', ref: 'REF-SONG-COMP', refKind: 'compound' },
      ],
      markers: [],
    }],
  };
  const fcpEnv = extractorActor('fcp', 'cut0 fcp', 'test');
  const musicEnv = extractorActor('music', 'cut0 music', 'test');
  d.store.createProject(DAEMON, { id: 'songcomp', title: 'Song Comp' });
  const { assets: fcpAssets, items: fcpItems } = recordsOf(doc, { keepNames: true });
  const rFcp = d.store.startRun(fcpEnv, 'songcomp', { params: { library: 'LIB-SONG-COMP', digest: 'sc1', names: true } });
  for (const a of fcpAssets) d.store.recordAsset(fcpEnv, 'songcomp', { id: a.id, path: a.path, reference: true, type: a.type, probe: a.probe });
  d.store.observe(rFcp, fcpItems);
  const songAssetId = mediaAssetId('U-SONG-AUDIO');
  const rMusic = d.store.startRun(musicEnv, 'songcomp', { asset: songAssetId });
  d.store.observe(rMusic, [
    { name: 'music.section', about: { asset: songAssetId, in: '1', out: '2' }, value: { label: 'trimmed-away' } },
    { name: 'music.section', about: { asset: songAssetId, in: '7/2', out: '6' }, value: { label: 'chorus' } },
    { name: 'music.mark', about: { asset: songAssetId, in: '6', out: '6' }, value: { kind: 'stop' } },
  ]);
  assert.equal((await ownerPost(d, 'film', { project: 'songcomp', sequences: [projSeq], names: ['Song Comp Scene'] })).status, 201);
  const story = (await api('/api/board/story?project=songcomp', { headers: board(d) })).json;
  const [sec] = story.film.children;
  const got = sec.suggested.map((b) => [b.at_s, b.basis]);
  assert.deepEqual(got, [[11.5, ['song section']], [14, ['song stop']]], `expected rolled-up song marks at 11.5s and 14s, got ${JSON.stringify(got)}`);
  assert.ok(compSeq);
});

test('held song marks and disabled clips inside compound, multicam and sync clips never leak to agents over HTTP, MCP or shared film cache', async () => {
  const { suggestionsFor } = await import('../src/first-cut.mjs');
  const { filmOf } = await import('../src/scene-tree.mjs');
  const projComp = sequenceAssetId('P-HELD-COMP');
  const projMulti = sequenceAssetId('P-HELD-MULTI');
  const projSync = sequenceAssetId('P-HELD-SYNC');
  const doc = {
    library: { libraryID: 'LIB-HELD-SONG' },
    assets: [
      { uid: 'U-HS-VID', startR: '0s', durationR: '20s', uttype: 'public.mpeg-4', fps: 25, video: true, audio: false, ref: 'red.mp4', file: ids['red.mp4'] },
      { uid: 'U-HS-SONG', startR: '0s', durationR: '20s', uttype: 'com.microsoft.waveform-audio', fps: 25, video: false, audio: true, ref: 'tone.wav', file: ids['tone.wav'] },
      { uid: 'U-HS-DIS', startR: '0s', durationR: '20s', uttype: 'com.microsoft.waveform-audio', fps: 25, video: false, audio: true, ref: 'tone.wav', file: ids['tone.wav'] },
    ],
    references: [
      {
        id: 'REF-HS-COMP', kind: 'compound', name: 'Held Song Comp', originR: '3600s', durationR: '8s', frameDuration: '1/25s', fps: 25, frameSize: [320, 180], audioRate: 48000,
        timeline: [
          { kind: 'clip', id: 'hc-vid', lane: 0, startR: '0s', durationR: '8s', sourceStartR: '0s', assetUIDs: ['U-HS-VID'] },
          { kind: 'clip', id: 'hc-song', lane: -1, connectedTo: 'hc-vid', startR: '0s', durationR: '8s', sourceStartR: '0s', assetUIDs: ['U-HS-SONG'] },
          { kind: 'clip', id: 'hc-dis', lane: -2, connectedTo: 'hc-vid', startR: '0s', durationR: '8s', sourceStartR: '0s', assetUIDs: ['U-HS-DIS'], enabled: false },
        ],
      },
      {
        id: 'REF-HS-MULTI', kind: 'multicam', name: 'Held Song Multi', originR: '0s', durationR: '8s', frameDuration: '1/25s', fps: 25, frameSize: [320, 180], audioRate: 48000,
        angles: [
          { id: 'ang-v', name: 'Video', enabled: true, timeline: [{ kind: 'clip', id: 'hm-vid', lane: 0, startR: '0s', durationR: '8s', sourceStartR: '0s', assetUIDs: ['U-HS-VID'] }] },
          { id: 'ang-a', name: 'Song', enabled: true, timeline: [{ kind: 'clip', id: 'hm-song', lane: 0, startR: '0s', durationR: '8s', sourceStartR: '0s', assetUIDs: ['U-HS-SONG'] }] },
        ],
      },
      {
        id: 'REF-HS-SYNC', kind: 'sync', name: 'Held Song Sync', originR: '0s', durationR: '8s', frameDuration: '1/25s', fps: 25, frameSize: [320, 180], audioRate: 48000,
        timeline: [
          { kind: 'clip', id: 'hs-vid', lane: 0, startR: '0s', durationR: '8s', sourceStartR: '0s', assetUIDs: ['U-HS-VID'] },
          { kind: 'clip', id: 'hs-song', lane: -1, connectedTo: 'hs-vid', startR: '0s', durationR: '8s', sourceStartR: '0s', assetUIDs: ['U-HS-SONG'] },
        ],
      },
    ],
    projects: [
      {
        id: 'P-HELD-COMP', name: 'Held Comp', event: 'Ev', durationR: '16s', duration: 400, frameDuration: '1/25s', fps: 25, frameSize: [320, 180], modDate: '2026-10-02T10:00:00Z',
        timeline: [
          { kind: 'clip', id: 'p1-lead', lane: 0, startR: '0s', durationR: '10s', sourceStartR: '0s', assetUIDs: ['U-HS-VID'] },
          { kind: 'compound', id: 'p1-comp', lane: 0, startR: '10s', durationR: '6s', sourceStartR: '3602s', ref: 'REF-HS-COMP', refKind: 'compound' },
        ],
        markers: [],
      },
      {
        id: 'P-HELD-MULTI', name: 'Held Multi', event: 'Ev', durationR: '16s', duration: 400, frameDuration: '1/25s', fps: 25, frameSize: [320, 180], modDate: '2026-10-02T11:00:00Z',
        timeline: [
          { kind: 'clip', id: 'p2-lead', lane: 0, startR: '0s', durationR: '10s', sourceStartR: '0s', assetUIDs: ['U-HS-VID'] },
          { kind: 'multicam', id: 'p2-mc', lane: 0, startR: '10s', durationR: '6s', sourceStartR: '2s', ref: 'REF-HS-MULTI', refKind: 'multicam', videoAngle: 'ang-v', audioAngles: ['ang-a'] },
        ],
        markers: [],
      },
      {
        id: 'P-HELD-SYNC', name: 'Held Sync', event: 'Ev', durationR: '16s', duration: 400, frameDuration: '1/25s', fps: 25, frameSize: [320, 180], modDate: '2026-10-02T12:00:00Z',
        timeline: [
          { kind: 'clip', id: 'p3-lead', lane: 0, startR: '0s', durationR: '10s', sourceStartR: '0s', assetUIDs: ['U-HS-VID'] },
          { kind: 'sync', id: 'p3-sync', lane: 0, startR: '10s', durationR: '6s', sourceStartR: '2s', ref: 'REF-HS-SYNC', refKind: 'sync' },
        ],
        markers: [],
      },
    ],
  };

  const fcpEnv = extractorActor('fcp', 'cut0 fcp', 'test');
  const musicEnv = extractorActor('music', 'cut0 music', 'test');
  d.store.createProject(DAEMON, { id: 'heldsong', title: 'Held Song' });
  const { assets: fcpAssets, items: fcpItems } = recordsOf(doc, { keepNames: true, files: { 'U-HS-SONG': { content_id: ids['tone.wav'] }, 'U-HS-VID': { content_id: ids['red.mp4'] } } });
  const rFcp = d.store.startRun(fcpEnv, 'heldsong', { params: { library: 'LIB-HELD-SONG', digest: 'hs1', names: true } });
  for (const a of fcpAssets) d.store.recordAsset(fcpEnv, 'heldsong', { id: a.id, path: a.path, reference: true, type: a.type, probe: a.probe });
  d.store.observe(rFcp, fcpItems);

  const songMediaId = mediaAssetId('U-HS-SONG');
  const disMediaId = mediaAssetId('U-HS-DIS');
  const rMusic = d.store.startRun(musicEnv, 'heldsong', { asset: songMediaId });
  d.store.observe(rMusic, [
    { name: 'music.section', about: { asset: songMediaId, in: '7/2', out: '5' }, value: { label: 'chorus' } },
    { name: 'music.mark', about: { asset: songMediaId, in: '6', out: '6' }, value: { kind: 'stop' } },
  ]);
  const rDis = d.store.startRun(musicEnv, 'heldsong', { asset: disMediaId });
  d.store.observe(rDis, [
    { name: 'music.mark', about: { asset: disMediaId, in: '5', out: '5' }, value: { kind: 'stop' } },
  ]);
  assert.equal((await ownerPost(d, 'film', { project: 'heldsong', sequences: [projComp, projMulti, projSync], names: ['Comp', 'Multi', 'Sync'] })).status, 201);

  const tok = await mint(d, 'lane-held-song', ['read']);
  const readAgentHttp = async () => (await api('/api/read?uri=cut0://story/heldsong', { headers: { authorization: `Bearer ${tok}` } })).json;
  const readAgentMcp = async () => {
    const res = await api('/mcp', {
      method: 'POST',
      headers: { authorization: `Bearer ${tok}` },
      body: { jsonrpc: '2.0', id: 1, method: 'resources/read', params: { uri: 'cut0://story/heldsong' } },
    });
    assert.equal(res.status, 200, res.text);
    return JSON.parse(res.json.result.contents[0].text);
  };
  const readOwner = async () => (await api('/api/board/story?project=heldsong', { headers: board(d) })).json;

  // Before holds: disabled clip mark (at 13s) NEVER appears even for owner; live song marks (11.5s, 14s) appear on all three scenes.
  const ownerBefore = await readOwner();
  for (const ch of ownerBefore.film.children) {
    assert.deepEqual(ch.suggested.map((b) => b.at_s), [11.5, 14], `owner before hold on ${ch.name}`);
  }
  const agentBefore = await readAgentHttp();
  for (const ch of agentBefore.film.children) {
    assert.deepEqual(ch.suggested.map((b) => b.at_s), [11.5, 14], `agent before hold on ${ch.key}`);
  }

  // 1) Whole hold on the song media asset: owner still sees marks; agent HTTP & MCP see ZERO song marks or suggested_op.
  assert.equal((await ownerPost(d, 'hold', { asset: songMediaId, hold: true })).status, 201);
  const ownerWhole = await readOwner();
  for (const ch of ownerWhole.film.children) {
    assert.deepEqual(ch.suggested.map((b) => b.at_s), [11.5, 14], `owner during whole hold on ${ch.name}`);
  }
  for (const [label, storyObj] of [['HTTP', await readAgentHttp()], ['MCP', await readAgentMcp()]]) {
    for (const ch of storyObj.film.children) {
      assert.deepEqual(ch.suggested, [], `whole hold leaked suggested over ${label} on ${ch.key}`);
      assert.equal(ch.suggested_op, null, `whole hold leaked suggested_op over ${label} on ${ch.key}`);
    }
  }

  // Verify shared film cache isolation: calling suggestionsFor with OWNER_READER then agentReader on the SAME film object never leaks.
  const sharedFilm = filmOf(d.store, 'heldsong');
  const nodeComp = sharedFilm.nodes.get(ownerWhole.film.children[0].id);
  const ownerSug = suggestionsFor(d.store, 'heldsong', sharedFilm, nodeComp, { owner: true, seen: () => true, shown: () => true });
  assert.deepEqual(ownerSug.map((b) => b.at_s), [11.5, 14]);
  const agentSug = suggestionsFor(d.store, 'heldsong', sharedFilm, nodeComp, { owner: false, seen: () => true, shown: ({ asset }) => d.store.heldOf(asset) !== true });
  assert.deepEqual(agentSug, [], 'songCache must never share owner marks with a non-owner reader');

  // 2) Release whole hold, then apply partial hold [3, 5] on the song media asset: owner still sees marks; agent HTTP & MCP see ZERO leaked marks.
  assert.equal((await ownerPost(d, 'release', { asset: songMediaId })).status, 201);
  assert.equal((await ownerPost(d, 'hold', { asset: songMediaId, hold: [[3, 5]] })).status, 201);
  assert.deepEqual(d.store.heldOf(songMediaId), [[3, 5]], 'hold must be partial [[3, 5]], not whole');
  const ownerPart = await readOwner();
  for (const ch of ownerPart.film.children) {
    assert.deepEqual(ch.suggested.map((b) => b.at_s), [11.5, 14], `owner during partial hold on ${ch.name}`);
  }
  for (const [label, storyObj] of [['HTTP', await readAgentHttp()], ['MCP', await readAgentMcp()]]) {
    for (const ch of storyObj.film.children) {
      assert.deepEqual(ch.suggested, [], `partial hold leaked suggested over ${label} on ${ch.key}`);
      assert.equal(ch.suggested_op, null, `partial hold leaked suggested_op over ${label} on ${ch.key}`);
    }
  }

  // 3) Release songMediaId hold, instead hold the linked FILE asset (ids['tone.wav']) referenced in placement.files: still hidden from agents!
  assert.equal((await ownerPost(d, 'release', { asset: songMediaId })).status, 201);
  assert.equal((await ownerPost(d, 'hold', { asset: ids['tone.wav'], hold: [[3, 5]] })).status, 201);
  for (const [label, storyObj] of [['HTTP', await readAgentHttp()], ['MCP', await readAgentMcp()]]) {
    for (const ch of storyObj.film.children) {
      assert.deepEqual(ch.suggested, [], `file-asset partial hold leaked suggested over ${label} on ${ch.key}`);
      assert.equal(ch.suggested_op, null, `file-asset partial hold leaked suggested_op over ${label} on ${ch.key}`);
    }
  }

  // 4) Release file hold, instead hold the enclosing ref_sequence (REF-HS-COMP): compound scene hides marks while others show them.
  assert.equal((await ownerPost(d, 'release', { asset: ids['tone.wav'] })).status, 201);
  assert.equal((await ownerPost(d, 'hold', { asset: refSequenceAssetId('REF-HS-COMP'), hold: true })).status, 201);
  const afterRefHold = await readAgentHttp();
  assert.deepEqual(afterRefHold.film.children[0].suggested, [], 'held compound ref_sequence must hide song marks');
  assert.equal(afterRefHold.film.children[0].suggested_op, null);
  assert.deepEqual(afterRefHold.film.children[1].suggested.map((b) => b.at_s), [11.5, 14]);
  assert.equal((await ownerPost(d, 'release', { asset: refSequenceAssetId('REF-HS-COMP') })).status, 201);

  // 5) Class P music observation stays hidden when share.private is off.
  const rPriv = d.store.startRun(musicEnv, 'heldsong', { asset: songMediaId });
  d.store.observe(rPriv, [
    { name: 'music.section', about: { asset: songMediaId, in: '4', out: '5' }, value: { label: 'private-chorus' }, class: 'P' },
  ]);
  const ownerPriv = await readOwner();
  assert.ok(ownerPriv.film.children[0].suggested.some((b) => b.at_s === 12), 'owner sees class P song mark');
  const agentPriv = await readAgentHttp();
  assert.ok(!agentPriv.film.children[0].suggested.some((b) => b.at_s === 12), 'agent must not see class P song mark when share.private is off');
});

test('missing ref sequences are memoized and depth-8 high-fanout DAGs hit expanded-item ceiling in preview-plan and first-cut', async () => {
  const { sceneRanges } = await import('../src/first-cut.mjs');
  const fcpEnv = extractorActor('fcp', 'cut0 fcp', 'test');
  d.store.createProject(DAEMON, { id: 'dagcap', title: 'DAG Cap' });

  // 1) Missing (null) reference sequence referenced 40 times: queried only once in both sequenceVersion and sceneRanges.
  const missingRef = refSequenceAssetId('REF-MISSING-40');
  const projMissing = sequenceAssetId('P-MISSING-40');
  const docMissing = {
    library: { libraryID: 'LIB-MISSING-40' },
    assets: [],
    references: [],
    projects: [{
      id: 'P-MISSING-40', name: 'MissingRefs', event: 'Ev', durationR: '40s', duration: 1000, frameDuration: '1/25s', fps: 25, frameSize: [320, 180],
      timeline: Array.from({ length: 40 }, (_, i) => ({
        kind: 'compound', id: `miss-${i}`, lane: 0, startR: `${i}s`, durationR: '1s', sourceStartR: '0s', ref: 'REF-MISSING-40', refKind: 'compound',
      })),
    }],
  };
  const recMissing = recordsOf(docMissing, { keepNames: true });
  for (const it of recMissing.items) {
    if (it.name === 'fcp.placement') it.value.ref_sequence = missingRef;
  }
  const runMissing = d.store.startRun(fcpEnv, 'dagcap', { params: { library: 'LIB-MISSING-40', digest: 'm1', names: true } });
  for (const a of recMissing.assets) d.store.recordAsset(fcpEnv, 'dagcap', { id: a.id, path: a.path, reference: true, type: a.type, probe: a.probe });
  d.store.observe(runMissing, recMissing.items);
  // Count listObservations calls targeting missingRef during sequenceVersion.
  let missQueries = 0;
  const origList = d.store.listObservations;
  const wrappedStore = Object.create(d.store);
  wrappedStore.listObservations = function listObservations(opts) {
    if (opts?.asset === missingRef) missQueries++;
    return origList.call(d.store, opts);
  };
  const vMiss = sequenceVersion(wrappedStore, 'dagcap', projMissing, runMissing);
  assert.equal(vMiss.items.length, 40);
  assert.equal(missQueries, 1, `missing ref should be memoized after 1 lookup in preview-plan, saw ${missQueries}`);

  assert.equal((await ownerPost(d, 'film', { project: 'dagcap', sequences: [projMissing], names: ['Missing Scene'] })).status, 201);
  missQueries = 0;
  const rMiss = sceneRanges(wrappedStore, 'dagcap', 'missing-scene', { owner: true, seen: () => true, shown: () => true });
  assert.equal(rMiss.ranges.length, 40);
  assert.ok(missQueries <= 1, `missing ref should be memoized in first-cut, saw ${missQueries}`);

  // 2) Adversarial depth-8 fanout-6 DAG (6^8 = 1,679,616 overlapping leaf expansions if uncapped!).
  const FANOUT = 6;
  const DEPTH = 8;
  const references = [];
  for (let lv = 1; lv < DEPTH; lv++) {
    references.push({
      id: `REF-DAG-${lv}`, kind: 'compound', name: `Dag ${lv}`, originR: '0s', durationR: '2s', frameDuration: '1/25s', fps: 25, frameSize: [320, 180], audioRate: 48000,
      timeline: Array.from({ length: FANOUT }, (_, k) => ({
        kind: 'compound', id: `d${lv}-${k}`, lane: k, startR: '0s', durationR: '2s', sourceStartR: '0s', ref: `REF-DAG-${lv + 1}`, refKind: 'compound',
      })),
    });
  }
  references.push({
    id: `REF-DAG-${DEPTH}`, kind: 'compound', name: `Dag Leaf`, originR: '0s', durationR: '2s', frameDuration: '1/25s', fps: 25, frameSize: [320, 180], audioRate: 48000,
    timeline: Array.from({ length: FANOUT }, (_, k) => ({
      kind: 'clip', id: `leaf-${k}`, lane: k, startR: '0s', durationR: '2s', sourceStartR: '0s', assetUIDs: ['U-DAG-VID'],
    })),
  });
  const docDag = {
    library: { libraryID: 'LIB-DAG-8' },
    assets: [{ uid: 'U-DAG-VID', startR: '0s', durationR: '10s', uttype: 'public.mpeg-4', fps: 25, video: true, audio: false, ref: 'red.mp4', file: ids['red.mp4'] }],
    references,
    projects: [{
      id: 'P-DAG-8', name: 'Adversarial DAG', event: 'Ev', durationR: '2s', duration: 50, frameDuration: '1/25s', fps: 25, frameSize: [320, 180],
      timeline: Array.from({ length: FANOUT }, (_, k) => ({
        kind: 'compound', id: `top-${k}`, lane: k, startR: '0s', durationR: '2s', sourceStartR: '0s', ref: 'REF-DAG-1', refKind: 'compound',
      })),
    }],
  };
  const projDag = sequenceAssetId('P-DAG-8');
  const recDag = recordsOf(docDag, { keepNames: true });
  const runDag = d.store.startRun(fcpEnv, 'dagcap', { params: { library: 'LIB-DAG-8', digest: 'dag1', names: true } });
  for (const a of recDag.assets) d.store.recordAsset(fcpEnv, 'dagcap', { id: a.id, path: a.path, reference: true, type: a.type, probe: a.probe });
  d.store.observe(runDag, recDag.items);

  const tPrev = performance.now();
  const vDag = sequenceVersion(d.store, 'dagcap', projDag, runDag);
  const prevMs = performance.now() - tPrev;
  assert.ok(vDag.items.length <= 50000, `preview-plan expanded items must be bounded <= 50000, got ${vDag.items.length}`);
  assert.equal(vDag._guarded, true, 'preview-plan marks guarded when expanded-item ceiling is reached');
  assert.ok(prevMs < 2000, `preview-plan DAG expansion took ${prevMs.toFixed(0)} ms`);

  assert.equal((await ownerPost(d, 'film', { project: 'dagcap', replace: true, sequences: [projDag], names: ['Dag Scene'] })).status, 201);
  const tFirst = performance.now();
  const rDag = sceneRanges(d.store, 'dagcap', 'dag-scene', { owner: true, seen: () => true, shown: () => true });
  const firstMs = performance.now() - tFirst;
  assert.ok(rDag.ranges.length <= 50000, `first-cut expanded ranges must be bounded <= 50000, got ${rDag.ranges.length}`);
  assert.ok(firstMs < 2000, `first-cut DAG expansion took ${firstMs.toFixed(0)} ms`);
});
