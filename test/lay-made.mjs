// A made-up film for the tests of `cut0 kit lay`: a boat, somebody who talks of it, and a song whose beats are known. What is
// known of each clip is written down as the analysis writes it; the files themselves are only names, since the lists are laid
// out from what is known. Nothing here is a test.
import fs from 'node:fs';
import path from 'node:path';
import { tempDir } from './temp-folder.mjs';
import { parseEditTableTsv } from '../src/edit-table-parse.mjs';
import { listIn } from '../src/kit/versions.mjs';
import { DAEMON, extractorActor, openStore } from '../src/store.mjs';

export const P = 'regatta'; export const FPS = 25; export const BEAT = 0.625; export const FIRST = 0.012; export const BIG = 30.012;
const range = (n, fn) => Array.from({ length: n }, (_, i) => fn(i));
export const idOf = (n) => `a${String(n).padStart(16, '0')}`;
// The words of a line, evenly over it.
const said = (a, b, text) => { const w = text.split(' '); const d = (b - a) / w.length; return { a, b, text, words: w.map((x, i) => [a + i * d, a + (i + 0.85) * d, x]) }; };
export const LINES = [said(3, 5.4, 'Our mother sailed this boat alone.'), said(9, 11, 'And she always said it.'), said(11.6, 13.6, 'You never turn back.')];
const face = (x, y) => range(24, (i) => ({ t: i * 0.5 + 0.25, faces: 1, people: 1, face_boxes: [{ box: [x, y, 0.16, 0.2] }], human_boxes: [] }));
// n, seconds, size, and what else is known: loud (LUFS all along), says, shots (where it cuts to another shot), frames, hold, bars.
export const CLIPS = {
  boat: { n: 1, seconds: 14, loud: -30 }, sail: { n: 2, seconds: 14, loud: -28 }, sea: { n: 3, seconds: 14 }, rope: { n: 4, seconds: 14 }, gull: { n: 5, seconds: 14 }, deck: { n: 6, seconds: 14 },
  talk: { n: 7, seconds: 20, loud: -26, says: LINES }, two: { n: 8, seconds: 12, shots: [5] }, tall: { n: 9, seconds: 12, size: [1080, 1920], frames: face(0.4, 0.12) }, side: { n: 10, seconds: 12, size: [3840, 1080], frames: face(0.78, 0.4) },
  held: { n: 11, seconds: 12, hold: true }, partly: { n: 12, seconds: 12, hold: [[4, 6]] }, short: { n: 13, seconds: 3 }, bars: { n: 14, seconds: 12, bars: [0, 140, 1920, 800] }, asks: { n: 15, seconds: 12, loud: -24, says: [said(2, 4, 'Please do not put this in the video.')] }, quay: { n: 16, seconds: 12, loud: -25, hold: [[4, 6]], says: [said(1, 3, 'Here is the quay.'), said(4.5, 5.5, 'Nobody may hear this.'), said(7, 9, 'And there they come.')] },
};
export const SONG = { n: 20, seconds: 60 };

// What is known of the film whose files are to lie in this folder.
export function boatIn(store, dir, share = true, bars = true, days = null) {
  const note = (tool, asset, items) => store.observe(store.startRun(extractorActor(tool, 'made', 'test'), P, { asset }), items.map((x) => ({ about: { asset }, ...x })));
  const loud = (id, seconds, at) => note('loudness', id, [{ name: 'loudness.summary', value: { integrated: at(0), lra: 4, true_peak: at(0) + 12 } }, { name: 'loudness.momentary', value: { t0: 0, step: 0.1, unit: 'LUFS', values: range(seconds * 10, (i) => at(i / 10)) } }]);
  for (const [name, c] of Object.entries(CLIPS)) {
    const id = idOf(c.n); const [width, height] = c.size ?? [1920, 1080]; const file = path.join(dir, 'Footage', `${name}.mp4`); fs.writeFileSync(file, name);
    store.recordAsset(extractorActor('probe', 'made', 'test'), P, { id, path: file, type: 'video', probe: { duration: c.seconds, width, height, rate: '25', fps: 25, ...(c.loud ? { audio: 'aac' } : {}) } });
    if (days?.[name]) note('meta', id, [{ name: 'meta.taken', value: { time: days[name], day: days[name].slice(0, 10) } }]);
    note('shots', id, [{ name: 'clip.shots', value: { frames: c.seconds * 25, rate: 25, first_s: 0, end_s: c.seconds, changes: (c.shots ?? []).map((s) => ({ from: s * 25, to: s * 25, from_s: s, to_s: s })), flashes: [] } }]);
    if (c.loud) loud(id, c.seconds, () => c.loud);
    if (c.says) note('speech', id, c.says.map((l) => ({ name: 'speech.text', class: 'P', about: { asset: id, in: String(l.a), out: String(l.b) }, value: { text: l.text, words: l.words } })));
    if (c.frames) note('vision', id, [{ name: 'vision.frames', value: { frames: c.frames } }]);
    if (c.bars) note('marks', id, [{ name: 'clip.marks', value: { every_s: 0.5, looked: [0, c.seconds], pictures: [{ kind: 'bars above and below', px: c.bars, in_s: 0, out_s: c.seconds }], text: [], logos: [] } }]);
    if (c.hold) store.hold(DAEMON, { asset: id, hold: c.hold, project: P });
  }
  const song = idOf(SONG.n); const file = path.join(dir, 'Footage', 'Blue Water.wav'); fs.writeFileSync(file, 'song'); const span = (name, a, b, value) => ({ name, about: { asset: song, in: String(a), out: String(b) }, value });
  store.recordAsset(extractorActor('probe', 'made', 'test'), P, { id: song, path: file, type: 'audio', probe: { duration: SONG.seconds, audio: 'pcm_s16le' } });
  note('music', song, [
    { name: 'music.tempo', value: { bpm: 60 / BEAT, confidence: 0.9, meter: 4, curve: [[0, 60 / BEAT]], no_beat: null } }, { name: 'music.beats', value: { beats: range(95, (i) => FIRST + i * BEAT), downbeats: bars ? range(24, (i) => FIRST + i * 4 * BEAT) : [], meter: 4 } },
    span('music.section', FIRST, 20.012, { n: 1, level_db: -24, confidence: 0.9 }), span('music.section', 20.012, BIG, { n: 2, level_db: -20, confidence: 0.9 }), span('music.section', BIG, 50.012, { n: 3, level_db: -12, confidence: 0.9 }), span('music.section', 50.012, 60, { n: 4, level_db: -24, confidence: 0.6 }),
    span('music.mark', BIG, BIG + 0.6, { kind: 'drop', rise_db: 8, confidence: 0.9 }), span('music.mark', 24, 25.012, { kind: 'stop', depth_db: 30, confidence: 1 }),
  ]);
  loud(song, SONG.seconds, (s) => (s < BIG ? -18 : s < 50 ? -12 : s < 58 ? -18 : -90));
  if (share) for (const name of ['share.speech', 'share.private']) store.ownerSetting({ project: P, name, value: true });
}

