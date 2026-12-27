// `cut0 kit song`: a song of the film at a length, as it is asked for in the film's folder. The song is made for it
// (src/song-cut-songs.mjs), so where its chorus begins and where its last chord falls is known.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { runKit } from './kit-film.mjs';
import { tempDir } from './temp-folder.mjs';
import { parseEditTableTsv, EDIT_TABLE_COLUMNS } from '../src/edit-table-parse.mjs';
import { rowsOfSong } from '../src/kit/song-cut.mjs';
import { contentId } from '../src/media.mjs';
import { writeWav } from '../src/music-eval.mjs';
import { samplesOf } from '../src/song-cut-signal.mjs';
import { composeSong, renderSong } from '../src/song-cut-songs.mjs';
import { DAEMON, extractorActor, openStore } from '../src/store.mjs';

const P = 'harbour'; const RATE = 48000;
const song = composeSong({ name: 'short', seed: 5, bpm: 120, key: 48, feel: 'live', ends: 'chord', plan: [['intro', 4, 0.4, ['piano:arp', 'drums:hats']], ...[1, 2].flatMap(() => [['verse', 8, 0.5, ['piano:arp', 'bass:held', 'drums:rock']], ['chorus', 8, 1, ['piano:pulse', 'strings:held', 'bass:eights', 'drums:rock'], 'lift']]), ['end', 1, 0.8, ['piano:held', 'strings:held', 'bass:held']]].map(([label, bars, energy, parts, prog]) => ({ label, bars, energy, parts, ...(prog ? { prog } : {}) })) });
const root = fs.realpathSync(tempDir('cut0-kit-song-')); const dir = path.join(root, 'film'); const data = path.join(root, 'data'); fs.mkdirSync(dir); fs.mkdirSync(data); const file = path.join(dir, 'lantern.wav'); writeWav(file, renderSong(song, { rate: RATE }), RATE); const { id } = await contentId(file);
const at = (fn) => { const store = openStore(path.join(data, 'cut0.db')); try { return fn(store); } finally { store.close(); } };
at((store) => {
  store.createProject(DAEMON, { id: P, title: 'Harbour' }); store.recordAsset(extractorActor('probe', 'made', 'test'), P, { id, path: file, type: 'audio', probe: { duration: song.seconds, audio: 'pcm_s16le' } });
  const { bars, sections } = song.truth; store.observe(store.startRun(extractorActor('music', 'made', 'test'), P, { asset: id }), [{ name: 'music.tempo', value: { bpm: 120, confidence: 0.9, meter: 4, curve: [], no_beat: null } }, { name: 'music.beats', value: { beats: bars.flatMap((b) => b.beats), downbeats: bars.map((b) => b.t), meter: 4 } }, ...sections.map((s) => ({ name: 'music.section', about: { asset: id, in: String(s.from), out: String(s.to) }, value: { confidence: 0.8, level_db: -14 } }))].map((x) => ({ about: { asset: id }, ...x })));
});
const run = (...args) => { const { code, out, err } = runKit(['song', dir, '--project', P, '--data', data, ...args]); return { status: code, stdout: out ?? '', stderr: err ?? '' }; }; const json = (...args) => { const out = run(...args, '--json'); assert.equal(out.status, 0, out.stderr); return JSON.parse(out.stdout); };
const chorus = song.truth.sections.filter((s) => s.label === 'chorus').map((s) => s.from);

test('the ways to a length are said in few lines, each with its joins, what is left out and how likely it is heard', () => {
  const out = run('--length', '45', '--big-at', '24'); assert.equal(out.status, 0, out.stderr); const said = out.stdout; assert.match(said, /^lantern\.wav \(1:\d\d\.\d\) to 45\.0 s, big at 24\.0 s, over on its own last chord: (one way\.|\d ways, )/); assert.match(said, /\n1 {2}4\d\.\d s.*; big at 2\d\.\d s.*, where the song is at \d.*; its last chord at \d/); assert.match(said, /\n {3}join at \d.*: from .* of the song to .*, the same music there for \d+ s; (nothing should|most likely nothing|it may) /); assert.match(said, /\n {3}left out: /); assert.ok(said.length < 3000, `${said.length} characters`); assert.ok(!fs.existsSync(path.join(dir, 'music')), 'to ask makes nothing');
  assert.match(said, /To make the file and its row for the list: cut0 kit song .* --length 45 --big-at 24 --use 1\n$/);
});

