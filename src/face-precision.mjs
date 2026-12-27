// Local-only precision sampler for `face.outside_group` detections.
// Samples up to N (default 20) passing/outside-group face hits across clips so the owner can
// confirm by eye on this Mac before turning `face.outside_group` into a standing check.
import { Refusal, checkProjectId, unknownFields, requestMeta } from './refusal.mjs';
import { peopleOf } from './people.mjs';

const round3 = (x) => Math.round(x * 1000) / 1000;

// Build a strict POST /api/board/stills range request with numeric in/out seconds (no extra fields).
export function sampleStillForRange(project, assetObj, t = 0) {
  if (!assetObj?.id || assetObj.type !== 'video') return null;
  const dur = typeof assetObj.duration === 'number' && Number.isFinite(assetObj.duration) && assetObj.duration > 0 ? assetObj.duration : null;
  if (!dur) return null;
  const end = Math.floor(dur * 1000) / 1000 || round3(dur);
  const center = Math.max(0, Math.min(end, Number.isFinite(Number(t)) ? Number(t) : 0));
  let to = Math.min(end, round3(Math.max(0.5, center + 0.5)));
  let from = Math.max(0, round3(Math.min(center - 0.5, to - 0.5)));
  if (to <= from) { from = 0; to = end; }
  return { project, recipe: 'range', of: { asset: assetObj.id, in: from, out: to } };
}

export const FACE_PRECISION_SOURCE = 'face-precision';
const VALID_VERDICTS = new Set(['stranger', 'group_member', 'false_face']);
const OWNER_READER = Object.freeze({ owner: true, seen: () => true, shown: () => true });

// Read the latest owner-recorded eye-check precision measurement for a project.
export function readFacePrecision(store, project) {
  if (!store?.db || !project) return null;
  const row = store.db.prepare(
    "SELECT id, time, payload FROM events WHERE project = ? AND kind = 'connector' AND actor_type = 'owner' AND json_extract(payload, '$.source') = ? ORDER BY id DESC LIMIT 1",
  ).get(project, FACE_PRECISION_SOURCE);
  if (!row) return null;
  try {
    const p = JSON.parse(row.payload);
    const summary = computeFacePrecision(p.verdicts ?? []);
    return {
      ...summary,
      event: row.id,
      recorded_at: row.time,
      verdicts: Array.isArray(p.verdicts) ? p.verdicts : [],
    };
  } catch {
    return null;
  }
}

// Register the owner-only `face_precision` op (class N: local numbers only, never shared).
export function registerFacePrecisionOp(store) {
  store.ownerOp('face_precision', (input, request) => {
    const a = input ?? {};
    const bad = unknownFields(a, ['op', 'project', 'verdicts'], { what: 'face_precision' });
    if (bad.length) throw new Refusal(bad);
    const { project, verdicts } = a;
    checkProjectId(project, 'project');
    store.needProject(project);
    if (!Array.isArray(verdicts) || !verdicts.length || verdicts.length > 100) {
      throw new Refusal({ field: 'verdicts', fix: 'verdicts is a list of 1 to 100 reviewed face samples.' });
    }
    const clean = [];
    for (let i = 0; i < verdicts.length; i++) {
      const v = verdicts[i];
      const verdict = String(v?.verdict ?? v?.actual ?? '').trim().toLowerCase();
      if (!VALID_VERDICTS.has(verdict)) {
        throw new Refusal({ field: `verdicts[${i}].verdict`, fix: 'verdict is "stranger", "group_member", or "false_face".' });
      }
      clean.push({
        id: String(v?.id ?? `sample-${i}`).slice(0, 120),
        person: typeof v?.person === 'string' ? v.person.slice(0, 64) : null,
        asset: typeof v?.asset === 'string' ? v.asset.slice(0, 32) : null,
        t_s: Number.isFinite(Number(v?.t_s)) ? Math.round(Number(v.t_s) * 1000) / 1000 : null,
        verdict,
      });
    }
    const summary = computeFacePrecision(clean);
    return {
      kind: 'connector',
      project,
      ref: null,
      about: null,
      class: 'N',
      payload: {
        source: FACE_PRECISION_SOURCE,
        verdicts: clean,
        summary: {
          reviewed: summary.reviewed,
          true_positives: summary.true_positives,
          false_positives: summary.false_positives,
          false_group_member: summary.false_group_member,
          false_face: summary.false_face,
          precision: summary.precision,
          recommend_rule: summary.recommend_rule,
        },
        request: requestMeta(request),
      },
    };
  });
}

