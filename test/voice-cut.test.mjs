// A cut that goes through a voice, also where no word of it was understood, and none where the voice is still although a word
// was written down there. The voice alone is made of numbers (talk-made.mjs); film, clips and words are made up.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { extractorActor } from '../src/store.mjs';
import { filmNow } from '../src/compare.mjs';
import { OWNER_READER } from '../src/continuity/context.mjs';
import { createStoryChecks } from '../src/continuity/plain-findings.mjs';
import { saidAt } from '../src/continuity/transitions.mjs';
import { underHold } from '../src/holds.mjs';
import { voicesIn } from '../src/word-hearing.mjs';
import { linesBySound, voiceStretches, wavOf, withVoice, wordsByEar } from '../src/word-times.mjs';
import { madeFilm, P, CLIPS } from './loop-made.mjs';
import { RATE, dice, talkOf } from './talk-made.mjs';
import { tempDir } from './temp-folder.mjs';

const near = (a, b, by = 0.03) => Math.abs(a - b) <= by;
// The same talk in a wind as loud as its words, and the voice alone as a Mac gives it.
const talk = talkOf([{ who: 'low' }, { who: 'high' }], { seed: 11 }); const alone = talk.samples;
const r = dice(5); let gust = 0; const wind = talk.samples.map((v) => { gust = gust * 0.98 + (r() - 0.5) * 0.35; return v * 0.5 + gust * 0.35; });

test('in a wind the edges of a word are told from the voice alone, and from the sound itself where the voice stands well over the rest', () => {
  const off = talk.lines.flat().map(([a, b, w], i) => [a + (i % 2 ? 0.04 : -0.04), b + (i % 3 ? 0.04 : -0.04), w, true]); const true_ = talk.lines.flat();
  const far = (words) => words.reduce((s, [a, b], i) => s + Math.abs(a - true_[i][0]) + Math.abs(b - true_[i][1]), 0) / words.length / 2;
  const own = linesBySound([{ t: 0, t_end: talk.seconds, words: off }], wind, { rate: RATE, offset: 0, paired: [off], alone })[0].words; const without = linesBySound([{ t: 0, t_end: talk.seconds, words: off }], wind, { rate: RATE, offset: 0, paired: [off] })[0].words;
  assert.ok(far(own) < 0.015 && far(without) > far(own) * 2, `${far(own)} with the voice alone, ${far(without)} without`);
  const wrong = new Float32Array(alone.length); assert.deepEqual(wordsByEar(off, talk.samples, { rate: RATE, own: linesOwn(wrong) }), wordsByEar(off, talk.samples, { rate: RATE }), 'a voice that stands alone already needs no taking out');
});
const linesOwn = (x) => new Float32Array(Math.floor(x.length / 160)).fill(-100);

test('where a voice sounds is told in stretches, closed over the short gaps inside of it', () => {
  const got = voiceStretches(alone, { rate: RATE, offset: 10 }); const [first, second] = talk.lines;
  for (const line of [first, second]) { const [a, b] = [line[0][0] + 10, line.at(-1)[1] + 10]; assert.ok(got.some(([x]) => near(x, a)) && got.some(([, y]) => near(y, b)), JSON.stringify([got, a, b])); }
  assert.ok(!got.some(([a, b]) => a < 10 + first.at(-1)[1] + 0.2 && b > 10 + second[0][0] - 0.2), 'nobody speaks between the lines');
  assert.deepEqual(voiceStretches(new Float32Array(RATE * 3), { rate: RATE }), [], 'and nobody in silence');
});

test('what is said at a second: a word, a voice nobody understood, and nothing between two words or where the voice is still', () => {
  const words = [[1, 1.5, 'the', 0, true], [1.5, 2, 'boat', 0, true], [3, 3.6, 'gone', 1, true]]; const voice = [[1, 2.4], [5, 5.8]];
  assert.deepEqual(saidAt({ words, voice }, 1.2), { in_s: 1, out_s: 1.5, word: 'the' });
  assert.equal(saidAt({ words, voice }, 1.52), null, 'right between two words'); assert.equal(saidAt({ words, voice }, 2.09), null, 'and right after one'); assert.deepEqual(saidAt({ words, voice }, 2.2), { in_s: 2, out_s: 2.4, voice: true }, 'from the last word that was understood'); assert.equal(saidAt({ words, voice }, 3.3), null, 'a word where the voice is still was written at a wrong time');
  assert.deepEqual(saidAt({ words, voice }, 5.4), { in_s: 5, out_s: 5.8, voice: true }); assert.equal(saidAt({ words, voice }, 5.03), null, 'at its edge'); assert.equal(saidAt({ words, voice }, 4), null);
  assert.deepEqual(saidAt({ words }, 3.3), { in_s: 3, out_s: 3.6, word: 'gone' }, 'a clip heard before has its words alone');
  assert.deepEqual(saidAt({ words, voice, untold: [[2.9, 4]] }, 3.3)?.word, 'gone', 'a voice that is not told is not silence');
});

