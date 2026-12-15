// The plain line of one step an agent took, for the activity log: a verb and its object, made from
// the tool's name and arguments by a fixed template, never by a model. The same templates serve
// calls through cut0's door, a run of an agent cut0 starts, and Claude Code sessions the owner
// turns on. Anything quoted from the arguments has its secrets, paths and media file names taken
// out first (redact.mjs), so a line is safe to show whatever the arguments were.
//
//   lineFor('Bash', { command: 'npm test' })                      Ran "npm test"
//   lineFor('mcp__cut0__propose', { project: 'demo', claims })    Proposed 3 claims in demo
//   lineFor('Read', { file_path }, { status: 500 })               Read a .mjs file (failed)
import path from 'node:path';
import { redactText } from './redact.mjs';

const LINE_MAX = 200;
const QUOTE_MAX = 80;
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const count = (v) => (Array.isArray(v) ? v.length : 0);
const andList = (xs) => (xs.length > 1 ? `${xs.slice(0, -1).join(', ')} and ${xs.at(-1)}` : xs[0]);

// A word from the arguments: a name, kept to letters, digits and a few marks.
export const word = (v, n = 40) => (typeof v === 'string' ? v.replace(/[^\p{L}\p{N} _.:-]/gu, '').trim().slice(0, n) : '');
// Text from the arguments, quoted: redacted, on one line, cut short.
export function quote(v, n = QUOTE_MAX) {
  if (typeof v !== 'string' || !v.trim()) return null;
  const lines = redactText(v).split('\n').map((l) => l.trim()).filter(Boolean);
  let s = (lines[0] ?? '').replace(/\s+/g, ' ');
  if (s.length > n) s = `${s.slice(0, n - 3).trimEnd()}...`;
  else if (lines.length > 1) s += ' ...';
  return `"${s.replace(/"/g, "'")}"`;
}
// "a .mjs file" from a path (or from a withheld path, which keeps its extension).
function fileWord(p, noun = 'file') {
  const ext = p && typeof p === 'object' ? p.ext : typeof p === 'string' ? path.extname(p).toLowerCase() : '';
  return /^\.[a-z0-9]{1,8}$/.test(ext ?? '') ? `a ${ext} ${noun}` : `a ${noun}`;
}
function gridWords(a) {
  if (!count(a.cells)) return '';
  const cell = (c, i) => word(a.labels?.[i]) || (c && typeof c === 'object' && (word(c.branch) || (word(c.decision) && `${word(c.decision)} option ${word(c.option, 4)}`) || word(c.export))) || 'a range';
  return ` of ${plural(count(a.cells), 'option')} played together (${andList(a.cells.map(cell))})`;
}
function host(u) {
  if (typeof u !== 'string') return 'the web';
  try { return word(new URL(u).hostname, 80) || 'the web'; } catch { return 'the web'; }
}
// "cut0://claim/c12" as "the claim c12"; addresses with more parts as "a range" and the like.
function address(uri) {
  const range = rangeWords(uri);
  if (range) return range;
  const m = typeof uri === 'string' ? /^cut0:\/\/([a-z_]+)(?:\/(.*))?$/.exec(uri) : null;
  if (!m) return 'a cut0 address';
  const [, type, rest = ''] = m;
  const id = /^[a-z0-9_-]{1,40}$/i.test(rest) ? ` ${rest}` : '';
  return `the ${type.replace(/_/g, ' ')}${id}`;
}

// Tool names as Claude Code gives them: built-in ("Bash"), or from an MCP server ("mcp__cut0__find").
export function splitTool(name) {
  const m = typeof name === 'string' ? /^mcp__(.+?)__(.+)$/.exec(name) : null;
  return m ? { server: m[1], tool: m[2] } : { server: null, tool: typeof name === 'string' ? name : '' };
}

