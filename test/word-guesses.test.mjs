// Sentences read with the other guesses of the recogniser. The lists are made up, in the form cut0-voice guesses gives them: the
// words with the space before them, and what else they may have been.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { heardBesides } from '../src/word-hearing.mjs';
import { readings } from '../src/word-guesses.mjs';
import { wavOf } from '../src/word-times.mjs';

const say = (...parts) => { let t = 1; return parts.map((p) => { const [text, others = [], pause = 0] = [p].flat(1); t += pause; const x = [t, t + 0.4, text, others]; t += 0.4; return x; }); };

test('a request is read where one or two parts of the sentence may have been other words', () => {
  const one = readings(say(' My shoes are', [' soaked.', [' soap.']], " Don't", [' build', [' bill', ' film']], [' me.', [' me,']], ' I look terrible.'));
  assert.deepEqual(one.perhaps.map((p) => p[2]), ["Don't film me."]); assert.ok(Math.abs(one.perhaps[0][0] - 1.8) < 1e-9 && Math.abs(one.perhaps[0][1] - 3) < 1e-9, JSON.stringify(one.perhaps));
  assert.deepEqual(one.lines.map((l) => l[2]), ['My shoes are soaked.', "Don't build me.", 'I look terrible.'], 'what was written down stays what it was');
  const two = say(' Please', [' go', [" don't"]], [' would', [' put']], ' this in the video.'); assert.deepEqual(readings(two).perhaps.map((p) => p[2]), ["Please don't put this in the video."]);
  const three = say(' Please', [' go', [" don't"]], [' would', [' put']], ' this in the', [' window.', [' video.']]); assert.deepEqual(readings(three).perhaps, [], 'three words that are all others are a guess of ours');
});
test('one that was understood is told too, one in two halves is one, and what is harmless stays harmless', () => {
  assert.deepEqual(readings(say(' Stop filming.')).perhaps.map((p) => p[2]), ['Stop filming.']);
  assert.deepEqual(readings(say(" Don't put this", [' in the radio.', [' in the video.'], 0.9])).perhaps.map((p) => p[2]), ["Don't put this in the video."]);
  assert.deepEqual(readings(say(" Don't put this", [' in the radio.', [' in the video.'], 1.5])).perhaps, []);
  assert.deepEqual(readings(say(' Wait,', [' let', [' Let']], ' me get the other', [' camera.', [' camera..']], " Don't put it in the", [' water.', [' quarter.', ' waters.']])).perhaps, []);
  assert.deepEqual([readings([]), readings(null)], [{ lines: [], perhaps: [] }, { lines: [], perhaps: [] }]);
});
test('both hearings are read, the sound as it is and the voice alone, and without the guesses only the second, as it is written down', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'word-guesses-')); const file = path.join(dir, 'piece.wav'); const samples = new Float32Array(1600); fs.writeFileSync(file, wavOf(samples, 16000));
  const o = { pieces: [{ file, offset: 0 }], own: [{ samples, rate: 16000 }], dir, locale: 'en-US' }; const asked = [];
  try {
    const x = { async guesses(pieces, { locale }) { asked.push(locale, pieces.length); return [say(' Stop', [' filling.', [' filming.']]), say(' Look at that', [' word.', [' bird.']])]; }, async speech() { throw new Error('not asked twice'); } };
    const got = await heardBesides(x, o); assert.deepEqual(asked, ['en-US', 2]); assert.deepEqual([got.lines.map((l) => l[2]), got.perhaps.map((l) => l[2])], [['Look at that word.'], ['Stop filming.']]);
    const speech = async () => ({ files: [{ segments: [{ t: 0, t_end: 1, text: 'Look at that bird.' }] }] });
    for (const y of [{ speech }, { speech, guesses: async () => null }]) assert.deepEqual(await heardBesides(y, o), { lines: [[0, 1, 'Look at that bird.']], perhaps: [] });
    assert.deepEqual(await heardBesides({ guesses: async () => { throw new Error('no answer'); } }, o), { lines: [], perhaps: [] }); assert.deepEqual(await heardBesides({ guesses: async () => [say(' Stop', [' filling.', [' filming.']])] }, { ...o, own: null }).then((r) => r.perhaps.length), 1);
    assert.deepEqual(fs.readdirSync(dir), ['piece.wav']);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
