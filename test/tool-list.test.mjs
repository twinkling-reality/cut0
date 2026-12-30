// What a chat pays before an agent has done anything: the tool list and the start text. It is short,
// nothing an agent could send before is gone, and an agent that gets a call wrong is brought back by
// the refusal in one more.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startTestDaemon, request, bearer, mint, tool } from './helpers.mjs';
import { makeRealSize } from './real-size-made.mjs';
import { TOOLS, FULL_TOOLS, INSTRUCTIONS, MOST_INSTRUCTIONS, MODERN } from '../src/mcp.mjs';
import { shortTool } from '../src/tool-list.mjs';

const LIST_BUDGET = 8000;
const TOOLS_BYTES_MAX = 35000;
const P = 'io.modelcontextprotocol/';
let d;
let film;
let token;
const meta = { [`${P}protocolVersion`]: MODERN, [`${P}clientCapabilities`]: {}, [`${P}clientInfo`]: { name: 'test-client', version: '1.0' } };
const mcp = (tok, method, params = {}) => request(`${d.api}/mcp`, {
  method: 'POST', body: { jsonrpc: '2.0', id: 1, method, params: { ...params, _meta: meta } },
  headers: { ...bearer(tok), accept: 'application/json, text/event-stream', 'mcp-protocol-version': MODERN, 'mcp-method': method, ...(params.name ? { 'mcp-name': params.name } : {}) },
});
const ask = async (uri) => { const r = await tool(d, token, 'read', { uri }); assert.equal(r.status, 200, `${uri}: ${r.text.slice(0, 200)}`); return r; };
before(async () => {
  d = await startTestDaemon('tool-list', { workFolders: false, claudeCode: false, fcpWatch: false });
  film = makeRealSize(d.store);
  token = await mint(d, 'cutter', ['read', 'propose', 'post', 'export']);
});
after(async () => { await d?.stop(); });

test('the list and the start text stay within their budget, for an agent and for the lead', async () => {
  const bytes = Buffer.byteLength(JSON.stringify(TOOLS), 'utf8');
  assert.ok(bytes <= TOOLS_BYTES_MAX, `TOOLS is ${bytes} bytes, over ${TOOLS_BYTES_MAX}`);
  for (const tok of [token, d.leadToken]) {
    const { tools } = (await mcp(tok, 'tools/list')).json.result;
    const tokens = Math.ceil((JSON.stringify(tools).length + INSTRUCTIONS.length) / 4);
    assert.ok(tokens <= LIST_BUDGET, `${tokens} tokens, over ${LIST_BUDGET}`);
    for (const t of tools) assert.ok(JSON.stringify(t).length / 4 <= 1000, `${t.name}: ${Math.ceil(JSON.stringify(t).length / 4)} tokens`);
  }
});

test('a chat gets the start text whole, and what every chat needs in the first half of it', () => {
  assert.ok(INSTRUCTIONS.length <= MOST_INSTRUCTIONS - 500, `${INSTRUCTIONS.length} letters`);
  for (const w of ['lane_resume', 'brief', 'propose', 'board_post', 'not_to_touch', 'show_footage', 'for_person', 'find']) assert.ok(INSTRUCTIONS.slice(0, MOST_INSTRUCTIONS / 2).includes(w), w);
});

test('no tool and no field is gone from it, and what is left out is at cut0://ask/<tool>', async () => {
  const listed = (await mcp(d.leadToken, 'tools/list')).json.result.tools;
  assert.deepEqual(listed.map((t) => t.name).sort(), TOOLS.map((t) => t.name).filter((n) => n !== 'open_shown').sort());
  assert.deepEqual(TOOLS.map((t) => t.name).sort(), FULL_TOOLS.map((t) => t.name).sort());
  for (const t of listed) {
    const whole = FULL_TOOLS.find((x) => x.name === t.name);
    assert.deepEqual(Object.keys(t.inputSchema.properties), Object.keys(whole.inputSchema.properties), t.name);
    assert.deepEqual(t.inputSchema.required ?? [], whole.inputSchema.required ?? [], t.name);
    assert.ok(t.description.length > 20 && t.description.length <= 600 || t.name === 'read', `${t.name}: ${t.description.length} letters`);
    const r = await ask(`cut0://ask/${t.name}`);
    assert.equal(r.json.how, whole.description);
    assert.deepEqual(Object.keys(r.json.fields), Object.keys(whole.inputSchema.properties));
    assert.ok(r.body.length / 4 <= 3000, `cut0://ask/${t.name}: ${Math.ceil(r.body.length / 4)} tokens`);
    for (const [field, at] of Object.entries(r.json.fields).filter(([, v]) => typeof v === 'string')) {
      const one = await ask(at);
      assert.deepEqual(one.json.shape, whole.inputSchema.properties[field], at);
      assert.ok(one.body.length / 4 <= 2000, `${at}: ${Math.ceil(one.body.length / 4)} tokens`);
    }
  }
  const wrong = await tool(d, token, 'read', { uri: 'cut0://ask/propose/branch' });
  assert.equal(wrong.status, 404);
  assert.match(wrong.json.problems[0].fix, /Did you mean branches\?/);
});

