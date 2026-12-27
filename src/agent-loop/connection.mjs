// The key of a chat whose hooks the owner turned on, kept where its own commands find it. A chat whose
// hooks are off has none: cut0 keeps its key nowhere. This user's alone, never in the project, never in a
// settings file, in no backup (those hold the data folder's record). Another program of this user that
// reads it can ask as that chat; the lead's key, in the data folder, is open to it in the same way.
//
//   <key folder>/chats/<name>.json         { v, lane, api, token }       there while the hooks are on
//   <key folder>/chats/<name>.lines.json   { v, lane, folders: [{ folder, made }] }
//
// name: made from the chat's own by a hash, so nothing anybody typed is ever part of a path. folders: the
// project folders whose settings the owner put the chat's lines in (claude-code/hooks.mjs), and what had
// to be made for it, so that all of it can be taken out again.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { readRegularNoFollow, writeFileAtomic } from '../io-safe.mjs';
import { Said } from '../cli-said.mjs';

const LANE = /^[a-z0-9][a-z0-9:._-]{0,79}$/i;
export const isLaneName = (lane) => typeof lane === 'string' && LANE.test(lane) && !lane.includes('..');
const folderOf = (keyDir) => path.join(keyDir, 'chats');
const nameOf = (lane) => crypto.createHash('sha256').update(`chat ${lane}`).digest('hex').slice(0, 24);
const at = (keyDir, lane, kind) => path.join(folderOf(keyDir), `${nameOf(lane)}${kind}`);
export const keyFile = (keyDir, lane) => at(keyDir, lane, '.json');
const linesFile = (keyDir, lane) => at(keyDir, lane, '.lines.json');

// A place cut0 will not write in, said with the step that opens it.
export class NotThere extends Said {}
const mine = (st) => !process.getuid || st.uid === process.getuid();
const look = (p) => fs.lstatSync(p, { throwIfNoEntry: false });
function ours(p, kind) {
  const st = look(p);
  if (!st) return null;
  const what = st.isSymbolicLink() ? 'is a link' : !mine(st) ? 'belongs to another user of this Mac' : !(kind === 'folder' ? st.isDirectory() : st.isFile() && st.nlink === 1) ? `is no plain ${kind}` : null;
  if (what) throw new NotThere(`${p} ${what}, so cut0 puts no key there. Look at what it is, take it away, and run this again.`);
  return st;
}
// The folder of the chats, made when it is not there, inside a key folder that is: one that is not there
// is another cut0's, or a wrong guess, and none is made for it.
function folder(keyDir) {
  const dir = folderOf(keyDir);
  if (!look(keyDir)) throw new NotThere(`There is no key folder ${keyDir}. Name your cut0's own with --keys.`);
  const st = ours(dir, 'folder');
  if (!st) fs.mkdirSync(dir, { mode: 0o700 });
  else if (st.mode & 0o077) fs.chmodSync(dir, 0o700);
  return dir;
}
function write(keyDir, file, c) {
  folder(keyDir);
  ours(file, 'file');
  writeFileAtomic(file, `${JSON.stringify({ v: 1, ...c })}\n`, { mode: 0o600, fsync: false });
}
function read(keyDir, file, lane) {
  try {
    const st = look(folderOf(keyDir));
    if (!st?.isDirectory() || !mine(st)) return null;
    const c = JSON.parse(readRegularNoFollow(file, { maxBytes: 65536, sameUid: true, encoding: 'utf8' }));
    return c?.v === 1 && (lane === null || c.lane === lane) ? c : null;
  } catch { return null; }
}
const gone = (file) => fs.rmSync(file, { force: true });

// ---------- the key ----------

