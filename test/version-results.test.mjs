// Every version measured against the owner's standing rules, one result per state, told back as
// warnings and counted over time. Made-up film only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import crypto from 'node:crypto';
import { Writable } from 'node:stream';
import { startTestDaemon, boardGet, ownerPost, mint, tool, waitFor, tmpDir } from './helpers.mjs';
import { DAEMON, extractorActor, openStore } from '../src/store.mjs';
import { createStream } from '../src/stream.mjs';
import { RESULT, versionResultsOf } from '../src/version-results.mjs';

const P = 'loopa';
const clip = (k) => `a00000000000077${k}`.padEnd(17, '0').slice(0, 17);
const C = [1, 2, 3, 4].map((k) => clip(`${k}0`));
const SEQ = clip('90');
let d;
let lane;
let scene;
const v = {};
const t = {};

const owned = async (what, body) => {
  const r = await ownerPost(d, what, body);
  assert.equal(r.status, 201, r.text);
  return r.json;
};
const records = (branch) => d.store.db.prepare('SELECT data FROM version_results WHERE project = ? AND branch = ? ORDER BY event').all(P, branch).map((r) => JSON.parse(r.data));
const propose = async (branch) => {
  const r = await tool(d, lane, 'propose', { project: P, branches: [{ scene, ...branch }] });
  assert.equal(r.status, 201, r.text);
  return r;
};
const placements = (list) => {
  const env = extractorActor('fcp', 'cut0-fcp', 'test');
  const run = d.store.startRun(env, P, { params: { library: 'MADE', digest: String(Math.random()) } });
  d.store.observe(run, [
    { name: 'fcp.sequence', about: { asset: SEQ }, value: { project: 'Made sequence', frame_duration: '1/25' } },
    ...list.map(([a, at, len], i) => ({ name: 'fcp.placement', about: { asset: SEQ, in: String(at), out: String(at + len) }, value: { item: `p${i + 1}`, kind: 'clip', lane: 0, connected_to: null, sources: [`cut0://range/${a}/0-${len}`], files: [`cut0://range/${a}/0-${len}`] } })),
  ]);
};

before(async () => {
  d = await startTestDaemon('version-results');
  lane = await mint(d, 'lane-loop', ['read', 'propose']);
  const store = d.store;
  store.createProject(DAEMON, { id: P, title: 'Made-up trip' });
  const probe = extractorActor('probe', 'ffprobe', 'test');
  for (const c of C) store.recordAsset(probe, P, { id: c, path: `/made/${P}/${c}.mov`, type: 'video', probe: { duration: 20, width: 1920, height: 1080, fps: 25, rate: '25', audio: 'aac' } });
  store.recordAsset(probe, P, { id: SEQ, path: 'fcp://MADE/Made sequence', reference: true, type: 'sequence', probe: { type: 'sequence', rate: '25', duration: 6 } });
  await owned('scene', { project: P, action: 'add', name: 'Opening' });
  scene = (await boardGet(d, `/api/board/story?project=${P}`)).json.film.children[0].id;
});
after(async () => { await d?.stop(); });

test('a version no rule reaches is measured once, with zero rules', async () => {
  const r = await propose({ label: 'Opening v1', rationale: 'first try, for the light', ranges: [{ asset: C[0], in: 0, out: 4 }, { asset: C[1], in: 0, out: 2 }] });
  v.v1 = r.json.records.branches[0];
  assert.equal(r.json.warnings, undefined);
  assert.equal(r.json.measured, undefined, 'nothing to tell');
  const rs = records(v.v1);
  assert.equal(rs.length, 1);
  assert.deepEqual([rs[0].rule_count, rs[0].breaks, rs[0].shots], [0, 0, null], 'no layout when nothing is measured');
  assert.match(rs[0].line, /nothing to measure/);
});

test('a rule accepted later is measured on the newest version as it is; the same state measured again writes nothing', async () => {
  t.p1 = (await owned('precedent', { project: P, kind: 'rule', topics: ['pace'], text: 'no shots longer than 3 s' })).ref;
  t.q = (await owned('check', { project: P, measure: 'shot.length', max: 3, precedent: t.p1 })).ref;
  const head = d.store.head().id;
  versionResultsOf(d.store).measure(P, v.v1);
  assert.equal(d.store.head().id, head, 'no event');
  const rs = records(v.v1);
  assert.deepEqual(rs.map((x) => [x.rule_count, x.breaks]), [[0, 0], [1, 1]], 'what was written stays, and the rule taken since has its own record');
  assert.equal(rs[0].state, rs[1].state);
  assert.deepEqual([rs[1].late, rs[1].rules[0].shots], [[t.q], [1]]);
});

