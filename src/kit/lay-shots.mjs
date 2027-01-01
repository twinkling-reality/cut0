// The shots of a story laid out in the film, for `cut0 kit lay`: each line with its clip becomes something with a length, the
// plan (lay-plan.mjs) says where the cuts lie, and out of that come the frames of every shot, of every voice and of the
// song. Everything that could not be had, or was chosen where nothing was said, is written down on the way.
import { damageShort } from '../damaged.mjs';
import { overlaps, spansOutside } from '../holds.mjs';
import { clearOfWords, loudOver, wordsAt } from './lay-know.mjs';
import { planStretch, filmAt, sourceFor } from './lay-plan.mjs';
import { levelOf, lookOf, duckUnder } from './lay-rows.mjs';

const LEAST_S = 0.5; // of a shot nobody gave a length to
const SEEN_S = 1; // of one whose words are partly under the shots beside it
const OVER_DB = 10; // how far a voice stands over the song where nobody said it
const AFTER_CUT_S = 0.3; // a voice from elsewhere begins so long after the cut it comes with
const s1 = (x) => String(Math.round(x * 10) / 10); const s2 = (x) => String(Math.round(x * 100) / 100);
export const clock = (s) => { const t = Math.round(Math.max(0, s) * 10); return `${Math.floor(t / 600)}:${String(Math.floor((t % 600) / 10)).padStart(2, '0')}.${t % 10}`; };

// ---------- what a line needs of its clip ----------

// The seconds of a clip that the person does not keep back, a frame away from those they do.
const freeIn = (clip) => (Array.isArray(clip.hold) && clip.hold.length ? spansOutside([[0, clip.seconds]], clip.hold.map(([a, b]) => [a - 0.042, b + 0.042])) : [[0, clip.seconds]]);
const mostIn = (spans, a, b) => spans.reduce((best, x) => { const n = Math.min(b, x[1]) - Math.max(a, x[0]); return best && best.n >= n ? best : { x, n }; }, null);
// Why nothing of it, or not these seconds of it, may be in a shot: the person keeps that to themselves, or it is never to be used in this film (lay-know.mjs).
export const keeps = (clip) => {
  const of = (x) => (x === true ? clip.name : `${x.map(([a, b]) => `${s1(a)} to ${s1(b)} s`).join(' and ')} of ${clip.name}`); const is = (x) => x !== true && x.length > 1 ? 'are' : 'is';
  return [clip.held && `the person keeps ${of(clip.held)} to themselves`, clip.never && clip.held !== true && `${of(clip.never)} ${is(clip.never)} never to be used in this film`].filter(Boolean).join(', and ');
};
// The same as a sentence of its own: the name of a file stays as it is written.
export const keepsSaid = (clip) => keeps(clip).replace(/^the person/, 'The person');
// Nothing of what is kept back is in a shot, whatever its length asks for: it is taken from beside that, and where there is too little of it, slower.
export function keptOut(s, note) {
  const { clip } = s; if (!Array.isArray(clip?.hold) || !clip.hold.some(([a, b]) => s.src_in < b - 0.001 && s.src_out > a + 0.001)) return;
  const need = s.src_out - s.src_in; const [a, b] = mostIn(freeIn(clip), s.src_in, s.src_out)?.x ?? [0, 0]; const was = s.src_in; const has = b - a;
  s.src_in = Math.max(a, Math.min(s.src_in, b - need)); s.src_out = Math.min(b, s.src_in + need); if (need > has + 0.002) { s.speed = Math.round(((s.line.asks.speed ?? 100) * has * 1e4) / need) / 1e4; note.not(s, `${keeps(clip)}, and only ${s2(has)} s lie beside that, so they are played slower, at ${Math.round(s.speed)}%`); }
  if (s.lands && s.line.asks.land.at_s !== undefined && Math.abs(s.src_in - was) > 0.06) { s.lands = null; note.not(s, `it does not land ${sayOn(s.line.asks.land.on)}, as what is before it is kept back`); }
}

// A dissolve goes on into both clips, half of it after the first shot's last second and half before the next one's first. How many
// pictures of it show nothing of what is kept back there, and none where that is too short to be seen as one: { frames, by }, by being the clip it is
// shorter for.
export function overKept(s, next, frames, fps) {
  const room = (x, ahead) => {
    const hold = Array.isArray(x.clip?.hold) ? x.clip.hold : []; const per = (x.speed ?? x.row?.speed ?? x.line?.asks?.speed ?? 100) / 100 / fps;
    const near = ahead ? Math.min(Infinity, ...hold.map(([a]) => a - x.src_out).filter((n) => n > -0.1)) : Math.min(Infinity, ...hold.map(([, b]) => x.src_in - b).filter((n) => n > -0.1)); return near === Infinity ? Infinity : Math.max(0, Math.floor((near - 0.02) / per));
  };
  const [after, before] = [2 * room(s, true) + 1, 2 * room(next, false)]; const most = Math.min(frames, after, before); return most === frames ? { frames, by: null } : { frames: most < fps / 5 ? 0 : most, by: after < before ? s.clip : next.clip };
}

