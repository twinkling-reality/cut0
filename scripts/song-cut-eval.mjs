#!/usr/bin/env node
// Measures the cutting of songs (src/song-cut.mjs) with a program that listens to the result and says where it was joined
// (src/song-cut-listener.mjs), beside what the makers of the test songs know of them: the bar, the harmony, the sung words.
//
//   node scripts/song-cut-eval.mjs --make <folder> [--again <n>]        writes the test songs there, each with what is true of it
//   node scripts/song-cut-eval.mjs --teach [--with <folder>] [--save <file>]   teaches the listener on joins made badly on purpose, in made songs
//                                                                       and in the recordings of a folder, and proves it
//   node scripts/song-cut-eval.mjs --songs <folder> [--aside|--all]     asks for many lengths of each song there and listens to all of them
//        [--how beat,bar,cut0,rows,laybar,lay] [--only <part of a name>] [--length <s> [--big-at <s>]] [--keep <folder>] [--json <file>] [--listener <file>]
//
//   node scripts/song-cut-eval.mjs --joins <folder> [--aside|--all]     listens to joins of every cost, good and bad, of each song there: how
//        [--rows <file>]                                              often one is heard, by what src/song-cut.mjs says of it
//   node scripts/song-cut-eval.mjs --prove <folder>                     joins each song there badly on purpose, also recordings of which nothing
//        [--only <part of a name>] [--json <file>]                    is known, and says how often the listener hears it, there and where nobody cut
//
// The songs marked aside are left out of the second and the third unless --aside or --all is given: nothing was built on them.
// --songs takes any folder of sound files; of real recordings only what the listener hears and the length are measured.
// Two sets are made of each style: one with sounds made here, one with the sampled instruments that every Mac has.
// Runs --workers <n> songs at a time (4).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { createExtractor } from '../src/extract.mjs';
import { writeWav } from '../src/music-eval.mjs';
import { biggestOf } from '../src/song-maps.mjs';
import { bigPlaces, blendOf, heardOf, joinsOf, riskOf, soundOf, waysTo } from '../src/song-cut.mjs';
import { levelIn, samplesOf } from '../src/song-cut-signal.mjs';
import { firstWays } from '../src/song-cut-file.mjs';
import { songWays } from '../src/kit/lay-plan.mjs';
import { songsOf as rowsLaid } from '../src/kit/lay.mjs';
import { rowsOfSong } from '../src/kit/song-cut.mjs';
import { asSpans, asksOf } from '../src/kit/song-ways.mjs';
import { CLUES, cluesAt, hear, joinsHeard, learn, oddAt, oddness, rowOf, scaleOf, usualIn } from '../src/song-cut-listener.mjs';
import { BAD_JOINS, STYLES, composeSong, finish, joinOnPurpose, notesFor, renderSong, seeded, spliced } from '../src/song-cut-songs.mjs';

const RATE = 44100; const here = path.dirname(fileURLToPath(import.meta.url)); const MODEL = path.join(here, 'song-cut-listener.json');
const OF_RECORDINGS = { ...BAD_JOINS, good: 'as this program joins it where it says that nothing is heard', beat: 'from any beat to any other', lost: 'a beat or two left out' };
const BY_SOUND = ['good', 'random', 'half', 'lost', 'beat', 'louder', 'echo', 'late', 'click', 'blend']; // what can be made of a song without knowing its bars and words
const round = (x, k = 1000) => (x === null || x === undefined || !Number.isFinite(x) ? null : Math.round(x * k) / k);
const mean = (list) => (list.length ? list.reduce((a, b) => a + b, 0) / list.length : null); const share = (list, ok) => (list.length ? list.filter(ok).length / list.length : null); const at = (list, p) => { const s = list.filter((x) => x !== null).sort((a, b) => a - b); return s.length ? s[Math.min(s.length - 1, Math.floor(p * s.length))] : null; };

// ---------- the sound of a made song ----------

function instruments() {
  const src = path.join(here, 'song-instruments.swift'); const bin = path.join(os.tmpdir(), 'cut0-bin', 'song-instruments'); if (fs.existsSync(bin) && fs.statSync(bin).mtimeMs > fs.statSync(src).mtimeMs) return bin;
  fs.mkdirSync(path.dirname(bin), { recursive: true }); const part = `${bin}.${process.pid}`; execFileSync('swiftc', ['-O', src, '-o', part], { stdio: ['ignore', 'ignore', 'inherit'] }); fs.renameSync(part, bin); return bin;
}
function soundIn(song, sampled) {
  if (!sampled) return renderSong(song, { rate: RATE }); const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cut0-song-')); try {
    const [notes, wav] = [path.join(dir, 'notes.json'), path.join(dir, 'song.wav')]; fs.writeFileSync(notes, JSON.stringify(notesFor(song))); execFileSync(instruments(), [notes, wav], { stdio: 'ignore' }); const b = fs.readFileSync(wav); let o = 12; while (b.toString('latin1', o, o + 4) !== 'data') o += 8 + b.readUInt32LE(o + 4) + (b.readUInt32LE(o + 4) & 1);
    const n = Math.min(b.readUInt32LE(o + 4) / 4, Math.ceil(song.seconds * RATE)); const x = [new Float32Array(n), new Float32Array(n)]; for (let i = 0; i < n; i++) { x[0][i] = b.readInt16LE(o + 8 + i * 4) / 32768; x[1][i] = b.readInt16LE(o + 10 + i * 4) / 32768; }
    if (song.words.length) { const v = renderSong(song, { rate: RATE, voice: true }); let [a, s, m] = [0, 0, 0]; for (let i = 0; i < n; i++) { a += x[0][i] ** 2; if (Math.abs(v[0][i]) > 0.003) { s += v[0][i] ** 2; m++; } } const g = m ? (0.65 * Math.sqrt(a / n)) / Math.sqrt(s / m) : 0; for (let c = 0; c < 2; c++) for (let i = 0; i < n; i++) x[c][i] += g * v[c][i]; }
    finish(x, RATE, song); return x; } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

// ---------- the work of one worker ----------

