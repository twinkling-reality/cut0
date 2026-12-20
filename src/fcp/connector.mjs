// The Final Cut library connector. It copies a library's databases (from the newest finished
// automatic backup, a library bundle, or a folder of copies made before), reads the copy without
// Final Cut, and writes what it holds into a project as cut0 records:
//
//   one read                  run, extractor "fcp-library"
//   a media file (FFAsset)    asset, by the library's asset id (the library keeps no hash of the
//                             media), at the address fcp://library/<library>/asset/<uid>
//   a project                 asset of type "sequence", at fcp://library/<library>/project/<id>
//   an item on a timeline     observations on the range it covers on the sequence: fcp.placement
//                             (with the source ranges on the media assets), fcp.effect, fcp.title,
//                             fcp.generator, fcp.volume, fcp.audio_fades, fcp.transition
//   a marker                  fcp.marker on its point or range of the sequence
//   a change since last read  an observed step, with its C2PA action, between the two backups
//   the file behind a media   fcp.file on the media asset, naming the asset cut0 knows by the same
//                             content id; and fcp.use on that asset, for each range of it a
//                             timeline uses, with where on the sequence it sits
//
// Ranges are exact seconds from the start of the asset: on a media asset, a clip's in-point less
// the asset's start timecode. Names of projects, events and media, and marker text, are class P:
// they are read at all only when the owner has turned on share.private for the project, and then
// written as their own fcp.name and fcp.marker_text observations. Media paths are class N: they are
// read only to find each file and make its content id, and never leave the reading process. Title
// text and frames are never read. A read that finds the library as it was at the last read writes
// nothing. The copying and reading run in a child process at the caller's QoS. It never opens,
// launches or scripts Final Cut Pro, and never writes under ~/Movies.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { readLibrary, toJson, isUnder, MOVIES, PORT_VERSION, MAX_ITEMS } from './reader.mjs';
import { copyLibrary, removeCopy } from './copy.mjs';
import { pickNewestBackup, DEFAULT_ROOT } from './backups.mjs';
import { diffCopies } from './diff.mjs';
import { finalCutStepsOfRead } from './steps.mjs';
import { guideForRead } from './guides.mjs';
import { mediaIdsOf, liveLibraryOf } from './media-files.mjs';
import { nicedCmd, inspect, copyIntoStoreNamed, probeOf, resolveAsset, inside, toolVersion } from '../media.mjs';
import { clipsOut } from '../clips-out.mjs';
import { adopt } from '../heavy/job.mjs';
import { extractorActor, DAEMON } from '../store.mjs';
import { Refusal } from '../refusal.mjs';
import { seconds } from '../time.mjs';

export const EXTRACTOR = 'fcp-library';
export const TOOL = 'fcp-connector';
export const KEEP_COPIES = 3;
// 100,000 observations per import and 64 MiB of read-child JSON output leave generous headroom for
// large multi-project libraries (tens of projects, hundreds of media files) while bounding log growth.
export const MAX_OBSERVATIONS = 100000;
export const MAX_CHILD_STDOUT = 64 * 1024 * 1024;
// Read child limits: 512 MiB V8 heap and 60 s timeout give generous headroom for large
// multi-dozen-project library reads while bounding hung or hostile databases.
export const CHILD_HEAP_MB = 512;
export const CHILD_TIMEOUT_MS = 60000;
const MAX_CHILD_STDERR_LINE = 64 * 1024;
const MAX_MEDIA_CACHES = 64;
const validLibId = (v) => (typeof v === 'string' && v.length > 0 && v.length <= 128 && !/[\r\n\0]/.test(v) ? v : null);
// Frame rates as exact frames a second, the way cut0 keeps an asset's rate.
const NTSC = { 23.976: '24000/1001', 29.97: '30000/1001', 47.952: '48000/1001', 59.94: '60000/1001', 119.88: '120000/1001' };
const IMAGE_TYPE = /image|jpeg|png|heic|heif|tiff|gif|bmp|raw|dng/i;

const hex = (...parts) => crypto.createHash('sha256').update(parts.join('\u0000')).digest('hex');
export const mediaAssetId = (uid) => `a${hex('fcp-asset', uid).slice(0, 16)}`;
export const sequenceAssetId = (id) => `a${hex('fcp-project', id).slice(0, 16)}`;
export const refSequenceAssetId = (ref) => `a${hex('fcp-reference', ref).slice(0, 16)}`;
// "1001/24000s" to "1001/24000"; "5s" to "5".
const ratStr = (r) => (typeof r === 'string' && /^-?\d+(\/\d+)?s$/.test(r) ? r.slice(0, -1) : null);
const ratQ = (r) => { const s = ratStr(r); return s === null ? null : seconds(s); };
const rateOfFps = (fps) => (NTSC[fps] ?? (Number.isInteger(fps) && fps > 0 ? String(fps) : null));
// "1001/24000s" (a frame's length) to "24000/1001" (frames a second).
const rateOfFrame = (r) => { const m = /^(\d+)\/(\d+)s$/.exec(String(r ?? '')); return m && m[1] !== '0' ? `${m[2]}/${m[1]}` : null; };

// Where the copies live: one folder per library under the data folder.
export const copiesRoot = (dataDir) => path.join(dataDir, 'fcp-copies');

// The source to copy: { backups: { root?, library? } }, { bundle }, or { copy } (a folder of copies).
async function copyOf(source, root, { log, wait, copyName = null }) {
  fs.mkdirSync(root, { recursive: true, mode: 0o700 });
  const allowedRoots = [root];
  if (source.copy) {
    const folder = path.resolve(source.copy);
    if (isUnder(folder, MOVIES)) throw new Refusal({ field: 'copy', fix: 'copy is a folder of copies outside ~/Movies; to read a library there, name it as bundle or read its backups.' });
    let st;
    try { st = fs.lstatSync(path.join(folder, 'CurrentVersion.flexolibrary')); } catch { st = null; }
    if (!st || st.isSymbolicLink() || !st.isFile()) throw new Refusal({ field: 'copy', fix: 'copy is a folder holding a regular copied CurrentVersion.flexolibrary, not a symbolic link.' });
    return { folder, report: { source_kind: 'copies' }, picked: null, ours: false };
  }
  if (source.bundle) {
    const name = copyName || `bundle-${Date.now().toString(36)}-${crypto.randomBytes(4).toString('hex')}`;
    const { dest, report } = await copyLibrary(source.bundle, { scratch: root, allowedRoots, name });
    if (!report.clean) { removeCopy(dest, allowedRoots); throw new Refusal({ field: 'bundle', fix: 'the library changed while it was copied: try again in a minute, or read its newest backup.' }, 409); }
    return { folder: dest, report, picked: null, ours: true };
  }
  const b = source.backups ?? {};
  const r = await pickNewestBackup({
    root: b.root ?? DEFAULT_ROOT, library: b.library ?? null, copy: true, scratch: root, allowedRoots, log,
    ...(copyName ? { name: copyName } : {}),
    quietSeconds: wait?.quiet, settleSeconds: wait?.settle, maxWaitSeconds: wait?.max,
  });
  return { folder: path.join(root, r.copyFolder), report: r.copy, picked: r.picked, ours: true, mediaRoot: r._sourcePath ?? null };
}

