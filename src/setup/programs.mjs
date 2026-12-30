// The programs an agent runs in, other than Claude Code: which of them are on this Mac, which one asks,
// and the few lines that connect one to cut0 in one folder: its tools (cut0 mcp, mcp-stdio.mjs), and what
// makes it hear by itself where the program has hooks (program-hooks.mjs). Where it has none, what it has to
// know comes with the answers of the tools it calls, and in the file of instructions it reads by itself.
//
// Each writes in the folder's own settings wherever the program reads any there; Claude Desktop has none for
// a folder, so its one file in the home folder is written. They are written after the person's press alone
// (offers.mjs), which shows the files by name; `cut0 use --show` prints every character first. All of it is
// taken out again as the chat is disconnected, and nothing of the person's own in those files is touched.
//
// Where each keeps what is from its own documentation, read on 23 December 2026:
//   Codex           learn.chatgpt.com/docs/extend/mcp, /docs/hooks
//   Gemini CLI      geminicli.com/docs/tools/mcp-server, /docs/hooks/reference
//   Cursor          docs.grok.com/build/agents-window/mcp, /hooks (where cursor.com/docs leads)
//   Zed             zed.dev/docs/ai/mcp, /docs/worktree-trust, /docs/ai/instructions
//   Antigravity     antigravity.google/docs/cli/mcp, /docs/hooks
//   Claude Desktop  modelcontextprotocol.io/docs/develop/connect-local-servers
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Said } from '../cli-said.mjs';
import { readRegularNoFollow, writeFileAtomic } from '../io-safe.mjs';
import { CUT0, hookLine, nodePath } from '../agent-loop/lines.mjs';
import { foldersOf, keepFolders, readKey } from '../agent-loop/connection.mjs';
import { gapBefore, isEmptyJson, jsonValue, putBlock, putIn, saidOf, tableFree, takeBlock, takeOut, takeTable } from './settings-text.mjs';
import { hookPieces } from './program-hooks.mjs';

const MOST_BYTES = 4 * 1024 * 1024;
const NAME = 'cut0';
const TOML = ['# cut0: these lines are cut0\'s. It takes them out when this chat is disconnected.', '# cut0: end'];
const NOTE = ['<!-- cut0: these lines are cut0\'s. It takes them out when this chat is disconnected. -->', '<!-- cut0: end -->'];
const at = (...names) => path.join(...names);

// The files of instructions Zed looks for, in its order: it reads the first that is there and no other.
const ZED_READS = ['.rules', '.cursorrules', '.windsurfrules', '.clinerules', at('.github', 'copilot-instructions.md'), 'AGENT.md', 'AGENTS.md', 'CLAUDE.md', 'GEMINI.md'];

