// The edit lists of a followed folder (edit-rows.mjs reads one, edit-names.mjs says which part and version it
// is), made into versions as the version files of follower.mjs are. An agent saves the whole film again and
// again, most of it unchanged, and copies it to where it sends it from. So a version is what plays in it, not
// a file:
//
//   - a table that a version file names as its own (edit_table) is that version;
//   - a list that plays what a version of its part plays already is that version, saved once more. Nothing new
//     is made, whatever its name or its folder; a reason it gives later is added to the version;
//   - where a version file has the same pictures, the list is that file's version, named as the file names it: the
//     one with its sound, else the one saved nearest to it (edit-pairs.mjs);
//   - a list with no version's name is the version being worked on: it is changed in place as it is saved, and
//     is the named one as soon as a list with that name plays the same;
//   - a list that is saved again under its own name changes its version, unless another list still stands for
//     what it was: then it is a version of its own;
//   - a list whose part the film does not have makes one only as a part of a whole film that has a name, or as
//     its file says which version it is: a try by itself makes none, and is shown nowhere.
//
// A version made of a list carries, beside what any version of a file does (version-shots.mjs): from "list",
// saved (when its first list was saved), and where they apply working, tried, weak (its name is only that of
// the folder a copy lies in), sent, rejected, old (it was there before cut0 looked) and sounds.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { openRegularNoFollow } from '../io-safe.mjs';
import { LIST_EXT, TABLE_EXT, listKey, nameKey, namedPreview, MAX_FILE_BYTES, MAX_SHOTS } from './version-file.mjs';
import { readEditTable } from './edit-rows.mjs';
import { inPlay, nameOfList, placesOf, versionName } from './edit-names.mjs';
import { goesOver } from './extras.mjs';
import { FILM_STATE, filmId, createFilms } from './films.mjs';
import { filmFolder, readFilmManifest, readProjectFormat, cutSentAt, sentOrder } from './project-format.mjs';
import { FILM } from '../scenes.mjs';
import { USED_IS, readUsed, usedTable } from './used-list.mjs';
import { pairUp, soundOf } from './edit-pairs.mjs';

// Of the fields of a version made of a list, those that are its own.
export const LIST_FIELDS = ['from', 'saved', 'working', 'tried', 'weak', 'sent', 'rejected', 'old', 'sounds', 'whole'];
export const WORKING = 'working';
// A list saved longer ago than this when its folder is looked at first was there before: it is no news.
const BEFORE_MS = 10 * 60000;
const MADE_OUTSIDE = 'Made outside cut0. Its list says which seconds of each clip it plays.';
const round2 = (x) => (typeof x === 'number' ? Math.round(x * 100) / 100 : null);
const baseOf = (media) => { const b = path.basename(String(media ?? '')).toLowerCase().normalize('NFC'); return b.slice(0, b.length - path.extname(b).length); };
const stemOf = (rel) => path.basename(rel, path.extname(rel));
const dirOf = (rel) => { const d = path.dirname(rel); return d === '.' ? '' : d; };
// One tried from another version, with a list of its own (src/kit/try.mjs). It is that list to the letter and no other that
// shows the same pictures: a try may be of the sound alone.
const isTry = (v) => !!(v.from_version || v.from_list);
const marked = (name) => /\d/.test(name) || /^[a-z]$/i.test(name);

// What is said of how a shot's own sound is heard, beside where it is cut.
const HEARD = ['own_sound', 'sound_fade_in', 'sound_fade_out'];

