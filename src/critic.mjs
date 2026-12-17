// Critic stage: evaluates a version (branch, export, sequence, or scene) against the craft checks
// in continuity.mjs and the project's measured reference videos in reference-metrics.mjs. When
// blocking issues are found, returns verdict "hold" with all findings summarized as the hold
// reason, and can hold back a branch or run export before the owner sees it.
//
//   GET /api/board/critic?project=<id>&version=<ref>[&reference=<aid>]   owner board read
//   read("cut0://critic/<project>/<version>[?reference=<aid>]")          agent door read
import { Refusal, checkProjectId } from './refusal.mjs';
import { ASSET_ID } from './records.mjs';
import { continuityOf } from './continuity.mjs';
import { projectReferences } from './reference-metrics.mjs';
import { briefOpenNotes } from './notes.mjs';

const OWNER_READER = Object.freeze({ owner: true, seen: () => true, shown: () => true });
export const CRITIC_ACTOR = Object.freeze({ actor: 'cut0.critic', type: 'daemon' });

const BLOCKING_CHECKS = new Set([
  'duplicate_footage',
  'clip_used_twice',
  'adjacent_same_moment',
  'weak_drop_pick',
  'song_fade_cut',
  'song_mid_phrase_cut',
  'join_level_jump',
  'clipped_before_payoff',
  'outside_group_face',
  'camera_clash',
  'placeholder_done',
  'mid_word_cut',
  'unducked_music',
]);

const ADVISORY_CHECKS = new Set([
  'flash_frame',
  'unintended_gap',
  'loudness_jump',
  'beat_misaligned',
]);

function capReason(s, max = 500) {
  const t = String(s ?? '').replace(/\s+/g, ' ').trim();
  return t.length > max ? `${t.slice(0, max - 3)}...` : t;
}

