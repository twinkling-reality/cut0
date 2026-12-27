// What cut0 proposes of clips somebody edited before: no piece runs over the end of a shot in its clip, not by one frame
// at the film's own rate, nor does its sound; and the best moments of such a clip each lie in one shot of it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { tmpDir } from './helpers.mjs';
import { DAEMON, extractorActor, openStore } from '../src/store.mjs';
import { assembleBeatFit } from '../src/assemble.mjs';
import { rankMoments } from '../src/moments.mjs';
import { shotsOf } from '../src/clip-cuts.mjs';

const idOf = (n) => `a${String(n).padStart(16, '0')}`; const SONG = idOf(99);
const rnd = (seed) => { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; };
const r6 = (x) => Math.round(x * 1e6) / 1e6;

// A film of clips of 40 s made of shots of least to most seconds, whose best moments lie across the cuts.
function filmOf(t, seed, { clips = 6, least = 1.5, most = 6, spoken = false, read = true } = {}) {
  const r = rnd(seed); const store = openStore(path.join(tmpDir('assemble-shots'), 'cut0.db')); t.after(() => store.close());
  store.createProject(DAEMON, { id: 'made', title: 'Made up' }); const probe = extractorActor('probe', 'made', 'test'); const records = new Map();
  const observe = (kind, asset, list) => store.observe(store.startRun(extractorActor(kind, `cut0-${kind}`, 'test'), 'made', { asset, ...(kind === 'speech' ? { params: { muted: [], held: [] } } : {}) }), list);
  store.recordAsset(probe, 'made', { id: SONG, path: '/made/song.wav', type: 'audio', probe: { duration: 40, channels: 2, sample_rate: 48000, sound: { channels: 2, rate: 48000 } } });
  const beats = Array.from({ length: 80 }, (_, i) => i / 2);
  observe('music', SONG, [{ name: 'music.beats', about: { asset: SONG }, value: { bpm: 120, beats, downbeats: beats.filter((_, i) => i % 4 === 0) } }, { name: 'music.mark', about: { asset: SONG, in: 12, out: 12.2 }, value: { kind: 'drop', strength: 0.9 } }]);
  for (let n = 1; n <= clips; n++) {
    const id = idOf(n); const rate = [24, 25, 30, 60][n % 4]; const changes = []; const flashes = []; let f = 0;
    for (;;) {
      f += Math.round((least + r() * (most - least)) * rate); const long = r() < 0.25 ? 12 : 0; if (f + long + rate > 40 * rate) break;
      changes.push({ kind: long ? 'dissolve' : 'cut', from: f, to: f + long, from_s: r6(f / rate), to_s: r6((f + long) / rate) }); f += long;
      if (r() < 0.2) flashes.push({ edge: 'start', from: f, to: f + 3, from_s: r6(f / rate), to_s: r6((f + 3) / rate), light: 'bright' });
    }
    store.recordAsset(probe, 'made', { id, path: `/made/${n}.mov`, type: 'video', probe: { duration: 40, rate: String(rate), fps: rate, width: 1920, height: 1080, sound: { channels: 2, rate: 48000 } } });
    store.observe(store.startRun(extractorActor('meta', 'cut0-meta', 'test'), 'made', { asset: id }), [{ name: 'meta.camera', about: { asset: id }, value: { make: n % 2 ? 'One' : 'Two', model: 'Made' } }]);
    const value = { frames: 40 * rate, rate, first_s: 0, end_s: 40, changes, flashes }; if (read) observe('shots', id, [{ name: 'clip.shots', about: { asset: id }, value }]); records.set(id, value);
    const moments = changes.filter((_, i) => i % 2 === 0).map((c) => ({ name: 'segment.moment', about: { asset: id, in: r6(c.from_s - 1.2), out: r6(c.from_s + 1.4) }, value: { motion: 0.5 + r() / 2, loudness: -14, speech: 0.2 } }));
    observe('segment', id, moments);
    if (spoken) observe('speech', id, [{ name: 'speech.text', about: { asset: id, in: '1', out: '39' }, value: { text: 'made up', words: Array.from({ length: 60 }, (_, i) => [r6(1 + i * 0.63), r6(1 + i * 0.63 + 0.4)]) } }]);
  }
  return { store, records };
}
// Whether from to to lies in one shot of the clip, and clear of a flash at its edge.
const inOne = (record, a, b) => shotsOf(record).some((s) => a >= s.in_s - 1e-6 && b <= s.out_s + 1e-6) && !record.flashes.some((x) => a < x.to_s - 1e-6 && b > x.from_s + 1e-6);

for (const spoken of [false, true]) {
  test(`no proposed piece runs over the end of a shot${spoken ? ', with words said in the clips' : ''}`, (t) => {
    let pieces = 0; let splits = 0;
    for (let seed = 1; seed <= 12; seed++) {
      const { store, records } = filmOf(t, seed, { spoken }); const out = assembleBeatFit(store, 'made', { song: SONG, endS: 30, targetShotS: [0.8, 1.5, 2.5, 4][seed % 4] });
      assert.ok(out.shots.length >= 5, `round ${seed}: ${out.shots.length} shots`);
      for (const [i, s] of out.shots.entries()) {
        const rec = records.get(s.asset); pieces++;
        assert.ok(inOne(rec, s.in_s, s.out_s), `round ${seed}, shot ${i}: ${s.in_s} to ${s.out_s}`);
        // Laid on the frames of a film at 24, which moves an edge by up to half a frame.
        const inside = shotsOf(rec).find((x) => s.in_s >= x.in_s - 1e-6 && s.out_s <= x.out_s + 1e-6);
        if (inside.from) assert.ok(s.in_s - inside.in_s >= 1 / 48, `round ${seed}, shot ${i} begins on the very edge`); if (inside.to < rec.frames) assert.ok(inside.out_s - s.out_s >= 1 / 48, `round ${seed}, shot ${i} ends on the very edge`);
        if (s.split_edit) { splits++; const a = s.split_edit.audio_start_s; assert.ok(inOne({ ...rec, flashes: [] }, a, r6(a + s.split_edit.audio_duration_s)), `round ${seed}, sound of shot ${i}`); }
      }
      // A dissolve plays what lies beyond both edges.
      out.cut_list.spine.forEach((x, k, all) => {
        if (x.kind !== 'transition') return; const [a, b] = [all[k - 1], all[k + 1]];
        assert.ok(inOne(records.get(a.asset), a.in, r6(a.out + x.duration / 2)) && inOne(records.get(b.asset), r6(b.in - x.duration / 2), b.out), `round ${seed}, the dissolve at ${k}`);
      });
      assert.equal(out.shots_unread, undefined);
    }
    assert.ok(pieces > 100, `${pieces} pieces`); if (spoken) assert.ok(splits > 5, `${splits} with sound of their own`);
  });
}

test('the best moments of such a clip each lie in one shot of it', (t) => {
  const { store, records } = filmOf(t, 5); const { moments } = rankMoments(store, 'made', { limit: 500 });
  assert.ok(moments.length >= 10, String(moments.length));
  for (const m of moments) assert.ok(inOne(records.get(m.asset), m.in_s, m.out_s), `${m.asset} ${m.in_s} to ${m.out_s}`);
});

test('of clips that are not read yet it says so, and still proposes', (t) => {
  const { store } = filmOf(t, 3, { read: false }); const out = assembleBeatFit(store, 'made', { song: SONG, endS: 20, targetShotS: 2 });
  assert.ok(out.shots.length >= 5); assert.equal(out.shots_unread, new Set(out.shots.map((s) => s.asset)).size);
});
