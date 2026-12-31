// The songs that lie in a film's work folder, through the daemon: found by themselves, told by their ids, measured in the background, and
// no clips. No answer to a chat names one of their files: the command in the film's folder does. The folder, its songs and the film beside it are made here.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFile, execFileSync } from 'node:child_process';
import { ROOT, mint, ownerPost, startTestDaemon, tool, waitFor } from './helpers.mjs';
import { songFiles } from '../src/film-songs.mjs';
import { DAEMON } from '../src/store.mjs';
import { contentId } from '../src/media.mjs';
import { songFilm } from './songs-made.mjs';

const P = 'made'; const Q = 'beside'; let d; let made; let dir; let at; let other; let token; let first; let prints; let id; const answers = [];
const read = async (uri, t = token) => { const r = await tool(d, t, 'read', { uri }); answers.push([uri, r.text]); assert.equal(r.status, 200, `${uri}: ${r.text.slice(0, 500)}`); return r.json; };
const no = async (uri, status, t = token) => { const r = await tool(d, t, 'read', { uri }); answers.push([uri, r.text]); assert.equal(r.status, status, `${uri}: ${r.text.slice(0, 500)}`); return r.text; };
const look = async () => { for (let i = 0; i < 3; i++) { d.workFolders.tick(); await d.workFolders.idle(); } };
const kit = (...args) => new Promise((done) => { execFile(process.execPath, [path.join(ROOT, 'bin/cut0.mjs'), 'kit', ...args, '--data', path.join(dir, 'data'), '--keys', path.join(dir, 'keys')], { env: { ...process.env, CUT0_CHOOSER: '0' }, encoding: 'utf8', maxBuffer: 1 << 26 }, (e, out, err) => done({ code: e ? e.code ?? 1 : 0, out, err })); });
const ff = (...args) => execFileSync('ffmpeg', ['-nostdin', '-v', 'error', '-y', ...args]);
const print = () => ['songs', 'takes'].flatMap((x) => fs.readdirSync(path.join(at, x), { recursive: true }).map((n) => { const st = fs.statSync(path.join(at, x, n)); return `${x}/${n} ${st.size} ${st.mtimeMs}`; })).sort();

before(async () => {
  made = await songFilm(); at = made.at; dir = path.dirname(at); const music = path.join(at, 'Music'); const songs = path.join(at, 'songs'); fs.mkdirSync(path.join(songs, 'more'), { recursive: true }); fs.mkdirSync(path.join(at, 'takes'));
  // The film file names a folder that is empty, as in a film whose songs lie elsewhere.
  ff('-i', path.join(music, 'paper-boats.wav'), '-c:a', 'aac', '-b:a', '192k', path.join(songs, 'Paper Boats.m4a')); ff('-i', path.join(music, 'old-street.wav'), '-c:a', 'aac', '-b:a', '192k', path.join(songs, 'old-street.m4a'));
  ff('-i', path.join(music, 'paper-boats.wav'), '-af', 'volume=-3dB', path.join(songs, 'more', 'boats-again.wav')); ff('-i', path.join(music, 'old-street.wav'), '-af', 'atempo=1.1', path.join(at, 'takes', 'street-fast.wav'));
  ff('-f', 'lavfi', '-i', 'sine=frequency=440:duration=5', path.join(songs, 'ding.wav')); fs.writeFileSync(path.join(songs, 'broken.m4a'), 'this is no sound at all'); fs.renameSync(path.join(music, 'old-street.wav'), path.join(dir, 'later.wav')); fs.rmSync(music, { recursive: true }); fs.mkdirSync(path.join(at, 'music'));
  const f = path.join(at, 'cut0.project.json'); fs.writeFileSync(f, JSON.stringify({ ...(fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : {}), music_dir: 'music' }));
  for (const n of fs.readdirSync(path.join(at, 'film/v1')).filter((x) => x.endsWith('.tsv'))) { const p = path.join(at, 'film/v1', n); fs.writeFileSync(p, fs.readFileSync(p, 'utf8').replaceAll('Music/paper-boats.wav', 'songs/Paper Boats.m4a').replaceAll('Music/old-street.wav', 'songs/old-street.m4a')); }
  other = path.join(dir, 'other-film'); fs.mkdirSync(path.join(other, 'songs'), { recursive: true }); fs.mkdirSync(path.join(other, 'clips')); ff('-i', path.join(songs, 'old-street.m4a'), '-af', 'atempo=0.9', path.join(other, 'songs', 'their-tune.wav')); fs.copyFileSync(path.join(at, 'Footage/red.mp4'), path.join(other, 'clips/a.mp4')); fs.symlinkSync(path.join(other, 'songs', 'their-tune.wav'), path.join(songs, 'linked.wav'));
  prints = print(); id = async (rel, base = at) => (await contentId(path.join(base, rel))).id;
  d = await startTestDaemon('songs-of-a-work-folder', { dataDir: path.join(dir, 'data'), keyDir: path.join(dir, 'keys'), footage: [at, other], workFolders: false, workFoldersSettleMs: 0, claudeCode: false, fcpWatch: false });
  assert.equal((await tool(d, d.leadToken, 'ingest', { project: P, folder: path.join(at, 'Footage'), title: 'Made up' })).status, 200); assert.equal((await tool(d, d.leadToken, 'ingest', { project: Q, folder: path.join(other, 'clips'), title: 'Beside' })).status, 200);
  await waitFor(() => { const j = d.store.jobSummary(P); return j.total > 3 && j.idle ? j : null; }, { timeoutMs: 300000 }); token = await mint(d, 'chat-songs');
  first = await read(`cut0://song/${P}`); for (const [project, folder] of [[P, at], [Q, other]]) { const r = await ownerPost(d, 'work_folder', { project, folder, on: true }); assert.ok(r.status < 300, r.text); }
});
after(async () => { await d?.stop(); });
const one = async (r, file) => { const x = await id(file); return r.songs.find((s) => s.song === x); };

