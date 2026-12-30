// An agent asks for footage in its own words, in several ways at once. It is answered with the shots, whatever
// type it names, and told how much was looked through: nothing found is never told as nothing there.
import assert from 'node:assert/strict';
import test, { after, before } from 'node:test';
import { CLIPS, SEVEN, asset, makeAskedFilm, nameOf, putPictureModel } from './asked-made.mjs';
import { mint, ownerPost, startTestDaemon, tool } from './helpers.mjs';
import { DAEMON, extractorActor } from '../src/store.mjs';
import { lengthOf, lookedLine, nextStep, picturesLine } from '../src/footage/looked.mjs';
import { SIGLIP2_DIM, upsertVisualEmbeddings } from '../src/visual-search.mjs';
import { SPEECH_AT } from '../src/speech-switch.mjs';

let d; let token;
const find = async (args) => { const r = await tool(d, token, 'find', { project: 'film', ...args }); assert.equal(r.status, 200, r.text); return r.json; };
const share = async (value) => assert.equal((await ownerPost(d, 'setting', { project: 'film', name: 'share.speech', value })).status, 201);
const names = (r) => r.items.map((x) => nameOf(x.asset));
const READ = 'Searched 8 clips (2 minutes). Known of 9 clips: seen in stills 7, seen in motion 0, heard clearly in none of 2 that talk (not measured, 7 not listened to yet), confirmed by a person 0. 1 more clip (40 seconds) is not read yet.';
const FACES = 'Faces are not looked for: the owner has them off for this film (vision.faces).';

before(async () => {
  d = await startTestDaemon('asked-ways', { workFolders: false, claudeCode: false, fcpWatch: false });
  makeAskedFilm(d.store);
  d.store.createProject(DAEMON, { id: 'empty', title: 'Nothing in it' });
  token = await mint(d, 'cutter', ['read']);
});
after(() => d?.stop());

test('asked in several ways, the shots are answered first, whatever type is named, and records stand beside them', async () => {
  for (const shared of [false, true]) {
    await share(shared);
    for (const [i, call] of SEVEN.slice(0, 5).entries()) {
      const r = await find(call);
      const said = `call ${i + 1}, speech ${shared ? '' : 'not '}shared`;
      assert.ok(r.items.every((x) => x.type === 'shot'), said);
      assert.deepEqual(names(r).slice(0, shared ? 3 : 2).sort(), shared ? ['bench', 'dunes', 'girl'] : ['dunes', 'girl'], said);
      assert.equal(JSON.stringify(r).includes('the kite wants'), shared, said);
      assert.equal(r.looked, `${READ} ${shared ? 'Private records are' : 'What people say and private records are'} not searched: the owner has not shared them for this film. ${shared ? '' : `${SPEECH_AT} `}${FACES}`, said);
      assert.match(r.line, /^\d clips? fits?, best first\.( \d clips? ha(s|ve) a part of it: near holds the best, each with what it lacks\.)?( Without .*, which could not be looked for\.)?$/, said);
      assert.ok(r.records.length && r.records.every((x) => x.type !== 'shot'), said);
      assert.ok(JSON.stringify(r).length <= 4000, said);
    }
  }
  const bench = (await find(SEVEN[0])).items.find((x) => x.asset === asset('bench'));
  assert.deepEqual([bench.from_s, bench.to_s, bench.said, bench.shows], [2, 6, CLIPS.bench.said, CLIPS.bench.text]);
  // A record asked for by its type is in items, and the shots stand beside it.
  const rules = await find({ ...SEVEN[0], type: 'concept' });
  assert.ok(rules.items.length && rules.items.every((x) => x.type === 'concept'));
  assert.ok(rules.shots.length && rules.shots.length <= 3 && rules.shots.every((x) => x.type === 'shot'));
  assert.ok(rules.looked.startsWith(READ));
});

