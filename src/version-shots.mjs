// What a version plays: the one answer every read asks, so no two reads of one version differ.
//
// Most versions hold their ranges in their own record and play them for good. Two kinds go on
// changing after the record is written, and it is never written again:
//   - a version followed from a work folder plays what its file gives now. The log already holds
//     each state of the file that changed, as an observation (work-folders/follower.mjs), and
//     nothing for a save that changed nothing. No record is added here: the newest of those states
//     is what the version plays, and the one that held at an earlier event is what it played then.
//   - a version of a Final Cut project plays the newest read of that project, from start to end.
//
// What the owner said about a version belongs to what it played when he said it. changedSince says
// whether it plays something else now, by what is played alone: clips, ranges, places, how a shot
// is shown, titles and rendered pieces. Other words in the file (a reason, a line) change nothing
// here, and a file put back to the shots he judged is no longer changed.
//
// Everything is read from the log, and kept in memory until the log moves on.
import crypto from 'node:crypto';
import path from 'node:path';
import { Refusal } from './refusal.mjs';
import { parseSubject, rangeUri, readTime, round6 } from './records.mjs';
import { finalCut } from './final-cut.mjs';
import { projectFrameRate } from './frame-rate.mjs';
import { nearestFrame, onGrid, rateOf, seconds } from './time.mjs';
import { copyIndexOf } from './copies.mjs';
import { clipNumbers } from './clip-numbers.mjs';
import { readNumber } from './number-log.mjs';
import { keptTurn } from './newest.mjs';
import { AUDIO_EXT, STILL_EXT, VIDEO_EXT } from './media.mjs';
import { nameKey, stemOf } from './work-folders/version-file.mjs';
import { saysVersion } from './work-folders/edit-names.mjs';
import { createFilms, filmNow } from './work-folders/films.mjs';
import { SHOWN } from './work-folders/changes.mjs';
import { goesOver } from './work-folders/extras.mjs';
import { INSIDE, LAID, createMadeKnown, partsIn, piecesOf } from './made-pieces.mjs';

// The observation that holds a state of a version file.
export const FILE_STATE = 'work_folder.version';
// A shot may name its clip by the start of the clip's id: its first 8 characters, or more of it.
const ID_LEAD = 8;
const ID_START = /^a[0-9a-f]{7,16}$/i;
const LENGTHS_LINE = 'the places of its shots (rec) and their source ranges (in and out) differ in length, and the file does not say which part of a source range plays';
const BRANCH = /^b\d+$/;
const ASSET_KINDS = new Set(['asset', 'asset-path', 'asset-media', 'asset-hash']);
// How deep a project inside a project is looked into, how many heads are remembered to go back to
// after a write that was undone, and how many earlier states and timelines are kept in memory.
const MOST_NESTED = 4;
const HEADS = 32;
const MOST_KEPT = 400;

const sha = (s) => crypto.createHash('sha256').update(s).digest('hex').slice(0, 24);
const parse = (s) => { try { return JSON.parse(s); } catch { return null; } };
// Whether a shot has a length: an unusable one may carry no in and out.
const timed = (s) => typeof s.in === 'number' && typeof s.out === 'number';
// What kind of clip a file's name says it is, by its type: null for a name that gives none cut0 reads.
export const kindOf = (ext) => (VIDEO_EXT.has(ext) ? 'video' : STILL_EXT.has(ext) ? 'image' : AUDIO_EXT.has(ext) ? 'audio' : null);

// What a state of a file plays, in one text: the same text, the same cut. A shot that names no
// piece (black, a title) is known by what it says. A rendered piece is its file: to say what is inside
// it changes nothing that is played. Where a shot's sound lies is part of it when the file says so.
const playKey = (v) => sha(JSON.stringify([
  v.fps ?? null, v.titles ?? null, v.pieces?.map(({ shots: _inside, ...p }) => p) ?? null,
  (v.shots ?? []).map((s) => [s.media ?? s.asset ?? `nothing named ${s.what ?? ''}`, s.in ?? null, s.out ?? null, s.rec ?? null, s.unusable ? 1 : 0, ...SHOWN.map((k) => (k === 'transition_out' && !goesOver(s[k]) ? null : s[k] ?? null)), ...(s.sound_in === undefined && s.sound_out === undefined ? [] : [[s.sound_in ?? null, s.sound_out ?? null]])]),
]));

// When something was said: the event that holds it, and the time it was said when a relay wrote it
// down later than that.
export const saidWhen = (event, saidAt = null) => ({ event: Number(event), time: typeof saidAt === 'string' ? saidAt : null });
// The same for a ruling, as the store gives it.
export const ruledWhen = (p) => saidWhen(p.id.slice(1), p.voice === 'relayed' ? p.said_at : null);
// The words beside a verdict, a pick or a no on a version that plays something else now: { at, line },
// or null. sinceFor says them to the owner as his own.
const HIS = 'changed since the owner said this';
export const sinceSaid = (since, by = 'owner') => (since ? { at: since.at, line: by === 'owner' ? HIS : 'changed since this was said' } : null);
export const sinceFor = (x, reader) => (x && reader?.owner && x.line === HIS ? { ...x, line: 'changed since you said this' } : x ?? null);
// The same of the version he picked, where nothing beside it says that a pick is meant.
export const sincePicked = (x, reader) => (x ? { at: x.at, line: `changed since ${reader?.owner ? 'you' : 'the owner'} picked it` } : null);

// What is seen of a shot that lasts so many seconds: [in, out, sure]. At its speed it may play less of its
// clip than the range the file gives, and then plays it from its in. With no speed given, which part of a
// longer range plays is not said: what is seen then is only what every part of that length has in it.
function seenOf(s, lasts, frame) {
  const plays = lasts * Math.abs(s.speed ?? 100) / 100;
  const over = s.out - s.in - plays;
  if (over <= frame + 1e-6) return [s.in, s.out, over >= -frame - 1e-6];
  return s.speed === undefined ? [s.out - plays, s.in + plays, false] : [s.in, s.in + plays, true];
}
// Shots laid one after the other from a moment on, by their rec at a frame rate, else by their lengths:
// those of a clip cut0 has, as shownBy gives them. lead and trail: how long before its picture the file
// says its sound comes in, and how long after it goes on. sound: where the file says it is cut, on the clip,
// each null where it says nothing of it: the sound may then run on under the cut of the picture. fadeIn and
// fadeOut: the seconds it takes to come up and to go down there. off: it is not heard at all. A list that says how loud
// its pictures are tells it of each (own_sound, edit-rows.mjs); it is no part of what makes two cuts the same.
const soundOf = (s) => (s.sound_in === undefined && s.sound_out === undefined && s.own_sound ? (s.own_sound === 'off' ? { off: true } : { in: s.own_sound.in, out: s.own_sound.out, fadeIn: s.own_sound.fade_in ?? 0, fadeOut: s.own_sound.fade_out ?? 0 }) : { in: s.sound_in ?? null, out: s.sound_out ?? null, fadeIn: s.sound_fade_in ?? 0, fadeOut: s.sound_fade_out ?? 0 });
function laid(shots, fps, from) {
  const known = fps !== null || shots.every(timed);
  let t = from;
  return shots.flatMap((s, i) => {
    const [at, end] = fps ? s.rec.map((f) => from + f / fps) : [t, t + (timed(s) ? s.out - s.in : 0)];
    t = end;
    if (!s.asset || s.unusable || !timed(s)) return [];
    const [a, b, sure] = fps ? seenOf(s, end - at, 1 / fps) : [s.in, s.out, true];
    const eased = goesOver(s.transition_out);
    return b - a > 1e-6 ? [{ shot: i + 1, asset: s.asset, in: a, out: b, at, end, sure: sure && known, sound: soundOf(s), ...(eased ? { eased } : {}), ...(s.sound_in < s.in ? { lead: s.in - s.sound_in } : {}), ...(s.sound_out > s.out ? { trail: s.sound_out - s.out } : {}) }] : [];
  });
}

