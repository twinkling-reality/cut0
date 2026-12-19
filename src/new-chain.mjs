// When the key of a log is lost for good: what the log can still prove, and a new chain from here.
//
// Every event is chained under a key kept outside the data folder, so without that key the log
// cannot be checked, and cut0 does not start on it. `cut0 lost-key` reads the whole log with every
// key it can find and says what it found. With --start-new-chain, and never otherwise, it makes a
// new key and writes one event of kind "chain": how many events came before it, the hash of the last
// of them, and one SHA-256 digest over all of them exactly as they are stored. That event and all
// after it are under the new key. From then on (verifyChain in store-chain.mjs):
//   - a change to any event after it is noticed, and which event it was;
//   - a change to any event before it is noticed, as the digest no longer holds, but not which one;
//   - whether an event before it was changed while the key was lost cannot be known, then or later.
// Nothing is taken out of the log and nothing in it is rewritten.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { openStore, DAEMON, readHeadFile } from './store.mjs';
import { writeFileAtomic } from './io-safe.mjs';
import { hashAt, logEnds, newerLog, openToRead, surveyLog, turnHolds, verdictOf } from './log-check.mjs';
import { CLONE, DB_NAME, HEAD_FILE, command, keepRecord, keyDirOf, keyFolderHint, keyFolders, keysRoot, copyOf, lastKeyFolder, noteKeyFolder, notShared, otherWith, ownKey, readKey, readRecord, realOf, shutKey, unusedName, writeNewKey } from './key-folder.mjs';
import { holdToWrite } from './in-use.mjs';

const num = (n) => n.toLocaleString('en-US');
const events = (from, to) => (from === to ? `event ${num(from)}` : `events ${num(from)} to ${num(to)}`);
const upper = (s) => s[0].toUpperCase() + s.slice(1);

// A whole log read with every key this Mac's key folders hold, each key once and `dir`'s own first:
// { ends, keys: [{dir, key, record}], own, survey, verdict, changedAt }. Null when there is no log.
// changedAt: the first event that shows the log was changed outside cut0, or null.
// shut: the first key that is there and cannot be read, when the log is not proven without it, or when
// it is `dir`'s own.
// Of a log a newer cut0 wrote only { ends, newer }: what it is, in words.
export function readWhole({ file, dir, folders, onEvents = null }) {
  const ends = logEnds(file);
  if (!ends) return null;
  const newer = newerLog(file);
  if (newer) return { ends, newer };
  const keys = [];
  const closed = [];
  for (const f of [{ dir, record: readRecord(dir) }, ...folders.filter((x) => x.dir !== dir)]) {
    const key = f.dir === dir ? ownKey(dir) : readKey(f.dir);
    const shut = key ? null : shutKey(f.dir);
    if (shut) closed.push(shut);
    if (key && !keys.some((k) => k.key.equals(key))) keys.push({ dir: f.dir, record: f.record, key });
  }
  const db = openToRead(file);
  let survey;
  try { survey = surveyLog(db, keys.map((k) => k.key), { onEvents }); } finally { db.close(); }
  const verdict = verdictOf(survey);
  // A key that once proved this very log from end to end, and now does not: the log is not what it was.
  // One that began a new chain in a copy of it never proved this one.
  const ofCopy = (k) => k.dir !== dir && k.record?.began && hashAt(file, k.record.began.id) !== k.record.began.hash;
  const proved = keys.some((k) => k.record?.whole && k.record.log === ends.first.hash && !ofCopy(k));
  return {
    ends, keys, own: keys[0]?.dir === dir, survey, verdict, shut: closed[0]?.dir === dir || verdict.state !== 'whole' ? closed[0] ?? null : null,
    changedAt: verdict.state === 'changed' ? verdict.at : verdict.state === 'lost' && proved ? verdict.from : null,
  };
}

