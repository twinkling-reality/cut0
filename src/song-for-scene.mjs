// Which song for a scene that is cut: every song of a film, and of the pages that were listened to, laid under one scene at the best place
// that can be measured, and told with what is for it and what is against it. Four things are held against each other: whether the full band
// comes in on the moments that count in the scene, whether anybody sings over its words, whether the song can stop where the scene ends, and
// whether it grows where the pictures get livelier. What the owner said of a song goes before all of it. Nothing here knows what a song
// feels like, and nothing is chosen.
//
//   readScene({ store, project, rows, fps, clipOf, reader })   { seconds, talk, voices, lively, marks, marks_from }
//   layUnder(scene, song, { enter, from })                     the best place of one song: { enters_s, song_s, parts, for, against }
//   passagesOf(scene, song)                                    the best few passages of it, from which second to which
//   rankSongs(scene, songs, said)                              all of them, the best first, those they said no to last
import { copyIndexOf } from './copies.mjs';
import { measuredOf, movesIn } from './film-shape-read.mjs';
import { keptAmong } from './kept-in-film.mjs';
import { markAt, marksOf } from './loudness-marks.mjs';
import { clipSignals } from './shot-signals.mjs';
import { clearNear, levelIn } from './song-cutter.mjs';

const ON_S = 0.12; const BAR_S = 0.09; const HEARD_DB = -25; const STOPS_S = 0.4; const FAR_S = 4;
const isNum = Number.isFinite; const r1 = (x) => Math.round(x * 10) / 10; const r2 = (x) => Math.round(x * 100) / 100; const mean = (l) => (l.length ? l.reduce((a, b) => a + b, 0) / l.length : null);
const at = (s) => { const t = Math.round(s * 10); return `${Math.floor(t / 600)}:${((t % 600) / 10).toFixed(1).padStart(4, '0')}`; };
const listed = (l) => (l.length < 2 ? l.join('') : `${l.slice(0, -1).join(', ')} and ${l.at(-1)}`);

