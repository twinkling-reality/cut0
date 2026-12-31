// An agent names a clip by the number the person says, "#4" (src/clip-numbers.mjs), wherever a clip may be named,
// and every answer that hands out clips has the number. Without the # it is a name like any other.
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';
import test, { after, before } from 'node:test';
import { boardGet, mint, ownerPost, request, bearer, startTestDaemon, tmpDir, tool } from './helpers.mjs';
import { DAEMON, extractorActor } from '../src/store.mjs';

let d; let token; let dir;
const probe = extractorActor('probe', 'ffprobe', 'test');
const id = (i) => `a${String(i).padStart(16, '0')}`;
const add = (film, i, name, more = {}) => d.store.recordAsset(probe, film, { id: id(i), path: path.join(dir, film, name), type: 'video', probe: { type: 'video', bytes: 1000 + i, width: 1920, height: 1080, duration: 20, duration_exact: '20', fps: 25, rate: '25/1' }, ...more });
const read = async (uri) => { const r = await request(`${d.api}/api/read?uri=${encodeURIComponent(uri)}`, { headers: bearer(token) }); return r; };
const version = (ranges, extra = {}) => ({ project: 'film', branches: [{ scene: 'Opening', label: 'Opening v1', rationale: 'starts on the harbour', ranges, ...extra }] });

before(async () => {
  dir = fs.realpathSync(tmpDir('numbers-agent'));
  d = await startTestDaemon('numbers-agent', { workFolders: false, claudeCode: false, fcpWatch: false });
  for (const p of ['film', 'second']) d.store.createProject(DAEMON, { id: p, title: p });
  for (const [i, name] of [[1, 'harbour.mov'], [2, 'cliff.mov'], [3, 'kept-back.mov'], [4, '2.mov']]) add('film', i, name);
  add('second', 9, 'elsewhere.mov'); add('second', 10, 'far.mov'); for (let i = 11; i < 16; i++) add('second', i, `more-${i}.mov`);
  assert.ok((await ownerPost(d, 'scene', { project: 'film', action: 'add', name: 'Opening' })).status < 300);
  assert.ok((await ownerPost(d, 'hold', { project: 'film', asset: id(3), hold: true })).status < 300);
  token = await mint(d, 'cutter', ['read', 'propose']);
});
after(() => d?.stop());

test('a version, a claim and a label of clips named by their numbers', async () => {
  const r = await tool(d, token, 'propose', version([{ asset: '#1', in: 1, out: 3 }, { file: '#4', in: 0, out: 2 }, { asset: '2', in: 0, out: 1 }]));
  assert.ok(r.status < 300, r.text);
  assert.deepEqual(d.store.getBranch(r.json.records.branches[0]).ranges.map((x) => x.asset), [id(1), id(4), id(4)], '2 with no # is the file 2.mov');
  const more = await tool(d, token, 'propose', { project: 'film', claims: [{ subject: { asset: '#2', in: 1, out: 2 }, predicate: 'shows', value: 'boats', confidence: 0.8, evidence: [] }], range_facts: [{ asset: '#2', from_s: 0, to_s: 2, kind: 'label', label: 'the cliff' }] });
  assert.ok(more.status < 300, more.text);
  assert.equal(d.store.listClaims({ project: 'film' })[0].about.asset, id(2));
});

test('an address, a search and a showing take numbers, and answers have them', async () => {
  const one = await read('cut0://asset/#2');
  assert.equal(one.status, 200, one.text); assert.equal(one.json.asset.id, id(2)); assert.equal(one.json.asset.number, 2);
  assert.equal((await read('cut0://range/#2/1-3')).status, 200);
  assert.equal((await read('cut0://seconds/film/%232')).json.clip, id(2));
  const list = (await read('cut0://footage/film?limit=10')).json;
  assert.ok(list.matches.length); for (const m of list.matches) assert.equal(m.number, Number(m.asset.slice(1)));
  assert.deepEqual([...new Set((await read('cut0://footage/film?q=#2&limit=10')).json.matches.map((m) => m.asset))], [id(2)]);
  const found = await tool(d, token, 'find', { project: 'film', text: '#4, #1' });
  assert.deepEqual(found.json.items.map((x) => [x.id, x.number]).sort(), [[id(1), 1], [id(4), 4]]);
  const all = await tool(d, token, 'find', { project: 'film', type: 'asset' });
  assert.ok(all.json.items.every((x) => x.number === Number(x.id.slice(1))));
  const shown = await tool(d, token, 'show_footage', { project: 'film', clips: [{ asset: '#1', in: 1, out: 3, why: 'the boats' }] });
  assert.ok(shown.status < 300, shown.text); assert.deepEqual([shown.json.items[0].clip, shown.json.items[0].number], [id(1), 1]);
});

