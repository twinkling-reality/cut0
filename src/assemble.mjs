// Beat-locked rough-cut assembly: pairs a project's ranked climax moments with a song's measured
// beats, downbeats, marks (drop/lift/accent/stop), and sections, optionally adopting shot pacing
//
//   read("cut0://assemble/<project>/<song>[?...]")
import { Refusal, checkProjectId } from './refusal.mjs';
import { ASSET_ID, round6 } from './records.mjs';
import { underHold, overlaps, heardRange, heardHeld, mutedBy, spansOutside } from './holds.mjs';
import { scopeOf } from './scene-work.mjs';
import { rankMoments, parseDateParam, parseBoolParam } from './moments.mjs';
import { projectReferences } from './reference-metrics.mjs';
import { createProjectContext } from './timeline-expand.mjs';

const OWNER_READER = Object.freeze({ owner: true, seen: () => true, shown: () => true });
const MIN_SLOT_S = 0.5;
const MAX_LIMIT = 120;
const DUP_MARGIN_S = 0.05;
const HERO_MARK_PRIORITY = { drop: 4, lift: 3, accent: 2 };
const FAST_SECTION_RE = /drop|chorus|climax|peak|hook|build/i;
const SLOW_SECTION_RE = /intro|outro|verse|calm|bridge|break/i;

const round2 = (x) => Math.round(x * 100) / 100;
const round3 = (x) => Math.round(x * 1000) / 1000;
const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));

function parseNumParam(raw, field, { min, max, allowZero = false }) {
  if (raw === null || raw === undefined || raw === '') return null;
  const n = Number(raw);
  const badMin = allowZero ? n < min : n <= min;
  if (!Number.isFinite(n) || badMin || n > max) {
    throw new Refusal({ field, fix: `${field} must be a number between ${min} and ${max}.` });
  }
  return n;
}

export function parseAssembleQuery(q, { requireSong = true } = {}) {
  const allowed = new Set([
    'project', 'song', 'from', 'to', 'reference', 'max_s', 'in_film',
    'target_shot_s', 'start_s', 'end_s', 'limit',
  ]);
  for (const k of q.keys()) {
    if (!allowed.has(k)) throw new Refusal({ field: k, fix: `unknown query parameter ${JSON.stringify(k)} on assemble.` });
  }
  const song = q.get('song') ? String(q.get('song')).trim() : null;
  if (requireSong && (!song || !ASSET_ID.test(song))) {
    throw new Refusal({ field: 'song', fix: 'song is an asset id like a0123456789abcdef.' });
  }
  if (song && !ASSET_ID.test(song)) {
    throw new Refusal({ field: 'song', fix: 'song is an asset id like a0123456789abcdef.' });
  }
  const reference = q.get('reference') ? String(q.get('reference')).trim() : null;
  if (reference && !ASSET_ID.test(reference)) {
    throw new Refusal({ field: 'reference', fix: 'reference is an asset id like a0123456789abcdef.' });
  }
  const from = parseDateParam(q.get('from'), 'from', false);
  const to = parseDateParam(q.get('to'), 'to', true);
  if (from && to && from.ms > to.ms) throw new Refusal({ field: 'from', fix: 'from must be on or before to.' });
  const maxS = parseNumParam(q.get('max_s'), 'max_s', { min: 0.4, max: 3600 });
  const targetShotS = parseNumParam(q.get('target_shot_s'), 'target_shot_s', { min: 0.4, max: 30 });
  const startS = parseNumParam(q.get('start_s'), 'start_s', { min: 0, max: 36000, allowZero: true });
  const endS = parseNumParam(q.get('end_s'), 'end_s', { min: 0, max: 36000 });
  if (startS !== null && endS !== null && endS <= startS) {
    throw new Refusal({ field: 'end_s', fix: 'end_s must be greater than start_s.' });
  }
  const inFilm = parseBoolParam(q.get('in_film'), 'in_film');
  let limit = 32;
  const rawLim = q.get('limit');
  if (rawLim !== null && rawLim !== '') {
    if (!/^\d{1,3}$/.test(rawLim) || Number(rawLim) < 1) {
      throw new Refusal({ field: 'limit', fix: `limit is a whole number from 1 to ${MAX_LIMIT}.` });
    }
    limit = Math.min(MAX_LIMIT, Number(rawLim));
  }
  return { song, from, to, reference, maxS, inFilm, targetShotS, startS, endS, limit };
}

