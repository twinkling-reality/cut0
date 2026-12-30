// The cloud models that may describe clips from stills (stills-sent.mjs, vlm.mjs): what each costs, that it is asked for
// nothing it refuses and has room to think, and what becomes of an answer that was cut off or not given. The provider is
// made up: a server on this Mac that answers as Anthropic's own pages say the API does (versions, models overview,
// pricing, thinking, effort, stop reasons and refusals, read 2026-12-29). No key is real and nothing leaves this Mac.
import test, { before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { openStore } from '../src/store.mjs';
import { analyseAssetVlm, callAnthropicVision } from '../src/vlm.mjs';
import { CLOUD_MODEL, CLOUD_MODELS, STILLS_CALL_MAX_USD, cloudCostOf, cloudModel, stillsSent } from '../src/stills-sent.mjs';
import { createOwnerViews } from '../src/owner-views.mjs';
import { createCopyHandlers } from '../src/ingest/handlers/copy.mjs';
import { tmpDir } from './helpers.mjs';

const CLIP = 'a00000000000000aa'; const COPY = 'a00000000000000bb';
const CURRENT = ['claude-haiku-5-5', 'claude-sonnet-5-6', 'claude-opus-5-6', 'claude-fable-5-2'];
const DATED = { 'claude-haiku-4-5': 'claude-haiku-4-5-20251001' };
const W = { got: [], how: [], says: 'A made-up field' };
const segment = (from_s, to_s, what) => ({ from_s, to_s, shot_description: what, action: 'grass moves', framing: 'wide', camera_motion: 'locked' });

// What the API does with a question. It thinks first, and what it thinks counts among the tokens it may use.
const THOUGHT = 1500;
const WORDS = 400;
function answered(body, version, how) {
  const no = (status, type, message) => [status, { type: 'error', error: { type, message } }];
  const old = body.model === 'claude-sonnet-4-6' || body.model in DATED;
  if (!old && !CURRENT.includes(body.model)) return no(404, 'not_found_error', `model: ${body.model}`);
  const refused = (what) => no(400, 'invalid_request_error', `${what} is not supported by ${body.model}`);
  if (!['2023-06-01', '2026-10-21'].includes(version)) return no(400, 'invalid_request_error', 'anthropic-version');
  // The newer version of the API takes none of these from any model, and a current model takes none in either.
  for (const k of ['temperature', 'top_p', 'top_k']) if ((!old || version === '2026-10-21') && k in body) return refused(k);
  if (!old && body.tool_choice) return refused('tool_choice');
  if (!old && body.thinking && body.thinking.type !== 'adaptive') return refused(`thinking.${body.thinking.type}`);
  if (body.model in DATED && body.output_config?.effort) return refused('effort');
  if (body.messages.at(-1).role !== 'user') return refused('a prefilled answer');
  const say = (stop_reason, content, output_tokens, more = {}) => [200, { type: 'message', role: 'assistant', model: how === 'as another' ? 'claude-made-up-9' : DATED[body.model] ?? body.model, content, stop_reason, ...more, usage: { input_tokens: 3000, output_tokens, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 } }];
  const thinking = { type: 'thinking', thinking: '', signature: 'made-up' };
  if (how === 'declines') return say('refusal', [], 0, { stop_details: { type: 'refusal', category: 'made_up', explanation: 'A made-up reason' } });
  if (body.max_tokens < THOUGHT + WORDS) return say('max_tokens', [thinking], body.max_tokens);
  const whole = JSON.stringify({ segments: [segment(0, 3, W.says), segment(3, 6, `${W.says}, later`)] });
  if (how === 'cut off') return say('max_tokens', [thinking, { type: 'text', text: whole.slice(0, whole.indexOf('later')) }], body.max_tokens);
  return say('end_turn', [thinking, { type: 'text', text: whole }], THOUGHT + WORDS);
}

before(async () => {
  W.dir = tmpDir('cloud-models');
  W.file = path.join(W.dir, 'field.mp4');
  execFileSync('ffmpeg', ['-nostdin', '-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=green:size=640x360:rate=24:duration=6', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', W.file]);
  W.server = http.createServer((req, res) => {
    const parts = []; req.on('data', (c) => parts.push(c)); req.on('end', () => {
      const body = JSON.parse(Buffer.concat(parts).toString('utf8')); W.got.push(body);
      const [status, json] = answered(body, req.headers['anthropic-version'], W.how.shift() ?? 'answers'); res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(json));
    });
  });
  await new Promise((r) => { W.server.listen(0, '127.0.0.1', r); });
  W.url = `http://127.0.0.1:${W.server.address().port}/v1/messages`;
});
after(async () => { W.server.closeAllConnections(); await new Promise((r) => { W.server.close(r); }); fs.rmSync(W.dir, { recursive: true, force: true }); });
beforeEach(() => { W.got.length = 0; W.how.length = 0; W.says = 'A made-up field'; });

let films = 0;
async function film(fn, settings = {}) {
  const dir = path.join(W.dir, `film-${++films}`); fs.mkdirSync(dir);
  const store = openStore(path.join(dir, 'cut0.db'));
  try {
    store.createProject({ actor: 'lead', type: 'agent' }, { id: 'ferry', title: 'A made-up ferry film' });
    store.recordAsset({ actor: 'cut0.probe', type: 'extractor', tool: 'ffprobe', version: 'test' }, 'ferry', { id: CLIP, path: W.file, type: 'video', probe: { duration: 6, width: 640, height: 360, rate: '24/1' } });
    const set = (name, value) => store.ownerFinish(store.ownerBegin([{ op: 'setting', project: 'ferry', name, value }]));
    for (const [k, v] of Object.entries({ 'vlm.cloud': true, ...settings })) set(k, v);
    const ask = (opts = {}) => analyseAssetVlm({ store, project: 'ferry', assetId: CLIP, file: W.file, backend: 'cloud', workDir: dir, waitMs: 1, callCloud: (o) => callAnthropicVision({ ...o, apiKey: 'made-up-key-not-real', apiUrl: W.url }), ...opts });
    const told = () => store.db.prepare("SELECT COUNT(*) AS n FROM observations WHERE name = 'vlm.shot'").get().n;
    await fn({ store, set, ask, told, sent: () => stillsSent(store, 'ferry') });
    assert.equal(store.verifyChain().ok, true); assert.deepEqual(store.rebuildViews().changed, []);
  } finally { store.close(); }
}

test('a call costs what Anthropic publishes for its model, and a model not known here has no price', () => {
  // Dollars for a million tokens, from platform.claude.com/docs/en/about-claude/pricing as of 2026-12-29: in, out, written to the cache for five minutes, read from it.
  const published = {
    'claude-haiku-5-5': [0.10, 0.50, 0.125, 0.01], 'claude-sonnet-5-6': [2, 10, 2.50, 0.10], 'claude-opus-5-6': [4, 20, 5, 0.20], 'claude-fable-5-2': [8, 40, 10, 0.20],
    'claude-sonnet-4-6': [3, 15, 3.75, 0.30], 'claude-haiku-4-5': [1, 5, 1.25, 0.10],
  };
  assert.deepEqual(Object.keys(CLOUD_MODELS).sort(), Object.keys(published).sort());
  const cents = (n) => Math.round(n * 1e8) / 1e8;
  for (const [id, [input, output, write, read]] of Object.entries(published)) {
    // A hundred thousand of each: more in one question costs more with Haiku 5.5.
    assert.deepEqual(['input', 'output', 'cache_write', 'cache_read'].map((k) => cents(cloudCostOf(id, { [k]: 1e5 }))), [input, output, write, read].map((x) => cents(x / 10)), id);
    assert.equal(cloudCostOf(`${id}-20270101`, { output: 1e6 }), output, 'a dated id is the same model');
  }
  assert.equal(cents(cloudCostOf('claude-haiku-5-5', { input: 60_000, cache_read: 40_001, output: 1000 })), cents((60_000 * 0.50 + 40_001 * 0.05 + 1000 * 2.50) / 1e6), 'all that goes in counts toward the hundred thousand, and then all of it costs more');
  for (const id of ['claude-sonnet-9', 'claude-sonnet', 'sonnet', 'claude-sonnet-5-6-fast', 'claude-haiku-5-5-2026', 'toString', '', null, undefined]) assert.deepEqual([cloudCostOf(id, { output: 1 }), cloudModel(id)], [null, null], String(id));
  assert.equal(CLOUD_MODEL, 'claude-sonnet-5-6');
});

test('each model answers: it is asked for nothing it refuses, and has room to think', { timeout: 120000 }, async () => {
  await film(async ({ set, ask, told, sent }) => {
    let at = 0;
    for (const id of Object.keys(CLOUD_MODELS)) {
      set('vlm.cloud_model', id);
      const r = await ask();
      const cost = Math.round(cloudCostOf(id, { input: 3000, output: THOUGHT + WORDS }) * 1e6) / 1e6;
      assert.deepEqual([r.status, r.segments, r.cost_usd, W.got.at(-1).model], ['done', 2, cost, id]);
      at = Math.round((at + cost) * 1e6) / 1e6;
      assert.deepEqual([sent().cost_usd, sent().unknown_costs], [at, 0]);
    }
    assert.deepEqual([W.got.length, told()], [Object.keys(CLOUD_MODELS).length, 2 * Object.keys(CLOUD_MODELS).length], 'one question each, and none again');
  });
});

test('a model not known here is asked nothing', { timeout: 120000 }, async () => {
  await film(async ({ set, ask, told, sent }) => {
    assert.throws(() => set('vlm.cloud_model', 'claude-made-up-9'), (e) => e.status === 422 && /claude-sonnet-5-6/.test(e.message));
    await assert.rejects(() => ask({ model: 'claude-made-up-9' }), (e) => e.status === 422 && /claude-made-up-9/.test(e.message) && /claude-sonnet-5-6/.test(e.message));
    assert.deepEqual([W.got.length, sent().stills, sent().cost_usd], [0, 0, 0]);
    // One it does not know answers in its place: what that costs is not known, and counts as the most a call may cost.
    W.how.push('as another');
    assert.equal((await ask()).status, 'done');
    assert.deepEqual([sent().unknown_costs, sent().cost_usd, told()], [1, STILLS_CALL_MAX_USD, 2]);
    assert.equal((await ask()).reason, 'already_done', 'and the clip is described for what was asked');
  });
});

test('an answer that was cut off is not kept as one, and is not paid for again by itself', { timeout: 120000 }, async () => {
  await film(async ({ store, ask, told, sent }) => {
    W.how.push('cut off');
    await assert.rejects(() => ask(), /cut off/);
    const s = sent();
    assert.deepEqual([W.got.length, told(), s.unknown_costs, s.cost_usd > 0.06], [1, 0, 0, true], 'one question, nothing of it kept, its cost known');
    assert.match(store.db.prepare("SELECT group_concat(params) AS t FROM runs WHERE extractor = 'cut0.vlm-sent'").get().t, /its answer was cut off/);
    assert.deepEqual([(await ask()).status, told()], ['done', 2], 'asked for again it is asked again');
  });
});

test('a model that declines is not asked about that clip again, unless told to', { timeout: 120000 }, async () => {
  await film(async ({ set, ask, told, sent }) => {
    W.how.push('declines');
    const r = await ask();
    assert.deepEqual([r.status, r.reason, W.got.length, told(), sent().unknown_costs], ['skipped', 'declined', 1, 0, 0]);
    assert.equal(sent().cost_usd, 0.006, 'what it says it read is counted: it may have to be paid');
    assert.deepEqual([(await ask()).reason, W.got.length], ['declined', 1], 'nothing left for it');
    set('vlm.cloud_model', 'claude-opus-5-6');
    assert.deepEqual([(await ask()).status, W.got.length], ['done', 2], 'another model may still be asked');
    set('vlm.cloud_model', 'claude-sonnet-5-6');
    assert.deepEqual([(await ask()).reason, (await ask({ force: true })).status, W.got.length], ['declined', 'done', 3]);
  });
});

test('a model that answers under a dated id is not paid twice, and the newest description stands', { timeout: 120000 }, async () => {
  await film(async ({ store, set, ask, told }) => {
    const line = () => createOwnerViews({ store }).route('/api/board/media', new URLSearchParams('project=ferry')).assets.find((x) => x.id === CLIP).vlm;
    set('vlm.cloud_model', 'claude-haiku-4-5');
    W.says = 'What the first model saw';
    assert.equal((await ask()).model, 'claude-haiku-4-5-20251001');
    assert.deepEqual([(await ask()).reason, W.got.length], ['already_done', 1]);
    assert.equal(line().shot_description, 'What the first model saw');
    set('vlm.cloud_model', 'claude-opus-5-6');
    W.says = 'What the second model saw';
    assert.equal((await ask()).status, 'done');
    assert.deepEqual([line().primary_model, line().shot_description, line().segments.length], ['claude-opus-5-6', 'What the second model saw', 2]);
    // Asked once more on purpose, the same model's newer answer stands.
    W.says = 'What it saw the second time';
    assert.equal((await ask({ force: true })).status, 'done');
    assert.equal(line().shot_description, 'What it saw the second time');
    assert.equal(told(), 6, 'and nothing older is thrown away');
  });
});

test('another file of a clip takes over what the model that is asked has said of the first', { timeout: 120000 }, async () => {
  await film(async ({ store, set, ask, told }) => {
    const again = path.join(W.dir, 'again.mp4'); fs.copyFileSync(W.file, again);
    store.recordAsset({ actor: 'cut0.probe', type: 'extractor', tool: 'ffprobe', version: 'test' }, 'ferry', { id: COPY, path: again, type: 'video', probe: { duration: 6, width: 640, height: 360, rate: '24/1' } });
    store.observe(store.startRun({ actor: 'cut0.copy', type: 'extractor', tool: 'made up', version: '1' }, 'ferry', { asset: COPY, params: {} }), [{ name: 'copy.of', value: { of: CLIP, offset_s: 0, sound_offset_s: 0, by: ['pictures'], looked: [], whole: {} } }]);
    const ctx = { store, sourceFile: () => again, localFile: () => again, ownFile: () => true, log: () => {} }; createCopyHandlers(ctx);
    const take = () => !!ctx.carry('vlm', 'ferry', COPY, { backend: 'cloud' });
    await ask();
    assert.deepEqual([take(), take(), told()], [true, false, 4], 'once, for nothing');
    set('vlm.cloud_model', 'claude-opus-5-6');
    assert.equal(take(), false, 'what an older model said is not taken for an answer of this one');
    await ask();
    assert.deepEqual([take(), told(), W.got.length], [true, 8, 2]);
    set('vlm.cloud_model', 'claude-sonnet-5-6');
    assert.equal(take(), false, 'and what it has already is not taken over again');
  });
});
