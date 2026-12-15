// Reading one line of a Claude Code session transcript (JSON Lines, one object a line). Only what
// the activity log needs is taken: each tool call (its id, tool, input, model and time), each tool
// result (its id, whether it failed, its content), and where the owner's prompts start new turns.
// Prompts, the agent's text and its thinking are never taken. A line of any other shape is skipped.
import { sha256, bytesOf } from '../redact.mjs';

const str = (v, n = 200) => (typeof v === 'string' && v ? v.slice(0, n) : null);
const timeOf = (t) => (typeof t === 'string' && Number.isFinite(Date.parse(t)) ? new Date(Date.parse(t)).toISOString() : null);

export function parseLine(text) {
  try {
    const o = JSON.parse(text);
    return o && typeof o === 'object' && !Array.isArray(o) ? o : null;
  } catch { return null; }
}

// Interrupts are written as user lines; they are not prompts.
const INTERRUPT = /^\[Request interrupted/;
const isPromptText = (s) => typeof s === 'string' && s.trim() !== '' && !INTERRUPT.test(s.trim());

// The items of one parsed line: { kind: 'use' | 'result' | 'prompt', ... }. A prompt carries only
// the SHA-256 of its text (a subagent's first prompt is the one its parent's call gave it); a
// result carries the subagent id Claude Code reports for an Agent or Task call, if any.
export function itemsOf(o) {
  if (!o || typeof o !== 'object') return [];
  const base = { time: timeOf(o.timestamp), session: str(o.sessionId), agent: str(o.agentId), sidechain: o.isSidechain === true, version: str(o.version, 40) };
  const content = o.message?.content;
  const out = [];
  if (o.type === 'assistant' && Array.isArray(content)) {
    for (const b of content) {
      if (b?.type === 'tool_use' && typeof b.id === 'string' && typeof b.name === 'string') {
        out.push({ kind: 'use', ...base, id: b.id.slice(0, 200), name: b.name.slice(0, 120), input: b.input && typeof b.input === 'object' ? b.input : {}, model: str(o.message?.model, 120) });
      }
    }
  } else if (o.type === 'user' && o.isMeta !== true) {
    if (Array.isArray(content)) {
      const results = content.filter((b) => b?.type === 'tool_result' && typeof b.tool_use_id === 'string');
      for (const b of results) {
        out.push({
          kind: 'result', ...base, id: b.tool_use_id.slice(0, 200), error: b.is_error === true, content: b.content,
          interrupted: o.toolUseResult?.interrupted === true, taskAgent: results.length === 1 ? str(o.toolUseResult?.agentId, 128) : null,
        });
      }
      const texts = content.filter((b) => b?.type === 'text' && typeof b.text === 'string').map((b) => b.text);
      if (!results.length && texts.some(isPromptText)) out.push({ kind: 'prompt', ...base, sha256: sha256(texts.join('\n')) });
    } else if (isPromptText(content)) out.push({ kind: 'prompt', ...base, sha256: sha256(content) });
  }
  return out;
}

// A tool result's content as text and images: the text is what is measured (or kept, with full text).
export function outputOf(content) {
  let text = '';
  let images = 0;
  let imageBytes = 0;
  if (typeof content === 'string') text = content;
  else if (Array.isArray(content)) {
    const parts = [];
    for (const b of content) {
      if (b?.type === 'text' && typeof b.text === 'string') parts.push(b.text);
      else if (b?.type === 'image') {
        images++;
        const data = b.source?.data;
        if (typeof data === 'string') imageBytes += Math.floor((data.length * 3) / 4);
      }
    }
    text = parts.join('\n');
  }
  return { text, bytes: bytesOf(text) + imageBytes, sha256: sha256(text), ...(images ? { images, image_bytes: imageBytes } : {}) };
}

// How a tool call ended, from Claude Code's own fixed words: declined by the person or a permission
// rule, interrupted, failed with an exit code, failed, or worked. Status as the activity log keeps it.
export function endingOf(result, text) {
  const head = String(text ?? '').trimStart();
  if (result.interrupted || INTERRUPT.test(head)) return { status: 499, kind: 'interrupted' };
  if (!result.error) return { status: 200 };
  if (/^The user doesn't want to (?:proceed|take this action)/.test(head) || /^Permission to use \S+ (?:has been )?denied/.test(head)) return { status: 403, kind: 'declined' };
  const m = /^Exit code (\d{1,3})(?:\n|$)/.exec(head);
  return { status: 500, kind: 'error', ...(m ? { exit: Number(m[1]) } : {}) };
}
