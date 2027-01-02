// `cut0 kit used`: which seconds of which clip a film plays that was made outside cut0, and which song plays from when to when, handed
// over by whoever made it. Kept beside that cut among those that were sent (work-folders/used-list.mjs), where cut0 reads it as the
// shots of a version of the whole film: so whatever asks what is in the film, and what is not used yet, goes by it. Where its songs are
// known, each place where one gives way to another is measured at once (song-changes.mjs), and where the finished film is there, whether it plays each song from
// the second the list says (song-there.mjs), and whether each clip is as wide in it as it was filmed (picture-width.mjs).
import fs from 'node:fs';
import path from 'node:path';
import { clockTenths } from '../clock.mjs';
import { beginsOf } from '../counted-in.mjs';
import { createGraphDoor } from '../door-graph.mjs';
import { isPartTableFile } from '../edit-table-parse.mjs';
import { SOUND_FILE, loudOf, readSound, writeSound } from '../film-sound.mjs';
import { waveOf } from '../inside-sound.mjs';
import { keepOutLine, keptOutInFilm } from '../keep-out.mjs';
import { LATER, keepWidths, widthWords, widthsIn, widthsKept } from '../picture-width.mjs';
import { songsOfCut } from '../problems-cut.mjs';
import { STRANGE } from '../problems-songs.mjs';
import { readSentFilmTimeline, resolveSentFilmMediaInRoot } from '../sent-films.mjs';
import { changeWords, changesTold, insideWords, songChanges } from '../song-changes.mjs';
import { LEAST_S } from '../film-songs.mjs';
import { createSongEars } from '../song-ears.mjs';
import { keepSongs, songsKept, songsThere, thereLines } from '../song-there.mjs';
import { versionShotsOf } from '../version-shots.mjs';
import { USED_LIST } from '../work-folders/edit-names.mjs';
import { SENT_NOTE, listSentFilms, readFilmManifest, readProjectFormat, cutSentAt } from '../work-folders/project-format.mjs';
import { SONGS_ARE, USED_IS, readSongs, readUsed, usedTable } from '../work-folders/used-list.mjs';
import { mediaOf, onThisMac } from './close.mjs';
import { cutsFrom } from './film-here.mjs';
import { probeMedia } from './render-part.mjs';
import { REPLIES_ARE, keepReplies, repliesOf, withoutReply, withoutReplyLine } from './replies.mjs';

const MOST_NAMED = 20; const NO_FILM = 'cut0 finds no finished film of it';
const some = (list) => `${list.slice(0, MOST_NAMED).join(', ')}${list.length > MOST_NAMED ? ` and ${list.length - MOST_NAMED} more` : ''}`;
const count = (k, one) => `${k} ${one}${k === 1 ? '' : 's'}`; const num = (k) => k.toLocaleString('en-US');
const were = (k) => (k === 1 ? 'was' : 'were');
const leftOut = (wrong, of) => (wrong.length ? `${count(wrong.length, 'line')} ${of}${were(wrong.length)} left out: ${some(wrong.map((w) => `line ${w.line}, ${w.why}`))}.` : null);

