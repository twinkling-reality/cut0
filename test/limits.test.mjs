// What a token can make cut0 do and keep: only the door's own tools, only scopes its minter holds,
// refusals that name no file, and calls that never grow the activity log without bound.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startTestDaemon, request, bearer, tool } from './helpers.mjs';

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
