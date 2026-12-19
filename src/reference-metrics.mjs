// Measured reference video metrics and numeric comparison against an owner's cut or version.
// Computes shot lengths (from motion.ydif cut detection), beat-cut share (against music.beats),
// song/audio changes (from music.mark, music.section, sound.windows, and loudness.momentary),
// and opening/ending pacing and loudness profiles.
//
//   GET /api/board/references?project=<id>[&asset=<aid>][&version=<ref>]   owner board read
//   read("cut0://references/<project>[?asset=<aid>&version=<ref>]")        agent door read
import { Refusal, checkProjectId } from './refusal.mjs';
import { ASSET_ID, round6 } from './records.mjs';
import { underHold, mutedBy } from './holds.mjs';
import { scopeOf } from './scene-work.mjs';
import { createProjectContext, filmForReader, expandSegments, resolveRef } from './compare.mjs';
import { FILM } from './scenes.mjs';
import { ZERO } from './scene-tree.mjs';
import { readerKey } from './reader-key.mjs';
import { forgettable } from './newest.mjs';

const OWNER_READER = Object.freeze({ owner: true, seen: () => true, shown: () => true });
const MUSIC_LABEL_RE = /music|singing|song|guitar|piano|drum|percussion|synth|orchestra|band|melody|beat/i;
const MIN_SHOT_S = 0.25;
const BEAT_TOL_S = 0.12;

const round2 = (x) => (Number.isFinite(x) ? Math.round(x * 100) / 100 : null);
const round3 = (x) => (Number.isFinite(x) ? Math.round(x * 1000) / 1000 : null);

function percentile(sorted, p) {
  if (!sorted.length) return null;
  if (sorted.length === 1) return sorted[0];
  const idx = (sorted.length - 1) * p;
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (idx - lo);
}

