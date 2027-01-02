// Whether a film plays a song from the second its list names, from which one where it does not, and which one it plays where the list names none. Such a list is written by whoever made the
// film (cut0 kit used). Where a song was cut into a file of its own first, the seconds somebody has at hand are those of that file, and all that
// cut0 says of the song, when its band is in, where a line ends, where its beat lies, would be said of another place of it. So each stretch is
// held against the sound of the film itself, by the wave (inside-sound.mjs), and where the two do not agree, what is heard counts.
//
//   songsThere(rows, { film, songOf, all, short, long })   rows: the songs of a list (work-folders/used-list.mjs), each { file, from, at, till, ... }
//                                             film(from_s, to_s): the wave of the film there. songOf(file): the song a stretch names, { file, wave }, its wave null where
//                                             it cannot be opened, or null where cut0 has none of that name. Then it is held against all() there are. short(file): whether a
//                                             file cut0 has no song of is shorter than a song. Where none of them is heard in such a one it is a sound, and its row says so: sound
//                                             long: how many seconds the film has. Where it has no row it is listened to for all of them too
//                                             gives { rows, other: [{ row, plays, known }], more: [row], not_heard: [row] }: rows as the film plays them, more of them where the list has none, other where the
//                                             list says it otherwise, and not_heard where only the list says it: the song was not found in the film, or, with shut, not opened
//   keepSongs(dir, film, told, found, songs)  the same kept beside the list of the cut, for this state of the film. told: the list as it was handed over. songs: what
//                                             names each song that could be opened
//   songsKept(dir, film, told, songs)         and read again, null where that list was not held against this film with these songs, as where one has come since
//   thereLines(found, { of, name })           what is said of it. of: how many stretches the list has. name(file): what a song is called. found.why: why nobody could listen
//
// A song that plays the same again after some bars is there at each of these places, and nobody can tell them apart. Where the list names one of them, the list is right.
import fs from 'node:fs';
import path from 'node:path';
import { clockTenths as clock } from './clock.mjs';
import { LOOK_S, RATE, STANDS_OUT, nearIn, printOf, stretchesOf, waveSays } from './inside-sound.mjs';

const PART_S = 4; // so much is held against the second the list names at once
const SHORT_S = 1; // a shorter stretch is not looked at
const NEAR_S = 0.3; // a list that is off by less is right: many a one is written to the tenth
const SAME_S = 0.03; // two places so near to each other in a song are one
const HOLE_S = 0.6; // where nothing of it is found for a shorter while, it goes on
const SURE = 0.75; const LEAST_S = 2; // how well the waves have to agree, and over how long, for a place the list does not name
const MOST = 12; const LOOKED_AT = 4; // the places of one song that are held against a look, and of those that fit the ones that are followed
const FREE_S = 3; // a shorter while in which the list names no song is not listened to for one
const SILENT = 3e-3; const STEP_S = 0.05; // of full scale: what is quieter is no note
const r3 = (x) => Math.round(x * 1000) / 1000;
const levelOf = (wave, a, b) => { const [i, j] = [Math.max(0, Math.round(a * RATE)), Math.min(wave.length, Math.round(b * RATE))]; let e = 0; for (let k = i; k < j; k++) e += wave[k] ** 2; return j > i ? Math.sqrt(e / (j - i)) : 0; };
const fits = (made, song, off_s, [a, b]) => waveSays(made, song.wave, off_s, [a, b]).stands_out >= STANDS_OUT;
const partsOf = (a, b) => { const n = Math.max(1, Math.round((b - a) / PART_S)); return Array.from({ length: n }, (_, i) => [a + ((b - a) * i) / n, a + ((b - a) * (i + 1)) / n]); };

// What of some songs a stretch of a film plays, from its start to its end: [{ song, from_s, to_s, off_s }], off_s being the second of the song that
// lies at the start of the stretch. Where more than one place of a song fits, it is the one that goes on the longest.
function heardIn(made, songs) {
  const long = made.length / RATE; const print = printOf(made); const found = [];
  for (let t = 0; t < long - SHORT_S;) {
    const a = Math.min(t, Math.max(0, long - LOOK_S)); const look = [a, Math.min(long, a + LOOK_S)]; let best = null;
    const near = levelOf(made, ...look) < SILENT ? [] : nearIn(songs, print, look, songs.length === 1 ? MOST : undefined).map(({ clip: song, at_s }) => ({ song, ...waveSays(made, song.wave, at_s, look) })).filter((x) => x.stands_out >= STANDS_OUT).sort((x, y) => y.stands_out - x.stands_out);
    for (const x of near.filter((y, i) => !near.slice(0, i).some((z) => z.song === y.song && Math.abs(z.at_s - y.at_s) < SAME_S)).slice(0, LOOKED_AT)) {
      const run = stretchesOf(x, long).find((r) => r.from_s < look[1] && r.to_s > t + SHORT_S); if (!run || run.phases < SURE || run.to_s - run.from_s < LEAST_S) continue;
      if (!best || run.to_s > best.to_s + NEAR_S || (run.to_s > best.to_s - NEAR_S && run.phases > best.phases)) best = { ...run, song: x.song, off_s: x.at_s };
    }
    if (best) found.push(best); t = best ? Math.max(best.to_s, t + 1) : t + 1;
  }
  return found;
}

