// A made-up film for the test of `cut0 kit footage`: two days in a harbour, filmed with two cameras, and one song. Every
// clip is there for one thing that the page has to say, or must not. The files are plain colours of a few seconds; what
// is known of them is written down as the analysis writes it. Nothing here is a test.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { runKit } from './kit-film.mjs';
import { tempDir } from './temp-folder.mjs';
import { DAEMON, extractorActor, openStore } from '../src/store.mjs';

export const P = 'harbour';
export const idOf = (n) => `a${String(n).padStart(16, '0')}`;
const range = (n, fn) => Array.from({ length: n }, (_, i) => fn(i));
const PHONE = { make: 'Apple', model: 'iPhone 17 Pro' }; const POCKET = { make: 'DJI', model: 'Osmo Pocket 3' };
const STILL = [0.002, 0.001]; const LEFT = [-0.2, 0.01];
// A picture a second, each with what is seen in it, how many people, and how it moved since the one before.
const looks = (s, labels, { people = () => 0, moves = () => STILL } = {}) => range(s, (i) => ({ t: i + 0.5, labels: labels.map((l) => [l, 0.9]), people: people(i), faces: 0, moves: moves(i), grow: 0 }));
const sounds = (s, what) => range(s, (i) => ({ t: i, d: 1, speech: 0, top: what(i).map((w) => [w, 0.8]) }));

export const CLIPS = {
  jetty: { n: 1, at: '2026-07-04T07:12:00-04:00', camera: PHONE, look: looks(6, ['boat', 'dock', 'outdoor'], { people: (i) => (i < 3 ? 2 : 0), moves: (i) => (i < 3 ? STILL : LEFT) }), told: 'A boat leaves the jetty.', loud: [-21.3, -3.1], heard: sounds(6, (i) => (i < 2 ? ['water', 'laughter'] : ['water'])) },
  far: { n: 2, file: 'pocket/far.mp4', at: '2026-07-04T07:12:02-04:00', camera: POCKET, look: looks(6, ['boat', 'water_body']), loud: [-24, -6] },
  bang: { n: 3, at: '2026-07-04T09:30:00-04:00', camera: PHONE, look: looks(6, ['fireworks']), loud: [-9.1, 0.4] },
  talk: { n: 4, at: '2026-07-04T10:05:00-04:00', camera: PHONE, size: '180x320', look: looks(6, ['kitchen'], { people: () => 1 }), loud: [-26, -7.2], says: [[1.2, 2.4, 'Look at that bird.'], [2.8, 4, 'It took my bread.']] },
  small: { n: 5, size: '160x90', at: '2026-07-04T07:12:00-04:00', camera: PHONE, copy: 1, loud: [-21.3, -3.1] },
  cut: { n: 6, at: '2026-07-05T08:00:00-04:00', camera: PHONE, look: looks(6, ['street']), loud: [-41.2, -20], shots: [2, 4.1], marks: true },
  held: { n: 7, at: '2026-07-05T09:00:00-04:00', camera: PHONE, look: looks(6, ['secret_garden']), loud: [-20, -4], says: [[1, 2, 'Nobody may hear this.']] },
  // Seconds 2 to 4 of it are held back: what is seen, written and cut there is only there.
  partly: { n: 8, at: '2026-07-05T09:40:00-04:00', camera: PHONE, shots: [3], sign: 'Behind the shutter', look: looks(6, ['lighthouse'], { people: (i) => (i >= 2 && i < 4 ? 1 : 0) }).map((f) => (f.t > 2 && f.t < 4 ? { ...f, labels: [...f.labels, ['vault', 0.95]] } : f)), loud: [-20, -4], says: [[2.5, 3.5, 'This part is private.'], [4.6, 5.6, 'This part is not.']] },
  asks: { n: 9, at: '2026-07-05T11:20:00-04:00', camera: PHONE, look: looks(6, ['market']), loud: [-22, -5], says: [[3, 4.5, 'Do not put this in the video, okay?']] },
  loose: { n: 10, look: looks(6, ['rope']), silent: true },
};
export const SONG = { n: 20, seconds: 48 };
const fileOf = (name) => CLIPS[name].file ?? `${name}.mp4`;

