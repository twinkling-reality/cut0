// `cut0 restore`: a backup put in the place of the database, with nothing lost on the way.
//
// The backup is copied into the data folder beside the database and checked there: that SQLite finds
// it whole, and that its log is as cut0 wrote it, under a key this Mac has. Only then is anything
// replaced. The database that was there, with its two side files, is moved aside as one set and kept;
// none of its files is left beside the new one, since SQLite would take the write-ahead log of the
// old database for the new one's and destroy it. The log head in the key folder is set to the
// backup's end, so the next start is an ordinary one, and a later change to the log is still noticed.
//
// The command holds the data folder and the key folder while it works, as a running cut0 does (in-use.mjs), so it never
// runs on a folder a cut0 is using and none starts on it meanwhile. It never replaces a log that holds
// anything the backup does not unless --replace says so.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { firstIn, listBackups, markOf, nameTime } from './backup.mjs';
import { PACKED, unpack } from './packed.mjs';
import { alive } from './folder-lock.mjs';
import { writeFileAtomic } from './io-safe.mjs';
import { readHeadFile, CHECKPOINT_FILE } from './store.mjs';
import { fileThere, hashAt, logEnds, openToRead } from './log-check.mjs';
import { CLONE, DB_NAME, HEAD_FILE, KEY_FILE, command, keepRecord, keyDirOf, keyFolders, keysRoot, notShared, otherWith, ownKey, readKey, readRecord, realOf, takeKeys, unusedName } from './key-folder.mjs';
import { readWhole } from './new-chain.mjs';
import { holdToWrite } from './in-use.mjs';
import { HEAD_BEFORE_FILE } from './head-kept.mjs';
import { diskFull } from './sqlite-safe.mjs';
import { quoted } from './doctor-probes.mjs';
import { wordsStayOut } from './claude-code/left-out.mjs';
import { day } from './local-time.mjs';

const SIDES = ['-wal', '-shm'];
// With less free than this, SQLite cannot open the database that is there, and says so in other words.
const LEAST_ROOM = 4 * 1024 * 1024;
const num = (n) => n.toLocaleString('en-US');
const events = (n) => `${num(n)} ${n === 1 ? 'event' : 'events'}`;
// A time as a person reads it, on this Mac's clock.
const stampOf = (d) => d.toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');
const exists = (p) => { try { fs.lstatSync(p); return true; } catch { return false; } };
const syncDir = (dir) => { const fd = fs.openSync(dir, 'r'); try { fs.fsyncSync(fd); } finally { fs.closeSync(fd); } };
const no = (...lines) => ({ code: 2, lines });

// The backups in a folder, newest first, as listBackups has them, with other: whether it is of another log
// than the one with this first event's hash (null when nothing says which log it is).
export function copiesIn(dir, log) {
  const mark = markOf(log);
  return listBackups(dir).map((b) => ({ ...b, other: !!mark && ![mark, null].includes(b.log ?? markOf(firstIn(path.join(dir, b.name)))) }));
}
// Where a data folder's backups are and which there are: the folder named, else the one it was last
// started with, else the one in it.
export function copiesOf({ dataDir: asked, given = null, root = keysRoot(), backupsDir = null }) {
  const dataDir = realOf(asked);
  const was = readRecord(given ? realOf(given) : keyDirOf(dataDir, { root }));
  const dir = path.resolve(backupsDir ?? was?.backups ?? path.join(dataDir, 'backups'));
  return { dir, all: () => copiesIn(dir, hashAt(path.join(dataDir, DB_NAME), 1) ?? was?.log) };
}

// The backups of this log for its own cut0 while it runs, each with its size in bytes.
export function ownBackups(dir, db) {
  const first = db.prepare('SELECT hash FROM events ORDER BY id LIMIT 1').get();
  return copiesIn(dir, first?.hash ?? null).filter((b) => !b.other).map((b) => ({ ...b, bytes: fs.statSync(path.join(dir, b.name)).size }));
}

