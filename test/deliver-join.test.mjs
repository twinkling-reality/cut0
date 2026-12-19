// The parts of a film joined into one file: copied where the files allow it, encoded again only where
// they do not, and named before anything is made where the person has to settle it.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { tmpDir } from './helpers.mjs';
import { makePart, startFilms, makeFilm, act, stands, finished, makeIt, probe, pictureMarks, pictureTimes, wave, toneAt, rms } from './deliver-made.mjs';

let d;
let dir;
before(async () => {
  dir = tmpDir('deliver-media');
  d = await startFilms('deliver-join');
});
after(async () => { await d?.stop(); fs.rmSync(dir, { recursive: true, force: true }); });
const at = (name) => path.join(dir, name);
const near = (a, b, by, what = '') => assert.ok(Math.abs(a - b) <= by, `${what} ${a} is not within ${by} of ${b}`);

test('parts of one format follow each other as they are: every picture is the part\'s own, and the sound of each begins with its first picture', async () => {
  const parts = await makeFilm(d, 'same', [{ name: 'Harbour', seconds: 80 / 25 }, { name: 'Market', seconds: 101 / 25 }, { name: 'Night', seconds: 75 / 25 }]);
  const tones = [440, 1000, 2500];
  const files = {};
  for (const [i, p] of parts.entries()) files[p.scene] = await makePart(at(`same-${i}.mp4`), { frames: [80, 101, 75][i], hue: i * 60, sound: `0.1*sin(2*PI*${tones[i]}*t)` });
  const looked = await act(d, 'look', { project: 'same', files });
  assert.equal(looked.status, 200, looked.text);
  assert.equal(looked.json.ready, true);
  assert.equal(looked.json.joined, 'The pictures are copied as they are, not encoded again.');
  assert.deepEqual(looked.json.parts.map((p) => [p.name, p.starts_s, p.picture]), [['Harbour', 0, 'copied as it is'], ['Market', 3.2, 'copied as it is'], ['Night', 7.24, 'copied as it is']]);
  const v = await makeIt(d, 'same', { files });
  assert.equal(path.basename(v.film.file), 'Film same.mp4');
  assert.equal(path.dirname(v.film.file), path.join(d.dataDir, 'films', 'same'));
  // Every decoded picture is the part's, in order, each with its own moment.
  const want = (await Promise.all(parts.map((p) => pictureMarks(files[p.scene])))).flat();
  assert.deepEqual(await pictureMarks(v.film.file), want);
  const times = await pictureTimes(v.film.file);
  assert.equal(times.length, 256);
  times.forEach((t, i) => near(t, i / 25, 0.0001, `picture ${i}`));
  // Each tone is heard in its own part alone, from 5 ms after the join to 5 ms before the next.
  const x = await wave(v.film.file);
  const starts = [0, 80, 181, 256].map((f) => f / 25);
  tones.forEach((f, i) => {
    assert.ok(toneAt(x, f, starts[i] + 0.03, starts[i] + 0.08) > -30, `tone ${f} is there from the start of its part`);
    if (i) assert.ok(toneAt(x, tones[i - 1], starts[i] + 0.03, starts[i] + 0.08) < -45, `the tone before ${f} has ended`);
    if (i < 2) assert.ok(toneAt(x, f, starts[i + 1] - 0.08, starts[i + 1] - 0.03) > -30, `tone ${f} goes on to the end of its part`);
  });
  near(x.length / 48000, 10.24, 0.03, 'the sound is as long as the picture');
  const streams = (await probe(v.film.file)).streams;
  assert.deepEqual(streams.map((s) => [s.codec_name, s.width, s.avg_frame_rate, s.color_primaries]), [['h264', 320, '25/1', 'bt709'], ['aac', undefined, '0/0', undefined]]);
  assert.deepEqual(v.film.parts.map((p) => [p.name, p.starts_at]), [['Harbour', '0:00'], ['Market', '0:03'], ['Night', '0:07']]);
  assert.equal(v.film.again.pictures.length, 0);
});

const hour = 3600;
const older = (file, s = hour) => fs.utimesSync(file, Date.now() / 1000 - s, Date.now() / 1000 - s);
const kinds = (r) => r.json.problems.map((p) => [p.part, p.kind]);

