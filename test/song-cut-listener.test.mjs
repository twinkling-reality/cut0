// The program that hears where a song was joined (src/song-cut-listener.mjs), with what it was taught
// (scripts/song-cut-listener.json): it has to find joins made badly, and nothing in a song that nobody cut, before anything it
// says of the cutting of songs means something. How often it does, on many songs: node scripts/song-cut-eval.mjs --teach.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { hear, oddAt } from '../src/song-cut-listener.mjs';
import { composeSong, renderSong, spliced } from '../src/song-cut-songs.mjs';

const RATE = 44100; const model = JSON.parse(fs.readFileSync(new URL('../scripts/song-cut-listener.json', import.meta.url), 'utf8'));
const song = composeSong({ name: 'heard', seed: 9, bpm: 116, key: 45, feel: 'live', ends: 'chord', plan: [['intro', 4, 0.5], ['verse', 8, 0.6], ['chorus', 8, 1, 'lift'], ['verse', 8, 0.6], ['chorus', 8, 1, 'lift']].map(([label, bars, energy, prog]) => ({ label, bars, energy, parts: ['piano:arp', 'bass:eights', 'drums:rock', ...(energy === 1 ? ['strings:held'] : [])], ...(prog ? { prog } : {}) })) });
const sound = renderSong(song, { rate: RATE }); const { bars } = song.truth; const end = song.seconds; const joined = (out, on, o = {}) => { const { out: x, joins } = spliced(sound, RATE, [{ from: 0, to: out }, { from: on, to: end, gain: o.gain }], o.fade ?? 0.006); return oddAt(hear(x, RATE), model, joins[0]); };

test('of joins made badly it hears most: half a beat or a beat too many, another harmony, cut anywhere', () => {
  const beat = bars[10].beats[1] - bars[10].beats[0]; const said = [['half a beat', bars[8].t - 0.012, bars[24].t - 0.012 + beat / 2], ['a beat', bars[8].t - 0.012, bars[24].beats[1] - 0.012], ['another harmony', bars[7].t - 0.012, bars[30].t - 0.012], ['two bars lost', bars[7].t - 0.012, bars[21].t - 0.012], ['anywhere', bars[9].t + 0.7, bars[31].t + 1.6]].map(([what, out, on]) => [what, joined(out, on)]);
  assert.ok(said.filter(([, odd]) => odd > model.line).length >= 4, `the line is ${model.line}: ${JSON.stringify(said)}`);
});
test('nothing is heard at the same places in the song as it is, nor where it is joined to the same music later on', () => {
  const h = hear(sound, RATE); for (const k of [7, 8, 9, 24, 30, 31]) assert.ok(oddAt(h, model, bars[k].t - 0.012) < model.line, `bar ${k}: ${oddAt(h, model, bars[k].t - 0.012)}`); const odd = joined(bars[6].t - 0.012, bars[22].t - 0.012, { fade: 0.02 }); assert.ok(odd < model.line, `the same music: ${odd}`);
});
