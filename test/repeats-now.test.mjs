// What cut0://repeats reads (src/repeat-finder.mjs projectRepeats): the newest cut the person was sent, a part that was made
// again since as its newest version has it, and never a pass on nothing. Every film, clip and word is made up.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { OWNER, agentActor } from '../src/store.mjs';
import { checkDraft } from '../src/learning.mjs';
import { projectRepeats } from '../src/repeat-finder.mjs';
import { mint, startTestDaemon, tmpDir, tool } from './helpers.mjs';
import { clipId, listFilm } from './list-film.mjs';

const P = 'made';
const LANE = agentActor('lane');
const rule = (store) => store.appendEvents([{ env: { ...OWNER, project: P, ref: (id) => `q${id}`, class: 'D' }, kind: 'check', payload: checkDraft(store.db, P, { measure: 'footage.repeat', cross_part: true, text: 'Never the same moment twice' }) }]);
// The part and version, or cut, each place is in, and where in the film it stands.
const places = (r) => r.findings.map((f) => f.occurrences.map((o) => [o.part, o.film_in_s]));
const make = (f, scene, ...shots) => f.store.addBranch(LANE, P, { scene, label: 'again', rationale: 'made up', ranges: shots.map(([c, a, b]) => ({ asset: clipId(c), in: a, out: b })) }).id;
// Until the clock has moved on from the last version made: what comes next is later.
const later = async (store) => { const at = Date.parse(store.listBranches({ project: P }).at(-1).time); while (Date.now() < at + 2) await new Promise((go) => { setTimeout(go, 2); }); };

test('the newest cut that was sent is read, with the place in the film of each time it is seen', (t) => {
  const f = listFilm(t, { name: 'repeats-sent' });
  rule(f.store);
  f.send('cut-1', { Opening: { shots: [['a', 0, 2], ['b', 1, 4]] }, Lake: { shots: [['a', 0.5, 2]] } });
  let r = projectRepeats(f.store, P);
  assert.deepEqual([r.status, r.ok, r.read, r.parts], ['fail', false, { cut: 'cut-1', versions: [] }, ['Opening', 'Lake']]);
  assert.deepEqual(places(r), [[['Opening', 0], ['Lake', 5]]]);
  // One that is sent moves nothing in the log: it is read all the same.
  f.send('cut-2', { Opening: { shots: [['a', 0, 2], ['b', 1, 4]] }, Lake: { shots: [['c', 0.5, 2]] } });
  r = projectRepeats(f.store, P);
  assert.deepEqual([r.status, r.ok, r.read.cut, r.findings], ['pass', true, 'cut-2', []]);
  assert.match(r.line, /^Read: cut-2\. /);
});

test('a part made again since the cut is read as its newest version has it', async (t) => {
  const f = listFilm(t, { name: 'repeats-since' });
  const { store } = f;
  rule(store);
  // What was made before the cut is in the cut, or was left out of it.
  make(f, 'Opening', ['b', 1, 4], ['b', 1, 4]);
  await later(store);
  f.send('cut-1', { Opening: { shots: [['a', 0, 2], ['b', 1, 4]] }, Lake: { shots: [['c', 0, 2]] } }, null, { date: new Date().toISOString() });
  assert.deepEqual([projectRepeats(store, P).status, projectRepeats(store, P).read], ['pass', { cut: 'cut-1', versions: [] }]);
  await later(store);
  make(f, 'Lake', ['d', 0, 2]);
  const again = make(f, 'Lake', ['a', 0.5, 2]);
  const r = projectRepeats(store, P);
  assert.deepEqual([r.status, r.read, r.parts], ['fail', { cut: 'cut-1', versions: [{ part: 'Lake', version: again }] }, ['Opening', 'Lake']]);
  assert.deepEqual(places(r), [[['Opening', 0], ['Lake', null]]]);
  assert.match(r.line, new RegExp(`^Read: cut-1, with Lake as ${again} has it\\. `));
});

