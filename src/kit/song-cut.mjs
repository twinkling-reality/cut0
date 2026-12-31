// cut0 kit song: a song of the film at the length that is wanted, big where the film is, over on its own last chord. It says
// several ways to choose from, each with where the joins are and what is left out; the ones that are used become files in the
// film's music folder, with the row for the list of a part. What is joined with what, and why: src/song-cut.mjs.
import fs from 'node:fs';
import path from 'node:path';
import { Said } from '../cli-said.mjs';
import { createGraphDoor } from '../door-graph.mjs';
import { EDIT_TABLE_COLUMNS } from '../edit-table-parse.mjs';
import { heardOf } from '../film-songs.mjs';
import { mutedBy, underHold } from '../holds.mjs';
import { contentId, ffmpeg } from '../media.mjs';
import { LIMITS, bigPlaces, ownEnd, soundOf, waysTo } from '../song-cut.mjs';
import { RATE, hearFile } from '../song-cut-file.mjs';
import { readProjectFormat } from '../work-folders/project-format.mjs';
import { arg } from './command-words.mjs';
import { filesIn, songsBeside } from './files-in.mjs';
import { parseKitRate, rateOfClips } from './init.mjs';
import { nameKey } from './lay-read.mjs';
import { songsIn } from './song-page.mjs';

const r1 = (x) => Math.round(x * 10) / 10; const s1 = (x) => r1(x).toFixed(1);
// Seconds of a song as a person says them: 1:52.3.
const clock = (t) => (t < 60 ? `${s1(t)} s` : `${Math.floor(r1(t) / 60)}:${(r1(t) % 60).toFixed(1).padStart(4, '0')}`);
const stemOf = (f) => path.parse(path.basename(f)).name;

// The song they mean: by its name in the folder, a part of it, or its id in cut0. With one song in the folder it need not be said.
function songMeant(songs, name) {
  const names = songs.map((s) => s.file).join(', '); if (!songs.length) throw new Said('There is no song in this folder that cut0 has listened to. If one was just put there, wait until cut0 has gone through it.');
  if (!name) { if (songs.length === 1) return songs[0]; throw new Said(`Say which song: --song <file>. There are ${names}.`); }
  const k = nameKey(name); const hits = [(s) => s.media === name || nameKey(s.file) === k, (s) => nameKey(stemOf(s.file)) === stemOf(k), (s) => nameKey(s.file).includes(k)].map((is) => songs.filter(is)).find((l) => l.length) ?? [];
  if (hits.length === 1) return hits[0]; throw new Said(hits.length ? `${name} may be ${hits.map((s) => s.file).join(' or ')}: say the whole name.` : `There is no song ${name} here. There are ${names}.`);
}

// What cut0 has measured of it, as the maps of src/extract.mjs have it, with nothing that is held back.
export function knownOf(store, project, reader, media) {
  const hold = store.heldOf(media); const muted = mutedBy(store); const obs = heardOf(store, project, media).map((o) => underHold(o, hold, muted)).filter((o) => o && reader.seen(project, o.class)); const spans = (name) => obs.filter((o) => o.name === name).map((o) => ({ t: o.about.in_s, t_end: o.about.out_s ?? o.about.in_s, ...(o.value && typeof o.value === 'object' ? o.value : {}) })).sort((a, b) => a.t - b.t);
  const beats = obs.find((o) => o.name === 'music.beats')?.value ?? {}; return { beats: beats.beats ?? [], downbeats: beats.downbeats ?? [], sections: spans('music.section'), marks: spans('music.mark') };
}

const seconds = (v, k, { least = 0, most = 3600 } = {}) => { if (v === undefined || v === null) return undefined; const m = /^(\d+):(\d+(?:\.\d+)?)$/.exec(String(v)); const n = m ? Number(m[1]) * 60 + Number(m[2]) : Number(v); if (v === true || !Number.isFinite(n) || n < least || n > most) throw new Said(`--${k} takes seconds, or minutes and seconds like 1:15.`); return n; };
const ranges = (list, k) => [list ?? []].flat().map((v) => { const [a, b] = String(v).split('-').map((x) => seconds(x, k)); if (!(b > a)) throw new Said(`--${k} takes from and to in seconds of the song, like --${k} 12-20.`); return [a, b]; });

