// `cut0 kit look <dir> --clip <name>` and `--file <path>`: some clips, or any video file, closely: the stills of each from one second to
// another under its name, each with its second, all on one picture where they fit. It needs no form and writes nothing down.
//
// A clip is looked for by its name before anything else is read of the film, and what is held back of it is asked of the clip and of
// every copy of it (held-copies.mjs) alone: who looks at one clip does not wait for the whole film to be gone through.
//
// Of a file cut0 has no clip of, what is held back is known where cut0 knows what is in it: a clip of the film or a copy cut0 made
// of one, and a cut by its lists. Of any other it is not, and the answer says so.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Said } from '../cli-said.mjs';
import { clipNumbered } from '../clip-numbers.mjs';
import { readNumber } from '../number-log.mjs';
import { copyIndexOf } from '../copies.mjs';
import { filesOf as copiesOf } from '../held-copies.mjs';
import { FRAMES, FRAMES_ASK } from '../frames.mjs';
import { SMALL, contentId, inspect, probeOf } from '../media.mjs';
import { displaySizeOf } from '../preview-plan.mjs';
import { ASSET_ID } from '../records.mjs';
import { readSentFilmTimeline, readSentLedger } from '../sent-films.mjs';
import { ASK, NEVER, keepOutLine, keptOutInFilm, neverOf, saidOfClip } from '../keep-out.mjs';
import { smallCopyOf } from '../small-copies.mjs';
import { kindOf } from '../version-shots.mjs';
import { filmFolder, readFilmManifest, readProjectFormat } from '../work-folders/project-format.mjs';
import { stemOf } from '../work-folders/version-file.mjs';
import { word } from './command-words.mjs';
import { LIST_COLUMNS } from './cut-shots.mjs';
import { findingClips } from './files-in.mjs';
import { plural, sheetFolder } from './footage.mjs';
import { dropHeld, fillPage, pagesOf, secondsOf } from './pages.mjs';

const CLOSE = 12; export const MOST_CLOSE = 24; const MOST_AT_ONCE = 24;
const span = (t) => (t.length > 1 ? `${t[0]} to ${t.at(-1)} s, the second on each` : `at ${t[0]} s`); const r2 = (x) => Math.round(x * 100) / 100;
const joined = (holds) => { const l = holds.filter(Boolean); return l.includes(true) ? true : l.length ? l.flat() : null; };

// The files that can be shown, by clip: the small copy where there is one, else the copy that plays, else the file itself. A hold on any
// copy of a clip is one on the clip. alone: only a few clips are asked for, so the copies of each are looked for by themselves, which is
// soon done (held-copies.mjs). For all of a film the index of its copies is quicker. shutOf: a hold, and with it what is never to be used in this film
// (keep-out.mjs): no page of stills shows either.
export function mediaOf(store, project, dir, { alone = false } = {}) {
  const root = fs.realpathSync(path.resolve(dir)); const { canonicalOf, siblingsOf } = alone ? {} : copyIndexOf(store, project); const kept = new Map(); const copies = new Map();
  const pathsOf = store.db.prepare('SELECT path FROM asset_paths WHERE asset = ? ORDER BY path');
  const filesOf = alone ? (id) => { if (!copies.has(id)) copies.set(id, [...copiesOf(store, id).keys()]); return copies.get(id); }
    : (id) => { const of = canonicalOf.get(id) ?? id; return [...new Set([id, of, ...(siblingsOf.get(id) ?? []), ...(siblingsOf.get(of) ?? [])])]; };
  const heldOf = (id) => joined(filesOf(id).map((f) => store.heldOf(f))); const shutOf = (id) => joined([heldOf(id), neverOf(store, project).get(id)]);
  // Its place in the folder.
  const hereOf = (id) => pathsOf.all(id).filter((r) => path.isAbsolute(r.path)).map((r) => path.relative(root, r.path)).find((p) => p && !p.startsWith('..') && !path.isAbsolute(p)) ?? null;
  const media = (id) => {
    if (kept.has(id)) return kept.get(id); const held = heldOf(id); const hold = shutOf(id); let out = null;
    if (hold !== true) for (const f of filesOf(id)) {
      const a = f === id || store.inProject(project, f) ? store.getAsset(f) : null; if (!a) continue; const small = held ? null : smallCopyOf(store, f) ?? (a.media?.proxy && typeof a.media.serve === 'string' && fs.existsSync(a.media.serve) ? a.media.serve : null); const own = pathsOf.all(f).map((r) => r.path).find((p) => fs.existsSync(p)); const input = small ?? own; if (!input) continue;
      // Finer than the small copy: the copy that plays, else the clip itself, but for one in HDR, whose colours only a copy has as they are seen.
      const plays = a.media?.proxy && typeof a.media.serve === 'string' && fs.existsSync(a.media.serve) ? a.media.serve : null; const fine = small ? plays ?? (a.plan?.hdr ? null : own) : null;
      const [width, height] = displaySizeOf(a) ?? [16, 9]; out = { media: id, input, ...(fine && fine !== input ? { fine } : {}), most: small && !fine ? SMALL : Math.max(width, height), file: hereOf(f) ?? hereOf(id), hold, width, height }; break;
    }
    kept.set(id, out); return out;
  };
  return { root, media, heldOf, shutOf, filesOf, fileOf: hereOf, askFirst: (id) => !!saidOfClip(store, project, id)?.limits.some((l) => l.limit === ASK), reading: findingClips(store, project) };
}

