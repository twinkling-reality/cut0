// Runs: cut0 runs an agent for the owner. The owner asks in plain words in one of two modes:
// Ask (an answer, with a short clip of their own footage when one shows it; nothing changes) or
// Agent (the agent makes the change, which arrives as a new timeline version: an FCPXML export,
// never an edit to the project the owner has open).
//
// An Agent run has two phases (plan -> wait -> make). Stream parsing and step accounting live in
// runner-stream.mjs; provider inspection, managed-settings validation, and Fireworks route
// isolation live in runner-route.mjs.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { Refusal, checkProjectId, isStr } from './refusal.mjs';
import { workFor, giveWork } from './scene-work.mjs';
import { DAEMON, OWNER, requestMeta } from './store.mjs';
import { parseSubject } from './records.mjs';
import { lineFor } from './activity-lines.mjs';
import { redactText } from './redact.mjs';
import { checkRole } from './roles.mjs';
import { HIDDEN, runWaits } from './reasons.mjs';
import { guideForVersion, GUIDE_MS } from './fcp/guides.mjs';
import { reviewVersion } from './critic.mjs';
import {
  ENV_KEEP, MANAGED_SETTINGS, FIREWORKS_URL, FIREWORKS_KEY_FILE, ROUTE_LOGIN, KEY_SHAPE,
  managedOf, providerOf, routeOf, fireworksKeyOf, buildChildEnv, inspectRouteProvider,
  checkMadeWherePlanned, formatServed,
} from './runner-route.mjs';
import {
  PREFIX, PLAN_LINES, MAX_LINE_BYTES, PENDING_MAX, USES_KEPT, USES_MAX,
  useName, cap, mediaKey, unkeyText, stepsOf, parseReply, versionsOf, planOf, titleOf,
  attachStdoutReader, createStreamHandler, buildTraceView,
} from './runner-stream.mjs';

export {
  ENV_KEEP, MAX_LINE_BYTES, PENDING_MAX, USES_KEPT, USES_MAX,
  stepsOf, parseReply, versionsOf, planOf, titleOf,
  MANAGED_SETTINGS, managedOf, providerOf, FIREWORKS_URL, FIREWORKS_KEY_FILE,
  ROUTE_LOGIN, routeOf, fireworksKeyOf,
};

export const MODES = { ask: 'Ask', agent: 'Agent' };
// What each phase may do. Ask and plan only look; make proposes and exports.
export const PHASES = {
  ask: { scopes: ['read'], tools: ['find', 'read', 'brief'] },
  plan: { scopes: ['read'], tools: ['find', 'read', 'brief'] },
  make: { scopes: ['read', 'propose', 'export'], tools: ['find', 'read', 'brief', 'propose', 'export_fcpxml'] },
};
export const MODE_SCOPES = { ask: PHASES.ask.scopes, agent: PHASES.make.scopes };
export const MODE_TOOLS = { ask: PHASES.ask.tools, agent: PHASES.make.tools };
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
const MODEL = /^[A-Za-z0-9][A-Za-z0-9._[\]-]{0,79}$/;
const RANGE_IN_TEXT = /cut0:\/\/range\/a[0-9a-f]{16}\/\d+(?:\/\d+)?s?-\d+(?:\/\d+)?s?/;
const TOUCHED_MAX = 200;

