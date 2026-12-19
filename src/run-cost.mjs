// What one Ask or Agent run may spend, and the words cut0 says of it before, at the plan and after.
// A run spends from the account of whoever is signed in to the agent program. cut0 gives the program
// the limit (--max-budget-usd) and reads what the program reports at the end of each phase; in between
// it cannot see the spending, so a program that does not know that option is held by its time alone.
import { Refusal } from './refusal.mjs';
import { USUAL_AGENT } from './agent-program.mjs';

// The owner setting, in whole dollars, and the same for one run alone (cost_max_usd at its start or its go).
export const COST_SETTING = 'run.cost_max_usd';
export const COST_RANGE = Object.freeze({ min: 1, max: 100 });
// The limit of a run, its plan and its change together, while the owner has set none. It is a choice and
// batch may spend unless told otherwise (DEFAULT_BATCH_LIMITS.max_cost_usd, 25). The owner sets their own
// from what their runs really cost, which costsOf gives.
export const DEFAULT_COST_MAX_USD = 5;
// Under this much left, no phase is started.
const LEAST_USD = 0.01;

const isUsd = (x) => typeof x === 'number' && Number.isFinite(x) && x >= 0;
export const round = (x) => Math.round(x * 1e6) / 1e6;
export const usd = (x) => `$${Number.isInteger(x) ? x : x > 0 && x < 0.01 ? round(x) : x.toFixed(2)}`;

export function costLimit(settings = {}, { run = null } = {}) {
  return run ?? settings[COST_SETTING] ?? DEFAULT_COST_MAX_USD;
}

export function checkRunLimit(value, field = 'cost_max_usd') {
  if (value === undefined || value === null) return null;
  if (!Number.isInteger(value) || value < COST_RANGE.min || value > COST_RANGE.max) throw new Refusal({ field, fix: `${field} is the most this one run may cost, in whole dollars from ${COST_RANGE.min} to ${COST_RANGE.max}; leave it out for the project's ${COST_SETTING}.` });
  return value;
}

// The limit a run is offered when the one it has is used up: its own again, over what it has spent.
const moreFor = (limit, spent) => Math.min(COST_RANGE.max, Math.ceil(spent) + limit);
export function leftFor(id, limit, spent) {
  const left = Math.floor(round(limit - (isUsd(spent) ? spent : 0)) * 100) / 100;
  if (left >= LEAST_USD) return left;
  throw new Refusal({ field: 'cost_max_usd', fix: `the plan of ${id} cost ${usd(spent)}, and the limit of this run is ${usd(limit)}. Agree to it with a higher limit for this run, e.g. {"run": "${id}", "cost_max_usd": ${moreFor(limit, spent)}}, or say no to it.` }, 409);
}

// Whose account a run is paid from, as far as cut0 knows it.
const accountOf = (program, route) => (route === 'fireworks' ? 'Fireworks' : program === USUAL_AGENT ? 'Claude' : null);
const NO_BILL = 'On a plan with no bill for each run, that is what it would have cost.';
// The example film's agent is a stand-in that asks no model (demo.mjs): nobody's money.
export const FREE_LINE = 'Ask and Agent runs start the example film\'s stand-in: it asks no model and costs nothing.';
const FREE_SHORT = 'The example film\'s stand-in answers, at no cost';
// line says it whole; short is the one line the board has room for: before a run beside the ask box, and at
// a plan that waits. go_usd: the higher limit to agree to a plan with, once it has used up its own.
export function paidBy({ program, route = 'anthropic', limit_usd, spent_usd = null, plan = false, free = false }) {
  if (free) return { account: null, program: null, limit_usd: null, free: true, ...(plan ? { spent_usd: null, left_usd: null } : {}), line: FREE_LINE, short: FREE_SHORT };
  const account = accountOf(program, route);
  const on = account ? `on your own ${account} account, with ${program}` : `with ${program}, on the account it is signed in to`;
  const left = plan && isUsd(spent_usd) ? Math.max(0, round(limit_usd - spent_usd)) : null;
  const line = plan
    ? `Making it runs ${on}. ${left === null ? `The run stops at ${usd(limit_usd)}, its plan included.` : `The plan cost ${usd(spent_usd)} of the run's limit of ${usd(limit_usd)}, ${left < LEAST_USD ? 'so nothing is left: agree to it with a higher limit for this run' : `so ${usd(left)} is left`}.`} ${NO_BILL}`
    : `It runs ${on}, and stops at ${usd(limit_usd)}. ${NO_BILL}`;
  const none = left !== null && left < LEAST_USD;
  const short = !plan ? `${account ?? program} answers, on ${account ? 'your account' : 'the account it uses'}, at most ${usd(limit_usd)}`
    : left === null ? `At most ${usd(limit_usd)}, the plan included` : none ? `The plan cost ${usd(spent_usd)}, nothing is left` : `The plan cost ${usd(spent_usd)}, at most ${usd(left)} more`;
  return { account, program, limit_usd, ...(plan ? { spent_usd: isUsd(spent_usd) ? spent_usd : null, left_usd: left, ...(none ? { go_usd: moreFor(limit_usd, spent_usd) } : {}) } : {}), line, short };
}

// What the runs that reported a cost really cost: how many, the middle one and the highest. Null while
// there is none. costs: dollars, one for each run that ended.
export function costsOf(costs) {
  const list = costs.filter((x) => isUsd(x) && x > 0).sort((a, b) => a - b);
  if (!list.length) return null;
  const mid = list.length >> 1;
  return { runs: list.length, middle_usd: round(list.length % 2 ? list[mid] : (list[mid - 1] + list[mid]) / 2), highest_usd: round(list.at(-1)) };
}