function medianOf(arr) {
  if (!arr.length) return 0;
  const s = [...arr].sort((a, b) => a - b);
  const mid = s.length >> 1;
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

function meanLoudness(loud, a, b) {
  if (!loud || !Array.isArray(loud.values) || !loud.values.length) return null;
  const t0 = Number(loud.t0 ?? 0);
  const step = Number(loud.step ?? 0.05);
  if (!Number.isFinite(step) || step <= 0) return null;
  const i0 = Math.max(0, Math.floor((a - t0) / step));
  const i1 = Math.min(loud.values.length - 1, Math.ceil((b - t0) / step));
  let sum = 0;
  let n = 0;
  for (let i = i0; i <= i1; i++) {
    const v = Number(loud.values[i]);
    if (Number.isFinite(v) && v > -120) { sum += v; n++; }
  }
  return n > 0 ? round2(sum / n) : null;
}

function windowShares(soundWindows, a, b) {
  if (!Array.isArray(soundWindows) || !soundWindows.length) return { music_share: null, speech_share: null };
  let total = 0;
  let musicHits = 0;
  let speechHits = 0;
  for (const w of soundWindows) {
    const wt = Number(w.t);
    const wd = Number(w.d) > 0 ? Number(w.d) : 1;
    if (!Number.isFinite(wt) || wt + wd <= a || wt >= b) continue;
    total++;
    const hasMusic = (w.top ?? []).some(([lbl, score]) => MUSIC_LABEL_RE.test(String(lbl ?? '')) && Number(score) >= 0.25);
    if (hasMusic) musicHits++;
    if (Number(w.speech) >= 0.3) speechHits++;
  }
  if (!total) return { music_share: null, speech_share: null };
  return { music_share: round3(musicHits / total), speech_share: round3(speechHits / total) };
}

function summarizeShots(lengths, cuts, durationS) {
  const clean = lengths.filter((x) => Number.isFinite(x) && x > 0.05).map((x) => round3(x));
  const sorted = [...clean].sort((a, b) => a - b);
  const total = clean.reduce((acc, v) => acc + v, 0);
  const dur = durationS > 0 ? durationS : total;
  return {
    shot_count: clean.length,
    cuts: cuts.map((t) => round3(t)),
    shot_lengths_s: clean.slice(0, 2000),
    avg_shot_s: clean.length ? round2(total / clean.length) : null,
    median_shot_s: sorted.length ? round2(percentile(sorted, 0.5)) : null,
    min_shot_s: sorted.length ? round2(sorted[0]) : null,
    max_shot_s: sorted.length ? round2(sorted[sorted.length - 1]) : null,
    p10_shot_s: sorted.length ? round2(percentile(sorted, 0.1)) : null,
    p90_shot_s: sorted.length ? round2(percentile(sorted, 0.9)) : null,
    cuts_per_min: dur > 0 ? round2((cuts.length / dur) * 60) : 0,
  };
}

// Detect hard visual shot cuts from motion.ydif (frame-to-frame luma difference).
export function detectShotCuts(ydif, durationS) {
  const times = Array.isArray(ydif?.times) ? ydif.times : [];
  const values = Array.isArray(ydif?.values) ? ydif.values : [];
  const n = Math.min(times.length, values.length);
  const dur = Number.isFinite(durationS) && durationS > 0
    ? durationS
    : (n > 0 ? Number(times[n - 1]) || 0 : 0);
  if (n < 3 || dur <= 0) {
    const lengths = dur > 0 ? [dur] : [];
    return {
      ...summarizeShots(lengths, [], dur),
      boundaries: dur > 0 ? [0, round3(dur)] : [],
    };
  }
  const cuts = [];
  let lastCut = -MIN_SHOT_S;
  const radius = 6;
  for (let i = 1; i < n; i++) {
    const t = Number(times[i]);
    const v = Number(values[i]);
    if (!Number.isFinite(t) || !Number.isFinite(v)) continue;
    if (t <= 0.1 || t >= dur - 0.1) continue;
    if (t - lastCut < MIN_SHOT_S) continue;
    const prev = Number(values[i - 1] ?? 0);
    const next = i + 1 < n ? Number(values[i + 1] ?? 0) : 0;
    if (v < prev || v < next) continue;
    const neighbors = [];
    for (let k = Math.max(0, i - radius); k <= Math.min(n - 1, i + radius); k++) {
      if (k === i) continue;
      const nv = Number(values[k]);
      if (Number.isFinite(nv)) neighbors.push(nv);
    }
    const base = medianOf(neighbors);
    const thresh = Math.max(12, base * 3.0 + 4.0);
    if (v >= thresh) {
      cuts.push(round3(t));
      lastCut = t;
    }
  }
  const boundaries = [0, ...cuts, round3(dur)];
  const lengths = [];
  for (let i = 0; i + 1 < boundaries.length; i++) {
    const len = boundaries[i + 1] - boundaries[i];
    if (len > 0.05) lengths.push(len);
  }
  return {
    ...summarizeShots(lengths, cuts, dur),
    boundaries,
  };
}

// Compute share of interior cuts landing within toleranceS of a beat.
export function measureBeatCutShare(cuts, beats, toleranceS = BEAT_TOL_S) {
  const cleanBeats = (Array.isArray(beats) ? beats : []).filter((b) => Number.isFinite(b)).sort((a, b) => a - b);
  const cleanCuts = (Array.isArray(cuts) ? cuts : []).filter((c) => Number.isFinite(c));
  if (!cleanBeats.length || !cleanCuts.length) {
    return {
      beat_cut_share: null,
      beat_aligned_cuts: 0,
      interior_cuts: cleanCuts.length,
      beat_count: cleanBeats.length,
      tolerance_s: toleranceS,
    };
  }
  let aligned = 0;
  for (const c of cleanCuts) {
    let lo = 0;
    let hi = cleanBeats.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (cleanBeats[mid] < c) lo = mid + 1;
      else hi = mid;
    }
    const d1 = Math.abs(cleanBeats[lo] - c);
    const d0 = lo > 0 ? Math.abs(cleanBeats[lo - 1] - c) : Infinity;
    if (Math.min(d0, d1) <= toleranceS) aligned++;
  }
  return {
    beat_cut_share: round3(aligned / cleanCuts.length),
    beat_aligned_cuts: aligned,
    interior_cuts: cleanCuts.length,
    beat_count: cleanBeats.length,
    tolerance_s: toleranceS,
  };
}