// Claude Code's own tools.
const BUILT_IN = {
  Bash: (a) => (a.run_in_background ? `Started ${quote(a.command) ?? 'a command'} in the background` : quote(a.command) ? `Ran ${quote(a.command)}` : 'Ran a command'),
  BashOutput: () => 'Read the output of a background command',
  KillShell: () => 'Stopped a background command',
  KillBash: () => 'Stopped a background command',
  Read: (a) => `Read ${fileWord(a.file_path)}`,
  Write: (a) => `Wrote ${fileWord(a.file_path)}`,
  Edit: (a) => (a.replace_all ? `Replaced every match in ${fileWord(a.file_path)}` : `Edited ${fileWord(a.file_path)}`),
  MultiEdit: (a) => `Made ${plural(count(a.edits), 'edit')} to ${fileWord(a.file_path)}`,
  NotebookEdit: (a) => ({ insert: 'Added a cell to', delete: 'Deleted a cell from' }[a.edit_mode] ?? 'Edited a cell in') + ` ${fileWord(a.notebook_path, 'notebook')}`,
  Glob: (a) => (quote(a.pattern) ? `Listed files matching ${quote(a.pattern)}` : 'Listed files'),
  Grep: (a) => (quote(a.pattern) ? `Searched file contents for ${quote(a.pattern)}` : 'Searched file contents'),
  LS: () => 'Listed a folder',
  WebFetch: (a) => `Fetched a page from ${host(a.url)}`,
  WebSearch: (a) => (quote(a.query) ? `Searched the web for ${quote(a.query)}` : 'Searched the web'),
  Task: (a) => `Started a subagent${word(a.subagent_type) ? ` (${word(a.subagent_type)})` : ''}`,
  Agent: (a) => `Started a subagent${word(a.subagent_type) ? ` (${word(a.subagent_type)})` : ''}`,
  TaskOutput: () => 'Read the output of a background task',
  TaskStop: () => 'Stopped a background task',
  TodoWrite: (a) => `Updated the to-do list (${plural(count(a.todos), 'item')})`,
  Skill: (a) => (word(a.skill ?? a.command ?? a.name) ? `Used the skill ${word(a.skill ?? a.command ?? a.name)}` : 'Used a skill'),
  ToolSearch: () => 'Looked up tools',
  AskUserQuestion: (a) => (count(a.questions) > 1 ? `Asked the owner ${count(a.questions)} questions` : 'Asked the owner a question'),
  ExitPlanMode: () => 'Presented a plan',
  EnterPlanMode: () => 'Started planning',
  SendMessage: () => 'Sent a message to another agent',
  ListMcpResourcesTool: () => 'Listed MCP resources',
  ReadMcpResourceTool: () => 'Read an MCP resource',
};

// cut0's own tools, through the door (the same names over MCP, the API and the CLI).
const RECORD_LISTS = ['claims', 'decisions', 'branches', 'concepts', 'links', 'steps', 'guides', 'actions'];
const ONE = { claims: 'claim', decisions: 'decision', branches: 'branch', concepts: 'concept', links: 'link', steps: 'step', guides: 'guide', actions: 'action' };
const MANY = { branches: 'branches' };
const inProject = (a) => (word(a.project) ? ` in ${word(a.project)}` : '');
const CUT0 = {
  find: (a) => {
    const said = quote(a.text) ?? quote(Array.isArray(a.phrasings) ? a.phrasings[0] : null);
    const more = count(a.phrasings) > 1 ? ` and ${plural(count(a.phrasings) - 1, 'more phrasing')}` : '';
    return said ? `Searched the project memory for ${said}${more}` : `Listed ${word(a.type) ? `${word(a.type)} records` : 'records'}${inProject(a)}`;
  },
  read: (a) => `Read ${address(a.uri)}`,
  brief: (a) => `Read the brief${word(a.scene) ? ` for ${word(a.scene)}` : ''}${inProject(a)}`,
  propose: (a) => {
    const parts = RECORD_LISTS.filter((k) => count(a[k])).map((k) => plural(count(a[k]), ONE[k], MANY[k]));
    const list = andList(parts) ?? 'nothing';
    return `Proposed ${list}${inProject(a)}`;
  },
  board_post: (a) => `Posted ${word(a.kind) ? `a ${word(a.kind)}` : 'a note'} to the board${inProject(a)}`,
  board_inbox: () => 'Read its inbox',
  lane_checkpoint: () => 'Saved a checkpoint',
  lane_resume: () => 'Picked up its lane',
  ingest: (a) => `Ingested a folder${inProject(a)}`,
  export_fcpxml: (a) => `${a.dry_run === true ? 'Checked, without writing it,' : 'Exported'} a timeline version${word(a.name) ? ` named "${word(a.name, 80)}"` : ''}${count(a.ranges) ? ` (${plural(count(a.ranges), 'range')})` : ''}${inProject(a)}`,
  preview: (a) => (a.id !== undefined && a.recipe === undefined ? 'Checked a preview'
    : `Made a preview${{ range: ' of a range', change: ' of a change', pair: ' of two ranges side by side', grid: gridWords(a) }[a.recipe] ?? ''}${a.loop === true ? ' to loop' : ''}${inProject(a)}`),
  frame_lookup: (a) => `Looked up ${a.image && typeof a.image === 'object' && (a.image.asset !== undefined || a.image.path !== undefined) ? 'a frame of a clip' : 'a picture'}${a.film !== undefined ? ' in the film' : ''}${inProject(a)}`,
  relay: () => 'Relayed the owner\'s words',
  token_mint: (a) => `Minted a token${word(a.lane) ? ` for ${word(a.lane)}` : ''}`,
  token_revoke: (a) => `Revoked ${word(a.lane) ? `the tokens of ${word(a.lane)}` : 'a token'}`,
  import_board: (a) => `Imported an earlier board${inProject(a)}`,
  import_fcp: (a) => `Read a Final Cut library${inProject(a)}`,
  import_fcp_watch: (a) => (a.on === false ? `Stopped watching a Final Cut library${inProject(a)}` : `Watched a Final Cut library${inProject(a)}`),
  backup: () => 'Backed up the database',
};

