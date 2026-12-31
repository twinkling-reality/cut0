// The songs of a cut through the daemon: what is wrong with where they are cut, which song suits a scene, and one scene with several
// songs side by side. The film, its songs and the voice in them are made here, so every fault lies at a second that is known.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { ROOT, boardGet, mint, ownerPost, startTestDaemon, tool, waitFor } from './helpers.mjs';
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
  const r = await kit('send', made.at, '--name', 'cut-1', '--told', 'Two songs.', '--no-clock', '--project', P); assert.equal(r.code, 0, r.err); await look();
});
after(async () => { await d?.stop(); });

test('a song that is cut in a sung line, comes in quietly after a loud one or stops where nothing ends is told, with its second and a better one', async (t) => {
  const r = await read(`cut0://problems/${P}/cut-1`); const songs = r.problems.filter((x) => x.source === 'songs'); t.diagnostic(songs.map((x) => `${x.at_s} ${x.part} ${x.check}: ${x.says}`).join('\n')); assert.equal(r.checked.songs, 'checked');
  assert.deepEqual(songs.map((x) => [x.check, x.at_s, x.part]), [['song_cut_in_line', 18.5, 'Opening'], ['song_enters_quiet', 18.5, 'Opening'], ['song_stops_anywhere', 71, 'Ending']]); assert.ok(songs.every((x) => !x.blocking && x.clips.length));
  // The line is the one from 32.5 to 34.2 s, so the song could have stopped 0.7 s later, or 1 s before it.
  const better = Number(/at 0:(\d+\.\d) of the cut, ([\d.]+) s of the song/.exec(songs[0].says)[1]); assert.ok(Math.abs(better - (18.5 + made.one.lines[5][1] - 33.5)) < 0.25, songs[0].says);
  assert.match(songs[1].says, /\d+(\.\d)? dB quieter/); const full = Number(/from ([\d.]+) s of the song/.exec(songs[1].says)[1]); assert.ok(Math.abs(full - made.two.truth.sections[2].from) < 0.2, songs[1].says);
  assert.ok(!/one\.wav|two\.wav/.test(JSON.stringify(r)), 'no file is named');
});
