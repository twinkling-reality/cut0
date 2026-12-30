// Is all of an album here: the names of its files, or only how many there are, beside the files of a film. By name with no
// ending, so nothing is downloaded and no page is read. In one line: "Album 460 · Here 458 · Missing 2 · Also in First Album 194".
//
// A name counts as here where a file of the film has it, in whatever folder. Where the album has it more often than there
// are clips of that name here, as when two cameras count alike, the rest is unsure. A file cut0 has and could not read is
// unreadable, not missing.
import path from 'node:path';
import { Refusal, isStr, unknownFields } from './refusal.mjs';

export const NAMES_MOST = 10000;
const LISTED = 200;
const bad = (field, fix) => { throw new Refusal({ field: `album${field}`, fix }); };
// "Trip/IMG_0412.MOV" is "img_0412". An ending has a letter in it, so "21.29" keeps its minutes.
export const stemOf = (name) => { const base = String(name).trim().split(/[\\/]/).at(-1).normalize('NFC'); return base.replace(/\.(?=[a-z0-9]{2,5}$)[a-z0-9]*[a-z][a-z0-9]*$/i, '').trim(); };
const same = (s) => s.toLowerCase();

function asked(a) {
  if (!a || typeof a !== 'object' || Array.isArray(a)) bad('', 'album is {names: [the file names of the album]}, or {count: how many files it has, folder: the name of its folder here}.');
  const extra = unknownFields(a, ['names', 'count', 'folder'], { what: 'album' });
  if (extra.length) throw new Refusal(extra);
  if ((a.names === undefined) === (a.count === undefined)) bad('', 'give either names, the file names of the album, or count, how many files it has.');
  if (a.names !== undefined && !(Array.isArray(a.names) && a.names.length && a.names.length <= NAMES_MOST && a.names.every((n) => isStr(n) && stemOf(n)))) bad('.names', `names lists the file names of the album, 1 to ${NAMES_MOST}.`);
  if (a.count !== undefined && !(Number.isInteger(a.count) && a.count > 0)) bad('.count', 'count is how many files the album has.');
  if (a.folder !== undefined && !(isStr(a.folder) && a.folder.trim())) bad('.folder', 'folder is the name of the folder the album was saved to.');
  if (a.count !== undefined && a.folder === undefined) bad('.folder', 'with count, folder says which folder of the film the album was saved to, by its name.');
  return a;
}

