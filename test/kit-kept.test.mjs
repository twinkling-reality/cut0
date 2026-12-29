// What `cut0 kit` has made is not made again: a change of loudness makes only the sound, a change of one shot that shot,
// and a cut that was looked at before it is sent is sent as it is. And what it makes begins at 0, at a whole rate, with
// the sound as long as the pictures.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { tmpDir } from './helpers.mjs';
import { change, kitFilmFolder, light } from './kit-film.mjs';
import { buildKitPreview, measureAudioStats } from '../src/kit/preview.mjs';
import { buildKitExport } from '../src/kit/export.mjs';
import { tryPart } from '../src/kit/try.mjs';
import { layNext } from '../src/kit/next.mjs';
import { madeIn } from '../src/kit/made.mjs';

const log = path.join(tmpDir('kit-kept'), 'started');
const old = process.env.PATH;
before(() => {
  const real = execFileSync('/usr/bin/which', ['ffmpeg'], { encoding: 'utf8' }).trim();
  const bin = tmpDir('kit-kept-bin');
  fs.writeFileSync(path.join(bin, 'ffmpeg'), `#!/bin/zsh -f\nprint -r -- "$*" >> ${JSON.stringify(log)}\nexec ${JSON.stringify(real)} "$@"\n`, { mode: 0o755 });
  process.env.PATH = `${bin}:${old}`;
});
after(() => { process.env.PATH = old; });
// The programs started since the last look: those that made pictures, and those that wrote any movie.
const made = () => { const all = fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n') : []; fs.rmSync(log, { force: true }); return { pictures: all.filter((l) => /-c:v (h264_videotoolbox|libx264|prores_ks)/.test(l)), movies: all.filter((l) => /\.(mp4|mov)$/.test(l)) }; };
const under = (at, f) => path.join(at, 'film/v1', f);
const quieter = (rows) => rows.map((r) => (r.kind === 'snd' ? { ...r, level_db: -12 } : r));
const facts = (file) => {
  const p = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'stream=codec_type,codec_name,start_time,duration,avg_frame_rate,nb_frames', '-of', 'json', file], { encoding: 'utf8' })).streams;
  const [v, a] = ['video', 'audio'].map((t) => p.find((s) => s.codec_type === t));
  return { codec: v.codec_name, starts: [Number(v.start_time), Number(a.start_time)], rate: v.avg_frame_rate, frames: Number(v.nb_frames), long: [Number(v.duration), Number(a.duration)] };
};

test('a change of loudness makes no picture again, and a cut that was looked at is sent as it is', async () => {
  const at = kitFilmFolder();
  made();
  const one = await buildKitPreview(at, { name: 'one' });
  const shots = made().pictures;
  assert.equal(shots.length, 7, 'six shots, and the copy for a phone');

  change(under(at, 'ENDING.tsv'), quieter);
  const two = await buildKitPreview(at, { name: 'two' });
  assert.deepEqual(made().pictures, [], 'only the sound is another');
  assert.deepEqual(light(two.preview.path), light(one.preview.path));
  const [was, now] = await Promise.all(['one', 'two'].map((n) => measureAudioStats(path.join(at, 'renders', `${n}.mp4`))));
  assert.ok(was.mean_volume_db - now.mean_volume_db > 0.8, `quieter: ${was.mean_volume_db} and ${now.mean_volume_db}`);
  const heard = (f, from) => Number(/mean_volume: (-?[\d.]+)/.exec(spawnSync('ffmpeg', ['-nostdin', '-hide_banner', '-ss', String(from), '-i', f, '-vn', '-af', 'volumedetect', '-f', 'null', '-'], { encoding: 'utf8' }).stderr)[1]);
  assert.ok(heard(one.phone.path, 9) - heard(two.phone.path, 9) > 8, 'on a phone too');

  made();
  const sent = await buildKitPreview(at, { name: 'two', sent: true, told: 'Six colours, the last two with the song far away.' });
  assert.deepEqual(made().movies, [], 'it was made to look at, so there is nothing to make');
  assert.equal(sent.phone.size_bytes, two.phone.size_bytes);
});

