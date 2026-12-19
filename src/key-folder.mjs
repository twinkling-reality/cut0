// Which key folder a data folder uses, and how it is found again after the data folder or the clone
// was moved.
//
// Unless --keys says, the keys of a data folder are in a folder of their own in one key root
// (~/Library/Application Support/cut0), named after the data folder's path. So a data folder that
// was moved has a new, empty one. Its old one is found by what it proves: the folders in the key
// root are tried until one holds the key that made this log's events. Its key, its log head and the
// Fireworks key are copied into the folder for the new place, and the old folder stays as it is. The
// daemon then checks the whole log under that key and head, as at any start with no checkpoint, so a
// changed log is refused in its new place as it was in its old one.
//
// Nothing inside the data folder is ever believed about where its key is: whoever can write there could
// name a key of their own. key-folder.json there, the key folder of the last start, is only said to the
// person when no key is found. Each key folder keeps, in data-folder.json, where its data folder and its
// clone were at the last start. That file holds no secret, and it is only ever used to choose
// between folders, never in place of the key.
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readRegularNoFollow, writeFileAtomic } from './io-safe.mjs';
import { CHECKPOINT_FILE, readCheckpoint, readHeadFile } from './store-chain.mjs';
import { quoted } from './doctor-probes.mjs';
import { fileThere, hashAt, keyMade, logEnds, newerLog, turnHolds } from './log-check.mjs';
import { readAhead } from './read-ahead.mjs';

export const KEY_FILE = 'log.key';
export const HEAD_FILE = 'head.json';
const RECORD_FILE = 'data-folder.json';
// In the data folder: the key folder of the last start, for words only.
const HINT_FILE = 'key-folder.json';
export const DB_NAME = 'cut0.db';
const FIREWORKS_FILE = 'fireworks.key';
const HEX64 = /^[0-9a-f]{64}$/;
const absolute = (p) => typeof p === 'string' && p.startsWith('/') && p.length < 4096;
const there = (p) => { try { fs.lstatSync(p); return true; } catch (e) { return !['ENOENT', 'ENOTDIR'].includes(e?.code); } };
const dirThere = (p) => { try { return fs.statSync(p).isDirectory(); } catch { return false; } };

// The real path of a folder, in the letters the disk has it in (Data and DATA are one folder on most
// Macs, and so are the two ways to write an accent), or of where it would be when it is not there yet.
export function realOf(dir) {
  const at = path.resolve(dir);
  try { return fs.realpathSync.native(at); } catch {
    const up = path.dirname(at);
    return up === at ? at : path.join(realOf(up), path.basename(at));
  }
}

// The clone this code runs from.
export const CLONE = fs.realpathSync(fileURLToPath(new URL('..', import.meta.url)));
export const keysRoot = () => path.join(os.homedir(), 'Library', 'Application Support', 'cut0');
// Where the keys of a data folder live unless --keys says: one folder per data folder.
export const defaultKeyDir = (dataDir, root = keysRoot()) => path.join(root, crypto.createHash('sha256').update(dataDir).digest('hex').slice(0, 16));
// A command as a person types it from the clone; <a word in these> is for them to fill in.
export const command = (...words) => ['node', 'bin/cut0.mjs', ...words.map((w) => (/^<[^<>]*>$/.test(w) ? w : quoted(w)))].join(' ');

// The log key in a folder, or null when there is none that is a 32-byte key in a file of this user's.
export function readKey(dir) {
  try {
    const text = readRegularNoFollow(path.join(dir, KEY_FILE), { minBytes: 64, maxBytes: 1024, sameUid: true, encoding: 'utf8' }).trim();
    return HEX64.test(text) ? Buffer.from(text, 'hex') : null;
  } catch { return null; }
}

// The key of the folder a data folder itself uses, read as the daemon reads it: log.key may be a link
// to a key kept elsewhere.
export function ownKey(dir) {
  const key = readKey(dir);
  if (key) return key;
  try {
    const linked = Buffer.from(fs.readFileSync(path.join(dir, KEY_FILE), 'utf8').trim(), 'hex');
    return linked.length === 32 ? linked : null;
  } catch { return null; }
}