const extractor = () => createExtractor({ workDir: fs.mkdtempSync(path.join(os.tmpdir(), 'cut0-song-cut-')) });
const JOBS = {
  make({ style, again, sampled, dir }) {
    const spec = STYLES.find((s) => s.name === style); const song = composeSong(spec, spec.seed + 1000 * again + (sampled ? 500 : 0)); const name = `${sampled ? 'sampled' : 'made'}-${style}${again ? `-${again}` : ''}`; writeWav(path.join(dir, `${name}.wav`), soundIn(song, sampled), RATE);
    fs.writeFileSync(path.join(dir, `${name}.json`), JSON.stringify({ name, style, about: song.about, aside: song.aside, seconds: song.seconds, truth: song.truth })); return name;
  },
  // One song, joined in every way that is known to be bad, in a good one, and not at all.
  clues({ style, seed, sampled, plain, times, kinds = ['good', ...Object.keys(BAD_JOINS)] }) {
    const spec = STYLES.find((s) => s.name === style); const song = composeSong(spec, spec.seed + seed); const x = soundIn(song, sampled); const r = seeded(seed * 13 + spec.seed + (sampled ? 7 : 0)); const out = [];
    for (const kind of [...Array(times).fill(kinds).flat(), ...Array(plain).fill(null)]) {
      let j = null; for (let k = 0; k < 12 && !j; k++) j = joinOnPurpose(kind, song.truth, r, { seconds: 45 + 30 * r.u() }); if (!j) continue; const { out: y, joins } = spliced(x, RATE, j.pieces, j.fade); const h = hear(y, RATE); const t = joins[0] ?? null; const rows = [];
      const add = (f, is, how) => { if (f > 20 && f < h.n - 20) rows.push([is, how, f, ...cluesAt(h, f).map((v) => round(v))]); }; const away = (f) => t === null || Math.abs(f / 100 - t) > 3; const pick = r.int(0, 5);
      if (t !== null) for (const d of [-1, 0, 1]) add(Math.round(t * 100) + d, 1, 'join'); h.beats.forEach((b, i) => { if ((t === null || i % 6 === pick) && away(b)) add(b, 0, 'beat'); }); for (let k = 0; k < (t === null ? 60 : 6); k++) { const f = r.int(30, h.n - 30); if (away(f)) add(f, 0, 'any'); }
      // The places where a join of each kind would be made, in a piece where none was: what is there anyway is no sign of a join.
      if (t === null) { const { from, to } = j.pieces[0]; for (const k of ['good', ...Object.keys(BAD_JOINS)]) { let left = 5; for (let i = 0; i < 40 && left; i++) { const like = joinOnPurpose(k, song.truth, r, { seconds: 60 }); if (!like) continue; for (const at of [like.pieces[0].to, like.pieces[1].from]) if (left && at > from + 3 && at < to - 3) { left--; for (const d of [-1, 0, 1]) add(Math.round((at - from) * 100) + d, 0, `${k}:${left}`); } } } }
      if (t === null) for (const a of [h.gone, h.there, h.click]) for (const f of [...a.keys()].sort((p, q) => a[q] - a[p]).slice(0, 15)) add(f, 0, 'most');
      // Every moment of a piece that nobody cut, thinly: what the listener takes for a join there is a false alarm.
      const all = []; if (t === null || out.length % 3 === 0) for (let f = 20; f < h.n - 20; f += 4) all.push([f, ...cluesAt(h, f).map((v) => round(v))]);
      out.push({ song: `${sampled ? 'sampled' : 'made'}-${style}-${seed}`, style, kind, at_s: t, seconds: round(h.seconds), usual: usualIn(h).map((u) => u.map((v) => round(v))), rows, ...(t === null ? { all } : {}) });
    }
    return out;
  },
  // The same of a recording of which only its sound is known.
  async taught({ file, times = 10 }) {
    const known = await knownOf(file); const x = await samplesOf(file, { rate: RATE }); const song = heardOf(x, RATE, known); const r = seeded(Math.round(song.seconds * 1000) + 5); const pick = badlyIn(song, r); const style = `recording ${path.basename(file)}`; const out = []; if (!pick) return out; const raw = (h, f) => cluesAt(h, Math.max(20, Math.min(h.n - 21, f))).map((v) => round(v));
    for (const kind of BY_SOUND) for (let k = 0; k < times; k++) { const c = pick(kind); if (!c) break; const reach = 12 + 30 * r.u(); const { out: y, joins: [t] } = spliced(x, RATE, [{ from: Math.max(song.first_s, c.a - reach), to: c.a }, { from: c.b, to: Math.min(song.over_s, c.b + 54 - reach), gain: c.gain }], c.fade ?? 0.006); const h = hear(y, RATE); const off = r.int(0, 5); out.push({ song: style, style, recording: true, kind, at_s: round(t), seconds: round(h.seconds), usual: usualIn(h).map((u) => u.map((v) => round(v))), rows: [...[-1, 0, 1].map((d) => [1, 'join', Math.round(t * 100) + d, ...raw(h, Math.round(t * 100) + d)]), ...h.beats.filter((b, i) => i % 6 === off && Math.abs(b / 100 - t) > 3 && b > 20 && b < h.n - 20).map((b) => [0, 'beat', b, ...raw(h, b)])] }); }
    for (let k = 0; k < times; k++) { const len = 30 + 60 * r.u(); const from = song.first_s + r.u() * Math.max(0, song.over_s - song.first_s - len); const to = Math.min(song.over_s, from + len); const h = hear(x.map((c) => c.slice(Math.round(from * RATE), Math.round(to * RATE))), RATE); const rows = h.beats.filter((b) => b > 20 && b < h.n - 20).map((b) => [0, 'beat', b, ...raw(h, b)]);
      for (const kind of BY_SOUND) { let left = 5; for (let i = 0; i < 60 && left; i++) { const c = pick(kind); if (!c) break; for (const at of [c.a, c.b]) if (left && at > from + 3 && at < to - 3) { left--; for (const d of [-1, 0, 1]) rows.push([0, `${kind}:${left}`, Math.round((at - from) * 100) + d, ...raw(h, Math.round((at - from) * 100) + d)]); } } }
      const all = []; for (let f = 20; f < h.n - 20; f += 4) all.push([f, ...raw(h, f)]); out.push({ song: style, style, recording: true, kind: null, at_s: null, seconds: round(h.seconds), usual: usualIn(h).map((u) => u.map((v) => round(v))), rows, all }); }
    return out;
  },
  // Joins of every cost, each heard with 25 s of the song before it and after it.
  async joins({ file, meta, model, count = 45 }) {
    const known = await knownOf(file); const x = await samplesOf(file, { rate: RATE }); const song = heardOf(x, RATE, known); const r = seeded(77); const name = path.basename(file).replace(/\.\w+$/, ''); const rows = []; const all = joinsOf(song).filter((j) => j.cost < 1.7); const bins = new Map(); for (const j of all) { const k = Math.floor(j.cost * 10); bins.set(k, [...(bins.get(k) ?? []), j]); }
    const chosen = []; for (let k = 0; chosen.length < count && k < 400; k++) { const of = [...bins.values()][r.int(0, bins.size - 1)]; if (of?.length) chosen.push(of.splice(r.int(0, of.length - 1), 1)[0]); }
    for (const j of chosen) { const turned = r.u() < 0.3; const [out, on] = turned ? [j.in_s, j.out_s] : [j.out_s, j.in_s]; const from = Math.max(song.first_s, out - 25); const to = Math.min(song.over_s, on + 25); if (out - from < 6 || to - on < 6) continue; const at = out - from; const h = hear(soundOf(x, RATE, { seconds: at + to - on, pieces: [{ from_s: from, to_s: out }, { from_s: on, to_s: to }], joins: [{ blend_s: blendOf(j) }], starts: { how: 'own' }, ends: { how: 'own' } }), RATE);
      const odd = oddAt(h, model, at); rows.push({ song: name, style: meta?.style ?? null, out_s: round(out), in_s: round(on), cost: round(j.cost), coarse: round(j.coarse), near: j.near_db, close: j.close_db, jump: j.jump_db, same: j.same, alike: j.alike_s, steady: round(j.steady), before: round(j.before), after: round(j.after), odd: round(odd), ...(meta ? trueOf(meta, { out_s: out, in_s: on }) : {}) }); }
    return rows;
  },
  // Joins made badly on purpose in a song of which only its sound is known. What they are bad beside is the best join of this program, a
  // different one each time; what the listener says of the same places in the song as it is, is a false alarm.
  async prove({ file, model, times = 6 }) {
    const known = await knownOf(file); const x = await samplesOf(file, { rate: RATE }); const song = heardOf(x, RATE, known); const h0 = hear(x, RATE); const r = seeded(Math.round(song.seconds * 1000)); const name = path.basename(file).replace(/\.\w+$/, ''); const out = [];
    const pick = badlyIn(song, r); if (!pick) return { song: name, rows: out };
    for (const kind of BY_SOUND) for (let k = 0; k < times; k++) { const c = pick(kind); if (!c) break; const { out: y, joins: [t] } = spliced(x, RATE, [{ from: Math.max(song.first_s, c.a - 25), to: c.a }, { from: c.b, to: Math.min(song.over_s, c.b + 25), gain: c.gain }], c.fade ?? 0.006); out.push({ song: name, kind, out_s: round(c.a), in_s: round(c.b), odd: round(oddAt(hear(y, RATE), model, t)), uncut: [c.a, c.b].map((q) => round(oddAt(h0, model, q))) }); }
    return { song: name, rows: out };
  },
  async asks({ file, meta, how, model, keep, asks: list }) {
    const known = await knownOf(file); const x = await samplesOf(file, { rate: RATE }); const seconds = x[0].length / RATE; const song = heardOf(x, RATE, known); const rows = []; const lengths = list?.length ? list : asksFor(seconds);
    const name = path.basename(file).replace(/\.\w+$/, ''); const deaf = !model.trees.length; const h0 = deaf ? null : hear(x, RATE);
    for (const ask of lengths) for (const h of how) {
      const said = h === 'cut0' || h === 'rows' ? waysTo(song, ask) : h === 'lay' || h === 'laybar' ? { ways: [layWay({ known, song }, ask, h)].filter(Boolean) } : { ways: [plainWay({ known, seconds, song }, ask, h)].filter(Boolean) }; const way = h === 'rows' && said.ways[0] ? asRows(said.ways[0]) : said.ways[0]; const row = { song: name, style: meta?.style ?? null, how: h, ask, length: null, ways: said.ways.length, ...(said.later ? { later: true } : {}), ...(way && way.starts.how !== 'own' ? { begins: { how: way.starts.how, song_s: way.starts.song_s, ...(meta ? beginsOn(meta.truth, way.starts.song_s) : {}) } } : {}) }; if (!way) { const n = said.nearest?.[0]; rows.push({ ...row, ...(n ? { nearest: { length: n.seconds, big_at: n.big?.at_s ?? null, sure: n.heard } } : {}) }); continue; }
      const y = way.rows ? soundOfRows(x, RATE, way) : soundOf(x, RATE, way); const h2 = deaf ? null : hear(y, RATE); const heard = deaf ? [] : joinsHeard(h2, model, { most: 3 }); const found = way.joins.map((j) => (deaf ? -9 : oddAt(h2, model, j.at_s)));
      rows.push({ ...row, length: way.seconds, off_s: round(way.seconds - ask.length), sure: way.heard ?? null, joins: way.joins.map((j, i) => ({ at_s: j.at_s, out_s: j.out_s, in_s: j.in_s, cost: j.heard ?? null, odd: round(found[i]), uncut: deaf ? null : [j.out_s, j.in_s].map((t) => round(oddAt(h0, model, t))), ...(meta ? trueOf(meta, j) : {}) })), oddest: heard[0] ?? null, ...(way.big ? { big: { asked: ask.big_at, at_s: way.big.at_s, song_s: way.big.song_s, ...(meta ? { is_big: isBig(meta.truth, way.big.song_s) } : {}) } } : ask.big_at ? { big: null } : {}), ...(meta?.truth.last_chord ? { last_chord: way.pieces.at(-1).from_s < meta.truth.last_chord - 1 && way.pieces.at(-1).to_s > meta.truth.last_chord + 0.25 } : {}) });
      if (keep) writeWav(path.join(keep, `${name}-${ask.length}${ask.big_at ? `-big${ask.big_at}` : ''}-${h}.wav`), y, RATE);
    }
    return { song: name, rows };
  },
};
// Places to join a song badly at, of which only its sound is known: pick(kind) gives { a, b, gain, fade }, off at a and on again at b, or null. What
// they are bad beside is one of the best joins of this program. null: a song with too few beats for it.
function badlyIn(song, r) {
  const [first, over] = [song.first_s + 9, song.over_s - 9]; const inside = (t) => t > first && t < over; const good = joinsOf(song).filter((j) => riskOf(j.cost) < 0.1 && inside(j.out_s) && inside(j.in_s)).sort((a, b) => a.cost - b.cost).slice(0, 80); const beats = Array.from(song.steps.at).filter(inside); const beat = song.steps.step; const pre = 0.012; if (beats.length < 12) return null;
  const any = () => first + r.u() * (over - first); const from = (j, move, o = {}) => (j ? { a: j.out_s, b: j.in_s + move, ...o } : null);
  const kinds = { good: (j) => from(j, 0, { fade: j && blendOf(j) }), random: () => ({ a: any(), b: any() }), half: (j) => from(j, beat / 2), lost: (j) => from(j, beat * r.of([1, 1, 2])), beat: () => ({ a: r.of(beats) - pre, b: r.of(beats) - pre }), late: (j) => from(j, r.of([-1, 1]) * (0.04 + 0.05 * r.u())), louder: (j) => from(j, 0, { gain: r.of([-7, -5, 5, 7]), fade: 0.02 }), echo: () => { const a = any(); return { a, b: a - r.of([0.12, 0.25, 0.5, 1, 1]) * beat }; }, click: (j) => (j ? { a: j.out_s + 0.21 * beat, b: j.in_s + 0.21 * beat + 0.0007, fade: 0 } : null), blend: () => ({ a: r.of(beats) + 0.3 * beat, b: r.of(beats) + (0.55 + 0.2 * r.u()) * beat, fade: 1.2 }) };
  return (kind) => { for (let k = 0; k < 40; k++) { const c = kinds[kind](good.length ? good[r.int(0, good.length - 1)] : null); if (!c) return null; if (inside(c.a) && inside(c.b) && (kind === 'echo' || Math.abs(c.a - c.b) >= 2.5)) return c; } return null; };
}
async function knownOf(file) { const kept = `${file}.known.json`; if (fs.existsSync(kept)) return JSON.parse(fs.readFileSync(kept, 'utf8')); const out = await extractor().music(file, { key: 'song' }); fs.writeFileSync(kept, JSON.stringify(out)); return out; }
const asksFor = (s) => [[30, null], [45, null], [60, null], [75, null], [90, null], [120, null], [45, 28], [60, 35], [75, 50], [90, 60], [100, 40]].filter(([l]) => l < s - 12).map(([length, big_at]) => ({ length, ...(big_at ? { big_at } : {}) }));

