// What is heard and seen at each place of a cut where one song gives way to another, or comes back after a while without it: how long no
// song plays there, how long the new one is heard before its band is in at full force, how much louder or quieter the film gets, whether
// the song before came to an end of its own, what else is heard in the gap, and which pictures stand on both sides. Each with its
// seconds, and whether something real in the gap counts the new one in (counted-in.mjs). It is measured and no fault: whether a change is good,
// a person hears.
//
//   changesIn({ played, known, loud, shots, sounds, begins })   the changes as numbers, in order of time: { changes, inside }
//                                                        inside: where the film gets clearly louder or quieter in the middle of one song
//   beforeSongs({ played, known })                       which seconds of the film have to be heard for begins: [{ first_s, from_s, to_s }]
//   changeWords(change, name)                            one of them in short sentences. name: what a song or a clip is called
//   songChanges(store, project, tl, reader, heard)       the changes of a cut for who asks, and what of them could not be measured: { changes, inside, checked }
//
// The loudness is that of the finished film (film-sound.mjs) in the last second before and in the first one after. It is never worked out
// from the files of the songs: how loud a film made outside cut0 plays them nobody says. What is not known is said to be that.
// A song is there from its first note on and until nothing of it is heard any more: many a file begins and ends with a silence of its own.
import path from 'node:path';
import { clockTenths as clock } from './clock.mjs';
import { beforeIt, countedIn, NOT_LISTENED } from './counted-in.mjs';
import { soundsAt } from './craft-said.mjs';
import { isMusicRow } from './edit-table.mjs';
import { loudIn } from './film-sound.mjs';
import { wroteOfClip } from './happenings.mjs';
import { spokenIn } from './known.mjs';
import { NO_SONGS, STRANGE } from './problems-songs.mjs';
import { madeOutside, rowsOfPart } from './sent-films.mjs';
import { hushedAt, levelIn } from './song-cutter.mjs';

const GAP_S = 0.3; // a shorter one is not heard as one, and a song that goes on so soon from another second of it only jumps
const HIT_S = 0.15; // so near to a full hit a song comes in on it
const AS_FULL_DB = 3; // and so near to how loud it is after one it is full already
const STOP_S = 0.4; const END_S = 1; const LINE_S = 1; // so near to a place where it can stop, to its own end, and so soon after a line, a song has ended there
const IN_LINE_S = 0.12; // so far from both ends of a line a second lies in the middle of it
const LONG_LINE_S = 8; // longer than that is no one line (splitLong in song-cutter.mjs): somebody sings, and no pause was heard in it
const SILENT = -50; // LUFS: what is quieter is not heard
const NO_NOTE = -50; const UNDER_DB = 30; // dB of the song itself: nothing of it is heard, or it lies so far under how it goes on that it has not begun
const LOUD_S = 0.4; // what loudness is measured over, at the least
const STEP_DB = 6; // so much louder or quieter in the middle of one song is told
const CUT_S = 0.05; const NEAR_CUT_S = 1; // a picture that changes with the first note, and one that changes near it
const HEARD_DB = -25; // a shot this far down is not heard (film-shape-read.mjs)
const SURE = 0.6; // how sure the model that listened to a clip has to be before a sound is named
const LINES = new Set(['in a line', 'nowhere']);
const r2 = (x) => Math.round(x * 100) / 100; const r1 = (x) => Math.round(x * 10) / 10;
const byEnd = (run) => run.reduce((a, b) => (b.heard_to_s > a.heard_to_s ? b : a));

// What is heard of one song in one go, also where it jumps from one second of it to another.
function runsOf(played) {
  const runs = [];
  for (const x of [...played].sort((a, b) => a.heard_from_s - b.heard_from_s)) { const of = runs.findLast((r) => r[0].asset === x.asset && x.heard_from_s - byEnd(r).heard_to_s < GAP_S); if (of) of.push(x); else runs.push([x]); }
  return runs;
}