// What is wrong with a log.key that is there and cannot be used, with the step that opens it, or null:
// there is none, or it can be read. Such a key is not a lost one, and nothing is done without it.
export function shutKey(dir) {
  const file = path.join(dir, KEY_FILE);
  if (!there(file) || ownKey(dir)) return null;
  const said = (line, step) => ({ dir, file, line: `${line}. ${step}. Then run this again` });
  try { fs.accessSync(dir, fs.constants.X_OK); } catch { return said(`the log key in ${dir} cannot be read: the folder is closed to you`, `To open it: chmod 700 ${quoted(dir)}`); }
  let st = null;
  try { st = fs.statSync(file); fs.readFileSync(file); } catch (e) {
    if (e?.code === 'ENOENT') return said(`the log key ${file} is a link to a file that is not there`, 'Connect the disk it is on, or put that file back');
    if (st && process.getuid && st.uid !== process.getuid()) return said(`the log key ${file} is there and cannot be read: it belongs to another user of this Mac`, `To make it yours: sudo chown "$(id -un)" ${quoted(file)}`);
    if (e?.code === 'EACCES') return said(`the log key ${file} is there and cannot be read: its permissions are closed`, `To open it: chmod 600 ${quoted(file)}`);
    return said(`the log key ${file} is there and cannot be read (${e?.code ?? 'error'})`, 'See that its disk is connected and that this program may read it');
  }
  return said(`the log key ${file} is not a 32-byte key`, 'Put it back from your copy of the key folder');
}

// The only way a log.key is written: never over one that is there, whatever is in it.
export function writeNewKey(dir, key) {
  const file = path.join(dir, KEY_FILE);
  if (there(file)) throw new Error(`there is a log key at ${file} already, and cut0 never writes over one. Nothing was changed.`);
  writeFileAtomic(file, `${key.toString('hex')}\n`, { mode: 0o600, fsync: true, syncDir: true });
}

// The key folder of the last start, as the data folder says it, or null. Whoever can write in the data
// folder can write this, so it is never believed: no key is read because of it.
export function lastKeyFolder(dataDir) {
  try {
    const { keys } = JSON.parse(readRegularNoFollow(path.join(dataDir, HINT_FILE), { minBytes: 1, maxBytes: 16 * 1024, sameUid: true, encoding: 'utf8' }));
    return absolute(keys) && !/\p{Cc}/u.test(keys) ? keys : null;
  } catch { return null; }
}
export function noteKeyFolder(dataDir, keys) {
  writeFileAtomic(path.join(dataDir, HINT_FILE), `${JSON.stringify({ keys })}\n`, { mode: 0o600, fsync: false });
}
// The same said to a person, when it is another folder than the one looked in, or ''.
export function keyFolderHint(dataDir, dir, root) {
  const keys = lastKeyFolder(dataDir);
  if (!keys || keys === dir || sameDir(keys, dir)) return '';
  const used = ` This data folder was last used with the key folder ${keys}`;
  if (!dirThere(keys)) return `${used}, which is not there now.`;
  const copy = copyOf(dataDir, root);
  return copy ? ` ${copy}` : `${used}. If you know it as yours, and no other data folder uses it: ${command('serve', '--data', dataDir, '--keys', keys)}.`;
}

// The other data folder that a key folder belongs to, or null: it is there, with this very log in it,
// and it was not started with a key folder of its own since. One of the two is then a copy. Each would
// write over where the log of the other ends, so a second one never uses that key folder.
export function otherWith(dir, dataDir, log) {
  const at = readRecord(dir)?.data;
  if (!at || !log || /\p{Cc}/u.test(at) || samePlace(at, dataDir) || endsOf(at)?.first.hash !== log) return null;
  try {
    const [a, b] = [at, dataDir].map((d) => fs.statSync(path.join(d, DB_NAME)));
    if (a.dev === b.dev && a.ino === b.ino) return null;
  } catch { /* no database in this one yet */ }
  const now = lastKeyFolder(at);
  return now && !sameDir(now, dir) && there(path.join(now, KEY_FILE)) ? null : at;
}
// How a copy goes on by itself: a key folder in the key root is found by the start, which copies it.
const ofItsOwn = (dataDir, keys, root, more = []) => (sameDir(path.dirname(keys), root) ? `start it without --keys, and it gets a key folder of its own: ${command('serve', '--data', dataDir, ...more)}`
  : `give it a key of its own: ${command('lost-key', '--data', dataDir, '--start-new-chain')}`);
// Why a data folder does not use the key folder of another one, and what to do: { line, fix }, or null.
export function notShared(dir, dataDir, { log = endsOf(dataDir)?.first.hash, root = keysRoot(), more = [] } = {}) {
  const at = otherWith(dir, dataDir, log);
  return at ? {
    line: `The key folder ${dir} is the one of the data folder ${at}, which is still there with this same log in it. Two data folders never share a key folder: each would write over where the log of the other ends.`,
    fix: `If ${dataDir} is the copy, ${ofItsOwn(dataDir, dir, root, more)}. If ${at} is only left over from a move, move it away and run this again.`,
  } : null;
}
// What to say of a data folder that names the key folder of another one as its last: a copy that was
// not started yet, as it seems, for no key is read because of that name. Null when there is none.
export function copyOf(dataDir, root = keysRoot()) {
  const keys = lastKeyFolder(dataDir);
  const at = keys ? otherWith(keys, dataDir, endsOf(dataDir)?.first.hash) : null;
  return at ? `This looks like a copy of the data folder ${at}, which is still there and uses the key folder ${keys}. Do not start this one with that folder: each would write over where the log of the other ends. If you made this copy, ${ofItsOwn(dataDir, keys, root)}. If ${at} is only left over from a move, move it away, and start this one with ${command('serve', '--data', dataDir, '--keys', keys)}.` : null;
}