// A way as the rows of a list have it, from the song itself, at 24000/1001 pictures a second.
function asRows(way) { const fps = 24000 / 1001; const rows = rowsOfSong(way, { media: '', file: '' }, fps); return { ...way, rows, joins: way.joins.map((j, i) => { const t = rows[i].rec_out / fps; const by = t - j.at_s; return { ...j, at_s: t, out_s: j.out_s + by, in_s: j.in_s + by }; }) }; }
// What the film plays of them (src/kit/render-part.mjs): each row where it stands, with its fades in a straight line, one over the other.
function soundOfRows(channels, rate, { rows, seconds }) {
  const fps = 24000 / 1001; const n = Math.round(seconds * rate); const out = channels.map(() => new Float32Array(n));
  for (const r of rows) { const at = Math.round((r.rec_in / fps) * rate); const len = Math.round(((r.rec_out - r.rec_in) / fps) * rate); const a = Math.round(r.src_in * rate); const fin = ((Number(r.fade_in) || 0) / fps) * rate; const fout = ((Number(r.fade_out) || 0) / fps) * rate; channels.forEach((c, ch) => { for (let k = 0; k < len && at + k < n; k++) out[ch][at + k] += (c[a + k] ?? 0) * Math.min(1, fin ? k / fin : 1, fout ? (len - k) / fout : 1); }); }
  return out;
}

