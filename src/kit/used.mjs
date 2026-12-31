// `cut0 kit used`: which seconds of which clip a film plays that was made outside cut0, handed over by whoever made it. Kept beside
// that cut among those that were sent (work-folders/used-list.mjs), where cut0 reads it as the shots of a version of the whole film:
// so whatever asks what is in the film, and what is not used yet, goes by it.
import fs from 'node:fs';
import path from 'node:path';
import { isPartTableFile } from '../edit-table-parse.mjs';
import { resolveSentFilmMediaInRoot } from '../sent-films.mjs';
import { versionShotsOf } from '../version-shots.mjs';
import { USED_LIST } from '../work-folders/edit-names.mjs';
import { SENT_NOTE, listSentFilms, readFilmManifest, readProjectFormat, cutSentAt } from '../work-folders/project-format.mjs';
import { USED_IS, readUsed, usedTable } from '../work-folders/used-list.mjs';
import { cutsFrom } from './film-here.mjs';
import { probeMedia } from './render-part.mjs';

const MOST_NAMED = 20;
const some = (list) => `${list.slice(0, MOST_NAMED).join(', ')}${list.length > MOST_NAMED ? ` and ${list.length - MOST_NAMED} more` : ''}`;
const count = (k, one) => `${k} ${one}${k === 1 ? '' : 's'}`;
const were = (k) => (k === 1 ? 'was' : 'were');

