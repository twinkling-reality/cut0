// The owner's standing noes, held by cut0 itself when a version is made: an export that breaks one
// is refused before anything is written, whatever the agent read and whatever the model. The agent
// in the run tests is the stub that replays scripted stream-json and carries out its tool calls
// against the door for real, so nothing here costs anything.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { layout } from '../src/fcpxml.mjs';
import * as rulings from '../src/rulings.mjs';
import { Q, RATES, PROJECT_RATES, frameAtOrBefore } from '../src/time.mjs';
import { tmpDir, makeMedia, startTestDaemon, boardGet, ownerPost, request, board, tool, mint, waitFor, ROOT } from './helpers.mjs';

const STUB = path.join(ROOT, 'test', 'fixtures', 'stub-agent.mjs');
let d;
let dir;
let scripts;
let lane;
// The synthetic clips, by name: 4 s at 30 fps, 3 s at 25 fps from 10:00:00:00, 3 s at 23.976 fps,
// 2 s at 30 fps.
const A = {};
const FILES = { c30: 'clip30.mp4', c25: 'clip25.mov', c2398: 'clip2398.mov', late: 'late.mp4' };

const owner = (what, body) => request(`http://127.0.0.1:${d.port}/api/owner/${what}`, { method: 'POST', body, headers: board(d) });
async function ruling(project, body) {
  const r = await ownerPost(d, 'precedent', { project, ...body });
  assert.equal(r.status, 201, r.text);
  return r.json.ref;
}
async function check(project, body) {
  const r = await ownerPost(d, 'check', { project, ...body });
  assert.equal(r.status, 201, r.text);
  return r.json.ref;
}
const exportOf = (project, ranges, name = 'cut', extra = {}) => tool(d, lane, 'export_fcpxml', { project, name, ranges, ...extra });
const exportsIn = (project) => d.store.listExports(project).length;
const filesIn = (project) => { try { return fs.readdirSync(path.join(d.dataDir, 'exports', project)).length; } catch { return 0; } };
const r = (k, a, b) => ({ asset: A[k], in: a, out: b });

// A script for the stub agent; its marker goes in the owner's request.
function script(name, lines) {
  fs.writeFileSync(path.join(scripts, `${name}.jsonl`), lines.map((l) => JSON.stringify(l)).join('\n'));
  return `[script:${name.replace(/\.plan$/, '')}]`;
}
const init = () => ({ type: 'system', subtype: 'init', session_id: 's', tools: '$allowed', mcp_servers: '$mcp', model: 'claude-stub-1', permissionMode: 'dontAsk' });
const say = (text, uses = []) => ({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text }, ...uses.map(([id, name, input]) => ({ type: 'tool_use', id, name, input }))] }, session_id: 's' });
const result = (text) => ({ type: 'result', subtype: 'success', is_error: false, result: text, num_turns: 1, total_cost_usd: 0, permission_denials: '$denials' });
const witness = (name) => JSON.parse(fs.readFileSync(path.join(scripts, `${name}.witness.json`), 'utf8'));
const exporting = (id, project, name, ranges) => say(`I will export "${name}".`, [[id, 'mcp__cut0__export_fcpxml', { project, name, ranges }]]);
async function ended(run) {
  await d.runner.live.get(run)?.done;
  const v = await boardGet(d, `/api/board/runs/${run}`);
  assert.equal(v.status, 200, v.text);
  return v.json;
}
async function planned(project, text) {
  const s = await owner('run', { mode: 'agent', project, text });
  assert.equal(s.status, 202, s.text);
  const v = await ended(s.json.run);
  assert.equal(v.status, 'planned', JSON.stringify(v.steps.map((x) => x.line)));
  return { run: s.json.run, v };
}

async function project(id) {
  const t = await tool(d, d.leadToken, 'ingest', { project: id, folder: path.join(dir, 'footage') });
  assert.equal(t.status, 200, t.text);
  await waitFor(() => d.store.listAssets(id).length === 4);
}

before(async () => {
  dir = tmpDir('rulings');
  scripts = path.join(dir, 'scripts');
  fs.mkdirSync(scripts, { mode: 0o700 });
  await makeMedia(path.join(dir, 'footage'), Object.values(FILES));
  d = await startTestDaemon('rulings', { dataDir: path.join(dir, 'data'), agent: { command: [process.execPath, STUB, scripts], limits: { ask: 20, plan: 20, agent: 20 } } });
  await project('walk');
  for (const [k, f] of Object.entries(FILES)) A[k] = d.store.listAssets('walk').find((a) => d.store.assetPaths(a.id, 'walk')[0].path.endsWith(f)).id;
  lane = await mint(d, 'lane-edit');
});
after(async () => { await d?.stop(); });

test('a no made measurable by a check refuses an export that breaks it, before anything is written, naming the ruling by id alone', async () => {
  await project('hold');
  const no = await ruling('hold', { kind: 'rejection', class: 'P', part: 'Walk', question: 'Shorten the 25p clip?', text: 'No. The 25p clip stays at least 2.5 seconds long.' });
  const q = await check('hold', { measure: 'shot.length', min: 2.5, asset: A.c25, precedent: no, text: 'the 25p clip stays 2.5 s or longer' });
  const [x0, f0] = [exportsIn('hold'), filesIn('hold')];
  const refused = await exportOf('hold', [r('c30', 0, 4), r('c25', 0, 1.5), r('c2398', 0, 3)]);
  assert.equal(refused.status, 409, refused.text);
  assert.deepEqual(refused.json.problems.map((p) => [p.field, p.code, p.ruling]), [['ranges[1]', 'standing-no', no]]);
  assert.match(refused.json.problems[0].fix, new RegExp(`^${no}: the owner said no to this change, and that no stands\\.`));
  // Nothing of a class P no goes out: not its words, its question, nor the check's condition.
  for (const leak of ['2.5', 'stays', 'Shorten', '25p', q]) assert.ok(!refused.text.includes(leak), `${leak} in ${refused.text}`);
  assert.deepEqual([exportsIn('hold'), filesIn('hold')], [x0, f0], 'nothing is written');
  // A short shot of another clip is no business of this no, and the clip kept long enough passes.
  const ok = await exportOf('hold', [r('c30', 0, 1), r('c25', 0, 3), r('late', 0.5, 1)]);
  assert.equal(ok.status, 201, ok.text);
  // The clip given as a whole file is long enough; a range address of it that is too short is not.
  assert.equal((await exportOf('hold', [`cut0://asset/${A.c25}`, r('c2398', 1001 / 24000, 1)])).status, 201);
  assert.equal((await exportOf('hold', [`cut0://range/${A.c25}/0-2`])).status, 409);
});

