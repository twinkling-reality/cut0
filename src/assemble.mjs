// Beat-locked rough-cut assembly: pairs a project's ranked climax moments with a song's measured
// beats, downbeats, marks (drop/lift/accent/stop), and sections, optionally adopting shot pacing
// from a measured reference video. Supports speech-pause-aware cutting, J/L-cut split edits, and
// ramped music ducking under dialogue. Emits a deterministic shot plan and multi-lane cut_list
// ready to pass straight into export_fcpxml.
//
//   GET /api/board/assemble?project=<id>&song=<aid>[&from=&to=&reference=&max_s=&in_film=&target_shot_s=&start_s=&end_s=&limit=&speech_aware=&split_edits=&split_s=&duck_music=&duck_db=]
//   read("cut0://assemble/<project>/<song>[?...]")
import { filmSong, heardOf } from './film-songs.mjs';
import { Refusal, checkProjectId } from './refusal.mjs';
import { onlyTakes } from './addresses.mjs';
import { ASSET_ID, round6 } from './records.mjs';
import { underHold, overlaps, heardRange, heardHeld, mutedBy, spansOutside } from './holds.mjs';
import { scopeOf } from './scene-work.mjs';
import { rankMoments, parseDateParam, parseBoolParam } from './moments.mjs';
import { projectReferences } from './reference-metrics.mjs';
import { createProjectContext } from './timeline-expand.mjs';
import { withNever } from './keep-out.mjs';
import { activeGuidanceFactsByAsset } from './range-facts-store.mjs';
import { SHOTS, clipShots, shotLimits } from './clip-cuts.mjs';
import { withVoice } from './word-times.mjs';

const OWNER_READER = Object.freeze({ owner: true, seen: () => true, shown: () => true });
const MIN_SLOT_S = 0.5;
const MAX_LIMIT = 120;
const DUP_MARGIN_S = 0.05;
const WORD_CUT_MARGIN_S = 0.04;
const SPLIT_MIN_S = 0.25;
const DEFAULT_SPLIT_S = 0.5;
const DEFAULT_DUCK_DB = -12;
const DUCK_MERGE_GAP_S = 1.0;
const DUCK_RAMP_DOWN_S = 0.3;
const DUCK_RAMP_UP_S = 0.5;
// Quieter than this before its first bar, a song has not begun yet.
const SILENT_DB = -50;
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
  onlyTakes(q, 'assemble', ['song']);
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
  const speechAware = parseBoolParam(q.get('speech_aware'), 'speech_aware') ?? true;
  const splitEdits = parseBoolParam(q.get('split_edits'), 'split_edits') ?? true;
  const splitS = parseNumParam(q.get('split_s'), 'split_s', { min: 0.2, max: 2.0, allowZero: true }) ?? DEFAULT_SPLIT_S;
  const duckMusic = parseBoolParam(q.get('duck_music'), 'duck_music') ?? true;
  const duckDb = parseNumParam(q.get('duck_db'), 'duck_db', { min: -36, max: -1, allowZero: true }) ?? DEFAULT_DUCK_DB;
  let limit = 32;
  const rawLim = q.get('limit');
  if (rawLim !== null && rawLim !== '') {
    if (!/^\d{1,3}$/.test(rawLim) || Number(rawLim) < 1) {
      throw new Refusal({ field: 'limit', fix: `limit is a whole number from 1 to ${MAX_LIMIT}.` });
    }
    limit = Math.min(MAX_LIMIT, Number(rawLim));
  }
  return { song, from, to, reference, maxS, inFilm, targetShotS, startS, endS, limit, speechAware, splitEdits, splitS, duckMusic, duckDb };
}

