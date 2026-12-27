// What a version file in a work folder says, and the bounded walk that finds such files.
//
// A version file is a .json file whose top level is an object with a list of shots. Two shapes are
// read, told apart by their fields and never by a path or a folder name:
//
//   { "part": "opening", "version": "v2", "after": "v1", "line": "...", "preview": "renders/x.mp4",
//     "fcp": "Opening v2", "fps": "24000/1001", "preview_from_s": 0,
//     "titles": [...], "pieces": [...], "meant": [...], "edit_table": "tables/x.tsv",
//     "shots": [{ "media", "in", "out", "rec", "peak", "what", "why", "method", "join",
//                 "trans_out", "scale", "speed", "reframe", "sound_in", "sound_out",
//                 "sound_fade_in", "sound_fade_out" }] }
//
//   { "title": "...", "sub": "...", "shots": [{ "num", "media", "in", "peak", "out", "what", "why", "join" }] }
//       named <part>-<version>.json: its part and version come from the file name.
//
// A shot's rec is its place in the version: [start, end) in whole frames counted from the start
// of its part, end not included. fps is the frame rate those frames count in (a number, or text
// like "24000/1001"); preview_from_s is how far into the part the version's movie begins.
//
// A shot's sound_in and sound_out say where its own sound starts and ends, in seconds into the clip
// like in and out: a sound_in before in is heard before the picture is seen. Each is kept as given;
// left out it says nothing, not that the sound is cut with the picture. sound_fade_in and sound_fade_out: how
// many seconds that sound takes to come up and to go down there; left out, the file says of no fade.
//
// A shot's keep is the file's own mark: it is kept as true when the file gives anything truthy,
// and given no meaning beyond that. A shot's liked is the writing agent's report that the owner
// said he liked the shot: a text saying when or where he said it, or { "said", "quote" } with his
// own words; it is kept as { said, quote?, reported_by: "agent" }, and its absence says nothing.
// A why, method, join or liked of false says "none, and take none over from the version before":
// the shot then carries that field's name in "stops".
//
// A shot's trans_out, scale, speed and reframe, and the version's titles, pieces and meant, are
// read as extras.mjs says. An entry of pieces may carry "shots" of its own: what is inside that
// rendered piece, each read as a shot of the version is, its rec counted from the start of the piece.
// edit_table names a tab-separated edit table inside the followed folder.
//
// Fields this reader does not know the meaning of (cols, among others) are left out and named in
// left_out, never given a meaning; so is any value named above that cannot be read.
//
// A shot the file does not say enough about (no piece named, no in and out, or an in and out that
// give no length) stays in its place with "unusable", a plain line that says what is wrong with
// it; it carries in and out only when they give a length. A file is a problem only when its JSON
// is broken or none of its shots can be used.
import fs from 'node:fs';
import path from 'node:path';
import { VIDEO_EXT } from '../media.mjs';
import { looksLikeFile, WITHHELD } from '../door-filter.mjs';
import { isForm } from '../says-why.mjs';
import { transitionOf, percentOf, scaleOf, reframeOf, stretchesOf } from './extras.mjs';

export const MAX_FILE_BYTES = 2 * 1024 * 1024;
export const MAX_SHOTS = 2000;
export const MAX_DEPTH = 6;
export const MAX_ENTRIES = 20000;
const MAX_NAME = 120;
const MAX_TEXT = 2000;
const PREVIEW_TAIL = '-preview';
const KNOWN = new Set(['part', 'version', 'after', 'from_version', 'from_list', 'from_cut', 'asked', 'line', 'preview', 'fcp', 'title', 'sub', 'shots', 'fps', 'preview_from_s', 'titles', 'pieces', 'meant', 'edit_table']);
const KNOWN_SHOT = new Set(['media', 'in', 'out', 'peak', 'what', 'why', 'method', 'join', 'num', 'rec', 'keep', 'liked', 'trans_out', 'scale', 'speed', 'reframe', 'sound_in', 'sound_out', 'sound_fade_in', 'sound_fade_out']);
// How a shot is shown beyond its range: the name the file gives, the name it is kept under, and
// its reader.
const SHOWN = [['trans_out', 'transition_out', transitionOf], ['scale', 'scale', scaleOf], ['speed', 'speed', percentOf], ['reframe', 'reframe', reframeOf]];
// The version's own lists, in its own clock.
const LISTS = [['titles', {}], ['pieces', { file: true }], ['meant', {}]];
const MAX_PATH = 1000;
const MAX_SAID = 500;
// What a shot says in words, each of which the version before may hand on.
const SAID = ['why', 'method', 'join'];
const MAX_FPS = 1000;

