// What `cut0 kit` makes on the way to a movie, kept by what it was made of: a shot, a dissolve, the sound of a part, the
// picture of the copy for a phone. The same again is taken from here, so another level makes only the sound and another
// shot only that shot, whichever of the commands asks. One folder for a film, out of sight (renders/.made). Nothing else
// is in it, so it can be thrown away at any time: it is then made anew.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export const MADE_DIR = '.made';
// How a piece is made, beyond what its command says: one made another way before is made again.
const MADE = 1;
const MOST = 20 * 1024 ** 3;
const FRESH_MS = 3600 * 1000;
const NAMED = /^[0-9a-f]{32}\.[a-z0-9]+$/;
const sha = (x) => crypto.createHash('sha256').update(JSON.stringify(x)).digest('hex').slice(0, 32);
// A file as it is now: another size or another date is another file.
const stamp = (f) => { const s = fs.statSync(f, { throwIfNoEntry: false }); return s ? [f, s.size, Math.floor(s.mtimeMs)] : [f, null]; };
// No more than a tenth of what is free on that disk.
const mostHere = (dir) => { try { const s = fs.statfsSync(dir); return Math.min(MOST, (s.bavail * s.bsize) / 10); } catch { return MOST; } };

// force: nothing that was there before is taken. most: how many bytes are kept; fresh: what was used in the last so many
// milliseconds stays, as another command may be at work with it.
export function madeIn(dir, { force = false, most = null, fresh = FRESH_MS } = {}) {
  const used = new Set();
  let makes = 0;
  return {
    // How many were made here, and not taken.
    get makes() { return makes; },
    // The file of what is made of `what` (anything that can be written down) and of `files`: the one that is there, else
    // the one make(to) writes.
    async of(what, files, ext, make) {
      const name = `${sha([MADE, what, [...new Set(files)].map(stamp)])}.${ext}`;
      const file = path.join(dir, name);
      const there = fs.statSync(file, { throwIfNoEntry: false });
      // When it was last taken is written as when it was last read, so that the file itself stays as it was.
      if (there && (!force || used.has(name))) fs.utimesSync(file, Date.now() / 1000, there.mtimeMs / 1000);
      else {
        fs.mkdirSync(dir, { recursive: true });
        const half = path.join(dir, `.${process.pid}-${name}`);
        try { await make(half); fs.renameSync(half, file); makes++; } finally { fs.rmSync(half, { force: true }); }
      }
      used.add(name);
      return file;
    },
    // Throws away the longest unused of them once they are too much, never one that was just taken.
    sweep() {
      let all = [];
      try { all = fs.readdirSync(dir); } catch { return; }
      const now = Date.now();
      const kept = [];
      for (const f of all) {
        const s = fs.statSync(path.join(dir, f), { throwIfNoEntry: false });
        if (!s) continue;
        // Half a file, of a command that was stopped.
        if (!NAMED.test(f)) { if (f.startsWith('.') && now - s.mtimeMs > 24 * FRESH_MS) fs.rmSync(path.join(dir, f), { force: true }); continue; }
        kept.push({ f, bytes: s.size, at: s.atimeMs });
      }
      let bytes = kept.reduce((n, x) => n + x.bytes, 0);
      const upTo = most ?? mostHere(dir);
      for (const x of kept.sort((a, b) => a.at - b.at)) {
        if (bytes <= upTo) break;
        if (used.has(x.f) || now - x.at < fresh) continue;
        fs.rmSync(path.join(dir, x.f), { force: true });
        bytes -= x.bytes;
      }
    },
  };
}
