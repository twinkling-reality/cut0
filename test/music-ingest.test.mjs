// The shape of a song through ingest: a synthetic song (src/music-eval.mjs) becomes observations
// of one music run, the tempo, sections and marks each with a confidence and the downbeats a bar
// guess with none; the owner's search finds where it stops, lifts and
// drops; a range read gives the beats and marks inside it; a held range keeps its beats, sections
// and marks (and the marks and sections told from the seconds around it) from every read and from
// what is measured again, and is silent in what the analysis hears, so no drop is told from it; a
// held file is not analysed; footage, and a sound file SoundAnalysis hears as speech more than
// music or as music in under a quarter of it, are not analysed as songs, and a newer run that
// finds none retires the older marks; a preview reads the project's own run. No real audio.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { tmpDir, makeMedia, startTestDaemon, boardGet, ownerPost, tool, mint, waitFor } from './helpers.mjs';
import { contentId } from '../src/media.mjs';
import { DAEMON, extractorActor } from '../src/store.mjs';
import { CASES, makeCase, writeWav } from '../src/music-eval.mjs';
import { Q, tv } from '../src/time.mjs';

const P = 'songs';
const P2 = 'songs-again';
let d;
let lane;
const ids = {};
const obs = (asset, name) => d.store.listObservations({ project: P, asset, name, full: true });
const idle = (p = P) => waitFor(() => { const j = d.store.jobSummary(p); return j.total > 1 && j.idle ? j : null; }, { timeoutMs: 300000 });
const search = (q) => boardGet(d, `/api/board/search?project=${P}&${q}`);
const near = (a, b, tol) => Math.abs(a - b) <= tol;

before(async () => {
  const dir = tmpDir('music-ingest');
  const folder = path.join(dir, 'songs');
  fs.mkdirSync(folder, { recursive: true });
  for (const [key, name, opts] of [['song', 'song', { rate: 48000, channels: 2 }], ['band', 'band-120', { rate: 44100 }], ['noise', 'noise', { rate: 44100 }], ['speech', 'speech', { rate: 44100 }]]) {
    const c = makeCase(CASES.find((x) => x.name === name), opts);
    const file = path.join(folder, `${key}.wav`);
    writeWav(file, c.channels, c.rate);
    ids[key] = (await contentId(file)).id;
  }
  const media = await makeMedia(folder, ['clip30.mp4']);
  ids.clip = (await contentId(media['clip30.mp4'])).id;
  d = await startTestDaemon('music-ingest', { dataDir: path.join(dir, 'data') });
  lane = await mint(d, 'lane-music');
  const r = await tool(d, d.leadToken, 'ingest', { project: P, folder, title: 'Songs' });
  assert.equal(r.status, 200, r.text);
  await idle();
  const again = path.join(dir, 'again');
  fs.mkdirSync(again);
  fs.copyFileSync(path.join(folder, 'song.wav'), path.join(again, 'song.wav'));
  const r2 = await tool(d, d.leadToken, 'ingest', { project: P2, folder: again, title: 'The same song' });
  assert.equal(r2.status, 200, r2.text);
  await idle(P2);
});
after(async () => { await d?.stop(); });

test('a song becomes one registered music run: tempo, sections and marks each with a confidence, beats and downbeats with none', () => {
  assert.equal(d.store.jobSummary(P).by_status.failed ?? 0, 0, JSON.stringify(d.store.listJobs({ project: P, status: 'failed' })));
  const [tempo] = obs(ids.song, 'music.tempo');
  const run = d.store.getRun(tempo.run);
  assert.equal(run.extractor, 'cut0.music');
  assert.match(run.version, /^cut0-extract 7; macOS /);
  assert.equal(run.params.rate, 22050);
  assert.ok(near(tempo.value.bpm, 120, 1) && tempo.value.confidence > 0.5, JSON.stringify(tempo.value));
  assert.equal(tempo.value.meter, 4);
  assert.deepEqual([run.params.gate, run.params.music_gate], [0.5, 0.25]);
  assert.ok(run.params.heard_music > 0.9 && run.params.heard_speech < 0.5, JSON.stringify(run.params));
  const [beats] = obs(ids.song, 'music.beats');
  assert.equal(beats.run, tempo.run);
  assert.ok(beats.value.beats.some((t) => near(t, 32, 0.03)) && beats.value.downbeats.some((t) => near(t, 32, 0.03)));
  assert.equal(beats.value.meter, 4);
  assert.ok(!('downbeat_confidence' in beats.value) && !('downbeat_confidence' in tempo.value), 'downbeats are a bar guess: no number says how sure they are');
  const sections = obs(ids.song, 'music.section');
  assert.deepEqual(sections.map((o) => Math.round(o.about.in_s)), [0, 8, 24, 32, 48, 66]);
  for (const o of sections) assert.ok(o.value.confidence > 0 && o.value.confidence <= 1, JSON.stringify(o.value));
  const marks = obs(ids.song, 'music.mark').map((o) => [o.value.kind, Math.round(o.about.in_s)]);
  assert.deepEqual(marks, [['lift', 8], ['drop', 32], ['silence', 48]]);
  for (const o of obs(ids.song, 'music.mark')) assert.ok(o.value.confidence > 0.5 && o.value.confidence <= 1);
});