// A frame rate as a file gives it: a number, or text like "24000/1001" or "25". Null when it is
// neither, or no rate a movie has.
export function rateOf(v) {
  let n = null;
  if (typeof v === 'number') n = v;
  else if (typeof v === 'string') {
    const m = /^\s*(\d{1,9}(?:\.\d{1,6})?)\s*(?:\/\s*(\d{1,9}))?\s*$/.exec(v);
    if (m) n = Number(m[1]) / (m[2] === undefined ? 1 : Number(m[2]));
  }
  return typeof n === 'number' && Number.isFinite(n) && n > 0 && n <= MAX_FPS ? n : null;
}
// A shot's place as a file gives it: [start, end) in whole frames, the end after the start.
const recOf = (v) => (Array.isArray(v) && v.length === 2 && v.every((x) => Number.isSafeInteger(x) && x >= 0) && v[1] > v[0] ? [v[0], v[1]] : null);

// A name as parts and versions are matched: case, spaces and dashes do not count.
export const nameKey = (s) => String(s ?? '').toLowerCase().replace(/[\s\-\u2010-\u2015]+/g, '');
// The same for a part and the list it is cut from, which cut0 kit names with what a file name can hold: "The lake"
// and THE_LAKE.tsv; in capitals first, as those are, so that "Straße" is STRASSE.tsv.
export const listKey = (s) => nameKey(String(s ?? '').normalize('NFC').toUpperCase()).replace(/[^\p{L}\p{N}]+/gu, '') || nameKey(s);

// Text an agent wrote, for a record agents may read: a word shaped like a path or a media file
// name is withheld.
export function safeText(s) {
  if (typeof s !== 'string' || !looksLikeFile(s)) return s;
  const out = s.split(/(\s+)/).map((w) => (looksLikeFile(w) ? WITHHELD : w)).join('');
  return looksLikeFile(out) ? WITHHELD : out;
}

const text = (v, max = MAX_TEXT) => {
  if (typeof v !== 'string') return null;
  const t = v.replace(/\s+/g, ' ').trim();
  return t ? t.slice(0, max) : null;
};
// A reason, and not the form cut0 asks for one in, sent back unfilled.
const reason = (v) => { const t = text(v); return t && isForm(t) ? null : t; };
const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);

// A file's name without its extension, and the part and version it names: <part>-<version>, cut at
// the last dash.
export function stemOf(file) {
  const base = path.basename(file);
  return base.slice(0, base.length - path.extname(base).length);
}
function fromStem(stem) {
  const at = stem.lastIndexOf('-');
  if (at <= 0 || at === stem.length - 1) return { part: stem, version: stem };
  return { part: stem.slice(0, at), version: stem.slice(at + 1) };
}

