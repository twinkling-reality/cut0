// When words are said, by two programs that hear them and by the sound: SpeechTranscriber has the words, dictation the times.
// What the two say is made up here, and the talk is made of numbers (talk-made.mjs): this Mac is asked nothing.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { tmpDir, waitFor } from './helpers.mjs';
import { createIngest, probeOf } from '../src/ingest.mjs';
import { contentId, inspect } from '../src/media.mjs';
import { DAEMON, extractorActor, openStore } from '../src/store.mjs';
import { leveled, voicesHeard, withVoices } from '../src/voice-sounds.mjs';
import { linesApart, timedLines, voicesAlone, voicesIn } from '../src/word-hearing.mjs';
import { pairWords } from '../src/word-pairs.mjs';
import { wavOf, wavSamples, wordsByEar } from '../src/word-times.mjs';
import { RATE, talkOf } from './talk-made.mjs';

const dir = tmpDir('word-hearing');
const near = (a, b, by = 0.03) => Math.abs(a - b) <= by;
// As the recogniser gives a line: the first word takes in what is before it, and the others are a tenth or two off.
const roughly = (line, k = 1) => line.map(([a, b, w], i) => [Math.max(0, a - (i ? 0.13 * k : 0.5)), b + (i % 2 ? 0.12 : -0.13) * k, w]).map(([a, b, w]) => [a, Math.max(a + 0.02, b), w]);
const segment = (words, more = {}) => ({ t: words[0][0], t_end: words.at(-1)[1], text: words.map((w) => w[2]).join(' '), words, ...more });

test('a word gets the time of the same word, also where the other wrote it in two, as a number or not at all', () => {
  const said = [[0, 0.4, 'Listen,'], [0.4, 0.9, 'the'], [0.9, 1.2, 'waterfall'], [1.2, 2, 'is'], [2, 2.3, 'loud.'], [3.2, 3.5, 'We'], [3.5, 3.6, 'have'], [3.6, 4, 'to'], [4, 4.2, 'go.'], [64, 65, 'Seven']];
  const other = [[0.1, 0.5, 'listen'], [0.55, 0.7, 'the'], [0.7, 1, 'water'], [1, 1.3, 'fall'], [2.1, 2.5, 'loud'], [2.9, 3, 'we'], [3, 3.4, 'have to'], [3.4, 3.8, 'go'], [30, 31, 'noise'], [64.2, 64.6, '7']];
  const got = pairWords(said, other);
  assert.deepEqual(got.map((w) => w[2]), said.map((w) => w[2]), 'the words stay');
  assert.deepEqual(got.map((w) => w[3]), [true, true, true, false, true, true, true, true, true, true]);
  assert.deepEqual([got[0], got[2], got[4], got[9]].map((w) => w.slice(0, 2)), [[0.1, 0.5], [0.7, 1.3], [2.1, 2.5], [64.2, 64.6]]);
  assert.ok(got[3][0] >= 1.3 && got[3][1] <= 2.1, 'what has no pair lies between those that have one');
  assert.ok(got.every(([a, b], i) => b > a && (!i || a >= got[i - 1][1])), JSON.stringify(got));
  assert.deepEqual(pairWords([], other), []); assert.deepEqual(pairWords(said, []).map((w) => w.slice(0, 3)), said);
  assert.equal(pairWords([[0, 1, 'boat']], [[5, 6, 'boat']])[0][3], false, 'the same word seconds away is another one');
  // Two marks with no letter in them beside one of the other's: a time that is no number would lose the whole line.
  const marks = pairWords([[0, 0.4, '-'], [0.4, 0.8, '-'], [0.9, 1.3, 'home']], [[0, 0.6, '-'], [0.9, 1.3, 'home']]); assert.ok(marks.every(([a, b]) => b > a), JSON.stringify(marks));
});
test('a long talk is paired in no time', () => {
  const many = Array.from({ length: 8000 }, (_, i) => [i * 0.3, i * 0.3 + 0.25, `w${i % 97}`]); const t = process.cpuUsage(); const got = pairWords(many, many.map(([a, b, w]) => [a + 0.05, b + 0.05, w]));
  assert.equal(got.filter((w) => w[3]).length, 8000); assert.ok(process.cpuUsage(t).user < 3e6);
});
test('at a pause a word ends and the next begins where the sound does, and where there is none its time stays', () => {
  const { samples, lines } = talkOf([{ who: 'low' }], { seed: 7 }); const off = lines[0].map(([a, b, w], i) => [a + (i % 2 ? 0.05 : -0.04), b + (i % 3 ? 0.04 : -0.05), w, true]);
  const got = wordsByEar(off, samples, { rate: RATE });
  assert.ok(got.every(([a, b], i) => near(a, lines[0][i][0]) && near(b, lines[0][i][1])), JSON.stringify([got, lines[0]]));
  const hum = Float32Array.from({ length: samples.length }, (_, i) => Math.sin(i / 5) * 0.3); const held = wordsByEar(off, hum, { rate: RATE });
  assert.ok(held.every(([a, b], i) => near(a, off[i][0]) && near(b, off[i][1])), 'a steady noise tells nothing');
  const slow = wordsByEar([[0.55, 1.2, 'no', true]], talkOf([{ who: 'low', words: 2 }], { seed: 7 }).samples.map((v, i) => (i > 0.6 * RATE && i < 1.15 * RATE ? Math.sin(i / 9) * 0.3 : v * 0.001)), { rate: RATE });
  assert.ok(near(slow[0][0], 0.6) && near(slow[0][1], 1.15), `a word that is drawn out is as long as it is heard: ${slow[0]}`);
});

