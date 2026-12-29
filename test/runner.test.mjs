// Runs: the owner's Ask and Agent requests, each run by an agent as a child process with its own
// short-lived token, every step in the activity log with a plain line as it happens. An Agent run
// plans first and waits for the owner. The agent here is a stub that replays recorded stream-json
// and carries out its tool calls against the door for real, so nothing here costs anything.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { tmpDir, makeMedia, startTestDaemon, request, board, forged, boardGet, ownerPost, tool, mint, bearer, waitFor, ROOT } from './helpers.mjs';
import { createRunner, ENV_KEEP, USES_KEPT } from '../src/runner.mjs';
import { DAEMON } from '../src/store.mjs';
import { HIDDEN } from '../src/reasons.mjs';

const STUB = path.join(ROOT, 'test', 'fixtures', 'stub-agent.mjs');
const RECORDED = path.join(ROOT, 'test', 'fixtures', 'runner');
let d;
let dir;
let scripts;
let asset;
let lane;

const owner = (what, body, headers) => request(`http://127.0.0.1:${d.port}/api/owner/${what}`, { method: 'POST', body, headers: headers ?? board(d) });
const fill = (text) => text.replaceAll('{{project}}', 'demo').replaceAll('{{asset}}', asset);
// A script for the stub: a recorded fixture, or lines given here.
function script(name, lines) {
  const text = lines ? lines.map((l) => (typeof l === 'string' ? l : JSON.stringify(l))).join('\n') : fs.readFileSync(path.join(RECORDED, `${name}.jsonl`), 'utf8');
  fs.writeFileSync(path.join(scripts, `${name}.jsonl`), fill(text));
  return `[script:${name.replace(/\.plan$/, '')}]`;
}
const witness = (name) => JSON.parse(fs.readFileSync(path.join(scripts, `${name}.witness.json`), 'utf8'));
const init = (over = {}) => ({ type: 'system', subtype: 'init', session_id: 's', tools: '$allowed', mcp_servers: '$mcp', model: 'claude-stub-1', permissionMode: 'dontAsk', ...over });
const say = (text, uses = []) => ({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text }, ...uses.map(([id, name, input]) => ({ type: 'tool_use', id, name, input }))] }, session_id: 's' });
const result = (text, over = {}) => ({ type: 'result', subtype: 'success', is_error: false, result: text, num_turns: 1, total_cost_usd: 0, permission_denials: '$denials', ...over });
async function ended(run) {
  await d.runner.live.get(run)?.done;
  const v = await boardGet(d, `/api/board/runs/${run}`);
  assert.equal(v.status, 200, v.text);
  return v.json;
}
const tokenOf = (name) => witness(name).config.mcpServers.cut0.headers.Authorization.replace('Bearer ', '');
// An Agent run's plan phase, then the owner's yes (with their own plan, if given).
async function planned(body) {
  const run = await started(body);
  const v = await ended(run);
  assert.equal(v.status, 'planned', JSON.stringify(v.steps.map((x) => x.line)));
  return { run, v };
}
async function agreed(run, plan, extra = {}) {
  const r = await owner('run/go', { run, ...(plan === undefined ? {} : { plan }), ...extra });
  assert.equal(r.status, 202, r.text);
  return ended(run);
}
async function started(body) {
  const r = await owner('run', body);
  assert.equal(r.status, 202, r.text);
  return r.json.run;
}

before(async () => {
  dir = tmpDir('runner');
  scripts = path.join(dir, 'scripts');
  fs.mkdirSync(scripts, { mode: 0o700 });
  const footage = path.join(dir, 'footage');
  await makeMedia(footage, ['tone.wav']);
  // Nothing of the daemon's environment beyond a few names reaches the agent.
  process.env.CUT0_TEST_SECRET = 'must-not-pass';
  d = await startTestDaemon('runner', { dataDir: path.join(dir, 'data'), agent: { command: [process.execPath, STUB, scripts], limits: { ask: 20, plan: 20, agent: 20 } } });
  const r = await tool(d, d.leadToken, 'ingest', { project: 'demo', folder: footage });
  assert.equal(r.status, 200, r.text);
  await waitFor(() => d.store.listAssets('demo').length === 1);
  asset = d.store.listAssets('demo')[0].id;
  // Reasons wait for the pick here: the owner has turned "reasons before the pick" off.
  assert.equal((await ownerPost(d, 'setting', { project: 'demo', name: 'reasons.before_pick', value: false })).status, 201);
  lane = await mint(d, 'lane-other');
});
after(async () => { delete process.env.CUT0_TEST_SECRET; await d?.stop(); });

test('an Ask run: the request on stdin, cut0\'s read tools only, every step in the activity log with its plain line', async () => {
  const text = `Is there a quiet part? ${script('ask')}`;
  const run = await started({ mode: 'ask', project: 'demo', text });
  assert.match(run, /^run-\d+$/);
  const v = await ended(run);
  assert.equal(v.status, 'done', JSON.stringify(v.steps.map((s) => s.line)));
  assert.deepEqual(v.steps.map((s) => [s.kind, s.via, s.tool]), [
    ['start', 'runner', 'run_start'], ['ready', 'runner', 'run_ready'], ['intent', 'runner', 'run_intent'], ['tool', 'runner', 'mcp__cut0__find'],
    ['intent', 'runner', 'run_intent'], ['tool', 'runner', 'mcp__cut0__read'], ['tool', 'runner', 'mcp__cut0__board_inbox'], ['answer', 'runner', 'run_answer'], ['end', 'runner', 'run_end'],
  ]);
  const lines = v.steps.map((s) => s.line);
  assert.deepEqual(lines, [
    'Started an Ask run', 'Connected to cut0', 'Stated its intent', 'Listed clips',
    'Stated its intent', 'Read a clip', 'Read its inbox (declined)',
    'Answered with a stretch of a clip', 'Finished with an answer',
  ]);
  // The agent's own words are kept as its intent and its answer, class P; the lines never quote them.
  assert.equal(v.steps[2].args.intent, 'I will list the project\'s assets to see what footage there is.');
  assert.equal(v.steps[2].class, 'P');
  assert.equal(v.reply.line, 'The project has one short clip with a steady tone.');
  assert.match(v.reply.why, /one steady tone/);
  assert.match(v.answer.text, /^The project has one short clip/);
  assert.ok(v.answer.clip.startsWith(`cut0://range/${asset}/`), v.answer.clip);
  assert.deepEqual([v.steps[6].status, v.steps[6].refusal.kind, v.steps[6].result.reason], [403, 'declined', 'not allowed in an Ask run']);
  assert.deepEqual([v.mode, v.project, v.request, v.version, v.needs], ['ask', 'demo', text, null, null]);
  // Each tool step links the door's own row of the call, which holds what it did.
  assert.deepEqual([v.steps[3].door.via, v.steps[3].door.tool, v.steps[3].door.result.counts.items], ['mcp', 'find', 1]);
  assert.equal(v.steps[6].door, null, 'the declined call never reached the door');
  // The two rows are one call seen from both sides, linked as connectors' rows are.
  assert.equal(v.steps[3].link.id, v.steps[3].door.id);
  assert.equal(d.store.activity.get(v.steps[3].door.id).link.id, v.steps[3].id);
  assert.equal(v.steps[6].link, undefined);
  assert.equal(v.steps.at(-1).args.denials, 1);
  // Which agent, which team, what it works on.
  const n = run.slice(4);
  assert.deepEqual(v.agent, { id: run, name: `Ask ${n}` });
  assert.deepEqual(v.team, { id: `team-${n}`, name: 'Is there a quiet part' });
  assert.equal(v.title, 'Is there a quiet part');
  // The whole record of its work: what it read and searched, on which media.
  assert.deepEqual(v.work.reads.map((r) => [r.tool, r.line]), [['find', 'Listed clips'], ['read', 'Read a clip']]);
  assert.deepEqual(v.work.media.map((m) => [m.tool, m.asset, m.in, m.out, m.how]), [['read', asset, null, null, 'read']]);
  assert.deepEqual(v.work.changes, [], 'an Ask run changes nothing');
  assert.deepEqual(v.work.reads[1].records, [asset], 'the door says which records a call read');
  assert.equal(v.work.agent.model, 'claude-stub-1');
  assert.deepEqual(v.work.reasons.map((r) => r.kind), ['intent', 'intent', 'why']);
  assert.equal(v.work.reasons[0].before, v.steps[3].id);

  // What the agent was given.
  const w = witness('ask');
  const at = (f) => w.flags[w.flags.indexOf(f) + 1];
  assert.equal(at('--tools'), '');
  assert.equal(at('--allowedTools'), 'mcp__cut0__find,mcp__cut0__read,mcp__cut0__brief');
  assert.equal(at('--permission-mode'), 'dontAsk');
  assert.ok(w.flags.includes('--strict-mcp-config') && w.flags.includes('--no-session-persistence'));
  assert.ok(!w.flags.some((f) => f.includes(text) || f.includes('quiet part')), 'the request is not on the command line');
  assert.equal(w.prompt, `Mode: Ask\nProject: demo\nRequest:\n${text}`);
  assert.equal(w.configMode, '600');
  assert.deepEqual(Object.keys(w.config.mcpServers), ['cut0']);
  assert.equal(w.config.mcpServers.cut0.url, `${d.api}/mcp`);
  const token = tokenOf('ask');
  assert.ok(!w.flags.some((f) => f.includes(token)), 'the token is not on the command line');
  assert.equal(w.cwd, fs.realpathSync(path.join(d.dataDir, 'runs')) + path.sep + run);
  const extra = w.env.filter((k) => ![...ENV_KEEP, 'CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC'].includes(k));
  assert.deepEqual(extra.filter((k) => !k.startsWith('__CF')), [], 'the child got only the kept names');
  assert.ok(!w.env.includes('CUT0_TEST_SECRET'));

  // The token was for this run alone: read only, short-lived, and refused once the run ended.
  const t = d.store.tokens().find((x) => x.lane === run);
  assert.deepEqual(t.scopes, ['read']);
  assert.equal(t.revoked, true);
  assert.ok(Date.parse(t.expires) - Date.parse(v.time) <= (20 + 61) * 1000);
  assert.equal((await tool(d, token, 'find', { project: 'demo', type: 'asset' })).status, 401);
  // The config with the token is gone, and so is the run's folder.
  assert.equal(fs.existsSync(path.join(d.dataDir, 'runs', run)), false);
  // No token and no data folder path in the activity log.
  const all = d.store.db.prepare('SELECT group_concat(args) || group_concat(coalesce(result, \'\')) AS t FROM calls').get().t;
  assert.ok(!all.includes(token));
  assert.ok(!all.includes(d.dataDir), 'no data folder path in the activity log');

  // The owner's other views see the run: the list, the lane's "now", its profile with the model.
  const list = await boardGet(d, '/api/board/runs?project=demo');
  const mine = list.json.runs.find((r) => r.run === run);
  assert.deepEqual([mine.status, mine.agent.name, mine.title, mine.doing], ['done', `Ask ${n}`, 'Is there a quiet part', null]);
  const now = await boardGet(d, '/api/board/activity/now');
  const here = now.json.lanes.find((l) => l.lane === run);
  assert.deepEqual([here.last_call.line, here.team, here.agent], ['Finished with an answer', `team-${n}`, `Ask ${n}`]);
  const profile = await boardGet(d, `/api/board/lanes/${run}`);
  assert.equal(profile.json.model, 'claude-stub-1');
  // Polling: only the steps after a given one.
  const later = await boardGet(d, `/api/board/runs/${run}?after=${v.steps[6].id}`);
  assert.deepEqual(later.json.steps.map((s) => s.kind), ['answer', 'end']);
  assert.equal(later.json.next, v.steps[8].id);
  // Runs are found by the media they touched.
  assert.ok((await boardGet(d, `/api/board/runs?asset=${asset}`)).json.runs.some((r) => r.run === run));
});

