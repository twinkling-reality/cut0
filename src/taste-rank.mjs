// Deterministic taste and precedent ranking, cross-level deduplication, conflict resolution,
// and token-budget trimming across work > outlet > identity > person levels.
import { FILM } from './scenes.mjs';

export const LEVEL_ORDER = Object.freeze({ work: 0, outlet: 1, identity: 2, person: 3 });
export const levelRank = (level) => LEVEL_ORDER[level ?? 'work'] ?? 3;

export const normalizeRuleText = (p) => String(p?.words?.text ?? p?.kind_of ?? p?.text ?? '')
  .toLowerCase()
  .replace(/[^\p{L}\p{N}]+/gu, ' ')
  .trim();

export const isWidePrecedent = (p) => p?.scope !== 'item' || ['rule', 'reversal', 'correction'].includes(p?.kind);

// Every standing no, every locked rule, and any rule that deduplicated a locked rule at a broader level.
export const effectiveAlwaysTold = (p) => Boolean(
  p && (
    p.kind === 'rejection'
    || p.lock === 'locked'
    || (Array.isArray(p.also_at) && p.also_at.some((a) => a.lock === 'locked'))
  ),
);

const isActiveAlwaysTold = (p) => !p?.overridden_here && effectiveAlwaysTold(p);

// Collapse exact normalized-text wide duplicates across levels (work > outlet > identity > person),
// preserving full traceability in `also_at` and never merging overridden rules or distinct wordings.
export function dedupeStanding(items) {
  if (!Array.isArray(items) || items.length < 2) return Array.isArray(items) ? [...items] : [];
  // Map dedupe key -> index in `out`
  const seen = new Map();
  const out = [];
  for (const item of items) {
    const norm = normalizeRuleText(item);
    const dedupeable = !item.overridden_here
      && !item.decision
      && !item.pick
      && isWidePrecedent(item)
      && norm.length >= 6;
    if (!dedupeable) {
      out.push(item);
      continue;
    }
    const key = `${item.kind}\0${norm}`;
    const existingIdx = seen.get(key);
    if (existingIdx === undefined) {
      seen.set(key, out.length);
      out.push(item);
      continue;
    }
    const prev = out[existingIdx];
    const prevLv = levelRank(prev.level);
    const curLv = levelRank(item.level);
    // Keep same-level distinct rules that apply to different specific scenes.
    if (prevLv === curLv && prev.scene && item.scene && prev.scene !== item.scene) {
      out.push(item);
      continue;
    }
    const refOf = (x) => ({
      id: x.id,
      level: x.level ?? 'work',
      ...(x.lock ? { lock: x.lock } : {}),
      ...(x.from ? { from: x.from } : {}),
    });
    // Prefer the strictly more specific level (work < outlet < identity < person); on tie keep earlier (more recent/higher priority).
    if (curLv < prevLv) {
      const mergedAlso = [...(item.also_at ?? []), ...(prev.also_at ?? []), refOf(prev)];
      const mergedTopics = [...new Set([...(item.topics ?? []), ...(prev.topics ?? [])])];
      out[existingIdx] = {
        ...item,
        ...(mergedTopics.length ? { topics: mergedTopics } : {}),
        also_at: mergedAlso,
      };
    } else {
      const mergedAlso = [...(prev.also_at ?? []), ...(item.also_at ?? []), refOf(item)];
      const mergedTopics = [...new Set([...(prev.topics ?? []), ...(item.topics ?? [])])];
      out[existingIdx] = {
        ...prev,
        ...(mergedTopics.length ? { topics: mergedTopics } : {}),
        also_at: mergedAlso,
      };
    }
  }
  return out;
}

