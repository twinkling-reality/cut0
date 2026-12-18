// What a token can make cut0 do and keep: only the door's own tools, only scopes its minter holds,
// refusals that name no file, and calls that never grow the activity log without bound.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { tmpDir, startTestDaemon, request, bearer, tool, boardGet } from './helpers.mjs';
import { handleMcp } from '../src/mcp.mjs';
import { runWaits } from '../src/reasons.mjs';
import { LANES_LIVE, MINTS_PER_HOUR } from '../src/door.mjs';
import { openStore, DAEMON, OWNER, extractorActor, agentActor } from '../src/store.mjs';
import { REVOKED, FOLD_ROWS, FOLD_MS, readsOf, createActivity, CALLS } from '../src/activity.mjs';
import { createFrameLookup, printsFile, WAIT_LANE, WAIT_ALL } from '../src/frame-lookup.mjs';
import { contentId } from '../src/media.mjs';
import { HOLD_RANGES, mergeHolds } from '../src/records.mjs';
import { execFileSync } from 'node:child_process';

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

test('the owner opens cut0:revoked on the board like any lane, with the lanes each kept read was folded from', async () => {
  d.store.db.prepare("INSERT INTO call_reads (lane, asset, heir, whole, ranges, calls, first, last, folded, folded_count) VALUES (?, ?, ?, 1, '[]', 9, 't1', 't2', ?, 9)")
    .run(REVOKED, assetOf(9), REVOKED, JSON.stringify(Array.from({ length: 8 }, (_, i) => `run-${i + 1}`)));
  const r = await boardGet(d, `/api/board/lanes/${REVOKED}`);
  assert.equal(r.status, 200, r.text);
  assert.deepEqual(r.json.pruned.reads.map((x) => [x.asset, x.calls, x.folded.length, x.folded_count]), [[assetOf(9), 9, 8, 9]]);
  assert.equal((await boardGet(d, '/api/board/lanes/cut0:nobody')).status, 422, 'no other name of cut0\'s is a lane');
});

