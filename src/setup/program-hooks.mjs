// The hooks of other programs than Claude Code, all run through the one command of cut0's (cli-chat.mjs hook):
// the entries for each one's settings, what it says happened turned into what Claude Code would say of it
// (claude-code/hooks.mjs), and the words back in the form that program takes. What each gives and takes is
// from its own documentation (programs.mjs says which page and when).
//
//                 starts          a message comes     a tool wrote       its turn ends
//   Codex         SessionStart    UserPromptSubmit    PostToolUse        Stop
//   Gemini CLI    SessionStart    BeforeAgent         AfterTool          AfterAgent
//   Cursor        sessionStart    (takes no words)    postToolUse        stop
//   Antigravity   SessionStart    PreInvocation       (takes no words)   Stop
//
// Cursor hears what was decided at the first tool it uses in a turn, Antigravity what is wrong with a version
// it saved before it next thinks.
const START = 5;
const USUAL = 3;

// The entries for a program, as pieces for its settings (programs.mjs): { path, key?, value }.
export function hookPieces(id, line) {
  const run = (seconds = USUAL, more = '', extra = {}) => ({ type: 'command', command: line + more, timeout: seconds, ...extra });
  switch (id) {
    case 'codex': {
      const on = (event, value) => ({ path: ['hooks', event], value });
      return [
        on('SessionStart', { matcher: 'startup|clear|compact|fork', hooks: [run(START)] }), on('SessionStart', { matcher: 'resume', hooks: [run(START, ' --again')] }),
        on('UserPromptSubmit', { hooks: [run()] }), on('PostToolUse', { matcher: 'Bash|apply_patch', hooks: [run()] }),
        on('SubagentStart', { hooks: [run()] }), on('SubagentStop', { hooks: [run()] }), on('Stop', { hooks: [run()] }),
      ];
    }
    case 'gemini': {
      // Its limits are in ms.
      const ms = (seconds, more) => run(seconds * 1000, more, { name: 'cut0' });
      const on = (event, value) => ({ path: ['hooks', event], value });
      return [
        on('SessionStart', { matcher: 'startup|clear', hooks: [ms(START)] }), on('SessionStart', { matcher: 'resume', hooks: [ms(START, ' --again')] }),
        on('BeforeAgent', { hooks: [ms(USUAL)] }), on('AfterTool', { matcher: 'write_file|replace|run_shell_command', hooks: [ms(USUAL)] }), on('AfterAgent', { hooks: [ms(USUAL)] }),
      ];
    }
    case 'cursor': {
      const on = (event, value) => ({ path: ['hooks', event], value });
      const one = (seconds, more = {}) => ({ command: line, timeout: seconds, ...more });
      return [
        { path: [], key: 'version', value: 1, once: true },
        on('sessionStart', one(START)), on('postToolUse', one(USUAL, { matcher: 'Shell|Write|Delete|Task|MCP:.*' })), on('stop', one(USUAL, { loop_limit: 1 })),
      ];
    }
    case 'antigravity': return [{ path: [], key: 'cut0', value: { SessionStart: [run(START)], PreInvocation: [run()], Stop: [run()] } }];
    default: return [];
  }
}

const isText = (v) => typeof v === 'string' && v.length > 0;
const EVENTS = {
  gemini: { SessionStart: 'SessionStart', BeforeAgent: 'UserPromptSubmit', AfterTool: 'PostToolUse', AfterAgent: 'Stop' },
  cursor: { sessionStart: 'SessionStart', postToolUse: 'PostToolUse', stop: 'Stop' },
  antigravity: { SessionStart: 'SessionStart', PreInvocation: 'PreInvocation', Stop: 'Stop' },
};
const TOOLS = {
  codex: { apply_patch: 'Bash' },
  gemini: { write_file: 'Write', replace: 'Edit', run_shell_command: 'Bash' },
  cursor: { Shell: 'Bash', Delete: 'Bash', Task: 'Agent' },
};
// What a program says happened, as Claude Code says it, or null for what cut0 has no words for.
export function asClaude(id, h) {
  if (!h || typeof h !== 'object') return null;
  const tool = (name) => (isText(name) ? { tool_name: TOOLS[id]?.[name] ?? name } : {});
  if (id === 'codex') return { ...h, ...tool(h.tool_name) };
  const event = EVENTS[id]?.[h.hook_event_name ?? h.hookEventName];
  if (!event) return null;
  if (id === 'gemini') return { ...h, ...tool(h.tool_name), hook_event_name: event, ...(isText(h.prompt_response) ? { last_assistant_message: h.prompt_response } : {}) };
  if (id === 'cursor') {
    const cwd = isText(h.cwd) ? h.cwd : Array.isArray(h.workspace_roots) ? h.workspace_roots[0] : undefined;
    const own = h.tool_input?.file_path ?? h.tool_input?.path;
    // One that was stopped or failed is not sent on.
    if (event === 'Stop' && h.status !== undefined && h.status !== 'completed') return null;
    return {
      session_id: h.conversation_id ?? h.session_id, cwd, hook_event_name: event, ...tool(h.tool_name),
      tool_input: isText(own) && /^write$/i.test(h.tool_name ?? '') ? { file_path: own } : h.tool_input, tool_response: h.tool_output, ...(h.loop_count > 0 ? { stop_hook_active: true } : {}),
    };
  }
  return { session_id: h.conversationId, cwd: Array.isArray(h.workspacePaths) ? h.workspacePaths[0] : h.cwd, hook_event_name: event, ...(h.continuationActive === true ? { stop_hook_active: true } : {}) };
}
// What to ask for a moment Claude Code has no hook for: the first of them that has words.
export function askMore(h) {
  if (!h || !isText(h.session_id)) return [];
  const news = { tool: 'turn_news', args: { session: h.session_id }, limit: 'turn' };
  // Before it thinks: what is wrong with what was saved since it last did, else what was decided.
  if (h.hook_event_name === 'PreInvocation') return [{ tool: 'version_faults', args: { session: h.session_id, ...(isText(h.cwd) ? { cwd: h.cwd } : {}), at: 'step' }, limit: 'step' }, news];
  // Any other tool of Cursor's: the first chance in a turn to hear anything.
  return h.hook_event_name === 'PostToolUse' && String(h.tool_name).startsWith('MCP:') ? [news] : [];
}

// The words, as the program takes them for the event it named.
export function sayTo(id, h, text) {
  const event = h.hook_event_name ?? h.hookEventName;
  const line = (v) => `${JSON.stringify(v)}\n`;
  switch (id) {
    case 'cursor': return line(event === 'stop' ? { followup_message: text } : { additional_context: text });
    case 'antigravity': return line(event === 'Stop' ? { decision: 'continue', reason: text } : { injectSteps: [{ systemMessage: { systemMessage: text } }] });
    case 'gemini': return line(event === 'AfterAgent' ? { decision: 'deny', reason: text } : { hookSpecificOutput: { hookEventName: event, additionalContext: text } });
    default: return line(['Stop', 'SubagentStop'].includes(event) ? { decision: 'block', reason: text } : { hookSpecificOutput: { hookEventName: event, additionalContext: text } });
  }
}
