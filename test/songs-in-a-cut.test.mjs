// The songs of a cut through the daemon: what is wrong with where they are cut, which song suits a scene, and one scene with several
// songs side by side. The film, its songs and the voice in them are made here, so every fault lies at a second that is known.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { songProblems } from '../src/problems-songs.mjs';
import fs from 'node:fs';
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

test('a song that jumps out of one sung line into another is told once, with how long both are, and not as a fault for sure', () => {
  const lines = [{ from_s: 30, to_s: 46, sure: 'sure' }, { from_s: 130, to_s: 152, sure: 'sure' }]; const cutter = { from_s: 0, seconds: 180, full_hits: [], can_stop: [], singing: { known: true, lines } };
  const played = (from, to, at) => ({ asset: 'a1', part: 'Opening', from_s: at, to_s: at + to - from, src_in: from, src_out: to, speed: 1, heard_from_s: at, heard_to_s: at + to - from, src: (t) => from + t - at, gain: () => 0, fades_in: false, fades_out: false, level_known: false, fades_known: false });
  const told = (second) => songProblems({ duration_s: 60, parts: [{ name: 'Opening', start_s: 0, end_s: 60 }] }, { songs: [{ ref: 'a1' }], played: [played(20, 40, 0), second], known: new Map([['a1', { cutter, heard: { step: 0.05, mix: [], voice: [] } }]]), waits: new Set() }).found.filter((x) => x.check === 'song_cut_in_line');
  const [one, ...more] = told(played(135, 158, 20)); assert.equal(more.length, 0, 'where it goes on is no second one');
  assert.match(one.says, /^The song jumps out of a sung line of 16 s \(30 to 46 s of the song\) into one of 22 s \(130 to 152 s of the song\)\. If both are the same words, as in a chorus that comes again, nothing is lost: cut0 did not compare them\. The nearest second between lines is /);
  // Into a rest the line is cut, and nothing sings it to its end.
  const [cut, ...rest] = told(played(153, 170, 20)); assert.equal(rest.length, 0); assert.match(cut.says, /^The song jumps in the middle of a sung line \(30 to 46 s of the song\)\./);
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
  const shown = (await boardGet(d, `/api/board/film-cut/versions?project=${P}`)).json.parts.find((x) => x.name === 'Harbour'); assert.equal(shown.others.length, 2); assert.deepEqual(shown.others.map((v) => v.why.split(' comes in')[0]).sort(), ['old-street', 'paper-boats'], 'the owner reads which song it is'); assert.ok(out.versions.every((v) => /^Song [0-9a-f]{4} from /.test(v.name))); const pick = shown.others[0]; const id = pick.made[0]; assert.ok(id);
  assert.equal((await ownerPost(d, 'precedent', { project: P, kind: 'note', scope: 'item', text: `Use Harbour: ${out.versions[0].name}.`, origin: `made:${id}` })).status, 201); assert.equal(choicesOf(d.store, P, ['Harbour'])[0].version, id);
  const again = await kit('audition', made.at, '--part', 'Harbour', '--with', 'paper-boats.wav@24', '--on', '1', '--project', P, '--json'); assert.equal(again.code, 0, again.err); assert.equal(JSON.parse(again.out).versions[0].file, out.versions[0].file, 'the same asked twice is made once');
});

