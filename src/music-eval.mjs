// The music analysis, measured: synthetic songs with known beats, downbeats, tempo, sections, stops,
// lifts and drops, written as WAV files, and the standard scores. Used by test/music.test.mjs and
// scripts/music-eval.mjs. Every signal is made here from sine tones and seeded noise; no real audio.
//
// Scores, as mir_eval defines them:
//   beats      F-measure with a 70 ms window (maximum one-to-one matching), and the continuity scores
//              CMLc, CMLt, AMLc and AMLt (phase and period within 17.5 percent; AML also accepts the
//              off-beats, double and half tempo). Beats in the first 5 s are left out of both lists.
//              Also the offset: the mean signed error of the matched beats (positive when late).
//   tempo      accuracy 1 (within 4 percent) and accuracy 2 (also at 2, 3, 1/2 or 1/3 of it), as the
//              ISMIR 2004 contest defined them, as the share of time the tempo curve is right.
//   sections   boundary hit rates with windows of 0.5 s and 3 s.
//   marks      stops, lifts and drops matched by time within 0.5 s; where there is no beat to find,
//              no sections or marks either.
import fs from 'node:fs';

export const BEAT_WINDOW = 0.07;
export const TRIM_S = 5;
export const TEMPO_TOLERANCE = 0.04;
export const MARK_WINDOW = 0.5;

// ---------- scores ----------

// The largest one-to-one matching of reference to estimated times with |r - e| <= window, as
// [reference, estimate] pairs. Each reference time's partners are a run of the sorted estimates,
// and the runs move forward together, so taking the earliest free partner in order gives a maximum
// matching.
export function pairs(ref, est, window) {
  const e = [...est].sort((a, b) => a - b);
  let j = 0;
  const out = [];
  for (const r of [...ref].sort((a, b) => a - b)) {
    while (j < e.length && e[j] < r - window - 1e-9) j++;
    if (j < e.length && e[j] <= r + window + 1e-9) out.push([r, e[j++]]);
  }
  return out;
}

export const matches = (ref, est, window) => pairs(ref, est, window).length;

export function fMeasure(ref, est, window) {
  if (!ref.length || !est.length) return { precision: 0, recall: 0, f: 0 };
  const n = matches(ref, est, window);
  const precision = n / est.length;
  const recall = n / ref.length;
  return { precision, recall, f: precision + recall ? (2 * precision * recall) / (precision + recall) : 0 };
}

// The reference beats and their metrical variations (mir_eval): as they are, the off-beats, double
// tempo, and the two halves.
function variations(ref) {
  const double = [];
  for (let i = 0; i < ref.length; i++) {
    double.push(ref[i]);
    if (i + 1 < ref.length) double.push((ref[i] + ref[i + 1]) / 2);
  }
  return [ref, double.filter((_, i) => i % 2 === 1), double, ref.filter((_, i) => i % 2 === 0), ref.filter((_, i) => i % 2 === 1)];
}

// mir_eval.beat.continuity, beat for beat: CMLc, CMLt, AMLc, AMLt.
export function continuity(ref, est, { phase: phaseMax = 0.175, period: periodMax = 0.175 } = {}) {
  if (ref.length < 2 || est.length < 2) return { cmlc: 0, cmlt: 0, amlc: 0, amlt: 0 };
  const cont = [];
  const total = [];
  for (const r of variations(ref)) {
    const n = Math.max(r.length, est.length);
    const used = new Array(n).fill(false);
    const ok = new Array(n).fill(0);
    for (let m = 0; m < est.length; m++) {
      let near = 0;
      for (let k = 1; k < r.length; k++) if (Math.abs(est[m] - r[k]) < Math.abs(est[m] - r[near])) near = k;
      if (used[near] || r.length < 2) continue;
      const diff = Math.abs(est[m] - r[near]);
      let refGap;
      let estGap;
      if (m === 0 || near === 0) {
        refGap = near + 1 < r.length ? r[near + 1] - r[near] : r[near] - r[near - 1];
        estGap = m + 1 < est.length ? est[m + 1] - est[m] : est[m] - est[m - 1];
      } else {
        refGap = r[near] - r[near - 1];
        estGap = est[m] - est[m - 1];
      }
      const phase = refGap ? diff / refGap : Infinity;
      const period = refGap ? Math.abs(1 - estGap / refGap) : Infinity;
      if (phase < phaseMax && period < periodMax) { used[near] = true; ok[m] = 1; }
    }
    let longest = 0;
    let run = 0;
    for (const x of ok) { run = x ? run + 1 : 0; longest = Math.max(longest, run); }
    cont.push(longest / n);
    total.push(ok.reduce((a, b) => a + b, 0) / n);
  }
  return { cmlc: cont[0], cmlt: total[0], amlc: Math.max(...cont), amlt: Math.max(...total) };
}

export function beatScores(ref, est, { trim = TRIM_S } = {}) {
  const r = ref.filter((t) => t >= trim);
  const e = est.filter((t) => t >= trim);
  const matched = pairs(r, e, BEAT_WINDOW);
  const offset = matched.length ? matched.reduce((sum, [a, b]) => sum + b - a, 0) / matched.length : null;
  return { ...fMeasure(r, e, BEAT_WINDOW), ...continuity(r, e), offset };
}

