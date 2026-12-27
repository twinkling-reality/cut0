// A backup, packed: the database as zstd writes it, about a sixth of its size, with a label in front that says
// what is in it, so that a list of backups opens none of them. The file ends in .db.zst and is read by any zstd
// (zstd -d <file>): the label is what zstd calls a skippable frame.
//
// The label is { size, bytes, whole, first, last, marks }: how large the database is and how large this file,
// whether its log held together when it was packed, the first and last event as { id, hash }, and of the other
// backups of the same log that were beside it the last event of each that is also in this one. It has a fixed
// length, since the size of the file is known only once it is written.
import fs from 'node:fs';
import { Writable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { pipeline } from 'node:stream/promises';
import zlib from 'node:zlib';

export const PACKED = /\.db\.zst$/;
const FRAME = 0x184d2a50;
const LABEL = 16 * 1024;
const FRONT = 8 + LABEL;
const { ZSTD_c_compressionLevel, ZSTD_c_checksumFlag, ZSTD_c_enableLongDistanceMatching, ZSTD_c_windowLog, ZSTD_d_windowLogMax } = zlib.constants;
// Zstd's own checksum tells a changed byte. That the end is missing it does not say: the size in the label does.
const WINDOW = 27;
const chunks = { highWaterMark: 1 << 20 };

const labelled = (label) => {
  const text = Buffer.from(JSON.stringify(label));
  if (text.length > LABEL) throw new Error('the label of a packed backup is too long');
  const front = Buffer.alloc(FRONT, 0x20);
  front.writeUInt32LE(FRAME, 0);
  front.writeUInt32LE(LABEL, 4);
  text.copy(front, 8);
  return front;
};

// The label of a packed backup, or null when the file is none, is cut short or cannot be read.
export function labelOf(file) {
  let fd = null;
  try {
    fd = fs.openSync(file, 'r');
    const front = Buffer.alloc(FRONT);
    if (fs.readSync(fd, front, 0, FRONT, 0) !== FRONT || front.readUInt32LE(0) !== FRAME || front.readUInt32LE(4) !== LABEL) return null;
    const label = JSON.parse(front.toString('utf8', 8).trimEnd());
    return label.bytes === fs.fstatSync(fd).size ? label : null;
  } catch { return null; } finally { if (fd !== null) fs.closeSync(fd); }
}

// Pack a database into a new file. Its bytes are on the disk when this is through.
export async function pack(from, to, label) {
  const size = fs.statSync(from).size;
  // As many marks as fit: the newest are the ones that are asked for.
  const said = { ...label, size, marks: (label.marks ?? []).slice(0, 100) };
  fs.writeFileSync(to, labelled({ ...said, bytes: 0 }), { mode: 0o600, flag: 'wx' });
  const zstd = zlib.createZstdCompress({ params: { [ZSTD_c_compressionLevel]: 3, [ZSTD_c_checksumFlag]: 1, [ZSTD_c_enableLongDistanceMatching]: 1, [ZSTD_c_windowLog]: WINDOW } });
  await pipeline(fs.createReadStream(from, chunks), zstd, fs.createWriteStream(to, { flags: 'a' }));
  const fd = fs.openSync(to, 'r+');
  try {
    const front = labelled({ ...said, bytes: fs.fstatSync(fd).size });
    fs.writeSync(fd, front, 0, FRONT, 0);
    fs.fsyncSync(fd);
  } finally { fs.closeSync(fd); }
}

// Read a packed backup through, into `out` (a stream). Throws when it is damaged or not all there.
async function through(file, out, { signal } = {}) {
  const label = labelOf(file);
  if (!label) throw Object.assign(new Error('it is not all there, or not a backup cut0 packed'), { damaged: true });
  let n = 0;
  const zstd = zlib.createZstdDecompress({ params: { [ZSTD_d_windowLogMax]: WINDOW } });
  zstd.on('data', (c) => { n += c.length; });
  try { await pipeline(fs.createReadStream(file, { ...chunks, start: FRONT }), zstd, out, { signal }); } catch (e) {
    if (String(e?.code).startsWith('ZSTD_')) throw Object.assign(new Error('it is damaged'), { damaged: true });
    throw e;
  }
  if (n !== label.size) throw Object.assign(new Error('its end is missing'), { damaged: true });
  return label;
}

export const unpack = (file, to) => through(file, fs.createWriteStream(to, { flags: 'wx', mode: 0o600 }));

// Whether a packed backup can be read, looked at for budgetMs: gives its label, or throws what is wrong. Of one
// that takes longer than that, nothing was wrong as far as it was read.
export async function lookThrough(file, { budgetMs = 2000 } = {}) {
  const signal = AbortSignal.timeout(budgetMs);
  try { return await through(file, new Writable({ write(c, e, done) { done(); } }), { signal }); } catch (e) {
    if (signal.aborted && !e.damaged) return labelOf(file);
    throw e;
  }
}

// Whether a packed backup unpacks to exactly this database.
export async function packedSame(file, db) {
  const fd = fs.openSync(db, 'r');
  let at = 0;
  let same = true;
  try {
    await through(file, new Writable({
      write(c, e, done) {
        const was = Buffer.allocUnsafe(c.length);
        same &&= fs.readSync(fd, was, 0, c.length, at) === c.length && was.equals(c);
        at += c.length;
        done();
      },
    }));
    return same && at === fs.fstatSync(fd).size;
  } catch (e) { if (e.damaged) return false; throw e; } finally { fs.closeSync(fd); }
}

// node src/packed.mjs <backup> <new file>: the database in it, for one who puts a backup in by hand. It never writes
// over a file that is there.
if (process.argv[1] && fs.existsSync(process.argv[1]) && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [from, to] = process.argv.slice(2);
  if (!from || !to) { console.error('Say which backup, and the new file: node src/packed.mjs <backup> <new file>'); process.exit(2); }
  try { await unpack(from, to); } catch (e) { if (e.code !== 'EEXIST') fs.rmSync(to, { force: true }); console.error(e.code === 'EEXIST' ? `${to} is already there: nothing was written.` : `Nothing was unpacked: ${e.message}`); process.exit(1); }
}
