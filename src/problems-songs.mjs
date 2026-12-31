// What somebody would hear go wrong with the songs of a cut, measured from its lists and from what is known of each song (song-ears.mjs),
// for the list of what is wrong with a cut (problems-cut.mjs): a song that begins, stops or jumps in the middle of a sung line, one that
// comes in quietly right after a loud one, and one that stops where nothing of it ends. Each with its second in the cut and the nearest
// better one, and how sure where it rests on hearing a voice. None of it holds a cut up: which song, and where, is the owner's to say.
//
//   songsPlayed(tl, isSong)                      every stretch of a song in a cut: where it plays, what of the song, and how it begins and ends
//   songProblems(tl, reader, { project, ears })  { found: [{ source: 'songs', check, at_s, says, clips }], checked }
import fs from 'node:fs';
import { formatClock } from './clock.mjs';
import { parseEditTableTsv } from './edit-table-parse.mjs';
import { isMusicRow } from './edit-table.mjs';
import { markAt, marksOf } from './loudness-marks.mjs';
import { clearNear, levelIn } from './song-cutter.mjs';

const HEARD_DB = -30; // a song this far down is under everything else, and nobody hears where it is cut
const FADES_S = 1.2; // over so long, or a bar, a song is faded and not cut
const GAP_S = 1.5; // songs so close follow each other
const DOWN_DB = 4.5; // and so much quieter is a drop that is heard
const ENDS_S = 1; // so near to a place where the song can stop it stops there
const MOST = 12;
const r2 = (x) => Math.round(x * 100) / 100; const r1 = (x) => Math.round(x * 10) / 10;
const clock = (s) => { const t = Math.round(s * 10) / 10; return `${formatClock(Math.floor(t + 1e-6), { hours: true, floor: true })}.${Math.round((t - Math.floor(t + 1e-6)) * 10) % 10}`; };

