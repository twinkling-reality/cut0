// What is made again when one part changes, and a film file that is stopped, cut short by a restart, or
// waits for room on the disk.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { tmpDir, waitFor } from './helpers.mjs';
import { makePart, startFilms, makeFilm, pickVersion, act, stands, finished, makeIt, pictureMarks } from './deliver-made.mjs';

let d;
let dir;
let room = 1e12;
let asked = () => {};
before(async () => { dir = tmpDir('deliver-again'); d = await startFilms('deliver-again', { deliver: { free: (to) => { asked(to); return room; }, waitMs: 50 } }); });
after(async () => { await d?.stop(); fs.rmSync(dir, { recursive: true, force: true }); });
const at = (name) => path.join(dir, name);
const film = async (project, list) => {
  const parts = await makeFilm(d, project, list.map((x, i) => ({ name: `Part ${'ABCDEFGH'[i]}`, seconds: (x.frames ?? 100) / 25 })));
  const files = {};
  for (const [i, p] of parts.entries()) files[p.scene] = await makePart(at(`${project}-${i}.mp4`), { frames: 100, hue: i * 70, ...list[i] });
  return { parts, files };
};
test('when one part changes only that part is made again, and every part says where it starts now', async () => {
  const { parts, files } = await film('again', [{}, { settings: ['-bf', '0'] }, {}, {}]);
  const v = await makeIt(d, 'again', { files, phone_mb: 2 });
  assert.deepEqual(v.film.again, { pictures: ['Part A', 'Part B', 'Part C', 'Part D'], phone: ['Part A', 'Part B', 'Part C', 'Part D'], measured: ['Part A', 'Part B', 'Part C', 'Part D'] });
  const marks = await pictureMarks(v.film.file);
  // Part B becomes 1.2 s shorter, exported again.
  await pickVersion(d, 'again', parts[1], [{ asset: parts[1].clip, in: 10, out: 12.8 }]);
  assert.match((await stands(d, 'again')).line, /Part B has another cut in the film now\./);
  const old = await act(d, 'make', { project: 'again' });
  assert.deepEqual(old.json.problems.map((p) => [p.part, p.kind]), [[2, 'older']], 'the file of the version before is not taken for the new one');
  await makePart(files[parts[1].scene], { frames: 70, hue: 200, settings: ['-bf', '0'] });
  const w = await makeIt(d, 'again', { files: { [parts[1].scene]: files[parts[1].scene] } });
  const next = await makeIt(d, 'again', { phone_mb: 2 });
  assert.deepEqual([w.film.again.pictures, w.film.again.measured], [['Part B'], ['Part B']]);
  assert.deepEqual(next.film.again, { pictures: [], phone: ['Part B'], measured: [] });
  assert.deepEqual(next.film.parts.map((p) => [p.name, p.starts_at, p.starts_s]), [['Part A', '0:00', 0], ['Part B', '0:04', 4], ['Part C', '0:07', 6.8], ['Part D', '0:11', 10.8]]);
  const now = await pictureMarks(next.film.file);
  assert.deepEqual([now.slice(0, 100), now.slice(170)], [marks.slice(0, 100), marks.slice(200)], 'the other parts are the very same pictures');
  assert.equal(next.film.file, v.film.file);
  assert.equal((await stands(d, 'again')).film.since.length, 0);
  // What no part uses any more is gone.
  const kept = fs.readdirSync(path.join(d.dataDir, 'deliver', 'again', 'pieces'));
  assert.deepEqual(['part', 'sound', 'black', 'small'].map((k) => kept.filter((f) => f.startsWith(k)).length), [4, 4, 4, 4], kept.join(' '));
});

test('a film file waits while the disk is full and says so, and one that is stopped leaves nothing behind', async () => {
  const { files } = await film('full', [{}, {}]);
  room = 1e9 + 1000;
  assert.equal((await act(d, 'make', { project: 'full', files })).status, 202);
  const waits = await waitFor(async () => { const v = await stands(d, 'full'); return /waits for room/.test(v.doing ?? '') ? v : null; });
  assert.equal(waits.line, 'The film file is being made: waits for room on the disk: what was measured needs 1 MB more than is free.');
  assert.deepEqual(fs.readdirSync(path.join(d.dataDir, 'films', 'full')), []);
  const stopped = await act(d, 'stop', { project: 'full' });
  assert.equal(stopped.json.line, 'Stopped. What was made before is as it was.');
  assert.equal(stopped.json.status, 'none');
  assert.equal((await act(d, 'stop', { project: 'full' })).status, 409);
  assert.equal((await act(d, 'make', { project: 'full' })).status, 202);
  await waitFor(async () => /waits for room/.test((await stands(d, 'full')).doing ?? ''));
  room = 1e12;
  assert.equal((await finished(d, 'full')).status, 'made');
  assert.deepEqual(fs.readdirSync(path.join(d.dataDir, 'films', 'full')), ['Film full.mp4']);
});

