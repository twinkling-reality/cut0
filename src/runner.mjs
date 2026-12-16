// Runs: cut0 runs an agent for the owner. The owner asks in plain words in one of two modes:
// Ask (an answer, with a short clip of their own footage when one shows it; nothing changes) or
// Agent (the agent makes the change, which arrives as a new timeline version: an FCPXML export,
// never an edit to the project the owner has open).
//
// An Agent run has two phases. In the plan phase the agent may only look; it replies with a plan
// of at most two lines in Final Cut Pro's own words (what moves, which clips), and cut0 adds a
// third with roughly how long it takes, from past runs. The run then waits: the owner agrees
// (run/go), changes the plan in their own words (run/go with plan), or says no (run/stop). In the
// make phase the agent makes the change and ends with one done line naming the control and the
// value, with its reason kept behind it. When the change needs the owner's call, it exports two
// versions named by technique, and the reason of each is given only after the owner picks one
// (run/pick). The owner's yes and pick are owner events (run_decision) written through begin and
// finish like any other owner write: once a passkey is enrolled, they need its signature.
//
// Each run records where its model calls go: the provider host and model, from the environment
// and Claude Code's managed settings before it starts and from the stream's first event once it
// does. The owner setting run.provider (per project: "anthropic" or "any", any by default) stops a
// run before it starts, or as soon as its first event says otherwise, when it would use another.
//
// Each run is its own lane, run-<n>, and so a stable agent id, with a display name ("Agent 4")
// and a title from the owner's words. Runs for one request share a team (team-<n>): a run joins
// one with "team" when it starts. A run started with a role joins as that role (roles.mjs), with
// its title as the title of its work and its team's first title as the team's goal. The lane has
// a token minted for each phase alone: short-lived, scoped to the phase (Ask and plan: read;
// with an MCP config that names only cut0's door and that token, no built-in tools and an
// allowlist of cut0's tools. The request goes in on stdin, never on the command line. The child
//
// Every step goes into the activity log as it happens (external rows, via runner), each with a
// plain line from the shared templates (src/activity-lines.mjs), never a model's words: run_start;
// run_ready (what the agent was given); the agent's own text before a tool call, kept as its
// stated intent (run_intent, class P); each tool call when its result comes back, linked to the
// door's own row of that call, with the records it changed and the media and time ranges it
// touched; run_plan, run_go, run_answer and run_pick; and run_end with the status, the new
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { Refusal, checkProjectId, isStr, MAX_JSON_DEPTH, jsonDepthOver } from './refusal.mjs';
import { workFor, giveWork } from './scene-work.mjs';
import { DAEMON, OWNER, requestMeta } from './store.mjs';
import { parseSubject, settingsClash, readTime, round6 } from './records.mjs';
import { Q, readTv } from './time.mjs';
import { parseRef } from './preview-plan.mjs';
import { lineFor, word, servedWords } from './activity-lines.mjs';
import { redactText, SECRET } from './redact.mjs';
import { checkRole } from './roles.mjs';
import { HIDDEN, answerHidden, runWaits } from './reasons.mjs';
import { guideForVersion, GUIDE_MS } from './fcp/guides.mjs';
import { ASK_AFTER } from './rulings.mjs';
import { treesOf } from './trees.mjs';

export const MODES = { ask: 'Ask', agent: 'Agent' };
// What each phase may do. Ask and plan only look; make proposes and exports.
export const PHASES = {
  ask: { scopes: ['read'], tools: ['find', 'read', 'brief'] },
  plan: { scopes: ['read'], tools: ['find', 'read', 'brief'] },
  make: { scopes: ['read', 'propose', 'export'], tools: ['find', 'read', 'brief', 'propose', 'export_fcpxml'] },
};
export const MODE_SCOPES = { ask: PHASES.ask.scopes, agent: PHASES.make.scopes };
export const MODE_TOOLS = { ask: PHASES.ask.tools, agent: PHASES.make.tools };
const PREFIX = 'mcp__cut0__';
// Built-in tools that reach only the MCP servers in the config, or nothing: a run may list them.
// Any other tool in the agent's list ends the run before it starts work.
const QUIET_TOOLS = new Set(['ListMcpResourcesTool', 'ReadMcpResourceTool', 'ToolSearch', 'StructuredOutput']);
export const RUN_BUDGET = { posts_per_hour: 0, claims_per_hour: 500, calls_per_minute: 120 };
// The most versions one run makes unless the owner sets run.versions_max: the board shows up to
// four versions of a scene side by side.
export const DEFAULT_VERSIONS_MAX = 4;
// Time limits in seconds: ask, plan, agent (the make phase), the guide of a run's version, and how
// soon the owner's read makes again a guide that was not made.
export const DEFAULT_LIMITS = { ask: 300, plan: 300, agent: 900, guide: GUIDE_MS / 1000, again: 60 };
// What the child's environment keeps from the daemon's. Nothing else passes.
export const ENV_KEEP = ['HOME', 'USER', 'LOGNAME', 'PATH', 'SHELL', 'LANG', 'LC_ALL', 'LC_CTYPE', 'TMPDIR', 'TZ', 'ANTHROPIC_API_KEY', 'CLAUDE_CONFIG_DIR'];
const TEXT_MAX = 4000;
const PLAN_MAX = 1000;
const PLAN_LINES = 2;
const LINE_MAX = 200;
const PLAN_LINE_MAX = 300;
const TITLE_MAX = 60;
const STDERR_KEEP = 4000;
const RUN_ID = /^run-[1-9]\d{0,8}$/;
const TEAM_ID = /^team-[1-9]\d{0,8}$/;
const VERSION_ID = /^x[1-9]\d{0,11}$/;
const MODEL = /^[A-Za-z0-9][A-Za-z0-9._[\]-]{0,79}$/;
const RANGE_IN_TEXT = /cut0:\/\/range\/a[0-9a-f]{16}\/\d+(?:\/\d+)?s?-\d+(?:\/\d+)?s?/;
const STEP_PAGE = 500;
const MODELS_MAX = 200;
const TOUCHED_MAX = 200;
// Bounds on what one phase's child stream may hold in memory: each stdout line, the intent text
// buffered before a call, the tool calls kept as steps (every tool_use event counts, duplicate ids
// included), and the most tool_use events accepted in a phase before the child is killed.
export const MAX_LINE_BYTES = 8 * 1024 * 1024;
export const PENDING_MAX = 64 * 1024;
export const USES_KEPT = 500;
export const USES_MAX = 2000;
// The runner's own rows are named run_..., and some of them are a run's state (activity.mjs): an
// agent's tool call of such a name is kept as agent:<name>, so no agent writes one.
const useName = (name) => (name.startsWith('run_') ? `agent:${name}` : name);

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

export function promptFor({ mode, phase = null, project, range = null, text, plan = null, role = null, exports = null, allowed = [], work = null }) {
  const ph = phaseOf(mode, phase);
  return [
    `Mode: ${MODES[mode]}`, ...(mode === 'agent' ? [`Phase: ${ph}`] : []), ...(role ? [`Role: ${role}`] : []), `Project: ${project}`,
    ...(work?.scene ? [`Scene: ${work.scene}`] : []), ...(work?.thread ? [`Thread: ${work.thread}`] : []), ...(range ? [`Range: ${range}`] : []), 'Request:', text,
    ...(ph === 'make' && plan ? ['', 'Plan the owner agreed to:', plan] : []),
    ...(ph === 'make' && Number.isInteger(exports) ? ['', `Versions this run may export: ${exports}.`] : []),
    ...(ph === 'make' && allowed.length ? ['', `The owner allowed these standing noes for this run: ${allowed.join(', ')}.`] : []),
  ].join('\n');
}

// The flags of `claude` for a run, as checked against `claude --help` (version 2.1.346):
//   -p                          headless: print and exit; the prompt comes on stdin
//   --output-format stream-json one JSON event per line, as it happens (with --verbose)
//   --mcp-config <file>         the MCP servers: cut0's door alone, with the run's token
//   --strict-mcp-config         no other MCP server, from any settings file
//   --tools ""                  no built-in tools: no shell, no file tools, no web
//   --allowedTools <list>       cut0's tools for the phase, approved without a prompt
//   --permission-mode dontAsk   anything not approved is denied, never asked
//   --permission-prompts none   nobody answers a permission prompt: it is denied
//   --restricted                no user, project or local settings, so no hooks or plugins
//   --no-session-persistence    no session transcript on disk
//   --disable-slash-commands    no skills or commands
//   --system-prompt <text>      cut0's own instructions for the phase
//   --model, --max-budget-usd   when the owner or the daemon names them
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

const str = (v) => (typeof v === 'string' ? v : null);
const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const textOf = (c) => (typeof c === 'string' ? c : Array.isArray(c) ? c.filter((b) => b?.type === 'text' && typeof b.text === 'string').map((b) => b.text).join('\n') : '');

// The HTTP status of an API error the CLI reports ("API Error: 401 ..."), or null.
const apiStatus = (t) => { const m = /\bAPI Error:?\s*(\d{3})\b/.exec(typeof t === 'string' ? t : ''); return m ? Number(m[1]) : null; };

