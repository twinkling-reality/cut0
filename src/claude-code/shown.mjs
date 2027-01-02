// The movies that an agent sent the person in its own chat, each with what it wrote beside them, and what the person typed there: for
// `cut0 kit shown`, which runs in that chat and writes it into the folder of the film (tries.mjs). Like this-chat.mjs it reads the record of
// the one chat that runs it, or of the one it is told, and keeps nothing itself.
//
//   sentHere({ env, root, chat, since })    null where that chat is not known, else { chat, read_to, events }
//       events: in their order, { sent: [file], told, at } for what was sent, movie or not, and { typed: text, at } for what they typed, as a
//       message or on a card of questions, each once: a message that had to wait for the agent can be in the record two times
//       since: a time; only what is newer is read, and a long record only as far as that
import { redactText } from '../redact.mjs';
import { defaultRoot } from './places.mjs';
import { LONGEST, SESSION, fromTheEnd, recordOf } from './this-chat.mjs';
import { answeredOf, itemsOf, parseLine, typedOf } from './transcript.mjs';

const SENDS = 'SendUserFile';
const MOST_TEXT = 4000;
const cut = (t, n = MOST_TEXT) => { const s = redactText(String(t ?? '')).trim(); return s.length > n ? `${s.slice(0, n - 1).trimEnd()}\u2026` : s; };
const TWICE_MS = 10 * 60000;
const timeOf = (o) => (Number.isFinite(Date.parse(o?.timestamp)) ? new Date(Date.parse(o.timestamp)).toISOString() : null);

export function sentHere({ env = process.env, root = defaultRoot(env), chat = env.CLAUDE_CODE_SESSION_ID, since = null } = {}) {
  const file = SESSION.test(String(chat ?? '')) ? recordOf(root, chat) : null;
  if (!file) return null;
  const events = []; const failed = new Set(); const had = new Set(); let read_to = since;
  for (const raw of fromTheEnd(file)) {
    const sends = raw.includes(`"${SENDS}"`) && raw.includes('"tool_use"');
    const fails = !sends && raw.includes('"is_error":true');
    const types = !sends && !fails && raw.length <= LONGEST && (raw.includes('"type":"user"') || raw.includes('"queued_command"')) && (!raw.includes('"tool_result"') || raw.includes('"answers"'));
    if (!sends && !fails && !types) continue;
    const o = parseLine(raw.toString('utf8'));
    if (fails) { for (const x of itemsOf(o)) if (x.kind === 'result' && x.error) failed.add(x.id); continue; }
    const typed = types ? typedOf(o) ?? answeredOf(o) : null;
    if (types && !typed) continue;
    const at = timeOf(o);
    if (!at) continue;
    if (since && at <= since) break;
    if (!read_to || at > read_to) read_to = at;
    if (types) { events.push({ typed: cut(typed), at }); continue; }
    if (o.isSidechain === true || o.agentId) continue;
    // Read from the end: what came back of it is known before it.
    for (const x of itemsOf(o).reverse()) if (x.kind === 'use' && x.name === SENDS && !failed.has(x.id) && !had.has(x.id)) { had.add(x.id); events.push({ sent: (Array.isArray(x.input.files) ? x.input.files : [x.input.files]).filter((f) => typeof f === 'string'), told: cut(x.input.caption) || null, at }); }
  }
  events.reverse();
  const last = new Map();
  const once = (e) => { if (e.sent) return true; const was = last.get(e.typed); last.set(e.typed, e.at); return !was || Date.parse(e.at) - Date.parse(was) > TWICE_MS; };
  return { chat, read_to, events: events.filter(once) };
}
