//
import { Refusal, checkProjectId } from './refusal.mjs';
import { ASSET_ID, round6, rangeUri } from './records.mjs';
import { underHold, overlaps, heardRange, heardHeld, mutedBy } from './holds.mjs';
import { scopeOf } from './scene-work.mjs';
import { facesOfProject, FACE_CLUSTERING_VERSION } from './faces.mjs';
import { filmUsesByAsset } from './moments.mjs';
import { continuityOf } from './continuity.mjs';
import { vlmSearchText } from './vlm.mjs';
import {
  encodeVisualQuery,
  searchVisualEmbeddings,
  visualEmbeddingStats,
  defaultSiglipModelsDir,
} from './visual-search.mjs';

const OWNER_READER = Object.freeze({ owner: true, seen: () => true, speechSeen: () => true, shown: () => true });
export const DERIVED_ANALYZER_VERSION = '1.0.0';

const VISION_LABEL_FLOOR = 0.3;
const SOUND_EVENT_FLOOR = 0.35;
const SOUND_MERGE_GAP_S = 0.6;
const SHOT_CHANGE_THRESHOLD = 0.72;
const SPEECH_GATE = 0.5;
const MIN_SILENCE_S = 1.0;
const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 500;
const MAX_CACHE = 32;

const PLACE_VISION_LABELS = new Set([
  'airport', 'alley', 'auditorium', 'backyard', 'balcony', 'bar', 'barn', 'bathroom', 'bay',
  'beach', 'bedroom', 'bridge', 'building', 'cafe', 'camp', 'campsite', 'canal', 'canyon',
  'castle', 'cave', 'church', 'city', 'cityscape', 'classroom', 'cliff', 'coast', 'coastline',
  'corridor', 'courtyard', 'creek', 'desert', 'dining_room', 'dock', 'downtown', 'driveway',
  'farm', 'field', 'fjord', 'forest', 'garden', 'glacier', 'gym', 'hallway', 'harbor', 'harbour',
  'highway', 'hill', 'home', 'hospital', 'hotel', 'house', 'indoor', 'interior', 'island',
  'jungle', 'kitchen', 'lagoon', 'lake', 'landscape', 'lawn', 'library', 'living_room', 'lobby',
  'market', 'meadow', 'mountain', 'museum', 'nature', 'ocean', 'office', 'outdoor', 'park',
  'parking_lot', 'path', 'patio', 'pier', 'plaza', 'pond', 'pool', 'port', 'porch', 'prairie',
  'restaurant', 'ridge', 'river', 'road', 'roof', 'rooftop', 'room', 'ruins', 'school', 'sea',
  'seashore', 'shore', 'shoreline', 'sidewalk', 'sky', 'skyline', 'slope', 'snow', 'square',
  'stadium', 'stage', 'stairs', 'station', 'store', 'stream', 'street', 'studio', 'summit',
  'temple', 'terrace', 'theater', 'town', 'trail', 'train_station', 'tunnel', 'valley',
  'village', 'volcano', 'waterfall', 'waterfront', 'woods', 'yard',
]);
const ENV_LABELS = new Set(['outdoor', 'indoor', 'interior', 'sky', 'blue_sky', 'cloudy', 'night', 'sunset', 'sunrise', 'daylight', 'nature', 'landscape', 'scenery']);
const SUBJECT_LABELS = new Set(['people', 'person', 'adult', 'child', 'crowd', 'teenager', 'baby', 'portrait', 'selfie']);
const OPENING_ENV_LABELS = new Set(['outdoor', 'landscape', 'mountain', 'hill', 'water', 'lake', 'ocean', 'sea', 'coast', 'beach', 'city', 'cityscape', 'skyline', 'street', 'valley', 'fjord', 'forest', 'river', 'waterfall', 'glacier', 'bay', 'harbor', 'harbour', 'building', 'bridge', 'sky', 'blue_sky', 'town', 'village', 'road', 'trail']);
const NAT_SOUND_LABELS = new Set(['water', 'ocean', 'ocean_waves', 'waves_surf', 'river', 'stream', 'waterfall', 'wind', 'bird', 'bird_vocalization', 'chirp_tweet', 'rain', 'thunder', 'insect', 'crickets', 'animal', 'dog', 'cat', 'rustling_leaves', 'fire']);

const round2 = (x) => Math.round(x * 100) / 100;
const round3 = (x) => Math.round(x * 1000) / 1000;
const cleanLabel = (raw) => String(raw ?? '').trim().replace(/_/g, ' ').replace(/\s+/g, ' ');
const dayOf = (t) => (typeof t === 'string' && /^\d{4}-\d{2}-\d{2}/.test(t) ? t.slice(0, 10) : null);
const cellOf = (p) => (p && Number.isFinite(p.lat) && Number.isFinite(p.lon) ? `${p.lat.toFixed(1)},${p.lon.toFixed(1)}` : null);

function canSeeSpeech(reader, project, cls = 'P') {
  if (reader.owner) return true;
  if (cls === 'N') return false;
  if (typeof reader.speechSeen === 'function') return reader.speechSeen(project, cls);
  return !!reader.seen?.(project, cls);
}

function canSeeClass(reader, project, cls, isSpeech = false) {
  if (reader.owner) return true;
  if (cls === 'N') return false;
  if (cls === 'D') return reader.seen?.(project, 'D') !== false;
  return isSpeech ? canSeeSpeech(reader, project, 'P') : !!reader.seen?.(project, 'P');
}

function mergeSpans(raw, maxGap = 1e-6) {
  const valid = [];
  for (const [a, b] of raw ?? []) {
    if (Number.isFinite(a) && Number.isFinite(b) && b > a) valid.push([a, b]);
  }
  if (!valid.length) return [];
  valid.sort((x, y) => x[0] - y[0] || x[1] - y[1]);
  const out = [[round6(valid[0][0]), round6(valid[0][1])]];
  for (let i = 1; i < valid.length; i++) {
    const prev = out[out.length - 1];
    const [a, b] = valid[i];
    if (a <= prev[1] + maxGap) prev[1] = round6(Math.max(prev[1], b));
    else out.push([round6(a), round6(b)]);
  }
  return out;
}

function intersectSpanLists(a, b) {
  if (!a.length || !b.length) return [];
  const out = [];
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    const lo = Math.max(a[i][0], b[j][0]);
    const hi = Math.min(a[i][1], b[j][1]);
    if (hi > lo + 1e-6) out.push([round6(lo), round6(hi)]);
    if (a[i][1] < b[j][1]) i++;
    else j++;
  }
  return out;
}

function subtractSpanList(base, sub) {
  if (!base.length) return [];
  if (!sub.length) return base;
  let cur = base;
  for (const [sa, sb] of sub) {
    const next = [];
    for (const [a, b] of cur) {
      if (sb <= a + 1e-6 || sa >= b - 1e-6) { next.push([a, b]); continue; }
      if (sa > a + 1e-6) next.push([a, round6(sa)]);
      if (sb < b - 1e-6) next.push([round6(sb), b]);
    }
    cur = next;
    if (!cur.length) break;
  }
  return cur;
}

function safeJson(s) {
  if (typeof s !== 'string') return s ?? null;
  try { return JSON.parse(s); } catch { return null; }
}

export function loadRunsIndex(store, project) {
  const rows = store.db.prepare(
    'SELECT id, event, time, extractor, tool, version, params, asset FROM runs WHERE project = ? ORDER BY event ASC',
  ).all(project);
  const byId = new Map();
  const byAssetExtractor = new Map();
  const byExtractor = new Map();
  const batchRunIds = [];
  for (const r of rows) {
    const rec = {
      id: r.id,
      event: r.event,
      time: r.time,
      extractor: r.extractor,
      tool: r.tool ?? null,
      version: r.version ?? null,
      params: safeJson(r.params) ?? {},
      asset: r.asset ?? null,
      assets: r.asset ? new Set([r.asset]) : new Set(),
    };
    byId.set(r.id, rec);
    if (r.asset) {
      const k = `${r.asset}\0${r.extractor}`;
      let arr = byAssetExtractor.get(k);
      if (!arr) { arr = []; byAssetExtractor.set(k, arr); }
      arr.push(rec);
    } else {
      batchRunIds.push(r.id);
    }
    let eArr = byExtractor.get(r.extractor);
    if (!eArr) { eArr = []; byExtractor.set(r.extractor, eArr); }
    eArr.push(rec);
  }
  if (batchRunIds.length) {
    for (let i = 0; i < batchRunIds.length; i += 500) {
      const chunk = batchRunIds.slice(i, i + 500);
      const links = store.db.prepare(
        `SELECT DISTINCT asset, run FROM observations WHERE project = ? AND asset IS NOT NULL AND run IN (${chunk.map(() => '?').join(',')})`,
      ).all(project, ...chunk);
      for (const l of links) {
        const rec = byId.get(l.run);
        if (!rec) continue;
        rec.assets.add(l.asset);
        const k = `${l.asset}\0${rec.extractor}`;
        let arr = byAssetExtractor.get(k);
        if (!arr) { arr = []; byAssetExtractor.set(k, arr); }
        if (!arr.includes(rec)) arr.push(rec);
      }
    }
    for (const arr of byAssetExtractor.values()) {
      if (arr.length > 1) arr.sort((a, b) => a.event - b.event);
    }
  }
  return { byId, byAssetExtractor, byExtractor };
}

export function analyzerMetaOfRun(run, fallbackName = null, derivedVersion = null) {
  if (!run) {
    return {
      name: fallbackName ?? 'unknown',
      tool: null,
      version: derivedVersion ?? null,
      run: null,
      params: null,
    };
  }
  return {
    name: run.extractor ?? fallbackName ?? 'unknown',
    tool: run.tool ?? null,
    version: run.version ?? null,
    run: run.id ?? null,
    params: run.params ?? {},
    ...(derivedVersion ? { derived_by: `${fallbackName ?? 'cut0.derived'}@${derivedVersion}` } : {}),
  };
}

// ---------- Per-layer time-ranged derivation engines (always keeping raw measurements) ----------

function labelCategory(normKey) {
  if (SUBJECT_LABELS.has(normKey)) return 'subject';
  if (ENV_LABELS.has(normKey)) return 'environment';
  if (PLACE_VISION_LABELS.has(normKey)) return 'place';
  return 'object';
}

export function deriveVisionLabelFacts(frames, assetId, assetDur, runMeta, obsId, obsTime) {
  if (!Array.isArray(frames) || !frames.length) return [];
  const byLabel = new Map();
  for (const fr of frames) {
    const t = Number(fr?.t);
    if (!Number.isFinite(t) || t < 0) continue;
    const fromS = round6(Math.max(0, t - 0.5));
    const toS = round6(assetDur > 0 ? Math.min(assetDur, t + 0.5) : t + 0.5);
    if (toS <= fromS) continue;
    const seenFrame = new Set();
    for (const pair of fr?.labels ?? []) {
      const rawKey = Array.isArray(pair) ? pair[0] : pair?.label;
      const conf = Array.isArray(pair) ? Number(pair[1]) : Number(pair?.score ?? pair?.confidence ?? 0);
      if (typeof rawKey !== 'string' || !rawKey.trim() || !Number.isFinite(conf) || conf < VISION_LABEL_FLOOR) continue;
      const normKey = rawKey.trim().toLowerCase().replace(/\s+/g, '_');
      if (seenFrame.has(normKey)) continue;
      seenFrame.add(normKey);
      let arr = byLabel.get(normKey);
      if (!arr) { arr = []; byLabel.set(normKey, arr); }
      arr.push({ fromS, toS, conf });
    }
  }
  const analyzer = analyzerMetaOfRun(runMeta, 'cut0.vision');
  const out = [];
  let idx = 0;
  for (const [normKey, spans] of byLabel) {
    spans.sort((a, b) => a.fromS - b.fromS || a.toS - b.toS);
    const merged = [];
    for (const sp of spans) {
      const cur = merged[merged.length - 1];
      if (!cur || sp.fromS > cur.toS + 1.1) {
        merged.push({ fromS: sp.fromS, toS: sp.toS, sum: sp.conf, max: sp.conf, min: sp.conf, frames: 1 });
      } else {
        if (sp.toS > cur.toS) cur.toS = sp.toS;
        cur.sum += sp.conf;
        if (sp.conf > cur.max) cur.max = sp.conf;
        if (sp.conf < cur.min) cur.min = sp.conf;
        cur.frames += 1;
      }
    }
    const display = cleanLabel(normKey);
    const category = labelCategory(normKey);
    for (const m of merged) {
      const meanConf = round3(m.sum / m.frames);
      const raw = {
        key: normKey,
        category,
        mean_confidence: meanConf,
        max_confidence: round3(m.max),
        min_confidence: round3(m.min),
        frames: m.frames,
      };
      out.push({
        id: `${obsId}:vlabel:${idx++}`,
        subject: rangeUri(assetId, String(m.fromS), String(m.toS)),
        asset: assetId,
        from_s: m.fromS,
        to_s: m.toS,
        kind: 'vision_label',
        label: display,
        value: raw,
        raw,
        confidence: meanConf,
        source: 'measured',
        checked: 'measured',
        checked_by: null,
        by: { kind: 'extractor', name: analyzer.name },
        analyzer,
        at: obsTime,
        note: null,
        class: 'D',
        observation: obsId,
      });
    }
  }
  return out;
}

function classifyCameraFrame(fr, ydifVal) {
  const moves = Array.isArray(fr?.moves) && fr.moves.length >= 2 ? fr.moves : null;
  const dx = moves && Number.isFinite(moves[0]) ? Number(moves[0]) : 0;
  const dy = moves && Number.isFinite(moves[1]) ? Number(moves[1]) : 0;
  const grow = typeof fr?.grow === 'number' && Number.isFinite(fr.grow) ? fr.grow : 0;
  const speed = Math.hypot(dx, dy);
  const absDx = Math.abs(dx);
  const absDy = Math.abs(dy);
  const absGrow = Math.abs(grow);

  let state = 'handheld';
  if (speed >= 0.65) {
    state = 'whip_pan';
  } else if (speed < 0.025 && absGrow < 0.03 && (ydifVal === null || ydifVal < 1.2)) {
    state = 'locked';
  } else if (absGrow >= 0.14 && absGrow >= speed * 0.75) {
    state = grow > 0 ? 'push_in' : 'pull_out';
  } else if (absDx >= 0.09 && absDx >= absDy * 1.6) {
    state = dx > 0 ? 'pan_right' : 'pan_left';
  } else if (absDy >= 0.09 && absDy >= absDx * 1.6) {
    state = dy > 0 ? 'tilt_down' : 'tilt_up';
  } else {
    state = 'handheld';
  }
  return { state, dx, dy, speed, grow, hasHomography: !!moves };
}

function meanYdifInWindow(ydif, a, b) {
  if (!ydif || !Array.isArray(ydif.values) || !ydif.values.length) return { mean: null, max: null };
  const times = ydif.times ?? [];
  const vals = ydif.values;
  let sum = 0;
  let max = -Infinity;
  let n = 0;
  for (let i = 1; i < vals.length; i++) {
    const t = times[i] ?? 0;
    if (t < a || t > b) continue;
    const v = Number(vals[i]);
    if (!Number.isFinite(v)) continue;
    sum += v;
    if (v > max) max = v;
    n++;
  }
  return n ? { mean: round2(sum / n), max: round2(max) } : { mean: null, max: null };
}

export function deriveCameraMotionFacts(frames, ydifVal, assetId, assetDur, visionRun, motionRun, obsId, obsTime) {
  if (!Array.isArray(frames) || !frames.length) return [];
  const samples = [];
  for (const fr of frames) {
    const t = Number(fr?.t);
    if (!Number.isFinite(t) || t < 0) continue;
    if (!Array.isArray(fr?.moves) && typeof fr?.grow !== 'number') continue;
    const fromS = round6(Math.max(0, t - 0.5));
    const toS = round6(assetDur > 0 ? Math.min(assetDur, t + 0.5) : t + 0.5);
    if (toS <= fromS) continue;
    const yd = meanYdifInWindow(ydifVal, fromS, toS);
    const cls = classifyCameraFrame(fr, yd.mean);
    samples.push({ t, fromS, toS, ...cls, ydifMean: yd.mean, ydifMax: yd.max });
  }
  if (!samples.length) return [];
  samples.sort((a, b) => a.t - b.t);

  // Merge adjacent seconds with the same camera motion state (and measure direction jitter within handheld/pan spans).
  const spans = [];
  for (const s of samples) {
    const prev = spans[spans.length - 1];
    if (prev && prev.state === s.state && s.fromS <= prev.toS + 0.6) {
      prev.toS = Math.max(prev.toS, s.toS);
      prev.items.push(s);
    } else {
      spans.push({ state: s.state, fromS: s.fromS, toS: s.toS, items: [s] });
    }
  }

  const baseAnalyzer = analyzerMetaOfRun(visionRun, 'cut0.camera-motion', DERIVED_ANALYZER_VERSION);
  const analyzer = {
    ...baseAnalyzer,
    name: 'cut0.camera-motion',
    tool: 'Vision homography + signalstats YDIF',
    version: `${DERIVED_ANALYZER_VERSION} (${visionRun?.version ?? 'vision'}${motionRun?.version ? `; ${motionRun.version}` : ''})`,
    derived_from_runs: [visionRun?.id, motionRun?.id].filter(Boolean),
  };

  return spans.map((sp, idx) => {
    const n = sp.items.length;
    const dxMean = round3(sp.items.reduce((a, x) => a + x.dx, 0) / n);
    const dyMean = round3(sp.items.reduce((a, x) => a + x.dy, 0) / n);
    const speedMean = round3(sp.items.reduce((a, x) => a + x.speed, 0) / n);
    const speedMax = round3(Math.max(...sp.items.map((x) => x.speed)));
    const growMean = round3(sp.items.reduce((a, x) => a + x.grow, 0) / n);
    const growMax = round3(Math.max(...sp.items.map((x) => Math.abs(x.grow))));
    // Direction jitter: fraction of adjacent frame pairs whose primary motion sign flips or changes angle sharply.
    let flips = 0;
    for (let i = 1; i < n; i++) {
      const a = sp.items[i - 1];
      const b = sp.items[i];
      if ((a.dx * b.dx < 0 && Math.abs(a.dx - b.dx) > 0.03) || (a.dy * b.dy < 0 && Math.abs(a.dy - b.dy) > 0.03)) flips++;
    }
    const jitter = n > 1 ? round3(flips / (n - 1)) : 0;
    const yds = sp.items.map((x) => x.ydifMean).filter((v) => typeof v === 'number');
    const ydMaxs = sp.items.map((x) => x.ydifMax).filter((v) => typeof v === 'number');
    const raw = {
      state: sp.state,
      dx_mean: dxMean,
      dy_mean: dyMean,
      speed_mean: speedMean,
      speed_max: speedMax,
      grow_mean: growMean,
      grow_max: growMax,
      direction_jitter: jitter,
      ...(yds.length ? { ydif_mean: round2(yds.reduce((a, b) => a + b, 0) / yds.length) } : {}),
      ...(ydMaxs.length ? { ydif_max: round2(Math.max(...ydMaxs)) } : {}),
      frames: n,
      unit: 'frame_fraction_per_s',
    };
    return {
      id: `${obsId}:cam:${idx}`,
      subject: rangeUri(assetId, String(sp.fromS), String(sp.toS)),
      asset: assetId,
      from_s: sp.fromS,
      to_s: sp.toS,
      kind: 'camera_motion',
      label: sp.state,
      value: raw,
      raw,
      confidence: null,
      source: 'measured',
      checked: 'measured',
      checked_by: null,
      by: { kind: 'extractor', name: analyzer.name },
      analyzer,
      at: obsTime,
      note: null,
      class: 'D',
      observation: obsId,
    };
  });
}

export function deriveMotionFacts(ydifVal, heldVal, assetId, assetDur, motionRun, ydifObsId, heldObsId, obsTime) {
  const out = [];
  const analyzer = analyzerMetaOfRun(motionRun, 'cut0.motion');

  if (ydifVal && Array.isArray(ydifVal.values) && ydifVal.values.length > 1) {
    const times = ydifVal.times ?? [];
    const vals = ydifVal.values;
    const maxSec = Math.max(1, Math.ceil(assetDur || times[times.length - 1] || 1));
    const buckets = new Map();
    for (let i = 1; i < vals.length; i++) {
      const t = Number(times[i] ?? 0);
      const v = Number(vals[i]);
      if (!Number.isFinite(t) || !Number.isFinite(v)) continue;
      const sec = Math.max(0, Math.min(maxSec - 1, Math.floor(t)));
      let arr = buckets.get(sec);
      if (!arr) { arr = []; buckets.set(sec, arr); }
      arr.push(v);
    }
    const secRows = [];
    for (const [sec, arr] of [...buckets.entries()].sort((a, b) => a[0] - b[0])) {
      const mean = arr.reduce((a, b) => a + b, 0) / arr.length;
      const max = Math.max(...arr);
      const min = Math.min(...arr);
      const level = mean < 0.5 ? 'still' : mean < 2.0 ? 'gentle' : mean < 8.0 ? 'active' : 'fast';
      secRows.push({ sec, fromS: sec, toS: round6(assetDur > 0 ? Math.min(assetDur, sec + 1) : sec + 1), level, vals: arr, mean, max, min });
    }
    const merged = [];
    for (const row of secRows) {
      const prev = merged[merged.length - 1];
      if (prev && prev.level === row.level && row.fromS <= prev.toS + 0.1) {
        prev.toS = Math.max(prev.toS, row.toS);
        prev.vals.push(...row.vals);
      } else {
        merged.push({ level: row.level, fromS: row.fromS, toS: row.toS, vals: [...row.vals] });
      }
    }
    merged.forEach((m, idx) => {
      const sorted = [...m.vals].sort((a, b) => a - b);
      const p95 = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))];
      const raw = {
        level: m.level,
        ydif_mean: round2(m.vals.reduce((a, b) => a + b, 0) / m.vals.length),
        ydif_max: round2(sorted[sorted.length - 1]),
        ydif_min: round2(sorted[0]),
        ydif_p95: round2(p95),
        frames: m.vals.length,
        unit: 'mean_luma_diff_8bit',
      };
      out.push({
        id: `${ydifObsId}:mot:${idx}`,
        subject: rangeUri(assetId, String(m.fromS), String(m.toS)),
        asset: assetId,
        from_s: m.fromS,
        to_s: m.toS,
        kind: 'motion_level',
        label: m.level,
        value: raw,
        raw,
        confidence: null,
        source: 'measured',
        checked: 'measured',
        checked_by: null,
        by: { kind: 'extractor', name: analyzer.name },
        analyzer,
        at: obsTime,
        note: null,
        class: 'D',
        observation: ydifObsId,
      });
    });
  }

  if (heldVal && Array.isArray(heldVal.frames) && heldVal.frames.length) {
    heldVal.frames.forEach((hf, idx) => {
      const t = Number(hf?.t);
      if (!Number.isFinite(t) || t < 0) return;
      const fromS = round6(t);
      const toS = round6(assetDur > 0 ? Math.min(assetDur, t + 0.05) : t + 0.05);
      const raw = {
        frame: hf.frame ?? null,
        ydif: typeof hf.ydif === 'number' ? round2(hf.ydif) : null,
        around_median_ydif: typeof hf.around === 'number' ? round2(hf.around) : null,
        ratio: typeof hf.ydif === 'number' && typeof hf.around === 'number' && hf.around > 0 ? round3(hf.ydif / hf.around) : null,
        unit: 'mean_luma_diff_8bit',
      };
      out.push({
        id: `${heldObsId}:stutter:${idx}`,
        subject: rangeUri(assetId, String(fromS), String(toS)),
        asset: assetId,
        from_s: fromS,
        to_s: toS,
        kind: 'motion_stutter',
        label: 'held frame',
        value: raw,
        raw,
        confidence: null,
        source: 'measured',
        checked: 'measured',
        checked_by: null,
        by: { kind: 'extractor', name: analyzer.name },
        analyzer,
        at: obsTime,
        note: null,
        class: 'D',
        observation: heldObsId,
      });
    });
  }
  return out;
}

