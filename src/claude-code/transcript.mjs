// Reading one line of a Claude Code session transcript (JSON Lines, one object a line). Only what
// the activity log needs is taken: each tool call (its id, tool, input, model and time), each tool
// result (its id, whether it failed, its content), and where the owner's prompts start new turns.
// Prompts, the agent's text and its thinking are never taken for the activity log. A line of any
// other shape is skipped. typedOf gives a prompt's typed text, used only for the heard records
// (heard.mjs) of a folder the owner turned heard on for.
import { textHash, bytesOf, redactText } from '../redact.mjs';

const str = (v, n = 200) => (typeof v === 'string' && v ? v.slice(0, n) : null);
const timeOf = (t) => (typeof t === 'string' && Number.isFinite(Date.parse(t)) ? new Date(Date.parse(t)).toISOString() : null);
const UNSEEN = /[\u200B-\u200F\u202A-\u202E\u2060-\u2064\u2066-\u2069\uFEFF\u061C]/g;
const XML_WRAP = /<(?:system-reminder|ide_opened_file|ide_selection|command-name|command-message|command-args|local-command-stdout)[^>]*>[\s\S]*?<\/(?:system-reminder|ide_opened_file|ide_selection|command-name|command-message|command-args|local-command-stdout)>/gi;

function cleanTitle(raw, max = 120) {
  if (typeof raw !== 'string') return null;
  const stripped = raw.replace(XML_WRAP, ' ').replace(/<[^>]+>/g, ' ');
  const safe = redactText(stripped).replace(/[\t\n\v\f\r\u0085]+/g, ' ').replace(UNSEEN, '').replace(/\p{Cc}/gu, '').replace(/ {2,}/g, ' ').trim();
  if (!safe) return null;
  return safe.length > max ? `${safe.slice(0, max - 3).trimEnd()}...` : safe;
}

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
      if (!results.length && texts.some(isPromptText)) out.push({ kind: 'prompt', ...base, sha256: textHash(texts.join('\n')) });
    } else if (isPromptText(content)) out.push({ kind: 'prompt', ...base, sha256: textHash(content) });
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
  return { text, bytes: bytesOf(text) + imageBytes, sha256: textHash(text), ...(images ? { images, image_bytes: imageBytes } : {}) };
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

// A session title from a transcript line: Claude Code's explicit title/summary record when present,
// else a short redacted summary of the main session's first user prompt. Subagent prompts are never
// returned as titles.
export function titleOfRecord(o, { isSubagent = false } = {}) {
  if (!o || typeof o !== 'object') return null;
  if (o.type === 'custom-title' || o.type === 'summary') {
    const t = cleanTitle(o.customTitle ?? o.summary ?? o.title, 120);
    return t ? { title: t, explicit: true } : null;
  }
  if (o.type === 'agent-name') {
    const t = cleanTitle(o.agentName ?? o.name, 120);
    return t ? { title: t, explicit: false } : null;
  }
  if (isSubagent || o.isSidechain === true || o.agentId || o.type !== 'user' || o.isMeta === true) return null;
  const content = o.message?.content;
  let raw = null;
  if (typeof content === 'string' && isPromptText(content)) raw = content;
  else if (Array.isArray(content)) {
    const hasResult = content.some((b) => b?.type === 'tool_result');
    if (!hasResult) {
      const texts = content.filter((b) => b?.type === 'text' && typeof b.text === 'string').map((b) => b.text).filter(isPromptText);
      if (texts.length) raw = texts.join(' ');
    }
  }
  const t = raw ? cleanTitle(raw, 80) : null;
  return t ? { title: t, explicit: false } : null;
}

