// The owner's own timelines as bases for an export: FCPXML files the owner exported from Final Cut
// Pro, since cut0 never opens Final Cut Pro. A file comes in two ways, each one step for the owner: dropped on the board, or saved in
// a folder the owner names once, which cut0 looks in and never writes to.
//
// Each file is matched to the project cut0 knows from its newest library read: by the project's
// own id (FCPXML's project uid against the library's project identifier), else by its times (the
// date it was saved, its length and its frame rate all the same; when two timelines of the library
// match by times, cut0 does not guess and says so). It is kept as that project's base, a copy in the
// data folder (mode 600), with its sha256; the newest for a timeline is its base. When the newest
// library read says the timeline changed after the file was saved, the base is stale, and every
// answer about it says so in one line, instead of an export quietly using it.
//
// What a base shows: ids, times, the format version and counts. The file keeps the owner's names,
// notes, titles and markers, and none of them is shown here. Reading and checking a file is done on
// a thread of its own (export-job.mjs), so a large file does not hold the daemon up.
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { lastRuns } from './connector.mjs';
import { onThread } from './export-job.mjs';
import { Refusal } from '../refusal.mjs';
import { READ_NOFOLLOW_FLAGS, writeFileAtomic } from '../io-safe.mjs';
import { readTv } from '../time.mjs';

const INDEX = 'fcp-bases.json';
const DIR = 'fcp-bases';
// The most bytes a base may have: a long film's timeline with effects and keyframes is a few MB.
export const BASE_LIMIT = 32 * 1024 * 1024;
export const BASES_EVERY_MS = 30 * 1000;
const KEEP = 2; // files kept for each timeline: its base and the one before
export const MOST_BASES = 20; // files kept for each project, the oldest let go first
export const FILES_PER_TICK = 8; // new or changed files taken in one look at the folders; the rest wait for the next
const QUIET_MS = 2000; // a file still being written is taken on a later look
// Where cut0 suggests the owner save the files: outside ~/Movies, where Final Cut Pro's libraries are.
export const SUGGESTED_FOLDER = path.join(os.homedir(), 'Documents', 'Final Cut timelines for cut0');
export const STALE_LINE = 'the timeline changed since this file was exported: export it again to keep titles and effects exact';
export const NO_BASE_LINE = 'Titles and effects are not in this file: it holds the ranges alone. To keep them, export the timeline from Final Cut Pro as XML and drop the file on the board, or save it in the folder cut0 watches, then export over that base.';

const when = (s) => { const t = Date.parse(String(s ?? '').replace(/^(\d{4}-\d\d-\d\d) (\d\d:\d\d:\d\d) ?([+-]\d\d)(\d\d)$/, '$1T$2$3:$4')); return Number.isFinite(t) ? t : null; };

// A path as the disk names it (its real path, in the case the disk keeps), or null.
const realOf = (p) => { try { return fs.realpathSync.native(p); } catch { return null; } };
// What a folder is, whatever path names it: its device and inode, or null.
const idOf = (p) => { try { const st = fs.statSync(p); return `${st.dev}:${st.ino}`; } catch { return null; } };
// What a folder and each folder above it are, by device and inode, going up as the disk does ("..").
function upward(p) {
  const out = [];
  for (let at = p, k = 0; k < 256; at = `${at}/..`, k++) {
    const id = idOf(at);
    if (!id || out.includes(id)) break;
    out.push(id);
  }
  return out;
}
// The folders cut0 stays out of: ~/Movies, cut0's data folder and its key folder.
const moviesOf = () => path.join(os.homedir(), 'Movies');

function readIndex(dataDir) {
  try {
    const x = JSON.parse(fs.readFileSync(path.join(dataDir, INDEX), 'utf8'));
    return { bases: Array.isArray(x.bases) ? x.bases : [], folders: Array.isArray(x.folders) ? x.folders : [], next: Number(x.next) || 1 };
  } catch { return { bases: [], folders: [], next: 1 }; }
}
function writeIndex(dataDir, x) {
  writeFileAtomic(path.join(dataDir, INDEX), JSON.stringify(x, null, 1), { mode: 0o600, fsync: false });
}

