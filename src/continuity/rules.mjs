// Single source of truth separating neutral measurements, rule-gated findings, and quiet suggestions.
//
// Governing principle: cut0 measures; the owner's standing rules judge.
//   - measurement: what was measured, where, and the numbers, with no verdict.
//   - finding:     a measurement that breaks a standing rule of the owner's (within its scope and
//                  exceptions, and not exempted by agent-marked intent when the rule allows it).
//   - suggestion:  a measurement kind with hits and no standing rule yet, offered quietly with
//                  "Make this a rule for this film?".
import { reaches } from '../levels.mjs';
import { eventClass } from '../private-source.mjs';
import { forgettable } from '../newest.mjs';

const rulesCache = forgettable();

const CREDIT_RE = /\bcredits?\b/i;
const OUTTAKE_RE = /\bouttakes?\b/i;

// Mapping from detector/measurement kind to its owner-check measure key, default rule condition for
// quiet suggestions, plain label, and rule-matching predicate.
export const DETECTOR_RULES = Object.freeze({
  duplicate_footage: {
    measure: 'footage.repeat',
    label: 'Repeated footage',
    suggest: { min_overlap_s: 0.167, cross_part: true, include_credits: true, include_outtakes: true, exempt_marked_intent: true },
    matches(item, cond, ctx) {
      if (item.meant) return false;
      const ovS = Number(item.overlap?.duration_s ?? item.detail?.overlap?.duration_s ?? item.overlap_s ?? 0);
      const minOv = Number(cond.min_overlap_s ?? 4 / 24);
      if (ovS < minOv - 1e-6) return false;
      const occs = item.occurrences ?? item.ranges ?? [];
      const scenes = occs.map((o) => o.scene ?? o.part).filter(Boolean);
      const names = occs.map((o) => String(o.scene_name ?? o.part ?? ctx.sceneNameOf?.(o.scene) ?? '')).filter(Boolean);
      const sameScene = item.same_scene ?? (scenes.length > 0 && scenes.every((s) => s === scenes[0]));
      if (cond.cross_part === false && !sameScene) return false;
      if (cond.include_credits === false && names.some((n) => CREDIT_RE.test(n))) return false;
      if (cond.include_outtakes === false && names.some((n) => OUTTAKE_RE.test(n))) return false;
      return true;
    },
  },
  clip_used_twice: {
    measure: 'footage.repeat',
    label: 'Repeated footage',
    suggest: { min_overlap_s: 0.167, cross_part: true, include_credits: true, include_outtakes: true, exempt_marked_intent: true },
    matches(item, cond, ctx) { return DETECTOR_RULES.duplicate_footage.matches(item, cond, ctx); },
  },
  adjacent_same_moment: {
    measure: 'clip.adjacent',
    label: 'Same clip nearby',
    suggest: { min_shots_between: 2, same_clip_only: true, exempt_marked_intent: true },
    matches(item, cond, ctx) {
      const between = Number(item.between ?? item.detail?.between ?? 0);
      const limit = Number(cond.min_shots_between ?? 2);
      if (between > limit) return false;
      if (cond.same_clip_only === true) {
        const clips = item.clips ?? item.ranges ?? [];
        const canon = ctx?.clipOf ?? ((x) => x);
        if (clips.length >= 2 && clips[0]?.asset && clips[1]?.asset && canon(clips[0].asset) !== canon(clips[1].asset)) return false;
      }
      return true;
    },
  },
  off_beat_cuts: {
    measure: 'cut.beat',
    label: 'Cuts off the beat',
    suggest: { tolerance_frames: 2, exempt_marked_intent: true },
    matches(item, cond) {
      const tol = Number(cond.tolerance_frames ?? 2);
      const off = Math.abs(Number(item.offset_frames ?? item.detail?.offset_frames ?? Infinity));
      return !Number.isFinite(off) || off > tol + 1e-6;
    },
  },
  off_beat_cut: {
    measure: 'cut.beat',
    label: 'Cuts off the beat',
    suggest: { tolerance_frames: 2, exempt_marked_intent: true },
    matches(item, cond) { return DETECTOR_RULES.off_beat_cuts.matches(item, cond); },
  },
  join_level_jump: {
    measure: 'sound.level_jump',
    label: 'Sound level jumps',
    suggest: { max_delta_lu: 8, boundary: 'any', exempt_marked_intent: true },
    matches(item, cond) {
      const d = item.detail ?? item;
      const absDelta = Math.abs(Number(d.abs_delta_lu ?? d.delta_lu ?? d.delta_db ?? 0));
      const maxLu = Number(cond.max_delta_lu ?? 8);
      if (absDelta <= maxLu + 1e-6) return false;
      const wantBoundary = cond.boundary ?? 'any';
      if (wantBoundary !== 'any') {
        const kind = d.join_kind === 'audio' ? 'cut' : (d.join_kind ?? d.boundary ?? 'cut');
        if (kind !== wantBoundary) return false;
      }
      return true;
    },
  },
  loudness_jumps: {
    measure: 'sound.level_jump',
    label: 'Sound level jumps',
    suggest: { max_delta_lu: 8, boundary: 'any', exempt_marked_intent: true },
    matches(item, cond) { return DETECTOR_RULES.join_level_jump.matches(item, cond); },
  },
  loudness_jump: {
    measure: 'sound.level_jump',
    label: 'Sound level jumps',
    suggest: { max_delta_lu: 8, boundary: 'any', exempt_marked_intent: true },
    matches(item, cond) { return DETECTOR_RULES.join_level_jump.matches(item, cond); },
  },
  unducked_music: {
    measure: 'sound.duck',
    label: 'Music level over speech',
    suggest: { min_overlap_s: 0.5, max_music_db: -4, exempt_marked_intent: true },
    matches(item, cond) {
      const d = item.detail ?? item;
      const ov = Number(d.overlap_s ?? 0);
      const db = Number(d.music_db ?? 0);
      return ov >= Number(cond.min_overlap_s ?? 0.5) - 1e-6 && db > Number(cond.max_music_db ?? -4);
    },
  },
  song_mid_phrase_cut: {
    measure: 'music.phrase_cut',
    label: 'Song cut mid-phrase',
    suggest: { edge: 'any', tolerance_s: 0.35, exempt_marked_intent: true },
    matches(item, cond) {
      const d = item.detail ?? item;
      const wantEdge = cond.edge ?? 'any';
      if (wantEdge !== 'any' && d.edge && d.edge !== wantEdge) return false;
      return true;
    },
  },
  song_fade_cut: {
    measure: 'music.fade_cut',
    label: 'Song change by dip-fade',
    suggest: { max_fade_s: 3.5, exempt_marked_intent: true },
    matches(item, cond) {
      const d = item.detail ?? item;
      const maxFade = Number(cond.max_fade_s ?? 3.5);
      return Number(d.fade_out_s ?? 0) <= maxFade && Number(d.fade_in_s ?? 0) <= maxFade;
    },
  },
  song_real_start: {
    measure: 'music.real_start',
    label: 'Song not on real start',
    suggest: { tolerance_s: 0.5, exempt_marked_intent: true },
    matches() { return true; },
  },
  song_played_twice: {
    measure: 'footage.repeat',
    label: 'Song segment used twice',
    suggest: { min_overlap_s: 0.167, cross_part: true, include_credits: true, include_outtakes: true, exempt_marked_intent: true },
    matches() { return true; },
  },
  two_songs_at_once: {
    measure: 'music.fade_cut',
    label: 'Overlapping songs',
    suggest: { max_fade_s: 3.5, exempt_marked_intent: true },
    matches() { return true; },
  },
  weak_drop_pick: {
    measure: 'music.drop_energy',
    label: 'Musical drop on quiet shot',
    suggest: { min_motion: 0.8, min_loudness: -24, exempt_marked_intent: true },
    matches(item, cond) {
      const d = item.detail ?? item;
      const m = d.motion;
      const l = d.loudness;
      const minM = Number(cond.min_motion ?? 0.8);
      const minL = Number(cond.min_loudness ?? -24);
      if (m !== null && m !== undefined && m < minM && (l === null || l === undefined || l < minL)) return true;
      if ((m === null || m === undefined) && l !== null && l !== undefined && l < minL - 4) return true;
      return false;
    },
  },
  black_frames: {
    measure: 'export.black',
    label: 'Black passages',
    suggest: { min_s: 0.25, allow_head_s: 0, allow_tail_s: 0, exempt_marked_intent: true },
    matches(item, cond, ctx) {
      const fromS = Number(item.from_s ?? item.at_s ?? item.film_in_s ?? 0);
      const toS = Number(item.to_s ?? item.film_out_s ?? (fromS + Number(item.duration_s ?? 0)));
      const dur = Number(item.duration_s ?? Math.max(0, toS - fromS));
      if (dur < Number(cond.min_s ?? 0.25) - 1e-6) return false;
      const head = Number(cond.allow_head_s ?? 0);
      const tail = Number(cond.allow_tail_s ?? 0);
      const total = Number(ctx.totalDurationS ?? 0);
      if (head > 0 && toS <= head + 1e-6) return false;
      if (tail > 0 && total > 0 && fromS >= total - tail - 1e-6) return false;
      return true;
    },
  },
  gaps: {
    measure: 'export.black',
    label: 'Timeline gaps',
    suggest: { min_s: 0.04, allow_head_s: 0, allow_tail_s: 0, exempt_marked_intent: true },
    matches(item, cond, ctx) {
      return DETECTOR_RULES.black_frames.matches({ from_s: item.film_in_s, to_s: item.film_out_s, duration_s: item.duration_s }, cond, ctx);
    },
  },
  gap: {
    measure: 'export.black',
    label: 'Timeline gaps',
    suggest: { min_s: 0.04, allow_head_s: 0, allow_tail_s: 0, exempt_marked_intent: true },
    matches() { return true; },
  },
  silent_stretch: {
    measure: 'export.silence',
    label: 'Silent stretches',
    suggest: { min_s: 1.5, threshold_db: -48, allow_head_s: 0, allow_tail_s: 0, exempt_marked_intent: true },
    matches(item, cond, ctx) {
      const fromS = Number(item.from_s ?? item.at_s ?? 0);
      const toS = Number(item.to_s ?? (fromS + Number(item.duration_s ?? 0)));
      const dur = Number(item.duration_s ?? Math.max(0, toS - fromS));
      if (dur < Number(cond.min_s ?? 1.5) - 1e-6) return false;
      const head = Number(cond.allow_head_s ?? 0);
      const tail = Number(cond.allow_tail_s ?? 0);
      const total = Number(ctx.totalDurationS ?? 0);
      if (head > 0 && toS <= head + 1e-6) return false;
      if (tail > 0 && total > 0 && fromS >= total - tail - 1e-6) return false;
      return true;
    },
  },
  music_stops_early: {
    measure: 'export.silence',
    label: 'Music stops early',
    suggest: { min_s: 1.5, threshold_db: -48, allow_head_s: 0, allow_tail_s: 0, exempt_marked_intent: true },
    matches() { return true; },
  },
  flash_frames: {
    measure: 'shot.flash',
    label: 'Very short shots',
    suggest: { min_frames: 4, exempt_marked_intent: true },
    matches(item, cond) {
      const f = Number(item.frames ?? item.detail?.frames ?? 0);
      return f < Number(cond.min_frames ?? 4);
    },
  },
  camera_clash: {
    measure: 'camera.clash',
    label: 'Camera changes without bridge',
    suggest: { require_bridge_s: 0.25, exempt_marked_intent: true },
    matches() { return true; },
  },
  mid_word_cut: {
    measure: 'word.cut',
    label: 'Cuts inside a spoken word',
    suggest: {},
    matches() { return true; },
  },
  fade_in_speech: {
    measure: 'word.cut',
    label: 'Fades inside a spoken line',
    suggest: {},
    matches() { return true; },
  },
  clipped_before_payoff: {
    measure: 'payoff.clipped',
    label: 'Cut before recorded payoff',
    suggest: { margin_s: 0.08, exempt_marked_intent: true },
    matches(item, cond) {
      const d = item.detail ?? item;
      return Number(d.clipped_by_s ?? 0) >= Number(cond.margin_s ?? 0.08) - 1e-6;
    },
  },
  outside_group_face: {
    measure: 'face.outside_group',
    label: 'Face outside recurring group',
    suggest: { min_box_h: 0.08, featured_only: true, exempt_marked_intent: true },
    matches(item, cond) {
      const d = item.detail ?? item;
      const minH = Number(cond.min_box_h ?? 0.08);
      if (d.box_h !== undefined && d.box_h !== null && Number(d.box_h) < minH) return false;
      if (cond.featured_only === true && d.featured === false) return false;
      return true;
    },
  },
  placeholder_done: {
    measure: 'placeholder.done',
    label: 'Placeholders in finished parts',
    suggest: { check_gaps: true, check_titles: false, check_markers: true, check_held: true },
    matches(item, cond) {
      const pk = item.placeholder_kind ?? item.detail?.placeholder_kind;
      if (pk === 'gap' && cond.check_gaps === false) return false;
      if (pk === 'stand-in' && cond.check_titles === false) return false;
      if (pk === 'marker' && cond.check_markers === false) return false;
      if (pk === 'held-note' && cond.check_held === false) return false;
      return true;
    },
  },
  speech_fade: {
    measure: 'speech.fade',
    label: 'Dialogue fade length',
    suggest: { min_frames: 2, max_frames: 16 },
    matches() { return true; },
  },
  duplicate_sound_bed: {
    measure: 'footage.repeat',
    label: 'Repeated sound bed',
    suggest: { min_overlap_s: 0.167, cross_part: true, include_credits: true, include_outtakes: true, exempt_marked_intent: true },
    matches() { return true; },
  },
});

