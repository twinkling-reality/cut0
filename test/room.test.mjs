// How full this Mac is: what of a film is footage, a movie of a cut or a working file, which folders are large and since when nothing new came
// in, when the disk is full at the pace of the last day, and that whoever writes large files and the person are told in time.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { promisify } from 'node:util';
import { createRoom, goThrough, littleLine, roomLines, roomNow, shelves, usedPerHour } from '../src/room.mjs';
import { DAEMON, openStore } from '../src/store.mjs';
import { ROOT, boardGet, mint, startTestDaemon, tmpDir, tool, waitFor } from './helpers.mjs';

const HOUR = 3600 * 1000; const DAY = 24 * HOUR; const GB = 1e9; const KB = 1024;
const put = (file, kb, hoursAgo = 0) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, Buffer.alloc(kb * KB, 7)); if (hoursAgo) fs.utimesSync(file, (Date.now() - hoursAgo * HOUR) / 1000, (Date.now() - hoursAgo * HOUR) / 1000); return file; };
const near = (a, kb) => assert.ok(Math.abs(a - kb * KB) <= 0.1 * kb * KB + 64 * KB, `${a / KB} KB, not ${kb}`);

test('what a film holds: its clips, the movies of its cuts, and what was made on the way', (t) => {
  const dir = fs.realpathSync(tmpDir('room')); t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const clips = [put(path.join(dir, 'footage/boat.mov'), 900), put(path.join(dir, 'footage/day 2/pier.mov'), 700)];
  // The original of a clip, which cut0 was never given: it lies among the folders of footage.
  put(path.join(dir, 'footage/full size/boat.mov'), 600);
  const shelf = shelves([path.join(dir, 'footage/day 1'), path.join(dir, 'footage/day 2'), path.join(dir, 'work/clips'), path.join(dir, 'more')], [dir]);
  assert.deepEqual(shelf, [path.join(dir, 'footage')]);
  put(path.join(dir, 'renders/cut-1.mp4'), 400); put(path.join(dir, 'renders/notes.wav'), 100);
  put(path.join(dir, 'work/storm/a/1.png'), 1200); put(path.join(dir, 'work/storm/b/2.png'), 800);
  put(path.join(dir, 'work/old/3.mov'), 500); put(path.join(dir, 'film.tsv'), 1);
  // Two names of one file are one file.
  fs.linkSync(path.join(dir, 'work/old/3.mov'), path.join(dir, 'work/old/3 again.mov'));
  const r = goThrough({ roots: [dir], clips, footage: shelf, movies: [path.join(dir, 'renders')] });
  near(r.footage, 2200); near(r.movies, 400); near(r.working, 2601);
  const at = new Map(r.folders.map((f) => [f.folder, f.bytes]));
  near(at.get('work/storm/a'), 1200); near(at.get('work/storm/b'), 800); near(at.get('work/old'), 500); near(at.get('renders'), 100);
  assert.equal([...at.keys()].some((k) => k.startsWith('footage')), false, 'a folder of clips is no working folder');
  assert.ok(r.folders.every((f, i) => i === 0 || f.bytes <= r.folders[i - 1].bytes), 'the largest first');
  const said = roomLines({ free: 30 * GB, total: 500 * GB, full_in_h: 8, came_in: 0 }, r);
  assert.match(said, /^30 GB of 500 GB are free on this Mac\. At the pace of the last day it is full in about 8 hours\./);
  assert.match(said, /work\/storm\/a/);
  assert.match(said, /cut0 takes none of it away/);
});

test('what came in during the last day counts, whenever the camera wrote it', (t) => {
  const dir = fs.realpathSync(tmpDir('room-day')); t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  put(path.join(dir, 'a.mov'), 500); put(path.join(dir, 'b.mov'), 300, 90 * 24);
  near(goThrough({ roots: [dir] }).day, 800);
  // Looked at three days later nothing of it is of the last day.
  assert.equal(goThrough({ roots: [dir], now: Date.now() + 3 * DAY }).day, 0);
});

test('how fast it goes is told after six hours, and anew once somebody made room', () => {
  const at = (h, free) => [h * HOUR, free * GB];
  assert.equal(usedPerHour([]), null);
  assert.equal(usedPerHour([at(0, 100), at(5, 50)]), null);
  assert.equal(usedPerHour([at(0, 100), at(5, 60), at(10, 50)]) / GB, 0, 'of three the middle one stands for both ends');
  const even = Array.from({ length: 13 }, (_, h) => at(h, 100 - 4 * h));
  assert.ok(Math.abs(usedPerHour(even) / GB - 3.3) < 0.1);
  // A large file that was written and taken away again changes little.
  assert.ok(Math.abs(usedPerHour(even.map(([x, f], i) => [x, i === 6 ? f - 8 * GB : f])) / GB - 3.3) < 0.1);
  assert.equal(usedPerHour([...even, at(13, 200), at(14, 196)]), null);
});

