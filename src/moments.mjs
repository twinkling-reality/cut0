// Ranked moments inside clips: per-clip action peak scoring over motion energy, sound energy,
// laughter/excitement sound cues, faces/people, and spoken lines. Also computes the film's used
// source ranges across playable leaf scenes (reused by media reads and in_film filtering).
//
//   GET /api/board/moments?project=&from=&to=&max_s=&in_film=&sort=climax&limit=  owner board read
//   read("cut0://moments/<project>?...")                                          agent door read
import { Refusal, checkProjectId } from './refusal.mjs';
import { round6 } from './records.mjs';
import { underHold, overlaps, heardRange, heardHeld, mutedBy } from './holds.mjs';
import { scopeOf } from './scene-work.mjs';
import { createProjectContext, filmForReader, expandSegments } from './compare.mjs';
import { ZERO } from './scene-tree.mjs';
import { activeGuidanceFactsByAsset } from './range-facts-store.mjs';

const OWNER_READER = Object.freeze({ owner: true, seen: () => true, shown: () => true });
const EXCITE_RE = /laugh|giggl|chuckl|snicker|cackle|cheer|applau|crowd|scream|whoop|singing|shout|yell|yay/i;
const LAUGH_RE = /laugh|giggl|chuckl|snicker|cackle/i;
const SORTS = new Set(['climax', 'time', 'duration']);
const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));
const round2 = (x) => Math.round(x * 100) / 100;
const dayOf = (t) => (typeof t === 'string' && /^\d{4}-\d{2}-\d{2}/.test(t) ? t.slice(0, 10) : null);

export function parseDateParam(raw, field, isEnd) {
  if (raw === null || raw === undefined || raw === '') return null;
  const s = String(raw).trim();
  if (DATE_ONLY.test(s)) {
    const ms = Date.parse(`${s}T${isEnd ? '23:59:59.999Z' : '00:00:00.000Z'}`);
    if (!Number.isFinite(ms)) throw new Refusal({ field, fix: `${field} is a date (YYYY-MM-DD) or ISO timestamp.` });
    return { raw: s, dayOnly: true, day: s, ms };
  }
  const ms = Date.parse(s);
  if (!Number.isFinite(ms)) throw new Refusal({ field, fix: `${field} is a date (YYYY-MM-DD) or ISO timestamp.` });
  return { raw: new Date(ms).toISOString(), dayOnly: false, day: dayOf(s), ms };
}

export function parseBoolParam(raw, field) {
  if (raw === null || raw === undefined || raw === '') return null;
  const s = String(raw).trim().toLowerCase();
  if (s === 'true' || s === '1') return true;
  if (s === 'false' || s === '0') return false;
  throw new Refusal({ field, fix: `${field} is true or false.` });
}

export function parseMomentsQuery(q) {
  const allowed = new Set(['project', 'from', 'to', 'max_s', 'in_film', 'sort', 'limit', 'asset']);
  for (const k of q.keys()) {
    if (!allowed.has(k)) throw new Refusal({ field: k, fix: `unknown query parameter ${JSON.stringify(k)} on moments.` });
  }
  const from = parseDateParam(q.get('from'), 'from', false);
  const to = parseDateParam(q.get('to'), 'to', true);
  if (from && to && from.ms > to.ms) throw new Refusal({ field: 'from', fix: 'from must be on or before to.' });
  let maxS = null;
  const rawMax = q.get('max_s');
  if (rawMax !== null && rawMax !== '') {
    const n = Number(rawMax);
    if (!Number.isFinite(n) || n <= 0 || n > 36000) throw new Refusal({ field: 'max_s', fix: 'max_s must be a positive number of seconds.' });
    maxS = n;
  }
  const inFilm = parseBoolParam(q.get('in_film'), 'in_film');
  const sort = (q.get('sort') || 'climax').trim();
  if (!SORTS.has(sort)) throw new Refusal({ field: 'sort', fix: `sort is one of ${[...SORTS].join(', ')}.` });
  let limit = 50;
  const rawLim = q.get('limit');
  if (rawLim !== null && rawLim !== '') {
    if (!/^\d{1,4}$/.test(rawLim) || Number(rawLim) < 1) throw new Refusal({ field: 'limit', fix: 'limit is a whole number from 1 to 200.' });
    limit = Math.min(200, Number(rawLim));
  }
  const asset = q.get('asset') ? String(q.get('asset')).trim() : null;
  if (asset && !/^a[0-9a-f]{16}$/.test(asset)) throw new Refusal({ field: 'asset', fix: 'asset is an asset id like a0123456789abcdef.' });
  return { from, to, maxS, inFilm, sort, limit, asset };
}