const memo = new WeakMap();
// One for each store: the store's own reads, the work folders and the keeps share it. A read may hand
// in a store made from another one, with its own assets kept in hand: it asks the store under it.
export function versionShotsOf(given) {
  let store = given;
  for (let p = Object.getPrototypeOf(store); p?.db; p = Object.getPrototypeOf(p)) store = p;
  let v = memo.get(store);
  if (!v) { v = createVersionShots(store); memo.set(store, v); }
  return v;
}

function createVersionShots(store) {
  const db = store.db;
  const q = {
    hash: db.prepare('SELECT hash FROM events WHERE id = ?'),
    projects: db.prepare('SELECT id FROM projects'),
    states: db.prepare('SELECT event, rowid AS at FROM main.observations WHERE project = ? AND name = ? AND asset IS NULL AND in_s IS NULL AND event > ?'),
    state: db.prepare('SELECT event, time, project, value FROM main.observations WHERE rowid = ?'),
    since: db.prepare(`SELECT id, kind, CASE WHEN kind = 'observation' THEN json_extract(payload, '$.name') END AS name FROM events WHERE id > ? ORDER BY id`),
    event: db.prepare('SELECT time, project, payload FROM events WHERE id = ?'),
    payload: db.prepare('SELECT project, data FROM branches WHERE id = ?'),
    answers: db.prepare("SELECT id, scene, label, data FROM branches WHERE project = ? ORDER BY event"),
    paths: db.prepare("SELECT p.path AS path, p.asset AS asset FROM asset_paths p JOIN assets a ON a.id = p.asset WHERE p.project = ? AND a.type IN ('video', 'image', 'audio')"),
    type: db.prepare('SELECT type FROM assets WHERE id = ?'),
    newestProject: db.prepare("SELECT max(event) AS e FROM observations WHERE project = ? AND name = 'fcp.sequence'"),
    runAt: db.prepare(`SELECT o.run AS run, o.event AS event, o.time AS time, json_extract(o.value, '$.saved') AS saved, e.actor_version AS actor_version FROM observations o JOIN events e ON e.id = o.event
      WHERE o.project = ? AND o.asset = ? AND o.name = 'fcp.sequence' AND o.event <= ? ORDER BY o.event DESC LIMIT 1`),
    runs: db.prepare("SELECT run, event, time, value FROM observations WHERE project = ? AND asset = ? AND name = 'fcp.sequence' AND event <= ? AND event > ? ORDER BY event DESC"),
    // A run's own rows come after the event that started it, which is its number.
    ends: db.prepare("SELECT t_out, value FROM observations WHERE project = ? AND asset = ? AND name = 'fcp.placement' AND event > ? AND run = ? AND t_out IS NOT NULL ORDER BY out_s DESC"),
    placed: db.prepare("SELECT name, t_in, t_out, in_s, out_s, value FROM observations WHERE project = ? AND asset = ? AND name IN ('fcp.placement', 'fcp.title') AND event > ? AND run = ? ORDER BY event"),
  };

  // ---------- the states of every followed file ----------

  // The newest state of each version, by its id: { ...what the file says, project, time, first, born,
  // event, turned, revisions }. born: the event that first held the version, which says which of two
  // was read first. event: the one that holds its state now; turned: the one that last changed what
  // the file says.
  const versions = new Map();
  // By the version's id: rows ({ event, time, cut }), one for each time it came to play something
  // else, and the number (cut) of each thing it has played.
  const pasts = new Map();
  const byBranch = new Map();
  let revision = 0;
  // What the log held when it was last read here, newest last.
  let heads = [];
  // Moves when a clip or a path was written (assets), when that or anything read from a clip was
  // (clips: which clip is a copy of which hangs on it), when a library was read, and when a version
  // was made, when an edit list was read (lists: a shot with half a name may be named in one), and when what is
  // inside a made piece was (made).
  const marks = { assets: 0, clips: 0, library: 0, branches: 0, lists: 0, made: 0 };
  const known = createMadeKnown(store); // what is inside the made pieces (made-pieces.mjs)

  const moveAll = () => { for (const k of Object.keys(marks)) marks[k]++; };

  function take(row) {
    const v = parse(row.value);
    if (!v || typeof v.id !== 'string') return;
    const prev = versions.get(v.id);
    const past = pasts.get(v.id) ?? { rows: [], cuts: new Map(), next: 0 };
    pasts.set(v.id, past);
    // A file read again by a newer reader says more than it did and plays what it played.
    const key = playKey(v);
    const same = prev && prev.hash === v.hash;
    const cut = same ? past.rows.at(-1).cut : past.cuts.get(key) ?? past.next++;
    if (!past.cuts.has(key)) past.cuts.set(key, cut);
    if (past.rows.at(-1)?.cut !== cut) past.rows.push({ event: row.event, time: row.time, cut });
    versions.set(v.id, { ...v, project: row.project, time: row.time, first: prev?.first ?? row.time, born: prev?.born ?? row.event, event: row.event, turned: same ? prev.turned : row.event, revisions: (prev?.revisions ?? 0) + 1 });
    if (v.branch) byBranch.set(v.branch, v.id);
    if (v.from === 'list') marks.lists++;
    revision++;
  }
  function takeSince(event) {
    const rows = q.projects.all().flatMap((p) => q.states.all(p.id, FILE_STATE, event)).sort((a, b) => a.event - b.event);
    for (const r of rows) take(q.state.get(r.at));
    return rows.at(-1)?.event ?? event;
  }
  // Reads what the log has gained. A write that was undone leaves heads that are no longer in it:
  // they are dropped, and with a state taken after the last good one everything is read again.
  let taken = 0;
  let turn = keptTurn();
  function sync() {
    // Clips left the film, or are back in it.
    if (turn !== keptTurn()) { moveAll(); turn = keptTurn(); }
    const head = store.head();
    if (heads.length && heads.at(-1).hash === head.hash) return;
    while (heads.length && q.hash.get(heads.at(-1).id)?.hash !== heads.at(-1).hash) { heads.pop(); moveAll(); }
    const from = heads.at(-1)?.id ?? 0;
    if (taken > from) { versions.clear(); pasts.clear(); byBranch.clear(); revision++; taken = 0; }
    if (!from) { moveAll(); taken = takeSince(taken); known.forget(); known.read(); } else {
      let states = taken === 0; let made = false;
      for (const e of q.since.all(from)) {
        if (e.kind === 'observation') {
          if (e.name === FILE_STATE) states = true;
          else if (e.name === INSIDE || e.name === LAID) made = true;
          else if (String(e.name).startsWith('fcp.')) marks.library++;
          else marks.clips++;
        } else if (ASSET_KINDS.has(e.kind)) { marks.assets++; marks.clips++; }
        else if (e.kind === 'branch') marks.branches++;
      }
      if (states) taken = takeSince(taken);
      if (made) { known.read(); marks.made++; }
    }
    heads = [...heads.slice(1 - HEADS), head];
  }

  // ---------- the clip a file's shot names, and where rec places it ----------

  // The clips of a project by file name, read once for each state of its clips.
  let names = { mark: -1, projects: new Map() };
  function clipsOf(project) {
    sync();
    if (names.mark !== marks.clips) names = { mark: marks.clips, projects: new Map() };
    if (!names.projects.has(project)) {
      const canon = copyIndexOf(store, project).canonicalOf;
      const byPath = new Map();
      const byBase = new Map();
      const byStem = new Map();
      const byId = new Map();
      const called = new Map();
      const add = (map, key, asset) => map.set(key, (map.get(key) ?? new Set()).add(asset));
      for (const r of q.paths.all(project)) {
        const asset = canon.get(r.asset) ?? r.asset;
        byPath.set(r.path, asset);
        const base = path.basename(r.path).toLowerCase().normalize('NFC');
        add(byBase, base, asset);
        add(byStem, stemOf(base), asset);
        for (const k of new Set([base, stemOf(base)])) called.set(k, [...(called.get(k) ?? []), { own: r.asset, asset, path: r.path }]);
        const id = String(r.asset).toLowerCase();
        const list = byId.get(id.slice(0, ID_LEAD)) ?? [];
        if (!list.some((x) => x.id === id)) byId.set(id.slice(0, ID_LEAD), [...list, { id, asset }]);
      }
      names.projects.set(project, { byPath, byBase, byStem, byId, called, starts: new Map(), others: new Map() });
    }
    return names.projects.get(project);
  }
  // The clip a shot names: { asset }, or { more: true } when more than one clip answers to it, or
  // {} when none does. By its number ("#358", clip-numbers.mjs), which is no other name. First by the start of a clip's id (its first 8 characters or more): exactly
  // one clip must start so, and with two or more none is picked. Then by its path, else its file
  // name, else (when it gives no extension) its name without one; a name two different clips carry
  // matches neither. Then by the same name under another type of file of the same kind (otherType). Last,
  // by the start of a file name (8 characters or more of it): exactly one of the project's files must
  // start so. times: { in, out } of the shot, in seconds of the clip it names.
  function clipMatch(project, media, times = null) {
    const { byPath, byBase, byStem, byId, starts } = clipsOf(project);
    const n = readNumber(media);
    if (n !== null) { const asset = clipNumbers(store, project).clipAt(n); return asset ? { asset } : {}; }
    if (ID_START.test(media)) {
      const start = media.toLowerCase();
      const hits = new Set((byId.get(start.slice(0, ID_LEAD)) ?? []).filter((x) => x.id.startsWith(start)).map((x) => x.asset));
      if (hits.size === 1) return { asset: [...hits][0] };
      if (hits.size > 1) return { more: true };
    }
    if (byPath.has(media)) return { asset: byPath.get(media) };
    const base = path.basename(media).toLowerCase().normalize('NFC');
    const sets = [byBase.get(base), ...(path.extname(base) ? [] : [byStem.get(base)])].filter((s) => s?.size);
    for (const set of sets) if (set.size === 1) return { asset: [...set][0] };
    if (sets.length) return { more: true };
    const other = otherType(project, base, times);
    if (other) return other;
    if (base.length < ID_LEAD) return {};
    if (!starts.has(base)) {
      const hits = new Set();
      for (const [name, set] of byBase) if (name.startsWith(base)) for (const a of set) hits.add(a);
      starts.set(base, hits.size === 1 ? { asset: [...hits][0] } : hits.size ? { more: true } : {});
    }
    return starts.get(base);
  }
  // A GoPro writes one recording twice under one number: GX010532.MP4, or GH, and beside it a small one, GL010532. Where cut0 holds
  // the one and a shot names the other it is the same clip, second for second.
  const GOPRO_TWIN = /^g([xhl])(\d{6})$/;
  const twinsOf = (stem, called) => { const m = GOPRO_TWIN.exec(stem); return m ? ['x', 'h', 'l'].filter((k) => k !== m[1]).flatMap((k) => (called.get(`g${k}${m[2]}`) ?? []).map((c) => ({ ...c, named: `G${m[1].toUpperCase()}`, as: `G${k.toUpperCase()}` }))) : []; };
  // The clips that have a file's name under another type of file of the same kind: a camera's original,
  // x.mov, that cut0 holds as x.mp4, converted for the edit. [{ own, asset, held, end }] as clipsCalled gives
  // them, with the type cut0 has and the last second a range of it may have.
  function othersCalled(project, name) {
    const { called, others } = clipsOf(project);
    const base = path.basename(String(name).trim()).toLowerCase().normalize('NFC');
    if (!others.has(base)) {
      const kind = kindOf(path.extname(base));
      const same = called.get(stemOf(base)) ?? [];
      others.set(base, !kind ? [] : (same.length ? same : twinsOf(stemOf(base), called)).flatMap((c) => {
        const a = store.getAsset(c.asset);
        if (a?.type !== kind) return [];
        // Half a frame past the end is still the end, as a file that rounds its times writes it.
        // The small one of a GoPro's two ends a few frames before the other.
        const end = kind === 'image' ? Infinity : (readTime(a.duration_exact ?? a.duration)?.toNumber() ?? 0) + (c.as ? 0.1 : 0.5 / (readTime(a.rate)?.toNumber() || 1000));
        return [{ own: c.own, asset: c.asset, held: c.as ?? path.extname(c.path).toLowerCase(), ...(c.named ? { named: c.named } : {}), end }];
      }));
    }
    return others.get(base);
  }
  // The files whose names come nearest to one that no clip has: with the same name of the camera in them, or its GoPro twin, and
  // something before or after it. Only what to look at: nothing is matched by it. [path], for a person's own folder.
  function nearNames(project, name, most = 3) {
    const { called } = clipsOf(project); const stem = stemOf(path.basename(String(name).trim()).toLowerCase().normalize('NFC')); const core = /[a-z]{2,5}[_-]?\d{4,8}/.exec(stem)?.[0]; if (!core) return [];
    const g = GOPRO_TWIN.exec(core); const cores = g ? ['x', 'h', 'l'].map((k) => `g${k}${g[2]}`) : [core]; const out = new Map();
    for (const list of called.values()) for (const c of list) { const s = stemOf(path.basename(c.path).toLowerCase().normalize('NFC')); if (!out.has(c.asset) && cores.some((k) => new RegExp(`(?:^|[^a-z0-9])${k}(?![0-9])`).test(s))) out.set(c.asset, c.path); }
    return [...out.values()].slice(0, most);
  }
  // Whether a range lies in such a clip: the name is all that says it is the same one.
  const holds = (c, times) => c.end === Infinity || (!!times && timed(times) && times.in < c.end && times.out <= c.end);
  // The one of them a shot of a file plays: { asset, named, held } with the two types; { more: true } for
  // several; else null, also when the shot gives no range to hold against it.
  function otherType(project, base, times) {
    const hits = othersCalled(project, base);
    if (new Set(hits.map((c) => c.asset)).size > 1) return { more: true };
    return hits.length && holds(hits[0], times) ? { asset: hits[0].asset, named: hits[0].named ?? path.extname(base), held: hits[0].held } : null;
  }
  const clipOf = (project, media, times = null) => clipMatch(project, media, times).asset ?? null;
  // Every file of a project that has a name, whole or without its ending, as { own, asset }: the clip it
  // is, and the one it stands for among its copies. With a path, the files at it when there are any.
  function clipsCalled(project, name) {
    const said = String(name).trim().normalize('NFC');
    const list = clipsOf(project).called.get(path.basename(said).toLowerCase()) ?? [];
    const there = list.filter((c) => c.path.normalize('NFC') === said);
    return (there.length ? there : list).map(({ own, asset }) => ({ own, asset }));
  }
  // Where each shot of a state starts from its first one, in seconds: by its place in the film where that is
  // given, else by the lengths before it.
  function startsOf(v) {
    const first = v.shots[0]?.rec?.[0];
    let at = 0;
    return v.shots.map((s) => {
      const from = s.rec && v.fps > 0 ? (s.rec[0] - first) / v.fps : at;
      at = from + (timed(s) ? (s.out - s.in) * 100 / (s.speed > 0 ? s.speed : 100) : 0);
      return from;
    });
  }
  const nameOf = (media) => path.basename(media).toLowerCase().normalize('NFC');
  const partOf = (v) => v.scene ?? `name:${nameKey(v.part)}`;
  // The shots of a followed folder's edit lists that have a clip, by the tenth of a second they start at in it: of
  // the versions made of lists, and of the lists that stand for the version of a version file, which only the one
  // who reads the folders knows (listsFrom).
  let beside = null;
  const listsFrom = (from) => { beside = from; };
  const listsMark = () => `${marks.lists}\0${beside?.mark() ?? ''}`;
  const listed = new Map();
  function listedIn(project, folder) {
    const key = `${project}\0${folder}`;
    const mark = listsMark();
    const x = listed.get(key)?.clips === marks.clips ? listed.get(key) : { clips: marks.clips, mark: null, read: new Map(), at: new Map() };
    listed.set(key, x);
    if (x.mark === mark) return x.at;
    const now = new Map();
    for (const v of versions.values()) if (v.from === 'list' && v.project === project && v.folder === folder) now.set(v.id, { stamp: v.event, v, shots: () => { const from = startsOf(v); return v.shots.map((s, i) => [s.media, s.in, s.out, from[i]]); } });
    for (const l of beside?.of(folder) ?? []) { const v = versions.get(l.version); if (v?.project === project) now.set(l.file, { stamp: l.stamp, v, shots: () => l.shots }); }
    for (const [id, stamp] of x.read) if (now.get(id)?.stamp !== stamp) { for (const [k, list] of x.at) x.at.set(k, list.filter((e) => e.id !== id)); x.read.delete(id); }
    for (const [id, { stamp, v, shots }] of now) {
      if (x.read.has(id)) continue;
      x.read.set(id, stamp);
      for (const [media, from, to, at] of shots()) {
        const asset = media && typeof from === 'number' && typeof to === 'number' ? clipMatch(project, media, { in: from, out: to }).asset : null;
        if (!asset) continue;
        const k = Math.round(from * 10);
        x.at.set(k, [...(x.at.get(k) ?? []), { id, name: nameOf(media), asset, in: from, out: to, part: partOf(v), from: at }]);
      }
    }
    x.mark = mark;
    return x.at;
  }
  // The clip of a shot whose name is the start of several clips' names, as a version file that cuts its names
  // short writes it: an edit list of the same folder has the same shot (that start of a name, the same in and
  // out to half a frame) with the whole name. Of several, the one at the same place in the part; else null.
  function clipInLists(v, i) {
    const s = v.shots[i];
    if (!v.folder || !timed(s)) return null;
    const at = listedIn(v.project, v.folder);
    if (!at.size) return null;
    const frame = 1 / (v.fps ?? rateFor(v.project, null, null)?.fps ?? 25);
    // A time written to the thousandth may be half of one off.
    const near = (a, b) => Math.abs(a - b) <= frame / 2 + 0.001;
    const k = Math.round(s.in * 10);
    const all = [k - 1, k, k + 1].flatMap((n) => at.get(n) ?? []).filter((e) => e.name.startsWith(nameOf(s.media)) && near(e.in, s.in) && near(e.out, s.out));
    const one = (list) => (new Set(list.map((e) => e.asset)).size === 1 ? list[0].asset : null);
    if (!all.length || one(all) || !v.part) return one(all);
    const from = startsOf(v)[i];
    return one(all.filter((e) => e.part === partOf(v) && Math.abs(e.from - from) <= frame + 0.001));
  }
  // A state's shots with the clips cut0 has now: a clip taken in after the file was read is matched. One
  // matched under another type of file carries both types (as), and is worked out each time, so the file
  // it names takes its place once cut0 has it.
  const matched = (v) => v.shots.map((s, i) => {
    if (s.asset || !s.media) return s;
    const { asset = null, named, held, more } = clipMatch(v.project, s.media, s);
    return { ...s, asset: more ? clipInLists(v, i) : asset, ...(named ? { as: { named, held } } : {}) };
  });
  // How far the edit lists are read that what a state plays may hang on.
  const listsFor = (v) => ([v, ...(v.pieces ?? [])].some((x) => x.shots?.some((s) => !s.asset && s.media)) ? listsMark() : null);

  // The Final Cut projects of a project, listed once for each library read (listing them reads
  // every one of them).
  const ties = new Map();
  function projectsOf(project) {
    const at = q.newestProject.get(project)?.e ?? 0;
    if (ties.get(project)?.at !== at) {
      let read = [];
      try { read = at ? finalCut(store, project).projects() : []; } catch (e) { if (!(e instanceof Refusal)) throw e; }
      ties.set(project, { at, read });
    }
    return ties.get(project).read;
  }
  // The frame rate a version's rec frames count in: the file's own fps; else the project's own
  // from its Final Cut read (the rate of the Final Cut project the version is tied to, else the
  // one rate every project of the library has); else none. Never a number of cut0's own.
  function rateFor(project, fileFps, sequence) {
    if (fileFps) return { fps: fileFps, from: 'file' };
    const list = projectsOf(project);
    const numOf = (r) => { const n = readTime(r)?.toNumber() ?? null; return n && n > 0 ? n : null; };
    const tied = sequence ? numOf(list.find((x) => x.sequence === sequence)?.rate) : null;
    if (tied) return { fps: tied, from: 'final cut' };
    const rates = new Set(list.map((x) => x.rate).filter(Boolean));
    const one = rates.size === 1 ? numOf([...rates][0]) : null;
    return one ? { fps: one, from: 'final cut' } : null;
  }
  // The frame rate of a film, for a cut that gives none of its own, as an exact rate: the newest Final Cut
  // project read, else the rate most of its version files count in; null when neither says one.
  const films = new Map();
  function filmRate(project) {
    sync();
    const mark = `${marks.assets}\0${marks.library}\0${revision}`;
    if (films.get(project)?.mark !== mark) {
      const own = projectFrameRate(store, project);
      const counts = new Map();
      for (const v of own?.source === 'project' ? [] : versions.values()) {
        const r = v.project === project ? rateOf(v.fps) : null;
        if (r) counts.set(r.toString(), { rate: r, n: (counts.get(r.toString())?.n ?? 0) + 1 });
      }
      const most = [...counts.values()].reduce((m, x) => (!m || x.n > m.n ? x : m), null);
      films.set(project, { mark, rate: own?.source === 'project' ? own.rate : most?.rate ?? null });
    }
    return films.get(project).rate;
  }
  // Where a version's shots lie in its part, from their rec frames: { placed: true, fps, from,
  // first, last (frames from the part's start), line } or { placed: false, line }, where line says
  // in plain words why rec was not used, or what is odd in it; null when there is nothing to say.
  function placeOf(project, shots, fileFps, sequence) {
    const lacking = shots.findIndex((s) => !s.rec);
    if (shots.every((s) => !s.rec)) return { placed: false, line: null };
    if (lacking >= 0) return { placed: false, line: `shot ${lacking + 1} gives no rec that can be read, so the shots are placed by their in and out` };
    const rate = rateFor(project, fileFps, sequence);
    if (!rate) {
      const several = new Set(projectsOf(project).map((x) => x.rate).filter(Boolean)).size > 1;
      return { placed: false, line: `the file gives no fps and ${several ? "this project's Final Cut projects do not share one frame rate" : 'this project has no frame rate of its own from Final Cut'}, so the shots are placed by their in and out` };
    }
    const odd = shots.findIndex((s, i) => i > 0 && s.rec[0] !== shots[i - 1].rec[1]);
    return {
      placed: true, fps: rate.fps, from: rate.from, first: shots[0].rec[0], last: shots.reduce((m, s) => Math.max(m, s.rec[1]), 0),
      line: odd < 0 ? null : `shots ${odd} and ${odd + 1} ${shots[odd].rec[0] > shots[odd - 1].rec[1] ? 'leave a gap' : 'overlap'} in the file's rec frames`,
    };
  }

  // A state of a file as a cut of cut0's own clips: { ranges, duration_s, refused }. The ranges are
  // what plays when cut0 has every clip and each source range is as long as the shot's place; else
  // there are none, duration_s is the length the file gives, and refused says in plain words what
  // was wrong when no clip was missing. sounds, beside the ranges and only when the file gives any:
  // where each shot's own sound starts and ends in its clip, null as far as it is not said.
  // A range lies on its clip's own frames, up to half of one beside what the file says. said, beside the
  // ranges, is each shot as the file has it, exactly: its in, and an out as far behind it as the shot lasts
  // in whole frames of the version's rate (its rec, else its in and out). rate is that rate, null with none.
  // state: { project, shots, fps?, fcp? }.
  function cutOf(state) {
    const shots = matched(state);
    const place = placeOf(state.project, shots, state.fps ?? null, state.fcp?.sequence ?? null);
    const rate = rateOf((place.placed ? place.fps : rateFor(state.project, state.fps ?? null, state.fcp?.sequence ?? null)?.fps) ?? null);
    const total = place.placed ? round6((place.last - place.first) / place.fps)
      : shots.length && shots.every(timed) ? round6(shots.reduce((n, s) => n + (s.out - s.in), 0)) : null;
    const none = (refused = null) => ({ ranges: [], duration_s: total, refused });
    if (!shots.length || !shots.every((s) => s.asset && !s.unusable)) return none();
    // A source range longer or shorter than the shot's place is not a cut cut0 can play: which
    // part of it plays is not said.
    if (place.placed && !shots.every((s) => !timed(s) || Math.abs((s.rec[1] - s.rec[0]) / place.fps - (s.out - s.in)) <= 1 / place.fps + 1e-6)) return none(LENGTHS_LINE);
    try {
      const getAsset = (id) => (store.inProject(state.project, id) ? store.getAsset(id) : null);
      const ranges = shots.map((s, i) => {
        const r = parseSubject({ asset: s.asset, in: s.in, out: s.out }, { project: state.project, getAsset }, `ranges[${i}]`);
        return { uri: r.subject, asset: r.about.asset, in: r.about.in, out: r.about.out };
      });
      const sounds = shots.map((s) => (s.sound_in === undefined && s.sound_out === undefined ? null : { in: s.sound_in ?? null, out: s.sound_out ?? null }));
      const said = shots.map((s) => {
        if (!timed(s)) return null;
        const from = seconds(s.in);
        const lasts = seconds(s.out).sub(from);
        const frames = !rate ? null : place.placed ? BigInt(s.rec[1] - s.rec[0]) : nearestFrame(lasts, rate);
        return { in: from.toString(), out: from.add(frames ? onGrid(frames, rate) : lasts).toString() };
      });
      const length = said.reduce((n, r) => (r ? n.add(seconds(r.out).sub(seconds(r.in))) : n), seconds(0));
      return { ranges, said, rate: rate?.toString() ?? null, ...(sounds.some(Boolean) ? { sounds } : {}), duration_s: round6(length.toNumber()), refused: null };
    } catch (e) {
      if (!(e instanceof Refusal)) throw e;
      return none(e.problems.map((p) => p.fix).join(' ').slice(0, 600));
    }
  }

  // ---------- what a version plays now, and what it played then ----------

  const keepIn = (map, key, value) => { if (map.size >= MOST_KEPT) map.clear(); map.set(key, value); return value; };
  // By the event that holds the state. A clip read while the version stands still names the same
  // clips: the cut is worked out again only when they, a clip itself or a library changed.
  const cuts = new Map();
  function cutAt(state) {
    const hit = cuts.get(state.event);
    if (hit && hit.clips === marks.clips && hit.library === marks.library && hit.lists === listsFor(state)) return hit.cut;
    const shots = matched(state);
    const ids = shots.map((s) => s.asset ?? '').join();
    if (hit && hit.assets === marks.assets && hit.library === marks.library && hit.ids === ids) { hit.clips = marks.clips; hit.lists = listsFor(state); return hit.cut; }
    if (cuts.size > versions.size + MOST_KEPT) cuts.clear();
    const cut = cutOf({ ...state, shots });
    cuts.set(state.event, { ...marks, lists: listsFor(state), ids, cut });
    return cut;
  }
  const filed = (branch) => { sync(); const id = byBranch.get(branch); return id ? { now: versions.get(id), past: pasts.get(id) } : null; };
  // The row that held at a moment ({ event, time }): the newest one not after it.
  function rowAt(past, when) {
    for (let i = past.rows.length - 1; i >= 0; i--) {
      const r = past.rows[i];
      if (r.event <= when.event && (!when.time || r.time <= when.time)) return r;
    }
    return past.rows[0];
  }
  const earlier = new Map();
  function stateAt(row) {
    const hit = earlier.get(row.event);
    if (hit) return hit;
    const ev = q.event.get(row.event);
    return keepIn(earlier, row.event, { ...parse(ev.payload).value, project: ev.project, time: ev.time, event: row.event });
  }

  const numRun = (run) => Number(String(run).slice(1)) || 0;
  // Where the last item of a project's own line ends in one read, as an exact time, or null.
  const ends = new Map();
  function endOf(project, sequence, run) {
    const k = `${project}\0${sequence}\0${run}`;
    if (ends.has(k)) return ends.get(k);
    let end = null;
    for (const r of q.ends.iterate(project, sequence, numRun(run), run)) {
      const v = parse(r.value) ?? {};
      if ((v.connected_to ?? null) === null && v.kind !== 'transition') { end = r.t_out; break; }
    }
    return keepIn(ends, k, end);
  }
  // A Final Cut project from start to end, as it was last read; null when no read has it.
  const lengths = new Map();
  function wholeProject(project, sequence) {
    sync();
    const k = `${project}\0${sequence}`;
    if (lengths.get(k)?.mark !== marks.library) {
      const at = q.runAt.get(project, sequence, Number.MAX_SAFE_INTEGER);
      const out = at ? endOf(project, sequence, at.run) : null;
      const uri = out ? rangeUri(sequence, '0', readTime(out).toString()) : `cut0://asset/${sequence}`;
      keepIn(lengths, k, { mark: marks.library, cut: !at ? null : {
        ranges: [{ uri, asset: sequence, in: out ? '0' : null, out: out ? readTime(out).toString() : null }], duration_s: out ? round6(readTime(out).toNumber()) : 0,
      } });
    }
    return lengths.get(k).cut;
  }

  // What a version plays now: { ranges, duration_s }, or null when its own record says it for good.
  // record: what the record of the version holds (its ranges, and its Final Cut project).
  function playing(branch, project, record) {
    if (record.sequence) return wholeProject(project, record.sequence);
    const f = filed(branch);
    return f ? cutAt(f.now) : null;
  }
  // What it played at a moment ({ event, time }), the same way. A version of a Final Cut project
  // plays the project as the owner keeps it, so it is followed there too; changedSince says it moved.
  function played(branch, when) {
    const row = q.payload.get(branch);
    if (!row) return null;
    const f = JSON.parse(row.data).sequence ? null : filed(branch);
    if (!f) return null;
    const r = rowAt(f.past, when);
    return r.cut === f.past.rows.at(-1).cut ? cutAt(f.now) : cutAt(stateAt(r));
  }
  // The event by which what a version plays at a moment is pinned (now, with no moment given): the
  // first that held it, so one cut has one pin however often its file came back to it. Null for a
  // version that is not followed.
  function pinOf(branch, when = null) {
    const f = filed(branch);
    if (!f) return null;
    const { cut } = when ? rowAt(f.past, when) : f.past.rows.at(-1);
    return f.past.rows.find((r) => r.cut === cut).event;
  }

  // When a followed version played the cut it played at a moment (now, with none given): { cut, spans },
  // each span { from, to, first }, to null while it still does, first when cut0 never saw it play
  // anything before. cut is the event that first held it. Null for a version that is not followed.
  function spansOf(branch, when = null) {
    const f = filed(branch);
    if (!f) return null;
    const { rows } = f.past;
    const { cut } = when ? rowAt(f.past, when) : rows.at(-1);
    return {
      cut: rows.find((r) => r.cut === cut).event,
      spans: rows.flatMap((r, i) => (r.cut === cut ? [{ from: r.time, to: rows[i + 1]?.time ?? null, first: i === 0 }] : [])),
    };
  }

  // The version that answers an option of a decision: the one the option names, else the newest one
  // that names the option, else the version whose id or (one alone, on the same scene) name it has.
  let answers = { mark: -1, projects: new Map() };
  function branchOfOption(project, decision, scene, option) {
    if (!option) return null;
    if (option.branch) return option.branch;
    sync();
    if (answers.mark !== marks.branches) answers = { mark: marks.branches, projects: new Map() };
    if (!answers.projects.has(project)) {
      const list = { ids: new Set(), options: new Map(), names: new Map() };
      for (const r of q.answers.all(project)) {
        list.ids.add(r.id);
        const o = parse(r.data)?.option;
        if (o) list.options.set(`${o.decision}/${o.option}`, r.id);
        const k = `${r.scene}\0${String(r.label).trim().toLowerCase()}`;
        list.names.set(k, [...(list.names.get(k) ?? []), r.id]);
      }
      answers.projects.set(project, list);
    }
    const { ids, options, names } = answers.projects.get(project);
    const hit = options.get(`${decision}/${option.id}`);
    if (hit || option.version || option.media?.length) return hit ?? null;
    if (BRANCH.test(option.id)) return ids.has(option.id) ? option.id : null;
    const named = scene && typeof option.label === 'string' ? names.get(`${scene}\0${option.label.trim().toLowerCase()}`) ?? [] : [];
    return named.length === 1 ? named[0] : null;
  }

  // The shots a followed version's file gave at a moment, matched to cut0's clips, or null.
  function filedAt(branch, when) {
    const f = filed(branch);
    if (!f) return null;
    const r = rowAt(f.past, when);
    return matched(r.cut === f.past.rows.at(-1).cut ? f.now : stateAt(r));
  }

  // What a followed version shows of cut0's clips, by its own file, now or at a moment: { shots, pieces },
  // in seconds from the start of its first shot, or null for a version that is not followed. Unlike what
  // it plays, this is there too where cut0 lacks some of its clips. shots: [{ shot, asset, in, out, at,
  // end, sure }], shot its number in the file, in and out what is seen of the clip, sure when that and
  // its place are known. pieces: [{ at, end, shots }], shots the same inside a rendered piece, or null
  // where the file does not say. made and heard: what is in the made pieces of a list (madeIn).
  const shownNow = new Map();
  function shownBy(branch, when = null) {
    const f = filed(branch);
    if (!f) return null;
    const row = when ? rowAt(f.past, when) : null;
    const state = !row || row.cut === f.past.rows.at(-1).cut ? f.now : stateAt(row);
    const hit = shownNow.get(state.event);
    if (hit && hit.clips === marks.clips && hit.made === marks.made && hit.library === marks.library && hit.lists === listsFor(state)) return hit.shown;
    const shots = matched(state);
    const place = placeOf(state.project, shots, state.fps ?? null, state.fcp?.sequence ?? null);
    const fps = place.placed ? place.fps : rateFor(state.project, state.fps ?? null, state.fcp?.sequence ?? null)?.fps ?? null;
    const start = place.placed ? place.first / fps : 0;
    const from = (state.preview_from_s ?? 0) - start;
    const shown = {
      shots: laid(shots, place.placed ? fps : null, -start),
      pieces: (state.pieces ?? []).map((p) => {
        const inside = p.shots ? matched({ project: state.project, folder: state.folder, fps: state.fps, shots: p.shots }) : null;
        return { at: p.from_s + from, end: p.to_s + from, shots: inside && laid(inside, inside.every((s) => s.rec) ? fps : null, p.from_s + from) };
      }),
      meant: (state.meant ?? []).map((m) => ({ at: m.from_s + from, end: m.to_s + from })),
      ...madeIn(state, fps, (t) => t + from),
    };
    keepIn(shownNow, state.event, { clips: marks.clips, made: marks.made, library: marks.library, lists: listsFor(state), shown });
    return shown;
  }

  // The made pieces a state of a list plays, with what of cut0's clips is seen or heard in each as far as that is known, and what
  // its rows of sound play straight from a clip: { made, heard }. made: [{ media, kind, at, end, over, shots, maybe, song }],
  // shots as laid gives them, null where nothing is known of the inside; maybe the same of what was found and is not sure.
  function madeIn(state, fps, time) {
    const { project, folder } = state; const clip = (media, times) => clipMatch(project, media, times); const isClip = (media) => { const c = clip(media, null); return !!(c.asset || c.more); };
    const shot = (p, i) => { const asset = p.asset ?? clip(p.media, { in: p.in, out: p.out }).asset; return asset ? [{ shot: i + 1, asset: copyIndexOf(store, project).canonicalOf.get(asset) ?? asset, in: p.in, out: p.out, at: time(p.from_s), end: time(p.to_s), sure: true, sound: {} }] : []; };
    const made = piecesOf(state, isClip, known.laidOver(project, folder, state.file), fps).map((p) => {
      const is = known.of(project, folder, p.media); const parts = partsIn(p, is?.parts ?? []); const sure = parts.filter((x) => x.sure !== false).flatMap(shot);
      return { media: p.media, kind: p.kind, at: time(p.from_s), end: time(p.to_s), ...(p.over ? { over: true } : {}), shots: sure.length ? sure : null, maybe: parts.filter((x) => x.sure === false).flatMap(shot), ...(is?.song ? { song: true } : {}), ...(is ? { by: is.by } : {}) };
    });
    const heard = (state.sounds ?? []).flatMap(([media, from, a, b], i) => {
      if (!media || typeof from !== 'number' || typeof a !== 'number' || !(b > a)) return []; const { asset } = clip(media, { in: from, out: from + b - a });
      return asset && q.type.get(asset)?.type === 'video' ? [{ shot: i + 1, asset, in: from, out: from + b - a, at: time(a), end: time(b), sure: true, sound: {} }] : [];
    });
    return { made, heard };
  }
  // What is known inside a made piece, by its file name: { of(media), size }, size moving when more is.
  const madeNamed = (project) => { sync(); return { of: (media) => known.named(project, media), size: known.size }; };
  // For the one who looks inside them (made-work.mjs): the pieces of every version that plays now, by the file each is.
  const madeOf = (branch) => { sync(); const f = filed(branch); return f ? { state: f.now, pieces: piecesOf(f.now, (media) => { const c = clipMatch(f.now.project, media, null); return !!(c.asset || c.more); }, known.laidOver(f.now.project, f.now.folder, f.now.file), f.now.fps ?? rateFor(f.now.project, null, null)?.fps ?? null) } : null; };

  // What the file of a followed version gave at an event and each time it came to play something else
  // since, newest first and no more than most of them; nothing for any other version.
  function pastShots(branch, event, most) {
    const f = filed(branch);
    if (!f) return [];
    const first = rowAt(f.past, { event });
    const rows = [first, ...f.past.rows.filter((r) => r.event > first.event).slice(-(most - 1))];
    return rows.map((r) => matched(stateAt(r))).reverse();
  }

  // One timeline in one read, in what it plays, whole or a range of it: { mark, refs }, a mark of each
  // item's place, its pieces and their ranges, its own sound where that is cut apart and the words of
  // a title, and the projects inside it. A read is never written again, so neither is its mark.
  const timelines = new Map();
  function timeline(project, sequence, run, [from, to]) {
    const k = `${project}\0${sequence}\0${run}\0${from}\0${to}`;
    const hit = timelines.get(k);
    if (hit) return hit;
    const refs = new Set();
    const says = [];
    for (const r of q.placed.all(project, sequence, numRun(run), run)) {
      if (from !== null && r.in_s !== null && !(r.in_s < to - 1e-6 && r.out_s > from + 1e-6)) continue;
      const v = parse(r.value) ?? {};
      if (typeof v.ref_sequence === 'string') refs.add(v.ref_sequence);
      says.push(r.name === 'fcp.title' ? ['title', r.t_in, r.t_out, v.text_values ?? null]
        : [r.t_in, r.t_out, v.kind ?? null, v.lane ?? 0, v.enabled ?? true, v.sources ?? [], v.ref_sequence ?? null, v.source_start ?? null, v.video_angle ?? null, v.audio ? [v.audio.in, v.audio.out, v.audio.sources ?? []] : null]);
    }
    return keepIn(timelines, k, { mark: sha(JSON.stringify(says)), refs: [...refs] });
  }
  function timelineMark(project, sequence, event, span = [null, null], depth = 0) {
    const at = q.runAt.get(project, sequence, event);
    if (!at) return null;
    const { mark, refs } = timeline(project, sequence, at.run, span);
    return refs.length && depth < MOST_NESTED ? sha([mark, ...refs.map((s) => timelineMark(project, s, event, undefined, depth + 1))].join('\n')) : mark;
  }
  // Whether two reads are of one saved state of a project, by two versions of the reader: the newer one
  // may say more of it, and nothing in it changed.
  const readAgain = (a, b) => a.actor_version !== b.actor_version && a.saved !== null && a.saved === b.saved;
  // The time of the read that last changed a project after an event: the newest read whose saved
  // time or length is not the one before it; the newest read of all when none says so.
  function projectMoved(project, sequence, after) {
    const rows = q.runs.all(project, sequence, Number.MAX_SAFE_INTEGER, after);
    const before = q.runAt.get(project, sequence, after);
    const says = (r) => { const v = parse(r.value) ?? {}; return JSON.stringify([v.saved ?? null, v.duration ?? null, endOf(project, sequence, r.run)]); };
    const list = [...rows, ...(before ? q.runs.all(project, sequence, before.event, before.event - 1) : [])];
    for (let i = 0; i + 1 < list.length && i < 50; i++) if (says(list[i]) !== says(list[i + 1])) return list[i];
    return rows[0] ?? null;
  }
  const typeOf = new Map();
  const isSequence = (asset) => { if (!typeOf.has(asset)) { const t = q.type.get(asset)?.type; if (!t) return false; typeOf.set(asset, t); } return typeOf.get(asset) === 'sequence'; };
  // The Final Cut projects a version plays, whole or a range of each: [{ sequence, span }].
  const projectsIn = (record) => (record.sequence ? [{ sequence: record.sequence }]
    : (record.ranges ?? []).filter((r) => r?.asset && isSequence(r.asset)).map((r) => ({ sequence: r.asset, span: r.in !== null && r.out !== null && r.in !== undefined && r.out !== undefined ? [readTime(r.in).toNumber(), readTime(r.out).toNumber()] : undefined })));

  // Whether a version plays something else now than at a moment ({ event, time }): { at, event } of
  // the newest change, or null. Asked for what the owner said, so answers are kept by event.
  let since = { key: null, at: new Map() };
  function changedSince(branch, when) {
    if (!when || !Number.isFinite(when.event)) return null;
    sync();
    const key = `${revision}\0${marks.library}`;
    if (since.key !== key) since = { key, at: new Map() };
    const k = `${branch}\0${when.event}\0${when.time ?? ''}`;
    if (!since.at.has(k)) since.at.set(k, sinceOf(branch, when));
    return since.at.get(k);
  }
  function sinceOf(branch, when) {
    const row = q.payload.get(branch);
    if (!row) return null;
    const record = JSON.parse(row.data);
    const found = [];
    const f = filed(branch);
    if (f) {
      const last = f.past.rows.at(-1);
      if (rowAt(f.past, when).cut !== last.cut) found.push({ at: last.time, event: last.event });
    }
    for (const { sequence, span } of projectsIn(record)) {
      const was = q.runAt.get(row.project, sequence, when.event);
      const is = q.runAt.get(row.project, sequence, Number.MAX_SAFE_INTEGER);
      if (!was || was.run === is.run || readAgain(was, is)) continue;
      if (timelineMark(row.project, sequence, when.event, span) === timelineMark(row.project, sequence, Number.MAX_SAFE_INTEGER, span)) continue;
      const at = projectMoved(row.project, sequence, when.event);
      if (at) found.push({ at: at.time, event: at.event });
    }
    return found.sort((a, b) => b.event - a.event)[0] ?? null;
  }

  // ---------- the whole films, and what the film was made of at a time ----------

  const wholeFilms = createFilms(store);
  const replacedIn = db.prepare("SELECT b.id FROM branches b JOIN branch_states s ON s.branch = b.id WHERE b.project = ? AND s.state = 'superseded'");
  // What the log does not say and the one who reads the folders knows: { savedOf: when the file of a version
  // was saved, savedAt: when the film being worked on was, mark: moves when one of them does }.
  let times = null;
  const timesFrom = (t) => { times = t; };
  const savedIn = (v) => v.saved ?? times?.savedOf(v) ?? Date.parse(v.first);
  const of = (branch) => { sync(); return versions.get(byBranch.get(branch)) ?? null; };
  // When a followed version was saved, in ms; null for any other version.
  const savedOf = (branch) => { const v = of(branch); return v ? savedIn(v) : null; };
  // The time a followed version is of wherever a person or an agent reads one, as the log writes times: when its file
  // was saved, never later than when cut0 read it. Null for any other version.
  const timeIn = (v) => new Date(Math.min(savedIn(v), Date.parse(v.time))).toISOString();
  const timeOf = (branch) => { const v = of(branch); return v ? timeIn(v) : null; };
  // Whether a followed version is a try, or one the person said no to.
  const setAside = (branch) => { const v = of(branch); return !!(v?.tried || v?.rejected); };

  // The films of a project that are saved as folders of edit lists, the one made last first, and which
  // version of each part it has now (films.mjs), by the part of the film it stands in: { films, stands, now,
  // alone }, each version by its id here. Kept until the log or a file moves. One that was replaced, tried or
  // said no to is in none by itself, nor is one that stands only in a film that is a try.
  let filmsKept = { key: null, map: new Map() };
  const placeKey = (v) => v.scene ?? `name:${nameKey(v.part)}`;
  function filmsOf(project) {
    const key = `${store.head().hash}\0${times?.mark() ?? ''}`;
    if (filmsKept.key !== key) filmsKept = { key, map: new Map() };
    let out = filmsKept.map.get(project);
    if (!out) {
      sync();
      wholeFilms.sync();
      const gone = new Set(replacedIn.all(project).map((r) => r.id));
      const all = wholeFilms.list(project, (f) => times?.savedAt(f) ?? null).map((f) => ({ ...f, parts: new Map([...f.parts.values()].map((id) => versions.get(id)).filter((v) => v?.branch).map((v) => [placeKey(v), v.id])) }));
      const list = all.filter((f) => !f.tried);
      const tries = new Set(all.filter((f) => f.tried).flatMap((f) => [...f.parts.values()]));
      const stands = new Map();
      for (const f of list) for (const id of f.parts.values()) stands.set(id, [...(stands.get(id) ?? []), f]);
      const alone = [...versions.values()].filter((v) => v.project === project && v.branch && !v.tried && !v.rejected && !stands.has(v.id) && !(tries.has(v.id) && v.from === 'list' && !saysVersion(v.version)) && !gone.has(v.branch)).map((v) => ({ part: placeKey(v), id: v.id, made: savedIn(v) }));
      out = { films: list, stands, now: filmNow(list, alone), alone, at: new Map() };
      filmsKept.map.set(project, out);
    }
    return out;
  }

  // What the film was made of, by the followed folders alone: what the person picked and Final Cut's own cut
  // stand on top of it (scene-tree.mjs filmOf). { branch }: the film that version belongs to, the newest whole
  // film it stands in, else the film as it stood when it was saved. { at }: as it stood then, in ms; with
  // Infinity as it is now. Gives { film, at, whole, parts }: parts a Map of a part's id to { branch, film, at },
  // whole when the film is all of it, so that a part it lacks had nothing then. A film is { id, name, at }.
  // Null for a version that is not followed.
  function filmAt(project, { branch = null, at = Infinity } = {}) {
    const all = filmsOf(project);
    const v = branch ? of(branch) : null;
    if (branch && !v) return null;
    const own = v ? all.stands.get(v.id)?.[0] ?? null : null;
    const when = own ? own.made : v ? savedIn(v) : at;
    const key = own ? own.id : v ? v.id : when;
    let out = all.at.get(key);
    if (!out) {
      const said = (f) => (f ? { id: f.id, name: f.name, at: f.made } : null);
      const whole = !!own && own.parts.size * 2 >= Math.max(...all.films.map((f) => f.parts.size));
      const made = new Map(whole ? [] : when === Infinity ? all.now : filmNow(all.films.filter((f) => f.made <= when), all.alone.filter((x) => x.made <= when)));
      for (const [part, id] of own?.parts ?? (v ? [[placeKey(v), v.id]] : [])) made.set(part, { id, film: own });
      const parts = new Map();
      for (const { id, film } of made.values()) { const x = versions.get(id); if (x?.scene) parts.set(x.scene, { branch: x.branch, film: said(film), at: film ? film.made : savedIn(x), ...(x.whole ? { whole: true } : {}) }); }
      out = { film: said(own), at: when, whole, parts };
      all.at.set(key, out);
    }
    return out;
  }
  // When a version of a Final Cut project came to play what it plays, in ms: when its project was last changed
  // in Final Cut, by the time that is written in it, else when cut0 first read it so. made: when the version was.
  function movedAt(branch, made) {
    const num = Number(branch.slice(1));
    const since = changedSince(branch, saidWhen(num));
    const { project, data } = q.payload.get(branch);
    const wrote = projectsIn(JSON.parse(data)).map(({ sequence }) => Date.parse(q.runAt.get(project, sequence, since ? Number.MAX_SAFE_INTEGER : num)?.saved));
    const read = Date.parse(since ? since.at : made);
    return wrote.length && wrote.every(Number.isFinite) ? Math.min(read, Math.max(...wrote)) : read;
  }

  return {
    sync, versions, revision: () => revision,
    timesFrom, savedIn, savedOf, timeIn, timeOf, setAside, filmsOf, filmAt, movedAt,
    clipMatch, clipOf, clipInLists, listsFrom, startsOf, clipsCalled, othersCalled, nearNames, holds, matched, projectsOf, rateFor, filmRate, placeOf, cutOf,
    refusedOf: (state) => cutAt(state).refused,
    // The state of a file an event holds, as a pin (pinOf) names it.
    stateOf: (event) => stateAt({ event }),
    playing, played, pinOf, spansOf, filedAt, shownBy, madeOf, madeNamed, made: known, pastShots, changedSince, branchOfOption,
  };
}
