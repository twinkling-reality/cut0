// `cut0 kit lay`: a story in words, one line for each shot (lay-read.mjs), becomes the lists of the film. The agent says which
// clip or which sentence of it, on what it lands, why it is there and what must be heard; the frames are worked out here, from
// what was measured when the footage was read in. Its answer says what could not be had and what was chosen where nothing was
// said, each with the reason. It picks no clip: a line with ? holds a place open, and stands in `open` of the answer with what is around it.
//
// What comes out is the list every other command reads. Lines may be said again, one by one ("V5: 4-7", "drop V8"): what is not
// named stays as it is, frame for frame, also where somebody changed the list by hand (lay-change.mjs).
import path from 'node:path';
import { Said } from '../cli-said.mjs';
import { parseRate } from '../frame-rate.mjs';
import { SPEECH_ASK } from '../speech-switch.mjs';
import { keysOf, lookOf, r4 } from './lay-rows.mjs';
import { toldTo } from '../before-laid.mjs';
import { keepOutLine } from '../keep-out.mjs';
import { keeps, knowledge, namesOf, unheard } from './lay-know.mjs';
import { filesAt, filesIn, songsBeside } from './files-in.mjs';
import { rateOfClips } from './init.mjs';
import { listText, listsOf, makeFilm, openLists, writeLists } from './lay-lists.mjs';
import { numbersOf } from '../clip-numbers.mjs';
import { CHANGE_IS, LINE_IS, WISH_IS, nameKey, readStory, tellLine, tellSong } from './lay-read.mjs';
import { withTheirStory, wholeStoryOf } from './lay-story.mjs';
import { BESIDE_S, OVER_DB, clock, layStretch, overKept, sayOn, songMarks } from './lay-shots.mjs';
import { levelOf } from './lay-rows.mjs';
import { likelyHeard } from './song-cut.mjs';
import { SHORT } from './pace.mjs';

const NOT_A_PART = /^(?:film|pieces|liked|rejected|inside)$/i;
const FADE_OUT_S = 2.5; // how long a song that goes on takes to go out at the end of its stretch
const MOST_TOLD = 60; const EDGE = 2;
const s1 = (x) => String(Math.round(x * 10) / 10); const s2 = (x) => String(Math.round(x * 100) / 100); const plural = (n, one) => `${n} ${one}${n === 1 ? '' : 's'}`;

// What is noted on the way: not: what could not be had; also: what is good to know of a shot; chose: what nobody said.
export function notes() {
  const could_not = []; const chose = []; const at = (x) => (x.line ? { shot: x, line: x.line.n } : { line: x.n, text: x.text });
  return { could_not, chose, open: [], not: (x, text) => could_not.push({ ...at(x), text }), also: (x, text) => could_not.push({ ...at(x), text, only: true }), choose: (text) => { if (!chose.includes(text)) chose.push(text); } };
}

// Nothing is written while a line is not understood: every one that is not is named at once.
export function refuse(problems) {
  const change = problems.some((p) => p.change);
  throw new Said(`${problems.length === 1 ? 'One line was' : `${problems.length} lines were`} not understood, so nothing was laid.\n${problems.map((p) => `  line ${p.line}: ${p.text}`).join('\n')}\n${LINE_IS}${change ? `\n${CHANGE_IS}\n${WISH_IS}` : ''}`);
}

export const NOT_MADE = ' Nothing is made yet: cut0 kit preview makes it.';

// ---------- rows ----------

