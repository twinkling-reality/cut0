// What really changed between two versions' movies. Every movie here is made by the test with
// ffmpeg's built-in sources, a few seconds long, in a temp folder.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { hasFfmpeg, hasFilters, makeMovie, reencode } from './movie-compare-made.mjs';
import {
  readMovieSignature, compareSignatures, promisedNotSeen, compareVersionMovies, movieSide,
  PICTURE_CHANGED, DETAIL_CHANGED, CELLS, MAX_READ_FPS, NO_RATE_READ_FPS,
} from '../src/movie-compare.mjs';
import { startTestDaemon, boardGet, mint, tool } from './helpers.mjs';
import { DAEMON } from '../src/store.mjs';

const NEED = ['smptebars', 'testsrc2', 'mandelbrot', 'color', 'colorchart', 'sine', 'drawbox', 'xfade', 'zoompan', 'tpad', 'loop', 'concat'];
const skip = !hasFfmpeg() ? 'ffmpeg or ffprobe is not installed: movie comparison tests skipped.'
  : (() => { const miss = hasFilters(NEED); return miss.length ? `ffmpeg lacks the filters ${miss.join(', ')}: movie comparison tests skipped.` : false; })();

const dir = skip ? null : fs.mkdtempSync(path.join(os.tmpdir(), 'cut0-movie-compare-'));
const movies = {};
const sigs = {};
const sigOf = async (k) => (sigs[k] ??= await readMovieSignature(movies[k]));

// Three shots of two seconds: a busy test picture, a fractal, colour bars; each with its own tone.
const BUSY = { pic: 'busy', s: 2, tone: 220 };
const FRACTAL = { pic: 'fractal', s: 2, tone: 330 };
const BARS = { pic: 'bars', s: 2, tone: 440 };
const same3 = (ids = ['s1', 's2', 's3']) => ids.map((id, i) => ({ id, old: [2 * i, 2 * i + 2], new: [2 * i, 2 * i + 2], expect: 'same' }));

test.before(() => {
  if (skip) return;
  movies.a = makeMovie(dir, 'a', [BUSY, FRACTAL, BARS]);
  movies.again = reencode(dir, movies.a, 'again', 32);
  movies.replaced = makeMovie(dir, 'replaced', [BUSY, { pic: 'red', s: 2, tone: 330 }, BARS]);
  movies.moved = makeMovie(dir, 'moved', [FRACTAL, BUSY, BARS]);
  movies.marked = makeMovie(dir, 'marked', [BUSY, { ...FRACTAL, mark: [0, 2] }, BARS]);
  movies.quiet = makeMovie(dir, 'quiet', [BUSY, { ...FRACTAL, quiet: [0.5, 1.5] }, BARS]);
  movies.longer = makeMovie(dir, 'longer', [BUSY, FRACTAL, BARS, { pic: 'blue', s: 1, tone: 550 }]);
  movies.dissolve = makeMovie(dir, 'dissolve', [BUSY, BARS], { dissolveAfter: 0.5 });
  movies.cut = makeMovie(dir, 'cut', [BUSY, BARS]);
  movies.move = makeMovie(dir, 'move', [{ pic: 'chart', s: 3, move: true }]);
  movies.hold = makeMovie(dir, 'hold', [{ pic: 'chart', s: 3, still: true }]);
  movies.title = makeMovie(dir, 'title', [{ pic: 'chart', s: 3, still: true, mark: [1, 2] }]);
});
test.after(() => { if (dir) fs.rmSync(dir, { recursive: true, force: true }); });

test('identical movies and the same picture encoded again are not changed', { skip }, async () => {
  const a = await sigOf('a');
  const self = compareSignatures(a, a);
  assert.equal(self.one_clock, true);
  assert.equal(self.pairs[0].verdict, 'same');
  const again = compareSignatures(a, await sigOf('again'));
  assert.equal(again.pairs[0].verdict, 'same', JSON.stringify(again.pairs[0]));
  assert.ok(again.pairs[0].worst.picture < PICTURE_CHANGED / 2, `re-encode picture ${again.pairs[0].worst.picture}`);
  assert.ok(again.pairs[0].worst.detail < DETAIL_CHANGED, `re-encode detail ${again.pairs[0].worst.detail}`);
  assert.ok(again.pairs[0].worst.sound_db < 2, `re-encode sound ${again.pairs[0].worst.sound_db}`);
  const paired = compareSignatures(a, await sigOf('again'), { pairs: same3() });
  assert.deepEqual(paired.pairs.map((p) => p.verdict), ['as_said', 'as_said', 'as_said']);
  assert.deepEqual(paired.uncovered, []);
  assert.deepEqual(paired.gone, []);
});

