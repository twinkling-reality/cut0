// Runs: cut0 runs an agent for the owner. The owner asks in plain words in one of two modes:
// Ask (an answer, with a short clip of their own footage when one shows it; nothing changes) or
// Agent (the agent makes the change, which arrives as a new timeline version: an FCPXML export,
// never an edit to the project the owner has open).
//
// An Agent run has two phases (plan -> wait -> make). Stream parsing and step accounting live in
// runner-stream.mjs; provider inspection and managed-settings validation live in runner-route.mjs;
// prompts, suggestions, views, and decisions live in runner/.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { Refusal, checkProjectId, isStr } from './refusal.mjs';
import { workFor, giveWork } from './scene-work.mjs';
import { THREAD_ID } from './scenes.mjs';
import { DAEMON } from './store.mjs';
import { parseSubject } from './records.mjs';
import { lineFor } from './activity-lines.mjs';
import { redactText } from './redact.mjs';
import { checkRole } from './roles.mjs';
import { agentCommand } from './agent-program.mjs';
import { activeProfile } from './agent-profiles.mjs';
import { COST_RANGE, COST_SETTING, checkRunLimit, costLimit, costOfRows, leftFor, paidBy, round as roundUsd, usd } from './run-cost.mjs';
import { guideForVersion } from './fcp/guides.mjs';
import { reviewVersion } from './critic.mjs';
import { briefOpenNotes } from './notes.mjs';
import { checkAskAt, checkTargetLane } from './agent-asks.mjs';
import { askPoints } from './ask-techniques.mjs';
import {
  ENV_KEEP, MANAGED_SETTINGS,
  managedOf, providerOf, buildChildEnv, inspectRouteProvider,
} from './runner-route.mjs';
import {
  MAX_LINE_BYTES, PENDING_MAX, USES_KEPT, USES_MAX,
  useName, cap, mediaKey, unkeyText, stepsOf, parseReply, versionsOf, planOf, titleOf,
  attachStdoutReader, createStreamHandler,
} from './runner-stream.mjs';
import {
  MODES, PHASES, RUN_BUDGET, DEFAULT_VERSIONS_MAX, DEFAULT_LIMITS, DEFAULT_BATCH_MAX_RUNS,
  PHASE_MODELS, resolvePhaseModel, SYSTEM, promptFor, agentArgs,
  TEXT_MAX, STDERR_KEEP, RUN_ID, TEAM_ID, ASK_THREAD_ID, VERSION_REF_ID, MODEL, TOUCHED_MAX, HISTORY_TURNS_MAX,
} from './runner/prompts.mjs';
import { createSuggestHelper } from './runner/suggest.mjs';
import { createRunnerViews } from './runner/views.mjs';
import { createRunnerDecisions } from './runner/decisions.mjs';

