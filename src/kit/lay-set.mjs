// A row that is set as it is, for lay-change.mjs: one of another cut brought back, or its own at another length, with what is heard
// with it. Nothing of it is worked out anew, whoever wrote it; only what the person keeps to themselves is never brought back.
import { overlaps } from '../holds.mjs';
import { markAt } from '../loudness-marks.mjs';
import { byBeats, retimed } from './lay-retime.mjs';
import { levelOf, lineOfRow } from './lay-rows.mjs';
import { keeps } from './lay-shots.mjs';

const SILENT_DB = -60; const s2 = (x) => String(Math.round(x * 100) / 100); const plain = (t) => String(t ?? '').trim().toLowerCase();

// The shot of an entry that sets one ({ as, as_of } or { retime }) where it lies now. list: the entries after it; at: where the one before it ends.
export function setAnew(e, { list, at, fps, note, lies, songAt, voices, film, named }) {
  const { as = null, retime = null } = e.set ?? {}; const own = e.was; let src = as ?? own; const hold = as?.clip?.hold; const name = own ? named(own) : `${e.part} ${e.id}`;
  if (hold === true || (Array.isArray(hold) && overlaps(as.src_in, as.src_out, hold))) { note.not({ line: e.line, id: e.id, part: e.part }, `${hold === true ? `the person keeps ${as.clip.name} to themselves` : keeps(as.clip)}, so ${own ? 'it stays as it was' : 'black stands there for as long as it was'}`); src = own ?? { ...as, row: { kind: 'gap', row: e.id, note: null }, clip: null, level: undefined, voices: [] }; }
  const from = at + (own?.hole ?? 0); const next = []; for (const x of list) { if (!x.keep) break; next.push(x.keep); } const was = src.to - src.from;
  // A song that begins with the shot after it goes along with that one, so there every length keeps the cuts on their beats.
  const along = next.length > 0 && lies.some((x) => x.m?.from === next[0].from); if (along) next.length = 0; const under = along ? own?.from ?? at - 1 : own?.to ?? next[0]?.from ?? 0;
  // The cuts after it stay on the beats they are on; one of another cut keeps its own length where that is within a picture of it, or where
  // it ends on a beat with it all the same.
  const song = songAt(Math.max(0, Math.min(under, film.frames - 1))); const beat = (song?.beat_s ?? 0) * fps; const beats = beat ? lies.flatMap((x) => (x.song?.beats ?? []).filter((t) => t >= x.from && t <= x.to).map((t) => (x.at + t - x.from) * fps)) : []; const on = (f) => beats.some((b) => Math.abs(b - f) < 1.6);
  let want = was; let by = null;
  if (retime?.slide !== undefined) want = retime.want; else if (retime) by = byBeats({ side: 0, ...retime }, { ...own, from: own.from }, from, next, beat, on);
  else if (as && src === as && !on(from + was)) { const to = byBeats({ want: was, side: 0 }, own ?? { from: next[0]?.from ?? from, to: next[0]?.from ?? from }, own ? from : from, next, beat, on); const off = Math.abs(to.frames - was); if (to.beats && off > 1 && off <= 3) want = to.frames; }
  if (by) want = by.frames; const r = src.row.kind === 'pic' ? retimed(src, want, fps, retime?.slide !== undefined ? { by_start: retime.start, by_end: !retime.start } : {}) : { frames: want, src_in: src.src_in, src_out: src.src_out };
  const rate = (Number(src.row.speed) > 0 ? Number(src.row.speed) : 100) / 100; const slid = Math.round(((src.src_in - r.src_in) / rate) * fps);
  const row = { ...src.row, row: e.id, ...(src.row.kind === 'pic' && r.frames !== was ? { src_in: Math.round(r.src_in * 1e4) / 1e4, src_out: Math.round(r.src_out * 1e4) / 1e4 } : {}), ...(e.line?.why ? { note: e.line.why } : {}) };
  const s = { ...src, id: e.id, part: e.part, row, from, to: from + r.frames, hole: 0, src_in: r.src_in, src_out: r.src_out, was: own ?? null, changed: true, by_hand: true, voices: [], quiet: !!e.quiet, set: { as: src === as ? as : null, as_of: e.set?.as_of ?? null } }; if (s.level) s.level = levelOf(s.clip, s.src_in, s.src_out, src.level.db);
  s.line = { n: e.line?.n, ...lineOfRow(s) }; if (e.quiet && s.level) s.line.asks.over_db = 60;
  // What is heard with it goes with it, and with its picture where that begins at another second of its clip.
  const taken = new Set([...film.voices, ...voices].map((v) => plain(v.row?.row ?? v.id))); const free = () => { for (let n = 1; ; n++) if (!taken.has(`a${n}`)) { taken.add(`a${n}`); return `A${n}`; } };
  for (const v of src.voices ?? []) {
    const id = src === as ? free() : v.id; const at0 = s.from + v.by + (v.clip.media === s.clip?.media ? slid : 0); const end = retime && rate === 1 && v.clip.media === s.clip?.media ? goesOn(v, src, r.src_out, fps) : null; const more = end === null ? 0 : Math.max(0, Math.min(Math.round((end - v.src_out) * fps), s.to - at0 - (v.to - v.from)));
    voices.push({ ...v, id, row: { ...v.row, row: id, ...(more ? { src_out: Math.round((v.src_out + more / fps) * 1e4) / 1e4 } : {}) }, shot: s, from: at0, to: at0 + (v.to - v.from) + more, ...(more ? { src_out: v.src_out + more / fps, words: [v.words[0], v.src_out + more / fps], changed: true, ours: false } : {}), ...(src === as ? { changed: true, ours: false } : {}), ...(e.quiet ? { over_db: 60 } : {}) });
  }
  const long = (x) => s2(x / fps);
  const runs = retime && !retime.wide && r.frames < own.to - own.from ? Math.max(0, ...voices.filter((v) => v.shot === s).map((v) => v.to - s.to)) : 0;
  if (retime && !retime.wide && r.frames !== own.to - own.from) note.read?.push(`${name} stands ${long(r.frames)} s for ${long(own.to - own.from)}${retime.was?.length ? ` (${retime.was.map((x) => `${x.name} ${s2(x.s)} s`).join(', ')})` : ''}${by?.beats && !retime.beats && Math.abs(r.frames - retime.want) > 2 ? `, ${long(Math.abs(r.frames - retime.want))} s ${r.frames > retime.want ? 'more' : 'less'} than asked, so that the cuts after it stay on the beat` : ''}${runs > 2 ? `, and what is said in it is heard to its end, ${s2(runs / fps)} s into the next shot` : ''}`);
  if (retime && r.short) note.not(s, r.frames > want ? `it stands ${long(r.frames)} s and not ${long(want)}, as what is said in it lasts that long` : `it stands ${long(r.frames)} s and not ${long(want)}, as its clip has no more there`); else if (r.cuts) note.not(s, 'a word is cut in two at its end: listen to it');
  if (by?.beats === false) note.not(s, 'no whole number of beats comes near that length, so the cuts after it are off the beat now');
  return s;
}