test('one shot replaced: changed and not said comes first, in both clocks, by the whole picture', { skip }, async () => {
  const r = compareSignatures(await sigOf('a'), await sigOf('replaced'), { pairs: same3() });
  assert.equal(r.pairs[0].id, 's2');
  assert.equal(r.pairs[0].verdict, 'changed_not_said');
  assert.equal(r.changed_not_said, 1);
  const st = r.pairs[0].stretches.find((x) => x.by.includes('picture'));
  assert.ok(st && st.new[0] < 2.2 && st.new[1] > 3.8 && st.old[0] < 2.2, JSON.stringify(st));
  assert.deepEqual(r.pairs.slice(1).map((p) => p.verdict), ['as_said', 'as_said']);
  // A change the agent meant (not a shot row) makes the pair expected to change.
  const meant = compareSignatures(await sigOf('a'), await sigOf('replaced'), { pairs: same3(), meant: [{ from_s: 2, to_s: 4, what: 'new middle shot' }] });
  assert.equal(meant.changed_not_said, 0);
  assert.equal(meant.pairs.find((p) => p.id === 's2').meant, 'new middle shot');
});

test('a shot moved in time is compared with itself; pairs on one clock would call it changed', { skip }, async () => {
  const a = await sigOf('a');
  const moved = await sigOf('moved');
  const right = [
    { id: 'busy', old: [0, 2], new: [2, 4], expect: 'same' },
    { id: 'fractal', old: [2, 4], new: [0, 2], expect: 'same' },
    { id: 'bars', old: [4, 6], new: [4, 6], expect: 'same' },
  ];
  const r = compareSignatures(a, moved, { pairs: right });
  assert.deepEqual(r.pairs.map((p) => p.verdict), ['as_said', 'as_said', 'as_said'], JSON.stringify(r.pairs.map((p) => [p.id, p.stretches])));
  // The list said the moved shots changed: the picture is the same, so it is said and not changed.
  const saidChanged = compareSignatures(a, moved, { pairs: right.map((p) => (p.id === 'bars' ? p : { ...p, expect: 'changed' })) });
  assert.equal(saidChanged.said_not_changed, 2);
  assert.equal(saidChanged.pairs[0].verdict, 'said_not_changed');
  // Pairs by clock instead of by shot: the same seconds hold other shots.
  const byClock = compareSignatures(a, moved, { pairs: same3() });
  assert.equal(byClock.changed_not_said, 2);
});

test('a thin mark over two seconds: caught by the detail measure, missed by the whole picture', { skip }, async () => {
  const r = compareSignatures(await sigOf('a'), await sigOf('marked'), { pairs: same3() });
  const p = r.pairs[0];
  assert.equal(p.id, 's2');
  assert.equal(p.verdict, 'changed_not_said');
  assert.ok(p.worst.picture < PICTURE_CHANGED, `whole picture ${p.worst.picture} must miss the mark`);
  assert.ok(p.worst.detail > DETAIL_CHANGED, `detail ${p.worst.detail} must catch the mark`);
  assert.deepEqual([...new Set(p.stretches.flatMap((s) => s.by))], ['detail']);
});

test('sound dropped on a stretch is caught by the sound measure only', { skip }, async () => {
  const r = compareSignatures(await sigOf('a'), await sigOf('quiet'), { pairs: same3() });
  const p = r.pairs[0];
  assert.equal(p.id, 's2');
  assert.equal(p.verdict, 'changed_not_said');
  assert.equal(p.stretches.length, 1);
  assert.deepEqual(p.stretches[0].by, ['sound']);
  assert.ok(Math.abs(p.stretches[0].new[0] - 2.5) < 0.15 && Math.abs(p.stretches[0].new[1] - 3.5) < 0.15, JSON.stringify(p.stretches[0]));
  // The caller can leave sound out of a pair (a music bed that runs under moved shots).
  const noSound = compareSignatures(await sigOf('a'), await sigOf('quiet'), { pairs: same3().map((x) => ({ ...x, sound: false })) });
  assert.equal(noSound.changed_not_said, 0);
});

