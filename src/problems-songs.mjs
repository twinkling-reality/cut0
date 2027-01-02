// What somebody would hear go wrong with the songs of a cut, measured from its lists and from what is known of each song (song-ears.mjs),
// for the list of what is wrong with a cut (problems-cut.mjs): a song that begins, stops or jumps in the middle of a sung line, one that
// comes in quietly right after a loud one, and one that stops where nothing of it ends. Each with its second in the cut and the nearest
// better one, and how sure where it rests on hearing a voice. None of it holds a cut up: which song, and where, is the owner's to say.
//
//   songsPlayed(tl, isSong)                                every stretch of a song in a cut: where it plays, what of the song, and how it begins and ends
//   songsHeard(tl, reader, { project, ears, loud })        the same with what is known of each song: { songs, played, known, waits }
//   songProblems(tl, heard)                                { found: [{ source: 'songs', check, at_s, says, clips }], checked }
//
// Of a film that was made outside cut0 its list says which song plays when, and mostly neither how loud nor what is faded. So nothing is said
// of it that rests on those two, and a fade is looked for in the sound of the film itself.
import path from 'node:path';
import { clockTenths as clock } from './clock.mjs';
import { isMusicRow } from './edit-table.mjs';
import { loudIn } from './film-sound.mjs';
import { markAt, marksOf } from './loudness-marks.mjs';
import { madeOutside, rowsOfPart } from './sent-films.mjs';
import { clearNear, hushedAt, levelIn } from './song-cutter.mjs';

const HEARD_DB = -30; // a song this far down is under everything else, and nobody hears where it is cut
const FADES_S = 1.2; // over so long, or a bar, a song is faded and not cut
const GAP_S = 1.5; // songs so close follow each other
const DOWN_DB = 4.5; // and so much quieter is a drop that is heard
const ENDS_S = 1; // so near to a place where the song can stop it stops there
const GONE_DB = 6; // so much quieter within two seconds, and the song itself is not, is a fade
const MOST = 12;
const r2 = (x) => Math.round(x * 100) / 100; const r1 = (x) => Math.round(x * 10) / 10;

// What a song goes by of which cut0 has no file: this, and the name its list gives it. Only the kit may say that name.
export const STRANGE = 'unknown:';
// songAt(file, media, { whole }): the song a row names by its file, where that is no clip of the film (song-ears.mjs songOf).
export function songsPlayed(tl, isSong = () => false, songAt = () => null) {
  const rows = tl.parts.flatMap((p) => rowsOfPart(p, tl).filter((r) => r.kind === 'snd' && r.rec_out > r.rec_in && r.src_out > r.src_in && r.level_db !== 'mute').flatMap((r) => {
    const asset = songAt(r.file, r.media, { whole: true }) ?? tl.clip_of(r.file, r.media) ?? songAt(r.file, r.media, { music: isMusicRow(r) }) ?? (isMusicRow(r) ? `${STRANGE}${path.basename(r.file || r.media || '')}` : null); if (!asset || !(isMusicRow(r) || isSong(asset))) return [];
    const level = Number(r.level_db) || 0; const marks = marksOf(r.keys); const from_s = p.start_s + r.rec_in / tl.fps; const to_s = p.start_s + r.rec_out / tl.fps; const [up, down] = [(Number(r.fade_in) || 0) / tl.fps, (Number(r.fade_out) || 0) / tl.fps];
    const gain = (t) => { const x = Math.min(up ? (t - from_s) / up : 1, down ? (to_s - t) / down : 1, 1); return x <= 0 ? -120 : level + markAt(marks, (t - p.start_s) * tl.fps) + 20 * Math.log10(x); };
    return [{ asset, part: p.name, row: r.row, from_s, to_s, src_in: r.src_in, src_out: r.src_out, speed: (r.src_out - r.src_in) / (to_s - from_s), pieces: [{ from_s, to_s, gain }], ...(madeOutside(p) ? { outside: true, level_known: r.level_db !== null, fades_known: up > 0 || down > 0 } : { level_known: true, fades_known: true }) }];
  })).sort((a, b) => a.from_s - b.from_s);
  // Over the end of a part, or where a row was split, the song goes on.
  const out = []; for (const x of rows) { const last = out.findLast((y) => y.asset === x.asset && Math.abs(y.to_s - x.from_s) < 0.06 && Math.abs(y.src_out - x.src_in) < 0.06); if (last) { last.to_s = x.to_s; last.src_out = x.src_out; last.pieces.push(...x.pieces); } else out.push(x); }
  const heard = []; for (const x of out) {
    const gain = (t) => (x.pieces.find((p) => t < p.to_s) ?? x.pieces.at(-1)).gain(t); const is = (t) => gain(t) >= HEARD_DB; const n = Math.ceil((x.to_s - x.from_s) / 0.05); const at = (i) => Math.min(x.to_s - 1e-4, x.from_s + 1e-4 + i * 0.05);
    let [i, j] = [0, n]; while (i < n && !is(at(i))) i++; while (j > i && !is(at(j))) j--; if (i >= j) continue; const [a, b] = [i ? at(i) : x.from_s, j < n ? at(j) : x.to_s];
    // Faded, where a while from its end it is much louder than at it.
    const slope = (t, d) => gain(Math.max(a, Math.min(b, t + d * FADES_S))) - gain(t); heard.push({ ...x, gain, heard_from_s: a, heard_to_s: b, src: (t) => x.src_in + (t - x.from_s) * x.speed, fades_in: i > 0 || slope(a + 1e-3, 0.5) >= 6, fades_out: j < n || slope(b - 1e-3, -0.5) >= 6 });
  }
  return heard;
}

