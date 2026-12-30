// The one number of each clip of a film, for a person and an agent to name it by: "#358".
//
// A clip has the number that stands in the first `asset-path` event of its file in that film. The log is only
// ever added to, so it stays when folders are added, taken out or added again, and no number is given twice.
// Another file of the same clip (copies.mjs) goes by the lowest of theirs, and is found by its own too.
//
// Which number: the next one that is free, unless the files of the folder it lies in carry a running number of
// their own at the start of their names ("662 21.29 Drive.mov"): then that one, or two numbers would stand on
// one clip. They do when
//   - there are at least OWN_LEAST files, and in OWN_SHARE of them the name begins with a number no other clip
//     of that folder has: up to five digits, then the end of the name, a space, a _ or a ), or a dot or a dash
//     no digit follows (so no date, and no time as 21.29),
//   - from the lowest to the highest it is at most OWN_FAR times as many as there are files (so no times of day),
//   - and no other clip of the film has one of these numbers already.
// Folders that lie side by side in one folder are looked at as one first, since a folder of days has its numbers going on from
// day to day and some days have few files. Where that is no one running number, each folder is looked at alone.
// It is all of a folder or nothing. The folder is looked at as it lies on the disk, before its first new file is
// written down (ownNumbers). Where one was taken, the numbers cut0 gives go on after the next full thousand, so
// that a folder that grows keeps room for its own.
//
// A log from before this has events with no number in them. They are read as one, with the same rule, the folder
// with the most clips first, up to the first event that has a number: from there on nothing in it can change.
import path from 'node:path';
import { ADDRESSES } from './addresses.mjs';
import { Refusal } from './refusal.mjs';
import { clipsOut } from './clips-out.mjs';
import { copyIndexOf, standsIn } from './copies.mjs';
import { fileLinks, forgettable, kept } from './newest.mjs';

const OWN_LEAST = 5;
const OWN_SHARE = 0.9;
const OWN_FAR = 20;
const ROOM = 1000;
const OWN = /^#?(\d{1,5})(?=$|[ _)]|[.-](?!\d))/;

