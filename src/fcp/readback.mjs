// Read back what Final Cut Pro actually stored (strictly from copies of project data,
// never opening or writing the live library!) and compare frames, speeds, and audio levels
// against what was written (edit table / branch version / FCPXML).
//
//   GET /api/board/readback?project=<id>[&version=<ref>&sequence=<aid>]   owner board read
//   read("cut0://readback/<project>[/<version>]")                         agent door read
import { Refusal, checkProjectId } from '../refusal.mjs';
import { onlyTakes } from '../addresses.mjs';
import { round6 } from '../records.mjs';
import { scopeOf } from '../scene-work.mjs';
import { createProjectContext, filmForReader, resolveRef } from '../compare.mjs';
import { shotsOfVersion } from '../shots.mjs';
import { Store as FcpLibraryCopyStore } from './reader.mjs';
import { FILM } from '../scenes.mjs';
import { frameRate } from '../scene-tree.mjs';
import { fpsOfRate } from '../frame-rate.mjs';
import { readerKey } from '../reader-key.mjs';
import { forgettable } from '../newest.mjs';

const OWNER_READER = Object.freeze({ owner: true, seen: () => true, shown: () => true });
const readbackCache = forgettable();

// Compare two ordered lists of shot descriptors: intended vs actual (stored in FCP copy).
// Catches even 1-frame anchor drift, speed/conform mismatches, and audio level mismatches!
// `fps`: the rate to count frames at when a shot gives seconds only (the version's, else the
// project's); with none, a pair without frames on both sides is not checked for drift.
export function compareIntendedVsStored(intended, stored, { fps = null, levelToleranceDb = 0.5 } = {}) {
  const rate = Number(fps) > 0 ? Number(fps) : null;
  const framesOf = (given, sec) => (given !== undefined && given !== null ? Number(given) : (rate ? Math.round(sec * rate) : null));
  const frameDrifts = [];
  const speedMismatches = [];
  const levelMismatches = [];
  const missingInFcp = [];
  const extraInFcp = [];

  const n = Math.min(intended.length, stored.length);
  for (let i = 0; i < n; i++) {
    const exp = intended[i];
    const act = stored[i];

    // 1. Frame placement & anchor drift check (catches 1-frame early/late anchor fix bugs!)
    const expInF = framesOf(exp.film_in_frame, exp.film_in_s ?? 0);
    const actInF = framesOf(act.film_in_frame, act.film_in_s ?? 0);
    const expDurF = framesOf(exp.film_frames, (exp.film_out_s ?? 0) - (exp.film_in_s ?? 0));
    const actDurF = framesOf(act.film_frames, (act.film_out_s ?? 0) - (act.film_in_s ?? 0));
    const framed = [expInF, actInF, expDurF, actDurF].every((x) => x !== null && Number.isFinite(x));

    if (framed && (expInF !== actInF || expDurF !== actDurF)) {
      frameDrifts.push({
        index: i + 1,
        row: exp.row ?? String(i + 1),
        intended_in_frame: expInF,
        stored_in_frame: actInF,
        delta_in_frames: actInF - expInF,
        intended_frames: expDurF,
        stored_frames: actDurF,
        delta_frames: actDurF - expDurF,
        sentence: `Shot ${i + 1} landed ${actInF - expInF > 0 ? `${actInF - expInF} frame(s) late` : actInF - expInF < 0 ? `${Math.abs(actInF - expInF)} frame(s) early` : `with ${actDurF - expDurF} frame length difference`} in Final Cut.`,
      });
    }

    // 2. Speed / rate conform check
    const expSpd = Number(exp.speed ?? 100);
    const actSpd = Number(act.speed ?? 100);
    if (Math.abs(expSpd - actSpd) > 0.25) {
      speedMismatches.push({
        index: i + 1,
        row: exp.row ?? String(i + 1),
        intended_speed: expSpd,
        stored_speed: actSpd,
        sentence: `Shot ${i + 1} speed stored as ${actSpd}% instead of ${expSpd}%.`,
      });
    }

    // 3. Audio level check
    if (typeof exp.level_db === 'number' && typeof act.level_db === 'number') {
      if (Math.abs(exp.level_db - act.level_db) > levelToleranceDb) {
        levelMismatches.push({
          index: i + 1,
          row: exp.row ?? String(i + 1),
          intended_db: round6(exp.level_db),
          stored_db: round6(act.level_db),
          delta_db: round6(act.level_db - exp.level_db),
          sentence: `Shot ${i + 1} volume stored at ${round6(act.level_db)} dB instead of ${round6(exp.level_db)} dB.`,
        });
      }
    }
  }

  for (let i = n; i < intended.length; i++) {
    missingInFcp.push({ index: i + 1, row: intended[i].row ?? String(i + 1), clip: intended[i].clip ?? null });
  }
  for (let i = n; i < stored.length; i++) {
    extraInFcp.push({ index: i + 1, row: stored[i].row ?? String(i + 1), clip: stored[i].clip ?? null });
  }

  const discrepancies = frameDrifts.length + speedMismatches.length + levelMismatches.length + missingInFcp.length + extraInFcp.length;
  const totalCompared = Math.max(intended.length, stored.length);
  const cleanCount = Math.max(0, totalCompared - discrepancies);
  const matchPct = totalCompared > 0 ? Math.round((cleanCount / totalCompared) * 1000) / 10 : 100;

  return {
    ok: discrepancies === 0,
    copies_only: true,
    total_intended: intended.length,
    total_stored: stored.length,
    total_compared: totalCompared,
    match_pct: matchPct,
    discrepancy_count: discrepancies,
    frame_drifts: frameDrifts,
    speed_mismatches: speedMismatches,
    level_mismatches: levelMismatches,
    missing_in_fcp: missingInFcp,
    extra_in_fcp: extraInFcp,
  };
}

