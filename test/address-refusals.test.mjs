// What an agent tries and cut0 has not: every address and every tool says in one line which names it
// takes and which one was most likely meant. Asked over the lists agents are given, so that a new
// address falls in by itself.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { bearer, mint, request, startTestDaemon, tool } from './helpers.mjs';
import { BOUND } from '../src/bound.mjs';
import { DAEMON } from '../src/refusal.mjs';
import { TOOLS } from '../src/mcp.mjs';

let d; let token; let templates; let plain; let ADDRESSES;
const read = async (uri) => { const r = await tool(d, token, 'read', { uri }); return { status: r.status, line: r.json?.line ?? '', json: r.json }; };
const rpc = async (method, params = {}) => (await request(`${d.api}/mcp`, { method: 'POST', body: { jsonrpc: '2.0', id: 1, method, params }, headers: { ...bearer(token), 'mcp-protocol-version': '2025-06-18' } })).json;
// A misspelling of one letter left out, of a name long enough to have one.
const less = (x) => x.slice(0, 2) + x.slice(3);
const kindOf = (uri) => /^cut0:\/\/([a-z-]+)/.exec(uri)[1];
const filled = (form) => form.replace(/<project>|\{project\}/g, 'film').replace(/<in>-<out>|\{in\}-\{out\}/g, '0-2').replace(/<[a-z]+>|\{[a-z_]+\}/g, 'x1');

before(async () => {
  d = await startTestDaemon('address-refusals', { workFolders: false, claudeCode: false, fcpWatch: false });
  d.store.createProject(DAEMON, { id: 'film', title: 'A film' });
  token = await mint(d, 'cutter', ['read', 'propose', 'post', 'export']);
  templates = (await rpc('resources/templates/list')).result.resourceTemplates;
  plain = (await rpc('resources/list')).result.resources;
  ADDRESSES = (await import('../src/addresses.mjs').catch(() => ({}))).ADDRESSES;
});
after(() => d?.stop());

test('every address an agent is told of, or the gate of a run knows, is in the one table', () => {
  assert.ok(ADDRESSES, 'src/addresses.mjs holds the table');
  const told = new Set([...templates.map((t) => kindOf(t.uriTemplate)), ...plain.map((r) => kindOf(r.uri)), ...Object.keys(BOUND.resources).filter((k) => k !== 'glossary')]);
  assert.deepEqual([...told].filter((k) => !ADDRESSES[k]), []);
  assert.deepEqual(Object.keys(ADDRESSES).filter((k) => !BOUND.resources[k]), []);
  // A name a description teaches is one the address takes.
  const wrong = templates.flatMap((t) => [...t.description.matchAll(/[?&]([a-z0-9_]+)=/g)].map((m) => [kindOf(t.uriTemplate), m[1]])).filter(([k, name]) => !ADDRESSES[k].takes.includes(name));
  assert.deepEqual(wrong, []);
});

test('a name an address does not take: all it takes, and the one meant', async () => {
  for (const [kind, { forms, takes }] of Object.entries(ADDRESSES)) {
    const uri = filled(forms.at(-1));
    const r = await read(`${uri}?zzqqx=1`);
    assert.equal(r.status, 422, `${uri}: ${r.line}`);
    assert.match(r.line, /unknown query parameter "zzqqx"/, uri);
    for (const name of takes) assert.ok(new RegExp(`\\b${name}\\b`).test(r.line), `${uri} names ${name}: ${r.line}`);
    if (!takes.length) assert.ok(r.line.includes(`nothing after a ?: read ${forms[0]}`), r.line);
    assert.ok(!r.line.includes('\n'), 'one line');
    for (const name of takes.filter((x) => x.length > 4)) {
      const near = await read(`${uri}?${less(name)}=1`);
      assert.match(near.line, /Did you mean \w+\?/, `${uri}?${less(name)}: ${near.line}`);
      assert.equal(near.status, 422);
    }
    // Every name the table gives is one the address's own reader knows.
    for (const name of takes) assert.ok(!/unknown query parameter|not a cut0 address/.test((await read(`${uri}?${name}=1`)).line), `${uri}?${name}`);
  }
});