// songAt(file, media, { whole }): the song a row names by its file, where that is no clip of the film (song-ears.mjs songOf).
export function songsPlayed(tl, isSong = () => false, songAt = () => null) {
  const rows = tl.parts.filter((p) => p.list && fs.existsSync(p.list)).flatMap((p) => parseEditTableTsv(fs.readFileSync(p.list, 'utf8')).rows.filter((r) => r.kind === 'snd' && r.rec_out > r.rec_in && r.src_out > r.src_in && r.level_db !== 'mute').flatMap((r) => {
    const asset = songAt(r.file, r.media, { whole: true }) ?? tl.clip_of(r.file, r.media) ?? songAt(r.file, r.media, { music: isMusicRow(r) }); if (!asset || !(isMusicRow(r) || isSong(asset))) return [];
    const level = Number(r.level_db) || 0; const marks = marksOf(r.keys); const from_s = p.start_s + r.rec_in / tl.fps; const to_s = p.start_s + r.rec_out / tl.fps; const [up, down] = [(Number(r.fade_in) || 0) / tl.fps, (Number(r.fade_out) || 0) / tl.fps];
    const gain = (t) => { const x = Math.min(up ? (t - from_s) / up : 1, down ? (to_s - t) / down : 1, 1); return x <= 0 ? -120 : level + markAt(marks, (t - p.start_s) * tl.fps) + 20 * Math.log10(x); };
    return [{ asset, part: p.name, row: r.row, from_s, to_s, src_in: r.src_in, src_out: r.src_out, speed: (r.src_out - r.src_in) / (to_s - from_s), pieces: [{ from_s, to_s, gain }] }];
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

export async function songProblems(tl, reader, { project, ears }) {
  const songs = ears.songs(project, reader); const known = new Map(); const found = []; const played = songsPlayed(tl, (id) => songs.some((s) => s.ref === id), ears.songOf(project, reader)); const waits = new Set();
  await Promise.all([...new Set(played.map((x) => x.asset))].map(async (id) => { const s = songs.find((x) => x.ref === id); const got = s ? await ears.of(project, s, reader) : null; if (got?.cutter) known.set(id, got); else waits.add(id); }));
  const partAt = (s) => tl.parts.find((p) => s >= p.start_s - 1e-6 && s < p.end_s - 1e-6)?.name ?? null; const say = (check, at_s, says, clips) => found.push({ source: 'songs', check, at_s: r2(at_s), part: partAt(Math.min(at_s, tl.duration_s - 0.01)), says, clips });
  const line = (id, t) => { const s = known.get(id); if (!s?.cutter.singing.known) return null; const c = clearNear(s.cutter, t); return c?.by_s ? { l: s.cutter.singing.lines.find((l) => t > l.from_s && t < l.to_s), to: c } : null; };
  // The nearest second at which the song could be left or come in, in the cut and in the song.
  const inCut = (x, src, near) => { const t = near + (src - x.src(near)) / x.speed; return `${t >= 0 ? `at ${clock(t)} of the cut, ` : ''}${r2(src)} s of the song`; };
  const nearest = (list, t, of) => list.map(of).filter(Number.isFinite).sort((a, b) => Math.abs(a - t) - Math.abs(b - t))[0]; const span = (l) => `${l.from_s} to ${l.to_s} s of the song`; const near = (l) => (l.sure === 'sure' ? '' : ', as far as it can be told');

  played.forEach((x, i) => {
    const s = known.get(x.asset); if (!s) return; const [a, b] = [x.heard_from_s, x.heard_to_s]; const [sa, sb] = [x.src(a), x.src(b)]; const next = played.slice(i + 1).find((y) => y.heard_to_s > b + 0.5) ?? null; const follows = next && next.heard_from_s - b < GAP_S ? next : null; const jumps = follows?.asset === x.asset;
    const inn = x.fades_in ? null : line(x.asset, sa); const out = x.fades_out ? null : line(x.asset, sb);
    if (inn) say('song_cut_in_line', a, `The song begins in the middle of a sung line (${span(inn.l)}${near(inn.l)}). Between lines it could begin ${inCut(x, inn.to.at_s, a)}.`, [x.asset]);
    if (out) say('song_cut_in_line', b, `The song ${jumps ? 'jumps' : 'is cut'} in the middle of a sung line (${span(out.l)}${near(out.l)}). The nearest second between lines is ${inCut(x, out.to.at_s, b)}.`, [x.asset]);
    if (follows && !follows.fades_in) {
      const n = known.get(follows.asset); const t = follows.heard_from_s; const [was, is] = [levelIn(s.heard, sb - 3, sb), n && levelIn(n.heard, follows.src(t), follows.src(t) + 4)];
      if (was !== null && is !== null && n) { const down = was + x.gain(b - 1) - (is + follows.gain(t + 1)); if (down >= DOWN_DB) { const full = nearest(n.cutter.full_hits, follows.src(t), (h) => h.at_s); say('song_enters_quiet', t, `${jumps ? 'The song goes on' : 'The next song comes in'} ${r1(down)} dB quieter than what was heard right before it.${full === undefined ? ' It has no second at which the full band is known to come in.' : ` Its full band is in from ${r2(full)} s of the song, and this begins at ${r2(follows.src(t))} s.`}`, [...new Set([x.asset, follows.asset])]); } }
    }
    if (!x.fades_out && !out && !jumps && !follows) { const stop = nearest(s.cutter.can_stop, sb, (y) => (Math.abs((y.last_struck_s ?? y.at_s) - sb) < Math.abs(y.at_s - sb) ? y.last_struck_s : y.at_s)); const ended = sb >= s.cutter.from_s + s.cutter.seconds - ENDS_S; if (!ended && (stop === undefined || Math.abs(stop - sb) > ENDS_S)) say('song_stops_anywhere', b, `The song stops at ${r2(sb)} s of it, where nothing of it ends, and it is not faded.${stop === undefined ? '' : ` The nearest place it can stop is ${inCut(x, stop, b)}.`}`, [x.asset]); }
  });
  found.sort((p, q) => p.at_s - q.at_s);
  const gone = [...waits].filter((id) => id.startsWith('new:') || songs.some((s) => s.ref === id)).length; const vague = [...known.values()].filter((s) => !s.cutter.singing.known).length; const why = [gone ? `${gone} of its songs ${gone === 1 ? 'was' : 'were'} not listened to yet: ask again in half a minute` : null, vague ? `whether somebody sings in ${vague} of its songs is not known` : null].filter(Boolean);
  return { found: found.slice(0, MOST), checked: why.length ? `${gone && gone === new Set(played.map((x) => x.asset)).size ? 'not checked' : 'in part'}: ${why.join('; ')}` : 'checked' };
}
