// A made-up person who asks for longer shots with a face in them, over four cuts of a made-up film: for the tests of what
// cut0 learns (learned.mjs). No clip is opened.
import { extractorActor } from '../src/store.mjs';
import { clipId, listFilm } from './list-film.mjs';

const FACES = 'abcdef'; const NONE = 'ghijklmnop';
export const CLIPS = FACES + NONE;
// What was found in each clip of the film: a face in some, a dog in one of them all.
export function looked(store, project) {
  const vision = extractorActor('vision', 'apple', 'test');
  for (const c of CLIPS) {
    const f = FACES.includes(c) ? 1 : 0;
    store.observe(store.startRun(vision, project, { asset: clipId(c) }), [{ name: 'vision.frames', about: { asset: clipId(c) }, value: { frames: Array.from({ length: 60 }, (_, s) => ({ t: s, labels: [], people: f, faces: f, aesthetics: 0.1 })) } }]);
  }
}
// The cut k: a face each third shot, one second long, and all else two. longer: how long the faces are.
export const cutOf = (k, { faces = 1 } = {}) => Object.fromEntries(['Lake', 'Car', 'Evening'].map((part, p) => [part, {
  shots: [0, 1, 2, 3].map((i) => { const face = i === 1; const c = face ? FACES[(k + p * 2) % 6] : NONE[(k * 3 + p * 4 + i) % 10]; return [c, k * 5 + p, k * 5 + p + (face ? faces : 2)]; }),
}]));
// Where the face is in each part of such a cut, in seconds.
export const faceAt = (p, faces = 1) => p * (6 + faces) + 2 + faces / 2;
export const ASKS = [[1, 0, 'too short'], [1, 1, 'hold this a bit longer'], [2, 2, 'longer please'], [3, 1, 'this goes by too fast, longer'], [4, 0, 'stay on this longer']];

// The film with the first four cuts and what the person said of them. say(text, { t, version }): how it is written down, given its id back.
export function facesFilm(t, opts = {}) {
  const f = listFilm(t, { name: 'faces-longer', clips: CLIPS, ...opts });
  looked(f.store, f.project);
  return f;
}
// names: what its parts are called instead. words: what is said beside each.
export async function fourCuts(f, say = async (v) => f.relay(v).items[0].id, { names = {}, words = () => '' } = {}) {
  const ids = [];
  for (let k = 1; k <= 4; k++) {
    f.send(`v${k}`, Object.fromEntries(Object.entries(cutOf(k)).map(([part, x]) => [names[part] ?? part, x])));
    for (const [cut, p, text] of ASKS) if (cut === k) ids.push(await say({ text: `${text}${words(ids.length)}`, verdict: 'note', t: faceAt(p), version: `v${k}` }));
  }
  return ids;
}
