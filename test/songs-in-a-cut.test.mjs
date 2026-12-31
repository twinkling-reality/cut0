// The songs of a cut through the daemon: what is wrong with where they are cut, which song suits a scene, and one scene with several
// songs side by side. The film, its songs and the voice in them are made here, so every fault lies at a second that is known.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { execFile, execFileSync } from 'node:child_process';
import { ROOT, boardGet, mint, ownerPost, startTestDaemon, tool, waitFor } from './helpers.mjs';
import { choicesOf } from '../src/choices.mjs';
import { layUnder } from '../src/song-for-scene.mjs';
import { extractorActor } from '../src/refusal.mjs';
import { songFilm } from './songs-made.mjs';

const P = 'made'; let d; let made; let dir; let token;
const kit = (...args) => new Promise((done) => { execFile(process.execPath, [path.join(ROOT, 'bin/cut0.mjs'), 'kit', ...args, '--data', path.join(dir, 'data'), '--keys', path.join(dir, 'keys')], { env: { ...process.env, CUT0_CHOOSER: '0' }, encoding: 'utf8', maxBuffer: 1 << 26 }, (e, out, err) => done({ code: e ? e.code ?? 1 : 0, out, err })); });
const read = async (uri, t = token) => { const r = await tool(d, t, 'read', { uri }); assert.equal(r.status, 200, `${uri}: ${r.text.slice(0, 500)}`); return r.json; };
const look = async () => { for (let i = 0; i < 3; i++) { d.workFolders.tick(); await d.workFolders.idle(); } };

before(async () => {
  made = await songFilm(); dir = path.dirname(made.at);
  d = await startTestDaemon('songs-in-a-cut', { dataDir: path.join(dir, 'data'), keyDir: path.join(dir, 'keys'), footage: [made.at], workFolders: false, workFoldersSettleMs: 0, claudeCode: false, fcpWatch: false });
  assert.equal((await tool(d, d.leadToken, 'ingest', { project: P, folder: made.at, title: 'Made up' })).status, 200); await waitFor(() => { const j = d.store.jobSummary(P); return j.total > 3 && j.idle ? j : null; }, { timeoutMs: 300000 });
  await ownerPost(d, 'work_folder', { project: P, folder: made.at, on: true }); token = await mint(d, 'chat-songs');
  // Somebody speaks in the white clip, from 0.6 to 2.4 s of it: in the scene from 2.5 to 4.3 s.
  const white = d.store.listAssets(P).find((a) => d.store.assetPaths(a.id, P)[0].path.endsWith('white.mp4')).id; const run = d.store.startRun(extractorActor('speech', 'made for a test', '1'), P, { asset: white }); d.store.observe(run, [{ name: 'speech.text', about: { asset: white, in: 0.6, out: 2.4 }, value: { text: 'look over there' } }]);
  const r = await kit('send', made.at, '--name', 'cut-1', '--told', 'Two songs.', '--whole', '--no-clock', '--project', P); assert.equal(r.code, 0, r.err); await look();
});
after(async () => { await d?.stop(); });

test('a song that is cut in a sung line, comes in quietly after a loud one or stops where nothing ends is told, with its second and a better one', async (t) => {
  const r = await read(`cut0://problems/${P}/cut-1`); const songs = r.problems.filter((x) => x.source === 'songs'); t.diagnostic(songs.map((x) => `${x.at_s} ${x.part} ${x.check}: ${x.says}`).join('\n')); assert.equal(r.checked.songs, 'checked');
  assert.deepEqual(songs.map((x) => [x.check, x.at_s, x.part]), [['song_cut_in_line', 18.5, 'Opening'], ['song_enters_quiet', 18.5, 'Opening'], ['song_stops_anywhere', 71, 'Ending']]); assert.ok(songs.every((x) => !x.blocking && x.clips.length));
  // The line is the one from 32.5 to 34.2 s, so the song could have stopped 0.7 s later, or 1 s before it.
  const better = Number(/at 0:(\d+\.\d) of the cut, ([\d.]+) s of the song/.exec(songs[0].says)[1]); assert.ok(Math.abs(better - (18.5 + made.one.lines[5][1] - 33.5)) < 0.25, songs[0].says);
  assert.match(songs[1].says, /\d+(\.\d)? dB quieter/); const full = Number(/from ([\d.]+) s of the song/.exec(songs[1].says)[1]); assert.ok(Math.abs(full - made.two.truth.sections[2].from) < 0.2, songs[1].says);
  assert.ok(!/paper-boats|old-street/.test(JSON.stringify(r)), 'no file is named');
});