test('a film without songs says where to put them, and the songs of its work folder are found by themselves, each with whether it is measured', async (t) => {
  assert.deepEqual(first.songs, []); assert.match(first.line, /no songs.*folder called songs.*The owner turns the folder on/);
  await look(); await waitFor(() => songFiles(d.store, P).length === 5, { timeoutMs: 20000 }); const r = await read(`cut0://song/${P}`); t.diagnostic(JSON.stringify(r, null, 1));
  assert.deepEqual(r.songs.map((s) => s.song), await Promise.all(['songs/more/boats-again.wav', 'songs/old-street.m4a', 'songs/Paper Boats.m4a'].map((f) => id(f)))); assert.ok(r.songs.every((s) => /^a[0-9a-f]{16}$/.test(s.song) && s.seconds > 60 && s.measured));
  assert.ok(r.songs.some((s) => /^in about \d+ s/.test(s.measured)), 'the last of them is not measured yet'); assert.deepEqual(r.not_read, [{ files: 1, why: 'it is no sound file that can be read' }]); assert.match(r.left_out, /1 sound shorter than 30 s/); assert.ok(!JSON.stringify(r).includes(dir), 'no whole path');
  // One that waits says how long, at once, by whichever name it is asked for.
  const last = r.songs.filter((s) => s.measured !== 'yes').at(-1); const from = Date.now(); const s = await read(`cut0://song/${P}/${last.song}?at=20`); assert.ok(Date.now() - from < 1500, `${Date.now() - from} ms`); if (!s.singing) { assert.equal(s.still_to_hear, true); assert.ok(s.about_s > 0); assert.match(s.line, /read this again in about \d+ s/); }
  await d.folderSongs.idle(); const began = performance.now(); const all = await read(`cut0://song/${P}`); t.diagnostic(`the first list after they were measured in ${(performance.now() - began).toFixed(0)} ms`); assert.ok(all.songs.every((x) => x.measured === 'yes'), JSON.stringify(all.songs)); const [boats, again, street] = await Promise.all(['songs/Paper Boats.m4a', 'songs/more/boats-again.wav', 'songs/old-street.m4a'].map((f) => one(all, f)));
  assert.ok(boats.same_sound_as === again.song || again.same_sound_as === boats.song); assert.equal(street.same_sound_as, undefined); assert.ok(all.songs.every((x) => x.beats_a_minute > 40 && /% of it$/.test(x.sung)), 'what tells them apart');
  const times = []; for (let i = 0; i < 5; i++) { const a = performance.now(); await tool(d, token, 'read', { uri: `cut0://song/${P}` }); times.push(performance.now() - a); } t.diagnostic(`list in ${times.map((x) => x.toFixed(0)).join(', ')} ms`); assert.ok(times.sort((a, b) => a - b)[2] < 100, times.join());
});