// What cut0 can find out about the log of a data folder and its keys. Changes nothing. Returns
// { state, dataDir, dir, root, survey, ... }; state is one of:
//   none       there is no log                  whole    its key is here and fits: nothing is lost
//   elsewhere  its key is in another folder     changed  it was changed outside cut0: not a lost key
//   cut        events are missing at its end    taken    the key folder belongs to another log
//   apart      it is another copy of the log than the one the head kept here is of
//   headless   its key fits, and the head kept beside the key is gone
//   lost       the only way on is a new chain
//   shared     its key fits, and the key folder is the one of another data folder that is there
//   newer      a newer cut0 wrote it: this one cannot tell
//   shut       a key is there and cannot be read: not a lost one
//   turned     a new chain was begun in it, with a key cut0 does not find
export function lookAtLog({ dataDir: asked, given = null, root = keysRoot(), onEvents = null }) {
  const dataDir = realOf(asked);
  const file = path.join(dataDir, DB_NAME);
  const folders = keyFolders(root);
  const dir = given ? realOf(given) : keyDirOf(dataDir, { root, folders });
  const base = { dataDir, dir, root, given: !!given };
  const read = readWhole({ file, dir, folders, onEvents });
  if (!read) return { ...base, state: 'none' };
  if (read.newer) return { ...base, state: 'newer', newer: read.newer };
  const { ends, keys, own, survey, verdict } = read;
  const found = { ...base, ends, keys: keys.map((k) => k.dir), searched: folders.filter((f) => f.dir !== dir).length, survey, verdict, own };
  if (read.shut) return { ...found, state: 'shut', shut: read.shut.line };
  if (read.changedAt !== null) {
    const turn = read.changedAt === ends.turn?.id ? turnHolds(file) : null;
    return turn ? { ...found, state: 'turned', turn } : { ...found, state: 'changed', at: read.changedAt };
  }
  const head = own ? readHeadFile(path.join(dir, HEAD_FILE)) : null;
  const fits = own && survey.runs.at(-1).by === 0;
  const shared = fits ? notShared(dir, dataDir, { log: ends.first.hash, root }) : null;
  if (shared) return { ...found, state: 'shared', shared };
  if (fits && head?.id > 0 && hashAt(file, head.id) !== head.hash) return { ...found, state: head.id > ends.last.id ? 'cut' : 'apart', head };
  if (fits && !head) return { ...found, state: 'headless' };
  if (verdict.state === 'whole') {
    if (verdict.key === null || fits) return { ...found, state: 'whole' };
    return { ...found, state: 'elsewhere', where: keys[verdict.key].dir };
  }
  // A key here that made none of these events. It is this log's only when its head is: the one an
  // earlier try at a new chain left behind. Any other is the key of another log, and is kept.
  if (own && !fits && !(head?.id === ends.last.id && head.hash === ends.last.hash)) {
    return given ? { ...found, state: 'taken' } : { ...found, state: 'lost', dir: unusedName(dir), fits: false, reuse: false };
  }
  return { ...found, state: 'lost', fits, reuse: own };
}

// What the runs of a survey say, one line each.
function runLines(look) {
  return look.survey.runs.map((r) => {
    const which = upper(events(r.from, r.to));
    if (r.by === 'none') return `  ${which}: made with a key cut0 does not have.`;
    if (r.by === 'hash') return `  ${which}: from before cut0 kept a key; each is as its own SHA-256 says.`;
    if (r.by === 'kept') return `  ${which}: from before an earlier new chain, and as they were when it began.`;
    if (r.by === 'changed') return `  ${which}: not as cut0 wrote them.`;
    return `  ${which}: proven by the key in ${look.keys[r.by]}.`;
  });
}