// A second song for a film with two: other beats, another place where it gets big.
export const NIGHT = { n: 21, seconds: 60, beat: 0.75, first: 0.2, big: 36.2 };
export function nightSong(store, dir) {
  const id = idOf(NIGHT.n); const file = path.join(dir, 'Footage', 'Night Song.wav'); fs.writeFileSync(file, 'night'); store.recordAsset(extractorActor('probe', 'made', 'test'), P, { id, path: file, type: 'audio', probe: { duration: NIGHT.seconds, audio: 'pcm_s16le' } });
  const note = (tool, items) => store.observe(store.startRun(extractorActor(tool, 'made', 'test'), P, { asset: id }), items.map((x) => ({ about: { asset: id }, ...x }))); const span = (n, a, b, level_db) => ({ name: 'music.section', about: { asset: id, in: String(a), out: String(b) }, value: { n, level_db, confidence: 0.9 } }); const { beat, first, big, seconds } = NIGHT;
  note('music', [{ name: 'music.tempo', value: { bpm: 60 / beat, confidence: 0.9, meter: 4, curve: [[0, 60 / beat]], no_beat: null } }, { name: 'music.beats', value: { beats: range(79, (i) => first + i * beat), downbeats: range(20, (i) => first + i * 4 * beat), meter: 4 } }, span(1, first, big, -22), span(2, big, seconds, -12),
    { name: 'music.mark', about: { asset: id, in: String(big), out: String(big + 0.6) }, value: { kind: 'drop', rise_db: 9, confidence: 0.9 } }]);
  note('loudness', [{ name: 'loudness.summary', value: { integrated: -14, lra: 5, true_peak: -2 } }, { name: 'loudness.momentary', value: { t0: 0, step: 0.1, unit: 'LUFS', values: range(seconds * 10, (i) => (i / 10 < big ? -19 : -11)) } }]);
}

// days: when clips were taken, by their names; share: whether what people say is shared; bars: whether it was heard which beats of the song begin one. Gives { root, dir, data, store, lists(), part(name), ... }; store is open until the test is over.
export function boatFilm(t, { share = true, bars = true, days = null } = {}) {
  const root = fs.realpathSync(tempDir('cut0-lay-')); const dir = path.join(root, 'Boat'); const data = path.join(root, 'data'); fs.mkdirSync(path.join(dir, 'Footage'), { recursive: true }); fs.mkdirSync(data);
  const store = openStore(path.join(data, 'cut0.db')); t.after(() => store.close()); store.createProject(DAEMON, { id: P, title: 'Boat' }); boatIn(store, dir, share, bars, days);
  const file_ = (name) => listIn(path.join(dir, 'film', 'v1'), name); const text = (name) => fs.readFileSync(file_(name), 'utf8');
  const rows = (name) => parseEditTableTsv(text(name)).rows.map(({ line_no: _, part: __, asset: ___, ...r }) => r);
  return { root, dir, data, store, fileOf: file_, text, rows, pics: (name) => rows(name).filter((r) => r.kind !== 'snd'), sounds: (name) => rows(name).filter((r) => r.kind === 'snd') };
}
