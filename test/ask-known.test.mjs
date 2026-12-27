// A clip that is known to be there is found by the words of one of its shots, among eight hundred clips where most of these
// words are common; nothing is let in by a guess; and an answer says which piece of a question left nothing.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DAEMON, extractorActor } from '../src/store.mjs';
import { queryFootage } from '../src/footage-analysis.mjs';
import { readSentence } from '../src/footage/sentence.mjs';
import { startTestDaemon } from './helpers.mjs';
import { askKnown, drawn, knownTotals, makeKnownFilm } from './ask-known-made.mjs';

const quiet = { workFolders: false, claudeCode: false, fcpWatch: false };

test('of 300 clips asked for by four words of one shot, none is lost, and more stand first than when any word was enough', async () => {
  const d = await startTestDaemon('ask-known', quiet);
  try {
    const { project, shots } = makeKnownFilm(d.store, { seed: 77 });
    const all = [];
    for (const seed of [31, 32, 33, 34, 35]) all.push(...await askKnown(d, project, drawn(shots, 60, seed)));
    const t = knownTotals(all);
    // When any one word was enough: 163 first, 247 in the first five, 300 found, 284 at the right seconds, and 500 clips and more
    // were given. Shots that are described alike cannot be told apart: chance alone would put 177 first and 257 in the first five.
    assert.equal(t.found, 300, JSON.stringify(t));
    assert.ok(t.first >= 170 && t.five >= 255 && t.seconds >= 275, JSON.stringify(t));
    assert.ok(t.fit <= 20, `half of the questions give no more than twenty clips: ${JSON.stringify(t)}`);
    assert.ok(t.ms < 500, JSON.stringify(t));
  } finally { await d.stop(); }
});

// name: [day, hour, what is described, what is heard, what is said, how the camera moves]
const FILM = {
  laughs: [1, '10:00', 'Friends sit round a table.', 'laughter.8'],
  chuckles: [1, '10:20', 'Two men stand on a pier.', 'chuckle_chortle.42@3-4'],
  jokes: [1, '10:40', 'A woman talks in a car.', '', 'you always make me laugh'],
  downpour: [1, '19:00', 'Heavy rain falls on a street.', 'rain.9'],
  surf: [1, '19:30', 'Waves reach the sand.', 'rain.45'],
  jacket: [2, '09:00', 'A man in a red rain jacket walks behind a fence.', ''],
  weather: [2, '09:30', 'Two people look at a map.', '', 'they say rain is coming'],
  pans: [2, '11:00', 'The camera pans over a wide green valley with sheep.', '', '', 'locked'],
  valley: [2, '11:30', 'Sheep stand in a green valley.', '', '', 'pan'],
  bottle: [2, '12:00', 'A woman holds a water bottle.', ''],
  stream: [2, '12:30', 'Water runs over stones.', ''],
};
const DAYS = ['2031-05-02', '2031-05-03'];
const names = Object.keys(FILM);
const idOf = (name) => `a${String(names.indexOf(name) + 1).padStart(16, 'd')}`;
const nameOf = (id) => names.find((n) => idOf(n) === id);
function make(store) {
  const E = Object.fromEntries(['probe', 'vision', 'sound', 'speech', 'motion', 'loudness', 'vlm', 'meta'].map((n) => [n, extractorActor(n, n, '1')]));
  store.createProject(DAEMON, { id: 'few', title: 'A few clips' });
  for (const [name, [day, at, text, hear, said = '', camera = 'locked']] of Object.entries(FILM)) {
    const id = idOf(name);
    store.recordAsset(E.probe, 'few', { id, path: `/made-up/${name}.mov`, type: 'video', probe: { type: 'video', bytes: 1000 + names.indexOf(name), width: 1920, height: 1080, duration: 8, duration_exact: '8', fps: 25, rate: '25', frames: 200, codec: 'h264' } });
    const run = (env, items) => store.atomic(() => store.observe(store.startRun(env, 'few', { asset: id, params: {} }), items));
    const [, sound, sure, a, b] = /^([a-z_]+)(\.\d+)(?:@(\d)-(\d))?$/.exec(hear) ?? [null, null, 0];
    const seconds = Array.from({ length: 8 }, (_, t) => t);
    run(E.meta, [{ name: 'meta.taken', value: { time: `${DAYS[day - 1]}T${at}:00+02:00`, day: DAYS[day - 1] } }]);
    run(E.vlm, [{ name: 'vlm.shot', about: { asset: id, in: 0, out: 8 }, value: { shot_description: text, camera_motion: camera, backend: 'local' }, text }]);
    run(E.vision, [{ name: 'vision.frames', value: { frames: seconds.map((t) => ({ t, labels: [['outdoor', 0.8]], people: /Friends/.test(text) ? 4 : /Two/.test(text) ? 2 : /man/.test(text) ? 1 : 0, faces: 0, aesthetics: 0.5, utility: false, moves: camera === 'pan' ? [0.2, 0] : [0, 0], grow: 0, quality: { sharpness: 20, luma_mean: 100, warmth: 0.1, saturation: 0.3 } })) } }]);
    run(E.sound, [{ name: 'sound.windows', value: { windows: seconds.map((t) => ({ t, d: 1, speech: said ? 0.9 : 0.02, top: said ? [['speech', 0.9]] : sound && t >= Number(a ?? 0) && t < Number(b ?? 8) ? [[sound, Number(sure)]] : [] })) } }]);
    if (said) run(E.speech, [{ name: 'speech.text', class: 'P', about: { asset: id, in: 2, out: 5 }, value: { text: said, words: said.split(' ').map((w, i, all) => [2 + (3 * i) / all.length, 2 + (3 * (i + 1)) / all.length, w]), locale: 'en-US', speaker: 'speaker-1' }, text: said }]);
  }
}
const ask = (d, q, more = {}) => {
  const r = queryFootage(d.store, 'few', { ...(q ? { q } : {}), view: 'clips', short: true, ...more }, { owner: true });
  return { json: r, fit: r.matches.map((m) => nameOf(m.asset)), near: Object.fromEntries((r.near ?? []).map((m) => [nameOf(m.asset), m])) };
};