// The tempo at time t of a curve [[t, bpm], ...] (each value holds until the next).
export const tempoAt = (curve, t) => curve.reduce((v, [at, bpm]) => (at <= t + 1e-9 ? bpm : v), curve[0]?.[1] ?? null);

// Accuracy 1 and 2 as the share of times, every 0.5 s from `from` to `to`, at which the estimated
// tempo is within 4 percent of the reference (accuracy 2: or of 2, 3, 1/2 or 1/3 of it).
export function tempoScores(refCurve, estCurve, from, to) {
  if (!estCurve?.length) return { acc1: 0, acc2: 0 };
  let n = 0;
  let a1 = 0;
  let a2 = 0;
  const near = (x, y) => Math.abs(x - y) <= TEMPO_TOLERANCE * y;
  for (let t = from; t <= to + 1e-9; t += 0.5) {
    const r = tempoAt(refCurve, t);
    const e = tempoAt(estCurve, t);
    n++;
    if (near(e, r)) a1++;
    if ([1, 2, 3, 1 / 2, 1 / 3].some((k) => near(e, r * k))) a2++;
  }
  return { acc1: n ? a1 / n : 0, acc2: n ? a2 / n : 0 };
}

// Every score of one case: truth as a case gives it, result as the music analysis returns it.
export function scoreCase(truth, result) {
  const out = {};
  if (truth.beats) {
    out.beats = beatScores(truth.beats, result.beats ?? []);
    out.downbeats = fMeasure(truth.downbeats.filter((t) => t >= TRIM_S), (result.downbeats ?? []).filter((t) => t >= TRIM_S), BEAT_WINDOW);
    const end = truth.beats[truth.beats.length - 1];
    out.tempo = tempoScores(truth.tempo, result.tempo?.curve ?? [], Math.max(TRIM_S, truth.beats[0]), end);
    out.meter = result.meter === truth.meter;
  } else {
    out.no_beat = !(result.beats ?? []).length;
    out.no_marks = !(result.marks ?? []).length && !(result.sections ?? []).length;
  }
  const marks = (kinds) => (result.marks ?? []).filter((m) => kinds.includes(m.kind));
  if (truth.sections) {
    const est = (result.sections ?? []).slice(1).map((s) => s.t);
    out.sections = { at_0_5: fMeasure(truth.sections, est, 0.5), at_3: fMeasure(truth.sections, est, 3) };
  }
  if (truth.stops) out.stops = fMeasure(truth.stops.map(([a]) => a), marks(['stop', 'silence']).map((m) => m.t), MARK_WINDOW);
  if (truth.lifts) out.lifts = fMeasure(truth.lifts, marks(['lift', 'drop']).map((m) => m.t), MARK_WINDOW);
  if (truth.drops) out.drops = fMeasure(truth.drops, marks(['drop']).map((m) => m.t), MARK_WINDOW);
  return out;
}

// ---------- signals ----------

// Seeded noise (xorshift32), so every case is the same on every run.
function noiseSource(seed) {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13; s >>>= 0;
    s ^= s >>> 17;
    s ^= s << 5; s >>>= 0;
    return s / 2147483648 - 1;
  };
}

// A mono signal at `rate` to which sounds are added at times in seconds.
class Mix {
  constructor(rate, seconds, seed = 7) {
    this.rate = rate;
    this.x = new Float32Array(Math.round(rate * seconds));
    this.noise = noiseSource(seed);
  }

  // f(t) over [at, at + length), t in seconds from the sound's start.
  add(at, length, f) {
    const i0 = Math.max(0, Math.round(at * this.rate));
    const i1 = Math.min(this.x.length, Math.round((at + length) * this.rate));
    for (let i = i0; i < i1; i++) this.x[i] += f((i - at * this.rate) / this.rate);
  }

  // A metronome click: a short decaying tone.
  click(at, { freq = 1000, amp = 0.4 } = {}) {
    this.add(at, 0.03, (t) => amp * Math.exp(-t / 0.006) * Math.sin(2 * Math.PI * freq * t));
  }

  // A kick drum: a sine falling from 150 to 50 Hz, decaying.
  kick(at, amp = 0.8) {
    this.add(at, 0.4, (t) => amp * Math.exp(-t / 0.12) * Math.sin(2 * Math.PI * (50 * t + (100 * 0.03) * (1 - Math.exp(-t / 0.03)))));
  }

  // A snare: noise and a 190 Hz tone, decaying.
  snare(at, amp = 0.5) {
    this.add(at, 0.25, (t) => amp * (0.7 * this.noise() * Math.exp(-t / 0.06) + 0.5 * Math.sin(2 * Math.PI * 190 * t) * Math.exp(-t / 0.05)));
  }

  // A closed hi-hat: differenced noise (bright), short.
  hat(at, amp = 0.15) {
    let last = 0;
    this.add(at, 0.06, (t) => { const n = this.noise(); const v = n - last; last = n; return amp * v * Math.exp(-t / 0.015); });
  }

