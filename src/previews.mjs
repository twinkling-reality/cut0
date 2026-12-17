// Previews: short MP4 clips the owner watches on the board, made with ffmpeg on demand from the
// files cut0 serves (the proxies, or a source a browser plays as it is), cached by what they show.
//
// Three recipes, each one or two windows of a version (see preview-plan.mjs):
//   range    a range of an asset, of a Final Cut sequence as one read of the library places it,
//            or of an export
//   change   before, then a short black gap, then after: two windows of a sequence around one
//            change (an observed step between two reads, or two windows given)
//   pair     two windows side by side, the sound of one side (or none)
//   grid     2 to 4 windows played together on one clock (two side by side, three or four in a
//            2x2 grid) at one frame rate, the shorter ones held on their last frame, the sound of
//            one cell (or none)
// A window is of an asset, a sequence, an export, a branch (its ranges in order) or a decision's
// option (its branch, or its media in order).
//
// A request is checked and pinned (the newest read of a sequence is named by its run) into a spec;
// the preview's id is a hash of the spec. Each time the preview is asked for, the spec is planned
// again with the owner's holds as they are now, and the plan's hash names the file in the cache,
// so a hold added later is never served from an older file. Every preview says what it does not
// show, and each part the beats and marks of the songs heard in it. Agents get the id, the parts and
// those lines, never a URL, a frame or a sound: the clip is served only on the owner's origin, with
// the owner session or a URL signed with it that expires.
// Each file is kept under a size cap; the least recently watched files are evicted past the cache cap.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { Refusal, checkProjectId, isStr } from './refusal.mjs';
import { writeFileAtomic } from './io-safe.mjs';
import { ASSET_ID, round6, rangeUri } from './records.mjs';
import { seconds, onGrid, frameAtOrBefore, nearestFrame } from './time.mjs';
import { ffmpeg, run, withQos, inside, sendJson, serveFile, withReadCheck, inputOf, even, relocateDataPath } from './media.mjs';
import { underHold, mutedBy } from './holds.mjs';
import {
  PLAN_VERSION, CARD_KINDS, displaySizeOf, MAX_RANGE_S, MAX_SIDE_S, LOOP_MIN_S, LOOP_MAX_S, LOOP_PAD_S, rangeOf, assetVersion, exportVersion, sequenceVersion, rangesVersion, cutWindow, windowOf, changeWindows, secondsText,
} from './preview-plan.mjs';
import { RENDER_VERSION, frameBox, stillBox, stillAspect, stillArgs, stillCardArgs, previewRate, bitRate, quantize, gapPart, renderArgs, timingOf } from './preview-render.mjs';