export function deriveLoudnessFacts(momentaryVal, summaryVal, assetId, assetDur, loudRun, momObsId, obsTime) {
  const out = [];
  const analyzer = analyzerMetaOfRun(loudRun, 'cut0.loudness');
  const integrated = typeof summaryVal?.integrated === 'number' ? summaryVal.integrated : null;
  const lra = typeof summaryVal?.lra === 'number' ? summaryVal.lra : null;
  const truePeak = typeof summaryVal?.true_peak === 'number' ? summaryVal.true_peak : null;

  if (momentaryVal && Array.isArray(momentaryVal.values) && momentaryVal.values.length) {
    const t0 = Number(momentaryVal.t0 ?? 0.4);
    const step = Number(momentaryVal.step ?? 0.05);
    const vals = momentaryVal.values;
    const bySec = new Map();
    const clipSpans = [];
    for (let i = 0; i < vals.length; i++) {
      const v = Number(vals[i]);
      const tEnd = t0 + i * step;
      const tMid = Math.max(0, tEnd - 0.2);
      const sec = Math.floor(tMid);
      if (!Number.isFinite(v)) continue;
      let arr = bySec.get(sec);
      if (!arr) { arr = []; bySec.set(sec, arr); }
      arr.push(v);
      if (v >= -3.0) {
        const last = clipSpans[clipSpans.length - 1];
        if (last && tMid <= last.toS + 0.5) {
          last.toS = round6(Math.max(last.toS, tEnd));
          if (v > last.peak) last.peak = v;
          last.samples += 1;
        } else {
          clipSpans.push({ fromS: round6(Math.max(0, tEnd - 0.4)), toS: round6(tEnd), peak: v, samples: 1 });
        }
      }
    }
    const secRows = [];
    for (const [sec, arr] of [...bySec.entries()].sort((a, b) => a[0] - b[0])) {
      const valid = arr.filter((x) => x > -119);
      const mean = valid.length ? 10 * Math.log10(valid.reduce((s, x) => s + 10 ** (x / 10), 0) / valid.length) : -120;
      const peak = valid.length ? Math.max(...valid) : -120;
      const min = valid.length ? Math.min(...valid) : -120;
      const band = mean <= -45 ? 'silent' : mean <= -26 ? 'quiet' : mean <= -15 ? 'normal' : mean <= -9 ? 'loud' : 'very_loud';
      secRows.push({ fromS: sec, toS: round6(assetDur > 0 ? Math.min(assetDur, sec + 1) : sec + 1), band, valid, peak, min, count: arr.length });
    }
    const merged = [];
    for (const row of secRows) {
      const prev = merged[merged.length - 1];
      if (prev && prev.band === row.band && row.fromS <= prev.toS + 0.1) {
        prev.toS = Math.max(prev.toS, row.toS);
        prev.valid.push(...row.valid);
        prev.peak = Math.max(prev.peak, row.peak);
        prev.min = Math.min(prev.min, row.min);
        prev.count += row.count;
      } else {
        merged.push({ band: row.band, fromS: row.fromS, toS: row.toS, valid: [...row.valid], peak: row.peak, min: row.min, count: row.count });
      }
    }
    merged.forEach((m, idx) => {
      const mean = m.valid.length ? round2(10 * Math.log10(m.valid.reduce((s, x) => s + 10 ** (x / 10), 0) / m.valid.length)) : -120;
      const raw = {
        band: m.band,
        mean_lufs: mean,
        peak_lufs: round2(m.peak),
        min_lufs: round2(m.min),
        samples: m.count,
        ...(integrated !== null ? { integrated_lufs: integrated } : {}),
        ...(lra !== null ? { lra_lu: lra } : {}),
        ...(truePeak !== null ? { true_peak_dbfs: truePeak } : {}),
        unit: 'LUFS',
      };
      out.push({
        id: `${momObsId}:loud:${idx}`,
        subject: rangeUri(assetId, String(m.fromS), String(m.toS)),
        asset: assetId,
        from_s: m.fromS,
        to_s: m.toS,
        kind: 'loudness_level',
        label: m.band,
        value: raw,
        raw,
        confidence: null,
        source: 'measured',
        checked: 'measured',
        checked_by: null,
        by: { kind: 'extractor', name: analyzer.name },
        analyzer,
        at: obsTime,
        note: null,
        class: 'D',
        observation: momObsId,
      });
    });

    if (clipSpans.length) {
      clipSpans.forEach((cs, idx) => {
        const raw = {
          peak_momentary_lufs: round2(cs.peak),
          ...(truePeak !== null ? { true_peak_dbfs: truePeak } : {}),
          samples: cs.samples,
          unit: 'dBFS/LUFS',
        };
        out.push({
          id: `${momObsId}:clip:${idx}`,
          subject: rangeUri(assetId, String(cs.fromS), String(cs.toS)),
          asset: assetId,
          from_s: cs.fromS,
          to_s: cs.toS,
          kind: 'audio_clipping',
          label: truePeak !== null && truePeak > 0 ? 'true peak clip' : 'hot peak',
          value: raw,
          raw,
          confidence: null,
          source: 'measured',
          checked: 'measured',
          checked_by: null,
          by: { kind: 'extractor', name: analyzer.name },
          analyzer,
          at: obsTime,
          note: null,
          class: 'D',
          observation: momObsId,
        });
      });
    } else if (truePeak !== null && truePeak >= -0.5 && assetDur > 0) {
      // Locate peak momentary second so even a transient true-peak clip stays tied to its peak time range.
      let bestIdx = 0;
      let bestVal = -Infinity;
      for (let i = 0; i < vals.length; i++) {
        if (vals[i] > bestVal) { bestVal = vals[i]; bestIdx = i; }
      }
      const pkT = Math.max(0, t0 + bestIdx * step - 0.2);
      const fromS = round6(Math.max(0, pkT - 0.5));
      const toS = round6(Math.min(assetDur, pkT + 0.5));
      const raw = {
        true_peak_dbfs: truePeak,
        peak_momentary_lufs: Number.isFinite(bestVal) ? round2(bestVal) : null,
        integrated_lufs: integrated,
        unit: 'dBTP',
      };
      out.push({
        id: `${momObsId}:tpclip:0`,
        subject: rangeUri(assetId, String(fromS), String(toS)),
        asset: assetId,
        from_s: fromS,
        to_s: toS,
        kind: 'audio_clipping',
        label: truePeak > 0 ? 'true peak over 0 dBTP' : 'near clipping',
        value: raw,
        raw,
        confidence: null,
        source: 'measured',
        checked: 'measured',
        checked_by: null,
        by: { kind: 'extractor', name: analyzer.name },
        analyzer,
        at: obsTime,
        note: null,
        class: 'D',
        observation: momObsId,
      });
    }
  }
  return out;
}

export function deriveVisualQualityFacts(frames, assetId, assetDur, visionRun, obsId, obsTime) {
  if (!Array.isArray(frames) || !frames.length) return [];
  const analyzer = analyzerMetaOfRun(visionRun, 'cut0.vision');
  const rows = [];
  for (const fr of frames) {
    const t = Number(fr?.t);
    if (!Number.isFinite(t) || t < 0) continue;
    const hasAes = typeof fr?.aesthetics === 'number' && Number.isFinite(fr.aesthetics);
    const hasQual = fr?.quality && typeof fr.quality === 'object';
    if (!hasAes && !hasQual) continue;
    const fromS = round6(Math.max(0, t - 0.5));
    const toS = round6(assetDur > 0 ? Math.min(assetDur, t + 0.5) : t + 0.5);
    if (toS <= fromS) continue;
    let tier = 'medium_aesthetic';
    if (fr.utility === true) tier = 'utility_frame';
    else if (hasAes && fr.aesthetics >= 0.3) tier = 'high_aesthetic';
    else if (hasAes && fr.aesthetics < -0.1) tier = 'low_aesthetic';
    rows.push({ fromS, toS, tier, aes: hasAes ? fr.aesthetics : null, utility: !!fr.utility, q: hasQual ? fr.quality : null });
  }
  if (!rows.length) return [];
  rows.sort((a, b) => a.fromS - b.fromS);

  const merged = [];
  for (const r of rows) {
    const prev = merged[merged.length - 1];
    if (prev && prev.tier === r.tier && r.fromS <= prev.toS + 0.6) {
      prev.toS = Math.max(prev.toS, r.toS);
      prev.items.push(r);
    } else {
      merged.push({ tier: r.tier, fromS: r.fromS, toS: r.toS, items: [r] });
    }
  }

  return merged.map((m, idx) => {
    const aesVals = m.items.map((x) => x.aes).filter((v) => v !== null);
    const qVals = m.items.map((x) => x.q).filter(Boolean);
    const raw = {
      tier: m.tier,
      ...(aesVals.length ? {
        aesthetics_mean: round3(aesVals.reduce((a, b) => a + b, 0) / aesVals.length),
        aesthetics_max: round3(Math.max(...aesVals)),
        aesthetics_min: round3(Math.min(...aesVals)),
      } : {}),
      utility_frames: m.items.filter((x) => x.utility).length,
      frames: m.items.length,
      ...(qVals.length ? {
        luma_mean: round2(qVals.reduce((a, x) => a + (x.luma_mean ?? 0), 0) / qVals.length),
        sharpness_mean: round2(qVals.reduce((a, x) => a + (x.sharpness ?? 0), 0) / qVals.length),
        clip_high_max: round3(Math.max(...qVals.map((x) => x.clip_high ?? 0))),
        clip_low_max: round3(Math.max(...qVals.map((x) => x.clip_low ?? 0))),
        saturation_mean: round3(qVals.reduce((a, x) => a + (x.saturation ?? 0), 0) / qVals.length),
        warmth_mean: round3(qVals.reduce((a, x) => a + (x.warmth ?? 0), 0) / qVals.length),
      } : {}),
    };
    return {
      id: `${obsId}:vqual:${idx}`,
      subject: rangeUri(assetId, String(m.fromS), String(m.toS)),
      asset: assetId,
      from_s: m.fromS,
      to_s: m.toS,
      kind: 'visual_quality',
      label: m.tier,
      value: raw,
      raw,
      confidence: null,
      source: 'measured',
      checked: 'measured',
      checked_by: null,
      by: { kind: 'extractor', name: analyzer.name },
      analyzer,
      at: obsTime,
      note: null,
      class: 'D',
      observation: obsId,
    };
  });
}

export function deriveShotChangeFacts(frames, assetId, visionRun, obsId, obsTime) {
  if (!Array.isArray(frames) || frames.length < 2) return [];
  const analyzer = analyzerMetaOfRun(visionRun, 'cut0.vision');
  const out = [];
  for (let i = 1; i < frames.length; i++) {
    const ch = Number(frames[i]?.change);
    const t = Number(frames[i]?.t);
    const prevT = Number(frames[i - 1]?.t);
    if (!Number.isFinite(ch) || !Number.isFinite(t) || ch < SHOT_CHANGE_THRESHOLD) continue;
    const fromS = round6(Number.isFinite(prevT) ? prevT : Math.max(0, t - 1));
    const toS = round6(t);
    const raw = { feature_print_distance: round3(ch), threshold: SHOT_CHANGE_THRESHOLD };
    out.push({
      id: `${obsId}:cut:${out.length}`,
      subject: rangeUri(assetId, String(fromS), String(toS)),
      asset: assetId,
      from_s: fromS,
      to_s: toS,
      kind: 'shot_change',
      label: ch >= 0.95 ? 'hard visual change' : 'visual shift',
      value: raw,
      raw,
      confidence: round3(Math.min(1, ch)),
      source: 'measured',
      checked: 'measured',
      checked_by: null,
      by: { kind: 'extractor', name: analyzer.name },
      analyzer,
      at: obsTime,
      note: null,
      class: 'D',
      observation: obsId,
    });
  }
  return out;
}

function framingFromMeasurements(faceHMax, humanHMax, peopleCount) {
  if (faceHMax >= 0.45) return 'extreme_closeup';
  if (faceHMax >= 0.25) return 'closeup';
  if (faceHMax >= 0.14) return 'medium_closeup';
  if (faceHMax >= 0.08 || humanHMax >= 0.45) return 'medium';
  if (faceHMax > 0 || humanHMax > 0 || peopleCount > 0) return 'wide';
  return 'wide';
}

export function deriveShotFramingFacts(visionFrames, faceFrames, assetId, assetDur, visionRun, facesRun, obsId, obsTime) {
  const bySec = new Map();
  const ensure = (sec) => {
    let e = bySec.get(sec);
    if (!e) { e = { sec, faceHeights: [], faceAreas: [], humanHeights: [], centerOffsets: [], faceCount: 0, peopleCount: 0 }; bySec.set(sec, e); }
    return e;
  };
  for (const fr of visionFrames ?? []) {
    const t = Number(fr?.t);
    if (!Number.isFinite(t) || t < 0) continue;
    const e = ensure(Math.floor(t));
    e.peopleCount = Math.max(e.peopleCount, Number(fr?.people ?? 0));
    e.faceCount = Math.max(e.faceCount, Number(fr?.faces ?? 0));
    for (const fb of fr?.face_boxes ?? []) {
      const b = Array.isArray(fb) ? fb : fb?.box;
      if (Array.isArray(b) && b.length >= 4 && Number.isFinite(b[3])) {
        e.faceHeights.push(b[3]);
        e.faceAreas.push(b[2] * b[3]);
        e.centerOffsets.push(Math.hypot((b[0] + b[2] / 2) - 0.5, (b[1] + b[3] / 2) - 0.5));
      }
    }
    for (const hb of fr?.human_boxes ?? []) {
      if (Array.isArray(hb) && hb.length >= 4 && Number.isFinite(hb[3])) e.humanHeights.push(hb[3]);
    }
  }
  for (const fr of faceFrames ?? []) {
    const t = Number(fr?.t);
    if (!Number.isFinite(t) || t < 0) continue;
    const e = ensure(Math.floor(t));
    const list = Array.isArray(fr?.faces) ? fr.faces : [];
    e.faceCount = Math.max(e.faceCount, list.length);
    for (const f of list) {
      const b = f?.box;
      if (Array.isArray(b) && b.length >= 4 && Number.isFinite(b[3])) {
        e.faceHeights.push(b[3]);
        e.faceAreas.push(b[2] * b[3]);
        e.centerOffsets.push(Math.hypot((b[0] + b[2] / 2) - 0.5, (b[1] + b[3] / 2) - 0.5));
      }
    }
  }
  if (!bySec.size) return [];

  const rows = [];
  for (const e of [...bySec.values()].sort((a, b) => a.sec - b.sec)) {
    const fhMax = e.faceHeights.length ? Math.max(...e.faceHeights) : 0;
    const hhMax = e.humanHeights.length ? Math.max(...e.humanHeights) : 0;
    const scale = framingFromMeasurements(fhMax, hhMax, e.peopleCount);
    const fromS = round6(e.sec);
    const toS = round6(assetDur > 0 ? Math.min(assetDur, e.sec + 1) : e.sec + 1);
    if (toS <= fromS) continue;
    rows.push({ fromS, toS, scale, ...e, fhMax, hhMax });
  }
  const merged = [];
  for (const r of rows) {
    const prev = merged[merged.length - 1];
    if (prev && prev.scale === r.scale && r.fromS <= prev.toS + 0.6) {
      prev.toS = Math.max(prev.toS, r.toS);
      prev.items.push(r);
    } else {
      merged.push({ scale: r.scale, fromS: r.fromS, toS: r.toS, items: [r] });
    }
  }

  const baseRun = facesRun ?? visionRun;
  const analyzer = {
    ...analyzerMetaOfRun(baseRun, 'cut0.shot-framing', DERIVED_ANALYZER_VERSION),
    name: 'cut0.shot-framing',
    tool: 'Vision face/human box scale',
    version: `${DERIVED_ANALYZER_VERSION} (${[visionRun?.version, facesRun?.version].filter(Boolean).join('; ') || 'vision'})`,
    derived_from_runs: [visionRun?.id, facesRun?.id].filter(Boolean),
  };

  return merged.map((m, idx) => {
    const allFH = m.items.flatMap((x) => x.faceHeights);
    const allFA = m.items.flatMap((x) => x.faceAreas);
    const allHH = m.items.flatMap((x) => x.humanHeights);
    const allCO = m.items.flatMap((x) => x.centerOffsets);
    const raw = {
      scale: m.scale,
      face_height_max: allFH.length ? round3(Math.max(...allFH)) : 0,
      face_height_mean: allFH.length ? round3(allFH.reduce((a, b) => a + b, 0) / allFH.length) : 0,
      face_area_max: allFA.length ? round3(Math.max(...allFA)) : 0,
      face_count_max: Math.max(...m.items.map((x) => x.faceCount)),
      people_count_max: Math.max(...m.items.map((x) => x.peopleCount)),
      ...(allHH.length ? { human_height_max: round3(Math.max(...allHH)) } : {}),
      ...(allCO.length ? { center_offset_mean: round3(allCO.reduce((a, b) => a + b, 0) / allCO.length) } : {}),
      frames: m.items.length,
      unit: 'frame_fraction',
    };
    return {
      id: `${obsId}:frame:${idx}`,
      subject: rangeUri(assetId, String(m.fromS), String(m.toS)),
      asset: assetId,
      from_s: m.fromS,
      to_s: m.toS,
      kind: 'shot_framing',
      label: m.scale,
      value: raw,
      raw,
      confidence: null,
      source: 'measured',
      checked: 'measured',
      checked_by: null,
      by: { kind: 'extractor', name: analyzer.name },
      analyzer,
      at: obsTime,
      note: null,
      class: 'D',
      observation: obsId,
    };
  });
}

export function deriveSpeechSilenceFacts(windows, speechRanges, assetId, assetDur, soundRun, obsId, obsTime) {
  if (!Array.isArray(windows) || !windows.length) return [];
  const analyzer = analyzerMetaOfRun(soundRun, 'cut0.sound');
  const quietWins = [];
  for (const w of windows) {
    const t = Number(w?.t);
    const d = Number(w?.d) > 0 ? Number(w.d) : 1;
    const sp = Number(w?.speech ?? 0);
    if (!Number.isFinite(t) || t < 0 || sp >= SPEECH_GATE) continue;
    const fromS = round6(t);
    const toS = round6(assetDur > 0 ? Math.min(assetDur, t + d) : t + d);
    if (toS <= fromS) continue;
    const prev = quietWins[quietWins.length - 1];
    if (prev && fromS <= prev.toS + 0.1) {
      prev.toS = Math.max(prev.toS, toS);
      prev.maxSpeech = Math.max(prev.maxSpeech, sp);
      prev.sumSpeech += sp;
      prev.windows += 1;
    } else {
      quietWins.push({ fromS, toS, maxSpeech: sp, sumSpeech: sp, windows: 1 });
    }
  }
  const speechMerged = mergeSpans(speechRanges ?? []);
  const out = [];
  let idx = 0;
  for (const qw of quietWins) {
    const clean = subtractSpanList([[qw.fromS, qw.toS]], speechMerged);
    for (const [a, b] of clean) {
      if (b - a < MIN_SILENCE_S) continue;
      const raw = {
        speech_conf_max: round3(qw.maxSpeech),
        speech_conf_mean: round3(qw.sumSpeech / qw.windows),
        duration_s: round2(b - a),
        windows: qw.windows,
      };
      out.push({
        id: `${obsId}:nospeech:${idx++}`,
        subject: rangeUri(assetId, String(a), String(b)),
        asset: assetId,
        from_s: a,
        to_s: b,
        kind: 'speech_silence',
        label: 'no speech',
        value: raw,
        raw,
        confidence: round3(1 - qw.maxSpeech),
        source: 'measured',
        checked: 'measured',
        checked_by: null,
        by: { kind: 'extractor', name: analyzer.name },
        analyzer,
        at: obsTime,
        note: null,
        class: 'D',
        observation: obsId,
      });
    }
  }
  return out;
}

