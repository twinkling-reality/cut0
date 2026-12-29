// Owner run decisions (go, decline, pick, again, allow), auto-start, and post-commit handlers.
import { Refusal, isStr, OWNER, requestMeta } from '../refusal.mjs';
import { checkRunLimit, leftFor, usd } from '../run-cost.mjs';
import { titleOf } from '../runner-stream.mjs';
import { DEFAULT_VERSIONS_MAX, PLAN_MAX, promptFor } from './prompts.mjs';

export function createRunnerDecisions({
  store, door, q, maxRuns, batchMaxRuns, model,
  stateOf, needRun, costOf, limitNow, limitOfRun, askedAs, againWith,
  clearAutoStart, busy, providerFor, launch, spawnAgent, join, note, runOf,
  touched, guideOf, planRulings, versionOf, openNotesFor, start, argsOf, json,
}) {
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

  const picking = new Set();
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

  return { askAgain, autoGo, applied, go, decline, pick };
}