test('the murmur of a crowd is nobody: a cut through it is not one through a voice, and one through somebody who stands out of it is', async () => {
  const seconds = 12; const many = Float32Array.from({ length: RATE * seconds }, () => 0); for (let k = 0; k < 12; k++) { const one = talkOf(Array.from({ length: 8 }, () => ({ who: ['low', 'high', 'child'][k % 3], pause: 0.1 })), { seed: 60 + k, before: 0.05 }).samples; for (let i = 0; i < many.length; i++) many[i] += one[(i + k * 5000) % one.length] / 4; }
  const dir = tempDir('voice-cut-crowd'); const file = path.join(dir, 'piece.wav'); const quiet = dice(9);
  // What a Mac takes out of a crowd: a voice well under the rest. And of somebody near: most of what sounds.
  const cuts = async (sound, own) => { fs.writeFileSync(file, wavOf(sound, RATE)); const voice = await voicesIn({ pieces: [{ file, offset: 0 }], own: [{ rate: RATE, samples: own }] }); return { voice, hits: Array.from({ length: 20 }, (_, i) => saidAt({ words: [], voice }, 1 + i / 2)).filter(Boolean).length, kept: withVoice([], voice).length }; };
  const murmur = many.map((v) => v * 0.2 + (quiet() - 0.5) * 0.01); const crowd = await cuts(many.map((v, i) => v * 0.2 + many[(i + 40000) % many.length] * 0.8), murmur);
  assert.ok(crowd.voice.length && crowd.hits === 0 && crowd.kept === 0, JSON.stringify([crowd.hits, crowd.kept, crowd.voice.slice(0, 5)]));
  const one = Float32Array.from(many, (_, i) => talk.samples[i % talk.samples.length]); const near_ = await cuts(one.map((v, i) => v + many[i] * 0.1), one); assert.ok(near_.hits >= 8 && near_.kept > 4, JSON.stringify([near_.hits, near_.kept]));
});

let f; let chat; const at = (clip, from, to) => [clip, from, to, { sound_in: from, sound_out: to }];
before(async () => {
  f = await madeFilm('voice-cut'); await f.owned('setting', { name: 'share.speech', value: true });
  const heard = (clip, items, params = {}) => { const run = f.d.store.startRun(extractorActor('cut0.speech', 'speech', 'test'), P, { asset: clip, params }); f.d.store.observe(run, items.map((x) => ({ class: 'P', about: { asset: clip }, ...x }))); };
  heard(CLIPS.boat, [{ name: 'speech.text', about: { asset: CLIPS.boat, in: '1', out: '3' }, value: { text: 'the harbour', times: 'sound', words: [[1, 1.8, 'the'], [2, 3, 'harbour']] } }, { name: 'speech.voice', value: { stretches: [[1, 1.8], [2, 2.45], [6, 7.2], [9, 10]] } }], { muted: [[7, 8]] });
  heard(CLIPS.net, [{ name: 'speech.voice', value: { stretches: [[3, 4]] } }]);
  chat = await f.chat(); await f.hear(chat.token, 'session_brief', { session: 'voice-cut' }); await f.owned('rule', { text: 'Never cut inside a word.', level: 'work' });
});
after(async () => { await f?.d.stop(); });
const cont = (version, token = null) => (token ? f.ask(token, 'read', { uri: `cut0://continuity/${P}?version=${version}` }) : f.board(`/api/board/continuity?project=${P}&version=${version}`));
const plain = (list) => list.map((x) => [x.clip.shot, x.edge, x.source_at_s, x.word ?? null, x.voice ?? false]);

test('a version: a cut through a voice is found in a clip with no word at all, said as what it is, and counts for the rule', async () => {
  const v = await f.save('opening-v1', f.cut(at('boat', 0, 1.4), at('net', 0, 3.5), at('boat', 2.7, 6.6), at('net', 1, 2)));
  const { mid_word_cut: cuts, findings } = await cont(v);
  assert.deepEqual(plain(cuts), [[1, 'out', 1.4, 'the', false], [2, 'out', 3.5, null, true], [3, 'out', 6.6, null, true]], 'and none at 2.7, where a word is written and the voice is still');
  assert.match(findings.find((x) => x.detail?.voice).message, /ends inside a voice .*no word was understood/);
  // The checks of all versions at once, as the story reads them, find the same.
  const story = createStoryChecks(f.d.store, f.d.store, P, { film: filmNow(f.d.store, P, OWNER_READER).film, branches: f.d.store.listBranches({ project: P }) }).forVersion(v).findings; assert.deepEqual(story.map((x) => x.detail?.voice ?? false), findings.map((x) => x.detail?.voice ?? false));
  // An agent that reads the clip has how many there are, not all of them.
  const record = (await f.ask(chat.token, 'read', { uri: `cut0://asset/${CLIPS.boat}` })); assert.match(JSON.stringify(record), /"stretches":4/);
  assert.match(await f.hear(chat.token, 'version_faults', { session: 'voice-cut', version: v }), /the end of shot 2[^;]*\(a voice, no word of it understood\)/);
  const taste = (await f.board(`/api/board/taste?project=${P}&version=${v}`)).warnings.map((w) => w.sentence ?? '').join('\n'); assert.match(taste, /ends while a voice is heard/); assert.match(taste, /ends in the middle of a spoken word/);
});