test('the way that is used becomes a file of that length and a row that a list takes, and used again it is the same file', async () => {
  const out = json('--length', '0:45', '--use', '1'); const [w] = out.ways; const made = path.join(dir, w.file); assert.match(w.file, /^music\/lantern-\d+_\d+s\.wav$/); const x = await samplesOf(made, { rate: RATE }); assert.ok(Math.abs(x[0].length / RATE - w.seconds) < 0.002);
  const { rows } = parseEditTableTsv(`${EDIT_TABLE_COLUMNS.join('\t')}\n${w.rows[0]}\n`); assert.equal(rows.length, 1); assert.equal(rows[0].kind, 'snd'); assert.equal(rows[0].role, 'music'); assert.equal(rows[0].file, w.file); assert.equal(rows[0].media, (await contentId(made)).id); assert.ok(Math.abs(rows[0].rec_out - rows[0].rec_in - w.seconds * (24000 / 1001)) <= 0.5);
  // From the song itself: each on a picture, one going into the other just before the join, and each piece where the song plays it.
  const own = parseEditTableTsv(`${EDIT_TABLE_COLUMNS.join('\t')}\n${w.rows_of_the_song.join('\n')}\n`).rows; assert.equal(own.length, w.pieces.length); own.forEach((r, i) => { assert.equal(r.media, id); if (i) { const join = own[i - 1].rec_out; assert.equal(r.rec_in, join - 1, 'one goes into the other over a picture'); assert.equal(Number(r.fade_in), 1); assert.equal(Number(own[i - 1].fade_out), 1); assert.ok(join / (24000 / 1001) <= w.pieces[i].at_s + 1e-6 && w.pieces[i].at_s - join / (24000 / 1001) < 0.0418, 'never after the strike it stands before'); } assert.ok(Math.abs((r.src_in - w.pieces[i].from_s) - (r.rec_in / (24000 / 1001) - w.pieces[i].at_s)) < 0.001, 'a row that begins later begins as much later in the song'); });
  const again = json('--length', '0:45', '--use', '1'); assert.equal(again.ways[0].file, w.file); assert.equal(fs.readdirSync(path.join(dir, 'music')).filter((f) => !f.startsWith('.')).length, 1);
});

test('as rows of the song itself a join is never after the strike it stands before, at any place between two pictures', () => {
  const fps = 24000 / 1001; for (let k = 0; k < 12; k++) { const at_s = 9.98 + k / 12 / fps; const [one, two] = rowsOfSong({ seconds: 20, pieces: [{ from_s: 0, to_s: at_s, at_s: 0 }, { from_s: 30.5, to_s: 50.5 - at_s, at_s }], ends: {} }, {}, fps); const join = one.rec_out / fps; assert.ok(join <= at_s + 1e-6 && at_s - join < 1 / fps, `${at_s}: the join is at ${join}`); assert.equal(two.rec_in, one.rec_out - 1); assert.ok(Math.abs(two.src_in - (30.5 + two.rec_in / fps - at_s)) < 1e-4, 'the same second of the song is heard at the same time'); }
});

test('it can begin at a part of the song, and does so by itself only where it can not be had from its own beginning', () => {
  const parts = song.truth.sections.slice(1).map((x) => x.from); const near = (t) => parts.some((p) => Math.abs(p - t) < 0.3);
  const any = json('--length', '30', '--start', 'any').ways; assert.ok(any.some((w) => w.starts.how === 'part' && near(w.starts.song_s)), JSON.stringify(any.map((w) => w.starts)));
  const own = json('--length', '45'); assert.ok(own.found && !own.begins_elsewhere && own.ways.every((w) => w.starts.how === 'own'));
});
test('where it begins on a bar in the middle of a part it says so, and where its own end can not be had it offers it as long and as big, faded', () => {
  const from = song.truth.bars.filter((b) => b.t < chorus[1]).at(-6).t; const all = song.seconds - from; const ask = ['--length', String(Math.round(all)), '--big-at', String(Math.round(chorus[1] - from)), '--start', 'any']; const w = json(...ask).ways.find((x) => x.starts.how === 'bar'); assert.ok(w, 'no way begins on a bar'); assert.ok(song.truth.bars.some((b) => Math.abs(b.t - w.starts.song_s) < 0.12), `${w.starts.song_s} is on no bar`);
  assert.match(run(...ask).stdout, /it begins at \d.* of the song, in the middle of a part: listen to how it begins; /); const near = run('--length', '20', '--big-at', '12').stdout; assert.match(near, /can not be cut to 20\.0 s, big at 12\.0 s, over on its own last chord without/); assert.match(near, /\n1 {2}20\.0 s; big at 1\d\.\d s.*; faded over the last \d\.\d s\n/);
});
test('what can not be meant is said in a line, with what can', () => {
  for (const [args, says] of [[[], /--length 90/], [['--length', 'long'], /--length takes seconds/], [['--length', '45', '--song', 'river'], /There is no song river here\. There are lantern\.wav/], [['--length', '45', '--big-at', '60'], /second of the 45\.0 s/], [['--length', '45', '--ends', 'bang'], /--ends takes own/], [['--length', '45', '--use', '9'], /There is no way 9/], [['--length', '600'], /not made more than twice as long/]]) { const out = run(...args); assert.notEqual(out.status, 0); assert.match(out.stderr, says); assert.ok(!/\n\s+at /.test(out.stderr)); }
});

