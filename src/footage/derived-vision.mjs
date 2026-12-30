// Derived time-ranged facts from vision frames, camera motion, visual quality, shot changes, framing, and VLM descriptions.
import { cameraWay } from '../camera-way.mjs';
import { round6, rangeUri } from '../records.mjs';
import {
  DERIVED_ANALYZER_VERSION, VISION_LABEL_FLOOR, SHOT_CHANGE_THRESHOLD,
  round2, round3, cleanLabel, labelKey, analyzerMetaOfRun, labelCategory,
} from './common.mjs';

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
      const word = labelKey(normKey); // two names with one word are one thing
      let arr = byLabel.get(word);
      if (!arr) { arr = Object.assign([], { names: new Set() }); byLabel.set(word, arr); }
      arr.names.add(normKey);
      if (seenFrame.has(word)) continue;
      seenFrame.add(word);
      arr.push({ fromS, toS, conf });
    }
  }
  const analyzer = analyzerMetaOfRun(runMeta, 'cut0.vision');
  const out = [];
  let idx = 0;
  for (const [word, spans] of byLabel) {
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
    const display = cleanLabel(word);
    const category = labelCategory(word);
    for (const m of merged) {
      const meanConf = round3(m.sum / m.frames);
      const raw = {
        key: [...spans.names][0],
        ...(spans.names.size > 1 ? { keys: [...spans.names] } : {}),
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
  const way = cameraWay(fr);
  const [dx, dy, grow] = [way.x || 0, way.y || 0, way.grow || 0];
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
      // The model told its stretches apart and gave no seconds, so cut0 shared the clip out among them: when each is was seen by nobody.
      ...(v.seconds_shared === true ? { seconds_shared: true } : {}),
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

export function summarizeVlmFacts(vlmFacts) {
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
      ...(f.raw.seconds_shared ? { shared: true } : {}),
    })),
  };
}

// ---------- Memoized per-project rich clip & moment analysis index ----------