// clipOf: the clip of a row in cut0. on: the moments that count in the scene, in its seconds, where whoever asks named them.
export async function readScene({ store, project, rows, fps, clipOf, reader, on = [] }) {
  const live = rows.filter((r) => r.rec_out > r.rec_in); const pics = live.filter((r) => r.kind === 'pic' && !r.lane).sort((a, b) => a.rec_in - b.rec_in); const seconds = Math.max(0, ...live.filter((r) => ['pic', 'gap', 'title'].includes(r.kind)).map((r) => r.rec_out)) / fps; const { canonicalOf } = copyIndexOf(store, project);
  const best = (r) => { const id = clipOf(r); return id ? canonicalOf.get(id) ?? id : null; }; const shown = (r, id) => reader.owner || reader.shown({ asset: id, in_s: r.src_in, out_s: r.src_out });
  // Words of a shot whose own sound is off are not heard, nor is its music a voice.
  const heard = live.filter((r) => ['pic', 'snd'].includes(r.kind) && r.src_out > r.src_in && r.role !== 'music' && r.level_db !== 'mute' && Math.max(...[...marksOf(r.keys).map(([, db]) => db), markAt(marksOf(r.keys), r.rec_in)]) + (Number(r.level_db) || 0) >= HEARD_DB);
  const { words } = await measuredOf(store, project, new Set(heard.map(best).filter(Boolean)), async () => {}); const talk = [];
  for (const r of heard) { const id = best(r); if (!id || !shown(r, id)) continue; const [from, long] = [r.rec_in / fps, (r.rec_out - r.rec_in) / fps]; const k = long / (r.src_out - r.src_in); for (const [a, b] of words.get(id) ?? []) if (b > r.src_in && a < r.src_out) { const [x, y] = [Math.max(a, r.src_in), Math.min(b, r.src_out)]; talk.push([from + (x - r.src_in) * k, from + (y - r.src_in) * k, { asset: id, from_s: x, to_s: y, db: (Number(r.level_db) || 0) + markAt(marksOf(r.keys), r.rec_in + (x - r.src_in) * k * fps) }]); } }
  talk.sort((a, b) => a[0] - b[0]); const said = talk.reduce((all, [a, b]) => { const last = all.at(-1); if (last && a - last[1] < 0.6) last[1] = Math.max(last[1], b); else all.push([a, b]); return all; }, []);
  const voices = talk.map(([from_s, to_s, of]) => ({ from_s, to_s, of }));
  // How much moves in each second, a clip that is held back left unknown.
  const moves = Array(Math.ceil(seconds)).fill(null); const shots = pics.map((r, i) => {
    const id = best(r); const from = r.rec_in / fps; const long = (r.rec_out - r.rec_in) / fps; const m = id && shown(r, id) ? movesIn(clipSignals(store.db, project, id).values.get('motion.ydif'), r.src_in, r.src_out, long) : null;
    m?.forEach((v, k) => { const s = Math.floor(from + k); if (s < moves.length) moves[s] = Math.max(moves[s] ?? 0, v); }); return { n: i + 1, from_s: from, to_s: from + long, asset: id, in: r.src_in, out: r.src_out, moves: mean(m ?? []) };
  });
  const kept = keptAmong(store, project, shots.filter((s) => s.asset).map((s) => ({ index: s.n, asset: s.asset, in: s.in, out: s.out }))).map((k) => shots.find((s) => s.n === k.shot)).filter((s) => reader.owner || reader.shown({ asset: s.asset, in_s: s.in, out_s: s.out }));
  const rises = shots.slice(1).flatMap((s, i) => (s.moves && shots[i].moves && s.moves >= 1.5 * shots[i].moves ? [{ s, by: s.moves / shots[i].moves }] : [])).sort((a, b) => b.by - a.by); const named = on.filter((x) => x >= 0 && x < seconds);
  const [marks, from] = named.length ? [named, 'you named them'] : kept.length ? [kept.map((s) => s.from_s), 'the shots of it that the owner keeps begin there'] : rises.length ? [[rises[0].s.from_s], 'a guess: from there on the pictures move most against the shot before'] : [[], null];
  return { seconds: r2(seconds), shots: shots.length, talk: said.map(([a, b]) => [r2(a), r2(b)]), voices, lively: moves.every((v) => v === null) ? null : moves, marks: [...new Set(marks.map(r2))].sort((a, b) => a - b), marks_from: from };
}

// How the pictures and the song go up and down together, -1 to 1; null where either stays much the same or is not known.
function together(scene, song, src, enters) {
  if (!scene.lively || scene.seconds < 8) return null; const smooth = (l) => l.map((_, i) => { const x = l.slice(Math.max(0, i - 1), i + 2).filter(isNum); return x.length ? mean(x) : null; });
  const [a, b] = [smooth(scene.lively.map((v) => (v === null ? null : Math.log(v + 0.1)))), smooth(scene.lively.map((_, s) => (s + 0.5 < enters ? null : levelIn(song.heard, src(s) - song.off, src(s + 1) - song.off))))]; const both = a.flatMap((x, i) => (isNum(x) && isNum(b[i]) ? [[x, b[i]]] : [])); if (both.length < 8) return null;
  const [mx, my] = [mean(both.map((p) => p[0])), mean(both.map((p) => p[1]))]; const [sx, sy] = [Math.sqrt(mean(both.map((p) => (p[0] - mx) ** 2))), Math.sqrt(mean(both.map((p) => (p[1] - my) ** 2)))]; if (sx < 0.15 || sy < 1) return null; return mean(both.map((p) => (p[0] - mx) * (p[1] - my))) / (sx * sy);
}

