// `cut0 kit look <dir> --clip <name>`: some clips closely: the stills of each from one second to
// another under its name, each with its second, all on one picture where they fit. It needs no form and writes nothing down.
//
// A clip is looked for by its name before anything else is read of the film, and what is held back of it is asked of the clip and of
// every copy of it (held-copies.mjs) alone: who looks at one clip does not wait for the whole film to be gone through.
//
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Said } from '../cli-said.mjs';
import { clipNumbered } from '../clip-numbers.mjs';
import { readNumber } from '../number-log.mjs';
import { copyIndexOf } from '../copies.mjs';
import { filesOf as copiesOf } from '../held-copies.mjs';
import { FRAMES, FRAMES_ASK } from '../frames.mjs';
import { displaySizeOf } from '../preview-plan.mjs';
import { ASSET_ID } from '../records.mjs';
import { smallCopyOf } from '../small-copies.mjs';
import { kindOf } from '../version-shots.mjs';
import { stemOf } from '../work-folders/version-file.mjs';
import { word } from './command-words.mjs';
import { findingClips } from './files-in.mjs';
import { plural, sheetFolder } from './footage.mjs';
import { dropHeld, layPages, pagesOf, secondsOf } from './pages.mjs';

const CLOSE = 12; export const MOST_CLOSE = 24; const MOST_AT_ONCE = 24;
const span = (t) => (t.length > 1 ? `${t[0]} to ${t.at(-1)} s, the second on each` : `at ${t[0]} s`); const r2 = (x) => Math.round(x * 100) / 100;
const joined = (holds) => { const l = holds.filter(Boolean); return l.includes(true) ? true : l.length ? l.flat() : null; };

// The files that can be shown, by clip: the small copy where there is one, else the copy that plays, else the file itself. A hold on any
// copy of a clip is one on the clip. alone: only a few clips are asked for, so the copies of each are looked for by themselves, which is
// soon done (held-copies.mjs). For all of a film the index of its copies is quicker.
export function mediaOf(store, project, dir, { alone = false } = {}) {
  const root = fs.realpathSync(path.resolve(dir)); const { canonicalOf, siblingsOf } = alone ? {} : copyIndexOf(store, project); const kept = new Map(); const copies = new Map();
  const pathsOf = store.db.prepare('SELECT path FROM asset_paths WHERE asset = ? ORDER BY path');
  const filesOf = alone ? (id) => { if (!copies.has(id)) copies.set(id, [...copiesOf(store, id).keys()]); return copies.get(id); }
    : (id) => { const of = canonicalOf.get(id) ?? id; return [...new Set([id, of, ...(siblingsOf.get(id) ?? []), ...(siblingsOf.get(of) ?? [])])]; };
  const heldOf = (id) => joined(filesOf(id).map((f) => store.heldOf(f)));
  // Its place in the folder.
  const hereOf = (id) => pathsOf.all(id).filter((r) => path.isAbsolute(r.path)).map((r) => path.relative(root, r.path)).find((p) => p && !p.startsWith('..') && !path.isAbsolute(p)) ?? null;
  const media = (id) => {
    if (kept.has(id)) return kept.get(id); const hold = heldOf(id); let out = null;
    if (hold !== true) for (const f of filesOf(id)) {
      const a = f === id || store.inProject(project, f) ? store.getAsset(f) : null; if (!a) continue; const small = hold ? null : smallCopyOf(store, f) ?? (a.media?.proxy && typeof a.media.serve === 'string' && fs.existsSync(a.media.serve) ? a.media.serve : null); const input = small ?? pathsOf.all(f).map((r) => r.path).find((p) => fs.existsSync(p)); if (!input) continue;
      const [width, height] = displaySizeOf(a) ?? [16, 9]; out = { media: id, input, file: hereOf(f) ?? hereOf(id), hold, width, height }; break;
    }
    kept.set(id, out); return out;
  };
  return { root, media, heldOf, filesOf, reading: findingClips(store, project) };
}

