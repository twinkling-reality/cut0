import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { tmpDir, startTestDaemon, makeMedia, request, boardGet, bearer, mint, tool, BIN_DIR } from './helpers.mjs';
import { makeLibrary } from './fcp-library.mjs';
import { contentId } from '../src/media.mjs';
import { createExtractor } from '../src/extract.mjs';
import { writeWav } from '../src/music-eval.mjs';
import { DAEMON } from '../src/store.mjs';

function makeSyntheticSongWav(file, { rate = 22050, seconds = 36, build }) {
  const x = new Float32Array(Math.round(rate * seconds));
  const add = (at, len, fn) => {
    const i0 = Math.max(0, Math.round(at * rate));
    const i1 = Math.min(x.length, Math.round((at + len) * rate));
    for (let i = i0; i < i1; i++) x[i] += fn((i - at * rate) / rate);
  };
  let seed = 1337;
  const noise = () => {
    seed ^= seed << 13; seed >>>= 0;
    seed ^= seed >>> 17;
    seed ^= seed << 5; seed >>>= 0;
    return seed / 2147483648 - 1;
  };
  const kick = (at, amp = 0.8) => add(at, 0.35, (t) => amp * Math.exp(-t / 0.11) * Math.sin(2 * Math.PI * (52 * t + 3 * (1 - Math.exp(-t / 0.03)))));
  const snare = (at, amp = 0.45) => add(at, 0.22, (t) => amp * (0.7 * noise() * Math.exp(-t / 0.05) + 0.5 * Math.sin(2 * Math.PI * 190 * t) * Math.exp(-t / 0.04)));
  const hat = (at, amp = 0.2) => {
    let last = 0;
    add(at, 0.05, (t) => { const n = noise(); const v = n - last; last = n; return amp * v * Math.exp(-t / 0.014); });
  };
  const crash = (at, amp = 0.9) => {
    let last = 0;
    add(at, 0.35, (t) => { const n = noise(); const v = n - last; last = n; return amp * v * Math.exp(-t / 0.12); });
  };
  const bass = (at, len, freq = 65.41, amp = 0.35) => add(at, len, (t) => amp * Math.min(1, t / 0.006) * Math.min(1, (len - t) / 0.02) * Math.sin(2 * Math.PI * freq * t));
  build({ add, kick, snare, hat, crash, bass });
  writeWav(file, [x], rate);
}

test('FCP library read auto-ingests unplayed photos and audio files and queues analysis', async () => {
  const dir = tmpDir('sec1-4-fcp-stills-audio');
  const media = await makeMedia(path.join(dir, 'media'), ['clip2398.mov', 'clip30.mp4', 'still.jpg']);
  const songPath = path.join(dir, 'media', 'song.wav');
  makeSyntheticSongWav(songPath, {
    seconds: 12,
    build: ({ kick, snare, bass }) => {
      for (let i = 0; i < 20; i++) {
        const t = 0.5 + i * 0.5;
        if (i % 2 === 0) kick(t, 0.7); else snare(t, 0.45);
        bass(t, 0.45, 65.41, 0.3);
      }
    },
  });
  const live = makeLibrary(path.join(dir, 'Lib.fcpbundle'), {
    media: { m1: media['clip2398.mov'], m2: media['clip30.mp4'], still: media['still.jpg'], song: songPath },
  });
  const idStill = (await contentId(media['still.jpg'])).id;
  const idSong = (await contentId(songPath)).id;

  const d = await startTestDaemon('sec1-4-d');
  try {
    const res = await request(`http://127.0.0.1:${d.port}/api/import/fcp`, {
      method: 'POST', headers: bearer(d.leadToken), body: { project: 'reel', bundle: live },
    });
    assert.equal(res.status, 201, res.text);
    assert.equal(d.store.inProject('reel', idStill), true, 'unplayed library still auto-ingested');
    assert.equal(d.store.inProject('reel', idSong), true, 'unplayed library audio auto-ingested');
    const stillJobs = d.store.listJobs({ project: 'reel', ref: idStill, limit: 20 }).map((j) => j.kind);
    const songJobs = d.store.listJobs({ project: 'reel', ref: idSong, limit: 20 }).map((j) => j.kind);
    assert.ok(stillJobs.includes('vision') && stillJobs.includes('prints'), `expected vision+prints on still, got ${stillJobs}`);
    assert.ok(songJobs.includes('music') && songJobs.includes('loudness') && songJobs.includes('sound'), `expected music+loudness+sound on song, got ${songJobs}`);
  } finally {
    await d.stop();
  }
});

test('ingest status line explicitly reports waiting on load when OS load exceeds loadLimit', async () => {
  const dir = tmpDir('sec1-load-wait');
  const folder = path.join(dir, 'media');
  await makeMedia(folder, ['still.jpg']);
  const d = await startTestDaemon('sec1-load-d', { loadLimit: 0.00001, pollMs: 50 });
  try {
    const res = await tool(d, d.leadToken, 'ingest', { project: 'reel', folder });
    assert.ok(res.status === 200 || res.status === 201, res.text);
    assert.match(res.json.line, /waiting on load/i, res.json.line);
    // Allow one worker poll tick so paused.why === 'load' settles.
    await new Promise((r) => setTimeout(r, 150));
    const proj = await request(`http://127.0.0.1:${d.port}/api/read?uri=${encodeURIComponent('cut0://project/reel')}`, { headers: bearer(d.leadToken) });
    assert.equal(proj.status, 200, proj.text);
    assert.match(proj.json.ingest.line, /waiting on load/i, proj.json.ingest.line);
    assert.equal(proj.json.ingest.paused.why, 'load');
    const st = await boardGet(d, '/api/board/state?project=reel');
    assert.equal(st.status, 200, st.text);
    assert.match(st.json.jobs.line, /waiting on load/i, st.json.jobs.line);
    assert.equal(st.json.jobs.paused.why, 'load');
  } finally {
    await d.stop();
  }
});