const parseJson = (s) => { try { return JSON.parse(s); } catch { return null; } };

function rawStandingChecksFor(store, project) {
  const head = store.head?.()?.hash ?? null;
  const cacheObj = store.db ?? store;
  const cached = head ? rulesCache.get(cacheObj) : null;
  if (cached && cached.head === head && cached.checks.has(project)) return cached.checks.get(project);
  const rows = store.db.prepare("SELECT * FROM checks WHERE status = 'standing' AND measure NOT IN ('shot.kept', 'part.locked') ORDER BY event DESC").all();
  const overrides = new Set(
    store.db.prepare("SELECT json_extract(data, '$.check') AS cid FROM level_records WHERE kind = 'override' AND project = ? AND status = 'standing'").all(project)
      .map((r) => r.cid)
      .filter(Boolean),
  );
  const raw = [];
  for (const r of rows) {
    if (overrides.has(r.id)) continue;
    if (!reaches(store.db, project, r)) continue;
    const data = parseJson(r.data) ?? {};
    const evCls = eventClass(store.db, r.event);
    const wordsCls = (data.text || data.quote) ? (data.words_class === 'P' ? 'P' : evCls) : 'D';
    raw.push({
      id: r.id,
      project: r.project,
      measure: r.measure,
      scope: r.scope,
      level: r.level ?? 'work',
      condition: data.condition ?? {},
      asset: data.asset ?? null,
      text: data.text ?? null,
      wordsCls,
      precedent: r.precedent ?? null,
    });
  }
  if (head) {
    const slot = cached && cached.head === head ? cached : { head, checks: new Map(), intents: new Map() };
    slot.checks.set(project, raw);
    rulesCache.set(cacheObj, slot);
  }
  return raw;
}

