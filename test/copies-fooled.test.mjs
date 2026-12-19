// What must not be taken for a copy by what is kept of two clips (src/copies.mjs): how loud they are and how
// much their pictures move. A clip taken for another puts the wrong picture in a version, so each wrong yes
// here is a fault. Real copies come first: without them, saying no to everything would pass.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { tmpDir } from './helpers.mjs';
import { openStore, DAEMON, extractorActor } from '../src/store.mjs';
import { copyIndexOf } from '../src/copies.mjs';

const SECONDS = 12;
const random = (seed) => { let s = (seed * 2654435761) >>> 0 || 1; return () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; }; };
// A line that takes a new level every 0.6 s, as a hand that walks, turns and stops does, or somebody talks.
const line = (seed, low, high) => { const r = random(seed + 1); const at = Array.from({ length: 60 }, () => low + r() ** 2 * (high - low)); return (t) => { const k = Math.max(0, t) / 0.6; const i = Math.floor(k); return at[i] + (at[i + 1] - at[i]) * (k - i); }; };
const grain = (seed, size) => { const r = random(seed + 7); return () => (r() - 0.5) * 2 * size; };
// How much the pictures change, one number for each picture, and how loud it is every 0.05 s.
const moved = (f, { rate = 30, seed = 1, size = 0.15 } = {}) => { const g = grain(seed, size); const times = Array.from({ length: SECONDS * rate }, (_, i) => i / rate); return { times, values: times.map((t, i) => (i ? Math.max(0, f(t) + g()) : 0)) }; };
const loud = (f, seed = 1) => { const g = grain(seed, 0.2); return { t0: 0.4, step: 0.05, values: Array.from({ length: SECONDS * 20 - 8 }, (_, i) => f(0.4 + i / 20) + g()) }; };

const hand = line(1, 1, 14);
const talk = line(2, -48, -18);
const still = () => 1.4;
// A sound that stays as it is, but for the first moment, in which the file begins.
const hum = (t) => (t < 0.45 ? -42 : -24);
const other = line(3, 1, 14);
const swapped = (from, to) => (t) => (t >= from && t < to ? other(t) : hand(t));

function judge(clips) {
  const store = openStore(path.join(tmpDir('copies-fooled'), 'cut0.db'));
  store.createProject(DAEMON, { id: 'film', title: 'Film' });
  const ids = clips.map(({ move = null, sound = null, width = 1920, height = 1080 }, n) => {
    const id = `a${(n + 1).toString(16).padStart(16, '0')}`;
    store.recordAsset(extractorActor('probe', 'made', 'test'), 'film', { id, path: `/made/${n}.mp4`, type: 'video', probe: { duration: SECONDS, width, height, rate: '30', bytes: width * 1000 } });
    const run = store.startRun(extractorActor('made', 'made', 'test'), 'film', { asset: id });
    store.observe(run, [
      ...(sound ? [{ name: 'loudness.momentary', about: { asset: id }, value: sound }] : []),
      ...(move ? [{ name: 'motion.ydif', about: { asset: id }, value: move }] : []),
    ]);
    return id;
  });
  const index = copyIndexOf(store, 'film');
  store.close();
  return { linked: index.linked_asset_count, of: (n) => index.canonicalOf.get(ids[n]), ids };
}

test('the same recording in another file is found', () => {
  const first = { move: moved(hand), sound: loud(talk) };
  for (const [name, copy] of Object.entries({
    'smaller, with its own grain': { move: moved((t) => 0.9 * hand(t), { seed: 5 }), sound: loud(talk, 5), width: 1280, height: 720 },
    'at 25 pictures a second, each a little later, louder': { move: moved((t) => 1.2 * hand(t - 0.06), { rate: 25, seed: 6 }), sound: loud((t) => talk(t) + 6, 6) },
  })) assert.equal(judge([first, copy]).linked, 2, name);
  assert.equal(judge([{ move: moved(hand) }, { move: moved(hand, { seed: 5 }) }]).linked, 2, 'with no sound');
  assert.equal(judge([{ move: moved(hand), sound: loud(hum) }, { move: moved(hand, { seed: 5 }), sound: loud(hum, 5) }]).linked, 2, 'with a steady sound');
});

const first = { move: moved(hand), sound: loud(talk) };
const FOOLS = {
  'the same sound, and no pictures looked at yet': [{ sound: loud(talk) }, { sound: loud(talk, 5) }],
  'the same sound under four other pictures': [3, 4, 5, 6].map((s) => ({ move: moved(line(s, 1, 14), { seed: s }), sound: loud(talk, s) })),
  'a second take, with the words said again': [first, { move: moved(other, { seed: 5 }), sound: loud(line(9, -48, -18), 5) }],
  'a second take with the sound of the first laid under': [first, { move: moved(other, { seed: 5 }), sound: loud(talk, 5) }],
  'the same pictures with another sound': [first, { move: moved(hand, { seed: 5 }), sound: loud(line(9, -48, -18), 5) }],
  'trimmed by a second and filled up again': [first, { move: moved((t) => (t < SECONDS - 1 ? hand(t + 1) : other(t)), { seed: 5 }), sound: loud((t) => talk(t + 1), 5) }],
  'two parts in a hundred slower': [first, { move: moved((t) => hand(t * 0.98), { seed: 5 }), sound: loud((t) => talk(t * 0.98), 5) }],
  'half as fast': [first, { move: moved((t) => hand(t / 2) / 2, { seed: 5 }), sound: loud((t) => talk(t / 2), 5) }],
  'its middle from another take': [first, { move: moved(swapped(4, 8), { seed: 5 }), sound: loud(talk, 5) }],
  'two seconds of it from another take': [first, { move: moved(swapped(6, 8), { seed: 5 }), sound: loud(talk, 5) }],
  'two seconds of it held still': [first, { move: moved((t) => (t >= 6 && t < 8 ? 0 : hand(t)), { seed: 5, size: 0 }), sound: loud(talk, 5) }],
  'twenty clips of one length with a steady sound, from a stand': Array.from({ length: 20 }, (_, n) => ({ move: moved(still, { seed: n }), sound: loud(hum, n) })),
  'twenty clips of one length with a steady sound, from a hand': Array.from({ length: 20 }, (_, n) => ({ move: moved(line(n + 20, 1, 14), { seed: n }), sound: loud(hum, n) })),
  'twenty clips with no sound, from a stand': Array.from({ length: 20 }, (_, n) => ({ move: moved(still, { seed: n }) })),
  'twenty clips with no sound, shaken as they start': Array.from({ length: 20 }, (_, n) => ({ move: moved((t) => 1.4 + (8 + n) * Math.exp(-t * (1 + n / 8)), { seed: n }) })),
  'one with a sound, one without, both from a stand': [{ move: moved(still), sound: loud(talk) }, { move: moved(still, { seed: 5 }) }],
};
for (const [name, clips] of Object.entries(FOOLS)) test(`no copies: ${name}`, () => { assert.equal(judge(clips).linked, 0); });
