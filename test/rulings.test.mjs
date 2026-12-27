// The owner's standing noes, held by cut0 itself when a version is made: an export that breaks one
// is refused before anything is written, whatever the agent read and whatever the model. The agent
// in the run tests is the stub that replays scripted stream-json and carries out its tool calls
// against the door for real, so nothing here costs anything.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { versionsOf, planOf } from '../src/runner.mjs';
import { DAEMON } from '../src/store.mjs';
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
  const no = await ruling('hold', { kind: 'rejection', class: 'P', scene: 'Walk', question: 'Shorten the 25p clip?', text: 'No. The 25p clip stays at least 2.5 seconds long.' });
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
  const cut = (ranges, label) => ({ scene: 'Walk', label, rationale: 'a version for the owner to compare', ranges });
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
    { scene: 'End', label: 'end on the 30p clip', rationale: 'option A, for the light', ranges: [r('c25', 0, 3), r('c30', 0, 4)] },
    { scene: 'End', label: 'end on the 23.976 clip', rationale: 'option B', ranges: [r('c25', 0, 3), r('c2398', 0, 3)] },
  ] });
  const [a, b] = p.json.records.branches;
  const q = await tool(d, d.leadToken, 'propose', { project: 'decided', decisions: [{ choice: 'end.clip', question: 'Which clip ends it?', scene: 'End', options: [{ id: 'A', label: '30p', branch: a }, { id: 'B', label: '23.976', branch: b }] }] });
  assert.equal(q.status, 201, q.text);
  const no = await ruling('decided', { kind: 'rejection', decision: q.json.records.decisions[0], rejected: [{ option: 'B' }], text: 'Not B.' });
  assert.deepEqual((await exportOf('decided', [r('c25', 0, 3), r('c2398', 0, 3)])).json.problems?.map((x) => x.ruling), [no]);
  assert.equal((await exportOf('decided', [r('c25', 0, 3), r('c30', 0, 4)])).status, 201);
});