// Where a voice in a row of its own ends once its picture is longer, in seconds of the clip: with the picture, where it ended with it before, and else where the
// line is over that was cut off in the middle; never inside a word. null: where it did.
function goesOn(v, shot, end, fps) {
  if (!(end > shot.src_out + 0.5 / fps)) return null; const words = v.clip.words ?? []; const last = words.findLast((w) => w[0] < v.src_out - 0.05); const rest = last ? words.filter((w) => w[3] === last[3] && w[1] > v.src_out + 0.05) : [];
  let to = Math.abs(v.to - shot.to) <= 2 ? end : rest.length ? Math.min(end, rest.at(-1)[1] + 0.1) : null; if (to === null) return null; const cut = words.find((w) => w[0] < to - 0.04 && w[1] > to + 0.04); if (cut) to = cut[0] - 0.02; return to > v.src_out + 0.5 / fps ? to : null;
}

// Two courses of a song's level, [[film_s, dB]], as one: at every moment the lower of both. Where two marks stand at one moment, as where one part ends soft
// and the next begins loud, both stay: the first is how loud it is until then.
export function lower(a, b) {
  if (!a.length) return b; if (!b.length) return a; const until = (marks) => (t) => marks.find(([x]) => x === t)?.[1] ?? markAt(marks, t); const [x, y] = [a, b].map((marks) => (t) => markAt(marks, t)); const [x0, y0] = [until(a), until(b)];
  const all = [...new Set([...a, ...b].map(([t]) => t))].sort((p, q) => p - q); const out = [];
  all.forEach((t, i) => {
    const n = all[i + 1]; const [was, is] = [Math.min(x0(t), y0(t)), Math.min(x(t), y(t))]; if (Math.abs(was - is) > 0.01) out.push([t, was]); out.push([t, is]); if (n === undefined) return;
    const [d0, d1] = [x(t) - y(t), x0(n) - y0(n)]; if (d0 * d1 < 0) { const c = t + ((n - t) * d0) / (d0 - d1); out.push([c, x(c)]); }
  });
  return out;
}
// How loud a song that was set by hand is, where its pictures lie now: under each shot as it was under it before. marks: [[frame, dB]] of the film as it
// was; moved: [from, to, by, to at most] of every shot that is still there. Where two stand side by side now that did not, it goes from the one to
// the other in a quarter of a second, before it goes down and after it goes up, as it does at a voice.
export function marksAlong(marks, moved, fps) {
  if (!marks.length) return []; const ramp = Math.max(1, Math.round(fps / 4)); const left = (f) => marks.find(([x]) => x === f)?.[1] ?? markAt(marks, f);
  const runs = []; for (const g of moved.map(([a, b, by, most]) => ({ a, from: a + by, to: Math.min(b + by, most ?? Infinity) })).filter((x) => x.to > x.from).sort((x, y) => x.from - y.from)) { const l = runs.at(-1); if (l && l.to === g.from && l.a + l.to - l.from === g.a) l.to = g.to; else runs.push({ ...g }); }
  const out = [];
  runs.forEach((g, i) => {
    const old = (f) => f - g.from + g.a; const mine = [[g.from, markAt(marks, g.a)], ...marks.filter(([f]) => f > g.a && f < old(g.to)).map(([f, db]) => [f - g.a + g.from, db]), [g.to, left(old(g.to))]]; const last = runs[i - 1]; const off = last ? mine[0][1] - out.at(-1)[1] : 0;
    if (last && Math.abs(off) > 0.05) {
      const room = g.from - last.to; const near = Math.min(ramp, Math.floor((off > 0 ? g.to - g.from : last.to - last.from) / 2));
      if (room > 2 * ramp) { const up = Math.max(mine[0][1], out.at(-1)[1]); out.push([last.to + ramp, up], [g.from - ramp, up]); } // something new between them
      else if (!room && off > 0) { const then = markAt(mine, g.from + near); const rest = mine.filter(([f]) => f > g.from + near); mine.splice(0, mine.length, [g.from, out.at(-1)[1]], [g.from + near, then], ...rest); }
      else if (!room) { const from = last.to - near; const then = markAt(out, from); while (out.length && out.at(-1)[0] >= from) out.pop(); out.push([from, then]); }
    }
    out.push(...mine);
  });
  return out;
}