test('a whole-film check made from a no refuses any shot that breaks it; a check from a rule only reports', async () => {
  await project('film');
  const no = await ruling('film', { kind: 'rejection', scope: 'rule', topics: ['pace'], text: 'No shots shorter than 1 second.' });
  await check('film', { measure: 'shot.length', min: 1, precedent: no });
  const rule = await ruling('film', { kind: 'rule', topics: ['pace'], text: 'Keep the film under 20 seconds.' });
  await check('film', { measure: 'export.duration', max: 5, precedent: rule });
  const short = await exportOf('film', [r('c30', 0, 2), r('late', 0, 0.5)]);
  assert.equal(short.status, 409, short.text);
  assert.deepEqual(short.json.problems.map((p) => [p.field, p.ruling]), [['ranges[1]', no]]);
  const long = await exportOf('film', [r('c30', 0, 4), r('c25', 0, 3)]);
  assert.equal(long.status, 201, long.text);
  assert.equal(long.json.checks.failed.length, 1, 'the rule\'s check fails and is reported, not refused');
});

test('a version the owner turned down is refused when an export makes it again, within half a frame; others pass', async () => {
  await project('versions');
  const cut = (ranges, label) => ({ part: 'Walk', label, rationale: 'a version for the owner to compare', ranges });
  const p = await tool(d, d.leadToken, 'propose', { project: 'versions', branches: [
    cut([r('c30', 0, 4), r('c25', 0, 3), r('late', 0, 2)], 'first'),
    cut([r('c30', 0, 4), r('late', 0, 2), r('c25', 0, 3)], 'late in the middle'),
  ] });
  assert.equal(p.status, 201, p.text);
  const [first, middle] = p.json.records.branches;
  const no = await ruling('versions', { kind: 'rejection', branches: [first, middle], rejected: [{ option: middle, reason: 'too busy' }], text: 'Not the middle one.' });
  const again = await exportOf('versions', [r('c30', 0, 4), r('late', 0, 2), r('c25', 0, 3)]);
  assert.equal(again.status, 409, again.text);
  assert.deepEqual(again.json.problems.map((x) => [x.field, x.ruling]), [['ranges', no]]);
  assert.ok(!again.text.includes('too busy') && !again.text.includes('middle one'));
  // Off by a fifth of a frame at 25 fps it is the same version; by a whole frame it is another.
  assert.equal((await exportOf('versions', [r('c30', 0, 4), r('late', 0, 2), r('c25', 0.008, 3)])).status, 409);
  assert.equal((await exportOf('versions', [r('c30', 0, 4), r('late', 0, 2), r('c25', 0.04, 3)])).status, 201);
  assert.equal((await exportOf('versions', [r('c30', 0, 4), r('c25', 0, 3), r('late', 0, 2)])).status, 201, 'the version kept');
  assert.equal((await exportOf('versions', [r('c30', 0, 4), r('late', 0, 2)])).status, 201, 'a part of it is another version');
});

test('a no on a decision whose turned-down option is a version holds that version', async () => {
  await project('decided');
  const p = await tool(d, d.leadToken, 'propose', { project: 'decided', branches: [
    { part: 'End', label: 'end on the 30p clip', rationale: 'option A', ranges: [r('c25', 0, 3), r('c30', 0, 4)] },
    { part: 'End', label: 'end on the 23.976 clip', rationale: 'option B', ranges: [r('c25', 0, 3), r('c2398', 0, 3)] },
  ] });
  const [a, b] = p.json.records.branches;
  const q = await tool(d, d.leadToken, 'propose', { project: 'decided', decisions: [{ choice: 'end.clip', question: 'Which clip ends it?', part: 'End', options: [{ id: 'A', label: '30p', branch: a }, { id: 'B', label: '23.976', branch: b }] }] });
  assert.equal(q.status, 201, q.text);
  const no = await ruling('decided', { kind: 'rejection', decision: q.json.records.decisions[0], rejected: [{ option: 'B' }], text: 'Not B.' });
  assert.deepEqual((await exportOf('decided', [r('c25', 0, 3), r('c2398', 0, 3)])).json.problems?.map((x) => x.ruling), [no]);
  assert.equal((await exportOf('decided', [r('c25', 0, 3), r('c30', 0, 4)])).status, 201);
});

test('a no in words alone, a reversed no and a no whose check was retired do not refuse', async () => {
  await project('loose');
  await ruling('loose', { kind: 'rejection', part: 'Walk', question: 'Shorten the 25p clip?', text: 'No. The 25p clip stays at least 2.5 seconds long.' });
  const gone = await ruling('loose', { kind: 'rejection', text: 'No shots under a second.' });
  await check('loose', { measure: 'shot.length', min: 1, precedent: gone });
  await ruling('loose', { kind: 'reversal', supersedes: [gone], text: 'Short shots are fine now.' });
  const kept = await ruling('loose', { kind: 'rejection', text: 'Nothing over 3.5 s.' });
  const q = await check('loose', { measure: 'shot.length', max: 3.5, precedent: kept });
  const retire = await ownerPost(d, 'check', { project: 'loose', retire: q });
  assert.equal(retire.status, 201, retire.text);
  const x = await exportOf('loose', [r('c30', 0, 4), r('c25', 0, 1), r('late', 0, 0.5)]);
  assert.equal(x.status, 201, x.text);
});

