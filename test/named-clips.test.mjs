// An agent proposes with what it has: a clip's file name, or a version file it saved in a followed
// folder. It hears the ids, and nothing it did not say itself: a clip that is held back, of another
// film or not there at all is answered word for word the same.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test, { after, before } from 'node:test';
import { bearer, mint, ownerPost, request, startTestDaemon, tmpDir, tool } from './helpers.mjs';
import { DAEMON, extractorActor } from '../src/store.mjs';

let d; let token; let work; let other;
const probe = extractorActor('probe', 'ffprobe', 'test');
const id = (i) => `a${String(i).padStart(16, '0')}`;
const FILES = { harbour: [1, 'GX_0412 harbour.mov'], cliff: [2, 'DJI_0077.mp4'], back: [3, 'kept-back-one.mov'], twinA: [4, 'same-name.mov'], twinB: [5, 'same-name.mov'], partly: [6, 'half-held.mov'] };
const add = (film, i, name, dir = film) => d.store.recordAsset(probe, film, { id: id(i), path: `/made-up/${dir}/${i}/${name}`, type: 'video', probe: { type: 'video', bytes: 1000 + i, width: 1920, height: 1080, duration: 20, duration_exact: '20', fps: 25, rate: '25', frames: 500, codec: 'hevc' } });
const propose = (body) => tool(d, token, 'propose', { project: 'film', ...body });
const version = (ranges, extra = {}) => ({ branches: [{ scene: 'Opening', label: 'Opening v1', rationale: 'starts on the harbour', ranges, ...extra }] });
const save = (rel, doc, root = work) => { const f = path.join(root, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, typeof doc === 'string' ? doc : JSON.stringify(doc)); };
const names = [...Object.values(FILES).map(([, n]) => n), 'elsewhere.mov', 'sea-cut', 'tide-v4'];
const saysNoName = (text) => { for (const n of names) assert.ok(!text.toLowerCase().includes(n.toLowerCase()), `${n} in ${text.slice(0, 500)}`); };

before(async () => {
  work = tmpDir('named-work'); other = tmpDir('named-other');
  d = await startTestDaemon('named-clips', { workFolders: false, workFoldersSettleMs: 0, claudeCode: false, fcpWatch: false });
  for (const p of ['film', 'second']) d.store.createProject(DAEMON, { id: p, title: p });
  for (const [i, name] of Object.values(FILES)) add('film', i, name);
  add('second', 9, 'elsewhere.mov');
  for (const name of ['Opening', 'Tide']) assert.ok((await ownerPost(d, 'scene', { project: 'film', action: 'add', name })).status < 300);
  assert.ok((await ownerPost(d, 'hold', { project: 'film', asset: id(3), hold: true })).status < 300);
  for (const [project, folder] of [['film', work], ['second', other]]) assert.ok((await ownerPost(d, 'work_folder', { project, folder, on: true })).status < 300);
  token = await mint(d, 'cutter', ['read', 'propose']);
});
after(() => d?.stop());

test('a version of clips named by their files is kept with their ids, and the answer gives them', async () => {
  const r = await propose(version([{ file: 'GX_0412 harbour.mov', in: 1, out: 3 }, { asset: 'dji_0077.MP4', in: 0, out: 2 }, { asset: id(2), in: 4, out: 5 }]));
  assert.ok(r.status < 300, r.text);
  assert.deepEqual(r.json.named, [{ at: 'branches[0].ranges[0]', asset: id(1) }, { at: 'branches[0].ranges[1]', asset: id(2) }]);
  assert.match(r.json.line, /ids of what you named by file are in named/);
  assert.deepEqual(d.store.getBranch(r.json.records.branches[0]).ranges.map((x) => x.asset), [id(1), id(2), id(2)]);
  saysNoName(r.text);
  // A claim, a label and what a question shows, the same way; a whole path is as good as a name.
  const more = await propose({
    claims: [{ subject: { asset: '/made-up/film/1/GX_0412 harbour.mov', in: 1, out: 2 }, predicate: 'shows', value: 'boats', confidence: 0.8, evidence: [] }],
    range_facts: [{ file: 'DJI_0077.mp4', from_s: 0, to_s: 2, kind: 'label', label: 'the cliff from above' }],
    decisions: [{ choice: 'opening-shot', scene: 'Opening', question: 'Which one opens it?', options: [{ id: 'a', label: 'the harbour', media: [{ file: 'GX_0412 harbour.mov', in: 0, out: 2 }] }, { id: 'b', label: 'the cliff', media: [{ asset: id(2), in: 0, out: 2 }] }] }],
  });
  assert.ok(more.status < 300, more.text);
  assert.deepEqual(more.json.named.map((n) => n.asset).sort(), [id(1), id(1), id(2)]);
  const many = await tool(d, token, 'propose_many', { project: 'film', items: [{ file: 'DJI_0077.mp4', from_s: 2, to_s: 4, kind: 'label', label: 'the sea below' }, version([{ file: 'DJI_0077', in: 0, out: 1 }], { label: 'Opening v2' })] });
  assert.ok(many.status < 300, many.text);
  assert.deepEqual(many.json.named.map((n) => n.at), ['items[0]', 'items[1].branches[0].ranges[0]']);
});

