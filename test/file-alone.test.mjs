// A version of which cut0 lacks a clip has its shots in its file alone. What cut0 reads and judges of it is the same as
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { bearer, boardGet, mint, ownerPost, request, startTestDaemon, tmpDir, tool } from './helpers.mjs';
import { DAEMON, OWNER, extractorActor } from '../src/store.mjs';
import { shotsOfVersion } from '../src/shots.mjs';
import { askPoints } from '../src/ask-techniques.mjs';
import { versionResultsOf } from '../src/version-results.mjs';
import { keepsOf } from '../src/keeps.mjs';

const P = 'pier';
const ok = (r, status = [200, 201]) => { assert.ok([].concat(status).includes(r.status), `${r.status} ${r.text}`); return r.json; };
const C = Object.fromEntries(['boat', 'gull', 'net'].map((k, i) => [k, `a000000000000960${i}`]));
const until = async (is, what) => { for (let i = 0; i < 200; i++) { if (await is()) return; await new Promise((r) => { setTimeout(r, 50); }); } assert.fail(`${what} took too long`); };
const KEEPS = /\bkeeps all\b/;

async function film(name, { rules = [['shot.length', { max: 5 }, 'No shot longer than 5 s'], ['hold.payoff', { max: 5, payoff_score: 8 }, 'nothing held long']] } = {}) {
  const root = tmpDir(name);
  const work = path.join(root, 'versions');
  fs.mkdirSync(work);
  const d = await startTestDaemon(name, { workFolders: false, workFoldersSettleMs: 0, claudeCode: false, fcpWatch: false, dataDir: path.join(root, 'data'), keyDir: path.join(root, 'keys'), claudeProjects: path.join(root, 'chats') });
  d.store.createProject(DAEMON, { id: P, title: 'A morning at the pier' });
  for (const [k, id] of Object.entries(C)) d.store.recordAsset(extractorActor('probe', 'ffprobe', 'test'), P, { id, path: `/made/${k}.mov`, type: 'video', probe: { duration: 60, width: 1920, height: 1080, fps: 25, rate: '25', audio: 'aac' } });
  for (const part of ['Opening', 'Market', 'Harbour']) ok(await ownerPost(d, 'scene', { project: P, action: 'add', name: part }), 201);
  ok(await ownerPost(d, 'work_folder', { project: P, folder: work, on: true }), 201);
  const checks = {};
  for (const [measure, condition, text] of rules) {
    const precedent = d.store.addPrecedent(OWNER, P, { kind: 'rule', scene: 'whole film', scope: 'rule', text }).id;
    checks[measure] = { id: ok(await ownerPost(d, 'check', { project: P, measure, ...condition, precedent })).ref, precedent };
  }
  const token = await mint(d, 'lane-cutter', ['read', 'propose', 'export']);
  // A cut as [clip, in, out]: proposed in the log, or saved as the file of a version.
  const propose = async (scene, cut) => {
    ok(await tool(d, token, 'propose', { project: P, branches: [{ label: `${scene} in the log`, scene, rationale: 'made up', ranges: cut.map(([k, a, b]) => ({ asset: C[k], in: String(a), out: String(b) })) }] }));
    return d.store.listBranches({ project: P }).at(-1).id;
  };
  const save = async (file, cut, places = null) => {
    let at = 0;
    const shots = cut.map(([k, a, b], i) => { const rec = places?.[i] ?? [at, at + (b - a) * 25]; at = rec[1]; return { num: String(i + 1), rec, media: `${k}.mov`, in: a, out: b, what: `${k} what` }; });
    fs.writeFileSync(path.join(work, `${file}.json`), JSON.stringify({ fps: 25, shots }));
    d.workFolders.tick(); await d.workFolders.idle(); d.workFolders.tick();
    return d.workFolders.status().versions.find((v) => v.file === `${file}.json`).branch;
  };
  const results = versionResultsOf(d.store);
  const asked = async (uri) => ok(await request(`${d.api}/api/read?uri=${encodeURIComponent(uri)}`, { headers: bearer(token) }));
  return { d, token, checks, propose, save, results, asked, board: async (p) => ok(await boardGet(d, p)) };
}

