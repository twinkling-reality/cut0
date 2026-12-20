// What each version of a part does against the one in the film (src/against.mjs), on a made-up film: the
// shot its picture is of, the shots and seconds it has more or fewer, and where its music comes in. Then
// the words the Film screen makes of those numbers (src/board/version-words.js). Nothing here opens a page.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { tmpDir } from './helpers.mjs';
import { openStore, DAEMON, agentActor, extractorActor } from '../src/store.mjs';
import { createStory } from '../src/story.mjs';
import { createShotsViews } from '../src/shots.mjs';
import { versionsAgainst } from '../src/against.mjs';
import { measuredWords, doesWords, shortName, calledOf } from '../src/board/version-words.js';

const CLIPS = Object.fromEntries([...'ABCDEF'].map((k, i) => [k, `a${String(i + 1).repeat(16)}`]));
const SONG = 'a9999999999999999';
const r = (k, a, b) => ({ asset: CLIPS[k], in: String(a), out: String(b) });

function madeFilm(name) {
  const dir = tmpDir(name);
  const store = openStore(path.join(dir, 'cut0.db'));
  store.createProject(DAEMON, { id: 'demo', title: 'Demo' });
  createStory({ store, previews: null });
  const env = extractorActor('probe', 'ffprobe', 'test');
  for (const [k, id] of Object.entries(CLIPS)) store.recordAsset(env, 'demo', { id, path: path.join(dir, `${k}.mov`), reference: false, type: 'video', probe: { type: 'video', duration: 60, duration_exact: '60', rate: '25', width: 1920, height: 1080 } });
  store.recordAsset(env, 'demo', { id: SONG, path: path.join(dir, 'song.wav'), reference: false, type: 'audio', probe: { type: 'audio', duration: 90, duration_exact: '90' } });
  const add = (label, ranges, more = {}) => store.addBranch(agentActor('lane-a'), 'demo', { scene: 'Opening', label, why: 'Made up', ranges, ...more });
  const song = (at) => ({ song: { asset: SONG, song_in: 0, film_in: at } });
  const ids = {
    film: add('Opening v1', [r('A', 0, 4), r('B', 0, 4), r('C', 0, 4), r('D', 0, 4)], song(6)).id,
    short: add('Opening v2', [r('A', 0, 4), r('E', 10, 12), r('D', 0, 4)], song(0)).id,
    later: add('Opening v3', [r('A', 0, 4), r('E', 10, 13), r('F', 2, 6), r('D', 0, 4)], song(6)).id,
    sound: add('Opening v4', [r('A', 0, 4), r('B', 0, 4), r('C', 0, 4), r('D', 0, 4)], song(0)).id,
    plain: add('Opening v6', [r('B', 0, 4)]).id,
    cut: add('Opening v5', [r('A', 0, 4), r('B', 0, 4), r('C', 0, 2), r('D', 0, 4)], song(6)).id,
  };
  const scene = store.getBranch(ids.film).scene;
  const pick = store.ownerBegin([{ op: 'story_pick', project: 'demo', choice: `versions:${scene}`, option: ids.film }]);
  store.ownerFinish({ challenge: pick.challenge, events: pick.events });
  return { store, scene, ids };
}
const ask = (store, scene, followed = null) => createShotsViews({ store, followed, keeps: null, against: versionsAgainst }).route('/api/board/shots/against', new URLSearchParams({ project: 'demo', part: scene }));

test('each version against the one in the film: its first other shot, its numbers, its music', () => {
  const { store, scene, ids } = madeFilm('against');
  try {
    const read = ask(store, scene);
    const of = (k) => read.versions.find((v) => v.version === ids[k]);
    assert.equal(read.in_film, ids.film);
    // The one in the film: its own first shot, and nothing it is measured against.
    assert.deepEqual([of('film').picture.shot, of('film').picture.clip, of('film').against], [1, CLIPS.A, null]);
    // The first shot where another stands, not the first shot they share.
    assert.deepEqual([of('short').picture.shot, of('short').picture.clip], [2, CLIPS.E]);
    assert.ok(of('short').picture.at_s >= 10 && of('short').picture.at_s <= 12, 'a moment inside that shot');
    assert.deepEqual([of('short').against.shots, of('short').against.duration_s, of('short').against.music], [-1, -6, { at_s: 0 }]);
    // That shot is on the version before it already: the next one that differs.
    assert.deepEqual([of('later').picture.shot, of('later').picture.clip], [3, CLIPS.F]);
    // Only its sound differs: the first shot, and the read says so.
    assert.deepEqual([of('sound').picture.shot, of('sound').against.same_pictures, of('sound').against.music], [1, true, { at_s: 0 }]);
    // Only one shot is shorter: that shot.
    assert.deepEqual([of('cut').picture.shot, of('cut').against.trimmed, of('cut').against.new], [3, 1, 0]);
    // What the page says of those numbers.
    assert.deepEqual(['film', 'short', 'later', 'sound', 'cut'].map((k) => measuredWords(of(k))),
      ['4 shots, 16 s', '1 shot fewer, 6 s shorter, music from the start', '2 shots replaced, 1 s shorter', 'Same shots, music from the start', '2 s shorter']);
    assert.throws(() => ask(store, 'no such part'), (e) => e.status === 404);
  } finally { store.close(); }
});