// opts: song, length, within, big_at, big, ends, start, keep, without, use, all as they are written after the command.
export async function songCutIn(dir, { store, project, ...o }) {
  const length = seconds(o.length, 'length'); if (length === undefined) throw new Said('Say how long it is to be: --length 90.'); const all = filesIn(store, project, dir); const reader = createGraphDoor({ store }).reader();
  const songs = songsIn(store, project, reader, [...all.files.filter((x) => store.heldOf(x.asset.id) !== true), ...songsBeside(store, project, all.root)].map((x) => x.clip)); const song = songMeant(songs, o.song); if (song.still_to_hear) throw new Said(`cut0 is still listening to ${song.file}: ask again in half a minute.`); const file = path.join(all.root, song.file); const hold = song.held_back ?? [];
  const ends = o.ends ?? 'own'; if (!['own', 'fade', 'any'].includes(ends)) throw new Said('--ends takes own (its own last chord), fade, or any.'); const start = o.start === undefined ? undefined : o.start === 'any' || o.start === 'own' ? o.start : seconds(o.start, 'start'); const about = seconds(o.within, 'within');
  const ask = { length, ...(start === undefined ? {} : { start }), ends, ways: 4, ...(about === undefined ? {} : { about: Math.max(0.02, about) }), ...(o.big_at === undefined ? {} : { big_at: seconds(o.big_at, 'big-at') }), ...(o.big === undefined ? {} : { big: seconds(o.big, 'big') }), keep: ranges(o.keep, 'keep'), without: ranges(o.without, 'without') };
  if (length < LIMITS.least_s) throw new Said(`A song is not cut to less than ${LIMITS.least_s} s: take a part of it as it is.`); if (ask.big_at !== undefined && !(ask.big_at > 3 && ask.big_at < length - 2)) throw new Said(`--big-at is a second of the ${s1(length)} s that you want, not of the song, and there must be something before it and after it.`); if (length > 2 * song.seconds) throw new Said(`${song.file} is ${clock(song.seconds)} long: it is not made more than twice as long.`);

  if (song.seconds > LIMITS.song_s) throw new Said(`${song.file} is ${clock(song.seconds)} long, and a song of at most ${LIMITS.song_s / 60} minutes is cut: make a file of the part of it that you mean.`);
  const { channels: x, song: heard, without } = await hearFile(file, { hold, known: knownOf(store, project, reader, song.media) }); ask.without.push(...without);
  // Where the song has no place at which it gets big, it is cut without one, and that is said first.
  const no_big_place = ask.big_at !== undefined && ask.big === undefined && !bigPlaces(heard).length; const { ways, none, later, nearest = [], about: give } = waysTo(heard, no_big_place ? { ...ask, big_at: undefined } : ask); const end = ownEnd(heard);
  let list = none ? nearest : ways; if (none && !list.length) list = ways; const fmt = (() => { try { return readProjectFormat(all.root, store, project) ?? {}; } catch { return {}; } })(); const clips = all.files.map((x) => x.clip).filter((c) => c.fps > 0);
  // Where the folder has no lists yet, its pictures a second are those that the first cut will have, as cut0 kit lay takes them from its clips.
  const { fps } = parseKitRate(clips.length && (fmt.source ?? 'default') === 'default' ? rateOfClips(clips) : fmt.fps); const out = { song: song.file, media: song.media, song_seconds: song.seconds, fps, asked: { length_s: length, about_s: give, ...(ask.big_at === undefined ? {} : { big_at_s: ask.big_at }), start: start ?? 'own, else any', ends }, found: !none && !no_big_place, ...(no_big_place ? { no_big_place } : {}), ...(later ? { begins_elsewhere: true } : {}), ways: list.map((w, i) => ({ way: i + 1, ...w })) };
  const used = [o.use ?? []].flat(); if (used.length) {
    const wanted = used.flatMap((v) => String(v).split(',')).map(Number); for (const n of wanted) if (!out.ways[n - 1]) throw new Said(out.ways.length ? `There is no way ${n}: --use takes 1${out.ways.length > 1 ? ` to ${out.ways.length}` : ''}.` : 'There is no way to use.');
    const to = path.join(all.root, fmt.music_dir ?? 'music'); fs.mkdirSync(to, { recursive: true }); for (const n of wanted) { const w = out.ways[n - 1]; w.file = path.relative(all.root, await fileOf(soundOf(x, RATE, w), to, nameOf(song.file, w))).split(path.sep).join('/'); w.file_media = (await contentId(path.join(all.root, w.file))).id; w.rows = [rowOfFile(w, song, fps)]; w.rows_of_the_song = rowsOfSong(w, song, fps).map(row); }
  }
  out.line = linesOf(out, { end, dir, o }).join('\n'); return out;
}