// What is wrong with a shot's in and out, in words that follow "the file gives this shot", or
// null when they give a length.
function timesFault(tin, tout) {
  if (tin === null && tout === null) return 'no in and out';
  if (tin === null) return 'no in';
  if (tout === null) return 'no out';
  if (tin < 0) return `an in before the start of its clip (${tin})`;
  if (tout < tin) return `an out (${tout}) before its in (${tin})`;
  if (tout === tin) return `the same in and out (${tin}), so it has no length`;
  return null;
}
// Where a shot's own sound starts and ends in its clip, as far as the file says it. One that is no
// time in the clip, or that leaves no sound under the picture, is not kept but named in bad.
function soundOf(s, tin, tout) {
  const [a, b] = [num(s.sound_in), num(s.sound_out)];
  const crossed = a !== null && b !== null && b <= a;
  const ok = { sound_in: a !== null && a >= 0 && a < tout && !crossed, sound_out: b !== null && b > tin && !crossed };
  for (const k of ['sound_fade_in', 'sound_fade_out']) ok[k] = num(s[k]) >= 0 && num(s[k]) !== null;
  const given = Object.keys(ok).filter((k) => s[k] !== undefined && s[k] !== null);
  return { kept: Object.fromEntries(given.filter((k) => ok[k]).map((k) => [k, s[k]])), bad: given.filter((k) => !ok[k]) };
}
// What a file reports the owner said he liked about a shot, or null when it gives no such text.
// It is the agent's report of what the owner said, never the owner's own record.
function likedOf(v) {
  const given = v && typeof v === 'object' && !Array.isArray(v);
  const said = text(given ? v.said : v, MAX_SAID);
  if (!said) return null;
  const quote = given ? text(v.quote) : null;
  return { said, ...(quote ? { quote } : {}), reported_by: 'agent' };
}
const NO_SHOT = 'the file holds no readable shot here';
const NO_PIECE = 'the file names no piece for this shot';

// The shots of a version, or of one rendered piece of it, as the file gives them: { shots, usable,
// first }, with how many say enough and what is wrong with the first that does not. What is left out of
// them is added to leftOut, under the name of their list.
function shotsOf(list, leftOut, at = 'shots') {
  const shots = [];
  let usable = 0;
  let first = null;
  for (let i = 0; i < list.length; i++) {
    const s = list[i];
    if (!s || typeof s !== 'object' || Array.isArray(s)) {
      shots.push({ unusable: NO_SHOT });
      first ??= `shot ${i + 1}: ${NO_SHOT}`;
      continue;
    }
    const media = text(s.media, 500);
    const tin = num(s.in);
    const tout = num(s.out);
    const times = timesFault(tin, tout);
    const unusable = !media && times ? `${NO_PIECE}, and gives it ${times}` : !media ? NO_PIECE : times ? `the file gives this shot ${times}` : null;
    const peak = num(s.peak);
    const rec = recOf(s.rec);
    if (s.rec !== undefined && s.rec !== null && !rec) leftOut.add(`${at}.rec`);
    for (const k of Object.keys(s)) if (!KNOWN_SHOT.has(k)) leftOut.add(`${at}.${k}`);
    const row = typeof s.num === 'number' ? String(s.num) : text(s.num, 40);
    const liked = likedOf(s.liked);
    if (s.liked !== undefined && s.liked !== null && s.liked !== false && !liked) leftOut.add(`${at}.liked`);
    const stops = [...SAID, 'liked'].filter((k) => s[k] === false);
    const shown = {};
    for (const [name, as, read] of SHOWN) {
      if (s[name] === undefined || s[name] === null) continue;
      const got = read(s[name]);
      if (got === null) leftOut.add(`${at}.${name}`);
      else shown[as] = got;
    }
    const sound = times ? { kept: {}, bad: [] } : soundOf(s, tin, tout);
    for (const k of sound.bad) leftOut.add(`${at}.${k}`);
    shots.push({
      ...(media ? { media } : {}),
      ...(times ? {} : { in: tin, out: tout }),
      ...(!times && peak !== null && peak >= tin && peak <= tout ? { peak } : {}),
      ...(rec ? { rec } : {}),
      ...(row ? { row } : {}),
      ...Object.fromEntries(['what', ...SAID].map((k) => [k, (k === 'why' ? reason : text)(s[k])]).filter(([, v]) => v !== null)),
      ...(s.keep ? { keep: true } : {}),
      ...(liked ? { liked } : {}),
      ...shown,
      ...sound.kept,
      ...(stops.length ? { stops } : {}),
      ...(unusable ? { unusable } : {}),
    });
    if (unusable) first ??= `shot ${i + 1}: ${unusable}`;
    else usable++;
  }
  return { shots, usable, first };
}