// The clip a name, a number or an id means: { id }, or { fault }. By the same rules as createNamedClips (named-clips.mjs), read of the paths
// alone: a whole path, a file name with or without its ending, else that name with another ending of the same kind. Two files of one
// clip are one, and one that is held back is not there.
function clipSaid(store, project, dir, said, { heldOf, filesOf }) {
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

// ---------- the look ----------

const RANGE = /^(.+):(\d+(?:\.\d+)?)-(\d+(?:\.\d+)?)$/;
// clips: names, each with seconds of its own where they stand after it (NAME:5-14); from, to: the seconds where one alone is
// asked for.
export async function closeIn(store, project, dir, { clips = [], from = null, to = null, stills = null } = {}) {
  if (stills !== null && !(Number.isInteger(stills) && stills >= 1 && stills <= MOST_CLOSE)) throw new Said(`--stills is how many, 1 to ${MOST_CLOSE}.`);
  const second = (v, k) => { if (v === null) return null; const n = Number(v); if (!(Number.isFinite(n) && n >= 0)) throw new Said(`With --clip, --${k} is a second of it, as 12.5.`); return n; };
  const several = clips.length > 1; if (clips.length > MOST_AT_ONCE) throw new Said(`--clip is given ${clips.length} times, and ${MOST_AT_ONCE} is the most at once.`);
  if (several && (from !== null || to !== null)) throw new Said('With more than one, the seconds of each stand after its name: --clip jetty.mp4:5-14 --clip bay.mp4:0-3.');
  const asked = clips.map((said) => { const m = RANGE.exec(said); return m ? { said: m[1], from: Number(m[2]), to: Number(m[3]) } : { said, from: null, to: null }; });
  if (!several) { const x = asked[0]; x.from = second(from, 'from') ?? x.from; x.to = second(to, 'to') ?? x.to; }

  // Names first: one that nobody knows costs nothing more.
  const of = mediaOf(store, project, dir, { alone: true }); const { heldOf } = of;
  const faults = []; const found = [];
  for (const x of asked) {
    const r = clipSaid(store, project, dir, x.said, of); if (r.fault) faults.push(r.fault); else found.push({ ...x, clip: r.id });
  }
  const shown = [];
  for (const x of found) {
    const clip = store.getAsset(x.clip); if (!clip || heldOf(x.clip) === true) { faults.push(`No clip of this film is called ${x.said}. cut0 kit clips ${word(dir)} lists their names.`); continue; }
    if (clip.type !== 'video' || !(clip.duration > 0)) { faults.push(`${x.said} is not a clip that plays.`); continue; }
    const m = of.media(x.clip); if (!m) { faults.push(`${x.said} is not on this Mac now, so it cannot be looked at.`); continue; } const long = clip.duration;
    const [a, b] = [x.from ?? 0, Math.min(x.to ?? long, long)]; if (!(b > a)) { faults.push(`${x.said} is ${Math.round(long * 10) / 10} s long: the second to end at is later than the one to begin at, and both are inside it.`); continue; }
    const n = stills ?? Math.max(1, Math.min(CLOSE, Math.ceil(b - a - 1e-6))); const share = (b - a) / n;
    const times = [...new Set(secondsOf({ seconds: b, hold: [...(m.hold ?? []), ...(a > 0 ? [[0, a]] : [])] }, n, share >= 0.5 ? undefined : r2))];
    if (!times.length) { faults.push(several ? `The person holds back all of that stretch of ${x.said}, so there is no picture of it.` : 'The person holds back all of that stretch, so there is no picture of it.'); continue; }
    const name = path.basename(m.file ?? x.said); shown.push({ x, name, a, b, n, times, clip: { ...m, seconds: long, label: `${name}  ${r2(a)} to ${r2(b)} s`, times, begins: true } });
  }
  if (!shown.length) throw new Said(faults.join('\n'));

  const frames = path.join(dir, 'frames'); const folder = path.join(sheetFolder(store, frames), 'look'); dropHeld(folder, heldOf);
  const list = shown.map((s) => s.clip); const size = ['large', 'middle'].find((k) => layPages(list.map((clip) => ({ clip, times: clip.times })), { size: k }).length === 1) ?? 'large'; const one = shown.length === 1 ? shown[0] : null;
  const what = one ? `clip-${one.x.clip}-${r2(one.a)}-${r2(one.b)}-${one.n}` : `clips-${crypto.hash('sha256', JSON.stringify(shown.map((s) => [s.clip.media, s.a, s.b, s.n]))).slice(0, 10)}`;
  const { pages } = await pagesOf(list, folder, { name: what, size });
  if (!pages.length) throw new Said(`No picture could be had of ${shown.map((s) => s.x.said).join(', ')}.`);
  const files = pages.map((p) => p.file); const allowed = store.settingOf(project, FRAMES) === true;
  const where = `${files.join(' ')}`; const told = one ? `${plural(one.times.length, 'still')} of ${one.name}, ${span(one.times)}: ${where}`
    : `Stills of ${shown.length}, each under its name, with the second on each still: ${where}\n${shown.map((s) => `${s.name}: ${plural(s.times.length, 'still')}, ${span(s.times)}`).join('\n')}`;
  const back = shown.filter((s) => s.clip.hold?.some(([p, q]) => p < s.b && q > s.a));
  return {
    project, ...(one ? { asset: one.x.clip, from_s: one.a, to_s: one.b, sheet: files[0], times: one.times } : { clips: shown.map((s) => ({ asset: s.x.clip, name: s.name, from_s: s.a, to_s: s.b, times: s.times })), sheets: files }),
    ...(faults.length ? { not_shown: faults } : {}),
    line: [told, back.length ? `What the person holds back in ${one ? 'it' : back.map((s) => s.name).join(', ')} is left out.` : null,
      ...faults, allowed ? null : FRAMES_ASK].filter(Boolean).join('\n'),
  };
}
