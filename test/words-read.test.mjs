// Whether what is said in a clip was read: "not read yet", "nobody talks" and "could not be read" are told apart by every read that
// gives spoken words, for a clip and for a film, and nothing of a clip that is held back. And a line that nobody may have said is marked
// as that, or never kept.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { bearer, mint, ownerPost, request, startTestDaemon, tmpDir, tool, waitFor } from './helpers.mjs';
import { createIngest } from '../src/ingest.mjs';
import { partlyRead, wordsByClip, wordsOfClip, wordsOfFilm } from '../src/words-read.mjs';
import { projectCoverage } from '../src/coverage.mjs';
import { DAEMON, extractorActor, openStore } from '../src/store.mjs';
import { wavOf } from '../src/word-times.mjs';

const id = (n) => `a${String(n).padStart(16, '0')}`;
const C = { talk: id(1), silent: id(2), mumble: id(3), later: id(4), broken: id(5), odd: id(6), mute: id(7), held: id(8), part: id(9) };
let d; let lane; let store;
const read = async (uri) => (await request(`${d.api}/api/read?uri=${encodeURIComponent(uri)}`, { headers: bearer(lane) })).json;
const heard = (asset, spans) => store.observe(store.startRun(extractorActor('sound', 'SoundAnalysis', 'test'), 'demo', { asset }), [{ name: 'sound.speech', about: { asset }, value: { spans } }]);
const wrote = (asset, lines) => { const run = store.startRun(extractorActor('speech', 'SpeechTranscriber', 'test'), 'demo', { asset, params: { muted: [], held: [] } }); if (lines.length) store.observe(run, lines.map(([a, b, text]) => ({ name: 'speech.text', about: { asset, in: String(a), out: String(b) }, value: { text, words: [], speaker: 'speaker-1' } }))); };
const steps = (asset) => { const sound = store.enqueueJob({ project: 'demo', ref: asset, kind: 'sound' }).id; return { sound, speech: store.enqueueJob({ project: 'demo', ref: asset, kind: 'speech', after: [sound] }).id }; };
const fail = (job, error, why) => { store.startJob(job); store.finishJob(job, 'failed', { error, data: { why } }); };

before(async () => {
  d = await startTestDaemon('words-read', { fcpWatch: false }); store = d.store; await d.ingest.stop(); // the steps below stand as they are put
  lane = await mint(d, 'lane-words');
  store.createProject(DAEMON, { id: 'demo', title: 'Demo' });
  for (const [name, asset] of Object.entries(C)) store.recordAsset(extractorActor('probe', 'ffprobe', 'test'), 'demo', { id: asset, path: `/made-up/${name}.mov`, type: 'video', probe: { type: 'video', duration: 10, plan: { hasAudio: name !== 'mute' }, ...(name === 'mute' ? {} : { sound: { codec: 'aac', rate: 48000 } }) } });
  heard(C.talk, [[1, 4]]); wrote(C.talk, [[1, 4, 'the pancake is on the ceiling']]);
  heard(C.silent, []); heard(C.mumble, [[2, 3]]); wrote(C.mumble, []);
  steps(C.later); fail(steps(C.broken).sound, 'It took too long.', 'job-time'); fail(steps(C.odd).sound, 'exit 3 in /secret/place', 'other');
  heard(C.held, []); heard(C.part, [[1, 2], [6, 7]]); wrote(C.part, [[6, 7, 'what nobody may hear']]);
  await ownerPost(d, 'setting', { project: 'demo', name: 'share.speech', value: true });
  await ownerPost(d, 'hold', { asset: C.held, hold: true }); await ownerPost(d, 'hold', { asset: C.part, hold: [[5, 8]] });
});
after(() => d?.stop());

const NOT = 'which does not say that nobody talks';
const FILM = `What is said was searched in 5 of 8 clips. 1 is not read yet, ${NOT} in it: cut0 goes on by itself, so ask again later. 2 could not be read: `;

