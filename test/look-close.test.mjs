// `cut0 kit look --clip` and `--file` (src/kit/close.mjs) in a made-up film: several clips in one start, any video file, dark stills made
// readable, and nothing of what the person holds back on any of it, whichever copy of a clip it is held on and whatever file shows it.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { ownerPost, startTestDaemon, ROOT } from './helpers.mjs';
import { kitFilmFolder } from './kit-film.mjs';
import { PAGE, fillPage, layPages, lifted } from '../src/kit/pages.mjs';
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

test('a very dark still says so, and with --lift its dark parts are lighter, its light ones as they were, and it is marked', async () => {
  const as = await seen('--clip', 'night.mp4:1-2'); assert.equal(as.very_dark, 1); assert.match(as.line, /1 still is very dark\. --lift shows the dark parts lighter\./);
  const up = await seen('--clip', 'night.mp4:1-2', '--lift'); assert.equal(up.lifted, 1); assert.notEqual(up.sheet, as.sheet); assert.match(up.line, /"Lifted" stands on it/);
  // The still begins under the line of the clip's name: its dark part lies at the left below, its light at the right below.
  const [dark, lamp, corner] = [[20, 140], [250, 150], [255, 32]]; const at = (f, [x, y]) => lightAt(f, x, y, 30, 12);
  assert.ok(at(up.sheet, dark) > at(as.sheet, dark) + 40, `${at(as.sheet, dark)} to ${at(up.sheet, dark)}`); assert.ok(Math.abs(at(up.sheet, lamp) - at(as.sheet, lamp)) <= 3, `${at(as.sheet, lamp)} to ${at(up.sheet, lamp)}`);
  const word = (f) => execFileSync('ffmpeg', ['-nostdin', '-v', 'error', '-i', f, '-vf', `crop=60:18:${corner[0]}:${corner[1]},format=gray`, '-f', 'rawvideo', '-']).filter((x) => x > 200).length; assert.ok(word(up.sheet) > 20 && word(as.sheet) === 0, `${word(up.sheet)} ${word(as.sheet)}`);
  const light = await seen('--clip', 'white.mp4:1-2', '--lift'); assert.equal(light.lifted, undefined); assert.match(light.line, /No still is dark enough for --lift to change it/);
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

test('a few stills fill the page: as large as they go in as many rows as that takes, all of one size, and no page costs more than a full one', async () => {
  const of = (n, width = 1920, height = 1080, more = {}) => ({ clip: { width, height, label: 'x', ...more }, times: Array.from({ length: n }, (_, i) => i) });
  const still = (list, kind = 'wide') => { const f = fillPage(list); const [page, more] = layPages(f.list, { size: f.size, w: f.w }); assert.equal(more, undefined); assert.ok(f.w <= PAGE.w && page.h <= PAGE.h, `${f.w}x${page.h}`); return f.size[kind]; };
  assert.deepEqual([4, 9, 12].map((n) => still([of(n)])), [[972, 546], [644, 362], [644, 362]]); assert.deepEqual([4, 9, 12].map((n) => still([of(n, 2160, 3840)], 'upright')), [[508, 906], [386, 688], [332, 592]]);
  for (const n of [1, 2, 3, 5, 7, 16, 24]) for (const s of [[1920, 1080], [1080, 1920], [1440, 1080], [3840, 1608]]) still([of(n, ...s)]);
  // None larger than the clip is, or than what there is of it; several clips all of one size; too many for one page are laid as before.
  assert.ok(still([of(1, 640, 360)])[0] <= 640); assert.ok(still([of(1, 3840, 2160, { most: 640 })])[0] <= 640); assert.ok(still([of(1), of(1), of(1)])[0] > 900); still([of(4), of(4, 1080, 1920)]); assert.equal(fillPage(Array.from({ length: 24 }, () => of(24))), null);
  // On a sheet: the still that was asked for is as wide as the clip itself, the page no wider than it.
  const r = await seen('--clip', 'white.mp4:1-2'); assert.match(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'stream=width', '-of', 'csv=p=0', r.sheet], { encoding: 'utf8' }), /^320/);
});

test('a lifted picture keeps its colours and its shapes: a dark one, one in one strong colour, and one with a small bright lamp', () => {
  // From nearly black to a part of the light, each step a little brighter than the one before, in the light of a colour.
  const made = (light, to, lamp = 0) => { const steps = Array.from({ length: 1000 }, (_, i) => light.map((c) => Math.round((4 + (i / 999) ** 2 * to) * c))); return Buffer.from([...steps, ...Array.from({ length: lamp }, () => [236, 232, 226])].flat()); };
  const luma = (b, i) => (b[i * 3] * 54 + b[i * 3 + 1] * 183 + b[i * 3 + 2] * 19) >> 8; const most = (b, i) => Math.max(...b.subarray(i * 3, i * 3 + 3));
  for (const [name, light, to, lamp] of [['dark', [1, 0.9, 0.75], 90, 0], ['purple', [0.6, 0.08, 1], 200, 0], ['blue', [0.02, 0.05, 1], 250, 0], ['with a lamp', [1, 0.95, 0.9], 60, 20]]) {
    const rgb = made(light, to, lamp); const all = Array.from({ length: rgb.length / 3 }, (_, i) => luma(rgb, i)).sort((a, b) => a - b); const { rgb: out } = lifted({ w: 1, h: rgb.length / 3, rgb }, all[all.length >> 1]);
    assert.ok(most(out, 500) >= most(rgb, 500) * 1.7, `${name}: the middle goes from ${most(rgb, 500)} to ${most(out, 500)}`);
    // What was brighter is brighter still, by a third of the step at least, and nothing is at its end that was not.
    for (let i = 100; i < 1000; i += 50) { const [was, now] = [most(rgb, i) - most(rgb, i - 50), most(out, i) - most(out, i - 50)]; assert.ok(now >= Math.floor(was / 3), `${name}, ${i}: ${was} became ${now}`); }
    for (let i = 0; i < 1000; i++) { const [a, b] = [most(rgb, i), most(out, i)]; assert.ok(b >= a && (b < 250 || a === b), `${name}: ${a} became ${b}`); for (let c = 0; c < 3; c++) assert.ok(Math.abs(out[i * 3 + c] - (rgb[i * 3 + c] * b) / a) <= 1 + b / a / 2, `${name}: the colours of dot ${i}`); }
    for (let i = 1000; i < 1000 + lamp; i++) assert.deepEqual([...out.subarray(i * 3, i * 3 + 3)], [236, 232, 226], 'the lamp is as it was');
  }
});