// Merge SoundAnalysis windows into contiguous sound_event spans with raw metrics and analyzer provenance.
export function deriveSoundEventFacts(windows, assetId, soundRun, obsId, obsTime) {
  if (!Array.isArray(windows) || !windows.length) return [];
  const analyzer = analyzerMetaOfRun(soundRun, 'cut0.sound');
  const byLabel = new Map();
  for (const w of windows) {
    const t = Number(w?.t);
    const d = Number(w?.d) > 0 ? Number(w.d) : 1;
    const sp = Number(w?.speech ?? 0);
    if (!Number.isFinite(t) || t < 0) continue;
    const tEnd = round6(t + d);
    const seenWin = new Set();
    for (const pair of w?.top ?? []) {
      if (!Array.isArray(pair) || pair.length < 2) continue;
      const rawLabel = String(pair[0] ?? '').trim();
      const conf = Number(pair[1]);
      if (!rawLabel || !Number.isFinite(conf) || conf < SOUND_EVENT_FLOOR) continue;
      const label = cleanLabel(rawLabel);
      if (seenWin.has(label)) continue;
      seenWin.add(label);
      let arr = byLabel.get(label);
      if (!arr) { arr = []; byLabel.set(label, arr); }
      arr.push({ fromS: round6(t), toS: tEnd, conf, speech: sp });
    }
  }
  const events = [];
  for (const [label, spans] of byLabel) {
    spans.sort((a, b) => a.fromS - b.fromS || a.toS - b.toS);
    let cur = null;
    for (const sp of spans) {
      if (!cur || sp.fromS > cur.toS + SOUND_MERGE_GAP_S) {
        if (cur) events.push(cur);
        cur = { label, fromS: sp.fromS, toS: sp.toS, sumConf: sp.conf, maxConf: sp.conf, speechMax: sp.speech, count: 1 };
      } else {
        if (sp.toS > cur.toS) cur.toS = sp.toS;
        cur.sumConf += sp.conf;
        if (sp.conf > cur.maxConf) cur.maxConf = sp.conf;
        if (sp.speech > cur.speechMax) cur.speechMax = sp.speech;
        cur.count += 1;
      }
    }
    if (cur) events.push(cur);
  }
  events.sort((a, b) => a.fromS - b.fromS || b.maxConf - a.maxConf || a.label.localeCompare(b.label));
  return events.map((e, idx) => {
    const meanConf = round3(e.sumConf / e.count);
    const raw = {
      mean_confidence: meanConf,
      max_confidence: round3(e.maxConf),
      speech_conf_max: round3(e.speechMax),
      windows: e.count,
    };
    return {
      id: `${obsId}:sound:${idx}`,
      subject: rangeUri(assetId, String(e.fromS), String(e.toS)),
      asset: assetId,
      from_s: e.fromS,
      to_s: e.toS,
      kind: 'sound_event',
      label: e.label,
      value: { max_confidence: raw.max_confidence, windows: raw.windows },
      raw,
      confidence: meanConf,
      source: 'measured',
      checked: 'measured',
      checked_by: null,
      by: { kind: 'extractor', name: analyzer.name },
      analyzer,
      at: obsTime,
      note: null,
      class: 'D',
      observation: obsId,
    };
  });
}

export function deriveVlmShotFacts(vlmRows, assetId, assetDur) {
  if (!Array.isArray(vlmRows) || !vlmRows.length) return [];
  const out = [];
  for (const r of vlmRows) {
    const v = r.value && typeof r.value === 'object' ? r.value : null;
    if (!v) continue;
    const fromS = round6(Math.max(0, Number.isFinite(r.in_s) ? r.in_s : Number(v.from_s ?? 0)));
    const rawTo = Number.isFinite(r.out_s) ? r.out_s : Number(v.to_s ?? assetDur);
    const toS = round6(Math.max(fromS + 0.05, assetDur > 0 ? Math.min(assetDur, rawTo) : rawTo));
    const an = analyzerMetaOfRun(r.runMeta, r.extractor || 'cut0.vlm');
    const backend = v.backend ?? r.runMeta?.params?.backend ?? null;
    const model = v.model ?? r.runMeta?.params?.model ?? null;
    const pass = v.pass ?? r.runMeta?.params?.pass ?? 'clip';
    const raw = {
      shot_description: String(v.shot_description ?? ''),
      action: String(v.action ?? ''),
      framing: String(v.framing ?? ''),
      camera_motion: String(v.camera_motion ?? ''),
      place_setting: String(v.place_setting ?? ''),
      ocr_signs: Array.isArray(v.ocr_signs) ? v.ocr_signs : [],
      lighting: String(v.lighting ?? ''),
      expression: String(v.expression ?? ''),
      wardrobe: String(v.wardrobe ?? ''),
      quality_notes: String(v.quality_notes ?? ''),
      backend,
      model,
      pass,
      ...(Array.isArray(v.keyframes_s) ? { keyframes_s: v.keyframes_s } : {}),
      ...(typeof v.cost_usd === 'number' ? { cost_usd: v.cost_usd } : {}),
    };
    out.push({
      id: r.id,
      subject: rangeUri(assetId, r.t_in ?? String(fromS), r.t_out ?? String(toS)),
      asset: assetId,
      from_s: fromS,
      to_s: toS,
      kind: 'vlm_shot',
      label: raw.shot_description || raw.action || 'vlm shot',
      value: raw,
      raw,
      confidence: null,
      source: 'measured',
      checked: 'measured',
      checked_by: null,
      by: { kind: 'extractor', name: an.name },
      analyzer: { ...an, backend, model, pass },
      at: r.time,
      note: null,
      class: 'D',
      observation: r.id,
    });
  }
  return out;
}

function summarizeVlmFacts(vlmFacts) {
  if (!Array.isArray(vlmFacts) || !vlmFacts.length) return null;
  const backends = [...new Set(vlmFacts.map((f) => f.raw?.backend).filter(Boolean))];
  const models = [...new Set(vlmFacts.map((f) => f.raw?.model).filter(Boolean))];
  const passes = [...new Set(vlmFacts.map((f) => f.raw?.pass).filter(Boolean))];
  // Prefer cloud clip-pass for the top-level summary when present, falling back to any cloud then local.
  const rank = (f) => (f.raw?.backend === 'cloud' ? 4 : 1) + (f.raw?.pass === 'clip' ? 2 : 0);
  const sorted = [...vlmFacts].sort((a, b) => rank(b) - rank(a) || a.from_s - b.from_s);
  const primary = sorted[0].raw;
  const allSigns = [...new Set(vlmFacts.flatMap((f) => (Array.isArray(f.raw?.ocr_signs) ? f.raw.ocr_signs : [])).filter(Boolean))].slice(0, 20);
  return {
    backends,
    models,
    passes,
    primary_backend: primary.backend ?? null,
    primary_model: primary.model ?? null,
    shot_description: primary.shot_description,
    action: primary.action,
    framing: primary.framing,
    camera_motion: primary.camera_motion,
    place_setting: primary.place_setting,
    ocr_signs: allSigns,
    lighting: primary.lighting,
    expression: primary.expression,
    wardrobe: primary.wardrobe,
    quality_notes: primary.quality_notes,
    segments: vlmFacts.map((f) => ({
      id: f.id,
      from_s: f.from_s,
      to_s: f.to_s,
      backend: f.raw.backend,
      model: f.raw.model,
      pass: f.raw.pass,
      run: f.analyzer?.run ?? null,
      shot_description: f.raw.shot_description,
      action: f.raw.action,
      framing: f.raw.framing,
      camera_motion: f.raw.camera_motion,
      place_setting: f.raw.place_setting,
      ocr_signs: f.raw.ocr_signs,
      lighting: f.raw.lighting,
      expression: f.raw.expression,
      wardrobe: f.raw.wardrobe,
      quality_notes: f.raw.quality_notes,
    })),
  };
}

// ---------- Memoized per-project rich clip & moment analysis index ----------

// Per-store, per-(project, visKey) incremental per-asset profile cache.
// Invalidates individual assets ONLY when their observations, holds, or project person/place names
// change, never on unrelated story, branch, checkpoint, post, or ask writes.
const profileCache = new WeakMap();

const WANT_OBS_BASE = [
  'vision.frames', 'vision.labels', 'vision.people', 'vision.faces', 'vision.faces_reid',
  'vlm.shot',
  'motion.ydif', 'motion.held', 'motion.summary',
  'loudness.momentary', 'loudness.summary',
  'sound.windows', 'sound.speech',
  'speech.text', 'speech.turn',
  'segment.moment',
  'meta.camera', 'meta.taken',
  'music.beats', 'music.tempo', 'music.section', 'music.mark', 'music.phrase', 'music.entry', 'music.ending',
];

function watermarkRow(db, sql, ...args) {
  const r = db.prepare(sql).get(...args);
  return { m: Number(r?.m ?? 0), c: Number(r?.c ?? 0) };
}

function wmKey(r) { return `${r.m}:${r.c}`; }

function readProfileWatermarks(store, project, facesEnabled) {
  const db = store.db;
  const obs = watermarkRow(db, 'SELECT COALESCE(MAX(event), 0) AS m, COUNT(*) AS c FROM observations WHERE project = ?', project);
  const faceObs = facesEnabled
    ? watermarkRow(db, "SELECT COALESCE(MAX(event), 0) AS m, COUNT(*) AS c FROM observations WHERE project = ? AND name IN ('vision.faces', 'vision.faces_reid', 'fcp.file')", project)
    : { m: 0, c: 0 };
  const runs = watermarkRow(db, 'SELECT COALESCE(MAX(event), 0) AS m, COUNT(*) AS c FROM runs WHERE project = ?', project);
  const holds = watermarkRow(db, 'SELECT COALESCE(MAX(event), 0) AS m, COUNT(*) AS c FROM holds');
  const assetPaths = watermarkRow(db, 'SELECT COALESCE(MAX(event), 0) AS m, COUNT(*) AS c FROM asset_paths WHERE project = ?', project);
  const assets = watermarkRow(db, 'SELECT COALESCE(MAX(event), 0) AS m, COUNT(*) AS c FROM assets');
  const personNames = watermarkRow(db, 'SELECT COALESCE(MAX(event), 0) AS m, COUNT(*) AS c FROM person_names WHERE project = ?', project);
  const placeNames = watermarkRow(db, 'SELECT COALESCE(MAX(event), 0) AS m, COUNT(*) AS c FROM place_names WHERE project = ?', project);
  const scenes = watermarkRow(db, 'SELECT COALESCE(MAX(event), 0) AS m, COUNT(*) AS c FROM scenes WHERE project = ?', project);
  const sceneChanges = watermarkRow(db, 'SELECT COALESCE(MAX(event), 0) AS m, COUNT(*) AS c FROM scene_changes WHERE project = ?', project);
  const branches = watermarkRow(db, 'SELECT COALESCE(MAX(event), 0) AS m, COUNT(*) AS c FROM branches WHERE project = ?', project);
  const picks = watermarkRow(db, "SELECT COALESCE(MAX(event), 0) AS m, COUNT(*) AS c FROM precedents WHERE project = ? AND kind = 'pick'", project);
  return {
    obs,
    obsKey: wmKey(obs),
    runsKey: wmKey(runs),
    holdKey: wmKey(holds),
    assetKey: `${wmKey(assetPaths)}|${wmKey(assets)}`,
    facesKey: `${facesEnabled ? 1 : 0}|${wmKey(faceObs)}|${wmKey(holds)}|${wmKey(personNames)}|${wmKey(assets)}`,
    placeNamesKey: wmKey(placeNames),
    filmUsesKey: `${wmKey(scenes)}|${wmKey(sceneChanges)}|${wmKey(branches)}|${wmKey(picks)}|${wmKey(obs)}|${wmKey(holds)}`,
  };
}

export function profileCacheStats(store, project, reader = OWNER_READER) {
  const isOwner = !!reader.owner;
  const visKey = isOwner
    ? 'O'
    : `${reader.seen?.(project, 'D') !== false ? 1 : 0}${reader.seen?.(project, 'P') ? 1 : 0}${canSeeSpeech(reader, project, 'P') ? 1 : 0}`;
  const slot = profileCache.get(store)?.get(`${project}\0${visKey}`);
  return slot ? { ...slot.stats, cached_assets: slot.perAsset.size } : null;
}