test('each clip has one state, a held one none, and of one held in part only what is outside of that counts', () => {
  assert.deepEqual(Object.fromEntries(Object.entries(C).map(([k, asset]) => [k, wordsByClip(store, 'demo').get(asset)?.state ?? null])), { talk: 'talk', silent: 'nobody', mumble: 'unclear', later: 'not_read', broken: 'failed', odd: 'failed', mute: 'no_sound', held: null, part: 'nobody' });
  const line = (k, o) => wordsOfClip(store, 'demo', C[k], o)?.line ?? null;
  assert.equal(line('silent'), 'Listened to all of it: nobody talks.');
  assert.equal(line('mumble'), 'Listened to all of it: a voice is heard, and no word of it was understood.');
  assert.equal(line('later'), `What is said in it is not read yet, ${NOT}: it waits for its turn. cut0 has read 5 of 8 clips of this film.`);
  assert.match(line('broken'), /^What is said in it could not be read, which does not say that nobody talks: .*too long/);
  assert.equal(line('part'), 'No words were found in what of it is not held back.'); assert.equal(line('held'), null);
  assert.doesNotMatch(line('odd'), /exit|secret/, 'an agent is not told what a program answered'); assert.match(line('odd', { owner: true }), /exit 3/);
  const film = wordsOfFilm(store, 'demo');
  assert.deepEqual([film.clips, film.read, film.talk, film.nobody, film.unclear, film.no_sound, film.not_read, film.failed], [8, 5, 1, 2, 1, 1, 1, 2]);
  assert.match(film.line, /^What is said was read in 5 of 8 clips: words in 1, nobody talks in 3, a voice and no word understood in 1\. 1 is not read yet, /);
});

test('the search of what is said tells them apart for the film and for a clip', async () => {
  const none = await read('cut0://speech/demo?q=waffle');
  assert.equal(none.total, 0); assert.ok(none.line.startsWith(`0 speech matches for "waffle" in demo. ${FILM}`), none.line);
  assert.match(none.looked, /^Searched what is said in 5 clips \(50 seconds\)\. Heard clearly none of 1 line in 1 clip \(not measured\)\. What is said in 1 more \(10 seconds\) is not read yet, which does not say that nobody talks in it\. In 2 it could not be read\./);
  assert.ok((await read('cut0://speech/demo?q=pancake')).line.startsWith(`1 speech match for "pancake" in demo. ${FILM}`));
  const of = async (k) => { const r = await read(`cut0://speech/demo?asset=${C[k]}`); return [r.total, r.words?.state ?? null, r.line]; };
  assert.deepEqual(await of('talk'), [1, 'talk', '1 speech match in demo.']);
  assert.deepEqual(await of('silent'), [0, 'nobody', '0 speech matches in demo. Listened to all of it: nobody talks.']);
  assert.equal((await of('later'))[1], 'not_read'); assert.equal((await of('broken'))[1], 'failed');
  assert.deepEqual(await of('held'), [0, null, '0 speech matches in demo.'], 'of a held clip nothing is said');
  assert.match((await read(`cut0://speech-meta/demo?asset=${C.later}`)).line, /not read yet, which does not say that nobody talks/);
  assert.match((await read(`cut0://facts/demo?asset=${C.later}&kind=speech`)).line, /^0 range facts .* not read yet, which does not say that nobody talks/);
});

test('a clip and a stretch of it say it beside the lines', async () => {
  const words = async (uri) => (await read(uri)).words;
  assert.equal((await words(`cut0://asset/${C.talk}`)).state, 'talk'); assert.equal((await words(`cut0://asset/${C.silent}`)).state, 'nobody'); assert.equal((await words(`cut0://asset/${C.later}`)).state, 'not_read');
  assert.equal((await words(`cut0://range/${C.later}/1-3`)).state, 'not_read');
  assert.deepEqual(await words(`cut0://range/${C.talk}/6-8`), { state: 'elsewhere', line: 'Somebody talks in this clip, and no words were found in these seconds.' });
  assert.equal((await words(`cut0://range/${C.talk}/1-3`)).state, 'talk');
});

