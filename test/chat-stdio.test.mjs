// cut0 reached by an app that starts its servers itself (chat-stdio.mjs): the same tools and the same
// answers as over HTTP, with views for an app that shows them, and a plain word when cut0 is stopped.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { tmpDir, startTestDaemon, ownerPost, mint, ROOT } from './helpers.mjs';
import { fillFilm, PROJECT } from './chat-made.mjs';

let d;
let ids;
let file;
let up = true;
const kids = [];
function app(capabilities) {
  const p = spawn(process.execPath, [path.join(ROOT, 'test', 'chat-stdio.mjs'), file], { stdio: ['pipe', 'pipe', 'inherit'] });
  kids.push(p);
  const waiting = new Map();
  readline.createInterface({ input: p.stdout }).on('line', (l) => { const m = JSON.parse(l); waiting.get(m.id)(m); waiting.delete(m.id); });
  let n = 0;
  const ask = (method, params = {}) => new Promise((yes) => { waiting.set(++n, yes); p.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: n, method, params })}\n`); });
  return { ask, tell: (method) => p.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method })}\n`), hello: () => ask('initialize', { protocolVersion: '2025-11-25', capabilities, clientInfo: { name: 'test-app', version: '1' } }) };
}

before(async () => {
  d = await startTestDaemon('chat-stdio', { dataDir: path.join(tmpDir('chat-stdio'), 'data') });
  ids = (await fillFilm(d, { keys: ['nets'] })).ids;
  await ownerPost(d, 'setting', { project: PROJECT, name: 'chat.pictures', value: true });
  file = path.join(d.dataDir, '..', 'try.json');
  fs.writeFileSync(file, JSON.stringify({ url: `${d.api}/mcp`, token: await mint(d, 'lane-app') }), { mode: 0o600 });
});
after(async () => { for (const k of kids) k.stdin.end(); if (up) await d?.stop(); });

test('an app that shows views gets the view over its own pipe, and one that does not gets the lines', async () => {
  const clips = [{ asset: ids.nets, in: 1, out: 4, why: 'A breath', name: 'Nets' }];
  for (const views of [true, false]) {
    const a = app(views ? { extensions: { 'io.modelcontextprotocol/ui': { mimeTypes: ['text/html;profile=mcp-app'] } } } : {});
    const hello = (await a.hello()).result;
    assert.match(hello.instructions, /show_footage/);
    a.tell('notifications/initialized');
    const names = (await a.ask('tools/list')).result.tools.map((t) => t.name);
    assert.equal(names.includes('open_shown'), views);
    const r = (await a.ask('tools/call', { name: 'show_footage', arguments: { project: PROJECT, clips } })).result;
    assert.match(r.content[0].text, views ? /^The person has these in front of them/ : /^This chat draws no views/);
    if (views) assert.match((await a.ask('resources/read', { uri: 'ui://cut0/shown' })).result.contents[0].text, /<meta name="cut0"/);
  }
});

test('with cut0 stopped it says so in place of hanging', async () => {
  const a = app({});
  await a.hello();
  up = false;
  await d.stop();
  assert.match((await a.ask('tools/list')).error.message, /cut0 is not running/);
});
