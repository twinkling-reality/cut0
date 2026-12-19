// cut0 as a per-user launch agent: launchd starts it at login and starts it again if it crashes.
//
//   cut0 service install    writes one file, <agents folder>/cut0.daemon.plist, and asks launchd to
//                           load it. The file starts the daemon the way scripts/dev.zsh does: node,
//                           bin/cut0.mjs serve, the port and the data folder, all as absolute paths,
//                           niced, with umask 077 and its output in <data>/daemon.log. Whatever the
//                           daemon needs to start with these options is checked before anything is
//                           changed, and it is only done once the cut0 launchd started has this data
//                           folder and answers on its port. When that does not come about, the earlier
//                           file is put back and loaded again, or the new one is taken away, and the
//                           install has failed. Installed again, it keeps each option that is not named.
//   cut0 service uninstall  asks launchd to let it go, waits for that, and removes that file and
//                           nothing else.
//   cut0 service status     says whether the file is there, whether launchd has it loaded, whether
//                           its cut0 answers, and when it does not run, why.
//
// When it is started again (launchd.plist(5)): KeepAlive with SuccessfulExit false has launchd start
// it again only after it ended with another code than 0 or by a signal, and ThrottleInterval keeps
// two starts AGAIN_S apart. cut0 ends with 0 when it was asked to stop and when it cannot start for a
// reason that will not pass, so neither is repeated (cli-serve.mjs), and after TRIES crashes in a row
// right after a start it ends with 0 too (folder-lock.mjs). What is left is a Node or a clone that is
// no longer there: cut0 never runs to say so, and launchd tries again every AGAIN_S.
//
// No secret goes into the file: of the environment it keeps a PATH made of the folders the tools
// cut0 calls were found in, and the paths in ENV_KEPT when set. A key or a token is never copied;
// the Fireworks key stays in the key folder's file.
//
// What launchd reads of the file is as launchd.plist(5) has it, and the loader is called as
// launchctl(1) has it. That launchctl print says "state = running" and "pid = N" is in no manual:
// only the words status prints about launchd depend on it.
//
// cut0 writes over and removes only a file it wrote itself: one that carries MARK and its label.
// The agents folder and the program that loads the file are given by the caller on every call
// (bin/cut0.mjs gives ~/Library/LaunchAgents and launchctl), so a test gives a temporary folder
// and a stand-in, and the real ones are never touched by one.
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { whichOn, quoted } from './doctor-probes.mjs';
import { folderHolder, holdFolder, inUseLine, soonOver } from './folder-lock.mjs';
import { SERVICE_ENV, NOT_STARTED, WAITING } from './cli-said.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const REPO = path.resolve(HERE, '..');
export const CLI = path.join(REPO, 'bin', 'cut0.mjs');
export const LABEL = 'cut0.daemon';
export const AGENT_NAME = `${LABEL}.plist`;
export const MARK = 'Written by cut0 service install; cut0 service uninstall removes it.';
export const LOADER = '/bin/launchctl';
// The log scripts/dev.zsh writes too, so there is one log however cut0 was started.
export const LOG_NAME = 'daemon.log';
export const defaultAgentsDir = (home = os.homedir()) => path.join(home, 'Library', 'LaunchAgents');
const AGENT_MAX = 64 * 1024;
// The system's own folders, and the two Homebrew puts programs in: launchd gives a job only the
// first four, so a tool installed with Homebrew after the install is still found.
const SYSTEM_PATH = ['/opt/homebrew/bin', '/usr/local/bin', '/usr/bin', '/bin', '/usr/sbin', '/sbin'];
// The programs the daemon calls by name (media.mjs, extract.mjs, listen.mjs, vlm.mjs, runner.mjs).
const TOOLS = ['ffmpeg', 'ffprobe', 'swiftc', 'python3', 'claude', 'llama-mtmd-cli', 'llama-server'];
// What of the environment the agent keeps beside PATH: paths, never a key or a token. The last is
// the folder Claude Code keeps its sign-in in, which runs are given (runner-route.mjs).
const ENV_KEPT = ['CUT0_PYTHON', 'CUT0_EXTRACT_CACHE', 'CLAUDE_CONFIG_DIR'];
// Keys a daemon started by hand takes from its environment and the service does not: said at
// install by name, never by value.
const ENV_LEFT = ['CUT0_FIREWORKS_KEY', 'ANTHROPIC_API_KEY'];
// launchd stops a job that does not end by itself after its own time limit, so a job let go is
// waited for a little longer than that.
export const LET_GO_MS = 30000;
// How long a start is waited for: while it has the data folder and reads its log, as long as a long
// log takes; while it waits for something (a port, a disk); and when there is no sign of it.
export const START_MS = 10 * 60 * 1000;
export const WAITS_MS = 15000;
export const QUIET_MS = 10000;
// How often a wait says how far the start is.
const SAY_MS = 10000;
export const AGAIN_S = 30;