// What the person typed on one line of a main session, for the heard records (heard.mjs): the
// text blocks of a user line that carries no tool result, or of a message they sent while the agent
// was still at work, which Claude Code gives it in the middle of its turn and writes as an attachment, with Claude Code's wrappers (system
// reminders, slash command names, arguments and output, hook output, opened files) taken out with
// their content. Pictures, tool results, the agent's text, meta lines, compaction summaries,
// interrupts, subagent or sidechain lines, and what Claude Code marks as sent by another chat or by a
// task (origin) give null. The text is as typed: redaction is the
// caller's.
const WRAP_NAME = /<([a-z][a-z0-9]*(?:[-_][a-z0-9]+)+)(?:\s[^>]*)?>[\s\S]*?<\/\1>/gi;
const WRAP_OPEN = /<\/?[a-z][a-z0-9]*(?:[-_][a-z0-9]+)+(?:\s[^>]*)?\/?>/gi;
export function typedOf(o) {
  if (!o || typeof o !== 'object' || o.isMeta === true || o.isSidechain === true || o.agentId) return null;
  const amid = o.type === 'attachment' && o.attachment?.type === 'queued_command' ? o.attachment : null;
  const sender = (amid ?? o).origin?.kind;
  if (amid ? sender !== 'human' || amid.isMeta === true : o.type !== 'user' || (sender && sender !== 'human')) return null;
  if (o.isCompactSummary === true || o.isVisibleInTranscriptOnly === true || o.toolUseResult !== undefined) return null;
  const content = amid ? amid.prompt : o.message?.content;
  let texts;
  if (typeof content === 'string') texts = [content];
  else if (Array.isArray(content)) {
    if (content.some((b) => b?.type === 'tool_result')) return null;
    texts = content.filter((b) => b?.type === 'text' && typeof b.text === 'string').map((b) => b.text);
  } else return null;
  const text = texts.map((t) => t.replace(XML_WRAP, ' ').replace(WRAP_NAME, ' ').replace(WRAP_OPEN, ' ')).join('\n')
    .replace(UNSEEN, '').replace(/[^\P{Cc}\n\t]/gu, '').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  if (!text || INTERRUPT.test(text)) return null;
  return text;
}

// What they wrote themselves on a card of questions, which stands in what came back of the tool, or null. An answer they chose there is worded by
// whoever asked and none of theirs; where several could be chosen, the chosen ones stand before what they wrote, in one text.
export function answeredOf(o) {
  if (!o || typeof o !== 'object' || o.type !== 'user' || o.isMeta === true || o.isSidechain === true || o.agentId || (o.origin?.kind && o.origin.kind !== 'human')) return null;
  const { questions, answers, annotations } = o.toolUseResult ?? {};
  if (!Array.isArray(questions) || !answers || typeof answers !== 'object') return null;
  const same = (a, b) => a.toLowerCase() === b.toLowerCase();
  const own = questions.flatMap((q) => {
    const labels = (Array.isArray(q?.options) ? q.options : []).map((x) => (typeof x === 'string' ? x : x?.label));
    // Where it is not known what was offered, nobody can say that an answer is none of it.
    if (!labels.length || labels.some((l) => typeof l !== 'string')) return [];
    const offered = labels.map((l) => l.trim()).filter(Boolean).sort((x, y) => y.length - x.length);
    return [answers[q.question], annotations?.[q.question]?.notes].flat().filter((t) => typeof t === 'string').map((t) => {
      let rest = t.trim();
      for (let l; (l = offered.find((x) => same(rest, x) || (q.multiSelect === true && same(rest.slice(0, x.length + 2), `${x}, `)))) !== undefined;) rest = rest.slice(l.length + 2).trim();
      return rest;
    });
  });
  return own.filter(Boolean).join('\n') || null;
}

// Token usage and optional cost recorded on an assistant message or result line (no message text).
const posInt = (v) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.floor(v) : 0);
export function usageOfRecord(o) {
  if (!o || typeof o !== 'object') return null;
  const agent = str(o.agentId);
  const sidechain = o.isSidechain === true;
  const u = o.message?.usage ?? o.usage ?? null;
  const cost = typeof o.costUSD === 'number' && Number.isFinite(o.costUSD) && o.costUSD >= 0
    ? o.costUSD
    : (typeof o.total_cost_usd === 'number' && Number.isFinite(o.total_cost_usd) && o.total_cost_usd >= 0 ? o.total_cost_usd : null);
  if (!u || typeof u !== 'object') {
    if (cost === null) return null;
    return {
      msgId: str(o.message?.id ?? o.uuid, 200), agent, sidechain,
      input_tokens: 0, output_tokens: 0, cache_read_tokens: 0, cost_usd: cost,
    };
  }
  const input = posInt(u.input_tokens);
  const output = posInt(u.output_tokens);
  const cacheRead = posInt(u.cache_read_input_tokens ?? u.cache_read_tokens);
  if (input === 0 && output === 0 && cacheRead === 0 && cost === null) return null;
  return {
    msgId: str(o.message?.id ?? o.uuid, 200), agent, sidechain,
    input_tokens: input, output_tokens: output, cache_read_tokens: cacheRead, cost_usd: cost,
  };
}