  // A held note or chord: sines with a second harmonic, 10 ms attack, a slow decay, 30 ms release.
  tone(at, length, freqs, amp = 0.1, { attack = 0.01, decay = 1.5 } = {}) {
    this.add(at, length, (t) => {
      const env = Math.min(1, t / attack) * Math.min(1, (length - t) / 0.03) * (0.6 + 0.4 * Math.exp(-t / decay));
      let v = 0;
      for (const f of freqs) v += Math.sin(2 * Math.PI * f * t) + 0.3 * Math.sin(4 * Math.PI * f * t);
      return (amp * env * v) / freqs.length;
    });
  }

  addNoise(amp) {
    for (let i = 0; i < this.x.length; i++) this.x[i] += amp * this.noise();
  }

  rms(from = 0, to = this.x.length) {
    let s = 0;
    for (let i = from; i < to; i++) s += this.x[i] * this.x[i];
    return Math.sqrt(s / Math.max(1, to - from));
  }
}

const CHORDS = [[261.63, 329.63, 392.0], [196.0, 246.94, 293.66], [220.0, 261.63, 329.63], [174.61, 220.0, 261.63]];
const ROOTS = [65.41, 98.0, 110.0, 87.31];

// Bars of a band from `at`: each part on or off, `beat` seconds a beat. Adds the beats and
// downbeats to `truth`. Returns the time after the last bar.
function band(mix, at, bars, beat, truth, { meter = 4, kick = true, snare = true, hats = true, bass = true, chords = true, swing = false, level = 1, bar0 = 0 } = {}) {
  let t = at;
  for (let b = 0; b < bars; b++) {
    const chord = (bar0 + b) % CHORDS.length;
    if (chords) mix.tone(t, meter * beat, CHORDS[chord], 0.12 * level);
    for (let k = 0; k < meter; k++) {
      const bt = t + k * beat;
      truth.beats.push(bt);
      if (k === 0) truth.downbeats.push(bt);
      const strong = meter === 3 ? k === 0 : k % 2 === 0;
      if (kick && strong) mix.kick(bt, 0.8 * level);
      if (snare && !strong) mix.snare(bt, 0.45 * level);
      if (hats) for (const off of [0, swing ? 2 / 3 : 1 / 2]) mix.hat(bt + off * beat, 0.15 * level);
      if (bass) mix.tone(bt, beat * 0.9, [ROOTS[chord]], 0.35 * level, { attack: 0.005, decay: 0.2 });
    }
    t += meter * beat;
  }
  return t;
}

const metronome = (bpm) => ({
  name: `click-${bpm}`, about: `a metronome at ${bpm} BPM, the first of four accented`, seconds: 30,
  make(mix, truth) {
    const beat = 60 / bpm;
    for (let i = 0; i * beat < 29.5; i++) {
      truth.beats.push(i * beat + 0.5);
      if (i % 4 === 0) truth.downbeats.push(i * beat + 0.5);
      mix.click(i * beat + 0.5, i % 4 === 0 ? { freq: 1600, amp: 0.6 } : {});
    }
    truth.tempo = [[0, bpm]];
  },
});

