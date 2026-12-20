// Which chat runs a command of cut0's, and in which folder: asked of the Mac, by the connection the command
// came over, and never of what the command says. The program at the other end is one a chat of Claude Code
// started; its folder is the one Claude Code itself runs in, where the person opened it. An agent that was
// told to change into another folder first, or to name one, does not change that.
//
// null for everything else: a command typed in Terminal, another program, a chat started by another chat in
// another folder, and whatever lsof and ps (macOS's own) do not say. Then cut0 asks the person, as ever.
import path from 'node:path';
import { runProgram } from '../doctor-probes.mjs';

const CLAUDE = 'claude';
const MOST_UP = 40;

export async function chatAt(port, { run = runProgram, me = process.pid } = {}) {
  if (!Number.isInteger(port) || port < 1) return null;
  const out = async (cmd, args) => { const r = await run(cmd, args, { timeoutMs: 5000 }); return r.code === 0 || r.stdout ? String(r.stdout ?? '') : ''; };
  const open = await out('/usr/sbin/lsof', ['-nP', '-a', `-iTCP:${port}`, '-sTCP:ESTABLISHED', '-Fpn']);
  let at = null;
  let pid = null;
  for (const l of open.split('\n')) {
    if (l[0] === 'p') at = Number(l.slice(1));
    else if (l[0] === 'n' && at !== me && new RegExp(`:${port}->`).test(l)) pid = at;
  }
  // From that program up, one at a time: the list of all of them is long on a Mac that does much.
  const chats = [];
  for (let p = pid, n = 0; p > 1 && n < MOST_UP; n++) {
    const m = /^\s*(\d+)\s+(.+?)\s*$/.exec(await out('/bin/ps', ['-ww', '-o', 'ppid=,comm=', '-p', String(p)]));
    if (!m) break;
    if (path.basename(m[2]) === CLAUDE) chats.push(p);
    p = Number(m[1]);
  }
  if (!chats.length) return null;
  const folders = new Set();
  let of = null;
  const seen = new Set();
  for (const l of (await out('/usr/sbin/lsof', ['-a', '-d', 'cwd', '-Fpn', '-p', chats.join(',')])).split('\n')) {
    if (l[0] === 'p') of = Number(l.slice(1));
    else if (l[0] === 'n' && chats.includes(of)) { seen.add(of); folders.add(l.slice(1)); }
  }
  // One chat that started another counts for both only where they work in the same folder.
  if (seen.size !== chats.length || folders.size !== 1) return null;
  return { folder: [...folders][0], pid: chats.at(-1) };
}
