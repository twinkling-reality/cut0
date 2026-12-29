// Deterministic multimodal signal fusion: links existing speech (speech.text, speech.turn,
// speech.face), visual (vision.frames, vision.faces, clip.shots, clip.marks), audio
// (loudness.momentary, sound.windows), motion (motion.ydif), and music (music.beats,
// music.section, music.mark) observations into inspectable, frame-accurate derived metadata:
//   1. On-camera speaker vs off-camera voiceover windows
//   2. Reaction-shot cutaway candidates (listener, post-line, silent)
//   3. J-cut and L-cut split-edit entry/exit candidates with exact rational frame math (time.mjs)
//
// Strictly respects holds (whole-clip and partial ranges), Class P isolation (zero person names),
// and share.speech gating (zero transcript words unless include_words=true AND share.speech is on).
//
//   GET /api/board/fusion?project=<id>[&asset=<aid>&song=<aid>&kind=...&limit=...]
//   read("cut0://fusion/<project>[/<asset>][?song=&kind=&min_lead_s=&max_lead_s=&include_words=&limit=]")
import { Refusal, checkProjectId } from './refusal.mjs';
import { onlyTakes } from './addresses.mjs';
import { ASSET_ID, round6 } from './records.mjs';
import { RATES, rateOf, nearestFrame, onGrid, tv, ratOf } from './time.mjs';
import { scopeOf } from './scene-work.mjs';
import { overlaps, heardRange, heardHeld, mutedBy } from './holds.mjs';
import { readerKey } from './reader-key.mjs';
import { forgettable } from './newest.mjs';
import { facesOfFrame } from './face-box.mjs';
import { shotsOf, readable } from './clip-cuts.mjs';
import { marksTold } from './clip-marks-told.mjs';
import { facesOfProject } from './faces.mjs';

const OWNER_READER = Object.freeze({ owner: true, seen: () => true, speechSeen: () => true, shown: () => true });
const fusionCache = forgettable();

const DEFAULT_MIN_LEAD_S = 0.4;
const DEFAULT_MAX_LEAD_S = 2.0;
const DEFAULT_SPLIT_TARGET_S = 0.75;
const MERGE_GAP_S = 0.45;
const MIN_REACTION_S = 0.6;
const POST_LINE_WINDOW_S = 2.0;
const DEFAULT_LIMIT = 200;

const round2 = (x) => Math.round(x * 100) / 100;
const round3 = (x) => Math.round(x * 1000) / 1000;
const clamp01 = (x) => Math.max(0, Math.min(1, x));

const boxIoU = (a, b) => {
  if (!a || !b) return 0;
  const ax = Array.isArray(a) ? a[0] : a.x;
  const ay = Array.isArray(a) ? a[1] : a.y;
  const aw = Array.isArray(a) ? a[2] : a.w;
  const ah = Array.isArray(a) ? a[3] : a.h;
  const bx = Array.isArray(b) ? b[0] : b.x;
  const by = Array.isArray(b) ? b[1] : b.y;
  const bw = Array.isArray(b) ? b[2] : b.w;
  const bh = Array.isArray(b) ? b[3] : b.h;
  const w = Math.min(ax + aw, bx + bw) - Math.max(ax, bx);
  const h = Math.min(ay + ah, by + bh) - Math.max(ay, by);
  if (w <= 0 || h <= 0) return 0;
  const area = aw * ah + bw * bh - w * h;
  return area > 0 ? (w * h) / area : 0;
};

const rangeOverlaps = (a0, a1, b0, b1) => a0 < b1 && b0 < a1;
const overlapLen = (a0, a1, b0, b1) => Math.max(0, Math.min(a1, b1) - Math.max(a0, b0));

function spanToFrames(inS, outS, rate, maxFrame = null) {
  let fIn = Number(nearestFrame(Math.max(0, inS), rate));
  let fOut = Number(nearestFrame(Math.max(0, outS), rate));
  if (maxFrame !== null) {
    fIn = Math.min(fIn, Math.max(0, maxFrame - 1));
    fOut = Math.min(fOut, maxFrame);
  }
  if (fOut <= fIn) fOut = fIn + 1;
  const qIn = onGrid(fIn, rate);
  const qOut = onGrid(fOut, rate);
  return {
    in_frame: fIn,
    out_frame: fOut,
    in_rat: tv(qIn),
    out_rat: tv(qOut),
    in_s: round6(qIn.toNumber()),
    out_s: round6(qOut.toNumber()),
    duration_s: round6(qOut.sub(qIn).toNumber()),
  };
}

function pointToFrame(tS, rate, maxFrame = null) {
  let f = Number(nearestFrame(Math.max(0, tS), rate));
  if (maxFrame !== null) f = Math.max(0, Math.min(f, maxFrame));
  const q = onGrid(f, rate);
  return { frame: f, rat: tv(q), s: round6(q.toNumber()) };
}

function meanLoudIn(loud, t0, t1) {
  if (!loud?.values?.length) return null;
  const step = Number(loud.step) > 0 ? Number(loud.step) : 0.05;
  const base = Number(loud.t0) || 0;
  const i0 = Math.max(0, Math.floor((t0 - base) / step));
  const i1 = Math.min(loud.values.length - 1, Math.ceil((t1 - base) / step));
  if (i1 < i0) return null;
  let sum = 0; let cnt = 0;
  for (let i = i0; i <= i1; i++) {
    const v = Number(loud.values[i]);
    if (Number.isFinite(v) && v > -100) { sum += v; cnt++; }
  }
  return cnt ? sum / cnt : null;
}

