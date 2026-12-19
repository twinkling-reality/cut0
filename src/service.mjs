//
//   cut0 service install    writes one file, <agents folder>/cut0.daemon.plist, and asks launchd to
//                           load it. The file starts the daemon the way scripts/dev.zsh does: node,
//                           bin/cut0.mjs serve, the port and the data folder, all as absolute paths,
//   cut0 service uninstall  asks launchd to let it go, waits for that, and removes that file and
//                           nothing else.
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
export const LET_GO_MS = 30000;
export const ANSWER_MS = 10000;

// The options of `cut0 serve` that `cut0 service install` keeps, as serve takes them: folders and
// programs as absolute paths. --accept-log and --verify-full are for one start, so they are refused.
const SERVE_FOLDERS = ['keys', 'board', 'cache', 'backups', 'claude-projects', 'claude-skip', 'separate'];
const SERVE_FOLDER_LISTS = ['footage', 'notes'];
const SERVE_VALUES = ['load-limit', 'qos', 'agent-model', 'max-runs', 'separate-device'];
const SERVE_FLAGS = ['remux-hevc'];
const ONE_START = ['accept-log', 'verify-full', 'new'];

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

// The node the agent runs. Homebrew keeps each version in a folder of its own and removes it at an
// upgrade, so a node in <prefix>/Cellar/<formula>/<version> is named by the link Homebrew keeps
// pointed at the installed one, <prefix>/opt/<formula>. Any other node is named as it is.
export async function lastingNode(node = process.execPath) {
  const m = /^(.*)\/Cellar\/([^/]+)\/[^/]+\/bin\/node$/.exec(node);
  if (!m) return node;
  const link = path.join(m[1], 'opt', m[2], 'bin', 'node');
  try { return (await fsp.realpath(link)) === (await fsp.realpath(node)) ? link : node; } catch { return node; }
}

export async function servicePath({ node = process.execPath, which = (name) => whichOn(name) } = {}) {
  const dirs = [path.dirname(node)];
  for (const name of TOOLS) {
    const found = await which(name);
    if (found) dirs.push(path.dirname(found));
  }
  return [...new Set([...dirs, ...SYSTEM_PATH])].join(':');
}