// name: the cut, as it is called among those that were sent. text: the list of its pieces, or null where it has one already. songs: the
// list of its songs, or null. movie: the finished file, for a cut that has no folder there yet: when it was made says which cut is the
// newer one. replies: what became in it of what they said of the one before (replies.mjs), or null; alone, that is all that is kept.
export async function handOver(dir, { name, text = null, songs: told = null, movie = null, replies = null, store = null, project = null }) {
  const began = performance.now();
  const root = path.resolve(dir);
  const cut = String(name ?? '').trim();
  if (!cut || cut !== path.basename(cut) || cut.startsWith('.')) throw new Error('Say which cut it is, by its name: --name lake-v2.');
  const format = readProjectFormat(root, store, project); const fmt = { ...format, previews_dir: format.previews_dir ?? 'renders' }; const rate = readFilmManifest(root, fmt)?.rate ?? fmt.fps_rate ?? null;
  const sentDir = path.join(root, fmt.sent_dir ?? path.join(fmt.parts_dir ?? 'film/v1', 'sent'));
  const at = path.join(sentDir, cut); const to = path.join(at, USED_LIST);
  if (replies && text === null && told === null) return answersOf(store, project, { root, sentDir, fmt, cut, at, replies });
  const had = (() => { try { return readUsed(fs.readFileSync(to, 'utf8'), { rate }); } catch { return null; } })();
  if (text === null && !had) throw new Error(`cut0 does not know yet what ${cut} plays. Hand over the list of its pieces with its songs: --list used.tsv. ${USED_IS}`);
  const read = text === null ? { ...had, wrong: [] } : readUsed(text, { rate });
  if (!read) throw new Error(`This is no list of used pieces. ${USED_IS}`);
  if (!read.rows.length) throw new Error(`No line of the list names a piece: ${read.wrong[0]?.why ?? 'it is empty'}. ${USED_IS}`);
  const given = told === null ? null : readSongs(told, { rate });
  if (told !== null && !given?.songs.length) throw new Error(`${given ? `No line of it names a song: ${given.wrong[0]?.why ?? 'it is empty'}` : 'This is no list of songs'}. ${SONGS_ARE}`);
  // A list of pieces that says nothing of songs takes none away that were handed over before, and so with the reason of the cut.
  const before = !given && text !== null && !read.songs.length && had?.songs.length ? had : null; read.songs = given?.songs ?? (before ?? read).songs; read.sounds = given && text === null ? [] : (before ?? read).sounds; read.why ??= had?.why ?? null;
  if (fs.existsSync(at) && fs.readdirSync(at).some((f) => f !== USED_LIST && isPartTableFile(f))) throw new Error(`${cut} was made from lists of shots, and cut0 has those. It needs no list of its pieces.`);
  const file = movie ? path.resolve(movie) : resolveSentFilmMediaInRoot(root, { name: cut, dir: at }, fmt)?.path ?? null;
  if (movie && !fs.statSync(file, { throwIfNoEntry: false })?.isFile()) throw new Error(`There is no film at ${file}.`);
  const known = cutSentAt(at);
  if (!known && !file) throw new Error(`cut0 finds no film called ${cut} here. Say where it is: --file renders/${cut}.mp4.`);
  const long = known ? null : await probeMedia(file).then((p) => Number(p.format?.duration) || null, () => null);
  const answers = replies && repliesOf(replies, { store, project, long_s: noteOf(at).total_duration_s ?? long, nothing: 'Nothing was kept.' });

  // Which of them cut0 knows, by the names it goes by when it reads the list: one that no clip has, or more than one, stays in
  // it and counts for none. Of two files of one name the folder tells which it is, so that one is kept by its whole path.
  const clipOf = store && project ? (name, r) => versionShotsOf(store).clipMatch(project, name, { in: r.from, out: r.to }) : null;
  const unknown = []; const several = []; const past = []; const clips = new Set(); const shots = []; const called = new Map();
  for (const r of read.rows) {
    if (!clipOf) break;
    let hit = clipOf(r.file, r);
    if (hit.more && path.dirname(r.file) !== '.') { const whole = path.resolve(root, r.file); const one = store.db.prepare('SELECT 1 FROM asset_paths WHERE project = ? AND path = ?').get(project, whole); if (one) { r.file = whole; hit = clipOf(whole, r); } }
    const id = hit.asset ?? null;
    if (!id) { (hit.more ? several : unknown).push(r.file); continue; }
    clips.add(id); called.set(id, path.basename(r.file)); shots.push({ asset: id, src_in_s: r.from, src_out_s: r.to, film_in_s: r.at ?? null }); const long = Number(store.getAsset(id)?.duration) || null;
    if (long && r.to > long + 0.1) past.push(`${path.basename(r.file)} to ${r.to} s, of ${Math.round(long * 10) / 10} s`);
  }
  if (clipOf && !clips.size) throw new Error(`cut0 knows none of the files in the list: ${some([...new Set([...unknown, ...several])])}. Nothing was kept.`);
  // What is never to be used in this film, or only once the person was asked (keep-out.mjs).
  const out = shots.length ? keptOutInFilm(store, project, { shots }) : []; const outLine = keepOutLine(out, { name: (x) => called.get(x.ids.find((id) => called.has(id))) ?? x.clip });
  // Whether the film plays its songs from where the list says. Where it does not, what is heard is kept, and said.
  const there = !read.songs.length || !clipOf ? null : file ? await placesOf(store, project, { root, at, file, songs: read.songs }) : { rows: read.songs, other: [], more: [], not_heard: [], why: NO_FILM };
  // What of it is a sound and no song is kept as that, so that no song begins or ends with it.
  const apart = there?.rows.filter((r) => r.sound) ?? []; const listed = read.songs.length - apart.length; if (there) { read.songs = there.rows.filter((r) => !r.sound); read.sounds = [...read.sounds, ...apart]; }
  const { text: table, placed, runs_into: into, over } = usedTable(read);
  fs.mkdirSync(at, { recursive: true }); there?.keep?.();
  if (!known) {
    fs.writeFileSync(path.join(at, SENT_NOTE), `${JSON.stringify({ name: cut, ...(long ? { total_duration_s: long } : {}), ...noteOf(at), date: new Date(fs.statSync(file).mtimeMs).toISOString() }, null, 2)}\n`);
  }
  // Written beside it first, so that cut0 never reads half of it.
  const half = path.join(at, `.${USED_LIST}.new`);
  fs.writeFileSync(half, table); fs.renameSync(half, to); if (answers) keepReplies(at, answers);

  const { films } = listSentFilms(root, { ...fmt, sent_dir: path.relative(root, sentDir) });
  const later = films.slice(films.findIndex((f) => f.name === cut) + 1).map((f) => f.name);
  const names = [...new Set(unknown)]; const near = clipOf ? names.map((n) => [n, versionShotsOf(store).nearNames(project, n)]).filter(([, l]) => l.length) : []; const twice = [...new Set(several)];
  const inCut0 = store && project ? cutsFrom(store, project, root) : { in_cut0: null }; const open = openOn(store, project, films, cut);
  const played = read.songs.length && clipOf ? await songsOf(store, project, { root, cut, at, file }) : null;
  const wide = placed && clipOf && file ? await widthsOf(store, project, { root, cut, at, file, called, until: Math.max(began + WIDTHS_S * 1000, performance.now() + LEAST_WIDTHS_S * 1000) }) : null;
  const longest = [...into].sort((a, b) => b.s - a.s)[0]; const filesOf = (l) => [...new Set(l.map((s) => path.basename(s.file)))]; const noSongs = filesOf(read.sounds);
  // Of how many songs the list names, without those it does not.
  const songFiles = filesOf(read.songs.filter((s) => !there?.more.some((m) => m.at === s.at && m.file === s.file)));
  return {
    cut, list: to, pieces: read.rows.length, clips: clips.size, placed, ...(into.length ? { cross_fades: into } : {}), ...(over ? { over_others: over } : {}), unknown: names, ...(near.length ? { near: Object.fromEntries(near) } : {}), more_than_one: twice, ...(out.length ? { keep_out: out } : {}), unreadable: read.wrong, past_the_end: past,
    ...(answers ? { replies: answers } : {}), ...(open.length ? { without_reply: open } : {}), songs: listed, ...(noSongs.length ? { sounds: read.sounds.map((r) => ({ at_s: r.at, to_s: r.till, sound: path.basename(r.file) })) } : {}), ...(there?.other.length ? { songs_elsewhere: there.other.map(({ row, plays }) => ({ ...songRow(row), plays: plays.map(songRow) })) } : {}), ...(there?.more.length ? { songs_not_in_list: there.more.map(songRow) } : {}), ...(there?.not_heard.length ? { songs_not_heard: there.not_heard.map(songRow) } : {}), ...(played ? { unknown_songs: played.unknown, song_changes: played.changes, songs_checked: played.checked } : {}), ...(wide ? { widths: wide.found } : {}), ...(given?.wrong.length ? { unreadable_songs: given.wrong } : {}), later, ...inCut0,
    line: [
      `${cut} has its list: ${count(read.rows.length, 'piece')}${clipOf ? ` of ${count(clips.size, 'clip')} cut0 knows` : ''}${listed ? `, and ${count(listed, 'stretch').replace('stretchs', 'stretches')} of ${count(songFiles.length, 'song')}${before ? ', as they were handed over before' : ''}` : ''}.`,
      noSongs.length ? `${some(noSongs)}: none of the songs is heard in ${noSongs.length === 1 ? 'it, and it is' : 'them, and they are'} shorter than ${LEAST_S} s, so ${noSongs.length === 1 ? 'it counts as a sound and not as a song' : 'they count as sounds and not as songs'}.` : null,
      names.length ? `cut0 has no clip of this name in the film, so ${count(unknown.length, 'piece')} ${were(unknown.length)} not counted: ${some(names)}.` : null,
      near.length ? `Perhaps it is one of these, or the piece goes past its end; look, and name it so: ${near.slice(0, MOST_NAMED).map(([n, l]) => `${path.basename(n)}: ${l.join(' or ')}`).join('; ')}${near.length > MOST_NAMED ? ` and ${near.length - MOST_NAMED} more` : ''}.` : null,
      twice.length ? `More than one clip has this name, so ${count(several.length, 'piece')} ${were(several.length)} not counted: ${some(twice)}. Give the folder with it.` : null,
      leftOut(read.wrong, ''),
      given ? leftOut(given.wrong, 'of the songs ') : null,
      past.length ? `Past the end of its clip: ${some(past)}.` : null,
      clipOf ? null : 'cut0\'s records were not read, so whether it knows these files is not said.',
      placed ? null : 'It does not say where each piece plays in the film, so no time in the film is said of them.',
      into.length ? `${count(into.length, 'piece')} ${into.length === 1 ? 'runs' : 'run'} into the next one, over up to ${Math.round(longest.s * 10) / 10} s (at ${Math.round(longest.at_s * 10) / 10} s of the film): that is taken for a cross-fade, and cut in its middle.` : null,
      outLine, wide?.line, over ? `${count(over, 'piece')} ${over === 1 ? 'lies' : 'lie'} inside the time of another one, and ${over === 1 ? 'is' : 'are'} taken to lie over it.` : null,
      later.length ? `${later.at(-1)} was sent after it, so what is in the film is said of that one.` : `What is in the film, and what is not used yet, is said of ${cut} from now on.`,
      answers ? answeredLine(cut, answers) : null, withoutReplyLine(open, AGAIN),
      inCut0.in_cut0 === false ? `cut0 does not look in this folder for the film${inCut0.film_folder ? `, but in ${inCut0.film_folder}` : ''}, so it has not got the list yet.` : null,
    ].filter(Boolean).join('\n'),
    ...(played ? { songs_line: [...(there ? thereLines(there, { of: listed }) : []), played.line].join('\n') } : {}),
  };
}