// The seconds of a clip a shot may play: within one shot of it, and nothing of what the person keeps back. { lo, hi, note }.
export function roomOf(clip, { from_s = null, to_s = null, anchor = null }) {
  const edge = 1 / (clip.rate > 0 ? clip.rate : 25); const end = clip.type === 'image' ? 3600 : Math.max(edge, clip.seconds - 0.2 * edge); const hold = Array.isArray(clip.hold) ? clip.hold : [];
  const free = spansOutside([[0, end]], hold); const near = (list, t) => list.find(([a, b]) => t >= a - 0.02 && t <= b + 0.02) ?? null; const over = ([a, b], [c, d]) => Math.max(0, Math.min(b, d) - Math.max(a, c));
  const want = from_s !== null && to_s !== null ? [from_s, Math.min(to_s, end)] : null; let note = null;
  if (from_s !== null && from_s >= end) return { problem: `${clip.name} is ${s1(clip.seconds)} s long, so it has no second ${s1(from_s)}.` };
  if (want && to_s > clip.seconds + 0.1) note = `${clip.name} ends at ${s1(clip.seconds)} s`;
  if (anchor !== null && anchor > end) return { problem: `${clip.name} is ${s1(clip.seconds)} s long, so it has no second ${s1(anchor)}.` };
  let open = free;
  if (hold.length) {
    const at = want ? [...free].sort((x, y) => over(y, want) - over(x, want))[0] : anchor === null ? null : near(free, anchor);
    if ((want && (!at || over(at, want) < 0.2)) || (anchor !== null && !at)) return { kept: keepsSaid(clip) };
    if (at) { open = [at]; if (want && over(at, want) < want[1] - want[0] - 0.02) note = `${keeps(clip)}, so that was left out`; }
  }
  const cuts = clip.limits.map(([a, b]) => [a - edge, b + edge]); const shots = open.flatMap((o) => spansOutside([o], cuts)).filter(([a, b]) => b - a > 2 * edge);
  let room = null;
  if (want) {
    const by = shots.map((x) => ({ x, n: over(x, want) })).sort((a, b) => b.n - a.n); const [first, second] = by;
    // A few frames of another shot at an end are taken off; one that has much on both sides of a cut is meant so.
    if (first && second?.n > 0.8) note = `${clip.name} changes to another shot at ${s1(shots.find(([, b]) => b > want[0])[1])} s, within what was asked`;
    else if (first) { room = [Math.max(first.x[0], want[0]), Math.min(first.x[1], want[1])]; if (second?.n > 0.02) note = `${clip.name} changes to another shot at ${s1(first.x[0] > want[0] ? first.x[0] : first.x[1])} s, so it stays on one side of that`; }
    room ??= want;
    return { lo: room[0], hi: room[1], note, all: first && first.n >= room[1] - room[0] - 0.02 ? first.x : (near(open, want[0]) ?? [0, end]) };
  }
  // From one second on, or up to one: the shot of the clip that has it, or the next one where hardly any of that is left.
  const side = anchor !== null || (from_s === null && to_s === null) ? null : from_s !== null ? shots.find(([, b]) => b > from_s + LEAST_S) : shots.findLast(([a]) => a < to_s - LEAST_S);
  if (side && from_s !== null && side[0] > from_s + 0.3 && hold.some(([a, b]) => from_s >= a - 0.02 && from_s < b)) note = `${keeps(clip)}, so it begins after that`;
  room = side ? side : anchor === null ? [...shots].sort((a, b) => (b[1] - b[0]) - (a[1] - a[0]))[0] : near(shots, anchor) ?? near(open, anchor);
  room ??= open[0] ?? [0, end];
  const [lo, hi] = [from_s === null ? room[0] : Math.max(room[0], from_s), to_s === null ? room[1] : Math.min(room[1], to_s)];
  if (hi - lo < 0.2) return { problem: `${clip.name} has no shot ${[from_s !== null && `from ${s1(from_s)}`, to_s !== null && `to ${s1(to_s)}`, anchor !== null && `with ${s1(anchor)}`].filter(Boolean).join(' ')} s in it: ${clip.damaged?.spans ? `its file is damaged, with ${damageShort(clip.damaged)}` : clip.limits.length ? `it changes to another shot at ${clip.limits.slice(0, 4).map(([a]) => s1(a)).join(', ')} s` : `it is ${s1(clip.seconds)} s long`}.` };
  return { lo, hi, note, all: room };
}