test('every way to name a song leads to it, and the answer has its id alone', async () => {
  const boats = await id('songs/Paper Boats.m4a'); const street = await id('songs/old-street.m4a');
  for (const n of [boats, 'Paper Boats.m4a', 'paper boats', 'songs/Paper Boats.m4a', 'songs/Paper Boats', path.join(at, 'songs', 'Paper Boats.m4a')]) for (const form of [encodeURIComponent(n), n.replaceAll(' ', '%20')]) { if (form.startsWith('/')) continue; const s = await read(`cut0://song/${P}/${form}?at=20`); assert.equal(s.song, boats, n); assert.equal(s.uri, `cut0://song/${P}/${boats}?at=20`); }
  const s = await read(`cut0://song/${P}/${boats}`); assert.equal(s.singing.lines.length, made.one.lines.length); for (const kind of ['song-maps', 'assemble']) { const a = await read(`cut0://${kind}/${P}/${encodeURIComponent('songs/Paper Boats.m4a')}`); assert.equal(a.uri, `cut0://${kind}/${P}/${boats}`); }
  const two = await read(`cut0://song/${P}/paper%20boats?then=old-street&at=33.5`); assert.equal(two.first.song, boats); assert.equal(two.then.song, street);
  assert.match(await no(`cut0://song/${P}/nothing.m4a`, 404), /has no song of that name or id\. cut0 kit song \. --names/); await read(`cut0://song/${P}/paper%20boats?long=20`);
});

test('they are songs and not footage: no clip, no job, nothing said and no file touched', async () => {
  const clips = d.store.listAssets(P); assert.ok(clips.length > 3 && clips.every((a) => a.type === 'video')); const ids = songFiles(d.store, P).flatMap((f) => (f.media ? [f.media] : []));
  assert.equal(d.store.db.prepare(`SELECT count(*) AS n FROM main.jobs WHERE ref IN (${ids.map(() => '?').join(',')})`).get(...ids).n, 0); const footage = JSON.stringify(await read(`cut0://footage/${P}`)); assert.ok(ids.every((id) => !footage.includes(id)));
  assert.ok(!d.store.db.prepare("SELECT value FROM observations WHERE name = 'song.measured'").all().some((r) => /speech\.text|"text"/.test(r.value))); assert.deepEqual(print(), prints);
});

test('a chat hears of the songs of its own film alone, and no file outside its folders is opened', async () => {
  const q = await read(`cut0://song/${Q}`); const theirs = await id('songs/their-tune.wav', other); assert.deepEqual(q.songs.map((s) => s.song), [theirs]); assert.ok(!(await read(`cut0://song/${P}`)).songs.some((s) => s.song === theirs), 'nor through a link');
  const out = path.join(other, 'songs', 'their-tune.wav'); for (const n of [out, '../other-film/songs/their-tune.wav']) assert.match(await no(`cut0://song/${P}/${encodeURIComponent(n)}`, 403), /none of the work folders/); await no(`cut0://song/${P}/${encodeURIComponent('songs/linked.wav')}`, 404); await no(`cut0://song/${P}/${theirs}`, 404);
  const its = d.store.mintToken(DAEMON, { lane: 'run-9001', scopes: ['read'], budget: { project: Q } }).token; assert.equal((await read(`cut0://song/${Q}`, its)).songs.length, 1);
  for (const u of [`cut0://song/${P}`, `cut0://song/${P}/old-street`, `cut0://song-maps/${P}/old-street`, `cut0://assemble/${P}/old-street`]) { const r = await tool(d, its, 'read', { uri: u }); answers.push([u, r.text]); assert.ok(r.status >= 400, r.text.slice(0, 200)); assert.ok(!/boats/i.test(r.text)); }
  await no(`cut0://song/${Q}/old-street`, 404);
});

test('a file that is put there while cut0 runs is found, and one that is taken away is gone', async () => {
  const file = path.join(at, 'songs', 'new-tune.wav'); fs.copyFileSync(path.join(dir, 'later.wav'), file); await look(); await waitFor(() => songFiles(d.store, P).some((f) => f.path === file), { timeoutMs: 20000 }); await d.folderSongs.idle();
  const tune = await id('songs/new-tune.wav'); const street = await id('songs/old-street.m4a'); const l = await read(`cut0://song/${P}`); const [a, b] = [tune, street].map((x) => l.songs.find((s) => s.song === x)); assert.equal(a.measured, 'yes'); assert.ok(a.same_sound_as === street || b.same_sound_as === tune);
  fs.rmSync(file); await look(); assert.ok(!(await read(`cut0://song/${P}`)).songs.some((s) => s.song === tune));
});