function soundStatsIn(soundWins, t0, t1) {
  let speech = 0; let laugh = 0; let music = 0;
  for (const w of soundWins ?? []) {
    const wt = Number(w.t);
    const wd = Number(w.d) > 0 ? Number(w.d) : 1;
    if (!Number.isFinite(wt) || !rangeOverlaps(wt, wt + wd, t0, t1)) continue;
    speech = Math.max(speech, Number(w.speech) || 0);
    laugh = Math.max(laugh, Number(w.laugh) || Number(w.laughter) || 0);
    music = Math.max(music, Number(w.music) || 0);
    for (const pair of w.top ?? []) {
      const lbl = String(pair?.[0] ?? '');
      const sc = Number(pair?.[1]) || 0;
      if (/laugh|giggle|chuckle/i.test(lbl)) laugh = Math.max(laugh, sc);
      if (/speech|talk|voice/i.test(lbl)) speech = Math.max(speech, sc);
      if (/music|sing/i.test(lbl)) music = Math.max(music, sc);
    }
  }
  return { speech: round3(speech), laugh: round3(laugh), music: round3(music) };
}

function motionMeanIn(motion, t0, t1) {
  if (!motion?.values?.length) return null;
  const step = Number(motion.step) > 0 ? Number(motion.step) : 0.1;
  const base = Number(motion.t0) || 0;
  const i0 = Math.max(0, Math.floor((t0 - base) / step));
  const i1 = Math.min(motion.values.length - 1, Math.ceil((t1 - base) / step));
  if (i1 < i0) return null;
  let sum = 0; let cnt = 0;
  for (let i = i0; i <= i1; i++) {
    const v = Number(motion.values[i]);
    if (Number.isFinite(v) && v >= 0) { sum += v; cnt++; }
  }
  return cnt ? round3(sum / cnt) : null;
}

function frameStepOf(frames) {
  if (frames.length < 2) return 0.5;
  const diffs = [];
  for (let i = 1; i < frames.length; i++) {
    const d = frames[i].t - frames[i - 1].t;
    if (d > 0.01 && d <= 5) diffs.push(d);
  }
  if (!diffs.length) return 0.5;
  diffs.sort((a, b) => a - b);
  return diffs[diffs.length >> 1];
}