function measureSongChanges({ marks = [], sections = [], soundWindows = [], loudness = null }) {
  const events = [];
  const counts = { hard_cuts: 0, dip_fades: 0, silence_gaps: 0, stops: 0, drops: 0, lifts: 0, music_transitions: 0 };

  for (const m of marks) {
    const kind = m.value?.kind;
    if (!kind || !['stop', 'silence', 'drop', 'lift', 'accent'].includes(kind)) continue;
    const atS = round3(m.about?.in_s ?? 0);
    const endS = round3(m.about?.out_s ?? atS);
    events.push({
      at_s: atS,
      end_s: endS,
      kind,
      strength: typeof m.value?.strength === 'number' ? round3(m.value.strength) : null,
      source: 'music.mark',
    });
    if (kind === 'stop' || kind === 'silence') counts.stops++;
    else if (kind === 'drop') counts.drops++;
    else if (kind === 'lift') counts.lifts++;
  }

  // Classify section boundaries using loudness dip detection around the change point.
  const sortedSections = [...sections]
    .filter((s) => s.about?.in_s !== null && s.about?.out_s !== null)
    .sort((a, b) => a.about.in_s - b.about.in_s);
  for (let i = 1; i < sortedSections.length; i++) {
    const atS = round3(sortedSections[i].about.in_s);
    const before = meanLoudness(loudness, Math.max(0, atS - 2.0), Math.max(0, atS - 0.5));
    const atEdge = meanLoudness(loudness, Math.max(0, atS - 0.4), atS + 0.4);
    const after = meanLoudness(loudness, atS + 0.5, atS + 2.0);
    let style = 'hard_cut';
    if (atEdge !== null && atEdge <= -45) style = 'silence_gap';
    else if (atEdge !== null && before !== null && after !== null && Math.min(before, after) - atEdge >= 8) style = 'dip_fade';
    if (style === 'hard_cut') counts.hard_cuts++;
    else if (style === 'dip_fade') counts.dip_fades++;
    else counts.silence_gaps++;
    events.push({
      at_s: atS,
      end_s: atS,
      kind: `section_${style}`,
      style,
      source: 'music.section',
    });
  }

  // Track music-in / music-out transitions from sound.windows.
  if (Array.isArray(soundWindows) && soundWindows.length >= 2) {
    let prevMusic = null;
    let lastTrans = -2;
    for (const w of soundWindows) {
      const wt = Number(w.t);
      if (!Number.isFinite(wt)) continue;
      const hasMusic = (w.top ?? []).some(([lbl, score]) => MUSIC_LABEL_RE.test(String(lbl ?? '')) && Number(score) >= 0.25);
      if (prevMusic !== null && hasMusic !== prevMusic && wt - lastTrans >= 1.5) {
        counts.music_transitions++;
        events.push({
          at_s: round3(wt),
          end_s: round3(wt),
          kind: hasMusic ? 'music_in' : 'music_out',
          source: 'sound.windows',
        });
        lastTrans = wt;
      }
      prevMusic = hasMusic;
    }
  }

  events.sort((a, b) => a.at_s - b.at_s);
  const styleTotal = counts.hard_cuts + counts.dip_fades + counts.silence_gaps;
  let dominantStyle = null;
  if (styleTotal > 0) {
    if (counts.hard_cuts >= counts.dip_fades && counts.hard_cuts >= counts.silence_gaps) dominantStyle = 'hard_cut';
    else if (counts.dip_fades >= counts.silence_gaps) dominantStyle = 'dip_fade';
    else dominantStyle = 'silence_gap';
  }
  return {
    song_changes: events.slice(0, 200),
    song_change_summary: {
      total: events.length,
      ...counts,
      dominant_style: dominantStyle,
    },
  };
}