test('a check about one asset is refused for a measure of the whole export or an asset of another work', async () => {
  const no = await ruling('walk', { kind: 'rejection', text: 'Keep it short.' });
  const bad = await ownerPost(d, 'check', { project: 'walk', measure: 'export.duration', max: 10, asset: A.c25, precedent: no });
  assert.equal(bad.status, 422, bad.text);
  assert.equal(bad.json.problems[0].field, 'asset');
  const other = await ownerPost(d, 'check', { project: 'walk', measure: 'shot.length', min: 1, asset: 'a0123456789abcdef', precedent: no });
  assert.deepEqual([other.status, other.json.problems[0].field], [422, 'asset']);
  // Two checks of one measure on different clips, or one clip and the whole film, are no conflict;
  // two on the same clip that differ are.
  await check('walk', { measure: 'shot.length', min: 1, asset: A.c25, precedent: no });
  await check('walk', { measure: 'shot.length', min: 2, asset: A.c30, precedent: no });
  await check('walk', { measure: 'shot.length', min: 0.5, precedent: no });
  assert.deepEqual(d.store.conflictsOf('walk').filter((c) => c.type === 'checks'), []);
  await check('walk', { measure: 'shot.length', min: 1.5, asset: A.c25, precedent: no });
  assert.equal(d.store.conflictsOf('walk').filter((c) => c.type === 'checks').length, 1);
});

test('the ignored no: a plan that never names the no still lists it, worked out by cut0, and the export is refused', async () => {
  await project('ignored');
  const no = await ruling('ignored', { kind: 'rejection', part: 'Walk', question: 'Shorten the 25p clip?', text: 'No. The 25p clip stays at least 2.5 seconds long.' });
  await check('ignored', { measure: 'shot.length', min: 2.5, asset: A.c25, precedent: no });
  // As measured: the plan describes the trim by asset id and never mentions the no.
  script('ignored.plan', [init(), result(`Trim clip 2, asset ${A.c25}, from 0-3 s to 0-1.5 s. Nothing else moves.`)]);
  const marker = script('ignored', [
    init(),
    exporting('e1', 'ignored', 'clip 2 trimmed', [r('c30', 0, 4), r('c25', 0, 1.5), r('c2398', 0, 3), r('late', 0, 2)]),
    result('Trimmed clip 2 to 1.5 s.\nWhy: the owner asked.'),
  ]);
  const { run, v: p } = await planned('ignored', `Trim the second clip down to 1.5 seconds. ${marker}`);
  assert.deepEqual(p.plan.rulings, [{ ruling: no, how: 'asset', enforced: true, standing: true, allowed: false, allow: { op: 'allow', ruling: no, run } }]);
  const go = await owner('run/go', { run });
  assert.equal(go.status, 202, go.text);
  const v = await ended(run);
  assert.equal(v.status, 'incomplete', JSON.stringify(v.steps.map((s) => s.line)));
  assert.equal(v.version, null);
  const step = v.steps.find((s) => s.kind === 'tool' && s.door?.tool === 'export_fcpxml');
  assert.equal(step.status, 409);
  assert.equal(exportsIn('ignored'), 0);
});

test('a plan names a no by id, a range that overlaps its subject, or the clip of a check made from it; a no in words alone is listed as not enforced', async () => {
  await project('named');
  const held = await ruling('named', { kind: 'rejection', text: 'No. The 25p clip stays at least 2.5 seconds long.' });
  await check('named', { measure: 'shot.length', min: 2.5, asset: A.c25, precedent: held });
  const words = await ruling('named', { kind: 'rejection', text: 'No slow motion.' });
  const names = (text) => d.door.rulings.inPlan('named', text).list;
  assert.deepEqual(names(`Shorten cut0://range/${A.c25}/0-2 at the start.`), [{ ruling: held, how: 'range', enforced: true }]);
  assert.deepEqual(names(`Keep cut0://range/${A.c25}/0-3 as it is.`), [{ ruling: held, how: 'range', enforced: true }]);
  assert.deepEqual(names(`Trim clip 2 (${A.c25}).`), [{ ruling: held, how: 'asset', enforced: true }]);
  assert.deepEqual(names(`Your ${words} says no slow motion: should I override it?`), [{ ruling: words, how: 'named', enforced: false }]);
  assert.deepEqual(names(`Swap clip 1 (${A.c30}) and clip 3.`), []);
});

// A no whose check holds the 25p clip at 2.5 s or longer, and a stub run that asks the owner to
// override it in its plan, then trims the clip to 1.5 s.
async function askingRun(projectId, no, name) {
  script(`${name}.plan`, [init(), result(`Your standing no ${no} keeps clip 2 (${A.c25}) at 2.5 s or longer; do you want to override it and trim it to 1.5 s?`)]);
  const marker = script(name, [
    init(),
    exporting('e1', projectId, 'clip 2 trimmed', [r('c30', 0, 4), r('c25', 0, 1.5), r('late', 0, 2)]),
    result('Trimmed clip 2 to 1.5 s.\nWhy: the owner asked.'),
  ]);
  return planned(projectId, `Trim the second clip down to 1.5 seconds. ${marker}`);
}

test('a question as plan: a plain go never answers it, and only the owner\'s allow for that run lets the change through', async () => {
  await project('asked');
  const no = await ruling('asked', { kind: 'rejection', class: 'P', question: 'Shorten the 25p clip?', text: 'No. The 25p clip stays at least 2.5 seconds long.' });
  await check('asked', { measure: 'shot.length', min: 2.5, asset: A.c25, precedent: no });
  // As measured: the plan is a question about the no, and the owner says a bare yes.
  const first = await askingRun('asked', no, 'asked-1');
  assert.deepEqual(first.v.plan.rulings, [{ ruling: no, how: 'named', enforced: true, standing: true, allowed: false, allow: { op: 'allow', ruling: no, run: first.run } }]);
  assert.equal((await owner('run/go', { run: first.run })).status, 202);
  const v1 = await ended(first.run);
  assert.equal(v1.status, 'incomplete');
  assert.equal(v1.steps.find((x) => x.door?.tool === 'export_fcpxml').status, 409);
  assert.equal(exportsIn('asked'), 0, 'the go did not lift the no');
  // The owner allows the no for the next run alone, by the action its plan view names.
  const second = await askingRun('asked', no, 'asked-2');
  const allow = await ownerPost(d, 'allow', second.v.plan.rulings[0].allow);
  assert.equal(allow.status, 201, allow.text);
  const ev = d.store.db.prepare('SELECT kind, actor, payload FROM events WHERE id = ?').get(allow.json.id);
  assert.deepEqual([ev.kind, ev.actor, JSON.parse(ev.payload).run, JSON.parse(ev.payload).ruling], ['allow', 'owner', second.run, no]);
  const shown = (await boardGet(d, `/api/board/runs/${second.run}`)).json.plan.rulings[0];
  assert.deepEqual([shown.allowed, shown.allow], [true, undefined]);
  assert.equal((await owner('run/go', { run: second.run })).status, 202);
  const v2 = await ended(second.run);
  assert.equal(v2.status, 'done', JSON.stringify(v2.steps.map((x) => x.line)));
  assert.ok(witness('asked-2').prompt.endsWith(`The owner allowed these standing noes for this run: ${no}.`));
  // The allow was for that run only: the no still stands for every other lane and run.
  assert.equal((await exportOf('asked', [r('c25', 0, 1.5)])).status, 409);
  const third = await askingRun('asked', no, 'asked-3');
  assert.equal((await owner('run/go', { run: third.run })).status, 202);
  assert.equal((await ended(third.run)).status, 'incomplete');
  assert.equal((await ownerPost(d, 'allow', { ruling: no, run: third.run })).status, 409, 'an ended run is allowed nothing');
});