test('which song for a scene: each at its best place, with what is for it and against it, and the owner\'s own words before all of it', async (t) => {
  const uri = `cut0://song/${P}?for=Harbour&on=${made.mark.toFixed(2)}`; const r = await read(uri); t.diagnostic(JSON.stringify(r, null, 1)); const [a, b] = r.songs; const byName = (n) => d.store.listAssets(P).find((x) => d.store.assetPaths(x.id, P)[0].path.endsWith(n)).id; const boats = byName('paper-boats.wav');
  assert.equal(r.songs.length, 2); assert.equal(a.song, boats); assert.deepEqual(r.scene.spoken, ['2.52-4.32']); assert.equal(r.scene.moments_from, 'you named them');
  // The scene was cut to that song from its second verse on, so that is where it belongs.
  const [, song_s, enters] = /its second ([\d.]+) at ([\d.]+) s/.exec(a.lay).map(Number); assert.ok(Math.abs(song_s - made.from) < 0.15 && enters === 0, a.lay); assert.equal(a.for.length, 3, JSON.stringify(a)); assert.deepEqual([a.measured.hits, a.measured.words, a.measured.energy], [100, 100, 'not known']); assert.ok(a.measured.ending >= 95);
  assert.ok(b.against.length > a.against.length, JSON.stringify(b)); assert.match(r.line, /does not know what a song feels like/); assert.ok(!/paper-boats|old-street/.test(JSON.stringify(r)), 'no file is named');
  // They said no: it stands last whatever is measured, with their words. No moment named: it says what it took for one, or that it knows none.
  const chat = await mint(d, 'chat-relays', ['read', 'propose', 'relay']); assert.equal((await tool(d, chat, 'relay', { project: P, verdicts: [{ text: 'never use Paper Boats again', verdict: 'note' }] })).status, 201);
  const after = await read(`cut0://song/${P}?for=harbour`); assert.equal(after.songs[1].song, boats); assert.match(after.songs[1].owner_said, /^no: "never use Paper Boats again" \(t\d+\)$/); assert.deepEqual(after.scene.moments, []); assert.match(after.not_known, /name them with on=/);
  assert.equal((await tool(d, token, 'read', { uri: `cut0://song/${P}?for=Nowhere` })).status, 404);
});

test('a song that grows where the pictures do stands before one that does not, and what is not known is not counted for or against', () => {
  const song = (loud) => ({ off: 0, heard: { step: 0.05, mix: Array.from({ length: 800 }, (_, i) => (loud(i * 0.05) ? -12 : -24)) }, cutter: { from_s: 0, seconds: 40, singing: { known: false, lines: [], pauses: [] }, full_hits: [], can_stop: [] } });
  const scene = { seconds: 30, talk: [[2, 4]], marks: [], lively: Array.from({ length: 30 }, (_, s) => (s < 15 ? 0.5 : 4)) }; const [up, down] = [layUnder(scene, song((t) => t > 15), { enter: 0, from: 0 }), layUnder(scene, song((t) => t < 15), { enter: 0, from: 0 })];
  assert.ok(up.parts.energy > 0.9 && down.parts.energy < 0.1 && up.score > down.score); assert.equal(up.parts.words, null); assert.match(up.against.join(), /not known/); assert.equal(layUnder({ ...scene, lively: null }, song(() => true), { enter: 0, from: 0 }).parts.energy, null);
});

test('one call makes a scene with two songs, each in on its full hit, equally loud and down under the words, and the owner chooses one of them', async (t) => {
  const none = await kit('audition', made.at, '--part', 'Harbour', '--project', P); assert.notEqual(none.code, 0); assert.match(none.err, /one to 3 songs/);
  const r = await kit('audition', made.at, '--part', 'Harbour', '--with', 'paper-boats.wav@24', '--with', 'old-street.wav', '--on', '1', '--asked', 'let me hear it with music', '--encoder', 'sw', '--project', P, '--json'); assert.equal(r.code, 0, r.err); const out = JSON.parse(r.out); t.diagnostic(out.line); await look();
  assert.equal(out.versions.length, 2); assert.ok(out.versions.every((v) => v.on_full_hit && v.enters_s === 1), JSON.stringify(out.versions)); assert.ok(out.versions.every((v) => v.ducked), 'somebody speaks from 2.5 to 4.3 s');
  const pcm = (file) => { const b = execFileSync('ffmpeg', ['-nostdin', '-v', 'error', '-i', file, '-ac', '1', '-ar', '8000', '-f', 's16le', '-'], { maxBuffer: 1 << 28 }); const x = new Int16Array(b.buffer, b.byteOffset, b.length >> 1); return (a, c) => { let s = 0; for (let i = a * 8000 | 0; i < c * 8000; i++) s += x[i] ** 2; return 10 * Math.log10(s / ((c - a) * 8000) + 1e-9) - 90.3; }; };
  const loud = out.versions.map((v) => pcm(path.join(made.at, v.movie))); const [a, b] = loud.map((l) => ({ before: l(0.2, 0.9), first: l(1.02, 1.3), under: l(2.7, 4.2), after: l(5.4, 8), whole: l(1.1, 30) })); t.diagnostic(JSON.stringify([a, b]));
  for (const x of [a, b]) { assert.ok(x.before < -60, 'nothing plays before it'); assert.ok(x.first > x.before + 30, 'it is in at once'); assert.ok(x.under < x.after - 6, 'and down under the words'); } assert.ok(Math.abs(a.whole - b.whole) < 2, 'equally loud');
  // Both stand beside the part on the board, the owner uses one, and the choice holds as any other.
  const shown = (await boardGet(d, `/api/board/film-cut/versions?project=${P}`)).json.parts.find((x) => x.name === 'Harbour'); assert.equal(shown.others.length, 2); const pick = shown.others[0]; const id = pick.made[0]; assert.ok(id);
  assert.equal((await ownerPost(d, 'precedent', { project: P, kind: 'note', scope: 'item', text: `Use Harbour: ${out.versions[0].name}.`, origin: `made:${id}` })).status, 201); assert.equal(choicesOf(d.store, P, ['Harbour'])[0].version, id);
  const again = await kit('audition', made.at, '--part', 'Harbour', '--with', 'paper-boats.wav@24', '--on', '1', '--project', P, '--json'); assert.equal(again.code, 0, again.err); assert.equal(JSON.parse(again.out).versions[0].file, out.versions[0].file, 'the same asked twice is made once');
});
