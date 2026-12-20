// What the owner did on a film, as the log holds it: a shot he keeps, a part he locked, a shot he
// asked back, a version he picked, a version he gave a verdict on, a suggestion he dropped, a clip
// he named himself. Most of these come with no word of his. Each is a record of his alone and names
// itself by an id an agent can cite when it suggests a rule (learning.mjs):
//
//   kept_shot           q12  his check shot.kept
//   locked_part         q14  his check part.locked
//   asked_back          k30  his ask for a shot a version lost (agent-asks.mjs shot_back)
//   picked              t8   his pick, among versions or the options of a decision
//   gave_verdict        e55  the event that holds his verdict on a version
//   dropped_suggestion  y9   the suggestion he turned down (u9: one to lift a rule of his)
//   corrected_label     e61  the event that holds the name he gave a clip
//
// An act stands until he takes it back: a keep he let go, a part he unlocked or locked again, an ask
// he took back, a pick he reversed or replaced, a verdict or a name he changed are acts no more. What
// a relay wrote down for him is not an act of his.
//
// Reads views alone, each by the film and a status, so a film costs what he did on it and not what
// the log holds. No other module of cut0 is imported here: the store reads it while it starts.
export const ACT_KINDS = ['kept_shot', 'asked_back', 'locked_part', 'picked', 'gave_verdict', 'dropped_suggestion', 'corrected_label'];
// The fewest acts a suggestion may rest on, and the most it may name.
export const FEWEST_ACTS = 3;
export const MOST_ACTS = 50;
export const ACT_ID = /^[qktyue]\d{1,15}$/;

const parse = (s) => { try { return JSON.parse(s); } catch { return null; } };
const CHECK = "SELECT id, event, time, data FROM checks WHERE project = ? AND status = 'standing' AND measure = ?";
const ASK = "SELECT id, event, time, class, branch, scene, text, shot_back FROM agent_asks WHERE project = ? AND status IN ('open', 'answered') AND shot_back IS NOT NULL";
const PICK = "SELECT id, event, time, class, scene, data FROM precedents WHERE project = ? AND status IN ('standing', 'open') AND kind = 'pick' AND author = 'owner'";
// The event of a verdict or a drop is the act's own time, not that of the version or the suggestion.
const VERDICT = "SELECT branch, project, verdict, verdict_class, verdict_owner_event AS event FROM branch_states WHERE project = ? AND verdict_owner_event IS NOT NULL AND verdict IS NOT NULL";
const DROP = `SELECT r.id AS id, r.kind AS kind, r.target AS target, r.data AS data, e.id AS event, e.time AS time, e.payload AS payload,
  coalesce((SELECT k.class FROM kept_private k WHERE k.event = e.id), e.class) AS class
  FROM level_records r JOIN events e ON e.id = CAST(substr(r.by, 2) AS INTEGER) AND e.actor_type = 'owner'
  WHERE r.project = ? AND r.kind IN ('check_proposal', 'lift_proposal') AND r.status = 'declined' AND r.by LIKE 'e%'`;
const LABEL = 'SELECT asset, label, class, time, event FROM asset_labels WHERE project = ? AND label IS NOT NULL';

const act = {
  kept_shot: (r) => { const p = parse(r.data) ?? {}; return { id: r.id, event: r.event, time: r.time, class: 'D', check: { ...(p.condition ?? {}), asset: p.asset ?? null, from: p.from ?? null }, words: p.text ?? null, words_class: p.words_class ?? 'D' }; },
  locked_part: (r) => { const p = parse(r.data) ?? {}; return { id: r.id, event: r.event, time: r.time, class: 'D', check: p.condition ?? {}, words: p.text ?? null, words_class: p.words_class ?? 'D' }; },
  // An ask in no words of his says what cut0 wrote for him: no words of his are given then.
  asked_back: (r) => { const s = parse(r.shot_back); return { id: r.id, event: r.event, time: r.time, class: r.class, branch: r.branch, scene: r.scene, shot_back: s, words: /^Put back shot \d+ of b\d+, which b\d+ (lost|cut short)\.$/.test(r.text) ? null : r.text, words_class: r.class }; },
  picked: (r) => { const p = parse(r.data) ?? {}; return { id: r.id, event: r.event, time: r.time, class: r.class, scene: r.scene, pick: p.pick, decision: p.decision ?? null, branches: p.branches ?? null, options: p.options ?? null, question: p.question ?? null, rejected: p.rejected ?? [], words: p.text ?? null, words_class: r.class }; },
  gave_verdict: (r) => { const v = parse(r.verdict) ?? {}; return { id: `e${r.event}`, event: r.event, time: v.at ?? null, class: r.verdict_class ?? 'P', branch: r.branch, verdict: v.status ?? null, words: v.text ?? null, words_class: r.verdict_class ?? 'P' }; },
  dropped_suggestion: (r) => { const p = parse(r.data) ?? {}; const why = parse(r.payload)?.reason ?? null; return { id: r.id, event: r.event, time: r.time, class: 'D', of: r.kind, precedent: r.target ?? p.precedent ?? null, measure: p.measure ?? null, condition: p.condition ?? null, level: p.level ?? null, words: why, words_class: r.class }; },
  corrected_label: (r) => ({ id: `e${r.event}`, event: r.event, time: r.time, class: r.class, asset: r.asset, label: r.label, words: null, words_class: r.class }),
};

