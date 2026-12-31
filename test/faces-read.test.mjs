// While the readers of faces are at a large film, what they bring is taken together (src/faces-read.mjs): the people are not grouped anew for every
// clip. What the person said counts at once, and once the readers are through everything does.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { facesAnd, facesUpTo, facesWere } from '../src/faces-read.mjs';

const made = (clips) => {
  const db = new DatabaseSync(':memory:'); db.exec('CREATE TABLE observations (event INTEGER, project TEXT, name TEXT); CREATE TABLE asset_paths (project TEXT, asset TEXT); CREATE TABLE jobs (project TEXT, kind TEXT, status TEXT)');
  for (let i = 0; i < clips; i++) db.prepare('INSERT INTO asset_paths VALUES (?, ?)').run('film', `a${i}`);
  const face = (e, name = 'vision.faces_reid') => db.prepare('INSERT INTO observations VALUES (?, ?, ?)').run(e, 'film', name); const jobs = (n) => { db.exec('DELETE FROM jobs'); for (let i = 0; i < n; i++) db.prepare("INSERT INTO jobs VALUES ('film', 'faces-reid', 'queued')").run(); };
  return { store: { db }, face, jobs, mark: (now) => Object.values(db.prepare(facesAnd(['fcp.file'])).get('film', facesUpTo({ db }, 'film', now))).join(':') };
};
const MIN = 60000;

test('faces that come in while more are to be read are taken together, every ten minutes and at the end', () => {
  const m = made(200); m.face(1); m.jobs(3); assert.equal(m.mark(0), '1:1'); m.face(2); m.face(3); assert.equal(m.mark(MIN), '1:1'); assert.equal(m.mark(9 * MIN), '1:1'); assert.equal(m.mark(10 * MIN), '3:3');
  m.face(4); assert.equal(m.mark(11 * MIN), '3:3'); m.jobs(0); assert.equal(m.mark(11 * MIN), '4:4');
});
test('any other record counts at once, also while faces wait', () => {
  const m = made(200); m.face(1); m.jobs(1); m.mark(0); m.face(2); m.face(3, 'fcp.file'); assert.equal(m.mark(MIN), '3:2');
});
test('a small film is grouped with every face', () => { const m = made(20); m.face(1); m.jobs(1); m.mark(0); m.face(2); assert.equal(m.mark(MIN), '2:2'); });
test('after a start it goes on from the last face that was put down', () => {
  const m = made(200); m.face(1); m.face(2); m.jobs(1); facesWere(m.store, 'film', 1, 0); assert.equal(m.mark(MIN), '1:1'); assert.equal(m.mark(10 * MIN), '2:2');
  const none = made(200); none.face(5); none.jobs(1); facesWere(none.store, 'film', undefined, 0); assert.equal(none.mark(0), '5:1');
});
