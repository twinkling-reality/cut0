// The database as this cut0 left it: what a start needs to know to open at once after cut0 was ended without a
// stop, and to read a long log through while the person already works.
//
// While cut0 runs, and nothing but cut0 has written to the database since its log and tables were last checked,
// it keeps in the key folder what the system says of the two files it writes: which files they are, their size, and
// when they were last written to and changed in any way, to the nanosecond. It is signed with the log's key,
// with the newest event. A start that finds the files to be the very same ones, unchanged, knows that nobody
// wrote to them in between: whoever does changes that last time, and cannot set it back. So the start may show
// what is there, and the check of every event and every table goes on beside it (store.checkBeside). Anything
// else, a Mac that was started again in between included, and all of it is checked first.
//
// What only that later check can find is a disk that gives back other bytes than were written, a change by
// somebody who also set this Mac's clock, and bytes that somebody wrote into the file past SQLite in the same
// second in which cut0 wrote to it too (store.mjs, onlyOurs).
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { readRegularNoFollow, writeFileAtomic } from './io-safe.mjs';
import { SCHEMA_HASH } from './store-schema.mjs';

export const LEFT_FILE = 'as-left.json';
const VERSION = 1;
const DOMAIN = 'cut0.as-left.v1';
// When this Mac was started, in seconds. A clock that is set moves it, and then all is checked first.
const booted = () => Math.round(Date.now() / 1000 - os.uptime());
const NEAR_S = 3;

// A disk that keeps times to a hundredth of a second or worse (HFS+, exFAT) shows two changes in one moment as one,
// and exFAT lets anybody set back the time of the last change. Its times are all round, and it is not gone by.
const FINE_NS = 10_000_000n;

// What the system says of the database and its write-ahead log, or null when either is not a plain file or its
// times say too little. One that is empty is as good as none.
export function filesNow(file) {
  const of = (f, must) => {
    const st = fs.lstatSync(f, { bigint: true, throwIfNoEntry: false });
    if (!st || (!must && st.isFile() && st.size === 0n)) { if (must) throw new Error('not there'); return null; }
    if (!st.isFile() || st.ctimeNs % FINE_NS === 0n) throw new Error('not a file whose times say when it was changed');
    return [st.dev, st.ino, st.size, st.mtimeNs, st.ctimeNs].map(String);
  };
  try {
    const journal = fs.lstatSync(`${file}-journal`, { throwIfNoEntry: false });
    return journal ? null : [of(file, true), of(`${file}-wal`, false)];
  } catch { return null; }
}
export const sameFiles = (a, b) => !!a && !!b && JSON.stringify(a) === JSON.stringify(b);

const sign = (key, m) => crypto.createHmac('sha256', key).update(`${DOMAIN}\n${JSON.stringify([m.v, m.id, m.hash, m.keyed, m.schema, m.booted, m.files])}`).digest('hex');

export function writeLeft(keyDir, key, { head, keyed, files }) {
  const m = { v: VERSION, id: head.id, hash: head.hash, keyed, schema: SCHEMA_HASH, booted: booted(), files };
  writeFileAtomic(path.join(keyDir, LEFT_FILE), `${JSON.stringify({ ...m, hmac: sign(key, m) })}\n`, { mode: 0o600, fsync: false });
}
export function removeLeft(keyDir) { fs.rmSync(path.join(keyDir, LEFT_FILE), { force: true }); }

// What was kept, when it is this cut0's, for this log's key, and the files are as they were: { id, hash, keyed,
// files }. Asked before anything opens the database to write.
export function readLeft(keyDir, key, file) {
  try {
    const m = JSON.parse(readRegularNoFollow(path.join(keyDir, LEFT_FILE), { minBytes: 1, maxBytes: 8192, sameUid: true, modeMask: 0o077, encoding: 'utf8' }));
    if (m?.v !== VERSION || m.schema !== SCHEMA_HASH || !Number.isSafeInteger(m.id) || typeof m.hmac !== 'string') return null;
    const hmac = sign(key, m);
    if (hmac.length !== m.hmac.length || !crypto.timingSafeEqual(Buffer.from(hmac), Buffer.from(m.hmac))) return null;
    if (Math.abs(m.booted - booted()) > NEAR_S || !sameFiles(m.files, filesNow(file))) return null;
    return m;
  } catch { return null; }
}
