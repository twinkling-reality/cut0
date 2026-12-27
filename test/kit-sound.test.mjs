// A song that runs on from one part of a film into the next (src/kit/): in the cut that is sent and in the finished
// file it goes on over the join with no gap and stays with the pictures. Made-up clips and a made-up tone.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { tmpDir } from './helpers.mjs';
import { EDIT_TABLE_COLUMNS } from '../src/edit-table.mjs';
import { initFilmKit } from '../src/kit/init.mjs';
import { buildKitPreview } from '../src/kit/preview.mjs';
import { buildKitExport } from '../src/kit/export.mjs';
import { layPart, mixArgs, renderPartFromTsv } from '../src/kit/render-part.mjs';
import { setQos } from '../src/media.mjs';

// As cut0 kit makes them: behind the apps in front, on every core that is free. Left to the usual level of later
// work, a busy Mac gives these films so little that a minute's test takes ten.
setQos(null);

const ff = (...args) => execFileSync('ffmpeg', ['-nostdin', '-v', 'error', '-y', ...args], { maxBuffer: 1 << 28 });
const FPS = 24000 / 1001;
const FRAMES = [53, 47, 61];
// How loud each stretch of 5 ms is, of its first channel.
function levels(file) {
  const raw = ff('-i', file, '-ac', '1', '-ar', '48000', '-f', 's16le', '-');
  const x = new Int16Array(raw.buffer, raw.byteOffset, raw.byteLength >> 1);
  const out = [];
  for (let i = 0; i + 240 <= x.length; i += 240) { let s = 0; for (let k = i; k < i + 240; k++) s += x[k] * x[k]; out.push(Math.sqrt(s / 240)); }
  return out;
}