// One event of Claude Code's stream-json output as the steps the runner acts on. Anything it does
export function stepsOf(ev, { routed = false } = {}) {
  if (!ev || typeof ev !== 'object') return [];
  if (ev.type === 'system' && ev.subtype === 'init') {
    return [{
      kind: 'init', model: str(ev.model), tools: Array.isArray(ev.tools) ? ev.tools.filter((t) => typeof t === 'string') : null,
      mcp: Array.isArray(ev.mcp_servers) ? ev.mcp_servers.map((s) => ({ name: str(s?.name), status: str(s?.status) })) : null,
      permission: str(ev.permissionMode), version: str(ev.claude_code_version),
      served: typeof ev.served_by_anthropic === 'boolean' ? ev.served_by_anthropic : null, keySource: str(ev.apiKeySource),
    }];
  }
  if (routed && ev.type === 'assistant' && (ev.isApiErrorMessage === true || typeof ev.error === 'string')) return [{ kind: 'api_error', status: apiStatus(textOf(ev.message?.content)) }];
  if (ev.type === 'assistant' || ev.type === 'user') {
    const c = ev.message?.content;
    const blocks = Array.isArray(c) ? c : typeof c === 'string' && ev.type === 'assistant' ? [{ type: 'text', text: c }] : [];
    const parent = typeof ev.parent_tool_use_id === 'string' && ev.parent_tool_use_id ? { parent_tool_use_id: ev.parent_tool_use_id } : {};
    const out = [];
    for (const b of blocks) {
      if (routed && ev.type === 'assistant' && b?.type === 'text' && typeof b.text === 'string' && /^\s*API Error\b/.test(b.text)) out.push({ kind: 'api_error', status: apiStatus(b.text) });
      else if (ev.type === 'assistant' && b?.type === 'text' && typeof b.text === 'string' && b.text.trim()) out.push({ kind: 'text', text: b.text, ...parent });
      else if (ev.type === 'assistant' && b?.type === 'tool_use' && typeof b.id === 'string' && typeof b.name === 'string') {
        out.push({ kind: 'tool_use', id: b.id, name: b.name, input: b.input && typeof b.input === 'object' && !Array.isArray(b.input) ? b.input : {}, ...parent });
      } else if (ev.type === 'user' && b?.type === 'tool_result' && typeof b.tool_use_id === 'string') {
        out.push({ kind: 'tool_result', id: b.tool_use_id, error: b.is_error === true, text: textOf(b.content), ...parent });
      }
    }
    return out;
  }
  if (ev.type === 'result') {
    const success = ev.subtype === undefined || ev.subtype === 'success';
    const failedTurn = routed && (ev.terminal_reason === 'api_error' || (ev.is_error === true && success));
    return [{
      kind: 'result', ok: ev.is_error !== true && !failedTurn && success, subtype: str(ev.subtype),
      ...(failedTurn ? { apiError: { status: apiStatus(ev.result) } } : {}),
      text: str(ev.result), cost: num(ev.total_cost_usd), turns: Number.isInteger(ev.num_turns) ? ev.num_turns : null, ms: num(ev.duration_ms),
      denials: Array.isArray(ev.permission_denials) ? ev.permission_denials.length : null,
    }];
  }
  return [];
}

const clean = (l) => l.replace(/^\s*(?:[-*•]|\d+[.)])\s+/, '').replace(/\*\*|__|`/g, '').trim();
const cap = (s, n = LINE_MAX) => (s.length > n ? s.slice(0, n).replace(/\s+\S*$/, '') || s.slice(0, n) : s);
const unquote = (s) => s.replace(/^["'“‘]+|["'”’]+$/g, '').trim();
const capDirection = (s) => {
  const words = unquote(String(s ?? '')).replace(/\s+/g, ' ').trim().split(' ').filter(Boolean).slice(0, 8);
  return words.length ? cap(words.join(' '), 120) : null;
};

// The agent's last message, read by fixed rules: the first plain line is the reply (the answer,
export function parseReply(text) {
  const out = { line: null, direction: null, why: null, clip: null, options: [], rest: [] };
  const opts = {};
  for (const raw of String(text ?? '').split('\n')) {
    const l = clean(raw);
    if (!l) continue;
    let m;
    if ((m = /^why\s+([ab])\s*[:.)-]\s*(.+)$/i.exec(l))) (opts[m[1].toUpperCase()] ??= {}).why = cap(m[2], 1000);
    else if ((m = /^why\s*:\s*(.+)$/i.exec(l))) out.why = cap(out.why ? `${out.why} ${m[1]}` : m[1], 1000);
    else if ((m = /^direction\s+([ab])\s*[:.)-]\s*(.+)$/i.exec(l))) (opts[m[1].toUpperCase()] ??= {}).direction = capDirection(m[2]);
    else if ((m = /^direction\s*:\s*(.+)$/i.exec(l))) out.direction = capDirection(m[1]);
    else if ((m = /^(?:version\s+)?([AB])\s*[:.)]\s*(.+)$/.exec(l))) (opts[m[1]] ??= {}).label = cap(unquote(m[2]), 80);
    else if ((m = /^clip\s*:\s*(\S+)/i.exec(l))) out.clip = m[1];
    else if (out.line === null) out.line = cap(l);
    else out.rest.push(l);
  }
  out.options = ['A', 'B'].filter((k) => opts[k]?.label).map((k) => ({ key: k, label: opts[k].label, direction: opts[k].direction ?? null, why: opts[k].why ?? null }));
  if (out.options.length < 2) out.options = [];
  return out;
}

const VERSIONS_LINE = /^versions?\s*:\s*([^\s.,;]+)[.,;]?$/i;
const NUMBER_WORDS = ['one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'];
export function versionsOf(text) {
  const found = [];
  let fenced = false;
  let lines = 0;
  for (const raw of String(text ?? '').split('\n')) {
    if (lines > PLAN_LINES) break;
    if (/^\s*(```|~~~)/.test(raw)) { fenced = !fenced; lines += 1; continue; }
    const l = clean(raw);
    if (!l) continue;
    const m = !fenced && !/^\s/.test(raw) && !/^>/.test(raw) ? VERSIONS_LINE.exec(l) : null;
    if (!m) { if (!VERSIONS_LINE.test(l)) lines += 1; continue; }
    const w = m[1].toLowerCase();
    found.push(/^\d{1,3}$/.test(w) ? Number(w) : NUMBER_WORDS.indexOf(w) + 1);
  }
  return found.length && found[0] >= 1 && found.every((n) => n === found[0]) ? found[0] : 1;
}

// The plan from the agent's last message: its first lines, at most PLAN_LINES, each cut at a word
export function planOf(text) {
  return String(text ?? '').split('\n').map(clean).filter((l) => l && !VERSIONS_LINE.test(l)).slice(0, PLAN_LINES)
    .map((l) => (l.length > PLAN_LINE_MAX ? `${cap(l, PLAN_LINE_MAX - 4)} ...` : l));
}

// A short plain title from the owner's words: the first sentence, cut at a word.
export function titleOf(text) {
  const first = String(text ?? '').replace(/\s+/g, ' ').trim().split(/(?<=[.!?])\s/)[0].replace(/[.!?]+$/, '');
  return cap(first, TITLE_MAX) || null;
}

// Seconds from a number, "a/b", or a Final Cut time "a/bs".
const secs = (v) => {
  if (typeof v === 'number') return Number.isFinite(v) ? Math.round(v * 1e6) / 1e6 : null;
  if (typeof v !== 'string') return null;
  const [n, d] = v.replace(/s$/, '').split('/').map(Number);
  const x = d ? n / d : n;
  return Number.isFinite(x) ? Math.round(x * 1e6) / 1e6 : null;
};
const mediaKey = (m) => `${m.asset}|${m.in}|${m.out}|${m.how}`;

// Claude Code's managed settings on macOS: they apply even with --restricted, which ignores the
// user's, project's and local settings files.
export const MANAGED_SETTINGS = '/Library/Application Support/ClaudeCode/managed-settings.json';
const ANTHROPIC_HOST = /(^|\.)anthropic\.com$/i;
const THIRD_PARTY = [['CLAUDE_CODE_USE_BEDROCK', 'bedrock'], ['CLAUDE_CODE_USE_VERTEX', 'vertex'], ['CLAUDE_CODE_USE_FOUNDRY', 'foundry']];
// Claude Code's managed settings as an object, or null when there are none.
export function managedOf(file = MANAGED_SETTINGS) {
  try { const m = JSON.parse(fs.readFileSync(file, 'utf8')); return m && typeof m === 'object' && !Array.isArray(m) ? m : null; } catch { return null; }
}
const PROXY = ['HTTPS_PROXY', 'https_proxy', 'HTTP_PROXY', 'http_proxy'];
// Where an agent's model calls would go, from its environment and the managed settings (which win):
// a third-party provider, a base URL's host (never the rest of it, which may carry a key), or
// Anthropic's own API by default; and proxy: true when either sets a proxy the calls go through.
export function providerOf(env = {}, managedFile = MANAGED_SETTINGS) {
  const from = (vars, source) => {
    if (!vars || typeof vars !== 'object') return null;
    for (const [k, via] of THIRD_PARTY) if (vars[k] && !['0', 'false'].includes(String(vars[k]).toLowerCase())) return { host: null, via, source, anthropic: false };
    if (typeof vars.ANTHROPIC_BASE_URL !== 'string' || !vars.ANTHROPIC_BASE_URL.trim()) return null;
    let host = null;
    try { host = new URL(vars.ANTHROPIC_BASE_URL.trim()).host.toLowerCase(); } catch { /* not a URL */ }
    return { host, via: 'base_url', source, anthropic: !!host && ANTHROPIC_HOST.test(host.replace(/:\d+$/, '')) };
  };
  const managed = managedOf(managedFile)?.env ?? null;
  const proxy = [managed, env].some((vars) => vars && typeof vars === 'object' && PROXY.some((k) => typeof vars[k] === 'string' && vars[k].trim()));
  const p = from(managed, 'managed settings') ?? from(env, 'environment') ?? { host: 'api.anthropic.com', via: 'default', source: 'default', anthropic: true };
  return proxy ? { ...p, proxy: true } : p;
}

