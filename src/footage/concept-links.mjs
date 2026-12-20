// Measured examples of the editing concepts: each concept beside real ranges of the footage and shots of the film.
import { rangeUri } from '../records.mjs';
import { Refusal } from '../refusal.mjs';
import { shotsOfVersion } from '../shots.mjs';
import {
  OWNER_READER, DERIVED_ANALYZER_VERSION, OPENING_ENV_LABELS, NAT_SOUND_LABELS, round2, round3, labelWays,
} from './common.mjs';
import { projectClipProfiles } from './profile-cache.mjs';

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
