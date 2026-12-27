// A made-up cut whose story is known, laid down in a running cut0 as if its clips had been measured: six parts, 120
// shots, two songs, one long stretch where nothing new comes, one early high place and one later that is higher. The
// lists, the numbers and the sound of its movie are made here; nothing is filmed.
import fs from 'node:fs';
import path from 'node:path';
import { seeded } from '../src/film-shape.mjs';
import { DAEMON, extractorActor } from '../src/store.mjs';
import { EDIT_TABLE_COLUMNS } from '../src/edit-table.mjs';
import { partFileName } from '../src/kit/init.mjs';
import { saveProjectFormat } from '../src/work-folders/project-format.mjs';

export const FPS = 25;
export const PROJECT = 'long-way';
const id = (k) => `a${(0x5e7000000000 + k).toString(16).padStart(16, '0')}`;
const CARD = id(950);
export const SONGS = { harbour: id(900), lamps: id(901) };
const WORDS = ['field', 'fence', 'bridge', 'boat', 'canoe', 'bicycle', 'lantern', 'market', 'bakery', 'train', 'ladder', 'kite', 'piano', 'horse', 'umbrella', 'statue', 'windmill', 'fountain'];

// Each part: how strong it is at its start and its end (0 to 1), how many shots, how many places they are shot at, and what
// it is for. The fourth is the weak one: one place, one clip after another of it, shots of one length, nobody in it.
export const PARTS = [
  { name: 'The hills', from: 0.05, to: 0.15, shots: 13, places: 4 },
  { name: 'The path', from: 0.2, to: 0.6, shots: 20, places: 6 },
  { name: 'The market', from: 0.65, to: 0.6, shots: 20, places: 6 },
  { name: 'The plain', from: 0.1, to: 0.1, shots: 12, places: 1 },
  { name: 'The coast', from: 0.25, to: 1, shots: 42, places: 10 },
  { name: 'Night', from: 0.15, to: 0.05, shots: 13, places: 4 },
];
// Its shots: [{ part, clip, long_s, strong, place, word, someone, src_in }], and where each part and shot starts in seconds.
export function shotsOf(seed = 3) {
  const random = seeded(seed);
  const normal = () => Math.sqrt(-2 * Math.log(1 - random())) * Math.cos(2 * Math.PI * random());
  const shots = [];
  let place = 0; let at = 0;
  for (const p of PARTS) {
    for (let k = 0; k < p.shots; k++) {
      const strong = p.from + ((p.to - p.from) * k) / Math.max(1, p.shots - 1);
      const long_s = Math.max(12, Math.round(FPS * 5.2 * 2 ** (-1.9 * strong) * Math.exp((p.places === 1 ? 0.12 : 0.25) * normal()))) / FPS;
      const spot = place + Math.floor((k * p.places) / p.shots);
      shots.push({ index: shots.length + 1, part: p.name, clip: id(shots.length + 1), long_s, at_s: at, strong, place: spot, word: WORDS[spot % WORDS.length], someone: p.places > 1 && k % 3 !== 1, src_in: 2 });
      at = Math.round((at + long_s) * FPS) / FPS;
    }
    place += p.places;
  }
  return shots;
}
export const partStarts = (shots) => PARTS.map((p) => shots.find((s) => s.part === p.name).at_s);

// The movie of it as far as it is heard: a tone as loud as the film is strong, in a file of its own format.
function soundFile(file, shots, duration_s) {
  const rate = 8000;
  const n = Math.round(duration_s * rate);
  const pcm = Buffer.alloc(44 + n * 2);
  pcm.write('RIFF', 0); pcm.writeUInt32LE(36 + n * 2, 4); pcm.write('WAVEfmt ', 8); pcm.writeUInt32LE(16, 16); pcm.writeUInt16LE(1, 20); pcm.writeUInt16LE(1, 22);
  pcm.writeUInt32LE(rate, 24); pcm.writeUInt32LE(rate * 2, 28); pcm.writeUInt16LE(2, 32); pcm.writeUInt16LE(16, 34); pcm.write('data', 36); pcm.writeUInt32LE(n * 2, 40);
  let k = 0;
  for (let i = 0; i < n; i++) {
    const t = i / rate;
    while (k < shots.length - 1 && t >= shots[k + 1].at_s) k++;
    const db = -32 + 16 * shots[k].strong;
    pcm.writeInt16LE(Math.round(32767 * 10 ** (db / 20) * Math.sin(2 * Math.PI * 440 * t)), 44 + i * 2);
  }
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, pcm);
}

