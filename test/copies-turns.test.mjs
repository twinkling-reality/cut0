// The first look at which clips are copies, after cut0 was started: it reads what is kept of every clip, so it is done in turns with
// whatever else is asked for, once however many ask, and what comes of it is what comes of it in one go. Made-up clips.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { compareInTurns, copyIndexOf, lookedAtFirst } from '../src/copies.mjs';
import { DAEMON, openStore } from '../src/store.mjs';
import { mint, rng, startTestDaemon, tool } from './helpers.mjs';
import { clipId, madeClip } from './moments-made.mjs';

const P = 'many'; let d;
before(async () => {
  d = await startTestDaemon('copies-turns', { workFolders: false, claudeCode: false, fcpWatch: false }); d.store.createProject(DAEMON, { id: P, title: 'Made up' });
  // 240 clips of one length, each moving otherwise, and three of them once more in a smaller file.
  const bursts = (n) => { const { next } = rng(n + 1); return Array.from({ length: 6 }, () => [0.5 + next() * 11, 6 + next() * 9, 0.4]); };
  d.store.atomic(() => { for (let n = 0; n < 240; n++) madeClip(d.store, P, { n: 100 + n, long: 12, bursts: bursts(n), noise: 0.1 }); for (const n of [5, 90, 200]) madeClip(d.store, P, { n: 1000 + n, long: 12, bursts: bursts(n), noise: 0.1, size: [960, 540] }); });
});
after(() => d?.stop());

test('the clips are read and compared in turns, once for all who ask, and the answer is the same as in one go', async () => {
  const other = openStore(d.store.db.location(), { readOnly: true }); const whole = [...copyIndexOf(other, P).canonicalOf].sort(); other.close();
  let turns = 0; let on = true; const count = () => { turns += 1; if (on) setImmediate(count); }; setImmediate(count);
  const [one, two] = [compareInTurns(d.store, P, 0), compareInTurns(d.store, P, 0)]; assert.equal(one, two); await one; on = false;
  assert.ok(turns >= 40, `${turns} turns`);
  const now = [...copyIndexOf(d.store, P).canonicalOf].sort(); assert.deepEqual(now, whole);
  for (const n of [5, 90, 200]) assert.equal(new Map(now).get(clipId(1000 + n)), clipId(100 + n));
  const t = performance.now(); await lookedAtFirst(d.store, P); await lookedAtFirst(d.store, 'no-such-film'); await lookedAtFirst(d.store, null); assert.ok(performance.now() - t < 50, 'after it there is nothing left to do');
});

test('an agent and the board get their answers through it', async () => {
  const r = await tool(d, await mint(d, 'reader', ['read']), 'read', { uri: `cut0://copies/${P}` }); assert.equal(r.status, 200, r.text); assert.equal(r.json.groups.length, 3);
});
