// Reasons wait for the owner's pick. What agents give as their reasons for an option of a choice
// (a branch's rationale; a decision option's note, and whether its maker recommends it; the why of
// a step made for a branch or a decision; a run's why for each of its two versions, and its answer
// as written) is withheld on the owner's board, marked HIDDEN, until the owner rules on a choice
// that holds the option (a pick, a rejection or a delegation, in any voice), or asks to see them
// first with the owner op reveal. Deciding first is never forced: a reveal needs the session alone,
// and it is an event of its own, so the record shows that the owner looked before picking.
//
// An agent's scene proposal (scene-plan.mjs) keeps its reason the same way, until the owner
// answers it or looks first (a reveal of the proposal, or of the order choice it is an option of).
//
// Agents read by the same rule (agentShown): a lane always reads its own reasons, and another
// lane's once the owner has ruled on the choice or looked, so options made apart stay apart:
// examples seen first are copied (design fixation, Jansson and Smith 1991).
//
// The rule is here once, for the story (story.mjs), the activity views (owner-views.mjs), the live
// stream (stream.mjs), a run's view (runner.mjs) and what agents read (door-graph.mjs).
import { RULING_STATUS } from './graph.mjs';
import { callLine } from './activity-lines.mjs';

export const HIDDEN = 'hidden until you pick';
// The owner's setting for a project: reasons shown on his board before the pick. On unless he turns
// it off; off, the rule above holds as written. What agents read of each other's reasons
// (agentShown) keeps the rule either way: options made apart stay apart.
export const BEFORE_PICK = 'reasons.before_pick';
const OPEN = Object.freeze({ decision: () => true, branch: () => true, proposal: () => true, run: () => true, step: () => true, waits: () => false });
const VERSIONS = 'versions:';
const RUN = 'run:';
const TOOL_PREFIX = /^mcp__cut0__/;

// What the owner has ruled on or revealed in a project, read once for each state of the log (its
// head's hash: a batch rolled back leaves its id to the next event): decision(id), branch(id),
// step(step) and run(lane) say whether their reasons show, and waits() whether any choice waits.
// classes: the classes of ruling the reader may see, every one by default (the owner's). A ruling
// an agent may not see shows it nothing, as if it were not there.
const cache = new WeakMap();
export function shownIn(store, project, classes = null) {
  const head = store.head().hash;
  let m = cache.get(store);
  if (!m || m.head !== head) cache.set(store, (m = { head, projects: new Map() }));
  const key = `${project}\n${classes?.join(',') ?? ''}`;
  if (!m.projects.has(key)) m.projects.set(key, shownNow(store, project, classes));
  return m.projects.get(key);
}

function shownNow(store, project, classes) {
  if (classes === null && store.settingOf?.(project, BEFORE_PICK) !== false) return OPEN;
  const all = (sql) => store.db.prepare(sql).all(project);
  const ruled = new Set();
  const looked = new Set();
  const branches = new Set();
  const runs = new Set();
  for (const r of all("SELECT decision, class FROM precedents WHERE project = ? AND decision IS NOT NULL AND kind IN ('pick', 'rejection', 'delegation')")) {
    if (!classes || classes.includes(r.class)) ruled.add(r.decision);
  }
  for (const r of all("SELECT class, json_extract(data, '$.branches') AS branches FROM precedents WHERE project = ? AND json_extract(data, '$.branches') IS NOT NULL AND kind IN ('pick', 'rejection', 'delegation')")) {
    if (classes && !classes.includes(r.class)) continue;
    for (const b of JSON.parse(r.branches) ?? []) branches.add(b);
  }
  // A look shows what the choice held then: a version made after it waits.
  for (const r of store.listReveals(project)) {
    if (r.choice.startsWith(RUN)) runs.add(r.choice.slice(RUN.length));
    else if (r.choice.startsWith(VERSIONS)) for (const b of r.options) branches.add(b);
    else looked.add(r.choice);
    for (const b of r.branches ?? []) branches.add(b);
  }
  for (const r of all("SELECT lane FROM calls WHERE tool = 'run_pick' AND via = 'runner' AND project = ?")) runs.add(r.lane);
  const decisions = all('SELECT id, superseded_by, data FROM decisions WHERE project = ?').map((r) => ({ id: r.id, live: !r.superseded_by, options: JSON.parse(r.data).options ?? [] }));
  const versions = all('SELECT id, data FROM branches WHERE project = ? ORDER BY event').map((r) => ({ id: r.id, answers: JSON.parse(r.data).option?.decision ?? null }));
  // A version a ruled decision's option shows, or that answers one, shows with the ruling.
  for (const x of decisions) for (const o of x.options) if (o.branch && ruled.has(x.id)) branches.add(o.branch);
  for (const b of versions) if (b.answers && ruled.has(b.answers)) branches.add(b.id);
  const decision = (id) => ruled.has(id) || looked.has(id);
  const branch = (id) => branches.has(id);
  const proposal = (p) => p.status !== 'open' || looked.has(p.id) || (p.action === 'order' && looked.has(`order:${p.scene}`));
  let waiting = null;
  return {
    decision, branch, proposal, run: (lane) => runs.has(lane),
    step: (s) => (typeof s?.branch === 'string' ? branch(s.branch) : typeof s?.decision === 'string' ? decision(s.decision) : true),
    waits: () => (waiting ??= decisions.some((x) => x.live && !decision(x.id)) || versions.some((b) => !branch(b.id))
      || store.listSceneProposals(project, { status: 'open' }).some((p) => !proposal(p))),
  };
}