test('different lengths with no pairs: the answer asks for pairs; with pairs, the new end is new or uncovered', { skip }, async () => {
  const r = compareSignatures(await sigOf('a'), await sigOf('longer'));
  assert.equal(r.needs_pairs, true);
  assert.match(r.line, /give pairs/);
  const paired = compareSignatures(await sigOf('a'), await sigOf('longer'), { pairs: same3() });
  assert.equal(paired.uncovered.length, 1);
  assert.ok(Math.abs(paired.uncovered[0][0] - 6) < 0.1, JSON.stringify(paired.uncovered));
  const withNew = compareSignatures(await sigOf('a'), await sigOf('longer'), { pairs: [...same3(), { id: 'end', new: [6, 7], expect: 'new' }] });
  assert.deepEqual(withNew.uncovered, []);
  // Old stretches no pair took over are gone.
  const gone = compareSignatures(await sigOf('a'), await sigOf('longer'), { pairs: same3().slice(0, 2) });
  assert.ok(gone.gone.some((g) => Math.abs(g[0] - 4) < 0.1), JSON.stringify(gone.gone));
});

test('a finished piece the movie before showed and the new one does not is piece_missing', { skip }, async () => {
  const piece = { from_s: 2, to_s: 4, file: 'pieces/middle-with-title.mov', what: 'middle with its title' };
  const r = compareSignatures(await sigOf('marked'), await sigOf('a'), { pairs: same3(), pieces: { old: [piece], new: [piece] } });
  assert.equal(r.piece_missing.length, 1);
  assert.equal(r.piece_missing[0].listed, true);
  assert.equal(r.pairs[0].verdict, 'changed_not_said');
  assert.equal(r.pairs[0].piece, 'middle with its title');
  // The row pair under the piece is not compared twice.
  assert.equal(r.pairs.filter((p) => p.new[0] === 2).length, 1);
  const kept = compareSignatures(await sigOf('marked'), await sigOf('marked'), { pairs: same3(), pieces: { old: [piece], new: [piece] } });
  assert.equal(kept.piece_missing.length, 0);
});

test('what a list promises: a dissolve, a moving reframe, a title; seen and not seen', { skip }, async () => {
  const twoShots = [{ id: 's1', from_s: 0, to_s: 2, transition_out: { kind: 'dissolve', frames: 12 } }, { id: 's2', from_s: 2, to_s: 4 }];
  const dis = promisedNotSeen(await sigOf('dissolve'), { shots: twoShots });
  assert.equal(dis.promised_seen.length, 1, JSON.stringify(dis));
  assert.equal(dis.promised_not_seen.length, 0);
  const cut = promisedNotSeen(await sigOf('cut'), { shots: twoShots });
  assert.equal(cut.promised_not_seen.length, 1, JSON.stringify(cut));
  assert.equal(cut.promised_not_seen[0].kind, 'dissolve');
  assert.equal(cut.promised_not_seen[0].at_s, 2);

  const moveShot = { shots: [{ id: 'm', from_s: 0, to_s: 3, reframe: [{ at_s: 0, y: 0.4 }, { at_s: 3, y: 0.6 }] }] };
  assert.equal(promisedNotSeen(await sigOf('move'), moveShot).promised_seen.length, 1);
  const hold = promisedNotSeen(await sigOf('hold'), moveShot);
  assert.equal(hold.promised_not_seen.length, 1);
  assert.equal(hold.promised_not_seen[0].kind, 'reframe_move');

  const titles = { titles: [{ from_s: 1, to_s: 2, what: 'place name' }] };
  const t = promisedNotSeen(await sigOf('title'), titles);
  assert.equal(t.promised_seen.length, 1, JSON.stringify(t));
  const noTitle = promisedNotSeen(await sigOf('hold'), titles);
  assert.equal(noTitle.promised_not_seen.length, 1, JSON.stringify(noTitle));
  assert.equal(noTitle.promised_not_seen[0].kind, 'title');
  // A title over a picture that changes under it is not measurable and is left out.
  assert.equal(promisedNotSeen(await sigOf('a'), { titles: [{ from_s: 1.5, to_s: 2.5 }] }).not_measured[0].kind, 'title');

  // Fixed scale and speed are said to be not measurable, never guessed.
  const nm = promisedNotSeen(await sigOf('cut'), { shots: [{ id: 'z', from_s: 0, to_s: 2, scale: 120, speed: 50 }, { id: 'y', from_s: 2, to_s: 4 }] });
  assert.deepEqual(nm.not_measured.map((x) => x.kind).sort(), ['scale', 'speed']);
  assert.equal(nm.promised_not_seen.length, 0);
});

