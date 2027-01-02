// What the agent hears when a list takes back what they asked for (src/undone.mjs), without asking: as it saves the list, and,
// once such a cut was sent all the same, among what is wrong with it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { ownerPost, startTestDaemon, tmpDir, tool } from './helpers.mjs';
import { freePort } from './free-port.mjs';
import { listFilm } from './list-film.mjs';

const P = 'made';
const ok = (r) => { assert.ok(r.status < 300, `${r.status} ${r.text}`); return r.json; };

test('a save that makes a shot as long again as they found too long is told, and a cut with it has it among its problems', async (t) => {
  const root = tmpDir('undone-told');
  const d = await startTestDaemon('undone-told', { workFolders: false, workFoldersSettleMs: 0, claudeCode: false, fcpWatch: false, dataDir: path.join(root, 'data'), keyDir: path.join(root, 'keys'), port: await freePort() });
  t.after(() => d.stop());
  const f = listFilm(t, { store: d.store, root: path.join(root, 'film') });
  const day = (long, more = []) => ({ Day: { shots: [['a', 0, 4], ['b', 0, long], ...more] }, Night: { shots: [['c', 0, 3], ['d', 0, 3]] } });
  f.send('cut-1', day(6));
  const look = async () => { d.workFolders.tick(); await d.workFolders.idle(); d.workFolders.tick(); };
  const own = async (what, body = {}) => ok(await ownerPost(d, what, { project: P, ...body }));
  await own('work_folder', { folder: f.root, on: true });
  await look();
  const { line } = (await own('connect')).connect;
  const token = /Bearer (\S+?)"/.exec(line)[1];
  const call = async (what, args) => ok(await tool(d, token, what, args));
  const hear = async (what, args) => { const r = await call(what, args); if (r.heard) await call('turn_news', { heard: r.heard }); return r.text; };
  await hear('session_brief', { session: 's1' });
  const [{ id }] = (await call('relay', { project: P, verdicts: [{ text: 'this is too long', verdict: 'note', t: '0:07' }] })).items;
  f.send('cut-2', day(3), null, { replies: [{ note: id, text: 'It is half as long.', at_s: null }] });
  await look();
  const save = async (cut, part = 'Day') => { f.write(cut); await look(); return hear('version_faults', { session: 's1', files: [f.list(part)], cwd: f.root, at: 'step' }); };

  assert.doesNotMatch(await save(day(3, [['e', 0, 2]])), /They said "this is too long"/, 'another shot beside it changes nothing of it');
  const told = await save(day(6, [['e', 0, 2]]));
  assert.ok(told.includes(`They said "this is too long" (${id}) at 0:07 of cut-1. Shot 2 in Day (a0000000000000062) was 6 s then, is 3 s in cut-2 and 6 s in these lists.`), told);
  // The chat stops here: the next one reads it on the page it starts with.
  const stands = async () => (await call('read', { uri: `cut0://so-far/${P}` })).text;
  assert.ok((await stands()).includes(`- That takes back "this is too long" (${id}), said of shot 2 in Day: they want less than 6 s, and it is 6 s by now.\n`), await stands());
  assert.doesNotMatch(await save({ ...day(6, [['e', 0, 2]]), Night: { shots: [['c', 0, 3], ['d', 0, 2]] } }, 'Night'), /too long/, 'the list of another part is not to blame');

  const problems = async (cut) => (await call('read', { uri: `cut0://problems/${P}/${cut}` })).problems.filter((x) => x.check === 'asked_for_and_undone');
  assert.deepEqual(await problems('cut-2'), []);
  const now = () => ({ date: new Date().toISOString() });
  f.send('cut-3', day(6, [['e', 0, 2]]), null, now());
  await look();
  const [found, ...more] = await problems('cut-3');
  assert.deepEqual([found.id, found.part, found.at_s, found.blocking, more.length], [id, 'Day', 4, true, 0]);
  assert.match(found.says, /They said "this is too long".* is 3 s in cut-2 and 6 s in cut-3\.$/);
  // A cut that says why is none: they have read it under their words.
  f.send('cut-4', day(3), null, now());
  f.send('cut-5', day(6), null, { ...now(), replies: [{ note: id, text: 'It is long again, so that the song can end.', at_s: null }] });
  await look();
  assert.deepEqual(await problems('cut-5'), []);
  // Where the list of a cut does not say when its pieces play none of this can be told, and that is said.
  f.send('cut-6', day(6), null, now());
  for (const part of ['Day', 'Night']) {
    const file = path.join(path.dirname(f.list(part)), 'sent/cut-6', path.basename(f.list(part))); const at = ['rec_in', 'rec_out'].map((c) => fs.readFileSync(file, 'utf8').split('\n').find((l) => l.startsWith('kind')).split('\t').indexOf(c));
    fs.writeFileSync(file, fs.readFileSync(file, 'utf8').split('\n').map((l) => (/^(?:pic|snd)\t/.test(l) ? l.split('\t').map((x, i) => (at.includes(i) ? '' : x)).join('\t') : l)).join('\n'));
  }
  await look();
  const all = await call('read', { uri: `cut0://problems/${P}/cut-6` });
  assert.match(all.checked['what they asked for before'], /^not checked: the list of cut-6 does not say when each of its pieces plays/);
  assert.match(all.line, /Not checked: .*what they asked for before/);
  const before = await call('read', { uri: `cut0://problems/${P}/cut-5` }); assert.equal(before.checked['what they asked for before'], undefined);
});