test('find and the footage search say it where little is found or the question is of what is said', async () => {
  assert.ok((await read('cut0://footage/demo?speech_q=waffle')).looked.includes(FILM));
  assert.ok((await read('cut0://footage/demo?has_speech=true')).looked.includes(FILM));
  assert.ok((await read('cut0://footage/demo?no_speech=true')).looked.includes(FILM));
  const find = async (args) => (await tool(d, lane, 'find', { project: 'demo', ...args })).json;
  for (const args of [{ text: 'waffle' }, { phrasings: ['somebody says waffle', 'a waffle'] }]) { const r = await find(args); assert.ok(JSON.stringify(r).includes(FILM), JSON.stringify(r).slice(0, 600)); }
});

test('what was read is told at the next question, though the log says nothing of a step that waits', () => {
  assert.equal(wordsOfClip(store, 'demo', C.later).state, 'not_read');
  const job = store.jobFor('sound', C.later, 'demo').id; store.startJob(job); assert.equal(wordsOfClip(store, 'demo', C.later).why, 'cut0 listens to it now');
  heard(C.later, []); store.finishJob(job, 'done'); assert.equal(wordsOfClip(store, 'demo', C.later).state, 'nobody');
  assert.match(projectCoverage(store, 'demo').line, /Not to the rest yet, or it could not be read: the line of cut0:\/\/speech\/demo says how many of each, and why\.$/);
});

test('a line under which no speech is heard says so wherever it is given, and stands after the others', async () => {
  const [windy, near] = [id(20), id(21)];
  for (const [asset, speech, top] of [[windy, [0.02, 0.6, 0.02, 0.02], [['wind', 0.9]]], [near, [0.9, 0.9, 0.7, 0.9], [['speech', 0.9], ['wind', 0.5]]]]) {
    store.recordAsset(extractorActor('probe', 'ffprobe', 'test'), 'demo', { id: asset, path: `/made-up/${asset}.mov`, type: 'video', probe: { type: 'video', duration: 4, sound: { codec: 'aac', rate: 48000 } } });
    store.observe(store.startRun(extractorActor('sound', 'SoundAnalysis', 'test'), 'demo', { asset }), [{ name: 'sound.windows', about: { asset }, value: { windows: speech.map((x, t) => ({ t, d: 1, speech: x, top })) } }, { name: 'sound.speech', about: { asset }, value: { spans: [[1, 2]] } }]);
    wrote(asset, [[0, 4, 'four hundred and two']]);
  }
  const why = 'speech is hardly heard where the line is, wind is'; const r = await read('cut0://speech/demo?q=hundred');
  assert.deepEqual(r.hits.map((h) => [h.asset, h.doubtful ?? null]), [[near, null], [windy, why]]);
  assert.match(r.line, /^2 speech matches for "hundred" in demo\. 1 is doubtful: hardly any speech is heard where it was written down, so it may be wind or water\./);
  assert.equal((await read(`cut0://asset/${windy}`)).speech[0].doubtful, why); assert.equal((await read(`cut0://range/${windy}/0-4`)).speech[0].doubtful, why); assert.ok(!('doubtful' in (await read(`cut0://asset/${near}`)).speech[0]));
});

