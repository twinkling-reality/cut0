// One part tried another way (`cut0 kit try`): a new version of that part from any earlier one, beside it. Nothing of
// the film as it stands is touched: not the lists of the current cut, not its movie, no other version.
//
// The same command twice. First it lays out a copy of the list to change, with what it starts from, its shots and what
// has to stay; once the copy was changed it makes that part's movie alone and puts the version where cut0 finds it:
//
//   film/v1/tries/work/ENDING-quieter.tsv     the copy to change (cut0 does not look in there)
//   film/v1/tries/ENDING-quieter.tsv, .json   the version: its list, and what it tries, what was asked, what it is from
//   renders/tries/ending-quieter.mp4          its movie
import fs from 'node:fs';
import path from 'node:path';
import { measuredWords } from '../board/version-words.js';
import { parseEditTableTsv } from '../edit-table-parse.mjs';
import { keptAmong } from '../kept-in-film.mjs';
import { mixAgainst, mixOf } from '../list-differs.mjs';
import { round6 } from '../records.mjs';
import { noReason, unbracket } from '../says-why.mjs';
import { besideOf } from '../like-before.mjs';
import { SAID_NO, turnedDown } from '../turned-down.mjs';
import { arg, saying } from './command-words.mjs';
import { changesOf, matchShots, removedOf } from '../work-folders/changes.mjs';
import { frameOf, partSlug, sizeWithin } from './init.mjs';
import { MADE_DIR, madeIn } from './made.mjs';
import { stopAtTheirs } from './not-ours.mjs';
import { TRIES, calledIn, kitFilm, listIn, partNamed, sameRows, tryNamed, tryStem, versionNamed, versionsOf, withReason, bare } from './versions.mjs';
import { renderPartFromTsv, resolveMediaFile } from './render-part.mjs';

const MOST_SHOTS = 60;
const PIECES_HEAD = 'table\tfile\tfrom\tto\twhat\tfcp';
// A time of a part, to a tenth where it has one: 0:07.5.
export const clock = (s) => { const t = Math.round(s * 10); const m = Math.floor(t / 600); const r = (t % 600) / 10; return `${m}:${r < 10 ? '0' : ''}${Number.isInteger(r) ? r : r.toFixed(1)}`; };
const oneLine = (t) => String(t ?? '').replace(/\s+/g, ' ').trim();

// ---------- what differs ----------

const picsOf = (rows) => rows.filter((r) => r.kind === 'pic' && r.rec_out > r.rec_in).sort((a, b) => a.rec_in - b.rec_in);
const clipOf = (r) => path.parse(path.basename(String(r.file ?? r.media ?? ''))).name.toLowerCase();
// Two lists of a part in words a person hears: "2 shots replaced, 3 s shorter, music quieter". null where nothing differs.
export function differsIn(now, was, fps) {
  const [a, b] = [now, was].map((t) => parseEditTableTsv(t).rows);
  const shots = (rows) => picsOf(rows).map((r) => ({ asset: clipOf(r), in: r.src_in, out: r.src_out }));
  const long = (rows) => Math.max(0, ...rows.map((r) => r.rec_out ?? 0)) / fps;
  const [x, y] = [shots(a), shots(b)];
  const to = matchShots(x, y);
  const changes = changesOf(x, y, to, 0.06);
  const gone = removedOf(y, to).length;
  const of = (...kinds) => changes.filter((c) => kinds.includes(c.change)).length;
  const against = {
    shots: x.length - y.length, duration_s: round6(long(a) - long(b)), new: of('new'), gone, moved: of('moved'), trimmed: changes.filter((c) => ['trimmed', 'adjusted'].includes(c.change) || c.trimmed).length,
    same_pictures: !gone && changes.every((c) => c.change === 'same'), sound: null, ...mixAgainst(mixOf(a, fps), mixOf(b, fps)),
  };
  return { ...against, words: sameRows(now, was) ? null : measuredWords({ shots: x.length || 1, duration_s: long(a), against }) };
}

// ---------- the pieces ----------

