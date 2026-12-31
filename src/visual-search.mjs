// Local SigLIP 2 semantic visual search (100% offline):
//   - Stores L2-normalized 1152-d int8-quantized keyframe embeddings (dim + 4 bytes) in SQLite
//     `visual_embeddings`, while still decoding legacy float16 (dim * 2 bytes) rows transparently.
//   - Keeps an in-memory contiguous Float32 matrix per (store, project), invalidated automatically
//     when (COUNT(*), MAX(rowid)) changes.
//   - Runs millisecond free-text semantic search (visual_q) via a persistent lazy local text-encoder
//     worker (native/siglip2.py --text-worker) with LRU query vector caching and strict hold filtering.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { spawn } from 'node:child_process';
import { adopt } from './heavy/job.mjs';
import { fileURLToPath } from 'node:url';
import { overlaps } from './holds.mjs';
import { round6 } from './records.mjs';
import { findOnnxPython } from './extract.mjs';
import { clipsOut } from './clips-out.mjs';
import { keptTurn } from './newest.mjs';
import { jobSignalNow, nicedCmd, qosNow, tookTooLong } from './media.mjs';

export const SIGLIP2_MODEL = 'siglip2-so400m-patch14-384';
export const SIGLIP2_DIM = 1152;
const SIGLIP2_SCRIPT = fileURLToPath(new URL('../native/siglip2.py', import.meta.url));
const QUERY_CACHE_MAX = 128;
// The program that looks at pictures holds its model in memory: it is closed when it had no work this long.
const VISION_IDLE_MS = 60000;
// The one that reads words, asked again soon after as a rule, a little longer.
const WORDS_IDLE_MS = 300000;
// So long may one lot of frames take. A lot is sized to take a small part of it (ingest/handlers/embed.mjs).
const LOOK_TIMEOUT_MS = 600000;
// One number for every clip: the program is kept for each number of threads, and two would hold the model twice.
const CORES = os.availableParallelism();
const VISION_THREADS = Math.max(2, Math.min(8, Math.floor(CORES / 2)));
// On a Mac with more to do than it has cores (a film is rendered beside it) it takes a few of them, until there is room again.
// Between the two it stays as it is, so that the model is not loaded again and again.
const FEW_THREADS = Math.min(VISION_THREADS, 2);
let few = false;
export function visionThreads(load = os.loadavg()[0], cores = CORES) {
  if (load > cores) few = true; else if (load < cores * 0.6) few = false;
  return few ? FEW_THREADS : VISION_THREADS;
}

// Precomputed IEEE-754 float16 -> float32 lookup table (65,536 entries) for ultra-fast matrix load.
const F16_LUT = new Float32Array(65536);
(() => {
  const buf = new ArrayBuffer(4);
  const u32 = new Uint32Array(buf);
  const f32 = new Float32Array(buf);
  for (let h = 0; h < 65536; h++) {
    const s = (h >>> 15) & 1;
    const e = (h >>> 10) & 0x1f;
    const f = h & 0x3ff;
    if (e === 0) {
      if (f === 0) u32[0] = s << 31;
      else {
        let m = f;
        let exp = -14;
        while ((m & 0x400) === 0) { m <<= 1; exp--; }
        m &= 0x3ff;
        u32[0] = (s << 31) | ((exp + 127) << 23) | (m << 13);
      }
    } else if (e === 31) {
      u32[0] = (s << 31) | 0x7f800000 | (f << 13);
    } else {
      u32[0] = (s << 31) | ((e - 15 + 127) << 23) | (f << 13);
    }
    F16_LUT[h] = f32[0];
  }
})();

export function encodeFloat32ToFloat16Buf(vec) {
  const n = vec.length;
  const out = Buffer.allocUnsafe(n * 2);
  const f32 = new Float32Array(1);
  const u32 = new Uint32Array(f32.buffer);
  for (let i = 0; i < n; i++) {
    f32[0] = vec[i];
    const x = u32[0];
    const sign = (x >>> 16) & 0x8000;
    let exp = ((x >>> 23) & 0xff) - 127 + 15;
    let frac = ((x >>> 13) & 0x3ff) + ((x >>> 12) & 1);
    if (frac === 0x400) { frac = 0; exp += 1; }
    let h;
    if (exp <= 0) h = sign;
    else if (exp >= 31) h = sign | 0x7c00;
    else h = sign | (exp << 10) | frac;
    out.writeUInt16LE(h, i * 2);
  }
  return out;
}

