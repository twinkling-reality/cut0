// Safe local file I/O primitives and bounded streaming line framing.
// All opens use O_NOFOLLOW | O_NONBLOCK and verify file type, ownership, mode, and size on the open
// file descriptor so symlinks are never followed and FIFOs never block the event loop.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export const READ_NOFOLLOW_FLAGS = fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | (fs.constants.O_NONBLOCK ?? 0);

function ioError(code, message) {
  const err = new Error(message);
  err.code = code;
  return err;
}

function readBounded(fd, stSize, maxBytes, minBytes) {
  const cap = Number.isFinite(maxBytes) ? maxBytes : null;
  if (cap === null) {
    const buf = fs.readFileSync(fd);
    if (buf.length < minBytes) throw ioError('EIO_TOO_SMALL', 'file smaller than minimum size');
    return buf;
  }
  const initial = Math.min(Number(stSize), cap);
  const chunks = [];
  let total = 0;
  let chunkSize = Math.max(4096, Math.min(65536, initial + 1));
  for (;;) {
    const want = Math.min(chunkSize, cap - total + 1);
    const buf = Buffer.allocUnsafe(want);
    const n = fs.readSync(fd, buf, 0, want, null);
    if (n <= 0) break;
    total += n;
    if (total > cap) throw ioError('EIO_TOO_LARGE', 'file exceeds maximum size');
    chunks.push(n === want ? buf : buf.subarray(0, n));
    chunkSize = Math.min(65536, chunkSize * 2);
  }
  if (total < minBytes) throw ioError('EIO_TOO_SMALL', 'file smaller than minimum size');
  return chunks.length === 1 ? chunks[0] : Buffer.concat(chunks, total);
}

// Open a regular file without following symlinks or blocking on FIFOs, verifying optional bounds on
// the open descriptor. By default returns { fd, stat } and the caller owns closing fd; when
// buffer: true or encoding is set, reads safely up to maxBytes, closes fd, and returns Buffer/string.
export function openRegularNoFollow(file, {
  minBytes = 0,
  maxBytes = Infinity,
  sameUid = false,
  noGroupWorldWrite = false,
  modeMask = 0,
  bigint = false,
  buffer = false,
  encoding = null,
} = {}) {
  const fd = fs.openSync(file, READ_NOFOLLOW_FLAGS);
  const shouldRead = buffer || encoding !== null;
  let keepOpen = false;
  try {
    const stat = bigint ? fs.fstatSync(fd, { bigint: true }) : fs.fstatSync(fd);
    if (!stat.isFile()) throw ioError('EIO_NOT_REGULAR', 'not a regular file');
    const size = bigint ? stat.size : Number(stat.size);
    if (minBytes > 0 && (bigint ? size < BigInt(minBytes) : size < minBytes)) {
      throw ioError('EIO_TOO_SMALL', 'file smaller than minimum size');
    }
    if (Number.isFinite(maxBytes) && (bigint ? size > BigInt(maxBytes) : size > maxBytes)) {
      throw ioError('EIO_TOO_LARGE', 'file exceeds maximum size');
    }
    if (sameUid && typeof process.getuid === 'function') {
      const uid = bigint ? Number(stat.uid) : stat.uid;
      if (uid !== process.getuid()) throw ioError('EIO_UID', 'file belongs to another user');
    }
    const mode = bigint ? Number(stat.mode) : stat.mode;
    if (noGroupWorldWrite && (mode & 0o022) !== 0) {
      throw ioError('EIO_MODE', 'file is group- or world-writable');
    }
    if (modeMask && (mode & modeMask) !== 0) {
      throw ioError('EIO_MODE', 'file permissions are too broad');
    }
    if (shouldRead) {
      const data = readBounded(fd, stat.size, maxBytes, minBytes);
      return encoding ? data.toString(encoding) : data;
    }
    keepOpen = true;
    return { fd, stat };
  } finally {
    if (!keepOpen) {
      try { fs.closeSync(fd); } catch { /* ignore */ }
    }
  }
}