// The cases. make(mix, truth) fills the mix and the truth: beats, downbeats, tempo [[t, bpm], ...],
// meter, sections (boundaries), stops [[t, t_end], ...], lifts and drops (times). A case with no
// beats in its truth expects none.
export const CASES = [
  ...[60, 90, 120, 150, 180].map(metronome),
  {
    name: 'band-120', about: 'kick, snare, hats, bass and a chord a bar, 120 BPM', seconds: 34,
    make(mix, truth) { band(mix, 1, 16, 0.5, truth); truth.tempo = [[0, 120]]; },
  },
  {
    name: 'tempo-change', about: 'the band at 100 BPM, then at once 130 BPM', seconds: 40,
    make(mix, truth) {
      const t = band(mix, 0.5, 8, 0.6, truth);
      band(mix, t, 10, 60 / 130, truth, { bar0: 8 });
      truth.tempo = [[0, 100], [t, 130]];
    },
  },
  {
    name: 'up-3-2', about: 'the band at 120 BPM for 15 bars, then at once 180 BPM for 22 (a change of 3:2)', seconds: 62,
    make(mix, truth) {
      const t = band(mix, 1, 15, 0.5, truth);
      band(mix, t, 22, 60 / 180, truth, { bar0: 15 });
      truth.tempo = [[0, 120], [t, 180]];
    },
  },
  {
    name: 'down-4-3', about: 'the band at 120 BPM for 20 bars, then at once 90 BPM for 15', seconds: 83,
    make(mix, truth) {
      const t = band(mix, 1, 20, 0.5, truth);
      band(mix, t, 15, 60 / 90, truth, { bar0: 20 });
      truth.tempo = [[0, 120], [t, 90]];
    },
  },
  {
    name: 'stop', about: 'the band at 120 BPM stops dead for one bar (2 s of silence), then comes back', seconds: 36,
    make(mix, truth) {
      band(mix, 1, 8, 0.5, truth);
      for (let k = 0; k < 4; k++) truth.beats.push(17 + k * 0.5);
      truth.downbeats.push(17);
      band(mix, 19, 8, 0.5, truth, { bar0: 9 });
      truth.tempo = [[0, 120]];
      truth.stops = [[17, 19]];
    },
  },
  {
    name: 'swing', about: 'the band at 100 BPM with swung eighths (two to one)', seconds: 34,
    make(mix, truth) { band(mix, 1, 13, 0.6, truth, { swing: true }); truth.tempo = [[0, 100]]; },
  },
  {
    name: 'waltz', about: 'three beats a bar at 150 BPM: kick on one, snare on two and three', seconds: 32,
    make(mix, truth) { band(mix, 1, 25, 0.4, truth, { meter: 3 }); truth.tempo = [[0, 150]]; truth.meter = 3; },
  },
  {
    name: 'waltz-bridge', about: 'a waltz at 150 BPM: 16 bars in three, a bridge of 8 bars in four, 16 bars in three', seconds: 54,
    make(mix, truth) {
      let t = band(mix, 1, 16, 0.4, truth, { meter: 3 });
      t = band(mix, t, 8, 0.4, truth, { bar0: 16 });
      band(mix, t, 16, 0.4, truth, { meter: 3, bar0: 24 });
      truth.tempo = [[0, 150]];
      truth.meter = 3;
    },
  },
  {
    name: 'four-then-three', about: 'the band at 120 BPM: 12 bars in four, then 12 in three', seconds: 45,
    make(mix, truth) {
      const t = band(mix, 1, 12, 0.5, truth);
      band(mix, t, 12, 0.5, truth, { meter: 3, bar0: 12 });
      truth.tempo = [[0, 120]];
    },
  },
  {
    name: 'drums-long', about: 'kick, snare and hats at 120 BPM for three minutes, with no bass or chords to mark the bar', seconds: 183,
    make(mix, truth) { band(mix, 1, 90, 0.5, truth, { bass: false, chords: false }); truth.tempo = [[0, 120]]; },
  },
  {
    name: 'noisy', about: 'the band at 120 BPM under white noise as loud as the band (0 dB SNR)', seconds: 34,
    make(mix, truth) { band(mix, 1, 16, 0.5, truth); mix.addNoise(mix.rms() * Math.sqrt(3)); truth.tempo = [[0, 120]]; },
  },
  {
    name: 'noise', about: 'white noise only: no beat to find', seconds: 20,
    make(mix, truth) { mix.addNoise(0.1); },
  },
  {
    name: 'song', about: 'a song at 120 BPM: pad intro, verse, breakdown without bass, a louder chorus where the bass comes back, one bar of silence, chorus, pad outro', seconds: 76,
    make(mix, truth) {
      const pad = (at, bars) => { for (let b = 0; b < bars; b++) mix.tone(at + 2 * b, 2, CHORDS[b % 4], 0.05, { attack: 0.4, decay: 4 }); };
      pad(0, 4);
      let t = band(mix, 8, 8, 0.5, truth, { hats: false, level: 0.6 });
      t = band(mix, t, 4, 0.5, truth, { kick: false, bass: false, level: 0.5, bar0: 8 });
      t = band(mix, t, 8, 0.5, truth, { level: 1.2 });
      for (let k = 0; k < 4; k++) truth.beats.push(t + k * 0.5);
      truth.downbeats.push(t);
      truth.stops = [[t, t + 2]];
      t = band(mix, t + 2, 8, 0.5, truth, { level: 1.2 });
      pad(t, 4);
      truth.tempo = [[0, 120]];
      truth.sections = [8, 24, 32, 48, 66];
      truth.lifts = [8, 32];
      truth.drops = [32];
    },
  },
  {
    name: 'sparse-intro', about: 'at 175 BPM, a held chord for two bars, then soft hats on every beat with a riff on every third, then the band', seconds: 30,
    make(mix, truth) {
      const beat = 60 / 175;
      mix.tone(1, 8 * beat, [ROOTS[0], ...CHORDS[0]], 0.2, { attack: 0.005, decay: 2 });
      for (let i = 0; i < 32; i++) {
        const t = 1 + i * beat;
        truth.beats.push(t);
        if (i % 4 === 0) truth.downbeats.push(t);
        if (i < 8) continue;
        mix.hat(t, 0.04);
        if ((i - 8) % 3 === 0) { mix.tone(t, 0.9 * beat, [ROOTS[0], ...CHORDS[0]], 0.4, { attack: 0.005, decay: 0.3 }); mix.kick(t, 0.4); }
      }
      band(mix, 1 + 32 * beat, 12, beat, truth);
      truth.tempo = [[0, 175]];
    },
  },
  {
    name: 'rock-175', about: 'at 175 BPM: two bars of strummed chords, six bars of a guitar riff accented every dotted quarter over muted eighths, then the band under sustained guitars whose chord changes every two bars, and a sung line', seconds: 45,
    make(mix, truth) {
      const beat = 60 / 175;
      // A guitar: many harmonics, softly clipped, held.
      const guitar = (at, length, freqs, amp, decay = 3) => mix.add(at, length, (t) => {
        let v = 0;
        for (const f of freqs) for (let h = 1; h <= 8; h++) v += Math.sin(2 * Math.PI * f * h * t) / h;
        return amp * Math.tanh(1.5 * v / freqs.length) * Math.min(1, t / 0.005) * Math.min(1, (length - t) / 0.02) * (0.5 + 0.5 * Math.exp(-t / decay));
      });
      const next = noiseSource(53);
      const t0 = 0.5;
      for (let i = 0; i < 128; i++) {
        truth.beats.push(t0 + i * beat);
        if (i % 4 === 0) truth.downbeats.push(t0 + i * beat);
      }
      for (let i = 0; i < 8; i++) guitar(t0 + i * beat, 0.9 * beat, [ROOTS[0] * 2, ...CHORDS[0]], i % 4 === 0 ? 0.2 : 0.15, 0.3);
      const riff = [ROOTS[0] * 2, ROOTS[1] * 2, ROOTS[2] * 2, ROOTS[3] * 2];
      for (let e = 0; e < 48; e++) {
        const t = t0 + 8 * beat + (e * beat) / 2;
        guitar(t, 0.12, [ROOTS[0] * 2, ROOTS[0] * 3], e % 2 === 0 ? 0.35 : 0.175, 0.03);
        if (e % 3 === 0) guitar(t, 1.5 * beat, [riff[Math.floor(e / 12)]], 0.3, 0.4);
      }
      const at = t0 + 32 * beat;
      for (let b = 0; b < 24; b += 2) guitar(at + b * 4 * beat, 8 * beat, [ROOTS[(b / 2) % 4] * 2, ...CHORDS[(b / 2) % 4]], 0.12);
      band(mix, at, 24, beat, { beats: [], downbeats: [] }, { chords: false });
      // A sung line over it: a note of one to three eighths at a time, anywhere in the bar.
      const scale = [261.63, 293.66, 329.63, 392.0, 440.0, 523.25, 587.33];
      for (let e = 0; e < 24 * 8;) {
        const n = 1 + Math.floor(3 * (next() + 1) / 2);
        mix.tone(at + (e * beat) / 2, (n * beat) / 2, [scale[Math.floor(7 * (next() + 1) / 2) % 7]], 0.4, { attack: 0.02, decay: 1 });
        e += n;
      }
      mix.addNoise(0.01);
      truth.tempo = [[0, 175]];
    },
  },
  {
    name: 'splice', about: 'the band at 120 BPM with a bar of two beats (the first half of bar 9) before bar 9', seconds: 36,
    make(mix, truth) {
      band(mix, 1, 8, 0.5, truth);
      band(mix, 17, 1, 0.5, truth, { meter: 2, bar0: 8 });
      band(mix, 18, 8, 0.5, truth, { bar0: 8 });
      truth.tempo = [[0, 120]];
    },
  },
  {
    name: 'dc-stop', about: 'the stop case recorded with a DC offset of a tenth of full scale', seconds: 36,
    make(mix, truth) {
      CASES.find((c) => c.name === 'stop').make(mix, truth);
      for (let i = 0; i < mix.x.length; i++) mix.x[i] = 0.8 * mix.x[i] + 0.1;
    },
  },
  {
    name: 'speech', about: 'speech-like sound: voiced syllables four to six a second in phrases of one to four seconds, pauses between, room tone under; no beat', seconds: 40,
    make(mix) {
      const next = noiseSource(31);
      const u = () => (next() + 1) / 2;
      mix.addNoise(0.002);
      let t = 0.5;
      while (t < 35) {
        const end = t + 1 + 3 * u();
        while (t < end) {
          const syl = 0.12 + 0.12 * u();
          const f0 = 110 + 60 * u();
          mix.add(t, syl, (x) => { let v = 0; for (let h = 1; h <= 12; h++) v += Math.sin(2 * Math.PI * f0 * h * x) / h; return 0.25 * Math.sin((Math.PI * x) / syl) ** 2 * v; });
          t += syl + 0.08 * u();
        }
        t += 0.6 + 0.9 * u();
      }
    },
  },
  {
    name: 'tone', about: 'one steady sine at 440 Hz with a soft start; no beat', seconds: 20,
    make(mix) { mix.add(0, 20, (x) => 0.5 * Math.min(1, x / 0.5) * Math.sin(2 * Math.PI * 440 * x)); },
  },
];

