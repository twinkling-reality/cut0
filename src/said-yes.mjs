// A yes the person typed in a chat, from wherever they are, for the few things such a yes is enough for: what is free, stays on this
// Mac and can be undone (ALLOWS). Off until they turn it on in cut0 (chat.yes). Whatever costs money, sends anything away, deletes
// or shows what is private is not in that list, and stays a press of theirs.
//
// The chat is never believed. It asks, is given a question with a code of its own, and puts it to the person as the last thing in a
// message. When it asks again, cut0 looks in Claude Code's own record of the chats on this Mac for that question, and takes the
// yes only where
//   - an agent's message ends in the question, word for word, after it was given out, and no other of cut0's is in that turn;
//   - the first message after it was typed by the person: Claude Code marks who sent each (origin.kind "human"), and marks one of
//     another chat, of a task or of a hook as that. One without the mark is not taken;
//   - it is a plain yes and nothing more. "Yes, but" is none.
// What it then has is that one thing, for that chat, in that film, until the switch, or that thing itself, is turned off in cut0. No
// event of the owner's is written for it: it is kept as what it is, a yes in a chat, and Settings says so.
//
// It holds against a chat that misread, or was told by a page or another chat that the person agreed. A program of this user that
// writes into Claude Code's own files could forge one, as it could read the lead's key.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { openRegularNoFollow, writeFileAtomic } from './io-safe.mjs';
import { typedOf } from './claude-code/transcript.mjs';

export const SWITCH = 'chat.yes';
export const FILE = 'chat-yes.json';
export const ASK_MS = 24 * 3600 * 1000;
const [MOST_ASKS, MOST_YES, MOST_FILES, TAIL] = [50, 200, 40, 8 * 1024 * 1024];
// What a yes in a chat is enough for: the setting it stands in for, and the question.
export const ALLOWS = Object.freeze({
  'agent.moments': (film) => `May this chat have your Mac look for moments in ${film}? It is free and nothing leaves the Mac.`,
});