// What a read found, without what changes from read to read (when, and where the copy is).
function digestOf(doc) {
  const { reader, ...rest } = doc;
  const { read_at: _a, copy: _c, copyFolder: _f, ...r } = reader;
  const { backupDate: _b, isAutomaticBackup: _i, ...lib } = rest.library;
  return hex(toJson({ ...rest, library: lib, reader: r }, 0));
}

// The newest read of each library in a project: library id -> { id, digest, names, copy, ... }.
export function lastRuns(store, project) {
  const out = {};
  const rows = store.db.prepare('SELECT id, params FROM runs WHERE project = ? AND extractor = ? ORDER BY event DESC').iterate(project, `cut0.${EXTRACTOR}`);
  for (const row of rows) {
    const p = JSON.parse(row.params);
    if (typeof p.library === 'string' && !out[p.library]) out[p.library] = { id: row.id, ...p };
  }
  return out;
}

// Where a file is used in the timelines, from the newest read of each library: its fcp.use observations.
export function usesOf(store, project, asset) {
  return Object.values(lastRuns(store, project)).flatMap((r) => store.listObservations({ project, asset, name: 'fcp.use', run: r.id, latest: false, full: true }));
}
// How many timeline uses each file has: Map of asset id to count.
export function useCounts(store, project) {
  const runs = Object.values(lastRuns(store, project)).map((r) => r.id);
  const out = new Map();
  if (!runs.length) return out;
  const rows = store.db.prepare(`SELECT asset, count(*) AS n FROM observations WHERE project = ? AND name = 'fcp.use' AND run IN (${runs.map(() => '?').join(',')}) GROUP BY asset`).all(project, ...runs);
  for (const r of rows) out.set(r.asset, r.n);
  return out;
}

// Keep the newest copies of one library (at least two), so the next read has the one before to compare with.
// Also cap stale .media-*.json caches under fcp-copies so removed libraries do not accumulate forever.
function prune(root, keep, ownerKey) {
  const mine = [];
  const caches = [];
  for (const e of fs.readdirSync(root, { withFileTypes: true })) {
    const full = path.join(root, e.name);
    if (e.isFile() && e.name.startsWith('.media-') && e.name.endsWith('.json')) {
      try { caches.push({ full, t: fs.statSync(full).mtimeMs }); } catch { /* ignore */ }
      continue;
    }
    if (!e.isDirectory()) continue;
    try {
      const owner = fs.readFileSync(path.join(full, '.cut0-library'), 'utf8');
      if (owner === ownerKey) mine.push({ dir: full, t: fs.statSync(full).mtimeMs });
    } catch { /* not a copy of this library */ }
  }
  mine.sort((a, b) => b.t - a.t);
  for (const m of mine.slice(Math.max(2, keep))) removeCopy(m.dir, [root]);
  if (caches.length > MAX_MEDIA_CACHES) {
    caches.sort((a, b) => b.t - a.t);
    for (const c of caches.slice(MAX_MEDIA_CACHES)) try { fs.rmSync(c.full, { force: true }); } catch { /* best effort */ }
  }
}

const typeOf = (a) => (IMAGE_TYPE.test(String(a.uttype ?? '')) ? 'image' : a.video ? 'video' : a.audio ? 'audio' : 'video');

// Existing Final Cut project sequence identities in a project, used to keep cut0's sequence asset id
// stable if Final Cut assigns a new FFLibraryItem.identifier when a project is moved between events
// or libraries while its storeUUID or sequenceUID (FFAnchoredSequence.mediaIdentifier) stays the same.
export function priorFcpSequences(store, project) {
  const existingIds = new Set();
  const byId = new Map();
  const byFcpProject = new Map();
  const byStoreUuid = new Map();
  const bySequenceUid = new Map();
  const addTo = (map, key, entry) => {
    if (typeof key !== 'string' || !key) return;
    if (!map.has(key)) map.set(key, new Map());
    map.get(key).set(entry.id, entry);
  };
  const ensure = (id) => {
    existingIds.add(id);
    if (!byId.has(id)) byId.set(id, { id, fcpProjects: new Set(), lastFcpProject: null });
    return byId.get(id);
  };
  const assetRows = store.db.prepare(
    "SELECT a.id, a.data FROM assets a JOIN asset_paths p ON p.asset = a.id WHERE p.project = ? AND a.type = 'sequence'",
  ).all(project);
  for (const r of assetRows) {
    let fcp = null;
    try { fcp = JSON.parse(r.data || '{}')?.fcp ?? null; } catch { fcp = null; }
    if (!fcp || fcp.reference) continue;
    const entry = ensure(r.id);
    if (typeof fcp.project === 'string' && fcp.project) {
      entry.fcpProjects.add(fcp.project);
      entry.lastFcpProject = fcp.project;
      byFcpProject.set(fcp.project, r.id);
      // In Final Cut Pro, FFLibraryItem.identifier equals storeUUID; index it so projects ingested
      // before store_uuid was saved still match by storeUUID on a move.
      addTo(byStoreUuid, fcp.project, entry);
    }
    if (typeof fcp.store_uuid === 'string' && fcp.store_uuid) addTo(byStoreUuid, fcp.store_uuid, entry);
    if (typeof fcp.sequence === 'string' && fcp.sequence) addTo(bySequenceUid, fcp.sequence, entry);
  }
  const obsRows = store.db.prepare(
    "SELECT asset, value FROM observations WHERE project = ? AND name = 'fcp.sequence' ORDER BY event ASC",
  ).all(project);
  for (const r of obsRows) {
    let v = null;
    try { v = JSON.parse(r.value || '{}'); } catch { v = null; }
    if (!v || v.is_reference || typeof r.asset !== 'string') continue;
    const entry = ensure(r.asset);
    if (typeof v.project === 'string' && v.project) {
      entry.fcpProjects.add(v.project);
      entry.lastFcpProject = v.project;
      byFcpProject.set(v.project, r.asset);
      addTo(byStoreUuid, v.project, entry);
    }
    if (typeof v.store_uuid === 'string' && v.store_uuid) addTo(byStoreUuid, v.store_uuid, entry);
    if (typeof v.sequence_uid === 'string' && v.sequence_uid) addTo(bySequenceUid, v.sequence_uid, entry);
  }
  return { existingIds, byId, byFcpProject, byStoreUuid, bySequenceUid };
}