// No database, and the newest events of one still beside where it was: an empty log begun there would
// make SQLite delete them. Returns { line, fix }, or null. more: the options a command is given.
export function eventsLeft(dataDir, more = []) {
  const file = path.join(dataDir, DB_NAME);
  try { if (fileThere(file) || !(fs.statSync(`${file}-wal`).size > 0)) return null; } catch { return null; }
  let aside = null;
  try { aside = fs.readdirSync(dataDir).filter((f) => /^cut0\.db\.replaced-\d{8}T\d{6}Z(-\d+)?$/.test(f) && !fileThere(path.join(dataDir, `${f}-wal`))).sort().at(-1) ?? null; } catch { /* not to be listed */ }
  const restore = command('restore', '<backup>', '--data', dataDir, ...more);
  return {
    line: `There is no ${DB_NAME} in ${dataDir}, but the newest events of one are still there, in ${DB_NAME}-wal, and an empty log begun here would delete them.`,
    fix: aside ? `They belong to ${aside}, which a restore had set aside when it was cut off. To finish that restore, run it again: ${restore}. To go back to that database instead: mv ${quoted(path.join(dataDir, aside))} ${quoted(file)}`
      : `Put the ${DB_NAME} they belong to back beside them. If it is gone, put a backup in, which keeps them: ${restore}`,
  };
}

// What a key folder says about its data folder: {data, clone, time, log, whole, moved, others,
// backups, back, began}, or null.
//   log     the hash of the log's first event, which says which log it is.
//   whole   this folder's key has proven that log from its first event to its last.
//   backups where the nightly backups go, when --backups named another folder than the usual one.
//   back    { end, time }: an older log was put in the place of a longer one then, ending at event end.
//   began   { id, hash }: the event that began a new chain with this folder's key (new-chain.mjs).
//   moved   the folder was made by finding another one again: true when the data folder it came
//           from was gone (a move), false when it was still there (a copy).
//   others  key folders with the same key that this data folder has settled with, by name: a log
//           head it was started past, or 'apart' for one whose data folder was another living copy.
export function readRecord(dir) {
  try {
    const r = JSON.parse(readRegularNoFollow(path.join(dir, RECORD_FILE), { minBytes: 1, maxBytes: 256 * 1024, sameUid: true, encoding: 'utf8' }));
    if (!absolute(r?.data) || typeof r.time !== 'string') return null;
    return {
      data: r.data, clone: absolute(r.clone) ? r.clone : null, time: r.time, log: HEX64.test(r.log) ? r.log : null, whole: r.whole === true, moved: typeof r.moved === 'boolean' ? r.moved : null,
      backups: absolute(r.backups) ? r.backups : null,
      back: Number.isInteger(r.back?.end) && typeof r.back.time === 'string' ? { end: r.back.end, time: r.back.time } : null,
      began: Number.isInteger(r.began?.id) && HEX64.test(r.began.hash) ? { id: r.began.id, hash: r.began.hash } : null,
      others: r.others && typeof r.others === 'object' && !Array.isArray(r.others) ? r.others : {},
    };
  } catch { return null; }
}

function writeRecord(dir, r) {
  writeFileAtomic(path.join(dir, RECORD_FILE), `${JSON.stringify({ v: 1, ...r })}\n`, { mode: 0o600, fsync: false });
}

// Beside the key folders in the key root, and none of them: what all cut0 of one person share about this
// Mac (heavy/limits.mjs).
export const MAC_FOLDER = 'this-mac';
// Every folder in the key root, with what it says about its data folder.
export function keyFolders(root = keysRoot()) {
  let names = [];
  try { names = fs.readdirSync(root, { withFileTypes: true }).filter((e) => e.isDirectory() && e.name !== MAC_FOLDER).map((e) => e.name).sort(); } catch { /* no key root yet */ }
  return names.map((name) => ({ name, dir: path.join(root, name), record: readRecord(path.join(root, name)) }));
}