function measureOpenAndEnd({ boundaries, durationS, loudness, soundWindows }) {
  const dur = Number.isFinite(durationS) && durationS > 0 ? durationS : 0;
  if (dur <= 0) {
    return {
      open: { window_s: 0, first_shot_s: null, shot_count: 0, avg_shot_s: null, lufs: null, music_share: null, speech_share: null },
      end: { window_s: 0, last_shot_s: null, shot_count: 0, avg_shot_s: null, lufs: null, fade_out: null, music_share: null, speech_share: null },
    };
  }
  const winS = round2(Math.min(dur, Math.min(10, Math.max(2, dur * 0.15))));
  const shots = [];
  for (let i = 0; i + 1 < boundaries.length; i++) {
    const a = boundaries[i];
    const b = boundaries[i + 1];
    if (b - a > 0.05) shots.push({ a, b, len: b - a });
  }
  const openShots = shots.filter((s) => s.a < winS);
  const endStart = Math.max(0, dur - winS);
  const endShots = shots.filter((s) => s.b > endStart);

  const openAvg = openShots.length ? round2(openShots.reduce((acc, s) => acc + s.len, 0) / openShots.length) : null;
  const endAvg = endShots.length ? round2(endShots.reduce((acc, s) => acc + s.len, 0) / endShots.length) : null;
  const openShares = windowShares(soundWindows, 0, winS);
  const endShares = windowShares(soundWindows, endStart, dur);

  // Detect audio fade-out in final 1.5 s vs preceding 2 s.
  let fadeOut = null;
  if (loudness && dur >= 3.0) {
    const tail = meanLoudness(loudness, Math.max(0, dur - 1.5), dur);
    const body = meanLoudness(loudness, Math.max(0, dur - 3.5), Math.max(0, dur - 1.5));
    if (tail !== null && body !== null) fadeOut = (body - tail) >= 8;
  }

  return {
    open: {
      window_s: winS,
      first_shot_s: shots.length ? round2(shots[0].len) : null,
      shot_count: openShots.length,
      avg_shot_s: openAvg,
      lufs: meanLoudness(loudness, 0, winS),
      ...openShares,
    },
    end: {
      window_s: winS,
      last_shot_s: shots.length ? round2(shots[shots.length - 1].len) : null,
      shot_count: endShots.length,
      avg_shot_s: endAvg,
      lufs: meanLoudness(loudness, endStart, dur),
      fade_out: fadeOut,
      ...endShares,
    },
  };
}

const refMetricsCache = forgettable();