// The rows of one part out of what was laid: { rows, frames }. ids: gives a shot its name in the list.
export function rowsOf(part, { shots, voices, songs, fps, film, note, tail = 0, by_id = false }) {
  const own = shots.filter((s) => s.part === part); const begins = own[0]?.from ?? 0; const ends = (own.at(-1)?.to ?? begins) + tail; const rows = []; const at = (f) => Math.max(0, Math.min(ends, f) - begins);
  // The dissolve out of a shot, as long as nothing the person keeps to themselves shows in it. Two shots that both stay are left as they are.
  const over = (s, trans) => {
    const next = shots[shots.indexOf(s) + 1]; const n = Number(/^dissolve:(\d+)$/.exec(trans ?? '')?.[1] ?? 0); if (!n || !next || (s.row && next.row && !s.changed && !next.changed)) return trans; const { frames, by } = overKept(s, next, n, fps); if (!by) return trans;
    note.not(s, `it ${frames ? `goes over into ${next.id} in ${frames} pictures and not ${n}` : `cuts to ${next.id} and does not dissolve`}, as ${keeps(by)}`); return frames ? `dissolve:${frames}` : 'cut';
  };
  own.forEach((s) => {
    if (s.row) { rows.push({ ...s.row, rec_in: at(s.from), rec_out: at(s.to), ...(s.row.trans_out ? { trans_out: over(s, s.row.trans_out) } : {}) }); return; }
    // Black has a row too, so that it can be named and something put in its place.
    if (s.line.kind !== 'shot') { rows.push({ kind: 'gap', row: s.id, rec_in: at(s.from), rec_out: at(s.to), lane: 0, note: s.line.why }); return; }
    const a = s.line.asks; const c = s.clip; const look = s.look ? { row: s.look, off: [], chose: null } : lookOf(c, [s.src_in, s.src_out], a, film); look.off.forEach((t) => note.also(s, t)); if (look.chose) note.choose(`${s.id}: ${look.chose}`);
    const [f, into] = [(x) => Math.max(1, Math.round(x * fps)), a.into];
    const trans = !into ? 'cut' : into.kind === 'fade' ? `fade:${into.frames ?? f(into.s ?? 1.5)}` : `dissolve:${into.frames ?? f(into.s ?? (into.beats ? into.beats * (s.beat_s ?? 0.5) : 0.5))}`;
    rows.push({ kind: 'pic', row: s.id, media: c.media, file: by_id ? null : c.file, src_in: r4(s.src_in), src_out: r4(s.src_out), rec_in: at(s.from), rec_out: at(s.to), lane: 0, level_db: s.level ? s.level.db : 'mute', ...(s.level ? { fade_in: EDGE, fade_out: EDGE } : {}), ...look.row, ...(s.had?.channels ? { channels: s.had.channels } : {}), ...((s.speed ?? a.speed ?? 100) !== 100 ? { speed: s.speed ?? a.speed } : {}), trans_out: over(s, trans), role: 'video', note: s.line.why });
  });
  // A voice too, where it begins under the last shot of the part before or runs on into the next one: each part has its own stretch of it.
  const [first, last] = [shots[0]?.from ?? 0, Math.max(ends, shots.at(-1)?.to ?? 0)];
  for (const v of voices) {
    const [a, b] = [Math.max(v.from, begins), Math.min(v.to, ends)]; const mine = v.shot.part === part; if (b - a < (mine ? 1 : 2)) continue;
    if (v.row && !v.pieces && mine && (a === v.from || begins === first) && (b === v.to || ends === last)) { rows.push({ ...v.row, rec_in: at(v.from), rec_out: at(v.to) }); continue; }
    const early = first - v.from; const late = v.to - last; if (mine && (early > 1 || late > 1)) note.not(v.line ?? v.shot, `the film ${early > 1 ? 'begins' : 'ends'} ${s2((early > 1 ? early : late) / fps)} s ${early > 1 ? 'after' : 'before'} its voice does, so that much of it is not heard`);
    rows.push({ ...(v.row ?? { kind: 'snd', row: v.id, media: v.clip.media, file: by_id ? null : v.clip.file, lane: 1, level_db: v.db, role: 'dialogue', note: `heard with ${v.shot.id}`, ...(v.shot.had?.channels && v.clip === v.shot.clip ? { channels: v.shot.had.channels } : {}) }), src_in: r4(v.src_in + (a - v.from) / fps), src_out: r4(v.src_out - (v.to - b) / fps), rec_in: a - begins, rec_out: b - begins, fade_in: a === v.from ? v.row?.fade_in ?? v.fade_in : '', fade_out: b === v.to ? v.last?.fade_out ?? v.row?.fade_out ?? v.fade_out : '' });
  }
  // The song goes on from part to part without a seam: every part has its own stretch of it. In lists that count their rows from 1 in every part, one
  // that reaches into another part finds its name taken there, and has a free one in that part.
  const again = []; const nameOf = (m) => { const has = (id) => rows.some((r) => String(r.row).toLowerCase() === String(id).toLowerCase()); if (!has(m.id)) return m.id; let n = 1; while (has(`M${n}`) || songs.some((x) => x !== m && x.id === `M${n}`)) n++; again.push([`M${n}`, m]); return `M${n}`; };
  for (const m of songs) {
    const [a, b] = [Math.max(m.from, begins), Math.min(m.to, ends)]; if (b <= a) continue;
    rows.push({ kind: 'snd', row: nameOf(m), media: m.song.media, file: by_id ? null : m.song.file, src_in: r4(m.src_in + (a - m.from) / fps), src_out: r4(m.src_in + (b - m.from) / fps), rec_in: a - begins, rec_out: b - begins, lane: -1, level_db: m.level_db || '', keys: keysOf(m.marks, fps, [a, b], begins), fade_in: a === m.from ? m.fade_in : '', fade_out: b === m.to ? m.fade_out : '', role: 'music', note: m.note ?? '' });
  }
  return { rows, frames: ends - begins, again };
}

// The rows of the song under one stretch: one for each piece of it that is played, with a hair of one over the other where it is cut.
export function songsOf(laid, { fps, note, id = 'M' }) {
  const { spans, song, asks, from, to } = laid; if (!song) return [];
  const own = laid.shots.filter((s) => s.level); const marks = songMarks({ voices: laid.voices, own, spans, level_db: asks.level_db ?? 0, over_db: asks.over_db ?? null, fps }); const out = [];
  spans.forEach((s, i) => {
    // One goes into the other over the picture before the join, never after it: a join stands just before something is struck. And none is from before the song begins.
    const seam = (t) => Math.floor(t * fps + 1e-6); const a = Math.max(from, i ? seam(s.at) - 1 : Math.round(s.at * fps), Math.ceil((s.at - s.from) * fps - 1e-6));
    const next = spans[i + 1]; const b = Math.min(to, next ? seam(next.at) : Math.round((s.at + s.to - s.from) * fps)); if (b <= a) return;
    const last = !next; const over = last && song.ends_s - (s.from + (b - a) / fps) > 0.4; const fade = last ? asks.fade_s ?? (over ? laid.way?.fade_s ?? Math.min(FADE_OUT_S, (b - a) / fps / 4) : 0) : 1 / fps;
    // Said to end with it, and no way was found that does.
    if (last && over && asks.own_end && laid.way?.fade_s === undefined) { const [big, begins] = [asks.big_s !== undefined, asks.from_s !== undefined]; note.not({ n: laid.line?.n ?? 1, text: laid.line?.text }, `the film does not end with the song, which goes on after it and goes out over the last ${s1(fade)} s: ${big || begins ? `over on its own last chord and ${big ? 'big' : 'begun'} where it was said can not both be had of it at this length. Leave out ${big ? '"big at"' : '"from"'} to have it end there, or "ends with the song"` : 'no way to join it was found that ends there'}`); }
    else if (last && over && asks.fade_s === undefined && laid.way?.fade_s === undefined) note.choose(`the song goes on after the film, so it goes out over the last ${s1(fade)} s. "ends with the song" on its line has it end on its own last chord`);
    if (last && !over && b < to - fps * 0.6) note.not({ n: laid.line?.n ?? 1, text: laid.line?.text }, `the song is over ${s1((to - b) / fps)} s before the pictures are`);
    out.push({ id: `${id}${i ? String.fromCharCode(97 + i) : ''}`, song, from: a, to: b, src_in: s.from + (a / fps - s.at), level_db: asks.level_db ?? 0, marks, fade_in: s.from > 0.1 && !i ? EDGE : i ? 1 : 0, fade_out: Math.round(fade * fps), note: i ? 'the same song, from a later place in it' : '' });
  });
  // Where it is not joined it is played as it is, also over what the person keeps back of it.
  if (Array.isArray(song.hold) && out.some((m) => song.hold.some(([a, b]) => m.src_in < b - 0.001 && m.src_in + (m.to - m.from) / fps > a + 0.001))) note.not({ n: laid.line?.n ?? 1, text: laid.line?.text }, `${keeps(song)}, and the film plays over that: say "from" with a second after that, or make it shorter`);
  return out;
}