// Detect and annotate conflicts across active standing rules (both measurable contradictions via
// parseRule/atOdds and reported/engine conflicts). Never drops or hides a rule; records deterministic
// resolution metadata (`narrower_level_supersedes`, `locked_conflict_needs_owner`, or `same_level_needs_owner`).
export function annotateConflicts(items, { parseRule = null, atOdds = null, conflicts = [] } = {}) {
  if (!Array.isArray(items) || items.length < 2) return Array.isArray(items) ? [...items] : [];
  const byId = new Map(items.map((p) => [p.id, p]));
  const map = new Map(); // id -> Map(dedupeKey -> entry)
  const addPair = (a, b, measure = null) => {
    if (!a || !b || a.id === b.id || a.overridden_here || b.overridden_here) return;
    const ra = levelRank(a.level);
    const rb = levelRank(b.level);
    let resolution;
    let winner = null;
    if (ra === rb) {
      resolution = 'same_level_needs_owner';
    } else {
      const narrower = ra < rb ? a : b;
      const broader = ra < rb ? b : a;
      const broaderLocked = broader.lock === 'locked' || (Array.isArray(broader.also_at) && broader.also_at.some((x) => x.lock === 'locked'));
      if (broaderLocked) {
        resolution = 'locked_conflict_needs_owner';
      } else {
        resolution = 'narrower_level_supersedes';
        winner = narrower.id;
      }
    }
    const push = (src, other) => {
      let bucket = map.get(src.id);
      if (!bucket) { bucket = new Map(); map.set(src.id, bucket); }
      const k = `${other.id}\0${measure ?? ''}`;
      if (!bucket.has(k)) {
        bucket.set(k, {
          id: other.id,
          level: other.level ?? 'work',
          ...(measure ? { measure } : {}),
          resolution,
          ...(winner ? { winner } : {}),
        });
      }
    };
    push(a, b);
    push(b, a);
  };

  // 1. Explicit reported / engine conflicts referencing standing precedents
  for (const c of conflicts ?? []) {
    const ids = (c?.between ?? []).filter((id) => byId.has(id));
    for (let i = 0; i < ids.length; i++) {
      for (let j = i + 1; j < ids.length; j++) {
        addPair(byId.get(ids[i]), byId.get(ids[j]), null);
      }
    }
  }

  // 2. Measurable contradictions between active standing rules (e.g. shot.length, loudness.integrated)
  if (parseRule && atOdds) {
    const parsed = [];
    for (const p of items) {
      if (p.overridden_here) continue;
      const text = p.words?.text ?? p.text ?? '';
      if (!text) continue;
      const measures = parseRule(text);
      if (measures?.length) parsed.push({ p, measures });
    }
    for (let i = 0; i < parsed.length; i++) {
      for (let j = i + 1; j < parsed.length; j++) {
        const a = parsed[i];
        const b = parsed[j];
        for (const ma of a.measures) {
          for (const mb of b.measures) {
            if (ma.measure === mb.measure && atOdds(ma.condition, mb.condition)) {
              addPair(a.p, b.p, ma.measure);
            }
          }
        }
      }
    }
  }

  if (!map.size) return [...items];
  return items.map((p) => {
    const bucket = map.get(p.id);
    return bucket ? { ...p, conflict_with: [...bucket.values()] } : p;
  });
}

const isSupersededByNarrower = (p) => Array.isArray(p?.conflict_with)
  && p.conflict_with.some((c) => c.resolution === 'narrower_level_supersedes' && c.winner && c.winner !== p.id);