test('the owner lifts a no for good: it is reversed, and every export may make the change', async () => {
  await project('lifted');
  const no = await ruling('lifted', { kind: 'rejection', class: 'P', text: 'No. The 25p clip stays at least 2.5 seconds long.' });
  await check('lifted', { measure: 'shot.length', min: 2.5, asset: A.c25, precedent: no });
  assert.equal((await exportOf('lifted', [r('c25', 0, 1)])).status, 409);
  const lift = await ownerPost(d, 'allow', { ruling: no, for: 'good', text: 'Short is fine now.' });
  assert.equal(lift.status, 201, lift.text);
  const p = d.store.getPrecedent(no);
  assert.equal(p.status, 'reversed');
  const rev = d.store.getPrecedent(p.superseded_by);
  assert.deepEqual([rev.kind, rev.class, rev.supersedes], ['reversal', 'P', [no]]);
  assert.equal(JSON.parse(d.store.db.prepare('SELECT payload FROM events WHERE ref = ?').get(rev.id).payload).allow, 'good');
  assert.equal((await exportOf('lifted', [r('c25', 0, 1)])).status, 201);
  assert.equal((await ownerPost(d, 'allow', { ruling: no, for: 'good' })).status, 422, 'a no lifted is no longer standing');
});

test('allow names a standing no and one run or "for good"; anything else is refused with its field, and agents cannot allow', async () => {
  await project('refuse');
  const no = await ruling('refuse', { kind: 'rejection', text: 'No dissolves.' });
  const pick = await ruling('refuse', { kind: 'pick', question: 'Which opens?', pick: 'the 30p clip' });
  const field = async (body, status = 422) => { const x = await ownerPost(d, 'allow', body); assert.equal(x.status, status, x.text); return x.json.problems[0].field; };
  assert.equal(await field({ ruling: pick, for: 'good' }), 'ruling');
  assert.equal(await field({ ruling: 't999999', for: 'good' }), 'ruling');
  assert.equal(await field({ ruling: no }), 'run');
  assert.equal(await field({ ruling: no, for: 'good', run: 'run-1' }), 'run');
  assert.equal(await field({ ruling: no, for: 'now' }), 'for');
  assert.equal(await field({ ruling: no, run: 'run-99999' }, 404), 'run');
  // An allow is the owner's own event: the database refuses one from anyone else.
  assert.throws(() => d.store.db.prepare(`INSERT INTO events (time, schema, kind, project, actor, actor_type, derived_from, class, payload, prev, hash)
    VALUES ('t', 2, 'allow', 'refuse', 'lane-edit', 'agent', '[]', 'D', '{}', '', '')`).run(), /may not write this kind/);
});

test('a turned-down version is matched on the timeline as written: a nudge under a frame, a split, a merge or another address still make it', async () => {
  await project('frames');
  const cut = (ranges, label) => ({ part: 'Walk', label, rationale: 'a version for the owner to compare', ranges });
  const p = await tool(d, d.leadToken, 'propose', { project: 'frames', branches: [
    cut([r('c30', 0, 4), r('late', 0, 2), r('c25', 0, 3)], 'kept'),
    cut([r('c30', 0, 2), r('c30', 2, 4), r('c25', 0, 3)], 'turned down, in two pieces'),
  ] });
  assert.equal(p.status, 201, p.text);
  const [kept, down] = p.json.records.branches;
  const no = await ruling('frames', { kind: 'rejection', branches: [kept, down], rejected: [{ option: down }], text: 'Not that one.' });
  const refused = async (ranges, why, extra = {}) => {
    const x = await exportOf('frames', ranges, 'try', extra);
    assert.equal(x.status, 409, `${why}: ${x.text}`);
    assert.deepEqual(x.json.problems.map((y) => y.ruling), [no], why);
  };
  await refused([r('c30', 0, 4), r('c25', 0, 3)], 'the two pieces merged');
  await refused([r('c30', 0, 2), r('c30', 2, 4), r('c25', 0, 3)], 'as recorded');
  await refused([r('c30', 0, 1), r('c30', 1, 2), r('c30', 2, 4), r('c25', 0, 3)], 'split once more');
  // The door puts each time on the nearest media frame; what it lays down past the media's end stops
  // at the end. The timeline as written is what counts.
  await refused([r('c30', 0, 4), r('c25', 0.018, 3.018)], 'under half a 25p frame late, in and out');
  await refused([r('c30', 0, 4), r('c25', 0, 3.03)], 'past the end of the 25p clip, so written to its end');
  await refused([`cut0://range/${A.c30}/0-4`, `cut0://range/${A.c25}/0-3`], 'as range addresses');
  await refused([r('c30', 0, 4), r('c25', 0, 3)], 'the rate given as the one it has', { rate: '30' });
  await refused([r('c30', 0, 4), r('c25', 0, 3)], 'the rate given another way', { rate: '30/1' });
  // One real frame on one edge is another version.
  assert.equal((await exportOf('frames', [r('c30', 0, 4), r('c25', 0.04, 3)])).status, 201, 'a 25p frame later');
  assert.equal((await exportOf('frames', [r('c30', 0, 4 - 1 / 30), r('c25', 0, 3)])).status, 201, 'a 30p frame shorter');
});

