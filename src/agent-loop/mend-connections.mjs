// What keeps connected chats connected when cut0 is moved: its data folder to another place, or its program,
// as from a clone to the Mac app. A chat's lines name both by their whole path, and its key lies in the key
// folder, which is a new one after a move. Without this every chat goes quiet at once and nobody is told.
//
// Nothing is connected here that the person did not connect. Keys are taken over only from key folders of this very log
// whose data folder is gone, once each, so that a chat disconnected later stays so. And only lines of cut0's that still
// stand in the folder they were put in, for that same chat, are written again: lines taken out are not put back.
import fs from 'node:fs';
import path from 'node:path';
import { Said } from '../cli-said.mjs';
import { readRegularNoFollow, writeFileAtomic } from '../io-safe.mjs';
import { DB_NAME, KEY_FILE, keyFolders, readKey as readLogKey, readRecord } from '../key-folder.mjs';
import { linesOf } from '../claude-code/hook-settings.mjs';
import { putLines } from '../claude-code/put-lines.mjs';
import { connectProgram, isProgram, programLines } from '../setup/programs.mjs';
import { endLine } from './lines.mjs';
import { foldersOf, keepFolders, keptKeys, listFolders } from './connection.mjs';

const CHAT_FILE = /^[0-9a-f]{24}(?:\.lines)?\.json$/;
const TAKEN = 'taken-from.json';
const isThere = (p) => { try { fs.lstatSync(p); return true; } catch { return false; } };
const isPlain = (p) => { try { return fs.lstatSync(p).isFile(); } catch { return false; } };
const listed = (file) => { try { const v = JSON.parse(readRegularNoFollow(file, { maxBytes: 65536, sameUid: true, encoding: 'utf8' })); return Array.isArray(v) ? v : []; } catch { return []; } };

// The keys and folders of the chats this log had before it was moved, copied beside the log's key. Returns the key
// folders they came from, also those of an earlier start: lines may still name them.
export function takeChats({ keyDir, root }) {
  const own = readRecord(keyDir); const key = own?.log ? readLogKey(keyDir) : null;
  if (!key) return [];
  const chats = path.join(keyDir, 'chats'); const note = path.join(chats, TAKEN); const had = listed(note); const from = [];
  const past = keyFolders(root).filter((f) => path.resolve(f.dir) !== path.resolve(keyDir) && f.record?.log === own.log && f.record.data && !isThere(path.join(f.record.data, DB_NAME)) && isPlain(path.join(f.dir, KEY_FILE)))
    .sort((a, b) => String(b.record.time).localeCompare(String(a.record.time)));
  for (const f of past) {
    if (!readLogKey(f.dir)?.equals(key)) continue;
    from.push(f.dir);
    if (had.includes(path.basename(f.dir))) continue;
    let names = []; try { names = fs.readdirSync(path.join(f.dir, 'chats')).filter((n) => CHAT_FILE.test(n)); } catch { /* it had none */ }
    fs.mkdirSync(chats, { mode: 0o700, recursive: true });
    for (const n of names) {
      const to = path.join(chats, n);
      if (!isThere(to)) try { writeFileAtomic(to, readRegularNoFollow(path.join(f.dir, 'chats', n), { maxBytes: 65536, sameUid: true, encoding: 'utf8' }), { mode: 0o600, fsync: false }); } catch { /* one that cannot be read stays where it is */ }
    }
    had.push(path.basename(f.dir));
    writeFileAtomic(note, `${JSON.stringify(had)}\n`, { mode: 0o600, fsync: false });
  }
  if (from.length) listFolders(keyDir);
  return from;
}

// Whether lines lead nowhere now: the cut0 they run is gone, or they name a key folder this log had before.
// lines: the commands as they stand in a settings file, quoted for a shell, or a program and its words one by one.
const WORD = /'((?:[^']|'\\'')*)'|"((?:[^"\\]|\\.)*)"|([^\s'"]+)/g;
const wordsOf = (l) => [...l.matchAll(WORD)].map((m) => m[1]?.replaceAll("'\\''", "'") ?? m[2] ?? m[3]);
const isProgramFile = (x) => path.isAbsolute(x) && path.basename(x) === 'cut0.mjs';
export function lost(lines, lane, from = []) {
  const words = lines.flatMap((l) => (path.isAbsolute(l) && !/['"]/.test(l) && isProgramFile(l) ? [l] : wordsOf(l)));
  const files = words.filter(isProgramFile);
  return files.length > 0 && words.includes(lane) && (files.some((f) => !isPlain(f)) || from.some((d) => lines.some((l) => l.includes(d))));
}

// Writes the lines of every chat anew that lead nowhere. Returns { mended: [folder], failed: [{ folder, why }] }.
export function mendLines({ keyDir, from = [], home }) {
  const mended = []; const failed = [];
  for (const { lane } of keptKeys(keyDir)) {
    for (const f of foldersOf(keyDir, lane)) {
      if (f.every || f.out || (f.hooks === false && !f.program) || !isThere(f.folder)) continue;
      try {
        if (isProgram(f.program)) {
          if (!f.wrote || !lost(programLines(f.wrote), lane, from)) continue;
          connectProgram(f.program, { folder: f.folder, home, lane, keyDir, project: f.project, end: endLine });
          // What was made for the lines at first is what goes with them when the chat is disconnected.
          const first = new Map(f.wrote.map((w) => [w.file, w.made]));
          keepFolders(keyDir, lane, foldersOf(keyDir, lane).map((x) => (x.folder === f.folder ? { ...x, by: f.by ?? x.by, wrote: x.wrote.map((w) => ({ ...w, made: first.get(w.file) ?? w.made })) } : x)));
        } else {
          if (!lost(linesOf(f.folder, lane), lane, from)) continue;
          putLines({ folder: f.folder, lane, keyDir, by: f.by ?? null });
        }
        mended.push(f.folder);
      } catch (e) { failed.push({ folder: f.folder, why: e instanceof Said ? e.message : String(e?.message ?? e).slice(0, 200) }); }
    }
  }
  return { mended, failed };
}
