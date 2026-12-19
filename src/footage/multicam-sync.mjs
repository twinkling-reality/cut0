import { round6, rangeUri } from '../records.mjs';
import { overlaps } from '../holds.mjs';
import { Refusal } from '../refusal.mjs';
import { shotsOfVersion } from '../shots.mjs';
import {
  OWNER_READER, DERIVED_ANALYZER_VERSION, OPENING_ENV_LABELS, NAT_SOUND_LABELS, round2, round3, labelWays,
} from './common.mjs';
import {
  AUDIO_SYNC_ANALYZER, buildAudioEnvelope, correlateAudioEnvelopes,
} from './derived-audio.mjs';
import { projectClipProfiles } from './profile-cache.mjs';

export { AUDIO_SYNC_ANALYZER, buildAudioEnvelope, correlateAudioEnvelopes };

const AUDIO_SYNC_MAX_PAIRS = 250;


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
      } else if (f.kind === 'sound_event' && labelWays(f).some((w) => NAT_SOUND_LABELS.has(w)) && (f.raw.speech_conf_max ?? 1) < 0.3 && f.to_s - f.from_s >= 2) {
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

  // What cut0 finds in the film as it plays now (techniques.mjs): the shot it is on, the most telling there first.
  try {
    for (const shot of shotsOfVersion(store, project, 'film', { limit: 2000, techniques: true }, reader).shots) {
      if (!shot.clip || !(shot.source_out_s > shot.source_in_s)) continue;
      for (const [k, t] of (shot.techniques ?? []).entries()) {
        push(t.concept, {
          asset: shot.clip, from_s: shot.source_in_s, to_s: shot.source_out_s,
          subject: rangeUri(shot.clip, String(shot.source_in_s), String(shot.source_out_s)),
          label: `shot ${shot.index} of the film: ${t.line}`,
          raw: { film_at_s: t.at_s, shot: shot.index, ...t.numbers },
          analyzer: { name: 'cut0.techniques', version: DERIVED_ANALYZER_VERSION },
          _score: 1000 - k,
        });
      }
    }
  } catch (e) { if (!(e instanceof Refusal)) throw e; /* a project with no film yet */ }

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