function readSongMusic(store, project, songId, songAsset, songHold) {
  const db = store.db;
  const muted = mutedBy(store);
  const rows = db.prepare(
    "SELECT id, run, name, in_s, out_s, value FROM observations WHERE project = ? AND asset = ? AND name IN ('music.beats', 'music.tempo', 'music.mark', 'music.section') ORDER BY CAST(substr(run, 2) AS INTEGER) DESC, event DESC",
  ).all(project, songId);

  const byName = new Map();
  for (const r of rows) {
    if (!byName.has(r.name)) byName.set(r.name, { run: r.run, list: [] });
    const entry = byName.get(r.name);
    if (r.run !== entry.run) continue;
    let value;
    try { value = JSON.parse(r.value); } catch { continue; }
    entry.list.push({ id: r.id, run: r.run, name: r.name, in_s: r.in_s, out_s: r.out_s, value });
  }

  let bpm = null;
  let beats = [];
  let downbeats = [];

  const beatsObs = byName.get('music.beats')?.list?.[0] ?? null;
  if (beatsObs) {
    const filtered = underHold({ name: 'music.beats', run: beatsObs.run, value: beatsObs.value }, songHold, muted);
    const v = filtered?.value ?? null;
    if (v) {
      beats = (Array.isArray(v.beats) ? v.beats : []).filter((t) => typeof t === 'number' && Number.isFinite(t) && t >= 0).sort((a, b) => a - b);
      downbeats = (Array.isArray(v.downbeats) ? v.downbeats : []).filter((t) => typeof t === 'number' && Number.isFinite(t) && t >= 0).sort((a, b) => a - b);
      const rawBpm = Number(v.bpm ?? v.tempo);
      if (Number.isFinite(rawBpm) && rawBpm > 20 && rawBpm < 300) bpm = rawBpm;
    }
  }

  if (bpm === null) {
    const tempoObs = byName.get('music.tempo')?.list?.[0] ?? null;
    if (tempoObs) {
      const filtered = underHold({ name: 'music.tempo', run: tempoObs.run, value: tempoObs.value }, songHold, muted);
      const rawBpm = Number(filtered?.value?.bpm ?? filtered?.value?.tempo);
      if (Number.isFinite(rawBpm) && rawBpm > 20 && rawBpm < 300) bpm = rawBpm;
    }
  }

  if (bpm === null && beats.length >= 2) {
    const deltas = [];
    for (let i = 1; i < beats.length; i++) {
      const d = beats[i] - beats[i - 1];
      if (d > 0.15 && d < 3) deltas.push(d);
    }
    if (deltas.length) {
      deltas.sort((a, b) => a - b);
      const med = deltas[deltas.length >> 1];
      if (med > 0) bpm = round2(60 / med);
    }
  }

  const marks = [];
  for (const o of byName.get('music.mark')?.list ?? []) {
    if (o.in_s === null || o.in_s === undefined) continue;
    if (Array.isArray(songHold)) {
      if (heardHeld(songHold, muted(o.run))) continue;
      if (overlaps(...heardRange('music.mark', o.in_s, o.out_s ?? o.in_s), songHold)) continue;
    }
    const kind = String(o.value?.kind ?? '').toLowerCase();
    if (!['drop', 'lift', 'accent', 'stop'].includes(kind)) continue;
    marks.push({
      t: round6(o.in_s),
      kind,
      strength: typeof o.value?.strength === 'number' ? o.value.strength : (typeof o.value?.confidence === 'number' ? o.value.confidence : 1),
    });
  }
  marks.sort((a, b) => a.t - b.t);

  const sections = [];
  for (const o of byName.get('music.section')?.list ?? []) {
    if (o.in_s === null || o.out_s === null || o.out_s <= o.in_s) continue;
    if (Array.isArray(songHold)) {
      if (heardHeld(songHold, muted(o.run))) continue;
      if (overlaps(...heardRange('music.section', o.in_s, o.out_s), songHold)) continue;
    }
    const label = typeof o.value?.label === 'string' && o.value.label.trim()
      ? o.value.label.trim()
      : (o.value?.n ? `Section ${o.value.n}` : 'Section');
    sections.push({ start: round6(o.in_s), end: round6(o.out_s), label, level_db: typeof o.value?.level_db === 'number' ? o.value.level_db : null });
  }
  sections.sort((a, b) => a.start - b.start);

  const beatStep = bpm ? 60 / bpm : (beats.length >= 2 ? (beats[beats.length - 1] - beats[0]) / (beats.length - 1) : 0.5);
  const rawDur = Number(songAsset?.duration);
  const inferredEnd = Number.isFinite(rawDur) && rawDur > 0
    ? rawDur
    : (beats.length ? beats[beats.length - 1] + beatStep : (sections.length ? sections[sections.length - 1].end : 0));

  return { bpm, beats, downbeats, marks, sections, beatStep, duration: inferredEnd };
}