test('one other shot makes that shot, in the cut and in the finished file', async () => {
  const at = kitFilmFolder({ Weekend: ['white', 'gray', 'red', 'green'] });
  await buildKitPreview(at, { name: 'one', sent: true, told: 'Four colours in a row.' });
  await buildKitExport(at, { name: 'one', res: '720p' });
  made();
  change(under(at, 'WEEKEND.tsv'), (rows) => rows.map((r) => (r.row === 'V2' ? { ...r, file: 'Footage/blue.mp4' } : r)));
  await buildKitPreview(at, { name: 'two', sent: true, told: 'Blue where the gray one was.' });
  let did = made().pictures;
  assert.equal(did.length, 2, `the shot and the copy for a phone: ${did.join('\n')}`);
  assert.match(did[0], /blue\.mp4/);
  await buildKitExport(at, { name: 'two', res: '720p' });
  did = made().pictures;
  assert.ok(did.length === 1 && /blue\.mp4/.test(did[0]), did.join('\n'));
  change(under(at, 'WEEKEND.tsv'), quieter);
  await buildKitExport(at, { name: 'three', res: '720p', verify: false });
  assert.deepEqual(made().pictures, []);
  // A clip that was changed on the disk is another clip.
  const f = path.join(at, 'Footage/red.mp4');
  fs.utimesSync(f, new Date(), new Date(Date.now() + 5000));
  await buildKitExport(at, { name: 'four', res: '720p', verify: false });
  assert.equal(made().pictures.length, 1);
});

test('a version that sounds another way, and the cut they choose it into, take the pictures there are', async () => {
  const at = kitFilmFolder();
  await buildKitPreview(at, { name: 'cut-1', sent: true, told: 'Six colours over one song, two in each part.' });
  const { list } = await tryPart(at, { part: 'Ending', name: 'far', why: 'The song steps back, so the yellow one stays.' });
  change(path.join(at, list), quieter);
  made();
  await tryPart(at, { part: 'Ending', name: 'far' });
  assert.deepEqual(made().pictures, []);
  const laid = layNext(at, { uses: ['Ending=far'] });
  await buildKitPreview(at, { name: laid.name, sent: true, told: 'The song is far away at the end now.' });
  assert.deepEqual(made().pictures, []);
});

test('a dissolve is one piece of its own: what lies away from it is not made again', async () => {
  const at = kitFilmFolder({ Weekend: ['white', 'gray', 'red', 'green'] });
  change(under(at, 'WEEKEND.tsv'), (rows) => rows.map((r) => (r.row === 'V1' ? { ...r, trans_out: 'dissolve:13' } : r)));
  const one = await buildKitPreview(at, { name: 'one', clock: false });
  const frames = light(one.preview.path);
  assert.equal(frames.length, 192, 'no frame lost or added');
  assert.ok(frames[40] > 225 && frames[56] < 145, 'whole before it and after it');
  const over = frames.slice(42, 55);
  assert.ok(over.every((x, i) => i === 0 || x <= over[i - 1]) && over[6] < 220 && over[6] > 150, `from one into the other: ${over}`);
  made();
  change(under(at, 'WEEKEND.tsv'), (rows) => rows.map((r) => (r.row === 'V4' ? { ...r, file: 'Footage/blue.mp4' } : r)));
  await buildKitPreview(at, { name: 'two', clock: false });
  assert.equal(made().pictures.length, 2, 'the last shot, and the copy for a phone');
});

