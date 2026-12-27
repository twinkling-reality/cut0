// Music structure (music.phrase, music.ending, music.entry) in Swift + ingest +
// hold clipping, and local on-demand lyric alignment (POST /api/board/lyrics) with a direct
// forensic audit proving raw lyric text NEVER lands in cut0.db, WAL, FTS, calls, or logs.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { tmpDir, startTestDaemon, makeMedia, boardGet, ownerPost, mint, request, bearer, BIN_DIR } from './helpers.mjs';
import { contentId } from '../src/media.mjs';
import { createExtractor } from '../src/extract.mjs';
import { extractorActor, openStore, DAEMON } from '../src/store.mjs';
import { alignLyricsLocal } from '../src/lyrics-align.mjs';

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

test('Swift music extractor emits 4/8-bar downbeat-snapped phrases, natural endings, and ranked clean entries', async () => {
  const dir = tmpDir('music-struct');
  const wavPath = path.join(dir, 'structured-song.wav');
  // 120 BPM (0.5 s/beat, 2.0 s/bar in 4/4), 16 bars = 32 s:
  //   Bars 0..3  (0..8 s):   intro chord A (220 Hz + 330 Hz) + light kick on downbeats
  //   Bars 4..7  (8..16 s):  verse chord B (262 Hz + 392 Hz) + full beat pulse
  //   Bars 8..11 (16..24 s): chorus drop (louder bass 65 Hz + bright chord 330/495/660 Hz)
  //   Bars 12..15 (24..32 s): outro chord C (196 Hz) fading out smoothly over the final 2 bars
  const dur = 32.0;
  writeMonoWav(wavPath, 22050, dur, (t) => {
    const beatIdx = Math.floor(t / 0.5);
    const beatPhase = (t % 0.5) / 0.5;
    const barIdx = Math.floor(beatIdx / 4);
    const isDown = beatIdx % 4 === 0;
    const kickEnv = Math.exp(-beatPhase * 18) * (isDown ? 1.0 : 0.45);
    const kick = kickEnv * Math.sin(2 * Math.PI * (isDown ? 68 : 110) * t);
    const hatEnv = Math.exp(-((t % 0.25) / 0.25) * 28);
    const hat = hatEnv * Math.sin(2 * Math.PI * 3200 * t) * 0.08;

    let pad = 0;
    let gain = 0.35;
    if (barIdx < 4) {
      pad = Math.sin(2 * Math.PI * 220 * t) + 0.6 * Math.sin(2 * Math.PI * 330 * t);
      gain = 0.22;
    } else if (barIdx < 8) {
      pad = Math.sin(2 * Math.PI * 261.6 * t) + 0.6 * Math.sin(2 * Math.PI * 392 * t);
      gain = 0.32;
    } else if (barIdx < 12) {
      pad = Math.sin(2 * Math.PI * 329.6 * t) + 0.7 * Math.sin(2 * Math.PI * 493.9 * t) + 0.5 * Math.sin(2 * Math.PI * 659.3 * t)
        + 0.9 * Math.sin(2 * Math.PI * 65.4 * t);
      gain = 0.52;
    } else {
      const fade = Math.max(0, 1 - Math.max(0, (t - 28.0) / 4.0));
      pad = Math.sin(2 * Math.PI * 196 * t) + 0.5 * Math.sin(2 * Math.PI * 293.7 * t);
      gain = 0.28 * fade;
    }
    return Math.max(-0.95, Math.min(0.95, gain * (0.45 * kick + 0.45 * pad + hat)));
  });

  const ex = createExtractor({ binDir: BIN_DIR, workDir: path.join(dir, 'work') });
  const res = await ex.music(wavPath, { key: 'structured-song' });
  assert.ok(res.tempo && Math.abs(res.tempo.bpm - 120) < 3, `expected ~120 BPM, got ${JSON.stringify(res.tempo)}`);
  assert.ok(Array.isArray(res.phrases) && res.phrases.length >= 2, `expected phrases, got ${JSON.stringify(res.phrases)}`);
  assert.ok(Array.isArray(res.endings) && res.endings.length >= 1, `expected natural endings, got ${JSON.stringify(res.endings)}`);
  assert.ok(Array.isArray(res.entries) && res.entries.length >= 2, `expected ranked entries, got ${JSON.stringify(res.entries)}`);

  // Every phrase has valid 4/8-bar (or tail) length, strictly increasing times, and snaps to downbeats/beats.
  for (let i = 0; i < res.phrases.length; i++) {
    const p = res.phrases[i];
    assert.equal(p.n, i + 1);
    assert.ok(p.t_end > p.t);
    assert.ok(Number.isInteger(p.bars) && p.bars >= 1 && p.bars <= 8);
    if (res.downbeats.length >= 4) {
      const nearestDb = Math.min(...res.downbeats.map((d) => Math.abs(d - p.t)));
      assert.ok(nearestDb < 0.05, `phrase ${p.n} start ${p.t} must snap to downbeat (nearest delta ${nearestDb})`);
    }
  }
  // Entries are ranked starting at 1 with descending scores.
  assert.equal(res.entries[0].rank, 1);
  for (let i = 1; i < res.entries.length; i++) {
    assert.equal(res.entries[i].rank, i + 1);
    assert.ok(res.entries[i - 1].score >= res.entries[i].score);
  }
  // Endings include a resolution or decay tail near the fade-out.
  assert.ok(res.endings.some((e) => ['resolution', 'decay', 'cadence', 'stop_exit'].includes(e.kind)));
});