// Harder cases, not used while the analysis was designed: they show where it breaks. They have been
// used to check changes to it, so they are not held out.
const bandUnder = (name, snr) => ({
  name, about: `the band at 120 BPM under white noise ${-snr} dB louder than the band (${snr} dB SNR)`, seconds: 34,
  make(mix, truth) { band(mix, 1, 16, 0.5, truth); mix.addNoise(mix.rms() * Math.sqrt(3) * 10 ** (-snr / 20)); truth.tempo = [[0, 120]]; },
});
export const STRESS = [
  bandUnder('noisy-6', -6),
  bandUnder('noisy-12', -12),
  {
    name: 'ramp', about: 'the band speeding up evenly from 90 to 130 BPM over 24 bars', seconds: 60,
    make(mix, truth) {
      let t = 1;
      truth.tempo = [];
      for (let b = 0; b < 24; b++) {
        const bpm = 90 + (40 * b) / 23;
        truth.tempo.push([t, bpm]);
        t = band(mix, t, 1, 60 / bpm, truth, { bar0: b });
      }
      truth.tempo[0][0] = 0;
    },
  },
  {
    name: 'sixteenths-75', about: 'the band at 75 BPM with hats on every sixteenth note', seconds: 36,
    make(mix, truth) {
      const beat = 0.8;
      band(mix, 1, 10, beat, truth, { hats: false });
      for (let t = 1; t < 1 + 40 * beat - 1e-9; t += beat / 4) mix.hat(t, 0.15);
      truth.tempo = [[0, 75]];
    },
  },
  {
    name: 'offbeat', about: 'chords only on the off-beats (a skank), the kick on one and three, 120 BPM', seconds: 34,
    make(mix, truth) {
      band(mix, 1, 16, 0.5, truth, { snare: false, hats: false, chords: false, bass: false });
      for (let t = 1; t < 33 - 1e-9; t += 0.5) mix.tone(t + 0.25, 0.15, CHORDS[Math.floor((t - 1) / 2) % 4], 0.3);
      truth.tempo = [[0, 120]];
    },
  },
  {
    name: 'half-time', about: 'a half-time feel at 140 BPM: the snare on three only, hats on eighths', seconds: 30,
    make(mix, truth) {
      const beat = 60 / 140;
      band(mix, 1, 15, beat, truth, { snare: false, kick: false });
      for (let i = 0; i < 60; i++) {
        if (i % 4 === 0) mix.kick(1 + i * beat, 0.8);
        if (i % 4 === 2) mix.snare(1 + i * beat, 0.6);
      }
      truth.tempo = [[0, 140]];
    },
  },
  {
    name: 'drums-only', about: 'kick, snare and hats at 120 BPM, with no bass or chords to mark the bar', seconds: 34,
    make(mix, truth) { band(mix, 1, 16, 0.5, truth, { bass: false, chords: false }); truth.tempo = [[0, 120]]; },
  },
  {
    name: 'six-eight', about: '6/8 at 60 dotted quarters a minute: kick on one, snare on four, eighths on the hats', seconds: 34,
    make(mix, truth) {
      const eighth = 1 / 3;
      for (let bar = 0; bar < 16; bar++) {
        const t = 1 + bar * 2;
        mix.tone(t, 2, CHORDS[bar % 4], 0.12);
        truth.downbeats.push(t);
        for (let k = 0; k < 6; k++) {
          const at = t + k * eighth;
          if (k % 3 === 0) { truth.beats.push(at); mix.tone(at, 0.9, [ROOTS[bar % 4]], 0.35, { attack: 0.005, decay: 0.2 }); }
          if (k === 0) mix.kick(at, 0.8);
          if (k === 3) mix.snare(at, 0.45);
          mix.hat(at, 0.15);
        }
      }
      truth.tempo = [[0, 60]];
      truth.meter = 2;
    },
  },
];

