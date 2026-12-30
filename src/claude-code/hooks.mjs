// Claude Code running cut0's three commands by itself, through its hooks: one command for every event,
// which reads what Claude Code says happened and hands back words for the agent, or nothing.
//
//   SessionStart       the short brief, again after a compaction; what is new when a session goes on
//   UserPromptSubmit   what the owner decided since the chat last heard
//   PostToolUse        after a tool that can write: what is wrong with a version that was saved, by the
//                      tool itself or by a script it ran; and what the owner decided meanwhile
//   SubagentStart      the part of the brief a helper needs
//   Stop, SubagentStop what a version left behind; on Stop, the one line that hands the person what the
//                      chat made (agent-loop/hand-over.mjs), and the wait that wakes the chat when the
//                      owner lets a decision of theirs do that (agent-loop/wakes.mjs)
//
// What Claude Code gives and takes is in its own documentation (code.claude.com/docs/en/hooks). Nothing
// here reads the transcript; of a tool's input and output only the names of .json, .tsv and .csv files are kept, and of
// the agent's last words only the ids of an address of cut0's.
import path from 'node:path';

export const WRITERS = 'Write|Edit|MultiEdit|Bash';
const HELPERS = 'Agent|Task';
// In seconds: Claude Code's own limit, a little over the command's (agent-loop/ask.mjs).
const BELT = { SessionStart: 5 };
const BELT_USUAL = 3;
const BELT_WAIT = 43200;

// The entries of a settings file, for the command that runs: { event: [group] }.
export function hookEntries(command) {
  const run = (event, line = command) => ({ type: 'command', command: line, timeout: BELT[event] ?? BELT_USUAL });
  return {
    // A session that goes on still has its brief in front of it: it hears only what is new.
    SessionStart: [{ matcher: 'startup|clear|compact|fork', hooks: [run('SessionStart')] }, { matcher: 'resume', hooks: [run('SessionStart', `${command} --again`)] }],
    UserPromptSubmit: [{ hooks: [run('UserPromptSubmit')] }],
    PostToolUse: [{ matcher: `${WRITERS}|${HELPERS}`, hooks: [run('PostToolUse')] }],
    SubagentStart: [{ hooks: [run('SubagentStart')] }],
    SubagentStop: [{ hooks: [run('SubagentStop')] }],
    Stop: [{ hooks: [run('Stop')] }, { hooks: [{ type: 'command', command: `${command} --wait`, asyncRewake: true, timeout: BELT_WAIT }] }],
  };
}
// The moments, in words for the person who decides.
export const MOMENTS = [
  ['SessionStart', 'a chat starts here, or its history was shortened'],
  ['UserPromptSubmit', 'you send a message'],
  ['PostToolUse', 'it has written a file, run a command or used a helper'],
  ['SubagentStart', 'a helper of it starts'],
  ['SubagentStop', 'a helper of it ends'],
  ['Stop', 'its turn ends, and once more in the background, which wakes the chat only if you turn that on in cut0'],
];

const MOST_FILES = 8;
const MOST_READ = 200000;
// Every text in a value, wherever it is in it.
function* textsIn(v, deep = 0) {
  if (typeof v === 'string') yield v;
  else if (v && typeof v === 'object' && deep < 4) for (const x of Object.values(v)) yield* textsIn(x, deep + 1);
}
// The files a version may be saved in that a command or its output names, as paths: .json and edit lists.
const KINDS = 'json|tsv|csv';
const NAMED = new RegExp(`(?:"([^"\\n]+\\.(?:${KINDS}))"|'([^'\\n]+\\.(?:${KINDS}))'|((?:\\\\.|[^\\s"'\`<>|;&()=:,])+\\.(?:${KINDS})))(?![\\w.])`, 'gi');
const IS_ONE = new RegExp(`\\.(?:${KINDS})$`, 'i');
function filesNamed(texts, cwd) {
  const out = new Set();
  for (const t of texts) {
    for (const m of String(t ?? '').slice(0, MOST_READ).matchAll(NAMED)) {
      const name = m[1] ?? m[2] ?? m[3].replace(/\\(.)/g, '$1');
      if (name.length <= 1024 && cwd) out.add(path.resolve(cwd, name));
    }
  }
  return [...out].slice(-MOST_FILES);
}
const ID = /^[A-Za-z0-9_.:-]{1,100}$/;
const isId = (v) => typeof v === 'string' && ID.test(v);

// The ids of an address of cut0's in the agent's last words, where Claude Code gives them: of those words
// nothing else leaves this process, and what it has given the person itself it is not asked to give again.
function given(h) {
  const text = typeof h.last_assistant_message === 'string' ? h.last_assistant_message.slice(0, MOST_READ) : '';
  const ids = [...text.matchAll(/(?:#\/|cut0:\/\/)see\/([bdpsx]\d{1,12}(?:-[bdpsx]\d{1,12})*)/g)].map((m) => m[1]).join('-').slice(0, 190);
  // The page of a film, which `cut0 kit send` gives for a cut.
  const said = [ids, /\/\/localhost:\d+\/\?project=|cut0:\/\/at\//.test(text) ? 'film' : ''].filter(Boolean).join('-');
  return said ? { said } : {};
}

// What to ask cut0 for an event: { tool, args, limit } or null for nothing.
export function askFor(h, { wait = false, again = false } = {}) {
  if (!h || typeof h !== 'object' || !isId(h.session_id)) return null;
  const who = { session: h.session_id, ...(isId(h.agent_id) ? { helper: h.agent_id } : {}) };
  const cwd = typeof h.cwd === 'string' && path.isAbsolute(h.cwd) && h.cwd.length <= 4096 ? h.cwd : null;
  const here = { ...who, ...(cwd ? { cwd } : {}) };
  if (wait) return h.hook_event_name === 'Stop' && !who.helper ? { tool: 'turn_news', args: { session: who.session, wait: true }, limit: null } : null;
  switch (h.hook_event_name) {
    case 'SessionStart': return { tool: 'session_brief', args: { ...who, ...(again ? { again: true } : {}) }, limit: 'start' };
    case 'SubagentStart': return who.helper ? { tool: 'session_brief', args: who, limit: 'turn' } : null;
    case 'UserPromptSubmit': return { tool: 'turn_news', args: { ...who, ...(who.helper ? {} : { typed: true }) }, limit: 'turn' };
    case 'PostToolUse': {
      const name = String(h.tool_name ?? '');
      if (HELPERS.split('|').includes(name)) return { tool: 'version_faults', args: { ...here, at: 'helper' }, limit: 'step' };
      if (!WRITERS.split('|').includes(name)) return null;
      const own = h.tool_input?.file_path;
      const files = typeof own === 'string' ? (IS_ONE.test(own) && own.length <= 4096 && (cwd || path.isAbsolute(own)) ? [path.resolve(cwd ?? '/', own)] : [])
        : filesNamed([...textsIn(h.tool_input), ...textsIn(h.tool_response)], cwd);
      return { tool: 'version_faults', args: { ...here, ...(files.length ? { files } : {}), at: 'step' }, limit: 'step' };
    }
    // Words at the end of a turn keep the agent at work, so one that was kept so already is let go.
    case 'Stop':
    case 'SubagentStop': return h.stop_hook_active === true ? null : { tool: 'version_faults', args: { ...here, at: 'end', ...given(h) }, limit: 'step' };
    default: return null;
  }
}

// The words as Claude Code takes them for an event.
export const answerFor = (event, text) => `${JSON.stringify({ hookSpecificOutput: { hookEventName: event, additionalContext: text } })}\n`;