test('a film file cut short by a restart is made after it, from what was kept', async () => {
  const { files } = await film('restart', [{ settings: ['-bf', '0'] }, {}]);
  room = 1e9;
  assert.equal((await act(d, 'make', { project: 'restart', files })).status, 202);
  await waitFor(async () => /waits for room/.test((await stands(d, 'restart')).doing ?? ''));
  const dataDir = d.dataDir;
  const folder = path.join(dataDir, 'films', 'restart');
  // A file begun and not finished, as a Mac that loses its power leaves it.
  const left = path.join(folder, '.cut0-0123456789ab.mp4');
  fs.writeFileSync(left, 'half');
  const state = path.join(dataDir, 'deliver', 'restart', 'state.json');
  const s = JSON.parse(fs.readFileSync(state, 'utf8'));
  await d.stop();
  fs.writeFileSync(state, JSON.stringify({ ...s, tmp: [left] }));
  room = 1e12;
  d = await startFilms('deliver-again', { dataDir, deliver: { free: (to) => { asked(to); return room; }, waitMs: 50 } });
  const v = await finished(d, 'restart');
  assert.equal(v.status, 'made', v.line);
  assert.deepEqual(fs.readdirSync(folder), ['Film restart.mp4']);
  assert.equal((await pictureMarks(v.film.file)).length, 200);
  assert.equal((await stands(d, 'again')).status, 'made', 'the films made before are still known');
});

test('a part exported again, or gone, while the film file is made: that film file is not kept, and the part is named', async () => {
  // Where the film goes, room is asked for twice before the parts are put together: for the sound, then for the film.
  let steps = 0;
  for (const [project, then, says] of [
    ['swapped', (file, other) => fs.copyFileSync(other, file), /^Part B was exported again while the film file was being made, so it was not kept/],
    ['lost', (file) => fs.rmSync(file), /^The file of Part B went away while the film file was being made/],
  ]) {
    const { parts, files } = await film(project, [{}, {}, {}]);
    const other = await makePart(at(`${project}-other.mp4`), { frames: 100, hue: 250 });
    const file = files[parts[1].scene];
    const whole = fs.readFileSync(file);
    steps = 0;
    asked = (to) => { if (path.basename(to) !== 'pieces' && ++steps === 2) then(file, other); };
    const r = await act(d, 'make', { project, files });
    assert.equal(r.status, 202, r.text);
    const v = await waitFor(async () => { const x = await stands(d, project); return x.failed ? x : null; });
    assert.match(v.failed, says);
    assert.equal(v.film ?? null, null, 'no film file is left that mixes the two');
    asked = () => {};
    fs.writeFileSync(file, whole);
    const again = await makeIt(d, project, { files });
    assert.equal(again.film.parts.length, 3, 'asked again, it is made');
  }
});

test('a part exported again while the phone copy is made: that copy is not kept, the film file is', async () => {
  const { parts, files } = await film('phoned', [{}, {}, {}]);
  const other = await makePart(at('phoned-other.mp4'), { frames: 100, hue: 250 });
  const file = files[parts[1].scene];
  const out = path.join(d.dataDir, 'films', 'phoned');
  let swapped = false;
  // The film file stands in its place, and the first small part is about to be made.
  asked = (to) => { if (!swapped && path.basename(to) === 'pieces' && fs.existsSync(out) && fs.readdirSync(out).includes('Film phoned.mp4')) { swapped = true; fs.copyFileSync(other, file); } };
  assert.equal((await act(d, 'make', { project: 'phoned', files, phone_mb: 2 })).status, 202);
  const v = await waitFor(async () => { const x = await stands(d, 'phoned'); return x.failed || x.phone ? x : null; });
  asked = () => {};
  assert.ok(swapped);
  assert.equal(v.phone ?? null, null, 'no phone copy is left that mixes the two');
  assert.match(v.failed, /^Part B was exported again while the phone copy was being made, so that copy was not kept: ask for it again\. The film file itself is made\.$/);
  assert.equal(v.film.parts.length, 3);
  assert.deepEqual(fs.readdirSync(out), ['Film phoned.mp4']);
  const again = await makeIt(d, 'phoned', { files, phone_mb: 2 });
  assert.equal(again.phone.of, again.film.id, 'asked again, both are made of the new file');
});
