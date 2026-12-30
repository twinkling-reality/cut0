// The lines of a connected chat that run cut0's own file: the command its hooks run, and the two the
// owner pastes to put them in a project's settings and take them out. Whole paths, since the program a
// chat runs in may know no PATH; a path with a space in it is quoted for a terminal.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { lastPort, startStep } from '../cli-said.mjs';
import { CLONE, defaultKeyDir, readRecord, realOf } from '../key-folder.mjs';
import { gateFolder } from '../heavy/limits.mjs';
import { usualData } from '../usual-data.mjs';

export const CUT0 = fs.realpathSync(fileURLToPath(new URL('../../bin/cut0.mjs', import.meta.url)));
const quoted = (s) => (/^[A-Za-z0-9_@%+=:,./-]+$/.test(s) ? String(s) : `'${String(s).replace(/'/g, "'\\''")}'`);

// The node that runs this, by the name it goes by where there is one: an update puts another in its
// place under that name, and the file it has now goes.
export function nodePath(env = process.env, run = process.execPath) {
  let real = run;
  try { real = fs.realpathSync(run); } catch { /* as it is */ }
  for (const dir of [...(env.PATH ?? '').split(path.delimiter), '/opt/homebrew/bin', '/usr/local/bin']) {
    const p = path.join(dir, 'node');
    try { if (path.isAbsolute(dir) && fs.realpathSync(p) === real) return p; } catch { /* not there */ }
  }
  return run;
}
const line = (...words) => [nodePath(), CUT0, ...words].map(quoted).join(' ');
// A chat waits for this one, so it names the folder and looks nowhere.
export const hookLine = (lane, keyDir) => line('hook', lane, '--keys', keyDir);
// What an agent runs to read all that is wrong with a version, where a first answer was cut (ask.mjs).
export const checkLine = (version, lane, keyDir) => line('check', version, '--lane', lane, '--keys', keyDir);
// What an agent runs as it ends a turn, where its own program does not do it.
export const endLine = (lane, keyDir) => line('check', '--lane', lane, '--keys', keyDir, '--at', 'end');
// What puts cut0's own program for a chat's tools (mcp-stdio.mjs) in Claude Code's settings for the folder it
// is run in, as words and as a line, and what takes out the entry that is there. There is no key in it.
export const MCP_REMOVE = ['mcp', 'remove', '--scope', 'local', 'cut0'];
export const mcpWords = (lane, keyDir) => ['mcp', 'add', '--transport', 'stdio', '--scope', 'local', 'cut0', '--', nodePath(), CUT0, 'mcp', '--lane', lane, '--keys', keyDir];
export const mcpAdd = (lane, keyDir) => ['claude', ...mcpWords(lane, keyDir)].map(quoted).join(' ');
// A person reads and pastes these: the key folder cut0 finds by itself is left out.
const USUAL = realOf(usualData(CLONE));
const keys = (keyDir) => (!keyDir || keyDir === defaultKeyDir(USUAL) ? [] : ['--keys', keyDir]);
export const addLine = (lane, keyDir) => line('hooks', 'add', lane, ...keys(keyDir));
// What an agent runs to ask the person for a folder (setup/use.mjs), and to use a tool of cut0's from the
// command line, in the folder its chat works in (setup/call.mjs).
export const useLine = (keyDir, ...more) => line('use', ...more, ...keys(keyDir));
// lane: the chat it is for, where another works in the same folder.
export const callLine = (keyDir, lane = null) => line('call', ...(lane ? ['--lane', lane] : []), ...keys(keyDir));
// The same for what it runs as it begins and as it ends a turn: the chat is found by the folder too.
export const newsLine = (keyDir, lane = null) => line('inbox', ...(lane ? ['--lane', lane] : []), ...keys(keyDir));
export const briefLine = (keyDir, lane) => line('brief', '--wait', '--lane', lane, ...keys(keyDir));
export const closeLine = (keyDir, lane = null) => line('check', '--at', 'end', ...(lane ? ['--lane', lane] : []), ...keys(keyDir));
// What `cut0 kit` is, as docs/how-to/make-a-film.md writes it.
export const kitLine = (keyDir) => [line('kit'), '<command>', ...keys(keyDir).map(quoted)].join(' ');
// What begins a film in a folder (kit/begin.mjs), with the person's message to be typed into it.
export const beginLine = (keyDir, folder) => `${line('kit', 'begin', realOf(process.cwd()) === realOf(folder) ? '.' : folder, ...keys(keyDir))} --asked - <<'THEIRS'\n<their message, as they wrote it>\nTHEIRS`;
// What `cut0` stands for in lines that are read together, and one of them with that word in place of it.
export const CUT0_LINE = () => line();
export const shortLine = (l) => l.replace(CUT0_LINE(), 'cut0');
// What prints the one-time link, for the person at a terminal: the last way to sign a browser in.
export const linkLine = (keyDir) => line('board-link', ...keys(keyDir));
// What says how a log that does not hold together is put right, once cut0 is stopped.
export const doctorLine = (data) => line('doctor', ...(realOf(data) === USUAL ? [] : ['--data', data]));
// The one thing a person does in a browser that is not signed in. An agent says it and never does it: it
// signs in as the owner. Where this Mac can show no window, the page itself has the other way.
export const SIGN_IN_LINE = 'If the page asks you to sign in: press Sign in there, then Allow in the window your Mac shows.';
// What starts the cut0 of a key folder, on the port and the data folder it last ran with: into a pipe it
// prints no link, so an agent may run it.
export function startLine(keyDir, { port = lastPort(keyDir ?? ''), data = readRecord(keyDir ?? '')?.data ?? null } = {}) {
  return startStep({ port, data: data && realOf(data) !== USUAL ? data : null }).replace('scripts/dev.zsh', quoted(path.join(CLONE, 'scripts', 'dev.zsh')));
}
export const removeLine = (lane, keyDir) => line('hooks', 'remove', lane, ...keys(keyDir));
// What stands before a heavy command, so that it keeps to the limits of this Mac (heavy/run.mjs). An
// agent types it again and again: the key folder is named only where `cut0 run` would not find its place.
export const runLine = (keyDir) => line('run', ...(gateFolder(keyDir) === gateFolder(null) ? [] : ['--keys', keyDir]));