// The agent file. Every string is a path, a number or one of serve's own words.
export function agentText({ node = process.execPath, cli = CLI, repo = REPO, port, dataDir, serveArgs = [], pathVar, env = {} }) {
  const program = [node, cli, 'serve', '--port', String(port), '--data', dataDir, ...serveArgs];
  const vars = { PATH: pathVar, ...Object.fromEntries(ENV_KEPT.filter((k) => typeof env[k] === 'string' && env[k].trim()).map((k) => [k, env[k].trim()])) };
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
    '  <true/>',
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

//   agentsDir, load, uid   where the file goes, the program that loads it (args) => {code, stdout,
//                          stderr}, and the user launchd loads it for
//   probe                  (port) => {state: 'free' | 'cut0' | 'other'}
export async function install(o = {}) {
  needs(o, ['agentsDir', 'load', 'uid', 'dataDir', 'port', 'checks', 'probe']);
  const { load, uid, port } = o;
  const { letGoMs = LET_GO_MS, answerMs = ANSWER_MS, everyMs = 250 } = o;
  const node = await lastingNode(o.node ?? process.execPath);
  const cli = o.cli ?? CLI;
  const agentsDir = path.resolve(o.agentsDir);
  const dataDir = path.resolve(o.dataDir);
  const serveArgs = o.serveArgs ?? [];
  const strings = [node, cli, dataDir, agentsDir, ...serveArgs];
  if (!Number.isInteger(port) || port < 1 || port > 65535) return refuse(`--port ${port} is not a port: give a number from 1 to 65535.`);
  if (strings.some((s) => /[\u0000-\u001f]/.test(String(s)))) return refuse('A path or option holds a line break or another control character. Name it without one.');

  const was = await agentState(agentsDir);
  if (was.there && !was.ours) {
    return refuse(`There is already a file at ${was.file} that cut0 did not write, so cut0 leaves it alone and installed nothing.`, 'Move that file away yourself, then run the install again.');
  }
  const before = await loadedState(load, uid);

  const doctor = await o.checks();
  const stops = (doctor?.checks ?? []).filter((c) => c.required && c.state === 'missing' && c.id !== 'port');
  if (stops.length) {
    return refuse('cut0 cannot start yet, so nothing was installed: launchd would start it again and again.', ...stops.flatMap((c) => [`  ${c.name}: ${c.line}`, ...(c.fix ? [`    Fix: ${c.fix}`] : [])]));
  }
  const found = (doctor?.checks ?? []).find((c) => c.id === 'port')?.found ?? null;
  if (found === 'other') return refuse(`Another program is answering on port ${port}, so nothing was installed.`, 'Stop that program, or install with another port: --port <number>.');
  if (found === 'cut0' && !before.loaded) {
    return refuse(`cut0 is already running on port ${port}, started by hand, so nothing was installed: the two would fight over the port.`, 'Stop it (zsh scripts/dev.zsh stop), then run the install again.');
  }

  const pathVar = o.pathVar ?? await servicePath({ node, ...(o.which ? { which: o.which } : {}) });
  const text = agentText({ node, cli, repo: o.repo ?? REPO, port, dataDir, serveArgs, pathVar, env: o.env ?? {} });
  let madeData = false;
  try { await fsp.stat(dataDir); } catch { madeData = true; }
  const tmp = `${was.file}.part-${process.pid}`;
  try {
    // The data folder as scripts/dev.zsh makes it: launchd needs the log's folder to be there.
    await fsp.mkdir(dataDir, { recursive: true, mode: 0o700 });
    await fsp.chmod(dataDir, 0o700);
    await fsp.mkdir(agentsDir, { recursive: true });
    await fsp.writeFile(tmp, text, { mode: 0o644, flag: 'wx' });
    await fsp.chmod(tmp, 0o644);
    await fsp.rename(tmp, was.file);
  } catch (e) {
    await fsp.rm(tmp, { force: true }).catch(() => {});
    return { code: 1, lines: [`The agent file could not be written at ${was.file}: ${e.message}. Nothing was installed.`] };
  }
  const undo = undoLine(cli, agentsDir, node);
  if (before.loaded && !(await letGo(load, uid, letGoMs, everyMs))) {
    return { code: 1, lines: [`Wrote again ${was.file}, but launchd has not let the cut0 it had started go, so it still runs the old way. Run the install again in a minute.`, `To undo: ${undo}`], file: was.file, replaced: true, loaded: true };
  }
  const loadedNow = await load(['bootstrap', `gui/${uid}`, was.file]);
  const ok = loadedNow?.code === 0;
  const program = readAgent(text).program;
  const log = path.join(dataDir, LOG_NAME);
  let answering = false;
  for (const until = Date.now() + answerMs; ok && !answering;) {
    answering = (await o.probe(port))?.state === 'cut0';
    if (answering || Date.now() >= until) break;
    await sleep(everyMs);
  }
  const left = ENV_LEFT.filter((k) => typeof o.env?.[k] === 'string' && o.env[k].trim());
  const lines = [
    `${was.ours ? 'Wrote again' : 'Wrote'} ${was.file}: a launch agent named ${LABEL}. It is the one file the install wrote.`,
    ...(madeData ? [`Made the data folder ${dataDir} (mode 700).`] : []),
    `It runs: ${program.map(quoted).join(' ')}`,
    `Its PATH is ${pathVar}, and its output goes to ${log}.`,
    ok ? `launchd loaded it: cut0 starts now, at each login, and again if it stops. ${answering ? `It is answering on http://localhost:${port}.` : `It has not answered on port ${port} yet: see that log, or run cut0 service status in a minute.`}`
      : `launchd did not load it${firstLine(loadedNow) ? ` (${firstLine(loadedNow)})` : loadedNow?.timedOut ? ' (it did not answer in time)' : loadedNow?.missing ? ' (the program that loads it was not found)' : ''}. The file is in place and loads at your next login.`,
    ...(left.length ? [`${left.join(' and ')} ${left.length === 1 ? 'is' : 'are'} set here and not kept in the file: the service starts cut0 without ${left.length === 1 ? 'it' : 'them'}.${left.includes('CUT0_FIREWORKS_KEY') ? ' A Fireworks key goes in fireworks.key in the key folder.' : ''}`] : []),
    `To undo: ${undo}`,
  ];
  return { code: ok ? 0 : 1, lines, file: was.file, replaced: was.ours, loaded: ok, answering, made_data: madeData, program, path: pathVar, log, undo };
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

export async function status(o = {}) {
  needs(o, ['agentsDir', 'load', 'uid', 'probe']);
  const agentsDir = path.resolve(o.agentsDir);
  const was = await agentState(agentsDir);
  const agent = was.ours ? readAgent(was.text) : null;
  const port = agent?.port ?? o.port ?? null;
  const launchd = was.ours ? await loadedState(o.load, o.uid) : { asked: true, loaded: false, running: false, pid: null };
  const gone = was.ours ? await agentGone(was.text) : null;
  const answer = port ? (await o.probe(port))?.state ?? null : null;
  const lines = [];
  if (was.ours) {
    lines.push(`Installed: ${was.file} starts cut0 at login, on port ${port}, with the data folder ${agent.dataDir} and its log in ${path.join(agent.dataDir, LOG_NAME)}.`);
    lines.push(!launchd.asked ? 'launchd could not be asked whether it has it loaded.' : launchd.loaded ? (launchd.running ? `launchd has it loaded and running${launchd.pid ? ` (process ${launchd.pid})` : ''}.` : 'launchd has it loaded; it is not running at this moment and is started again within seconds.')
      : 'launchd has not loaded it: it loads at your next login, or now when you run the install again.');
    if (gone) lines.push(`${gone}, which it starts cut0 with, is no longer there. Run the install again, with the options you gave it, from where cut0 is now.`);
  } else if (was.there) {
    lines.push(`Not installed by cut0: there is a file at ${was.file} that cut0 did not write, and cut0 leaves it alone.`);
  } else {
    lines.push('Not installed: cut0 does not start at login. To install: node bin/cut0.mjs service install');
  }
  if (port) {
    lines.push(answer === 'cut0' ? `cut0 is answering on port ${port}${was.ours && launchd.loaded ? '' : ', started by hand'}.`
      : answer === 'other' ? `Another program is answering on port ${port}, not cut0.`
        : `Nothing is answering on port ${port}.${was.ours && launchd.loaded ? ` See ${path.join(agent.dataDir, LOG_NAME)} for why.` : ''}`);
  }
  return {
    code: 0, lines, installed: was.ours, file: was.file, foreign: was.there && !was.ours, loaded: launchd.loaded, running: launchd.running, pid: launchd.pid, gone,
    port, data: agent?.dataDir ?? null, answering: answer === 'cut0',
  };
}
