// Analyzer inventory, non-destructive run-to-run diffing, and footage query parameter parsing/matching.
import { Refusal, checkProjectId } from '../refusal.mjs';
import { TIMES_OF_DAY } from '../local-time.mjs';
import { PEOPLE_COUNTS } from './described.mjs';
import { onlyTakes } from '../addresses.mjs';
import { onlyFor, parseSince } from './among.mjs';
import { LAUGHS_TAKE } from './laughs.mjs';
import { ANGLES_TAKE, RETAKES_TAKE, TAKES_TAKE } from './together.mjs';
import { ASSET_ID, round6, rangeUri } from '../records.mjs';
import { underHold, mutedBy } from '../holds.mjs';
import { scopeOf } from '../scene-work.mjs';
import { FACE_CLUSTERING_VERSION } from '../face-groups.mjs';
import { visualEmbeddingStats } from '../visual-search.mjs';
import {
  OWNER_READER, DERIVED_ANALYZER_VERSION, DEFAULT_LIMIT, MAX_LIMIT,
  round2, round3, canSeeSpeech, canSeeClass, safeJson, loadRunsIndex, analyzerMetaOfRun,
} from './common.mjs';
import {
  deriveVisionLabelFacts, deriveCameraMotionFacts, deriveVisualQualityFacts,
  deriveShotChangeFacts, deriveShotFramingFacts, deriveVlmShotFacts,
} from './derived-vision.mjs';
import {
  deriveMotionFacts, deriveLoudnessFacts, deriveSpeechSilenceFacts, deriveSoundEventFacts,
} from './derived-audio.mjs';
import { projectClipProfiles } from './profile-cache.mjs';
import { readerKey } from '../reader-key.mjs';
import { forgettable } from '../newest.mjs';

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
  onlyTakes(q, 'analyzers');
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