test('only where a voice was heard is anything written down, whatever the recogniser gives for the rest', async () => {
  const home = tmpDir('words-made-up'); const film = openStore(path.join(home, 'cut0.db')); film.createProject(DAEMON, { id: 'film', title: 'Film' });
  const file = path.join(home, 'talk.wav'); fs.writeFileSync(file, wavOf(Float32Array.from({ length: 128000 }, (_, i) => 0.1 * Math.sin(i / 9)), 16000));
  film.recordAsset(extractorActor('probe', 'ffprobe', 'test'), 'film', { id: id(1), path: file, type: 'audio', probe: { type: 'audio', duration: 8, sound: { codec: 'pcm_s16le', rate: 16000 } } });
  const given = []; const segment = (t, t_end, text) => ({ t, t_end, text, words: [[t, t_end, text]], speaker: 'speaker-1' });
  const extractor = {
    async info() { return { ffmpeg: 'test', extract: 'test', speech_available: true }; }, closeWorkers() {}, async close() {}, async wav(from, key) { const to = path.join(home, `${key}.wav`); fs.copyFileSync(from, to); return to; }, async dropWav() {},
    async sound() { return { classifier: 'test', windows: Array.from({ length: 8 }, (_, t) => ({ t, d: 1, speech: t === 1 || t === 2 ? 0.9 : 0.1, top: [] })) }; },
    async speech(pieces) { given.push(...pieces.map((p) => p.offset)); return { locale: 'en-US', files: pieces.map((p, i) => ({ file: i, segments: [segment(1.2, 2.6, 'said'), segment(5, 6, 'invented')] })) }; },
  };
  const ingest = createIngest({ store: film, extractor, dataDir: home, pollMs: 20, loadLimit: Infinity, pressure: async () => 1 });
  try {
    const sound = film.enqueueJob({ project: 'film', ref: id(1), kind: 'sound' }).id; film.enqueueJob({ project: 'film', ref: id(1), kind: 'speech', after: [sound] }); await ingest.start(); ingest.kick(); await waitFor(() => film.jobSummary('film').idle, { timeoutMs: 60000 });
    assert.deepEqual(given, [0.7], 'it is given the seconds in which a voice was heard, and 0.3 s on each side');
    assert.deepEqual(film.listObservations({ project: 'film', asset: id(1), name: 'speech.text', full: true }).map((o) => o.value.text), ['said'], JSON.stringify(film.listJobs({ project: 'film' }).map((j) => [j.kind, j.status, j.note, j.error])));
  } finally { await ingest.stop(); film.close(); }
});

test('a clip of which probably not all was read says so, with why, and is in one list', async () => {
  const line = (in_s, out_s, text, alike = 1) => ({ in_s, out_s, text, clear: { alike } });
  assert.equal(partlyRead([[0, 4]], [line(0, 4, 'all of this was heard')]), null);
  assert.equal(partlyRead([[0, 1], [2, 9, -8]], [line(0, 1, 'hello there')]), null, 'the murmur of a crowd is nobody');
  assert.equal(partlyRead([[0, 1], [2, 9, 3]], [line(0, 1, 'hello there')]), 'a voice is heard for 7 s in which no word was written down');
  assert.equal(partlyRead([], [line(0, 1, 'get in the boat'), line(3, 4, 'Get in the boat!')]), 'one line is written down twice in a row');
  assert.equal(partlyRead([], [line(0, 1, 'no'), line(2, 3, 'no')]), null, 'a word said twice is only that');
  assert.equal(partlyRead([], [line(0, 3, 'four words of little sense', 0.2)]), 'of most words it is not sure');
  const loud = id(22); store.recordAsset(extractorActor('probe', 'ffprobe', 'test'), 'demo', { id: loud, path: `/made-up/${loud}.mov`, type: 'video', probe: { type: 'video', duration: 9, sound: { codec: 'aac', rate: 48000 } } });
  wrote(loud, [[0, 1, 'pelican on deck']]); const run = store.listObservations({ project: 'demo', asset: loud, name: 'speech.text', full: true })[0].run;
  store.observe(run, [{ name: 'speech.voice', about: { asset: loud }, value: { stretches: [[0, 1, 3], [2, 8, 3]] } }]);
  const why = 'a voice is heard for 6 s in which no word was written down'; const list = await read('cut0://speech/demo?partly=1');
  assert.deepEqual(list.partly.find((x) => x.asset === loud), { asset: loud, number: list.partly.find((x) => x.asset === loud).number, state: 'talk', why });
  assert.equal((await read(`cut0://asset/${loud}`)).words.partly, why); assert.match((await read(`cut0://speech/demo?asset=${loud}`)).line, /probably not all that is said is written down: a voice is heard for 6 s/);
  assert.match((await read('cut0://speech/demo?q=pelican')).line, /Of 1 clip with words probably not all was read: cut0:\/\/speech\/demo\?partly=1 lists it\./);
  assert.ok((await ownerPost(d, 'hold', { asset: loud, hold: true })).status < 300); assert.ok(!JSON.stringify(await read('cut0://speech/demo?partly=1')).includes(loud), 'nothing of a clip that is held back');
});
