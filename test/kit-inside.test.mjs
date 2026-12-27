// A film that an agent begins in a folder of its own inside the one the person turned on, as agents do. Their Film page has the
// cuts that are sent there, whole, and what cut0 kit says of them is what is so. The film is plain colours made here.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { boardGet, mint, ownerPost, startTestDaemon, tool, waitFor } from './helpers.mjs';
import { kitFilmFolder, runKit } from './kit-film.mjs';
import { cutsFrom, insideOne, madeInside } from '../src/kit/film-here.mjs';
import { buildKitPreview } from '../src/kit/preview.mjs';
import { inferProjectRoot } from '../src/sent-films.mjs';
import { filmFolder } from '../src/work-folders/project-format.mjs';

const P = 'made';
let d; let given; let film; let made;
const send = (dir, name, told) => buildKitPreview(dir, { name, sent: true, told, store: d.store, project: P });
const cuts = async () => (await boardGet(d, `/api/board/film-cut?project=${P}`)).json;
const read = () => d.store.db.prepare("SELECT json_extract(value, '$.file') AS file FROM observations WHERE project = ? AND name = 'work_folder.version'").all(P).map((r) => r.file);
// Until cut0 has read the lists of a cut that was sent.
const look = (name) => waitFor(async () => { d.workFolders.tick(); await d.workFolders.idle(); return read().some((f) => f.includes(`/sent/${name}/`)); }, { timeoutMs: 60000 });
const real = (dir) => fs.realpathSync(dir);

before(async () => {
  made = kitFilmFolder(); given = path.dirname(made); film = path.join(given, 'work', 'reel'); fs.mkdirSync(path.join(given, 'work')); fs.renameSync(made, film);
  // The footage is theirs and lies in their folder, and the agent's folder has a link to it.
  fs.renameSync(path.join(film, 'Footage'), path.join(given, 'Footage')); fs.symlinkSync(path.join(given, 'Footage'), path.join(film, 'Footage'));
  d = await startTestDaemon('kit-inside', { claudeCode: false, fcpWatch: false, workFolders: false, workFoldersSettleMs: 0 });
  assert.ok((await ownerPost(d, 'ingest', { project: P, folder: path.join(given, 'Footage'), title: 'Made up' })).status < 300);
  await waitFor(() => d.store.listAssets(P).length === 6, { timeoutMs: 60000 });
});
after(() => d?.stop());

test('a cut that is sent from a folder inside the one they turned on is on their page, whole, and is said to be', { timeout: 300000 }, async () => {
  // Where nothing is turned on, that is said.
  assert.deepEqual(cutsFrom(d.store, P, given), { in_cut0: false }); assert.equal(insideOne(d.store, film), null);
  assert.ok((await ownerPost(d, 'work_folder', { project: P, folder: given, on: true })).status < 300);
  // Also before cut0 has read a list there.
  const first = await send(film, 'cut-1', 'The whole day.');
  assert.deepEqual(read(), []); assert.equal(first.sent.in_cut0, true); assert.doesNotMatch(first.line, /does not look in this folder|follow the folder|has not got this cut/);
  await look('cut-1'); assert.equal(inferProjectRoot(d.store, P), real(film));
  const page = await cuts();
  assert.deepEqual([page.newest, page.cuts.map((c) => [c.name, c.told]), page.cut.duration_s], ['cut-1', [['cut-1', 'The whole day.']], 12]);
  assert.deepEqual(page.cut.parts.map((p) => p.name), ['Opening', 'Middle', 'Ending'], 'in the order of the film, called as its own list calls them');
  const sent = (await boardGet(d, `/api/board/sent-films?project=${P}`)).json; assert.deepEqual([sent.current, sent.films.map((f) => [f.name, f.has_phone])], ['cut-1', [['cut-1', true]]]);
  // The next one is read the same way, once cut0 has its lists.
  assert.equal((await send(film, 'cut-2', 'The same day, with the song a little lower.')).sent.in_cut0, true); assert.equal((await cuts()).newest, 'cut-2');
  // Another chat, another day, stands in the folder that is on: the commands find the film, and say where it is.
  const list = path.join(film, 'film/v1/OPENING.tsv'); fs.writeFileSync(list, `# said V1 [0-48] white, 1-3 | it begins\n${fs.readFileSync(list, 'utf8')}`);
  const chat = await mint(d, 'chat-two', ['read']); const page2 = (await tool(d, chat, 'read', { uri: `cut0://so-far/${P}` })).text;
  assert.match(page2, /cut0 kit lay \. --say .*The story lies in film\/v1 of the folder its answer names, a line for each shot\./);
  const voices = runKit(['voices', given, '--data', d.dataDir]); assert.equal(voices.code, 0, voices.err); assert.match(voices.out, /^In work\/reel, where the film of this folder is made\.\n/);
  assert.equal(madeInside(d.store, given), real(film)); assert.equal(madeInside(d.store, given, 'another'), null, 'another film was named');
  // Never through a link, out of what they turned on.
  const away = path.join(path.dirname(given), `${path.basename(given)}-away`); fs.cpSync(path.join(film, 'film'), path.join(away, 'film'), { recursive: true }); fs.copyFileSync(path.join(film, 'cut0.project.json'), path.join(away, 'cut0.project.json'));
  fs.symlinkSync(away, path.join(given, 'work', 'linked')); assert.equal(filmFolder(d.store, P, real(given), ['work/linked']), real(given)); assert.equal(filmFolder(d.store, P, real(given), ['work/linked', 'work/reel']), real(film)); fs.rmSync(away, { recursive: true });
  assert.doesNotMatch(runKit(['voices', film, '--data', d.dataDir]).out, /where the film of this folder is made/);
});

test('whoever begins another film in a folder inside is told where the film of this folder is', { timeout: 300000 }, async () => {
  const inside = path.join(given, 'work', 'again'); const args = ['--data', d.dataDir];
  const said = runKit(['init', inside, '--project', P, ...args]); assert.equal(said.code, 0, said.err);
  assert.match(said.out, new RegExp(`^This is inside ${real(given)}, which is the film's own folder in cut0\\. Begin the film there and not here: cut0 kit init "${real(given)}"\\.`));
  const outer = runKit(['init', given, '--project', P, ...args]); assert.equal(outer.code, 0, outer.err); assert.doesNotMatch(outer.out, /This is inside/);
  // The film has a folder of its own now, but the cuts were sent from inside: their page keeps them until one is sent from there.
  assert.equal(inferProjectRoot(d.store, P), real(film)); assert.equal((await cuts()).cuts.length, 2);
  fs.writeFileSync(path.join(given, 'film/v1/LAST-SENT.txt'), 'renders/cut-3-phone.mp4\n');
  assert.equal(inferProjectRoot(d.store, P), real(given)); assert.deepEqual(cutsFrom(d.store, P, film), { in_cut0: false, film_folder: real(given) });
  const other = await send(film, 'cut-4', 'The day once more, from another folder.'); assert.equal(other.sent.in_cut0, false);
  assert.ok(other.line.includes(`Their Film page has not got this cut: cut0 has the cuts of this film from ${real(given)}. Put these lists there and send it from there.`), other.line); assert.doesNotMatch(other.line, /ask the owner/);
});
