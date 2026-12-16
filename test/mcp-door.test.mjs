// The door over MCP: revision 2026-07-28 (per-request metadata, headers, server/discover) and the
// 2025-11-25 handshake as a fallback; find, read and propose; scopes; and the output filter that
// keeps class N (paths, file names, held words) out of every result and class P (transcripts) out
// unless the owner shares speech.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { tmpDir, makeMedia, startTestDaemon, request, ownerPost, tool, mint, bearer, waitFor } from './helpers.mjs';
import { extractorActor } from '../src/store.mjs';
import { MODERN } from '../src/mcp.mjs';

let d;
let dir;
let folder;
let tok;
let readOnly;
const P = 'io.modelcontextprotocol/';
const modernMeta = { [`${P}protocolVersion`]: MODERN, [`${P}clientCapabilities`]: {}, [`${P}clientInfo`]: { name: 'test-client', version: '1.0' } };
let nextId = 1;

function mcp(token, method, params = {}, { meta = modernMeta, headers } = {}) {
  const body = { jsonrpc: '2.0', id: nextId++, method, params: meta ? { ...params, _meta: meta } : params };
  const h = { ...bearer(token), accept: 'application/json, text/event-stream' };
  if (meta?.[`${P}protocolVersion`]) Object.assign(h, { 'mcp-protocol-version': meta[`${P}protocolVersion`], 'mcp-method': method });
  if (method === 'tools/call') h['mcp-name'] = params.name;
  if (method === 'resources/read') h['mcp-name'] = params.uri;
  return request(`${d.api}/mcp`, { method: 'POST', body, headers: { ...h, ...headers } });
}
const call = async (token, name, args) => {
  const r = await mcp(token, 'tools/call', { name, arguments: args });
  assert.equal(r.status, 200, r.text);
  return r.json.result;
};

before(async () => {
  dir = tmpDir('mcp');
  // File names that must never reach an agent.
  folder = path.join(dir, 'Private Folder Name');
  const made = await makeMedia(path.join(dir, 'gen'), ['clip30.mp4', 'tone.wav', 'still.jpg']);
  fs.mkdirSync(folder);
  fs.copyFileSync(made['clip30.mp4'], path.join(folder, 'zebra-crossing-secret.mp4'));
  fs.copyFileSync(made['tone.wav'], path.join(folder, 'quiet-hum-secret.wav'));
  fs.copyFileSync(made['still.jpg'], path.join(dir, 'outside-roots-secret.jpg'));
  d = await startTestDaemon('mcp', { dataDir: path.join(dir, 'data') });
  tok = await mint(d, 'lane-a');
  readOnly = await mint(d, 'lane-r', ['read']);
  const r = await tool(d, d.leadToken, 'ingest', { project: 'demo', folder });
  assert.equal(r.status, 200, r.text);
  await waitFor(() => { const j = d.store.jobSummary('demo'); return j.total > 1 && j.idle; }, { timeoutMs: 120000 });
});
after(async () => { await d?.stop(); });

test('2026-07-28: server/discover, tools/list and results carry resultType and serverInfo', async () => {
  const r = await mcp(tok, 'server/discover');
  assert.equal(r.status, 200);
  assert.equal(r.json.result.resultType, 'complete');
  assert.deepEqual(r.json.result.supportedVersions, [MODERN, '2025-11-25']);
  assert.equal(r.json.result._meta[`${P}serverInfo`].name, 'cut0');
  assert.match(r.json.result.instructions, /propose/);
  const list = await mcp(tok, 'tools/list');
  const names = list.json.result.tools.map((t) => t.name);
  assert.deepEqual(names, ['find', 'read', 'frame_lookup', 'propose', 'brief', 'board_post', 'board_inbox', 'lane_checkpoint', 'lane_resume', 'export_fcpxml', 'preview', 'listen', 'film_parts']);
  assert.ok(!names.includes('relay'), 'relay needs the relay scope');
  const ro = await mcp(readOnly, 'tools/list');
  assert.deepEqual(ro.json.result.tools.map((t) => t.name), ['find', 'read', 'frame_lookup', 'brief', 'board_inbox', 'lane_resume', 'preview']);
  const t = await mcp(tok, 'resources/templates/list');
  assert.ok(t.json.result.resourceTemplates.some((x) => x.uriTemplate === 'cut0://range/{asset}/{in}-{out}'));
});

