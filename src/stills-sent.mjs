// The stills of clips that leave this Mac for Anthropic (vlm.mjs): the owner's two limits on them, the
// record of each time they leave, what went in all, and the stop.
//
// A call is written down before its stills leave, with the most it can cost, and what came of it names
// that record: the pass's own run when it was answered, else a second record with how many stills had
// left and the cost as far as it is known. So one that nothing follows, since cut0 stopped in between,
// still counts, with all its stills and the most it could cost. These records are runs of an extractor
// of their own, which nothing reads as an analysis of the clip.
import { checkProjectId, extractorActor } from './refusal.mjs';

export const STILLS_MAX_PX = 768;
// The most one call may cost: Claude Code is held to it, and a call straight to Anthropic is far under.
export const STILLS_CALL_MAX_USD = 0.50;
// The owner's two settings (records.mjs), as they are until set.
export const STILLS_CAP_USD = 60;
export const STILLS_A_CLIP = 6;
export const SENT_EXTRACTOR = 'cut0.vlm-sent';
const ACTOR = extractorActor('vlm-sent', 'cut0', '1');

// The owner's limits for a project, as they stand now.
export const stillsLimits = (store, project) => ({
  cap_usd: store.settingOf(project, 'vlm.cap_usd') ?? STILLS_CAP_USD,
  stills_max: store.settingOf(project, 'vlm.stills_max') ?? STILLS_A_CLIP,
});
// What was asked for, never over the owner's own number; nothing asked, or nothing that makes sense, is
// the owner's number.
export function within(asked, mine, least = 0) {
  const n = asked === null || asked === undefined || asked === '' ? NaN : Number(asked);
  return Number.isFinite(n) && n >= least ? Math.min(n, mine) : mine;
}

// The calls of this process that have not ended, by store and project: record -> the most it can cost;
// and who waits for one of them to end.
const going = new WeakMap();
function goingOf(store, project) {
  if (!going.has(store)) going.set(store, new Map());
  const of = going.get(store);
  if (!of.has(project)) of.set(project, { calls: new Map(), waits: [] });
  return of.get(project);
}

// What went, over every call that has ended: each with its known cost, else the most it could have cost.
function sums(store, project) {
  const row = store.db.prepare(`
    WITH c AS (
      SELECT id, asset, time, json_extract(params, '$.sent') AS ends, COALESCE(CAST(json_extract(params, '$.keyframes') AS INTEGER), 0) AS stills,
        json_extract(params, '$.cost_usd') AS cost, json_extract(params, '$.most_usd') AS most
      FROM runs WHERE project = ? AND extractor IN ('cut0.vlm', '${SENT_EXTRACTOR}') AND json_extract(params, '$.backend') = 'cloud' AND json_extract(params, '$.carried_from') IS NULL)
    SELECT COUNT(DISTINCT CASE WHEN stills > 0 THEN asset END) AS clips, COALESCE(SUM(stills), 0) AS stills,
      COALESCE(SUM(CAST(COALESCE(cost, most, 0) AS REAL)), 0) AS cost, COALESCE(SUM(cost IS NULL AND stills > 0), 0) AS unknown, MAX(CASE WHEN stills > 0 THEN time END) AS last
    FROM c WHERE id NOT IN (SELECT ends FROM c WHERE ends IS NOT NULL) AND id NOT IN (SELECT value FROM json_each(?))
  `).get(project, JSON.stringify([...goingOf(store, project).calls.keys()]));
  return { ...row, cost: Math.round(Number(row.cost) * 1e6) / 1e6 };
}

// What the stills of a project cost so far, with the most it could have been where that is not known.
export const stillsSpentUsd = (store, project) => sums(store, project).cost;

// What the owner's Settings say: the stills that left, of how many clips, what they cost, how many of
// those costs are not known, and when the last left; with the size of a still and the two limits.
export function stillsSent(store, project) {
  const s = sums(store, project);
  return { project, on: store.settingOf(project, 'vlm.cloud') === true, stills: s.stills, clips: s.clips, cost_usd: s.cost, unknown_costs: s.unknown, last: s.last, max_px: STILLS_MAX_PX, ...stillsLimits(store, project) };
}

// GET /api/board/stills-sent?project=<id>, for the owner's Settings.
export function createStillsSentViews({ store }) {
  return {
    route(p, q) {
      if (p !== '/api/board/stills-sent') return undefined;
      const project = q.get('project');
      checkProjectId(project, 'project');
      store.needProject(project);
      return stillsSent(store, project);
    },
  };
}

// Whether one more call may go under `cap`: 'go'; 'wait' while calls that are going could still leave
// room for it; 'stop' when there is none.
export function roomUnder(store, project, cap) {
  const { calls } = goingOf(store, project);
  const most = [...calls.values()].reduce((a, b) => a + b, 0);
  if (stillsSpentUsd(store, project) + most + STILLS_CALL_MAX_USD <= cap) return 'go';
  return calls.size ? 'wait' : 'stop';
}

// Writes down that stills are about to leave, once there is room under `capOf()` for the most the call
// can cost: { id }, { stopped: true } when there is none, or { no } with what `may()` says against it
// now. Nothing happens between the last look and the record.
export async function beginSend({ store, project, asset, stills, params, capOf, may }) {
  const g = goingOf(store, project);
  for (;;) {
    const no = may();
    if (no) return { no };
    const room = roomUnder(store, project, capOf());
    if (room === 'stop') return { stopped: true };
    if (room === 'go') break;
    await new Promise((r) => g.waits.push(r));
  }
  const id = store.startRun(ACTOR, project, { asset, params: { backend: 'cloud', ...params, keyframes: stills, most_usd: STILLS_CALL_MAX_USD } });
  g.calls.set(id, STILLS_CALL_MAX_USD);
  return { id };
}
function ended(store, project, id) {
  const g = goingOf(store, project);
  g.calls.delete(id);
  for (const go of g.waits.splice(0)) go();
}

// What came of it. Answered: `write(id)` writes the pass's own run, which names the record.
export function sendAnswered({ store, project, id, write }) {
  try { return write(id); } finally { ended(store, project, id); }
}
// Failed: `why` in a word or two, whether the stills had left, and the cost as far as it is known: with
// stills that left and a cost that is not, the most it could have been.
export function sendFailed({ store, project, asset, id, stills, why, left, cost_usd, most_usd }) {
  try {
    const known = Number.isFinite(cost_usd);
    store.startRun(ACTOR, project, { asset, params: { backend: 'cloud', sent: id, failed: why, keyframes: left ? stills : 0, ...(known ? { cost_usd } : left ? { most_usd: Math.min(most_usd ?? STILLS_CALL_MAX_USD, STILLS_CALL_MAX_USD) } : {}) } });
  } catch { /* cut0 is stopping: the first record stands, with the most it could cost */ } finally { ended(store, project, id); }
}