test('it begins at 0, at a whole rate, and the sound ends with the pictures', async () => {
  for (const fps of ['30', '24000/1001']) {
    const at = kitFilmFolder({ Opening: ['white', 'gray'], Ending: ['blue', 'yellow'] });
    const own = path.join(at, 'cut0.project.json');
    fs.writeFileSync(own, JSON.stringify({ ...JSON.parse(fs.readFileSync(own, 'utf8')), fps, loudness: -20 }));
    // Seven shots of another length each, so that no length is a whole number of milliseconds.
    change(under(at, 'OPENING.tsv'), (rows) => { const [pic, snd] = [rows[0], rows.at(-1)]; let n = 0; return [...[37, 11, 53, 29, 41, 17, 13].map((f, i) => ({ ...pic, row: `V${i + 1}`, file: `Footage/${i % 2 ? 'gray' : 'white'}.mp4`, src_out: 3, rec_in: n, rec_out: n += f })), { ...snd, src_out: 7, rec_out: 201 }]; });
    const cut = await buildKitPreview(at, { name: 'one' });
    const film = await buildKitExport(at, { name: 'whole', res: '720p' });
    const rate = fps.includes('/') ? fps : `${fps}/1`;
    const [n, d] = rate.split('/').map(Number);
    for (const file of [cut.preview.path, cut.phone.path, film.out_path, path.join(at, 'renders/opening-preview.mp4')]) {
      const f = facts(file);
      assert.deepEqual([f.starts, f.rate], [[0, 0], rate], `${path.basename(file)} ${JSON.stringify(f)}`);
      assert.equal(f.frames, file.includes('opening') ? 201 : 297, path.basename(file));
      assert.ok(f.long.every((s) => Math.abs(s - (f.frames * d) / n) < 0.001), `${path.basename(file)}: ${f.long} s for ${(f.frames * d) / n}`);
    }
    assert.equal(film.verification.ok, true, film.line);
  }
});

test('ProRes is made from the clips themselves, in a file that takes it', async () => {
  const at = kitFilmFolder({ Weekend: ['white', 'gray'] });
  made();
  const film = await buildKitExport(at, { name: 'master', res: '720p', codec: 'prores', verify: false });
  assert.equal(path.basename(film.out_path), 'master.mov');
  const f = facts(film.out_path);
  assert.deepEqual([f.codec, f.starts, f.rate, f.frames], ['prores', [0, 0], '24/1', 96]);
  assert.ok(made().pictures.every((l) => l.includes('prores_ks') && !l.includes('libx264') && !l.includes('h264_videotoolbox')), 'never through another codec');
});

test('a shot that asks for more than its clip has holds its last picture, and that is said; so is a file that is not there', async () => {
  const at = kitFilmFolder({ Weekend: ['white', 'gray', 'red'] });
  change(under(at, 'WEEKEND.tsv'), (rows) => rows.map((r) => (r.row === 'V2' ? { ...r, src_in: 7, src_out: 9 } : r.row === 'V3' ? { ...r, file: 'Footage/boats.mp4' } : r)));
  const out = await buildKitPreview(at, { name: 'one', clock: false });
  const frames = light(out.preview.path);
  assert.equal(frames.length, 144, 'every shot as long as its row');
  assert.ok(frames[94] > 100 && frames[94] < 150 && frames[98] < 30, `gray to its end, then black: ${frames.slice(90, 100)}`);
  assert.match(out.line, /V2 of Weekend asks for 1 s more than gray\.mp4 has: its last picture is held\./);
  assert.match(out.line, /boats\.mp4 is not there: it is black\./);
});

test('what was kept is thrown away once it is too much, the longest unused first, and never what was just used', async () => {
  const dir = path.join(tmpDir('kit-kept-most'), 'made');
  const of = (kept, n) => kept.of([n], [], 'bin', async (f) => fs.writeFileSync(f, Buffer.alloc(1000)));
  const first = madeIn(dir, { most: 3500, fresh: 0 });
  const files = [];
  for (const n of [1, 2, 3, 4]) { files.push(await of(first, n)); fs.utimesSync(files.at(-1), new Date(Date.now() - (10 - n) * 60000), new Date()); }
  const second = madeIn(dir, { most: 3500, fresh: 0 });
  await of(second, 1);
  await of(second, 5);
  second.sweep();
  assert.deepEqual(files.map((f) => fs.existsSync(f)), [true, false, false, true], 'the two longest unused went');
  let made = 0;
  await second.of([1], [], 'bin', async () => { made++; });
  assert.equal(made, 0);
});