// The same, one line each, those of this data folder's log before any other.
function listed({ dir, all: copies }, again) {
  const all = copies();
  if (!all.length) return no(`There is no backup in ${dir}. Name the folder they are in with --backups <folder>, or give a backup's path: ${again('<backup>')}`);
  const line = (b) => `  ${b.name}  ${b.ahead ? "made while this Mac's clock was ahead" : day(nameTime(b.time))}, ${events(b.head)}${b.hand ? ', made by hand' : ''}${b.broken ? '. Its log does not hold together, so it cannot be put back' : ''}`;
  const [own, others] = [all.filter((b) => !b.other), all.filter((b) => b.other)];
  const first = own.find((b) => !b.broken);
  return {
    code: 0,
    lines: [
      ...(own.length ? [`The backups in ${dir}, newest first:`, ...own.map(line)] : [`There is no backup of the log of this data folder in ${dir}.`]),
      ...(others.length ? ['Of another log than the one of this data folder:', ...others.map(line)] : []),
      ...(first ? [`To put one back, with cut0 stopped: ${again(first.name)}`] : []),
    ],
  };
}

// Where a backup named on the command line is: a path, a name in the backups folder, or null. One that was packed
// since its name was written down is found by that name too.
function fileOf(backup, dir) {
  const at = backup.includes('/') ? [path.resolve(backup)] : [path.join(dir, backup), path.resolve(backup)];
  for (const p of at.flatMap((x) => [x, `${x}.zst`])) if (exists(p)) return p;
  return null;
}

// What a restore that was cut off (the Mac went down) can leave: its copy of the backup, which is
// taken away, and the old database moved aside with its side files still in place. Those go to the
// database they belong to: the newest one set aside without any.
export function clearHalf(dataDir) {
  for (const f of fs.readdirSync(dataDir)) {
    const pid = /^\.cut0\.db\.restore-(\d+)-[0-9a-f]{8}(-wal|-shm|-journal)?$/.exec(f)?.[1];
    if (pid && Number(pid) !== process.pid && !alive(Number(pid))) fs.rmSync(path.join(dataDir, f), { force: true });
  }
}
function mend(dataDir) {
  clearHalf(dataDir);
  const at = path.join(dataDir, DB_NAME);
  if (exists(at) || !SIDES.some((s) => exists(at + s))) return;
  const kept = fs.readdirSync(dataDir).filter((f) => /^cut0\.db\.replaced-\d{8}T\d{6}Z(-\d+)?$/.test(f)).sort();
  const to = kept.length ? path.join(dataDir, kept.at(-1)) : null;
  for (const s of SIDES) if (exists(at + s)) fs.renameSync(at + s, to && !exists(to + s) ? to + s : `${at}.left-${stampOf(new Date())}${s}`);
}

// opts: backup (a path or a name; without one the backups are listed), dataDir, given (--keys), root,
// backupsDir, replace. look: only say whether it could be put back, and change nothing. What comes back
// has full when the disk had no room. onStep is for tests: it is called before each step that changes
// something.
export async function restore(opts) {
  let begun = false;
  try {
    return await putBack({ ...opts, onStep: (step) => { begun = true; opts.onStep?.(step); } });
  } catch (e) {
    const why = inTheWay(e, realOf(opts.dataDir));
    if (!why) throw e;
    return { ...(why.full ? { full: true } : {}), ...no(`${why[0]} ${begun ? 'The restore was cut off, and nothing is lost: run it again, and it goes on from there.' : 'Nothing was changed.'}`, why[1]) };
  }
}