// The song under rows that were set, and under voices that are new where its course was made by hand: marks are in seconds of the film.
export function underSet({ music, out, voices, level, fps, before = [] }) {
  const over = (shots, a, b) => shots.filter((s) => s.from < b - 1 && s.to > a + 1); const runs = (v) => v.shot && (v.to > v.shot.to + 2 || v.from < v.shot.from - 2);
  // One that goes on under another shot than it did: the song was let go down under the one that stood there.
  const astray = voices.filter((v) => runs(v) && v.shot.was && !v.shot.changed && (() => { const a = v.shot.was.from + v.from - v.shot.from; return String(over(before, a, a + v.to - v.from).map((s) => before.indexOf(s))) !== String(over(out, v.from, v.to).map((s) => before.indexOf(s.was))); })());
  for (const m of music) {
    if (!m.ours && astray.length) m.marks = lower(m.marks, level(m, astray));
    for (const s of out) {
      if (!s.changed || s.from >= m.to || s.to <= m.from) continue; const mine = voices.filter((v) => v.shot === s);
      // As loud as it was in the cut it is from, where that was softer.
      const old = s.set?.as ? s.set.as_of.film.music.find((x) => x.from < s.set.as.to && x.to > s.set.as.from) : null;
      if (old && !m.ours) { const [a, b] = [s.set.as.from, s.set.as.to]; const on = (f) => markAt(old.marks, f) + old.level_db - m.level_db; const points = [a, ...old.marks.map(([f]) => f).filter((f) => f > a && f < b), b].map((f) => [(f - a + s.from) / fps, Math.min(0, on(f))]); if (points.some(([, db]) => db < -0.5)) m.marks = lower(m.marks, [[s.from / fps - 0.35, 0], ...points, [s.to / fps + 0.5, 0]]); }
      // Also under one that goes on where its picture is over now: by hand the song was let go down under that picture, and is loud under the next.
      else if (!m.ours) { const its = mine.filter((v) => v.changed || !v.row || (s.set && runs(v))); if (its.length) m.marks = lower(m.marks, level(m, its)); }
      // Silent under all of it, and as far as what is said in it goes on under the shots beside it; a voice from elsewhere that begins with it may be heard for minutes.
      if (s.quiet) { const its = mine.filter((v) => v.clip.media === s.clip?.media); const [a, b] = [Math.min(s.from, ...its.map((v) => v.said?.[0] ?? v.from)) / fps, Math.max(s.to, ...its.map((v) => v.said?.[1] ?? v.to)) / fps]; m.marks = lower(m.marks.length ? m.marks : [[0, 0]], [[a - 0.4, 0], [a - 0.05, SILENT_DB], [b + 0.05, SILENT_DB], [b + 0.6, 0]]); m.ours = false; }
    }
  }
}