// The key folder of a data folder when --keys does not say: the one it was last started with when
// the key root holds it, else the one named after its path.
export function keyDirOf(dataDir, { root = keysRoot(), folders = keyFolders(root) } = {}) {
  const own = defaultKeyDir(dataDir, root);
  const used = folders.filter((f) => samePlace(f.record?.data, dataDir)).sort((a, b) => (a.record.time < b.record.time ? 1 : -1))[0];
  return used ? used.dir : own;
}

// The key folder a command looks in for the cut0 that last ran on a data folder: its own, or after a
// move and before the first start in the new place, the one of the place it was moved from. A copy
// gets its own: the cut0 of the folder it was copied from is not this one's. No key is read.
export function lastKeyDirOf(dataDir, { root = keysRoot() } = {}) {
  const folders = keyFolders(root);
  const own = keyDirOf(dataDir, { root, folders });
  if (fs.existsSync(path.join(own, KEY_FILE))) return own;
  const log = endsOf(dataDir)?.first.hash;
  const from = log ? folders.filter((f) => f.record?.log === log && endsOf(f.record.data)?.first.hash !== log).sort((a, b) => (a.record.time < b.record.time ? 1 : -1))[0] : null;
  return from ? from.dir : own;
}

// What a newer cut0 wrote into this log, in words, or null. The checkpoint in the key folder is signed,
// and is of use only to a cut0 that knows the very same kinds of event, so what it covers was looked
// at before: a fast start stays fast.
function writtenLater(dataDir, dir) {
  const file = path.join(dataDir, DB_NAME);
  const key = ownKey(dir);
  const seen = key ? readCheckpoint(path.join(dir, CHECKPOINT_FILE), key) : null;
  const after = seen && hashAt(file, seen.last_event_id) === seen.last_event_hash ? seen.last_event_id : 0;
  // A log that goes on past that is looked through as a whole: here, or by the checks that come next.
  if (endsOf(dataDir)?.last.id !== after) readAhead(file);
  return newerLog(file, { after });
}

// The one call startDaemon makes before anything else, with its own options: the key folder of this
// start, found and filled. done(log, { whole }) is for after the log's checks; whole: they all passed. Throws when cut0
// must not start, before a data folder or a key folder was made.
export function keysForStart({ dataDir, keyDir = null, keysRoot: root = keysRoot(), acceptLog = false, newLog = false, usualData = null, backupDir = null }) {
  const data = realOf(dataDir);
  // Folders of yours with another mode are opened to you alone at each start, so that they can be read.
  for (const dir of [data, path.resolve(keyDir ?? defaultKeyDir(data, root))]) if (dirThere(dir)) fs.chmodSync(dir, 0o700);
  const newer = writtenLater(data, keyDir ? path.resolve(keyDir) : keyDirOf(data, { root }));
  if (newer) refuse(`${newer} Nothing was changed. Update this clone (git pull) and start cut0 again, or put back a backup from before the update: ${command('restore', '--data', data, ...named(keyDir, backupDir))}.`);
  const keys = findKeyFolder({ dataDir: data, given: keyDir, root, backupDir, acceptLog: acceptLog === true, newLog: newLog === true, usual: typeof usualData === 'string' && realOf(usualData) === data });
  keys.record.backups = typeof backupDir === 'string' ? path.resolve(backupDir) : null;
  if (keys.from) {
    fs.mkdirSync(keys.dir, { recursive: true, mode: 0o700 });
    fs.chmodSync(keys.dir, 0o700);
    takeKeys(keys.from.dir, keys.dir, { head: keys.from.head });
    keepRecord(keys.dir, keys.record, { root });
  }
  return {
    dir: keys.dir,
    // back: the event the log ends at now, when it was started past a later head it had before. Returns
    // the last time that it went back, as the record keeps it.
    done(log = () => {}, { whole = false, back = null } = {}) {
      if (back !== null) keys.record.back = { end: back, time: new Date().toISOString() };
      for (const line of keys.notes) log(line);
      keepRecord(keys.dir, { ...keys.record, whole: whole || keys.record.whole }, { root });
      try { noteKeyFolder(data, keys.dir); } catch (e) { log(`where the key folder is could not be noted in the data folder: ${e.message}`); }
      return keys.record.back ?? null;
    },
  };
}

const refuse = (why) => { throw new Error(`cut0 will not start: ${why}`); };
// --keys and --backups as they were given, for a command that is printed.
const named = (keyDir, backupDir) => [...(keyDir ? ['--keys', path.resolve(keyDir)] : []), ...(typeof backupDir === 'string' && backupDir ? ['--backups', path.resolve(backupDir)] : [])];