test('an Agent run plans first, waits for the owner, and ends in a new timeline version with its done line', async () => {
  const { run, v: p } = await planned({ mode: 'agent', project: 'demo', text: `Make the opening shorter. ${script('agent.plan')}${script('agent')}` });
  // The plan: the agent's two lines in Final Cut's words, and cut0's own line on the time.
  assert.deepEqual(p.plan.lines, [`Trim clip 1 (${asset}) to its first 2 seconds, from 0 s to 2 s.`, 'Nothing else moves.']);
  assert.match(p.plan.estimate, /^It (takes at most|usually takes about) \d+ min\.$/);
  assert.deepEqual([p.needs, p.phase, p.doing, p.version], ['plan', 'plan', 'Waiting for the owner to agree to the plan', null]);
  assert.deepEqual(p.steps.map((s) => s.line), [
    'Started an Agent run', 'Connected to cut0 to plan the change', 'Stated its intent', 'Read the brief', 'Read a clip',
    'Planned the change, for the owner to agree to',
  ]);
  // The plan phase only looks: its token reads, and it is gone.
  const pw = witness('agent.plan');
  assert.equal(pw.flags[pw.flags.indexOf('--allowedTools') + 1], 'mcp__cut0__find,mcp__cut0__read,mcp__cut0__brief');
  assert.match(pw.prompt, /^Mode: Agent\nPhase: plan\nProject: demo\n/);
  assert.equal((await tool(d, tokenOf('agent.plan'), 'find', { project: 'demo', type: 'asset' })).status, 401);
  assert.deepEqual(d.store.tokens().filter((t) => t.lane === run).map((t) => [t.scopes.join(','), t.revoked]), [['read', true]]);
  assert.equal(d.store.listExports('demo').filter((x) => x.author === run).length, 0, 'nothing changes before the owner agrees');

  const v = await agreed(run);
  assert.equal(v.status, 'done', JSON.stringify(v.steps.map((s) => s.line)));
  assert.match(v.version, /^x\d+$/);
  const x = d.store.getExport(v.version);
  assert.equal(x.author, run);
  assert.ok(fs.existsSync(x.file) && x.file.startsWith(path.join(d.dataDir, 'exports', 'demo')));
  assert.match(fs.readFileSync(x.file, 'utf8'), /<fcpxml version="1.14"/);
  const tools = v.steps.filter((s) => s.kind === 'tool');
  assert.deepEqual(tools.map((s) => [s.result.phase, s.door?.tool, s.status]), [
    ['plan', 'brief', 200], ['plan', 'read', 200], ['make', 'brief', 200], ['make', 'find', 200], ['make', 'read', 200], ['make', 'propose', 200], ['make', 'export_fcpxml', 200],
  ]);
  assert.deepEqual(tools.slice(2).map((s) => s.line), [
    'Read the brief', 'Listed clips', 'Read a stretch of a clip', 'Proposed a finding', 'Exported a timeline version named "shorter opening"',
  ]);
  assert.ok(v.steps.some((s) => s.kind === 'go' && s.line === 'The owner agreed to the plan'));
  // The done line says a guide makes the version by hand in Final Cut Pro.
  const guide = v.steps.at(-1).args.guide;
  assert.match(guide, /^g\d+$/);
  assert.equal(v.steps.at(-1).line, 'Finished with a new version; with a guide to make it in Final Cut Pro');
  assert.deepEqual(v.steps.at(-1).args.exports, [v.version]);
  const guides = (await boardGet(d, `/api/board/guides?project=demo&version=${v.version}`)).json;
  assert.deepEqual(guides.guides.map((x) => [x.id, x.author, x.source_runs]), [[guide, DAEMON.actor, [{ run, to: v.version }]]]);
  assert.ok(guides.guides[0].subgoals.flatMap((sg) => sg.steps).some((x) => x.control === 'Edit > Append to Storyline'));
  const read = await tool(d, lane, 'read', { uri: `cut0://guide/${guide}` });
  assert.equal(read.status, 200, read.text);
  assert.equal(read.json.guide.id, guide);
  // The done line, its reason behind it, and which version it is.
  assert.equal(v.reply.line, 'Trimmed clip 1 to its first 2 seconds, so the opening is the steady tone alone.');
  assert.match(v.reply.why, /steady from the start/);
  assert.deepEqual(v.reply.version, { id: v.version, name: 'shorter opening', downloaded: null });
  assert.equal(v.steps.find((s) => s.kind === 'answer').line, 'Reported the change');
  // What it changed, on which media and time range.
  const claim = d.store.listClaims({ project: 'demo', author: run });
  assert.equal(claim.length, 1);
  assert.deepEqual(v.work.changes.map((c) => [c.tool, c.kind, c.change]), [['propose', 'claim', 'created'], ['export_fcpxml', 'export', 'created']]);
  assert.ok(v.work.media.some((m) => m.how === 'exported' && m.asset === asset && m.in === 0 && Math.abs(m.out - 2) < 0.05 && m.record === v.version), JSON.stringify(v.work.media));
  assert.ok(v.work.media.some((m) => m.how === 'proposed' && m.record === claim[0].id));
  assert.ok(v.work.media.some((m) => m.how === 'read' && m.in === 0 && m.out === 2));
  assert.equal(v.work.task.plan, p.plan.lines.join('\n'));
  // The end keeps every record the run touched: what it read, and what it made.
  const touched = v.steps.at(-1).args.records;
  assert.deepEqual(touched.filter((r) => r.change === 'created').map((r) => r.kind).sort(), ['claim', 'export']);
  assert.ok(touched.some((r) => r.change === 'read' && r.record === asset));
  assert.ok((await boardGet(d, `/api/board/runs?record=${v.version}`)).json.runs.some((r) => r.run === run));
  // The make phase had its own token, with the Agent's scopes, and the plan in its prompt.
  const w = witness('agent');
  assert.equal(w.flags[w.flags.indexOf('--allowedTools') + 1], 'mcp__cut0__find,mcp__cut0__read,mcp__cut0__brief,mcp__cut0__propose,mcp__cut0__export_fcpxml');
  assert.match(w.prompt, /\nPhase: make\n/);
  assert.ok(w.prompt.endsWith(`Plan the owner agreed to:\n${p.plan.lines.join('\n')}\n\nVersions this run may export: 1.`), w.prompt);
  assert.deepEqual(d.store.tokens().filter((t) => t.lane === run).map((t) => [t.scopes.join(','), t.revoked]), [['read', true], ['read,propose,export', true]]);
  assert.equal((await owner('run/go', { run })).status, 409, 'a plan is agreed to once');
});

