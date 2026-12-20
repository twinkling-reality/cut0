// The plain line of one step an agent took, for the activity log: a verb and its object, made from
// the tool's name and arguments by a fixed template, never by a model. The same templates serve
// calls through cut0's door, a run of an agent cut0 starts, and Claude Code sessions the owner
// turns on. Anything quoted from the arguments has its secrets, paths and media file names taken
// out first (redact.mjs), so a line is safe to show whatever the arguments were. A line is for the
// owner: it counts nothing, names no project and no id, and uses the owner's words for what cut0
// keeps (a finding, a question, a version, a scene), never cut0's own (claim, decision, branch, part).
//
//   lineFor('Bash', { command: 'npm test' })                      Ran "npm test"
//   lineFor('mcp__cut0__propose', { project: 'demo', claims })    Proposed findings
//   lineFor('Read', { file_path }, { status: 500 })               Read a .mjs file (failed)
import path from 'node:path';
import { redactText } from './redact.mjs';
import { usd } from './run-cost.mjs';

const LINE_MAX = 200;
const QUOTE_MAX = 80;
const count = (v) => (Array.isArray(v) ? v.length : 0);
const andList = (xs) => (xs.length > 1 ? `${xs.slice(0, -1).join(', ')} and ${xs.at(-1)}` : xs[0]);

// A word from the arguments: a name, kept to letters, digits and a few marks.
export const word = (v, n = 40) => (typeof v === 'string' ? v.replace(/[^\p{L}\p{N} _.:-]/gu, '').trim().slice(0, n) : '');
// A line cut to `n` characters, never between the two halves of a pair.
export function cut(s, n) {
  if (s.length <= n) return s;
  let end = n - 3;
  if (/[\uD800-\uDBFF]/.test(s[end - 1])) end -= 1;
  return `${s.slice(0, end).trimEnd()}...`;
}
// Control, direction and zero-width characters, which would reorder or hide what the owner reads.
const UNSEEN = /[\u200B-\u200F\u202A-\u202E\u2060-\u2064\u2066-\u2069\uFEFF\u061C]/g;
// One line to show: breaks and tabs as spaces, every other control and unseen character gone.
const shown = (s) => s.replace(/[\t\n\v\f\r\u0085]+/g, ' ').replace(UNSEEN, '').replace(/\p{Cc}/gu, '').replace(/ {2,}/g, ' ').trim();
// Text from the arguments, quoted: redacted, on one line, cut short.
export function quote(v, n = QUOTE_MAX) {
  if (typeof v !== 'string' || !v.trim()) return null;
  const lines = redactText(v).split('\n').map(shown).filter(Boolean);
  if (!lines.length) return null;
  const first = lines[0];
  const s = first.length > n ? cut(first, n) : lines.length > 1 ? `${first} ...` : first;
  return `"${s.replace(/"/g, "'")}"`;
}
// "a .mjs file" from a path (or from a withheld path, which keeps its extension).
function fileWord(p, noun = 'file') {
  const ext = p && typeof p === 'object' ? p.ext : typeof p === 'string' ? path.extname(p).toLowerCase() : '';
  return /^\.[a-z0-9]{1,8}$/.test(ext ?? '') ? `a ${ext} ${noun}` : `a ${noun}`;
}
// What cut0 keeps, in the owner's words: one of a kind, and several.
const THING = {
  claim: ['a finding', 'findings'], decision: ['a question', 'questions'], branch: ['a version', 'versions'],
  precedent: ['one of the owner\'s rulings', 'the owner\'s rulings'], concept: ['a concept', 'concepts'], link: ['a link', 'links'],
  step: ['a step', 'steps'], guide: ['a guide', 'guides'], action: ['an action', 'actions'], post: ['a post', 'posts'],
  observation: ['an observation', 'observations'], asset: ['a clip', 'clips'], range: ['a stretch of a clip', 'stretches of clips'],
  project: ['the project', 'projects'], story: ['the story', 'stories'], precedents: ['the owner\'s rulings for a scene', 'the owner\'s rulings'],
  levels: ['the owner\'s identities and outlets', 'identities and outlets'], identity: ['an identity', 'identities'], bible: ['an identity\'s bible', 'bibles'],
  role: ['a role', 'roles'], checks: ['the checks', 'checks'], md: ['a written view of the project', 'written views'],
  comment: ['a comment', 'comments'], scene: ['a scene', 'scenes'], thread: ['a thread', 'threads'],
  scene_change: ['a change to the scenes', 'changes to the scenes'], version_state: ['a version state', 'version states'],
  prior_route: ['a prior route', 'prior routes'],
};
const one = (type) => THING[type]?.[0];
const some = (type, n) => (n === 1 ? THING[type][0] : THING[type][1]);
function host(u) {
  // A listen's address is logged as { host, sha256 }.
  if (u && typeof u === 'object' && typeof u.host === 'string') return word(u.host, 80) || 'the web';
  if (typeof u !== 'string') return 'the web';
  try { return word(new URL(u).hostname, 80) || 'the web'; } catch { return 'the web'; }
}
// "cut0://claim/c12" as "a finding": what the address holds, in the owner's words, never its id.
function address(uri) {
  const m = typeof uri === 'string' ? /^cut0:\/\/([a-z_]+)(?:\/.*)?$/.exec(uri) : null;
  return (m && one(m[1])) ?? 'something in the project memory';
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
  MultiEdit: (a) => `Edited ${fileWord(a.file_path)}`,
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
  TodoWrite: () => 'Updated the to-do list',
  Skill: (a) => (word(a.skill ?? a.command ?? a.name) ? `Used the skill ${word(a.skill ?? a.command ?? a.name)}` : 'Used a skill'),
  ToolSearch: () => 'Looked up tools',
  AskUserQuestion: (a) => (count(a.questions) > 1 ? 'Asked the owner some questions' : 'Asked the owner a question'),
  ExitPlanMode: () => 'Presented a plan',
  EnterPlanMode: () => 'Started planning',
  SendMessage: () => 'Sent a message to another agent',
  ListMcpResourcesTool: () => 'Listed MCP resources',
  ReadMcpResourceTool: () => 'Read an MCP resource',
};

