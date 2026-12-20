// Speech: unnamed speaker turn clustering (Swift), structured catalogue-wide
// speech search (/api/board/speech and cut0://speech/<project>), strict Class P / share.speech /
// D-only cap / hold / bound-token isolation, and merged SoundAnalysis sound.windows events under
// the one search of facts.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { tmpDir, startTestDaemon, makeMedia, boardGet, ownerPost, mint, request, bearer, BIN_DIR } from './helpers.mjs';
import { contentId } from '../src/media.mjs';
import { createExtractor } from '../src/extract.mjs';
import { extractorActor, DAEMON } from '../src/store.mjs';

const readUri = (d, token, uri) => request(`${d.api}/api/read?uri=${encodeURIComponent(uri)}`, { headers: bearer(token) });

function writeMonoWav(filePath, sampleRate, durationS, sampleFn) {
  const n = Math.floor(sampleRate * durationS);
  const dataBytes = n * 2;
  const buf = Buffer.alloc(44 + dataBytes);
  buf.write('RIFF', 0);
  buf.writeUInt32LE(36 + dataBytes, 4);
  buf.write('WAVE', 8);
  buf.write('fmt ', 12);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(sampleRate * 2, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write('data', 36);
  buf.writeUInt32LE(dataBytes, 40);
  for (let i = 0; i < n; i++) {
    const v = Math.max(-1, Math.min(1, sampleFn(i / sampleRate)));
    buf.writeInt16LE(Math.round(v * 32767), 44 + i * 2);
  }
  fs.writeFileSync(filePath, buf);
}

test('Swift local acoustic clustering segments unnamed speaker-1 and speaker-2 turns deterministically', async () => {
  const dir = tmpDir('speech-speakers');
  const wavPath = path.join(dir, 'two-voices.wav');
  // Synthesize two distinct harmonic voice-like timbres on one 16 kHz mono WAV:
  //   0.0..1.5 s and 3.6..5.0 s: low fundamental (~115 Hz + warm low harmonics) -> speaker-1
  //   1.8..3.3 s and 5.3..6.8 s: higher fundamental (~255 Hz + brighter harmonics) -> speaker-2
  writeMonoWav(wavPath, 16000, 7.0, (t) => {
    if ((t >= 0.0 && t <= 1.5) || (t >= 3.6 && t <= 5.0)) {
      return 0.25 * Math.sin(2 * Math.PI * 115 * t)
        + 0.18 * Math.sin(2 * Math.PI * 230 * t)
        + 0.10 * Math.sin(2 * Math.PI * 345 * t)
        + 0.04 * Math.sin(2 * Math.PI * 460 * t);
    }
    if ((t >= 1.8 && t <= 3.3) || (t >= 5.3 && t <= 6.8)) {
      return 0.16 * Math.sin(2 * Math.PI * 255 * t)
        + 0.22 * Math.sin(2 * Math.PI * 510 * t)
        + 0.18 * Math.sin(2 * Math.PI * 765 * t)
        + 0.14 * Math.sin(2 * Math.PI * 1275 * t)
        + 0.10 * Math.sin(2 * Math.PI * 1785 * t);
    }
    return 0;
  });

  const ex = createExtractor({ binDir: BIN_DIR, workDir: path.join(dir, 'work') });
  const res = await ex.speakers(wavPath, [
    [0.05, 1.45],
    [1.85, 3.25],
    [3.65, 4.95],
    [5.35, 6.75],
  ]);
  assert.equal(res.speakers, 2, `expected 2 distinct speakers, got ${JSON.stringify(res)}`);
  assert.equal(res.segments.length, 4);
  assert.equal(res.segments[0].speaker, 'speaker-1');
  assert.equal(res.segments[1].speaker, 'speaker-2');
  assert.equal(res.segments[2].speaker, 'speaker-1');
  assert.equal(res.segments[3].speaker, 'speaker-2');
  assert.equal(res.turns.length, 4);
  for (const seg of res.segments) assert.match(seg.speaker, /^speaker-\d+$/);
});

test('Catalogue-wide speech search and merged sound.windows facts enforce word timing, speaker turns, holds, Class P, and bound isolation', async () => {
  const dir = tmpDir('speech-search');
  const media = await makeMedia(path.join(dir, 'media'), ['clip30.mp4', 'clip25.mov']);
  const idA = (await contentId(media['clip30.mp4'])).id;
  const idB = (await contentId(media['clip25.mov'])).id;

  const d = await startTestDaemon('sp-d', { dataDir: path.join(dir, 'data') });
  try {
    d.store.createProject(DAEMON, { id: 'doc', title: 'Interview Cut' });
    d.store.createProject(DAEMON, { id: 'other', title: 'Other Film' });
    const probe = extractorActor('probe', 'ffprobe', 'test');
    d.store.recordAsset(probe, 'doc', { id: idA, path: media['clip30.mp4'], type: 'video', probe: { duration: 15, rate: '30', width: 1920, height: 1080, sound: true } });
    d.store.recordAsset(probe, 'doc', { id: idB, path: media['clip25.mov'], type: 'video', probe: { duration: 12, rate: '25', width: 1920, height: 1080, sound: true } });

    const lane = await mint(d, 'editor-sp', ['read', 'propose']);
    const dOnly = d.store.mintToken(DAEMON, { lane: 'd-only-sp', scopes: ['read'], classes: ['D'] }).token;
    const boundOther = d.store.mintToken(DAEMON, { lane: 'runner-other', scopes: ['read'], budget: { project: 'other' } }).token;

    // Seed speech.text with word-level timestamps and speaker turns on both assets.
    const spRunA = d.store.startRun(extractorActor('speech', 'SpeechTranscriber', '5'), 'doc', { asset: idA, params: { muted: [] } });
    d.store.observe(spRunA, [
      {
        name: 'speech.text',
        class: 'P',
        about: { asset: idA, in: '1', out: '4' },
        value: {
          text: 'The ferry leaves before golden hour hits',
          speaker: 'speaker-1',
          locale: 'en-US',
          words: [
            [1.0, 1.2, 'The'],
            [1.25, 1.6, 'ferry'],
            [1.65, 2.0, 'leaves'],
            [2.05, 2.4, 'before'],
            [2.45, 2.85, 'golden'],
            [2.9, 3.3, 'hour'],
            [3.35, 3.8, 'hits'],
          ],
        },
      },
      {
        name: 'speech.text',
        class: 'P',
        about: { asset: idA, in: '6', out: '9' },
        value: {
          text: 'We should hold on the quiet ocean swell',
          speaker: 'speaker-2',
          locale: 'en-US',
          words: [
            [6.0, 6.2, 'We'],
            [6.25, 6.5, 'should'],
            [6.55, 6.9, 'hold'],
            [6.95, 7.1, 'on'],
            [7.15, 7.3, 'the'],
            [7.35, 7.8, 'quiet'],
            [7.85, 8.3, 'ocean'],
            [8.35, 8.9, 'swell'],
          ],
        },
      },
    ]);
    const spRunB = d.store.startRun(extractorActor('speech', 'SpeechTranscriber', '5'), 'doc', { asset: idB, params: { muted: [] } });
    d.store.observe(spRunB, [
      {
        name: 'speech.text',
        class: 'P',
        about: { asset: idB, in: '2', out: '5' },
        value: {
          text: 'Wait until golden hour returns to the dock',
          speaker: 'speaker-2',
          locale: 'en-US',
          words: [
            [2.0, 2.3, 'Wait'],
            [2.35, 2.7, 'until'],
            [2.75, 3.15, 'golden'],
            [3.2, 3.55, 'hour'],
            [3.6, 4.1, 'returns'],
            [4.15, 4.3, 'to'],
            [4.35, 4.5, 'the'],
            [4.55, 4.95, 'dock'],
          ],
        },
      },
    ]);

    // Seed Apple SoundAnalysis sound.windows with multiple sound events (wind, applause, crowd, music).
    const sndRun = d.store.startRun(extractorActor('sound', 'SoundAnalysis', '5'), 'doc', { asset: idA });
    d.store.observe(sndRun, [
      {
        name: 'sound.windows',
        about: { asset: idA },
        value: {
          windows: [
            { t: 0.0, d: 1.0, speech: 0.1, top: [['wind', 0.8], ['crowd', 0.45]] },
            { t: 0.5, d: 1.0, speech: 0.1, top: [['wind', 0.85], ['crowd', 0.52]] },
            { t: 1.0, d: 1.0, speech: 0.2, top: [['wind', 0.72], ['applause', 0.61]] },
            { t: 1.5, d: 1.0, speech: 0.1, top: [['applause', 0.78]] },
            { t: 8.0, d: 1.0, speech: 0.0, top: [['music', 0.9]] },
            { t: 8.5, d: 1.0, speech: 0.0, top: [['music', 0.92]] },
          ],
        },
      },
    ]);

    // 1. Owner board catalogue-wide speech search finds exact phrase word-level [in_s, out_s] across BOTH assets.
    const boardRes = await boardGet(d, '/api/board/speech?project=doc&q=golden+hour');
    assert.equal(boardRes.status, 200, boardRes.text);
    assert.equal(boardRes.json.shared, true);
    assert.equal(boardRes.json.total, 2);
    const hitA = boardRes.json.hits.find((h) => h.asset === idA);
    const hitB = boardRes.json.hits.find((h) => h.asset === idB);
    assert.ok(hitA && hitB, 'expected matches across both catalogue assets');
    assert.equal(hitA.speaker, 'speaker-1');
    assert.equal(hitA.match_in_s, 2.45);
    assert.equal(hitA.match_out_s, 3.3);
    assert.equal(hitA.matched_words.length, 2);
    assert.ok(hitA.snippet.includes('[golden hour]'));
    assert.equal(hitB.speaker, 'speaker-2');
    assert.equal(hitB.match_in_s, 2.75);
    assert.equal(hitB.match_out_s, 3.55);
    assert.equal(boardRes.json.speakers.length, 2);

    // Filter by speaker=speaker-2 returns only speaker-2 hits.
    const spk2 = await boardGet(d, '/api/board/speech?project=doc&speaker=speaker-2');
    assert.equal(spk2.status, 200, spk2.text);
    assert.equal(spk2.json.total, 2);
    assert.ok(spk2.json.hits.every((h) => h.speaker === 'speaker-2'));

    // 2. Agent door cut0://speech/<project> strictly withheld when share.speech is off.
    const agOff = await readUri(d, lane, 'cut0://speech/doc?q=golden+hour');
    assert.equal(agOff.status, 200, agOff.text);
    assert.equal(agOff.json.shared, false);
    assert.equal(agOff.json.total, 0);
    assert.deepEqual(agOff.json.hits, []);
    assert.deepEqual(agOff.json.speakers, []);
    assert.ok(agOff.json.withheld);

    // Turn on share.speech -> normal lane gets full word-level matches; D-only capped token STILL gets withheld!
    assert.equal((await ownerPost(d, 'setting', { project: 'doc', name: 'share.speech', value: true })).status, 201);
    const agOn = await readUri(d, lane, 'cut0://speech/doc?q=golden+hour');
    assert.equal(agOn.status, 200, agOn.text);
    assert.equal(agOn.json.shared, true);
    assert.equal(agOn.json.total, 2);

    const agCap = await readUri(d, dOnly, 'cut0://speech/doc?q=golden+hour');
    assert.equal(agCap.status, 200, agCap.text);
    assert.equal(agCap.json.shared, false);
    assert.deepEqual(agCap.json.hits, []);

    // 3. Bound-token 404 isolation.
    const boundRes = await readUri(d, boundOther, 'cut0://speech/doc?q=golden+hour');
    assert.equal(boundRes.status, 404, boundRes.text);

    // 4. Hold enforcement on speech search and sound.windows facts.
    assert.equal((await ownerPost(d, 'hold', { project: 'doc', asset: idA, hold: [[0.5, 4.5]] })).status, 201);
    const agHold = await readUri(d, lane, 'cut0://speech/doc?q=golden+hour');
    assert.equal(agHold.status, 200, agHold.text);
    // spRunA had muted=[], so partial hold on idA suppresses all speech from spRunA via heardHeld!
    assert.equal(agHold.json.total, 1);
    assert.equal(agHold.json.hits[0].asset, idB);

    // Sound events from sound.windows under the one search of facts:
    // Board sees merged wind [0, 2], crowd [0, 1.5], applause [1, 2.5], music [8, 9.5].
    const sndBoard = await boardGet(d, '/api/board/facts?project=doc&kind=sound_event');
    assert.equal(sndBoard.status, 200, sndBoard.text);
    const byLbl = Object.fromEntries(sndBoard.json.facts.map((f) => [f.label, f]));
    assert.ok(byLbl.wind && byLbl.crowd && byLbl.applause && byLbl.music, `missing sound labels: ${Object.keys(byLbl)}`);
    assert.equal(byLbl.wind.from_s, 0);
    assert.equal(byLbl.wind.to_s, 2);
    assert.equal(byLbl.applause.from_s, 1);
    assert.equal(byLbl.applause.to_s, 2.5);
    assert.equal(byLbl.music.from_s, 8);
    assert.equal(byLbl.music.to_s, 9.5);

    // Agent under hold [0.5, 4.5] on idA sees music [8, 9.5] and does NOT see held applause/crowd overlapping [0.5, 4.5]!
    const sndAg = await readUri(d, lane, 'cut0://facts/doc?kind=sound_event');
    assert.equal(sndAg.status, 200, sndAg.text);
    assert.ok(sndAg.json.facts.some((f) => f.label === 'music'));
    assert.ok(!sndAg.json.facts.some((f) => f.label === 'applause'), 'held applause sound event must not leak to agent');
    assert.ok(!sndAg.json.facts.some((f) => f.label === 'crowd'), 'held crowd sound event must not leak to agent');
  } finally {
    await d.stop();
  }
});
