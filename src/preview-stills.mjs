// Preview first-frame stills: native aspect-ratio JPEG thumbnails bounded by STILL_EDGE,
// made apart from preview MP4 queues with independent concurrency, hold re-planning, signed URLs,
// and LRU cache eviction.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { Refusal } from './refusal.mjs';
import { seconds, nearestFrame } from './time.mjs';
import { ffmpeg, run, withQos, sendJson, serveFile, withReadCheck, inputOf, even } from './media.mjs';
import { endsIt, picturesTo } from './on-chip.mjs';
import { couldNot, mayTry, nextIn, notMade } from './not-made.mjs';
import { PLAN_VERSION, CARD_KINDS, displaySizeOf, cutWindow } from './preview-plan.mjs';
import { stillBox, stillAspect, stillArgs, stillMovieArgs, stillCardArgs, previewRate } from './preview-render.mjs';

export const STILL_EDGE = 480;
const STILL_VERSION = 2;
export const STILLS_AT_ONCE = Math.max(2, Math.min(4, Math.floor(os.availableParallelism() / 2)));
export const STILLS_WAITING = 48;
export const STILLS_ASKED = 24;
const STILLS_KEPT = 4000;
export const STILL_WAITING_LINE = 'Other first frames are being made: ask again in a second.';
// Why a still is none, in words cut0 defines, each true of the media.
export const NONE_WHY = { nothing: 'no picture', 'no file': 'not in cut0', held: 'held', 'past the end': 'cannot be shown' };
const NOT_OPENED = new Set(['compound', 'reference']);
const whyOf = (p) => (p.black === 'not expanded' ? (NOT_OPENED.has(p.kind) ? 'not opened' : 'not drawn') : NONE_WHY[p.black] ?? 'cannot be shown');
// A call for stills answers within STILLS_ANSWER_MS: those not made by then are pending.
export const STILLS_ANSWER_MS = 300;
const STILL_STEP_S = 2;
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');