// Where it begins: as far back as the free second low where the song is there too, though under something louder, or else at the start of a silence of its own, in which
// nothing can be found.
const on = (x, made, a, b) => b - a < NEAR_S || (b - a > SHORT_S && fits(made, x.song, x.off_s, [a, b]));
function startOf(x, made, low) {
  if (on(x, made, low, x.from_s)) return low; const quiet = (s) => s >= 0 && levelOf(x.song.wave, s, s + STEP_S) < SILENT; let s = x.off_s + x.from_s; for (let k = 0; k < 9 && !quiet(s); k++) s -= STEP_S;
  if (!quiet(s)) return x.from_s; while (s - STEP_S >= Math.max(0, x.off_s + low) && quiet(s - STEP_S)) s -= STEP_S; return Math.max(low, (s < STEP_S ? 0 : s) - x.off_s);
}
// One after the other. A song that goes on is one stretch, and where two reach over each other, as they do where it plays the same again, they meet in the middle.
function inOrder(found, made, long) {
  const out = []; for (const x of [...found].sort((a, b) => a.from_s - b.from_s)) { const last = out.at(-1); if (last && last.song === x.song && Math.abs(last.off_s - x.off_s) < SAME_S) last.to_s = Math.max(last.to_s, x.to_s); else if (!last || x.to_s > last.to_s + NEAR_S) out.push({ ...x }); }
  out.forEach((x, i) => { const next = out[i + 1]; if (next && next.from_s - x.to_s < HOLE_S) next.from_s = x.to_s = (x.to_s + next.from_s) / 2; });
  out.forEach((x, i) => { x.from_s = Math.max(-x.off_s, startOf(x, made, out[i - 1]?.to_s ?? 0)); }); out.forEach((x, i) => { const high = out[i + 1]?.from_s ?? long; if (on(x, made, x.to_s, high)) x.to_s = high; });
  return out;
}

export async function songsThere(rows, { film, songOf, all, short = async () => false, long: lasts = 0 }) {
  const out = []; const other = []; const not_heard = [];
  for (const row of rows) {
    const long = row.till - row.at; if (long < SHORT_S || Math.abs(row.to - row.from - long) > 0.1) { out.push(row); continue; }
    const own = await songOf(row.file); if (own && !own.wave) { out.push(row); not_heard.push({ ...row, shut: true }); continue; }
    const songs = own ? [own] : await all(); const made = songs.length ? await film(row.at, row.till) : null; if (!made || made.length < SHORT_S * RATE) { out.push(row); continue; }
    const parts = partsOf(0, long);
    // Where the song itself is silent there is nothing to find.
    const as = own ? parts.map(([a, b]) => (levelOf(own.wave, row.from + a, row.from + b) < SILENT ? null : fits(made, own, row.from, [a, b]))) : [false]; if (!as.includes(false)) { out.push(row); continue; }
    // Where the second of the list fits wherever the one that was found does, the song plays the same again there, and the list is right.
    const asListed = (x) => { const there = own ? partsOf(x.from_s, x.to_s).filter((p) => fits(made, x.song, x.off_s, p)) : []; return there.length > 0 && there.every((p) => fits(made, own, row.from, p)); };
    for (const s of songs) s.print ??= printOf(s.wave); const found = heardIn(made, songs).map((x) => (asListed(x) ? { ...x, off_s: row.from } : x)); if (!found.some((x) => x.song !== own || Math.abs(x.off_s - row.from) > NEAR_S)) { out.push(row); if (own && !found.length && !as.includes(true)) not_heard.push(row); continue; }
    // Where it is there as the list says, though under something louder, that stays.
    const told = parts.filter((p, i) => as[i] && !found.some((x) => Math.min(x.to_s, p[1]) - Math.max(x.from_s, p[0]) > SHORT_S)).map(([from_s, to_s]) => ({ song: own, from_s, to_s, off_s: row.from })); const { fade_in, fade_out, ...rest } = row;
    const plays = inOrder([...found, ...told], made, long).map((x, i, list) => ({ ...rest, ...(fade_in && !i ? { fade_in } : {}), ...(fade_out && i === list.length - 1 ? { fade_out } : {}), file: x.song === own ? row.file : x.song.file, from: r3(x.off_s + x.from_s), to: r3(x.off_s + x.to_s), at: r3(row.at + x.from_s), till: r3(row.at + x.to_s) }));
    out.push(...plays); other.push({ row, plays, known: !!own });
  }
  // One song may lie there in two files at once, as where its singer is taken down for some seconds: it is heard once.
  const twice = (x, i) => out.some((y, k) => k !== i && y.file === x.file && Math.abs(y.from - y.at - (x.from - x.at)) < NEAR_S && y.at <= x.at + 0.05 && y.till >= x.till - 0.05 && (y.till - y.at > x.till - x.at + 0.01 || k < i));
  const heard = out.filter((x, i) => !twice(x, i)); for (const [i, r] of heard.entries()) if (await short(r.file)) heard[i] = { ...r, sound: true };
  // A list may forget one, as where a part of the film came finished.
  const more = []; let free = 0; const end = Math.max(lasts, ...rows.map((r) => r.till));
  for (const r of [...rows.toSorted((a, b) => a.at - b.at), { at: end, till: end }]) {
    const [a, b] = [free, r.at]; free = Math.max(free, r.till); if (b - a < FREE_S) continue; const songs = await all(); const made = songs.length ? await film(a, b) : null; if (!made || made.length < FREE_S * RATE) continue; for (const s of songs) s.print ??= printOf(s.wave);
    for (const x of inOrder(heardIn(made, songs), made, made.length / RATE)) if (x.to_s - x.from_s >= FREE_S) more.push({ file: x.song.file, from: r3(x.off_s + x.from_s), to: r3(x.off_s + x.to_s), at: r3(a + x.from_s), till: r3(a + x.to_s), why: '' });
  }
  return { rows: [...heard, ...more].toSorted((a, b) => a.at - b.at), other, more, not_heard };
}

