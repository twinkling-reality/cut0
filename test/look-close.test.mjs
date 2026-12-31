// `cut0 kit look --clip` and `--file` (src/kit/close.mjs) in a made-up film: several clips in one start, any video file, dark stills made
// readable, and nothing of what the person holds back on any of it, whichever copy of a clip it is held on and whatever file shows it.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { ownerPost, startTestDaemon, ROOT } from './helpers.mjs';
import { kitFilmFolder } from './kit-film.mjs';
import { DAEMON, extractorActor, openStore } from '../src/store.mjs';

const film = kitFilmFolder({ Opening: ['white', 'gray'], Ending: ['blue'] }); const clip = (n) => path.join(film, 'Footage', n);
const ff = (...args) => execFileSync('ffmpeg', ['-nostdin', '-v', 'error', '-y', ...args]);
let d; const ids = {};
const look = extractorActor('copy', 'cut0 copy look', '1');
const kit = (...more) => new Promise((done) => { execFile(process.execPath, [path.join(ROOT, 'bin/cut0.mjs'), 'kit', 'look', film, '--project', 'film', '--data', d.dataDir, '--keys', d.keyDir, ...more], { encoding: 'utf8' }, (e, stdout, stderr) => done({ code: e?.code ?? 0, stdout, stderr })); });
const seen = async (...more) => { const r = await kit(...more, '--json'); assert.equal(r.code, 0, r.stderr); return JSON.parse(r.stdout); };
const refused = async (...more) => { const r = await kit(...more); assert.equal(r.code, 2, r.stdout); return r.stderr; };
const hold = async (asset, h) => assert.equal((await ownerPost(d, 'hold', { asset, project: 'film', hold: h })).status, 201);
// The light at a place of a page, 0 to 255.
const lightAt = (file, x, y, w = 40, h = 40) => execFileSync('ffmpeg', ['-nostdin', '-v', 'error', '-i', file, '-vf', `crop=${w}:${h}:${x}:${y},scale=1:1:flags=area,format=gray`, '-f', 'rawvideo', '-'])[0];

