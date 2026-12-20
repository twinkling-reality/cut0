// Derived time-ranged facts from motion YDIF/stutter, BS.1770 loudness, speech/silence, sound events,
// and local DSP audio-envelope onset cross-correlation for multi-cam sync.
import { round6, rangeUri } from '../records.mjs';
import {
  DERIVED_ANALYZER_VERSION, SOUND_EVENT_FLOOR, SOUND_MERGE_GAP_S, SPEECH_GATE, MIN_SILENCE_S,
  round2, round3, cleanLabel, mergeSpans, subtractSpanList, analyzerMetaOfRun,
} from './common.mjs';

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
      let arr = byLabel.get(label);
      if (!arr) { arr = Object.assign([], { names: new Set() }); byLabel.set(label, arr); }
      arr.names.add(rawLabel);
      if (seenWin.has(label)) continue;
      seenWin.add(label);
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
        cur = { label, names: [...spans.names], fromS: sp.fromS, toS: sp.toS, sumConf: sp.conf, maxConf: sp.conf, speechMax: sp.speech, count: 1 };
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
      key: e.names[0],
      ...(e.names.length > 1 ? { keys: e.names } : {}),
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

// ---------- Local DSP Audio-Envelope Multi-Cam Sync ----------

export const AUDIO_SYNC_ANALYZER = Object.freeze({
  name: 'cut0.audio-sync',
  tool: 'local BS.1770 onset-envelope cross-correlation',
  version: '1.0.0',
  method: 'onset-envelope-ncc-50ms',
  source_layer: 'cut0.loudness',
});

const AUDIO_ENV_MAX_SAMPLES = 36000; // half an hour at 20 Hz (50 ms step)
const AUDIO_SYNC_MAX_SAMPLES = 2400; // of which two clips alone are held against each other
const AUDIO_SYNC_MIN_CORR = 0.42;
// Over a minute of places two clips of different moments stood out by 5.3 at most, those of one moment by 9 or
// so (docs/reference/mcp.md, "Several cameras"). The fewer places there are, the less far chance gets.
const AUDIO_SYNC_MIN_PSR = 6;
const minPsr = (places) => AUDIO_SYNC_MIN_PSR - Math.max(0, Math.log10(1200 / places));
const AUDIO_SYNC_MIN_OVERLAP_S = 2.0;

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

// How the loudness moves from one value to the next, each clip on its own scale, with no jump counting for more
// than three times the usual: otherwise one slammed door in each of two clips would make any two alike.
const units = new WeakMap();
export function envelopeUnit(env) {
  if (units.has(env)) return units.get(env);
  const { diff } = env;
  let m = 0; for (const v of diff) m += v; m /= diff.length;
  let sq = 0; for (const v of diff) sq += (v - m) ** 2;
  const g = 1 / (Math.sqrt(sq / diff.length) || 1);
  const out = Float32Array.from(diff, (v) => Math.max(-3, Math.min(3, (v - m) * g)));
  units.set(env, out);
  return out;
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
  const [sigA, sigB] = [envA, envB].map((e) => envelopeUnit(e).subarray(0, AUDIO_SYNC_MAX_SAMPLES));
  const minOv = Math.max(
    Math.ceil(AUDIO_SYNC_MIN_OVERLAP_S / step),
    Math.min(Math.ceil(4.0 / step), Math.floor(Math.min(sigA.length, sigB.length) * 0.45)),
  );
  if (Math.min(sigA.length, sigB.length) < minOv) return null;

  const nominalLag = Math.round(clockOffsetS / step);
  const driftLag = Math.round(Math.max(10, maxDriftS) / step);
  const minLag = Math.max(-(sigB.length - minOv), nominalLag - driftLag);
  const maxLag = Math.min(sigA.length - minOv, nominalLag + driftLag);
  if (minLag > maxLag) return null;

  // Evaluate every sample lag (stride 1) so sharp 50 ms onset peaks at odd lags are never missed.
  const scores = new Map();
  let bestLag = null;
  let bestCorr = -2;
  let bestCount = 0;

  for (let lag = minLag; lag <= maxLag; lag++) {
    const r = nccAtLag(sigA, sigB, lag, minOv);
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
  const verified = bestCorr >= AUDIO_SYNC_MIN_CORR && psr >= minPsr(scores.size) && overlapS >= AUDIO_SYNC_MIN_OVERLAP_S;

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

