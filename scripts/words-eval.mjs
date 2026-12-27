#!/usr/bin/env node
// How well cut0 finds a cut that goes through a spoken word, and how often it calls one in a pause by that name,
// measured on speech made on this Mac, of which every word is known (test/said-made.mjs): 20 clips, 40 cuts through words
// and 40 in the pauses. Each clip is heard as ingest hears it, and each cut is one of a version (continuity/transitions.mjs).
// Told for the times of the words as the recogniser gives them, by the loudness kept of a clip (lines that were written
// down before), by the sound alone (a Mac with no model of dictation), by dictation and the sound (src/word-hearing.mjs) and as
// ingest and the check take them now: with the stretches in which the voice alone sounds. No footage is used, and nothing is asked of a program off this Mac.
//
// Clips 0 to 19 were looked at while it was written; any others show it voices and lines together that it was not made on.
//
//   node scripts/words-eval.mjs [--from 20] [--noise 0.0018] [--json]
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createExtractor } from '../src/extract.mjs';
import { setQos } from '../src/media.mjs';
import { timedLines, voicesAlone, voicesIn } from '../src/word-hearing.mjs';
import { wordsByLoudness, wordsBySound } from '../src/word-times.mjs';
import { cutsFound, cutsOf, loudnessOf, sayClip, RATE } from '../test/said-made.mjs';

setQos(null); // somebody waits for it: on a busy Mac what runs behind everything else gets next to no time
const args = process.argv.slice(2); const opt = (k, d) => { const i = args.indexOf(`--${k}`); return i >= 0 ? args[i + 1] : d; };
const noise = Number(opt('noise', 0.0018)); const from = Number(opt('from', 20)); if (!(noise >= 0) || !(Number.isInteger(from) && from >= 0)) { console.error('usage: node scripts/words-eval.mjs [--from 20] [--noise 0.0018] [--json]'); process.exit(2); }
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cut0-words-eval-')); const extractor = createExtractor({ cacheDir: path.join(dir, 'cache') });
try {
  const clips = Array.from({ length: 20 }, (_, i) => sayClip(from + i, dir, { noise })); const cuts = clips.map((c, i) => cutsOf(c, from + i));
  const pieces = clips.map((c) => ({ file: c.file, offset: 0 })); const { files, locale } = await extractor.speech(pieces); const own = await voicesAlone(extractor, { pieces, dir });
  const timed = await timedLines(extractor, { pieces, files, dir, locale, own }); const voice = own && await Promise.all(clips.map((_, i) => voicesIn({ pieces: [pieces[i]], own: [own[i]] })));
  const lines = clips.map((_, i) => files.find((f, n) => (f.file ?? n) === i)?.segments ?? []); const flat = (list) => list.flatMap((s) => s.words);
  const now = clips.map((_, i) => (timed.files.find((f, n) => (f.file ?? n) === i)?.segments ?? []).flatMap((s) => s.words.map((w, k) => [...w, !!(s.sure || s.rough) && !s.rough?.includes(k)])));
  const ways = {
    'as the recogniser says': lines.map(flat), 'by the loudness kept': lines.map((l, i) => wordsByLoudness(flat(l), loudnessOf(clips[i].samples), { sure: true })),
    'by the sound': lines.map((l, i) => wordsBySound(flat(l), clips[i].samples, { rate: RATE, sure: true })),
    [`by ${timed.by === 'sound' ? 'dictation: no model here' : timed.by}`]: now, ...(voice ? { 'and by the voice alone': now } : {}),
  };
  const out = {}; for (const [name, words] of Object.entries(ways)) out[name] = cutsFound(words, cuts, clips.map((c) => c.seconds), name === 'and by the voice alone' ? voice : null);
  if (args.includes('--json')) console.log(JSON.stringify({ noise, ...out, lines, truth: clips.map((c) => c.words) }));
  else { console.log('the times of the words        cuts in words found    cuts in pauses called one'); for (const [name, x] of Object.entries(out)) console.log(name.padEnd(29), `${x.found} of ${x.words}`.padEnd(22), `${x.wrong} of ${x.pauses}`); }
} finally { await extractor.close?.(); fs.rmSync(dir, { recursive: true, force: true }); }