test('an address that is none: the nearest, and what there is', async () => {
  token = await mint(d, 'miss', ['read', 'propose', 'post', 'export']);
  for (const [kind, { forms }] of Object.entries(ADDRESSES)) {
    if (kind.length > 4) {
      const r = await read(filled(forms[0]).replace(kind, less(kind)));
      assert.equal(r.status, 404);
      assert.match(r.line, /Did you mean cut0:\/\//, `${less(kind)}: ${r.line}`);
      assert.ok(r.line.includes('footage'), 'and what there is');
    }
    // One piece too many or too few is told the form, not that there is no such address.
    const long = await read(`${filled(forms.at(-1))}/x/y/z`);
    // One that ends in a file's name or its path takes the rest of the address as that.
    if (!ADDRESSES[kind].open) assert.ok(long.status === 422 && forms.every((f) => long.line.includes(f)), `${kind}: ${long.line}`);
    if (!forms.some((f) => f === `cut0://${kind}`)) { const short = await read(`cut0://${kind}`); assert.ok(short.status === 422 && short.line.includes(forms[0]), `${kind}: ${short.line}`); }
  }
  for (const [tried, meant] of [['clips/film', 'cut0://footage/<project>'], ['search/film?q=x', 'cut0://footage/<project>'], ['speech_meta/film', 'cut0://speech-meta/<project>'], ['transcript/film', 'cut0://speech/<project>'], ['versions/film', 'cut0://story/<project>']]) {
    assert.ok((await read(`cut0://${tried}`)).line.includes(`Did you mean ${meant}?`), tried);
  }
  assert.match((await read('cut0://brief/film')).line, /brief is a tool: call it/);
  assert.match((await read('footage/film')).line, /Did you mean cut0:\/\/footage\/<project>\?/);
  assert.match((await read('cut0://moments/film?q=water')).line, /q is taken by cut0:\/\/footage\/<project>|q is taken by cut0:\/\/facts\/<project>/);
  assert.match((await read('cut0://project/film?limit=all')).line, /limit is a whole number/);
});

test('a name every object has is no address, no name of one and no tool', async () => {
  // A key of its own: the names there are to try above use up the calls of a minute.
  token = await mint(d, 'third', ['read', 'propose', 'post', 'export']);
  for (const name of ['constructor', '__proto__', 'toString', 'hasOwnProperty']) {
    for (const uri of [`cut0://${name}/film`, `cut0://footage/film?${name}=1`]) {
      const r = await tool(d, token, 'read', { uri });
      assert.ok(r.status === 404 || r.status === 422, `${uri}: ${r.status} ${r.text}`);
      assert.match(r.json.line, /Refused: /);
    }
    assert.equal((await tool(d, token, name, {})).status, 404);
  }
});

test('a tool that is none, and a field no tool has', async () => {
  // A lane of its own: the reads above took most of the first one's calls of this minute.
  token = await mint(d, 'second', ['read', 'propose', 'post', 'export']);
  for (const [tried, meant] of [['search', 'find'], ['propse', 'propose'], ['export', 'export_fcpxml'], ['frames', 'look_at_frames'], ['inbox', 'board_inbox'], ['readmany', 'read_many']]) {
    const http = await tool(d, token, tried, {});
    assert.equal(http.status, 404);
    assert.match(http.json.line, new RegExp(`Did you mean ${meant}\\?`), tried);
    assert.ok(http.json.line.includes('read_many'), 'and the tools there are');
    assert.ok(!/session_brief|turn_news/.test(http.json.line), 'none that no agent is offered');
    const mcp = await rpc('tools/call', { name: tried, arguments: {} });
    assert.match(mcp.error.message, new RegExp(`Did you mean ${meant}\\?`), tried);
  }
  for (const t of TOOLS.filter((x) => x.name !== 'open_shown')) {
    const fields = Object.keys(t.inputSchema.properties ?? {});
    const film = fields.includes('project') ? { project: 'film' } : {};
    const r = await tool(d, token, t.name, { ...film, zzqqx: 1 });
    const p = r.json?.problems?.find((x) => x.field === 'zzqqx') ?? { fix: '' };
    if (r.status === 403) continue; // a tool this token has no scope for
    for (const name of fields) assert.ok(p.fix.includes(name), `${t.name} names ${name}: ${r.text.slice(0, 300)}`);
    const near = fields.find((x) => x.length > 4);
    if (near) assert.match((await tool(d, token, t.name, { ...film, [less(near)]: 1 })).text, /Did you mean \w+\?/, `${t.name}.${less(near)}`);
  }
});