const seenIn = (rows, from, to) => picsOf(rows).filter((r) => r.rec_in >= from && r.rec_out <= to).map((r) => [clipOf(r), r.src_in, r.src_out, r.rec_in - from, r.rec_out - from].join(' ')).join('\n');
// The ready-made pieces of a version as they stand in another list made from it: each where its own shots are now, and
// those whose shots changed left out, since they show what is no longer there.
export function piecesFor(pieces, was, now, table) {
  const [a, b] = [was, now].map((t) => parseEditTableTsv(t).rows);
  const kept = [];
  const dropped = [];
  for (const p of pieces) {
    const shots = seenIn(a, p.from, p.to);
    const at = !shots ? null : [p.from, ...picsOf(b).map((r) => r.rec_in)].find((from) => seenIn(b, from, from + p.to - p.from) === shots) ?? null;
    if (at === null) dropped.push(p); else kept.push({ ...p, table, from: at, to: at + p.to - p.from });
  }
  return { kept, dropped };
}
// Its rows in the pieces of a folder of lists, in place of those it had for the same table; other rows as they are.
export function writePieces(file, table, pieces) {
  const had = fs.existsSync(file) ? fs.readFileSync(file, 'utf8').split(/\r?\n/).filter((l) => l.trim()) : [PIECES_HEAD];
  const of = [table, path.parse(table).name].map((x) => x.toLowerCase());
  const col = had[0].split('\t').map((h) => h.trim().toLowerCase());
  const rest = had.slice(1).filter((l) => l.trim().startsWith('#') || !of.includes((l.split('\t')[col.indexOf('table')] ?? '').trim().toLowerCase()));
  const rows = pieces.map((p) => col.map((c) => (c === 'table' ? table : p[c] ?? '')).join('\t'));
  if (!rows.length && rest.length === had.length - 1) return;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${[had[0], ...rest, ...rows].join('\n')}\n`);
}

// ---------- the two steps ----------

const formOf = (film, part, name, from, asked) => `cut0 kit try ${arg(film.dir)} --part ${arg(part)}${from ? ` --from ${arg(from)}` : ''} --name ${name ? arg(name) : '<a short name, like "quieter">'}${asked ? ` --asked ${arg(asked)}` : ''} --why "<what it tries, that ${from ?? 'the one it starts from'} does not do>"`;
const refuse = (text) => { throw new Error(text); };

function songWords(rows, fps, root) {
  return rows.filter((r) => r.kind === 'snd' && r.rec_out > r.rec_in).map((r) => `  ${r.row}  ${clock(r.rec_in / fps)} to ${clock(r.rec_out / fps)}  ${path.basename(r.file ?? r.media ?? '')} from ${r.src_in ?? 0} s, ${r.level_db === 'mute' ? 'muted' : `${r.level_db ?? 0} dB`}${r.keys ? `, keys ${r.keys}` : ''}${r.fade_in ? `, fades in over ${r.fade_in} frames` : ''}${r.fade_out ? `, fades out over ${r.fade_out} frames` : ''}`);
}
// The shots of the list to change, as the agent needs them to say which: number, when, clip, what it is there for.
function shotsWords(rows, fps, keeps) {
  const pics = picsOf(rows);
  const lines = pics.slice(0, MOST_SHOTS).map((r, i) => `  ${r.row}  ${clock(r.rec_in / fps)} to ${clock(r.rec_out / fps)}  ${path.basename(r.file ?? r.media ?? '')} ${r.src_in ?? 0} to ${r.src_out ?? 0} s${keeps.has(i + 1) ? '  THE PERSON KEEPS THIS SHOT' : ''}${r.note ? `  ${oneLine(r.note).slice(0, 110)}` : ''}`);
  return pics.length > MOST_SHOTS ? [...lines, `  and ${pics.length - MOST_SHOTS} more`] : lines;
}
// The shots of a list that the owner keeps, by their number.
function keptIn(film, rows) {
  if (!film.store || !film.project) return new Map();
  const assets = new Map();
  for (const r of film.store.db.prepare('SELECT asset, path FROM asset_paths WHERE project = ?').all(film.project)) { const k = path.parse(path.basename(r.path)).name.toLowerCase(); assets.set(k, assets.has(k) && assets.get(k) !== r.asset ? null : r.asset); }
  const shots = picsOf(rows).map((r, i) => ({ index: i + 1, asset: (r.media && film.store.getAsset(r.media) ? r.media : assets.get(clipOf(r))) ?? null, in: r.src_in, out: r.src_out })).filter((s) => s.asset);
  return new Map(keptAmong(film.store, film.project, shots).map((k) => [k.shot, k]));
}
// The song that runs on from a part into the next, or into it from the one before: a try that is longer or shorter
// would leave it off its place there. plan: the lists the parts beside it are to have, where they change as well.
export function seams(film, part, text, plan = null) {
  const names = plan?.map((p) => p.part) ?? film.manifest.parts.map((p) => p.name);
  const at = names.indexOf(part);
  const music = (t) => mixOf(parseEditTableTsv(t).rows, film.fps).music;
  const of = (name) => { const to = plan?.find((p) => p.part === name); if (to) return music(to.text); const f = name && (film.lastSent && listIn(film.lastSent.full_dir, name) || listIn(film.partsDir, name)); return f ? music(fs.readFileSync(f, 'utf8')) : []; };
  const mine = music(text);
  const meets = (a, b) => !!a && !!b && clipOf(a) === clipOf(b) && Math.abs((a.src_out ?? 0) - (b.src_in ?? 0)) < 0.06;
  return { into: meets(mine.at(-1), of(names[at + 1])[0]) ? names[at + 1] : null, from: meets(of(names[at - 1]).at(-1), mine[0]) ? names[at - 1] : null };
}

function begin(film, part, name, { why, asked, from }) {
  const start = versionNamed(film, part, from);
  const stem = tryStem(part, name);
  const text = bare(start.text());
  const no = noReason(why, { names: [name, part], before: { name: start.name, reason: start.reason } });
  if (no) refuse(`${why ? `The reason ${no}` : 'A version needs a reason: what it tries that the one before does not'}. Nothing was made. Give it in this form: ${formOf(film, part, name, start.name, asked)}`);
  const list = path.join(film.workDir, `${stem}.tsv`);
  fs.mkdirSync(film.workDir, { recursive: true });
  fs.writeFileSync(path.join(film.workDir, `${stem}.from.tsv`), text);
  fs.writeFileSync(path.join(film.workDir, `${stem}.start.json`), `${JSON.stringify({ part, name, why: oneLine(why), asked: asked ? oneLine(asked) : null, from: { kind: start.kind, name: start.name, branch: start.branch, list: start.shots_only || !start.file ? null : film.rel(start.file) }, pieces: start.pieces }, null, 2)}\n`);
  fs.writeFileSync(list, text);
  const rows = parseEditTableTsv(text).rows;
  const keeps = keptIn(film, rows);
  const { into, from: out } = seams(film, part, text);
  const long = Math.max(0, ...rows.map((r) => r.rec_out ?? 0)) / film.fps;
  const stay = [
    keeps.size ? `Shot${keeps.size === 1 ? '' : 's'} ${[...keeps.keys()].join(', ')}: the person keeps ${keeps.size === 1 ? 'it' : 'them'}, whole.` : null,
    into ? `The song runs on into ${into}: keep the length, or the place where it goes on is off there.` : null,
    out ? `The song comes in from ${out}: keep where in the song it begins.` : null,
    'Everything that was not asked about.',
  ].filter(Boolean);
  const whys = new Map(versionsOf(film, part).flatMap((v) => v.names.map((n) => [n.toLowerCase(), v.reason])));
  const nos = film.store && film.project ? turnedDown(film.store, film.project, `${part}. ${name}. ${why}`, { whys }).map((x) => x.line) : [];
  const like = besideOf(film.store, film.project, `${part}. ${name}. ${why}`);
  const pieces = start.pieces.map((p) => `  ${p.file} stands in for ${clock(p.from / film.fps)} to ${clock(p.to / film.fps)}${p.what ? `: ${p.what}` : ''}. It is left out by itself once those shots change.`);
  return {
    step: 'change the list', part, name, why: oneLine(why), asked: asked ?? null, from: { name: start.name, kind: start.kind, version: start.branch, ...(start.shots_only ? { shots_only: true } : {}) },
    list: film.rel(list), duration_s: round6(long), shots: picsOf(rows).length, kept: [...keeps.keys()], stays: stay, ...(nos.length ? { turned_down: nos } : {}), ...(like.length ? { loved_and_refused: like } : {}),
    line: [
      `${calledIn(part, start)} (${clock(long)}, ${picsOf(rows).length} ${picsOf(rows).length === 1 ? 'shot' : 'shots'}) is copied to ${film.rel(list)}. Change that file: rows are shots and sounds, src in seconds of the clip, rec in frames of the part.`,
      ...(asked ? [`Asked for: ${saying(oneLine(asked))}`] : []),
      ...(nos.length ? [`${SAID_NO}: ${nos.join('; ')}. If they did not ask for it again, try another way.`] : []),
      ...like,
      ...(start.shots_only ? ['cut0 knows only the shots of this version: put its sound in by hand if it had some.'] : []),
      'Shots:', ...shotsWords(rows, film.fps, keeps),
      ...(rows.some((r) => r.kind === 'snd') ? ['Sound:', ...songWords(rows, film.fps)] : []),
      ...(pieces.length ? ['Ready-made pieces:', ...pieces] : []),
      'What must stay:', ...stay.map((x) => `  ${x}`),
      `Then run this, which makes this part alone and puts it beside the one it came from: cut0 run cut0 kit try ${arg(film.dir)} --part ${arg(part)} --name ${arg(name)}`,
    ].join('\n'),
  };
}

const shotsOf = (rows) => picsOf(rows).map((r) => ({ media: path.basename(r.file ?? r.media ?? ''), in: r.src_in, out: r.src_out, rec: [r.rec_in, r.rec_out], ...(r.row ? { num: r.row } : {}), ...(r.note ? { why: r.note } : {}), ...(r.scale && r.scale !== 100 ? { scale: r.scale } : {}), ...(r.speed && r.speed !== 100 ? { speed: r.speed } : {}) }));

async function finish(film, part, name, { force, why, asked, encoder = 'auto' }) {
  const stem = tryStem(part, name);
  const work = path.join(film.workDir, `${stem}.tsv`);
  const was = JSON.parse(fs.readFileSync(path.join(film.workDir, `${stem}.start.json`), 'utf8'));
  const before = fs.readFileSync(path.join(film.workDir, `${stem}.from.tsv`), 'utf8');
  const text = fs.readFileSync(work, 'utf8');
  const reason = why ? oneLine(why) : was.why;
  const from = (() => { try { return versionNamed(film, part, was.from.branch ?? was.from.name); } catch { return null; } })();
  const no = noReason(reason, { names: [name, part], before: { name: was.from.name, reason: from?.reason ?? null } });
  if (no) refuse(`The reason ${no}. Nothing was made. Give it in this form: ${formOf(film, part, name, was.from.name, asked ?? was.asked)}`);
  if (sameRows(text, before)) refuse(`${film.rel(work)} is still as ${calledIn(part, { ...was.from })}: change it first, then run the same command.`);
  const twin = versionsOf(film, part).find((x) => x.file && x.kind !== 'working' && fs.existsSync(x.file) && sameRows(fs.readFileSync(x.file, 'utf8'), text));
  if (twin) refuse(`${film.rel(work)} is the same as ${calledIn(part, twin)}. Nothing was made.`);
  const parsed = parseEditTableTsv(text);
  if (parsed.parse_errors.length) refuse(`${film.rel(work)} cannot be read: ${parsed.parse_errors.slice(0, 3).join('; ')}.`);
  const rows = parsed.rows.filter((r) => ['pic', 'snd'].includes(r.kind));
  const lost = rows.filter((r) => !resolveMediaFile(r.file, film.root, path.dirname(work), [film.partsDir]));
  if (lost.length) refuse(`${lost.slice(0, 4).map((r) => `Row ${r.row} names ${r.file ?? 'no file'}`).join('; ')}${lost.length > 4 ? `; and ${lost.length - 4} more` : ''}: no such file here. Nothing was made.`);
  const list = path.join(film.triesDir, `${stem}.tsv`);
  const { kept, dropped } = piecesFor(was.pieces ?? [], before, text, path.basename(list));
  const movie = path.join(film.previewsDir, TRIES, `${partSlug(part)}-${partSlug(name)}.mp4`);
  stopAtTheirs([movie], { root: film.root, tables: [work], pieces: kept, unsure: true, fix: 'Give this try another --name.' });
  const keep = madeIn(path.join(film.previewsDir, MADE_DIR), { force });
  const res = await renderPartFromTsv(work, movie, { rootDir: film.root, fps: film.rate, ...sizeWithin(film.fmt, 1280, 720), frame: frameOf(film.fmt), crf: 21, preset: 'veryfast', encoder, pieces: kept.map((p) => ({ ...p, table: path.basename(work) })), dirs: [film.partsDir], keep, force });
  keep.sweep();
  const seam = seams(film, part, before);
  const now = seams(film, part, text);
  // The version file last: with it the version is there.
  fs.writeFileSync(list, withReason(text, reason));
  writePieces(path.join(film.triesDir, 'PIECES.tsv'), path.basename(list), kept);
  fs.writeFileSync(path.join(film.triesDir, `${stem}.json`), `${JSON.stringify({
    part, version: name, line: reason, ...(asked ?? was.asked ? { asked: oneLine(asked ?? was.asked) } : {}),
    from_list: was.from.list, ...(was.from.kind === 'cut' ? { from_cut: was.from.name } : {}), ...(from?.branch ? { from_version: from.branch } : {}),
    preview: film.rel(movie), fps: film.rate, edit_table: film.rel(list), shots: shotsOf(parsed.rows),
  }, null, 2)}\n`);
  const differs = differsIn(text, before, film.fps);
  const off = [seam.into && !now.into ? `the song no longer meets ${seam.into}, where it goes on` : null, seam.from && !now.from ? `the song no longer meets the end of ${seam.from}` : null].filter(Boolean);
  return done(film, part, name, { res, differs, from: was.from, dropped, off, reason });
}

// A try that is there: what it is, how it plays, and the line for the person once cut0 has read it.
function done(film, part, name, { res = null, differs = null, from = null, dropped = [], off = [], reason = null } = {}) {
  const t = tryNamed(film, part, name);
  return {
    step: 'done', part, name: t.name, why: reason ?? t.why, asked: t.asked, from: from ? { name: from.name, kind: from.kind } : null, list: film.rel(t.list), file: film.rel(t.file), preview: { path: t.movie, ...(res ? { duration_s: res.duration_s, frames: res.frames } : {}) },
    differs: differs?.words ?? null, against: differs, left_out: dropped.map((p) => p.file), off,
    line: [
      `${part} is there as "${t.name}"${res ? `, ${clock(res.duration_s)} long` : ''}${from ? `, beside ${calledIn(part, from)}` : ''}. The film stands as it was.`,
      differs?.words ? `What differs: ${differs.words[0].toLowerCase()}${differs.words.slice(1)}.` : null,
      dropped.length ? `Left out, as the shots they stood in for changed: ${dropped.map((p) => p.file).join(', ')}.` : null,
      off.length ? `Mind that ${off.join(', and ')}. Say so to the person, or put the length right in another try.` : null,
      `Its movie: ${film.rel(t.movie)}`,
      `If the person picks it, this puts it in the next cut and leaves every other part alone: cut0 kit next ${arg(film.dir)}`,
    ].filter(Boolean).join('\n'),
  };
}

export async function tryPart(rootDir, { part: partGiven = null, name: nameGiven = null, why = null, asked = null, from = null, list = null, encoder = 'auto', force = false, store = null, project = null } = {}) {
  why = unbracket(why);
  const film = Object.assign(kitFilm(rootDir, { store, project }), { dir: rootDir });
  const part = partNamed(film, partGiven);
  const name = oneLine(nameGiven);
  if (!name) { const start = versionNamed(film, part, from); refuse(`A version needs a short name of its own. ${formOf(film, part, null, start.name, asked)}`); }
  if (!/[\p{L}\p{N}]/u.test(name) || name.length > 60) refuse('A name is a few words, up to 60 letters, like "quieter".');
  const stem = tryStem(part, name);
  const work = path.join(film.workDir, `${stem}.tsv`);
  const begun = fs.existsSync(work) && fs.existsSync(path.join(film.workDir, `${stem}.start.json`));
  const there = tryNamed(film, part, name);
  if (there) {
    if (begun && sameRows(fs.readFileSync(work, 'utf8'), fs.readFileSync(there.list, 'utf8')) && !from) return done(film, part, name);
    refuse(`${part} has a version "${there.name}" already, and it stays as it is. Give this one another name${from ? '' : `, and start from that one with --from ${arg(there.name)}`}.`);
  }
  // The same command a second time makes it, also where it says once more which version it starts from.
  const its = begun && from ? JSON.parse(fs.readFileSync(path.join(film.workDir, `${stem}.start.json`), 'utf8')).from : null;
  const start = its ? versionNamed(film, part, from) : null;
  if (begun && (!from || (start.kind === its.kind && start.name === its.name))) return finish(film, part, name, { force, why, asked, encoder });
  if (begun) refuse(`"${name}" was begun already: ${film.rel(work)}. It starts from ${its.name}. Leave --from out to go on with it, or give another name.`);
  if (versionsOf(film, part).some((x) => x.kind !== 'version' && x.names.some((n) => n.toLowerCase() === name.toLowerCase()))) refuse(`"${name}" is the name of another version of ${part}. Give this one a name of its own.`);
  if (list === null) return begin(film, part, name, { why, asked, from });
  // A list that was changed already, where the agent knows what it starts from.
  const mine = path.resolve(list);
  if (!fs.existsSync(mine)) refuse(`${list} is not there.`);
  const text = fs.readFileSync(mine, 'utf8');
  begin(film, part, name, { why, asked, from });
  fs.writeFileSync(work, bare(text));
  return finish(film, part, name, { force, why, asked, encoder });
}