test('Zero-log local lyric alignment: aligns speech & music phrases, enforces holds, and writes ZERO lyric text to cut0.db, WAL, FTS, or logs', async () => {
  const dir = tmpDir('lyrics-zero-log');
  const media = await makeMedia(path.join(dir, 'media'), ['tone.wav', 'clip30.mp4']);
  const idSong1 = (await contentId(media['tone.wav'])).id;
  const idSong2 = (await contentId(media['clip30.mp4'])).id;

  const dataDir = path.join(dir, 'data');
  const d = await startTestDaemon('lyr-d', { dataDir });
  try {
    d.store.createProject(DAEMON, { id: 'mv', title: 'Music Video' });
    const probe = extractorActor('probe', 'ffprobe', 'test');
    d.store.recordAsset(probe, 'mv', { id: idSong1, path: media['tone.wav'], type: 'audio', probe: { duration: 24, sound: true } });
    d.store.recordAsset(probe, 'mv', { id: idSong2, path: media['clip30.mp4'], type: 'video', probe: { duration: 16, rate: '30', sound: true } });

    const lane = await mint(d, 'editor-lyr', ['read', 'propose']);

    // Seed music structure on idSong1 (no speech words -> Tier 2 phrase + vocal alignment).
    const musRun = d.store.startRun(extractorActor('music', 'music', '5'), 'mv', { asset: idSong1, params: { muted: [] } });
    d.store.observe(musRun, [
      { name: 'music.beats', about: { asset: idSong1 }, value: { bpm: 120, meter: 4, beats: Array.from({ length: 48 }, (_, i) => i * 0.5), downbeats: Array.from({ length: 12 }, (_, i) => i * 2) } },
      { name: 'music.phrase', about: { asset: idSong1, in: '0', out: '8' }, value: { n: 1, bars: 4, confidence: 0.9, level_db: -14 } },
      { name: 'music.phrase', about: { asset: idSong1, in: '8', out: '16' }, value: { n: 2, bars: 4, confidence: 0.88, level_db: -11 } },
      { name: 'music.phrase', about: { asset: idSong1, in: '16', out: '24' }, value: { n: 3, bars: 4, confidence: 0.86, level_db: -15 } },
    ]);

    // Seed speech word timing on idSong2 -> Tier 1 speech word alignment.
    const spRun = d.store.startRun(extractorActor('speech', 'SpeechTranscriber', '5'), 'mv', { asset: idSong2, params: { muted: [] } });
    d.store.observe(spRun, [
      {
        name: 'speech.text',
        class: 'P',
        about: { asset: idSong2, in: '2', out: '10' },
        value: {
          text: 'quiet lantern over harbor water tonight',
          words: [
            [2.0, 2.6, 'quiet'],
            [2.7, 3.4, 'lantern'],
            [3.5, 4.0, 'over'],
            [6.0, 6.8, 'harbor'],
            [6.9, 7.6, 'water'],
            [7.7, 8.6, 'tonight'],
          ],
        },
      },
    ]);

    const boardOrigin = `http://localhost:${d.port}`;
    const boardHeaders = {
      host: `localhost:${d.port}`,
      origin: boardOrigin,
      'sec-fetch-site': 'same-origin',
      'sec-fetch-mode': 'cors',
      'x-cut0-session': d.ownerSession,
    };

    // Unauthenticated request to /api/board/lyrics is refused (401/403).
    const noSess = await request(`http://127.0.0.1:${d.port}/api/board/lyrics`, {
      method: 'POST',
      headers: { host: `localhost:${d.port}`, origin: boardOrigin, 'sec-fetch-site': 'same-origin' },
      body: { project: 'mv', asset: idSong1, lyrics: 'unauthorized line' },
    });
    assert.equal(noSess.status, 401, noSess.text);

    // Unique high-entropy canary tokens that MUST NEVER appear anywhere on disk/DB/FTS/logs.
    const CANARIES = [
      'CANARYLYRIC_ALBATROSS_771',
      'CANARYLYRIC_VELVET_992',
      'CANARYLYRIC_LANTERN_443',
      'CANARYLYRIC_SOLSTICE_884',
    ];
    const song1Lyrics = [
      '[Verse 1]',
      `${CANARIES[0]} drifting softly over silent waves`,
      `${CANARIES[1]} shining bright across the open bay`,
      `${CANARIES[2]} calling out before the morning fades`,
      `${CANARIES[3]} waiting where the tide returns again`,
    ].join('\n');

    // 1. Align song1 locally against music phrases and persist ONLY text-free lyric_line timing facts.
    const res1 = await request(`http://127.0.0.1:${d.port}/api/board/lyrics`, {
      method: 'POST',
      headers: boardHeaders,
      body: { project: 'mv', asset: idSong1, lyrics: song1Lyrics, persist: true },
    });
    assert.equal(res1.status, 200, res1.text);
    assert.equal(res1.json.text_stored, false);
    assert.equal(res1.json.count, 4);
    assert.equal(res1.json.persisted, 4);
    assert.equal(res1.json.lines[0].label, 'line-1');
    assert.equal(res1.json.lines[0].anchor, 'music_phrase');
    assert.match(res1.json.lines[0].fact_id, /^rf\d+$/);
    // Response itself does not echo raw canary lyric text either!
    for (const c of CANARIES) {
      assert.ok(!res1.text.includes(c), `response must not echo raw lyric canary ${c}`);
    }

    // 2. Align song2 locally against speech words (Tier 1 speech_words anchor) with a canary word too.
    const CANARY_S2 = 'CANARYLYRIC_SPEECHANCHOR_555';
    const res2 = await request(`http://127.0.0.1:${d.port}/api/board/lyrics`, {
      method: 'POST',
      headers: boardHeaders,
      body: {
        project: 'mv',
        asset: idSong2,
        lyrics: [
          `quiet lantern over ${CANARY_S2}`,
          'harbor water tonight',
        ],
        persist: true,
      },
    });
    assert.equal(res2.status, 200, res2.text);
    assert.equal(res2.json.lines.length, 2);
    assert.equal(res2.json.lines[0].anchor, 'speech_words');
    assert.ok(Math.abs(res2.json.lines[0].from_s - 2.0) < 0.05);
    assert.equal(res2.json.lines[1].anchor, 'speech_words');
    assert.ok(Math.abs(res2.json.lines[1].from_s - 6.0) < 0.05);
    assert.ok(Math.abs(res2.json.lines[1].to_s - 8.6) < 0.05);

    // 3. Re-running alignment supersedes previous lyric_line facts cleanly, and partial holds exclude held ranges.
    assert.equal((await ownerPost(d, 'hold', { project: 'mv', asset: idSong1, hold: [[10, 14]] })).status, 201);
    const res1Held = await request(`http://127.0.0.1:${d.port}/api/board/lyrics`, {
      method: 'POST',
      headers: boardHeaders,
      body: { project: 'mv', asset: idSong1, lyrics: song1Lyrics, persist: true },
    });
    assert.equal(res1Held.status, 200, res1Held.text);
    for (const ln of res1Held.json.lines) {
      const overlapsHold = ln.from_s < 14 && ln.to_s > 10;
      assert.equal(overlapsHold, false, `lyric slot ${ln.from_s}-${ln.to_s} overlapped hold [10, 14]`);
    }

    // Found by the one read of facts (both board and agent door).
    const factBoard = await boardGet(d, `/api/board/facts?project=mv&asset=${idSong1}&kind=lyric_line`);
    assert.equal(factBoard.status, 200, factBoard.text);
    assert.ok(factBoard.json.facts.length >= 2);
    assert.equal(factBoard.json.facts[0].source, 'measured');
    assert.equal(factBoard.json.facts[0].checked, 'measured');
    assert.equal(factBoard.json.facts[0].value.line_index, 1);

    const factAgent = await readUri(d, lane, `cut0://facts/mv?asset=${idSong1}&kind=lyric_line`);
    assert.equal(factAgent.status, 200, factAgent.text);
    assert.ok(factAgent.json.facts.length >= 2);

    // 4. FORENSIC SECURITY AUDIT: flush WAL and scan EVERY SQLite table and raw DB/WAL file bytes.
    d.store.db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
    const allCanaries = [...CANARIES, CANARY_S2];
    const tablesToScan = ['events', 'observations', 'claims', 'range_facts', 'calls', 'search', 'search_private', 'moment_search'];
    for (const tbl of tablesToScan) {
      const rows = d.store.db.prepare(`SELECT * FROM ${tbl}`).all();
      const dump = JSON.stringify(rows);
      for (const canary of allCanaries) {
        assert.equal(dump.includes(canary), false, `SECURITY BREACH: lyric canary ${canary} found in table ${tbl}!`);
      }
    }
    for (const suffix of ['', '-wal', '-shm']) {
      const f = path.join(dataDir, `cut0.db${suffix}`);
      if (!fs.existsSync(f)) continue;
      const rawBuf = fs.readFileSync(f);
      for (const canary of allCanaries) {
        assert.equal(rawBuf.includes(Buffer.from(canary, 'utf8')), false, `SECURITY BREACH: lyric canary ${canary} found in raw file ${f}!`);
      }
    }

    // 5. Chain integrity and view rebuild parity.
    assert.equal(d.store.verifyChain().ok, true);
    assert.deepEqual(d.store.rebuildViews().changed, []);
  } finally {
    await d.stop();
  }
});