test('what stands in the way is named before anything is made: no version, no file, an older one, another size, rate or colour', async () => {
  const s = 2.4;
  const parts = await makeFilm(d, 'mixed', [
    { name: 'One', seconds: s }, { name: 'Two', seconds: s }, { name: 'Small', seconds: s }, { name: 'Fast', seconds: s }, { name: 'Bright', seconds: s },
    { name: 'Late', seconds: s }, { name: 'Empty', none: true }, { name: 'Unsaid', seconds: s }, { name: 'Short', seconds: 9 },
  ]);
  const [one, two, small, fast, bright, late, empty, unsaid, short] = parts.map((p) => p.scene);
  const files = {
    [one]: await makePart(at('m1.mp4')), [two]: await makePart(at('m2.mp4'), { hue: 40 }), [small]: await makePart(at('m3.mp4'), { size: '160x90' }), [fast]: await makePart(at('m4.mp4'), { rate: 30, frames: 72 }),
    [bright]: await makePart(at('m5.mp4'), { codec: 'hevc', colour: 'hlg' }), [late]: await makePart(at('m6.mp4')), [short]: await makePart(at('m7.mp4')),
  };
  older(files[late]);
  const r = await act(d, 'make', { project: 'mixed', files });
  assert.equal(r.status, 409, r.text);
  assert.deepEqual(kinds(r), [[3, 'size'], [4, 'rate'], [5, 'colour'], [6, 'older'], [7, 'no version'], [8, 'no file'], [9, 'length']]);
  const said = Object.fromEntries(r.json.problems.map((p) => [p.name, p]));
  assert.equal(said.Small.line, 'Small: it is 160 by 90 and the film is 320 by 180. Export it again at 320 by 180, or go on with it as it is, or go on without it.');
  assert.equal(said.Fast.line, 'Fast: it has 30 frames a second and the film has 25 frames a second. Export it again at that rate, or go on with it as it is, or go on without it.');
  assert.match(said.Bright.line, /^Bright: its colour is HLG \(HDR\) and the film's is Rec\. 709\. cut0 does not convert colour: export it again in Rec\. 709, or go on without it\.$/);
  assert.match(said.Late.line, /^Late: its file was made at \d{4}-\d\d-\d\d \d\d:\d\d, before the version that is in the film \(.*\)\. Export it again, or go on with it as it is, or go on without it\.$/);
  assert.equal(said.Empty.line, 'Empty: no version of it is in the film yet. Pick one, or go on without it.');
  assert.match(said.Short.line, /its file is 2\.4 s long and the version that is in the film is 9 s/);
  assert.equal(r.json.line, 'Nothing was made: 7 parts are not ready. Export them again, or say to go on.');
  assert.equal(fs.existsSync(path.join(d.dataDir, 'films', 'mixed')), false, 'nothing is made until it is settled');
  assert.equal((await stands(d, 'mixed')).status, 'none');

  // Another colour cannot be gone on with, only left out.
  const no = await act(d, 'make', { project: 'mixed', anyway: [bright, small, fast, late, short], without: [empty, unsaid] });
  assert.equal(no.status, 409);
  assert.deepEqual(kinds(no), [[5, 'colour']]);

  // What was settled holds and is not asked again: only the colour is still open.
  const v = await makeIt(d, 'mixed', { without: [bright] });
  assert.deepEqual(v.film.left_out.map((p) => [p.name, p.why]), [['Bright', ['colour']], ['Empty', ['no version']], ['Unsaid', ['no file']]]);
  assert.match(v.line, /without Bright, Empty, Unsaid/);
  const by = Object.fromEntries(v.film.parts.map((p) => [p.name, p]));
  assert.match(by.Small.why, /it is 160 by 90, fitted into 320 by 180/);
  assert.match(by.Fast.why, /it has 30 frames a second, made into 25 frames a second by leaving out or repeating frames/);
  assert.equal(by.Fast.length_s, 2.4);
  const p = await probe(v.film.file);
  assert.deepEqual([p.streams[0].width, p.streams[0].height, p.streams[0].avg_frame_rate, Number(p.streams[0].nb_frames)], [320, 180, '25/1', 360]);

  // A part that changes is asked about again: the older file it was settled for is not the one there now.
  older(files[late], 2 * hour);
  assert.deepEqual(kinds(await act(d, 'look', { project: 'mixed' })), [[6, 'older']]);
});

test('ProRes parts stay as they are beside one that has to be fitted: only that one is encoded', async () => {
  const parts = await makeFilm(d, 'pro', [{ name: 'A', seconds: 2 }, { name: 'B', seconds: 2 }, { name: 'C', seconds: 2 }]);
  const files = {};
  for (const [i, p] of parts.entries()) files[p.scene] = await makePart(at(`pro-${i}.mov`), { frames: 48, rate: '24000/1001', codec: 'prores', hue: i * 90, size: i === 1 ? '240x180' : '320x180' });
  const v = await makeIt(d, 'pro', { files, anyway: [parts[1].scene] });
  assert.equal(path.extname(v.film.file), '.mov');
  assert.deepEqual(v.film.parts.map((p) => p.picture), ['copied as it is', 'encoded again', 'copied as it is']);
  const marks = await pictureMarks(v.film.file);
  assert.equal(marks.length, 144);
  assert.deepEqual(marks.slice(0, 48), await pictureMarks(files[parts[0].scene]));
  assert.deepEqual(marks.slice(96), await pictureMarks(files[parts[2].scene]));
  const s = (await probe(v.film.file)).streams;
  assert.deepEqual([s[0].codec_name, s[0].codec_tag_string, s[0].avg_frame_rate, s[1].codec_name], ['prores', 'apcn', '24000/1001', 'pcm_s24le']);
  // The whole of the smaller picture is there, with bars left and right of it.
  const [bar, middle] = await Promise.all(['crop=30:180:0:0', 'crop=230:170:45:5'].map((c) => lumaOf(v.film.file, 60 / 23.976, c)));
  assert.ok(bar < 18 && middle > 40, `bars ${bar}, picture ${middle}`);
});
async function lumaOf(file, s, crop) {
  const { ff } = await import('./deliver-made.mjs');
  const { stdout } = await ff(['-ss', String(s), '-i', file, '-frames:v', '1', '-vf', `${crop},format=gray,scale=1:1:flags=area`, '-f', 'rawvideo', '-']);
  // Back from the full range the grey picture has.
  return stdout[0] * 219 / 255 + 16;
}

test('a file with its sound first, or another clock, is put right by a copy, with nothing encoded', async () => {
  const parts = await makeFilm(d, 'wrap', [{ name: 'A', seconds: 2 }, { name: 'B', seconds: 2 }, { name: 'C', seconds: 2 }]);
  const files = {};
  for (const [i, p] of parts.entries()) files[p.scene] = await makePart(at(`wrap-${i}.mp4`), { frames: 50, hue: i * 90, ...(i === 1 ? { order: 'sound first' } : i === 2 ? { settings: ['-video_track_timescale', '90000'] } : {}) });
  const v = await makeIt(d, 'wrap', { files });
  assert.deepEqual(v.film.parts.map((p) => p.picture), ['copied as it is', 'copied as it is', 'copied as it is']);
  assert.deepEqual(await pictureMarks(v.film.file), (await Promise.all(Object.values(files).map((f) => pictureMarks(f)))).flat());
  (await pictureTimes(v.film.file)).forEach((t, i) => near(t, i / 25, 0.0001, `picture ${i}`));
});

test('H.264 parts exported with other settings are all encoded once, and it is said why', async () => {
  const parts = await makeFilm(d, 'other', [{ name: 'A', seconds: 2 }, { name: 'B', seconds: 2 }]);
  const files = { [parts[0].scene]: await makePart(at('o1.mp4'), { frames: 50 }), [parts[1].scene]: await makePart(at('o2.mp4'), { frames: 50, hue: 80, settings: ['-bf', '0', '-refs', '4', '-preset', 'medium'] }) };
  const l = await act(d, 'look', { project: 'other', files });
  assert.equal(l.json.ready, true, 'it is said, and needs no yes');
  assert.equal(l.json.joined, '2 parts of 2 are encoded again.');
  assert.ok(l.json.parts.every((p) => /other settings than the other parts|only when every one has the same settings/.test(p.why)), JSON.stringify(l.json.parts));
  const v = await makeIt(d, 'other', { files });
  assert.equal((await pictureMarks(v.film.file)).length, 100);
  // Near enough to its source that the eye does not tell: over 40 dB.
  const { ff } = await import('./deliver-made.mjs');
  for (const [i, f] of Object.values(files).entries()) {
    const { stdout } = await ff(['-i', f, '-i', v.film.file, '-filter_complex', `[1:v]trim=start_frame=${i * 50}:end_frame=${(i + 1) * 50},setpts=PTS-STARTPTS[b];[0:v]setpts=PTS-STARTPTS[a];[a][b]psnr=stats_file=-`, '-f', 'null', '-']);
    const worst = Math.min(...String(stdout).split('\n').filter(Boolean).map((x) => Number(/psnr_avg:([\d.]+|inf)/.exec(x)[1])));
    assert.ok(worst > 40, `${worst} dB`);
  }
});

test('an upright film stays upright, and one stored on its side is turned', async () => {
  const parts = await makeFilm(d, 'upright', [{ name: 'A', seconds: 2 }, { name: 'B', seconds: 2 }]);
  const turned = at('u-turned.mp4');
  const flat = await makePart(at('u-flat.mp4'), { frames: 50, size: '320x180', hue: 50 });
  const { ff } = await import('./deliver-made.mjs');
  await ff(['-display_rotation:v:0', '90', '-i', flat, '-c', 'copy', turned]);
  const files = { [parts[0].scene]: await makePart(at('u1.mp4'), { frames: 50, size: '180x320' }), [parts[1].scene]: turned };
  const v = await makeIt(d, 'upright', { files });
  assert.match(v.film.format, /^180 by 320/);
  assert.match(v.film.parts[1].why, /stored on its side/);
  const s = (await probe(v.film.file)).streams[0];
  assert.deepEqual([s.width, s.height, s.side_data_list?.some((x) => x.rotation) ?? false], [180, 320, false]);
  // Turned the way a player turns it: the same picture as ffmpeg's own turn of the flat one.
  const { stdout } = await ff(['-i', v.film.file, '-i', turned, '-filter_complex', '[0:v]trim=start_frame=50,setpts=PTS-STARTPTS[a];[1:v]setpts=PTS-STARTPTS[b];[a][b]psnr=stats_file=-', '-f', 'null', '-']);
  assert.ok(Number(/psnr_avg:([\d.]+)/.exec(String(stdout))[1]) > 35);
});

test('a file cut0 did not make is never written over, and its own is, unless somebody changed it', async () => {
  const [a] = await makeFilm(d, 'names', [{ name: 'A', seconds: 2 }]);
  const folder = path.join(d.dataDir, 'films', 'names');
  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(path.join(folder, 'Film names.mp4'), 'not cut0\'s');
  const v = await makeIt(d, 'names', { files: { [a.scene]: await makePart(at('n1.mp4'), { frames: 50 }) } });
  assert.equal(path.basename(v.film.file), 'Film names 2.mp4');
  assert.equal(fs.readFileSync(path.join(folder, 'Film names.mp4'), 'utf8'), 'not cut0\'s');
  // Nothing changed: the same film is given again, and nothing is made.
  const again = await act(d, 'make', { project: 'names' });
  assert.equal(again.status, 200);
  assert.match(again.json.line, /^Nothing changed since the film file was made/);
  // Its own file is replaced when the part was exported again.
  await makePart(at('n1.mp4'), { frames: 50, hue: 120 });
  const next = await makeIt(d, 'names');
  assert.equal(next.film.file, v.film.file);
  assert.deepEqual(fs.readdirSync(folder).sort(), ['Film names 2.mp4', 'Film names.mp4']);
  // Changed by somebody: no longer its own.
  fs.appendFileSync(next.film.file, 'x');
  assert.match((await stands(d, 'names')).line, /is not where it was, or was changed/);
  assert.equal(path.basename((await makeIt(d, 'names')).film.file), 'Film names 3.mp4');
});

test('a part with no sound is silent there, and one that says it has several sound tracks is asked about', async () => {
  const parts = await makeFilm(d, 'quiet', [{ name: 'A', seconds: 2 }, { name: 'B', seconds: 2 }, { name: 'C', seconds: 2 }]);
  const files = { [parts[0].scene]: await makePart(at('q1.mp4'), { frames: 50 }), [parts[1].scene]: await makePart(at('q2.mp4'), { frames: 50, sound: null }), [parts[2].scene]: await makePart(at('q3.mp4'), { frames: 50, tracks: 2 }) };
  const r = await act(d, 'make', { project: 'quiet', files });
  assert.deepEqual(kinds(r), [[3, 'tracks']]);
  const v = await makeIt(d, 'quiet', { files, anyway: [parts[2].scene] });
  assert.equal(v.film.parts[1].sound, 'its file has no sound: the film is silent there');
  const x = await wave(v.film.file);
  assert.ok(rms(x, 0.1, 1.9) > -30 && rms(x, 2.1, 3.9) < -80 && rms(x, 4.1, 5.9) > -30);
});

test('a request that names what it does not take, or no part of the film, is refused', async () => {
  for (const [what, body, field] of [['make', { project: 'same', loud: true }, 'loud'], ['make', { project: 'same', without: 'sc1' }, 'without'], ['make', { project: 'same', without: ['sc999'] }, 'without'], ['make', { project: 'same', files: { sc1: 'part.mov' } }, 'files'], ['stop', { project: 'same' }, 'project']]) {
    const r = await act(d, what, body);
    assert.ok(r.status >= 400, `${what} ${JSON.stringify(body)} ${r.text}`);
    assert.equal(r.json.problems?.[0]?.field ?? r.json.field, field, r.text);
  }
  assert.equal((await finished(d, 'same')).status, 'made');
});
