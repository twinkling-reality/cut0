// The start of the pass that has Claude describe clips from stills, as the owner's Settings have it (ingest/handlers/vlm.mjs
// cloudPlan, stills-sent.mjs): what it would do is said before it, nothing goes until it is pressed, no chat may press it,
// it stops when told, and goes on where it was when cut0 is quit. The film and who answers are made up (stills-made.mjs).
import test from 'node:test';
import assert from 'node:assert/strict';
import { LANE_SCOPES } from '../src/door.mjs';
import { tool, mint, ownerPost, request, waitFor } from './helpers.mjs';
import { extractorActor } from '../src/store.mjs';
import { analyseAssetVlm, stillsRoute, whoPays } from '../src/vlm.mjs';
import { payerOf } from '../src/who-serves.mjs';
import { COST, OPEN, account, asked, film, limit, started, wait } from './stills-made.mjs';

const soon = (ms) => new Promise((r) => { setTimeout(r, ms); });

test('what a start would do is said before it, nothing goes until it is pressed, and then what was said goes', { timeout: 300000 }, async () => {
  await film(async (x) => {
    const { set, said, start, ended } = x; const { store } = x.d;
    let s = await said();
    assert.deepEqual([s.on, s.model, s.route, s.going, s.last_start], [false, 'claude-sonnet-5-6', 'claude', null, null]);
    assert.deepEqual(s.models, [{ id: 'claude-haiku-5-5', keeps: false }, { id: 'claude-sonnet-5-6', keeps: false }, { id: 'claude-opus-5-6', keeps: true }, { id: 'claude-fable-5-2', keeps: true }]);
    const { only_new: { usd, ...first }, all, ...plan } = s.plan;
    assert.deepEqual([first, all], [{ clips: 10, stills: 36 }, { clips: 10, stills: 36, usd }], 'ten clips, one of them for nothing as another file of the first');
    assert.deepEqual(plan, { described: 0, room: true, left_out: { held: 1, asks_out: 0, unheard: 0, not_here: 1, unread: 0, declined: 0, photos: 1 } });
    // Four stills of 640 by 360 pixels are 4 x 299 tokens; with the question and an answer of about 1,200 tokens nine clips are some 15 cents.
    assert.ok(usd > 0.12 && usd < 0.2, String(usd));
    assert.equal((await start()).status, 403, 'off: it cannot be started');
    await set('vlm.cloud', true);
    assert.deepEqual([(await said()).plan, asked().length, store.listJobs({ project: 'ferry' }).filter((j) => j.kind.startsWith('vlm')).length], [s.plan, 0, 0], 'turning it on starts nothing');
    // A dearer model costs more.
    await set('vlm.cloud_model', 'claude-fable-5-2');
    assert.ok((await said()).plan.only_new.usd > usd * 3.5);
    await set('vlm.cloud_model', 'claude-sonnet-5-6');

    const r = await start();
    assert.deepEqual([r.status, r.json.queued], [201, 10], r.text);
    s = await ended();
    const sent = store.db.prepare("SELECT DISTINCT asset FROM runs WHERE extractor = 'cut0.vlm-sent'").all().map((a) => a.asset).sort();
    assert.deepEqual([asked().length, new Set(asked().map((a) => `${a.model} ${a.stills}`)).size, sent], [9, 1, [...OPEN].sort()], 'each open clip once, and nothing of the others');
    assert.deepEqual([s.plan.only_new, s.plan.described, s.cost_usd], [{ clips: 0, stills: 0, usd: 0 }, 10, 0.18]);
    assert.deepEqual({ ...s.last_start, ended: null }, { ended: null, done: 10, of: 10, failed: 0, stopped: null, why: null });
    assert.equal((await start()).json.queued, 0, 'nothing is left to start');
    // One more clip: from five answers on it costs what those cost.
    x.add('a00000000000000c1');
    assert.deepEqual((await said()).plan.only_new, { clips: 1, stills: 4, usd: COST });
  });
});

