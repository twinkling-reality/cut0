// The stills of clips that leave this Mac for Anthropic (vlm.mjs): the models they may go to, the owner's
// two limits on them, the record of each time they leave, what went in all, and the stop.
//
// A call is written down before its stills leave, with the most it can cost, and what came of it names
// that record: the pass's own run when it was answered, else a second record with how many stills had
// left and the cost as far as it is known. So one that nothing follows, since cut0 stopped in between,
// still counts, with all its stills and the most it could cost. These records are runs of an extractor
// of their own, which nothing reads as an analysis of the clip.
import { Refusal, checkProjectId, extractorActor } from './refusal.mjs';

export const STILLS_MAX_PX = 768;
// The most one call may cost: Claude Code is held to it, and a call straight to Anthropic is far under.
export const STILLS_CALL_MAX_USD = 0.50;
// The owner's two settings (records.mjs), as they are until set.
export const STILLS_CAP_USD = 60;
export const STILLS_A_CLIP = 6;
export const SENT_EXTRACTOR = 'cut0.vlm-sent';
const ACTOR = extractorActor('vlm-sent', 'cut0', '1');

// The models that may be asked, the cheapest first, as Anthropic publishes them (platform.claude.com: models
// overview, pricing, effort, API and data retention; read 2026-12-29). Dollars for a million tokens: in, out,
// written to the cache for five minutes, read from it. `over`: the prices of a question with more tokens than
// that in it, for all of it. `effort`: how much it is told to think, where it takes that. `keeps`: what it is
// sent is kept for 30 days at least; else it is deleted within 30 days. `older`: not offered any more, and
// still asked where it was chosen. One that is not here is not asked, and what it would cost is not known.
const model = (input, output, cache_write, cache_read, more = {}) => Object.freeze({ input, output, cache_write, cache_read, effort: 'medium', ...more });
export const CLOUD_MODELS = Object.freeze({
  'claude-haiku-5-5': model(0.10, 0.50, 0.125, 0.01, { over: Object.freeze({ tokens: 100_000, input: 0.50, output: 2.50, cache_write: 0.625, cache_read: 0.05 }) }),
  'claude-sonnet-5-6': model(2, 10, 2.50, 0.10),
  'claude-opus-5-6': model(4, 20, 5, 0.20, { keeps: true }),
  'claude-fable-5-2': model(8, 40, 10, 0.20, { keeps: true }),
  'claude-sonnet-4-6': model(3, 15, 3.75, 0.30, { older: true }),
  'claude-haiku-4-5': model(1, 5, 1.25, 0.10, { older: true, effort: null }),
});
export const CLOUD_MODEL = 'claude-sonnet-5-6';
// The same model under a dated id ("claude-haiku-4-5-20251001") without its date.
export const undated = (id) => String(id ?? '').replace(/-\d{8}$/, '');
export const cloudModel = (id) => { const plain = undated(id); return Object.hasOwn(CLOUD_MODELS, plain) ? CLOUD_MODELS[plain] : null; };
// What so many tokens of a call cost with a model, in dollars; null for a model that is not known here.
export function cloudCostOf(id, { input = 0, output = 0, cache_write = 0, cache_read = 0 }) {
  const m = cloudModel(id);
  if (!m) return null;
  const at = m.over && input + cache_write + cache_read > m.over.tokens ? m.over : m;
  return (input * at.input + output * at.output + cache_write * at.cache_write + cache_read * at.cache_read) / 1e6;
}
// A picture is a token for each 28 by 28 pixels of it, those begun included.
export const stillTokens = (width, height) => Math.ceil(width / 28) * Math.ceil(height / 28);
// The model a project's clips are described by: the one asked for, else the owner's, else the one above.
export function cloudModelOf(store, project, asked = null) {
  const id = typeof asked === 'string' && asked.trim() ? asked.trim() : store.settingOf(project, 'vlm.cloud_model') ?? CLOUD_MODEL;
  if (!cloudModel(id)) throw new Refusal({ field: 'model', fix: `cut0 does not know the model ${JSON.stringify(id)} or what it costs, so it asks it nothing. It is one of ${Object.keys(CLOUD_MODELS).join(', ')}.` });
  return id;
}

// The owner's limits for a project, as they stand now.
export const stillsLimits = (store, project) => ({
  cap_usd: store.settingOf(project, 'vlm.cap_usd') ?? STILLS_CAP_USD,
  stills_max: store.settingOf(project, 'vlm.stills_max') ?? STILLS_A_CLIP,
});
// Whether this chat is the one the owner lets start the pass for this film (vlm.start_chat): with its own key, and no agent it connected.
export const mayStart = (store, project, ctx) => /^chat-\d+$/.test(ctx?.lane ?? '') && ctx.scopes?.includes('propose') === true && store.settingOf(project, 'vlm.start_chat') === ctx.lane;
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

