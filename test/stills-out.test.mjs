// The stills of clips that leave this Mac (vlm.mjs, stills-sent.mjs, this-mac.mjs). The providers are
// made up: one server on a port of this Mac stands for Anthropic's API, for what a stand-in `claude`
// program is given, and for the program of this Mac that describes clips; a second stands for an
// address it sends on to. Every picture that reaches either is looked at: a clip, and a stretch of
// one, that must not go is magenta and all else is green, so a magenta picture that arrives anywhere
// is one that left when it must not have. The stand-in is named, as cut0's agent
// program is; what is called `claude` on the PATH here is a trap that says it was started, and no key is set.
// Both servers answer under a path made for this run alone, so a program of another test that still calls
// a port it had is not counted.
import test, { before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import crypto from 'node:crypto';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { openStore } from '../src/store.mjs';
import { analyseAssetVlm, callAnthropicVision, callLocalQwenVlm } from '../src/vlm.mjs';
import { CLOUD_MODEL, STILLS_A_CLIP, STILLS_CALL_MAX_USD, STILLS_CAP_USD, stillsSent, stillsSpentUsd } from '../src/stills-sent.mjs';
import { addressHere, isThisMac, postHere } from '../src/this-mac.mjs';
import { REFUSED_MS, keepRefusal, refusalOf, standingOf } from '../src/who-serves.mjs';
import { analyzersOfProject, parseAnalyzersQuery } from '../src/footage-analysis.mjs';
import { startTestDaemon, tmpDir, tool, boardGet, board, ownerPost, request, waitFor } from './helpers.mjs';

const MARKED = 'a00000000000000aa';
const GREEN = 'a00000000000000bb';
const LONG = 'a00000000000000cc';
const HALF = 'a00000000000000dd';
const OWNER = Object.freeze({ owner: true, seen: () => true, speechSeen: () => true, shown: () => true });
const ANSWER = JSON.stringify({ segments: [{ from_s: 0, to_s: 6, shot_description: 'A made-up green field', action: 'none', framing: 'wide', camera_motion: 'locked' }] });
const W = { got: [], api: [], local: 'answers', was: {}, path: `/${crypto.randomBytes(9).toString('hex')}` };

// The mean colour of a picture: magenta is what must not leave.
const colourOf = (b64) => [...execFileSync(W.ffmpeg, ['-v', 'error', '-i', 'pipe:0', '-vf', 'scale=1:1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', 'pipe:1'], { input: Buffer.from(b64, 'base64') })];
const isMarked = ([r, g, b]) => r > 150 && g < 100 && b > 150;
function picturesIn(x, out = []) {
  if (typeof x === 'string') { const m = /^data:image\/jpeg;base64,(.+)$/s.exec(x); if (m) out.push(m[1]); }
  else if (x?.type === 'image') out.push(x.source.data);
  else if (x && typeof x === 'object') for (const v of Object.values(x)) picturesIn(v, out);
  return out;
}
const read = (req) => new Promise((r) => { const c = []; req.on('data', (d) => c.push(d)); req.on('end', () => r(JSON.parse(Buffer.concat(c).toString('utf8') || 'null'))); });
// The first free port from 4900 up, or from where it is told to look.
async function listen(handler, from = 4900) {
  for (let port = from; port < from + 100; port++) {
    const s = http.createServer(handler);
    const ok = await new Promise((r) => { s.once('error', () => r(false)); s.listen(port, '127.0.0.1', () => r(true)); });
    if (ok) return { port, url: `http://127.0.0.1:${port}${W.path}`, close: () => new Promise((r) => { s.closeAllConnections(); s.close(r); }) };
  }
  throw new Error(`no free port from ${from} up`);
}
async function answerAs(req, res, where) {
  if (!req.url.startsWith(`${W.path}/`)) { res.writeHead(404); res.end(); return undefined; }
  const body = await read(req);
  W.got.push({ where, url: req.url, pictures: picturesIn(body).map(colourOf), text: JSON.stringify(body).replace(/[A-Za-z0-9+/=]{200,}/g, '') });
  const json = (status, v, headers = {}) => { res.writeHead(status, { 'content-type': 'application/json', ...headers }); res.end(JSON.stringify(v)); };
  if (req.url.endsWith('/claude')) return json(200, {});
  if (req.url.endsWith('/v1/chat/completions')) {
    if (W.local === 'sends on') return json(307, {}, { location: `${W.second.url}/v1/chat/completions` });
    return json(200, { choices: [{ message: { content: ANSWER } }] });
  }
  const how = W.api.shift() ?? 'answers';
  if (how === 'cut') return res.destroy();
  if (how === 'sends on') return json(307, {}, { location: `${W.second.url}/v1/messages` });
  if (typeof how === 'number') return json(how, { error: { message: `made-up error ${how}` } });
  return json(200, { model: body.model, stop_reason: 'end_turn', content: [{ type: 'text', text: how === 'not json' ? 'I cannot say.' : ANSWER }], ...(how === 'no usage' ? {} : { usage: { input_tokens: 4000, output_tokens: 400 } }) });
}

// A stand-in for Claude Code: it passes each thing it is told to the first server, then says what its
// mode says. Only what a user says is a turn, and only a turn has a cost. Its mode is part of the program,
// so one in another mode is another version of it.
const CLAUDE = (port, mode) => `
import fs from 'node:fs';
import http from 'node:http';
import readline from 'node:readline';
const mode = ${JSON.stringify(mode)};
const tell = (line) => new Promise((ok) => { const r = http.request({ host: '127.0.0.1', port: ${port}, path: '${W.path}/claude', method: 'POST' }, (s) => { s.resume(); s.on('end', ok); }); r.end(line); });
const say = (o) => process.stdout.write(JSON.stringify(o) + '\\n');
fs.appendFileSync(new URL('./started', import.meta.url), JSON.stringify(process.argv.slice(2)) + '\\n');
const settings = { withheld: mode === 'withheld', effective: { env: mode === 'sent on by its settings' ? { ANTHROPIC_BASE_URL: '${W.second.url}' } : {} }, sources: [], applied: mode === 'moved' ? { apiProvider: 'vertex' } : {} };
if (mode === 'withheld') delete settings.effective;
for await (const line of readline.createInterface({ input: process.stdin })) {
  await tell(line);
  const asked = JSON.parse(line);
  if (asked.type === 'control_request') {
    if (mode === 'says nothing') continue;
    const late = new URL('./late', import.meta.url);
    if (mode === 'late once' && !fs.existsSync(late)) { fs.writeFileSync(late, ''); continue; }
    if (mode === 'waits') while (!fs.existsSync(new URL('./go', import.meta.url))) await new Promise((r) => setTimeout(r, 20));
    const of = { initialize: { commands: [], models: [], account: mode === 'does not say who' ? {} : { apiProvider: mode === 'other' ? 'bedrock' : 'firstParty' } }, get_settings: settings }[asked.request.subtype];
    say({ type: 'control_response', response: mode === 'too old' || !of ? { subtype: 'error', request_id: asked.request_id, error: 'Unsupported control request subtype' } : { subtype: 'success', request_id: asked.request_id, response: of } });
    continue;
  }
  say({ type: 'system', subtype: 'init', model: process.argv[process.argv.indexOf('--model') + 1], served_by_anthropic: mode !== 'other later' });
  if (mode === 'at its limit') { say({ type: 'result', is_error: true, result: 'weekly limit reached', total_cost_usd: 0 }); process.exit(1); }
  if (mode === 'dies') { process.stderr.write('made-up crash on port 42901'); process.exit(3); }
  if (mode === 'fails and says its cost') { say({ type: 'result', is_error: true, result: 'a made-up refusal', total_cost_usd: 0.031 }); process.exit(1); }
  if (mode === 'cut off') say({ type: 'result', is_error: false, stop_reason: 'max_tokens', result: ${JSON.stringify(ANSWER.slice(0, -12))}, total_cost_usd: 0.09 });
  if (mode === 'declines') say({ type: 'result', is_error: true, stop_reason: 'refusal', result: 'a made-up refusal', total_cost_usd: 0.004 });
  say({ type: 'result', is_error: false, stop_reason: 'end_turn', result: ${JSON.stringify(ANSWER)}, total_cost_usd: 0.022, usage: { input_tokens: 3000, output_tokens: 300 } });
}
`;
const claude = (mode) => fs.writeFileSync(path.join(W.bin, 'claude.mjs'), CLAUDE(W.first.port, mode));
const started = () => { try { return fs.readFileSync(path.join(W.bin, 'started'), 'utf8').trim().split('\n').map((l) => JSON.parse(l)); } catch { return []; } };
const arrived = () => W.got.flatMap((g) => g.pictures);
const turns = () => W.got.filter((g) => JSON.parse(g.text).type === 'user');

before(async () => {
  const dir = W.dir = tmpDir('stills-out');
  for (const k of ['PATH', 'ANTHROPIC_API_KEY']) W.was[k] = process.env[k];
  delete process.env.ANTHROPIC_API_KEY;
  // Only what is needed is on the PATH: the stand-in, ffmpeg, and the system's own folders.
  W.bin = path.join(dir, 'bin');
  fs.mkdirSync(W.bin);
  for (const name of ['ffmpeg', 'ffprobe']) fs.symlinkSync(fs.realpathSync(execFileSync('/usr/bin/which', [name], { encoding: 'utf8' }).trim()), path.join(W.bin, name));
  W.ffmpeg = path.join(W.bin, 'ffmpeg');
  process.env.PATH = `${W.bin}:/usr/bin:/bin`;
  W.first = await listen((req, res) => answerAs(req, res, 'first'));
  W.second = await listen((req, res) => answerAs(req, res, 'second'));
  W.agent = [process.execPath, path.join(W.bin, 'claude.mjs')];
  fs.writeFileSync(path.join(W.bin, 'claude'), `#!/bin/sh\necho started >> "${path.join(dir, 'trap')}"\nexit 1\n`, { mode: 0o755 });
  const solid = (colour, s) => ['-f', 'lavfi', '-i', `color=c=${colour}:size=640x360:rate=24:duration=${s}`];
  const film = (name, ...args) => { const f = path.join(dir, name); execFileSync(W.ffmpeg, ['-nostdin', '-v', 'error', '-y', ...args, '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', f]); return f; };
  W.clips = {
    [MARKED]: { file: film('marked.mp4', ...solid('magenta', 6)), s: 6 },
    [GREEN]: { file: film('green.mp4', ...solid('green', 6)), s: 6 },
    [LONG]: { file: film('long.mp4', ...solid('green', 40)), s: 40 },
    [HALF]: { file: film('half.mp4', ...solid('magenta', 4), ...solid('green', 4), '-filter_complex', '[0][1]concat=n=2:v=1'), s: 8 },
  };
});
after(async () => {
  const trapped = fs.existsSync(path.join(W.dir, 'trap'));
  for (const [k, v] of Object.entries(W.was)) if (v === undefined) delete process.env[k]; else process.env[k] = v;
  await Promise.all([W.first.close(), W.second.close()]);
  fs.rmSync(W.dir, { recursive: true, force: true });
  assert.equal(trapped, false, 'nothing was started by the name claude');
});
beforeEach(() => {
  W.got.length = 0;
  W.api.length = 0;
  W.local = 'answers';
  claude('answers');
  for (const f of ['started', 'go']) fs.rmSync(path.join(W.bin, f), { force: true });
});

function addClips(store, project) {
  const ext = { actor: 'cut0.probe', type: 'extractor', tool: 'ffprobe', version: 'test' };
  store.createProject({ actor: 'lead', type: 'agent' }, { id: project, title: 'A made-up ferry film' });
  for (const [id, c] of Object.entries(W.clips)) store.recordAsset(ext, project, { id, path: c.file, type: 'video', probe: { duration: c.s, width: 640, height: 360, rate: '24/1' } });
}
// A film of its own on a store of its own, what the owner set in it, and one clip asked for.
let films = 0;
async function film(fn, settings = { 'vlm.cloud': true }) {
  const dir = path.join(W.dir, `film-${++films}`);
  fs.mkdirSync(dir);
  const store = openStore(path.join(dir, 'cut0.db'));
  try {
    addClips(store, 'ferry');
    const act = (...ops) => store.ownerFinish(store.ownerBegin(ops));
    const set = (name, value) => act({ op: 'setting', project: 'ferry', name, value });
    for (const [k, v] of Object.entries(settings)) set(k, v);
    const ask = (asset, opts = {}) => analyseAssetVlm({ store, project: 'ferry', assetId: asset, file: W.clips[asset].file, backend: 'cloud', workDir: dir, force: true, waitMs: 1, agent: { command: W.agent }, ...opts });
    await fn({ store, act, set, ask, sent: () => stillsSent(store, 'ferry'), dir });
    assert.equal(store.verifyChain().ok, true);
    assert.deepEqual(store.rebuildViews().changed, []);
  } finally { store.close(); }
}
const overApi = (opts) => callAnthropicVision({ ...opts, apiKey: 'a-made-up-key-for-the-test', apiUrl: `${W.first.url}/v1/messages` });

test('the owner\'s two numbers are the most there is, whoever asks and by whichever door', { timeout: 300000 }, async () => {
  const d = await startTestDaemon('stills-door', { claudeProjects: path.join(W.dir, 'no-chats'), agent: { command: W.agent } });
  try {
    addClips(d.store, 'ferry');
    const set = async (name, value) => { const r = await ownerPost(d, 'setting', { project: 'ferry', name, value }); assert.equal(r.status, 201, r.text); };
    const said = async () => (await boardGet(d, '/api/board/stills-sent?project=ferry')).json;
    const lead = (args) => tool(d, d.leadToken, 'ingest', { project: 'ferry', layer: 'vlm', backend: 'cloud', force: true, ...args });
    const owner = (args) => request(`http://127.0.0.1:${d.port}/api/owner/reanalyse`, { method: 'POST', body: { project: 'ferry', layer: 'vlm', backend: 'cloud', force: true, ...args }, headers: board(d) });
    const done = (id) => waitFor(() => { const j = d.store.getJob(id); return j && !['queued', 'running'].includes(j.status) ? j : null; });
    const queued = async (kind, ref, data) => { const j = d.store.enqueueJob({ project: 'ferry', ref, kind, data: { backend: 'cloud', pass: 'clip', force: true, ...data } }); d.ingest.wake?.(); return done(j.id); };

    // Off: refused at both doors, and a job put straight in the queue sends nothing.
    for (const r of [await lead({ assets: [MARKED] }), await owner({ assets: [MARKED] })]) assert.equal(r.status, 403, r.text);
    for (const j of [await queued('vlm', MARKED, {}), await queued('vlm-batch', 'b-off', { items: [{ asset: MARKED }] })]) assert.equal(j.status, 'skipped', j.note);
    assert.deepEqual([arrived(), started()], [[], []], 'off: nothing left, and Claude Code was not started');

    // On: more than the owner's numbers is refused at both doors with the number that holds.
    await set('vlm.cloud', true);
    const { model, models: _models, route, pays, going, plan, last_start: _last, ...went } = await said();
    assert.deepEqual(went, { project: 'ferry', on: true, stills: 0, clips: 0, cost_usd: 0, unknown_costs: 0, last: null, max_px: 768, cap_usd: STILLS_CAP_USD, stills_max: STILLS_A_CLIP });
    assert.deepEqual([model, route, pays, going, plan.only_new.clips, started()], [CLOUD_MODEL, 'claude', { by: null }, null, 4, []], 'what is on and what it would do is said without Claude Code');
    for (const door of [lead, owner]) {
      for (const [args, words] of [[{ cap_usd: STILLS_CAP_USD + 1 }, /cap_usd is a number of dollars up to 60/], [{ cap_usd: 1e9 }, /up to 60/], [{ cap_usd: -1 }, /up to 60/], [{ cap_usd: '5' }, /up to 60/], [{ max_frames: STILLS_A_CLIP + 1 }, /max_frames is a whole number from 1 to 6/], [{ max_frames: 0 }, /from 1 to 6/], [{ max_frames: 2.5 }, /from 1 to 6/]]) {
        const r = await door({ assets: [MARKED], ...args });
        assert.equal(r.status, 422, r.text);
        assert.match(r.text, words);
      }
    }
    assert.deepEqual(arrived(), [], 'asked for more: nothing left');

    // The owner's own number, set as he sets any other, is the one that holds at once.
    for (const [name, bad] of [['vlm.cap_usd', 0], ['vlm.cap_usd', 1001], ['vlm.cap_usd', 2.5], ['vlm.stills_max', 0], ['vlm.stills_max', 21]]) assert.equal((await ownerPost(d, 'setting', { project: 'ferry', name, value: bad })).status, 422);
    await set('vlm.stills_max', 3);
    assert.equal((await lead({ assets: [LONG], max_frames: 4 })).status, 422);
    let j = await done((await lead({ assets: [LONG] })).json.jobs[0]);
    assert.equal(j.status, 'done', j.note);
    assert.equal(arrived().length, 3, 'three of a clip of forty seconds, as the owner set');
    // A job that names its own numbers gets no more than the owner's, and as little as it asks for.
    j = await queued('vlm', LONG, { max_frames: 50, cap_usd: 1e9 });
    assert.deepEqual([j.status, arrived().length], ['done', 6], 'a job with 50 in it sends three');
    j = await queued('vlm-batch', 'b-more', { max_frames: 50, cap_usd: 1e9, items: [{ asset: LONG }] });
    assert.deepEqual([j.status, arrived().length], ['done', 9], 'so does a batch');
    j = await queued('vlm', LONG, { max_frames: 1 });
    assert.deepEqual([j.status, arrived().length], ['done', 10], 'fewer may be asked for');
    let s = await said();
    assert.deepEqual([s.stills, s.clips, s.cost_usd, s.unknown_costs, s.stills_max], [10, 1, 0.088, 0, 3]);

    // At the owner's stop nothing goes, whatever the job says; with more room it goes again.
    await set('vlm.cap_usd', 1);
    d.store.startRun({ actor: 'cut0.vlm', type: 'extractor', tool: 'made up', version: '1' }, 'ferry', { asset: GREEN, params: { backend: 'cloud', keyframes: 1, cost_usd: 0.5 } });
    for (const data of [{}, { cap_usd: 1e9 }]) {
      j = await queued('vlm', MARKED, data);
      assert.deepEqual([j.status, /stopped at \$1\.00/.test(j.note)], ['skipped', true], j.note);
      j = await queued('vlm-batch', `b-stop-${JSON.stringify(data)}`, { ...data, items: [{ asset: MARKED }] });
      assert.match(j.note, /stopped at budget cap/);
    }
    assert.equal(arrived().length, 10, 'at the stop: nothing left');
    await set('vlm.cap_usd', 2);
    j = await queued('vlm', GREEN, {});
    assert.deepEqual([j.status, (await said()).cap_usd], ['done', 2], j.note);
    // Less money may be asked for, too.
    const before = arrived().length;
    j = await queued('vlm', MARKED, { cap_usd: 1 });
    assert.deepEqual([j.status, arrived().length], ['skipped', before]);

    // Off again: what is in the queue sends nothing.
    await set('vlm.cloud', false);
    assert.equal((await queued('vlm', MARKED, {})).status, 'skipped');
    s = await said();
    assert.deepEqual([s.on, s.stills], [false, 14], 'what went is still counted: the ten, the one put in by hand and the three');
    assert.ok(!arrived().some(isMarked), 'no marked still ever arrived');
  } finally { await d.stop(); }
});

test('who answers is asked before any still is sent', { timeout: 120000 }, async () => {
  await film(async ({ store, act, set, ask, sent, dir }) => {
    const none = { stills: 0, clips: 0, unknown_costs: 0, last: null };
    const only = ({ stills, clips, unknown_costs, last }) => ({ stills, clips, unknown_costs, last });
    for (const [mode, words] of [
      ['other', /calls go to bedrock, not to Anthropic, so no still was sent/], ['does not say who', /does not say who serves it, so no still/], ['too old', /too old to say who serves it: update it, so no still/],
      ['sent on by its settings', /settings send its calls to 127\.0\.0\.1:\d+, not to Anthropic, so no still/], ['moved', /calls go to vertex, not to Anthropic, so no still/], ['withheld', /does not show the settings it goes by, so no still/],
    ]) {
      claude(mode);
      const n = started().length;
      await assert.rejects(() => ask(MARKED), words, mode);
      assert.deepEqual([arrived(), only(sent()), sent().cost_usd], [[], none, 0], `${mode}: no still left, none is counted, and nothing was paid`);
      // The same program is not asked again for the next clip, and it is not said again.
      assert.deepEqual([await ask(GREEN), started().length], [{ status: 'skipped', reason: 'not_served_by_anthropic', asset: GREEN }, n + 1], `${mode}: refused once`);
    }
    // It was asked two things, with no picture and no word of the clip in them, and neither is a turn.
    assert.deepEqual([...new Set(W.got.map((g) => g.text))].sort(), ['{"type":"control_request","request_id":"cut0-0","request":{"subtype":"initialize"}}', '{"type":"control_request","request_id":"cut0-1","request":{"subtype":"get_settings"}}']);

    // Where this Mac's managed settings send Claude Code elsewhere it is not even started.
    claude('answers');
    W.got.length = 0;
    const managed = path.join(dir, 'managed.json');
    for (const env of [{ ANTHROPIC_BASE_URL: W.second.url }, { CLAUDE_CODE_USE_BEDROCK: '1' }]) {
      fs.writeFileSync(managed, JSON.stringify({ env }));
      const n = started().length;
      await assert.rejects(() => ask(MARKED, { callCloud: (o) => callAnthropicVision({ ...o, managedSettings: managed }) }), /This Mac's managed settings send Claude Code's calls to .+, not to Anthropic, so no still was sent/);
      assert.deepEqual([started().length, W.got.length], [n, 0]);
    }

    // The owner turns it off, holds the clip, or lowers a number while it is asked.
    for (const change of [() => set('vlm.cloud', false), () => set('vlm.stills_max', 1), () => act({ op: 'hold', asset: MARKED, hold: true })]) {
      claude('waits');
      const asked = ask(MARKED);
      await waitFor(() => W.got.length > 0, { everyMs: 10 });
      change();
      fs.writeFileSync(path.join(W.bin, 'go'), '');
      assert.equal((await asked).status, 'skipped');
      assert.deepEqual([arrived(), sent().stills], [[], 0], String(change));
      set('vlm.cloud', true);
      set('vlm.stills_max', STILLS_A_CLIP);
      fs.rmSync(path.join(W.bin, 'go'));
      W.got.length = 0;
    }

    // Served by Anthropic: the stills go to the program that said so, and the cost is what it says.
    claude('answers');
    const r = await ask(GREEN);
    assert.deepEqual([r.status, r.keyframes, W.got.map((g) => g.pictures.length)], ['done', 4, [0, 0, 4]]);
    const argv = started().at(-1);
    assert.deepEqual([argv.includes('--restricted'), argv[argv.indexOf('--max-budget-usd') + 1]], [true, String(STILLS_CALL_MAX_USD)]);
    assert.ok(argv.every((a) => !a.includes('green')));
    let s = sent();
    assert.deepEqual([s.stills, s.clips, s.cost_usd, s.unknown_costs], [4, 1, 0.022, 0], 'the stills are all that was paid for');
    // It says another provider serves it only once it has them: the answer is refused, and they count.
    claude('other later');
    await assert.rejects(() => ask(GREEN), /Anthropic does not serve it/);
    s = sent();
    assert.deepEqual([s.stills, s.cost_usd, s.unknown_costs], [8, 0.522, 1]);
    assert.equal((await ask(GREEN)).reason, 'not_served_by_anthropic', 'and no other clip goes to it');
    assert.ok(!arrived().some(isMarked));
    // None of these records is an analysis of the clip.
    assert.equal(analyzersOfProject(store, 'ferry', parseAnalyzersQuery(new URLSearchParams()), OWNER).analyzers.map((a) => a.extractor).join(), 'cut0.vlm');
  });
});

test('one that does not say in time who serves it is asked again, as this Mac may be busy, and is refused only where it never says', { timeout: 120000 }, async () => {
  await film(async ({ ask, sent }) => {
    // Long enough for the stand-in to have started on a busy Mac: it is counted once it has.
    const quick = { callCloud: (o) => callAnthropicVision({ ...o, answerMs: 4000 }), waitMs: 1 };
    const was = () => [started().length, arrived().length, sent().stills, sent().cost_usd, sent().unknown_costs];
    claude('late once');
    assert.deepEqual([(await ask(GREEN, quick)).status, ...was()], ['done', 2, 4, 4, 0.022, 0], 'nothing had left, so the same clip is asked about again');
    claude('says nothing');
    await assert.rejects(() => ask(MARKED, quick), /did not say in time who serves it, so no still was sent/);
    assert.deepEqual(was(), [2 + 4, 4, 4, 0.022, 0], 'four times, and no still left');
    assert.deepEqual([(await ask(LONG, quick)).reason, ...was()], ['not_served_by_anthropic', 2 + 4, 4, 4, 0.022, 0], 'then it stands for the next clip');
  });
});

test('a pass over many clips pays for no question of its own, and a refusal is said once', { timeout: 300000 }, async () => {
  const d = await startTestDaemon('stills-door', { claudeProjects: path.join(W.dir, 'no-chats'), agent: { command: W.agent } });
  try {
    addClips(d.store, 'ferry');
    assert.equal((await ownerPost(d, 'setting', { project: 'ferry', name: 'vlm.cloud', value: true })).status, 201);
    const pass = async (ref) => {
      const j = d.store.enqueueJob({ project: 'ferry', ref, kind: 'vlm-batch', data: { backend: 'cloud', pass: 'clip', force: true, items: Array.from({ length: 24 }, () => ({ asset: GREEN })) } });
      d.ingest.wake?.();
      return waitFor(() => { const x = d.store.getJob(j.id); return x && !['queued', 'running'].includes(x.status) ? x : null; }, { timeoutMs: 120000 });
    };
    const said = async () => (await boardGet(d, '/api/board/stills-sent?project=ferry')).json;
    let j = await pass('b-many');
    assert.match(j.note, /24 done, 0 skipped/);
    let s = await said();
    assert.deepEqual([turns().length, turns().every((g) => g.pictures.length === 4), s.stills, s.cost_usd, s.unknown_costs], [24, true, 96, 0.528, 0], 'one turn a clip, each with its stills, and the cost is theirs');

    // Not served by Anthropic: at most as many are started as work at once, one says why, the rest is left.
    W.got.length = 0;
    fs.rmSync(path.join(W.bin, 'started'));
    claude('other');
    j = await pass('b-refused');
    assert.match(j.note, /0 done, \d skipped .*, 1 failed.*\[stopped: Claude Code says that its calls go to bedrock, not to Anthropic, so no still was sent\]$/);
    const n = started().length;
    assert.ok(n >= 1 && n <= 4, `${n} were started for 24 clips`);
    // Single clips asked for after it, and another pass: nothing is started, written down or failed.
    const records = () => d.store.db.prepare("SELECT COUNT(*) AS n FROM runs WHERE extractor = 'cut0.vlm-sent'").get().n;
    const written = records();
    for (let i = 0; i < 3; i++) {
      const one = d.store.enqueueJob({ project: 'ferry', ref: [MARKED, GREEN, LONG][i], kind: 'vlm', data: { backend: 'cloud', pass: 'clip', force: true } });
      d.ingest.wake?.();
      const x = await waitFor(() => { const y = d.store.getJob(one.id); return y && !['queued', 'running'].includes(y.status) ? y : null; });
      assert.deepEqual([x.status, x.note], ['skipped', 'No still was sent: a moment ago the agent program was found not to be served by Anthropic']);
    }
    assert.match((await pass('b-again')).note, /0 failed.*\[stopped: No still was sent: a moment ago/);
    s = await said();
    assert.deepEqual([started().length, records(), turns().length, arrived(), s.stills, s.cost_usd], [n, written, 0, [], 96, 0.528]);
    // Another version of the program is asked at once.
    claude('answers');
    assert.match((await pass('b-updated')).note, /24 done/);
  } finally { await d.stop(); }
});

test('a no stands for the program as it is, and for a set time', () => {
  const dir = path.join(W.dir, 'standing');
  fs.mkdirSync(dir);
  const file = path.join(dir, 'made-up-agent');
  const managedSettings = path.join(dir, 'managed.json');
  fs.writeFileSync(file, 'one');
  const of = (o = {}) => standingOf({ program: ['made-up-agent'], env: { PATH: dir, HOME: '/made/up' }, managedSettings, ...o });
  const first = of();
  assert.equal(of(), first);
  const others = [of({ env: { PATH: dir, HOME: '/made/up/else' } }), of({ program: [file] }), of({ program: ['made-up-agent', '--more'] })];
  fs.writeFileSync(managedSettings, '{}');
  others.push(of());
  fs.rmSync(managedSettings);
  fs.writeFileSync(file, 'another version');
  others.push(of());
  assert.equal(new Set([first, ...others]).size, 6, 'its file, its command, its environment and the managed settings each make it another');
  assert.deepEqual([refusalOf(first, 1000), keepRefusal(first, 'made up', 1000), keepRefusal(first, 'made up again', 2000)], [null, true, false]);
  assert.deepEqual([refusalOf(others[0], 2000), refusalOf(first, 999 + REFUSED_MS), refusalOf(first, 1000 + REFUSED_MS)], [null, 'made up', null], 'a later no does not make it stand longer');
});

test('a test that names no agent program and no address for the API starts nothing and sends nothing', { timeout: 120000 }, async () => {
  const fetched = [];
  const real = globalThis.fetch;
  globalThis.fetch = async (url) => { fetched.push(String(url)); throw new Error('no test asks the network'); };
  try {
    await film(async ({ ask, sent }) => {
      for (const agent of [null, { command: null }, { command: [] }]) await assert.rejects(() => ask(MARKED, { agent }), /starts no agent here/);
      await assert.rejects(() => ask(MARKED, { callCloud: (o) => callAnthropicVision({ ...o, apiKey: 'a-made-up-key-for-the-test' }) }), /named no address for the API/);
      assert.deepEqual([fetched, W.got, started(), fs.existsSync(path.join(W.dir, 'trap')), sent().stills], [[], [], [], false, 0]);
    });
  } finally { globalThis.fetch = real; }
  // A test daemon has no agent program unless the test names one, so its passes send nothing either.
  const d = await startTestDaemon('stills-door', { claudeProjects: path.join(W.dir, 'no-chats') });
  try {
    addClips(d.store, 'ferry');
    assert.equal((await ownerPost(d, 'setting', { project: 'ferry', name: 'vlm.cloud', value: true })).status, 201);
    const calls = (how) => d.store.db.prepare(`SELECT COUNT(*) AS n FROM runs WHERE ${how}`).get().n;
    for (const [kind, ref, data] of [['vlm', MARKED, {}], ['vlm-batch', 'b-none', { items: [{ asset: MARKED }] }]]) {
      d.store.enqueueJob({ project: 'ferry', ref, kind, data: { backend: 'cloud', pass: 'clip', force: true, ...data } });
      d.ingest.wake?.();
      await waitFor(() => calls("extractor = 'cut0.vlm-sent' AND json_extract(params, '$.failed') IS NOT NULL") >= (kind === 'vlm' ? 1 : 2));
    }
    assert.equal(calls("extractor = 'cut0.vlm'"), 0, 'none was answered');
    assert.deepEqual([W.got, started(), fs.existsSync(path.join(W.dir, 'trap')), (await boardGet(d, '/api/board/stills-sent?project=ferry')).json.stills], [[], [], false, 0]);
  } finally { await d.stop(); }
});

test('what the owner holds back never leaves, and nothing but the stills, their times and the length does', { timeout: 120000 }, async () => {
  await film(async ({ act, ask, store }) => {
    act({ op: 'hold', asset: MARKED, hold: true }, { op: 'hold', asset: HALF, hold: [[0, 4]] });
    for (const callCloud of [callAnthropicVision, overApi]) {
      assert.equal((await ask(MARKED, { callCloud })).reason, 'held');
      const r = await ask(HALF, { callCloud });
      assert.deepEqual([r.status, store.listObservations({ project: 'ferry', run: r.run, latest: false }).map((o) => [o.about.in_s, o.about.out_s])], ['done', [[4, 6]]], 'what is said is kept for the open seconds alone');
    }
    assert.ok(arrived().length >= 2 && !arrived().some(isMarked), 'of the clip held in part only the rest went');
    for (const g of W.got) assert.doesNotMatch(g.text, /half|mp4|ferry|a0000|\/private|stills-out/i);
  });
});

test('a call that fails after its stills left is counted, with its cost or the most it could have been', { timeout: 120000 }, async () => {
  await film(async ({ store, ask, sent }) => {
    // Over the API, each counted once: [what it does, how many times the stills go, its cost if known].
    const most = (n) => ((n * 784 + 2000) * 2 + 8000 * 10) / 1e6;
    let at = sent();
    const step = async (how, { sends = 1, unknown = 0, cost = null }, fails) => {
      W.api.push(...how);
      W.got.length = 0;
      if (fails) await assert.rejects(() => ask(GREEN, { callCloud: overApi }), fails); else assert.equal((await ask(GREEN, { callCloud: overApi })).status, 'done');
      const now = sent();
      assert.deepEqual([now.stills - at.stills, now.unknown_costs - at.unknown_costs, arrived().length], [4 * sends, unknown, 4 * sends], how.join());
      const spent = Math.round((now.cost_usd - at.cost_usd) * 1e6) / 1e6;
      if (cost !== null) assert.equal(spent, cost, how.join());
      else assert.ok(spent > 0.012 * sends && spent < (most(4) + 0.02) * sends, `${how.join()}: ${spent} is the most ${sends} could have cost`);
      at = now;
    };
    await step(['answers'], { cost: 0.012 });
    await step(['not json'], { cost: 0.012 }, /./);
    await step([400], { unknown: 1 }, /made-up error 400/);
    await step(['cut'], { unknown: 1 }, /could not be asked/);
    await step(['sends on'], { unknown: 1 }, /could not be asked/);
    assert.equal(W.got.filter((g) => g.where === 'second').length, 0, 'an address it sends on to gets nothing');
    await step(['no usage'], { unknown: 1 });
    await step([529, 500, 'answers'], { sends: 3, unknown: 2 });
    await step([429, 429, 429, 429], { sends: 4, unknown: 4 }, /made-up error 429/);
    // Nothing answers at all: the stills never left, and nothing is counted.
    // Its port is far from 4900, where another test could take it as soon as it is free.
    const gone = await listen(() => {}, crypto.randomInt(40000, 48000));
    await gone.close();
    await assert.rejects(() => ask(GREEN, { callCloud: (o) => callAnthropicVision({ ...o, apiKey: 'a-made-up-key-for-the-test', apiUrl: `${gone.url}/v1/messages` }) }), /ECONNREFUSED/);
    assert.deepEqual(sent(), at);

    // Through Claude Code: its cost when it says it, else the most it was let spend.
    claude('fails and says its cost');
    await assert.rejects(() => ask(GREEN), /a made-up refusal/);
    let now = sent();
    assert.deepEqual([now.stills - at.stills, now.unknown_costs - at.unknown_costs, Math.round((now.cost_usd - at.cost_usd) * 1e6) / 1e6], [4, 0, 0.031]);
    at = now;
    claude('at its limit');
    await assert.rejects(() => ask(GREEN), /weekly limit reached/);
    now = sent();
    assert.deepEqual([now.stills - at.stills, now.unknown_costs - at.unknown_costs, now.cost_usd - at.cost_usd], [4, 0, 0]);
    at = now;
    // It says why the model stopped, as the API does: what was cut off is no answer, and one that declines is not asked again.
    claude('cut off');
    await assert.rejects(() => ask(GREEN), /cut off/);
    now = sent();
    assert.deepEqual([now.stills - at.stills, Math.round((now.cost_usd - at.cost_usd) * 1e6) / 1e6], [4, 0.09]);
    at = now;
    claude('declines');
    const no = await ask(GREEN);
    now = sent();
    assert.deepEqual([no.status, no.reason, now.stills - at.stills, now.unknown_costs - at.unknown_costs, Math.round((now.cost_usd - at.cost_usd) * 1e6) / 1e6], ['skipped', 'declined', 4, 0, 0.004]);
    at = now;
    claude('dies');
    await assert.rejects(() => ask(GREEN), /ended \(3\) before it had answered/);
    now = sent();
    assert.deepEqual([now.stills - at.stills, now.unknown_costs - at.unknown_costs, Math.round((now.cost_usd - at.cost_usd) * 1e6) / 1e6], [4, 1, STILLS_CALL_MAX_USD]);

    // cut0 stopped with a call out: the record written before the stills left is all there is, and counts.
    at = now;
    store.startRun({ actor: 'cut0.vlm-sent', type: 'extractor', tool: 'cut0', version: '1' }, 'ferry', { asset: LONG, params: { backend: 'cloud', keyframes: 6, most_usd: STILLS_CALL_MAX_USD } });
    now = sent();
    assert.deepEqual([now.stills - at.stills, now.clips, now.unknown_costs - at.unknown_costs], [6, 2, 1]);
    // A failed call is no answer: the clip is asked for again, and no analysis says it was looked at.
    assert.equal(store.db.prepare("SELECT COUNT(*) AS n FROM runs WHERE extractor = 'cut0.vlm'").get().n, 3);
    // No word of the provider's is kept in the log.
    assert.doesNotMatch(store.db.prepare("SELECT group_concat(params) AS t FROM runs WHERE extractor = 'cut0.vlm-sent'").get().t, /made-up|made up/);
  });
});

test('calls going at the same time never pass the owner\'s stop together', { timeout: 120000 }, async () => {
  await film(async ({ store, set, ask, sent }) => {
    // Room for two calls at the most they may cost; each turns out to cost 0.2. The first two wait for each
    // other, so they are out together however busy this Mac is.
    const out = { now: 0, most: 0, calls: 0 };
    let both;
    const two = new Promise((r) => { both = r; });
    const callCloud = async ({ before }) => {
      before();
      out.calls++;
      out.most = Math.max(out.most, ++out.now);
      if (out.calls === 2) both();
      await two;
      await new Promise((r) => setTimeout(r, 30));
      out.now--;
      return { text: ANSWER, model: 'made-up', cost_usd: 0.2 };
    };
    set('vlm.cap_usd', 1);
    const all = await Promise.all(Array.from({ length: 9 }, () => ask(GREEN, { callCloud })));
    const by = (s) => all.filter((r) => r.status === s).length;
    assert.deepEqual([by('done'), by('budget_stopped'), out.calls, out.most], [3, 6, 3, 2], 'a fourth could have passed a dollar');
    assert.equal(stillsSpentUsd(store, 'ferry'), 0.6);
    // Costs that are not known bring the stop nearer, so it cannot be passed by failing.
    set('vlm.cap_usd', 3);
    const fails = async ({ before }) => { before(); out.calls++; throw new Error('made up'); };
    const r = [];
    for (let i = 0; i < 8; i++) r.push(await ask(GREEN, { callCloud: fails }).then((x) => x.status, () => 'failed'));
    assert.deepEqual([r.filter((x) => x === 'failed').length, r.at(-1), sent().cost_usd, sent().unknown_costs], [4, 'budget_stopped', 2.6, 4]);
  });
});

test('stills for a program on this Mac go to this Mac alone, with the setting off', { timeout: 120000 }, async (t) => {
  await film(async ({ ask, sent }) => {
    const local = (localServerUrl, opts = {}) => ask(MARKED, { backend: 'local', localServerUrl, ...opts });
    assert.equal((await local(W.first.url)).status, 'done');
    assert.equal((await local(W.first.url.replace('127.0.0.1', 'localhost'))).status, 'done');
    assert.deepEqual([W.got.map((g) => g.where), sent().stills], [['first', 'first'], 0]);
    // It answers by sending cut0 on: the second address gets nothing.
    W.local = 'sends on';
    W.got.length = 0;
    await assert.rejects(() => local(W.first.url), /does not follow/);
    assert.deepEqual(W.got.map((g) => g.where), ['first']);
    // A name that is not this Mac's, however it is written, is not asked.
    W.got.length = 0;
    for (const url of ['http://192.0.2.7:8080', 'http://127.0.0.1.example.test:8080', 'http://127.0.0.1@192.0.2.7:8080', 'https://127.0.0.1:8080', 'http://me:pw@127.0.0.1:8080', 'http://0.0.0.0:8080', 'file:///etc/hosts', 'not an address']) {
      assert.equal(addressHere(url), null, url);
      await assert.rejects(() => local(url), /loopback only/, url);
    }
    // A name of this Mac that leads somewhere else is found out on the connection, before a word is sent.
    const far = t.mock.method(net.BlockList.prototype, 'check', () => false);
    await assert.rejects(() => postHere(`http://localhost:${W.first.port}${W.path}/v1/chat/completions`, { x: 1 }), /not on this Mac/);
    assert.deepEqual(far.mock.calls.map((c) => c.arguments[0]), ['127.0.0.1'], 'the address it was connected to is what was looked at');
    far.mock.restore();
    assert.deepEqual(W.got, []);
  }, {});
  for (const [a, here] of [['127.0.0.1', true], ['127.8.9.1', true], ['::1', true], ['::ffff:127.0.0.1', true], ['192.0.2.7', false], ['::ffff:192.0.2.7', false], ['10.0.0.1', false], ['fe80::1', false], ['', false], [undefined, false]]) assert.equal(isThisMac(a), here, String(a));
  await assert.rejects(() => callLocalQwenVlm({ frames: [{ path: W.clips[GREEN].file }], prompt: 'x', modelsDir: W.dir, localServerUrl: 'http://192.0.2.7:1' }), /loopback only/);
});