// Standing owner checks reaching `project` (excluding keep/lock entries and overridden checks).
// Private check text (class P) is stripped when `reader` may not read class P on the check's project.
export function standingChecksFor(store, project, reader = { owner: true }) {
  if (!store?.db || !project) return [];
  const raw = rawStandingChecksFor(store, project);
  const isOwner = !!reader?.owner;
  const canSee = (proj, cls) => {
    if (isOwner || cls === 'D') return true;
    if (typeof reader?.ruleSeen === 'function') return reader.ruleSeen(proj, cls) === true;
    return reader?.seen?.(proj, cls) === true;
  };
  return raw.map((r) => ({
    id: r.id,
    project: r.project,
    measure: r.measure,
    scope: r.scope,
    level: r.level,
    condition: r.condition,
    asset: r.asset,
    text: canSee(r.project, r.wordsCls) ? r.text : null,
    precedent: r.precedent,
  }));
}

function rawIntentMarksFor(store, project) {
  const head = store.head?.()?.hash ?? null;
  const cacheObj = store.db ?? store;
  const cached = head ? rulesCache.get(cacheObj) : null;
  if (cached && cached.head === head && cached.intents.has(project)) return cached.intents.get(project);
  const rows = store.db.prepare(`
    SELECT id, asset, from_s, to_s, kind, label, value, note, author, actor_type, class
    FROM range_facts
    WHERE project = ? AND superseded_by IS NULL AND checked != 'rejected'
      AND lower(kind) IN ('intent', 'edit_intent', 'callback', 'intended')
    ORDER BY event DESC
  `).all(project);
  if (head) {
    const slot = cached && cached.head === head ? cached : { head, checks: new Map(), intents: new Map() };
    slot.intents.set(project, rows);
    rulesCache.set(cacheObj, slot);
  }
  return rows;
}