// share: the settings the owner turned on; more: something else to write down. Gives { dir, data, sheets, page(...args), json(...args) }.
export function harbourFilm({ share = [], more = null } = {}) {
  const root = fs.realpathSync(tempDir('cut0-footage-')); const dir = path.join(root, 'Footage'); const data = path.join(root, 'data');
  fs.mkdirSync(path.join(dir, 'pocket'), { recursive: true }); fs.mkdirSync(data);
  const colours = ['red', 'orange', 'yellow', 'green', 'red', 'cyan', 'blue', 'purple', 'pink', 'gray'];
  // What is held back of the one that is held in part is white, and nothing else is.
  for (const [name, c] of Object.entries(CLIPS)) execFileSync('ffmpeg', ['-nostdin', '-v', 'error', '-y', '-f', 'lavfi', '-i', `color=c=${colours[c.n - 1]}:s=${c.size ?? '320x180'}:r=24:d=6${name === 'partly' ? ',drawbox=color=white:t=fill:enable=between(t\\,2\\,3.99)' : ''}`, '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', path.join(dir, fileOf(name))]);
  fs.writeFileSync(path.join(dir, 'song.wav'), 'made up');
  const store = openStore(path.join(data, 'cut0.db'));
  try {
    store.createProject(DAEMON, { id: P, title: 'Harbour' });
    const note = (tool, asset, items) => store.observe(store.startRun(extractorActor(tool, 'made', 'test'), P, { asset }), items.map((x) => ({ about: { asset }, ...x })));
    for (const [name, c] of Object.entries(CLIPS)) {
      const [width, height] = (c.size ?? '320x180').split('x').map(Number); const id = idOf(c.n);
      store.recordAsset(extractorActor('probe', 'made', 'test'), P, { id, path: path.join(dir, fileOf(name)), type: 'video', probe: { duration: 6, width, height, rate: '24', fps: 24, ...(c.silent ? { plan: { hasAudio: false } } : { audio: 'aac' }) } });
      note('meta', id, [...(c.camera ? [{ name: 'meta.camera', value: c.camera }] : []), ...(c.at ? [{ name: 'meta.taken', value: { time: c.at, day: c.at.slice(0, 10) } }] : [])]);
      if (c.look) note('vision', id, [{ name: 'vision.frames', value: { frames: c.look } }, { name: 'vision.people', value: { max: Math.max(...c.look.map((f) => f.people)), frames_with_people: c.look.filter((f) => f.people).length } }]);
      if (c.told) note('vlm', id, [{ name: 'vlm.shot', about: { asset: id, in: '0', out: '3' }, value: { shot_description: c.told, action: '', framing: 'wide', camera_motion: '', place_setting: '', backend: 'local' }, text: c.told }]);
      if (c.loud) note('loudness', id, [{ name: 'loudness.summary', value: { integrated: c.loud[0], lra: 4, true_peak: c.loud[1] } }]);
      if (c.heard) note('sound', id, [{ name: 'sound.windows', value: { windows: c.heard } }]);
      if (c.says) note('speech', id, c.says.map(([a, b, text]) => ({ name: 'speech.text', class: 'P', about: { asset: id, in: String(a), out: String(b) }, value: { text, words: [], clear: { over_db: 20, alike: 1 } } })));
      if (c.shots) note('shots', id, [{ name: 'clip.shots', value: { frames: 144, rate: 24, first_s: 0, end_s: 6, changes: c.shots.map((t) => ({ from: Math.round(t * 24), to: Math.round(t * 24), from_s: t, to_s: t })), flashes: [] } }]);
      if (c.sign) note('marks', id, [{ name: 'clip.marks', value: { every_s: 0.5, looked: [0, 5.9], pictures: [], text: [{ n: 1, kind: 'put on', what: 'a title', box: { x: 0.2, y: 0.4, w: 0.6, h: 0.1 }, in_s: 2.2, out_s: 3.8 }], logos: [] } }, { name: 'clip.words', class: 'P', value: { lines: [{ text: 1, in_s: 2.2, out_s: 3.8, words: c.sign }] } }]);
      if (c.marks) note('marks', id, [{ name: 'clip.marks', value: { every_s: 0.5, looked: [0, 5.9], pictures: [{ kind: 'bars above and below', px: [0, 22, 320, 136], in_s: 0, out_s: 5.9 }], text: [{ n: 1, kind: 'put on', what: 'subtitles', box: { x: 0.2, y: 0.8, w: 0.6, h: 0.1 }, in_s: 2, out_s: 4 }], logos: [] } }, { name: 'clip.words', class: 'P', value: { lines: [{ text: 1, in_s: 2, out_s: 4, words: 'We should have gone home' }] } }]);
    }
    const song = idOf(SONG.n); const bars = range(19, (i) => 0.012 + i * 2.5);
    store.recordAsset(extractorActor('probe', 'made', 'test'), P, { id: song, path: path.join(dir, 'song.wav'), type: 'audio', probe: { duration: SONG.seconds, audio: 'pcm_s16le' } });
    const span = (name, a, b, value) => ({ name, about: { asset: song, in: String(a), out: String(b) }, value });
    note('music', song, [
      { name: 'music.tempo', value: { bpm: 96, confidence: 0.82, meter: 4, curve: [[0, 96]], no_beat: null } }, { name: 'music.beats', value: { beats: range(76, (i) => 0.012 + i * 0.625), downbeats: bars, meter: 4 } },
      span('music.section', 0.012, 10.012, { n: 1, level_db: -28, confidence: 0.9 }), span('music.section', 10.012, 30.012, { n: 2, level_db: -14, confidence: 0.8 }), span('music.section', 30.012, 48, { n: 3, level_db: -20, confidence: 0.3 }),
      span('music.mark', 10.012, 10.6, { kind: 'drop', rise_db: 9.5, confidence: 0.79 }), span('music.mark', 20.012, 20.6, { kind: 'lift', rise_db: 4, confidence: 0.33 }), span('music.mark', 29, 30, { kind: 'stop', depth_db: 30, confidence: 1 }),
      span('music.phrase', 0.012, 10.012, { n: 1, bars: 4, confidence: 0.7 }), span('music.phrase', 10.012, 20.012, { n: 2, bars: 4, confidence: 0.6 }), span('music.phrase', 20.012, 30.012, { n: 3, bars: 4, confidence: 0.2 }),
    ]);
    note('loudness', song, [{ name: 'loudness.summary', value: { integrated: -14.2, lra: 6, true_peak: -0.9 } }, { name: 'loudness.momentary', value: { t0: 0, step: 0.1, unit: 'LUFS', values: range(480, (i) => (i < 100 ? -28 : i < 300 ? -14 : i < 400 ? -20 : -20 - (i - 400) * 0.5)) } }]);
    note('copy', idOf(CLIPS.small.n), [{ name: 'copy.of', value: { of: idOf(CLIPS.small.copy), offset_s: 0, looked: [{ asset: idOf(CLIPS.small.copy), same: true }] } }]);
    store.hold(DAEMON, { asset: idOf(CLIPS.held.n), hold: true, project: P }); store.hold(DAEMON, { asset: idOf(CLIPS.partly.n), hold: [[2, 4]], project: P });
    for (const name of share) store.ownerSetting({ project: P, name, value: true });
    more?.({ store, note, dir });
  } finally { store.close(); }
  const run = (...args) => runKit(['footage', dir, '--project', P, '--data', data, '--keys', path.join(root, 'keys'), ...args]);
  const good = (r) => { if (r.code !== 0) throw new Error(`${r.code}: ${r.err}\n${r.out}`); return r.out; };
  return { dir, data, root, run, page: (...args) => good(run(...args)).trimEnd(), json: (...args) => JSON.parse(good(run('--json', ...args))) };
}