// A second set of harder cases, written as a whole before it was first run and held out while the
// analysis was designed; it has been used to check changes to it, so it is not held out.
export const STRESS_2 = [
  {
    name: 'one-drop-76', about: 'a reggae one drop at 76 BPM: kick and snare together on three only, hats on the eighths, chords on the off-beats, a bass on one and on the and of three', seconds: 38,
    make(mix, truth) {
      const beat = 60 / 76;
      for (let bar = 0; bar < 11; bar++) {
        const t = 1 + bar * 4 * beat;
        const chord = bar % 4;
        for (let k = 0; k < 4; k++) {
          const bt = t + k * beat;
          truth.beats.push(bt);
          if (k === 0) truth.downbeats.push(bt);
          if (k === 2) { mix.kick(bt, 0.8); mix.snare(bt, 0.35); }
          mix.hat(bt, 0.12);
          mix.hat(bt + beat / 2, 0.08);
          mix.tone(bt + beat / 2, 0.15, CHORDS[chord], 0.25);
        }
        mix.tone(t, 1.5 * beat, [ROOTS[chord]], 0.35, { attack: 0.005, decay: 0.3 });
        mix.tone(t + 2.5 * beat, beat, [ROOTS[chord]], 0.3, { attack: 0.005, decay: 0.3 });
      }
      truth.tempo = [[0, 76]];
    },
  },
  {
    name: 'pickup-110', about: 'the band at 110 BPM after a three-beat pickup of snares on two, three and four', seconds: 34,
    make(mix, truth) {
      const beat = 60 / 110;
      for (let k = 1; k < 4; k++) { mix.snare(1 + k * beat, 0.45); truth.beats.push(1 + k * beat); }
      band(mix, 1 + 4 * beat, 13, beat, truth);
      truth.tempo = [[0, 110]];
    },
  },
  {
    name: 'ritardando', about: 'the band at 120 BPM for ten bars, then slowing evenly to 90 BPM over six bars', seconds: 38,
    make(mix, truth) {
      let t = band(mix, 1, 10, 0.5, truth);
      truth.tempo = [[0, 120]];
      for (let b = 0; b < 6; b++) {
        const bpm = 120 - (30 * (b + 1)) / 6;
        truth.tempo.push([t, bpm]);
        t = band(mix, t, 1, 60 / bpm, truth, { bar0: 10 + b });
      }
    },
  },
  {
    name: 'quiet-verse', about: 'the band at 140 BPM, eight bars 20 dB down, then eight bars at full level', seconds: 30,
    make(mix, truth) {
      const beat = 60 / 140;
      const t = band(mix, 1, 8, beat, truth, { level: 0.1 });
      band(mix, t, 8, beat, truth, { bar0: 8 });
      truth.tempo = [[0, 140]];
      truth.lifts = [t];
    },
  },
  {
    name: 'three-over-four', about: 'the band at 110 BPM with a bell playing three even notes a bar against the four beats', seconds: 34,
    make(mix, truth) {
      const beat = 60 / 110;
      band(mix, 1, 14, beat, truth);
      for (let i = 0; i < 14 * 3; i++) mix.tone(1 + (i * 4 * beat) / 3, 0.12, [1318.5], 0.25, { attack: 0.002, decay: 0.05 });
      truth.tempo = [[0, 110]];
    },
  },
  {
    name: 'double-time', about: 'at 90 BPM, six bars of the band, six with the drums in double time (kick and snare on the eighths), three of the band', seconds: 42,
    make(mix, truth) {
      const beat = 60 / 90;
      const t0 = band(mix, 1, 6, beat, truth);
      const t1 = band(mix, t0, 6, beat, truth, { kick: false, snare: false, bar0: 6 });
      for (let i = 0; i < 48; i++) { if (i % 2 === 0) mix.kick(t0 + (i * beat) / 2, 0.8); else mix.snare(t0 + (i * beat) / 2, 0.45); }
      band(mix, t1, 3, beat, truth, { bar0: 12 });
      truth.tempo = [[0, 90]];
    },
  },
  {
    name: 'triplet-hats', about: 'kick and snare in four at 130 BPM under hats in triplets, three to a beat', seconds: 30,
    make(mix, truth) {
      const beat = 60 / 130;
      band(mix, 1, 15, beat, truth, { hats: false });
      for (let i = 0; i < 15 * 4 * 3; i++) mix.hat(1 + (i * beat) / 3, 0.15);
      truth.tempo = [[0, 130]];
    },
  },
  {
    name: 'no-drums', about: 'a bass note on every beat and a chord a bar at 100 BPM, no drums', seconds: 32,
    make(mix, truth) { band(mix, 1, 12, 0.6, truth, { kick: false, snare: false, hats: false }); truth.tempo = [[0, 100]]; },
  },
  {
    name: 'five-four', about: 'five beats a bar at 120 BPM: kick on one and four, snare on three and five', seconds: 33,
    make(mix, truth) {
      const beat = 0.5;
      for (let bar = 0; bar < 12; bar++) {
        const t = 1 + bar * 5 * beat;
        mix.tone(t, 5 * beat, CHORDS[bar % 4], 0.12);
        truth.downbeats.push(t);
        for (let k = 0; k < 5; k++) {
          const bt = t + k * beat;
          truth.beats.push(bt);
          if (k === 0 || k === 3) mix.kick(bt, 0.8);
          else if (k === 2 || k === 4) mix.snare(bt, 0.45);
          mix.hat(bt, 0.15);
          mix.hat(bt + beat / 2, 0.15);
          mix.tone(bt, beat * 0.9, [ROOTS[bar % 4]], 0.35, { attack: 0.005, decay: 0.2 });
        }
      }
      truth.tempo = [[0, 120]];
      truth.meter = 5;
    },
  },
  {
    name: 'claps', about: 'hand claps at uneven times, about three a second, with no beat to find', seconds: 24,
    make(mix) {
      const next = noiseSource(99);
      for (let t = 0.5; t < 23; t += 0.05 + 0.6 * Math.abs(next())) mix.snare(t, 0.4);
    },
  },
];