// The command's answer without --start-new-chain, or why it cannot go on: { code, lines }.
export function explain(look) {
  const { dataDir, dir, root } = look;
  const where = given(look) ? ['--keys', dir] : [];
  const start = command('serve', '--data', dataDir, ...where);
  if (look.state === 'none') return { code: 2, lines: [`There is no event log in ${dataDir}: give the data folder with --data <folder>.`] };
  if (look.state === 'newer') return { code: 2, lines: [`This cannot be told by this cut0: ${look.newer} Nothing was changed.`, 'Update this clone (git pull), then run this again.'] };
  if (look.state === 'whole') return { code: 0, lines: [`The key of this log is not lost: it is in ${dir}, and it proves all ${num(look.ends.last.id)} events.`, `Start cut0 as usual: ${start}`] };
  if (look.state === 'elsewhere') return { code: 0, lines: [`The key of this log is not lost: it is in ${look.where}, and it proves all ${num(look.ends.last.id)} events.`, look.given && !otherWith(look.where, dataDir, look.ends.first.hash) ? `Start cut0 with it: ${command('serve', '--data', dataDir, '--keys', look.where)}` : `Start cut0 as usual, and it finds it: ${command('serve', '--data', dataDir)}`] };
  if (look.state === 'shared') return { code: 2, lines: [`The key of this log is not lost. ${look.shared.line}`, look.shared.fix] };
  const restore = `Put a backup from before that in its place: ${command('restore', '--data', dataDir, ...where)} lists them.`;
  if (look.state === 'changed') return { code: 2, lines: [`This is not a lost key: the log in ${dataDir} was changed outside cut0, at ${events(look.at, look.at)} first.`, ...runLines(look), restore, 'No new chain is started on a log that was changed.'] };
  if (look.state === 'shut') return { code: 2, lines: [`This is not a lost key: ${look.shut}`, 'Nothing was changed.'] };
  if (look.state === 'turned') {
    return {
      code: 2, lines: [
        `A new chain was begun in this log at event ${num(look.turn.id)} (${look.turn.time}), with a key that is not in ${dir}. Nothing was changed outside cut0: that key is in the key folder this command was given then.`,
        `Start cut0 with that folder: ${command('serve', '--data', dataDir, '--keys', '<that key folder>')}.${keyFolderHint(dataDir, dir, root)}`,
        `If it is gone for good, put back a backup from before event ${num(look.turn.id)}: ${command('restore', '--data', dataDir, ...where)} lists them.`,
      ],
    };
  }
  if (look.state === 'cut') return { code: 2, lines: [`This is not a lost key: the log ends at event ${num(look.ends.last.id)}, and the head kept in ${dir} is event ${num(look.head.id)}: events were cut off its end, or this is an older copy of it.`, 'If the log went on in another place, use the one there.', restore] };
  if (look.state === 'apart') {
    return {
      code: 2, lines: [
        `This is not a lost key: it is in ${dir}, and it proves all ${num(look.ends.last.id)} events. They are not the ones that cut0 last wrote here: this is a copy of the log that went on by itself.`,
        `If it is the one you want, start with it once so: ${command('serve', '--data', dataDir, ...where, '--accept-log')}`, `If not: ${restore[0].toLowerCase()}${restore.slice(1)}`,
      ],
    };
  }
  if (look.state === 'headless') {
    return {
      code: 2, lines: [
        `The key of this log is not lost: it is in ${dir}, and it proves all ${num(look.ends.last.id)} events. ${HEAD_FILE}, which cut0 keeps beside it, is missing or cannot be read, so it cannot tell whether later events were cut off the end.`,
        `Put ${HEAD_FILE} back from your copy of the key folder. If you have none, and the newest event, from ${look.ends.last.time}, is the last you remember, start once so: ${command('serve', '--data', dataDir, ...where, '--accept-log')}`,
      ],
    };
  }
  if (look.state === 'taken') return { code: 2, lines: [`The key in ${dir} made none of this log's events and belongs to another log, so it is left alone.`, 'Name an empty folder for the new key: --keys <folder>.'] };
  const n = look.ends.last.id;
  const copy = copyOf(dataDir, root);
  const go = command('lost-key', '--data', dataDir, ...where, '--start-new-chain');
  const lines = [
    `The log in ${dataDir} holds ${num(n)} events. cut0 looked for its key in ${look.own || look.keys.length ? 'its key folder' : dir} and in ${look.searched} other key ${look.searched === 1 ? 'folder' : 'folders'} in ${root}.`,
    ...runLines(look),
    '',
    look.verdict.state === 'two' ? 'All of it is proven, but by two keys, and a start checks a log with one.' : copy ? copy : 'If you have that key folder anywhere (the old Mac, a backup of your home folder), nothing is lost:',
    ...(look.verdict.state === 'two' || copy ? [] : [`copy it into ${root} under any name and start cut0 as usual, or name it with --keys <folder>.${keyFolderHint(dataDir, dir, root)}`]),
    ...(look.fits && look.verdict.state === 'lost' ? ['', `The key here made the events from ${num(look.verdict.to + 1)} on. That is so when cut0 was once started with --accept-log after its key was lost. If that never happened, the earlier events were changed, and a backup is the way back, not a new chain.`] : []),
    '',
    copy ? 'This is what a new chain means, for the copy alone:' : 'If it is gone for good, cut0 can start a new chain. This is what it means:',
    '  Nothing is taken out of the log. All of it stays, and is used as before.',
    `  ${upper(events(1, n))} can no longer be proven. Whether one of them was changed before today cannot be known, now or later.`,
    '  From then on every change is noticed again. For a later event cut0 says which one it was; for one of',
    `  the ${num(n)} earlier ones it says that one was changed, and not which.`,
    '  It is written into the log for good, and cannot be undone.',
    `To do it, with cut0 stopped: ${go}`,
  ];
  return { code: 2, lines };
}
const given = (look) => look.given;

