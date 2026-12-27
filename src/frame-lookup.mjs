// Frame lookup: a screenshot, a photo of the screen or one frame to the clip and the time it came
// from, and where the film uses that moment.
//
// At ingest, each video and still gets frame prints (cut0-extract prints): Vision's image feature
// print of a frame resized to a long side of 299 pixels. Footage with long groups of pictures
// (phones) is printed at its key frames, about one a second; footage where every frame is a key
// frame, and interlaced camcorder footage (read from its proxy, which has a key frame every half
// second), two a second; a still once. A portrait frame is also printed as its centre 16:9 band,
// the way a 16:9 timeline fills with it. The prints of an asset are one file in the data folder
// (prints/<asset>.fp, mode 600, with a small note of the file they were read from beside it); an
// observation frame.prints says how they were made. Nothing of the pixels is kept.
//
// A lookup (cut0-extract lookup) compares the picture with every print, checks the closest clips
// by decoding their frames around the best times, and refines the time frame by frame. The margin
// to the next clip is the confidence: above 0.10 high, above 0.05 medium, else low (tried on
// cut-out and photographed pictures, a margin above 0.10 was right nearly every time).
// Clips whose frame looks the same as the answer's (a copy, an excerpt, a take of the same view)
// are duplicates: one media item, and the margin is taken to the next clip outside them. An answer
// at a distance of 0.5 or more is never high: wrong answers lie there, most of all for a photo of a
// screen or a picture drawn in another style, and with duplicates grouped, a picture that is in no clip at
// all can stand clear of the rest of a small library.
// Film time comes from the Final Cut connector's placements (fcp.use) of the clip at that time.
//
// Held media is never printed, matched or decoded: a held file is left out, and no print or frame
// inside a held range is used. A picture sent to look up is written to the data folder's work
// folder for the lookup only and removed after it; the activity log keeps its size and hash.
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { Refusal, checkProjectId } from './refusal.mjs';
import { checkInput, contentId, inside, withQos, withReadCheck, VIDEO_EXT, STILL_EXT } from './media.mjs';
import { lastRuns } from './fcp/connector.mjs';
import { seconds } from './time.mjs';
import { ASSET_ID, round6, rangeUri, toRange } from './records.mjs';
import { agentMayRead } from './scan-rules.mjs';
import { openGate } from './heavy/gate.mjs';