// Whether a song goes down before its stretch is over though no list says so: the film gets quieter there, and the song by itself does not.
// null where one of the two was not measured there. Under other sound that is as loud no fade is heard.
function goesDown(loud, x, heard) {
  const b = x.heard_to_s; const at = (from, to) => { const [film, song] = [loudIn(loud, from, to), levelIn(heard, x.src(from), x.src(to))]; return film === null || song === null ? null : film - song; };
  const [was, is] = [at(b - 2.5, b - 1.5), at(b - 0.5, b)]; return b - x.heard_from_s <= 3 || was === null || is === null ? null : was - is >= GONE_DB;
}
// loud: how loud the film is along its length (film-sound.mjs), where that is known.
export async function songsHeard(tl, reader, { project, ears, loud = null }) {
  const songs = ears.songs(project, reader); const known = new Map(); const played = songsPlayed(tl, (id) => songs.some((s) => s.ref === id), ears.songOf(project, reader)); const waits = new Set();
  await Promise.all([...new Set(played.map((x) => x.asset))].map(async (id) => { const s = songs.find((x) => x.ref === id); const got = s ? await ears.of(project, s, reader) : null; if (got?.cutter) known.set(id, got); else waits.add(id); }));
  if (loud) for (const x of played) { const down = x.fades_known || !known.has(x.asset) ? null : goesDown(loud, x, known.get(x.asset).heard); if (down !== null) Object.assign(x, { fade_measured: true, fades_out: down }); }
  return { songs, played, known, waits };
}