test('a version from a folder is measured by its file, a shot with no clip of cut0 among its shots', () => {
  const { store, scene, ids } = madeFilm('against-file');
  try {
    const s = (asset, a, b, rec, more = {}) => ({ asset, media: 'made up', in: a, out: b, rec, ...more });
    // The file of a version with no song of its own says: a rendered title cut0 has no clip of, then E with its peak, then D.
    const files = { [ids.plain]: { frame: 1 / 25, shots: [{ media: 'title.mov', rec: [0, 50] }, s(CLIPS.E, 20, 24, [50, 150], { peak: 22.5 }), s(CLIPS.D, 0, 4, [150, 250])] } };
    const read = ask(store, scene, { versionOf: (_p, b) => files[b] ?? null });
    const v = read.versions.find((x) => x.version === ids.plain);
    assert.deepEqual(v.picture, { shot: 2, clip: CLIPS.E, at_s: 22.5, out_s: 24 }, 'the first other shot cut0 has the clip of, at its peak');
    assert.deepEqual([v.shots, v.duration_s, v.against.duration_s, v.against.music], [3, 10, -6, null], 'its length from its frames; its music is not known, so nothing is said of it');
  } finally { store.close(); }
});

test('the words of a version: its maker\'s, or what is measured, never both; its name without its part\'s', () => {
  const row = { shots: 12, duration_s: 80, against: { shots: 0, duration_s: 0.2, new: 0, gone: 0, moved: 2, trimmed: 0, same_pictures: false, sound: null, music: { none: true } } };
  assert.equal(measuredWords(row), '2 shots moved, no music');
  assert.equal(measuredWords({ ...row, against: { ...row.against, new: 12, duration_s: 75 } }), 'All shots differ, 1 min 15 s longer, no music');
  assert.equal(measuredWords({ ...row, against: { ...row.against, same_pictures: true, moved: 0, sound: true, music: null } }), 'Same shots, other sound');
  assert.equal(measuredWords({ shots: 0 }), null);
  assert.equal(doesWords({ line: 'Opens on the engines alone.', direction: 'Another way', reason: 'Because' }, row), 'Opens on the engines alone.');
  assert.equal(doesWords({ line: null, direction: null, reason: 'Because' }, row), '2 shots moved, no music');
  assert.equal(doesWords({ line: null, direction: null, reason: 'Because' }, null), 'Because');
  assert.equal(shortName({ own: 'v4', label: 'Harbour at dawn v4' }, 'Harbour at dawn'), 'v4');
  assert.equal(shortName({ own: null, label: 'Harbour at dawn, boats first' }, 'Harbour at dawn'), 'Boats first');
  assert.equal(shortName({ own: null, label: 'Harbour-at-dawn v2' }, 'Harbour at dawn'), 'v2');
  assert.equal(shortName({ own: null, label: 'Harbour at dawn' }, 'Harbour at dawn'), 'Harbour at dawn');
});

test('a version is called by its maker\'s words, else by the words of its own name, else by what is measured of it', () => {
  const row = { shots: 8, duration_s: 34, against: { shots: -4, duration_s: -12 } };
  const called = (v, r = row) => { const c = calledOf({ line: null, direction: null, reason: null, ...v }, 'Harbour', r); return [c.does, c.number]; };
  assert.deepEqual(called({ label: 'Harbour v3', line: 'Opens on the engines alone.' }), ['Opens on the engines alone.', 'v3']);
  assert.deepEqual(called({ label: 'Harbour first light' }), ['First light', null]);
  assert.deepEqual(called({ label: 'Harbour v2 slower' }), ['Slower', 'v2']);
  assert.deepEqual(called({ label: 'Harbour v3' }), [measuredWords(row), 'v3']);
  assert.deepEqual(called({ label: 'Harbour take 4' }), [measuredWords(row), 'Take 4']);
  assert.deepEqual(called({ label: 'Harbour v3' }, null), ['v3', null]);
  assert.deepEqual(called({ label: '2 people at the rail' }), ['2 people at the rail', null]);
});