// Active agent- or owner-marked intent range facts for `project`.
// Agents mark intent via range_facts with kind 'intent' | 'edit_intent' | 'callback' | 'intended',
// e.g. { asset, from_s, to_s, kind: 'intent', label: 'callback', note: 'intended callback to shot 12', value: { exempts: ['duplicate_footage'] } }.
export function intentMarksFor(store, project, reader = { owner: true }) {
  if (!store?.db || !project) return [];
  const isOwner = !!reader?.owner;
  const rows = rawIntentMarksFor(store, project);
  const out = [];
  for (const r of rows) {
    if (!isOwner && r.class === 'N') continue;
    if (!isOwner && r.class === 'P' && !reader?.seen?.(project, 'P')) continue;
    const val = parseJson(r.value);
    const exempts = Array.isArray(val?.exempts)
      ? val.exempts.map((x) => String(x).toLowerCase())
      : (typeof val?.check === 'string' ? [val.check.toLowerCase()] : null);
    out.push({
      id: r.id,
      asset: r.asset,
      from_s: Number(r.from_s),
      to_s: Number(r.to_s),
      kind: r.kind,
      label: r.label ?? null,
      note: r.note ?? null,
      author: r.author,
      actor_type: r.actor_type,
      value: val,
      exempts,
    });
  }
  return out;
}

