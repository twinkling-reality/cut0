// find reaches the footage whichever way it is asked, and a field no tool knows is refused with the
// nearest right one: passed over, a misspelt filter answers with everything.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startTestDaemon, mint, tool } from './helpers.mjs';
import { makeRealSize } from './real-size-made.mjs';
import { nearestField } from '../src/refusal.mjs';
import { TOOLS } from '../src/mcp.mjs';

let d;
let film;
let token;
before(async () => {
  d = await startTestDaemon('find-fields', { workFolders: false, claudeCode: false, fcpWatch: false });
  film = makeRealSize(d.store);
  token = await mint(d, 'cutter', ['read', 'propose', 'post', 'export', 'ingest', 'relay']);
});
after(async () => { await d?.stop(); });

test('find with phrasings finds footage too, one hit a clip, beside the rules', async () => {
  const r = await tool(d, token, 'find', { project: 'film', phrasings: ['a ferry leaves', 'boat at a small dock', 'ferry pulling away'] });
  assert.equal(r.status, 200, r.text);
  const seen = r.json.items.filter((i) => i.type === 'observation');
  assert.ok(seen.length > 0, `footage is found: ${JSON.stringify(r.json.items.map((i) => i.type))}`);
  assert.ok(seen.filter((i) => /ferry|dock/.test(i.line)).length >= seen.length / 2, seen.map((i) => i.line).join('\n'));
  const clips = seen.map((i) => / on (\S+)/.exec(i.line)?.[1]);
  assert.equal(new Set(clips).size, clips.length, 'one hit a clip');
  const only = await tool(d, token, 'find', { project: 'film', type: 'observation', phrasings: ['ferry'] });
  assert.equal(only.status, 200, only.text);
  assert.ok(only.json.items.length > 0 && only.json.items.every((i) => i.type === 'observation'));
  const rules = await tool(d, token, 'find', { project: 'film', type: 'precedent', phrasings: ['ferry'] });
  assert.ok(rules.json.items.every((i) => i.type === 'precedent'), 'a type keeps to itself');
});

test('a misspelt field is refused in every tool, and the nearest right one is named', async () => {
  for (const [args, near] of [[{ project: 'film', txt: 'ferry' }, 'text'], [{ project: 'film', query: 'ferry' }, 'text'], [{ project: 'film', phrasing: ['ferry'] }, 'phrasings'], [{ project: 'film', type: 'asset', assset: film.clips[0].id }, 'asset']]) {
    const r = await tool(d, token, 'find', args);
    assert.equal(r.status, 422, `${JSON.stringify(args)}: ${r.text.slice(0, 200)}`);
    assert.match(r.json.problems[0].fix, new RegExp(`Did you mean ${near}\\?`));
  }
  const open = [];
  // open_shown is for the view alone: no model is given it.
  for (const t of TOOLS.filter((x) => x.name !== 'open_shown')) {
    const names = Object.keys(t.inputSchema.properties ?? {});
    const field = names.find((k) => k.length > 4) ?? names[0];
    const wrong = `${field}x`;
    const r = await tool(d, token, t.name, { project: 'film', [wrong]: 'x' });
    const named = r.json?.problems?.some((p) => p.field === wrong && p.fix.includes(`Did you mean ${field}?`));
    if (r.status !== 422 || !named) open.push(`${t.name} ${wrong}: ${r.status} ${r.text.slice(0, 160)}`);
  }
  assert.deepEqual(open, []);
  const footage = await tool(d, token, 'read', { uri: 'cut0://footage/film?sen=water' });
  assert.equal(footage.status, 422);
  assert.match(footage.json.problems[0].fix, /Did you mean seen\?/);
});

test('the nearest field is the one a person would mean, or none', () => {
  const find = Object.keys(TOOLS.find((t) => t.name === 'find').inputSchema.properties);
  assert.deepEqual(['txt', 'Text', 'phrase', 'projct', 'scenes', 'topic', 'lmit', 'version', 'q'].map((k) => nearestField(k, find)), ['text', 'text', 'phrasings', 'project', 'scene', 'topics', 'limit', 'branch', 'text']);
  assert.equal(nearestField('zebra', find), null);
});
