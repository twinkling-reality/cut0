// Who may have the model on this Mac look for moments (agent.moments): no chat until the owner turns it on for its film, then the
// chats connected to that film, for that alone. The film is made up (stills-made.mjs).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { tool, mint, ownerPost } from './helpers.mjs';
import { OPEN, account, film } from './stills-made.mjs';

test('the chats of a film may look for moments once the owner turned it on there, and nothing else of ingest comes with it', { timeout: 120000 }, async () => {
  account({});
  await film(async ({ d, set }) => {
    const { store } = d; store.createProject({ actor: 'lead', type: 'agent' }, { id: 'pier', title: 'A made-up other film' });
    const chat = async (project) => /Bearer (cut0_[A-Za-z0-9_-]+)"/.exec((await ownerPost(d, 'connect', { project })).json.connect.line)[1];
    const mine = await chat('ferry'); const other = await chat('pier'); const lane = await mint(d, 'helper-1');
    const look = (key, more = {}) => tool(d, key, 'ingest', { project: 'ferry', layer: 'moments', ...more }); const jobs = () => store.listJobs({ project: 'ferry' }).filter((j) => j.kind === 'moments').length;
    const off = await look(mine, { assets: [OPEN[0]] }); assert.equal(off.status, 403); assert.match(off.text, /Settings, Permissions, \\?"Find Moments\\?"/, off.text);
    assert.equal((await look(mine, { stop: true })).status, 403, 'off is off for the stop too');
    await set('agent.moments', true); assert.equal(jobs(), 0, 'turning it on starts nothing');
    const none = await look(mine, { assets: [OPEN[0]] }); assert.equal(none.status, 409, none.text); assert.match(none.text, /model/, 'only the model is missing now');
    const models = path.join(d.dataDir ?? path.dirname(store.db.location()), 'models', 'qwen3-vl-8b'); fs.mkdirSync(models, { recursive: true }); for (const x of ['Qwen3-VL-8B-Instruct-Q4_K_M.gguf', 'mmproj-F16.gguf']) fs.writeFileSync(path.join(models, x), '');
    const r = await look(mine, { assets: [OPEN[0]] }); assert.deepEqual([r.status, r.json?.queued, jobs()], [200, 1, 1], r.text);
    // Jobs are numbered over all films: the number would tell this chat that there are others, and the lead hears of them all.
    assert.equal(r.json.jobs, undefined); assert.ok((await look(await mint(d, 'helper-2', ['read', 'ingest']), { assets: [OPEN[1]] })).json.jobs.length, 'who hears of every film is told it');
    assert.equal((await look(mine, { stop: true })).status, 200);
    // All but some, and in an order of their own.
    const but = await look(mine, { except: [OPEN[0], OPEN[1]] }); assert.equal(but.status, 200, but.text); assert.equal(but.json.left_out, 2); assert.match(but.json.line, /those with a laugh first, .* 2 clips are left out\. What was seen before/); assert.equal((await look(mine, { stop: true })).status, 200);
    const order = await look(mine, { assets: [OPEN[2], OPEN[0]], in_order: true, except: 'watched' }); assert.deepEqual([order.status, order.json?.queued, order.json?.left_out, order.json?.in_order], [200, 2, 0, true], order.text); assert.match(order.json.line, /in the order you named them/); const job = store.listJobs({ project: 'ferry' }).filter((j) => j.kind === 'moments').find((j) => j.data.in_order).data; assert.deepEqual([job.assets, job.few, job.but], [[OPEN[2], OPEN[0]], true, 'watched']);
    assert.equal((await look(mine, { stop: true })).status, 200); for (const more of [{ except: [] }, { except: 'the long ones' }, { except: ['x'] }, { in_order: true }, { in_order: 'yes', assets: [OPEN[0]] }, { except: 'watched', stop: true }]) assert.equal((await look(mine, more)).status, 422, JSON.stringify(more));
    assert.ok([403, 404].includes((await look(other)).status), 'a chat of another film may not'); assert.equal((await look(lane)).status, 403, 'nor an agent that is no connected chat');
    for (const more of [{ layer: 'faces' }, { layer: 'speech' }, { layer: 'vlm', backend: 'local' }]) assert.equal((await look(mine, more)).status, 403, JSON.stringify(more));
    assert.equal((await tool(d, mine, 'ingest', { project: 'ferry', folder: '/tmp' })).status, 403); assert.equal((await tool(d, mine, 'ingest', { project: 'ferry', retry_failed: true })).status, 403);
    for (const more of [{ force: true }, { downstream: true }, { folder: '/tmp' }, { local_server_url: 'http://127.0.0.1:1' }]) assert.equal((await look(mine, more)).status, 422, JSON.stringify(more));
    await set('agent.moments', false); assert.equal((await look(mine)).status, 403, 'and off again');
  });
});