// cut0's own tools, through the door (the same names over MCP, the API and the CLI).
const PROPOSED = { claims: 'claim', decisions: 'decision', branches: 'branch', version_states: 'version_state', concepts: 'concept', links: 'link', steps: 'step', guides: 'guide', actions: 'action', scenes: 'scene_change', threads: 'thread', prior_routes: 'prior_route' };
const POSTED = { decision: 'a question', preview: 'a preview', comparison: 'a comparison', measurement: 'a measurement', recipe: 'a recipe', critique: 'a critique', design: 'a design', document: 'a document' };
// The layers a clip is read in, as the sentence of a layer read again names each.
const LAYER = { speech: 'speech', sound: 'sound', vision: 'pictures', faces: 'faces', 'faces-reid': 'faces', motion: 'motion', loudness: 'loudness', music: 'beats', segment: 'moments', meta: 'camera and date', prints: 'frames' };
const CUT0 = {
  find: (a) => {
    const said = quote(a.text) ?? quote(Array.isArray(a.phrasings) ? a.phrasings[0] : null);
    const more = count(a.phrasings) > 1 ? ' and other phrasings' : '';
    return said ? `Searched the project memory for ${said}${more}` : `Listed ${THING[a.type]?.[1] ?? 'what the project memory holds'}`;
  },
  read: (a) => `Read ${address(a.uri)}`,
  brief: (a) => (word(a.scene) ? 'Read the brief for a scene' : 'Read the brief'),
  propose: (a) => {
    const made = andList(Object.keys(PROPOSED).filter((k) => count(a[k])).map((k) => some(PROPOSED[k], count(a[k]))));
    const back = count(a.withdraw) ? `took back ${some('decision', count(a.withdraw))}` : null;
    return !back ? `Proposed ${made ?? 'nothing'}` : made ? `Proposed ${made}, and ${back}` : `T${back.slice(1)}`;
  },
  board_post: (a) => `Posted ${POSTED[a.kind] ?? 'a note'} to the board`,
  board_inbox: () => 'Read its inbox',
  lane_checkpoint: () => 'Saved a checkpoint',
  lane_resume: () => 'Picked up where it left off',
  ingest: (a) => (a.layer !== undefined ? `Started reading the ${LAYER[a.layer] ?? 'footage'} again` : a.retry_failed !== undefined ? 'Started again what had failed' : 'Ingested a folder'),
  read_many: () => 'Read several things at once',
  propose_many: () => 'Proposed several steps',
  show_footage: () => 'Showed you clips in the chat',
  open_shown: () => 'Opened a clip it had shown you',
  look_at_frames: () => 'Looked at frames of a clip',
  turn_news: (a) => (a.wait === true ? 'Was woken by a decision of the owner\'s' : 'Heard what the owner decided'),
  version_faults: () => 'Heard what is wrong with a version',
  session_brief: (a) => (a.helper === true ? 'A helper was given the short brief' : 'Was given the short brief'),
  export_fcpxml: (a) => (a.base !== undefined && a.base !== null && a.base !== false && a.ranges === undefined && a.edits === undefined ? 'Read a timeline version'
    : `${a.dry_run === true ? 'Checked, without writing it,' : 'Exported'} a timeline version${word(a.name) ? ` named "${word(a.name, 80)}"` : ''}`),
  preview: (a) => (a.id !== undefined && a.recipe === undefined ? 'Checked a preview'
    : `Made a preview${{ range: ' of a clip', change: ' of a change', pair: ' of two clips side by side', grid: ' of options played together' }[a.recipe] ?? ''}${a.loop === true ? ' to loop' : ''}`),
  frame_lookup: (a) => `Looked up ${a.image && typeof a.image === 'object' && (a.image.asset !== undefined || a.image.path !== undefined) ? 'a frame of a clip' : 'a picture'}${a.film !== undefined ? ' in the film' : ''}`,
  relay: () => 'Relayed the owner\'s words',
  listen: (a) => (a.id !== undefined && a.url === undefined ? 'Checked a listen'
    : `Asked to listen to a page on ${host(a.url)}${Number.isInteger(a.seconds) ? ` for ${a.seconds} s` : ''}`),
  film_parts: () => 'Grouped the film into scenes and versions',
  deliver: (a) => (a.action === 'status' ? 'Asked how the film file stands' : 'Asked for the film file'),
  token_mint: () => 'Connected a chat',
  token_revoke: () => 'Revoked an agent\'s tokens',
  import_board: () => 'Imported an earlier board',
  import_fcp: () => 'Read a Final Cut library',
  import_fcp_watch: (a) => (a.on === false ? 'Stopped watching a Final Cut library' : 'Watched a Final Cut library'),
  backup: () => 'Backed up the database',
};