test('a clip in which somebody asks to stay out is not sent, also where only another film has listened to it', { timeout: 300000 }, async () => {
  await film(async (x) => {
    const { store } = x.d; const [here, there] = [OPEN[3], OPEN[4]];
    store.createProject({ actor: 'lead', type: 'agent' }, { id: 'old', title: 'A made-up old film' }); x.add(there, { project: 'old' });
    const asks = (project, asset) => store.observe(store.startRun(extractorActor('cut0.speech', 'made', 'test'), project, { asset }), [{ name: 'speech.text', class: 'P', about: { asset, in: '1', out: '3' }, value: { text: 'Do not put this in the video, okay?', words: [] } }]);
    asks('ferry', here); asks('old', there);
    // Two whose words are still to be read: the one was read for the old film, so that is known, and the other waits.
    const [read, waits] = [OPEN[5], OPEN[6]]; x.add(read, { project: 'old' }); store.observe(store.startRun(extractorActor('cut0.speech', 'made', 'test'), 'old', { asset: read }), [{ name: 'speech.text', class: 'P', about: { asset: read, in: '1', out: '3' }, value: { text: 'What a green field.', words: [] } }]);
    for (const ref of [read, waits]) store.db.prepare('UPDATE jobs SET waiting = 1 WHERE id = ?').run(Number(String(store.enqueueJob({ kind: 'speech', project: 'ferry', ref }).id).replace(/\D/g, '')));
    await x.set('vlm.cloud', true);
    const { plan } = await x.said(); assert.deepEqual([plan.only_new.clips, plan.all.clips, plan.left_out.asks_out], [7, 7, 2]); assert.equal(plan.left_out.unheard, 1);
    for (const assetId of [here, there]) assert.equal((await analyseAssetVlm({ store, project: 'ferry', assetId, file: x.clip(), backend: 'cloud', force: true, callCloud: () => assert.fail('it was sent') })).reason, 'asks_to_stay_out');
    assert.equal((await analyseAssetVlm({ store, project: 'ferry', assetId: waits, file: x.clip(), backend: 'cloud', force: true, callCloud: () => assert.fail('it was sent') })).reason, 'words_not_read');
    assert.equal((await x.start()).json.queued, 7); await x.ended();
    const sent = new Set(store.db.prepare("SELECT DISTINCT asset FROM runs WHERE extractor = 'cut0.vlm-sent'").all().map((a) => a.asset));
    assert.deepEqual([sent.size, sent.has(here), sent.has(there), sent.has(waits), sent.has(read)], [6, false, false, false, true]);
  });
});

test('nothing of a clip that is never to be used in the film is sent, and of one that is not in part no still of those seconds', { timeout: 300000 }, async () => {
  await film(async (x) => {
    const { store } = x.d; const [whole, part, other] = [OPEN[3], OPEN[4], OPEN[5]]; const long = store.getAsset(part).duration;
    const out = (asset, from_s, to_s, value) => store.addRangeFact({ actor: 'chat-1', type: 'agent' }, 'ferry', { asset, from_s, to_s, kind: 'keep_out', label: 'somebody is asleep', value });
    out(whole, 0, long, { limit: 'never', whole: true }); out(part, 0, long / 2, { limit: 'never' }); out(other, 0, long, { limit: 'ask first', whole: true }); await x.set('vlm.cloud', true);
    const { plan } = await x.said(); assert.deepEqual([plan.only_new.clips, plan.left_out.never, plan.left_out.asks_out], [9, 1, 0]);
    const say = { store, project: 'ferry', file: x.clip(), backend: 'cloud', force: true }; assert.equal((await analyseAssetVlm({ ...say, assetId: whole, callCloud: () => assert.fail('it was sent') })).reason, 'never_to_be_used');
    assert.equal((await x.start()).json.queued, 9); await x.ended();
    const sent = new Set(store.db.prepare("SELECT DISTINCT asset FROM runs WHERE extractor = 'cut0.vlm-sent'").all().map((a) => a.asset)); assert.deepEqual([sent.has(whole), sent.has(part), sent.has(other)], [false, true, true]);
    const shown = store.listObservations({ project: 'ferry', asset: part, name: 'vlm.shot', full: true }); assert.ok(shown.length && shown.every((o) => o.value.keyframes_s.length && o.value.keyframes_s.every((t) => t >= long / 2)), JSON.stringify(shown.map((o) => o.value)).slice(0, 600));
  });
});

test('it is started once at a time, stops when told, and goes on with the rest', { timeout: 300000 }, async () => {
  await film(async (x) => {
    const { set, said, start, ended } = x;
    await set('vlm.cloud', true);
    wait(true);
    assert.equal((await start()).status, 201);
    await waitFor(() => asked().length === 4);
    let s = await said();
    assert.deepEqual([s.plan, s.going.stage, s.going.done, s.going.of], [null, 'describing', 0, 10], 'while it goes it says how far it is');
    const twice = await start();
    assert.deepEqual([twice.status, /already/.test(twice.text)], [409, true], twice.text);
    // Stopped: the four that are on their way are kept, as they are paid for, and no other goes.
    assert.equal((await start({ stop: true })).status, 201);
    assert.equal((await said()).going.stage, 'stopping');
    wait(false);
    s = await ended();
    assert.deepEqual([asked().length, s.on, s.plan.only_new.clips, s.last_start.stopped], [4, true, 10 - s.plan.described, 'owner']);
    assert.ok(s.plan.described >= 4 && s.plan.described <= 5, String(s.plan.described));

    // Turned off while it goes: the same. Turning it on again starts nothing.
    wait(true);
    assert.equal((await start()).status, 201);
    await waitFor(() => asked().length === 8);
    await set('vlm.cloud', false);
    await set('vlm.cloud', true);
    wait(false);
    s = await ended();
    await soon(300);
    assert.deepEqual([asked().length, (await said()).going], [8, null]);
    assert.equal((await start()).status, 201);
    s = await ended();
    assert.deepEqual([asked().length, s.plan.only_new.clips, s.cost_usd], [9, 0, 0.18], 'in three starts each clip was paid for once');
    assert.equal(x.d.store.verifyChain().ok, true);
  });
});