// What is written beside a cut, or nothing.
const noteOf = (at) => { try { return JSON.parse(fs.readFileSync(path.join(at, SENT_NOTE), 'utf8')); } catch { return {}; } };
// What they said of the cut before this one and nobody replied to. films: those that were sent, the oldest first.
const openOn = (store, project, films, cut) => { const before = films[films.findIndex((f) => f.name === cut) - 1]; return store && project && before ? withoutReply(store, project, before.name) : []; };
const AGAIN = 'Give this command --replies, and no list again,'; const answeredLine = (cut, given) => `They read ${count(given.length, 'reply').replace('replys', 'replies')} of yours under their own words with ${cut} on the Film page.`;
// Replies alone, to a cut that is there: nothing else of it is read or measured again.
function answersOf(store, project, { root, sentDir, fmt, cut, at, replies }) {
  if (!cutSentAt(at)) throw new Error(`cut0 finds no cut called ${cut} here that a reply could stand beside. Hand it over first: --list used.tsv.`);
  const given = repliesOf(replies, { store, project, long_s: noteOf(at).total_duration_s ?? null, nothing: 'Nothing was kept.' }); if (!given.length) throw new Error(`There is no reply in it. ${REPLIES_ARE}`); keepReplies(at, given);
  const open = openOn(store, project, listSentFilms(root, { ...fmt, sent_dir: path.relative(root, sentDir) }).films, cut); const inCut0 = store && project ? cutsFrom(store, project, root) : { in_cut0: null };
  return { cut, replies: given, ...(open.length ? { without_reply: open } : {}), ...inCut0, line: [answeredLine(cut, given), withoutReplyLine(open, AGAIN), inCut0.in_cut0 === false ? 'cut0 does not look in this folder for the film, so they do not see it yet.' : null].filter(Boolean).join('\n') };
}

