// A made-up film in which a kite is flown in three clips: in two one sees it and the words that describe them
// never name it, in the third it is only spoken of. And the seven calls an agent made, one after the other,
// to find such a thing.
import fs from 'node:fs';
import path from 'node:path';
import { DAEMON, extractorActor } from '../src/store.mjs';

const E = Object.fromEntries(['probe', 'vision', 'vlm', 'sound', 'speech'].map((n) => [n, extractorActor(n, n, '1')]));
const id = (i) => `c${String(i).padStart(16, '0')}`.replace('c', 'a');
export const CLIPS = {
  girl: { i: 1, s: 20, text: 'A girl on wide sand holds a long string while a bright diamond of cloth climbs above her.', sound: ['wind', 'laughter'] },
  dunes: { i: 2, s: 14, text: 'Two children run over the dunes and a red diamond with a tail rises behind them on a string.', sound: ['wind'] },
  bench: { i: 3, s: 12, text: 'An old man sits on a bench and points at something out of the picture.', said: 'hold on tight, the kite wants to go' },
  harbour: { i: 4, s: 30, text: 'Fishing boats lie in a harbour under a grey sky.', sound: ['water'] },
  street: { i: 5, s: 25, text: 'People walk along a street with small shops.', said: 'we should eat before it gets late' },
  hill: { i: 6, s: 18, text: 'An empty road climbs a green hill.', sound: ['wind'] },
  kitchen: { i: 7, s: 16, text: 'A woman cuts bread on a kitchen table.', sound: ['cutlery'] },
  labels: { i: 8, s: 10, text: null, labels: ['ocean', 'beach'] },
  unread: { i: 9, s: 40, text: null },
};
export const asset = (name) => id(CLIPS[name].i);
export const nameOf = (a) => Object.keys(CLIPS).find((k) => asset(k) === a);

export function makeAskedFilm(store, project = 'film') {
  store.createProject(DAEMON, { id: project, title: 'Film' });
  for (const c of Object.values(CLIPS)) {
    const a = id(c.i);
    store.recordAsset(E.probe, project, { id: a, path: `/made-up/clip_${c.i}.mov`, type: 'video', probe: { type: 'video', bytes: 1000, width: 1920, height: 1080, duration: c.s, duration_exact: String(c.s), fps: 25, rate: '25', frames: c.s * 25, codec: 'hevc' } });
    const run = (env, items) => store.atomic(() => store.observe(store.startRun(env, project, { asset: a, params: {} }), items));
    if (c.text) run(E.vlm, [{ name: 'vlm.shot', about: { asset: a, in: 0, out: c.s }, value: { shot_description: c.text, action: '', framing: 'wide', camera_motion: 'locked', place_setting: '', backend: 'local' }, text: c.text }]);
    if (c.labels) run(E.vision, [{ name: 'vision.frames', value: { frames: Array.from({ length: c.s }, (_, t) => ({ t, labels: c.labels.map((l) => [l, 0.8]), people: 0, faces: 0, aesthetics: 0.1 })) } }]);
    if (c.sound) run(E.sound, [{ name: 'sound.windows', value: { windows: Array.from({ length: c.s }, (_, t) => ({ d: 1, speech: 0.01, t, top: c.sound.map((l) => [l, 0.8]) })) } }]);
    if (c.said) run(E.speech, [{ name: 'speech.text', class: 'P', about: { asset: a, in: 2, out: 6 }, value: { text: c.said, words: c.said.split(' ').map((w, i) => [2 + i * 0.4, 2.4 + i * 0.4, w]), locale: 'en-US', speaker: 'speaker-1' }, text: c.said }]);
  }
}
const WAYS = [
  ['kite flying', 'flying a kite on the beach', 'a child holds a string and looks up', 'a diamond of cloth high in the wind', 'someone says hold on tight'],
  ['children playing with a kite', 'a kite with a tail rises over the dunes', 'running with a long string', 'the sound of wind and laughter', 'kite'],
  ['a kite in the air', 'a bright diamond on a string', 'somebody lets go of the string', 'look how high it is', 'wind in the cloth'],
];
export const SEVEN = [
  ...WAYS.map((phrasings) => ({ phrasings })),
  { phrasings: WAYS[0], type: 'observation' }, { phrasings: WAYS[0], type: 'range_fact' },
  { text: 'kite', type: 'observation' }, { text: 'kite', type: 'range_fact' },
];
// The files of the model that looks at pictures, empty: what is here is looked for by their names alone.
export function putPictureModel(dataDir, files = ['tokenizer.model', 'onnx/text_model.onnx', 'onnx/vision_model.onnx']) {
  for (const f of files) { const p = path.join(dataDir, 'models', 'siglip2-so400m', f); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, ''); }
}