export function decodeFloat16BufInto(buf, dest, offset, dim) {
  for (let i = 0; i < dim; i++) {
    dest[offset + i] = F16_LUT[buf.readUInt16LE(i * 2)];
  }
}

export function encodeFloat32ToInt8Buf(vec) {
  const n = vec.length;
  const out = Buffer.allocUnsafe(n + 4);
  let maxAbs = 0;
  for (let i = 0; i < n; i++) {
    const a = Math.abs(vec[i]);
    if (a > maxAbs) maxAbs = a;
  }
  const scale = maxAbs > 0 ? maxAbs / 127 : 0;
  out.writeFloatLE(scale, 0);
  const inv = scale > 0 ? 1 / scale : 0;
  for (let i = 0; i < n; i++) {
    const q = scale > 0 ? Math.max(-127, Math.min(127, Math.round(vec[i] * inv))) : 0;
    out.writeInt8(q, 4 + i);
  }
  return out;
}

export function decodeInt8BufInto(buf, dest, offset, dim) {
  const scale = buf.readFloatLE(0);
  for (let i = 0; i < dim; i++) {
    dest[offset + i] = buf.readInt8(4 + i) * scale;
  }
}

export function decodeEmbeddingBufInto(buf, dest, offset, dim) {
  if (buf.length === dim + 4) { decodeInt8BufInto(buf, dest, offset, dim); return true; }
  if (buf.length === dim * 2) { decodeFloat16BufInto(buf, dest, offset, dim); return true; }
  return false;
}

export function upsertVisualEmbeddings(store, project, asset, frames, { model = SIGLIP2_MODEL, dim = SIGLIP2_DIM } = {}) {
  if (!Array.isArray(frames) || !frames.length) return 0;
  const now = new Date().toISOString();
  const stmt = store.db.prepare(`
    INSERT OR REPLACE INTO main.visual_embeddings (project, asset, t, model, dim, vec, created)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `);
  let written = 0;
  store.atomic(() => {
    for (const fr of frames) {
      const t = round6(Number(fr.t ?? 0));
      let buf = null;
      if (Buffer.isBuffer(fr.vec)) buf = (fr.vec.length === dim + 4 || fr.vec.length === dim * 2) ? fr.vec : null;
      else if (typeof fr.vec_f16_b64 === 'string') {
        const raw = Buffer.from(fr.vec_f16_b64, 'base64');
        if (raw.length === dim * 2) {
          const tmp = new Float32Array(dim);
          decodeFloat16BufInto(raw, tmp, 0, dim);
          buf = encodeFloat32ToInt8Buf(tmp);
        }
      } else if (fr.vec instanceof Float32Array || Array.isArray(fr.vec)) buf = encodeFloat32ToInt8Buf(fr.vec);
      if (!buf || (buf.length !== dim + 4 && buf.length !== dim * 2)) continue;
      stmt.run(project, asset, t, model, dim, buf, now);
      written++;
    }
  });
  return written;
}

// The clips of a film whose pictures can be searched.
export const visualAssets = (store, project, { model = SIGLIP2_MODEL } = {}) => new Set(
  store.db.prepare('SELECT DISTINCT asset FROM visual_embeddings WHERE project = ? AND model = ?').all(project, model).map((r) => r.asset),
);

export function visualEmbeddingStats(store, project, { model = SIGLIP2_MODEL } = {}) {
  const row = store.db.prepare(`
    SELECT COUNT(*) AS frames, COUNT(DISTINCT asset) AS assets, COALESCE(SUM(LENGTH(vec)), 0) AS bytes, MAX(dim) AS dim
    FROM visual_embeddings
    WHERE project = ? AND model = ?
  `).get(project, model);
  return {
    project,
    model,
    dim: Number(row?.dim ?? SIGLIP2_DIM),
    frames: Number(row?.frames ?? 0),
    assets: Number(row?.assets ?? 0),
    bytes: Number(row?.bytes ?? 0),
  };
}

// Per-store, per-project contiguous Float32 index cache.
const indexCache = new WeakMap();