function rangesOfItem(item) {
  const out = [];
  const push = (asset, a, b) => {
    if (!asset) return;
    const from = Number(a ?? 0);
    const to = Number(b ?? from);
    if (Number.isFinite(from) && Number.isFinite(to)) out.push({ asset, from, to: Math.max(from, to) });
  };
  for (const r of item.occurrences ?? item.ranges ?? item.clips ?? []) {
    push(r.asset, r.source_in_s ?? r.in_s ?? r.from_s, r.source_out_s ?? r.out_s ?? r.to_s);
  }
  if (item.clip?.asset) push(item.clip.asset, item.clip.source_in_s, item.clip.source_out_s);
  if (item.asset) push(item.asset, item.overlap?.in_s ?? item.source_in_s ?? item.source_at_s, item.overlap?.out_s ?? item.source_out_s ?? item.source_at_s);
  if (item.from_asset) push(item.from_asset, 0, 1e9);
  if (item.to_asset) push(item.to_asset, 0, 1e9);
  if (item.detail?.asset) push(item.detail.asset, item.detail.overlap?.in_s ?? item.detail.source_at_s, item.detail.overlap?.out_s ?? item.detail.source_at_s);
  if (item.detail?.song) push(item.detail.song, item.detail.song_at_s, item.detail.song_at_s);
  return out;
}

