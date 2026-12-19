// What the command line says when something is in the way: one plain line, what is wrong and the step
// that fixes it, for what a person caused or can fix. Anything else is a fault in cut0 and keeps its
// trace. Also where a data folder's cut0 answers, so a command finds it on whatever port it started.
// Only Node's own modules are imported up here: a Node too old for the engine gets its line too.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// A line for the person at the keyboard, thrown by a command. code is the exit code.
export class Said extends Error {
  constructor(line, code = 2) {
    super(line);
    this.name = 'Said';
    this.code = code;
  }
}

// The line for a Node the engine cannot run on, or null.
export function nodeLine(have = process.versions.node, file = path.join(REPO, 'package.json')) {
  const need = Number(/(\d+)/.exec(JSON.parse(fs.readFileSync(file, 'utf8')).engines?.node ?? '')?.[1] ?? 0);
  if (Number(String(have).split('.')[0]) >= need) return null;
  return `cut0 needs Node.js ${need} or later, and this is ${have}. Install it (https://nodejs.org, or: brew install node), then run this again.`;
}

const VALUES = new Set(['after', 'agent', 'agent-model', 'agents', 'api', 'app', 'backups', 'backups-root', 'board', 'browser', 'bundle', 'cache', 'chat-time', 'claude-projects',
  'claude-skip', 'copy', 'cursor', 'data', 'done', 'file', 'folder', 'from', 'goal', 'keys', 'lane', 'library', 'load-limit', 'loader', 'max-runs', 'model', 'name', 'next', 'option', 'out',
  'pid', 'port', 'post', 'project', 'qos', 'ranges', 'rate', 'role', 'scene', 'scopes', 'seconds', 'separate', 'separate-device', 'skip', 'start', 'text', 'thread', 'title', 'token', 'topics', 'type', 'url']);
const LISTS = ['footage', 'notes', 'phrasing', 'pin'];
export function bareOption(a) {
  const bare = Object.keys(a).find((k) => a[k] === true && VALUES.has(k)) ?? LISTS.find((k) => a[k]?.includes(true));
  return bare ? `--${bare} needs a value.` : null;
}

// How many letters apart two words are (added, dropped or changed).
function apart(a, b) {
  let row = [...Array(b.length + 1).keys()];
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) next.push(Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)));
    row = next;
  }
  return row.at(-1);
}

// The line for a word that is no command, with the command it is closest to.
export function unknownCommand(word, commands) {
  const near = commands.map((c) => [apart(word.toLowerCase(), c), c]).sort((x, y) => x[0] - y[0])[0];
  const meant = near && near[0] <= Math.max(1, Math.floor(word.length / 3)) ? ` Did you mean ${near[1]}?` : '';
  return `${word} is not a cut0 command.${meant} node bin/cut0.mjs help lists them.`;
}

const under = (p, dir) => p === dir || p.startsWith(dir.endsWith(path.sep) ? dir : dir + path.sep);
const WHY = {
  ENOENT: 'is not there. Check the path, then run this again.',
  ENOTDIR: 'goes through a file, not a folder. Check the path, then run this again.',
  EEXIST: 'is there already and is not a folder. Name another one.',
  EISDIR: 'is a folder, not a file. Name the file.',
  EACCES: 'is not open to you. Change its permissions or name another one, then run this again.',
  EPERM: 'was kept shut by macOS. In System Settings, Privacy & Security, Files and Folders, allow this terminal, then run this again.',
  EROFS: 'is on a disk that cannot be written. Name another one.',
  ENOSPC: 'is on a disk that is full. Free some space, then run this again.',
};

// The line for what a command threw, as { line, code }, or null when it is a fault in cut0. named are
// the paths the person gave or cut0 keeps its data in: a file that cannot be opened is theirs to fix
// only under one of those.
export function plainError(e, { named = [], data = null } = {}) {
  if (e?.name === 'Said') return { line: e.message, code: e.code };
  if (e?.name === 'Refusal') return { line: `Refused: ${e.problems.map((p) => p.fix).join(' ')}`, code: 2 };
  if (/^cut0 will not start: /.test(e?.message ?? '')) return { line: e.message, code: 2 };
  if (e?.code === 'ERR_SQLITE_ERROR' && data) {
    const db = path.join(data, 'cut0.db');
    if (e.errcode === 11 || e.errcode === 26) return { line: `${db} is not a database cut0 can read. Put the newest file from the backups folder in its place, as docs/how-to/back-up-and-restore.md says, or name another data folder with --data.`, code: 2 };
    if (e.errcode === 13) return { line: `The disk ${data} is on is full. Free some space, then run this again.`, code: 2 };
  }
  const roots = [...named, ...(data ? [data] : [])].filter((p) => typeof p === 'string' && p).map((p) => path.resolve(p));
  if (WHY[e?.code] && typeof e.path === 'string' && roots.some((r) => under(path.resolve(e.path), r))) return { line: `${e.path} ${WHY[e.code]}`, code: 2 };
  return null;
}

// ---------- where cut0 answers, and how to start it ----------