// hidden: the clips whoever asks may not know of. They count as missing, and `basis` says so every time.
export function albumCheck(store, project, input, { hidden = () => false } = {}) {
  const a = asked(input);
  const files = store.db.prepare('SELECT asset, path FROM asset_paths WHERE project = ? ORDER BY event').all(project).filter((r) => path.isAbsolute(r.path) && !hidden(r.asset));
  const added = store.folders(project).map((f) => f.path.replace(/\/+$/, ''));
  // Every folder a file lies in, from the one that was added down, with its files.
  const dirs = new Map(added.map((d) => [d, []]));
  for (const r of files) {
    const root = added.filter((d) => r.path.startsWith(`${d}/`)).sort((x, y) => x.length - y.length)[0];
    if (root) for (let d = path.dirname(r.path); d.length >= root.length; d = path.dirname(d)) { if (dirs.has(d)) dirs.get(d).push(r); else dirs.set(d, [r]); }
  }
  const own = a.folder === undefined ? null : folderCalled(dirs, a.folder);
  const scans = added.map((d) => ({ d, scan: store.jobFor('scan', d, project) })).filter((x) => x.scan);
  const reading = scans.some((x) => ['queued', 'running'].includes(x.scan.status));
  const say = (n) => path.basename(n);
  const out = (o) => ({
    line: [`Album ${o.album}`, `Here ${o.here}`, `Missing ${o.missing}`, ...['extra', 'unsure', 'unreadable'].filter((k) => o[k]).map((k) => `${k[0].toUpperCase()}${k.slice(1)} ${o[k]}`), ...o.also_in.map((x) => `Also in ${x.folder} ${x.files}`)].join(' \u00b7 '),
    ...o, ...(reading ? { reading: 'A folder of this film is still being read in, so more may come.' } : {}),
    basis: 'By name with no ending. What the owner holds back counts as missing.',
  });
  // The folders one tells apart: those added, or where that is one, those in it.
  const roots = added.filter((d) => dirs.get(d).length);
  const told = roots.length === 1 ? [...dirs.keys()].filter((d) => path.dirname(d) === roots[0]) : roots;
  if (a.count !== undefined) {
    const mine = dirs.get(own); const ids = new Set(mine.map((r) => r.asset));
    const unreadable = Number(scans.find((x) => x.d === own)?.scan.data?.failed) || 0;
    const also_in = told.filter((d) => d !== own && !d.startsWith(`${own}/`) && !own.startsWith(`${d}/`)).map((d) => ({ folder: say(d), files: new Set(dirs.get(d).filter((r) => ids.has(r.asset)).map((r) => r.asset)).size })).filter((x) => x.files);
    return out({ album: a.count, here: mine.length, missing: Math.max(0, a.count - mine.length - unreadable), ...(mine.length > a.count ? { extra: mine.length - a.count } : {}), ...(unreadable ? { unreadable } : {}), folder: say(own), also_in });
  }
  const by = new Map(); // a name -> the clips that have it
  for (const r of files) { const s = same(stemOf(r.path)); if (by.has(s)) by.get(s).add(r.asset); else by.set(s, new Set([r.asset])); }
  const broken = new Set(scans.flatMap((x) => (x.scan.data?.left ?? []).filter((l) => !l.folder).map((l) => same(stemOf(l.name)))));
  const wanted = new Map();
  for (const n of a.names) { const s = same(stemOf(n)); if (wanted.has(s)) wanted.get(s).n++; else wanted.set(s, { n: 1, name: stemOf(n) }); }
  const sum = { here: 0, missing: 0, unsure: 0, unreadable: 0 }; const names = { missing: [], unsure: [], unreadable: [] };
  const put = (k, x, n) => { sum[k] += n; names[k].push(x.name); };
  for (const [s, x] of wanted) {
    const has = Math.min(x.n, by.get(s)?.size ?? 0); sum.here += has;
    if (has < x.n) put(has ? 'unsure' : broken.has(s) ? 'unreadable' : 'missing', x, x.n - has);
  }
  const inside = (d) => { const there = new Set(dirs.get(d).map((r) => same(stemOf(r.path)))); return [...wanted].reduce((t, [s, x]) => t + (there.has(s) ? Math.min(x.n, by.get(s).size) : 0), 0); };
  const at = told.map((d) => ({ d, files: inside(d) })).filter((x) => x.files).sort((x, y) => y.files - x.files);
  // The album's own folder: the one named, or the one with most of it, where that is half of what is here.
  const home = own ?? (at[0]?.files * 2 >= sum.here ? at[0].d : null);
  return out({
    album: a.names.length, here: sum.here, missing: sum.missing, ...(sum.unsure ? { unsure: sum.unsure } : {}), ...(sum.unreadable ? { unreadable: sum.unreadable } : {}),
    ...(home ? { folder: say(home) } : {}), also_in: at.filter((x) => x.d !== home && !home?.startsWith(`${x.d}/`)).map((x) => ({ folder: say(x.d), files: x.files })),
    ...Object.fromEntries(Object.entries(names).filter(([, l]) => l.length).map(([k, l]) => [`${k}_names`, l.slice(0, LISTED)])),
    ...(names.missing.length > LISTED ? { missing_not_listed: names.missing.length - LISTED } : {}),
    ...(sum.here * 2 < a.names.length ? { renamed: 'Less than half of the names are here. Files that were renamed are not found by name: compare by count and folder.' } : {}),
  });
}

function folderCalled(dirs, name) {
  const want = same(name.trim().normalize('NFC').replace(/^\/+|\/+$/g, ''));
  const some = [...dirs.keys()].filter((d) => dirs.get(d).length); // a folder with nothing one may know of is not named
  const fits = some.filter((d) => `/${same(d.normalize('NFC'))}`.endsWith(`/${want}`));
  if (fits.length === 1) return fits[0];
  const names = [...new Set(some.map((d) => path.basename(d)))].slice(0, 20).join(', ');
  return bad('.folder', fits.length ? `${fits.length} folders of this film are called that: put the folder over it before it, e.g. "Trip/${path.basename(fits[0])}".` : `no folder of this film with files in it is called that. It has ${names || 'none'}.`);
}
