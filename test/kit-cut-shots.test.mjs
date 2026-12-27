// What there is of a cut once it is made (src/kit/cut-shots.mjs): a page of pictures of it, two of each shot with their time
// in the film, that comes with the answer of the command that made it; and the finished file under the name the person asked
// for, with a plain list of its shots beside it, over nothing that is there.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { change, FPS, kitFilmFolder, light, runKit } from './kit-film.mjs';
import { dropHeld } from '../src/kit/pages.mjs';
import { listOfShots, pagesOfCut, shotsOf } from '../src/kit/cut-shots.mjs';

const kit = (...args) => { const r = runKit(args); assert.equal(r.code, 0, r.err); return r.out; };
const film = kitFilmFolder({ Opening: ['white', 'gray'], Ending: ['blue'] });

test('a cut that is made comes with a page of how it looks', () => {
  const out = JSON.parse(kit('preview', film, '--name', 'cut-1', '--json')); const [page, more] = out.pages;
  assert.equal(more, undefined); assert.equal(page.file, path.join(film, 'frames', 'cut-1-1.jpg')); assert.equal(page.stills, 6, 'two of each shot');
  assert.match(out.line, /^How it looks, two stills of each shot with their time in the film: .*frames\/cut-1-1\.jpg\. Look at it before you say it is ready\.$/m);
  // What stands on it is what is in the movie: white, white, gray, gray, blue, blue, in their order.
  const [w, h] = execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'stream=width,height', '-of', 'csv=p=0', page.file], { encoding: 'utf8' }).trim().split(',').map(Number); assert.ok(w <= 1948 && h <= 1880);
  const at = (i) => execFileSync('ffmpeg', ['-nostdin', '-v', 'error', '-i', page.file, '-vf', `crop=100:60:${i * 324 + 150}:90,scale=1:1,format=gray`, '-f', 'rawvideo', '-'])[0];
  const l = [0, 1, 2, 3, 4, 5].map(at); assert.ok(l[0] > 225 && l[1] > 225 && Math.abs(l[2] - 128) < 14 && Math.abs(l[3] - 128) < 14 && l[4] < 60 && l[5] < 60, l.join());
  // Made again with nothing changed, the page stands; with a shot changed, it is another.
  const made = () => fs.statSync(page.file).mtimeMs; const first = made();
  change(path.join(film, 'film/v1/ENDING.tsv'), (rows) => rows.map((r) => (r.kind === 'pic' ? { ...r, file: 'Footage/yellow.mp4', note: 'yellow, 1-3 | the sun | comes out' } : r)));
  kit('preview', film, '--name', 'cut-1'); assert.notEqual(made(), first); assert.ok(at(4) > 180, 'the new shot is on it');
});

test('a cut that shows what is held back by now is on its page without those seconds, and its shots are named', async () => {
  const parts = [{ name: 'Opening', frames: 4 * FPS }, { name: 'Ending', frames: 2 * FPS }]; const movie = JSON.parse(kit('preview', film, '--name', 'cut-9', '--json')).preview.path; const last = path.parse(shotsOf(film, parts)[2].clip).name;
  const page = async (held, more = {}) => { const folder = fs.mkdtempSync(path.join(film, 'pages-')); const store = { assetsAt: (f) => [path.parse(f).name], heldOf: (m) => held[m] ?? null }; const r = await pagesOfCut(film, { name: 'cut-9', movie, parts, seconds: 6, folder, store, ...more }); const kept = path.join(folder, '.pages.json'); return { r, shows: fs.existsSync(kept) ? Object.values(JSON.parse(fs.readFileSync(kept, 'utf8'))).flatMap((p) => p.shows.map(([m, t]) => [m, t])) : [] }; };
  const open = await page({}); assert.deepEqual(open.shows, [['white', [1.4, 2.6]], ['gray', [1.4, 2.6]], [last, [1.4, 2.6]]]);
  const part = await page({ gray: [[2, 9]], [last]: [[5, 6]] }); assert.deepEqual(part.shows, [['white', [1.4, 2.6]], ['gray', [1.4]], [last, [1.4, 2.6]]]); assert.deepEqual([open.r.held, part.r.held], [[], [{ part: 'Opening', row: 'V2' }]]);
  const whole = await page({ white: true, gray: [[0, 1.2]] }); assert.deepEqual(whole.shows, [['gray', [1.4, 2.6]], [last, [1.4, 2.6]]]); assert.deepEqual(whole.r.held.map((s) => s.row), ['V1', 'V2']);
  const only = await page({ white: true }, { only: [{ part: 'Opening', row: 'V1' }] }); assert.deepEqual([only.shows, only.r.pages, only.r.held.length], [[], [], 1]);
});