// The steps of a run cut0 starts (runner.mjs) that are not tool calls: its start, what the agent
// was given, the agent's stated intent and answer (counted, never quoted), and its end.
const MODE = { ask: 'Ask', agent: 'Agent' };
const seconds = (t) => {
  const [n, d] = String(t).replace(/s$/, '').split('/').map(Number);
  const v = d ? n / d : n;
  return Number.isFinite(v) ? String(Math.round(v * 1000) / 1000) : '?';
};
// "the range a0123456789abcdef 1-3 s" from a range address.
export function rangeWords(uri) {
  const m = typeof uri === 'string' ? /^cut0:\/\/range\/(a[0-9a-f]{16})\/(\d+(?:\/\d+)?s?)-(\d+(?:\/\d+)?s?)$/.exec(uri) : null;
  if (m) return `the range ${m[1]} ${seconds(m[2])}-${seconds(m[3])} s`;
  const a = typeof uri === 'string' ? /^cut0:\/\/asset\/(a[0-9a-f]{16})$/.exec(uri) : null;
  return a ? `the asset ${a[1]}` : null;
}
const wordsIn = (t) => (typeof t === 'string' ? t.trim().split(/\s+/).filter(Boolean).length : 0);
const FAILED = {
  spawn: () => 'the agent program could not start',
  tools: () => 'the agent offered tools other than cut0\'s',
  mcp: () => 'the agent could not connect to cut0',
  provider: () => 'the agent would not use Anthropic, and run.provider is anthropic',
  // A login is named only for a status that says the turn needed one.
  turn: (a) => `the Fireworks route could not serve a turn${Number.isInteger(a.api_status) ? ` (status ${a.api_status})` : ''}${[401, 403].includes(a.api_status) ? ': Auto likely picked a model that needs a Claude login' : ''}. Run it again, or use the default route.`,
  exit: (a) => `the agent exited with code ${Number.isInteger(a.exit) ? a.exit : '?'}`,
  signal: (a) => `the agent was ended by ${word(a.signal) || 'a signal'}`,
  error_max_turns: () => 'it reached its turn limit',
  error_max_budget_usd: () => 'it reached its budget',
  error_during_execution: () => 'an error during the run',
};
// A version's guide, or that cut0 could not make it.
const guideWords = (a) => (word(a.guide) ? `; how to make it in Final Cut Pro: guide ${word(a.guide)}` : a.guides_not_made ? '; cut0 could not make its Final Cut Pro guide' : '');
const END = {
  done: (a) => (a.mode === 'agent' ? `Finished with a new version${word(a.version) ? ` ${word(a.version)}` : ''}` : 'Finished with an answer'),
  incomplete: (a) => {
    if (a.reason === 'versions' && Number.isInteger(a.written) && Number.isInteger(a.allowed)) {
      return `Finished incomplete: ${plural(a.written, 'version')} written of the ${a.allowed} the plan allowed; ${Number.isInteger(a.refused) ? a.refused : 'one'} more refused. To have more, start the run again and set more versions at go.`;
    }
    if (a.reason === 'standing-noes') {
      const ids = Array.isArray(a.rulings) ? a.rulings.map((x) => word(x)).filter(Boolean) : [];
      return `Finished incomplete: ${plural(Number.isInteger(a.refused) ? a.refused : 0, 'export')} refused for the owner's standing noes${ids.length ? ` (${ids.join(', ')})` : ''}. It asks the owner: allow a no for a run, or leave it.`;
    }
    return a.mode !== 'agent' ? 'Finished without an answer' : a.phase === 'plan' ? 'Finished without a plan' : 'Finished without a new version';
  },
  choose: (a) => {
    const v = Array.isArray(a.options) ? a.options.map((o) => word(o?.version)).filter(Boolean) : [];
    return `Finished with two versions to choose from${v.length === 2 ? `: ${v[0]} and ${v[1]}` : ''}`;
  },
  declined: () => 'Declined by the owner: the plan did not run',
  stopped: () => 'Stopped by the owner',
  timeout: (a) => `Stopped at the time limit${Number.isInteger(a.limit_s) ? ` of ${a.limit_s} s` : ''}`,
  interrupted: () => 'Interrupted: the daemon stopped during the run',
  failed: (a) => `Failed: ${Object.hasOwn(FAILED, a.reason) ? FAILED[a.reason](a) : 'the agent reported an error'}`,
};
// Models Fireworks serves, by the last part of their id, in their own names.
const MODEL_NAMES = {
  'kimi-k3': 'Kimi K3', 'kimi-k3-fast': 'Kimi K3 Fast', 'glm-5p3': 'GLM 5.3', 'glm-5p3-fast': 'GLM 5.3 Fast', 'glm-5p3-flash': 'GLM 5.3 Flash',
  'deepseek-v4p1-flash': 'DeepSeek V4.1 Flash',
};
// Where a run's model calls went and which models served its turns, each named once: "Fireworks,
// DeepSeek V4.1 Flash and GLM 5.3". When no turn named one, the model the run started with:
// "Fireworks, model auto".
export function servedWords(provider, models = [], model = null) {
  if (!provider || typeof provider !== 'object') return null;
  const to = provider.route === 'fireworks' ? 'Fireworks' : provider.anthropic === true ? 'Anthropic' : word(provider.host) || word(provider.via) || 'another provider';
  const names = [...new Set((Array.isArray(models) ? models : []).filter((m) => typeof m === 'string').map((m) => {
    const id = m.split('/').at(-1);
    return MODEL_NAMES[id] ?? (word(id) ? `model ${word(id)}` : null);
  }).filter(Boolean))];
  if (names.length) return `${to}, ${names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : names[0]}`;
  return `${to}${word(model) ? `, model ${word(model)}` : ''}`;
}
const RUN = {
  run_start: (a) => `Started an ${MODE[a.mode] ?? 'agent'} run${inProject(a)}${rangeWords(a.range) ? ` on ${rangeWords(a.range)}` : ''}${a.provider?.route === 'fireworks' ? ' through Fireworks' : ''}`,
  run_ready: (a) => {
    if (a.connected === false) return 'Could not connect to cut0';
    const to = a.phase === 'plan' ? ' to plan the change' : a.phase === 'make' ? ' to make the change' : '';
    if (count(a.tools)) return `Connected to cut0 with ${plural(count(a.tools), 'tool')}${to}`;
    return a.connected === true ? `Connected to cut0${to}` : 'Started the agent';
  },
  run_plan: (a) => `Planned the change in ${plural(count(a.plan), 'line')}, for the owner to agree to`,
  run_go: (a) => (a.changed === true ? 'The owner changed the plan and started the change' : 'The owner agreed to the plan'),
  run_pick: (a) => `The owner picked ${word(a.version) || 'a version'}${a.label ? ` (${quote(a.label)})` : ''}${guideWords(a)}`,
  run_intent: (a) => `Stated its intent${wordsIn(a.intent) ? ` (${plural(wordsIn(a.intent), 'word')})` : ''}`,
  run_capped: (a) => `Kept the first ${plural(Number.isInteger(a.kept) ? a.kept : 0, 'step')} of this phase; the rest are only counted`,
  run_answer: (a) => `${a.mode === 'agent' ? 'Reported the change' : 'Answered'} in ${plural(wordsIn(a.answer), 'word')}${rangeWords(a.clip) ? ` with a clip of ${rangeWords(a.clip)}` : ''}`,
  run_end: (a) => {
    const head = (END[a.status] ?? (() => 'Ended'))(a);
    if (a.status === 'incomplete' && ['versions', 'standing-noes'].includes(a.reason) && head.endsWith('.')) return head;
    const steps = !Number.isInteger(a.steps) ? '' : head.endsWith('.') ? ` Ended after ${plural(a.steps, 'step')}.` : ` after ${plural(a.steps, 'step')}`;
    return `${head}${steps}${a.status === 'done' ? guideWords(a) : ''}`;
  },
};

