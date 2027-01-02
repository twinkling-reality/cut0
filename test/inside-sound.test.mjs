// Which clips a made sound was made of, held against waves that are made up here: the seconds that come out, in the made sound and in the clip. Whole files go
// through it in inside-found.test.mjs, and how often it is right on real footage scripts/inside-eval.mjs says.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { RATE, findInSound, printOf } from '../src/inside-sound.mjs';
import { film, song } from './waves-made.mjs';

test('where a clip begins and ends in a long made sound is told to the tenth, also after most of a minute', async () => {
  const street = song(4, 50); const made = film(60, 0.12, [2, 4, 9, street], [50, 20, 27, street]); const waveAt = (_, from, to) => { const a = Math.round(from * RATE); const wave = new Float32Array(Math.round(to * RATE) - a); for (let i = Math.max(0, -a); i < wave.length && a + i < street.length; i++) wave[i] = street[a + i]; return { from_s: a / RATE, wave }; };
  const found = await findInSound(made, [{ id: 'street', print: printOf(street) }], waveAt, { speeds: [] }); assert.deepEqual(found.map((f) => [f.from_s, f.to_s, f.in_s, f.out_s].map((x) => Math.round(x * 10) / 10)), [[2, 7, 4, 9], [50, 57, 20, 27]]);
});