// The clip a name, a number or an id means: { id }, or { fault }. By the same rules as createNamedClips (named-clips.mjs), read of the paths
// alone: a whole path, a file name with or without its ending, else that name with another ending of the same kind. Two files of one
// clip are one, and one that is held back is not there.
export function clipSaid(store, project, dir, said, { heldOf, filesOf }) {
  const none = { fault: `No clip of this film is called ${said}. cut0 kit clips ${word(dir)} lists their names.` };
  if (ASSET_ID.test(said)) return store.inProject(project, said) ? { id: said } : none;
  const n = readNumber(said); if (n !== null) { const id = clipNumbered(store, project, n); return id ? { id } : none; }
  const whole = said.trim().normalize('NFC'); const plain = (p) => path.basename(p).toLowerCase().normalize('NFC'); const name = plain(whole);
  const rows = store.db.prepare('SELECT asset, path FROM asset_paths WHERE project = ? ORDER BY path').all(project).map((r) => ({ ...r, name: plain(r.path) }));
  const there = rows.filter((r) => r.path.normalize('NFC') === whole); let hits = there.length ? there : rows.filter((r) => r.name === name || stemOf(r.name) === name);
  if (!hits.length) { const kind = kindOf(path.extname(name)); hits = kind ? rows.filter((r) => stemOf(r.name) === stemOf(name) && store.getAsset(r.asset)?.type === kind) : []; }
  const ids = []; const seen = new Set(); for (const { asset } of hits) { if (seen.has(asset)) continue; for (const f of filesOf(asset)) seen.add(f); if (heldOf(asset) !== true) ids.push(asset); }
  if (ids.length > 1) return { fault: `${ids.length} clips have the name ${said}: ${ids.slice(0, 6).map((id) => `${id} (${Math.round((store.getAsset(id)?.duration ?? 0) * 10) / 10} s)`).join(', ')}. Give the id of the one you mean.` };
  const [id] = ids; if (!id) return none;
  // Where there are copies of it, the one that stands for all of them, as everywhere.
  return { id: filesOf(id).length > 1 ? copyIndexOf(store, project).canonicalOf.get(id) ?? id : id };
}

// Whether a file lies on this Mac: one that only iCloud has is a name with no byte on the disk, and opening it would fetch it.
export const onThisMac = (file) => { try { const st = fs.statSync(file); return st.isFile() && !(st.size > 0 && st.blocks === 0); } catch { return false; } };