// The timelines of a project's newest library reads: { sequence (cut0's asset id), project (the
// library's project id), saved, duration (seconds), frame ("1001/24000") }.
function libraryTimelines(store, project) {
  const out = [];
  for (const r of Object.values(lastRuns(store, project))) {
    for (const o of store.listObservations({ project, name: 'fcp.sequence', run: r.id, latest: false, full: true })) {
      const v = o.value ?? {};
      if (v.is_reference) continue;
      out.push({ sequence: o.about?.asset ?? o.asset ?? null, project: v.project ?? null, store_uuid: v.store_uuid ?? null, sequence_uid: v.sequence_uid ?? null, saved: v.saved ?? null, duration: v.duration ?? null, frame: v.frame_duration ?? null });
    }
  }
  return out;
}

const sameLength = (a, b) => a !== null && b !== null && Math.abs(Number(a) - b) < 1e-6;
const seconds = (r) => (r ? readTv(r).toNumber() : null);

// The library timeline a file is, by id, else by its times; null when none, or when two are alike.
function matchOf(store, project, tl) {
  const lib = libraryTimelines(store, project);
  const byId = tl.uid ? (lib.find((x) => x.project === tl.uid) ?? lib.find((x) => x.store_uuid === tl.uid) ?? lib.find((x) => x.sequence_uid === tl.uid)) : null;
  if (byId) return { ...byId, by: 'id' };
  const saved = when(tl.saved);
  const byTimes = lib.filter((x) => saved !== null && when(x.saved) === saved && sameLength(x.duration, seconds(tl.duration)) && x.frame !== null && tl.frame !== null && `${x.frame}s` === tl.frame);
  if (byTimes.length > 1) return { sequence: null, by: null, alike: byTimes.length };
  return byTimes.length ? { ...byTimes[0], by: 'times' } : null;
}

// Whether the newest library read says the timeline changed after the file was saved.
function staleOf(store, b) {
  if (!b.sequence) return false;
  const now = libraryTimelines(store, b.project).find((x) => x.sequence === b.sequence);
  if (!now) return false;
  const a = when(now.saved);
  const s = when(b.timeline.saved);
  return (a !== null && s !== null && a > s) || (now.duration !== null && b.timeline.duration !== null && !sameLength(now.duration, seconds(b.timeline.duration)));
}