// The options of `cut0 serve` that `cut0 service install` keeps, as serve takes them: folders and
// programs as absolute paths. --accept-log and --verify-full are for one start, so they are refused.
const SERVE_FOLDERS = ['keys', 'board', 'cache', 'backups', 'claude-projects', 'claude-skip', 'separate'];
const SERVE_FOLDER_LISTS = ['footage', 'notes'];
const SERVE_VALUES = ['load-limit', 'qos', 'agent-model', 'max-runs', 'separate-device'];
const SERVE_FLAGS = ['remux-hevc'];
const ONE_START = ['accept-log', 'verify-full', 'new'];
const QOS = ['tier', 'background', 'utility', 'off'];
// Every option serve takes, and those that take no value: a word that is none of them is a mistake.
export const SERVE_OPTIONS = ['data', 'port', ...SERVE_FOLDERS, ...SERVE_FOLDER_LISTS, ...SERVE_VALUES, 'agent', ...SERVE_FLAGS, ...ONE_START];
export const SERVE_BARE = [...SERVE_FLAGS, ...ONE_START];

const xml = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const unxml = (s) => String(s).replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
const refuse = (...lines) => ({ code: 2, lines });

// The serve arguments an install keeps, from the command line as bin/cut0.mjs parsed it.
export function serveArgsOf(a = {}) {
  for (const k of ONE_START) {
    if (a[k] !== undefined) return { refused: `--${k} is for one start, so the service does not keep it. Start cut0 once by hand with it, stop it, then install the service.` };
  }
  const args = [];
  for (const k of SERVE_FOLDERS) if (typeof a[k] === 'string') args.push(`--${k}`, path.resolve(a[k]));
  for (const k of SERVE_FOLDER_LISTS) for (const v of [].concat(a[k] ?? [])) if (typeof v === 'string') args.push(`--${k}`, path.resolve(v));
  for (const k of SERVE_VALUES) if (typeof a[k] === 'string') args.push(`--${k}`, a[k]);
  for (const k of SERVE_FLAGS) if (a[k] === true) args.push(`--${k}`);
  // A program named with a slash is a path; a bare name is looked up on the agent's PATH.
  if (typeof a.agent === 'string') args.push('--agent', a.agent.includes('/') ? path.resolve(a.agent) : a.agent);
  return { args };
}

// The same options read back from serve's arguments, as the command line would have given them, and
// `unknown`: the first this cut0 does not know, or null.
export function optionsOf(serveArgs) {
  const out = { footage: [], notes: [] };
  let unknown = null;
  for (let i = 0; i < serveArgs.length; i++) {
    const k = String(serveArgs[i]).replace(/^--/, '');
    if (SERVE_FLAGS.includes(k)) out[k] = true;
    else if (SERVE_FOLDER_LISTS.includes(k)) out[k].push(serveArgs[++i]);
    else if (SERVE_OPTIONS.includes(k)) out[k] = serveArgs[++i];
    else { unknown ??= serveArgs[i]; i++; }
  }
  return { options: out, unknown };
}

// What an install is to install: the options named now, and for the rest those of the service that is
// installed (text is its file, or null), so that installing again never moves it to another data
// folder or drops an option unsaid. usual is where a first install goes: { dataDir, port }.
// Returns { refused: [lines] } or { dataDir, port, serveArgs, lines }.
export function planInstall({ given = {}, text = null, usual }) {
  for (const k of ONE_START) if (given[k] !== undefined) return { refused: [serveArgsOf(given).refused] };
  const was = text ? readAgent(text) : null;
  const { options: old, unknown } = optionsOf(was ? was.program.slice(3) : []);
  if (unknown) return { refused: [`The installed service has an option this cut0 does not know: ${unknown}. It is from a newer cut0, so nothing was changed.`, 'Update this clone (git pull), or run service uninstall and install it with the options you want.'] };
  const named = Object.fromEntries(Object.entries(given).filter(([k, v]) => SERVE_OPTIONS.includes(k) && v !== undefined && !(Array.isArray(v) && !v.length)));
  const all = { ...old, ...named };
  const dataDir = path.resolve(all.data ?? usual.dataDir);
  const moves = !!was && realOr(dataDir) !== realOr(was.dataDir);
  if (moves) {
    const own = ['keys', 'backups'].find((k) => old[k] !== undefined && named[k] === undefined);
    if (own) return { refused: [`The installed service has the data folder ${was.dataDir}, and a folder of its own for its ${own === 'keys' ? 'keys' : 'backups'}: --${own} ${quoted(old[own])}.`, `Name the one for ${dataDir} too: --${own} <folder>. Nothing was changed.`] };
  }
  return {
    dataDir, port: Number(all.port ?? usual.port), serveArgs: serveArgsOf(all).args,
    lines: moves ? [`The data folder changes from ${was.dataDir} to ${dataDir}. The first one stays as it is.`] : [],
  };
}
const realOr = (p) => { try { return fs.realpathSync(p); } catch { return path.resolve(p); } };

