// Story records through the door: agents propose decisions, branches, concepts, links and steps;
// the owner rules through begin and finish, the lead relays; find searches the union of several
// phrasings; standing precedents are pushed for a declared scene and topics; class P and held media
// stay out; the Markdown views are read-only. Synthetic media only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { tmpDir, makeMedia, startTestDaemon, request, ownerPost, tool, mint, bearer, waitFor, ROOT } from './helpers.mjs';
import { lineOfQuote } from '../src/door-graph.mjs';

let d;
let dir;
let lane;
let other;
let tone;
const P = 'io.modelcontextprotocol/';
const META = { [`${P}protocolVersion`]: '2026-07-28', [`${P}clientCapabilities`]: {}, [`${P}clientInfo`]: { name: 'test-client', version: '1.0' } };
let nextId = 1;
const mcp = (token, method, params = {}) => request(`${d.api}/mcp`, {
  method: 'POST', body: { jsonrpc: '2.0', id: nextId++, method, params: { ...params, _meta: META } },
  headers: { ...bearer(token), accept: 'application/json, text/event-stream', 'mcp-protocol-version': '2026-07-28', 'mcp-method': method, ...(method === 'resources/read' ? { 'mcp-name': params.uri } : {}), ...(method === 'tools/call' ? { 'mcp-name': params.name } : {}) },
});
const readUri = async (token, uri) => request(`${d.api}/api/read?uri=${encodeURIComponent(uri)}`, { headers: bearer(token) });
const ok = (r) => { assert.ok(r.status < 300, `${r.status} ${r.text}`); return r.json; };

const decision = (over = {}) => ({
  choice: 'opening.song', scene: 'Intro: the first light', topics: ['song', 'pace'], question: 'Which song opens the film?',
  options: [{ id: 'A', label: 'the slow piano one', recommended: true }, { id: 'B', label: 'the loud brass band one' }], ...over,
});

before(async () => {
  dir = tmpDir('door-graph');
  const footage = path.join(dir, 'footage');
  const media = await makeMedia(footage, ['tone.wav']);
  const notes = path.join(dir, 'notes');
  fs.mkdirSync(path.join(notes, 'film'), { recursive: true });
  fs.writeFileSync(path.join(notes, 'film', 'story.md'), '# Story\n\nSome lines first.\n\nThe owner said: keep the\nopening slow and quiet.\n\nMore lines.\n');
  d = await startTestDaemon('door-graph', { dataDir: path.join(dir, 'data'), notes: [notes] });
  lane = await mint(d, 'lane-story');
  other = await mint(d, 'lane-other');
  ok(await tool(d, d.leadToken, 'ingest', { project: 'demo', folder: footage }));
  await waitFor(() => d.store.listAssets('demo').length === 1);
  tone = d.store.listAssets('demo')[0].id;
  assert.ok(media['tone.wav']);
});
after(async () => { await d?.stop(); });

test('propose writes claims and story records together; one bad item refuses the whole call and names it', async () => {
  const bad = await tool(d, lane, 'propose', {
    project: 'demo', claims: [{ subject: 'project', predicate: 'mood', value: 'calm' }],
    decisions: [decision(), { choice: 'ending.song', options: [{ id: 'A', label: 'a' }, { id: 'B', label: 'b' }] }],
  });
  assert.equal(bad.status, 422);
  assert.ok(bad.json.problems.some((p) => p.field === 'decisions[1].question'), bad.text);
  assert.equal(d.store.listDecisions({ project: 'demo' }).length, 0, 'nothing landed');
  assert.equal(d.store.listClaims({ project: 'demo' }).length, 0, 'not even the claim');
  const r = ok(await tool(d, lane, 'propose', {
    project: 'demo', claims: [{ subject: 'project', predicate: 'mood', value: 'calm' }],
    concepts: [{ id: 'slow-open', prefLabel: 'Slow open', definition: 'A film that starts quiet and builds.' }],
    decisions: [decision({ options: [{ id: 'A', label: 'the slow piano one', recommended: true, media: [`cut0://range/${tone}/0-2`] }, { id: 'B', label: 'the loud brass band one' }] })],
    branches: [{ scene: 'Intro: the first light', label: 'Opening v1, quiet', rationale: 'start on the hum', ranges: [{ asset: tone, in: 0, out: 3 }] }],
    links: [{ from: `cut0://range/${tone}/0-2`, to: 'slow-open', relation: 'example' }],
    steps: [{ do: 'trimmed the hum to 3 s', why: 'the opening should breathe', check: 'the cut lands at 3 s' }],
  }));
  assert.equal(r.ids.length, 1);
  assert.deepEqual(Object.keys(r.records).sort(), ['branches', 'concepts', 'decisions', 'links', 'steps']);
  assert.match(r.line, /1 claim .*1 concept, 1 decision, 1 branch, 1 link, 1 step/);
  // What an agent writes is refused by its shape when it looks like a file name.
  const named = await tool(d, lane, 'propose', { project: 'demo', decisions: [decision({ choice: 'x.y', options: [{ id: 'A', label: 'take clip_0042.mov' }, { id: 'B', label: 'b' }] })] });
  assert.equal(named.status, 422);
  assert.match(named.json.problems[0].fix, /looks like a file path or a media file name/);
  // Agents never write precedents.
  const prec = await tool(d, lane, 'propose', { project: 'demo', precedents: [{ kind: 'rule', text: 'x' }] });
  assert.equal(prec.status, 422);
});