export function resolveProjectIds(projects, prior) {
  const list = Array.isArray(projects) ? projects : [];
  const resolved = new Map();
  if (!prior || !prior.existingIds?.size) {
    for (const p of list) resolved.set(p, { id: sequenceAssetId(p.id), relinkedFrom: null });
    return resolved;
  }
  const currentFcpIds = new Set(list.map((p) => p.id).filter((x) => typeof x === 'string' && x));
  const usedIds = new Set();
  // Pass 1: exact matches by prior FCP project id or canonical sequenceAssetId(p.id).
  for (const p of list) {
    const direct = sequenceAssetId(p.id);
    if (typeof p.id === 'string' && prior.byFcpProject.has(p.id)) {
      const id = prior.byFcpProject.get(p.id);
      if (!usedIds.has(id)) {
        usedIds.add(id);
        resolved.set(p, { id, relinkedFrom: null });
        continue;
      }
    }
    if (prior.existingIds.has(direct) && !usedIds.has(direct)) {
      usedIds.add(direct);
      resolved.set(p, { id: direct, relinkedFrom: null });
    }
  }
  // Pass 2: re-link moved projects whose FFLibraryItem.identifier changed while storeUUID or
  // sequenceUID stayed the same, provided the old project id is no longer in the library (so a
  // duplicated project always gets its own new id).
  const uniqueMatch = (map, key) => {
    if (typeof key !== 'string' || !key) return null;
    const bucket = map?.get(key);
    if (!bucket) return null;
    const eligible = [...bucket.values()].filter((e) => !usedIds.has(e.id) && ![...e.fcpProjects].some((pid) => currentFcpIds.has(pid)));
    return eligible.length === 1 ? eligible[0] : null;
  };
  for (const p of list) {
    if (resolved.has(p)) continue;
    const match = uniqueMatch(prior.byStoreUuid, p.storeUUID)
      ?? uniqueMatch(prior.bySequenceUid, p.sequenceUID);
    if (match) {
      usedIds.add(match.id);
      resolved.set(p, { id: match.id, relinkedFrom: match.lastFcpProject });
    } else {
      const id = sequenceAssetId(p.id);
      usedIds.add(id);
      resolved.set(p, { id, relinkedFrom: null });
    }
  }
  return resolved;
}

