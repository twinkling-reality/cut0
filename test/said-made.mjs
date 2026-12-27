// Speech made on this Mac (macOS `say`), of which every word and every pause is known to the millisecond: each word is
// said by itself and laid down with a short silence after it, two lines to a clip, under a little noise. And where such a
// clip can be cut: through a word, or in a pause. For scripts/words-eval.mjs and the tests; every line is made up.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { checkMidWordCut } from '../src/continuity/transitions.mjs';
import { seconds } from '../src/time.mjs';

export const VOICES = ['Samantha', 'Daniel', 'Karen', 'Moira', 'Rishi', 'Tessa', 'Fred', 'Kathy', 'Ralph'];
export const LINES = [
  ['Run Otis run', 'The orange kite falls into the lake'], ['Hold the string with both hands', 'Nobody catches a kite like Wilma'], ['Where did we leave the sandwiches', 'Under the yellow umbrella'], ['Listen to that thunder', 'We should probably go home'],
  ['My grandfather built this harbour', 'Every summer he painted the boats'], ['Careful with the camera', 'That lens is older than you'], ['It finally stopped raining', 'Look at those enormous puddles'], ['Breakfast is almost ready', 'Bring your brother and the dog'],
  ['Seventeen birds on one branch', 'Somebody should photograph them'], ['Please pass the marmalade', 'And close the window behind you'], ['The train leaves before sunrise', 'Yesterday we almost missed it'], ['Everybody jump together', 'Three two one now'],
  ['She learned swimming last winter', 'Now nothing keeps her out'], ['That mountain looks impossible', 'We climbed it before breakfast'], ['Turn around and wave', 'Grandmother is watching from upstairs'], ['Coffee tastes better outside', 'Especially beside a river'],
  ['Watch the puppy chase butterflies', 'He never catches a single one'], ['The market opens tomorrow morning', 'Remember the basket this time'], ['Somewhere behind those trees', 'There is a hidden waterfall'], ['Dinner was absolutely wonderful', 'Whose recipe was that'],
];
export const RATE = 16000;
const random = (seed) => () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
export function readWav(file) { const b = fs.readFileSync(file); const at = b.indexOf('data', 12, 'latin1') + 8; const n = (b.length - at) >> 1; return Float32Array.from({ length: n }, (_, i) => b.readInt16LE(at + i * 2) / 32768); }
export function writeWav(file, x) {
  const h = Buffer.alloc(44); const n = x.length * 2;
  h.write('RIFF', 0); h.writeUInt32LE(36 + n, 4); h.write('WAVEfmt ', 8); h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22); h.writeUInt32LE(RATE, 24); h.writeUInt32LE(RATE * 2, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34); h.write('data', 36); h.writeUInt32LE(n, 40);
  fs.writeFileSync(file, Buffer.concat([h, Buffer.from(Int16Array.from(x, (v) => Math.round(Math.max(-1, Math.min(1, v)) * 32767)).buffer)]));
}
// From its first sound to its last, louder than 45 dB under its loudest.
function sounding(x) { let top = 0; for (const v of x) top = Math.max(top, Math.abs(v)); let [a, b] = [-1, -1]; for (let i = 0; i < x.length; i++) if (Math.abs(x[i]) > top * 0.0056) { if (a < 0) a = i; b = i; } return x.slice(a, b + 1); }

