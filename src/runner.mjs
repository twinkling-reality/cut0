// Runs: cut0 runs an agent for the owner. The owner asks in plain words in one of two modes:
// Ask (an answer, with a short clip of their own footage when one shows it; nothing changes) or
// Agent (the agent makes the change, which arrives as a new timeline version: an FCPXML export,
// never an edit to the project the owner has open).
//
// An Agent run has two phases (plan -> wait -> make). Stream parsing and step accounting live in
// runner-stream.mjs; provider inspection and managed-settings validation live in runner-route.mjs.
import { rangeUrisIn } from './time.mjs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { Refusal, checkProjectId, isStr } from './refusal.mjs';
import { workFor, giveWork } from './scene-work.mjs';
import { THREAD_ID } from './scenes.mjs';
import { DAEMON, OWNER, requestMeta } from './store.mjs';
import { parseSubject } from './records.mjs';
import { lineFor } from './activity-lines.mjs';
import { redactText } from './redact.mjs';
import { checkRole } from './roles.mjs';
import { agentCommand } from './agent-program.mjs';
import { activeProfile } from './agent-profiles.mjs';
import { COST_RANGE, COST_SETTING, DEFAULT_COST_MAX_USD, checkRunLimit, costLimit, costOfRows, costsOf, leftFor, paidBy, round as roundUsd, usd } from './run-cost.mjs';
import { HIDDEN, runWaits } from './reasons.mjs';
import { guideForVersion, GUIDE_MS } from './fcp/guides.mjs';
import { reviewVersion } from './critic.mjs';
import { briefOpenNotes } from './notes.mjs';
import { checkAskAt, checkTargetLane } from './agent-asks.mjs';
import { askPoints } from './ask-techniques.mjs';
import {
  ENV_KEEP, MANAGED_SETTINGS,
  managedOf, providerOf, buildChildEnv, inspectRouteProvider,
  formatServed,
} from './runner-route.mjs';
import {
  PREFIX, PLAN_LINES, MAX_LINE_BYTES, PENDING_MAX, USES_KEPT, USES_MAX,
  useName, cap, mediaKey, unkeyText, stepsOf, parseReply, versionsOf, planOf, titleOf,
  attachStdoutReader, createStreamHandler, buildTraceView,
} from './runner-stream.mjs';

export {
  ENV_KEEP, MAX_LINE_BYTES, PENDING_MAX, USES_KEPT, USES_MAX,
  stepsOf, parseReply, versionsOf, planOf, titleOf,
  MANAGED_SETTINGS, managedOf, providerOf,
};

