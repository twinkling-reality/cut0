// What a run's token, bound to one project, may get from each way in: one table (src/bound.mjs) of
// every tool, HTTP route, MCP method and kind of cut0:// address, read in one place. These tests keep
// the table whole against the code, and check the ways a role's history and the daemon's status
// could carry another work.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { TOOL_SCOPES } from '../src/door.mjs';
import { TEMPLATES, FIXED } from '../src/mcp.mjs';
import { DAEMON } from '../src/store.mjs';
import { tmpDir, makeMedia, startTestDaemon, ownerPost, tool, request, waitFor, ROOT } from './helpers.mjs';

const src = (f) => fs.readFileSync(path.join(ROOT, 'src', f), 'utf8');
let d;
let dir;
let n = 0;

before(async () => {
  dir = tmpDir('bound');
  await makeMedia(path.join(dir, 'footage'), ['clip30.mp4']);
  d = await startTestDaemon('bound', { dataDir: path.join(dir, 'data') });
});
after(async () => { await d?.stop(); });

test('every tool, HTTP route, MCP method and kind of address is in the table of what a run\'s token gets', async () => {
  const { BOUND } = await import('../src/bound.mjs');
  for (const t of new Set([...Object.keys(TOOL_SCOPES), ...Object.keys(d.door.tools)])) assert.ok(BOUND.tools[t], `tool ${t} is not in BOUND.tools`);
  // Every kind of address the door, the story records and the roles read, and MCP lists.
  const kinds = new Set();
  for (const f of ['door.mjs', 'door-graph.mjs', 'roles.mjs', 'mcp.mjs']) {
    for (const m of src(f).matchAll(/cut0:(?:\\\/\\\/|\/\/)([a-z][a-z-]*)/g)) kinds.add(m[1]);
  }
  for (const r of [...TEMPLATES.map((x) => x.uriTemplate), ...FIXED.map((x) => x.uri)]) kinds.add(r === 'cut0://md/glossary' ? 'glossary' : /^cut0:\/\/([a-z][a-z-]*)/.exec(r)[1]);
  for (const k of kinds) assert.ok(BOUND.resources[k], `the address kind ${k} is not in BOUND.resources`);
  // Every route the daemon answers: a path it names, or a path it takes the start of.
  const paths = Object.keys(BOUND.routes).map((k) => k.split(' ')[1]);
  const covered = (p) => paths.includes(p) || paths.some((x) => x.endsWith('*') && p.startsWith(x.slice(0, -1)) && x !== '/*');
  const daemonFiles = ['daemon.mjs', ...fs.readdirSync(path.join(ROOT, 'src', 'daemon')).filter((f) => f.endsWith('.mjs')).map((f) => path.join('daemon', f))];
  const daemon = daemonFiles.map(src).join('\n');
  for (const m of daemon.matchAll(/\bp (?:===|\.startsWith\() ?'(\/[^']*)'/g)) {
    if (m[1] === '/api/') continue;
    assert.ok(covered(m[1]), `the route ${m[1]} is not in BOUND.routes`);
  }
  assert.ok(/\/\^\\\/api\\\/tools\\\/\(\[a-z_\]\+\)\$\//.test(daemon) && BOUND.routes['POST /api/tools/<tool>'], 'the tool route');
  // Every MCP method it serves.
  for (const m of src('mcp.mjs').matchAll(/(?:case |method === )'([a-z/]+)'/g)) assert.ok(BOUND.mcp[m[1]], `the MCP method ${m[1]} is not in BOUND.mcp`);
});

function runToken(project, role) {
  n += 1;
  const lane = `run-${800000 + n}`;
  const t = d.store.mintToken(DAEMON, { lane, scopes: ['read', 'propose', 'export'], budget: { calls_per_minute: 6000, exports: 3, project }, note: 'a test of a run token' }).token;
  d.store.joinRole({ role, lane, source: 'run', title: `the ${project} cut`, project });
  return t;
}
async function work(id) {
  const t = await tool(d, d.leadToken, 'ingest', { project: id, folder: path.join(dir, 'footage') });
  assert.equal(t.status, 200, t.text);
  await waitFor(() => d.store.listAssets(id).length === 1);
  return d.store.listAssets(id)[0].id;
}

test('a run\'s brief carries its role\'s history in its own work alone: no precedents, records or titles of another', async () => {
  const clip = await work('other2');
  await work('mine2');
  const words = 'zebra pace stays slow';
  const r = await ownerPost(d, 'precedent', { project: 'other2', kind: 'rejection', scope: 'rule', topics: ['pace'], text: `No, as a standing rule: ${words}.` });
  assert.equal(r.status, 201, r.text);
  const there = runToken('other2', 'sound editor');
  assert.equal((await tool(d, there, 'find', { topics: ['pace'] })).status, 200);
  const p = await tool(d, there, 'propose', { project: 'other2', claims: [{ subject: { asset: clip, in: 0, out: 1 }, predicate: 'mood', value: 'zebra calm' }] });
  assert.equal(p.status, 201, p.text);
  const x = await tool(d, there, 'export_fcpxml', { project: 'other2', name: 'zebra', ranges: [{ asset: clip, in: 0, out: 2 }] });
  assert.equal(x.status, 201, x.text);
  // The same role in its own work sees what it did there.
  const again = await tool(d, runToken('other2', 'sound editor'), 'brief', {});
  assert.ok(again.json.roles.you.pushed.length > 0 && again.json.roles.you.touched.length > 0, `in its own work: ${JSON.stringify(again.json.roles)}`);
  // In another work, none of it.
  const here = await tool(d, runToken('mine2', 'sound editor'), 'brief', {});
  assert.equal(here.status, 200, here.text);
  const you = here.json.roles.you;
  assert.deepEqual([you.pushed, you.touched, you.before], [[], [], []], JSON.stringify(you));
  for (const marker of ['zebra', r.json.ref, x.json.id, p.json.ids[0], 'the other2 cut']) assert.ok(!JSON.stringify(here.json.roles).includes(marker), `${marker} in ${JSON.stringify(here.json.roles)}`);
  const roles = await tool(d, runToken('mine2', 'sound editor'), 'read', { uri: 'cut0://roles' });
  assert.ok(!roles.text.includes('the other2 cut'), roles.text);
  // The lead, bound to no project, sees the role whole.
  const lead = await tool(d, d.leadToken, 'read', { uri: 'cut0://roles' });
  assert.ok(lead.text.includes('the other2 cut'), lead.text);
});

test('the daemon\'s status lists a run\'s own project alone; the routes and tools that are not its are refused', async () => {
  await work('st1');
  await work('st2');
  const tok = runToken('st1', 'colourist');
  const auth = { authorization: `Bearer ${tok}` };
  const s = await request(`${d.api}/api/status`, { headers: auth });
  assert.equal(s.status, 200, s.text);
  assert.deepEqual(s.json.projects, ['st1']);
  const lead = await request(`${d.api}/api/status`, { headers: { authorization: `Bearer ${d.leadToken}` } });
  assert.ok(lead.json.projects.includes('st2'));
  for (const [method, p] of [['POST', '/api/backup'], ['POST', '/api/tokens'], ['GET', '/api/import/fcp/watch']]) {
    const x = await request(`${d.api}${p}`, { method, headers: auth, ...(method === 'POST' ? { body: {} } : {}) });
    assert.equal(x.status, 403, `${method} ${p}: ${x.text}`);
  }
  assert.equal((await tool(d, tok, 'relay', { text: 'the owner said so' })).status, 403);
  // Board-only concepts read requires board origin + session; refused to a run token.
  assert.equal((await request(`${d.api}/api/board/concepts`, { headers: auth })).status, 403);
});

test('cut0://vocabulary is scoped to a bound token\'s project for run and --project tokens, while unbound tokens see all', async () => {
  await work('voc-a');
  await work('voc-b');
  assert.equal((await ownerPost(d, 'scene', { project: 'voc-a', action: 'add', name: 'Alpha Harbor' })).status, 201);
  assert.equal((await ownerPost(d, 'scene', { project: 'voc-b', action: 'add', name: 'Beta Secret Mountain' })).status, 201);
  assert.equal((await ownerPost(d, 'precedent', { project: 'voc-a', kind: 'rule', scope: 'rule', topics: ['alpha-topic'], feeling: ['breezy'], text: 'Keep Alpha Harbor breezy.' })).status, 201);
  assert.equal((await ownerPost(d, 'precedent', { project: 'voc-b', kind: 'rule', scope: 'rule', topics: ['beta-secret-topic'], feeling: ['clandestine'], text: 'Keep Beta Secret Mountain clandestine.' })).status, 201);
  assert.equal((await tool(d, d.leadToken, 'propose', {
    project: 'voc-b',
    decisions: [{ choice: 'opening.pick', question: 'Pick secret opening?', topics: ['beta-dec-topic'], options: [{ id: 'a', label: 'A' }, { id: 'b', label: 'B' }] }],
  })).status, 201);

  const checkScoped = (voc, label) => {
    const text = JSON.stringify(voc);
    assert.ok(voc.topics.includes('alpha-topic'), `${label}: own topic present`);
    assert.ok(voc.feeling_words.includes('breezy'), `${label}: own feeling present`);
    assert.ok(voc.scenes.some((s) => s.project === 'voc-a' && s.name === 'Alpha Harbor'), `${label}: own scene present`);
    for (const leak of ['voc-b', 'Beta Secret Mountain', 'beta-secret-mountain', 'beta-secret-topic', 'beta-dec-topic', 'clandestine']) {
      assert.ok(!text.includes(leak), `${label}: leaked ${leak} in ${text}`);
    }
  };

  // Run token bound to voc-a.
  const runTok = runToken('voc-a', 'editor');
  const runVoc = await tool(d, runTok, 'read', { uri: 'cut0://vocabulary' });
  assert.equal(runVoc.status, 200, runVoc.text);
  checkScoped(runVoc.json, 'run token');

  // --project bound lane token minted via POST /api/tokens.
  const minted = await request(`${d.api}/api/tokens`, {
    method: 'POST', headers: { authorization: `Bearer ${d.leadToken}` },
    body: { lane: 'proj-bound-a', scopes: ['read'], project: 'voc-a' },
  });
  assert.equal(minted.status, 201, minted.text);
  const projVoc = await tool(d, minted.json.token, 'read', { uri: 'cut0://vocabulary' });
  assert.equal(projVoc.status, 200, projVoc.text);
  checkScoped(projVoc.json, 'project-bound token');

  // Unbound lead token and unbound agent token still see both projects.
  const unbound = await request(`${d.api}/api/tokens`, {
    method: 'POST', headers: { authorization: `Bearer ${d.leadToken}` },
    body: { lane: 'unbound-reader', scopes: ['read'] },
  });
  assert.equal(unbound.status, 201, unbound.text);
  for (const [who, tok] of [['lead', d.leadToken], ['unbound agent', unbound.json.token]]) {
    const full = await tool(d, tok, 'read', { uri: 'cut0://vocabulary' });
    assert.equal(full.status, 200, full.text);
    assert.ok(full.json.topics.includes('alpha-topic') && full.json.topics.includes('beta-secret-topic') && full.json.topics.includes('beta-dec-topic'), `${who}: both projects topics`);
    assert.ok(full.json.scenes.some((s) => s.project === 'voc-a') && full.json.scenes.some((s) => s.project === 'voc-b'), `${who}: both projects scenes`);
  }
});