// Seconds a shot may be seen before or after what is heard of it, before somebody in it who talks on without a sound is noticed.
export const BESIDE_S = 1.5;
// One line of the story and its clip as something the plan can weigh: { item, source, voice, problem | kept, notes }.
export function itemOf(line, clip, { beat_s = null, meter = 4, shared = true, ask = '' }) {
  const a = line.asks; const speed = (a.speed ?? 100) / 100; const notes = []; const beat = beat_s ?? 0.5;
  const long = a.long?.s ?? (a.long?.beats ? a.long.beats * beat : a.long?.bars ? a.long.bars * meter * beat : null);
  if (line.kind === 'gap' || line.kind === 'fits') return { item: { want: long ?? (line.kind === 'gap' ? 1 : null), share: meter * beat * (a.long?.share ?? 1), weight: long === null ? 1 : 6, min: 0.1, max: Infinity, land: landOf(a, null) }, source: null, voice: null, notes };
  if (clip.hold === true) return { kept: keepsSaid(clip) };
  // What is heard whole: the words that were quoted, or the seconds that were given with "hear".
  let voice = null; const of = (w, early = a.early_s ?? 0, late = a.late_s ?? 0) => ({ in: w.in, out: w.out, said_in: w.said_in, said_out: w.said_out, early: early && early + w.said_in - w.in, late: late && late + w.out - w.said_out, text: w.text ?? null });
  if (a.words) {
    if (!shared) return { problem: `What people say is not shared with you, so words cannot be named here. ${ask} Or give the seconds: ${line.clip}, 8.1-11.2, hear.` };
    const w = wordsAt(clip, a.words); if (w.problem) return { problem: w.problem }; if (Array.isArray(clip.never) && overlaps(w.in_s, w.out_s, clip.never)) return { kept: keepsSaid(clip) };
    // A little of what is around the words, where nobody speaks.
    const pre = Math.min(0.12, w.in_s, w.before_s === null ? 1 : Math.max(0, (w.in_s - w.before_s) / 2)); const post = Math.min(0.25, Math.max(0, clip.seconds - w.out_s - 0.02), w.after_s === null ? 1 : Math.max(0, (w.after_s - w.out_s) / 2));
    voice = of({ in: w.in_s - pre, out: w.out_s + post, said_in: w.in_s, said_out: w.out_s, text: w.text }); if (w.goes_on) notes.push(`the sentence goes on: "${w.goes_on}"`);
  } else if ((a.hear || line.kind === 'hear') && a.from_s !== undefined && a.to_s !== undefined && !a.land) {
    if (!clip.heard) notes.push(`${clip.name} has no sound`);
    else {
      let [from, to] = [clearOfWords(clip, a.from_s, -1), Math.min(clearOfWords(clip, a.to_s, 1), clip.seconds)];
      const free = mostIn(freeIn(clip), a.from_s, a.to_s); if (!free || free.n < 0.2) return { kept: keepsSaid(clip) };
      if (free.x[0] > from || free.x[1] < to) { if (free.x[0] > a.from_s + 0.05 || free.x[1] < a.to_s - 0.05) notes.push(`${keeps(clip)}, so that is not heard`); [from, to] = [Math.max(from, free.x[0]), Math.min(to, free.x[1])]; }
      voice = of({ in: from, out: to, said_in: from, said_out: to });
      if (a.from_s - from > 0.05 || to - a.to_s > 0.05) notes.push(`heard from ${s2(from)} to ${s2(to)} s, so that no word is cut`);
    }
  } else if (a.hear && !clip.heard) notes.push(`${clip.name} has no sound`);
  // Words with a second to begin or end at: that much of what is around them is seen too.
  if (a.words && a.from_s < voice.in) voice.lead = voice.in - a.from_s; if (a.words && a.to_s > voice.out) voice.tail = a.to_s - voice.out;
  const anchor = a.land?.at_s ?? a.has_s ?? (voice && a.from_s === undefined ? voice.said_in : null);
  const room = roomOf(clip, { from_s: voice && !a.words ? null : a.from_s ?? null, to_s: voice && !a.words ? null : a.to_s ?? null, anchor }); if (room.problem) return { problem: room.problem }; if (room.kept) return { kept: room.kept }; if (room.note) notes.push(room.note);
  // Words may be said longer than one shot of the clip stands: then the picture is of the whole.
  let [lo, hi] = [room.lo, room.hi]; if (voice && (a.from_s === undefined || !a.words) && (voice.in < lo - 0.02 || voice.out > hi + 0.02)) { [lo, hi] = [Math.min(lo, voice.in), Math.max(hi, voice.out)]; const over = clip.limits.filter(([x, y]) => y > voice.in + 0.3 && x < voice.out - 0.3); if (over.length) notes.push(`${clip.name} changes to another shot at ${over.map(([x]) => s1(x)).join(', ')} s, within what is heard`); }
  // A length that was said goes before the seconds that were given: it may take more of the clip than them.
  if (long !== null && a.from_s !== undefined && a.to_s !== undefined && !voice && long * speed > hi - lo + 0.02) hi = Math.min(room.all[1], lo + long * speed + beat);
  // Words that are over too soon, or begin too late, for so much of them to be under the shot beside it.
  if (voice?.late || voice?.early) {
    const of = voice.late ? 'late' : 'early'; const beside = voice.late ? Math.min(2, Math.max(0, voice.in - lo)) : Math.min(0.6, Math.max(0, hi - voice.out)); const can = Math.max(0, voice.out - voice.in + beside - SEEN_S);
    if (voice[of] > can + 0.02) { notes.push(`its words are too short for ${s1(voice[of])} s of them to be heard ${voice.late ? 'after' : 'before'} it, so it is ${s1(can)} s`); voice[of] = can; }
  }
  const most = clip.type === 'image' ? Infinity : (hi - lo) / speed; const spoken = voice ? voice.out - voice.in - voice.early - voice.late + (voice.lead ?? 0) + (voice.tail ?? 0) : null;
  const ranged = a.from_s !== undefined && a.to_s !== undefined ? most : null;
  // Seconds that were given are what may be played, not how long it stands: of a film of a given length each has its share.
  const usual = meter * beat < 1.6 ? 2 * meter * beat : meter * beat; const longest = spoken === null ? most : Math.min(most, spoken + (Math.min(voice.late ? 2 : 0.6, Math.max(0, voice.in - lo)) + (voice.late ? 0 : Math.max(0, hi - voice.out))) / speed);
  // What goes to black does so after what is said in it, and is seen for a while before.
  const out = a.into?.kind === 'fade' ? a.into.s ?? (a.into.frames ?? 24) / 25 : 0;
  // Whose words begin before its picture or go on after it: the picture itself still stands long enough to be seen.
  const seen = voice?.early || voice?.late ? SEEN_S : 0.4; if (!voice && (a.early_s || a.late_s)) notes.push('nothing of it is heard, so nothing of it is heard before or after it either: name the words, or say 3-6, hear');
  const item = {
    want: long ?? (spoken !== null ? Math.max(Math.min(seen, longest), spoken + Math.min(0.5, spoken * 0.15) + out) : null), share: (ranged === null ? usual : Math.min(ranged, 3 * usual)) * (a.long?.share ?? 1),
    weight: long !== null ? 6 : spoken !== null ? 3 : 1, max: longest, most: ranged !== null && !voice && !a.land && Number.isFinite(most) ? (room.all[1] - room.all[0]) / speed : longest, min: Math.min(longest, spoken !== null ? Math.max(seen, spoken + 0.04 + 0.8 * out) : Math.min(long ?? Infinity, Math.max(LEAST_S, 1.5 * out))), land: landOf(a, { lo, hi, speed }),
  };
  const source = { lo, hi, all: room.all, ...(a.from_s !== undefined && (!voice || a.words) ? { from: Math.max(lo, a.from_s) } : {}), ...(a.to_s !== undefined && a.from_s === undefined ? { to: hi } : {}), ...(a.has_s !== undefined ? { has: a.has_s } : {}), ...(a.land?.at_s !== undefined ? { land_at: a.land.at_s } : {}), ...(voice ? { voice, near: withSomebody(clip, voice) } : {}) };
  return { item, source, voice, long, ranged, notes };
}
// The seconds around what is said in which somebody is in the picture, as far as cut0 looked, or null: no time beside the words
// goes to a stretch before anybody came into it, or after all have left.
function withSomebody(clip, { in: a, out: b }) {
  const f = clip.frames.filter((x) => Number.isFinite(x.people)); const on = f.filter((x) => x.t >= a - 0.75 && x.t <= b + 0.75 && x.people > 0); if (!on.length) return null;
  const before = f.filter((x) => x.t < on[0].t && !(x.people > 0)).at(-1)?.t ?? null; const after = f.find((x) => x.t > on.at(-1).t && !(x.people > 0))?.t ?? null;
  return [before === null ? 0 : Math.min(a, f.find((x) => x.t > before).t), after === null ? Infinity : Math.max(b, f.filter((x) => x.t < after).at(-1).t)];
}
// Where it lands, as the plan takes it.
function landOf(a, room) {
  if (!a.land || ['bar', 'beat'].includes(a.land.on.place)) return null;
  if (a.land.at_s === undefined || !room) return { on: a.land.on, edge: a.land.edge ?? 'in' };
  return { on: a.land.on, back: (a.land.at_s - room.lo) / room.speed, fore: (room.hi - a.land.at_s) / room.speed, least: 0.2 };
}