// Where its first note is heard in the film, and its last sound. Less than one step of what was measured is none: then it is where its row begins or ends.
function firstNote(x, song) {
  const h = song?.heard; if (!h) return x.heard_from_s; const [a, b] = [x.src(x.heard_from_s), x.src(x.heard_to_s)];
  for (let i = Math.round(a / h.step); i * h.step < b - h.step; i++) { const s = i * h.step; const l = levelIn(h, s, s + h.step); if (l === null || l >= Math.max(NO_NOTE, (levelIn(h, s, s + 2) ?? l) - UNDER_DB)) return x.heard_from_s + (s - a < h.step ? 0 : s - a) / x.speed; }
  return x.heard_from_s;
}
function lastSound(x, song) {
  const h = song?.heard; if (!h) return x.heard_to_s; const [a, all] = [x.src(x.heard_from_s), x.src(x.heard_to_s)]; const b = Math.min(all, h.mix.length * h.step); if (b <= a) return x.heard_to_s;
  for (let i = Math.round(b / h.step) - 1; i * h.step > a; i--) { const s = i * h.step; const l = levelIn(h, s, s + h.step); if (l === null || l >= NO_NOTE) return all - s - h.step < h.step ? x.heard_to_s : x.heard_from_s + (s + h.step - a) / x.speed; }
  return x.heard_to_s;
}
// Every place where another song begins, or the same one after a while. A file cut0 has no song of that begins and ends while a song plays on is laid over that one, and takes
// nothing's place. { run, t: its first note, row_s: where its row begins, before: what played last, left: its last sound }.
function turnsOf(runs, known) {
  return runs.flatMap((run) => {
    const row_s = run[0].heard_from_s; const before = runs.filter((r) => r !== run && r[0].heard_from_s < row_s).map(byEnd).sort((a, b) => b.heard_to_s - a.heard_to_s)[0]; if (!before || (run[0].asset.startsWith(STRANGE) && byEnd(run).heard_to_s <= before.heard_to_s)) return [];
    return [{ run, t: firstNote(run[0], known.get(run[0].asset)), row_s, before, left: lastSound(before, known.get(before.asset)) }];
  });
}
// The beats of a song from its first note in the film on, in seconds of the film.
const beatsFrom = (x, song, t) => { const at = (b) => x.heard_from_s + (b - x.src(x.heard_from_s)) / x.speed; return (song?.map?.beats ?? []).map(at).filter((b) => b >= t - 0.2).slice(0, 24); };
export function beforeSongs({ played, known }) {
  return turnsOf(runsOf(played), known).flatMap(({ run, t, left }) => { const need = beforeIt({ beats: beatsFrom(run[0], known.get(run[0].asset), t), left_s: left, first_s: t }); return need.not ? [] : [{ first_s: t, ...need }]; });
}

// How long a song is heard until its band is in at full force: { at_s, in_s, song_s, sure } in the film, { full: the hit it is as loud as }, { later: the
// hit the film does not reach }, { none } where the song has none, or null where nobody listened to it. t: its first note.
function fullIn(run, song, t) {
  if (!song?.cutter) return null; const hits = song.cutter.full_hits; if (!hits.length) return { none: true }; const at = run[0].src(t);
  const there = (a, b) => (b <= (song.cutter.from_s + song.cutter.seconds) + 0.5 ? levelIn(song.heard, a, b) : null);
  const was = hits.findLast((h) => h.at_s < at - HIT_S); const [is, full] = was ? [there(at, at + 2), there(was.at_s, was.at_s + 4)] : []; if (was && is !== null && full !== null && is >= full - AS_FULL_DB) return { full: was.at_s };
  for (const x of run) { const h = hits.find((y) => y.at_s >= x.src(x.heard_from_s) - HIT_S && y.at_s <= x.src(x.heard_to_s)); if (h) { const s = Math.max(t, x.heard_from_s + (h.at_s - x.src(x.heard_from_s)) / x.speed); return { at_s: r2(s), in_s: r2(s - t), song_s: h.at_s, sure: h.sure }; } }
  const last = byEnd(run); const next = hits.find((h) => h.at_s > last.src(last.heard_to_s)); return next ? { later: next.at_s, left_s: r2(last.src(last.heard_to_s)) } : { none: true };
}