// Two lines, the second said over by dictation as it hears the whole: it has to be given that line alone.
const talk = talkOf([{ who: 'low', text: ['boats', 'come', 'home', 'before', 'the', 'storm'] }, { who: 'high', text: ['nobody', 'told', 'me', 'about', 'any', 'storm'] }], { seed: 13 });
const rough = talk.lines.map((l) => segment(roughly(l), { speaker: 'speaker-1' }));
function stand({ times, isolate, sounds } = {}) {
  const asked = [];
  return { asked, async wordTimes(pieces, o) { asked.push({ n: pieces.length, locale: o.locale, long: pieces.map((p) => wavSamples(fs.readFileSync(p.file)).samples.length / RATE) }); return times(pieces, asked.length); }, ...(isolate ? { isolate } : {}), ...(sounds ? { personSounds: sounds } : {}) };
}
const given = () => { const file = path.join(dir, 'piece.wav'); fs.writeFileSync(file, wavOf(talk.samples, RATE)); return { pieces: [{ file, offset: 0 }], files: [{ segments: rough }], dir, locale: 'en-US' }; };

test('a line that dictation leaves out of the whole is given to it by itself, and nothing is left behind', async () => {
  const x = stand({ times: (pieces, n) => (n === 1 ? [talk.lines[0]] : pieces.map(() => talk.lines[1])) }); const o = given(); const was = fs.readdirSync(dir).sort();
  const { by, files } = await timedLines(x, o);
  assert.equal(by, 'dictation and sound'); assert.deepEqual(x.asked.map((a) => a.n), [1, 1], 'only the line that was left out is asked for again');
  assert.ok(x.asked[1].long[0] < 4 && x.asked[1].long[0] < x.asked[0].long[0] * 0.7, 'and only that much of the sound');
  const got = files[0].segments; assert.ok(got.every((l, k) => l.sure && l.words.every(([a, b], i) => near(a, talk.lines[k][i][0], 0.04) && near(b, talk.lines[k][i][1], 0.04))), JSON.stringify(got.map((l) => l.words)));
  assert.deepEqual(got.map((l) => [l.t, l.t_end, l.heard]), got.map((l, k) => [l.words[0][0], l.words.at(-1)[1], [rough[k].t, rough[k].t_end]])); assert.deepEqual(fs.readdirSync(dir).sort(), was);
});
test('a word neither of the two has a time for is named, and is no reason to leave the others as they were', async () => {
  const noisy = { ...given() }; fs.writeFileSync(noisy.pieces[0].file, wavOf(Float32Array.from(talk.samples, (v, i) => v * 0.2 + Math.sin(i / 5) * 0.3), RATE));
  const x = stand({ times: (pieces) => pieces.map(() => talk.lines.flatMap((l) => l.filter((_, i) => i !== 2))) }); const { files } = await timedLines(x, noisy);
  assert.deepEqual(files[0].segments.map((l) => [l.sure, l.rough]), [[false, [2]], [false, [2]]]);
});
test('without a model of dictation, or when it cannot be asked, the sound alone gives the times as ever', async () => {
  const alone = await timedLines({}, given()); assert.equal(alone.by, 'sound');
  for (const times of [() => null, () => { throw new Error('no answer'); }]) { const got = await timedLines(stand({ times }), given()); assert.deepEqual(got, alone); }
});
test('each line has its voice, by the sound as it is and the voice alone, and the turns go by it', async () => {
  const o = given(); const x = stand({ times: () => null, isolate: async (files) => { for (const f of files) fs.copyFileSync(f.from, f.to); return files; } }); const own = await voicesAlone(x, o); const got = await linesApart({ ...o, own });
  assert.deepEqual(got.files[0].segments.map((s) => s.speaker), ['speaker-1', 'speaker-2']); assert.deepEqual(got.turns.map((t) => [t.speaker, t.words_count]), [['speaker-1', 6], ['speaker-2', 6]]); assert.deepEqual(fs.readdirSync(dir), ['piece.wav']);
  assert.equal(await voicesAlone({}, o), null); assert.equal(await voicesAlone({ isolate: async () => { throw new Error('this Mac cannot'); } }, o), null); assert.equal(await linesApart({ ...o, own: null }), null, 'then the voices stay as they came'); assert.equal(await voicesIn({ ...o, own: null }), null);
});