test('each clip that is found, and the clip itself, says how long it is and when it was filmed, and no file name', async () => {
  const run = d.store.startRun(extractorActor('meta', 'ffprobe', 'test'), 'film', { asset: id(1) }); d.store.observe(run, [{ name: 'meta.taken', value: { day: '2025-06-14', time: '2025-06-14T18:05:09+12:00' } }]);
  const other = d.store.startRun(extractorActor('meta', 'ffprobe', 'test'), 'film', { asset: id(2) }); d.store.observe(other, [{ name: 'meta.taken', value: { day: '2025-06-15' } }]);
  d.store.observe(d.store.startRun(extractorActor('speech', 'made up', 'test'), 'film', { asset: id(1) }), [{ name: 'speech.text', class: 'D', about: { asset: id(1), in: '1', out: '3' }, value: { text: 'the lighthouse is over there' }, text: 'the lighthouse is over there' }]);
  const by = Object.fromEntries((await tool(d, token, 'find', { project: 'film', type: 'asset' })).json.items.map((x) => [x.number, [x.length_s, x.taken]]));
  assert.deepEqual(by, { 1: [20, '2025-06-14 18:05'], 2: [20, '2025-06-15'], 4: [20, undefined] });
  for (const ask of [{ text: 'lighthouse' }, { phrasings: ['a lighthouse'] }]) {
    const r = await tool(d, token, 'find', { project: 'film', ...ask }); const hit = r.json.items.find((x) => x.asset === id(1)); assert.ok(hit, r.text); assert.deepEqual([hit.number, hit.length_s, hit.taken], [1, 20, '2025-06-14 18:05'], r.text); assert.doesNotMatch(r.text, /harbour\.mov/);
    if (ask.phrasings) assert.match(r.json.how, /cut0 kit look \. --clip <number>/);
  }
  const one = await read(`cut0://asset/${id(1)}`); assert.deepEqual([one.json.length_s, one.json.taken], [20, '2025-06-14 18:05']); assert.doesNotMatch(one.text, /harbour\.mov/);
});

test('a clip has its address with the film before it too, and one of another film is one that is not there', async () => {
  const bare = (await read(`cut0://asset/${id(1)}`)).json; const uri = `cut0://asset/film/${id(1)}`;
  assert.deepEqual((await read(uri)).json, { ...bare, uri }); assert.equal((await read('cut0://asset/film/#2')).json.asset.id, id(2));
  const said = []; for (const [film, i] of [['film', 9], ['film', 99], ['no-such-film', 1], ['second', 1]]) { const r = await read(`cut0://asset/${film}/${id(i)}`); assert.equal(r.status, 404); said.push(r.json.problems[0].fix.replace(id(i), 'x')); }
  assert.deepEqual([...new Set(said)].map((x) => x.slice(0, 11)), ['no asset x.']);
  assert.equal((await read(`cut0://asset/second/${id(9)}`)).json.project, 'second');
});

test('held back, or of no clip: one answer', async () => {
  const said = [];
  for (const n of [3, 77]) {
    const list = [await read(`cut0://asset/#${n}`), await tool(d, token, 'find', { project: 'film', text: `#${n}` }), await tool(d, token, 'propose', version([{ asset: `#${n}`, in: 0, out: 1 }])), await tool(d, token, 'show_footage', { project: 'film', clips: [{ asset: `#${n}`, in: 0, out: 1, why: 'it' }] })];
    for (const r of list) { assert.equal(r.status, 404, r.text); assert.match(r.text, new RegExp(`no clip of film has the number #${n}`)); }
    said.push(list.map((r) => r.text.replaceAll(`#${n}`, '#n')).join('\n').replace(/"(id|call)":"?[^",]+"?/g, ''));
  }
  assert.equal(said[0], said[1]);
});

test('the page: every clip has its number, and is found by it', async () => {
  const index = (await boardGet(d, '/api/board/media?project=film&kind=video&index=1')).json;
  assert.deepEqual(Object.fromEntries(index.clips.map((c) => [c[0], c[4]])), { [id(1)]: 1, [id(2)]: 2, [id(3)]: 3, [id(4)]: 4 });
  const by = (await boardGet(d, '/api/board/media?project=film&numbers=4,1,99')).json;
  assert.deepEqual(by.assets.map((a) => [a.id, a.number]), [[id(4), 4], [id(1), 1]]);
  assert.deepEqual(by.no_clip, [99]);
  assert.equal((await boardGet(d, `/api/board/asset/${id(2)}/record?project=film`)).json.number, 2);
});

test('the page: a clip counts in every folder it lies in, and each says which', async () => {
  d.store.createProject(DAEMON, { id: 'trip', title: 'trip' });
  const at = (i, ...names) => { for (const n of names) add('trip', i, n); };
  for (const f of ['First Album', 'Second Album']) { fs.mkdirSync(path.join(dir, 'trip', f), { recursive: true }); d.store.addFolder(DAEMON, 'trip', { path: path.join(dir, 'trip', f) }); }
  at(21, 'First Album/a.mov'); at(22, 'First Album/b.mov', 'Second Album/b.mov'); at(23, 'Second Album/c.mov', 'Second Album/c again.mov');
  const list = (await boardGet(d, '/api/board/folders?project=trip')).json.folders.filter((f) => / Album$/.test(f.name));
  assert.deepEqual(list.map((f) => [f.name, f.count, f.kinds.video]).sort(), [['First Album', 2, 2], ['Second Album', 2, 2]]);
  const r = (await boardGet(d, '/api/board/media?project=trip&sources=files&index=1')).json;
  const inside = Object.fromEntries(r.clips.map((c) => [c[0], r.folder_sets[c[5]].map((i) => r.folders[i].name).sort()]));
  assert.deepEqual(inside, { [id(21)]: ['First Album'], [id(22)]: ['First Album', 'Second Album'], [id(23)]: ['Second Album'] });
  const one = (await boardGet(d, `/api/board/media?project=trip&sources=files&folder=${encodeURIComponent(list.find((f) => f.name === 'Second Album').id)}`)).json;
  assert.deepEqual(one.assets.map((a) => a.id).sort(), [id(22), id(23)]);
  const film = (await boardGet(d, '/api/board/media?project=film&sources=files&index=1')).json;
  assert.equal(film.folders, undefined, 'one folder is nothing to narrow by');
});