export function createPreviewStills({
  heavy,
  stillsDir, stillOf, retryMs, ttlSeconds, pathOf, roots, log,
  assetOf, fileFor, playable, holdOf, versionOf, specOf, idOf, load, save,
  persistEnqueue, persistRemove, sigOf, validSig, touch, settle, aborts, sleep,
  isStopping, movieOf = () => null,
}) {
  const probedSizes = new Map();
  // inside: the folders the file may be in, where they are not the footage's.
  async function probeDisplaySize(filePath, inside = roots) {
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
      const { stdout } = await (pathOf ? withReadCheck({ pathOf, roots: inside }, go) : go());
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

  // The still of a movie cut0 did not make, by the id it plays under (work-folders/follower.mjs): { sp },
  // { waiting } while it is being checked, or { why }.
  async function moviePlanOf(id) {
    const m = movieOf(id);
    if (!m) return { why: 'not in cut0' };
    if (m.waiting) return m;
    let st;
    try { st = fs.statSync(m.file); } catch { return { why: 'not in cut0' }; }
    const size = await probeDisplaySize(m.file, () => m.roots);
    if (!size) return { why: 'cannot be shown' };
    const box = stillBox(size, STILL_EDGE);
    return { sp: { key: sha(JSON.stringify({ v: [STILL_VERSION, 'movie'], file: m.file, size: st.size, mtime: st.mtimeMs, ...(m.at ? { at: m.at } : {}), box })).slice(0, 32), movie: m, box } };
  }

  const stillJobs = new Map();
  const stillIds = new Map();
  // One that cannot be made is tried a few times and then left (not-made.mjs). Pages ask for it again every few seconds as long as it is
  // said to have failed, and a page takes `none` as the last word: so that is what is said once it is left.
  const noneFile = (key) => path.join(stillsDir, `${key}.none`);
  const fromOf = (sp) => (sp.card ? null : sp.movie ? sp.movie.file : fileFor(sp.file)?.path ?? null);
  const failureOf = (sp) => notMade(noneFile(sp.key), fromOf(sp));
  const stillRests = new Map();
  const rests = (sp) => Date.now() - (stillRests.get(sp.key) ?? 0) < retryMs || !mayTry(failureOf(sp), retryMs);
  function stillFailed(sp, e) {
    const nothing = e.code === 'ENOENT' || /received no packets/i.test(e.stderr ?? e.message ?? '');
    const said = String(e.stderr || e.message).split('\n').filter(Boolean).slice(-1)[0]?.slice(0, 200);
    const what = sp.card ? `a ${sp.card}` : `${sp.movie ? 'a movie' : sp.file}${sp.still ? '' : ` at ${sp.movie ? sp.movie.at ?? 0 : seconds(sp.src).toNumber().toFixed(3)} s`}`;
    let x; try { x = couldNot(noneFile(sp.key), fromOf(sp), nothing ? NONE_WHY.nothing : 'cannot be shown'); } catch { return; }
    const next = x.left ? 'not tried again until the file is another' : `tried again in ${Math.round(nextIn(x, retryMs) / 60000)} min at the earliest`;
    log(`still ${sp.key} of ${what} failed (${x.why}, try ${x.tries}, ${next}): ${said}`);
  }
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
    if (sp.card || sp.movie) return false;
    const h = holdOf(sp.file);
    if (h === true) return true;
    if (!Array.isArray(h)) return false;
    if (sp.still) return h.length > 0;
    const t = seconds(sp.src).toNumber();
    return h.some(([a, b]) => t >= a && t < b);
  }

  function evictStills() {
    const list = fs.readdirSync(stillsDir).filter((f) => f.endsWith('.jpg') && !f.includes('.part-'))
      .map((f) => { const p = path.join(stillsDir, f); return { p, t: fs.statSync(p).mtimeMs }; }).sort((a, b) => a.t - b.t);
    for (const f of list.slice(0, Math.max(0, list.length - STILLS_KEPT))) fs.rmSync(f.p, { force: true });
  }

  async function makeStill(sp, { qos = 'owner' } = {}) {
    const out = stillOf(sp.key);
    const tmp = `${out}.part-${process.pid}-${++stillsMade}.jpg`;
    let args = null;
    let from = null;
    let checkReads = false;
    if (sp.card) {
      args = () => stillCardArgs(sp, tmp);
    } else if (sp.movie) {
      from = sp.movie.file;
      args = (way) => stillMovieArgs(sp, tmp, { way });
      checkReads = true;
    } else {
      const f = fileFor(sp.file);
      if (!f) throw new Error(`no playable file for ${sp.file}`);
      if (stillHeld(sp)) throw Object.assign(new Error(`${sp.file} is held`), { held: true });
      from = f.path;
      args = (way) => stillArgs(sp, f.path, tmp, way);
      checkReads = true;
    }
    const abort = new AbortController();
    aborts.add(abort);
    try {
      const go = async () => {
        if (!from || sp.still) { await ffmpeg(args(), { signal: abort.signal }); return; }
        const more = { long: Math.max(sp.box.w, sp.box.h), signal: abort.signal };
        if (!await picturesTo(from, [tmp], more, args) && sp.movie) await picturesTo(from, [tmp], more, (way) => stillMovieArgs(sp, tmp, { any: true, way }));
      };
      // One picture is too little to fill a place of this Mac: it waits only while memory is short.
      await heavy.run({ kind: 'a picture', place: false, signal: abort.signal }, () => withQos(qos, () => (checkReads && pathOf ? withReadCheck({ pathOf, roots: sp.movie ? () => sp.movie.roots : roots }, go) : go())));
      if (stillHeld(sp)) throw Object.assign(new Error(`${sp.file} is held`), { held: true });
      if (!isStopping()) {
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
    if (isStopping()) return 'waiting';
    if (fs.existsSync(stillOf(sp.key))) {
      if (previewId) persistRemove('still', previewId);
      return 'ready';
    }
    if (!stillJobs.has(sp.key) && rests(sp)) {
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
        if (!ok || isStopping()) return 'stopped';
        return makeStill(sp, { qos }).then(() => {
          if (!isStopping()) {
            for (const pid of stillIds.get(sp.key) ?? []) persistRemove('still', pid);
            stillIds.delete(sp.key);
            fs.rmSync(noneFile(sp.key), { force: true });
          }
          return 'ready';
        }, (e) => {
          if (!isStopping()) {
            for (const pid of stillIds.get(sp.key) ?? []) persistRemove('still', pid);
            stillIds.delete(sp.key);
            // Stopped for the sake of the Mac, or without its program: that says nothing of the picture, so it only waits.
            if (endsIt(e)) { stillRests.set(sp.key, Date.now()); log(`still ${sp.key} was not made: ${String(e.message).slice(0, 200)}`); } else if (!e?.held) stillFailed(sp, e);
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

  const stillUrl = (id) => {
    const p = `/media/still/${id}`;
    const exp = Math.floor(Date.now() / 1000) + ttlSeconds;
    return `${p}?exp=${exp}&sig=${sigOf(p, exp)}`;
  };

  async function answered(id, { sp, why, waiting }, { by, first, previewId = null, spec = null }) {
    if (waiting) return { id, status: 'waiting', line: waiting };
    if (!sp) return { id, status: 'none', why };
    const made = ensureStill(sp, { first, previewId, spec });
    const left = by - Date.now();
    const status = await (Number.isFinite(left) ? Promise.race([made, sleep(Math.max(0, left)).then(() => 'pending')]) : made);
    const none = status === 'failed' ? failureOf(sp) : null;
    if (none?.left) return { id, status: 'none', why: none.why, final: true };
    const dims = status !== 'failed' ? { width: sp.box.w, height: sp.box.h, aspect: stillAspect(sp.box) } : {};
    return { id, status, ...dims, ...(status === 'ready' ? { url: stillUrl(id) } : {}), ...(status === 'waiting' ? { line: STILL_WAITING_LINE } : {}) };
  }
  async function movieStillFor(id, { by = Infinity, first = false } = {}) {
    try { return await answered(id, await moviePlanOf(id), { by, first }); } catch (e) {
      log(`still: ${String(e.message).slice(0, 200)}`);
      return { id, status: 'failed' };
    }
  }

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
      return await answered(id, await stillPlanOf(rec), { by, first, previewId: id, spec });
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
    if (!rec && !movieOf(m[1])) return sendJson(res, 404, { error: 'no such still' });
    let sp;
    try { ({ sp } = await (rec ? stillPlanOf(rec) : moviePlanOf(m[1]))); } catch (e) {
      if (e instanceof Refusal) return sendJson(res, 410, { error: 'gone' });
      throw e;
    }
    if (!sp) return sendJson(res, 404, { error: 'no picture to show' });
    const status = await ensureStill(sp, rec ? { previewId: rec.id, spec: rec.spec } : {});
    if (status === 'waiting') return sendJson(res, 503, { status, line: STILL_WAITING_LINE }, { 'retry-after': '1' });
    if (status !== 'ready') return failureOf(sp)?.left ? sendJson(res, 404, { error: 'no picture to show' }) : sendJson(res, 500, { status });
    const file = stillOf(sp.key);
    touch(file);
    return serveFile(req, res, file, 'image/jpeg', { roots: [stillsDir], pathOf: of });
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
      const failed = failureOf(sp);
      if (failed?.left) return { id, status: 'none', why: failed.why };
      if (!stillJobs.has(sp.key) && rests(sp)) return { id, status: 'failed' };
      if (stillJobs.has(sp.key)) return { id, status: 'pending', ...dims };
      return { id, status: 'not made', ...dims };
    } catch (e) {
      if (e instanceof Refusal) return { id: null, status: 'none', why: e.status === 404 || e.status === 410 ? 'not in cut0' : 'cannot be shown' };
      return { id: null, status: 'failed' };
    }
  }

  return {
    stillPlanOf,
    ensureStill,
    stillFor,
    movieStillFor,
    serveStill,
    lookupStill,
    stillState,
    isIdle: () => stillsRunning === 0 && stillTurns.length === 0,
    hasRunning: () => stillsRunning > 0,
    stopTurns: () => { for (const t of stillTurns.splice(0)) t.go(false); },
  };
}