// ---------- the shots in the film ----------

const LONGEST_S = 3 * 3600; // each cut can lie at any tenth of a second, so many days of film would take all of the memory
// One stretch under one song: shots: [{ line, clip }] in order, voices that come with the next shot among them. offset: the frame of the film it
// begins at; lies: where the song lies already, for shots that come among others, of which one may have the length of the one before it (stands). Gives { shots, voices, spans, ... } in frames of the film, or { problems }.
export async function layStretch({ entries, song, asks = {}, long, fps, offset = 0, shared, ask, note, lies = null, said = null }) {
  // said: the line of the story with the song.
  const F = (t) => Math.round(t * fps); const problems = []; const begins = offset / fps; const o = { beat_s: song?.beat_s ?? null, meter: song?.meter ?? 4, shared, ask };
  const shots = []; const extra = [];
  for (const e of entries) {
    const made = itemOf(e.line, e.clip, o);
    if (made.problem) { problems.push({ line: e.line.n, text: made.problem }); continue; }
    if (made.kept) { note.not(e.line, `${made.kept}, so it was left out`); continue; }
    if (e.line.kind === 'hear') { if (made.voice) extra.push({ ...made, line: e.line, clip: e.clip, with: shots.length }); else problems.push({ line: e.line.n, text: e.clip.heard ? 'Say which words of it are heard, or which seconds: 3-6.' : `${e.clip.name} has no sound.` }); continue; }
    if (e.stands) Object.assign(made.item, { want: Math.min(Math.max(e.stands, made.item.min), made.item.max), weight: 6 });
    shots.push({ ...made, line: e.line, clip: e.clip, part: e.line.part });
  }
  if (problems.length || !shots.length) return { problems, shots: [], voices: [], spans: [] };
  // Voices one after another: how long each needs the shots around it to be.
  const under = []; const speaks = (i) => shots[i]?.voice || extra.some((x) => x.with === i); const nextVoice = (i) => { let k = i; while (k < shots.length && !speaks(k)) k++; return k; };
  for (const x of extra) { if (x.with >= shots.length) { x.with = shots.length - 1; note.not(x.line, 'no shot comes after it, so it is heard over the last one'); } under.push({ from: x.with, to: nextVoice(x.with + 1), long: AFTER_CUT_S + x.voice.out - x.voice.in + 0.15 }); }
  shots.forEach((s, i) => { if (s.voice?.late) under.push({ from: Math.min(i + 1, shots.length - 1), to: Math.max(i + 1, nextVoice(i + 1)), long: s.voice.late + 0.15 }); if (s.voice?.early && i) under.push({ from: i - 1, to: i, long: s.voice.early + 0.1 }); });
  // A voice that runs on over the next shot, or comes before its own, needs the one beside it to leave it that room.
  shots.forEach((s, i) => { if (!s.voice) return; const beside = (n) => (n ? n + 0.1 : 0); const [lead, tail] = [i ? beside(shots[i - 1].voice?.late) : 0, beside(shots[i + 1]?.voice?.early)]; if (!lead && !tail) return; Object.assign(s.voice, { lead: Math.max(lead, s.voice.lead ?? 0), tail: Math.max(tail, s.voice.tail ?? 0) }); const x = s.item; const more = lead + tail; x.min += more; x.max = Math.max(x.max, x.min); if (s.long === null) x.want = Math.max(x.want, x.min + 0.2); });
  // A shot of which only a moment was said, or nothing: as long as those beside it of which the seconds were given.
  const given = shots.filter((s) => s.ranged !== null && s.ranged !== undefined).map((s) => s.item.share / (s.line.asks.long?.share ?? 1)).sort((a, b) => a - b); if (given.length) shots.forEach((s) => { if (s.ranged === null && s.item.want === null) s.item.share = given[given.length >> 1] * (s.line.asks.long?.share ?? 1); });
  // The places of the song and the film, as seconds of this stretch.
  const place = (on, spans, len) => {
    if (on.film_s !== undefined) { const t = on.film_s - begins; return t >= -0.01 && t <= len + 3 ? Math.max(0, t) : null; }
    if (on.song_s !== undefined) return filmAt(spans, on.song_s);
    if (on.place === 'end' && !song) return len;
    const list = song?.places[on.place] ?? []; if (on.nth !== undefined) { const t = list.at(on.nth); return t === undefined ? null : filmAt(spans, t); }
    const all = list.map((t) => filmAt(spans, t)).filter((t) => t !== null); return all.length ? all : on.place === 'end' ? len : null;
  };
  const keep = shots.flatMap((s) => { const on = s.line.asks.land?.on; return on?.song_s !== undefined ? [on.song_s] : on?.place && song ? song.places[on.place] ?? [] : []; });
  const songAsks = { ...asks, ...(asks.big_s === undefined ? {} : { big_s: asks.big_s - begins }), keep, loud: (a, b) => (song ? loudOver(song, a, b) : 0) };
  // More time than the clips can fill would be pictures that stand still: then the film is shorter.
  const has = (s) => Math.max(s.item.max, s.item.most ?? 0, s.long ?? 0); let plan = null; let asked = long === null || lies ? long : Math.min(long, shots.reduce((n, s) => n + has(s), 0));
  const all = Math.max(asked ?? 0, shots.reduce((n, s) => n + (s.item.want ?? s.item.min), 0)); if (all > LONGEST_S) return { problems: [{ line: shots.find((s) => (s.item.want ?? 0) > LONGEST_S)?.line.n ?? said?.n ?? shots[0].line.n, text: `That is ${Math.round(all / 360) / 10} hours, and at most ${LONGEST_S / 3600} hours are laid at once.` }], shots: [], voices: [], spans: [] };
  for (let turn = 0; turn < 5; turn++) {
    plan = await planStretch(shots.map((s) => s.item), { song, long: asked, asks: songAsks, cuts: asks.cuts ?? null, under: under.filter((u) => u.to > u.from), place, spans: lies?.map((x) => ({ ...x, at: x.at - begins })) ?? null });
    const still = !plan || lies || long === null ? 0 : shots.reduce((n, s, i) => n + Math.max(0, plan.at[i + 1] - plan.at[i] - has(s)), 0); if (still < 1 || asked - still < 1) break; asked -= still;
  }
  if (plan && long !== null && !lies) { const is = plan.at.at(-1); const at = { n: said?.n ?? shots[0].line.n }; if (long - is > 1 && asked < long - 0.5) note.not(at, `these clips have not enough for the ${s1(long)} s that were said where they are to be, so it is ${s1(is)} s long`); else if (asks.own_end && plan.way.short > 1.3) note.not(at, `it is ${s1(is)} s long and not the ${s1(long)} s that were said, as the song is over then and cannot be made longer without that being heard`); else if (Math.abs(long - is) > 1) note.choose(asks.own_end ? `it is ${s1(is)} s long for the ${s1(long)} s that were said, so that it ends with the song` : `it is ${s1(is)} s long for the ${s1(long)} s that were said, where a cut and its shots go best`); }
  if (!plan) return { problems: [{ line: shots[0].line.n, text: 'These shots do not fit in this length.' }], shots: [], voices: [], spans: [] };
  // From here on in frames: each cut on the frame nearest to its beat.
  const at = plan.at.map((t) => offset + F(t)); const spans = plan.way.spans; const used = new Map(); const voices = [];
  const took = (clip, a, b) => used.set(clip.media, [...used.get(clip.media) ?? [], [a, b]]); const taken = (clip, a, b) => (used.get(clip.media) ?? []).some(([x, y]) => a < y && b > x);
  // A shot whose own sound is heard cuts no word: it takes other seconds where only the clip was named, with whole sentences where there are such, is a little longer or shorter where no
  // song holds the cuts, and where neither can be it is said.
  const wholeWords = (s, i) => {
    const { asks: a } = s.line; const { clip } = s; if (!clip.heard || a.hear === false || !(a.hear || !spans.length) || !clip.words.length) return; const long = (s.to - s.from) / fps; const free = mostIn(freeIn(clip), s.src_in, s.src_out)?.x ?? [0, clip.seconds];
    const cut = (t) => clip.words.find(([x, y]) => t > x + 0.05 && t < y - 0.05) ?? null; const inside = (list, t) => list.some(([x, y]) => t > x + 0.05 && t < y - 0.05); const whole = (list, from) => !inside(list, from) && !inside(list, from + long);
    const lines = clip.lines.map((l) => [l.in_s, l.out_s]);
    const need = s.src_out - s.src_in; if (a.from_s === undefined && a.to_s === undefined && a.land?.at_s === undefined) for (const list of [lines, clip.words]) for (let d = 0; d <= 3; d += 0.04) for (const t of [s.src_in - d, s.src_in + d]) if (t >= Math.max(s.source.lo, free[0]) - 0.001 && t + need <= Math.min(s.source.hi, free[1]) + 0.001 && whole(list, t)) { s.src_in = t; s.src_out = t + need; return; }
    if (whole(clip.words, s.src_in)) return;
    if (!spans.length && s.speed === undefined && (a.speed ?? 100) === 100 && !shots.slice(i).some((x) => x.item.land)) {
      const from = a.from_s !== undefined && !cut(s.src_in) ? s.src_in : Math.max(free[0], cut(s.src_in)?.[0] ?? s.src_in); const at_end = cut(s.src_in + long); const to = at_end ? (at_end[1] <= free[1] && at_end[1] - s.src_out < 1 ? at_end[1] : at_end[0]) : s.src_out; const frames = Math.ceil((to - from) * fps - 1e-6);
      if (frames >= fps * 0.4 && from + frames / fps <= free[1] + 1 / fps) { const by = frames - (s.to - s.from); s.src_in = from; s.src_out = Math.min(clip.seconds, from + frames / fps); s.to += by; s.frames = frames; for (let k = i + 1; k < at.length; k++) at[k] += by; if (a.from_s !== undefined || a.to_s !== undefined || a.long) s.whole = note.also(s, `it plays ${s2(s.src_in)} to ${s2(s.src_out)} s, so that no word is cut`); return; }
    }
    const [x, y] = [cut(s.src_in), cut(s.src_in + long)]; note.not(s, `a word is cut at ${[x && `its beginning, which is said from ${s2(x[0])} to ${s2(x[1])} s`, y && `its end, which is said from ${s2(y[0])} to ${s2(y[1])} s`].filter(Boolean).join(', and one at ')}`);
  };
  shots.forEach((s) => { if (s.source?.from !== undefined || s.voice) took(s.clip, s.source.lo, s.source.hi); });
  shots.forEach((s, i) => {
    Object.assign(s, { from: at[i], to: at[i + 1], want: plan.wants[i], beat_s: song?.beat_s ?? null }); const frames = s.to - s.from; s.frames = frames; s.fps = fps;
    const land = plan.list[i].land; const p = (s.from - offset) / fps; const target = land ? land.at ?? land.in ?? land.out : null; s.lands = null;
    // Of a song that was not listened to yet it is said once that nothing is known of it, and not of each shot that there is no such place.
    if (plan.unmet.includes(i)) { if (!song?.unheard) { note.not(s, `there is no ${sayOn(s.line.asks.land.on).replace(/^(?:an?|the) /, '')} in the stretch of the song that is played, so it lands on none`); s.misses = note.could_not.at(-1); } }
    else if (target !== null) {
      const off = land.in !== undefined ? p - target : land.out !== undefined ? p + frames / fps - target : Math.max(0, p - target, target - (p + frames / fps));
      s.lands = { on: s.line.asks.land.on, film_s: begins + target };
      if (Math.abs(off) > 0.06) { note.not(s, `it is ${s2(Math.abs(off))} s ${off > 0 ? 'after' : 'before'} ${sayOn(s.line.asks.land.on)}`); s.misses = note.could_not.at(-1); }
    }
    if (s.line.kind !== 'shot') return;
    const speed = (s.line.asks.speed ?? 100) / 100; const need = (frames / fps) * speed; let src = null;
    const bare = s.source.from === undefined && s.source.to === undefined && s.source.has === undefined && s.source.land_at === undefined && !s.voice;
    if (bare) {
      // Only the clip was named: the seconds of it that are worth most and are in no other shot.
      const good = s.clip.moments.map((m) => ({ ...m, mid: m.peak_s ?? (m.in_s + m.out_s) / 2 })).filter((m) => m.mid >= s.source.lo && m.mid <= s.source.hi); const tries = [...good.map((m) => m.mid), undefined, s.source.lo + need / 2, s.source.hi - need / 2];
      for (const best of tries) { const t = sourceFor({ ...s.source, best }, need); if (!taken(s.clip, t, t + need)) { src = t; break; } } src ??= sourceFor({ ...s.source, best: tries[0] }, need); took(s.clip, src, src + need); s.chosen = true;
    } else if (s.ranged !== null && s.item.most > s.item.max && need > s.source.hi - s.source.lo + 0.02) {
      // More than was named: on past its end, or from before it, where no other shot has that.
      const { lo, hi, all } = s.source; const ways = [lo, hi - need, all[1] - need, all[0]].filter((t) => t >= all[0] - 0.01 && t + need <= all[1] + 0.01); src = ways.find((t) => !taken(s.clip, t, lo - 0.02) && !taken(s.clip, hi + 0.02, t + need)) ?? ways[0] ?? all[0]; s.past = need > hi - lo + 1 / fps + 0.02 ? (need - hi + lo) / speed : 0;
    } else src = sourceFor(s.source, need, { p, at: target !== null && s.source.land_at !== undefined ? target : null, speed });
    if (s.source.land_at !== undefined && target === null) src = sourceFor({ ...s.source, land_at: undefined, has: s.source.land_at }, need);
    // A clip that is over before its shot is: it begins earlier, and where that is not enough it is said.
    const end = s.clip.type === 'image' ? Infinity : s.clip.seconds; if (src + need > end + 0.02) { const back = Math.max(0, end - need); if (s.source.land_at === undefined && !s.voice) src = back; if (src + need > end + 0.05) note.not(s, `${s.clip.name} has ${s2(src + need - end)} s too little for it, so its last picture stands`); }
    s.src_in = Math.max(0, src); s.src_out = s.src_in + need; if (src < -0.02) note.not(s, `${s.clip.name} begins ${s2(-src)} s too late for it`);
    keptOut(s, note); if (!s.voice) wholeWords(s, i);
    if (s.voice) { const v0 = s.from + Math.floor((s.voice.in - s.src_in) * fps + 1e-6); voices.push(heardAt(s.voice, s.clip, v0, fps, { shot: s, over: s.line.asks.over_db, db: s.line.asks.hear_db })); }
    s.notes.forEach((t) => note.also(s, t));
  });
  for (const x of extra) { const s = shots[x.with]; voices.push(heardAt(x.voice, x.clip, s.from + Math.round(AFTER_CUT_S * fps), fps, { shot: s, line: x.line, over: x.line.asks.over_db, db: x.line.asks.hear_db })); x.notes.forEach((t) => note.also(x.line, t)); }
  voices.sort((a, b) => a.from - b.from); if (!lies) clashes(voices, at.at(-1), fps, note);
  return { shots, voices, spans: spans.map((x) => ({ ...x, at: x.at + begins, song })), way: plan.way, from: offset, to: at.at(-1), problems: [], song, asks };
}

