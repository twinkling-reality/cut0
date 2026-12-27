// A voice that is far away, quiet, or under wind and traffic is not heard as one by SoundAnalysis, and what is not heard as
// speech is never written down (ingest/handlers/audio.mjs). So it listens again, to the sound as loud as somebody near by, in
// which a laugh is heard best, and to the voice alone (AUSoundIsolation) as loud as that. This only adds: more speech, a laugh,
// a cough.
//
//   voicesHeard(extractor, { wav, dir, name }) -> the windows of these two, or null where this Mac cannot
//   withVoices(windows, again)                 -> the windows of the first time with what was heard again
//
// A microphone on the table of a meeting: 83 of 100 words were inside what is called speech, and now 97 are. In ten minutes of
// noise with nobody in it, two seconds were called speech, and now three. Laughs gain little: of 57 of half a second or more, in two
// meetings that were not used to set anything, 44 were told the first time and 47 with these two, and 91 of the 102 told are
// one. Where people laugh quietly far fewer are found, 15 of 55 in two others. To add the two up and hold them against how sure it is of
// talk found 26 there, but 45 of the 57 here with more told wrongly, so it is not done.
import fsp from 'node:fs/promises';
import path from 'node:path';
import { aside } from './heard-thread.mjs';
import { stopped } from './word-hearing.mjs';
import { wavOf, wavSamples } from './word-times.mjs';

// The loud tenth of what is there is brought up to this, by no more than MOST_DB, and what goes over is bent round.
const LOUD_DB = -20; const MOST_DB = 36; const PART_S = 0.1; const BEND = 0.5;
export function leveled(samples, rate) {
  const n = Math.round(rate * PART_S); const parts = [];
  for (let k = 0; k + n <= samples.length; k += n) { let s = 0; for (let i = k; i < k + n; i++) s += samples[i] * samples[i]; if (s > 0) parts.push(10 * Math.log10(s / n)); }
  if (!parts.length) return samples;
  const gain = 10 ** (Math.max(0, Math.min(MOST_DB, LOUD_DB - parts.sort((a, b) => a - b)[Math.floor(parts.length * 0.9)])) / 20);
  return Float32Array.from(samples, (v) => { const x = Math.abs(v * gain); return Math.sign(v) * (x < BEND ? x : BEND + (1 - BEND) * Math.tanh((x - BEND) / (1 - BEND))); });
}

export async function voicesHeard(extractor, { wav, dir, name }) {
  if (!extractor.isolate || !extractor.personSounds) return null;
  const [loud, alone] = ['loud', 'voice'].map((k) => path.join(dir, `${name}-${k}.wav`));
  const level = async (from, to) => { const { rate, samples } = wavSamples(await fsp.readFile(from)); await fsp.writeFile(to, wavOf(await aside('leveled', samples.length / rate, samples, rate), rate)); };
  try {
    await extractor.isolate([{ from: wav, to: alone }], { bits: 16 }); await level(alone, alone); await level(wav, loud);
    return (await extractor.personSounds([loud, alone])).flatMap((w) => w ?? []);
  } catch (e) { return stopped(e); } finally { for (const f of [loud, alone]) await fsp.rm(f, { force: true }); }
}

// A voice in a song is no talk, so over music nothing is added.
const SONG = new Set(['music', 'singing']);
const MOST_LABELS = 4;
export function withVoices(windows, again) {
  if (!again?.length) return windows;
  const at = new Map(); for (const w of again) { const k = Math.round(w.t * 100); at.set(k, [...at.get(k) ?? [], w]); }
  return windows.map((w) => {
    const more = at.get(Math.round(w.t * 100)); const top = w.top ?? []; if (!more || top.some(([label]) => SONG.has(label))) return w;
    const all = new Map(top); for (const [label, sure] of more.flatMap((m) => m.top ?? [])) if (!SONG.has(label)) all.set(label, Math.max(sure, all.get(label) ?? 0));
    return { ...w, speech: Math.max(w.speech ?? 0, ...more.map((m) => m.speech ?? 0)), top: [...all].sort((a, b) => b[1] - a[1]).slice(0, Math.max(MOST_LABELS, top.length)) };
  });
}