test('with no cut the newest version of each part is read, not its first', (t) => {
  const f = listFilm(t, { name: 'repeats-versions' });
  const { store } = f;
  rule(store);
  const first = make(f, 'Opening', ['a', 0, 2], ['b', 1, 4]);
  make(f, 'Lake', ['a', 0, 2]);
  assert.equal(projectRepeats(store, P).status, 'fail');
  const lake = make(f, 'Lake', ['c', 0, 2]);
  let r = projectRepeats(store, P);
  assert.deepEqual([r.status, r.read], ['pass', { cut: null, versions: [{ part: 'Opening', version: first }, { part: 'Lake', version: lake }] }]);
  make(f, 'Opening', ['c', 1, 3]);
  r = projectRepeats(store, P);
  assert.deepEqual([r.status, places(r)], ['fail', [[['Opening', null], ['Lake', null]]]]);
});

test('nothing read is no pass, with a rule or without one, and what was not read is said', (t) => {
  const f = listFilm(t, { name: 'repeats-nothing', clips: 'ab' });
  const none = projectRepeats(f.store, P);
  assert.deepEqual([none.status, none.ok, none.read, none.parts], ['not_measured', null, { cut: null, versions: [] }, []]);
  rule(f.store);
  const { status, ok, line } = projectRepeats(f.store, P);
  assert.deepEqual([status, ok], ['not_measured', null]);
  assert.match(line, /^Nothing was read: /);
  // A cut of clips cut0 does not have.
  f.send('cut-1', { Opening: { shots: [['x', 0, 2], ['x', 0, 2]] } });
  let r = projectRepeats(f.store, P);
  assert.deepEqual([r.status, r.ok, r.not_read, r.read.cut], ['not_measured', null, 2, 'cut-1']);
  // With some of them it says how many it could not hold against the others.
  f.send('cut-2', { Opening: { shots: [['a', 0, 2], ['x', 0, 2], ['b', 0, 2]] } });
  r = projectRepeats(f.store, P);
  assert.deepEqual([r.status, r.not_read], ['pass', 1]);
  assert.match(r.line, /1 shot could not be read, and nothing is said of it\.$/);
  // Nor is what is held back from whoever asks named, or passed over in silence.
  const reader = { owner: false, seen: (_, cls) => cls === 'D', shown: ({ asset }) => asset !== clipId('a') };
  f.send('cut-3', { Opening: { shots: [['a', 0, 2], ['a', 0, 2], ['b', 0, 2]] } });
  assert.equal(projectRepeats(f.store, P).status, 'fail');
  r = projectRepeats(f.store, P, { reader });
  assert.deepEqual([r.status, r.not_read, JSON.stringify(r).includes(clipId('a'))], ['pass', 2, false]);
});

test('an agent reads the same at its address', async (t) => {
  const d = await startTestDaemon('repeats-door', { claudeProjects: tmpDir('repeats-door-chats') });
  t.after(() => d.stop());
  const f = listFilm(t, { name: 'repeats-door-film', store: d.store });
  rule(f.store);
  const token = await mint(d, 'cutter', ['read', 'propose']);
  const read = async () => { const r = await tool(d, token, 'read', { uri: `cut0://repeats/${P}` }); assert.equal(r.status, 200, r.text); return r.json; };
  assert.deepEqual([(await read()).status, (await read()).ok], ['not_measured', null]);
  f.send('cut-1', { Opening: { shots: [['a', 0, 2], ['b', 1, 4]] }, Lake: { shots: [['a', 0.5, 2]] } });
  const r = await read();
  assert.deepEqual([r.status, r.read, r.findings[0].occurrences.map((o) => o.film_in_s)], ['fail', { cut: 'cut-1', versions: [] }, [0, 5]]);
  // Its two reads of one cut say the same of it.
  const wrong = await tool(d, token, 'read', { uri: `cut0://problems/${P}/cut-1` });
  assert.equal(wrong.json.problems.filter((x) => x.check === 'duplicate_footage').length, 1);
});