// Read a few thousand pictures at a time, so that others are answered in between (visualSteps), and with a new clip only what is new: the rows
// are put where a full read has them, in the order of clip and time.
const ROWS_A_STEP = 1500;
function loadVisualIndex(...given) { const steps = visualSteps(...given); let x; do x = steps.next(); while (!x.done); return x.value; }
export function* visualSteps(store, project, model = SIGLIP2_MODEL) {
  const { db } = store; const turn = keptTurn();
  const { c: count, m: last } = db.prepare('SELECT COUNT(*) AS c, COALESCE(MAX(rowid), 0) AS m FROM main.visual_embeddings WHERE project = ? AND model = ?').get(project, model);
  // Clips that left the film, or are back in it, are another number of kept answers.
  const sig = `${count}:${last}:${turn}`;

  let byProj = indexCache.get(store);
  if (!byProj) { byProj = new Map(); indexCache.set(store, byProj); }
  const key = `${project}\0${model}`;
  const was = byProj.get(key);
  if (was && was.sig === sig) return was;
  const put = (entry) => { byProj.set(key, entry); return entry; };
  const mark = { sig, turn, rows: count, last, model };
  if (count === 0) return put({ ...mark, dim: SIGLIP2_DIM, count: 0, assets: [], times: new Float64Array(0), matrix: new Float32Array(0) });

  if (was?.count && was.turn === turn && count > was.rows) {
    const news = db.prepare('SELECT asset, t, dim, vec FROM main.visual_embeddings WHERE rowid > ? AND project = ? AND model = ? ORDER BY asset ASC, t ASC LIMIT ?').all(was.last, project, model, ROWS_A_STEP + 1);
    // One that was made again took the place of another: then all of it is read.
    if (news.length <= ROWS_A_STEP && news.length === count - was.rows) { const out = clipsOut(db, project); return put({ ...mark, ...withNew(was, news.filter((r) => !out.has(r.asset))) }); }
  }

  // What is written while this reads is for the next one: it is after the last row that was counted.
  const page = db.prepare('SELECT asset, t, dim, vec FROM main.visual_embeddings WHERE project = ? AND model = ? AND (asset, t) > (?, ?) AND rowid <= ? ORDER BY asset ASC, t ASC LIMIT ?'); const out = clipsOut(db, project);
  let [asset, t, dim, valid, times, matrix] = ['', -1, null, 0, new Float64Array(count), null]; const assets = [];
  for (;;) {
    const rows = page.all(project, model, asset, t, last, ROWS_A_STEP); if (!rows.length) break;
    if (dim === null) { dim = Number(rows[0].dim ?? SIGLIP2_DIM); matrix = new Float32Array(count * dim); }
    for (const r of rows) { if (!out.has(r.asset) && decodeRow(r, matrix, valid, dim)) { assets.push(r.asset); times[valid] = Number(r.t); valid++; } }
    ({ asset, t } = rows.at(-1)); yield;
  }
  dim ??= SIGLIP2_DIM; matrix ??= new Float32Array(0);
  return put({ ...mark, dim, count: valid, assets, times: valid === count ? times : times.subarray(0, valid), matrix: valid * dim === matrix.length ? matrix : matrix.subarray(0, valid * dim) });
}
function decodeRow(r, matrix, i, dim) { return Number(r.dim ?? dim) === dim && decodeEmbeddingBufInto(Buffer.isBuffer(r.vec) ? r.vec : Buffer.from(r.vec), matrix, i * dim, dim); }
function withNew(was, rows) {
  const { dim } = was; const add = new Float32Array(rows.length * dim); let n = 0; const good = [];
  for (const r of rows) if (decodeRow(r, add, n, dim)) { good.push(r); n++; }
  const all = was.count + n; const assets = new Array(all); const times = new Float64Array(all); const matrix = new Float32Array(all * dim); let [i, k, at] = [0, 0, 0];
  const before = (j, r) => was.assets[j] < r.asset || (was.assets[j] === r.asset && was.times[j] < Number(r.t));
  while (at < all) {
    const from = i; while (i < was.count && (k >= n || before(i, good[k]))) { assets[at + i - from] = was.assets[i]; times[at + i - from] = was.times[i]; i++; }
    if (i > from) { matrix.set(was.matrix.subarray(from * dim, i * dim), at * dim); at += i - from; }
    if (k < n) { assets[at] = good[k].asset; times[at] = Number(good[k].t); matrix.set(add.subarray(k * dim, (k + 1) * dim), at * dim); at++; k++; }
  }
  return { dim, count: all, assets, times, matrix };
}