// What a file says is inside one of its rendered pieces: its shots, or null when it does not say, or
// says it in a way that cannot be read (the list is then named as left out, and the piece stays).
function insideOf(list, leftOut) {
  if (list === undefined || list === null) return null;
  const got = Array.isArray(list) && list.length <= MAX_SHOTS ? shotsOf(list, leftOut, 'pieces.shots') : null;
  if (!got?.usable) { leftOut.add('pieces.shots'); return null; }
  return got.shots;
}

// Whether the text of a file that does not parse still looks like a version: it names shots.
export const namesShots = (raw) => /"shots"\s*:/.test(raw);

// What a file says: null when it is not a version (ignored), { problem } with a plain reason when it
// looks like one and cannot be used, or { version }.
export function readVersion(raw, file) {
  let doc;
  try { doc = JSON.parse(raw); } catch {
    return namesShots(raw) ? { problem: 'the file is not valid JSON (it may have been cut short while it was saved)' } : null;
  }
  if (!doc || typeof doc !== 'object' || Array.isArray(doc) || !Array.isArray(doc.shots)) return null;
  const stem = stemOf(file);
  const named = fromStem(stem);
  const part = text(doc.part, MAX_NAME) ?? text(named.part, MAX_NAME);
  const version = text(doc.version, MAX_NAME) ?? text(named.version, MAX_NAME);
  if (!part || !version || !nameKey(part) || !nameKey(version)) return { problem: 'it names no part or no version: add "part" and "version", or name the file <part>-<version>.json' };
  if (!doc.shots.length) return { problem: 'it has no shots' };
  if (doc.shots.length > MAX_SHOTS) return { problem: `it has ${doc.shots.length} shots, more than the ${MAX_SHOTS} one version may hold` };
  const leftOut = new Set(Object.keys(doc).filter((k) => !KNOWN.has(k)));
  const fps = rateOf(doc.fps);
  if (doc.fps !== undefined && doc.fps !== null && fps === null) leftOut.add('fps');
  const from = num(doc.preview_from_s);
  if (doc.preview_from_s !== undefined && doc.preview_from_s !== null && (from === null || from < 0)) leftOut.add('preview_from_s');
  const { shots, usable, first } = shotsOf(doc.shots, leftOut);
  if (!usable) return { problem: `none of its ${doc.shots.length === 1 ? 'shots' : `${doc.shots.length} shots`} can be used (${first})` };
  // A list the file does not give is not there at all: an empty one says "none".
  const lists = {};
  for (const [name, opts] of LISTS) {
    if (doc[name] === undefined || doc[name] === null) continue;
    const got = stretchesOf(doc[name], opts);
    if (got === null) { leftOut.add(name); continue; }
    lists[name] = got;
    if (name === 'pieces') got.forEach((p, i) => { const inside = insideOf(doc.pieces[i].shots, leftOut); if (inside) p.shots = inside; });
  }
  const table = text(doc.edit_table, MAX_PATH);
  if (doc.edit_table !== undefined && doc.edit_table !== null && !table) leftOut.add('edit_table');
  // An edit table counts in frames. It is checked with the frame rate its own version file gives
  // and no other: a file that names a table and gives no fps has fps named as left out.
  if (table && fps === null) leftOut.add('fps');
  return {
    version: {
      part, version,
      title: text(doc.title, 300), line: reason(doc.line) ?? reason(doc.sub),
      after: text(doc.after, MAX_NAME),
      // Of one tried from another (src/kit/try.mjs): what it is from, by its id in cut0 and by its list, and what the person asked for.
      ...(/^b\d+$/.test(doc.from_version ?? '') ? { from_version: doc.from_version } : {}), ...(text(doc.from_list, MAX_PATH) ? { from_list: text(doc.from_list, MAX_PATH) } : {}), ...(text(doc.asked) ? { asked: text(doc.asked) } : {}),
      fcp: text(doc.fcp, 300), preview: text(doc.preview, 1000),
      fps, preview_from_s: from !== null && from >= 0 ? from : null,
      ...lists, ...(table ? { edit_table: table } : {}),
      shots, left_out: [...leftOut].sort(),
    },
  };
}