// ---------- the whole story ----------

// A story that says the film, or whole parts of it, from the beginning. ids: names that shots have already, by their line; had: what stood in the row of each, by its line too.
export async function layNew({ lines, parts, know, lists, note, title = null, ids = null, had = null }) {
  const problems = []; const said = Object.assign({}, ...lines.filter((l) => l.kind === 'film').map((l) => l.asks));
  const got = (l) => { const x = l.kind === 'song' ? know.song(l.clip) : know.clip(l.clip); if (x.problem) problems.push({ line: l.n, text: x.problem }); return x.song ?? x.clip ?? null; };
  // A heading with no shot under it is the name of the whole, and no part.
  const named = parts.filter((p) => lines.some((l) => l.part === p && l.kind !== 'film' && l.kind !== 'song')); parts.filter((p) => !named.includes(p)).forEach((p) => note.choose(`no shot stands under "${p}", so it is no part`));
  // The parts, in order: those of the story, among those the film has and the story does not speak of.
  const has = lists.parts.filter((p) => p.list.rows.length); if (!named.length && has.length > 1) problems.push({ line: lines[0]?.n ?? 1, text: `The film has ${has.map((p) => p.name).join(', ')}. Say which part these shots are of, with a line like "# ${has[0].name}" over them.` });
  const only = named.length ? null : has[0]?.name ?? 'Story'; const mine = named.length ? named : [only];
  for (const p of mine) if (NOT_A_PART.test(p)) problems.push({ line: 1, text: `A part cannot be called ${p}: the list of the film has that name.` });
  const same = (a, b) => a.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '') === b.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
  const order = has.map((p) => ({ name: p.name, kept: !mine.some((m) => same(m, p.name)), was: p })); mine.forEach((m, i) => { if (order.some((p) => same(p.name, m))) return; const before = i ? order.findIndex((p) => same(p.name, mine[i - 1])) + 1 : order.findIndex((p) => mine.some((x) => same(x, p.name))); order.splice(before < 0 ? order.length : before, 0, { name: m, kept: false, was: null }); });
  const nameOf = (p) => order.find((x) => same(x.name, p ?? only ?? mine[0]))?.name;
  // Stretches: the shots under one song, as long as no part that stays lies between them.
  const stretches = []; let song = { line: null, clip: null, asks: {} }; let open = null; const lost = lines.filter((l) => l.kind === 'shot' || l.kind === 'hear' || l.kind === 'gap' || l.kind === 'fits');
  if (named.length && lost[0]?.part === null) problems.push({ line: lost[0].n, text: 'It stands before the first heading, so it is in no part.' });
  for (const l of lines) {
    if (l.kind === 'film') continue;
    if (l.kind === 'song') { song = { line: l, clip: l.clip === null ? null : got(l), asks: l.asks }; open = null; continue; }
    const part = nameOf(l.part); const e = { line: { ...l, part }, clip: l.clip ? got(l) : null };
    if (open && part !== open.last && order.findIndex((p) => p.name === part) !== order.findIndex((p) => p.name === open.last) + 1) open = null;
    if (!open) { open = { song: song.clip, asks: song.asks, line: song.line, entries: [], first: part }; stretches.push(open); } open.entries.push(e); open.last = part;
  }
  if (!lost.length) problems.push({ line: 1, text: 'It names no shot.' });
  if (problems.length) refuse(problems);
  // The film they are for.
  const clips = stretches.flatMap((s) => s.entries.map((e) => e.clip)).filter(Boolean); const rate = lists.film ? { rate: lists.rate, fps: lists.fps } : parseRate(said.fps ?? rateOfClips(clips));
  if (lists.film && said.fps && Math.abs(parseRate(said.fps).fps - lists.fps) > 0.001) note.not({ n: lines.find((l) => l.asks.fps).n }, `the film is made at ${lists.rate} pictures a second, and stays so`);
  if (!lists.film) note.choose([said.fps ? null : `${rate.rate} pictures a second, as most of its clips have`, said.width ? null : 'the film is wide, 1920 by 1080: "film upright" makes it upright'].filter(Boolean).join('; '));
  const film = { width: said.width ?? lists.width ?? 1920, height: said.height ?? lists.height ?? 1080 }; const { fps } = rate;
  let at = 0; const laid = []; const starts = new Map(); const queue = [...stretches];
  for (const p of order) {
    if (p.kept) { starts.set(p.name, at); at += Math.max(0, ...p.was.list.rows.map((r) => r.rec_out ?? 0)); continue; }
    while (queue[0]?.first === p.name) {
      const s = queue.shift(); const long = s.asks.long_s ?? (stretches.length === 1 && !order.some((x) => x.kept) ? said.long_s : null) ?? null;
      const made = await layStretch({ entries: s.entries, song: s.song, asks: s.asks, long, fps, offset: at, shared: know.shared, ask: SPEECH_ASK, note, said: s.line }); if (made.problems.length) { problems.push(...made.problems); continue; }
      laid.push({ ...made, line: s.line, long }); at = made.to;
    }
  }
  if (problems.length) refuse(problems);
  // Their names, their own sound, and the song under them.
  const count = {}; const nth = (k) => { count[k] = (count[k] ?? 0) + 1; return `${k}${count[k]}`; };
  for (const l of laid) {
    l.shots.forEach((s) => { s.id = ids?.get(s.line.n) ?? nth('V'); const old = had?.get(s.line.n); if (old && s.clip && (old.row.media ?? old.row.file) === (old.row.media ? s.clip.media : s.clip.file)) Object.assign(s, { had: old.row, look: old.look }); s.beat_s = l.song?.beat_s ?? null; const a = s.line.asks; const heard = s.line.kind === 'shot' && s.clip.heard && !s.voice && (a.hear === true || (a.hear !== false && !l.song)); if (heard) s.level = levelOf(s.clip, s.src_in, s.src_out, a.hear_db ?? (a.hear ? null : 0)); });
    l.voices.forEach((v) => { v.id = nth('A'); }); l.music = songsOf(l, { fps, note, id: nth('M') });
  }
  const out = order.map((p) => {
    if (p.kept) return { name: p.name, text: null, frames: Math.max(0, ...p.was.list.rows.map((r) => r.rec_out ?? 0)), kept: true };
    const shots = laid.flatMap((l) => l.shots); const { rows, frames } = rowsOf(p.name, { shots, voices: laid.flatMap((l) => l.voices), songs: laid.flatMap((l) => l.music), fps, film, note, by_id: know.by_id });
    // A song that was not listened to yet is not written down as laid: the same story said again is laid anew then, on its beats.
    const own = shots.filter((s) => s.part === p.name); const heads = laid.filter((l) => l.line && !l.song?.unheard && l.shots[0].part === p.name).map((l) => ({ kind: 'song', at: l.shots[0].id, text: l.line.text.replace(/^(?:song|music)\s*[:,]?\s+/i, '') })); const heads0 = lines.filter((l) => l.kind === 'film' && p === order.find((x) => !x.kept)).map((l) => ({ kind: 'film', at: null, text: l.text.replace(/^film\s*[:,]?\s+/i, '') }));
    // Every part says it, as one alone may be handed in to be changed.
    if (!heads0.some((h) => /fps|pictures/i.test(h.text))) heads0.unshift({ kind: 'film', at: null, text: `${rate.rate} fps, ${film.width}x${film.height}` });
    const text = new Map(own.map((s) => [s.id, s.line.text])); for (const l of laid) for (const x of soundsSaid(l, p.name)) text.set(...x);
    return { name: p.name, text: listText(rows, { heads: [...heads0, ...heads], said: text }), frames, rows };
  });
  return { laid, parts: out, rate, film, title: said.title ?? title, frames: out.reduce((n, p) => n + p.frames, 0) };
}