// The steps of a run cut0 starts (runner.mjs) that are not tool calls: its start, what the agent
// was given, that the agent stated its intent and answered (never what it said), and its end.
const MODE = { ask: 'Ask', agent: 'Agent' };
// "a stretch of a clip" from a range address, "a clip" from an asset's.
const clipWords = (uri) => (typeof uri !== 'string' ? null : uri.startsWith('cut0://range/') ? one('range') : uri.startsWith('cut0://asset/') ? one('asset') : null);
const FAILED = {
  spawn: () => 'the agent program could not start',
  tools: () => 'the agent offered tools other than cut0\'s',
  mcp: () => 'the agent could not connect to cut0',
  provider: () => 'the agent would not use Anthropic, and run.provider is anthropic',
  stdout: () => 'the agent wrote a line over the output limit',
  uses: () => 'the agent made too many tool calls in one phase',
  // A login is named only for a status that says the turn needed one.
  turn: (a) => `the Fireworks route could not serve a turn${Number.isInteger(a.api_status) ? ` (status ${a.api_status})` : ''}${[401, 403].includes(a.api_status) ? ': Auto likely picked a model that needs a Claude login' : ''}. Run it again, or use the default route.`,
  exit: (a) => `the agent exited with code ${Number.isInteger(a.exit) ? a.exit : '?'}`,
  signal: (a) => `the agent was ended by ${word(a.signal) || 'a signal'}`,
  error_max_turns: () => 'it reached its turn limit',
  error_max_budget_usd: () => 'it reached its budget',
  error_during_execution: () => 'an error during the run',
};
// A count, only in cut0's own sentence on a run it ended incomplete: what the owner acts on.
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
// A version's guide, or that cut0 could not make it.
const guideWords = (a) => (word(a.guide) ? '; with a guide to make it in Final Cut Pro' : a.guides_not_made ? '; cut0 could not make its Final Cut Pro guide' : '');
// A program says what it cost as it ends by itself; one that was stopped on its way did not.
const unsaid = (a) => (Number.isFinite(a.cost_usd) ? '' : '. Its cost is not known');
const END = {
  done: (a) => (a.mode === 'agent' ? 'Finished with a new version' : 'Finished with an answer'),
  incomplete: (a) => {
    if (a.reason === 'versions' && Number.isInteger(a.written) && Number.isInteger(a.allowed)) {
      return `Finished incomplete: ${plural(a.written, 'version')} written of the ${a.allowed} the plan allowed; ${Number.isInteger(a.refused) ? a.refused : 'one'} more refused. To have more, start the run again and set more versions at go.`;
    }
    if (a.reason === 'standing-noes') {
      const ids = Array.isArray(a.rulings) ? a.rulings.map((x) => word(x)).filter(Boolean) : [];
      return `Finished incomplete: ${plural(Number.isInteger(a.refused) ? a.refused : 0, 'export')} refused for the owner's standing noes${ids.length ? ` (${ids.join(', ')})` : ''}. It asks the owner: allow a no for a run, or leave it.`;
    }
    if (a.reason === 'cost') {
      const spent = Number.isFinite(a.spent_usd) ? a.spent_usd : Number.isFinite(a.plan_counts_usd) ? null : a.cost_usd;
      const made = Array.isArray(a.exports) ? a.exports.length : 0;
      const kept = made ? `The ${made === 1 ? 'version' : `${made} versions`} it made ${made === 1 ? 'is' : 'are'} kept.` : a.mode !== 'agent' ? 'It gave no answer.' : a.phase === 'plan' ? 'It gave no plan.' : 'It made no version.';
      const cost = Number.isFinite(spent) ? usd(spent) : Number.isFinite(a.plan_counts_usd) ? `${Number.isFinite(a.cost_usd) ? usd(a.cost_usd) : 'an amount it did not say'}, with a plan that did not say its cost and counts as ${usd(a.plan_counts_usd)},` : 'an amount it did not say';
      return `Stopped by its limit: it cost ${cost} of the ${Number.isFinite(a.limit_usd) ? usd(a.limit_usd) : 'most'} it may. ${kept} To go on, ask again with a higher limit for that run.`;
    }
    return a.mode !== 'agent' ? 'Finished without an answer' : a.phase === 'plan' ? 'Finished without a plan' : 'Finished without a new version';
  },
  choose: () => 'Finished with two versions to choose from',
  held: (a) => a.critic_reason || 'Held back by the critic stage',
  declined: () => 'Declined by the owner: the plan did not run',
  stopped: (a) => `Stopped by the owner${unsaid(a)}`,
  timeout: (a) => `Stopped at the time limit${unsaid(a)}`,
  interrupted: (a) => `Interrupted: the daemon stopped during the run${unsaid(a)}`,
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
  run_start: (a) => `Started an ${MODE[a.mode] ?? 'agent'} run${clipWords(a.range) ? ` on ${clipWords(a.range)}` : ''}${a.provider?.route === 'fireworks' ? ' through Fireworks' : ''}`,
  run_ready: (a) => {
    if (a.connected === false) return 'Could not connect to cut0';
    const to = a.phase === 'plan' ? ' to plan the change' : a.phase === 'make' ? ' to make the change' : '';
    return a.connected === true || count(a.tools) ? `Connected to cut0${to}` : 'Started the agent';
  },
  run_plan: () => 'Planned the change, for the owner to agree to',
  run_hold: () => 'The owner held the plan',
  run_go: (a) => (a.auto === true ? 'Started the planned change automatically' : a.changed === true ? 'The owner changed the plan and started the change' : 'The owner agreed to the plan'),
  run_pick: (a) => `The owner picked a version${a.label ? ` (${quote(a.label)})` : ''}${guideWords(a)}`,
  run_intent: () => 'Stated its intent',
  run_capped: () => 'Kept the first steps of this phase; the rest are only counted',
  run_answer: (a) => `${a.mode === 'agent' ? 'Reported the change' : 'Answered'}${clipWords(a.clip) ? ` with ${clipWords(a.clip)}` : ''}`,
  run_critic: (a) => (a.verdict === 'hold' ? (a.reason || 'Critic held back the version') : 'Critic passed the version'),
  run_end: (a) => `${(END[a.status] ?? (() => 'Ended'))(a)}${a.status === 'done' ? guideWords(a) : ''}`,
};