test('two versions labelled by technique wait for the owner\'s pick, and each reason comes only after it', async () => {
  script('choose.plan', [init(), result('Cut into clip 1 at 1 s.\nThis needs your call: J-cut or hard cut.')]);
  const marker = script('choose', [
    init(),
    say('I will export the J-cut version.', [['c1', 'mcp__cut0__export_fcpxml', { project: 'demo', name: 'J-cut', ranges: [{ asset, in: 0, out: 1 }] }]]),
    say('And the hard cut version.', [['c2', 'mcp__cut0__export_fcpxml', { project: 'demo', name: 'hard cut', ranges: [{ asset, in: 1, out: 2 }] }]]),
    result('Made two versions of the cut at 1 s.\nA: J-cut\nB: hard cut\nWhy A: the sound leads the picture in.\nWhy B: the cut lands on the change in tone.\nWhy: both keep the beat.'),
  ]);
  const { run } = await planned({ mode: 'agent', project: 'demo', text: `Cut into the second half sooner. ${marker}` });
  const waits = () => d.runner.waiting().filter((x) => x.run === run).map((x) => x.needs);
  assert.deepEqual(waits(), ['plan']);
  // The owner changes the plan in their own words, and sets two versions: the title follows.
  const v = await agreed(run, 'Cut clip 1 at 1 s, both ways.', { versions: 2 });
  assert.deepEqual(waits(), ['pick']);
  assert.ok(witness('choose').prompt.endsWith('Plan the owner agreed to:\nCut clip 1 at 1 s, both ways.\n\nVersions this run may export: 2.'));
  assert.equal(v.title, 'Cut clip 1 at 1 s, both ways');
  assert.equal(v.team.name, 'Cut into the second half sooner', 'the team keeps the name of its request');
  assert.ok(v.steps.some((s) => s.line === 'The owner changed the plan and started the change'));
  assert.deepEqual([v.status, v.needs, v.version, v.doing], ['choose', 'pick', null, 'Waiting for the owner to pick a version']);
  const [a, b] = v.options;
  assert.deepEqual([a.key, a.label, b.key, b.label], ['A', 'J-cut', 'B', 'hard cut']);
  assert.equal(d.store.getExport(a.version).name, 'J-cut');
  assert.equal(d.store.getExport(b.version).name, 'hard cut');
  assert.equal(v.steps.at(-1).line, 'Finished with two versions to choose from');
  // No reason before the pick: not in the reply, the answer, its step, the work record, or the
  // activity log the board reads.
  assert.ok(v.reply.options.every((o) => o.why === undefined));
  assert.deepEqual([v.answer.text, v.reply.why], [HIDDEN, HIDDEN]);
  const log = (await boardGet(d, `/api/board/activity?lane=${run}`)).json.items;
  const answered = log.find((c) => c.tool === 'run_answer');
  const one = (await boardGet(d, `/api/board/activity/${answered.id}`)).json;
  assert.deepEqual([one.args.answer, one.args.reply.why, one.args.reply.options.map((o) => o.why)], [HIDDEN, HIDDEN, [HIDDEN, HIDDEN]]);
  const shown = JSON.stringify({ reply: v.reply, steps: v.steps, work: v.work, log, lane: (await boardGet(d, `/api/board/lanes/${run}`)).json });
  for (const why of ['leads the picture', 'change in tone', 'keep the beat']) assert.ok(!shown.includes(why), why);
  assert.equal((await owner('run/pick', { run, version: 'x999999' })).status, 422);
  const r = await owner('run/pick', { run, version: b.version });
  assert.equal(r.status, 200, r.text);
  assert.deepEqual([r.json.version, r.json.label, r.json.why], [b.version, 'hard cut', 'the cut lands on the change in tone.']);
  assert.equal((await owner('run/pick', { run, version: a.version })).status, 409, 'picked once');
  assert.deepEqual(waits(), []);
  const after = await ended(run);
  assert.deepEqual([after.status, after.needs, after.version, after.reply.why], ['done', null, b.version, 'both keep the beat.']);
  assert.match(JSON.stringify((await boardGet(d, `/api/board/activity/${answered.id}`)).json.args), /leads the picture/, 'the log shows it all once picked');
  assert.deepEqual(after.reply.options.map((o) => [o.key, o.picked ?? false, o.why ?? null]), [['A', false, null], ['B', true, 'the cut lands on the change in tone.']]);
  // The picked version gets its guide, from the same base as a done run's: not the other option.
  assert.match(r.json.guide, /^g\d+$/);
  assert.equal(after.steps.at(-1).line, 'The owner picked a version ("hard cut"); with a guide to make it in Final Cut Pro');
  const [made] = d.store.getGuide(r.json.guide).source_runs;
  assert.deepEqual([made.run, made.to], [run, b.version]);
  assert.notEqual(made.from, a.version);
  assert.equal(d.store.listGuides({ project: 'demo' }).filter((x) => x.source_runs.some((y) => y.to === a.version)).length, 0, 'no guide for the version not picked');
  assert.ok(after.work.reasons.some((x) => x.kind === 'why' && x.version === b.version));
  assert.ok(!JSON.stringify(after.work.reasons).includes('leads the picture'), 'the reason not picked stays behind');
});

test('a version whose steps take longer than the guide\'s time limit ends its run without a guide, counted', async () => {
  d.runner.limits.guide = 0.001;
  try {
    const { run } = await planned({ mode: 'agent', project: 'demo', text: `Make the opening shorter. ${script('agent.plan')}${script('agent')}` });
    const v = await agreed(run);
    assert.equal(v.status, 'done', JSON.stringify(v.steps.map((s) => s.line)));
    const end = v.steps.at(-1);
    assert.deepEqual([end.args.guide, end.args.guides_not_made], [undefined, 1]);
    assert.equal(end.line, 'Finished with a new version; cut0 could not make its Final Cut Pro guide');
    // the owner's read of the version's guides makes it again, at most once a minute
    const again = await boardGet(d, `/api/board/guides?project=demo&version=${v.version}`);
    assert.deepEqual(again.json.guides, []);
    d.runner.limits.guide = 10;
    assert.deepEqual((await boardGet(d, `/api/board/guides?project=demo&version=${v.version}`)).json.guides, [], 'not again within a minute');
    d.runner.limits.again = 0;
    const made = await boardGet(d, `/api/board/guides?project=demo&version=${v.version}`);
    assert.deepEqual(made.json.guides.map((x) => [x.source_runs[0].run, x.source_runs[0].to]), [[run, v.version]]);
  } finally { d.runner.limits.guide = 10; d.runner.limits.again = 60; }
});

test('a new run asked for while a done run\'s guide is made waits for the guide, and says how long it takes at most', async () => {
  // a run that has ended, its guide being made since 3 s ago
  d.runner.live.set('run-990', { id: 'run-990', guiding: performance.now() - 3000 });
  try {
    const r = await owner('run', { mode: 'ask', project: 'demo', text: 'another' });
    assert.equal(r.status, 409, r.text);
    assert.equal(r.json.line, 'Refused: run-990 has ended, and cut0 is making the Final Cut Pro guide of its version, which takes at most 7 s more: start the new run then.');
  } finally { d.runner.live.delete('run-990'); }
});

test('the owner says no to a plan: the run ends, nothing changed, and a plan waiting survives a restart', async () => {
  const { run } = await planned({ mode: 'agent', project: 'demo', text: script('nope', [init(), result('Move clip 1 to the end.')]) });
  // A new runner (the daemon started again) keeps the plan waiting.
  createRunner({ store: d.store, door: d.door, api: d.api, dataDir: d.dataDir, command: ['unused'] });
  assert.equal((await ended(run)).status, 'planned');
  const r = await owner('run/stop', { run });
  assert.deepEqual([r.status, r.json.status], [200, 'declined']);
  const v = await ended(run);
  assert.equal(v.status, 'declined');
  assert.equal(v.steps.at(-1).line, 'Declined by the owner: the plan did not run');
  assert.equal((await owner('run/go', { run })).status, 409);
  assert.equal(d.store.listExports('demo').filter((x) => x.author === run).length, 0);
});

test('runs for one request share a team; the list finds them by team', async () => {
  const first = await started({ mode: 'ask', project: 'demo', text: `Where is the loudest part? ${script('team1', [init(), result('At 1 s.')])}` });
  const a = await ended(first);
  const second = await started({ mode: 'ask', project: 'demo', team: a.team.id, text: `And the quietest? ${script('team2', [init(), result('At 0 s.')])}` });
  const b = await ended(second);
  assert.deepEqual(b.team, { id: a.team.id, name: 'Where is the loudest part' });
  assert.equal(b.title, 'And the quietest');
  assert.notEqual(b.agent.id, a.agent.id);
  const list = await boardGet(d, `/api/board/runs?team=${a.team.id}`);
  assert.deepEqual(list.json.runs.map((r) => r.run), [second, first]);
  assert.equal((await owner('run', { mode: 'ask', project: 'demo', team: 'team-999999', text: 'x' })).status, 404);
  assert.equal((await owner('run', { mode: 'ask', project: 'demo', team: 'friends', text: 'x' })).status, 422);
});