// env: what the program sets in the commands it runs. run: how its own program is called, up from a command.
// here: what it leaves in a home folder; app: its application. after: what the person still does there.
export const PROGRAMS = Object.freeze({
  codex: {
    name: 'Codex', env: ['CODEX_THREAD_ID', 'CODEX_SANDBOX', 'CODEX_SANDBOX_NETWORK_DISABLED'], run: /(?:^|\/)codex(?:-[a-z0-9_.-]+)?$/, here: ['.codex'], hooks: true,
    after: 'Codex runs lines that are new to it only once the person trusted them: it asks at its next start, or they type /hooks there.',
  },
  gemini: {
    name: 'Gemini CLI', env: ['GEMINI_CLI'], run: /(?:^|\/)gemini$/, here: [at('.gemini', 'settings.json'), at('.gemini', 'tmp')], hooks: true,
    after: 'Gemini CLI reads them at its next start.',
  },
  cursor: {
    name: 'Cursor', env: ['CURSOR_AGENT'], run: /\/Cursor\.app\/|(?:^|\/)cursor-agent$/, here: ['.cursor'], app: 'Cursor.app', hooks: true,
    after: 'Cursor may ask the person once whether it may use cut0 in this folder.',
  },
  zed: {
    name: 'Zed', env: [], run: /\/Zed(?: Preview)?\.app\/|(?:^|\/)zed(?:-editor)?$/, here: [at('.config', 'zed')], app: 'Zed.app', hooks: false,
    after: 'Zed starts it once the person trusted this folder there.',
  },
  antigravity: {
    name: 'Antigravity', env: ['ANTIGRAVITY_AGENT'], run: /\/Antigravity[^/]*\.app\/|(?:^|\/)agy$/, here: [at('.gemini', 'config'), at('.gemini', 'antigravity'), at('.gemini', 'antigravity-cli')], app: 'Antigravity.app', hooks: true,
    after: 'Antigravity reads them once the person trusted this folder there, from its next conversation on.',
  },
  'claude-desktop': {
    name: 'Claude Desktop', env: [], run: null, here: [at('Library', 'Application Support', 'Claude')], app: 'Claude.app', hooks: false, home: true,
    after: 'Claude Desktop reads it as it starts: the person quits it and opens it again.',
  },
});
export const isProgram = (id) => typeof id === 'string' && Object.hasOwn(PROGRAMS, id);
export const programName = (id) => (isProgram(id) ? PROGRAMS[id].name : null);

// ---------- on this Mac, and which one asks ----------

const there = (p) => fs.statSync(p, { throwIfNoEntry: false }) !== undefined;
// The programs that are on this Mac, by what each leaves there. Nothing of theirs is read.
export function foundHere({ home = os.homedir(), apps = ['/Applications', path.join(home, 'Applications')] } = {}) {
  return Object.keys(PROGRAMS).filter((id) => PROGRAMS[id].here.some((x) => there(path.join(home, x))) || (PROGRAMS[id].app && apps.some((d) => there(path.join(d, PROGRAMS[id].app)))));
}

// The programs over a process, the nearest first, by the name each was started with.
export async function above(pid = process.ppid) {
  const ps = (what, p) => new Promise((resolve) => { execFile('/bin/ps', ['-ww', '-o', what, '-p', String(p)], { timeout: 3000 }, (e, out) => resolve(e ? '' : String(out).trim())); });
  const names = [];
  for (let p = pid, n = 0; p > 1 && n < 40; n++) {
    const m = /^(\d+)\s+(.+)$/.exec(await ps('ppid=,comm=', p));
    if (!m) break;
    // A program written for Node goes by the name of its file.
    names.push(/^(?:node|bun|deno)$/.test(path.basename(m[2])) ? (await ps('args=', p)).split(/\s+/).slice(1).find((x) => !x.startsWith('-')) ?? m[2] : m[2]);
    p = Number(m[1]);
  }
  return names;
}
// Which program a command was started from: 'claude-code', one of PROGRAMS, or null when that cannot be told.
// By what the program sets for the commands it runs; where that says none or, one having started the other,
// two, by the nearest over it. CUT0_PROGRAM: what to take it for where its program says nothing.
export async function whoAsks({ env = process.env, up = above } = {}) {
  const claude = env.CLAUDECODE === '1' || !!env.CLAUDE_CODE_ENTRYPOINT;
  const says = [...(claude ? ['claude-code'] : []), ...Object.keys(PROGRAMS).filter((id) => PROGRAMS[id].env.some((k) => env[k]))];
  if (says.length === 1) return says[0];
  if (!says.length && env.CUT0_PROGRAM) return isProgram(env.CUT0_PROGRAM) ? env.CUT0_PROGRAM : null;
  for (const name of await up().catch(() => [])) {
    if (path.basename(name) === 'claude') return says.includes('claude-code') ? 'claude-code' : null;
    const id = Object.keys(PROGRAMS).find((k) => PROGRAMS[k].run?.test(name));
    if (id && (!says.length || says.includes(id))) return id;
  }
  return null;
}

// ---------- what is written ----------