// What the disk or the permissions had against a file that was to be written, as [what is wrong, the
// step], or null when it is something else. A backup that cannot be read is said before (cannotRead).
function inTheWay(e, dataDir) {
  if (diskFull(e) || e?.code === 'EDQUOT') return Object.assign([`The disk ${dataDir} is on is full: a restore needs room there, up to the size of the database.`, 'Make room on it, then run this again.'], { full: true });
  const file = e?.dest ?? e?.path;
  if (typeof file !== 'string') return null;
  const at = !e.dest && exists(file) ? file : path.dirname(file);
  if (e.code === 'EROFS') return [`cut0 cannot write in ${at}: its disk is read only.`, 'Connect it so that it can be written, or name another data folder with --data.'];
  if (e.code === 'EACCES') return [`cut0 cannot write in ${at}: its permissions are closed to you.`, `To open it: chmod u+rwX ${quoted(at)}. Then run this again.`];
  if (e.code === 'EPERM') return [`cut0 cannot write in ${at}: macOS does not let this terminal.`, 'In System Settings, Privacy & Security, Files and Folders, allow it, then run this again.'];
  return null;
}

// Why a backup cannot be read, with the step, or null when it can.
function cannotRead(file) {
  try { fs.closeSync(fs.openSync(file, 'r')); return null; } catch (e) {
    if (e?.code === 'EACCES') return [`The backup ${file} cannot be read: its permissions are closed to you. Nothing was changed.`, `To open it: chmod u+r ${quoted(file)}. Then run this again.`];
    if (e?.code === 'EPERM') return [`The backup ${file} cannot be read: macOS does not let this terminal. Nothing was changed.`, 'In System Settings, Privacy & Security, Files and Folders, allow it, then run this again.'];
    return [`The backup ${file} cannot be read (${e?.code ?? 'error'}). Nothing was changed.`, 'See that its disk is connected, then run this again.'];
  }
}