test('a new version carries what it broke as warnings, never a refusal', async () => {
  const r = await propose({ label: 'Opening v2', rationale: 'longer holds', parent: v.v1, ranges: [{ asset: C[0], in: 0, out: 4 }, { asset: C[1], in: 0, out: 5 }, { asset: C[2], in: 0, out: 2 }] });
  v.v2 = r.json.records.branches[0];
  assert.equal(r.json.warnings.length, 1, r.text);
  const w = r.json.warnings[0];
  assert.deepEqual([w.version, w.check, w.measure, w.breaks, w.shots, w.blocking, w.severity], [v.v2, t.q, 'shot.length', 2, [1, 2], false, 'advisory']);
  assert.deepEqual(r.json.measured, [{ version: v.v2, state: records(v.v2)[0].state, rule_count: 1, breaks: 2 }]);
  assert.match(r.json.line, /1 rule of the owner's broken/);
  versionResultsOf(d.store).measure(P, v.v2);
  assert.equal(records(v.v2).length, 1, 'one record per state');
});

test('a version the owner makes is measured too, and his reply says what it broke', async () => {
  const r = await owned('version', { project: P, scene, label: 'Opening v3', parent: v.v2, ranges: [{ asset: C[3], in: 0, out: 6 }, { asset: C[2], in: 0, out: 2 }] });
  v.v3 = r.ref;
  assert.equal(r.warnings.length, 1);
  assert.deepEqual([r.warnings[0].version, r.warnings[0].breaks, r.warnings[0].shots], [v.v3, 1, [1]]);
});

test('a version that changes by another path (its Final Cut project read again) is measured again', async () => {
  placements([[C[0], 0, 4], [C[1], 4, 2]]);
  const r = await propose({ label: 'Opening v4', rationale: 'from the editor', parent: v.v3, ranges: [{ asset: SEQ, in: 0, out: 6 }] });
  v.v4 = r.json.records.branches[0];
  const first = records(v.v4);
  assert.equal(first.length, 1);
  assert.equal(first[0].breaks, 1, JSON.stringify(first[0]));
  placements([[C[0], 0, 2], [C[1], 2, 2], [C[2], 4, 2]]);
  await waitFor(() => records(v.v4).length === 2, { timeoutMs: 10000 });
  const [a, b] = records(v.v4);
  assert.notEqual(a.state, b.state);
  assert.deepEqual([b.rule_count, b.breaks, b.shots], [1, 0, 3]);
});

test('the history of a part, in one read: line, change, verdict, export, result', async () => {
  await owned('version_state', { project: P, branch: v.v2, verdict: { status: 'revise', text: 'the second shot drags' }, export: 'x-made' });
  const r = await boardGet(d, `/api/board/history?project=${P}&part=${scene}`);
  assert.equal(r.status, 200, r.text);
  const h = r.json;
  assert.deepEqual(h.versions.map((x) => x.id), [v.v1, v.v2, v.v3, v.v4]);
  const two = h.versions[1];
  assert.equal(two.line, 'longer holds');
  assert.equal(two.changed.against, v.v1);
  assert.equal(two.changed.added, 1);
  assert.deepEqual([two.verdict.status, two.verdict.text], ['revise', 'the second shot drags']);
  assert.ok(two.export);
  assert.deepEqual([two.result.rule_count, two.result.breaks, two.result.rules[0].shots], [1, 2, [1, 2]]);
  assert.deepEqual([h.versions[0].result.rule_count, h.versions[0].result.breaks, h.versions[0].states_measured], [1, 1, 1], 'the rule taken since, on the same state');
  assert.equal(h.versions[3].states_measured, 2);
  // By name too.
  assert.equal((await boardGet(d, `/api/board/history?project=${P}&part=Opening`)).json.versions.length, 4);
  assert.equal((await boardGet(d, `/api/board/history?project=${P}`)).status, 422);
  // The door: counts and rule names.
  const door = await tool(d, lane, 'read', { uri: `cut0://history/${P}/${scene}` });
  assert.equal(door.status, 200, door.text);
  const dv = door.json.versions[1];
  assert.deepEqual(dv.result.rules, [{ check: t.q, measure: 'shot.length', says: 'shots 3 s or shorter', breaks: 2 }]);
  assert.equal(dv.verdict.text, undefined, 'his words stay on his board');
  assert.equal(dv.verdict.status, 'revise');
  assert.doesNotMatch(door.text, /\/made\//);
});

test('brief for a part carries what its newest version broke', async () => {
  const r = await tool(d, lane, 'brief', { project: P, scene });
  assert.equal(r.status, 200, r.text);
  assert.equal(r.json.newest_version.id, v.v4);
  assert.deepEqual([r.json.newest_version.measured, r.json.newest_version.breaks, r.json.newest_version.broke], [true, 0, []]);
  const all = await tool(d, lane, 'brief', { project: P });
  assert.equal(all.json.newest_version, undefined, 'only for a part');
});

test('the learning read: breaks per version falling over time, and what was said again after a rule stood', async () => {
  // Said again: a lane quoting him, and his own words, after the rule stood; another measure is not.
  const y = await tool(d, lane, 'propose', { project: P, check_proposals: [{ measure: 'shot.length', max: 4, quote: 'cut the long holds', said: 'the owner\'s chat' }] });
  assert.equal(y.status, 201, y.text);
  await owned('precedent', { project: P, kind: 'correction', topics: ['pace'], text: 'again: no shots longer than 3 s' });
  await owned('precedent', { project: P, kind: 'rule', topics: ['sound'], text: 'mix to -14 LUFS' });
  const r = await boardGet(d, `/api/board/learning?project=${P}`);
  assert.equal(r.status, 200, r.text);
  const L = r.json;
  assert.equal(L.rules.length, 1);
  const rule = L.rules[0];
  assert.equal(rule.check, t.q);
  assert.deepEqual(rule.series.map((x) => x.breaks), [1, 2, 1, 1, 0], 'falling, from the version that was there when he took it');
  assert.deepEqual([rule.versions_measured, rule.versions_broke], [4, 4]);
  assert.deepEqual([rule.parts[0].versions, rule.parts[0].shots], [4, [1, 2, 1, 0]], 'one number a version, what it breaks as it plays now');
  assert.equal(L.measured.with_no_rule, 0);
  assert.equal(L.said_again.count, 2, JSON.stringify(L.said_again));
  assert.deepEqual(L.said_again.items.map((x) => [x.kind, x.quote, x.rule]), [['suggestion', 'cut the long holds', t.q], ['precedent', 'again: no shots longer than 3 s', t.q]]);
  assert.ok(L.said_again.items.every((x) => typeof x.time === 'string'));
  assert.equal(rule.said_again, 2);
  assert.equal(L.said_again.by_day.reduce((n, x) => n + x.count, 0), 2);
});

test('the owner\'s live stream gets each version measured against a rule, as version_result', async () => {
  const dir = tmpDir('version-results-stream');
  let s = null;
  const store = openStore(path.join(dir, 'cut0.db'), { key: crypto.randomBytes(32), onHead: () => s?.wake() });
  s = createStream({ store, heartbeatMs: 3600000, stateMs: 3600000 });
  try {
    store.createProject(DAEMON, { id: 'made', title: 'Made' });
    const chunks = [];
    s.attach(new Writable({ write(c, e, cb) { chunks.push(c.toString('utf8')); cb(); } }));
    const vr = (payload) => ({ env: { ...DAEMON, project: 'made', ref: (id) => `vr${id}`, class: 'D' }, kind: RESULT, payload });
    store.appendEvents([
      vr({ branch: 'b1', state: 's0', rule_count: 0, breaks: 0, rules: [] }),
      vr({ branch: 'b2', state: 's1', rule_count: 1, breaks: 2, rules: [{ check: 'q9', measure: 'shot.length', level: 'work', says: 'shots 3 s or shorter', breaks: 2, shots: [1, 2] }] }),
    ]);
    const got = () => chunks.join('').split('\n\n').filter((b) => b.includes('event: event')).map((b) => JSON.parse(b.split('\n').find((l) => l.startsWith('data: ')).slice(6)));
    await waitFor(() => got().some((m) => m.kind === 'version_result'), { timeoutMs: 5000, everyMs: 10 });
    const ms = got().filter((m) => m.kind === 'version_result');
    assert.equal(ms.length, 1, 'a version with no rule is not news');
    assert.deepEqual([ms[0].data.branch, ms[0].data.breaks, ms[0].data.rules[0].shots], ['b2', 2, [1, 2]]);
  } finally { s.stop(); store.close(); }
});

test('taste rules are measured shot by shot with the others', async () => {
  const q2 = (await owned('check', { project: P, measure: 'person.run', max: 1, precedent: t.p1 })).ref;
  const r = await propose({ label: 'Opening v5', rationale: 'short', parent: v.v4, ranges: [{ asset: C[0], in: 0, out: 2 }] });
  const rec = records(r.json.records.branches[0])[0];
  assert.deepEqual(rec.rules.map((x) => [x.check, x.measure, x.breaks]).sort(), [[q2, 'person.run', 0], [t.q, 'shot.length', 0]].sort());
  assert.deepEqual(r.json.measured[0], { version: r.json.records.branches[0], state: rec.state, rule_count: 2, breaks: 0 });
  assert.equal(r.json.warnings, undefined);
});

test('a first version put right in place is one version, and its first number is what it was', async () => {
  await owned('scene', { project: P, action: 'add', name: 'Market' });
  scene = (await boardGet(d, `/api/board/story?project=${P}`)).json.film.children[1].id;
  placements([[C[0], 0, 4], [C[1], 4, 2]]);
  const b = (await propose({ label: 'Market v1', rationale: 'from the editor', ranges: [{ asset: SEQ, in: 0, out: 6 }] })).json.records.branches[0];
  const part = async () => (await boardGet(d, `/api/board/learning?project=${P}`)).json.rules.find((r) => r.check === t.q).parts.find((p) => p.part_name === 'Market');
  assert.deepEqual([(await part()).versions, (await part()).shots], [1, [1]]);
  placements([[C[0], 0, 2], [C[1], 2, 2]]);
  await waitFor(() => records(b).length === 2, { timeoutMs: 10000 });
  const now = await part();
  assert.deepEqual([now.versions, now.shots, now.too_few], [1, [1, 0], true]);
  const { line } = (await boardGet(d, `/api/board/learning?project=${P}&rule=${t.q}`)).json.rules[0].parts.find((p) => p.part_name === 'Market');
  assert.equal(line, `Market: 1 shot in ${b} at first, none as it is now: one version, too few to say more.`);
});