test('held back, of another film, or not there: one answer, word for word', async () => {
  const says = async (name) => { const r = await propose(version([{ file: name, in: 0, out: 1 }])); assert.equal(r.status, 404, `${name}: ${r.text}`); saysNoName(r.text); return r.text.replaceAll(name, '<name>'); };
  const gone = await says('nothing-like-it.mov');
  assert.equal(await says('kept-back-one.mov'), gone);
  assert.equal(await says('elsewhere.mov'), gone);
  assert.equal(await says('/made-up/second/9/elsewhere.mov'), gone);
  assert.equal(await says('kept-back-one'), gone);
  // A name is matched whole, so that none can be guessed letter by letter.
  assert.equal(await says('GX_0412 har'), gone);
  assert.match(gone, /branches\[0\]\.ranges\[0\]\.file/);
  assert.match(gone, /cut0:\/\/footage\/film\?q=/);
  // As an asset: the same, and what is no file's name is refused as any id that is not there.
  const as = async (asset) => (await propose(version([{ asset, in: 0, out: 1 }]))).text.replaceAll(asset, '<name>');
  assert.equal(await as('kept-back-one.mov'), await as('nothing-like-it.mov'));
  assert.equal(await as('kept-back-one'), await as('nothing-like-it'));
  // An agent whose work is in the other film hears nothing of this one either.
  const lane = (await request(`${d.api}/api/tokens`, { method: 'POST', body: { lane: 'elsewhere', scopes: ['read', 'propose'], project: 'second' }, headers: bearer(d.leadToken) })).json.token;
  const ask = async (name) => (await tool(d, lane, 'propose', { project: 'film', ...version([{ file: name, in: 0, out: 1 }]) })).text;
  assert.equal(await ask('DJI_0077.mp4'), await ask('nothing-like-it.mov'));
});

test('a name two clips carry gives their ids, and no name is kept in any record', async () => {
  const r = await propose(version([{ file: 'same-name.mov', in: 0, out: 1 }]));
  assert.equal(r.status, 404);
  assert.match(r.json.line, new RegExp(`2 clips of film have that file name: ${id(4)}, ${id(5)}`));
  assert.equal((await propose(version([{ file: '/made-up/film/5/same-name.mov', in: 0, out: 1 }], { label: 'by its path' }))).json.named[0].asset, id(5));
  const kept = d.store.db.prepare("SELECT payload FROM events WHERE actor_type = 'agent'").all().map((x) => x.payload).join('\n') + JSON.stringify(d.store.db.prepare('SELECT * FROM calls').all());
  saysNoName(kept);
});

test('a version file of a followed folder is proposed by its name', async () => {
  save('cuts/sea-cut.json', { part: 'the sea', version: 'v1', shots: [{ media: 'GX_0412 harbour.mov', in: 2, out: 4 }, { media: 'DJI_0077.mp4', in: 1, out: 3 }] });
  const r = await propose({ branches: [{ scene: 'Opening', label: 'The sea, first cut', rationale: 'for the calm start', version_file: 'sea-cut.json' }] });
  assert.ok(r.status < 300, r.text);
  const b = r.json.records.branches[0];
  assert.deepEqual(r.json.named, [{ at: 'branches[0].version_file', ranges: [`cut0://range/${id(1)}/2-4`, `cut0://range/${id(2)}/1-3`] }]);
  assert.deepEqual(d.store.getBranch(b).ranges.map((x) => x.asset), [id(1), id(2)]);
  saysNoName(r.text);
  // From then on it is that file's version: saved again, it plays what the file says.
  save('cuts/sea-cut.json', { part: 'the sea', version: 'v1', shots: [{ media: 'DJI_0077.mp4', in: 0, out: 3 }] });
  d.workFolders.tick(); d.workFolders.tick();
  assert.deepEqual(d.store.getBranch(b).ranges.map((x) => x.asset), [id(2)]);
  const again = await propose({ branches: [{ scene: 'Opening', label: 'The sea, once more', rationale: 'the same file', version_file: path.join(work, 'cuts', 'sea-cut.json') }] });
  assert.ok(again.status < 300, again.text);
  assert.deepEqual(again.json.named.map((n) => n.version), [b]);
  assert.match(again.json.line, new RegExp(`has it as ${b}, so nothing was added twice`));
  assert.equal(d.store.listBranches({ project: 'film' }).filter((x) => /The sea/.test(x.label)).length, 1);
});