// The key folder for a start. dataDir is the data folder's real path. given: --keys. Returns
// { dir, from, notes, record }: the folder to use; the folder to copy from first (see takeKeys) or
// null; lines for the log; and what to keep with the folder once the log has passed its checks.
// Throws, before anything is made or changed, when the log's key is not to be found, when this
// place's key folder belongs to another log, and when events are missing from the log's end.
//
// usual: this is the clone's own place for its data (no --data, or the same folder named with it).
export function findKeyFolder({ dataDir, given = null, root = keysRoot(), backupDir = null, acceptLog = false, newLog = false, usual = false, clone = CLONE }) {
  const file = path.join(dataDir, DB_NAME);
  const folders = keyFolders(root);
  const dir = given ? path.resolve(given) : keyDirOf(dataDir, { root, folders });
  const isHere = (f) => f.dir === dir || (given && sameDir(f.dir, dir));
  const closed = shutKey(dir);
  if (closed) refuse(`${closed.line}.`);
  const elsewhere = folders.filter((f) => !isHere(f)).map((f) => ({ ...f, key: readKey(f.dir) }));
  const others = elsewhere.filter((f) => f.key);
  // A key that is there and cannot be read may be the one that is looked for.
  const shut = once(() => elsewhere.filter((f) => !f.key).map((f) => shutKey(f.dir)).filter(Boolean));
  const orShut = () => { if (shut().length) refuse(`the key of the event log in ${dataDir} was not found, and ${shut()[0].line}.`); };
  const notes = [];
  const was = readRecord(dir);
  const settled = { ...(was?.others ?? {}) };
  let ends = null;
  const wholeOf = (record) => record?.whole === true && record.log === ends?.first.hash;
  const use = (more = {}) => ({ dir, from: null, notes, record: { data: dataDir, clone, log: ends?.first.hash ?? null, whole: wholeOf(was), others: settled, moved: was?.moved ?? null, back: was?.back ?? null, began: was?.began ?? null }, ...more });
  const start = (keys) => command('serve', '--data', dataDir, '--keys', keys, ...named(null, backupDir));

  // One that cannot be read is said by the store, which opens it next.
  try { ends = logEnds(file); } catch { return use(); }
  const keyed = !!ends?.lastKeyed;
  const fits = (key) => !!key && [ends?.last, ends?.lastKeyed, ends?.turn ?? ends?.firstKeyed].some((row) => keyMade(key, row));
  const hasKey = fs.existsSync(path.join(dir, KEY_FILE));

  // ---------- no log in the data folder ----------
  if (!fileThere(file)) {
    const left = eventsLeft(dataDir, named(given, backupDir));
    if (left) refuse(`${left.line} ${left.fix}`);
    const kept = hasKey ? readHeadFile(path.join(dir, HEAD_FILE)) : null;
    if (kept?.id > 0) {
      if (newLog && !given) return { ...use(), dir: unusedName(dir), record: { data: dataDir, clone, log: null, whole: false, others: {}, moved: null } };
      refuse(`there is no event log in ${dataDir}, but the head kept in its key folder ${dir} is event ${kept.id}: the data folder was moved or taken away, or all its events were cut off the end. `
        + `If you moved it, start with the place it is in now: ${command('serve', '--data', '<data folder>')}. If the database was lost, put a backup in its place: ${command('restore', '<backup>', '--data', dataDir, ...named(given, backupDir))}. `
        + (given ? 'To start an empty one here, name another --keys folder.' : 'To start an empty one here, start once with --new.'));
    }
    if (!hasKey && !given && usual && !newLog) {
      const left = leftBehind(folders, dataDir, clone);
      if (left) {
        refuse(`there is no event log in ${dataDir}, the place this clone keeps its data in. cut0 was last started from ${left.record.clone}, which is gone, with its data in ${left.record.data}, which is still there. `
          + `If you moved the clone, start with that data folder: ${command('serve', '--data', left.record.data)}, or move it to ${dataDir}. To start an empty one here, start once with --new.`);
      }
    }
    return use();
  }
  if (!keyed) return use();

  // Where a key folder's own data folder is: still there, with this log in it up to the head kept for
  // it; gone, or no longer whole; or unknown, for a key folder an earlier cut0 made.
  const place = (f, head) => (!f.record ? 'unknown' : !samePlace(f.record.data, dataDir) && endsOf(f.record.data)?.first.hash === ends.first.hash
    && (!head?.id || hashAt(path.join(f.record.data, DB_NAME), head.id) === head.hash) ? 'there' : 'gone');
  const same = once(() => others.filter((f) => fits(f.key)).map((f) => {
    const head = readHeadFile(path.join(f.dir, HEAD_FILE));
    const at = !head ? 'none' : head.id > ends.last.id ? 'past' : head.id === 0 ? 'on' : head.id === ends.last.id ? (head.hash === ends.last.hash ? 'end' : 'off') : hashAt(file, head.id) === head.hash ? 'on' : 'off';
    return { ...f, head, at, place: place(f, head) };
  }));

  // ---------- this place has a key ----------
  if (hasKey) {
    const key = ownKey(dir);
    if (!fits(key)) {
      const right = same()[0];
      if (!right) {
        orShut();
        const turn = turnHolds(file);
        if (turn) refuse(`a new chain was begun in the event log in ${dataDir} at event ${turn.id} (${turn.time}), with a key that is not in ${dir}: it is in the key folder that cut0 lost-key was given then. Start with that one: ${start('<that key folder>')}.${keyFolderHint(dataDir, dir, root)}`);
        // No other key fits either: the check of the whole log says what is wrong with it.
        return use();
      }
      refuse(`the event log in ${dataDir} was chained with a key that is not in ${dir}, the key folder cut0 expected for it: that one belongs to another log that was here. The key of this log is in ${right.dir}. `
        + (otherWith(right.dir, dataDir, ends.first.hash) ? `The data folder ${right.record.data} uses that one and is still there, so this is a copy. If you put it here yourself, make an empty folder and start once with it: ${start('<empty folder>')}. The copy gets its own key folder there, and cut0 remembers it.`
          : `If you put this log here yourself, start once with its key folder: ${start(right.dir)}. cut0 remembers it.`));
    }
    const shared = notShared(dir, dataDir, { log: ends.first.hash, root, more: named(null, backupDir) });
    if (shared) refuse(`${shared.line[0].toLowerCase()}${shared.line.slice(1)} Nothing was changed. ${shared.fix}`);
    // A data folder that went to another place and came back: the folder it used there may hold a
    // later head than the one here. Only looked at when there is one with the same key.
    for (const f of others) {
      if (!f.key.equals(key)) continue;
      const g = same().find((x) => x.dir === f.dir);
      if (!g) continue;
      if (g.place === 'there' || g.record?.moved === false) { settled[g.name] = 'apart'; continue; }
      const known = was?.others?.[g.name];
      if (g.at === 'past' && g.record?.moved === true && known !== 'apart' && known !== g.head.hash) {
        const why = `the event log ends at event ${ends.last.id}, but the head kept in ${g.dir}, the key folder it used in ${g.record.data}, is event ${g.head.id}: events were cut off the end.`;
        if (!acceptLog) refuse(`${why} Start with --accept-log only if you know why, for example after restoring a backup.`);
        notes.push(`ACCEPTED AS IT IS (--accept-log): ${why}`);
      }
      if (g.head && known !== 'apart') settled[g.name] = g.head.hash;
    }
    return use();
  }

  // ---------- this place has no key ----------
  const found = same();
  if (!found.length) {
    orShut();
    const tried = others.length ? `None of the ${others.length} other key ${others.length === 1 ? 'folder' : 'folders'} in ${root} holds it either.` : `There is no other key folder in ${root}.`;
    const none = given && !dirThere(dir) ? `There is no folder ${dir}: see that its name is right. ` : '';
    const copy = copyOf(dataDir, root);
    refuse(`${none}the event log in ${dataDir} was chained with a key that is not in ${dir}, the key folder ${given ? 'you named' : 'cut0 expected for it'}. ${tried}${copy ? '' : keyFolderHint(dataDir, dir, root)} `
      + (copy ?? `If you have its key folder, start once with it: ${start('<key folder>')}; or copy that folder into ${root} under any name, and start as usual. `
      + `If it is lost for good, this says what can still be done: ${command('lost-key', '--data', dataDir, ...named(given && dirThere(dir) ? given : null, null))}.`));
  }
  // An empty folder named for a copy is filled below like its own one.
  const alone = found.find((f) => f.place !== 'there');
  if (given && (alone || !dirThere(dir))) {
    refuse(`the event log in ${dataDir} was chained with a key that is not in ${dir}, the key folder you named. It is in ${found[0].dir}: start without --keys${alone ? `, or with ${start(alone.dir)}` : ''}.`);
  }
  // The folder whose kept head is this log's end, or the latest event on it.
  const best = (list) => list.sort((x, y) => (y.head?.id ?? 0) - (x.head?.id ?? 0) || (x.place === 'there') - (y.place === 'there'))[0];
  const onIt = best(found.filter((f) => f.at === 'end')) ?? best(found.filter((f) => f.at === 'on'));
  // Else a data folder that is still there and holds all of this log: this is a copy from before it went on.
  const whole = onIt ? null : found.find((f) => f.place === 'there' && hashAt(path.join(f.record.data, DB_NAME), ends.last.id) === ends.last.hash);
  // A later head of this log whose data folder is gone: events are missing here. A copy that went
  // its own way and was thrown away says nothing about this one.
  const past = best(found.filter((f) => f.at === 'past' && f.place !== 'there' && (onIt || whole ? f.record?.moved === true : true)));
  const from = onIt ?? whole ?? past ?? best(found);
  if (past || (from.at === 'past' && from !== whole)) {
    const late = past ?? from;
    const why = `the event log ends at event ${ends.last.id}, but the head kept in the key folder ${late.dir} is event ${late.head.id}: events were cut off the end.`;
    if (!acceptLog) refuse(`${why} Start with --accept-log only if you know why, for example when this is an older copy of the data folder.`);
    notes.push(`ACCEPTED AS IT IS (--accept-log): ${why}`);
  }
  const head = from === whole ? { id: ends.last.id, hash: ends.last.hash } : from.head;
  for (const f of found) settled[f.name] = f.place === 'there' ? 'apart' : f.head?.hash ?? 'none';
  notes.push(from.place === 'there'
    ? `the key of this log was found in ${from.dir}; its data folder ${from.record.data} is still there, so this is a copy of it${from === whole ? ` from before its event ${ends.last.id + 1}` : ''}: the two go their own ways from here`
    : `the key of this log was found in ${from.dir}${from.record ? `, from when its data folder was ${from.record.data}` : ''}, and is copied into ${dir}; the old key folder is left as it is`);
  return use({ from: { dir: from.dir, head }, record: { data: dataDir, clone, log: ends.first.hash, whole: wholeOf(from.record), others: settled, moved: from.place === 'unknown' ? null : from.place === 'gone', back: from.record?.back ?? null, began: from.record?.began ?? null } });
}