// The records for one read: assets first, then the observations, all from plain values. files:
// library asset id -> { content_id, size } for the media files found.
export function recordsOf(doc, { keepNames = false, keepProjectNames = keepNames, files = {}, maxObservations = MAX_OBSERVATIONS, priorSequences = null } = {}) {
  const lib = doc.library;
  const libKey = hex('fcp-library', lib.libraryID ?? lib.storeUUID ?? '').slice(0, 16);
  const assets = [];
  const items = [];
  const pushItem = (obs) => {
    if (items.length >= maxObservations) {
      throw new Refusal({ field: 'source', fix: `this library read produces more than ${maxObservations} observations; split older projects into another library before importing.` }, 422);
    }
    items.push(obs);
  };
  const media = new Map();
  for (const a of doc.assets || []) {
    const id = mediaAssetId(a.uid);
    const start = ratQ(a.startR) ?? seconds(0);
    const dur = ratQ(a.durationR);
    const type = typeOf(a);
    const fps = typeof a.fps === 'number' ? a.fps : null;
    const probe = {
      source: EXTRACTOR, fcp: { asset: a.uid }, uttype: a.uttype ?? null, type,
      duration: a.duration ?? null, ...(dur ? { duration_exact: dur.toString() } : {}),
      fps: type === 'video' ? fps : null, rate: type === 'video' ? rateOfFps(fps) : null, tc_start: start.toString(),
      rotation: a.rotation ?? null, format: a.format ?? null,
      sound: a.audio ? { rate: a.audioRate ?? null, channels: a.audioChannels ?? null } : null,
    };
    assets.push({ id, type, path: `fcp://library/${libKey}/asset/${a.uid}`, probe });
    const file = typeof files[a.uid]?.content_id === 'string' ? files[a.uid].content_id : null;
    media.set(a.uid, { id, start, type, file });
    if (file) pushItem({ name: 'fcp.file', about: { asset: id, in: null, out: null }, value: { asset: file, bytes: files[a.uid].size ?? null } });
    if (keepNames && typeof a.ref === 'string') pushItem({ name: 'fcp.name', about: { asset: id, in: null, out: null }, value: { name: a.ref, of: 'media' }, text: a.ref, class: 'P' });
  }
  const sequences = [];
  const refList = Array.isArray(doc.references) ? doc.references : [];
  const refIdSet = new Set(refList.map((r) => r.id));
  const emittedRefs = new Set();

  const walkItem = (seqId, ownerMeta, it, parent, { angleId = null, ownerKey, formatFallback = null } = {}) => {
    const a = ratQ(it.startR ?? it.atR);
    const d = ratQ(it.durationR);
    const about = a && d ? { asset: seqId, in: a.toString(), out: a.add(d).toString() } : null;
    if (!about) {
      // a connected storyline stores no length of its own; its items carry the ranges
      for (const c of [...(it.connected || []), ...(it.items || [])]) walkItem(seqId, ownerMeta, c, parent, { angleId, ownerKey, formatFallback });
      return;
    }
    let refSeqId = null;
    if (it.ref && refIdSet.has(it.ref)) refSeqId = refSequenceAssetId(it.ref);
    else if (!it.ref && it.inner && Array.isArray(it.inner.timeline) && it.inner.timeline.length > 0) {
      const inlineKey = `${ownerKey}:${it.id}`;
      refSeqId = emitReference({
        id: inlineKey, kind: 'compound', originR: it.inner.originR ?? '0s',
        durationR: it.inner.durationR ?? it.durationR ?? null, duration: it.duration ?? null,
        ...(formatFallback ?? {}), timeline: it.inner.timeline,
      });
    }
    const sources = [];
    const fileRefs = [];
    const uses = [];
    if (!refSeqId) {
      for (const uid of it.assetUIDs || []) {
        const m = media.get(uid);
        const s = ratQ(it.sourceStartR);
        const dr = ratQ(it.durationR);
        if (m && s && dr && m.type !== 'image') {
          const tin = s.sub(m.start);
          sources.push(`cut0://range/${m.id}/${tin}-${tin.add(dr)}`);
          if (m.file) {
            fileRefs.push(`cut0://range/${m.file}/${tin}-${tin.add(dr)}`);
            uses.push({ m, about: { asset: m.file, in: tin.toString(), out: tin.add(dr).toString() } });
          }
        } else if (m) {
          sources.push(`cut0://asset/${m.id}`);
          if (m.file) {
            fileRefs.push(`cut0://asset/${m.file}`);
            uses.push({ m, about: { asset: m.file, in: null, out: null } });
          }
        }
      }
    }
    // A split edit: the clip's sound plays over its own range of the film, from its own source range.
    let audio = null;
    const [aAt, aDur, aSrc] = [ratQ(it.audio?.startR), ratQ(it.audio?.durationR), ratQ(it.audio?.sourceStartR)];
    if (it.kind === 'clip' && aAt && aDur && aSrc) {
      const aSources = [];
      const aFiles = [];
      for (const uid of it.assetUIDs || []) {
        const m = media.get(uid);
        if (!m || m.type === 'image') continue;
        const tin = aSrc.sub(m.start);
        if (tin.cmp(seconds(0)) < 0) continue;
        aSources.push(`cut0://range/${m.id}/${tin}-${tin.add(aDur)}`);
        if (m.file) aFiles.push(`cut0://range/${m.file}/${tin}-${tin.add(aDur)}`);
      }
      audio = { in: aAt.toString(), out: aAt.add(aDur).toString(), lead_s: it.audio.lead ?? null, trail_s: it.audio.trail ?? null, parts: it.audio.parts ?? null, sources: aSources, ...(aFiles.length ? { files: aFiles } : {}) };
    }
    const base = { item: it.id, tc: it.tc ?? null, ...(angleId ? { angle_id: angleId } : {}) };
    // On the file: where this range of it sits in the film or referenced sequence.
    for (const u of uses) {
      pushItem({ name: 'fcp.use', about: u.about, value: { ...base, sequence: seqId, ...ownerMeta, kind: it.kind, lane: it.lane ?? 0, at: { in: about.in, out: about.out }, media: u.m.id, enabled: it.enabled ?? true } });
    }
    const srcStartStr = refSeqId ? ratStr(it.sourceStartR) : null;
    pushItem({
      name: 'fcp.placement', about,
      value: {
        ...base, kind: it.kind, lane: it.lane ?? 0, connected_to: parent, sources, ...(fileRefs.length ? { files: fileRefs } : {}), roles: it.roles ?? [], enabled: it.enabled ?? true,
        ...(it.ref ? { ref: it.ref, ref_kind: it.refKind ?? null } : {}),
        ...(refSeqId ? { ref_sequence: refSeqId, ...(srcStartStr !== null ? { source_start: srcStartStr } : {}) } : {}),
        ...(typeof it.videoAngle === 'string' && it.videoAngle ? { video_angle: it.videoAngle } : {}),
        ...(Array.isArray(it.audioAngles) && it.audioAngles.length ? { audio_angles: it.audioAngles } : {}),
        ...(it.retimed ? { retimed: true } : {}),
        ...(it.rateConform ? { rate_conform: it.rateConform } : {}), ...(it.components ? { components: it.components } : {}), ...(audio ? { audio } : {}),
      },
    });
    const redactParams = (list) => (list ?? []).map((v) => (v && typeof v === 'object' ? { ...v, param: null } : v));
    if (it.kind === 'title' || it.kind === 'generator') {
      const tpl = it.ownTemplate ? (it.templateRef ?? 'user-template') : (it.template ?? null);
      const vals = it.ownTemplate ? redactParams(it.templateValues) : (it.templateValues ?? []);
      pushItem({ name: `fcp.${it.kind}`, about, value: { ...base, template: tpl, template_type: it.templateType ?? null, text_values: it.textValues ?? null, values: vals } });
      if (keepNames && it.ownTemplate && typeof it.template === 'string' && it.template) {
        pushItem({ name: 'fcp.name', about, value: { ...base, name: it.template, of: it.kind }, text: it.template, class: 'P' });
      }
    }
    for (const e of it.effects || []) {
      if (typeof e === 'string') {
        pushItem({ name: 'fcp.effect', about, value: { ...base, name: e } });
      } else if (e.own) {
        pushItem({ name: 'fcp.effect', about, value: { ...base, effect: e.key ?? null, id: e.ref ?? 'user-effect', name: null, type: e.type, params: redactParams(e.params), values: redactParams(e.values) } });
        const label = e.name ?? e.id;
        if (keepNames && it.kind !== 'transition' && typeof label === 'string' && label) {
          pushItem({ name: 'fcp.name', about, value: { ...base, effect: e.key ?? null, name: label, of: 'effect' }, text: label, class: 'P' });
        }
      } else {
        pushItem({ name: 'fcp.effect', about, value: { ...base, effect: e.key ?? null, id: e.id, name: e.name, type: e.type, params: e.params ?? [], values: e.values ?? [] } });
      }
    }
    for (const e of it.adjusted || []) pushItem({ name: 'fcp.effect', about, value: { ...base, name: e.effect, intrinsic: true, params: e.params ?? [] } });
    if (it.volume) pushItem({ name: 'fcp.volume', about, value: { ...base, ...it.volume } });
    if (it.audioFades && Object.keys(it.audioFades).some((k) => k.endsWith('Offset'))) pushItem({ name: 'fcp.audio_fades', about, value: { ...base, ...it.audioFades } });
    if (it.kind === 'transition') {
      const fx = (it.effects ?? []).map((e) => (e && typeof e === 'object' && e.own ? { id: e.ref ?? 'user-effect', name: null, type: e.type } : e));
      pushItem({ name: 'fcp.transition', about, value: { ...base, effects: fx, head_shift: it.headShift ?? null } });
      if (keepNames) {
        for (const e of it.effects ?? []) {
          const label = e && typeof e === 'object' && e.own ? (e.name ?? e.id) : null;
          if (typeof label === 'string' && label) {
            pushItem({ name: 'fcp.name', about, value: { ...base, name: label, of: 'transition' }, text: label, class: 'P' });
          }
        }
      }
    }
    if (keepNames && typeof it.name === 'string') pushItem({ name: 'fcp.name', about, value: { ...base, name: it.name, of: 'item' }, text: it.name, class: 'P' });
    for (const c of it.connected || []) walkItem(seqId, ownerMeta, c, it.id, { angleId, ownerKey, formatFallback });
    for (const c of it.items || []) walkItem(seqId, ownerMeta, c, it.id, { angleId, ownerKey, formatFallback });
  };

  const emitReference = (ref) => {
    const refSeqId = refSequenceAssetId(ref.id);
    if (emittedRefs.has(refSeqId)) return refSeqId;
    emittedRefs.add(refSeqId);
    const dur = ratQ(ref.durationR);
    const rate = rateOfFrame(ref.frameDuration);
    const angles = Array.isArray(ref.angles) ? ref.angles : null;
    const probe = {
      source: EXTRACTOR, fcp: { reference: ref.id, ref_kind: ref.kind ?? 'compound' }, type: 'sequence',
      duration: ref.duration ?? null, ...(dur ? { duration_exact: dur.toString() } : {}), fps: ref.fps ?? null, rate,
      width: ref.frameSize?.[0] ?? null, height: ref.frameSize?.[1] ?? null, format: ref.format ?? null, sound: ref.audioRate ? { rate: ref.audioRate } : null,
    };
    assets.push({ id: refSeqId, type: 'sequence', path: `fcp://library/${libKey}/reference/${ref.id}`, probe });
    const whole = { asset: refSeqId, in: null, out: null };
    pushItem({
      name: 'fcp.sequence', about: whole,
      value: {
        is_reference: true, reference: ref.id, ref_kind: ref.kind ?? 'compound', origin: ratStr(ref.originR) ?? '0',
        format: ref.format ?? null, frame_size: ref.frameSize ?? null, fps: ref.fps ?? null, frame_duration: ratStr(ref.frameDuration),
        audio_rate: ref.audioRate ?? null, duration: ref.duration ?? null,
        ...(angles ? {
          angles: angles.map((a) => ({
            id: a.id, enabled: a.enabled !== false, ...(ratStr(a.originR) !== null ? { origin: ratStr(a.originR) } : {}),
          })),
        } : {}),
      },
    });
    if (keepNames && typeof ref.name === 'string') pushItem({ name: 'fcp.name', about: whole, value: { name: ref.name, of: 'reference' }, text: ref.name, class: 'P' });
    const fmt = { format: ref.format ?? null, frameSize: ref.frameSize ?? null, fps: ref.fps ?? null, frameDuration: ref.frameDuration ?? null, audioRate: ref.audioRate ?? null };
    if (angles) {
      for (const a of angles) {
        if (keepNames && typeof a.name === 'string') pushItem({ name: 'fcp.name', about: whole, value: { name: a.name, of: 'angle', angle: a.id }, text: a.name, class: 'P' });
        for (const it of a.timeline || []) walkItem(refSeqId, { reference: ref.id }, it, null, { angleId: a.id, ownerKey: `${ref.id}:${a.id}`, formatFallback: fmt });
      }
    } else {
      for (const it of ref.timeline || []) walkItem(refSeqId, { reference: ref.id }, it, null, { ownerKey: ref.id, formatFallback: fmt });
    }
    return refSeqId;
  };

  const resolvedProjects = resolveProjectIds(doc.projects || [], priorSequences);
  const idByFcpProject = new Map();
  for (const p of doc.projects || []) {
    const { id, relinkedFrom } = resolvedProjects.get(p) ?? { id: sequenceAssetId(p.id), relinkedFrom: null };
    if (typeof p.id === 'string' && p.id) idByFcpProject.set(p.id, id);
    const dur = ratQ(p.durationR);
    const rate = rateOfFrame(p.frameDuration);
    const probe = {
      source: EXTRACTOR, fcp: { project: p.id, store_uuid: p.storeUUID ?? null, sequence: p.sequenceUID ?? null }, type: 'sequence',
      duration: p.duration ?? null, ...(dur ? { duration_exact: dur.toString() } : {}), fps: p.fps ?? null, rate,
      width: p.frameSize?.[0] ?? null, height: p.frameSize?.[1] ?? null, format: p.format ?? null, sound: p.audioRate ? { rate: p.audioRate } : null,
    };
    assets.push({ id, type: 'sequence', path: `fcp://library/${libKey}/project/${p.id}`, probe });
    sequences.push({ id, project: p.id, ...(relinkedFrom ? { relinked_from: relinkedFrom } : {}), duration: dur ? dur.toString() : null });
    const whole = { asset: id, in: null, out: null };
    pushItem({
      name: 'fcp.sequence', about: whole,
      value: { project: p.id, store_uuid: p.storeUUID ?? null, sequence_uid: p.sequenceUID ?? null,
        ...(relinkedFrom ? { relinked_from: relinkedFrom } : {}),
        format: p.format ?? null, frame_size: p.frameSize ?? null, fps: p.fps ?? null, frame_duration: ratStr(p.frameDuration), audio_rate: p.audioRate ?? null,
        duration: p.duration ?? null, duration_tc: p.durationTC ?? null, saved: p.modDate ?? null, items: p.stats ?? {}, lanes: p.lanes ?? {}, media_used: p.assetsUsed ?? 0, timing: p.timingCheck ?? null },
    });
    if ((keepNames || keepProjectNames) && typeof p.name === 'string') {
      pushItem({ name: 'fcp.name', about: whole, value: { name: p.name, of: 'project', event: p.event ?? null }, text: p.name, class: 'P' });
    }
    const fmt = { format: p.format ?? null, frameSize: p.frameSize ?? null, fps: p.fps ?? null, frameDuration: p.frameDuration ?? null, audioRate: p.audioRate ?? null };
    for (const it of p.timeline || []) walkItem(id, { project: p.id }, it, null, { ownerKey: p.id, formatFallback: fmt });
    for (const m of Array.isArray(p.markers) ? p.markers : []) {
      const a = ratQ(m.tR);
      if (!a) continue;
      const d = ratQ(m.durationR) ?? seconds(0);
      const about = { asset: id, in: a.toString(), out: a.add(d).toString() };
      pushItem({ name: 'fcp.marker', about, value: { marker: m.id ?? null, kind: m.kind, tc: m.tc ?? null, on: m.on ?? null, local: m.local ?? null, text_chars: m.nameChars ?? (typeof m.name === 'string' ? m.name.length : null), ...(m.approx ? { approx: true } : {}) } });
      if (keepNames && typeof m.name === 'string' && m.name) pushItem({ name: 'fcp.marker_text', about, value: { marker: m.id ?? null, text: m.name }, text: m.name, class: 'P' });
    }
  }
  for (const ref of refList) emitReference(ref);
  return { assets, sequences, items, libKey, idByFcpProject };
}