const serverOf = (lane, keyDir) => ({ command: nodePath(), args: [CUT0, 'mcp', '--lane', lane, '--keys', keyDir] });
// Whether an entry is cut0's own, for a chat or for any.
const isServer = (v, lane = null) => Array.isArray(v?.args) && v.args.some((x) => typeof x === 'string' && x.endsWith('cut0.mjs')) && v.args.includes('mcp') && (lane === null || v.args.includes(lane));
const isHook = (v, lane = null) => { const m = typeof v?.command === 'string' ? /[\\/]cut0\.mjs'?"? hook ([A-Za-z0-9:._-]+)(?= |$)/.exec(v.command) : null; return !!m && (lane === null || m[1] === lane); };
// The commands in an entry of a program's hooks, each with the way down to it.
const hooksIn = (v, down = []) => (!v || typeof v !== 'object' ? [] : typeof v.command === 'string' ? [{ down, v }] : Object.entries(v).flatMap(([k, x]) => hooksIn(x, [...down, k])));
// An entry is cut0's where nothing in it is anybody else's.
const ours = (v, lane = null) => isServer(v, lane) || (hooksIn(v).length > 0 && hooksIn(v).every((h) => isHook(h.v, lane)));
// Whether a text still runs cut0 for a chat, in whatever way it is written there.
const runsFor = (text, lane) => /cut0\.mjs/.test(text) && [...text.matchAll(/(?: hook |--lane["',\s]+)([A-Za-z0-9:._-]+)/g)].some((m) => m[1] === lane);

const instructions = ({ lane, keyDir, project, end }) => [
  '## The film in this folder',
  '',
  `cut0 keeps what the person decided about it. Before you work on the film, call cut0's tool \`brief\` with {"project":"${project}"}.`,
  'The answers of its tools end with what they picked, refused and wrote since: that comes first.',
  'Save each version of a part in this folder as `<part>-v1.json`, `<part>-v2.json`. What they tell you here about a shot or a cut, keep with `relay` in the same turn.',
  `As you end a turn in which you made a version, run: \`${end(lane, keyDir)}\``,
].join('\n');
// Whether a line is one of those, for whichever chat and film: what the person wrote among them is theirs.
const TOLD = instructions({ lane: '\0', keyDir: '\0', project: '\0', end: () => '\0' }).split('\n').map((l) => l.split('\0'));
const isTold = (line) => TOLD.some((t) => (t.length === 1 ? line === t[0] : line.startsWith(t[0]) && line.endsWith(t.at(-1))));
const SERVER = ['mcp_servers', NAME];

// The pieces of a program in a folder: { file, json: [{ path, key?, value }] } or { file, block, marks, table? }.
function piecesOf(id, { folder, home, lane, keyDir, project, end }) {
  const server = serverOf(lane, keyDir);
  const line = `${hookLine(lane, keyDir)} --as ${id}`;
  const json = (file, put) => ({ file, json: put });
  const tools = (name, value = server) => ({ path: [name], key: NAME, value });
  switch (id) {
    case 'codex': return [
      // A question may wait for a cut0 that is starting (mcp-stdio.mjs), longer than Codex waits by itself.
      { file: at(folder, '.codex', 'config.toml'), marks: TOML, block: `[mcp_servers.${NAME}]\ncommand = ${JSON.stringify(server.command)}\nargs = [${server.args.map((x) => JSON.stringify(x)).join(', ')}]\ntool_timeout_sec = 120`, table: SERVER },
      json(at(folder, '.codex', 'hooks.json'), hookPieces(id, line)),
    ];
    case 'gemini': return [json(at(folder, '.gemini', 'settings.json'), [tools('mcpServers'), ...hookPieces(id, line)])];
    case 'cursor': return [json(at(folder, '.cursor', 'mcp.json'), [tools('mcpServers', { type: 'stdio', ...server })]), json(at(folder, '.cursor', 'hooks.json'), hookPieces(id, line))];
    case 'zed': return [
      json(at(folder, '.zed', 'settings.json'), [tools('context_servers', { ...server, env: {} })]),
      { file: at(folder, ZED_READS.find((f) => there(at(folder, f))) ?? 'AGENTS.md'), marks: NOTE, block: instructions({ lane, keyDir, project, end }) },
    ];
    case 'antigravity': return [json(at(folder, '.agents', 'mcp_config.json'), [tools('mcpServers')]), json(at(folder, '.agents', 'hooks.json'), hookPieces(id, line))];
    case 'claude-desktop': return [json(at(home, 'Library', 'Application Support', 'Claude', 'claude_desktop_config.json'), [tools('mcpServers')])];
    default: throw new Said(`cut0 does not know the program ${id}.`);
  }
}

// ---------- reading, writing and taking out ----------

// A file as it is, or a plain line why cut0 does not write it: said before anybody is asked, so that nobody says yes to
// what cannot be done. One that is read only was made so by somebody, and one that is not UTF-8 would not come back as it was.
const UTF8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
const mayWrite = (p) => { try { fs.accessSync(p, fs.constants.W_OK); return true; } catch { return false; } };
function look(file) {
  const dir = path.dirname(file);
  const d = fs.lstatSync(dir, { throwIfNoEntry: false });
  if (d && !d.isDirectory()) throw new Said(`${dir} is ${d.isSymbolicLink() ? 'a link' : 'not a folder'}, so cut0 writes nothing there.`);
  const f = fs.lstatSync(file, { throwIfNoEntry: false });
  if (f && !f.isFile()) throw new Said(`${file} is ${f.isSymbolicLink() ? 'a link' : 'not a file'}, so cut0 does not write it.`);
  let text = null;
  if (f) try { text = UTF8.decode(readRegularNoFollow(file, { maxBytes: MOST_BYTES })); } catch (e) {
    throw new Said(`${file} ${e.code === 'EIO_TOO_LARGE' ? 'is larger than any settings are' : e.code === 'ERR_ENCODING_INVALID_ENCODED_DATA' ? 'is not written in UTF-8' : 'cannot be read'}, so cut0 does not write it.`);
  }
  let up = dir;
  while (!there(up) && up !== path.dirname(up)) up = path.dirname(up);
  for (const p of [f ? file : null, up]) if (p && !mayWrite(p)) throw new Said(`${p} is read only, so cut0 does not write ${p === file ? 'it' : 'there'}.`);
  return { dir: !d, text, mode: f ? f.mode & 0o777 : 0o644 };
}
const taken = (file) => new Said(`${file} has a server called ${NAME} already that cut0 did not put there as it does now, such as one with an address and a key pasted by hand. Take that entry out, then run this again.`);

// A file without cut0's own in it. made: what was made for it, as below.
function cleared(piece, text, { lane = null, made = null } = {}) {
  if (text === null) return { text, took: 0 };
  const another = (s) => { const of = /--lane["',\s]+([A-Za-z0-9:._-]+)/.exec(s)?.[1]; return lane !== null && of !== undefined && of !== lane; };
  if (piece.table) return takeTable(text, piece.table, (s) => /cut0\.mjs/.test(s) && /["']mcp["']/.test(s) && !another(s), piece.marks, made?.gap ?? '');
  if (piece.marks) { const a = text.indexOf(piece.marks[0]); return a >= 0 && another(text.slice(a)) ? { text, took: 0 } : takeBlock(text, piece.marks, made?.gap ?? '', isTold); }
  let out = text;
  let took = 0;
  for (const p of [...piece.json].reverse()) {
    if (p.once) continue;
    // An entry the person added something of their own to stays, without what is cut0's in it.
    for (const [k, v] of Object.entries(p.path.reduce((x, name) => x?.[name], jsonValue(out)) ?? {})) {
      if (ours(v, lane)) continue;
      for (const { down } of hooksIn(v).filter((h) => h.down.length && isHook(h.v, lane))) { const r = takeOut(out, [...p.path, k, ...down.slice(0, -1)], (x) => isHook(x, lane), 1); out = r.text; took += r.took; }
    }
    const r = takeOut(out, p.path, (v) => ours(v, lane), made?.names?.[p.path.join('\0')] ?? 0);
    out = r.text;
    took += r.took;
  }
  return { text: out, took };
}

// What connecting a program in a folder writes, before anything is: a row for each file, { file, name, before,
// after, made }. name: as the person reads it. Nothing is written where it cannot be put in and taken out whole.
export function planProgram(id, { folder, home = os.homedir(), lane, keyDir, project, end, live = () => false }) {
  const made = new Map();
  // A folder that was put aside for a link since, before a Reconnect: its settings would go where that leads.
  if (!PROGRAMS[id].home && fs.lstatSync(folder, { throwIfNoEntry: false })?.isSymbolicLink()) throw new Said(`${folder} is a link, so cut0 writes nothing in it. Connect the folder it leads to.`);
  return piecesOf(id, { folder, home, lane, keyDir, project, end }).map((piece) => {
    const { file } = piece;
    const has = look(file);
    const name = PROGRAMS[id].home ? `~/${path.relative(home, file)}` : path.relative(folder, file);
    try {
      // Lines of a chat that was here before give way; in the one file that holds for every folder only those
      // of a chat that has ended.
      let text = has.text;
      if (!PROGRAMS[id].home) text = cleared(piece, text).text;
      else for (const [, v] of Object.entries(jsonValue(text).mcpServers ?? {})) { const l = isServer(v) ? v.args[v.args.indexOf('--lane') + 1] : null; if (l && (l === lane || !live(l))) text = cleared(piece, text, { lane: l }).text; }
      const row = { file: has.text === null, dir: has.dir, names: {} };
      if (piece.marks) {
        const free = piece.table ? tableFree(text ?? '', piece.table) : 'free';
        if (free === 'taken') throw taken(file);
        if (free === 'other') throw Object.assign(new Error(`its ${piece.table[0]} is something else than cut0 can add to`), { settings: true });
        row.gap = gapBefore(text ?? '');
        text = putBlock(text, piece.marks, piece.block);
      } else for (const p of piece.json) {
        const key = p.path.join('\0');
        if (p.once) { if (jsonValue(text)[p.key] === undefined) { text = putIn(text, p.path, p).text; row.once = p.key; } continue; }
        let into = p;
        // Another film's chat has the name in the file that holds for every folder.
        if (PROGRAMS[id].home && jsonValue(text)[p.path[0]]?.[NAME] !== undefined) into = { ...p, key: `${NAME}-${project}` };
        const r = putIn(text, into.path, into);
        text = r.text;
        row.names[key] = Math.max(row.names[key] ?? 0, r.made);
      }
      made.set(file, row);
      return { file, name, before: has.text, after: text, mode: has.mode, made: row };
    } catch (e) { if (e?.taken) throw taken(file); throw saidOf(e, file); }
  });
}
export const filesOf = (id, o) => piecesOf(id, { ...o, lane: 'chat', end: () => '' }).map(({ file }) => (PROGRAMS[id].home ? `~/${path.relative(o.home ?? os.homedir(), file)}` : path.relative(o.folder, file)));

const same = (file, text) => (look(file).text === text);
function put(file, text, made, mode) {
  if (text === null || (made.file && (made.block ? !text.trim() : isEmptyJson(text)))) {
    fs.rmSync(file, { force: true });
    if (made.dir) try { fs.rmdirSync(path.dirname(file)); } catch { /* something else is in it */ }
    return;
  }
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o755 });
  writeFileAtomic(file, text, { mode });
}
// Written as it was planned: all of it, or none.
export function writeProgram(plan) {
  for (const p of plan) if (!same(p.file, p.before)) throw new Said(`${p.file} was changed meanwhile, so nothing was written. Run this again.`);
  const done = [];
  try { for (const p of plan) { put(p.file, p.after, {}, p.mode); done.push(p); } } catch (e) {
    for (const p of done) if (same(p.file, p.after)) put(p.file, p.before, { dir: p.made.dir }, p.mode);
    throw e;
  }
  return plan.map((p) => ({ file: p.file, made: p.made }));
}
// Every text in the files a program's lines were written in: the words of its settings, or the file where it is no JSON.
export function programLines(wrote) {
  const words = (v) => (typeof v === 'string' ? [v] : v && typeof v === 'object' ? Object.values(v).flatMap(words) : []);
  return wrote.flatMap(({ file }) => {
    const { text } = look(file);
    if (text === null) return [];
    try { return words(jsonValue(text)); } catch { return [text]; }
  });
}
// Taken out of every file it was written in. A file that cannot be read now is left and named: { left: [file] }.
export function takeProgram(id, { folder, home, lane, keyDir, wrote = [] }) {
  const left = [];
  for (const piece of piecesOf(id, { folder, home: home ?? os.homedir(), lane, keyDir, project: '', end: () => '' })) {
    // Zed's instructions stand where they were put, whatever file comes first now.
    const was = wrote.find((w) => w.file === piece.file) ?? (piece.marks ? wrote.find((w) => !w.file.endsWith('.json')) : null);
    if (!was) continue;
    try {
      const has = look(was.file);
      if (has.text === null) continue;
      const r = cleared(piece, has.text, { lane, made: was.made });
      // Lines of its own that are there in another way than it wrote them are the person's to take out.
      if (runsFor(r.text, lane)) left.push(was.file);
      if (!r.took) continue;
      let { text } = r;
      // What a settings file has to say besides, and only for cut0's lines.
      if (was.made?.once && Object.keys(jsonValue(text)).join() === was.made.once) text = takeOut(text, [], (_, key) => key === was.made.once).text;
      put(was.file, text, { ...was.made, block: !!piece.marks }, has.mode);
    } catch (e) { if (!(e instanceof Said || e?.settings)) throw e; left.push(was.file); }
  }
  return { left };
}

// ---------- as a chat is connected, disconnected and connected again ----------

// The lines of a chat put in for its program, and kept with its folder (connection.mjs) so that they can go again.
export function connectProgram(id, { folder, home, lane, keyDir, project, end }) {
  const wrote = writeProgram(planProgram(id, { folder, home, lane, keyDir, project, end, live: (l) => !!readKey(keyDir, l) }));
  keepFolders(keyDir, lane, [...foldersOf(keyDir, lane).filter((f) => f.folder !== folder), { folder, made: null, hooks: PROGRAMS[id].hooks, by: 'use', program: id, project, wrote }]);
}
// A chat was disconnected: its lines go, and what it was connected as stays, so that one press puts them back.
export function withdraw({ lane, keyDir, home }) {
  const left = [];
  const folders = foldersOf(keyDir, lane);
  if (!folders.some((f) => isProgram(f.program) && f.wrote)) return { left };
  const now = folders.map((f) => {
    if (!isProgram(f.program) || !f.wrote) return f;
    const still = takeProgram(f.program, { folder: f.folder, home, lane, keyDir, wrote: f.wrote }).left;
    left.push(...still);
    // Where some are left, cut0 goes on knowing of them (cut0 hooks remove).
    return { ...f, out: true, wrote: still.length ? f.wrote.filter((w) => still.includes(w.file)) : null };
  });
  keepFolders(keyDir, lane, now);
  return { left };
}
export function restore({ lane, keyDir, home, end }) {
  for (const f of foldersOf(keyDir, lane)) if (isProgram(f.program) && (!f.wrote || f.out)) connectProgram(f.program, { folder: f.folder, home, lane, keyDir, project: f.project, end });
}