test('quit in the middle, it goes on with the rest when cut0 is started again, and one he stopped does not', { timeout: 300000 }, async () => {
  await film(async (x) => {
    const { set, start, ended } = x;
    // cut0 is quit with four answers on their way, which it waits for, as they are paid for.
    const quitMidway = async (n) => { await waitFor(() => asked().length === n); const up = x.again(); await soon(500); wait(false); await up; };
    await set('vlm.cloud', true);
    wait(true);
    await start();
    await quitMidway(4);
    let s = await ended();
    assert.deepEqual([asked().length, s.plan.only_new.clips, s.plan.described, s.cost_usd, s.last_start.stopped], [9, 0, 10, 0.18, null], 'every clip once, over both');
    await set('vlm.cloud_model', 'claude-haiku-5-5');
    wait(true);
    await start({ again: true });
    await waitFor(() => asked().length === 13);
    assert.equal((await start({ stop: true })).status, 201);
    await quitMidway(13);
    s = await ended();
    await soon(300);
    assert.deepEqual([asked().length, s.last_start.stopped], [13, 'owner']);
  });
});

test('a pass that cannot go on ends at once and says why, and no chat may start one', { timeout: 300000 }, async () => {
  await film(async ({ d, set, start, ended }) => {
    await set('vlm.cloud', true);
    const chat = await mint(d, 'a-chat', LANE_SCOPES);
    for (const args of [{}, { concurrency: 4 }, { assets: [OPEN[0]] }]) {
      const r = await tool(d, chat, 'ingest', { project: 'ferry', layer: 'vlm', backend: 'cloud', ...args });
      assert.equal(r.status, 403, r.text);
    }
    assert.ok([401, 403].includes((await request(`http://127.0.0.1:${d.port}/api/owner/reanalyse`, { method: 'POST', body: { project: 'ferry', layer: 'vlm', backend: 'cloud', concurrency: 4 }, headers: { authorization: `Bearer ${chat}` } })).status));
    assert.deepEqual([asked(), d.store.listJobs({ project: 'ferry' }).filter((j) => j.kind.startsWith('vlm'))], [[], []]);
    // What Claude Code says when a limit of the plan or the account is reached (code.claude.com, errors).
    let was = 0;
    for (const words of ["You've hit your session limit · resets 8pm", 'Credit balance is too low']) {
      limit(words);
      assert.equal((await start()).status, 201);
      const s = await ended();
      assert.ok(asked().length > was && asked().length <= was + 4, `${asked().length - was} were asked`); was = asked().length;
      assert.deepEqual([s.last_start.stopped, s.last_start.done, s.last_start.of, s.last_start.why.includes(words), /a0000/.test(s.last_start.why)], ['limit', 0, 10, true, false], s.last_start.why);
      assert.equal(s.plan.only_new.clips, 10, 'all are still to be described');
    }
  });
});

test('who pays is asked of Claude Code only where he looks at it with the switch on, and no question to a model is asked for that', { timeout: 300000 }, async () => {
  const YOURS = { email: 'somebody@example.com', organization: 'A made-up company' };
  await film(async (x) => {
    const pays = async () => (await waitFor(async () => { const s = await x.said('ferry', '&who=1'); return s.pays.asking ? null : s; })).pays;
    account({ ...YOURS, subscriptionType: 'a made-up plan', apiKeySource: 'none' });
    assert.deepEqual([await pays(), started()], [{ by: null }, 0], 'off: nothing is started');
    await x.set('vlm.cloud', true);
    assert.deepEqual([(await x.said()).pays, started()], [{ by: null }, 0], 'on, and he does not look at it');
    assert.deepEqual([await pays(), await pays(), (await x.said()).pays, started(), asked()], [{ by: 'plan' }, { by: 'plan' }, { by: 'plan' }, 1, []], 'once, and nothing of the account is passed on');
    account({ ...YOURS, subscriptionType: null, apiKeySource: '/login managed key' });
    assert.deepEqual([await pays(), started()], [{ by: 'api' }, 1]);
    account(YOURS);
    assert.deepEqual([await pays(), started()], [{ by: null }, 1], 'it does not say: that is not known');
    account({ ...YOURS, apiProvider: 'bedrock' });
    const no = await pays();
    assert.deepEqual([no.by, /calls go to bedrock, not to Anthropic/.test(no.why), started(), asked()], [null, true, 1, []], no.why);
    // What it was told stands for a start too: nothing is sent, and it says why.
    assert.equal((await x.start()).status, 201);
    const { last_start: last, stills } = await x.ended();
    assert.deepEqual([last.stopped, last.done, stills, started(), asked()], ['refused', 0, 0, 1, []], last.why);
  });
  for (const [says, by] of [[{ apiKeySource: 'ANTHROPIC_API_KEY', subscriptionType: 'max' }, 'api'], [{ apiKeySource: 'apiKeyHelper' }, 'api'], [{ subscriptionType: 'max' }, 'plan'], [{ apiKeySource: 'none' }, null], [{ subscriptionType: '' }, null]]) assert.equal(payerOf({ account: says }), by, JSON.stringify(says));
  assert.deepEqual([payerOf(null), payerOf({})], [null, null]);
});