// One song at one place, measured. Every part is 0 to 1, null where it is not known or there is nothing to hold it against.
function measured(scene, song, enters, song_s) {
  const m = song.cutter; const src = (t) => song_s + (t - enters); const end = m.from_s + m.seconds; const over = enters + (end - song_s); const pro = []; const con = []; const parts = { hits: null, words: null, ending: null, energy: null }; const known = m.singing.known;
  if (scene.marks.length) {
    const got = scene.marks.map((k) => { const h = m.full_hits.map((x) => ({ at_s: x.at_s, off: Math.abs(x.at_s - src(k)) })).sort((a, b) => a.off - b.off)[0]; const bar = (song.bars ?? []).some((b) => Math.abs(b - src(k)) <= BAR_S); return { k, h, v: k < enters - ON_S || k > over ? 0 : h && h.off <= ON_S ? 1 : bar ? 0.4 : 0, bar }; });
    parts.hits = mean(got.map((g) => g.v)); const on = got.filter((g) => g.v === 1); const no = got.filter((g) => g.v < 1); if (on.length) pro.push(`the full band comes in at ${listed(on.map((g) => `${at(g.k)} (${r2(g.h.at_s)} s of the song)`))}, on ${on.length === 1 ? 'a moment' : 'moments'} that count${on.length === 1 ? 's' : ''}`);
    if (no.length) con.push(m.full_hits.length ? `nothing big in it falls on ${listed(no.map((g) => `${at(g.k)}${g.v ? ', only the start of a bar' : ''}`))}` : 'it has no second at which the full band is known to come in');
  }
  const said = scene.talk.filter(([, b]) => b > enters); if (said.length && known) {
    const total = said.reduce((n, [a, b]) => n + b - Math.max(a, enters), 0); const both = said.map(([a, b]) => [a, m.singing.lines.reduce((n, l) => n + Math.max(0, Math.min(src(b), l.to_s) - Math.max(src(Math.max(a, enters)), l.from_s)) * (l.sure === 'unsure' ? 0.5 : 1), 0)]); const on = both.reduce((n, [, x]) => n + x, 0); parts.words = Math.max(0, 1 - on / total);
    if (on < 0.3) pro.push('nobody sings while somebody speaks'); else con.push(`somebody sings over ${r1(on)} of the ${r1(total)} s that are spoken, at ${listed(both.filter(([, x]) => x > 0.2).slice(0, 4).map(([a]) => at(a)))}`);
  } else if (said.length) con.push('whether somebody sings over the words is not known');
  if (over < scene.seconds - STOPS_S) { const left = scene.seconds - over; parts.ending = Math.max(0, 0.6 - left / 20); con.push(song.page ? `only ${r1(m.seconds)} s of it were listened to, which reach to ${at(over)}` : `it is over at ${at(over)}, ${r1(left)} s before the scene`); } else {
    const e = src(scene.seconds); const stop = m.can_stop.flatMap((x) => [x.at_s, x.last_struck_s].filter(isNum).map((s) => ({ s, why: x.why }))).sort((a, b) => Math.abs(a.s - e) - Math.abs(b.s - e))[0]; const off = stop ? stop.s - e : null; const line = known ? m.singing.lines.find((l) => e > l.from_s + 0.1 && e < l.to_s - 0.1) : null;
    parts.ending = Math.max(off === null ? 0 : Math.max(0, 1 - Math.max(0, Math.abs(off) - STOPS_S) / FAR_S), 0) * (line ? 0.5 : 1); if (off !== null && Math.abs(off) <= STOPS_S) pro.push(`it can stop where the scene ends (${r2(stop.s)} s of the song: ${stop.why})`); else { const clear = line ? clearNear(m, e) : null; con.push(`${line ? `the scene ends inside a sung line${clear ? `, which is over ${r1(Math.abs(clear.by_s))} s ${clear.at_s > e ? 'later' : 'earlier'}` : ''}` : 'it does not stop by itself where the scene ends'}${off === null ? '' : `: the nearest place it can is ${r1(Math.abs(off))} s ${off > 0 ? 'after' : 'before'} that`}`); }
  }
  const r = together(scene, song, src, enters); if (r !== null) { parts.energy = (r + 1) / 2; if (r >= 0.4) pro.push(`it gets louder where more moves in the pictures (${r1(r)} of 1)`); else if (r <= -0.2) con.push(`it gets quieter where more moves in the pictures (${r1(r)}, 1 would be together)`); else con.push('it goes up and down at other times than the pictures'); }
  if (enters > 2) con.push(`the first ${r1(enters)} s are without music`); const line = known ? m.singing.lines.find((l) => song_s > l.from_s + 0.1 && song_s < l.to_s - 0.1) : null; if (line) con.push(`it begins inside a sung line (${line.from_s} to ${line.to_s} s of the song)`);
  // What is not known counts as the middle, so that a song is neither taken nor left for it.
  return { enters_s: r2(enters), song_s: r2(song_s), parts, score: mean(Object.values(parts).map((v) => v ?? 0.5)) - (line ? 0.15 : 0) - 0.1 * Math.min(1, enters / Math.max(1, scene.seconds)), for: pro, against: con };
}

