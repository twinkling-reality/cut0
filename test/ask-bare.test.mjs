// A sentence asked of footage that nobody described in words: all cut0 has of a clip is what this Mac recognised in it, and
// that is the five surest names of each picture. The names, the loudness and the moves here are what the real analysis gave for twelve
// clips of a lake, a hill and a house. A thing that is none of the five can be there all the same: it is never said that
// nothing shows it, and what is near it in kind comes near. What is all alike is not told apart by a hair.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DAEMON, extractorActor } from '../src/store.mjs';
import { startTestDaemon } from './helpers.mjs';
import { queryFootage } from '../src/footage-analysis.mjs';
import { readSentence } from '../src/footage/sentence.mjs';

const BARE = {
  hills_fog: ['outdoor.67 land.56 hill.56 agriculture.56 farm.5', 1.42, -49.7],
  path: ['outdoor.79 blue_sky.72 sky.72 land.63 grass.62', 5.88, -49.9],
  pond: ['outdoor.96 sky.96 cloudy.9 blue_sky.86', 3.78, -49.9],
  hills_trees: ['outdoor.92 land.83 hill.82 sky.81 cloudy.81', 1.48, -50],
  boulders: ['outdoor.94 sky.94 blue_sky.94 rocks.88 structure.88', 0.49, -49.9],
  boulders_snow: ['outdoor.96 blue_sky.94 sky.94 rocks.85@0-3 structure.85@0-3 liquid.86@3-5 water.86@3-5 rocks.85@5-7 liquid.85@7-9 water.85@7-9', 0.37, -49.8],
  boulder: ['rocks.91 structure.91 liquid.42 water.42 water_body.42', 1.35, -49.8],
  snow_mountains: ['outdoor.97 sky.93 blue_sky.93 liquid.87 water.87', 0.02, -49.6],
  room: ['structure.56 wood_processed.56', 1.92, -49.7],
  deck: ['outdoor.94 sky.94 cloudy.9 blue_sky.77 structure.66', 4.19, -49.7],
  boulders_talk: ['outdoor.94 sky.94 blue_sky.94 rocks.88 structure.88', 0.49, -19.2, 'My grandfather built this boat himself and every summer we rowed it out to the island'],
  path_noise: ['outdoor.79 blue_sky.72 sky.72 land.63 grass.62', 5.88, -16.7],
};
const S = 9;
const idOf = (name) => `a${String(Object.keys(BARE).indexOf(name) + 1).padStart(16, 'b')}`;
const nameOf = (id) => Object.keys(BARE).find((n) => idOf(n) === id);

function makeBare(store) {
  const E = Object.fromEntries(['probe', 'vision', 'sound', 'speech', 'motion', 'loudness'].map((n) => [n, extractorActor(n, n, '1')]));
  store.createProject(DAEMON, { id: 'bare', title: 'Nobody described it' });
  const seconds = Array.from({ length: S }, (_, t) => t);
  for (const [name, [see, move, loud, said]] of Object.entries(BARE)) {
    const id = idOf(name);
    const [width, height] = name === 'room' ? [1080, 1920] : [1920, 1080];
    store.recordAsset(E.probe, 'bare', { id, path: `/made-up/IMG_${Object.keys(BARE).indexOf(name)}.mov`, type: 'video', probe: { type: 'video', bytes: 1000, width, height, duration: S, duration_exact: String(S), fps: 24, rate: '24', frames: S * 24, codec: 'h264' } });
    const run = (env, items) => store.atomic(() => store.observe(store.startRun(env, 'bare', { asset: id, params: {} }), items));
    const names = see.split(' ').map((w) => { const [, label, x, a, b] = /^([a-z_]+)(\.\d+)(?:@(\d)-(\d))?$/.exec(w); return { label, x: Number(x), a: Number(a ?? 0), b: Number(b ?? S) }; });
    run(E.vision, [{ name: 'vision.frames', value: { frames: seconds.map((t) => ({ t, labels: names.filter((n) => t >= n.a && t < n.b).map((n) => [n.label, n.x]), people: 0, faces: 0, aesthetics: 0.5, utility: false, moves: [0, 0], grow: 0, quality: { sharpness: 30, luma_mean: 110, warmth: 0.02, saturation: 0.3 } })) } }, { name: 'vision.people', value: { max: 0, frames_with_people: 0 } }]);
    run(E.sound, [{ name: 'sound.windows', value: { windows: seconds.map((t) => ({ t, d: 1, speech: said ? 0.9 : 0.02, top: said ? [['speech', 0.9]] : [['music', 0.35]] })) } }, { name: 'sound.speech', value: { spans: said ? [[2.5, 8]] : [], seconds: said ? 5.5 : 0, gate: 0.5 } }]);
    run(E.motion, [{ name: 'motion.ydif', value: { times: Array.from({ length: S * 5 }, (_, k) => k / 5), values: Array.from({ length: S * 5 }, () => move) } }, { name: 'motion.held', value: { count: 0, frames: [] } }]);
    run(E.loudness, [{ name: 'loudness.momentary', value: { t0: 0.4, step: 0.5, values: Array.from({ length: S * 2 }, () => loud) } }, { name: 'loudness.summary', value: { integrated: loud } }]);
    if (said) run(E.speech, [{ name: 'speech.text', class: 'P', about: { asset: id, in: 2.5, out: 8 }, value: { text: said, words: said.split(' ').map((w, i, all) => [2.5 + (5.5 * i) / all.length, 2.5 + (5.5 * (i + 1)) / all.length, w]), locale: 'en-US', speaker: 'speaker-1' }, text: said }]);
  }
}
const OWNER = { owner: true };
const AGENT = { owner: false, seen: (_p, cls) => cls === 'D', speechSeen: () => false, shown: () => true, unread: () => null };