// Whole songs with one tempo, in which some part counts as easily at twice or half of it, and with the second at which
// each is at its biggest. big: that part's place in the plan. plan: [bars, what plays], in order: `run` plucks notes, that many
// a beat, and `held` one chord a bar; the rest are the band's own parts (every one off but those named).
const NONE = { kick: false, snare: false, hats: false, bass: false, chords: false };
const FULL = { kick: true, snare: true, hats: true, bass: true, chords: true };
const planned = (name, bpm, about, plan, big) => ({
  name, about, seconds: Math.ceil(plan.reduce((s, [bars]) => s + bars, 0) * 240 / bpm) + 2,
  make(mix, truth) {
    const beat = 60 / bpm;
    let t = 0.5;
    plan.forEach(([bars, { run = 0, held = 0, half = 0, double = 0, fade = 0, stop = 0, level = 1, ...parts }], i) => {
      if (i === big) truth.biggest = t;
      const least = fade ? 0.08 : 1;
      for (let b = 0; b < bars; b++) {
        const lv = level * (fade ? least + (1 - least) * (1 - b / bars) : 1);
        const at = t + b * 4 * beat;
        band(mix, at, 1, beat, truth, { ...NONE, ...parts, level: lv, bar0: b });
        const chord = CHORDS[b % CHORDS.length];
        if (held) mix.tone(at, 4 * beat, chord, held * lv, { attack: 0.05, decay: 3 });
        for (let k = 0; k < 4 * run; k++) mix.tone(at + (k * beat) / run, (beat / run) * 0.95, [2 * chord[k % 3]], 0.16 * lv, { attack: 0.004, decay: 0.15 });
        if (half) { mix.kick(at, 0.8 * lv); mix.snare(at + 2 * beat, 0.45 * lv); }
        for (let k = 0; k < 8 * double; k++) if (k % 2) mix.snare(at + (k * beat) / 2, 0.4 * lv); else mix.kick(at + (k * beat) / 2, 0.7 * lv);
      }
      if (stop) { const [a, b] = [t + bars * 4 * beat - stop * beat, t + bars * 4 * beat]; mix.x.fill(0, Math.round(a * mix.rate), Math.round(b * mix.rate)); }
      t += bars * 4 * beat;
    });
    truth.tempo = [[0, bpm]];
  },
});
export const SONGS = [
  planned('plucked-start-96', 96, 'plucked eighths alone, a soft kick under them, a beat of silence, then the whole band', [[8, { run: 2, level: 0.5 }], [8, { run: 2, kick: true, level: 0.6, stop: 1 }], [10, { ...FULL, run: 2, level: 1.2 }], [3, { run: 2, level: 0.4 }]], 2),
  planned('half-time-140', 140, 'a half-time verse, the band, and half time again', [[12, { half: 1, held: 0.12, level: 0.6 }], [12, { ...FULL, level: 1.2 }], [8, { half: 1, held: 0.12, level: 0.5 }]], 1),
  planned('break-110', 110, 'the band, a break of chords alone, then the band louder than before', [[10, { ...FULL, level: 0.6 }], [4, { held: 0.12, level: 0.6 }], [12, { ...FULL, run: 1, level: 1.3 }]], 2),
  planned('fade-100', 100, 'plucked eighths, the band, and a long fade of the band', [[8, { run: 2, level: 0.4 }], [10, { ...FULL, level: 1.1 }], [10, { ...FULL, fade: 1, level: 1 }]], 1),
  planned('no-drums-84', 84, 'a bass and chords with no drums, then the band with sixteenths plucked over it', [[10, { bass: true, held: 0.12, level: 0.5 }], [12, { ...FULL, run: 4, level: 1.2 }]], 1),
  planned('eighths-88', 88, 'plucked eighths and a bass, then the band', [[10, { run: 2, bass: true, level: 0.45 }], [12, { ...FULL, level: 1.1 }]], 1),
  planned('double-drums-75', 75, 'the band, and at its biggest the drums in double time', [[8, { ...FULL, level: 0.6 }], [8, { double: 1, bass: true, chords: true, hats: true, level: 1.1 }], [6, { ...FULL, level: 0.5 }]], 1),
  planned('held-start-120', 120, 'a chord a bar, soft hats, then the band', [[8, { held: 0.12, level: 0.5 }], [6, { hats: true, held: 0.12, level: 0.6 }], [16, { ...FULL, level: 1.2 }]], 2),
  planned('sixteenths-128', 128, 'plucked eighths, louder with a kick, a beat of silence, then the band', [[10, { run: 2, level: 0.35 }], [6, { run: 2, kick: true, bass: true, level: 0.6, stop: 1 }], [16, { ...FULL, run: 2, level: 1.2 }], [6, { run: 2, level: 0.35 }]], 2),
  planned('second-chorus-104', 104, 'a verse, a chorus, a quiet bridge of plucked eighths, and a chorus louder than the first', [[6, { ...FULL, level: 0.4 }], [8, { ...FULL, level: 0.75 }], [6, { run: 2, level: 0.35 }], [10, { ...FULL, run: 2, level: 1.3 }]], 3),
];