// What is said of the sounds in a list: of a voice its words, and of the song that its marks are worked out.
export const soundsSaid = (l, part) => [...l.voices.filter((v) => v.shot.part === part).map((v) => [v.id, voiceSaid(v)]), ...l.music.map((m) => [m.id, SONG_SAID])];
export const SONG_SAID = 'the song, down under what is heard';
export const voiceSaid = (v) => `${v.line ? `${v.line.text.split('|')[0].trim()} | ` : ''}words from ${r4(v.src_in + (v.said[0] - v.from) / v.fps)} to ${r4(v.src_in + (v.said[1] - v.from) / v.fps)} s with ${v.shot.id}${v.over_db === null ? '' : `, ${v.over_db} dB over`}`;

// ---------- the answer ----------

const srcOf = (s) => (!s.clip ? 'black' : `${s.clip.name} ${s2(s.src_in)} to ${s2(s.src_out)}`);
function chosen(laid, note, fps) {
  for (const l of laid) {
    const w = l.way; const of = l.song?.name; if (!l.song) { if (l.shots.some((s) => s.level)) note.choose('no song was named, so the shots keep their own sound'); continue; }
    if (l.song.unheard) note.not({ n: l.line.n }, `cut0 has not listened to ${of} yet, so nothing here lies on its beats${l.asks.big_s === undefined && !l.shots.some((s) => s.line?.asks?.land?.on.place === 'big') ? '' : ' or by where it gets big'}. Lay the same story again in a minute`);
    else if (l.asks.big_s !== undefined) {
      const big = l.song.places.big[0]; const s = big === undefined ? null : l.spans.map((x) => (big >= x.from - 0.01 && big <= x.to + 0.01 ? x.at + big - x.from : null)).find((x) => x !== null) ?? null; const at = { n: l.line.n };
      if (big === undefined) note.not(at, `cut0 finds no place where ${of} gets big, so it is not laid by one: "from 12 s" says where in it to begin`);
      else if (s === null || Math.abs(s - l.asks.big_s) > 0.1) note.not(at, `${of} gets big ${s === null ? 'after the film is over' : `at ${clock(s)}`} and not at ${clock(l.asks.big_s)}${l.asks.from_s === undefined ? '' : `, as it comes in at ${s1(l.asks.from_s)} s of it: leave one of the two out`}`);
      if (w?.late) note.choose(`${of} comes in ${s1(w.late)} s after the pictures begin, as it gets big sooner than the story asks`);
    }
    if (l.asks.from_s === undefined && l.asks.big_s === undefined) { const big = l.shots.find((s) => s.lands?.on.place === 'big'); note.choose(`${of} comes in at ${s1(l.spans[0].from)} s of it${big ? `, so that it gets big at ${clock(big.lands.film_s)}, in ${big.id}` : l.spans[0].from < 0.1 || w.own_start ? ', its beginning' : ''}`); }
    if (l.song.guessed && l.asks.cuts === 'bar') note.choose(`which beats of ${of} begin a bar is not known: they are counted from where its parts begin. Listen to a few cuts`);
    if (w.joins) note.choose(`${of} goes ${w.joins.map((j) => `${j.in_s < j.out_s ? 'back ' : ''}from ${s1(j.out_s)} to ${s1(j.in_s)} s of it at ${clock(l.from / fps + j.at)}`).join(', and ')}, ${w.heard === undefined ? `a whole number of bars, so that it ends on its own end. ${l.song.joined?.slow ? 'This Mac was too busy to find where its music comes again: lay it again later, or listen to that place' : `${l.song.joined?.unheard ? `${l.song.joined.unheard}, so where its music comes again is not known, and this` : 'Its music comes again nowhere that gives all that was said, so this'} may well be heard: listen to that place, or leave out ${l.asks.big_s !== undefined ? '"big at"' : l.asks.from_s !== undefined ? '"from"' : 'the length'} or "ends with the song"`}` : `where the same music comes again, so that it ends on its own end: ${likelyHeard(w.heard)}`}`);
    if (l.voices.length && l.asks.over_db === undefined && l.voices.some((v) => v.over_db === null)) note.choose(`voices stand ${OVER_DB} dB over the song, which goes down under them: "voices 12 dB" on its line, or "12 dB over" on a shot`);
    const up = l.voices.filter((v) => v.raised); if (up.length) note.choose(`quiet voices are raised: ${up.map((v) => `${v.shot.id} by ${s1(v.db)} dB`).join(', ')}`);
    if (l.shots.some((s) => s.clip?.heard && !s.voice && !s.level && s.line.asks.hear === undefined)) note.choose('under the song the shots are without their own sound: "hear" on a line brings it in');
    const free = l.shots.filter((s) => s.line.kind === 'shot' && !s.long && !s.voice && !(s.line.asks.from_s !== undefined && s.line.asks.to_s !== undefined) && !s.line.asks.long); if (free.length) note.choose(`how long ${free.length === l.shots.length ? 'every shot' : free.length > 6 ? `${free.length} shots` : free.map((s) => s.id).join(', ')} ${free.length === 1 || free.length === l.shots.length ? 'stands' : 'stand'}: an even share of the time`);
  }
}
// Shots whose clip has all the seconds that were said of them, and which are shorter all the same: more was said than there is time for,
// up to the shot that lands somewhere or to the end. Said once for all of them, with how much is too much. Gives those it was said of.
function tightIn(laid, short, is, note) {
  const done = new Set(); const fits = new Set(short.filter((s) => is(s) < s.long && s.item?.max >= s.long - 0.02));
  for (const l of laid) {
    const lands = l.shots.map((s) => !!s.lands && !s.misses);
    for (let a = 0, b; a < l.shots.length; a = b) {
      b = a + 1; while (b < l.shots.length && !lands[b]) b++;
      const run = l.shots.slice(a, b); const said = run.filter((s) => fits.has(s)); if (!said.length) continue; const { fps } = l.shots[0]; const goal = l.shots[b];
      const over = run.reduce((n, s) => n + (s.long ? Math.max(0, s.long - is(s)) : 0), 0);
      for (const s of said) { done.add(s); note.not(s, `shorter than was said, as from ${clock(run[0].from / fps)} to ${clock(run.at(-1).to / fps)}${goal ? `, where ${goal.id} lands on ${sayOn(goal.lands.on)},` : ''} there are ${s1(over)} s too few for all that was said. Take a shot out there, or say less of one`); }
    }
  }
  return done;
}
function choseSeconds(laid, note) {
  // A beat is the reason only where there are beats, and one is near.
  const is = (s) => (s.to - s.from) / s.fps; const other = laid.flatMap((l) => l.shots).filter((s) => s.long && s.fps && Math.abs(is(s) - s.long) > 0.12); const beat = other.filter((s) => s.beat_s && Math.abs(is(s) - s.long) <= s.beat_s * 1.1);
  const tight = tightIn(laid, other.filter((s) => !beat.includes(s) && !s.whole), is, note);
  for (const s of other) if (!beat.includes(s) && !s.whole && !tight.has(s)) note.not(s, `it is ${s2(is(s))} s long and not ${s2(s.long)}, as ${s.voice && is(s) > s.long ? 'what is heard with it lasts that long: name fewer words, or "silent"' : is(s) < s.long ? 'its clip has no more there' : 'the time it stands in is that long'}`);
  if (beat.length) note.choose(`a length that was said went to the nearest beat: ${beat.slice(0, 12).map((s) => `${s.id} ${s2((s.to - s.from) / s.fps)} s for ${s2(s.long)}`).join(', ')}${beat.length > 12 ? ` and ${beat.length - 12} more` : ''}`);
  for (const s of laid.flatMap((l) => l.shots)) {
    if (!s.voice || s.long || s.changed === false || s.src_in === undefined) continue; const [a, b] = [s.voice.in - (s.voice.lead ?? 0) - s.src_in, s.src_out - s.voice.out - (s.voice.tail ?? 0)]; if (Math.max(a, b) <= BESIDE_S) continue;
    note.not(s, `it is seen for ${[a > 0.3 && `${s1(a)} s before`, b > 0.3 && `${s1(b)} s after`].filter(Boolean).join(' and ')} what is heard of it: say how long it is, or put another shot there`);
  }
  // Shots in a row that play more than was named of their clips: what was named was too little for the time there is.
  for (const l of laid) l.shots.forEach((s, i) => {
    if (!s.past || l.shots[i - 1]?.past) return; const run = []; for (let k = i; l.shots[k]?.past; k++) run.push(l.shots[k]); const more = run.reduce((n, x) => n + x.past, 0); if (more < 0.2) return;
    note.not(s, `${run.length > 1 ? `it and ${run.slice(1).map((x) => x.id).join(', ')} play` : 'it plays'} ${s1(more)} s more than the seconds that were named, which are too few for the time from ${clock(s.from / l.shots[0].fps)} to ${clock(run.at(-1).to / l.shots[0].fps)}`);
  });
  const own = laid.flatMap((l) => l.shots).filter((s) => s.chosen); if (own.length) note.choose(`which seconds of the clip, as only the clip was named: ${own.slice(0, 12).map((s) => s.id).join(', ')}${own.length > 12 ? ` and ${own.length - 12} more` : ''}`);
}
// How many of the cuts are on a beat and on a bar of the song, to a picture and a half.
function onBeats(laid, fps) {
  let [cuts, beats, bars] = [0, 0, 0];
  for (const l of laid) {
    const at = (what) => l.spans.flatMap((s) => (s.song?.[what] ?? []).filter((t) => t >= s.from - 0.02 && t <= s.to + 0.02).map((t) => (s.at + t - s.from) * fps)); const [b, m] = [at('beats'), at('bars')]; if (!b.length) continue;
    for (const s of l.shots.slice(1)) { cuts++; if (b.some((x) => Math.abs(x - s.from) <= 1.5)) beats++; if (m.some((x) => Math.abs(x - s.from) <= 1.5)) bars++; } }
  return { cuts, beats, ...(laid.some((l) => l.song?.guessed) ? {} : { bars }) };
}
const lineOf = (s, fps, begins) => { const v = s.heard ?? []; return `${s.id}  ${clock((s.from - begins) / fps + begins / fps)}  ${s2((s.to - s.from) / fps)} s  ${srcOf(s)}${s.lands && !s.misses ? `  ${s.line.asks.land.at_s === undefined ? '' : `${s2(s.line.asks.land.at_s)} `}on ${sayOn(s.lands.on)}` : ''}${v.length ? `  heard ${v.map((x) => `${clock(x.from / fps)} to ${clock(x.to / fps)}`).join(', ')}` : ''}`; };