test('a page of a cut goes when a clip in it is held back', () => {
  const folder = path.join(film, 'frames'); const kept = path.join(folder, '.pages.json'); const v = JSON.parse(fs.readFileSync(kept, 'utf8'));
  const { shows } = v['cut-1-1.jpg'];
  assert.deepEqual(shows, [[null, [1.4, 2.6, 1.4, 2.6, 1.4, 2.6], null]], 'written down by the seconds of the clips, not of the film'); shows[0][0] = 'aSHOWN'; fs.writeFileSync(kept, JSON.stringify(v));
  assert.equal(dropHeld(folder, (m) => (m === 'aSHOWN' ? [[4, 5]] : null)), 0, 'seconds of it that are not in the cut'); assert.ok(fs.existsSync(path.join(folder, 'cut-1-1.jpg')));
  assert.equal(dropHeld(folder, (m) => (m === 'aSHOWN' ? [[2, 2.7]] : null)), 1); assert.ok(!fs.existsSync(path.join(folder, 'cut-1-1.jpg')));
});

test('the finished film goes where they asked, with its shots beside it, and over nothing', () => {
  const to = path.join(film, 'cuts', 'cut-1.mp4'); const out = JSON.parse(kit('export', film, '--to', to, '--res', '720p', '--json'));
  assert.deepEqual([out.out_path, out.list_path], [to, path.join(film, 'cuts', 'cut-1.tsv')]); assert.equal(light(to).length, 6 * FPS);
  assert.equal(fs.readFileSync(out.list_path, 'utf8'), ['n\tfilm_from\tfilm_to\tclip\tclip_from\tclip_to\tspeed\twhy', '1\t0\t2\twhite.mp4\t1\t3\t100\tThe white one.', '2\t2\t4\tgray.mp4\t1\t3\t100\tThe gray one.', '3\t4\t6\tyellow.mp4\t1\t3\t100\tthe sun | comes out', ''].join('\n'));
  assert.equal(fs.existsSync(path.join(film, 'exports', 'cut-1.mp4')), false, 'it is there once');
  const was = fs.statSync(to).mtimeMs; const again = runKit(['export', film, '--to', to]); assert.equal(again.code !== 0, true); assert.match(again.err, /cut-1\.mp4 is there already, and cut0 writes over no film that was finished\. Nothing was made\./); assert.equal(fs.statSync(to).mtimeMs, was);
  fs.rmSync(to); assert.match(runKit(['export', film, '--to', to]).err, /cut-1\.tsv is there already/);
  assert.match(runKit(['export', film, '--to', path.join(film, 'cuts', 'cut-2.avi')]).err, /--to is a file that ends in \.mp4 or \.mov/); assert.match(runKit(['export', film, '--to', path.join(film, 'cuts', 'cut-2.mp4'), '--codec', 'prores']).err, /--to is a file that ends in \.mov/);
});

test('the list says a shot at another speed and leaves the black out', () => {
  change(path.join(film, 'film/v1/OPENING.tsv'), (rows) => rows.map((r) => (r.row === 'V1' ? { ...r, kind: 'gap', file: '', src_in: '', src_out: '', note: 'something of the sea' } : r.row === 'V2' ? { ...r, speed: 50, src_out: 2, note: 'gray, 1-2, speed 50' } : r)));
  const shots = shotsOf(film, [{ name: 'Opening', frames: 4 * FPS }, { name: 'Ending', frames: 2 * FPS }]);
  assert.deepEqual(listOfShots(shots).split('\n').slice(1, 3), ['1\t2\t4\tgray.mp4\t1\t2\t50\t', '2\t4\t6\tyellow.mp4\t1\t3\t100\tthe sun | comes out']);
});