// What is wrong with the options themselves, in one line, or null: what the daemon would refuse at its
// start, or take as something else.
export async function optionProblem({ dataDir, port, serveArgs = [] }) {
  if (!Number.isInteger(port) || port < 1 || port > 65535) return `--port ${port} is not a port: give a number from 1 to 65535.`;
  if ([dataDir, ...serveArgs].some((s) => /[\u0000-\u001f]/.test(String(s)))) return 'A path or option holds a line break or another control character. Name it without one.';
  const { options: a } = optionsOf(serveArgs);
  if (a.qos !== undefined && !QOS.includes(a.qos)) return `--qos ${a.qos} is none of ${QOS.join(', ')}.`;
  if (a['load-limit'] !== undefined && !(Number(a['load-limit']) > 0)) return `--load-limit ${a['load-limit']} is not a number above 0.`;
  if (a['max-runs'] !== undefined && !(Number.isInteger(Number(a['max-runs'])) && Number(a['max-runs']) > 0)) return `--max-runs ${a['max-runs']} is not a whole number above 0.`;
  if (a['separate-device'] !== undefined && !['mps', 'cpu'].includes(a['separate-device'])) return `--separate-device ${a['separate-device']} is neither mps nor cpu.`;
  if (a.board !== undefined) {
    let st = null;
    try { st = await fsp.stat(a.board); } catch (e) { return `--board ${a.board} ${e?.code === 'ENOENT' ? 'is not there' : `cannot be opened (${e?.code ?? e?.message})`}. Name the folder of the board page's files, or leave --board out.`; }
    if (!st.isDirectory()) return `--board ${a.board} is a file, not a folder.`;
    const [{ boardFolder }, { keyDirOf }] = await Promise.all([import('./daemon.mjs'), import('./key-folder.mjs')]);
    const data = realOr(dataDir);
    try { boardFolder(a.board, [data, realOr(a.keys ?? keyDirOf(data)), ...a.footage.map(realOr), ...a.notes.map(realOr)]); } catch (e) { return String(e.message).replace(/^cut0 will not start: /, ''); }
  }
  return null;
}

// The node the agent runs. Homebrew keeps each version in a folder of its own and removes it at an
// upgrade, so a node in <prefix>/Cellar/<formula>/<version> is named by the link Homebrew keeps
// pointed at the installed one, <prefix>/opt/<formula>. Any other node is named as it is.
export async function lastingNode(node = process.execPath) {
  const m = /^(.*)\/Cellar\/([^/]+)\/[^/]+\/bin\/node$/.exec(node);
  if (!m) return node;
  const link = path.join(m[1], 'opt', m[2], 'bin', 'node');
  try { return (await fsp.realpath(link)) === (await fsp.realpath(node)) ? link : node; } catch { return node; }
}

// The PATH the agent runs with: the folders where the programs cut0 calls were found, in the order
// the shell has them, so each is the same program there as here; then node's folder, those of the
// service that was installed before, and the system's own. agent is the program --agent names, which
// is looked for too when it is a bare name. Nothing else of the shell's PATH is kept.
export async function servicePath({ node = process.execPath, which = (name) => whichOn(name), shellPath = process.env.PATH ?? '', agent = null, before = [] } = {}) {
  const found = new Set();
  for (const name of [...TOOLS, 'node', ...(agent && !agent.includes('/') ? [agent] : [])]) {
    const file = await which(name);
    if (file) found.add(path.dirname(file));
  }
  const inOrder = shellPath.split(':').filter((p) => p.startsWith('/')).map((p) => path.resolve(p)).filter((p) => found.has(p));
  return [...new Set([...inOrder, ...found, path.dirname(node), ...before, ...SYSTEM_PATH])].join(':');
}

// The agent file. Every string is a path, a number or one of serve's own words.
export function agentText({ node = process.execPath, cli = CLI, repo = REPO, port, dataDir, serveArgs = [], pathVar, env = {} }) {
  const program = [node, cli, 'serve', '--port', String(port), '--data', dataDir, ...serveArgs];
  const vars = { PATH: pathVar, [SERVICE_ENV]: '1', ...Object.fromEntries(ENV_KEPT.filter((k) => typeof env[k] === 'string' && env[k].trim()).map((k) => [k, env[k].trim()])) };
  const log = path.join(dataDir, LOG_NAME);
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">',
    `<!-- ${MARK} -->`,
    '<plist version="1.0">',
    '<dict>',
    '  <key>Label</key>',
    `  <string>${LABEL}</string>`,
    '  <key>ProgramArguments</key>',
    '  <array>',
    ...program.map((s) => `    <string>${xml(s)}</string>`),
    '  </array>',
    '  <key>EnvironmentVariables</key>',
    '  <dict>',
    ...Object.entries(vars).flatMap(([k, v]) => [`    <key>${xml(k)}</key>`, `    <string>${xml(v)}</string>`]),
    '  </dict>',
    '  <key>WorkingDirectory</key>',
    `  <string>${xml(repo)}</string>`,
    '  <key>RunAtLoad</key>',
    '  <true/>',
    '  <key>KeepAlive</key>',
    '  <dict>',
    '    <key>SuccessfulExit</key>',
    '    <false/>',
    '  </dict>',
    '  <key>ThrottleInterval</key>',
    `  <integer>${AGAIN_S}</integer>`,
    // Without a type launchd holds a job's CPU and disk back; started from a terminal, cut0 has no
    // such limit, only its nice value.
    '  <key>ProcessType</key>',
    '  <string>Interactive</string>',
    '  <key>Nice</key>',
    '  <integer>10</integer>',
    // umask 077, as a decimal number: a property list has no octal.
    '  <key>Umask</key>',
    '  <integer>63</integer>',
    '  <key>StandardOutPath</key>',
    `  <string>${xml(log)}</string>`,
    '  <key>StandardErrorPath</key>',
    `  <string>${xml(log)}</string>`,
    '</dict>',
    '</plist>',
    '',
  ].join('\n');
}