test('speech-like sound is analysed after the sound analysis and found to have no steady beat, sections or marks; noise, where SoundAnalysis hears no music, is not analysed as a song; footage is not analysed as music', () => {
  const notes = { speech: ['done', 'no steady beat'], noise: ['skipped', 'SoundAnalysis heard music in 0 percent of the windows: not analysed as a song'] };
  for (const [key, [status, why]] of Object.entries(notes)) {
    const job = d.store.jobFor('music', ids[key], P);
    assert.deepEqual([job.status, job.after], [status, [d.store.jobFor('sound', ids[key], P).id]], key);
    const [tempo] = obs(ids[key], 'music.tempo');
    assert.deepEqual([tempo.value.bpm, tempo.value.no_beat], [null, why]);
    assert.deepEqual(obs(ids[key], 'music.beats')[0].value.beats, []);
    assert.deepEqual([obs(ids[key], 'music.mark'), obs(ids[key], 'music.section')], [[], []], key);
  }
  assert.equal(d.store.jobFor('music', ids.clip, P), null);
  assert.deepEqual(obs(ids.clip, 'music.tempo'), []);
});

test('the owner\'s search finds where the song stops, lifts and drops', async () => {
  const stop = await search('q=where the music stops');
  assert.equal(stop.status, 200, stop.text);
  const song = stop.json.groups.find((g) => g.asset.id === ids.song);
  const m = song.moments.find((x) => x.text.includes('stop'));
  assert.equal(m.kind, 'music');
  assert.ok(near(m.at.in_s, 48, 0.1) && near(m.at.out_s, 50, 0.1), JSON.stringify(m.at));
  const drop = (await search('q=drop&kind=music')).json.groups[0];
  assert.equal(drop.asset.id, ids.song);
  assert.deepEqual(drop.moments.map((x) => Math.round(x.at.in_s)), [32]);
  const lifts = (await search('q=lift&kind=music')).json.groups[0].moments.map((x) => Math.round(x.at.in_s)).sort((a, b) => a - b);
  assert.deepEqual(lifts, [8, 32]);
  assert.deepEqual(stop.json.groups.filter((g) => g.moments.some((x) => x.kind === 'music' && x.text.includes('stop'))).map((g) => g.asset.id), [ids.song], 'speech-like sound has no music stops');
});

test('a range read gives the beats, downbeats, sections and marks inside it', async () => {
  const r = await tool(d, lane, 'read', { uri: `cut0://range/${ids.song}/30-34` });
  assert.equal(r.status, 200, r.text);
  const { music } = r.json;
  assert.equal(music.beats.length, 8, JSON.stringify(music.beats));
  assert.ok(!('downbeat_confidence' in music), 'no number for the downbeats');
  assert.ok(music.beats.every((t) => t >= 30 && t < 34));
  assert.equal(music.downbeats.length, 2);
  assert.deepEqual(music.marks.map((x) => x.kind), ['drop']);
  assert.deepEqual(music.sections.map((x) => Math.round(x.in_s)), [24, 32]);
  const asset = await tool(d, lane, 'read', { uri: `cut0://asset/${ids.song}` });
  const series = asset.json.observations.find((o) => o.name === 'music.beats');
  assert.equal(series.value.meter, 4);
  assert.ok(!('downbeat_confidence' in series.value));
  assert.ok(series.value.beats > 100 && !Array.isArray(series.value.beats), 'a long series is summarised');
  const none = await tool(d, lane, 'read', { uri: `cut0://range/${ids.clip}/0-2` });
  assert.equal(none.json.music, null);
});

test('the same song in another project: a preview there reads that project\'s run, each beat and mark once', async () => {
  assert.equal(obs(ids.song, 'music.beats').length, 1);
  assert.equal(d.store.listObservations({ project: P2, asset: ids.song, name: 'music.beats' }).length, 1);
  const r = await tool(d, lane, 'preview', { project: P2, recipe: 'range', of: `cut0://range/${ids.song}/30-36` });
  assert.equal(r.status, 200, r.text);
  const { music } = r.json.parts[0];
  assert.equal(music.beats.length, 12, JSON.stringify(music.beats));
  assert.deepEqual(music.marks.map((m) => [m.kind, Math.round(m.t)]), [['drop', 2]]);
  assert.ok(!('downbeat_confidence' in music), 'no number for the downbeats');
});

test('a held range: nothing measured inside it is read or found, nothing of a run that heard it is given out until the song is measured again with it silent, and that stores none of it', async () => {
  await d.ingest.stop();
  const first = obs(ids.song, 'music.beats')[0].run;
  const posted = (await ownerPost(d, 'hold', { asset: ids.song, hold: [[46, 52]] })).status;
  const job = d.store.jobFor('music', ids.song, P).status;
  const old = await tool(d, lane, 'read', { uri: `cut0://range/${ids.song}/20-40` });
  const stop = await search('q=stop&kind=music');
  const drop = await search('q=drop&kind=music');
  const seen = await tool(d, lane, 'preview', { project: P, recipe: 'range', of: `cut0://range/${ids.song}/30-36` });
  d.ingest.start();
  assert.deepEqual([posted, job], [201, 'queued'], 'the hold makes the music job run again');
  assert.equal(old.json.music, null, 'until then the run that heard the held range gives out nothing, even far from it');
  assert.deepEqual([stop.json.moments, stop.json.held >= 1, drop.json.moments], [0, true, 0]);
  assert.equal(seen.json.parts[0].music, undefined, 'nor does a preview part');
  await idle();
  const r = await tool(d, lane, 'read', { uri: `cut0://range/${ids.song}/44-54` });
  assert.ok(r.json.music.beats.length > 0 && r.json.music.beats.every((t) => t < 46 || t >= 52), JSON.stringify(r.json.music.beats));
  assert.deepEqual(r.json.music.marks, []);
  const [beats] = obs(ids.song, 'music.beats');
  assert.notEqual(beats.run, first);
  assert.equal((await tool(d, lane, 'read', { uri: `cut0://range/${ids.song}/20-40` })).json.music.beats.length, 40, 'measured again with it silent, the song is given out');
  assert.ok(beats.value.beats.length > 100 && beats.value.beats.every((t) => t < 46 || t >= 52));
  const newest = (name) => obs(ids.song, name).filter((o) => o.run === beats.run);
  assert.deepEqual(newest('music.tempo'), [], 'no summary of the whole file while part of it is held');
  assert.deepEqual([beats.value.meter, 'downbeat_confidence' in beats.value], [null, false], 'nor its meter, and no number for its downbeats');
  assert.ok(newest('music.section').every((o) => o.about.out_s <= 40 || o.about.in_s >= 58), 'a section is told from the 6 s either side of its bounds');
  assert.ok(newest('music.mark').every((o) => o.about.out_s <= 41.5 || o.about.in_s >= 56.5), 'a mark from the 4.5 s either side');
  assert.deepEqual(newest('music.mark').map((o) => o.value.kind), ['lift', 'drop']);
});