test('one clip and a stretch of it are kept to, and so is how many are wanted', async () => {
  await share(true);
  assert.deepEqual(names(await find({ ...SEVEN[0], asset: asset('bench') })), ['bench']);
  const part = await find({ ...SEVEN[0], asset: asset('girl'), in: 4, out: 9 });
  assert.deepEqual(part.items.map((x) => [x.from_s, x.to_s]), [[4, 9]]);
  assert.match(part.looked, /^Searched 1 clip \(20 seconds\)\. Known of this clip: seen in stills, not seen in motion, not listened to yet, not confirmed by a person\. Private/);
  const one = await find({ ...SEVEN[0], limit: 1 });
  assert.deepEqual([one.count, one.more > 0], [1, true]);
  assert.match(one.line, / 1 given: limit \(up to 100\) gives more\.$/);
});

test('nothing found says how much was looked through, never that there is none, and one step that could find it', async () => {
  await share(false);
  for (const call of SEVEN.slice(5)) {
    const r = await find(call);
    assert.deepEqual([r.count, r.looked], [0, `${READ} ${FACES}`]);
    assert.match(r.line, /^What people say .*not searched/);
    assert.match(r.next, /^Nothing fits among what was searched, which does not say that there is none\. Next: say it 3 to 5 ways, .*find \{"project": "film", "phrasings"/);
  }
  const none = await find({ phrasings: ['a submarine', 'periscope'] });
  assert.deepEqual([none.count, none.items], [0, []]);
  assert.equal(none.line, 'Nothing fits among what was searched, which does not say that there is none.');
  assert.match(none.next, /^Next: ask again when the clips that are left are read: cut0:\/\/project\/film/);
  const far = await find({ phrasings: ['a submarine under an old pier at night'] });
  assert.match(far.line, /^Nothing fits all of it, which does not say that there is none\. \d clips? ha(s|ve) a part of it: near holds the best, each with what it lacks\. No clip has "at night", "submarine" or "pier"\.$/);
  assert.ok(!far.items.length && far.near.length && far.near.every((x) => x.why && x.without), JSON.stringify(far.near));
  assert.match(far.next, /^Next: /);
  assert.deepEqual((await find({ phrasings: ['what is it like', 'and then'] })).items, [], 'no word to look for finds nothing, not everything');
  // The address that searches the footage says the same, by the question it was asked.
  const read = async (q, project = 'film') => (await tool(d, token, 'read', { uri: `cut0://footage/${project}${q}` })).json;
  assert.match((await read('?q=submarine')).next, /Next: say it 3 to 5 ways/);
  assert.match((await read('?q=string&people=two&day=2026-02-01')).next, /Next: ask again with one condition less \(day, people\)\.$/);
  assert.equal((await read('?q=string')).looked, `${READ} ${FACES}`);
  assert.equal((await read('?q=string')).next, undefined);
  const said = await read('?speech_q=kite');
  assert.deepEqual([said.line, said.looked], [`What people say is not searched: the owner has not shared it for this film. ${SPEECH_AT}`, 'None of the 9 clips (3 minutes) was searched: the question is about what people say.']);
  assert.match(said.next, /^Next: .*Ask the owner to share what is said/);
  const heard = async (q) => (await tool(d, token, 'read', { uri: `cut0://speech/film?q=${q}` })).json;
  assert.equal((await heard('kite')).looked, said.looked);
  assert.equal((await heard('kite')).next.includes('the owner to share'), true);
  await share(true);
  // Of seven the pictures were read and nobody listened to them.
  assert.deepEqual([(await heard('kite')).looked, (await heard('kite')).next], ['Searched what is said in 2 clips (37 seconds). Heard clearly in none of 2 that talk (not measured). What is said in 7 more (2 minutes) is not read yet, which does not say that nobody talks in them.', undefined]);
  assert.match((await heard('periscope')).next, /^Nothing fits among .* Next: say it 3 to 5 ways/);
  await share(false);
  const facts = (await tool(d, token, 'read', { uri: 'cut0://facts/film?q=periscope' })).json;
  assert.deepEqual([facts.looked, /^Nothing fits among/.test(facts.next)], [`${READ} ${FACES}`, true]);
  assert.equal((await read('', 'empty')).looked, `This film has no clips yet. ${FACES}`);
  const kite = async () => (await read('?q=a kite', 'empty')).looked;
  assert.equal(await kite(), `This film has no clips yet. ${FACES}`);
  // While its folder is still gone through, that is no answer to what is in it.
  const scan = d.store.startJob(d.store.enqueueJob({ project: 'empty', ref: '/made-up/footage', kind: 'scan' }).id);
  const early = await read('?q=a kite', 'empty');
  assert.equal(early.looked, `Nothing was searched: cut0 is still finding the clips in the folder of this film. ${FACES}`);
  assert.match(early.next, /Next: ask again when the clips are found: cut0:\/\/project\/empty says how far cut0 is\.$/);
  const spoken = (await tool(d, token, 'read', { uri: 'cut0://speech/empty?q=kite' })).json;
  assert.equal(spoken.looked, 'Nothing was searched: cut0 is still finding the clips in the folder of this film.');
  assert.match(spoken.next, /Next: ask again when the clips are found/);
  const MORE = 'cut0 is still finding clips in a folder of this film, so more may come.';
  assert.equal((await find({ project: 'empty', type: 'asset' })).looked, MORE);
  for (const view of ['people', 'laughs', 'takes']) assert.ok((await read(`?view=${view}`, 'empty')).line.endsWith(MORE), view);
  d.store.finishJob(scan.id, 'done', {});
  assert.equal((await read('', 'empty')).looked, `This film has no clips yet. ${FACES}`);
  assert.equal(await kite(), `This film has no clips yet. ${FACES}`, 'the same question, asked again');
  assert.equal((await find({ project: 'empty', type: 'asset' })).looked, undefined);
  // A film that has clips and gets another folder says that more may come, and of a folder that was taken out nothing.
  const more = d.store.enqueueJob({ project: 'film', ref: '/made-up/more', kind: 'scan' });
  assert.equal((await read('?q=string')).looked, `${READ} ${MORE} ${FACES}`);
  assert.equal((await read('?q=string&asset=a0000000000000999')).looked, `That clip is not in this film. ${MORE} ${FACES}`);
  d.store.finishJob(d.store.startJob(more.id).id, 'done', {});
  assert.equal((await read('?q=string')).looked, `${READ} ${FACES}`);
  const anywhere = await tool(d, token, 'find', SEVEN[3]);
  assert.deepEqual([anywhere.json.items, anywhere.json.looked], [[], 'No footage was searched: it is searched in one film at a time, so name a project.']);
});

test('how long, how much was looked through, and the next step is one', () => {
  assert.deepEqual([0.6, 1, 59, 125, 3600, 9000].map(lengthOf), ['1 second', '1 second', '59 seconds', '2 minutes', '1 hour', '2.5 hours']);
  assert.equal(lookedLine({ read: 3, read_s: 0, described: 3, unread: 1, unread_s: 0 }), 'Searched 3 clips. 1 more clip is not read yet.', 'photographs have no length');
  const all = { unread: 0 };
  assert.match(nextStep('film', { ways: 3, coverage: all, pictures: true, speech: true }), /visual_q=/);
  assert.match(nextStep('film', { ways: 3, coverage: all, speech: true }), /share what is said/);
  assert.match(nextStep('film', { ways: 3, coverage: all }), /view=clips&sort=time/);
  assert.match(nextStep('film', { ways: 1, coverage: { read: 0, unread: 4 } }), /^Next: ask again when the clips are read/, 'no other words find what nobody read');
});

test('an answer with little in it says how many clips cannot be searched by picture, and why', async () => {
  const d = await startTestDaemon('little-found', { workFolders: false, claudeCode: false, fcpWatch: false });
  try {
    makeAskedFilm(d.store);
    const library = 'a0000000000000077';
    d.store.recordAsset(extractorActor('probe', 'probe', '1'), 'film', { id: library, path: 'fcp://library/clip_77', type: 'video', probe: { type: 'video', duration: 9, width: 640, height: 360, rate: '25' } });
    const token = await mint(d, 'cutter', ['read']);
    const find = async (args) => { const r = await tool(d, token, 'find', { project: 'film', ...args }); assert.equal(r.status, 200, r.text); return r.json; };
    const read = async (q) => (await tool(d, token, 'read', { uri: `cut0://footage/film${q}` })).json;
    const none = { phrasings: ['a submarine', 'periscope'] };
    assert.doesNotMatch((await find(none)).looked, /by picture/, 'not where pictures cannot be searched at all');
    assert.match((await find(none)).looked, /1 more clip \(40 seconds\) is not read yet\. 1 more is in a library only and cannot be read\./);
    putPictureModel(d.dataDir, ['tokenizer.model', 'onnx/text_model.onnx']);
    const line = (n, soon) => `${n} clips cannot be searched by picture: ${soon} not done yet, 1 known from a library only, with no file of its own.`;
    assert.ok((await find(none)).looked.endsWith(line(10, 9)), (await find(none)).looked);
    for (const c of ['girl', 'dunes', 'bench']) upsertVisualEmbeddings(d.store, 'film', asset(c), [{ t: 1, vec: new Float32Array(SIGLIP2_DIM).fill(0.03) }]);
    assert.ok((await find(none)).looked.endsWith(line(7, 6)), 'said as it is now, not as it was kept');
    assert.ok((await find({ text: 'submarine', type: 'observation' })).looked.endsWith(line(7, 6)));
    assert.ok((await read('?q=submarine')).looked.endsWith(line(7, 6)));
    assert.doesNotMatch((await read('')).looked, /by picture/, 'nor where much was found');
    // A clip that is held is in no number.
    assert.equal((await ownerPost(d, 'hold', { asset: asset('street'), hold: true })).status, 201);
    assert.ok((await find(none)).looked.endsWith(line(6, 5)));
    const one = await find({ ...none, asset: library });
    assert.match(one.looked, /^Nothing was searched\. 1 is in a library only and cannot be read\..* 1 clip cannot be searched by picture: known from a library only, with no file of its own\.$/);
  } finally { await d.stop(); }
  assert.equal(picturesLine({ soon: 0, fileless: 0 }), null);
  assert.equal(picturesLine({ soon: 1, fileless: 0 }), '1 clip cannot be searched by picture: not done yet.');
  assert.equal(picturesLine({ soon: 0, fileless: 4 }), '4 clips cannot be searched by picture: known from a library only, with no file of their own.');
});

test('where every clip was listened to and nobody speaks, no one is sent to the owner for what is said', async () => {
  const id = 'a00000000000000e1'; const E = extractorActor('sound', 'sound', '1');
  const put = (project, spans) => {
    d.store.createProject(DAEMON, { id: project, title: project });
    d.store.recordAsset(extractorActor('probe', 'probe', '1'), project, { id, path: '/made-up/lake.mov', type: 'video', probe: { type: 'video', bytes: 1000, width: 1280, height: 720, duration: 9, duration_exact: '9', fps: 24, rate: '24', frames: 216, codec: 'h264' } });
    d.store.atomic(() => d.store.observe(d.store.startRun(E, project, { asset: id, params: {} }), [{ name: 'sound.speech', value: { spans, seconds: spans.length ? 2 : 0, gate: 0.5 } }]));
  };
  put('quiet', []);
  put('spoken', [[1, 3]]);
  const next = async (project) => (await find({ project, phrasings: ['the water landing', 'waves', 'a splash'] })).next;
  assert.match(await next('spoken'), /Ask the owner to share what is said/);
  assert.match(await next('quiet'), /^Next: look through the clips in the order they were filmed: cut0:\/\/footage\/quiet\?view=clips&sort=time\.$/);
});