test('every field the short list spells out for a list is one its shape has', () => {
  // {a*, b} in the words of a field: each name is in the whole shape, and a* is needed there.
  const namesIn = (words) => [...(/\{([^{}[\]]*)/.exec(words)?.[1] ?? '').matchAll(/(?:^|[,;])\s*([a-z_A-Z]+)(\*)?(?=[,;:*\s]|$)/g)].map((m) => [m[1], !!m[2]]);
  const wrong = [];
  for (const t of FULL_TOOLS) {
    for (const [field, v] of Object.entries(shortTool(t).inputSchema.properties)) {
      const whole = t.inputSchema.properties[field];
      const shape = whole.items?.properties ? whole.items : whole.properties ? whole : null;
      if (!shape || !v.description?.startsWith('{') && !/: \{|\{[a-z_]+\*/.test(v.description ?? '')) continue;
      for (const [name, needed] of namesIn(v.description)) {
        if (!Object.hasOwn(shape.properties, name)) wrong.push(`${t.name}.${field}: ${name} is not in its shape`);
        else if (!needed && shape.required?.includes(name)) wrong.push(`${t.name}.${field}: ${name} is needed`);
      }
      for (const name of shape.required ?? []) if (!new RegExp(`\\b${name}\\*`).test(v.description)) wrong.push(`${t.name}.${field}: ${name} is needed and not marked`);
    }
  }
  assert.deepEqual(wrong, []);
});

test('from nothing to a version and its faults: nine calls, with only what the short list says', async () => {
  const { tools } = (await mcp(token, 'tools/list')).json.result;
  let calls = 0;
  let tokens = (JSON.stringify(tools).length + INSTRUCTIONS.length) / 4;
  const call = async (name, args) => {
    const t = tools.find((x) => x.name === name);
    for (const k of Object.keys(args)) assert.ok(t.inputSchema.properties[k], `${name}.${k} is in the list`);
    const r = await tool(d, token, name, args);
    assert.ok(r.status < 300, `${name}: ${r.text.slice(0, 300)}`);
    calls += 1;
    tokens += r.body.length / 4;
    return r.json;
  };
  const read = (uri) => call('read', { uri });
  const scene = film.scenes[0];
  await call('lane_resume', {});
  await read('cut0://ask');
  await call('brief', { project: 'film', scene });
  await read('cut0://story/film');
  await read('cut0://moments/film?limit=10');
  await read('cut0://footage/film?vlm_q=ferry');
  await call('find', { project: 'film', phrasings: ['a ferry leaves', 'boat at the dock'] });
  const ranges = film.clips.slice(0, 12).map((c) => ({ asset: c.id, in: 0, out: 3 }));
  const made = await call('propose', { project: 'film', branches: [{ scene, label: 'Ferry first', rationale: 'made up', ranges }] });
  assert.ok((await read(`cut0://problems/film/${made.records.branches[0]}`)).problems);
  assert.equal(calls, 9);
  assert.ok(tokens <= 35000, `${Math.ceil(tokens)} tokens`);
});

// ---------- the five mistakes ----------

const written = () => d.store.db.prepare("SELECT count(*) AS n FROM events WHERE kind IN ('claim', 'branch', 'step', 'post', 'decision')").get().n;
// The call again with what mend says, and nothing else: what an agent that reads only the refusal does.
function mended(args, mend) {
  const out = structuredClone(args);
  const at = (path) => path.replace(/\[(\d+)\]/g, '.$1').split('.');
  const holder = (steps) => steps.slice(0, -1).reduce((o, k) => o[k], out);
  for (const m of mend.matchAll(/(?:rename (\S+) to (\w+)|leave out ([^\s;]+))/g)) {
    const steps = at(m[1] ?? m[3]);
    const o = holder(steps);
    if (m[2]) o[m[2]] = o[steps.at(-1)];
    delete o[steps.at(-1)];
  }
  return out;
}
const range = (i, more = {}) => ({ asset: film.clips[i].id, in: 0, out: 2, ...more });

test('a batch with wrong fields: each is named with its item, nothing is written, and one more call lands it all', async () => {
  const scene = film.scenes[0];
  const args = {
    project: 'film',
    branches: [{ scene, label: 'One', rationale: 'made up', ranges: [range(0)] }, { scene, lable: 'Two', rationale: 'made up', ranges: [range(1)] }],
    claims: [{ subject: `cut0://asset/${film.clips[0].id}`, predicate: 'pick', value: true, confidence: 0.5, basis: 'judged', mood: 'calm' }],
    steps: [{ do: 'cut it', why: 'to try', chek: 'it plays' }],
  };
  const n = written();
  const no = await tool(d, token, 'propose', args);
  assert.equal(no.status, 422, no.text);
  assert.deepEqual(no.json.problems.map((p) => p.field).filter((f) => f !== 'steps[0].check').sort(), ['branches[1].lable', 'claims[0].mood', 'steps[0].chek']);
  assert.match(no.json.mend, /^Nothing was written\. Send it again whole, with this changed: /);
  for (const words of ['rename branches[1].lable to label', 'leave out claims[0].mood', 'rename steps[0].chek to check']) assert.ok(no.json.mend.includes(words), no.json.mend);
  assert.ok(!no.json.mend.includes('put steps[0].check right'), 'what the renaming puts right is not asked for twice');
  assert.equal(written(), n, 'nothing was written');
  const yes = await tool(d, token, 'propose', mended(args, no.json.mend));
  assert.equal(yes.status, 201, yes.text);
  assert.deepEqual([yes.json.records.branches.length, yes.json.ids.length, yes.json.records.steps.length], [2, 1, 1]);
  // Over MCP the same words come first in the text an agent reads.
  const over = (await mcp(token, 'tools/call', { name: 'propose', arguments: args })).json.result;
  assert.equal(over.isError, true);
  assert.match(over.content[0].text, /^Refused\. Nothing was written\. Send it again whole, with this changed: .*branches\[1\]\.lable to label/);
  assert.match(over.content[0].text, /How it is given: read cut0:\/\/ask\/propose\/\w+$/);
});

test('each write says which item it was and loses nothing', async () => {
  const asset = film.clips[2].id;
  const scene = film.scenes[0];
  for (const [name, args, field, to] of [
    ['propose_many', { project: 'film', items: [{ asset, from_s: 0, to_s: 1, lable: 'loud' }] }, 'items[0].lable', 'label'], // beside a good one it is given back: left-out-items.test.mjs
    ['lane_checkpoint', { done: 'a', nxt: 'b' }, 'nxt', 'next'],
    ['board_post', { project: 'film', kind: 'document', title: 'A page', body: 'made up', made: { how: 'written', basis: 'judged' }, scen: scene }, 'scen', 'scene'],
  ]) {
    const n = d.store.head().id;
    const no = await tool(d, token, name, args);
    assert.equal(no.status, 422, `${name}: ${no.text}`);
    assert.ok(no.json.mend.startsWith('Nothing was written.') && no.json.mend.includes(`rename ${field} to ${to}`), `${name}: ${no.json.mend}`);
    assert.equal(d.store.head().id, n, `${name} wrote nothing`);
    const yes = await tool(d, token, name, mended(args, no.json.mend));
    assert.ok(yes.status < 300, `${name}: ${yes.text}`);
  }
});

test('another name for a field, in a range and in a read', async () => {
  const args = { project: 'film', branches: [{ scene: film.scenes[0], label: 'Three', rationale: 'made up', ranges: [{ asset: film.clips[0].id, from: 0, to: 2 }] }] };
  const no = await tool(d, token, 'propose', args);
  assert.equal(no.status, 422, no.text);
  assert.ok(no.json.mend.includes('rename branches[0].ranges[0].from to in') && no.json.mend.includes('rename branches[0].ranges[0].to to out'), no.json.mend);
  assert.equal((await tool(d, token, 'propose', mended(args, no.json.mend))).status, 201);
  const inbox = await tool(d, token, 'board_inbox', { since: 0 });
  assert.equal(inbox.status, 422);
  assert.equal((await tool(d, token, 'board_inbox', mended({ since: 0 }, inbox.json.mend))).status, 200);
});

test('something needed left out, a range past the end of its clip, and a value that is none of the list', async () => {
  const scene = film.scenes[0];
  const step = await tool(d, token, 'propose', { project: 'film', steps: [{ do: 'cut it', why: 'to try' }] });
  assert.equal(step.status, 422, step.text);
  assert.ok(step.json.problems.some((p) => /^steps\[0\]/.test(p.field) && /check/.test(`${p.field} ${p.fix}`)), step.text);
  assert.equal(step.json.ask, 'cut0://ask/propose/steps');
  assert.equal((await tool(d, token, 'propose', { project: 'film', steps: [{ do: 'cut it', why: 'to try', check: 'it plays' }] })).status, 201);

  const clip = film.clips[0];
  const long = await tool(d, token, 'propose', { project: 'film', branches: [{ scene, label: 'Four', rationale: 'made up', ranges: [{ asset: clip.id, in: 0, out: 900 }] }] });
  assert.equal(long.status, 422, long.text);
  const p = long.json.problems[0];
  assert.match(p.field, /^branches\[0\]\.ranges\[0\]/);
  const end = Number(d.store.getAsset(clip.id).duration);
  assert.ok(p.fix.includes(String(end)) || p.fix.includes(String(Math.floor(end))), `says how long the clip is (${end}): ${p.fix}`);

  const kind = await tool(d, token, 'find', { project: 'film', type: 'moment' });
  assert.equal(kind.status, 422);
  assert.match(kind.json.problems[0].fix, /observation/);
});
