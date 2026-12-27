// A made-up film to show techniques in: clips with pictures that move and sounds of their own, a cut of it that was sent
// with its lists and its movie, and the version of each part an agent made, with its reasons. Everything is made up.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { madeFilm, P } from './loop-made.mjs';
import { DAEMON, extractorActor } from '../src/store.mjs';
import { EDIT_TABLE_COLUMNS } from '../src/edit-table.mjs';
import { partFileName } from '../src/kit/init.mjs';
import { partSound, renderPartFromTsv } from '../src/kit/render-part.mjs';
import { saveProjectFormat } from '../src/work-folders/project-format.mjs';

export { P };
export const FPS = 25;
export const TONES = Object.freeze({ boat: 330, gull: 550, net: 770, rope: 990, lamp: 1210, song: 220 });
// Not named as the clips every made-up film has (loop-made.mjs): two of one name are nobody's.
const nameOf = (n) => (n === 'song' ? 'song.m4a' : `${n}-a.mov`);
const ff = (...args) => execFileSync('ffmpeg', ['-nostdin', '-hide_banner', '-loglevel', 'error', '-y', ...args]);

// clips: a file for a name, where it should be another than a made one, with `lasts` in seconds.
export async function craftFilm(name, { parts = ['Morning', 'Evening'], clips = {}, lasts = 20, size = '640x360', ...opts } = {}) {
  const f = await madeFilm(name, { parts, ...opts });
  const { store } = f.d;
  const root = path.join(f.root, 'made');
  for (const d of ['film', 'footage', 'renders']) fs.mkdirSync(path.join(root, d), { recursive: true });
  store.addFolder(DAEMON, P, { path: path.join(root, 'footage') });
  const ids = {};
  function add(n, from = {}) {
    const audio = n === 'song';
    const file = path.join(root, 'footage', nameOf(n));
    const long = from.lasts ?? lasts;
    if (from.file) fs.copyFileSync(from.file, file);
    else if (audio) ff('-f', 'lavfi', '-i', `sine=f=${TONES.song}:r=48000:d=${long * 3}`, '-af', 'volume=-14dB', '-c:a', 'aac', file);
    else ff('-f', 'lavfi', '-i', `testsrc2=s=${size}:r=${FPS}:d=${long},hue=h=${TONES[n] ?? 100}`, '-f', 'lavfi', '-i', `sine=f=${TONES[n] ?? 440}:r=48000:d=${long}`, '-ac', '2', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'pcm_s16le', file);
    const id = `a${String(7800 + Object.keys(ids).length).padStart(16, '0')}`;
    const [width, height] = size.split('x').map(Number);
    store.recordAsset(extractorActor('probe', 'ffprobe', 'test'), P, { id, path: file, type: audio ? 'audio' : 'video', probe: { duration: audio ? long * 3 : long, ...(audio ? {} : { width, height, fps: FPS, rate: String(FPS) }), audio: 'aac', sound: { codec: 'aac', channels: 2, rate: 48000, stream: 0 }, ...from.probe } });
    ids[n] = id;
    return id;
  }
  for (const n of [...Object.keys(TONES), ...Object.keys(clips).filter((x) => !(x in TONES))]) add(n, clips[n]);
  saveProjectFormat(store, DAEMON, P, { project_root: root, manifest: { path: 'film/FILM.tsv' }, parts_dir: 'film', sent_dir: 'film/sent', last_sent_file: 'film/LAST-SENT.txt', previews_dir: 'renders', fps: String(FPS) });
  const fileOf = (n) => `footage/${nameOf(n)}`;

  // A cut as it was sent, and the version of each part it was cut from. parts: { name: { shots: [[clip, in, out, more]], more: [rows] } }.
  // more of a shot: file, by its whole path, where it is no clip of the film; why; sound: [from, to] in the clip, else it is heard with its picture; silent; speed; scale; trans. The song
  // lies under all of it. movie: whether it is made, which takes a moment.
  async function send(cut, plan, { movie = true, song = 'song', version = 'v1' } = {}) {
    const dir = path.join(root, 'film/sent', cut);
    fs.mkdirSync(dir, { recursive: true });
    const line = (cells) => EDIT_TABLE_COLUMNS.map((c) => cells[c] ?? '').join('\t');
    const [whole, film] = [[], []];
    let starts = 0;
    for (const [part, { shots, more = [] }] of Object.entries(plan)) {
      let at = 0;
      const rows = [];
      const said = [];
      for (const [i, [n, from, to, x = {}]] of shots.entries()) {
        const len = Math.round(((to - from) / ((x.speed ?? 100) / 100)) * FPS);
        const [media, file] = x.file ? [path.basename(x.file), x.file] : [nameOf(n), fileOf(n)];
        rows.push({ kind: 'pic', row: `V${i + 1}`, media, file, src_in: from, src_out: to, rec_in: at, rec_out: at + len, lane: 0, level_db: -96, speed: x.speed ?? 100, scale: x.scale ?? 100, trans_out: x.trans ?? 'cut', role: 'video' });
        const [a, b] = x.sound ?? [from, to];
        if (!x.silent) rows.push({ kind: 'snd', row: `A${i + 1}`, media, file, src_in: a, src_out: b, rec_in: at + Math.round((a - from) * FPS), rec_out: at + Math.round((a - from) * FPS) + Math.round((b - a) * FPS), lane: -1 - (i % 2), level_db: x.level ?? -6, role: 'dialogue' });
        said.push({ num: String(i + 1), rec: [at, at + len], media, in: from, out: to, what: `${n} what`, ...(x.why === undefined ? { why: `${n} is here because of its light.` } : x.why ? { why: x.why } : {}),
          ...(x.silent ? {} : { sound_in: a, sound_out: b }), ...(x.speed ? { speed: x.speed } : {}), ...(x.scale ? { scale: x.scale } : {}), ...(x.trans ? { trans_out: x.trans } : {}) });
        at += len;
      }
      rows.push(...more);
      if (song) rows.push({ kind: 'snd', row: 'A9', media: 'song.m4a', file: fileOf(song), src_in: starts / FPS, src_out: (starts + at) / FPS, rec_in: 0, rec_out: at, lane: -3, level_db: -10, role: 'music' });
      fs.writeFileSync(path.join(dir, partFileName(part)), `${[EDIT_TABLE_COLUMNS.join('\t'), ...rows.map(line)].join('\n')}\n`);
      whole.push(...rows.map((r) => ({ ...r, rec_in: r.rec_in + starts, rec_out: r.rec_out + starts })));
      film.push([part, '', at, starts].join('\t'));
      starts += at;
      await f.save(`${part.toLowerCase()}-${version}`, said);
    }
    fs.writeFileSync(path.join(root, 'film/FILM.tsv'), `part\tfile\tframes\tstarts\n${film.join('\n')}\n`);
    fs.writeFileSync(path.join(root, 'film/LAST-SENT.txt'), cut);
    if (movie) {
      const list = path.join(f.root, 'whole.tsv');
      const raw = path.join(f.root, 'whole.mp4');
      fs.writeFileSync(list, `${[EDIT_TABLE_COLUMNS.join('\t'), ...whole.map(line)].join('\n')}\n`);
      const [width, height] = size.split('x').map(Number);
      await renderPartFromTsv(list, raw, { rootDir: root, fps: FPS, width, height, crf: 20 });
      ff('-i', raw, '-i', partSound(raw), '-map', '0:v:0', '-map', '1:a:0', '-c:v', 'copy', '-c:a', 'aac', '-movflags', '+faststart', path.join(root, 'renders', `${cut}.mp4`));
    }
  }
  const observe = (step, n, list) => store.observe(store.startRun(extractorActor(step, 'made up', 'test'), P, { asset: ids[n] }), list.map((o) => ({ about: { asset: ids[n], ...(o.at ? { in: o.at[0], out: o.at[1] } : {}) }, name: o.name, value: o.value })));
  return {
    ...f, root, ids, add, send, observe,
    // How the camera moves in a clip, by its second; how loud it is, by its second (LUFS); and what is said in it.
    moves: (n, at, grow = () => 0) => observe('vision', n, [{ name: 'vision.frames', value: { frames: Array.from({ length: lasts }, (_, i) => ({ t: i + 0.5, moves: at(i), grow: grow(i), change: 0.1 })) } }]),
    loud: (n, at) => observe('loudness', n, [{ name: 'loudness.momentary', value: { t0: 0.4, step: 0.1, values: Array.from({ length: (n === 'song' ? 3 : 1) * lasts * 10 }, (_, i) => at((i + 4) / 10)) } }]),
    says: (n, from, to, text) => observe('speech', n, [{ name: 'speech.text', at: [from, to], value: { text, words: text.split(' ').map((w, i, all) => [from + (i * (to - from)) / all.length, from + ((i + 1) * (to - from)) / all.length, w]) } }]),
  };
}
