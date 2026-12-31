// A singer who hardly pauses with a band behind: a line of half a minute is split where the singer breathes, and the ends that are found are
// counted against the words, which are known. And a passage of a length: none that begins or ends in the middle of a line stands first
// where another one is there, and the nearest better length is told beside it. The songs are made here, with a voice of this Mac.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createExtractor } from '../src/extract.mjs';
import { beatsHeard } from '../src/ingest/common.mjs';
import { cutterMap, laterBy } from '../src/song-cutter.mjs';
import { nearLength, passagesOf, sceneOfLength } from '../src/song-for-scene.mjs';
import { makeBreaths } from './song-breaths-made.mjs';

const SONGS = { short: { seed: 101, bpm: 135, bars: 48, db: 1, breath: [0.1, 0.25] }, echo: { seed: 102, bpm: 124, bars: 48, db: 1, room: 0.35, phrase: [2, 4, 2] } }; let dir; const all = {};
before(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cut0-breaths-')); const ex = createExtractor({ workDir: path.join(dir, 'work') });
  for (const [name, spec] of Object.entries(SONGS)) { const made = await makeBreaths(dir, name, spec); const heard = await ex.songHeard(made.file, { key: name }); const { beats, downbeats } = beatsHeard(await ex.music(made.file, { key: name })); all[name] = { ...made, heard, beats, bars: downbeats, map: cutterMap(heard, { beats }) }; }
});
after(() => { fs.rmSync(dir, { recursive: true, force: true }); });
// Where an end lies: between two phrases, between two words of one, or inside a word.
const kindOf = ({ phrases, words }, a, b) => (phrases.slice(1).some(([y], i) => a < y + 0.08 && b > phrases[i][1] - 0.08) ? 'phrase' : words.some(([x]) => Math.abs(b - x) < 0.09) ? 'between' : 'word');

test('a long line is split where the singer breathes, and hardly ever inside a word', (t) => {
  const n = { phrase: 0, between: 0, word: 0 }; let [found, of, were] = [0, 0, 0];
  for (const [name, s] of Object.entries(all)) {
    const lines = s.map.singing.lines; const rests = lines.slice(1).map((l, i) => [lines[i].to_s, l.from_s, lines[i].end]); const one = { phrase: 0, between: 0, word: 0 }; for (const [a, b, end] of rests) if (end && b - a < 0.35 - 1e-6) one[kindOf(s, a, b)]++; for (const k in n) n[k] += one[k];
    const gaps = s.phrases.slice(1).map(([y], i) => [s.phrases[i][1], y]); const hit = (l) => gaps.filter(([x, y]) => l.some(([a, b]) => a < y + 0.08 && b > x - 0.08)).length; of += gaps.length; found += hit(rests); were += hit(rests.filter(([a, b, end]) => !end || b - a >= 0.35 - 1e-6)); t.diagnostic(`${name}: ${gaps.length} breaths, split ${JSON.stringify(one)}, the longest line ${Math.max(...lines.map((l) => l.to_s - l.from_s)).toFixed(1)} s`);
    assert.ok(rests.every(([, , end]) => [undefined, 'likely', 'perhaps'].includes(end))); assert.ok(lines.every((l) => l.to_s > l.from_s)); assert.deepEqual(laterBy(s.map, 10).singing.lines.map((l) => l.end), lines.map((l) => l.end));
  }
  t.diagnostic(`${were} of ${of} ends of phrases by their rests alone, ${found} with the breaths`); const made = n.phrase + n.between + n.word; assert.ok(made >= 6, JSON.stringify(n)); assert.ok(n.word <= Math.max(1, made * 0.1), JSON.stringify(n)); assert.ok(n.phrase >= made * 0.7, JSON.stringify(n)); assert.ok(found >= of * 0.6 && found >= were + 5, `${found} of ${of}`);
});

test('a line with a breath too weak to be told stays one line', () => {
  const step = 0.05; const mix = Array.from({ length: 600 }, () => -12); const voice = mix.map((_, i) => (i % 40 === 20 ? -30 : -15)); const { lines } = cutterMap({ step, seconds: 30, mix, voice, windows: Array.from({ length: 30 }, (_, i) => [i, 0.9, 0]) }, { beats: Array.from({ length: 60 }, (_, i) => i * 0.5) }).singing; assert.equal(lines.length, 1); assert.equal(lines[0].end, undefined);
});

test('no passage that cuts a line stands first where one does not, and the nearest better length is beside it', (t) => {
  let near = 0; for (const [name, s] of Object.entries(all)) for (const long of [15, 25, 40]) {
    const scene = sceneOfLength(long); const song = { off: 0, heard: s.heard, bars: s.bars, cutter: s.map }; const [first] = passagesOf(scene, song); const cuts = (a, b) => s.map.singing.lines.some((l) => [a, b].some((x) => x > l.from_s + 0.1 && x < l.to_s - 0.1));
    assert.ok(!cuts(first.song_s, first.to_s), `${name} ${long}: ${first.song_s} to ${first.to_s}`); assert.ok(Math.abs(first.to_s - first.song_s - long) < 0.02); const x = nearLength(scene, song, first); if (!x) continue; near++; t.diagnostic(`${name}, ${long} s: ${first.song_s} to ${first.to_s}. ${x.seconds} s: ${x.song_s} to ${x.to_s}, begins ${x.begins}, ends ${x.ends}`);
    assert.ok(Math.abs(x.seconds - long) <= 0.15 * long + 0.01 && x.seconds !== long && Math.abs(x.to_s - x.song_s - x.seconds) < 0.02); assert.ok(!cuts(x.song_s, x.to_s)); assert.ok(x.for.length + x.against.length > 0);
  }
  assert.ok(near >= 3, `${near}`);
});