test('a version read from its file, whole or with a clip cut0 lacks, is read and judged as the same cut in the log', async () => {
  const { d, checks, propose, save, results, asked, board } = await film('file-alone');
  try {
    const inLog = await propose('Opening', [['boat', 0, 9], ['net', 0, 2], ['gull', 2, 4]]);
    const whole = await save('market-v1', [['boat', 0, 9], ['net', 0, 2], ['gull', 2, 4]]);
    const lacking = await save('harbour-v1', [['boat', 0, 9], ['drawn', 0, 2], ['gull', 2, 4]]);
    assert.equal(d.store.getBranch(lacking).ranges.length, 0, 'cut0 has no cut of it');
    const reads = {
      // What each shot is and where it stands.
      shots: (v) => { const r = shotsOfVersion(d.store, P, v); return { length: r.duration_s, total: r.total_shots, of: r.total_frames, shots: r.shots.map((s) => [s.index, s.clip, s.source_in_s, s.source_out_s, s.film_in_frame, s.film_out_frame, s.duration_s]) }; },
      told: async (v) => (await asked(`cut0://shots/${P}/${v}`)).shots.map((s) => [s.index, s.clip, s.source_in_s, s.source_out_s, s.film_in_s, s.action_frame_s]),
      table: async (v) => (await board(`/api/board/edit-table?project=${P}&version=${v}`)).rows.map((r) => [r.row, r.kind, r.asset, r.src_in, r.src_out, r.rec_in, r.rec_out]),
      // What it breaks, and where.
      taste: async (v) => (await board(`/api/board/taste?project=${P}&version=${v}`)).warnings.map((w) => [w.check, w.shot_index, w.at_s, w.sentence]),
      result: (v) => { const r = results.measure(P, v); return [r.shots, r.breaks, r.rules.map((x) => [x.check, x.breaks, x.shots])]; },
      problems: async (v) => (await asked(`cut0://problems/${P}/${v}`)).problems.filter((x) => x.source === 'owner rule').map((x) => [x.check, x.id]),
      ask: (v) => askPoints(d.store, P, { text: 'make shot 1 shorter', branch: v, scene: null }, { owner: false, seen: () => true, shown: () => true, lane: 'lane-cutter' }).line.replaceAll(v, 'it'),
    };
    const without = (k, x) => (['shots', 'told', 'table'].includes(k) ? JSON.parse(JSON.stringify(x).replaceAll(`"${C.net}"`, 'null')) : x);
    for (const [k, read] of Object.entries(reads)) {
      const want = await read(inLog);
      assert.ok(JSON.stringify(want).length > 10, `${k} says something`);
      assert.deepEqual(await read(whole), want, `${k}: the file, whole`);
      const got = await read(lacking);
      if (k === 'told') { assert.equal(got[1][5], undefined); got[1][5] = want[1][5]; }
      assert.deepEqual(got, without(k, want), `${k}: the file, lacking a clip`);
    }
    assert.deepEqual(shotsOfVersion(d.store, P, lacking).shots.map((s) => !!s.missing), [false, true, false]);

    // His rules: each of the three breaks both; and the page of what he learned says so of the two parts with a file.
    const { rules } = await board(`/api/board/rules?project=${P}`);
    for (const c of Object.values(checks)) {
      const r = rules.find((x) => x.checked.some((y) => y.check === c.id || y.id === c.id) || x.id === c.precedent);
      assert.deepEqual([...new Set(r.broken.map((x) => x.version))].sort(), [inLog, whole, lacking].sort(), 'broken in the three');
    }
    const would = await board(`/api/board/rules/reading?project=${P}&text=${encodeURIComponent('No shot longer than 8 s')}`);
    assert.deepEqual(would.would.map((x) => [x.version, x.shots]).sort(), [[whole, 1], [lacking, 1], [inLog, 1]].sort());

    // What he holds back of a clip is held back of every version that plays it, its file or not.
    ok(await ownerPost(d, 'hold', { project: P, asset: C.gull, hold: true }));
    const held = async (v) => (await asked(`cut0://shots/${P}/${v}`)).shots[2];
    const { version: _v, scene: _s, scene_name: _n, ...want } = await held(inLog);
    assert.deepEqual([want.withheld, want.clip, want.source_in_s], ['held', undefined, undefined]);
    for (const v of [whole, lacking]) { const { version: _x, scene: _y, scene_name: _z, ...got } = await held(v); assert.deepEqual(got, want, v); }
    assert.ok(!JSON.stringify(await asked(`cut0://shots/${P}/${lacking}`)).includes(C.gull));

    // Final Cut: there is no cut of it to write or to hold against one.
    const token = await mint(d, 'lane-writer', ['read', 'propose', 'export']);
    const file = await tool(d, token, 'export_fcpxml', { project: P, version: lacking });
    assert.equal(file.status, 409);
    assert.match(file.json.line, /nothing to write/);
    const back = await boardGet(d, `/api/board/readback?project=${P}&version=${lacking}`);
    assert.equal(back.status, 409);
    assert.match(back.json.line, /has no cut of/);
    assert.equal((await board(`/api/board/readback?project=${P}&version=${whole}`)).total_intended, 3);
  } finally { await d.stop(); }
});