export function matchingIntent(item, kind, intentMarks, clipOf = (x) => x) {
  if (!intentMarks?.length) return null;
  const k = String(kind).toLowerCase();
  const measure = DETECTOR_RULES[kind]?.measure?.toLowerCase() ?? null;
  const spans = rangesOfItem(item);
  if (!spans.length) return null;
  for (const mark of intentMarks) {
    if (mark.exempts && !mark.exempts.includes('*') && !mark.exempts.includes(k) && (!measure || !mark.exempts.includes(measure))) {
      continue;
    }
    const markClip = clipOf(mark.asset);
    for (const sp of spans) {
      if (clipOf(sp.asset) !== markClip) continue;
      if (sp.from <= mark.to_s + 0.05 && sp.to >= mark.from_s - 0.05) {
        return { id: mark.id, kind: mark.kind, label: mark.label, note: mark.note, author: mark.author };
      }
    }
  }
  return null;
}

function inRuleScope(item, check, sceneNameOf) {
  const cond = check.condition ?? {};
  // Asset-scoped check
  if (check.asset) {
    const spans = rangesOfItem(item);
    if (!spans.some((s) => s.asset === check.asset)) return false;
  }
  // Part / scene scoping (accepts scene id or case-insensitive scene name)
  const itemScenes = new Set();
  const addScene = (sid, sname) => {
    if (sid) itemScenes.add(String(sid).toLowerCase());
    const nm = sname ?? (sid ? sceneNameOf?.(sid) : null);
    if (nm) itemScenes.add(String(nm).toLowerCase());
  };
  addScene(item.scene, item.scene_name);
  addScene(item.to_scene, item.to_scene_name);
  addScene(item.from_scene, item.from_scene_name);
  for (const r of item.occurrences ?? item.ranges ?? item.clips ?? []) addScene(r.scene ?? r.part, r.scene_name ?? r.part);

  if (cond.scene) {
    const target = String(cond.scene).toLowerCase();
    const targetName = String(sceneNameOf?.(cond.scene) ?? '').toLowerCase();
    if (!itemScenes.has(target) && (!targetName || !itemScenes.has(targetName))) return false;
  }
  if (Array.isArray(cond.parts) && cond.parts.length) {
    const allowed = cond.parts.map((p) => String(p).toLowerCase());
    if (![...itemScenes].some((s) => allowed.some((a) => s === a || s.includes(a)))) return false;
  }
  if (Array.isArray(cond.exclude_parts) && cond.exclude_parts.length) {
    const blocked = cond.exclude_parts.map((p) => String(p).toLowerCase());
    if ([...itemScenes].some((s) => blocked.some((b) => s === b || s.includes(b)))) return false;
  }
  if (cond.person) {
    const p = String(item.person ?? item.detail?.person ?? '').toLowerCase();
    if (p && p !== String(cond.person).toLowerCase()) return false;
  }
  return true;
}