// His standing acts on a film, newest first: at most `limit` of them before an event (all, with none
// given), of one kind when it is asked for.
export function actsIn(db, project, { before = null, limit = 20, kind = null } = {}) {
  const b = before ?? Number.MAX_SAFE_INTEGER;
  const out = [];
  const take = (k, sql, column, ...args) => {
    if (kind && kind !== k) return;
    for (const r of db.prepare(`${sql} AND ${column} < ? ORDER BY ${column} DESC LIMIT ?`).all(...args, b, limit)) out.push({ kind: k, ...act[k](r) });
  };
  take('kept_shot', CHECK, 'event', project, 'shot.kept');
  take('locked_part', CHECK, 'event', project, 'part.locked');
  take('asked_back', ASK, 'event', project);
  take('picked', PICK, 'event', project);
  take('gave_verdict', VERDICT, 'verdict_owner_event', project);
  take('dropped_suggestion', DROP, 'e.id', project);
  take('corrected_label', LABEL, 'event', project);
  return out.sort((x, y) => y.event - x.event).slice(0, limit);
}

// One act by its id, when it is his, on this film and still stands; null for anything else.
export function actIn(db, project, id) {
  if (typeof id !== 'string' || !ACT_ID.test(id)) return null;
  const n = Number(id.slice(1));
  const find = (kinds) => {
    for (const [k, sql, column, value, ...args] of kinds) {
      const r = db.prepare(`${sql} AND ${column} = ?`).get(...args, value);
      if (r) return { kind: k, ...act[k](r) };
    }
    return null;
  };
  if (id[0] === 'q') return find([['kept_shot', CHECK, 'id', id, project, 'shot.kept'], ['locked_part', CHECK, 'id', id, project, 'part.locked']]);
  if (id[0] === 'k') return find([['asked_back', ASK, 'id', id, project]]);
  if (id[0] === 't') return find([['picked', PICK, 'id', id, project]]);
  if (id[0] === 'e') return find([['gave_verdict', VERDICT, 'verdict_owner_event', n, project], ['corrected_label', LABEL, 'event', n, project]]);
  return find([['dropped_suggestion', DROP, 'r.id', id, project]]);
}

// Those of a list of ids that still stand, as their acts.
// `holds(act)`: whether a kept shot is still in the film or a version (keeps.mjs holdsAct).
export const standingActs = (db, project, ids, holds = () => true) => (Array.isArray(ids) ? ids : []).map((id) => actIn(db, project, id)).filter((a) => a && holds(a));

// How long the shots he kept and asked back are, for a rule about a shot's length: { shots, shortest_s,
// longest_s } in tenths of a second, as the page writes them; null with no such shot. The page and the
// agents' reads give the same numbers, so one a suggestion holds outside them is seen by both. A moment he
// kept (marks.mjs) is no shot of a length he chose.
export function lengthsOf(acts) {
  const s = acts.map((a) => (a.kind === 'kept_shot' ? !a.check.least_s && a.check : a.kind === 'asked_back' ? a.shot_back : null)).filter(Boolean).map((x) => x.out_s - x.in_s).filter(Number.isFinite);
  return s.length ? { shots: s.length, shortest_s: Math.round(Math.min(...s) * 10) / 10, longest_s: Math.round(Math.max(...s) * 10) / 10 } : null;
}

// What a suggestion rests on now: { ids (its acts that still stand), enough (whether they carry it
// alone) }. One that also quotes his words stands on those.
export function restsOn(db, project, p, holds) {
  const ids = standingActs(db, project, p.acts, holds).map((a) => a.id);
  return { ids, enough: !p.acts?.length || !!p.quote || ids.length >= FEWEST_ACTS };
}
