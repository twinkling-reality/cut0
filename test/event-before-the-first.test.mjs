// cut0 numbers its events from 1. One with a lower number was put there by another program, needs no key, and stands
// before the first link of the chain, where nobody looked: it was taken for true, and tables were made from it.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { startTestDaemon, tmpDir } from './helpers.mjs';
import { DAEMON } from '../src/store.mjs';
import { COLS, ZERO } from '../src/store-schema.mjs';
import { hashEvent } from '../src/store-chain.mjs';
import { chainBreak } from '../src/log-check.mjs';
import { linkBreak } from '../src/log-look.mjs';

const ROOT = tmpDir('event-before-the-first');
after(() => fs.rmSync(ROOT, { recursive: true, force: true }));

function add(file, id) {
  const row = { id, time: '2026-01-01T00:00:00.000Z', schema: 1, kind: 'project', project: 'added', actor: 'cut0.daemon', actor_type: 'daemon', actor_tool: 'cut0', actor_version: '1', run: null, ref: null, about_asset: null, about_in: null, about_out: null, derived_from: '[]', class: 'D', payload: '{"id":"added","title":"Added"}' };
  const db = new DatabaseSync(file);
  db.prepare(`INSERT INTO events (${COLS.join(', ')}, prev, hash) VALUES (${COLS.map(() => '?').join(', ')}, ?, ?)`).run(...COLS.map((c) => row[c]), ZERO, hashEvent(ZERO, row, null));
  db.close();
}

for (const [how, partsFrom] of [['in one pass', Infinity], ['in parts', 1]]) {
  for (const id of [0, -5]) {
    test(`a log with an event ${id} in it is not whole, read ${how}`, async () => {
      const o = { dataDir: path.join(ROOT, `d${id}-${partsFrom}`), backup: false, seed: false, partsFrom };
      const d = await startTestDaemon('event-before', o);
      for (let i = 0; i < 20; i++) d.store.createProject(DAEMON, { id: `film-${i}`, title: 'Made up' });
      const file = path.join(o.dataDir, 'cut0.db');
      const key = Buffer.from(fs.readFileSync(path.join(d.keyDir, 'log.key'), 'utf8').trim(), 'hex');
      await d.stop();
      assert.equal(chainBreak(file, key), null);
      add(file, id);
      assert.equal(chainBreak(file, key), id, 'so a backup of it is not a whole one, and is not put back');
      await assert.rejects(startTestDaemon('event-before', o), new RegExp(`at event ${id}: it was changed outside the daemon`));
      assert.equal((await linkBreak(file)).broken, id, 'what cut0 doctor says of it');
    });
  }
}

test('one that is added while cut0 runs is met at the next look, and nothing is written after that', async () => {
  const d = await startTestDaemon('event-before', { dataDir: path.join(ROOT, 'runs'), backup: false, seed: false });
  try {
    d.store.createProject(DAEMON, { id: 'film', title: 'Made up' });
    add(path.join(d.dataDir, 'cut0.db'), -1);
    assert.equal(d.store.verifyChain({ incremental: true }).ok, false, 'as it is looked at every minute');
    assert.throws(() => d.store.createProject(DAEMON, { id: 'film-2', title: 'Made up' }), /does not hold together at event -1/);
  } finally { await d.stop(); }
});