// How a song ends where the film leaves it at second t of it: { how: 'end' | 'stop' | 'line over' | 'in a line' | 'nowhere' | 'not known', ... }.
function endOf(song, t) {
  if (!song?.cutter) return { how: 'not known' }; const { from_s, seconds, can_stop: stops, singing: { known, lines } } = song.cutter; const own = stops.find((x) => x.why === 'its own end');
  if (t >= from_s + seconds - END_S || (own && t >= Math.min(own.at_s - END_S, (own.last_struck_s ?? own.at_s) - STOP_S))) return { how: 'end', ...(own?.last_struck_s && t < own.at_s - END_S ? { struck_s: r1(Math.max(0, t - own.last_struck_s)) } : {}) };
  const stop = stops.filter((x) => x !== own && Math.abs(x.at_s - t) <= STOP_S).sort((a, b) => Math.abs(a.at_s - t) - Math.abs(b.at_s - t))[0]; if (stop) return { how: 'stop', why: stop.why, sure: stop.sure };
  const hush = song.heard ? hushedAt(song.heard, t) : null; if (hush) return { how: 'stop', why: `it falls silent by itself ${hush.by_s} s before` };
  if (!known) return { how: 'not known' }; const line = lines.find((l) => t > l.from_s + IN_LINE_S && t < l.to_s - IN_LINE_S); if (line) return { how: 'in a line', from_s: line.from_s, to_s: line.to_s, sure: line.sure, ...(line.to_s - line.from_s > LONG_LINE_S ? { long: true } : {}) };
  const last = lines.findLast((l) => l.to_s <= t + IN_LINE_S); return last && t - last.to_s <= LINE_S ? { how: 'line over', by_s: r1(Math.max(0, t - last.to_s)), sure: last.end ?? last.sure } : { how: 'nowhere', ...(last ? { by_s: r1(t - last.to_s) } : {}) };
}

const pictureAt = (shots, t) => shots.find((s) => t >= s.film_in_s - 1e-6 && t < s.film_out_s - 1e-6) ?? null;
const placeIn = (s, t) => { if (!s) return null; const at_s = r2((s.src_in_s ?? 0) + Math.max(0, t - s.film_in_s) * ((s.speed ?? 100) / 100)); return { film_s: r2(t), shot: s.index, ...(s.asset ? { clip: s.asset, at_s } : s.file || s.media ? { strange: path.basename(s.file || s.media), at_s } : { kind: s.kind }) }; };