test('where a shot could not be read no rule is kept, and what was said of it before is measured again', async () => {
  const { d, checks, save, results, asked, board } = await film('file-alone-kept');
  try {
    const log = () => d.store.db.prepare("SELECT count(*) AS n FROM events").get().n;
    const lines = (v) => d.store.db.prepare('SELECT data FROM version_results WHERE branch = ? ORDER BY event').all(v).map((r) => JSON.parse(r.data));
    const lacking = await save('harbour-v1', [['boat', 0, 3], ['drawn', 0, 2], ['gull', 2, 4]]);
    const whole = await save('market-v1', [['boat', 0, 3], ['net', 0, 2], ['gull', 2, 4]]);
    const said = results.measure(P, lacking);
    assert.equal(said.shots, 3);
    assert.equal(said.breaks, 0);
    assert.ok(said.rules.every((r) => r.unmeasured === 1), JSON.stringify(said.rules));
    assert.doesNotMatch(said.line, KEEPS);
    assert.match(said.line, /2 rules|Not measured/);
    assert.match(results.measure(P, whole).line, KEEPS);

    // The page of his rules, what he learned over time, an agent's brief, and an agent that asks what is wrong.
    const { rules } = await board(`/api/board/rules?project=${P}`);
    for (const r of rules.filter((x) => Object.values(checks).some((c) => x.id === c.precedent))) assert.deepEqual([r.kept, r.unread, r.broken], [1, 1, []], JSON.stringify(r));
    const broke = async () => (await board(`/api/board/learned?project=${P}`)).entries.flatMap((e) => e.agents.versions.map((v) => [v.id, v.broke, !!v.pending]));
    await until(async () => (await broke()).every(([, , pending]) => !pending), 'every version measured');
    for (const [id, was] of await broke()) assert.equal(was, id === lacking ? null : false, id);
    const history = await asked(`cut0://history/${P}/Harbour`);
    assert.equal(history.versions.at(-1).result.unmeasured, 2);
    assert.match((await asked(`cut0://problems/${P}/${lacking}`)).checked['owner rules'], /^in part/);

    // A record written while cut0 read no shot of it, under what it was then known by: it stays in the log, is told as
    // what it is, and the version is measured anew.
    const was = crypto.createHash('sha256').update([JSON.stringify([]), JSON.stringify(keepsOf(d.store).filedShots(P, lacking))].join('\n')).digest('hex').slice(0, 16);
    assert.notEqual(results.stateOf(P, lacking), was, 'it is known by another mark since it is read from its file');
    const before = lines(lacking).length;
    const old = { ...lines(lacking)[0], state: was, shots: 0, rules: said.rules.map(({ unmeasured: _u, ...r }) => ({ ...r, shots: [] })), line: `${lacking} keeps all 2 standing rules of the owner's that reach this work.` };
    d.store.appendEvents([{ env: { ...DAEMON, project: P, ref: (id) => `vr${id}`, class: 'D' }, kind: 'version_result', payload: old }]);
    const events = log();
    assert.equal(results.measure(P, lacking).shots, 3, 'what it is now is said, not what was written last');
    assert.ok(log() >= events, 'the log only grows');
    assert.equal(lines(lacking).length, before + 1);
    assert.ok(results.results(P, lacking).every((r) => !KEEPS.test(r.line) && r.rules.every((x) => x.unmeasured)), 'the old record too');
    for (const r of results.learning(P).rules) assert.deepEqual(r.series.map((x) => x.version), [whole]);

    // With the clip there at last, it is measured and kept.
    d.store.recordAsset(extractorActor('probe', 'ffprobe', 'test'), P, { id: 'a0000000000009609', path: '/made/drawn.mov', type: 'video', probe: { duration: 60, width: 1920, height: 1080, fps: 25, rate: '25', audio: 'aac' } });
    d.workFolders.tick(); await d.workFolders.idle(); d.workFolders.tick();
    const now = results.measure(P, lacking);
    assert.match(now.line, KEEPS);
    assert.equal(now.shots, 3);
  } finally { await d.stop(); }
});

