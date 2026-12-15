// What a token can make cut0 do and keep: only the door's own tools, only scopes its minter holds,
// refusals that name no file, and calls that never grow the activity log without bound.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { tmpDir, startTestDaemon, request, bearer, tool } from './helpers.mjs';
import { handleMcp } from '../src/mcp.mjs';
import { LANES_LIVE, MINTS_PER_HOUR } from '../src/door.mjs';
import { DAEMON } from '../src/store.mjs';

let d;
let footage;
const mintAs = (token, body) => request(`${d.api}/api/tokens`, { method: 'POST', body, headers: bearer(token) });

before(async () => {
  const dir = tmpDir('limits');
  footage = path.join(dir, 'footage');
  fs.mkdirSync(path.join(footage, 'private'), { recursive: true });
  d = await startTestDaemon('limits', { dataDir: path.join(dir, 'data'), footage: [footage] });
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

test('a mint grants only the minter\'s own scopes, never the lead\'s lane, never a lane with a live token or of another minter', async () => {
  const revoke = (token, body) => request(`${d.api}/api/tokens/revoke`, { method: 'POST', body, headers: bearer(token) });
  const sub = (await mintAs(d.leadToken, { lane: 'minter', scopes: ['tokens'] })).json.token;
  const wider = await mintAs(sub, { lane: 'wider', scopes: ['read', 'ingest', 'relay'] });
  assert.equal(wider.status, 403, wider.text);
  assert.match(wider.json.problems[0].fix, /read, ingest, relay/);
  const lead = await mintAs(sub, { lane: 'lead', scopes: ['tokens'] });
  assert.equal(lead.status, 403, lead.text);
  assert.equal((await revoke(sub, { lane: 'lead' })).status, 403);
  assert.equal((await tool(d, d.leadToken, 'find', { text: 'x' })).status, 200, 'the lead keeps its token');
  assert.equal((await mintAs(d.leadToken, { lane: 'lead', scopes: ['read'] })).status, 403, 'not even the lead mints its own lane again');
  assert.equal((await mintAs(d.leadToken, { lane: 'any', scopes: ['replay'] })).status, 422, 'replay is no scope');
  // Its own lane: minted once, not again while the token is live; revoked, then minted again.
  assert.equal((await mintAs(sub, { lane: 'helper', scopes: ['tokens'] })).status, 201);
  const again = await mintAs(sub, { lane: 'helper', scopes: ['tokens'] });
  assert.equal(again.status, 409, again.text);
  assert.match(again.json.problems[0].fix, /revoke/);
  assert.equal((await revoke(sub, { lane: 'helper' })).status, 200);
  assert.equal((await mintAs(sub, { lane: 'helper', scopes: ['tokens'] })).status, 201);
  // Another minter's lane: neither revoked nor minted by this one, live or not, with one answer for both.
  const victim = (await mintAs(d.leadToken, { lane: 'victim', scopes: ['read'] })).json.token;
  assert.equal((await revoke(sub, { lane: 'victim' })).status, 403);
  const whileLive = await mintAs(sub, { lane: 'victim', scopes: ['tokens'] });
  assert.equal(whileLive.status, 403, whileLive.text);
  assert.equal((await tool(d, victim, 'find', { text: 'x' })).status, 200, 'the victim keeps its token');
  assert.equal((await revoke(d.leadToken, { lane: 'victim' })).status, 200);
  const revoked = await mintAs(sub, { lane: 'victim', scopes: ['tokens'] });
  assert.deepEqual([revoked.status, revoked.json.problems], [403, whileLive.json.problems], 'a revoked lane stays its minter\'s, and the answer does not say whether it is live');
  assert.equal((await mintAs(d.leadToken, { lane: 'victim', scopes: ['read'] })).status, 201);
});

test('a tree mints at most MINTS_PER_HOUR lanes an hour, revoked or not, counted at its head', async () => {
  const revoke = (token, body) => request(`${d.api}/api/tokens/revoke`, { method: 'POST', body, headers: bearer(token) });
  const head = (await mintAs(d.leadToken, { lane: 'cycler', scopes: ['tokens', 'read'] })).json.token;
  const deeper = (await mintAs(head, { lane: 'cycler-sub', scopes: ['tokens', 'read'] })).json.token;
  let made = 1;
  let refused = null;
  for (let round = 0; !refused && round < 20; round++) {
    const lanes = [];
    for (let i = 0; i < LANES_LIVE - 1 && !refused; i++) {
      const lane = `cycler-${round}-${i}`;
      const by = i % 2 ? deeper : head;
      const r = await mintAs(by, { lane, scopes: ['read'] });
      if (r.status === 201) { made++; lanes.push([by, lane]); } else refused = r;
    }
    for (const [by, lane] of lanes) assert.equal((await revoke(by, { lane })).status, 200);
  }
  assert.equal(made, MINTS_PER_HOUR, 'each mint in the tree counts, by whichever of its lanes');
  assert.equal(refused?.status, 429, refused?.text);
  assert.match(refused.json.problems[0].fix, new RegExp(`${MINTS_PER_HOUR} lanes in the last hour`));
  assert.equal((await mintAs(d.leadToken, { lane: 'cycler-lead', scopes: ['read'] })).status, 201, 'the lead is not held to it');
});

test('revoking a lane revokes every live lane minted under it, and the reply says how many lanes it ended', async () => {
  const revoke = (token, body) => request(`${d.api}/api/tokens/revoke`, { method: 'POST', body, headers: bearer(token) });
  const works = async (token) => (await tool(d, token, 'find', { text: 'x' })).status === 200;
  const chief = (await mintAs(d.leadToken, { lane: 'chief', scopes: ['tokens', 'read'] })).json.token;
  const mid = (await mintAs(chief, { lane: 'chief-mid', scopes: ['tokens', 'read'] })).json.token;
  const low = (await mintAs(mid, { lane: 'chief-low', scopes: ['read'] })).json.token;
  const side = (await mintAs(chief, { lane: 'chief-side', scopes: ['read'] })).json.token;
  const one = await revoke(chief, { lane: 'chief-side' });
  assert.deepEqual([one.status, one.json.ended], [200, 1], one.text);
  const all = await revoke(d.leadToken, { lane: 'chief' });
  assert.deepEqual([all.status, all.json.ended], [200, 3], all.text);
  assert.match(all.json.line, /chief and of the 2 live lanes minted under it/);
  for (const t of [chief, mid, low, side]) assert.equal(await works(t), false);
  // A lane's last live token revoked ends the lane, and so the lanes under it.
  const second = (await mintAs(d.leadToken, { lane: 'chief-2', scopes: ['tokens', 'read'] })).json.token;
  const under = (await mintAs(second, { lane: 'chief-2-sub', scopes: ['read'] })).json.token;
  const byToken = await revoke(d.leadToken, { token: second });
  assert.deepEqual([byToken.status, byToken.json.ended], [200, 2], byToken.text);
  assert.equal(await works(under), false);
  // The lead's own lane is no tree: the lanes the lead mints are heads of their own.
  assert.equal(await works(d.leadToken), true);
  // A token that expires mints nothing, so no lane outlives it.
  const soon = new Date(Date.now() + 3600000).toISOString();
  assert.throws(() => d.store.mintToken(DAEMON, { lane: 'chief-soon', scopes: ['tokens', 'read'], expires: soon }), /expires/);
  assert.equal(d.store.mintToken(DAEMON, { lane: 'chief-soon', scopes: ['read'], expires: soon }).expires, soon);
});

test('a minted budget is at most the minter\'s own, a lane other than the lead holds a few live lanes, and no agent takes the lead\'s role', async () => {
  const revoke = (token, body) => request(`${d.api}/api/tokens/revoke`, { method: 'POST', body, headers: bearer(token) });
  const sub = (await mintAs(d.leadToken, { lane: 'small', scopes: ['tokens', 'read'], budget: { calls_per_minute: 50, posts_per_hour: 5 } })).json.token;
  const big = await mintAs(sub, { lane: 'small-big', scopes: ['tokens', 'read'], budget: { calls_per_minute: 999999999, posts_per_hour: 999999999, claims_per_hour: 999999999 } });
  assert.equal(big.status, 201, big.text);
  assert.deepEqual(big.json.budget, { posts_per_hour: 5, claims_per_hour: 20000, calls_per_minute: 50 });
  const plain = await mintAs(sub, { lane: 'small-plain', scopes: ['read'] });
  assert.equal(plain.json.budget.calls_per_minute, 50, 'a mint that gives no budget gets the minter\'s where it is smaller');
  assert.equal((await mintAs(big.json.token, { lane: 'small-big-2', scopes: ['read'], budget: { posts_per_hour: 100 } })).json.budget.posts_per_hour, 5, 'and so on down');
  // Its lanes and the lanes they mint in turn: at most LANES_LIVE live at once.
  const made = ['small-big', 'small-plain', 'small-big-2'];
  while (made.length < LANES_LIVE) {
    const lane = `small-${made.length}`;
    assert.equal((await mintAs(sub, { lane, scopes: ['read'] })).status, 201, lane);
    made.push(lane);
  }
  for (const [token, lane] of [[sub, 'small-over'], [big.json.token, 'small-big-over']]) {
    const over = await mintAs(token, { lane, scopes: ['read'] });
    assert.equal(over.status, 429, over.text);
    assert.match(over.json.problems[0].fix, new RegExp(`${LANES_LIVE} live lanes`));
  }
  assert.equal((await revoke(sub, { lane: 'small-plain' })).status, 200);
  assert.equal((await mintAs(big.json.token, { lane: 'small-big-over', scopes: ['read'] })).status, 201, 'a lane revoked frees its place');
  assert.equal((await mintAs(d.leadToken, { lane: 'small-lead', scopes: ['read'] })).status, 201, 'the lead is not held to it');
  // The lead's role is no other agent's, at mint or in any join, whatever its case.
  // Each as it looks: letters of other scripts, digits and symbols that look like its own (Unicode's
  // confusables), compatibility forms, characters that show nothing, and pairs that look like one.
  const lookalikes = ['lead', 'Lead', ' LEAD ', '\u0399ead', '\u04CFead', '1ead', 'l\u0435\u0430d', 'le\uFE0Fad', '\uFF4Cead', '\u{1D425}ead', 'leacl', 'Ieacl', 'l\u0435a\u0441l'];
  for (const role of lookalikes) {
    const r = await mintAs(d.leadToken, { lane: 'small-role', scopes: ['read'], role });
    assert.equal(r.status, 403, `${role}: ${r.text}`);
    assert.match(r.json.problems[0].fix, /lead/);
  }
  for (const role of ['\u043Ewner', '0WNER', 'ow\u034Fner', '\u039F\u051DNER', 'ovvner', '0vvner', 'o\u0475\u0475ner']) assert.equal((await mintAs(d.leadToken, { lane: 'small-role', scopes: ['read'], role })).status, 403, role);
  for (const [k, role] of ['Leader', 'Lea', 'Owners', 'l e a d'].entries()) assert.equal((await mintAs(d.leadToken, { lane: `small-ok-${k}`, scopes: ['read'], role })).status, 201, `${role} is a role`);
  assert.equal((await mintAs(d.leadToken, { lane: 'lead-sound', scopes: ['read'] })).status, 201, 'a name that starts with lead is a name');
  assert.throws(() => d.store.joinRole({ role: 'Lead', lane: 'claude-code:abcd1234', source: 'claude-code' }), (e) => e.status === 403);
  assert.throws(() => d.store.joinRole({ role: '\u0399ead', lane: 'claude-code:abcd1234', source: 'claude-code' }), (e) => e.status === 403);
});

test('a minting tree shares its head\'s calls a minute: lanes minted under it make no more calls than the head may', async () => {
  const head = (await mintAs(d.leadToken, { lane: 'pacer', scopes: ['tokens', 'read'], budget: { calls_per_minute: 30 } })).json.token;
  const subs = [];
  for (let i = 0; i < 3; i++) subs.push((await mintAs(head, { lane: `pacer-${i}`, scopes: ['read'] })).json.token);
  const statuses = {};
  let refused = null;
  for (let n = 0; n < 20; n++) {
    for (const token of [head, ...subs]) {
      const r = await tool(d, token, 'find', { text: 'x' });
      statuses[r.status] = (statuses[r.status] ?? 0) + 1;
      if (r.status === 429) refused ??= r;
    }
  }
  assert.deepEqual(statuses, { 200: 27, 429: 53 }, 'the head and each lane under it count against the head\'s 30, with the mints');
  assert.match(refused.json.problems[0].fix, /the lanes minted from pacer, and pacer, made 30 calls in the last minute; pacer's budget is 30/);
  assert.equal((await tool(d, d.leadToken, 'find', { text: 'x' })).status, 200, 'another tree is not held to it');
});

test('a board_post refusal is one answer for every file it cannot use, and names none', async () => {
  // Inside the served folder: a file that is no media, reached by a link and through a linked folder.
  fs.writeFileSync(path.join(footage, 'private', 'Jane Doe medical.mp4'), crypto.randomBytes(4096));
  fs.symlinkSync(path.join(footage, 'private', 'Jane Doe medical.mp4'), path.join(footage, 'clip.mp4'));
  fs.symlinkSync(path.join(footage, 'private'), path.join(footage, 'shared'));
  const lane = (await mintAs(d.leadToken, { lane: 'poster', scopes: ['post'] })).json.token;
  const made = { how: 'script', basis: 'judged', rough: true, silent: true, unseen: 'no sound' };
  const answers = [];
  for (const p of ['clip.mp4', path.join('shared', 'Jane Doe medical.mp4'), 'nothing-here.mp4']) {
    const r = await tool(d, lane, 'board_post', { project: 'demo', kind: 'preview', title: 'look', made, media: [{ path: path.join(footage, p) }] });
    answers.push(`${r.status} ${r.text}`);
  }
  assert.equal(new Set(answers).size, 1, answers.join('\n'));
  assert.ok(!/Jane|medical/.test(answers[0]), answers[0]);
  // Any refusal or error text: no absolute path, no media file name.
  const said = d.door.scrub(`cannot read ${path.join(os.homedir(), 'Movies', 'x.mov')} or Doe_medical.mp4, or cut0://projects`);
  assert.equal(said, 'cannot read <path> or <file>, or cut0://projects');
});

test('text an agent sends is blanked and echoed in time linear in its length: a long id of dots', { timeout: 60000 }, async () => {
  // Quadratic patterns took seconds on 64 thousand characters, so minutes here; linear ones take milliseconds.
  const long = 'a.'.repeat(256 * 1024);
  const out = d.door.scrub(`no preview ${long}clip.mov`);
  assert.ok(out.length <= 4200, `scrubbed text is capped: ${out.length}`);
  assert.equal(d.door.scrub('see Jane Doe medical.mp4 and a.b.c.d.mov.'), 'see Jane Doe <file> and <file>.');
  const r = await tool(d, d.leadToken, 'preview', { id: long });
  assert.equal(r.status, 404, r.text.slice(0, 200));
  assert.ok(r.text.length < 2000, `the refusal echoes only the start of the id: ${r.text.length}`);
});

test('a call over the budget is refused before anything of it is kept: counted, never a row', async () => {
  const rows = (lane) => d.store.db.prepare('SELECT count(*) AS n FROM calls WHERE lane = ?').get(lane).n;
  const big = 'x'.repeat(60000);
  const zero = (await mintAs(d.leadToken, { lane: 'zero', scopes: [], budget: { calls_per_minute: 0 } })).json.token;
  const one = (await mintAs(d.leadToken, { lane: 'one', scopes: ['read'], budget: { calls_per_minute: 1 } })).json.token;
  const statuses = {};
  for (let i = 0; i < 40; i++) {
    for (const [token, name] of [[zero, 'constructor'], [zero, 'find'], [one, 'find']]) {
      const r = await tool(d, token, name, { text: big });
      statuses[r.status] = (statuses[r.status] ?? 0) + 1;
    }
  }
  assert.deepEqual(statuses, { 200: 1, 429: 119 });
  assert.equal(rows('zero'), 0);
  assert.equal(rows('one'), 1, 'only the call inside the budget is kept');
  const p = d.store.activity.profile('one');
  assert.equal(p.over_budget.calls, 39);
  assert.ok(Date.parse(p.over_budget.last) > 0);
  assert.deepEqual(d.store.activity.profile('zero').over_budget.calls, 80);
});

test('a kept row is small: arguments over 8 KiB are kept as their size, hash and head; a refusal as its first problems', async () => {
  const lane = (await mintAs(d.leadToken, { lane: 'big-args', scopes: ['read'] })).json.token;
  const before = d.store.db.prepare('SELECT coalesce(max(id), 0) AS id FROM calls').get().id;
  for (const text of ['x'.repeat(60000), '\u{1F3AC}'.repeat(3000)]) assert.equal((await tool(d, lane, 'find', { text })).status, 200);
  const rows = d.store.db.prepare('SELECT args, length(CAST(args AS BLOB)) AS n FROM calls WHERE lane = ? AND id > ? ORDER BY id').all('big-args', before);
  assert.equal(rows.length, 2);
  for (const [k, r] of rows.entries()) {
    assert.ok(r.n <= 8 * 1024, `${r.n} bytes kept`);
    const kept = JSON.parse(r.args);
    const full = JSON.stringify({ text: k === 0 ? 'x'.repeat(60000) : '\u{1F3AC}'.repeat(3000) });
    assert.deepEqual([kept.truncated, kept.bytes, kept.sha256], [true, Buffer.byteLength(full), crypto.createHash('sha256').update(full).digest('hex')]);
    assert.equal(kept.head, full.slice(0, 2000));
  }
  // A refusal with many problems keeps the first 20 and how many more there were.
  const call = d.store.activity.record({ time: new Date().toISOString(), ctx: { lane: 'big-args' }, tool: 'propose', args: {}, ms: 1,
    error: Object.assign(new Error('refused'), { name: 'Refusal', status: 422, problems: Array.from({ length: 500 }, (_, i) => ({ field: `claims[${i}]`, fix: 'y'.repeat(2000) })) }) });
  const refusal = d.store.activity.get(call).refusal;
  assert.deepEqual([refusal.problems.length, refusal.more, refusal.problems[0].fix.length], [20, 480, 1000]);
});
