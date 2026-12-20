// A version of which cut0 lacks a clip has its shots in its file alone. What cut0 reads and judges of it is the same as
// of the same cut in the log, and where a rule was kept it is said in how many of its shots that could be read. Every
// clip, version and word is made up.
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
import { readIn } from '../src/learning.mjs';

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
    const shots = cut.map(([k, a, b, more], i) => { const rec = places?.[i] ?? [at, at + (b - a) * 25]; at = rec[1]; return { num: String(i + 1), rec, media: `${k}.mov`, in: a, out: b, what: `${k} what`, ...more }; });
    fs.writeFileSync(path.join(work, `${file}.json`), JSON.stringify({ fps: 25, shots }));
    d.workFolders.tick(); await d.workFolders.idle(); d.workFolders.tick();
    return d.workFolders.status().versions.find((v) => v.file === `${file}.json`).branch;
  };
  const results = versionResultsOf(d.store);
  const asked = async (uri) => ok(await request(`${d.api}/api/read?uri=${encodeURIComponent(uri)}`, { headers: bearer(token) }));
  return { d, root, token, checks, propose, save, results, asked, board: async (p) => ok(await boardGet(d, p)) };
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

test('a rule that needs the clip is kept in the shots that were read, and what was said of it before is measured again', async () => {
  const { d, checks, save, results, asked, board } = await film('file-alone-kept', { rules: [['shot.length', { max: 5 }, 'No shot longer than 5 s'], ['scenery.reveal', { max: 2 }, 'one empty view of a place']] });
  try {
    const log = () => d.store.db.prepare("SELECT count(*) AS n FROM events").get().n;
    const lines = (v) => d.store.db.prepare('SELECT data FROM version_results WHERE branch = ? ORDER BY event').all(v).map((r) => JSON.parse(r.data));
    const lacking = await save('harbour-v1', [['boat', 0, 3], ['drawn', 0, 2], ['gull', 2, 4]]);
    const whole = await save('market-v1', [['boat', 0, 3], ['net', 0, 2], ['gull', 2, 4]]);
    const said = results.measure(P, lacking);
    assert.equal(said.shots, 3);
    assert.equal(said.breaks, 0);
    const numbers = (r) => Object.fromEntries(r.rules.map((x) => [x.measure, [x.of, x.unmeasured ?? 0]]));
    assert.deepEqual(numbers(said), { 'shot.length': [3, 0], 'scenery.reveal': [3, 1] });
    assert.doesNotMatch(said.line, KEEPS);
    assert.match(said.line, /breaks none of the 2 standing rules .*: kept in 2 of 3 shots, 1 not read\.$/);
    assert.match(results.measure(P, whole).line, KEEPS);

    // The page of his rules, what he learned over time, an agent's brief, and an agent that asks what is wrong.
    const { rules } = await board(`/api/board/rules?project=${P}`);
    for (const r of rules.filter((x) => Object.values(checks).some((c) => x.id === c.precedent))) assert.deepEqual([r.kept, r.unread, r.broken, r.read, r.film_read], [2, 0, [], ...(r.id === checks['shot.length'].precedent ? [undefined, undefined] : ['5 of 6 shots, 1 not read', '5 of 6 shots, 1 not read'])], JSON.stringify(r));
    const broke = async () => (await board(`/api/board/learned?project=${P}`)).entries.flatMap((e) => e.agents.versions.map((v) => [v.id, v.broke, !!v.pending, v.read, e.agents.check.measure]));
    await until(async () => (await broke()).every(([, , pending]) => !pending), 'every version measured');
    for (const [id, was, , read, measure] of await broke()) assert.deepEqual([was, read], [false, id === lacking && measure === 'scenery.reveal' ? '2 of 3 shots, 1 not read' : undefined], `${id} ${measure}`);
    const { result } = (await asked(`cut0://history/${P}/Harbour`)).versions.at(-1);
    assert.deepEqual([result.unmeasured, result.in_part.length], [undefined, 1]);
    assert.match(result.in_part[0], /: kept in 2 of 3 shots, 1 not read$/);
    assert.equal((await asked(`cut0://problems/${P}/${lacking}`)).checked['owner rules'], `in part: ${result.in_part[0]}`);

    // A record written while cut0 read no shot of it, under what it was then known by: it stays in the log, is told as
    // what it is, and the version is measured anew.
    const was = crypto.createHash('sha256').update([JSON.stringify([]), JSON.stringify(keepsOf(d.store).filedShots(P, lacking))].join('\n')).digest('hex').slice(0, 16);
    assert.notEqual(results.stateOf(P, lacking), was, 'it is known by another mark since it is read from its file');
    const before = lines(lacking).length;
    const old = { ...lines(lacking)[0], state: was, shots: 0, rules: said.rules.map(({ unmeasured: _u, of: _o, ...r }) => ({ ...r, shots: [] })), line: `${lacking} keeps all 2 standing rules of the owner's that reach this work.` };
    d.store.appendEvents([{ env: { ...DAEMON, project: P, ref: (id) => `vr${id}`, class: 'D' }, kind: 'version_result', payload: old }]);
    const events = log();
    assert.equal(results.measure(P, lacking).shots, 3, 'what it is now is said, not what was written last');
    assert.ok(log() >= events, 'the log only grows');
    assert.equal(lines(lacking).length, before + 1);
    assert.ok(results.results(P, lacking).every((r) => !KEEPS.test(r.line)), 'the old record too');
    for (const r of results.learning(P).rules) assert.deepEqual(r.series.map((x) => [x.version, x.in_part]), [[lacking, r.measure === 'shot.length' ? undefined : 'kept in 2 of 3 shots, 1 not read'], [whole, undefined]]);

    // One written of the shots it has while a single one that could not be read left every rule unmeasured: once more.
    const one = { ...lines(lacking)[0], rules: said.rules.map(({ of: _o, ...r }) => ({ ...r, unmeasured: 1 })) };
    d.store.appendEvents([{ env: { ...DAEMON, project: P, ref: (id) => `vr${id}`, class: 'D' }, kind: 'version_result', payload: one }]);
    assert.deepEqual(numbers(results.measure(P, lacking)), numbers(said));
    const all = lines(lacking).length;
    results.measure(P, lacking);
    assert.equal(lines(lacking).length, all, 'and not again');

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

test('ten shots, one of them not in cut0: of a rule of each kind it is said in how many it was kept', async () => {
  const PART = { 'shot.length': null, 'hold.payoff': null, 'person.introduced': null, 'person.run': '7 of 9 cuts, 2 not read', 'word.cut': '7 of 9 cuts, 2 not read' };
  const rules = [['shot.length', { max: 5 }], ['hold.payoff', { max: 5, payoff_score: 100 }], ['person.introduced', { min_shots: 3 }], ['person.run', { max: 3 }], ['word.cut', {}],
    ['motion.held', { max: 0 }], ['loudness.integrated', { target: -20, tolerance: 3 }], ['look.posed', { window_s: 4, words: ['posing'] }], ['action.cut', { payoff_margin_s: 1, setup_margin_s: 1, min_score: 100 }], ['scenery.reveal', { max: 2 }]];
  const { d, root, checks, propose, save, results, asked, board } = await film('file-alone-ten', { rules: rules.map(([m, c]) => [m, c, `his rule about ${m}`]) });
  try {
    const SAID = [{ name: 'speech.text', class: 'P', about: { asset: C.boat, in: '0', out: '2' }, value: { text: 'the harbour', words: [[0.5, 0.9, 'the'], [1, 1.5, 'harbour']] } }];
    const run = (by, clip, list, project = P) => d.store.observe(d.store.startRun(extractorActor(by, 'made', 'test'), project, { asset: C[clip] }), list);
    for (const k of Object.keys(C)) {
      run('motion', k, [{ name: 'motion.held', value: { frames: [] } }]);
      run('sound', k, [{ name: 'loudness.momentary', value: { t0: 0.4, step: 0.1, values: Array.from({ length: 590 }, () => -20) } }]);
      run('speech', k, k === 'boat' ? SAID : []);
      run('faces', k, [{ name: 'vision.faces', value: { frames: [] } }]);
    }
    ok(await ownerPost(d, 'setting', { project: P, name: 'vision.faces', value: true }), 201);
    const cut = (over = {}) => ['boat', 'gull', 'net', 'boat', 'drawn', 'gull', 'net', 'boat', 'gull', 'net'].map((k, i) => over[i + 1] ?? [k, i * 2, i * 2 + 2]).map(([k, a, b]) => [k, a, b, { sound_in: a, sound_out: b }]);
    const lacking = await save('harbour-v1', cut());
    const whole = await save('market-v1', cut({ 5: ['net', 30, 32] }));
    const measureOf = new Map(Object.entries(checks).map(([m, c]) => [c.id, m]));
    const partOf = (m) => (m in PART ? PART[m] : '9 of 10 shots, 1 not read');
    const told = (x) => (x === null ? undefined : `kept in ${x}`);

    // What is written down, its one line, and what an agent is told of it: the numbers, and the same words.
    const [got, all] = [results.measure(P, lacking), results.measure(P, whole)];
    assert.equal(got.rules.length, rules.length);
    assert.match(all.line, KEEPS);
    assert.ok(all.rules.every((r) => !r.unmeasured && r.of === (r.cuts ? 9 : 10)), JSON.stringify(all.rules));
    assert.equal(got.breaks, 0);
    for (const r of got.rules) assert.deepEqual([r.of, r.unmeasured ?? 0], partOf(r.measure) === null ? [10, 0] : r.cuts ? [9, 2] : [10, 1], r.measure);
    assert.doesNotMatch(got.line, /keeps all|could not be measured|Not measured/);
    const { result } = (await asked(`cut0://history/${P}/Harbour`)).versions.at(-1);
    const heard = (list) => Object.fromEntries(list.map((x) => { const [, id, words] = /^(\S+) .*: (kept in .*)$/.exec(x); return [measureOf.get(id), words]; }).sort());
    const want = Object.fromEntries(rules.map(([m]) => m).filter((m) => partOf(m)).map((m) => [m, told(partOf(m))]).sort());
    // What people say is his alone here, so of that rule an agent hears nothing.
    const { 'word.cut': _w, ...shared } = want;
    assert.deepEqual(heard(result.in_part), shared);
    for (const r of got.rules) if (partOf(r.measure)) assert.ok(got.line.includes(`${r.check} ${r.says}: ${told(partOf(r.measure))}`), r.measure);
    const { checked } = await asked(`cut0://problems/${P}/${lacking}`);
    assert.deepEqual(heard(checked['owner rules'].replace('in part: ', '').split('; ')), shared);
    const spoken = (await asked(`cut0://taste/${P}/${lacking}`)).rules.find((r) => r.measure === 'word.cut');
    assert.deepEqual([!!spoken.left_out, spoken.of, spoken.unmeasured, spoken.in_part], [true, undefined, undefined, undefined]);

    // His rules: of the two versions, and of the film, whose parts they are, together.
    const page = (await board(`/api/board/rules?project=${P}`)).rules;
    for (const [m, c] of Object.entries(checks)) {
      const r = page.find((x) => x.id === c.precedent);
      const both = partOf(m) === null ? undefined : partOf(m).includes('cuts') ? '16 of 18 cuts, 2 not read' : '19 of 20 shots, 1 not read';
      assert.deepEqual([r.kept, r.unread, r.broken, r.read, r.film_read], [2, 0, [], both, both], m);
    }
    // What he learned, over time: it stands among those that kept it, with the numbers at it.
    const entries = async () => (await board(`/api/board/learned?project=${P}`)).entries.filter((e) => e.agents?.check);
    await until(async () => (await entries()).every((e) => !e.agents.measuring), 'every version measured');
    const seen = Object.fromEntries((await entries()).map((e) => [e.agents.check.measure, e.agents.versions.map((v) => [v.id, v.broke, v.read])]));
    for (const [m] of rules) for (const [id, broke, read] of seen[m]) assert.deepEqual([broke, read], [false, id === lacking ? partOf(m) ?? undefined : undefined], `${m} ${id}`);
    assert.ok(rules.every(([m]) => seen[m].some(([id]) => id === lacking)));
    const history = (await board(`/api/board/learning?project=${P}`)).rules;
    assert.equal(history.length, rules.length);
    const past = JSON.stringify(await asked(`cut0://learning/${P}?rule=${checks['scenery.reveal'].id}`));
    assert.match(past, new RegExp(`none, 1 of 10 shots not read in ${lacking}`));
    assert.match(past, new RegExp(`none in ${whole}`));

    // The whole film, with the parts he picked: what they are together, the one that cut0 has no cut of among them.
    for (const v of [lacking, whole]) {
      const { scene } = d.store.getBranch(v);
      const beside = await propose(v === lacking ? 'Harbour' : 'Market', [['gull', 0, 2]]);
      ok(await ownerPost(d, 'precedent', { project: P, kind: 'pick', scene, branches: [v, beside], pick: v, text: 'this one' }), 201);
    }
    const taste = await board(`/api/board/taste?project=${P}`);
    assert.deepEqual(Object.fromEntries(taste.rules.map((r) => [r.measure, r.in_part])), Object.fromEntries(taste.rules.map((r) => [r.measure, told(partOf(r.measure) === null ? null : r.cuts ? '16 of 18 cuts, 2 not read' : '19 of 20 shots, 1 not read')])));
    for (const r of (await board(`/api/board/rules?project=${P}`)).rules) assert.equal(r.film_read, page.find((x) => x.id === r.id).film_read, 'the same on the page of his rules');

    // On his next film, the rule he gave this one: what the new film's versions did with it, and how much of them was read.
    const next = path.join(root, 'next');
    fs.mkdirSync(next);
    d.store.createProject(DAEMON, { id: 'quay', title: 'An evening at the quay' });
    for (const [k, id] of Object.entries(C)) { d.store.recordAsset(extractorActor('probe', 'ffprobe', 'test'), 'quay', { id, path: `/made/${k}.mov`, type: 'video', probe: { duration: 60, width: 1920, height: 1080, fps: 25, rate: '25', audio: 'aac' } }); run('speech', k, k === 'boat' ? SAID : [], 'quay'); }
    ok(await ownerPost(d, 'work_folder', { project: 'quay', folder: next, on: true }), 201);
    ok(await ownerPost(d, 'rule', { project: P, rule: page.find((x) => x.checked.some((y) => y.measure === 'word.cut')).id, level: 'person' }));
    fs.writeFileSync(path.join(next, 'evening-v1.json'), JSON.stringify({ fps: 25, shots: cut().map(([k, a, b, more], i) => ({ num: String(i + 1), rec: [i * 50, i * 50 + 50], media: `${k}.mov`, in: a, out: b, what: `${k} what`, ...more })) }));
    d.workFolders.tick(); await d.workFolders.idle(); d.workFolders.tick();
    const later = async () => (await board('/api/board/learned?project=quay')).entries.find((e) => e.agents?.check?.measure === 'word.cut');
    await until(async () => { const e = await later(); return e?.agents.here?.versions.length && !e.agents.measuring; }, 'the next film measured');
    const { here } = (await later()).agents;
    assert.deepEqual([here.kept, here.broke, here.read, here.versions.map((v) => [v.broke, v.read])], [1, [], '7 of 9 cuts, 2 not read', [[false, '7 of 9 cuts, 2 not read']]]);

    // A break in a shot that was read is one; a long shot cut0 has no clip for breaks the rule on lengths, and whether it
    // pays off is not known.
    const long = results.measure(P, await save('harbour-v2', cut({ 2: ['gull', 2, 11], 5: ['drawn', 0, 9] })));
    const at = Object.fromEntries(long.rules.map((r) => [r.measure, [r.breaks, r.shots, r.unmeasured ?? 0]]));
    assert.deepEqual([at['shot.length'], at['hold.payoff'], at['scenery.reveal']], [[2, [2, 5], 0], [1, [2], 1], [0, [], 1]]);
    // A word that is cut in a shot that was read is cut, beside one that was not read too.
    const word = results.measure(P, await save('harbour-v3', cut({ 4: ['boat', 0, 1.2] })));
    assert.deepEqual(word.rules.filter((r) => r.breaks).map((r) => [r.measure, r.breaks, r.shots]), [['word.cut', 1, [4]]]);
    // Only where nothing was read is a rule not measured.
    const none = results.measure(P, await save('harbour-v4', cut(Object.fromEntries(Array.from({ length: 10 }, (_, i) => [i + 1, ['drawn', i * 2, i * 2 + 2]])))));
    assert.deepEqual(none.rules.filter((r) => r.unmeasured !== (r.cuts ? 9 : 10)).map((r) => r.measure).sort(), ['hold.payoff', 'person.introduced', 'shot.length']);
    assert.match(none.line, /could be measured \(3 of 10\)\. Not measured: /);
    assert.doesNotMatch(none.line, /\d not read/);
  } finally { await d.stop(); }
});

test('who is in a shot is known only where faces were looked for in its clip', async () => {
  const { d, checks, save, results, asked, board } = await film('file-alone-faces', { rules: [['shot.length', { max: 5 }, 'No shot longer than 5 s'], ['person.run', { max: 3 }, 'let the others have a turn'], ['person.introduced', { min_shots: 4 }, 'everybody is seen']] });
  try {
    const cut = (clips) => clips.split(' ').map((k, i) => [k, i * 2, i * 2 + 2]);
    const ten = 'boat gull net boat boat gull net boat gull gull';
    const told = (r) => Object.fromEntries(Object.entries(checks).map(([m, c]) => { const x = r.rules.find((y) => y.check === c.id); return [m, [x.breaks, x.of, x.unmeasured ?? 0]]; }));
    const look = (clip, faces) => d.store.observe(d.store.startRun(extractorActor('faces', 'made', 'test'), P, { asset: C[clip], params: { every_s: 2 } }), [{ name: 'vision.faces', value: { frames: faces ? Array.from({ length: 20 }, (_, i) => ({ t: i * 2 + 1, faces: [{ print: Array.from({ length: 128 }, (_x, n) => Math.sin(n + 1)), box: [0.3, 0.2, 0.2, 0.3] }] })) : [] } }]);
    const pageOf = async (m) => { const r = (await board(`/api/board/rules?project=${P}`)).rules.find((x) => x.id === checks[m].precedent); return [r.kept, r.unread, r.broken.length]; };
    const overTime = async (id) => {
      const entry = async () => (await board(`/api/board/learned?project=${P}`)).entries.find((e) => e.agents?.check?.measure === 'person.run').agents;
      await until(async () => !(await entry()).measuring, 'every version measured');
      const v = (await entry()).versions.find((x) => x.id === id);
      return v && [v.broke, v.read];
    };

    // The owner has them off: of nobody is it said that they are in three shots in a row, or that they are not.
    const off = await save('harbour-v1', cut(ten));
    const first = results.measure(P, off);
    assert.deepEqual(told(first), { 'shot.length': [0, 10, 0], 'person.run': [0, 9, 9], 'person.introduced': [0, 10, 10] });
    assert.match(first.line, /could be measured \(1 of 3\)\. Not measured: .*in a row; .* \(cut0 has not looked for faces in its clips\)\.$/);
    assert.deepEqual([await pageOf('person.run'), await pageOf('person.introduced'), await pageOf('shot.length')], [[0, 1, 0], [0, 1, 0], [1, 0, 0]]);
    const taste = async (v) => Object.fromEntries((await asked(`cut0://taste/${P}/${v}`)).rules.map((r) => [r.measure, r.in_part]));
    assert.deepEqual(await taste(off), { 'person.run': 'could not be measured', 'person.introduced': 'could not be measured' });
    assert.notEqual((await overTime(off))?.[0], false, 'nor over time that it kept it');
    // In three shots nobody is in more than three, whoever it is.
    assert.match(results.measure(P, await save('market-v1', cut('boat gull net'))).line, KEEPS);

    // Looked for in two of the three clips, with one person in both: what they are in is counted, and of the third clip
    // it is not known.
    look('boat', true); look('gull', true);
    ok(await ownerPost(d, 'setting', { project: P, name: 'vision.faces', value: true }), 201);
    const some = await save('harbour-v2', cut(ten.replace('gull gull', 'net gull')));
    assert.deepEqual(told(results.measure(P, some)), { 'shot.length': [0, 10, 0], 'person.run': [0, 9, 6], 'person.introduced': [0, 10, 0] });
    assert.deepEqual([(await taste(some))['person.run'], await overTime(some)], ['kept in 3 of 9 cuts, 6 not read', [false, '3 of 9 cuts, 6 not read']]);
    assert.deepEqual(told(results.measure(P, await save('harbour-v3', cut('net boat gull boat gull net')))), { 'shot.length': [0, 6, 0], 'person.run': [1, 5, 2], 'person.introduced': [0, 6, 0] });
    assert.deepEqual(told(results.measure(P, await save('harbour-v4', cut('net net net net net')))), { 'shot.length': [0, 5, 0], 'person.run': [0, 4, 4], 'person.introduced': [0, 5, 5] });

    // Once the third was looked at too, and nobody is in it, all is known.
    look('net', false);
    assert.deepEqual(told(results.measure(P, await save('harbour-v5', cut('net net net boat net')))), { 'shot.length': [0, 5, 0], 'person.run': [0, 4, 0], 'person.introduced': [0, 5, 0] });
    assert.deepEqual(told(results.measure(P, await save('harbour-v6', cut('net net net net net net')))), { 'shot.length': [0, 6, 0], 'person.run': [0, 5, 0], 'person.introduced': [1, 6, 0] });
    assert.deepEqual([(await taste(some))['person.run'], await overTime(some)], [undefined, [false, undefined]], 'the versions from before are read again');
  } finally { await d.stop(); }
});

test('how long an export is, is told of exports, and of no version', async () => {
  const { d, token, checks, propose, save, results, asked, board } = await film('file-alone-length', { rules: [['shot.length', { max: 5 }, 'No shot longer than 5 s'], ['export.duration', { max: 3 }, 'No film longer than 3 seconds']] });
  try {
    const long = checks['export.duration'].id;
    const lines = (v) => d.store.db.prepare('SELECT data FROM version_results WHERE branch = ? ORDER BY event').all(v).map((r) => JSON.parse(r.data));
    const inLog = await propose('Opening', [['boat', 0, 4], ['gull', 2, 4]]);
    const inFile = await save('harbour-v1', [['boat', 0, 4], ['net', 0, 2]]);
    for (const v of [inLog, inFile]) {
      const got = results.measure(P, v);
      assert.deepEqual([got.rule_count, got.rules.map((r) => r.check)], [1, [checks['shot.length'].id]], v);
      assert.match(got.line, /keeps all 1 standing rule /);
    }
    const reply = ok(await tool(d, token, 'propose', { project: P, branches: [{ label: 'Opening two', scene: 'Opening', rationale: 'made up', ranges: [{ asset: C.net, in: '0', out: '4' }] }] }));
    assert.deepEqual([reply.measured[0].rule_count, reply.checks.checks], [1, 1]);

    // One taken late is not written down of the versions there are, nor told of those it was written of before.
    const was = lines(inFile).length;
    const again = d.store.addPrecedent(OWNER, P, { kind: 'rule', scene: 'whole film', scope: 'rule', text: 'nor one under a second' }).id;
    const late = ok(await ownerPost(d, 'check', { project: P, measure: 'export.duration', min: 1, precedent: again })).ref;
    assert.equal(lines(inFile).length, was);
    const old = { ...lines(inFile).at(-1), rule_count: 2 };
    old.rules = [...old.rules, { check: long, measure: 'export.duration', level: 'work', says: 'exports 3 s or shorter', breaks: 0, shots: [], of: 2 }];
    old.line = `${inFile} keeps all 2 standing rules of the owner's that reach this work.`;
    d.store.appendEvents([{ env: { ...DAEMON, project: P, ref: (id) => `vr${id}`, class: 'D' }, kind: 'version_result', payload: old }]);
    const now = results.measure(P, inFile);
    assert.deepEqual([now.rule_count, now.rules.length, now.line], [1, 1, `${inFile} keeps all 1 standing rule of the owner's that reach this work.`]);
    const agent = await asked(`cut0://history/${P}/Harbour`);
    const learning = await board(`/api/board/learning?project=${P}`);
    for (const x of [agent, await board(`/api/board/history?project=${P}&part=Harbour`), learning.rules, await asked(`cut0://learning/${P}`)]) assert.ok(![long, late].some((c) => JSON.stringify(x).includes(`"${c}"`)), 'told of no version');
    const { rules } = await board(`/api/board/rules?project=${P}`);
    const r = rules.find((x) => x.id === checks['export.duration'].precedent);
    assert.deepEqual([r.checked[0].on, r.kept, r.unread, r.broken], ['exports', 0, 0, []]);

    // An export is held to it.
    const out = ok(await tool(d, token, 'export_fcpxml', { project: P, name: 'too long', version: inLog }));
    assert.deepEqual(out.checks.failed.map((f) => f.check), [long]);
  } finally { await d.stop(); }
});

test('two in a row, and who is in none of the shots that were read', () => {
  const shot = (index, ...people) => ({ index, duration_s: 2, people: new Set(people) });
  const made = (missing) => ({ shots: [1, 2, 3, 4, 5, 6].filter((n) => !missing.includes(n)).map((n) => shot(n, n < 4 ? 'a' : 'b')), missing: missing.map((index) => ({ index, duration_s: 2 })), recurring: ['a', 'b'] });
  assert.deepEqual(readIn('person.run', made([]), { max: 3 }), { of: 5, unmeasured: 0, cuts: true });
  assert.deepEqual(readIn('person.run', made([1]), { max: 3 }), { of: 5, unmeasured: 1, cuts: true });
  assert.deepEqual(readIn('person.run', made([2, 3]), { max: 3 }), { of: 5, unmeasured: 3, cuts: true });
  assert.deepEqual(readIn('person.run', made([2, 3]), { max: 6 }), { of: 5, unmeasured: 0, cuts: true }, 'six shots hold nobody longer than six');
  assert.deepEqual(readIn('person.introduced', made([2]), { min_shots: 3 }), { of: 6, unmeasured: 0 }, 'both were seen');
  assert.deepEqual(readIn('person.introduced', made([4, 5, 6]), { min_shots: 3 }), { of: 6, unmeasured: 6 }, 'one may be in those that were not read');
});