// name: the cut, as it is called among those that were sent. text: the list. movie: the finished file, for a cut that has no
// folder there yet: when it was made says which cut is the newer one.
export async function handOver(dir, { name, text, movie = null, store = null, project = null }) {
  const root = path.resolve(dir);
  const cut = String(name ?? '').trim();
  if (!cut || cut !== path.basename(cut) || cut.startsWith('.')) throw new Error('Say which cut it is, by its name: --name lake-v2.');
  const format = readProjectFormat(root, store, project); const fmt = { ...format, previews_dir: format.previews_dir ?? 'renders' };
  const read = readUsed(text, { rate: readFilmManifest(root, fmt)?.rate ?? null });
  if (!read) throw new Error(`This is no list of used pieces. ${USED_IS}`);
  if (!read.rows.length) throw new Error(`No line of the list names a piece: ${read.wrong[0]?.why ?? 'it is empty'}. ${USED_IS}`);
  const sentDir = path.join(root, fmt.sent_dir ?? path.join(fmt.parts_dir ?? 'film/v1', 'sent'));
  const at = path.join(sentDir, cut);
  if (fs.existsSync(at) && fs.readdirSync(at).some((f) => f !== USED_LIST && isPartTableFile(f))) throw new Error(`${cut} was made from lists of shots, and cut0 has those. It needs no list of its pieces.`);
  const file = movie ? path.resolve(movie) : resolveSentFilmMediaInRoot(root, { name: cut, dir: at }, fmt)?.path ?? null;
  if (movie && !fs.statSync(file, { throwIfNoEntry: false })?.isFile()) throw new Error(`There is no film at ${file}.`);
  const known = cutSentAt(at);
  if (!known && !file) throw new Error(`cut0 finds no film called ${cut} here. Say where it is: --file renders/${cut}.mp4.`);

  // Which of them cut0 knows, by the names it goes by when it reads the list: one that no clip has, or more than one, stays in
  // it and counts for none. Of two files of one name the folder tells which it is, so that one is kept by its whole path.
  const clipOf = store && project ? (name, r) => versionShotsOf(store).clipMatch(project, name, { in: r.from, out: r.to }) : null;
  const unknown = []; const several = []; const past = []; const clips = new Set();
  for (const r of read.rows) {
    if (!clipOf) break;
    let hit = clipOf(r.file, r);
    if (hit.more && path.dirname(r.file) !== '.') { const whole = path.resolve(root, r.file); const one = store.db.prepare('SELECT 1 FROM asset_paths WHERE project = ? AND path = ?').get(project, whole); if (one) { r.file = whole; hit = clipOf(whole, r); } }
    const id = hit.asset ?? null;
    if (!id) { (hit.more ? several : unknown).push(r.file); continue; }
    clips.add(id); const long = Number(store.getAsset(id)?.duration) || null;
    if (long && r.to > long + 0.1) past.push(`${path.basename(r.file)} to ${r.to} s, of ${Math.round(long * 10) / 10} s`);
  }
  if (clipOf && !clips.size) throw new Error(`cut0 knows none of the files in the list: ${some([...new Set([...unknown, ...several])])}. Nothing was kept.`);
  const { text: table, placed } = usedTable(read);
  fs.mkdirSync(at, { recursive: true });
  if (!known) {
    const long = await probeMedia(file).then((p) => Number(p.format?.duration) || null, () => null);
    let had = {}; try { had = JSON.parse(fs.readFileSync(path.join(at, SENT_NOTE), 'utf8')); } catch { /* there is none */ }
    fs.writeFileSync(path.join(at, SENT_NOTE), `${JSON.stringify({ name: cut, ...(long ? { total_duration_s: long } : {}), ...had, date: new Date(fs.statSync(file).mtimeMs).toISOString() }, null, 2)}\n`);
  }
  // Written beside it first, so that cut0 never reads half of it.
  const to = path.join(at, USED_LIST); const half = path.join(at, `.${USED_LIST}.new`);
  fs.writeFileSync(half, table); fs.renameSync(half, to);

  const { films } = listSentFilms(root, { ...fmt, sent_dir: path.relative(root, sentDir) });
  const later = films.slice(films.findIndex((f) => f.name === cut) + 1).map((f) => f.name);
  const names = [...new Set(unknown)]; const near = clipOf ? names.map((n) => [n, versionShotsOf(store).nearNames(project, n)]).filter(([, l]) => l.length) : []; const twice = [...new Set(several)];
  const inCut0 = store && project ? cutsFrom(store, project, root) : { in_cut0: null };
  return {
    cut, list: to, pieces: read.rows.length, clips: clips.size, placed, unknown: names, ...(near.length ? { near: Object.fromEntries(near) } : {}), more_than_one: twice, unreadable: read.wrong, past_the_end: past, later, ...inCut0,
    line: [
      `${cut} has its list: ${count(read.rows.length, 'piece')}${clipOf ? ` of ${count(clips.size, 'clip')} cut0 knows` : ''}.`,
      names.length ? `cut0 has no clip of this name in the film, so ${count(unknown.length, 'piece')} ${were(unknown.length)} not counted: ${some(names)}.` : null,
      near.length ? `Perhaps it is one of these, or the piece goes past its end; look, and name it so: ${near.slice(0, MOST_NAMED).map(([n, l]) => `${path.basename(n)}: ${l.join(' or ')}`).join('; ')}${near.length > MOST_NAMED ? ` and ${near.length - MOST_NAMED} more` : ''}.` : null,
      twice.length ? `More than one clip has this name, so ${count(several.length, 'piece')} ${were(several.length)} not counted: ${some(twice)}. Give the folder with it.` : null,
      read.wrong.length ? `${count(read.wrong.length, 'line')} ${were(read.wrong.length)} left out: ${some(read.wrong.map((w) => `line ${w.line}, ${w.why}`))}.` : null,
      past.length ? `Past the end of its clip: ${some(past)}.` : null,
      clipOf ? null : 'cut0\'s records were not read, so whether it knows these files is not said.',
      placed ? null : 'It does not say where each piece plays in the film, or two play at once, so no time in the film is said of them.',
      later.length ? `${later.at(-1)} was sent after it, so what is in the film is said of that one.` : `What is in the film, and what is not used yet, is said of ${cut} from now on.`,
      inCut0.in_cut0 === false ? `cut0 does not look in this folder for the film${inCut0.film_folder ? `, but in ${inCut0.film_folder}` : ''}, so it has not got the list yet.` : null,
    ].filter(Boolean).join('\n'),
  };
}
