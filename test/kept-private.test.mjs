// What the owner marks private is kept private, or refused: never stored where every agent reads it.
import assert from 'node:assert/strict';
import path from 'node:path';
import { test, before, after } from 'node:test';
import { ownerPost, startTestDaemon } from './helpers.mjs';
import { makePrivateFilm } from './private-made.mjs';
import { tempDir } from './temp-folder.mjs';

let d, film;
before(async () => {
  const dir = tempDir('kept-private');
  d = await startTestDaemon('kept-private', { dataDir: path.join(dir, 'data'), keyDir: path.join(dir, 'keys'), claudeProjects: path.join(dir, 'none') });
  film = await makePrivateFilm(d, dir);
});
after(() => d?.stop());

const eventsAfter = (id) => d.store.db.prepare('SELECT id, kind, class, payload FROM events WHERE id > ? ORDER BY id').all(id);

test('an action the owner marks private writes nothing that is less private, or is refused', async () => {
  const bodies = {
    identity: { id: 'lantern', title: 'WORD' }, outlet: { id: 'window', title: 'WORD', identity: 'harbour' }, project_title: { title: 'WORD' },
    arc: { title: 'WORD' }, series: { id: 'nights', title: 'WORD' }, override: { ruling: 'k1', reason: 'WORD' },
    reference: { asset: film.a, reason: 'WORD', made_by_ai: 'no' }, fact: { text: 'WORD', source: 'WORD', date: '2026-01-01' },
    setting: { name: 'run.keep_awake', value: true }, tag: { asset: film.a, tag: 'WORD' }, hold: { asset: film.a }, place: { identity: 'harbour' },
    words: { text: 'WORD', about: `cut0://range/${film.a}/0-1` }, precedent: { kind: 'note', scene: film.opening, text: 'WORD' }, verdict: { target: film.v2, verdict: 'keep', note: 'WORD' },
    keep: { version: film.v2, shot: 1, text: 'WORD' }, lock: { version: film.v1, text: 'WORD' }, range_fact: { asset: film.a, from_s: 0, to_s: 1, kind: 'mood', label: 'WORD' },
    scene: { action: 'line', scene: film.opening, line: 'WORD' }, ask_agent: { text: 'WORD' }, project_premise: { premise: 'WORD' }, name_person: { person: 'person-3', name: 'WORD' },
    version_state: { branch: film.v5, row: 'WORD' }, link: { from: `cut0://branch/${film.v1}`, to: 'j-cut', relation: 'uses', note: 'WORD' },
  };
  const done = { kept: [], refused: [] };
  for (const [op, body] of Object.entries(bodies)) {
    const head = d.store.head().id;
    const r = await ownerPost(d, op, { project: 'film', ...JSON.parse(JSON.stringify(body).replaceAll('WORD', 'lanternword')), class: 'P' });
    const open = eventsAfter(head).filter((e) => e.class === 'D' && e.payload?.includes('lanternword'));
    assert.deepEqual(open.map((e) => e.kind), [], `${op} wrote private words where every agent reads them`);
    if (r.status === 201) done.kept.push(op);
    else if (r.json?.problems?.[0]?.field === 'class') done.refused.push(op);
  }
  for (const op of ['words', 'precedent', 'verdict', 'keep', 'lock', 'range_fact', 'scene', 'ask_agent', 'project_premise', 'name_person', 'version_state', 'link']) assert.ok(done.kept.includes(op), `${op} is kept private: ${JSON.stringify(done)}`);
  for (const op of ['identity', 'project_title']) assert.ok(done.refused.includes(op), `${op} is refused: ${JSON.stringify(done)}`);
});

test('the refusal says what to leave out, and the same action without it is written', async () => {
  const r = await ownerPost(d, 'identity', { project: 'film', id: 'lantern', title: 'Lantern', class: 'P' });
  assert.equal(r.status, 422, r.text);
  assert.deepEqual(r.json.problems, [{ field: 'class', fix: 'identity has nothing that can be kept private: every agent may read it. Leave out class, and write in it only what they may know.' }]);
  assert.equal((await ownerPost(d, 'identity', { project: 'film', id: 'lantern', title: 'Lantern' })).status, 201);
});
