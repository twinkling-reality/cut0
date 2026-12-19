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
import { listBackups, nameTime } from './backup.mjs';
import { writeFileAtomic } from './io-safe.mjs';
import { readHeadFile, CHECKPOINT_FILE } from './store.mjs';
import { fileThere, hashAt, logEnds, openToRead } from './log-check.mjs';
import { CLONE, DB_NAME, HEAD_FILE, KEY_FILE, command, keepRecord, keyDirOf, keyFolders, keysRoot, ownKey, readKey, readRecord, realOf, takeKeys, unusedName } from './key-folder.mjs';
import { readWhole } from './new-chain.mjs';
import { holdToWrite } from './in-use.mjs';
import { quoted } from './doctor-probes.mjs';

const SIDES = ['-wal', '-shm'];
const num = (n) => n.toLocaleString('en-US');
const events = (n) => `${num(n)} ${n === 1 ? 'event' : 'events'}`;
// A time as a person reads it, on this Mac's clock.
const day = (time) => { const d = new Date(time); return Number.isNaN(d.getTime()) ? 'an unknown time' : `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };
const stampOf = (d) => d.toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');
const exists = (p) => { try { fs.lstatSync(p); return true; } catch { return false; } };
const syncDir = (dir) => { const fd = fs.openSync(dir, 'r'); try { fs.fsyncSync(fd); } finally { fs.closeSync(fd); } };
const no = (...lines) => ({ code: 2, lines });

function listed(dir, again) {
  const all = listBackups(dir);
  if (!all.length) return no(`There is no backup in ${dir}. Name the folder they are in with --backups <folder>, or give a backup's path: ${again('<backup>')}`);
  return {
    code: 0,
    lines: [`The backups in ${dir}, newest first:`, ...all.map((b) => `  ${b.name}  ${day(nameTime(b.time))}, ${events(b.head)}`), `To put one back, with cut0 stopped: ${again(all[0].name)}`],
  };
}

// Where a backup named on the command line is: a path, a name in the backups folder, or null.
function fileOf(backup, dir) {
  for (const p of backup.includes('/') ? [path.resolve(backup)] : [path.join(dir, backup), path.resolve(backup)]) if (exists(p)) return p;
  return null;
}

// What a restore that was cut off (the Mac went down) can leave: its copy of the backup, which is
// taken away, and the old database moved aside with its side files still in place. Those go to the
// database they belong to: the newest one set aside without any.
function mend(dataDir) {
  for (const f of fs.readdirSync(dataDir)) {
    const pid = /^\.cut0\.db\.restore-(\d+)-[0-9a-f]{8}(-wal|-shm|-journal)?$/.exec(f)?.[1];
    if (pid && Number(pid) !== process.pid && !running(Number(pid))) fs.rmSync(path.join(dataDir, f), { force: true });
  }
  const at = path.join(dataDir, DB_NAME);
  if (exists(at) || !SIDES.some((s) => exists(at + s))) return;
  const kept = fs.readdirSync(dataDir).filter((f) => /^cut0\.db\.replaced-\d{8}T\d{6}Z(-\d+)?$/.test(f)).sort();
  const to = kept.length ? path.join(dataDir, kept.at(-1)) : null;
  for (const s of SIDES) if (exists(at + s)) fs.renameSync(at + s, to && !exists(to + s) ? to + s : `${at}.left-${stampOf(new Date())}${s}`);
}

const running = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e?.code === 'EPERM'; } };