test('the owner rules through begin and finish; the lane that asked reads the ruling in its inbox', async () => {
  const dec = d.store.listDecisions({ project: 'demo' })[0];
  const r = await ownerPost(d, 'precedent', { project: 'demo', kind: 'pick', decision: dec.id, pick: 'A', rejected: [{ option: 'B', reason: 'too loud for a start' }], text: 'A. B is too loud for a start.' });
  assert.equal(r.status, 201, r.text);
  const p = d.store.listPrecedents({ project: 'demo' })[0];
  assert.equal(p.voice, 'owner');
  assert.equal(p.words.kind, 'verbatim');
  assert.equal(d.store.getDecision(dec.id).status, 'picked');
  const box = ok(await tool(d, lane, 'board_inbox', { after: 0 }));
  const item = box.items.find((i) => i.type === 'precedent');
  assert.deepEqual([item.precedent, item.decision, item.pick, item.author, item.proof], [p.id, dec.id, 'A', 'owner', 'session']);
  assert.ok(!(ok(await tool(d, other, 'board_inbox', { after: 0 }))).items.some((i) => i.type === 'precedent'), 'only the lane that asked');
  // A link the owner makes goes the same way.
  assert.equal((await ownerPost(d, 'link', { project: 'demo', from: `cut0://decision/${dec.id}`, to: 'slow-open', relation: 'uses' })).status, 201);
  assert.equal(d.store.getConcept('slow-open').used_by[0].by, 'owner');
});