test('of one song: which passage fits a scene or a length and why, where its phrases lie, how another follows it, and what of it is a guess', async (t) => {
  const byName = (n) => d.store.listAssets(P).find((x) => d.store.assetPaths(x.id, P)[0].path.endsWith(n)).id; const [boats, street] = ['paper-boats.wav', 'old-street.wav'].map(byName); const { truth } = made.one;
  const p = await read(`cut0://song/${P}/${boats}?for=Harbour&on=${made.mark.toFixed(2)}`); t.diagnostic(JSON.stringify(p)); const [a, ...more] = p.passages;
  assert.ok(Math.abs(a.from_s - made.from) < 0.15 && Math.abs(a.to_s - truth.last_chord) < 0.15 && a.comes_in_at_s === 0, p.line); assert.equal(a.for.length, 3); assert.ok(more.every((x) => Math.abs(x.from_s - a.from_s) >= 4)); assert.ok(p.known_by.measured && p.known_by.guessed);
  const l = await read(`cut0://song/${P}/${boats}?long=20`); t.diagnostic(l.line); assert.ok(l.passages.length && l.passages.every((x) => x.to_s - x.from_s <= 20.01)); assert.equal(l.passages[0].measured.words, 'no spoken words known in it');
  const s = await read(`cut0://song/${P}/${boats}`); t.diagnostic(JSON.stringify([s.phrases, s.unheard])); assert.ok(s.phrases.played); assert.ok(s.unheard.includes(`--song ${boats}`)); assert.ok(s.known_by.estimated);
  // From the last loud bars of the one into the quiet verse of the other: planted 5 dB down, and 122 beats a minute after 112.
  const two = await read(`cut0://song/${P}/${boats}?then=${street}&at=33.5&in=${made.quiet.toFixed(2)}`); t.diagnostic(JSON.stringify(two)); assert.ok(Math.abs(two.louder_by_db + 5) < 0.6, two.line); assert.ok(two.faster_by_percent <= -7 && two.faster_by_percent >= -12); assert.match(two.line, /heard as a drop.*slower.*middle of a sung line.*Nobody heard it/); assert.match(two.key, /not measured/); assert.equal(two.first.voice, 'inside a sung line');
  const usual = await read(`cut0://song/${P}/${street}?then=${boats}`); assert.match(usual.first.chosen, /last place to stop/); assert.match(usual.line, /comes to an end of its own/); for (const x of [p, l, s, two]) assert.ok(!/paper-boats|old-street/.test(JSON.stringify(x)), 'no file is named');
  // The command it names makes a passage of another length, and says how likely its join is heard.
  const cut = await kit('song', made.at, '--song', boats, '--length', '45', '--start', '8.35', '--ends', 'any', '--project', P); t.diagnostic(cut.out.slice(0, 900) + cut.err); assert.equal(cut.code, 0, cut.err); assert.match(cut.out, /heard|no join/);
  for (const [q, field] of [['?long=1', 'long'], ['?then=nothing', 'song'], [`?then=${street}&in=999`, 'in']]) { const r = await tool(d, token, 'read', { uri: `cut0://song/${P}/${boats}${q}` }); assert.ok(r.status >= 400 && r.status < 500, q); assert.equal(r.json.problems[0].field, field, r.text); }
});