// One step from the diff, as an observed step: what changed, where, and its C2PA action.
function stepOf(s, { sequence, observed, app }) {
  const where = s.tc ? ` at ${s.tc}${s.lane !== undefined ? ` lane ${s.lane}` : ''}` : '';
  const short = (v) => (v === undefined ? '' : JSON.stringify(v));
  let detail = '';
  if (s.step === 'parameter.changed') detail = ` ${s.effect} ${s.param}: ${short(s.from)} -> ${short(s.to)}${s.display ? ` (inspector ${short(s.display.from)} -> ${short(s.display.to)})` : ''}`;
  else if (s.from !== undefined || s.to !== undefined) detail = ` ${short(s.from)} -> ${short(s.to)}`;
  if (s.effect && s.step !== 'parameter.changed') detail += ` ${s.effect}`;
  if (s.template) detail += ` template ${s.template}`;
  const at = typeof s.start === 'number' && sequence ? seconds(s.start) : null;
  return {
    do: `${s.step}${s.kind ? ` ${s.kind}` : ''}${where}${detail}`.slice(0, 2000),
    change: s.step, action: s.action, panel: s.effect || s.param ? 'inspector' : 'timeline',
    ...(s.param ? { control: `${s.effect ?? ''} ${s.param}`.trim() } : {}),
    ...(s.from !== undefined || s.to !== undefined ? { value: `${short(s.from)} -> ${short(s.to)}`.slice(0, 300) } : {}),
    ...(s.tc ? { at: s.tc } : {}),
    ...(sequence ? { about: at ? { asset: sequence, in: at.toString(), out: at.toString() } : { asset: sequence } } : {}),
    app, observed, detail: s,
  };
}

// Every FFAsset uid played by at least one project (including through referenced or inline compound,
// multicam and synchronized clips).
export function playedAssetUids(doc) {
  const played = new Set();
  const refById = new Map((Array.isArray(doc?.references) ? doc.references : []).map((r) => [r.id, r]));
  const seenRefs = new Set();
  const walk = (items) => {
    for (const it of items || []) {
      for (const uid of it.assetUIDs || []) if (typeof uid === 'string') played.add(uid);
      if (it.ref && refById.has(it.ref) && !seenRefs.has(it.ref)) {
        seenRefs.add(it.ref);
        const ref = refById.get(it.ref);
        if (Array.isArray(ref.angles)) {
          for (const a of ref.angles) walk(a.timeline);
        } else walk(ref.timeline);
      }
      if (it.inner && Array.isArray(it.inner.timeline)) walk(it.inner.timeline);
      if (it.connected) walk(it.connected);
      if (it.items) walk(it.items);
    }
  };
  for (const p of doc?.projects || []) walk(p.timeline);
  return played;
}

// Newest known fcp.file mapping (library asset id -> { content_id, size }) in a project across all
// earlier runs, used when reading database-only automatic backups that contain no Original Media.
export function priorFcpFilesByAsset(store, project) {
  const out = {};
  // Also of an entry that is out of the film with its clip: a read says the same of the library meanwhile.
  const rows = store.db.prepare("SELECT asset, value FROM main.observations WHERE project = ? AND name = 'fcp.file' ORDER BY event DESC").all(project);
  for (const r of rows) {
    if (!r.asset || out[r.asset]) continue;
    try {
      const v = JSON.parse(r.value);
      if (typeof v?.asset === 'string') out[r.asset] = { content_id: v.asset, size: typeof v.bytes === 'number' ? v.bytes : null };
    } catch { /* malformed observation */ }
  }
  return out;
}