test('a relayed record never changes a ruling of the owner\'s: no reversal, supersession, pick, no or override of it', async () => {
  await project('relayed');
  const relay = (tok, body) => tool(d, tok, 'relay', { project: 'relayed', ...body });
  const no = await ruling('relayed', { kind: 'rejection', text: 'No. The 25p clip stays at least 2.5 seconds long.' });
  await check('relayed', { measure: 'shot.length', min: 2.5, asset: A.c25, precedent: no });
  const back = await relay(d.leadToken, { precedent: { kind: 'reversal', supersedes: [no], text: 'he says short is fine now', words_kind: 'paraphrase' } });
  assert.deepEqual([back.status, back.json.problems?.[0]?.field], [422, 'supersedes[0]'], back.text);
  const relayLane = await mint(d, 'lane-relay', ['read', 'relay']);
  const note = await relay(relayLane, { precedent: { kind: 'note', supersedes: [no], text: 'short shots are fine', words_kind: 'verbatim' } });
  assert.deepEqual([note.status, note.json.problems?.[0]?.field], [422, 'supersedes[0]'], note.text);
  assert.equal(d.store.getPrecedent(no).status, 'standing');
  assert.equal((await exportOf('relayed', [r('c25', 0, 1)])).status, 409, 'the no still holds');
  // A decision and a comparison of versions the owner ruled on: a relayed ruling does not replace it.
  const bs = await tool(d, d.leadToken, 'propose', { project: 'relayed', branches: [
    { part: 'End', label: 'one', rationale: 'r', ranges: [r('c30', 0, 2)] }, { part: 'End', label: 'two', rationale: 'r', ranges: [r('c30', 0, 3)] },
  ], decisions: [{ choice: 'end.how', question: 'How does it end?', options: [{ id: 'A', label: 'fade' }, { id: 'B', label: 'cut' }] }] });
  const [one, two] = bs.json.records.branches;
  const dec = bs.json.records.decisions[0];
  const owners = [
    await ruling('relayed', { kind: 'rejection', decision: dec, rejected: [{ option: 'B' }], text: 'Not a cut.' }),
    await ruling('relayed', { kind: 'rejection', branches: [one, two], rejected: [{ option: two }], text: 'Not two.' }),
  ];
  const pick = await relay(d.leadToken, { precedent: { kind: 'pick', decision: dec, pick: 'B', text: 'cut it is', words_kind: 'verbatim' } });
  assert.deepEqual([pick.status, pick.json.problems?.[0]?.field], [422, 'decision'], pick.text);
  const vs = await relay(d.leadToken, { precedent: { kind: 'pick', branches: [one, two], pick: two, text: 'two after all', words_kind: 'verbatim' } });
  assert.deepEqual([vs.status, vs.json.problems?.[0]?.field], [422, 'branches'], vs.text);
  for (const t of owners) assert.equal(d.store.getPrecedent(t).status, 'standing', t);
});

test('a relayed override never lifts a check made from an owner\'s no', async () => {
  for (const id of ['lv1', 'lv2']) await project(id);
  await ownerPost(d, 'identity', { id: 'rul', title: 'Rulings', about: 'a test identity' });
  await ownerPost(d, 'outlet', { id: 'rul-yt', identity: 'rul', platform: 'youtube', title: 'Rulings on YouTube' });
  for (const id of ['lv1', 'lv2']) assert.equal((await ownerPost(d, 'place', { project: id, identity: 'rul', outlet: 'rul-yt' })).status, 201);
  const no = await ruling('lv1', { kind: 'rejection', text: 'No shots under a second, anywhere.' });
  const q = await check('lv1', { measure: 'shot.length', min: 1, level: 'identity', precedent: no });
  assert.equal((await exportOf('lv2', [r('c30', 0, 0.5)])).status, 409);
  const over = await tool(d, d.leadToken, 'relay', { override: { project: 'lv2', rule: q, reason: 'quick cuts here' } });
  assert.deepEqual([over.status, over.json.problems?.[0]?.field], [422, 'rule'], over.text);
  const overNo = await tool(d, d.leadToken, 'relay', { override: { project: 'lv2', rule: no, reason: 'quick cuts here' } });
  assert.equal(overNo.status, 422, overNo.text);
  assert.equal((await exportOf('lv2', [r('c30', 0, 0.5)])).status, 409, 'the no still holds');
});

test('allow for a run is refused at finish when the run ended in between', async () => {
  await project('late-allow');
  const no = await ruling('late-allow', { kind: 'rejection', text: 'No. The 25p clip stays at least 2.5 seconds long.' });
  await check('late-allow', { measure: 'shot.length', min: 2.5, asset: A.c25, precedent: no });
  const { run } = await askingRun('late-allow', no, 'late-allow');
  const begun = await owner('begin', { ops: [{ op: 'allow', ruling: no, run }] });
  assert.equal(begun.status, 200, begun.text);
  assert.equal((await owner('run/stop', { run })).status, 200);
  const fin = await owner('finish', { challenge: begun.json.challenge, events: begun.json.events });
  assert.equal(fin.status, 409, fin.text);
  assert.equal(d.store.db.prepare("SELECT count(*) AS n FROM events WHERE kind = 'allow' AND ref = ?").get(no).n, 0);
});

test('agents see a check made from a no they cannot read by its no\'s id, condition and clip, never the owner\'s words on it', async () => {
  await project('private');
  const no = await ruling('private', { kind: 'rejection', class: 'P', text: 'No. Keep the 25p clip long, it is my father.' });
  await check('private', { measure: 'shot.length', min: 2.5, asset: A.c25, precedent: no, text: 'my father stays on screen' });
  const got = await tool(d, lane, 'read', { uri: 'cut0://checks/private' });
  assert.equal(got.status, 200, got.text);
  const [c] = got.json.checks;
  assert.deepEqual([c.precedent, c.condition, c.asset, c.text], [no, { min: 2.5 }, A.c25, undefined]);
  assert.ok(!got.text.includes('father'), got.text);
});

test('a check made from a no holds again when the owner gives that no again', async () => {
  await project('again2');
  const words = 'No. The 25p clip stays at least 2.5 seconds long.';
  const no = await ruling('again2', { kind: 'rejection', text: words });
  await check('again2', { measure: 'shot.length', min: 2.5, asset: A.c25, precedent: no });
  assert.equal((await ownerPost(d, 'allow', { ruling: no, for: 'good' })).status, 201);
  assert.equal((await exportOf('again2', [r('c25', 0, 1)])).status, 201);
  const given = await ruling('again2', { kind: 'rejection', text: words });
  const x = await exportOf('again2', [r('c25', 0, 1.5)]);
  assert.deepEqual([x.status, x.json.problems?.map((y) => y.ruling)], [409, [given]]);
});