test('a song over three parts has no gap where they join, in the cut and in the finished file', { timeout: 110000 }, async () => {
  const dir = tmpDir('kit-sound');
  const [clip, song] = [path.join(dir, 'clip.mp4'), path.join(dir, 'song.wav')];
  ff('-f', 'lavfi', '-i', 'testsrc2=s=320x180:r=24000/1001:d=8', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', clip);
  ff('-f', 'lavfi', '-i', 'sine=f=400:r=48000:d=12', '-af', 'volume=4', song);
  const film = path.join(dir, 'film');
  initFilmKit(film, { title: 'Tone', fps: '24000/1001', parts: ['One', 'Two', 'Three'], width: 320, height: 180 });
  let at = 0;
  for (const [i, name] of ['ONE', 'TWO', 'THREE'].entries()) {
    const n = FRAMES[i];
    const rows = [{ kind: 'pic', row: '1', file: clip, src_in: '0', src_out: String(n / FPS), rec_in: '0', rec_out: String(n), level_db: '-96' },
      { kind: 'snd', row: 'a', file: song, src_in: (at / FPS).toFixed(6), src_out: ((at + n) / FPS).toFixed(6), rec_in: '0', rec_out: String(n) }];
    fs.writeFileSync(path.join(film, 'film', 'v1', `${name}.tsv`), `${[EDIT_TABLE_COLUMNS, ...rows.map((r) => EDIT_TABLE_COLUMNS.map((c) => r[c] ?? ''))].map((l) => l.join('\t')).join('\n')}\n`);
    at += n;
  }
  await buildKitPreview(film, { name: 'cut-1' });
  await buildKitExport(film, { name: 'final', verify: false });
  for (const file of [path.join(film, 'renders', 'cut-1.mp4'), path.join(film, 'exports', 'final.mp4')]) {
    const all = levels(file);
    const mid = [...all].sort((a, b) => a - b)[all.length >> 1];
    const quiet = all.slice(2, Math.floor((at / FPS) * 200) - 4).map((v, i) => [(i + 2) / 200, v / mid]).filter(([, v]) => v < 0.9);
    assert.deepEqual(quiet, [], `${path.basename(file)}: as loud at the joins as everywhere`);
    const said = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-count_frames', '-select_streams', 'v', '-show_entries', 'stream=nb_read_frames,duration', '-of', 'json', file], { encoding: 'utf8' })).streams[0];
    assert.equal(Number(said.nb_read_frames), at);
    assert.ok(Math.abs(Number(said.duration) - at / FPS) < 0.02, `${said.duration} s of pictures for ${at / FPS}`);
  }
  // Said to be louder in the film's own file, it is so in both, by one gain, and the check of the finished file is made
  // with the movie that has no clock.
  const own = path.join(film, 'cut0.project.json');
  fs.writeFileSync(own, JSON.stringify({ ...JSON.parse(fs.readFileSync(own, 'utf8')), loudness: -24 }));
  const sent = await buildKitPreview(film, { name: 'cut-2', sent: true, told: 'Softer.' });
  assert.ok(Math.abs(sent.measurements.audio.loudness_lufs + 24) < 0.5, `${sent.measurements.audio.loudness_lufs}`);
  assert.match(sent.line, /It is -2[34](\.\d)? LUFS loud\./);
  const done = await buildKitExport(film, { name: 'softer', res: '720p' });
  assert.deepEqual([done.verification.ok, path.basename(JSON.parse(fs.readFileSync(done.report_path, 'utf8')).preview_file)], [true, 'cut-2.mp4'], done.line);
  fs.writeFileSync(own, JSON.stringify({ ...JSON.parse(fs.readFileSync(own, 'utf8')), loudness: 'loud' }));
  await assert.rejects(buildKitPreview(film, { name: 'cut-3' }), /loudness in cut0\.project\.json is a number/);
});

test('a sound changes how loud it is at the frames of the part, wherever it begins', { timeout: 60000 }, async () => {
  const dir = tmpDir('kit-keys');
  const [clip, song] = [path.join(dir, 'clip.mp4'), path.join(dir, 'song.wav')];
  ff('-f', 'lavfi', '-i', 'testsrc2=s=320x180:r=25:d=6', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', clip);
  ff('-f', 'lavfi', '-i', 'sine=f=400:r=48000:d=8', '-af', 'volume=4', song);
  const film = path.join(dir, 'film');
  initFilmKit(film, { title: 'Keys', fps: '25', parts: ['One'], width: 320, height: 180 });
  // The song begins two seconds in. It is quiet from the third second to the fourth, for somebody who speaks there.
  const rows = [{ kind: 'pic', row: '1', file: clip, src_in: 0, src_out: 6, rec_in: 0, rec_out: 150, level_db: 'mute' },
    { kind: 'snd', row: 'a', file: song, src_in: 0, src_out: 4, rec_in: 50, rec_out: 150, lane: 1, keys: '74:0;75:-40;100:-40;101:0' }];
  fs.writeFileSync(path.join(film, 'film', 'v1', 'ONE.tsv'), `${[EDIT_TABLE_COLUMNS, ...rows.map((r) => EDIT_TABLE_COLUMNS.map((c) => r[c] ?? ''))].map((l) => l.join('\t')).join('\n')}\n`);
  await buildKitPreview(film, { name: 'cut-1' });
  const all = levels(path.join(film, 'renders', 'cut-1.mp4')); const loud = (a, b) => { const x = all.slice(a * 200, b * 200); return x.reduce((n, v) => n + v, 0) / x.length; };
  const full = loud(4.2, 5.8);
  assert.deepEqual([loud(0.1, 1.9), loud(2.1, 2.9), loud(3.1, 3.9), full].map((v) => (v > 0.9 * full ? 'loud' : v < 0.05 * full ? 'quiet' : v)), ['quiet', 'loud', 'quiet', 'loud']);
});

test('a shot whose list says mute is not heard, and neither is a sound that says it', { timeout: 60000 }, async () => {
  const dir = tmpDir('kit-mute');
  const clip = path.join(dir, 'clip.mp4');
  ff('-f', 'lavfi', '-i', 'testsrc2=s=320x180:r=25:d=6', '-f', 'lavfi', '-i', 'sine=f=400:r=48000:d=6', '-af', 'volume=4', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', clip);
  const film = path.join(dir, 'film');
  initFilmKit(film, { title: 'Mute', fps: '25', parts: ['One'], width: 320, height: 180 });
  // A second as it was filmed, a second muted, and a second muted with a muted sound under it.
  const rows = [
    { kind: 'pic', row: '1', file: clip, src_in: 0, src_out: 1, rec_in: 0, rec_out: 25 },
    { kind: 'pic', row: '2', file: clip, src_in: 2, src_out: 3, rec_in: 25, rec_out: 50, level_db: 'mute' },
    { kind: 'pic', row: '3', file: clip, src_in: 4, src_out: 5, rec_in: 50, rec_out: 75, level_db: 'mute' },
    { kind: 'snd', row: 'a', file: clip, src_in: 4, src_out: 5, rec_in: 50, rec_out: 75, lane: -1, level_db: 'mute' },
  ];
  fs.writeFileSync(path.join(film, 'film', 'v1', 'ONE.tsv'), `${[EDIT_TABLE_COLUMNS, ...rows.map((r) => EDIT_TABLE_COLUMNS.map((c) => r[c] ?? ''))].map((l) => l.join('\t')).join('\n')}\n`);
  await buildKitPreview(film, { name: 'cut-1' });
  const all = levels(path.join(film, 'renders', 'cut-1.mp4'));
  const loud = (a, b) => Math.max(...all.slice(a * 200 + 10, b * 200 - 10));
  assert.ok(loud(0, 1) > 3000, `the first is heard: ${loud(0, 1)}`);
  assert.ok(loud(1, 2) < 10 && loud(2, 3) < 10, `the others are not: ${loud(1, 2)}, ${loud(2, 3)}`);
});

test('a film that stays under the loudness that was asked for says so, and why', { timeout: 60000 }, async () => {
  const dir = tmpDir('kit-sound-peaks');
  const [clip, song] = [path.join(dir, 'clip.mp4'), path.join(dir, 'knocks.wav')];
  ff('-f', 'lavfi', '-i', 'color=c=gray:s=320x180:r=24:d=8', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', clip);
  // Quiet, with a short loud knock every two seconds.
  ff('-f', 'lavfi', '-i', "aevalsrc='(0.02+0.9*lt(mod(t,2),0.3))*sin(2*PI*400*t)':s=48000:d=8", song);
  const film = path.join(dir, 'film');
  initFilmKit(film, { title: 'Knocks', fps: '24', parts: ['One'], width: 320, height: 180, loudness: -5 });
  const rows = [{ kind: 'pic', row: '1', file: clip, src_in: 0, src_out: 8, rec_in: 0, rec_out: 192, level_db: 'mute' }, { kind: 'snd', row: 'a', file: song, src_in: 0, src_out: 8, rec_in: 0, rec_out: 192 }];
  fs.writeFileSync(path.join(film, 'film/v1/ONE.tsv'), `${[EDIT_TABLE_COLUMNS, ...rows.map((r) => EDIT_TABLE_COLUMNS.map((c) => r[c] ?? ''))].map((l) => l.join('\t')).join('\n')}\n`);
  const made = await buildKitPreview(film, { name: 'cut-1' });
  assert.ok(made.measurements.audio.loudness_lufs < -5.5, `${made.measurements.audio.loudness_lufs}`);
  assert.match(made.line, /It is -\d+(\.\d)? LUFS loud, and -5 was asked for: its loudest moments are held down so that they do not crackle\./);
});

test('a stretch that starts at another time has the same sound, sample for sample', { timeout: 110000 }, async () => {
  const dir = tmpDir('kit-sound-moved');
  const files = ['one', 'two'].map((n, i) => { const f = path.join(dir, `${n}.wav`); ff('-f', 'lavfi', '-i', `anoisesrc=color=pink:r=48000:d=6:seed=${i + 3}:a=0.2`, '-ac', '2', f); return f; });
  const at = async (from, rate) => {
    const rows = [{ kind: 'gap', row: '1', rec_in: 0, rec_out: 160 }, ...files.map((file, i) => ({ kind: 'snd', row: `A${i + 1}`, file, src_in: 0.7 + i, src_out: 2.7, rec_in: from + i * 7, rec_out: from + 60, lane: -1 - i, fade_out: 9, keys: `${from + 20}:0;${from + 31}:-8` }))];
    const list = path.join(dir, `PART-${from}.tsv`);
    fs.writeFileSync(list, `${[EDIT_TABLE_COLUMNS, ...rows.map((r) => EDIT_TABLE_COLUMNS.map((c) => r[c] ?? ''))].map((l) => l.join('\t')).join('\n')}\n`);
    const { sound } = await renderPartFromTsv(list, path.join(dir, 'made', `${from}.mp4`), { rootDir: dir, fps: rate, movie: false });
    const raw = ff('-i', sound, '-ac', '1', '-f', 's16le', '-');
    return new Int16Array(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength));
  };
  for (const rate of ['24', '24000/1001', '25']) {
    const [first, moved] = [await at(17, rate), await at(60, rate)];
    const [f, m] = [17, 60].map((n) => Math.round(n * 48000 / (rate === '24000/1001' ? FPS : Number(rate))));
    let off = 0;
    for (let i = 0; i < 2 * 48000; i++) if (Math.abs(first[f + i] - moved[m + i]) > 1) off++;
    assert.equal(off, 0, `at ${rate} pictures a second`);
    assert.ok(first.slice(f, f + 48000).some((v) => Math.abs(v) > 1000), 'something is heard');
  }
});

test('a sound whose loudness changes hundreds of times on its way is made, as loud at each of them as its list says', () => {
  const dir = tmpDir('kit-marks');
  const song = path.join(dir, 'song.wav');
  ff('-f', 'lavfi', '-i', 'sine=f=400:r=48000:d=20', '-af', 'volume=4', song);
  // As a song under many voices has it: down and up again, twice a second.
  const keys = Array.from({ length: 160 }, (_, i) => `${i * 3}:${i % 4 === 1 || i % 4 === 2 ? -12 : 0}`).join(';');
  const out = path.join(dir, 'mix.wav');
  ff(...mixArgs([{ file: song, src_in: 0, rec_in: 0, rec_out: 500, row: { level_db: 0, keys } }], 500, 25), out);
  const all = levels(out); const at = (f) => { const i = Math.round((f / 25) * 200); return all.slice(i - 1, i + 2).reduce((n, v) => n + v, 0) / 3; };
  const full = at(490);
  // Between two marks of the same loudness it is that, once the mix has looked again, which it does for each lot of the sound.
  const steps = Array.from({ length: 159 }, (_, i) => i).filter((i) => i % 2).map((i) => [i, 20 * Math.log10(at(i * 3 + 2.6) / full)]);
  for (const [i, db] of steps) assert.ok(Math.abs(db - (i % 4 === 1 ? -12 : 0)) < 0.6, `after mark ${i}: ${db}`);
});

test('black that is asked for as the last thing of a part is a stretch of it', () => {
  const rows = [{ kind: 'pic', row: 'V1', file: 'a.mov', src_in: 0, src_out: 2, rec_in: 0, rec_out: 48, lane: 0, level_db: 'mute' }, { kind: 'gap', row: 'V2', rec_in: 48, rec_out: 72, lane: 0 }];
  const laid = layPart(rows, { table: '/made/ONE.tsv', root: '/made', fileOf: (r) => r.file });
  assert.deepEqual([laid.maxFrame, laid.shots.map((s) => [s.row?.row ?? 'black', s.from, s.to])], [72, [['V1', 0, 48], ['black', 48, 72]]]);
});