// Safely read a copied CurrentVersion.fcpevent (enforces Store safety: rejects ~/Movies, mode=ro&immutable=1).
export function verifyLibraryCopyPathSafe(copyFilePath) {
  const st = new FcpLibraryCopyStore(copyFilePath);
  const qc = st.quickCheck;
  st.close?.();
  return { safe_copy: true, quick_check: qc };
}

export function parseReadbackQuery(q) {
  onlyTakes(q, 'readback');
  return {
    version: q.get('version') ? String(q.get('version')).trim() : null,
    sequence: q.get('sequence') ? String(q.get('sequence')).trim() : null,
  };
}

function loadStoredFcpData(store, project, seqId, fps) {
  // Read already-ingested copy-read FCP observations (fcp.placement, fcp.volume) for seqId.
  const rows = store.db.prepare(`
    SELECT name, in_s, out_s, value FROM observations
    WHERE project = ? AND asset = ? AND name IN ('fcp.placement', 'fcp.volume')
    ORDER BY event DESC
  `).all(project, seqId);
  const placements = [];
  const volByItem = new Map();
  for (const r of rows) {
    let val = null;
    try { val = JSON.parse(r.value); } catch { continue; }
    if (r.name === 'fcp.volume' && val?.item) {
      if (!volByItem.has(val.item) && typeof val.amount === 'number') volByItem.set(val.item, val.amount);
    } else if (r.name === 'fcp.placement' && val) {
      placements.push({ in_s: Number(r.in_s ?? val.at_s ?? 0), out_s: Number(r.out_s ?? val.end_s ?? 0), val });
    }
  }
  placements.sort((a, b) => a.in_s - b.in_s);
  return placements.map((p, idx) => ({
    row: p.val.item ?? String(idx + 1),
    clip: p.val.asset ?? p.val.clip ?? null,
    film_in_s: round6(p.in_s),
    film_out_s: round6(p.out_s),
    film_in_frame: fps ? Math.round(p.in_s * fps) : null,
    film_frames: fps ? Math.round(Math.max(0, p.out_s - p.in_s) * fps) : null,
    speed: typeof p.val.speed === 'number' ? p.val.speed : 100,
    level_db: volByItem.get(p.val.item) ?? null,
  }));
}