async function putBack({ backup = null, dataDir: asked, given = null, root = keysRoot(), backupsDir = null, replace = false, look = false, onStep = () => {}, onEvents = null, now = () => new Date() }) {
  const dataDir = realOf(asked);
  const there = copiesOf({ dataDir, given, root, backupsDir });
  const folder = there.dir;
  const keyed = given ? ['--keys', realOf(given)] : [];
  const own = ['--data', dataDir, ...keyed, ...(backupsDir ? ['--backups', folder] : [])];
  // The folder of the nights, for the start after this one: cut0 makes them there only when it is named.
  const nights = folder === path.join(dataDir, 'backups') ? null : folder;
  const again = (name, ...more) => command('restore', name, ...own, ...more);
  const db = path.join(dataDir, DB_NAME);
  if (!backup) return listed(there, again);
  const named = fileOf(backup, folder);
  if (!named) return no(`There is no backup at ${backup}${backup.includes('/') ? '' : `, nor in ${folder}`}. ${command('restore', ...own)} lists them.`);
  let source;
  try { source = fs.realpathSync(named); } catch { return no(`${named} is a link to a file that is not there. Connect the disk it is on, or take another backup: ${command('restore', ...own)} lists them.`); }
  if (!fs.statSync(source).isFile()) return no(`${source} is a folder, not a backup: name a file in it.`);
  if (exists(db) && sameFile(source, db)) return no(`${source} is the database itself, not a backup of it.`);
  const shut = cannotRead(source);
  if (shut) return no(...shut);

  const newFolder = !exists(dataDir);
  fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  fs.accessSync(dataDir, fs.constants.W_OK | fs.constants.X_OK);
  const { bavail, bsize } = fs.statfsSync(dataDir);
  if (bavail * bsize < LEAST_ROOM) throw Object.assign(new Error('the disk is full'), { code: 'ENOSPC' });
  const { release, line } = await holdToWrite(dataDir, given ? realOf(given) : keyDirOf(dataDir, { root }), 'cut0 restore');
  if (line) return no(line);

  // ---------- a copy beside the database, and the checks ----------
  const part = path.join(dataDir, `.${DB_NAME}.restore-${process.pid}-${crypto.randomBytes(4).toString('hex')}`);
  const drop = () => { for (const s of ['', '-journal', ...SIDES]) fs.rmSync(part + s, { force: true }); release(); if (newFolder) try { fs.rmdirSync(dataDir); } catch { /* not empty */ } };
  let read;
  let after;
  try {
    const bad = await copyWhole(source, part);
    if (bad) return no(`This backup cannot be used: ${bad}. Nothing was changed. Take another one: ${command('restore', ...own)} lists them.`);
    const folders = keyFolders(root);
    let dir = given ? realOf(given) : keyDirOf(dataDir, { root, folders });
    read = readWhole({ file: part, dir, folders, onEvents });
    if (!read) return no('This backup cannot be used: there is no event in its log. Nothing was changed.');
    if (read.newer) return no(`This cut0 cannot use this backup: ${read.newer} Nothing was changed.`, 'Update this clone (git pull), then run this again.');
    if (read.changedAt !== null) return no(`This backup cannot be used: its log was changed outside cut0 (event ${num(read.changedAt)} shows it). Nothing was changed. Take another one: ${command('restore', ...own)} lists them.`);
    if (read.shut) return no(`Nothing was changed: ${read.shut.line}.`);
    const end = read.ends.last;
    const shared = notShared(dir, dataDir, { log: read.ends.first.hash, root });
    if (shared) return no(`${shared.line} Nothing was changed.`, `If you meant that one: ${command('restore', backup, '--data', otherWith(dir, dataDir, read.ends.first.hash), ...keyed, ...(backupsDir ? ['--backups', folder] : []))}. To make a second data folder from this backup, run this again without --keys.`);

    if (look) return { code: 0, lines: [] };

    // ---------- what is there now ----------
    const said = compare(db, read.ends, part);
    if (said.same && !replace) return { code: 0, lines: [`The data folder already holds everything this backup does, up to event ${num(end.id)}: nothing was changed.`, `If that database is damaged, put the backup in its place with: ${again(backup, '--replace')}`] };
    if (said.loses && !replace) return no(...said.loses, 'Nothing was changed.', `To put the backup in its place all the same (the database there now is kept beside it): ${again(backup, '--replace')}`);
    // With the database gone, the key folder still says which log was here.
    const here = readRecord(dir);
    if (!replace && here?.log && here.log !== read.ends.first.hash) {
      const kept = readHeadFile(path.join(dir, HEAD_FILE));
      return no(`This backup is of another log than the one that was in ${dataDir}${kept?.id ? `, which had ${events(kept.id)}` : ''}: other projects, and none of what was decided here. Nothing was changed.`,
        `This lists the backups there are, those of this data folder first: ${command('restore', ...own)}`, `To put this one in all the same: ${again(backup, '--replace')}`);
    }

    // ---------- the key folder this log goes on with ----------
    const key = read.verdict.state === 'whole' ? read.verdict.key : read.survey.runs.at(-1).by;
    const from = typeof key === 'number' ? read.keys[key].dir : null;
    const hasOwn = exists(path.join(dir, KEY_FILE));
    if (from && from !== dir && hasOwn) {
      if (given) return no(`The key in ${dir} belongs to another log than this backup, whose key is in ${from}. Nothing was changed. Run this again without --keys, or with --keys ${quoted(from)}.`);
      dir = unusedName(dir);
    }

    // ---------- the change itself, in an order that a stop anywhere in it can be taken up from ----------
    const stamp = unusedStamp(dataDir, stampOf(now()));
    if (from) {
      onStep('keys');
      fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
      const head = { id: end.id, hash: end.hash };
      const was = readHeadFile(path.join(dir, HEAD_FILE));
      if (was && was.hash !== head.hash) writeFileAtomic(path.join(dir, `${HEAD_FILE}.replaced-${stamp}`), `${JSON.stringify({ id: was.id, hash: was.hash })}\n`, { mode: 0o600 });
      if (from === dir) writeFileAtomic(path.join(dir, HEAD_FILE), `${JSON.stringify(head)}\n`, { mode: 0o600, fsync: true, syncDir: true });
      else takeKeys(from, dir, { head });
      for (const f of [CHECKPOINT_FILE, HEAD_BEFORE_FILE]) fs.rmSync(path.join(dir, f), { force: true });
      // Other places this log was in before may keep a later head than this backup's end: that is
      // what this command is for, so it is settled here and not asked about at the next start.
      const others = { ...(readRecord(dir)?.others ?? {}) };
      const mine = ownKey(dir);
      for (const f of folders) if (f.dir !== dir && mine && readKey(f.dir)?.equals(mine) && others[f.name] !== 'apart') others[f.name] = readHeadFile(path.join(f.dir, HEAD_FILE))?.hash ?? 'none';
      keepRecord(dir, { data: dataDir, clone: CLONE, log: read.ends.first.hash, whole: read.verdict.state === 'whole', others, moved: readRecord(dir)?.moved ?? null, began: readRecord(dir)?.began ?? readRecord(from)?.began ?? null, backups: nights, back: { end: end.id, time: now().toISOString() } }, { root, now: now() });
    }
    onStep('mend');
    mend(dataDir);
    const aside = `${db}.replaced-${stamp}`;
    const had = exists(db);
    if (had) {
      onStep('aside');
      fs.renameSync(db, aside);
      for (const s of SIDES) if (exists(db + s)) { onStep(`aside${s}`); fs.renameSync(db + s, aside + s); }
    }
    onStep('in place');
    fs.renameSync(part, db);
    syncDir(dataDir);
    filesAgain(dataDir);
    onStep('done');
    after = { dir, from, aside: had ? aside : null, end };
  } finally { drop(); }
  return { code: 0, lines: tell({ dataDir, given, nights, root, read, ...after, source }) };
}