// The same by clip: { dim, of }, of being a map of a clip to its pictures in the order of time, each { t, at }
// with at where its numbers begin in matrix.
const byClip = new WeakMap();
export function picturesByClip(store, project, { model = SIGLIP2_MODEL } = {}) {
  const idx = loadVisualIndex(store, project, model);
  if (!byClip.has(idx)) {
    const of = new Map();
    for (let i = 0; i < idx.count; i++) { let l = of.get(idx.assets[i]); if (!l) { l = []; of.set(idx.assets[i], l); } l.push({ t: idx.times[i], at: i * idx.dim }); }
    byClip.set(idx, { dim: idx.dim, matrix: idx.matrix, of });
  }
  return byClip.get(idx);
}

// Fast brute-force dot product over the project's normalized visual embeddings, with strict hold filtering.
export function searchVisualEmbeddings(store, project, queryVec, {
  reader = { owner: true },
  asset = null,
  model = SIGLIP2_MODEL,
  limit = 200,
  windowHalfS = 1.5,
  minScore = -1,
} = {}) {
  const idx = loadVisualIndex(store, project, model);
  if (!idx.count || !queryVec || queryVec.length !== idx.dim) {
    return { model: idx.model, indexed_frames: idx.count, hitsByAsset: new Map(), topFrames: [], count: 0, mean: 0, apart: 0 };
  }
  const isOwner = !!reader?.owner;
  const holdMemo = new Map();
  const holdOf = (aid) => {
    if (!holdMemo.has(aid)) holdMemo.set(aid, store.heldOf?.(aid) ?? null);
    return holdMemo.get(aid);
  };

  // Normalize queryVec once
  const dim = idx.dim;
  const q = new Float32Array(dim);
  let qNorm2 = 0;
  for (let d = 0; d < dim; d++) { const v = queryVec[d]; q[d] = v; qNorm2 += v * v; }
  const qInv = qNorm2 > 1e-12 ? 1 / Math.sqrt(qNorm2) : 1;
  for (let d = 0; d < dim; d++) q[d] *= qInv;

  const { count, assets, times, matrix } = idx;
  const scored = [];
  for (let i = 0; i < count; i++) {
    const aid = assets[i];
    if (asset && aid !== asset) continue;
    const t = times[i];
    if (!isOwner) {
      const h = holdOf(aid);
      if (h === true) continue;
      if (Array.isArray(h) && overlaps(Math.max(0, t - 0.5), t + 0.5, h)) continue;
    }
    const base = i * dim;
    let dot = 0;
    for (let d = 0; d < dim; d++) dot += matrix[base + d] * q[d];
    if (dot >= minScore) scored.push({ asset: aid, t, score: dot });
  }
  // How near they are to it in the middle, and how far they lie apart from that.
  const mean = scored.reduce((n, x) => n + x.score, 0) / (scored.length || 1);
  const apart = Math.sqrt(scored.reduce((n, x) => n + (x.score - mean) ** 2, 0) / (scored.length || 1));
  scored.sort((a, b) => b.score - a.score || a.asset.localeCompare(b.asset) || a.t - b.t);

  // Keep top frames (generous pool so compound filters in queryFootage have strong coverage).
  const poolSize = Math.max(limit * 8, 400);
  const topFrames = scored.slice(0, poolSize);
  const hitsByAsset = new Map();
  for (const hit of topFrames) {
    let entry = hitsByAsset.get(hit.asset);
    if (!entry) {
      entry = { bestScore: hit.score, peakT: hit.t, frames: [], spans: [] };
      hitsByAsset.set(hit.asset, entry);
    }
    if (hit.score > entry.bestScore) { entry.bestScore = hit.score; entry.peakT = hit.t; }
    entry.frames.push({ t: hit.t, score: Math.round(hit.score * 10000) / 10000 });
    entry.spans.push([round6(Math.max(0, hit.t - windowHalfS)), round6(hit.t + windowHalfS)]);
  }
  return { model: idx.model, indexed_frames: idx.count, hitsByAsset, topFrames, count: scored.length, mean, apart };
}