before(async () => {
  // The gray one a second time in another file, one that is nearly black but for a light, and one of another film's.
  ff('-i', clip('gray.mp4'), '-vf', 'scale=160:90', '-c:v', 'libx264', '-preset', 'ultrafast', clip('gray-small.mp4'));
  ff('-f', 'lavfi', '-i', 'color=c=0x0c0c0c:s=320x180:r=24:d=4,drawbox=x=0:y=90:w=160:h=90:color=0x1c1c1c:t=fill,drawbox=x=240:y=120:w=60:h=50:color=0xe6e6e6:t=fill', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', clip('night.mp4'));
  ff('-f', 'lavfi', '-i', 'testsrc2=s=320x180:r=24:d=3', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', path.join(film, 'unknown.mp4'));
  d = await startTestDaemon('look-close', { fcpWatch: false, fcpBases: false, claudeCode: false, workFolders: false, backup: false });
  assert.equal((await ownerPost(d, 'ingest', { project: 'film', title: 'Film', folder: path.join(film, 'Footage') })).status, 201); await d.ingest.idle();
  for (const a of d.store.listAssets('film', { type: 'video' })) ids[path.parse(d.store.assetPaths(a.id)[0].path).name] = a.id;
  d.store.observe(d.store.startRun(look, 'film', { asset: ids['gray-small'], params: { clips: 1 } }), [{ name: 'copy.of', value: { of: ids.gray, offset_s: 0, sound_offset_s: 0, by: ['pictures'], numbers: {}, looked: [{ asset: ids.gray, same: true }] } }]);
});
after(async () => { await d?.stop(); });

test('several clips come in one start, each with its own seconds, on one page', async () => {
  const r = await seen('--clip', 'white.mp4:1-4', '--clip', 'blue', '--clip', 'GRAY.mp4:0-2.5');
  assert.equal(r.sheets.length, 1); assert.deepEqual(r.clips.map((c) => [c.name, c.from_s, c.to_s, c.times.length]), [['white.mp4', 1, 4, 3], ['blue.mp4', 0, 8, 8], ['gray.mp4', 0, 2.5, 3]]);
  // One that is not there takes nothing from the others, and seconds for all of them are no seconds of any.
  const some = await seen('--clip', 'white.mp4:1-4', '--clip', 'nobody.mp4'); assert.equal(some.asset, ids.white); assert.match(some.line, /No clip of this film is called nobody\.mp4/);
  assert.match(await refused('--clip', 'white.mp4', '--clip', 'blue.mp4', '--from', '2'), /the seconds of each stand after its name/);
  assert.match(await refused('--clip', 'nobody.mp4'), /No clip of this film is called nobody\.mp4/); assert.match(await refused('--clip', 'white.mp4:9-12'), /is 8 s long/);
});

test('a sheet of any video file, of which nothing is written down, says what cut0 does not know', async () => {
  const events = () => d.store.db.prepare('SELECT count(*) AS n FROM events').get().n; const was = events();
  const r = await seen('--file', path.join(film, 'unknown.mp4'), '--from', '1', '--to', '3'); assert.deepEqual([r.from_s, r.to_s, r.times.length], [1, 3, 2]); assert.ok(fs.statSync(r.sheet).size > 1000);
  assert.match(r.line, /cut0 does not know what is in unknown\.mp4, so it cannot tell whether the person holds back anything in it\./); assert.equal(events(), was);
  assert.match(await refused('--file', path.join(film, 'none.mp4')), /is not there/); assert.match(await refused('--file', path.join(film, 'song.m4a')), /is not a video/);
  // Also where cut0 has no film, and where it is not said which: what cut0 knows of a clip holds in any folder.
  const at = (...more) => new Promise((done) => { execFile(process.execPath, [path.join(ROOT, 'bin/cut0.mjs'), 'kit', 'look', path.join(film, 'elsewhere'), '--json', ...more], { encoding: 'utf8' }, (e, stdout, stderr) => done({ code: e?.code ?? 0, stdout, stderr })); }); fs.mkdirSync(path.join(film, 'elsewhere'));
  const alone = await at('--file', path.join(film, 'unknown.mp4'), '--data', path.join(film, 'no-data')); assert.equal(alone.code, 0, alone.stderr); assert.match(JSON.parse(alone.stdout).line, /does not know what is in/);
  await hold(ids.red, true); const kept = await at('--file', clip('red.mp4'), '--data', d.dataDir); assert.equal(kept.code, 2, kept.stdout); assert.match(kept.stderr, /holds back all of/);
});

test('what is held back of one copy is on no sheet of the other, nor of a cut or another file that shows it', async () => {
  const made = JSON.parse(execFileSync(process.execPath, [path.join(ROOT, 'bin/cut0.mjs'), 'kit', 'preview', film, '--name', 'cut-1', '--project', 'film', '--data', d.dataDir, '--json'], { encoding: 'utf8' })).preview.path;
  const to = path.join(film, 'cuts', 'cut-1.mp4'); execFileSync(process.execPath, [path.join(ROOT, 'bin/cut0.mjs'), 'kit', 'export', film, '--to', to, '--res', '720p', '--project', 'film', '--data', d.dataDir], { encoding: 'utf8' });
  const again = path.join(film, 'another-name.mp4'); fs.copyFileSync(clip('gray.mp4'), again);
  const whole = await seen('--file', made); assert.equal(whole.times.length, 6); assert.doesNotMatch(whole.line, /does not know|cannot tell/);
  // Seconds 2 to 4 of the clip stand from 3 to 4 s in the cut.
  await hold(ids['gray-small'], [[2, 4]]);
  for (const name of ['gray.mp4', 'gray-small.mp4']) { const r = await seen('--clip', name); assert.ok(r.times.length >= 6 && r.times.every((t) => t < 2 || t >= 4), `${name}: ${r.times}`); assert.match(r.line, /What the person holds back in it is left out/); }
  for (const file of [made, to]) { const r = await seen('--file', file); assert.ok(r.times.length === 6 && r.times.every((t) => t < 3 || t >= 4), `${file}: ${r.times}`); assert.match(r.line, /What the person holds back in it is left out/); }
  const other = await seen('--file', again); assert.ok(other.times.every((t) => t < 2 || t >= 4), `the same clip under another name: ${other.times}`); assert.equal(other.asset ?? null, null);
  // The pages from before the hold are gone.
  const kept = JSON.parse(fs.readFileSync(path.join(film, 'frames', 'look', '.pages.json'), 'utf8')); assert.ok(!Object.values(kept).some((p) => p.shows.some(([m, times]) => [ids.gray, ids['gray-small']].includes(m) && times.some((t) => t >= 2 && t < 4))));
  assert.match(await refused('--clip', 'gray:2-4'), /holds back all of that stretch/);
  await hold(ids.gray, true);
  for (const name of ['gray.mp4', 'gray-small.mp4', ids.gray, ids['gray-small']]) assert.match(await refused('--clip', name), /No clip of this film is called/, name);
  assert.match(await refused('--file', again), /holds back all of/); assert.ok((await seen('--file', made)).times.every((t) => t < 2 || t >= 4));
  // Lists that were written into since say nothing of the cut that was made before.
  fs.appendFileSync(path.join(film, 'film/v1/OPENING.tsv'), '\n'); assert.match((await seen('--file', made)).line, /does not know what is in cut-1\.mp4/);
});