// `cut0 lost-key`: says what is so, and with `start` begins the new chain. Returns { code, lines }.
// The new chain is begun with both folders held from before the look on, so no cut0 writes meanwhile.
export async function lostKey({ dataDir, given: named = null, root = keysRoot(), start = false, onEvents = null, log = () => {}, now = () => new Date() }) {
  // A name nobody used before is a slip; a key folder that was used and is gone is what this is for.
  if (named && !fs.existsSync(named) && lastKeyFolder(realOf(dataDir)) !== realOf(named)) return { code: 2, lines: [`There is no key folder at ${path.resolve(named)}: see that its name is right. Nothing was changed.${keyFolderHint(realOf(dataDir), realOf(named), root)}`, 'To start a new chain with its key in a new folder, make that folder first.'] };
  const look = () => lookAtLog({ dataDir, given: named, root, onEvents });
  if (!start || !fs.existsSync(path.join(dataDir, DB_NAME))) return explain(look());
  const { release, line } = await holdToWrite(dataDir, named ? realOf(named) : keyDirOf(realOf(dataDir), { root }), 'cut0 lost-key');
  if (line) return { code: 2, lines: [line] };
  try {
    const found = look();
    return found.state === 'lost' ? beginChain(found, { log, now, root }) : explain(found);
  } finally { release(); }
}

function beginChain(look, { log, now, root }) {
  const file = path.join(look.dataDir, DB_NAME);
  const { dir, survey } = look;
  const end = { id: look.ends.last.id, hash: look.ends.last.hash };
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  fs.chmodSync(dir, 0o700);
  const headFile = path.join(dir, HEAD_FILE);
  const writeHead = (h) => writeFileAtomic(headFile, `${JSON.stringify({ id: h.id, hash: h.hash })}\n`, { mode: 0o600, fsync: true, syncDir: true });
  // The head before the key: a try cut short here is taken up again by the next one.
  const key = look.reuse ? ownKey(dir) : crypto.randomBytes(32);
  writeHead(end);
  if (!look.reuse) writeNewKey(dir, key);
  let began;
  const store = openStore(file, { key, keyDir: dir, verifyFull: true, onHead: writeHead });
  try {
    const at = store.head();
    if (at.id !== end.id || at.hash !== end.hash) throw new Error('the log moved on while it was being read: run this again.');
    const how = { none: 'unknown key', hash: 'SHA-256', kept: 'an earlier new chain' };
    store.appendEvents([{
      env: { ...DAEMON, class: 'N' }, kind: 'chain',
      payload: { v: 1, why: 'the key of the events before this one was lost', events: end.id, last: end.hash, digest: survey.digest, found: survey.runs.slice(0, 100).map((r) => ({ from: r.from, to: r.to, by: how[r.by] ?? 'a key cut0 had' })) },
    }]);
    began = { id: end.id + 1, hash: hashAt(file, end.id + 1) };
    const chain = store.verifyChain();
    if (!chain.ok) throw new Error(`the new chain does not hold (event ${chain.bad}). Nothing was taken out of the log; run this again.`);
    const views = store.rebuildViews();
    if (views.changed.length) log(`views rebuilt from the log; these differed from it: ${views.changed.join(', ')}`);
  } finally { store.close(); }
  keepRecord(dir, { data: look.dataDir, clone: CLONE, log: look.ends.first.hash, whole: true, others: readRecord(dir)?.others ?? {}, moved: null, began, backups: readRecord(dir)?.backups ?? null }, { root, now: now() });
  try { noteKeyFolder(look.dataDir, dir); } catch { /* for words only: the next start notes it */ }
  return {
    code: 0,
    lines: [
      `A new chain starts at event ${num(end.id + 1)}. The ${num(end.id)} events before it are all still there; what they were before today can no longer be proven.`,
      `Its key is in ${dir}. Keep a copy of that folder somewhere other than this disk, away from the backups.`,
      `Start cut0 as usual: ${command('serve', '--data', look.dataDir, ...(look.given ? ['--keys', dir] : []))}. The board needs a new link: ${command('board-link', '--data', look.dataDir, ...(look.given ? ['--keys', dir] : []))}`,
    ],
  };
}