export function projectClipProfiles(store, project, reader = OWNER_READER) {
  const isOwner = !!reader.owner;
  const visKey = isOwner
    ? 'O'
    : `${reader.seen?.(project, 'D') !== false ? 1 : 0}${reader.seen?.(project, 'P') ? 1 : 0}${canSeeSpeech(reader, project, 'P') ? 1 : 0}`;
  const key = `${project}\0${visKey}`;
  const facesEnabled = store.settingOf(project, 'vision.faces') === true;
  const wm = readProfileWatermarks(store, project, facesEnabled);

  let storeMap = profileCache.get(store);
  if (!storeMap) {
    storeMap = new Map();
    profileCache.set(store, storeMap);
  }
  let pc = storeMap.get(key);
  if (!pc) {
    if (storeMap.size >= MAX_CACHE) storeMap.clear();
    pc = {
      obsMaxEv: -1,
      obsCount: -1,
      obsKey: null,
      runsKey: null,
      holdKey: null,
      assetKey: null,
      facesKey: null,
      placeNamesKey: null,
      filmUsesKey: null,
      runsIdx: null,
      assets: [],
      assetById: new Map(),
      faceOut: { enabled: false, clusters: [] },
      peopleIndex: [],
      peopleByAsset: new Map(),
      placeNameMap: new Map(),
      filmUses: new Map(),
      perAsset: new Map(), // assetId -> { assetSig, holdSig, peopleSig, placeSig, clip, facts }
      result: null,
      stats: { hits: 0, partial_rebuilds: 0, full_rebuilds: 0, assets_built: 0 },
    };
    storeMap.set(key, pc);
  }

  // 1. Exact fast path: nothing relevant changed at all (checkpoints, posts, asks, rulings, etc.).
  if (
    pc.result
    && pc.obsKey === wm.obsKey
    && pc.runsKey === wm.runsKey
    && pc.holdKey === wm.holdKey
    && pc.assetKey === wm.assetKey
    && pc.facesKey === wm.facesKey
    && pc.placeNamesKey === wm.placeNamesKey
    && pc.filmUsesKey === wm.filmUsesKey
  ) {
    pc.stats.hits += 1;
    return pc.result;
  }

  const db = store.db;
  const heldOf = (id) => (typeof store.heldOf === 'function' ? store.heldOf(id) : null);
  const muted = mutedBy(store);

  const coreChanged = (
    !pc.result
    || pc.obsKey !== wm.obsKey
    || pc.runsKey !== wm.runsKey
    || pc.holdKey !== wm.holdKey
    || pc.assetKey !== wm.assetKey
    || pc.facesKey !== wm.facesKey
  );

  // 2. Story-only or place-name-only cheap overlay path (zero observation reads, zero fact derivations!).
  if (!coreChanged) {
    if (pc.placeNamesKey !== wm.placeNamesKey) {
      pc.placeNameMap = store.placeNameMap?.(project) ?? new Map();
      pc.placeNamesKey = wm.placeNamesKey;
      if (isOwner) {
        for (const entry of pc.perAsset.values()) {
          const cell = entry.clip.place_cell ?? null;
          entry.clip.place_name = cell ? (pc.placeNameMap.get(cell)?.name ?? null) : null;
        }
      }
    }
    if (pc.filmUsesKey !== wm.filmUsesKey) {
      pc.filmUses = filmUsesByAsset(store, project, reader);
      pc.filmUsesKey = wm.filmUsesKey;
      for (const [aid, entry] of pc.perAsset) {
        const fu = pc.filmUses.get(aid) ?? null;
        entry.clip.in_film = !!fu;
        entry.clip.film_seconds = fu ? round2(fu.s) : 0;
      }
    }
    pc.stats.hits += 1;
    return pc.result;
  }

  // 3. Incremental or cold rebuild of dirty assets only.
  const cold = !pc.result || wm.obs.c < pc.obsCount || pc.obsMaxEv < 0;
  if (cold) pc.stats.full_rebuilds += 1;
  else pc.stats.partial_rebuilds += 1;

  if (cold || pc.runsKey !== wm.runsKey) {
    pc.runsIdx = loadRunsIndex(store, project);
    pc.runsKey = wm.runsKey;
  }
  const runsIdx = pc.runsIdx;

  if (cold || pc.assetKey !== wm.assetKey) {
    pc.assets = store.listAssets(project).filter((a) => a.type !== 'sequence');
    pc.assetById = new Map(pc.assets.map((a) => [a.id, a]));
  }
  const assets = pc.assets;

  if (cold || pc.placeNamesKey !== wm.placeNamesKey) {
    pc.placeNameMap = store.placeNameMap?.(project) ?? new Map();
    pc.placeNamesKey = wm.placeNamesKey;
  }
  const placeNameMap = pc.placeNameMap;

  if (cold || pc.filmUsesKey !== wm.filmUsesKey) {
    pc.filmUses = filmUsesByAsset(store, project, reader);
    pc.filmUsesKey = wm.filmUsesKey;
  }
  const filmUses = pc.filmUses;

  if (cold || pc.facesKey !== wm.facesKey) {
    const faceOut = facesEnabled ? facesOfProject(store, project, { reader }) : { enabled: false, clusters: [] };
    const personNameMap = store.personNameMap?.(project) ?? new Map();
    const peopleByAsset = new Map();
    const peopleIndex = [];
    for (const cl of faceOut.clusters ?? []) {
      const namedRow = personNameMap.get(cl.id) ?? null;
      const visibleName = namedRow && (isOwner || reader.seen?.(project, namedRow.class)) ? namedRow.name : null;
      const clipsList = (cl.clips ?? []).filter((c) => {
        const hold = heldOf(c.asset);
        return isOwner || hold !== true;
      });
      peopleIndex.push({
        id: cl.id,
        name: visibleName,
        named: !!visibleName,
        recurring: !!cl.recurring,
        clip_count: clipsList.length,
        appearance_count: cl.appearance_count,
        total_seconds: cl.total_seconds ?? round2(clipsList.reduce((s, c) => s + c.seconds, 0)),
        mean_distance: cl.mean_distance ?? null,
        ...(cl.box_height_mean !== undefined ? { box_height_mean: cl.box_height_mean } : {}),
        ...(isOwner && cl.sample_still ? { sample_still: cl.sample_still } : {}),
        ...(isOwner && cl.sample_box ? { sample_box: cl.sample_box } : {}),
        clips: clipsList,
      });
      for (const c of clipsList) {
        let arr = peopleByAsset.get(c.asset);
        if (!arr) { arr = []; peopleByAsset.set(c.asset, arr); }
        arr.push({
          id: cl.id,
          name: visibleName,
          named: !!visibleName,
          recurring: !!cl.recurring,
          seconds: c.seconds,
          appearances: c.appearances,
          ranges: c.ranges,
          ...(c.box_height_mean !== undefined ? { box_height_mean: c.box_height_mean } : {}),
        });
      }
    }
    pc.faceOut = faceOut;
    pc.peopleIndex = peopleIndex;
    pc.peopleByAsset = peopleByAsset;
    pc.facesKey = wm.facesKey;
  }
  const faceOut = pc.faceOut;
  const peopleIndex = pc.peopleIndex;
  const peopleByAsset = pc.peopleByAsset;

  // Determine exact set of dirty assets whose per-asset derived facts must be (re)computed.
  const dirtyAssets = new Set();
  const liveIds = new Set();
  if (cold) {
    pc.perAsset.clear();
    for (const a of assets) {
      liveIds.add(a.id);
      if (isOwner || heldOf(a.id) !== true) dirtyAssets.add(a.id);
    }
  } else {
    // Assets with new observations since pc.obsMaxEv
    if (pc.obsKey !== wm.obsKey) {
      const changedObs = db.prepare(
        'SELECT DISTINCT asset FROM observations WHERE project = ? AND event > ? AND asset IS NOT NULL',
      ).all(project, pc.obsMaxEv);
      for (const r of changedObs) dirtyAssets.add(r.asset);
    }
    for (const a of assets) {
      liveIds.add(a.id);
      const hold = heldOf(a.id);
      if (!isOwner && hold === true) {
        pc.perAsset.delete(a.id);
        continue;
      }
      const prev = pc.perAsset.get(a.id);
      if (!prev) {
        dirtyAssets.add(a.id);
        continue;
      }
      const aSig = `${a.type}|${a.duration ?? ''}|${a.taken ?? ''}|${a.created ?? ''}|${a.codec ?? ''}|${a.width ?? ''}x${a.height ?? ''}`;
      if (prev.assetSig !== aSig) { dirtyAssets.add(a.id); continue; }
      if (pc.holdKey !== wm.holdKey) {
        const hSig = JSON.stringify(hold ?? null);
        if (prev.holdSig !== hSig) { dirtyAssets.add(a.id); continue; }
      }
      const pSig = JSON.stringify(peopleByAsset.get(a.id) ?? []);
      if (prev.peopleSig !== pSig) { dirtyAssets.add(a.id); continue; }
      // Refresh cheap overlays on clean cached entries
      const fu = filmUses.get(a.id) ?? null;
      prev.clip.in_film = !!fu;
      prev.clip.film_seconds = fu ? round2(fu.s) : 0;
      if (isOwner) {
        const cell = prev.clip.place_cell ?? null;
        prev.clip.place_name = cell ? (placeNameMap.get(cell)?.name ?? null) : null;
      }
    }
    for (const oldId of [...pc.perAsset.keys()]) {
      if (!liveIds.has(oldId)) pc.perAsset.delete(oldId);
    }
  }

  // Pull newest observations per (asset, name) ONLY for dirty assets!
  const WANT_OBS = isOwner ? [...WANT_OBS_BASE, 'meta.place'] : WANT_OBS_BASE;
  const obsByAsset = new Map();
  if (dirtyAssets.size > 0) {
    const dirtyList = [...dirtyAssets].filter((id) => pc.assetById.has(id));
    const fetchAll = cold || dirtyList.length >= Math.max(64, Math.floor(assets.length * 0.5));
    const topRun = new Map();
    const ingestRows = (rows) => {
      for (const r of rows) {
        if (!fetchAll && !dirtyAssets.has(r.asset)) continue;
        let k = `${r.asset}\0${r.name}`;
        if (r.name === 'vlm.shot') {
          const rm = runsIdx.byId.get(r.run);
          const bk = rm?.params?.backend ?? '';
          const ps = rm?.params?.pass ?? 'clip';
          const mr = Array.isArray(rm?.params?.moment_range) ? rm.params.moment_range.map((x) => Math.round(Number(x) * 4) / 4).join('-') : '';
          k = `${r.asset}\0${r.name}\0${bk}\0${ps}\0${mr}`;
        }
        const rn = Number(String(r.run).slice(1));
        const cur = topRun.get(k);
        if (cur === undefined) topRun.set(k, rn);
        else if (rn !== cur) continue;
        let am = obsByAsset.get(r.asset);
        if (!am) { am = new Map(); obsByAsset.set(r.asset, am); }
        let arr = am.get(r.name);
        if (!arr) { arr = []; am.set(r.name, arr); }
        arr.push(r);
      }
    };
    const obsPlaceholders = WANT_OBS.map(() => '?').join(',');
    if (fetchAll) {
      const rows = db.prepare(`
        SELECT id, time, run, extractor, asset, t_in, t_out, in_s, out_s, name, class, value
        FROM observations
        WHERE project = ? AND asset IS NOT NULL AND name IN (${obsPlaceholders})
        ORDER BY CAST(substr(run, 2) AS INTEGER) DESC, event DESC
      `).all(project, ...WANT_OBS);
      ingestRows(rows);
    } else {
      for (let i = 0; i < dirtyList.length; i += 200) {
        const chunk = dirtyList.slice(i, i + 200);
        const rows = db.prepare(`
          SELECT id, time, run, extractor, asset, t_in, t_out, in_s, out_s, name, class, value
          FROM observations
          WHERE project = ? AND asset IN (${chunk.map(() => '?').join(',')}) AND name IN (${obsPlaceholders})
          ORDER BY CAST(substr(run, 2) AS INTEGER) DESC, event DESC
        `).all(project, ...chunk, ...WANT_OBS);
        ingestRows(rows);
      }
    }
  }

  for (const aid of dirtyAssets) {
    const a = pc.assetById.get(aid);
    if (!a) { pc.perAsset.delete(aid); continue; }
    const hold = heldOf(a.id);
    if (!isOwner && hold === true) { pc.perAsset.delete(aid); continue; }
    pc.stats.assets_built += 1;
    const dur = Number(a.duration) || 0;
    const am = obsByAsset.get(a.id) ?? new Map();

    const readOne = (name) => {
      const r = am.get(name)?.[0];
      if (!r) return null;
      if (!canSeeClass(reader, project, r.class, name.startsWith('speech.'))) return null;
      const val = safeJson(r.value);
      if (val === null) return null;
      const obj = { id: r.id, name: r.name, run: r.run, time: r.time, extractor: r.extractor, class: r.class, about: r.in_s !== null && r.out_s !== null ? { asset: a.id, in_s: r.in_s, out_s: r.out_s } : null, value: val };
      const safe = isOwner ? obj : underHold(obj, hold, muted);
      return safe ? { ...safe, runMeta: runsIdx.byId.get(r.run) ?? null } : null;
    };
    const readMany = (name) => {
      const list = am.get(name) ?? [];
      const out = [];
      for (const r of list) {
        if (!canSeeClass(reader, project, r.class, name.startsWith('speech.'))) continue;
        if (!isOwner && Array.isArray(hold) && r.in_s !== null && r.out_s !== null) {
          if ((name.startsWith('music.') || name.startsWith('speech.')) && heardHeld(hold, muted(r.run))) continue;
          if (overlaps(...heardRange(name, r.in_s, r.out_s), hold)) continue;
        }
        const val = safeJson(r.value);
        if (val === null) continue;
        out.push({ id: r.id, name: r.name, run: r.run, time: r.time, extractor: r.extractor, class: r.class, t_in: r.t_in, t_out: r.t_out, in_s: r.in_s, out_s: r.out_s, value: val, runMeta: runsIdx.byId.get(r.run) ?? null });
      }
      out.sort((x, y) => (x.in_s ?? 0) - (y.in_s ?? 0));
      return out;
    };

    const vf = readOne('vision.frames');
    const vfaces = facesEnabled ? readOne('vision.faces') : null;
    const vfacesReid = facesEnabled ? readOne('vision.faces_reid') : null;
    const mydif = readOne('motion.ydif');
    const mheld = readOne('motion.held');
    const msum = readOne('motion.summary');
    const lmom = readOne('loudness.momentary');
    const lsum = readOne('loudness.summary');
    const swin = readOne('sound.windows');
    const sspeech = readOne('sound.speech');
    const camObs = readOne('meta.camera');
    const takenObs = readOne('meta.taken');
    const placeObs = isOwner ? readOne('meta.place') : null;
    const mBeats = readOne('music.beats');
    const mTempo = readOne('music.tempo');

    const speechRows = readMany('speech.text');
    const turnRows = readMany('speech.turn');
    const segRows = readMany('segment.moment');
    const vlmRows = readMany('vlm.shot');
    const musicSections = readMany('music.section');
    const musicMarks = readMany('music.mark');
    const musicPhrases = readMany('music.phrase');
    const musicEntries = readMany('music.entry');
    const musicEndings = readMany('music.ending');

    const assetFacts = [];

    // Vision derived facts
    const vLabelFacts = vf ? deriveVisionLabelFacts(vf.value.frames, a.id, dur, vf.runMeta, vf.id, vf.time) : [];
    const camMotFacts = vf ? deriveCameraMotionFacts(vf.value.frames, mydif?.value ?? null, a.id, dur, vf.runMeta, mydif?.runMeta ?? null, vf.id, vf.time) : [];
    const qualFacts = vf ? deriveVisualQualityFacts(vf.value.frames, a.id, dur, vf.runMeta, vf.id, vf.time) : [];
    const cutFacts = vf ? deriveShotChangeFacts(vf.value.frames, a.id, vf.runMeta, vf.id, vf.time) : [];
    const framingFacts = (vf || vfaces) ? deriveShotFramingFacts(vf?.value?.frames ?? [], vfaces?.value?.frames ?? [], a.id, dur, vf?.runMeta ?? null, vfaces?.runMeta ?? null, vf?.id ?? vfaces?.id, vf?.time ?? vfaces?.time) : [];

    // Motion & Loudness derived facts
    const motFacts = (mydif || mheld) ? deriveMotionFacts(mydif?.value ?? null, mheld?.value ?? null, a.id, dur, mydif?.runMeta ?? mheld?.runMeta ?? null, mydif?.id ?? mheld?.id, mheld?.id ?? mydif?.id, mydif?.time ?? mheld?.time) : [];
    const loudFacts = lmom ? deriveLoudnessFacts(lmom.value, lsum?.value ?? null, a.id, dur, lmom.runMeta, lmom.id, lmom.time) : [];

    // Sound & Speech-silence derived facts
    const soundFacts = swin ? deriveSoundEventFacts(swin.value.windows, a.id, swin.runMeta, swin.id, swin.time) : [];
    const speechRangesAll = speechRows.filter((s) => s.in_s !== null && s.out_s !== null).map((s) => [s.in_s, s.out_s]);
    const silenceFacts = swin ? deriveSpeechSilenceFacts(swin.value.windows, speechRangesAll, a.id, dur, swin.runMeta, swin.id, swin.time) : [];
    const vlmFacts = deriveVlmShotFacts(vlmRows, a.id, dur);

    assetFacts.push(...vLabelFacts, ...camMotFacts, ...qualFacts, ...cutFacts, ...framingFacts, ...motFacts, ...loudFacts, ...soundFacts, ...silenceFacts, ...vlmFacts);

    // Segment moments (with raw measurements & provenance)
    for (const seg of segRows) {
      if (seg.in_s === null || seg.out_s === null) continue;
      const an = analyzerMetaOfRun(seg.runMeta, seg.extractor);
      const whyList = Array.isArray(seg.value?.why) ? seg.value.why : [];
      const raw = {
        why: whyList,
        motion_ydif: typeof seg.value?.motion === 'number' ? seg.value.motion : null,
        loudness_lufs: typeof seg.value?.loudness === 'number' ? seg.value.loudness : null,
        speech_share: typeof seg.value?.speech === 'number' ? seg.value.speech : null,
        sound_top: seg.value?.sound ?? null,
      };
      assetFacts.push({
        id: seg.id,
        subject: rangeUri(a.id, seg.t_in ?? String(seg.in_s), seg.t_out ?? String(seg.out_s)),
        asset: a.id,
        from_s: round6(seg.in_s),
        to_s: round6(seg.out_s),
        kind: 'moment',
        label: whyList.length ? whyList.join(', ') : 'moment',
        value: seg.value,
        raw,
        confidence: null,
        source: 'measured',
        checked: 'measured',
        checked_by: null,
        by: { kind: 'extractor', name: an.name },
        analyzer: an,
        at: seg.time,
        note: null,
        class: seg.class,
        observation: seg.id,
      });
    }

    // Speech text & speaker turns (Class P gated)
    for (const sp of speechRows) {
      if (sp.in_s === null || sp.out_s === null) continue;
      const an = analyzerMetaOfRun(sp.runMeta, sp.extractor);
      const words = Array.isArray(sp.value?.words) ? sp.value.words : [];
      const durSp = Math.max(0.05, sp.out_s - sp.in_s);
      const raw = {
        word_count: words.length,
        words_per_s: round2(words.length / durSp),
        duration_s: round2(durSp),
        speaker: sp.value?.speaker ?? null,
        locale: sp.value?.locale ?? null,
      };
      assetFacts.push({
        id: sp.id,
        subject: rangeUri(a.id, sp.t_in ?? String(sp.in_s), sp.t_out ?? String(sp.out_s)),
        asset: a.id,
        from_s: round6(sp.in_s),
        to_s: round6(sp.out_s),
        kind: 'speech',
        label: sp.value?.speaker ?? 'speech',
        value: {
          text: sp.value?.text ?? '',
          ...(sp.value?.speaker ? { speaker: sp.value.speaker } : {}),
          words: words.length,
          locale: sp.value?.locale ?? null,
        },
        raw,
        confidence: null,
        source: 'measured',
        checked: 'measured',
        checked_by: null,
        by: { kind: 'extractor', name: an.name },
        analyzer: an,
        at: sp.time,
        note: null,
        class: 'P',
        observation: sp.id,
      });
    }
    for (const tr of turnRows) {
      if (tr.in_s === null || tr.out_s === null) continue;
      const an = analyzerMetaOfRun(tr.runMeta, tr.extractor);
      const raw = { speaker: tr.value?.speaker ?? null, words_count: tr.value?.words_count ?? 0, duration_s: round2(tr.out_s - tr.in_s) };
      assetFacts.push({
        id: tr.id,
        subject: rangeUri(a.id, tr.t_in ?? String(tr.in_s), tr.t_out ?? String(tr.out_s)),
        asset: a.id,
        from_s: round6(tr.in_s),
        to_s: round6(tr.out_s),
        kind: 'speaker_turn',
        label: tr.value?.speaker ?? 'speaker',
        value: tr.value,
        raw,
        confidence: null,
        source: 'measured',
        checked: 'measured',
        checked_by: null,
        by: { kind: 'extractor', name: an.name },
        analyzer: an,
        at: tr.time,
        note: null,
        class: 'P',
        observation: tr.id,
      });
    }

    // Music observations (section, mark, phrase, entry, ending) with BPM/beats raw enrichment
    const beatsArr = Array.isArray(mBeats?.value?.beats) ? mBeats.value.beats : [];
    const downbeatsArr = Array.isArray(mBeats?.value?.downbeats) ? mBeats.value.downbeats : [];
    const bpmVal = typeof mTempo?.value?.bpm === 'number' ? mTempo.value.bpm : null;
    const meterVal = mBeats?.value?.meter ?? mTempo?.value?.meter ?? null;

    for (const ms of musicSections) {
      if (ms.in_s === null || ms.out_s === null) continue;
      const an = analyzerMetaOfRun(ms.runMeta, ms.extractor);
      const secBeats = beatsArr.filter((t) => t >= ms.in_s && t < ms.out_s).length;
      const secDownbeats = downbeatsArr.filter((t) => t >= ms.in_s && t < ms.out_s).length;
      const raw = {
        section: ms.value?.n ?? null,
        level_db: ms.value?.level_db ?? null,
        confidence: ms.value?.confidence ?? null,
        beat_count: secBeats,
        downbeat_count: secDownbeats,
        ...(bpmVal !== null ? { bpm: bpmVal } : {}),
        ...(meterVal !== null ? { meter: meterVal } : {}),
      };
      assetFacts.push({
        id: ms.id,
        subject: rangeUri(a.id, ms.t_in ?? String(ms.in_s), ms.t_out ?? String(ms.out_s)),
        asset: a.id,
        from_s: round6(ms.in_s),
        to_s: round6(ms.out_s),
        kind: 'music_section',
        label: ms.value?.n ? `section ${ms.value.n}` : 'section',
        value: ms.value,
        raw,
        confidence: typeof ms.value?.confidence === 'number' ? ms.value.confidence : null,
        source: 'measured',
        checked: 'measured',
        checked_by: null,
        by: { kind: 'extractor', name: an.name },
        analyzer: an,
        at: ms.time,
        note: null,
        class: ms.class,
        observation: ms.id,
      });
    }
    for (const [kindName, list, labelFn] of [
      ['music_mark', musicMarks, (v) => v?.kind ?? 'mark'],
      ['music_phrase', musicPhrases, (v) => (v?.bars ? `${v.bars}-bar phrase` : 'phrase')],
      ['music_entry', musicEntries, (v) => v?.kind ?? 'entry'],
      ['music_ending', musicEndings, (v) => v?.kind ?? 'ending'],
    ]) {
      for (const mo of list) {
        if (mo.in_s === null || mo.out_s === null) continue;
        const an = analyzerMetaOfRun(mo.runMeta, mo.extractor);
        const raw = { ...mo.value, ...(bpmVal !== null ? { bpm: bpmVal } : {}), ...(meterVal !== null ? { meter: meterVal } : {}) };
        assetFacts.push({
          id: mo.id,
          subject: rangeUri(a.id, mo.t_in ?? String(mo.in_s), mo.t_out ?? String(mo.out_s)),
          asset: a.id,
          from_s: round6(mo.in_s),
          to_s: round6(mo.out_s),
          kind: kindName,
          label: labelFn(mo.value),
          value: mo.value,
          raw,
          confidence: typeof mo.value?.confidence === 'number' ? mo.value.confidence : null,
          source: 'measured',
          checked: 'measured',
          checked_by: null,
          by: { kind: 'extractor', name: an.name },
          analyzer: an,
          at: mo.time,
          note: null,
          class: mo.class,
          observation: mo.id,
        });
      }
    }

    // Face appearances for this asset (with improved clustering provenance & box ratios)
    const clipPeople = peopleByAsset.get(a.id) ?? [];
    if (facesEnabled && clipPeople.length) {
      const activeFaceObs = (faceOut.clustering?.embedding_source === 'cut0.faces-reid' && vfacesReid) ? vfacesReid : vfaces;
      const fRun = activeFaceObs?.runMeta ?? null;
      const fAlgo = faceOut.clustering?.algorithm ?? FACE_CLUSTERING_VERSION;
      const fExt = faceOut.clustering?.embedding_source ?? 'cut0.faces';
      const fAn = {
        ...analyzerMetaOfRun(fRun, fExt, fAlgo),
        clustering: fAlgo,
      };
      for (const cp of clipPeople) {
        cp.ranges.forEach(([fa, fb], idx) => {
          const raw = {
            person: cp.id,
            ...(cp.name ? { name: cp.name } : {}),
            recurring: cp.recurring,
            appearances: cp.appearances,
            ...(cp.box_height_mean !== undefined ? { box_height_mean: cp.box_height_mean } : {}),
          };
          assetFacts.push({
            id: `face:${cp.id}:${a.id}:${idx}`,
            subject: rangeUri(a.id, String(fa), String(fb)),
            asset: a.id,
            from_s: round6(fa),
            to_s: round6(fb),
            kind: 'face_appearance',
            label: cp.name ?? cp.id,
            value: { person: cp.id, ...(cp.name ? { name: cp.name } : {}), appearances: cp.appearances },
            raw,
            confidence: null,
            source: 'measured',
            checked: 'measured',
            checked_by: null,
            by: { kind: 'extractor', name: fExt },
            analyzer: fAn,
            at: activeFaceObs?.time ?? null,
            note: null,
            class: 'D',
          });
        });
      }
    }

    // Filter out any derived facts inside partial holds for non-owner readers.
    const safeAssetFacts = isOwner || !Array.isArray(hold)
      ? assetFacts
      : assetFacts.filter((f) => !overlaps(f.from_s, f.to_s, hold));

    // ---- Build compact clip-level & moment-level summary (for /api/board/media & queryFootage) ----
    // Seen summary (grouped by label, sorted by frames * mean_confidence)
    const seenByLbl = new Map();
    for (const f of vLabelFacts) {
      let e = seenByLbl.get(f.label);
      if (!e) { e = { label: f.label, key: f.raw.key, category: f.raw.category, sumScore: 0, maxScore: 0, frames: 0, ranges: [] }; seenByLbl.set(f.label, e); }
      e.sumScore += f.raw.mean_confidence * f.raw.frames;
      e.maxScore = Math.max(e.maxScore, f.raw.max_confidence);
      e.frames += f.raw.frames;
      e.ranges.push([round2(f.from_s), round2(f.to_s)]);
    }
    const seenSummary = [...seenByLbl.values()]
      .sort((x, y) => y.sumScore - x.sumScore || x.label.localeCompare(y.label))
      .slice(0, 12)
      .map((e) => ({
        label: e.label,
        category: e.category,
        score: round3(e.sumScore / Math.max(1, e.frames)),
        max_score: round3(e.maxScore),
        frames: e.frames,
        ranges: e.ranges,
      }));

    // Sound summary
    const soundByLbl = new Map();
    for (const f of soundFacts) {
      let e = soundByLbl.get(f.label);
      if (!e) { e = { label: f.label, sumConf: 0, maxConf: 0, windows: 0, ranges: [] }; soundByLbl.set(f.label, e); }
      e.sumConf += f.raw.mean_confidence * f.raw.windows;
      e.maxConf = Math.max(e.maxConf, f.raw.max_confidence);
      e.windows += f.raw.windows;
      e.ranges.push([round2(f.from_s), round2(f.to_s)]);
    }
    const soundTop = [...soundByLbl.values()]
      .sort((x, y) => y.sumConf - x.sumConf || x.label.localeCompare(y.label))
      .slice(0, 8)
      .map((e) => ({
        label: e.label,
        confidence: round3(e.sumConf / Math.max(1, e.windows)),
        max_confidence: round3(e.maxConf),
        windows: e.windows,
        ranges: e.ranges,
      }));
    const speechSeconds = typeof sspeech?.value?.seconds === 'number' ? round2(sspeech.value.seconds) : 0;
    const speechShare = dur > 0 ? round3(Math.min(1, speechSeconds / dur)) : 0;
    const hasLaughter = soundFacts.some((f) => /laugh|giggl|chuckl/i.test(f.label));

    // Motion & Camera Motion summary
    const camStateDur = new Map();
    let camSpeedSum = 0;
    let camGrowSum = 0;
    let camFrames = 0;
    for (const f of camMotFacts) {
      camStateDur.set(f.label, (camStateDur.get(f.label) ?? 0) + (f.to_s - f.from_s));
      camSpeedSum += (f.raw.speed_mean ?? 0) * (f.raw.frames ?? 1);
      camGrowSum += (f.raw.grow_mean ?? 0) * (f.raw.frames ?? 1);
      camFrames += (f.raw.frames ?? 1);
    }
    const camStates = [...camStateDur.entries()].sort((x, y) => y[1] - x[1]).map(([state, seconds]) => ({ state, seconds: round2(seconds) }));
    const ydifVals = Array.isArray(mydif?.value?.values) ? mydif.value.values.slice(1).filter(Number.isFinite) : [];
    const computedMedianYdif = ydifVals.length
      ? (() => { const s = [...ydifVals].sort((x, y) => x - y); return round2(s[Math.floor(s.length / 2)]); })()
      : null;
    const motionSummary = (msum || ydifVals.length || camStates.length)
      ? {
        median_ydif: typeof msum?.value?.median === 'number' ? round2(msum.value.median) : computedMedianYdif,
        max_ydif: ydifVals.length ? round2(Math.max(...ydifVals)) : null,
        held_frames: Number(mheld?.value?.count ?? 0),
        camera_dominant: camStates[0]?.state ?? null,
        camera_speed_mean: camFrames ? round3(camSpeedSum / camFrames) : null,
        camera_grow_mean: camFrames ? round3(camGrowSum / camFrames) : null,
        camera_states: camStates,
      }
      : null;

    // Loudness summary
    const momVals = Array.isArray(lmom?.value?.values) ? lmom.value.values.filter((x) => Number.isFinite(x) && x > -119) : [];
    const peakMom = momVals.length ? round2(Math.max(...momVals)) : null;
    const loudnessSummary = (lsum || peakMom !== null)
      ? {
        integrated_lufs: typeof lsum?.value?.integrated === 'number' ? lsum.value.integrated : null,
        lra_lu: typeof lsum?.value?.lra === 'number' ? lsum.value.lra : null,
        true_peak_dbfs: typeof lsum?.value?.true_peak === 'number' ? lsum.value.true_peak : null,
        peak_momentary_lufs: peakMom,
        clipping: typeof lsum?.value?.true_peak === 'number' ? lsum.value.true_peak >= -0.5 : (peakMom !== null && peakMom >= -3.0),
      }
      : null;

    // Quality & Framing summary
    const vfFrames = vf?.value?.frames ?? [];
    const aesAll = vfFrames.map((f) => f.aesthetics).filter((x) => typeof x === 'number' && Number.isFinite(x));
    const framingDur = new Map();
    for (const f of framingFacts) framingDur.set(f.label, (framingDur.get(f.label) ?? 0) + (f.to_s - f.from_s));
    const framingSorted = [...framingDur.entries()].sort((x, y) => y[1] - x[1]);
    const v6Qual = vfFrames.map((f) => f.quality).filter(Boolean);
    const qualitySummary = (aesAll.length || framingSorted.length || v6Qual.length)
      ? {
        aesthetics_mean: aesAll.length ? round3(aesAll.reduce((x, y) => x + y, 0) / aesAll.length) : null,
        aesthetics_max: aesAll.length ? round3(Math.max(...aesAll)) : null,
        aesthetics_min: aesAll.length ? round3(Math.min(...aesAll)) : null,
        utility_frames: vfFrames.filter((f) => f.utility === true).length,
        shot_changes: cutFacts.length,
        framing_dominant: framingSorted[0]?.[0] ?? null,
        ...(v6Qual.length ? {
          sharpness_mean: round2(v6Qual.reduce((s, q) => s + (q.sharpness ?? 0), 0) / v6Qual.length),
          luma_mean: round2(v6Qual.reduce((s, q) => s + (q.luma_mean ?? 0), 0) / v6Qual.length),
          warmth_mean: round3(v6Qual.reduce((s, q) => s + (q.warmth ?? 0), 0) / v6Qual.length),
        } : {}),
      }
      : null;

    // Per-moment rich breakdown (things seen, people, motion, loudness, sound, camera_motion, quality)
    const momentsRich = segRows
      .filter((s) => s.in_s !== null && s.out_s !== null && s.out_s > s.in_s)
      .map((s) => {
        const a0 = round6(s.in_s);
        const b0 = round6(s.out_s);
        const ov = (f) => f.from_s < b0 - 1e-6 && f.to_s > a0 + 1e-6;
        const mSeen = [...new Set(vLabelFacts.filter(ov).sort((x, y) => (y.confidence ?? 0) - (x.confidence ?? 0)).map((f) => f.label))].slice(0, 6);
        const mPeople = clipPeople
          .filter((p) => p.ranges.some(([pa, pb]) => pa < b0 && pb > a0))
          .map((p) => ({ id: p.id, ...(p.name ? { name: p.name } : {}) }));
        const mCam = camMotFacts.filter(ov);
        const mSound = [...new Set(soundFacts.filter(ov).map((f) => f.label))].slice(0, 5);
        const mQual = qualFacts.filter(ov);
        const mFrame = framingFacts.filter(ov);
        const aesList = mQual.map((q) => q.raw?.aesthetics_mean).filter((v) => typeof v === 'number');
        const mLoud = loudFacts.filter((f) => f.kind === 'loudness_level' && ov(f));
        const peakL = mLoud.length ? Math.max(...mLoud.map((l) => l.raw.peak_lufs ?? -120)) : null;
        const mVlm = vlmFacts
          .filter(ov)
          .sort((x, y) => ((y.raw?.pass === 'moment' ? 4 : 0) + (y.raw?.backend === 'cloud' ? 2 : 0)) - ((x.raw?.pass === 'moment' ? 4 : 0) + (x.raw?.backend === 'cloud' ? 2 : 0)))[0] ?? null;
        return {
          id: s.id,
          in_s: a0,
          out_s: b0,
          duration_s: round2(b0 - a0),
          why: Array.isArray(s.value?.why) ? s.value.why : [],
          seen: mSeen,
          people: mPeople,
          sound: mSound,
          speech_share: typeof s.value?.speech === 'number' ? s.value.speech : null,
          motion: {
            ydif_mean: typeof s.value?.motion === 'number' ? s.value.motion : null,
            camera: mCam[0]?.label ?? null,
            speed_mean: mCam[0]?.raw?.speed_mean ?? null,
          },
          loudness: {
            mean_lufs: typeof s.value?.loudness === 'number' ? s.value.loudness : null,
            ...(peakL !== null && peakL > -119 ? { peak_lufs: round2(peakL) } : {}),
          },
          framing: mFrame[0]?.label ?? mVlm?.raw?.framing ?? null,
          ...(aesList.length ? { aesthetics_mean: round3(aesList.reduce((x, y) => x + y, 0) / aesList.length) } : {}),
          ...(mVlm ? { vlm_description: mVlm.raw.shot_description, vlm_action: mVlm.raw.action, vlm_backend: mVlm.raw.backend } : {}),
        };
      });

    // Analyzers provenance summary for this clip (each layer's latest analyzer, version, run, and total run count)
    const analyzers = {};
    for (const [extName, layerKey] of [
      ['cut0.vision', 'vision'],
      ['cut0.faces', 'faces'],
      ['cut0.faces-reid', 'faces_reid'],
      ['cut0.vlm', 'vlm'],
      ['cut0.motion', 'motion'],
      ['cut0.loudness', 'loudness'],
      ['cut0.sound', 'sound'],
      ['cut0.speech', 'speech'],
      ['cut0.music', 'music'],
      ['cut0.segment', 'segment'],
      ['cut0.meta', 'meta'],
      ['cut0.prints', 'prints'],
    ]) {
      const history = runsIdx.byAssetExtractor.get(`${a.id}\0${extName}`);
      if (!history?.length) continue;
      const latest = history[history.length - 1];
      const entry = {
        extractor: latest.extractor,
        tool: latest.tool,
        version: latest.version,
        run: latest.id,
        runs: history.length,
        at: latest.time,
      };
      if (extName === 'cut0.vlm') {
        const byBackend = {};
        for (const h of history) {
          const bk = h.params?.backend ?? 'local';
          byBackend[bk] = {
            tool: h.tool,
            version: h.version,
            model: h.params?.model ?? null,
            run: h.id,
            runs: (byBackend[bk]?.runs ?? 0) + 1,
            at: h.time,
          };
        }
        entry.backends = byBackend;
      }
      analyzers[layerKey] = entry;
    }

    const camVal = camObs?.value ?? null;
    const device = [camVal?.make, camVal?.model].filter(Boolean).join(' ') || null;
    const takenTime = takenObs?.value?.time ?? takenObs?.value?.day ?? a.taken ?? a.created ?? null;
    const takenDay = takenObs?.value?.day ?? dayOf(takenTime);
    const placeCell = isOwner ? cellOf(placeObs?.value) : null;
    const placeNamed = placeCell ? (placeNameMap.get(placeCell)?.name ?? null) : null;
    const filmUse = filmUses.get(a.id) ?? null;

    const clipObj = {
      asset: a,
      duration_s: round2(dur),
      device,
      inferred_device: device ?? (a.codec === 'mpeg2video' ? 'MPEG-2 Camcorder' : (a.codec && a.width && a.height ? `${a.codec} ${a.width}x${a.height}` : null)),
      taken_time: takenTime,
      taken_source: takenObs?.value?.time ? 'meta.taken' : (a.taken ? 'asset.taken' : (a.created ? 'container.created' : null)),
      day: takenDay,
      ...(isOwner ? { place_cell: placeCell, place_name: placeNamed } : {}),
      in_film: !!filmUse,
      film_seconds: filmUse ? round2(filmUse.s) : 0,
      seen: seenSummary,
      people: {
        max: Number(readOne('vision.people')?.value?.max ?? (clipPeople.length ? Math.max(...clipPeople.map(() => 1)) : 0)),
        frames_with_people: Number(readOne('vision.people')?.value?.frames_with_people ?? 0),
        clusters: clipPeople,
      },
      motion: motionSummary,
      loudness: loudnessSummary,
      sound: {
        top: soundTop,
        speech_s: speechSeconds,
        speech_share: speechShare,
        has_laughter: hasLaughter,
      },
      quality: qualitySummary,
      vlm: summarizeVlmFacts(vlmFacts),
      moments: momentsRich,
      analyzers,
      facts: safeAssetFacts,
    };

    pc.perAsset.set(a.id, {
      assetSig: `${a.type}|${a.duration ?? ''}|${a.taken ?? ''}|${a.created ?? ''}|${a.codec ?? ''}|${a.width ?? ''}x${a.height ?? ''}`,
      holdSig: JSON.stringify(hold ?? null),
      peopleSig: JSON.stringify(clipPeople),
      audioEnv: lmom && (isOwner || !Array.isArray(hold)) ? buildAudioEnvelope(lmom.value, lmom.runMeta) : null,
      clip: clipObj,
      facts: safeAssetFacts,
    });
  }

  const clips = new Map();
  const audioEnvs = new Map();
  const allMeasuredFacts = [];
  for (const a of assets) {
    const entry = pc.perAsset.get(a.id);
    if (!entry) continue;
    clips.set(a.id, entry.clip);
    if (entry.audioEnv) audioEnvs.set(a.id, entry.audioEnv);
    for (const f of entry.facts) allMeasuredFacts.push(f);
  }

  pc.obsMaxEv = wm.obs.m;
  pc.obsCount = wm.obs.c;
  pc.obsKey = wm.obsKey;
  pc.holdKey = wm.holdKey;
  pc.assetKey = wm.assetKey;
  pc.result = {
    clips,
    audioEnvs,
    people: peopleIndex,
    measuredFacts: allMeasuredFacts,
    runsIdx,
    facesEnabled,
    faceClustering: faceOut.clustering ?? null,
  };
  return pc.result;
}