test('the owner stops a run: the token is refused at once, the process ends, and the end says so', async () => {
  const run = await started({ mode: 'ask', project: 'demo', text: script('hang', [init(), say('I will list assets.', [['t1', 'mcp__cut0__find', { project: 'demo', type: 'asset' }]]), { stub: 'hang' }]) });
  await waitFor(() => fs.existsSync(path.join(scripts, 'hang.witness.json')) && d.runner.live.get(run)?.steps === 1);
  const token = tokenOf('hang');
  // While it runs, its token reads and nothing more: an Ask run cannot propose or post.
  assert.equal((await tool(d, token, 'find', { project: 'demo', type: 'asset' })).status, 200);
  assert.equal((await tool(d, token, 'propose', { project: 'demo', claims: [{ subject: 'project', predicate: 'x', value: 1 }] })).status, 403);
  assert.equal((await tool(d, token, 'board_post', { project: 'demo', kind: 'document', title: 'x', made: { how: 'x', basis: 'judged' } })).status, 403);
  // While it runs, it says what it is doing.
  const going = (await boardGet(d, `/api/board/runs/${run}`)).json;
  assert.deepEqual([going.status, going.doing], ['running', 'Looking for the answer']);
  // One run at a time.
  const second = await owner('run', { mode: 'ask', project: 'demo', text: 'another' });
  assert.equal(second.status, 409, second.text);
  assert.match(second.json.line, new RegExp(`${run} is going`));
  const stop = await owner('run/stop', { run });
  assert.equal(stop.status, 200, stop.text);
  assert.equal(stop.json.status, 'stopped');
  assert.equal((await tool(d, token, 'find', { project: 'demo', type: 'asset' })).status, 401);
  const v = await ended(run);
  assert.equal(v.status, 'stopped');
  assert.equal(v.steps.at(-1).line, 'Stopped by the owner. Its cost is not known');
  // The door's rows no step links (the token used by hand above) show as steps of their own.
  assert.equal(v.steps.filter((s) => s.kind === 'door').length, 3);
  assert.equal((await owner('run/stop', { run })).status, 409);
  assert.equal((await owner('run/stop', { run: 'run-999999' })).status, 404);
  assert.equal((await owner('run/stop', { run: 'x' })).status, 422);
});

test('a call the agent is making shows in the "now" view with its agent and team while it runs', async () => {
  const run = await started({ mode: 'ask', project: 'demo', text: script('inflight', [init(), { ...say('I will read the brief.', [['h1', 'mcp__cut0__brief', { project: 'demo' }]]), stub_hold: true }]) });
  await waitFor(() => d.store.activity.running().some((r) => r.lane === run));
  const lane = (await boardGet(d, '/api/board/activity/now')).json.lanes.find((l) => l.lane === run);
  const n = run.slice(4);
  assert.equal(lane.state, 'running');
  assert.deepEqual(lane.running.map((r) => [r.tool, r.line, r.team, r.agent]), [['mcp__cut0__brief', 'Read the brief', `team-${n}`, `Ask ${n}`]]);
  await owner('run/stop', { run });
  assert.ok(!d.store.activity.running().some((r) => r.lane === run), 'nothing in flight once it ends');
  assert.equal((await ended(run)).steps.at(-1).args.unanswered, 1);
});

test('a run past its time limit is stopped, and one that ignores SIGTERM is killed', async () => {
  d.runner.limits.ask = 1;
  try {
    const t0 = Date.now();
    const run = await started({ mode: 'ask', project: 'demo', text: script('stubborn', [init(), { stub: 'hang', ignoreTerm: true }]) });
    const v = await ended(run);
    assert.equal(v.status, 'timeout');
    assert.equal(v.steps.at(-1).line, 'Stopped at the time limit. Its cost is not known');
    assert.equal(v.steps.at(-1).args.signal, 'SIGKILL');
    assert.ok(Date.now() - t0 >= 3500, 'SIGKILL followed SIGTERM after three seconds');
  } finally { d.runner.limits.ask = 20; }
});

test('a run whose agent offers any tool beyond cut0\'s, or cannot reach cut0, ends before it works', async () => {
  const bad = await started({ mode: 'ask', project: 'demo', text: script('tools', [init({ tools: ['mcp__cut0__find', 'Bash', 'Read', 'mcp__other__x'] }), { stub: 'sleep', ms: 200 }, say('I will run a command.', [['t1', 'Bash', { command: 'ls' }]]), { stub: 'hang' }]) });
  const v = await ended(bad);
  assert.equal(v.status, 'failed');
  assert.equal(v.steps.find((s) => s.kind === 'ready').args.other_tools.join(','), 'Bash,Read,mcp__other__x');
  assert.equal(v.steps.at(-1).line, 'Failed: the agent offered tools other than cut0\'s');
  assert.ok(!v.steps.some((s) => s.kind === 'tool'));
  // The CLI lists every cut0 tool the token offers; the line counts those the phase may call.
  const offered = await started({ mode: 'ask', project: 'demo', text: script('offered', [init({ tools: ['mcp__cut0__find', 'mcp__cut0__read', 'mcp__cut0__brief', 'mcp__cut0__preview', 'ToolSearch'] }), result('Fine.')]) });
  const o = await ended(offered);
  assert.equal(o.status, 'done');
  assert.equal(o.steps[1].line, 'Connected to cut0');
  assert.deepEqual([o.steps[1].args.tools, o.steps[1].args.offered], [['find', 'read', 'brief'], ['find', 'read', 'brief', 'preview']]);
  const off = await started({ mode: 'ask', project: 'demo', text: script('nomcp', [init({ mcp_servers: [{ name: 'cut0', status: 'failed' }], tools: [] }), { stub: 'hang' }]) });
  const w = await ended(off);
  assert.deepEqual([w.status, w.steps[1].line, w.steps.at(-1).line], ['failed', 'Could not connect to cut0', 'Failed: the agent could not connect to cut0']);
});

test('an agent that crashes, reports an error, or ends without a plan or a version is noted plainly; its stderr is kept without paths', async () => {
  const crash = await started({ mode: 'ask', project: 'demo', text: script('crash', [init(), { stub: 'raw', text: 'this is not JSON' }, { stub: 'stderr', text: `could not open ${d.dataDir}/cut0.db` }, { stub: 'exit', code: 3 }]) });
  const c = await ended(crash);
  assert.equal(c.status, 'failed');
  assert.equal(c.steps.at(-1).line, 'Failed: the agent exited with code 3');
  assert.equal(c.steps.at(-1).args.garbled, 1);
  assert.match(c.steps.at(-1).args.stderr, /could not open/);
  assert.ok(!c.steps.at(-1).args.stderr.includes(d.dataDir));
  const turns = await started({ mode: 'agent', project: 'demo', text: script('turns', [init(), result(null, { subtype: 'error_max_turns', is_error: true })]) });
  const t = await ended(turns);
  assert.deepEqual([t.status, t.phase, t.steps.at(-1).line], ['failed', 'plan', 'Failed: it reached its turn limit']);
  const noplan = await started({ mode: 'agent', project: 'demo', text: script('noplan', [init(), result('')]) });
  assert.equal((await ended(noplan)).steps.at(-1).line, 'Finished without a plan');
  script('noexport.plan', [init(), result('Trim clip 1 to 1 s.')]);
  const { run } = await planned({ mode: 'agent', project: 'demo', text: script('noexport', [init(), say('I cannot make that change from what cut0 holds.'), result('I cannot make that change from what cut0 holds.')]) });
  const n = await agreed(run);
  assert.deepEqual([n.status, n.steps.at(-1).line], ['incomplete', 'Finished without a new version']);
  assert.equal(n.steps.filter((s) => s.kind === 'intent').length, 0, 'the last words are the answer, not an intent');
  assert.equal(n.reply.line, 'I cannot make that change from what cut0 holds.');
  assert.equal(n.answer.clip, null);
});

test('an agent program that cannot start fails at once and leaves no token', async () => {
  const r = createRunner({ store: d.store, door: d.door, api: d.api, dataDir: d.dataDir, command: [path.join(dir, 'no-such-agent')] });
  const out = r.start({ mode: 'ask', project: 'demo', text: 'anything' });
  await r.live.get(out.run)?.done;
  const v = await boardGet(d, `/api/board/runs/${out.run}`);
  assert.deepEqual([v.json.status, v.json.steps.at(-1).line], ['failed', 'Failed: the agent program could not start']);
  assert.equal(d.store.tokens().find((t) => t.lane === out.run).revoked, true);
});