// One case as a signal: { name, rate, channels: [Float32Array, ...], truth }. Stereo carries the
// same sound in both channels, the right one 3 dB down.
export function makeCase(c, { rate = 44100, channels = 1 } = {}) {
  const mix = new Mix(rate, c.seconds);
  const truth = { beats: [], downbeats: [], tempo: null, meter: 4 };
  c.make(mix, truth);
  if (!truth.beats.length) { delete truth.beats; delete truth.downbeats; delete truth.tempo; delete truth.meter; }
  else {
    const order = (a) => [...a].sort((x, y) => x - y);
    truth.beats = order(truth.beats);
    truth.downbeats = order(truth.downbeats);
  }
  const peak = mix.x.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
  if (peak > 0.99) for (let i = 0; i < mix.x.length; i++) mix.x[i] *= 0.99 / peak;
  const right = Float32Array.from(mix.x, (v) => v * Math.SQRT1_2);
  return { name: c.name, rate, channels: channels === 1 ? [mix.x] : [mix.x, right], truth };
}

// A 16-bit PCM WAV file.
export function writeWav(file, channels, rate) {
  const n = channels[0].length;
  const k = channels.length;
  const buf = Buffer.alloc(44 + n * k * 2);
  buf.write('RIFF', 0, 'latin1');
  buf.writeUInt32LE(36 + n * k * 2, 4);
  buf.write('WAVEfmt ', 8, 'latin1');
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(k, 22);
  buf.writeUInt32LE(rate, 24);
  buf.writeUInt32LE(rate * k * 2, 28);
  buf.writeUInt16LE(k * 2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write('data', 36, 'latin1');
  buf.writeUInt32LE(n * k * 2, 40);
  let o = 44;
  for (let i = 0; i < n; i++) {
    for (let c = 0; c < k; c++) {
      buf.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(channels[c][i] * 32767))), o);
      o += 2;
    }
  }
  fs.writeFileSync(file, buf);
}