test('there is little room when it is full within a day at that pace, or when nothing large fits any more', (t) => {
  const dir = tmpDir('room-little'); t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const now = Date.now(); const of = (free, kept) => { fs.writeFileSync(path.join(dir, 'room.json'), JSON.stringify(kept ?? {})); return roomNow(dir, { now, at: () => ({ free: free * GB, total: 1000 * GB }) }); };
  const falls = (from, perHour) => ({ free: Array.from({ length: 12 }, (_, i) => [now - (12 - i) * HOUR, (from - i * perHour) * GB]), at: now, films: [{ id: 'a', day: 60 * GB }] });
  assert.deepEqual([of(200).little, of(200).full_in_h, of(200).came_in], [false, null, null]);
  assert.equal(of(8).little, true);
  // Nothing is known yet of the pace: more came into the films in a day than is free.
  assert.equal(of(40, { at: now, films: [{ id: 'a', day: 60 * GB }] }).little, true);
  assert.equal(of(70, { at: now, films: [{ id: 'a', day: 60 * GB }] }).little, false);
  // Once the pace is known it goes by that alone.
  const quick = of(40, falls(90, 4)); assert.equal(quick.little, true); assert.ok(quick.full_in_h >= 9 && quick.full_in_h <= 12, String(quick.full_in_h));
  assert.equal(of(40, falls(41, 0.05)).little, false);
  assert.match(littleLine(quick), /^Only 40 GB are free on this Mac\. At the pace of the last day it is full in about \d+ hours\. .*cut0 kit room$/);
  // A file that cannot be read is as none.
  fs.writeFileSync(path.join(dir, 'room.json'), '{'); assert.equal(roomNow(dir, { now, at: () => ({ free: 200 * GB, total: 1000 * GB }) }).little, false);
});

test('the films are gone through in a process of their own, a folder of two films once, and what was seen is there after a start', async (t) => {
  const dir = fs.realpathSync(tmpDir('room-films')); const data = path.join(dir, 'data'); fs.mkdirSync(data);
  const store = openStore(path.join(data, 'cut0.db'), { key: Buffer.alloc(32, 1) }); t.after(() => { store.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  const one = path.join(dir, 'Harbour'); put(path.join(one, 'boat.mov'), 300); put(path.join(one, 'work/x.png'), 200);
  for (const id of ['harbour', 'harbour-2', 'no-folder']) store.createProject(DAEMON, { id, title: `Made up ${id}` });
  for (const id of ['harbour', 'harbour-2']) store.addFolder(DAEMON, id, { path: one });
  const now = { t: Date.now() }; const free = { n: 300 * GB };
  const make = () => createRoom({ store, dataDir: data, now: () => now.t, at: () => ({ free: free.n, total: 1000 * GB }), second: async () => false });
  const room = make(); await room.look(); const v = await room.view();
  assert.deepEqual([v.read, v.films.map((f) => f.id), v.time_machine, v.little], [true, ['harbour'], false, false]);
  near(v.films[0].footage, 500);
  assert.equal(room.little(), null);
  // While there is enough they are gone through once a day, and once an hour when there is little.
  put(path.join(one, 'new.mov'), 900); now.t += 2 * HOUR; await room.look(); near((await room.view()).films[0].footage, 500);
  free.n = 9 * GB; await room.look(); assert.equal(room.little().free, 9 * GB); near((await make().view()).films[0].footage, 1400);
  await room.stop();
});

test('an agent is told in its brief and by every kit command, the person in the top line, and in Settings what takes it', async (t) => {
  const d = await startTestDaemon('room-told', { backup: false, room: { at: () => ({ free: 9 * GB, total: 500 * GB }), second: async () => false } }); t.after(() => d.stop());
  const folder = path.join(tmpDir('room-told-film'), 'Harbour'); fs.mkdirSync(folder, { recursive: true });
  await promisify(execFile)('ffmpeg', ['-nostdin', '-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc=size=160x90:rate=25:duration=1', path.join(folder, 'boat.mp4')]);
  assert.equal((await tool(d, d.leadToken, 'ingest', { project: 'harbour', folder, title: 'Harbour' })).status, 200); await d.ingest.idle();
  const lane = await mint(d, 'lane-a', ['read', 'propose', 'post']);
  const brief = await tool(d, lane, 'brief', { project: 'harbour' });
  assert.match(JSON.stringify(brief.json), /Only 9\.0 GB are free on this Mac/);
  const view = await waitFor(async () => { const r = await boardGet(d, '/api/board/space'); return r.json.room?.read ? r.json.room : null; }, 'the films were gone through');
  assert.deepEqual([view.little, view.films.map((f) => f.title), view.films.some((f) => 'folders' in f)], [true, ['Harbour'], false]);
});

test('cut0 kit room tells what takes the room in a folder, with no cut0 and no film', async (t) => {
  const dir = fs.realpathSync(tmpDir('room-kit')); t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  put(path.join(dir, 'shots/a.png'), 400);
  const { stdout } = await promisify(execFile)(process.execPath, [path.join(ROOT, 'bin/cut0.mjs'), 'kit', 'room', dir, '--json'], { env: { ...process.env, CUT0_DATA: '' } });
  const r = JSON.parse(stdout); near(r.working, 400); assert.equal(r.folders[0].folder, 'shots'); assert.ok(r.free > 0);
  await assert.rejects(promisify(execFile)(process.execPath, [path.join(ROOT, 'bin/cut0.mjs'), 'kit', 'room', path.join(dir, 'nowhere')]), /There is no folder/);
});