// Compute full editing metrics for a single reference video asset from its observations.
export function measureReferenceAsset(store, project, assetId, { reader = OWNER_READER } = {}) {
  const asset = store.getAsset(assetId);
  if (!asset) return null;
  const isOwner = !!reader.owner;
  const head = store.head?.()?.hash ?? null;
  const cacheKey = `${project}\0${assetId}\0${readerKey(reader, project)}`;
  if (head) {
    let slot = refMetricsCache.get(store);
    if (!slot || slot.head !== head) { slot = { head, byKey: new Map() }; refMetricsCache.set(store, slot); }
    if (slot.byKey.has(cacheKey)) return slot.byKey.get(cacheKey);
  }
  const ctx = createProjectContext(store, project, reader);
  const hold = ctx.mergedHoldOf(assetId);
  if (!isOwner && hold === true) {
    if (head) refMetricsCache.get(store)?.byKey.set(cacheKey, null);
    return null;
  }

  const muted = mutedBy(store);
  const wantNames = ['motion.ydif', 'loudness.momentary', 'music.beats', 'music.tempo', 'sound.windows', 'music.mark', 'music.section'];
  const rowsAll = store.db.prepare(`SELECT id, run, name, t_in, t_out, in_s, out_s, class, value, derived_from, extractor, time, project, asset
    FROM observations WHERE project = ? AND asset = ? AND name IN (${wantNames.map(() => '?').join(',')})
    ORDER BY CAST(substr(run, 2) AS INTEGER) DESC, event DESC`).all(project, assetId, ...wantNames);
  const byName = new Map();
  const topRunByName = new Map();
  for (const r of rowsAll) {
    const top = topRunByName.get(r.name);
    if (top === undefined) topRunByName.set(r.name, r.run);
    else if (r.run !== top) continue;
    const obs = {
      id: r.id, time: r.time, project: r.project, run: r.run, extractor: r.extractor,
      about: r.asset ? { asset: r.asset, in: r.t_in, out: r.t_out, in_s: r.in_s, out_s: r.out_s } : null,
      name: r.name, class: r.class, derived_from: JSON.parse(r.derived_from), value: JSON.parse(r.value),
    };
    const safe = isOwner ? obs : underHold(obs, hold, muted);
    if (!safe) continue;
    const list = byName.get(r.name) ?? [];
    list.push(safe);
    byName.set(r.name, list);
  }
  const latest = (name) => byName.get(name) ?? [];

  const ydifObs = latest('motion.ydif')[0] ?? null;
  const loudObs = latest('loudness.momentary')[0] ?? null;
  const beatsObs = latest('music.beats')[0] ?? null;
  const tempoObs = latest('music.tempo')[0] ?? null;
  const soundObs = latest('sound.windows')[0] ?? null;
  const marks = latest('music.mark');
  const sections = latest('music.section');

  const durationS = round6(Number(asset.duration ?? 0));
  const shots = detectShotCuts(ydifObs?.value ?? null, durationS);
  const beatStats = measureBeatCutShare(shots.cuts, beatsObs?.value?.beats ?? []);
  const songInfo = measureSongChanges({
    marks,
    sections,
    soundWindows: soundObs?.value?.windows ?? [],
    loudness: loudObs?.value ?? null,
  });
  const openEnd = measureOpenAndEnd({
    boundaries: shots.boundaries,
    durationS,
    loudness: loudObs?.value ?? null,
    soundWindows: soundObs?.value?.windows ?? [],
  });

  const { boundaries: _b, ...shotStats } = shots;
  const paths = store.assetPaths(assetId, project);
  const firstPath = paths.find((p) => p.reference)?.path ?? paths[0]?.path ?? null;
  const name = isOwner && firstPath ? firstPath.split('/').pop() : null;

  const result = {
    asset: assetId,
    ...(isOwner && name ? { name } : {}),
    duration_s: durationS,
    bpm: typeof tempoObs?.value?.bpm === 'number' ? round2(tempoObs.value.bpm) : null,
    shots: shotStats,
    beats: beatStats,
    ...songInfo,
    open: openEnd.open,
    end: openEnd.end,
    derived_from: [ydifObs?.id, loudObs?.id, beatsObs?.id, soundObs?.id].filter(Boolean),
  };
  if (head) refMetricsCache.get(store)?.byKey.set(cacheKey, result);
  return result;
}