test('a hold on the seconds a mark is told from covers the mark: in what is read, found and measured again', async () => {
  assert.equal((await ownerPost(d, 'hold', { asset: ids.song, hold: [[46, 52], [11, 11.5]] })).status, 201);
  await idle();
  const lifts = async () => (await search('q=lift&kind=music')).json.groups.flatMap((g) => g.moments.map((x) => Math.round(x.at.in_s))).sort((a, b) => a - b);
  assert.deepEqual(await lifts(), [32], 'the lift at 8 s is told from 3.5 s to 12.5 s');
  const r = await tool(d, lane, 'read', { uri: `cut0://range/${ids.song}/6-10` });
  assert.deepEqual(r.json.music.marks, []);
  const [beats] = obs(ids.song, 'music.beats');
  assert.deepEqual(obs(ids.song, 'music.mark').filter((o) => o.run === beats.run).map((o) => o.value.kind), ['drop']);
});

test('a hold changed while the song is measured has it measured once more after, however many changes; at start, a song measured with less held than is held now is measured again', async () => {
  const jobs = () => d.store.db.prepare("SELECT count(*) AS n FROM jobs WHERE kind = 'music' AND ref = ? AND project = ?").get(ids.song, P).n;
  const muted = () => d.store.getRun(obs(ids.song, 'music.beats')[0].run).params.held;
  const was = [[11, 11.5], [46, 52]];
  assert.deepEqual(muted(), was);
  await d.ingest.stop();
  d.ingest.remake('music', P, ids.song);
  d.store.startJob(d.store.jobFor('music', ids.song, P).id);
  const before = jobs();
  const posted = [];
  for (const end of [65, 66]) posted.push((await ownerPost(d, 'hold', { asset: ids.song, hold: [...was, [64, end]] })).status);
  const during = jobs();
  d.ingest.start();
  await idle();
  assert.deepEqual(posted, [201, 201]);
  assert.deepEqual([during - before, jobs() - before], [0, 1], 'the job running when the hold changes, twice, is followed by one more');
  assert.deepEqual(muted(), [...was, [64, 66]]);
  await d.ingest.stop();
  const more = [...was, [64, 66], [70, 71]];
  const grown = (await ownerPost(d, 'hold', { asset: ids.song, hold: more })).status;
  d.store.finishJob(d.store.jobFor('music', ids.song, P).id, 'skipped', { note: 'lost: the daemon stopped before it ran' });
  d.ingest.start();
  await idle();
  assert.equal(grown, 201);
  assert.deepEqual(muted(), more, 'at start, the song is measured again with what is held now silent');
});

test('a file SoundAnalysis hears as speech more than music, or as music in under a quarter of it, is not analysed as a song, and the run that says so retires the older sections and marks everywhere they are read', async () => {
  const windows = Array.from({ length: 40 }, (_, i) => ({ t: i, d: 1, top: i >= 30 ? [['music', 0.9]] : [['speech', 0.9]], speech: i >= 30 ? 0.1 : 0.9 }));
  const run = d.store.startRun(extractorActor('sound', 'SoundAnalysis', 'test'), P, { asset: ids.song, params: {} });
  d.store.observe(run, [{ name: 'sound.windows', value: { windows } }]);
  d.ingest.remake('music', P, ids.song);
  await idle();
  const job = d.store.jobFor('music', ids.song, P);
  assert.deepEqual([job.status, job.note], ['skipped', 'SoundAnalysis heard speech in 74 percent of the windows and music in 26 percent: not analysed as a song'], 'of the 39 windows outside the held ranges');
  assert.deepEqual([obs(ids.song, 'music.mark'), obs(ids.song, 'music.section')], [[], []]);
  assert.deepEqual(obs(ids.song, 'music.beats')[0].value.beats, []);
  assert.equal((await search('q=drop&kind=music')).json.moments, 0);
  const r = await tool(d, lane, 'read', { uri: `cut0://range/${ids.song}/30-34` });
  assert.deepEqual([r.json.music.marks, r.json.music.sections], [[], []]);
  const few = windows.map((w, i) => ({ ...w, top: i < 9 ? [['music', 0.9]] : [['noise', 0.9]], speech: 0.1 }));
  const third = d.store.startRun(extractorActor('sound', 'SoundAnalysis', 'test'), P, { asset: ids.song, params: {} });
  d.store.observe(third, [{ name: 'sound.windows', value: { windows: few } }]);
  d.ingest.remake('music', P, ids.song);
  await idle();
  const gated = d.store.jobFor('music', ids.song, P);
  assert.deepEqual([gated.status, gated.note], ['skipped', 'SoundAnalysis heard music in 23 percent of the windows: not analysed as a song'], 'music in 9 of the 39 windows, under a quarter');
  assert.deepEqual(obs(ids.song, 'music.mark'), []);
  const again = d.store.startRun(extractorActor('sound', 'SoundAnalysis', 'test'), P, { asset: ids.song, params: {} });
  d.store.observe(again, [{ name: 'sound.windows', value: { windows: windows.map((w) => ({ ...w, top: [['music', 0.9]], speech: 0.1 })) } }]);
  d.ingest.remake('music', P, ids.song);
  await idle();
  assert.equal(d.store.jobFor('music', ids.song, P).status, 'done', 'heard as music again, it is measured again');
  assert.deepEqual(obs(ids.song, 'music.mark').map((o) => o.value.kind), ['drop']);
});