test('a ruling on versions reaches every lane that made one: of the versions compared, or of a decision\'s options', async () => {
  const third = await mint(d, 'lane-third');
  const branch = async (token, label, at) => ok(await tool(d, token, 'propose', { project: 'demo', branches: [{ scene: 'Credits', label, rationale: `why ${label}`, ranges: [{ asset: tone, in: at, out: at + 1 }] }] })).records.branches[0];
  const plain = await branch(lane, 'Credits, plain', 0);
  const rolling = await branch(other, 'Credits, rolling', 1);
  const after = (token) => async (since) => ok(await tool(d, token, 'board_inbox', { after: since })).items.filter((i) => i.type === 'precedent');
  const [mine, theirs, none] = [after(lane), after(other), after(third)];
  const since = Math.max(...(await mine(0)).map((i) => i.event), 0);
  const r = await ownerPost(d, 'precedent', { project: 'demo', kind: 'pick', branches: [plain, rolling], pick: rolling, text: 'the rolling one' });
  assert.equal(r.status, 201, r.text);
  for (const box of [mine, theirs]) {
    const [item] = await box(since);
    assert.deepEqual([item.branches, item.pick, item.author], [[plain, rolling], rolling, 'owner']);
  }
  assert.deepEqual(await none(0), [], 'not a lane that made none of them');
  // Its reversal reaches the same lanes.
  const back = await ownerPost(d, 'precedent', { project: 'demo', kind: 'reversal', supersedes: [r.json.ref], text: 'let me look again' });
  assert.equal(back.status, 201, back.text);
  for (const box of [mine, theirs]) assert.deepEqual((await box(since)).map((i) => i.precedent), [r.json.ref, back.json.ref]);
  assert.deepEqual(await none(0), []);
  // The lane's versions are found by an index, once a read.
  assert.ok(d.store.db.prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'branches'").all().some((i) => i.name === 'branches_author'));
  // A decision one lane asks, with an option another lane's branch answers: both hear the ruling.
  const dec = ok(await tool(d, third, 'propose', {
    project: 'demo', decisions: [{ choice: 'credits.look', scene: 'Credits', question: 'Which credits?', options: [{ id: 'A', label: 'plain', branch: plain }, { id: 'B', label: 'white on black' }] }],
  })).records.decisions[0];
  const before = Math.max(...(await theirs(0)).map((i) => i.event));
  assert.equal((await ownerPost(d, 'precedent', { project: 'demo', kind: 'pick', decision: dec, pick: 'B' })).status, 201);
  assert.deepEqual([(await none(0)).length, (await mine(since)).at(-1).decision], [1, dec]);
  assert.deepEqual(await theirs(before), [], 'not the lane whose version was not among the options');
  // A branch that answers an option by naming it: its lane hears the ruling too.
  const asked = ok(await tool(d, third, 'propose', {
    project: 'demo', decisions: [{ choice: 'credits.speed', scene: 'Credits', question: 'How fast?', options: [{ id: 'A', label: 'slow' }, { id: 'B', label: 'fast' }] }],
  })).records.decisions[0];
  ok(await tool(d, other, 'propose', { project: 'demo', branches: [{ scene: 'Credits', label: 'fast', rationale: 'why fast', ranges: [{ asset: tone, in: 2, out: 3 }], option: { decision: asked, option: 'B' } }] }));
  const ready = Math.max(...(await theirs(0)).map((i) => i.event));
  assert.equal((await ownerPost(d, 'precedent', { project: 'demo', kind: 'pick', decision: asked, pick: 'A' })).status, 201);
  assert.deepEqual((await theirs(ready)).map((i) => [i.decision, i.pick]), [[asked, 'A']]);
});

test('a no keeps its scope: the lead relays a no to one item and a kind-wide no; neither is widened', async () => {
  const lead = d.leadToken;
  const one = ok(await tool(d, lead, 'relay', { project: 'demo', precedent: { kind: 'rejection', scene: 'Ending', topics: ['song'], question: 'Ending song?', rejected: [{ option: 'the karaoke one' }], scope: 'item', text: 'not that one', words_kind: 'verbatim' } }));
  assert.match(one.line, /precedent t\d+ \(author relayed\)/);
  // A paraphrase never sets a scope wider than one item.
  const wide = await tool(d, lead, 'relay', { project: 'demo', precedent: { kind: 'rejection', topics: ['song'], scope: 'kind', kind_of: 'karaoke songs', text: 'he does not like karaoke', words_kind: 'paraphrase' } });
  assert.equal(wide.status, 422);
  assert.match(wide.text, /paraphrase cannot set scope/);
  ok(await tool(d, lead, 'relay', { project: 'demo', precedent: { kind: 'rejection', scene: 'whole film', topics: ['song'], scope: 'kind', kind_of: 'brass band songs', text: 'no brass band songs anywhere', words_kind: 'verbatim', source: [{ file: 'film/story.md', quote: 'keep the opening slow and quiet' }] } }));
  // A lane cannot relay.
  assert.equal((await tool(d, lane, 'relay', { project: 'demo', precedent: { kind: 'note', text: 'x', words_kind: 'verbatim' } })).status, 403);
  const v = ok(await readUri(lane, 'cut0://precedents/demo'));
  const lines = v.precedents.map((p) => p.line);
  assert.ok(lines.some((l) => /^no to this one item \("the karaoke one"\), not to others like it/.test(l)), lines.join('\n'));
  assert.ok(lines.some((l) => /^no to a kind of item: brass band songs; relayed, verbatim/.test(l)), lines.join('\n'));
  assert.ok(v.precedents.findIndex((p) => p.scope === 'kind') < v.precedents.findIndex((p) => p.scope === 'item'), 'wider precedents first');
  const sourced = v.precedents.find((p) => p.source?.length);
  assert.deepEqual(sourced.source[0], { file: 'film/story.md', quote: 'keep the opening slow and quiet', line: 5 }, 'the line is found when shown, across a line break');
});

test('standing precedents come with every call that names a scene or topics; find searches the union of phrasings', async () => {
  const b = ok(await tool(d, other, 'brief', { project: 'demo', scene: 'intro-the-first-light', topics: ['song'] }));
  const intro = d.store.sceneFor('demo', 'intro-the-first-light').id;
  const endingScene = d.store.sceneFor('demo', 'ending').id;
  assert.equal(b.scene, intro, 'a scene named by its key');
  assert.ok(b.standing.some((p) => p.kind === 'pick'), 'the scene\'s pick');
  assert.ok(b.standing.some((p) => p.scope === 'kind' && p.kind_of === 'brass band songs'), 'the kind-wide no on a shared topic');
  // A no to one item in another scene, on a shared topic, comes too, with its scope as the owner gave it.
  const ending = b.standing.find((p) => p.scene === endingScene);
  assert.equal(ending.scope, 'item');
  assert.match(ending.line, /not to others like it/);
  const noTopic = ok(await tool(d, other, 'brief', { project: 'demo', scene: 'intro-the-first-light' }));
  assert.ok(!noTopic.standing.some((p) => p.scene === endingScene), 'without the topic, another scene\'s one-item no stays there');
  assert.equal(ok(await tool(d, other, 'brief', { project: 'demo', scene: intro })).scene, intro, 'or by its id');
  const unknown = ok(await tool(d, other, 'brief', { project: 'demo', scene: 'The ferry' }));
  assert.deepEqual([unknown.scene, unknown.scene_name, unknown.branches], [null, 'The ferry', []], 'a scene no record has made yet holds nothing');
  assert.equal((await tool(d, other, 'brief', { project: 'demo', scene: 'sc999999' })).status, 404);
  assert.equal((await tool(d, other, 'brief', { scene: intro })).status, 422, 'a scene is of one project');
  assert.equal(b.branches.length, 1);
  assert.match(b.line, /standing precedents? to follow/);
  const post = ok(await tool(d, other, 'board_post', { project: 'demo', kind: 'document', title: 'notes on the opening', body: 'draft', made: { how: 'written', basis: 'judged' }, key: 'dg-1', scene: 'intro-the-first-light', topics: ['song'] }));
  assert.ok(post.standing.length >= 2);
  const prop = ok(await tool(d, other, 'propose', { project: 'demo', topics: ['song'], claims: [{ subject: 'project', predicate: 'song.idea', value: 'try a hum' }] }));
  assert.ok(prop.standing.some((p) => p.kind_of === 'brass band songs'));
  // One phrasing misses; the union of phrasings in the owner's words finds the precedent.
  const miss = ok(await tool(d, other, 'find', { project: 'demo', phrasings: ['orchestral score for the finale'] }));
  assert.ok(!miss.records.some((i) => i.type === 'precedent' && /brass/.test(i.line)));
  const hit = ok(await tool(d, other, 'find', { project: 'demo', phrasings: ['orchestral score for the finale', 'a brass band song at the end', 'big emotional music'], topics: ['song'] }));
  assert.ok(hit.records.some((i) => i.type === 'precedent' && /brass band songs/.test(i.line)), JSON.stringify(hit.records));
  assert.ok(hit.standing.length >= 1, 'topics push standing ones too');
  const concepts = ok(await tool(d, other, 'find', { phrasings: ['starts quietly'] }));
  assert.ok(concepts.items.some((i) => i.type === 'concept' && i.id === 'slow-open'), JSON.stringify(concepts.items));
  const listed = ok(await tool(d, other, 'find', { project: 'demo', type: 'precedent', status: 'standing' }));
  assert.ok(listed.count >= 3);
  // The vocabulary has words, not records.
  const voc = ok(await readUri(other, 'cut0://vocabulary'));
  assert.ok(voc.topics.includes('song') && voc.concepts.some((c) => c.id === 'slow-open') && voc.scenes.some((x) => x.key === 'intro-the-first-light' && x.id === intro && x.name === 'Intro: the first light'));
  assert.ok(!JSON.stringify(voc).includes('no brass band songs anywhere'));
});

test('class P records reach agents only when the owner shares them; held media in a record is withheld', async () => {
  const lead = d.leadToken;
  const p = ok(await tool(d, lead, 'relay', { project: 'demo', precedent: { kind: 'note', topics: ['people'], text: 'a private note naming someone', words_kind: 'verbatim', class: 'P' } }));
  const hidden = await readUri(lane, `cut0://precedent/${p.id}`);
  assert.equal(hidden.status, 404);
  assert.ok(!JSON.stringify(ok(await tool(d, lane, 'find', { project: 'demo', phrasings: ['private note naming someone'] }))).includes('naming someone'));
  assert.equal((await ownerPost(d, 'setting', { project: 'demo', name: 'share.private', value: true })).status, 201);
  assert.equal(ok(await readUri(lane, `cut0://precedent/${p.id}`)).precedent.words.text, 'a private note naming someone');
  assert.equal((await ownerPost(d, 'setting', { project: 'demo', name: 'share.private', value: false })).status, 201);
  // The owner holds the first two seconds of the tone: the option and range that show them are withheld.
  assert.equal((await ownerPost(d, 'hold', { asset: tone, hold: [[0, 2]] })).status, 201);
  const dec = ok(await readUri(lane, `cut0://decision/${d.store.listDecisions({ project: 'demo' })[0].id}`)).decision;
  assert.deepEqual(dec.options[0].media, [{ withheld: 'about media the owner holds' }]);
  const br = ok(await readUri(lane, `cut0://branch/${d.store.listBranches({ project: 'demo' })[0].id}`)).branch;
  assert.deepEqual(br.ranges, [{ withheld: 'about media the owner holds' }]);
  assert.equal(ok(await readUri(lane, 'cut0://concept/slow-open')).concept.examples.length, 0);
  assert.equal((await ownerPost(d, 'release', { asset: tone })).status, 201);
  assert.equal(ok(await readUri(lane, 'cut0://concept/slow-open')).concept.examples.length, 1);
});

test('Markdown views come over MCP as text/markdown and as read-only files from the command line', async () => {
  const res = await mcp(lane, 'resources/read', { uri: 'cut0://md/demo/precedents' });
  assert.equal(res.status, 200, res.text);
  const c = res.json.result.contents[0];
  assert.equal(c.mimeType, 'text/markdown');
  assert.match(c.text, /^# Precedents: demo/);
  assert.match(c.text, /Read-only/);
  assert.match(c.text, /line 5 now/);
  const tools = (await mcp(lane, 'tools/list')).json.result.tools.map((t) => t.name);
  assert.ok(tools.includes('brief'));
  const out = path.join(dir, 'md-out');
  const cli = await new Promise((resolve) => execFile(process.execPath, [path.join(ROOT, 'bin', 'cut0.mjs'), 'md', '--project', 'demo', '--out', out],
    { env: { PATH: process.env.PATH, CUT0_API: d.api, CUT0_LANE_TOKEN: lane } }, (err, stdout, stderr) => resolve({ code: err ? err.code : 0, stdout, stderr })));
  assert.equal(cli.code, 0, cli.stderr);
  for (const f of ['brief.md', 'precedents.md', 'decisions.md', 'glossary.md']) assert.equal(fs.statSync(path.join(out, f)).mode & 0o777, 0o444, f);
  assert.match(fs.readFileSync(path.join(out, 'glossary.md'), 'utf8'), /## Slow open/);
  assert.match(fs.readFileSync(path.join(out, 'decisions.md'), 'utf8'), /Which song opens the film\?/);
});

test('a quote is found on its line after the text is rewrapped', () => {
  assert.equal(lineOfQuote('a\nb\nkeep it\n  slow\n', 'keep it slow'), 3);
  assert.equal(lineOfQuote('nothing here', 'keep it slow'), null);
});

test('a guide from a lane; the owner says how a step went through begin and finish, and its help fades', async () => {
  const g = ok(await tool(d, lane, 'propose', {
    project: 'demo',
    guides: [{ title: 'Trim the opening', goal: 'a 3 s opening', why: 'the opening should breathe', subgoals: [{ label: 'Trim', steps: [{ do: 'press the blade key at 3 s', why: 'to cut there', check: 'a cut shows at 3 s', technique: 'slow-open' }] }] }],
  })).records.guides[0];
  assert.equal((await ownerPost(d, 'practice', { project: 'demo', guide: g, step: 1, state: 'done-unaided' })).status, 201);
  const guide = ok(await readUri(lane, `cut0://guide/${g}`)).guide;
  assert.equal(guide.practice[0].voice, 'owner');
  assert.equal(guide.subgoals[0].steps[0].fade, 'hint');
  // Only the owner or the lead's relay records practice.
  assert.equal((await tool(d, lane, 'propose', { project: 'demo', practice: [{ guide: g, step: 1, state: 'done' }] })).status, 422);
});

test('the daemon seeds the editing concepts once; agents find them by name, alias or meaning', async () => {
  const seed = JSON.parse(fs.readFileSync(path.join(ROOT, 'src', 'concepts.json'), 'utf8')).concepts;
  const kinds = seed.filter((c) => !c.broader?.length);
  const techniques = seed.filter((c) => c.broader?.length > 0);
  assert.equal(techniques.length, 50);
  assert.ok(kinds.length >= 5 && kinds.length <= 7, `expected 5 to 7 broader kinds, got ${kinds.length}`);
  const kindIds = new Set(kinds.map((k) => k.id));
  for (const c of techniques) assert.ok(c.broader.every((b) => kindIds.has(b)), `${c.id} broader must point to a seeded kind`);
  for (const c of seed) assert.ok(!c.feels_like, `${c.id} carries no feeling words`);
  const j = ok(await readUri(lane, 'cut0://concept/j-cut')).concept;
  assert.equal(j.author, 'cut0.daemon');
  assert.ok(j.app_steps[0].app === 'Final Cut Pro' && j.app_steps[0].steps.length > 0);
  assert.ok(j.sources.every((u) => u.startsWith('https://')));
  const allList = ok(await readUri(lane, 'cut0://concepts')).concepts;
  const jRow = allList.find((c) => c.id === 'j-cut');
  assert.deepEqual(jRow.broader, ['sound']);
  assert.deepEqual(jRow.broader_labels, [{ id: 'sound', label: 'Sound' }]);
  assert.equal(jRow.broader_label, 'Sound');
  const found = ok(await tool(d, lane, 'find', { phrasings: ['audio of the next shot comes in early', 'pre-lap'] }));
  assert.equal(found.items.find((i) => i.type === 'concept')?.id, 'j-cut', JSON.stringify(found.items.slice(0, 3)));
  // A restart writes nothing new.
  const { seedConcepts } = await import('../src/seed.mjs');
  const again = seedConcepts(d.store);
  assert.deepEqual([again.added, again.changed], [0, 0]);
  const md = ok(await readUri(lane, 'cut0://md/glossary')).markdown;
  assert.match(md, /## J-cut\n\nAlso: audio lead/);
});

test('the skill for agents is served as Markdown and names only tools the door has', async () => {
  const res = await mcp(lane, 'resources/read', { uri: 'cut0://skill' });
  const text = res.json.result.contents[0].text;
  assert.match(text, /^---\nname: cut0\ndescription: /);
  const { TOOLS } = await import('../src/mcp.mjs');
  const names = new Set(TOOLS.map((t) => t.name));
  for (const [, name] of text.matchAll(/`([a-z_]+)`/g)) if (/^(lane_|board_|find|read|brief|propose|relay|export_)/.test(name)) assert.ok(names.has(name), name);
  assert.ok(!text.includes(String.fromCharCode(0x2014)), 'no em dash');
});

test('a version may hold a whole file: propose writes it once and answers', async () => {
  const before = d.store.listBranches({ project: 'demo' }).length;
  const res = await tool(d, lane, 'propose', { project: 'demo', branches: [{ scene: 'Whole', label: 'all of it', rationale: 'nothing of the take is left out', ranges: [`cut0://asset/${tone}`, { asset: tone }] }] });
  assert.ok(res.status < 300, res.text);
  assert.equal(d.store.listBranches({ project: 'demo' }).length, before + 1);
});

test('markdown.brief formats unbuilt versions as "unbuilt" instead of "null s"', async () => {
  const res = await tool(d, lane, 'propose', {
    project: 'demo',
    branches: [{ scene: 'Whole', label: 'planned cut', rationale: 'not cut yet', state: 'not built' }],
  });
  assert.equal(res.status, 201, res.text);
  const id = res.json.records.branches[0];
  const md = ok(await readUri(lane, 'cut0://md/demo/brief')).markdown;
  assert.match(md, new RegExp(`\\*\\*${id}\\*\\* planned cut, [^,]+, unbuilt`));
  assert.ok(!md.includes('null s'), `unexpected "null s" in brief markdown:\n${md}`);
});