function matchPersonKey(appearances, t0, t1, faceBox = null) {
  if (!appearances?.length) return null;
  const near = appearances.filter((a) => a.t >= t0 - 0.6 && a.t <= t1 + 0.6 && (!faceBox || !a.box || boxIoU(a.box, faceBox) >= 0.25));
  if (!near.length) return null;
  const counts = new Map();
  for (const a of near) counts.set(a.person_key, (counts.get(a.person_key) ?? 0) + 1);
  const ranked = [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  if (ranked.length > 1 && ranked[0][1] === ranked[1][1]) return null;
  return ranked[0][0];
}

function shotBoundaryBetween(shots, a, b) {
  if (!shots.length || b <= a) return null;
  for (const s of shots) {
    if (s.in_s > a && s.in_s <= b) return s.in_s;
    if (s.out_s > a && s.out_s <= b && s.out_s < shots.at(-1).out_s) return s.out_s;
  }
  return null;
}

function shotAtTime(shots, t) {
  for (let i = 0; i < shots.length; i++) {
    const s = shots[i];
    if (t >= s.in_s && (t < s.out_s || i === shots.length - 1)) return { index: i, ...s };
  }
  return null;
}

function shotIndexAt(shots, t) {
  return shotAtTime(shots, t)?.index ?? 0;
}

function hasOverlayIn(marks, t0, t1) {
  if (!marks?.length) return false;
  return marks.some((m) => m.put_on === true && rangeOverlaps(m.in_s, m.out_s, t0, t1));
}

function nearestTime(list, target, lo, hi) {
  let best = null;
  let bestDist = Infinity;
  for (const t of list) {
    if (t < lo || t > hi) continue;
    const d = Math.abs(t - target);
    if (d < bestDist || (d === bestDist && (best === null || t < best))) {
      best = t;
      bestDist = d;
    }
  }
  return best;
}

function quietestIn(loud, lo, hi, fallback) {
  if (!loud?.values?.length || hi <= lo) return null;
  const step = Number(loud.step) > 0 ? Number(loud.step) : 0.05;
  const base = Number(loud.t0) || 0;
  const i0 = Math.max(0, Math.ceil((lo - base) / step));
  const i1 = Math.min(loud.values.length - 1, Math.floor((hi - base) / step));
  if (i1 < i0) return null;
  let bestT = null;
  let bestV = Infinity;
  for (let i = i0; i <= i1; i++) {
    const v = Number(loud.values[i]);
    if (!Number.isFinite(v)) continue;
    const t = base + i * step;
    if (v < bestV - 0.5 || (Math.abs(v - bestV) <= 0.5 && Math.abs(t - fallback) < Math.abs((bestT ?? Infinity) - fallback))) {
      bestV = v;
      bestT = t;
    }
  }
  return bestV <= -34 ? bestT : null;
}

// Pure, deterministic multimodal fusion for a single clip.
// Accepts normalized observation tracks and returns inspectable speaker_windows,
// reaction_candidates, and split_edits (J-cut / L-cut) on the exact rational frame grid.
export function fuseClipSignals({
  asset,
  duration_s = 0,
  rate: rawRate = 24,
  speechLines = [],
  speechTurns = [],
  speechFaces = [],
  visionFrames = [],
  faceAppearances = [],
  clipShotsRecord = null,
  clipMarksRecord = null,
  loudness = null,
  soundWindows = [],
  motion = null,
  beats = [],
  downbeats = [],
  holds = null,
  includeWords = false,
  minLeadS = DEFAULT_MIN_LEAD_S,
  maxLeadS = DEFAULT_MAX_LEAD_S,
} = {}) {
  if (holds === true) {
    return { asset, rate: '24', fps: 24, duration_s: 0, speaker_windows: [], reaction_candidates: [], split_edits: [] };
  }
  const rate = rateOf(rawRate ?? clipShotsRecord?.rate ?? 24) ?? RATES[24];
  const fps = round6(rate.toNumber());
  const rateStr = rate.toString();
  const heldRanges = Array.isArray(holds) ? holds : [];
  const touchesHold = (a, b) => heldRanges.length > 0 && overlaps(a, b, heldRanges);

  const frames = (visionFrames ?? [])
    .filter((f) => Number.isFinite(Number(f?.t)))
    .map((f) => ({ ...f, t: Number(f.t), _faces: facesOfFrame(f) }))
    .sort((a, b) => a.t - b.t);
  const shots = clipShotsRecord ? shotsOf(clipShotsRecord) : [];
  const marks = clipMarksRecord ? marksTold(clipMarksRecord, { put: true }) ?? [] : [];

  const maxTime = Math.max(
    Number(duration_s) || 0,
    ...(frames.length ? [frames.at(-1).t + frameStepOf(frames)] : []),
    ...(speechLines.length ? [Math.max(...speechLines.map((l) => Number(l.out_s) || 0))] : []),
    ...(speechTurns.length ? [Math.max(...speechTurns.map((t) => Number(t.out_s) || 0))] : []),
    ...(shots.length ? [shots.at(-1).out_s] : []),
  );
  const maxFrame = maxTime > 0 ? Math.max(1, Number(nearestFrame(maxTime, rate))) : null;

  // Step 1: Normalize speech segments from speechLines (preferred) or speechTurns, filtering held ranges.
  const rawSegments = (speechLines.length ? speechLines : speechTurns)
    .filter((s) => Number.isFinite(Number(s.in_s)) && Number.isFinite(Number(s.out_s)) && Number(s.out_s) > Number(s.in_s))
    .filter((s) => !touchesHold(...heardRange('speech.text', Number(s.in_s), Number(s.out_s))))
    .map((s) => ({
      in_s: Number(s.in_s),
      out_s: Number(s.out_s),
      speaker: typeof s.speaker === 'string' && s.speaker.trim() ? s.speaker.trim() : null,
      text: typeof s.text === 'string' ? s.text.trim() : '',
    }))
    .sort((a, b) => a.in_s - b.in_s || a.out_s - b.out_s);

  // Merge adjacent segments of the same speaker with short pause unless separated by a hold or shot cut.
  const merged = [];
  for (const seg of rawSegments) {
    const prev = merged.at(-1);
    const sameSpeaker = prev && (prev.speaker === seg.speaker || !prev.speaker || !seg.speaker);
    const gap = prev ? seg.in_s - prev.out_s : Infinity;
    const cutBetween = prev && shotBoundaryBetween(shots, prev.out_s, seg.in_s) !== null;
    const holdBetween = prev && touchesHold(prev.out_s, seg.in_s);
    if (prev && sameSpeaker && gap >= -0.05 && gap <= MERGE_GAP_S && !cutBetween && !holdBetween) {
      prev.out_s = Math.max(prev.out_s, seg.out_s);
      prev.speaker = prev.speaker ?? seg.speaker;
      prev.parts.push(seg);
    } else {
      merged.push({ in_s: seg.in_s, out_s: seg.out_s, speaker: seg.speaker, parts: [seg] });
    }
  }

  // Step 2: Classify every merged speech window into on_camera_speaker / off_camera_voiceover / ambiguous.
  const speakerWindows = [];
  for (const seg of merged) {
    const span = spanToFrames(seg.in_s, seg.out_s, rate, maxFrame);
    const winFrames = frames.filter((f) => f.t >= seg.in_s - 0.5 && f.t <= seg.out_s + 0.5);
    let frontalFrames = 0;
    let anyFaceFrames = 0;
    let maxFaceH = 0;
    let bestFaceBox = null;
    for (const f of winFrames) {
      const fboxes = f._faces;
      let hasAny = fboxes.length > 0 || (Number(f.faces) || 0) >= 1;
      let hasFrontal = false;
      for (const b of fboxes) {
        const yaw = b.yaw !== null ? Math.abs(b.yaw) : 0.25;
        if (b.h >= 0.08) hasAny = true;
        if (b.h >= 0.11 && yaw <= 0.45) {
          hasFrontal = true;
          if (b.h > maxFaceH) { maxFaceH = b.h; bestFaceBox = b; }
        }
      }
      if (hasAny) anyFaceFrames++;
      if (hasFrontal) frontalFrames++;
    }
    const frontalShare = winFrames.length ? frontalFrames / winFrames.length : 0;
    const anyFaceShare = winFrames.length ? anyFaceFrames / winFrames.length : 0;

    // Match lip-sync observation (speech.face) if present for this window.
    const lipMatch = (speechFaces ?? [])
      .filter((sf) => rangeOverlaps(Number(sf.in_s), Number(sf.out_s), seg.in_s, seg.out_s))
      .sort((a, b) => overlapLen(b.in_s, b.out_s, seg.in_s, seg.out_s) - overlapLen(a.in_s, a.out_s, seg.in_s, seg.out_s))[0] ?? null;

    const meanLufs = meanLoudIn(loudness, seg.in_s, seg.out_s);
    const snd = soundStatsIn(soundWindows, seg.in_s, seg.out_s);
    const lipCorr = lipMatch && Number.isFinite(Number(lipMatch.moves_with)) ? Number(lipMatch.moves_with) : null;
    const lipP = lipMatch && Number.isFinite(Number(lipMatch.by_chance)) ? Number(lipMatch.by_chance) : null;
    const lipConfirmed = !!(lipMatch?.face && lipCorr !== null && lipCorr >= 0.35 && (lipP === null || lipP <= 0.05));
    const lipNegated = !!(!lipMatch?.face && typeof lipMatch?.why === 'string' && /no face is seen|does not move with the words/.test(lipMatch.why));

    let kind = 'ambiguous';
    let confidence = 0.5;
    let reason = 'insufficient visual evidence to separate on-camera speech from voiceover';

    if (lipConfirmed) {
      kind = 'on_camera_speaker';
      confidence = clamp01(0.75 + 0.25 * lipCorr);
      reason = `lip motion tracks speech energy (corr ${round2(lipCorr)}${lipP !== null ? `, p=${round3(lipP)}` : ''})`;
    } else if (lipNegated && (anyFaceShare < 0.2 || /does not move/.test(lipMatch.why))) {
      kind = 'off_camera_voiceover';
      confidence = /does not move/.test(lipMatch.why) ? 0.86 : 0.9;
      reason = lipMatch.why;
    } else if (winFrames.length > 0 && frontalShare >= 0.5 && maxFaceH >= 0.11) {
      const vocalScore = (meanLufs !== null && meanLufs >= -24 ? 0.25 : meanLufs !== null && meanLufs >= -30 ? 0.12 : 0.1)
        + (snd.speech >= 0.6 ? 0.2 : snd.speech >= 0.4 ? 0.1 : 0.05);
      const visScore = 0.45 * frontalShare + Math.min(0.2, maxFaceH * 0.6);
      kind = 'on_camera_speaker';
      confidence = clamp01(visScore + vocalScore);
      reason = `frontal face in ${Math.round(frontalShare * 100)}% of frames (max height ${round2(maxFaceH)})${meanLufs !== null ? ` at ${round2(meanLufs)} LUFS` : ''}`;
    } else if (winFrames.length > 0 && anyFaceShare < 0.15) {
      kind = 'off_camera_voiceover';
      const loudBoost = meanLufs !== null && meanLufs >= -26 ? 0.15 : 0;
      const speechBoost = snd.speech >= 0.5 ? 0.15 : 0;
      confidence = clamp01(0.65 + loudBoost + speechBoost);
      reason = `speech heard with no visible face (${Math.round(anyFaceShare * 100)}% face frames)`;
    } else if (winFrames.length > 0 && frontalShare < 0.15 && anyFaceShare >= 0.15) {
      kind = 'ambiguous';
      confidence = 0.45;
      reason = 'face seen only in profile or distance without lip-sync confirmation';
    }

    const personKey = kind === 'on_camera_speaker'
      ? (lipMatch?.person_key ?? matchPersonKey(faceAppearances, seg.in_s, seg.out_s, lipMatch?.face?.box ?? bestFaceBox))
      : null;

    const overlay = hasOverlayIn(marks, span.in_s, span.out_s);
    const wordsText = includeWords ? seg.parts.map((p) => p.text).filter(Boolean).join(' ') : null;

    speakerWindows.push({
      index: speakerWindows.length,
      kind,
      ...span,
      rate: rateStr,
      ...(seg.speaker ? { speaker: seg.speaker } : {}),
      person_key: personKey,
      confidence: round2(confidence),
      has_overlay_mark: overlay,
      ...(includeWords && wordsText ? { words: wordsText } : {}),
      evidence: {
        lip_sync_corr: lipCorr !== null ? round2(lipCorr) : null,
        lip_sync_p: lipP !== null ? round3(lipP) : null,
        lip_sync_why: lipMatch?.why ?? null,
        frames_sampled: winFrames.length,
        frontal_face_share: round2(frontalShare),
        any_face_share: round2(anyFaceShare),
        max_face_h: round3(maxFaceH),
        mean_lufs: meanLufs !== null ? round2(meanLufs) : null,
        speech_conf: snd.speech,
        shot_index: shotIndexAt(shots, (span.in_s + span.out_s) / 2),
        reason,
      },
    });
  }

  // Step 3: Detect non-speaking reaction-shot candidates from visual face windows.
  const stepS = frameStepOf(frames);
  const halfStep = stepS / 2;
  const rawReactionRuns = [];
  let curRun = null;

  for (const f of frames) {
    const sh = shotAtTime(shots, f.t);
    const t0 = Math.max(sh ? sh.in_s : 0, f.t - halfStep);
    const t1 = Math.min(sh ? sh.out_s : (maxTime > 0 ? maxTime : f.t + halfStep), maxTime > 0 ? maxTime : f.t + halfStep, f.t + halfStep);
    const fboxes = f._faces.filter((b) => b.h >= 0.09 && (b.yaw === null || Math.abs(b.yaw) <= 0.65));
    const bestBox = fboxes.sort((a, b) => b.h - a.h)[0] ?? null;
    const framePerson = bestBox ? matchPersonKey(faceAppearances, t0, t1, bestBox) : null;

    // A frame is eligible as a reaction cutaway if a clear face is seen AND it is NOT the active
    // on-camera speaker (either no on-camera speech at this frame, OR a different person_key is listening).
    const activeOnCam = speakerWindows.find((sw) => sw.kind === 'on_camera_speaker' && rangeOverlaps(sw.in_s, sw.out_s, t0, t1));
    const samePersonSpeaking = activeOnCam && (!framePerson || !activeOnCam.person_key || framePerson === activeOnCam.person_key);
    const eligible = !!bestBox && !samePersonSpeaking && !touchesHold(t0, t1);

    const sameShot = curRun && shotIndexAt(shots, curRun.lastT) === (sh?.index ?? 0);
    const continuous = curRun && (f.t - curRun.lastT) <= Math.max(1.2, stepS * 2.5) && sameShot && (!framePerson || !curRun.personKey || framePerson === curRun.personKey);

    if (eligible && continuous) {
      curRun.end = t1;
      curRun.lastT = f.t;
      curRun.frames.push({ t: f.t, box: bestBox });
      if (!curRun.personKey && framePerson) curRun.personKey = framePerson;
    } else {
      if (curRun) rawReactionRuns.push(curRun);
      curRun = eligible ? { start: t0, end: t1, lastT: f.t, personKey: framePerson, frames: [{ t: f.t, box: bestBox }] } : null;
    }
  }
  if (curRun) rawReactionRuns.push(curRun);

  const reactionCandidates = [];
  for (const run of rawReactionRuns) {
    if (run.end - run.start < MIN_REACTION_S) continue;
    const span = spanToFrames(run.start, run.end, rate, maxFrame);
    if (span.duration_s < MIN_REACTION_S || touchesHold(span.in_s, span.out_s)) continue;

    const meanH = run.frames.reduce((s, x) => s + x.box.h, 0) / run.frames.length;
    const meanYaw = run.frames.reduce((s, x) => s + (x.box.yaw !== null ? Math.abs(x.box.yaw) : 0.25), 0) / run.frames.length;
    const mot = motionMeanIn(motion, span.in_s, span.out_s);
    const snd = soundStatsIn(soundWindows, span.in_s, span.out_s);
    const overlay = hasOverlayIn(marks, span.in_s, span.out_s);

    // Check overlap with voiceover / other-speaker speech, or immediate post-line beat.
    const overlappingSpeech = speakerWindows
      .map((sw) => ({ sw, ov: overlapLen(sw.in_s, sw.out_s, span.in_s, span.out_s) }))
      .filter((x) => x.ov > 0.25)
      .sort((a, b) => b.ov - a.ov)[0] ?? null;

    const priorSpeech = speakerWindows
      .filter((sw) => sw.out_s <= span.in_s + 0.2 && span.in_s - sw.out_s <= POST_LINE_WINDOW_S)
      .sort((a, b) => b.out_s - a.out_s)[0] ?? null;

    const beatNear = nearestTime(beats, span.in_s, span.in_s - 0.5, span.in_s + 0.5);
    const beatGap = beatNear !== null ? round3(Math.abs(beatNear - span.in_s)) : null;

    let kind = 'silent_cutaway';
    let speechRef = null;
    let speechGapS = null;
    let reason = `non-speaking face held for ${round2(span.duration_s)} s`;

    if (overlappingSpeech) {
      kind = 'listener_reaction';
      speechRef = overlappingSpeech.sw.index;
      speechGapS = 0;
      reason = `non-speaking face during ${overlappingSpeech.sw.kind.replace(/_/g, ' ')} (${round2(overlappingSpeech.ov)} s overlap)`;
    } else if (priorSpeech) {
      kind = 'post_line_reaction';
      speechRef = priorSpeech.index;
      speechGapS = round3(Math.max(0, span.in_s - priorSpeech.out_s));
      reason = `face holds ${round2(span.duration_s)} s right after speech window #${priorSpeech.index}`;
    }

    // Score reaction quality: prominent frontal face + gentle natural motion + laughter/post-line/listener boost - overlay penalty.
    const faceScore = Math.min(0.4, meanH * 1.4) + 0.25 * Math.max(0, 1 - meanYaw);
    const contextBoost = kind === 'listener_reaction' ? 0.2 : kind === 'post_line_reaction' ? 0.18 : 0.05;
    const laughBoost = snd.laugh >= 0.4 ? 0.12 : 0;
    const motionScore = mot === null ? 0.05 : mot <= 0.18 ? 0.08 : mot <= 0.35 ? 0.04 : -0.08;
    const overlayPenalty = overlay ? -0.15 : 0;
    const score = clamp01(faceScore + contextBoost + laughBoost + motionScore + overlayPenalty);

    reactionCandidates.push({
      index: reactionCandidates.length,
      kind,
      ...span,
      rate: rateStr,
      person_key: run.personKey ?? matchPersonKey(faceAppearances, span.in_s, span.out_s),
      score: round2(score),
      has_overlay_mark: overlay,
      aligned_to: {
        speech_index: speechRef,
        speech_gap_s: speechGapS,
        beat_s: beatNear !== null ? round3(beatNear) : null,
        beat_gap_s: beatGap,
      },
      evidence: {
        frames_sampled: run.frames.length,
        mean_face_h: round3(meanH),
        mean_yaw: round3(meanYaw),
        motion_mean: mot,
        laugh_conf: snd.laugh,
        speech_overlap_s: overlappingSpeech ? round3(overlappingSpeech.ov) : 0,
        shot_index: shotIndexAt(shots, (span.in_s + span.out_s) / 2),
        reason,
      },
    });
  }

  // Step 4: Derive J-cut (entry) and L-cut (exit) split-edit candidates on the exact rational frame grid.
  const splitEdits = [];
  const minLead = Math.max(0.1, Number(minLeadS) || DEFAULT_MIN_LEAD_S);
  const maxLead = Math.max(minLead + 0.1, Number(maxLeadS) || DEFAULT_MAX_LEAD_S);
  const shotEdges = shots.flatMap((s) => [s.in_s, s.out_s]).filter((t) => t > 0.05 && (maxTime === 0 || t < maxTime - 0.05));

  for (let idx = 0; idx < speakerWindows.length; idx++) {
    const sw = speakerWindows[idx];
    const prevSw = idx > 0 ? speakerWindows[idx - 1] : null;
    const nextSw = idx + 1 < speakerWindows.length ? speakerWindows[idx + 1] : null;

    // 4a. J-cut entry candidate (audio leads video: audio_cut_frame < video_cut_frame -> split_frames < 0).
    // Valid whenever the window is long enough to delay the picture cut without swallowing >50% of the utterance.
    const maxAllowedLead = Math.min(maxLead, sw.duration_s * 0.5);
    if (maxAllowedLead >= minLead) {
      // Choose clean audio entry slightly before speech onset (breath room <= 0.12s) without clipping previous utterance or hold.
      const prevEnd = prevSw ? prevSw.out_s + 0.05 : 0;
      const desiredAudioIn = Math.max(prevEnd, sw.in_s - 0.08);
      const audioPt = pointToFrame(desiredAudioIn, rate, maxFrame);
      const lo = audioPt.s + minLead;
      const hi = audioPt.s + maxAllowedLead;
      const target = Math.min(hi, Math.max(lo, audioPt.s + DEFAULT_SPLIT_TARGET_S));

      const shotSnap = nearestTime(shotEdges, target, lo, hi);
      const downbeatSnap = nearestTime(downbeats, target, lo, hi);
      const beatSnap = nearestTime(beats, target, lo, hi);
      const pauseSnap = quietestIn(loudness, lo, hi, target);

      let snappedTo = 'frame_grid';
      let rawVideoIn = target;
      let snapBoost = 0.05;
      if (shotSnap !== null) { rawVideoIn = shotSnap; snappedTo = 'shot_boundary'; snapBoost = 0.25; }
      else if (downbeatSnap !== null) { rawVideoIn = downbeatSnap; snappedTo = 'downbeat'; snapBoost = 0.22; }
      else if (beatSnap !== null) { rawVideoIn = beatSnap; snappedTo = 'beat'; snapBoost = 0.18; }
      else if (pauseSnap !== null) { rawVideoIn = pauseSnap; snappedTo = 'breath_pause'; snapBoost = 0.14; }

      const videoPt = pointToFrame(rawVideoIn, rate, maxFrame);
      const splitFrames = audioPt.frame - videoPt.frame; // negative for J-cut
      if (splitFrames < 0 && !touchesHold(audioPt.s, videoPt.s)) {
        const splitQ = onGrid(splitFrames, rate);
        const overlay = hasOverlayIn(marks, audioPt.s, videoPt.s);
        const score = clamp01(0.55 + snapBoost + (sw.kind === 'on_camera_speaker' ? 0.12 : 0.04) - (overlay ? 0.12 : 0));
        splitEdits.push({
          kind: 'j_cut',
          speech_index: sw.index,
          speaker: sw.speaker ?? null,
          person_key: sw.person_key,
          rate: rateStr,
          video_cut_frame: videoPt.frame,
          video_cut_rat: videoPt.rat,
          video_cut_s: videoPt.s,
          audio_cut_frame: audioPt.frame,
          audio_cut_rat: audioPt.rat,
          audio_cut_s: audioPt.s,
          split_frames: splitFrames,
          split_rat: ratOf(splitQ),
          split_s: round6(splitQ.toNumber()),
          snapped_to: snappedTo,
          score: round2(score),
          has_overlay_mark: overlay,
          evidence: {
            speech_kind: sw.kind,
            speech_in_s: sw.in_s,
            speech_out_s: sw.out_s,
            reason: `audio leads picture by ${Math.abs(splitFrames)} frames (${round3(Math.abs(splitQ.toNumber()))} s), video cut aligned to ${snappedTo.replace(/_/g, ' ')}`,
          },
        });
      }
    }

    // 4b. L-cut exit candidate (audio trails video: audio_cut_frame > video_cut_frame -> split_frames > 0).
    // Cuts picture early onto a reaction / next shot while the speaker finishes cleanly without clipping a word.
    const maxAllowedTrail = Math.min(maxLead, sw.duration_s * 0.5);
    if (maxAllowedTrail >= minLead) {
      const nextStart = nextSw ? nextSw.in_s - 0.05 : (maxTime || sw.out_s + 0.15);
      const desiredAudioOut = Math.min(nextStart, sw.out_s + 0.1);
      const audioPt = pointToFrame(Math.max(sw.out_s, desiredAudioOut), rate, maxFrame);
      const lo = Math.max(sw.in_s + minLead, audioPt.s - maxAllowedTrail);
      const hi = audioPt.s - minLead;
      if (hi >= lo) {
        const target = Math.max(lo, Math.min(hi, audioPt.s - DEFAULT_SPLIT_TARGET_S));
        // Also check if a reaction candidate starts near the exit!
        const reactSnap = nearestTime(reactionCandidates.map((r) => r.in_s), target, lo, hi);
        const shotSnap = nearestTime(shotEdges, target, lo, hi);
        const downbeatSnap = nearestTime(downbeats, target, lo, hi);
        const beatSnap = nearestTime(beats, target, lo, hi);
        const pauseSnap = quietestIn(loudness, lo, hi, target);

        let snappedTo = 'frame_grid';
        let rawVideoOut = target;
        let snapBoost = 0.05;
        if (shotSnap !== null) { rawVideoOut = shotSnap; snappedTo = 'shot_boundary'; snapBoost = 0.25; }
        else if (reactSnap !== null) { rawVideoOut = reactSnap; snappedTo = 'reaction_onset'; snapBoost = 0.24; }
        else if (downbeatSnap !== null) { rawVideoOut = downbeatSnap; snappedTo = 'downbeat'; snapBoost = 0.22; }
        else if (beatSnap !== null) { rawVideoOut = beatSnap; snappedTo = 'beat'; snapBoost = 0.18; }
        else if (pauseSnap !== null) { rawVideoOut = pauseSnap; snappedTo = 'breath_pause'; snapBoost = 0.14; }

        const videoPt = pointToFrame(rawVideoOut, rate, maxFrame);
        const splitFrames = audioPt.frame - videoPt.frame; // positive for L-cut
        if (splitFrames > 0 && !touchesHold(videoPt.s, audioPt.s)) {
          const splitQ = onGrid(splitFrames, rate);
          const overlay = hasOverlayIn(marks, videoPt.s, audioPt.s);
          const score = clamp01(0.55 + snapBoost + (sw.kind === 'on_camera_speaker' ? 0.12 : 0.04) - (overlay ? 0.12 : 0));
          splitEdits.push({
            kind: 'l_cut',
            speech_index: sw.index,
            speaker: sw.speaker ?? null,
            person_key: sw.person_key,
            rate: rateStr,
            video_cut_frame: videoPt.frame,
            video_cut_rat: videoPt.rat,
            video_cut_s: videoPt.s,
            audio_cut_frame: audioPt.frame,
            audio_cut_rat: audioPt.rat,
            audio_cut_s: audioPt.s,
            split_frames: splitFrames,
            split_rat: ratOf(splitQ),
            split_s: round6(splitQ.toNumber()),
            snapped_to: snappedTo,
            score: round2(score),
            has_overlay_mark: overlay,
            evidence: {
              speech_kind: sw.kind,
              speech_in_s: sw.in_s,
              speech_out_s: sw.out_s,
              reason: `audio trails picture by ${splitFrames} frames (${round3(splitQ.toNumber())} s), video exit aligned to ${snappedTo.replace(/_/g, ' ')}`,
            },
          });
        }
      }
    }
  }

  return {
    asset,
    rate: rateStr,
    fps,
    duration_s: round6(maxTime),
    speaker_windows: speakerWindows,
    reaction_candidates: reactionCandidates,
    split_edits: splitEdits,
  };
}

export function parseFusionQuery(q) {
  onlyTakes(q, 'fusion');
  const asset = q.get('asset') ? String(q.get('asset')).trim() : null;
  if (asset && !ASSET_ID.test(asset)) throw new Refusal({ field: 'asset', fix: 'asset is an asset id like a0123456789abcdef.' });
  const song = q.get('song') ? String(q.get('song')).trim() : null;
  if (song && !ASSET_ID.test(song)) throw new Refusal({ field: 'song', fix: 'song is an asset id like a0123456789abcdef.' });
  const kind = q.get('kind') ? String(q.get('kind')).trim() : null;
  const VALID_KINDS = ['on_camera_speaker', 'off_camera_voiceover', 'ambiguous', 'reaction', 'j_cut', 'l_cut'];
  if (kind && !VALID_KINDS.includes(kind)) {
    throw new Refusal({ field: 'kind', fix: `kind must be one of: ${VALID_KINDS.join(', ')}.` });
  }
  const numOpt = (name, def, lo, hi) => {
    const raw = q.get(name);
    if (raw === null || raw === '') return def;
    const v = Number(raw);
    if (!Number.isFinite(v) || v < lo || v > hi) throw new Refusal({ field: name, fix: `${name} must be a number from ${lo} to ${hi}.` });
    return v;
  };
  const minLeadS = numOpt('min_lead_s', DEFAULT_MIN_LEAD_S, 0.1, 4);
  const maxLeadS = numOpt('max_lead_s', DEFAULT_MAX_LEAD_S, minLeadS, 6);
  const rawWords = q.get('include_words');
  const includeWords = rawWords === 'true' || rawWords === '1';
  let limit = DEFAULT_LIMIT;
  const rawLim = q.get('limit');
  if (rawLim !== null && rawLim !== '') {
    if (!/^\d{1,4}$/.test(rawLim) || Number(rawLim) < 1) throw new Refusal({ field: 'limit', fix: 'limit is 1 to 2000.' });
    limit = Math.min(2000, Number(rawLim));
  }
  return { asset, song, kind, minLeadS, maxLeadS, includeWords, limit };
}

function loadLatestByAsset(db, project, names, assetIds = null) {
  const byAsset = new Map();
  const placeholders = names.map(() => '?').join(',');
  const sql = assetIds?.length
    ? `SELECT asset, name, run, in_s, out_s, value FROM observations WHERE project = ? AND name IN (${placeholders}) AND asset IN (${assetIds.map(() => '?').join(',')}) ORDER BY event DESC`
    : `SELECT asset, name, run, in_s, out_s, value FROM observations WHERE project = ? AND name IN (${placeholders}) AND asset IS NOT NULL ORDER BY event DESC`;
  const rows = db.prepare(sql).all(project, ...names, ...(assetIds ?? []));
  const topRun = new Map();
  for (const r of rows) {
    const rk = `${r.asset}\0${r.name}`;
    const runNum = Number(String(r.run ?? '').slice(1)) || 0;
    const cur = topRun.get(rk);
    if (cur === undefined) topRun.set(rk, runNum);
    else if (runNum !== cur) continue;
    let m = byAsset.get(r.asset);
    if (!m) { m = new Map(); byAsset.set(r.asset, m); }
    let arr = m.get(r.name);
    if (!arr) { arr = []; m.set(r.name, arr); }
    arr.push({ in_s: r.in_s !== null ? Number(r.in_s) : null, out_s: r.out_s !== null ? Number(r.out_s) : null, run: r.run, value: readable(r.value) });
  }
  return byAsset;
}

function songBeatsFor(db, project, songId) {
  const rows = songId
    ? db.prepare("SELECT asset, value FROM observations WHERE project = ? AND asset = ? AND name = 'music.beats' ORDER BY event DESC LIMIT 1").all(project, songId)
    : db.prepare("SELECT asset, value FROM observations WHERE project = ? AND name = 'music.beats' AND asset IS NOT NULL ORDER BY event DESC LIMIT 1").all(project);
  const r = rows[0];
  if (!r) return { song: null, beats: [], downbeats: [] };
  const v = readable(r.value) ?? {};
  const beats = Array.isArray(v.beats) ? v.beats.map(Number).filter(Number.isFinite).sort((a, b) => a - b) : [];
  const downbeats = Array.isArray(v.downbeats) ? v.downbeats.map(Number).filter(Number.isFinite).sort((a, b) => a - b) : [];
  return { song: r.asset, beats, downbeats };
}

export function fusionOfProject(store, project, opts = {}, reader = OWNER_READER) {
  checkProjectId(project, 'project');
  const isOwner = !!reader.owner;
  const scope = !isOwner && typeof reader.lane === 'string' ? scopeOf(store, reader.lane) : null;
  if (scope && scope.project !== project) {
    throw new Refusal({ field: 'project', fix: `your work is in project ${scope.project}: read fusion inside that project.` }, 403);
  }
  store.needProject(project);

  const speechAllowed = isOwner || !!reader.speechSeen?.(project, 'P');
  const wantWords = !!opts.includeWords && speechAllowed;
  const minLeadS = opts.minLeadS ?? DEFAULT_MIN_LEAD_S;
  const maxLeadS = opts.maxLeadS ?? DEFAULT_MAX_LEAD_S;
  const head = store.head?.()?.hash ?? null;
  const visKey = `${project}\0${opts.asset ?? ''}\0${opts.song ?? ''}\0${minLeadS}\0${maxLeadS}\0${wantWords ? 1 : 0}\0${readerKey(reader, project)}`;
  if (head) {
    let entry = fusionCache.get(store);
    if (!entry || entry.head !== head) {
      entry = { head, byKey: new Map() };
      fusionCache.set(store, entry);
    }
    const hit = entry.byKey.get(visKey);
    if (hit) return filterFusionResult(hit, opts);
  }

  const db = store.db;
  const muted = mutedBy(store);
  const allAssets = store.listAssets(project).filter((a) => a.type === 'video' && (!opts.asset || a.id === opts.asset));
  const eligibleAssets = allAssets.filter((a) => store.heldOf(a.id) !== true);
  const assetIds = eligibleAssets.map((a) => a.id);

  const obsNames = ['speech.text', 'speech.turn', 'speech.face', 'vision.frames', 'clip.shots', 'clip.marks', 'loudness.momentary', 'sound.windows', 'motion.ydif'];
  const obsByAsset = assetIds.length ? loadLatestByAsset(db, project, obsNames, assetIds) : new Map();
  const musicInfo = songBeatsFor(db, project, opts.song ?? null);

  // Unnamed face appearances when vision.faces is enabled (strictly local unnamed person_key only!).
  const appearancesByAsset = new Map();
  if (store.settingOf(project, 'vision.faces') === true) {
    try {
      const fRes = facesOfProject(store, project, { reader: { owner: isOwner, seen: reader.seen, lane: reader.lane } });
      for (const c of fRes.clusters ?? []) {
        for (const a of c.appearances ?? []) {
          if (!a?.asset) continue;
          let arr = appearancesByAsset.get(a.asset);
          if (!arr) { arr = []; appearancesByAsset.set(a.asset, arr); }
          arr.push({ t: Number(a.t) || 0, box: Array.isArray(a.box) ? a.box : null, person_key: c.person_key });
        }
      }
    } catch { /* vision.faces optional */ }
  }

  const clips = [];
  for (const a of eligibleAssets.sort((x, y) => x.id.localeCompare(y.id))) {
    const hold = store.heldOf(a.id);
    if (hold === true) continue;
    const obs = obsByAsset.get(a.id);
    if (!obs) continue;

    const filterUnmuted = (rows) => (rows ?? []).filter((r) => isOwner || !heardHeld(hold, muted(r.run)));
    const speechLines = filterUnmuted(obs.get('speech.text')).map((r) => ({
      in_s: r.in_s, out_s: r.out_s,
      speaker: r.value?.speaker ?? null,
      text: wantWords ? (r.value?.text ?? '') : '',
    }));
    const speechTurns = filterUnmuted(obs.get('speech.turn')).map((r) => ({
      in_s: r.in_s, out_s: r.out_s, speaker: r.value?.speaker ?? null,
    }));
    const speechFaces = filterUnmuted(obs.get('speech.face')).map((r) => ({
      in_s: r.in_s, out_s: r.out_s, ...(r.value ?? {}),
    }));
    const visionFrames = obs.get('vision.frames')?.[0]?.value?.frames ?? [];
    const clipShotsRecord = obs.get('clip.shots')?.[0]?.value ?? null;
    const clipMarksRecord = obs.get('clip.marks')?.[0]?.value ?? null;
    const loudness = obs.get('loudness.momentary')?.[0]?.value ?? null;
    const soundWindows = obs.get('sound.windows')?.[0]?.value?.windows ?? [];
    const motion = obs.get('motion.ydif')?.[0]?.value ?? null;

    if (!speechLines.length && !speechTurns.length && !visionFrames.length) continue;

    const fused = fuseClipSignals({
      asset: a.id,
      duration_s: Number(a.duration) || 0,
      rate: a.rate ?? a.media?.rate ?? clipShotsRecord?.rate ?? 24,
      speechLines,
      speechTurns,
      speechFaces,
      visionFrames,
      faceAppearances: appearancesByAsset.get(a.id) ?? [],
      clipShotsRecord,
      clipMarksRecord,
      loudness,
      soundWindows,
      motion,
      beats: musicInfo.beats,
      downbeats: musicInfo.downbeats,
      holds: Array.isArray(hold) ? hold : null,
      includeWords: wantWords,
      minLeadS,
      maxLeadS,
    });
    if (fused.speaker_windows.length || fused.reaction_candidates.length || fused.split_edits.length) {
      clips.push(fused);
    }
  }

  const base = {
    project,
    song_beat_grid: musicInfo.song,
    words_included: wantWords,
    share_speech_required_for_words: true,
    clips,
  };
  if (head) fusionCache.get(store)?.byKey.set(visKey, base);
  return filterFusionResult(base, opts);
}

function filterFusionResult(base, opts = {}) {
  const kind = opts.kind ?? null;
  const limit = opts.limit ?? DEFAULT_LIMIT;
  let speakerTotal = 0; let onCamTotal = 0; let voTotal = 0; let reactTotal = 0; let jTotal = 0; let lTotal = 0;
  const clips = [];
  for (const c of base.clips) {
    const sw = kind && ['on_camera_speaker', 'off_camera_voiceover', 'ambiguous'].includes(kind)
      ? c.speaker_windows.filter((x) => x.kind === kind)
      : kind && ['reaction', 'j_cut', 'l_cut'].includes(kind) ? [] : c.speaker_windows;
    const rc = kind === 'reaction' ? c.reaction_candidates : kind ? [] : c.reaction_candidates;
    const se = kind === 'j_cut' || kind === 'l_cut'
      ? c.split_edits.filter((x) => x.kind === kind)
      : kind ? [] : c.split_edits;
    speakerTotal += sw.length;
    onCamTotal += sw.filter((x) => x.kind === 'on_camera_speaker').length;
    voTotal += sw.filter((x) => x.kind === 'off_camera_voiceover').length;
    reactTotal += rc.length;
    jTotal += se.filter((x) => x.kind === 'j_cut').length;
    lTotal += se.filter((x) => x.kind === 'l_cut').length;
    if (sw.length || rc.length || se.length) {
      clips.push({ ...c, speaker_windows: sw, reaction_candidates: rc, split_edits: se });
    }
  }
  const trimmed = clips.slice(0, limit);
  return {
    project: base.project,
    song_beat_grid: base.song_beat_grid,
    words_included: base.words_included,
    counts: {
      clips: clips.length,
      speaker_windows: speakerTotal,
      on_camera_speaker: onCamTotal,
      off_camera_voiceover: voTotal,
      reaction_candidates: reactTotal,
      j_cuts: jTotal,
      l_cuts: lTotal,
    },
    clips: trimmed,
    line: `Multimodal fusion for ${base.project}: ${clips.length} clips (${onCamTotal} on-camera speaker, ${voTotal} off-camera voiceover, ${reactTotal} reaction candidates, ${jTotal} J-cuts, ${lTotal} L-cuts).`,
  };
}

export function createFusionViews({ store }) {
  return {
    route(p, q) {
      if (p !== '/api/board/fusion') return undefined;
      const project = q.get('project');
      checkProjectId(project, 'project');
      return fusionOfProject(store, project, parseFusionQuery(q), OWNER_READER);
    },
  };
}
