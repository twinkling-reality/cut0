// What a token can make cut0 do and keep: only the door's own tools, only scopes its minter holds,
// refusals that name no file, and calls that never grow the activity log without bound.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { startTestDaemon, request, bearer, tool } from './helpers.mjs';
import { handleMcp } from '../src/mcp.mjs';

let d;
const mintAs = (token, body) => request(`${d.api}/api/tokens`, { method: 'POST', body, headers: bearer(token) });

before(async () => {
  d = await startTestDaemon('limits');
});
after(async () => { await d?.stop(); });

test('a name on the prototype chain is no tool: constructor and __proto__ are unknown, before any scope', async () => {
  const none = (await mintAs(d.leadToken, { lane: 'no-scopes', scopes: [] })).json.token;
  for (const name of ['constructor', '__proto__']) {
    const r = await tool(d, none, name, {});
    assert.equal(r.status, 404, `${name}: ${r.text}`);
    assert.match(r.json.problems[0].fix, new RegExp(`no tool ${name}`));
  }
  assert.equal((await tool(d, none, 'find', { text: 'x' })).status, 403, 'a real tool still needs its scope');
});

test('an MCP resource error that is not a refusal is scrubbed like every other reply', async () => {
  const leak = path.join(os.homedir(), 'Footage', 'private', 'clip.mov');
  const door = { ...d.door, read: () => { throw new Error(`cannot open ${leak}: broken`); } };
  for (const method of ['resources/list', 'resources/read']) {
    const r = await handleMcp({ msg: { jsonrpc: '2.0', id: 1, method, params: { uri: 'cut0://projects' } }, headers: {}, door, ctx: { lane: 'lead', scopes: ['read'] } });
    assert.equal(r.body.error.code, -32603, method);
    assert.ok(!r.body.error.message.includes(os.homedir()) && !r.body.error.message.includes('clip.mov'), `${method}: ${r.body.error.message}`);
  }
});