// played, known: the songs (problems-songs.mjs songsHeard). loud: the sound of the finished film, or null. shots: its pictures (sent-films.mjs).
// sounds(a, b): what else is heard from a to b: { words: [[from, to]], outside, unheard, clips, names }, null where no list says what plays.
// begins: where sounds begin in the film before each song (beforeSongs, counted-in.mjs beginsOf), or null.
export function changesIn({ played, known, loud = null, shots = [], sounds = () => null, begins = null }) {
  const runs = runsOf(played); const cuts = shots.map((s) => s.film_in_s); const level = (a, b) => { const l = loudIn(loud, a, b); return l === null ? null : r1(l); };
  const changes = turnsOf(runs, known).map(({ run, t, row_s, before, left: over }) => {
    const song = known.get(run[0].asset); const till = Math.min(over, byEnd(run).heard_to_s); const gap = t - over; const [left, comes] = gap >= 0 ? [over, t] : [t, till];
    const near = cuts.length ? cuts.reduce((a, b) => (Math.abs(b - t) < Math.abs(a - t) ? b : a)) - t : null; const [was, is] = [level(left - 1, left), level(comes, comes + 1)];
    return {
      at_s: r2(t), ...(t - row_s >= 0.1 ? { row_s: r2(row_s) } : {}), song: run[0].asset, after: before.asset, left_s: r2(over), gap_s: gap < 0 ? 0 : r2(gap), ...(gap < 0 ? { both_s: r2(till - t) } : {}),
      full: fullIn(run, song, t), ...(gap >= GAP_S ? { counted: countedIn({ beats: beatsFrom(run[0], song, t), left_s: over, first_s: t, begins: begins?.find((b) => b.first_s === t)?.at ?? null }) } : {}),
      loud: was === null || is === null ? null : { before: was, after: is, step_db: r1(is - was), ...(gap > LOUD_S + GAP_S ? { between: level(left, comes), just: level(Math.max(left, comes - 1), comes) } : {}) },
      ended: { ...endOf(known.get(before.asset), before.src(Math.min(before.heard_to_s, before.to_s))), song_s: r2(before.src(before.heard_to_s)), ...(before.fades_out ? { faded: before.fade_measured ? 'measured' : 'listed' } : before.fades_known ? {} : { fade: before.fade_measured ? 'not heard' : 'not known' }) },
      gap: gap >= GAP_S ? sounds(left, comes) : null, over: gap < GAP_S ? sounds(left - 1, comes + 1) : null,
      before: placeIn(pictureAt(shots, left - 0.02), left - 0.02), then: placeIn(pictureAt(shots, t + 0.02), t + 0.02), ...(near === null ? {} : { cut_s: r2(near) }),
    };
  });
  // Where one song goes on, from another second of it or in another row of the list: only a clear step is told, and where it goes on as it
  // is, only one that is not the song's own.
  const seams = [...new Map(runs.flatMap((run) => run.flatMap((x, i) => [...(i ? [{ t: x.heard_from_s, jumps: true }] : []), ...x.pieces.slice(1).map((p) => ({ t: p.from_s, x }))])).map((m) => [r2(m.t), m])).values()].sort((a, b) => a.t - b.t);
  const inside = seams.flatMap(({ t, jumps = false, x }) => {
    const [was, is] = [level(t - 1, t), level(t, t + 1)]; if (was === null || is === null || changes.some((c) => Math.abs(c.at_s - t) <= 1)) return []; const step = r1(is - was); const song = jumps ? null : known.get(x.asset)?.heard;
    const [a, b] = song ? [levelIn(song, x.src(t - 1), x.src(t)), levelIn(song, x.src(t), x.src(t + 1))] : [null, null]; const own = a === null || b === null ? null : r1(b - a); return Math.min(Math.abs(step), Math.abs(step - (own ?? 0))) < STEP_DB ? [] : [{ at_s: r2(t), step_db: step, ...(jumps ? { jumps } : { own_db: own }) }];
  });
  return { changes, inside };
}

// ---------- in words ----------