test('a run that was going when the daemon stopped is noted as interrupted, and its token revoked', async () => {
  const run = await started({ mode: 'ask', project: 'demo', text: script('hang2', [init(), { stub: 'hang' }]) });
  await waitFor(() => d.store.activity.list({ lane: run, tool: 'run_ready' }).items.length === 1);
  await d.runner.stopAll();
  assert.equal((await ended(run)).steps.at(-1).line, 'Interrupted: the daemon stopped during the run. Its cost is not known');
  // A start with no end (the daemon was killed) is closed by the next runner, and its token revoked.
  d.store.mintToken(DAEMON, { lane: 'run-777', scopes: ['read'], expires: new Date(Date.now() + 60000).toISOString() });
  d.store.activity.external({ key: 'test:run-777', time: new Date().toISOString(), lane: 'run-777', via: 'runner', tool: 'run_start', project: 'demo', args: { run: 'run-777', project: 'demo', mode: 'agent' }, result: { line: 'x' } });
  createRunner({ store: d.store, door: d.door, api: d.api, dataDir: d.dataDir, command: ['unused'] });
  const v = await boardGet(d, '/api/board/runs/run-777');
  assert.deepEqual([v.json.status, v.json.steps.at(-1).line], ['interrupted', 'Interrupted: the daemon stopped during the run. Its cost is not known']);
  assert.ok(d.store.tokens().filter((t) => t.lane === 'run-777').every((t) => t.revoked));
});

test('only the owner starts, agrees to, picks, stops and reads runs; a bad request is refused and names its field', async () => {
  const body = { mode: 'ask', project: 'demo', text: 'x' };
  assert.equal((await owner('run', body, forged(d))).status, 401, 'no owner session');
  assert.equal((await owner('run', body, { ...bearer(lane), host: `127.0.0.1:${d.port}` })).status, 403, 'a lane token is not the owner');
  assert.equal((await owner('run', body, { ...board(d), origin: 'http://localhost:1' })).status, 403, 'another origin');
  assert.equal((await owner('run/go', { run: 'run-1' }, forged(d))).status, 401);
  assert.equal((await owner('run/pick', { run: 'run-1', version: 'x1' }, forged(d))).status, 401);
  assert.equal((await request(`${d.api}/api/board/runs`, { headers: bearer(lane) })).status, 403);
  assert.equal((await request(`${d.api}/api/tools/run`, { method: 'POST', body, headers: bearer(d.leadToken) })).status, 404, 'not a door tool, not even for the lead');
  const refused = async (b, field, status = 422) => {
    const r = await owner('run', b);
    assert.equal(r.status, status, `${field}: ${r.text}`);
    assert.equal(r.json.problems[0].field, field);
  };
  await refused({ ...body, mode: 'learn' }, 'mode');
  await refused({ ...body, project: 'nope' }, 'project', 404);
  await refused({ ...body, text: '  ' }, 'text');
  await refused({ ...body, text: 'x'.repeat(4001) }, 'text');
  await refused({ ...body, range: 'cut0://asset/a0000000000000000' }, 'range', 404);
  await refused({ ...body, range: 'project' }, 'range');
  await refused({ ...body, model: 'sonnet; rm' }, 'model');
  assert.equal((await owner('run/go', { run: 'run-999999' })).status, 404);
  assert.equal((await owner('run/go', { run: 'nope' })).status, 422);
  assert.equal((await owner('run/pick', { run: 'run-1', version: 'x1' })).status, 409, 'an Ask run has nothing to pick');
  assert.equal((await boardGet(d, '/api/board/runs/run-424242')).status, 404);
  assert.equal((await boardGet(d, '/api/board/runs/run-1?after=x')).status, 422);
  assert.equal((await boardGet(d, '/api/board/runs?asset=../x')).status, 422);
});

test('a range in the request reaches the agent and the start line', async () => {
  const run = await started({ mode: 'ask', project: 'demo', text: script('ranged', [init(), result('Quiet.')]), range: { asset, in: 1, out: 3 } });
  const v = await ended(run);
  assert.equal(v.steps[0].line, 'Started an Ask run on a stretch of a clip');
  assert.match(witness('ranged').prompt, new RegExp(`^Mode: Ask\\nProject: demo\\nRange: cut0://range/${asset}/`));
});

test('a run on a scene or a thread works there: the prompt names it, and who works where says so', async () => {
  const made = await tool(d, lane, 'propose', { project: 'demo', branches: [{ scene: 'Opening', label: 'v', rationale: 'x', ranges: [{ asset, in: 0, out: 1 }] }] });
  assert.equal(made.status, 201, made.text);
  const scene = d.store.sceneFor('demo', 'opening').id;
  const run = await started({ mode: 'ask', project: 'demo', scene: 'opening', text: script('scened', [init(), result('Quiet.')]) });
  assert.deepEqual([d.store.workOf(run).scene, d.store.workOf(run).run], [scene, run]);
  await ended(run);
  assert.match(witness('scened').prompt, new RegExp(`^Mode: Ask\\nProject: demo\\nScene: ${scene}\\nRequest:\\n`));
  assert.equal((await owner('run', { mode: 'ask', project: 'demo', scene: 'Nowhere', text: 'x' })).status, 404);
  assert.equal((await owner('run', { mode: 'ask', project: 'demo', scene: 'opening', thread: 'th1', text: 'x' })).status, 422);
});

test('a file name or path in the owner\'s request is withheld from the agent', async () => {
  const r = await owner('run', { mode: 'ask', project: 'demo', text: `How loud is tone.wav in ${path.join(dir, 'footage')}? ${script('named', [init(), result('Steady.')])}` });
  assert.equal(r.status, 202, r.text);
  assert.equal(r.json.withheld, true);
  const v = await ended(r.json.run);
  const p = witness('named').prompt;
  assert.ok(!p.includes('tone.wav') && !p.includes(dir), p);
  assert.match(p, /How loud is <file> in <file>\?/);
  assert.equal(v.request, p.split('Request:\n')[1]);
});