function resolvePacing(store, project, { targetShotS, reference, beatStep, reader }) {
  if (targetShotS !== null && targetShotS !== undefined) {
    return { target_shot_s: round2(targetShotS), source: 'explicit', reference: null };
  }
  try {
    const refOut = projectReferences(store, project, { asset: reference || null, reader });
    const measured = (refOut.references ?? []).find((r) => typeof r.shots?.avg_shot_s === 'number' && r.shots.avg_shot_s >= 0.4);
    if (measured) {
      return {
        target_shot_s: round2(clamp(measured.shots.avg_shot_s, 0.5, 15)),
        source: 'reference',
        reference: measured.asset,
      };
    }
  } catch (err) {
    if (reference) throw err;
  }
  const fallback = clamp((beatStep || 0.5) * 4, 1.2, 4.0);
  return { target_shot_s: round2(fallback), source: 'beats', reference: null };
}

function sectionAt(sections, t) {
  for (const s of sections) if (t >= s.start - 1e-6 && t < s.end - 1e-6) return s;
  return null;
}

function planBeatSlots({ beats, downbeats, marks, sections, startS, endS, targetShotS, limit, songHold }) {
  const downbeatSet = downbeats.filter((t) => t >= startS - 1e-6 && t <= endS + 1e-6);
  const isDownbeat = (t) => downbeatSet.some((d) => Math.abs(d - t) <= 0.08);
  const inHold = (a, b) => Array.isArray(songHold) && overlaps(a, b, songHold);

  const windowBeats = beats.filter((t) => t >= startS - 1e-6 && t <= endS + 1e-6);
  const windowMarks = marks.filter((m) => m.t >= startS + MIN_SLOT_S - 1e-6 && m.t <= endS - MIN_SLOT_S + 1e-6);
  const heroMarks = windowMarks.filter((m) => HERO_MARK_PRIORITY[m.kind] !== undefined);

  // Build candidate cut timestamps: every beat/downbeat plus every hero mark inside [startS, endS].
  const markAt = (t) => heroMarks.find((m) => Math.abs(m.t - t) <= 0.15) ?? null;

  // Determine cut points sequentially so every hero mark is hit cleanly and regular spacing follows targetShotS.
  const cuts = [{ t: round6(startS), aligned_to: markAt(startS)?.kind ?? (isDownbeat(startS) ? 'downbeat' : 'start'), mark: markAt(startS) }];

  const addCut = (t, alignedTo, mark = null) => {
    const prev = cuts[cuts.length - 1];
    if (t - prev.t < MIN_SLOT_S - 1e-6) return false;
    if (endS - t < MIN_SLOT_S - 1e-6 && Math.abs(endS - t) > 1e-4) return false;
    cuts.push({ t: round6(t), aligned_to: alignedTo, mark });
    return true;
  };

  // Walk between mandatory anchors (hero marks + endS), filling intermediate cuts on beats/downbeats.
  const anchors = [];
  for (const m of heroMarks) {
    if (anchors.length && m.t - anchors[anchors.length - 1].t < MIN_SLOT_S) {
      if ((HERO_MARK_PRIORITY[m.kind] ?? 0) > (HERO_MARK_PRIORITY[anchors[anchors.length - 1].kind] ?? 0)) {
        anchors[anchors.length - 1] = m;
      }
    } else {
      anchors.push(m);
    }
  }

  const fillSpan = (fromT, toT, endAnchor) => {
    let cur = fromT;
    while (cuts.length < limit) {
      const rem = toT - cur;
      if (rem <= 0) break;
      const sec = sectionAt(sections, cur);
      let localTarget = targetShotS;
      if (sec) {
        if (FAST_SECTION_RE.test(sec.label)) localTarget = Math.max(MIN_SLOT_S, targetShotS * 0.75);
        else if (SLOW_SECTION_RE.test(sec.label)) localTarget = targetShotS * 1.2;
      }
      // If remaining span to the next anchor is close to or smaller than 1.45x localTarget, jump cleanly to the anchor.
      if (rem <= localTarget * 1.45) break;
      const ideal = cur + localTarget;
      const maxT = toT - MIN_SLOT_S;
      const minT = cur + MIN_SLOT_S;
      const candidates = windowBeats.filter((b) => b >= minT - 1e-6 && b <= maxT + 1e-6);
      if (!candidates.length) break;
      let best = candidates[0];
      let bestScore = Infinity;
      for (const b of candidates) {
        const dist = Math.abs(b - ideal) - (isDownbeat(b) ? 0.12 : 0);
        if (dist < bestScore) { bestScore = dist; best = b; }
      }
      if (!addCut(best, isDownbeat(best) ? 'downbeat' : 'beat', null)) break;
      cur = best;
    }
    if (endAnchor && cuts.length < limit) {
      addCut(endAnchor.t, endAnchor.kind, endAnchor);
    }
  };

  for (const a of anchors) {
    if (cuts.length >= limit) break;
    fillSpan(cuts[cuts.length - 1].t, a.t, a);
  }
  if (cuts.length < limit) {
    fillSpan(cuts[cuts.length - 1].t, endS, null);
  }

  // Close the final slot cleanly at endS (or nearest beat <= endS if within limit).
  const slots = [];
  for (let i = 0; i < cuts.length; i++) {
    const a = cuts[i];
    const nextT = i + 1 < cuts.length ? cuts[i + 1].t : round6(endS);
    const dur = round6(nextT - a.t);
    if (dur < MIN_SLOT_S - 1e-6) continue;
    if (inHold(a.t, nextT)) continue;
    const priority = a.mark ? (HERO_MARK_PRIORITY[a.mark.kind] ?? 0) : (a.aligned_to === 'downbeat' ? 1 : 0);
    const sec = sectionAt(sections, a.t);
    slots.push({
      index: slots.length,
      song_in_s: a.t,
      song_out_s: nextT,
      duration_s: dur,
      aligned_to: a.aligned_to,
      priority,
      section: sec?.label ?? null,
    });
    if (slots.length >= limit) break;
  }
  return slots;
}