// ---------- Persistent lazy Python workers (text encoder + vision batch encoder) ----------

// niced: it runs behind the owner's apps, as the other media tools do. idleMs: closed after this long without work.
function createLineWorker(scriptArgs, { niced = false, idleMs = null } = {}) {
  let idle = null;
  let proc = null;
  let rl = null;
  let queue = Promise.resolve();
  let waiters = [];
  let stderrTail = '';

  function close() {
    clearTimeout(idle);
    if (proc) {
      try { proc.stdin.end(); } catch {}
      try { proc.kill('SIGTERM'); } catch {}
    }
    proc = null;
    rl = null;
    for (const w of waiters.splice(0)) w.reject(new Error('siglip2 worker closed'));
  }

  function ensure() {
    if (proc && proc.exitCode === null && !proc.killed) return proc;
    const py = findOnnxPython();
    stderrTail = '';
    const command = [py, [SIGLIP2_SCRIPT, ...scriptArgs]];
    proc = spawn(...(niced ? nicedCmd(...command) : command), { stdio: ['pipe', 'pipe', 'pipe'] });
    // One that ended at once, for a module it lacks, is told by its close below, not by what could not be written to it.
    proc.stdin.on('error', () => {});
    proc.stderr.on('data', (d) => { stderrTail = (stderrTail + d.toString('utf8')).slice(-2000); });
    // One that was closed may still end while the next one works: what it says then is not the next one's.
    const mine = proc;
    rl = readline.createInterface({ input: proc.stdout });
    rl.on('line', (line) => {
      if (proc !== mine) return;
      const w = waiters.shift();
      if (idleMs) { clearTimeout(idle); idle = setTimeout(() => { if (!waiters.length) close(); }, idleMs); idle.unref(); }
      if (!w) return;
      try { w.resolve(JSON.parse(line)); } catch (e) { w.reject(e); }
    });
    proc.on('error', (e) => {
      if (proc !== mine) return;
      for (const w of waiters.splice(0)) w.reject(e);
      proc = null;
      rl = null;
    });
    proc.on('close', (code) => {
      if (proc !== mine) return;
      const msg = `siglip2 worker exited (${code}): ${stderrTail.trim().slice(-240)}`;
      for (const w of waiters.splice(0)) w.reject(new Error(msg));
      proc = null;
      rl = null;
    });
    return proc;
  }

  function send(payload, timeoutMs = 120000) {
    const run = () => new Promise((resolve, reject) => {
      if (jobSignalNow()?.aborted) { reject(Object.assign(new Error('siglip2 worker: the job was stopped'), { name: 'AbortError' })); return; }
      const p = ensure();
      const leave = adopt(p);
      const timer = setTimeout(() => {
        leave();
        reject(tookTooLong(`siglip2 worker timed out after ${timeoutMs} ms`));
        close();
      }, timeoutMs);
      waiters.push({
        resolve: (v) => { clearTimeout(timer); leave(); resolve(v); },
        reject: (e) => { clearTimeout(timer); leave(); reject(e); },
      });
      p.stdin.write(`${JSON.stringify(payload)}\n`);
    });
    const next = queue.then(run, run);
    queue = next.catch(() => {});
    return next;
  }

  return { send, close };
}

const textWorkers = new Map();
const visionWorkers = new Map();
const queryVecCache = new Map();

export function defaultSiglipModelsDir(dataDir) {
  return dataDir ? path.join(dataDir, 'models', 'siglip2-so400m') : null;
}

export function siglipAvailable(modelsDir) {
  if (!modelsDir) return false;
  return fs.existsSync(path.join(modelsDir, 'tokenizer.model'))
    && (fs.existsSync(path.join(modelsDir, 'onnx', 'text_model_int8.onnx')) || fs.existsSync(path.join(modelsDir, 'onnx', 'text_model.onnx')));
}

// Whether pictures can be looked at here too, so that new ones can be searched by words: what
// native/siglip2.py opens for it.
export function siglipLooks(modelsDir) {
  return siglipAvailable(modelsDir)
    && ['onnx/vision_model.onnx', 'onnx/vision_model_fp16.onnx', 'vision_model.onnx', 'vision_model_fp16.onnx'].some((f) => fs.existsSync(path.join(modelsDir, f)));
}