test('a cut that cut0 lays by itself is where the voice is still, and not only where no word is written', async () => {
  assert.deepEqual(withVoice([[1, 1.5, 'the'], [1.5, 2, 'boat'], [4, 4.4, 'so']], [[0.9, 2.3], [3, 3.5], [4.1, 4.3]]), [[0.9, 1.5, 'the'], [1.5, 2.3, 'boat'], [3, 3.5], [4, 4.4, 'so']]);
  const { store } = f.d; const song = 'a0000000000000777'; store.recordAsset(extractorActor('probe', 'ffprobe', 'test'), P, { id: song, path: '/made/song.wav', type: 'audio', probe: { duration: 16, channels: 2, sample_rate: 48000, sound: { channels: 2, rate: 48000 } } });
  const env = extractorActor('music', 'cut0-music', '1'); const run = store.startRun(env, P, { asset: song }); const beats = Array.from({ length: 17 }, (_, i) => i / 2); store.observe(run, [{ name: 'music.beats', about: { asset: song }, value: { bpm: 120, beats, downbeats: beats.filter((b) => b % 2 === 0) } }]);
  store.observe(store.startRun(extractorActor('segment', 'cut0-seg', '1'), P, {}), [{ name: 'segment.moment', about: { asset: CLIPS.lamp, in: 6, out: 8 }, value: { motion: 0.95, loudness: -8, speech: 0.8 } }]);
  const say = store.startRun(extractorActor('cut0.speech', 'speech', 'test'), P, { asset: CLIPS.lamp }); const stretches = [[5.2, 6.5], [7.4, 8.6]]; store.observe(say, [{ name: 'speech.text', class: 'P', about: { asset: CLIPS.lamp, in: '1', out: '1.4' }, value: { text: 'so', times: 'sound', words: [[1, 1.4, 'so']] } }, { name: 'speech.voice', class: 'P', about: { asset: CLIPS.lamp }, value: { stretches } }]);
  const { shots } = await f.board(`/api/board/assemble?project=${P}&song=${song}&end_s=2&target_shot_s=2`); const mine = shots.filter((x) => x.asset === CLIPS.lamp); assert.ok(mine.length, JSON.stringify(shots)); const cut = (t) => stretches.some(([a, b]) => t > a + 0.06 && t < b - 0.06);
  assert.deepEqual(mine.flatMap((x) => [x.in_s, x.out_s]).filter(cut), [], JSON.stringify(mine.map((x) => [x.in_s, x.out_s])));
});

test('what is held back: no voice is told of it, nor one that runs into it, and what is private without shared speech stays so', async () => {
  const v = await f.save('opening-v2', f.cut(at('boat', 0, 1.4), at('net', 1, 2), at('boat', 5, 6.6), at('net', 1, 2), at('boat', 8, 9.5)));
  const agent = async () => { const x = await cont(v, chat.token); return plain((x.records ?? x).mid_word_cut ?? []); };
  assert.deepEqual((await agent()).map((x) => x[2]), [1.4, 6.6, 9.5]);
  await f.owned('setting', { name: 'share.speech', value: false }); assert.deepEqual(await agent(), []); await f.owned('setting', { name: 'share.speech', value: true });
  await f.owned('hold', { asset: CLIPS.boat, hold: [[7, 8]] }); assert.deepEqual((await agent()).map((x) => x[2]), [1.4, 9.5], 'a voice that runs into it');
  await f.owned('hold', { asset: CLIPS.boat, hold: [[6.8, 8]] }); assert.deepEqual(await agent(), [], 'nor anything of a hearing that heard some of it');
  const o = { name: 'speech.voice', about: { asset: CLIPS.boat }, value: { stretches: [[1, 2], [3, 4], [5, 6]] } }; assert.deepEqual(underHold(o, [[3.5, 3.7]]).value.stretches, [[1, 2], [5, 6]]); assert.equal(underHold(o, true), null);
});