// The port the cut0 of this key folder last started on: its board link names it. Only the port is
// taken from that file. null when there is none.
export function lastPort(keyDir) {
  try {
    const m = /^http:\/\/localhost:(\d{1,5})\//.exec(fs.readFileSync(path.join(keyDir, 'board-link'), 'utf8'));
    return m ? Number(m[1]) : null;
  } catch { return null; }
}

// The command that starts cut0, for the port and the data folder a command was looking for.
export function startStep({ port = null, data = null, usual = 4756 } = {}) {
  const q = (s) => (/^[A-Za-z0-9_@%+=:,./-]+$/.test(s) ? s : `'${s.replace(/'/g, "'\\''")}'`);
  return `${port && port !== usual ? `CUT0_PORT=${port} ` : ''}${data ? `CUT0_DATA=${q(data)} ` : ''}zsh scripts/dev.zsh start`;
}

// Nothing answered at api.
export function noAnswer(api, cause, { data = null } = {}) {
  let url = null;
  try { url = new URL(api); } catch { /* said below */ }
  if (!url || !/^https?:$/.test(url.protocol)) return { line: `${api} is not an address. Give one like --api http://127.0.0.1:4756.`, code: 2 };
  const step = `Start it: ${startStep({ port: Number(url.port) || null, data })}`;
  return { line: `cannot reach cut0 at ${api}: ${cause === 'ECONNREFUSED' ? 'it is not running' : cause}. ${step}`, code: 1 };
}

// The line for a key cut0 did not take (401) or whose scopes do not reach (403), by where the key
// came from: 'given' (--token or CUT0_LANE_TOKEN), 'lead' (the data folder's lead.token) or null.
// Agents read these too, so what only the owner does is said to the owner. null keeps cut0's own line.
export function keyLine(status, { from, lead = false, data, api }) {
  const owner = 'If you are the owner, run this in a terminal where CUT0_LANE_TOKEN is not set.';
  const mint = 'The owner makes one with: node bin/cut0.mjs token mint --lane <name>.';
  if (status === 401 && from === 'given') return `cut0 at ${api} does not know this lane token: it was revoked, or it belongs to another cut0. ${lead ? owner : mint}`;
  if (status === 401 && from === 'lead') return `The cut0 at ${api} does not know the key in ${path.join(data, 'lead.token')}: it runs on another data folder. Name that folder with --data, or the right cut0 with --api.`;
  if (status === 401 && lead) return `cut0 answers at ${api}, but there is no key in ${path.join(data, 'lead.token')}: it runs on another data folder. Name that folder with --data.`;
  if (status === 401) return `This command needs a lane token, in CUT0_LANE_TOKEN or --token. ${mint}`;
  if (status === 403 && lead && from === 'given') return owner;
  return null;
}

// ---------- starting ----------

export async function beforeStart({ port, dataDir, keyDir, probe, knows = takesKey, data = null }) {
  if (!Number.isInteger(port) || port < 0 || port > 65535) return `${port} is not a port: give a number from 1 to 65535, for example --port 4756.`;
  const or = (p) => `To open it: node bin/cut0.mjs board-link. To stop it: ${p === 4756 ? '' : `CUT0_PORT=${p} `}zsh scripts/dev.zsh stop`;
  const onThis = async (p) => {
    let token = null;
    try { token = fs.readFileSync(path.join(dataDir, 'lead.token'), 'utf8').trim(); } catch { return false; }
    return !!token && await knows(p, token);
  };
  const beside = startStep({ port: port + 1, data });
  if (port !== 0) {
    const r = await probe(port);
    if (r.state === 'cut0') return await onThis(port) ? `cut0 is already running on port ${port}. ${or(port)}` : `Port ${port} has a cut0 on another data folder already. Start this one on another port: ${beside}`;
    if (r.state !== 'free') return `Port ${port} is taken by another program. Stop that program, or start cut0 on another port: ${beside}`;
  }
  const last = lastPort(keyDir);
  if (last === null || last === port || (await probe(last)).state !== 'cut0') return null;
  return await onThis(last) ? `cut0 is already running on this data folder, on port ${last}. ${or(last)}` : null;
}

async function takesKey(port, token) {
  try {
    const r = await fetch(`http://127.0.0.1:${port}/api/status`, { headers: { authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(3000) });
    return r.status === 200;
  } catch { return false; }
}

// Why a start failed, in one line, or null when it is a fault in cut0: what the error says, else
// what the doctor finds wrong (check() gives its list of what stops a start).
export async function whyNotStarted(e, { port, data, named = [], check }) {
  if (e?.syscall === 'listen') {
    if (e.code === 'EADDRINUSE') return `Port ${port} is taken. Stop the program on it, or start cut0 on another port: ${startStep({ port: port + 1 })}`;
    if (e.code === 'EACCES') return `Port ${port} is kept for the system. Start cut0 on one from 1024 up, for example ${startStep({ port: 4757 })}`;
  }
  const said = plainError(e, { named, data });
  if (said && e?.code === undefined) return said.line;
  const stop = (await check().catch(() => null))?.checks.find((c) => c.required && c.state === 'missing');
  if (stop) return `cut0 did not start. ${stop.line}${stop.fix ? ` ${stop.fix}` : ''}`;
  return said ? `cut0 did not start. ${said.line}` : null;
}