// What is heard though it was not measured yet: no level could be worked out for it, and no song goes down under it.
function unmeasured(shots, note) {
  const of = new Set(shots.flatMap((s) => [...(s.level ? [s.clip] : []), ...(s.heard ?? []).map((v) => v.clip)]).filter((c) => c?.unmeasured).map((c) => c.name)); if (!of.size) return;
  const some = [...of]; note.choose(`the sound of ${some.slice(0, 4).join(', ')}${some.length > 4 ? ` and ${some.length - 4} more` : ''} is not measured yet, so it is as loud as it was recorded and no song goes down under it. Lay the story again when it is`);
}

export function answer({ laid, parts, rate, note, asks, kept, only = null, more = null, before = [], small = false }) {
  const fps = rate.fps; const shots = laid.flatMap((l) => l.shots); for (const l of laid) for (const v of l.voices) (v.shot.heard ??= []).push(v); if (!small) chosen(laid, note, fps); choseSeconds(laid, note); unmeasured(only ? shots.filter(only) : shots, note);
  const long = parts.reduce((n, p) => n + p.frames, 0) / fps; const b = onBeats(laid, fps); const could = note.could_not; const name = (x) => (!x.shot?.id ? `line ${x.line}` : small || !x.line ? x.shot.id : `${x.shot.id} (line ${x.line})`); const told = only ? shots.filter(only) : shots;
  // Where the story leaves a shot open: { row, after, before, seconds, wanted }, for whoever picks. Nothing is picked here.
  for (const l of laid) l.shots.forEach((s, i) => { if (s.line?.kind === 'fits') note.open.push({ line: s.line, row: s.id, after: l.shots[i - 1]?.id, before: l.shots[i + 1]?.id, seconds: r4((s.to - s.from) / fps) }); });
  const open = note.open.map(({ line, ...x }) => ({ line: line.n, ...x, ...(line.why ? { wanted: line.why } : {}) })); const sayOpen = (x) => (x.row ? `  ${x.row} (line ${x.line}): ${s2(x.seconds)} s of black${x.wanted ? `, for ${x.wanted}` : ''}. Name its clip: "${x.row}: IMG_1234, 3-9"` : `  ${x.instead_of ? `in place of ${x.instead_of}` : x.after ? `after ${x.after}` : `before ${x.before}`}${x.wanted ? `, for ${x.wanted}` : ''}`);
  const lines = [
    ...(asks ? [asks] : []), ...(note.read?.length ? [['Taken to mean:', ...note.read.map((t) => `  ${t}`)].join('\n')] : []), ...before,
    `Laid: ${clock(long)}, ${plural(shots.length, 'shot')}${parts.length > 1 ? ` in ${plural(parts.length, 'part')}` : ''}${b.cuts ? `, ${b.beats} of ${plural(b.cuts, 'cut')} on a beat${b.bars === undefined ? '' : ` and ${b.bars} of them on a bar`}` : ''}.${NOT_MADE}`,
    could.length ? ['Could not, or look at it:', ...[...Map.groupBy(could, (x) => x.text)].map(([text, of]) => `  ${of.map(name).join(', ')}: ${text}`)].join('\n') : /^All \d+ shots stay/.test(before[0]) ? 'Nothing new was said in it. What it said last time could not be had still stands.' : 'Everything that was said could be had.',
    note.chose.filter(Boolean).length ? ['Chosen, as nothing was said:', ...note.chose.filter(Boolean).map((t) => `  ${t}`)].join('\n') : null,
    ...(open.length ? [['Left open, as cut0 picks no clip here:', ...open.map(sayOpen)].join('\n')] : []),
    ...(kept.length ? [`What stood there before is in no cut, so it is kept: ${kept.map((k) => (k.over ? `copy ${k.file} over ${k.over}` : `cut0 kit next --use "${k.part}=${k.name}"`)).join(', ')} puts it back.`] : []),
  ].filter(Boolean);
  if (told.length <= MOST_TOLD) { let part = null; for (const s of told) { if (parts.length > 1 && s.part !== part) lines.push(`${s.part}`); part = s.part; lines.push(lineOf(s, fps, 0)); } if (more) lines.push(more); } else lines.push(`Its ${told.length} shots are in the lists, by part.`);
  return {
    seconds: Math.round(long * 1000) / 1000, fps: rate.rate, shots: shots.map((s) => ({ part: s.part, row: s.id, line: s.line?.n ?? null, from_s: r4(s.from / fps), to_s: r4(s.to / fps), ...(s.clip ? { clip: s.clip.file, src_in: r4(s.src_in), src_out: r4(s.src_out) } : {}), ...(s.lands ? { lands_s: r4(s.lands.film_s) } : {}) })),
    ...(only ? { changed: shots.filter((s) => only(s) && s.clip).map((s) => ({ part: s.part, row: s.id })) } : {}), ...(b.cuts ? { cuts: b } : {}), ...(open.length ? { open } : {}), could_not: could.map((x) => ({ line: x.line, ...(x.shot?.id ? { part: x.shot.part, row: x.shot.id } : {}), text: x.text })), chose: note.chose.filter(Boolean), kept, line: lines.join('\n'),
  };
}