const NO_EXTRAS = 'Do not suggest anything the owner did not ask for.';
export const SYSTEM = {
  ask: [
    'You are cut0\'s Ask agent. The owner asked a question about their video project. Answer it from what cut0 holds, with cut0\'s tools only (find, read, brief).',
    'You cannot change anything, and you never see footage, frames or file paths: only measurements, records and ids.',
    'Before each tool call, say in one short sentence what you will look up and why.',
    'Your last message: the answer in one line first.',
    'Then, when a range of the owner\'s footage shows it, a line "Clip: cut0://range/<asset>/<in>-<out>" with a range of at most 10 seconds.',
    'Then a line "Why: " with at most three short sentences of evidence, naming the ids you used. If cut0 does not hold the answer, say so in one line. Never guess.',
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

export function promptFor({ mode, phase = null, project, range = null, text, plan = null, role = null, exports = null, allowed = [], work = null, branch = null }) {
  const ph = phaseOf(mode, phase);
  const branchLine = branch && typeof branch === 'object'
    ? `Version: ${branch.id}${branch.label ? ` ("${branch.label}")` : ''}${branch.direction ? `, direction: "${branch.direction}"` : ''} (read cut0://branch/${branch.id})`
    : typeof branch === 'string'
      ? `Version: ${branch} (read cut0://branch/${branch})`
      : null;
  return [
    `Mode: ${MODES[mode]}`, ...(mode === 'agent' ? [`Phase: ${ph}`] : []), ...(role ? [`Role: ${role}`] : []), `Project: ${project}`,
    ...(work?.scene ? [`Scene: ${work.scene}`] : []), ...(work?.thread ? [`Thread: ${work.thread}`] : []), ...(branchLine ? [branchLine] : []), ...(range ? [`Range: ${range}`] : []), 'Request:', text,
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

export function createRunner({
  store, door, api, dataDir, log = () => {}, command = ['claude'], maxRuns = 1, limits = {}, model = null, maxBudgetUsd = null, envKeep = ENV_KEEP,
  managedSettings = MANAGED_SETTINGS, fireworksKey = fireworksKeyOf(), onLiveChange = () => {},
}) {
  const fw = fireworksKey && typeof fireworksKey === 'object' ? fireworksKey : { key: fireworksKey ?? null, fix: null };
  const key = typeof fw.key === 'string' && KEY_SHAPE.test(fw.key) ? fw.key : null;
  if (key) store.activity.secret?.(key);
  const runsDir = path.join(dataDir, 'runs');
  const limitsS = { ...DEFAULT_LIMITS, ...limits };
  const live = new Map();
  const db = store.db;
  const R = "via = 'runner'";
  const q = {
    starts: db.prepare(`SELECT * FROM calls WHERE tool = 'run_start' AND ${R} ORDER BY id DESC LIMIT ?`),
    startsIn: db.prepare(`SELECT * FROM calls WHERE tool = 'run_start' AND ${R} AND project = ? ORDER BY id DESC LIMIT ?`),
    startsOfTeam: db.prepare(`SELECT * FROM calls WHERE tool = 'run_start' AND ${R} AND json_extract(args, '$.team.id') = ? ORDER BY id DESC LIMIT ?`),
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
    makeTimes: db.prepare(`SELECT json_extract(args, '$.phase_ms') AS ms FROM calls WHERE tool = 'run_end' AND ${R}
      AND json_extract(args, '$.phase') = 'make' AND json_extract(args, '$.status') IN ('done', 'choose') ORDER BY id DESC LIMIT 20`),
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
    try { fs.rmSync(path.join(run.dir, 'claude'), { recursive: true, force: true }); } catch { /* gone */ }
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

  const { onLine } = createStreamHandler({ store, door, q, key, note, kill, log, MODES, PHASES, getAsset });

  function clipOf(run, uri) {
    const m = RANGE_IN_TEXT.exec(uri ?? '');
    if (!m) return null;
    try {
      const s = parseSubject(m[0], { project: run.project, getAsset: getAsset(run.project) }, 'clip');
      return s.about?.in ? s.subject : null;
    } catch { return null; }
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
    if (!row || Date.now() - (tried.get(version) ?? -Infinity) < limitsS.again * 1000) return;
    tried.set(version, Date.now());
    await guideOf({ id: row.lane, project }, version, store.listExports(project).filter((x) => x.author === row.lane).map((x) => x.id));
  }

  async function finish(run, { code = null, signal = null } = {}) {
    if (run.finished) return;
    run.finished = true;
    clearTimeout(run.timer);
    clearTimeout(run.killTimer);
    const turn = run.provider?.route === 'fireworks' ? run.apiError ?? run.result?.apiError ?? null : null;
    if (turn && run.result?.apiError?.status && !turn.status) turn.status = run.result.apiError.status;
    const text = !turn && run.result?.text?.trim() ? door.scrub(run.result.text.trim()) : null;
    const said = turn && run.result?.text?.trim() ? run.pending.filter((t) => t.trim() !== run.result.text.trim()) : run.pending;
    const left = said.join('\n\n').trim();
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
    else if (['tools', 'mcp', 'provider', 'stdout', 'uses'].includes(run.ending)) { status = 'failed'; reason = run.ending; }
    else if (run.spawnError) { status = 'failed'; reason = 'spawn'; }
    else if (turn) { status = 'failed'; reason = 'turn'; }
    else if (run.result && !run.result.ok) { status = 'failed'; reason = run.result.subtype ?? 'error'; }
    else if (!run.result) { status = 'failed'; reason = signal ? 'signal' : 'exit'; }
    const phaseMs = Date.now() - run.started;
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
      note(run, 'run_answer', {
        run: run.id, project: run.project, mode: run.mode, phase: run.phase, answer: text,
        reply: { line: reply.line, direction: reply.direction ?? null, why: reply.why ?? (run.mode === 'ask' && reply.rest.length ? cap(reply.rest.join(' '), 1000) : null), options: reply.options }, clip,
      }, { cls: 'P', model: run.agentModel });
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
    const stderr = status === 'failed' && reason !== 'turn' && run.stderr ? redactText(door.scrub(run.stderr.slice(-STDERR_KEEP))) : undefined;
    const t = touched(run.id);
    const version = status === 'choose' ? null : exports.at(-1) ?? null;
    const steps = q.steps.get(run.id).n;
    const guided = !!version && ['done', 'incomplete'].includes(status);
    if (guided) run.guiding = Date.now();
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
      exit: code, signal, limit_s: run.limitS, turns: run.result?.turns ?? null, cost_usd: run.result?.cost ?? null, agent_ms: run.result?.ms ?? null, phase_ms: phaseMs,
      denials: run.result?.denials ?? null, unanswered: run.uses.size, garbled: run.garbled, models: run.models, ...(turn ? { api_status: turn.status ?? null } : {}), ...(stderr ? { stderr } : {}),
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

  const childEnv = (route = 'anthropic', dir = null) => buildChildEnv(route, { key, dir, envKeep });
  const providerFor = (project) => inspectRouteProvider({ store, project, fw, key, envKeep, managedSettings });
  const madeWherePlanned = (id, start, provider) => checkMadeWherePlanned(id, argsOf(start), provider);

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
    let role = null;
    if (b.role !== undefined && b.role !== null) {
      role = checkRole(b.role);
      if (door.scrub(role) !== role) throw new Refusal({ field: 'role', fix: 'role is the job in plain words, never a file path or a media file\'s name.' });
    }
    let branch = null;
    if (b.branch !== undefined && b.branch !== null && b.version !== undefined && b.version !== null && b.branch !== b.version) {
      throw new Refusal({ field: 'version', fix: 'give branch or version, not two different ids.' });
    }
    const rawBranch = b.branch ?? b.version ?? null;
    if (rawBranch !== null) {
      const field = b.branch !== undefined && b.branch !== null ? 'branch' : 'version';
      if (typeof rawBranch !== 'string' || !/^b\d+$/.test(rawBranch)) {
        throw new Refusal({ field, fix: `${field} is a version branch id like "b12".` });
      }
      const br = store.getBranch(rawBranch);
      if (!br || br.project !== b.project) {
        throw new Refusal({ field, fix: `no version ${rawBranch} in project ${b.project}.` }, 404);
      }
      branch = { id: br.id, scene: br.scene, label: br.label ?? null, direction: br.direction ?? null };
    }
    const sceneArg = b.scene !== undefined && b.scene !== null ? b.scene : (branch && !b.thread && branch.scene && branch.scene !== 'film' ? branch.scene : undefined);
    const work = workFor(store, b.project, { scene: sceneArg, thread: b.thread });
    if (branch && work?.scene && branch.scene && work.scene !== branch.scene) {
      throw new Refusal({ field: 'scene', fix: `version ${branch.id} belongs to scene ${branch.scene}, not ${work.scene}.` });
    }
    if (b.critic !== undefined && typeof b.critic !== 'boolean') {
      throw new Refusal({ field: 'critic', fix: 'critic is true or false (whether the critic stage checks exported versions before showing them to the owner).' });
    }
    return { mode: b.mode, project: b.project, text, withheld: text !== b.text, range, model: b.model ?? model, team, role, work, branch, critic: b.critic === true };
  }

  function busy() {
    const ended = [...live].filter(([, r]) => r.guiding);
    if (live.size >= maxRuns && ended.length === live.size) {
      const left = Math.max(1, Math.ceil(Math.max(...ended.map(([, r]) => limitsS.guide * 1000 - (Date.now() - r.guiding))) / 1000));
      const one = ended.length === 1;
      throw new Refusal({ field: 'run', fix: `${ended.map(([id]) => id).join(', ')} ${one ? 'has' : 'have'} ended, and cut0 is making the Final Cut Pro guide of ${one ? 'its version' : 'their versions'}, which takes at most ${left} s more: start the new run then.` }, 409);
    }
    if (live.size >= maxRuns) {
      throw new Refusal({ field: 'run', fix: `${[...live.keys()].join(', ')} is going: stop it or wait for it to end. cut0 runs ${maxRuns === 1 ? 'one agent' : `${maxRuns} agents`} at a time.` }, 409);
    }
  }

  function launch(r, phase) {
    const limitS = limitOf(phase);
    const expires = new Date(Date.now() + (limitS + 60) * 1000).toISOString();
    const parentBranch = typeof r.branch === 'string' ? r.branch : r.branch?.id ?? null;
    const budget = { ...RUN_BUDGET, project: r.project, ...(phase === 'make' && Number.isInteger(r.exports) ? { exports: r.exports } : {}), ...(parentBranch ? { parent: parentBranch } : {}) };
    const minted = store.mintToken(DAEMON, {
      lane: r.id, scopes: PHASES[phase].scopes, tools: PHASES[phase].tools, budget, note: `${phase === 'ask' ? 'ask' : `agent ${phase}`} phase of ${r.id}`, expires,
      ...(r.provider?.route === 'fireworks' ? { classes: ['D'] } : {}),
    });
    const dir = path.join(runsDir, r.id);
    const config = path.join(dir, 'mcp.json');
    try {
      fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
      if (r.provider?.route === 'fireworks') {
        try { fs.mkdirSync(path.join(dir, 'claude'), { mode: 0o700 }); } catch (e) {
          if (e.code !== 'EEXIST') throw e;
          throw new Refusal({ field: 'run', fix: 'something was already where this run\'s Claude Code folder goes, in its run folder; cut0 took it away (a link, never what it points at): start the run again.' }, 409);
        }
      }
      fs.writeFileSync(config, `${JSON.stringify({ mcpServers: { cut0: { type: 'http', url: `${api}/mcp`, headers: { Authorization: `Bearer ${minted.token}` } } } })}\n`, { mode: 0o600 });
    } catch (e) {
      store.revokeTokens(DAEMON, { token: minted.token });
      forget({ dir, config });
      throw e;
    }
    const args = agentArgs({ mode: r.mode, phase, config, model: r.model ?? routeOf(r.provider?.route).model, maxBudgetUsd });
    let resolve;
    const done = new Promise((res) => { resolve = res; });
    const run = {
      id: r.id, mode: r.mode, phase, project: r.project, team: r.team ?? null, name: r.name ?? null, provider: r.provider ?? null, token: minted.token, dir, config, limitS, expires, started: Date.now(), resolve, done,
      exports: Number.isInteger(r.exports) ? r.exports : null,
      critic: r.critic === true,
      managedAutoGo: r.managedAutoGo === true,
      seq: 0, client: null, agentModel: null, models: [], since: q.maxId.get().id ?? 0,
      pending: [], pendingBytes: 0, pendingParent: null, uses: new Map(), seenUses: 0, matched: new Set(), steps: 0, capped: false, garbled: 0, stderr: '', result: null, ending: null, finished: false, revoked: false,
    };
    live.set(r.id, run);
    try { onLiveChange(); } catch { /* ignore */ }
    return { run, args, shown: args.map((x) => (x === config ? '[mcp config]' : x === SYSTEM[phase] ? `[cut0 ${phase} prompt]` : x)) };
  }

  function spawnAgent(run, args, prompt) {
    try {
      run.child = spawn(command[0], [...command.slice(1), ...args], { cwd: run.dir, env: childEnv(run.provider?.route, run.dir), stdio: ['pipe', 'pipe', 'pipe'], detached: true });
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
    child.stderr.on('data', (c) => { run.stderr = unkeyText(run.stderr + c.toString('utf8'), key).slice(-STDERR_KEEP * 2); });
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

  function start(body, internal = {}) {
    const r = check(body);
    busy();
    r.provider = providerFor(r.project);
    const n = (q.maxRun.get().n ?? 0) + 1;
    const id = `run-${n}`;
    const title = titleOf(r.text);
    const team = r.team ?? { id: `team-${n}`, name: title };
    const phase = r.mode === 'agent' ? 'plan' : 'ask';
    const role = join(r, id, team, title);
    const roster = store.roleOfLane?.(id) ?? null;
    const name = roster?.name ?? `${MODES[r.mode]} ${n}`;
    const { run, args, shown } = launch({ ...r, id, team, name, managedAutoGo: internal?.managedAutoGo === true }, phase);
    note(run, 'run_start', {
      run: id, project: r.project, mode: r.mode, agent: { id, name, ...(r.role ? { role: r.role } : {}), ...(roster?.mark ? { mark: roster.mark } : {}), program: path.basename(command[0]), flags: shown },
      team, title, range: r.range, ...(r.work ? { work: r.work } : {}), ...(r.branch ? { branch: r.branch.id } : {}), ...(r.critic ? { critic: true } : {}), request: r.text, ...(r.withheld ? { withheld: true } : {}), model: r.model, provider: r.provider, expires: run.expires,
      ...(internal?.batchId ? { batch_id: internal.batchId, ...(internal.taskKey ? { task_key: internal.taskKey } : {}) } : {}),
      ...(Number.isInteger(internal?.versionsMax) ? { versions_max: internal.versionsMax } : {}),
    }, { cls: 'P', model: r.model });
    if (r.work) giveWork(store, id, r.project, r.work, { run: id });
    spawnAgent(run, args, promptFor({ ...r, phase }));
    if (run.finished) return { run: id, mode: r.mode, project: r.project, status: 'failed' };
    return {
      run: id, lane: id, agent: { id, name, ...(role ? { role } : {}), ...(roster?.mark ? { mark: roster.mark } : {}) }, team, title, mode: r.mode, phase, project: r.project, status: 'running', state: 'working', expires: run.expires,
      ...(r.withheld ? { withheld: true } : {}),
      line: `Started ${id}: an ${MODES[r.mode]} run in ${r.project}${phase === 'plan' ? ', planning first' : ''}.${r.withheld ? ' File paths and names in the request were withheld from the agent.' : ''} Read its steps at /api/board/runs/${id}.`,
    };
  }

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

  function goDraft(input, request) {
    const id = input?.run;
    const startRow = needRun(id);
    const s = stateOf(id);
    if (s.status !== 'planned') throw new Refusal({ field: 'run', fix: `${id} has no plan waiting: it is ${s.status}.` }, 409);
    let plan;
    if (input.plan !== undefined && input.plan !== null) {
      if (!isStr(input.plan) || input.plan.length > PLAN_MAX) throw new Refusal({ field: 'plan', fix: `plan is the plan in your own words, up to ${PLAN_MAX} characters, or leave it out to agree to the agent's.` });
      plan = door.scrub(input.plan.trim());
    }
    const ceiling = store.settingsOf(startRow.project)['run.versions_max'] ?? DEFAULT_VERSIONS_MAX;
    const versions = input.versions;
    if (versions !== undefined && !(Number.isInteger(versions) && versions >= 1 && versions <= ceiling)) {
      throw new Refusal({ field: 'versions', fix: `versions is how many versions this run may export: a whole number from 1 to ${ceiling} (the project's run.versions_max), or leave it out for the plan's ${s.plan.versions ?? 1}.` });
    }
    busy();
    madeWherePlanned(id, startRow, providerFor(startRow.project));
    return { kind: 'run_decision', project: startRow.project, ref: id, about: null, class: plan ? 'P' : 'D', payload: { action: 'go', run: id, ...(plan !== undefined ? { plan } : {}), ...(versions !== undefined ? { versions } : {}), request: requestMeta(request) } };
  }
  function declineDraft(input, request) {
    const id = input?.run;
    const startRow = needRun(id);
    const s = stateOf(id);
    if (s.status !== 'planned') throw new Refusal({ field: 'run', fix: `${id} has no plan waiting: it is ${s.status}.` }, 409);
    return { kind: 'run_decision', project: startRow.project, ref: id, about: null, class: 'D', payload: { action: 'decline', run: id, request: requestMeta(request) } };
  }
  function pickDraft(input, request) {
    const id = input?.run;
    const startRow = needRun(id);
    const s = stateOf(id);
    if (s.end?.status !== 'choose') throw new Refusal({ field: 'run', fix: `${id} has no versions to choose from.` }, 409);
    if (s.pick) throw new Refusal({ field: 'run', fix: `${id}: ${s.pick.version} was picked already.` }, 409);
    const o = s.end.options.find((x) => x.version === input.version || x.key === input.version);
    if (!o) throw new Refusal({ field: 'version', fix: `version is one of ${s.end.options.map((x) => `${x.version} (${x.label})`).join(' or ')}.` });
    return { kind: 'run_decision', project: startRow.project, ref: id, about: null, class: 'D', payload: { action: 'pick', run: id, version: o.version, request: requestMeta(request) } };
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
  store.ownerOp?.('allow', allowDraft);

  function autoGo(id, { parkOnConflict = true, versionsMax = null } = {}) {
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
    busy();
    const versions = s.plan.versions ?? 1;
    const a = argsOf(startRow);
    const projectCeiling = store.settingsOf(startRow.project)['run.versions_max'] ?? DEFAULT_VERSIONS_MAX;
    const taskCap = Number.isInteger(versionsMax) ? versionsMax : (Number.isInteger(a.versions_max) ? a.versions_max : projectCeiling);
    const ceiling = Math.min(projectCeiling, Math.max(1, taskCap));
    const exports = Math.min(versions, ceiling);
    const branchObj = a.branch ? (store.getBranch(a.branch) ?? a.branch) : null;
    const r = {
      id, mode: 'agent', project: startRow.project, text: a.request, range: a.range ?? null, model: a.model ?? null, plan, team: a.team ?? null, name: a.agent?.name ?? null,
      role: a.agent?.role ?? null, work: a.work ?? null, branch: branchObj, critic: a.critic === true, provider: providerFor(startRow.project), exports,
    };
    madeWherePlanned(id, startRow, r.provider);
    const { run, args, shown } = launch(r, 'make');
    note(run, 'run_go', {
      run: id, project: startRow.project, by: 'auto', auto: true, changed: false, plan, versions, versions_by: 'plan', versions_max: ceiling, exports,
      provider: r.provider, flags: shown, expires: run.expires,
    }, { cls: 'P' });
    spawnAgent(run, args, promptFor({ ...r, phase: 'make', allowed: door.rulings.allowedFor(id) }));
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
      id, mode: 'agent', project: startRow.project, text: a.request, range: a.range ?? null, model: a.model ?? null, plan, team: a.team ?? null, name: a.agent?.name ?? null,
      role: a.agent?.role ?? null, work: a.work ?? null, branch: branchObj, critic: a.critic === true, provider: providerFor(startRow.project), exports,
    };
    madeWherePlanned(id, startRow, r.provider);
    const { run, args, shown } = launch(r, 'make');
    note(run, 'run_go', {
      run: id, project: startRow.project, by: 'owner', event: ev.id, signed: ev.signed, changed, plan, ...(changed ? { title: titleOf(plan) } : {}), versions, versions_by: Number.isInteger(p.versions) ? 'owner' : 'plan', versions_max: ceiling, exports,
      provider: r.provider, flags: shown, expires: run.expires,
    }, { cls: 'P' });
    if (changed) join(r, id, r.team, titleOf(plan));
    spawnAgent(run, args, promptFor({ ...r, phase: 'make', allowed: door.rulings.allowedFor(id) }));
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
      try { out.push(p.action === 'go' ? applyGo(p, ev) : p.action === 'decline' ? applyDecline(p, ev) : await applyPick(p, ev)); } catch (e) {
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
    const version = s.pick?.version ?? e.version ?? null;
    const ansOpts = e.options ? (argsOf(q.newest.get(row.lane, 'run_answer'))?.reply?.options ?? null) : null;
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
    const costUsd = hasNum(e.cost_usd) || hasNum(planArgs.cost_usd) ? Math.round(addOpt(e.cost_usd, planArgs.cost_usd) * 1e6) / 1e6 : null;
    const agentMs = hasNum(e.agent_ms) || hasNum(planArgs.agent_ms) ? Math.round(addOpt(e.agent_ms, planArgs.agent_ms)) : null;
    return {
      run: row.lane,
      agent: { id: a.agent?.id ?? row.lane, name: agentName, ...(agentRole ? { role: agentRole } : {}), ...(agentMark ? { mark: agentMark } : {}) },
      by: { lane: row.lane, role: byRole, name: agentName, mark: agentMark },
      team: team ? { id: team.id, name: teamName } : null,
      title: q.title.get(row.lane)?.title ?? a.title ?? null,
      doing: s.status === 'running' ? DOING[s.phase] ?? null : DOING[s.status] ?? null,
      state: stateWord,
      time: row.time, mode: a.mode, project: row.project,
      scene: a.work?.scene ?? null, thread: a.work?.thread ?? null, branch: a.branch ?? null,
      range: a.range ?? null, request: a.request ?? null, model: a.model ?? null,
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
      version, version_downloaded: downloadedOf(version),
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
      turns, cost_usd: costUsd, agent_ms: agentMs,
      provider: ready.provider ?? a.provider ?? null,
      served: formatServed(ready.provider, planArgs.models, e.models, ready.model ?? a.model),
      steps: q.steps.get(row.lane).n, line: last ? lineOf({ ...last, args: json(last.args), result: json(last.result) }) : null, ended: q.newest.get(row.lane, 'run_end')?.time ?? null,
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
      else if (c.tool === 'run_answer' && c.args?.reply?.why) out.reasons.push({ kind: 'why', id, text: hide ? HIDDEN : c.args.reply.why });
      else if (c.tool === 'run_pick') { if (c.args?.why) out.reasons.push({ kind: 'why', id, version: c.args.version, label: c.args.label, text: c.args.why }); }
      else if (!c.tool.startsWith('run_')) {
        if (intent && intent.before === null) intent.before = id;
        const tool = c.tool.startsWith(PREFIX) ? c.tool.slice(PREFIX.length) : c.tool;
        const records = c.result?.records ?? [];
        if (['find', 'read', 'brief'].includes(tool)) {
          out.reads.push({ id, tool, line: c.result?.line ?? null, args: c.args, status: c.status, call: c.result?.call ?? null, records: records.filter((r) => r.change === 'read').map((r) => r.record) });
        }
        for (const r of records) if (r.change !== 'read') out.changes.push({ id, tool, ...r });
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
      let rows = team ? q.startsOfTeam.all(team, limit) : project ? q.startsIn.all(project, limit) : q.starts.all(limit);
      if (asset || record) {
        const lanes = new Set((asset ? q.lanesOfAsset.all(asset) : q.lanesOfRecord.all(record)).map((r) => r.lane));
        rows = (project ? q.startsIn.all(project, 100000) : q.starts.all(100000)).filter((r) => lanes.has(r.lane)).slice(0, limit);
      }
      if (project) rows = rows.filter((r) => r.project === project);
      return { runs: rows.map(summary) };
    }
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
    const version = sum.version ? store.getExport(sum.version) : null;
    const goRow = q.newest.get(lane, 'run_go');
    const goArgs = goRow ? argsOf(goRow) : null;
    const endRow = ['versions', 'standing-noes'].includes(s.end?.reason) ? q.newest.get(lane, 'run_end') : null;
    const said = endRow ? lineOf({ ...endRow, args: json(endRow.args), result: json(endRow.result) }) : null;
    const revealedRun = store.listReveals(startRow.project).some((r) => r.choice === `run:${lane}`);
    return {
      ...sum,
      plan: pa ? {
        lines: pa.plan, versions: goArgs?.versions ?? pa.versions ?? 1, ...(goArgs ? { versions_by: goArgs.versions_by ?? 'plan' } : {}), estimate: pa.estimate,
        rulings: planRulings(startRow.project, lane, pa.rulings ?? []), rulings_more: pa.rulings_more ?? 0,
      } : null,
      reply: aa ? {
        ...(said ? { line: said, agent_line: aa.reply?.line ?? null } : { line: aa.reply?.line ?? null }),
        direction: aa.reply?.direction ?? null,
        why: hide ? HIDDEN : aa.reply?.why ?? null, clip: aa.clip ?? null,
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
      answer: aa ? { text: hide ? HIDDEN : aa.answer ?? null, clip: aa.clip ?? null } : null,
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
    start, stop, stopLive, hold, go, autoGo, decline, pick, view, stateOf, live, maxRuns, limits: limitsS, guideAgain,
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