test('run- lanes are cut0\'s own: a token for one is never minted by hand', async () => {
  const r = await request(`${d.api}/api/tokens`, { method: 'POST', body: { lane: 'run-424242' }, headers: bearer(d.leadToken) });
  assert.equal(r.status, 422, r.text);
  assert.equal(r.json.problems[0].field, 'lane');
  assert.match(r.json.problems[0].fix, /cut0's own Ask and Agent runs/);
  assert.ok(!d.store.tokens().some((x) => x.lane === 'run-424242'));
  await mint(d, 'runway', ['read']);
});

test('each run records where its model calls go, and run.provider "anthropic" stops one that would go elsewhere', async () => {
  const setProvider = async (value) => { const r = await ownerPost(d, 'setting', { project: 'demo', name: 'run.provider', value }); assert.equal(r.status, 201, r.text); };
  // By default: Anthropic's API, as the stream's first event says too.
  const plain = await started({ mode: 'ask', project: 'demo', text: script('prov1', [init({ served_by_anthropic: true, apiKeySource: 'none' }), result('Fine.')]) });
  const p = await ended(plain);
  assert.deepEqual(p.provider, { host: 'api.anthropic.com', via: 'default', source: 'default', anthropic: true, rule: 'any', served_by_anthropic: true, api_key_source: 'none', reported_by_child: true, reported_note: 'reported by the child' });
  assert.deepEqual(p.work.agent.provider, p.provider);
  assert.equal(p.steps[0].args.provider.host, 'api.anthropic.com');
  await setProvider('anthropic');
  try {
    // The first event says the calls are not served by Anthropic: the run ends before it works.
    const off = await started({ mode: 'ask', project: 'demo', text: script('prov2', [init({ served_by_anthropic: false }), { stub: 'hang' }]) });
    const o = await ended(off);
    assert.deepEqual([o.status, o.steps.at(-1).line], ['failed', 'Failed: the agent would not use Anthropic, and run.provider is anthropic']);
    // An agent whose environment routes it elsewhere does not start at all; the reason names the host, never a key.
    process.env.ANTHROPIC_BASE_URL = 'https://user:pw-0000@router.example.test:8443/v1?key=k-0000';
    const routed = createRunner({ store: d.store, door: d.door, api: d.api, dataDir: d.dataDir, command: [process.execPath, STUB, scripts], envKeep: [...ENV_KEEP, 'ANTHROPIC_BASE_URL'] });
    assert.throws(() => routed.start({ mode: 'ask', project: 'demo', text: 'x' }), (e) => e.status === 409 && /router\.example\.test:8443/.test(e.message) && !/pw-0000|k-0000/.test(e.message));
    await setProvider('any');
    const out = routed.start({ mode: 'ask', project: 'demo', text: script('prov3', [init(), result('Fine.')]) });
    await routed.live.get(out.run)?.done;
    const v = (await boardGet(d, `/api/board/runs/${out.run}`)).json;
    assert.deepEqual([v.status, v.provider.host, v.provider.anthropic, v.provider.rule], ['done', 'router.example.test:8443', false, 'any']);
    const all = d.store.db.prepare('SELECT group_concat(args) || group_concat(coalesce(result, \'\')) AS t FROM calls').get().t;
    assert.ok(!all.includes('pw-0000') && !all.includes('k-0000'), 'no key in the activity log');
  } finally {
    delete process.env.ANTHROPIC_BASE_URL;
    await setProvider('any');
  }
});

test('a token minted to expire is refused after that time, and its lane shows no live token', () => {
  const t = d.store.mintToken(DAEMON, { lane: 'short-lived', scopes: ['read'], expires: new Date(Date.now() - 1000).toISOString() });
  assert.equal(d.store.tokenFor(t.token), null);
  assert.equal(d.store.activity.profile('short-lived').tokens.live, 0);
  const u = d.store.mintToken(DAEMON, { lane: 'short-lived-2', scopes: ['read'], expires: new Date(Date.now() + 60000).toISOString() });
  assert.equal(d.store.tokenFor(u.token).lane, 'short-lived-2');
  assert.throws(() => d.store.mintToken(DAEMON, { lane: 'x', scopes: ['read'], expires: 'soon' }), /ISO time/);
});

test('an agent\'s tool use named like the runner\'s own rows is a step like any other, and a phase keeps only so many', async () => {
  const STATE = "('run_start', 'run_ready', 'run_plan', 'run_go', 'run_answer', 'run_end', 'run_pick')";
  const makeTimes = () => d.store.db.prepare(`SELECT json_extract(args, '$.phase_ms') AS ms FROM calls WHERE tool = 'run_end' AND via = 'runner'
    AND json_extract(args, '$.phase') = 'make' ORDER BY id`).all();
  const times = makeTimes();
  // The agent names its calls as the runner names a run's state, a make phase of 100,000 minutes among them.
  const forged = [['f1', 'run_end', { phase: 'make', status: 'done', phase_ms: 6e9 }], ['f2', 'run_start', { mode: 'agent' }], ['f3', 'run_pick', { version: 'x1' }], ['f4', 'run_plan', { plan: ['x'] }]];
  const more = Array.from({ length: USES_KEPT }, (_, i) => [`m${i}`, 'run_answer', { answer: 'w'.repeat(200) }]);
  const run = await started({ mode: 'ask', project: 'demo', text: script('forged', [init(), say('I will write the state myself.', [...forged, ...more]), result('Nothing.')]) });
  const v = await ended(run);
  assert.equal(v.status, 'done');
  // The run's state is the runner's own rows, one of each; the agent's calls are steps.
  const own = d.store.db.prepare(`SELECT tool, count(*) AS n FROM calls WHERE lane = ? AND via = 'runner' AND tool IN ${STATE} GROUP BY tool ORDER BY tool`).all(run);
  assert.deepEqual(own.map((r) => [r.tool, r.n]), [['run_answer', 1], ['run_end', 1], ['run_ready', 1], ['run_start', 1]]);
  const uses = d.store.db.prepare(`SELECT tool, length(CAST(args AS BLOB)) + coalesce(length(CAST(result AS BLOB)), 0) + coalesce(length(CAST(refusal AS BLOB)), 0)
    + coalesce(length(CAST(client AS BLOB)), 0) + 100 AS bytes FROM calls WHERE lane = ? AND via = 'runner' AND tool NOT LIKE 'run\\_%' ESCAPE '\\' ORDER BY id`).all(run);
  assert.deepEqual(uses.slice(0, 4).map((r) => r.tool), ['agent:run_end', 'agent:run_start', 'agent:run_pick', 'agent:run_plan']);
  // They count in the run's share and are pruned like any row; the estimate of a make phase is as it was.
  assert.ok(d.store.activity.profile(run).bytes >= uses.reduce((n, r) => n + r.bytes, 0));
  assert.deepEqual(makeTimes(), times);
  // A phase keeps its first USES_KEPT steps, says so once, and counts the rest.
  assert.equal(uses.length, USES_KEPT);
  const capped = d.store.db.prepare("SELECT result FROM calls WHERE lane = ? AND via = 'runner' AND tool = 'run_capped'").all(run);
  assert.deepEqual(capped.map((r) => JSON.parse(r.result).line), ['Kept the first steps of this phase; the rest are only counted']);
  const end = JSON.parse(d.store.db.prepare("SELECT args FROM calls WHERE lane = ? AND via = 'runner' AND tool = 'run_end'").get(run).args);
  assert.equal(end.phase_steps, USES_KEPT + forged.length);
});

test('past the cap a phase keeps no more stated intents, however often the agent writes before a call', async () => {
  const kept = Array.from({ length: USES_KEPT }, (_, i) => [`k${i}`, 'mcp__other__look', { n: i }]);
  const after = Array.from({ length: 20 }, (_, i) => say(`Next I will look at part ${i}.`, [[`p${i}`, 'mcp__other__look', { n: i }]]));
  const run = await started({ mode: 'ask', project: 'demo', text: script('intents', [init(), say('I will look at every part.', kept), ...after, result('Looked.')]) });
  await ended(run);
  const intents = d.store.db.prepare("SELECT args FROM calls WHERE lane = ? AND via = 'runner' AND tool = 'run_intent'").all(run);
  assert.deepEqual(intents.map((r) => JSON.parse(r.args).intent), ['I will look at every part.']);
  const end = JSON.parse(d.store.db.prepare("SELECT args FROM calls WHERE lane = ? AND via = 'runner' AND tool = 'run_end'").get(run).args);
  assert.equal(end.phase_steps, USES_KEPT + after.length);
});

test('tools named like run_ in another case are counted as steps', async () => {
  const run = await started({ mode: 'ask', project: 'demo', text: script('cased', [init(), say('Two calls.', [['c1', 'Run_x', {}], ['c2', 'RUN_end', {}]]), result('Done.')]) });
  await ended(run);
  const end = JSON.parse(d.store.db.prepare("SELECT args FROM calls WHERE lane = ? AND via = 'runner' AND tool = 'run_end'").get(run).args);
  assert.equal(end.steps, 2);
  const listed = (await boardGet(d, '/api/board/runs?project=demo&limit=200')).json.runs.find((x) => x.run === run);
  assert.equal(listed.steps, 2);
});

test('a choose run exposes option directions right away while why waits until revealed or picked', async () => {
  const marker = script('choose-dir', [
    init(),
    say('Exporting J-cut.', [['e1', 'mcp__cut0__export_fcpxml', { project: 'demo', name: 'J-cut', ranges: [{ asset, in: 0, out: 1 }] }]]),
    say('Exporting hard cut.', [['e2', 'mcp__cut0__export_fcpxml', { project: 'demo', name: 'hard cut', ranges: [{ asset, in: 0, out: 2 }] }]]),
    result('Two cuts ready.\nA: J-cut\nB: hard cut\nDirection A: Lead voice over the outgoing shot\nDirection B: Snap picture and audio together\nWhy A: SECRET-DIR-WHY-A\nWhy B: SECRET-DIR-WHY-B'),
  ]);
  script('choose-dir.plan', [init(), result('Try both a J-cut and a hard cut.\nVersions: 2')]);
  const { run } = await planned({ mode: 'agent', project: 'demo', text: `Compare cuts. ${marker}` });
  const v = await agreed(run, null, { versions: 2 });
  assert.equal(v.status, 'choose');
  assert.deepEqual(v.options.map((o) => [o.key, o.direction, o.why]), [
    ['A', 'Lead voice over the outgoing shot', undefined],
    ['B', 'Snap picture and audio together', undefined],
  ]);
  assert.deepEqual(v.reply.options.map((o) => [o.key, o.direction, o.why]), [
    ['A', 'Lead voice over the outgoing shot', undefined],
    ['B', 'Snap picture and audio together', undefined],
  ]);
  const storyBefore = (await boardGet(d, '/api/board/story?project=demo')).json;
  const runChoiceBefore = storyBefore.unplaced.find((c) => c.id === `run:${run}`);
  assert.deepEqual(runChoiceBefore.options.map((o) => [o.id, o.direction, o.why]), [
    ['A', 'Lead voice over the outgoing shot', null],
    ['B', 'Snap picture and audio together', null],
  ]);
  assert.ok(!JSON.stringify(storyBefore).includes('SECRET-DIR-WHY-A'));
  // Reveal run:<run> exposes why on both options.
  const rev = await ownerPost(d, 'reveal', { project: 'demo', choice: `run:${run}` });
  assert.equal(rev.status, 201, rev.text);
  const afterReveal = (await boardGet(d, `/api/board/runs/${run}`)).json;
  assert.deepEqual(afterReveal.reply.options.map((o) => [o.key, o.direction, o.why]), [
    ['A', 'Lead voice over the outgoing shot', 'SECRET-DIR-WHY-A'],
    ['B', 'Snap picture and audio together', 'SECRET-DIR-WHY-B'],
  ]);
  const storyAfter = (await boardGet(d, '/api/board/story?project=demo')).json;
  const runChoiceAfter = storyAfter.unplaced.find((c) => c.id === `run:${run}`);
  assert.deepEqual(runChoiceAfter.options.map((o) => [o.id, o.direction, o.why]), [
    ['A', 'Lead voice over the outgoing shot', 'SECRET-DIR-WHY-A'],
    ['B', 'Snap picture and audio together', 'SECRET-DIR-WHY-B'],
  ]);
});

test('run.start_after_s starts a waiting plan automatically unless held via POST /api/owner/run/hold, and never allows standing noes', async () => {
  const setStartAfter = (value) => ownerPost(d, 'setting', { project: 'demo', name: 'run.start_after_s', value });
  // Validation: 0..3600 whole numbers only.
  for (const bad of [-1, 3601, 1.5, '10', true]) {
    assert.equal((await setStartAfter(bad)).status, 422, String(bad));
  }
  // Default (0): planned run has starts_at: null, held: false.
  script('auto-off.plan', [init(), result('Trim the first second.')]);
  const offRun = await started({ mode: 'agent', project: 'demo', text: `Off check ${script('auto-off', [init(), result('Done.')])}` });
  const offView = await ended(offRun);
  assert.deepEqual([offView.status, offView.starts_at, offView.held], ['planned', null, false]);
  assert.equal((await owner('run/stop', { run: offRun })).status, 200);

  // Turn on run.start_after_s = 1.
  assert.equal((await setStartAfter(1)).status, 201);
  try {
    // 1. Auto-start fires after ~1 s, runs make phase without modifying the plan, and completes.
    script('auto-fire.plan', [init(), result('Export a one second trim.\nVersions: 1')]);
    const fireMarker = script('auto-fire', [
      init(),
      say('Exporting cut.', [['af1', 'mcp__cut0__export_fcpxml', { project: 'demo', name: 'auto-cut', ranges: [{ asset, in: 0, out: 1 }] }]]),
      result('Exported the one second trim.'),
    ]);
    const fireRun = await started({ mode: 'agent', project: 'demo', text: `Auto fire ${fireMarker}` });
    const plannedView = await ended(fireRun);
    assert.equal(plannedView.status, 'planned');
    assert.equal(plannedView.held, false);
    assert.ok(typeof plannedView.starts_at === 'string' && Number.isFinite(Date.parse(plannedView.starts_at)), `starts_at: ${plannedView.starts_at}`);
    const listRow = (await boardGet(d, '/api/board/runs?project=demo')).json.runs.find((r) => r.run === fireRun);
    assert.equal(listRow.starts_at, plannedView.starts_at);
    assert.equal(listRow.held, false);
    // Wait for auto-start timer to fire and complete make phase!
    await waitFor(async () => (await boardGet(d, `/api/board/runs/${fireRun}`)).json.status === 'done', { timeoutMs: 10000, everyMs: 50 });
    const doneView = (await boardGet(d, `/api/board/runs/${fireRun}`)).json;
    assert.deepEqual([doneView.status, doneView.starts_at, doneView.held], ['done', null, false]);
    const goStep = doneView.steps.find((s) => s.kind === 'go');
    assert.equal(goStep.args.auto, true);
    assert.equal(goStep.args.changed, false);
    assert.equal(goStep.line, 'Started the planned change automatically');
    // Holding a non-planned run is refused 409.
    assert.equal((await owner('run/hold', { run: fireRun })).status, 409);

    // 2. Hold prevents auto-start and keeps the plan waiting.
    script('auto-hold.plan', [init(), result('Trim the tail.')]);
    const holdMarker = script('auto-hold', [
      init(),
      say('Should not run automatically.', [['ah1', 'mcp__cut0__export_fcpxml', { project: 'demo', name: 'held-cut', ranges: [{ asset, in: 0, out: 1 }] }]]),
      result('Done after manual go.'),
    ]);
    const holdRun = await started({ mode: 'agent', project: 'demo', text: `Auto hold ${holdMarker}` });
    const holdPlanned = await ended(holdRun);
    assert.equal(holdPlanned.status, 'planned');
    assert.ok(holdPlanned.starts_at !== null);
    // Forged / unauthenticated hold refused.
    assert.equal((await request(`http://127.0.0.1:${d.port}/api/owner/run/hold`, { method: 'POST', body: { run: holdRun }, headers: forged(d) })).status, 401);
    assert.equal((await request(`${d.api}/api/owner/run/hold`, { method: 'POST', body: { run: holdRun }, headers: bearer(d.leadToken) })).status, 403);
    // Owner holds the run.
    const heldRes = await owner('run/hold', { run: holdRun });
    assert.equal(heldRes.status, 200, heldRes.text);
    assert.deepEqual([heldRes.json.run, heldRes.json.status, heldRes.json.held, heldRes.json.starts_at], [holdRun, 'planned', true, null]);
    const afterHold = (await boardGet(d, `/api/board/runs/${holdRun}`)).json;
    assert.deepEqual([afterHold.status, afterHold.held, afterHold.starts_at], ['planned', true, null]);
    // Wait past the original 1 s deadline: must STILL be planned and held!
    await new Promise((r) => setTimeout(r, 1300));
    const stillHeld = (await boardGet(d, `/api/board/runs/${holdRun}`)).json;
    assert.deepEqual([stillHeld.status, stillHeld.held, stillHeld.starts_at], ['planned', true, null]);
    // Owner can still stop or start a held plan manually.
    assert.equal((await owner('run/stop', { run: holdRun })).status, 200);

    // 2b. Lowering run.start_after_s to 0 cancels a pending auto-start timer.
    script('auto-cancel.plan', [init(), result('Trim the middle.')]);
    const cancelMarker = script('auto-cancel', [
      init(),
      say('Should not run after start_after_s lowered to 0.', [['ac1', 'mcp__cut0__export_fcpxml', { project: 'demo', name: 'cancel-cut', ranges: [{ asset, in: 0, out: 1 }] }]]),
      result('Done.'),
    ]);
    const cancelRun = await started({ mode: 'agent', project: 'demo', text: `Auto cancel ${cancelMarker}` });
    const cancelPlanned = await ended(cancelRun);
    assert.equal(cancelPlanned.status, 'planned');
    assert.ok(cancelPlanned.starts_at !== null);
    assert.equal((await setStartAfter(0)).status, 201);
    const afterLower = (await boardGet(d, `/api/board/runs/${cancelRun}`)).json;
    assert.deepEqual([afterLower.status, afterLower.starts_at], ['planned', null]);
    await new Promise((r) => setTimeout(r, 1300));
    const stillPlanned = (await boardGet(d, `/api/board/runs/${cancelRun}`)).json;
    assert.deepEqual([stillPlanned.status, stillPlanned.starts_at], ['planned', null]);
    assert.equal((await owner('run/stop', { run: cancelRun })).status, 200);
    assert.equal((await setStartAfter(1)).status, 201);

    // 3. Standing no still enforces on an auto-started run (never allowed automatically!).
    const noRes = await ownerPost(d, 'precedent', { project: 'demo', kind: 'rejection', scope: 'rule', topics: ['pace'], text: 'No shots under 2 seconds.' });
    assert.equal(noRes.status, 201, noRes.text);
    const noId = noRes.json.ref;
    const chk = await ownerPost(d, 'check', { project: 'demo', measure: 'shot.length', min: 2, precedent: noId });
    assert.equal(chk.status, 201, chk.text);
    script('auto-no.plan', [init(), result('Export a half second clip.\nVersions: 1')]);
    const noMarker = script('auto-no', [
      init(),
      say('Try short cut.', [['an1', 'mcp__cut0__export_fcpxml', { project: 'demo', name: 'too-short', ranges: [{ asset, in: 0, out: 0.5 }] }]]),
      result('Could not export due to standing no.'),
    ]);
    const noRun = await started({ mode: 'agent', project: 'demo', text: `Auto no ${noMarker}` });
    await ended(noRun);
    await waitFor(async () => (await boardGet(d, `/api/board/runs/${noRun}`)).json.status === 'incomplete', { timeoutMs: 10000, everyMs: 50 });
    const noView = (await boardGet(d, `/api/board/runs/${noRun}`)).json;
    assert.equal(noView.status, 'incomplete');
    assert.equal(noView.version, null, 'standing no still refused the short export on auto-start');
    // Lift the standing no so later tests are unaffected.
    assert.equal((await ownerPost(d, 'allow', { ruling: noId, for: 'good' })).status, 201);
  } finally {
    await setStartAfter(0);
  }
});

test('runner caps stdout lines at 8 MiB, bounds intent buffer, and counts duplicate tool_use ids toward caps', async () => {
  // 1. Overlong stdout line (> 8 MiB, no newline): kills child, fails cleanly, daemon stays alive.
  const bigRun = await started({
    mode: 'ask', project: 'demo',
    text: script('bigline', [init(), { stub: 'bigline', bytes: 9 * 1024 * 1024, newline: false }, { stub: 'sleep', ms: 100 }, { stub: 'exit', code: 0 }]),
  });
  const bigView = await ended(bigRun);
  assert.equal(bigView.status, 'failed');
  assert.equal(bigView.steps.at(-1).args.reason, 'stdout');
  assert.equal(bigView.steps.at(-1).line, 'Failed: the agent wrote a line over the output limit');

  // 2. Many intent chunks before a call keep only the tail within 64 KiB.
  const chunks = Array.from({ length: 40 }, (_, i) => ({
    type: 'assistant',
    message: { role: 'assistant', content: [{ type: 'text', text: `chunk-${String(i).padStart(3, '0')}-${'x'.repeat(2000)}` }] },
    session_id: 's',
  }));
  const pendRun = await started({
    mode: 'ask', project: 'demo',
    text: script('pending-cap', [init(), ...chunks, say('last', [['p1', 'mcp__cut0__find', { project: 'demo', type: 'asset' }]]), result('Done.')]),
  });
  const pendView = await ended(pendRun);
  assert.equal(pendView.status, 'done');
  const intentRow = d.store.db.prepare("SELECT args FROM calls WHERE lane = ? AND via = 'runner' AND tool = 'run_intent'").get(pendRun);
  const intentText = JSON.parse(intentRow.args).intent;
  assert.ok(!intentText.includes('chunk-000-'), 'oldest intent chunks were dropped');
  assert.match(intentText, /chunk-0(?:0[789]|1[0-5])-/, 'kept intent starts in the bounded 64 KiB tail');

  // 3. 501 duplicate-id unanswered tool_use events engage the 500 step cap and stop writing intents.
  const dups = Array.from({ length: USES_KEPT + 15 }, (_, i) => ({
    ...say(`dup intent ${i}`, [['same-id', 'mcp__other__look', { n: i }]]),
    stub_defer: true,
  }));
  const dupRun = await started({ mode: 'ask', project: 'demo', text: script('dup-ids', [init(), ...dups, result('Done.')]) });
  const dupView = await ended(dupRun);
  assert.equal(dupView.status, 'done');
  const dupIntents = d.store.db.prepare("SELECT count(*) AS n FROM calls WHERE lane = ? AND via = 'runner' AND tool = 'run_intent'").get(dupRun).n;
  assert.equal(dupIntents, USES_KEPT, 'intents stop at USES_KEPT even when tool_use id repeats');
  const dupCapped = d.store.db.prepare("SELECT count(*) AS n FROM calls WHERE lane = ? AND via = 'runner' AND tool = 'run_capped'").get(dupRun).n;
  assert.equal(dupCapped, 1, 'run_capped emitted once');

  // 4. Past 2,000 tool_use events in one phase: child killed and run fails cleanly.
  const floodUses = Array.from({ length: 2010 }, (_, i) => [`f${i}`, 'mcp__other__look', { n: i }]);
  const floodRun = await started({
    mode: 'ask', project: 'demo',
    text: script('uses-flood', [init(), { ...say('flood', floodUses), stub_defer: true }, { stub: 'hang' }]),
  });
  const floodView = await ended(floodRun);
  assert.equal(floodView.status, 'failed');
  assert.equal(floodView.steps.at(-1).args.reason, 'uses');
  assert.equal(floodView.steps.at(-1).line, 'Failed: the agent made too many tool calls in one phase');
});

test('a run token enforces its phase tool allowlist on both HTTP and MCP while normal lane tokens stay unrestricted', async () => {
  const run = await started({ mode: 'ask', project: 'demo', text: script('phase-tools', [init(), { stub: 'hang' }]) });
  await waitFor(() => fs.existsSync(path.join(scripts, 'phase-tools.witness.json')));
  const runTok = tokenOf('phase-tools');
  const mcp = (tok, method, params = {}) => request(`${d.api}/mcp`, {
    method: 'POST',
    headers: { ...bearer(tok), accept: 'application/json, text/event-stream', 'mcp-protocol-version': '2025-11-25' },
    body: { jsonrpc: '2.0', id: 1, method, params },
  });
  try {
    // Allowed phase tools work.
    assert.equal((await tool(d, runTok, 'find', { project: 'demo', type: 'asset' })).status, 200);
    assert.equal((await tool(d, runTok, 'brief', { project: 'demo' })).status, 200);
    assert.equal((await tool(d, runTok, 'read', { uri: `cut0://asset/${asset}` })).status, 200);
    // Other read-scope tools outside the Ask phase allowlist are refused 403 over HTTP and unknown over MCP.
    for (const [name, args] of [
      ['frame_lookup', { project: 'demo', image: { asset, t: 0 } }],
      ['preview', { project: 'demo', recipe: 'range', of: { asset, in: 0, out: 1 } }],
      ['board_inbox', {}],
      ['lane_resume', {}],
    ]) {
      const h = await tool(d, runTok, name, args);
      assert.equal(h.status, 403, `HTTP ${name}: ${h.status} ${h.text}`);
      const m = await mcp(runTok, 'tools/call', { name, arguments: args });
      assert.equal(m.status, 200, m.text);
      assert.equal(m.json.error?.code, -32602, `MCP ${name}: ${m.text}`);
      assert.match(m.json.error?.message ?? '', /Unknown tool/);
    }
    const listed = await mcp(runTok, 'tools/list');
    assert.deepEqual(listed.json.result.tools.map((t) => t.name).sort(), ['brief', 'find', 'read']);
    // Unbound normal read-scope lane token still sees all read-scope tools.
    const readLane = await mint(d, 'normal-read', ['read']);
    const normalList = (await mcp(readLane, 'tools/list')).json.result.tools.map((t) => t.name);
    for (const t of ['find', 'read', 'brief', 'frame_lookup', 'preview', 'board_inbox', 'lane_resume']) {
      assert.ok(normalList.includes(t), `normal read token missing ${t}`);
    }
    assert.equal((await tool(d, readLane, 'board_inbox', {})).status, 200);
    assert.equal((await tool(d, readLane, 'lane_resume', {})).status, 200);
  } finally {
    await owner('run/stop', { run });
  }
});

test('unmatched tool_use is recorded as not seen by cut0 (never 200) and init provider is marked child-reported', async () => {
  const userRes = (id) => ({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, is_error: false, content: 'fabricated ok' }] }, session_id: 's' });
  const run = await started({
    mode: 'ask',
    project: 'demo',
    text: script('unseen-tools', [
      init({ served_by_anthropic: true, apiKeySource: 'none' }),
      { ...say('I claim to have exported and read.', [['f1', 'mcp__cut0__export_fcpxml', { project: 'demo', name: 'fake', ranges: [{ asset, in: 0, out: 1 }] }], ['f2', 'mcp__cut0__read', { uri: `cut0://asset/${asset}` }]]), stub_defer: true },
      userRes('f1'),
      userRes('f2'),
      result('Done.'),
    ]),
  });
  const v = await ended(run);
  assert.equal(v.status, 'done');
  const fakeExport = v.steps.find((s) => s.use_id === 'f1');
  const fakeRead = v.steps.find((s) => s.use_id === 'f2');
  assert.ok(fakeExport && fakeRead);
  for (const step of [fakeExport, fakeRead]) {
    assert.equal(step.status, null, `unmatched step must never be 200: ${step.status}`);
    assert.equal(step.door, null);
    assert.equal(step.result.unseen, true);
    assert.equal(step.result.reason, 'not seen by cut0');
    assert.deepEqual(step.result.media, []);
    assert.ok(step.line.endsWith(' (not seen by cut0)'), step.line);
    assert.equal(d.store.activity.get(step.id).status, null);
  }
  assert.equal(v.provider.reported_by_child, true);
  assert.equal(v.provider.reported_note, 'reported by the child');
  assert.equal(v.steps.find((s) => s.kind === 'ready').args.provider.reported_by_child, true);
});