// Compute the exact same metrics for a version/branch/export/sequence/scene/film so it can be
// compared against a reference video as numbers.
export function measureVersionForReference(store, project, versionRef, { reader = OWNER_READER } = {}) {
  const isOwner = !!reader.owner;
  const scope = !isOwner && typeof reader.lane === 'string' ? scopeOf(store, reader.lane) : null;
  const ctx = createProjectContext(store, project, reader);
  const film = filmForReader(ctx);
  const opsCounter = { count: 0 };

  let items = [];
  let audioTracks = [];
  let durationS = 0;

  if (versionRef === FILM || /^sc\d+$/.test(versionRef)) {
    const s = store.sceneFor(project, versionRef, 'version');
    const top = s?.id ? film.nodes.get(s.id) : null;
    if (!top) throw new Refusal({ field: 'version', fix: `no scene ${JSON.stringify(versionRef)} in project ${project}.` }, 404);
    if (scope && top.id !== FILM && !scope.scenes.has(top.id)) {
      throw new Refusal({ field: 'version', fix: `${top.id} is outside your scene scope.` }, 403);
    }
    const leaves = [];
    const walk = (n) => {
      if (n.plays === 'pick') { leaves.push(n); return; }
      if (n.children.length) { for (const c of n.children) walk(c); return; }
      if (n.segs.length) leaves.push(n);
    };
    walk(top);
    let cursor = ZERO;
    for (const n of leaves) {
      const startAt = top.id === FILM ? (n.film_in ?? cursor) : cursor;
      const exp = expandSegments(ctx, film, n.segs, { startAt, scene: n.id, opsCounter });
      items.push(...exp.items);
      audioTracks.push(...exp.audioTracks);
      cursor = startAt.add(exp.duration);
    }
    durationS = round6(cursor.toNumber());
  } else {
    const resolved = resolveRef(ctx, film, versionRef, 'version', { scope });
    items = resolved.items;
    audioTracks = resolved.audioTracks;
    durationS = round6(resolved.duration.toNumber());
  }

  // Primary storyline shots and interior cut timestamps.
  const visibleShots = items.filter((it) => it.enabled !== false && it.kind !== 'gap' && it.kind !== 'transition');
  const boundaries = [];
  const cuts = [];
  const lengths = [];
  for (let i = 0; i < visibleShots.length; i++) {
    const it = visibleShots[i];
    const a = round3(it.at.toNumber());
    const d = round3(it.duration.toNumber());
    if (i === 0) boundaries.push(a);
    else {
      cuts.push(a);
      boundaries.push(a);
    }
    lengths.push(d);
    if (i === visibleShots.length - 1) boundaries.push(round3(a + d));
  }
  const shotStats = summarizeShots(lengths, cuts, durationS);

  // Collect timeline-mapped music beats from connected audio tracks (and primary clips carrying music.beats).
  const timelineBeats = [];
  const beatsCache = new Map();
  const beatsOf = (aid) => {
    if (!aid) return [];
    const can = ctx.canonicalAsset(aid);
    if (beatsCache.has(can)) return beatsCache.get(can);
    let res = [];
    for (const id of [can, ...ctx.aliasesOf(can)]) {
      const obs = store.listObservations({ project, asset: id, name: 'music.beats', full: true })[0];
      if (obs?.value?.beats?.length) { res = obs.value.beats; break; }
    }
    beatsCache.set(can, res);
    return res;
  };
  for (const tr of [...audioTracks, ...visibleShots]) {
    if (tr.enabled === false) continue;
    if (!isOwner && tr.held) continue;
    const aid = tr.asset ?? tr.libAsset;
    const beats = beatsOf(aid);
    if (!beats.length) continue;
    const srcIn = tr.sourceIn !== null && tr.sourceIn !== undefined ? tr.sourceIn.toNumber() : 0;
    const dur = tr.end.sub(tr.at).toNumber();
    const srcOut = tr.sourceOut !== null && tr.sourceOut !== undefined ? tr.sourceOut.toNumber() : (srcIn + dur);
    const at = tr.at.toNumber();
    for (const b of beats) {
      if (b >= srcIn && b <= srcOut) timelineBeats.push(round3(at + (b - srcIn)));
    }
  }
  const beatStats = measureBeatCutShare(cuts, timelineBeats);

  // Measure song changes between music tracks (hard cut vs dip_fade vs silence_gap).
  const musicTracks = audioTracks
    .filter((t) => t.enabled !== false && (t.asset || t.libAsset))
    .sort((a, b) => a.at.toNumber() - b.at.toNumber());
  const songEvents = [];
  const counts = { hard_cuts: 0, dip_fades: 0, silence_gaps: 0, stops: 0, drops: 0, lifts: 0, music_transitions: 0 };
  for (let i = 0; i + 1 < musicTracks.length; i++) {
    const a = musicTracks[i];
    const b = musicTracks[i + 1];
    const aidA = ctx.canonicalAsset(a.asset ?? a.libAsset);
    const aidB = ctx.canonicalAsset(b.asset ?? b.libAsset);
    if (!aidA || !aidB || aidA === aidB) continue;
    const endA = a.end.toNumber();
    const startB = b.at.toNumber();
    const gap = round3(startB - endA);
    let style = 'hard_cut';
    if (gap > 0.25) style = 'silence_gap';
    else if ((a.fadeOutS > 0 && b.fadeInS > 0) || (gap >= -0.25 && gap <= 0.25 && (a.fadeOutS > 0 || b.fadeInS > 0))) style = 'dip_fade';
    if (style === 'hard_cut') counts.hard_cuts++;
    else if (style === 'dip_fade') counts.dip_fades++;
    else counts.silence_gaps++;
    songEvents.push({ at_s: round3(startB), end_s: round3(startB), kind: `song_${style}`, style, gap_s: gap, source: 'timeline.audio' });
  }
  const styleTotal = counts.hard_cuts + counts.dip_fades + counts.silence_gaps;
  const dominantStyle = !styleTotal ? null
    : counts.hard_cuts >= counts.dip_fades && counts.hard_cuts >= counts.silence_gaps ? 'hard_cut'
      : counts.dip_fades >= counts.silence_gaps ? 'dip_fade' : 'silence_gap';

  // Open & end profile from the version's shots.
  const openEnd = measureOpenAndEnd({ boundaries, durationS, loudness: null, soundWindows: [] });

  return {
    version: versionRef,
    duration_s: durationS,
    shots: shotStats,
    beats: beatStats,
    song_changes: songEvents,
    song_change_summary: { total: songEvents.length, ...counts, dominant_style: dominantStyle },
    open: openEnd.open,
    end: openEnd.end,
  };
}