const analyzersCache = forgettable();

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
  const aKey = `${project}\0${readerKey(reader, project)}\0${asset ?? ''}\0${layer ?? ''}\0${extractor ?? ''}\0${run_a ?? ''}\0${run_b ?? ''}\0${limit}`;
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

  // Also include stored range_facts analyzers (agents / owner / external local VLMs), each with the facts
  // this reader may read (a stored fact is a private record, whatever it is about).
  const may = (cls) => Number(canSeeClass(reader, project, cls));
  const readable = isOwner ? '1' : `CASE class WHEN 'D' THEN ${may('D')} WHEN 'P' THEN ${may('P')} ELSE 0 END`;
  const storedFactAnalyzers = store.db.prepare(`
    SELECT COALESCE(analyzer, author) AS analyzer, analyzer_version AS version, source, COUNT(*) AS facts, COUNT(DISTINCT asset) AS assets
    FROM range_facts
    WHERE project = ? AND superseded_by IS NULL AND ${readable} ${asset ? 'AND asset = ?' : ''}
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
    const hist = runsIdx.history(asset, targetExtractor) ?? [];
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

export const FOOTAGE_VIEWS = new Set(['ranges', 'clips', 'laughs', 'takes', 'angles', 'retakes', 'beats', 'concepts', 'people']);
export const FOOTAGE_SORTS = new Set(['relevance', 'opening', 'aesthetics', 'motion', 'loudness', 'duration', 'time', 'visual']);

// What the views that look at one thing take: any other name would be left out without a word.
const ONLY = { laughs: LAUGHS_TAKE, takes: TAKES_TAKE, angles: ANGLES_TAKE, retakes: RETAKES_TAKE };
// The views of one moment beside another, each told against the film or the versions the question names.
export const MOMENT_VIEWS = new Set(Object.keys(ONLY));
const WHOLE_FILM = new Set(['beats', 'concepts', 'people']);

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

// How many people, as it is asked and as people say it.
const PEOPLE_SAID = { 0: 'none', nobody: 'none', empty: 'none', no: 'none', false: 'none', 1: 'one', 2: 'two', 3: 'more', '3+': 'more', many: 'more', group: 'more', not_counted: 'not_looked' };
export const PEOPLE_ASKED = Object.freeze([...PEOPLE_COUNTS, 'unsure', 'not_looked']);
function parsePeopleOpt(q) {
  const asked = parseListOpt(q, 'people').flatMap((v) => (['any', 'some', 'yes', 'true'].includes(v) ? ['one', 'two', 'more'] : [PEOPLE_SAID[v] ?? v]));
  const bad = asked.find((v) => !PEOPLE_ASKED.includes(v));
  if (bad) throw new Refusal({ field: 'people', fix: `people is ${PEOPLE_COUNTS.join(', ')}, or some of them with commas (people=one,two); unsure are shots where the words and the count do not agree, not_looked the clips no one counted people in.` });
  return [...new Set(asked)];
}
function parseTimeOfDay(q) {
  const asked = parseListOpt(q, 'time_of_day');
  if (asked.some((v) => v !== 'unknown' && !TIMES_OF_DAY.includes(v))) throw new Refusal({ field: 'time_of_day', fix: `time_of_day is ${TIMES_OF_DAY.join(', ')} or unknown, by the hour the camera wrote. For the light in a shot, use its words: q=sunset.` });
  return asked;
}

// The versions and parts a read is held against, as they are typed, or null for the film as it plays.
const MOST_VERSIONS = 200;
function parseVersions(q) {
  const named = [...new Set(q.getAll('version').flatMap((v) => String(v).split(',')).map((s) => s.trim().slice(0, 64)).filter(Boolean))];
  if (named.length > MOST_VERSIONS) throw new Refusal({ field: 'version', fix: `version takes at most ${MOST_VERSIONS} versions, with commas between them.` });
  return named.length ? named : null;
}

function parseListOpt(q, key) {
  return q.getAll(key).flatMap((v) => String(v).split(',')).map((s) => s.trim().toLowerCase()).filter(Boolean);
}

export function parseFootageQuery(q) {
  onlyTakes(q, 'footage');
  const view = (q.get('view') || 'ranges').trim().toLowerCase();
  if (!FOOTAGE_VIEWS.has(view)) throw new Refusal({ field: 'view', fix: `view is one of ${[...FOOTAGE_VIEWS].join(', ')}.` });
  if (ONLY[view]) onlyFor(view, q, ONLY[view]);
  const some = WHOLE_FILM.has(view) ? ['folder', 'since', 'version'].filter((k) => q.get(k)) : [];
  if (some.length) throw new Refusal(some.map((field) => ({ field, fix: `view=${view} is of the whole film: ${field} goes with ${[...FOOTAGE_VIEWS].filter((v) => !WHOLE_FILM.has(v)).join(', ')}.` })));
  if (q.get('version') && !MOMENT_VIEWS.has(view) && !q.get('in_film')) throw new Refusal({ field: 'version', fix: `version goes with in_film here: in_film=false&version=<b>,<b> gives what those versions do not use, in_film=true what they do. It also goes with view=${[...MOMENT_VIEWS].join(', ')}. The shots of a version are at cut0://shots/<project>/<version>.` });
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
    q: q.get('q') ? String(q.get('q')).trim().slice(0, 400) : null,
    people: parsePeopleOpt(q),
    faces: parseBoolOpt(q.get('faces'), 'faces'),
    time_of_day: parseTimeOfDay(q),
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
    folder: q.get('folder') ? String(q.get('folder')).trim().slice(0, 400) || null : null,
    since: parseSince(q.get('since')),
    in_film: parseBoolOpt(q.get('in_film'), 'in_film'),
    concept: q.get('concept') ? String(q.get('concept')).trim().toLowerCase() : null,
    analyzer: q.get('analyzer') ? String(q.get('analyzer')).trim().toLowerCase() : null,
    analyzer_version: q.get('analyzer_version') ? String(q.get('analyzer_version')).trim().toLowerCase() : null,
    min_duration_s: parseNumOpt(q.get('min_duration_s'), 'min_duration_s', { min: 0, max: 36000 }),
    max_duration_s: parseNumOpt(q.get('max_duration_s'), 'max_duration_s', { min: 0, max: 36000 }),
    window_s: parseNumOpt(q.get('window_s'), 'window_s', { min: 0, max: 3600 }) ?? 60,
    diff_camera: parseBoolOpt(q.get('diff_camera'), 'diff_camera') ?? true,
    include_inferred: parseBoolOpt(q.get('include_inferred'), 'include_inferred') ?? true,
    version: parseVersions(q),
    sort,
    limit,
  };
}

export function matchCameraMotionFilter(factLabel, filters) {
  const fl = String(factLabel ?? '').toLowerCase();
  return filters.some((want) => (
    fl === want
    || (want === 'pan' && (fl === 'pan_left' || fl === 'pan_right'))
    || (want === 'tilt' && (fl === 'tilt_up' || fl === 'tilt_down'))
    || (want === 'zoom' && (fl === 'push_in' || fl === 'pull_out'))
    || (want === 'stable' && (fl === 'locked' || fl === 'pan_left' || fl === 'pan_right' || fl === 'tilt_up' || fl === 'tilt_down'))
  ));
}
