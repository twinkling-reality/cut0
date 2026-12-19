// A film's clips are counted once, and every view counts them alike: what the project says it holds
// (Settings), the Library's short rows and the folders. Final Cut's own entry for a clip and a second
// file of it are that clip and no other; a sound is no clip. Every name is made up.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { boardGet, startTestDaemon, tmpDir } from './helpers.mjs';
import { DAEMON, extractorActor } from '../src/store.mjs';

let d;
const probe = extractorActor('probe', 'made', 'test');
let n = 0;
const asset = (path, type = 'video', more = {}) => {
  const id = `a${(++n).toString(16).padStart(16, '0')}`;
  d.store.recordAsset(probe, 'film', { id, path, type, ...more, probe: type === 'audio' ? { duration: 30 } : { duration: 8, width: 1920, height: 1080, rate: '30' } });
  return id;
};
const say = (id, name, value) => d.store.observe(d.store.startRun(extractorActor('fcp', 'made', 'test'), 'film', { asset: id }), [{ name, value }]);
// What each place says the film holds.
async function counts() {
  const [state, rows, folders] = await Promise.all(['state?project=film', 'media?project=film&kind=video&index=1', 'folders?project=film'].map((x) => boardGet(d, `/api/board/${x}`).then((r) => r.json)));
  const { assets, no_file } = state.projects.find((p) => p.id === 'film');
  return { assets, no_file, rows: [rows.matching, rows.clips.length], folders: Object.fromEntries(folders.folders.map((f) => [f.name, f.kinds])) };
}

before(async () => {
  d = await startTestDaemon('one-count', { dataDir: tmpDir('one-count') });
  d.store.createProject(DAEMON, { id: 'film', title: 'The quiet street' });
});
after(async () => { await d?.stop(); });

test('a clip is one clip, whatever cut0 knows it by, and a sound is none', async () => {
  const files = [1, 2, 3].map((i) => asset(`/made/day one/IMG_000${i}.mov`));
  asset('/made/songs/Low tide waltz.wav', 'audio');
  asset('/made/songs/The long way.wav', 'audio');
  assert.deepEqual(await counts(), { assets: { video: 3, audio: 2 }, no_file: undefined, rows: [3, 3], folders: { 'day one': { video: 3 }, songs: { audio: 2 } } });
  // Final Cut's entries: two for files that are here, one for a file that is not.
  const entries = [1, 2, 3].map((i) => asset(`fcp://library/made/media/m${i}`, 'video', { reference: true }));
  entries.slice(0, 2).forEach((id, i) => say(id, 'fcp.file', { asset: files[i] }));
  const there = await counts();
  assert.deepEqual([there.assets, there.no_file, there.rows], [{ video: 4, audio: 2 }, { video: 1 }, [3, 3]], 'the one only Final Cut has is said apart');
  // It is read in: it is that clip now, and no second one.
  files.push(asset('/made/day one/IMG_0004.mov'));
  say(entries[2], 'fcp.file', { asset: files[3] });
  const all = await counts();
  assert.deepEqual([all.assets, all.no_file, all.rows], [{ video: 4, audio: 2 }, undefined, [4, 4]]);
  // A second file of a clip.
  const copy = asset('/made/sent/IMG_0001 small.mov');
  assert.equal((await counts()).assets.video, 5, 'not known to be one yet');
  say(copy, 'copy.of', { of: files[0], offset_s: 0, looked: [{ asset: files[0], same: true }] });
  const once = await counts();
  assert.deepEqual([once.assets.video, once.rows], [4, [4, 4]], 'once it is');
  assert.deepEqual(once.folders.sent, { video: 1 }, 'a folder says what is in it');
});