test('music analysis tracks drifting tempo, resolves/offers half-double time, and emits drop/lift/accent marks with strength', { timeout: 120000 }, async () => {
  const dir = tmpDir('sec1-music-upgrades');
  const ex = createExtractor({ binDir: BIN_DIR, workDir: path.join(dir, 'work') });

  // 1) Drifting tempo: glides continuously from 96 BPM to 124 BPM over 36 s.
  const driftWav = path.join(dir, 'drift.wav');
  makeSyntheticSongWav(driftWav, {
    seconds: 36,
    build: ({ kick, snare, bass }) => {
      let t = 0.5;
      let i = 0;
      while (t < 34.5) {
        const bpm = 96 + (28 * (t / 35));
        const period = 60 / bpm;
        if (i % 2 === 0) kick(t, 0.75); else snare(t, 0.5);
        bass(t, period * 0.85, i % 4 === 0 ? 65.41 : 87.31, 0.35);
        t += period;
        i++;
      }
    },
  });
  const driftOut = await ex.music(driftWav, { key: 'drift' });
  assert.equal(driftOut.no_beat, null, `drifting song should produce beats, got ${JSON.stringify(driftOut.no_beat)}`);
  assert.ok(driftOut.beats.length >= 45, `expected beat grid for drifting song, got ${driftOut.beats.length}`);
  assert.ok(driftOut.tempo && driftOut.tempo.bpm >= 90 && driftOut.tempo.bpm <= 135, JSON.stringify(driftOut.tempo));
  assert.ok(Array.isArray(driftOut.tempo.candidates) && driftOut.tempo.candidates.length >= 2, JSON.stringify(driftOut.tempo));

  // 2) Double-time hi-hat song: 92 BPM kick/snare/bass with strong 184 BPM 8th-note hi-hats.
  const dblWav = path.join(dir, 'double-hat.wav');
  makeSyntheticSongWav(dblWav, {
    seconds: 32,
    build: ({ kick, snare, hat, bass }) => {
      const beat = 60 / 92;
      for (let i = 0; i < 46; i++) {
        const t = 0.5 + i * beat;
        if (i % 2 === 0) kick(t, 0.8); else snare(t, 0.5);
        bass(t, beat * 0.8, 65.41, 0.35);
        hat(t, 0.35);
        hat(t + beat / 2, 0.45);
      }
    },
  });
  const dblOut = await ex.music(dblWav, { key: 'dbl' });
  assert.ok(dblOut.tempo, 'tempo detected');
  const offeredBpms = [dblOut.tempo.bpm, dblOut.tempo.half_bpm, dblOut.tempo.double_bpm].filter((x) => typeof x === 'number');
  assert.ok(offeredBpms.some((b) => Math.abs(b - 92) <= 5), `expected ~92 BPM resolved or offered, got ${JSON.stringify(dblOut.tempo)}`);
  assert.ok(offeredBpms.some((b) => Math.abs(b - 184) <= 10), `expected ~184 BPM offered as candidate, got ${JSON.stringify(dblOut.tempo)}`);

  // 3) Compressed pop dynamics (~4 dB chorus lift, bass drop, and distinct cymbal accents) with strength on every mark.
  const dynWav = path.join(dir, 'dynamics.wav');
  makeSyntheticSongWav(dynWav, {
    seconds: 48,
    build: ({ kick, snare, hat, crash, bass }) => {
      const beat = 0.5; // 120 BPM
      for (let i = 0; i < 92; i++) {
        const t = 1 + i * beat;
        const bar = Math.floor(i / 4);
        // Bars 0-3: verse (level 0.45); Bars 4-7: lift (+4 dB, level 0.72); Bars 8-11: breakdown (no bass, level 0.4); Bars 12-19: drop (+5 dB with bass back, level 0.85)
        const level = bar < 4 ? 0.45 : bar < 8 ? 0.72 : bar < 12 ? 0.4 : 0.85;
        const hasBass = bar < 8 || bar >= 12;
        if (i % 2 === 0) kick(t, 0.65 * level); else snare(t, 0.42 * level);
        hat(t, 0.14 * level);
        if (hasBass) bass(t, 0.45, 65.41, 0.4 * level);
        // Strong accents at bar 6 beat 0 (t=13 s) and bar 16 beat 0 (t=33 s)
        if (i === 24 || i === 64) {
          crash(t, 1.4);
          kick(t, 1.2);
        }
      }
    },
  });
  const dynOut = await ex.music(dynWav, { key: 'dyn' });
  const kinds = new Set(dynOut.marks.map((m) => m.kind));
  assert.ok(kinds.has('lift'), `expected lift mark, got ${JSON.stringify(dynOut.marks)}`);
  assert.ok(kinds.has('drop'), `expected drop mark, got ${JSON.stringify(dynOut.marks)}`);
  assert.ok(kinds.has('accent'), `expected accent mark, got ${JSON.stringify(dynOut.marks)}`);
  for (const m of dynOut.marks) {
    assert.ok(typeof m.strength === 'number' && m.strength > 0 && m.strength <= 1, `missing valid strength on mark ${JSON.stringify(m)}`);
  }
});
