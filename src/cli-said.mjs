// What the command line says when something is in the way: one plain line, what is wrong and the step
// that fixes it, for what a person caused or can fix. Anything else is a fault in cut0 and keeps its
// trace. Also where a data folder's cut0 answers, so a command finds it on whatever port it started.
// Only Node's own modules are imported up here: a Node too old for the engine gets its line too.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { appOf } from './usual-data.mjs';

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

// The one of these words another is closest to, when it is close enough to be a slip.
function nearest(word, words) {
  const near = words.map((c) => [apart(word.toLowerCase(), c), c]).sort((x, y) => x[0] - y[0])[0];
  return near && near[0] <= Math.max(1, Math.floor(word.length / 3)) ? near[1] : null;
}

// The line for a word that is no command, with the command it is closest to.
export function unknownCommand(word, commands) {
  const near = nearest(word, commands);
  return `${word} is not a cut0 command.${near ? ` Did you mean ${near}?` : ''} node bin/cut0.mjs help lists them.`;
}

// The line for an option a command does not take, a value after one that takes none, or a word too
// many, where doing without it unsaid would do something else than was asked. known are the options it
// takes and flags those of them with no value; words are the words it was given beyond its own.
export function unknownOption(a, { command, known, flags = [], words = [] }) {
  for (const [k, v] of Object.entries(a)) {
    if (k === '_' || (Array.isArray(v) && !v.length)) continue;
    const near = known.includes(k) ? null : nearest(k, known);
    if (!known.includes(k)) return `--${k} is not an option of ${command}.${near ? ` Did you mean --${near}?` : ''} Nothing was done.`;
    if (flags.includes(k) && v !== true) return `--${k} takes no value, and ${v} was given after it. Nothing was done.`;
  }
  return words.length ? `${command} does not take the word ${words[0]}. Nothing was done.` : null;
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
  if (e?.name === 'InUse') return { line: e.message, code: 2 };
  if (e?.name === 'Refusal') return { line: `Refused: ${e.problems.map((p) => p.fix).join(' ')}`, code: 2 };
  if (/^cut0 will not start: /.test(e?.message ?? '')) return { line: e.message, code: 2 };
  if (e?.code === 'ERR_SQLITE_ERROR' && data) {
    const db = path.join(data, 'cut0.db');
    if (e.errcode === 11 || e.errcode === 26) return { line: `${db} is not a database cut0 can read. Leave it where it is: node bin/cut0.mjs restore puts a backup in and keeps this file beside it (docs/how-to/back-up-and-restore.md). Or name another data folder with --data.`, code: 2 };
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

// The command that starts cut0, for the port and the data folder a command was looking for. The cut0 inside
// the Mac app is started by the app, on the port and the folder it keeps.
export function startStep({ port = null, data = null, usual = 4756, app = appOf() } = {}) {
  const q = (s) => (/^[A-Za-z0-9_@%+=:,./-]+$/.test(s) ? s : `'${s.replace(/'/g, "'\\''")}'`);
  if (app) return `open ${q(app)}`;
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

// A command was told the data folder of the cut0 it is for, and that one cannot be asked. has is what
// holderOf says of the folder, and port the one it last started on.
export function notThere(has, { data, port = null }) {
  const it = has?.older ? 'An older cut0' : 'cut0';
  if (has?.what) return `${has.what} is at work on the data folder ${data}, so cut0 does not run on it now. Nothing was asked. Run this again when it has ended and cut0 is started.`;
  if (has?.state === 'starting') return `cut0 is still starting on the data folder ${data}. ${has.doing ? `${has.doing} ` : ''}Nothing was asked. Run this again when it is up.`;
  if (has) return `${it} runs on the data folder ${data}${has.pid ? ` (process ${has.pid})` : ''}, and its port cannot be told. Nothing was asked. Name it with --port.`;
  return `No cut0 runs on the data folder ${data}, so nothing was asked. Start it: ${startStep({ port, data })}`;
}

// The line for a command that did not send the lead's key (lead-door.mjs askAsLead says why), as
// { line, code }. data is the data folder, and named is it too when the person named it.
export function notSent({ why, cause, line = null }, { api, data, named = null }) {
  const file = path.join(data, 'lead.token');
  const url = URL.parse(String(api));
  const port = Number(url?.port) || null;
  if (why === 'none' || !/^https?:$/.test(url?.protocol ?? '')) return noAnswer(api, cause, { data: named });
  if (why === 'starting') return { code: 1, line: `${line} Nothing was asked. Run this again when it is up.` };
  const code = 2;
  if (why === 'elsewhere') return { code, line: `The key in ${file} goes only to a cut0 on this Mac, such as http://127.0.0.1:4756, and ${api} is not that. For a cut0 elsewhere, give a lane token of its own with --token.` };
  if (why === 'older') return { code, line: `What answers at ${api} cannot show that it is the cut0 of ${data}, so the key was not sent. If it is a cut0 from before this version, stop it and start it again from here: ${port && port !== 4756 ? `CUT0_PORT=${port} ` : ''}zsh scripts/dev.zsh stop, then ${startStep({ port, data: named })}` };
  if (why === 'other') return { code, line: `Another program, not cut0, answers at ${api}, so the key in ${file} was not sent. Name where your cut0 is with --api, or start it on another port: ${startStep({ port: port ? port + 1 : null, data: named })}` };
  return { code, line: keyLine(401, { from: 'lead', data, api }) };
}

// The line for a key cut0 did not take (401) or whose scopes do not reach (403), by where the key
// came from: 'given' (--token or CUT0_LANE_TOKEN), 'lead' (the data folder's lead.token) or null.
// Agents read these too, so what only the owner does is said to the owner. null keeps cut0's own line.
export function keyLine(status, { from, lead = false, data, api }) {
  const owner = 'If you are the owner, run this in a terminal where CUT0_LANE_TOKEN is not set.';
  const mint = 'The owner makes one with: node bin/cut0.mjs token mint --lane <name>.';
  if (status === 401 && from === 'given') return `cut0 at ${api} does not know this lane token: it was revoked, or it belongs to another cut0. ${lead ? owner : mint}`;
  if (status === 401 && from === 'lead') return `The cut0 at ${api} does not know the key in ${path.join(data, 'lead.token')}: it runs on another data folder. Name that folder with --data, or the right cut0 with --api.`;
  if (status === 401 && lead) return `cut0 answers at ${api}, but there is no key in ${path.join(data, 'lead.token')}: it runs on another data folder, or that file was moved. Name the folder with --data, or stop cut0 and start it again: it makes a new key.`;
  if (status === 401) return `No chat of cut0 works in this folder, so this needs a lane token, in CUT0_LANE_TOKEN or --token. An agent runs cut0 use here first, and has it with no token. ${mint}`;
  if (status === 403 && lead && from === 'given') return owner;
  return null;
}

// ---------- starting ----------

// Set by the agent file of cut0 service (service.mjs): this start is launchd's, and nobody reads a
// terminal. Then the log says why cut0 did not start, or what it waits for, in these words, which cut0
// service looks for.
export const SERVICE_ENV = 'CUT0_SERVICE';
export const NOT_STARTED = 'cut0 did not start: ';
export const WAITING = 'cut0 waits to start: ';

// What stands in the way before anything is opened: a port that is not one, a cut0 already on this
// data folder (two writers on one log), or a port that is taken. null when the way is clear. probe is
// doctor-probes' probePort; holder(dir) is folder-lock's folderHolder, which asks the folder itself and
// no port, so no key is ever sent to find out; data is the data folder when the person named one, for
// the step that is said.
export async function beforeStart({ port, dataDir, probe, holder = holderOf, data = null }) {
  if (!Number.isInteger(port) || port < 0 || port > 65535) return `${port} is not a port: give a number from 1 to 65535, for example --port 4756.`;
  const or = (p) => `To open it: node bin/cut0.mjs board-link. To stop it: ${p === 4756 ? '' : `CUT0_PORT=${p} `}zsh scripts/dev.zsh stop`;
  const has = await holder(dataDir).catch(() => null);
  if (has) {
    const what = has.older ? 'An older cut0' : 'cut0';
    const process = has.pid ? ` (process ${has.pid})` : '';
    if (has.what) return `${has.what} is at work on this data folder${process}. Run this again when it has ended.`;
    if (has.state === 'stopping') return `${what} is still stopping on this data folder${process}. Run this again in a moment.`;
    if (!has.port) return `${what} is already ${has.state === 'starting' ? 'starting' : 'running'} on this data folder${process}.${has.doing ? ` ${has.doing}` : ''} Only one can at a time.`;
    return `${what} is already running on ${has.port === port ? `port ${port}` : `this data folder, on port ${has.port}${process}`}. ${or(has.port)}`;
  }
  if (port === 0) return null;
  const { state } = await probe(port);
  if (state === 'free') return null;
  const beside = startStep({ port: port + 1, data });
  return state === 'cut0' ? `Port ${port} has a cut0 on another data folder already. Start this one on another port: ${beside}` : `Port ${port} is taken by another program. Stop that program, or start cut0 on another port: ${beside}`;
}

// Loaded only here: it needs Node's newer modules.
export const holderOf = async (dir) => (await import('./folder-lock.mjs')).folderHolder(dir);

// Why a start failed, in one line, or null when it is a fault in cut0: what the error says, else
// what the doctor finds wrong (check() gives its list of what stops a start).
export async function whyNotStarted(e, { port, data, named = [], check, free }) {
  if (e?.syscall === 'listen') {
    if (e.code === 'EADDRINUSE') return `Port ${port} is taken. Stop the program on it, or start cut0 on another port: ${startStep({ port: port + 1 })}`;
    if (e.code === 'EACCES') return `Port ${port} is kept for the system. Start cut0 on one from 1024 up, for example ${startStep({ port: 4757 })}`;
  }
  const said = plainError(e, { named, data });
  if (said && e?.code === undefined) return said.line;
  // Before the doctor, who cannot open the database on a full disk either and would look for a fault in it.
  const { diskFull, noRoomAt, unopened } = await import('./sqlite-safe.mjs');
  const here = noRoomAt(data, free);
  if (here && (diskFull(e) || unopened(e))) return `cut0 did not start. The disk ${data} is on is full. Free some space, then run this again.`;
  if (diskFull(e)) return `cut0 did not start. ${said?.line ?? 'A disk it writes to is full. Free some space, then run this again.'}`;
  const stop = (await check().catch(() => null))?.checks.find((c) => c.required && c.state === 'missing');
  if (stop) return `cut0 did not start. ${stop.line}${stop.fix ? ` ${stop.fix}` : ''}`;
  return said ? `cut0 did not start. ${said.line}` : null;
}