// How far the version files of work folders were read is kept beside the database. This cut0 sees that
// it does not fit the one put back; an older one, which a backup is also put back for, would go on from
// there and never read what was saved since. A version that is in the log is known by its file.
function filesAgain(dataDir) {
  const file = path.join(dataDir, 'work-folders', 'state.json');
  try {
    const s = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (s?.files) writeFileAtomic(file, JSON.stringify({ ...s, files: {} }), { mode: 0o600 });
  } catch { /* none yet, or unreadable: read from the beginning anyway */ }
}

// Copy a database and its write-ahead log, or unpack a packed one, and make the copy one whole file. Returns what is
// wrong with it, or null. The original is only read.
async function copyWhole(source, part) {
  if (PACKED.test(source)) {
    try { await unpack(source, part); } catch (e) { if (e.damaged) return e.message; throw e; }
  } else fs.copyFileSync(source, part, fs.constants.COPYFILE_FICLONE);
  fs.chmodSync(part, 0o600);
  if (exists(`${source}-wal`)) { fs.copyFileSync(`${source}-wal`, `${part}-wal`, fs.constants.COPYFILE_FICLONE); fs.chmodSync(`${part}-wal`, 0o600); }
  let db = null;
  try {
    db = new DatabaseSync(part);
    const state = db.prepare('PRAGMA integrity_check(1)').get()?.integrity_check;
    if (state !== 'ok') return `it is damaged (${String(state).split('\n')[0].slice(0, 160)})`;
    if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'events'").get()) return 'it is not a cut0 database';
    // One file with nothing beside it; the daemon turns the write-ahead log on again at its start.
    db.prepare('PRAGMA wal_checkpoint(TRUNCATE)').get();
    db.exec('PRAGMA journal_mode = DELETE');
  } catch (e) {
    if (diskFull(e)) throw e;
    return `it cannot be read as a database (${String(e?.message ?? e).split('\n')[0].slice(0, 160)})`;
  } finally { try { db?.close(); } catch { /* never opened */ } }
  if (SIDES.some((s) => exists(part + s))) return 'its write-ahead log could not be folded in';
  const fd = fs.openSync(part, 'r+');
  try { fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
  return null;
}

// What putting the backup in the place of this database would lose: { same } when both end at the
// same event, { loses: [lines] } when the database holds anything the backup does not, else {}.
function compare(db, backup, part) {
  if (!fileThere(db)) return {};
  let now = null;
  try { now = logEnds(db); } catch (e) {
    return { loses: [`The database that is there now cannot be read (${String(e?.message ?? e).split('\n')[0].slice(0, 160)}), so cut0 cannot say whether it holds anything this backup does not.`] };
  }
  if (!now) return {};
  const [a, b] = [now.last, backup.last];
  if (a.id === b.id && a.hash === b.hash) return { same: true };
  if (a.id > b.id && hashAt(db, b.id) === b.hash) {
    return { loses: [`The database that is there now holds ${events(a.id - b.id)} this backup does not: from ${day(after(db, b.id))} to ${day(a.time)}.`] };
  }
  if (b.id > a.id && hashAt(part, a.id) === a.hash) return {};
  if (now.first.hash !== backup.first.hash) return { loses: [`The database that is there now is another log than this backup, with ${events(a.id)} of its own, the newest from ${day(a.time)}.`] };
  return { loses: [`The database that is there now and this backup went different ways: it has ${events(a.id)}, the newest from ${day(a.time)}, and some are not in the backup.`] };
}
function after(file, id) {
  const db = openToRead(file);
  try { return db.prepare('SELECT time FROM events WHERE id > ? ORDER BY id LIMIT 1').get(id)?.time ?? ''; } finally { db.close(); }
}

const sameFile = (a, b) => { const [x, y] = [fs.statSync(a), fs.statSync(b)]; return x.dev === y.dev && x.ino === y.ino; };
function unusedStamp(dataDir, stamp) {
  if (!exists(path.join(dataDir, `${DB_NAME}.replaced-${stamp}`))) return stamp;
  for (let n = 2; ; n++) if (!exists(path.join(dataDir, `${DB_NAME}.replaced-${stamp}-${n}`))) return `${stamp}-${n}`;
}

function tell({ dataDir, given, nights, root, read, dir, from, aside, end, source }) {
  const keys = given ? ['--keys', dir] : [];
  const start = command('serve', '--data', dataDir, ...keys, ...(nights ? ['--backups', nights] : []));
  const missing = ['proxies', 'posters'].filter((d) => !exists(path.join(dataDir, d)));
  const lines = [`Put back ${path.basename(source)}: ${events(end.id)}, the newest from ${day(end.time)}.`];
  if (aside) lines.push(`The database it replaced is kept as ${aside}. Once you are sure you do not need it, delete that file${SIDES.some((s) => exists(aside + s)) ? ' and the ones beside it that begin with its name' : ''}.`);
  lines.push('A backup holds the database only: the log, and what is built from it. It does not hold proxies, posters, previews, exports, the copies of Final Cut libraries, the lead token or the key folder.'
    + (missing.length ? ` This data folder has no ${missing.join(' or ')}: copy them from the old data folder if you can.` : ''));
  const out = wordsStayOut(dataDir, { log: read.ends.first.hash, time: end.time });
  lines.push(`What cut0 only follows comes back by itself once it runs, read again from its files on this Mac: versions saved since then in the work folders you follow, and calls made${out === null ? ' and words typed' : ''} in the chats you follow. A folder you turned on since then is off, so turn it on again.`);
  if (out !== null) lines.push(`Words typed in those chats from ${day(end.time)} to ${out ? day(out) : 'now'} do not come back: an earlier cut0 read them, and nothing says which of them you had turned off or dropped. They are still in the chat files on this Mac.`);
  const whole = read.verdict.state === 'whole';
  if (from && whole) {
    lines.push(from === dir ? `Its key is in ${dir}.` : `Its key was found in ${from} and copied into ${dir}.`);
    lines.push(`Start cut0 as usual: ${start}`);
  } else if (whole) {
    lines.push(`It is from before cut0 kept a key. Start cut0 as usual: ${start}`);
  } else if (from) {
    lines.push(`No one key proves all of it, so cut0 does not start on it yet. This says which events are proven, and what can be done: ${command('lost-key', '--data', dataDir, ...keys)}`);
  } else {
    lines.push(`Its key is not on this Mac, so cut0 could not check that it is as it was written, and does not start on it yet. Copy the key folder of the old data folder into ${root} under any name (cut0 doctor there names it), then start cut0 as usual.`);
    lines.push(`If that key is lost for good: ${command('lost-key', '--data', dataDir, ...keys)}`);
  }
  return lines;
}
