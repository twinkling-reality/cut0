// The lines of a connected chat that run cut0's own file: the command its hooks run, and the two the
// owner pastes to put them in a project's settings and take them out. Whole paths, since the program a
// chat runs in may know no PATH; a path with a space in it is quoted for a terminal.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CLONE, defaultKeyDir, realOf } from '../key-folder.mjs';
import { gateFolder } from '../heavy/limits.mjs';

const CUT0 = fs.realpathSync(fileURLToPath(new URL('../../bin/cut0.mjs', import.meta.url)));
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
// A person reads and pastes these: the key folder cut0 finds by itself is left out.
const keys = (keyDir) => (keyDir === defaultKeyDir(realOf(path.resolve(CLONE, '..', 'cut0-data'))) ? [] : ['--keys', keyDir]);
export const addLine = (lane, keyDir) => line('hooks', 'add', lane, ...keys(keyDir));
export const removeLine = (lane, keyDir) => line('hooks', 'remove', lane, ...keys(keyDir));
// What stands before a heavy command, so that it keeps to the limits of this Mac (heavy/run.mjs). An
// agent types it again and again: the key folder is named only where `cut0 run` would not find its place.
export const runLine = (keyDir) => line('run', ...(gateFolder(keyDir) === gateFolder(null) ? [] : ['--keys', keyDir]));