// { lane, api, token }, or null when the chat's hooks are off.
export function readKey(keyDir, lane) {
  const c = keyDir && isLaneName(lane) ? read(keyDir, keyFile(keyDir, lane), lane) : null;
  return typeof c?.token === 'string' ? c : null;
}
export function writeKey(keyDir, { lane, api, token }) {
  if (!isLaneName(lane)) throw new NotThere('that is no name of a chat.');
  write(keyDir, keyFile(keyDir, lane), { lane, api, token });
  goOn(keyDir, lane);
  listFolders(keyDir);
}
export function dropKey(keyDir, lane) {
  if (!keyDir || !isLaneName(lane)) return;
  gone(keyFile(keyDir, lane));
  goOn(keyDir, lane);
  listFolders(keyDir);
}
// Every key kept, for the cut0 that knows which of them have ended.
export function keptKeys(keyDir) {
  let names = [];
  try { names = fs.readdirSync(folderOf(keyDir)).filter((n) => /^[0-9a-f]{24}\.json$/.test(n)); } catch { /* none */ }
  return names.map((n) => read(keyDir, path.join(folderOf(keyDir), n), null)).filter((c) => isLaneName(c?.lane) && typeof c.token === 'string');
}

// ---------- the folders whose settings hold its lines ----------

export function foldersOf(keyDir, lane) {
  const c = keyDir && isLaneName(lane) ? read(keyDir, linesFile(keyDir, lane), lane) : null;
  return (Array.isArray(c?.folders) ? c.folders : []).filter((f) => typeof f?.folder === 'string');
}
// Whether a chat hears cut0 by itself: its key is kept, and its program runs the lines (hooks: false is a
// chat whose key cut0 use keeps for the commands it runs, in a program with no hooks). seen(): whether a
// program that runs new lines only once the person trusted them has run them (setup/programs.mjs).
export const hearsByItself = (keyDir, lane, seen = () => true) => !!readKey(keyDir, lane) && (foldersOf(keyDir, lane).length === 0 || foldersOf(keyDir, lane).some((f) => f.hooks !== false && (!f.program || seen())));
// Whether what a chat has to know may have to come with the answers of the tools it calls: its program has no
// hooks, or has some cut0 cannot be sure of. The folder it works in then, else null.
export const toldBeside = (keyDir, lane) => foldersOf(keyDir, lane).find((f) => f.hooks === false || f.program)?.folder ?? null;
// After lines were put in a folder's settings or taken out. With the last of them the key goes too.
export function keepFolders(keyDir, lane, folders) {
  if (folders.length) { write(keyDir, linesFile(keyDir, lane), { lane, folders }); listFolders(keyDir); return; }
  gone(linesFile(keyDir, lane));
  dropKey(keyDir, lane);
}

// ---------- for the lines that hold for every folder ----------

// What those lines' script (claude-code/every-folder.mjs) looks a folder up in, with nothing but a shell: a
// row for each folder whose chat hears through them, "= or +, chat, folder", the longest folder first. +: a
// chat that runs in a folder inside it counts as running in it. It is there while those lines are on, and
// written again with every change to a key or a folder.
export const LIST = path.join('chats', 'folders.list');
export function listFolders(keyDir, on = !!look(path.join(keyDir, LIST))) {
  const file = path.join(keyDir, LIST);
  if (!on) { gone(file); return; }
  const rows = keptKeys(keyDir).flatMap(({ lane }) => foldersOf(keyDir, lane).filter((f) => f.every === true && !/[\t\r\n]/.test(f.folder)).map((f) => ({ lane, ...f })));
  rows.sort((a, b) => b.folder.length - a.folder.length);
  folder(keyDir);
  ours(file, 'file');
  writeFileAtomic(file, rows.map((r) => `${r.inside ? '+' : '='}\t${r.lane}\t${r.folder}\n`).join(''), { mode: 0o600, fsync: false });
}

// ---------- after cut0 was too slow ----------

// A chat never waits twice for a cut0 that does not answer in time: for a minute after that, its
// commands end without asking.
const PAUSE_MS = 60000;
const pauseFile = (keyDir, lane) => at(keyDir, lane, '.slow');
export function paused(keyDir, lane, now = Date.now()) {
  try { const t = fs.lstatSync(pauseFile(keyDir, lane)).mtimeMs; return now - t < PAUSE_MS && t <= now + 1000; } catch { return false; }
}
export function pause(keyDir, lane) {
  try { writeFileAtomic(pauseFile(keyDir, lane), '', { fsync: false }); } catch { /* asked again next time */ }
}
const goOn = (keyDir, lane) => { try { fs.rmSync(pauseFile(keyDir, lane), { force: true }); } catch { /* it ends by itself */ } };
