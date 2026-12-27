// Critic stage: evaluates a version (branch, export, sequence, or scene) against the craft checks
// in continuity.mjs and the project's measured reference videos in reference-metrics.mjs. When
// blocking issues are found, returns verdict "hold" with all findings summarized as the hold
// reason, and can hold back a branch or run export before the owner sees it.
//
//   GET /api/board/critic?project=<id>&version=<ref>[&reference=<aid>]   owner board read
//   read("cut0://critic/<project>/<version>[?reference=<aid>]")          agent door read
import { Refusal, checkProjectId } from './refusal.mjs';
import { onlyTakes } from './addresses.mjs';
import { ASSET_ID } from './records.mjs';
import { continuityOf } from './continuity.mjs';
import { standingChecksFor } from './continuity/rules.mjs';
import { projectReferences } from './reference-metrics.mjs';
import { briefOpenNotes } from './notes.mjs';

const OWNER_READER = Object.freeze({ owner: true, seen: () => true, shown: () => true });
export const CRITIC_ACTOR = Object.freeze({ actor: 'cut0.critic', type: 'daemon' });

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
  const standing = standingChecksFor(store, project);
  const refRule = (measure) => standing.find((c) => c.measure === measure) ?? null;
  const defaultPin = cont.version_pin ?? { film_s: 0, part: cont.scene ? { id: cont.scene, name: null } : null, clip: null, source_s: null, song: null };
  const findings = [];
  const measurements = [...(cont.measurements ?? [])];
  const suggestions = [...(cont.suggestions ?? [])];
  // Only measurements that break a standing owner rule become findings (and block when the rule blocks).
  for (const f of cont.findings ?? []) {
    const kind = f.check ?? f.kind ?? 'check';
    const yet = f.ranges?.some((r) => r.film_in_s === null);
    const severity = f.rule && f.blocking !== false && !yet && f.severity !== 'info' ? 'blocking' : 'advisory';
    findings.push({
      source: 'check',
      kind,
      ...(f.rule ? { rule: f.rule } : {}),
      ...(f.measure ? { measure: f.measure } : {}),
      ...(f.alias ? { alias: f.alias } : {}),
      severity,
      summary: f.message ?? f.line ?? kind,
      ...(f.scene ? { scene: f.scene } : {}),
      ...(f.at_s !== undefined ? { at_s: f.at_s } : {}),
      pin: f.pin ?? defaultPin,
      ...(Array.isArray(f.ranges) && f.ranges.length ? { ranges: f.ranges } : {}),
    });
  }

  // Compare against project reference videos (neutral measurements unless the owner sets a reference rule).
  let refComparisons = [];
  const hasRefs = reference || !!store.db.prepare('SELECT 1 FROM asset_paths WHERE project = ? AND reference = 1 LIMIT 1').get(project);
  if (hasRefs) {
    try {
      const refOut = projectReferences(store, project, { asset: reference || null, version: versionRef.trim(), reader });
      const pacingRule = refRule('reference.pacing');
      const beatRule = refRule('reference.beat_sync');
      const songRule = refRule('reference.song_change');
      for (const r of refOut.references ?? []) {
        const cmp = r.comparison;
        if (!cmp) continue;
        refComparisons.push(cmp);
        const ratio = cmp.avg_shot_ratio;
        if (ratio !== null && (ratio >= 1.6 || ratio <= 0.62)) {
          const summary = `Shot pacing differs from reference ${r.asset} (${ratio}x: avg ${refOut.version?.shots?.avg_shot_s} s vs ${r.shots?.avg_shot_s} s).`;
          measurements.push({ source: 'reference', kind: 'reference_pacing', reference: r.asset, ratio, summary });
          if (pacingRule && (ratio >= (pacingRule.condition.max_ratio ?? 2.5) || ratio <= (pacingRule.condition.min_ratio ?? 0.4))) {
            findings.push({
              source: 'reference',
              kind: 'reference_pacing',
              rule: pacingRule.id,
              measure: 'reference.pacing',
              severity: pacingRule.condition.blocking !== false ? 'blocking' : 'advisory',
              reference: r.asset,
              pin: defaultPin,
              summary,
            });
          } else if (!pacingRule && (ratio >= 2.5 || ratio <= 0.4)) {
            suggestions.push({ kind: 'reference_pacing', measure: 'reference.pacing', count: 1, prompt: 'Make this a rule for this film?', summary });
          }
        }
        if (cmp.beat_cut_share_delta !== null && cmp.beat_cut_share_delta <= -0.35) {
          const pp = Math.round(cmp.beat_cut_share_delta * 100);
          const summary = `Beat-cut alignment is ${Math.abs(pp)} pp below reference ${r.asset}.`;
          measurements.push({ source: 'reference', kind: 'reference_beat_sync', reference: r.asset, delta: cmp.beat_cut_share_delta, summary });
          if (beatRule && cmp.beat_cut_share_delta <= -(beatRule.condition.max_drop_share ?? 0.35)) {
            findings.push({
              source: 'reference',
              kind: 'reference_beat_sync',
              rule: beatRule.id,
              measure: 'reference.beat_sync',
              severity: beatRule.condition.blocking !== false ? 'blocking' : 'advisory',
              reference: r.asset,
              pin: defaultPin,
              summary,
            });
          } else if (!beatRule) {
            suggestions.push({ kind: 'reference_beat_sync', measure: 'reference.beat_sync', count: 1, prompt: 'Make this a rule for this film?', summary });
          }
        }
        if (cmp.song_change_match === false && r.song_change_summary?.dominant_style === 'hard_cut' && refOut.version?.song_change_summary?.dominant_style === 'dip_fade') {
          const summary = `Song transitions use dip-fade where reference ${r.asset} uses hard cuts.`;
          measurements.push({ source: 'reference', kind: 'reference_song_change', reference: r.asset, summary });
          if (songRule) {
            findings.push({
              source: 'reference',
              kind: 'reference_song_change',
              rule: songRule.id,
              measure: 'reference.song_change',
              severity: songRule.condition.blocking !== false ? 'blocking' : 'advisory',
              reference: r.asset,
              pin: defaultPin,
              summary,
            });
          } else {
            suggestions.push({ kind: 'reference_song_change', measure: 'reference.song_change', count: 1, prompt: 'Make this a rule for this film?', summary });
          }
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
    measurements,
    suggestions,
    song_joins: cont.song_joins ?? [],
    ...(cont.shots_unread ? { shots_unread: cont.shots_unread } : {}),
    reference_comparisons: refComparisons,
    reason,
    line: verdict === 'hold'
      ? reason
      : `Critic passed ${versionRef.trim()} (${advisory.length} advisory note${advisory.length === 1 ? '' : 's'}, ${measurements.length} measured note${measurements.length === 1 ? '' : 's'}).`,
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
      onlyTakes(q, 'critic', ['version']);
      const project = q.get('project');
      checkProjectId(project, 'project');
      const version = q.get('version');
      const reference = q.get('reference') || null;
      return reviewVersion(store, project, version, { reference, reader: OWNER_READER });
    },
  };
}