function fitMomentToDuration(moment, durationS, assetDur, hold, usedRanges) {
  const maxDur = Number.isFinite(assetDur) && assetDur > 0 ? assetDur : Math.max(moment.out_s, durationS);
  if (maxDur < durationS - 1e-6) return null;
  const center = (moment.in_s + moment.out_s) / 2;
  const tryRange = (rawIn) => {
    const fitIn = round6(clamp(rawIn, 0, Math.max(0, maxDur - durationS)));
    const fitOut = round6(fitIn + durationS);
    if (fitOut > maxDur + 1e-6) return null;
    if (Array.isArray(hold) && overlaps(fitIn, fitOut, hold)) return null;
    if (usedRanges.some(([ua, ub]) => fitIn < ub + DUP_MARGIN_S && fitOut > ua - DUP_MARGIN_S)) return null;
    return [fitIn, fitOut];
  };
  return tryRange(center - durationS / 2)
    ?? tryRange(moment.in_s)
    ?? tryRange(moment.out_s - durationS);
}

export function assembleBeatFit(store, project, opts = {}, reader = OWNER_READER) {
  checkProjectId(project, 'project');
  const isOwner = !!reader.owner;
  const scope = !isOwner && typeof reader.lane === 'string' ? scopeOf(store, reader.lane) : null;
  if (scope && scope.project !== project) {
    throw new Refusal({ field: 'project', fix: `your work is in project ${scope.project}: assemble inside that project.` }, 403);
  }
  store.needProject(project);

  const {
    song,
    from = null,
    to = null,
    reference = null,
    maxS = null,
    inFilm = null,
    targetShotS = null,
    startS: rawStart = null,
    endS: rawEnd = null,
    limit = 32,
  } = opts;

  if (typeof song !== 'string' || !ASSET_ID.test(song)) {
    throw new Refusal({ field: 'song', fix: 'song is an asset id like a0123456789abcdef.' });
  }
  const songAsset = store.getAsset(song);
  if (!songAsset || !store.inProject(project, song)) {
    throw new Refusal({ field: 'song', fix: `no asset ${song} in project ${project}.` }, 404);
  }
  const ctx = createProjectContext(store, project, reader);
  const songHold = ctx.mergedHoldOf(song);
  if (songHold === true || (!isOwner && !reader.shown({ asset: song }))) {
    throw new Refusal({ field: 'song', fix: `song ${song} is held by the owner; it cannot be used.` }, 403);
  }

  const music = readSongMusic(store, project, song, songAsset, songHold);
  const startS = rawStart ?? 0;
  const endS = rawEnd !== null && rawEnd !== undefined
    ? Math.min(rawEnd, music.duration > 0 ? music.duration : rawEnd)
    : music.duration;

  if (!Number.isFinite(endS) || endS - startS < MIN_SLOT_S) {
    throw new Refusal({ field: 'song', fix: `song ${song} has no usable beat window between ${startS} s and ${endS} s.` });
  }

  let beats = music.beats;
  if (beats.length < 2) {
    if (music.bpm && music.bpm > 0) {
      const step = 60 / music.bpm;
      beats = [];
      for (let t = startS; t <= endS + 1e-6; t += step) beats.push(round6(t));
    } else {
      throw new Refusal({ field: 'song', fix: `song ${song} has no music.beats analysis yet; analyze the song before assembling.` });
    }
  }

  const pacing = resolvePacing(store, project, { targetShotS, reference, beatStep: music.beatStep, reader });
  const slots = planBeatSlots({
    beats,
    downbeats: music.downbeats,
    marks: music.marks,
    sections: music.sections,
    startS,
    endS,
    targetShotS: pacing.target_shot_s,
    limit,
    songHold,
  });

  if (!slots.length) {
    throw new Refusal({ field: 'song', fix: `no unheld beat slots fit between ${startS} s and ${endS} s for song ${song}.` });
  }

  // Pull ranked candidate moments (already strictly hold-, Class P-, and scope-filtered).
  const ranked = rankMoments(store, project, { from, to, maxS, inFilm, sort: 'climax', limit: 200 }, reader);

  // Load camera labels and asset metadata for candidate video clips in one bulk query.
  const db = store.db;
  const cameraMap = new Map();
  for (const r of db.prepare("SELECT asset, value FROM observations WHERE project = ? AND name = 'meta.camera' AND asset IS NOT NULL ORDER BY event DESC").all(project)) {
    if (cameraMap.has(r.asset)) continue;
    try {
      const v = JSON.parse(r.value);
      const cam = [v?.make, v?.model].filter(Boolean).join(' ').trim();
      if (cam) cameraMap.set(r.asset, cam);
    } catch { /* ignore */ }
  }

  const assetCache = new Map();
  const getVideoAsset = (id) => {
    if (!assetCache.has(id)) assetCache.set(id, store.getAsset(id));
    return assetCache.get(id);
  };

  const candidates = ranked.moments.filter((m) => {
    const a = getVideoAsset(m.asset);
    return a && a.type === 'video' && a.id !== song;
  }).map((m) => {
    const a = getVideoAsset(m.asset);
    return {
      ...m,
      asset_duration: Number(a?.duration) || null,
      camera: cameraMap.get(m.asset) ?? null,
      hold: ctx.mergedHoldOf(m.asset),
    };
  });

  // Assign slots in priority order so drops/lifts/accents receive the strongest climax moments first.
  const order = [...slots].sort((a, b) => b.priority - a.priority || a.index - b.index);
  const assigned = new Array(slots.length).fill(null);
  const usedByAsset = new Map();

  for (const slot of order) {
    const prevAssigned = slot.index > 0 ? assigned[slot.index - 1] : null;
    const nextAssigned = slot.index + 1 < slots.length ? assigned[slot.index + 1] : null;
    const isHeroHandover = slot.priority >= 2;

    let bestPick = null;
    let bestUtility = -Infinity;

    for (const c of candidates) {
      if (c.hold === true) continue;
      // Avoid immediate back-to-back reuse of the exact same clip (prevents adjacent_same_moment).
      if (prevAssigned && prevAssigned.asset === c.asset) continue;
      if (nextAssigned && nextAssigned.asset === c.asset) continue;

      const used = usedByAsset.get(c.asset) ?? [];
      const fitted = fitMomentToDuration(c, slot.duration_s, c.asset_duration, c.hold, used);
      if (!fitted) continue;
      const [fitIn, fitOut] = fitted;
      if (!isOwner && !reader.shown({ asset: c.asset, in_s: fitIn, out_s: fitOut })) continue;

      let utility = c.score;
      if (!isHeroHandover && c.camera) {
        if (prevAssigned?.camera && prevAssigned.camera === c.camera) utility += 0.35;
        else if (prevAssigned?.camera && prevAssigned.camera !== c.camera) utility -= 0.25;
        if (nextAssigned?.camera && nextAssigned.camera === c.camera) utility += 0.2;
      }
      if (utility > bestUtility) {
        bestUtility = utility;
        bestPick = { candidate: c, fitIn, fitOut };
      }
    }

    if (bestPick) {
      const { candidate: c, fitIn, fitOut } = bestPick;
      if (!usedByAsset.has(c.asset)) usedByAsset.set(c.asset, []);
      usedByAsset.get(c.asset).push([fitIn, fitOut]);
      assigned[slot.index] = {
        slot,
        asset: c.asset,
        in_s: fitIn,
        out_s: fitOut,
        duration_s: slot.duration_s,
        moment_score: c.score,
        why: c.why,
        camera: c.camera,
        taken: c.taken,
        in_film: c.in_film,
      };
    }
  }

  const shots = [];
  const spine = [];
  const markers = [];
  let cursor = 0;
  let dropsHit = 0;
  let liftsHit = 0;
  let accentsHit = 0;
  let beatAligned = 0;
  let cameraSwitches = 0;
  let prevCam = null;

  for (const item of assigned) {
    if (!item) continue;
    const atS = round6(cursor);
    const { slot } = item;
    if (slot.aligned_to === 'drop') dropsHit++;
    else if (slot.aligned_to === 'lift') liftsHit++;
    else if (slot.aligned_to === 'accent') accentsHit++;
    if (slot.aligned_to !== 'start') beatAligned++;
    const cameraChanged = !!(prevCam && item.camera && item.camera !== prevCam);
    if (cameraChanged) cameraSwitches++;
    if (item.camera) prevCam = item.camera;

    if (cameraChanged && slot.priority < 2 && spine.length > 0) {
      spine.push({ kind: 'transition', name: 'Cross Dissolve', duration: 0.25 });
    }

    const label = slot.priority >= 2
      ? `${slot.aligned_to} (${item.moment_score})`
      : (slot.section ? `${slot.section} #${shots.length + 1}` : `Shot ${shots.length + 1}`);

    shots.push({
      index: shots.length,
      at_s: atS,
      song_at_s: slot.song_in_s,
      duration_s: item.duration_s,
      asset: item.asset,
      in_s: item.in_s,
      out_s: item.out_s,
      aligned_to: slot.aligned_to,
      section: slot.section,
      camera: item.camera,
      moment_score: item.moment_score,
      why: item.why,
      taken: item.taken,
      in_film: item.in_film,
    });

    spine.push({
      kind: 'clip',
      asset: item.asset,
      in: item.in_s,
      out: item.out_s,
      label,
    });

    if (slot.priority >= 2) {
      markers.push({
        at_s: atS,
        value: `${slot.aligned_to} hit (${item.asset})`,
        kind: 'standard',
      });
    }
    cursor = round6(cursor + item.duration_s);
  }

  const totalS = round6(cursor);
  const unfilledSlots = slots.length - shots.length;

  const connected = [];
  if (totalS > 0) {
    const songWindowEnd = round6(Math.min(startS + totalS, music.duration > 0 ? music.duration : startS + totalS));
    const unheldSpans = spansOutside([[startS, songWindowEnd]], songHold);
    for (let i = 0; i < unheldSpans.length; i++) {
      const [sa, sb] = unheldSpans[i];
      if (sb - sa < 0.1) continue;
      const atS = round6(Math.max(0, sa - startS));
      if (atS >= totalS - 1e-6) continue;
      const clippedOut = round6(Math.min(sb, sa + (totalS - atS)));
      if (clippedOut - sa < 0.1) continue;
      const isLast = i === unheldSpans.length - 1;
      connected.push({
        lane: -1,
        at_s: atS,
        asset: song,
        in: round6(sa),
        out: clippedOut,
        role: 'music',
        ...(isLast && clippedOut - sa >= 2 ? { fade_out_s: round2(Math.min(1.5, (clippedOut - sa) * 0.15)) } : {}),
      });
    }
  }

  const avgShotS = shots.length ? round2(totalS / shots.length) : 0;
  const cutCount = Math.max(0, shots.length - 1);
  const beatAlignedShare = cutCount > 0 ? round3(Math.min(1, beatAligned / cutCount)) : (shots.length ? 1 : 0);

  return {
    project,
    song: {
      asset: song,
      bpm: music.bpm,
      start_s: round6(startS),
      end_s: round6(endS),
      beats_used: beats.filter((t) => t >= startS - 1e-6 && t <= endS + 1e-6).length,
      marks_found: music.marks.filter((m) => m.t >= startS - 1e-6 && m.t <= endS + 1e-6).length,
    },
    pacing,
    summary: {
      shot_count: shots.length,
      total_s: totalS,
      avg_shot_s: avgShotS,
      drops_hit: dropsHit,
      lifts_hit: liftsHit,
      accents_hit: accentsHit,
      beat_aligned_share: beatAlignedShare,
      camera_switches: cameraSwitches,
      unfilled_slots: unfilledSlots,
    },
    shots,
    cut_list: {
      spine,
      connected,
      markers,
    },
    line: `Assembled ${shots.length} beat-locked shot${shots.length === 1 ? '' : 's'} (${round2(totalS)} s, avg ${avgShotS} s, ${dropsHit} drop${dropsHit === 1 ? '' : 's'} hit) to ${song}.`,
  };
}

export function createAssemble({ store }) {
  return {
    route(p, q) {
      if (p !== '/api/board/assemble') return undefined;
      const project = q.get('project');
      checkProjectId(project, 'project');
      const opts = parseAssembleQuery(q, { requireSong: true });
      return assembleBeatFit(store, project, opts, OWNER_READER);
    },
  };
}