// ---------- the file and its rows ----------

const nameOf = (file, w) => `${stemOf(file)}-${s1(w.seconds).replace('.', '_')}s${w.big ? `-big-${s1(w.big.at_s).replace('.', '_')}` : ''}`;
// A name is one sound: the same sound again is the same file, another one gets a name of its own.
async function fileOf(channels, dir, name) {
  const n = channels[0].length; const pcm = Buffer.alloc(n * 4 * channels.length); for (let i = 0; i < n; i++) channels.forEach((c, k) => pcm.writeFloatLE(c[i], (i * channels.length + k) * 4)); const part = path.join(dir, `.${process.pid}-${name}.wav`); const raw = `${part}.f32`;
  try { fs.writeFileSync(raw, pcm); await ffmpeg(['-y', '-v', 'error', '-f', 'f32le', '-ar', String(RATE), '-ac', String(channels.length), '-i', raw, '-c:a', 'pcm_s24le', '-map_metadata', '-1', '-fflags', '+bitexact', '-flags:a', '+bitexact', '-f', 'wav', part]); const { id } = await contentId(part); for (let k = 1; ; k++) { const to = path.join(dir, `${name}${k > 1 ? `-${k}` : ''}.wav`); if (!fs.existsSync(to)) { fs.renameSync(part, to); return to; } if ((await contentId(to)).id === id) return to; } } finally { fs.rmSync(raw, { force: true }); fs.rmSync(part, { force: true }); }
}
const row = (x) => EDIT_TABLE_COLUMNS.map((c) => x[c] ?? '').join('\t');
const rowOfFile = (w, song, fps) => row({ kind: 'snd', row: 'A1', media: w.file_media, file: w.file, src_in: 0, src_out: w.seconds, rec_in: 0, rec_out: Math.round(w.seconds * fps), lane: -1, level_db: 0, role: 'music', note: `${stemOf(song.file)}, ${w.joins.length ? `joined at ${w.joins.map((j) => s1(j.at_s)).join(' and ')} s` : 'one piece of it'}` });
// The same from the song itself, each piece on a row of its own. A join falls on the picture before it, never after the strike it
// stands before, and one piece goes into the other over the picture before that. Both sides move by as much, so the same is joined with the same.
export function rowsOfSong(w, song, fps) {
  const at = w.pieces.map((p, i) => (i ? Math.floor(p.at_s * fps + 1e-6) : 0)); const r4 = (v) => Math.round(v * 1e4) / 1e4;
  return w.pieces.map((p, i) => { const over = i && p.from_s + at[i] / fps - p.at_s >= 1 / fps && at[i] > 1 ? 1 : 0; const from = at[i] - over; const last = i === w.pieces.length - 1; const to = last ? Math.round(w.seconds * fps) : at[i + 1]; const src = p.from_s + from / fps - p.at_s; const out = last ? (w.ends.fade_s ? Math.round(w.ends.fade_s * fps) : '') : 1;
    return { kind: 'snd', row: `A${i + 1}`, media: song.media, file: song.file, src_in: r4(src), src_out: r4(src + (to - from) / fps), rec_in: from, rec_out: to, lane: -1, level_db: 0, ...(over ? { fade_in: 1 } : {}), fade_out: out, role: 'music', note: i ? 'joined to the piece before it, same music on both sides' : 'the song from its beginning' }; });
}

// ---------- in words ----------