// filmIn(root, project): the folder in a followed one in which the film is made (filmFolder).
export function createEditLists({ store, states, parts, filesNow, record, observe, now = () => Date.now(), filmIn = (root, project) => filmFolder(store, project, root) }) {
  const { versions, clipOf, matched } = states;
  const films = createFilms({ db: store.db });

  // ---------- what a version plays ----------

  let plays = new Map();
  let clips = new Map();
  // Before a round of lists is read: no clip and no version comes or goes while it lasts but by it.
  const begin = () => { plays = new Map(); clips = new Map(); films.sync(); };
  const clipKey = (project, media, asset = null) => asset ?? (media ? clipOf(project, media) : null) ?? `:${baseOf(media)}`;
  const playOf = (project, shots, v) => JSON.stringify([
    shots.map((s) => [clipKey(project, s.media, s.asset), round2(s.in), round2(s.out), s.rec ?? null, s.speed ?? 100, s.scale ?? 100, goesOver(s.transition_out) ? `${s.transition_out.kind}:${s.transition_out.frames ?? ''}` : 'cut:']),
    (v.titles ?? []).map((t) => [round2(t.from_s), round2(t.to_s), t.what]),
    (v.sounds ?? []).map(([media, at, from, to]) => [clipKey(project, media), round2(at), round2(from), round2(to)]).sort((a, b) => (JSON.stringify(a) < JSON.stringify(b) ? -1 : 1)),
  ]);
  const playsNow = (v) => { const hit = plays.get(v.id); if (hit?.event === v.event) return hit.play; const play = playOf(v.project, matched(v), v); plays.set(v.id, { event: v.event, play }); return play; };
  // Two shots that play on from one another in one clip are one shot that is seen.
  const joined = (project, shots) => shots.reduce((out, s) => {
    const p = out.at(-1);
    const key = clipKey(project, s.media, s.asset);
    if (p && p.key === key && typeof s.in === 'number' && Math.abs(s.in - p.out) < 0.03 && p.speed === (s.speed ?? 100) && !p.trans) { p.out = s.out; p.trans = goesOver(s.transition_out); } else out.push({ key, name: baseOf(s.media), in: s.in, out: s.out, speed: s.speed ?? 100, trans: goesOver(s.transition_out) });
    return out;
  }, []);
  // One clip: the same, or one that has the same name in both without its folder and its ending, as a rendered
  // piece has, or whose name in the one is only the start of its name in the other, of several.
  const START = 8;
  const oneClip = (a, b) => a.key === b.key || [[a, b], [b, a]].some(([x, y]) => x.key === `:${x.name}` && (y.name === x.name || (x.name.length >= START && y.name.startsWith(x.name))));
  // A version file says less than a list may: the two are one when the pictures it gives are the same.
  function plainlySame(project, v, shots) {
    const near = (a, b) => typeof a === 'number' && typeof b === 'number' && Math.abs(a - b) <= 0.05;
    const [is, other] = [joined(project, matched(v)), joined(project, shots)];
    return is.length === other.length && is.every((a, i) => { const b = other[i]; return oneClip(a, b) && near(a.in, b.in) && near(a.out, b.out) && (a.speed === b.speed || a.speed === 100); });
  }
  const ofPart = (project, part, scene) => [...versions.values()].filter((v) => v.project === project && (nameKey(v.part) === nameKey(part) || (scene && v.scene === scene)));
  const asFile = (v) => ({ key: v.id, at: states.savedIn(v), name: v.version, shots: matched(v) });
  // The version of a version file that a list is of, or null. me: the list, as parsed gives it.
  function fileFor(list, project, me, ctx) {
    const scene = parts.partOf(project, me.named).id ?? null;
    const files = list.filter((x) => x.from !== 'list' && !isTry(x) && plainlySame(project, x, me.shots)).map(asFile);
    if (!files.length) return null;
    if (me.sound === null) return versions.get(pairUp([{ ...me, key: '' }], files).get('')?.key) ?? null;
    const cuts = new Map([[me.sound, { ...me, key: me.sound }]]);
    const held = new Map();
    const add = (x) => { const c = cuts.get(x.sound); if (!c) cuts.set(x.sound, { ...x, key: x.sound }); else if (x.at < c.at) c.at = x.at; };
    for (const [file, x] of Object.entries(filesNow())) {
      if (file === me.file || !x.id || typeof x.sound !== 'string') continue;
      if (files.some((v) => v.key === x.id)) held.set(x.id, x.sound);
      if (x.sound === me.sound && x.part === me.part) add({ ...me, at: x.mtime });
    }
    // Those that are still to be read count as well, so that it does not matter which is read first.
    const ends = (a, b) => Math.abs(a?.in - b?.in) < 0.2;
    for (const f of ctx.waiting.values()) {
      const x = listed(project, f, ctx);
      if (!x || x.sound === null || !ends(x.shots[0], me.shots[0]) || (x.part !== me.part && (!scene || parts.partOf(project, x.named).id !== scene))) continue;
      if (x.own) { if (files.some((v) => v.key === x.own)) held.set(x.own, x.sound); } else if (files.some((v) => plainlySame(project, versions.get(v.key), x.shots))) add(x);
    }
    return versions.get(pairUp([...cuts.values()], files, held).get(me.sound)?.key) ?? null;
  }
  function samePlay(list, project, v, me, ctx) {
    const play = playOf(project, v.shots, v);
    const file = fileFor(list, project, me, ctx);
    // One that another took the place of, and that no list stands for any more, is not found again.
    const same = list.filter((x) => x.from === 'list' && playsNow(x) === play && (!gone(x) || listsOf(x.id).length)).sort((a, b) => a.born - b.born)[0];
    if (!same || !file || gone(file) || gone(same)) return same ?? file;
    // The two were told apart when they were read, and are one cut: the version file's is the one that stays,
    // unless the person said how this one stands.
    if (same.branch && store.branchStateRow(same.branch)?.owner_event) return same;
    for (const x of listsOf(same.id)) filesNow()[x] = { ...filesNow()[x], id: file.id, sound: me.sound, r: 0 };
    if (same.branch) parts.replaced(project, same, null);
    return file;
  }

  // ---------- what is known around a list ----------

  // The parts as the film's own list of parts names them, in its order; none where it has no such list or it is not to be read now.
  const calledIn = (root, project) => { try { const at = filmIn(root, project); return (readFilmManifest(at, readProjectFormat(at, store, project))?.parts ?? []).map((p) => p.name); } catch { return []; } };

  // rels: the paths of every list in the folder. What stands beside each, which folders hold folders of
  // versions, and which hold a whole film.
  function around(project, root, rels, theirs = () => false) {
    const beside = new Map();
    const files = filesNow();
    for (const rel of rels) { if (!files[path.join(root, rel)]?.no) { const d = dirOf(rel); beside.set(d, [...(beside.get(d) ?? []), stemOf(rel)]); } }
    const names = parts.names(project);
    const places = placesOf(rels);
    const called = calledIn(root, project);
    // A cut that was sent says which parts it is made of, and calls them so.
    const orders = new Map();
    const sentIn = (dir) => { if (!orders.has(dir)) orders.set(dir, sentOrder(path.join(root, dir)) ?? []); return orders.get(dir); };
    const nameOf = (rel) => nameOfList({ rel, root: path.basename(root), beside: beside.get(dirOf(rel)) ?? [], parts: names, called: [...sentIn(dirOf(rel)), ...called], places });
    const inFilm = new Set(names.map(listKey));
    const whole = new Set();
    // Those that were sent: whole, whatever the parts of the film were called before. The lists of parts it does not name lie
    // in it too (`cut0 kit send` takes along all that lie beside each other, those of a story told before as well) and are not
    // in that cut.
    const said = new Set();
    const inCut = (rel, n) => { const sent = new Set(sentIn(dirOf(rel)).map(listKey)); return [stemOf(rel), n.part].map(listKey).some((k) => sent.has(k) || (k === 'outtakes' && sent.has('credits'))); };
    for (const [dir, stems] of beside) {
      const all = stems.map((s) => { const rel = path.join(dir, `${s}.tsv`); return { rel, n: nameOf(rel) }; }).filter(({ n }) => !n.tried && !n.named.against && n.from === 'folder');
      const of = all.map((x) => x.n);
      const known = of.filter((n) => inFilm.has(listKey(n.part)));
      if (of.length < 2) continue;
      if (names.length ? known.length * 2 >= of.length : marked(of[0].version)) whole.add(dir);
      if (all.filter((x) => inCut(x.rel, x.n)).length > 1) { whole.add(dir); said.add(dir); }
    }
    // The tables version files name as their own: each is that version, whatever the checks find in it.
    const named = new Map();
    for (const v of versions.values()) if (v.project === project && v.folder === root && v.edit_table_named) { const file = namedPreview(root, path.join(root, v.file), v.edit_table_named, TABLE_EXT); if (file) named.set(file, v); }
    // The same by their rows: a copy of such a table, as the next cut is made of, is that version too.
    const byRows = new Map();
    for (const [file, v] of named) { const k = rowsIn(file); if (k && v.branch && !gone(v) && !byRows.has(k)) byRows.set(k, v); }
    // Whether a list lies in the folder of a cut that was sent and is of no part of it.
    const besideCut = (rel, n) => said.has(dirOf(rel)) && !inCut(rel, n);
    return { byRows, nameOf, whole, said, besideCut, names, named, theirs, parsed: new Map(), waiting: new Map() };
  }
  // What a list holds, whatever is said over its rows; and of a file, kept while the file stays as it is.
  const rowsKey = (text) => { const t = text.split(/\r?\n/).filter((l) => l.trim() && !l.trim().startsWith('#')).map((l) => l.trimEnd()).join('\n'); return t ? crypto.createHash('sha256').update(t).digest('hex') : null; };
  const rowsKept = new Map();
  function rowsIn(file) {
    let st;
    try { st = fs.statSync(file); } catch { return null; }
    const was = rowsKept.get(file);
    if (was?.size === st.size && was.mtime === st.mtimeMs) return was.key;
    let key = null;
    try { key = rowsKey(openRegularNoFollow(file, { maxBytes: MAX_FILE_BYTES, encoding: 'utf8' })); } catch { /* it is read as any list is */ }
    rowsKept.set(file, { size: st.size, mtime: st.mtimeMs, key });
    return key;
  }
  const clipIn = (project) => (name) => {
    const key = `${project}\0${name}`;
    if (!clips.has(key)) {
      const a = store.getAsset(clipOf(project, name) ?? '');
      const n = (x) => { const [p, q = 1] = String(x ?? '').split('/').map(Number); return p > 0 && q > 0 ? p / q : null; };
      clips.set(key, a ? { asset: a.id, length: Number(a.duration) || null, rate: n(a.rate), start: n(a.tc_start) ?? 0, sound: a.type === 'audio' } : null);
    }
    return clips.get(key);
  };
  const rateOf = (project) => states.rateFor(project, null, null)?.fps ?? null;

  // ---------- one list ----------

  const gone = (v) => !!v.branch && store.getBranch(v.branch)?.state === 'superseded';
  const hasName = (list, name, id) => list.some((v) => v.id !== id && nameKey(v.version) === nameKey(name) && !gone(v));
  // A name no other version of the part has: the list's own; else in all the words its file says it in, or with
  // the folder it lies in where the file says none; else counted.
  function freeName(list, n, rel, id) {
    const name = versionName(n, WORKING);
    const folder = path.basename(dirOf(rel));
    const all = [name, ...(n.from === 'file' ? [n.own] : folder ? [...(n.from === 'folder' ? [[folder, n.tried].filter(Boolean).join(' ')] : []), `${name} (${folder})`] : [])];
    for (const x of all) if (!hasName(list, x, id)) return x;
    let i = 2;
    while (hasName(list, `${name} (${i})`, id)) i++;
    return `${name} (${i})`;
  }
  // The versions of version files that have the name of one made of a list, or the other way round.
  const namesakes = (list, v) => list.filter((x) => x.id !== v.id && (x.from === 'list') !== (v.from === 'list') && !gone(x) && nameKey(x.version) === nameKey(v.version));
  // The lists whose versions have the name this version's file gives: read again, they are named anew.
  const namedAs = (id) => { const v = versions.get(id); return v ? namesakes(ofPart(v.project, v.part, v.scene), v).map((x) => path.join(x.folder, x.file)) : []; };
  const idFor = (root, rel, versionId) => { for (let n = 1; ; n++) { const id = versionId(root, n === 1 ? rel : `${rel}\0${n}`); if (!versions.has(id)) return id; } };

  // One list as it is read, kept while a round lasts: n, its names; got, what readEditTable gives; and me, what is
  // held against the version files, null where it holds no edit.
  function parsed(project, f, raw, ctx) {
    const kept = ctx.parsed.get(f.file);
    if (kept?.raw === raw) return kept;
    const n = ctx.nameOf(f.rel);
    const used = n.whole && !n.named.against ? readUsed(raw) : null;
    const got = n.whole && !used?.rows.length ? (n.named.against ? { no: true } : { unsure: `it names no pieces of clips. ${USED_IS}` })
      : readEditTable(used ? usedTable(used).text : raw, n.named, { clip: clipIn(project), rate: rateOf(project) });
    const e = got.edit;
    if (e && used) e.line ??= MADE_OUTSIDE;
    if (e && !n.named.part && e.part && !ctx.whole.has(n.dir)) n.part = e.part;
    if (e && !n.version && e.version) [n.version, n.from] = [e.version, 'file'];
    const me = e ? {
      file: f.file, named: n.part, part: nameKey(n.part), own: ctx.named.get(f.file)?.id ?? null, at: f.st.mtime, name: f.rel,
      shots: e.shots.map((s) => ({ ...s, asset: s.media ? clipOf(project, s.media, s) : null })), sound: soundOf(e, baseOf),
    } : null;
    const out = { raw, n, got, me };
    ctx.parsed.set(f.file, out);
    return out;
  }
  function listed(project, f, ctx) {
    if (!ctx.parsed.has(f.file)) { try { parsed(project, f, openRegularNoFollow(f.file, { maxBytes: MAX_FILE_BYTES, encoding: 'utf8' }), ctx); } catch { return null; } }
    return ctx.parsed.get(f.file).me;
  }

  // What cut0 keeps of one list: its entry in the follower's state. f: { file, rel }; st: its size and time.
  function take(sw, root, f, st, raw, hash, { ctx, first, versionId, keyIn }) {
    const { project } = sw;
    const files = filesNow();
    const { n, got, me } = parsed(project, f, raw, ctx);
    const base = { ...st, hash };
    const had = files[f.file]?.id ?? [...versions.values()].filter((v) => v.project === project && v.folder === root && v.file === f.rel && v.from === 'list').sort((a, b) => b.event - a.event)[0]?.id ?? null;
    // A version file's own table is checked as such, and says nothing more of itself.
    const own = ctx.named.get(f.file) ?? (got.edit ? ctx.byRows?.get(rowsKey(raw)) : null) ?? null;
    if (own && !got.edit) return { ...base, id: own.id };
    if (got.no) return { ...base, no: true, ...(versions.get(had)?.file === f.rel ? { id: had, problem: 'the file holds no edit now: the version stays as it was last read' } : {}) };
    if (got.unsure) return { ...base, unsure: got.unsure, name: stemOf(f.rel), ...(had ? { id: had } : {}) };
    const e = got.edit;
    if (e.shots.length > MAX_SHOTS) return { ...base, unsure: `it has ${e.shots.length} shots, more than the ${MAX_SHOTS} one version may hold`, name: stemOf(f.rel) };
    if (keyIn(JSON.stringify(e))) return { ...base, key: true };
    const { shots } = me;
    // The pieces of a film made outside are of the film as a whole, and of that cut alone, also where two cuts play the same.
    const scene = n.whole ? FILM : parts.partOf(project, n.part).id ?? null;
    const list = ofPart(project, n.part, scene);
    const same = own ?? (n.whole ? null : samePlay(list, project, { ...e, shots }, me, ctx));
    // It goes from one version file to another: what it leaves may now be nearer to another list.
    if (same && had && same.id !== had && same.from !== 'list' && versions.has(had) && versions.get(had).from !== 'list') for (const x of besideOf(same.id)) files[x] = { ...files[x], r: 0 };
    const strong = !!n.version && !n.tried && (n.from === 'file' || marked(n.version));
    const apart = ctx.besideCut(f.rel, n);
    const others = (id) => Object.entries(files).filter(([file, x]) => file !== f.file && x.id === id && !x.no && !x.unsure && file.startsWith(root + path.sep));
    // The one being worked on in this file, whatever the file has stood for since.
    const worked = n.version ? null : list.find((v) => v.working && v.folder === root && v.file === f.rel && !gone(v)) ?? null;
    const mine = worked && !others(worked.id).length ? worked : had ? versions.get(had) : null;
    const inPlace = !same && mine?.from === 'list' && mine.folder === root && !others(mine.id).length && (mine.file === f.rel || nameKey(mine.version) === nameKey(versionName(n, WORKING)));
    const entry = (id) => ({
      ...base, id, part: me.part, sound: me.sound, ...(n.tried ? { tried: true } : {}), ...(n.sent ? { sent: true } : {}), ...(n.rejected ? { rejected: true } : {}),
      ...(n.from !== 'file' && !n.tried && !apart && !n.whole ? { film: { dir: n.dir, name: n.version, named: strong } } : {}),
    });
    const shape = (v) => ({ title: null, after: null, fcp: null, preview: null, fps: null, preview_from_s: null, left_out: [], ...v });

    // A part the film lacks is made for a part of a whole film that has a name, or was sent; where no folder holds a whole
    // film, for a list that says its version itself, and while the film has no part at all. A film that says where its
    // parts lie has them there: a list beside its movies is the person's.
    const make = !scene && !n.tried && !apart && parts.may(project, st.mtime, ctx.said.has(n.dir)) && (ctx.whole.has(n.dir) ? strong || ctx.said.has(n.dir) : !ctx.whole.size && !ctx.theirs(f.file) && (n.from === 'file' || !ctx.names.length));

    if (same) {
      // A version file may cut the names of its clips short: the list that stands for its version keeps them
      // whole (version-shots.mjs clipInLists).
      const places = same.from === 'list' ? null : states.startsOf(e);
      const cut = places && { cut: e.shots.flatMap((s, i) => (s.media && typeof s.in === 'number' ? [[s.media, s.in, s.out, round2(places[i])]] : [])) };
      // What was worked on here and is no list's any more was a step on the way to this one.
      if (worked && worked.id !== same.id && worked.branch && !others(worked.id).length) parts.replaced(project, worked, null);
      const better = same.weak && strong;
      // A version file that came later has its name: the file's stays, and the list's is said in more words.
      const taken = same.from === 'list' && path.join(same.folder, same.file) === f.file && namesakes(list, same).length > 0;
      const words = e.shots.some((s, i) => ['why', 'what', 'method', 'join'].some((k) => s[k] && s[k] !== same.shots[i]?.[k]));
      const newer = same.from === 'list' && (st.mtime >= (files[path.join(same.folder, same.file)]?.mtime ?? 0) || same.shots.every((s) => !s.why));
      const told = (n.sent && !same.sent) || (n.rejected && !same.rejected);
      const reasons = same.from === 'list' && ((words && newer && e.shots.some((s) => s.why)) || (e.line && e.line !== same.line && newer));
      // How loud its pictures are is no part of what tells two cuts apart: the list a version is of says it anew.
      const sounds = own || (same.from === 'list' && path.join(same.folder, same.file) === f.file) ? soundsAnew(same, e.shots) : null;
      if (better || taken || told || reasons || sounds || (make && !same.branch)) {
        const v = versions.get(same.id);
        const said = reasons ? v.shots.map((s, i) => ({ ...s, ...Object.fromEntries(['why', 'what', 'method', 'join'].filter((k) => e.shots[i]?.[k]).map((k) => [k, e.shots[i][k]])) })) : v.shots;
        const says = sounds ? said.map((s, i) => ({ ...Object.fromEntries(Object.entries(s).filter(([k]) => !HEARD.includes(k))), ...sounds[i] })) : said;
        const { working: _w, weak: _k, ...was } = facts(v);
        record(sw, v.folder, v.file, v.id, {
          ...again(v), version: better || taken ? freeName(list, n, f.rel, v.id) : v.version, line: (reasons && e.line) || v.line, shots: says,
          list: { ...(better ? { ...was, saved: Math.min(was.saved, st.mtime) } : facts(v)), ...(n.sent || v.sent ? { sent: true } : {}), ...(n.rejected || v.rejected ? { rejected: true } : {}) },
        }, v.hash, make);
      }
      return { ...entry(same.id), ...cut };
    }
    if (!scene && !make && !inPlace) return { ...base, unsure: `the film has no part "${n.part}"`, loose: true, name: stemOf(f.rel) };
    // What it stood for stays what it was, under the name of another list that still stands for it.
    if (mine?.weak && !inPlace) {
      const held = others(mine.id).map(([file]) => ctx.nameOf(path.relative(root, file))).find((x) => x.version);
      if (held && mine.working) {
        const { working: _w, ...was } = facts(mine);
        record(sw, mine.folder, mine.file, mine.id, { ...again(mine), version: freeName(list, held, f.rel, mine.id), list: was }, mine.hash, false);
      }
    }
    const id = inPlace ? mine.id : idFor(root, f.rel, versionId);
    const after = n.tried ? list.find((v) => v.id !== id && nameKey(v.version) === nameKey(n.version ?? WORKING))?.version ?? null : null;
    const problem = record(sw, root, f.rel, id, shape({
      part: n.part, version: inPlace ? mine.version : freeName(list, n, f.rel, id), line: e.line, after, fps: e.fps, left_out: e.left_out, shots: e.shots, ...(e.titles ? { titles: e.titles } : {}),
      list: {
        from: 'list', ...(n.whole ? { whole: true } : {}), saved: n.whole ? cutSentAt(path.join(root, n.dir)) ?? st.mtime : inPlace ? mine.saved : st.mtime, ...(!n.version ? { working: true } : {}), ...(n.tried ? { tried: true } : {}), ...(strong || n.tried ? {} : { weak: true }),
        ...(n.sent ? { sent: true } : {}), ...(n.rejected ? { rejected: true } : {}), ...((inPlace ? mine.old : first) && now() - st.mtime > BEFORE_MS ? { old: true } : {}), ...(e.sounds ? { sounds: e.sounds } : {}),
      },
    }), hash, make);
    return { ...entry(id), ...(problem ? { problem } : {}) };
  }
  // How the own sound of each shot is heard as its list says it now, where that is not what was read before; else null.
  function soundsAnew(v, now) {
    if (v.shots.length !== now.length) return null;
    const of = (s) => Object.fromEntries(HEARD.filter((k) => s[k] !== undefined).map((k) => [k, s[k]]));
    const cut = (s) => [s.sound_in ?? null, s.sound_out ?? null].join();
    // Where a version file says where the sound of a shot is cut, it says how it fades there too.
    const list = v.shots.map((s, i) => of(cut(s) === cut(now[i]) && (v.from === 'list' || cut(s) === ',') ? now[i] : s));
    return list.some((x, i) => JSON.stringify(x) !== JSON.stringify(of(v.shots[i]))) ? list : null;
  }
  const facts = (v) => Object.fromEntries(LIST_FIELDS.filter((k) => v[k] !== undefined).map((k) => [k, v[k]]));
  // A version as it was last read, to be written once more.
  const again = (v) => ({
    part: v.part, version: v.version, title: v.title, line: v.line, after: v.after, ...Object.fromEntries(['from_version', 'from_list', 'asked'].filter((k) => v[k]).map((k) => [k, v[k]])), fcp: v.fcp_named, preview: v.preview_named, fps: v.fps ?? null, preview_from_s: v.preview_from_s ?? null,
    left_out: v.left_out ?? [], shots: v.shots, ...Object.fromEntries(['titles', 'pieces', 'meant'].filter((k) => v[k]).map((k) => [k, v[k]])), ...(v.edit_table_named ? { edit_table: v.edit_table_named } : {}), list: facts(v),
  });

  // ---------- the whole films ----------

  // What each film of the folder is made of now, written where that changed: its parts in the order they play (in_order),
  // as it was sent or as the film's own list of parts has them; where neither says it, as they most likely play. root: the folder.
  function keepFilms(sw, root) {
    let called = null;
    const placesIn = (dir) => {
      const said = sentOrder(path.join(root, dir)) ?? (called ??= calledIn(root, sw.project));
      return new Map(said.map((name, i) => [listKey(name), i]));
    };
    const by = new Map();
    for (const [file, x] of Object.entries(filesNow())) {
      if (!x.film || !x.id || x.problem || !file.startsWith(root + path.sep)) continue;
      const key = filmId(root, x.film.dir, x.film.name ?? '');
      const of = by.get(key) ?? { ...x.film, files: [] };
      of.files.push({ ...x, stem: stemOf(file) });
      by.set(key, of);
    }
    films.sync();
    for (const [id, f] of by) {
      const was = films.get(id);
      const at = placesIn(f.dir);
      const place = (x) => at.get(listKey(x.part)) ?? at.get(listKey(x.stem)) ?? at.size;
      const of = f.files.filter((x) => versions.get(x.id)?.branch).sort((a, b) => place(a) - place(b) || inPlay(a.part, b.part)).map((x) => [x.part, x.id]);
      const inOrder = of.some(([part]) => at.has(listKey(part)));
      const sent = f.files.some((x) => x.sent);
      const rejected = f.files.every((x) => x.rejected);
      if (of.length < 2 || (was && JSON.stringify(was.parts) === JSON.stringify(of) && was.sent === sent && !!was.in_order === inOrder)) continue;
      const added = f.files.filter((x) => !was?.parts.some(([p]) => p === x.part)).map((x) => x.mtime);
      const made = was && !added.length ? was.made : Math.max(was?.made ?? 0, ...added);
      observe(sw.project, { id, folder: root, dir: f.dir, name: f.name ?? WORKING, named: f.named, working: f.name === null, made, sent, rejected, parts: of, ...(inOrder ? { in_order: true } : {}) }, FILM_STATE);
    }
    films.sync();
  }
  const savedAt = (f) => { const t = Object.entries(filesNow()).filter(([file, x]) => x.film?.name === null && x.film.dir === f.dir && file.startsWith(f.folder + path.sep)).map(([, x]) => x.mtime); return t.length ? Math.max(...t) : null; };

  // The files that stand for a version now.
  const filesOf = (id) => Object.entries(filesNow()).filter(([, x]) => x.id === id && !x.no && !x.unsure).map(([file]) => file);
  // The movies that may be a version's: named as a list of it and in the same folder, or named for its part
  // and its version, wherever they lie. movies: as createLook gives them.
  function moviesOf(v, root, movies) {
    if (!movies.size) return [];
    const files = filesOf(v.id);
    const dirs = new Set(files.map((file) => path.dirname(file)));
    const beside = [...new Set(files.map((file) => stemOf(file).toLowerCase()))].flatMap((stem) => movies.get(stem) ?? []).filter((m) => dirs.has(path.dirname(m.file)));
    if (beside.length) return beside;
    const names = new Set([nameKey(`${v.part}${v.version}`), nameKey(`${v.version}${v.part}`)]);
    return [...movies].filter(([stem]) => names.has(nameKey(stem))).flatMap(([, list]) => list);
  }

  // The version made of a list that plays what a version file says, so that the file names it from now on and
  // says its reasons: its id, or null. at: when the file was saved; others: gives the new files that are still to
  // be read, [{ v, at }], of which one may be nearer.
  function playedBy(project, v, at, others = () => []) {
    if (isTry(v)) return null;
    const withClips = (x) => x.shots.map((s) => ({ ...s, asset: s.media ? clipOf(project, s.media) : null }));
    const scene = parts.partOf(project, v.part).id ?? null;
    const shots = withClips(v);
    const made = ofPart(project, v.part, scene).filter((x) => x.from === 'list' && !gone(x) && plainlySame(project, x, shots));
    if (!made.length) return null;
    const more = others().filter((x) => nameKey(x.v.part) === nameKey(v.part) || (scene && parts.partOf(project, x.v.part).id === scene))
      .map((x, i) => ({ key: `${i}`, at: x.at, name: x.v.version, shots: withClips(x.v) })).filter((x) => made.some((y) => plainlySame(project, y, x.shots)));
    const pairs = pairUp(made.map(asFile), [{ key: 'me', at, name: v.version, shots }, ...more]);
    return [...pairs].find(([, f]) => f.key === 'me')?.[0] ?? null;
  }
  // The lists of the other versions that show the same pictures as this one: where a version file is new or
  // was changed, one of them may be nearer to it than to the one it stands for.
  // The lists are looked up first: most folders hold none beside their version files, and to hold every
  // version against every other takes minutes where there are a thousand.
  function besideOf(id) {
    const v = versions.get(id);
    if (!v || isTry(v)) return [];
    const lists = new Map();
    for (const [file, x] of Object.entries(filesNow())) if (x.id && x.id !== id && !x.no && !x.unsure && LIST_EXT.has(path.extname(file).toLowerCase())) lists.set(x.id, [...(lists.get(x.id) ?? []), file]);
    if (!lists.size) return [];
    const shots = matched(v);
    return ofPart(v.project, v.part, v.scene).filter((x) => lists.has(x.id) && !gone(x) && plainlySame(v.project, x, shots)).flatMap((x) => lists.get(x.id));
  }
  const listsOf = (id) => filesOf(id).filter((file) => LIST_EXT.has(path.extname(file).toLowerCase()));

  return { begin, clipIn, playedBy, besideOf, listsOf, namedAs, around, take, keepFilms, savedAt, again, held: (id) => filesOf(id).length > 0, moviesOf };
}