export const sayNumber = (n) => `#${n}`;
// A clip named by its number alone, or null: file names can be digits only, so the # is needed.
export const readNumber = (s) => { const m = typeof s === 'string' ? /^\s*#(\d{1,7})\s*$/.exec(s) : null; return m && Number(m[1]) > 0 ? Number(m[1]) : null; };

// The number at the start of a file's name, or null.
export function ownNumber(file) {
  const n = Number(OWN.exec(path.parse(file).name)?.[1] ?? 0);
  return n > 0 ? n : null;
}
const local = (p) => typeof p === 'string' && p.startsWith('/');

// The numbers the files of one folder carry themselves, as Map of a file's key to its number, or null.
// files: [[key, path]], a key for each clip. The same name with another ending is taken for the same clip.
function runningIn(files) {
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
function groupsOf(files) {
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
function nextFree(s, taken = null) {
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
const given = kept('the numbers of the clips',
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

// ---------- what a folder brought ----------

// The files of a folder in one line: "460 files · 266 new · 194 already here". new: clips that came into the film with
// this folder; already here: files of clips another folder had brought, or that lie in this one twice.
export const filesSaid = ({ files, fresh, failed = 0 }) => [`${files} file${files === 1 ? '' : 's'}`, `${fresh} new`, ...(files > fresh + failed ? [`${files - fresh - failed} already here`] : []), ...(failed ? [`${failed} unreadable`] : [])].join(' \u00b7 ');
export function broughtBy(store, project, folder, failed = 0) {
  const { from } = given(store, project); const base = folder.endsWith(path.sep) ? folder : folder + path.sep;
  const rows = store.db.prepare('SELECT asset FROM asset_paths WHERE project = ? AND path >= ? AND path < ?').all(project, base, `${base.slice(0, -1)}0`);
  return { files: rows.length + failed, fresh: new Set(rows.map((r) => r.asset).filter((id) => from.get(id)?.startsWith(base))).size, failed };
}

// ---------- numbers for new files ----------

// The numbers a folder that is being read in will need, so that no other file is given one meanwhile.
const heldBack = new WeakMap();
const heldIn = (store, project) => { const of = heldBack.get(store.db) ?? new Map(); heldBack.set(store.db, of); if (!of.has(project)) of.set(project, new Map()); return of.get(project); };

// What the event of a file in a film says of its number: { number, own_number }. Also for a clip that has its
// number, so that the first of these events ends what is read as one. Nothing for what is no file here (an entry
// of a library, a picture on a board).
export function numberFor(store, project, { asset, file, own = null }) {
  if (!local(file)) return {};
  const s = given(store, project);
  if (s.of.has(asset)) return { number: s.of.get(asset) };
  if (own && !s.at.has(own)) return { number: own, own_number: true };
  return { number: nextFree(s, heldIn(store, project)) };
}
// The numbers the files of a folder carry themselves, for a read of it: { of(file), done() }. files: all it holds.
export function ownNumbers(store, project, files) {
  const s = given(store, project); const held = heldIn(store, project); const out = new Map();
  for (const g of groupsOf(files.map((f) => [f, f])).sort((a, b) => b.files.length - a.files.length)) {
    const own = runningIn(g.files);
    if (!own) continue;
    const here = (asset, n) => store.assetPaths(asset, project, { ever: true }).some((p) => p.project === project && g.has(p.path) && ownNumber(p.path) === n);
    const taken = new Set(own.values());
    if ([...taken].some((n) => held.has(n) || (s.at.has(n) && !here(s.at.get(n), n)))) continue;
    for (const [f, n] of own) out.set(f, n);
    for (const n of taken) held.set(n, true);
  }
  return { of: (file) => out.get(file) ?? null, done: () => { for (const n of out.values()) held.delete(n); } };
}

// ---------- the numbers as they are told ----------

const told = forgettable();
// { of, clipAt } of a film. of: Map of a clip, of each of its files and of what a library calls it to its
// number. clipAt(n): the clip that has a number, the one that stands for its files, or null; out of the film
// too with `ever`.
export function clipNumbers(store, project) {
  const s = given(store, project); const { siblingsOf, canonicalOf } = copyIndexOf(store, project); const { newest } = fileLinks(store, project);
  const films = told.get(store.db) ?? new Map(); told.set(store.db, films);
  const was = films.get(project);
  if (was && was.s === s && was.rev === s.rev && was.siblingsOf === siblingsOf && was.newest === newest) return was.out;
  const of = new Map(s.of);
  for (const [id, list] of siblingsOf) {
    const least = Math.min(...[id, ...list].map((x) => of.get(x) ?? Infinity));
    if (Number.isFinite(least)) for (const x of [id, ...list]) if (s.of.has(x)) of.set(x, least);
  }
  for (const [entry, file] of newest) if (file && of.has(file) && !of.has(entry)) of.set(entry, of.get(file));
  const out = {
    of, given: s.of, size: s.at.size,
    clipAt(n) {
      const id = s.at.get(n);
      if (!id) return null;
      const here = canonicalOf.get(standsIn(store, project)(id)) ?? standsIn(store, project)(id);
      return clipsOut(store.db, project).has(here) ? null : here;
    },
  };
  films.set(project, { s, rev: s.rev, siblingsOf, newest, out });
  return out;
}
export const numberOf = (store, project, asset) => (project ? clipNumbers(store, project).of.get(asset) ?? null : null);
// { number } of a clip for what is told of it, or nothing.
export const withNumber = (store, project, asset) => { const number = numberOf(store, project, asset); return number ? { number } : {}; };
// The names files go by for their numbers, "#358", each with its one file: the clip's own where several of these
// files are one clip. files: [{ asset }].
export function numbersOf(store, project, files) {
  const { of, given: own } = clipNumbers(store, project); const { canonicalOf } = copyIndexOf(store, project); const by = new Map();
  for (const f of files) {
    const id = f.asset.id; const first = (canonicalOf.get(id) ?? id) === id;
    for (const n of new Set([of.get(id), own.get(id)])) if (n && (first || !by.has(sayNumber(n)))) by.set(sayNumber(n), f);
  }
  return by;
}
// The file that was given a number, in the film or out of it (clips-out.mjs, which has the tables alone).
export const fileAt = (db, project, n) => given({ db }, project).at.get(n) ?? null;

// ---------- an agent that names a clip by its number ----------

// One that is held back is answered as one that is not there.
export const noNumber = (project, n) => `no clip of ${project} has the number ${sayNumber(n)}: give a number the person sees on a clip, the clip's whole file name or its id.`;
// The clip an agent may know of that has a number, or null.
export function clipNumbered(store, project, n) {
  const id = clipNumbers(store, project).clipAt(n);
  return id && store.heldOf(id) !== true ? id : null;
}

// Where one clip stands in what a tool takes, and in an address.
const ONE = new Set(['asset', 'clip', 'song']);
const SOME = new Set(['assets', 'clips', 'songs']);
const placeIn = (kind) => (ADDRESSES[kind]?.forms ?? []).flatMap((f) => { const i = f.split('/').slice(3).findIndex((x) => /^<(?:asset|clip|song)>/.test(x)); return i < 0 ? [] : [i]; })[0] ?? null;
const HASH = /^(?:#|%23)(\d{1,7})$/i;

// The arguments of a call with ids where numbers stood. film(): the film where neither the arguments nor the
// address say it; hears(project): whether this agent hears of it.
export function numbersToIds(store, args, { film = () => null, hears = () => true } = {}) {
  const id = (project, n, field) => {
    if (!project) throw new Refusal({ field, fix: `say which film ${sayNumber(n)} is a clip of: a number is of one film.` });
    const asset = store.getProject(project) && hears(project) ? clipNumbered(store, project, n) : null;
    if (!asset) throw new Refusal({ field, fix: noNumber(project, n) }, 404);
    return asset;
  };
  const mine = () => (typeof args?.project === 'string' ? args.project : null) ?? film();
  const inAddress = (uri, field) => {
    const m = /^cut0:\/\/([a-z-]+)\/([^?]*)(?:\?(.*))?$/.exec(uri);
    if (!m || !/#|%23/i.test(uri) || !Object.hasOwn(ADDRESSES, m[1])) return uri;
    const { takes, forms } = ADDRESSES[m[1]]; const parts = m[2].split('/'); const at = placeIn(m[1]);
    const project = forms[0].split('/')[3] === '<project>' ? parts[0] : mine();
    const one = (s) => { const n = Number(HASH.exec(s)?.[1] ?? 0); return n ? id(project, n, field) : s; };
    if (at !== null && parts[at] !== undefined) parts[at] = one(parts[at]);
    const asked = m[3]?.split('&').map((p) => {
      const [k, ...v] = p.split('='); const said = v.join('=');
      if (ONE.has(k)) return `${k}=${one(said)}`;
      return k === 'q' && takes.includes('asset') && HASH.test(said) ? `asset=${one(said)}` : p;
    });
    return `cut0://${m[1]}/${parts.join('/')}${asked ? `?${asked.join('&')}` : ''}`;
  };
  const walk = (v, key, field, depth) => {
    if (depth > 32) return v;
    if (typeof v === 'string') {
      if (v.startsWith('cut0://')) return inAddress(v, field || 'uri');
      const n = ONE.has(key) ? readNumber(v) : null;
      return n ? id(mine(), n, field) : v;
    }
    if (Array.isArray(v)) return v.map((x, i) => walk(x, SOME.has(key) ? 'asset' : key, `${field}[${i}]`, depth + 1));
    if (!v || typeof v !== 'object') return v;
    return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x, k, field ? `${field}.${k}` : k, depth + 1)]));
  };
  // Nearly every call names none.
  return /#\d|%23\d/.test(JSON.stringify(args ?? '')) ? walk(args, null, '', 0) : args;
}

// What a search says of numbers: { clips } for a list of them alone ("#358, #650"), { asset, text } for words
// looked for in one ("laughing in #358", "#358 laughing"), or null. Any other # is a word like the others.
export function numbersIn(store, project, text) {
  const id = (n) => { const x = clipNumbered(store, project, Number(n)); if (!x) throw new Refusal({ field: 'text', fix: noNumber(project, n) }, 404); return x; };
  if (/^\s*#\d{1,7}(?:(?:\s*,\s*|\s+and\s+|\s+)#\d{1,7})*\s*$/.test(text)) return { clips: [...new Set([...text.matchAll(/#(\d+)/g)].map((m) => id(m[1])))] };
  const m = /(?:^\s*|\s+(?:in|of|from)\s+(?:clip\s+)?)#(\d{1,7})(?=\s|$)/i.exec(text);
  return m ? { asset: id(m[1]), text: text.replace(m[0], ' ').trim() } : null;
}

// The reads and tools that hand out clips to choose from. What is told of a record is left as it was written,
// since an agent may send it back as it stands.
const TELLS = new Set(['asset', 'range', 'footage', 'moments', 'turns', 'seconds', 'speech', 'happenings', 'fusion', 'faces', 'copies', 'find', 'show_footage']);
const NAMES = new Set(['propose', 'propose_many']);
// An answer with the number beside each clip in it. what: the kind of address, or the tool.
export function numbersBeside(store, project, what, out) {
  const all = TELLS.has(what); const named = NAMES.has(what) && out?.named?.length;
  if (!(all || named) || !project || !store.getProject(project)) return out;
  const { of } = clipNumbers(store, project);
  const clip = (v) => (typeof v.asset === 'string' ? v.asset : typeof v.clip === 'string' ? v.clip : typeof v.id === 'string' && v.uri === `cut0://asset/${v.id}` ? v.id : null);
  const walk = (v, depth) => {
    if (!v || typeof v !== 'object' || depth > 32) return v;
    if (Array.isArray(v)) return v.map((x) => walk(x, depth + 1));
    const n = Object.hasOwn(v, 'number') ? null : of.get(clip(v)) ?? null; const to = {};
    for (const [k, x] of Object.entries(v)) { to[k] = walk(x, depth + 1); if (n && (k === 'asset' || k === 'clip' || k === 'id') && x === clip(v)) to.number = n; }
    return to;
  };
  return all ? walk(out, 0) : { ...out, named: walk(out.named, 0) };
}
