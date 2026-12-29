// Board read projections for runner runs, cost views, trace details, and waiting plans.
import { Refusal, checkProjectId } from '../refusal.mjs';
import { THREAD_ID } from '../scenes.mjs';
import { COST_RANGE, COST_SETTING, DEFAULT_COST_MAX_USD, costLimit, costsOf } from '../run-cost.mjs';
import { HIDDEN, runWaits } from '../reasons.mjs';
import { formatServed } from '../runner-route.mjs';
import { PREFIX, buildTraceView } from '../runner-stream.mjs';
import { MODES, TEAM_ID, ASK_THREAD_ID, VERSION_REF_ID } from './prompts.mjs';

const DOING = {
  ask: 'Looking for the answer', plan: 'Planning the change', make: 'Making the change',
  planned: 'Waiting for the owner to agree to the plan', choose: 'Waiting for the owner to pick a version',
  held: 'Held back by critic',
};

export function createRunnerViews({
  store, db, door, q, live, autoStarts, command, why,
  stateOf, costOf, limitNow, limitOfRun, askedAs, againWith, paidOf, lineOf, argsOf, json, planRulings,
}) {
  const downloadedOf = (id) => (id ? store.getExport(id)?.downloaded ?? null : null);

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

  function waiting() {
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
  }

  return { summary, work, costView, view, waiting };
}