// No two people at once, and nothing past the end. only: says of which voices it is told.
export function clashes(voices, end, fps, note, only = () => true) {
  const list = [...voices].sort((a, b) => a.from - b.from);
  list.forEach((v, i) => {
    const n = list[i + 1]; const over = n ? Math.min(v.to - n.from, (v.said?.[1] ?? v.to) - (n.said?.[0] ?? n.from)) : 0; if (over > 0 && (only(v) || only(n))) note.not(v.shot, `what is said in it runs ${s2(over / fps)} s into what is said in ${n.shot === v.shot ? 'the same shot after it' : `the next one${n.shot.id ? `, ${n.shot.id}` : ''}`}`);
    if (v.to > end && only(v)) note.not(v.shot, `the film ends ${s2((v.to - end) / fps)} s before the voice does`);
  });
}

// A voice in the film: from the frame it begins at, as long as its words. shift: how its first frame lies to them.
function heardAt(v, clip, from, fps, { shot, line = null, over = null, db = null }) {
  const src_in = shot.clip === clip && !line ? shot.src_in + (from - shot.from) / fps : v.in; const frames = Math.max(1, Math.ceil((v.out - src_in) * fps - 1e-6)); const level = levelOf(clip, v.said_in, v.said_out, db ?? null);
  return { clip, shot, line, from: Math.max(0, from), to: from + frames, src_in: Math.max(0, src_in), src_out: src_in + frames / fps, fade_in: Math.max(1, Math.round((v.said_in - src_in) * fps * 0.9)), fade_out: Math.max(1, Math.round((src_in + frames / fps - v.said_out) * fps * 0.9)), said: [from + (v.said_in - src_in) * fps, from + (v.said_out - src_in) * fps], text: v.text, over_db: over ?? null, fps, ...level };
}

