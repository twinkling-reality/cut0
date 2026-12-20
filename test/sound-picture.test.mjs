// The picture of a sound (src/sound-picture.mjs) on sounds made here: which way its pitch and time run, that a
// word a cut goes through is found at its place with its whole length, and what the read gives and refuses.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { FLOOR_DB, PITCHES, RATE, marksIn, pictureOf, soundOf } from '../src/sound-picture.mjs';
import { boardGet, startTestDaemon, tmpDir, tool, waitFor } from './helpers.mjs';

const tone = (hz, seconds, loud = 0.5) => Float32Array.from({ length: Math.round(seconds * RATE) }, (_, i) => loud * Math.sin((2 * Math.PI * hz * i) / RATE));
const loudest = (pic, col) => { let best = 0; for (let r = 1; r < pic.rows; r++) if (pic.levels[col * pic.rows + r] > pic.levels[col * pic.rows + best]) best = r; return best; };

test('time runs left to right and pitch low to high, and louder is a higher level', () => {
  const pcm = new Float32Array(2 * RATE);
  pcm.set(tone(300, 1), 0);
  pcm.set(tone(3000, 1, 0.05), RATE);
  const pic = pictureOf(pcm, 2);
  assert.equal(pic.cols, 400);
  assert.equal(pic.levels.length, pic.cols * pic.rows);
  for (const [col, hz] of [[100, 300], [300, 3000]]) assert.ok(Math.abs(PITCHES[loudest(pic, col)] / hz - 1) < 0.06, `${PITCHES[loudest(pic, col)]} at ${col}`);
  const db = (col) => FLOOR_DB * (1 - pic.levels[col * pic.rows + loudest(pic, col)] / 255);
  // A tone of 0.5 is 6 dB under full scale, one a tenth as strong 20 dB under that.
  assert.ok(Math.abs(db(100) + 6) < 1.5, `${db(100)}`);
  assert.ok(Math.abs(db(100) - db(300) - 20) < 1.5);
});

test('a sound that stops, stops within a few hundredths of a second in its picture', () => {
  const pcm = new Float32Array(RATE);
  pcm.set(tone(500, 0.5), 0);
  const pic = pictureOf(pcm, 1);
  const row = loudest(pic, 50);
  const at = (col) => pic.levels[col * pic.rows + row];
  assert.ok(at(90) - at(107) > 100, 'forty milliseconds after the end it is quiet');
});

const WORDS = [[1, 1.4, 'the'], [1.4, 2.2, 'glacier'], [2.2, 2.6, 'moved.']];
const storeOf = (by) => ({ db: { prepare: () => ({ all: (_p, asset, name) => (by[asset]?.[name] ?? []).map((value) => ({ run: 'r1', in_s: 0, out_s: 9, value: JSON.stringify(value) })) }) } });
const shot = (clip, a, b, from) => ({ clip, source_in_s: a, source_out_s: b, film_in_s: from, film_out_s: from + b - a });

test('a cut through a word is marked at its place with the whole length of the word; one between words is not', () => {
  const store = storeOf({ a1: { 'speech.text': [{ words: WORDS }] }, a2: { 'speech.text': [{ words: [] }] } });
  const cut = marksIn(store, 'x', [shot('a1', 0.5, 1.8, 10), shot('a2', 0, 2, 11.3)], 10, 13);
  assert.deepEqual(cut.cuts, [{ at_s: 11.3, word: { text: 'glacier', in_s: 10.9, out_s: 11.7 } }]);
  assert.deepEqual(cut.words.map((w) => [w.text, w.in_s, w.out_s, w.cut]), [['the', 10.5, 10.9, false], ['glacier', 10.9, 11.3, true]]);
  // Where it is not known that the sound is cut there too, the cut stands and no word is marked as cut.
  const unsaid = marksIn(store, 'x', [shot('a1', 0.5, 1.8, 10), shot('a2', 0, 2, 11.3)], 10, 13, { through: [] });
  assert.deepEqual([unsaid.cuts, unsaid.words.some((w) => w.cut)], [[{ at_s: 11.3, word: null }], false]);
  const whole = marksIn(store, 'x', [shot('a1', 0.5, 2.2, 10), shot('a2', 0, 2, 11.7)], 10, 13);
  assert.deepEqual(whole.cuts, [{ at_s: 11.7, word: null }]);
  assert.ok(whole.words.every((w) => !w.cut));
  // Its own sound carried on under the next picture: the word is whole though the picture cuts.
  const carried = marksIn(store, 'x', [{ ...shot('a1', 0.5, 1.8, 10), sound_out_s: 2.2 }, shot('a2', 0, 2, 11.3)], 10, 13);
  assert.ok(carried.cuts.every((c) => !c.word));
});

test('it says where cut0 heard laughing or music, and when it has no words of a clip', () => {
  const store = storeOf({ a1: { 'sound.windows': [{ windows: [{ t: 0, d: 1, top: [['speech', 0.9]] }, { t: 1, d: 1, top: [['laughter', 0.8]] }, { t: 2, d: 1, top: [['laughter', 0.7]] }, { t: 3, d: 1, top: [['laughter', 0.2]] }] }] } });
  const got = marksIn(store, 'x', [shot('a1', 0, 4, 0)], 0, 4);
  assert.deepEqual(got.heard, [{ kind: 'laughing', in_s: 1, out_s: 3 }]);
  assert.equal(got.words_known, false);
});

test('the read gives the picture of a clip and its loudness, and refuses what it cannot show', async () => {
  const dir = tmpDir('sound-picture');
  const file = path.join(dir, 'tone.mp4');
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=c=gray:s=160x90:r=25:d=3', '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000:duration=3', '-c:v', 'libx264', '-preset', 'ultrafast', '-c:a', 'aac', '-shortest', file]);
  const { pcm, lufs } = await soundOf(file, 0.5, 2.5);
  assert.ok(Math.abs(pcm.length / RATE - 2) < 0.05);
  assert.ok(lufs < -10 && lufs > -40, `${lufs}`);
  const d = await startTestDaemon('sound-picture');
  try {
    const r = await tool(d, d.leadToken, 'ingest', { project: 'made', folder: dir, title: 'Made' });
    assert.ok([200, 201, 202].includes(r.status), r.text);
    const asset = await waitFor(() => d.store.db.prepare('SELECT asset FROM asset_paths').get()?.asset);
    const read = (q) => boardGet(d, `/api/board/sound-picture?${new URLSearchParams({ project: 'made', ...q })}`);
    const got = (await read({ clip: asset, from_s: 0.5, to_s: 2.5 })).json;
    assert.equal(got.picture.cols, 400);
    assert.equal(Buffer.from(got.picture.levels, 'base64').length, got.picture.cols * got.picture.rows);
    assert.ok(Math.abs(got.lufs - lufs) < 0.2);
    for (const [q, field] of [[{ clip: asset, from_s: 0, to_s: 60 }, 'to_s'], [{ clip: asset, from_s: 2, to_s: 1 }, 'to_s'], [{ from_s: 0, to_s: 1 }, 'version'], [{ clip: asset, from_s: 0, to_s: 1, file: '/etc/hosts' }, 'file'], [{ clip: 'a'.repeat(64), from_s: 0, to_s: 1 }, 'clip']]) {
      const no = await read(q);
      assert.ok(no.status >= 400 && no.status < 500, no.text);
      assert.ok(no.text.includes(field), no.text);
    }
  } finally { await d.stop(); }
});