// Every place of a song under a scene that was tried, the best first. enter: the second of the scene at which it has to come in, on its full hit or a beginning of it; from: which second of it. lines: from the beginning of every line, and up to the end of every one, too.
export function placesUnder(scene, song, { enter = null, from = null, lines = false } = {}) {
  const m = song.cutter; const end = m.from_s + m.seconds; const hits = m.full_hits.map((h) => h.at_s); const begins = [m.from_s, ...m.singing.pauses.map((p) => p.from_s + 0.05), ...(song.map?.sections ?? []).map((x) => x.from_s)]; const list = [];
  if (from !== null) list.push([enter ?? 0, from]); else if (enter !== null) for (const h of hits.length ? hits : [m.from_s, ...(song.map?.sections ?? []).map((x) => x.from_s)]) list.push([enter, h]); else {
    if (lines) { begins.push(...m.singing.lines.map((l) => Math.max(m.from_s, l.from_s - 0.05))); for (const l of m.singing.lines) { const s = l.to_s + 0.05 - scene.seconds; if (s >= m.from_s) list.push([0, s]); } }
    for (const b of begins) list.push([0, b]); for (const k of scene.marks) for (const h of hits) { if (h - k >= m.from_s) list.push([0, h - k]); list.push([k, h]); }
    // And so that its own end is the end of the scene.
    for (const x of m.can_stop) { const s = (x.last_struck_s ?? x.at_s) - scene.seconds; if (s >= m.from_s) list.push([0, s]); }
  }
  return list.filter(([, s]) => s >= m.from_s - 1e-6 && s < end - 2).map(([e, s]) => measured(scene, song, e, s)).sort((a, b) => b.score - a.score || a.song_s - b.song_s);
}
export const layUnder = (scene, song, o) => placesUnder(scene, song, o)[0] ?? null;
// Whether a passage begins or ends in the middle of a sung line.
const inside = (m, t) => m.singing.known && m.singing.lines.some((l) => t > l.from_s + 0.1 && t < l.to_s - 0.1); const cutsLine = (m, from, to) => inside(m, from) || (to < m.from_s + m.seconds && inside(m, to));
// The nearest better passage of another length, for a scene that can give a second or two: it begins where nobody is in the middle of a
// line, and ends where the song can stop or a line is over. { seconds, by_s, song_s, to_s, begins, ends, for, against } or null
// where the best of the exact length does that already, or none within a share of it does.
const NEAR = 0.15;
export function nearLength(scene, song, exact) {
  const m = song.cutter; const long = scene.seconds; const ends = m.can_stop.flatMap((x) => [x.at_s, x.last_struck_s].filter(isNum).map((s) => ({ s, stop: true, why: x.why }))); const lines = m.singing.known ? m.singing.lines : [];
  if (exact && !cutsLine(m, exact.song_s, exact.to_s) && ends.some((e) => Math.abs(e.s - exact.to_s) <= STOPS_S)) return null;
  const begins = [{ s: m.from_s, why: 'at its own beginning' }, ...lines.filter((l) => l.sure !== 'unsure').map((l, k) => ({ s: r2(Math.max(m.from_s, l.from_s - 0.05)), why: 'at a line', unsure: lines[k - 1]?.end && l.from_s - lines[k - 1].to_s < 0.35 })), ...m.full_hits.map((h) => ({ s: h.at_s, why: 'where the full band comes in' }))].filter((x) => !inside(m, x.s));
  for (const l of lines) ends.push({ s: r2(l.to_s + 0.05), why: `a line is ${l.end ? `${l.end} ` : ''}over`, unsure: !!l.end });
  const all = begins.flatMap((b) => ends.flatMap((e) => { const s = e.s - b.s; const off = Math.abs(s - long); if (off > NEAR * long || off < 0.05 || inside(m, e.s)) return []; return [{ b, e, s, worth: (e.stop ? 1 : 0.6) + (b.why === 'at a line' ? 0.1 : 0.15) - (b.unsure ? 0.15 : 0) - (e.unsure ? 0.15 : 0) - 0.8 * (off / (NEAR * long)) }]; })).sort((x, y) => y.worth - x.worth); if (!all.length) return null;
  // Of the few that are nearest and end best, the one under which the scene measures best.
  const best = all.slice(0, 12).map((x) => ({ ...x, at: measured({ ...scene, seconds: r2(x.s) }, song, 0, x.b.s) })).sort((x, y) => y.worth + y.at.score - x.worth - x.at.score)[0];
  return { seconds: r2(best.s), by_s: r2(best.s - long), song_s: r2(best.b.s), to_s: r2(best.e.s), begins: best.b.why, ends: best.e.why === 'its own end' ? 'with its own end' : `where ${best.e.why}`, for: best.at.for, against: best.at.against };
}
// The best few passages of one song for a scene, none within 4 s of another: each as in placesUnder, with to_s, where the song is left.
export function passagesOf(scene, song, most = 3) {
  const end = song.cutter.from_s + song.cutter.seconds; const out = []; const all = placesUnder(scene, song, { lines: true }); const cut = (x) => (cutsLine(song.cutter, x.song_s, x.song_s + scene.seconds - x.enters_s) ? 1 : 0); for (const x of all.sort((a, b) => cut(a) - cut(b))) { if (out.length < most && !out.some((y) => Math.abs(y.song_s - x.song_s) < 4)) out.push({ ...x, to_s: r2(Math.min(end, x.song_s + scene.seconds - x.enters_s)) }); } return out;
}
// A length with no scene to it yet: only what the song itself says of a passage counts.
export const sceneOfLength = (seconds, on = []) => ({ seconds, shots: null, talk: [], voices: [], lively: null, marks: on.filter((x) => x < seconds), marks_from: on.length ? 'you named them' : null });