// Collect all playable leaf scenes in film order under `top`.
function playableLeaves(top) {
  const out = [];
  const walk = (n) => {
    if (n.plays === 'pick') { out.push(n); return; }
    if (n.children.length) { for (const c of n.children) walk(c); return; }
    if (n.segs.length) out.push(n);
  };
  walk(top);
  return out;
}

// Merge sorted [in_s, out_s] intervals into disjoint union intervals.
export function mergeIntervals(ranges) {
  if (!ranges.length) return [];
  const sorted = [...ranges].filter(([a, b]) => Number.isFinite(a) && Number.isFinite(b) && b > a).sort((x, y) => x[0] - y[0] || x[1] - y[1]);
  if (!sorted.length) return [];
  const out = [[round6(sorted[0][0]), round6(sorted[0][1])]];
  for (let i = 1; i < sorted.length; i++) {
    const [a, b] = sorted[i];
    const prev = out[out.length - 1];
    if (a <= prev[1] + 1e-6) prev[1] = round6(Math.max(prev[1], b));
    else out.push([round6(a), round6(b)]);
  }
  return out;
}

const filmUsesCache = new WeakMap();
const shownFnIds = new WeakMap();
let nextShownFnId = 1;
const shownFnKey = (fn) => {
  if (typeof fn !== 'function') return 'none';
  let id = shownFnIds.get(fn);
  if (!id) { id = nextShownFnId++; shownFnIds.set(fn, id); }
  return String(id);
};

// Map each canonical asset id (and its fcp.file aliases) to the uses played by the current film:
// Map<assetId, { uses: Array<{ scene, version, in_s, out_s, at_s }>, ranges: [[in_s, out_s]], s: number }>
export function filmUsesByAsset(store, project, reader = OWNER_READER) {
  const head = store.head?.()?.hash ?? null;
  const visKey = reader?.owner
    ? `${project}\0owner`
    : `${project}\0agent\0${reader?.seen?.(project, 'P') ? '1' : '0'}\0${shownFnKey(reader?.shown)}`;
  if (head) {
    let entry = filmUsesCache.get(store);
    if (!entry || entry.head !== head) {
      entry = { head, byKey: new Map() };
      filmUsesCache.set(store, entry);
    }
    const cached = entry.byKey.get(visKey);
    if (cached) return cached;
  }
  const ctx = createProjectContext(store, project, reader);
  const film = filmForReader(ctx);
  const leaves = playableLeaves(film.root);
  const byAsset = new Map();
  const isOwner = !!reader.owner;
  const opsCounter = { count: 0 };
  let cursor = ZERO;

  const pushUse = (assetId, use) => {
    if (!assetId) return;
    let entry = byAsset.get(assetId);
    if (!entry) { entry = { uses: [], rawRanges: [] }; byAsset.set(assetId, entry); }
    entry.uses.push(use);
    if (use.in_s !== null && use.out_s !== null && use.out_s > use.in_s) entry.rawRanges.push([use.in_s, use.out_s]);
  };

  for (const n of leaves) {
    const startAt = n.film_in ?? cursor;
    const expanded = expandSegments(ctx, film, n.segs, { startAt, scene: n.id, opsCounter });
    const version = n.pick?.version?.branch ?? null;
    for (const it of expanded.items) {
      if (it.enabled === false || it.kind === 'gap' || it.kind === 'transition') continue;
      if (!isOwner && it.held) continue;
      const inS = it.sourceIn !== null ? round6(it.sourceIn.toNumber()) : 0;
      const outS = it.sourceOut !== null ? round6(it.sourceOut.toNumber()) : round6(it.duration.toNumber());
      const atS = round6(it.at.toNumber());
      const use = { scene: n.id, version, in_s: inS, out_s: outS, at_s: atS };
      const targets = new Set([it.asset, it.libAsset].filter(Boolean));
      for (const t of targets) {
        for (const alias of ctx.aliasesOf(t)) pushUse(alias, use);
      }
    }
    for (const tr of expanded.audioTracks) {
      if (!isOwner && tr.held) continue;
      const inS = tr.sourceIn !== null ? round6(tr.sourceIn.toNumber()) : 0;
      const outS = tr.sourceOut !== null ? round6(tr.sourceOut.toNumber()) : round6(tr.end.sub(tr.at).toNumber());
      const atS = round6(tr.at.toNumber());
      const use = { scene: n.id, version, in_s: inS, out_s: outS, at_s: atS };
      const targets = new Set([tr.asset, tr.libAsset].filter(Boolean));
      for (const t of targets) {
        for (const alias of ctx.aliasesOf(t)) pushUse(alias, use);
      }
    }
    cursor = startAt.add(expanded.duration);
  }

  const out = new Map();
  for (const [assetId, entry] of byAsset) {
    // Deduplicate identical uses (e.g. from audio+video of same clip at same film time).
    const seen = new Set();
    const uses = [];
    for (const u of entry.uses) {
      const k = `${u.scene}\0${u.version ?? ''}\0${u.in_s}\0${u.out_s}\0${u.at_s}`;
      if (seen.has(k)) continue;
      seen.add(k);
      uses.push(u);
    }
    uses.sort((a, b) => a.at_s - b.at_s || a.in_s - b.in_s);
    const ranges = mergeIntervals(entry.rawRanges);
    const s = round6(uses.reduce((acc, u) => acc + Math.max(0, (u.out_s ?? 0) - (u.in_s ?? 0)), 0));
    out.set(assetId, { s, ranges, uses });
  }
  if (head) filmUsesCache.get(store)?.byKey.set(visKey, out);
  return out;
}

