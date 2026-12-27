// A clip of twelve seconds that is only measured, not filmed, for the tests of what happens in it and which seconds one would
// take. The camera turns to the right until 3 s and stands; at 5 s somebody comes in from the left; from 6.8 to 8.4 s they jump, highest
// at 7.5; it bangs at 7.5; from 9.0 to 10.4 a line is said.
import path from 'node:path';
import { DAEMON, extractorActor, openStore } from '../src/store.mjs';
import { tmpDir } from './helpers.mjs';

export const LONG = 12;
export const LINE = { in_s: 9, out_s: 10.4, text: 'That was high.', words: [[9, 9.4, 'That'], [9.4, 9.8, 'was'], [9.8, 10.4, 'high.']] };
export const TRUE = { settles: 3, comes: 5, begins: 6.8, peaks: 7.5, ends: 8.4, bang: 7.5 };

const r3 = (x) => Math.round(x * 1000) / 1000;
const jump = (t) => (t > 6.8 && t < 8.4 ? Math.sin(((t < 7.5 ? (t - 6.8) / 0.7 : 1 + (t - 7.5) / 0.9) * Math.PI) / 2) : 0);
const turning = (t) => (t < 3 ? 0.25 : 0);
const walker = (t) => (t < 5 ? null : [Math.min(0.42, (t - 5) * 0.4), 0.3 - 0.12 * jump(t), 0.12, 0.6]);

export const follow = () => ({
  step: 0.1, of: [160, 90], upright: true,
  moves: Array.from({ length: LONG * 10 }, (_, i) => { const t = r3(0.05 + (i + 1) * 0.1 - 0.05); const at = t - 0.05; const h = 0.004 * Math.sin(i * 1.7); return [t, r3(turning(at) + h), r3(h / 2), 0, 0, 0.9, r3(0.3 + turning(at) * 10 + 14 * jump(at)), r3(0.02 + 0.1 * jump(at)), 0.48, 0.5]; }),
  people: Array.from({ length: LONG * 5 }, (_, i) => { const t = r3(i / 5); const b = walker(t); return { t, ...(b ? { p: [[...b.map(r3), r3(10 * jump(t))]] } : {}), ...(b && t > 8.7 && t < 10.7 ? { f: [[b[0] + 0.03, b[1], 0.06, 0.1, 0.05, 0.02]] } : {}) }; }),
});
// The same clip as every clip is measured: once a second a picture is looked at, and how much one picture differs from the one before.
export const coarse = () => {
  const times = Array.from({ length: LONG * 30 }, (_, i) => i / 30);
  return {
    frames: { frames: Array.from({ length: LONG }, (_, i) => { const t = i + 0.48; const b = walker(t); return { t, moves: [turning(t), 0], grow: 0, people: b ? 1 : 0, faces: 0, human_boxes: b ? [b.map(r3)] : [], face_boxes: [], aesthetics: 0.3, quality: { luma_mean: 120, sharpness: 900 } }; }) },
    change: { times: times.map(r3), values: times.map((t, i) => (i ? r3(0.4 + turning(t) * 12 + 5 * jump(t)) : null)) },
  };
};
export const sounds = () => ({
  // A value is that of the 400 ms that end where it stands.
  loud: { t0: 0.4, step: 0.05, unit: 'LUFS', values: Array.from({ length: (LONG - 0.4) * 20 }, (_, i) => { const t = 0.4 + i * 0.05; return t >= 7.5 && t < 8.1 ? -14 - (t - 7.5) * 12 : t > 9.05 && t < 10.7 ? -28 : -45; }) },
  sound: { windows: Array.from({ length: LONG * 2 - 1 }, (_, i) => ({ t: i / 2, d: 1, top: i / 2 > 6.6 && i / 2 < 8 ? [['thump_thud', 0.8]] : [['silence', 0.9]] })) },
});
export const measured = ({ fine = true } = {}) => ({ ...coarse(), ...sounds(), ...(fine ? { follow: follow() } : {}) });
// The clip in a store of its own, with all that is measured of it: { store, id, put }. `file` where there is a movie behind it.
export function inStore(name, { fine = true, file = '/made/one.mp4', dir = tmpDir(name) } = {}) {
  const store = openStore(path.join(dir, 'cut0.db')); const id = `a${'1'.repeat(16)}`;
  store.createProject(DAEMON, { id: 'film', title: 'Film' });
  store.recordAsset(extractorActor('test', 'made', '1'), 'film', { id, path: file, reference: false, type: 'video', probe: { type: 'video', duration: LONG, duration_exact: String(LONG), rate: '30', width: 1920, height: 1080, sound: { rate: 48000, channels: 2 } } });
  const put = (what, value, more = {}) => store.observe(store.startRun(extractorActor(what, 'made', '1'), 'film', { asset: id }), [{ name: what, about: { asset: id, ...more }, value }]);
  const [c, s] = [coarse(), sounds()]; put('vision.frames', c.frames); put('motion.ydif', c.change); put('loudness.momentary', s.loud); put('sound.windows', s.sound); if (fine) put('clip.follow', follow());
  put('speech.text', { text: LINE.text, words: LINE.words }, { in: String(LINE.in_s), out: String(LINE.out_s) });
  return { store, id, put };
}
export const AGENT = Object.freeze({ owner: false, seen: (_p, k) => k === 'D', speechSeen: () => false, shown: () => true });