export const sayOn = (on) => (on.film_s !== undefined ? clock(on.film_s) : on.song_s !== undefined ? `${s1(on.song_s)} s of the song` : on.place === 'big' ? 'the place where the song gets big' : on.place === 'end' ? 'the end' : `${on.nth === undefined ? 'a' : `the ${on.nth === -1 ? 'last' : ['first', 'second', 'third'][on.nth]}`} ${on.place === 'quiet' ? 'quiet place' : on.place}`);

// ---------- the sound under it ----------

// The marks of the song in seconds of the film, under all that has to be heard. voices as layStretch gives them, own: the shots whose own sound is heard.
export function songMarks({ voices, own, spans, level_db = 0, over_db = null, fps }) {
  const at = (a, b) => { let sum = 0; let n = 0; for (const s of spans) { const [x, y] = [Math.max(a, s.at), Math.min(b, s.at + s.to - s.from)]; if (y - x < 0.05) continue; const v = loudOver(s.song, s.from + x - s.at, s.from + y - s.at); n += y - x; if (v !== null) sum += (y - x) * 10 ** (v / 10); } return n && sum ? 10 * Math.log10(sum / n) + level_db : null; };
  const over = (x) => x ?? over_db ?? OVER_DB;
  return duckUnder([...voices.map((v) => ({ from: v.said[0] / fps, to: v.said[1] / fps, lufs: v.lufs, over_db: over(v.over_db) })), ...own.map((s) => ({ from: s.from / fps, to: s.to / fps, lufs: s.level.lufs, over_db: over(s.line?.asks.over_db) }))], at);
}
export { OVER_DB, lookOf };