test('a version with no shot at all, and one whose lengths do not fit, are judged by what can be read', async () => {
  const { d, save, results } = await film('file-alone-none');
  try {
    const env = { actor: 'work-folder-made', type: 'agent', tool: 'work-folder', version: '1' };
    const draft = d.store.branchDraft(env, P, { scene: 'Opening', label: 'An idea', rationale: 'nothing cut yet', state: 'not built', ranges: [], duration_s: 4, source: { system: 'work-folder', id: 'an idea' } });
    d.store.appendEvents([{ env: { ...env, project: P, ref: (n) => `b${n}`, class: draft.class, derived: draft.derived ?? [] }, kind: 'branch', payload: draft.payload }]);
    const idea = results.measure(P, d.store.listBranches({ project: P }).at(-1).id);
    assert.equal(idea.shots, 0);
    assert.match(idea.line, /2 rules could not be measured: cut0 could not read its shots\.$/);
    assert.doesNotMatch(idea.line, KEEPS);
    // Nine seconds of the clip in four of the film: no cut of it to play, and a shot of four seconds breaks no rule.
    const fast = await save('market-v1', [['boat', 0, 9], ['net', 0, 2]], [[0, 100], [100, 150]]);
    assert.equal(d.store.getBranch(fast).ranges.length, 0);
    assert.deepEqual(shotsOfVersion(d.store, P, fast).shots.map((s) => [s.clip, s.duration_s, !!s.missing]), [[C.boat, 4, false], [C.net, 2, false]]);
    assert.match(results.measure(P, fast).line, KEEPS);
  } finally { await d.stop(); }
});

test('a version picked while cut0 lacked a clip of it, whose file went on, is read as it was picked', async () => {
  const { d, checks, save, results, board, asked } = await film('file-alone-picked');
  try {
    const first = [['boat', 0, 3], ['drawn', 0, 2], ['gull', 2, 4]];
    const picked = await save('harbour-v1', first);
    const beside = await save('harbour-v2', [['boat', 0, 3], ['net', 0, 2]]);
    const { scene } = d.store.getBranch(picked);
    ok(await ownerPost(d, 'precedent', { project: P, kind: 'pick', scene, branches: [picked, beside], pick: picked, text: 'this one' }), 201);
    await save('harbour-v1', [['boat', 0, 9], ['drawn', 0, 2], ['gull', 2, 4]]);
    const lengths = (ref) => shotsOfVersion(d.store, P, ref).shots.map((s) => [s.index, s.clip, s.duration_s]);
    assert.deepEqual(lengths(scene), [[1, C.boat, 3], [2, null, 2], [3, C.gull, 2]], 'the part as he picked it');
    assert.deepEqual(lengths(picked), [[1, C.boat, 9], [2, null, 2], [3, C.gull, 2]], 'the version as its file is now');
    assert.deepEqual((await asked(`cut0://shots/${P}/${scene}`)).shots.map((s) => [s.clip, !!s.missing]), [[C.boat, false], [null, true], [C.gull, false]]);
    assert.equal(results.measure(P, picked).breaks, 2);
    const { rules } = await board(`/api/board/rules?project=${P}`);
    for (const r of rules.filter((x) => Object.values(checks).some((c) => x.id === c.precedent))) {
      assert.deepEqual([r.kept, r.broken.map((x) => x.version)], [1, [picked]], 'only the one beside it keeps it');
    }
  } finally { await d.stop(); }
});