// Compute latest observations of selected names for all assets in a project in one SQL pass.
function latestObsByAsset(db, project, names) {
  const rows = db.prepare(`SELECT id, asset, run, name, in_s, out_s, value FROM observations
    WHERE project = ? AND asset IS NOT NULL AND name IN (${names.map(() => '?').join(',')}) ORDER BY event DESC`).all(project, ...names);
  const topRun = new Map();
  const grouped = new Map();
  for (const r of rows) {
    const k = `${r.asset}\u0000${r.name}`;
    const runNum = Number(String(r.run).slice(1));
    const cur = topRun.get(k);
    if (cur === undefined) topRun.set(k, runNum);
    else if (runNum !== cur) continue;
    let map = grouped.get(r.asset);
    if (!map) { map = new Map(); grouped.set(r.asset, map); }
    let arr = map.get(r.name);
    if (!arr) { arr = []; map.set(r.name, arr); }
    let value;
    try { value = JSON.parse(r.value); } catch { value = null; }
    arr.push({ id: r.id, asset: r.asset, run: r.run, name: r.name, in_s: r.in_s, out_s: r.out_s, value });
  }
  return grouped;
}

function scoreWindow(a, b, sigs) {
  const dur = b - a;
  if (dur <= 0) return null;
  const parts = [];

  // 1. Motion energy (motion.ydif or segment fallback): up to 25 points.
  let mPeak = null;
  let mSum = 0;
  let mCount = 0;
  if (sigs.motion) {
    const { times = [], values = [] } = sigs.motion;
    for (let i = 0; i < values.length; i++) {
      const t = times[i] ?? 0;
      if (t < a || t > b) continue;
      const v = Number(values[i]);
      if (!Number.isFinite(v)) continue;
      if (mPeak === null || v > mPeak) mPeak = v;
      mSum += v;
      mCount++;
    }
  }
  const mMean = mCount ? mSum / mCount : sigs.segMotion;
  if (mPeak === null && mMean !== null) mPeak = mMean;
  let motionPts = 0;
  if (mPeak !== null && mMean !== null) {
    const eff = 0.6 * mPeak + 0.4 * mMean;
    motionPts = clamp((eff / 10) * 25, 0, 25);
    if (eff >= 3.5) parts.push({ label: 'high motion', pts: motionPts });
    else if (eff >= 1.5) parts.push({ label: 'motion', pts: motionPts });
  }

  // 2. Sound energy (loudness.momentary or segment fallback): up to 25 points.
  let lPeak = null;
  let lSum = 0;
  let lCount = 0;
  if (sigs.loud) {
    const { t0 = 0, step = 0.05, values = [] } = sigs.loud;
    const i0 = Math.max(0, Math.floor((a - t0) / step));
    const i1 = Math.min(values.length - 1, Math.ceil((b - t0) / step));
    for (let i = i0; i <= i1; i++) {
      const v = Number(values[i]);
      if (!Number.isFinite(v) || v <= -120) continue;
      if (lPeak === null || v > lPeak) lPeak = v;
      lSum += v;
      lCount++;
    }
  }
  const lMean = lCount ? lSum / lCount : sigs.segLoud;
  if (lPeak === null && lMean !== null) lPeak = lMean;
  let loudPts = 0;
  if (lPeak !== null && lMean !== null) {
    const eff = 0.6 * lPeak + 0.4 * lMean;
    loudPts = clamp(((eff + 40) / 34) * 25, 0, 25);
    if (eff >= -22) parts.push({ label: 'sound energy', pts: loudPts });
  }

  // 3. Laughter / excitement audio cues (sound.windows): up to 20 points.
  let exciteBest = 0;
  let exciteLabel = null;
  let soundSpeechMax = 0;
  for (const w of sigs.soundWindows) {
    const wt = Number(w.t);
    const wd = Number(w.d) > 0 ? Number(w.d) : 1;
    if (!Number.isFinite(wt) || wt + wd <= a || wt >= b) continue;
    if (Number(w.speech) > soundSpeechMax) soundSpeechMax = Number(w.speech);
    for (const pair of w.top ?? []) {
      const lbl = String(pair[0] ?? '');
      const conf = Number(pair[1] ?? 0);
      if (conf >= 0.35 && EXCITE_RE.test(lbl) && conf > exciteBest) {
        exciteBest = conf;
        exciteLabel = LAUGH_RE.test(lbl) ? 'laughter' : lbl.replace(/_/g, ' ');
      }
    }
  }
  let excitePts = 0;
  if (exciteBest > 0) {
    excitePts = clamp(exciteBest * 22, 0, 20);
    parts.push({ label: exciteLabel, pts: excitePts });
  }

  // 4. Faces / people + aesthetics (vision.frames): up to 15 points.
  let maxFaces = 0;
  let maxPeople = 0;
  let maxAes = 0;
  for (const f of sigs.visionFrames) {
    const ft = Number(f.t);
    if (!Number.isFinite(ft) || ft + 1 <= a || ft > b) continue;
    if (Number(f.faces) > maxFaces) maxFaces = Number(f.faces);
    if (Number(f.people) > maxPeople) maxPeople = Number(f.people);
    if (Number.isFinite(f.aesthetics) && f.aesthetics > maxAes) maxAes = f.aesthetics;
  }
  const aesBonus = maxAes > 0 ? clamp(maxAes * 3, 0, 3) : 0;
  let visionPts = 0;
  if (maxFaces > 0) {
    visionPts = clamp(8 + maxFaces * 3 + aesBonus, 0, 15);
    parts.push({ label: 'faces', pts: visionPts });
  } else if (maxPeople > 0) {
    visionPts = clamp(5 + maxPeople * 2 + aesBonus, 0, 10);
    parts.push({ label: 'people', pts: visionPts });
  }

  // 5. Spoken line (speech.text presence, or sound/segment speech): up to 15 points.
  const hasLine = sigs.speechRanges.some(([sa, sb]) => sa < b && sb > a);
  let speechPts = 0;
  if (hasLine) {
    speechPts = 15;
    parts.push({ label: 'line said', pts: speechPts });
  } else if (soundSpeechMax >= 0.5 || (sigs.segSpeech ?? 0) >= 0.5) {
    speechPts = clamp(Math.max(soundSpeechMax, sigs.segSpeech ?? 0) * 12, 0, 12);
    parts.push({ label: 'line said', pts: speechPts });
  }

  // 6. Verified range facts (payoff/peak bonus, incomplete-payoff penalty, dead_range penalty).
  let factDelta = 0;
  const payoffs = sigs.payoffs ?? [];
  const dead = sigs.dead ?? [];
  if (payoffs.length) {
    const covered = payoffs.find((pf) => pf.from_s >= a - 0.15 && pf.to_s <= b + 0.15);
    if (covered) {
      factDelta += 15;
      parts.push({ label: covered.label ? `payoff: ${covered.label}` : 'verified payoff', pts: 15 });
    } else if (payoffs.some((pf) => pf.from_s < b + 1.5 && pf.to_s > b + 0.08 && pf.to_s <= b + 4.0)) {
      factDelta -= 12;
    }
  }
  if (dead.length && dead.some((d) => d.from_s < b - 1e-4 && d.to_s > a + 1e-4)) {
    factDelta -= 40;
  }

  const total = round2(clamp(motionPts + loudPts + excitePts + visionPts + speechPts + factDelta, 0, 100));
  parts.sort((x, y) => y.pts - x.pts || x.label.localeCompare(y.label));
  return { score: total, why: parts.map((p) => p.label) };
}