// How the call ended, as a few words after the line. outcome: { status, kind, exit } as the
// activity log keeps it; a status under 400 (or none) is a call that worked.
function ending({ status, kind, exit } = {}) {
  if (kind === 'declined') return ' (declined)';
  if (kind === 'interrupted') return ' (interrupted)';
  if (kind === 'no_result') return ' (no result seen)';
  if (kind === 'off') return ' (ended while off)';
  if (Number.isInteger(exit)) return ` (exit ${exit})`;
  if (!status || status < 400) return '';
  return status >= 500 ? ' (failed)' : ' (refused)';
}

// The plain line for one call. tool: a built-in name, a cut0 tool, or mcp__<server>__<tool>.
export function lineFor(tool, args = {}, outcome = {}) {
  const a = args && typeof args === 'object' && !Array.isArray(args) ? args : {};
  const { server, tool: name } = splitTool(tool);
  let line;
  try {
    if (server === null && Object.hasOwn(BUILT_IN, name)) line = BUILT_IN[name](a);
    else if (server === null && Object.hasOwn(RUN, name)) line = RUN[name](a);
    else if ((server === null || server === 'cut0') && Object.hasOwn(CUT0, name)) line = CUT0[name](a);
    else if (server !== null) line = `Used ${word(name) || 'a tool'} on ${word(server) || 'an MCP server'}`;
    else line = `Used ${word(name) || 'a tool'}`;
  } catch {
    line = `Used ${word(name) || 'a tool'}`;
  }
  const out = `${line}${ending(outcome)}`;
  return out.length > LINE_MAX ? `${out.slice(0, LINE_MAX - 3)}...` : out;
}