test('a no in words alone, a reversed no and a no whose check was retired do not refuse', async () => {
  await project('loose');
  await ruling('loose', { kind: 'rejection', scene: 'Walk', question: 'Shorten the 25p clip?', text: 'No. The 25p clip stays at least 2.5 seconds long.' });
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
  const no = await ruling('ignored', { kind: 'rejection', scene: 'Walk', question: 'Shorten the 25p clip?', text: 'No. The 25p clip stays at least 2.5 seconds long.' });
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
  assert.deepEqual([step.door.refusal.problems[0].code, step.door.refusal.problems[0].ruling], ['standing-no', no]);
  assert.deepEqual([step.refusal.kind, step.refusal.code, step.refusal.ruling], ['refused', 'standing-no', no]);
  const doorCall = d.store.activity.get(step.door.id);
  assert.deepEqual([doorCall.refusal.problems[0].code, doorCall.refusal.problems[0].ruling], ['standing-no', no]);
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

// A run whose plan and make phase are scripted: the owner agrees with a plain go, or with a plan of
// their own.
async function scriptedRun(projectId, name, planText, make, ownPlan) {
  script(`${name}.plan`, [init(), result(planText)]);
  const marker = script(name, [init(), ...make]);
  const { run, v: p } = await planned(projectId, `Into the third clip: J-cut or hard cut? Make both. ${marker}`);
  const go = await owner('run/go', { run, ...(ownPlan ? { plan: ownPlan } : {}) });
  assert.equal(go.status, 202, go.text);
  const v = await ended(run);
  const goArgs = v.steps.find((x) => x.kind === 'go').args;
  return { run, p, v, goArgs, exportCalls: v.steps.filter((x) => x.kind === 'tool' && x.door?.tool === 'export_fcpxml') };
}

test('the measured loop: a run exports the versions its agreed plan says and no more; a dry run is not an export', async () => {
  await project('loop');
  const cut = [r('c30', 0, 4), r('c25', 0, 3), r('c2398', 0, 3)];
  // Each probe its own cut, so that none is the same version as another.
  const probe = (i) => exporting(`p${i}`, 'loop', `probe audio fields ${i}`, [r('c30', 0, 3.5 - i / 30), r('c25', 0, 3), r('c2398', 0, 3)]);
  const { run, p, v, goArgs, exportCalls } = await scriptedRun('loop', 'loop',
    'Cut into clip 3 at its start, two ways.\nThis needs your call: J-cut or hard cut.\nVersions: 2',
    [
      say('I will try the export tool without writing.', [['d1', 'mcp__cut0__export_fcpxml', { project: 'loop', name: 'probe', ranges: cut, dry_run: true }]]),
      exporting('e1', 'loop', 'J-cut', cut),
      say('Another dry run.', [['d2', 'mcp__cut0__export_fcpxml', { project: 'loop', name: 'probe', ranges: [r('c30', 0, 3.5), r('c25', 0, 3), r('c2398', 0, 3)], dry_run: true }]]),
      exporting('e2', 'loop', 'hard cut', [r('c30', 0, 4), r('c25', 0, 2.9), r('c2398', 0, 3)]),
      // As measured: the agent goes on writing "probe" exports, 26 exports in all in the worst run.
      ...Array.from({ length: 24 }, (_, i) => probe(i)),
      say('One more dry run.', [['d3', 'mcp__cut0__export_fcpxml', { project: 'loop', name: 'probe', ranges: cut, dry_run: true }]]),
      result('Made two versions.\nA: J-cut\nB: hard cut\nWhy A: the sound leads.\nWhy B: the cut is clean.'),
    ]);
  assert.equal(p.plan.versions, 2);
  assert.deepEqual(p.plan.lines, ['Cut into clip 3 at its start, two ways.', 'This needs your call: J-cut or hard cut.'], 'the versions line is kept apart');
  assert.deepEqual([goArgs.versions, goArgs.versions_max, goArgs.exports], [2, 4, 2]);
  assert.deepEqual(d.store.tokens().filter((t) => t.lane === run).map((t) => t.budget.exports), [undefined, 2]);
  assert.equal(exportsIn('loop'), 2);
  assert.equal(filesIn('loop'), 2, 'a dry run writes no file');
  assert.deepEqual(exportCalls.slice(0, 4).map((x) => [x.status, x.door.args.dry_run === true]), [[200, true], [200, false], [200, true], [200, false]]);
  assert.ok(exportCalls.slice(4).every((x) => x.status === 409), 'every export past the plan\'s number is refused, and so is a dry run then');
  assert.equal(exportCalls.filter((x) => x.door.args.dry_run !== true).length, 26, 'the 26 exports of the measured run were tried');
  assert.equal(exportCalls.length, 29);
  assert.match(exportCalls[4].door.refusal?.problems?.[0]?.fix ?? JSON.stringify(exportCalls[4].door), /has made 2 of the 2 versions the plan the owner agreed to allows/);
  assert.equal(exportCalls[0].line, 'Checked, without writing it, a timeline version named "probe"');
  assert.equal(v.status, 'choose', JSON.stringify(v.steps.at(-1).args));
  assert.deepEqual(v.reply.options.map((o) => o.label), ['J-cut', 'hard cut']);
  assert.ok(witness('loop').prompt.endsWith('Versions this run may export: 2.'));
});

test('a plan that says no number makes one version; run.versions_max caps the number a plan says', async () => {
  await project('count');
  const cut = [r('c30', 0, 4), r('late', 0, 2)];
  const one = await scriptedRun('count', 'count-1', 'Swap nothing; trim the end of clip 1 to 3.5 s.', [exporting('e1', 'count', 'trim', cut), exporting('e2', 'count', 'trim again', [r('c30', 0, 3.5), r('late', 0, 2)]), result('Trimmed clip 1.\nWhy: asked.')]);
  assert.deepEqual([one.p.plan.versions, one.goArgs.exports, one.v.status, one.exportCalls.map((x) => x.status)], [1, 1, 'incomplete', [200, 409]]);
  const set = await ownerPost(d, 'setting', { project: 'count', name: 'run.versions_max', value: 2 });
  assert.equal(set.status, 201, set.text);
  const capped = await scriptedRun('count', 'count-2', 'Make three takes of the trim.\nVersions: three', [result('Nothing to do.')]);
  assert.deepEqual([capped.goArgs.changed, capped.goArgs.versions, capped.goArgs.versions_max, capped.goArgs.exports], [false, 3, 2, 2]);
  for (const value of [0, 11, 2.5, '3', null]) {
    const bad = await ownerPost(d, 'setting', { project: 'count', name: 'run.versions_max', value });
    assert.deepEqual([bad.status, bad.json.problems[0].field], [422, 'value'], String(value));
  }
});

test('a dry run checks everything an export does and writes nothing, the owner\'s noes included', async () => {
  await project('dry');
  const no = await ruling('dry', { kind: 'rejection', text: 'No. The 25p clip stays at least 2.5 seconds long.' });
  await check('dry', { measure: 'shot.length', min: 2.5, asset: A.c25, precedent: no });
  const ok = await exportOf('dry', [r('c30', 0, 4), r('c25', 0, 3)], 'try', { dry_run: true });
  assert.equal(ok.status, 200, ok.text);
  assert.deepEqual([ok.json.dry_run, ok.json.written, ok.json.clips, ok.json.id], [true, false, 2, undefined]);
  assert.match(ok.json.line, /Nothing was written, and a dry run is not an export\./);
  assert.equal((await exportOf('dry', [r('c25', 0, 1)], 'try', { dry_run: true })).status, 409);
  assert.equal((await exportOf('dry', [r('c25', 0, 3)], 'try', { dry_run: 'yes' })).status, 422);
  assert.deepEqual([exportsIn('dry'), filesIn('dry')], [0, 0]);
});

test('a plan\'s versions line is read by fixed rules: a digit or a word, else one', () => {
  assert.equal(versionsOf('Trim clip 1.\nVersions: 2'), 2);
  assert.equal(versionsOf('Trim clip 1.\n- **Versions:** two.'), 2);
  assert.equal(versionsOf('version: Four'), 4);
  assert.equal(versionsOf('Make both versions: J-cut and hard cut.'), 1, 'words in a sentence are not the line');
  assert.equal(versionsOf('Versions: 0'), 1);
  assert.equal(versionsOf('Versions: many'), 1);
  assert.equal(versionsOf(''), 1);
  assert.deepEqual(planOf('Line one.\nVersions: 2\nLine two.\nLine three.'), ['Line one.', 'Line two.']);
});

test('an export refuses a field it does not know, at the top or on a range, naming it and what a range takes', async () => {
  await project('fields');
  const jcut = await exportOf('fields', [r('c30', 0, 4), { ...r('c25', 0, 3), audio_in: 0.5 }]);
  assert.equal(jcut.status, 422, jcut.text);
  const [p] = jcut.json.problems;
  assert.deepEqual([p.field, p.code], ['ranges[1].audio_in', 'unknown-field']);
  assert.match(p.fix, /audio_in is not a field of a range/);
  assert.match(p.fix, /\{"asset", "in", "out"\}/);
  assert.match(p.fix, /A split edit \(sound and picture cut at different times, as in a J-cut or an L-cut\) is given on a range as audioStart .* and audioDuration .*, and no other way/);
  const label = await exportOf('fields', [{ ...r('c30', 0, 4), label: 'open' }]);
  assert.deepEqual([label.status, label.json.problems[0].field], [422, 'ranges[0].label']);
  assert.doesNotMatch(label.json.problems[0].fix, /split edit/, 'a field that is not a split edit is not called one');
  const top = await exportOf('fields', [r('c30', 0, 4)], 'cut', { audio_offset: 1, colour: 'warm' });
  assert.equal(top.status, 422, top.text);
  assert.deepEqual(top.json.problems.map((x) => x.field), ['audio_offset', 'colour']);
  assert.match(top.json.problems[0].fix, /split edit/);
  assert.match(top.json.problems[1].fix, /export_fcpxml takes project, name, ranges, title, event, labels, rate and dry_run/);
  const dry = await exportOf('fields', [{ ...r('c30', 0, 4), video_out: 2 }], 'cut', { dry_run: true });
  assert.deepEqual([dry.status, dry.json.problems[0].field], [422, 'ranges[0].video_out']);
  assert.deepEqual([exportsIn('fields'), filesIn('fields')], [0, 0]);
});

test('the measured J-cut: a run cannot pass off one version as two; an export the run made already is refused and uses no version', async () => {
  await project('twice');
  const hard = [r('c30', 0, 4), r('c25', 0, 3)];
  const { v, exportCalls } = await scriptedRun('twice', 'twice',
    'Cut into clip 2 at its start, two ways.\nThis needs your call: J-cut or hard cut.\nVersions: 2',
    [
      // As measured: the model asks for a J-cut with a field the tool does not have.
      exporting('e1', 'twice', 'J-cut', [r('c30', 0, 4), { ...r('c25', 0, 3), audio_in: -0.5 }]),
      exporting('e2', 'twice', 'hard cut', hard),
      // Then the same ranges under the other name, given another way (a range address).
      exporting('e3', 'twice', 'J-cut', [r('c30', 0, 4), `cut0://range/${A.c25}/0-3`]),
      exporting('e4', 'twice', 'trim', [r('c30', 0, 3.5), r('c25', 0, 3)]),
      result('Made two versions.\nA: hard cut\nB: trim\nWhy A: clean.\nWhy B: shorter.'),
    ]);
  assert.deepEqual(exportCalls.map((x) => x.status), [422, 200, 409, 200]);
  const dup = exportCalls[2].door.refusal?.problems?.[0] ?? {};
  assert.equal(dup.field, 'ranges', JSON.stringify(exportCalls[2].door));
  const first = d.store.listExports('twice')[0].id;
  assert.match(dup.fix, new RegExp(`the same version as ${first}, which this run made already as "hard cut"`));
  assert.equal(exportsIn('twice'), 2, 'the duplicate used no version: the run still made its second');
  assert.equal(v.status, 'choose');
});

test('outside a run, the same ranges may be exported again', async () => {
  await project('again');
  const cut = [r('c30', 0, 4)];
  assert.equal((await exportOf('again', cut, 'one')).status, 201);
  assert.equal((await exportOf('again', cut, 'two')).status, 201);
});

// ---------- a run's token, as the runner mints it for the make phase ----------

// A token like a run's make phase: read, propose and export, with the versions it may export, bound
// to its project. The lane name is one no lane can mint.
let runLike = 0;
function runToken(project, exports) {
  runLike += 1;
  return d.store.mintToken(DAEMON, { lane: `run-${900000 + runLike}`, scopes: ['read', 'propose', 'export'], budget: { calls_per_minute: 6000, exports, project }, note: 'a test of a run token' }).token;
}

test('exports sent at once take one slot each: the count, the checks, the write and the record are one serial section per run', async () => {
  await project('race');
  const tok = runToken('race', 1);
  const calls = Array.from({ length: 8 }, (_, i) => tool(d, tok, 'export_fcpxml', { project: 'race', name: `v${i}`, ranges: [r('c30', 0, 1 + i / 10)] }));
  const got = (await Promise.all(calls)).map((x) => x.status).sort();
  assert.deepEqual(got, [201, 409, 409, 409, 409, 409, 409, 409]);
  assert.equal(exportsIn('race'), 1);
});

test('two exports of the same ranges sent at once: one is the version, the other the same version again', async () => {
  await project('race2');
  const two = runToken('race2', 2);
  const same = await Promise.all([0, 1].map((i) => tool(d, two, 'export_fcpxml', { project: 'race2', name: `same ${i}`, ranges: [r('c25', 0, 2)] })));
  assert.deepEqual(same.map((x) => x.status).sort(), [201, 409]);
  assert.equal(same.find((x) => x.status === 409).json.problems[0].code, 'same-version');
  assert.equal(exportsIn('race2'), 1);
});

test('a turned-down version is matched on the timeline as written: a nudge under a frame, a split, a merge or another address still make it', async () => {
  await project('frames');
  const cut = (ranges, label) => ({ scene: 'Walk', label, rationale: 'a version for the owner to compare', ranges });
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

test('the same version is the same clips played, whatever the sequence rate given', async () => {
  await project('rates');
  const tok = runToken('rates', 3);
  const first = await tool(d, tok, 'export_fcpxml', { project: 'rates', name: 'one', ranges: [r('c30', 0, 2), r('c25', 0, 2)] });
  assert.equal(first.status, 201, first.text);
  for (const [extra, why] of [[{ rate: '25' }, 'rate 25'], [{ rate: '30' }, 'rate 30'], [{}, 'the default rate']]) {
    const again = await tool(d, tok, 'export_fcpxml', { project: 'rates', name: 'two', ranges: [r('c30', 0, 1), r('c30', 1, 2), r('c25', 0, 2)], ...extra });
    assert.deepEqual([again.status, again.json.problems?.[0]?.code], [409, 'same-version'], why);
  }
});

test('a run\'s token works in its run\'s project alone; a no belongs to its project', async () => {
  await project('home');
  await project('away');
  const no = await ruling('home', { kind: 'rejection', text: 'No. The 25p clip stays at least 2.5 seconds long.' });
  await check('home', { measure: 'shot.length', min: 2.5, asset: A.c25, precedent: no });
  const tok = runToken('home', 2);
  const there = await tool(d, tok, 'export_fcpxml', { project: 'away', name: 'trim', ranges: [r('c25', 0, 1)] });
  assert.equal(there.status, 403, there.text);
  assert.equal(there.json.problems[0].field, 'project');
  const claim = await tool(d, tok, 'propose', { project: 'away', claims: [{ subject: 'project', predicate: 'mood', value: 'calm' }] });
  assert.equal(claim.status, 403, claim.text);
  assert.equal((await tool(d, tok, 'export_fcpxml', { project: 'home', name: 'trim', ranges: [r('c25', 0, 1)] })).status, 409);
  assert.equal(exportsIn('away'), 0);
  // The same clip in another work is that work's own: the no stays in its project.
  assert.equal((await exportOf('away', [r('c25', 0, 1)])).status, 201);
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
    { scene: 'End', label: 'one', rationale: 'r', ranges: [r('c30', 0, 2)] }, { scene: 'End', label: 'two', rationale: 'r', ranges: [r('c30', 0, 3)] },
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

test('the number of versions is a field of the plan: read by a strict rule, kept when the owner changes the words, set by the owner at go', () => {
  assert.equal(versionsOf('Trim.\n```\nVersions: 3\n```'), 1, 'inside a code block');
  assert.equal(versionsOf('Trim.\n> Versions: 3'), 1, 'in a quote');
  assert.equal(versionsOf('Trim.\nVersions: 2\nVersions: 3'), 1, 'two that disagree');
  assert.equal(versionsOf('Trim.\nVersions: 2\nVersions: two'), 2, 'two that agree');
  assert.equal(versionsOf('Versions: 2 or 3'), 1, 'not a number alone');
  assert.equal(versionsOf('Trim.\nVersions: 2.'), 2);
});

test('the owner\'s changed words keep the plan\'s number; the owner sets the number at go, up to run.versions_max', async () => {
  await project('field');
  const two = 'Cut into clip 3 at its start, two ways.\nThis needs your call: J-cut or hard cut.\nVersions: 2';
  const kept = await scriptedRun('field', 'field-1', two, [result('Nothing made.')], 'Cut into clip 3 right at its start, two ways.\nThis needs your call: J-cut or hard cut.');
  assert.deepEqual([kept.goArgs.changed, kept.goArgs.versions, kept.goArgs.exports], [true, 2, 2]);
  script('field-2.plan', [init(), result(two)]);
  const marker = script('field-2', [init(), result('Nothing made.')]);
  const { run } = await planned('field', `Make it. ${marker}`);
  for (const versions of [0, 5, 2.5, '3']) {
    const bad = await owner('run/go', { run, versions });
    assert.deepEqual([bad.status, bad.json.problems?.[0]?.field], [422, 'versions'], String(versions));
  }
  assert.equal((await owner('run/go', { run, versions: 3 })).status, 202);
  const v = await ended(run);
  assert.deepEqual([v.steps.find((x) => x.kind === 'go').args.versions, v.plan.versions], [3, 3]);
});

test('a run that had an export refused by its count ends incomplete, with cut0\'s own line, never done on the agent\'s word', async () => {
  await project('count2');
  const { v, exportCalls } = await scriptedRun('count2', 'count2', 'Cut into clip 3 at its start.\nThis needs your call: J-cut or hard cut.', [
    exporting('e1', 'count2', 'J-cut', [r('c30', 0, 4), r('c25', 0, 3)]),
    exporting('e2', 'count2', 'hard cut', [r('c30', 0, 4), r('c25', 0, 2)]),
    result('Made two versions.\nA: J-cut\nB: hard cut\nWhy A: the sound leads.\nWhy B: clean.'),
  ]);
  assert.deepEqual(exportCalls.map((x) => x.status), [200, 409]);
  assert.equal(v.status, 'incomplete');
  const end = v.steps.find((x) => x.kind === 'end');
  assert.deepEqual([end.args.reason, end.args.written, end.args.allowed, end.args.refused], ['versions', 1, 1, 1]);
  assert.match(end.line, /1 version written of the 1 the plan allowed; 1 more refused\. To have more, start the run again and set more versions at go/);
  assert.equal(v.reply.line, end.line, 'the reply shown is cut0\'s line, not the agent\'s');
  assert.equal(v.reply.agent_line, 'Made two versions.');
});

test('a run that has three exports refused for a standing no, dry runs included, ends and asks the owner', async () => {
  await project('probing');
  const no = await ruling('probing', { kind: 'rejection', text: 'No. The 25p clip stays at least 2.5 seconds long.' });
  await check('probing', { measure: 'shot.length', min: 2.5, asset: A.c25, precedent: no });
  const tries = [1, 1.5, 2, 2.2].map((len, i) => say(`Try ${len}.`, [[`t${i}`, 'mcp__cut0__export_fcpxml', { project: 'probing', name: `try ${i}`, ranges: [r('c25', 0, len)], ...(i % 2 ? {} : { dry_run: true }) }]]));
  const { v, exportCalls } = await scriptedRun('probing', 'probing', 'Trim clip 2.\nVersions: 1', [...tries, result('Trimmed.')]);
  assert.deepEqual(exportCalls.slice(0, 3).map((x) => x.status), [409, 409, 409]);
  assert.match(exportCalls[2].door.refusal.problems[0].fix, /This run has had 3 exports refused for the owner's standing noes: it ends here and asks the owner\./);
  assert.match(exportCalls[0].door.refusal.problems[0].fix, /After 3 exports refused for the owner's standing noes, dry runs included, the run ends and asks the owner\./);
  assert.equal(exportCalls.length, 3, 'the fourth try never ran');
  assert.equal(v.status, 'incomplete');
  const end = v.steps.find((x) => x.kind === 'end');
  assert.deepEqual([end.args.reason, end.args.rulings], ['standing-noes', [no]]);
  assert.match(end.line, new RegExp(`3 exports refused for the owner's standing noes \\(${no}\\)`));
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
  const cut = (i) => ({ scene: `Part ${Math.floor(i / 2)}`, label: `v${i}`, rationale: 'r', ranges: [r('c30', 0, 1 + i / 30)] });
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
    { scene: 'Walk', label: 'kept', rationale: 'r', ranges: [r('c30', 0, 3), r('late', 0, 1)] },
    { scene: 'Walk', label: 'turned down', rationale: 'r', ranges: [r('c30', 0, 2), r('late', 0, 1)] },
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

test('a clip cut in two at a sequence rate that is not its own is the same version again for a run', async () => {
  await project('mixed2');
  const tok = runToken('mixed2', 3);
  const first = await tool(d, tok, 'export_fcpxml', { project: 'mixed2', name: 'whole', ranges: [r('c25', 0, 2)], rate: '29.97' });
  assert.equal(first.status, 201, first.text);
  const again = await tool(d, tok, 'export_fcpxml', { project: 'mixed2', name: 'in two', ranges: [r('c25', 0, 1), r('c25', 1, 2)], rate: '29.97' });
  assert.deepEqual([again.status, again.json.problems?.[0]?.code], [409, 'same-version'], again.text);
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
    { scene: 'Bed', label: 'kept', rationale: 'r', ranges: [{ asset: tone, in: 4, out: 6 }] },
    { scene: 'Bed', label: 'turned down', rationale: 'r', ranges: [{ asset: tone, in: 1, out: 3 }] },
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
    { scene: 'Glow', label: 'kept', rationale: 'r', ranges: [{ asset: clip, in: 0, out: 1 }] },
    { scene: 'Glow', label: 'turned down', rationale: 'r', ranges: [{ asset: clip, in: 0, out: 2 }] },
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

test('a run\'s export of the same sound a sample off, at another rate, is the same version again; a whole frame off is another', async () => {
  const tone = await soundWork('heard2');
  const tok = runToken('heard2', 3);
  const first = await tool(d, tok, 'export_fcpxml', { project: 'heard2', name: 'bed', ranges: [{ asset: tone, in: 5, out: 7 }], rate: '25' });
  assert.equal(first.status, 201, first.text);
  const again = await tool(d, tok, 'export_fcpxml', { project: 'heard2', name: 'bed again', ranges: [{ asset: tone, in: s48(240001), out: s48(336001) }], rate: '29.97' });
  assert.deepEqual([again.status, again.json.problems?.[0]?.code], [409, 'same-version'], again.text);
  const later = await tool(d, tok, 'export_fcpxml', { project: 'heard2', name: 'bed later', ranges: [{ asset: tone, in: s48(240000 + 1920), out: s48(336000 + 1920) }], rate: '25' });
  assert.equal(later.status, 201, later.text);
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
    { scene: 'End', label: 'one', rationale: 'r', ranges: [r('c30', 0, 2)] }, { scene: 'End', label: 'two', rationale: 'r', ranges: [r('c30', 0, 3)] },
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
  const no = await ruling('lifted', { kind: 'rejection', scene: 'Walk', text: words });
  await check('lifted', { measure: 'shot.length', min: 2.5, asset: A.c25, precedent: no });
  assert.equal((await ownerPost(d, 'allow', { ruling: no, for: 'good' })).status, 201);
  assert.equal((await exportOf('lifted', [r('c25', 0, 1)])).status, 201);
  const relayLane = await mint(d, 'lane-relay-lifted', ['read', 'relay']);
  const again = await tool(d, relayLane, 'relay', { project: 'lifted', precedent: { kind: 'rejection', scene: 'Walk', text: words, words_kind: 'verbatim' } });
  assert.equal(again.status, 422, again.text);
  assert.match(again.json.problems[0].fix, /the owner lifted this for good; only the owner can give it again/);
  assert.equal((await exportOf('lifted', [r('c25', 0, 1.2)])).status, 201, 'the old check stays off');
});

test('a run\'s token is blind outside its project: find, read, /api/read and MCP resources/read see its project alone', async () => {
  await project('seen');
  // Another work with media of its own.
  const otherDir = path.join(dir, 'footage-other');
  await makeMedia(otherDir, ['held.mp4']);
  assert.equal((await tool(d, d.leadToken, 'ingest', { project: 'unseen', folder: otherDir })).status, 200);
  await waitFor(() => d.store.listAssets('unseen').length === 1);
  const away = d.store.listAssets('unseen')[0].id;
  const t = await ruling('unseen', { kind: 'rejection', text: 'No zebra crossings in the opening.' });
  await check('unseen', { measure: 'shot.length', min: 1, precedent: t });
  const prop = await tool(d, d.leadToken, 'propose', { project: 'unseen', claims: [{ subject: { asset: away, in: 0, out: 1 }, predicate: 'mood', value: 'zebra calm' }],
    branches: [{ scene: 'Zebra', label: 'one', rationale: 'r', ranges: [{ asset: away, in: 0, out: 1 }] }],
    decisions: [{ choice: 'zebra.how', question: 'Zebra how?', options: [{ id: 'A', label: 'slow' }, { id: 'B', label: 'fast' }] }] });
  assert.equal(prop.status, 201, prop.text);
  const claim = prop.json.ids[0];
  const branch = prop.json.records.branches[0];
  const decision = prop.json.records.decisions[0];
  const x = await exportOf('unseen', [{ asset: away, in: 0, out: 1 }]);
  assert.equal(x.status, 201, x.text);
  const post = await tool(d, d.leadToken, 'board_post', { project: 'unseen', kind: 'note', title: 'zebra note', body: 'a note in the other work' });
  await waitFor(() => d.store.listObservations({ project: 'unseen' }).length > 0);
  const obs = d.store.listObservations({ project: 'unseen' })[0];
  const uris = [
    'cut0://project/unseen', `cut0://asset/${away}`, `cut0://range/${away}/0-1`, `cut0://claim/${claim}`, `cut0://export/${x.json.id}`,
    `cut0://precedent/${t}`, `cut0://branch/${branch}`, `cut0://decision/${decision}`, 'cut0://checks/unseen', 'cut0://levels/unseen',
    'cut0://story/unseen', 'cut0://precedents/unseen', 'cut0://md/unseen/precedents',
    ...(post.status < 300 && post.json.id ? [`cut0://post/${post.json.id}`] : []),
    ...(obs ? [`cut0://observation/${obs.id}`, `cut0://run/${obs.run}`] : []),
  ];
  const tok = runToken('seen', 1);
  // The same address with an id that does not exist: the answer must not tell the two apart.
  const nosuch = (uri) => uri.replace(/unseen/g, 'nosuch').replace(/a[0-9a-f]{16}/, 'a00000000000000aa').replace(/\/([a-z])\d+$/, '/$1999999');
  // The answer names what was asked, and nothing else in it may differ.
  const same = (text, uri) => text.split(uri).join('<uri>').replaceAll(new RegExp(`\\b${uri.split('/')[3]}\\b`, 'g'), '<id>');
  for (const uri of uris) {
    assert.equal((await tool(d, d.leadToken, 'read', { uri })).status, 200, `the lead reads ${uri}`);
    const viaTool = await tool(d, tok, 'read', { uri });
    assert.equal(viaTool.status, 404, `read ${uri}: ${viaTool.text}`);
    const none = await tool(d, tok, 'read', { uri: nosuch(uri) });
    assert.deepEqual([none.status, same(none.text, nosuch(uri))], [404, same(viaTool.text, uri)], `${uri} and ${nosuch(uri)} answer alike`);
    const viaHttp = await request(`${d.api}/api/read?uri=${encodeURIComponent(uri)}`, { headers: { authorization: `Bearer ${tok}` } });
    assert.equal(viaHttp.status, 404, `/api/read ${uri}: ${viaHttp.text}`);
    const viaMcp = await request(`${d.api}/mcp`, {
      method: 'POST', body: { jsonrpc: '2.0', id: 1, method: 'resources/read', params: { uri, _meta: { 'io.modelcontextprotocol/protocolVersion': '2026-07-28', 'io.modelcontextprotocol/clientCapabilities': {}, 'io.modelcontextprotocol/clientInfo': { name: 't', version: '1' } } } },
      headers: { authorization: `Bearer ${tok}`, accept: 'application/json, text/event-stream', 'mcp-protocol-version': '2026-07-28', 'mcp-method': 'resources/read', 'mcp-name': uri },
    });
    assert.ok(viaMcp.json?.error && !viaMcp.text.includes('zebra'), `resources/read ${uri}: ${viaMcp.text}`);
  }
  // Its own work reads as before; the list of projects is its own.
  assert.equal((await tool(d, tok, 'read', { uri: 'cut0://project/seen' })).status, 200);
  assert.deepEqual((await tool(d, tok, 'read', { uri: 'cut0://projects' })).json.projects.map((p) => p.id), ['seen']);
  // find with no project answers from the run's own work.
  for (const args of [{ text: 'zebra' }, { phrasings: ['zebra crossings'] }]) {
    const lead = await tool(d, d.leadToken, 'find', args);
    assert.ok(lead.json.count > 0, `the lead finds ${JSON.stringify(args)}: ${lead.text}`);
    const mine = await tool(d, tok, 'find', args);
    assert.equal(mine.status, 200, mine.text);
    // The answer names what was asked and nothing more: a word that no film here has is answered alike.
    const none = await tool(d, tok, 'find', JSON.parse(JSON.stringify(args).replace('zebra', 'giraffe')));
    assert.equal(mine.text.replaceAll('zebra', 'giraffe'), none.text, `find ${JSON.stringify(args)}`);
    assert.ok(!mine.text.includes('zebra calm') && !mine.text.includes('No zebra') && !mine.text.includes(t), `find ${JSON.stringify(args)}: ${mine.text}`);
  }
  // Other tools naming the other work's media, by id alone.
  const look = await tool(d, tok, 'frame_lookup', { image: { asset: away, t: 0 } });
  assert.equal(look.status, 404, `frame_lookup of the other work's frame: ${look.text}`);
  for (const of of [{ asset: away, in: 0, out: 1 }, { export: x.json.id, in: 0, out: 1 }, { branch, in: 0, out: 1 }, { decision, option: 'A', in: 0, out: 1 }]) {
    const prev = await tool(d, tok, 'preview', { recipe: 'range', of });
    assert.ok([403, 404].includes(prev.status), `preview of ${JSON.stringify(of)}: ${prev.text}`);
  }
  const brief = await tool(d, tok, 'brief', {});
  assert.ok(!brief.text.includes('zebra'), `brief: ${brief.text}`);
});

test('a plan\'s versions line counts only among the plan\'s own lines, not indented, quoted, fenced or far below', () => {
  assert.equal(versionsOf('Trim clip 1.\nKeep the rest.\nVersions: 2'), 2);
  assert.equal(versionsOf('Trim clip 1.\nVersions: 2\nKeep the rest.'), 2);
  assert.equal(versionsOf('Trim clip 1.\n    Versions: 3'), 1, 'an indented line is code');
  assert.equal(versionsOf('Trim clip 1.\n\tVersions: 3'), 1, 'a tab-indented line is code');
  const long = ['Trim clip 1.', 'Keep the rest.', ...Array.from({ length: 30 }, (_, i) => `Detail ${i}.`), 'Versions: 4'].join('\n');
  assert.equal(versionsOf(long), 1, 'past the plan\'s own lines');
  assert.equal(versionsOf('Trim clip 1.\n> Versions: 3\nVersions: 2'), 2);
});

test('a run ended incomplete by its count still gets a guide for the version it wrote, and its line is cut0\'s sentence alone', async () => {
  await project('count3');
  const { v } = await scriptedRun('count3', 'count3', 'Cut into clip 3 at its start.\nThis needs your call: J-cut or hard cut.', [
    exporting('e1', 'count3', 'J-cut', [r('c30', 0, 4), r('c25', 0, 3)]),
    exporting('e2', 'count3', 'hard cut', [r('c30', 0, 4), r('c25', 0, 2)]),
    result('Made two versions.'),
  ]);
  assert.equal(v.status, 'incomplete');
  const end = v.steps.find((x) => x.kind === 'end');
  assert.match(String(end.args.guide ?? ''), /^g\d+$/, JSON.stringify(end.args));
  assert.equal(end.line, 'Finished incomplete: 1 version written of the 1 the plan allowed; 1 more refused. To have more, start the run again and set more versions at go.');
});

test('a wholly held clip in a turned-down version stays in the comparison without leaking held media details', async () => {
  const f = path.join(dir, 'footage-wholly-held-no');
  await makeMedia(f, ['clip30.mp4', 'clip25.mov', 'late.mp4']);
  assert.equal((await tool(d, d.leadToken, 'ingest', { project: 'wholeheldno', folder: f })).status, 200);
  await waitFor(() => d.store.listAssets('wholeheldno').length === 3);
  const byFile = (name) => d.store.listAssets('wholeheldno').find((a) => d.store.assetPaths(a.id, 'wholeheldno')[0].path.endsWith(name)).id;
  const c30 = byFile('clip30.mp4');
  const c25 = byFile('clip25.mov');
  const late = byFile('late.mp4');
  // Turn down a version [c30 0-2, c25 0-1, late 0-2].
  const p = await tool(d, d.leadToken, 'propose', { project: 'wholeheldno', branches: [
    { scene: 'Cut', label: 'kept', rationale: 'r', ranges: [{ asset: c30, in: 0, out: 2 }] },
    { scene: 'Cut', label: 'turned down', rationale: 'r', ranges: [{ asset: c30, in: 0, out: 2 }, { asset: c25, in: 0, out: 1 }, { asset: late, in: 0, out: 2 }] },
  ] });
  assert.equal(p.status, 201, p.text);
  const [kept, down] = p.json.records.branches;
  const no = await ruling('wholeheldno', { kind: 'rejection', branches: [kept, down], rejected: [{ option: down }], text: 'Not that cut.' });
  // Hold c25 WHOLE: the turned-down version now plays [c30 0-2, 1s gap, late 0-2].
  assert.equal((await ownerPost(d, 'hold', { asset: c25, hold: true })).status, 201);
  // Direct broken() check against that exact laid timeline must still enforce `no`.
  const laidSame = layout([
    { asset: d.store.getAsset(c30), in: '0', out: '2' },
    { asset: d.store.getAsset(c25), in: '0', out: '1', held: true },
    { asset: d.store.getAsset(late), in: '0', out: '2' },
  ], '30');
  assert.deepEqual(d.door.rulings.broken('wholeheldno', laidSame), [{ ruling: no, field: 'ranges' }]);
  // Export through the door using a partial hold on late [1.5, 2.5]? Use a fourth clip or partial hold on c30 [3, 4] to make the 1s gap!
  assert.equal((await ownerPost(d, 'hold', { asset: c30, hold: [[3, 4]] })).status, 201);
  const refused = await tool(d, lane, 'export_fcpxml', {
    project: 'wholeheldno', name: 'repro', rate: '30', dry_run: true,
    ranges: [{ asset: c30, in: 0, out: 2 }, { asset: c30, in: 3, out: 4 }, { asset: late, in: 0, out: 2 }],
  });
  assert.equal(refused.status, 409, refused.text);
  assert.deepEqual(refused.json.problems?.map((y) => [y.code, y.ruling]), [['standing-no', no]]);
  assert.ok(!refused.text.includes(c25), `held asset id leaked in refusal: ${refused.text}`);
  assert.ok(!refused.text.includes('held'), `held word leaked in refusal: ${refused.text}`);
  // Without the 1s gap, [c30 0-2, late 0-2] is a different version (4 s, not 5 s) and passes.
  const ok = await tool(d, lane, 'export_fcpxml', {
    project: 'wholeheldno', name: 'shorter', rate: '30', dry_run: true,
    ranges: [{ asset: c30, in: 0, out: 2 }, { asset: late, in: 0, out: 2 }],
  });
  assert.equal(ok.status, 200, ok.text);
  // Release c25: original unheld ranges are again refused, while the gapped version now differs and passes.
  assert.equal((await ownerPost(d, 'release', { asset: c25 })).status, 201);
  const orig = await tool(d, lane, 'export_fcpxml', {
    project: 'wholeheldno', name: 'orig', rate: '30', dry_run: true,
    ranges: [{ asset: c30, in: 0, out: 2 }, { asset: c25, in: 0, out: 1 }, { asset: late, in: 0, out: 2 }],
  });
  assert.equal(orig.status, 409, orig.text);
  const gappedNow = await tool(d, lane, 'export_fcpxml', {
    project: 'wholeheldno', name: 'gapped-now', rate: '30', dry_run: true,
    ranges: [{ asset: c30, in: 0, out: 2 }, { asset: c30, in: 3, out: 4 }, { asset: late, in: 0, out: 2 }],
  });
  assert.equal(gappedNow.status, 200, gappedNow.text);
});

test('rulings cache stays exact across incremental appends, refused relay rollbacks, owner reversals and checks', async () => {
  await project('cached');
  const p = await tool(d, d.leadToken, 'propose', { project: 'cached', branches: [
    { scene: 'Walk', label: 'v1', rationale: 'r', ranges: [r('c30', 0, 2), r('c25', 0, 2)] },
    { scene: 'Walk', label: 'v2', rationale: 'r', ranges: [r('c25', 0, 2), r('c30', 0, 2)] },
  ] });
  assert.equal(p.status, 201, p.text);
  const [b1, b2] = p.json.records.branches;
  // Relay a standing no on b2, warm cache with broken().
  const rel = await tool(d, d.leadToken, 'relay', { project: 'cached', precedent: { kind: 'rejection', branches: [b1, b2], rejected: [{ option: b2 }], text: 'Not v2.', words_kind: 'verbatim' } });
  assert.equal(rel.status, 201, rel.text);
  const no = rel.json.id;
  assert.equal((await exportOf('cached', [r('c25', 0, 2), r('c30', 0, 2)], 'try1', { dry_run: true })).status, 409);
  // Attempt a relayed reversal (must be refused and rolled back without poisoning the cache).
  const bad = await tool(d, d.leadToken, 'relay', { project: 'cached', precedent: { kind: 'reversal', supersedes: [no], text: 'Actually fine.', words_kind: 'verbatim' } });
  assert.equal(bad.status, 422, bad.text);
  assert.equal((await exportOf('cached', [r('c25', 0, 2), r('c30', 0, 2)], 'try2', { dry_run: true })).status, 409, 'no still holds after rolled-back relay');
  // Relayed unrelated note still succeeds and preserves standing no.
  const note = await tool(d, d.leadToken, 'relay', { project: 'cached', precedent: { kind: 'note', text: 'Keep pacing steady.', words_kind: 'verbatim' } });
  assert.equal(note.status, 201, note.text);
  assert.equal((await exportOf('cached', [r('c25', 0, 2), r('c30', 0, 2)], 'try3', { dry_run: true })).status, 409);
  // Owner reverses the no: cache immediately reflects the reversal.
  await ruling('cached', { kind: 'reversal', supersedes: [no], text: 'Use v2 after all.' });
  assert.equal((await exportOf('cached', [r('c25', 0, 2), r('c30', 0, 2)], 'try4', { dry_run: true })).status, 200);
});