// How `cut0 kit lay` lies the song under a film that is to end with it: joined where its music comes again (lay), or, as it was before, at the bar that gives the length (laybar).
function layWay({ known, song }, ask, how) {
  const fps = 24000 / 1001; const beats = known.beats ?? []; const gaps = beats.slice(1).map((t, i) => t - beats[i]).sort((a, b) => a - b); const big = ask.big_at ? bigPlaces(song)[0]?.at_s : undefined; if (ask.big_at && big === undefined) return null;
  const on = { beats, bars: known.downbeats ?? [], beat_s: gaps[gaps.length >> 1] ?? null, meter: known.meter ?? 4, begins_s: song.first_s, ends_s: song.over_s, sections: (known.sections ?? []).map((s) => ({ from_s: s.t })), leave_at: (known.phrases ?? []).map((p) => p.t_end), places: { big: big === undefined ? [] : [big] } }; const a = { long: ask.length, big_s: ask.big_at, big, keep: [] };
  const w = songWays(on, ask.length, { own_end: true, big_s: ask.big_at, loud: (x, y) => levelIn(song.power, x, y), ...(how === 'lay' ? { joined: firstWays(song, asksOf(a)).map((v) => asSpans(v, a)) } : {}) })[0]; if (!w || w.short || w.spans.at(-1).to < song.over_s - 8) return null;
  const rows = rowsLaid({ spans: w.spans, song: on, asks: { own_end: true }, from: 0, to: Math.round(w.long * fps), shots: [], voices: [], way: w }, { fps, note: { choose() {}, not() {} } }).map((r) => ({ ...r, rec_in: r.from, rec_out: r.to })); const playing = (r, t) => r.src_in + t - r.from / fps;
  const joins = rows.slice(1).map((r, i) => { const t = rows[i].to / fps; return { at_s: t, out_s: playing(rows[i], t), in_s: playing(r, t), heard: w.joins[i].heard ?? null }; }); const first = rows[0]; const at = rows.map((r) => (big >= r.src_in - 0.05 && big < playing(r, r.to / fps) ? big - r.src_in + r.from / fps : null)).find((t) => t !== null);
  return { seconds: rows.at(-1).to / fps, rows, joins, pieces: rows.map((r) => ({ from_s: r.src_in, to_s: playing(r, r.to / fps), at_s: r.from / fps })), starts: first.src_in <= song.first_s + 0.1 ? { how: 'own' } : { how: 'bar', song_s: first.src_in }, ends: { how: 'own' }, ...(at === undefined ? {} : { big: { at_s: at, song_s: big } }) };
}

