// The versions an agent is making of a film's parts and that are not there yet: `cut0 kit try` leaves what it was asked in
// tries/work as it begins, and the version itself in tries as it ends. One nobody has touched for a while is not being made.
import fs from 'node:fs';
import path from 'node:path';

const STILL_MS = 30 * 60000;
const MOST = 50;
const MAX_BYTES = 65536;
const START = '.start.json';
const text = (v, most) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, most) : null);

// dir: the folder of the parts' lists. The newest first: [{ part, name, why, asked, from, since }], from: { kind, name, branch }.
// still: how long after it was touched last one is told; without an end, for who asks what was left unfinished.
export function begunIn(dir, now = Date.now(), still = STILL_MS) {
  const tries = path.join(dir, 'tries');
  let names = [];
  try { names = fs.readdirSync(path.join(tries, 'work')).filter((n) => n.endsWith(START)); } catch { return []; }
  const out = [];
  for (const n of names) {
    const stem = n.slice(0, -START.length);
    const file = path.join(tries, 'work', n);
    try {
      const st = fs.lstatSync(file);
      if (!st.isFile() || st.size > MAX_BYTES || fs.existsSync(path.join(tries, `${stem}.json`))) continue;
      const list = fs.statSync(path.join(tries, 'work', `${stem}.tsv`), { throwIfNoEntry: false });
      if (now - Math.max(st.mtimeMs, list?.mtimeMs ?? 0) > still) continue;
      const v = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (!text(v?.part, 200) || !text(v?.name, 200)) continue;
      out.push({ part: text(v.part, 200), name: text(v.name, 200), why: text(v.why, 2000), asked: text(v.asked, 2000), from: v.from && typeof v.from === 'object' ? { kind: text(v.from.kind, 20), name: text(v.from.name, 200), branch: text(v.from.branch, 40) } : null, since: st.mtime.toISOString() });
    } catch { /* half written, or gone again */ }
  }
  return out.sort((a, b) => b.since.localeCompare(a.since)).slice(0, MOST);
}
