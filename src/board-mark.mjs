// The mark of the page's files: one short text that is another when any of them is. The stream's hello
// carries it (stream.mjs), so a page left open while cut0 was started again with other files can say
// that it needs opening again. It is of what the files hold, not of their dates, so the same files put
// back or touched are the same page. They are read again only when a size or a date changed.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { readRegularNoFollow } from './io-safe.mjs';

// A page is a few dozen files; a folder that holds more than this has no mark, and nothing is said.
const MOST = 2000;

// `kinds`: the endings a page's file has ({ '.js': ... }). Returns the function that gives the mark,
// or null where the folder cannot be read.
export function markOf(dir, kinds) {
  let was = { key: null, mark: null };
  return () => {
    try {
      const files = fs.readdirSync(dir, { recursive: true, withFileTypes: true })
        .filter((f) => f.isFile() && Object.hasOwn(kinds, path.extname(f.name).toLowerCase()))
        .map((f) => path.relative(dir, path.join(f.parentPath, f.name)))
        .filter((f) => !f.split(path.sep).some((x) => x.startsWith('.'))).sort();
      if (files.length > MOST) return null;
      const key = files.map((f) => { const s = fs.statSync(path.join(dir, f)); return `${f} ${s.size} ${s.mtimeMs}`; }).join('\n');
      if (key !== was.key) {
        const hash = crypto.createHash('sha256');
        for (const f of files) hash.update(`${f}\0`).update(crypto.createHash('sha256').update(readRegularNoFollow(path.join(dir, f))).digest());
        was = { key, mark: hash.digest('hex').slice(0, 16) };
      }
      return was.mark;
    } catch { return null; }
  };
}