test('a held file is not analysed', async () => {
  assert.equal((await ownerPost(d, 'hold', { asset: ids.band, hold: true })).status, 201);
  const before = obs(ids.band, 'music.beats')[0].run;
  d.ingest.remake('music', P, ids.band);
  await idle();
  const job = d.store.jobFor('music', ids.band, P);
  assert.deepEqual([job.status, job.note], ['skipped', 'held by the owner: not analysed']);
  assert.equal(obs(ids.band, 'music.beats')[0].run, before);
});

test('nothing told from a held range, or from the sound around it a decode can carry out of it, is in any record: a WAV, FLAC, MP3 and AAC song, held to the end of a beat', { timeout: 600000 }, async () => {
  const P4 = 'songs-formats';
  const folder = path.join(tmpDir('music-formats'), 'formats');
  fs.mkdirSync(folder, { recursive: true });
  // At 32 kHz: no other test's song has the same bytes.
  const c = makeCase(CASES.find((x) => x.name === 'song'), { rate: 32000 });
  const wavFile = path.join(folder, 'song.wav');
  writeWav(wavFile, c.channels, c.rate);
  const files = { 'song.wav': 0 };
  for (const [name, enc] of [['song.flac', ['-c:a', 'flac']], ['song.mp3', ['-c:a', 'libmp3lame', '-b:a', '192k']], ['song.m4a', ['-c:a', 'aac', '-b:a', '160k']]]) {
    await promisify(execFile)('ffmpeg', ['-nostdin', '-v', 'error', '-y', '-i', wavFile, ...enc, path.join(folder, name)]);
    files[name] = name.endsWith('.flac') ? 0 : Math.max(0.25, 12000 / 32000);
  }
  const r = await tool(d, d.leadToken, 'ingest', { project: P4, folder, title: 'One song four ways' });
  assert.equal(r.status, 200, r.text);
  await idle(P4);
  // The song's beats fall every half second: the hold ends on the beat at 31 s.
  const hold = [[30, 31]];
  for (const [name, pad] of Object.entries(files)) {
    const { id } = await contentId(path.join(folder, name));
    assert.equal((await ownerPost(d, 'hold', { asset: id, hold })).status, 201);
    await idle(P4);
    const all = d.store.listObservations({ project: P4, asset: id, full: true }).filter((o) => o.name.startsWith('music.'));
    const [beats] = all.filter((o) => o.name === 'music.beats');
    const { params } = d.store.getRun(beats.run);
    assert.deepEqual(params.held, hold, name);
    // A lossy file was encoded with what is held in it: the run says so, and which codec it was.
    assert.equal(params.source_lossy, pad > 0, name);
    assert.equal(params.source_codec, { 'song.wav': 'pcm_s16le', 'song.flac': 'flac', 'song.mp3': 'mp3', 'song.m4a': 'aac' }[name], name);
    assert.ok(params.muted.some(([a, b]) => a <= 30 - pad && b >= 31 + pad), `${name}: ${JSON.stringify(params.muted)} is silent past the hold by ${pad} s`);
    const near = (t) => t >= 30 - pad - 0.01 && t <= 31 + pad + 0.01;
    for (const o of all.filter((x) => x.run === beats.run)) {
      if (o.name === 'music.beats') assert.ok(![...o.value.beats, ...o.value.downbeats].some(near), `${name}: ${JSON.stringify(o.value.beats.filter((t) => t > 28 && t < 34))}`);
      else assert.ok(!(o.about.in_s - (o.name === 'music.section' ? 6 : 4.5) <= 31 + pad && o.about.out_s + (o.name === 'music.section' ? 6 : 4.5) >= 30 - pad), `${name}: ${o.name} ${o.about.in_s} to ${o.about.out_s}`);
    }
    assert.ok(beats.value.beats.some((t) => t > 33 && t < 34) && beats.value.beats.some((t) => t > 27 && t < 29), `${name}: the beats around it are read`);
    const read = await tool(d, lane, 'read', { uri: `cut0://range/${id}/28-34` });
    assert.ok(read.json.music && !read.json.music.beats.some(near), `${name}: ${JSON.stringify(read.json.music)}`);
  }
});