// Copy what a key folder keeps for good into the folder for this place: the Fireworks key, the log
// head, and the log key last, so a copy that was cut short is not taken for a whole one. The
// checkpoint is not copied, so the first start here reads the whole log.
export function takeKeys(from, dir, { head } = {}) {
  const key = readKey(from);
  if (!key) throw new Error(`cut0 will not start: the log key in ${from} could not be read.`);
  if (there(path.join(dir, KEY_FILE))) throw new Error(`cut0 will not start: there is a log key in ${dir} already, and cut0 never writes over one.`);
  const other = path.join(dir, FIREWORKS_FILE);
  if (!fs.existsSync(other)) {
    try {
      writeFileAtomic(other, readRegularNoFollow(path.join(from, FIREWORKS_FILE), { minBytes: 1, maxBytes: 64 * 1024, sameUid: true, modeMask: 0o077 }), { mode: 0o600, fsync: true });
    } catch (e) { if (e?.code !== 'ENOENT' && !String(e?.code).startsWith('EIO_') && e?.code !== 'ELOOP') throw e; }
  }
  if (head) writeFileAtomic(path.join(dir, HEAD_FILE), `${JSON.stringify({ id: head.id, hash: head.hash })}\n`, { mode: 0o600, fsync: true });
  writeNewKey(dir, key);
}