// thread: runs a job on a thread of its own (export-job.mjs's onThread; a test may give its own).
export function createBases({ store, dataDir, keyDir = null, log = () => {}, everyMs = BASES_EVERY_MS, now = () => Date.now(), thread = onThread }) {
  let timer = null;
  let ticking = null;
  const dir = path.join(dataDir, DIR);
  // Folders a watched folder may not be, be in or hold: ~/Movies, cut0's data and its keys. They
  // are compared by what they are (device and inode), not by how a path spells them, so neither a
  // change of letter case, a link nor another name the disk gives the same folder gets past it.
  const barred = () => [
    [moviesOf(), `that folder is ~/Movies, inside it or holds it, and cut0 stays out of ~/Movies: save the files somewhere else, e.g. "${SUGGESTED_FOLDER}".`],
    [dataDir, 'that folder is cut0\'s own data folder, inside it or holds it: name a folder of your own.'],
    [keyDir, 'that folder is cut0\'s key folder, inside it or holds it: name a folder of your own.'],
  ].filter(([p]) => p && idOf(p));
  function barredWhy(folder) {
    const mine = upward(folder);
    if (!mine.length) return null;
    for (const [root, why] of barred()) {
      const id = idOf(root);
      // the folder is the barred one or inside it
      if (mine.includes(id)) return why;
      // the folder holds it: it is above it, or a path down from the folder reaches it
      if (upward(root).includes(mine[0])) return why;
      const parts = (realOf(root) ?? root).split(path.sep).filter(Boolean);
      for (let k = 1; k <= parts.length; k++) if (idOf(path.join(folder, ...parts.slice(-k))) === id) return why;
    }
    return null;
  }

  const shown = (b) => {
    const stale = staleOf(store, b);
    return {
      id: b.id, project: b.project, version: b.timeline.version, duration: b.timeline.duration, sequence: b.sequence, matched_by: b.matched_by,
      source: b.source, received_at: b.received_at, sha256: b.sha256, base_version: b.sha256.slice(0, 16), stale,
      line: stale ? `Base ${b.id}: ${STALE_LINE}.` : b.sequence ? `Base ${b.id} is the timeline cut0 read from the library (matched by ${b.matched_by === 'id' ? 'its id' : 'its date, length and rate'}).`
        : b.alike ? `Base ${b.id} matches ${b.alike} timelines of the newest library read by date, length and rate; cut0 does not guess which, so it is kept as a base of its own.`
          : `Base ${b.id} matches no timeline of the newest library read; it is kept as a base of its own.`,
    };
  };
  // a timeline: the library's, else the project's own id, else its event's and project's names
  const timelineKey = (b) => b.sequence ?? (b.timeline.uid ? `uid:${b.timeline.uid}` : `named:${b.timeline.named ?? b.sha256}`);

  // A file the owner gave (its bytes): kept as a base, or refused with why. source: "drop" or "folder".
  async function take(project, bytes, { source = 'drop' } = {}) {
    store.needProject(project);
    const buf = Buffer.isBuffer(bytes) ? bytes : Buffer.from(String(bytes ?? ''), 'utf8');
    if (buf.length > BASE_LIMIT) throw new Refusal({ field: 'base', fix: `the file is ${buf.length} bytes; a base is at most ${BASE_LIMIT}.` }, 413);
    const got = await thread({ op: 'take', bytes: buf });
    const had = readIndex(dataDir).bases.find((b) => b.project === project && b.sha256 === got.sha256);
    if (had) return { ...shown(had), duplicate: true };
    const m = matchOf(store, project, got.timeline);
    // the id, taken now; the file, written; then the index, in one step
    const x0 = readIndex(dataDir);
    const id = `b${x0.next++}`;
    writeIndex(dataDir, x0);
    fs.mkdirSync(path.join(dir, project), { recursive: true, mode: 0o700 });
    const file = path.join(dir, project, `${id}.fcpxml`);
    await fsp.writeFile(file, buf, { mode: 0o600 });
    const x = readIndex(dataDir);
    const dup = x.bases.find((b) => b.project === project && b.sha256 === got.sha256);
    if (dup) { await fsp.rm(file, { force: true }); return { ...shown(dup), duplicate: true }; }
    const b = { id, project, file, sha256: got.sha256, bytes: buf.length, items: got.count, source, received_at: new Date(now()).toISOString(), timeline: got.timeline, sequence: m?.sequence ?? null, matched_by: m?.by ?? null, ...(m?.alike ? { alike: m.alike } : {}) };
    x.bases.push(b);
    // keep the newest files of each timeline, and of the project
    const mine = x.bases.filter((y) => y.project === project && timelineKey(y) === timelineKey(b));
    const go = new Set(mine.slice(0, Math.max(0, mine.length - KEEP)));
    const all = x.bases.filter((y) => y.project === project && !go.has(y));
    for (const old of all.slice(0, Math.max(0, all.length - MOST_BASES))) go.add(old);
    for (const old of go) { try { fs.unlinkSync(old.file); } catch { /* already gone */ } }
    x.bases = x.bases.filter((y) => !go.has(y));
    writeIndex(dataDir, x);
    log(`base ${id} for ${project} (${source})`);
    return { ...shown(b), duplicate: false };
  }

  // A project's bases, the newest of each timeline first.
  function list(project) {
    const x = readIndex(dataDir).bases.filter((b) => b.project === project);
    const seen = new Set();
    return x.reverse().filter((b) => (seen.has(timelineKey(b)) ? false : seen.add(timelineKey(b)))).map(shown);
  }

  // A base, with the file it is kept in (the export thread reads and checks it).
  function get(project, id) {
    const b = readIndex(dataDir).bases.find((y) => y.id === id && y.project === project);
    if (!b) throw new Refusal({ field: 'base', fix: `${JSON.stringify(id)} is not a base of project ${project}: give one from its bases (export_fcpxml with base alone lists the newest), or drop the timeline's FCPXML on the board.` }, 404);
    return { ...shown(b), file: b.file, newest: list(project).some((y) => y.id === b.id) };
  }

  // The folder the owner names once: cut0 looks in it and takes each new or changed FCPXML file.
  function setFolder(project, folder) {
    store.needProject(project);
    const x = readIndex(dataDir);
    x.folders = x.folders.filter((f) => f.project !== project);
    if (folder === null) { writeIndex(dataDir, x); return { project, folder: null, line: 'cut0 no longer looks in a folder for this project.' }; }
    if (typeof folder !== 'string' || !path.isAbsolute(folder)) throw new Refusal({ field: 'folder', fix: `folder is the full path of a folder, e.g. "${SUGGESTED_FOLDER}".` });
    const real = realOf(folder);
    if (!real) throw new Refusal({ field: 'folder', fix: `there is no folder at that path: make one, e.g. "${SUGGESTED_FOLDER}", and name it.` }, 404);
    if (!fs.statSync(real).isDirectory()) throw new Refusal({ field: 'folder', fix: 'that is a file: name the folder the FCPXML files are saved in.' });
    const why = barredWhy(real) ?? barredWhy(folder);
    if (why) throw new Refusal({ field: 'folder', fix: why });
    x.folders.push({ project, path: real, id: idOf(real), since: new Date(now()).toISOString(), seen: {} });
    writeIndex(dataDir, x);
    return { project, folder: real, line: 'cut0 looks in this folder and takes each FCPXML saved there as the timeline\'s base. It never writes there.' };
  }
  const folders = () => readIndex(dataDir).folders.map((f) => ({ project: f.project, folder: f.path, since: f.since, taken: f.taken ?? 0, refused: f.refused ?? 0, last_at: f.last_at ?? null }));

  // A file of the folder, read without following a link: its bytes, or null when it is a link, a
  // hard link (a file with another name too, which may be in a folder cut0 stays out of), not a plain
  // file, not the file the folder held when looked at, or when the folder is no longer the one named.
  async function readPlain(file, st, ok) {
    let fh;
    try { fh = await fsp.open(file, READ_NOFOLLOW_FLAGS); } catch { return null; }
    try {
      const s = await fh.stat();
      if (!s.isFile() || s.nlink > 1 || s.ino !== st.ino || s.dev !== st.dev || s.size > BASE_LIMIT || !ok()) return null;
      return await fh.readFile();
    } finally { await fh.close(); }
  }

  // One look in each folder: the files new or changed since the last look, quiet for a moment, taken
  // (at most FILES_PER_TICK of them; the rest on the next look). A folder that is no longer where it
  // was named, or now resolves into a folder cut0 stays out of, is not read; a link in it is never
  // followed, and each file is opened without following one.
  async function tickOnce() {
    const taken = [];
    const x = readIndex(dataDir);
    let budget = FILES_PER_TICK;
    for (const f of x.folders) {
      // the folder named, still: the same folder (a link, a swap or a volume mounted there is not),
      // and still not one cut0 stays out of
      const same = () => realOf(f.path) === f.path && (f.id ?? idOf(f.path)) === idOf(f.path) && !barredWhy(f.path);
      if (!same()) { f.last_refusal = 'the folder is not the one named, or it is now one cut0 stays out of: name it again.'; continue; }
      let entries;
      try { entries = await fsp.readdir(f.path, { withFileTypes: true }); } catch { continue; }
      for (const ent of entries) {
        if (budget <= 0) break;
        if (!/\.fcpxmld?$/i.test(ent.name) || ent.isSymbolicLink()) continue;
        // a bundle (.fcpxmld) keeps its FCPXML as Info.fcpxml
        const bundle = /\.fcpxmld$/i.test(ent.name);
        if (bundle ? !ent.isDirectory() : !ent.isFile()) continue;
        const file = bundle ? path.join(f.path, ent.name, 'Info.fcpxml') : path.join(f.path, ent.name);
        let st;
        try { st = await fsp.lstat(file); } catch { continue; }
        if (!st.isFile() || now() - st.mtimeMs < QUIET_MS) continue;
        if (st.nlink > 1) { if (f.seen[ent.name] !== 'linked') { f.seen[ent.name] = 'linked'; f.refused = (f.refused ?? 0) + 1; f.last_refusal = 'the file has another name too (a hard link), which may be in a folder cut0 stays out of: save a copy instead.'; } continue; }
        const key = `${st.size}:${st.mtimeMs}:${st.ino}`;
        if (f.seen[ent.name] === key) continue;
        f.seen[ent.name] = key;
        f.last_at = new Date(now()).toISOString();
        budget--;
        try {
          if (st.size > BASE_LIMIT) throw new Refusal({ field: 'base', fix: `the file is ${st.size} bytes; a base is at most ${BASE_LIMIT}.` }, 413);
          const bytes = await readPlain(file, st, same);
          // read only while the folder is still the one named
          if (!bytes || !same()) throw new Refusal({ field: 'base', fix: 'the file is a link, or changed while it was read: save it again.' });
          const b = await take(f.project, bytes, { source: 'folder' });
          if (!b.duplicate) { taken.push(b); f.taken = (f.taken ?? 0) + 1; }
        } catch (e) {
          // cut0 busy: the file is taken on a later look
          if (e instanceof Refusal && e.status === 503) { delete f.seen[ent.name]; f.last_refusal = e.problems[0]?.fix ?? null; continue; }
          // one file that cannot be taken stops no other
          f.refused = (f.refused ?? 0) + 1;
          f.last_refusal = e instanceof Refusal ? e.problems[0]?.fix ?? null : 'the file could not be read.';
          if (!(e instanceof Refusal)) log(`fcp bases: a file of a watched folder could not be read (${e.code ?? e.name})`);
        }
      }
    }
    // the bases just taken were written by take(); keep them, and the folders' new state
    const y = readIndex(dataDir);
    const look = new Map(x.folders.map((f) => [f.project, f]));
    y.folders = y.folders.map((f) => (look.get(f.project)?.path === f.path ? look.get(f.project) : f));
    writeIndex(dataDir, y);
    return taken;
  }
  // Looks never overlap: a look asked for while one runs waits for it.
  async function tick() {
    while (ticking) await ticking.catch(() => {});
    ticking = tickOnce();
    try { return await ticking; } finally { ticking = null; }
  }

  return {
    take, list, get, setFolder, folders, tick,
    // The base an export names: an id, or true for the project's one timeline's newest.
    pick(project, base) {
      if (typeof base === 'string') return get(project, base);
      if (base !== true) throw new Refusal({ field: 'base', fix: 'base is a base id ("b3"), or true for the project\'s newest base when it has one timeline.' });
      const all = list(project);
      if (!all.length) throw new Refusal({ field: 'base', fix: `project ${project} has no base. ${NO_BASE_LINE}` }, 404);
      if (all.length > 1) throw new Refusal({ field: 'base', fix: `project ${project} has bases of ${all.length} timelines: name one, ${all.map((b) => b.id).join(', ')}.` });
      return get(project, all[0].id);
    },
    start() {
      if (timer) return;
      timer = setInterval(() => { if (!ticking) tick().catch((e) => log(`fcp bases: ${e.message}`)); }, everyMs);
      timer.unref?.();
    },
    async stop() { clearInterval(timer); timer = null; if (ticking) await ticking.catch(() => {}); },
  };
}