// What an agent does today with what cut0 tells of a song: from its beginning, off at the beat (or the first beat of a bar) nearest
// to where the numbers say, on again at the nearest one, so that the big moment and the end fall where they are wanted.
function plainWay({ known, seconds, song }, ask, how) {
  const grid = how === 'bar' && known.downbeats.length > 8 ? known.downbeats : known.beats.length > 8 ? known.beats : Array.from({ length: Math.floor(seconds * 2) }, (_, i) => i / 2); const near = (t) => grid.reduce((a, b) => (Math.abs(b - t) < Math.abs(a - t) ? b : a)); const end = song.over_s; const pieces = []; let from = song.first_s; let used = 0; const joins = [];
  const skip = (out, by) => { const o = near(out); const i = near(o + by); if (i <= o + 1) return; pieces.push([from, o]); used += o - from; joins.push([o, i]); from = i; }; let big = null;
  if (ask.big_at) { const top = biggestOf((known.sections ?? []).map((s) => ({ from_s: s.t, to_s: s.t_end, level_db: s.level_db })), (known.marks ?? []).map((m) => ({ t: m.t, rise_db: m.rise_db }))); const places = [top?.from_s, ...bigPlaces(song).map((b) => b.at_s)].filter((g) => g !== undefined && g - song.first_s > ask.big_at - 1 && g < end - (ask.length - ask.big_at) + 1); const g = places[0]; if (g === undefined) return null; if (g - from - ask.big_at > 1) skip(from + ask.big_at * 0.55, g - from - ask.big_at); big = { at_s: round(used + g - from), song_s: g }; const rest = ask.length - (used + g - from); if (end - g - rest > 1) skip(g + rest * 0.55, end - g - rest); }
  else skip(from + ask.length * 0.55, end - from - ask.length);
  pieces.push([from, end]); if (pieces.some(([a, b]) => b - a < 0.05)) return null; let t = 0; const out = pieces.map(([a, b]) => { const p = { from_s: a, to_s: b, at_s: t }; t += b - a; return p; });
  return { seconds: round(t), pieces: out, joins: joins.map(([o, i], k) => ({ at_s: out[k + 1].at_s, out_s: o, in_s: i, blend_s: 0.01 })), starts: { how: 'own' }, ends: { how: 'own' }, ...(big ? { big } : {}) };
}
// The words of a bar: those of a chorus come again with it, a verse has its own, and in each they come again after eight bars.
const sungAs = (b) => `${/^verse/.test(b.label) ? b.section : b.label}:${b.in_section % 8}`;
// What is true of a join: how many beats of the bar are lost or doubled by it, whether the harmony after it is what follows in the song, whether a word is cut in two.
// Where drums play alone there is no harmony to be wrong, and two beats on is the same place of what they play.
function trueOf({ truth, style }, j) {
  const spec = STYLES.find((s) => s.name === style); const alone = (b) => !!spec?.plan[b.section].parts.every((p) => p.startsWith('drums'));
  const where = (t) => { let k = truth.bars.findLastIndex((b) => b.t <= t + 0.09); if (k < 0) k = 0; const b = truth.bars[k]; const len = (truth.bars[k + 1]?.t ?? b.t + (b.beats[1] - b.beats[0]) * b.beats.length) - b.t; return { k, b, at: Math.min(1, Math.max(0, (t - b.t) / len)) }; }; const o = where(j.out_s); const i = where(j.in_s); const m = truth.meter; let beats = (i.at - o.at) * m; beats -= m * Math.round(beats / m); if (truth.bars[o.k].section !== undefined && o.k >= truth.bars.length - 1) beats = 0;
  const chord = (w, n) => truth.bars[w.k + n]?.chord ?? null; const word = (t) => truth.words.findIndex(([a, b]) => t > a + 0.03 && t < b - 0.03); const [wo, wi] = [word(j.out_s), word(j.in_s)]; const sameWord = wo >= 0 && wi >= 0 && Math.abs((j.out_s - truth.words[wo][0]) - (j.in_s - truth.words[wi][0])) < 0.04 && Math.abs((truth.words[wo][1] - truth.words[wo][0]) - (truth.words[wi][1] - truth.words[wi][0])) < 0.06 && sungAs(o.b) === sungAs(i.b);
  const drums = alone(o.b) && alone(i.b); if (spec?.beatless || (drums && Math.abs(Math.abs(beats) - 2) < 0.12)) beats = 0;
  // At the start of a bar what counts is that the song goes from that chord to this one somewhere: the bar before is the same on both sides.
  const turns = o.at < 0.1 && i.at < 0.1 && o.k > 0 && i.k > 0 && chord(o, -1) === chord(i, -1);
  return { beats_off: round(beats, 100), follows: drums || chord(o, 0) === chord(i, 0) || (o.at > 0.8 && chord(o, 1) === chord(i, 1)) || (i.at < 0.2 && o.at > 0.8 && chord(o, 1) === chord(i, 0)) || turns, word_cut: (wo >= 0 || wi >= 0) && !sameWord, from: `${o.b.label}${o.b.section}.${o.b.in_section}`, to: `${i.b.label}${i.b.section}.${i.b.in_section}` };
}
// Where a song that begins later begins: how many beats from the first of a bar, and whether four bars begin there.
const beginsOn = (truth, t) => { const k = Math.max(0, truth.bars.findLastIndex((b) => b.t <= t + 0.12)); const [a, b] = [truth.bars[k], truth.bars[k + 1]]; const len = b ? b.t - a.t : 2; const at = (t + 0.015 - a.t) / len; const off = Math.min(Math.abs(at), Math.abs(1 - at)) * truth.meter; return { beats_off: round(off, 100), four: off < 0.15 && (at > 0.5 ? b ?? a : a).in_section % 4 === 0 }; };
const isBig = (truth, t) => { const most = Math.max(...truth.sections.map((s) => s.energy)); return truth.sections.some((s, i) => i && s.energy >= most - 0.11 && truth.sections[i - 1].energy < s.energy - 0.1 && Math.abs(s.from - t) < 0.35); };