export function compareVersionToReference(versionMetrics, refMetrics) {
  if (!versionMetrics || !refMetrics) return null;
  const vAvg = versionMetrics.shots?.avg_shot_s ?? null;
  const rAvg = refMetrics.shots?.avg_shot_s ?? null;
  const avgDelta = vAvg !== null && rAvg !== null ? round2(vAvg - rAvg) : null;
  const avgRatio = vAvg !== null && rAvg !== null && rAvg > 0 ? round2(vAvg / rAvg) : null;

  const vMed = versionMetrics.shots?.median_shot_s ?? null;
  const rMed = refMetrics.shots?.median_shot_s ?? null;
  const medDelta = vMed !== null && rMed !== null ? round2(vMed - rMed) : null;

  const vBeat = versionMetrics.beats?.beat_cut_share ?? null;
  const rBeat = refMetrics.beats?.beat_cut_share ?? null;
  const beatDelta = vBeat !== null && rBeat !== null ? round3(vBeat - rBeat) : null;

  const vFirst = versionMetrics.open?.first_shot_s ?? null;
  const rFirst = refMetrics.open?.first_shot_s ?? null;
  const firstDelta = vFirst !== null && rFirst !== null ? round2(vFirst - rFirst) : null;

  const vLast = versionMetrics.end?.last_shot_s ?? null;
  const rLast = refMetrics.end?.last_shot_s ?? null;
  const lastDelta = vLast !== null && rLast !== null ? round2(vLast - rLast) : null;

  const vStyle = versionMetrics.song_change_summary?.dominant_style ?? null;
  const rStyle = refMetrics.song_change_summary?.dominant_style ?? null;
  const songChangeMatch = vStyle && rStyle ? vStyle === rStyle : null;

  const notes = [];
  if (avgRatio !== null) {
    const dir = avgRatio > 1.15 ? 'slower' : avgRatio < 0.85 ? 'faster' : 'matched';
    notes.push(`avg shot ${vAvg} s vs reference ${rAvg} s (${avgRatio}x, ${dir})`);
  }
  if (beatDelta !== null) {
    const pp = Math.round(beatDelta * 100);
    notes.push(`beat-cut share ${Math.round(vBeat * 100)}% vs reference ${Math.round(rBeat * 100)}% (${pp >= 0 ? '+' : ''}${pp} pp)`);
  }
  if (songChangeMatch === false) {
    notes.push(`song transitions use ${vStyle} vs reference ${rStyle}`);
  }
  if (firstDelta !== null && Math.abs(firstDelta) >= 1.5) {
    notes.push(`opening shot ${vFirst} s vs reference ${rFirst} s`);
  }
  if (lastDelta !== null && Math.abs(lastDelta) >= 1.5) {
    notes.push(`ending shot ${vLast} s vs reference ${rLast} s`);
  }

  return {
    reference: refMetrics.asset,
    version: versionMetrics.version,
    avg_shot_delta_s: avgDelta,
    avg_shot_ratio: avgRatio,
    median_shot_delta_s: medDelta,
    beat_cut_share_delta: beatDelta,
    first_shot_delta_s: firstDelta,
    last_shot_delta_s: lastDelta,
    song_change_match: songChangeMatch,
    notes,
  };
}

