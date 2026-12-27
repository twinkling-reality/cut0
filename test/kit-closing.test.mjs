// A cut that `cut0 kit send` sent, as the turn that made it ends: the person is given one line with one address, the
// one the send gave, and a list of its shots that they asked for by name is theirs, and no part the film lacks.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { ROOT, ownerPost, startTestDaemon, tool, waitFor } from './helpers.mjs';
import { change, kitFilmFolder } from './kit-film.mjs';
import { askFor } from '../src/claude-code/hooks.mjs';

const P = 'made';
test('one closing line with one address for a cut that was sent, and no word of the list they asked for', async (t) => {
  const film = kitFilmFolder({ Opening: ['white', 'gray'], Ending: ['blue', 'yellow'] });
  const dir = path.dirname(film);
  const d = await startTestDaemon('kit-closing', { dataDir: path.join(dir, 'data'), keyDir: path.join(dir, 'keys'), footage: [film], workFolders: false, workFoldersSettleMs: 0, claudeCode: false, fcpWatch: false });
  t.after(() => d.stop());
  const look = async () => { for (let i = 0; i < 3; i++) { d.workFolders.tick(); await d.workFolders.idle(); } };
  const kit = async (...args) => {
    const r = await new Promise((done) => { execFile(process.execPath, [path.join(ROOT, 'bin/cut0.mjs'), 'kit', args[0], film, ...args.slice(1), '--project', P, '--data', path.join(dir, 'data'), '--keys', path.join(dir, 'keys')], { maxBuffer: 1 << 26 }, (e, out, err) => done({ code: e?.code ?? 0, out, err })); });
    assert.equal(r.code, 0, r.err);
    await look();
    return r.out.trimEnd().split('\n').at(-1);
  };
  assert.equal((await tool(d, d.leadToken, 'ingest', { project: P, folder: film, title: 'Made up' })).status, 200);
  await waitFor(() => d.store.listAssets(P).length >= 7);
  await ownerPost(d, 'work_folder', { project: P, folder: film, on: true });
  const { connect } = (await ownerPost(d, 'connect', { project: P })).json;
  const token = /Bearer (\S+?)"/.exec(connect.line)[1];
  const hear = async (what, args) => {
    const r = await tool(d, token, what, { session: 'one', cwd: film, ...args });
    assert.equal(r.status, 200, r.text);
    if (r.json.heard) await tool(d, token, 'turn_news', { heard: r.json.heard });
    return r.json.text ?? '';
  };
  await hear('session_brief', { cwd: undefined });
  const film_page = `http://localhost:${d.port}/?project=${P}`;

  const said = await kit('send', '--name', 'cut-1', '--told', 'Four colours over one song.', '--no-clock');
  assert.equal(said, `cut-1 is ready to watch: ${film_page}`);
  // The list they asked for, beside the film, as anybody would write one.
  fs.mkdirSync(path.join(film, 'cuts'));
  const list = path.join(film, 'cuts/cut-1.tsv');
  fs.writeFileSync(list, ['n\tfilm_from\tfilm_to\tclip\tclip_from\tclip_to\tspeed\twhy', '1\t0\t2\twhite.mp4\t1\t3\t100\tIt begins bright', '2\t2\t4\tgray.mp4\t1\t3\t100\tIt gets darker'].join('\n'));
  await look();
  assert.doesNotMatch(await hear('version_faults', { at: 'step', files: [list] }), /known part/);
  const end = await hear('version_faults', { at: 'end' });
  assert.doesNotMatch(end, /known part|cuts/);
  assert.equal(end.split('\n').at(-1), said, 'the same line as the send gave');
  assert.equal(end.match(/http:/g).length, 1, end);
  assert.equal(await hear('version_faults', { at: 'end' }), '', 'and once');

  // An answer that ends with it already is not asked for it again.
  change(path.join(film, 'film/v1/ENDING.tsv'), (rows) => rows.map((r) => (/blue/.test(r.file) ? { ...r, file: 'Footage/red.mp4' } : r)));
  const next = await kit('send', '--name', 'cut-2', '--told', 'Red where it was blue.', '--no-clock');
  const asked = askFor({ hook_event_name: 'Stop', session_id: 'one', cwd: film, last_assistant_message: `Red now.\n\n${next}` });
  assert.doesNotMatch(await hear('version_faults', asked.args), /http:/);

  // What was changed after it was sent is not in it, and has an address of its own.
  change(path.join(film, 'film/v1/ENDING.tsv'), (rows) => rows.map((r) => (/red/.test(r.file) ? { ...r, file: 'Footage/green.mp4' } : r)));
  await look();
  assert.match(await hear('version_faults', { at: 'end' }), /A new version of "?ENDING"? is ready to look at: http:\S+\/#\/see\/b\d+$/i);
});

// A film of one part has no folder that holds several: the list they asked for is no part of it either.
test('the shot list beside the movie makes no part in a film of one part', async (t) => {
  const film = kitFilmFolder({ Weekend: ['white', 'gray'] });
  const dir = path.dirname(film);
  // The folder was looked at while its lists were empty, and their list is there before the part has its shots.
  const part = path.join(film, 'film/v1/WEEKEND.tsv');
  const shots = fs.readFileSync(part, 'utf8');
  fs.writeFileSync(part, shots.slice(0, shots.indexOf('\n') + 1));
  const d = await startTestDaemon('kit-one-part', { dataDir: path.join(dir, 'data'), keyDir: path.join(dir, 'keys'), footage: [film], workFolders: false, workFoldersSettleMs: 0, claudeCode: false, fcpWatch: false });
  t.after(() => d.stop());
  assert.equal((await tool(d, d.leadToken, 'ingest', { project: P, folder: film, title: 'Made up' })).status, 200);
  await waitFor(() => d.store.listAssets(P).length >= 7);
  await ownerPost(d, 'work_folder', { project: P, folder: film, on: true });
  const look = async () => { for (let i = 0; i < 3; i++) { d.workFolders.tick(); await d.workFolders.idle(); } };
  await look();
  fs.mkdirSync(path.join(film, 'cuts'));
  fs.writeFileSync(path.join(film, 'cuts/cut-1.tsv'), ['n\tfilm_from\tfilm_to\tclip\tclip_from\tclip_to\tspeed\twhy', ...['white', 'gray', 'red', 'green'].map((c, i) => `${i + 1}\t${(i * 2.5).toFixed(3)}\t${(i * 2.5 + 2.5).toFixed(3)}\t${c}.mp4\t1.250\t3.750\t100\tThe ${c} one`)].join('\n'));
  await look();
  fs.writeFileSync(part, shots);
  await look();
  assert.deepEqual(d.store.db.prepare('SELECT name FROM scenes WHERE project = ?').all(P).map((s) => s.name).filter(Boolean), ['Weekend'], 'by the name the film has for it');
});