// ---------- Local DSP Audio-Envelope Multi-Cam Sync ----------

export const AUDIO_SYNC_ANALYZER = Object.freeze({
  name: 'cut0.audio-sync',
  tool: 'local BS.1770 onset-envelope cross-correlation',
  version: '1.0.0',
  method: 'onset-envelope-ncc-50ms',
  source_layer: 'cut0.loudness',
});

const AUDIO_ENV_MAX_SAMPLES = 2400;
const AUDIO_SYNC_MIN_CORR = 0.42;
const AUDIO_SYNC_MIN_PSR = 4.5;
const AUDIO_SYNC_MIN_OVERLAP_S = 2.0;
const AUDIO_SYNC_MAX_PAIRS = 250;

export function buildAudioEnvelope(lmomValue, runMeta = null) {
  if (!lmomValue || !Array.isArray(lmomValue.values)) return null;
  const step = Number(lmomValue.step);
  if (!Number.isFinite(step) || step <= 0 || step > 0.5) return null;
  const raw = lmomValue.values;
  const n = Math.min(raw.length, AUDIO_ENV_MAX_SAMPLES);
  if (n < Math.ceil(AUDIO_SYNC_MIN_OVERLAP_S / step)) return null;
  const env = new Float32Array(n);
  let sum = 0;
  let sum2 = 0;
  for (let i = 0; i < n; i++) {
    const v = Number(raw[i]);
    const c = Number.isFinite(v) ? Math.max(-70, Math.min(0, v)) : -70;
    env[i] = c;
    sum += c;
    sum2 += c * c;
  }
  const mean = sum / n;
  const variance = (sum2 / n) - (mean * mean);
  if (variance < 0.64) return null; // std < 0.8 dB: flat/silent signal
  const diff = new Float32Array(n);
  for (let i = 1; i < n; i++) diff[i] = env[i] - env[i - 1];
  return {
    step,
    len: n,
    env,
    diff,
    run: runMeta?.id ?? null,
    source_version: runMeta?.version ?? null,
  };
}

function nccAtLag(sigA, sigB, lag, minOverlap) {
  const startA = Math.max(0, lag);
  const startB = Math.max(0, -lag);
  const count = Math.min(sigA.length - startA, sigB.length - startB);
  if (count < minOverlap) return null;
  let sA = 0;
  let sB = 0;
  for (let i = 0; i < count; i++) {
    sA += sigA[startA + i];
    sB += sigB[startB + i];
  }
  const mA = sA / count;
  const mB = sB / count;
  let num = 0;
  let dA = 0;
  let dB = 0;
  for (let i = 0; i < count; i++) {
    const a = sigA[startA + i] - mA;
    const b = sigB[startB + i] - mB;
    num += a * b;
    dA += a * a;
    dB += b * b;
  }
  const denom = Math.sqrt(dA * dB);
  if (!(denom > 1e-9)) return null;
  return { corr: num / denom, count };
}

export function correlateAudioEnvelopes(envA, envB, { clockOffsetS = 0, maxDriftS = 60 } = {}) {
  if (!envA || !envB) return null;
  if (Math.abs(envA.step - envB.step) > 1e-4) return null;
  const step = envA.step;
  const minOv = Math.max(
    Math.ceil(AUDIO_SYNC_MIN_OVERLAP_S / step),
    Math.min(Math.ceil(4.0 / step), Math.floor(Math.min(envA.len, envB.len) * 0.45)),
  );
  if (Math.min(envA.len, envB.len) < minOv) return null;

  const nominalLag = Math.round(clockOffsetS / step);
  const driftLag = Math.round(Math.max(10, maxDriftS) / step);
  const minLag = Math.max(-(envB.len - minOv), nominalLag - driftLag);
  const maxLag = Math.min(envA.len - minOv, nominalLag + driftLag);
  if (minLag > maxLag) return null;

  // Evaluate every sample lag (stride 1) so sharp 50 ms onset peaks at odd lags are never missed.
  const scores = new Map();
  let bestLag = null;
  let bestCorr = -2;
  let bestCount = 0;

  for (let lag = minLag; lag <= maxLag; lag++) {
    const r = nccAtLag(envA.diff, envB.diff, lag, minOv);
    if (!r) continue;
    scores.set(lag, r.corr);
    if (r.corr > bestCorr) {
      bestCorr = r.corr;
      bestLag = lag;
      bestCount = r.count;
    }
  }
  if (bestLag === null) return null;

  // Peak-to-sidelobe ratio (excluding +-0.5 s around peak) to reject periodic/noisy false matches.
  const excl = Math.max(4, Math.round(0.5 / step));
  let bgN = 0;
  let bgSum = 0;
  let bgSum2 = 0;
  for (const [lag, val] of scores) {
    if (Math.abs(lag - bestLag) <= excl) continue;
    bgN += 1;
    bgSum += val;
    bgSum2 += val * val;
  }
  const bgMean = bgN > 5 ? bgSum / bgN : 0;
  const bgVar = bgN > 5 ? Math.max(1e-6, (bgSum2 / bgN) - (bgMean * bgMean)) : 0.04;
  const psr = (bestCorr - bgMean) / Math.sqrt(bgVar);

  // Parabolic 3-point sub-sample interpolation around bestLag.
  let subLag = bestLag;
  const cLeft = scores.get(bestLag - 1);
  const cRight = scores.get(bestLag + 1);
  if (Number.isFinite(cLeft) && Number.isFinite(cRight)) {
    const denom = cLeft - 2 * bestCorr + cRight;
    if (Math.abs(denom) > 1e-9) {
      const delta = Math.max(-0.5, Math.min(0.5, 0.5 * (cLeft - cRight) / denom));
      subLag = bestLag + delta;
    }
  }

  const envCheck = nccAtLag(envA.env, envB.env, bestLag, minOv);
  const envCorr = envCheck ? round3(envCheck.corr) : null;
  const offsetS = round3(subLag * step);
  const overlapS = round2(bestCount * step);
  const verified = bestCorr >= AUDIO_SYNC_MIN_CORR && psr >= AUDIO_SYNC_MIN_PSR && overlapS >= AUDIO_SYNC_MIN_OVERLAP_S;

  return {
    verified,
    offset_s: offsetS,
    clock_drift_s: round3(offsetS - clockOffsetS),
    correlation: round3(bestCorr),
    envelope_correlation: envCorr,
    peak_snr: round2(psr),
    overlap_s: overlapS,
    step_s: step,
    samples: bestCount,
    analyzer: {
      ...AUDIO_SYNC_ANALYZER,
      runs: [envA.run, envB.run].filter(Boolean),
    },
  };
}


const takesMemo = new WeakMap();

export function detectTakeGroups(store, project, { windowS = 60, diffCameraOnly = true, includeInferred = true, audioSync = true, limit = 50 } = {}, reader = OWNER_READER) {
  const profiles = projectClipProfiles(store, project, reader);
  const { clips, audioEnvs } = profiles;
  let memoMap = takesMemo.get(profiles);
  if (!memoMap) { memoMap = new Map(); takesMemo.set(profiles, memoMap); }
  const memoKey = `${windowS}|${diffCameraOnly ? 1 : 0}|${includeInferred ? 1 : 0}|${audioSync ? 1 : 0}|${limit}`;
  const memoHit = memoMap.get(memoKey);
  if (memoHit) return memoHit;

  const items = [];
  for (const c of clips.values()) {
    if (c.asset.type !== 'video') continue;
    if (!c.taken_time) continue;
    if (!includeInferred && c.taken_source !== 'meta.taken') continue;
    const startMs = Date.parse(c.taken_time);
    if (!Number.isFinite(startMs)) continue;
    const durS = Number(c.asset.duration) || 0;
    const cam = c.device ?? c.inferred_device ?? 'unknown';
    const seenSet = new Set(c.seen.map((s) => s.label));
    items.push({
      asset: c.asset.id,
      startMs,
      endMs: startMs + durS * 1000,
      durS,
      cam,
      exactCam: !!c.device,
      timingSource: c.taken_source,
      day: c.day,
      seenSet,
      inFilm: c.in_film,
      audioEnv: audioEnvs?.get(c.asset.id) ?? null,
    });
  }
  items.sort((a, b) => a.startMs - b.startMs || a.asset.localeCompare(b.asset));

  const pairs = [];
  let audioSyncAttempts = 0;
  for (let i = 0; i < items.length; i++) {
    const a = items[i];
    for (let j = i + 1; j < items.length; j++) {
      const b = items[j];
      const gapS = (b.startMs - a.endMs) / 1000;
      if (gapS > windowS) break;
      const diffCam = a.cam !== b.cam;
      if (diffCameraOnly && !diffCam) continue;
      const clockOffsetS = round3((b.startMs - a.startMs) / 1000);
      const overlapMs = Math.min(a.endMs, b.endMs) - Math.max(a.startMs, b.startMs);
      let overlapS = overlapMs > 0 ? round2(overlapMs / 1000) : 0;
      let offsetS = round2(clockOffsetS);
      let effectiveGapS = overlapS > 0 ? 0 : round2(gapS);
      let aRange = null;
      let bRange = null;
      if (overlapMs > 0) {
        const ovStart = Math.max(a.startMs, b.startMs);
        const ovEnd = Math.min(a.endMs, b.endMs);
        aRange = [round2((ovStart - a.startMs) / 1000), round2((ovEnd - a.startMs) / 1000)];
        bRange = [round2((ovStart - b.startMs) / 1000), round2((ovEnd - b.startMs) / 1000)];
      }

      let audioSyncResult = null;
      if (audioSync && a.audioEnv && b.audioEnv && audioSyncAttempts < AUDIO_SYNC_MAX_PAIRS) {
        audioSyncAttempts += 1;
        audioSyncResult = correlateAudioEnvelopes(a.audioEnv, b.audioEnv, {
          clockOffsetS,
          maxDriftS: Math.max(windowS, 60),
        });
        if (audioSyncResult?.verified) {
          offsetS = audioSyncResult.offset_s;
          const aStart = Math.max(0, offsetS);
          const aEnd = Math.min(a.durS, offsetS + b.durS);
          const bStart = Math.max(0, -offsetS);
          const bEnd = Math.min(b.durS, a.durS - offsetS);
          const syncedOv = round2(Math.max(0, Math.min(aEnd - aStart, bEnd - bStart)));
          if (syncedOv > 0) {
            overlapS = syncedOv;
            effectiveGapS = 0;
            aRange = [round3(aStart), round3(aStart + syncedOv)];
            bRange = [round3(bStart), round3(bStart + syncedOv)];
          }
        }
      }

      let inter = 0;
      for (const lbl of a.seenSet) if (b.seenSet.has(lbl)) inter++;
      const union = a.seenSet.size + b.seenSet.size - inter;
      const visualOverlap = union > 0 ? round3(inter / union) : 0;
      let confidence = (a.timingSource === 'meta.taken' && b.timingSource === 'meta.taken')
        ? (overlapS > 0 ? 0.92 : 0.72)
        : (overlapS > 0 ? round3(0.45 + visualOverlap * 0.35) : round3(0.3 + visualOverlap * 0.3));
      if (audioSyncResult?.verified) {
        confidence = Math.max(confidence, round3(Math.min(0.99, 0.85 + Math.max(0, audioSyncResult.correlation - 0.42) * 0.25)));
      }
      pairs.push({
        kind: overlapS > 0 ? 'simultaneous_overlap' : 'near_moment',
        confidence,
        overlap_s: overlapS,
        gap_s: effectiveGapS,
        offset_s: offsetS,
        clock_offset_s: clockOffsetS,
        same_camera: !diffCam,
        visual_label_jaccard: visualOverlap,
        timing_sources: [a.timingSource, b.timingSource],
        ...(audioSyncResult ? { audio_sync: audioSyncResult } : {}),
        takes: [
          {
            asset: a.asset,
            camera: a.cam,
            exact_camera: a.exactCam,
            duration_s: round2(a.durS),
            ...(aRange ? { sync_range_s: aRange, subject: rangeUri(a.asset, String(aRange[0]), String(aRange[1])) } : {}),
            in_film: a.inFilm,
          },
          {
            asset: b.asset,
            camera: b.cam,
            exact_camera: b.exactCam,
            duration_s: round2(b.durS),
            ...(bRange ? { sync_range_s: bRange, subject: rangeUri(b.asset, String(bRange[0]), String(bRange[1])) } : {}),
            in_film: b.inFilm,
          },
        ],
      });
    }
  }

  pairs.sort((x, y) => (
    (y.audio_sync?.verified ? 1 : 0) - (x.audio_sync?.verified ? 1 : 0)
    || (y.overlap_s > 0 ? 1 : 0) - (x.overlap_s > 0 ? 1 : 0)
    || y.confidence - x.confidence
    || y.overlap_s - x.overlap_s
    || x.gap_s - y.gap_s
  ));
  const exactPairs = pairs.filter((p) => p.timing_sources[0] === 'meta.taken' && p.timing_sources[1] === 'meta.taken');
  const audioSyncedCount = pairs.filter((p) => p.audio_sync?.verified).length;
  const out = {
    project,
    window_s: windowS,
    diff_camera_only: diffCameraOnly,
    include_inferred: includeInferred,
    clips_with_timestamps: items.length,
    clips_with_exact_taken: items.filter((x) => x.timingSource === 'meta.taken').length,
    total_pairs: pairs.length,
    simultaneous_pairs: pairs.filter((p) => p.overlap_s > 0).length,
    audio_synced_pairs: audioSyncedCount,
    exact_taken_pairs: exactPairs.length,
    exact_taken_simultaneous: exactPairs.filter((p) => p.overlap_s > 0).length,
    pairs: pairs.slice(0, limit),
    analyzer: { name: 'cut0.takes', version: DERIVED_ANALYZER_VERSION, audio_sync: AUDIO_SYNC_ANALYZER },
    line: `${pairs.length} multi-camera take pair${pairs.length === 1 ? '' : 's'} (${pairs.filter((p) => p.overlap_s > 0).length} simultaneous, ${audioSyncedCount} audio-sync verified, ${exactPairs.filter((p) => p.overlap_s > 0).length} exact meta.taken overlaps) in ${project}.`,
  };
  memoMap.set(memoKey, out);
  return out;
}