export const MODES = { ask: 'Ask', agent: 'Agent' };
// What each phase may do. Ask and plan only look; make proposes and exports.
export const PHASES = {
  ask: { scopes: ['read'], tools: ['find', 'read', 'brief'] },
  plan: { scopes: ['read'], tools: ['find', 'read', 'brief'] },
  make: { scopes: ['read', 'propose', 'export'], tools: ['find', 'read', 'brief', 'propose', 'export_fcpxml'] },
};
export const RUN_BUDGET = { posts_per_hour: 0, claims_per_hour: 500, calls_per_minute: 120 };
// The most versions one run makes unless the owner sets run.versions_max: the board shows up to
// four versions of a scene side by side.
export const DEFAULT_VERSIONS_MAX = 4;
// Time limits in seconds: ask, plan, agent (the make phase), the guide of a run's version, and how
// soon the owner's read makes again a guide that was not made.
export const DEFAULT_LIMITS = { ask: 300, plan: 300, agent: 900, guide: GUIDE_MS / 1000, again: 60 };
const TEXT_MAX = 4000;
const PLAN_MAX = 1000;
const STDERR_KEEP = 4000;
const RUN_ID = /^run-[1-9]\d{0,8}$/;
const TEAM_ID = /^team-[1-9]\d{0,8}$/;
const ASK_THREAD_ID = /^(?!th\d+$)[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$/;
const VERSION_REF_ID = /^(?:b|x)\d{1,12}$/;
const MODEL = /^[A-Za-z0-9][A-Za-z0-9._[\]-]{0,79}$/;
export const PHASE_MODELS = Object.freeze({
  tiered: Object.freeze({ ask: 'haiku', plan: 'haiku', make: 'sonnet' }),
});
export function resolvePhaseModel(settings = {}, { phase, explicit = null, fallback = null, profileRouting = null } = {}) {
  if (typeof explicit === 'string' && MODEL.test(explicit)) return explicit;
  const perPhase = settings?.[`run.model_${phase}`];
  if (typeof perPhase === 'string' && MODEL.test(perPhase)) return perPhase;
  const routing = settings?.['run.model_routing'] ?? profileRouting;
  if (routing === 'tiered' && PHASE_MODELS.tiered[phase]) return PHASE_MODELS.tiered[phase];
  return typeof fallback === 'string' && MODEL.test(fallback) ? fallback : null;
}
const TOUCHED_MAX = 200;
const HISTORY_TURNS_MAX = 8;
const HISTORY_CHARS_MAX = 6000;
const OPEN_NOTES_MAX = 12;
const OPEN_NOTES_CHARS_MAX = 2400;
const SUGGEST_OPS = new Set([
  'story_pick', 'hold_answer', 'hold_lift', 'hold_decline', 'version',
  'note', 'tag', 'untag', 'scene', 'precedent', 'project_title', 'project_premise', 'reveal', 'allow',
  'run', 'run_go', 'run_decline', 'run_pick',
]);

const NO_EXTRAS = 'Do not suggest anything the owner did not ask for.';
export const SYSTEM = {
  ask: [
    'You are cut0\'s Ask agent. The owner asked a question about their video project. Answer it from what cut0 holds, with cut0\'s tools only (find, read, brief).',
    'You cannot change anything, and you never see footage, frames or file paths: only measurements, records and ids.',
    'Before each tool call, say in one short sentence what you will look up and why.',
    'Your last message: the answer in one line first.',
    'Then, when a range of the owner\'s footage shows it, a line "Clip: cut0://range/<asset>/<in>-<out>" with a range of at most 10 seconds.',
    'Then a line "Why: " with at most three short sentences of evidence, naming the ids you used. If cut0 does not hold the answer, say so in one line. Never guess.',
    'Only when what the owner asked directly calls for one concrete owner action, you may add a line "Act: <short label> | <json>" with one owner op JSON naming its op and target (for example {"op": "story_pick", "choice": "d1", "option": "b2"} or {"op": "run", "mode": "agent", "scene": "sc1", "text": "..."}).',
    NO_EXTRAS,
  ].join(' '),
  plan: [
    'You are cut0\'s Agent, planning a change the owner asked for in their video project. Nothing changes until the owner agrees to your plan.',
    'You can only look, with cut0\'s tools (find, read, brief). You never see footage, frames or file paths: only measurements, records and ids.',
    'First call brief for the project, with the scene if the request names one, and follow the owner\'s standing precedents. Never widen a no. '
      + 'A Scene or Thread line is the work you were given: read the whole film, and write only there.',
    'Before each tool call, say in one short sentence what you will look up and why.',
    `Your last message is the plan alone, in at most ${PLAN_LINES} lines of at most 25 words each, in Final Cut Pro's own words: what will move, which clips (by asset id and time), and by how much.`,
    'End the plan with a line "Versions: <n>": how many versions you will export, 1 unless the owner\'s call is between techniques. cut0 lets the run export that many and no more.',
    'If you need the owner\'s answer before you can plan, your last message is that one question instead.',
    'If the change needs the owner\'s call between two techniques, say so, naming both (for example "J-cut or hard cut"). If cut0 does not hold what the change needs, say so in one line.',
    'If the plan goes against one of the owner\'s standing noes, name it by id: cut0 refuses a version that breaks a standing no.',
    NO_EXTRAS,
  ].join(' '),
  make: [
    'You are cut0\'s Agent. The owner agreed to the plan below. Make that change as a new timeline version, with cut0\'s tools only (find, read, brief, propose, export_fcpxml).',
    'The new version is an FCPXML file that opens as a new project in Final Cut Pro: never an edit to the project the owner has open.',
    'You never see footage, frames or file paths: only measurements, records and ids. Follow the owner\'s standing precedents. Never widen a no.',
    'Before each tool call, say in one short sentence what you will do and why.',
    'Propose what you conclude as claims with evidence. Then call export_fcpxml once with the ranges of the new version in order, named for what changed.',
    'Export no more versions than the plan the owner agreed to says: cut0 refuses any more. To try an export without making it, call export_fcpxml with dry_run true.',
    'If the plan leaves the owner a call between two techniques, export two versions instead, each named by its technique alone (for example "J-cut" and "hard cut").',
    'Your last message: line 1 is what you did in Final Cut Pro\'s own words, naming the control and the value (for example "Slip on clip 3, 4 frames later"). Optionally add "Direction: <at most 8 words>" on what this version does differently, then a line "Why: " with the reason.',
    'With two versions, instead of the "Why: " line: "A: <name of the first version>", "B: <name of the second>", "Direction A: <at most 8 words>", "Direction B: <at most 8 words>", "Why A: <reason>", "Why B: <reason>".',
    'If you cannot make the change from what cut0 holds, say so in one line and do not export.',
    'If cut0 refuses an export because the owner said no to the change, do not work around it: end, and say in one line which no stands in the way.',
    NO_EXTRAS,
  ].join(' '),
};

const phaseOf = (mode, phase) => phase ?? (mode === 'agent' ? 'make' : mode);

export function promptFor({ mode, phase = null, project, range = null, text, plan = null, role = null, exports = null, allowed = [], work = null, branch = null, versionAnchor = null, askThread = null, history = [], openNotes = [], means = null }) {
  const ph = phaseOf(mode, phase);
  const branchLine = branch && typeof branch === 'object'
    ? `Version: ${branch.id}${branch.label ? ` ("${branch.label}")` : ''}${branch.direction ? `, direction: "${branch.direction}"` : ''} (read cut0://branch/${branch.id})`
    : typeof branch === 'string'
      ? `Version: ${branch} (read cut0://branch/${branch})`
      : versionAnchor && typeof versionAnchor === 'object'
        ? `Version: ${versionAnchor.id}${versionAnchor.name ? ` ("${versionAnchor.name}")` : ''}`
        : typeof versionAnchor === 'string'
          ? `Version: ${versionAnchor}`
          : null;
  const historyLines = [];
  if (Array.isArray(history) && history.length) {
    // Keep the most recent turns within the turn and character budgets so fresh context is never dropped.
    const recent = [];
    const offset = Math.max(0, history.length - HISTORY_TURNS_MAX);
    let used = 0;
    for (let i = history.length - 1; i >= offset; i--) {
      const h = history[i];
      const reqText = cap(String(h.request ?? '').trim(), 500);
      const ansText = cap(String(h.reply_line ?? h.answer ?? '').trim(), 400);
      const whyText = cap(String(h.why ?? '').trim(), 240);
      const block = [
        `Turn ${i + 1}${h.run ? ` (${h.run})` : ''}:`,
        `Owner: ${reqText}`,
        ...(ansText ? [`Answer: ${ansText}`] : []),
        ...(whyText ? [`Why: ${whyText}`] : []),
      ].join('\n');
      if (used + block.length > HISTORY_CHARS_MAX && recent.length > 0) break;
      recent.push(block);
      used += block.length;
    }
    if (recent.length) {
      historyLines.push('', `Earlier turns in this thread${askThread ? ` (${askThread})` : ''}:`, ...recent.reverse());
    }
  }
  const openNoteLines = [];
  if (Array.isArray(openNotes) && openNotes.length) {
    openNoteLines.push('', 'Open owner notes to answer (declare answers_notes: ["<id>", ...] on a new version or export when you address one):');
    let used = 0;
    let shown = 0;
    for (const n of openNotes.slice(0, OPEN_NOTES_MAX)) {
      const loc = n.pin?.film_s !== null && n.pin?.film_s !== undefined
        ? ` at film ${n.pin.film_s}s`
        : (typeof n.t === 'number' ? ` at ${n.t}s` : '');
      const part = n.pin?.part?.id ? ` [${n.pin.part.id}${n.pin.part.name ? ` ${n.pin.part.name}` : ''}]` : '';
      const line = `- ${n.id}${part}${loc}: ${cap(String(n.text ?? '').trim(), 220)}`;
      if (used + line.length > OPEN_NOTES_CHARS_MAX && shown > 0) break;
      openNoteLines.push(line);
      used += line.length;
      shown += 1;
    }
    if (openNotes.length > shown) openNoteLines.push(`(${openNotes.length - shown} more open notes: read cut0://notes/${project})`);
  }
  return [
    `Mode: ${MODES[mode]}`, ...(mode === 'agent' ? [`Phase: ${ph}`] : []), ...(role ? [`Role: ${role}`] : []), `Project: ${project}`,
    ...(work?.scene ? [`Scene: ${work.scene}`] : []), ...(work?.thread ? [`Thread: ${work.thread}`] : []), ...(branchLine ? [branchLine] : []), ...(range ? [`Range: ${range}`] : []),
    'Request:', text, ...(means ? ['', `What cut0 reads in it: ${means}`] : []),
    ...historyLines,
    ...openNoteLines,
    ...(ph === 'make' && plan ? ['', 'Plan the owner agreed to:', plan] : []),
    ...(ph === 'make' && Number.isInteger(exports) ? ['', `Versions this run may export: ${exports}.`] : []),
    ...(ph === 'make' && allowed.length ? ['', `The owner allowed these standing noes for this run: ${allowed.join(', ')}.`] : []),
  ].join('\n');
}

export function agentArgs({ mode, phase = null, config, model = null, maxBudgetUsd = null }) {
  const ph = phaseOf(mode, phase);
  return [
    '-p', '--output-format', 'stream-json', '--verbose',
    '--mcp-config', config, '--strict-mcp-config',
    '--tools', '',
    '--allowedTools', PHASES[ph].tools.map((t) => PREFIX + t).join(','),
    '--permission-mode', 'dontAsk', '--permission-prompts', 'none',
    '--restricted', '--no-session-persistence', '--disable-slash-commands',
    '--system-prompt', SYSTEM[ph],
    ...(model ? ['--model', model] : []),
    ...(maxBudgetUsd ? ['--max-budget-usd', String(maxBudgetUsd)] : []),
  ];
}

export const DEFAULT_BATCH_MAX_RUNS = 4;

export function createRunner({
  store, door, api, dataDir, keyDir = null, log = () => {}, command = null, why = null, free = false, maxRuns: rawMaxRuns, limits = {}, model = null, profile = null, claudeConfigDir = null, envKeep = ENV_KEEP,
  managedSettings = MANAGED_SETTINGS, onLiveChange = () => {},
}) {
  // The program is named by whoever starts the daemon, or there is none and no run starts (agent-program.mjs).
  const agent = { command, why };
  const explicitMaxRuns = rawMaxRuns !== undefined && rawMaxRuns !== null;
  const parsedMaxRuns = Math.floor(Number(rawMaxRuns));
  const maxRuns = explicitMaxRuns && Number.isInteger(parsedMaxRuns) && parsedMaxRuns >= 1 ? Math.min(32, parsedMaxRuns) : 1;
  const batchMaxRuns = explicitMaxRuns ? maxRuns : Math.max(maxRuns, DEFAULT_BATCH_MAX_RUNS);
  const runsDir = path.join(dataDir, 'runs');
  const limitsS = { ...DEFAULT_LIMITS, ...limits };
  const live = new Map();
  let lastRunNum = 0;
  const db = store.db;
  const R = "via = 'runner'";
  const q = {
    starts: db.prepare(`SELECT * FROM calls WHERE tool = 'run_start' AND ${R} ORDER BY id DESC LIMIT ?`),
    startsIn: db.prepare(`SELECT * FROM calls WHERE tool = 'run_start' AND ${R} AND project = ? ORDER BY id DESC LIMIT ?`),
    startsOfTeam: db.prepare(`SELECT * FROM calls WHERE tool = 'run_start' AND ${R} AND json_extract(args, '$.team.id') = ? ORDER BY id DESC LIMIT ?`),
    // The newest run that a run its limit ended was asked again as; lane is null when there is none.
    askedAgain: db.prepare(`SELECT lane, max(id) AS id FROM calls WHERE tool = 'run_start' AND ${R} AND project = ? AND time >= ? AND json_extract(args, '$.again_of') = ?`),
    startsOfAskThread: db.prepare(`SELECT * FROM calls WHERE tool = 'run_start' AND ${R} AND json_extract(args, '$.ask_thread') = ? ORDER BY id ASC`),
    teamFirst: db.prepare(`SELECT * FROM calls WHERE tool = 'run_start' AND ${R} AND json_extract(args, '$.team.id') = ? ORDER BY id LIMIT 1`),
    lanesOfAsset: db.prepare(`SELECT DISTINCT c.lane FROM calls c, json_each(c.result, '$.media') m WHERE c.${R} AND json_extract(m.value, '$.asset') = ?`),
    lanesOfRecord: db.prepare(`SELECT DISTINCT c.lane FROM calls c, json_each(c.result, '$.records') r WHERE c.${R} AND json_extract(r.value, '$.record') = ?`),
    start: db.prepare(`SELECT * FROM calls WHERE lane = ? AND tool = 'run_start' AND ${R} LIMIT 1`),
    newest: db.prepare(`SELECT * FROM calls WHERE lane = ? AND tool = ? AND ${R} ORDER BY id DESC LIMIT 1`),
    title: db.prepare(`SELECT json_extract(args, '$.title') AS title FROM calls WHERE lane = ? AND ${R} AND tool IN ('run_start', 'run_go') AND json_extract(args, '$.title') IS NOT NULL ORDER BY id DESC LIMIT 1`),
    lastRunnerRow: db.prepare(`SELECT id, tool FROM calls WHERE lane = ? AND ${R} ORDER BY id DESC LIMIT 1`),
    last: db.prepare('SELECT * FROM calls WHERE lane = ? ORDER BY id DESC LIMIT 1'),
    maxId: db.prepare('SELECT max(id) AS id FROM calls'),
    lane: db.prepare('SELECT id FROM calls WHERE lane = ? ORDER BY id'),
    laneRows: db.prepare('SELECT id, lane, via, tool, time, ms, status, args, result FROM calls WHERE lane = ? ORDER BY id'),
    mintCall: db.prepare("SELECT id FROM calls WHERE lane = ? AND tool = 'token_mint' AND status < 400 AND json_extract(args, '$.lane') = ? ORDER BY id LIMIT 1"),
    after: db.prepare('SELECT id FROM calls WHERE lane = ? AND id > ? ORDER BY id LIMIT ?'),
    doorRows: db.prepare(`SELECT id, args, status, refusal FROM calls WHERE lane = ? AND tool = ? AND via <> 'runner' AND id > ? ORDER BY id`),
    records: db.prepare('SELECT record, kind, change FROM call_records WHERE call = ? ORDER BY record'),
    exports: db.prepare("SELECT r.record FROM call_records r JOIN calls c ON c.id = r.call WHERE c.lane = ? AND r.kind = 'export' AND r.change = 'created' ORDER BY c.id"),
    steps: db.prepare(`SELECT count(*) AS n FROM calls WHERE lane = ? AND ${R} AND substr(tool, 1, 4) <> 'run_'`),
    stepsMs: db.prepare(`SELECT COALESCE(SUM(ms), 0) AS ms FROM calls WHERE lane = ? AND ${R} AND substr(tool, 1, 4) <> 'run_'`),
    makeTimes: db.prepare(`SELECT json_extract(args, '$.phase_ms') AS ms FROM calls WHERE tool = 'run_end' AND ${R}
      AND json_extract(args, '$.phase') = 'make' AND json_extract(args, '$.status') IN ('done', 'choose') ORDER BY id DESC LIMIT 20`),
    // The newest runs that ended, whatever their program said of the cost.
    ends: db.prepare(`SELECT lane, json_extract(args, '$.mode') AS mode FROM calls WHERE tool = 'run_end' AND ${R} ORDER BY id DESC LIMIT 1000`),
    open: db.prepare(`SELECT s.lane FROM calls s WHERE s.tool = 'run_start' AND s.${R}
      AND NOT EXISTS (SELECT 1 FROM calls e WHERE e.lane = s.lane AND e.tool = 'run_end' AND e.${R})`),
    choosing: db.prepare(`SELECT e.lane FROM calls e WHERE e.tool = 'run_end' AND e.${R} AND json_extract(e.args, '$.status') = 'choose'
      AND NOT EXISTS (SELECT 1 FROM calls p WHERE p.lane = e.lane AND p.tool = 'run_pick' AND p.${R}) ORDER BY e.id`),
    event: db.prepare('SELECT id, kind, payload FROM events WHERE id = ?'),
    maxRun: db.prepare(`SELECT max(CAST(substr(lane, 5) AS INTEGER)) AS n FROM calls WHERE tool = 'run_start' AND ${R}`),
    notMade: db.prepare(`SELECT lane FROM calls WHERE tool IN ('run_end', 'run_pick') AND ${R} AND json_extract(args, '$.project') = ?
      AND json_extract(args, '$.version') = ? AND json_extract(args, '$.guides_not_made') = 1 ORDER BY id DESC LIMIT 1`),
  };
  const json = (s) => (s === null || s === undefined ? null : JSON.parse(s));
  const argsOf = (row) => json(row?.args) ?? {};
  const lineOf = (c) => (c.via === 'runner' ? c.result?.line ?? null : lineFor(c.tool, c.args, { status: c.status }));
  const limitOf = (phase) => (phase === 'make' ? limitsS.agent : limitsS[phase]);
  const getAsset = (project) => (id) => (store.inProject(project, id) ? store.getAsset(id) : null);
  const runOf = (start) => { const a = argsOf(start); return { id: start.lane, project: start.project, seq: 0, team: a.team ?? null, name: a.agent?.name ?? null }; };

  store.activity.addRunning?.(() => [...live.values()].flatMap((run) => [...run.uses.values()].map((u) => ({
    lane: run.id, tool: useName(u.name), line: lineFor(useName(u.name), door.guard(u.input)), since: u.started, project: run.project,
    ...(run.team ? { team: run.team.id, agent: run.name ?? null } : {}),
  }))));

  function note(run, tool, args, { key: rowKey = `${run.id}:${run.phase ?? 'run'}:${++run.seq}`, status = 200, refusal = null, ms = 0, cls = 'D', model: m = null, kind, extra = {} } = {}) {
    const kept = door.guard(args);
    const line = lineFor(tool, kept, { status, kind });
    try {
      run.lastId = store.activity.external({
        key: rowKey, time: new Date().toISOString(), lane: run.id, via: 'runner', tool, project: run.project, args: kept,
        result: { line, run: run.id, ...(run.team ? { team: run.team.id, agent: run.name ?? null } : {}), ...(run.phase ? { phase: run.phase } : {}), ...extra },
        status, refusal, ms, model: m, client: run.client ?? null, cls,
      });
    } catch (e) { log(`runner: activity log: ${e.message}`); }
    return line;
  }

  function revoke(run) {
    if (run.revoked || !run.token) return;
    run.revoked = true;
    try { store.revokeTokens(DAEMON, { token: run.token }); } catch (e) { log(`runner: revoke ${run.id}: ${e.message}`); }
  }
  function forget(run) {
    try { fs.rmSync(run.config, { force: true }); } catch { /* gone */ }
    try { fs.rmdirSync(run.dir); } catch { /* not empty, or gone */ }
  }

  function kill(run, why) {
    if (run.ending || run.finished) return;
    run.ending = why;
    revoke(run);
    const pid = run.child?.pid;
    if (!pid) return;
    const signal = (sig) => { try { process.kill(-pid, sig); } catch { try { run.child.kill(sig); } catch { /* gone */ } } };
    signal('SIGTERM');
    run.killTimer = setTimeout(() => signal('SIGKILL'), 3000);
    run.killTimer.unref?.();
  }

  const { onLine } = createStreamHandler({ store, door, q, note, kill, log, MODES, PHASES, getAsset });

  function clipOf(run, uri) {
    const range = rangeUrisIn(uri)[0];
    if (!range) return null;
    try {
      const s = parseSubject(range.uri, { project: run.project, getAsset: getAsset(run.project) }, 'clip');
      return s.about?.in ? s.subject : null;
    } catch { return null; }
  }

  // Validate and normalize a suggested owner act from an answer so the board can offer it as a chip.
  // Enforces project boundary, known op whitelist, valid targets inside run.project, and path scrubbing.
  function suggestOf(run, raw) {
    if (!raw || typeof raw !== 'object') return null;
    const bodyIn = raw.body && typeof raw.body === 'object' && !Array.isArray(raw.body) ? raw.body : null;
    const op = typeof (bodyIn?.op ?? raw.op) === 'string' ? String(bodyIn?.op ?? raw.op).trim() : '';
    if (!SUGGEST_OPS.has(op)) return null;
    if (bodyIn?.project !== undefined && bodyIn.project !== null && bodyIn.project !== run.project) return null;

    const cleanStr = (v, max = 300) => {
      if (typeof v !== 'string') return null;
      const t = door.scrub(v).replace(/\s+/g, ' ').trim();
      return t ? cap(t, max) : null;
    };
    const project = run.project;
    const target = {};
    const body = { op, project };

    const checkBranchId = (v) => {
      if (typeof v !== 'string' || !/^b\d{1,12}$/.test(v)) return null;
      const br = store.getBranch(v);
      return br && br.project === project ? br : null;
    };
    const checkSceneRef = (v) => {
      if (typeof v !== 'string' || !v.trim()) return null;
      const s = store.sceneFor(project, v.trim());
      return s?.id ? s : null;
    };
    const checkAssetId = (v) => (typeof v === 'string' && /^a[0-9a-f]{16}$/.test(v) && store.inProject(project, v) ? v : null);
    const checkRunId = (v) => {
      if (typeof v !== 'string' || !RUN_ID.test(v)) return null;
      const sr = q.start.get(v);
      return sr && sr.project === project ? sr : null;
    };

    if (op === 'story_pick') {
      const choice = typeof bodyIn?.choice === 'string' ? bodyIn.choice.trim() : '';
      const option = typeof bodyIn?.option === 'string' ? bodyIn.option.trim() : '';
      if (!choice || !option) return null;
      if (/^d\d{1,12}$/.test(choice)) {
        const d = store.getDecision(choice);
        if (!d || d.project !== project) return null;
        if (!d.options.some((o) => o.id === option)) return null;
        if (d.scene) target.scene = d.scene;
      } else if (choice.startsWith('versions:')) {
        const sc = checkSceneRef(choice.slice('versions:'.length));
        const br = checkBranchId(option);
        if (!sc || !br || br.scene !== sc.id) return null;
        target.scene = sc.id;
        target.branch = br.id;
      } else {
        return null;
      }
      target.choice = choice;
      target.option = option;
      body.choice = choice;
      body.option = option;
      const text = cleanStr(bodyIn?.text, 500);
      if (text) body.text = text;
    } else if (['hold_answer', 'hold_lift', 'hold_decline'].includes(op)) {
      const br = checkBranchId(bodyIn?.branch);
      if (!br) return null;
      target.branch = br.id;
      if (br.scene) target.scene = br.scene;
      body.branch = br.id;
      if (op === 'hold_answer') {
        const opt = typeof bodyIn?.option === 'string' && bodyIn.option.trim() ? bodyIn.option.trim() : null;
        const text = cleanStr(bodyIn?.text, 500);
        if (!opt && !text) return null;
        if (opt) { target.option = opt; body.option = opt; }
        if (text) body.text = text;
      } else {
        const text = cleanStr(bodyIn?.text, 500);
        if (text) body.text = text;
      }
    } else if (op === 'version') {
      const sc = checkSceneRef(bodyIn?.scene);
      if (!sc || sc.id === 'film') return null;
      target.scene = sc.id;
      body.scene = sc.id;
      if (bodyIn?.parent !== undefined) {
        const par = checkBranchId(bodyIn.parent);
        if (!par) return null;
        target.branch = par.id;
        body.parent = par.id;
      }
      const label = cleanStr(bodyIn?.label, 120);
      const direction = cleanStr(bodyIn?.direction, 300);
      if (label) body.label = label;
      if (direction) body.direction = direction;
      if (typeof bodyIn?.state === 'string' && ['not built', 'building', 'done'].includes(bodyIn.state)) body.state = bodyIn.state;
      if (typeof bodyIn?.planned_s === 'number' && Number.isFinite(bodyIn.planned_s) && bodyIn.planned_s > 0) body.planned_s = bodyIn.planned_s;
    } else if (op === 'note') {
      const seq = checkAssetId(bodyIn?.sequence);
      const t = typeof bodyIn?.t === 'number' && Number.isFinite(bodyIn.t) && bodyIn.t >= 0 ? bodyIn.t : null;
      const text = cleanStr(bodyIn?.text, 500);
      if (!seq || t === null || !text) return null;
      target.sequence = seq;
      target.t = t;
      body.sequence = seq;
      body.t = t;
      body.text = text;
    } else if (op === 'tag' || op === 'untag') {
      const aid = checkAssetId(bodyIn?.asset);
      const tag = cleanStr(bodyIn?.tag, 64);
      if (!aid || !tag) return null;
      target.asset = aid;
      target.tag = tag;
      body.asset = aid;
      body.tag = tag;
    } else if (op === 'scene') {
      const action = typeof bodyIn?.action === 'string' ? bodyIn.action.trim() : '';
      if (!['add', 'rename', 'divide', 'merge', 'order', 'planned_after'].includes(action)) return null;
      body.action = action;
      if (bodyIn?.scene !== undefined) {
        const sc = checkSceneRef(bodyIn.scene);
        if (!sc) return null;
        target.scene = sc.id;
        body.scene = sc.id;
      }
      const name = cleanStr(bodyIn?.name, 120);
      if (name) body.name = name;
      if (typeof bodyIn?.planned_after === 'string') body.planned_after = bodyIn.planned_after;
    } else if (op === 'precedent') {
      const kind = typeof bodyIn?.kind === 'string' ? bodyIn.kind.trim() : '';
      if (!['note', 'rule', 'rejection', 'ask'].includes(kind)) return null;
      const text = cleanStr(bodyIn?.text, 500);
      if (!text) return null;
      body.kind = kind;
      body.text = text;
      if (bodyIn?.scene !== undefined) {
        const sc = checkSceneRef(bodyIn.scene);
        if (!sc) return null;
        target.scene = sc.id;
        body.scene = sc.id;
      }
    } else if (op === 'project_title') {
      const title = cleanStr(bodyIn?.title, 120);
      if (!title) return null;
      body.title = title;
    } else if (op === 'project_premise') {
      const premise = cleanStr(bodyIn?.premise, 400);
      if (!premise) return null;
      body.premise = premise;
    } else if (op === 'reveal') {
      const choice = typeof bodyIn?.choice === 'string' ? bodyIn.choice.trim() : '';
      if (!choice) return null;
      if (/^d\d{1,12}$/.test(choice)) {
        const d = store.getDecision(choice);
        if (!d || d.project !== project) return null;
        if (d.scene) target.scene = d.scene;
      } else if (choice.startsWith('versions:')) {
        const sc = checkSceneRef(choice.slice('versions:'.length));
        if (!sc) return null;
        target.scene = sc.id;
      } else if (choice.startsWith('run:')) {
        if (!checkRunId(choice.slice('run:'.length))) return null;
      } else {
        return null;
      }
      target.choice = choice;
      body.choice = choice;
    } else if (op === 'allow') {
      const ruling = typeof bodyIn?.ruling === 'string' && /^t\d{1,12}$/.test(bodyIn.ruling) ? bodyIn.ruling : null;
      const p = ruling ? store.getPrecedent(ruling) : null;
      if (!p || p.project !== project) return null;
      target.ruling = ruling;
      body.ruling = ruling;
      if (bodyIn?.for === 'good') body.for = 'good';
      else if (bodyIn?.run) {
        if (!checkRunId(bodyIn.run)) return null;
        target.run = bodyIn.run;
        body.run = bodyIn.run;
      } else return null;
    } else if (op === 'run') {
      const mode = bodyIn?.mode === 'ask' ? 'ask' : 'agent';
      const text = cleanStr(bodyIn?.text, 1000);
      if (!text) return null;
      body.mode = mode;
      body.text = text;
      if (bodyIn?.scene !== undefined) {
        const sc = checkSceneRef(bodyIn.scene);
        if (!sc || sc.id === 'film') return null;
        target.scene = sc.id;
        body.scene = sc.id;
      }
      const rawVer = bodyIn?.branch ?? bodyIn?.version;
      if (rawVer !== undefined) {
        const br = checkBranchId(rawVer);
        if (!br) return null;
        target.branch = br.id;
        target.version = br.id;
        if (!target.scene && br.scene && br.scene !== 'film') { target.scene = br.scene; body.scene = br.scene; }
        body.branch = br.id;
      }
    } else if (op === 'run_go' || op === 'run_decline' || op === 'run_pick') {
      const sr = checkRunId(bodyIn?.run);
      if (!sr) return null;
      target.run = sr.lane;
      body.run = sr.lane;
      if (op === 'run_pick') {
        const ver = typeof bodyIn?.version === 'string' && /^x\d{1,12}$/.test(bodyIn.version) ? bodyIn.version : null;
        const ex = ver ? store.getExport(ver) : null;
        if (!ex || ex.project !== project) return null;
        target.version = ex.id;
        body.version = ex.id;
      }
    }

    const defaultLabel = () => {
      if (op === 'story_pick') return `Pick ${target.option}`;
      if (op === 'hold_lift') return `Lift hold on ${target.branch}`;
      if (op === 'hold_decline') return `Decline ${target.branch}`;
      if (op === 'hold_answer') return `Answer hold on ${target.branch}`;
      if (op === 'version') return `Plan version on ${target.scene}`;
      if (op === 'run') return `Run agent${target.scene ? ` on ${target.scene}` : ''}`;
      if (op === 'note') return `Add note at ${target.t} s`;
      if (op === 'tag') return `Tag ${target.tag}`;
      if (op === 'untag') return `Remove tag ${target.tag}`;
      if (op === 'reveal') return `Reveal ${target.choice}`;
      if (op === 'run_go') return `Start ${target.run}`;
      if (op === 'run_decline') return `Decline ${target.run}`;
      if (op === 'run_pick') return `Pick ${target.version}`;
      return op.replace(/_/g, ' ');
    };
    const label = cleanStr(raw.label ?? bodyIn?.label, 100) ?? defaultLabel();
    return { op, label, target, body };
  }

  function estimate() {
    const ms = q.makeTimes.all().map((r) => r.ms).filter((x) => typeof x === 'number' && x > 0).sort((a, b) => a - b);
    if (!ms.length) return `It takes at most ${Math.max(1, Math.ceil(limitsS.agent / 60))} min.`;
    return `It usually takes about ${Math.max(1, Math.round(ms[Math.floor(ms.length / 2)] / 60000))} min.`;
  }

  function touched(lane) {
    const media = new Map();
    const records = new Map();
    for (const { id } of q.lane.all(lane)) {
      const c = store.activity.get(id);
      if (c.via !== 'runner' || c.tool.startsWith('run_')) continue;
      for (const m of c.result?.media ?? []) media.set(mediaKey(m), m);
      for (const r of c.result?.records ?? []) records.set(`${r.record}|${r.change}`, r);
    }
    return {
      media: [...media.values()].slice(0, TOUCHED_MAX), records: [...records.values()].slice(0, TOUCHED_MAX),
      ...(media.size > TOUCHED_MAX || records.size > TOUCHED_MAX ? { touched: { media: media.size, records: records.size } } : {}),
    };
  }

  const guiding = new AbortController();
  async function guideOf(run, version, made) {
    try {
      const guide = await guideForVersion(store, { project: run.project, version, run: run.id, made, ms: limitsS.guide * 1000, signal: guiding.signal });
      return guide ? { guide } : {};
    } catch (e) { log(`run ${run.id}: no guide for ${version}: ${e.message}`); return { guides_not_made: 1 }; }
  }
  const tried = new Map();
  async function guideAgain(project, version) {
    const row = q.notMade.get(project, version);
    if (!row || performance.now() - (tried.get(version) ?? -Infinity) < limitsS.again * 1000) return;
    tried.set(version, performance.now());
    await guideOf({ id: row.lane, project }, version, store.listExports(project).filter((x) => x.author === row.lane).map((x) => x.id));
  }

  // What the run has cost, its plan and this phase, or null when the program did not say it of both.
  // A program says first that it has begun, before it asks its model anything: one that was stopped, or
  // fell over, before its first word has cost nothing.
  const costOfPhase = (run) => run.result?.cost ?? (run.heard ? null : 0);
  const spentOf = (run) => (typeof costOfPhase(run) === 'number' && run.spentKnown ? roundUsd(run.spentUsd + costOfPhase(run)) : null);

  async function finish(run, { code = null, signal = null } = {}) {
    if (run.finished) return;
    run.finished = true;
    clearTimeout(run.timer);
    clearTimeout(run.killTimer);
    const text = run.result?.text?.trim() ? door.scrub(run.result.text.trim()) : null;
    const left = run.pending.join('\n\n').trim();
    const leftParent = run.pendingParent ?? null;
    run.pending = [];
    run.pendingBytes = 0;
    run.pendingParent = null;
    if (left && door.scrub(left) !== text) note(run, 'run_intent', { run: run.id, project: run.project, intent: door.scrub(left) }, { cls: 'P', extra: leftParent ? { parent_use: leftParent } : {} });
    revoke(run);
    forget(run);
    let status = null;
    let reason = null;
    if (['stopped', 'timeout', 'interrupted'].includes(run.ending)) status = run.ending;
    else if (run.ending === 'asks') { status = 'incomplete'; reason = 'standing-noes'; }
    else if (run.result && !run.result.ok && (run.ending === 'cost' || run.result.subtype === 'error_max_budget_usd')) { status = 'incomplete'; reason = 'cost'; }
    else if (['tools', 'mcp', 'provider', 'stdout', 'uses'].includes(run.ending)) { status = 'failed'; reason = run.ending; }
    else if (run.spawnError) { status = 'failed'; reason = 'spawn'; }
    else if (run.result && !run.result.ok) { status = 'failed'; reason = run.result.subtype ?? 'error'; }
    else if (!run.result) { status = 'failed'; reason = signal ? 'signal' : 'exit'; }
    const phaseMs = Math.max(0, Date.now() - run.started);
    if (!status && run.phase === 'plan') {
      const plan = planOf(text);
      if (plan.length) {
        const rulings = door.rulings.inPlan(run.project, text);
        const startAfterS = run.managedAutoGo ? 0 : (store.settingsOf(run.project)['run.start_after_s'] ?? 0);
        const startsAt = startAfterS > 0 && !stopping ? new Date(Date.now() + startAfterS * 1000).toISOString() : null;
        const line = note(run, 'run_plan', { run: run.id, project: run.project, plan, versions: versionsOf(text), estimate: estimate(), rulings: rulings.list, rulings_more: rulings.more, text, models: run.models, turns: run.result?.turns ?? null, cost_usd: run.result?.cost ?? null, agent_ms: run.result?.ms ?? null, ...(startsAt ? { starts_at: startsAt } : {}) }, { cls: 'P', ms: phaseMs, model: run.agentModel });
        log(`run ${run.id} planned: ${line}`);
        live.delete(run.id);
        try { onLiveChange(); } catch { /* ignore */ }
        if (startsAt) scheduleAutoStart(run.id, run.project, startAfterS * 1000, startsAt);
        run.resolve({ run: run.id, status: 'planned', line });
        return;
      }
    }
    if (text && run.phase === 'plan') note(run, 'run_intent', { run: run.id, project: run.project, intent: text }, { cls: 'P' });
    const reply = text && run.phase !== 'plan' ? parseReply(text) : null;
    if (reply) {
      const clip = clipOf(run, reply.clip ?? text);
      const suggest = reply.suggest ? suggestOf(run, reply.suggest) : null;
      const answerModel = run.models.at(-1) ?? run.agentModel ?? run.requestedModel ?? null;
      note(run, 'run_answer', {
        run: run.id, project: run.project, mode: run.mode, phase: run.phase, answer: text,
        ...(answerModel ? { model: answerModel } : {}),
        reply: {
          line: reply.line, direction: reply.direction ?? null,
          why: reply.why ?? (run.mode === 'ask' && reply.rest.length ? cap(reply.rest.join(' '), 1000) : null),
          options: reply.options,
          ...(answerModel ? { model: answerModel } : {}),
          ...(suggest ? { suggest } : {}),
        },
        clip,
        ...(suggest ? { suggest } : {}),
      }, { cls: 'P', model: answerModel });
    }
    const exports = run.phase === 'make' ? q.exports.all(run.id).map((r) => r.record) : [];
    let options = [];
    if (!status && run.phase === 'make' && reply?.options.length === 2 && exports.length >= 2) {
      const named = exports.map((id) => ({ id, name: store.getExport(id)?.name ?? '' }));
      const free = [...named];
      options = reply.options.map((o) => {
        const i = free.findIndex((x) => x.name.trim().toLowerCase() === o.label.trim().toLowerCase());
        const x = i >= 0 ? free.splice(i, 1)[0] : null;
        return { key: o.key, label: o.label, direction: o.direction ?? null, version: x?.id ?? null };
      });
      for (const o of options) if (!o.version) o.version = free.shift()?.id ?? null;
      if (options.some((o) => !o.version)) options = [];
    }
    if (!status) {
      if (run.mode === 'ask') status = reply?.line ? 'done' : 'incomplete';
      else if (run.phase === 'plan') status = 'incomplete';
      else status = options.length === 2 ? 'choose' : exports.length ? 'done' : 'incomplete';
    }
    const tally = run.phase === 'make' ? door.rulings.tally(run.id) : null;
    const counted = status === 'done' && tally?.versions > 0 ? { written: exports.length, allowed: run.exports ?? exports.length, refused: tally.versions } : null;
    if (counted) { status = 'incomplete'; reason = 'versions'; }
    // Critic stage: when enabled on the project (setting run.critic) or on the run (critic: true),
    // check every exported version against craft checks and measured references before surfacing it.
    let criticReport = null;
    const useCritic = run.phase === 'make' && exports.length > 0 && ['done', 'choose'].includes(status)
      && (run.critic === true || store.settingsOf(run.project)['run.critic'] === true);
    if (useCritic) {
      const reviews = [];
      const heldVersions = [];
      const passedVersions = [];
      for (const expId of exports) {
        try {
          const rev = reviewVersion(store, run.project, expId);
          reviews.push(rev);
          if (rev.verdict === 'hold') heldVersions.push(expId);
          else passedVersions.push(expId);
        } catch {
          passedVersions.push(expId);
        }
      }
      const allHeld = heldVersions.length > 0 && heldVersions.length === exports.length;
      const verdict = heldVersions.length > 0 ? 'hold' : 'pass';
      const criticReason = reviews.find((r) => r.verdict === 'hold')?.reason ?? null;
      criticReport = { verdict, held_versions: heldVersions, passed_versions: passedVersions, reason: criticReason, reviews };
      note(run, 'run_critic', {
        run: run.id, project: run.project, verdict, held_versions: heldVersions, passed_versions: passedVersions,
        reason: criticReason, reviews: reviews.map((r) => ({ version: r.version, verdict: r.verdict, blocking: r.blocking, advisory: r.advisory, reason: r.reason, findings: r.findings })),
      }, { cls: 'D' });
      if (allHeld) {
        status = 'held';
        reason = 'critic';
      }
    }
    const asked = reason === 'standing-noes' ? { rulings: tally?.rulings ?? [], refused: tally?.noes ?? 0 } : null;
    const stderr = status === 'failed' && run.stderr ? redactText(door.scrub(run.stderr.slice(-STDERR_KEEP))) : undefined;
    const t = touched(run.id);
    const version = status === 'choose' ? null : exports.at(-1) ?? null;
    const steps = q.steps.get(run.id).n;
    const guided = !!version && ['done', 'incomplete'].includes(status);
    if (guided) run.guiding = performance.now();
    let guide = {};
    if (guided && status === 'done') guide = await guideOf(run, version, exports);
    else if (guided) {
      const each = [];
      for (const x of exports) each.push({ version: x, ...(await guideOf(run, x, exports)) });
      const last = each.at(-1);
      guide = { ...(last.guide ? { guide: last.guide } : {}), ...(each.some((g) => g.guides_not_made) ? { guides_not_made: each.filter((g) => g.guides_not_made).length } : {}), ...(each.length > 1 ? { guides: each } : {}) };
    }
    const line = note(run, 'run_end', {
      run: run.id, project: run.project, mode: run.mode, phase: run.phase, status, ...(reason ? { reason } : {}), ...counted, ...asked,
      ...(criticReport ? { critic_held: status === 'held', ...(criticReport.reason ? { critic_reason: criticReport.reason } : {}), critic: { verdict: criticReport.verdict, held_versions: criticReport.held_versions, passed_versions: criticReport.passed_versions, reason: criticReport.reason } } : {}),
      version, exports, ...guide, ...(options.length ? { options } : {}), steps, phase_steps: run.steps,
      ...t,
      exit: code, signal, limit_s: run.limitS, turns: run.result?.turns ?? null, cost_usd: costOfPhase(run), spent_usd: spentOf(run), ...(run.spentKnown ? {} : { plan_counts_usd: run.spentUsd }), limit_usd: run.limitUsd, agent_ms: run.result?.ms ?? null, phase_ms: phaseMs,
      denials: run.result?.denials ?? null, unanswered: run.uses.size, garbled: run.garbled, models: run.models, ...(stderr ? { stderr } : {}),
    }, { key: `${run.id}:end`, ms: phaseMs });
    log(`run ${run.id} ${status}: ${line}`);
    live.delete(run.id);
    try { onLiveChange(); } catch { /* ignore */ }
    run.resolve({ run: run.id, status, line });
  }

  // Pending auto-start timers for waiting plans when run.start_after_s > 0.
  const autoStarts = new Map();
  let stopping = false;
  function clearAutoStart(id) {
    const cur = autoStarts.get(id);
    if (cur) { clearTimeout(cur.timer); autoStarts.delete(id); }
  }
  function scheduleAutoStart(id, project, delayMs, starts_at) {
    clearAutoStart(id);
    if (stopping) return;
    const timer = setTimeout(() => {
      autoStarts.delete(id);
      if (stopping) return;
      try {
        if ((store.settingsOf(project)['run.start_after_s'] ?? 0) <= 0) return;
        const s = stateOf(id);
        if (s.status !== 'planned' || s.held) return;
        if (live.size >= maxRuns) {
          const retryAt = new Date(Date.now() + 500).toISOString();
          scheduleAutoStart(id, project, 500, retryAt);
          return;
        }
        autoGo(id);
      } catch (e) {
        log(`run ${id} auto-start skipped: ${e.message}`);
      }
    }, delayMs);
    timer.unref?.();
    autoStarts.set(id, { timer, starts_at });
  }

  function recover() {
    const nowMs = Date.now();
    for (const { lane } of q.open.all()) {
      const lastTool = q.lastRunnerRow.get(lane)?.tool;
      if (lastTool === 'run_hold') continue;
      if (lastTool === 'run_plan') {
        const start = q.start.get(lane);
        const sa = argsOf(start);
        const planRow = q.newest.get(lane, 'run_plan');
        const pa = argsOf(planRow);
        const startsAt = typeof pa.starts_at === 'string' ? pa.starts_at : null;
        const at = startsAt ? Date.parse(startsAt) : NaN;
        if (!sa.batch_id && (store.settingsOf(start.project)['run.start_after_s'] ?? 0) > 0 && Number.isFinite(at) && at > nowMs) {
          scheduleAutoStart(lane, start.project, at - nowMs, startsAt);
        }
        continue;
      }
      const start = q.start.get(lane);
      const a = argsOf(start);
      try { store.revokeTokens(DAEMON, { lane }); } catch (e) { log(`runner: revoke ${lane}: ${e.message}`); }
      const t = touched(lane);
      note(runOf(start), 'run_end', {
        run: lane, project: start.project, mode: a.mode, status: 'interrupted', version: q.exports.all(lane).at(-1)?.record ?? null, steps: q.steps.get(lane).n,
        ...t,
      }, { key: `${lane}:end` });
    }
    if (fs.existsSync(runsDir)) {
      for (const d of fs.readdirSync(runsDir)) {
        if (!RUN_ID.test(d)) continue;
        forget({ dir: path.join(runsDir, d), config: path.join(runsDir, d, 'mcp.json') });
      }
    }
  }
  recover();

  const activeProf = () => activeProfile(keyDir, { override: profile });
  const claudeConfigNow = () => activeProf()?.claude_config_dir ?? claudeConfigDir ?? null;
  const commandNow = () => {
    const base = agentCommand(agent);
    const profAgent = activeProf()?.agent;
    return profAgent ? [profAgent] : base;
  };
  const childEnv = () => buildChildEnv({ envKeep, claudeConfigDir: claudeConfigNow() });
  const providerFor = (project) => inspectRouteProvider({ store, project, envKeep, managedSettings, claudeConfigDir: claudeConfigNow() });

  function check(body) {
    const b = body && typeof body === 'object' && !Array.isArray(body) ? body : {};
    if (!Object.hasOwn(MODES, b.mode)) throw new Refusal({ field: 'mode', fix: 'mode is "ask" (an answer; nothing changes) or "agent" (the change, as a new timeline version).' });
    checkProjectId(b.project);
    store.needProject(b.project);
    if (!isStr(b.text) || b.text.length > TEXT_MAX) throw new Refusal({ field: 'text', fix: `text is the request in your own words, up to ${TEXT_MAX} characters.` });
    let range = null;
    if (b.range !== undefined && b.range !== null) {
      const s = parseSubject(b.range, { project: b.project, getAsset: getAsset(b.project) }, 'range');
      if (!s.about) throw new Refusal({ field: 'range', fix: 'range is an asset or a range of one: "cut0://range/<asset>/<in>-<out>" or {"asset", "in", "out"}.' });
      range = s.subject;
    }
    if (b.model !== undefined && !(typeof b.model === 'string' && MODEL.test(b.model))) throw new Refusal({ field: 'model', fix: 'model is a model name or alias, e.g. "sonnet".' });
    let team = null;
    if (b.team !== undefined && b.team !== null) {
      if (typeof b.team !== 'string' || !TEAM_ID.test(b.team)) throw new Refusal({ field: 'team', fix: 'team is the id of the team a run of this request is in, e.g. "team-3".' });
      const first = q.teamFirst.get(b.team);
      if (!first) throw new Refusal({ field: 'team', fix: `no team ${b.team}.` }, 404);
      if (first.project !== b.project) throw new Refusal({ field: 'team', fix: `${b.team} works in project ${first.project}.` });
      team = argsOf(first).team;
    }
    const text = door.scrub(b.text);
    let targetLane = null;
    let laneWorkScene = null;
    let laneWorkThread = null;
    let laneRoleName = null;
    if (b.lane !== undefined && b.lane !== null) {
      targetLane = checkTargetLane(b.lane, 'lane');
      const lw = store.activeWorkOf?.(targetLane) ?? store.workOf?.(targetLane);
      if (lw && lw.project === b.project) {
        if (lw.scene) laneWorkScene = lw.scene;
        else if (lw.thread) laneWorkThread = lw.thread;
      }
      const lr = store.roleOfLane?.(targetLane);
      if (lr?.name) laneRoleName = lr.name;
    }
    let role = null;
    if (b.role !== undefined && b.role !== null) {
      role = checkRole(b.role);
      if (door.scrub(role) !== role) throw new Refusal({ field: 'role', fix: 'role is the job in plain words, never a file path or a media file\'s name.' });
    } else if (laneRoleName && door.scrub(laneRoleName) === laneRoleName) {
      role = laneRoleName;
    }
    let askThread = null;
    let history = [];
    let inheritedScene = null;
    let inheritedVersion = null;
    let storyThreadArg = b.thread;
    if (b.mode === 'ask' && b.thread !== undefined && b.thread !== null) {
      if (typeof b.thread !== 'string' || !b.thread.trim()) {
        throw new Refusal({ field: 'thread', fix: 'thread is a story thread id ("th12") or an Ask thread id (e.g. "ask-3").' });
      }
      const trimmedThread = b.thread.trim();
      if (!THREAD_ID.test(trimmedThread)) {
        if (!ASK_THREAD_ID.test(trimmedThread)) {
          throw new Refusal({ field: 'thread', fix: 'thread is an Ask thread id of up to 64 letters, digits, dots, colons, dashes, or underscores.' });
        }
        askThread = trimmedThread;
        storyThreadArg = undefined;
        const priorStarts = q.startsOfAskThread.all(askThread);
        for (const ps of priorStarts) {
          if (ps.project !== b.project) {
            throw new Refusal({ field: 'thread', fix: `thread ${askThread} belongs to project ${ps.project}, not ${b.project}.` }, 403);
          }
          const pa = argsOf(ps);
          if (!inheritedScene && pa.work?.scene) inheritedScene = pa.work.scene;
          if (!inheritedVersion && (pa.version || pa.branch)) inheritedVersion = pa.version ?? pa.branch;
          const ansRow = q.newest.get(ps.lane, 'run_answer');
          const aa = ansRow ? argsOf(ansRow) : null;
          if (pa.request) {
            history.push({
              run: ps.lane,
              time: ps.time,
              request: door.scrub(String(pa.request)),
              reply_line: aa?.reply?.line ? door.scrub(String(aa.reply.line)) : null,
              why: aa?.reply?.why ? door.scrub(String(aa.reply.why)) : null,
              answer: aa?.answer ? door.scrub(String(aa.answer)) : null,
            });
          }
        }
        if (history.length > HISTORY_TURNS_MAX) history = history.slice(-HISTORY_TURNS_MAX);
      }
    }

    let branch = null;
    let versionAnchor = null;
    if (b.branch !== undefined && b.branch !== null && b.version !== undefined && b.version !== null && b.branch !== b.version) {
      throw new Refusal({ field: 'version', fix: 'give branch or version, not two different ids.' });
    }
    const rawBranch = b.branch ?? b.version ?? inheritedVersion ?? null;
    if (rawBranch !== null) {
      const explicitBranch = b.branch !== undefined && b.branch !== null;
      const explicitVersion = b.version !== undefined && b.version !== null;
      const field = explicitBranch ? 'branch' : 'version';
      if (typeof rawBranch !== 'string' || (explicitBranch ? !/^b\d+$/.test(rawBranch) : !VERSION_REF_ID.test(rawBranch))) {
        throw new Refusal({ field, fix: explicitBranch ? 'branch is a version branch id like "b12".' : 'version is a version id like "b12" or export id "x4".' });
      }
      if (rawBranch.startsWith('b')) {
        const br = store.getBranch(rawBranch);
        if (!br || br.project !== b.project) {
          if (explicitBranch || explicitVersion) throw new Refusal({ field, fix: `no version ${rawBranch} in project ${b.project}.` }, 404);
        } else {
          branch = { id: br.id, scene: br.scene, label: br.label ?? null, direction: br.direction ?? null };
          versionAnchor = { id: br.id, kind: 'branch', scene: br.scene, name: br.label ?? null };
        }
      } else {
        const ex = store.getExport(rawBranch);
        if (!ex || ex.project !== b.project) {
          if (explicitVersion) throw new Refusal({ field, fix: `no version ${rawBranch} in project ${b.project}.` }, 404);
        } else {
          const exBranch = ex.branch ? store.getBranch(ex.branch) : null;
          const exScene = ex.scene ?? exBranch?.scene ?? null;
          versionAnchor = { id: ex.id, kind: 'export', scene: exScene, name: ex.name ?? null };
        }
      }
    }
    const anchorScene = branch?.scene ?? versionAnchor?.scene ?? inheritedScene ?? laneWorkScene ?? null;
    const effectiveThread = storyThreadArg !== undefined && storyThreadArg !== null
      ? storyThreadArg
      : (!b.scene && !anchorScene ? laneWorkThread ?? undefined : undefined);
    const sceneArg = b.scene !== undefined && b.scene !== null
      ? b.scene
      : (anchorScene && !effectiveThread && anchorScene !== 'film' ? anchorScene : undefined);
    const work = workFor(store, b.project, { scene: sceneArg, thread: effectiveThread });
    if (branch && work?.scene && branch.scene && work.scene !== branch.scene) {
      throw new Refusal({ field: 'scene', fix: `version ${branch.id} belongs to scene ${branch.scene}, not ${work.scene}.` });
    }
    if (b.critic !== undefined && typeof b.critic !== 'boolean') {
      throw new Refusal({ field: 'critic', fix: 'critic is true or false (whether the critic stage checks exported versions before showing them to the owner).' });
    }
    return {
      mode: b.mode, project: b.project, text, withheld: text !== b.text, range, model: b.model ?? model, explicitModel: b.model ?? null,
      limitUsd: costLimit(store.settingsOf(b.project), { run: checkRunLimit(b.cost_max_usd) }), ownLimit: b.cost_max_usd ?? null,
      team, role, targetLane, work, branch, versionAnchor, askThread, history, critic: b.critic === true,
    };
  }

  function busy(cap = maxRuns) {
    const limit = Math.max(1, Math.floor(Number(cap) || maxRuns));
    const ended = [...live].filter(([, r]) => r.guiding);
    if (live.size >= limit && ended.length === live.size) {
      const left = Math.max(1, Math.ceil(Math.max(...ended.map(([, r]) => limitsS.guide * 1000 - (performance.now() - r.guiding))) / 1000));
      const one = ended.length === 1;
      throw new Refusal({ field: 'run', fix: `${ended.map(([id]) => id).join(', ')} ${one ? 'has' : 'have'} ended, and cut0 is making the Final Cut Pro guide of ${one ? 'its version' : 'their versions'}, which takes at most ${left} s more: start the new run then.` }, 409);
    }
    if (live.size >= limit) {
      throw new Refusal({ field: 'run', fix: `${[...live.keys()].join(', ')} is going: stop it or wait for it to end. cut0 runs ${limit === 1 ? 'one agent' : `${limit} agents`} at a time.` }, 409);
    }
  }

  function launch(r, phase) {
    commandNow();
    const prof = activeProf();
    const leftUsd = leftFor(r.id, r.limitUsd, r.spentUsd ?? 0, r.spentKnown);
    const limitS = limitOf(phase);
    const expires = new Date(Date.now() + (limitS + 60) * 1000).toISOString();
    const parentBranch = typeof r.branch === 'string' ? r.branch : r.branch?.id ?? null;
    const budget = { ...RUN_BUDGET, project: r.project, ...(phase === 'make' && Number.isInteger(r.exports) ? { exports: r.exports } : {}), ...(parentBranch ? { parent: parentBranch } : {}) };
    const minted = store.mintToken(DAEMON, {
      lane: r.id, scopes: PHASES[phase].scopes, tools: PHASES[phase].tools, budget, note: `${phase === 'ask' ? 'ask' : `agent ${phase}`} phase of ${r.id}`, expires,
    });
    const dir = path.join(runsDir, r.id);
    const config = path.join(dir, 'mcp.json');
    try {
      fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
      fs.writeFileSync(config, `${JSON.stringify({ mcpServers: { cut0: { type: 'http', url: `${api}/mcp`, headers: { Authorization: `Bearer ${minted.token}` } } } })}\n`, { mode: 0o600 });
    } catch (e) {
      store.revokeTokens(DAEMON, { token: minted.token });
      forget({ dir, config });
      throw e;
    }
    const phaseModel = resolvePhaseModel(store.settingsOf(r.project), {
      phase, explicit: r.explicitModel ?? null, fallback: prof?.model ?? r.model ?? null, profileRouting: prof?.model_routing ?? null,
    });
    const args = agentArgs({ mode: r.mode, phase, config, model: phaseModel, maxBudgetUsd: leftUsd });
    let resolve;
    const done = new Promise((res) => { resolve = res; });
    const run = {
      id: r.id, mode: r.mode, phase, project: r.project, team: r.team ?? null, name: r.name ?? null, provider: r.provider ?? null, profile: prof?.name ?? null, token: minted.token, dir, config, limitS, expires, started: Date.now(), resolve, done,
      exports: Number.isInteger(r.exports) ? r.exports : null,
      critic: r.critic === true,
      managedAutoGo: r.managedAutoGo === true,
      limitUsd: r.limitUsd, spentUsd: r.spentUsd ?? 0, spentKnown: r.spentKnown ?? true,
      seq: 0, client: null, agentModel: null, requestedModel: phaseModel, models: [], since: q.maxId.get().id ?? 0,
      pending: [], pendingBytes: 0, pendingParent: null, uses: new Map(), seenUses: 0, matched: new Set(), steps: 0, capped: false, garbled: 0, stderr: '', result: null, ending: null, finished: false, revoked: false,
    };
    live.set(r.id, run);
    try { onLiveChange(); } catch { /* ignore */ }
    return { run, args, model: phaseModel, profile: prof?.name ?? null, shown: args.map((x) => (x === config ? '[mcp config]' : x === SYSTEM[phase] ? `[cut0 ${phase} prompt]` : x)) };
  }

  function spawnAgent(run, args, prompt) {
    try {
      const [program, ...first] = commandNow();
      run.child = spawn(program, [...first, ...args], { cwd: run.dir, env: childEnv(), stdio: ['pipe', 'pipe', 'pipe'], detached: true });
    } catch (e) {
      run.spawnError = e.code ?? 'error';
      finish(run);
      return;
    }
    const child = run.child;
    child.on('error', (e) => { run.spawnError = e.code ?? 'error'; if (!child.pid) finish(run); });
    if (child.pid) { try { os.setPriority(child.pid, 10); } catch { /* not allowed */ } }
    child.stdin.on('error', () => {});
    child.stdin.end(prompt);
    attachStdoutReader(child, run, { onLine, onOverflow: () => kill(run, 'stdout') });
    child.stderr.on('data', (c) => { run.stderr = unkeyText(run.stderr + c.toString('utf8')).slice(-STDERR_KEEP * 2); });
    child.on('close', (code, signal) => finish(run, { code, signal }));
    run.timer = setTimeout(() => kill(run, 'timeout'), run.limitS * 1000);
    run.timer.unref?.();
  }

  function join(r, lane, team, title) {
    if (!r.role) return null;
    try {
      return store.joinRole({ role: r.role, lane, source: 'run', team: team ? { id: team.id, title: team.name ?? null } : null, title, project: r.project, cls: 'P' }).role;
    } catch (e) {
      log(`${lane} did not join as its role: ${e.message}`);
      return null;
    }
  }

  // What a run may read, as the door decides it for the run's key.
  const readerOf = (project) => {
    const allowP = store.settingsOf(project)['share.private'] === true;
    return { owner: false, seen: (_p, cls) => cls === 'D' || (cls === 'P' && allowP), speechSeen: () => false, shown: () => false };
  };
  // The version a run is about: by its id alone where the owner keeps it private, with no title and no direction.
  const versionOf = (r) => {
    const b = store.getBranch(r.branch?.id ?? r.branch ?? '');
    return !b || readerOf(r.project, r.provider).seen(r.project, b.class) ? {} : { branch: b.id };
  };
  const openNotesFor = (project, work, provider) => {
    try {
      const reader = readerOf(project, provider);
      return briefOpenNotes(store, project, { scene: work?.scene ?? null, reader, limit: 20 })
        .map((n) => ({ ...n, text: door.scrub(String(n.text ?? '')) }));
    } catch {
      return [];
    }
  };

  // A technique the request names, with its meaning, and the shot it points at (ask-techniques.mjs).
  const meansOf = (r) => askPoints(store, r.project, { text: r.text, scene: r.work?.scene ?? null, branch: r.branch?.id ?? null, at: r.at ?? null }, { owner: false, seen: (_p, cls) => cls === 'D', speechSeen: () => false, shown: () => false })?.line ?? null;

  function start(body, internal = {}) {
    const r = check(body);
    r.at = checkAskAt(body?.at, store, r.project);
    // The session alone starts a run within the saved limit, and nothing above it: raising that one is signed too.
    const saved = costLimit(store.settingsOf(r.project));
    if (r.ownLimit > saved && internal?.agreed !== true && store.hasPasskey()) {
      throw new Refusal({ field: 'cost_max_usd', code: 'passkey-required', fix: `a passkey is enrolled, and ${usd(r.ownLimit)} is above the saved limit of ${usd(saved)}: leave cost_max_usd out, or save a higher ${COST_SETTING} with the passkey. To ask again after a run its limit ended, send {"op": "run_again", "run": ..., "cost_max_usd": ${r.ownLimit}} through POST /api/owner/begin, sign the challenge with the passkey, then POST /api/owner/finish.` }, 401);
    }
    // The request beside run_again (againWith) names the run it asks again: refused where that act is, so once.
    let againOf = internal?.againOf ?? null;
    if (!againOf && body.again !== undefined && body.again !== null) {
      if (askAgain(body.again, r.limitUsd).startRow.project !== r.project) throw new Refusal({ field: 'again', fix: `${body.again} works in another film: again is the run of this one that is asked again.` });
      againOf = body.again;
    }
    agentCommand(agent);
    const slotCap = Number.isInteger(internal?.maxConcurrent)
      ? Math.max(maxRuns, Math.min(internal.maxConcurrent, batchMaxRuns))
      : maxRuns;
    busy(slotCap);
    r.provider = providerFor(r.project);
    lastRunNum = Math.max(lastRunNum, q.maxRun.get().n ?? 0) + 1;
    const n = lastRunNum;
    const id = `run-${n}`;
    const title = titleOf(r.text);
    const team = r.team ?? { id: `team-${n}`, name: title };
    const phase = r.mode === 'agent' ? 'plan' : 'ask';
    const askThread = r.mode === 'ask' && !r.work?.thread ? (r.askThread ?? `ask-${n}`) : null;
    const anchorVersionId = r.versionAnchor?.id ?? r.branch?.id ?? null;
    const role = join(r, id, team, title);
    const roster = store.roleOfLane?.(id) ?? null;
    const name = roster?.name ?? `${MODES[r.mode]} ${n}`;
    const { run, args, shown, model: phaseModel, profile: usedProfile } = launch({ ...r, id, team, name, managedAutoGo: internal?.managedAutoGo === true }, phase);
    note(run, 'run_start', {
      run: id, project: r.project, mode: r.mode, agent: { id, name, ...(r.role ? { role: r.role } : {}), ...(roster?.mark ? { mark: roster.mark } : {}), program: path.basename(commandNow()[0]), flags: shown },
      team, title, range: r.range, ...(r.work ? { work: r.work } : {}), ...(r.targetLane ? { target_lane: r.targetLane } : {}), ...(askThread ? { ask_thread: askThread } : {}), ...(r.branch ? { branch: r.branch.id } : {}), ...(anchorVersionId ? { version: anchorVersionId } : {}), ...(r.critic ? { critic: true } : {}), request: r.text, ...(r.withheld ? { withheld: true } : {}), model: phaseModel, ...(r.explicitModel ? { explicit_model: r.explicitModel } : {}), ...(usedProfile ? { profile: usedProfile } : {}), provider: r.provider, expires: run.expires,
      ...(internal?.batchId ? { batch_id: internal.batchId, ...(internal.taskKey ? { task_key: internal.taskKey } : {}) } : {}),
      ...(Number.isInteger(internal?.versionsMax) ? { versions_max: internal.versionsMax } : {}),
      limit_usd: r.limitUsd, ...(r.ownLimit ? { limit_by: 'run' } : {}), ...(againOf ? { again_of: againOf } : {}),
    }, { cls: 'P', model: phaseModel });
    if (r.work) giveWork(store, id, r.project, r.work, { run: id });
    spawnAgent(run, args, promptFor({ ...r, ...versionOf(r), askThread, phase, openNotes: phase === 'ask' ? [] : openNotesFor(r.project, r.work, r.provider), means: meansOf(r) }));
    if (run.finished) return { run: id, mode: r.mode, project: r.project, status: 'failed' };
    const paid = paidOf(r.limitUsd);
    return {
      run: id, lane: id, agent: { id, name, ...(role ? { role } : {}), ...(roster?.mark ? { mark: roster.mark } : {}) }, team, title, mode: r.mode, phase, project: r.project,
      scene: r.work?.scene ?? null, thread: askThread ?? r.work?.thread ?? null, branch: r.branch?.id ?? null, version: r.mode === 'ask' ? anchorVersionId : null,
      status: 'running', state: 'working', expires: run.expires, paid,
      ...(r.withheld ? { withheld: true } : {}),
      line: `Started ${id}: an ${MODES[r.mode]} run in ${r.project}${phase === 'plan' ? ', planning first' : ''}.${r.withheld ? ' File paths and names in the request were withheld from the agent.' : ''} ${paid.line} Read its steps at /api/board/runs/${id}.`,
    };
  }

  // Whose account a run is on, with which program and up to how much, in fields and in one line.
  const paidOf = (limit_usd, more = {}) => paidBy({ program: path.basename(commandNow()[0]), limit_usd, free, ...more });

  function stateOf(lane) {
    if (live.has(lane)) return { status: 'running', phase: live.get(lane).phase };
    const end = q.newest.get(lane, 'run_end');
    if (end) {
      const e = argsOf(end);
      const pick = e.status === 'choose' ? q.newest.get(lane, 'run_pick') : null;
      return { status: pick ? 'done' : e.status, end: e, pick: pick ? argsOf(pick) : null };
    }
    const lastTool = q.lastRunnerRow.get(lane)?.tool;
    if (lastTool === 'run_plan' || lastTool === 'run_hold') {
      const holdArgs = lastTool === 'run_hold' ? argsOf(q.newest.get(lane, 'run_hold')) : null;
      return {
        status: 'planned',
        plan: argsOf(q.newest.get(lane, 'run_plan')),
        held: lastTool === 'run_hold',
        parked_reason: holdArgs?.reason ?? null,
        parked_rulings: Array.isArray(holdArgs?.rulings) ? holdArgs.rulings : [],
      };
    }
    return { status: 'running' };
  }
  const needRun = (id) => {
    if (typeof id !== 'string' || !RUN_ID.test(id)) throw new Refusal({ field: 'run', fix: 'run is the id start gave, e.g. "run-3".' });
    const startRow = q.start.get(id);
    if (!startRow) throw new Refusal({ field: 'run', fix: `no run ${id}.` }, 404);
    return startRow;
  };

  function hold(body) {
    const id = body?.run;
    const startRow = needRun(id);
    const s = stateOf(id);
    if (s.status !== 'planned') throw new Refusal({ field: 'run', fix: `${id} has no plan waiting: it is ${s.status}.` }, 409);
    clearAutoStart(id);
    const line = s.held ? `Held ${id} already: its plan waits for the owner.` : note(runOf(startRow), 'run_hold', { run: id, project: startRow.project, by: 'owner' });
    return { run: id, status: 'planned', held: true, starts_at: null, line };
  }

  async function stop(body, request) {
    const id = body?.run;
    needRun(id);
    const run = live.get(id);
    if (run) {
      clearAutoStart(id);
      kill(run, 'stopped');
      const out = await run.done;
      return run.ending === 'stopped' ? { ...out, line: `Stopped ${id}.` } : out;
    }
    const s = stateOf(id);
    if (s.status !== 'planned') throw new Refusal({ field: 'run', fix: `${id} has ended already.` }, 409);
    return decline(body, request);
  }

  // What a run cost: what its program said, whether it said it of every phase, and what it counts as.
  function costOf(id) {
    const row = q.start.get(id);
    const of = (tool) => { const r = q.newest.get(id, tool); return r ? argsOf(r) : null; };
    return costOfRows({ start: argsOf(row), plan: of('run_plan'), go: of('run_go'), end: of('run_end'), limit: costLimit(store.settingsOf(row.project)) });
  }
  // The limit a planned run has now: the one given for that run alone, else the project's as it stands.
  const limitNow = (startRow) => { const a = argsOf(startRow); return a.limit_by === 'run' ? a.limit_usd : costLimit(store.settingsOf(startRow.project)); };
  // Looked at as an act is begun and again as it is written: in between, another window may have answered.
  // The daemon applies a written act before it takes the next request.
  const stillPlanned = (id) => { const s = stateOf(id); if (s.status !== 'planned') throw new Refusal({ field: 'run', fix: `${id} has no plan waiting: it is ${s.status}.` }, 409); return s; };
  const onceOf = (id, look) => (before = []) => {
    if (before.some((d) => d.kind === 'run_decision' && d.ref === id)) throw new Refusal({ field: 'run', fix: `one answer for ${id} at a time.` }, 409);
    look();
  };
  function goDraft(input, request) {
    const id = input?.run;
    const startRow = needRun(id);
    const s = stillPlanned(id);
    let plan;
    if (input.plan !== undefined && input.plan !== null) {
      if (!isStr(input.plan) || input.plan.length > PLAN_MAX) throw new Refusal({ field: 'plan', fix: `plan is the plan in your own words, up to ${PLAN_MAX} characters, or leave it out to agree to the agent's.` });
      plan = door.scrub(input.plan.trim());
    }
    const limitUsd = checkRunLimit(input.cost_max_usd);
    const spent = costOf(id);
    leftFor(id, limitUsd ?? limitNow(startRow), spent.counts, spent.known);
    const ceiling = store.settingsOf(startRow.project)['run.versions_max'] ?? DEFAULT_VERSIONS_MAX;
    const versions = input.versions;
    if (versions !== undefined && !(Number.isInteger(versions) && versions >= 1 && versions <= ceiling)) {
      throw new Refusal({ field: 'versions', fix: `versions is how many versions this run may export: a whole number from 1 to ${ceiling} (the project's run.versions_max), or leave it out for the plan's ${s.plan.versions ?? 1}.` });
    }
    busy();
    providerFor(startRow.project);
    return { kind: 'run_decision', project: startRow.project, ref: id, about: null, class: plan ? 'P' : 'D', payload: { action: 'go', run: id, ...(plan !== undefined ? { plan } : {}), ...(versions !== undefined ? { versions } : {}), ...(limitUsd ? { cost_max_usd: limitUsd } : {}), request: requestMeta(request) }, check: onceOf(id, () => stillPlanned(id)) };
  }
  function declineDraft(input, request) {
    const id = input?.run;
    const startRow = needRun(id);
    stillPlanned(id);
    return { kind: 'run_decision', project: startRow.project, ref: id, about: null, class: 'D', payload: { action: 'decline', run: id, request: requestMeta(request) }, check: onceOf(id, () => stillPlanned(id)) };
  }
  function pickDraft(input, request) {
    const id = input?.run;
    const startRow = needRun(id);
    const still = () => {
      const now = stateOf(id);
      if (now.end?.status !== 'choose') throw new Refusal({ field: 'run', fix: `${id} has no versions to choose from.` }, 409);
      if (now.pick || picking.has(id)) throw new Refusal({ field: 'run', fix: `${id}: ${now.pick?.version ?? 'a version'} was picked already.` }, 409);
      return now;
    };
    const s = still();
    const o = s.end.options.find((x) => x.version === input.version || x.key === input.version);
    if (!o) throw new Refusal({ field: 'version', fix: `version is one of ${s.end.options.map((x) => `${x.version} (${x.label})`).join(' or ')}.` });
    return { kind: 'run_decision', project: startRow.project, ref: id, about: null, class: 'D', payload: { action: 'pick', run: id, version: o.version, request: requestMeta(request) }, check: onceOf(id, still) };
  }
  // The run that stands for one its limit ended, or null when that one can be asked again. While the new run
  // goes, and once it ended well, a second would be paid for the same; one that its own limit ended is asked
  // again itself. One that failed, was stopped or was turned down gave him nothing: the first can be asked anew.
  function askedAs(startRow) {
    const as = q.askedAgain.get(startRow.project, startRow.time, startRow.lane)?.lane ?? null;
    if (!as) return null;
    const { status, end } = stateOf(as);
    return ['running', 'planned', 'held', 'choose', 'done'].includes(status) || end?.reason === 'cost' ? as : null;
  }
  // A run that its limit ended, asked again with a higher limit for the new run: an act, so that the
  // passkey stands before a limit above the saved one. The request beside it is looked at the same way.
  function askAgain(id, asked) {
    const startRow = needRun(id);
    const still = () => {
      const s = stateOf(id);
      if (s.status !== 'incomplete' || s.end?.reason !== 'cost') throw new Refusal({ field: 'run', fix: `${id} was not ended by its limit: ask again with POST /api/owner/run.` }, 409);
      const as = askedAs(startRow);
      if (as) throw new Refusal({ field: 'run', fix: `${id} was asked again already, as ${as}.` }, 409);
      busy();
    };
    still();
    const { least_usd, most_usd, op } = againWith(startRow, argsOf(startRow), costOf(id).counts, limitOfRun(startRow));
    const limitUsd = checkRunLimit(asked) ?? op.cost_max_usd;
    if (limitUsd < least_usd) throw new Refusal({ field: 'cost_max_usd', fix: `cost_max_usd is from ${least_usd} to ${most_usd} here: ${id} used up its limit of ${usd(limitOfRun(startRow))}.` });
    return { startRow, limitUsd, still };
  }
  function againDraft(input, request) {
    const id = input?.run;
    const { startRow, limitUsd, still } = askAgain(id, input?.cost_max_usd);
    return { kind: 'run_decision', project: startRow.project, ref: id, about: null, class: 'D', payload: { action: 'again', run: id, cost_max_usd: limitUsd, request: requestMeta(request) }, check: onceOf(id, still) };
  }
  function applyAgain(p) {
    const row = q.start.get(p.run);
    const { body } = againWith(row, argsOf(row), costOf(p.run).counts, limitOfRun(row));
    return start({ ...body, cost_max_usd: p.cost_max_usd }, { agreed: true, againOf: p.run });
  }
  function allowDraft(input, request) {
    const { ruling, run: id, for: until, text } = input ?? {};
    const p = typeof ruling === 'string' && /^t\d{1,12}$/.test(ruling) ? store.getPrecedent(ruling) : null;
    if (!p || !door.rulings.reaching(p.project, ruling)) throw new Refusal({ field: 'ruling', fix: 'ruling is the id of a standing no: a precedent of kind rejection that still stands, e.g. "t12".' });
    if ((id === undefined) === (until === undefined)) throw new Refusal({ field: 'run', fix: 'give run (allow the no for that one run) or "for": "good" (lift it for good), not both.' });
    if (until !== undefined) {
      if (until !== 'good') throw new Refusal({ field: 'for', fix: '"for" is "good": the no is lifted for good, as a reversal of it.' });
      if (text !== undefined && (!isStr(text) || text.length > 2000)) throw new Refusal({ field: 'text', fix: 'text is the owner\'s own words, up to 2000 characters.' });
      const d = store.precedentDraft(OWNER, p.project, { kind: 'reversal', supersedes: [ruling], ...(text ? { text } : {}) });
      return { ...d, payload: { ...d.payload, allow: 'good', request: requestMeta(request) } };
    }
    const startRow = needRun(id);
    const s = stateOf(id);
    if (!['planned', 'running'].includes(s.status)) throw new Refusal({ field: 'run', fix: `${id} has ended: allow ${ruling} for a run that is planned or going.` }, 409);
    if (!door.rulings.reaching(startRow.project, ruling)) throw new Refusal({ field: 'ruling', fix: `${ruling} does not reach ${startRow.project}, where ${id} works.` });
    const still = () => {
      if (!['planned', 'running'].includes(stateOf(id).status)) throw new Refusal({ field: 'run', fix: `${id} has ended: allow ${ruling} for a run that is planned or going.` }, 409);
      if (!door.rulings.reaching(startRow.project, ruling)) throw new Refusal({ field: 'ruling', fix: `${ruling} no longer stands: nothing to allow.` }, 409);
    };
    return { kind: 'allow', project: startRow.project, ref: ruling, about: null, class: 'D', payload: { ruling, run: id, request: requestMeta(request) }, check: still };
  }
  store.ownerOp?.('run_go', goDraft);
  store.ownerOp?.('run_decline', declineDraft);
  store.ownerOp?.('run_pick', pickDraft);
  store.ownerOp?.('run_again', againDraft);
  store.ownerOp?.('allow', allowDraft);

  function autoGo(id, { parkOnConflict = true, versionsMax = null, maxConcurrent = null } = {}) {
    const startRow = q.start.get(id);
    if (!startRow) return null;
    const sa = argsOf(startRow);
    if (!sa.batch_id && (store.settingsOf(startRow.project)['run.start_after_s'] ?? 0) <= 0) { clearAutoStart(id); return null; }
    const s = stateOf(id);
    if (s.status !== 'planned' || s.held) return null;
    clearAutoStart(id);
    const recorded = Array.isArray(s.plan?.rulings) ? s.plan.rulings : [];
    const scanned = door.rulings.inPlan(startRow.project, s.plan?.text ?? '').list;
    const byRuling = new Map();
    for (const x of [...recorded, ...scanned]) if (x?.ruling && !byRuling.has(x.ruling)) byRuling.set(x.ruling, x);
    const conflicts = planRulings(startRow.project, id, [...byRuling.values()]).filter((x) => x.standing && !x.allowed);
    if (parkOnConflict && conflicts.length > 0) {
      const rulingIds = [...new Set(conflicts.map((x) => x.ruling))];
      const line = `Parked waiting on the owner: plan conflicts with standing ${rulingIds.length === 1 ? 'no' : 'noes'} (${rulingIds.join(', ')})`;
      note(runOf(startRow), 'run_hold', {
        run: id, project: startRow.project, by: 'auto', reason: 'ruling-conflict', rulings: rulingIds,
      }, { extra: { line } });
      return { run: id, status: 'planned', parked: true, reason: 'ruling-conflict', rulings: rulingIds, line };
    }
    const plan = s.plan.plan.join('\n');
    const slotCap = Number.isInteger(maxConcurrent)
      ? Math.max(maxRuns, Math.min(maxConcurrent, batchMaxRuns))
      : maxRuns;
    busy(slotCap);
    const versions = s.plan.versions ?? 1;
    const a = argsOf(startRow);
    const projectCeiling = store.settingsOf(startRow.project)['run.versions_max'] ?? DEFAULT_VERSIONS_MAX;
    const taskCap = Number.isInteger(versionsMax) ? versionsMax : (Number.isInteger(a.versions_max) ? a.versions_max : projectCeiling);
    const ceiling = Math.min(projectCeiling, Math.max(1, taskCap));
    const exports = Math.min(versions, ceiling);
    const branchObj = a.branch ? (store.getBranch(a.branch) ?? a.branch) : null;
    const r = {
      id, mode: 'agent', project: startRow.project, text: a.request, range: a.range ?? null, model: a.explicit_model ?? model, explicitModel: a.explicit_model ?? null, plan, team: a.team ?? null, name: a.agent?.name ?? null,
      role: a.agent?.role ?? null, work: a.work ?? null, branch: branchObj, critic: a.critic === true, provider: providerFor(startRow.project), exports,
      limitUsd: limitNow(startRow), spentUsd: costOf(id).counts, spentKnown: costOf(id).known,
    };
    const { run, args, shown, model: phaseModel } = launch(r, 'make');
    note(run, 'run_go', {
      run: id, project: startRow.project, by: 'auto', auto: true, changed: false, plan, versions, versions_by: 'plan', versions_max: ceiling, exports,
      provider: r.provider, ...(phaseModel ? { model: phaseModel } : {}), flags: shown, expires: run.expires, limit_usd: r.limitUsd,
    }, { cls: 'P', model: phaseModel });
    spawnAgent(run, args, promptFor({ ...r, ...versionOf(r), phase: 'make', allowed: door.rulings.allowedFor(id), openNotes: openNotesFor(startRow.project, r.work, r.provider) }));
    return { run: id, phase: 'make', status: run.finished ? 'failed' : 'running', auto: true, line: `Auto-started the change in ${id}.` };
  }

  function applyGo(p, ev) {
    const id = p.run;
    const startRow = q.start.get(id);
    const s = stateOf(id);
    if (s.status !== 'planned') throw new Refusal({ field: 'run', fix: `${id} has no plan waiting: it is ${s.status}.` }, 409);
    clearAutoStart(id);
    let plan = s.plan.plan.join('\n');
    let changed = false;
    if (typeof p.plan === 'string') { changed = p.plan !== plan; plan = p.plan; }
    busy();
    const versions = Number.isInteger(p.versions) ? p.versions : s.plan.versions ?? 1;
    const ceiling = store.settingsOf(startRow.project)['run.versions_max'] ?? DEFAULT_VERSIONS_MAX;
    const exports = Math.min(versions, ceiling);
    const a = argsOf(startRow);
    const branchObj = a.branch ? (store.getBranch(a.branch) ?? a.branch) : null;
    const r = {
      id, mode: 'agent', project: startRow.project, text: a.request, range: a.range ?? null, model: a.explicit_model ?? model, explicitModel: a.explicit_model ?? null, plan, team: a.team ?? null, name: a.agent?.name ?? null,
      role: a.agent?.role ?? null, work: a.work ?? null, branch: branchObj, critic: a.critic === true, provider: providerFor(startRow.project), exports,
      limitUsd: p.cost_max_usd ?? limitNow(startRow), spentUsd: costOf(id).counts, spentKnown: costOf(id).known,
    };
    const { run, args, shown, model: phaseModel } = launch(r, 'make');
    note(run, 'run_go', {
      run: id, project: startRow.project, by: 'owner', event: ev.id, signed: ev.signed, changed, plan, ...(changed ? { title: titleOf(plan) } : {}), versions, versions_by: Number.isInteger(p.versions) ? 'owner' : 'plan', versions_max: ceiling, exports,
      provider: r.provider, ...(phaseModel ? { model: phaseModel } : {}), flags: shown, expires: run.expires, limit_usd: r.limitUsd,
    }, { cls: 'P', model: phaseModel });
    if (changed) join(r, id, r.team, titleOf(plan));
    spawnAgent(run, args, promptFor({ ...r, ...versionOf(r), phase: 'make', allowed: door.rulings.allowedFor(id), openNotes: openNotesFor(startRow.project, r.work, r.provider) }));
    return { run: id, phase: 'make', status: run.finished ? 'failed' : 'running', changed, line: `${changed ? 'Changed the plan and started' : 'Started'} the change in ${id}.` };
  }

  function applyDecline(p, ev) {
    const id = p.run;
    const startRow = q.start.get(id);
    const s = stateOf(id);
    if (s.status !== 'planned') throw new Refusal({ field: 'run', fix: `${id} has no plan waiting: it is ${s.status}.` }, 409);
    clearAutoStart(id);
    const a = argsOf(startRow);
    const t = touched(id);
    const line = note(runOf(startRow), 'run_end', {
      run: id, project: startRow.project, mode: a.mode, phase: 'plan', status: 'declined',
      by: 'owner', event: ev.id, signed: ev.signed, version: null, exports: [], steps: q.steps.get(id).n, ...t,
    }, { key: `${id}:end` });
    return { run: id, status: 'declined', line };
  }

  const picking = new Set();
  async function applyPick(p, ev) {
    const id = p.run;
    const startRow = q.start.get(id);
    const s = stateOf(id);
    if (s.end?.status !== 'choose' || s.pick || picking.has(id)) throw new Refusal({ field: 'run', fix: `${id} has no versions waiting for a pick.` }, 409);
    const o = s.end.options.find((x) => x.version === p.version);
    if (!o) throw new Refusal({ field: 'version', fix: `${p.version} is not one of ${id}'s versions.` });
    const why = argsOf(q.newest.get(id, 'run_answer')).reply?.options?.find((x) => x.key === o.key)?.why ?? null;
    picking.add(id);
    try {
      const guide = await guideOf(runOf(startRow), o.version, [...new Set([...(s.end.exports ?? []), ...s.end.options.map((x) => x.version)])]);
      const line = note(runOf(startRow), 'run_pick', { run: id, project: startRow.project, by: 'owner', event: ev.id, signed: ev.signed, version: o.version, ...guide, key: o.key, label: o.label, why }, { key: `${id}:pick`, cls: 'P' });
      return { run: id, version: o.version, ...guide, label: o.label, why, line };
    } finally { picking.delete(id); }
  }

  async function applied(written) {
    const out = [];
    for (const w of written ?? []) {
      const row = q.event.get(w.id);
      if (row?.kind !== 'run_decision') continue;
      const p = json(row.payload);
      const ev = { id: row.id, signed: p.owner?.proof?.type ?? null };
      try { out.push(p.action === 'go' ? applyGo(p, ev) : p.action === 'decline' ? applyDecline(p, ev) : p.action === 'again' ? applyAgain(p) : await applyPick(p, ev)); } catch (e) {
        if (!(e instanceof Refusal)) throw e;
        out.push({ run: p.run, refused: e.problems, status: e.status, line: e.problems?.[0]?.fix ?? 'refused' });
      }
    }
    return out;
  }

  async function decide(op, body, request) {
    const begun = store.ownerBegin([{ ...(body && typeof body === 'object' ? body : {}), op }], request);
    let written;
    try { written = store.ownerFinish({ challenge: begun.challenge, events: begun.events }, { type: 'session' }); } catch (e) {
      if (e instanceof Refusal && e.problems?.some((x) => x.code === 'passkey-required')) {
        throw new Refusal({ field: 'assertion', code: 'passkey-required', fix: `a passkey is enrolled: send {"op": "${op}", ...} through POST /api/owner/begin, sign the challenge with the passkey, then POST /api/owner/finish.` }, 401);
      }
      throw e;
    }
    const [out] = await applied(written);
    if (out?.refused) throw new Refusal(out.refused, out.status ?? 409);
    return out;
  }
  const go = (body, request) => decide('run_go', body, request);
  const decline = (body, request) => decide('run_decline', body, request);
  const pick = (body, request) => decide('run_pick', body, request);

  const DOING = {
    ask: 'Looking for the answer', plan: 'Planning the change', make: 'Making the change',
    planned: 'Waiting for the owner to agree to the plan', choose: 'Waiting for the owner to pick a version',
    held: 'Held back by critic',
  };
  const downloadedOf = (id) => (id ? store.getExport(id)?.downloaded ?? null : null);

  // The limit a run had: of its change once that was agreed to, else of its start.
  const limitOfRun = (row) => argsOf(q.newest.get(row.lane, 'run_go')).limit_usd ?? argsOf(row).limit_usd ?? null;
  // A run that its limit ended does not go on by itself: cut0 keeps no session of the agent. What was asked
  // can be asked again in one step, in the same team and the same talk, with a higher limit for that run: op
  // is that step as an owner's act, which the passkey signs where one is enrolled; body is the same request
  // for the run address, which takes no limit above the saved one there, and starts it once, as the act does.
  function againWith(row, a, spent, limit) {
    const least = Math.min(COST_RANGE.max, Math.max(limit ?? 0, Math.ceil(spent ?? 0)) + 1);
    const most = Math.min(COST_RANGE.max, Math.max(least, (limit ?? 0) * 2));
    return {
      op: { op: 'run_again', run: row.lane, cost_max_usd: most }, to: '/api/owner/run', least_usd: least, most_usd: COST_RANGE.max,
      body: {
        mode: a.mode, project: row.project, text: a.request, ...(a.range ? { range: a.range } : {}), ...(a.model ? { model: a.model } : {}), ...(a.team?.id ? { team: a.team.id } : {}),
        ...(a.agent?.role ? { role: a.agent.role } : {}), ...(a.ask_thread ? { thread: a.ask_thread } : a.work?.scene ? { scene: a.work.scene } : a.work?.thread ? { thread: a.work.thread } : {}),
        ...(a.branch ? { branch: a.branch } : a.version ? { version: a.version } : {}), ...(a.critic ? { critic: true } : {}), cost_max_usd: most, again: row.lane,
      },
    };
  }

  // What a run would be paid from, before one starts, and what runs really cost so far: for the words
  // beside the ask box and for the owner's setting.
  function costView(project) {
    checkProjectId(project);
    store.needProject(project);
    const settings = store.settingsOf(project);
    const limit_usd = costLimit(settings);
    const ended = q.ends.all().map((r) => ({ mode: r.mode, ...costOf(r.lane) }));
    const of = (mode) => costsOf(ended.filter((r) => r.known && (!mode || r.mode === mode)).map((r) => r.usd));
    const all = of(null);
    return {
      project, limit: { setting: COST_SETTING, usd: limit_usd, by: Object.hasOwn(settings, COST_SETTING) ? 'owner' : 'cut0', default_usd: DEFAULT_COST_MAX_USD, min_usd: COST_RANGE.min, max_usd: COST_RANGE.max },
      can_start: !!command, ...(command ? { paid: paidOf(limit_usd) } : { why: why ?? null }),
      so_far: all ? { ...all, ask: of('ask'), agent: of('agent') } : null,
      // Ended runs that did not say what they cost, as one stopped on its way: in none of the figures above.
      not_known: ended.filter((r) => !r.known).length,
    };
  }

  function summary(row) {
    const a = argsOf(row);
    const s = stateOf(row.lane);
    const last = q.last.get(row.lane);
    const team = a.team ?? null;
    const teamName = team ? argsOf(q.teamFirst.get(team.id)).title ?? team.name ?? null : null;
    const e = s.end ?? {};
    const ready = argsOf(q.newest.get(row.lane, 'run_ready'));
    const planRow = q.newest.get(row.lane, 'run_plan');
    const planArgs = planRow ? argsOf(planRow) : {};
    const ansRow = q.newest.get(row.lane, 'run_answer');
    const aa = ansRow ? argsOf(ansRow) : null;
    const hideAns = aa ? runWaits(store, row.project, row.lane, aa.reply) : false;
    const exportedVersion = s.pick?.version ?? e.version ?? null;
    const anchorVersion = a.version ?? a.branch ?? null;
    const version = exportedVersion ?? (a.mode === 'ask' ? anchorVersion : null);
    const ansOpts = e.options ? (aa?.reply?.options ?? null) : null;
    const revealedRun = e.options ? store.listReveals(row.project).some((r) => r.choice === `run:${row.lane}`) : false;
    const roleInfo = store.roleOfLane?.(row.lane) ?? null;
    const agentName = roleInfo?.name ?? a.agent?.name ?? row.lane;
    const agentRole = a.agent?.role ?? roleInfo?.role ?? null;
    const byRole = roleInfo?.role ?? a.agent?.role ?? null;
    const agentMark = roleInfo?.mark ?? a.agent?.mark ?? null;
    const stateWord = s.status === 'planned' ? 'plan'
      : s.status === 'choose' ? 'pick'
        : s.status === 'running' ? 'working'
          : ['stopped', 'timeout', 'interrupted'].includes(s.status) ? 'stopped'
            : s.status;
    const addOpt = (x, y) => (typeof x === 'number' && Number.isFinite(x) ? x : 0) + (typeof y === 'number' && Number.isFinite(y) ? y : 0);
    const hasNum = (x) => typeof x === 'number' && Number.isFinite(x);
    const turns = hasNum(e.turns) || hasNum(planArgs.turns) ? addOpt(e.turns, planArgs.turns) : null;
    const cost = costOf(row.lane);
    const costUsd = cost.known && (hasNum(e.cost_usd) || hasNum(planArgs.cost_usd)) ? cost.usd : null;
    const agentMs = hasNum(e.agent_ms) || hasNum(planArgs.agent_ms) ? Math.round(addOpt(e.agent_ms, planArgs.agent_ms)) : null;
    const endedRow = q.newest.get(row.lane, 'run_end');
    const limitUsd = s.status === 'planned' ? limitNow(row) : limitOfRun(row);
    const stoppedByLimit = s.status === 'incomplete' && e.reason === 'cost';
    const endedTime = endedRow?.time ?? null;
    const startMs = Date.parse(row.time);
    const liveRun = live.get(row.lane) ?? null;
    const wallMs = endedTime && Number.isFinite(startMs) && Number.isFinite(Date.parse(endedTime))
      ? Math.max(0, Math.round(Date.parse(endedTime) - startMs))
      : (liveRun ? Math.max(0, Math.round(Date.now() - liveRun.started)) : null);
    const phaseMsSum = hasNum(e.phase_ms) ? Math.round(e.phase_ms) : null;
    const durationMs = wallMs !== null ? (phaseMsSum !== null ? Math.max(wallMs, phaseMsSum) : wallMs) : phaseMsSum;
    const stepsMs = Math.round(q.stepsMs.get(row.lane)?.ms ?? 0);
    const suggest = hideAns ? null : (aa?.suggest ?? aa?.reply?.suggest ?? null);
    const ansModel = aa?.model ?? aa?.reply?.model ?? ansRow?.declared_model
      ?? (Array.isArray(e.models) && e.models.length ? e.models.at(-1) : null)
      ?? ready.model ?? a.model ?? null;
    return {
      run: row.lane,
      agent: { id: a.agent?.id ?? row.lane, name: agentName, ...(agentRole ? { role: agentRole } : {}), ...(agentMark ? { mark: agentMark } : {}) },
      by: { lane: row.lane, role: byRole, name: agentName, mark: agentMark },
      team: team ? { id: team.id, name: teamName } : null,
      title: q.title.get(row.lane)?.title ?? a.title ?? null,
      doing: s.status === 'running' ? DOING[s.phase] ?? null : DOING[s.status] ?? null,
      state: stateWord,
      time: row.time, mode: a.mode, project: row.project,
      scene: a.work?.scene ?? null, thread: a.ask_thread ?? a.work?.thread ?? null, branch: a.branch ?? null,
      range: a.range ?? null, request: a.request ?? null, model: ansModel,
      status: s.status, phase: s.phase ?? e.phase ?? (s.status === 'planned' ? 'plan' : null),
      needs: s.status === 'planned' ? 'plan' : s.status === 'choose' ? 'pick' : null,
      starts_at: s.status === 'planned' && !s.held && (store.settingsOf(row.project)['run.start_after_s'] ?? 0) > 0
        ? (autoStarts.get(row.lane)?.starts_at ?? null)
        : null,
      held: (s.status === 'planned' && s.held === true) || s.status === 'held',
      ...(e.critic_held ? { critic_held: true, critic_reason: e.critic_reason ?? null } : {}),
      ...(e.critic ? { critic: e.critic } : {}),
      parked_reason: s.status === 'planned' ? (s.parked_reason ?? null) : null,
      ...(s.status === 'planned' && s.parked_rulings?.length ? { parked_rulings: s.parked_rulings } : {}),
      version, version_downloaded: downloadedOf(exportedVersion),
      reply_line: aa?.reply?.line ?? null,
      clip: aa?.clip ?? null,
      suggest,
      ...(e.options ? {
        options: e.options.map((o) => {
          const picked = s.pick?.version === o.version;
          const ansWhy = ansOpts?.find((x) => x.key === o.key)?.why ?? null;
          return {
            ...o, direction: o.direction ?? null, downloaded: downloadedOf(o.version),
            ...(picked ? { why: s.pick.why ?? ansWhy ?? null } : revealedRun ? { why: ansWhy ?? null } : {}),
          };
        }),
      } : {}),
      turns, cost_usd: costUsd, ...(cost.known ? {} : { cost_known: false }), limit_usd: limitUsd, ...(stoppedByLimit ? { stopped_by: 'cost', ...(askedAs(row) ? {} : { again: againWith(row, a, cost.counts, limitUsd) }) } : {}), agent_ms: agentMs, duration_ms: durationMs, steps_ms: stepsMs,
      provider: ready.provider ?? a.provider ?? null,
      served: formatServed(ready.provider, planArgs.models, e.models, ready.model ?? a.model),
      steps: q.steps.get(row.lane).n, line: last ? lineOf({ ...last, args: json(last.args), result: json(last.result) }) : null, ended: endedTime,
    };
  }

  function work(lane, sum, hide) {
    const out = {
      agent: { ...sum.agent, model: null, client: null, provider: sum.provider }, team: sum.team, title: sum.title,
      task: { mode: sum.mode, project: sum.project, request: sum.request, range: sum.range, plan: null, plan_changed: false },
      reads: [], changes: [], media: [], reasons: [],
    };
    let intent = null;
    for (const { id } of q.lane.all(lane)) {
      const c = store.activity.get(id);
      if (c.via !== 'runner') continue;
      if (c.tool === 'run_ready') { out.agent.model = c.args?.model ?? out.agent.model; out.agent.client = c.client ?? out.agent.client; }
      else if (c.tool === 'run_plan') out.task.plan = c.args?.plan?.join('\n') ?? null;
      else if (c.tool === 'run_go') { out.task.plan = c.args?.plan ?? out.task.plan; out.task.plan_changed = c.args?.changed === true; }
      else if (c.tool === 'run_intent') { intent = { kind: 'intent', id, text: c.args?.intent ?? null, before: null }; out.reasons.push(intent); }
      else if (c.tool === 'run_answer') {
        if (c.args?.model || c.model) out.agent.model = c.args?.model ?? c.model ?? out.agent.model;
        if (c.args?.reply?.why) out.reasons.push({ kind: 'why', id, text: hide ? HIDDEN : c.args.reply.why });
      }
      else if (c.tool === 'run_pick') { if (c.args?.why) out.reasons.push({ kind: 'why', id, version: c.args.version, label: c.args.label, text: c.args.why }); }
      else if (!c.tool.startsWith('run_')) {
        if (intent && intent.before === null) intent.before = id;
        const tool = c.tool.startsWith(PREFIX) ? c.tool.slice(PREFIX.length) : c.tool;
        const records = c.result?.records ?? [];
        if (['find', 'read', 'brief'].includes(tool)) {
          out.reads.push({ id, tool, line: c.result?.line ?? null, args: c.args, status: c.status, time: c.time, ms: Math.round(c.ms ?? 0), call: c.result?.call ?? null, records: records.filter((r) => r.change === 'read').map((r) => r.record) });
        }
        for (const r of records) if (r.change !== 'read') out.changes.push({ id, tool, time: c.time, ms: Math.round(c.ms ?? 0), ...r });
        for (const m of c.result?.media ?? []) out.media.push({ id, tool, ...m });
      }
    }
    return out;
  }

  function planRulings(project, lane, list) {
    const allowedHere = new Set(door.rulings.allowedFor(lane));
    return list.map((x) => {
      const standing = !!door.rulings.reaching(project, x.ruling);
      const allowed = allowedHere.has(x.ruling);
      return { ...x, standing, allowed, ...(x.enforced && standing && !allowed ? { allow: { op: 'allow', ruling: x.ruling, run: lane } } : {}) };
    });
  }

  function view(p, params) {
    if (p === '/api/board/runs') {
      const limit = Math.max(1, Math.min(200, Number(params.get('limit')) || 50));
      const project = params.get('project');
      if (project !== null) checkProjectId(project);
      const team = params.get('team');
      if (team !== null && !TEAM_ID.test(team)) throw new Refusal({ field: 'team', fix: 'team is a team id, e.g. "team-3".' });
      const asset = params.get('asset');
      if (asset !== null && !/^a[0-9a-f]{16}$/.test(asset)) throw new Refusal({ field: 'asset', fix: 'asset is an asset id, e.g. "a0123456789abcdef".' });
      const record = params.get('record');
      if (record !== null && !/^[a-z]{1,3}\d{1,12}$/.test(record)) throw new Refusal({ field: 'record', fix: 'record is a record id, e.g. "x4" or "c12".' });
      const threadParam = params.get('thread');
      if (threadParam !== null && !THREAD_ID.test(threadParam) && !ASK_THREAD_ID.test(threadParam)) {
        throw new Refusal({ field: 'thread', fix: 'thread is a thread id, e.g. "ask-3" or "th12".' });
      }
      const sceneParam = params.get('scene');
      let resolvedScene = sceneParam;
      if (sceneParam !== null) {
        if (!sceneParam.trim() || sceneParam.length > 120) throw new Refusal({ field: 'scene', fix: 'scene is a scene id or key.' });
        if (project) resolvedScene = store.sceneFor(project, sceneParam.trim())?.id ?? sceneParam.trim();
      }
      const versionParam = params.get('version');
      if (versionParam !== null && !VERSION_REF_ID.test(versionParam)) {
        throw new Refusal({ field: 'version', fix: 'version is a version id like "b12" or "x4".' });
      }
      const modeParam = params.get('mode');
      if (modeParam !== null && !Object.hasOwn(MODES, modeParam)) {
        throw new Refusal({ field: 'mode', fix: 'mode is "ask" or "agent".' });
      }
      const postFiltered = !!(asset || record || threadParam || resolvedScene || versionParam || modeParam);
      const fetchLim = postFiltered ? 100000 : limit;
      let rows = team ? q.startsOfTeam.all(team, fetchLim) : project ? q.startsIn.all(project, fetchLim) : q.starts.all(fetchLim);
      if (asset || record) {
        const lanes = new Set((asset ? q.lanesOfAsset.all(asset) : q.lanesOfRecord.all(record)).map((r) => r.lane));
        rows = rows.filter((r) => lanes.has(r.lane));
      }
      if (project) rows = rows.filter((r) => r.project === project);
      let outRuns = rows.map(summary);
      if (threadParam) outRuns = outRuns.filter((r) => r.thread === threadParam);
      if (resolvedScene) outRuns = outRuns.filter((r) => r.scene === resolvedScene);
      if (versionParam) outRuns = outRuns.filter((r) => r.version === versionParam || r.branch === versionParam);
      if (modeParam) outRuns = outRuns.filter((r) => r.mode === modeParam);
      return { runs: outRuns.slice(0, limit) };
    }
    if (p === '/api/board/run-cost') return costView(params.get('project'));
    const m = /^\/api\/board\/runs\/(run-[1-9]\d{0,8})$/.exec(p);
    if (!m) return undefined;
    const lane = m[1];
    const startRow = q.start.get(lane);
    if (!startRow) throw new Refusal({ field: 'run', fix: `no run ${lane}.` }, 404);
    const after = params.get('after');
    if (after !== null && !/^\d{1,12}$/.test(after)) throw new Refusal({ field: 'after', fix: 'after is the next number from the last read of this run, or 0.' });
    const sum = summary(startRow);
    const hide = runWaits(store, startRow.project, lane, argsOf(q.newest.get(lane, 'run_answer'))?.reply);
    const trace = buildTraceView({ store, db, door, q, live, lane, afterId: Number(after ?? 0), hide, lineOf });
    const plan = q.newest.get(lane, 'run_plan');
    const pa = plan ? argsOf(plan) : null;
    const ans = q.newest.get(lane, 'run_answer');
    const aa = ans ? argsOf(ans) : null;
    const s = stateOf(lane);
    const version = sum.mode === 'agent' && sum.version ? store.getExport(sum.version) : null;
    const goRow = q.newest.get(lane, 'run_go');
    const goArgs = goRow ? argsOf(goRow) : null;
    const endRow = ['versions', 'standing-noes', 'cost'].includes(s.end?.reason) ? q.newest.get(lane, 'run_end') : null;
    const said = endRow ? lineOf({ ...endRow, args: json(endRow.args), result: json(endRow.result) }) : null;
    const revealedRun = store.listReveals(startRow.project).some((r) => r.choice === `run:${lane}`);
    const replyModel = aa?.model ?? aa?.reply?.model ?? ans?.declared_model ?? sum.model ?? null;
    return {
      ...sum,
      plan: pa ? {
        lines: pa.plan, versions: goArgs?.versions ?? pa.versions ?? 1, ...(goArgs ? { versions_by: goArgs.versions_by ?? 'plan' } : {}), estimate: pa.estimate,
        rulings: planRulings(startRow.project, lane, pa.rulings ?? []), rulings_more: pa.rulings_more ?? 0,
        ...(s.status === 'planned' && command ? { paid: paidOf(sum.limit_usd, { plan: true, spent_usd: pa.cost_usd ?? null, counts_usd: costOf(lane).counts }) } : {}),
      } : null,
      reply: aa ? {
        ...(said ? { line: said, agent_line: aa.reply?.line ?? null } : { line: aa.reply?.line ?? null }),
        direction: aa.reply?.direction ?? null,
        why: hide ? HIDDEN : aa.reply?.why ?? null, clip: aa.clip ?? null,
        model: replyModel,
        suggest: hide ? null : (aa.suggest ?? aa.reply?.suggest ?? null),
        ...(version ? { version: { id: version.id, name: version.name, downloaded: version.downloaded ?? null } } : {}),
        ...(s.end?.options ? {
          options: s.end.options.map((o) => {
            const picked = s.pick?.version === o.version;
            const ansWhy = aa.reply?.options?.find((x) => x.key === o.key)?.why ?? null;
            return {
              ...o, direction: o.direction ?? null, downloaded: downloadedOf(o.version),
              ...(picked ? { picked: true, why: s.pick.why ?? ansWhy ?? null } : revealedRun && !hide ? { why: ansWhy ?? null } : {}),
            };
          }),
        } : {}),
      } : null,
      answer: aa ? { text: hide ? HIDDEN : aa.answer ?? null, clip: aa.clip ?? null, model: replyModel } : null,
      work: work(lane, sum, hide),
      ...trace,
    };
  }

  async function stopLive(id) {
    const run = live.get(id);
    if (!run) return false;
    clearAutoStart(id);
    kill(run, 'stopped');
    await run.done;
    return true;
  }

  return {
    start, stop, stopLive, hold, go, autoGo, decline, pick, view, stateOf, costOf, live, maxRuns, batchMaxRuns, limits: limitsS, guideAgain,
    async written(list) { const runs = await applied(list); return runs.length ? { runs } : {}; },
    async owner(what, body, request) {
      if (what === 'run') return { status: 202, body: start(body) };
      if (what === 'run/go') return { status: 202, body: await go(body ?? {}, request) };
      if (what === 'run/decline') return { status: 200, body: await decline(body ?? {}, request) };
      if (what === 'run/pick') return { status: 200, body: await pick(body ?? {}, request) };
      if (what === 'run/hold') return { status: 200, body: hold(body ?? {}) };
      if (what === 'run/stop') return { status: 200, body: await stop(body, request) };
      return undefined;
    },
    waiting() {
      return [...q.open.all(), ...q.choosing.all()].map((r) => summary(q.start.get(r.lane))).filter((x) => x.needs)
        .map((x) => {
          const planRow = x.needs === 'plan' ? q.newest.get(x.run, 'run_plan') : null;
          const planLines = planRow ? (argsOf(planRow)?.plan ?? []) : null;
          return {
            run: x.run, needs: x.needs, state: x.state, project: x.project, scene: x.scene, thread: x.thread,
            title: x.title, by: x.by, agent: x.agent, team: x.team, time: x.time,
            ...(planLines !== null ? { plan: planLines } : {}),
            starts_at: x.starts_at, held: x.held,
            ...(x.parked_reason ? { parked_reason: x.parked_reason, ...(x.parked_rulings ? { parked_rulings: x.parked_rulings } : {}) } : {}),
          };
        });
    },
    async stopAll() {
      stopping = true;
      try {
        for (const id of [...autoStarts.keys()]) clearAutoStart(id);
        guiding.abort();
        const going = [...live.values()];
        for (const run of going) kill(run, 'interrupted');
        await Promise.race([Promise.all(going.map((r) => r.done)), new Promise((r) => { setTimeout(r, 5000).unref?.(); })]);
        for (const run of going) if (!run.finished) finish(run, { signal: 'SIGKILL' });
        for (const id of [...autoStarts.keys()]) clearAutoStart(id);
      } finally {
        stopping = false;
      }
    },
  };
}
