// The checks of many versions read the film once between two events, and say of each version what they
// say of it alone (filmNow in src/timeline-expand.mjs). Made-up data in the system temp folder.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { openStore, OWNER } from '../src/store.mjs';
import { checkDraft } from '../src/learning.mjs';
import { createStory } from '../src/story.mjs';
import { createScenePlans } from '../src/scene-plan.mjs';
import { reviewVersion } from '../src/critic.mjs';
import { shotsOfVersion } from '../src/shots.mjs';
import { tempDir } from './temp-folder.mjs';
import { makeRealSize } from './real-size-made.mjs';

const ROOT = tempDir('film-once');
const KEY = crypto.createHash('sha256').update('a made-up key').digest();
let n = 0;
function open() {
  const file = path.join(ROOT, `c${++n}.db`);
  if (n > 1) fs.copyFileSync(path.join(ROOT, 'c1.db'), file);
  const s = openStore(file, { key: KEY });
  createStory({ store: s, previews: null });
  createScenePlans({ store: s });
  let reads = 0;
  const rows = s.sceneRows;
  s.sceneRows = (...a) => { reads += 1; return rows(...a); };
  return { s, reads: () => reads };
}
{
  const { s } = open();
  makeRealSize(s, { size: { clips: 24, parts: 3, versions: 3, shots: 6, rules: 4, reads: 2 } });
  for (const measure of ['footage.repeat', 'clip.adjacent', 'sound.level_jump', 'camera.clash']) {
    const payload = checkDraft(s.db, 'film', { measure, text: `rule for ${measure}` });
    s.appendEvents([{ env: { ...OWNER, project: 'film', ref: (id) => `q${id}`, class: 'D' }, kind: 'check', payload }]);
  }
  s.db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
  s.close();
}
const versionsOf = (s) => [...s.listBranches({ project: 'film' }).map((b) => b.id), 'film'];

test('the film is read once for all its versions, and again after an event', () => {
  const { s, reads } = open();
  const versions = versionsOf(s);
  assert.ok(versions.length >= 9, `${versions.length} versions`);
  for (const v of versions) reviewVersion(s, 'film', v);
  assert.ok(reads() <= 2, `the film was read ${reads()} times for ${versions.length} versions`);
  const reviewed = reads();
  for (const v of versions) shotsOfVersion(s, 'film', v);
  assert.ok(reads() - reviewed <= 2, `and ${reads() - reviewed} times for their shots`);
  const before = reads();
  s.ownerWords({ project: 'film', text: 'keep the quiet part' });
  reviewVersion(s, 'film', versions[0]);
  assert.ok(reads() > before, 'what was said since is looked at');
  s.close();
});

test('each version is told as it is told alone, in whatever order they are asked for', () => {
  const one = open();
  const versions = versionsOf(one.s);
  const said = (s, v) => JSON.stringify([reviewVersion(s, 'film', v), shotsOfVersion(s, 'film', v)]);
  const together = new Map(versions.map((v) => [v, said(one.s, v)]));
  one.s.close();
  const other = open();
  for (const v of [...versions].reverse()) assert.equal(said(other.s, v), together.get(v), v);
  other.s.close();
  for (const v of [versions[0], versions.at(-2), 'film']) {
    const alone = open();
    assert.equal(said(alone.s, v), together.get(v), `${v} alone`);
    alone.s.close();
  }
  assert.ok([...together.values()].some((x) => JSON.parse(x)[0].findings.length > 2), 'there is something to find');
});