export const CANON = 299;
export const MARGIN = Object.freeze({ high: 0.10, medium: 0.05 });
// An answer this far from the picture is at most medium, whatever its margin.
export const FAR = 0.5;
// Two clips whose frames are closer than this show the same picture. The same frame of real
// footage at two sizes is 0.015 to 0.044 apart; an exact copy 0.001; neighbouring key frames of
// one clip, a second apart, about 0.4.
export const DUPLICATE = 0.10;
export const IMAGE_LIMIT = 32 * 1024 * 1024;
export const MAX_CANDIDATES = 20;
// Lookups waiting or running: at most WAIT_LANE of one lane and WAIT_ALL of the agents in all. The
// owner's own WAIT_LANE are apart from those and go first.
export const WAIT_LANE = 2;
export const WAIT_ALL = 6;
const OWNER = Symbol('owner');
const LOOKUP_TIMEOUT_MS = 5 * 60 * 1000;
// Codecs where every frame is a key frame: printing two a second costs little.
const INTRA = new Set(['prores', 'dnxhd', 'mjpeg', 'dvvideo', 'rawvideo', 'v210', 'cfhd', 'jpeg2000', 'qtrle', 'png']);
// Containers AVFoundation opens directly; other video is read from its proxy.
const AV_READS = new Set(['.mov', '.mp4', '.m4v']);
// A transcoded proxy is read instead of a source over 2560 pixels, as for Vision.
const PROXY_ABOVE = 2560;
const IMAGE_TYPES = [
  ['png', (b) => b.length >= 8 && b[0] === 0x89 && b.toString('latin1', 1, 4) === 'PNG'],
  ['jpg', (b) => b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff],
  ['heic', (b) => b.length > 12 && b.toString('latin1', 4, 8) === 'ftyp' && /^(heic|heix|hevc|mif1|msf1|heim|heis)$/.test(b.toString('latin1', 8, 12))],
  ['webp', (b) => b.length > 12 && b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP'],
  ['tiff', (b) => b.length > 4 && (b.toString('latin1', 0, 4) === 'II*\u0000' || b.toString('latin1', 0, 4) === 'MM\u0000*')],
  ['gif', (b) => b.length > 6 && b.toString('latin1', 0, 4) === 'GIF8'],
];

export const printsFile = (dataDir, id) => path.join(dataDir, 'prints', `${id}.fp`);
const noteFile = (dataDir, id) => path.join(dataDir, 'prints', `${id}.json`);
export const imageTypeOf = (buf) => IMAGE_TYPES.find(([, test]) => test(buf))?.[0] ?? null;
const kindOf = (file) => { const e = path.extname(file).toLowerCase(); return VIDEO_EXT.has(e) ? 'video' : STILL_EXT.has(e) ? 'image' : null; };
const r3 = (x) => (x === null || x === undefined ? null : Math.round(x * 1000) / 1000);
const fpsOf = (a) => (a?.rate ? seconds(a.rate).toNumber() : a?.fps ?? null);

// How an asset is printed: { every, tolerance, bands, rate } (every 0 for a still).
export function printPlan(asset) {
  if (asset.type === 'image') return { every: 0, tolerance: 0, bands: true, rate: 'once' };
  const dense = INTRA.has(asset.codec) || !!asset.plan?.interlaced;
  return dense ? { every: 0.5, tolerance: 0.25, bands: true, rate: 'two a second' } : { every: 1, tolerance: 0.5, bands: true, rate: 'key frames, about one a second' };
}

// The file an asset is printed from, and checked against at lookup: the source when AVFoundation
// or ImageIO reads it, else the proxy. Null when neither is on this Mac.
export function printInput(project, asset, sourceOf) {
  const src = sourceOf(project, asset.id);
  const local = typeof src === 'string' && src.startsWith('/') && fs.existsSync(src) ? src : null;
  const s = asset.media?.serve;
  const served = typeof s === 'string' && s !== local && s.startsWith('/') && fs.existsSync(s) ? s : null;
  if (asset.type === 'image') return local ? { file: local, read: 'source' } : served ? { file: served, read: 'proxy' } : null;
  if (asset.type !== 'video') return null;
  const big = Math.max(asset.width ?? 0, asset.height ?? 0) > PROXY_ABOVE && !!asset.media?.proxy && !asset.media?.remux;
  if (local && AV_READS.has(path.extname(local).toLowerCase()) && !(big && served)) return { file: local, read: 'source' };
  return served ? { file: served, read: 'proxy' } : null;
}

// The header of a prints file: { format, dims, count, canon, revision }, or null.
export function readPrintsHeader(file) {
  let fd;
  try {
    fd = fs.openSync(file, 'r');
    const b = Buffer.alloc(32);
    if (fs.readSync(fd, b, 0, 32, 0) < 32 || b.toString('latin1', 0, 4) !== 'C0FP') return null;
    return { format: b.readUInt32LE(4), dims: b.readUInt32LE(8), count: b.readUInt32LE(12), canon: b.readUInt32LE(16), revision: b.readUInt32LE(20) };
  } catch { return null; } finally { if (fd !== undefined) fs.closeSync(fd); }
}

// Every entry of a prints file: { ...header, entries: [{ t, variant, print }] }.
export function readPrints(file) {
  const h = readPrintsHeader(file);
  if (!h) return null;
  const b = fs.readFileSync(file);
  const size = 8 + 4 * h.dims;
  const entries = [];
  for (let i = 0; i < h.count; i++) {
    const o = 32 + i * size;
    const print = new Float32Array(h.dims);
    for (let k = 0; k < h.dims; k++) print[k] = b.readFloatLE(o + 8 + 4 * k);
    entries.push({ t: b.readFloatLE(o), variant: b.readUInt32LE(o + 4), print });
  }
  return { ...h, entries };
}

export function confidenceOf(margin, distance) {
  if (margin === null || margin === undefined || !Number.isFinite(margin)) return 'low';
  if (margin > MARGIN.high) return Number.isFinite(distance) && distance < FAR ? 'high' : 'medium';
  return margin > MARGIN.medium ? 'medium' : 'low';
}

// From the tool's answer: the duplicates of the answer, and the margin to the closest clip that is
// not one of them (its checked distance when it was checked, else its distance by prints).
export function marginOf(out) {
  const a = out.answer;
  if (!a) return { duplicates: [], second: null, margin: null };
  const duplicates = (out.checked ?? []).filter((c) => Number.isFinite(c.to_answer) && c.to_answer < DUPLICATE);
  const group = new Set([a.asset, ...duplicates.map((c) => c.asset)]);
  const checked = new Set((out.checked ?? []).map((c) => c.asset));
  const others = [...(out.checked ?? []), ...(out.coarse ?? []).filter((c) => !checked.has(c.asset))].filter((c) => !group.has(c.asset)).map((c) => c.d).filter(Number.isFinite);
  const second = others.length ? Math.min(...others) : null;
  return { duplicates, second, margin: second === null ? null : round6(second - a.d) };
}

// Where a film uses one moment of a clip: for each use (fcp.use) whose source range holds t, the
// film time at that moment, its frame on the sequence's grid, the lane and the timeline item. A
// still's use gives its whole span. A retimed placement gives an approximate time.
export function filmTimesOf(uses, t, { rateOf = () => null, retimed = () => false } = {}) {
  const out = [];
  for (const u of uses) {
    const v = u.value ?? {};
    if (!v.at || v.enabled === false) continue;
    const at = seconds(v.at.in).toNumber();
    const end = seconds(v.at.out).toNumber();
    const base = { sequence: v.sequence, lane: v.lane ?? 0, item: v.item ?? null };
    if (u.about?.in_s === null || u.about?.in_s === undefined || t === null || t === undefined) {
      out.push({ ...base, film_t: r3(at), film_t_end: r3(end), whole: true });
      continue;
    }
    const rate = rateOf(v.sequence);
    const slack = rate ? 0.5 / rate : 0.02;
    if (t < u.about.in_s - slack || t > u.about.out_s + slack) continue;
    const ft = Math.min(end, Math.max(at, at + (t - u.about.in_s)));
    out.push({ ...base, film_t: r3(ft), ...(rate ? { film_frame: Math.floor(ft * rate + 1e-6) } : {}), ...(retimed(v) ? { approx: true } : {}) });
  }
  return out.sort((x, y) => x.film_t - y.film_t);
}

// What the activity log keeps of a lookup's arguments: the picture's size and hash, never its bytes.
export function argsForLog(args) {
  if (!args || typeof args !== 'object') return args;
  const img = args.image;
  const keep = (data) => { const b = Buffer.from(String(data), 'base64'); return { bytes: b.length, sha256: crypto.createHash('sha256').update(b).digest('hex') }; };
  if (typeof img === 'string') return { ...args, image: img.startsWith('data:') ? { data: keep(img.slice(img.indexOf(',') + 1)) } : { chars: img.length } };
  if (img && typeof img === 'object' && typeof img.data === 'string') return { ...args, image: { ...img, data: keep(img.data) } };
  return args;
}

const DATA_URL = /^data:image\/(png|jpe?g|heic|heif|webp|tiff|gif);base64,([A-Za-z0-9+/=\s]+)$/;
const B64 = /^[A-Za-z0-9+/=\s]+$/;
const IMAGE_FIX = 'image is the picture to look up: a data URL ("data:image/png;base64,..."), {"data": "<base64>"}, a frame of an asset {"asset": "<id>", "t": 1.5}, '
  + 'or {"path": "<absolute path>", "t": 1.5} of a still or movie inside a folder of the project.';
const inHold = (t, hold) => Array.isArray(hold) && hold.some(([s, e]) => t >= s && t < e);

// The frame lookup service: the ingest job that makes prints, and the lookup itself.
export function createFrameLookup({ store, extractor, dataDir, sourceOf, check = null, heavy = openGate }) {
  const dir = path.join(dataDir, 'prints');
  const work = path.join(dataDir, 'work');
  const waiting = { owner: [], agents: [] };
  const inLine = new Map();
  const folders = (project, o) => store.folders(project, o).map((f) => f.path);
  let busy = false;

  // ---------- the ingest job ----------

  async function printsJob(job, { actor, progress, failedBefore = null }) {
    const asset = store.getAsset(job.ref);
    if (!asset || !['video', 'image'].includes(asset.type)) return { status: 'skipped', note: 'only video and stills are printed' };
    const hold = store.heldOf(asset.id);
    if (hold === true) {
      await fsp.rm(printsFile(dataDir, asset.id), { force: true });
      await fsp.rm(noteFile(dataDir, asset.id), { force: true });
      return { status: 'skipped', note: 'held by the owner: not printed' };
    }
    const input = printInput(job.project, asset, sourceOf);
    if (!input) failedBefore?.('proxy', job);
    if (!input) return { status: 'skipped', note: 'no file on this Mac that AVFoundation or ImageIO reads, and no proxy' };
    // AVFoundation and ImageIO read the file: it passes the same format check first.
    if (input.read === 'source') await checkInput(input.file, asset.type === 'image' ? 'image' : 'video');
    const before = await fsp.stat(input.file);
    const plan = printPlan(asset);
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    const final = printsFile(dataDir, asset.id);
    const tmp = `${final}.part-${process.pid}-${job.id}`;
    try {
      const out = await extractor.prints(input.file, { every: plan.every, tolerance: plan.tolerance, bands: plan.bands, skip: Array.isArray(hold) ? hold : [], out: tmp, onProgress: progress });
      fs.chmodSync(tmp, 0o600);
      const bytes = fs.readFileSync(tmp);
      await fsp.rename(tmp, final);
      // Which file the prints came from, without its path: a lookup decodes that file only while
      // it is the one checked here.
      await fsp.writeFile(`${noteFile(dataDir, asset.id)}.part`, JSON.stringify({ read: input.read, size: before.size, mtime_ms: before.mtimeMs }), { mode: 0o600 });
      await fsp.rename(`${noteFile(dataDir, asset.id)}.part`, noteFile(dataDir, asset.id));
      const env = await actor('prints', 'Vision feature prints');
      const run = store.startRun(env, job.project, { asset: asset.id, params: { canon: CANON, revision: out.revision, every_s: plan.every, tolerance_s: plan.tolerance, bands: plan.bands, read: input.read } });
      store.observe(run, [{
        name: 'frame.prints',
        value: { entries: out.entries, frames: out.frames, rate: plan.rate, every_s: plan.every, tolerance_s: plan.tolerance, canon: CANON, dims: out.dims,
          revision: out.revision, read: input.read, held_ranges: Array.isArray(hold) ? hold.length : 0, bytes: bytes.length, sha256: crypto.createHash('sha256').update(bytes).digest('hex') },
      }]);
      return { note: `${out.entries} prints of ${out.frames} frames (${plan.rate}), ${out.ms_per_entry} ms each${out.failed ? `; ${out.failed} could not be made` : ''}` };
    } finally {
      await fsp.rm(tmp, { force: true });
    }
  }

  // The file a lookup may decode to check an asset: the one its prints were read from, unchanged
  // since it passed the format check. Null otherwise (its prints still count).
  function checkedFile(project, asset, source = sourceOf) {
    const input = printInput(project, asset, source);
    if (!input) return null;
    try {
      const note = JSON.parse(fs.readFileSync(noteFile(dataDir, asset.id), 'utf8'));
      const st = fs.statSync(input.file);
      return note.read === input.read && note.size === st.size && note.mtime_ms === st.mtimeMs ? input.file : null;
    } catch { return null; }
  }

  // ---------- the picture ----------

  // The picture as a file the tool reads: { query, cleanup, self }, self being the asset the
  // picture comes from (left out of the search unless asked).
  async function queryOf(image, project, { roots, footage }) {
    const fix = () => new Refusal({ field: 'image', fix: IMAGE_FIX });
    if (Buffer.isBuffer(image)) return written(image);
    if (typeof image === 'string') {
      const m = DATA_URL.exec(image);
      if (!m) throw fix();
      return written(Buffer.from(m[2], 'base64'));
    }
    if (!image || typeof image !== 'object' || Array.isArray(image)) throw fix();
    if (image.data !== undefined) {
      if (typeof image.data !== 'string' || !B64.test(image.data)) throw fix();
      return written(Buffer.from(image.data, 'base64'));
    }
    const t = image.t === undefined ? null : Number(image.t);
    if (image.t !== undefined && !(typeof image.t === 'number' && Number.isFinite(t) && t >= 0)) throw new Refusal({ field: 'image.t', fix: 't is seconds from the start of the movie, a number from 0.' });
    const needT = () => new Refusal({ field: 'image.t', fix: 'a frame of a movie needs t, its time in seconds.' });
    const heldT = () => new Refusal({ field: 'image.t', fix: 'that time is inside a range the owner holds.' }, 403);
    if (image.asset !== undefined) {
      const a = typeof image.asset === 'string' && ASSET_ID.test(image.asset) && store.inProject(project, image.asset) ? store.getAsset(image.asset) : null;
      if (!a || !['video', 'image'].includes(a.type)) throw new Refusal({ field: 'image.asset', fix: `give a video or still asset of project ${project}.` }, 404);
      const hold = store.heldOf(a.id);
      if (hold === true) throw new Refusal({ field: 'image.asset', fix: `${a.id} is held by the owner: it is not looked at.` }, 403);
      const input = printInput(project, a, sourceOf);
      if (!input) throw new Refusal({ field: 'image.asset', fix: `${a.id} has no file on this Mac to take a frame from.` }, 404);
      if (input.read === 'source') await checkInput(input.file, a.type === 'image' ? 'image' : 'video');
      if (a.type === 'image') return { query: { image: input.file }, self: a.id };
      if (t === null) throw needT();
      if (inHold(t, hold)) throw heldT();
      return { query: { video: input.file, t }, self: a.id };
    }
    if (image.path !== undefined) {
      // What the name alone says is answered first; then a file that is missing, outside the
      // folders, unreadable, not media or held gets one answer, so no file is told apart.
      const nowhere = () => new Refusal({ field: 'image.path', fix: 'give the absolute path of a still or movie the owner does not hold, inside a folder of this project or a folder the owner named with --footage.' });
      if (typeof image.path !== 'string' || !path.isAbsolute(image.path)) throw nowhere();
      const kind = kindOf(image.path);
      if (!kind) throw nowhere();
      const movie = (file) => AV_READS.has(path.extname(file).toLowerCase());
      if (kind === 'video' && t === null) throw needT();
      if (kind === 'video' && !movie(image.path)) throw new Refusal({ field: 'image.path', fix: 'a movie to take a frame from is a .mov, .mp4 or .m4v file.' });
      try {
        const real = await fsp.realpath(image.path);
        if (!inside(real, roots) || kindOf(real) !== kind || (kind === 'video' && !movie(real))) throw nowhere();
        const { id } = await contentId(real);
        if (!agentMayRead(store, real, id, { folders: folders(project), footage, skip: [dataDir] })) throw nowhere();
        const hold = store.holdOf(id, real);
        if (hold === true || (kind === 'video' && inHold(t, hold))) throw nowhere();
        await checkInput(real, kind);
        const self = store.inProject(project, id) ? id : null;
        return kind === 'image' ? { query: { image: real }, self } : { query: { video: real, t }, self };
      } catch { throw nowhere(); }
    }
    throw fix();
  }

  async function written(buf) {
    const type = imageTypeOf(buf);
    if (!type) throw new Refusal({ field: 'image', fix: 'the picture is not a PNG, JPEG, HEIC, WebP, TIFF or GIF image.' });
    if (buf.length > IMAGE_LIMIT) throw new Refusal({ field: 'image', fix: `the picture is ${buf.length} bytes; the most is ${IMAGE_LIMIT}.` }, 413);
    fs.mkdirSync(work, { recursive: true, mode: 0o700 });
    const file = path.join(work, `lookup-${crypto.randomBytes(8).toString('hex')}.${type}`);
    await fsp.writeFile(file, buf, { mode: 0o600 });
    const cleanup = () => fsp.rm(file, { force: true });
    try { await checkInput(file, 'image'); } catch { await cleanup(); throw new Refusal({ field: 'image', fix: 'the picture cannot be read as an image.' }); }
    return { query: { image: file }, cleanup, self: null };
  }

  // ---------- the film ----------

  // The uses (fcp.use) of these clips in the newest read of each library: Map of asset id to uses.
  function usesIn(project, ids) {
    const want = new Set(ids);
    const out = new Map();
    for (const r of Object.values(lastRuns(store, project))) {
      for (const o of store.listObservations({ project, name: 'fcp.use', run: r.id, latest: false, full: true, limit: 1e6 })) {
        const id = o.about?.asset;
        if (!want.has(id)) continue;
        if (!out.has(id)) out.set(id, []);
        out.get(id).push(o);
      }
    }
    return out;
  }
  function sequenceOf(project, film) {
    const s = typeof film === 'string' && ASSET_ID.test(film) && store.inProject(project, film) ? store.getAsset(film) : null;
    if (!s || s.type !== 'sequence') throw new Refusal({ field: 'film', fix: `film is the asset id of a sequence (a Final Cut project) of ${project}: find them with find {"project": "${project}", "type": "asset", "kind": "sequence"}.` }, 404);
    return s;
  }
  function retimedItems(project, sequences) {
    const out = new Set();
    for (const seq of sequences) {
      for (const o of store.listObservations({ project, asset: seq, name: 'fcp.placement', latest: false, full: true, limit: 1e6 })) if (o.value?.retimed) out.add(`${seq}\u0000${o.value.item}`);
    }
    return out;
  }

  // ---------- the lookup ----------

  // One lookup. a: { project, image, film, scope, candidates, include_self }; image may be a Buffer.
  // footage: the folders the owner named with --footage. A {path} picture must be inside one of
  // them or one of the project's folders. lane: the agent's lane, or owner: true for the owner's
  // own. The answer has asset ids, times and a confidence; no paths.
  async function lookup(a, { footage = [], lane, owner = false } = {}) {
    checkProjectId(a.project, 'project');
    store.needProject(a.project);
    const project = a.project;
    const scope = a.scope ?? 'library';
    if (!['library', 'film'].includes(scope)) throw new Refusal({ field: 'scope', fix: 'scope is "library" (every clip, the default) or "film" (only the clips the film uses; needs film).' });
    if (scope === 'film' && a.film === undefined) throw new Refusal({ field: 'film', fix: 'scope "film" needs film, the asset id of the sequence.' });
    const n = a.candidates === undefined ? 5 : a.candidates;
    if (!Number.isInteger(n) || n < 1 || n > MAX_CANDIDATES) throw new Refusal({ field: 'candidates', fix: `candidates is how many other clips to list, 1 to ${MAX_CANDIDATES}.` });
    if (a.include_self !== undefined && typeof a.include_self !== 'boolean') throw new Refusal({ field: 'include_self', fix: 'include_self is true to search the asset the picture comes from too.' });
    const film = a.film === undefined ? null : sequenceOf(project, a.film);
    const go = () => search(a, { project, scope, n, film, footage });
    return line(owner ? OWNER : lane, () => (check ? withReadCheck(check, go) : go()));
  }

  // The lookup at its turn: the picture is read (and written to work/) only now, each file it opens
  // under check (withReadCheck in media.mjs) when there is one.
  async function search(a, { project, scope, n, film, footage }) {
    // What is searched: every video and still of the project with prints, never a held file.
    let assets = store.listAssets(project).filter((x) => x.type === 'video' || x.type === 'image');
    const filmUses = film ? usesIn(project, assets.map((x) => x.id)) : new Map();
    const ofFilm = (u) => !film || u.value?.sequence === film.id;
    if (scope === 'film') assets = assets.filter((x) => (filmUses.get(x.id) ?? []).some(ofFilm));
    const q = await queryOf(a.image, project, { roots: [...folders(project, { ever: true }), ...footage], footage });
    // Each folder's real path is found once for the whole lookup.
    const seen = new Map();
    const source = (p, id) => sourceOf(p, id, seen);
    try {
      const manifest = [];
      let unprinted = 0;
      for (const x of assets) {
        if (x.id === q.self && !a.include_self) continue;
        const hold = store.heldOf(x.id);
        if (hold === true) continue;
        const prints = printsFile(dataDir, x.id);
        if (!readPrintsHeader(prints)) {
          // A file on this Mac not printed yet; a clip known only from a library or a board has none.
          if (printInput(project, x, source)) unprinted++;
          continue;
        }
        manifest.push({ id: x.id, kind: x.type === 'image' ? 'photo' : 'video', prints, file: x.type === 'video' ? checkedFile(project, x, source) : null,
          fps: fpsOf(x), dur: x.duration ?? null, held: Array.isArray(hold) ? hold : [] });
      }
      if (!manifest.length) {
        throw new Refusal({ field: 'project', fix: `no ${scope === 'film' ? 'clip the film uses' : 'video or still'} in ${project} has frame prints yet${unprinted ? ` (${unprinted} wait for the prints job of ingest)` : ''}.` }, 409);
      }
      // The ranges the film uses of each clip: a time inside them is preferred.
      const used = {};
      for (const [id, list] of filmUses) {
        const r = list.filter((u) => ofFilm(u) && u.value?.enabled !== false && Number.isFinite(u.about?.in_s)).map((u) => [u.about.in_s, u.about.out_s]);
        if (r.length) used[id] = r;
      }
      const out = await heavy.answer({ kind: 'finding a picture' }, () => withQos('utility', () => extractor.lookup({ query: q.query, assets: manifest, used, k: 3, candidates: n }, { timeoutMs: LOOKUP_TIMEOUT_MS })));
      return shape(out, { project, film, scope, n, searched: manifest.length, unprinted });
    } finally {
      await q.cleanup?.();
    }
  }
  // One lookup at a time (each is a short burst of decoding and Vision), the owner's first, in a
  // line with room for WAIT_LANE of each lane and WAIT_ALL of the agents: over either, 429.
  function line(who, fn) {
    const mine = inLine.get(who) ?? 0;
    const agents = [...inLine].reduce((sum, [k, v]) => sum + (k === OWNER ? 0 : v), 0);
    const wait = 'wait for an answer to one asked before, then ask again.';
    if (mine >= WAIT_LANE) throw new Refusal({ field: 'image', fix: `${who === OWNER ? 'the owner has' : `lane ${who} has`} ${mine} frame lookups waiting, the most for one lane: ${wait}` }, 429);
    if (who !== OWNER && agents >= WAIT_ALL) throw new Refusal({ field: 'image', fix: `agents have ${agents} frame lookups waiting, the most in all: ${wait}` }, 429);
    inLine.set(who, mine + 1);
    return new Promise((resolve, reject) => {
      waiting[who === OWNER ? 'owner' : 'agents'].push({ who, fn, resolve, reject });
      next();
    });
  }
  function next() {
    if (busy) return;
    const job = waiting.owner.shift() ?? waiting.agents.shift();
    if (!job) return;
    busy = true;
    Promise.resolve().then(job.fn).then(job.resolve, job.reject).finally(() => {
      const left = inLine.get(job.who) - 1;
      if (left) inLine.set(job.who, left);
      else inLine.delete(job.who);
      busy = false;
      next();
    });
  }

  function shape(out, { project, film, scope, n, searched, unprinted }) {
    const base = { project, scope, ...(film ? { film: film.id } : {}), searched: { assets: searched, prints: out.entries, waiting_for_prints: unprinted }, ms: out.ms };
    const a = out.answer;
    if (!a) return { ...base, asset: null, confidence: 'low', duplicates: [], film_times: [], candidates: [], line: 'No clip to compare with.' };
    const { duplicates, second, margin } = marginOf(out);
    const confidence = confidenceOf(margin, a.d);
    const group = [{ asset: a.asset, t: a.t }, ...duplicates.map((x) => ({ asset: x.asset, t: x.t }))];
    const uses = usesIn(project, group.map((x) => x.asset));
    const ofFilm = (u) => !film || u.value?.sequence === film.id;
    const seqs = new Set([...uses.values()].flat().map((u) => u.value?.sequence).filter(Boolean));
    const retimed = retimedItems(project, seqs);
    const timesOf = (x) => filmTimesOf((uses.get(x.asset) ?? []).filter(ofFilm), store.getAsset(x.asset)?.type === 'image' ? null : x.t,
      { rateOf: (id) => fpsOf(store.getAsset(id)), retimed: (v) => retimed.has(`${v.sequence}\u0000${v.item}`) });
    // Of a group of duplicates, the answer is the one the film uses at that moment, when one does.
    const pick = timesOf(group[0]).length ? group[0] : group.find((x) => timesOf(x).length) ?? group[0];
    const moved = pick.asset !== a.asset;
    const chosen = store.getAsset(pick.asset);
    const photo = chosen.type === 'image';
    const filmTimes = timesOf(pick);
    const inFilm = (uses.get(pick.asset) ?? []).some(ofFilm);
    const fps = fpsOf(chosen);
    const t = photo ? null : pick.t;
    const lo = moved ? t : a.lo;
    const hi = moved ? t : a.hi;
    let uri = `cut0://asset/${chosen.id}`;
    if (!photo) {
      try {
        const g = fps ? 1 / fps : 0.001;
        const r = toRange(chosen, Math.max(0, lo), Math.max(hi + g, t + g));
        uri = rangeUri(chosen.id, r.in, r.out);
      } catch { /* at the very end of the clip: the asset itself */ }
    }
    const typeOf = (id) => store.getAsset(id)?.type ?? null;
    const dups = group.filter((x) => x.asset !== pick.asset).map((x) => {
      const d = duplicates.find((y) => y.asset === x.asset);
      const toAnswer = d ? d.to_answer : duplicates.find((y) => y.asset === pick.asset)?.to_answer ?? 0;
      return { asset: x.asset, type: typeOf(x.asset), source_t: typeOf(x.asset) === 'image' ? null : r3(x.t), to_answer: toAnswer };
    });
    const ids = new Set(group.map((x) => x.asset));
    const checked = new Map((out.checked ?? []).map((x) => [x.asset, x]));
    const candidates = (out.coarse ?? []).filter((c) => !ids.has(c.asset)).map((c) => {
      const v = checked.get(c.asset);
      return { asset: c.asset, type: typeOf(c.asset), distance: v ? v.d : c.d, source_t: v ? v.t : c.t, checked: !!v };
    }).sort((x, y) => x.distance - y.distance).slice(0, n);
    const read = Object.keys(lastRuns(store, project)).length > 0;
    const filmNote = filmTimes.length ? null : inFilm ? 'the clip is in the film, but not at this time' : read ? 'the clip is not in the film' : 'no Final Cut library read for this project';
    const where = filmTimes.length ? `; the film shows it at ${filmTimes.slice(0, 3).map((f) => `${f.film_t} s${f.approx ? ' (about)' : ''}`).join(', ')}` : '';
    return {
      ...base,
      asset: chosen.id, type: chosen.type, uri,
      ...(photo ? {} : { source_t: r3(t), source_range: [r3(lo), r3(hi)], ...(fps ? { source_frame: Math.floor(t * fps + 1e-6), fps: round6(fps) } : {}), looks_the_same_at: moved ? [] : a.also ?? [] }),
      confidence, distance: a.d, margin, next_distance: second, window: a.window, moved_into_cut: !!a.moved_into_cut, ...(moved ? { moved_to_film_copy: true } : {}),
      duplicates: dups, film_times: filmTimes, film_note: filmNote, candidates,
      line: `${photo ? `Still ${chosen.id}` : `${chosen.id} at ${r3(t)} s`}, ${confidence} confidence (margin ${margin === null ? 'unknown: no other clip' : margin.toFixed(3)}, distance ${a.d})`
        + `${dups.length ? `; ${dups.length} duplicate${dups.length === 1 ? '' : 's'}` : ''}${where}.`,
    };
  }

  // ---------- the routes ----------

  // The agents' tool.
  async function forAgent(a = {}, { footage = [], lane } = {}) {
    if (a.image === undefined) throw new Refusal({ field: 'image', fix: IMAGE_FIX });
    return lookup(a, { footage, lane });
  }

  // The owner's route: POST /api/owner/frame-lookup with the picture itself as the body
  // (Content-Type image/..., the project and the rest in the query string), or JSON as the tool
  // takes it. card(asset, project) adds what the board shows of each clip.
  async function forOwner(req, params, { card = (x) => x, footage = [] } = {}) {
    const ct = String(req.headers['content-type'] || '').toLowerCase();
    let a;
    if (/^image\//.test(ct)) {
      const body = await readRaw(req, IMAGE_LIMIT);
      a = { project: params.get('project') ?? undefined, image: body };
      for (const k of ['film', 'scope']) if (params.get(k) !== null) a[k] = params.get(k);
      if (params.get('candidates') !== null) a.candidates = Number(params.get('candidates'));
      if (params.get('include_self') !== null) a.include_self = params.get('include_self') === 'true';
    } else if (/^application\/json\b/.test(ct)) {
      const body = await readRaw(req, Math.ceil(IMAGE_LIMIT * 1.4));
      try { a = JSON.parse(body.toString('utf8') || '{}'); } catch { throw new Refusal({ field: 'body', fix: 'the body is not valid JSON.' }, 400); }
    } else {
      throw new Refusal({ field: 'content-type', fix: 'send the picture with Content-Type image/png, image/jpeg or another image type, or JSON as frame_lookup takes it.' }, 415);
    }
    if (!a || typeof a !== 'object' || Array.isArray(a) || a.image === undefined) throw new Refusal({ field: 'image', fix: IMAGE_FIX });
    const out = await lookup(a, { footage, owner: true });
    if (!out.asset) return out;
    const c = (id) => card(store.getAsset(id), out.project);
    return { ...out, card: c(out.asset), duplicates: out.duplicates.map((x) => ({ ...x, card: c(x.asset) })), candidates: out.candidates.map((x) => ({ ...x, card: c(x.asset) })) };
  }

  return { printsJob, lookup, forAgent, forOwner };
}

function readRaw(req, limit) {
  return new Promise((resolve, reject) => {
    const declared = Number(req.headers['content-length']);
    if (Number.isFinite(declared) && declared > limit) { reject(new Refusal({ field: 'body', fix: `the body is ${declared} bytes; the most is ${limit}.` }, 413)); return; }
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) { req.pause(); reject(new Refusal({ field: 'body', fix: `the body is over ${limit} bytes.` }, 413)); } else chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

export const LOOKUP_TOOL = {
  name: 'frame_lookup', title: 'Find the clip and time a picture came from',
  description: 'Look up a screenshot, a photo of the screen or one frame: which clip of the project it shows, at what source time and frame, how sure (confidence from the margin to the next clip: high above 0.10, medium above 0.05, else low; '
    + 'at medium or low, look at the candidates), other clips that look the same (duplicates: a copy, an excerpt, a take of the same view), and where the film uses that moment (film_times, through the Final Cut placements, when a library was read). '
    + 'image: a data URL ("data:image/png;base64,..."), {"data": "<base64>"}, {"asset": "<id>", "t": seconds} for a frame of an asset, or {"path", "t"} inside a folder of the project. '
    + 'film: the asset id of the sequence the picture came from, so a time the film uses is preferred; scope "film" searches only the clips it uses. The picture stays on the Mac; you get ids and times.',
  inputSchema: {
    type: 'object',
    properties: {
      project: { type: 'string' },
      image: { description: 'the picture: a data URL, {data: base64}, {asset, t} or {path, t}', anyOf: [{ type: 'string' }, { type: 'object' }] },
      film: { type: 'string', description: 'asset id of a sequence (a Final Cut project) the picture came from' },
      scope: { type: 'string', enum: ['library', 'film'] },
      candidates: { type: 'integer', minimum: 1, maximum: MAX_CANDIDATES },
      include_self: { type: 'boolean', description: 'with {asset} or {path}: search that asset too' },
    },
    required: ['project', 'image'],
    additionalProperties: false,
  },
  annotations: { readOnlyHint: true },
};