// Keep with the key folder where its data folder and clone are, after a start whose checks passed. The
// folder in the key root with the latest time is the one a data folder is started with next, so this
// one's is after that of any other for the same data folder, also of one written while the clock was ahead.
export function keepRecord(dir, record, { root = null, now = new Date() } = {}) {
  const { data, clone, moved, others } = record;
  const before = root && sameDir(path.dirname(dir), root) ? keyFolders(root).filter((f) => !sameDir(f.dir, dir) && samePlace(f.record?.data, data)).map((f) => Date.parse(f.record.time)).filter(Number.isFinite) : [];
  const time = new Date(Math.max(now.getTime(), ...before.map((t) => t + 1))).toISOString();
  const log = record.log ?? endsOf(data)?.first.hash ?? null;
  writeRecord(dir, {
    data, clone, time, ...(log ? { log } : {}), ...(record.whole ? { whole: true } : {}), ...(record.backups ? { backups: record.backups } : {}), ...(record.back ? { back: record.back } : {}), ...(record.began ? { began: record.began } : {}), ...(moved === null || moved === undefined ? {} : { moved }),
    ...(Object.keys(others ?? {}).length ? { others } : {}),
  });
}

// What cut0 doctor says of a key folder and a log together, with no key opened: the heads are read,
// the keys are not. Returns { ok, line, fix }, or null when there is nothing to say against it.
// hasKey: whether the folder holds a key file. running: cut0 asks about itself, so its log moves on.
export function keysFromOutside({ dataDir, dir, root, given = false, hasKey, events, keyed, usual = false, running = false, clone = CLONE }) {
  const file = path.join(dataDir, DB_NAME);
  const head = hasKey ? readHeadFile(path.join(dir, HEAD_FILE)) : null;
  const folders = given ? [] : keyFolders(root);
  if (!fileThere(file)) {
    const waits = eventsLeft(dataDir, given ? ['--keys', dir] : []);
    if (waits) return { ok: false, ...waits };
    if (head?.id > 0) {
      return {
        ok: false, line: `There is no log in the data folder, and the head kept in ${dir} is event ${head.id}: the data folder was moved or taken away.`,
        fix: `Name the folder it is in now: --data <folder>. To start an empty one here, start once with ${given ? 'another --keys <folder>' : '--new'}.`,
      };
    }
    const left = !hasKey && !given && usual ? leftBehind(folders, dataDir, clone) : null;
    if (left) return { ok: false, line: `No log here, and the cut0 last started from ${left.record.clone}, which is gone, has its data in ${left.record.data}.`, fix: `${command('serve', '--data', left.record.data)}, or to start an empty one here, start once with --new.` };
    return null;
  }
  if (!keyed) return null;
  const on = (h) => h?.id > 0 && hashAt(file, h.id) === h.hash;
  const other = () => folders.filter((f) => f.dir !== dir && fileThere(path.join(f.dir, KEY_FILE)))
    .map((f) => ({ ...f, head: readHeadFile(path.join(f.dir, HEAD_FILE)) })).filter((f) => on(f.head)).sort((a, b) => b.head.id - a.head.id)[0];
  if (!hasKey) {
    const from = other();
    if (from) return { ok: true, line: `The data folder was moved or copied: the key of its log is in ${from.dir}, and cut0 copies it into ${dir} at the next start.` };
    return {
      ok: false, line: `The log in the data folder was chained with a key, and that key is not in ${dir}${given ? '' : `, nor is it known to be in another folder in ${root}`}.`,
      fix: `Start cut0 with the key folder this data folder was used with (--keys <folder>), or copy that folder into ${root} under any name.${keyFolderHint(dataDir, dir, root)} If it is lost: ${command('lost-key', '--data', dataDir, ...(given ? ['--keys', dir] : []))}`,
    };
  }
  const shared = running ? null : notShared(dir, dataDir, { root });
  if (shared) return { ok: false, ...shared };
  // The head is kept after each event is written, so one read first is never ahead of a whole log.
  if (!head || running || on(head)) return null;
  const ends = endsOf(dataDir);
  if (!ends) return null;
  const from = readRecord(dir)?.log === ends.first.hash ? null : other();
  if (from) return { ok: false, line: `${dir} keeps the key of another log than the one in the data folder, whose key is in ${from.dir}.`, fix: `If you put this log here yourself, start once with its key folder: ${command('serve', '--data', dataDir, '--keys', from.dir)}` };
  return {
    ok: false, line: head.id > ends.last.id ? `The log ends at event ${ends.last.id}, and the head kept in ${dir} is event ${head.id}: events were cut off its end, or an older backup was put in its place by hand.` : `Event ${head.id} of the log no longer matches the head kept in ${dir}: the log was changed outside cut0.`,
    fix: 'Put a backup in its place with cut0 restore, as docs/how-to/back-up-and-restore.md says. Start with --accept-log only if you know why.',
  };
}