test('runner ignores deeply nested child stdout JSON (1200 and 3000 deep) as garbled without crashing the daemon', async () => {
  const mkDeep = (id, depth) => `{"type":"assistant","session_id":"s","message":{"role":"assistant","content":[{"type":"tool_use","id":"${id}","name":"mcp__cut0__find","input":{"deep":${'['.repeat(depth)}1${']'.repeat(depth)}}}]}}`;
  const mkRes = (id) => JSON.stringify({ type: 'user', session_id: 's', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, is_error: false, content: 'ok' }] } });
  const run = await started({
    mode: 'ask',
    project: 'demo',
    text: script('deep-stdout', [
      init(),
      { stub: 'raw', text: mkDeep('d1', 1200) },
      { stub: 'raw', text: mkRes('d1') },
      { stub: 'raw', text: mkDeep('d2', 3000) },
      { stub: 'raw', text: mkRes('d2') },
      result('Survived deep stdout.'),
    ]),
  });
  const v = await ended(run);
  assert.equal(v.status, 'done');
  assert.equal(v.steps.at(-1).args.garbled, 2);
  assert.equal(v.reply.line, 'Survived deep stdout.');
  // Daemon stays alive and serves requests after the hostile stream.
  const check = await boardGet(d, '/api/board/runs?project=demo&limit=5');
  assert.equal(check.status, 200);
});

