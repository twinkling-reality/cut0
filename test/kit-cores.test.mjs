// What somebody waits for is not made on the slow cores: the commands of the film kit, a version made to play, and the
// clips with and without a technique. Each program that is started tells here at what priority it runs.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { mint, startTestDaemon, tmpDir, tool } from './helpers.mjs';
import { DAEMON, extractorActor } from '../src/store.mjs';
import { FPS, kitFilmFolder, listOf, runKit } from './kit-film.mjs';
import { layOf, planOf } from '../src/without-it.mjs';
import { createWithout } from '../src/without-made.mjs';
import { createVersionMovies } from '../src/version-movie.mjs';
import { openGate } from '../src/heavy/gate.mjs';
import { soundOf } from '../src/sound-picture.mjs';
import { levelOf } from '../src/ingest/scheduler.mjs';
import { qosNow, setQos } from '../src/media.mjs';

setQos('tier'); // as cut0 has them: kit-film.mjs asks for none
const TASKPOLICY = '/usr/sbin/taskpolicy';
const skip = fs.existsSync(TASKPOLICY) ? false : 'no taskpolicy here';
const root = tmpDir('kit-cores');
const log = path.join(root, 'priorities');
const old = process.env.PATH;
let film = null;
before(() => {
  film = kitFilmFolder({ Opening: ['white', 'gray'], Ending: ['blue', 'yellow'] });
  const real = execFileSync('/usr/bin/which', ['ffmpeg'], { encoding: 'utf8' }).trim();
  const bin = path.join(root, 'bin');
  fs.mkdirSync(bin, { recursive: true });
  fs.writeFileSync(path.join(bin, 'ffmpeg'), `#!/bin/zsh -f\n/bin/ps -o pri= -p $$ >> ${JSON.stringify(log)}\nexec ${JSON.stringify(real)} "$@"\n`, { mode: 0o755 });
  process.env.PATH = `${bin}:${old}`;
});
after(() => { process.env.PATH = old; });
// The priority of a program under a clamp that keeps it from most of the cores, and those seen since the last look.
const slow = (clamp = 'background') => Number(execFileSync(TASKPOLICY, ['-c', clamp, 'nice', '-n', '10', '/bin/zsh', '-fc', '/bin/ps -o pri= -p $$'], { encoding: 'utf8' }));
const seen = () => { const all = fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split(/\s+/).filter(Boolean).map(Number) : []; fs.rmSync(log, { force: true }); return all; };
const free = (what, than = slow('utility')) => { const all = seen(); assert.ok(all.length > 0, `${what} starts ffmpeg`); assert.ok(Math.min(...all) > than, `${what} ran at ${all.join(' ')}, and ${than} is held to few cores`); };

test('every command of the kit runs on all cores that are free', { skip }, () => {
  const ran = (args) => { const r = runKit(args); assert.equal(r.code, 0, r.err); };
  ran(['send', film, '--name', 'cut-1', '--told', 'Four colours over one song.']);
  free('kit send');
  const list = path.join(root, 'quieter.tsv');
  fs.writeFileSync(list, fs.readFileSync(path.join(film, 'film/v1/ENDING.tsv'), 'utf8').replace(/song\.m4a\t(.*)\t0\t/, (all) => all.replace(/\t0\t$/, '\t-9\t')));
  ran(['try', film, '--part', 'Ending', '--name', 'quieter', '--why', 'The song lies under the blue here, not over it.', '--list', list]);
  free('kit try');
  ran(['export', film, '--name', 'whole', '--res', '720p']);
  free('kit export');
});

test('a version made to play, and a cut with and without a technique, run there too', { skip }, async () => {
  const dir = path.join(root, 'data');
  const levels = [];
  const list = path.join(film, 'film/v1/OPENING.tsv');
  const store = { getAsset: () => null, assetPaths: () => [], db: { prepare: () => ({ all: () => [], get: () => null }) } };
  const v = { play: null, made: [], list, fps: FPS, rate: String(FPS), shots: [], root: film, size: { width: 320, height: 180 }, partsDir: path.dirname(list) };
  const movies = createVersionMovies({ store, dataDir: dir, at: () => v, previews: { silent: () => null, fileFor: () => null }, render: async (from, to) => { levels.push(qosNow()); fs.writeFileSync(to, ''); } });
  movies.ask('made', {});
  while (movies.busy()) await new Promise((go) => setTimeout(go, 5));
  assert.deepEqual(levels, ['nice']);

  const of = (c, from, at, end, more = {}) => ({ file: path.join(film, 'Footage', `${c}.mp4`), src_in: from, rec_in: at * FPS, rec_out: end * FPS, speed: 100, ...more });
  const song = path.join(film, 'song.m4a');
  const rows = [{ kind: 'pic', ...of('white', 0, 0, 2), lane: 0, level_db: -96, trans_out: 'cut' }, { kind: 'pic', ...of('gray', 0, 2, 8), lane: 0, level_db: -96, trans_out: 'cut' }, { kind: 'snd', ...of('white', 0, 0, 8), file: song, lane: -1, level_db: -12, role: 'music' }];
  const lay = layOf([{ from: 0, rows }], FPS);
  const plan = planOf('hold', lay, { at: 2 * FPS }, { lasts: () => 60 });
  assert.equal(plan.none, undefined);
  seen();
  await createWithout({ dataDir: dir, heavy: openGate }).make({ plan, lay, size: { width: 320, height: 180 } });
  free('With and Without');
  await soundOf(song, 0, 2);
  free('the picture of a sound');
});

test('the film file that was asked for is not made as work nobody waits for', () => {
  assert.equal(levelOf({ kind: 'deliver', tier: 2 }), 'nice');
  assert.equal(levelOf({ kind: 'loudness', tier: 2 }), 'nice', 'a first cut is mixed by it');
  assert.equal(levelOf({ kind: 'prints', tier: 2 }), 'background');
});

test('a preview that an agent asks for is made on them too, once the Mac has room for it', { skip }, async (t) => {
  const d = await startTestDaemon('cores-preview', { footage: [film], workFolders: false, claudeCode: false, fcpWatch: false, loadLimit: Infinity });
  t.after(() => d.stop());
  d.store.createProject(DAEMON, { id: 'made', title: 'Made up' });
  const asset = 'a0000000000000001';
  d.store.recordAsset(extractorActor('probe', 'made', 'test'), 'made', { id: asset, path: fs.realpathSync(path.join(film, 'Footage/white.mp4')), type: 'video', probe: { duration: 8, width: 320, height: 180, rate: String(FPS) } });
  seen();
  const token = await mint(d, 'cutter', ['read', 'propose', 'post']);
  const ask = () => tool(d, token, 'preview', { project: 'made', recipe: 'range', of: { asset, in: 0, out: 2 } });
  assert.ok([200, 201, 202].includes((await ask()).status));
  await d.previews.idle();
  assert.equal((await ask()).json.status, 'ready');
  free("an agent's preview");
});