// Which seconds of its songs the film plays, by its own sound: { rows, other, more, not_heard } (song-there.mjs), with keep() where it was listened to now, and why where it could not be. A name cut0
// has no song of may be that of a file a song was cut into, so that stretch is held against all the songs of the film.
const songRow = (r) => ({ at_s: r.at, to_s: r.till, song: path.basename(r.file), song_from_s: r.from });
async function placesOf(store, project, { root, at, file, songs }) {
  const reader = createGraphDoor({ store }).reader(); const ears = createSongEars({ store }); const which = ears.songOf(project, reader); const known = ears.songs(project, reader).filter((s) => !s.page).map((s) => ({ ...s, from: store.heldOf(s.ref) ? null : s.files.find(onThisMac) ?? null }));
  const openable = known.filter((s) => s.from).map((s) => s.ref).sort(); const kept = songsKept(at, file, songs, openable); if (kept) return kept; const waves = new Map();
  const open = (s) => { if (!waves.has(s.ref)) waves.set(s.ref, (async () => ({ file: s.file ?? s.from, wave: s.from ? await waveOf(s.from) : null }))()); return waves.get(s.ref); };
  const refOf = (name) => which(name, name, { whole: true }) ?? which(name, name); const songOf = (name) => { const ref = refOf(name); const s = known.find((x) => x.ref === ref); return s ? open(s) : null; };
  const longs = new Map(); const longOf = (f) => { if (!longs.has(f)) longs.set(f, onThisMac(f) ? probeMedia(f).then((p) => Number(p.format?.duration) || null, () => null) : Promise.resolve(null)); return longs.get(f); };
  const short = async (name) => { const long = refOf(name) ? null : await longOf(path.resolve(root, name)); return long !== null && long < LEAST_S; };
  const all = async () => { const out = []; for (const s of known) if (s.seconds >= LEAST_S && !s.no_song) { const x = await open(s); if (x.wave) out.push(x); } return out; };
  try { const long = (await longOf(file)) ?? 0; const found = await songsThere(songs, { long, film: (a, b) => waveOf(file, { from: a, lasts: b - a }), songOf, all, short }); return { ...found, keep: () => keepSongs(at, file, songs, found, openable) }; }
  catch (e) { return { rows: songs, other: [], more: [], not_heard: [], why: /matches no streams/i.test(e?.stderr ?? '') ? 'the film has no sound' : 'the film or a song could not be listened to' }; }
}

