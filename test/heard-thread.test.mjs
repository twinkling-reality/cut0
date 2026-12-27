// What is worked out of a long talk does not keep cut0 from answering, and is dropped when the clip is not wanted any more.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { tmpDir } from './helpers.mjs';
import { aside } from '../src/heard-thread.mjs';
import { withJobSignal } from '../src/media.mjs';
import { heardBesides, linesApart } from '../src/word-hearing.mjs';
import { wavOf, wavSamples } from '../src/word-times.mjs';
import { voicesApart } from '../src/voices-apart.mjs';
import { RATE, talkOf } from './talk-made.mjs';

// The share of its time for which this thread was at work.
const busy = async (f) => { const was = performance.eventLoopUtilization(); const out = await f(); return { out, share: performance.eventLoopUtilization(was).utilization }; };

test('cut0 goes on answering while the voices of a long talk are told apart and it is read with the other guesses', async () => {
  const dir = tmpDir('heard-thread'); const talk = talkOf(Array.from({ length: 6 }, (_, i) => ({ who: ['low', 'high'][i % 2] }))); const times = 24; const long = new Float32Array(talk.samples.length * times); for (let i = 0; i < times; i++) long.set(talk.samples, i * talk.samples.length);
  const file = path.join(dir, 'a.wav'); fs.writeFileSync(file, wavOf(long, RATE)); const own = [wavSamples(fs.readFileSync(file))];
  const segments = Array.from({ length: times }, (_, i) => talk.lines.map((l) => { const words = l.map(([a, b, w]) => [a + i * talk.seconds, b + i * talk.seconds, w]); return { t: words[0][0], t_end: words.at(-1)[1], text: 'x', words }; })).flat(); const files = [{ file: 0, segments }]; const pieces = [{ file, offset: 0 }];
  const here = voicesApart([[{ samples: own[0].samples, rate: RATE, offset: 0 }], [{ samples: own[0].samples, rate: RATE, offset: 0 }]], segments.map((s) => s.words));
  const told = await busy(() => linesApart({ pieces, files, own })); assert.deepEqual(told.out.files[0].segments.map((s) => s.speaker), here, 'the same as if it were done here'); assert.ok(told.share < 0.6, `it was at work for ${Math.round(100 * told.share)} of 100`);
  const said = Array.from({ length: 400 }, (_, i) => [i, i + 0.9, ` we went to the lake${i % 8 === 7 ? '.' : ''}`, [' we want to the lake', ' we went to a lake', ' he went to the lake']]);
  const read = await busy(() => heardBesides({ guesses: async (p) => p.map(() => said) }, { pieces, own: null, dir, locale: 'en-US' })); assert.deepEqual(read.out.perhaps, []); assert.ok(read.share < 0.6, `it was at work for ${Math.round(100 * read.share)} of 100`);
});

test('a talk that is not wanted any more is dropped at once', async () => {
  const stop = new AbortController(); const samples = talkOf([{ who: 'low' }]).samples; const going = withJobSignal(stop.signal, () => aside('voicesApart', 3600, [[{ samples, rate: RATE, offset: 0 }]], [[[0.6, 1]]])); stop.abort();
  await assert.rejects(going, { name: 'AbortError' }); await assert.rejects(withJobSignal(stop.signal, () => aside('leveled', 3600, samples, RATE)), { name: 'AbortError' });
});