// What a film says of its songs where its list names none (cut0 kit used).
export const NO_SONGS = 'not checked: the list of this film names no song. cut0 kit used . --name <cut> --songs <list> hands over which song plays from when to when';
export function songProblems(tl, { songs, played, known, waits }) {
  const found = []; if (!played.length && tl.parts.some(madeOutside)) return { found, checked: NO_SONGS };
  const partAt = (s) => tl.parts.find((p) => s >= p.start_s - 1e-6 && s < p.end_s - 1e-6)?.name ?? null; const say = (check, at_s, says, clips) => found.push({ source: 'songs', check, at_s: r2(at_s), part: partAt(Math.min(at_s, tl.duration_s - 0.01)), says, clips });
  const line = (id, t) => { const s = known.get(id); if (!s?.cutter.singing.known) return null; const c = clearNear(s.cutter, t); return c?.by_s ? { l: s.cutter.singing.lines.find((l) => t > l.from_s && t < l.to_s), to: c } : null; };
  // The nearest second at which the song could be left or come in, in the cut and in the song.
  const inCut = (x, src, near) => { const t = near + (src - x.src(near)) / x.speed; return `${t >= 0 ? `at ${clock(t)} of the cut, ` : ''}${r2(src)} s of the song`; };
  const nearest = (list, t, of) => list.map(of).filter(Number.isFinite).sort((a, b) => Math.abs(a - t) - Math.abs(b - t))[0]; const span = (l) => `${l.from_s} to ${l.to_s} s of the song`; const near = (l) => (l.sure === 'sure' ? '' : ', as far as it can be told');

  const into = new Set(); // where a song goes on inside a line after a jump out of one: both are told as one
  played.forEach((x, i) => {
    const s = known.get(x.asset); if (!s) return; const [a, b] = [x.heard_from_s, x.heard_to_s]; const [sa, sb] = [x.src(a), x.src(b)]; const next = played.slice(i + 1).find((y) => y.heard_to_s > b + 0.5) ?? null; const follows = next && next.heard_from_s - b < GAP_S ? next : null; const jumps = follows?.asset === x.asset;
    const inn = x.fades_in ? null : line(x.asset, sa); const out = x.fades_out ? null : line(x.asset, sb);
    if (inn && !into.has(x)) say('song_cut_in_line', a, `The song begins in the middle of a sung line (${span(inn.l)}${near(inn.l)}). Between lines it could begin ${inCut(x, inn.to.at_s, a)}.`, [x.asset]);
    // From one chorus into the same one later the words can go on over the jump, and a line can be long: nobody compares them here, so it is said and not claimed.
    const on = out && jumps && !follows.fades_in ? line(follows.asset, follows.src(follows.heard_from_s)) : null; const long = (l) => `${Math.round(l.to_s - l.from_s)} s`;
    if (on) { into.add(follows); say('song_cut_in_line', b, `The song jumps out of a sung line of ${long(out.l)} (${span(out.l)}${near(out.l)}) into one of ${long(on.l)} (${span(on.l)}${near(on.l)}). If both are the same words, as in a chorus that comes again, nothing is lost: cut0 did not compare them. The nearest second between lines is ${inCut(x, out.to.at_s, b)}.`, [x.asset]); } else if (out) say('song_cut_in_line', b, `The song ${jumps ? 'jumps' : x.fades_known ? 'is cut' : 'is left'} in the middle of a sung line (${span(out.l)}${near(out.l)}). The nearest second between lines is ${inCut(x, out.to.at_s, b)}.`, [x.asset]);
    if (follows && !follows.fades_in && x.level_known && follows.level_known) {
      const n = known.get(follows.asset); const t = follows.heard_from_s; const [was, is] = [levelIn(s.heard, sb - 3, sb), n && levelIn(n.heard, follows.src(t), follows.src(t) + 4)];
      if (was !== null && is !== null && n) { const down = was + x.gain(b - 1) - (is + follows.gain(t + 1)); if (down >= DOWN_DB) { const full = nearest(n.cutter.full_hits, follows.src(t), (h) => h.at_s); say('song_enters_quiet', t, `${jumps ? 'The song goes on' : 'The next song comes in'} ${r1(down)} dB quieter than what was heard right before it.${full === undefined ? ' It has no second at which the full band is known to come in.' : ` Its full band is in from ${r2(full)} s of the song, and this begins at ${r2(follows.src(t))} s.`}`, [...new Set([x.asset, follows.asset])]); } }
    }
    if (x.fades_known && !x.fades_out && !out && !jumps && !follows) { const stop = nearest(s.cutter.can_stop, sb, (y) => (Math.abs((y.last_struck_s ?? y.at_s) - sb) < Math.abs(y.at_s - sb) ? y.last_struck_s : y.at_s)); const ended = sb >= s.cutter.from_s + s.cutter.seconds - ENDS_S; if (!ended && (stop === undefined || Math.abs(stop - sb) > ENDS_S) && !hushedAt(s.heard, sb)) say('song_stops_anywhere', b, `The song stops at ${r2(sb)} s of it, where nothing of it ends, and it is not faded.${stop === undefined ? '' : ` The nearest place it can stop is ${inCut(x, stop, b)}.`}`, [x.asset]); }
  });
  found.sort((p, q) => p.at_s - q.at_s);
  const gone = [...waits].filter((id) => id.startsWith('new:') || songs.some((s) => s.ref === id)).length; const vague = [...known.values()].filter((s) => !s.cutter.singing.known).length; const strange = [...waits].filter((id) => id.startsWith(STRANGE)).length; const why = [strange ? `cut0 has no file of ${strange} of its songs, so nothing is known of ${strange === 1 ? 'it' : 'them'}` : null, gone ? `${gone} of its songs ${gone === 1 ? 'was' : 'were'} not listened to yet: ask again in half a minute` : null, vague ? `whether somebody sings in ${vague} of its songs is not known` : null].filter(Boolean);
  return { found: found.slice(0, MOST), checked: why.length ? `${gone + strange && gone + strange === new Set(played.map((x) => x.asset)).size ? 'not checked' : 'in part'}: ${why.join('; ')}` : 'checked' };
}
