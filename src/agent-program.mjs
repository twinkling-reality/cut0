// Which agent program cut0 starts, decided in this one place: for Ask and Agent runs (runner.mjs) and
// for stills described by Claude (vlm.mjs). A real agent spends the money of whoever is signed in to
// it, so cut0 starts the one on this Mac only for a person's own cut0, by `cut0 serve`. Whatever else
// starts a daemon names the program, or gets none.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Refusal } from './refusal.mjs';

export const USUAL_AGENT = 'claude';
const STEP = `To let it, start cut0 with --agent ${USUAL_AGENT}; its runs can cost money.`;

const realOf = (p) => { try { return fs.realpathSync(p); } catch { return path.resolve(p); } };
// Where made-up films are made: the system's temp folders, under whatever name they are reached.
const tempRoots = () => [...new Set([os.tmpdir(), '/tmp', '/var/folders', '/var/tmp'].flatMap((p) => [p, realOf(p)]))];
const isIn = (dir, root) => { const r = path.relative(root, dir); return !r.startsWith('..') && !path.isAbsolute(r); };
const inTemp = (dir) => [path.resolve(dir), realOf(dir)].some((d) => tempRoots().some((root) => isIn(d, root)));

// Why this is a trial and no person's own cut0, or null: Node's test runner started it, here or further
// up, or its data folder is in a temp folder.
export function trialOf({ dataDir = null, env = process.env } = {}) {
  if (env.NODE_TEST_CONTEXT !== undefined) return 'it was started by a test';
  if (dataDir && inTemp(dataDir)) return 'its data folder is in the temp folder, where trial films are';
  return null;
}

// named: the program and its first arguments, as a list, when whoever starts the daemon names one.
// usual: it is a person's own cut0 (`cut0 serve`), which starts the one on this Mac when none is named.
// { command, key, why }: command is null when no agent may start, and why says so in one line; key is the
// person's ANTHROPIC_API_KEY, for the calls cut0 makes to Claude itself, and null in any trial.
export function agentProgram({ named = null, usual = false, dataDir = null, env = process.env } = {}) {
  const trial = trialOf({ dataDir, env });
  const key = usual && !trial ? env.ANTHROPIC_API_KEY ?? null : null;
  if (named !== null && named !== undefined) {
    if (!Array.isArray(named) || !named.length || named.some((x) => typeof x !== 'string' || !x)) throw new Refusal({ field: 'agent', fix: 'the agent is a program: its name or path, then its first arguments, e.g. ["claude"].' });
    return { command: [...named], key, why: null };
  }
  if (!usual) return { command: null, key: null, why: 'cut0 starts no agent here: whatever started it named none.' };
  if (trial) return { command: null, key: null, why: `cut0 starts no agent here: ${trial}. ${STEP}` };
  return { command: [USUAL_AGENT], key, why: null };
}

// The program to start, or a refusal that says why there is none. agent: what agentProgram gave.
export function agentCommand(agent) {
  if (agent?.command?.length) return agent.command;
  throw new Refusal({ field: 'agent', fix: agent?.why ?? 'cut0 starts no agent here: whatever started it named none.' }, 409);
}

// What cut0 says of it as it starts.
export const agentLine = (agent, limit = '') => (agent.command
  ? `Ask and Agent runs start ${agent.command[0]} on your own account: each can cost money${limit}. To use another program: --agent <program>.`
  : `no Ask or Agent run can start: ${agent.why}`);