export function measureConceptLinks(store, project, { concept = null, limitPerConcept = 8 } = {}, reader = OWNER_READER) {
  const { clips } = projectClipProfiles(store, project, reader);
  const conceptRows = store.listConcepts();
  const byConcept = new Map();
  const push = (id, ex) => {
    if (concept && id !== concept) return;
    let arr = byConcept.get(id);
    if (!arr) { arr = []; byConcept.set(id, arr); }
    arr.push(ex);
  };

  for (const c of clips.values()) {
    const aid = c.asset.id;
    const isSlowMo = typeof c.asset.fps === 'number' && c.asset.fps >= 90;
    if (isSlowMo && c.duration_s > 0) {
      push('slow-motion', {
        asset: aid, from_s: 0, to_s: c.duration_s,
        subject: rangeUri(aid, '0', String(c.duration_s)),
        label: `high frame rate (${round2(c.asset.fps)} fps)`,
        raw: { fps: round2(c.asset.fps), duration_s: c.duration_s },
        analyzer: { name: 'cut0.concept-linker', version: DERIVED_ANALYZER_VERSION },
      });
    }
    const isPortrait = (c.asset.height ?? 0) > (c.asset.width ?? 0) * 1.05;
    if (isPortrait && c.in_film && c.duration_s > 0) {
      push('windowbox', {
        asset: aid, from_s: 0, to_s: c.duration_s,
        subject: rangeUri(aid, '0', String(c.duration_s)),
        label: `portrait ${c.asset.width}x${c.asset.height} used in film`,
        raw: { width: c.asset.width, height: c.asset.height, aspect: round3(c.asset.width / c.asset.height) },
        analyzer: { name: 'cut0.concept-linker', version: DERIVED_ANALYZER_VERSION },
      });
    }
    for (const f of c.facts) {
      if (f.kind === 'camera_motion') {
        if (f.label === 'handheld' && f.to_s - f.from_s >= 2) {
          push('handheld', { asset: aid, from_s: f.from_s, to_s: f.to_s, subject: f.subject, label: `handheld (speed ${f.raw.speed_mean})`, raw: f.raw, analyzer: f.analyzer, _score: (f.to_s - f.from_s) * (1 + (f.raw.direction_jitter ?? 0)) });
        } else if (['pan_left', 'pan_right', 'tilt_up', 'tilt_down'].includes(f.label) && f.to_s - f.from_s >= 1.5) {
          push('pan-tilt', { asset: aid, from_s: f.from_s, to_s: f.to_s, subject: f.subject, label: `${f.label} (dx ${f.raw.dx_mean}, dy ${f.raw.dy_mean})`, raw: f.raw, analyzer: f.analyzer, _score: (f.to_s - f.from_s) * (f.raw.speed_mean ?? 0.1) });
        } else if (f.label === 'push_in') {
          push('push-in', { asset: aid, from_s: f.from_s, to_s: f.to_s, subject: f.subject, label: `push-in (grow ${f.raw.grow_mean})`, raw: f.raw, analyzer: f.analyzer, _score: (f.raw.grow_mean ?? 0) * (f.to_s - f.from_s) });
        } else if (f.label === 'pull_out') {
          push('pull-back', { asset: aid, from_s: f.from_s, to_s: f.to_s, subject: f.subject, label: `pull-back (grow ${f.raw.grow_mean})`, raw: f.raw, analyzer: f.analyzer, _score: Math.abs(f.raw.grow_mean ?? 0) * (f.to_s - f.from_s) });
        } else if (f.label === 'whip_pan') {
          push('whip-pan', { asset: aid, from_s: f.from_s, to_s: f.to_s, subject: f.subject, label: `whip pan (speed ${f.raw.speed_max})`, raw: f.raw, analyzer: f.analyzer, _score: f.raw.speed_max ?? 0 });
        }
      } else if (f.kind === 'motion_stutter') {
        push('freeze-frame', { asset: aid, from_s: f.from_s, to_s: f.to_s, subject: f.subject, label: `held frame (ydif ${f.raw.ydif} vs ${f.raw.around_median_ydif})`, raw: f.raw, analyzer: f.analyzer, _score: f.raw.around_median_ydif ?? 1 });
      } else if (f.kind === 'shot_framing' && ['extreme_closeup', 'closeup', 'wide'].includes(f.label) && f.to_s - f.from_s >= 1.5) {
        push('shot-scale', { asset: aid, from_s: f.from_s, to_s: f.to_s, subject: f.subject, label: `${f.label} (face height ${f.raw.face_height_max})`, raw: f.raw, analyzer: f.analyzer, _score: f.raw.face_height_max || 0.1 });
      } else if (f.kind === 'loudness_level' && f.label === 'silent' && f.to_s - f.from_s >= 1.5) {
        push('silence', { asset: aid, from_s: f.from_s, to_s: f.to_s, subject: f.subject, label: `silent (${f.raw.mean_lufs} LUFS)`, raw: f.raw, analyzer: f.analyzer, _score: f.to_s - f.from_s });
      } else if (f.kind === 'sound_event' && NAT_SOUND_LABELS.has(f.label.replace(/ /g, '_')) && (f.raw.speech_conf_max ?? 1) < 0.3 && f.to_s - f.from_s >= 2) {
        push('nat-sound', { asset: aid, from_s: f.from_s, to_s: f.to_s, subject: f.subject, label: `${f.label} (${f.confidence} conf, no speech)`, raw: f.raw, analyzer: f.analyzer, _score: (f.confidence ?? 0) * (f.to_s - f.from_s) });
      } else if (f.kind === 'music_mark' && ['drop', 'lift', 'accent'].includes(f.label)) {
        push('hit-point', { asset: aid, from_s: f.from_s, to_s: f.to_s, subject: f.subject, label: `music ${f.label}`, raw: f.raw, analyzer: f.analyzer, _score: f.confidence ?? 0.5 });
      } else if (f.kind === 'visual_quality' && f.label === 'high_aesthetic' && f.to_s - f.from_s >= 3) {
        const isWideOutdoor = c.facts.some((vf) => vf.kind === 'vision_label' && OPENING_ENV_LABELS.has(vf.raw.key) && vf.from_s < f.to_s && vf.to_s > f.from_s)
          && !c.facts.some((ff) => ff.kind === 'shot_framing' && ['extreme_closeup', 'closeup'].includes(ff.label) && ff.from_s < f.to_s && ff.to_s > f.from_s);
        if (isWideOutdoor) {
          push('establishing-shot', { asset: aid, from_s: f.from_s, to_s: f.to_s, subject: f.subject, label: `establishing shot (aesthetics ${f.raw.aesthetics_mean})`, raw: f.raw, analyzer: f.analyzer, _score: (f.raw.aesthetics_mean ?? 0) * Math.min(10, f.to_s - f.from_s) });
        }
      }
    }
  }

  try {
    const cont = continuityOf(store, project, { reader });
    for (const cut of cont.beat_sync?.aligned_cuts ?? []) {
      if (!cut.to_asset) continue;
      const inS = cut.to_source_in_s ?? 0;
      push('cut-on-beat', {
        asset: cut.to_asset,
        from_s: inS,
        to_s: round6(inS + 0.5),
        subject: rangeUri(cut.to_asset, String(inS), String(round6(inS + 0.5))),
        label: `beat cut at film ${cut.film_at_s}s (${cut.offset_frames} frames${cut.is_downbeat ? ', downbeat' : ''})`,
        raw: { film_at_s: cut.film_at_s, nearest_beat_s: cut.nearest_beat_s, offset_s: cut.offset_s, offset_frames: cut.offset_frames, is_downbeat: cut.is_downbeat },
        analyzer: { name: 'cut0.continuity', version: DERIVED_ANALYZER_VERSION },
        _score: (cut.is_downbeat ? 2 : 1) / (1 + Math.abs(cut.offset_frames ?? 1)),
      });
    }
  } catch { /* ignore if project has no scenes/timelines */ }

  const out = [];
  let totalLinkedConcepts = 0;
  let totalMeasuredExamples = 0;
  for (const c of conceptRows) {
    if (concept && c.id !== concept) continue;
    const rawList = byConcept.get(c.id) ?? [];
    rawList.sort((a, b) => (b._score ?? 0) - (a._score ?? 0) || a.asset.localeCompare(b.asset) || a.from_s - b.from_s);
    // Deduplicate per asset so top examples showcase variety across clips.
    const seenAssets = new Set();
    const picked = [];
    for (const item of rawList) {
      if (seenAssets.has(item.asset) && rawList.length > limitPerConcept) continue;
      seenAssets.add(item.asset);
      const { _score, ...clean } = item;
      picked.push(clean);
      if (picked.length >= limitPerConcept) break;
    }
    if (rawList.length > 0) totalLinkedConcepts++;
    totalMeasuredExamples += rawList.length;
    out.push({
      id: c.id,
      label: c.prefLabel,
      measurable: c.measurable ?? null,
      stored_links: (c.examples?.length ?? 0) + (c.used_by?.length ?? 0),
      measured_count: rawList.length,
      measured_examples: picked,
    });
  }

  return {
    project,
    total_concepts: out.length,
    linked_concepts: totalLinkedConcepts,
    total_measured_examples: totalMeasuredExamples,
    concepts: out,
    analyzer: { name: 'cut0.concept-linker', version: DERIVED_ANALYZER_VERSION },
    line: `${totalLinkedConcepts} of ${out.length} concepts grounded with ${totalMeasuredExamples} measured range examples in ${project}.`,
  };
}

// ---------- Analyzer Inventory & Non-Destructive Run/Version Comparison ----------

// Derive canonical facts from a SINGLE specific run (even if older/historical!) for exact version comparison.
function factsOfRun(store, project, runId, reader) {
  const isOwner = !!reader.owner;
  const run = store.getRun(runId);
  if (!run || run.project !== project) return null;
  if (run.asset && !isOwner && store.heldOf(run.asset) === true) return null;
  const obs = store.db.prepare(
    'SELECT id, time, run, extractor, asset, t_in, t_out, in_s, out_s, name, class, value FROM observations WHERE project = ? AND run = ? ORDER BY event ASC',
  ).all(project, runId);
  const assetObj = run.asset ? store.getAsset(run.asset) : null;
  const dur = Number(assetObj?.duration) || 0;
  const hold = run.asset ? store.heldOf(run.asset) : null;
  const muted = mutedBy(store);
  const runMeta = { ...run };
  const facts = [];

  for (const r of obs) {
    if (!canSeeClass(reader, project, r.class, r.name.startsWith('speech.'))) continue;
    const val = safeJson(r.value);
    if (val === null) continue;
    const safe = isOwner ? { id: r.id, name: r.name, run: r.run, class: r.class, value: val } : underHold({ id: r.id, name: r.name, run: r.run, class: r.class, value: val }, hold, muted);
    if (!safe) continue;
    if (r.name === 'vision.frames') {
      facts.push(...deriveVisionLabelFacts(safe.value.frames, r.asset, dur, runMeta, r.id, r.time));
      facts.push(...deriveCameraMotionFacts(safe.value.frames, null, r.asset, dur, runMeta, null, r.id, r.time));
      facts.push(...deriveVisualQualityFacts(safe.value.frames, r.asset, dur, runMeta, r.id, r.time));
      facts.push(...deriveShotChangeFacts(safe.value.frames, r.asset, runMeta, r.id, r.time));
    } else if (r.name === 'sound.windows') {
      facts.push(...deriveSoundEventFacts(safe.value.windows, r.asset, runMeta, r.id, r.time));
      facts.push(...deriveSpeechSilenceFacts(safe.value.windows, [], r.asset, dur, runMeta, r.id, r.time));
    } else if (r.name === 'motion.ydif') {
      facts.push(...deriveMotionFacts(safe.value, null, r.asset, dur, runMeta, r.id, r.id, r.time));
    } else if (r.name === 'motion.held') {
      facts.push(...deriveMotionFacts(null, safe.value, r.asset, dur, runMeta, r.id, r.id, r.time));
    } else if (r.name === 'loudness.momentary') {
      facts.push(...deriveLoudnessFacts(safe.value, null, r.asset, dur, runMeta, r.id, r.time));
    } else if (r.name === 'vlm.shot') {
      const an = analyzerMetaOfRun(runMeta, r.extractor || 'cut0.vlm');
      const v = safe.value ?? {};
      facts.push({
        id: r.id,
        asset: r.asset,
        from_s: r.in_s !== null ? round6(r.in_s) : round6(Number(v.from_s ?? 0)),
        to_s: r.out_s !== null ? round6(r.out_s) : round6(Number(v.to_s ?? dur)),
        kind: 'vlm_shot',
        label: 'vlm_shot',
        value: v,
        raw: v,
        analyzer: { ...an, backend: v.backend ?? runMeta.params?.backend ?? null, model: v.model ?? runMeta.params?.model ?? null },
      });
    } else {
      const an = analyzerMetaOfRun(runMeta, r.extractor);
      facts.push({
        id: r.id,
        asset: r.asset,
        from_s: r.in_s !== null ? round6(r.in_s) : 0,
        to_s: r.out_s !== null ? round6(r.out_s) : round6(dur),
        kind: r.name,
        label: r.name === 'meta.camera' ? ([safe.value?.make, safe.value?.model].filter(Boolean).join(' ') || 'unknown')
          : r.name === 'meta.taken' ? (safe.value?.time ?? safe.value?.day ?? 'taken')
            : (safe.value?.kind ?? r.name),
        value: safe.value,
        raw: safe.value,
        analyzer: an,
      });
    }
  }
  return { run, facts };
}

function diffFactSets(factsA, factsB) {
  const keyOf = (f) => `${f.asset ?? ''}|${f.kind}|${f.label ?? ''}|${Math.round((f.from_s ?? 0) * 2) / 2}|${Math.round((f.to_s ?? 0) * 2) / 2}`;
  const mapA = new Map();
  const mapB = new Map();
  for (const f of factsA) mapA.set(keyOf(f), f);
  for (const f of factsB) mapB.set(keyOf(f), f);

  const added = [];
  const removed = [];
  const changed = [];
  let unchanged = 0;

  for (const [k, fb] of mapB) {
    const fa = mapA.get(k);
    if (!fa) {
      added.push({ asset: fb.asset, from_s: fb.from_s, to_s: fb.to_s, kind: fb.kind, label: fb.label, raw: fb.raw });
    } else {
      const sa = JSON.stringify(fa.raw ?? fa.value ?? null);
      const sb = JSON.stringify(fb.raw ?? fb.value ?? null);
      if (sa === sb) unchanged++;
      else {
        const deltas = {};
        if (fa.raw && fb.raw && typeof fa.raw === 'object' && typeof fb.raw === 'object') {
          for (const fk of new Set([...Object.keys(fa.raw), ...Object.keys(fb.raw)])) {
            const va = fa.raw[fk];
            const vb = fb.raw[fk];
            if (typeof va === 'number' && typeof vb === 'number' && va !== vb) deltas[fk] = round3(vb - va);
          }
        }
        changed.push({
          asset: fb.asset,
          from_s: fb.from_s,
          to_s: fb.to_s,
          kind: fb.kind,
          label: fb.label,
          before: fa.raw ?? fa.value,
          after: fb.raw ?? fb.value,
          ...(Object.keys(deltas).length ? { numeric_deltas: deltas } : {}),
        });
      }
    }
  }
  for (const [k, fa] of mapA) {
    if (!mapB.has(k)) {
      removed.push({ asset: fa.asset, from_s: fa.from_s, to_s: fa.to_s, kind: fa.kind, label: fa.label, raw: fa.raw });
    }
  }
  return {
    added_count: added.length,
    removed_count: removed.length,
    changed_count: changed.length,
    unchanged_count: unchanged,
    added: added.slice(0, 100),
    removed: removed.slice(0, 100),
    changed: changed.slice(0, 100),
  };
}

export function parseAnalyzersQuery(q) {
  const allowed = new Set(['project', 'asset', 'layer', 'extractor', 'run_a', 'run_b', 'limit']);
  for (const k of q.keys()) {
    if (!allowed.has(k)) throw new Refusal({ field: k, fix: `unknown query parameter ${JSON.stringify(k)} on analyzers.` });
  }
  const asset = q.get('asset') ? String(q.get('asset')).trim() : null;
  if (asset && !ASSET_ID.test(asset)) throw new Refusal({ field: 'asset', fix: 'asset is an asset id like a0123456789abcdef.' });
  const layer = q.get('layer') ? String(q.get('layer')).trim().toLowerCase() : null;
  const extractor = q.get('extractor') ? String(q.get('extractor')).trim() : null;
  const runA = q.get('run_a') ? String(q.get('run_a')).trim() : null;
  const runB = q.get('run_b') ? String(q.get('run_b')).trim() : null;
  if (runA && !/^r\d+$/.test(runA)) throw new Refusal({ field: 'run_a', fix: 'run_a is a run id like r12.' });
  if (runB && !/^r\d+$/.test(runB)) throw new Refusal({ field: 'run_b', fix: 'run_b is a run id like r45.' });
  let limit = 100;
  const rawLim = q.get('limit');
  if (rawLim !== null && rawLim !== '') {
    if (!/^\d{1,4}$/.test(rawLim) || Number(rawLim) < 1) throw new Refusal({ field: 'limit', fix: 'limit is a whole number from 1 to 500.' });
    limit = Math.min(500, Number(rawLim));
  }
  return { asset, layer, extractor, run_a: runA, run_b: runB, limit };
}

const analyzersCache = new WeakMap();