// Find the highest-energy sub-window of length <= maxS inside [a, b].
function peakSubWindow(a, b, maxS, sigs) {
  const len = Math.min(maxS, b - a);
  if (b - a <= maxS + 1e-6) return [a, b];
  const step = Math.max(0.5, Math.min(1, len / 3));
  let best = [a, round6(a + len)];
  let bestScore = -1;
  for (let s = a; s <= b - len + 1e-6; s += step) {
    const e = Math.min(b, s + len);
    const r = scoreWindow(s, e, sigs);
    if (r && r.score > bestScore) { bestScore = r.score; best = [round6(s), round6(e)]; }
  }
  return best;
}

export function rankMoments(store, project, opts = {}, reader = OWNER_READER) {
  checkProjectId(project, 'project');
  const isOwner = !!reader.owner;
  const scope = !isOwner && typeof reader.lane === 'string' ? scopeOf(store, reader.lane) : null;
  if (scope && scope.project !== project) {
    throw new Refusal({ field: 'project', fix: `your work is in project ${scope.project}: read moments inside that project.` }, 403);
  }
  store.needProject(project);

  const db = store.db;
  const { from = null, to = null, maxS = null, inFilm = null, sort = 'climax', limit = 50, asset: onlyAsset = null } = opts;
  const firstPath = store.assetFirstPaths(project);
  const assets = store.listAssets(project).filter((a) => {
    if (a.type === 'sequence' || a.type === 'image') return false;
    if (onlyAsset && a.id !== onlyAsset) return false;
    const p = firstPath.get(a.id) ?? '';
    return !p.startsWith('fcp://');
  });

  const obsMap = latestObsByAsset(db, project, [
    'segment.moment', 'motion.ydif', 'loudness.momentary', 'sound.windows', 'vision.frames', 'speech.text', 'meta.taken',
  ]);
  const muted = mutedBy(store);
  const ctx = createProjectContext(store, project, reader);
  const filmUses = filmUsesByAsset(store, project, reader);
  const guidanceByAsset = activeGuidanceFactsByAsset(db, project, {
    canSee: (cls) => isOwner || (cls !== 'N' && (cls === 'D' ? reader.seen?.(project, 'D') !== false : !!reader.seen?.(project, 'P'))),
    isHeld: (assetId, fa, fb) => !isOwner && (ctx.mergedHoldOf(assetId) === true || (Array.isArray(ctx.mergedHoldOf(assetId)) && overlaps(fa, fb, ctx.mergedHoldOf(assetId)))),
    includeCrossProject: true,
  });

  const dateMatches = (takenStr) => {
    if (!from && !to) return true;
    if (!takenStr) return false;
    const day = dayOf(takenStr);
    const ms = Date.parse(takenStr);
    if (from) {
      if (from.dayOnly && day) { if (day < from.day) return false; }
      else if (!Number.isFinite(ms) || ms < from.ms) return false;
    }
    if (to) {
      if (to.dayOnly && day) { if (day > to.day) return false; }
      else if (!Number.isFinite(ms) || ms > to.ms) return false;
    }
    return true;
  };

  let heldCount = 0;
  const all = [];

  for (const a of assets) {
    const hold = ctx.mergedHoldOf(a.id);
    if (hold === true) { heldCount++; continue; }
    const map = obsMap.get(a.id);
    const takenObs = map?.get('meta.taken')?.[0]?.value ?? null;
    const takenTime = takenObs?.time ?? takenObs?.day ?? a.taken ?? a.created ?? null;
    const takenDay = takenObs?.day ?? dayOf(takenTime);
    if (!dateMatches(takenTime ?? takenDay)) continue;

    const motionObs = map?.get('motion.ydif')?.[0] ?? null;
    const loudObs = map?.get('loudness.momentary')?.[0] ?? null;
    const soundObs = map?.get('sound.windows')?.[0] ?? null;
    const visionObs = map?.get('vision.frames')?.[0] ?? null;
    const speechObs = map?.get('speech.text') ?? [];
    const segObs = map?.get('segment.moment') ?? [];

    const motion = motionObs ? underHold({ name: 'motion.ydif', value: motionObs.value }, hold)?.value ?? null : null;
    const loud = loudObs ? underHold({ name: 'loudness.momentary', value: loudObs.value }, hold)?.value ?? null : null;
    const soundWindows = soundObs ? (underHold({ name: 'sound.windows', value: soundObs.value }, hold)?.value?.windows ?? []) : [];
    const visionFrames = visionObs ? (underHold({ name: 'vision.frames', value: visionObs.value }, hold)?.value?.frames ?? []) : [];
    const speechRanges = [];
    for (const s of speechObs) {
      if (s.in_s === null || s.out_s === null) continue;
      if (heardHeld(hold, muted(s.run))) continue;
      if (Array.isArray(hold) && overlaps(...heardRange('speech.text', s.in_s, s.out_s), hold)) continue;
      speechRanges.push([s.in_s, s.out_s]);
    }

    const guidance = guidanceByAsset.get(a.id) ?? { dead: [], payoffs: [] };
    const deadRanges = guidance.dead;
    const payoffRanges = guidance.payoffs;
    const baseSigs = { motion, loud, soundWindows, visionFrames, speechRanges, segMotion: null, segLoud: null, segSpeech: null, dead: deadRanges, payoffs: payoffRanges };
    const candidates = [];
    const clipDur = Number(a.duration) || 0;

    // Subtract verified dead ranges from a candidate interval, keeping clean pieces >= 0.5 s.
    const cleanPieces = (inS, outS) => {
      let pieces = [[inS, outS]];
      for (const d of deadRanges) {
        const next = [];
        for (const [pa, pb] of pieces) {
          if (d.to_s <= pa + 1e-4 || d.from_s >= pb - 1e-4) { next.push([pa, pb]); continue; }
          if (d.from_s - pa >= 0.5) next.push([pa, round6(d.from_s)]);
          if (pb - d.to_s >= 0.5) next.push([round6(d.to_s), pb]);
        }
        pieces = next;
      }
      return pieces;
    };

    const extendForPayoff = (inS, outS) => {
      let end = outS;
      for (const pf of payoffRanges) {
        if (pf.from_s <= end + 1.5 && pf.to_s > end + 0.08 && pf.to_s <= end + 4.0) {
          const want = round6(Math.min(clipDur > 0 ? clipDur : pf.to_s + 0.1, pf.to_s + 0.1));
          if (maxS !== null && want - inS > maxS + 1e-6) continue;
          if (Array.isArray(hold) && overlaps(inS, want, hold)) continue;
          if (deadRanges.some((d) => d.from_s < want - 1e-4 && d.to_s > inS + 1e-4)) continue;
          if (want > end) end = want;
        }
      }
      return end;
    };

    if (segObs.length) {
      for (const seg of segObs) {
        if (seg.in_s === null || seg.out_s === null || seg.out_s <= seg.in_s) continue;
        if (Array.isArray(hold) && overlaps(seg.in_s, seg.out_s, hold)) { heldCount++; continue; }
        const sigs = {
          ...baseSigs,
          segMotion: typeof seg.value?.motion === 'number' ? seg.value.motion : null,
          segLoud: typeof seg.value?.loudness === 'number' ? seg.value.loudness : null,
          segSpeech: typeof seg.value?.speech === 'number' ? seg.value.speech : null,
        };
        for (const [pa, pb] of cleanPieces(round6(seg.in_s), round6(seg.out_s))) {
          const extB = extendForPayoff(pa, pb);
          if (maxS !== null && extB - pa > maxS + 1e-6) {
            const [wa, wb] = peakSubWindow(pa, extB, maxS, sigs);
            if (!Array.isArray(hold) || !overlaps(wa, wb, hold)) candidates.push({ in_s: wa, out_s: wb, sigs });
          } else {
            candidates.push({ in_s: pa, out_s: extB, sigs });
          }
        }
      }
    } else if (motion || loud || soundWindows.length || visionFrames.length || speechRanges.length || payoffRanges.length) {
      const dur = Number(a.duration) || Math.max(
        motion?.times?.at(-1) ?? 0,
        soundWindows.length ? Math.max(...soundWindows.map((w) => (Number(w.t) || 0) + (Number(w.d) || 1))) : 0,
        visionFrames.length ? Math.max(...visionFrames.map((f) => (Number(f.t) || 0) + 1)) : 0,
        speechRanges.length ? Math.max(...speechRanges.map(([, e]) => e)) : 0,
        payoffRanges.length ? Math.max(...payoffRanges.map((pf) => pf.to_s)) : 0,
      );
      if (dur > 0) {
        const winLen = Math.min(dur, maxS ?? Math.min(dur, 6));
        const step = Math.max(1, winLen / 2);
        for (let s = 0; s < dur; s += step) {
          const e = Math.min(dur, s + winLen);
          if (e - s < 0.5) continue;
          if (Array.isArray(hold) && overlaps(s, e, hold)) { heldCount++; continue; }
          for (const [pa, pb] of cleanPieces(round6(s), round6(e))) {
            candidates.push({ in_s: pa, out_s: extendForPayoff(pa, pb), sigs: baseSigs });
          }
          if (e >= dur) break;
        }
      }
    }

    // Ensure every verified payoff range also produces a direct candidate window if not already covered.
    for (const pf of payoffRanges) {
      const pfIn = round6(Math.max(0, pf.from_s - 0.5));
      const pfOut = round6(clipDur > 0 ? Math.min(clipDur, Math.max(pf.to_s + 0.15, pfIn + 1.0)) : Math.max(pf.to_s + 0.15, pfIn + 1.0));
      if (pfOut - pfIn < 0.5) continue;
      if (maxS !== null && pfOut - pfIn > maxS + 1e-6) continue;
      if (Array.isArray(hold) && overlaps(pfIn, pfOut, hold)) continue;
      if (deadRanges.some((d) => d.from_s < pfOut - 1e-4 && d.to_s > pfIn + 1e-4)) continue;
      const already = candidates.some((c) => pf.from_s >= c.in_s - 0.15 && pf.to_s <= c.out_s + 0.15);
      if (!already) candidates.push({ in_s: pfIn, out_s: pfOut, sigs: baseSigs });
    }

    const usedRanges = filmUses.get(a.id)?.ranges ?? [];
    const scored = [];
    for (const c of candidates) {
      if (maxS !== null && c.out_s - c.in_s > maxS + 1e-6) continue;
      if (!isOwner && !reader.shown({ asset: a.id, in_s: c.in_s, out_s: c.out_s })) { heldCount++; continue; }
      const used = usedRanges.some(([ua, ub]) => c.in_s < ub - 1e-6 && c.out_s > ua + 1e-6);
      if (inFilm !== null && used !== inFilm) continue;
      const r = scoreWindow(c.in_s, c.out_s, c.sigs);
      if (!r) continue;
      scored.push({
        asset: a.id,
        in_s: c.in_s,
        out_s: c.out_s,
        duration_s: round6(c.out_s - c.in_s),
        score: r.score,
        why: r.why,
        taken: takenDay ?? null,
        in_film: used,
        _takenSort: takenTime ?? takenDay ?? '9999',
      });
    }

    scored.sort((x, y) => y.score - x.score || x.in_s - y.in_s);
    const kept = [];
    for (const m of scored) {
      const dup = kept.some((k) => {
        const ov = Math.min(k.out_s, m.out_s) - Math.max(k.in_s, m.in_s);
        return ov > 0 && ov / Math.min(k.duration_s, m.duration_s) > 0.5;
      });
      if (!dup) kept.push(m);
    }
    all.push(...kept);
  }

  if (sort === 'climax') {
    all.sort((x, y) => y.score - x.score || y.why.length - x.why.length || x.asset.localeCompare(y.asset) || x.in_s - y.in_s);
  } else if (sort === 'time') {
    all.sort((x, y) => String(x._takenSort).localeCompare(String(y._takenSort)) || x.asset.localeCompare(y.asset) || x.in_s - y.in_s);
  } else {
    all.sort((x, y) => x.duration_s - y.duration_s || y.score - x.score || x.asset.localeCompare(y.asset));
  }

  const total = all.length;
  const moments = all.slice(0, limit).map(({ _takenSort, ...rest }) => rest);
  return {
    project,
    sort,
    in_film: inFilm,
    from: from?.raw ?? null,
    to: to?.raw ?? null,
    max_s: maxS,
    total,
    held: heldCount,
    moments,
    line: `${moments.length} of ${total} moment${total === 1 ? '' : 's'} ranked by ${sort}.`,
  };
}

export function createMoments({ store }) {
  return {
    route(p, q) {
      if (p !== '/api/board/moments') return undefined;
      const project = q.get('project');
      checkProjectId(project, 'project');
      return rankMoments(store, project, parseMomentsQuery(q), OWNER_READER);
    },
  };
}