// What a story makes of the lists that are there, with nothing written: { made, answer(kept) }.
async function laidOut(know, lists, text, project, short = async () => false) {
  if (!know.files.length) throw new Said(know.reading ? `cut0 is still reading the folder, and has none of its clips yet. ${await short() ? `Now ${SHORT}.` : 'Ask again in a few seconds.'}` : `None of the clips of ${project} lies in ${know.root}. The folder is the one that was read in.`);
  // What is said of a cut that is there, as somebody says it who has seen it, is worked out first (lay-wishes.mjs).
  const note = notes(); const { wishesIn } = await import('./lay-wishes.mjs'); const wide = wishesIn(text, { lists, know, note }); const story = readStory(wide?.text ?? text, know.names); if (wide) { story.problems.push(...wide.problems); story.lines = wide.lines(story.lines); } const change = !!wide || story.lines.some((l) => l.id !== undefined);
  if (story.problems.length) refuse(story.problems.map((p) => ({ ...p, change })));
  if (!story.lines.length && !wide) throw new Said(`There is no story in it. ${LINE_IS}`);
  // Where no file is named, what is written down of a line names none either.
  if (know.by_id) for (const l of story.lines) if (l.clip) { l.clip = names1(know, l.clip); if (l.id === undefined) l.text = l.kind === 'song' ? `song ${tellSong(l.clip, l.asks)}` : tellLine(l); }
  const { layAgain } = await import('./lay-change.mjs'); const again = wide ? await (await import('./lay-wide.mjs')).layWide({ wide, story, lists, know, note }) : await layAgain({ story, lists, know, note }); const made = again ?? await layNew({ lines: story.lines, parts: story.parts, know, lists, note });
  // A clip in which somebody asks to be left out, with the shots it is in: of a change, only where it is in what is new.
  const used = new Map(); for (const x of made.laid.flatMap((l) => [...l.shots, ...l.voices.map((v) => ({ id: v.shot.id, clip: v.clip, changed: v.changed || v.shot.changed }))])) if (x.clip?.media && (!again || x.changed)) used.set(x.clip.media, new Set([...used.get(x.clip.media) ?? [], x.id]));
  const asks = know.asksOut(know.files.filter((f) => used.has(f.asset.id)).map((f) => ({ media: f.clip.media, file: [know.by_id ? null : f.clip.file, ...used.get(f.asset.id)].filter(Boolean).join(', ') })));
  // What is only to be used once the person was asked, or never and stands in it since before (keep-out.mjs).
  const fps = made.rate.fps; const mine = (x) => x.clip?.media && (!again || x.changed); const shut = know.keptOut(made.laid.flatMap((l) => l.shots).filter(mine).map((s) => ({ asset: s.clip.media, src_in_s: s.src_in, src_out_s: s.src_out, film_in_s: s.from / s.fps, index: s.id, part: s.part })), made.laid.flatMap((l) => l.voices).filter((v) => v.clip?.media && (!again || v.changed || v.shot.changed)).map((v) => ({ asset: v.clip.media, in_s: v.src_in, at_s: v.from / fps, end_s: v.to / fps })));
  const told = againstIt(made, know);
  return {
    made, again: !!again, note, lines: story.lines, wishes: wide?.film ?? [],
    answer: (kept = []) => {
      const base = { ...answer({ ...made, note, asks: [shut.length ? keepOutLine(shut, { name: (x) => (know.by_id ? x.clip : path.basename(know.files.find((f) => x.ids.includes(f.asset.id))?.clip.file ?? x.clip)) }) : null, asks.line].filter(Boolean).join('\n') || null, kept }), ...(shut.length ? { keep_out: shut } : {}) };
      // A whole film is laid: what they liked and turned down at such places before, where an agent wrote down why.
      const judged = again ? [] : know.judged(); if (judged.length) base.line = `${base.line}\nWhat they liked and turned down before, by its place in the film. It holds nothing up: look at yours against it.\n${judged.join('\n')}`;
      return leaning(told ? { ...base, ...(told.unlooked ? { unlooked: told.unlooked } : {}), before: told.before, line: `${base.line}\n${told.line}` } : base, made, know, !!again);
    },
  };
}
// What stands against the cut before it is made (before-laid.mjs): of every shot that will be in it, also those that stay as they were.
function againstIt(made, know) {
  const shots = made.laid.flatMap((l) => l.shots).filter((s) => s.clip?.media).map((s) => ({ asset: s.clip.media, in_s: s.src_in, out_s: s.src_out, at_s: s.from / s.fps, why: s.row ? s.row.note : s.line?.why, name: s.id, ...(made.parts.length > 1 ? { part: s.part } : {}) }));
  const songs = [...new Map(made.laid.flatMap((l) => l.music ?? []).filter((m) => m.song?.media).map((m) => [m.song.media, { asset: m.song.media, name: know.by_id ? null : m.song.name ?? null, at_s: m.from / made.rate.fps }])).values()];
  const heard = made.laid.flatMap((l) => l.voices).filter((v) => v.clip?.media).map((v) => ({ asset: v.clip.media, in_s: v.src_in, at_s: v.from / made.rate.fps, end_s: v.to / made.rate.fps }));
  return toldTo(know.before(shots, songs, { heard }), { files: !know.by_id, nameOf: (id) => (know.by_id ? id : know.clip(id).clip?.name ?? id), how: 'Say why after "|" in the line of each ("V5: | she heard the bark")' });
}
// The shots that are as the person asked not to have them, again and again over the cuts (learned.mjs). It is no fault, and nothing is laid by it.
function leaning(out, made, know, again) {
  const shots = made.laid.flatMap((l) => l.shots).filter((s) => s.clip?.media); const fresh = new Set(shots.filter((s) => !again || s.changed));
  const told = know.leans(shots.map((s) => ({ clip: s.clip.media, in_s: s.src_in, out_s: s.src_out, long: (s.to - s.from) / s.fps, name: s.id, part: s.part, fresh: fresh.has(s) })));
  return told.length ? { ...out, leans: told, line: `${out.line}\nShorter or longer than the person asked for before, which is no fault and yours to judge:\n${told.map((x) => `  ${x.text}`).join('\n')}` } : out;
}