// Clip number i, laid down from word(text, voice) -> samples: { samples, words: [[in_s, out_s, word]], pauses: [[a, b]], seconds }.
export function layClip(i, word, { gap = [0.03, 0.1], noise = 0.0018 } = {}) {
  const r = random(i * 97 + 11); const voice = VOICES[i % VOICES.length]; const parts = []; const words = []; const pauses = []; let at = 0; let last = 0;
  const push = (x) => { parts.push(x); at += x.length; }; const quiet = (s) => push(new Float32Array(Math.round(s * RATE)));
  quiet(0.5 + r() * 1.4);
  for (const [k, line] of LINES[i % LINES.length].entries()) {
    if (k) quiet(0.6 + r() * 0.9);
    for (const [n, w] of line.split(' ').entries()) {
      const x = word(w, voice); if (n) quiet(gap[0] + r() * (gap[1] - gap[0])); else pauses.push([last, at / RATE]);
      words.push([at / RATE, (at + x.length) / RATE, w]); push(x); last = at / RATE;
    }
  }
  quiet(0.8 + r()); pauses.push([last, at / RATE]);
  const samples = new Float32Array(at); let o = 0; for (const p of parts) { samples.set(p, o); o += p.length; }
  for (let j = 0; j < at; j++) samples[j] = samples[j] * 0.6 + (r() - 0.5) * 2 * noise;
  return { samples, words, pauses, seconds: at / RATE };
}
// `say` answers in under a second, and on a busy Mac now and then never.
const say = (args) => { for (let n = 3; ; n--) try { return execFileSync('say', args, { timeout: 30000 }); } catch (e) { if (!(e.code === 'ETIMEDOUT' && n > 1)) throw e; } };
// The same with every word said by the voices of this Mac, as a WAV in dir.
export function sayClip(i, dir, how) {
  const word = (w, voice) => { const f = path.join(dir, `w-${voice}-${w.toLowerCase()}.wav`); if (!fs.existsSync(f)) say(['-v', voice, '-o', f, '--file-format=WAVE', `--data-format=LEI16@${RATE}`, w]); return sounding(readWav(f)); };
  const clip = layClip(i, word, how); const file = path.join(dir, `clip-${i}.wav`); writeWav(file, clip.samples); return { ...clip, file };
}

// Four cuts of clip i, at a second of it: two through a word, two in a pause (just before a line, just after one, in between).
export function cutsOf({ words, pauses }, i) {
  const r = random(i * 31 + 7); const long = words.filter(([a, b]) => b - a > 0.3); const [p0, p1, p2] = pauses;
  const kinds = [p0[1] - 0.12, (p1[0] + p1[1]) / 2, p2[0] + 0.12, p1[1] - 0.12, p0[1] * 0.6, p1[0] + 0.12];
  return [...[long[Math.floor(r() * long.length / 2)], long[Math.floor((0.5 + r() / 2) * long.length)]].map(([a, b, word]) => ({ at: a + (b - a) * (0.35 + r() * 0.3), word })), ...[kinds[(i * 2) % 6], kinds[(i * 2 + 1) % 6]].map((at) => ({ at, word: null }))];
}
// How loud a clip is as ingest keeps it: the 0.4 s before each value, one every 0.05 s, in LUFS.
export function loudnessOf(x, step = 0.05) {
  const hop = RATE * step; const e = []; for (let k = 0; (k + 1) * hop <= x.length; k++) { let s = 0; for (let j = k * hop; j < (k + 1) * hop; j++) s += x[j] * x[j]; e.push(s / hop); }
  const values = []; for (let k = 7; k < e.length; k++) values.push(Math.round(100 * (-0.691 + 10 * Math.log10(e.slice(k - 7, k + 1).reduce((a, b) => a + b, 0) / 8 + 1e-10))) / 100);
  return { t0: 0.4, step, values };
}
// The cuts held against the check of a version, with the words of each clip as they are given ([in_s, out_s, word, whether the
// sound gives its times]) and, where that is told, the stretches in which a voice sounds: each cut is where a shot of the clip
// ends, and the clip of the next one is another. { found, words, wrong, pauses, missed, called }.
export function cutsFound(words, cuts, lengths, voice = null) {
  const out = { found: 0, words: 0, wrong: 0, pauses: 0, missed: [], called: [] };
  for (const [i, list] of cuts.entries()) for (const { at, word } of list) {
    const said = { in: 0, out: at, fadeIn: 0, fadeOut: 0 }; const [zero, end] = [seconds(0), seconds(at)];
    const shot = { asset: `clip-${i}`, audioAsset: `clip-${i}`, at: zero, end, sourceIn: zero, sourceOut: end, audioIn: zero, audioOut: end, held: false, scene: null, soundSaid: said };
    const [hit] = checkMidWordCut({ mediaActive: [shot], isOwner: true, canSeeSpeech: true, helpers: { speechInfoOf: () => ({ words: words[i].map(([a, b, w, sure]) => [a, b, w, 0, sure]), voice: voice?.[i] ?? null }) }, ctx: { assetOf: () => ({ duration: lengths[i] }) }, sceneNameOf: () => null, targetVersion: null, findings: [] });
    if (word) { out.words++; if (hit) out.found++; else out.missed.push(`${i}: ${word} at ${at.toFixed(2)}`); } else { out.pauses++; if (hit) { out.wrong++; out.called.push(`${i}: at ${at.toFixed(2)}, ${hit.word ?? 'a voice'} ${hit.word_in_s} to ${hit.word_out_s}`); } }
  }
  return out;
}