// What went, over every call that has ended: each with its known cost, else the most it could have cost. What was
// written from another file or another film sent nothing. An answer that cost nothing is one that did not say what it
// cost, as cut0 wrote it before 19 December 2026, with no most: it is the most a call may cost. Clips that are out of
// the film since count too (clips-out.mjs).
function sums(store, project) {
  const row = store.db.prepare(`
    WITH c AS (
      SELECT id, asset, time, json_extract(params, '$.sent') AS ends, COALESCE(CAST(json_extract(params, '$.keyframes') AS INTEGER), 0) AS stills,
        CASE extractor WHEN 'cut0.vlm' THEN NULLIF(json_extract(params, '$.cost_usd'), 0) ELSE json_extract(params, '$.cost_usd') END AS cost, json_extract(params, '$.most_usd') AS most
      FROM main.runs WHERE project = ? AND extractor IN ('cut0.vlm', '${SENT_EXTRACTOR}') AND json_extract(params, '$.backend') = 'cloud'
        AND COALESCE(json_extract(params, '$.carried_from'), json_extract(params, '$.read_before')) IS NULL)
    SELECT COUNT(DISTINCT CASE WHEN stills > 0 THEN asset END) AS clips, COALESCE(SUM(stills), 0) AS stills,
      COALESCE(SUM(CAST(COALESCE(cost, most, CASE WHEN stills > 0 THEN ${STILLS_CALL_MAX_USD} ELSE 0 END) AS REAL)), 0) AS cost, COALESCE(SUM(cost IS NULL AND stills > 0), 0) AS unknown, MAX(CASE WHEN stills > 0 THEN time END) AS last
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

// GET /api/board/stills-sent?project=<id>, for the owner's Settings: what went, the model that is asked and
// those that may be, and how a start stands (ingest/handlers/vlm.mjs): what one would do, how far the one that
// is going is, and how the last one ended. With who=1, also who pays, which may start Claude Code to ask it.
export function createStillsSentViews({ store, starts = () => ({}) }) {
  return {
    route(p, q) {
      if (p !== '/api/board/stills-sent') return undefined;
      const project = q.get('project');
      checkProjectId(project, 'project');
      store.needProject(project);
      const models = Object.entries(CLOUD_MODELS).filter(([, m]) => !m.older).map(([id, m]) => ({ id, keeps: m.keeps === true }));
      return { ...stillsSent(store, project), model: cloudModelOf(store, project), models, ...starts(project, { who: q.get('who') === '1' }) };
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
// stills that left and a cost that is not, the most it could have been. `declined`: what the model that would not
// say was asked ({ model, pass, moment_range }), for declinedBefore.
export function sendFailed({ store, project, asset, id, stills, why, left, cost_usd, most_usd, declined = null }) {
  try {
    const known = Number.isFinite(cost_usd);
    store.startRun(ACTOR, project, { asset, params: { backend: 'cloud', sent: id, failed: why, ...(declined ? { declined: true, ...declined } : {}), keyframes: left ? stills : 0, ...(known ? { cost_usd } : left ? { most_usd: Math.min(most_usd ?? STILLS_CALL_MAX_USD, STILLS_CALL_MAX_USD) } : {}) } });
  } catch { /* cut0 is stopping: the first record stands, with the most it could cost */ } finally { ended(store, project, id); }
}

// Whether a record is of the same question: the same model, dated or not, asked the same of the same seconds.
export const sameQuestion = (p, { model = null, pass = 'clip', momentRange = null }) => (p.pass ?? 'clip') === pass
  && (!model || !(p.asked ?? p.model) || undated(p.asked ?? p.model) === undated(model))
  && (pass !== 'moment' || !Array.isArray(momentRange) || (Array.isArray(p.moment_range) && [0, 1].every((i) => Math.abs(p.moment_range[i] - momentRange[i]) <= 0.25)));
// Whether this model was asked this of the clip and declined. The same model usually declines the same again, so
// nobody is made to pay for that again. Another may be asked, and so may this one where it is asked for on purpose.
export const declinedBefore = (store, project, asset, question) => store.db.prepare(`SELECT params FROM runs WHERE project = ? AND asset = ? AND extractor = '${SENT_EXTRACTOR}' AND json_extract(params, '$.declined') = 1`)
  .all(project, asset).some((r) => sameQuestion(JSON.parse(r.params), question));