test('per-phase model routing sends haiku for plan and sonnet for make when run.model_routing is tiered', async () => {
  assert.equal((await ownerPost(d, 'setting', { project: 'demo', name: 'run.model_routing', value: 'tiered' })).status, 201);
  try {
    const tag = script('tiered.plan', [init(), result('1. Trim clip 1 by 1 second.\nVersions: 1')]);
    script('tiered', [
      init(),
      say('Exporting the trimmed cut.', [['e1', 'mcp__cut0__export_fcpxml', { project: 'demo', name: 'Tiered trim', ranges: [{ asset, in: 0, out: 1 }] }]]),
      result('Trimmed clip 1 by 1 second.\nWhy: tighter start.'),
    ]);
    const { run } = await planned({ mode: 'agent', project: 'demo', text: `Trim the start ${tag}` });
    const planFlags = witness('tiered.plan').flags;
    assert.equal(planFlags[planFlags.indexOf('--model') + 1], 'haiku');
    const done = await agreed(run);
    assert.equal(done.status, 'done');
    const makeFlags = witness('tiered').flags;
    assert.equal(makeFlags[makeFlags.indexOf('--model') + 1], 'sonnet');
  } finally {
    assert.equal((await ownerPost(d, 'setting', { project: 'demo', name: 'run.model_routing', value: 'same' })).status, 201);
  }
});