const sentence = (...parts) => { const s = parts.filter(Boolean).join(''); return `${s[0].toUpperCase()}${s.slice(1)}.`; };
const span = ([a, b]) => `${clock(a)} to ${clock(b)}`; const listed = (xs) => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs.at(-1)}`);
const than = (db, what) => (Math.abs(db) < 1 ? `about as loud as ${what}` : `${Math.abs(db)} dB ${db > 0 ? 'louder' : 'quieter'} than ${what}`);
const unsure = (x) => (['sure', undefined].includes(x?.sure) ? '' : ', as far as it can be told');
function fullWords(f) {
  if (!f) return 'How long it waits for its first full hit is not known, as cut0 has not listened to it.'; if (f.none) return 'No full hit of it is known after that.';
  if (f.full !== undefined) return `It is full from its first second, as loud as after its full hit at ${f.full} s of it.`; if (f.later !== undefined) return `Its first full hit is not reached: it comes at ${f.later} s of the song, and the film leaves it at ${f.left_s} s.`;
  return f.in_s <= HIT_S ? sentence('it comes in on a full hit', unsure(f)) : sentence(`it is heard for ${r1(f.in_s)} s before its first full hit, at ${clock(f.at_s)}`, unsure(f));
}
function loudWords(l) {
  if (!l) return null; const { before, just = null, after } = l;
  return just === null ? `It comes in ${than(l.step_db, 'the second before it')}: ${before} to ${after} LUFS.` : `It comes in ${than(r1(after - just), 'the second before it')} (${just} to ${after} LUFS) and ${than(l.step_db, 'the old song was at its end')} (${before}).`;
}
function endWords(e) {
  const fade = e.faded ? `, and ${e.faded === 'measured' ? 'the film goes down there, so it is faded out' : 'it is faded out'}` : LINES.has(e.how) && e.fade ? `. ${e.fade === 'not heard' ? 'No fade is heard there' : 'Whether it is faded there is not in the list'}` : ''; const at = `${e.song_s} s of it`;
  if (e.how === 'end') return sentence(`the old song ended by itself, at its own end${e.struck_s === undefined ? '' : `: its last chord was struck ${e.struck_s} s before`}`, fade);
  if (e.how === 'stop') return sentence(`the old song ended by itself, at a place where it can stop (${at}): ${e.why}`, unsure(e), fade);
  if (e.how === 'line over') return sentence(`the old song was left between two lines (${at}): the last one was over ${e.by_s < 0.1 ? 'just then' : `${e.by_s} s before`}`, unsure(e), fade);
  if (e.how === 'in a line') return sentence(`the old song did not end by itself: it was left ${e.long ? `while somebody sings (${at}, and no pause was heard from ${e.from_s} to ${e.to_s} s)` : `in the middle of a sung line (${at}, and the line goes from ${e.from_s} to ${e.to_s} s)`}`, unsure(e), fade);
  if (e.how === 'nowhere') return sentence(`the old song did not end by itself: it was left at ${at}, where nothing of it ends${e.by_s === undefined ? '' : ` and nobody has sung for ${e.by_s} s`}`, fade);
  return sentence(`whether the old song ended by itself is not known, as ${e.unheard ? 'cut0 has not listened to it' : 'where somebody sings in it was not measured'}`, fade);
}
// What lies between the two songs, or over their change where there is no gap. outside: what the clips have, as no list says what of it is heard.
function gapWords(c) {
  const gap = c.gap_s >= GAP_S; const s = gap ? c.gap : c.over; const level = gap ? c.loud?.between ?? null : null; if (level !== null && level <= SILENT) return 'The gap is silent.'; if (!s) return level === null ? null : `The gap is not silent: ${level} LUFS.`;
  const where = `${gap ? 'in the gap' : 'over the change'}${s.outside ? ', in the clips that are seen,' : ''}`; const said = s.words.slice(0, 3).map(span); const words = said.length ? `${where} somebody speaks: ${s.words.length > 3 ? `${said.join(', ')} and later` : listed(said)}` : null; if (!gap) return words && sentence(words);
  const names = listed(s.names); const real = level !== null ? ` It is not silent there (${level} LUFS)${names ? `, and cut0 heard ${names}` : ''}.` : names ? ` cut0 heard ${names} in ${s.clips === 1 ? 'that clip' : 'them'}.` : '';
  return `${sentence(words ?? (s.unheard ? `whether somebody speaks in the gap is not known, as nobody listened to ${s.unheard === 1 ? 'that clip' : `${s.unheard} of its clips`}` : `${where} nobody speaks`))}${real}`;
}
// Whether something real counts it in. Of the beats before it only those are told on which a sound begins.
function countWords({ counted: x, at_s, full }) {
  if (!x) return null; if (x.not) return full && /beat of the song/.test(x.not) ? sentence(`whether a real sound counts it in is not known, as ${x.not}`) : null; const last = `in the last ${r1(at_s - x.from_s)} s before it`; if (!x.of) return `No sound begins ${last}.`;
  if (!x.on.length) return x.of === 1 ? sentence(`no real sound counts it in: the one that begins ${last} does not lie on its beat`) : sentence(`no real sound counts it in: of the ${x.of} that begin ${last} none lies on its beat`);
  const beats = `${listed(x.on.map((o) => o.beats))} ${x.on.length === 1 && x.on[0].beats === 1 ? 'beat' : 'beats'} before it`; const off = Math.max(...x.on.map((o) => o.off_s)); const where = `(${listed(x.on.map((o) => clock(o.at_s)))}${off ? `, at most ${off} s off` : ', to the hundredth'})`;
  return sentence(x.of === 1 ? `one real sound begins ${last}, and it lies on its beat, run backwards: ${beats} ${where}` : `${x.on.length} of the ${x.of} real sounds that begin ${last} ${x.on.length === 1 ? 'lies' : 'lie'} on its beat, run backwards: ${beats} ${where}. By chance it would be ${x.chance < 0.75 ? 'one at most' : `about ${Math.round(x.chance)}`}`);
}
function pictureWords(c, name) {
  if (!c.before && !c.then) return null; const one = (p) => (!p ? 'nothing of the list' : p.clip || p.strange ? `${name(p.clip ?? `${STRANGE}${p.strange}`, 'clip')} at ${p.at_s} s${p.seen ? ` (${p.seen})` : ''}` : p.hidden ? 'a picture that is not shown to you' : { title: 'a title', gap: 'black' }[p.kind] ?? 'a picture cut0 does not know');
  const far = Math.abs(c.cut_s); const when = `${far} s ${c.cut_s < 0 ? 'before' : 'after'} its first note`; if (c.before?.shot !== undefined && c.before.shot === c.then?.shot) return `One picture stands over it: ${one(c.then)}. ${far <= NEAR_CUT_S ? `The nearest cut is ${when}.` : 'No cut is within a second of its first note.'}`;
  return `Before it: ${one(c.before)}. With it: ${one(c.then)}. ${far <= CUT_S ? 'The picture changes with its first note.' : far <= NEAR_CUT_S ? `The picture changes ${when}.` : 'No cut is within a second of its first note.'}`;
}
// { head, lines }: where it is, and what was measured of it. name(id, kind): what a song or a clip is called for who reads it.
export function changeWords(c, name = (id) => id) {
  const songs = c.song === c.after ? `${name(c.song)} comes back` : `${name(c.song)} after ${name(c.after)}`;
  const gap = c.both_s ? `Both songs are heard for ${r1(c.both_s)} s, ${span([c.at_s, c.at_s + c.both_s])}.` : c.gap_s < GAP_S ? 'No gap: it begins as the old song ends.' : `No song plays for ${r1(c.gap_s)} s before it, ${span([c.left_s, c.at_s])}.`;
  const own = c.row_s === undefined ? '' : ` That is its first note: its row begins ${r1(c.at_s - c.row_s)} s earlier, where the song itself is silent.`;
  const beside = c.beside ? ` Beside the songs ${listed(c.beside.map((x) => `${name(`${STRANGE}${x.name}`, 'sound')} (${span([x.from_s, x.to_s])})`))} ${c.beside.length === 1 ? 'is' : 'are'} heard.` : '';
  return { head: `${clock(c.at_s)}, ${songs}`, lines: [`${gap}${own}${beside}`, loudWords(c.loud), fullWords(c.full), endWords(c.ended), gapWords(c), countWords(c), pictureWords(c, name)].filter(Boolean) };
}
const gets = (db) => `${Math.abs(db)} dB ${db > 0 ? 'louder' : 'quieter'}`;
export const insideWords = (x) => `${clock(x.at_s)}: inside one song${x.jumps ? ', where it jumps to another second of it,' : ''} the film gets ${gets(x.step_db)}.${x.jumps ? '' : x.own_db === null ? ' Whether the song itself does is not known.' : Math.abs(x.own_db) < 1 ? ' The song itself does not.' : ` The song itself gets ${gets(x.own_db)}.`}`;

// ---------- of a cut ----------

// What else than a song is heard from a to b of the film, from its lists and from what is known of its clips.
function soundsOf(store, project, tl, reader, isSong) {
  const spoken = spokenIn(store, project, reader);
  const rows = tl.parts.flatMap((p) => rowsOfPart(p, tl).filter((r) => ['pic', 'snd'].includes(r.kind) && !isMusicRow(r) && r.rec_out > r.rec_in && r.src_out > r.src_in && r.level_db !== 'mute' && !(r.level_db < HEARD_DB)).flatMap((r) => {
    const asset = tl.clip_of(r.file, r.media); if (r.kind === 'snd' && (asset ? isSong(asset) : madeOutside(p))) return []; const from = p.start_s + r.rec_in / tl.fps; const to = p.start_s + r.rec_out / tl.fps;
    return [{ asset: asset && reader.shown({ asset, in_s: r.src_in, out_s: r.src_out }) ? asset : null, from, to, src_in: r.src_in, rate: (r.src_out - r.src_in) / (to - from), outside: madeOutside(p) }];
  }));
  return (a, b) => {
    const here = rows.filter((x) => Math.min(b, x.to) - Math.max(a, x.from) > 0.05); const words = []; const names = new Map(); const unheard = new Set();
    for (const x of here) {
      const [from, to] = [Math.max(a, x.from), Math.min(b, x.to)]; const src = (t) => x.src_in + (t - x.from) * x.rate; const film = (s) => x.from + (s - x.src_in) / x.rate; const own = x.asset ? spoken(x.asset) : null; if (!own || own.unclear) unheard.add(x.asset ?? x);
      for (const [p, q] of own?.at ?? []) if (Math.min(q, src(to)) - Math.max(p, src(from)) > 0.1) words.push([r2(film(Math.max(p, src(from)))), r2(film(Math.min(q, src(to))))]);
      if (x.asset) for (const n of soundsAt(store, project, x.asset, src(from), src(to), { sure: SURE })) names.set(n, (names.get(n) ?? 0) + to - from);
    }
    const said = words.sort((x, y) => x[0] - y[0]).reduce((all, [p, q]) => { const last = all.at(-1); if (last && p - last[1] < 0.3) last[1] = Math.max(last[1], q); else all.push([p, q]); return all; }, []);
    return { words: said, outside: here.some((x) => x.outside), clips: here.length, unheard: unheard.size, names: [...names].sort((x, y) => y[1] - x[1]).slice(0, 3).map(([n]) => n) };
  };
}

// The sounds a film made outside plays beside its songs, of which cut0 has no clip: a last chord that rings on, or steps that were made.
const besideSongs = (tl) => tl.parts.filter(madeOutside).flatMap((p) => rowsOfPart(p, tl).filter((r) => r.kind === 'snd' && !isMusicRow(r) && r.rec_out > r.rec_in && !tl.clip_of(r.file, r.media)).map((r) => ({ name: path.basename(r.file || r.media || ''), from_s: r2(p.start_s + r.rec_in / tl.fps), to_s: r2(p.start_s + r.rec_out / tl.fps) })));

// heard: its songs (problems-songs.mjs songsHeard), with loud, the sound of the film, or why, where that is not known.
export function songChanges(store, project, tl, reader, { songs, played, known, waits, loud = null, why = null, begins = null }) {
  if (!played.length) return { changes: [], inside: [], checked: tl.parts.some(madeOutside) ? NO_SONGS : 'checked' };
  const ids = new Set(songs.map((s) => s.ref)); const { changes, inside } = changesIn({ played, known, loud, begins, shots: tl.shots, sounds: soundsOf(store, project, tl, reader, (id) => ids.has(id)) }); if (!changes.length) return { changes, inside, checked: 'checked' };
  const seen = wroteOfClip(store, project, reader); const others = besideSongs(tl);
  for (const c of changes) {
    const [a, b] = [Math.min(c.left_s, c.at_s), Math.max(c.left_s, c.at_s)]; const beside = others.filter((x) => x.to_s > a + CUT_S && x.from_s < b + GAP_S); if (beside.length) c.beside = beside;
    if (waits.has(c.after)) c.ended.unheard = true;
    for (const k of ['before', 'then']) { const p = c[k]; if (!p?.clip) continue; if (!reader.shown({ asset: p.clip, in_s: p.at_s, out_s: p.at_s })) { c[k] = { hidden: true, film_s: p.film_s }; continue; } const what = seen(p.clip, p.at_s, p.at_s + 0.1)?.what; if (what) p.seen = what.length > 90 ? `${what.slice(0, 87).trimEnd()}...` : what.replace(/\.$/, ''); }
  }
  const at = [...new Set(changes.flatMap((c) => [c.song, c.after]))].filter((id) => waits.has(id)); const strange = at.filter((id) => id.startsWith(STRANGE)).length; const gone = at.length - strange; const quiet = changes.filter((c) => !c.loud).length; const deaf = changes.filter((c) => c.gap?.unheard && !c.gap.words.length).length; const count = changes.filter((c) => c.counted?.not === NOT_LISTENED).length;
  const less = [quiet ? `how loud the film is ${quiet === changes.length ? '' : `at ${quiet} of them `}was not measured${why ? `, as ${why}` : ''}` : null, strange ? `cut0 has no file of ${strange} of these songs` : null, gone ? `cut0 has not listened to ${gone} of these songs` : null, deaf ? `whether somebody speaks in the gap is not known at ${deaf} of them` : null, count ? `whether a real sound counts the song in was not measured at ${count} of them, as the film was not listened to there` : null].filter(Boolean);
  return { changes, inside, checked: less.length ? `in part: ${less.join('; ')}` : 'checked' };
}
// The same as an agent reads it: the numbers, and one text that says them. A song or a clip cut0 has no file of is not named.
const byId = (id, kind = 'song') => (id.startsWith(STRANGE) ? `a ${kind} cut0 has no file of` : id.startsWith('new:') ? 'a song cut0 is still reading in' : id); const idOf = (id) => (/^(?:unknown|new):/.test(id) ? 'not known' : id);
const ENDED = { end: 'its own end', stop: 'a stop it has', 'line over': 'between two lines', 'in a line': 'in a sung line', nowhere: 'where nothing ends', 'not known': 'not known' };
export function changesTold({ changes, inside }, name = byId) {
  const one = (c) => {
    const { head, lines } = changeWords(c, name); const { just = null, after = null, step_db = null } = c.loud ?? {};
    return {
      at_s: c.at_s, song: idOf(c.song), after: idOf(c.after), no_song_s: c.gap_s, ...(c.both_s ? { both_s: c.both_s } : {}), full_hit_in_s: c.full?.full !== undefined ? 0 : c.full?.in_s ?? 'not known',
      louder_than_old_song_db: step_db ?? 'not measured', ...(just === null ? {} : { louder_than_gap_db: r1(after - just) }), old_song_left: `${ENDED[c.ended.how]}${c.ended.faded ? ', faded' : ''}`, ...(c.counted?.on ? { real_sounds_on_its_beat: { of: c.counted.of, beats_before: c.counted.on.map((o) => o.beats) } } : {}), says: `${head}. ${lines.join(' ')}`,
    };
  };
  return [...changes.map(one), ...inside.map((x) => ({ at_s: x.at_s, inside_one_song: true, louder_by_db: x.step_db, says: insideWords(x) }))].sort((a, b) => a.at_s - b.at_s);
}