test('2026-07-28: missing metadata, unsupported versions, header mismatches and unknown methods are refused as the spec says', async () => {
  const noCaps = await mcp(tok, 'tools/list', {}, { meta: { [`${P}protocolVersion`]: MODERN } });
  assert.equal(noCaps.status, 400);
  assert.equal(noCaps.json.error.code, -32602);
  const future = await mcp(tok, 'tools/list', {}, { meta: { ...modernMeta, [`${P}protocolVersion`]: '2099-01-01' } });
  assert.equal(future.status, 400);
  assert.equal(future.json.error.code, -32022);
  assert.deepEqual(future.json.error.data.supported, [MODERN, '2025-11-25']);
  const header = await mcp(tok, 'tools/list', {}, { headers: { 'mcp-protocol-version': '2025-11-25' } });
  assert.equal(header.status, 400);
  assert.equal(header.json.error.code, -32020);
  const method = await mcp(tok, 'tools/list', {}, { headers: { 'mcp-method': 'tools/call' } });
  assert.equal(method.json.error.code, -32020);
  const name = await mcp(tok, 'tools/call', { name: 'find', arguments: {} }, { headers: { 'mcp-name': 'read' } });
  assert.equal(name.json.error.code, -32020);
  const b64 = await mcp(tok, 'tools/call', { name: 'find', arguments: { text: 'held' } }, { headers: { 'mcp-name': `=?base64?${Buffer.from('find').toString('base64')}?=` } });
  assert.equal(b64.status, 200);
  const unknown = await mcp(tok, 'prompts/list');
  assert.equal(unknown.status, 404);
  assert.equal(unknown.json.error.code, -32601);
  const missing = await mcp(tok, 'resources/read', { uri: 'cut0://claim/c999999' });
  assert.equal(missing.json.error.code, -32602);
  assert.equal(missing.json.error.data.uri, 'cut0://claim/c999999');
});

test('2025-11-25 fallback: initialize, then tools and resources in that revision', async () => {
  const init = await mcp(tok, 'initialize', { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'old', version: '1' } }, { meta: null });
  assert.equal(init.json.result.protocolVersion, '2025-11-25');
  assert.equal(init.json.result.serverInfo.name, 'cut0');
  const older = await mcp(tok, 'initialize', { protocolVersion: '2025-03-26', capabilities: {} }, { meta: null });
  assert.equal(older.json.result.protocolVersion, '2025-03-26');
  const note = await request(`${d.api}/mcp`, { method: 'POST', body: { jsonrpc: '2.0', method: 'notifications/initialized' }, headers: bearer(tok) });
  assert.equal(note.status, 202);
  const list = await mcp(tok, 'tools/list', {}, { meta: null, headers: { 'mcp-protocol-version': '2025-11-25' } });
  assert.ok(list.json.result.tools.length >= 8);
  assert.equal(list.json.result.resultType, undefined);
  const res = await mcp(tok, 'resources/read', { uri: 'cut0://projects' }, { meta: null });
  assert.ok(JSON.parse(res.json.result.contents[0].text).projects.some((p) => p.id === 'demo'));
  const missing = await mcp(tok, 'resources/read', { uri: 'cut0://claim/c999999' }, { meta: null });
  assert.equal(missing.json.error.code, -32002);
});

