// The words of some speech with when each is said, by both programs of this Mac that hear speech and by the sound itself:
// SpeechTranscriber has the words, the recogniser of dictation when they are said (word-pairs.mjs), and a pause that is near is
// where one ends and the next begins (word-times.mjs). Where no model of dictation is installed for the language, or it cannot
// be asked, the sound alone gives the times.
//
//   voicesAlone(extractor, { pieces, dir })               -> own: the voice alone of each piece, null where this Mac cannot
//   timedLines(extractor, { pieces, files, dir, locale, own }) -> { files, by }
//   linesApart({ pieces, files, own })                    -> { files, turns }: the same lines, each with its voice (voices-apart.mjs)
//   voicesIn({ pieces, own })                             -> [[from_s, to_s, over_db]]: where a voice sounds, its words heard or not
//   heardBesides(extractor, { pieces, own, dir, locale }) -> { lines, perhaps }: what is understood of the voice alone, and which
//                                                            sentences of both may ask to stay out, by the other guesses
//
// What each gives a line besides, of how clear it is said (voice-clear.mjs): alike, the share of its words that both hear as the
// same word; full_ms, for how long the sound is at its top; over_db, how far the voice stands over the rest.
//
// pieces: [{ file, offset }], WAVs of one channel and 16 bits; files: what extractor.speech heard in them. by: 'dictation and
// sound' or 'sound'. Nothing is listened to but those pieces, so what is held back and muted in them stays unheard.
import fsp from 'node:fs/promises';
import path from 'node:path';
import { pairWords } from './word-pairs.mjs';
import { fullOf, overOf } from './voice-clear.mjs';
import { aside } from './heard-thread.mjs';
import { turnsOf } from './voices-apart.mjs';
import { linesBySound, voiceStretches, wavOf, wavSamples } from './word-times.mjs';

// A line in which some words had no pair is given by itself, with this much around it: where two talk at once, the recogniser of
// dictation leaves out whole lines of the one of them.
const AROUND_S = 0.35;
// A line the two hear so differently is told by the sound alone: what pairs there may be do so by chance.
const LEAST_PAIRED = 0.4;
const pairedOf = (words) => words.filter((w) => w[3]).length;

async function secondHearing(extractor, { pieces, sounds, files, dir, locale }) {
  if (!extractor.wordTimes) return null;
  const with_ = files.flatMap((f, i) => (sounds[i] && f.segments?.some((s) => s.words?.length) ? [i] : [])); if (!with_.length) return null;
  const of = (i) => pieces[files[i].file ?? i]; const whole = await extractor.wordTimes(with_.map(of), { locale }); if (!whole) return null;
  const out = files.map(() => null); const again = [];
  for (const [n, i] of with_.entries()) {
    const said = whole[n] ?? [];
    out[i] = files[i].segments.map((s) => (s.words?.length ? pairWords(s.words, said.filter((w) => w[1] > s.t - AROUND_S && w[0] < s.t_end + AROUND_S)) : null));
    for (const [k, words] of out[i].entries()) if (words && pairedOf(words) < words.length) again.push({ i, k });
  }
  const made = [];
  try {
    for (const [n, x] of again.entries()) {
      const { rate, samples } = sounds[x.i]; const { offset } = of(x.i); const s = files[x.i].segments[x.k]; const from = Math.max(0, Math.round((s.t - AROUND_S - offset) * rate));
      const part = samples.subarray(from, Math.round((s.t_end + AROUND_S - offset) * rate)); const file = path.join(dir, `${path.basename(of(x.i).file, '.wav')}-line-${n}.wav`);
      made.push({ file, offset: offset + from / rate }); await fsp.writeFile(file, wavOf(part, rate));
    }
    const lines = made.length ? await extractor.wordTimes(made, { locale }) : [];
    for (const [n, x] of again.entries()) if (lines?.[n]) { const better = pairWords(files[x.i].segments[x.k].words, lines[n]); if (pairedOf(better) > pairedOf(out[x.i][x.k])) out[x.i][x.k] = better; }
  } finally { for (const m of made) await fsp.rm(m.file, { force: true }); }
  return out.map((lines) => lines?.map((w) => w && { times: pairedOf(w) >= LEAST_PAIRED * w.length ? w.map((x) => x.slice(0, 4)) : null, alike: Math.round(100 * w.filter((x) => x[4]).length / w.length) / 100 }) ?? null);
}

// What it cannot say is no reason to lose what was heard. A clip that is stopped is another thing: it is heard again later.
export function stopped(e) { if (e?.name === 'AbortError') throw e; return null; }
const soundOf = (file) => fsp.readFile(file).then(wavSamples).then((s) => (s.rate ? s : null), () => null);
const soundsOf = (pieces, files) => Promise.all(files.map((f, i) => (pieces[f.file ?? i] && f.segments?.length ? soundOf(pieces[f.file ?? i].file) : null)));