test('of footage nobody described, the five surest names of a picture are not taken for all there is in it', async () => {
  const d = await startTestDaemon('ask-bare', { workFolders: false, claudeCode: false, fcpWatch: false });
  try {
    makeBare(d.store);
    const ask = (q, reader = OWNER) => {
      const r = queryFootage(d.store, 'bare', { q, view: 'clips', short: true }, reader);
      return { fit: [...new Set(r.matches.map((m) => nameOf(m.asset)))], near: (r.near ?? []).map((m) => nameOf(m.asset)), first: r.matches[0] ?? r.near?.[0] ?? null, asked: r.asked, text: JSON.stringify(r) };
    };
    const set = (xs) => [...xs].sort();

    // A word and more than one of it are the same thing.
    assert.deepEqual(set(ask('hills').fit), ['hills_fog', 'hills_trees']);
    assert.deepEqual(set(ask('a hill').fit), ['hills_fog', 'hills_trees']);
    assert.deepEqual(set(ask('big rocks').fit), set(['boulders', 'boulders_snow', 'boulder', 'boulders_talk']));

    // A lake is water, and water is what was recognised: it comes near, and says so.
    const lake = ask('wide shot of a lake');
    assert.deepEqual([lake.fit, set(lake.near)], [[], set(['boulder', 'boulders_snow', 'snow_mountains'])]);
    assert.match(lake.first.why, /^a wide shot, water$/);
    assert.match(lake.first.without, /nothing says lake/);
    const path = ask('a path through trees');
    assert.deepEqual([path.fit, path.near.slice(0, 2).sort()], [[], ['path', 'path_noise']]);
    assert.ok(ask('fog over the hills').near.slice(0, 2).every((n) => /^hills/.test(n)));
    assert.equal(ask('fog over the hills').near[0], 'hills_trees', 'the cloudy one before the other');
    assert.deepEqual(ask('a vineyard').near, ['hills_fog'], 'a farm may be one');
    assert.equal(ask('inside a wooden room').near[0], 'room');
    const boat = ask('a boat');
    assert.ok(!boat.fit.length || boat.fit[0] === 'boulders_talk');
    // Never that nothing shows it: that nothing is recognised as it.
    for (const q of ['a path through trees', 'wide shot of a lake', 'a snowman']) {
      const r = ask(q);
      assert.doesNotMatch(r.text, /shows or says/, q);
      for (const x of [...r.asked.not_there ?? [], ...r.asked.could_not_use ?? []]) assert.match(x.because, /^nothing here is (?:recognised|described)/, q);
    }
    // To a reader who may not hear what is said it is not said that nobody says it.
    assert.match(ask('his grandfather').fit[0], /boulders_talk/);
    const mute = ask('his grandfather', AGENT);
    assert.deepEqual([mute.fit, mute.near], [[], []]);
    assert.doesNotMatch(mute.asked.not_there[0].because, /sa(?:id|ys)/);

    // What is all alike is not louder or quieter than most by a hair; two clips are loud here, and the rest as quiet as any.
    assert.deepEqual(set(ask('loud moments').fit), ['boulders_talk', 'path_noise']);
    const quiet = ask('quiet moments by the water, not used yet');
    assert.deepEqual(set(quiet.fit), set(['boulder', 'boulders_snow', 'snow_mountains']));
    assert.match(quiet.first.why, /as quiet as any here/);
    assert.ok(!ask('quiet moments').fit.some((n) => /talk|noise/.test(n)));

    // How a clip stands is known without looking.
    assert.deepEqual(ask('upright clips').fit, ['room']);
    assert.ok(!ask('horizontal videos of rocks').fit.includes('room'));
    assert.deepEqual(set(ask('horizontal videos of rocks').fit), set(ask('rocks').fit));
    assert.deepEqual(ask('two people walking').fit, []);
  } finally { await d.stop(); }
});

test('how a clip stands is read from the words for it, and from no others', () => {
  const shape = (text) => readSentence(text).pieces.find((p) => p.is === 'shape')?.value ?? null;
  for (const t of ['upright clips of the sea', 'vertical video', 'filmed in portrait mode', 'something for a phone, upright']) assert.equal(shape(t), 'upright', t);
  for (const t of ['horizontal clips', 'landscape format']) assert.equal(shape(t), 'sideways', t);
  assert.equal(shape('square videos'), 'square');
  for (const t of ['a portrait of an old man', 'a wide landscape', 'people in the town square', 'an upright piano']) assert.equal(shape(t), null, t);
});