export function analyzersOfProject(store, project, opts = {}, reader = OWNER_READER) {
  checkProjectId(project, 'project');
  const isOwner = !!reader.owner;
  const scope = !isOwner && typeof reader.lane === 'string' ? scopeOf(store, reader.lane) : null;
  if (scope && scope.project !== project) {
    throw new Refusal({ field: 'project', fix: `your work is in project ${scope.project}: inspect analyzers inside that project.` }, 403);
  }
  store.needProject(project);

  const { asset = null, layer = null, extractor = null, run_a = null, run_b = null, limit = 100 } = opts;
  const head = store.head?.()?.hash ?? null;
  const aKey = `${project}\0${isOwner ? 'O' : 'A'}\0${asset ?? ''}\0${layer ?? ''}\0${extractor ?? ''}\0${run_a ?? ''}\0${run_b ?? ''}\0${limit}`;
  if (head) {
    let entry = analyzersCache.get(store);
    if (!entry || entry.head !== head) {
      entry = { head, byKey: new Map() };
      analyzersCache.set(store, entry);
    }
    const hit = entry.byKey.get(aKey);
    if (hit) return hit;
  }
  const targetExtractor = extractor ?? (layer ? (layer.startsWith('cut0.') ? layer : `cut0.${layer}`) : null);
  const runsIdx = loadRunsIndex(store, project);

  // Build inventory grouped by (extractor, tool, version).
  const groups = new Map();
  const multiRunAssets = [];
  for (const r of runsIdx.byId.values()) {
    if (asset && r.asset !== asset && !r.assets?.has(asset)) continue;
    if (targetExtractor && r.extractor !== targetExtractor) continue;
    const visAssets = [...(r.assets?.size ? r.assets : (r.asset ? [r.asset] : []))].filter((aid) => isOwner || store.heldOf(aid) !== true);
    if ((r.asset || r.assets?.size) && !visAssets.length) continue;
    const k = `${r.extractor}\0${r.tool ?? ''}\0${r.version ?? ''}`;
    let g = groups.get(k);
    if (!g) { g = { extractor: r.extractor, tool: r.tool, version: r.version, runs: 0, assets: new Set(), first_time: r.time, last_time: r.time }; groups.set(k, g); }
    g.runs += 1;
    for (const aid of visAssets) g.assets.add(aid);
    if (r.time < g.first_time) g.first_time = r.time;
    if (r.time > g.last_time) g.last_time = r.time;
  }
  for (const [k, hist] of runsIdx.byAssetExtractor) {
    if (hist.length < 2) continue;
    const [aid, ext] = k.split('\0');
    if (asset && aid !== asset) continue;
    if (targetExtractor && ext !== targetExtractor) continue;
    if (!isOwner && store.heldOf(aid) === true) continue;
    multiRunAssets.push({
      asset: aid,
      extractor: ext,
      run_count: hist.length,
      runs: hist.map((h) => ({ id: h.id, version: h.version, tool: h.tool, time: h.time })),
    });
  }

  const storedFactAnalyzers = store.db.prepare(`
    SELECT COALESCE(analyzer, author) AS analyzer, analyzer_version AS version, source, COUNT(*) AS facts, COUNT(DISTINCT asset) AS assets
    FROM range_facts
    WHERE project = ? AND superseded_by IS NULL ${asset ? 'AND asset = ?' : ''}
    GROUP BY COALESCE(analyzer, author), analyzer_version, source
    ORDER BY facts DESC
  `).all(...(asset ? [project, asset] : [project]));

  const inventory = [...groups.values()]
    .map((g) => ({ extractor: g.extractor, tool: g.tool, version: g.version, runs: g.runs, assets: g.assets.size, first_time: g.first_time, last_time: g.last_time }))
    .sort((a, b) => a.extractor.localeCompare(b.extractor) || b.runs - a.runs);

  // Run comparison: explicit run_a & run_b, OR automatic previous vs latest when asset + layer/extractor has >= 2 runs!
  let comparison = null;
  let idA = run_a;
  let idB = run_b;
  if (!idA && !idB && asset && targetExtractor) {
    const hist = runsIdx.byAssetExtractor.get(`${asset}\0${targetExtractor}`) ?? [];
    if (hist.length >= 2) {
      idA = hist[hist.length - 2].id;
      idB = hist[hist.length - 1].id;
    }
  }
  if (idA && idB) {
    const a = factsOfRun(store, project, idA, reader);
    const b = factsOfRun(store, project, idB, reader);
    if (!a) throw new Refusal({ field: 'run_a', fix: `no readable run ${idA} in project ${project}.` }, 404);
    if (!b) throw new Refusal({ field: 'run_b', fix: `no readable run ${idB} in project ${project}.` }, 404);
    comparison = {
      run_a: { id: a.run.id, extractor: a.run.extractor, tool: a.run.tool, version: a.run.version, time: a.run.time, asset: a.run.asset, fact_count: a.facts.length },
      run_b: { id: b.run.id, extractor: b.run.extractor, tool: b.run.tool, version: b.run.version, time: b.run.time, asset: b.run.asset, fact_count: b.facts.length },
      diff: diffFactSets(a.facts, b.facts),
    };
  } else if ((run_a && !run_b) || (!run_a && run_b)) {
    throw new Refusal({ field: run_a ? 'run_b' : 'run_a', fix: 'give both run_a and run_b to compare two analyzer runs.' });
  }

  // Side-by-side Cloud vs Local VLM summary stats when cut0.vlm runs exist.
  let vlmComparison = null;
  if (!targetExtractor || targetExtractor === 'cut0.vlm') {
    const vlmRuns = runsIdx.byExtractor.get('cut0.vlm') ?? [];
    if (vlmRuns.length) {
      const cloudAssets = new Set();
      const localAssets = new Set();
      const cloudClipRun = new Map();
      const localClipRun = new Map();
      let cloudRuns = 0;
      let cloudMomentRuns = 0;
      let localRuns = 0;
      let cloudCostUsd = 0;
      let cloudWallSum = 0;
      let cloudWallN = 0;
      let localWallSum = 0;
      let localWallN = 0;
      for (const r of vlmRuns) {
        if (asset && r.asset !== asset) continue;
        if (r.asset && !isOwner && store.heldOf(r.asset) === true) continue;
        const bk = r.params?.backend ?? 'local';
        const ps = r.params?.pass ?? 'clip';
        const w = Number(r.params?.wall_ms);
        if (bk === 'cloud') {
          cloudRuns++;
          if (ps === 'moment') cloudMomentRuns++;
          cloudCostUsd += Number(r.params?.cost_usd ?? 0);
          if (Number.isFinite(w) && w > 0) { cloudWallSum += w; cloudWallN++; }
          if (r.asset) {
            cloudAssets.add(r.asset);
            if (ps === 'clip') cloudClipRun.set(r.asset, r.id);
          }
        } else {
          localRuns++;
          if (Number.isFinite(w) && w > 0) { localWallSum += w; localWallN++; }
          if (r.asset) {
            localAssets.add(r.asset);
            if (ps === 'clip') localClipRun.set(r.asset, r.id);
          }
        }
      }
      const bothAssets = [...cloudClipRun.keys()].filter((aid) => localClipRun.has(aid));
      let framingAgree = 0;
      let motionAgree = 0;
      let ocrBothCount = 0;
      let ocrCloudClips = 0;
      let ocrLocalClips = 0;
      let comparedClips = 0;
      if (bothAssets.length) {
        const obsByRun = new Map();
        const runIds = [...new Set([...bothAssets.map((a) => cloudClipRun.get(a)), ...bothAssets.map((a) => localClipRun.get(a))])];
        for (let i = 0; i < runIds.length; i += 400) {
          const chunk = runIds.slice(i, i + 400);
          const rows = store.db.prepare(`SELECT run, value FROM observations WHERE project = ? AND name = 'vlm.shot' AND run IN (${chunk.map(() => '?').join(',')})`).all(project, ...chunk);
          for (const row of rows) {
            const parsed = safeJson(row.value);
            if (!parsed) continue;
            let arr = obsByRun.get(row.run);
            if (!arr) { arr = []; obsByRun.set(row.run, arr); }
            arr.push(parsed);
          }
        }
        for (const aid of bothAssets) {
          const cSegs = obsByRun.get(cloudClipRun.get(aid)) ?? [];
          const lSegs = obsByRun.get(localClipRun.get(aid)) ?? [];
          if (!cSegs.length || !lSegs.length) continue;
          comparedClips++;
          const cFrames = new Set(cSegs.map((s) => String(s.framing ?? '').toLowerCase()).filter(Boolean));
          const lFrames = new Set(lSegs.map((s) => String(s.framing ?? '').toLowerCase()).filter(Boolean));
          if ([...cFrames].some((x) => lFrames.has(x))) framingAgree++;
          const cMots = new Set(cSegs.map((s) => String(s.camera_motion ?? '').toLowerCase()).filter(Boolean));
          const lMots = new Set(lSegs.map((s) => String(s.camera_motion ?? '').toLowerCase()).filter(Boolean));
          if ([...cMots].some((x) => lMots.has(x))) motionAgree++;
          const cOcr = cSegs.flatMap((s) => s.ocr_signs ?? []).filter(Boolean);
          const lOcr = lSegs.flatMap((s) => s.ocr_signs ?? []).filter(Boolean);
          if (cOcr.length) ocrCloudClips++;
          if (lOcr.length) ocrLocalClips++;
          if (cOcr.length && lOcr.length) ocrBothCount++;
        }
      }
      vlmComparison = {
        cloud_runs: cloudRuns,
        cloud_moment_runs: cloudMomentRuns,
        cloud_clips: cloudAssets.size,
        cloud_cost_usd: Math.round(cloudCostUsd * 1e6) / 1e6,
        cloud_mean_wall_ms: cloudWallN ? Math.round(cloudWallSum / cloudWallN) : null,
        local_runs: localRuns,
        local_clips: localAssets.size,
        local_mean_wall_ms: localWallN ? Math.round(localWallSum / localWallN) : null,
        both_clips: comparedClips,
        framing_agreement_pct: comparedClips ? round2((framingAgree / comparedClips) * 100) : null,
        camera_motion_agreement_pct: comparedClips ? round2((motionAgree / comparedClips) * 100) : null,
        ocr_cloud_clips: ocrCloudClips,
        ocr_local_clips: ocrLocalClips,
        ocr_both_clips: ocrBothCount,
      };
    }
  }

  const visStats = visualEmbeddingStats(store, project);
  const out = {
    project,
    ...(asset ? { asset } : {}),
    ...(targetExtractor ? { extractor: targetExtractor } : {}),
    analyzers: inventory,
    range_fact_analyzers: storedFactAnalyzers,
    multi_run_count: multiRunAssets.length,
    multi_run_assets: multiRunAssets.slice(0, limit),
    ...(visStats.frames > 0 ? { visual_embeddings: visStats } : {}),
    ...(vlmComparison ? { vlm_comparison: vlmComparison } : {}),
    ...(comparison ? { comparison } : {}),
    line: `${inventory.length} analyzer version${inventory.length === 1 ? '' : 's'} across ${runsIdx.byId.size} runs (${multiRunAssets.length} re-run asset-layers preserved) in ${project}.`,
  };
  if (head) analyzersCache.get(store)?.byKey.set(aKey, out);
  return out;
}

// ---------- Single-query compound footage search (cut0://footage/<project>?...) ----------

const FOOTAGE_VIEWS = new Set(['ranges', 'clips', 'takes', 'beats', 'concepts', 'people']);
const FOOTAGE_SORTS = new Set(['relevance', 'opening', 'aesthetics', 'motion', 'loudness', 'duration', 'time', 'visual']);

function parseBoolOpt(raw, field) {
  if (raw === null || raw === undefined || raw === '') return null;
  const s = String(raw).trim().toLowerCase();
  if (s === 'true' || s === '1') return true;
  if (s === 'false' || s === '0') return false;
  throw new Refusal({ field, fix: `${field} is true or false.` });
}

function parseNumOpt(raw, field, { min = -1e9, max = 1e9 } = {}) {
  if (raw === null || raw === undefined || raw === '') return null;
  const n = Number(raw);
  if (!Number.isFinite(n) || n < min || n > max) {
    throw new Refusal({ field, fix: `${field} is a number between ${min} and ${max}.` });
  }
  return n;
}

function parseListOpt(q, key) {
  return q.getAll(key).flatMap((v) => String(v).split(',')).map((s) => s.trim().toLowerCase()).filter(Boolean);
}

export function parseFootageQuery(q) {
  const allowed = new Set([
    'project', 'view', 'asset', 'person', 'seen', 'not_seen', 'sound', 'no_speech', 'has_speech', 'speech_q',
    'vlm_q', 'vlm_backend', 'visual_q',
    'camera_motion', 'framing', 'min_aesthetics', 'max_aesthetics', 'exclude_utility',
    'min_motion', 'max_motion', 'min_lufs', 'max_lufs', 'no_clipping', 'has_stutter',
    'device', 'day', 'from', 'to', 'place', 'in_film', 'concept', 'analyzer', 'analyzer_version',
    'min_duration_s', 'max_duration_s', 'window_s', 'diff_camera', 'include_inferred', 'sort', 'limit',
  ]);
  for (const k of q.keys()) {
    if (!allowed.has(k)) throw new Refusal({ field: k, fix: `unknown query parameter ${JSON.stringify(k)} on footage.` });
  }
  const view = (q.get('view') || 'ranges').trim().toLowerCase();
  if (!FOOTAGE_VIEWS.has(view)) throw new Refusal({ field: 'view', fix: `view is one of ${[...FOOTAGE_VIEWS].join(', ')}.` });
  const asset = q.get('asset') ? String(q.get('asset')).trim() : null;
  if (asset && !ASSET_ID.test(asset)) throw new Refusal({ field: 'asset', fix: 'asset is an asset id like a0123456789abcdef.' });
  const sort = (q.get('sort') || 'relevance').trim().toLowerCase();
  if (!FOOTAGE_SORTS.has(sort)) throw new Refusal({ field: 'sort', fix: `sort is one of ${[...FOOTAGE_SORTS].join(', ')}.` });
  let limit = DEFAULT_LIMIT;
  const rawLim = q.get('limit');
  if (rawLim !== null && rawLim !== '') {
    if (!/^\d{1,4}$/.test(rawLim) || Number(rawLim) < 1) throw new Refusal({ field: 'limit', fix: `limit is a whole number from 1 to ${MAX_LIMIT}.` });
    limit = Math.min(MAX_LIMIT, Number(rawLim));
  }
  return {
    view,
    asset,
    person: q.get('person') ? String(q.get('person')).trim() : null,
    seen: parseListOpt(q, 'seen'),
    not_seen: parseListOpt(q, 'not_seen'),
    sound: parseListOpt(q, 'sound'),
    no_speech: parseBoolOpt(q.get('no_speech'), 'no_speech'),
    has_speech: parseBoolOpt(q.get('has_speech'), 'has_speech'),
    speech_q: q.get('speech_q') ? String(q.get('speech_q')).trim() : null,
    vlm_q: q.get('vlm_q') ? String(q.get('vlm_q')).trim() : null,
    vlm_backend: (() => {
      const vb = q.get('vlm_backend') ? String(q.get('vlm_backend')).trim().toLowerCase() : null;
      if (vb && vb !== 'cloud' && vb !== 'local') throw new Refusal({ field: 'vlm_backend', fix: 'vlm_backend is "cloud" or "local".' });
      return vb;
    })(),
    visual_q: q.get('visual_q') ? String(q.get('visual_q')).trim() : null,
    camera_motion: parseListOpt(q, 'camera_motion'),
    framing: parseListOpt(q, 'framing'),
    min_aesthetics: parseNumOpt(q.get('min_aesthetics'), 'min_aesthetics', { min: -2, max: 2 }),
    max_aesthetics: parseNumOpt(q.get('max_aesthetics'), 'max_aesthetics', { min: -2, max: 2 }),
    exclude_utility: parseBoolOpt(q.get('exclude_utility'), 'exclude_utility'),
    min_motion: parseNumOpt(q.get('min_motion'), 'min_motion', { min: 0, max: 255 }),
    max_motion: parseNumOpt(q.get('max_motion'), 'max_motion', { min: 0, max: 255 }),
    min_lufs: parseNumOpt(q.get('min_lufs'), 'min_lufs', { min: -120, max: 10 }),
    max_lufs: parseNumOpt(q.get('max_lufs'), 'max_lufs', { min: -120, max: 10 }),
    no_clipping: parseBoolOpt(q.get('no_clipping'), 'no_clipping'),
    has_stutter: parseBoolOpt(q.get('has_stutter'), 'has_stutter'),
    device: q.get('device') ? String(q.get('device')).trim().toLowerCase() : null,
    day: q.get('day') ? String(q.get('day')).trim() : null,
    from: q.get('from') ? String(q.get('from')).trim() : null,
    to: q.get('to') ? String(q.get('to')).trim() : null,
    place: q.get('place') ? String(q.get('place')).trim().toLowerCase() : null,
    in_film: parseBoolOpt(q.get('in_film'), 'in_film'),
    concept: q.get('concept') ? String(q.get('concept')).trim().toLowerCase() : null,
    analyzer: q.get('analyzer') ? String(q.get('analyzer')).trim().toLowerCase() : null,
    analyzer_version: q.get('analyzer_version') ? String(q.get('analyzer_version')).trim().toLowerCase() : null,
    min_duration_s: parseNumOpt(q.get('min_duration_s'), 'min_duration_s', { min: 0, max: 36000 }),
    max_duration_s: parseNumOpt(q.get('max_duration_s'), 'max_duration_s', { min: 0, max: 36000 }),
    window_s: parseNumOpt(q.get('window_s'), 'window_s', { min: 0, max: 3600 }) ?? 60,
    diff_camera: parseBoolOpt(q.get('diff_camera'), 'diff_camera') ?? true,
    include_inferred: parseBoolOpt(q.get('include_inferred'), 'include_inferred') ?? true,
    sort,
    limit,
  };
}

function matchCameraMotionFilter(factLabel, filters) {
  const fl = String(factLabel ?? '').toLowerCase();
  return filters.some((want) => (
    fl === want
    || (want === 'pan' && (fl === 'pan_left' || fl === 'pan_right'))
    || (want === 'tilt' && (fl === 'tilt_up' || fl === 'tilt_down'))
    || (want === 'zoom' && (fl === 'push_in' || fl === 'pull_out'))
    || (want === 'stable' && (fl === 'locked' || fl === 'pan_left' || fl === 'pan_right' || fl === 'tilt_up' || fl === 'tilt_down'))
  ));
}

const queryFootageCache = new WeakMap();