test('a release while the song is measured has it measured once more after, with nothing silent; at start, a song measured with more silent than is held now is measured again', async () => {
  const P4 = 'songs-released';
  const folder = path.join(tmpDir('music-released'), 'released');
  fs.mkdirSync(folder, { recursive: true });
  const c = makeCase(CASES.find((x) => x.name === 'song'), { rate: 48000 });
  const file = path.join(folder, 'song.wav');
  writeWav(file, c.channels, c.rate);
  const { id } = await contentId(file);
  const r = await tool(d, d.leadToken, 'ingest', { project: P4, folder, title: 'A released song' });
  assert.equal(r.status, 200, r.text);
  await idle(P4);
  const newest = () => d.store.listObservations({ project: P4, asset: id, name: 'music.beats', full: true })[0];
  const muted = () => d.store.getRun(newest().run).params.held;
  assert.equal((await ownerPost(d, 'hold', { asset: id, hold: [[46, 52]] })).status, 201);
  await idle(P4);
  assert.deepEqual(muted(), [[46, 52]]);
  // The release lands while the analysis is reading the song.
  const music = d.extractor.music;
  let open;
  const shut = new Promise((res) => { open = res; });
  d.extractor.music = async (...a) => { await shut; return music.apply(d.extractor, a); };
  let released;
  try {
    d.ingest.remake('music', P4, id);
    await waitFor(() => d.store.jobFor('music', id, P4).status === 'running', { timeoutMs: 300000 });
    released = (await ownerPost(d, 'release', { asset: id })).status;
  } finally {
    open();
    d.extractor.music = music;
  }
  await idle(P4);
  assert.equal(released, 201);
  assert.deepEqual(muted(), [], 'measured once more after the release, with nothing silent');
  assert.ok(newest().value.beats.some((t) => t >= 46 && t < 52));
  assert.equal((await ownerPost(d, 'hold', { asset: id, hold: [[46, 52]] })).status, 201);
  await idle(P4);
  assert.deepEqual(muted(), [[46, 52]]);
  await d.ingest.stop();
  const freed = (await ownerPost(d, 'release', { asset: id })).status;
  d.store.finishJob(d.store.jobFor('music', id, P4).id, 'skipped', { note: 'lost: the daemon stopped before it ran' });
  d.ingest.start();
  await idle(P4);
  assert.equal(freed, 201);
  assert.deepEqual(muted(), [], 'at start, the song is measured again with nothing silent');
});

test('songs ingested before music analysis existed are measured once at start', async () => {
  d.store.db.prepare("DELETE FROM jobs WHERE kind = 'music' AND ref = ?").run(ids.speech);
  await d.ingest.stop();
  d.ingest.start();
  await idle();
  assert.equal(d.store.jobFor('music', ids.speech, P).status, 'done');
  await d.ingest.stop();
  d.ingest.start();
  assert.equal(d.store.listJobs({ project: P, status: 'queued' }).length, 0, 'and only once');
});

test('a preview of a song carries its beats, downbeats and marks on the preview\'s clock', async () => {
  const r = await tool(d, lane, 'preview', { project: P, recipe: 'range', of: `cut0://range/${ids.song}/30-36` });
  assert.equal(r.status, 200, r.text);
  const { music } = r.json.parts[0];
  assert.equal(music.beats.length, 12, JSON.stringify(music.beats));
  assert.ok(near(music.beats[4], 2, 0.03), 'the beat at 32 s is 2 s into the preview');
  assert.deepEqual(music.downbeats.map(Math.round), [0, 2, 4]);
  assert.deepEqual(music.marks.map((m) => [m.kind, Math.round(m.t)]), [['drop', 2]]);
  const held = await tool(d, lane, 'preview', { project: P, recipe: 'range', of: `cut0://range/${ids.song}/44-54` });
  assert.ok(held.json.parts[0].music.beats.every((t) => t < 2 || t >= 8), 'nothing from the held range');
  const quiet = await tool(d, lane, 'preview', { project: P, recipe: 'range', of: `cut0://range/${ids.noise}/0-4` });
  assert.equal(quiet.status, 200, quiet.text);
  assert.equal(quiet.json.parts[0].music, undefined);
});

test('a held range is silent in what the analysis hears: the bass of a held verse does not make the chorus after it a drop', async () => {
  const P3 = 'songs-held';
  const folder = path.join(tmpDir('music-held'), 'held');
  fs.mkdirSync(folder, { recursive: true });
  const c = makeCase(CASES.find((x) => x.name === 'song'), { rate: 44100 });
  const file = path.join(folder, 'song.wav');
  writeWav(file, c.channels, c.rate);
  const { id } = await contentId(file);
  const r = await tool(d, d.leadToken, 'ingest', { project: P3, folder, title: 'A held verse' });
  assert.equal(r.status, 200, r.text);
  await idle(P3);
  const newest = () => {
    const [beats] = d.store.listObservations({ project: P3, asset: id, name: 'music.beats', full: true });
    return d.store.listObservations({ project: P3, asset: id, name: 'music.mark', full: true }).filter((o) => o.run === beats.run)
      .map((o) => [o.value.kind, Math.round(o.about.in_s)]).sort((a, b) => a[1] - b[1]);
  };
  assert.deepEqual(newest(), [['lift', 8], ['drop', 32], ['silence', 48]], 'heard whole, the chorus is a drop: its bass was there in the verse');
  assert.equal((await ownerPost(d, 'hold', { asset: id, hold: [[8, 24]] })).status, 201);
  await idle(P3);
  assert.equal(d.store.jobFor('music', id, P3).status, 'done');
  assert.deepEqual(newest(), [['lift', 32], ['silence', 48]], 'with the verse held it is silent to the analysis: no drop, and no mark told from it; the chorus lifts over the bars before it');
});