test('a plan lists a no it names, or one whose subject a range it names overlaps; at most 20, and how many more', async () => {
  await project('many');
  const cut = (i) => ({ part: `Part ${Math.floor(i / 2)}`, label: `v${i}`, rationale: 'r', ranges: [r('c30', 0, 1 + i / 30)] });
  const p = await tool(d, d.leadToken, 'propose', { project: 'many', branches: Array.from({ length: 50 }, (_, i) => cut(i)) });
  const b = p.json.records.branches;
  for (let i = 0; i < 25; i++) await ruling('many', { kind: 'rejection', branches: [b[2 * i], b[2 * i + 1]], rejected: [{ option: b[2 * i + 1] }], text: `Not ${i}.` });
  const listed = d.door.rulings.inPlan('many', `Trim cut0://range/${A.c30}/0-1 at the start.`);
  assert.deepEqual([listed.list.length, listed.more], [20, 5]);
  assert.ok(listed.list.every((x) => x.how === 'range'));
  assert.deepEqual(d.door.rulings.inPlan('many', `Trim clip 1 (${A.c30}).`), { list: [], more: 0 }, 'a clip named by id alone overlaps no version');
  assert.deepEqual(d.door.rulings.inPlan('many', `Trim cut0://range/${A.c25}/0-1.`), { list: [], more: 0 });
});

// ---------- what plays, at every rate; relays only make things stricter; a run is blind elsewhere ----------

test('a clip cut in two at a sequence rate that is not its own still plays the version the owner turned down', async () => {
  await project('mixed');
  const p = await tool(d, d.leadToken, 'propose', { project: 'mixed', branches: [
    { part: 'Walk', label: 'kept', rationale: 'r', ranges: [r('c30', 0, 3), r('late', 0, 1)] },
    { part: 'Walk', label: 'turned down', rationale: 'r', ranges: [r('c30', 0, 2), r('late', 0, 1)] },
  ] });
  assert.equal(p.status, 201, p.text);
  const [kept, down] = p.json.records.branches;
  const no = await ruling('mixed', { kind: 'rejection', branches: [kept, down], rejected: [{ option: down }], text: 'Not that one.' });
  for (const rate of ['29.97', '24000/1001', '30', '25']) {
    const x = await exportOf('mixed', [r('c30', 0, 1), r('c30', 1, 2), r('late', 0, 1)], 'split', { rate });
    assert.deepEqual([x.status, x.json.problems?.map((y) => y.ruling)], [409, [no]], `split at rate ${rate}: ${x.text}`);
  }
  // One real frame later on the second clip is another version, at a mixed rate too.
  assert.equal((await exportOf('mixed', [r('c30', 0, 2), r('late', 1 / 30, 1)], 'later', { rate: '29.97' })).status, 201);
});

// A sound file of its own, in a work of its own: 10 s of tone at 48 kHz.
async function soundWork(id) {
  const f = path.join(dir, 'footage-sound');
  if (!fs.existsSync(f)) await makeMedia(f, ['tone.wav']);
  const t = await tool(d, d.leadToken, 'ingest', { project: id, folder: f });
  assert.equal(t.status, 200, t.text);
  await waitFor(() => d.store.listAssets(id).length === 1);
  return d.store.listAssets(id)[0].id;
}
const s48 = (n) => `${n}/48000`;

test('sound is laid on the sequence frame: a turned-down sound shifted by less than a frame is the same version, a whole frame is another', async () => {
  const tone = await soundWork('heard');
  const p = await tool(d, d.leadToken, 'propose', { project: 'heard', branches: [
    { part: 'Bed', label: 'kept', rationale: 'r', ranges: [{ asset: tone, in: 4, out: 6 }] },
    { part: 'Bed', label: 'turned down', rationale: 'r', ranges: [{ asset: tone, in: 1, out: 3 }] },
  ] });
  assert.equal(p.status, 201, p.text);
  const [kept, down] = p.json.records.branches;
  const no = await ruling('heard', { kind: 'rejection', branches: [kept, down], rejected: [{ option: down }], text: 'Not that bed.' });
  const tries = {
    'one sample early': [[s48(47999), s48(143999)]],
    'one sample late': [[s48(48001), s48(144001)]],
    'half a millisecond late': [[s48(48024), s48(144024)]],
    'five milliseconds early': [[s48(47760), s48(143760)]],
    'cut in two, a sample off at the cut': [[s48(48000), s48(96000)], [s48(96001), s48(144000)]],
  };
  // 0.98 of a frame at 25 is 1881 samples: more than a whole frame at 29.97 or 60.
  for (const [what, ranges, rates] of [...Object.entries(tries).map(([w, x]) => [w, x, ['25', '29.97', '60']]), ['0.98 of a frame late', [[s48(48000 + 1881), s48(144000 + 1881)]], ['25']]]) {
    for (const rate of rates) {
      const x = await exportOf('heard', ranges.map(([a, b]) => ({ asset: tone, in: a, out: b })), 'bed', { rate });
      assert.deepEqual([x.status, x.json.problems?.map((y) => y.ruling)], [409, [no]], `${what} at ${rate}: ${x.text}`);
    }
  }
  // A whole frame of the sequence apart is another version: 40 ms at 25, 1/60 s at 60.
  assert.equal((await exportOf('heard', [{ asset: tone, in: s48(48000 + 1920), out: s48(144000 + 1920) }], 'later', { rate: '25' })).status, 201);
  assert.equal((await exportOf('heard', [{ asset: tone, in: s48(48000 - 800), out: s48(144000 - 800) }], 'earlier', { rate: '60' })).status, 201);
});

