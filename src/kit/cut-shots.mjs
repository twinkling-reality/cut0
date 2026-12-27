// The shots of a cut as its lists have them, for two things an agent does after each cut: to see it, and to hand it over.
// To see it, a page of pictures of the made movie, two stills of each shot, each with its time in the film, so that nobody
// takes stills out of it by hand. To hand it over, a plain list beside the finished file: which seconds of which clip stand
// where, and why. Read from the lists the movie was made of, so it says what is in the film and not what was meant.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { readFilmManifest, readProjectFormat } from '../work-folders/project-format.mjs';
import { parseEditTableTsv } from '../edit-table-parse.mjs';
import { parseKitRate } from './init.mjs';
import { findPartTsv } from './preview.mjs';
import { s1 } from './footage.mjs';
import { dropHeld, pagesOf } from './pages.mjs';

const MOST_PAGES = 3; const SHORT_S = 1.2; // a shot shorter than this is one still
const r3 = (x) => Math.round(x * 1000) / 1000;
const clock = (t) => { const d = Math.floor(t * 10 + 1e-6); return `${Math.floor(d / 600)}:${String(Math.floor((d % 600) / 10)).padStart(2, '0')}.${d % 10}`; };
// Why a shot is there: what stands after | in the line it was laid from, or the note of a list that was written by hand.
const why = (r) => { const t = String(r.note ?? '').replace(/\s+/g, ' ').trim(); const clip = path.parse(r.file ?? '').name; return t.includes('|') ? t.slice(t.indexOf('|') + 1).trim() : clip && t.startsWith(clip) ? '' : t; };

// parts: [{ name, frames }] as they were made. Gives each picture of the film in its order, black between them left out.
export function shotsOf(root, parts, { store = null, project = null } = {}) {
  const fmt = readProjectFormat(root, store, project); const { fps } = parseKitRate(fmt.fps ?? readFilmManifest(root, fmt)?.rate ?? '24000/1001'); const dir = path.join(root, fmt.parts_dir ?? 'film/v1');
  const shots = []; let begins = 0;
  for (const p of parts) {
    const file = findPartTsv(dir, p.name); const { rows } = file ? parseEditTableTsv(fs.readFileSync(file, 'utf8'), { part: p.name }) : { rows: [] };
    for (const r of rows) if (r.kind === 'pic' && r.rec_out > r.rec_in) shots.push({ part: p.name, row: r.row, from_s: (begins + r.rec_in) / fps, to_s: (begins + r.rec_out) / fps, clip: path.basename(r.file ?? r.media ?? ''), media: r.media ?? (store && r.file ? store.assetsAt(path.resolve(root, r.file))[0] ?? null : null), src_in: r.src_in ?? 0, src_out: r.src_out ?? r.src_in ?? 0, speed: r.speed, why: why(r) });
    begins += p.frames;
  }
  return shots.sort((a, b) => a.from_s - b.from_s || a.to_s - b.to_s);
}

// The pages: { pages, left } of a made movie, in the folder of the other picture pages. only: [{ part, row }], the shots that were
// changed: they alone, on a page of their own, each with its first, its middle and its last picture, where a shot goes wrong.
// held: the shots that show what the person holds back, also since the cut was laid. No still is of a second of that.
export async function pagesOfCut(root, { name, movie, parts, seconds, width = 16, height = 9, folder, store = null, project = null, only = null, until = Infinity }) {
  const shots = shotsOf(root, parts, { store, project }).filter((s) => !only || only.some((x) => x.row === s.row && x.part === s.part)); if (!shots.length) return null;
  if (store) dropHeld(folder, (media) => store.heldOf(media));
  const { size, mtimeMs } = fs.statSync(movie); const key = crypto.createHash('sha256').update(`${movie} ${size} ${mtimeMs}`).digest('hex').slice(0, 12);
  const all = store ? shotsOf(root, parts, { store, project }) : []; const back = all.flatMap((s) => heldInFilm(s, s.media ? store.heldOf(s.media) : null).map((x) => ({ s, x }))); const hold = back.length ? back.map((b) => b.x) : null;
  const clips = shots.map((s) => {
    const long = s.to_s - s.from_s; const edge = Math.min(0.05, long / 4); const times = (only ? [edge, long / 2, long - edge] : long < SHORT_S ? [long / 2] : [long * 0.2, long * 0.8]).map((x) => r3(Math.min(seconds - 0.05, s.from_s + x))).filter((t) => !hold?.some(([a, b]) => t >= a - 0.001 && t < b));
    return { label: `${s.row}  ${path.parse(s.clip).name}  ${s1(s.src_in)}-${s1(s.src_out)}`, media: s.media, knew: s.media && store ? store.heldOf(s.media) : null, input: movie, seconds, width, height, times, key, hold, said: clock, shown: (t) => r3(s.src_in + ((s.src_out - s.src_in) * (t - s.from_s)) / long) };
  });
  const held = [...new Set(back.map((b) => b.s))].map((s) => ({ part: s.part, row: s.row })); if (!clips.some((c) => c.times.length)) return { pages: [], left: 0, held };
  return { ...await pagesOf(clips, folder, { name: only ? `${name}-changed` : name, most: only ? 1 : MOST_PAGES, until }), held };
}
// Where in the film a shot shows what is held back of its clip (true: all of it): [[from, to]] in seconds of the film.
function heldInFilm(s, held) {
  if (held === true) return [[s.from_s, s.to_s]]; const rate = (s.src_out - s.src_in) / (s.to_s - s.from_s); if (!Array.isArray(held)) return [];
  return held.map(([a, b]) => [Math.max(a, s.src_in), Math.min(b, s.src_out)]).filter(([a, b]) => b > a).map((x) => x.map((t) => s.from_s + (t - s.src_in) / rate));
}

// The list beside a finished file: a line for each shot, a tab between the columns, times in seconds.
export const LIST_COLUMNS = ['n', 'film_from', 'film_to', 'clip', 'clip_from', 'clip_to', 'speed', 'why'];
export const listOfShots = (shots) => `${[LIST_COLUMNS, ...shots.map((s, i) => [i + 1, r3(s.from_s), r3(s.to_s), s.clip, r3(s.src_in), r3(s.src_out), s.speed, s.why])].map((l) => l.join('\t')).join('\n')}\n`;
