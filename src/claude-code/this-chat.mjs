// Whether a sentence is what the person typed in the very chat that runs a command of cut0's. The command asks it before it passes their
// words on (setup/call.mjs), in the chat's own process and of that chat's own record: Claude Code names the chat to what it runs. Nothing
// of it is kept or sent, and the cut0 that runs on this Mac reads no chat for it. What that one may hear of a chat by itself is heard.mjs,
// and off until they turn it on.
//
//   typedHere({ env, root })   null where no chat is known, else (texts) => for each { theirs, near }. theirs: it stands in one message of
//                              theirs, or in what they wrote on a card of questions or behind a slash command, letter for letter but for
//                              capitals, spaces and signs; near: where it does not, the sentence of theirs that has most of its words, if one has
//
// A record can be a gigabyte long, and what is passed on was mostly said just now: it is read from its end, and only as far as it takes.
import fs from 'node:fs';
import path from 'node:path';
import { openRegularNoFollow } from '../io-safe.mjs';
import { defaultRoot } from './places.mjs';
import { answeredOf, commandedOf, parseLine, typedOf } from './transcript.mjs';

const CHUNK = 8 * 1024 * 1024;
export const LONGEST = 2 * 1024 * 1024; // of one line: a message with pictures in it is longer, and its words are short
export const SESSION = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const wordsOf = (t) => String(t ?? '').normalize('NFKC').toLowerCase().replace(/['\u2018\u2019]/g, '').match(/[\p{L}\p{N}]+/gu) ?? [];
const flat = (t) => ` ${wordsOf(t).join(' ')} `;
// A sentence with something left out of it, as an agent quotes it: its parts, in their order.
const partsOf = (t) => String(t).split(/\s*(?:\[?\.{3}\]?|\[?\u2026\]?)\s*/).map(flat).filter((p) => p.trim());
function standsIn(parts, said) {
  let at = 0;
  for (const p of parts) { const i = said.indexOf(p, at); if (i < 0) return false; at = i + p.length - 1; }
  return parts.length > 0;
}
// As much of the words of a sentence in one of theirs as makes it the one that was meant.
const MOSTLY = 0.6;

// The lines of a file from its last to its first.
export function* fromTheEnd(file) {
  const { fd, stat } = openRegularNoFollow(file);
  try {
    let rest = Buffer.alloc(0);
    for (let end = stat.size; end > 0;) {
      const from = Math.max(0, end - CHUNK);
      const buf = Buffer.alloc(end - from);
      let n = 0;
      while (n < buf.length) { const r = fs.readSync(fd, buf, n, buf.length - n, from + n); if (!r) break; n += r; }
      const all = Buffer.concat([buf.subarray(0, n), rest]);
      let stop = all.length;
      for (let i = all.lastIndexOf(10, stop - 1); i >= 0; i = i ? all.lastIndexOf(10, i - 1) : -1) { if (stop - i > 1) yield all.subarray(i + 1, stop); stop = i; }
      rest = all.subarray(0, stop);
      end = from;
    }
    if (rest.length) yield rest;
  } finally { fs.closeSync(fd); }
}
export const recordOf = (root, session) => {
  let dirs = [];
  try { dirs = fs.readdirSync(root, { withFileTypes: true }).filter((d) => d.isDirectory()); } catch { return null; }
  return dirs.map((d) => path.join(root, d.name, `${session}.jsonl`)).find((f) => { try { return fs.lstatSync(f).isFile(); } catch { return false; } }) ?? null;
};

export function typedHere({ env = process.env, root = defaultRoot(env) } = {}) {
  const session = String(env.CLAUDE_CODE_SESSION_ID ?? '');
  const file = SESSION.test(session) ? recordOf(root, session) : null;
  if (!file) return null;
  return (texts) => {
    const asked = texts.map((text) => ({ parts: partsOf(text), words: new Set(wordsOf(text)), theirs: false, near: null, most: 0 }));
    for (const raw of fromTheEnd(file)) {
      if (asked.every((x) => x.theirs)) break;
      if (raw.length > LONGEST || !(raw.includes('"type":"user"') || raw.includes('"queued_command"')) || (raw.includes('"tool_result"') && !raw.includes('"answers"'))) continue;
      const o = parseLine(raw.toString('utf8'));
      const typed = typedOf(o) ?? answeredOf(o) ?? commandedOf(o);
      if (!typed) continue;
      const said = flat(typed);
      for (const x of asked) {
        if (x.theirs) continue;
        if (standsIn(x.parts, said)) { x.theirs = true; continue; }
        for (const line of typed.split(/\n+|(?<=[.!?])\s+/)) {
          const has = new Set(wordsOf(line));
          const both = [...x.words].filter((w) => has.has(w)).length / Math.max(1, x.words.size);
          if (both >= MOSTLY && both > x.most) Object.assign(x, { most: both, near: line.trim() });
        }
      }
    }
    return asked.map(({ theirs, near }) => ({ theirs, near: theirs ? null : near }));
  };
}