test('a minted budget is at most the minter\'s own, a lane other than the lead holds a few live lanes, and no agent takes the lead\'s role', async () => {
  const revoke = (token, body) => request(`${d.api}/api/tokens/revoke`, { method: 'POST', body, headers: bearer(token) });
  const sub = (await mintAs(d.leadToken, { lane: 'small', scopes: ['tokens', 'read'], budget: { calls_per_minute: 50, posts_per_hour: 5 } })).json.token;
  const big = await mintAs(sub, { lane: 'small-big', scopes: ['tokens', 'read'], budget: { calls_per_minute: 999999999, posts_per_hour: 999999999, claims_per_hour: 999999999 } });
  assert.equal(big.status, 201, big.text);
  assert.deepEqual(big.json.budget, { posts_per_hour: 5, claims_per_hour: 20000, calls_per_minute: 50, activity_bytes: 64 * 1024 * 1024 });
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

test('a file holds at most HOLD_RANGES ranges: an agent\'s hold that would give it more is refused, and the owner\'s holds the whole file', async () => {
  const clip = path.join(footage, 'holds.mp4');
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc=size=64x36:rate=10:d=4', '-f', 'lavfi', '-i', 'sine=d=4', '-shortest', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', clip]);
  const ranges = (n, from = 0) => Array.from({ length: n }, (_, k) => [from + k * 0.02, from + k * 0.02 + 0.01]);
  d.store.createProject(DAEMON, { id: 'holds' });
  const lane = (await mintAs(d.leadToken, { lane: 'holder', scopes: ['post'] })).json.token;
  const made = { how: 'script', basis: 'judged', rough: true, silent: false, unseen: 'nothing' };
  const post = (hold, title) => tool(d, lane, 'board_post', { project: 'holds', kind: 'preview', title, made, media: [{ path: clip, hold }] });
  const many = await post(ranges(HOLD_RANGES + 1), 'many');
  assert.equal(many.status, 422, many.text);
  assert.match(many.json.problems[0].fix, new RegExp(`at most ${HOLD_RANGES} ranges`));
  assert.equal((await post(ranges(40), 'forty')).status, 201);
  const more = await post(ranges(40, 2), 'forty more');
  assert.equal(more.status, 422, more.text);
  assert.match(more.json.problems[0].fix, /hold the whole file/);
  const { id } = await contentId(clip);
  d.store.recordAsset(extractorActor('probe', 'ffprobe', 'test'), 'holds', { id, path: fs.realpathSync(clip), type: 'video', probe: { type: 'video', duration: 4 } });
  assert.equal(d.store.holdOf(id, fs.realpathSync(clip)).length, 40, 'what was held stays');
  assert.equal(mergeHolds(ranges(40), ranges(40, 2)), true, 'more than that counts as the whole file');
  const owned = d.store.ownerHold({ asset: id, hold: ranges(40, 2) }, { proof: 'session' });
  assert.equal(d.store.holdOf(id, fs.realpathSync(clip)), true, 'the owner\'s hold past them holds the whole file');
  assert.equal(JSON.parse(d.store.events(owned.id - 1, 1)[0].payload).hold, true, 'and is kept as the whole file, not as its ranges');
  const one = path.join(footage, 'one-hold.mp4');
  fs.copyFileSync(clip, one);
  fs.appendFileSync(one, Buffer.alloc(16));
  const other = (await contentId(one)).id;
  d.store.recordAsset(extractorActor('probe', 'ffprobe', 'test'), 'holds', { id: other, path: fs.realpathSync(one), type: 'video', probe: { type: 'video', duration: 4 } });
  d.store.ownerHold({ asset: other, hold: ranges(HOLD_RANGES + 1) }, { proof: 'session' });
  assert.equal(d.store.holdOf(other, null), true, 'so is one hold of more ranges than that');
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

// What lanes hold in the activity log: their rows (not the runner's state rows, which no share
// or total counts), their prunes and their kept reads.
const STATE = "via = 'runner' AND tool IN ('run_start', 'run_ready', 'run_plan', 'run_go', 'run_answer', 'run_end', 'run_pick')";
const heldBy = (s, lanes) => lanes.reduce((n, l) => n + s.db.prepare(`SELECT coalesce(sum(length(CAST(args AS BLOB)) + coalesce(length(CAST(result AS BLOB)), 0)
  + coalesce(length(CAST(refusal AS BLOB)), 0) + coalesce(length(CAST(client AS BLOB)), 0) + coalesce(length(CAST(lane AS BLOB)), 0)
  + length(CAST(via AS BLOB)) + length(CAST(tool AS BLOB)) + 100), 0) AS b FROM calls WHERE lane IS ? AND NOT (${STATE})`).get(l).b
  + s.db.prepare('SELECT count(*) * 100 AS b FROM call_prunes WHERE lane IS ?').get(l).b
  + s.db.prepare('SELECT coalesce(sum(length(CAST(ranges AS BLOB)) + length(CAST(folded AS BLOB)) + 100), 0) AS b FROM call_reads WHERE lane = ?').get(l ?? '').b, 0);
const refusedBy = (s, lane, at) => s.activity.record({ time: at, ctx: { lane }, tool: 'nosuchtool', args: { pad: 'q'.repeat(7900) }, ms: 1,
  error: Object.assign(new Error('refused'), { name: 'Refusal', status: 404, problems: [{ field: 'tool', fix: 'no tool nosuchtool' }] }) });

test('a minting tree shares its head\'s share of the activity log: lanes minted, flooded and revoked in turn hold no more than it', () => {
  const s = openStore(path.join(tmpDir('limits-tree'), 'cut0.db'), { activityBytes: 1024 * 1024 });
  const share = 256 * 1024;
  s.mintToken(agentActor('lead'), { lane: 'cycler', scopes: ['tokens', 'read'], budget: { activity_bytes: share } });
  s.mintToken(agentActor('lead'), { lane: 'bystander', scopes: ['read'] });
  const at = (k) => new Date(Date.UTC(2026, 0, 1, 0, 0, 0, k)).toISOString();
  let k = 0;
  const quiet = Array.from({ length: 10 }, () => refusedBy(s, 'bystander', at(k++)));
  const lanes = [];
  for (let round = 0; round < 6; round++) {
    const now = Array.from({ length: 4 }, (_, i) => `cycler-${round}-${i}`);
    for (const lane of now) s.mintToken(agentActor('cycler'), { lane, scopes: ['read'], budget: { activity_bytes: share } });
    for (let n = 0; n < 40; n++) for (const lane of now) refusedBy(s, lane, at(k++));
    for (const lane of now) s.revokeTokens(agentActor('cycler'), { lane });
    lanes.push(...now);
  }
  const tree = ['cycler', ...lanes];
  assert.ok(heldBy(s, tree) <= share + 16 * 1024, `the tree holds ${heldBy(s, tree)} bytes of its ${share}`);
  assert.ok(s.db.prepare('SELECT count(*) AS n FROM call_prunes').get().n > 0, 'the tree was pruned');
  assert.deepEqual(s.db.prepare("SELECT id FROM calls WHERE lane = 'bystander' ORDER BY id").all().map((r) => r.id), quiet, 'a lane of another tree keeps every row');
  // A revoked lane with no rows left gives its prunes to its tree's head, so the prunes stay as many as the lanes that still hold rows.
  const emptied = lanes.filter((l) => !s.db.prepare('SELECT 1 FROM calls WHERE lane = ?').get(l));
  assert.ok(emptied.length > 0);
  assert.deepEqual(s.db.prepare(`SELECT DISTINCT lane FROM call_prunes WHERE lane IN (${emptied.map(() => '?').join(', ')})`).all(...emptied), []);
  const head = s.db.prepare("SELECT kind, rows FROM call_prunes WHERE lane = 'cycler'").all();
  assert.deepEqual(head.map((r) => r.kind), ['refused']);
  assert.ok(head[0].rows >= emptied.length * 40, 'the head\'s prune counts the rows of the lanes folded into it');
  s.close();
});

test('the activity log holds at most its total: past it, revoked lanes go first, oldest first, then the largest tree', () => {
  const s = openStore(path.join(tmpDir('limits-total'), 'cut0.db'), { activityBytes: 1024 * 1024, activityTotal: 512 * 1024 });
  const at = (k) => new Date(Date.UTC(2026, 0, 1, 0, 0, 0, k)).toISOString();
  let k = 0;
  for (const lane of ['gone-1', 'gone-2', 'big', 'small-1', 'small-2']) s.mintToken(agentActor('lead'), { lane, scopes: ['read'] });
  for (let n = 0; n < 12; n++) refusedBy(s, 'gone-1', at(k++));
  for (let n = 0; n < 12; n++) refusedBy(s, 'gone-2', at(k++));
  for (const lane of ['gone-1', 'gone-2']) s.revokeTokens(agentActor('lead'), { lane });
  const small = { 'small-1': [], 'small-2': [] };
  for (let n = 0; n < 12; n++) for (const lane of Object.keys(small)) small[lane].push(refusedBy(s, lane, at(k++)));
  let big = 0;
  while (!s.db.prepare("SELECT 1 FROM call_prunes WHERE lane = 'big'").get()) { refusedBy(s, 'big', at(k++)); big++; }
  assert.ok(big > 20, 'big was pruned only once the revoked lanes were gone');
  for (const lane of ['gone-1', 'gone-2']) assert.equal(s.db.prepare('SELECT count(*) AS n FROM calls WHERE lane = ?').get(lane).n, 0, `${lane} went first`);
  for (const [lane, ids] of Object.entries(small)) assert.deepEqual(s.db.prepare('SELECT id FROM calls WHERE lane = ? ORDER BY id').all(lane).map((r) => r.id), ids, `${lane} is not touched`);
  for (let n = 0; n < 200; n++) refusedBy(s, 'big', at(k++));
  assert.ok(heldBy(s, ['gone-1', 'gone-2', 'big', 'small-1', 'small-2']) <= 512 * 1024 + 16 * 1024);
  s.close();
});

test('a read is kept as read only when it succeeded, by what it returned, and a lane\'s prunes count in its share and stay few', () => {
  const s = openStore(path.join(tmpDir('limits-reads'), 'cut0.db'), { activityBytes: 64 * 1024 });
  const at = (k) => new Date(Date.UTC(2026, 0, 1, 0, 0, 0, k)).toISOString();
  let k = 0;
  const asset = (n) => `a${n.toString(16).padStart(16, '0')}`;
  const no = Object.assign(new Error('no such asset'), { name: 'Refusal', status: 404, problems: [{ field: 'uri', fix: 'no asset.' }] });
  const refusedRead = s.activity.record({ time: at(k++), ctx: { lane: 'reader' }, tool: 'read', args: { uri: `cut0://range/${asset(1)}/900-1` }, error: no, ms: 1 });
  assert.deepEqual(s.activity.get(refusedRead).records.list, [], 'a refused read read nothing');
  const range = s.activity.record({ time: at(k++), ctx: { lane: 'reader' }, tool: 'read', args: { uri: `cut0://range/${asset(2)}/1-3` },
    result: { uri: `cut0://range/${asset(2)}/1s-3s`, asset: asset(2), in_s: 1, out_s: 2.5 }, ms: 1 });
  assert.deepEqual(s.activity.get(range).records.list.map((r) => ({ ...r })), [{ record: asset(2), change: 'read', kind: 'range 1-2.5' }]);
  for (let n = 10; n < 3000; n++) {
    s.activity.record({ time: at(k++), ctx: { lane: 'reader' }, tool: 'read', args: { uri: `cut0://asset/${asset(n)}`, pad: 'p'.repeat(400) },
      result: { uri: `cut0://asset/${asset(n)}`, asset: { id: asset(n) } }, ms: 1 });
  }
  const prunes = s.db.prepare("SELECT kind FROM call_prunes WHERE lane = 'reader'").all();
  assert.deepEqual(prunes.map((p) => p.kind).sort(), ['args', 'refused', 'rows'], 'one prune of each kind, each new one holding the last');
  // Every asset it read stays kept, past its share (but the one read in the newest row, which no
  // prune takes): what it holds over its share is its rows, pruned.
  const kept = s.activity.profile('reader').pruned.reads;
  assert.deepEqual([kept.length, kept[0].asset, kept.at(-1).asset], [1 + 2989, asset(2), asset(2998)]);
  assert.ok(s.db.prepare("SELECT count(*) AS n FROM calls WHERE lane = 'reader'").get().n <= 2, 'its rows went');
  assert.equal(s.activity.profile('reader').bytes, heldBy(s, ['reader']));
  s.close();
});

test('a row counts the bytes of its lane, its way in and its tool name, as kept', () => {
  const file = path.join(tmpDir('limits-names'), 'cut0.db');
  let s = openStore(file);
  // Names of 200 three-byte characters, kept as 120 of them: 360 bytes each.
  const wide = '\u4e00'.repeat(200);
  const lane = wide.slice(0, 120);
  s.activity.external({ key: 'wide-1', time: new Date().toISOString(), lane: wide, via: 'claude-code', tool: wide, args: { command: 'x' } });
  const row = s.db.prepare('SELECT args, result, tool FROM calls WHERE lane = ?').get(lane);
  assert.equal(Buffer.byteLength(row.tool), 360);
  const bytes = Buffer.byteLength(row.args) + Buffer.byteLength(row.result ?? '') + 360 + 360 + Buffer.byteLength('claude-code') + 100;
  assert.deepEqual([s.activity.profile(lane).bytes, heldBy(s, [lane])], [bytes, bytes]);
  s.close();
  // Counted again from the rows when the log opens, the same.
  s = openStore(file);
  assert.equal(s.activity.profile(lane).bytes, bytes);
  s.close();
});

// A lane's read of one asset, whole or of a range, through the door.
const readBy = (s, lane, at, a, range = null) => s.activity.record({ time: at, ctx: { lane }, tool: 'read', args: { uri: `cut0://asset/${a}`, pad: 'p'.repeat(400) }, ms: 1,
  result: range ? { uri: `cut0://range/${a}/${range[0]}s-${range[1]}s`, asset: a, in_s: range[0], out_s: range[1] } : { uri: `cut0://asset/${a}`, asset: { id: a } } });
const assetOf = (n) => `a${n.toString(16).padStart(16, '0')}`;

test('a lane keeps every asset it read, whatever it reads after and whatever its share, and so does its head once it folds in', () => {
  const s = openStore(path.join(tmpDir('limits-keep'), 'cut0.db'), { activityBytes: 64 * 1024 });
  const at = (k) => new Date(Date.UTC(2026, 0, 1, 0, 0, 0, k)).toISOString();
  let k = 0;
  const video = assetOf(1);
  const kept = (lane) => s.activity.profile(lane).pruned.reads.map((r) => r.asset);
  const others = [assetOf(2), assetOf(3), assetOf(4)];
  s.mintToken(agentActor('lead'), { lane: 'reader', scopes: ['read'] });
  readBy(s, 'reader', at(k++), video);
  readBy(s, 'reader', at(k++), video, [1, 2]);
  for (let n = 0; n < 600; n++) readBy(s, 'reader', at(k++), others[n % 3]);
  const rowsOf = (lane) => s.db.prepare("SELECT count(*) AS n FROM calls c JOIN call_records r ON r.call = c.id WHERE c.lane = ? AND r.record = ?").get(lane, video).n;
  assert.equal(rowsOf('reader'), 0, 'its reads of the video were pruned');
  assert.deepEqual(kept('reader'), [video, ...others]);
  const v = s.activity.profile('reader').pruned.reads[0];
  assert.deepEqual([v.whole, v.ranges, v.calls], [true, [[1, 2]], 2]);
  assert.deepEqual(s.activity.list({ record: video }).pruned_reads.map((r) => r.lane), ['reader']);
  // A lane revoked, its rows pruned first in its tree, gives what it read to its head.
  s.mintToken(agentActor('lead'), { lane: 'boss', scopes: ['tokens', 'read'] });
  s.mintToken(agentActor('boss'), { lane: 'kid', scopes: ['read'] });
  readBy(s, 'kid', at(k++), video, [5, 6]);
  s.revokeTokens(agentActor('boss'), { lane: 'kid' });
  for (let n = 0; n < 600; n++) readBy(s, 'boss', at(k++), others[n % 3]);
  assert.equal(s.db.prepare("SELECT count(*) AS n FROM calls WHERE lane = 'kid'").get().n, 0, 'the revoked lane went first');
  assert.deepEqual(kept('boss'), [video, ...others]);
  assert.deepEqual(s.activity.profile('boss').pruned.reads[0].ranges, [[5, 6]]);
  assert.deepEqual(s.activity.list({ record: video }).pruned_reads.map((r) => r.lane), ['boss', 'reader']);
  s.close();
});

test('revoked heads with no rows left fold into one lane: one prune of each kind and one kept read an asset, however many heads', () => {
  const s = openStore(path.join(tmpDir('limits-heads'), 'cut0.db'), { activityBytes: 1024 * 1024, activityTotal: 512 * 1024 });
  const at = (k) => new Date(Date.UTC(2026, 0, 1, 0, 0, 0, k)).toISOString();
  let k = 0;
  const heads = Array.from({ length: 60 }, (_, i) => `head-${i}`);
  for (const [i, lane] of heads.entries()) {
    s.mintToken(agentActor('lead'), { lane, scopes: ['read'] });
    readBy(s, lane, at(k++), assetOf(1 + (i % 5)), [i, i + 1]);
    refusedBy(s, lane, at(k++));
    s.revokeTokens(agentActor('lead'), { lane });
  }
  s.mintToken(agentActor('lead'), { lane: 'work', scopes: ['read'] });
  const placed = (table) => s.db.prepare(`SELECT DISTINCT lane FROM ${table} WHERE lane LIKE 'head-%'`).all();
  const left = () => s.db.prepare("SELECT count(*) AS n FROM calls WHERE lane LIKE 'head-%'").get().n + placed('call_prunes').length + placed('call_reads').length;
  for (let n = 0; n < 400 && left(); n++) refusedBy(s, 'work', at(k++));
  assert.deepEqual([placed('call_prunes'), placed('call_reads')], [[], []], 'nothing stays with a revoked head');
  const folded = s.db.prepare('SELECT kind, rows FROM call_prunes WHERE lane = ? ORDER BY kind').all(REVOKED);
  assert.deepEqual(folded.map((p) => [p.kind, p.rows]), [['args', 60], ['refused', 60], ['rows', 60]]);
  const reads = s.activity.list({ record: assetOf(1) }).pruned_reads.filter((r) => r.lane === REVOKED);
  assert.equal(reads.length, 1, 'one kept read of each asset');
  assert.equal(reads[0].calls, 12);
  // It names the first 8 lanes folded into it, and how many there were.
  assert.deepEqual([reads[0].folded, reads[0].folded_count], [['head-0', 'head-5', 'head-10', 'head-15', 'head-20', 'head-25', 'head-30', 'head-35'], 12]);
  assert.equal(s.db.prepare('SELECT count(*) AS n FROM call_reads WHERE lane = ?').get(REVOKED).n, 5);
  s.close();
});

test('a revoked run folds once only its state rows are left, and the runner\'s state rows count in no share or total', () => {
  const s = openStore(path.join(tmpDir('limits-runs'), 'cut0.db'), { activityBytes: 1024 * 1024, activityTotal: 512 * 1024 });
  const at = (k) => new Date(Date.UTC(2026, 0, 1, 0, 0, 0, k)).toISOString();
  let k = 0;
  const state = (lane, tool) => s.activity.external({ key: `${lane}:${tool}`, time: at(k++), lane, via: 'runner', tool, project: 'demo', args: { text: 's'.repeat(30000) } });
  const runs = Array.from({ length: 20 }, (_, i) => `run-${i + 1}`);
  for (const [i, run] of runs.entries()) {
    s.mintToken(DAEMON, { lane: run, scopes: ['read'] });
    state(run, 'run_start');
    readBy(s, run, at(k++), assetOf(1 + (i % 5)), [i, i + 1]);
    refusedBy(s, run, at(k++));
    state(run, 'run_end');
    s.revokeTokens(DAEMON, { lane: run });
  }
  s.mintToken(agentActor('lead'), { lane: 'work', scopes: ['read'] });
  const lead = Array.from({ length: 20 }, () => s.activity.record({ time: at(k++), ctx: { lane: 'lead' }, tool: 'find', args: { text: 'x' }, ms: 1 }));
  const placed = (table) => s.db.prepare(`SELECT count(*) AS n FROM ${table} WHERE lane LIKE 'run-%'`).get().n;
  const rest = () => s.db.prepare(`SELECT count(*) AS n FROM calls WHERE lane LIKE 'run-%' AND NOT (${STATE})`).get().n + placed('call_prunes') + placed('call_reads');
  for (let n = 0; n < 400 && rest(); n++) refusedBy(s, 'work', at(k++));
  assert.equal(rest(), 0, 'each run gave its prunes and kept reads to cut0:revoked');
  assert.equal(s.db.prepare(`SELECT count(*) AS n FROM calls WHERE ${STATE}`).get().n, 40, 'and kept its state rows');
  assert.equal(s.db.prepare('SELECT count(*) AS n FROM call_reads WHERE lane = ?').get(REVOKED).n, 5);
  assert.deepEqual(s.db.prepare("SELECT id FROM calls WHERE lane = 'lead' ORDER BY id").all().map((r) => r.id), lead, 'the lead keeps every row');
  assert.equal(s.activity.profile('run-1').bytes, 0, 'state rows are not counted');
  s.close();
});

test('a fold moves at most FOLD_ROWS prunes and kept reads in one call; later calls move the rest', () => {
  const file = path.join(tmpDir('limits-batch'), 'cut0.db');
  let s = openStore(file);
  const heads = ['big-1', 'big-2', 'big-3'];
  for (const lane of heads) {
    s.mintToken(agentActor('lead'), { lane, scopes: ['read'] });
    s.revokeTokens(agentActor('lead'), { lane });
  }
  // What each would hold after its rows were pruned: one prune and a kept read of each of 1,500 assets.
  const keep = s.db.prepare("INSERT INTO call_reads (lane, asset, heir, whole, ranges, calls, first, last) VALUES (?, ?, ?, 1, '[]', 1, 't1', 't2')");
  s.db.exec('BEGIN');
  for (const lane of heads) {
    s.db.prepare("INSERT INTO call_prunes (time, lane, kind, upto, rows, bytes, heir) VALUES ('t', ?, 'rows', 1, 10, 1000, ?)").run(lane, REVOKED);
    for (let n = 0; n < 1500; n++) keep.run(lane, assetOf(n + 1), REVOKED);
  }
  s.db.exec('COMMIT');
  s.close();
  s = openStore(file, { activityTotal: 256 * 1024 });
  const left = () => s.db.prepare("SELECT count(*) AS n FROM call_reads WHERE lane LIKE 'big-%'").get().n + s.db.prepare("SELECT count(*) AS n FROM call_prunes WHERE lane LIKE 'big-%'").get().n;
  const moved = [];
  for (let k = 0, was = left(); was && k < 100; k++, was = left()) {
    s.activity.record({ time: new Date(Date.UTC(2026, 0, 1, 0, 0, k)).toISOString(), ctx: { lane: 'work' }, tool: 'find', args: { text: 'x' }, ms: 1 });
    moved.push(was - left());
  }
  assert.equal(left(), 0, 'every kept read moved');
  assert.ok(moved.length > 1 && moved.every((n) => n > 0 && n <= FOLD_ROWS), `moved ${moved.join(', ')}`);
  const r = s.db.prepare('SELECT count(*) AS n, min(calls) AS calls, min(folded_count) AS folded FROM call_reads WHERE lane = ?').get(REVOKED);
  assert.deepEqual([r.n, r.calls, r.folded], [1500, 3, 3]);
  s.close();
});

test('a call folds as much as its measured cost allows: about FOLD_MS of it, at most FOLD_ROWS', () => {
  // Three revoked heads with a prune and 1,500 kept reads each, and a clock that says each row
  // moved takes perRow ms.
  const drain = (perRow) => {
    const db = new DatabaseSync(path.join(tmpDir('limits-cost'), 'cut0.db'));
    db.exec(CALLS);
    const t0 = new Date(0).toISOString();
    const heads = ['big-1', 'big-2', 'big-3'];
    const tokens = heads.map((lane, i) => ({ lane, by: 'cut0.daemon', revoked: true, revokedAt: new Date(i).toISOString(), budget: {}, time: t0 }));
    const keep = db.prepare("INSERT INTO call_reads (lane, asset, heir, whole, ranges, calls, first, last) VALUES (?, ?, ?, 1, '[]', 1, 't1', 't2')");
    db.exec('BEGIN');
    for (const lane of heads) {
      db.prepare("INSERT INTO call_prunes (time, lane, kind, upto, rows, bytes, heir) VALUES ('t', ?, 'rows', 1, 10, 1000, ?)").run(lane, REVOKED);
      for (let n = 0; n < 1500; n++) keep.run(lane, assetOf(n + 1), REVOKED);
    }
    db.exec('COMMIT');
    const left = () => db.prepare("SELECT count(*) AS n FROM call_reads WHERE lane LIKE 'big-%'").get().n + db.prepare("SELECT count(*) AS n FROM call_prunes WHERE lane LIKE 'big-%'").get().n;
    const all = left();
    const act = createActivity(db, { tokens: () => tokens, tokensAt: () => 1 }, { totalBytes: 256 * 1024, clock: () => (all - left()) * perRow });
    const moved = [];
    for (let k = 0, was = all; was && k < 400; k++, was = left()) {
      act.record({ time: new Date(Date.UTC(2026, 0, 1, 0, 0, k)).toISOString(), ctx: { lane: 'work', via: 'http' }, tool: 'find', args: { text: 'x' }, ms: 1 });
      moved.push(was - left());
    }
    assert.equal(left(), 0, 'every kept read moved');
    db.close();
    return moved;
  };
  // Slow rows: after the first call, each moves about FOLD_MS of them.
  const slow = drain(0.1);
  const fit = FOLD_MS / 0.1;
  assert.ok(slow.slice(1).every((n) => n <= fit * 1.1) && slow.slice(1, -1).every((n) => n >= fit * 0.7), `moved ${slow.join(', ')}`);
  // Fast rows: each call moves more, up to FOLD_ROWS.
  const fast = drain(0.001);
  assert.ok(fast.every((n) => n <= FOLD_ROWS) && Math.max(...fast) >= FOLD_ROWS * 0.95, `moved ${fast.join(', ')}`);
});

test('a call after more lanes wait to fold folds no more than the last call that folded, however cheap the calls between', () => {
  // Two heads with 1,500 kept reads each, the first revoked; a clock that says each kept read moved
  // takes 0.1 ms and anything else nothing.
  const db = new DatabaseSync(path.join(tmpDir('limits-refold'), 'cut0.db'));
  db.exec(CALLS);
  const t0 = new Date(0).toISOString();
  const keep = db.prepare("INSERT INTO call_reads (lane, asset, heir, whole, ranges, calls, first, last) VALUES (?, ?, ?, 1, '[]', 1, 't1', 't2')");
  db.exec('BEGIN');
  for (const [i, lane] of ['big-1', 'big-2'].entries()) for (let n = 0; n < 1500; n++) keep.run(lane, assetOf(i * 1500 + n + 1), REVOKED);
  db.exec('COMMIT');
  let tokens = [{ lane: 'big-1', by: 'cut0.daemon', revoked: true, revokedAt: new Date(1).toISOString(), budget: {}, time: t0 },
    { lane: 'big-2', by: 'cut0.daemon', revoked: false, budget: {}, time: t0 }];
  let at = 1;
  const left = (lane) => db.prepare('SELECT count(*) AS n FROM call_reads WHERE lane = ?').get(lane).n;
  const moved = () => 3000 - left('big-1') - left('big-2');
  const act = createActivity(db, { tokens: () => tokens, tokensAt: () => at }, { maxBytes: 16 * 1024, totalBytes: 256 * 1024, clock: () => moved() * 0.1 });
  // Each call's own lane is over its share, so every call prunes a little.
  let k = 0;
  const call = () => {
    const was = moved();
    act.record({ time: new Date(Date.UTC(2026, 0, 1, 0, 0, k++)).toISOString(), ctx: { lane: 'work', via: 'http' }, tool: 'find', args: { text: 'x'.repeat(4000) }, ms: 1 });
    return moved() - was;
  };
  while (left('big-1') && k < 100) call();
  assert.equal(left('big-1'), 0, 'the first head folded');
  // Cheap calls: no fold waits.
  for (let n = 0; n < 20; n++) assert.equal(call(), 0);
  tokens = tokens.map((t) => (t.lane === 'big-2' ? { ...t, revoked: true, revokedAt: new Date(2).toISOString() } : t));
  at++;
  const fit = FOLD_MS / 0.1;
  const next = call();
  assert.ok(next > 0 && next <= fit * 1.1, `the first call after moved ${next}, the last fold sized for about ${fit}`);
  db.close();
});

test('a first fold of costly multi-range reads starts capped at 200 weighted units even after fast cheap folds', () => {
  const db = new DatabaseSync(path.join(tmpDir('limits-weight'), 'cut0.db'));
  db.exec(CALLS);
  const t0 = new Date(0).toISOString();
  const keep = db.prepare('INSERT INTO call_reads (lane, asset, heir, whole, ranges, calls, first, last, folded, folded_count) VALUES (?, ?, ?, ?, ?, 1, \'t1\', \'t2\', ?, ?)');
  const heavyRanges = JSON.stringify(Array.from({ length: 16 }, (_, j) => [100000 + j * 1000, 100500 + j * 1000]));
  const heavyFolded = JSON.stringify(Array.from({ length: 8 }, (_, j) => `older-revoked-lane-${j}`));
  db.exec('BEGIN');
  for (let n = 0; n < 2000; n++) keep.run('cheap-1', assetOf(n + 1), REVOKED, 1, '[]', '[]', 0);
  for (let n = 0; n < 1000; n++) keep.run('heavy-1', assetOf(n + 1), REVOKED, 0, heavyRanges, heavyFolded, 8);
  db.exec('COMMIT');
  let tokens = [
    { lane: 'cheap-1', by: 'cut0.daemon', revoked: true, revokedAt: new Date(1).toISOString(), budget: {}, time: t0 },
    { lane: 'heavy-1', by: 'cut0.daemon', revoked: false, budget: {}, time: t0 },
  ];
  let at = 1;
  const left = (lane) => db.prepare('SELECT count(*) AS n FROM call_reads WHERE lane = ?').get(lane).n;
  let fakeMs = 0;
  const act = createActivity(db, { tokens: () => tokens, tokensAt: () => at }, { maxBytes: 16 * 1024, totalBytes: 256 * 1024, clock: () => (fakeMs += 0.001) });
  let k = 0;
  const call = () => {
    const before = left('heavy-1');
    act.record({ time: new Date(Date.UTC(2026, 0, 1, 0, 0, k++)).toISOString(), ctx: { lane: 'work', via: 'http' }, tool: 'find', args: { text: 'x' }, ms: 1 });
    return before - left('heavy-1');
  };
  // Drain cheap-1 fast so foldUnits rises to FOLD_ROWS (800).
  while (left('cheap-1') && k < 50) call();
  assert.equal(left('cheap-1'), 0);
  // Now revoke heavy-1: its first fold must start capped and weighted by read bytes, never ~800 costly reads at once.
  tokens = tokens.map((t) => (t.lane === 'heavy-1' ? { ...t, revoked: true, revokedAt: new Date(2).toISOString() } : t));
  at++;
  const firstHeavy = call();
  assert.ok(firstHeavy > 0 && firstHeavy <= 100, `first heavy fold moved ${firstHeavy} reads (expected <= 100 weighted units)`);
  while (left('heavy-1') && k < 200) call();
  assert.equal(left('heavy-1'), 0, 'all heavy reads folded cleanly');
  db.close();
});

test('a kept read joins its closest ranges down to 16, however many it is given', () => {
  // 20,000 ranges of one asset, from 1,250 reads of 16 each, some overlapping.
  const reads = Array.from({ length: 1250 }, (_, i) => ({ asset: assetOf(1), whole: false, calls: 1, first: 't1', last: 't2',
    ranges: Array.from({ length: 16 }, (_, j) => { const s = ((i * 16 + j) * 7919) % 100000; return [s, s + 1 + ((i + j) % 9)]; }) }));
  const [m] = readsOf([], reads);
  assert.equal(m.ranges.length, 16);
  const all = reads.flatMap((r) => r.ranges).sort((a, b) => a[0] - b[0]);
  for (const [a, b] of all) assert.ok(m.ranges.some(([x, y]) => x <= a && y >= b), `[${a}, ${b}] is kept`);
  // The gaps between the kept ranges are the largest of the gaps between the ranges given.
  const joined = [];
  for (const x of all) { const l = joined.at(-1); if (l && x[0] <= l[1]) l[1] = Math.max(l[1], x[1]); else joined.push([...x]); }
  const gaps = joined.slice(1).map((x, i) => x[0] - joined[i][1]).sort((a, b) => b - a);
  assert.deepEqual(m.ranges.slice(1).map((x, i) => x[0] - m.ranges[i][1]).sort((a, b) => b - a), gaps.slice(0, 15));
  assert.equal(m.calls, 1250);
});

test('past its total the log prunes revoked lanes the one revoked longest ago first, not the one just revoked', () => {
  const s = openStore(path.join(tmpDir('limits-revoked'), 'cut0.db'), { activityBytes: 1024 * 1024, activityTotal: 512 * 1024 });
  const at = (k) => new Date(Date.UTC(2026, 0, 1, 0, 0, 0, k)).toISOString();
  let k = 0;
  for (const lane of ['early', 'late', 'big']) s.mintToken(agentActor('lead'), { lane, scopes: ['read'] });
  const late = Array.from({ length: 12 }, () => refusedBy(s, 'late', at(k++)));
  for (let n = 0; n < 12; n++) refusedBy(s, 'early', at(k++));
  s.revokeTokens({ ...agentActor('lead'), time: new Date(Date.now() - 7200000).toISOString() }, { lane: 'early' });
  s.revokeTokens({ ...agentActor('lead'), time: new Date(Date.now() - 3600000).toISOString() }, { lane: 'late' });
  const ids = (lane) => s.db.prepare('SELECT id FROM calls WHERE lane = ? ORDER BY id').all(lane).map((r) => r.id);
  while (ids('early').length === 12) refusedBy(s, 'big', at(k++));
  assert.deepEqual(ids('late'), late, 'the lane revoked last, with the older rows, is not touched');
  s.close();
});

test('past its total the log prunes the largest tree only down to the next largest, and the lead\'s and the owner\'s own sessions last', () => {
  const pad = 'v'.repeat(7900);
  for (const victim of ['victim', 'lead', 'claude-code:owner01']) {
    const s = openStore(path.join(tmpDir('limits-level'), 'cut0.db'), { activityBytes: 4 * 1024 * 1024, activityTotal: 1024 * 1024 });
    let k = 0;
    const external = (lane) => s.activity.external({ key: `k${k++}`, time: new Date(Date.UTC(2026, 0, 1, 0, 0, 0, k)).toISOString(), lane, via: 'claude-code', tool: 'Bash', args: { command: pad } });
    const door = (lane) => s.activity.record({ time: new Date(Date.UTC(2026, 0, 1, 0, 0, 0, k++)).toISOString(), ctx: { lane }, tool: 'find', args: { pad }, ms: 1 });
    const rows = (lane) => s.db.prepare('SELECT count(*) AS n FROM calls WHERE lane = ?').get(lane).n;
    const bytes = (lane) => heldBy(s, [lane]);
    for (let n = 0; n < 60; n++) (victim.startsWith('claude-code:') ? external : door)(victim);
    // Subagent lanes, each a tree of its own, each kept just under the victim.
    const lanes = Array.from({ length: 3 }, (_, i) => `claude-code:attack01.agent0${i}`);
    for (let n = 0; n < 400; n++) {
      const l = lanes.find((x) => bytes(x) + 8200 < bytes(victim));
      if (!l) break;
      external(l);
    }
    assert.ok(s.db.prepare('SELECT count(*) AS n FROM call_prunes').get().n > 0, `${victim}: the log went past its total`);
    if (victim === 'victim') {
      const most = Math.max(...lanes.map(bytes));
      assert.ok(bytes(victim) >= most - 16 * 1024, `${victim} holds ${bytes(victim)}, the largest subagent ${most}`);
    } else assert.equal(rows(victim), 60, `${victim} keeps every row while other lanes can be pruned`);
    assert.ok(heldBy(s, [victim, ...lanes]) <= 1024 * 1024 + 16 * 1024);
    s.close();
  }
});

test('a prune or a kept read goes only where it stays held: into a newer one of its own lane, or of its heir once its lane is empty', () => {
  const s = openStore(path.join(tmpDir('limits-heir'), 'cut0.db'));
  const A = assetOf(7);
  const prune = (lane, rows, heir) => Number(s.db.prepare("INSERT INTO call_prunes (time, lane, kind, upto, rows, bytes, heir) VALUES ('t', ?, 'rows', 1, ?, ?, ?)").run(lane, rows, rows * 100, heir).lastInsertRowid);
  const keep = (lane, heir, whole, ranges, calls = 1) => s.db.prepare("INSERT INTO call_reads (lane, asset, heir, whole, ranges, calls, first, last) VALUES (?, ?, ?, ?, ?, ?, 't1', 't2')").run(lane, A, heir, whole, JSON.stringify(ranges), calls);
  const refused = (sql) => assert.throws(() => s.db.exec(sql), /append-only/, sql);
  const old = prune('emptied', 5, 'boss');
  prune('other', 9, 'boss');
  refused(`DELETE FROM call_prunes WHERE id = ${old}`);
  prune('boss', 9, REVOKED);
  s.db.exec(`DELETE FROM call_prunes WHERE id = ${old}`);
  keep('emptied', 'boss', 1, [[1, 2], [5, 6]], 3);
  refused(`DELETE FROM call_reads WHERE lane = 'emptied'`);
  keep('boss', REVOKED, 0, [[1, 6]], 3);
  refused(`DELETE FROM call_reads WHERE lane = 'emptied'`);
  for (const sql of ["UPDATE call_reads SET ranges = '[[1,2]]' WHERE lane = 'boss'", "UPDATE call_reads SET calls = 1 WHERE lane = 'boss'",
    "UPDATE call_reads SET heir = 'x' WHERE lane = 'boss'", "UPDATE call_reads SET last = 't0' WHERE lane = 'boss'"]) refused(sql);
  s.db.exec("UPDATE call_reads SET whole = 1, ranges = '[[0,7]]' WHERE lane = 'boss'");
  refused(`DELETE FROM call_reads WHERE lane = 'emptied'`);
  s.db.exec(`UPDATE call_reads SET folded = '["emptied"]', folded_count = 1 WHERE lane = 'boss'`);
  refused("UPDATE call_reads SET folded_count = 0 WHERE lane = 'boss'");
  s.db.exec(`DELETE FROM call_reads WHERE lane = 'emptied'`);
  // A lane with rows keeps its prunes and reads, and a row goes only once the assets it read are kept.
  const row = s.activity.record({ time: 't', ctx: { lane: 'busy' }, tool: 'read', args: { uri: `cut0://asset/${A}` }, result: { uri: `cut0://asset/${A}`, asset: { id: A } }, ms: 1 });
  s.activity.record({ time: 't', ctx: { lane: 'busy' }, tool: 'find', args: {}, ms: 1 });
  prune('busy', 1, REVOKED);
  refused(`DELETE FROM calls WHERE id = ${row}`);
  keep('busy', 'boss', 1, []);
  refused(`DELETE FROM call_reads WHERE lane = 'busy'`);
  s.db.exec(`DELETE FROM calls WHERE id = ${row}`);
  s.close();
});

test('a run lane keeps the runner\'s own rows whole however its agent floods it, so a run still waits for the owner\'s pick', () => {
  const s = openStore(path.join(tmpDir('limits-run'), 'cut0.db'), { activityBytes: 64 * 1024 });
  s.createProject(DAEMON, { id: 'film' });
  // Reasons wait for the pick here: the owner has turned "reasons before the pick" off.
  { const o = s.ownerBegin([{ op: 'setting', project: 'film', name: 'reasons.before_pick', value: false }]); s.ownerFinish({ challenge: o.challenge, events: o.events }); }
  const at = (k) => new Date(Date.UTC(2026, 0, 1, 0, 0, 0, k)).toISOString();
  let k = 0;
  const runner = (tool, args) => s.activity.external({ key: `run-1:${tool}`, time: at(k++), lane: 'run-1', via: 'runner', tool, project: 'film', args });
  runner('run_start', { run: 'run-1', project: 'film', title: 'Tighten the opening', ask: 'x'.repeat(400) });
  runner('run_end', { run: 'run-1', project: 'film', status: 'choose', summary: 'y'.repeat(400) });
  const reply = { options: [{ version: 1 }, { version: 2 }] };
  assert.equal(runWaits(s, 'film', 'run-1', reply), true);
  // The run's agent floods its lane through the door until its oldest rows go.
  const pruned = () => s.db.prepare("SELECT kind FROM call_prunes WHERE lane = 'run-1' AND kind = 'rows'").all().length;
  while (!pruned()) s.activity.record({ time: at(k++), ctx: { lane: 'run-1' }, tool: 'find', args: { text: 'z'.repeat(3000) }, ms: 1 });
  const own = s.db.prepare("SELECT tool, args FROM calls WHERE lane = 'run-1' AND via = 'runner' ORDER BY id").all().map((r) => [r.tool, JSON.parse(r.args)]);
  assert.deepEqual(own.map(([t, a]) => [t, a.title ?? a.status]), [['run_start', 'Tighten the opening'], ['run_end', 'choose']]);
  assert.equal(runWaits(s, 'film', 'run-1', reply), true, 'the run still waits for the owner\'s pick');
  assert.ok(s.activity.profile('run-1').bytes <= 64 * 1024 + 8 * 1024, 'the rest of the lane is pruned as any other');
  s.close();
});

test('each lane keeps its own share of the activity log: only a lane over it is pruned, refused rows first, then arguments, then rows, with its reads kept', () => {
  const file = path.join(tmpDir('limits-prune'), 'cut0.db');
  const share = 100 * 1024;
  let s = openStore(file, { activityBytes: share });
  const A = 'a0123456789abcdef';
  const at = (k) => new Date(Date.UTC(2026, 0, 1, 0, 0, 0, k)).toISOString();
  let k = 0;
  const find = (lane, extra = {}) => s.activity.record({ time: at(k++), ctx: { lane }, tool: 'find', args: { text: `${k} ${'z'.repeat(3000)}` }, ms: 1, ...extra });
  const read = (lane, uri, result) => s.activity.record({ time: at(k++), ctx: { lane }, tool: 'read', args: { uri, pad: 'r'.repeat(1500) }, result: { uri, ...result }, ms: 1 });
  const refused = (lane) => s.activity.record({ time: at(k++), ctx: { lane }, tool: 'nosuchtool', args: { pad: 'q'.repeat(3000) }, ms: 1,
    error: Object.assign(new Error('refused'), { name: 'Refusal', status: 404, problems: [{ field: 'tool', fix: 'no tool nosuchtool' }] }) });
  const rows = (lane) => s.db.prepare('SELECT * FROM calls WHERE lane = ? ORDER BY id').all(lane);
  const kinds = () => s.db.prepare('SELECT kind FROM call_prunes ORDER BY id').all().map((r) => r.kind);
  // A quiet lane, and lanes that each stay just under their share however much they hold in all.
  const quiet = [];
  for (let n = 0; n < 20; n++) quiet.push(find('quiet', { events: [{ id: 1000 + n, kind: 'claim', ref: `c${1000 + n}` }] }));
  for (let l = 0; l < 6; l++) for (let n = 0; n < 28; n++) find(`near-${l}`);
  assert.deepEqual(kinds(), [], 'no lane under its share is pruned');
  // A lane that reads an asset and a range of it, is refused a few times, then floods.
  const ext = s.activity.external({ key: 'session-1:tool-1', time: at(k++), lane: 'claude-code:abcd1234', via: 'claude-code', tool: 'Read', args: { file_path: { withheld: 'path' } } });
  const readAt = [at(k), at(k + 1)];
  const seen = [read('flood', `cut0://asset/${A}`, { asset: { id: A } }), read('flood', `cut0://range/${A}/24000/24000-48048/24000`, { asset: A, in_s: 1, out_s: 2.002 })];
  const no = Array.from({ length: 8 }, () => refused('flood'));
  assert.ok(s.activity.link(no[0], ext));
  const made = [find('flood', { events: [{ id: 5000, kind: 'claim', ref: 'c5000' }] })];
  while (!kinds().length) made.push(find('flood'));
  // First the refused rows that wrote nothing go, and their links; every other row is whole.
  assert.deepEqual(kinds(), ['refused']);
  assert.ok(rows('flood').filter((r) => r.status >= 400).length < no.length);
  assert.ok(rows('flood').every((r) => r.status >= 400 || !JSON.parse(r.args).cut));
  while (rows('flood').some((r) => r.status >= 400)) made.push(find('flood'));
  assert.equal(s.activity.get(ext).link, undefined, 'a refused row pruned takes its link with it');
  // Then the oldest rows keep their tool, time, status and records, with their arguments cut to size and hash.
  while (!kinds().includes('args')) made.push(find('flood'));
  const first = s.activity.get(seen[0]);
  assert.deepEqual([first.tool, first.status, first.args.cut, first.args.bytes, { ...first.records.list[0] }], ['read', 200, true, Buffer.byteLength(JSON.stringify({ uri: `cut0://asset/${A}`, pad: 'r'.repeat(1500) })), { record: A, change: 'read', kind: null }]);
  // Then whole rows, oldest first; the assets and ranges they read are kept, one kept read an asset.
  while (!kinds().includes('rows') || rows('flood')[0].id <= seen[1]) made.push(find('flood'));
  assert.deepEqual(s.db.prepare('SELECT * FROM call_reads').all().map((r) => ({ ...r })),
    [{ lane: 'flood', asset: A, heir: REVOKED, whole: 1, ranges: '[[1,2.002]]', calls: 2, first: readAt[0], last: readAt[1], folded: '[]', folded_count: 0 }]);
  const listed = s.activity.list({ record: A });
  assert.deepEqual(listed.pruned_reads.map((r) => [r.lane, r.asset, r.whole, r.ranges]), [['flood', A, true, [[1, 2.002]]]]);
  assert.deepEqual(s.activity.profile('flood').pruned.reads.map((r) => [r.asset, r.calls]), [[A, 2]]);
  assert.ok(s.activity.profile('flood').bytes <= share, 'the lane is within its share');
  assert.deepEqual(rows('quiet').map((r) => r.id), quiet, 'the quiet lane keeps every row');
  assert.deepEqual(rows('claude-code:abcd1234').map((r) => r.id), [ext]);
  assert.equal(s.activity.external({ key: 'session-1:tool-1', time: at(k++), lane: 'claude-code:abcd1234', via: 'claude-code', tool: 'Read' }), null, 'a connector does not add a kept key again');
  // Ids keep growing, and nothing else may delete or change a row.
  const next = find('flood');
  assert.ok(next > made.at(-1));
  const firstKept = rows('flood')[0].id;
  for (const sql of ["DELETE FROM calls WHERE lane = 'quiet'", `DELETE FROM calls WHERE id = ${next}`, `UPDATE calls SET args = '{"cut":true}' WHERE id = ${next}`,
    `UPDATE calls SET args = '{}' WHERE id = ${firstKept}`, `UPDATE calls SET status = 1 WHERE id = ${firstKept}`, `UPDATE calls SET args = '{"cut":true}' WHERE id = ${quiet[0]}`,
    'DELETE FROM call_records', 'DELETE FROM call_prunes', 'UPDATE call_prunes SET upto = 1e9', 'DELETE FROM call_keys',
    'DELETE FROM call_reads', "UPDATE call_reads SET ranges = '[]'", 'UPDATE call_reads SET whole = 0', `UPDATE call_reads SET heir = 'quiet'`]) {
    assert.throws(() => s.db.exec(sql), /append-only/, sql);
  }
  // A refused-rows prune covers only refused rows that wrote nothing.
  const lastRefused = s.db.prepare("SELECT max(upto) AS u FROM call_prunes WHERE kind = 'refused'").get().u;
  assert.ok(lastRefused > seen[1], 'it reached past rows it did not remove');
  s.db.exec("INSERT INTO call_prunes (time, lane, kind, upto, rows, bytes, heir) VALUES ('x', 'quiet', 'refused', 1000000, 0, 0, 'x')");
  assert.throws(() => s.db.exec(`DELETE FROM calls WHERE id = ${quiet[0]}`), /append-only/);
  s.close();
  // A database with the earlier triggers gets these at open; a lane whose token gives a smaller share is pruned to it.
  const db = new DatabaseSync(file);
  db.exec("DROP TRIGGER calls_no_update; CREATE TRIGGER calls_no_update BEFORE UPDATE ON calls BEGIN SELECT RAISE(ABORT, 'the activity log is append-only'); END;");
  db.close();
  s = openStore(file, { activityBytes: share });
  assert.match(s.db.prepare("SELECT sql FROM sqlite_master WHERE name = 'calls_no_update'").get().sql, /UPDATE OF id/);
  s.mintToken(DAEMON, { lane: 'near-0', scopes: ['read'], budget: { activity_bytes: 64 * 1024 } });
  find('near-0');
  assert.ok(s.activity.profile('near-0').bytes <= 64 * 1024, `near-0 holds ${s.activity.profile('near-0').bytes}`);
  assert.equal(s.activity.profile('near-0').share, 64 * 1024);
  assert.ok(rows('near-1').length === 28, 'the other lanes are not touched');
  s.close();
});

// A frame lookup service on its own: one still with an empty prints file, and a tool that holds
// each lookup until the test lets it go.
function lookups({ check } = {}) {
  const dir = tmpDir('limits-lookup');
  const dataDir = path.join(dir, 'data');
  const folder = path.join(dir, 'Footage');
  fs.mkdirSync(folder, { recursive: true });
  fs.mkdirSync(dataDir);
  const still = path.join(folder, 'still.png');
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=c=gray:size=32x18', '-frames:v', '1', still]);
  const store = openStore(path.join(dataDir, 'cut0.db'));
  store.createProject(DAEMON, { id: 'film' });
  store.addFolder(DAEMON, 'film', { path: folder });
  const id = 'a0123456789abcdef';
  store.recordAsset(extractorActor('probe', 'ffprobe', 'test'), 'film', { id, path: still, type: 'image', probe: { type: 'image', width: 32, height: 18 } });
  fs.mkdirSync(path.join(dataDir, 'prints'), { recursive: true });
  fs.writeFileSync(printsFile(dataDir, id), Buffer.concat([Buffer.from('C0FP', 'latin1'), Buffer.alloc(28)]));
  const started = [];
  const waiting = [];
  const work = () => (fs.existsSync(path.join(dataDir, 'work')) ? fs.readdirSync(path.join(dataDir, 'work')).length : 0);
  const extractor = { lookup: async ({ query }) => { started.push({ query: query.image, work: work() }); await new Promise((r) => waiting.push(r)); return { answer: null, entries: 0, ms: 1 }; } };
  const frames = createFrameLookup({ store, extractor, dataDir, sourceOf: (project, a) => store.assetPaths(a, project)[0]?.path, check });
  const picture = `data:image/png;base64,${fs.readFileSync(still).toString('base64')}`;
  const turn = async () => { while (!waiting.length) await new Promise((r) => setImmediate(r)); waiting.shift()(); };
  return { store, frames, folder, still, id, started, turn, picture, work };
}
const settled = (p) => p.then((v) => ({ ok: v }), (e) => ({ status: e.status, fix: e.problems?.[0]?.fix }));

test('a lookup reads each picture only where the kernel puts the file opened: inside the folders lookups read', async () => {
  const away = lookups({ check: { pathOf: async () => path.join(os.tmpdir(), 'elsewhere.png'), roots: () => [] } });
  // Each answer, or that its picture was read and looked up (the test's tool then waits for its turn).
  const answer = async (image) => {
    let done = false;
    const looked = (async () => { while (!done && !away.started.length) await new Promise((r) => setImmediate(r)); return { looked: true }; })();
    const out = await Promise.race([settled(away.frames.forAgent({ project: 'film', image }, { lane: 'a' })), looked]);
    done = true;
    return out;
  };
  for (const image of [{ path: away.still }, { asset: away.id }]) {
    const r = await answer(image);
    assert.ok(!r.looked && !('ok' in r), `a picture by ${Object.keys(image)[0]} is refused before it is read: ${JSON.stringify(r)}`);
  }
  assert.deepEqual(away.started, [], 'nothing was looked up');
  away.store.close();
});

test('frame lookups wait in a bounded line: a few per lane and in all, the owner\'s first, each picture read only at its turn', async () => {
  const f = lookups();
  const order = [];
  const answered = (who) => (v) => { order.push(who); return v; };
  const ask = (lane) => settled(f.frames.forAgent({ project: 'film', image: f.picture }, { lane }).then(answered(lane)));
  const own = () => settled(f.frames.lookup({ project: 'film', image: f.picture }, { owner: true }).then(answered('owner')));
  const lanes = ['a', 'b', 'c', 'd', 'e', 'f'];
  const first = [];
  for (let k = 0; k < WAIT_ALL; k++) first.push(ask(lanes[Math.floor(k / WAIT_LANE)]));
  const third = await ask('a');
  assert.equal(third.status, 429, 'over the cap of one lane');
  assert.match(third.fix, /wait/i);
  const full = await ask(lanes.at(-1));
  assert.equal(full.status, 429, 'over the cap of every lane together');
  const mine = own();
  // One runs; every other picture waits in memory, none in the work folder.
  while (!f.started.length) await new Promise((r) => setImmediate(r));
  assert.equal(f.started[0].work, 1, 'only the running lookup\'s picture is written');
  await f.turn();
  while (f.started.length < 2) await new Promise((r) => setImmediate(r));
  for (let k = 1; k <= WAIT_ALL; k++) await f.turn();
  const results = await Promise.all([...first, mine]);
  assert.ok(results.every((r) => r.ok), JSON.stringify(results.filter((r) => !r.ok)));
  assert.ok(f.started.every((s) => s.work === 1), JSON.stringify(f.started));
  assert.equal(f.started.length, WAIT_ALL + 1);
  assert.deepEqual(order.slice(0, 2), ['a', 'owner'], 'the owner\'s lookup is next after the one running');
  assert.equal(f.work(), 0, 'every picture is gone after its lookup');
  f.store.close();
});

test('a {path} picture gets one answer for a missing file, one outside, one not media, one unreadable and one held', async () => {
  const f = lookups();
  const outside = path.join(path.dirname(f.folder), 'outside.png');
  fs.copyFileSync(f.still, outside);
  fs.writeFileSync(path.join(f.folder, 'notes.png'), 'plain text');
  const held = path.join(f.folder, 'held.png');
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=c=white:size=32x18', '-frames:v', '1', held]);
  f.store.hold(OWNER, { path: fs.realpathSync(held), hold: true, project: 'film' });
  fs.writeFileSync(path.join(f.folder, 'broken.mov'), 'not a movie');
  const answers = [];
  for (const p of [path.join(f.folder, 'nothing.png'), outside, path.join(f.folder, 'notes.png'), held, path.join(f.folder, 'nothing.mov'), path.join(f.folder, 'broken.mov')]) {
    const r = await settled(f.frames.forAgent({ project: 'film', image: { path: p, t: 1 } }, { lane: 'a' }));
    answers.push(`${r.status} ${r.fix}`);
  }
  assert.equal(new Set(answers).size, 1, answers.join('\n'));
  f.store.close();
});

test('a file named inside a project folder is read only where the folder\'s scan goes, or at a path an asset has', async () => {
  const f = lookups();
  const png = (rel, c = 'gray') => {
    const p = path.join(f.folder, rel);
    fs.mkdirSync(path.dirname(p), { recursive: true });
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', `color=c=${c}:size=32x18`, '-frames:v', '1', p]);
    return p;
  };
  f.store.enqueueJob({ project: 'film', ref: f.folder, kind: 'scan', data: { folder: f.folder, skip: ['Skip Me'], derived: false } });
  const unseen = ['.private/a.png', '.b.png', 'Old.fcpbundle/c.png', 'proxies/d.png', 'Skip Me/e.png'].map((r) => png(r));
  const known = png('thumbs/known.png', 'black');
  f.store.recordAsset(extractorActor('probe', 'ffprobe', 'test'), 'film', { id: (await contentId(known)).id, path: known, type: 'image', probe: { type: 'image', width: 32, height: 18 } });
  const seen = [png('Day 1/ok.png'), known];
  // Each answer, letting a lookup that reaches Vision through.
  const ask = async (p) => {
    let over = false;
    const r = settled(f.frames.forAgent({ project: 'film', image: { path: p } }, { lane: 'a' })).finally(() => { over = true; });
    const n = f.started.length;
    while (!over && f.started.length === n) await new Promise((x) => setImmediate(x));
    if (!over) await f.turn();
    return r;
  };
  const nowhere = await ask(path.join(f.folder, 'nothing.png'));
  for (const p of unseen) assert.deepEqual(await ask(p), nowhere, p);
  for (const p of seen) assert.ok((await ask(p)).ok, p);
  assert.deepEqual(f.started.map((x) => x.query), seen);
  f.store.close();
  // A post the same way, in the daemon: a hidden file of a project folder is no file it can use.
  const folder = path.join(tmpDir('limits-scan'), 'Shoot');
  fs.mkdirSync(path.join(folder, '.private'), { recursive: true });
  d.store.createProject(DAEMON, { id: 'shoot' });
  d.store.addFolder(DAEMON, 'shoot', { path: folder });
  for (const rel of ['.private/x.png', 'ok.png']) execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=c=red:size=32x18', '-frames:v', '1', path.join(folder, rel)]);
  const lane = (await mintAs(d.leadToken, { lane: 'scan-poster', scopes: ['post'] })).json.token;
  const made = { how: 'script', basis: 'judged', rough: true, silent: true, unseen: 'no sound' };
  const post = (rel) => tool(d, lane, 'board_post', { project: 'shoot', kind: 'preview', title: 'look', made, media: [{ path: path.join(folder, rel) }] });
  const [hidden, missing] = [await post('.private/x.png'), await post('nothing.png')];
  assert.deepEqual([hidden.status, hidden.json.problems], [missing.status, missing.json.problems]);
  const ok = await post('ok.png');
  assert.equal(ok.status, 201, ok.text);
});
