// What the agent hears of what the person said not to touch, and to keep, without asking: as a chat starts, at the save
// that breaks it, and before a cut is sent.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { ownerPost, startTestDaemon, tmpDir, tool } from './helpers.mjs';
import { freePort } from './free-port.mjs';
import { listFilm } from './list-film.mjs';
import { buildKitPreview } from '../src/kit/preview.mjs';

const P = 'made';
const ok = (r) => { assert.ok(r.status < 300, `${r.status} ${r.text}`); return r.json; };

test('a new chat hears it, a save that breaks it is told with the rows, and the cut is not sent', async (t) => {
  const root = tmpDir('stretches-told');
  const d = await startTestDaemon('stretches-told', { workFolders: false, workFoldersSettleMs: 0, claudeCode: false, fcpWatch: false, dataDir: path.join(root, 'data'), keyDir: path.join(root, 'keys'), port: await freePort() });
  t.after(() => d.stop());
  const f = listFilm(t, { store: d.store, root: path.join(root, 'film') });
  const shots = [['a', 0, 4], ['b', 0, 3], ['c', 2, 4], ['d', 0, 3], ['e', 0, 8]];
  const [a, b, c, dd, e] = shots;
  const sounds = [['song.m4a', 0, 0, 20]];
  f.send('cut-1', { Day: { shots, sounds } });
  const look = async () => { d.workFolders.tick(); await d.workFolders.idle(); d.workFolders.tick(); };
  const own = async (what, body = {}) => ok(await ownerPost(d, what, { project: P, ...body }));
  await own('work_folder', { folder: f.root, on: true });
  await look();
  const chat = async () => { const { line, lane } = (await own('connect')).connect; const token = /Bearer (\S+?)"/.exec(line)[1]; return { lane, hear: async (what, args = {}) => { const r = ok(await tool(d, token, what, args)); if (r.heard) ok(await tool(d, token, 'turn_news', { heard: r.heard })); return r.text; }, call: async (what, args) => ok(await tool(d, token, what, args)) }; };
  const one = await chat();
  await one.hear('session_brief', { session: 's1' });
  const other = await chat();
  await other.hear('session_brief', { session: 's9' });
  const said = await one.call('relay', { project: P, verdicts: [{ text: "that's it, don't touch it", verdict: 'lock', t: '0:04 to 0:12' }, { text: 'keep the first one', verdict: 'yes', t: '0:01' }] });
  assert.deepEqual(said.say_back, ['0:04 to 0:12: shots 2 to 4 in Day, not to be touched: it stays whole, as it is there', '0:01: shot 1 in Day, kept']);
  const [lock, keep] = said.items.map((x) => x.id);
  // The chat that was at work beside it hears it with its next message, a new one as it starts.
  assert.match(await other.hear('turn_news', { session: 's9' }), new RegExp(`${lock}.*said not to touch "shots 2 to 4 in Day at 0:04 to 0:12 in cut-1", which stays whole as it is`));
  const start = await one.hear('session_brief', { session: 's2' });
  assert.match(start, /What has to stay \(1 stretch, 1 shot\):/);
  assert.ok(start.includes(`- ${lock} (do not touch, it stays whole as it is): 0:04 to 0:12 of cut-1, shots 2 to 4 in "Day". "that's it, don't touch it"`), start);
  assert.match(start, new RegExp(`- ${keep} \\(keep this shot whole, said in the chat\\): 0 to 4 s of a\\S+, anywhere in the film\\. "keep the first one"`));

  const save = async (cut) => { f.write({ Day: cut }); await look(); return one.hear('version_faults', { session: 's1', files: [f.list('Day')], cwd: f.root, at: 'step' }); };
  const swapped = await save({ shots: [a, c, b, dd, e], sounds });
  assert.match(swapped, /- They said not to touch 0:04 to 0:12 of cut-1 \("that's it, don't touch it"\), and it is not as it was: the order is now V3, V2 and V4\. To put back: V2 rec 96-168 src 0-3; V3 rec 168-216 src 2-4\./);
  await assert.rejects(buildKitPreview(f.root, { name: 'cut-2', sent: true, told: 'made up', store: d.store, project: P }), (x) => {
    assert.match(x.message, /^They said not to touch 0:04 to 0:12 of cut-1/);
    assert.match(x.message, /\npic\tV2\tclip-b\.mov\t\/made\/clip-b\.mov\t0\t3\t96\t168\t/);
    assert.match(x.message, /\nNothing was sent\. Put it back as above/);
    return true;
  });
  // The first shot is out and the stretch comes earlier, whole, with its song: that is said in a line, and the shot is missed.
  const early = await save({ shots: [b, c, dd, e], sounds: [['song.m4a', 4, 0, 16]] });
  assert.match(early, new RegExp(`- ${keep}: Gone, and they keep it: shot 1 in Day, from 0:00 in cut-1\\. In their words: "keep the first one"`));
  assert.match(early, /- They said not to touch 0:04 to 0:12 of cut-1 \("that's it, don't touch it"\): it is whole, and starts 4 s earlier now\./);
  assert.doesNotMatch(early, /it is not as it was/);
});
