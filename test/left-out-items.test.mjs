// What somebody saw in the clips, written down in one call (propose_many): the good lines are kept and each bad one comes back with its reason.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { mint, ownerPost, startTestDaemon, tmpDir, tool } from './helpers.mjs';
import { clipId, listFilm } from './list-film.mjs';

let d, token;
const ends = [];
const P = 'harbour';
before(async () => {
  const root = tmpDir('left-out-items');
  d = await startTestDaemon('left-out-items', { workFolders: false, claudeCode: false, fcpWatch: false, dataDir: path.join(root, 'data') });
  listFilm({ after: (x) => ends.push(x) }, { store: d.store, project: P, root: path.join(root, P) });
  token = await mint(d, 'looker', ['read', 'propose']);
});
after(async () => { await d.stop(); for (const f of ends) await f(); });

const many = (items, more = {}) => tool(d, token, 'propose_many', { project: P, items, ...more });
const label = (c, text, more = {}) => ({ asset: clipId(c), from_s: 0, to_s: 2, kind: 'label', label: text, ...more });
const claim = (c, value, more = {}) => ({ subject: `cut0://asset/${clipId(c)}`, predicate: 'shot.role', value, confidence: 0.8, basis: 'judged', ...more });
const kept = () => [d.store.listClaims({ project: P }).length, d.store.listRangeFacts(P).length];

test('the good lines are written, and each bad one comes back with its place and its reason', async () => {
  const r = await many([label('a', 'a boat comes in'), label('b', 'two gulls', { from_s: 5, to_s: 3 }), claim('c', 'broll'), claim('d', 'broll', { confidence: 7 }), { asset: clipId('e'), nonsense: 1 }, label('f', 'a rope')]);
  assert.equal(r.status, 201, r.text);
  assert.deepEqual(r.json.left_out.map((x) => x.item), [1, 3, 4], r.text);
  for (const x of r.json.left_out) assert.ok(x.problems.length && x.problems.every((p) => p.field.startsWith(`items[${x.item}]`) && p.fix), JSON.stringify(x));
  assert.deepEqual([r.json.items_count, r.json.committed], [3, 3]);
  assert.match(r.json.line, / across 3 items in harbour\. Not written: 3 of 6, each with its reason in left_out\. Put them right and send them alone\./);
  assert.deepEqual(kept(), [1, 2]);
  assert.equal(d.store.verifyChain().ok, true);
});

test('where all are wrong, a bundle is wrong or footage is held back, nothing is written', async () => {
  const was = kept();
  const all = await many([label('b', 'x', { from_s: 5, to_s: 3 }), claim('d', 'broll', { confidence: 7 })]);
  assert.equal(all.status, 422, all.text);
  assert.ok(/items\[0\]/.test(all.text) && /items\[1\]/.test(all.text), all.text);
  assert.ok((await many([label('a', 'fine'), { claims: [claim('d', 'broll', { confidence: 7 })] }])).status >= 400);
  assert.equal((await ownerPost(d, 'hold', { project: P, asset: clipId('h'), hold: true })).status, 201);
  assert.equal((await many([label('a', 'fine'), label('h', 'not to be seen')])).status, 403);
  assert.deepEqual(kept(), was);
});

test('topics with capitals and spaces are put in their form', async () => {
  assert.equal((await many([label('g', 'a flag')], { topics: ['Slow Motion', 'Song'] })).status, 201);
  const r = await tool(d, d.leadToken, 'relay', { project: P, verdicts: [{ text: 'no slow motion anywhere', verdict: 'rule', topics: ['Slow Motion', 'Pac\u00e9', 'slow_motion'] }] });
  assert.equal(r.status, 201, r.text);
  assert.deepEqual(d.store.getPrecedent(r.json.items[0].id).topics, ['slow-motion', 'pace']);
  assert.equal((await many([label('g', 'a flag again')], { topics: ['what?!'] })).status, 422);
});