if (!isMainThread) parentPort.on('message', async ({ kind, job }) => { try { parentPort.postMessage({ done: await JOBS[kind](job) }); } catch (e) { parentPort.postMessage({ wrong: `${e.stack}`, job }); } });
else await main();

// Runs the jobs on `workers` workers; each answer is handed over as it comes.
function all(kind, jobs, workers, each) {
  return new Promise((done) => { const todo = [...jobs]; let left = jobs.length; if (!left) return done(); const next = (w) => { const job = todo.shift(); if (job) w.postMessage({ kind, job }); else w.terminate(); }; for (let i = 0; i < Math.min(workers, jobs.length); i++) { const w = new Worker(fileURLToPath(import.meta.url), { workerData: {} }); w.on('message', (m) => { left--; if (m.wrong) console.error(m.wrong, JSON.stringify(m.job)?.slice(0, 200)); else each(m.done, left); if (!left) { w.terminate(); done(); } else next(w); }); next(w); } });
}

async function main() {
  const args = process.argv.slice(2); const has = (k) => args.includes(`--${k}`); const opt = (k) => { const i = args.indexOf(`--${k}`); return i >= 0 ? args[i + 1] : undefined; }; const workers = Number(opt('workers') ?? 4);
  if (has('make')) {
    const dir = path.resolve(opt('make')); fs.mkdirSync(dir, { recursive: true }); instruments(); const again = Number(opt('again') ?? 0); const jobs = STYLES.filter((s) => !opt('only') || s.name.includes(opt('only'))).flatMap((s) => [false, true].map((sampled) => ({ style: s.name, again, sampled, dir }))); await all('make', jobs, workers, (n) => console.log(n)); return;
  }
  if (has('teach')) return teach({ workers, save: opt('save'), rows: opt('rows'), only: opt('only'), quick: has('quick'), recordings: opt('with') && path.resolve(opt('with')) });
  if (has('joins')) return joins({ dir: path.resolve(opt('joins')), workers, only: opt('only'), set: has('all') ? 'all' : has('aside') ? 'aside' : 'built', rows: opt('rows'), model: JSON.parse(fs.readFileSync(opt('listener') ?? MODEL, 'utf8')) });
  if (has('prove')) return prove({ dir: path.resolve(opt('prove')), workers, only: opt('only'), json: opt('json'), model: JSON.parse(fs.readFileSync(opt('listener') ?? MODEL, 'utf8')) });
  if (has('songs')) return ask({ dir: path.resolve(opt('songs')), workers, asks: opt('length') ? [{ length: Number(opt('length')), ...(opt('big-at') ? { big_at: Number(opt('big-at')) } : {}) }] : [], how: (opt('how') ?? 'beat,bar,cut0').split(','), only: opt('only'), set: has('all') ? 'all' : has('aside') ? 'aside' : 'built', keep: opt('keep'), json: opt('json'), model: JSON.parse(fs.readFileSync(opt('listener') ?? MODEL, 'utf8')) });
  console.error('usage: node scripts/song-cut-eval.mjs --make <folder> | --teach | --joins <folder> | --prove <folder> | --songs <folder>   (the top of the file says more)'); process.exitCode = 2;
}

// ---------- teaching and proving the listener ----------

