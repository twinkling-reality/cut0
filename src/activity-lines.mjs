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
function host(u) {
  if (typeof u !== 'string') return 'the web';
  try { return word(new URL(u).hostname, 80) || 'the web'; } catch { return 'the web'; }
}
// "cut0://claim/c12" as "the claim c12"; addresses with more parts as "a range" and the like.
function address(uri) {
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
  brief: (a) => `Read the brief${word(a.part) ? ` for ${word(a.part)}` : ''}${inProject(a)}`,
  propose: (a) => {
    const parts = RECORD_LISTS.filter((k) => count(a[k])).map((k) => plural(count(a[k]), ONE[k], MANY[k]));
    const list = parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}` : parts[0] ?? 'nothing';
    return `Proposed ${list}${inProject(a)}`;
  },
  board_post: (a) => `Posted ${word(a.kind) ? `a ${word(a.kind)}` : 'a note'} to the board${inProject(a)}`,
  board_inbox: () => 'Read its inbox',
  lane_checkpoint: () => 'Saved a checkpoint',
  lane_resume: () => 'Picked up its lane',
  ingest: (a) => `Ingested a folder${inProject(a)}`,
  export_fcpxml: (a) => `Exported a timeline version${word(a.name) ? ` named "${word(a.name, 80)}"` : ''}${count(a.ranges) ? ` (${plural(count(a.ranges), 'range')})` : ''}${inProject(a)}`,
  preview: (a) => (a.id !== undefined && a.recipe === undefined ? 'Checked a preview'
    : `Made a preview${{ range: ' of a range', change: ' of a change', pair: ' of two ranges side by side' }[a.recipe] ?? ''}${a.loop === true ? ' to loop' : ''}${inProject(a)}`),
  frame_lookup: (a) => `Looked up ${a.image && typeof a.image === 'object' && (a.image.asset !== undefined || a.image.path !== undefined) ? 'a frame of a clip' : 'a picture'}${a.film !== undefined ? ' in the film' : ''}${inProject(a)}`,
  relay: () => 'Relayed the owner\'s words',
  token_mint: (a) => `Minted a token${word(a.lane) ? ` for ${word(a.lane)}` : ''}`,
  token_revoke: (a) => `Revoked ${word(a.lane) ? `the tokens of ${word(a.lane)}` : 'a token'}`,
  import_board: (a) => `Imported an earlier board${inProject(a)}`,
  import_fcp: (a) => `Read a Final Cut library${inProject(a)}`,
  import_fcp_watch: (a) => (a.on === false ? `Stopped watching a Final Cut library${inProject(a)}` : `Watched a Final Cut library${inProject(a)}`),
  backup: () => 'Backed up the database',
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
    else if ((server === null || server === 'cut0') && Object.hasOwn(CUT0, name)) line = CUT0[name](a);
    else if (server !== null) line = `Used ${word(name) || 'a tool'} on ${word(server) || 'an MCP server'}`;
    else line = `Used ${word(name) || 'a tool'}`;
  } catch {
    line = `Used ${word(name) || 'a tool'}`;
  }
  const out = `${line}${ending(outcome)}`;
  return out.length > LINE_MAX ? `${out.slice(0, LINE_MAX - 3)}...` : out;
}