// What an agent file cut0 wrote starts: its program and arguments, with the port and data folder.
export function readAgent(text) {
  const block = /<key>ProgramArguments<\/key>\s*<array>([\s\S]*?)<\/array>/.exec(String(text))?.[1] ?? '';
  const program = [...block.matchAll(/<string>([\s\S]*?)<\/string>/g)].map((m) => unxml(m[1]));
  const after = (flag) => { const i = program.indexOf(flag); return i >= 0 ? program[i + 1] ?? null : null; };
  const port = Number(after('--port'));
  return { program, port: Number.isInteger(port) && port > 0 ? port : null, dataDir: after('--data') };
}

// The environment an agent file cut0 wrote gives: { name: value }.
export function readVars(text) {
  const block = /<key>EnvironmentVariables<\/key>\s*<dict>([\s\S]*?)<\/dict>/.exec(String(text))?.[1] ?? '';
  return Object.fromEntries([...block.matchAll(/<key>([\s\S]*?)<\/key>\s*<string>([\s\S]*?)<\/string>/g)].map((m) => [unxml(m[1]), unxml(m[2])]));
}

// The command that installs the service of this file again, whole, from where cut0 is now.
export function installCommand(text, { agentsDir = null, loader = null, node = process.execPath, cli = CLI } = {}) {
  const { dataDir, port, program } = readAgent(text);
  return [node, cli, 'service', 'install', '--data', dataDir, ...(port ? ['--port', String(port)] : []), ...program.slice(7),
    ...(agentsDir && path.resolve(agentsDir) !== defaultAgentsDir() ? ['--agents', path.resolve(agentsDir)] : []), ...(loader && loader !== LOADER ? ['--loader', loader] : [])].map(quoted).join(' ');
}

// The file in the agents folder: there or not, and whether cut0 wrote it. A link, a folder or a
// file without cut0's mark and label is someone else's.
export async function agentState(agentsDir) {
  const file = path.join(agentsDir, AGENT_NAME);
  let st;
  try { st = await fsp.lstat(file); } catch (e) {
    if (e?.code === 'ENOENT' || e?.code === 'ENOTDIR') return { file, there: false, ours: false, text: null };
    return { file, there: true, ours: false, text: null };
  }
  if (!st.isFile() || st.size > AGENT_MAX) return { file, there: true, ours: false, text: null };
  let text = '';
  try { text = await fsp.readFile(file, 'utf8'); } catch { return { file, there: true, ours: false, text: null }; }
  const ours = text.includes(`<!-- ${MARK} -->`) && text.includes(`<string>${LABEL}</string>`) && !!readAgent(text).dataDir;
  return { file, there: true, ours, text: ours ? text : null };
}