// Convenience wrapper that always reads and closes the file descriptor, returning Buffer or string.
export function readRegularNoFollow(file, opts = {}) {
  return openRegularNoFollow(file, { buffer: !opts.encoding, ...opts });
}

// Write a file atomically via a unique sibling temp file opened with O_CREAT | O_EXCL | O_NOFOLLOW,
// full write loop, fchmod, optional fsync, rename, and optional parent directory fsync.
export function writeFileAtomic(file, data, {
  mode = 0o600,
  encoding = 'utf8',
  fsync = true,
  syncDir = false,
} = {}) {
  const dir = path.dirname(file);
  const base = path.basename(file);
  const tmp = path.join(dir, `.${base}.tmp-${process.pid}-${crypto.randomBytes(6).toString('hex')}`);
  const buf = Buffer.isBuffer(data) ? data : Buffer.from(String(data), encoding);
  let fd = null;
  try {
    fd = fs.openSync(tmp, fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL | fs.constants.O_NOFOLLOW, mode);
    for (let off = 0; off < buf.length;) {
      const written = fs.writeSync(fd, buf, off, buf.length - off, off);
      if (written <= 0) throw new Error('short write');
      off += written;
    }
    fs.fchmodSync(fd, mode);
    if (fsync) fs.fsyncSync(fd);
    fs.closeSync(fd);
    fd = null;
    fs.renameSync(tmp, file);
    if (syncDir) {
      let dfd = null;
      try {
        dfd = fs.openSync(dir, fs.constants.O_RDONLY);
        fs.fsyncSync(dfd);
      } catch { /* best-effort directory sync */ } finally {
        if (dfd !== null) try { fs.closeSync(dfd); } catch { /* ignore */ }
      }
    }
  } catch (e) {
    if (fd !== null) try { fs.closeSync(fd); } catch { /* ignore */ }
    try { fs.unlinkSync(tmp); } catch { /* ignore */ }
    throw e;
  }
}

// Streaming newline-delimited reader with a strict per-line byte ceiling checked before copying.
export function createBoundedLineReader({ maxBytes, onLine, onOverflow = () => {}, shouldStop = () => false }) {
  let chunks = [];
  let buffered = 0;
  let overflowed = false;

  const triggerOverflow = () => {
    overflowed = true;
    chunks = [];
    buffered = 0;
    onOverflow();
  };

  return {
    get overflowed() { return overflowed; },
    push(chunk) {
      if (overflowed || shouldStop()) return;
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk), 'utf8');
      let start = 0;
      for (;;) {
        const nl = buf.indexOf(0x0a, start);
        if (nl < 0) {
          const rem = buf.subarray(start);
          if (buffered + rem.length > maxBytes) { triggerOverflow(); return; }
          if (rem.length) { chunks.push(rem); buffered += rem.length; }
          return;
        }
        const part = buf.subarray(start, nl);
        if (buffered + part.length > maxBytes) { triggerOverflow(); return; }
        let lineBuf = chunks.length ? Buffer.concat([...chunks, part], buffered + part.length) : part;
        chunks = [];
        buffered = 0;
        if (lineBuf.length && lineBuf[lineBuf.length - 1] === 0x0d) lineBuf = lineBuf.subarray(0, lineBuf.length - 1);
        onLine(lineBuf.toString('utf8'));
        if (overflowed || shouldStop()) return;
        start = nl + 1;
        if (start >= buf.length) return;
      }
    },
    end() {
      if (overflowed || shouldStop() || !buffered) return;
      let lineBuf = chunks.length === 1 ? chunks[0] : Buffer.concat(chunks, buffered);
      chunks = [];
      buffered = 0;
      if (lineBuf.length && lineBuf[lineBuf.length - 1] === 0x0d) lineBuf = lineBuf.subarray(0, lineBuf.length - 1);
      onLine(lineBuf.toString('utf8'));
    },
  };
}