// opts: backup (a path or a name; without one the backups are listed), dataDir, given (--keys), root,
// backupsDir, replace. onStep is for tests: it is called before each step that changes something.
export async function restore({ backup = null, dataDir: asked, given = null, root = keysRoot(), backupsDir = null, replace = false, onStep = () => {}, onEvents = null, now = () => new Date() }) {
  const dataDir = realOf(asked);
  // Where the backups are: the folder named, else the one this data folder was last started with.
  const folder = path.resolve(backupsDir ?? readRecord(given ? realOf(given) : keyDirOf(dataDir, { root }))?.backups ?? path.join(dataDir, 'backups'));
  const own = ['--data', dataDir, ...(given ? ['--keys', realOf(given)] : []), ...(backupsDir ? ['--backups', folder] : [])];
  const again = (name, ...more) => command('restore', name, ...own, ...more);
  if (!backup) return listed(folder, again);
  const named = fileOf(backup, folder);
  if (!named) return no(`There is no backup at ${backup}${backup.includes('/') ? '' : `, nor in ${folder}`}. ${command('restore', ...own)} lists them.`);
  const source = fs.realpathSync(named);
  const db = path.join(dataDir, DB_NAME);
  if (!fs.statSync(source).isFile()) return no(`${source} is a folder, not a backup: name a cut0-<time>-e<events>.db file.`);
  if (exists(db) && sameFile(source, db)) return no(`${source} is the database itself, not a backup of it.`);

  const newFolder = !exists(dataDir);
  fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  const { release, line } = await holdToWrite(dataDir, given ? realOf(given) : keyDirOf(dataDir, { root }), 'cut0 restore');
  if (line) return no(line);

  // ---------- a copy beside the database, and the checks ----------
  const part = path.join(dataDir, `.${DB_NAME}.restore-${process.pid}-${crypto.randomBytes(4).toString('hex')}`);
  const drop = () => { for (const s of ['', '-journal', ...SIDES]) fs.rmSync(part + s, { force: true }); release(); if (newFolder) try { fs.rmdirSync(dataDir); } catch { /* not empty */ } };
  let read;
  let after;
  try {
    const bad = copyWhole(source, part);
    if (bad) return no(`This backup cannot be used: ${bad}. Nothing was changed. Take another one: ${command('restore', ...own)} lists them.`);
    const folders = keyFolders(root);
    let dir = given ? realOf(given) : keyDirOf(dataDir, { root, folders });
    read = readWhole({ file: part, dir, folders, onEvents });
    if (!read) return no('This backup cannot be used: there is no event in its log. Nothing was changed.');
    if (read.newer) return no(`This cut0 cannot use this backup: ${read.newer} Nothing was changed.`, 'Update this clone (git pull), then run this again.');
    if (read.changedAt !== null) return no(`This backup cannot be used: its log was changed outside cut0 (event ${num(read.changedAt)} shows it). Nothing was changed. Take another one: ${command('restore', ...own)} lists them.`);
    const end = read.ends.last;

    // ---------- what is there now ----------
    const said = compare(db, read.ends, part);
    if (said.same && !replace) return { code: 0, lines: [`The data folder already holds everything this backup does, up to event ${num(end.id)}: nothing was changed.`, `If that database is damaged, put the backup in its place with: ${again(backup, '--replace')}`] };
    if (said.loses && !replace) return no(...said.loses, 'Nothing was changed.', `To put the backup in its place all the same (the database there now is kept beside it): ${again(backup, '--replace')}`);

    // ---------- the key folder this log goes on with ----------
    const key = read.verdict.state === 'whole' ? read.verdict.key : read.survey.runs.at(-1).by;
    const from = typeof key === 'number' ? read.keys[key].dir : null;
    const hasOwn = fs.existsSync(path.join(dir, KEY_FILE));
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
      fs.rmSync(path.join(dir, CHECKPOINT_FILE), { force: true });
      // Other places this log was in before may keep a later head than this backup's end: that is
      // what this command is for, so it is settled here and not asked about at the next start.
      const others = { ...(readRecord(dir)?.others ?? {}) };
      const mine = ownKey(dir);
      for (const f of folders) if (f.dir !== dir && mine && readKey(f.dir)?.equals(mine) && others[f.name] !== 'apart') others[f.name] = readHeadFile(path.join(f.dir, HEAD_FILE))?.hash ?? 'none';
      keepRecord(dir, { data: dataDir, clone: CLONE, log: read.ends.first.hash, whole: read.verdict.state === 'whole', others, moved: readRecord(dir)?.moved ?? null, backups: readRecord(dir)?.backups ?? null }, now());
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
    onStep('done');
    after = { dir, from, aside: had ? aside : null, end };
  } finally { drop(); }
  return { code: 0, lines: tell({ dataDir, given, root, read, ...after, source }) };
}

// Copy a database and its write-ahead log, and make the copy one whole file. Returns what is wrong
// with it, or null. The original is only read.
function copyWhole(source, part) {
  fs.copyFileSync(source, part, fs.constants.COPYFILE_FICLONE);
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

function tell({ dataDir, given, root, read, dir, from, aside, end, source }) {
  const keys = given ? ['--keys', dir] : [];
  const missing = ['proxies', 'posters'].filter((d) => !exists(path.join(dataDir, d)));
  const lines = [`Put back ${path.basename(source)}: ${events(end.id)}, the newest from ${day(end.time)}.`];
  if (aside) lines.push(`The database it replaced is kept as ${aside}. Once you are sure you do not need it, delete that file${SIDES.some((s) => exists(aside + s)) ? ' and the ones beside it that begin with its name' : ''}.`);
  lines.push('A backup holds the database only: the log, and what is built from it. It does not hold proxies, posters, previews, exports, the copies of Final Cut libraries, the lead token or the key folder.'
    + (missing.length ? ` This data folder has no ${missing.join(' or ')}: copy them from the old data folder if you can.` : ''));
  const whole = read.verdict.state === 'whole';
  if (from && whole) {
    lines.push(from === dir ? `Its key is in ${dir}.` : `Its key was found in ${from} and copied into ${dir}.`);
    lines.push(`Start cut0 as usual: ${command('serve', '--data', dataDir, ...keys)}`);
  } else if (whole) {
    lines.push(`It is from before cut0 kept a key. Start cut0 as usual: ${command('serve', '--data', dataDir, ...keys)}`);
  } else if (from) {
    lines.push(`No one key proves all of it, so cut0 does not start on it yet. This says which events are proven, and what can be done: ${command('lost-key', '--data', dataDir, ...keys)}`);
  } else {
    lines.push(`Its key is not on this Mac, so cut0 could not check that it is as it was written, and does not start on it yet. Copy the key folder of the old data folder into ${root} under any name (cut0 doctor there names it), then start cut0 as usual.`);
    lines.push(`If that key is lost for good: ${command('lost-key', '--data', dataDir, ...keys)}`);
  }
  return lines;
}
