// A clip whose reading failed is never told as one with nobody or nothing in it: every answer about the footage says how many
// could not be looked at, and why. Made-up clips and findings.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { tmpDir } from './helpers.mjs';
import { BY_PICTURE, NOBODY, SEEN, WHO, notLooked, notLookedIn, notLookedLine } from '../src/not-looked.mjs';
import { whereElse } from '../src/where-else.mjs';
import { footageLooked, parseFootageQuery, queryFootage } from '../src/footage-analysis.mjs';
import { facesOfProject } from '../src/faces.mjs';
import { DAEMON, extractorActor, openStore } from '../src/store.mjs';

const E = extractorActor('probe', 'ffprobe', 'test');
const V = extractorActor('vision', 'Vision', 'test');
const id = (n) => `a${String(n).padStart(16, '0')}`;
const READER = { owner: false, seen: () => true, shown: () => true, speechSeen: () => true };

function film(name) {
  const dir = tmpDir(name);
  const store = openStore(path.join(dir, 'cut0.db'));
  store.createProject(DAEMON, { id: 'film', title: 'Film' });
  const real = store.settingOf;
  const on = { __proto__: store, settingOf: (p, k) => (k === 'vision.faces' ? true : real(p, k)) };
  for (let n = 1; n <= 8; n++) store.recordAsset(E, 'film', { id: id(n), path: path.join(dir, `clip_${n}.mov`), type: 'video', probe: { type: 'video', duration: 4, width: 640, height: 360, rate: '25' } });
  const fails = (kind, n, why, error = 'made up') => store.finishJob(store.enqueueJob({ project: 'film', ref: id(n), kind }).id, 'failed', { error, data: { why } });
  const sees = (n, label) => store.observe(store.startRun(V, 'film', { asset: id(n), params: {} }), [{ name: 'vision.frames', value: { frames: [{ t: 0.5, labels: [[label, 0.9]], people: 0 }] } }]);
  return { store: on, dir, fails, sees };
}

test('it is said how many could not be looked at, why, and what cut0 does about it, the most common reason first', () => {
  const { store, fails, sees } = film('not-looked');
  assert.equal(notLookedLine(notLooked(store, 'film', SEEN)), null);
  fails('vision', 1, 'mac-busy');
  assert.equal(notLookedLine(notLooked(store, 'film', SEEN)), '1 clip could not be looked at, which does not say that nothing is in it: this Mac had too much to do. cut0 tries it again by itself.');
  fails('vision', 2, 'mac-pictures');
  fails('vision', 3, 'damaged');
  // What an older cut0 left with no cause.
  fails('vision', 4, 'other', 'Building espresso plan [espresso error: -1]');
  fails('vision', 5, 'other', "/Users/somebody/private.mov: it's odd");
  assert.equal(notLookedLine(notLooked(store, 'film', SEEN)), '5 clips could not be looked at, which does not say that nothing is in them: this Mac had too much to do (3); the file is damaged and has to be fetched again (1); the step that looks at it failed (1). cut0 tries 3 of them again by itself.');
  // Looked at before, held back, or waiting for its turn again: none of these.
  sees(3, 'boat');
  store.hold(DAEMON, { asset: id(5), hold: true, project: 'film' });
  store.retryJob(store.jobFor('vision', id(4), 'film').id, 'again');
  assert.deepEqual([...notLooked(store, 'film', SEEN).keys()], [id(1), id(2)]);
  store.close();
});

test('a photo an older cut0 could not open is told so until this one has tried it', () => {
  const { store, fails } = film('not-looked-older');
  fails('visual-embed', 1, 'other', 'cannot identify image file');
  assert.equal(notLookedLine(notLooked(store, 'film', BY_PICTURE)), '1 clip could not be looked at, which does not say that nothing is in it: an older cut0 could not open the picture. cut0 tries it again by itself.');
  store.db.prepare("UPDATE main.jobs SET data = json_set(data, '$.better', 'stills') WHERE kind = 'visual-embed'").run();
  assert.equal(notLookedLine(notLooked(store, 'film', BY_PICTURE)), '1 clip could not be looked at, which does not say that nothing is in it: the step that looks at it failed.');
  store.close();
});

test('find and the footage count them apart from what was looked through and from what is not read yet', () => {
  const { store, fails, sees } = film('not-looked-find');
  sees(1, 'boat'); sees(2, 'boat');
  fails('vision', 3, 'mac-busy');
  const all = () => queryFootage(store, 'film', parseFootageQuery(new URLSearchParams('q=giraffe&view=clips')), READER).looked;
  assert.match(all(), /^Searched 2 clips .* 5 more clips \(20 seconds\) are not read yet\. 1 more clip could not be looked at, which does not say that nothing is in it: this Mac had too much to do\. cut0 tries it again by itself\./);
  assert.match(footageLooked(store, 'film', READER).looked, /1 more clip could not be looked at/);
  // Nothing was written in the log since, and the answer is another.
  fails('vision', 4, 'damaged');
  assert.match(all(), /4 more clips \(16 seconds\) are not read yet\. 2 more clips could not be looked at/);
  store.close();
});

test('who is in the film says of how many clips it is not known', () => {
  const { store, fails } = film('not-looked-faces');
  fails('faces', 1, 'mac-busy'); fails('faces-reid', 1, 'mac-busy'); fails('faces-reid', 2, 'gone');
  const said = '2 clips could not be looked at, which does not say that nobody is in them: this Mac had too much to do (1); the file is not where it was (1). cut0 tries 1 of them again by itself.';
  assert.equal(notLookedLine(notLooked(store, 'film', WHO), { what: NOBODY }), said);
  const faces = facesOfProject(store, 'film', { reader: READER });
  assert.equal(faces.clips_not_looked_at, 2);
  assert.ok(faces.line.endsWith(said), faces.line);
  assert.ok(queryFootage(store, 'film', parseFootageQuery(new URLSearchParams('view=people')), READER).line.endsWith(said));
  const one = 'which does not say that nobody is in it: this Mac had too much to do. cut0 tries it again by itself.';
  assert.ok(whereElse(store, 'film', { clips: [id(1)], reader: READER }).line.endsWith(one));
  assert.ok(!whereElse(store, 'film', { clips: [id(3)], reader: READER }).line.includes('could not be looked at'));
  assert.deepEqual([notLookedIn(store, 'film', id(1)), notLookedIn(store, 'film', id(3))], [{ who_is_in_it: 'this Mac had too much to do' }, null]);
  store.close();
});