export {
  ENV_KEEP, MAX_LINE_BYTES, PENDING_MAX, USES_KEPT, USES_MAX,
  stepsOf, parseReply, versionsOf, planOf, titleOf,
  MANAGED_SETTINGS, managedOf, providerOf,
  MODES, PHASES, RUN_BUDGET, DEFAULT_VERSIONS_MAX, DEFAULT_LIMITS, DEFAULT_BATCH_MAX_RUNS,
  PHASE_MODELS, resolvePhaseModel, SYSTEM, promptFor, agentArgs,
};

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
  const { clipOf, suggestOf } = createSuggestHelper({ store, door, q, getAsset });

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
      const freeList = [...named];
      options = reply.options.map((o) => {
        const i = freeList.findIndex((x) => x.name.trim().toLowerCase() === o.label.trim().toLowerCase());
        const x = i >= 0 ? freeList.splice(i, 1)[0] : null;
        return { key: o.key, label: o.label, direction: o.direction ?? null, version: x?.id ?? null };
      });
      for (const o of options) if (!o.version) o.version = freeList.shift()?.id ?? null;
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
        decisions.autoGo(id);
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
        const startRow = q.start.get(lane);
        const sa = argsOf(startRow);
        const planRow = q.newest.get(lane, 'run_plan');
        const pa = argsOf(planRow);
        const startsAt = typeof pa.starts_at === 'string' ? pa.starts_at : null;
        const at = startsAt ? Date.parse(startsAt) : NaN;
        if (!sa.batch_id && (store.settingsOf(startRow.project)['run.start_after_s'] ?? 0) > 0 && Number.isFinite(at) && at > nowMs) {
          scheduleAutoStart(lane, startRow.project, at - nowMs, startsAt);
        }
        continue;
      }
      const startRow = q.start.get(lane);
      const a = argsOf(startRow);
      try { store.revokeTokens(DAEMON, { lane }); } catch (e) { log(`runner: revoke ${lane}: ${e.message}`); }
      const t = touched(lane);
      note(runOf(startRow), 'run_end', {
        run: lane, project: startRow.project, mode: a.mode, status: 'interrupted', version: q.exports.all(lane).at(-1)?.record ?? null, steps: q.steps.get(lane).n,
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

  function busy(capRuns = maxRuns) {
    const limit = Math.max(1, Math.floor(Number(capRuns) || maxRuns));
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
      if (decisions.askAgain(body.again, r.limitUsd).startRow.project !== r.project) throw new Refusal({ field: 'again', fix: `${body.again} works in another film: again is the run of this one that is asked again.` });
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
    return decisions.decline(body, request);
  }

  // What a run cost: what its program said, whether it said it of every phase, and what it counts as.
  function costOf(id) {
    const row = q.start.get(id);
    const of = (tool) => { const r = q.newest.get(id, tool); return r ? argsOf(r) : null; };
    return costOfRows({ start: argsOf(row), plan: of('run_plan'), go: of('run_go'), end: of('run_end'), limit: costLimit(store.settingsOf(row.project)) });
  }
  // The limit a planned run has now: the one given for that run alone, else the project's as it stands.
  const limitNow = (startRow) => { const a = argsOf(startRow); return a.limit_by === 'run' ? a.limit_usd : costLimit(store.settingsOf(startRow.project)); };
  // The limit a run had: of its change once that was agreed to, else of its start.
  const limitOfRun = (row) => argsOf(q.newest.get(row.lane, 'run_go')).limit_usd ?? argsOf(row).limit_usd ?? null;
  // The run that stands for one its limit ended, or null when that one can be asked again.
  function askedAs(startRow) {
    const as = q.askedAgain.get(startRow.project, startRow.time, startRow.lane)?.lane ?? null;
    if (!as) return null;
    const { status, end } = stateOf(as);
    return ['running', 'planned', 'held', 'choose', 'done'].includes(status) || end?.reason === 'cost' ? as : null;
  }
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
  function planRulings(project, lane, list) {
    const allowedHere = new Set(door.rulings.allowedFor(lane));
    return list.map((x) => {
      const standing = !!door.rulings.reaching(project, x.ruling);
      const allowed = allowedHere.has(x.ruling);
      return { ...x, standing, allowed, ...(x.enforced && standing && !allowed ? { allow: { op: 'allow', ruling: x.ruling, run: lane } } : {}) };
    });
  }

  const decisions = createRunnerDecisions({
    store, door, q, maxRuns, batchMaxRuns, model,
    stateOf, needRun, costOf, limitNow, limitOfRun, askedAs, againWith,
    clearAutoStart, busy, providerFor, launch, spawnAgent, join, note, runOf,
    touched, guideOf, planRulings, versionOf, openNotesFor, start, argsOf, json,
  });
  const views = createRunnerViews({
    store, db, door, q, live, autoStarts, command, why,
    stateOf, costOf, limitNow, limitOfRun, askedAs, againWith, paidOf, lineOf, argsOf, json, planRulings,
  });

  async function stopLive(id) {
    const run = live.get(id);
    if (!run) return false;
    clearAutoStart(id);
    kill(run, 'stopped');
    await run.done;
    return true;
  }

  return {
    start, stop, stopLive, hold,
    go: decisions.go, autoGo: decisions.autoGo, decline: decisions.decline, pick: decisions.pick,
    view: views.view, stateOf, costOf, live, maxRuns, batchMaxRuns, limits: limitsS, guideAgain,
    async written(list) { const runs = await decisions.applied(list); return runs.length ? { runs } : {}; },
    async owner(what, body, request) {
      if (what === 'run') return { status: 202, body: start(body) };
      if (what === 'run/go') return { status: 202, body: await decisions.go(body ?? {}, request) };
      if (what === 'run/decline') return { status: 200, body: await decisions.decline(body ?? {}, request) };
      if (what === 'run/pick') return { status: 200, body: await decisions.pick(body ?? {}, request) };
      if (what === 'run/hold') return { status: 200, body: hold(body ?? {}) };
      if (what === 'run/stop') return { status: 200, body: await stop(body, request) };
      return undefined;
    },
    waiting: views.waiting,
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