// ---------- what is in a file ----------

const inFolder = (folder, file) => { const p = path.relative(folder, file); return !!p && !p.startsWith('..') && !path.isAbsolute(p); };
const realOf = (p) => { try { return fs.realpathSync(p); } catch { return p; } };

// Where in a cut its shots show what is held back, and how many of them are of no clip cut0 has.
function heldInCut(shots, heldOf) {
  const hold = []; let unknown = 0; const pictures = shots.filter((s) => s.kind === 'pic');
  for (const s of pictures) {
    if (!s.asset) { unknown++; continue; }
    const h = heldOf(s.asset); if (!h) continue; const [a, b] = [s.film_in_s, s.film_out_s]; const [x, y] = [s.src_in_s, s.src_out_s];
    if (h === true || x === null || !(y > x)) { hold.push([a, b]); continue; }
    const rate = (y - x) / (b - a); for (const [p, q] of h) { const [m, n] = [Math.max(p, x), Math.min(q, y)]; if (n > m) hold.push([a + (m - x) / rate, a + (n - x) / rate]); }
  }
  return { hold: hold.length ? hold : null, unknown };
}

// The shots of a finished film out of the list cut0 kit export writes beside it, or null. A name that several clips have is of none.
function finishedShots(store, project, file) {
  let lines; try { lines = fs.readFileSync(path.format({ ...path.parse(file), base: undefined, ext: '.tsv' }), 'utf8').split('\n').filter(Boolean).map((l) => l.split('\t')); } catch { return null; }
  if (lines.length < 2 || lines[0].join() !== LIST_COLUMNS.join()) return null;
  const by = new Map(); for (const r of store.db.prepare('SELECT asset, path FROM asset_paths WHERE project = ?').all(project)) { const n = path.basename(r.path); by.set(n, by.has(n) && by.get(n) !== r.asset ? null : r.asset); }
  const shots = lines.slice(1).map((l) => { const x = Object.fromEntries(LIST_COLUMNS.map((k, i) => [k, l[i]])); return { kind: 'pic', asset: by.get(x.clip) ?? null, film_in_s: Number(x.film_from), film_out_s: Number(x.film_to), src_in_s: Number(x.clip_from), src_out_s: Number(x.clip_to) }; });
  return shots.every((s) => s.film_out_s > s.film_in_s && Number.isFinite(s.src_in_s)) ? shots : null;
}

// { clip } where it is a clip cut0 has, wherever the file lies, or a copy cut0 made of one; { cut, shots } where it is a cut of the film and its
// lists are as it was made of them; else null.
async function whatIs(store, project, dir, file) {
  if (!store) return null;
  const own = [...store.assetsAt(file), (await contentId(file).catch(() => null))?.id].find((id) => id && store.getAsset(id)?.type === 'video'); if (own) return { clip: own };
  const data = path.dirname(realOf(store.db.location())); if (inFolder(data, file)) { const id = path.basename(file).split('.')[0]; return ASSET_ID.test(id) && store.getAsset(id) ? { clip: id } : null; }
  if (!project) return null;
  const root = realOf(filmFolder(store, project, path.resolve(dir)) ?? path.resolve(dir)); const format = readProjectFormat(root, store, project); const made = realOf(path.join(root, format?.previews_dir ?? 'renders')); const name = path.parse(file).name.replace(/-(?:phone|play)$/, '');
  const film = readSentLedger(store, project, { root, format, words: false }).films.find((f) => (f.phone_rel && realOf(path.resolve(root, f.phone_rel)) === file) || (f.name === name && (path.dirname(file) === made || (f.dir && path.dirname(file) === realOf(path.resolve(root, f.dir))))));
  const shotsOf = (what) => { try { const { shots } = readSentFilmTimeline(store, project, { ...what, root, format, over: true }); return shots.length ? shots : null; } catch { return null; } };
  const cutOf = (name, what) => { const shots = shotsOf(what); return shots && { cut: name, shots }; };
  // Its own lists, as they were sent. Where they are gone nobody knows any more what is in it.
  if (film) return film.dir && fs.existsSync(path.resolve(root, film.dir)) ? cutOf(film.name, { name: film.name }) : null;
  // A finished one with the list of its shots beside it.
  const listed = finishedShots(store, project, file); if (listed) return { cut: path.basename(file), shots: listed };
  // One that was made and not sent, as long as nothing was written into the lists since.
  if (path.dirname(file) !== made || !fs.existsSync(path.join(made, `${name}-phone.mp4.kit.json`))) return null;
  const lists = path.join(root, format?.parts_dir ?? 'film/v1'); const at = fs.statSync(path.join(made, `${name}.mp4`), { throwIfNoEntry: false })?.mtimeMs ?? 0; const manifest = readFilmManifest(root, format);
  const written = fs.existsSync(lists) ? fs.readdirSync(lists).filter((f) => /\.tsv$/i.test(f)).map((f) => fs.statSync(path.join(lists, f)).mtimeMs) : []; if (!manifest || !written.length || Math.max(...written) > at) return null;
  return cutOf(name, { working: true });
}