// The first of the programs an agent file cut0 wrote needs (node, and cut0's own command) that is
// no longer there, or null: a clone that moved, a Node that was removed.
export async function agentGone(text) {
  for (const file of readAgent(text).program.slice(0, 2)) {
    try { await fsp.access(file, fs.constants.R_OK); } catch { return file; }
  }
  return null;
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const needs = (o, names) => {
  for (const k of names) if (o[k] === undefined || o[k] === null) throw new Error(`cut0 service: ${k} must be given`);
};
const firstLine = (r) => String(r?.stderr || r?.stdout || '').split('\n').map((l) => l.trim()).find(Boolean)?.slice(0, 300) ?? '';
const target = (uid) => `gui/${uid}/${LABEL}`;
const undoLine = (cli, agentsDir, node) => `${quoted(node)} ${quoted(cli)} service uninstall${agentsDir === defaultAgentsDir() ? '' : ` --agents ${quoted(agentsDir)}`}`;

// Whether launchd has the agent loaded, and its process when it runs. asked is false when the loader
// gave no answer, so nothing is known.
async function loadedState(load, uid) {
  const r = await load(['print', target(uid)]);
  if (r?.code !== 0) return { asked: Number.isInteger(r?.code), loaded: false, running: false, pid: null };
  const out = String(r.stdout ?? '');
  const pid = Number(/^\s*pid = (\d+)/m.exec(out)?.[1]);
  return { asked: true, loaded: true, running: /^\s*state = running/m.test(out), pid: Number.isInteger(pid) && pid > 0 ? pid : null };
}

// Ask launchd to let the agent go and wait until it has: it stops cut0 first, and loads no agent of
// that name until then. True when it is gone.
async function letGo(load, uid, waitMs, everyMs) {
  const until = Date.now() + waitMs;
  await load(['bootout', target(uid)]);
  for (;;) {
    const now = await loadedState(load, uid);
    if (now.asked && !now.loaded) return true;
    if (Date.now() >= until) return false;
    await sleep(everyMs);
  }
}

// The last thing cut0 said of its own start or stop in its log, after byte `from`:
// { what: 'not' | 'waits' | 'up' | 'stopped', why }, or null. Nothing else of the log is read out.
const LOG_TAIL = 64 * 1024;
const readEnd = (file, from = 0) => {
  let fd;
  try {
    fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
    const { size } = fs.fstatSync(fd);
    // A log that is shorter than it was has been begun again.
    const start = Math.max(size < from ? 0 : from, size - LOG_TAIL);
    const buf = Buffer.alloc(size - start);
    return buf.toString('utf8', 0, fs.readSync(fd, buf, 0, buf.length, start));
  } catch { return ''; } finally { if (fd !== undefined) fs.closeSync(fd); }
};
export function lastSaid(file, from = 0) {
  for (const l of readEnd(file, from).split('\n').reverse()) {
    const line = /^\d{4}-\d\d-\d\dT[\d:.]+Z (.*)$/.exec(l)?.[1];
    if (!line) continue;
    if (line.startsWith(NOT_STARTED)) return { what: 'not', why: line.slice(NOT_STARTED.length) };
    if (line.startsWith(WAITING)) return { what: 'waits', why: line.slice(WAITING.length) };
    if (line.startsWith('cut0 stopped')) return { what: 'stopped', why: null };
    if (line.startsWith('cut0 on http')) return { what: 'up', why: null };
  }
  return null;
}
const sizeOf = (file) => { try { return fs.statSync(file).size; } catch { return 0; } };

// Wait until the cut0 launchd started has this data folder and answers on its port. Returns
// { ok: true }, or { ok: false, why } as soon as it is plain that it will not.
async function cameUp({ load, uid, probe, holder, everyMs, startMs, waitsMs, quietMs, sayMs = SAY_MS, say, stopped = () => false }, { dataDir, port, from }) {
  const log = path.join(dataDir, LOG_NAME);
  const t0 = Date.now();
  let seen = t0;
  let told = t0;
  // How far it is (start-progress.mjs), and when that last changed: one that goes on is waited for.
  let doing = null;
  let moved = t0;
  for (;;) {
    const [l, who] = [await loadedState(load, uid), await holder(dataDir).catch(() => null)];
    const its = !!who && (l.pid ? who.pid === l.pid : who.service === true);
    const said = lastSaid(log, from);
    if (its && who.state === 'up' && who.port === port && (await probe(port))?.state === 'cut0') return { ok: true, pid: who.pid };
    if (said?.what === 'not') return { ok: false, why: said.why };
    if (stopped()) return { ok: false, why: 'the install was stopped before cut0 was up.' };
    if (who && !its && !soonOver(who)) return { ok: false, why: inUseLine({ ...who, dir: dataDir }) };
    const now = Date.now();
    if (its) seen = now;
    if (said?.what === 'waits' && now - t0 >= waitsMs) return { ok: false, why: said.why };
    if (its && who.doing && who.doing !== doing) { doing = who.doing; moved = now; }
    if (now - moved >= startMs) return { ok: false, why: `it did not answer on port ${port} within ${Math.round(startMs / 60000)} minutes.` };
    if (said?.what !== 'waits' && now - seen >= quietMs) {
      // The last line it wrote before a trace, when it ended without a word of its own.
      const last = readEnd(log, from).split('\n').map((x) => x.trim()).filter((x) => x && !/^(at |\^|Node\.js v|node:|file:|throw )/.test(x)).pop();
      return { ok: false, why: `${l.running ? `it did not answer on port ${port}` : 'it ended before it was up'}${last ? `. The last line of its log: ${last.replace(/#code=\S+/g, '#code=...').slice(0, 300)}` : ', and its log says nothing'}` };
    }
    if (its && now - told >= sayMs && (told === t0 || doing)) { say(`${told === t0 ? 'cut0 has started and reads its whole log first. This waits for it. ' : ''}${doing ?? ''}`.trim()); told = now; }
    await sleep(everyMs);
  }
}

const stopStep = (p) => `${p && p !== 4756 ? `CUT0_PORT=${p} ` : ''}zsh scripts/dev.zsh stop`;

// Install: write the agent file and have launchd start cut0 from it.
//   agentsDir, load, uid   where the file goes, the program that loads it (args) => {code, stdout,
//                          stderr}, and the user launchd loads it for
//   dataDir, port, serveArgs, lines   as planInstall gives them
//   checks                 ({dataDir, port, keyDir}) => the doctor's answer for what stops a start
//   probe                  (port) => {state: 'free' | 'cut0' | 'other'}
//   holder                 (dataDir) => the cut0 that has the data folder (folder-lock.mjs), or null
//   stopped                () => whether the person asked to stop the install meanwhile
// It refuses (code 2, nothing changed) a file there that cut0 did not write, options the daemon would
// not start with, a start the doctor says cannot work, a data folder another cut0 has, and a port
// that is taken. When the new one does not come up it puts back what was there (code 1).
// It holds the data folder itself (hold, folder-lock's holdFolder) from before it stops or writes
// anything until launchd starts the new one, so no other cut0 and no other install gets in between.
export async function install(o = {}) {
  let held = null;
  const letGoData = () => { held?.release(); held = null; };
  const holdData = async () => { held ??= await (o.hold ?? holdFolder)(path.resolve(o.dataDir), { what: 'cut0 service install' }); };
  try { return await installing(o, { holdData, letGoData }); } finally { letGoData(); }
}

async function installing(o, { holdData, letGoData }) {
  needs(o, ['agentsDir', 'load', 'uid', 'dataDir', 'port', 'checks', 'probe']);
  const { load, uid, port, probe, holder = folderHolder, say = () => {} } = o;
  const { letGoMs = LET_GO_MS, startMs = START_MS, waitsMs = WAITS_MS, quietMs = QUIET_MS, sayMs = SAY_MS, everyMs = 250 } = o;
  const node = await lastingNode(o.node ?? process.execPath);
  const cli = o.cli ?? CLI;
  const agentsDir = path.resolve(o.agentsDir);
  const dataDir = path.resolve(o.dataDir);
  const serveArgs = o.serveArgs ?? [];
  const wrong = await optionProblem({ dataDir, port, serveArgs: [node, cli, agentsDir].some((s) => /[\u0000-\u001f]/.test(s)) ? ['\n'] : serveArgs });
  if (wrong) return refuse(wrong, 'Nothing was installed or changed.');

  const was = await agentState(agentsDir);
  if (was.there && !was.ours) {
    return refuse(`There is already a file at ${was.file} that cut0 did not write, so cut0 leaves it alone and installed nothing.`, 'Move that file away yourself, then run the install again.');
  }
  const before = await loadedState(load, uid);
  if (!before.asked) return refuse('launchd could not be asked what it has loaded, so nothing was installed.', 'Run the install again in a moment.');
  const old = was.ours ? readAgent(was.text) : null;

  const { options } = optionsOf(serveArgs);
  const doctor = await o.checks({ dataDir, port, keyDir: options.keys });
  const stops = (doctor?.checks ?? []).filter((c) => c.required && c.state === 'missing' && c.id !== 'port');
  if (stops.length) {
    return refuse('cut0 cannot start yet, so nothing was installed.', ...stops.flatMap((c) => [`  ${c.name}: ${c.line}`, ...(c.fix ? [`    Fix: ${c.fix}`] : [])]));
  }
  // Its own cut0, the one launchd runs now, is stopped below; any other one stays in the way.
  let who = await holder(dataDir);
  if (!who && await fsp.stat(dataDir).then((s) => s.isDirectory(), () => false)) try { await holdData(); } catch (e) { if (e?.name !== 'InUse') throw e; who = e.who; }
  const mine = (w) => before.loaded && !!w && (w.pid ? w.pid === before.pid : w.service === true);
  if (who && !mine(who)) {
    return refuse(`${inUseLine({ ...who, dir: dataDir }).replace(/ Nothing was changed\.$/, '')} Only one can at a time, so nothing was installed.`,
      soonOver(who) ? 'Run the install again in a moment.' : `${who.service ? 'Stop it' : 'It was started by hand. Stop it'}${who.port ? ` (${stopStep(who.port)})` : who.pid ? ` (kill ${who.pid})` : ''}, then run the install again.`);
  }
  const on = (await probe(port))?.state;
  if (on !== 'free' && !(before.running && old?.port === port)) {
    return refuse(on === 'cut0' ? `A cut0 with another data folder is answering on port ${port}, so nothing was installed.` : `Another program is answering on port ${port}, so nothing was installed.`,
      `${on === 'cut0' ? `Stop it (${stopStep(port)})` : 'Stop that program'}, or install with another port: --port <number>.`);
  }

  const vars = was.ours ? readVars(was.text) : {};
  const env = { ...Object.fromEntries(ENV_KEPT.filter((k) => vars[k]).map((k) => [k, vars[k]])), ...Object.fromEntries(Object.entries(o.env ?? {}).filter(([, v]) => typeof v === 'string' && v.trim())) };
  const kept = [];
  for (const dir of String(vars.PATH ?? '').split(':').filter((p) => p.startsWith('/'))) try { if ((await fsp.stat(dir)).isDirectory()) kept.push(dir); } catch { /* gone since */ }
  const pathVar = o.pathVar ?? await servicePath({ node, agent: options.agent ?? null, before: kept, ...(o.which ? { which: o.which } : {}), ...(o.env?.PATH ? { shellPath: o.env.PATH } : {}) });
  const text = agentText({ node, cli, repo: o.repo ?? REPO, port, dataDir, serveArgs, pathVar, env });
  const look = { load, uid, probe, holder, everyMs, startMs, waitsMs, quietMs, sayMs, say };

  const write = async (what) => {
    const tmp = `${was.file}.part-${process.pid}`;
    try {
      await fsp.mkdir(agentsDir, { recursive: true });
      await fsp.writeFile(tmp, what, { mode: 0o644, flag: 'wx' });
      await fsp.chmod(tmp, 0o644);
      await fsp.rename(tmp, was.file);
    } catch (e) { await fsp.rm(tmp, { force: true }).catch(() => {}); throw e; }
  };
  const start = async (a, more = {}) => {
    const from = sizeOf(path.join(a.dataDir, LOG_NAME));
    letGoData();
    const r = await load(['bootstrap', `gui/${uid}`, was.file]);
    if (r?.code === 0) return cameUp({ ...look, ...more }, { ...a, from });
    const why = firstLine(r) || (r?.timedOut ? 'it did not answer in time' : r?.missing ? 'the program that loads it was not found' : 'it gave no reason');
    return { ok: false, why: `launchd did not load it: ${why}. If cut0 is turned off in System Settings > General > Login Items & Extensions, turn it on there.` };
  };
  // What was there before is put back as it was, and started again when it ran.
  const back = async (why) => {
    const lines = [`The new cut0 did not come up, so it was not installed: ${why}`, ...(madeData ? [`The data folder ${dataDir} was made, and stays.`] : [])];
    const end = (...more) => ({ code: 1, lines: [...lines, ...more], file: was.file, installed: was.ours });
    if (!(await letGo(load, uid, letGoMs, everyMs))) return end(`launchd has not let it go. To do that yourself: launchctl bootout ${target(uid)}. Then run the install again.`);
    try { if (was.ours) await write(was.text); else await fsp.rm(was.file, { force: true }); } catch (e) { return end(`${was.file} could not be put back as it was: ${e.message}.`); }
    if (!was.ours) return end('Nothing is installed now: the file was taken away again.');
    if (!before.loaded) return end(`The earlier file ${was.file} was put back. launchd did not have it loaded before either.`);
    const r = await start({ dataDir: old.dataDir, port: old.port });
    return end(r.ok ? `The earlier service was put back and is answering on http://localhost:${old.port}.` : `The earlier service was put back, and it has not come up either: ${r.why} Its log is ${path.join(old.dataDir, LOG_NAME)}.`);
  };

  let madeData = false;
  // The earlier one is let go first: until then nothing is changed, and two never run at once.
  if (before.loaded && !(await letGo(load, uid, letGoMs, everyMs))) {
    return { code: 1, lines: ['launchd was asked to stop the cut0 it had started and has not done so yet, so nothing was changed in the file.', 'Run the install again in a minute.'], file: was.file, installed: was.ours };
  }
  try {
    // The data folder as scripts/dev.zsh makes it: launchd needs the log's folder to be there.
    try { await fsp.stat(dataDir); } catch { madeData = true; }
    await fsp.mkdir(dataDir, { recursive: true, mode: 0o700 });
    await fsp.chmod(dataDir, 0o700);
    await holdData();
    await write(text);
  } catch (e) { return back(e?.name === 'InUse' ? inUseLine({ ...e.who, dir: dataDir }).replace(/ Nothing was changed\.$/, '') : `${e.message}.`); }
  const r = await start({ dataDir, port }, o.stopped ? { stopped: o.stopped } : {});
  if (!r.ok) return back(r.why);

  const program = readAgent(text).program;
  const log = path.join(dataDir, LOG_NAME);
  const undo = undoLine(cli, agentsDir, node);
  const left = ENV_LEFT.filter((k) => typeof o.env?.[k] === 'string' && o.env[k].trim());
  const lines = [
    `${was.ours ? 'Wrote again' : 'Wrote'} ${was.file}: a launch agent named ${LABEL}. It is the one file the install wrote.`,
    ...(o.lines ?? []),
    ...(madeData ? [`Made the data folder ${dataDir} (mode 700).`] : []),
    `It runs: ${program.map(quoted).join(' ')}`,
    `Its PATH is ${pathVar}, and its output goes to ${log}.`,
    `launchd started it: it is answering on http://localhost:${port}. It starts at each login, and again if it crashes.`,
    ...(left.length ? [`${left.join(' and ')} ${left.length === 1 ? 'is' : 'are'} set here and not kept in the file: the service starts cut0 without ${left.length === 1 ? 'it' : 'them'}.${left.includes('CUT0_FIREWORKS_KEY') ? ' A Fireworks key goes in fireworks.key in the key folder.' : ''}`] : []),
    `To undo: ${undo}`,
  ];
  return { code: 0, lines, file: was.file, replaced: was.ours, loaded: true, answering: true, made_data: madeData, program, path: pathVar, log, undo };
}

// Uninstall: let go of the agent and remove its file. Only a file cut0 wrote; the data folder,
// the key folder and the log stay as they are.
export async function uninstall(o = {}) {
  needs(o, ['agentsDir', 'load', 'uid']);
  const agentsDir = path.resolve(o.agentsDir);
  const { letGoMs = LET_GO_MS, everyMs = 250 } = o;
  const was = await agentState(agentsDir);
  const byHand = `launchctl bootout ${target(o.uid)}`;
  if (!was.there) {
    const { loaded } = await loadedState(o.load, o.uid);
    return {
      code: 0, removed: false,
      lines: [`cut0 is not installed as a service: there is no ${was.file}. Nothing was changed.`,
        ...(loaded ? [`launchd still holds an agent named ${LABEL} from before, until you log out. To let it go now: ${byHand}`] : [])],
    };
  }
  if (!was.ours) return refuse(`cut0 did not write ${was.file}, so it is left as it is. Nothing was changed.`);
  const before = await loadedState(o.load, o.uid);
  const gone = before.asked && (!before.loaded || await letGo(o.load, o.uid, letGoMs, everyMs));
  try { await fsp.unlink(was.file); } catch (e) {
    return { code: 1, lines: [`${was.file} could not be removed: ${e.message}.`], removed: false };
  }
  return {
    code: gone ? 0 : 1,
    lines: [
      `Removed ${was.file}. cut0 no longer starts at login.`,
      !before.asked ? `launchd could not be asked whether it holds it. If cut0 still runs, let it go: ${byHand}` : !before.loaded ? 'launchd did not have it loaded.' : gone ? 'launchd let it go, so the cut0 it had started has stopped.'
        : `launchd has not let the cut0 it had started go: it runs until you log out. To stop it now: ${byHand}`,
      'The data folder, the key folder and the log are as they were.',
    ],
    removed: true, file: was.file, unloaded: before.loaded && gone,
  };
}

// Status: is the file there, has launchd loaded it, and does its cut0 answer, or why not.
//   probe  (port) => {state: 'free' | 'cut0' | 'other'}; port and dataDir are used when no file names them
//   loader the program that loads the file, when it is not launchctl: for the command that is printed
export async function status(o = {}) {
  needs(o, ['agentsDir', 'load', 'uid', 'probe']);
  const { holder = folderHolder } = o;
  const agentsDir = path.resolve(o.agentsDir);
  const was = await agentState(agentsDir);
  const agent = was.ours ? readAgent(was.text) : null;
  const port = agent?.port ?? o.port ?? null;
  const launchd = was.ours ? await loadedState(o.load, o.uid) : { asked: true, loaded: false, running: false, pid: null };
  const gone = was.ours ? await agentGone(was.text) : null;
  const on = port ? (await o.probe(port))?.state ?? null : null;
  const dataDir = agent?.dataDir ?? o.dataDir ?? null;
  const who = dataDir ? await holder(dataDir).catch(() => null) : null;
  // Whose cut0 has the data folder: launchd's, when that could be asked, or one started by hand.
  const its = !!who && launchd.loaded && (launchd.pid && who.pid ? who.pid === launchd.pid : who.service === true);
  const log = agent ? path.join(agent.dataDir, LOG_NAME) : null;
  const said = log ? lastSaid(log) : null;
  const again = was.ours ? installCommand(was.text, { agentsDir, loader: o.loader ?? null }) : null;
  let reason = null;
  const lines = [];
  if (was.ours) {
    lines.push(`Installed: ${was.file} starts cut0 at login, on port ${port}, with the data folder ${agent.dataDir} and its log in ${log}.`);
    if (!launchd.asked) lines.push('launchd could not be asked whether it has it loaded.');
    else if (!launchd.loaded) lines.push('launchd has not loaded it.');
    else if (launchd.running) lines.push(`launchd has it loaded and running${launchd.pid ? ` (process ${launchd.pid})` : ''}.`);
    if (gone) {
      reason = `${gone}, which it starts cut0 with, is no longer there`;
      lines.push(`${reason}.`);
    } else if (launchd.running && said?.what === 'waits') {
      reason = said.why;
      lines.push(`It waits to start: ${reason}`);
    } else if (launchd.loaded && !launchd.running) {
      reason = said?.what === 'not' ? said.why : said?.what === 'stopped' ? 'it was stopped' : 'it ended without saying why';
      lines.push(said?.what === 'not' ? `launchd has it loaded, and it did not start: ${reason} It is not tried again until your next login.`
        : said?.what === 'stopped' ? 'launchd has it loaded, and it was stopped. It stays stopped until your next login.'
          : `launchd has it loaded, and it ended without saying why. launchd starts it again within ${AGAIN_S} seconds; ${log} may say more.`);
    }
    if (gone || (launchd.asked && !launchd.running)) lines.push(`To ${gone ? 'put it right, from where cut0 is now' : 'start it now'}: ${again}`);
  } else if (was.there) {
    lines.push(`Not installed by cut0: there is a file at ${was.file} that cut0 did not write, and cut0 leaves it alone.`);
  } else {
    lines.push('Not installed: cut0 does not start at login. To install: node bin/cut0.mjs service install');
  }
  if (port) {
    const n = who?.pid ? ` (process ${who.pid})` : '';
    if (who?.what) lines.push(`${who.what} is at work on the data folder${n}.`);
    else if (who && !its && launchd.asked) lines.push(`cut0 is ${who.state === 'starting' ? 'starting' : `answering${who.port ? ` on port ${who.port}` : ''}`}, started by hand${n}.${was.ours ? ' The service cannot start while that one has the data folder.' : ''}`);
    else if (on === 'cut0') lines.push(who ? `cut0 is answering on port ${port}.` : `A cut0 with ${dataDir ? 'another data folder' : 'its own data folder'} is answering on port ${port}${was.ours ? ', so this one cannot start there' : ''}.`);
    else if (on === 'other') lines.push(`Another program is answering on port ${port}, not cut0.`);
    else if (its && who.state === 'starting') lines.push(`cut0 is still starting: it reads its log first. ${who.doing ?? ''}`.trim());
    else lines.push(`Nothing is answering on port ${port}.${was.ours && launchd.loaded && !reason ? ` See ${log} for why.` : ''}`);
  }
  return {
    code: 0, lines, installed: was.ours, file: was.file, foreign: was.there && !was.ours, loaded: launchd.loaded, running: launchd.running, pid: launchd.pid, gone,
    port, data: agent?.dataDir ?? null, answering: on === 'cut0' && !!who, reason,
  };
}