// Fireworks' Anthropic-compatible endpoint, where Nexus Auto serves Claude Code.
export const FIREWORKS_URL = 'https://api.fireworks.ai/inference';
const FIREWORKS_HOST = 'api.fireworks.ai';
// A key goes into a header and is blanked as it is: letters, digits and _ . - alone.
const KEY_SHAPE = /^[A-Za-z0-9_.-]{20,200}$/;
export const FIREWORKS_KEY_FILE = 'fireworks.key';
export const ROUTE_LOGIN = 'cut0-routed-run';
const KEY_FILE_MAX = 1024;
// What a route does to the agent's process: what it adds to the environment, the variables it takes
// out (drop), the settings that must not supply anything (helpers), the variables that must not
// move where the CLI looks for a login (login; its own config folder always wins), and the model it
export function routeOf(route, { key = null, dir = null } = {}) {
  if (route !== 'fireworks') return { env: {}, drop: [], helpers: [], login: [], model: null };
  return {
    env: { ANTHROPIC_BASE_URL: FIREWORKS_URL, ANTHROPIC_CUSTOM_HEADERS: `X-Fireworks-Api-Key: ${key}`, ANTHROPIC_AUTH_TOKEN: ROUTE_LOGIN, ...(dir ? { CLAUDE_CONFIG_DIR: path.join(dir, 'claude') } : {}) },
    drop: ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'CLAUDE_CODE_OAUTH_TOKEN', 'ANTHROPIC_CUSTOM_HEADERS', 'AWS_BEARER_TOKEN_BEDROCK'],
    helpers: ['apiKeyHelper', 'awsAuthRefresh', 'awsCredentialExport'],
    login: ['CLAUDE_CONFIG_DIR', 'HOME', 'XDG_CONFIG_HOME'],
    model: 'auto',
  };
}

// The Fireworks key: CUT0_FIREWORKS_KEY in the environment, taken out of it so no other child of
// the daemon inherits it, else the file fireworks.key in the key folder, readable by its owner
export function fireworksKeyOf({ keyDir = null, env = process.env } = {}) {
  const fromEnv = typeof env.CUT0_FIREWORKS_KEY === 'string' ? env.CUT0_FIREWORKS_KEY.trim() : '';
  delete env.CUT0_FIREWORKS_KEY;
  if (fromEnv) return { key: fromEnv, fix: null };
  if (!keyDir) return { key: null, fix: null };
  const name = `${FIREWORKS_KEY_FILE} in cut0's key folder`;
  let fd;
  try { fd = fs.openSync(path.join(keyDir, FIREWORKS_KEY_FILE), fs.constants.O_RDONLY | fs.constants.O_NONBLOCK); } catch (e) {
    return { key: null, fix: e.code === 'ENOENT' ? null : `${name} cannot be read: chmod 600 it, then start cut0 again.` };
  }
  try {
    const st = fs.fstatSync(fd);
    if (!st.isFile()) return { key: null, fix: `${name} is not a file: put the key in a file of that name, mode 600, then start cut0 again.` };
    if (typeof process.getuid === 'function' && st.uid !== process.getuid()) return { key: null, fix: `${name} belongs to another user: make it yours, mode 600, then start cut0 again.` };
    if ((st.mode & 0o077) !== 0) return { key: null, fix: `${name} can be read by others: chmod 600 it, then start cut0 again.` };
    const buf = Buffer.alloc(KEY_FILE_MAX + 1);
    const n = fs.readSync(fd, buf, 0, buf.length, 0);
    if (n > KEY_FILE_MAX || st.size > KEY_FILE_MAX) return { key: null, fix: `${name} is too large for a key: put the key alone in it, mode 600, then start cut0 again.` };
    return { key: buf.subarray(0, n).toString('utf8').trim(), fix: null };
  } catch {
    return { key: null, fix: `${name} cannot be read: chmod 600 it, then start cut0 again.` };
  } finally {
    fs.closeSync(fd);
  }
}