// The voice of each piece without what is around it. Where this Mac cannot take it out, all else is told without it.
export async function voicesAlone(extractor, { pieces, dir }) {
  if (!extractor.isolate || !pieces.length) return null;
  const made = pieces.map(({ file }) => ({ from: file, to: path.join(dir, `${path.basename(file, '.wav')}-voice.wav`) }));
  try { await extractor.isolate(made, { bits: 16 }); const own = await Promise.all(made.map((m) => soundOf(m.to))); return own.every(Boolean) ? own : null; } catch (e) { return stopped(e); } finally { for (const m of made) await fsp.rm(m.to, { force: true }); }
}

// The words of the voice alone are the worse ones as a whole (35 of 100 lost, and 19 of the sound as it is), and in a hall or a wind they
// are now and then the right ones. So they are read besides, where a sentence that is missed does harm (asks-out.mjs), and both
// hearings with the other guesses of the recogniser (word-guesses.mjs).
export async function heardBesides(extractor, { pieces, own, dir, locale }) {
  const made = own ? pieces.map(({ file, offset }) => ({ file: path.join(dir, `${path.basename(file, '.wav')}-alone.wav`), offset })) : [];
  try {
    for (const [i, m] of made.entries()) await fsp.writeFile(m.file, wavOf(own[i].samples, own[i].rate));
    const heard = extractor.guesses && pieces.length ? await extractor.guesses([...pieces, ...made], { locale }) : null; const inOrder = (l) => l.sort((a, b) => a[0] - b[0]);
    if (heard) { const read = []; for (const h of heard) read.push(await aside('readings', (h?.at(-1)?.[1] ?? 0) - (h?.[0]?.[0] ?? 0), h)); return { lines: inOrder(read.slice(pieces.length).flatMap((r) => r.lines)), perhaps: inOrder(read.flatMap((r) => r.perhaps)) }; }
    const { files } = made.length ? await extractor.speech(made) : { files: [] }; return { lines: inOrder(files.flatMap((f) => (f.segments ?? []).filter((s) => s.text && s.t_end > s.t).map((s) => [s.t, s.t_end, s.text]))), perhaps: [] };
  } catch (e) { return stopped(e) ?? { lines: [], perhaps: [] }; } finally { for (const m of made) await fsp.rm(m.file, { force: true }); }
}

export async function timedLines(extractor, { pieces, files, dir, locale, own = null }) {
  const sounds = await soundsOf(pieces, files);
  const paired = await secondHearing(extractor, { pieces, sounds, files, dir, locale }).catch(stopped);
  const linesOf = (f, i) => {
    const { rate, samples } = sounds[i]; const { offset } = pieces[f.file ?? i]; const mine = paired?.[i];
    return linesBySound(f.segments, samples, { rate, offset, paired: mine?.map((w) => w?.times), alone: own?.[f.file ?? i]?.samples ?? null }).map((l, k) => (l.words?.length ? { ...l, ...(mine?.[k] ? { alike: mine[k].alike } : {}), full_ms: fullOf(samples, { rate, from: l.t - offset, to: l.t_end - offset }) } : l));
  };
  return { by: paired ? 'dictation and sound' : 'sound', files: files.map((f, i) => (sounds[i] ? { ...f, segments: linesOf(f, i) } : f)) };
}

// Who says which line, by the sound as it is and by the voice alone. Without the voice alone the voices stay as
// extractor.speech gave them: null.
export async function linesApart({ pieces, files, own }) {
  const heard = files.flatMap((f, i) => (f.segments?.length && pieces[f.file ?? i] ? [{ f, piece: pieces[f.file ?? i], alone: own?.[f.file ?? i] }] : [])).sort((a, b) => a.piece.offset - b.piece.offset); if (!heard.length || !own) return null;
  const at = (s, { piece }) => ({ samples: s?.samples ?? new Float32Array(0), rate: s?.rate ?? 16000, offset: piece.offset });
  const sound = (await Promise.all(heard.map((h) => soundOf(h.piece.file)))).map((s, i) => at(s, heard[i])); const alone = heard.map((h) => at(h.alone, h));
  const lines = heard.flatMap(({ f }) => f.segments); const voices = await aside('voicesApart', sound.reduce((n, s) => n + s.samples.length / s.rate, 0), [sound, alone], lines.map((l) => l.words ?? [])).catch(stopped); if (!voices) return null;
  const over = heard.flatMap(({ f, piece }, n) => f.segments.map((l) => overOf(sound[n].samples, alone[n].samples, { rate: sound[n].rate, from: l.t - piece.offset, to: l.t_end - piece.offset })));
  const by = new Map(lines.map((l, i) => [l, { ...l, speaker: voices[i], ...(over[i] === null ? {} : { over_db: over[i] }) }]));
  return { files: files.map((f) => ({ ...f, segments: f.segments?.map((l) => by.get(l) ?? l) })), turns: turnsOf([...by.values()].sort((a, b) => a.t - b.t)) };
}
export const voicesIn = async ({ pieces, own }) => own && (await Promise.all(pieces.map(async ({ file, offset }, i) => voiceStretches(own[i].samples, { rate: own[i].rate, offset, sound: (await soundOf(file))?.samples })))).flat().sort((a, b) => a[0] - b[0]);