test('a quiet voice is made as loud as one near by, and nothing is louder than it can be', () => {
  const quiet = talk.samples.map((v) => v * 0.02); const loud = leveled(quiet, RATE); const top = (x) => x.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
  assert.ok(top(loud) > top(quiet) * 8 && top(loud) <= 1, String(top(loud))); assert.ok(near(top(leveled(talk.samples, RATE)), top(talk.samples), 0.25)); assert.deepEqual([...leveled(new Float32Array(9000), RATE)].filter(Boolean), []);
});
test('what is heard the second time only adds, and nothing where there is music', () => {
  const w = (t, speech, top) => ({ t, d: 1, speech, top }); const first = [w(0, 0.2, [['wind', 0.8]]), w(0.5, 0.9, [['speech', 0.9]]), w(1, 0.1, [['music', 0.7]]), w(1.5, 0, [])];
  const got = withVoices(first, [w(0, 0.7, [['speech', 0.7], ['laughter', 0.4]]), w(0.5, 0.3, []), w(1, 0.9, [['speech', 0.9]]), w(0, 0.5, [['laughter', 0.6]])]);
  assert.deepEqual(got, [w(0, 0.7, [['wind', 0.8], ['speech', 0.7], ['laughter', 0.6]]), first[1], first[2], first[3]]); assert.equal(withVoices(first, null), first);
});