// The kinds of file an edit list is saved as (edit-lists.mjs).
export const LIST_EXT = new Set(['.tsv', '.csv']);

// The .json files, the edit lists and the preview movies under a root, to a bounded depth, kept from one look
// to the next: { json: [{ file, rel, st }], lists: the same, movies: Map(stem key -> [{ file, rel, ext }]), truncated, partial }.
// Symbolic links are never followed, and names that start with a dot are skipped.
//
// A folder agents work in grows by thousands of frames and sheets a day, so only what a version can be
// made of is counted and kept: .json files, lists, preview movies and folders, up to maxEntries of each. Past
// that the newest files are kept and truncated says so: a version just saved is always among them. A
// folder is listed again only when its own time says that something came, went or was renamed in it, and
// now and then in case its disk keeps no such time. What was written lately is looked at on every look,
// the rest in turns; all: true looks at everything. One look lists no more than atATime names of folders
// that are new to it: partial is true until every folder was listed once, so that nobody takes what is not seen yet as gone.
const LATELY_MS = 24 * 60 * 60 * 1000;
const IN_TURN = 2000;
const AGAIN_MS = 5 * 60 * 1000;
// A disk may keep times to two seconds only: what changed this shortly before a listing is listed again.
const COARSE_MS = 3000;
// A folder of very many names is listed at most this often: a second for each so many.
const NAMES_A_SECOND = 10000;
export function createLook({ maxDepth = MAX_DEPTH, maxEntries = MAX_ENTRIES, atATime = MAX_ENTRIES, now = () => Date.now(), ignore = null } = {}) {
  // By folder: { time, read, names, below: [folder], files: Map(name -> { file, rel, st, key?, ext? }) }.
  const folders = new Map();
  const isIgnored = typeof ignore === 'function' ? ignore : null;
  let turn = 0;
  let listed = 0;
  const statOf = (dir) => { try { const st = fs.lstatSync(dir); return st.isDirectory() ? st.mtimeMs : null; } catch { return null; } };

  function list(root, dir, time, at) {
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return null; }
    const was = folders.get(dir)?.files;
    const below = [];
    const files = new Map();
    entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    for (const e of entries) {
      if (e.name.startsWith('.') || e.isSymbolicLink()) continue;
      const file = path.join(dir, e.name);
      const rel = path.relative(root, file);
      if (e.isDirectory()) {
        if (e.name !== 'node_modules' && !isIgnored?.(`${rel}/_`)) below.push(file);
        continue;
      }
      if (!e.isFile()) continue;
      if (isIgnored?.(rel)) continue;
      const ext = path.extname(e.name).toLowerCase();
      const movie = VIDEO_EXT.has(ext);
      const stem = movie ? stemOf(e.name).toLowerCase() : '';
      if (ext !== '.json' && !LIST_EXT.has(ext) && !(movie && stem.endsWith(PREVIEW_TAIL))) continue;
      const known = was?.get(e.name);
      files.set(e.name, known ?? { file, rel: path.relative(root, file), st: plainFile(file), ext, ...(movie ? { key: stem.slice(0, -PREVIEW_TAIL.length) } : {}) });
    }
    const f = { time, read: at, names: entries.length, below, files };
    if (!folders.has(dir)) listed += entries.length;
    folders.set(dir, f);
    return f;
  }

  return function look(root, { all = false } = {}) {
    const at = now();
    const here = new Set();
    const json = [];
    const lists = [];
    const previews = [];
    let partial = false;
    let truncated = false;
    let n = 0;
    listed = 0;
    turn += 1;
    // Whether this one of many is looked at now: on every look when it was written lately, else in turns.
    const due = (time) => all || at - time < LATELY_MS || n++ % Math.max(1, Math.ceil(many / IN_TURN)) === turn % Math.max(1, Math.ceil(many / IN_TURN));
    const many = [...folders.values()].reduce((x, f) => x + 1 + f.files.size, 0);
    const queue = [{ dir: root, depth: 0 }];
    for (let i = 0; i < queue.length; i++) {
      const { dir, depth } = queue[i];
      let f = folders.get(dir);
      if (!f || due(f.time) || at - f.read > AGAIN_MS) {
        const time = statOf(dir);
        if (time === null) continue;
        const stale = !f || f.time !== time || f.read - f.time < COARSE_MS || at - f.read > AGAIN_MS;
        const soon = f && !all && at - f.read < (f.names / NAMES_A_SECOND) * 1000 && f.names >= NAMES_A_SECOND;
        if (stale && !soon) {
          if (f || listed < atATime) f = list(root, dir, time, at) ?? f;
          else partial = true;
        }
      }
      if (!f) continue;
      here.add(dir);
      for (const x of f.files.values()) {
        if (!x.key && due(x.st?.mtime ?? at)) x.st = plainFile(x.file);
        (x.key !== undefined ? previews : x.ext === '.json' ? json : lists).push(x);
      }
      if (depth < maxDepth) for (const d of f.below) { if (queue.length > maxEntries) { truncated = true; break; } queue.push({ dir: d, depth: depth + 1 }); }
    }
    for (const dir of folders.keys()) if (!here.has(dir)) folders.delete(dir);
    const newest = (files) => {
      if (files.length <= maxEntries) return files;
      truncated = true;
      const keep = new Set([...files].sort((a, b) => (b.st?.mtime ?? 0) - (a.st?.mtime ?? 0)).slice(0, maxEntries));
      return files.filter((x) => keep.has(x));
    };
    const movies = new Map();
    for (const { key, file, rel, ext } of newest(previews)) movies.set(key, [...(movies.get(key) ?? []), { file, rel, ext }]);
    const plain = (files) => newest(files).map(({ file, rel, st }) => ({ file, rel, st }));
    return { json: plain(json), lists: plain(lists), movies, truncated, partial };
  };
}
// The same, once.
export const walk = (root, opts = {}) => createLook({ ...opts, atATime: Infinity })(root, { all: true });

// One file's size and time without following a link, or null when it is not a plain file.
export function plainFile(file) {
  try {
    const st = fs.lstatSync(file);
    return st.isFile() ? { size: st.size, mtime: Math.floor(st.mtimeMs) } : null;
  } catch { return null; }
}

// A file a version file names itself (its preview, a rendered piece, its edit table), when it is
// a plain file inside the root reached through no link and of one of the kinds asked for: its
// path, or null.
export const TABLE_EXT = new Set(['.tsv']);
export function namedPreview(root, jsonFile, named, kinds = VIDEO_EXT) {
  if (typeof named !== 'string' || !named || named.includes('\0')) return null;
  for (const base of [root, path.dirname(jsonFile)]) {
    const file = path.resolve(base, named);
    if (file === root || !file.startsWith(root + path.sep)) continue;
    if (!kinds.has(path.extname(file).toLowerCase())) continue;
    let real;
    try { real = fs.realpathSync(file); } catch { continue; }
    if (real === file && plainFile(file)) return file;
  }
  return null;
}