// Whether each clip is as wide in the film as it was filmed. What was found is kept beside the list, for whoever asks what is wrong with the cut, and what one call has no time for
// the next one goes on with. A clip that only iCloud has is not opened, as that would fetch it.
const WIDTHS_S = 45; const LEAST_WIDTHS_S = 15;
async function widthsOf(store, project, { root, cut, at, file, called, until }) {
  let found = widthsKept(at, file);
  if (!found || found.left) {
    const tl = readSentFilmTimeline(store, project, { name: cut, root, lists: true }); const clips = mediaOf(store, project, root); const open = (id) => { const m = clips.media(id); return m && onThisMac(m.input) ? { input: m.input, hold: m.hold, still: store.getAsset(id)?.type === 'image' } : null; };
    const pieces = tl.shots.filter((s) => s.kind === 'pic' && s.asset && s.film_out_s - s.film_in_s > 0.05).map((s) => ({ at_s: s.film_in_s, to_s: s.film_out_s, asset: s.asset, in_s: s.src_in_s, out_s: s.src_out_s })); if (!pieces.length) return null;
    const key = (x) => `${x.asset} ${x.at_s} ${x.in_s}`; const had = new Map((found?.pieces ?? []).filter((x) => x.why !== LATER).map((x) => [key(x), x])); const todo = pieces.filter((x) => !had.has(key(x)));
    try { for (const x of await widthsIn(file, todo, { open, until })) had.set(key(x), x); found = keepWidths(at, file, pieces.map((x) => had.get(key(x)))); } catch (e) { return { found: null, line: `Whether each clip is as wide as it was filmed was not looked at: ${String(e?.message ?? e).split('\n')[0].slice(0, 160)}.` }; } if (!found) return null;
  }
  const { other, as_filmed: as, not_known: dim, no_file: shut, left } = found; const name = (id) => called.get(id) ?? id; const many = other.length; const are = (n) => (n === 1 ? 'is' : 'are'); const joined = (l) => (l.length > 1 ? `${l.slice(0, -1).join(', ')}, and ${l.at(-1)}` : l[0]);
  const rest = [dim && `${num(dim)} ${are(dim)} too dark, covered or changed to tell`, shut && `of ${num(shut)} cut0 has no file here that it can open`].filter(Boolean); const wait = left ? ` ${count(left, 'piece')} ${were(left)} not looked at yet: the same command again goes on with ${left === 1 ? 'it' : 'them'}.` : '';
  return { found: { as_filmed: as, not_known: dim, no_file: shut, left, other }, line: [
    many ? `${count(many, 'piece')} ${are(many)} not as wide as ${many === 1 ? 'it was' : 'they were'} filmed:` : `Held against the clips, ${joined([as ? `${count(as, 'piece')} ${are(as)} as wide as ${as === 1 ? 'it was' : 'they were'} filmed` : 'no piece could be told', ...rest])}.${wait}`,
    ...other.map((x) => `  ${clockTenths(x.at_s)} to ${clockTenths(x.to_s)}, ${name(x.asset)}: ${widthWords(x.times)}.`),
    many ? `  ${joined([as ? `${count(as, 'other')} ${are(as)} as wide as filmed` : 'No other could be told to be as wide as filmed', ...rest])}.${wait}` : null,
  ].filter(Boolean).join('\n') };
}