test('find, read and propose: an agent finds a measurement, reads a range, and proposes a claim on it', async () => {
  const found = (await call(tok, 'find', { text: 'loudness', project: 'demo' })).structuredContent;
  assert.ok(found.count >= 1, JSON.stringify(found));
  const assets = (await call(tok, 'find', { project: 'demo', type: 'asset' })).structuredContent.items;
  assert.equal(assets.length, 2);
  const video = assets.find((a) => a.line.startsWith('video'));
  const asset = (await call(tok, 'read', { uri: video.uri })).structuredContent;
  assert.ok(asset.moments.length >= 1);
  assert.ok(asset.observations.some((o) => o.name === 'loudness.summary'));
  const m = asset.moments[0];
  const range = (await call(tok, 'read', { uri: m.uri })).structuredContent;
  assert.ok(range.loudness && range.motion && range.vision, JSON.stringify(range).slice(0, 300));
  const res = await call(tok, 'propose', { project: 'demo', model: 'test-model-1', claims: [{ subject: m.uri, predicate: 'story.role', value: 'opening', confidence: 0.6, basis: 'judged', evidence: [m.id] }] });
  assert.equal(res.isError, false);
  const [c] = res.structuredContent.ids;
  const claim = d.store.getClaim(c);
  assert.equal(claim.author, 'lane-a');
  assert.equal(claim.tool, 'test-model-1');
  const back = (await call(tok, 'find', { text: 'opening', project: 'demo' })).structuredContent.items;
  assert.ok(back.some((i) => i.id === c));
  // The owner's verdict comes back in the inbox, and an agent cannot write one.
  const v = await ownerPost(d, 'verdict', { target: c, verdict: 'edit', value: 'cold open' });
  assert.equal(v.status, 201);
  const box = (await call(tok, 'board_inbox', {})).structuredContent;
  assert.ok(box.items.some((i) => i.type === 'verdict' && i.claim === c && i.value === 'cold open'));
  const refused = await call(tok, 'propose', { project: 'demo', claims: [{ subject: 'project', predicate: 'pick', value: 1, status: 'accepted' }] });
  assert.equal(refused.isError, true);
  assert.match(refused.content[0].text, /status/);
  // A read-only token does not see propose at all.
  const ro = await mcp(readOnly, 'tools/call', { name: 'propose', arguments: { project: 'demo', claims: [{ subject: 'project', predicate: 'pick', value: 1 }] } });
  assert.equal(ro.json.error.code, -32602);
  const api = await tool(d, readOnly, 'propose', { project: 'demo', claims: [{ subject: 'project', predicate: 'pick', value: 1 }] });
  assert.equal(api.status, 403);
});

// Every string the door must never send: the data folder, the media folder, every file path and file name.
const secrets = () => [d.dataDir, folder, path.basename(folder), 'zebra-crossing-secret', 'quiet-hum-secret', 'outside-roots-secret', path.join(dir, 'outside-roots-secret.jpg'), ...d.store.allPaths(), ...d.store.allMediaPaths()];
const assertClean = (label, out) => {
  const text = JSON.stringify(out);
  for (const s of secrets()) assert.ok(!text.includes(s), `${label} carried ${s}`);
};

test('class N never appears in any tool result or resource; a post from outside the roots is refused like a missing file', async () => {
  const made = { how: 'script', basis: 'judged', rough: true, silent: true, unseen: 'none' };
  const outside = await call(tok, 'board_post', { project: 'demo', kind: 'preview', title: 'a still from outside', made, media: [{ path: path.join(dir, 'outside-roots-secret.jpg') }] });
  const missing = await call(tok, 'board_post', { project: 'demo', kind: 'preview', title: 'a still from outside', made, media: [{ path: path.join(dir, 'no-such-file.jpg') }] });
  assert.equal(outside.isError, true);
  assert.equal(outside.content[0].text, missing.content[0].text);
  assertClean('board_post refusal', outside);
  const p = await call(tok, 'board_post', { project: 'demo', kind: 'preview', title: 'a clip from the folder', made, media: [{ path: path.join(folder, 'zebra-crossing-secret.mp4') }] });
  assert.equal(p.isError, false, JSON.stringify(p));
  assertClean('board_post', p);
  const uris = ['cut0://projects', 'cut0://project/demo', `cut0://post/${p.structuredContent.id}`];
  for (const a of d.store.listAssets('demo')) {
    uris.push(`cut0://asset/${a.id}`);
    if (a.type !== 'image') uris.push(`cut0://range/${a.id}/0-1`);
  }
  for (const o of d.store.listObservations({ project: 'demo' })) uris.push(`cut0://observation/${o.id}`, `cut0://run/${o.run}`);
  for (const x of d.store.listExports('demo')) uris.push(`cut0://export/${x.id}`);
  let n = 0;
  for (const uri of uris) {
    assertClean(uri, await call(tok, 'read', { uri }));
    assertClean(`resource ${uri}`, (await mcp(tok, 'resources/read', { uri })).json);
    n++;
  }
  assert.ok(n > 20, `read ${n} addresses`);
  for (const args of [{ text: 'secret' }, { text: 'zebra' }, { text: 'held' }, { project: 'demo', type: 'observation' }, { project: 'demo', type: 'asset' }, { project: 'demo', type: 'post' }]) {
    assertClean(`find ${JSON.stringify(args)}`, await call(tok, 'find', args));
  }
  assertClean('lane_resume', await call(tok, 'lane_resume', {}));
  assertClean('board_inbox', await call(tok, 'board_inbox', { after: 0 }));
  const x = await call(tok, 'export_fcpxml', { project: 'demo', name: 'filter check', ranges: [d.store.listObservations({ project: 'demo', name: 'segment.moment' })[0].id] });
  assert.equal(x.isError, false, JSON.stringify(x));
  assertClean('export_fcpxml', x);
  assertClean('tools/list', (await mcp(tok, 'tools/list')).json);
  // A refusal that would echo a path has it blanked.
  const bad = await call(d.leadToken, 'ingest', { project: 'demo', folder: path.join(folder, 'zebra-crossing-secret.mp4') });
  assert.equal(bad.isError, true);
  assertClean('refusal', bad);
});