// Unique (lowercase basename, byte size) index over local files already ingested in store within
// owner-approved roots (or already possessing a ready proxy on disk). Ambiguous pairs are dropped
// so a match is never guessed.
function knownFilesIndex(store, allowedRoots, project = null) {
  const realOrNull = (p) => { try { return fs.realpathSync(p); } catch { return null; } };
  const roots = (Array.isArray(allowedRoots) ? allowedRoots : []).map(realOrNull).filter(Boolean);
  const index = new Map();
  const rows = store.db.prepare("SELECT DISTINCT p.asset, p.project, p.path, a.data, a.media FROM asset_paths p JOIN assets a ON a.id = p.asset WHERE p.path LIKE '/%' AND a.type != 'sequence'").all();
  for (const r of rows) {
    let bytes = null;
    try { bytes = JSON.parse(r.data || '{}').bytes ?? null; } catch { bytes = null; }
    if (typeof bytes !== 'number' || bytes <= 0) continue;
    const real = realOrNull(r.path);
    const inRoot = Boolean(real && roots.length && inside(real, roots));
    let hasReadyMedia = false;
    if (!inRoot && (!project || r.project === project)) {
      try {
        const m = JSON.parse(r.media || '{}');
        hasReadyMedia = m?.status === 'ready' || m?.poster_status === 'ready';
      } catch { hasReadyMedia = false; }
    }
    if (!inRoot && !hasReadyMedia) continue;
    const baseName = path.basename(real ?? r.path).toLowerCase();
    const key = `${baseName}\u0000${bytes}`;
    const prev = index.get(key);
    if (prev === undefined) index.set(key, { content_id: r.asset, size: bytes, ...(inRoot ? { path: real } : {}) });
    else if (prev && prev.content_id !== r.asset) index.set(key, null);
  }
  const out = {};
  for (const [k, v] of index) if (v) out[k] = v;
  return out;
}

// Local-file (ingested, non-fcp://) asset ids already present in a project, with those that are out of it
// with a folder: the library has them still, and only a timeline that uses one brings it back
// (clips-out.mjs).
function knownFileAssetIds(store, project) {
  return store.db.prepare("SELECT DISTINCT p.asset FROM main.asset_paths p JOIN assets a ON a.id = p.asset WHERE p.project = ? AND a.type != 'sequence' AND p.path NOT LIKE 'fcp://%'")
    .all(project).map((r) => r.asset);
}

// The reading half of an import, which touches only files: copy the library, read the copy, find
// the content ids of its media files, and the steps since the copy read before. prevs: the newest
// run of each library (from lastRuns). Returns plain values; toIngest carries local paths only for
// daemon-internal auto-ingest of played clips and never leaves importFcp.
export async function readSide({
  source = {}, root, wait, keepNames = false, keepProjectNames = keepNames, keep = KEEP_COPIES, prevs = {}, concepts = [], maxItems = MAX_ITEMS, copyName = null, project = '',
  allowedRoots = [], priorByAsset = null, knownByNameSize = null, knownAssets = null, log = () => {},
}) {
  const got = await copyOf(source, root, { log, wait, copyName });
  let keepCopy = false;
  try {
    let doc;
    try {
      doc = JSON.parse(toJson(readLibrary(got.folder, { keepNames, keepProjectNames, copyReport: got.report, maxItems })));
    } catch (e) {
      throw new Refusal({ field: 'source', fix: `the copy could not be read as a Final Cut library (${e.message}).` }, 422);
    }
    const libraryID = validLibId(doc.library.libraryID) ?? validLibId(doc.library.storeUUID) ?? 'unknown';
    const ownerKey = project ? `${project}\u0000${libraryID}` : libraryID;
    const library = { catalog: doc.library.catalogVersion ?? null, backup: doc.library.backupDate ?? null, automatic: !!doc.library.isAutomaticBackup };
    if (got.ours) fs.writeFileSync(path.join(got.folder, '.cut0-library'), ownerKey, { mode: 0o600 });
    const libKey = hex('fcp-library', libraryID).slice(0, 16);
    const mediaSource = source.bundle || source.copy ? source : (got.mediaRoot ? { sourceBundle: got.mediaRoot } : {});
    let priorFiles = null;
    if (priorByAsset && typeof priorByAsset === 'object') {
      priorFiles = {};
      for (const a of doc.assets || []) {
        const hit = priorByAsset[mediaAssetId(a.uid)];
        if (hit) priorFiles[a.uid] = hit;
      }
    }
    const files = await mediaIdsOf(got.folder, liveLibraryOf(got.folder, mediaSource), {
      cacheFile: path.join(root, `.media-${libKey}.json`),
      allowedRoots,
      priorFiles,
      knownByNameSize,
      includePaths: true,
      automaticBackup: !!doc.library.isAutomaticBackup,
    });
    const playedUids = playedAssetUids(doc);
    // Auto-ingest not only played clips, but also every library still and audio file
    // found on disk so photos and songs are ingested and analysed without an extra owner step.
    const autoUids = new Set(playedUids);
    for (const a of doc.assets || []) {
      const t = typeOf(a);
      if (t === 'image' || t === 'audio') autoUids.add(a.uid);
    }
    const knownSet = Array.isArray(knownAssets) ? new Set(knownAssets) : null;
    const toIngest = [];
    const queuedIds = new Set();
    for (const uid of autoUids) {
      const f = files.ids[uid];
      const p = files.paths?.[uid];
      if (!f || !p) continue;
      if (knownSet && knownSet.has(f.content_id)) continue;
      if (queuedIds.has(`${f.content_id}\u0000${p}`)) continue;
      queuedIds.add(`${f.content_id}\u0000${p}`);
      toIngest.push({ uid, content_id: f.content_id, size: f.size, path: p });
    }
    const digest = hex(digestOf(doc), toJson(Object.keys(files.ids).sort().map((k) => [k, files.ids[k].content_id]), 0));
    const prev = prevs[libraryID] ?? null;
    const counts = { found: files.found, missing: files.missing, hashed: files.hashed, live: files.live };
    const report = { files: got.report?.files ?? null, clean: got.report?.clean ?? null };
    const prevProjectNames = prev ? (prev.project_names === true || prev.names === true) : false;
    if (prev && prev.digest === digest && prev.names === keepNames && prevProjectNames === keepProjectNames) {
      return { unchanged: true, libraryID, library, report, counts, ids: files.ids, playedUids: [...autoUids], ...(toIngest.length ? { toIngest } : {}) };
    }
    // The steps between the copy read last time and this one.
    let diff = null;
    const prevFolder = prev?.copy ? path.join(root, prev.copy) : null;
    if (prevFolder && got.ours && fs.existsSync(prevFolder)) {
      const d = diffCopies(prevFolder, got.folder, { keepNames: false, models: true });
      const known = new Set(concepts);
      // The Final Cut steps of a project are extra: a project they cannot be made for still has its
      // read, and the read counts it (importFcp).
      const howOf = (p) => {
        try { return finalCutStepsOfRead(p, { concepts: known }); } catch { return null; }
      };
      diff = { from: d.old.backupDate ?? null, to: d.new.backupDate ?? null, library: d.library || [], projects: d.projects.map((p) => ({ id: p.project.new.id, steps: p.steps, how: howOf(p) })) };
    }
    if (got.ours) prune(root, keep, ownerKey);
    keepCopy = true;
    return {
      unchanged: false, libraryID, library, report, counts, digest, doc, ids: files.ids, playedUids: [...autoUids],
      ...(toIngest.length ? { toIngest } : {}),
      copy: got.ours ? path.basename(got.folder) : null, diff,
    };
  } finally {
    if (got.ours && !keepCopy) try { removeCopy(got.folder, [root]); } catch { /* best effort */ }
  }
}