export function readbackProjectVersion(store, project, opts = {}, reader = OWNER_READER) {
  checkProjectId(project, 'project');
  const isOwner = !!reader.owner;
  const scope = !isOwner && typeof reader.lane === 'string' ? scopeOf(store, reader.lane) : null;
  if (scope && scope.project !== project) {
    throw new Refusal({ field: 'project', fix: `your work is in project ${scope.project}: read readback inside that project.` }, 403);
  }
  store.needProject(project);

  const versionRef = opts.version || FILM;
  const seqRef = opts.sequence || null;
  const head = store.head?.()?.hash ?? null;
  const cacheKey = `${project}\0${versionRef}\0${seqRef ?? ''}\0${readerKey(reader, project)}`;
  if (head) {
    let entry = readbackCache.get(store);
    if (!entry || entry.head !== head) {
      entry = { head, byKey: new Map() };
      readbackCache.set(store, entry);
    }
    const hit = entry.byKey.get(cacheKey);
    if (hit) return hit;
  }

  const intendedShots = shotsOfVersion(store, project, versionRef, { limit: 2000, cut: true }, reader);
  if (!intendedShots.shots.length && shotsOfVersion(store, project, versionRef, { limit: 1 }, reader).from_file) {
    throw new Refusal({ field: 'version', fix: `cut0 has no cut of ${intendedShots.version} to hold against Final Cut: it lacks a piece of it, or the lengths in its file do not fit. Read cut0://shots/${project}/${intendedShots.version} for which.` }, 409);
  }
  let storedSeq = seqRef;
  if (!storedSeq && /^b\d+$/.test(versionRef)) {
    const b = store.getBranch(versionRef);
    storedSeq = b?.sequence ?? null;
  }
  if (!storedSeq && /^a[0-9a-f]{16}$/.test(versionRef)) {
    storedSeq = versionRef;
  }
  // The version's rate, else the project's (as shotsOfVersion takes it), else the stored Final Cut
  // project's own; never a fixed rate.
  const seqRate = storedSeq ? frameRate(store.getAsset(storedSeq)) : null;
  const fps = fpsOfRate(intendedShots.rate) ?? (seqRate ? seqRate.toNumber() : null);
  const frameAt = (sec) => (fps ? Math.round(sec * fps) : null);

  let storedList = [];
  if (storedSeq) {
    storedList = loadStoredFcpData(store, project, storedSeq, fps);
    if (!storedList.length) {
      // Fallback: expand the stored FCP sequence directly from ingested fcp copy data
      try {
        const ctx = createProjectContext(store, project, reader);
        const film = filmForReader(ctx);
        const res = resolveRef(ctx, film, storedSeq, 'sequence');
        storedList = (res.items ?? [])
          .filter((it) => it.enabled !== false && it.kind !== 'gap' && it.kind !== 'transition')
          .map((it, idx) => ({
            row: it.item ?? String(idx + 1),
            clip: it.asset ?? it.libAsset ?? null,
            film_in_s: round6(it.at.toNumber()),
            film_out_s: round6(it.end.toNumber()),
            film_in_frame: frameAt(it.at.toNumber()),
            film_frames: frameAt(it.duration.toNumber()),
            speed: typeof it.speed === 'number' ? it.speed : 100,
            level_db: typeof it.volumeDb === 'number' ? it.volumeDb : null,
          }));
      } catch { /* sequence not found */ }
    }
  } else {
    // Compare whole film against itself (baseline when no separate target FCP sequence passed)
    storedList = intendedShots.shots.map((s) => ({
      row: s.row,
      clip: s.clip,
      film_in_s: s.film_in_s,
      film_out_s: s.film_out_s,
      film_in_frame: s.film_in_frame,
      film_frames: s.film_frames,
      speed: 100,
      level_db: null,
    }));
  }

  const cmp = compareIntendedVsStored(intendedShots.shots, storedList, { fps });
  const out = {
    project,
    version: versionRef,
    stored_sequence: storedSeq,
    fps,
    ...cmp,
    line: `FCP readback for ${versionRef}: ${cmp.match_pct}% match across ${cmp.total_compared} shots (${cmp.frame_drifts.length} frame drift, ${cmp.speed_mismatches.length} speed, ${cmp.level_mismatches.length} level).`,
  };
  if (head) readbackCache.get(store)?.byKey.set(cacheKey, out);
  return out;
}

export function createReadbackViews({ store }) {
  return {
    route(p, q) {
      if (p !== '/api/board/readback') return undefined;
      const project = q.get('project');
      checkProjectId(project, 'project');
      return readbackProjectVersion(store, project, parseReadbackQuery(q), OWNER_READER);
    },
  };
}