export function sampleOutsideGroupFaces(store, project, { limit = 20, reader = OWNER_READER } = {}) {
  checkProjectId(project, 'project');
  store.needProject(project);
  const isOwner = !!reader.owner;
  const enabled = store.settingOf(project, 'vision.faces') === true;
  if (!enabled) {
    return {
      project,
      enabled: false,
      total_passing_clusters: 0,
      sample_count: 0,
      samples: [],
      line: 'vision.faces is off for this project; nothing to sample.',
    };
  }

  const found = peopleOf(store, project);
  const letters = found.letters();
  const names = found.named(reader);
  const visible = found.seenBy(reader);
  // Passing clusters without an owner-assigned group letter or name are outside-group candidates.
  const outside = visible.filter((p) => p.passing && !letters.has(p.id) && !names.has(p.id));

  // Deterministically spread samples across clusters and assets so one clip does not dominate.
  const candidates = [];
  for (const p of outside) {
    const seenAssets = new Set();
    for (const ap of p.appearances ?? []) {
      if (!ap?.asset || seenAssets.has(ap.asset)) continue;
      seenAssets.add(ap.asset);
      const assetObj = store.getAsset(ap.asset);
      const sample = isOwner ? sampleStillForRange(project, assetObj, ap.t ?? 0) : null;
      candidates.push({
        id: `${p.id}:${ap.asset}:${Math.round((Number(ap.t) || 0) * 10)}`,
        person: p.id,
        asset: ap.asset,
        t_s: Math.round((Number(ap.t) || 0) * 1000) / 1000,
        box: Array.isArray(ap.box) ? ap.box : null,
        clip_count: p.clip_count ?? p.clips?.length ?? 1,
        ...(sample ? { sample_still: sample } : {}),
        verdict: null, // owner eye-check: 'stranger' | 'group_member' | 'false_face'
      });
    }
  }

  candidates.sort((a, b) => a.id.localeCompare(b.id));
  const cap = Math.max(1, Math.min(100, Number(limit) || 20));
  const step = candidates.length > cap ? candidates.length / cap : 1;
  const samples = [];
  for (let i = 0; i < Math.min(cap, candidates.length); i++) {
    samples.push(candidates[Math.floor(i * step)]);
  }

  const measured = readFacePrecision(store, project);
  return {
    project,
    enabled: true,
    total_passing_clusters: outside.length,
    total_candidates: candidates.length,
    sample_count: samples.length,
    samples,
    measured_precision: measured,
    outside_group_ready: Boolean(measured?.recommend_rule),
    line: `Sampled ${samples.length} of ${candidates.length} outside-group face hits across ${outside.length} passing cluster${outside.length === 1 ? '' : 's'} for local eye confirmation.`,
  };
}

// Compute precision from owner-confirmed sample verdicts before enabling a face.outside_group rule.
export function computeFacePrecision(reviewedSamples = []) {
  const list = Array.isArray(reviewedSamples) ? reviewedSamples : [];
  let truePositives = 0;
  let falseGroupMember = 0;
  let falseFace = 0;
  for (const s of list) {
    const v = String(s?.actual ?? s?.verdict ?? '').toLowerCase();
    if (v === 'stranger' || v === 'outside_group' || v === 'true_positive') truePositives++;
    else if (v === 'group_member' || v === 'friend') falseGroupMember++;
    else if (v === 'false_face' || v === 'not_a_face' || v === 'false_positive') falseFace++;
  }
  const reviewed = truePositives + falseGroupMember + falseFace;
  const precision = reviewed > 0 ? Math.round((truePositives / reviewed) * 1000) / 1000 : null;
  const recommendRule = reviewed >= 10 && precision !== null && precision >= 0.85;
  return {
    reviewed,
    true_positives: truePositives,
    false_positives: falseGroupMember + falseFace,
    false_group_member: falseGroupMember,
    false_face: falseFace,
    precision,
    recommend_rule: recommendRule,
    line: reviewed
      ? `outside_group_face precision: ${(precision * 100).toFixed(1)}% (${truePositives}/${reviewed} confirmed strangers). ${recommendRule ? 'High enough to enable as an owner rule.' : 'Too noisy to enable as a default rule yet.'}`
      : 'No eye-checked samples yet.',
  };
}