// JSON with sorted keys, to compare a tool call's input with the arguments the door kept.
const canon = (v) => {
  try {
    return JSON.stringify(v, (k, x) => (x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => a.localeCompare(b))) : x));
  } catch { return null; }
};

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
  // The plain line of a row: the one the runner kept, or for a row of the door's, its template.
  const lineOf = (c) => (c.via === 'runner' ? c.result?.line ?? null : lineFor(c.tool, c.args, { status: c.status }));
  const limitOf = (phase) => (phase === 'make' ? limitsS.agent : limitsS[phase]);
  const getAsset = (project) => (id) => (store.inProject(project, id) ? store.getAsset(id) : null);
  const unkey = (t) => (key ? t.split(key).join(SECRET) : t);
  // Every string in a parsed event, so a key escaped in its JSON is caught too (iterative, stack-safe).
  const unkeyAll = (root) => {
    if (!key) return root;
    if (typeof root === 'string') return unkey(root);
    if (!root || typeof root !== 'object') return root;
    const out = Array.isArray(root) ? new Array(root.length) : {};
    const stack = [{ src: root, dst: out }];
    while (stack.length) {
      const { src, dst } = stack.pop();
      if (Array.isArray(src)) {
        for (let i = 0; i < src.length; i++) {
          const x = src[i];
          if (typeof x === 'string') dst[i] = unkey(x);
          else if (x && typeof x === 'object') { const sub = Array.isArray(x) ? new Array(x.length) : {}; dst[i] = sub; stack.push({ src: x, dst: sub }); }
          else dst[i] = x;
        }
      } else {
        for (const [k, x] of Object.entries(src)) {
          const nk = unkey(k);
          if (typeof x === 'string') dst[nk] = unkey(x);
          else if (x && typeof x === 'object') { const sub = Array.isArray(x) ? new Array(x.length) : {}; dst[nk] = sub; stack.push({ src: x, dst: sub }); }
          else dst[nk] = x;
        }
      }
    }
    return out;
  };
  // A run as note() needs it, from its start row, when no phase is going.
  const runOf = (start) => { const a = argsOf(start); return { id: start.lane, project: start.project, seq: 0, team: a.team ?? null, name: a.agent?.name ?? null }; };

  // The calls each run is making now, for the activity log's "now" view.
  store.activity.addRunning?.(() => [...live.values()].flatMap((run) => [...run.uses.values()].map((u) => ({
    lane: run.id, tool: useName(u.name), line: lineFor(useName(u.name), door.guard(u.input)), since: u.started, project: run.project,
    ...(run.team ? { team: run.team.id, agent: run.name ?? null } : {}),
  }))));

  // One row in the activity log for this run (an external row, kept once by its key), with its
  // plain line, team and agent. args pass the door's filter first, so no path or file name is kept.
  function note(run, tool, args, { key = `${run.id}:${run.phase ?? 'run'}:${++run.seq}`, status = 200, refusal = null, ms = 0, cls = 'D', model: m = null, kind, extra = {} } = {}) {
    const kept = door.guard(args);
    const line = lineFor(tool, kept, { status, kind });
    try {
      run.lastId = store.activity.external({
        key, time: new Date().toISOString(), lane: run.id, via: 'runner', tool, project: run.project, args: kept,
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
    // The door refuses the run's token from now on, whatever the process still does.
    revoke(run);
    const pid = run.child?.pid;
    if (!pid) return;
    const signal = (sig) => { try { process.kill(-pid, sig); } catch { try { run.child.kill(sig); } catch { /* gone */ } } };
    signal('SIGTERM');
    run.killTimer = setTimeout(() => signal('SIGKILL'), 3000);
    run.killTimer.unref?.();
  }

  // The agent's own words, kept as its stated intent (class P), never as the line.
  function pushPending(run, text) {
    let s = text;
    let len = Buffer.byteLength(s);
    if (len > PENDING_MAX) {
      const buf = Buffer.from(s, 'utf8');
      let off = buf.length - PENDING_MAX;
      while (off < buf.length && (buf[off] & 0xc0) === 0x80) off++;
      s = buf.subarray(off).toString('utf8');
      run.pending = [s];
      run.pendingBytes = buf.length - off;
      return;
    }
    run.pending.push(s);
    run.pendingBytes += len;
    while (run.pendingBytes > PENDING_MAX && run.pending.length > 1) {
      run.pendingBytes -= Buffer.byteLength(run.pending.shift());
    }
  }
  function flushIntent(run) {
    const text = run.pending.join('\n\n').trim();
    const parent = run.pendingParent ?? null;
    run.pending = [];
    run.pendingBytes = 0;
    run.pendingParent = null;
    if (text) note(run, 'run_intent', { run: run.id, project: run.project, intent: door.scrub(text) }, { cls: 'P', extra: parent ? { parent_use: parent } : {} });
  }

  function onInit(run, s) {
    const cut0 = s.mcp?.find((m) => m.name === 'cut0') ?? null;
    const others = (s.tools ?? []).filter((t) => !t.startsWith(PREFIX) && !QUIET_TOOLS.has(t));
    const connected = s.mcp && (!cut0 || ['failed', 'needs-auth'].includes(cut0.status)) ? false : cut0?.status === 'connected' ? true : null;
    // The CLI lists every cut0 tool the token's scopes offer; the phase may call only its own.
    const offered = s.tools ? s.tools.filter((t) => t.startsWith(PREFIX)).map((t) => t.slice(PREFIX.length)) : null;
    const tools = offered ? offered.filter((t) => PHASES[run.phase].tools.includes(t)) : null;
    if (s.version) run.client = { name: 'claude-code', version: s.version };
    if (s.model) run.agentModel = s.model;
    const provider = run.provider ? {
      ...run.provider, served_by_anthropic: s.served, api_key_source: word(s.keySource) || null,
      reported_by_child: true, reported_note: 'reported by the child',
    } : null;
    note(run, 'run_ready', {
      run: run.id, project: run.project, phase: run.phase, model: s.model, agent_version: s.version, permission_mode: s.permission, mcp: cut0?.status ?? null, connected,
      tools, offered, ...(others.length ? { other_tools: others } : {}), ...(provider ? { provider } : {}),
    }, { model: s.model });
    if (others.length) kill(run, 'tools');
    else if (connected === false) kill(run, 'mcp');
    else if (run.provider?.rule === 'anthropic' && s.served === false) kill(run, 'provider');
  }

  // The media and time ranges a call touched, in seconds: what it read, the claims it made and
  // the versions it exported. how is read, proposed or exported.
  function mediaOf(run, tool, args, records) {
    const out = [];
    const about = (a, how, record = null) => {
      if (!a?.asset) return;
      out.push({ asset: a.asset, in: a.in === null || a.in === undefined ? null : secs(a.in), out: a.out === null || a.out === undefined ? null : secs(a.out), how, ...(record ? { record } : {}) });
    };
    if (tool === 'read' && typeof args.uri === 'string') {
      const rec = /^cut0:\/\/(claim|observation)\/([co]\d+)$/.exec(args.uri);
      if (rec) {
        const r = rec[1] === 'claim' ? store.getClaim(rec[2]) : store.getObservation(rec[2]);
        if (r?.project === run.project) about(r.about, 'read', rec[2]);
      } else if (/^cut0:\/\/(asset|range)\//.test(args.uri)) {
        try { about(parseSubject(args.uri, { project: run.project, getAsset: getAsset(run.project) }, 'uri').about, 'read'); } catch { /* not one */ }
      }
    }
    for (const r of records) {
      if (r.change !== 'created') continue;
      if (r.kind === 'claim') about(store.getClaim(r.record)?.about, 'proposed', r.record);
      if (r.kind === 'export') {
        for (const c of store.getExport(r.record)?.clips ?? []) {
          const at = secs(c.in);
          const d = secs(c.duration);
          about({ asset: c.asset, in: at, out: at !== null && d !== null ? Math.round((at + d) * 1e6) / 1e6 : null }, 'exported', r.record);
        }
      }
    }
    const seen = new Set();
    return out.filter((m) => !seen.has(mediaKey(m)) && seen.add(mediaKey(m)));
  }

  // A tool call came back: one step. Its row links the door's row of the same call, which holds
  // what the door did, and keeps the records it changed and the media it touched. A call that
  // never reached the door (the agent's own permissions refused it, or it is not a cut0 tool) is
  // noted as declined.
  function onResult(run, s) {
    if (run.pending.length && run.pendingParent === s.id) flushIntent(run);
    const use = run.uses.get(s.id);
    run.uses.delete(s.id);
    if (!use) return;
    run.steps++;
    const own = use.name.startsWith(PREFIX) ? use.name.slice(PREFIX.length) : null;
    const input = door.guard(use.input);
    let row = null;
    if (own) {
      const rows = q.doorRows.all(run.id, own, run.since).filter((r) => !run.matched.has(r.id));
      const want = canon(input);
      row = (want !== null ? rows.find((r) => canon(json(r.args)) === want) : null) ?? rows[0] ?? null;
      if (row) run.matched.add(row.id);
    }
    const declined = !row && s.error;
    const unseen = !row && !declined;
    const status = row ? row.status : declined ? 403 : null;
    const reason = declined
      ? (own && PHASES[run.phase].tools.includes(own) ? 'the call did not reach cut0' : `not allowed in ${run.phase === 'plan' ? 'the plan of an Agent run' : `an ${MODES[run.mode]} run`}`)
      : unseen ? 'not seen by cut0' : null;
    const records = row ? q.records.all(row.id).map((r) => ({ record: r.record, kind: r.kind, change: r.change })) : [];
    const media = own && row && status < 400 ? mediaOf(run, own, json(row?.args) ?? input, records) : [];
    const doorRefusal = row ? json(row.refusal) : null;
    const doorProblems = Array.isArray(doorRefusal?.problems) ? doorRefusal.problems : [];
    const standing = doorProblems.filter((p) => p?.code === 'standing-no');
    const doorCode = standing[0]?.code ?? doorProblems.find((p) => typeof p?.code === 'string')?.code ?? null;
    const rulingsHit = [...new Set(standing.map((p) => p.ruling).filter((x) => typeof x === 'string' && x))];
    const refusal = status !== null && status >= 400 ? {
      kind: declined ? 'declined' : 'refused',
      ...(reason ? { reason } : {}),
      ...(doorCode ? { code: doorCode } : {}),
      ...(rulingsHit.length ? { ruling: rulingsHit[0], ...(rulingsHit.length > 1 ? { rulings: rulingsHit } : {}) } : {}),
    } : null;
    const line = note(run, useName(use.name), input, {
      key: `${run.id}:${run.phase}:use:${s.id}`, status, kind: declined ? 'declined' : unseen ? 'unseen' : undefined, ms: Date.now() - use.at,
      refusal,
      extra: {
        step: run.steps, call: row?.id ?? null, records, media, started: use.started, use_id: s.id,
        ...(use.parent_use ? { parent_use: use.parent_use } : {}), ...(unseen ? { unseen: true } : {}), ...(reason ? { reason } : {}),
      },
    });
    // The door's row and this one are one call seen from both sides.
    if (row && line) { try { store.activity.link?.(row.id, run.lastId); } catch (e) { log(`runner: link: ${e.message}`); } }
    if (own === 'export_fcpxml' && run.phase === 'make' && door.rulings.tally(run.id).noes >= ASK_AFTER) kill(run, 'asks');
  }

  function onUse(run, s) {
    run.seenUses++;
    if (run.seenUses > USES_MAX) {
      run.pending = [];
      run.pendingBytes = 0;
      run.pendingParent = null;
      kill(run, 'uses');
      return;
    }
    if (run.seenUses <= USES_KEPT) {
      flushIntent(run);
      if (run.uses.has(s.id)) run.steps++;
      const at = Date.now();
      run.uses.set(s.id, { ...s, at, started: new Date(at).toISOString(), parent_use: s.parent_tool_use_id ?? null });
      return;
    }
    run.pending = [];
    run.pendingBytes = 0;
    run.pendingParent = null;
    run.steps++;
    if (!run.capped) {
      run.capped = true;
      note(run, 'run_capped', { run: run.id, project: run.project, kept: USES_KEPT });
    }
  }

  function onLine(run, text) {
    if (run.finished || run.ending) return;
    if (jsonDepthOver(text, MAX_JSON_DEPTH)) { if (text.trim()) run.garbled++; return; }
    let ev;
    try { ev = unkeyAll(JSON.parse(text)); } catch { if (text.trim()) run.garbled++; return; }
    try {
      if (ev?.type === 'assistant' && typeof ev.message?.model === 'string' && run.models.length < MODELS_MAX) run.models.push(ev.message.model.slice(0, 120));
      for (const s of stepsOf(ev, { routed: run.provider?.route === 'fireworks' })) {
        if (run.finished || run.ending) break;
        if (s.kind === 'init') onInit(run, s);
        else if (s.kind === 'text') {
          const parent = s.parent_tool_use_id ?? null;
          if (run.pending.length && run.pendingParent !== parent) flushIntent(run);
          run.pendingParent = parent;
          pushPending(run, s.text);
        }
        else if (s.kind === 'api_error') run.apiError = { status: s.status ?? run.apiError?.status ?? null };
        else if (s.kind === 'tool_use') { onUse(run, s); store.activity.changed?.(); }
        else if (s.kind === 'tool_result') onResult(run, s);
        else if (s.kind === 'result') run.result = s;
      }
    } catch (e) {
      run.garbled++;
      log(`runner: line: ${e.message}`);
    }
  }

  // The clip an answer names, if it is a range of an asset in the run's project.
  function clipOf(run, uri) {
    const m = RANGE_IN_TEXT.exec(uri ?? '');
    if (!m) return null;
    try {
      const s = parseSubject(m[0], { project: run.project, getAsset: getAsset(run.project) }, 'clip');
      return s.about?.in ? s.subject : null;
    } catch { return null; }
  }

  // Roughly how long the make phase takes: the middle of recent runs, or the time limit.
  function estimate() {
    const ms = q.makeTimes.all().map((r) => r.ms).filter((x) => typeof x === 'number' && x > 0).sort((a, b) => a - b);
    if (!ms.length) return `It takes at most ${Math.max(1, Math.ceil(limitsS.agent / 60))} min.`;
    return `It usually takes about ${Math.max(1, Math.round(ms[Math.floor(ms.length / 2)] / 60000))} min.`;
  }

  // Every media range and record the run's steps touched, for run_end: the first TOUCHED_MAX of
  // each, and how many there were. Each step's own row keeps its part in full.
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
    // The plan phase went well: the plan waits for the owner, and the run has no end yet.
    if (!status && run.phase === 'plan') {
      const plan = planOf(text);
      if (plan.length) {
        const rulings = door.rulings.inPlan(run.project, text);
        const startAfterS = run.managedAutoGo ? 0 : (store.settingsOf(run.project)['run.start_after_s'] ?? 0);
        const startsAt = startAfterS > 0 && !stopping ? new Date(Date.now() + startAfterS * 1000).toISOString() : null;
        const line = note(run, 'run_plan', { run: run.id, project: run.project, plan, versions: versionsOf(text), estimate: estimate(), rulings: rulings.list, rulings_more: rulings.more, text, models: run.models, cost_usd: run.result?.cost ?? null, ...(startsAt ? { starts_at: startsAt } : {}) }, { cls: 'P', ms: phaseMs, model: run.agentModel });
        log(`run ${run.id} planned: ${line}`);
        live.delete(run.id);
        try { onLiveChange(); } catch { /* ignore */ }
        if (startsAt) scheduleAutoStart(run.id, run.project, startAfterS * 1000, startsAt);
        run.resolve({ run: run.id, status: 'planned', line });
        return;
      }
    }
    // A plan that did not come to a plan is no answer: its words stay in the plan phase's intent.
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
      // Labels that name no version take the versions left, in the order they were made.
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

  // A run that has a start and no end was going when the daemon stopped: its token is revoked and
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
    // Configs of runs that are over hold revoked tokens; none is kept.
    if (fs.existsSync(runsDir)) {
      for (const d of fs.readdirSync(runsDir)) {
        if (!RUN_ID.test(d)) continue;
        forget({ dir: path.join(runsDir, d), config: path.join(runsDir, d, 'mcp.json') });
      }
    }
  }
  recover();

  function childEnv(route = 'anthropic', dir = null) {
    const r = routeOf(route, { key, dir });
    const out = {};
    for (const k of envKeep) if (process.env[k] !== undefined && !r.drop.includes(k)) out[k] = process.env[k];
    // No telemetry, error reports or update checks from a run.
    out.CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC = '1';
    return { ...out, ...r.env };
  }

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
    // The agent never gets a file path or a media file's name, even from the owner's own words:
    // each is replaced with <file> or <path>, in what the agent reads and in the log alike.
    const text = door.scrub(b.text);
    let role = null;
    if (b.role !== undefined && b.role !== null) {
      role = checkRole(b.role);
      if (door.scrub(role) !== role) throw new Refusal({ field: 'role', fix: 'role is the job in plain words, never a file path or a media file\'s name.' });
    }
    const work = workFor(store, b.project, { scene: b.scene, thread: b.thread });
    return { mode: b.mode, project: b.project, text, withheld: text !== b.text, range, model: b.model ?? model, team, role, work };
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

  function providerFor(project) {
    const settings = store.settingsOf(project);
    const rule = settings['run.provider'] ?? 'any';
    const route = settings['run.route'] ?? 'anthropic';
    if (route === 'fireworks') {
      const refuse = (fix) => { throw new Refusal({ field: 'route', fix }, 409); };
      if (rule === 'anthropic') refuse(`run.route is "fireworks" for ${project}, and run.provider "anthropic" keeps its runs on Anthropic. Set run.route to "anthropic", or run.provider to "any".`);
      if (settingsClash(settings, project, 'run.route')) refuse(`run.route is "fireworks" for ${project}, and it shares transcript lines or private records, which never go to Fireworks. Turn share.speech and share.private off, or set run.route to "anthropic".`);
      if (fw.fix) refuse(`run.route is "fireworks" for ${project}, and ${fw.fix}`);
      if (!key) refuse(`run.route is "fireworks" for ${project}, and cut0 has no Fireworks key: start it with CUT0_FIREWORKS_KEY in its environment or the file ${FIREWORKS_KEY_FILE} in its key folder, or set run.route to "anthropic".`);
    }
    const p = providerOf(childEnv(route), managedSettings);
    // Managed settings win in Claude Code: a route they would send elsewhere does not start.
    if (route === 'fireworks' && !(p.host === FIREWORKS_HOST && p.source === 'environment')) {
      throw new Refusal({ field: 'route', fix: `run.route is "fireworks" for ${project}, and Claude Code's managed settings send its model calls to ${p.host ?? p.via}, not Fireworks. Take that routing out of them, or set run.route to "anthropic".` }, 409);
    }
    if (route === 'fireworks') {
      const m = managedOf(managedSettings);
      const r = routeOf(route);
      const given = [...r.drop.filter((k) => m?.env && typeof m.env === 'object' && m.env[k] !== undefined), ...r.helpers.filter((k) => m?.[k] !== undefined)];
      if (given.length) throw new Refusal({ field: 'route', fix: `run.route is "fireworks" for ${project}, and Claude Code's managed settings give the agent an Anthropic credential (${given.join(', ')}), which never goes to Fireworks. Take it out of them, or set run.route to "anthropic".` }, 409);
      const moved = r.login.filter((k) => m?.env && typeof m.env === 'object' && m.env[k] !== undefined);
      if (moved.length) throw new Refusal({ field: 'route', fix: `run.route is "fireworks" for ${project}, and Claude Code's managed settings move where the agent looks for a login (${moved.join(', ')}), away from the empty folder of its own a routed run has. Take that out of them, or set run.route to "anthropic".` }, 409);
    }
    if (rule === 'anthropic' && !p.anthropic) {
      throw new Refusal({ field: 'provider', fix: `run.provider is "anthropic" for ${project}, and this run's agent would send its model calls to ${p.host ?? p.via} (from ${p.source}). Turn that routing off, or set run.provider to "any".` }, 409);
    }
    return { ...p, rule, route };
  }

  // One phase of a run: a token for it alone, its config, and the agent process.
  function launch(r, phase) {
    const limitS = limitOf(phase);
    const expires = new Date(Date.now() + (limitS + 60) * 1000).toISOString();
    const budget = { ...RUN_BUDGET, project: r.project, ...(phase === 'make' && Number.isInteger(r.exports) ? { exports: r.exports } : {}) };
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
          throw new Refusal({ field: 'run', fix: `something was already where this run's Claude Code folder goes, in its run folder; cut0 took it away (a link, never what it points at): start the run again.` }, 409);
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
    let chunks = [];
    let buffered = 0;
    let overflow = false;
    const tooLong = () => {
      overflow = true;
      chunks = [];
      buffered = 0;
      child.stdout.destroy();
      kill(run, 'stdout');
    };
    child.stdout.on('data', (buf) => {
      if (overflow || run.finished || run.ending) return;
      let start = 0;
      for (;;) {
        const nl = buf.indexOf(0x0a, start);
        if (nl < 0) {
          const rem = buf.subarray(start);
          if (buffered + rem.length > MAX_LINE_BYTES) { tooLong(); return; }
          if (rem.length) { chunks.push(rem); buffered += rem.length; }
          return;
        }
        const part = buf.subarray(start, nl);
        if (buffered + part.length > MAX_LINE_BYTES) { tooLong(); return; }
        let lineBuf = chunks.length ? Buffer.concat([...chunks, part], buffered + part.length) : part;
        chunks = [];
        buffered = 0;
        if (lineBuf.length && lineBuf[lineBuf.length - 1] === 0x0d) lineBuf = lineBuf.subarray(0, lineBuf.length - 1);
        onLine(run, lineBuf.toString('utf8'));
        if (overflow || run.finished || run.ending) return;
        start = nl + 1;
        if (start >= buf.length) return;
      }
    });
    child.stdout.on('end', () => {
      if (overflow || run.finished || run.ending || !buffered) return;
      let lineBuf = chunks.length === 1 ? chunks[0] : Buffer.concat(chunks, buffered);
      chunks = [];
      buffered = 0;
      if (lineBuf.length && lineBuf[lineBuf.length - 1] === 0x0d) lineBuf = lineBuf.subarray(0, lineBuf.length - 1);
      onLine(run, lineBuf.toString('utf8'));
    });
    child.stderr.on('data', (c) => { run.stderr = unkey(run.stderr + c.toString('utf8')).slice(-STDERR_KEEP * 2); });
    child.on('close', (code, signal) => finish(run, { code, signal }));
    run.timer = setTimeout(() => kill(run, 'timeout'), run.limitS * 1000);
    run.timer.unref?.();
  }

  // A run joins as its role, if it has one. A join that fails leaves the run as it is.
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
    const name = `${MODES[r.mode]} ${n}`;
    const { run, args, shown } = launch({ ...r, id, team, name, managedAutoGo: internal?.managedAutoGo === true }, phase);
    note(run, 'run_start', {
      run: id, project: r.project, mode: r.mode, agent: { id, name, ...(r.role ? { role: r.role } : {}), program: path.basename(command[0]), flags: shown },
      team, title, range: r.range, ...(r.work ? { work: r.work } : {}), request: r.text, ...(r.withheld ? { withheld: true } : {}), model: r.model, provider: r.provider, expires: run.expires,
      ...(internal?.batchId ? { batch_id: internal.batchId, ...(internal.taskKey ? { task_key: internal.taskKey } : {}) } : {}),
      ...(Number.isInteger(internal?.versionsMax) ? { versions_max: internal.versionsMax } : {}),
    }, { cls: 'P', model: r.model });
    const role = join(r, id, team, title);
    if (r.work) giveWork(store, id, r.project, r.work, { run: id });
    spawnAgent(run, args, promptFor({ ...r, phase }));
    if (run.finished) return { run: id, mode: r.mode, project: r.project, status: 'failed' };
    return {
      run: id, lane: id, agent: { id, name, ...(role ? { role } : {}) }, team, title, mode: r.mode, phase, project: r.project, status: 'running', expires: run.expires,
      ...(r.withheld ? { withheld: true } : {}),
      line: `Started ${id}: an ${MODES[r.mode]} run in ${r.project}${phase === 'plan' ? ', planning first' : ''}.${r.withheld ? ' File paths and names in the request were withheld from the agent.' : ''} Read its steps at /api/board/runs/${id}.`,
    };
  }

  // Where a run stands: running (a phase is going), planned (its plan waits for the owner),
  // choose (two versions wait for the owner's pick), or how it ended.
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
    const start = q.start.get(id);
    if (!start) throw new Refusal({ field: 'run', fix: `no run ${id}.` }, 404);
    return start;
  };

  function hold(body) {
    const id = body?.run;
    const start = needRun(id);
    const s = stateOf(id);
    if (s.status !== 'planned') throw new Refusal({ field: 'run', fix: `${id} has no plan waiting: it is ${s.status}.` }, 409);
    clearAutoStart(id);
    const line = s.held ? `Held ${id} already: its plan waits for the owner.` : note(runOf(start), 'run_hold', { run: id, project: start.project, by: 'owner' });
    return { run: id, status: 'planned', held: true, starts_at: null, line };
  }

  async function stop(body, request) {
    const id = body?.run;
    const start = needRun(id);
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

  function madeWherePlanned(id, start, provider) {
    if (provider.route === 'fireworks' && argsOf(start).provider?.route !== 'fireworks') {
      throw new Refusal({ field: 'route', fix: `${id} was planned on the default route, where its plan could read transcript lines and private records, and they never go to Fireworks: start the run again to plan it on Fireworks, or set run.route to "anthropic" to make it as planned.` }, 409);
    }
  }
  function goDraft(input, request) {
    const id = input?.run;
    const start = needRun(id);
    const s = stateOf(id);
    if (s.status !== 'planned') throw new Refusal({ field: 'run', fix: `${id} has no plan waiting: it is ${s.status}.` }, 409);
    let plan;
    if (input.plan !== undefined && input.plan !== null) {
      if (!isStr(input.plan) || input.plan.length > PLAN_MAX) throw new Refusal({ field: 'plan', fix: `plan is the plan in your own words, up to ${PLAN_MAX} characters, or leave it out to agree to the agent's.` });
      plan = door.scrub(input.plan.trim());
    }
    const ceiling = store.settingsOf(start.project)['run.versions_max'] ?? DEFAULT_VERSIONS_MAX;
    const versions = input.versions;
    if (versions !== undefined && !(Number.isInteger(versions) && versions >= 1 && versions <= ceiling)) {
      throw new Refusal({ field: 'versions', fix: `versions is how many versions this run may export: a whole number from 1 to ${ceiling} (the project's run.versions_max), or leave it out for the plan's ${s.plan.versions ?? 1}.` });
    }
    busy();
    madeWherePlanned(id, start, providerFor(start.project));
    return { kind: 'run_decision', project: start.project, ref: id, about: null, class: plan ? 'P' : 'D', payload: { action: 'go', run: id, ...(plan !== undefined ? { plan } : {}), ...(versions !== undefined ? { versions } : {}), request: requestMeta(request) } };
  }
  function declineDraft(input, request) {
    const id = input?.run;
    const start = needRun(id);
    const s = stateOf(id);
    if (s.status !== 'planned') throw new Refusal({ field: 'run', fix: `${id} has no plan waiting: it is ${s.status}.` }, 409);
    return { kind: 'run_decision', project: start.project, ref: id, about: null, class: 'D', payload: { action: 'decline', run: id, request: requestMeta(request) } };
  }
  function pickDraft(input, request) {
    const id = input?.run;
    const start = needRun(id);
    const s = stateOf(id);
    if (s.end?.status !== 'choose') throw new Refusal({ field: 'run', fix: `${id} has no versions to choose from.` }, 409);
    if (s.pick) throw new Refusal({ field: 'run', fix: `${id}: ${s.pick.version} was picked already.` }, 409);
    const o = s.end.options.find((x) => x.version === input.version || x.key === input.version);
    if (!o) throw new Refusal({ field: 'version', fix: `version is one of ${s.end.options.map((x) => `${x.version} (${x.label})`).join(' or ')}.` });
    return { kind: 'run_decision', project: start.project, ref: id, about: null, class: 'D', payload: { action: 'pick', run: id, version: o.version, request: requestMeta(request) } };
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
    const start = needRun(id);
    const s = stateOf(id);
    if (!['planned', 'running'].includes(s.status)) throw new Refusal({ field: 'run', fix: `${id} has ended: allow ${ruling} for a run that is planned or going.` }, 409);
    if (!door.rulings.reaching(start.project, ruling)) throw new Refusal({ field: 'ruling', fix: `${ruling} does not reach ${start.project}, where ${id} works.` });
    const still = () => {
      if (!['planned', 'running'].includes(stateOf(id).status)) throw new Refusal({ field: 'run', fix: `${id} has ended: allow ${ruling} for a run that is planned or going.` }, 409);
      if (!door.rulings.reaching(start.project, ruling)) throw new Refusal({ field: 'ruling', fix: `${ruling} no longer stands: nothing to allow.` }, 409);
    };
    return { kind: 'allow', project: start.project, ref: ruling, about: null, class: 'D', payload: { ruling, run: id, request: requestMeta(request) }, check: still };
  }
  store.ownerOp?.('run_go', goDraft);
  store.ownerOp?.('run_decline', declineDraft);
  store.ownerOp?.('run_pick', pickDraft);
  store.ownerOp?.('allow', allowDraft);

  function autoGo(id, { parkOnConflict = true, versionsMax = null } = {}) {
    const start = q.start.get(id);
    if (!start) return null;
    const sa = argsOf(start);
    if (!sa.batch_id && (store.settingsOf(start.project)['run.start_after_s'] ?? 0) <= 0) { clearAutoStart(id); return null; }
    const s = stateOf(id);
    if (s.status !== 'planned' || s.held) return null;
    clearAutoStart(id);
    const recorded = Array.isArray(s.plan?.rulings) ? s.plan.rulings : [];
    const scanned = door.rulings.inPlan(start.project, s.plan?.text ?? '').list;
    const byRuling = new Map();
    for (const x of [...recorded, ...scanned]) if (x?.ruling && !byRuling.has(x.ruling)) byRuling.set(x.ruling, x);
    const conflicts = planRulings(start.project, id, [...byRuling.values()]).filter((x) => x.standing && !x.allowed);
    if (parkOnConflict && conflicts.length > 0) {
      const rulingIds = [...new Set(conflicts.map((x) => x.ruling))];
      const line = `Parked waiting on the owner: plan conflicts with standing ${rulingIds.length === 1 ? 'no' : 'noes'} (${rulingIds.join(', ')})`;
      note(runOf(start), 'run_hold', {
        run: id, project: start.project, by: 'auto', reason: 'ruling-conflict', rulings: rulingIds,
      }, { extra: { line } });
      return { run: id, status: 'planned', parked: true, reason: 'ruling-conflict', rulings: rulingIds, line };
    }
    const plan = s.plan.plan.join('\n');
    busy();
    const versions = s.plan.versions ?? 1;
    const a = argsOf(start);
    const projectCeiling = store.settingsOf(start.project)['run.versions_max'] ?? DEFAULT_VERSIONS_MAX;
    const taskCap = Number.isInteger(versionsMax) ? versionsMax : (Number.isInteger(a.versions_max) ? a.versions_max : projectCeiling);
    const ceiling = Math.min(projectCeiling, Math.max(1, taskCap));
    const exports = Math.min(versions, ceiling);
    const r = {
      id, mode: 'agent', project: start.project, text: a.request, range: a.range ?? null, model: a.model ?? null, plan, team: a.team ?? null, name: a.agent?.name ?? null,
      role: a.agent?.role ?? null, work: a.work ?? null, provider: providerFor(start.project), exports,
    };
    madeWherePlanned(id, start, r.provider);
    const { run, args, shown } = launch(r, 'make');
    note(run, 'run_go', {
      run: id, project: start.project, by: 'auto', auto: true, changed: false, plan, versions, versions_by: 'plan', versions_max: ceiling, exports,
      provider: r.provider, flags: shown, expires: run.expires,
    }, { cls: 'P' });
    spawnAgent(run, args, promptFor({ ...r, phase: 'make', allowed: door.rulings.allowedFor(id) }));
    return { run: id, phase: 'make', status: run.finished ? 'failed' : 'running', parked: false };
  }

  // Yes to the plan, as it is or as the owner changed it: the make phase starts.
  function applyGo(p, ev) {
    const id = p.run;
    const start = q.start.get(id);
    const s = stateOf(id);
    if (s.status !== 'planned') throw new Refusal({ field: 'run', fix: `${id} has no plan waiting: it is ${s.status}.` }, 409);
    clearAutoStart(id);
    let plan = s.plan.plan.join('\n');
    let changed = false;
    if (typeof p.plan === 'string') { changed = p.plan !== plan; plan = p.plan; }
    busy();
    const versions = Number.isInteger(p.versions) ? p.versions : s.plan.versions ?? 1;
    const ceiling = store.settingsOf(start.project)['run.versions_max'] ?? DEFAULT_VERSIONS_MAX;
    const exports = Math.min(versions, ceiling);
    const a = argsOf(start);
    const r = {
      id, mode: 'agent', project: start.project, text: a.request, range: a.range ?? null, model: a.model ?? null, plan, team: a.team ?? null, name: a.agent?.name ?? null,
      role: a.agent?.role ?? null, work: a.work ?? null, provider: providerFor(start.project), exports,
    };
    madeWherePlanned(id, start, r.provider);
    const { run, args, shown } = launch(r, 'make');
    note(run, 'run_go', {
      run: id, project: start.project, by: 'owner', event: ev.id, signed: ev.signed, changed, plan, ...(changed ? { title: titleOf(plan) } : {}), versions, versions_by: Number.isInteger(p.versions) ? 'owner' : 'plan', versions_max: ceiling, exports,
      provider: r.provider, flags: shown, expires: run.expires,
    }, { cls: 'P' });
    // A plan the owner changed is the work's new title.
    if (changed) join(r, id, r.team, titleOf(plan));
    spawnAgent(run, args, promptFor({ ...r, phase: 'make', allowed: door.rulings.allowedFor(id) }));
    return { run: id, phase: 'make', status: run.finished ? 'failed' : 'running', changed, line: `${changed ? 'Changed the plan and started' : 'Started'} the change in ${id}.` };
  }

  function applyDecline(p, ev) {
    const id = p.run;
    const start = q.start.get(id);
    const s = stateOf(id);
    if (s.status !== 'planned') throw new Refusal({ field: 'run', fix: `${id} has no plan waiting: it is ${s.status}.` }, 409);
    clearAutoStart(id);
    const a = argsOf(start);
    const t = touched(id);
    const line = note(runOf(start), 'run_end', {
      run: id, project: start.project, mode: a.mode, phase: 'plan', status: 'declined',
      by: 'owner', event: ev.id, signed: ev.signed, version: null, exports: [], steps: q.steps.get(id).n, ...t,
    }, { key: `${id}:end` });
    return { run: id, status: 'declined', line };
  }

  const picking = new Set();
  async function applyPick(p, ev) {
    const id = p.run;
    const start = q.start.get(id);
    const s = stateOf(id);
    if (s.end?.status !== 'choose' || s.pick || picking.has(id)) throw new Refusal({ field: 'run', fix: `${id} has no versions waiting for a pick.` }, 409);
    const o = s.end.options.find((x) => x.version === p.version);
    if (!o) throw new Refusal({ field: 'version', fix: `${p.version} is not one of ${id}'s versions.` });
    const why = argsOf(q.newest.get(id, 'run_answer')).reply?.options?.find((x) => x.key === o.key)?.why ?? null;
    picking.add(id);
    try {
      const guide = await guideOf(runOf(start), o.version, [...new Set([...(s.end.exports ?? []), ...s.end.options.map((x) => x.version)])]);
      const line = note(runOf(start), 'run_pick', { run: id, project: start.project, by: 'owner', event: ev.id, signed: ev.signed, version: o.version, ...guide, key: o.key, label: o.label, why }, { key: `${id}:pick`, cls: 'P' });
      return { run: id, version: o.version, ...guide, label: o.label, why, line };
    } finally { picking.delete(id); }
  }

  // The run decisions among owner events just written, carried out in order. A decision that can
  // no longer be carried out (the run moved on) is answered with its refusal; the event stays.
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

  // run/go and run/pick as single routes: the event is written with the session, which the store
  // refuses once a passkey is enrolled. Then begin and finish, signed with the passkey, are the way.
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
  };

  const downloadedOf = (id) => (id ? store.getExport(id)?.downloaded ?? null : null);

  // A run as the owner sees it in a list: which agent and team, what it works on, where it stands.
  function summary(row) {
    const a = argsOf(row);
    const s = stateOf(row.lane);
    const last = q.last.get(row.lane);
    const team = a.team ?? null;
    const teamName = team ? argsOf(q.teamFirst.get(team.id)).title ?? team.name ?? null : null;
    const e = s.end ?? {};
    const ready = argsOf(q.newest.get(row.lane, 'run_ready'));
    const version = s.pick?.version ?? e.version ?? null;
    const ansOpts = e.options ? (argsOf(q.newest.get(row.lane, 'run_answer'))?.reply?.options ?? null) : null;
    const revealedRun = e.options ? store.listReveals(row.project).some((r) => r.choice === `run:${row.lane}`) : false;
    return {
      run: row.lane, agent: { id: a.agent?.id ?? row.lane, name: a.agent?.name ?? row.lane, ...(a.agent?.role ? { role: a.agent.role } : {}) }, team: team ? { id: team.id, name: teamName } : null,
      title: q.title.get(row.lane)?.title ?? a.title ?? null,
      doing: s.status === 'running' ? DOING[s.phase] ?? null : DOING[s.status] ?? null,
      time: row.time, mode: a.mode, project: row.project, range: a.range ?? null, request: a.request ?? null, model: a.model ?? null,
      status: s.status, phase: s.phase ?? e.phase ?? (s.status === 'planned' ? 'plan' : null),
      needs: s.status === 'planned' ? 'plan' : s.status === 'choose' ? 'pick' : null,
      starts_at: s.status === 'planned' && !s.held && (store.settingsOf(row.project)['run.start_after_s'] ?? 0) > 0
        ? (autoStarts.get(row.lane)?.starts_at ?? null)
        : null,
      held: s.status === 'planned' && s.held === true,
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
      provider: ready.provider ?? a.provider ?? null,
      served: ready.provider ? servedWords(ready.provider, [...argsOf(q.newest.get(row.lane, 'run_plan')).models ?? [], ...e.models ?? []], ready.model ?? a.model) : null,
      steps: q.steps.get(row.lane).n, line: last ? lineOf({ ...last, args: json(last.args), result: json(last.result) }) : null, ended: q.newest.get(row.lane, 'run_end')?.time ?? null,
    };
  }

  // The whole record of a run's work: which agent and team, its task, what it read and searched
  // (with the records the door says it read), what it changed, on which media and time ranges,
  // and the reasons it gave. Reasons of two
  // versions wait for the owner's pick.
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
    const start = q.start.get(lane);
    if (!start) throw new Refusal({ field: 'run', fix: `no run ${lane}.` }, 404);
    const after = params.get('after');
    if (after !== null && !/^\d{1,12}$/.test(after)) throw new Refusal({ field: 'after', fix: 'after is the next number from the last read of this run, or 0.' });
    const sum = summary(start);
    const hide = runWaits(store, start.project, lane, argsOf(q.newest.get(lane, 'run_answer'))?.reply);
    const startedOf = (c) => {
      if (typeof c.result?.started === 'string' && Number.isFinite(Date.parse(c.result.started))) return c.result.started;
      const t = Date.parse(c.time);
      if (typeof c.ms === 'number' && c.ms > 0 && Number.isFinite(t)) return new Date(t - c.ms).toISOString();
      return c.time;
    };
    const earliest = (xs) => { const f = xs.filter(Boolean); return f.length ? f.reduce((a, b) => (a < b ? a : b)) : null; };
    const latest = (xs) => { const f = xs.filter(Boolean); return f.length ? f.reduce((a, b) => (a > b ? a : b)) : null; };
    const trees = treesOf(store);
    const childLanes = trees.under(lane);
    const tokens = childLanes.length ? store.tokens() : [];
    const childMap = new Map();
    const nowMs = Date.now();
    for (const cl of childLanes) {
      const own = tokens.filter((t) => t.lane === cl);
      const parent_lane = own[0]?.by ?? lane;
      const parent_call = q.mintCall.get(parent_lane, cl)?.id ?? null;
      const liveToken = own.some((t) => !t.revoked && (!t.expires || nowMs < Date.parse(t.expires)));
      childMap.set(cl, { parent_lane, parent_call, firstTokenTime: own[0]?.time ?? null, liveToken, revokedAt: trees.revokedAt(cl) });
    }
    const linked = new Set();
    const useToCall = new Map();
    const useRow = new Map();
    const parentUseRows = new Map();
    for (const r of q.laneRows.all(lane)) {
      if (r.via !== 'runner') continue;
      const res = json(r.result);
      if (Number.isInteger(res?.call)) linked.add(res.call);
      if (!r.tool.startsWith('run_') && typeof res?.use_id === 'string') {
        useToCall.set(res.use_id, r.id);
        useRow.set(res.use_id, { id: r.id, tool: r.tool, time: r.time, ms: r.ms, status: r.status, args: json(r.args), result: res });
      }
      if (typeof res?.parent_use === 'string') {
        const list = parentUseRows.get(res.parent_use) ?? [];
        list.push({ id: r.id, tool: r.tool, time: r.time, ms: r.ms, status: r.status, result: res });
        parentUseRows.set(res.parent_use, list);
      }
    }
    const liveRun = live.get(lane) ?? null;
    const running = [];
    if (liveRun) {
      for (const [useId, u] of liveRun.uses) {
        const tName = useName(u.name);
        running.push({
          use_id: useId, tool: tName, line: lineFor(tName, door.guard(u.input)),
          started: u.started, ended: null, lane,
          parent_lane: u.parent_use ? lane : null,
          parent_use: u.parent_use ?? null,
          parent_call: u.parent_use ? (useToCall.get(u.parent_use) ?? null) : null,
        });
      }
    }
    const childRunningLanes = new Set();
    if (childLanes.length) {
      for (const r of store.activity.running()) {
        const info = childMap.get(r.lane);
        if (!info) continue;
        childRunningLanes.add(r.lane);
        running.push({
          use_id: null, tool: r.tool ?? null, line: r.line ?? null,
          started: r.since ?? null, ended: null, lane: r.lane,
          parent_lane: info.parent_lane, parent_use: null, parent_call: info.parent_call,
        });
      }
    }
    // While a phase goes, the door's rows after the runner's newest wait for the next read, so a
    const allLanes = [lane, ...childLanes];
    const placeholders = allLanes.map(() => '?').join(', ');
    const afterId = Number(after ?? 0);
    const cutoff = liveRun ? q.lastRunnerRow.get(lane)?.id ?? 0 : Infinity;
    const ids = liveRun
      ? db.prepare(`SELECT id FROM calls WHERE lane IN (${placeholders}) AND id > ? AND id <= ? ORDER BY id LIMIT ?`).all(...allLanes, afterId, cutoff, STEP_PAGE).map((r) => r.id)
      : db.prepare(`SELECT id FROM calls WHERE lane IN (${placeholders}) AND id > ? ORDER BY id LIMIT ?`).all(...allLanes, afterId, STEP_PAGE).map((r) => r.id);
    const conceptCache = new Map();
    const knownConcept = (id) => {
      if (typeof id !== 'string' || !id) return null;
      if (!conceptCache.has(id)) conceptCache.set(id, store.getConcept(id) ? id : null);
      return conceptCache.get(id);
    };
    const ZERO_Q = new Q(0n);
    const normRange = (a, b, { span = false } = {}) => {
      try {
        const qa = a instanceof Q ? a : (typeof a === 'string' && a.endsWith('s') ? readTv(a) : readTime(a));
        const qb0 = b instanceof Q ? b : (typeof b === 'string' && b.endsWith('s') ? readTv(b) : readTime(b));
        if (!qa || !qb0) return null;
        const qb = span ? qa.add(qb0) : qb0;
        if (qa.cmp(ZERO_Q) < 0 || qb.cmp(qa) <= 0) return null;
        return { in: qa.toString(), out: qb.toString(), in_s: round6(qa.toNumber()), out_s: round6(qb.toNumber()) };
      } catch { return null; }
    };
    const rangeFromUri = (uri) => {
      const r = parseRef(uri);
      return r && r.in && r.out ? normRange(r.in, r.out) : null;
    };
    const linkQ = db.prepare('SELECT from_uri, concept FROM concept_links WHERE id = ?');
    const stepCraft = (c, call) => {
      const src = call ?? c;
      const records = Array.isArray(src?.records?.list) ? src.records.list
        : Array.isArray(src?.records) ? src.records
        : Array.isArray(c.result?.records) ? c.result.records : [];
      const args = src?.args ?? c.args ?? {};
      const toolName = String(src?.tool ?? c.tool ?? '').replace(/^mcp__cut0__/, '');
      let concept = null;
      let film_range = null;
      // 1. Created step records (technique + film_range / about).
      for (const r of records) {
        if (r.change !== 'created' || r.kind !== 'step') continue;
        const st = store.getStep(r.record);
        if (!st) continue;
        if (!concept && st.technique) concept = knownConcept(st.technique);
        if (!film_range && st.film_range) film_range = normRange(st.film_range.in, st.film_range.out);
        if (!film_range && st.about?.in !== undefined && st.about?.out !== undefined) film_range = normRange(st.about.in, st.about.out);
      }
      // 2. Created concept_link records (to + from_uri range).
      for (const r of records) {
        if (r.change !== 'created' || r.kind !== 'concept_link') continue;
        const lk = linkQ.get(r.record);
        if (!lk) continue;
        if (!concept && lk.concept) concept = knownConcept(lk.concept);
        if (!film_range && lk.from_uri) film_range = rangeFromUri(lk.from_uri);
      }
      // 3. Created export record (split edit -> j-cut / l-cut + exact rational clip/timeline range).
      for (const r of records) {
        if (r.change !== 'created' || r.kind !== 'export') continue;
        const ex = store.getExport(r.record);
        if (!ex) continue;
        if (Array.isArray(ex.clips)) {
          for (const cl of ex.clips) {
            if (cl.audio) {
              const isJ = cl.audio.lead > 0;
              const isL = (cl.audio.frames - cl.audio.lead) > cl.frames;
              if (!concept && isJ) concept = knownConcept('j-cut');
              else if (!concept && isL) concept = knownConcept('l-cut');
              if (!film_range && (isJ || isL) && cl.offset && cl.duration) {
                film_range = normRange(cl.offset, cl.duration, { span: true });
              }
            }
          }
        }
        if (!film_range && ex.duration) film_range = normRange(ZERO_Q, ex.duration);
      }
      // 3b. export_fcpxml arguments (e.g. dry_run split edit).
      if (toolName === 'export_fcpxml' && Array.isArray(args?.ranges)) {
        let cur = ZERO_Q;
        for (const rg of args.ranges) {
          if (!rg || typeof rg !== 'object') continue;
          const rIn = readTime(rg.in);
          const rOut = readTime(rg.out);
          const dur = rIn && rOut && rOut.cmp(rIn) > 0 ? rOut.sub(rIn) : null;
          const aStart = rg.audioStart !== undefined ? readTime(rg.audioStart) : null;
          const aDur = rg.audioDuration !== undefined ? readTime(rg.audioDuration) : null;
          const isJ = !!(aStart && rIn && aStart.cmp(rIn) < 0);
          const isL = !!(rOut && aDur && (aStart ?? rIn) && (aStart ?? rIn).add(aDur).cmp(rOut) > 0);
          if (!concept && isJ) concept = knownConcept('j-cut');
          else if (!concept && isL) concept = knownConcept('l-cut');
          if (!film_range && (isJ || isL) && dur) film_range = normRange(cur, cur.add(dur));
          if (dur) cur = cur.add(dur);
        }
        if (!film_range && cur.cmp(ZERO_Q) > 0) film_range = normRange(ZERO_Q, cur);
      }
      // 4. Fallback film_range from created claim/branch, read URI, or touched media.
      if (!film_range) {
        for (const r of records) {
          if (r.change !== 'created') continue;
          if (r.kind === 'claim') {
            const cl = store.getClaim(r.record);
            if (cl?.about?.in !== null && cl?.about?.out !== null) { film_range = normRange(cl.about.in, cl.about.out); if (film_range) break; }
          } else if (r.kind === 'branch') {
            const br = store.getBranch(r.record);
            const first = br?.ranges?.find((x) => x.in !== null && x.out !== null);
            if (first) { film_range = normRange(first.in, first.out); if (film_range) break; }
          }
        }
      }
      if (!film_range && typeof args?.uri === 'string') film_range = rangeFromUri(args.uri);
      if (!film_range) {
        const media = src?.media ?? c.result?.media ?? [];
        for (const m of media) {
          if (Number.isFinite(m?.in_s) && Number.isFinite(m?.out_s) && m.out_s > m.in_s) {
            film_range = normRange(m.in_s, m.out_s);
            if (film_range) break;
          }
        }
      }
      return { concept, film_range };
    };
    const steps = [];
    for (const id of ids) {
      const c = store.activity.get(id);
      const started = startedOf(c);
      const ended = c.time;
      const useId = typeof c.result?.use_id === 'string' ? c.result.use_id : null;
      const parentUse = typeof c.result?.parent_use === 'string' ? c.result.parent_use : null;
      const childInfo = c.lane !== lane ? childMap.get(c.lane) : null;
      const parent_lane = childInfo ? childInfo.parent_lane : parentUse ? lane : null;
      const parent_call = childInfo ? childInfo.parent_call : parentUse ? (useToCall.get(parentUse) ?? null) : null;
      const trace = { started, ended, parent_lane, parent_call, ...(useId ? { use_id: useId } : {}), ...(parentUse ? { parent_use: parentUse } : {}) };
      if (c.via !== 'runner') {
        if (!linked.has(id)) steps.push({ kind: 'door', ...c, line: lineOf(c), ...trace, ...stepCraft(c, null) });
        continue;
      }
      const kind = c.tool.startsWith('run_') ? c.tool.slice(4) : 'tool';
      if (kind === 'answer' && hide) c.args = answerHidden(c.args);
      const call = Number.isInteger(c.result?.call) ? store.activity.get(c.result.call) : null;
      const craft = kind === 'tool' ? stepCraft(c, call) : { concept: null, film_range: null };
      steps.push({ kind, ...c, line: lineOf(c), ...trace, ...craft, ...(kind === 'tool' ? { door: call } : {}) });
    }
    const subagents = [];
    const parentUseIds = new Set([...parentUseRows.keys(), ...running.map((r) => r.parent_use).filter(Boolean)]);
    for (const pUseId of parentUseIds) {
      const pRow = useRow.get(pUseId) ?? null;
      const pLive = liveRun?.uses.get(pUseId) ?? null;
      const groupRows = parentUseRows.get(pUseId) ?? [];
      const groupLive = running.filter((r) => r.parent_use === pUseId);
      const pTool = pRow?.tool ?? (pLive ? useName(pLive.name) : null);
      const pArgs = pRow ? pRow.args : pLive ? door.guard(pLive.input) : null;
      const name = str(pArgs?.description) || str(pArgs?.subagent_type) || str(pArgs?.name) || pTool || pUseId;
      const isActive = !!pLive || groupLive.length > 0;
      const started = earliest([pRow ? startedOf(pRow) : null, pLive?.started ?? null, ...groupRows.map(startedOf), ...groupLive.map((r) => r.started)]);
      const ended = isActive ? null : (pRow?.time ?? latest(groupRows.map((r) => r.time)));
      const status = isActive ? 'running' : pRow ? (pRow.status >= 400 ? 'failed' : 'done') : (liveRun ? 'running' : 'done');
      const stepCount = groupRows.filter((r) => !r.tool.startsWith('run_')).length;
      subagents.push({
        id: pUseId, lane, parent_lane: lane, parent_call: useToCall.get(pUseId) ?? null, parent_use: pUseId,
        tool: pTool, name, started, ended, status, steps: stepCount,
      });
    }
    for (const cl of childLanes) {
      const info = childMap.get(cl);
      const cRows = q.laneRows.all(cl);
      const isActive = childRunningLanes.has(cl) || info.liveToken;
      const started = earliest([info.firstTokenTime, ...cRows.map((r) => startedOf({ ...r, result: json(r.result) }))]);
      const ended = isActive ? null : latest([info.revokedAt, ...cRows.map((r) => r.time)]);
      const role = store.roleOfLane(cl);
      subagents.push({
        id: cl, lane: cl, parent_lane: info.parent_lane, parent_call: info.parent_call, parent_use: null,
        tool: 'token_mint', name: role?.name ?? cl, started, ended, status: isActive ? 'running' : 'done', steps: cRows.length,
      });
    }
    subagents.sort((a, b) => String(a.started ?? '').localeCompare(String(b.started ?? '')) || a.id.localeCompare(b.id));
    const plan = q.newest.get(lane, 'run_plan');
    const pa = plan ? argsOf(plan) : null;
    const ans = q.newest.get(lane, 'run_answer');
    const aa = ans ? argsOf(ans) : null;
    const s = stateOf(lane);
    const version = sum.version ? store.getExport(sum.version) : null;
    const go = q.newest.get(lane, 'run_go');
    const goArgs = go ? argsOf(go) : null;
    const endRow = ['versions', 'standing-noes'].includes(s.end?.reason) ? q.newest.get(lane, 'run_end') : null;
    const said = endRow ? lineOf({ ...endRow, args: json(endRow.args), result: json(endRow.result) }) : null;
    const revealedRun = store.listReveals(start.project).some((r) => r.choice === `run:${lane}`);
    return {
      ...sum,
      plan: pa ? {
        lines: pa.plan, versions: goArgs?.versions ?? pa.versions ?? 1, ...(goArgs ? { versions_by: goArgs.versions_by ?? 'plan' } : {}), estimate: pa.estimate,
        rulings: planRulings(start.project, lane, pa.rulings ?? []), rulings_more: pa.rulings_more ?? 0,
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
      subagents,
      running,
      steps, next: ids.at(-1) ?? afterId, more: ids.length === STEP_PAGE,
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
    // limits: the time limit of each phase in seconds (ask, plan, agent), read when a phase starts.
    start, stop, stopLive, hold, go, autoGo, decline, pick, view, stateOf, live, maxRuns, limits: limitsS, guideAgain,
    // After POST /api/owner/finish: the run decisions among the events written, carried out.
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
        .map((x) => ({
          run: x.run, needs: x.needs, project: x.project, title: x.title, agent: x.agent, team: x.team, time: x.time, starts_at: x.starts_at, held: x.held,
          ...(x.parked_reason ? { parked_reason: x.parked_reason, ...(x.parked_rulings ? { parked_rulings: x.parked_rulings } : {}) } : {}),
        }));
    },
    // When the daemon stops: every phase going is stopped and its run noted as interrupted.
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