// A line cut to `n` characters, never between the two halves of a pair.
export function cut(s, n) {
  if (s.length <= n) return s;
  let end = n - 3;
  if (/[\uD800-\uDBFF]/.test(s[end - 1])) end -= 1;
  return `${s.slice(0, end)}...`;
}
// Control, direction and zero-width characters, which would reorder or hide what the owner reads.
const UNSEEN = /[\u200B-\u200F\u202A-\u202E\u2060-\u2064\u2066-\u2069\uFEFF\u061C]/g;

// The plain line of one kept call (a row as the activity log lists it): the line a connector or a
// run wrote for its own call, on one line and cut short; for a call through the door, whose reply
// line is written for the agent, the template of one of cut0's own tools, and for any other name
// (a run's step or a built-in an agent named itself) only that it used it.
const DOOR = new Set(['http', 'mcp']);
export function callLine(row) {
  const own = row?.result?.line;
  const outcome = { status: row?.status };
  if (!DOOR.has(row?.via)) {
    return typeof own === 'string' ? cut(own.replace(/[\t\n\v\f\r\u0085]+/g, ' ').replace(UNSEEN, '').replace(/\p{Cc}/gu, '').replace(/ {2,}/g, ' ').trim(), LINE_MAX) : lineFor(row?.tool, row?.args ?? {}, outcome);
  }
  const { server, tool } = splitTool(row?.tool);
  if ((server === null || server === 'cut0') && Object.hasOwn(CUT0, tool)) return lineFor(row.tool, row?.args ?? {}, outcome);
  return cut(`Used ${word(tool) || 'a tool'}${ending(outcome)}`, LINE_MAX);
}