// What an agent of a lane reads of reasons: its own always; another lane's once shown to the owner
// by a ruling of a class it may see (classes), or by a look.
export function agentShown(store, project, lane, classes) {
  const s = shownIn(store, project, classes);
  const own = (author) => typeof lane === 'string' && author === lane;
  return {
    decision: (d) => own(d.author) || s.decision(d.id),
    branch: (b) => own(b.author) || s.branch(b.id),
    step: (st) => own(st.author) || s.step(st),
    proposal: (p) => own(p.author) || s.proposal(p),
  };
}

// Whether a run's reasons wait: its answer offers two versions, and the run has not ended in
// another way (runner.mjs), nor been picked or revealed.
export function runWaits(store, project, lane, reply) {
  if (!(reply?.options?.length >= 2) || shownIn(store, project).run(lane)) return false;
  const end = store.db.prepare("SELECT json_extract(args, '$.status') AS status FROM calls WHERE lane = ? AND tool = 'run_end' AND via = 'runner' ORDER BY id DESC LIMIT 1").get(lane);
  return !end || end.status === 'choose';
}

// A run's answer with its reasons withheld.
export const answerHidden = (args) => ({
  ...args,
  answer: HIDDEN,
  ...(args?.suggest ? { suggest: HIDDEN } : {}),
  reply: {
    ...args.reply,
    why: HIDDEN,
    ...(args?.reply?.suggest ? { suggest: HIDDEN } : {}),
    options: args.reply.options.map((o) => ({ ...o, why: HIDDEN })),
  },
});

// A step as the owner's board shows it: its why withheld while the choice it was made for waits.
export const boardStep = (store, project, s) => (s && typeof s === 'object' && !shownIn(store, project).step(s) ? { ...s, why: HIDDEN } : s);

// A row of the activity log as the owner's board shows it: the reasons its arguments carry for an
// option whose choice waits are withheld. A call that wrote no record (refused, or seen from the
// other side by a connector) has its reasons withheld while any choice in the project waits.
export function boardCall(store, row) {
  if (!row || typeof row !== 'object') return row;
  const finish = (r) => ({ ...r, line: callLine(r) });
  const args = row?.args;
  const project = row?.project;
  if (!args || typeof args !== 'object' || typeof project !== 'string') return finish(row);
  const tool = String(row.tool ?? '').replace(TOOL_PREFIX, '');
  if (tool === 'run_answer' && row.via === 'runner') return finish(runWaits(store, project, row.lane, args.reply) ? { ...row, args: answerHidden(args) } : row);
  if (tool !== 'propose') return finish(row);
  const shown = shownIn(store, project);
  // Arguments kept in part are kept as text: withheld whole while any choice in the project waits.
  if (args.truncated) return finish(typeof args.head === 'string' && shown.waits() ? { ...row, args: { ...args, head: HIDDEN } } : row);
  // The records the call wrote, in the order of its lists.
  const wrote = Number.isInteger(row.id)
    ? store.db.prepare("SELECT record, kind FROM call_records WHERE call = ? AND change = 'created' ORDER BY rowid").all(row.id) : [];
  const ids = (kind, list) => {
    const out = wrote.filter((r) => r.kind === kind).map((r) => r.record);
    return out.length === list.length ? out : [];
  };
  const out = { ...args };
  if (Array.isArray(args.decisions)) {
    const made = ids('decision', args.decisions);
    out.decisions = args.decisions.map((x, i) => {
      if (!x || typeof x !== 'object' || !Array.isArray(x.options) || (made[i] ? shown.decision(made[i]) : !shown.waits())) return x;
      return { ...x, options: x.options.map((o) => (o && typeof o === 'object' ? { ...o, note: HIDDEN, recommended: HIDDEN } : o)) };
    });
  }
  if (Array.isArray(args.branches)) {
    const made = ids('branch', args.branches);
    out.branches = args.branches.map((b, i) => (!b || typeof b !== 'object' || (made[i] ? shown.branch(made[i]) : !shown.waits()) ? b : { ...b, rationale: HIDDEN, ...(Object.hasOwn(b, 'why') ? { why: HIDDEN } : {}) }));
  }
  if (Array.isArray(args.version_states)) {
    out.version_states = args.version_states.map((x) => (!x || typeof x !== 'object' || !Object.hasOwn(x, 'why') || shown.branch(x.branch) ? x : { ...x, why: HIDDEN }));
  }
  if (Array.isArray(args.scenes)) {
    const made = ids('scene_proposal', args.scenes);
    out.scenes = args.scenes.map((x, i) => {
      const p = made[i] ? store.getSceneProposal(made[i]) : null;
      return !x || typeof x !== 'object' || (p ? shown.proposal(p) : !shown.waits()) ? x : { ...x, reason: HIDDEN };
    });
  }
  if (Array.isArray(args.steps)) {
    const made = ids('step', args.steps);
    out.steps = args.steps.map((s, i) => (made[i] || !shown.waits() ? boardStep(store, project, s) : s && typeof s === 'object' ? { ...s, why: HIDDEN } : s));
  }
  return finish({ ...row, args: out });
}