// An agent's post of the song of project songs-held, with its media.
const heldSongPost = (key, media) => {
  const [song] = d.store.listAssets('songs-held', { type: 'audio' });
  const file = d.store.assetPaths(song.id, 'songs-held')[0].path;
  const made = { how: 'script', basis: 'judged', rough: true, silent: false, unseen: 'a test pattern' };
  return { song: song.id, file, post: () => tool(d, lane, 'board_post', { project: 'songs-held', kind: 'preview', title: `A held song ${key}`, key, made, media: media(file) }) };
};
const lastJob = () => d.store.db.prepare('SELECT max(id) AS n FROM jobs').get().n;
const jobsSince = (id) => d.store.db.prepare('SELECT kind, ref FROM jobs WHERE id > ? ORDER BY id').all(id);

test('an agent\'s post remakes what a hold changes only when it changes the hold: the same hold posted again remakes nothing', async () => {
  const first = await heldSongPost('same-hold-1', (file) => [{ path: file, hold: [[30, 31]] }]).post();
  assert.equal(first.status, 201, first.text);
  await idle('songs-held');
  const before = lastJob();
  const again = [];
  for (const key of ['same-hold-2', 'same-hold-3']) again.push((await heldSongPost(key, (file) => [{ path: file, hold: [[30, 31]] }]).post()).json.id);
  assert.deepEqual(jobsSince(before).filter((j) => !again.includes(j.ref)), [], 'no music, proxy or older post media made again');
  await idle('songs-held');
});

test('a refused post writes no hold and remakes nothing', async () => {
  const { song, post } = heldSongPost('refused', (file) => [{ path: file, hold: [[34, 35]] }, { path: path.join(path.dirname(file), 'missing.wav') }]);
  const was = d.store.heldOf(song);
  const before = lastJob();
  const refused = await post();
  assert.equal(refused.status, 422, refused.text);
  assert.deepEqual(d.store.heldOf(song), was, 'no hold');
  assert.deepEqual(jobsSince(before), [], 'nothing queued');
});

test('a post that would put more than 64 ranges in a file\'s hold is refused with the fix, and writes nothing', async () => {
  const many = Array.from({ length: 65 }, (_, i) => [100 + i, 100.5 + i]);
  const { song, post } = heldSongPost('too-many', (file) => [{ path: file, hold: many }]);
  const was = d.store.heldOf(song);
  const before = lastJob();
  const refused = await post();
  assert.equal(refused.status, 422, refused.text);
  assert.match(refused.text, /at most 64 ranges.*join near ranges.*hold the whole file/);
  assert.deepEqual([d.store.heldOf(song), jobsSince(before)], [was, []]);
});

test('an owner\'s hold that would give a song more than 64 ranges holds it whole: it is measured again as held, so not analysed, and none of its music is read', async () => {
  const { song } = heldSongPost('-', () => []);
  await ownerPost(d, 'release', { asset: song });
  await idle('songs-held');
  const r = await ownerPost(d, 'hold', { asset: song, hold: Array.from({ length: 65 }, (_, i) => [i, i + 0.5]) });
  assert.equal(r.status, 201, r.text);
  assert.equal(d.store.heldOf(song), true);
  await idle('songs-held');
  const job = d.store.jobFor('music', song, 'songs-held');
  assert.deepEqual([job.status, job.note], ['skipped', 'held by the owner: not analysed']);
  const read = await tool(d, lane, 'read', { uri: `cut0://range/${song}/30-40` });
  assert.deepEqual([read.status, read.json.music], [200, null], read.text);
  await ownerPost(d, 'release', { asset: song });
  await idle('songs-held');
});

test('two posts racing on one file\'s hold: a post refused for the limit is not written, with nothing of its hold, and its key can be used again', { timeout: 300000 }, async () => {
  const racer = await mint(d, 'lane-race');
  const clip = d.store.assetPaths(ids.clip, P)[0].path;
  const ranges = (n, from) => Array.from({ length: n }, (_, i) => [from + i * 0.5, from + i * 0.5 + 0.1]);
  const posts = () => d.store.db.prepare('SELECT count(*) AS n FROM posts').get().n;
  const written = (key) => d.store.db.prepare('SELECT id FROM posts WHERE key = ?').get(key);
  let raced = 0;
  await ownerPost(d, 'release', { asset: heldSongPost('-', () => []).song });
  for (let t = 0; t < 8; t++) {
    // The slow post checks its song first, then reads a dozen files while the fast one posts.
    const slow = heldSongPost(`race-slow-${t}`, (file) => [{ path: file, hold: ranges(40, 0.2) }, ...Array.from({ length: 12 }, () => ({ path: clip }))]);
    const fast = heldSongPost(`race-fast-${t}`, (file) => [{ path: file, hold: ranges(40, 30.2) }]);
    const was = posts();
    const [a, b] = await Promise.all([slow.post(), (async () => {
      await new Promise((r) => setTimeout(r, 20 + 10 * (t % 4)));
      return tool(d, racer, 'board_post', { project: 'songs-held', kind: 'preview', title: `Fast ${t}`, key: `race-fast-${t}`, made: { how: 'script', basis: 'judged', rough: true, silent: false, unseen: 'a test pattern' }, media: [{ path: fast.file, hold: ranges(40, 30.2) }] });
    })()]);
    const has = (from) => ranges(40, from).every(([x, y]) => (d.store.heldOf(slow.song) ?? []).some(([p, q]) => p <= x && q >= y));
    for (const [r, key, from] of [[a, `race-slow-${t}`, 0.2], [b, `race-fast-${t}`, 30.2]]) {
      assert.ok(r.status === 201 || r.status === 422, r.text);
      assert.equal(!!written(key), r.status === 201, `${key}: written exactly when answered 201 (${r.status})`);
      assert.equal(has(from), r.status === 201, `${key}: its ranges held exactly when written`);
      if (r.status === 201) assert.ok(d.store.db.prepare('SELECT count(*) AS n FROM jobs WHERE ref = ?').get(r.json.id).n > 0, `${key}: its media are made`);
    }
    assert.equal(posts() - was, [a, b].filter((r) => r.status === 201).length);
    if (a.status === 422) {
      raced++;
      assert.match(a.text, /at most 64 ranges, and this hold would give it more/);
      await ownerPost(d, 'release', { asset: slow.song });
      const retry = await slow.post();
      assert.equal(retry.status, 201, retry.text);
      assert.ok(!retry.json.duplicate && has(0.2), 'the same key posts anew, with its hold');
    }
    await ownerPost(d, 'release', { asset: slow.song });
  }
  assert.ok(raced > 0, 'the fast post filled the hold while the slow one was read at least once');
  await idle('songs-held');
});