const LIKELY = [[0.1, 'nothing should be heard of it'], [0.25, 'most likely nothing is heard of it'], [0.5, 'it may be heard: listen to it first'], [1, 'it will most likely be heard']];
export const likelyHeard = (p) => LIKELY.find(([to]) => p <= to)[1];
function linesOf(out, { end, dir, o }) {
  const { asked, ways } = out; const big = asked.big_at_s !== undefined; const want = `${clock(asked.length_s)}${big ? `, big at ${clock(asked.big_at_s)}` : ''}${asked.ends === 'own' ? `, ${end.fades ? 'with its own fade at the end' : 'over on its own last chord'}` : ''}`; const lines = [];
  const again = (n) => `cut0 kit song ${arg(dir)} --song ${arg(out.song)} --length ${o.length}${['within', 'big_at', 'big', 'ends', 'start'].filter((k) => o[k] !== undefined).map((k) => ` --${k.replace('_', '-')} ${o[k]}`).join('')}${['keep', 'without'].flatMap((k) => [o[k] ?? []].flat().map((v) => ` --${k} ${v}`)).join('')} --use ${n}`;
  if (out.no_big_place) lines.push(`cut0 finds no place where ${out.song} gets big: it is about as loud throughout. Say which second of the song is to be at ${clock(asked.big_at_s)}, with --big.${ways.length ? ' Without a big moment:' : ''}`);
  else if (!out.found) lines.push(`${out.song} can not be cut to ${want} without the joins being heard.${ways.length ? ' The nearest that can be had:' : ' Nothing near it can be had either. Ask for another length, let it begin or end elsewhere (--start any, --ends fade), or take it as it is.'}`);
  else lines.push(`${out.song} (${clock(out.song_seconds)}) to ${want}: ${ways.length === 1 ? 'one way.' : `${ways.length} ways, the one that is least likely to be heard first.`}${out.begins_elsewhere ? ' From its own beginning it can not be had, so it begins later in the song.' : ''}`);
  for (const w of ways) {
    const off = w.seconds - asked.length_s; const head = [`${clock(w.seconds)}${Math.abs(off) >= 0.05 ? ` (${s1(Math.abs(off))} s ${off > 0 ? 'longer' : 'shorter'})` : ''}`];
    if (w.big) { const d = w.big.at_s - asked.big_at_s; head.push(`big at ${clock(w.big.at_s)}${Math.abs(d) >= 0.05 ? ` (${s1(Math.abs(d))} s ${d > 0 ? 'later' : 'sooner'})` : ''}, where the song is at ${clock(w.big.song_s)}`); } else if (big) head.push('not big where you want it');
    if (w.starts.how !== 'own') head.push(`it begins at ${clock(w.starts.song_s)} of the song${w.starts.how === 'bar' ? ', in the middle of a part: listen to how it begins' : ''}`); head.push(w.ends.how === 'own' ? `its last chord at ${clock(w.ends.last_chord_s)}${w.ends.fade_s ? `, its ring faded over ${s1(w.ends.fade_s)} s` : ''}` : w.ends.how === 'own fade' ? 'it fades as the song does' : w.ends.how === 'stop' ? 'it ends where the song stops' : `faded over the last ${s1(w.ends.fade_s ?? 0)} s`);
    lines.push('', `${w.way}  ${head.join('; ')}`); if (!w.joins.length) lines.push(`   no join: ${w.starts.how === 'own' ? 'the song as it is' : 'one piece of the song'}`);
    for (const j of w.joins) lines.push(`   join at ${clock(j.at_s)}: from ${clock(j.out_s)} of the song to ${clock(j.in_s)}, the same music there for ${Math.round(j.alike_s)} s; ${likelyHeard(j.heard)}`);
    if (w.left_out.length) lines.push(`   left out: ${w.left_out.map(([a, b]) => `${clock(a)} to ${clock(b)}`).join(', ')}`);
    if (w.again) lines.push(`   heard more than once: ${w.again.map(([a, b, n]) => `${clock(a)} to ${clock(b)}${n > 2 ? `, ${n} times` : ''}`).join('; ')}`);
    if (w.file) lines.push(`   made: ${w.file}. Its row, at ${Math.round(out.fps * 1000) / 1000} pictures a second and from the first picture of the part; for a later one add to rec_in and rec_out:`, `   ${w.rows[0]}`);
  }
  if (big && ways.some((w) => w.big && asked.big_at_s - w.big.at_s >= 0.3)) lines.push('', 'Where it is big too soon, let the song begin in the film by as much later, and it falls where you want it.');
  if (ways.length && !ways.some((w) => w.file)) lines.push('', `To make the file and its row for the list: ${again(1)}`);
  return lines;
}