test('its row counts in the pictures of the film: those of its clips before there are lists, those the folder says after', () => {
  const here = path.join(root, 'fast'); fs.mkdirSync(here); fs.copyFileSync(file, path.join(here, 'lantern.wav')); at((store) => { store.createProject(DAEMON, { id: 'fast', title: 'Fast' }); store.recordAsset(extractorActor('probe', 'made', 'test'), 'fast', { id, path: path.join(here, 'lantern.wav'), type: 'audio', probe: { duration: song.seconds, audio: 'pcm_s16le' } }); for (const k of [1, 2]) store.recordAsset(extractorActor('probe', 'made', 'test'), 'fast', { id: `c000000000000000${k}`, path: path.join(here, `IMG_${k}.MOV`), type: 'video', probe: { duration: 9, fps: 30000 / 1001, width: 1920, height: 1080 } }); });
  const ask = (...more) => { const { code, out, err } = runKit(['song', here, '--project', 'fast', '--data', data, '--length', '30', '--ends', 'fade', '--use', '1', ...more]); assert.equal(code, 0, err); return out; }; const rowIn = (said) => parseEditTableTsv(`${EDIT_TABLE_COLUMNS.join('\t')}\n${/^ {3}(snd\t.*)$/m.exec(said)[1]}\n`).rows[0]; const lasts = (r, fps) => assert.ok(Math.abs(r.rec_out / fps - r.src_out) < 1 / fps, `${r.rec_out} pictures for ${r.src_out} s`);
  const said = ask(); assert.match(said, /Its row, at 29\.97 pictures a second and from the first picture/); lasts(rowIn(said), 30000 / 1001);
  fs.writeFileSync(path.join(here, 'cut0.project.json'), JSON.stringify({ fps: '25' })); const told = ask(); assert.match(told, /Its row, at 25 pictures a second/); lasts(rowIn(told), 25);
});

// The last of all, since what is held back stays so.
test('what is held back of the song is in no way and in no file', () => {
  const held = [[2, 3], [chorus[0] + 2, chorus[0] + 5]]; at((store) => store.hold(DAEMON, { asset: id, hold: held, project: P }));
  for (const more of [[], ['--start', 'any']]) for (const w of json('--length', '30', '--within', '8', ...more).ways) for (const p of w.pieces) for (const [a, b] of held) assert.ok(p.to_s <= a || p.from_s >= b, `${p.from_s} to ${p.to_s} plays what is held back`); at((store) => store.hold(DAEMON, { asset: id, hold: true, project: P })); assert.match(run('--length', '40').stderr, /There is no song in this folder/);
});

test('of a song that is about as loud throughout no place is said to be the big one, but that there is none', async () => {
  const even = composeSong({ name: 'even', seed: 5, bpm: 112, key: 45, feel: 'machine', ends: 'chord', plan: [['verse', 40, 0.7, ['piano:arp', 'bass:held', 'drums:rock']], ['end', 1, 0.7, ['piano:held', 'bass:held']]].map(([label, bars, energy, parts]) => ({ label, bars, energy, parts })) });
  const here = path.join(root, 'even'); fs.mkdirSync(here); const wav = path.join(here, 'even.wav'); writeWav(wav, renderSong(even, { rate: RATE }), RATE); const media = (await contentId(wav)).id; const { bars } = even.truth;
  at((store) => { store.createProject(DAEMON, { id: 'even', title: 'Even' }); store.recordAsset(extractorActor('probe', 'made', 'test'), 'even', { id: media, path: wav, type: 'audio', probe: { duration: even.seconds, audio: 'pcm_s16le' } }); store.observe(store.startRun(extractorActor('music', 'made', 'test'), 'even', { asset: media }), [{ name: 'music.tempo', value: { bpm: 112, confidence: 0.9, meter: 4, curve: [], no_beat: null } }, { name: 'music.beats', value: { beats: bars.flatMap((b) => b.beats), downbeats: bars.map((b) => b.t), meter: 4 } }].map((x) => ({ about: { asset: media }, ...x }))); });
  const ask = (...args) => { const { code, out, err } = runKit(['song', here, '--project', 'even', '--data', data, '--length', '60', '--big-at', '30', ...args]); assert.equal(code, 0, err); return out; }; const said = ask(); assert.match(said, /^cut0 finds no place where even\.wav gets big: it is about as loud throughout\. Say which second of the song is to be at 30\.0 s, with --big\./); assert.doesNotMatch(said, /big at 30/);
  const out = JSON.parse(ask('--json')); assert.equal(out.found, false); assert.equal(out.no_big_place, true); assert.ok(out.ways.length); assert.ok(out.ways.every((w) => !w.big && Math.abs(w.seconds - 60) < 3));
  const t = bars[16].t; const told = ask('--big', String(t)); assert.match(told, /big at \d\d\.\d s.*, where the song is at /); assert.doesNotMatch(told, /finds no place/);
  // What is held back of it is silent when it is listened to, and it gets big nowhere for that.
  const [a, b] = [bars[12].t, bars[15].t]; at((store) => store.hold(DAEMON, { asset: media, hold: [[a, b]], project: 'even' })); assert.match(ask('--ends', 'fade'), /^cut0 finds no place where even\.wav gets big/);
});
