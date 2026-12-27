#!/usr/bin/env node
// Score the music analysis on synthetic songs with known beats, downbeats, tempo, sections, stops,
// lifts and drops (src/music-eval.mjs), as ingest runs it: each case written as a WAV, decoded and
// analysed by cut0-extract music. Beats are scored as mir_eval scores them (F-measure at 70 ms,
// continuity CMLt and AMLt, the first 5 s left out), tempo as the share of time within 4 percent
// (acc1, and acc2 also at double, triple, half and a third), sections at 0.5 s and 3 s. The core
// cases are the ones the analysis was designed on; the stress and stress-2 cases are harder ones
// that show where it breaks. Both were held out while it was designed and have been used to check
// changes to it, so neither is held out. The songs are ten whole ones with one tempo each, of which a part counts as
// easily at twice or half of it.
// Prints a table, then the cases that miss. Builds the Swift tool into cut0-bin in the system's
// temporary folder, kept there and used again while its source is the same; the WAVs go to a
// temporary folder of their own, deleted after.
//
//   node scripts/music-eval.mjs [--set core|stress|stress-2|songs|all] [--rate 44100] [--channels 1|2] [--cases click-120,song] [--json]
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createExtractor } from '../src/extract.mjs';
import { CASES, STRESS, STRESS_2, SONGS, makeCase, writeWav, scoreCase } from '../src/music-eval.mjs';

const args = process.argv.slice(2);
const opt = (k) => { const i = args.indexOf(`--${k}`); return i >= 0 ? args[i + 1] : undefined; };
const rate = Number(opt('rate') ?? 44100);
const channels = Number(opt('channels') ?? 1);
const set = opt('set') ?? 'all';
const names = opt('cases')?.split(',');
const all = [...CASES.map((c) => ({ ...c, set: 'core' })), ...STRESS.map((c) => ({ ...c, set: 'stress' })), ...STRESS_2.map((c) => ({ ...c, set: 'stress-2' })), ...SONGS.map((c) => ({ ...c, set: 'songs' }))];
const unknown = names?.find((n) => !all.some((c) => c.name === n));
if (!Number.isInteger(rate) || rate < 8000 || rate > 192000 || ![1, 2].includes(channels) || !['core', 'stress', 'stress-2', 'songs', 'all'].includes(set) || unknown) {
  console.error(`usage: node scripts/music-eval.mjs [--set core|stress|stress-2|songs|all] [--rate 44100] [--channels 1|2] [--cases ${all.map((c) => c.name).join(',')}] [--json]`);
  process.exit(2);
}

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cut0-music-eval-'));
const rows = [];
try {
  const ex = createExtractor({ workDir: path.join(dir, 'work') });
  for (const c of all.filter((x) => (set === 'all' || x.set === set) && (!names || names.includes(x.name)))) {
    const { truth, channels: signal } = makeCase(c, { rate, channels });
    const file = path.join(dir, `${c.name}.wav`);
    writeWav(file, signal, rate);
    const out = await ex.music(file, { key: c.name });
    fs.rmSync(file);
    rows.push({ case: c.name, set: c.set, about: c.about, score: scoreCase(truth, out), bpm: out.tempo?.bpm ?? null, confidence: out.tempo?.confidence ?? null, curve: out.tempo?.curve ?? [], meter: out.meter, downbeat_confidence: out.downbeat_confidence, no_beat: out.no_beat, wall_s: out.wall_s });
  }
} finally {
  fs.rmSync(dir, { recursive: true, force: true });
}

if (args.includes('--json')) {
  console.log(JSON.stringify({ rate, channels, cases: rows }, null, 2));
} else {
  const f = (v) => (v === undefined || v === null ? '-' : typeof v === 'number' ? (Math.round(v * 1000) / 1000).toString() : String(v));
  const pr = (x) => (x ? `${f(x.precision)}/${f(x.recall)}` : '-');
  console.log(['case', 'set', 'beat_f', 'offset_ms', 'cmlt', 'amlt', 'acc1', 'acc2', 'bpm', 'conf', 'downbeat_f', 'meter', 'sections_3s_p/r', 'stops_p/r', 'lifts_p/r', 'drops_p/r', 'wall_s'].join('\t'));
  for (const r of rows) {
    const s = r.score;
    console.log([r.case, r.set, f(s.beats?.f), s.beats?.offset === null || s.beats?.offset === undefined ? '-' : (s.beats.offset * 1000).toFixed(1), f(s.beats?.cmlt), f(s.beats?.amlt), f(s.tempo?.acc1), f(s.tempo?.acc2), r.bpm === null ? `none (${r.no_beat})` : f(r.bpm), f(r.confidence),
      f(s.downbeats?.f), s.meter === undefined ? '-' : s.meter ? `${r.meter} ok` : `${r.meter} wrong`, pr(s.sections?.at_3), pr(s.stops), pr(s.lifts), pr(s.drops), f(r.wall_s)].join('\t'));
  }
  const mean = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
  console.log(`\nat ${rate} Hz, ${channels === 1 ? 'mono' : 'stereo'}:`);
  for (const g of ['core', 'stress', 'stress-2', 'songs']) {
    const beat = rows.filter((r) => r.set === g && r.score.beats);
    if (beat.length) console.log(`${g}: ${beat.length} cases with beats, mean beat F ${f(mean(beat.map((r) => r.score.beats.f)))}, mean tempo acc1 ${f(mean(beat.map((r) => r.score.tempo.acc1)))}, mean downbeat F ${f(mean(beat.map((r) => r.score.downbeats.f)))}.`);
  }
  const misses = rows.filter((r) => (r.score.beats && r.score.beats.f < 0.95) || (r.score.tempo && r.score.tempo.acc1 < 0.95) || (r.score.downbeats && r.score.downbeats.f < 0.95)
    || r.score.meter === false || r.score.no_beat === false || r.score.no_marks === false || ['sections', 'stops', 'lifts', 'drops'].some((k) => r.score[k] && (r.score[k].f ?? r.score[k].at_3?.f) < 1));
  for (const r of misses) console.log(`miss: ${r.case}: ${r.about}`);
  if (!misses.length) console.log('no case misses.');
}