// Lays it down in a store: its clips with what was measured of them, and its folder. Returns { root, shots, send }.
// spare_s: how much longer each clip is than what plays of it.
export function lay(store, dir, { seed = 3, spare_s = 4 } = {}) {
  const shots = shotsOf(seed);
  const duration_s = shots.at(-1).at_s + shots.at(-1).long_s;
  const root = path.join(dir, 'long way');
  fs.mkdirSync(path.join(root, 'film'), { recursive: true });
  store.createProject(DAEMON, { id: PROJECT, title: 'The long way' });
  const probe = extractorActor('probe', 'ffprobe', 'test');
  const random = seeded(seed + 1);
  const observe = (asset, name, value, more = {}) => store.observe(store.startRun(extractorActor('made', 'made up', 'test'), PROJECT, { asset }), [{ name, about: { asset, ...more }, value }]);
  for (const s of shots) {
    const long = s.long_s + spare_s;
    store.recordAsset(probe, PROJECT, { id: s.clip, path: path.join(root, 'clips', `C${String(s.index).padStart(4, '0')}.MOV`), type: 'video', probe: { duration: long, width: 1920, height: 1080, fps: FPS, rate: String(FPS), audio: 'aac' } });
    observe(s.clip, 'vision.frames', { frames: Array.from({ length: Math.ceil(long) }, (_, t) => ({ t, labels: [['outdoor', 0.9], [s.word, 0.85]], people: s.someone ? 1 : 0, faces: 0 })) });
    const times = Array.from({ length: Math.floor(long * FPS) }, (_, k) => Math.round((k * 1000) / FPS) / 1000);
    observe(s.clip, 'motion.ydif', { times, values: times.map(() => Math.round(200 * 2 ** (2 * s.strong) * (0.7 + 0.6 * random())) / 100) });
    observe(s.clip, 'meta.place', { lat: 45 + s.place * 0.1, lon: 7 });
  }
  // A drawn map, which cut0 has looked at as at any picture.
  store.recordAsset(probe, PROJECT, { id: CARD, path: path.join(root, 'cards', 'map.png'), type: 'image', probe: { width: 1920, height: 1080 } });
  observe(CARD, 'vision.frames', { frames: [{ t: 0, labels: [['outdoor', 0.9], ['field', 0.85]], people: 0, faces: 0 }] });
  const starts = partStarts(shots);
  // The first song is heard to the end of the market, quiet for its first minute; the second from the coast on, and it is at its biggest where the coast is.
  const songs = [{ asset: SONGS.harbour, file: 'slow-harbour.m4a', parts: ['The hills', 'The path', 'The market'] }, { asset: SONGS.lamps, file: 'lamps.m4a', parts: ['The coast', 'Night'] }];
  const until = (name) => { const i = PARTS.findIndex((p) => p.name === name); return starts[i + 1] ?? duration_s; };
  for (const s of songs) {
    const from = starts[PARTS.findIndex((p) => p.name === s.parts[0])];
    const long = until(s.parts.at(-1)) - from;
    store.recordAsset(probe, PROJECT, { id: s.asset, path: path.join(root, 'music', s.file), type: 'audio', probe: { duration: long + 5, audio: 'aac' } });
    const cut = s.asset === SONGS.lamps ? [0, (starts[4] + (starts[5] - starts[4]) * 0.75) - from, starts[5] - from, long + 5] : [0, starts[1] - from, long + 5];
    const run = store.startRun(extractorActor('music', 'made up', 'test'), PROJECT, { asset: s.asset });
    store.observe(run, [
      { name: 'music.beats', about: { asset: s.asset }, value: { beats: [0, 1, 2], downbeats: [0] } },
      ...cut.slice(1).map((to, i) => ({ name: 'music.section', about: { asset: s.asset, in: cut[i], out: to }, value: { n: i + 1, level_db: s.asset === SONGS.lamps ? [-14, -6, -18][i] : [-20, -10][i] } })),
    ]);
  }
  saveProjectFormat(store, DAEMON, PROJECT, { project_root: root, manifest: { path: 'film/FILM.tsv' }, parts_dir: 'film', sent_dir: 'film/sent', last_sent_file: 'film/LAST-SENT.txt', previews_dir: 'renders', fps: String(FPS), duration_basis: 'frames' });
  // A cut as it was sent; note: what the kit writes beside it (SENT.json); but: shots by number that are left out.
  // credits: two minutes of them at the end, of which the list says 'nothing', in 'words', or as a 'movie' that is not in
  // cut0. card: eight seconds in the middle of the plain, a drawn 'picture' or 'nothing' in the list.
  function send(name, { note = null, but = [], sound = true, credits = null, card = null } = {}) {
    const into = path.join(root, 'film/sent', name);
    fs.mkdirSync(into, { recursive: true });
    let starts = 0;
    const out = {};
    const list = [];
    const played = [];
    for (const p of PARTS) {
      const own = shots.filter((s) => s.part === p.name && !but.includes(s.index));
      let at = 0;
      const row = (cells) => EDIT_TABLE_COLUMNS.map((c) => cells[c] ?? '').join('\t');
      const rows = own.flatMap((s, i) => {
        const frames = Math.round(s.long_s * FPS);
        const before = [];
        if (card && p.places === 1 && i === Math.floor(own.length / 2)) {
          if (card === 'picture') before.push(row({ kind: 'pic', row: 'C1', media: CARD, file: 'cards/map.png', src_in: 0, src_out: 8, rec_in: at, rec_out: at + 8 * FPS, lane: 0, speed: 100 }));
          out.card = [(starts + at) / FPS, (starts + at) / FPS + 8];
          at += 8 * FPS;
        }
        played.push({ ...s, at_s: (starts + at) / FPS });
        const r = row({ kind: 'pic', row: `V${i + 1}`, media: s.clip, file: `clips/C${String(s.index).padStart(4, '0')}.MOV`, src_in: s.src_in, src_out: s.src_in + s.long_s, rec_in: at, rec_out: at + frames, lane: 0, level_db: 'mute', speed: 100, trans_out: 'cut', role: 'video' });
        at += frames;
        return [...before, r];
      });
      const song = songs.find((x) => x.parts.includes(p.name));
      if (song && at) {
        const from = shots.find((s) => s.part === song.parts[0]).at_s;
        const src = starts / FPS - from;
        rows.push(row({ kind: 'snd', row: 'A1', media: song.asset, file: `music/${song.file}`, src_in: src, src_out: src + at / FPS, rec_in: 0, rec_out: at, lane: -1, role: 'music' }));
      }
      if (credits && p === PARTS.at(-1)) {
        const long = 120 * FPS;
        if (credits === 'words') for (let k = 0; k < 24; k++) rows.push(row({ kind: 'title', row: `T${k + 1}`, media: 'names', rec_in: at + (k * long) / 24, rec_out: at + ((k + 1) * long) / 24, lane: 0 }));
        if (credits === 'movie') rows.push(row({ kind: 'pic', row: 'V99', media: 'credits', file: 'made/credits.mov', src_in: 0, src_out: 120, rec_in: at, rec_out: at + long, lane: 0, speed: 100 }));
        out.credits = [(starts + at) / FPS, (starts + at) / FPS + 120];
        at += long;
      }
      fs.writeFileSync(path.join(into, partFileName(p.name)), `${[EDIT_TABLE_COLUMNS.join('\t'), ...rows].join('\n')}\n`);
      list.push([p.name, '', at, starts].join('\t'));
      starts += at;
    }
    fs.writeFileSync(path.join(root, 'film/FILM.tsv'), `part\tfile\tframes\tstarts\n${list.join('\n')}\n`);
    // Credits are in no list but in how long their part is, which the kit writes down.
    const parts = credits ? { parts: list.map((l) => l.split('\t')).map(([n, , frames, at]) => ({ name: n, frames: Number(frames), starts: Number(at) })) } : null;
    if (note || parts) fs.writeFileSync(path.join(into, 'SENT.json'), JSON.stringify({ name, date: new Date().toISOString(), ...parts, ...note }));
    if (sound) soundFile(path.join(root, 'renders', `${name}.mp4`), played, starts / FPS);
    fs.writeFileSync(path.join(root, 'film/LAST-SENT.txt'), `renders/${name}.mp4\n`);
    return { ...out, duration_s: starts / FPS, shots: played };
  }
  return { root, shots, duration_s, starts, send };
}