// A listen cut0 makes once the owner says yes (listen.mjs): when it starts, and how it ends.
const LISTENED = {
  done: (a) => `Listened for ${Number.isInteger(a.heard_s) ? a.heard_s : '?'} s and kept the numbers`,
  silent: () => 'Heard only silence: macOS may not allow System Audio Recording',
  failed: () => 'Could not listen',
  stopped: () => 'Stopped by the owner: nothing was kept',
  declined: () => 'Declined by the owner: nothing played',
  expired: () => 'Expired: the owner did not answer in time',
};
const LISTEN = {
  listen_start: (a) => `Started listening to ${word(a.name, 80) || 'a clip'}${Number.isInteger(a.seconds) ? ` for ${a.seconds} s` : ''}`,
  listen_end: (a) => (LISTENED[a.status] ?? (() => 'Ended a listen'))(a),
};

// How the call ended, as a few words after the line. outcome: { status, kind, exit } as the
// activity log keeps it; a status under 400 (or none) is a call that worked.
function ending({ status, kind, exit } = {}) {
  if (kind === 'declined') return ' (declined)';
  if (kind === 'unseen') return ' (not seen by cut0)';
  if (kind === 'interrupted') return ' (interrupted)';
  if (kind === 'no_result') return ' (no result seen)';
  if (kind === 'off') return ' (ended while off)';
  if (Number.isInteger(exit)) return ` (exit ${exit})`;
  if (!status || status < 400) return '';
  return status >= 500 ? ' (failed)' : ' (not allowed)';
}