const names1 = (know, name) => { const hit = know.names.get(nameKey(name)); return hit?.length === 1 ? hit[0].clip.media : name; };

// The cuts go on the beats of the song, and cut0 listens to one within seconds of finding it. So a song that is on its way is
// waited for: whoever lays a story right after the folder was turned on would else have to lay it, and make the cut, twice.
// Only where cut0 is at work on the footage: where it is not on, or waits for the Mac to have room, no song comes of waiting.
// One it is listening to now is waited for longer: on a Mac new to cut0 the program that listens is made first, which takes half a
// minute, and three on a full one. How long is counted from this command on, as a shell of an agent stops after two minutes and the cut
// is still to be made. One it has been at for many minutes comes to no end soon.
const SONG_MS = 30000; const AT_WORK_MS = 60000; const HEARS_MS = 75000; const STUCK_MS = 5 * 60000;
const atWork = (store, project) => !!store.db.prepare("SELECT 1 FROM main.jobs WHERE project = ? AND (started > ? OR ended > ?) LIMIT 1").get(project, ...Array(2).fill(new Date(Date.now() - AT_WORK_MS).toISOString()));
// Or a step of it is just over and the next is about to begin.
const hearsNow = (store, project, media) => { const ago = (ms) => new Date(Date.now() - ms).toISOString(); return !!store.db.prepare("SELECT 1 FROM main.jobs WHERE project = ? AND ref = ? AND kind IN ('sound', 'music') AND ((status = 'running' AND started > ?) OR ended > ?) LIMIT 1").get(project, media, ago(STUCK_MS), ago(5000)); };
async function songsHeard(store, project, names, text, ms) {
  const songs = readStory(text, names).lines.filter((l) => l.kind === 'song' && l.clip).flatMap((l) => names.get(nameKey(l.clip)) ?? []).map((f) => f.asset.id); const end = Date.now() + ms; const last = Date.now() + (ms ? HEARS_MS : 0);
  for (;;) {
    const left = songs.filter((id) => unheard(store, project, id)); if (!left.length) return;
    if (!(Date.now() < end && atWork(store, project)) && !(Date.now() < last && left.some((id) => hearsNow(store, project, id)))) return;
    await new Promise((r) => { setTimeout(r, 500); });
  }
}