test('what is sure fits, and a faint sound, a word that is only spoken or a rain jacket comes near', async () => {
  const d = await startTestDaemon('ask-loose', quiet);
  try {
    make(d.store);
    const laughing = ask(d, 'somebody laughing');
    assert.deepEqual(laughing.fit, ['laughs'], JSON.stringify(laughing.json.matches));
    const rain = ask(d, 'rain');
    assert.deepEqual(rain.fit, ['downpour'], 'the sea that sounds a little like rain, a jacket and talk of rain are no rain');
    assert.deepEqual(ask(d, 'water').fit, ['stream', 'surf'], 'waves are water, and a water bottle is none');
    assert.deepEqual(ask(d, 'a man in a rain jacket').fit, ['jacket'], 'asked for as it stands it is found');
  } finally { await d.stop(); }
});

test('what the description says of the camera is enough, and under a few that fit stand those that have most of it', async () => {
  const d = await startTestDaemon('ask-camera', quiet);
  try {
    make(d.store);
    const r = ask(d, 'the camera pans over a green valley');
    assert.deepEqual([...r.fit].sort(), ['pans', 'valley'], JSON.stringify(r.json));
    assert.equal(r.fit[0], 'pans', 'the one with all of these words in one shot stands first');
    assert.match(r.json.matches[0].why, /its description says camera, pans, over|its description says .*pans/);
    const pier = ask(d, 'two men with sheep in a green valley');
    assert.equal(pier.fit.length, 0);
    const some = ask(d, 'sheep in a wide green valley');
    assert.deepEqual(some.fit, ['pans']);
    assert.match(some.near.valley.without, /wide/, 'three of the four words come near');
    assert.match(some.json.line, /Under them near holds what has only a part of it/);
  } finally { await d.stop(); }
});