// The plain line for one call. tool: a built-in name, a cut0 tool, or mcp__<server>__<tool>.
export function lineFor(tool, args = {}, outcome = {}) {
  const a = args && typeof args === 'object' && !Array.isArray(args) ? args : {};
  const { server, tool: name } = splitTool(tool);
  let line;
  try {
    if (server === null && Object.hasOwn(BUILT_IN, name)) line = BUILT_IN[name](a);
    else if (server === null && Object.hasOwn(RUN, name)) line = RUN[name](a);
    else if (server === null && Object.hasOwn(LISTEN, name)) line = LISTEN[name](a);
    else if ((server === null || server === 'cut0') && Object.hasOwn(CUT0, name)) line = CUT0[name](a);
    else if (server !== null) line = `Used ${word(name) || 'a tool'} on ${word(server) || 'an MCP server'}`;
    else line = `Used ${word(name) || 'a tool'}`;
  } catch {
    line = `Used ${word(name) || 'a tool'}`;
  }
  return cut(`${line}${ending(outcome)}`, LINE_MAX);
}

// The plain line of one step of a Claude Code session: the step's own short words for itself (a
// Bash call's description, any tool's action_summary), redacted, on one line and cut short, when
// it has them; else the template. A background command still says it runs in the background.
//
//   stepLine('Bash', { command: 'npm test', description: 'Run the tests' })   Run the tests
export function stepLine(tool, args = {}, outcome = {}) {
  const a = args && typeof args === 'object' && !Array.isArray(args) ? args : {};
  const { server, tool: name } = splitTool(tool);
  const bash = server === null && name === 'Bash';
  const own = (bash ? ownWords(a.description) : null) ?? ownWords(a.action_summary);
  if (!own) return lineFor(tool, args, outcome);
  const tail = `${bash && a.run_in_background ? ' (in the background)' : ''}${ending(outcome)}`;
  return `${cut(own, LINE_MAX - tail.length)}${tail}`;
}
function ownWords(v) {
  if (typeof v !== 'string') return null;
  const s = shown(redactText(v));
  return s || null;
}

// The plain line of one kept call (a row as the activity log lists it): the line a connector or a
// run wrote for its own call, on one line and cut short; for a call through the door, whose reply
// line is written for the agent, the template of one of cut0's own tools, and for any other name
// (a run's step or a built-in an agent named itself) only that it used it.
const DOOR = new Set(['http', 'mcp']);
export function callLine(row) {
  const own = row?.result?.line;
  const outcome = { status: row?.status };
  if (!DOOR.has(row?.via)) {
    return typeof own === 'string' ? cut(shown(own), LINE_MAX) : lineFor(row?.tool, row?.args ?? {}, outcome);
  }
  const { server, tool } = splitTool(row?.tool);
  if ((server === null || server === 'cut0') && Object.hasOwn(CUT0, tool)) return lineFor(row.tool, row?.args ?? {}, outcome);
  return cut(`Used ${word(tool) || 'a tool'}${ending(outcome)}`, LINE_MAX);
}