test('a clip that is taken in: a voice the first hearing missed is written down, with its times and its voice, and what is held back is silent both times', async () => {
  const home = tmpDir('word-hearing-ingest'); const src = path.join(home, 'talk.wav'); fs.writeFileSync(src, wavOf(talk.samples, RATE)); const store = openStore(path.join(home, 'cut0.db')); store.createProject(DAEMON, { id: 'demo', title: 'Demo' });
  const { id } = await contentId(src); store.recordAsset(extractorActor('probe', 'ffprobe', 'test'), 'demo', { id, path: src, type: 'audio', probe: probeOf(await inspect(src)) }); const work = path.join(home, 'made'); fs.mkdirSync(work); const heard = [];
  const loudIn = (file, a, b) => { const { samples } = wavSamples(fs.readFileSync(file)); let m = 0; for (let i = Math.round(a * RATE); i < Math.min(samples.length, b * RATE); i++) m = Math.max(m, Math.abs(samples[i])); return m; };
  const windows = (speech) => Array.from({ length: Math.floor(talk.seconds * 2) - 1 }, (_, i) => ({ t: i / 2, d: 1, speech, top: [] })); const [one, two] = talk.lines;
  const extractor = {
    async info() { return { ffmpeg: 'test', extract: 'cut0-extract test', speech_available: true }; }, async close() {},
    async wav(file, key, { mute = [] } = {}) { const to = path.join(work, `${key}.wav`); const between = mute.map(([a, b]) => `between(t,${a},${b})`).join('+'); execFileSync('ffmpeg', ['-nostdin', '-v', 'error', '-y', '-i', file, ...(between ? ['-af', `volume=0:enable='${between}'`] : []), '-ac', '1', '-ar', String(RATE), '-c:a', 'pcm_s16le', to]); return to; }, async dropWav(key) { fs.rmSync(path.join(work, `${key}.wav`), { force: true }); },
    async sound() { return { classifier: 'test', windows: windows(0.1) }; },
    async isolate(files) { for (const f of files) { heard.push(['isolate', loudIn(f.from, one[0][0], one.at(-1)[1])]); fs.copyFileSync(f.from, f.to); } return files; },
    async personSounds(files) { heard.push(...files.map((f) => ['sounds', loudIn(f, one[0][0], one.at(-1)[1])])); return files.map(() => windows(0.8)); },
    async speech(pieces) { return { locale: 'en-US', turns: [{ speaker: 'speaker-1', t: 0, t_end: 9, words_count: 1 }], files: pieces.map((p, i) => ({ file: i, segments: rough.filter((s) => s.t >= p.offset - 0.6 && s.t_end <= p.offset + 30 && s.words[1][0] > p.offset) })) }; },
    async wordTimes(pieces) { return pieces.map((p) => talk.lines.flat().filter((w) => w[0] >= p.offset)); },
  };
  const ingest = createIngest({ store, extractor, dataDir: home, pollMs: 50, loadLimit: Infinity, pressure: async () => 1 });
  const go = async () => { store.enqueueJob({ project: 'demo', ref: id, kind: 'sound' }); await ingest.start(); ingest.kick(); await waitFor(() => store.jobSummary('demo').idle, { timeoutMs: 180000 }); store.enqueueJob({ project: 'demo', ref: id, kind: 'speech' }); ingest.kick(); await waitFor(() => store.jobSummary('demo').idle, { timeoutMs: 180000 }); await ingest.stop(); };
  try {
    await go(); const lines = store.listObservations({ project: 'demo', asset: id, name: 'speech.text', full: true }).sort((a, b) => a.about.in_s - b.about.in_s);
    assert.deepEqual(lines.map((l) => [l.value.text, l.value.speaker, l.value.times]), [[rough[0].text, 'speaker-1', 'sound'], [rough[1].text, 'speaker-2', 'sound']]); assert.ok(lines.every((l, k) => l.value.words.every(([a, b], i) => near(a, talk.lines[k][i][0], 0.04) && near(b, talk.lines[k][i][1], 0.04))));
    const turns = store.listObservations({ project: 'demo', asset: id, name: 'speech.turn', full: true }); assert.deepEqual(turns.map((t) => t.value.speaker).sort(), ['speaker-1', 'speaker-2']); assert.equal(store.getRun(lines[0].run).params.times, 'dictation and sound');
    const own = (name) => store.listObservations({ project: 'demo', asset: id, name, full: true }); const sounds = () => own('speech.voice')[0].value.stretches.filter(([a, b]) => b > one[0][0] && a < one.at(-1)[1]).length;
    assert.ok(sounds() > 0); assert.deepEqual([own('speech.voice')[0].class, own('speech.also')[0].class], ['P', 'P']); assert.deepEqual(own('speech.also')[0].value.lines.map((l) => l[2]), rough.map((l) => l.text));
    assert.ok(heard.every(([, loud]) => loud > 0.05)); heard.length = 0; store.ownerHold({ asset: id, hold: [[one[0][0] - 0.1, one.at(-1)[1] + 0.1]] }); await go();
    assert.ok(heard.length >= 3 && heard.filter(([k]) => k === 'sounds').every(([, loud]) => loud < 0.001) && heard[0][1] < 0.001, `what is held back was listened to: ${JSON.stringify(heard)}`);
    assert.equal(sounds(), 0); assert.deepEqual(own('speech.also')[0].value.lines.map((l) => l[2]), [rough[1].text], 'nor what is understood of the voice alone');
    const after = store.listObservations({ project: 'demo', asset: id, name: 'speech.text', full: true }).filter((o) => o.value.text === two.map((w) => w[2]).join(' ')); assert.ok(after.length); assert.deepEqual(fs.readdirSync(work), []);
  } finally { await ingest.stop(); store.close(); }
});