// A data folder another clone was last started with, when that clone is gone and the data is not.
function leftBehind(folders, dataDir, clone) {
  return folders.find((f) => f.record?.clone && f.record.clone !== clone && !dirThere(f.record.clone) && !samePlace(f.record.data, dataDir) && endsOf(f.record.data)) ?? null;
}

// The ends of the log in a data folder, or null when it has none that can be read.
function endsOf(dataDir) {
  try { return logEnds(path.join(dataDir, DB_NAME)); } catch { return null; }
}
// The same folder, also when it is named in another letter case, or with an accent written the other
// way, on a disk that does not tell them apart.
function samePlace(a, b) {
  if (typeof a !== 'string' || a === b) return a === b;
  const plain = (p) => p.normalize('NFC').toLowerCase();
  return plain(a) === plain(b) && sameDir(a, b);
}
function sameDir(a, b) {
  try { return fs.realpathSync.native(a) === fs.realpathSync.native(b); } catch { return false; }
}
// The first name after this one that no key folder has.
export function unusedName(dir) {
  for (let n = 2; ; n++) if (!fs.existsSync(`${dir}-${n}`)) return `${dir}-${n}`;
}
function once(fn) {
  let got;
  let done = false;
  return () => { if (!done) { got = fn(); done = true; } return got; };
}