export function queryFootage(store, project, opts = {}, reader = OWNER_READER, { bound = null, visualHits = null } = {}) {
  checkProjectId(project, 'project');
  const isOwner = !!reader.owner;
  const scope = !isOwner && typeof reader.lane === 'string' ? scopeOf(store, reader.lane) : null;
  if (scope && scope.project !== project) {
    throw new Refusal({ field: 'project', fix: `your work is in project ${scope.project}: query footage inside that project.` }, 403);
  }
  store.needProject(project);

  const head = !visualHits && !bound ? (store.head?.()?.hash ?? null) : null;
  const qfKey = head ? `${project}\0${isOwner ? 'O' : `A:${reader?.seen?.(project, 'P') ? '1' : '0'}:${scope?.scene ?? ''}`}\0${JSON.stringify(opts)}` : null;
  if (head && qfKey) {
    let entry = queryFootageCache.get(store);
    if (!entry || entry.head !== head) {
      entry = { head, byKey: new Map() };
      queryFootageCache.set(store, entry);
    }
    const hit = entry.byKey.get(qfKey);
    if (hit) return hit;
  }

  const view = opts.view ?? 'ranges';
  if (view === 'takes') {
    return detectTakeGroups(store, project, {
      windowS: opts.window_s ?? 60,
      diffCameraOnly: opts.diff_camera ?? true,
      includeInferred: opts.include_inferred ?? true,
      limit: opts.limit ?? DEFAULT_LIMIT,
    }, reader);
  }
  if (view === 'concepts') {
    return measureConceptLinks(store, project, { concept: opts.concept ?? null, limitPerConcept: Math.min(25, opts.limit ?? 8) }, reader);
  }
  if (view === 'beats') {
    const { clips } = projectClipProfiles(store, project, reader);
    const songs = [];
    for (const c of clips.values()) {
      if (c.asset.type !== 'audio' && !c.facts.some((f) => f.kind.startsWith('music_'))) continue;
      const beatsObs = store.listObservations({ project, asset: c.asset.id, name: 'music.beats', full: true })[0];
      const tempoObs = store.listObservations({ project, asset: c.asset.id, name: 'music.tempo', full: true })[0];
      if (!beatsObs && !tempoObs) continue;
      songs.push({
        asset: c.asset.id,
        duration_s: c.duration_s,
        bpm: tempoObs?.value?.bpm ?? null,
        meter: beatsObs?.value?.meter ?? tempoObs?.value?.meter ?? null,
        beats_count: beatsObs?.value?.beats?.length ?? 0,
        downbeats_count: beatsObs?.value?.downbeats?.length ?? 0,
        sections: c.facts.filter((f) => f.kind === 'music_section').map((f) => ({ from_s: f.from_s, to_s: f.to_s, ...f.raw })),
        marks: c.facts.filter((f) => f.kind === 'music_mark').map((f) => ({ from_s: f.from_s, to_s: f.to_s, kind: f.label, ...f.raw })),
        phrases: c.facts.filter((f) => f.kind === 'music_phrase').map((f) => ({ from_s: f.from_s, to_s: f.to_s, ...f.raw })),
        analyzer: c.analyzers.music ?? null,
      });
    }
    let beatSync = null;
    try { beatSync = continuityOf(store, project, { reader }).beat_sync ?? null; } catch { beatSync = null; }
    return {
      project,
      view: 'beats',
      songs,
      beat_sync: beatSync,
      line: `${songs.length} analyzed song${songs.length === 1 ? '' : 's'}${beatSync?.available ? `; ${beatSync.aligned}/${beatSync.total} film cuts on beat (${beatSync.downbeat_aligned} on downbeat)` : ''}.`,
    };
  }

  const prof = projectClipProfiles(store, project, reader);
  if (view === 'people') {
    const qPerson = opts.person ? opts.person.toLowerCase() : null;
    const filtered = prof.people.filter((p) => !qPerson || p.id.toLowerCase() === qPerson || (p.name && p.name.toLowerCase().includes(qPerson)));
    return {
      project,
      view: 'people',
      vision_faces_enabled: prof.facesEnabled,
      clustering: prof.faceClustering,
      total: filtered.length,
      recurring: filtered.filter((p) => p.recurring).length,
      people: filtered.slice(0, opts.limit ?? DEFAULT_LIMIT),
      line: `${filtered.length} ${filtered.length === 1 ? 'person' : 'people'} (${filtered.filter((p) => p.recurring).length} recurring) in ${project}.`,
    };
  }

  // Gather stored range_facts for the project as well (so agent/owner shot descriptions, actions,
  // places, payoffs, dead_ranges are searchable in the EXACT same single query!).
  const storedFactsByAsset = new Map();
  for (const rf of store.listRangeFacts({ project, includeCrossProject: true, limit: 10000 })) {
    if (rf.checked === 'rejected' || rf.superseded_by) continue;
    if (!canSeeClass(reader, project, rf.class, String(rf.kind).toLowerCase().includes('speech'))) continue;
    let arr = storedFactsByAsset.get(rf.asset);
    if (!arr) { arr = []; storedFactsByAsset.set(rf.asset, arr); }
    arr.push(rf);
  }

  // Optional concept filter pre-index
  let conceptRangesByAsset = null;
  if (opts.concept) {
    const cl = measureConceptLinks(store, project, { concept: opts.concept, limitPerConcept: 500 }, reader);
    conceptRangesByAsset = new Map();
    for (const c of cl.concepts) {
      for (const ex of c.measured_examples) {
        let arr = conceptRangesByAsset.get(ex.asset);
        if (!arr) { arr = []; conceptRangesByAsset.set(ex.asset, arr); }
        arr.push([ex.from_s, ex.to_s]);
      }
    }
  }

  const speechAllowed = canSeeSpeech(reader, project, 'P');
  const speechTokens = opts.speech_q ? opts.speech_q.toLowerCase().split(/\s+/).filter(Boolean) : [];
  const vlmTokens = opts.vlm_q ? opts.vlm_q.toLowerCase().split(/\s+/).filter(Boolean) : [];
  if (speechTokens.length && !speechAllowed) {
    return {
      project,
      view,
      total: 0,
      count: 0,
      matches: [],
      withheld: 'class P: transcript lines are shared with agents only when the owner turns on share.speech for this project',
      line: `0 matches in ${project} (speech_q withheld until share.speech is turned on).`,
    };
  }

  const matches = [];
  const personWant = opts.person ? opts.person.toLowerCase() : null;
  const candidateClips = visualHits
    ? [...visualHits.hitsByAsset.keys()].map((aid) => prof.clips.get(aid)).filter(Boolean)
    : prof.clips.values();

  for (const c of candidateClips) {
    const aid = c.asset.id;
    if (opts.asset && aid !== opts.asset) continue;
    if (opts.in_film !== null && opts.in_film !== undefined && c.in_film !== opts.in_film) continue;
    if (opts.device) {
      const devStr = `${c.device ?? ''} ${c.inferred_device ?? ''}`.toLowerCase();
      if (!devStr.includes(opts.device)) continue;
    }
    if (opts.day && c.day !== opts.day) continue;
    if (opts.from && (!c.day || c.day < opts.from.slice(0, 10))) continue;
    if (opts.to && (!c.day || c.day > opts.to.slice(0, 10))) continue;
    if (opts.no_clipping === true && c.loudness?.clipping) continue;
    if (opts.has_stutter === true && !(c.motion?.held_frames > 0)) continue;
    if (opts.has_stutter === false && (c.motion?.held_frames > 0)) continue;
    if (opts.analyzer || opts.analyzer_version) {
      const anList = Object.values(c.analyzers);
      const hitAn = anList.some((a) => (
        (!opts.analyzer || String(a.extractor ?? '').toLowerCase().includes(opts.analyzer))
        && (!opts.analyzer_version || String(a.version ?? '').toLowerCase().includes(opts.analyzer_version)
          || Object.values(a.backends ?? {}).some((b) => String(b.version ?? '').toLowerCase().includes(opts.analyzer_version)))
      ));
      if (!hitAn) continue;
    }

    const dur = Number(c.asset.duration) || 0;
    const baseDur = dur > 0 ? dur : 1;
    const allFacts = [...c.facts, ...(storedFactsByAsset.get(aid) ?? [])];

    // Place filter: matches owner place_name/cell (owner only), stored place range_fact, Vision place label, OR VLM place_setting.
    if (opts.place) {
      const ownerPlaceHit = isOwner && ((c.place_name && c.place_name.toLowerCase().includes(opts.place)) || (c.place_cell && c.place_cell.toLowerCase() === opts.place));
      const factPlaceHit = allFacts.some((f) => ['place', 'location', 'setting', 'venue', 'scene_place', 'landmark'].includes(String(f.kind).toLowerCase()) && String(f.label ?? '').toLowerCase().includes(opts.place));
      const visPlaceHit = allFacts.some((f) => f.kind === 'vision_label' && f.label.toLowerCase().includes(opts.place));
      const vlmPlaceHit = allFacts.some((f) => f.kind === 'vlm_shot' && (!opts.vlm_backend || f.raw?.backend === opts.vlm_backend) && String(f.raw?.place_setting ?? '').toLowerCase().includes(opts.place));
      if (!ownerPlaceHit && !factPlaceHit && !visPlaceHit && !vlmPlaceHit) continue;
    }

    // Start with the full clip span [0, baseDur] and intersect every active time-ranged predicate!
    let spans = [[0, round6(baseDur)]];

    // 1. Person filter
    if (personWant) {
      const faceSpans = allFacts
        .filter((f) => f.kind === 'face_appearance' && (
          personWant === 'any'
          || String(f.raw?.person ?? '').toLowerCase() === personWant
          || String(f.label ?? '').toLowerCase() === personWant
          || String(f.label ?? '').toLowerCase().includes(personWant)
        ))
        .map((f) => [f.from_s, f.to_s]);
      spans = intersectSpanLists(spans, mergeSpans(faceSpans, 0.5));
      if (!spans.length) continue;
    }

    // 2. Seen (Vision labels / VLM descriptions / stored description/action/object facts): ANY of the comma-separated labels.
    if (opts.seen?.length) {
      const hitSpans = allFacts
        .filter((f) => {
          if (f.kind === 'vision_label' || ['shot_description', 'action', 'object', 'place'].includes(f.kind)) {
            return opts.seen.some((w) => String(f.label ?? '').toLowerCase().includes(w) || String(f.raw?.key ?? '').toLowerCase().includes(w));
          }
          if (f.kind === 'vlm_shot' && (!opts.vlm_backend || f.raw?.backend === opts.vlm_backend)) {
            const txt = vlmSearchText(f.raw).toLowerCase();
            return opts.seen.some((w) => txt.includes(w));
          }
          return false;
        })
        .map((f) => [f.from_s, f.to_s]);
      spans = intersectSpanLists(spans, mergeSpans(hitSpans, 0.5));
      if (!spans.length) continue;
    }

    // 3. Not seen (subtract matching Vision label spans)
    if (opts.not_seen?.length) {
      const badSpans = allFacts
        .filter((f) => f.kind === 'vision_label' && opts.not_seen.some((w) => String(f.label ?? '').toLowerCase().includes(w) || String(f.raw?.key ?? '').toLowerCase().includes(w)))
        .map((f) => [f.from_s, f.to_s]);
      if (badSpans.length) spans = subtractSpanList(spans, mergeSpans(badSpans));
      if (!spans.length) continue;
    }

    // 4. Sound events (ANY of comma-separated sound labels)
    if (opts.sound?.length) {
      const sndSpans = allFacts
        .filter((f) => f.kind === 'sound_event' && opts.sound.some((w) => String(f.label ?? '').toLowerCase().includes(w)))
        .map((f) => [f.from_s, f.to_s]);
      spans = intersectSpanLists(spans, mergeSpans(sndSpans, 0.5));
      if (!spans.length) continue;
    }

    // 5. Speech presence / absence / query
    if (opts.no_speech === true) {
      const silSpans = allFacts.filter((f) => f.kind === 'speech_silence').map((f) => [f.from_s, f.to_s]);
      spans = intersectSpanLists(spans, mergeSpans(silSpans, 0.2));
      if (!spans.length) continue;
    }
    if (opts.has_speech === true) {
      const spSpans = allFacts
        .filter((f) => f.kind === 'speech' || (f.kind === 'sound_event' && f.label === 'speech'))
        .map((f) => [f.from_s, f.to_s]);
      spans = intersectSpanLists(spans, mergeSpans(spSpans, 0.5));
      if (!spans.length) continue;
    }
    if (speechTokens.length) {
      const spSpans = allFacts
        .filter((f) => f.kind === 'speech' && speechTokens.every((t) => String(f.value?.text ?? '').toLowerCase().includes(t)))
        .map((f) => [f.from_s, f.to_s]);
      spans = intersectSpanLists(spans, mergeSpans(spSpans, 0.5));
      if (!spans.length) continue;
    }

    // 6. Camera motion filter
    if (opts.camera_motion?.length) {
      const cmSpans = allFacts
        .filter((f) => (
          (f.kind === 'camera_motion' && matchCameraMotionFilter(f.label, opts.camera_motion))
          || (f.kind === 'vlm_shot' && (!opts.vlm_backend || f.raw?.backend === opts.vlm_backend) && matchCameraMotionFilter(f.raw?.camera_motion, opts.camera_motion))
        ))
        .map((f) => [f.from_s, f.to_s]);
      spans = intersectSpanLists(spans, mergeSpans(cmSpans, 0.5));
      if (!spans.length) continue;
    }

    // 7. Framing filter
    if (opts.framing?.length) {
      const frSpans = allFacts
        .filter((f) => (
          (f.kind === 'shot_framing' && opts.framing.includes(String(f.label ?? '').toLowerCase()))
          || (f.kind === 'vlm_shot' && (!opts.vlm_backend || f.raw?.backend === opts.vlm_backend) && opts.framing.includes(String(f.raw?.framing ?? '').toLowerCase()))
        ))
        .map((f) => [f.from_s, f.to_s]);
      spans = intersectSpanLists(spans, mergeSpans(frSpans, 0.5));
      if (!spans.length) continue;
    }

    // 8. Visual quality / aesthetics / utility filters
    if (opts.exclude_utility === true) {
      const utilSpans = allFacts.filter((f) => f.kind === 'visual_quality' && f.label === 'utility_frame').map((f) => [f.from_s, f.to_s]);
      if (utilSpans.length) spans = subtractSpanList(spans, mergeSpans(utilSpans));
      if (!spans.length) continue;
    }
    if (opts.min_aesthetics !== null && opts.min_aesthetics !== undefined) {
      const qSpans = allFacts
        .filter((f) => f.kind === 'visual_quality' && typeof f.raw?.aesthetics_mean === 'number' && f.raw.aesthetics_mean >= opts.min_aesthetics)
        .map((f) => [f.from_s, f.to_s]);
      spans = intersectSpanLists(spans, mergeSpans(qSpans, 0.5));
      if (!spans.length) continue;
    }
    if (opts.max_aesthetics !== null && opts.max_aesthetics !== undefined) {
      const qSpans = allFacts
        .filter((f) => f.kind === 'visual_quality' && typeof f.raw?.aesthetics_mean === 'number' && f.raw.aesthetics_mean <= opts.max_aesthetics)
        .map((f) => [f.from_s, f.to_s]);
      spans = intersectSpanLists(spans, mergeSpans(qSpans, 0.5));
      if (!spans.length) continue;
    }

    // 9. Raw motion YDIF filter
    if (opts.min_motion != null || opts.max_motion != null) {
      const mSpans = allFacts
        .filter((f) => f.kind === 'motion_level'
          && (opts.min_motion == null || (typeof f.raw?.ydif_mean === 'number' && f.raw.ydif_mean >= opts.min_motion))
          && (opts.max_motion == null || (typeof f.raw?.ydif_mean === 'number' && f.raw.ydif_mean <= opts.max_motion)))
        .map((f) => [f.from_s, f.to_s]);
      spans = intersectSpanLists(spans, mergeSpans(mSpans, 0.5));
      if (!spans.length) continue;
    }

    // 10. Raw loudness LUFS filter
    if (opts.min_lufs != null || opts.max_lufs != null) {
      const lSpans = allFacts
        .filter((f) => f.kind === 'loudness_level'
          && (opts.min_lufs == null || (typeof f.raw?.mean_lufs === 'number' && f.raw.mean_lufs >= opts.min_lufs))
          && (opts.max_lufs == null || (typeof f.raw?.mean_lufs === 'number' && f.raw.mean_lufs <= opts.max_lufs)))
        .map((f) => [f.from_s, f.to_s]);
      spans = intersectSpanLists(spans, mergeSpans(lSpans, 0.5));
      if (!spans.length) continue;
    }

    // 11. Concept filter
    if (conceptRangesByAsset) {
      const cSpans = conceptRangesByAsset.get(aid) ?? [];
      spans = intersectSpanLists(spans, mergeSpans(cSpans, 0.2));
      if (!spans.length) continue;
    }

    // 12. VLM structured free-text search (across shot_description, action, place_setting, ocr_signs, lighting, expression, wardrobe, quality_notes)
    if (vlmTokens.length || opts.vlm_backend) {
      const vSpans = allFacts
        .filter((f) => {
          if (f.kind !== 'vlm_shot') return false;
          if (opts.vlm_backend && f.raw?.backend !== opts.vlm_backend) return false;
          if (!vlmTokens.length) return true;
          const hay = vlmSearchText(f.raw).toLowerCase();
          return vlmTokens.every((t) => hay.includes(t));
        })
        .map((f) => [f.from_s, f.to_s]);
      spans = intersectSpanLists(spans, mergeSpans(vSpans, 0.5));
      if (!spans.length) continue;
    }

    // 13. Local SigLIP 2 semantic visual search (visual_q)
    const visHit = visualHits ? (visualHits.hitsByAsset.get(aid) ?? null) : null;
    if (visualHits) {
      if (!visHit || !visHit.spans.length) continue;
      spans = intersectSpanLists(spans, mergeSpans(visHit.spans, 1.0));
      if (!spans.length) continue;
    }

    // Build rich match record for each surviving [from_s, to_s] span.
    for (const [fa, fb] of spans) {
      const spanDur = round2(fb - fa);
      if (spanDur < 0.25) continue;
      if (opts.min_duration_s !== null && opts.min_duration_s !== undefined && spanDur < opts.min_duration_s) continue;
      if (opts.max_duration_s !== null && opts.max_duration_s !== undefined && spanDur > opts.max_duration_s) continue;

      const ov = (f) => f.from_s < fb - 1e-6 && f.to_s > fa + 1e-6;
      const ovFacts = allFacts.filter(ov);
      const ovSeen = [...new Set(ovFacts.filter((f) => f.kind === 'vision_label').sort((x, y) => (y.confidence ?? 0) - (x.confidence ?? 0)).map((f) => f.label))].slice(0, 8);
      const ovSound = [...new Set(ovFacts.filter((f) => f.kind === 'sound_event').sort((x, y) => (y.confidence ?? 0) - (x.confidence ?? 0)).map((f) => f.label))].slice(0, 6);
      const ovPeople = [...new Map(ovFacts.filter((f) => f.kind === 'face_appearance').map((f) => [f.raw?.person ?? f.label, { id: f.raw?.person ?? f.label, ...(f.raw?.name ? { name: f.raw.name } : {}) }])).values()];
      const camF = ovFacts.find((f) => f.kind === 'camera_motion');
      const motF = ovFacts.find((f) => f.kind === 'motion_level');
      const loudF = ovFacts.find((f) => f.kind === 'loudness_level');
      const qualF = ovFacts.find((f) => f.kind === 'visual_quality');
      const frameF = ovFacts.find((f) => f.kind === 'shot_framing');
      const silF = ovFacts.find((f) => f.kind === 'speech_silence');
      const vlmF = ovFacts
        .filter((f) => f.kind === 'vlm_shot' && (!opts.vlm_backend || f.raw?.backend === opts.vlm_backend))
        .sort((x, y) => ((y.raw?.pass === 'moment' ? 4 : 0) + (y.raw?.backend === 'cloud' ? 2 : 0)) - ((x.raw?.pass === 'moment' ? 4 : 0) + (x.raw?.backend === 'cloud' ? 2 : 0)))[0] ?? null;
      let visBest = null;
      if (visHit) {
        const spanFrames = visHit.frames.filter((fr) => fr.t >= fa - 1.5 && fr.t <= fb + 1.5);
        const top = (spanFrames.length ? spanFrames : visHit.frames).reduce((best, cur) => (!best || cur.score > best.score ? cur : best), null);
        if (top) visBest = { score: round3(top.score), peak_t: round2(top.t), model: visualHits.model };
      }

      const aes = qualF?.raw?.aesthetics_mean ?? c.quality?.aesthetics_mean ?? null;
      const spd = camF?.raw?.speed_mean ?? c.motion?.camera_speed_mean ?? null;
      const ydif = motF?.raw?.ydif_mean ?? c.motion?.median_ydif ?? null;
      const lufsVal = loudF?.raw?.mean_lufs ?? c.loudness?.integrated_lufs ?? null;
      // Opening score: rewards high aesthetics, smooth/stable camera, wide framing without faces, outdoor/place labels, >= 3s duration.
      const openingScore = round3(
        ((aes ?? 0) + 1) * 40
        + (spd !== null ? Math.max(0, 20 - spd * 60) : 5)
        + (ovPeople.length === 0 ? 15 : 0)
        + (frameF?.label === 'wide' ? 10 : 0)
        + Math.min(15, spanDur * 2.5),
      );
      const analyzersUsed = [...new Map(ovFacts.filter((f) => f.analyzer?.name).map((f) => [`${f.analyzer.name}@${f.analyzer.version ?? ''}`, { name: f.analyzer.name, version: f.analyzer.version ?? null, run: f.analyzer.run ?? null }])).values()];

      matches.push({
        asset: aid,
        subject: rangeUri(aid, String(fa), String(fb)),
        from_s: fa,
        to_s: fb,
        duration_s: spanDur,
        clip: {
          type: c.asset.type,
          duration_s: c.duration_s,
          device: c.device ?? c.inferred_device,
          day: c.day,
          in_film: c.in_film,
          ...(isOwner && c.place_name ? { place_name: c.place_name } : {}),
        },
        seen: ovSeen,
        sound: ovSound,
        people: ovPeople,
        measurements: {
          camera_motion: camF ? { label: camF.label, ...camF.raw } : null,
          motion: motF ? { label: motF.label, ...motF.raw } : null,
          loudness: loudF ? { label: loudF.label, ...loudF.raw } : null,
          visual_quality: qualF ? { label: qualF.label, ...qualF.raw } : null,
          framing: frameF ? { label: frameF.label, ...frameF.raw } : null,
          ...(vlmF ? { vlm: { ...vlmF.raw, run: vlmF.analyzer?.run ?? null } } : {}),
          ...(visBest ? { visual_search: visBest } : {}),
          no_speech: !!silF,
          ...(silF ? { speech_silence: silF.raw } : {}),
          held_frames: c.motion?.held_frames ?? 0,
        },
        analyzers: analyzersUsed,
        _opening: openingScore,
        _aes: aes ?? -99,
        _mot: ydif ?? -99,
        _lufs: lufsVal ?? -120,
        _time: c.taken_time ?? '9999',
        _vis: visBest ? visBest.score : -99,
        _rel: visBest ? visBest.score : ((ovFacts.length * 0.1) + ((aes ?? 0) * 5) + Math.min(10, spanDur)),
      });
    }
  }

  const sortMode = opts.sort ?? 'relevance';
  if (sortMode === 'visual' || (visualHits && sortMode === 'relevance')) {
    matches.sort((a, b) => b._vis - a._vis || b.duration_s - a.duration_s || a.asset.localeCompare(b.asset));
  } else if (sortMode === 'opening') {
    matches.sort((a, b) => b._opening - a._opening || b.duration_s - a.duration_s || a.asset.localeCompare(b.asset));
  } else if (sortMode === 'aesthetics') {
    matches.sort((a, b) => b._aes - a._aes || b.duration_s - a.duration_s || a.asset.localeCompare(b.asset));
  } else if (sortMode === 'motion') {
    matches.sort((a, b) => b._mot - a._mot || a.asset.localeCompare(b.asset));
  } else if (sortMode === 'loudness') {
    matches.sort((a, b) => b._lufs - a._lufs || a.asset.localeCompare(b.asset));
  } else if (sortMode === 'duration') {
    matches.sort((a, b) => b.duration_s - a.duration_s || a.asset.localeCompare(b.asset));
  } else if (sortMode === 'time') {
    matches.sort((a, b) => String(a._time).localeCompare(String(b._time)) || a.asset.localeCompare(b.asset) || a.from_s - b.from_s);
  } else {
    matches.sort((a, b) => b._rel - a._rel || a.asset.localeCompare(b.asset) || a.from_s - b.from_s);
  }

  // If view=clips, collapse to one best range per asset for crisp top-N clip selection (e.g., "best 3 openings").
  let finalList = matches;
  if (view === 'clips' || sortMode === 'opening') {
    const seenAssets = new Set();
    finalList = [];
    for (const m of matches) {
      if (seenAssets.has(m.asset)) continue;
      seenAssets.add(m.asset);
      finalList.push(m);
    }
  }

  const lim = opts.limit ?? DEFAULT_LIMIT;
  const outMatches = finalList.slice(0, lim).map(({ _opening, _aes, _mot, _lufs, _time, _vis, _rel, ...rest }) => ({
    ...rest,
    ...(sortMode === 'opening' ? { opening_score: _opening } : {}),
    ...(visualHits && _vis > -90 ? { visual_score: _vis } : {}),
  }));

  const out = {
    project,
    view,
    sort: sortMode,
    ...(visualHits ? { visual_search: { query: opts.visual_q ?? null, model: visualHits.model, indexed_frames: visualHits.indexed_frames } } : {}),
    total_ranges: matches.length,
    total_clips: new Set(matches.map((m) => m.asset)).size,
    count: outMatches.length,
    matches: outMatches,
    line: `${outMatches.length} of ${finalList.length} matching footage ${view === 'clips' ? 'clips' : 'ranges'} across ${new Set(matches.map((m) => m.asset)).size} clips in ${project}.`,
  };
  if (head && qfKey) {
    const slot = queryFootageCache.get(store);
    if (slot) {
      if (slot.byKey.size >= 64) slot.byKey.clear();
      slot.byKey.set(qfKey, out);
    }
  }
  return out;
}

export async function queryFootageAsync(store, project, opts = {}, reader = OWNER_READER, { bound = null, dataDir = null, modelsDir = null, queryVec = null } = {}) {
  if (!opts.visual_q && !queryVec) {
    return queryFootage(store, project, opts, reader, { bound });
  }
  const t0 = performance.now();
  const vec = queryVec ?? await encodeVisualQuery(opts.visual_q, { modelsDir: modelsDir ?? defaultSiglipModelsDir(dataDir) });
  const tEnc = performance.now();
  const visualHits = searchVisualEmbeddings(store, project, vec, {
    reader,
    asset: opts.asset ?? null,
    limit: opts.limit ?? DEFAULT_LIMIT,
  });
  const res = queryFootage(store, project, opts, reader, { bound, visualHits });
  if (res.visual_search) {
    res.visual_search.encode_ms = round2(tEnc - t0);
    res.visual_search.search_ms = round2(performance.now() - tEnc);
  }
  return res;
}

export function createFootageViews({ store, dataDir = null }) {
  return {
    route(p, q) {
      if (p === '/api/board/footage') {
        const project = q.get('project');
        checkProjectId(project, 'project');
        const parsed = parseFootageQuery(q);
        if (parsed.visual_q) return queryFootageAsync(store, project, parsed, OWNER_READER, { dataDir });
        return queryFootage(store, project, parsed, OWNER_READER);
      }
      if (p === '/api/board/analyzers') {
        const project = q.get('project');
        checkProjectId(project, 'project');
        return analyzersOfProject(store, project, parseAnalyzersQuery(q), OWNER_READER);
      }
      return undefined;
    },
  };
}