async function teach({ workers, save, rows: kept, only, quick, recordings }) {
  let pieces = []; instruments();
  if (kept && fs.existsSync(kept)) { for await (const l of readline.createInterface({ input: fs.createReadStream(kept) })) pieces.push(JSON.parse(l)); } else {
    const jobs = STYLES.filter((s) => !only || only.split(',').includes(s.name)).flatMap((s) => (s.aside ? [[2100, false], [2200, true], [2300, true]] : [[1100, false], [1200, true], [1300, true]]).map(([seed, sampled]) => ({ style: s.name, seed, sampled, plain: quick ? 1 : 6, times: 1, ...(quick ? { kinds: ['good', 'half'] } : {}) }))).filter((j) => !quick || !j.sampled); await all('clues', jobs, workers, (p, left) => { pieces.push(...p); console.error(`${left} songs left`); }); if (recordings) { const files = songsOf(recordings, null, 'all'); await knownOf(files[0].file); await all('taught', files.map(({ file }) => ({ file, times: quick ? 1 : 10 })), workers, (p, left) => { pieces.push(...p); console.error(`${left} recordings left`); }); }
    if (kept) { const to = fs.openSync(kept, 'w'); for (const p of pieces) fs.writeSync(to, `${JSON.stringify(p)}\n`); fs.closeSync(to); } }
  const aside = new Set(STYLES.filter((s) => s.aside).map((s) => s.name)); const mine = pieces.filter((p) => !aside.has(p.style)); const other = pieces.filter((p) => aside.has(p.style)); const scale = scaleOf(mine.flatMap((p) => p.rows.filter((r) => r[1] === 'beat').map((r) => r.slice(3)))); const clean = (p, r) => rowOf(r.slice(3), p.usual, scale); const cleanAll = (p, r) => rowOf(r.slice(1), p.usual, scale);
  // The good joins are not shown to it as joins, nor as anything else: whether it hears them is asked below.
  // With --rows each of the five is kept beside them, so that what was cut off goes on where it was.
  const fitAt = (name) => (kept ? `${path.resolve(kept).replace(/\.\w+$/, '')}-${name}.json` : null); const fit = (list, name) => { const at = fitAt(name); if (at && fs.existsSync(at)) return JSON.parse(fs.readFileSync(at, 'utf8')); const m = fitted(list); if (at) fs.writeFileSync(at, JSON.stringify(m)); return m; };
  const fitted = (list) => { const use = (hard) => { const x = []; const y = []; for (const p of list) { if (p.kind === 'good') continue; for (const r of p.rows) { x.push(clean(p, r)); y.push(r[0]); } for (const h of hard.get(p) ?? []) { x.push(h); y.push(0); } } const pos = y.reduce((a, b) => a + b, 0); return learn(x, y, { weight: Math.min(12, (0.25 * (y.length - pos)) / pos) }); }; let m = use(new Map()); const hard = new Map(); for (let k = 0; k < 2; k++) { for (const p of list) if (p.all) { const s = p.all.map((r) => [oddness(m, cleanAll(p, r)), r]).sort((a, b) => b[0] - a[0]).slice(0, 12).map(([, r]) => cleanAll(p, r)); hard.set(p, [...(hard.get(p) ?? []), ...s]); } m = use(hard); } return m; };
  const heard = (m, p) => Math.max(...p.rows.filter((r) => r[0]).map((r) => oddness(m, clean(p, r)))); const like = (m, p) => { const by = new Map(); for (const r of p.rows) if (r[1].includes(':')) by.set(r[1], Math.max(by.get(r[1]) ?? -99, oddness(m, clean(p, r)))); return [...by].map(([k, v]) => [k.split(':')[0], v]); };
  // Where it begins to say "joined": of the places where a join of these kinds would be made, but nobody made one, it says it of one in fifty, in made songs and
  // in recordings alike. Taken from songs it was not taught on.
  const groups = [false, true].map((rec) => ({ rec, calm: [], own: [] })).filter((g) => mine.some((p) => !!p.recording === g.rec)); const styles = groups.flatMap((g) => [...new Set(mine.filter((p) => !!p.recording === g.rec).map((p) => p.style))].map((style, i) => ({ style, turn: i % 4 }))); const turnOf = new Map(styles.map((x) => [x.style, x.turn])); for (let k = 0; k < 4; k++) { const m = fit(mine.filter((p) => turnOf.get(p.style) !== k), `without-${k + 1}`); for (const p of mine.filter((q) => turnOf.get(q.style) === k)) { const g = groups.find((x) => x.rec === !!p.recording); if (p.kind === null) g.calm.push(...like(m, p)); else g.own.push([p.kind, heard(m, p)]); } console.error(`taught ${k + 1} of 5`); } const line = Math.max(...groups.map((g) => at(g.calm.map(([, v]) => v), 0.98))); const model = { ...fit(mine, 'all'), scale: scale.map((v) => Number(v.toPrecision(4))) }; model.line = round(line);
  const table = (rows, uncut, title) => { console.log(`\n${title}`); console.log(`  the same places in pieces that nobody cut: ${uncut.length}, of which it takes ${uncut.filter(([, v]) => v > line).length} for joined (${round(100 * share(uncut, ([, v]) => v > line), 10)} in 100)`); for (const k of ['good', ...Object.keys(BAD_JOINS)]) { const v = rows.filter(([q]) => q === k).map(([, o]) => o); const u = uncut.filter(([q]) => q === k); if (v.length) console.log(`  ${k.padEnd(8)} ${String(Math.round(100 * share(v, (o) => o > line))).padStart(3)} in 100 of ${v.length} found, ${String(round(100 * (share(u, ([, o]) => o > line) ?? 0), 10)).padStart(4)} in 100 of ${u.length} where none was made   ${k === 'good' ? 'joined where the song is known to be the same, between words' : BAD_JOINS[k]}`); } const bad = rows.filter(([q]) => q !== 'good'); console.log(`  all bad  ${Math.round(100 * share(bad, ([, o]) => o > line))} in 100 of ${bad.length}`); };
  for (const g of groups) table(g.own, g.calm, `${g.rec ? 'Recordings' : 'Styles it was built on'}, each heard by a listener that was not taught with it:`); table(other.filter((p) => p.kind !== null).map((p) => [p.kind, heard(model, p)]), other.filter((p) => p.kind === null).flatMap((p) => like(model, p)), 'Styles kept aside:');
  const used = new Map(); const walk = (t) => { if (t.l) { used.set(t.d, (used.get(t.d) ?? 0) + 1); walk(t.l); walk(t.r); } }; model.trees.forEach(walk); console.log(`\nwhat it goes by: ${[...used].sort((a, b) => b[1] - a[1]).slice(0, 10).map(([d, n]) => `${CLUES[d % CLUES.length]}${d < CLUES.length ? '' : ' for this song'} ${n}`).join(', ')}`);
  if (save !== undefined) { const slim = (t) => (t.l ? { d: t.d, at: round(t.at, 1e4), l: slim(t.l), r: slim(t.r) } : { v: round(t.v, 1e4) }); const file = save && !save.startsWith('--') ? path.resolve(save) : MODEL; fs.writeFileSync(file, `${JSON.stringify({ ...model, base: round(model.base), trees: model.trees.map(slim) })}\n`); console.log(`kept in ${file}`); }
}

// ---------- asking for lengths ----------

function songsOf(dir, only, set) { return fs.readdirSync(dir).filter((f) => /\.(wav|mp3|m4a|aif|aiff|flac|caf)$/i.test(f)).filter((f) => !only || only.split(',').some((o) => f.includes(o))).map((f) => { const m = path.join(dir, f.replace(/\.\w+$/, '.json')); return { file: path.join(dir, f), meta: fs.existsSync(m) ? JSON.parse(fs.readFileSync(m, 'utf8')) : null }; }).filter(({ meta }) => !meta || set === 'all' || !!meta.aside === (set === 'aside')); }

function wrong(j) { return j.beats_off !== undefined && (Math.abs(j.beats_off) > 0.12 || !j.follows || j.word_cut); }
async function joins({ dir, workers, only, set, rows: to, model }) {
  const files = songsOf(dir, only, set); await knownOf(files[0].file); const rows = []; await all('joins', files.map((f) => ({ ...f, model })), workers, (r, left) => { rows.push(...r); console.error(`${left} songs left`); }); if (to) fs.writeFileSync(to, JSON.stringify({ line: model.line, rows }));
  console.log(`${rows.length} joins of ${files.length} songs (${set}). By how likely it says that a join is heard: how often the listener finds it, how often it is wrong by what is true of the song, and either.`); for (const [a, b] of [[0, 0.05], [0.05, 0.1], [0.1, 0.25], [0.25, 0.5], [0.5, 0.75], [0.75, 1.01]]) { const l = rows.filter((r) => riskOf(r.cost) >= a && riskOf(r.cost) < b); const pc = (f) => (l.length ? String(Math.round(100 * share(l, f))) : '-').padStart(4); console.log(`  ${String(Math.round(a * 100)).padStart(3)} to ${String(Math.min(100, Math.round(b * 100))).padEnd(4)} in 100: ${String(l.length).padStart(4)} joins, ${pc((r) => r.odd > model.line)} found, ${pc(wrong)} wrong, ${pc((r) => r.odd > model.line || wrong(r))} either`); }
}

