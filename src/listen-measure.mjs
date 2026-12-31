// Measurements of a clip's sound as it is heard, from the mix and its three stems (speech, music,
// effects), as numbers only: no samples are kept. Each signal is mono float32 at 48 kHz, pushed in
// chunks of any size; the meter keeps its filter state across chunks, so the result is the same
// however the sound arrives.
//
// Loudness follows ITU-R BS.1770: K-weighting (the high shelf, then the high pass, at 48 kHz), mean
// squares over 100 ms blocks, momentary loudness over four blocks (400 ms) every 100 ms, and
// integrated loudness gated at -70 LUFS and then 10 LU under the mean of what passed.
//
// The music's settled level is the median of its momentary loudness at or above its 95th
// percentile minus 10 dB: a clip heard live has no known plateau. Its entry is the first of 10
// momentary values in a row within 20 dB of settled, and its rise the time from there to the first
// 10 in a row within 2 dB. Under voices is speech against music, integrated from the end of the
// rise to the end; under voices and effects is speech plus effects against music. Every later time
// the music goes out (10 values in a row under settled minus 20 dB) and comes back is an entry too. Momentary times
// are the end of each 400 ms window; first sound is the start of the first 100 ms block of the mix
// above -70 LUFS. Every time counts from the start of the sound measured.
export const RATE = 48000;
export const BLOCK = 4800;
const STEP_S = BLOCK / RATE;
const WINDOW = 4;
const ABSOLUTE_GATE = -70;
const RELATIVE_GATE = -10;
const RUN = 10;
const FLOOR = -120;
// BS.1770 K-weighting at 48 kHz: [b0, b1, b2, a1, a2] of each biquad.
const K = [
  [1.53512485958697, -2.69169618940638, 1.19839281085285, -1.69065929318241, 0.73248077421585],
  [1, -2, 1, -1.99004745483398, 0.99007225036621],
];

const lufs = (ms) => (ms > 0 ? -0.691 + 10 * Math.log10(ms) : -Infinity);
const r2 = (x) => (Number.isFinite(x) ? Math.round(x * 100) / 100 : null);
const r1 = (x) => (Number.isFinite(x) ? Math.round(x * 10) / 10 : null);

// One signal's 100 ms K-weighted mean squares, from chunks pushed in order.
export function createMeter() {
  const z = K.map(() => [0, 0]);
  const blocks = [];
  let sum = 0;
  let n = 0;
  return {
    blocks,
    push(chunk) {
      for (let i = 0; i < chunk.length; i++) {
        let x = chunk[i];
        // Each biquad in transposed direct form II.
        for (let k = 0; k < K.length; k++) {
          const [b0, b1, b2, a1, a2] = K[k];
          const s = z[k];
          const y = b0 * x + s[0];
          s[0] = b1 * x - a1 * y + s[1];
          s[1] = b2 * x - a2 * y;
          x = y;
        }
        sum += x * x;
        if (++n === BLOCK) { blocks.push(sum / BLOCK); sum = 0; n = 0; }
      }
    },
  };
}

// Momentary loudness of each 400 ms window, every 100 ms: the first ends at 0.4 s.
export function momentary(blocks) {
  const out = [];
  for (let i = WINDOW - 1; i < blocks.length; i++) {
    let s = 0;
    for (let j = i - WINDOW + 1; j <= i; j++) s += blocks[j];
    out.push(lufs(s / WINDOW));
  }
  return out;
}
export const momentaryTime = (k) => (k + WINDOW) * STEP_S;

// Integrated loudness of the blocks from `from` on, or null when nothing passes the gate.
export function integrated(blocks, from = 0) {
  const ms = [];
  for (let i = Math.max(0, from) + WINDOW - 1; i < blocks.length; i++) {
    let s = 0;
    for (let j = i - WINDOW + 1; j <= i; j++) s += blocks[j];
    ms.push(s / WINDOW);
  }
  const passed = ms.filter((v) => lufs(v) > ABSOLUTE_GATE);
  if (!passed.length) return null;
  const rel = lufs(passed.reduce((a, b) => a + b, 0) / passed.length) + RELATIVE_GATE;
  const kept = passed.filter((v) => lufs(v) > rel);
  return kept.length ? lufs(kept.reduce((a, b) => a + b, 0) / kept.length) : null;
}

// The settled level of a momentary series, or null when it never rises above the absolute gate.
export function settledLevel(m) {
  const vals = m.filter(Number.isFinite).sort((a, b) => a - b);
  if (!vals.length) return null;
  const p95 = vals[Math.max(0, Math.ceil(0.95 * vals.length) - 1)];
  if (p95 <= ABSOLUTE_GATE) return null;
  const top = vals.filter((v) => v >= p95 - 10);
  const mid = top.length >> 1;
  return top.length % 2 ? top[mid] : (top[mid - 1] + top[mid]) / 2;
}

// The index of the first of RUN values in a row at or above level, or -1.
function firstRun(m, level) {
  let run = 0;
  for (let i = 0; i < m.length; i++) {
    run = m[i] >= level ? run + 1 : 0;
    if (run === RUN) return i - RUN + 1;
  }
  return -1;
}

// Entry and rise of a momentary series against its settled level, as indexes into the series.
export function entryAndRise(m, settled) {
  if (settled === null) return null;
  const entry = firstRun(m, settled - 20);
  const full = firstRun(m, settled - 2);
  if (entry < 0 || full < 0) return null;
  return { entry, full };
}