export const RECIPES = ['range', 'change', 'pair', 'grid'];
// The cells of a grid, in order: left to right, then top to bottom.
export const CELLS = ['A', 'B', 'C', 'D'];
export const LABEL = /^[\p{L}\p{N} .,'&+/()-]{1,40}$/u;
const andList = (xs) => (xs.length > 1 ? `${xs.slice(0, -1).join(', ')} and ${xs.at(-1)}` : xs[0]);
const orList = (xs) => (xs.length > 1 ? `${xs.slice(0, -1).join(', ')} or ${xs.at(-1)}` : xs[0]);
const fpsText = (rate) => round6(rate.toNumber()).toFixed(3).replace(/\.?0+$/, '');
export const PREVIEW_ID = /^v[0-9a-f]{16}$/;
// Previews waiting to be made: at most LANE_RENDERS of one lane and RENDERS_ALL of the agents in
// all, and apart from those RENDERS_ALL of the owner's. One more is refused (429) until one is made.
export const LANE_RENDERS = 2;
export const RENDERS_ALL = 6;
// The owner's previews that wait past the cap for a read that waits, at most.
export const LATER_MAX = 100;
export const WAITING_LINE = 'Other previews are being made first: this one starts by itself once there is room.';
export const STILL_EDGE = 480;
const STILL_VERSION = 2;
export const STILLS_AT_ONCE = Math.max(2, Math.min(4, Math.floor(os.availableParallelism() / 2)));
export const STILLS_WAITING = 48;
export const STILLS_ASKED = 24;
const STILLS_KEPT = 4000;
export const STILL_WAITING_LINE = 'Other first frames are being made: ask again in a second.';
export const NONE_WHY = { nothing: 'no picture', 'no file': 'not in cut0', held: 'held', 'past the end': 'cannot be shown' };
const NOT_OPENED = new Set(['compound', 'reference']);
const whyOf = (p) => (p.black === 'not expanded' ? (NOT_OPENED.has(p.kind) ? 'not opened' : 'not drawn') : NONE_WHY[p.black] ?? 'cannot be shown');
// A call for stills answers within STILLS_ANSWER_MS: those not made by then are pending.
export const STILLS_ANSWER_MS = 300;
// The most ranges one side plays in order.
const MAX_RANGES = 200;
const MIB = 1024 * 1024;
// Every preview that shows the same is one file, so the file names none of them.
const COMMENT = 'cut0 preview: a small copy for the owner\'s board, which lists what it does not show';
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');
// What an agent sent, as a refusal says it back: quoted, and only its start.
const said = (v, n = 40) => JSON.stringify(String(v).slice(0, n));
const SIDE_HELP = 'a range: "cut0://range/<asset>/<in>-<out>" or {"asset", "in", "out"} (an asset or a sequence; add "run" for one read of a sequence), {"export", "in", "out"}, {"branch", "in", "out"} (a branch\'s ranges in order), {"decision", "option", "in", "out"} (the option\'s branch, or its media in order) or {"ranges": [...], "in", "out"} (ranges in order, as a scene plays them).';

// The tool as MCP lists it.
const sideSchema = {
  description: `What to show: ${SIDE_HELP} Times are seconds, as numbers or exactly ("1001/500").`,
  anyOf: [{ type: 'string' }, {
    type: 'object',
    properties: {
      asset: { type: 'string' }, export: { type: 'string' }, run: { type: 'string' }, branch: { type: 'string' }, decision: { type: 'string' }, option: { type: 'string' },
      in: { type: ['number', 'string'] }, out: { type: ['number', 'string'] },
    },
  }],
};
export const PREVIEW_TOOL = {
  name: 'preview', title: 'Make a short clip for the owner',
  description: 'Make a short MP4 the owner watches on the board, from the proxies on this Mac. recipe "range": one range (of an asset, of a Final Cut sequence as a read of the library places it, of an export, or of a version of a scene: a branch or a decision\'s option) in of. '
    + 'recipe "change": before, then after, of a timeline change: step (an observed step id from the Final Cut connector) or before and after. recipe "pair": two ranges side by side (left and right, or step), with the sound of one side. '
    + 'recipe "grid": 2 to 4 options of the same moment played together (cells, in order A to D; three or four in a 2x2 grid), at one frame rate, the shorter ones held on their last frame, with the sound of one cell. '
    + `A range is at most ${MAX_RANGE_S} s, each side of a change or pair and each cell of a grid at most ${MAX_SIDE_S} s. Returns the preview's id, its parts, and not_shown: what it does not show (effects, titles, transitions, speed changes, held media and the like). `
    + `For teaching, set loop: a short clip (${LOOP_MIN_S} to ${LOOP_MAX_S} s) that repeats cleanly; for a choice between two techniques, give labels. `
    + 'You never get the clip, a frame, the sound or a URL: show it to the owner in a board_post with media [{"preview": "<id>", "label": "A"}]. The same request gives the same id. With id alone, returns that preview\'s status.',
  inputSchema: {
    type: 'object',
    properties: {
      project: { type: 'string' }, recipe: { type: 'string', enum: RECIPES }, of: sideSchema, step: { type: 'string', description: 'an observed step id, e.g. "s12"' },
      before: sideSchema, after: sideSchema, left: sideSchema, right: sideSchema,
      cells: { type: 'array', items: sideSchema, minItems: 2, maxItems: CELLS.length, description: 'grid: the options to show at once, A to D in order' },
      sound: { type: 'string', enum: ['left', 'right', ...CELLS, 'none'], description: 'pair: whose sound plays, left (the default) or right; grid: the cell whose sound plays, A to D (by default the first with sound); or none' },
      loop: { type: 'boolean', description: `a teaching clip the board repeats: the whole clip plays in ${LOOP_MIN_S} to ${LOOP_MAX_S} s, and starts and ends on a cut (no fade) so it loops cleanly` },
      fade: { type: 'boolean', description: 'fade in from and out to black and silence at the two ends (off by default)' },
      labels: {
        type: 'array', items: { type: 'string' }, minItems: 2, maxItems: CELLS.length,
        description: 'change or pair: an A and B choice, the technique each side shows, e.g. ["J cut", "straight cut"]. With change, A plays and then B (both heard); with pair, side by side. grid: one short name per cell.',
      },
      id: { type: 'string', description: 'a preview id, to read its status' },
    },
    additionalProperties: false,
  },
  annotations: { readOnlyHint: true },
};

const numRun = (r) => Number(String(r).slice(1));
// Of sizes [w, h]: the shape most of them have (the widest on a tie), at the largest size of that
// shape; null for none.
function sharedSize(sizes) {
  const shapes = new Map();
  for (const s of sizes) {
    const k = Math.round((s[0] / s[1]) * 100) / 100;
    shapes.set(k, [...(shapes.get(k) ?? []), s]);
  }
  let best = null;
  for (const [k, list] of shapes) if (!best || list.length > best.list.length || (list.length === best.list.length && k > best.k)) best = { k, list };
  return best ? best.list.reduce((m, s) => (s[0] * s[1] > m[0] * m[1] ? s : m)) : null;
}

// pathOf: the kernel's path of an open file; with it, each file a render opens is read only inside
// roots(), as a job's is (withReadCheck in media.mjs).
export function createPreviews({
  store, dataDir, log = () => {}, secret, roots = () => [], capBytes = 32 * MIB, cacheBytes = 1024 * MIB, keepRecords = 2000,
  loadLimit = Math.min(20, os.availableParallelism()), ttlSeconds = 3600, retryMs = 5 * 60 * 1000, pollMs = 2000, pathOf = null,
} = {}) {
  const dir = path.join(dataDir, 'previews');
  const filesDir = path.join(dir, 'files');
  fs.mkdirSync(filesDir, { recursive: true, mode: 0o700 });
  for (const f of fs.readdirSync(filesDir)) if (f.includes('.part-')) fs.rmSync(path.join(filesDir, f), { force: true });
  const fileOf = (key) => path.join(filesDir, `${key}.mp4`);
  const stillsDir = path.join(dir, 'stills');
  fs.mkdirSync(stillsDir, { recursive: true, mode: 0o700 });
  for (const f of fs.readdirSync(stillsDir)) if (f.includes('.part-')) fs.rmSync(path.join(stillsDir, f), { force: true });
  const stillOf = (key) => path.join(stillsDir, `${key}.jpg`);
  const records = new Map();
  const plans = new Map();
  const failures = new Map();
  const touched = new Map();
  const queue = [];
  // The owner's previews past the owner's RENDERS_ALL, asked for by a read that waits (the story's
  // scene read): each joins the queue by itself once one of the owner's is made. At most LATER_MAX.
  const later = [];
  const waiters = [];
  // The preview being made in each turn: the owner's (what the owner looks at, made at once at
  // owner QoS and never held by the load limit) and the agents' (at utility QoS, waiting while the
  const runs = { owner: null, agents: null };
  const aborts = new Set();
  let stopping = false;
  const state = { renders: 0, waiting: null, encoder: null };

  // ---------- records: one small file per preview id ----------

  const recFile = (id) => path.join(dir, `${id}.json`);
  // The ids that have a record file, listed once: a lookup of a preview never made reads no disk.
  const known = new Set(fs.readdirSync(dir).filter((f) => PREVIEW_ID.test(f.slice(0, -5)) && f.endsWith('.json')).map((f) => f.slice(0, -5)));
  function load(id) {
    if (records.has(id)) return records.get(id);
    if (!known.has(id)) return null;
    try {
      const rec = JSON.parse(fs.readFileSync(recFile(id), 'utf8'));
      records.set(id, rec);
      return rec;
    } catch { return null; }
  }
  function save(rec) {
    writeFileAtomic(recFile(rec.id), JSON.stringify(rec), { mode: 0o600, fsync: false });
    known.add(rec.id);
    records.set(rec.id, rec);
  }

  // ---------- the files cut0 serves for a content id ----------

  const isFile = (p) => { try { return fs.statSync(p).isFile(); } catch { return false; } };
  const real = (p) => { try { return fs.realpathSync(p); } catch { return null; } };
  // The served folders, resolved at most once a second.
  let served = { at: 0, roots: [] };
  const servedRoots = () => {
    if (Date.now() - served.at > 1000) served = { at: Date.now(), roots: roots().map((r) => real(r) ?? r) };
    return served.roots;
  };
  // Versions laid out, files found, and asset metadata, kept for one state of the log (its head's
  // hash: a batch rolled back leaves its id to the next event).
  let laid = { head: null, versions: new Map(), files: new Map(), assets: new Map(), inProject: new Map(), runs: new Map() };
  const now = () => {
    const head = store.head().hash;
    if (laid.head !== head) laid = { head, versions: new Map(), files: new Map(), assets: new Map(), inProject: new Map(), runs: new Map() };
    return laid;
  };
  const assetOf = (id) => {
    const { assets } = now();
    if (!assets.has(id)) assets.set(id, store.getAsset(id));
    return assets.get(id);
  };
  const inProjectOf = (project, id) => {
    const { inProject } = now();
    const k = `${project}\u0000${id}`;
    if (!inProject.has(k)) inProject.set(k, store.inProject(project, id));
    return inProject.get(k);
  };
  const viewStore = Object.assign(Object.create(store), { getAsset: assetOf, inProject: inProjectOf });
  const realDataDir = real(dataDir) ?? dataDir;
  function fileFor(id) {
    const a = ASSET_ID.test(String(id)) ? assetOf(id) : null;
    if (!a || a.type === 'sequence') return null;
    const within = servedRoots();
    const ok = (p) => typeof p === 'string' && p.startsWith('/') && isFile(p) && inside(real(p) ?? '', within);
    const m = a.media ?? {};
    const sound = m.proxy || m.remux ? 0 : (a.sound?.stream ?? 0);
    // A proxy holds one sound stream; a source played as it is, the one probed at ingest.
    if (m.status === 'ready' && ok(m.serve)) return { path: m.serve, sound };
    // On a copied or moved data folder, asset_media events in the log keep absolute paths from the
    // original dataDir. Relocate managed proxies/store files into the current dataDir safely.
    if (m.status === 'ready' && typeof m.serve === 'string') {
      const relocated = (m.proxy || m.remux || m.serve.includes('/proxies/') ? relocateDataPath(m.serve, realDataDir, 'proxies') : null)
        ?? relocateDataPath(m.serve, realDataDir, 'store');
      if (relocated && ok(relocated)) return { path: relocated, sound };
    }
    const paths = store.assetPaths(id).map((p) => p.path);
    const src = paths.find(ok) ?? paths.map((p) => relocateDataPath(p, realDataDir, 'store')).find((p) => p && ok(p));
    if (src) return { path: src, sound: a.sound?.stream ?? 0 };
    // For an unheld still whose original folder is not mounted on a copy, the local poster is the
    // same still image. Never do this for video (which needs a specific frame timecode).
    if (a.type === 'image' && m.poster_status === 'ready' && typeof m.poster === 'string' && holdOf(id) !== true) {
      const poster = ok(m.poster) ? m.poster : relocateDataPath(m.poster, realDataDir, 'posters');
      if (poster && ok(poster)) return { path: poster, sound: 0 };
    }
    return null;
  }
  // Whether cut0 can play a file, asked once a file.
  const playable = (id) => {
    const { files } = now();
    if (!files.has(id)) files.set(id, fileFor(id) !== null);
    return files.get(id);
  };
  // The owner's hold on a file now: on its content id and on every path recorded with it.
  const holdOf = (id) => store.heldOf(id);
  const muted = mutedBy(store);

  // The beats, downbeats and marks (music.beats, music.mark) of the songs heard in a window, as this
  // project measured them, on the preview's clock from `from` seconds: where a cut can land (the
  // downbeats a guess at the bar). Nothing from a held range.
  function musicOf(project, win, from) {
    const out = { beats: [], downbeats: [], marks: [] };
    for (const s of win.sounds) {
      const src = s.src.toNumber();
      const end = src + s.to.sub(s.from).toNumber();
      const at = (t) => (t >= src && t < end ? round6(from + s.from.toNumber() + t - src) : null);
      const hold = holdOf(s.file);
      const latest = (name) => store.listObservations({ project, asset: s.file, name, full: true }).map((o) => underHold(o, hold, muted)).filter(Boolean);
      const beats = latest('music.beats')[0]?.value;
      for (const k of ['beats', 'downbeats']) out[k].push(...(beats?.[k] ?? []).map(at).filter((t) => t !== null));
      for (const o of latest('music.mark')) if (at(o.about.in_s) !== null) out.marks.push({ kind: o.value.kind, t: at(o.about.in_s) });
    }
    for (const k of ['beats', 'downbeats']) out[k].sort((a, b) => a - b);
    out.marks.sort((a, b) => a.t - b.t);
    return out.beats.length || out.marks.length ? { music: out } : {};
  }

  // ---------- versions and their windows ----------

  const runsQ = store.db.prepare("SELECT DISTINCT run FROM observations WHERE project = ? AND asset = ? AND name = 'fcp.sequence'");
  const runsOf = (project, sequence) => {
    const { runs } = now();
    const k = `${project}\u0000${sequence}`;
    if (!runs.has(k)) runs.set(k, runsQ.all(project, sequence).map((r) => r.run).sort((a, b) => numRun(a) - numRun(b)));
    return runs.get(k);
  };
  // A version is laid out once, however many sides and previews show it.
  function versionOf(project, side) {
    const { versions } = now();
    const key = JSON.stringify([project, side.kind, side.asset ?? side.export ?? side.branch ?? side.decision ?? side.ranges, side.run ?? side.option ?? null, side.runs ?? null]);
    if (!versions.has(key)) versions.set(key, layOut(project, side));
    return versions.get(key);
  }
  function layOut(project, side) {
    if (side.kind === 'export') return exportVersion(viewStore, store.getExport(side.export), { playable });
    if (side.kind === 'sequence') return sequenceVersion(viewStore, project, side.asset, side.run, { playable });
    // A range of a sequence in a list plays as the read the side pinned lays it out.
    const sequence = (asset) => (side.runs?.[asset] ? versionOf(project, { kind: 'sequence', asset, run: side.runs[asset] }) : null);
    if (side.kind === 'branch') {
      const b = store.getBranch(side.branch);
      return rangesVersion(viewStore, b.ranges, { playable, song: b.song, sequence });
    }
    if (side.kind === 'option') {
      const o = store.getDecision(side.decision).options.find((x) => x.id === side.option);
      return rangesVersion(viewStore, o.media, { playable, song: o.song, sequence });
    }
    if (side.kind === 'ranges') return rangesVersion(viewStore, side.ranges, { playable, sequence });
    return assetVersion(assetOf(side.asset), { playable });
  }

  // The newest read of each sequence in a list of ranges: { runs: { <sequence>: <run> } }, or {} for none.
  function readsOf(project, ranges) {
    const runs = {};
    for (const x of ranges ?? []) {
      const r = rangeOf(x);
      const all = r && ASSET_ID.test(String(r.asset)) && assetOf(r.asset)?.type === 'sequence' ? runsOf(project, r.asset) : [];
      if (all.length) runs[r.asset] = all.at(-1);
    }
    return Object.keys(runs).length ? { runs } : {};
  }
  // A branch, or a decision's option, pinned: { kind: 'branch', branch } or { kind: 'option', decision,
  // option }, with the newest read of each sequence it holds (runs).
  function recordSide(project, o, field) {
    if (o.branch !== undefined) {
      if (o.decision !== undefined || o.option !== undefined) throw new Refusal({ field, fix: `give ${field} a branch, or decision and option, not both.` });
      const b = typeof o.branch === 'string' && /^b\d+$/.test(o.branch) ? store.getBranch(o.branch) : null;
      if (!b || b.project !== project) throw new Refusal({ field: `${field}.branch`, fix: `${said(o.branch)} is not a branch of project ${project}: find them with find {"type": "branch"}.` }, 404);
      return { kind: 'branch', branch: b.id, ...readsOf(project, b.ranges) };
    }
    const dec = typeof o.decision === 'string' && /^d\d+$/.test(o.decision) ? store.getDecision(o.decision) : null;
    if (!dec || dec.project !== project) throw new Refusal({ field: `${field}.decision`, fix: `${said(o.decision)} is not a decision of project ${project}: find them with find {"type": "decision"}.` }, 404);
    const opt = dec.options.find((x) => x.id === o.option);
    if (!opt) throw new Refusal({ field: `${field}.option`, fix: `option is one of ${dec.options.map((x) => x.id).join(', ')}, the options of ${dec.id}.` });
    if (opt.branch) return { kind: 'branch', branch: opt.branch, ...readsOf(project, store.getBranch(opt.branch)?.ranges) };
    if (!opt.media?.length) throw new Refusal({ field: `${field}.option`, fix: `option ${opt.id} of ${dec.id} has no branch or media to show.` });
    return { kind: 'option', decision: dec.id, option: opt.id, ...readsOf(project, opt.media) };
  }

  // Ranges in order, each of an asset of the project with an in before its out, as addresses.
  function rangeList(project, list, field) {
    if (!Array.isArray(list) || !list.length || list.length > MAX_RANGES) throw new Refusal({ field, fix: `${field} is a list of 1 to ${MAX_RANGES} ranges, each "cut0://range/<asset>/<in>-<out>" or {"asset", "in", "out"}.` });
    return list.map((x, i) => {
      let r = null;
      try { r = rangeOf(x); } catch { /* not a time: refused below */ }
      if (!r || !ASSET_ID.test(String(r.asset)) || !inProjectOf(project, r.asset)) throw new Refusal({ field: `${field}[${i}]`, fix: `${field}[${i}] is a range of an asset of project ${project}.` }, 404);
      if (!r.in || !r.out || r.out.cmp(r.in) <= 0) throw new Refusal({ field: `${field}[${i}]`, fix: `${field}[${i}] needs an in before its out.` });
      return rangeUri(r.asset, r.in, r.out);
    });
  }
  // Where a side asked for whole ends: the version's end, or past max seconds the last frame at or
  // before max, so the window is never longer than max (the nearest frame may be past it).
  const upTo = (version, max) => {
    const limit = seconds(max);
    if (version.length.cmp(limit) <= 0) return version.length.toString();
    return (version.rate ? onGrid(frameAtOrBefore(limit, version.rate), version.rate) : limit).toString();
  };
  // One side of a request, checked and pinned: { kind, asset | export, run?, in, out }.
  function sideOf(project, input, field, max) {
    let o = input;
    if (typeof o === 'string') {
      const m = /^cut0:\/\/range\/([^/]+)\/(\d+(?:\/\d+)?s?)-(\d+(?:\/\d+)?s?)$/.exec(o);
      if (!m) throw new Refusal({ field, fix: `${field} is ${SIDE_HELP}` });
      o = { asset: m[1], in: m[2].replace(/s$/, ''), out: m[3].replace(/s$/, '') };
    }
    if (!o || typeof o !== 'object' || Array.isArray(o)) throw new Refusal({ field, fix: `${field} is ${SIDE_HELP}` });
    let side;
    let version;
    if (o.branch !== undefined || o.decision !== undefined) {
      side = recordSide(project, o, field);
      version = versionOf(project, side);
      if (o.in === undefined && o.out === undefined) o = { ...o, in: 0, out: upTo(version, max) };
    } else if (o.ranges !== undefined) {
      side = { kind: 'ranges', ranges: rangeList(project, o.ranges, `${field}.ranges`) };
      side = { ...side, ...readsOf(project, side.ranges) };
      version = versionOf(project, side);
      if (o.in === undefined && o.out === undefined) o = { ...o, in: 0, out: upTo(version, max) };
    } else if (o.export !== undefined) {
      const x = typeof o.export === 'string' && /^x\d+$/.test(o.export) ? store.getExport(o.export) : null;
      if (!x || x.project !== project) throw new Refusal({ field: `${field}.export`, fix: `${said(o.export)} is not an export of project ${project}.` }, 404);
      side = { kind: 'export', export: x.id };
      version = versionOf(project, side);
      if (o.in === undefined && o.out === undefined) o = { ...o, in: 0, out: upTo(version, max) };
    } else {
      const a = typeof o.asset === 'string' && ASSET_ID.test(o.asset) && inProjectOf(project, o.asset) ? assetOf(o.asset) : null;
      if (!a) throw new Refusal({ field: `${field}.asset`, fix: `asset ${said(o.asset)} is not in project ${project}: find asset ids with find or read("cut0://project/${project}").` }, 404);
      if (a.type === 'image') throw new Refusal({ field: `${field}.asset`, fix: `${a.id} is a still: it has no range. Show it as part of a sequence or an export.` });
      if (a.type === 'sequence') {
        const runs = runsOf(project, a.id);
        if (!runs.length) throw new Refusal({ field: `${field}.asset`, fix: `no read of a Final Cut library places sequence ${a.id} yet.` }, 404);
        if (o.run !== undefined && !runs.includes(o.run)) throw new Refusal({ field: `${field}.run`, fix: `run ${said(o.run)} is not a read of sequence ${a.id}; its reads are ${runs.join(', ')}.` });
        side = { kind: 'sequence', asset: a.id, run: o.run ?? runs[runs.length - 1] };
      } else {
        if (o.run !== undefined) throw new Refusal({ field: `${field}.run`, fix: 'run applies to a sequence only.' });
        side = { kind: 'asset', asset: a.id };
      }
      version = versionOf(project, side);
    }
    if (!version) throw new Refusal({ field, fix: 'that version of the sequence has no placements to show.' }, 404);
    const [t0, t1] = windowOf(version, o.in, o.out, { field, max });
    return { ...side, in: t0.toString(), out: t1.toString() };
  }

  // The two sides of a change from an observed step: the read before the step's run, and its run.
  function stepSides(project, stepId, around = {}) {
    const s = typeof stepId === 'string' && /^s\d+$/.test(stepId) ? store.getStep(stepId) : null;
    if (!s || s.project !== project) throw new Refusal({ field: 'step', fix: `${said(stepId)} is not a step of project ${project}.` }, 404);
    const sequence = s.about?.asset;
    const after = s.observed?.run;
    const item = s.detail?.id;
    if (!sequence || !after || typeof item !== 'string') throw new Refusal({ field: 'step', fix: `${s.id} is not a change to one item on a timeline seen between two reads of a library; give before and after ranges instead.` });
    const runs = runsOf(project, sequence);
    const before = runs.filter((r) => numRun(r) < numRun(after)).pop();
    if (!before || !runs.includes(after)) throw new Refusal({ field: 'step', fix: `there is no read of sequence ${sequence} before ${after} to compare with.` }, 404);
    const vb = sequenceVersion(store, project, sequence, before, { playable });
    const va = sequenceVersion(store, project, sequence, after, { playable });
    const w = changeWindows(vb, va, item, { at: s.about?.in ?? null, ...around });
    const pin = (run, [t0, t1]) => ({ kind: 'sequence', asset: sequence, run, in: t0.toString(), out: t1.toString() });
    return { sides: [pin(before, w.before), pin(after, w.after)], step: s.id, change: String(s.change ?? s.do ?? '').slice(0, 80) };
  }

  function specOf(a) {
    if (!a || typeof a !== 'object' || Array.isArray(a)) throw new Refusal({ field: 'request', fix: 'a preview request is an object: {"project", "recipe", ...}.' });
    checkProjectId(a.project, 'project');
    store.needProject(a.project);
    const project = a.project;
    if (!RECIPES.includes(a.recipe)) throw new Refusal({ field: 'recipe', fix: `recipe is one of ${RECIPES.join(', ')}.` });
    const extra = Object.keys(a).filter((k) => !['project', 'recipe', 'of', 'step', 'before', 'after', 'left', 'right', 'cells', 'sound', 'loop', 'fade', 'labels', 'id'].includes(k));
    if (extra.length) throw new Refusal({ field: extra[0].slice(0, 40), fix: `${extra[0].slice(0, 40)} is not an option of preview.` });
    for (const k of ['loop', 'fade']) if (a[k] !== undefined && typeof a[k] !== 'boolean') throw new Refusal({ field: k, fix: `${k} is true or false.` });
    const loop = a.loop === true;
    // Options only when set, so a request without them keeps its id.
    const opts = { ...(loop ? { loop: true } : {}), ...(a.fade === true ? { fade: true } : {}) };
    // A teaching clip plays in LOOP_MIN_S to LOOP_MAX_S; a change in it is two sides and the gap.
    const sideMax = loop ? (a.recipe === 'change' ? (LOOP_MAX_S - 0.5) / 2 : LOOP_MAX_S) : MAX_SIDE_S;
    if (a.recipe === 'grid') return gridSpec(project, a, { opts, sideMax });
    if (a.cells !== undefined) throw new Refusal({ field: 'cells', fix: 'cells are for recipe grid.' });
    if (a.recipe === 'range') {
      if (a.labels !== undefined) throw new Refusal({ field: 'labels', fix: 'labels name the two sides of a change or a pair.' });
      if (a.of === undefined) throw new Refusal({ field: 'of', fix: `of is ${SIDE_HELP}` });
      const spec = { v: PLAN_VERSION, project, recipe: 'range', sides: [sideOf(project, a.of, 'of', loop ? LOOP_MAX_S : MAX_RANGE_S)], ...opts };
      return loopChecked(spec);
    }
    let labels = null;
    if (a.labels !== undefined) {
      const ok = Array.isArray(a.labels) && a.labels.length === 2 && a.labels.every((l) => typeof l === 'string' && LABEL.test(l.trim()) && l.trim());
      if (!ok) throw new Refusal({ field: 'labels', fix: 'labels is two short technique names, 1 to 40 letters, digits, spaces or simple punctuation each, e.g. ["J cut", "straight cut"].' });
      labels = a.labels.map((l) => l.trim());
    }
    const names = a.recipe === 'change' ? ['before', 'after'] : a.left !== undefined || a.right !== undefined ? ['left', 'right'] : ['before', 'after'];
    let sides;
    let step = null;
    let change = null;
    if (a.step !== undefined) {
      if (names.some((n) => a[n] !== undefined)) throw new Refusal({ field: 'step', fix: `give step, or ${names.join(' and ')}, not both.` });
      ({ sides, step, change } = stepSides(project, a.step, loop ? { pad: LOOP_PAD_S, max: sideMax } : {}));
    } else {
      for (const n of names) if (a[n] === undefined) throw new Refusal({ field: n, fix: `add ${n}: ${SIDE_HELP} Or give step, an observed step id.` });
      sides = names.map((n) => sideOf(project, a[n], n, sideMax));
    }
    const more = { ...opts, ...(labels ? { labels } : {}) };
    if (a.recipe === 'change') return loopChecked({ v: PLAN_VERSION, project, recipe: 'change', sides, step, change, ...more });
    if (a.sound !== undefined && !['left', 'right', 'none'].includes(a.sound)) throw new Refusal({ field: 'sound', fix: 'sound is "left", "right" or "none".' });
    return loopChecked({ v: PLAN_VERSION, project, recipe: 'pair', sides, sound: a.sound ?? 'left', step, change, ...more });
  }
  // 2 to 4 cells played together, each a side; the sound of one, A by default.
  function gridSpec(project, a, { opts, sideMax }) {
    for (const k of ['of', 'step', 'before', 'after', 'left', 'right']) {
      if (a[k] !== undefined) throw new Refusal({ field: k, fix: 'a grid takes cells: a list of 2 to 4 options to show at once.' });
    }
    if (!Array.isArray(a.cells) || a.cells.length < 2 || a.cells.length > CELLS.length) {
      throw new Refusal({ field: 'cells', fix: `cells is 2 to ${CELLS.length} options to show at once, A to D in order, each ${SIDE_HELP}` });
    }
    const names = CELLS.slice(0, a.cells.length);
    let labels = null;
    if (a.labels !== undefined) {
      const ok = Array.isArray(a.labels) && a.labels.length === names.length && a.labels.every((l) => typeof l === 'string' && LABEL.test(l.trim()) && l.trim());
      if (!ok) throw new Refusal({ field: 'labels', fix: `labels is one short name per cell (${names.length} here), 1 to 40 letters, digits, spaces or simple punctuation each.` });
      labels = a.labels.map((l) => l.trim());
    }
    if (a.sound !== undefined && ![...names, 'none'].includes(a.sound)) throw new Refusal({ field: 'sound', fix: `sound is ${orList(names)}, or none.` });
    const sides = a.cells.map((c, i) => sideOf(project, c, `cells[${i}]`, sideMax));
    // Heard by default: the first cell with sound in its window, or none.
    const heard = a.sound ?? names[sides.findIndex((side) => cutWindow(versionOf(project, side), seconds(side.in), seconds(side.out), { holdOf }).sounds.length)] ?? 'none';
    return loopChecked({ v: PLAN_VERSION, project, recipe: 'grid', sides, sound: heard, ...opts, ...(labels ? { labels } : {}) });
  }
  // A teaching clip plays for at least LOOP_MIN_S before it repeats.
  function loopChecked(spec) {
    if (!spec.loop) return spec;
    const len = spec.sides.map((s) => seconds(s.out).sub(seconds(s.in)).toNumber());
    const total = spec.recipe === 'pair' || spec.recipe === 'grid' ? Math.max(...len) : len.reduce((x, y) => x + y, 0) + (spec.recipe === 'change' ? 0.5 : 0);
    if (total < LOOP_MIN_S - 1e-6) {
      throw new Refusal({ field: 'loop', fix: `a teaching clip plays for ${LOOP_MIN_S} to ${LOOP_MAX_S} s; this one is ${total.toFixed(3).replace(/\.?0+$/, '')} s. Pick a longer range.` });
    }
    return spec;
  }

  // ---------- plans ----------

  const sideLabels = (spec) => (spec.recipe === 'range' ? ['range'] : spec.labels ? spec.labels.map((l, i) => `${CELLS[i]}: ${l}`)
    : spec.recipe === 'grid' ? CELLS.slice(0, spec.sides.length) : spec.recipe === 'change' ? ['before', 'after'] : ['left', 'right']);
  function describe(side) {
    const span = { in_s: round6(seconds(side.in).toNumber()), out_s: round6(seconds(side.out).toNumber()) };
    if (side.kind === 'export') return { export: side.export, ...span };
    if (side.kind === 'sequence') return { sequence: side.asset, run: side.run, ...span };
    if (side.kind === 'branch') return { branch: side.branch, ...span };
    if (side.kind === 'option') return { decision: side.decision, option: side.option, ...span };
    if (side.kind === 'ranges') return { ranges: side.ranges.length, ...span };
    return { asset: side.asset, uri: `cut0://range/${side.asset}/${side.in}-${side.out}`, ...span };
  }

  function planOf(rec) {
    const head = store.head().hash;
    const memo = plans.get(rec.id);
    if (memo && memo.head === head) return memo.plan;
    const { spec } = rec;
    const versions = spec.sides.map((s) => versionOf(spec.project, s));
    if (versions.some((v) => !v)) throw new Refusal({ field: 'id', fix: 'what this preview showed is no longer there.' }, 410);
    const wins = spec.sides.map((s, i) => cutWindow(versions[i], seconds(s.in), seconds(s.out), { holdOf }));
    const lead = versions.find((v) => v.kind !== 'export' || v.size) ?? versions[0];
    const grid = spec.recipe === 'grid';
    const sizes = versions.map((v) => v.size).filter(Boolean);
    // A grid plays at the highest of its cells' rates, so no cell is shown slower than its own.
    const rates = versions.filter((v) => v.rate).map((v) => previewRate(v.rate));
    const rate = grid && rates.length ? rates.reduce((m, r) => (r.cmp(m) > 0 ? r : m)) : previewRate(versions.find((v) => v.rate)?.rate ?? null);
    // Sides played together share one box: the shape most of them have, the widest on a tie.
    const box = frameBox(spec.recipe === 'pair' || grid ? sharedSize(sizes) : lead.size ?? sizes[0]);
    const parts = wins.map((w) => quantize(w, rate));
    const ends = spec.fade ? { fade: true } : {};
    const job = spec.recipe === 'pair' ? { layout: 'pair', box, rate: rate.toString(), parts, sound: spec.sound, ...ends }
      : grid ? { layout: 'grid', box, rate: rate.toString(), parts, sound: CELLS.indexOf(spec.sound), ...ends }
        : { layout: 'line', box, rate: rate.toString(), parts: spec.recipe === 'change' ? [parts[0], gapPart(rate), parts[1]] : parts, ...ends };
    const fps = rate.toNumber();
    // The whole frame: one box, two side by side, or a 2x2 grid.
    const frame = { w: box.w * (spec.recipe === 'pair' || grid ? 2 : 1), h: box.h * (grid && parts.length > 2 ? 2 : 1) };
    const bps = bitRate(frame.w, frame.h, fps);
    const key = sha(JSON.stringify({ v: [PLAN_VERSION, RENDER_VERSION], job, bps })).slice(0, 32);
    const timing = timingOf(job);
    const labels = sideLabels(spec);
    let k = 0;
    const shown = timing.parts.map((p) => (p.gap ? { label: 'gap', from_s: p.from_s, to_s: p.to_s } : { label: labels[k], ...p, ...musicOf(spec.project, wins[k], p.from_s), of: describe(spec.sides[k++]) }));
    const notShown = [`full picture and sound: this is a small copy, ${box.w}x${box.h} at ${fpsText(rate)} frames a second, H.264 with stereo AAC`];
    if (spec.recipe === 'pair') {
      const other = spec.sound === 'left' ? 1 : 0;
      notShown.push(spec.sound === 'none' ? 'sound (none is played)' : spec.labels ? `the sound of ${labels[other]} (only ${labels[1 - other]} is heard)` : `the ${other ? 'right' : 'left'} side's sound`);
      if (parts[0].frames !== parts[1].frames) notShown.push('motion after the shorter side ends (it holds its last frame)');
    }
    if (grid) {
      const heard = CELLS.indexOf(spec.sound);
      const silent = heard >= 0 && !wins[heard].sounds.length ? ', and it is silent' : '';
      notShown.push(heard < 0 ? 'sound (none is played)' : `the sound of ${andList(labels.filter((_, i) => i !== heard))} (only ${labels[heard]} is heard${silent})`);
      versions.forEach((v, i) => {
        if (v.rate && !v.rate.eq(rate)) notShown.push(`${labels[i]}: made at ${fpsText(v.rate)} frames a second, shown at ${fpsText(rate)} (frames repeated or dropped to fit)`);
      });
      const most = Math.max(...parts.map((p) => p.frames));
      const ended = parts.map((p, i) => ({ p, i })).filter(({ p }) => p.frames < most);
      if (ended.length) notShown.push(`motion after a cell ends (it holds its last frame): ${ended.map(({ p, i }, k) => `${labels[i]}${k ? '' : ' ends'} at ${secondsText(seconds(p.frames).div(rate))} s`).join(', ')}`);
    }
    wins.forEach((w, i) => { for (const l of [...(versions[i].notes ?? []), ...w.lines]) notShown.push(wins.length > 1 ? `${labels[i]}: ${l}` : l); });
    const read = [];
    if (wins.some((w) => w.split)) read.push('a split edit inside a clip (a J or an L cut) plays its sound over the range of the clip\'s audio components, as the library stores it');
    if (wins.some((w) => w.detached)) read.push('sound detached from a clip plays from the detached part only (found as the same file at the same sync, connected below the clip)');
    if (wins.some((w) => w.connected)) read.push('the clip on the highest lane is seen; sound from every lane is summed');
    const plan = { key, job, bps, seconds: timing.seconds, parts: shown, not_shown: [...new Set(notShown)], read, box, frame, fps: round6(fps) };
    plans.set(rec.id, { head, plan });
    return plan;
  }

  // ---------- the render queue: owner-QoS always runs strictly ahead of agent/background renders, persisted in SQLite across restarts ----------

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms).unref?.());
  const persistEnqueue = (row) => { try { store?.enqueuePreviewQueue?.(row); } catch { /* store closed */ } };
  const persistRemove = (kind, id) => { try { if (id) store?.removePreviewQueue?.(kind, id); } catch { /* store closed */ } };
  const queued = (key) => runs.owner?.plan.key === key || (runs.agents?.plan.key === key && !runs.agents.promoted) || queue.some((q) => q.plan.key === key);
  const isLater = (key) => later.some((q) => q.plan.key === key);
  const hasOwnerWork = () => !!runs.owner || queue.some((q) => q.owner) || later.some((q) => q.owner);
  // wait: the owner's read that waits past the cap; true when the preview waits in later.
  // owner: the owner looking at it (the owner's board or a URL it signed), made in the owner's turn.
  // background: background-QoS pre-render (never takes the owner turn, never throws 429, excluded from agent/owner caps).
  function enqueue(plan, rec, lane, { wait = false, owner = false, qos = null, background = false, persist = true, start = true } = {}) {
    const isOwner = owner && !lane;
    if (queued(plan.key)) {
      if (isOwner) {
        const hit = queue.find((q) => q.plan.key === plan.key);
        if (hit && !hit.owner) {
          hit.owner = true;
          hit.lane = null;
          hit.qos = 'owner';
          hit.background = false;
          if (persist) persistEnqueue({ kind: 'preview', preview_id: rec.id, render_key: plan.key, qos: 'owner', lane: null, wait: false, spec: rec.spec });
          if (start) pump();
        } else if (runs.agents?.plan.key === plan.key && runs.agents.waiting) {
          runs.agents.promoted = true;
          queue.push({ plan, rec, lane: null, owner: true, qos: 'owner', background: false });
          if (persist) persistEnqueue({ kind: 'preview', preview_id: rec.id, render_key: plan.key, qos: 'owner', lane: null, wait: false, spec: rec.spec });
          if (start) pump();
        } else if (runs.agents?.plan.key === plan.key && persist) {
          persistEnqueue({ kind: 'preview', preview_id: rec.id, render_key: plan.key, qos: 'owner', lane: null, wait: false, spec: rec.spec });
        }
      } else if (lane && !background) {
        const hit = queue.find((q) => q.plan.key === plan.key);
        if (hit && hit.background) {
          hit.lane = lane;
          hit.qos = 'utility';
          hit.background = false;
          if (persist) persistEnqueue({ kind: 'preview', preview_id: rec.id, render_key: plan.key, qos: 'agent', lane, wait: false, spec: rec.spec });
          if (start) pump();
        }
      }
      return false;
    }
    if (background) {
      const bg = queue.filter((q) => q.background).length;
      if (bg >= RENDERS_ALL * 2) return true;
      queue.push({ plan, rec, lane: null, owner: false, qos: qos ?? 'background', background: true });
      if (start) pump();
      return false;
    }
    const again = 'ask again once one of them is ready (preview {"id": "<id>"} says).';
    const mine = queue.filter((q) => !q.background && q.lane === lane).length;
    // The owner's read never meets the cap: past LATER_MAX waiting, the oldest waiting gives way
    // (a read of its scene asks for it again), so the newest the owner opened wait.
    if (!lane && mine >= RENDERS_ALL && wait) {
      if (!isLater(plan.key)) {
        if (later.length >= LATER_MAX) {
          const dropped = later.shift();
          if (dropped) persistRemove('preview', dropped.rec.id);
        }
        later.push({ plan, rec, lane: null, owner: isOwner, background: false });
        if (persist) persistEnqueue({ kind: 'preview', preview_id: rec.id, render_key: plan.key, qos: isOwner ? 'owner' : 'agent', lane: null, wait: true, spec: rec.spec });
      }
      return true;
    }
    if (!lane && mine >= RENDERS_ALL) throw new Refusal({ field: 'preview', fix: `the owner has ${mine} previews waiting to be made, the most: ${again}` }, 429);
    if (lane && mine >= LANE_RENDERS) throw new Refusal({ field: 'preview', fix: `lane ${lane} has ${mine} previews waiting to be made, the most for one lane: ${again}` }, 429);
    const agents = queue.filter((q) => !q.background && q.lane).length;
    if (lane && agents >= RENDERS_ALL) throw new Refusal({ field: 'preview', fix: `agents have ${agents} previews waiting to be made, the most in all: ${again}` }, 429);
    queue.push({ plan, rec, lane, owner: isOwner, qos, background: false });
    if (persist) persistEnqueue({ kind: 'preview', preview_id: rec.id, render_key: plan.key, qos: isOwner ? 'owner' : 'agent', lane: isOwner ? null : lane, wait: false, spec: rec.spec });
    if (start) pump();
    return false;
  }
  // The owner's waiting previews join the queue while the owner has room in it.
  function fromLater() {
    while (later.length && queue.filter((q) => !q.background && !q.lane).length < RENDERS_ALL) {
      const next = later.shift();
      if (!queued(next.plan.key)) queue.push(next);
    }
  }
  const prerenderPending = new Set();
  function settle() { if (!runs.owner && !runs.agents && !queue.length && !later.length && stillsRunning === 0 && !stillTurns.length && !prerenderPending.size) for (const w of waiters.splice(0)) w(); }
  function pump() {
    fromLater();
    if (stopping) return settle();
    const take = (mine) => { const i = queue.findIndex(mine); return i < 0 ? null : queue.splice(i, 1)[0]; };
    if (!runs.owner) { const next = take((q) => q.owner); if (next) make('owner', next); }
    // Owner-QoS requests always run strictly ahead of agent/background requests; live agents precede background prerenders.
    if (!runs.agents && !hasOwnerWork()) {
      const next = take((q) => !q.owner && !q.background) ?? take((q) => q.background);
      if (next) make('agents', next);
    }
    return settle();
  }
  async function make(turn, next) {
    runs[turn] = next;
    try {
      // Agents wait while the Mac is busy or while any owner-QoS preview is active or queued.
      if (turn === 'agents') next.waiting = true;
      while (turn === 'agents' && !stopping && !next.promoted && (os.loadavg()[0] > loadLimit || hasOwnerWork())) {
        state.waiting = os.loadavg()[0] > loadLimit ? 'load' : 'owner';
        await sleep(pollMs);
      }
      if (turn === 'agents') {
        next.waiting = false;
        state.waiting = null;
        if (next.promoted) return;
      }
      if (!stopping) {
        await render(next.plan, next.rec, next.qos ?? (turn === 'owner' ? 'owner' : 'utility'));
        if (!stopping) persistRemove('preview', next.rec.id);
      }
    } catch (e) {
      if (!stopping) {
        const line = String(e.stderr || e.message).split('\n').filter(Boolean).slice(-2).join(' ').slice(0, 300);
        failures.set(next.plan.key, { line, at: Date.now() });
        persistRemove('preview', next.rec.id);
        log(`preview ${next.rec.id} failed: ${line}`);
      }
    } finally {
      runs[turn] = null;
      setImmediate(pump);
    }
  }

  async function render(plan, rec, qos) {
    const out = fileOf(plan.key);
    if (fs.existsSync(out)) return;
    const tmp = `${out}.part-${process.pid}.mp4`;
    const resolve = (id) => {
      const f = fileFor(id);
      if (!f) throw new Error(`no playable file for ${id}`);
      if (holdOf(id) === true) throw new Error(`${id} is held`);
      return f;
    };
    let bps = plan.bps;
    try {
      for (let attempt = 0; attempt < 2; attempt++) {
        const abort = new AbortController();
        const run = async (encoder) => {
          aborts.add(abort);
          const go = () => ffmpeg(renderArgs(plan.job, resolve, tmp, { bps, encoder, comment: COMMENT }), { signal: abort.signal });
          try {
            await withQos(qos, () => (pathOf ? withReadCheck({ pathOf, roots }, go) : go()));
          } finally { aborts.delete(abort); }
          state.encoder = encoder;
        };
        try { await run('videotoolbox'); } catch (e) {
          if (stopping) throw e;
          log(`preview ${rec.id}: the hardware encoder failed, using libx264: ${String(e.stderr || e.message).split('\n')[0]}`);
          await run('x264');
        }
        state.renders++;
        const size = fs.statSync(tmp).size;
        if (size <= capBytes) {
          fs.renameSync(tmp, out);
          // A hold that changed while this was made gave the preview a new plan: this file is not kept.
          if (load(rec.id)?.key !== plan.key) fs.rmSync(out, { force: true });
          evict();
          return;
        }
        // Over the cap: once more at the bit rate that fits, with room for the sound and the container.
        bps = Math.floor((capBytes * 8 * 0.85) / Math.max(0.1, plan.seconds)) - 128000;
        if (bps < 150000) break;
      }
      throw new Error(`the clip is over the size cap of ${capBytes} bytes even at a low bit rate; make it shorter`);
    } finally {
      fs.rmSync(tmp, { force: true });
    }
  }

  // ---------- the cache ----------

  // Past the cache cap, the least recently watched files go first (a watched file's time is touched).
  // Past keepRecords, the oldest records go too; a request for one makes it again.
  function evict() {
    const list = fs.readdirSync(filesDir).filter((f) => f.endsWith('.mp4') && !f.includes('.part-'))
      .map((f) => { const p = path.join(filesDir, f); const st = fs.statSync(p); return { p, size: st.size, t: st.mtimeMs }; })
      .sort((a, b) => a.t - b.t);
    let total = list.reduce((s, f) => s + f.size, 0);
    const gone = [];
    while (total > cacheBytes && list.length > 1) {
      const f = list.shift();
      fs.rmSync(f.p, { force: true });
      total -= f.size;
      gone.push(path.basename(f.p, '.mp4'));
    }
    const recs = fs.readdirSync(dir).filter((f) => /^v[0-9a-f]{16}\.json$/.test(f))
      .map((f) => ({ f, t: fs.statSync(path.join(dir, f)).mtimeMs })).sort((a, b) => a.t - b.t);
    for (const r of recs.slice(0, Math.max(0, recs.length - keepRecords))) {
      fs.rmSync(path.join(dir, r.f), { force: true });
      records.delete(r.f.slice(0, -5));
      known.delete(r.f.slice(0, -5));
      plans.delete(r.f.slice(0, -5));
    }
    return { evicted: gone, bytes: total };
  }
  function touch(file) {
    const now = Date.now();
    if (now - (touched.get(file) ?? 0) < 30000) return;
    touched.set(file, now);
    if (touched.size > 5000) touched.clear();
    try { fs.utimesSync(file, now / 1000, now / 1000); } catch { /* evicted meanwhile */ }
  }

  // Where a preview is now. queue: false only reads (a listing); otherwise a missing file is queued,
  // for the lane that asks (null: the owner).
  function statusOf(rec, { queue: q = true, lane = null, wait = false, owner = false } = {}) {
    const plan = planOf(rec);
    if (rec.key !== plan.key) {
      // A new plan (a hold changed, a file became playable): the file made for the old one goes.
      if (rec.key && ![...records.values()].some((r) => r !== rec && r.key === rec.key)) fs.rmSync(fileOf(rec.key), { force: true });
      save({ ...rec, key: plan.key });
      rec = records.get(rec.id);
    }
    const file = fileOf(plan.key);
    if (fs.existsSync(file)) return { rec, plan, status: 'ready', file, bytes: fs.statSync(file).size };
    const failed = failures.get(plan.key);
    if (failed && Date.now() - failed.at < retryMs) return { rec, plan, status: 'failed', error: failed.line };
    if (isLater(plan.key)) return { rec, plan, status: 'waiting', line: WAITING_LINE };
    if (!q) return queued(plan.key) ? { rec, plan, status: 'pending', ...(state.waiting ? { waiting: state.waiting } : {}) } : { rec, plan, status: 'not made', line: 'made when the owner opens it' };
    if (enqueue(plan, rec, lane, { wait, owner })) return { rec, plan, status: 'waiting', line: WAITING_LINE };
    return { rec, plan, status: 'pending', ...(state.waiting ? { waiting: state.waiting } : {}) };
  }

  // ---------- signed URLs on the owner's origin ----------

  const sigOf = (p, exp) => crypto.createHmac('sha256', secret()).update(`preview\n${p}\n${exp}`).digest('base64url');
  function signedUrl(id) {
    const p = `/media/preview/${id}`;
    const exp = Math.floor(Date.now() / 1000) + ttlSeconds;
    return `${p}?exp=${exp}&sig=${sigOf(p, exp)}`;
  }
  function validSig(url) {
    const exp = Number(url.searchParams.get('exp'));
    const sig = url.searchParams.get('sig');
    const now = Math.floor(Date.now() / 1000);
    if (!Number.isSafeInteger(exp) || exp < now || exp > now + 2 * ttlSeconds || typeof sig !== 'string') return false;
    const want = sigOf(url.pathname, exp);
    return sig.length === want.length && crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(want));
  }

  // ---------- stills: the first picture a preview shows ----------

  // Probe the displayed dimensions of a media file when asset metadata lacks rotated dimensions.
  const probedSizes = new Map();
  async function probeDisplaySize(filePath) {
    let st;
    try { st = fs.statSync(filePath); } catch { return null; }
    const cacheKey = `${filePath}\u0000${st.mtimeMs}\u0000${st.size}`;
    if (probedSizes.has(cacheKey)) return probedSizes.get(cacheKey);
    const go = () => run('ffprobe', [
      '-v', 'error', ...inputOf(filePath), '-select_streams', 'v:0',
      '-show_entries', 'stream=width,height,sample_aspect_ratio:stream_tags=rotate:stream_side_data=rotation',
      '-print_format', 'json',
    ], { timeoutMs: 15000 });
    let size = null;
    try {
      const { stdout } = await (pathOf ? withReadCheck({ pathOf, roots }, go) : go());
      const v = JSON.parse(stdout).streams?.[0];
      if (v && v.width > 0 && v.height > 0) {
        let rot = 0;
        for (const sd of v.side_data_list || []) if (typeof sd.rotation === 'number') { rot = sd.rotation; break; }
        if (!rot && v.tags?.rotate !== undefined) {
          const tag = Number(v.tags.rotate);
          if (Number.isFinite(tag)) rot = -tag;
        }
        let sar = 1;
        if (typeof v.sample_aspect_ratio === 'string') {
          const [a, b] = v.sample_aspect_ratio.split(/[/:]/).map(Number);
          if (a > 0 && b > 0) sar = a / b;
        }
        let w = v.width;
        let h = v.height;
        if (sar !== 1) w = even(w * sar);
        if ((((Math.round(rot) % 180) + 180) % 180) === 90) [w, h] = [h, w];
        size = [w, h];
      }
    } catch { /* fall back to asset or version size */ }
    if (probedSizes.size > 2000) probedSizes.clear();
    probedSizes.set(cacheKey, size);
    return size;
  }
  async function resolveSourceSize(assetId, versionSize) {
    const a = assetOf(assetId);
    if (a?.plan?.codedW > 0 && a?.plan?.codedH > 0) return displaySizeOf(a);
    if (a?.width > 0 && a?.height > 0 && a?.rotation !== undefined && a.rotation !== null) return displaySizeOf(a);
    const f = fileFor(assetId);
    if (f) {
      const probed = await probeDisplaySize(f.path);
      if (probed) return probed;
    }
    return displaySizeOf(a) ?? versionSize ?? null;
  }

  // The still of a preview request: its first picture, found by walking its first side from its
  // first frame a few seconds at a time, so nothing later in the range (media cut0 cannot plan,
  // serve or show) can take it away. Black, a gap, sound alone, a held moment or a picture whose
  // file cut0 cannot serve now is passed over. Rendered at the displayed source frame's native
  // aspect ratio bounded by STILL_EDGE with no black pillarbox/letterbox bars. When no playable
  // media clip exists in the range and a generator or title is present, renders a neutral lavfi
  // card without any Class P/N text. { sp } or { why } when there is none.
  const STILL_STEP_S = 2;
  async function stillPlanOf(rec) {
    const side = rec.spec.sides[0];
    let version = null;
    try { version = versionOf(rec.spec.project, side); } catch { /* none: cut0 cannot lay it out */ }
    if (!version) return { why: 'cannot be shown' };
    const rate = previewRate(version.rate ?? null);
    const end = seconds(side.out);
    let why = null;
    let card = null;
    for (let a = seconds(side.in); a.cmp(end) < 0;) {
      const b = a.add(seconds(STILL_STEP_S)).cmp(end) < 0 ? a.add(seconds(STILL_STEP_S)) : end;
      let pics = [];
      try { pics = cutWindow(version, a, b, { holdOf }).pictures; } catch { why ??= 'cannot be shown'; }
      for (const p of pics) {
        // As the preview plays it: a piece that rounds to no frame is not shown.
        if (Number(nearestFrame(p.to, rate)) - Number(nearestFrame(p.from, rate)) <= 0) continue;
        if (p.black) {
          if (p.black === 'not expanded' && CARD_KINDS.has(p.kind)) { card ??= p.kind; continue; }
          if (p.black !== 'nothing') why ??= whyOf(p);
          continue;
        }
        if (holdOf(p.file) === true) { why ??= 'held'; continue; }
        if (!playable(p.file)) { why ??= 'not in cut0'; continue; }
        const sourceSize = await resolveSourceSize(p.file, version.size);
        const box = stillBox(sourceSize, STILL_EDGE);
        const src = p.src.toString();
        const still = !!p.still;
        return { sp: { key: sha(JSON.stringify({ v: [STILL_VERSION, PLAN_VERSION], file: p.file, src, still, box })).slice(0, 32), file: p.file, src, still, box } };
      }
      a = b;
    }
    if (card) {
      const box = stillBox(version.size, STILL_EDGE);
      return { sp: { key: sha(JSON.stringify({ v: [STILL_VERSION, PLAN_VERSION], card, box })).slice(0, 32), card, box } };
    }
    return { why: why ?? 'no picture' };
  }
  const stillJobs = new Map();
  const stillIds = new Map();
  const stillFailures = new Map();
  const stillTurns = [];
  let stillsRunning = 0;
  let stillsMade = 0;
  const stillState = { made: 0 };
  function stillTurn(key, first) {
    if (stillsRunning < STILLS_AT_ONCE) { stillsRunning++; return Promise.resolve(true); }
    if (!first && stillTurns.length >= STILLS_WAITING) return null;
    return new Promise((go) => (first ? stillTurns.unshift({ key, go }) : stillTurns.push({ key, go })));
  }
  function stillFirst(key) {
    const i = stillTurns.findIndex((t) => t.key === key);
    if (i > 0) stillTurns.unshift(...stillTurns.splice(i, 1));
  }
  function stillDone() {
    const next = stillTurns.shift();
    if (next) next.go(true);
    else {
      stillsRunning--;
      settle();
    }
  }
  function stillHeld(sp) {
    if (sp.card) return false;
    const h = holdOf(sp.file);
    if (h === true) return true;
    if (!Array.isArray(h)) return false;
    if (sp.still) return h.length > 0;
    const t = seconds(sp.src).toNumber();
    return h.some(([a, b]) => t >= a && t < b);
  }
  async function makeStill(sp, { qos = 'owner' } = {}) {
    const out = stillOf(sp.key);
    const tmp = `${out}.part-${process.pid}-${++stillsMade}.jpg`;
    let args;
    let checkReads = false;
    if (sp.card) {
      args = stillCardArgs(sp, tmp);
    } else {
      const f = fileFor(sp.file);
      if (!f) throw new Error(`no playable file for ${sp.file}`);
      if (stillHeld(sp)) throw Object.assign(new Error(`${sp.file} is held`), { held: true });
      args = stillArgs(sp, f.path, tmp);
      checkReads = true;
    }
    const abort = new AbortController();
    aborts.add(abort);
    try {
      const go = () => ffmpeg(args, { signal: abort.signal });
      await withQos(qos, () => (checkReads && pathOf ? withReadCheck({ pathOf, roots }, go) : go()));
      if (stillHeld(sp)) throw Object.assign(new Error(`${sp.file} is held`), { held: true });
      if (!stopping) {
        fs.renameSync(tmp, out);
        stillState.made++;
        if (stillState.made % 50 === 0) evictStills();
      }
    } finally {
      aborts.delete(abort);
      fs.rmSync(tmp, { force: true });
    }
  }
  async function ensureStill(sp, { first = false, qos = 'owner', previewId = null, spec = null, persist = true } = {}) {
    if (stopping) return 'waiting';
    if (fs.existsSync(stillOf(sp.key))) {
      if (previewId) persistRemove('still', previewId);
      return 'ready';
    }
    const failed = stillFailures.get(sp.key);
    if (failed && Date.now() - failed < retryMs) {
      if (previewId) persistRemove('still', previewId);
      return 'failed';
    }
    if (first) stillFirst(sp.key);
    if (!stillJobs.has(sp.key)) {
      const turn = stillTurn(sp.key, first);
      if (!turn) return 'waiting';
      let gotSlot = false;
      stillJobs.set(sp.key, turn.then((ok) => {
        gotSlot = ok;
        if (!ok || stopping) return 'stopped';
        return makeStill(sp, { qos }).then(() => {
          if (!stopping) {
            for (const pid of stillIds.get(sp.key) ?? []) persistRemove('still', pid);
            stillIds.delete(sp.key);
          }
          return 'ready';
        }, (e) => {
          if (!stopping) {
            if (!e?.held) stillFailures.set(sp.key, Date.now());
            for (const pid of stillIds.get(sp.key) ?? []) persistRemove('still', pid);
            stillIds.delete(sp.key);
            log(`still ${sp.key} failed: ${String(e.stderr || e.message).split('\n').filter(Boolean).slice(-1)[0]?.slice(0, 200)}`);
          }
          return 'failed';
        });
      }).finally(() => {
        stillJobs.delete(sp.key);
        if (gotSlot) stillDone();
        else settle();
      }));
    }
    if (persist && previewId) {
      if (!stillIds.has(sp.key)) stillIds.set(sp.key, new Set());
      stillIds.get(sp.key).add(previewId);
      persistEnqueue({ kind: 'still', preview_id: previewId, render_key: sp.key, qos: 'owner', first, spec });
    }
    return stillJobs.get(sp.key);
  }
  function evictStills() {
    const list = fs.readdirSync(stillsDir).filter((f) => f.endsWith('.jpg') && !f.includes('.part-'))
      .map((f) => { const p = path.join(stillsDir, f); return { p, t: fs.statSync(p).mtimeMs }; }).sort((a, b) => a.t - b.t);
    for (const f of list.slice(0, Math.max(0, list.length - STILLS_KEPT))) fs.rmSync(f.p, { force: true });
  }
  const stillUrl = (id) => {
    const p = `/media/still/${id}`;
    const exp = Math.floor(Date.now() / 1000) + ttlSeconds;
    return `${p}?exp=${exp}&sig=${sigOf(p, exp)}`;
  };
  async function stillFor(a, { by = Infinity, first = false, spec: given = null } = {}) {
    let id = null;
    try {
      const spec = given ?? specOf(a);
      id = idOf(spec);
      let rec = load(id);
      if (!rec) {
        rec = { id, spec, made: new Date().toISOString(), key: null };
        save(rec);
      }
      const { sp, why } = await stillPlanOf(rec);
      if (!sp) return { id, status: 'none', why };
      const made = ensureStill(sp, { first, previewId: id, spec });
      const left = by - Date.now();
      const status = await (Number.isFinite(left) ? Promise.race([made, sleep(Math.max(0, left)).then(() => 'pending')]) : made);
      const dims = status !== 'failed' ? { width: sp.box.w, height: sp.box.h, aspect: stillAspect(sp.box) } : {};
      return { id, status, ...dims, ...(status === 'ready' ? { url: stillUrl(id) } : {}), ...(status === 'waiting' ? { line: STILL_WAITING_LINE } : {}) };
    } catch (e) {
      if (e instanceof Refusal) return { id, status: 'none', why: e.status === 404 || e.status === 410 ? 'not in cut0' : 'cannot be shown' };
      log(`still: ${String(e.message).slice(0, 200)}`);
      return { id, status: 'failed' };
    }
  }
  async function serveStill(req, res, url, { session = false, pathOf: of } = {}) {
    const m = /^\/media\/still\/(v[0-9a-f]{16})$/.exec(url.pathname);
    if (!m) return sendJson(res, 404, { error: 'not found' });
    if (!session && !validSig(url)) {
      return sendJson(res, 401, { error: 'no owner session', line: 'This needs the owner\'s board session, or a still URL from the board that has not expired.' });
    }
    const rec = load(m[1]);
    if (!rec) return sendJson(res, 404, { error: 'no such still' });
    let sp;
    try { ({ sp } = await stillPlanOf(rec)); } catch (e) {
      if (e instanceof Refusal) return sendJson(res, 410, { error: 'gone' });
      throw e;
    }
    if (!sp) return sendJson(res, 404, { error: 'no picture to show' });
    const status = await ensureStill(sp, { previewId: rec.id, spec: rec.spec });
    if (status === 'waiting') return sendJson(res, 503, { status, line: STILL_WAITING_LINE }, { 'retry-after': '1' });
    if (status !== 'ready') return sendJson(res, 500, { status });
    const file = stillOf(sp.key);
    touch(file);
    return serveFile(req, res, file, 'image/jpeg', { roots: [stillsDir], pathOf: of });
  }

  // Reload unfinished persisted preview and still render requests from SQLite after a restart,
  // validating every row and spec before writing to disk, re-planning every item against current
  // holds, skipping items already ready on disk, enforcing per-lane/global agent queue caps, and
  // starting owner-QoS items strictly ahead of agent/background items.
  async function recover() {
    if (stopping || !store?.listPreviewQueue) return { previews: 0, stills: 0, skipped: 0, dropped: 0 };
    let rows;
    try { rows = store.listPreviewQueue(); } catch (e) {
      log(`preview queue read failed: ${String(e?.message || e).slice(0, 200)}`);
      return { previews: 0, stills: 0, skipped: 0, dropped: 0 };
    }
    let previewsRecovered = 0;
    let stillsRecovered = 0;
    let skipped = 0;
    let dropped = 0;
    const validSide = (project, x) => {
      if (!x || typeof x !== 'object' || Array.isArray(x)) return false;
      if (typeof x.kind !== 'string' || typeof x.in !== 'string' || typeof x.out !== 'string') return false;
      try {
        const len = seconds(x.out).sub(seconds(x.in));
        if (len.cmp(seconds(0)) <= 0 || len.toNumber() > MAX_RANGE_S) return false;
      } catch { return false; }
      if (x.kind === 'asset' || x.kind === 'sequence') return ASSET_ID.test(String(x.asset)) && !!inProjectOf(project, x.asset);
      if (x.kind === 'export') return typeof x.export === 'string' && store.getExport(x.export)?.project === project;
      if (x.kind === 'branch') return typeof x.branch === 'string' && store.getBranch(x.branch)?.project === project;
      if (x.kind === 'option') return typeof x.decision === 'string' && store.getDecision(x.decision)?.project === project;
      if (x.kind === 'ranges') return Array.isArray(x.ranges) && x.ranges.length > 0 && x.ranges.length <= MAX_RANGES;
      return false;
    };
    const validSpec = (s) => !!(
      s && typeof s === 'object' && !Array.isArray(s)
      && typeof s.project === 'string' && store.getProject(s.project)
      && RECIPES.includes(s.recipe)
      && Array.isArray(s.sides) && s.sides.length > 0 && s.sides.length <= CELLS.length
      && s.sides.every((x) => validSide(s.project, x))
    );
    const candidateRec = (row) => {
      if (row.invalid || !PREVIEW_ID.test(String(row.preview_id))) return null;
      const existing = load(row.preview_id);
      if (existing) return validSpec(existing.spec) ? { rec: existing, persisted: true } : null;
      if (!validSpec(row.spec) || idOf(row.spec) !== row.preview_id) return null;
      return { rec: { id: row.preview_id, spec: row.spec, made: row.created ?? new Date().toISOString(), key: null }, persisted: false };
    };
    // Phase 1: previews (validated before any disk write, capped, strict owner-first order).
    for (const row of rows) {
      if (row.kind !== 'preview') continue;
      const cand = candidateRec(row);
      if (!cand) { persistRemove('preview', row.preview_id); dropped++; continue; }
      let plan;
      try { plan = planOf(cand.rec); } catch {
        persistRemove('preview', row.preview_id);
        dropped++;
        continue;
      }
      if (fs.existsSync(fileOf(plan.key))) {
        if (cand.persisted && cand.rec.key !== plan.key) save({ ...cand.rec, key: plan.key });
        persistRemove('preview', cand.rec.id);
        skipped++;
        continue;
      }
      if (queued(plan.key) || isLater(plan.key)) continue;
      const isOwner = row.qos === 'owner';
      const lane = isOwner ? null : (typeof row.lane === 'string' && row.lane ? row.lane : 'agent');
      if (isOwner) {
        if (queue.filter((q) => q.owner).length >= RENDERS_ALL && later.length >= LATER_MAX) {
          if (!cand.persisted) plans.delete(cand.rec.id);
          persistRemove('preview', cand.rec.id);
          dropped++;
          continue;
        }
      } else {
        const agents = queue.filter((q) => !q.owner && !q.background).length;
        const mine = queue.filter((q) => !q.owner && !q.background && q.lane === lane).length;
        if (agents >= RENDERS_ALL || mine >= LANE_RENDERS) {
          if (!cand.persisted) plans.delete(cand.rec.id);
          persistRemove('preview', cand.rec.id);
          dropped++;
          continue;
        }
      }
      let rec = cand.rec;
      if (!cand.persisted || rec.key !== plan.key) {
        if (cand.persisted && rec.key && ![...records.values()].some((r) => r !== rec && r.key === rec.key)) fs.rmSync(fileOf(rec.key), { force: true });
        save({ ...rec, key: plan.key });
        rec = records.get(rec.id);
      }
      if (plan.key !== row.render_key) {
        persistEnqueue({ kind: 'preview', preview_id: rec.id, render_key: plan.key, qos: row.qos, lane, wait: row.wait, spec: rec.spec });
      }
      if (isOwner && queue.filter((q) => q.owner).length >= RENDERS_ALL) {
        later.push({ plan, rec, lane: null, owner: true, background: false });
      } else {
        queue.push({ plan, rec, lane, owner: isOwner, background: false });
      }
      previewsRecovered++;
    }
    pump();
    // Phase 2: stills (validated and re-planned under current holds before any disk write).
    for (const row of rows) {
      if (row.kind !== 'still') continue;
      if (stopping) break;
      if (stillsRecovered >= STILLS_AT_ONCE + STILLS_WAITING) {
        persistRemove('still', row.preview_id);
        dropped++;
        continue;
      }
      const cand = candidateRec(row);
      if (!cand) { persistRemove('still', row.preview_id); dropped++; continue; }
      let res;
      try { res = await stillPlanOf(cand.rec); } catch { res = { sp: null }; }
      if (!res?.sp) {
        persistRemove('still', row.preview_id);
        dropped++;
        continue;
      }
      if (fs.existsSync(stillOf(res.sp.key))) {
        persistRemove('still', row.preview_id);
        skipped++;
        continue;
      }
      if (!cand.persisted) save(cand.rec);
      ensureStill(res.sp, { first: row.first, previewId: cand.rec.id, spec: cand.rec.spec });
      stillsRecovered++;
    }
    return { previews: previewsRecovered, stills: stillsRecovered, skipped, dropped };
  }

  // ---------- what callers see ----------

  function view(st, { owner = false } = {}) {
    const { rec, plan } = st;
    const parts = plan.parts.map((p) => `${p.label} ${p.from_s}-${p.to_s} s`).join(', ');
    const more = plan.not_shown.length > 3 ? `; and ${plan.not_shown.length - 3} more` : '';
    const { spec } = rec;
    const how = spec.recipe === 'grid' ? `a grid of ${spec.sides.length} played together`
      : spec.labels ? `an A and B choice${spec.recipe === 'pair' ? ' side by side' : ', A then B'}`
        : spec.recipe === 'change' ? 'before and after' : 'side by side';
    const what = `${spec.loop ? 'a teaching clip, ' : ''}${spec.recipe === 'range' ? 'a range' : `${how}${spec.step ? ` of step ${spec.step}` : ''}`}`;
    return {
      id: rec.id, uri: `cut0://preview/${rec.id}`, project: spec.project, recipe: spec.recipe, ...(spec.step ? { step: spec.step, change: spec.change } : {}),
      ...(spec.recipe === 'pair' || spec.recipe === 'grid' ? { sound: spec.sound } : {}), ...(spec.labels ? { labels: spec.labels } : {}),
      loop: !!spec.loop, fade: !!spec.fade,
      status: st.status, ...(st.waiting ? { waiting: st.waiting } : {}), ...(st.error ? { error: st.error } : {}),
      duration_s: plan.seconds, size: `${plan.frame.w}x${plan.frame.h}`, fps: plan.fps, parts: plan.parts, not_shown: plan.not_shown, read: plan.read, made: rec.made,
      ...(owner ? { url: signedUrl(rec.id), ...(st.bytes ? { bytes: st.bytes } : {}) } : {}),
      line: `Preview ${rec.id}, ${what}: ${parts}; ${st.status}. It does not show: ${plan.not_shown.slice(0, 3).join('; ')}${more}.${owner ? '' : ` The owner watches it on the board: post it with board_post, media [{"preview": "${rec.id}"}]. You get no picture or sound.`}`,
    };
  }

  const idOf = (spec) => `v${sha(JSON.stringify(spec)).slice(0, 16)}`;
  // What a request would make, without making it: its id and status, and for the owner the URL of
  // one already made. It refuses what request refuses.
  function lookup(a, { owner = false } = {}) {
    const id = idOf(specOf(a));
    const rec = load(id);
    if (!rec) return { id, status: 'not made' };
    const st = statusOf(rec, { queue: false });
    return { id, status: st.status, ...(st.status === 'waiting' ? { line: WAITING_LINE } : {}), ...(owner && st.status === 'ready' ? { url: signedUrl(id) } : {}) };
  }

  // lane: the agent's lane that asks (its previews waiting are bounded); owner: the owner's board;
  // queue: false only looks (a preview not made stays so).
  // wait: the owner's read past the owner's cap waits its turn (status waiting) and is not refused.
  function request(a = {}, { owner = false, lane = null, queue: q = true, wait = false } = {}) {
    if (!a || typeof a !== 'object' || Array.isArray(a)) throw new Refusal({ field: 'arguments', fix: 'preview takes an object.' });
    if (a.id !== undefined) {
      const rec = PREVIEW_ID.test(String(a.id)) ? load(a.id) : null;
      if (!rec || (a.project !== undefined && rec.spec.project !== a.project)) throw new Refusal({ field: 'id', fix: `no preview ${said(a.id)}${a.project ? ` in project ${said(a.project, 64)}` : ''}.` }, 404);
      return view(statusOf(rec, { lane, queue: q, owner }), { owner });
    }
    const spec = specOf(a);
    const id = idOf(spec);
    let rec = load(id);
    if (!rec) {
      rec = { id, spec, made: new Date().toISOString(), key: null };
      save(rec);
    } else {
      try { const now = Date.now() / 1000; fs.utimesSync(recFile(id), now, now); } catch { /* evicted meanwhile */ }
    }
    return view(statusOf(rec, { lane, wait: wait && !lane, owner }), { owner });
  }

  // What a request names, for a caller's work (scene-work.mjs): { project, branches, decisions,
  // steps }. A request by id names what its record does. Refused as request would refuse it.
  function named(a = {}) {
    if (!a || typeof a !== 'object' || Array.isArray(a)) throw new Refusal({ field: 'arguments', fix: 'preview takes an object.' });
    let spec;
    if (a.id !== undefined) {
      const rec = PREVIEW_ID.test(String(a.id)) ? load(a.id) : null;
      if (!rec || (a.project !== undefined && rec.spec.project !== a.project)) throw new Refusal({ field: 'id', fix: `no preview ${said(a.id)}${a.project ? ` in project ${said(a.project, 64)}` : ''}.` }, 404);
      spec = rec.spec;
    } else spec = specOf(a);
    const sides = spec.sides ?? [];
    return {
      project: spec.project,
      branches: sides.filter((x) => x?.kind === 'branch').map((x) => x.branch),
      decisions: sides.filter((x) => x?.kind === 'option').map((x) => x.decision),
      steps: spec.step ? [spec.step] : [],
    };
  }

  // GET /media/preview/<id>: the owner session or a signed URL that has not expired.
  async function serve(req, res, url, { session = false, pathOf } = {}) {
    const m = /^\/media\/preview\/(v[0-9a-f]{16})$/.exec(url.pathname);
    if (!m) return sendJson(res, 404, { error: 'not found' });
    if (!session && !validSig(url)) {
      return sendJson(res, 401, { error: 'no owner session', line: 'This needs the owner\'s board session, or a preview URL from the board that has not expired.' });
    }
    return serveId(req, res, m[1], { pathOf });
  }
  // One preview, for a caller that has checked access (the route above, or a post that carries it).
  async function serveId(req, res, id, { pathOf } = {}) {
    const rec = PREVIEW_ID.test(String(id)) ? load(id) : null;
    if (!rec) return sendJson(res, 404, { error: 'no such preview' });
    let st;
    try { st = statusOf(rec, { owner: true }); } catch (e) {
      if (e instanceof Refusal && e.status === 429) return sendJson(res, 503, { status: 'waiting', line: 'Other previews are being made first; try again in a few seconds.' }, { 'retry-after': '5' });
      if (e instanceof Refusal) return sendJson(res, e.status === 410 ? 410 : 404, { error: 'gone', line: e.problems.map((p) => p.fix).join(' ') });
      throw e;
    }
    if (st.status === 'pending') return sendJson(res, 503, { status: 'pending', line: 'The preview is being made; try again in a few seconds.' }, { 'retry-after': '2' });
    if (st.status === 'failed') return sendJson(res, 500, { status: 'failed', error: st.error });
    touch(st.file);
    return serveFile(req, res, st.file, 'video/mp4', { roots: [filesDir], pathOf });
  }

  // The owner's board: POST /api/board/preview makes one; GET /api/board/preview/<id> reads one with
  // its signed URL; GET /api/board/previews?project= lists the newest, without making any.
  async function board(req, res, p, url, body) {
    if (p === '/api/board/preview' && req.method === 'POST') return sendJson(res, 201, request(body ?? {}, { owner: true }));
    if (p === '/api/board/stills') {
      if (req.method !== 'POST') return sendJson(res, 405, { error: 'method not allowed' });
      if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Refusal({ field: 'stills', fix: `stills is a list of 0 to ${STILLS_ASKED} preview requests, as the story read gives them.` });
      const list = body.stills;
      if (!Array.isArray(list) || list.length > STILLS_ASKED) throw new Refusal({ field: 'stills', fix: `stills is a list of 0 to ${STILLS_ASKED} preview requests, as the story read gives them.` });
      const extra = Object.keys(body).find((k) => k !== 'stills' && k !== 'focus');
      if (extra !== undefined) throw new Refusal({ field: extra.slice(0, 40), fix: 'a stills call takes stills and focus only.' });
      if (body.focus !== undefined && typeof body.focus !== 'boolean') throw new Refusal({ field: 'focus', fix: 'focus is true or false: true when the first still is the one in focus.' });
      // Per-item refusals answer refused for that item alone so valid items in the batch still run.
      // A request naming what is not there (404, 410) is none, not in cut0.
      const specs = list.map((a) => {
        try { return { spec: specOf(a) }; } catch (e) {
          if (!(e instanceof Refusal)) throw e;
          if (e.status === 404 || e.status === 410) return { answer: { id: null, status: 'none', why: 'not in cut0' } };
          return {
            answer: {
              id: null, status: 'refused', field: e.problems[0]?.field ?? null, fix: e.problems[0]?.fix ?? null,
              problems: e.problems, line: e.problems.map((p) => `${p.field}: ${p.fix}`).join(' '),
            },
          };
        }
      });
      const by = Date.now() + STILLS_ANSWER_MS;
      const focus = body.focus === true;
      return sendJson(res, 200, { stills: await Promise.all(list.map((a, i) => (specs[i].answer ?? stillFor(a, { by, first: focus && i === 0, spec: specs[i].spec })))) });
    }
    if (!['GET', 'HEAD'].includes(req.method)) return sendJson(res, 405, { error: 'method not allowed' });
    const m = /^\/api\/board\/preview\/(v[0-9a-f]{16})$/.exec(p);
    if (m) {
      const rec = load(m[1]);
      return rec ? sendJson(res, 200, view(statusOf(rec, { owner: true }), { owner: true })) : sendJson(res, 404, { error: 'no such preview' });
    }
    if (p === '/api/board/previews') {
      const project = url.searchParams.get('project');
      if (!isStr(project)) throw new Refusal({ field: 'project', fix: 'name the project: ?project=<id>.' });
      store.needProject(project);
      const all = fs.readdirSync(dir).filter((f) => /^v[0-9a-f]{16}\.json$/.test(f)).map((f) => load(f.slice(0, -5))).filter((r) => r && r.spec.project === project)
        .sort((a, b) => String(b.made).localeCompare(String(a.made))).slice(0, 100);
      const items = [];
      for (const r of all) { try { items.push(view(statusOf(r, { queue: false }), { owner: true })); } catch { /* gone */ } }
      return sendJson(res, 200, { project, previews: items });
    }
    return sendJson(res, 404, { error: 'not found' });
  }

  // What the owner's board shows of a preview a post carries, without making it (null when gone).
  function peek(id) {
    const rec = PREVIEW_ID.test(String(id)) ? load(id) : null;
    if (!rec) return null;
    try {
      const st = statusOf(rec, { queue: false });
      return { status: st.status === 'not made' ? 'pending' : st.status, not_shown: st.plan.not_shown, ...(rec.spec.labels ? { labels: rec.spec.labels } : {}), loop: !!rec.spec.loop };
    } catch { return null; }
  }

  async function lookupStill(a, { owner = false } = {}) {
    try {
      const spec = specOf(a);
      const id = idOf(spec);
      const rec = load(id);
      const { sp, why } = await stillPlanOf(rec ?? { id, spec });
      if (!sp) return { id, status: 'none', why };
      const dims = { width: sp.box.w, height: sp.box.h, aspect: stillAspect(sp.box) };
      if (fs.existsSync(stillOf(sp.key))) {
        if (owner && !rec) save({ id, spec, made: new Date().toISOString(), key: null });
        return { id, status: 'ready', ...dims, ...(owner ? { url: stillUrl(id) } : {}) };
      }
      const failed = stillFailures.get(sp.key);
      if (failed && Date.now() - failed < retryMs) return { id, status: 'failed' };
      if (stillJobs.has(sp.key)) return { id, status: 'pending', ...dims };
      return { id, status: 'not made', ...dims };
    } catch (e) {
      if (e instanceof Refusal) return { id: null, status: 'none', why: e.status === 404 || e.status === 410 ? 'not in cut0' : 'cannot be shown' };
      return { id: null, status: 'failed' };
    }
  }

  // Background-QoS pre-rendering of both the audition MP4 preview and first-frame still for an
  // unattended batch export. Respects holds and load limits, never preempts owner QoS, never throws.
  function prerender(a) {
    if (stopping) return Promise.resolve({ skipped: true });
    let id;
    let rec;
    let preview;
    try {
      const spec = specOf(a);
      id = idOf(spec);
      rec = load(id);
      if (!rec) {
        rec = { id, spec, made: new Date().toISOString(), key: null };
        save(rec);
      }
      const plan = planOf(rec);
      if (rec.key !== plan.key) {
        if (rec.key && ![...records.values()].some((r) => r !== rec && r.key === rec.key)) fs.rmSync(fileOf(rec.key), { force: true });
        save({ ...rec, key: plan.key });
        rec = records.get(id);
      }
      preview = fs.existsSync(fileOf(plan.key)) ? 'ready' : 'pending';
      if (preview !== 'ready') {
        const full = enqueue(plan, rec, null, { owner: false, qos: 'background', background: true, persist: false });
        if (full) preview = 'waiting';
      }
    } catch (e) {
      if (!stopping) log(`prerender skipped: ${String(e.message ?? e).slice(0, 200)}`);
      return Promise.resolve({ skipped: true });
    }
    const work = (async () => {
      try {
        if (stopping) return { skipped: true };
        const { sp, why } = await stillPlanOf(rec);
        if (stopping) return { skipped: true };
        const still = sp ? (fs.existsSync(stillOf(sp.key)) ? 'ready' : 'pending') : 'none';
        if (sp && still !== 'ready') ensureStill(sp, { first: false, qos: 'background', persist: false }).catch(() => {});
        return { id, preview, still, ...(why ? { still_why: why } : {}) };
      } catch (e) {
        if (!stopping) log(`prerender skipped: ${String(e.message ?? e).slice(0, 200)}`);
        return { skipped: true };
      }
    })();
    prerenderPending.add(work);
    work.finally(() => { prerenderPending.delete(work); settle(); });
    return work;
  }
  const prerenderExport = (project, exportId) => prerender({ project, recipe: 'range', of: { export: exportId } });

  return {
    request, named, lookup, lookupStill, prerender, prerenderExport, serve, serveId, serveStill, stillFor, recover, peek, board, evict, signedUrl, dir, filesDir, stillsDir, state, stills: stillState,
    get: (id) => (PREVIEW_ID.test(String(id)) ? load(id) : null),
    status: (id) => { const rec = load(id); return rec ? statusOf(rec) : null; },
    // Resolves when nothing is queued or being made.
    idle: () => new Promise((r) => { waiters.push(r); settle(); }),
    async stop() {
      stopping = true;
      queue.length = 0;
      later.length = 0;
      for (const t of stillTurns.splice(0)) t.go(false);
      for (const a of aborts) a.abort();
      if (prerenderPending.size) await Promise.all([...prerenderPending]);
      while (runs.owner || runs.agents || stillsRunning > 0) await sleep(20);
      settle();
    },
    secondsText,
  };
}