test('a name with another ending is the one clip it fits, the same in a version file and in what is proposed', async () => {
  const at = async (kind, body) => (await ownerPost(d, kind, { project: 'film', ...body })).status;
  add('film', 20, 'pan.mp4'); add('film', 21, 'reef.mp4'); add('film', 22, 'reef.mov'); add('film', 23, 'twice.mp4'); add('film', 24, 'twice.mxf');
  add('film', 28, 'cafe\u0301 door.mp4'); // an accent written apart, as a Mac's older disks gave it
  add('film', 25, 'hidden.mp4'); add('film', 26, 'veiled.mp4'); add('film', 27, 'veiled.mxf');
  for (const i of [25, 27]) assert.ok(await at('hold', { asset: id(i), hold: true }) < 300);
  const shots = [{ media: 'pan.mov', in: 2, out: 4 }, { media: 'reef.mov', in: 1, out: 3 }, { media: 'caf\u00e9 door.mp4', in: 0, out: 1 }]; // the last two by their whole name
  const want = [id(20), id(22), id(28)];
  const have = new Set(d.store.listBranches({ project: 'film' }).map((b) => b.id));
  save('cuts/Opening-v7.json', { part: 'Opening', version: 'v7', shots });
  d.workFolders.tick(); d.workFolders.tick();
  const [followed] = d.store.listBranches({ project: 'film' }).filter((b) => !have.has(b.id));
  assert.deepEqual(followed.ranges.map((r) => r.asset), want);
  save('cuts/reef-cut.json', { part: 'nowhere else', version: 'v1', shots });
  const filed = await propose({ branches: [{ scene: 'Tide', label: 'The reef', rationale: 'calm', version_file: 'reef-cut.json' }] });
  assert.deepEqual(filed.json.named, [{ at: 'branches[0].version_file', ranges: [`cut0://range/${id(20)}/2-4`, `cut0://range/${id(22)}/1-3`, `cut0://range/${id(28)}/0-1`], other_ending: [1] }], filed.text);
  const said = await propose(version(shots.map(({ media, ...r }) => ({ file: media, ...r })), { label: 'by name' }));
  assert.deepEqual(said.json.named, [{ at: 'branches[0].ranges[0]', asset: id(20), other_ending: true }, { at: 'branches[0].ranges[1]', asset: id(22) }, { at: 'branches[0].ranges[2]', asset: id(28) }], said.text);
  assert.match(said.json.line, /another ending[^]*Check that it is the clip you mean/);
  assert.doesNotMatch(said.text, /\.mp4/, 'not which ending cut0 has');
  for (const r of [filed, said]) assert.deepEqual(d.store.getBranch(r.json.records.branches[0]).ranges.map((x) => x.asset), want);

  // Two fit: their ids. None fits (a range past its end, another kind): as one that is not there. One that is
  // held back counts as not there, alone and beside one that is not.
  const ask = async (file, r = { in: 0, out: 1 }) => { const a = await propose(version([{ file, ...r }], { label: 'one more try' })); return { status: a.status, named: a.json?.named, text: a.text.replaceAll(file, '<name>') }; };
  const gone = (await ask('nothing-like-it.mov')).text;
  assert.match((await ask('twice.mov')).text, new RegExp(`2 clips of film have that file name with another ending: ${id(23)}, ${id(24)}`));
  for (const [file, r] of [['pan.mov', { in: 19, out: 21 }], ['pan.wav'], ['hidden.mov']]) assert.equal((await ask(file, r)).text, gone, file);
  const veiled = await ask('veiled.mov');
  assert.deepEqual(veiled.named, [{ at: 'branches[0].ranges[0]', asset: id(26), other_ending: true }], veiled.text);
  save('cuts/mixed-cut.json', { part: 'nowhere', version: 'v2', shots: ['twice.mov', 'hidden.mov', 'veiled.mov', 'pan.wav'].map((media) => ({ media, in: 0, out: 1 })) });
  assert.match((await propose({ branches: [{ scene: 'Tide', label: 'Mixed', rationale: 'x', version_file: 'mixed-cut.json' }] })).text, /of that file's 4 shots, cut0 finds no clip of film for 1, 2, 4:/);
});

test('a version file that cannot be one says which shots, and one that is not there says only that', async () => {
  save('cuts/tide-v4.json', { part: 'nowhere', version: 'v4', shots: [{ media: 'DJI_0077.mp4', in: 1, out: 2 }, { media: 'kept-back-one.mov', in: 0, out: 1 }, { media: 'not-there.mov', in: 0, out: 1 }, { what: 'black' }] });
  const ask = (name) => propose({ branches: [{ scene: 'Tide', label: 'Tide v4', rationale: 'a try', version_file: name }] });
  const r = await ask('tide-v4.json');
  assert.equal(r.status, 404, r.text);
  assert.match(r.text, /of that file's 4 shots, cut0 finds no clip of film for 2, 3:/);
  assert.match(r.text, /does not say enough of shots 4/);
  saysNoName(r.text);
  save('cuts/elsewhere-v1.json', { part: 'x', version: 'v1', shots: [{ media: 'elsewhere.mov', in: 0, out: 1 }] }, other);
  d.workFolders.tick();
  const none = (await ask('never-saved.json')).text;
  assert.equal((await ask('elsewhere-v1.json')).text, none);
  assert.match(none, /no version file in a folder cut0 follows for film has that name/);
  save('broken-v1.json', '{"shots": [');
  assert.match((await ask('broken-v1.json')).text, /cannot be read as a version: the file is not valid JSON/);
  assert.match((await propose({ branches: [{ scene: 'Tide', label: 'x', rationale: 'x', version_file: 'tide-v4.json', ranges: [] }] })).text, /give version_file or ranges, not both/);
});