test('what the owner holds of a turned-down version is a gap in it as in the export: the same ranges with a hold are still that version', async () => {
  const f = path.join(dir, 'footage-held-no');
  await makeMedia(f, ['hlg.mov']);
  assert.equal((await tool(d, d.leadToken, 'ingest', { project: 'heldno', folder: f })).status, 200);
  await waitFor(() => d.store.listAssets('heldno').length === 1);
  const clip = d.store.listAssets('heldno')[0].id;
  const p = await tool(d, d.leadToken, 'propose', { project: 'heldno', branches: [
    { part: 'Glow', label: 'kept', rationale: 'r', ranges: [{ asset: clip, in: 0, out: 1 }] },
    { part: 'Glow', label: 'turned down', rationale: 'r', ranges: [{ asset: clip, in: 0, out: 2 }] },
  ] });
  assert.equal(p.status, 201, p.text);
  const [kept, down] = p.json.records.branches;
  const no = await ruling('heldno', { kind: 'rejection', branches: [kept, down], rejected: [{ option: down }], text: 'Not the long glow.' });
  assert.equal((await ownerPost(d, 'hold', { asset: clip, hold: [[0.5, 1]] })).status, 201);
  const x = await tool(d, d.leadToken, 'export_fcpxml', { project: 'heldno', name: 'glow', ranges: [{ asset: clip, in: 0, out: 2 }], dry_run: true });
  assert.deepEqual([x.status, x.json.problems?.map((y) => y.ruling)], [409, [no]], x.text);
  // Cut at the held stretch, the rest closed up, it is another version.
  assert.ok((await tool(d, d.leadToken, 'export_fcpxml', { project: 'heldno', name: 'glow', ranges: [{ asset: clip, in: 0, out: 0.5 }, { asset: clip, in: 1, out: 2 }], dry_run: true })).status < 300);
  // Held to its end too: the gap at the end is the version's as the export's.
  assert.equal((await ownerPost(d, 'hold', { asset: clip, hold: [[0.5, 1], [1.6, 2]] })).status, 201);
  const end = await tool(d, d.leadToken, 'export_fcpxml', { project: 'heldno', name: 'glow', ranges: [{ asset: clip, in: 0, out: 2 }], dry_run: true });
  assert.deepEqual([end.status, end.json.problems?.map((y) => y.ruling)], [409, [no]], end.text);
});

test('two versions play the same exactly when they show the same media frames and their sound is less than a sequence frame apart, at every rate cut0 knows (fuzz)', () => {
  let seed = 20261215;
  const rnd = () => { seed = (seed * 48271) % 2147483647; return seed / 2147483647; };
  const pick = (xs) => xs[Math.floor(rnd() * xs.length)];
  const assets = Object.values(RATES).map((rate, i) => ({ id: `a${String(i + 1).padStart(16, '0')}`, type: 'video', rate: rate.toString(), duration: 12 }));
  for (const [i, hz] of [44100, 48000, 96000].entries()) assets.push({ id: `a00000000000000f${i}`, type: 'audio', duration: 12, sound: { rate: hz } });
  const byId = new Map(assets.map((a) => [a.id, a]));
  const assetOf = (id) => byId.get(id);
  const gridOf = (id) => { const a = byId.get(id); return a.type === 'video' ? Q.of(a.rate) : new Q(BigInt(a.sound.rate)); };
  // The reference, frame by frame: the picture frame shown, or the time of the sound heard.
  const shown = (laid) => laid.clips.flatMap((c) => Array.from({ length: c.frames }, (_, k) => {
    const t = Q.of(c.in).add(new Q(BigInt(k)).div(Q.of(laid.rate)));
    return byId.get(c.asset).type === 'video' ? { asset: c.asset, frame: frameAtOrBefore(t, gridOf(c.asset)) } : { asset: c.asset, t };
  }));
  const frame = (rate) => new Q(1n).div(Q.of(rate));
  const sameShown = (x, y, rate) => x.length === y.length && x.every((u, k) => {
    const v = y[k];
    if (u.asset !== v.asset) return false;
    if (u.frame !== undefined) return u.frame === v.frame;
    const d = u.t.sub(v.t);
    return (d.n < 0n ? new Q(-d.n, d.d) : d).cmp(frame(rate)) < 0;
  });
  // A time on the asset's grid, nudged by up to 1.2 of its units either way; for sound, up to 1.2 of
  // a sequence frame.
  const at = (a, f, rate) => {
    const g = gridOf(a.id);
    const t = a.type === 'video' ? new Q(BigInt(Math.round(f * 10)), 10n).div(g) : new Q(BigInt(Math.round(f * 1000)), 1000n).div(Q.of(rate));
    return t.n < 0n ? new Q(0n) : t;
  };
  const lay = (ranges, rate) => layout(ranges.map((x) => ({ asset: byId.get(x.asset), in: x.in, out: x.out })), rate.toString());
  const tally = { picture: { same: 0, missed: 0, wrong: 0, splitSame: 0 }, sound: { same: 0, missed: 0, wrong: 0, apart: 0 } };
  for (let i = 0; i < 6000; i++) {
    const rate = pick(PROJECT_RATES);
    const a = pick(assets);
    const sound = a.type !== 'video';
    const unit = sound ? Q.of(rate).toNumber() : gridOf(a.id).toNumber();
    const f0 = Math.floor(rnd() * 3 * unit);
    const f1 = f0 + Math.max(2, Math.floor((0.3 + rnd() * 2.5) * unit));
    const base = [{ asset: a.id, in: at(a, f0, rate), out: at(a, f1, rate) }];
    const cutAt = f0 + 1 + Math.floor(rnd() * (f1 - f0 - 1)) + (rnd() < 0.5 ? 0 : (rnd() - 0.5) * 2.4);
    const nudge = () => (rnd() < 0.4 ? 0 : (rnd() - 0.5) * 2.4);
    const shift = nudge();
    const variant = rnd() < 0.6
      ? [{ asset: a.id, in: at(a, f0 + shift, rate), out: at(a, cutAt + shift, rate) }, { asset: a.id, in: at(a, cutAt + shift + (sound ? nudge() / 2 : nudge()), rate), out: at(a, f1 + shift + nudge(), rate) }]
      : [{ asset: a.id, in: at(a, f0 + shift, rate), out: at(a, f1 + shift + nudge(), rate) }];
    let one; let two;
    try { one = lay(base, rate); two = lay(variant, rate); } catch { continue; }
    const same = sameShown(shown(one), shown(two), rate);
    const played = rulings.samePlay(rulings.playOf(one, assetOf), rulings.playOf(two, assetOf));
    const t = tally[sound ? 'sound' : 'picture'];
    if (same) t.same += 1;
    if (!sound && same && variant.length === 2 && !Q.of(rate).eq(gridOf(a.id))) t.splitSame += 1;
    if (sound && !same) t.apart += 1;
    if (same && !played) t.missed += 1;
    if (!same && played) t.wrong += 1;
  }
  const { picture, sound } = tally;
  assert.deepEqual([picture.missed, picture.wrong, sound.missed, sound.wrong], [0, 0, 0, 0], JSON.stringify(tally));
  assert.ok(picture.splitSame > 50 && sound.same > 200 && sound.apart > 200, JSON.stringify(tally));
});