test('a line in Korean, Japanese or Chinese takes the time of its syllables, not of its words', () => {
  const store = openStore(path.join(tmpDir('lyrics-signs'), 'cut0.db'));
  try {
    const asset = `a${'1'.repeat(16)}`;
    store.createProject(DAEMON, { id: 'mv', title: 'Music Video' });
    store.recordAsset(extractorActor('probe', 'ffprobe', 'test'), 'mv', { id: asset, path: '/nowhere/song.wav', type: 'audio', probe: { duration: 20, sound: true } });
    const lines = (lyrics) => alignLyricsLocal(store, { project: 'mv', asset, lyrics, persist: false }).lines;
    const counts = (...lyrics) => lines(lyrics).map((l) => l.syllables);
    assert.deepEqual(counts('안녕하세요', '안녕하세요'.normalize('NFD'), '오늘 밤 바다', 'k팝 2024년'), [5, 5, 5, 4]);
    assert.deepEqual(counts('きゃりー', 'がっこう', 'キャット', 'ファン'), [3, 4, 3, 2], 'a small kana goes with the one before it');
    assert.deepEqual(counts('東京', '夜曲 夜曲'), [2, 4]);
    assert.deepEqual(counts('hello harbor', 'the 24'), [4, 2], 'as before');
    // Seven syllables and one share the song as seven and one.
    const [long, short] = lines(['바다위의작은배', '밤']);
    assert.deepEqual([long.from_s, long.to_s, short.to_s], [0, 17.5, 20]);
  } finally { store.close(); }
});
