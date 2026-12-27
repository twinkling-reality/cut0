// What cut0 kit names things by: a part has a movie of its own, whatever its name is written with, and the name of a
// cut that was sent stays that cut's. On clips of one colour made here.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { tempDir } from './temp-folder.mjs';
import { EDIT_TABLE_COLUMNS } from '../src/edit-table.mjs';
import { buildKitExport } from '../src/kit/export.mjs';
import { initFilmKit, partFileName } from '../src/kit/init.mjs';
import { buildKitPreview } from '../src/kit/preview.mjs';
import { setQos } from '../src/media.mjs';

// As cut0 kit makes them: behind the apps in front, on every core that is free. Left to the usual level of later
// work, a busy Mac gives these films so little that a minute's test takes ten.
setQos(null);

const FPS = 24;
// `write(part, seconds)` puts one shot in a part.
function filmOf(parts) {
  const dir = tempDir('cut0-kit-names-');
  const file = path.join(dir, 'navy.mp4');
  execFileSync('ffmpeg', ['-nostdin', '-v', 'error', '-y', '-f', 'lavfi', '-i', `color=c=navy:s=320x180:r=${FPS}:d=4`, '-f', 'lavfi', '-i', 'sine=330:d=4', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', file]);
  const film = path.join(dir, 'film');
  initFilmKit(film, { title: 'Made up', fps: String(FPS), parts });
  const write = (part, seconds) => {
    const row = { kind: 'pic', row: '1', media: 'navy.mp4', file, src_in: 0, src_out: seconds, rec_in: 0, rec_out: seconds * FPS, lane: 0, level_db: -12, framing: 'fill', scale: 100, speed: 100, trans_out: 'cut', role: 'video' };
    fs.writeFileSync(path.join(film, 'film/v1', partFileName(part)), `${EDIT_TABLE_COLUMNS.join('\t')}\n${EDIT_TABLE_COLUMNS.map((c) => row[c] ?? '').join('\t')}\n`);
  };
  return { film, write };
}
const secondsOf = (file) => Math.round(Number(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file], { encoding: 'utf8' })));

test('two parts with names in no Latin letter each have their own movie', { timeout: 110000 }, async () => {
  const parts = ['\u96e8', '\u96ea'];
  const { film, write } = filmOf(parts);
  write(parts[0], 1);
  write(parts[1], 3);
  const made = await buildKitPreview(film, { name: 'cut-1' });
  assert.equal(new Set(made.parts.map((p) => p.path)).size, 2);
  assert.equal(secondsOf(made.preview.path), 4);
  const out = await buildKitExport(film, { name: 'final', verify: false });
  assert.equal(secondsOf(out.path ?? path.join(film, 'exports/final.mp4')), 4);
  // A film begun before, whose list of parts names one movie for both.
  const list = path.join(film, 'film/v1/FILM.tsv');
  fs.writeFileSync(list, fs.readFileSync(list, 'utf8').replace(/renders\/\S+-preview\.mp4/g, 'renders/part-preview.mp4'));
  assert.equal(secondsOf((await buildKitPreview(film, { name: 'cut-2' })).preview.path), 4);
});

test('a name that was sent stays with its shots: other ones need another name', { timeout: 110000 }, async () => {
  const { film, write } = filmOf(['Day', 'Night']);
  const listOf = (name) => fs.readFileSync(path.join(film, 'film/v1/sent', name, 'DAY.tsv'), 'utf8');
  write('Day', 1);
  write('Night', 2);
  await buildKitPreview(film, { name: 'film-v2', sent: true, told: 'The first.' });
  const first = listOf('film-v2');
  // As it was, it can be sent again: what they were told of it was wrong, say.
  await buildKitPreview(film, { name: 'film-v2', sent: true, told: 'The first one, with sound.' });
  // Its parts in another order are another cut.
  const list = path.join(film, 'film/v1/FILM.tsv');
  const [head, day, night] = fs.readFileSync(list, 'utf8').trim().split('\n');
  fs.writeFileSync(list, `${[head, night, day].join('\n')}\n`);
  await assert.rejects(() => buildKitPreview(film, { name: 'film-v2' }), /film-v2 was sent already, with other shots/);
  fs.writeFileSync(list, `${[head, day, night].join('\n')}\n`);
  write('Day', 3);
  await assert.rejects(() => buildKitPreview(film, { name: 'film-v2', sent: true, told: 'Longer.' }), /film-v2 was sent already, with other shots/);
  await assert.rejects(() => buildKitPreview(film, { name: 'film-v2' }), /film-v2 was sent already, with other shots/);
  assert.deepEqual([listOf('film-v2') === first, secondsOf(path.join(film, 'renders/film-v2-phone.mp4'))], [true, 3]);
  // With no name given it gets one that none has.
  const next = await buildKitPreview(film, { sent: true, told: 'Longer.' });
  assert.deepEqual([next.name, listOf('film-v2') === first], ['film-v3', true]);
});