test('ingest progress while a scan runs names no folder', async () => {
  const job = d.store.enqueueJob({ project: 'demo', ref: folder, kind: 'scan', data: { folder } });
  d.store.startJob(job.id);
  try {
    const r = await call(tok, 'read', { uri: 'cut0://project/demo' });
    assert.equal(r.isError, false, JSON.stringify(r.content));
    assert.ok(r.structuredContent.ingest.running.some((j) => j.kind === 'scan' && j.ref === undefined));
    assertClean('project while scanning', r);
    const st = await request(`${d.api}/api/status`, { headers: bearer(tok) });
    assert.equal(st.status, 200, st.text);
    assertClean('status while scanning', st.json);
  } finally {
    d.store.finishJob(job.id, 'done');
  }
});

test('a claim that looks like a path or file name is refused by its shape; if one gets in anyway, that field is blanked', async () => {
  for (const value of [`see ${folder}/zebra-crossing-secret.mp4`, 'zebra-crossing-secret.mp4', '/Volumes/someone/Movies/x.mov']) {
    const p = await call(tok, 'propose', { project: 'demo', claims: [{ subject: 'project', predicate: 'note', value }] });
    assert.equal(p.isError, true, value);
    assert.match(p.content[0].text, /asset id/);
    assertClean('propose refusal', p);
  }
  // A bug that writes a long path past the door: the line view cuts it short, the guard still sees it.
  d.store.propose({ actor: 'lane-a', type: 'agent' }, 'demo', [{ subject: 'project', predicate: 'note', value: `see ${folder}/zebra-crossing-secret.mp4` }]);
  const r = await call(tok, 'find', { project: 'demo', type: 'claim', predicate: 'note' });
  assert.equal(r.isError, false);
  assert.ok(r.structuredContent.items.some((i) => i.line === '[withheld: path]'), JSON.stringify(r.structuredContent));
  assertClean('withheld', r);
  // Unexpected errors are scrubbed the same way before they are sent.
  const scrubbed = d.door.scrub(`ENOENT: no such file, open '${folder}/zebra-crossing-secret.mp4' and /Volumes/x/y.mov`);
  assertClean('scrub', scrubbed);
  assert.ok(!scrubbed.includes('/Volumes/x'));
  assert.match(scrubbed, /^ENOENT: no such file, open '/);
});

test('class P (transcript lines) reaches agents only after the owner shares speech; held words (N) never', async () => {
  const asset = d.store.listAssets('demo', { type: 'video' })[0];
  const run = d.store.startRun(extractorActor('speech', 'SpeechTranscriber', 'test'), 'demo', { asset: asset.id });
  d.store.observe(run, [
    { name: 'speech.text', about: { asset: asset.id, in: '0', out: '1' }, value: { text: 'shared words here' }, text: 'shared words here', class: 'P' },
    { name: 'speech.text', about: { asset: asset.id, in: '2', out: '3' }, value: { text: 'held words here' }, text: 'held words here', class: 'N' },
  ]);
  const read = async () => JSON.stringify((await call(tok, 'read', { uri: `cut0://asset/${asset.id}` })).structuredContent);
  const find = async (text) => (await call(tok, 'find', { text, project: 'demo' })).structuredContent.count;
  let a = await read();
  assert.ok(!a.includes('shared words here'));
  assert.match(a, /withheld/);
  assert.equal(await find('shared'), 0);
  assert.equal((await ownerPost(d, 'setting', { project: 'demo', name: 'share.speech', value: true })).status, 201);
  a = await read();
  assert.ok(a.includes('shared words here'));
  assert.ok(!a.includes('held words here'));
  assert.equal(await find('shared'), 1);
  assert.equal(await find('held words'), 0);
  // An agent cannot share speech itself.
  const s = await request(`${d.api}/api/owner/setting`, { method: 'POST', body: { project: 'demo', name: 'share.speech', value: false }, headers: bearer(tok) });
  assert.equal(s.status, 403);
});

test('write tools refuse unknown fields with 422 and list additionalProperties: false in MCP schemas', async () => {
  const asset = d.store.listAssets('demo', { type: 'video' })[0].id;
  // Create a scene + branch so nested tests reach field checks cleanly.
  const seed = await tool(d, tok, 'propose', {
    project: 'demo',
    branches: [{ scene: 'Opening', label: 'v1', rationale: 'seed', ranges: [{ asset, in: 0, out: 1 }] }],
  });
  assert.equal(seed.status, 201, seed.text);
  const branch = seed.json.records.branches[0];
  const scene = d.store.sceneFor('demo', 'opening').id;

  const expectUnknown = async (token, name, args, wantField) => {
    const r = await tool(d, token, name, args);
    assert.equal(r.status, 422, `${name} (${wantField}): got ${r.status} ${r.text}`);
    const p = r.json.problems.find((x) => x.field === wantField);
    assert.ok(p, `${name}: expected problem on ${wantField}, got ${JSON.stringify(r.json.problems)}`);
    assert.equal(p.code, 'unknown-field', `${name} (${wantField}): ${JSON.stringify(p)}`);
    assert.match(p.fix, /Accepted fields:/, `${name} (${wantField}): ${p.fix}`);
  };

  // propose: top, claim, claim range subject, claim scene subject, branch, branch range, version_states, scenes, threads, prior_routes
  await expectUnknown(tok, 'propose', { project: 'demo', claims: [{ subject: 'project', predicate: 'p', value: 1 }], bogus: 1 }, 'bogus');
  await expectUnknown(tok, 'propose', { project: 'demo', claims: [{ subject: 'project', predicate: 'p', value: 1, bogus: 1 }] }, 'claims[0].bogus');
  await expectUnknown(tok, 'propose', { project: 'demo', claims: [{ subject: { asset, in: 0, out: 1, bogus: 1 }, predicate: 'p', value: 1 }] }, 'claims[0].subject.bogus');
  await expectUnknown(tok, 'propose', { project: 'demo', claims: [{ subject: { scene, bogus: 1 }, predicate: 'p', value: 1 }] }, 'claims[0].subject.bogus');
  await expectUnknown(tok, 'propose', { project: 'demo', branches: [{ scene: 'opening', label: 'v2', rationale: 'x', ranges: [{ asset, in: 0, out: 1 }], bogus: 1 }] }, 'branches[0].bogus');
  await expectUnknown(tok, 'propose', { project: 'demo', branches: [{ scene: 'opening', label: 'v2', rationale: 'x', ranges: [{ asset, in: 0, out: 1, bogus: 1 }] }] }, 'branches[0].ranges[0].bogus');
  await expectUnknown(tok, 'propose', { project: 'demo', version_states: [{ branch, state: 'done', bogus: 1 }] }, 'version_states[0].bogus');
  await expectUnknown(tok, 'propose', { project: 'demo', scenes: [{ action: 'add', name: 'Later', reason: 'r', bogus: 1 }] }, 'scenes[0].bogus');
  await expectUnknown(tok, 'propose', { project: 'demo', threads: [{ action: 'add', name: 'Music', bogus: 1 }] }, 'threads[0].bogus');
  await expectUnknown(tok, 'propose', { project: 'demo', threads: [{ action: 'add', name: 'Music', spans: [{ scene: 'opening', bogus: 1 }] }] }, 'threads[0].spans[0].bogus');
  await expectUnknown(tok, 'propose', { project: 'demo', prior_routes: [{ action: 'add', name: 'Old', why: 'w', pieces: [{ name: 'P1' }], bogus: 1 }] }, 'prior_routes[0].bogus');
  await expectUnknown(tok, 'propose', { project: 'demo', prior_routes: [{ action: 'add', name: 'Old', why: 'w', pieces: [{ name: 'P1', bogus: 1 }] }] }, 'prior_routes[0].pieces[0].bogus');

  // board_post: top, made, media, where
  await expectUnknown(tok, 'board_post', { project: 'demo', kind: 'document', title: 't', body: 'b', made: { how: 'written', basis: 'judged' }, bogus: 1 }, 'bogus');
  await expectUnknown(tok, 'board_post', { project: 'demo', kind: 'document', title: 't', body: 'b', made: { how: 'written', basis: 'judged', bogus: 1 } }, 'made.bogus');
  await expectUnknown(tok, 'board_post', { project: 'demo', kind: 'document', title: 't', body: 'b', made: { how: 'written', basis: 'judged' }, media: [{ path: `${folder}/zebra-crossing-secret.mp4`, bogus: 1 }] }, 'media[0].bogus');
  await expectUnknown(tok, 'board_post', { project: 'demo', kind: 'document', title: 't', body: 'b', made: { how: 'written', basis: 'judged' }, where: { section: 'Opening', bogus: 1 } }, 'where.bogus');

  // lane_checkpoint
  await expectUnknown(tok, 'lane_checkpoint', { done: 'x', bogus: 1 }, 'bogus');

  // relay: top and inside precedent
  await expectUnknown(d.leadToken, 'relay', { project: 'demo', text: 'hi', bogus: 1 }, 'bogus');
  await expectUnknown(d.leadToken, 'relay', { project: 'demo', precedent: { kind: 'note', text: 'hi', words_kind: 'verbatim', bogus: 1 } }, 'bogus');

  // ingest
  await expectUnknown(d.leadToken, 'ingest', { project: 'demo', folder, bogus: 1 }, 'bogus');

  // film_parts: top, parts[i], parts[i].versions[j], prior_routes[i], prior_routes[i].pieces[j]
  await expectUnknown(tok, 'film_parts', { project: 'demo', parts: [{ current: null, name: 'Part 1' }], bogus: 1 }, 'bogus');
  await expectUnknown(tok, 'film_parts', { project: 'demo', parts: [{ current: null, name: 'Part 1', bogus: 1 }] }, 'parts[0].bogus');
  await expectUnknown(tok, 'film_parts', { project: 'demo', parts: [{ current: null, name: 'Part 1', versions: [{ state: 'not built', label: 'v1', bogus: 1 }] }] }, 'parts[0].versions[0].bogus');
  await expectUnknown(tok, 'film_parts', { project: 'demo', parts: [{ current: null, name: 'Part 1' }], prior_routes: [{ name: 'Old', why: 'w', pieces: [{ name: 'P1' }], bogus: 1 }] }, 'prior_routes[0].bogus');
  await expectUnknown(tok, 'film_parts', { project: 'demo', parts: [{ current: null, name: 'Part 1' }], prior_routes: [{ name: 'Old', why: 'w', pieces: [{ name: 'P1', bogus: 1 }] }] }, 'prior_routes[0].pieces[0].bogus');

  // MCP schemas advertise additionalProperties: false for every write tool and nested checked object.
  const list = (await mcp(d.leadToken, 'tools/list')).json.result.tools;
  const byName = Object.fromEntries(list.map((t) => [t.name, t.inputSchema]));
  for (const name of ['propose', 'board_post', 'lane_checkpoint', 'relay', 'ingest', 'film_parts']) {
    assert.equal(byName[name].additionalProperties, false, `${name} top-level additionalProperties`);
  }
  assert.equal(byName.propose.properties.claims.items.additionalProperties, false);
  assert.equal(byName.propose.properties.claims.items.properties.subject.anyOf[1].additionalProperties, false);
  assert.equal(byName.propose.properties.claims.items.properties.subject.anyOf[2].additionalProperties, false);
  assert.equal(byName.propose.properties.branches.items.additionalProperties, false);
  assert.equal(byName.propose.properties.branches.items.properties.ranges.items.anyOf[1].additionalProperties, false);
  assert.equal(byName.propose.properties.version_states.items.additionalProperties, false);
  assert.equal(byName.propose.properties.scenes.items.additionalProperties, false);
  assert.equal(byName.propose.properties.threads.items.additionalProperties, false);
  assert.equal(byName.propose.properties.prior_routes.items.additionalProperties, false);
  assert.equal(byName.board_post.properties.made.additionalProperties, false);
  assert.equal(byName.board_post.properties.media.items.additionalProperties, false);
  assert.equal(byName.board_post.properties.where.additionalProperties, false);
  assert.equal(byName.relay.properties.precedent.additionalProperties, false);
  assert.equal(byName.film_parts.properties.parts.items.additionalProperties, false);
  assert.equal(byName.film_parts.properties.parts.items.properties.versions.items.anyOf[1].additionalProperties, false);
});