async function prove({ dir, workers, only, json, model }) {
  const files = songsOf(dir, only, 'all'); if (!files.length) { console.error(`no songs in ${dir}`); process.exitCode = 2; return; } await knownOf(files[0].file); const songs = []; await all('prove', files.map(({ file }) => ({ file, model })), workers, (s, left) => { songs.push(s); console.error(`${left} songs left, ${s.song}`); }); const rows = songs.flatMap((s) => s.rows); if (json) fs.writeFileSync(json, JSON.stringify({ line: model.line, songs }));
  const pc = (l, f) => (l.length ? String(Math.round(100 * share(l, f))) : '-').padStart(4); const heard = (v) => v > model.line; const say = (what, l, about) => console.log(`  ${what.padEnd(8)} ${pc(l, (r) => heard(r.odd))} in 100 of ${String(l.length).padStart(3)} found, ${pc(l.flatMap((r) => r.uncut), heard)} in 100 of the same places where nobody cut   ${about}`);
  console.log(`${files.length} songs, ${rows.length} joins.`); for (const k of ['good', ...Object.keys(BAD_JOINS)]) { const l = rows.filter((r) => r.kind === k); if (l.length) say(k, l, OF_RECORDINGS[k]); } const bad = rows.filter((r) => r.kind !== 'good'); say('all bad', bad, ''); for (const s of songs.sort((a, b) => a.song.localeCompare(b.song))) say(s.song.slice(-34).padEnd(36), s.rows.filter((r) => r.kind !== 'good'), '');
}

async function ask({ dir, workers, asks, how, only, set, keep, json, model }) {
  if (keep) fs.mkdirSync(keep, { recursive: true }); const files = songsOf(dir, only, set); if (!files.length) { console.error(`no songs in ${dir}`); process.exitCode = 2; return; }
  await knownOf(files[0].file); const songs = []; await all('asks', files.map((f) => ({ ...f, how, model, asks, keep: keep && path.resolve(keep) })), workers, (s, left) => { songs.push(s); console.error(`${left} songs left, ${s.song}`); }); const rows = songs.flatMap((s) => s.rows); if (json) fs.writeFileSync(json, JSON.stringify({ line: model.line, songs }));
  const pc = (v) => (v === null ? '-' : `${Math.round(100 * v)}`); console.log(`${files.length} songs (${set}), ${rows.length / how.length} asks.`); console.log(['', ...how].join('\t'));
  const line = (what, f) => console.log([what.padEnd(58), ...how.map((h) => f(rows.filter((r) => r.how === h)))].join('\t')); const made = (list) => list.filter((r) => r.length !== null); const joins = (list) => made(list).flatMap((r) => r.joins);
  line('asks that gave something', (l) => `${made(l).length}/${l.length}`); line('  of these, begun at another part of the song', (l) => `${made(l).filter((r) => r.later).length}`); line('  of these, in the middle of a part', (l) => `${made(l).filter((r) => r.begins?.how === 'bar').length}`); line('  of the others, something near it was offered', (l) => `${l.filter((r) => r.nearest).length}/${l.length - made(l).length}`); line('  ways to choose from, on average', (l) => round(mean(made(l).map((r) => r.ways)), 10)); line('in 100 of these, a join is found by ear', (l) => pc(share(made(l), (r) => r.joins.some((j) => j.odd > model.line)))); line('in 100 joins, found by ear', (l) => pc(share(joins(l), (j) => j.odd > model.line))); line('  the same places in the song as it is, nobody having cut it', (l) => pc(share(joins(l).flatMap((j) => j.uncut ?? []), (v) => v > model.line))); line('in 100, the oddest moment of the whole is a join', (l) => pc(share(made(l).filter((r) => r.oddest && r.joins.length), (r) => r.joins.some((j) => Math.abs(j.at_s - r.oddest.at_s) < 0.35)))); line('joins in one, on average', (l) => round(mean(made(l).map((r) => r.joins.length)), 100)); line('seconds from the length asked, half / nine in ten', (l) => `${round(at(made(l).map((r) => Math.abs(r.off_s)), 0.5), 100)} / ${round(at(made(l).map((r) => Math.abs(r.off_s)), 0.9), 100)}`);
  const big = (l) => l.filter((r) => r.ask.big_at); line('big moments asked, given', (l) => `${big(l).filter((r) => r.big).length}/${big(l).length}`); line('seconds from the second asked, half / nine in ten', (l) => { const v = big(l).filter((r) => r.big).map((r) => Math.abs(r.big.at_s - r.big.asked)); return `${round(at(v, 0.5), 100)} / ${round(at(v, 0.9), 100)}`; });
  if (rows.some((r) => r.joins?.some((j) => j.beats_off !== undefined))) { const t = (l) => joins(l).filter((j) => j.beats_off !== undefined); console.log('by what is true of the songs, in 100 joins:'); line('  beats of the bar lost or doubled', (l) => pc(share(t(l), (j) => Math.abs(j.beats_off) > 0.12))); line('  another harmony than follows there', (l) => pc(share(t(l), (j) => !j.follows))); line('  a sung word cut', (l) => pc(share(t(l), (j) => j.word_cut))); line('  none of the three', (l) => pc(share(t(l), (j) => Math.abs(j.beats_off) <= 0.12 && j.follows && !j.word_cut))); line('big moments that are where the song is written big', (l) => pc(share(big(l).filter((r) => r.big), (r) => r.big.is_big))); line('of those begun later, in 100 on the first beat of a bar', (l) => pc(share(made(l).filter((r) => r.begins), (r) => r.begins.beats_off < 0.15))); line('  where four bars begin', (l) => pc(share(made(l).filter((r) => r.begins), (r) => r.begins.four))); line('its own last chord kept, in 100', (l) => pc(share(made(l).filter((r) => r.last_chord !== undefined), (r) => r.last_chord))); }
  const worst = made(rows.filter((r) => r.how === 'cut0')).filter((r) => r.joins.some((j) => j.odd > model.line)); for (const r of worst.slice(0, 40)) console.log(`found: ${r.song} ${r.ask.length} s${r.ask.big_at ? ` big at ${r.ask.big_at}` : ''}: ${r.joins.map((j) => `${j.at_s} (${j.out_s} to ${j.in_s}, ${j.from ?? ''} to ${j.to ?? ''}) odd ${j.odd}, it said ${j.cost}`).join('; ')}`);
}