// Words looked up before are kept as their numbers: `turn` tells one lot of them from the next.
const vectorKey = (query, modelsDir) => `${modelsDir ?? ''}\0${String(query ?? '').trim().toLowerCase()}`;
let turn = 0;
export const vectorsTurn = () => turn;
export const keptVector = (query, { modelsDir } = {}) => queryVecCache.get(vectorKey(query, modelsDir)) ?? null;
export function keepVector(query, vec, { modelsDir } = {}) {
  if (queryVecCache.size >= QUERY_CACHE_MAX) queryVecCache.delete(queryVecCache.keys().next().value);
  queryVecCache.set(vectorKey(query, modelsDir), vec);
  turn += 1;
  return vec;
}

export async function encodeVisualQuery(query, { modelsDir } = {}) {
  const clean = String(query ?? '').trim();
  if (!clean) return null;
  const kept = keptVector(clean, { modelsDir });
  if (kept) return kept;
  if (!siglipAvailable(modelsDir)) {
    throw new Error(`SigLIP 2 models not available in ${modelsDir ?? '(none)'}`);
  }
  let w = textWorkers.get(modelsDir);
  if (!w) {
    w = createLineWorker(['--models-dir', modelsDir, '--text-worker'], { idleMs: WORDS_IDLE_MS });
    textWorkers.set(modelsDir, w);
  }
  const resp = await w.send({ q: clean }, 60000);
  if (!resp?.ok || typeof resp.vec_b64 !== 'string') {
    throw new Error(resp?.error || 'failed to encode visual query');
  }
  const buf = Buffer.from(resp.vec_b64, 'base64');
  const vec = new Float32Array(buf.buffer, buf.byteOffset, buf.byteLength / 4);
  return keepVector(clean, new Float32Array(vec), { modelsDir });
}

export async function embedMediaKeyframes(file, { modelsDir, timestamps = null, isImage = false, batchSize = 8, threads = visionThreads(), timeoutMs = LOOK_TIMEOUT_MS } = {}) {
  if (!modelsDir) throw new Error('modelsDir is required');
  const sig = jobSignalNow();
  const stopped = () => Object.assign(new Error('siglip2 aborted'), { name: 'AbortError' });
  if (sig?.aborted) throw stopped();
  // The program keeps the level it was started at (withQos), and holds the whole model: one for work nobody
  // waits for is closed before another starts for new footage, so the model is never in memory twice.
  const key = `${modelsDir}\0${threads}\0${qosNow()}`;
  while (visionWorkers.size && !visionWorkers.has(key)) await letGoOfPictures();
  let w = visionWorkers.get(key);
  if (!w) {
    w = createLineWorker(['--models-dir', modelsDir, '--embed-batch', '--threads', String(threads), '--batch-size', String(batchSize)], { niced: true, idleMs: VISION_IDLE_MS });
    visionWorkers.set(key, w);
  }
  // cut0 stops: so does what it waits for.
  const stop = () => w.close();
  sig?.addEventListener('abort', stop, { once: true });
  const turn = (w.turn ?? Promise.resolve()).then(() => {
    if (sig?.aborted) throw stopped();
    return w.send({ file, timestamps, is_image: isImage, batch_size: batchSize }, timeoutMs);
  });
  w.turn = turn.catch(() => {});
  let resp;
  try { resp = await turn; } catch (e) {
    if (sig?.aborted) throw stopped();
    throw e;
  } finally { sig?.removeEventListener('abort', stop); }
  if (!resp?.ok) throw new Error(resp?.error || 'siglip2 vision embedding failed');
  return resp;
}

export function closeVisualWorkers() {
  for (const w of textWorkers.values()) w.close();
  textWorkers.clear();
  for (const w of visionWorkers.values()) w.close();
  visionWorkers.clear();
}
// The program that looks at pictures is closed, with the memory it holds, once what it was given is done.
export async function letGoOfPictures() {
  const all = [...visionWorkers.values()];
  visionWorkers.clear();
  await Promise.all(all.map(async (w) => { await w.turn; w.close(); }));
}