// ---------- the look ----------

// Why there is no picture of what is never to be used in this film.
const staysOut = (said, not) => `${said} stays out of this film, so no picture of it is given.${not?.line ? ` ${not.line}` : ''}`;

const RANGE = /^(.+):(\d+(?:\.\d+)?)-(\d+(?:\.\d+)?)$/;
// clips: names, each with seconds of its own where they stand after it (NAME:5-14); file: a path; from, to: the seconds where one alone is
// asked for. lift: dark stills are made readable. store, project: null where cut0 has no such film, and then only a file can be looked at.
export async function closeIn(store, project, dir, { clips = [], file = null, from = null, to = null, stills = null, lift = false } = {}) {
  if (stills !== null && !(Number.isInteger(stills) && stills >= 1 && stills <= MOST_CLOSE)) throw new Said(`--stills is how many, 1 to ${MOST_CLOSE}.`);
  const second = (v, k) => { if (v === null) return null; const n = Number(v); if (!(Number.isFinite(n) && n >= 0)) throw new Said(`With --clip or --file, --${k} is a second of it, as 12.5.`); return n; };
  const several = clips.length + (file ? 1 : 0) > 1; if (clips.length > MOST_AT_ONCE) throw new Said(`--clip is given ${clips.length} times, and ${MOST_AT_ONCE} is the most at once.`);
  if (several && (from !== null || to !== null)) throw new Said('With more than one, the seconds of each stand after its name: --clip jetty.mp4:5-14 --clip bay.mp4:0-3.');
  const asked = [...clips.map((said) => { const m = RANGE.exec(said); return m ? { said: m[1], from: Number(m[2]), to: Number(m[3]) } : { said, from: null, to: null }; }), ...(file ? [{ ...(RANGE.exec(file) && !fs.existsSync(file) ? { said: RANGE.exec(file)[1], from: Number(RANGE.exec(file)[2]), to: Number(RANGE.exec(file)[3]) } : { said: file, from: null, to: null }), file: true }] : [])];
  if (!several) { const x = asked[0]; x.from = second(from, 'from') ?? x.from; x.to = second(to, 'to') ?? x.to; }

  // Names first: one that nobody knows costs nothing more.
  const of = store && project ? mediaOf(store, project, dir, { alone: true }) : null; const heldOf = of?.heldOf ?? ((id) => store?.heldOf(id) ?? null);
  const faults = []; const found = [];
  for (const x of asked) {
    if (x.file) { let real; try { real = fs.realpathSync(path.resolve(x.said)); if (!fs.statSync(real).isFile()) throw new Error(); } catch { faults.push(`${x.said} is not there, or is no file.`); continue; } found.push({ ...x, real, ...(await whatIs(store, project, dir, real) ?? {}) }); continue; }
    const r = clipSaid(store, project, dir, x.said, of); if (r.fault) faults.push(r.fault); else found.push({ ...x, clip: r.id });
  }
  const shown = []; const notes = [];
  for (const x of found) {
    let m; let long;
    if (x.file) {
      const hold = x.clip ? heldOf(x.clip) : null; if (hold === true) { faults.push(`The person holds back all of ${x.said}, so there is no picture of it.`); continue; }
      if (x.clip && project && neverOf(store, project).get(x.clip) === true) { faults.push(staysOut(x.said, saidOfClip(store, project, x.clip))); continue; }
      let read; try { read = await inspect(x.real); } catch (e) { faults.push(`${x.said} cannot be read as a video: ${String(e.problems?.[0]?.fix ?? e.message).split('\n')[0]}`); continue; }
      if (read.type !== 'video' || !(read.duration > 0)) { faults.push(`${x.said} is not a video that plays.`); continue; }
      const cut = x.cut ? heldInCut(x.shots, heldOf) : null; const [width, height] = displaySizeOf(probeOf(read)) ?? [16, 9]; const st = fs.statSync(x.real); long = read.duration;
      m = { media: x.clip ?? null, input: x.real, file: x.said, hold: cut ? cut.hold : hold, width, height, key: `${x.real} ${st.size} ${st.mtimeMs}` };
      if (x.cut) m.source = (t) => { const s = x.shots.find((y) => y.kind === 'pic' && y.asset && t >= y.film_in_s && t < y.film_out_s); return s ? { media: s.asset, at: s.src_in_s === null ? 0 : s.src_in_s + ((t - s.film_in_s) * ((s.src_out_s ?? s.src_in_s) - s.src_in_s)) / (s.film_out_s - s.film_in_s) } : { media: null, at: t }; };
      const not = x.cut && project ? keptOutInFilm(store, project, { shots: x.shots }) : []; if (not.length) notes.push(`In ${path.basename(x.said)}: ${keepOutLine(not, { name: (y) => path.basename(of.fileOf(y.clip) ?? y.clip) })}`);
      if (!x.clip && !x.cut) notes.push(`cut0 does not know what is in ${path.basename(x.said)}, so it cannot tell whether the person holds back anything in it.`);
      else if (cut?.unknown) notes.push(`Of ${plural(cut.unknown, 'shot')} in ${path.basename(x.said)} cut0 has no clip, so it cannot tell whether the person holds back anything in ${cut.unknown === 1 ? 'it' : 'them'}.`);
    } else {
      const a = store.getAsset(x.clip); if (!a || heldOf(x.clip) === true) { faults.push(`No clip of this film is called ${x.said}. cut0 kit clips ${word(dir)} lists their names.`); continue; }
      if (a.type !== 'video' || !(a.duration > 0)) { faults.push(`${x.said} is not a clip that plays.`); continue; }
      const not = saidOfClip(store, project, x.clip, { in_s: x.from ?? 0, out_s: x.to ?? a.duration }); if (neverOf(store, project).get(x.clip) === true) { faults.push(staysOut(x.said, not)); continue; } const part = not?.limits.some((l) => l.limit === NEVER); if (not) notes.push(`${several ? `${x.said}: ` : ''}${not.line}${part ? ' No still shows that.' : ''}`);
      m = of.media(x.clip); if (!m) { faults.push(`${x.said} is not on this Mac now, so it cannot be looked at.`); continue; } long = a.duration;
    }
    const [a, b] = [x.from ?? 0, Math.min(x.to ?? long, long)]; if (!(b > a)) { faults.push(`${x.said} is ${Math.round(long * 10) / 10} s long: the second to end at is later than the one to begin at, and both are inside it.`); continue; }
    const n = stills ?? Math.max(1, Math.min(CLOSE, Math.ceil(b - a - 1e-6))); const share = (b - a) / n;
    const times = [...new Set(secondsOf({ seconds: b, hold: [...(m.hold ?? []), ...(a > 0 ? [[0, a]] : [])] }, n, share >= 0.5 ? undefined : r2))];
    if (!times.length && x.clip && !x.file && neverOf(store, project).get(x.clip)) { faults.push(staysOut(several ? `That stretch of ${x.said}` : 'That stretch', null)); continue; }
    if (!times.length) { faults.push(several ? `The person holds back all of that stretch of ${x.said}, so there is no picture of it.` : 'The person holds back all of that stretch, so there is no picture of it.'); continue; }
    const name = path.basename(m.file ?? x.said); shown.push({ x, name, a, b, n, times, clip: { ...m, seconds: long, label: `${name}  ${r2(a)} to ${r2(b)} s`, times, begins: true } });
  }
  if (!shown.length) throw new Said(faults.join('\n'));

  const frames = path.join(dir, 'frames'); const folder = path.join(store ? sheetFolder(store, frames) : path.resolve(frames), 'look'); if (store) dropHeld(folder, heldOf);
  const list = shown.map((s) => s.clip); const full = fillPage(list.map((clip) => ({ clip, times: clip.times }))); const one = shown.length === 1 ? shown[0] : null;
  const what = one ? `${one.x.file ? `file-${crypto.hash('sha256', one.clip.key).slice(0, 10)}` : `clip-${one.x.clip}`}-${r2(one.a)}-${r2(one.b)}-${one.n}` : `clips-${crypto.hash('sha256', JSON.stringify(shown.map((s) => [s.clip.media, s.clip.key, s.a, s.b, s.n]))).slice(0, 10)}`;
  const { pages } = await pagesOf(full?.list.map((x) => x.clip) ?? list, folder, { name: `${what}${lift ? '-lifted' : ''}`, size: full?.size ?? 'large', w: full?.w ?? null, light: lift ? 'lift' : 'tell' });
  if (!pages.length) throw new Said(`No picture could be had of ${shown.map((s) => s.x.said).join(', ')}.`);
  const files = pages.map((p) => p.file); const dark = pages.reduce((n, p) => n + (p.dark ?? 0), 0); const allowed = !!store && !!project && store.settingOf(project, FRAMES) === true;
  const where = `${files.join(' ')}`; const told = one ? `${plural(one.times.length, 'still')} of ${one.name}, ${span(one.times)}: ${where}`
    : `Stills of ${shown.length}, each under its name, with the second on each still: ${where}\n${shown.map((s) => `${s.name}: ${plural(s.times.length, 'still')}, ${span(s.times)}`).join('\n')}`;
  const back = shown.filter((s) => (s.x.clip && !s.x.file ? heldOf(s.x.clip) : s.clip.hold)?.some(([p, q]) => p < s.b && q > s.a));
  return {
    project, ...(one ? { ...(one.x.file ? { file: one.x.real } : { asset: one.x.clip }), from_s: one.a, to_s: one.b, sheet: files[0], times: one.times } : { clips: shown.map((s) => ({ ...(s.x.file ? { file: s.x.real } : { asset: s.x.clip }), name: s.name, from_s: s.a, to_s: s.b, times: s.times })), sheets: files }),
    ...(dark ? { [lift ? 'lifted' : 'very_dark']: dark } : {}), ...(faults.length ? { not_shown: faults } : {}),
    line: [told, back.length ? `What the person holds back in ${one ? 'it' : back.map((s) => s.name).join(', ')} is left out.` : null, ...notes,
      dark ? (lift ? `${plural(dark, 'still')} ${dark === 1 ? 'was' : 'were'} very dark and ${dark === 1 ? 'is' : 'are'} shown lighter: "Lifted" stands on ${dark === 1 ? 'it' : 'each'}.` : `${plural(dark, 'still')} ${dark === 1 ? 'is' : 'are'} very dark. --lift shows the dark parts lighter.`) : lift ? 'No still is dark enough for --lift to change it.' : null,
      ...faults, allowed ? null : FRAMES_ASK].filter(Boolean).join('\n'),
  };
}