export function reviewVersion(store, project, versionRef, { reference = null, reader = OWNER_READER } = {}) {
  checkProjectId(project, 'project');
  store.needProject(project);
  if (typeof versionRef !== 'string' || !versionRef.trim()) {
    throw new Refusal({ field: 'version', fix: 'version is a branch id (b<n>), export id (x<n>), sequence id (a<hex>), scene id (sc<n>), or "film".' });
  }
  if (reference !== null && reference !== undefined && reference !== '' && !ASSET_ID.test(reference)) {
    throw new Refusal({ field: 'reference', fix: 'reference is an asset id like a0123456789abcdef.' });
  }

  const cont = continuityOf(store, project, { version: versionRef.trim(), reader });
  const defaultPin = cont.version_pin ?? { film_s: 0, part: cont.scene ? { id: cont.scene, name: null } : null, clip: null, source_s: null, song: null };
  const findings = [];
  for (const f of cont.findings ?? []) {
    const kind = f.check ?? f.kind ?? 'check';
    const severity = BLOCKING_CHECKS.has(kind) ? 'blocking' : (ADVISORY_CHECKS.has(kind) ? 'advisory' : 'advisory');
    findings.push({
      source: 'check',
      kind,
      ...(f.alias ? { alias: f.alias } : {}),
      severity,
      summary: f.message ?? f.line ?? kind,
      ...(f.scene ? { scene: f.scene } : {}),
      ...(f.at_s !== undefined ? { at_s: f.at_s } : {}),
      pin: f.pin ?? defaultPin,
      ...(Array.isArray(f.ranges) && f.ranges.length ? { ranges: f.ranges } : {}),
    });
  }

  // Compare against project reference videos (when any exist).
  let refComparisons = [];
  const hasRefs = reference || store.listAssets(project, { reference: true }).length > 0;
  if (hasRefs) {
    try {
      const refOut = projectReferences(store, project, { asset: reference || null, version: versionRef.trim(), reader });
      for (const r of refOut.references ?? []) {
        const cmp = r.comparison;
        if (!cmp) continue;
        refComparisons.push(cmp);
        const ratio = cmp.avg_shot_ratio;
        if (ratio !== null && (ratio >= 2.5 || ratio <= 0.4)) {
          findings.push({
            source: 'reference',
            kind: 'reference_pacing',
            severity: 'blocking',
            reference: r.asset,
            pin: defaultPin,
            summary: `Shot pacing diverges sharply from reference ${r.asset} (${ratio}x: avg ${refOut.version?.shots?.avg_shot_s} s vs ${r.shots?.avg_shot_s} s).`,
          });
        } else if (ratio !== null && (ratio >= 1.6 || ratio <= 0.62)) {
          findings.push({
            source: 'reference',
            kind: 'reference_pacing',
            severity: 'advisory',
            reference: r.asset,
            pin: defaultPin,
            summary: `Shot pacing differs from reference ${r.asset} (${ratio}x: avg ${refOut.version?.shots?.avg_shot_s} s vs ${r.shots?.avg_shot_s} s).`,
          });
        }
        if (cmp.beat_cut_share_delta !== null && cmp.beat_cut_share_delta <= -0.35) {
          const pp = Math.round(cmp.beat_cut_share_delta * 100);
          findings.push({
            source: 'reference',
            kind: 'reference_beat_sync',
            severity: 'blocking',
            reference: r.asset,
            pin: defaultPin,
            summary: `Beat-cut alignment is ${Math.abs(pp)} pp below reference ${r.asset}.`,
          });
        }
        if (cmp.song_change_match === false && r.song_change_summary?.dominant_style === 'hard_cut' && refOut.version?.song_change_summary?.dominant_style === 'dip_fade') {
          findings.push({
            source: 'reference',
            kind: 'reference_song_change',
            severity: 'blocking',
            reference: r.asset,
            pin: defaultPin,
            summary: `Song transitions use dip-fade where reference ${r.asset} uses hard cuts.`,
          });
        }
      }
    } catch {
      // If a version cannot be measured against references (e.g. unbuilt), keep continuity findings alone.
    }
  }

  // Surface open owner notes on this scene/version as advisory critic checks.
  try {
    const openNotes = briefOpenNotes(store, project, { scene: cont.scene ?? null, reader, limit: 25 });
    for (const n of openNotes) {
      findings.push({
        source: 'note',
        kind: 'unanswered_owner_note',
        severity: 'advisory',
        note: n.id,
        ...(n.scene ? { scene: n.scene } : {}),
        ...(typeof n.pin?.film_s === 'number' ? { at_s: n.pin.film_s } : {}),
        pin: n.pin ?? defaultPin,
        summary: `Open owner note ${n.id} remains unanswered: "${capReason(n.text, 120)}"`,
      });
    }
  } catch { /* ignore if scene cannot be resolved */ }

  const blocking = findings.filter((f) => f.severity === 'blocking');
  const advisory = findings.filter((f) => f.severity === 'advisory');
  const verdict = blocking.length > 0 ? 'hold' : 'pass';
  const reason = verdict === 'hold'
    ? capReason(`Held by critic (${blocking.length} issue${blocking.length === 1 ? '' : 's'}): ${blocking.map((f) => f.summary).join('; ')}`)
    : null;

  return {
    project,
    version: versionRef.trim(),
    verdict,
    blocking: blocking.length,
    advisory: advisory.length,
    findings,
    song_joins: cont.song_joins ?? [],
    reference_comparisons: refComparisons,
    reason,
    line: verdict === 'hold'
      ? reason
      : `Critic passed ${versionRef.trim()} (${advisory.length} advisory note${advisory.length === 1 ? '' : 's'}).`,
  };
}

// Apply a critic hold to a branch's version_state, never overwriting an owner-set version_state.
export function applyCriticHold(store, project, branchId, review, env = CRITIC_ACTOR) {
  if (!review || review.verdict !== 'hold' || !review.reason) return { held: false, review };
  const bs = store.branchStateRow(branchId);
  if (bs && bs.owner_event !== null) return { held: false, owner_locked: true, review };
  store.setVersionState(env, project, { branch: branchId, held: review.reason });
  return { held: true, reason: review.reason, review };
}

export function createCriticViews({ store }) {
  return {
    route(p, q) {
      if (p !== '/api/board/critic') return undefined;
      const allowed = new Set(['project', 'version', 'reference']);
      for (const k of q.keys()) {
        if (!allowed.has(k)) throw new Refusal({ field: k, fix: `unknown query parameter ${JSON.stringify(k)} on critic.` });
      }
      const project = q.get('project');
      checkProjectId(project, 'project');
      const version = q.get('version');
      const reference = q.get('reference') || null;
      return reviewVersion(store, project, version, { reference, reader: OWNER_READER });
    },
  };
}