// Every time the music comes in: the first of RUN values in a row within 20 dB of settled after it
// was out (from the start, or RUN values in a row under that), the rise from there to the first RUN
// in a row within 2 dB before it goes out again (null if it never gets there), and when it goes
// out (null if it stays to the end). Indexes into the series.
export function entries(m, settled) {
  if (settled === null) return [];
  const out = [];
  const lo = settled - 20;
  let cur = null;
  let above = 0;
  let below = RUN;
  let full = 0;
  for (let i = 0; i < m.length; i++) {
    const inside = m[i] >= lo;
    above = inside ? above + 1 : 0;
    below = inside ? 0 : below + 1;
    if (!cur && above >= RUN && below === 0) {
      cur = { entry: i - RUN + 1, full: null, leaves: null };
      full = 0;
      for (let j = cur.entry; j <= i; j++) full = m[j] >= settled - 2 ? full + 1 : 0;
      out.push(cur);
    } else if (cur) {
      full = m[i] >= settled - 2 ? full + 1 : 0;
      if (below >= RUN) { cur.leaves = i - RUN + 1; cur = null; }
    }
    if (cur && cur.full === null && full >= RUN) cur.full = i - RUN + 1;
  }
  return out;
}

// The loudness of each whole second of blocks.
export function perSecond(blocks) {
  const per = Math.round(1 / STEP_S);
  const out = [];
  for (let i = 0; i + per <= blocks.length; i += per) {
    let sum = 0;
    for (let j = i; j < i + per; j++) sum += blocks[j];
    out.push(lufs(sum / per));
  }
  return out;
}

// The numbers of one clip from the meters of its mix and stems (rest: speech plus effects, summed
// as samples before metering).
export function measureClip({ mix, speech = null, music = null, sfx = null, rest = null }) {
  if (!music) return measureMix(mix);
  const n = Math.min(...[mix, speech, music, sfx, rest].map((b) => b.length));
  const cut = (b) => b.slice(0, n);
  const [bm, bs, bu, bx, br] = [mix, speech, music, sfx, rest].map(cut);
  const series = { mix: momentary(bm), speech: momentary(bs), music: momentary(bu), sfx: momentary(bx) };
  const first = bm.findIndex((v) => lufs(v) > ABSOLUTE_GATE);
  const settled = settledLevel(series.music);
  const er = entryAndRise(series.music, settled);
  let entry = null;
  if (er) {
    const from = er.full + WINDOW;
    const voice = integrated(bs, from);
    const voices = integrated(br, from);
    const tune = integrated(bu, from);
    entry = {
      entry_s: r1(momentaryTime(er.entry)), rise_s: r1(momentaryTime(er.full) - momentaryTime(er.entry)),
      under_voices_db: voice !== null && tune !== null ? r2(voice - tune) : null,
      under_voices_and_effects_db: voices !== null && tune !== null ? r2(voices - tune) : null,
    };
  }
  const t = (k) => (k === null ? null : r1(momentaryTime(k)));
  const all = entries(series.music, settled).map((e) => ({ entry_s: t(e.entry), rise_s: e.full === null ? null : r1(momentaryTime(e.full) - momentaryTime(e.entry)), leaves_s: t(e.leaves) }));
  const out = (v) => (Number.isFinite(v) ? Math.max(FLOOR, r2(v)) : FLOOR);
  return {
    seconds: r1(n * STEP_S),
    first_sound_s: first >= 0 ? r1(first * STEP_S) : null,
    music: {
      settled_lufs: r2(settled), entry_s: entry?.entry_s ?? null, rise_s: entry?.rise_s ?? null,
      under_voices_db: entry?.under_voices_db ?? null, under_voices_and_effects_db: entry?.under_voices_and_effects_db ?? null,
      entries: all,
    },
    integrated: { mix: r2(integrated(bm)), speech: r2(integrated(bs)), music: r2(integrated(bu)), sfx: r2(integrated(bx)) },
    loudness: {
      t0: r1(momentaryTime(0)), step: STEP_S, unit: 'LUFS momentary',
      mix: series.mix.map(out), speech: series.speech.map(out), music: series.music.map(out), sfx: series.sfx.map(out),
    },
    // The loudness of each whole second (ten blocks), from 0 s: a short view of the same series.
    seconds_loudness: { t0: 0, step: 1, unit: 'LUFS per second', mix: perSecond(bm).map(out), speech: perSecond(bs).map(out), music: perSecond(bu).map(out), sfx: perSecond(bx).map(out) },
  };
}
// Sound that was not split: how loud all of it is, and nothing of what in it is music or a voice, which nobody knows then.
function measureMix(mix) {
  const out = (v) => (Number.isFinite(v) ? Math.max(FLOOR, r2(v)) : FLOOR); const first = mix.findIndex((v) => lufs(v) > ABSOLUTE_GATE);
  return {
    seconds: r1(mix.length * STEP_S), first_sound_s: first >= 0 ? r1(first * STEP_S) : null, music: null, integrated: { mix: r2(integrated(mix)) },
    loudness: { t0: r1(momentaryTime(0)), step: STEP_S, unit: 'LUFS momentary', mix: momentary(mix).map(out) },
    seconds_loudness: { t0: 0, step: 1, unit: 'LUFS per second', mix: perSecond(mix).map(out) },
  };
}
