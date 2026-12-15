// What a lane or a relay may write: one table of every kind (src/relays.mjs), held in the store for
// every write whatever door it came by. A relay only makes things stricter and never replaces what
// the owner set; a write that would loosen a standing no or a check is refused and not written.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { tmpDir, makeMedia, startTestDaemon, ownerPost, tool, waitFor } from './helpers.mjs';

let d;
let dir;
let clip;

before(async () => {
  dir = tmpDir('relays');
  await makeMedia(path.join(dir, 'footage'), ['clip30.mp4']);
  d = await startTestDaemon('relays', { dataDir: path.join(dir, 'data') });
});
after(async () => { await d?.stop(); });

async function work(id) {
  const t = await tool(d, d.leadToken, 'ingest', { project: id, folder: path.join(dir, 'footage') });
  assert.equal(t.status, 200, t.text);
  await waitFor(() => d.store.listAssets(id).length === 1);
  clip = d.store.listAssets(id)[0].id;
}
async function owned(op, body) {
  const r = await ownerPost(d, op, body);
  assert.equal(r.status, 201, `${op}: ${r.text}`);
  return r.json.ref ?? r.json.id;
}
const relay = (body) => tool(d, d.leadToken, 'relay', body);
// A 0.5 s shot: under a check of shots 1 s or longer.
const short = (project) => tool(d, d.leadToken, 'export_fcpxml', { project, name: 'short', ranges: [{ asset: clip, in: 0, out: 0.5 }], dry_run: true });
const placed = (project) => ({ ...d.store.placementOf(project) });

test('every kind a lane or a relay can write is in the table, with whether it can change what a no or a check applies to', async () => {
  const { AGENT_KINDS, RELAYED_KINDS, OWNER_KINDS } = await import('../src/store.mjs');
  const { RELAY_LEVELS } = await import('../src/door-graph.mjs');
  const { RELAY_WRITES, OWNER_ONLY, RELAY_TOOL } = await import('../src/relays.mjs');
  for (const k of new Set([...AGENT_KINDS, ...RELAYED_KINDS])) {
    assert.ok(RELAY_WRITES[k], `${k} is written by lanes or relays and is not in RELAY_WRITES`);
    assert.equal(typeof RELAY_WRITES[k].reach, 'boolean', k);
    assert.ok(RELAY_WRITES[k].why, k);
    if (RELAY_WRITES[k].reach) assert.equal(typeof RELAY_WRITES[k].works, 'function', k);
  }
  for (const k of OWNER_KINDS) assert.ok(RELAY_WRITES[k] || OWNER_ONLY.includes(k), `${k} is an owner kind in neither RELAY_WRITES nor OWNER_ONLY`);
  for (const k of OWNER_ONLY) assert.ok(!AGENT_KINDS.includes(k) && !RELAYED_KINDS.includes(k), `${k} is listed as the owner's alone, but lanes or relays write it`);
  for (const k of [...Object.keys(RELAY_LEVELS), 'precedent', 'practice', 'post', 'text']) {
    assert.ok(RELAY_TOOL[k] && RELAY_WRITES[RELAY_TOOL[k]], `the relay tool takes ${k}, which is not in the table`);
  }
});

test('a relayed placement never takes a work out from under a check made from the owner\'s no, nor replaces the owner\'s placement', async () => {
  await work('plc');
  await owned('identity', { id: 'brand-a', title: 'Brand A' });
  await owned('identity', { id: 'brand-b', title: 'Brand B' });
  await owned('place', { project: 'plc', identity: 'brand-a' });
  const no = await owned('precedent', { project: 'plc', kind: 'rejection', scope: 'rule', topics: ['pace'], text: 'No shots shorter than 1 second.' });
  await owned('check', { project: 'plc', measure: 'shot.length', min: 1, precedent: no, level: 'identity' });
  assert.equal((await short('plc')).status, 409);
  const moved = await relay({ placement: { project: 'plc', identity: 'brand-b' } });
  assert.equal(moved.status, 422, moved.text);
  assert.match(moved.text, /set by the owner, and a relay never replaces what the owner set/);
  assert.equal(placed('plc').identity, 'brand-a');
  assert.equal((await short('plc')).status, 409, 'the check still holds');
  // The owner moves it.
  await owned('place', { project: 'plc', identity: 'brand-b' });
  const moved2 = await short('plc');
  assert.ok(moved2.status < 300, moved2.text);
});

test('a placement a relay made is moved by a relay only when nothing that holds there is lost: identity and outlet', async () => {
  await work('rp');
  await owned('identity', { id: 'brand-c', title: 'Brand C' });
  await owned('identity', { id: 'brand-d', title: 'Brand D' });
  await owned('outlet', { id: 'c-yt', identity: 'brand-c', platform: 'youtube', title: 'C on YouTube' });
  await owned('outlet', { id: 'c-ig', identity: 'brand-c', platform: 'instagram', title: 'C on Instagram' });
  // Placed by a relay at first: stricter, so it is written.
  assert.equal((await relay({ placement: { project: 'rp', identity: 'brand-c', outlet: 'c-yt' } })).status, 201);
  const no = await owned('precedent', { project: 'rp', kind: 'rejection', scope: 'rule', topics: ['pace'], text: 'No shots shorter than 1 second here.' });
  await owned('check', { project: 'rp', measure: 'shot.length', min: 1, precedent: no, level: 'outlet' });
  assert.equal((await short('rp')).status, 409);
  for (const to of [{ identity: 'brand-c', outlet: 'c-ig' }, { identity: 'brand-c' }, { identity: 'brand-d' }]) {
    const x = await relay({ placement: { project: 'rp', ...to } });
    assert.equal(x.status, 422, `${JSON.stringify(to)}: ${x.text}`);
    assert.match(x.text, /never loosens a standing no or a check/);
    assert.deepEqual(placed('rp'), { identity: 'brand-c', outlet: 'c-yt' });
  }
  assert.equal((await short('rp')).status, 409);
});

test('a relay never replaces or retires what the owner set: an identity, an outlet, an override', async () => {
  await work('own');
  await owned('identity', { id: 'brand-e', title: 'Brand E' });
  await owned('outlet', { id: 'e-yt', identity: 'brand-e', platform: 'youtube', title: 'E on YouTube' });
  await owned('place', { project: 'own', identity: 'brand-e' });
  const rule = await owned('precedent', { project: 'own', kind: 'rule', scope: 'rule', topics: ['look'], text: 'A warm grade.', level: 'identity' });
  await work('own2');
  await owned('place', { project: 'own2', identity: 'brand-e' });
  const ov = await owned('override', { project: 'own2', rule, reason: 'this one is cold' });
  for (const [what, body] of [
    ['identity', { identity: { id: 'brand-e', title: 'Renamed' } }],
    ['outlet', { outlet: { id: 'e-yt', identity: 'brand-e', platform: 'site', title: 'E elsewhere' } }],
    ['override', { override: { retire: ov } }],
  ]) {
    const x = await relay(body);
    assert.equal(x.status, 422, `${what}: ${x.text}`);
    assert.match(x.text, /set by the owner/);
  }
  assert.equal(d.store.getIdentity('brand-e').title, 'Brand E');
  assert.equal(d.store.getOutlet('e-yt').platform, 'youtube');
  // A relay's own records stay its to change, and a new one is written.
  assert.equal((await relay({ identity: { id: 'brand-f', title: 'Brand F' } })).status, 201);
  assert.equal((await relay({ identity: { id: 'brand-f', title: 'Brand F, renamed' } })).status, 201);
});