test('a hold an agent\'s post puts on a song has it measured again with the held range silent, in every project, as the owner\'s does', async () => {
  const file = d.store.assetPaths(ids.song, P)[0].path;
  await d.ingest.stop();
  const post = await tool(d, lane, 'board_post', {
    project: P, kind: 'preview', title: 'A held song', key: 'held-song',
    made: { how: 'script', basis: 'judged', rough: true, silent: false, unseen: 'a test pattern' }, media: [{ path: file, hold: [[20, 22]] }],
  });
  const jobs = [['music', P], ['music', P2], ['proxy', P]].map(([kind, p]) => d.store.jobFor(kind, ids.song, p).status);
  const old = await tool(d, lane, 'read', { uri: `cut0://range/${ids.song}/30-40` });
  d.ingest.start();
  await idle();
  await idle(P2);
  assert.equal(post.status, 201, post.text);
  assert.deepEqual(jobs, ['queued', 'queued', 'queued'], 'the song is measured again in both projects, and its proxy made again');
  assert.equal(old.json.music, null, 'until then the run that heard the held range gives out nothing');
  for (const p of [P, P2]) {
    const [beats] = d.store.listObservations({ project: p, asset: ids.song, name: 'music.beats', full: true });
    assert.ok(d.store.getRun(beats.run).params.held.some(([s, e]) => s === 20 && e === 22), p);
    const b = beats.value.beats;
    assert.ok(b.some((t) => t < 20) && b.some((t) => t >= 22) && b.every((t) => t < 20 || t >= 22), p);
  }
});

test('an export by a record\'s id answers as a read of it does: held for a mark of a run that heard a held range, a record inside one or a claim about one, of any lane; not there for a class the reader may not see, held or not', async () => {
  const claim = (a, b, extra = {}) => ({ subject: { asset: ids.song, in: a, out: b }, predicate: 'pick', value: true, confidence: 0.6, basis: 'judged', ...extra });
  const proposed = await tool(d, lane, 'propose', { project: P, claims: [claim(40, 40.5), claim(2, 4), claim(5, 6, { class: 'P' }), claim(40, 40.2, { class: 'P' })] });
  const other = await tool(d, await mint(d, 'lane-other'), 'propose', { project: P, claims: [claim(40.1, 40.4)] });
  assert.equal(proposed.status, 201, proposed.text);
  assert.equal(other.status, 201, other.text);
  proposed.json.ids.push(...other.json.ids);
  const [mark] = obs(ids.song, 'music.mark');
  const [inside] = d.store.listObservations({ project: P, asset: ids.song, overlap: [40, 40.5], latest: false }).filter((o) => o.class !== 'N');
  assert.ok(mark && inside);
  await d.ingest.stop();
  const posted = (await ownerPost(d, 'hold', { asset: ids.song, hold: [[40, 40.5]] })).status;
  const tries = [];
  for (const id of [mark.id, inside.id, ...proposed.json.ids]) {
    const read = await tool(d, lane, 'read', { uri: `cut0://${id.startsWith('c') ? 'claim' : 'observation'}/${id}` });
    const exported = await tool(d, lane, 'export_fcpxml', { project: P, name: `one record ${id}`, ranges: [id] });
    tries.push([read.status, exported.status, exported.json?.duration_s ?? null]);
  }
  // Transcript lines, class P and not shared: a speech run that says nothing of what it had silent
  // is held everywhere (even outside the held range); a run that muted the hold reads as withheld outside it.
  const speech = d.store.startRun(extractorActor('speech', 'SpeechTranscriber', 'test'), P, { asset: ids.song, params: { pieces: 3 } });
  const lines = d.store.observe(speech, [[40.1, 40.3], [2, 3]].map(([a, b]) => ({ name: 'speech.text', class: 'P', value: { text: 'words' }, about: { asset: ids.song, in: String(a), out: String(b) } })));
  const heldNow = d.store.heldOf(ids.song);
  const mutedSpeech = d.store.startRun(extractorActor('speech', 'SpeechTranscriber', 'test'), P, { asset: ids.song, params: { pieces: 2, muted: heldNow, held: heldNow } });
  const [safeLine] = d.store.observe(mutedSpeech, [{ name: 'speech.text', class: 'P', value: { text: 'words' }, about: { asset: ids.song, in: '2', out: '3' } }]);
  for (const id of [...lines, safeLine]) {
    const read = await tool(d, lane, 'read', { uri: `cut0://observation/${id}` });
    const exported = await tool(d, lane, 'export_fcpxml', { project: P, name: `one line ${id}`, ranges: [id] });
    tries.push([read.status, exported.status, read.json?.observation?.withheld ? 'withheld' : null]);
  }
  d.ingest.start();
  await idle();
  await idle(P2);
  assert.equal(posted, 201);
  assert.deepEqual(tries, [[403, 403, null], [403, 403, null], [403, 403, null], [200, 201, 2], [404, 404, null], [404, 404, null], [403, 403, null], [403, 403, null], [403, 403, null], [200, 201, 'withheld']],
    'a claim about the held range is held, of this lane or another; a class P claim is not there while speech is not shared, held or not; an un-remade speech run is held even outside the hold; a remade unshared line outside the hold is withheld and exported');
  // A run read by its id: one that heard what is held now, or any run of a file held whole, is held.
  const run = (id) => tool(d, lane, 'read', { uri: `cut0://run/${id}` });
  const [beats] = obs(ids.song, 'music.beats');
  const band = d.store.listObservations({ project: P, asset: ids.band, name: 'music.beats', full: true })[0].run;
  const heard = [mark.run, beats.run, speech, band];
  assert.notEqual(mark.run, beats.run);
  assert.deepEqual(await Promise.all(heard.map(async (id) => (await run(id)).status)), [403, 200, 403, 403],
    'the run that heard the held range and a speech run that says nothing of what it had silent are held; the run with it silent is read; a run of a file held whole is held');
  assert.ok((await run(beats.run)).json.run.params.heard_music > 0);
});

