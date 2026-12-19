// An agent is told of every address cut0 answers, by what it wants to do, in few words.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { startTestDaemon, mint, tool } from './helpers.mjs';
import { DAEMON } from '../src/store.mjs';
import { BOUND } from '../src/bound.mjs';
import { TOOLS, TEMPLATES, FIXED, INSTRUCTIONS } from '../src/mcp.mjs';

let d;
let token;
before(async () => {
  d = await startTestDaemon('ask-map', { workFolders: false, claudeCode: false, fcpWatch: false });
  d.store.createProject(DAEMON, { id: 'demo', title: 'Made up' });
  token = await mint(d, 'cutter', ['read']);
});
after(async () => { await d?.stop(); });

const readText = () => TOOLS.find((t) => t.name === 'read').description;

test('every kind of address is named at cut0://ask, and in the text of the read tool', async () => {
  const r = await tool(d, token, 'read', { uri: 'cut0://ask' });
  assert.equal(r.status, 200, r.text);
  const { kindsAsked } = await import('../src/ask-map.mjs');
  const asked = kindsAsked();
  const kinds = new Set([...Object.keys(BOUND.resources).filter((k) => k !== 'glossary'), ...[...TEMPLATES.map((t) => t.uriTemplate), ...FIXED.map((f) => f.uri)].map((u) => /^cut0:\/\/([a-z-]+)/.exec(u)[1])]);
  assert.deepEqual([...kinds].filter((k) => !asked.has(k) && k !== 'ask'), [], 'kinds an agent is never told of');
  assert.deepEqual([...asked].filter((k) => !kinds.has(k)), [], 'kinds that are told of and do not exist');
  const text = readText();
  assert.deepEqual([...kinds].filter((k) => !new RegExp(`(?<![a-z-])${k}(?![a-z-])`).test(text)), [], 'kinds the read tool does not name');
});

test('each address there is one the door knows', async () => {
  const { ask } = (await tool(d, token, 'read', { uri: 'cut0://ask' })).json;
  for (const uri of ask.flatMap((g) => Object.keys(g.ask)).filter((c) => c.startsWith('cut0://') && !c.includes('<kind>'))) {
    const real = uri.replace('<p>', 'demo').replace(/<v>|<s>|<a>|<b>|<song>|<id>|<asset>/g, 'b1').replace('<in>-<out>', '0-1').replace(/\?.*/, '');
    const r = await tool(d, token, 'read', { uri: real });
    assert.ok(!/not a cut0 address/.test(r.text), `${uri} is answered: ${r.text.slice(0, 160)}`);
    assert.ok(r.status < 500, `${uri}: ${r.status}`);
  }
  for (const name of ask.flatMap((g) => Object.keys(g.ask)).filter((c) => !c.startsWith('cut0://'))) assert.ok(TOOLS.some((t) => t.name === name), name);
});

test('it is short, says what an agent wants to do, and the start of a session leads there', async () => {
  const r = await tool(d, token, 'read', { uri: 'cut0://ask' });
  assert.ok(r.body.length / 4 < 2000, `${Math.ceil(r.body.length / 4)} tokens`);
  assert.deepEqual(['find footage', 'check a version', 'hear the owner'].filter((w) => !r.json.ask.some((g) => g.want === w)), []);
  assert.ok(readText().length / 4 < 900, `the read tool's text is ${Math.ceil(readText().length / 4)} tokens`);
  assert.ok(INSTRUCTIONS.includes('cut0://ask') && INSTRUCTIONS.includes('cut0://moments/'));
  assert.ok(fs.readFileSync(new URL('../skills/cut0/SKILL.md', import.meta.url), 'utf8').includes('cut0://ask'));
  const brief = await tool(d, token, 'brief', { project: 'demo' });
  assert.equal(brief.json.read_next[0], 'cut0://ask');
});