function readSongMusic(store, project, songId, songAsset, songHold) {
  const db = store.db;
  const muted = mutedBy(store);
  const own = store.inProject(project, songId) ? null : heardOf(store, project, songId).filter((o) => o.name.startsWith('music.')).map((o) => ({ ...o, in_s: o.about.in_s, out_s: o.about.out_s, value: JSON.stringify(o.value) }));
  const rows = own ?? db.prepare(
    "SELECT id, run, name, in_s, out_s, value FROM observations WHERE project = ? AND asset = ? AND name IN ('music.beats', 'music.tempo', 'music.mark', 'music.section', 'music.phrase', 'music.ending', 'music.entry') ORDER BY CAST(substr(run, 2) AS INTEGER) DESC, event DESC",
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

  const phrases = [];
  for (const o of byName.get('music.phrase')?.list ?? []) {
    if (o.in_s === null || o.out_s === null || o.out_s <= o.in_s) continue;
    if (Array.isArray(songHold)) {
      if (heardHeld(songHold, muted(o.run))) continue;
      if (overlaps(...heardRange('music.phrase', o.in_s, o.out_s), songHold)) continue;
    }
    phrases.push({
      n: o.value?.n ?? phrases.length + 1,
      start: round6(o.in_s),
      end: round6(o.out_s),
      bars: o.value?.bars ?? null,
      confidence: typeof o.value?.confidence === 'number' ? o.value.confidence : 0.7,
    });
  }
  phrases.sort((a, b) => a.start - b.start);

  const endings = [];
  for (const o of byName.get('music.ending')?.list ?? []) {
    if (o.in_s === null || o.in_s === undefined) continue;
    const outS = o.out_s !== null && o.out_s !== undefined ? o.out_s : o.in_s;
    if (Array.isArray(songHold)) {
      if (heardHeld(songHold, muted(o.run))) continue;
      if (overlaps(...heardRange('music.ending', o.in_s, outS), songHold)) continue;
    }
    endings.push({
      t: round6(o.in_s),
      t_end: round6(outS),
      kind: String(o.value?.kind ?? 'ending'),
      confidence: typeof o.value?.confidence === 'number' ? o.value.confidence : 0.7,
      phrase_end: !!o.value?.phrase_end,
    });
  }
  endings.sort((a, b) => a.t - b.t);

  const entries = [];
  for (const o of byName.get('music.entry')?.list ?? []) {
    if (o.in_s === null || o.in_s === undefined) continue;
    const outS = o.out_s !== null && o.out_s !== undefined ? o.out_s : o.in_s;
    if (Array.isArray(songHold)) {
      if (heardHeld(songHold, muted(o.run))) continue;
      if (overlaps(...heardRange('music.entry', o.in_s, outS), songHold)) continue;
    }
    entries.push({
      t: round6(o.in_s),
      t_end: round6(outS),
      kind: String(o.value?.kind ?? 'entry'),
      rank: Number.isInteger(o.value?.rank) ? o.value.rank : 99,
      score: typeof o.value?.score === 'number' ? o.value.score : 0.5,
      confidence: typeof o.value?.confidence === 'number' ? o.value.confidence : 0.7,
    });
  }
  entries.sort((a, b) => a.rank - b.rank || b.score - a.score || a.t - b.t);

  const beatStep = bpm ? 60 / bpm : (beats.length >= 2 ? (beats[beats.length - 1] - beats[0]) / (beats.length - 1) : 0.5);
  const rawDur = Number(songAsset?.duration);
  const inferredEnd = Number.isFinite(rawDur) && rawDur > 0
    ? rawDur
    : (beats.length ? beats[beats.length - 1] + beatStep : (sections.length ? sections[sections.length - 1].end : 0));

  return { bpm, beats, downbeats, marks, sections, phrases, endings, entries, beatStep, duration: inferredEnd };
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

function planBeatSlots({ beats, downbeats, marks, sections, phrases = [], startS, endS, targetShotS, limit, songHold }) {
  const downbeatSet = downbeats.filter((t) => t >= startS - 1e-6 && t <= endS + 1e-6);
  const phraseStarts = phrases.map((p) => p.start).filter((t) => t >= startS - 1e-6 && t <= endS + 1e-6);
  const isDownbeat = (t) => downbeatSet.some((d) => Math.abs(d - t) <= 0.08);
  const isPhraseStart = (t) => phraseStarts.some((p) => Math.abs(p - t) <= 0.12);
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
      // Pick beat closest to ideal, breaking ties in favor of phrase boundaries and downbeats.
      let best = candidates[0];
      let bestScore = Infinity;
      for (const b of candidates) {
        const dist = Math.abs(b - ideal) - (isPhraseStart(b) ? 0.22 : (isDownbeat(b) ? 0.12 : 0));
        if (dist < bestScore) { bestScore = dist; best = b; }
      }
      if (!addCut(best, isPhraseStart(best) ? 'phrase_start' : (isDownbeat(best) ? 'downbeat' : 'beat'), null)) break;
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

// How long the dissolve is that hands over from one camera to another.
const HANDOVER_S = 0.25;

function cutsMidWord(t, words, assetDur) {
  if (!words?.length) return false;
  if (t <= WORD_CUT_MARGIN_S) return false;
  if (assetDur > 0 && t >= assetDur - WORD_CUT_MARGIN_S) return false;
  return words.some(([w0, w1]) => t > w0 + WORD_CUT_MARGIN_S && t < w1 - WORD_CUT_MARGIN_S);
}

function speechPauses(words, assetDur) {
  if (!words?.length) return [];
  const pts = [0];
  if (words[0][0] > WORD_CUT_MARGIN_S) {
    pts.push(Math.max(0, round6(words[0][0] - WORD_CUT_MARGIN_S)));
  }
  for (let i = 0; i + 1 < words.length; i++) {
    const gapStart = words[i][1];
    const gapEnd = words[i + 1][0];
    if (gapEnd >= gapStart - 1e-4) {
      pts.push(round6((gapStart + gapEnd) / 2));
      if (gapEnd - gapStart >= 0.08) {
        pts.push(round6(gapStart + 0.03));
        pts.push(round6(gapEnd - 0.03));
      }
    }
  }
  const lastEnd = words[words.length - 1][1];
  if (assetDur <= 0 || lastEnd + WORD_CUT_MARGIN_S <= assetDur) {
    pts.push(round6(lastEnd + WORD_CUT_MARGIN_S));
  }
  if (assetDur > 0) pts.push(round6(assetDur));
  pts.sort((a, b) => a - b);
  const out = [];
  for (const p of pts) if (!out.length || p - out[out.length - 1] > 0.01) out.push(p);
  return out;
}

function loadSpeechByAsset(store, project, ctx, reader) {
  const isOwner = !!reader.owner;
  const canSeeSpeech = (cls = 'P') => isOwner || (typeof reader.speechSeen === 'function' ? reader.speechSeen(project, cls) : !!reader.seen?.(project, cls));
  const map = new Map();
  if (!canSeeSpeech('P')) return map;
  const muted = mutedBy(store);
  const topRun = new Map();
  // The words, and where a voice sounds, its words understood or not: a cut is laid where it is still (word-times.mjs withVoice).
  const rows = store.db.prepare(
    "SELECT asset, run, class, name, in_s, out_s, value FROM observations WHERE project = ? AND name IN ('speech.text', 'speech.voice') AND asset IS NOT NULL ORDER BY CAST(substr(run, 2) AS INTEGER) DESC, event DESC",
  ).all(project);
  for (const r of rows) {
    const can = ctx.canonicalAsset(r.asset);
    const curRun = topRun.get(can);
    if (curRun === undefined) topRun.set(can, r.run);
    else if (curRun !== r.run) continue;
    if (!canSeeSpeech(r.class)) continue;
    const hold = ctx.mergedHoldOf(can);
    if (!isOwner && hold === true) continue;
    if (!isOwner && Array.isArray(hold) && heardHeld(hold, muted(r.run))) continue;
    let val;
    try { val = JSON.parse(r.value); } catch { continue; }
    let entry = map.get(can);
    if (!entry) { entry = { words: [], rawSpans: [], voice: [] }; map.set(can, entry); }
    if (r.name === 'speech.voice') { entry.voice = (val?.stretches ?? []).filter(([a, b]) => b > a && (isOwner || !Array.isArray(hold) || !overlaps(a, b, hold))); continue; }
    let addedWord = false;
    if (Array.isArray(val?.words)) {
      for (const w of val.words) {
        if (!Array.isArray(w) || w.length < 2) continue;
        const w0 = Number(w[0]);
        const w1 = Number(w[1]);
        if (!Number.isFinite(w0) || !Number.isFinite(w1) || w0 < 0 || !(w1 > w0)) continue;
        if (!isOwner && Array.isArray(hold) && overlaps(w0, w1, hold)) continue;
        entry.words.push([round6(w0), round6(w1)]);
        entry.rawSpans.push([round6(w0), round6(w1)]);
        addedWord = true;
      }
    }
    if (!addedWord && r.in_s !== null && r.out_s !== null && r.out_s > r.in_s) {
      if (isOwner || !Array.isArray(hold) || !overlaps(r.in_s, r.out_s, hold)) {
        entry.rawSpans.push([round6(r.in_s), round6(r.out_s)]);
      }
    }
  }
  const out = new Map();
  for (const [asset, e] of map) {
    e.words.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    const words = [];
    for (const w of e.words) {
      const prev = words[words.length - 1];
      if (prev && Math.abs(prev[0] - w[0]) < 1e-4 && Math.abs(prev[1] - w[1]) < 1e-4) continue;
      words.push(w);
    }
    e.rawSpans.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    const spans = [];
    for (const [a, b] of e.rawSpans) {
      const prev = spans[spans.length - 1];
      if (prev && a <= prev[1] + 0.6) {
        if (b > prev[1]) prev[1] = b;
      } else {
        spans.push([a, b]);
      }
    }
    out.set(asset, { words: e.voice.length ? withVoice(words, e.voice) : words, spans });
  }
  return out;
}

// A piece stays clear of where the shots of its clip end by a frame of the clip, and by half a frame of a film at 24:
// what is written stands on the film's frames, up to that much from where it was put.
const edgeOf = (fps) => Math.max(1 / (fps > 0 ? fps : 25), 1 / 47.9);
const clearOf = (limits, edge, a, b) => !limits.some(([from, to]) => a < to + edge - 1e-6 && b > from - edge + 1e-6);
// Where a piece as long as it has to be fits within the shots a moment touches, the nearest to its middle first.
function startsInShots(limits, edge, moment, durationS, maxDur) {
  const out = []; let from = 0; const middle = (moment.in_s + moment.out_s) / 2 - durationS / 2;
  for (const [a, b] of [...[...limits].sort((x, y) => x[0] - y[0]), [maxDur + edge, maxDur + edge]]) {
    const last = a - edge - durationS;
    if (last >= from - 1e-6 && from < moment.out_s && a > moment.in_s) out.push(clamp(middle, from, Math.max(from, last)), from, Math.max(from, last));
    from = Math.max(from, b + edge);
  }
  return out.sort((x, y) => Math.abs(x - middle) - Math.abs(y - middle));
}

function fitMomentToDuration(moment, durationS, assetDur, hold, usedRanges, { words = null, speechAware = true, dead = [], payoffs = [], limits = [], edge = 0 } = {}) {
  const maxDur = Number.isFinite(assetDur) && assetDur > 0 ? assetDur : Math.max(moment.out_s, durationS);
  if (maxDur < durationS - 1e-6) return null;
  const center = (moment.in_s + moment.out_s) / 2;
  const tryRange = (rawIn) => {
    const fitIn = round6(clamp(rawIn, 0, Math.max(0, maxDur - durationS)));
    const fitOut = round6(fitIn + durationS);
    if (fitOut > maxDur + 1e-6) return null;
    if (Array.isArray(hold) && overlaps(fitIn, fitOut, hold)) return null;
    if (dead.length && dead.some((d) => fitIn < d.to_s - 1e-4 && fitOut > d.from_s + 1e-4)) return null;
    if (limits.length && !clearOf(limits, edge, fitIn, fitOut)) return null;
    if (usedRanges.some(([ua, ub]) => fitIn < ub + DUP_MARGIN_S && fitOut > ua - DUP_MARGIN_S)) return null;
    return [fitIn, fitOut];
  };
  const inShots = limits.length ? startsInShots(limits, edge, moment, durationS, maxDur) : [];
  const inOneShot = () => { for (const from of inShots) { const pair = tryRange(from); if (pair) return pair; } return null; };
  // What is left of a long moment beside the stretches used already, where its middle, start and end are gone.
  const beside = () => {
    for (const [ua, ub] of usedRanges) {
      for (const from of [ub + DUP_MARGIN_S, ua - DUP_MARGIN_S - durationS]) {
        const pair = from >= moment.in_s - 1e-6 && from + durationS <= moment.out_s + 1e-6 ? tryRange(from) : null;
        if (pair) return pair;
      }
    }
    return null;
  };
  const clipsPayoffCount = (fitOut) => payoffs.filter((pf) => pf.from_s <= fitOut + 1.0 && pf.to_s > fitOut + 0.08 && pf.to_s <= fitOut + 4.0).length;
  const coversPayoff = (fitIn, fitOut) => payoffs.some((pf) => pf.from_s >= fitIn - 0.15 && pf.to_s <= fitOut + 0.15);

  if ((!speechAware || !words?.length) && !payoffs.length && !dead.length) {
    const base = tryRange(center - durationS / 2)
      ?? tryRange(moment.in_s)
      ?? tryRange(moment.out_s - durationS)
      ?? inOneShot()
      ?? beside();
    return base ? { in_s: base[0], out_s: base[1], mid_cuts: 0, pause_aligned: false, clips_payoff: 0, covers_payoff: false } : null;
  }

  const rawStarts = [center - durationS / 2, moment.in_s, moment.out_s - durationS, ...inShots];
  for (const pf of payoffs) {
    if (pf.to_s >= moment.in_s - durationS && pf.from_s <= moment.out_s + 4.0) {
      rawStarts.push(pf.to_s + 0.1 - durationS);
      rawStarts.push(pf.from_s - 0.15);
      rawStarts.push((pf.from_s + pf.to_s) / 2 - durationS / 2);
    }
  }
  for (const d of dead) {
    rawStarts.push(d.to_s + 0.05);
    rawStarts.push(d.from_s - durationS - 0.05);
  }
  if (speechAware && words?.length) {
    const pauses = speechPauses(words, maxDur);
    const loBound = moment.in_s - durationS;
    const hiBound = moment.out_s;
    for (const p of pauses) {
      if (p >= loBound - 1 && p <= hiBound + 1) {
        rawStarts.push(p);
        rawStarts.push(p - durationS);
      }
    }
  }
  for (let delta = -0.8; delta <= 0.81; delta += 0.1) {
    rawStarts.push(center - durationS / 2 + delta);
  }

  let best = null;
  const seen = new Set();
  for (const rawIn of rawStarts) {
    const pair = tryRange(rawIn);
    if (!pair) continue;
    const key = `${pair[0]}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const [fitIn, fitOut] = pair;
    const midCuts = speechAware && words?.length
      ? (cutsMidWord(fitIn, words, maxDur) ? 1 : 0) + (cutsMidWord(fitOut, words, maxDur) ? 1 : 0)
      : 0;
    const clipsPayoff = clipsPayoffCount(fitOut);
    const covPayoff = coversPayoff(fitIn, fitOut) ? 1 : 0;
    const dist = Math.abs((fitIn + fitOut) / 2 - center);
    const better = !best
      || clipsPayoff < best.clips_payoff
      || (clipsPayoff === best.clips_payoff && midCuts < best.mid_cuts)
      || (clipsPayoff === best.clips_payoff && midCuts === best.mid_cuts && covPayoff > best.cov_payoff)
      || (clipsPayoff === best.clips_payoff && midCuts === best.mid_cuts && covPayoff === best.cov_payoff && dist < best.dist - 1e-6);
    if (better) {
      best = {
        in_s: fitIn,
        out_s: fitOut,
        mid_cuts: midCuts,
        clips_payoff: clipsPayoff,
        cov_payoff: covPayoff,
        covers_payoff: covPayoff > 0,
        dist,
        pause_aligned: speechAware && words?.length ? midCuts === 0 : false,
      };
    }
  }
  return best;
}

function buildDuckKeyframes(segDur, duckWindows, duckDb) {
  if (!duckWindows.length || !(segDur > 0)) return [];
  const rawPts = [];
  const firstWindow = duckWindows[0];
  if (firstWindow[0] > 0.02) rawPts.push({ at_s: 0, db: 0 });
  for (let i = 0; i < duckWindows.length; i++) {
    const [a, b] = duckWindows[i];
    const rampStart = round6(Math.max(0, a - DUCK_RAMP_DOWN_S));
    const prevRampEnd = i > 0 ? round6(Math.min(segDur, duckWindows[i - 1][1] + DUCK_RAMP_UP_S)) : -1;
    if (a > 0.02 && rampStart > prevRampEnd + 0.02) {
      rawPts.push({ at_s: rampStart, db: 0 });
    }
    rawPts.push({ at_s: round6(a), db: duckDb });
    rawPts.push({ at_s: round6(b), db: duckDb });
    const nextStart = i + 1 < duckWindows.length ? duckWindows[i + 1][0] : Infinity;
    const rampEnd = round6(Math.min(segDur, b + DUCK_RAMP_UP_S));
    if (rampEnd < nextStart - DUCK_RAMP_DOWN_S - 0.02 && b < segDur - 0.02) {
      rawPts.push({ at_s: rampEnd, db: 0 });
    }
  }
  const lastPt = rawPts[rawPts.length - 1];
  if (lastPt && lastPt.at_s < segDur - 0.02 && lastPt.db !== 0) {
    rawPts.push({ at_s: round6(segDur), db: lastPt.db });
  }
  rawPts.sort((x, y) => x.at_s - y.at_s);
  const out = [];
  for (const pt of rawPts) {
    const prev = out[out.length - 1];
    if (prev && Math.abs(prev.at_s - pt.at_s) <= 0.02) {
      prev.db = Math.min(prev.db, pt.db);
    } else {
      out.push({ at_s: pt.at_s, db: Math.round(pt.db * 100) / 100 });
    }
  }
  return out;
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
    speechAware = true,
    splitEdits = true,
    splitS = DEFAULT_SPLIT_S,
    duckMusic = true,
    duckDb = DEFAULT_DUCK_DB,
  } = opts;

  if (typeof song !== 'string' || !ASSET_ID.test(song)) {
    throw new Refusal({ field: 'song', fix: 'song is an asset id like a0123456789abcdef.' });
  }
  const file = filmSong(store, project, song); const songAsset = file ? { id: song, type: 'audio', duration: file.seconds } : store.getAsset(song);
  if (!file && (!songAsset || !store.inProject(project, song))) {
    throw new Refusal({ field: 'song', fix: `no asset ${song} in project ${project}.` }, 404);
  }
  const ctx = createProjectContext(store, project, reader);
  const songHold = ctx.mergedHoldOf(song);
  if (songHold === true || (!isOwner && !reader.shown({ asset: song }))) {
    throw new Refusal({ field: 'song', fix: `song ${song} is held by the owner; it cannot be used.` }, 403);
  }

  const music = readSongMusic(store, project, song, songAsset, songHold);
  let chosenEntry = null;
  let chosenEnding = null;
  let startS = rawStart;
  if (startS === null || startS === undefined) {
    // Prefer a clean song entry (intro near 0, or top-ranked entry aligned to a phrase start) so we never start mid-phrase.
    const maxEnd = rawEnd ?? music.duration;
    const usableEntries = music.entries.filter((e) => e.t >= 0 && maxEnd - e.t >= Math.max(MIN_SLOT_S, 2.0));
    const intro = usableEntries.find((e) => e.kind === 'intro');
    const cleanEntry = intro ?? usableEntries[0] ?? null;
    // A song that plays before its first bar begins there: its quiet opening is part of it.
    const opening = music.sections[0];
    if (cleanEntry === intro && intro && opening?.level_db != null && opening.start <= MIN_SLOT_S && opening.level_db > SILENT_DB && intro.t - opening.start >= MIN_SLOT_S) {
      startS = opening.start;
      chosenEntry = { t: startS, kind: 'opening', rank: 1 };
    } else if (cleanEntry) {
      startS = cleanEntry.t;
      chosenEntry = { t: cleanEntry.t, kind: cleanEntry.kind, rank: cleanEntry.rank };
    } else if (music.phrases.length && maxEnd - music.phrases[0].start >= MIN_SLOT_S) {
      startS = music.phrases[0].start;
      chosenEntry = { t: startS, kind: 'phrase_start', rank: 1 };
    } else {
      startS = 0;
    }
  }
  let endS;
  if (rawEnd !== null && rawEnd !== undefined) {
    endS = Math.min(rawEnd, music.duration > 0 ? music.duration : rawEnd);
  } else {
    // Prefer a natural ending or final phrase end so the song track never cuts out mid-phrase.
    const maxDur = music.duration;
    const naturalEndings = music.endings.filter((e) => e.t_end > startS + MIN_SLOT_S && e.t_end <= maxDur + 0.05);
    const resolution = [...naturalEndings].reverse().find((e) => e.kind === 'resolution' || e.kind === 'decay')
      ?? naturalEndings[naturalEndings.length - 1]
      ?? null;
    const lastPhrase = [...music.phrases].reverse().find((p) => p.end > startS + MIN_SLOT_S && p.end <= maxDur + 0.05) ?? null;
    if (resolution && resolution.t_end >= maxDur * 0.5) {
      endS = Math.min(maxDur, resolution.t_end);
      chosenEnding = { t: resolution.t, t_end: endS, kind: resolution.kind };
    } else if (lastPhrase) {
      endS = Math.min(maxDur, lastPhrase.end);
      chosenEnding = { t: lastPhrase.end, t_end: endS, kind: 'phrase_end' };
    } else {
      endS = maxDur;
    }
  }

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

  // Where the beat has not come in yet, and after it has gone, its beats and bars counted on.
  const countedOn = (list, step) => {
    if (!list.length || !(step > 0)) return list;
    const before = []; const after = [];
    for (let t = list[0] - step; t >= startS - 1e-6; t -= step) before.unshift(round6(t));
    for (let t = list.at(-1) + step; t <= endS + 1e-6; t += step) after.push(round6(t));
    return [...before, ...list, ...after];
  };
  const bars = music.downbeats;
  const downbeats = countedOn(bars, bars.length > 1 ? bars[1] - bars[0] : 0);
  beats = countedOn(beats, music.beatStep);

  const pacing = resolvePacing(store, project, { targetShotS, reference, beatStep: music.beatStep, reader });
  const slots = planBeatSlots({
    beats,
    downbeats,
    marks: music.marks,
    sections: music.sections,
    phrases: music.phrases,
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

  const speechByAsset = loadSpeechByAsset(store, project, ctx, reader);
  const guidanceByAsset = withNever(store, project, activeGuidanceFactsByAsset(db, project, {
    canSee: (cls) => isOwner || (cls !== 'N' && (cls === 'D' ? reader.seen?.(project, 'D') !== false : !!reader.seen?.(project, 'P'))),
    isHeld: (assetId, fa, fb) => !isOwner && (ctx.mergedHoldOf(assetId) === true || (Array.isArray(ctx.mergedHoldOf(assetId)) && overlaps(fa, fb, ctx.mergedHoldOf(assetId)))),
    includeCrossProject: true,
  }));
  const assetCache = new Map();
  const getVideoAsset = (id) => {
    if (!assetCache.has(id)) assetCache.set(id, store.getAsset(id));
    return assetCache.get(id);
  };

  // Where the shots end inside a clip somebody edited before; of one that is not read yet it is not known.
  const shotsOfClip = new Map();
  const limitsOf = (id) => {
    if (!shotsOfClip.has(id)) {
      const own = [id, ctx.canonicalAsset(id), ...ctx.aliasesOf(id)].map((x) => clipShots(db, project, x)).find(Boolean) ?? null;
      shotsOfClip.set(id, { read: !!own, limits: own ? shotLimits(isOwner ? own : underHold({ name: SHOTS, value: own }, ctx.mergedHoldOf(id))?.value ?? null) : [] });
    }
    return shotsOfClip.get(id);
  };

  const candidates = ranked.moments.filter((m) => {
    const a = getVideoAsset(m.asset);
    return a && a.type === 'video' && a.id !== song;
  }).map((m) => {
    const a = getVideoAsset(m.asset);
    const sp = speechByAsset.get(ctx.canonicalAsset(m.asset)) ?? { words: [], spans: [] };
    const gd = guidanceByAsset.get(m.asset) ?? { dead: [], payoffs: [] };
    return {
      ...m,
      asset_duration: Number(a?.duration) || null,
      asset_fps: Number(a?.fps) || 30,
      has_sound: Boolean(a?.sound),
      camera: cameraMap.get(m.asset) ?? null,
      hold: ctx.mergedHoldOf(m.asset),
      words: sp.words,
      speech_spans: sp.spans,
      dead: gd.dead,
      limits: limitsOf(m.asset).limits,
      payoffs: gd.payoffs,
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
    let fewest = Infinity;

    for (const c of candidates) {
      if (c.hold === true) continue;
      // Avoid immediate back-to-back reuse of the exact same clip (prevents adjacent_same_moment).
      if (prevAssigned && prevAssigned.asset === c.asset) continue;
      if (nextAssigned && nextAssigned.asset === c.asset) continue;

      const used = usedByAsset.get(c.asset) ?? [];
      // A clip comes again only where none that was used less fits.
      if (used.length > fewest) continue;
      const fitted = fitMomentToDuration(c, slot.duration_s, c.asset_duration, c.hold, used, {
        words: c.words, speechAware, dead: c.dead, payoffs: c.payoffs, limits: c.limits, edge: edgeOf(c.asset_fps),
      });
      if (!fitted) continue;
      const fitIn = fitted.in_s;
      const fitOut = fitted.out_s;
      if (!isOwner && !reader.shown({ asset: c.asset, in_s: fitIn, out_s: fitOut })) continue;

      // Utility balances climax score with speech-pause cleanliness, payoff completion, and camera continuity.
      let utility = c.score;
      if (fitted.clips_payoff > 0) utility -= 25 * fitted.clips_payoff;
      if (fitted.covers_payoff) utility += isHeroHandover ? 8 : 3;
      if (speechAware && c.words.length) {
        utility += fitted.mid_cuts === 0 ? 0.35 : -1.0 * fitted.mid_cuts;
      }
      if (!isHeroHandover && c.camera) {
        if (prevAssigned?.camera && prevAssigned.camera === c.camera) utility += 0.35;
        else if (prevAssigned?.camera && prevAssigned.camera !== c.camera) utility -= 0.25;
        if (nextAssigned?.camera && nextAssigned.camera === c.camera) utility += 0.2;
      }
      if (used.length < fewest || utility > bestUtility) {
        fewest = used.length;
        bestUtility = utility;
        bestPick = { candidate: c, fitIn, fitOut, pauseAligned: fitted.pause_aligned };
      }
    }

    if (bestPick) {
      const { candidate: c, fitIn, fitOut, pauseAligned } = bestPick;
      if (!usedByAsset.has(c.asset)) usedByAsset.set(c.asset, []);
      usedByAsset.get(c.asset).push([fitIn, fitOut]);
      assigned[slot.index] = {
        slot,
        asset: c.asset,
        in_s: fitIn,
        out_s: fitOut,
        duration_s: slot.duration_s,
        asset_duration: c.asset_duration,
        asset_fps: c.asset_fps,
        has_sound: c.has_sound,
        hold: c.hold,
        words: c.words,
        speech_spans: c.speech_spans,
        limits: c.limits,
        pause_aligned: pauseAligned,
        moment_score: c.score,
        why: c.why,
        camera: c.camera,
        taken: c.taken,
        in_film: c.in_film,
      };
    }
  }

  // Build ordered shot list with timeline positions before planning J/L-cut split edits.
  const ordered = [];
  let preCursor = 0;
  for (const item of assigned) {
    if (!item) continue;
    ordered.push({ ...item, at_s: round6(preCursor), lead_s: 0, trail_s: 0 });
    preCursor = round6(preCursor + item.duration_s);
  }

  // Plan J/L-cut split edits on sound-bearing video clips across adjacent cut boundaries.
  const hasDialogueNear = (item, a, b) => item.speech_spans.some(([s0, s1]) => s0 < b && s1 > a);
  const pickCleanSplit = (basePoint, dir, minS, maxS, words, assetDur, checkHoldFn) => {
    if (maxS < minS - 1e-6) return 0;
    const cands = [maxS];
    if (speechAware && words.length) {
      for (const p of speechPauses(words, assetDur)) {
        const d = dir < 0 ? basePoint - p : p - basePoint;
        if (d >= minS - 1e-6 && d <= maxS + 1e-6) cands.push(d);
      }
    }
    for (let step = maxS - 0.05; step >= minS - 1e-6; step -= 0.05) cands.push(step);
    for (const d of cands) {
      const clamped = round6(clamp(d, minS, maxS));
      const edgeT = round6(dir < 0 ? basePoint - clamped : basePoint + clamped);
      if (speechAware && cutsMidWord(edgeT, words, assetDur)) continue;
      if (!checkHoldFn(clamped, edgeT)) continue;
      return clamped;
    }
    return 0;
  };

  // The sound of a piece, and what a dissolve plays beyond its edges, are of its own shot too.
  const inItsShot = (item, a, b) => clearOf(item.limits, edgeOf(item.asset_fps), a, b);
  let jCuts = 0;
  let lCuts = 0;
  const splitBridgedCut = new Set();
  if (splitEdits && ordered.length >= 2) {
    for (let i = 1; i < ordered.length; i++) {
      const prev = ordered[i - 1];
      const curr = ordered[i];
      const camChanged = !!(prev.camera && curr.camera && prev.camera !== curr.camera);
      const currHasLeadSpeech = hasDialogueNear(curr, Math.max(0, curr.in_s - splitS), curr.in_s + 1.5);
      const prevHasTrailSpeech = hasDialogueNear(prev, Math.max(0, prev.out_s - 1.5), prev.out_s + splitS);
      const currImmediateSpeech = hasDialogueNear(curr, curr.in_s, curr.in_s + 0.5);

      let placedOnBoundary = false;

      // Prefer L-cut when outgoing dialogue trails into a non-dialogue incoming shot (B-roll / reaction).
      if (prevHasTrailSpeech && !currImmediateSpeech && prev.has_sound && prev.asset_duration) {
        const framePad = 2 / Math.max(15, prev.asset_fps || 30);
        const maxTrail = Math.min(splitS, prev.asset_duration - prev.out_s - framePad, curr.duration_s * 0.5);
        const trail = pickCleanSplit(prev.out_s, 1, SPLIT_MIN_S, maxTrail, prev.words, prev.asset_duration, (_d, edgeT) => {
          const lo = round6(prev.in_s - prev.lead_s);
          if (Array.isArray(prev.hold) && overlaps(lo, edgeT, prev.hold)) return false;
          if (!inItsShot(prev, lo, edgeT)) return false;
          if (!isOwner && !reader.shown({ asset: prev.asset, in_s: lo, out_s: edgeT })) return false;
          return true;
        });
        if (trail >= SPLIT_MIN_S - 1e-6) {
          prev.trail_s = trail;
          lCuts++;
          splitBridgedCut.add(i);
          placedOnBoundary = true;
        }
      }

      // Otherwise apply J-cut when incoming shot carries dialogue or bridges a camera switch.
      if (!placedOnBoundary && (currHasLeadSpeech || camChanged) && curr.has_sound && curr.at_s >= SPLIT_MIN_S) {
        const maxLead = Math.min(splitS, curr.in_s, curr.at_s, prev.duration_s * 0.5);
        const lead = pickCleanSplit(curr.in_s, -1, SPLIT_MIN_S, maxLead, curr.words, curr.asset_duration ?? 0, (_d, edgeT) => {
          const hi = round6(curr.out_s + curr.trail_s);
          if (Array.isArray(curr.hold) && overlaps(edgeT, hi, curr.hold)) return false;
          if (!inItsShot(curr, edgeT, hi)) return false;
          if (!isOwner && !reader.shown({ asset: curr.asset, in_s: edgeT, out_s: hi })) return false;
          return true;
        });
        if (lead >= SPLIT_MIN_S - 1e-6) {
          curr.lead_s = lead;
          jCuts++;
          splitBridgedCut.add(i);
          placedOnBoundary = true;
        }
      }

      // Fallback L-cut for camera switch when J-cut was not available on incoming shot.
      if (!placedOnBoundary && (prevHasTrailSpeech || camChanged) && prev.has_sound && prev.asset_duration) {
        const framePad = 2 / Math.max(15, prev.asset_fps || 30);
        const maxTrail = Math.min(splitS, prev.asset_duration - prev.out_s - framePad, curr.duration_s * 0.5);
        const trail = pickCleanSplit(prev.out_s, 1, SPLIT_MIN_S, maxTrail, prev.words, prev.asset_duration, (_d, edgeT) => {
          const lo = round6(prev.in_s - prev.lead_s);
          if (Array.isArray(prev.hold) && overlaps(lo, edgeT, prev.hold)) return false;
          if (!inItsShot(prev, lo, edgeT)) return false;
          if (!isOwner && !reader.shown({ asset: prev.asset, in_s: lo, out_s: edgeT })) return false;
          return true;
        });
        if (trail >= SPLIT_MIN_S - 1e-6) {
          prev.trail_s = trail;
          lCuts++;
          splitBridgedCut.add(i);
        }
      }
    }
  }

  // Emit contiguous timeline from assigned shots (avoiding any gaps in the exported cut_list).
  const shots = [];
  const spine = [];
  const markers = [];
  let cursor = 0;
  let dropsHit = 0;
  let liftsHit = 0;
  let accentsHit = 0;
  let beatAligned = 0;
  let cameraSwitches = 0;
  let speechPausesAligned = 0;
  let prevCam = null;

  for (let idx = 0; idx < ordered.length; idx++) {
    const item = ordered[idx];
    const atS = round6(cursor);
    const { slot } = item;
    if (slot.aligned_to === 'drop') dropsHit++;
    else if (slot.aligned_to === 'lift') liftsHit++;
    else if (slot.aligned_to === 'accent') accentsHit++;
    if (slot.aligned_to !== 'start') beatAligned++;
    if (item.pause_aligned) speechPausesAligned++;
    const cameraChanged = !!(prevCam && item.camera && item.camera !== prevCam);
    if (cameraChanged) cameraSwitches++;
    if (item.camera) prevCam = item.camera;

    // Insert a brief cross-dissolve handover when an unavoidable camera switch lands on a plain beat
    // without a J/L-cut audio bridge.
    const before = ordered[idx - 1]; const beyond = HANDOVER_S / 2;
    if (cameraChanged && slot.priority < 2 && spine.length > 0 && !splitBridgedCut.has(idx) && inItsShot(before, before.in_s, before.out_s + beyond) && inItsShot(item, item.in_s - beyond, item.out_s)) {
      spine.push({ kind: 'transition', name: 'Cross Dissolve', duration: HANDOVER_S });
    }

    const label = slot.priority >= 2
      ? `${slot.aligned_to} (${item.moment_score})`
      : (slot.section ? `${slot.section} #${shots.length + 1}` : `Shot ${shots.length + 1}`);

    const hasSplit = item.lead_s > 0 || item.trail_s > 0;
    const audioStart = hasSplit ? round6(item.in_s - item.lead_s) : null;
    const audioDuration = hasSplit ? round6(item.duration_s + item.lead_s + item.trail_s) : null;
    const splitKind = item.lead_s > 0 && item.trail_s > 0 ? 'JL' : (item.lead_s > 0 ? 'J' : (item.trail_s > 0 ? 'L' : null));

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
      ...(item.pause_aligned ? { speech_pause_aligned: true } : {}),
      ...(hasSplit ? {
        split_edit: {
          kind: splitKind,
          lead_s: round6(item.lead_s),
          trail_s: round6(item.trail_s),
          audio_start_s: audioStart,
          audio_duration_s: audioDuration,
        },
      } : {}),
    });

    spine.push({
      kind: 'clip',
      asset: item.asset,
      in: item.in_s,
      out: item.out_s,
      ...(hasSplit ? { audioStart, audioDuration } : {}),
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

  // Map active dialogue spans onto the timeline clock (including J/L-cut audio extensions) for music ducking.
  const dialogueWindows = [];
  if (duckMusic && totalS > 0) {
    const rawDl = [];
    for (const item of ordered) {
      if (!item.speech_spans.length) continue;
      const aIn = round6(item.in_s - item.lead_s);
      const aOut = round6(item.out_s + item.trail_s);
      const aTl = round6(item.at_s - item.lead_s);
      for (const [s0, s1] of item.speech_spans) {
        const ca = Math.max(s0, aIn);
        const cb = Math.min(s1, aOut);
        if (cb > ca + 1e-4) {
          const tlA = clamp(aTl + (ca - aIn), 0, totalS);
          const tlB = clamp(aTl + (cb - aIn), 0, totalS);
          if (tlB > tlA + 1e-4) rawDl.push([round6(tlA), round6(tlB)]);
        }
      }
    }
    rawDl.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    for (const [a, b] of rawDl) {
      const prev = dialogueWindows[dialogueWindows.length - 1];
      if (prev && a <= prev[1] + DUCK_MERGE_GAP_S) {
        if (b > prev[1]) prev[1] = b;
      } else {
        dialogueWindows.push([a, b]);
      }
    }
  }

  // Build connected song track(s) strictly outside any partial holds on the song, applying music ducking under dialogue.
  const connected = [];
  const ducks = [];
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
      const segDur = round6(clippedOut - sa);
      const isLast = i === unheldSpans.length - 1;
      const segDucks = [];
      for (const [da, db] of dialogueWindows) {
        const oa = Math.max(da, atS);
        const ob = Math.min(db, atS + segDur);
        if (ob - oa >= 0.2) {
          segDucks.push([round6(oa - atS), round6(ob - atS)]);
          ducks.push({
            at_s: round6(oa),
            end_s: round6(ob),
            duck_db: duckDb,
            song_in_s: round6(sa + (oa - atS)),
            song_out_s: round6(sa + (ob - atS)),
          });
        }
      }
      const volKeyframes = segDucks.length ? buildDuckKeyframes(segDur, segDucks, duckDb) : [];
      connected.push({
        lane: -1,
        at_s: atS,
        asset: song,
        in: round6(sa),
        out: clippedOut,
        role: 'music',
        ...(volKeyframes.length ? { volume_keyframes: volKeyframes } : {}),
        ...(isLast && clippedOut - sa >= 2 ? { fade_out_s: round2(Math.min(1.5, (clippedOut - sa) * 0.15)) } : {}),
      });
    }
  }

  const unread = new Set(ordered.map((x) => x.asset).filter((id) => !limitsOf(id).read)).size;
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
      phrases_found: music.phrases.length,
      entries_found: music.entries.length,
      endings_found: music.endings.length,
      chosen_entry: chosenEntry,
      chosen_ending: chosenEnding,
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
      speech_pauses_aligned: speechPausesAligned,
      j_cuts: jCuts,
      l_cuts: lCuts,
      music_ducks: ducks.length,
      duck_db: ducks.length ? duckDb : null,
    },
    shots,
    ...(unread ? { shots_unread: unread } : {}),
    ducks,
    cut_list: {
      spine,
      connected,
      markers,
    },
    line: `Assembled ${shots.length} beat-locked shot${shots.length === 1 ? '' : 's'} (${round2(totalS)} s, avg ${avgShotS} s, ${dropsHit} drop${dropsHit === 1 ? '' : 's'} hit${jCuts + lCuts ? `, ${jCuts} J-cut${jCuts === 1 ? '' : 's'}, ${lCuts} L-cut${lCuts === 1 ? '' : 's'}` : ''}${ducks.length ? `, ${ducks.length} music duck${ducks.length === 1 ? '' : 's'}` : ''}) to ${song}.${unread ? ` Where the shots end inside ${unread === 1 ? 'one of its clips' : `${unread} of its clips`} is not read yet.` : ''}`,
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