const plain = (s) => String(s ?? '').normalize('NFKC').toLowerCase().replace(/[\u2018\u2019']/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const YES = 'yes|yeah|yea|yep|yup|yess|sure|ok|okay|allow|allowed|approved|go ahead|do it|go for it|of course|sounds good';
const MORE = `${YES}|please|do that|allow it|allow that|thats fine|you can|you may|for sure|thanks|thank you`;
const IS_YES = new RegExp(`^(?:${YES})(?: (?:${MORE}))*$`);
export const isYes = (text) => IS_YES.test(plain(text));
const CODES = /\(cut0 ([A-Z0-9]{4})\)/g;

const textOf = (o) => { const c = o.message?.content; return typeof c === 'string' ? c : Array.isArray(c) ? c.filter((b) => b?.type === 'text' && typeof b.text === 'string').map((b) => b.text).join('\n') : ''; };
// What became of a question in one chat's record: null (it is not in it), 'open' (nobody answered yet), 'yes', 'other' (answered, and
// not with a plain yes), 'mixed' (more than one question of cut0's in that turn), or 'unmarked' (nothing says who typed the answer).
export function answerIn(lines, ask) {
  const end = plain(ask.question); let turn = []; let put = false; let last = '';
  for (const line of lines) {
    let o; try { o = JSON.parse(line); } catch { continue; }
    if (!o || o.isSidechain === true || o.agentId || !(Date.parse(o.timestamp) >= ask.asked)) continue;
    if (o.type === 'assistant') { const t = textOf(o); if (t.trim()) { turn.push(t); last = t; put = plain(last).endsWith(end); } continue; }
    if (o.type !== 'user') continue;
    // The result of a tool, and what Claude Code or another chat put in: not the person, and no answer.
    if (o.isMeta === true || (o.origin?.kind && o.origin.kind !== 'human') || o.toolUseResult !== undefined || o.isCompactSummary === true) continue;
    const typed = typedOf(o); if (typed === null) continue;
    if (put) {
      if (o.origin?.kind !== 'human') return 'unmarked';
      if (new Set(turn.flatMap((t) => [...t.matchAll(CODES)].map((m) => m[1]))).size !== 1) return 'mixed';
      return isYes(typed) ? 'yes' : 'other';
    }
    turn = []; last = '';
  }
  return put ? 'open' : null;
}

// The end of a file as whole lines.
function tail(file) {
  const { fd, stat } = openRegularNoFollow(file);
  try {
    const from = Math.max(0, stat.size - TAIL); const buf = Buffer.alloc(stat.size - from); let n = 0; while (n < buf.length) { const r = fs.readSync(fd, buf, n, buf.length - n, from + n); if (!r) break; n += r; }
    const lines = buf.subarray(0, n).toString('utf8').split('\n'); return from ? lines.slice(1) : lines;
  } finally { fs.closeSync(fd); }
}

// root: where Claude Code keeps its chats. skip(name): whether the person wants a folder there never read.
export function createSaidYes({ store, dataDir, root = null, skip = () => false, now = () => Date.now(), log = () => {} }) {
  const file = path.join(dataDir, FILE); let kept = { asks: [], yeses: [] };
  try { const s = JSON.parse(openRegularNoFollow(file, { maxBytes: 1024 * 1024, encoding: 'utf8' })); if (Array.isArray(s?.asks) && Array.isArray(s?.yeses)) kept = { asks: s.asks, yeses: s.yeses }; } catch { /* none yet */ }
  const write = () => { kept = { asks: kept.asks.slice(-MOST_ASKS), yeses: kept.yeses.slice(-MOST_YES) }; writeFileAtomic(file, `${JSON.stringify({ v: 1, ...kept })}\n`, { mode: 0o600 }); };
  const head = () => store.db.prepare('SELECT max(id) AS n FROM events').get()?.n ?? 0;
  const same = (x, lane, project, name) => x.lane === lane && x.project === project && x.name === name;
  // Turned off since: by the switch, by the thing itself, or because the chat was disconnected or connected anew.
  const endedSince = (y) => store.db.prepare("SELECT 1 FROM events WHERE id > ? AND ((kind = 'setting' AND (project = ? OR project IS NULL OR project = '*') AND json_extract(payload, '$.name') IN (?, ?) AND json_extract(payload, '$.value') IS NOT 1) OR (kind IN ('token', 'token_revoke', 'connect', 'disconnect') AND json_extract(payload, '$.lane') = ?)) LIMIT 1").get(y.event, y.project, SWITCH, y.name, y.lane);
  const on = (project) => store.settingOf(project, SWITCH) === true;
  const holds = (lane, project, name) => on(project) && kept.yeses.some((y) => same(y, lane, project, name) && !endedSince(y));

  function records(since) {
    const out = []; let dirs = []; try { dirs = fs.readdirSync(root, { withFileTypes: true }); } catch { return out; }
    for (const d of dirs) {
      if (!d.isDirectory() || skip(d.name)) continue; let files = []; try { files = fs.readdirSync(path.join(root, d.name)); } catch { continue; }
      for (const f of files) { if (!f.endsWith('.jsonl')) continue; const p = path.join(root, d.name, f); try { const st = fs.lstatSync(p); if (st.isFile() && st.mtimeMs >= since) out.push([st.mtimeMs, p]); } catch { /* gone */ } }
    }
    return out.sort((a, b) => b[0] - a[0]).slice(0, MOST_FILES).map(([, p]) => p);
  }
  function answered(ask) {
    let found = null;
    for (const p of records(ask.asked)) { let r = null; try { r = answerIn(tail(p), ask); } catch { continue; } if (r && r !== 'open') return r; found ??= r; }
    return found;
  }
  const WHY = {
    open: 'They have not answered yet.', other: 'What they typed was not a plain yes, so nothing is allowed. Ask again only if they want it.',
    mixed: 'More than one question of cut0\'s was in that message, so a yes does not say which. Ask this one alone.', unmarked: 'This program does not mark who typed an answer, so cut0 cannot take it from here.',
  };

  return {
    on, holds,
    // true, or what the chat is told: what to ask, and what became of it.
    may(lane, project, name) {
      if (!ALLOWS[name] || !root || !on(project)) return null; if (holds(lane, project, name)) return true;
      let ask = kept.asks.find((x) => same(x, lane, project, name) && now() - x.asked < ASK_MS); let why = null;
      if (ask) {
        const r = answered(ask); why = WHY[r] ?? null;
        if (r === 'yes') { kept.asks = kept.asks.filter((x) => x !== ask); kept.yeses = [...kept.yeses.filter((y) => !same(y, lane, project, name)), { lane, project, name, at: new Date(now()).toISOString(), event: head() }]; write(); log(`A yes typed in ${lane} allows ${name} in ${project}.`); return true; }
        if (r && r !== 'open') { kept.asks = kept.asks.filter((x) => x !== ask); ask = null; }
      }
      if (!ask) {
        const code = [...crypto.randomBytes(4)].map((b) => 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'[b % 32]).join('');
        ask = { lane, project, name, asked: now(), question: `${ALLOWS[name](store.getProject(project)?.title || project)} (cut0 ${code})` };
        kept.asks = [...kept.asks.filter((x) => !same(x, lane, project, name)), ask]; write();
      }
      return { question: ask.question, why };
    },
    // For Settings: what each chat may because of a yes, as it holds now.
    told: (project) => (on(project) ? kept.yeses.filter((y) => y.project === project && !endedSince(y)).map(({ lane, name, at }) => ({ lane, name, at })) : []),
  };
}