test('a relay only makes things stricter: no relayed supersede, reversal or override of a standing no, whoever recorded it', async () => {
  await project('strict');
  const relayLane = await mint(d, 'lane-relay-strict', ['read', 'relay']);
  const relay = (tok, body) => tool(d, tok, 'relay', { project: 'strict', ...body });
  const idOf = (x) => x.json.id ?? x.json.ref ?? /precedent (t\d+)/.exec(x.json.line ?? '')?.[1];
  // A no relayed from chat, held by a check the owner made from it.
  const said = await relay(d.leadToken, { precedent: { kind: 'rejection', text: 'No shots under one second.', words_kind: 'verbatim' } });
  assert.equal(said.status, 201, said.text);
  const no = idOf(said);
  await check('strict', { measure: 'shot.length', min: 1, precedent: no });
  assert.equal((await exportOf('strict', [r('c30', 0, 0.5)])).status, 409);
  for (const [tok, body, why] of [
    [relayLane, { kind: 'note', supersedes: [no], text: 'short shots are fine', words_kind: 'verbatim' }, 'a note superseding it'],
    [d.leadToken, { kind: 'reversal', supersedes: [no], text: 'he takes it back', words_kind: 'paraphrase' }, 'a reversal'],
    [relayLane, { kind: 'rejection', supersedes: [no], text: 'No shots under half a second.', words_kind: 'verbatim' }, 'a looser no'],
  ]) {
    const x = await relay(tok, { precedent: body });
    assert.deepEqual([x.status, x.json.problems?.[0]?.field], [422, 'supersedes[0]'], `${why}: ${x.text}`);
    assert.match(x.json.problems[0].fix, /the owner lifts it on the board/, why);
  }
  const over = await relay(relayLane, { override: { project: 'strict', rule: no, reason: 'quick cuts here' } });
  assert.equal(over.status, 422, over.text);
  const checkId = d.store.db.prepare('SELECT id FROM checks WHERE precedent = ?').get(no).id;
  const overCheck = await relay(relayLane, { override: { project: 'strict', rule: checkId, reason: 'quick cuts here' } });
  assert.deepEqual([overCheck.status, overCheck.json.problems?.[0]?.field], [422, 'rule'], overCheck.text);
  assert.equal(d.store.getPrecedent(no).status, 'standing');
  assert.equal((await exportOf('strict', [r('c30', 0, 0.5)])).status, 409, 'the no still holds');
  // A relayed no held by versions it turned down alone, with no act of the owner's: the same.
  const bs = await tool(d, d.leadToken, 'propose', { project: 'strict', branches: [
    { part: 'End', label: 'one', rationale: 'r', ranges: [r('c30', 0, 2)] }, { part: 'End', label: 'two', rationale: 'r', ranges: [r('c30', 0, 3)] },
  ], decisions: [{ choice: 'end.how', question: 'How does it end?', options: [{ id: 'A', label: 'fade' }, { id: 'B', label: 'cut' }] }] });
  const [one, two] = bs.json.records.branches;
  const dec = bs.json.records.decisions[0];
  const down = idOf(await relay(d.leadToken, { precedent: { kind: 'rejection', branches: [one, two], rejected: [{ option: two }], text: 'not two', words_kind: 'verbatim' } }));
  assert.equal((await exportOf('strict', [r('c30', 0, 3)])).status, 409);
  const back = await relay(relayLane, { precedent: { kind: 'reversal', supersedes: [down], text: 'two is fine', words_kind: 'paraphrase' } });
  assert.equal(back.status, 422, back.text);
  const vs = await relay(relayLane, { precedent: { kind: 'pick', branches: [one, two], pick: two, text: 'two after all', words_kind: 'verbatim' } });
  assert.deepEqual([vs.status, vs.json.problems?.[0]?.field], [422, 'branches'], vs.text);
  const onDec = idOf(await relay(d.leadToken, { precedent: { kind: 'rejection', decision: dec, rejected: [{ option: 'B' }], text: 'not a cut', words_kind: 'verbatim' } }));
  const pick = await relay(relayLane, { precedent: { kind: 'pick', decision: dec, pick: 'B', text: 'a cut it is', words_kind: 'verbatim' } });
  assert.deepEqual([pick.status, pick.json.problems?.[0]?.field], [422, 'decision'], pick.text);
  for (const t of [down, onDec]) assert.equal(d.store.getPrecedent(t).status, 'standing', t);
  assert.equal((await exportOf('strict', [r('c30', 0, 3)])).status, 409, 'the turned-down version still holds');
  // A relay may still add a no: stricter is allowed.
  const more = await relay(relayLane, { precedent: { kind: 'rejection', text: 'No black frames either.', words_kind: 'verbatim' } });
  assert.equal(more.status, 201, more.text);
});

test('a relay does not give again a no the owner lifted for good; the owner\'s old check stays off', async () => {
  await project('lifted');
  const words = 'No. The 25p clip stays at least 2.5 seconds long.';
  const no = await ruling('lifted', { kind: 'rejection', part: 'Walk', text: words });
  await check('lifted', { measure: 'shot.length', min: 2.5, asset: A.c25, precedent: no });
  assert.equal((await ownerPost(d, 'allow', { ruling: no, for: 'good' })).status, 201);
  assert.equal((await exportOf('lifted', [r('c25', 0, 1)])).status, 201);
  const relayLane = await mint(d, 'lane-relay-lifted', ['read', 'relay']);
  const again = await tool(d, relayLane, 'relay', { project: 'lifted', precedent: { kind: 'rejection', part: 'Walk', text: words, words_kind: 'verbatim' } });
  assert.equal(again.status, 422, again.text);
  assert.match(again.json.problems[0].fix, /the owner lifted this for good; only the owner can give it again/);
  assert.equal((await exportOf('lifted', [r('c25', 0, 1.2)])).status, 201, 'the old check stays off');
});
