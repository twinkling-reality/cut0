// The numbers of the clips as they stand in the log, and the rule by which a file has its number (clip-numbers.mjs says it whole).
// It knows the log alone and nothing of copies or of what is out of the film, so that clips-out.mjs can ask it.
import path from 'node:path';
import { kept } from './newest.mjs';

const OWN_LEAST = 5;
const OWN_SHARE = 0.9;
const OWN_FAR = 20;
const ROOM = 1000;
const OWN = /^#?(\d{1,5})(?=$|[ _)]|[.-](?!\d))/;

// A clip named by its number alone, or null: file names can be digits only, so the # is needed.
export const readNumber = (s) => { const m = typeof s === 'string' ? /^\s*#(\d{1,7})\s*$/.exec(s) : null; return m && Number(m[1]) > 0 ? Number(m[1]) : null; };

// The number at the start of a file's name, or null.
export function ownNumber(file) {
  const n = Number(OWN.exec(path.parse(file).name)?.[1] ?? 0);
  return n > 0 ? n : null;
}
export const local = (p) => typeof p === 'string' && p.startsWith('/');

// The numbers the files of one folder carry themselves, as Map of a file's key to its number, or null.
// files: [[key, path]], a key for each clip. The same name with another ending is taken for the same clip.
export function runningIn(files) {
  if (files.length < OWN_LEAST) return null;
  const by = new Map(); const out = new Map();
  for (const [key, file] of files) {
    const n = ownNumber(file); const stem = path.parse(file).name.toLowerCase();
    if (n === null) continue;
    if (by.has(n) && by.get(n) !== stem) { by.set(n, null); continue; }
    by.set(n, stem);
  }
  for (const [key, file] of files) { const n = ownNumber(file); if (n !== null && by.get(n)) out.set(key, n); }
  const all = [...out.values()]; const far = Math.max(...all) - Math.min(...all);
  return out.size >= files.length * OWN_SHARE && far <= files.length * OWN_FAR ? out : null;
}
// The groups of files that may carry one running number, as [{ has(file), files }]: each folder, and the folders that lie
// side by side in one folder, together with what lies in that one itself.
export function groupsOf(files) {
  const dirs = new Map(); const beside = new Map(); const add = (by, d, x) => { if (by.has(d)) by.get(d).push(x); else by.set(d, [x]); };
  for (const x of files) add(dirs, path.dirname(x[1]), x);
  for (const [d, list] of dirs) for (const p of new Set([path.dirname(d), d])) for (const x of list) add(beside, p, x);
  return [
    ...[...beside].filter(([p, list]) => list.length > (dirs.get(p)?.length ?? 0) && new Set(list.map((x) => path.dirname(x[1]))).size > 1)
      .map(([p, list]) => ({ has: (f) => path.dirname(f) === p || path.dirname(path.dirname(f)) === p, files: list })),
    ...[...dirs].map(([p, list]) => ({ has: (f) => path.dirname(f) === p, files: list })),
  ];
}

// ---------- what was given, from the log ----------

const EVENTS = "SELECT id, ref AS asset, json_extract(payload, '$.path') AS path, json_extract(payload, '$.number') AS number, json_extract(payload, '$.own_number') AS own FROM events WHERE id > ? AND project = ? AND kind = 'asset-path' ORDER BY id";
const events = (store, project, since) => store.db.prepare(EVENTS).all(since, project).filter((e) => local(e.path));

const blank = () => ({ of: new Map(), at: new Map(), from: new Map(), top: 0, ownTop: 0, written: false, rev: 0 });
function give(s, asset, number, own) {
  s.of.set(asset, number); s.at.set(number, asset); s.rev++;
  if (own) s.ownTop = Math.max(s.ownTop, number); else s.top = Math.max(s.top, number);
}
export function nextFree(s, taken = null) {
  let n = Math.max(s.top, s.ownTop ? Math.ceil((s.ownTop + 1) / ROOM) * ROOM : 0) + 1;
  while (s.at.has(n) || taken?.has(n)) n++;
  return n;
}
// The events from before numbers were written.
function giveAll(s, rows) {
  const at = new Map(rows.map((e) => [e.path, e.asset])); // which clip a file is, as it was read last
  const last = new Map(); // a clip's name in a folder: the last it had there
  for (const e of rows) if (at.get(e.path) === e.asset) last.set(`${e.asset}\0${path.dirname(e.path)}`, [e.asset, e.path]);
  const dirs = groupsOf([...last.values()]).map((g) => runningIn(g.files)).filter(Boolean).sort((a, b) => b.size - a.size);
  for (const own of dirs) {
    if ([...own].some(([asset, n]) => s.at.has(n) && s.at.get(n) !== asset)) continue;
    for (const [asset, n] of own) if (!s.of.has(asset) && !s.at.has(n)) give(s, asset, n, true);
  }
  for (const e of rows) if (!s.of.has(e.asset)) give(s, e.asset, nextFree(s), false);
  for (const e of rows) if (!s.from.has(e.asset)) s.from.set(e.asset, e.path);
}
function goOn(s, rows) {
  for (const e of rows) {
    if (!s.from.has(e.asset)) s.from.set(e.asset, e.path);
    if (e.number) s.written = true;
    if (s.of.has(e.asset)) continue;
    const said = Number.isInteger(e.number) && e.number > 0 && !s.at.has(e.number);
    give(s, e.asset, said ? e.number : nextFree(s), said && !!e.own);
  }
  return s;
}
export const given = kept('the numbers of the clips',
  (store, project) => {
    const rows = events(store, project, 0); const first = rows.findIndex((e) => e.number);
    const s = blank(); giveAll(s, first < 0 ? rows : rows.slice(0, first));
    return goOn(s, first < 0 ? [] : rows.slice(first));
  },
  (store, project, was, since) => {
    const rows = events(store, project, since);
    // An older cut0 wrote on in a log with no number yet: all of it is one again.
    return !was.written && rows.length && !rows[0].number ? null : goOn(was, rows);
  },
  { say: (s) => ({ of: s.of, at: s.at, from: s.from }) });

// The file that was given a number, in the film or out of it.
export const fileAt = (db, project, n) => given({ db }, project).at.get(n) ?? null;