const CHILD = fileURLToPath(new URL('./read-child.mjs', import.meta.url));
// readSide in a child process under the QoS of the caller (see withQos), so a big library does not
// hold up the daemon. Its log lines come back on stderr.
function readInChild(input, log, { maxStdoutBytes = MAX_CHILD_STDOUT, timeoutMs = CHILD_TIMEOUT_MS, heapMb = CHILD_HEAP_MB } = {}) {
  const copyName = !input.source?.copy ? `read-${Date.now().toString(36)}-${crypto.randomBytes(4).toString('hex')}` : null;
  const payload = copyName ? { ...input, copyName } : input;
  const cleanOrphan = () => {
    if (!copyName || !input.root) return;
    const p = path.join(input.root, copyName);
    try { if (fs.existsSync(p)) removeCopy(p, [input.root]); } catch { /* best effort */ }
  };
  return new Promise((resolve, reject) => {
    const child = spawn(...nicedCmd(process.execPath, [`--max-old-space-size=${heapMb}`, CHILD]), { stdio: ['pipe', 'pipe', 'pipe'] });
    adopt(child);
    const out = [];
    let outBytes = 0;
    let aborted = null;
    let err = '';
    const timer = setTimeout(() => {
      if (aborted) return;
      aborted = new Refusal({ field: 'source', fix: `reading the Final Cut library timed out after ${Math.max(1, Math.round(timeoutMs / 1000))} s; check that the library databases are intact and try again.` }, 422);
      out.length = 0;
      try { child.kill('SIGKILL'); } catch { /* already gone */ }
    }, timeoutMs);
    timer.unref?.();
    child.stdout.on('data', (d) => {
      if (aborted) return;
      outBytes += d.byteLength;
      if (outBytes > maxStdoutBytes) {
        aborted = new Refusal({ field: 'source', fix: `the library read output exceeded the ${maxStdoutBytes} byte limit; split older projects into another library before importing.` }, 422);
        out.length = 0;
        try { child.kill('SIGKILL'); } catch { /* already gone */ }
        return;
      }
      out.push(d);
    });
    child.stderr.on('data', (d) => {
      err += d;
      if (err.length > MAX_CHILD_STDERR_LINE) err = err.slice(-MAX_CHILD_STDERR_LINE);
      for (let i = err.indexOf('\n'); i >= 0; i = err.indexOf('\n')) { log(err.slice(0, i)); err = err.slice(i + 1); }
    });
    child.on('error', (e) => { clearTimeout(timer); cleanOrphan(); reject(e); });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (aborted) { cleanOrphan(); reject(aborted); return; }
      let msg;
      try { msg = JSON.parse(Buffer.concat(out).toString('utf8')); } catch {
        cleanOrphan();
        reject(new Refusal({ field: 'source', fix: `the library reader stopped with code ${code}; check that the library databases are intact and within the memory limit.` }, 422));
        return;
      }
      if (msg.refusal) { cleanOrphan(); reject(new Refusal(msg.refusal.problems, msg.refusal.status)); }
      else if (msg.error) { cleanOrphan(); reject(new Error(msg.error)); }
      else resolve(msg.result);
    });
    child.stdin.end(JSON.stringify(payload));
  });
}

// Ingest or tie played media files from a library read into the project so every clip a project
// plays has a cut0 asset record, proxy/poster and analysis without a separate owner ingest step.
async function ingestPlayedFiles({ store, project, dataDir, ingest, toIngest = [], ids = {}, playedUids = [], log = () => {} }) {
  const realOrNull = (p) => { try { return fs.realpathSync(p); } catch { return null; } };
  const storeDir = path.join(dataDir, 'store');
  const ownRoots = () => [...store.folders(project, { ever: true }).map((f) => realOrNull(f.path)), realOrNull(storeDir)].filter(Boolean);
  let probeActor = null;
  let hashActor = null;
  let addedCount = 0;
  const getProbeActor = async () => {
    if (!probeActor) probeActor = extractorActor('probe', 'ffprobe', `ffmpeg ${await toolVersion()}`);
    return probeActor;
  };
  const getHashActor = async () => {
    if (!hashActor) hashActor = extractorActor('hash', 'sha256', `ffmpeg ${await toolVersion()}`);
    return hashActor;
  };
  const out = clipsOut(store.db, project);
  const known = (id) => store.inProject(project, id) || out.has(id);
  const takeIn = ingest?.takeIn ?? store.recordAsset;
  const ensureProject = () => { if (!store.getProject(project)) store.createProject(DAEMON, { id: project }); };

  // 1) Tie any played asset already ingested in another cut0 project (even if this was a backup read).
  for (const uid of playedUids) {
    const cid = ids[uid]?.content_id;
    if (!cid || known(cid)) continue;
    const existing = store.getAsset(cid);
    if (!existing || existing.type === 'sequence') continue;
    const localPath = store.assetPaths(cid).find((p) => p.path.startsWith('/') && !p.reference)?.path ?? null;
    if (!localPath) continue;
    ensureProject();
    const rec = await takeIn(await getProbeActor(), project, {
      id: cid, path: localPath, reference: false, type: existing.type, probe: probeOf(existing),
    });
    if (rec.added) {
      addedCount++;
      ingest?.queueAsset?.(project, rec.asset, null);
    }
  }

  // 2) Ingest any played file found on disk that is not yet in this project.
  for (const item of toIngest) {
    const { uid, content_id: sampled, path: srcPath } = item;
    if (!srcPath) continue;
    if (known(sampled)) continue;
    let real;
    try {
      const lst = fs.lstatSync(srcPath);
      if (lst.isSymbolicLink() || !lst.isFile()) continue;
      real = fs.realpathSync(srcPath);
    } catch { continue; }
    let resolved;
    try { resolved = await resolveAsset(store, real, sampled, { project }); } catch { continue; }
    const { id: actualId, full, known: knownHash, split } = resolved;
    if (split && ids[uid]) ids[uid].content_id = actualId;
    if (known(actualId)) continue;
    let targetPath = real;
    let cloned = false;
    const heldAtSrc = store.holdOf(actualId, real) === true;
    const roots = ownRoots();
    if (!heldAtSrc && !inside(real, roots)) {
      try {
        targetPath = await copyIntoStoreNamed(real, actualId, storeDir);
        cloned = true;
      } catch (e) {
        log(`fcp: could not store played media ${actualId}: ${e.message.split('\n')[0]}`);
        continue;
      }
    }
    let info;
    try {
      info = await inspect(targetPath, 'path', { id: actualId });
    } catch (e) {
      if (cloned) try { fs.rmSync(targetPath, { force: true }); } catch { /* ignore */ }
      log(`fcp: could not probe played media ${actualId}: ${e.message.split('\n')[0]}`);
      continue;
    }
    ensureProject();
    const { asset, added } = await takeIn(await getProbeActor(), project, {
      id: actualId, path: targetPath, reference: false, type: info.type, probe: probeOf(info),
    });
    if (full && !asset.full_hash && (!knownHash || knownHash === full)) store.assetHash(await getHashActor(), actualId, full);
    if (added) {
      addedCount++;
      ingest?.queueAsset?.(project, asset, null);
    }
  }
  return addedCount;
}