test('a hold on a path a song was recorded at holds the song by its content id: in what is read, previewed and found, and at start it is measured again with it silent', async () => {
  await d.ingest.stop();
  const copy = d.store.assetPaths(ids.song, P2)[0].path;
  d.store.hold(DAEMON, { path: copy, hold: [[30, 31]] });
  const range = await tool(d, lane, 'read', { uri: `cut0://range/${ids.song}/20-40` });
  const asset = await tool(d, lane, 'read', { uri: `cut0://asset/${ids.song}` });
  const seen = await tool(d, lane, 'preview', { project: P, recipe: 'range', of: `cut0://range/${ids.song}/33-36` });
  const found = await search('q=drop&kind=music');
  d.ingest.start();
  await idle();
  await idle(P2);
  assert.equal(range.json.music, null, 'the run that heard the held range gives out nothing');
  assert.deepEqual(asset.json.observations.filter((o) => o.name.startsWith('music.')), []);
  assert.equal(seen.json.parts[0].music, undefined);
  assert.deepEqual([found.json.moments, found.json.held >= 1], [0, true]);
  for (const p of [P, P2]) {
    const [beats] = d.store.listObservations({ project: p, asset: ids.song, name: 'music.beats', full: true });
    assert.ok(d.store.getRun(beats.run).params.held.some(([s, e]) => s === 30 && e === 31), p);
  }
  // The owner releases that path: the song is measured again in both projects with it not silent.
  assert.equal((await ownerPost(d, 'release', { path: copy })).status, 201);
  await idle();
  await idle(P2);
  for (const p of [P, P2]) {
    const [beats] = d.store.listObservations({ project: p, asset: ids.song, name: 'music.beats', full: true });
    assert.ok(!d.store.getRun(beats.run).params.held.some(([s, e]) => s < 31 && e > 30), p);
    assert.ok(beats.value.beats.some((t) => t >= 30 && t < 31), p);
  }
});

test('an export of a range leaves out what the owner holds of it as a preview of the range does: a gap, black and silent, widened to whole frames', async () => {
  const of = `cut0://range/${ids.song}/38-43`;
  const seen = await tool(d, lane, 'preview', { project: P, recipe: 'range', of });
  assert.equal(seen.status, 200, seen.text);
  assert.ok(seen.json.not_shown.some((l) => /^held media at .* \(black and silent\)$/.test(l)), JSON.stringify(seen.json.not_shown));
  const x = await tool(d, lane, 'export_fcpxml', { project: P, name: 'around a hold', rate: '25', ranges: [of, { asset: ids.band, in: 0, out: 2 }, { asset: ids.song, in: 2, out: 4 }] });
  assert.equal(x.status, 201, x.text);
  const text = fs.readFileSync(d.store.db.prepare('SELECT file FROM exports WHERE id = ?').get(x.json.id).file, 'utf8');
  const spine = [...text.matchAll(/<(asset-clip|gap)\b([^>]*)>/g)].map(([, kind, a]) => [kind, ...['offset', 'start', 'duration'].map((k) => new RegExp(` ${k}="([^"]*)"`).exec(a)?.[1] ?? null)]);
  const t = (n, dn = 25n) => tv(new Q(n, dn));
  assert.deepEqual(spine, [
    ['asset-clip', t(0n), t(38n, 1n), t(50n)],
    ['gap', t(50n), null, t(13n)],
    ['asset-clip', t(63n), t(1013n), t(62n)],
    ['gap', t(125n), null, t(50n)],
    ['asset-clip', t(175n), t(2n, 1n), t(50n)],
  ], 'the held [40, 40.5] is a gap from frame 50 to 63; the file held whole is a gap; the rest is laid');
  assert.ok(!text.includes('band'), 'the file held whole is not named in the export');
  assert.deepEqual(x.json.warnings.filter((w) => /held media/.test(w)), [`clip 1 (${ids.song}): held media at 2 s (a gap, black and silent)`, `clip 2 (${ids.band}): held media at 5 s (a gap, black and silent)`]);
  assert.equal(x.json.clips, 3);
});