const share = (n, of) => (of > 0 ? Math.round((n / of) * 100) : null);
// What of a song can be held against another: beats a minute, how much of it is sung, how far its loud parts are over its quiet ones.
export function countsOf(song) {
  const m = song.cutter; const l = m ? Array.from({ length: Math.floor(m.seconds / 4) }, (_, i) => levelIn(song.heard, i * 4, i * 4 + 4)).filter(isNum).sort((a, b) => a - b) : [];
  return { beats_a_minute: song.map?.bpm ? Math.round(song.map.bpm) : null, sung_percent: m?.singing.known ? share(m.singing.lines.reduce((n, x) => n + x.to_s - x.from_s, 0), m.seconds) : null, loud_over_quiet_db: l.length >= 5 ? r1(l[Math.floor(l.length * 0.9)] - l[Math.floor(l.length * 0.1)]) : null };
}
// songs: as song-ears.mjs gives them. said: Map of a song's place in the list to { says, text, id } (as-agreed.mjs).
export function rankSongs(scene, songs, said = new Map()) {
  const out = songs.map((s, i) => { const word = said.get(i) ?? null; const song = s.cutter ? { ...s, off: s.page?.from_s ?? 0 } : null; const best = song ? layUnder(scene, song) : null; return { ref: s.ref, page: s.page ?? null, name: s.name, ...(s.about_s ? { about_s: s.about_s } : {}), why: s.cutter ? null : s.why ?? 'it was not listened to yet', still_to_hear: !!s.still_to_hear, word, best, ends_s: s.cutter ? s.cutter.from_s + s.cutter.seconds : null, counts: countsOf(s) }; });
  const place = (x) => (x.word?.says === 'no' ? 2 : x.best ? 0 : 1); return out.sort((a, b) => place(a) - place(b) || (b.best?.score ?? 0) - (a.best?.score ?? 0));
}