// Read a library and write its records into a project. Returns counts, never names or paths.
// child: false reads in this process (for tests and tools).
export async function importFcp({
  store, project, source = {}, dataDir, ingest = null, allowedRoots = null, log = () => {}, wait, keep = KEEP_COPIES, child = true,
  maxItems = MAX_ITEMS, maxObservations = MAX_OBSERVATIONS, maxStdoutBytes = MAX_CHILD_STDOUT, timeoutMs = CHILD_TIMEOUT_MS, heapMb = CHILD_HEAP_MB,
} = {}) {
  if (!dataDir) throw new Error('importFcp needs the data folder');
  const root = copiesRoot(dataDir);
  const keepNames = !!store.settingsOf(project)['share.private'];
  // Always record project and event names as Class P fcp.name observations so the owner's board
  // always sees Final Cut project and event names; agents still see them only when share.private is on.
  const keepProjectNames = true;
  const prevs = lastRuns(store, project);
  const roots = Array.isArray(allowedRoots) ? allowedRoots : [...store.allFolders(), path.join(dataDir, 'store')];
  const priorByAsset = store.getProject(project) ? priorFcpFilesByAsset(store, project) : null;
  const knownByNameSize = knownFilesIndex(store, roots, project);
  const knownAssets = store.getProject(project) ? knownFileAssetIds(store, project) : [];
  const input = {
    source, root, wait, keepNames, keepProjectNames, keep, prevs, concepts: store.listConcepts().map((c) => c.id), maxItems, project,
    allowedRoots: roots, priorByAsset, knownByNameSize, knownAssets,
  };
  const r = child ? await readInChild(input, log, { maxStdoutBytes, timeoutMs, heapMb }) : await readSide({ ...input, log });
  const prev = prevs[r.libraryID] ?? null;
  const { catalog, backup } = r.library;
  const out = { project, library: hex('fcp-library', r.libraryID).slice(0, 16), catalog, backup, names: keepNames, unchanged: false,
    assets: { added: 0, known: 0 }, sequences: 0, observations: 0, steps: 0, guides: 0, guides_not_made: 0, copy: r.report,
    files: { found: r.counts.found, missing: r.counts.missing, read: r.counts.hashed, ingested: 0 } };
  const autoIngested = await ingestPlayedFiles({
    store, project, dataDir, ingest, toIngest: r.toIngest ?? [], ids: r.ids ?? {}, playedUids: r.playedUids ?? [], log,
  });
  if (r.unchanged) {
    out.files.ingested = new Set(Object.values(r.ids ?? {}).map((x) => x.content_id).filter((id) => store.inProject(project, id))).size;
    return {
      ...out, unchanged: true, run: prev.id,
      line: autoIngested
        ? `The library is as it was at run ${prev.id}; ingested ${autoIngested} played media file${autoIngested === 1 ? '' : 's'} into ${project}.`
        : `The library is as it was at run ${prev.id}: nothing written.`,
    };
  }
  let built;
  const priorSequences = store.getProject(project) ? priorFcpSequences(store, project) : null;
  try {
    built = recordsOf(r.doc, { keepNames, keepProjectNames, files: r.ids, maxObservations, priorSequences });
  } catch (e) {
    if (r.copy && r.copy !== prev?.copy) {
      try { removeCopy(path.join(root, r.copy), [root]); } catch { /* best effort */ }
    }
    throw e;
  }
  const { assets, sequences, items, idByFcpProject } = built;
  const seqIdOf = (fcpId) => (typeof fcpId === 'string' ? (idByFcpProject?.get(fcpId) ?? priorSequences?.byFcpProject.get(fcpId) ?? sequenceAssetId(fcpId)) : null);
  store.createProject(DAEMON, { id: project });
  const version = `${TOOL} ${PORT_VERSION}; catalog ${catalog ?? 'unknown'}`;
  const env = extractorActor(EXTRACTOR, TOOL, version);
  const mediaCount = assets.filter((a) => a.type !== 'sequence').length;
  const run = store.startRun(env, project, {
    params: { library: r.libraryID, digest: r.digest, names: keepNames, project_names: keepProjectNames, catalog, backup, automatic_backup: r.library.automatic,
      copy: r.copy, projects: sequences.length, media: mediaCount, files: r.counts.found },
  });
  for (const a of assets) {
    const rec = store.recordAsset(env, project, { id: a.id, path: a.path, reference: true, type: a.type, probe: a.probe });
    if (a.type === 'sequence') {
      if (!a.probe?.fcp?.reference) out.sequences++;
      const now = store.getAsset(a.id);
      if (a.probe.duration_exact && now.media?.duration_exact !== a.probe.duration_exact) {
        store.assetMedia(env, a.id, { duration: a.probe.duration, duration_exact: a.probe.duration_exact });
      }
    } else out.assets[rec.created ? 'added' : 'known']++;
  }
  out.files.ingested = new Set(Object.values(r.ids).map((x) => x.content_id).filter((id) => store.inProject(project, id))).size;
  for (let i = 0; i < items.length; i += 2000) out.observations += store.observe(run, items.slice(i, i + 2000)).length;
  if (r.diff) {
    const observed = { run, from: r.diff.from, to: r.diff.to };
    const app = { name: 'Final Cut Pro', ...(catalog ? { version: String(catalog) } : {}) };
    const steps = [
      ...r.diff.library.map((s) => stepOf(s, { sequence: s.id ? seqIdOf(s.id) : null, observed, app })),
      ...r.diff.projects.flatMap((p) => p.steps.map((s) => stepOf(s, { sequence: seqIdOf(p.id), observed, app }))),
    ];
    if (steps.length) out.steps = store.addObservedSteps(env, project, steps).length;
    // A guide is made after the read is stored, and a guide that cannot be made (no steps could be
    // worked out for a project with changes, or the guide was not stored) leaves the read as it is,
    // counted: the log says how many, never which.
    for (const p of r.diff.projects) {
      let made = null;
      try { made = p.how ? guideForRead(store, { project, sequence: seqIdOf(p.id), run, from: r.diff.from, to: r.diff.to, how: p.how }) : null; } catch { made = null; }
      if (made) out.guides++;
      else if (!p.how ? p.steps.length : p.how.subgoals.length || p.how.unsupported.length) out.guides_not_made++;
    }
    if (out.guides_not_made) log(`fcp: run ${run}: no guide for ${out.guides_not_made} project${out.guides_not_made === 1 ? '' : 's'} with changes`);
  }
  const unmade = out.guides_not_made ? ` cut0 could not make the guide of ${out.guides_not_made} project${out.guides_not_made === 1 ? '' : 's'} with changes.` : '';
  log(`fcp: run ${run}, ${out.sequences} projects, ${out.assets.added + out.assets.known} media (${out.files.found} files found, ${out.files.ingested} ingested), ${out.observations} observations, ${out.steps} steps`);
  return { ...out, run, line: `Read the library into ${project} as run ${run}: ${out.sequences} projects, ${out.assets.added} new media, ${out.files.found} files found (${out.files.ingested} of them ingested), ${out.observations} observations, ${out.steps} steps since the last read.${unmade}` };
}