// What is heard where one song of it gives way to another, with the names of the files, which only the kit says. The film is listened to
// once, and what was heard is kept beside its list.
async function songsOf(store, project, { root, cut, at, file }) {
  const reader = createGraphDoor({ store }).reader(); const ears = createSongEars({ store }); const tl = readSentFilmTimeline(store, project, { name: cut, root, lists: true });
  const loud = async () => {
    if (!file) return { why: NO_FILM }; const own = path.join(at, SOUND_FILE); let heard = readSound(own, file);
    if (heard === undefined) { try { heard = await loudOf(file); } catch { return { why: 'the film could not be listened to' }; } writeSound(own, file, heard); } return heard ? { loud: heard, begins: (spans) => beginsOf(file, spans).catch(() => null) } : { why: 'the film has no sound' };
  };
  const heard = await songsOfCut(tl, reader, { project, ears, loud, name: cut, wait: true }); const all = songChanges(store, project, tl, reader, heard);
  const called = new Map([...heard.songs.map((s) => [s.ref, s.name]), ...tl.shots.filter((s) => s.asset).map((s) => [s.asset, path.basename(s.file ?? s.media)])]); const name = (id) => called.get(id) ?? id.replace(/^(?:unknown|new):/, '');
  const unknown = [...heard.waits].filter((id) => id.startsWith(STRANGE)).map(name); const aSong = (id) => id.startsWith('new:') || heard.songs.some((s) => s.ref === id); const deaf = [...heard.waits].filter((id) => !id.startsWith(STRANGE) && aSong(id)).map(name); const ofClips = [...heard.waits].filter((id) => !id.startsWith(STRANGE) && !aSong(id)).map(name); const less = all.checked === 'checked' ? null : all.checked.replace(/^(?:in part|not checked): /, '');
  return {
    unknown, changes: changesTold(all, name), checked: all.checked,
    line: [
      unknown.length ? `cut0 has no song of this name, so how it begins and ends is not known: ${some(unknown)}. Name the file of the song itself, and put it into the folder songs of the film.` : null,
      deaf.length ? `cut0 has not listened to this song yet: ${some(deaf)}. Ask for it once with cut0 kit song . --song <name>, then hand this over again.` : null,
      ofClips.length ? `The list names ${ofClips.length === 1 ? 'a clip' : `${ofClips.length} clips`} as a song: ${some(ofClips)}. Where ${ofClips.length === 1 ? 'it ends as one, and when it is at full force, is' : 'they end as one, and when they are at full force, is'} not known.` : null,
      all.changes.length ? 'Where one song gives way to another:' : 'No song gives way to another in it.',
      ...all.changes.map((c) => { const { head, lines } = changeWords(c, name); return [head, ...lines.map((l) => `  ${l}`)].join('\n'); }), ...all.inside.map(insideWords),
      less ? `Not measured: ${less}.` : null,
    ].filter(Boolean).join('\n'),
  };
}