test('a movie that gives no frame rate is reported with none: the reading rate keeps its own name', () => {
  // A made-up signature, two flat seconds read at the no-rate sampling rate; no movie is needed.
  const frames = 2 * NO_RATE_READ_FPS;
  const flat = (n) => new Uint8Array(n * CELLS).fill(100);
  const noRate = { duration_s: 2, native_fps: null, read_fps: NO_RATE_READ_FPS, frames, coarse: flat(frames), fine: flat(frames), sound: null };
  assert.deepEqual(movieSide(noRate), { duration_s: 2, fps: null, read_fps: NO_RATE_READ_FPS, frames, sound_channels: 0 });
  // A list's dissolve frames cannot become seconds without the movie's own rate: not measured, said why.
  const shots = [{ id: 's1', from_s: 0, to_s: 1, transition_out: { kind: 'dissolve', frames: 12 } }, { id: 's2', from_s: 1, to_s: 2 }];
  const r = promisedNotSeen(noRate, { shots });
  assert.equal(r.promised_seen.length + r.promised_not_seen.length, 0);
  assert.equal(r.not_measured[0].kind, 'dissolve');
  assert.match(r.not_measured[0].reason, /no frame rate/);
  // A movie with its own rate keeps it, even when it is read at fewer frames a second.
  const fast = { ...noRate, native_fps: 60, read_fps: MAX_READ_FPS };
  assert.equal(movieSide(fast).fps, 60);
  assert.equal(movieSide(fast).read_fps, MAX_READ_FPS);
});

test('the follower call stores once per pair of movie states; board and door read the stored result', { skip }, async () => {
  const d = await startTestDaemon('movie-compare');
  try {
    d.store.createProject(DAEMON, { id: 'reel', title: 'Reel' });
    const before = await boardGet(d, '/api/board/movie-compare?project=reel&version=b2');
    assert.equal(before.status, 200, before.text);
    assert.equal(before.json.stored, false);
    const args = {
      version: 'b2', before: 'b1', oldMovie: movies.a, newMovie: movies.replaced, pairs: same3(),
      shots: [{ id: 's1', from_s: 0, to_s: 2, transition_out: { kind: 'dissolve', frames: 12 } }, { id: 's2', from_s: 2, to_s: 4 }, { id: 's3', from_s: 4, to_s: 6 }],
    };
    const first = await compareVersionMovies(d.store, 'reel', args);
    assert.equal(first.stored, false);
    assert.equal(first.changed_not_said, 1);
    assert.equal(first.promised_not_seen.length, 1);
    const second = await compareVersionMovies(d.store, 'reel', args);
    assert.equal(second.stored, true);
    assert.equal(second.key, first.key);
    const board = await boardGet(d, '/api/board/movie-compare?project=reel&version=b2');
    assert.equal(board.status, 200, board.text);
    assert.equal(board.json.stored, true);
    assert.equal(board.json.pairs[0].verdict, 'changed_not_said');
    const tok = await mint(d, 'editor', ['read']);
    const door = await tool(d, tok, 'read', { uri: 'cut0://movie-compare/reel/b2' });
    assert.equal(door.status, 200, door.text);
    assert.match(door.text, /changed_not_said/);
    // A movie file that changed on disk is measured again.
    const later = new Date(Date.now() + 5000);
    fs.utimesSync(movies.replaced, later, later);
    assert.equal((await compareVersionMovies(d.store, 'reel', args)).stored, false);
  } finally {
    await d.stop();
  }
});