// ---------- kept beside the list ----------

const SONGS_FILE = 'SONGS.json';
const markOf = (file) => { try { const st = fs.statSync(file); return st.isFile() ? { bytes: st.size, time: Math.round(st.mtimeMs) } : null; } catch { return null; } };
// The kept list counts in pictures, so the same one is off by up to one.
const same = (a, b) => a.length === b.length && a.every((x, i) => path.basename(x.file) === path.basename(b[i].file) && ['at', 'till', 'from'].every((k) => Math.abs(x[k] - b[i][k]) < 0.05));
export function keepSongs(dir, film, told, found, songs) {
  const movie = markOf(film); if (!movie) return; const to = path.join(dir, SONGS_FILE); const tmp = `${to}.${process.pid}.tmp`; try { fs.writeFileSync(tmp, `${JSON.stringify({ movie, songs, told, ...found })}\n`); fs.renameSync(tmp, to); } catch { fs.rmSync(tmp, { force: true }); }
}
export function songsKept(dir, film, told, songs) {
  let v; try { v = JSON.parse(fs.readFileSync(path.join(dir, SONGS_FILE), 'utf8')); } catch { return null; } const of = markOf(film); if (!of || v?.movie?.bytes !== of.bytes || v.movie.time !== of.time || JSON.stringify(v.songs) !== JSON.stringify(songs) || ![v.told, v.rows, v.other, v.more, v.not_heard].every(Array.isArray)) return null;
  // A list that says by now what was heard says nothing otherwise, and has its sounds apart from its songs.
  const { rows, other, more, not_heard } = v; const sung = rows.filter((r) => !r.sound); return same(v.told, told) ? { rows, other, more, not_heard } : same(sung, told) ? { rows: sung, other: [], more: [], not_heard } : null;
}

// ---------- in words ----------

const second = (s) => `${Math.round(s * 10) / 10} s`; const where = (r) => `${clock(r.at)} to ${clock(r.till)}`;
export function thereLines({ other, more = [], not_heard, why = null }, { of, name = (f) => path.basename(f) }) {
  // '0.6 s of it at 6:47.4, 220.3 s at 7:30.5, until 7:48.4'
  const plays = ({ row, plays: all, known }) => all.map((p, i) => { const last = all[i - 1]; const song = (last ? last.file : known ? row.file : null) === p.file ? '' : `${name(p.file)}, `; const ends = all[i + 1]?.at - p.till < 0.01 ? '' : `, until ${clock(p.till)}`; return `${song}${second(p.from)}${i && !song ? '' : ' of it'} at ${clock(p.at)}${ends}`; }).join(', ');
  const alone = (list, what) => (list.length ? [`${list.length === 1 ? 'One stretch' : `${list.length} stretches`} of songs ${what}, so what is said there goes by the list alone: ${list.map((r) => `${where(r)}, ${name(r.file)}`).join('; ')}.`] : []);
  return [
    ...(why ? [`Whether the film plays its songs from the seconds the list says was not heard, as ${why}.`] : []),
    ...(other.length ? [`The film plays ${other.length === 1 ? 'one' : other.length} of its ${of} stretches of songs from another second than the list says, and cut0 goes by what it hears:`, ...other.map((o) => `  ${where(o.row)}, ${name(o.row.file)}${o.known ? '' : ', no song cut0 knows'}, ${second(o.row.from)} in the list. Heard is ${plays(o)}.`), '  A file a song was cut into before has other seconds than the song itself.'] : []),
    ...(more.length ? [`The film plays ${more.length === 1 ? 'a song' : 'songs'} where the list names none, and cut0 goes by what it hears: ${more.map((r) => `${where(r)}, ${name(r.file)} from ${second(r.from)} of it on`).join('; ')}.`] : []),
    ...alone(not_heard.filter((r) => !r.shut), 'could not be found in the sound of the film'), ...alone(not_heard.filter((r) => r.shut), 'could not be held against the film, as cut0 cannot open the song here'),
  ];
}