// Last, as a cut that was made outside is the newest one from then on, and has no part of a name.
test('where one song gives way to another is said of a cut by its lists, and the same of its finished film by a list of its pieces and its songs', async (t) => {
  const byName = (n) => d.store.listAssets(P).find((x) => d.store.assetPaths(x.id, P)[0].path.endsWith(n)).id; const [boats, street] = ['paper-boats.wav', 'old-street.wav'].map(byName);
  const facts = (r) => r.song_changes.map((x) => [x.at_s, x.song, x.after, Math.round(x.no_song_s), x.old_song_left]);
  const own = await read(`cut0://problems/${P}/cut-1`); t.diagnostic(own.song_changes.map((x) => x.says).join('\n')); assert.equal(own.checked['song changes'], 'checked', JSON.stringify(own.checked));
  assert.deepEqual(facts(own), [[18.5, street, boats, 0, 'in a sung line'], [54, boats, street, 4, 'where nothing ends, faded']]);
  // At 30 s a new row of the list begins where the song itself gets quieter: nothing is said of that.
  // Planted: the second song comes in at its quiet verse, right after the loudest of the first, and its band is in where its next part begins.
  const [a, b] = own.song_changes; const full = made.two.truth.sections[2].from - made.quiet; assert.ok(Math.abs(a.full_hit_in_s - full) < 0.25, `${a.full_hit_in_s} for ${full}`); assert.ok(a.louder_than_old_song_db < -4, a.says); assert.match(a.says, /No gap: it begins as the old song ends\./);
  assert.match(b.says, /The gap is silent\./); assert.match(b.says, /The picture changes with its first note\./); assert.ok(b.louder_than_gap_db > 30, b.says); assert.ok(!/paper-boats|old-street|\.mp4/.test(JSON.stringify(own)), 'no file is named');

  const write = (name, head, rows) => { const file = path.join(dir, name); fs.writeFileSync(file, `${[head, ...rows].map((r) => r.join('\t')).join('\n')}\n`); return file; };
  const colours = ['white', 'gray', 'red', 'green', 'blue', 'yellow']; const pieces = write('pieces.tsv', ['file', 'from', 'to', 'film_from', 'film_to'], [5, 4, 3].flatMap((n, k) => Array.from({ length: n }, (_, i) => [`Footage/${colours[i % 6]}.mp4`, 0, 6, [0, 30, 54][k] + i * 6, [0, 30, 54][k] + i * 6 + 6])));
  const songs = write('songs.tsv', ['film_from', 'film_to', 'song', 'song_from'], [[0, 18.5, 'Music/paper-boats.wav', 15], [18.5, 50, 'Music/old-street.wav', made.quiet], [54, 71, 'Music/paper-boats.wav', 19.3]]);
  const movie = path.join(made.at, 'renders', 'outside-1.mp4'); fs.copyFileSync(path.join(made.at, 'renders', 'cut-1.mp4'), movie);
  const looks = setInterval(() => d.workFolders.tick(), 150); const r = await kit('used', made.at, '--name', 'outside-1', '--list', pieces, '--songs', songs, '--file', movie, '--project', P).finally(() => clearInterval(looks)); await look(); t.diagnostic(r.out + r.err); assert.equal(r.code, 0, r.err);
  assert.match(r.out, /^outside-1 has its list: 12 pieces of 5 clips cut0 knows, and 3 stretches of 2 songs\.$/m); assert.match(r.out, /\nWhere one song gives way to another:\n0:18\.5, old-street\.wav after paper-boats\.wav\n  No gap/); const id = /In cut0 it is (b\d+)\./.exec(r.out)?.[1]; assert.ok(id, r.out);
  // Its list says nothing of a fade: that the film goes down there is heard in the film.
  const out = await read(`cut0://problems/${P}/outside-1`); assert.deepEqual(facts(out), facts(own)); assert.match(out.song_changes[1].says, /the film goes down there, so it is faded out/); for (const k of ['full_hit_in_s', 'louder_than_old_song_db']) assert.ok(Math.abs(out.song_changes[0][k] - a[k]) < 0.3, k);
  assert.ok(!out.problems.some((x) => x.check === 'song_enters_quiet'), 'how loud it plays a song its list does not say');
  const version = await read(`cut0://problems/${P}/${id}`); assert.deepEqual([version.cut, facts(version)], [`cut0://problems/${P}/outside-1`, facts(own)]);

  // Handed over with the seconds of files the songs were cut into first, one of them under a name cut0 has no song of: what the film plays counts, and both are said.
  const wrong = write('songs-of-files.tsv', ['film_from', 'film_to', 'song', 'song_from'], [[0, 18.5, 'Music/paper-boats.wav', 15], [18.5, 50, 'Music/old-street.wav', 0], [54, 71, 'render/boats-short.wav', 2]]); const r2 = await kit('used', made.at, '--name', 'outside-1', '--songs', wrong, '--file', movie, '--project', P); await look(); t.diagnostic(r2.out + r2.err); assert.equal(r2.code, 0, r2.err);
  assert.match(r2.out, /\nThe film plays 2 of its 3 stretches of songs from another second than the list says, and cut0 goes by what it hears:\n {2}0:18\.5 to 0:50\.0, old-street\.wav, 0 s in the list\. Heard is /); assert.match(r2.out, /\n {2}0:54\.0 to 1:11\.0, boats-short\.wav, no song cut0 knows, 2 s in the list\. Heard is paper-boats\.wav, 19\.3 s of it at 0:54\.0, until 1:11\.0\.\n/); assert.ok(!/has no song of this name/.test(r2.out), r2.out);
  const heard = await read(`cut0://problems/${P}/outside-1`); assert.deepEqual(facts(heard), facts(own)); assert.ok(Math.abs(heard.song_changes[0].full_hit_in_s - a.full_hit_in_s) < 0.3, heard.song_changes[0].says);

  // A sound somebody made, a ring over the end of the second song, is no song: nothing begins or ends with it, and it is named where it is heard. Only the kit says its name.
  execFileSync('ffmpeg', ['-nostdin', '-v', 'error', '-y', '-f', 'lavfi', '-i', 'sine=frequency=330:duration=3', '-ar', '48000', path.join(made.at, 'render-ring.wav')]);
  const rung = await kit('used', made.at, '--name', 'outside-1', '--songs', write('songs-and-ring.tsv', ['film_from', 'film_to', 'song', 'song_from'], [[0, 18.5, 'Music/paper-boats.wav', 15], [18.5, 50, 'Music/old-street.wav', made.quiet], [50, 53, 'render-ring.wav', 0], [54, 71, 'Music/paper-boats.wav', 19.3]]), '--file', movie, '--project', P); await look(); t.diagnostic(rung.out + rung.err); assert.equal(rung.code, 0, rung.err);
  assert.match(rung.out, /, and 3 stretches of 2 songs\.\nrender-ring\.wav: none of the songs is heard in it, and it is shorter than 30 s, so it counts as a sound and not as a song\.\n/); assert.match(rung.out, /\n0:54\.0, paper-boats\.wav after old-street\.wav\n {2}No song plays for 4 s before it, 0:50\.0 to 0:54\.0\. Beside the songs render-ring\.wav \(0:50\.0 to 0:53\.0\) is heard\.\n/); assert.ok(!/has no song of this name|where the list names none/.test(rung.out), rung.out);
  const beside = await read(`cut0://problems/${P}/outside-1`); assert.deepEqual(facts(beside), facts(own)); assert.equal(beside.checked.songs, 'checked'); assert.match(beside.song_changes[1].says, /Beside the songs a sound cut0 has no file of \(0:50\.0 to 0:53\.0\) is heard\./); assert.ok(!/render-ring/.test(JSON.stringify(beside)), 'no file is named');

  // Asked for by its name, and a version of it says where that stands.
  const asked = await tool(d, token, 'version_faults', { cut: 'outside-1' }); assert.equal(asked.status, 200, asked.text); assert.match(asked.json.text, /^cut0 checked outside-1: [^]*\nWhere one song gives way to another:\n- 0:18\.5, a[0-9a-f]{16} after a[0-9a-f]{16}\. No gap[^]*\nAll of it, each with its source: cut0:\/\/problems\/made\/outside-1$/);
  assert.match((await tool(d, token, 'version_faults', { version: id })).json.text, /\nThe whole of it, with each place where one song gives way to another: cut0:\/\/problems\/made\/outside-1$/);
  const none = await tool(d, token, 'version_faults', { cut: 'outside-7' }); assert.equal(none.status, 404); assert.match(none.text, /is no cut that was sent \(the newest: cut-1, outside-1\)/);

  // Handed over again without its songs it keeps them, and its sound too. Its songs can be handed over alone. A name cut0 has no song of, where the film plays none that it knows, stays a name, and
  // what the film plays where that list names nothing is heard and taken in.
  const again = await kit('used', made.at, '--name', 'outside-1', '--list', pieces, '--project', P); assert.match(again.out, /3 stretches of 2 songs, as they were handed over before\.\nrender-ring\.wav: none of the songs/, again.err);
  const other = await kit('used', made.at, '--name', 'outside-1', '--songs', write('songs-2.tsv', ['film_from', 'film_to', 'song', 'song_from'], [[0, 18.5, 'Music/paper-boats.wav', 15], [51, 53.5, 'Music/rope.wav', 0]]), '--project', P, '--json'); assert.equal(other.code, 0, other.err);
  const json = JSON.parse(other.out); assert.deepEqual([json.pieces, json.songs, json.sounds, json.unknown_songs, json.song_changes.length], [12, 2, undefined, ['rope.wav'], 3]); assert.match(json.line, /, and 2 stretches of 2 songs\.\n/); assert.match(json.line, /cut0 has no song of this name, so how it begins and ends is not known: rope\.wav\./); assert.match(json.song_changes[1].says, /^0:51\.0, rope\.wav after old-street\.wav\. No song plays for 1 s/);
  const [street_, boats_] = json.songs_not_in_list; assert.deepEqual([json.songs_not_in_list.length, street_.song, boats_.song], [2, 'old-street.wav', 'paper-boats.wav']); for (const [x, at, to, from] of [[street_, 18.5, 50, made.quiet], [boats_, 54, 71, 19.3]]) { assert.ok(Math.abs(x.at_s - at) < 0.35 && Math.abs(x.to_s - to) < 0.35, JSON.stringify(x)); assert.ok(Math.abs(x.song_from_s - x.at_s - (from - at)) < 0.02, JSON.stringify(x)); }
  assert.match(json.line, /The film plays songs where the list names none, and cut0 goes by what it hears: 0:18\.\d to 0:(?:49\.\d|50\.\d), old-street\.wav from [\d.]+ s of it on; 0:5[34]\.\d to 1:1[01]\.\d, paper-boats\.wav from [\d.]+ s of it on\./);
});