// The command: the lists of the film in this folder. text: the story, or lines of it said again.
export async function layStory(store, project, dir, text, { songMs = SONG_MS, short } = {}) {
  const files = filesIn(store, project, dir); await songsHeard(store, project, new Map([...namesOf([...files.files, ...songsBeside(store, project, files.root)]), ...[...numbersOf(store, project, files.files)].map(([n, f]) => [n, [f]])]), text, songMs);
  const know = knowledge(store, project, files); let lists = openLists(know.root, { store, project }); const left = wholeStoryOf(text) ? lists.parts.filter((p) => p.list.rows.length) : []; const { made, again, note, lines, wishes, answer: said } = await laidOut(know, left.length ? { ...lists, parts: [] } : lists, text, project, short); made.parts = withTheirStory(made.parts, text);
  if (again) { const last = lists.film?.lastSent ?? null; if (last) { const { whysSaid, withWhys } = await import('./lay-why.mjs'); made.parts = withWhys(made.parts, whysSaid({ lines, wishes, made, fps: lists.fps, last }), { was: lists.parts, last }); } }
  if (!lists.film) lists = makeFilm(know.root, { store, project, title: made.title ?? path.basename(know.root), fps: made.rate.rate, parts: made.parts.map((p) => p.name), width: made.film.width, height: made.film.height });
  if (!lists.film) throw new Said('film/v1/FILM.tsv is there, and no part of the film can be read in it. Put it right or take it away, then lay again. Nothing was laid.');
  const kept = writeLists(lists, made.parts, { keep: again ? made.by_hand : null }); if (made.parts.some((p) => p.pieces_gone)) note.choose('a ready-made piece stood in for shots that are others now, so it is left out');
  const gone = left.filter((p) => !made.parts.some((x) => x.name === p.name)); if (gone.length) note.choose(`the film is the story now, so ${gone.map((p) => p.name).join(', ')} ${gone.length === 1 ? 'is' : 'are'} not in it any more. ${gone.length === 1 ? 'Its list stays' : 'Their lists stay'} beside the others`);
  return said(kept);
}

// The tool: lists are given and given back as text, no file is written and none is named, and none is read but the sound of a song that has to be joined. lists: [{ part, text }] in the order of the film.
export async function layTold({ store, project, root, reader, story, lists = [], fps = null }) {
  const know = knowledge(store, project, { root, ...filesAt(store, project, root) }, { reader, by_id: true }); const { made, answer: said } = await laidOut(know, listsOf(lists, fps), story, project); const { shots: _, line, ...out } = said();
  return { made, know, ...out, lists: made.parts.map((p) => ({ part: p.name, frames: p.frames, ...(p.text === null ? { as_it_was: true } : { text: p.text }) })), line: line.replace(NOT_MADE, '') };
}
