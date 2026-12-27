// How clear a line is said, measured and no verdict: which of two takes is the cleaner one is told by it (said-again.mjs).
//
//   overOf(sound, alone, { rate, from, to })  how many dB the voice stands over all else that sounds while it speaks, its own
//                                             echo too: what the voice alone (AUSoundIsolation) explains of the sound against
//                                             what it does not, and no more than the pauses beside it show.
//   fullOf(sound, { rate, from, to })         for how many ms the sound is at the top of what a file can hold
//
// Of two takes of one line in which the noise was made to differ by nine dB or more, the cleaner one was told right 96 times of
// 100, and 88 of 100 where it was made to differ at all (made talks in rooms, wind, voices, traffic and music).
const FRAME_S = 0.02; const BESIDE_S = 1; const QUIET_DB = 14; const FULL = 0.985; const FULL_RUN = 2;
const db = (x) => 10 * Math.log10(x + 1e-12); const at = (list, p) => list[Math.min(list.length - 1, Math.floor(list.length * p))];
const r1 = (x) => Math.round(x * 10) / 10;

export function overOf(sound, alone, { rate, from, to }) {
  const n = Math.min(sound.length, alone.length); const [a, b] = [Math.max(0, Math.round(from * rate)), Math.min(n, Math.round(to * rate))]; if (!(b - a > rate * 0.1)) return null;
  let [xv, vv] = [0, 0]; for (let i = a; i < b; i++) { xv += sound[i] * alone[i]; vv += alone[i] * alone[i]; } if (!(vv > 0)) return null;
  const g = xv / vv; let rest = 0; for (let i = a; i < b; i++) rest += (sound[i] - g * alone[i]) ** 2;
  const step = Math.round(FRAME_S * rate); const beside = Math.round(BESIDE_S * rate); const levels = []; for (let i = Math.max(0, a - beside); i + step <= Math.min(n, b + beside); i += step) { let s = 0; for (let k = i; k < i + step; k++) s += sound[k] * sound[k]; levels.push(db(s / step)); } levels.sort((p, q) => p - q);
  return r1(Math.min(db(g * g * vv / (b - a)) - db(rest / (b - a)), at(levels, 0.9) - at(levels, 0.1) - QUIET_DB));
}
export function fullOf(sound, { rate, from, to }) {
  let [n, run] = [0, 0]; for (let i = Math.max(0, Math.round(from * rate)); i < Math.min(sound.length, Math.round(to * rate)); i++) { if (Math.abs(sound[i]) >= FULL) { run++; if (run === FULL_RUN) n += FULL_RUN; else if (run > FULL_RUN) n++; } else run = 0; }
  return Math.round(1000 * n / rate);
}