test('what is wrong with the songs of a cut is told where its lists name them by a path, and one named only there is read in', async (t) => {
  const ending = path.join(at, 'film/v1/ENDING.tsv'); fs.writeFileSync(ending, fs.readFileSync(ending, 'utf8').replaceAll('songs/Paper Boats.m4a', 'takes/street-fast.wav'));
  const r = await kit('send', at, '--name', 'cut-1', '--told', 'Two songs.', '--whole', '--no-clock', '--project', P); assert.equal(r.code, 0, r.err); await look(); await waitFor(() => songFiles(d.store, P).some((f) => f.file === 'takes/street-fast.wav'), { timeoutMs: 20000 }); await d.folderSongs.idle();
  const p = await read(`cut0://problems/${P}/cut-1`); const songs = p.problems.filter((x) => x.source === 'songs'); t.diagnostic(songs.map((x) => `${x.at_s} ${x.part} ${x.check}: ${x.says}`).join('\n')); assert.equal(p.checked.songs, 'checked'); assert.deepEqual(songs.filter((x) => x.part === 'Opening').map((x) => [x.check, x.at_s]), [['song_cut_in_line', 18.5], ['song_enters_quiet', 18.5]]);
  const f = await read(`cut0://song/${P}?for=Harbour&on=${made.mark.toFixed(2)}`); const boats = [await id('songs/Paper Boats.m4a'), await id('songs/more/boats-again.wav')]; const fast = await id('takes/street-fast.wav'); assert.ok(boats.includes(f.songs[0].song)); assert.ok(f.songs.some((s) => s.song === fast)); assert.ok(songs.some((x) => x.part === 'Ending'));
});

test('the kit knows them: a scene with two songs to choose from, and a song at another length', async (t) => {
  const r = await kit('audition', at, '--part', 'Harbour', '--with', 'songs/Paper Boats.m4a@24', '--with', 'old-street', '--on', '1', '--encoder', 'sw', '--project', P, '--json'); assert.equal(r.code, 0, r.err); const out = JSON.parse(r.out); t.diagnostic(out.line); assert.equal(out.versions.length, 2); assert.ok(out.versions.every((v) => v.on_full_hit && fs.existsSync(path.join(at, v.movie))));
  const cut = await kit('song', at, '--song', 'Paper Boats', '--length', '45', '--start', '8.35', '--ends', 'any', '--project', P); assert.equal(cut.code, 0, cut.err); assert.match(cut.out, /heard|no join/);
  const out2 = await kit('song', at, '--song', path.join(other, 'songs', 'their-tune.wav'), '--length', '45', '--project', P); assert.notEqual(out2.code, 0); assert.match(out2.err, /no work folder/); assert.deepEqual(print(), prints);
});

test('which file is which is said in the folder of the film, and no answer to a chat names a file of a song', async (t) => {
  const r = await kit('song', at, '--names', '--project', P); assert.equal(r.code, 0, r.err); t.diagnostic(r.out); for (const f of ['songs/Paper Boats.m4a', 'songs/old-street.m4a', 'songs/more/boats-again.wav', 'takes/street-fast.wav']) assert.ok(r.out.split('\n').some((l) => l.startsWith('a') && l.includes(f)), f);
  assert.ok(r.out.includes(await id('songs/Paper Boats.m4a'))); assert.match(r.out, /Not read: songs\/broken\.m4a/); assert.ok(!r.out.includes('their-tune')); const j = JSON.parse((await kit('song', at, '--names', '--json', '--project', P)).out); assert.equal(j.songs.find((s) => s.file === 'songs/old-street.m4a').song, await id('songs/old-street.m4a'));
  for (const u of [`cut0://problems/${P}/cut-1`, `cut0://song-maps/${P}`, `cut0://footage/${P}`, `cut0://so-far/${P}`, `cut0://film-shape/${P}`, `cut0://story-plan/${P}`, `cut0://ask/${P}`]) { const x = await tool(d, token, 'read', { uri: u }); answers.push([u, x.text]); }
  assert.ok(answers.length > 30); // A refusal of an address of another film says that address again, as it was asked for, before anything is looked for.
  for (const [uri, said] of answers) { const text = said.replaceAll(`no ${uri} in project`, 'no'); assert.ok(!/paper.?boats|old.street|boats.again|street.fast|new.tune|their.tune|broken\.m4a|ding\.wav|\.m4a/i.test(text) && !text.includes(dir), `${uri} names a file: ${text.slice(0, 1500)}`); }
});