test('the last evening is the last there is one of, and an empty answer says which piece emptied it', async () => {
  assert.deepEqual(readSentence('the last evening').pieces.map((p) => [p.is, p.value, p.of ?? null]), [['day', -1, 'evening'], ['time', 'evening', null]]);
  assert.deepEqual(readSentence('in the evening of the last day').pieces.map((p) => [p.is, p.value, p.of ?? null]).sort(), [['day', -1, null], ['time', 'evening', null]]);
  const d = await startTestDaemon('ask-evening', quiet);
  try {
    make(d.store);
    const last = ask(d, 'what we filmed on the last evening and did not use');
    assert.deepEqual(last.fit.sort(), ['downpour', 'surf'], JSON.stringify(last.json.asked));
    assert.match(last.json.asked.read_as.join('; '), /the last day with something of the evening, 2 May 2031/);
    assert.equal(last.json.asked.pieces.day, '-1 evening');
    assert.deepEqual(ask(d, null, { pieces: { day: '-1 evening' } }).fit.sort(), ['downpour', 'surf'], 'and it can be handed back');
    const none = ask(d, 'sheep in the evening of the last day');
    assert.equal(none.fit.length, 0);
    assert.deepEqual(none.json.asked.emptied_by, [{ said: 'in the evening', without_it: 2 }]);
    assert.match(none.json.line, /Without "in the evening" 2 would fit\./);
    const night = ask(d, 'sheep at night, not used yet');
    assert.deepEqual(night.json.asked.emptied_by, [{ said: 'at night', no_clip_has_it: true }]);
    assert.match(night.json.line, /No clip has "at night"\./);
  } finally { await d.stop(); }
});

test('of what macOS knows by its sound alone the answer says so, and never that no clip has it', async () => {
  const d = await startTestDaemon('ask-heard', quiet);
  try {
    d.store.createProject(DAEMON, { id: 'wet', title: 'A wet day' });
    const seek = (q) => queryFootage(d.store, 'wet', { q, view: 'clips', short: true }, { owner: true });
    const env = (n) => extractorActor(n, n, '1');
    const add = (id, rain) => {
      d.store.recordAsset(env('probe'), 'wet', { id, path: `/made-up/${id}.mov`, type: 'video', probe: { type: 'video', bytes: 5000 + rain * 100, width: 1920, height: 1080, duration: 8, duration_exact: '8', fps: 25 } });
      const run = (n, items) => d.store.atomic(() => d.store.observe(d.store.startRun(env(n), 'wet', { asset: id, params: {} }), items));
      const seconds = Array.from({ length: 8 }, (_, t) => t);
      run('vision', [{ name: 'vision.frames', value: { frames: seconds.map((t) => ({ t, labels: [['outdoor', 0.8], ['umbrella', 0.7]], people: 1, faces: 0 })) } }]);
      run('sound', [{ name: 'sound.windows', value: { windows: seconds.map((t) => ({ t, d: 1, speech: 0.02, top: rain ? [['rain', rain]] : [] })) } }]);
    };
    const [wet, dry] = ['aeeeeeeeeeeeeeee1', 'aeeeeeeeeeeeeeee2'];
    add(wet, 0.45); add(dry, 0);
    const r = seek('an umbrella in the rain');
    assert.equal(r.matches.length, 0);
    assert.deepEqual(r.asked.emptied_by, [{ said: 'rain', only_heard: true, may_have_it: [wet] }]);
    assert.match(r.line, /cut0 can only hear "rain" and not see it in a picture, so a clip may show it all the same\. It is perhaps heard in aeeeeeeeeeeeeeee1: look there first\./);
    assert.doesNotMatch(r.line, /No clip has/);
    // What macOS has a name for in a picture was looked for there.
    assert.match(seek('an umbrella beside a lighthouse').line, /No clip has "lighthouse"\./);
  } finally { await d.stop(); }
});

test('small words that a description has choose the order, and the answer names them', async () => {
  const d = await startTestDaemon('ask-small', quiet);
  try {
    make(d.store);
    const r = ask(d, 'show me the clips where a man walks behind');
    assert.deepEqual(r.json.asked.order_only, ['behind'], JSON.stringify(r.json.asked));
    assert.equal(r.fit[0], 'jacket');
    assert.match(r.json.asked.read_as.at(-1), /^behind, for the order alone$/);
  } finally { await d.stop(); }
});