export function projectReferences(store, project, { asset = null, version = null, reader = OWNER_READER } = {}) {
  checkProjectId(project, 'project');
  store.needProject(project);
  if (asset !== null && asset !== undefined && asset !== '' && !ASSET_ID.test(asset)) {
    throw new Refusal({ field: 'asset', fix: 'asset is an asset id like a0123456789abcdef.' });
  }
  const refIds = store.db.prepare(`SELECT DISTINCT p.asset FROM asset_paths p JOIN assets a ON a.id = p.asset
    WHERE p.project = ? AND p.reference = 1 AND a.type <> 'sequence' AND p.path NOT LIKE 'fcp://%' ORDER BY a.event`).all(project).map((r) => r.asset);
  const refAssets = refIds
    .filter((id) => !asset || id === asset)
    .map((id) => store.getAsset(id))
    .filter(Boolean);
  if (asset && !refAssets.length) {
    // Allow explicit asset lookup even if reference flag was set on another path or video.
    const direct = store.getAsset(asset);
    if (!direct || !store.assetPaths(asset, project).length) {
      throw new Refusal({ field: 'asset', fix: `no reference asset ${asset} in project ${project}.` }, 404);
    }
    refAssets.push(direct);
  }

  const versionMetrics = version ? measureVersionForReference(store, project, version, { reader }) : null;
  const references = [];
  for (const a of refAssets) {
    const m = measureReferenceAsset(store, project, a.id, { reader });
    if (!m) continue;
    references.push({
      ...m,
      ...(versionMetrics ? { comparison: compareVersionToReference(versionMetrics, m) } : {}),
    });
  }
  return {
    project,
    references,
    ...(versionMetrics ? { version: versionMetrics } : {}),
    line: references.length
      ? `${references.length} measured reference${references.length === 1 ? '' : 's'} in ${project}.`
      : `No measured reference videos in ${project}.`,
  };
}

export function createReferenceViews({ store }) {
  return {
    route(p, q) {
      if (p !== '/api/board/references') return undefined;
      const allowed = new Set(['project', 'asset', 'version']);
      for (const k of q.keys()) {
        if (!allowed.has(k)) throw new Refusal({ field: k, fix: `unknown query parameter ${JSON.stringify(k)} on references.` });
      }
      const project = q.get('project');
      checkProjectId(project, 'project');
      const asset = q.get('asset') || null;
      const version = q.get('version') || null;
      return projectReferences(store, project, { asset, version, reader: OWNER_READER });
    },
  };
}