test('one that does not say in time who pays is not refused for it: that is not known, and he can start', { timeout: 60000 }, async () => {
  const agent = { command: ['/bin/sh', '-c', 'exec sleep 30'] };
  assert.deepEqual(whoPays(agent, { ask: true, answerMs: 300 }), { by: null, asking: true });
  await waitFor(() => !whoPays(agent).asking);
  assert.deepEqual([whoPays(agent), whoPays(agent, { ask: true, answerMs: 300 })], [{ by: null }, { by: null }], 'and it is not asked at each look');
});

test('with a key in what cut0 was started with, its end alone is said, and Claude Code is not asked', () => {
  const agent = { key: ' a-made-up-key-for-this-test-4f2a\n', command: ['a program that is not there'] };
  assert.deepEqual([stillsRoute(agent), whoPays(agent, { ask: true })], ['api', { by: 'api', key_ends: '4f2a' }]);
  const none = { key: null, command: null, why: 'a made-up reason' };
  assert.deepEqual([stillsRoute(none), whoPays(none, { ask: true }), stillsRoute(null)], [null, { by: null, why: 'a made-up reason' }, null], 'no way for them to go, and why');
});

test('the one chat the owner names may start it and stop it as he does, under his limits, and nothing else of it', { timeout: 300000 }, async () => {
  account({}); // another program than the one that was refused above
  await film(async ({ d, set, ended }) => {
    const { store } = d;
    const connected = async () => /Bearer (cut0_[A-Za-z0-9_-]+)"/.exec((await ownerPost(d, 'connect', { project: 'ferry' })).json.connect.line)[1];
    const mine = await connected(); const other = await connected();
    assert.deepEqual(store.tokens().map((t) => t.lane).filter((l) => l.startsWith('chat-')), ['chat-1', 'chat-2']);
    const start = (key, more = {}) => tool(d, key, 'ingest', { project: 'ferry', layer: 'vlm', backend: 'cloud', ...more });
    assert.equal((await start(mine)).status, 403, 'nobody is named');
    for (const wrong of ['lead', 'run-1', 'chat-', 7]) assert.equal((await ownerPost(d, 'setting', { project: 'ferry', name: 'vlm.start_chat', value: wrong })).status, 422, String(wrong));
    await set('vlm.start_chat', 'chat-1');
    const off = await start(mine); assert.deepEqual([off.status, /vlm\.cloud/.test(off.text)], [403, true], off.text);
    await set('vlm.cloud', true); await set('vlm.cap_usd', 2);
    assert.deepEqual([(await start(other)).status, asked().length], [403, 0], 'another chat may not');
    for (const [more, field] of [[{ cap_usd: 3 }, 'cap_usd'], [{ force: true }, 'force'], [{ assets: [OPEN[0]] }, 'assets'], [{ again: true }, 'again'], [{ stop: 'no' }, 'stop']]) {
      const r = await start(mine, more); assert.deepEqual([r.status, r.text.includes(field)], [422, true], r.text);
    }
    for (const more of [{ layer: 'faces' }, { backend: 'local' }]) assert.equal((await start(mine, more)).status, 403, 'nothing else of ingest');
    assert.equal((await tool(d, mine, 'ingest', { project: 'ferry', folder: '/tmp' })).status, 403);
    assert.equal(asked().length, 0);
    wait(true);
    const r = await start(mine); assert.deepEqual([r.status, r.json.queued, r.json.cap_usd], [200, 10, 2], r.text);
    await waitFor(() => asked().length > 0);
    assert.equal((await start(mine)).status, 409, 'once at a time');
    assert.equal((await start(mine, { stop: true })).json.stopped, 1);
    wait(false);
    const s = await ended(); assert.equal(s.last_start.stopped, 'owner');
    await set('vlm.start_chat', '');
    assert.equal((await start(mine)).status, 403, 'taken back');
  });
});