// Evaluate raw detector measurements against standing owner rules and agent-marked intent.
// Returns { measurements, measured_counts, findings, suggestions, standing_rules, exempted }.
export function evaluateMeasurements({
  store,
  project,
  reader = { owner: true },
  rawFindings = [],
  measuredByKind = {},
  sceneNameOf = () => null,
  clipOf = (x) => x,
  totalDurationS = 0,
} = {}) {
  const standing = standingChecksFor(store, project, reader);
  const intents = intentMarksFor(store, project, reader);
  const checksByMeasure = new Map();
  for (const c of standing) {
    let arr = checksByMeasure.get(c.measure);
    if (!arr) { arr = []; checksByMeasure.set(c.measure, arr); }
    arr.push(c);
  }

  const findings = [];
  const exempted = [];
  const measurements = [];
  const measuredCounts = {};
  const unruledByKind = new Map();

  // Build neutral measurement entries from measuredByKind (and any rawFindings kinds not yet represented).
  const rawByKind = new Map();
  for (const f of rawFindings) {
    const k = f.check ?? f.kind;
    if (!k) continue;
    if (!rawByKind.has(k)) rawByKind.set(k, []);
    rawByKind.get(k).push(f);
  }
  const allKinds = new Set([...Object.keys(measuredByKind), ...rawByKind.keys()]);

  for (const kind of allKinds) {
    const ruleSpec = DETECTOR_RULES[kind];
    const items = rawByKind.get(kind) ?? measuredByKind[kind] ?? [];
    if (!items.length) {
      measuredCounts[kind] = 0;
      continue;
    }
    measuredCounts[kind] = items.length;
    const measure = ruleSpec?.measure ?? null;
    const activeChecks = measure ? (checksByMeasure.get(measure) ?? []) : [];

    for (const item of items) {
      const intent = matchingIntent(item, kind, intents, clipOf);
      const neutral = {
        kind,
        ...(measure ? { measure } : {}),
        ...(item.scene ? { scene: item.scene } : {}),
        ...(item.at_s !== undefined ? { at_s: item.at_s } : item.film_at_s !== undefined ? { at_s: item.film_at_s } : item.film_in_s !== undefined ? { at_s: item.film_in_s } : {}),
        ...(item.pin ? { pin: item.pin } : {}),
        ...(item.ranges ? { ranges: item.ranges } : {}),
        ...(item.detail ? { detail: item.detail } : {}),
        ...(item.message ? { summary: item.message } : item.sentence ? { summary: item.sentence } : {}),
        ...(intent ? { intent } : {}),
      };
      measurements.push(neutral);

      if (!activeChecks.length) {
        if (!intent) {
          if (!unruledByKind.has(kind)) unruledByKind.set(kind, []);
          unruledByKind.get(kind).push(neutral);
        }
        continue;
      }

      for (const chk of activeChecks) {
        if (!inRuleScope(item, chk, sceneNameOf)) continue;
        if (!ruleSpec.matches(item, chk.condition, { sceneNameOf, totalDurationS, clipOf })) continue;
        if (intent && chk.condition.exempt_marked_intent !== false) {
          exempted.push({ kind, measure, rule: chk.id, intent, item: neutral });
          continue;
        }
        findings.push({
          ...item,
          check: item.check ?? kind,
          kind: item.kind ?? kind,
          status: 'fail',
          rule: chk.id,
          measure: chk.measure,
          level: chk.level,
          ...(chk.text ? { rule_text: chk.text } : {}),
          blocking: chk.condition.blocking !== false,
        });
        break;
      }
    }
  }

  // Quiet suggestions: measurements with no standing rule yet, grouped by kind/measure.
  const suggestions = [];
  const suggestedMeasures = new Set();
  for (const [kind, items] of unruledByKind) {
    const spec = DETECTOR_RULES[kind];
    if (!spec || suggestedMeasures.has(spec.measure)) continue;
    suggestedMeasures.add(spec.measure);
    suggestions.push({
      kind,
      measure: spec.measure,
      label: spec.label,
      count: items.length,
      suggested_condition: spec.suggest,
      prompt: 'Make this a rule for this film?',
      samples: items.slice(0, 3).map((x) => ({
        at_s: x.at_s ?? null,
        scene: x.scene ?? null,
        summary: x.summary ?? null,
      })),
    });
  }

  return {
    measurements,
    measured_counts: measuredCounts,
    findings,
    suggestions,
    exempted,
    standing_rules: standing.map((c) => ({ id: c.id, measure: c.measure, level: c.level, condition: c.condition, ...(c.text ? { text: c.text } : {}) })),
  };
}
