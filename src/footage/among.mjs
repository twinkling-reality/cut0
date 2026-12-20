// Which clips a read of the footage is about, by what is known of a whole clip: one clip, the camera, the
// day, whether the film has it, the folder it was read in from and when. Every view that can be asked of
// some of the clips asks it here, so that an agent can ask each of them of one new camera alone.
import { Refusal } from '../refusal.mjs';

export const AMONG = Object.freeze(['asset', 'device', 'day', 'from', 'to', 'in_film', 'folder', 'since']);

// A time as an agent writes one: a day, a day with a time, or how long ago (90m, 6h, 2d). A day, and a time
// without its zone, are of this Mac. To the minute, so that the same question is the same question again.
const AGO = { m: 60e3, h: 3600e3, d: 86400e3 };
export function parseSince(raw, now = Date.now()) {
  const s = raw === null || raw === undefined ? '' : String(raw).trim();
  if (!s) return null;
  const ago = /^(\d{1,5})\s*(m|h|d)$/i.exec(s);
  const day = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  const at = ago ? now - Number(ago[1]) * AGO[ago[2].toLowerCase()] : day ? new Date(Number(day[1]), Number(day[2]) - 1, Number(day[3])).getTime() : /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}/.test(s) ? Date.parse(s.replace(' ', 'T')) : NaN;
  if (!Number.isFinite(at)) throw new Refusal({ field: 'since', fix: 'since is a day (2026-01-31), a day with a time (2026-01-31T14:30), or how long ago (90m, 6h, 2d): only the clips read in since then.' });
  return new Date(Math.floor(at / 60e3) * 60e3).toISOString();
}

// The folder names a clip can be asked for by: from the folder the owner added, by its own name, down to
// the one the file lies in. What is above the folder the owner added is nobody's to ask for.
const partsOf = (p) => p.toLowerCase().split('/').filter(Boolean);
function namesUnder(file, folders) {
  const dir = partsOf(file).slice(0, -1);
  const root = folders.filter((f) => f.every((x, i) => dir[i] === x)).sort((a, b) => a.length - b.length)[0];
  return { dir, from: root ? root.length - 1 : dir.length - 1 };
}
const isIn = ({ dir, from }, asked) => {
  for (let i = Math.max(0, from); i + asked.length <= dir.length; i += 1) if (asked.every((x, k) => dir[i + k] === x)) return true;
  return false;
};

// When each clip of the film was read in, and from where: { asset: { at, files } }. The first time its file
// came into the film; a clip known from a library alone by the time the library named it.
export function readIn(store, project) {
  const by = new Map();
  for (const r of store.db.prepare('SELECT asset, path, event FROM asset_paths WHERE project = ? ORDER BY event').all(project)) {
    const own = r.path.startsWith('/');
    const was = by.get(r.asset);
    if (!was) by.set(r.asset, { event: r.event, own, files: own ? [r.path] : [] });
    else {
      if (own && !was.own) Object.assign(was, { event: r.event, own });
      if (own) was.files.push(r.path);
    }
  }
  return by;
}

// opts as parseFootageQuery gives them -> a test of one clip of the film's profiles, and how the clips asked
// for are named in a sentence, or null where every clip is. A folder no clip of these is in is refused in
// the same words whether there is none or it is kept back. has: whether a clip is in the film, or in the
// versions the question names.
export function among(store, project, clips, opts, has = (c) => c.in_film === true) {
  const by = opts.folder || opts.since ? readIn(store, project) : null;
  // Of a whole path only the last name counts: what stands above it is not told, whether it fits or not.
  const typed = opts.folder ? partsOf(opts.folder) : [];
  const asked = opts.folder ? (opts.folder.startsWith('/') ? typed.slice(-1) : typed) : null;
  const folders = asked ? store.folders(project).map((f) => partsOf(f.path)) : [];
  const timeOf = opts.since ? store.db.prepare('SELECT time FROM events WHERE id = ?') : null;
  const since = opts.since ? Date.parse(opts.since) : null;
  const inFolder = (id) => (by.get(id)?.files ?? []).some((f) => isIn(namesUnder(f, folders), asked));
  if (asked && (!asked.length || ![...clips.values()].some((c) => inFolder(c.asset.id)))) {
    throw new Refusal({ field: 'folder', fix: 'no clip you can see was read in from a folder of that name. folder is the name of the folder the clips were added from, or of one inside it; since=<time> takes the clips read in since then.' }, 404);
  }
  const fits = (c) => {
    if (opts.asset && c.asset.id !== opts.asset) return false;
    if (opts.in_film !== null && opts.in_film !== undefined && has(c) !== opts.in_film) return false;
    if (opts.device && !`${c.device ?? ''} ${c.inferred_device ?? ''}`.toLowerCase().includes(opts.device)) return false;
    if (opts.day && c.day !== opts.day) return false;
    if (opts.from && (!c.day || c.day < opts.from.slice(0, 10))) return false;
    if (opts.to && (!c.day || c.day > opts.to.slice(0, 10))) return false;
    if (asked && !inFolder(c.asset.id)) return false;
    if (since !== null) {
      const at = by.get(c.asset.id);
      if (!at || !(Date.parse(timeOf.get(at.event)?.time) >= since)) return false;
    }
    return true;
  };
  const some = AMONG.some((k) => opts[k] !== null && opts[k] !== undefined);
  return { fits, some, clips: some ? [...clips.values()].filter(fits) : [...clips.values()] };
}

// The names an address was given that the view asked for does not look at: refused, for an answer that
// left one out without a word would be taken for one that did not.
export function onlyFor(view, query, takes) {
  const others = [...new Set(query.keys())].filter((k) => k !== 'view' && k !== 'project' && !takes.includes(k));
  if (others.length) throw new Refusal(others.map((k) => ({ field: k, fix: `view=${view} does not take ${k}. It takes ${takes.join(', ')}.` })));
}
