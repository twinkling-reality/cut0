// A folder for what is half made, right beside what it becomes (`.kit-join-4711-x8Yq2b`), so that it only has to be renamed.
// Whoever makes it takes it away again. A program that is ended in the middle, when the Mac is short of memory or is
// turned off, cannot do that, and a whole film may lie in there: so its name has the number of the program, and the next one that
// makes something here takes away what belongs to none that still runs.
import fs from 'node:fs';
import path from 'node:path';

const OURS = /^\.kit-(?:join|phone|instead|part-.+?)-(?:(\d+)-)?[A-Za-z0-9]{6}$/;
const DAY_MS = 24 * 3600 * 1000;
const runs = (pid) => { try { process.kill(pid, 0); return true; } catch (x) { return x.code === 'EPERM'; } };

// What is left in `dir` of programs that are gone. A name without a number is of a cut0 from before: it goes after a day.
export function sweepHalfMade(dir) {
  let all = [];
  try { all = fs.readdirSync(dir, { withFileTypes: true }); } catch { return 0; }
  let gone = 0;
  for (const d of all) {
    const m = d.isDirectory() ? d.name.match(OURS) : null;
    if (!m) continue;
    const at = path.join(dir, d.name); const s = fs.statSync(at, { throwIfNoEntry: false });
    if (!s || (m[1] ? runs(Number(m[1])) : Date.now() - s.mtimeMs < DAY_MS)) continue;
    // Another program may be at the same: then it is gone, or goes the next time.
    try { fs.rmSync(at, { recursive: true, force: true }); gone++; } catch { /* the next one takes it */ }
  }
  return gone;
}

// kind: join, phone, instead, or part-<name>.
export function halfMade(dir, kind) {
  sweepHalfMade(dir);
  return fs.mkdtempSync(path.join(dir, `.kit-${kind}-${process.pid}-`));
}