// Deterministic ranking for standing precedents so top 3-5 slots always surface the highest-signal
// active rules for the current scene, thread, topics, and level specificity (work > outlet > identity > person).
// Overridden rules and broader rules superseded by a narrower conflicting rule are demoted without deletion.
export function rankStanding(items, { scene = null, ancestorScenes = null, threads = null, topics = [], counters = null } = {}) {
  if (!Array.isArray(items) || items.length < 2) return Array.isArray(items) ? [...items] : [];
  const want = new Set(topics ?? []);
  const threadSet = threads instanceof Set ? threads : new Set(threads ?? []);
  const near = ancestorScenes instanceof Set ? ancestorScenes : ancestorScenes ? new Set(ancestorScenes) : null;

  const scored = items.map((p, order) => {
    const lvl = levelRank(p.level);
    const wide = isWidePrecedent(p) ? 1 : 0;
    const exactScene = scene && p.scene === scene ? 1 : 0;
    const nearScene = !exactScene && near && p.scene && p.scene !== FILM && near.has(p.scene) ? 1 : 0;
    const onThread = p.thread && threadSet.has(p.thread) ? 1 : 0;
    const sharedTopics = want.size && Array.isArray(p.topics)
      ? p.topics.reduce((n, t) => n + (want.has(t) ? 1 : 0), 0)
      : 0;
    const overridden = Boolean(p.overridden_here);
    const always = effectiveAlwaysTold(p);
    const conflictDemoted = !overridden && isSupersededByNarrower(p);

    // Bounded feedback nudge when caller passes follow/override counters (never outweighs scene/topic/level).
    let feedback = 0;
    const ct = counters?.get?.(p.id);
    if (ct && (ct.followed || ct.overridden)) {
      feedback = Math.max(-0.75, Math.min(0.75, ((ct.followed ?? 0) - (ct.overridden ?? 0)) * 0.25));
    }

    let tier;
    if (overridden) tier = 5;
    else if (always) tier = 0;
    else if (conflictDemoted) tier = 4;
    else if (exactScene || onThread || sharedTopics > 0 || nearScene) tier = 1;
    else if (lvl === 0) tier = 2;
    else tier = 3;

    // Relevance score inside contextual tiers (higher is better).
    const specificity = (3 - lvl) * 0.5; // work: 1.5, outlet: 1.0, identity: 0.5, person: 0.0
    const score = (exactScene * 6) + (onThread * 5) + (sharedTopics * 3) + (nearScene * 2) + specificity + feedback;
    return { p, order, tier, score, lvl, wide, always: always ? 1 : 0, exactScene, sharedTopics, feedback };
  });

  scored.sort((a, b) => {
    if (a.tier !== b.tier) return a.tier - b.tier;
    if (a.tier === 0) {
      // Active alwaysTold: exact scene, topic overlap, level specificity, wide, then recency.
      return (b.exactScene - a.exactScene)
        || (b.sharedTopics - a.sharedTopics)
        || (a.lvl - b.lvl)
        || (b.wide - a.wide)
        || (a.order - b.order);
    }
    if (a.tier === 1) {
      return (b.score - a.score) || (b.wide - a.wide) || (a.order - b.order);
    }
    if (a.tier === 2) {
      return (b.wide - a.wide) || (b.feedback - a.feedback) || (a.order - b.order);
    }
    if (a.tier === 3) {
      // Lifted rules strictly ordered outlet > identity > person, then topics, wide, feedback, recency.
      return (a.lvl - b.lvl)
        || (b.sharedTopics - a.sharedTopics)
        || (b.wide - a.wide)
        || (b.feedback - a.feedback)
        || (a.order - b.order);
    }
    if (a.tier === 4) {
      return (a.lvl - b.lvl) || (b.score - a.score) || (a.order - b.order);
    }
    // Tier 5 (overridden): keep alwaysTold overrides first, then level specificity, then recency.
    return (b.always - a.always) || (a.lvl - b.lvl) || (a.order - b.order);
  });

  return scored.map((x) => x.p);
}

// Re-score a lexical BM25 hit (more negative = stronger fit) with bounded specificity boosts
// for exact scene, topic overlap, alwaysTold rules, and work > outlet > identity > person level.
export function scoreSearchHit({ bm25, exactScene = false, sharedTopics = 0, alwaysTold = false, level = 'work' }) {
  const base = Number.isFinite(bm25) ? bm25 : 0;
  const lvlBoost = [1.12, 1.08, 1.04, 1.0][levelRank(level)] ?? 1.0;
  const mult = (exactScene ? 1.25 : 1.0)
    * (1 + 0.15 * Math.min(4, Math.max(0, sharedTopics)))
    * (alwaysTold ? 1.15 : 1.0)
    * lvlBoost;
  // BM25 scores are negative; multiplying by > 1 makes strong hits more negative (ranked higher).
  return base < 0 ? base * mult : base - (mult - 1);
}

// Trim a ranked standing list under a strict token budget while ALWAYS keeping every active
// alwaysTold rule and at least `keepTop` top-ranked rules, AND_RULES of them beside the noes: a long
// list of noes to single things never leaves an agent without a rule.
const AND_RULES = 3;
export function trimStandingToBudget(list, { maxTokens, keepTop = 5, tokenEstimator }) {
  if (!Array.isArray(list) || !list.length || !Number.isFinite(maxTokens)) {
    return { kept: Array.isArray(list) ? list : [], trimmed: 0 };
  }
  const mustCount = list.filter(isActiveAlwaysTold).length;
  const floor = Math.min(list.length, Math.max(mustCount + Math.min(AND_RULES, list.length - mustCount), keepTop));
  if (tokenEstimator(list) <= maxTokens || list.length <= floor) {
    return { kept: list, trimmed: 0 };
  }
  // Binary search largest prefix in [floor, list.length] that fits within maxTokens.
  let lo = floor;
  let hi = list.length;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (tokenEstimator(list.slice(0, mid)) <= maxTokens) lo = mid;
    else hi = mid - 1;
  }
  return { kept: list.slice(0, lo), trimmed: list.length - lo };
}
