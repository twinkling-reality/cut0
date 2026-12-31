// The story read model: the film as a tree of scenes in film order, each with what it plays, its
// choices (a decision, the versions of a scene, a run's two versions) and their options, who made
// each and its preview, its notes,
// built from records alone. Reasons wait for the owner to pick, or to look first; agents read the same model
// through the door. Synthetic media and a synthetic Final Cut library only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { tmpDir, makeMedia, startTestDaemon, request, board, boardGet, ownerPost, mint, tool, bearer, ROOT } from './helpers.mjs';
import { LOOP_TOOLS } from '../src/agent-loop/loop.mjs';
import { inspect } from '../src/media.mjs';
import { probeOf } from '../src/ingest.mjs';
import { extractorActor, DAEMON } from '../src/store.mjs';
import { recordsOf, sequenceAssetId, EXTRACTOR, TOOL } from '../src/fcp/connector.mjs';
import { softAuthenticator } from './soft-authenticator.mjs';
import { storyOf, walk } from '../src/story.mjs';
import { HIDDEN, shownIn } from '../src/reasons.mjs';
import { auditPasskeys } from '../src/passkey-audit.mjs';
import { TOOL_KINDS, ROUTE_KINDS } from '../src/door.mjs';
// What a text finds in a film: the shots, and the records beside them that have all of its words.
const both = (r) => [...r.items, ...(r.records ?? [])];

const STUB = path.join(ROOT, 'test', 'fixtures', 'stub-agent.mjs');
const SEQ = sequenceAssetId('PROJECT-S');
const OTHER = sequenceAssetId('PROJECT-T');
const ids = {};
let d;
let scripts;
let cut;
let sound;
let r = {};

const ok = (res) => { assert.ok(res.status < 300, `${res.status} ${res.text}`); return res.json; };
const story = async (q = 'project=film') => boardGet(d, `/api/board/story?${q}`);
const propose = async (token, lists) => ok(await tool(d, token, 'propose', { project: 'film', ...lists })).records;
const choiceOf = (s, id) => [...walk(s.film).map((x) => x.choice), ...s.unplaced].find((c) => c.id === id);
// A scene by its key, and the choice of its versions.
const sid = (key) => d.store.sceneFor('film', key).id;
const vs = (key) => `versions:${sid(key)}`;
const range = (asset, a, b) => ({ asset, in: a, out: b });
const PRIVATE_LINE = { withheld: 'class P: shared with agents only when the owner turns on share.private for this project' };
// The activity log as the board reads it, as text.
const log = async () => JSON.stringify(ok(await boardGet(d, '/api/board/activity?project=film&limit=500')).items);
// The owner's live stream: next(test) gives the first call that passes test, sent or to come.
function watch() {
  return new Promise((resolve, reject) => {
    const req = http.request(`http://127.0.0.1:${d.port}/api/owner/stream`, { headers: board(d) }, (res) => {
      let raw = '';
      const waiting = [];
      const calls = () => raw.split('\n\n').filter((b) => /^event: call$/m.test(b))
        .map((b) => JSON.parse(b.split('\n').filter((l) => l.startsWith('data: ')).map((l) => l.slice(6)).join('\n')));
      const check = () => { for (const w of [...waiting]) { const hit = calls().find(w.test); if (hit) { waiting.splice(waiting.indexOf(w), 1); w.resolve(hit); } } };
      res.setEncoding('utf8');
      res.on('data', (t) => { raw += t; check(); });
      resolve({ next: (t) => new Promise((done) => { waiting.push({ test: t, resolve: done }); check(); }), close: () => req.destroy() });
    });
    req.on('error', reject);
    req.end();
  });
}

// A read of a synthetic library as the connector writes it: the film and a second timeline, one clip.
function readLibrary() {
  const env = extractorActor(EXTRACTOR, TOOL, `${TOOL} test`);
  const doc = {
    library: { libraryID: 'STORY-LIBRARY' },
    assets: [{ uid: 'U-CLIP', startR: '0s', durationR: '4s', uttype: 'public.mpeg-4', fps: 30, video: true, audio: true }],
    projects: [{
      id: 'PROJECT-S', durationR: '4s', duration: 4, frameDuration: '1/30s', fps: 30, frameSize: [320, 180],
      timeline: [{ kind: 'clip', id: 'A', lane: 0, startR: '0s', durationR: '4s', sourceStartR: '0s', assetUIDs: ['U-CLIP'], tc: '00:00:00:00' }],
    }, {
      id: 'PROJECT-T', durationR: '2s', duration: 2, frameDuration: '1/30s', fps: 30, frameSize: [320, 180],
      timeline: [{ kind: 'clip', id: 'B', lane: 0, startR: '0s', durationR: '2s', sourceStartR: '1s', assetUIDs: ['U-CLIP'], tc: '00:00:00:00' }],
    }],
  };
  const { assets, items } = recordsOf(doc, { files: { 'U-CLIP': { content_id: ids['clip30.mp4'], size: 1 } } });
  const run = d.store.startRun(env, 'film', { params: { library: doc.library.libraryID, digest: 'story', names: false } });
  for (const a of assets) d.store.recordAsset(env, 'film', { id: a.id, path: a.path, reference: true, type: a.type, probe: a.probe });
  d.store.observe(run, items);
}

before(async () => {
  const dir = tmpDir('story');
  scripts = path.join(dir, 'scripts');
  fs.mkdirSync(scripts, { mode: 0o700 });
  const footage = path.join(dir, 'footage');
  const media = await makeMedia(footage, ['clip30.mp4', 'clip25.mov']);
  d = await startTestDaemon('story', { dataDir: path.join(dir, 'data'), loadLimit: 1000, fcpWatch: false, agent: { command: [process.execPath, STUB, scripts], limits: { ask: 20, plan: 20, agent: 20 } } });
  d.store.createProject(DAEMON, { id: 'film' });
  d.store.addFolder(DAEMON, 'film', { path: footage });
  // Reasons wait for the pick here: the owner has turned "reasons before the pick" off.
  assert.equal((await ownerPost(d, 'setting', { project: 'film', name: 'reasons.before_pick', value: false })).status, 201);
  const env = extractorActor('probe', 'ffprobe', 'test');
  for (const [name, file] of Object.entries(media)) {
    const info = await inspect(file);
    ids[name] = info.hash;
    d.store.recordAsset(env, 'film', { id: info.hash, path: file, type: info.type, probe: probeOf(info) });
  }
  d.store.assetMedia(env, ids['clip30.mp4'], { status: 'ready', serve: media['clip30.mp4'], proxy: false });
  readLibrary();
  cut = await mint(d, 'lane-cut');
  sound = await mint(d, 'lane-sound');
  const [c30, c25] = [ids['clip30.mp4'], ids['clip25.mov']];
  // Middle: the owner's own cut (a range of the Final Cut sequence) and a tighter version of it.
  [r.yours] = (await propose(cut, { branches: [{ scene: 'Middle', label: 'your cut', rationale: 'as you cut it', ranges: [range(SEQ, 1, 3)] }] })).branches;
  [r.tighter] = (await propose(sound, { branches: [{ scene: 'Middle', label: 'tighter', rationale: 'drops the pause', parent: r.yours, ranges: [range(c30, 0, 2)] }] })).branches;
  // Opening: a decision on the board's post at the start of the film, one option a branch of another lane's.
  r.post = ok(await tool(d, cut, 'board_post', { project: 'film', kind: 'document', title: 'the opening', body: 'three ways in', made: { how: 'written', basis: 'judged' }, key: 'story-1', where: { section: 'Opening', film_t: 0, film_t_end: 4 } })).id;
  [r.wide] = (await propose(sound, { branches: [{ scene: 'Opening', label: 'the wide first', rationale: 'WHY-WIDE', ranges: [range(c25, 0, 2)] }] })).branches;
  [r.opening] = (await propose(cut, {
    decisions: [{
      choice: 'opening.first', scene: 'Opening', question: 'How does the film open?', post: r.post, context: 'the first shot sets the tone',
      options: [
        { id: 'A', label: 'on the face', media: [`cut0://range/${c30}/0-2`], note: 'NOTE-FACE', recommended: true },
        { id: 'B', label: 'the wide first', branch: r.wide },
        { id: 'C', label: 'no picture yet' },
      ],
    }],
  })).decisions;
  r.step = (await propose(sound, { steps: [{ do: 'trimmed the wide to 2 s', why: 'WHY-STEP', check: 'it ends at 2 s', branch: r.wide }] })).steps[0];
  // Ending: two versions with no place in the film yet; a decision on no scene.
  [r.end1] = (await propose(sound, { branches: [{ scene: 'Ending', label: 'fade out', rationale: 'WHY-FADE', ranges: [range(c25, 1, 2)] }] })).branches;
  [r.end2] = (await propose(cut, { branches: [{ scene: 'Ending', label: 'hard out', rationale: 'WHY-HARD', ranges: [range(c30, 1, 3)] }] })).branches;
  [r.font] = (await propose(cut, { decisions: [{ choice: 'title.font', question: 'Which font for the title?', options: [{ id: 'A', label: 'serif' }, { id: 'B', label: 'sans' }] }] })).decisions;
});
after(async () => { await d?.stop(); });

test('the story is the film as a tree of scenes in film order, each with its choices and their options: who made each, what it shows, its preview', async () => {
  const s = ok(await story());
  assert.deepEqual([s.film.id, s.film.depth, s.film.parent, s.film.plays], ['film', 0, null, { from: 'scenes' }]);
  assert.deepEqual(s.film.children.map((x) => [x.id, x.key, x.name, x.parent, x.depth, x.plays.from, x.film_in_s, x.duration_s, x.cut, x.preview]), [
    [sid('opening'), 'opening', 'Opening', 'film', 1, 'nothing', 0, 0, null, null],
    [sid('middle'), 'middle', 'Middle', 'film', 1, 'nothing', 0, 0, null, null],
    [sid('ending'), 'ending', 'Ending', 'film', 1, 'nothing', 0, 0, null, null],
  ], 'scenes the records named, placed by the post at 0 s and the sequence range at 1 s, the one with no place last; nothing picked, nothing plays');
  assert.match(sid('opening'), /^sc\d+$/, 'each made by the first record that named it');
  const [opening, middle, ending] = s.film.children;
  const dec = opening.choices[0];
  assert.deepEqual([dec.id, dec.kind, dec.question, dec.context, dec.status, dec.ruling], [r.opening, 'decision', 'How does the film open?', 'the first shot sets the tone', 'open', null]);
  const [A, B, C] = dec.options;
  assert.deepEqual([A.id, A.label, A.by.lane, A.by.role, A.side, A.duration_s, A.status], ['A', 'on the face', 'lane-cut', 'lane-cut', { decision: r.opening, option: 'A' }, 2, 'open']);
  assert.ok(A.by.mark && Number.isInteger(A.by.mark.colour), 'with the role\'s mark');
  assert.deepEqual([B.by.lane, B.branch, B.side, B.steps], ['lane-sound', r.wide, { branch: r.wide }, [{ id: r.step, do: 'trimmed the wide to 2 s', concept: null }]]);
  assert.deepEqual([C.side, C.preview, C.duration_s], [null, null, null], 'an option with nothing to show has no preview');
  assert.deepEqual(A.preview.request, { project: 'film', recipe: 'range', of: A.side });
  assert.deepEqual([A.preview.status, A.preview.url], ['not made', undefined], 'nothing is made by reading the story');
  // The options that can be shown come with one grid of them.
  assert.deepEqual(dec.compare.options, ['A', 'B']);
  assert.deepEqual(dec.compare.request, { project: 'film', recipe: 'grid', cells: [A.side, B.side], labels: ['on the face', 'the wide first'] });
  // The versions of a scene that no decision claims are one choice. Who made each is who wrote it,
  // whatever it plays: a lane's version of one range of the owner's timeline is the lane's.
  const versions = middle.choices[0];
  assert.deepEqual([versions.id, versions.kind, versions.status, versions.options.map((o) => o.id)], [vs('middle'), 'versions', 'open', [r.yours, r.tighter]]);
  const [yours, tighter] = versions.options;
  assert.deepEqual([yours.by.lane, yours.by.owner, yours.side, yours.duration_s], ['lane-cut', undefined, { asset: SEQ, in: '1', out: '3' }, 2]);
  assert.deepEqual([tighter.by.lane, tighter.parent, tighter.label], ['lane-sound', r.yours, 'tighter']);
  // Two ranges of the owner's timeline are an agent's re-edit of it: the agent's, played as the read lays them out.
  const [reedit] = (await propose(cut, { branches: [{ scene: 'Eta', label: 'your cut, tighter', rationale: 'x', ranges: [range(SEQ, 0, 1), range(SEQ, 2, 4)] }] })).branches;
  const re = choiceOf(ok(await story()), vs('eta')).options[0];
  assert.deepEqual([re.id, re.by.lane, re.side, re.duration_s], [reedit, 'lane-cut', { branch: reedit }, 3]);
  assert.ok(!d.previews.request(re.preview.request).not_shown.some((l) => /black and silent/.test(l)));
  assert.equal(opening.choices.length, 1, 'a branch an option shows is not a loose version');
  assert.deepEqual(ending.choices.map((c) => c.options.map((o) => o.label)), [['fade out', 'hard out']]);
  assert.deepEqual(s.unplaced.map((c) => c.id), [r.font], 'a decision on no scene');
  // The owner makes a preview from its request; the story then gives its signed URL.
  const made = ok(await request(`http://127.0.0.1:${d.port}/api/board/preview`, { method: 'POST', body: A.preview.request, headers: board(d) }));
  assert.equal(made.id, A.preview.id);
  await d.previews.idle();
  const again = choiceOf(ok(await story()), r.opening).options[0].preview;
  assert.equal(again.status, 'ready');
  assert.match(again.url, new RegExp(`^/media/preview/${A.preview.id}\\?exp=\\d+&sig=`));
  // One scene, by its id, its key or its name; refusals.
  for (const q of [sid('ending'), 'ending', 'Ending']) {
    const one = ok(await story(`project=film&scene=${encodeURIComponent(q)}`));
    assert.deepEqual([one.scene, one.film.id, one.unplaced, one.earlier], [sid('ending'), sid('ending'), [], []]);
  }
  assert.equal((await story('project=film&scene=nowhere')).status, 404);
  assert.equal((await story('project=film&scene=sc999999')).status, 404);
  assert.equal((await story('')).status, 422);
  assert.equal((await story('project=nope')).status, 404);
  assert.equal((await request(`http://127.0.0.1:${d.port}/api/board/story?project=film`)).status, 403, 'the board only');
});

test('scenes no owner has placed are in film order: by a post their records link to (its newest version), or a range of the timeline most ranges are on', async () => {
  const order = async () => ok(await story()).film.children.map((x) => x.key);
  const [alt] = (await propose(cut, { branches: [{ scene: 'Kappa', label: 'from the other timeline', rationale: 'x', ranges: [range(OTHER, 1, 2)] }] })).branches;
  const keys = await order();
  assert.deepEqual(keys.slice(-2), ['ending', 'kappa'], 'a range of another timeline gives no place in the film: last, in the order made');
  assert.ok(keys.indexOf('opening') < keys.indexOf('middle'));
  assert.equal(choiceOf(ok(await story()), vs('kappa')).options[0].id, alt);
  // A post moved on: its newest version places the scene.
  const at = (film_t, key, supersedes) => tool(d, cut, 'board_post', { project: 'film', kind: 'document', title: 'the turn', body: 'x', made: { how: 'written', basis: 'judged' }, key, where: { section: 'Turn', film_t }, ...(supersedes ? { supersedes } : {}) });
  const p1 = ok(await at(3.5, 'story-turn-1')).id;
  await propose(cut, { decisions: [{ choice: 'turn.when', scene: 'Turn', question: 'When does it turn?', post: p1, options: [{ id: 'A', label: 'early' }, { id: 'B', label: 'late' }] }] });
  const later = await order();
  assert.ok(later.indexOf('middle') < later.indexOf('turn') && later.indexOf('turn') < later.indexOf('ending'), later.join(' '));
  ok(await at(0.5, 'story-turn-2', p1));
  const sooner = await order();
  assert.ok(sooner.indexOf('opening') < sooner.indexOf('turn') && sooner.indexOf('turn') < sooner.indexOf('middle'), sooner.join(' '));
  assert.throws(() => storyOf(d.store, 'film'), /storyOf needs a reader/, 'whose story it is is never assumed');
});

test('the model is built from records alone: rebuilding the views from the log gives the same story', async () => {
  const strip = (s) => JSON.parse(JSON.stringify(s, (k, v) => (k === 'url' ? undefined : v)));
  const before = strip(ok(await story()));
  d.store.rebuild();
  assert.deepEqual(strip(ok(await story())), before);
});

test('a story read lays out each version once, however many options and grids show it, until the log moves on', async () => {
  const reads = [];
  const list = d.store.listObservations;
  d.store.listObservations = (q) => { if (q.name === 'fcp.placement') reads.push(q.asset); return list.call(d.store, q); };
  try {
    await propose(cut, { branches: [{ scene: 'Coda', label: 'held longer', rationale: 'x', ranges: [range(SEQ, 0, 3)] }] });
    ok(await story());
    ok(await story());
    assert.deepEqual(reads.filter((a) => a === SEQ), [SEQ], 'the owner\'s timeline, shown by two options and a grid, read twice: laid out once');
    await propose(sound, { branches: [{ scene: 'Coda', label: 'cut short', rationale: 'x', ranges: [range(ids['clip30.mp4'], 0, 1)] }] });
    ok(await story());
    assert.equal(reads.filter((a) => a === SEQ).length, 2, 'a new record lays it out again');
  } finally { d.store.listObservations = list; }
});

test('reasons wait for the owner: hidden on the board, in the story, the activity log and the stream, until the owner rules on the choice', async () => {
  const hidden = ['NOTE-FACE', 'WHY-WIDE', 'WHY-STEP', 'WHY-FADE', 'WHY-HARD', 'drops the pause', 'as you cut it', 'WHY-ON-FILE', 'WHY-REFUSED'];
  // A step on a file, seen in the file's record; a version refused, so never written.
  await propose(sound, { steps: [{ do: `faded the end of cut0://range/${ids['clip25.mov']}/1-2`, why: 'WHY-ON-FILE', check: 'it fades', branch: r.end1 }] });
  const record = async () => JSON.stringify(ok(await boardGet(d, `/api/board/asset/${ids['clip25.mov']}/record?project=film`)).steps);
  assert.equal((await tool(d, cut, 'propose', { project: 'film', branches: [{ scene: 'Ending', label: 'too long', rationale: 'WHY-REFUSED', ranges: [range(ids['clip30.mp4'], 0, 9999)] }] })).status, 422);
  assert.ok(!(await record()).includes('WHY-ON-FILE') && (await record()).includes(HIDDEN));
  const s = ok(await story());
  const text = JSON.stringify(s);
  for (const h of hidden) assert.ok(!text.includes(h), `${h} is hidden before the pick`);
  assert.ok(!text.includes('"recommended"'), 'the maker\'s recommendation too');
  assert.ok(choiceOf(s, r.opening).options.every((o) => o.reasons.withheld === HIDDEN));
  const logged = await log();
  for (const h of hidden) assert.ok(!logged.includes(h), `${h} is hidden in the activity log`);
  assert.ok(logged.includes(HIDDEN));
  // A choice proposed while the board watches reaches the stream with its reasons withheld.
  const live = await watch();
  const [q] = (await propose(cut, { decisions: [{ choice: 'ending.music', scene: 'Ending', question: 'Music at the end?', options: [{ id: 'A', label: 'yes', note: 'NOTE-LIVE', recommended: true }, { id: 'B', label: 'no' }] }] })).decisions;
  const call = await live.next((c) => c.tool === 'propose' && c.args.decisions?.[0]?.choice === 'ending.music');
  live.close();
  assert.deepEqual(call.args.decisions[0].options.map((o) => [o.note, o.recommended]), [[HIDDEN, HIDDEN], [HIDDEN, HIDDEN]]);
  // The owner picks B: every option's reasons show, in the story and in the log.
  ok(await ownerPost(d, 'precedent', { project: 'film', kind: 'pick', decision: r.opening, pick: 'B', text: 'the wide' }));
  const dec = choiceOf(ok(await story()), r.opening);
  assert.deepEqual([dec.status, dec.options.map((o) => o.status)], ['picked', ['not picked', 'picked', 'not picked']]);
  assert.match(dec.ruling, /^t\d+$/);
  assert.deepEqual(dec.options.map((o) => o.reasons), [
    { recommended: true, note: 'NOTE-FACE', rationale: null, why: null, steps: [] },
    { recommended: false, note: null, rationale: 'WHY-WIDE', why: 'WHY-WIDE', steps: [{ id: r.step, why: 'WHY-STEP' }] },
    { recommended: false, note: null, rationale: null, why: null, steps: [] },
  ]);
  const shown = await log();
  for (const h of ['NOTE-FACE', 'WHY-WIDE', 'WHY-STEP']) assert.ok(shown.includes(h), `${h} shows once picked`);
  for (const h of ['WHY-FADE', 'NOTE-LIVE', 'drops the pause']) assert.ok(!shown.includes(h), `${h} still waits`);
  // A pick among versions shows the same way; a version added after it opens the choice again,
  // and only its own reasons wait.
  ok(await ownerPost(d, 'precedent', { project: 'film', kind: 'pick', branches: [r.end1, r.end2], pick: r.end2, rejected: [{ option: r.end1, reason: 'too slow' }] }));
  const picked = choiceOf(ok(await story()), vs('ending'));
  assert.deepEqual([picked.status, picked.options.map((o) => o.status), picked.options.map((o) => o.reasons.rationale)], ['picked', ['rejected', 'picked'], ['WHY-FADE', 'WHY-HARD']]);
  assert.ok((await record()).includes('WHY-ON-FILE'));
  assert.ok(!(await log()).includes('WHY-REFUSED'), 'a version never written waits while any choice does');
  const [late] = (await propose(cut, { branches: [{ scene: 'Ending', label: 'freeze', rationale: 'WHY-FREEZE', ranges: [range(ids['clip30.mp4'], 0, 1)] }] })).branches;
  const reopened = choiceOf(ok(await story()), vs('ending'));
  assert.deepEqual([reopened.status, reopened.ruling, reopened.options.map((o) => o.id)], ['open', null, [r.end1, r.end2, late]]);
  assert.deepEqual(reopened.options.map((o) => [o.status, o.reasons.rationale ?? o.reasons.withheld]), [['open', 'WHY-FADE'], ['open', 'WHY-HARD'], ['open', HIDDEN]]);
  assert.ok(!(await log()).includes('WHY-FREEZE'));
  assert.equal(reopened.compare.options.length, 3, 'a grid of three');
  assert.equal(choiceOf(ok(await story()), q).options[0].reasons.withheld, HIDDEN);
  // What is shown is read from the rows once a state of the log, not version by version.
  const list = d.store.listBranches;
  let reads = 0;
  d.store.listBranches = (...a) => { reads += 1; return list(...a); };
  await propose(cut, { concepts: [{ id: 'shown-once', prefLabel: 'shown once', definition: 'a concept that moves the log on' }] });
  shownIn(d.store, 'film');
  d.store.listBranches = list;
  assert.equal(reads, 0);
  assert.match(JSON.stringify(d.store.db.prepare('EXPLAIN QUERY PLAN SELECT id FROM branches WHERE parent = ? ORDER BY event').all('b1')), /branches_parent/);
});

test('the owner may see a choice\'s reasons before picking: a reveal, written with the session alone, recorded as its own event', async () => {
  const c30 = ids['clip30.mp4'];
  const [i1] = (await propose(cut, { branches: [{ scene: 'Iota', label: 'i1', rationale: 'WHY-IOTA-1', ranges: [range(c30, 0, 1)] }] })).branches;
  const [i2] = (await propose(sound, { branches: [{ scene: 'Iota', label: 'i2', rationale: 'WHY-IOTA-2', ranges: [range(c30, 1, 2)] }] })).branches;
  const [q] = (await propose(cut, { decisions: [{ choice: 'iota.q', scene: 'Iota', question: 'Which?', options: [{ id: 'A', label: 'a', note: 'NOTE-IOTA' }, { id: 'B', label: 'b' }] }] })).decisions;
  assert.ok(!/WHY-IOTA|NOTE-IOTA/.test(await log()));
  const res = await ownerPost(d, 'reveal', { project: 'film', choice: vs('iota') });
  assert.equal(res.status, 201, res.text);
  const ev = d.store.db.prepare("SELECT payload FROM events WHERE kind = 'reveal' ORDER BY id DESC LIMIT 1").get();
  assert.deepEqual([JSON.parse(ev.payload).choice, JSON.parse(ev.payload).options], [vs('iota'), [i1, i2]]);
  const iota = choiceOf(ok(await story()), vs('iota'));
  assert.deepEqual([iota.status, iota.options.map((o) => o.reasons.rationale)], ['open', ['WHY-IOTA-1', 'WHY-IOTA-2']], 'shown, and still the owner\'s to pick');
  const logged = await log();
  assert.ok(logged.includes('WHY-IOTA-1') && !logged.includes('NOTE-IOTA'), 'one choice at a time');
  assert.equal(choiceOf(ok(await story()), q).options[0].reasons.withheld, HIDDEN);
  assert.equal((await ownerPost(d, 'reveal', { project: 'film', choice: 'versions:nowhere' })).status, 404);
  // A decision revealed: an answer to one of its options made after the look waits.
  ok(await ownerPost(d, 'reveal', { project: 'film', choice: q }));
  await propose(sound, { branches: [{ scene: 'Iota', label: 'b, made', rationale: 'WHY-IOTA-LATE', ranges: [range(c30, 2, 3)], option: { decision: q, option: 'B' } }] });
  const asked = choiceOf(ok(await story()), q);
  assert.deepEqual(asked.options.map((o) => o.reasons.note ?? o.reasons.withheld), ['NOTE-IOTA', HIDDEN]);
  assert.ok(!(await log()).includes('WHY-IOTA-LATE'));
  const picked = await ownerPost(d, 'story_pick', { project: 'film', choice: vs('iota'), option: i1 });
  assert.equal(picked.status, 201, picked.text);
  const by = d.store.db.prepare("SELECT id FROM events WHERE kind = 'reveal' AND json_extract(payload, '$.choice') = ?").get(vs('iota')).id;
  assert.equal(JSON.parse(d.store.db.prepare('SELECT payload FROM events WHERE ref = ?').get(picked.json.ref).payload).revealed, by, 'the pick names the look before it');
  // A call too long to keep whole is kept as text, withheld whole while a choice waits.
  const long = Array.from({ length: 10 }, (_, i) => ({ scene: 'Lambda', label: `l${i}`, rationale: `WHY-LONG ${'x'.repeat(7000)}`, ranges: [range(c30, 0, 1)] }));
  await propose(cut, { branches: long });
  const kept = ok(await boardGet(d, '/api/board/activity?project=film&tool=propose&limit=1')).items[0].args;
  assert.deepEqual([kept.truncated, kept.head], [true, HIDDEN]);
});

test('a run\'s two versions are a choice for the owner, picked with the run', async () => {
  const script = (name, lines) => fs.writeFileSync(path.join(scripts, `${name}.jsonl`), lines.map((l) => JSON.stringify(l)).join('\n'));
  const init = { type: 'system', subtype: 'init', session_id: 's', tools: '$allowed', mcp_servers: '$mcp', model: 'claude-stub-1', permissionMode: 'dontAsk' };
  const result = (text) => ({ type: 'result', subtype: 'success', is_error: false, result: text, num_turns: 1, total_cost_usd: 0, permission_denials: '$denials' });
  const exportUse = (id, name, a, b) => ({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text: `I will export ${name}.` }, { type: 'tool_use', id, name: 'mcp__cut0__export_fcpxml', input: { project: 'film', name, ranges: [range(ids['clip30.mp4'], a, b)] } }] } });
  script('pair.plan', [init, result('Cut the clip at 1 s.\nJ-cut or hard cut.\nVersions: 2')]);
  script('pair', [init, exportUse('p1', 'J-cut', 0, 1), exportUse('p2', 'hard cut', 1, 3), result('Made two versions.\nA: J-cut\nB: hard cut\nWhy A: WHY-RUN-A\nWhy B: WHY-RUN-B')]);
  const post = (p, body) => request(`http://127.0.0.1:${d.port}${p}`, { method: 'POST', body, headers: board(d) });
  const run = ok(await post('/api/owner/run', { mode: 'agent', project: 'film', text: '[script:pair]' })).run;
  await d.runner.live.get(run)?.done;
  ok(await post('/api/owner/run/go', { run }));
  await d.runner.live.get(run)?.done;
  const c = choiceOf(ok(await story()), `run:${run}`);
  assert.deepEqual([c.kind, c.run, c.status, c.options.map((o) => o.label), c.options.map((o) => o.duration_s)], ['run', run, 'open', ['J-cut', 'hard cut'], [1, 2]]);
  assert.deepEqual(c.options[0].side, { export: c.options[0].version });
  assert.equal(c.options[0].by.lane, run);
  assert.ok(!JSON.stringify(c).includes('WHY-RUN'), 'the run\'s reasons stay with the run');
  const view = async () => JSON.stringify(ok(await boardGet(d, `/api/board/runs/${run}`)));
  assert.ok(!(await view()).includes('WHY-RUN'), 'and wait there');
  ok(await ownerPost(d, 'reveal', { project: 'film', choice: c.id }));
  assert.match(await view(), /WHY-RUN-A.*WHY-RUN-B/, 'until the owner looks');
  ok(await post('/api/owner/run/pick', { run, version: c.options[1].version }));
  const done = choiceOf(ok(await story()), `run:${run}`);
  assert.deepEqual([done.status, done.options.map((o) => o.status)], ['picked', ['not picked', 'picked']]);
});

test('a run started on a scene has its choice on that scene, as a versions choice is, for the owner alone; one on no scene stays unplaced', async () => {
  const post = (p, body) => request(`http://127.0.0.1:${d.port}${p}`, { method: 'POST', body, headers: board(d) });
  const scene = sid('ending');
  const run = ok(await post('/api/owner/run', { mode: 'agent', project: 'film', scene, text: '[script:pair]' })).run;
  await d.runner.live.get(run)?.done;
  ok(await post('/api/owner/run/go', { run }));
  await d.runner.live.get(run)?.done;
  const s = ok(await story());
  const on = walk(s.film).find((x) => x.choice.id === `run:${run}`);
  assert.equal(on?.scene.id, scene, 'on the scene it was started on');
  assert.ok(!s.unplaced.some((c) => c.id === `run:${run}`), 'and not unplaced');
  assert.ok(s.unplaced.some((c) => c.kind === 'run' && c.id !== `run:${run}`), 'a run started on no scene stays unplaced');
  const c = on.choice;
  assert.deepEqual([c.kind, c.run, c.status, c.options.length], ['run', run, 'open', 2]);
  const versions = choiceOf(s, vs('ending')).options[0];
  for (const o of c.options) {
    assert.deepEqual(Object.keys(o.preview.request), Object.keys(versions.preview.request), 'a preview request as a version\'s');
    assert.deepEqual(o.preview.request, { project: 'film', recipe: 'range', of: { export: o.version } });
    assert.ok(o.preview.id && o.preview.status);
  }
  // The scene's own read has it too.
  const one = ok(await boardGet(d, `/api/board/story?project=film&scene=${scene}`));
  assert.ok(walk(one.film).some((x) => x.choice.id === c.id));
  // An agent, given work on that scene or elsewhere, sees no run.
  for (const token of [cut, sound]) {
    const v = ok(await request(`${d.api}/api/read?uri=${encodeURIComponent('cut0://story/film')}`, { headers: bearer(token) }));
    assert.ok(!JSON.stringify(v).includes(`run:${run}`), 'no run for an agent');
  }
  // Picked with the run, on the scene.
  ok(await post('/api/owner/run/pick', { run, version: c.options[0].version }));
  const done = walk(ok(await story()).film).find((x) => x.choice.id === c.id);
  assert.deepEqual([done.scene.id, done.choice.status], [scene, 'picked']);
});

test('who made a version is who wrote it, never what it plays: a lane\'s version of the owner\'s timeline, of the owner\'s exact cut, or of a range of another of the owner\'s timelines is the lane\'s; the owner\'s own record is the owner\'s; the owner and lanes read the same', async () => {
  const c30 = ids['clip30.mp4'];
  // A lane proposes footage first; then versions of the owner's timelines, one range each.
  const [first] = (await propose(sound, { branches: [{ scene: 'Makers', label: 'the clip', rationale: 'x', ranges: [range(c30, 0, 2)] }] })).branches;
  const [one, exact, other] = (await propose(cut, { branches: [
    { scene: 'Makers', label: 'one range of your timeline', rationale: 'x', ranges: [range(SEQ, 1, 2)] },
    { scene: 'Makers', label: 'your exact cut', rationale: 'x', ranges: [range(SEQ, 0, 4)] },
    { scene: 'Makers', label: 'a range of your other timeline', rationale: 'x', ranges: [range(OTHER, 0, 1)] },
  ] })).branches;
  // A decision whose option is the owner's timeline, asked by a lane, is the lane's too.
  const [asked] = (await propose(sound, { decisions: [{ choice: 'makers.cut', scene: 'Makers', question: 'Yours or the clip?', options: [{ id: 'A', label: 'yours', media: [range(SEQ, 0, 4)] }, { id: 'B', label: 'the clip', branch: first }] }] })).decisions;
  // The owner's own thread over the footage the lane proposed first is the owner's.
  const th = ok(await ownerPost(d, 'thread', { project: 'film', action: 'add', name: 'Owner line', spans: [{ scene: 'makers' }] })).ref;
  const makers = (v) => {
    const versions = choiceOf(v, vs('makers'));
    const dec = choiceOf(v, asked);
    const lanes = (os) => os.map((o) => [o.id, o.by.owner ? 'owner' : o.by.lane]);
    return { versions: lanes(versions.options), decision: lanes(dec.options), thread: v.threads.find((x) => x.id === th).by.owner ? 'owner' : 'lane' };
  };
  // The lane's first version is the decision's option B now, still the lane's.
  const want = { versions: [[one, 'lane-cut'], [exact, 'lane-cut'], [other, 'lane-cut']], decision: [['A', 'lane-sound'], ['B', 'lane-sound']], thread: 'owner' };
  assert.deepEqual(makers(ok(await story())), want, 'the owner reads who made each');
  assert.deepEqual(makers(ok(await request(`${d.api}/api/read?uri=${encodeURIComponent('cut0://story/film')}`, { headers: bearer(cut) }))), want, 'and so do lanes');
});

test('agents read the story through the door: class P only when shared, nothing about held media, no runs and no URLs', async () => {
  const read = async () => ok(await request(`${d.api}/api/read?uri=${encodeURIComponent('cut0://story/film')}`, { headers: bearer(sound) }));
  const [secret] = (await propose(cut, { decisions: [{ choice: 'middle.music', scene: 'Middle', question: 'Music under the middle?', class: 'P', options: [{ id: 'A', label: 'yes' }, { id: 'B', label: 'no' }] }] })).decisions;
  const v = await read();
  assert.equal(v.uri, 'cut0://story/film');
  const text = JSON.stringify(v);
  assert.ok(!text.includes('"url"') && !text.includes('/media/'), 'no URLs');
  assert.ok(!v.unplaced.some((c) => c.kind === 'run'), 'no runs');
  assert.deepEqual(choiceOf(v, secret), { id: secret, kind: 'decision', withheld: 'class P: shared with agents only when the owner turns on share.private for this project' });
  assert.equal(choiceOf(v, r.opening).options[0].preview.id, choiceOf(ok(await story()), r.opening).options[0].preview.id, 'the same preview as the owner\'s');
  // A held sequence: its range is withheld, and so is its preview.
  ok(await ownerPost(d, 'hold', { asset: SEQ, hold: true }));
  const yours = choiceOf(await read(), vs('middle')).options[0];
  assert.deepEqual([yours.side, yours.preview ?? null], [{ withheld: 'about media the owner holds' }, null]);
  // A ruling of class P: agents learn that there is one, not what it is.
  const c30 = ids['clip30.mp4'];
  const [t1] = (await propose(cut, { branches: [{ scene: 'Theta', label: 'h1', rationale: 'RAT-H1', ranges: [range(c30, 0, 1)] }] })).branches;
  const [t2] = (await propose(sound, { branches: [{ scene: 'Theta', label: 'h2', rationale: 'RAT-H2', ranges: [range(c30, 1, 2)] }] })).branches;
  const t3 = ok(await ownerPost(d, 'precedent', { project: 'film', kind: 'pick', branches: [t1, t2], pick: t2, class: 'P', text: 'PRIVATE WORDS' })).ref;
  const [q] = (await propose(cut, { decisions: [{ choice: 'theta.q', scene: 'Theta', question: 'Which?', options: [{ id: 'A', label: 'a', note: 'NOTE-Q' }, { id: 'B', label: 'b' }] }] })).decisions;
  const t4 = ok(await ownerPost(d, 'precedent', { project: 'film', kind: 'pick', decision: q, pick: 'B', class: 'P' })).ref;
  const theta = await read();
  for (const c of [choiceOf(theta, vs('theta')), choiceOf(theta, q)]) {
    assert.deepEqual([c.status, c.ruling, c.options.map((o) => o.status)], ['withheld', PRIVATE_LINE, ['withheld', 'withheld']]);
  }
  assert.ok(!/RAT-H1|NOTE-Q|PRIVATE WORDS/.test(JSON.stringify(theta)), 'nor the reasons a pick would show');
  assert.deepEqual(choiceOf(theta, vs('theta')).options.map((o) => o.reasons.rationale ?? o.reasons.withheld), [HIDDEN, 'RAT-H2'], 'its own show');
  // The decision itself, read or found, says the same.
  const uri = async (u) => ok(await request(`${d.api}/api/read?uri=${encodeURIComponent(u)}`, { headers: bearer(sound) }));
  const { decision } = await uri(`cut0://decision/${q}`);
  assert.deepEqual([decision.status, decision.ruling, decision.precedents], ['withheld', PRIVATE_LINE, []]);
  const found = ok(await tool(d, sound, 'find', { project: 'film', type: 'decision' })).items.find((x) => x.id === q);
  assert.deepEqual([found.status, found.line], ['withheld', `decision "Which?" (withheld; 2 options; scene ${sid('theta')})`]);
  assert.equal(choiceOf(ok(await story()), q).status, 'picked', 'the owner sees the ruling');
  // A pick of a class P decision, or among versions one of which is class P, is class P too.
  const [hush] = (await propose(cut, { decisions: [{ choice: 'hush.q', scene: 'Hush', question: 'PRIVATE-QUESTION?', class: 'P', options: [{ id: 'A', label: 'PRIVATE-A' }, { id: 'B', label: 'b' }] }] })).decisions;
  const [h1] = (await propose(cut, { branches: [{ scene: 'Hush', label: 'PRIVATE-LABEL', rationale: 'x', class: 'P', ranges: [range(c30, 0, 1)] }] })).branches;
  // A scene a class P record made has a private name: another agent names it by its id.
  const [h2] = (await propose(sound, { branches: [{ scene: d.store.getDecision(hush).scene, label: 'plain', rationale: 'x', ranges: [range(c30, 1, 2)] }] })).branches;
  // Asked for class D, it stays class P.
  const p1 = ok(await ownerPost(d, 'story_pick', { project: 'film', choice: hush, option: 'A', class: 'D' })).ref;
  const p2 = ok(await ownerPost(d, 'story_pick', { project: 'film', choice: vs('hush'), option: h1 })).ref;
  assert.deepEqual([p1, p2].map((id) => d.store.getPrecedent(id).class), ['P', 'P']);
  // The owner makes a pick of a class D choice private by asking for class P.
  const [kappa] = (await propose(cut, { decisions: [{ choice: 'kappa.q', scene: 'Kappa', question: 'Kappa?', options: [{ id: 'A', label: 'a' }, { id: 'B', label: 'b' }] }] })).decisions;
  assert.match((await ownerPost(d, 'story_pick', { project: 'film', choice: kappa, option: 'A', class: 'X' })).text, /"field":"class"/);
  const p3 = ok(await ownerPost(d, 'story_pick', { project: 'film', choice: kappa, option: 'B', class: 'P' })).ref;
  assert.deepEqual([d.store.getPrecedent(p3).class, choiceOf(await read(), kappa).status], ['P', 'withheld']);
  const precedents = async () => (await request(`${d.api}/api/read?uri=${encodeURIComponent('cut0://precedents/film')}`, { headers: bearer(sound) })).text;
  assert.ok(!/PRIVATE-/.test(JSON.stringify(await read()) + await precedents()), 'nothing of them reaches agents');
  assert.equal(choiceOf(await read(), vs('hush')).status, 'withheld');
  // A ruling a reader may not see is named by none it may: what it superseded says only that it was.
  const [rho1] = (await propose(cut, { branches: [{ scene: 'Rho', label: 'r1', rationale: 'x', ranges: [range(c30, 0, 1)] }] })).branches;
  const [rho2] = (await propose(sound, { branches: [{ scene: 'Rho', label: 'r2', rationale: 'x', ranges: [range(c30, 1, 2)] }] })).branches;
  const tD = ok(await ownerPost(d, 'precedent', { project: 'film', kind: 'pick', branches: [rho1, rho2], pick: rho1 })).ref;
  const tP = ok(await ownerPost(d, 'precedent', { project: 'film', kind: 'pick', branches: [rho1, rho2], pick: rho2, class: 'P' })).ref;
  const older = (await uri(`cut0://precedent/${tD}`)).precedent;
  assert.deepEqual([older.status, older.superseded_by, older.line.includes(tP)], ['superseded', null, false]);
  assert.ok(!JSON.stringify(ok(await tool(d, sound, 'find', { project: 'film', type: 'precedent' }))).includes(`"${tP}"`));
  // A reversal of a class P ruling names it: it is class P too.
  const back = ok(await ownerPost(d, 'precedent', { project: 'film', kind: 'reversal', supersedes: [tP] })).ref;
  assert.equal(d.store.getPrecedent(back).class, 'P');
  assert.equal((await request(`${d.api}/api/read?uri=${encodeURIComponent(`cut0://precedent/${back}`)}`, { headers: bearer(sound) })).status, 404);
  // A lane hears that the owner ruled where it asked or made a version, and nothing of what the
  // ruling says.
  const ruled = [t3, t4, p1, p2, tP, back];
  const inbox = async (token) => ok(await tool(d, token, 'board_inbox', { after: 0 })).items.filter((i) => i.type === 'precedent');
  for (const token of [cut, sound]) {
    const items = await inbox(token);
    const hidden = items.filter((i) => i.withheld);
    assert.ok(hidden.length >= 2, JSON.stringify(items));
    for (const i of hidden) assert.deepEqual(Object.keys(i).sort(), ['author', 'project', 'time', 'type', 'withheld']);
    assert.ok(!ruled.some((id) => JSON.stringify(items).includes(`"${id}"`)), JSON.stringify(items));
  }
  // A ruling of class P shows no other lane's reasons to an agent that may not read it, nor which
  // versions it compared: as if it were not there.
  const sigma = (await propose(cut, { branches: [1, 2, 3].map((i) => ({ scene: 'Sigma', label: `s${i}`, rationale: `RAT-SIGMA-${i} lynxword`, ranges: [range(c30, 0, i)] })) })).branches;
  ok(await ownerPost(d, 'precedent', { project: 'film', kind: 'pick', branches: sigma.slice(0, 2), pick: sigma[1], class: 'P' }));
  const versionsSigma = choiceOf(await read(), vs('sigma'));
  assert.deepEqual([versionsSigma.status, versionsSigma.options.map((o) => o.reasons)], ['open', [{ withheld: HIDDEN }, { withheld: HIDDEN }, { withheld: HIDDEN }]]);
  assert.deepEqual(await Promise.all(sigma.map(async (b) => (await uri(`cut0://branch/${b}`)).branch.rationale)), [HIDDEN, HIDDEN, HIDDEN]);
  assert.deepEqual(both(ok(await tool(d, sound, 'find', { project: 'film', text: 'lynxword' }))), []);
  assert.equal((await uri(`cut0://decision/${q}`)).decision.options[0].note, HIDDEN, 'nor a class P pick of a decision');
  ok(await ownerPost(d, 'setting', { project: 'film', name: 'share.private', value: true }));
  assert.equal((await uri(`cut0://branch/${sigma[0]}`)).branch.rationale, 'RAT-SIGMA-1 lynxword', 'once the owner shares class P');
  const shared = [...await inbox(cut), ...await inbox(sound)].map((i) => i.precedent);
  assert.ok(ruled.every((id) => shared.includes(id)), 'shared once the owner shares class P');
  assert.deepEqual(choiceOf(await read(), vs('theta')).options.map((o) => o.status), ['not picked', 'picked']);
  assert.equal(choiceOf(await read(), secret).question, 'Music under the middle?');
  assert.ok(choiceOf(ok(await story()), secret).question, 'the owner sees it either way');
});

test('an agent reads its own reasons, and another lane\'s once the owner picks or looks: in the story, a record, find and brief', async () => {
  const as = (token) => async (u) => ok(await request(`${d.api}/api/read?uri=${encodeURIComponent(u)}`, { headers: bearer(token) }));
  const [cutReads, soundReads] = [as(cut), as(sound)];
  const [pause] = (await propose(sound, { branches: [{ scene: 'Middle', label: 'no pause', rationale: 'WHY-NO-PAUSE zebraquill', ranges: [range(ids['clip30.mp4'], 2, 3)] }] })).branches;
  const [q] = (await propose(cut, { decisions: [{ choice: 'middle.cut', scene: 'Middle', question: 'Cut in on the pause?', options: [{ id: 'A', label: 'on it', note: 'NOTE-PAUSE', recommended: true }, { id: 'B', label: 'after it' }, { id: 'C', label: 'no pause', branch: pause }] }] })).decisions;
  await propose(sound, { steps: [{ do: 'tightened the pause', why: 'WHY-TIGHT-STEP', check: 'it plays', branch: r.tighter }] });
  const [onYours] = (await propose(sound, { steps: [{ do: 'lowered the hum', why: 'WHY-ON-YOURS quokka', check: 'it plays', branch: r.yours }] })).steps;
  // Its own, always.
  assert.equal((await cutReads(`cut0://branch/${r.yours}`)).branch.rationale, 'as you cut it');
  assert.equal((await cutReads(`cut0://decision/${q}`)).decision.options[0].note, 'NOTE-PAUSE');
  const middle = choiceOf(await cutReads('cut0://story/film'), vs('middle'));
  assert.deepEqual(middle.options.map((o) => o.reasons.rationale ?? o.reasons.withheld), ['as you cut it', HIDDEN]);
  // Another lane's wait, wherever the agent reads.
  assert.equal((await cutReads(`cut0://branch/${r.tighter}`)).branch.rationale, HIDDEN);
  // Every option reads the same, so none shows which one has a note or is recommended.
  const asked = (await soundReads(`cut0://decision/${q}`)).decision.options;
  assert.deepEqual(asked.map((o) => [o.note, o.recommended]), [[HIDDEN, HIDDEN], [HIDDEN, HIDDEN], [HIDDEN, HIDDEN]]);
  const steps = JSON.stringify(ok(await tool(d, cut, 'find', { project: 'film', type: 'step' })));
  assert.ok(!steps.includes('WHY-TIGHT-STEP') && steps.includes(HIDDEN), steps);
  assert.ok(!JSON.stringify(ok(await tool(d, cut, 'find', { project: 'film', text: 'tightened pause', type: 'step' }))).includes('WHY-TIGHT-STEP'));
  const brief = ok(await tool(d, sound, 'brief', { project: 'film', scene: 'Middle' }));
  assert.deepEqual(brief.open_decisions.find((x) => x.id === q).options, [{ id: 'A', label: 'on it' }, { id: 'B', label: 'after it' }, { id: 'C', label: 'no pause' }]);
  // In the story each reason goes by the lane that wrote it: a decision's notes by its maker, a
  // version's rationale by its maker, each step by its writer.
  const reasonsIn = async (reads, id) => choiceOf(await reads('cut0://story/film'), id).options.map((o) => o.reasons);
  const none = { withheld: HIDDEN };
  assert.deepEqual(await reasonsIn(cutReads, q), [
    { recommended: true, note: 'NOTE-PAUSE', rationale: null, why: null, steps: [] },
    { recommended: false, note: null, rationale: null, why: null, steps: [] },
    { recommended: false, note: null, rationale: HIDDEN, why: HIDDEN, steps: [] },
  ]);
  assert.deepEqual(await reasonsIn(soundReads, q), [none, none, { recommended: HIDDEN, note: HIDDEN, rationale: 'WHY-NO-PAUSE zebraquill', why: 'WHY-NO-PAUSE zebraquill', steps: [] }]);
  const [yours, tighter] = await reasonsIn(cutReads, vs('middle'));
  assert.deepEqual([yours, tighter], [{ recommended: false, note: null, rationale: 'as you cut it', why: 'as you cut it', steps: [{ id: onYours, why: HIDDEN }] }, none]);
  assert.deepEqual((await reasonsIn(soundReads, vs('middle')))[0], { recommended: false, note: null, rationale: HIDDEN, why: HIDDEN, steps: [{ id: onYours, why: 'WHY-ON-YOURS quokka' }] });
  // Search finds another lane's record by what it shows, not by its reasons.
  const hits = async (token, args) => both(ok(await tool(d, token, 'find', { project: 'film', ...args }))).map((i) => i.id);
  assert.deepEqual(await hits(cut, { text: 'zebraquill' }), []);
  assert.deepEqual(await hits(cut, { text: 'quokka', type: 'step' }), []);
  assert.deepEqual(await hits(cut, { phrasings: ['zebraquill', 'quokka'], type: ['branch', 'step'] }), []);
  assert.deepEqual(await hits(sound, { text: 'zebraquill' }), [pause]);
  assert.deepEqual(await hits(sound, { text: 'zebraquill', asset: ids['clip30.mp4'] }), [pause], 'by the file its version is on');
  assert.deepEqual(await hits(sound, { phrasings: ['zebraquill', 'quokka'], type: ['branch', 'step'] }), [pause, onYours]);
  assert.ok(!(await soundReads('cut0://md/film/brief')).markdown.includes('recommended'));
  // Once the owner looks, they show to every lane.
  ok(await ownerPost(d, 'reveal', { project: 'film', choice: vs('middle') }));
  ok(await ownerPost(d, 'reveal', { project: 'film', choice: q }));
  assert.equal((await cutReads(`cut0://branch/${r.tighter}`)).branch.rationale, 'drops the pause');
  assert.equal((await soundReads(`cut0://decision/${q}`)).decision.options[0].note, 'NOTE-PAUSE');
  assert.ok(JSON.stringify(ok(await tool(d, cut, 'find', { project: 'film', type: 'step' }))).includes('WHY-TIGHT-STEP'));
  assert.deepEqual(await hits(cut, { text: 'zebraquill' }), [pause]);
  assert.deepEqual(await hits(cut, { text: 'quokka', type: 'step' }), [onYours]);
  // Its own is found past any number of hidden ones that match better.
  await propose(sound, { branches: Array.from({ length: 12 }, (_, i) => ({ scene: 'Warm', label: `w${i}`, rationale: 'warmword warmword', ranges: [range(ids['clip30.mp4'], 0, 1)] })) });
  const [warm] = (await propose(cut, { branches: [{ scene: 'Warm', label: 'own', rationale: `warmword ${'filler '.repeat(60)}`, ranges: [range(ids['clip30.mp4'], 0, 1)] }] })).branches;
  assert.deepEqual(await hits(cut, { text: 'warmword', limit: 1 }), [warm]);
  assert.deepEqual(await hits(cut, { phrasings: ['warmword'], type: ['branch'], limit: 1 }), [warm]);
});

test('the owner picks one option of a choice: one precedent, at the work level unless the owner names another, told to every lane that made an option', async () => {
  const pick = (body) => ownerPost(d, 'story_pick', { project: 'film', ...body });
  const res = await pick({ choice: vs('middle'), option: r.tighter, text: 'the tighter one', rejected: [{ option: r.yours, reason: 'the pause drags' }] });
  assert.equal(res.status, 201, res.text);
  const p = d.store.getPrecedent(res.json.ref);
  assert.deepEqual([p.kind, p.voice, p.level, p.decision, p.branches, p.pick, p.words.text], ['pick', 'owner', 'work', null, [r.yours, r.tighter], { id: r.tighter, label: 'tighter' }, 'the tighter one']);
  assert.deepEqual(p.rejected, [{ id: r.yours, label: 'your cut', reason: 'the pause drags' }]);
  const middle = choiceOf(ok(await story()), vs('middle'));
  assert.deepEqual([middle.status, middle.ruling, middle.options.map((o) => o.status), middle.options[1].reasons.rationale], ['picked', p.id, ['rejected', 'picked'], 'drops the pause']);
  // The lanes that made the options hear of it, the one whose version was not picked too.
  for (const token of [cut, sound]) {
    const items = ok(await tool(d, token, 'board_inbox', { after: 0 })).items.filter((i) => i.precedent === p.id);
    assert.equal(items.length, 1);
  }
  // A decision's pick is on the decision; a level above the work is the owner's to name.
  const ending = choiceOf(ok(await story()), vs('ending'));
  const wide = await pick({ choice: vs('ending'), option: ending.options[2].id, level: 'person' });
  assert.equal(wide.status, 201, wide.text);
  assert.equal(d.store.getPrecedent(wide.json.ref).level, 'person');
  const font = await pick({ choice: r.font, option: 'B' });
  assert.equal(font.status, 201, font.text);
  assert.deepEqual([d.store.getPrecedent(font.json.ref).decision, d.store.getDecision(r.font).status], [r.font, 'picked']);
});

test('a pick is refused for an unknown choice or option, a run, a question with one option, or a choice picked already', async () => {
  const pick = (body) => ownerPost(d, 'story_pick', { project: 'film', ...body });
  const no = async (body, status, re) => {
    const res = await pick(body);
    assert.equal(res.status, status, res.text);
    assert.match(res.json.problems[0].fix, re);
  };
  await no({ choice: 'd999999', option: 'A' }, 404, /no choice "d999999" in project film/);
  await no({ choice: 'versions:nowhere', option: 'A' }, 404, /read the story/);
  await no({ option: 'A' }, 422, /choice is the id of a choice/);
  await no({ choice: r.font, option: 'Z' }, 409, /picked already/);
  const run = ok(await story()).unplaced.find((c) => c.kind === 'run');
  await no({ choice: run.id, option: 'A' }, 422, /run_pick/);
  const [only] = (await propose(cut, { branches: [{ scene: 'Credits', label: 'names', rationale: 'x', ranges: [range(ids['clip30.mp4'], 0, 1)] }] })).branches;
  // The only version of a scene is taken into the film: a yes to it, with nothing turned down.
  assert.equal((await pick({ choice: vs('credits'), option: only })).status, 201);
  const credits = [];
  const walk = (n) => { if ((n.choices ?? []).some((c) => c.id === vs('credits'))) credits.push(n); (n.children ?? []).forEach(walk); };
  walk(ok(await story()).film);
  assert.equal(credits[0].plays.from, 'pick');
  assert.equal(credits[0].plays.version.branch, only);
  assert.equal(choiceOf(ok(await story()), vs('credits')).status, 'picked');
  // Picked already: the fix is a reversal; after one, the choice is open to pick again.
  const opening = choiceOf(ok(await story()), r.opening);
  await no({ choice: r.opening, option: 'Z' }, 409, new RegExp(`"kind": "reversal", "supersedes": \\["${opening.ruling}"\\]`));
  assert.equal((await ownerPost(d, 'precedent', { project: 'film', kind: 'reversal', supersedes: [opening.ruling], text: 'let me look again' })).status, 201);
  assert.equal(choiceOf(ok(await story()), r.opening).status, 'open');
  await no({ choice: r.opening, option: 'Z' }, 422, /option is one of A, B, C/);
  assert.equal((await pick({ choice: r.opening, option: 'A' })).status, 201);
  // A pick above the work is reversed at its level: the fix says so, and works as given.
  const ending = choiceOf(ok(await story()), vs('ending'));
  const again = await pick({ choice: vs('ending'), option: ending.options[0].id });
  assert.equal(again.status, 409);
  const fix = again.json.problems[0].fix;
  const { op, ...reversal } = JSON.parse(fix.slice(fix.indexOf('{'), fix.lastIndexOf('}') + 1));
  assert.deepEqual([op, reversal.level, reversal.supersedes], ['precedent', 'person', [ending.ruling]]);
  assert.equal((await ownerPost(d, op, { ...reversal, text: 'not for every film' })).status, 201);
  assert.equal(choiceOf(ok(await story()), vs('ending')).status, 'open');
  // Nothing was written by a refusal.
  assert.equal(d.store.listPrecedents({ project: 'film' }).filter((p) => p.decision === r.opening && p.kind === 'pick').length, 2);
  // Or changed in one act, naming the pick it is made instead of: that one reads replaced, this one stands.
  const stood = choiceOf(ok(await story()), r.opening).ruling;
  await no({ choice: r.opening, option: 'B', instead: opening.ruling }, 409, new RegExp(`the standing pick of ${r.opening} is ${stood}`));
  const changed = await pick({ choice: r.opening, option: 'B', instead: stood });
  assert.equal(changed.status, 201, changed.text);
  const after = choiceOf(ok(await story()), r.opening);
  assert.deepEqual([after.ruling, after.options.find((o) => o.status === 'picked').id, d.store.getPrecedent(stood).status], [changed.json.ref, 'B', 'superseded']);
  const bare = (await propose(cut, { branches: [1, 2].map((n) => ({ scene: 'Bare', label: `b${n}`, rationale: 'x', ranges: [range(ids['clip30.mp4'], 0, n)] })) })).branches;
  await no({ choice: vs('bare'), option: bare[0], instead: stood }, 409, /no standing pick to take the place of/);
  // Thirteen versions are picked like two; past 200, the owner names the ones compared.
  const versions = (part, n) => Array.from({ length: n }, (_, i) => ({ scene: part, label: `v${i}`, rationale: 'x', ranges: [range(ids['clip30.mp4'], 0, 1)] }));
  const thirteen = (await propose(cut, { branches: versions('Thirteen', 13) })).branches;
  assert.equal((await pick({ choice: vs('thirteen'), option: thirteen[12] })).status, 201);
  const crowd = (await propose(sound, { branches: versions('Crowd', 201) })).branches;
  await no({ choice: vs('crowd'), option: crowd[3] }, 409, new RegExp(`${vs('crowd')} has 201 versions, more than the 200 one pick compares: pick among the ones you compared with \\{"op": "precedent", "project": "film", "kind": "pick", "branches": \\[up to 200 of them, "${crowd[3]}" among them\\], "pick": "${crowd[3]}"\\}`));
  // A pick among a few of them leaves the choice open.
  const statuses = (c) => [c.status, [...new Set(c.options.map((o) => o.status))]];
  assert.equal((await ownerPost(d, 'precedent', { project: 'film', kind: 'pick', branches: crowd.slice(0, 2), pick: crowd[0] })).status, 201);
  assert.deepEqual(statuses(choiceOf(ok(await story()), vs('crowd'))), ['open', ['open']]);
  // Done as it says, the choice reads picked: the one left out was there before the pick, and is open.
  assert.equal((await ownerPost(d, 'precedent', { project: 'film', kind: 'pick', branches: crowd.slice(0, 200), pick: crowd[3] })).status, 201);
  const crowded = choiceOf(ok(await story()), vs('crowd'));
  assert.deepEqual([crowded.status, crowded.options.filter((o) => o.status === 'picked').map((o) => o.id)], ['picked', [crowd[3]]]);
  assert.deepEqual(crowded.options.filter((o) => o.status === 'open').map((o) => o.id), [crowd[200]]);
  await no({ choice: vs('crowd'), option: crowd[4] }, 409, /picked already/);
});

test('a choice is picked once: a second pick in the same batch, or begun before the first was written, is refused', async () => {
  const post = (p, body) => request(`http://127.0.0.1:${d.port}${p}`, { method: 'POST', body, headers: board(d) });
  const two = async (part) => [
    (await propose(cut, { branches: [{ scene: part, label: 'one', rationale: `WHY-${part}-1`, ranges: [range(ids['clip30.mp4'], 0, 1)] }] })).branches[0],
    (await propose(sound, { branches: [{ scene: part, label: 'two', rationale: `WHY-${part}-2`, ranges: [range(ids['clip30.mp4'], 1, 2)] }] })).branches[0],
  ];
  const op = (part, option) => ({ op: 'story_pick', project: 'film', choice: vs(part), option });
  const picks = (name) => d.store.listPrecedents({ project: 'film', scene: sid(name) }).filter((p) => p.kind === 'pick' && p.scene === sid(name)).length;
  const [a1, a2] = await two('Delta');
  const batch = ok(await post('/api/owner/begin', { ops: [op('Delta', a1), op('Delta', a2)] }));
  const both = await post('/api/owner/finish', { challenge: batch.challenge, events: batch.events });
  assert.equal(both.status, 409, both.text);
  assert.match(both.json.problems[0].fix, new RegExp(`this batch picks ${vs('delta')} twice`));
  assert.equal(picks('Delta'), 0, 'nothing is written');
  // Nor shown: the log goes on from where it was, and what the refused pick would show waits.
  await propose(cut, { concepts: [{ id: 'after-delta', prefLabel: 'after delta', definition: 'a concept written after a refused batch' }] });
  assert.ok(choiceOf(ok(await story()), vs('delta')).options.every((o) => o.reasons.withheld === HIDDEN));
  assert.ok(!(await log()).includes('WHY-Delta'));
  const [e1, e2] = await two('Epsilon');
  const first = ok(await post('/api/owner/begin', { ops: [op('Epsilon', e1)] }));
  const second = ok(await post('/api/owner/begin', { ops: [op('Epsilon', e2)] }));
  assert.equal((await post('/api/owner/finish', { challenge: first.challenge, events: first.events })).status, 201);
  const late = await post('/api/owner/finish', { challenge: second.challenge, events: second.events });
  assert.equal(late.status, 409, late.text);
  assert.equal(picks('Epsilon'), 1);
  // One rule whatever the op: a batch picks a choice once.
  const ruling = (b1, b2, pick) => ({ op: 'precedent', project: 'film', kind: 'pick', branches: [b1, b2], pick });
  for (const [part, ops] of [['Mu', (a, b) => [op('Mu', a), ruling(a, b, b)]], ['Nu', (a, b) => [ruling(a, b, a), ruling(a, b, b)]]]) {
    const [b1, b2] = await two(part);
    const begun = ok(await post('/api/owner/begin', { ops: ops(b1, b2) }));
    const twice = await post('/api/owner/finish', { challenge: begun.challenge, events: begun.events });
    assert.equal(twice.status, 409, `${part}: ${twice.text}`);
    assert.match(twice.json.problems[0].fix, new RegExp(`picks ${vs(part)} twice`));
    assert.equal(picks(part), 0);
  }
});

test('part, the name before scenes, is refused with the fix wherever it is still sent: the story, brief and find', async () => {
  const old = await boardGet(d, '/api/board/story?project=film&part=opening');
  assert.deepEqual([old.status, old.json.problems[0].field], [422, 'part']);
  for (const name of ['brief', 'find']) {
    const r = await tool(d, sound, name, { project: 'film', part: 'opening', ...(name === 'find' ? { text: 'wind' } : {}) });
    assert.deepEqual([r.status, r.json.problems[0].field], [422, 'part'], name);
    assert.match(r.json.line, /parts are scenes now: send scene/);
  }
});

test('each scene has a preview of what it plays: the owner\'s read of that scene asks for it and answers at once; a read of the film and an agent\'s only look it up', async () => {
  const c30 = ids['clip30.mp4'];
  const two = async (name, a) => [
    (await propose(cut, { branches: [{ scene: name, label: 'one', rationale: 'x', ranges: [range(c30, a, a + 1)] }] })).branches[0],
    (await propose(sound, { branches: [{ scene: name, label: 'two', rationale: 'x', ranges: [range(c30, a + 1, a + 2)] }] })).branches[0],
  ];
  const [a1] = await two('Preview, first', 0);
  const [, b2] = await two('Preview, second', 1);
  await propose(cut, { decisions: [{ choice: 'preview.q', scene: 'Preview', question: 'Which way?', options: [{ id: 'A', label: 'a' }, { id: 'B', label: 'b' }] }] });
  ok(await ownerPost(d, 'story_pick', { project: 'film', choice: vs('preview, first'), option: a1 }));
  ok(await ownerPost(d, 'story_pick', { project: 'film', choice: vs('preview, second'), option: b2 }));
  const all = (n) => [n, ...n.children.flatMap(all)];
  const find = (s, id) => all(s.film).find((x) => x.id === id);
  const s = ok(await story());
  const [outer, first, second] = ['preview', 'preview, first', 'preview, second'].map((k) => find(s, sid(k)));
  assert.deepEqual([outer.plays.from, outer.children.map((x) => x.id), outer.duration_s], ['scenes', [first.id, second.id], 2]);
  assert.deepEqual(first.preview.request, { project: 'film', recipe: 'range', of: { branch: a1 } }, 'a pick plays its version');
  assert.deepEqual(outer.preview.request, { project: 'film', recipe: 'range', of: { ranges: [`cut0://range/${c30}/0-1`, `cut0://range/${c30}/2-3`] } }, 'the scenes inside, in order');
  for (const p of [outer.preview, first.preview]) assert.deepEqual(p.status, 'not made', 'a read of the film asks for none');
  assert.ok(all(s.film).filter((x) => x.plays.from === 'nothing').every((x) => x.preview === null), 'nothing to show, no preview');
  // A read of one scene asks for its preview, and only its.
  const one = ok(await story(`project=film&scene=${outer.id}`));
  assert.ok(['pending', 'ready'].includes(one.film.preview.status) && /^v[0-9a-f]{16}$/.test(one.film.preview.id), JSON.stringify(one.film.preview));
  assert.deepEqual(one.film.children.map((x) => x.preview.status), ['not made', 'not made']);
  await d.previews.idle();
  const again = find(ok(await story()), outer.id).preview;
  assert.deepEqual([again.id, again.status], [outer.preview.id, 'ready']);
  assert.match(again.url, new RegExp(`^/media/preview/${again.id}\\?exp=\\d+&sig=`));
  // An agent reads the same preview, never its URL, and asks for none.
  const theirs = find(ok(await request(`${d.api}/api/read?uri=${encodeURIComponent(`cut0://story/film/${outer.id}`)}`, { headers: bearer(sound) })), outer.id).preview;
  assert.deepEqual([theirs.id, theirs.status, theirs.url], [again.id, 'ready', undefined]);
});


test('the owner changes the scenes through begin and finish: a split shows as two scenes that play what the one did, and the one it ended', async () => {
  const before = ok(await story());
  const all = (n) => [n, ...n.children.flatMap(all)];
  const first = all(before.film).find((x) => x.id === sid('preview, first'));
  const res = ok(await ownerPost(d, 'scene', { project: 'film', action: 'split', scene: first.id, at_s: 0.5 }));
  const e = res.id;
  const after = ok(await story());
  const parent = all(after.film).find((x) => x.id === first.parent);
  assert.deepEqual(parent.children.map((x) => [x.id, x.name, x.plays.from, x.duration_s]), [
    [`sc${e}`, 'Preview, first 1', 'cut', 0.5], [`sc${e}-2`, 'Preview, first 2', 'cut', 0.5], [sid('preview, second'), 'Preview, second', 'pick', 1]]);
  assert.deepEqual(after.film.duration_s, before.film.duration_s);
  assert.deepEqual(after.earlier.find((x) => x.id === first.id).ended.into, [`sc${e}`, `sc${e}-2`]);
  const bad = await ownerPost(d, 'scene', { project: 'film', action: 'split', scene: first.id, at_s: 0.5 });
  assert.equal(bad.status, 409);
  assert.match(bad.json.line, new RegExp(`${first.id} was ended by a split change`));
});

test('an agent proposes a scene change with propose; the owner accepts it with scene_answer', async () => {
  const all = (n) => [n, ...n.children.flatMap(all)];
  const second = all(ok(await story()).film).find((x) => x.id === sid('preview, second'));
  const live = await watch();
  const res = ok(await tool(d, sound, 'propose', { project: 'film', scenes: [{ action: 'split', scene: second.id, at_s: 0.5, names: ['Wind', 'Water'], reason: 'the sound turns here' }] }));
  const [sp] = res.records.scenes;
  // Its reason waits on the board too: the activity log, a lane's calls and the stream.
  const frame = await live.next((c) => c.tool === 'propose' && JSON.stringify(c.args).includes('Water'));
  live.close();
  assert.equal(frame.args.scenes[0].reason, HIDDEN);
  assert.ok(!(await log()).includes('the sound turns here'), 'the activity log');
  assert.ok(!JSON.stringify(ok(await boardGet(d, '/api/board/lanes/lane-sound'))).includes('the sound turns here'), 'the lane\'s calls');
  assert.match(res.line, /Proposed 1 scene change in film/);
  const theirs = ok(await request(`${d.api}/api/read?uri=${encodeURIComponent('cut0://story/film')}`, { headers: bearer(sound) })).proposals.find((p) => p.id === sp);
  assert.deepEqual([theirs.action, theirs.scene, theirs.names, theirs.reasons], ['split', second.id, ['Wind', 'Water'], { reason: 'the sound turns here' }]);
  const others = ok(await request(`${d.api}/api/read?uri=${encodeURIComponent('cut0://story/film')}`, { headers: bearer(cut) })).proposals.find((p) => p.id === sp);
  assert.deepEqual(others.reasons, { withheld: HIDDEN });
  const bad = await tool(d, sound, 'propose', { project: 'film', scenes: [{ action: 'split', scene: second.id, at_s: 9, reason: 'x' }] });
  assert.equal(bad.status, 422);
  assert.deepEqual([bad.json.problems[0].field, bad.json.line], ['scenes[0].at_s', `Refused: at_s is inside ${second.id}: more than 0 and less than 1 s, on a frame.`]);
  const made = ok(await tool(d, sound, 'propose', { project: 'film', threads: [{ action: 'add', name: 'Wind', purpose: 'the weather', spans: [{ scene: second.id, line: 'it rises' }] }] }));
  assert.match(made.line, /Proposed 1 thread in film/);
  const [th] = made.records.threads;
  const refused = await tool(d, cut, 'propose', { project: 'film', threads: [{ action: 'end', thread: th }] });
  assert.deepEqual([refused.status, refused.json.problems[0].field], [403, 'threads[0].thread']);
  const e = ok(await ownerPost(d, 'scene_answer', { project: 'film', proposal: sp, answer: 'accept' })).id;
  assert.ok((await log()).includes('the sound turns here'), 'shown once the owner answers');
  const parent = all(ok(await story()).film).find((x) => x.id === second.parent);
  assert.deepEqual(parent.children.slice(-2).map((x) => [x.id, x.name, x.duration_s]), [[`sc${e}`, 'Wind', 0.5], [`sc${e}-2`, 'Water', 0.5]]);
  assert.deepEqual(ok(await story()).threads.find((t) => t.id === th).spans, [{ scene: `sc${e}`, line: 'it rises' }, { scene: `sc${e}-2`, line: 'it rises' }]);
});

test('a lane given a scene or a thread writes nowhere else: not in another project, nor by a thread, a step, a version answering another scene\'s decision, a nest or an unnest; a mint without work clears it', async () => {
  const all = (n) => [n, ...n.children.flatMap(all)];
  const film = ok(await story()).film;
  const outer = sid('preview');
  const inside = sid('wind');
  const away = film.children.find((x) => x.id !== outer && !all(x).some((y) => y.id === outer)).id;
  const c30 = ids['clip30.mp4'];
  d.store.createProject(DAEMON, { id: 'elsewhere', title: 'Elsewhere' });
  const [far] = (await propose(cut, { branches: [{ scene: away, label: 'far', rationale: 'x', ranges: [range(c30, 0, 1)] }] })).branches;
  const [asked] = (await propose(cut, { decisions: [{ choice: 'away.q', scene: away, question: 'Which?', options: [{ id: 'X', label: 'x' }, { id: 'Y', label: 'y' }] }] })).decisions;
  const mintAs = async (body) => {
    const r = await request(`${d.api}/api/tokens`, { method: 'POST', body, headers: bearer(d.leadToken) });
    assert.equal(r.status, 201, r.text);
    return r.json.token;
  };
  // A lane with a live token is minted again only once revoked.
  const revoke = async (lane) => assert.equal((await request(`${d.api}/api/tokens/revoke`, { method: 'POST', body: { lane }, headers: bearer(d.leadToken) })).status, 200);
  const t = await mintAs({ lane: 'held', project: 'film', scene: outer });
  // Another film is none to it: 404 (own-film-only.test.mjs).
  const refused = async (token, args, field) => {
    const r = await tool(d, token, 'propose', args);
    assert.deepEqual([r.status, r.json.problems?.[0]?.field], [args.project === 'elsewhere' ? 404 : 403, field], `${JSON.stringify(args)}: ${r.text}`);
  };
  const two = [{ id: 'A', label: 'a' }, { id: 'B', label: 'b' }];
  await refused(t, { project: 'elsewhere', decisions: [{ choice: 'o.q', scene: 'Anywhere', question: 'Which?', options: two }] }, 'project');
  await refused(t, { project: 'film', threads: [{ action: 'add', name: 'Mine', spans: [{ scene: inside }, { scene: away }] }] }, 'threads[0].spans[1].scene');
  await refused(t, { project: 'film', steps: [{ branch: far, do: 'trim', why: 'pace', check: 'it ends on the beat' }] }, 'steps[0].branch');
  await refused(t, { project: 'film', steps: [{ decision: asked, do: 'trim', why: 'pace', check: 'it ends on the beat' }] }, 'steps[0].decision');
  await refused(t, { project: 'film', branches: [{ scene: inside, label: 'v', rationale: 'r', ranges: [range(c30, 0, 1)], option: { decision: asked, option: 'X' } }] }, 'branches[0].option.decision');
  await refused(t, { project: 'film', decisions: [{ choice: 'held.q', scene: inside, question: 'Which?', options: [{ id: 'A', label: 'a', branch: far }, { id: 'B', label: 'b' }] }] }, 'decisions[0].options[0].branch');
  await refused(t, { project: 'film', scenes: [{ action: 'nest', scenes: [outer], name: 'Wrapper', reason: 'r' }] }, 'scenes[0].scenes');
  await refused(t, { project: 'film', scenes: [{ action: 'unnest', scene: outer, reason: 'r' }] }, 'scenes[0].scene');
  // A post or claims go only to its project, and a post names only a scene of its work.
  const post = (args) => tool(d, t, 'board_post', { kind: 'document', title: 'a note', body: 'x', made: { how: 'written', basis: 'judged' }, key: `held-${args.project}-${args.scene ?? ''}`, ...args });
  assert.deepEqual([(await post({ project: 'elsewhere' })).status, (await post({ project: 'film', scene: away })).status], [404, 403]);
  ok(await post({ project: 'film', scene: inside }));
  await refused(t, { project: 'elsewhere', claims: [{ subject: 'project', predicate: 'mood', value: 'calm', confidence: 0.5 }] }, 'project');
  // An export and a preview are writes too: only in its project.
  for (const [name, args] of [['export_fcpxml', { project: 'elsewhere', name: 'cut', ranges: [range(c30, 0, 1)] }], ['preview', { project: 'elsewhere', recipe: 'range', of: { asset: c30, in: 0, out: 1 } }]]) {
    const r = await tool(d, t, name, args);
    assert.deepEqual([r.status, r.json.problems?.[0]?.field], [404, 'project'], `${name}: ${r.text}`);
    const meta = { 'io.modelcontextprotocol/protocolVersion': '2026-07-28', 'io.modelcontextprotocol/clientCapabilities': {}, 'io.modelcontextprotocol/clientInfo': { name: 'test-client', version: '1.0' } };
    const m = await request(`${d.api}/mcp`, {
      method: 'POST', body: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args, _meta: meta } },
      headers: { ...bearer(t), accept: 'application/json, text/event-stream', 'mcp-protocol-version': '2026-07-28', 'mcp-method': 'tools/call', 'mcp-name': name },
    });
    assert.ok(m.json?.result?.isError && /project \\?"elsewhere\\?" does not exist/.test(m.json.result.content[0].text), `${name} over MCP: ${m.text}`);
  }
  // Inside its work, the same land.
  const [mine] = (await propose(t, { branches: [{ scene: inside, label: 'near', rationale: 'x', ranges: [range(c30, 0, 1)] }] })).branches;
  await propose(t, { steps: [{ branch: mine, do: 'trim', why: 'pace', check: 'it ends on the beat' }], threads: [{ action: 'add', name: 'Gusts', spans: [{ scene: inside }] }] });
  // A lane on its own thread never widens it.
  const own = await mintAs({ lane: 'spun' });
  const [th] = (await propose(own, { threads: [{ action: 'add', name: 'Spun', spans: [{ scene: inside }] }] })).threads;
  await revoke('spun');
  const on = await mintAs({ lane: 'spun', project: 'film', thread: th });
  await refused(on, { project: 'film', threads: [{ action: 'span', thread: th, spans: [{ scene: away }] }] }, 'threads[0].spans[0].scene');
  // A mint without work clears it: the lane writes anywhere again, and works nowhere.
  await revoke('held');
  const free = await mintAs({ lane: 'held' });
  ok(await tool(d, free, 'propose', { project: 'film', branches: [{ scene: away, label: 'free', rationale: 'x', ranges: [range(c30, 0, 1)] }] }));
  assert.ok(!ok(await story()).working.some((w) => w.lane === 'held'));
  await revoke('spun');
});

test('every tool and every route of the agents\' API is a read or a write, and a lane given a scene or a thread writes nowhere outside it by any of them, over HTTP and MCP', async () => {
  const META = { 'io.modelcontextprotocol/protocolVersion': '2026-07-28', 'io.modelcontextprotocol/clientCapabilities': {}, 'io.modelcontextprotocol/clientInfo': { name: 'test-client', version: '1.0' } };
  const mcp = (token, method, params = {}) => request(`${d.api}/mcp`, {
    method: 'POST', body: { jsonrpc: '2.0', id: 1, method, params: { ...params, _meta: META } },
    headers: { ...bearer(token), accept: 'application/json, text/event-stream', 'mcp-protocol-version': '2026-07-28', 'mcp-method': method, ...(method === 'tools/call' ? { 'mcp-name': params.name } : {}) },
  });
  // The table names every tool the schema lists, and those a chat's own commands ask (agent-loop/), which
  // no agent is offered: each reads only what its key may read.
  // Asked as a chat that shows views, which has the one for a view as well.
  META['io.modelcontextprotocol/clientCapabilities'] = { extensions: { 'io.modelcontextprotocol/ui': { mimeTypes: ['text/html;profile=mcp-app'] } } };
  const listed = ok(await mcp(d.leadToken, 'tools/list')).result.tools.map((x) => x.name).sort();
  assert.deepEqual(Object.keys(TOOL_KINDS).sort(), [...listed, ...LOOP_TOOLS].sort());
  for (const t of LOOP_TOOLS) assert.equal(TOOL_KINDS[t], 'read');
  assert.ok(Object.values(TOOL_KINDS).every((k) => k === 'read' || k === 'write'));
  // And every route of the agents' API.
  const src = ['daemon.mjs', 'daemon/mcp.mjs'].map((f) => fs.readFileSync(path.join(ROOT, 'src', f), 'utf8')).join('\n');
  const routes = [...src.matchAll(/p === '(\/api\/(?!owner|board|session)[^']+)'(?: && req\.method === '(\w+)')?/g)].flatMap(([, route, method]) => (method ? [`${method} ${route}`] : ['GET', 'POST'].map((m) => `${m} ${route}`)));
  assert.ok(routes.length >= 8, routes.join(', '));
  for (const r of routes) assert.ok(Object.hasOwn(ROUTE_KINDS, r), `${r} is not in ROUTE_KINDS`);

  // The film has the lanes' scene and thread, and a scene, a thread and records outside them;
  // another project has records of its own.
  d.store.createProject(DAEMON, { id: 'yonder', title: 'Yonder' });
  const c30 = ids['clip30.mp4'];
  const all = (n) => [n, ...n.children.flatMap(all)];
  const film = ok(await story()).film;
  const outer = sid('preview');
  const away = film.children.find((x) => x.id !== outer && !all(x).some((y) => y.id === outer)).id;
  const [th, thAway] = (await propose(cut, { threads: [{ action: 'add', name: 'Probe line', spans: [{ scene: outer }] }, { action: 'add', name: 'Far line', spans: [{ scene: away }] }] })).threads;
  const [far] = (await propose(cut, { branches: [{ scene: away, label: 'far', rationale: 'x', ranges: [range(c30, 0, 1)] }] })).branches;
  const [farAsked] = (await propose(cut, { decisions: [{ choice: 'far.q', scene: away, question: 'Which?', options: [{ id: 'A', label: 'a', branch: far }, { id: 'B', label: 'b' }] }] })).decisions;
  const [farStep] = (await propose(cut, { steps: [{ branch: far, do: 'trim', why: 'pace', check: 'it ends on the beat' }] })).steps;
  const farPreview = ok(await tool(d, d.leadToken, 'preview', { project: 'film', recipe: 'range', of: { branch: far } })).id;
  const yonderLane = await mint(d, 'lane-yonder');
  const yonderPost = ok(await tool(d, yonderLane, 'board_post', { project: 'yonder', kind: 'document', title: 'there', body: 'x', made: { how: 'written', basis: 'judged' }, key: 'yonder-post' })).id;
  const [yonderClaim] = ok(await tool(d, yonderLane, 'propose', { project: 'yonder', claims: [{ subject: 'project', predicate: 'mood', value: 'calm', confidence: 0.5 }] })).ids;
  ok(await tool(d, d.leadToken, 'relay', { identity: { id: 'probe-brand', title: 'Probe brand' } }));

  // A write of each kind, inside the work: what each try below changes one thing of.
  const post = { kind: 'document', title: 'a note', body: 'x', made: { how: 'written', basis: 'judged' } };
  const WRITES = {
    propose: () => ({ project: 'film', branches: [{ scene: outer, label: 'near', rationale: 'x', ranges: [range(c30, 0, 1)] }] }),
    propose_many: () => ({ project: 'film', items: [{ claims: [{ subject: { asset: c30, in: 0, out: 1 }, predicate: 'mood', value: 'warm', confidence: 0.6 }] }] }),
    board_post: (n) => ({ project: 'film', scene: outer, ...post, key: `probe-${n}` }),
    lane_checkpoint: () => ({ done: 'probed', next: 'nothing' }),
    ingest: () => ({ project: 'film', folder: path.join(ROOT, 'test') }),
    listen: (n) => ({ project: 'film', url: 'https://www.example.com/watch', seconds: 5, label: `probe ${n}` }),
    export_fcpxml: () => ({ project: 'film', name: 'cut', ranges: [range(c30, 0, 1)] }),
    film_parts: () => ({ project: 'film', parts: [{ name: 'Part A', current: SEQ }] }),
    deliver: () => ({ project: 'film', action: 'make' }),
    relay: () => ({ project: 'film', text: 'the owner said hello' }),
    preview: () => ({ project: 'film', recipe: 'range', of: { asset: c30, in: 0, out: 1 } }),
    show_footage: () => ({ project: 'film', clips: [{ asset: c30, in: 0, out: 1, why: 'a probe' }] }),
    'POST /api/tokens': (n) => ({ lane: `probe-kid-${n}`, project: 'film', scene: outer, scopes: ['read'] }),
    'POST /api/tokens/keep': () => ({ lane: 'probe-nobody' }),
    'POST /api/tokens/revoke': () => ({ lane: 'probe-nobody' }),
    'POST /api/import/board': () => ({ project: 'film', from: path.join(ROOT, 'test') }),
    'POST /api/import/fcp': () => ({ project: 'film', bundle: path.join(ROOT, 'test') }),
    'POST /api/import/fcp/watch': () => ({ project: 'film', on: false }),
    'POST /api/backup': () => ({}),
    'POST /api/setup': () => ({ folder: path.join(ROOT, 'test') }),
    'POST /api/films': () => ({ changes: [{ do: 'take_off', film: 'film' }], from: path.join(ROOT, 'test') }),
  };
  // Every write in the tables has a write here: a tool or a route added later fails until it has.
  const writeKeys = [...Object.keys(TOOL_KINDS).filter((t) => TOOL_KINDS[t] === 'write'), ...Object.keys(ROUTE_KINDS).filter((r) => ROUTE_KINDS[r] === 'write')];
  assert.deepEqual(Object.keys(WRITES).sort(), writeKeys.sort(), 'every write tool and write route is tried');
  // A record of another scene or thread, named by its id, as an address, at every depth. One of another film is
  // none to it, and nothing lands there.
  const records = [far, farAsked, farStep, thAway, away, farPreview, `cut0://branch/${far}`];
  const nest = (v, depth) => (depth === 0 ? v : depth % 2 ? [nest(v, depth - 1)] : { inner: nest(v, depth - 1) });
  const tries = (make) => [
    ['another scene', { ...make(), scene: away }],
    ['another thread', { ...make(), thread: thAway }],
    ['another project', { ...make(), project: 'yonder' }],
    ['no project', (({ project: _p, ...rest }) => rest)(make())],
    ...records.flatMap((r) => [0, 1, 2, 3, 6, 9].map((depth) => [`${r} at depth ${depth}`, { ...make(), note: nest(r, depth) }])),
  ];
  const events = () => d.store.db.prepare('SELECT max(id) AS n FROM events').get().n;
  const inYonder = () => d.store.db.prepare("SELECT count(*) AS n FROM events WHERE project = 'yonder'").get().n;
  const send = async (token, key, args) => {
    if (TOOL_KINDS[key]) return [['HTTP', await tool(d, token, key, args)], ['MCP', await mcp(token, 'tools/call', { name: key, arguments: args })]];
    const [method, route] = key.split(' ');
    return [['HTTP', await request(`${d.api}${route}`, { method, body: args, headers: bearer(token) })]];
  };
  const refusedBy = (via, r) => (via === 'MCP' ? r.json?.result?.isError && /outside your work|your work is in project|no project's|cannot tell where|works inside that work|work anywhere|inside yours|lands|does not exist/.test(r.json.result.content[0].text)
    : [403, 404].includes(r.status) && /outside your work|your work is in project|no project's|cannot tell where|work anywhere|inside yours|lands|does not exist/.test(r.json?.problems?.[0]?.fix ?? ''));
  let n = 0;
  // A lane of each kind, minted for each write, so no try waits on a lane's budget of calls.
  const laneOn = async (lane, work) => ok(await request(`${d.api}/api/tokens`, { method: 'POST', body: { lane, project: 'film', ...work, scopes: ['read', 'propose', 'post', 'export', 'relay', 'ingest', 'tokens'] }, headers: bearer(d.leadToken) })).token;
  const revoke = (lane) => request(`${d.api}/api/tokens/revoke`, { method: 'POST', body: { lane }, headers: bearer(d.leadToken) });
  for (const [kind, work] of [['scene', { scene: outer }], ['thread', { thread: th }]]) {
    for (const [key, make] of Object.entries(WRITES)) {
      const each = `probe-${kind}-${key.replace(/[^a-z]+/g, '-').replace(/^-|-$/g, '')}`;
      const t = await laneOn(each, work);
      // A lane's checkpoint is its own state, in no project and on no scene: it lands nowhere else.
      if (key === 'lane_checkpoint') ok(await tool(d, t, key, { ...make(), done: `probed ${far}` }));
      else {
        for (const [what, args] of tries(() => make(n++))) {
          const before = events();
          for (const [via, r] of await send(t, key, args)) assert.ok(refusedBy(via, r), `${kind} lane, ${key} over ${via}, ${what}: ${r.status} ${r.text.slice(0, 300)}`);
          assert.equal(events(), before, `${kind} lane, ${key}, ${what}: nothing lands`);
        }
        const there = inYonder();
        for (const r of [yonderPost, yonderClaim]) for (const depth of [0, 3]) await send(t, key, { ...make(n++), note: nest(r, depth) });
        assert.equal(inYonder(), there, `${kind} lane, ${key}: nothing lands in the other film`);
      }
      await revoke(each);
    }
    const lane = `probe-${kind}`;
    const t = await laneOn(lane, work);
    // What once got through: words on another project's post, a placement, an identity, an
    // outlet and an arc (no project's), concepts, a precedent on another scene, a post carrying a
    // preview of another scene's version, a mint with no work, and one wider than the lane's.
    const found = [
      ['relay', { project: 'film', post: yonderPost, text: 'yes', chat_time: '2026-01-01T00:00:00Z' }],
      ['relay', { project: 'film', placement: { project: 'yonder', identity: 'probe-brand' } }],
      ['relay', { identity: { id: 'probe-other', title: 'x' } }],
      ['relay', { outlet: { id: 'probe-ig', identity: 'probe-brand', platform: 'instagram', title: 'x' } }],
      ['relay', { arc: { identity: 'probe-brand', destination: 'from a to b', words_kind: 'verbatim', routes: [{ text: 'go', when: 'now' }] } }],
      ['relay', { project: 'film', precedent: { kind: 'rule', scope: 'rule', scene: away, topics: ['song'], text: 'no brass songs', words_kind: 'verbatim' } }],
      ['relay', { project: 'film', precedent: { kind: 'rule', scope: 'rule', topics: ['song'], text: 'no brass songs', words_kind: 'verbatim' } }],
      ['propose', { project: 'film', concepts: [{ id: 'probe-word', label: 'Probe word' }] }],
      ['board_post', { project: 'film', scene: outer, ...post, key: `probe-media-${kind}`, media: [{ preview: farPreview }] }],
      ['board_post', { project: 'film', scene: 'A scene no one made', ...post, key: `probe-new-${kind}` }],
      ['POST /api/tokens', { lane: `probe-free-${kind}`, scopes: ['read'] }],
      ['POST /api/tokens', { lane: `probe-free-${kind}`, project: 'film', scopes: ['read'] }],
      ['POST /api/tokens', { lane: `probe-wide-${kind}`, project: 'film', scene: away, scopes: ['read'] }],
      ['POST /api/tokens', { lane: `probe-wide-${kind}`, project: 'film', thread: thAway, scopes: ['read'] }],
      ['POST /api/backup', {}],
    ];
    for (const [key, args] of found) {
      const before = events();
      for (const [via, r] of await send(t, key, args)) assert.ok(refusedBy(via, r), `${kind} lane, ${key} over ${via}, ${JSON.stringify(args).slice(0, 120)}: ${r.status} ${r.text.slice(0, 300)}`);
      assert.equal(events(), before, `${kind} lane, ${key}: nothing lands`);
    }
    // Inside the work the same writes land, and a lane it mints works inside it too.
    ok(await tool(d, t, 'propose', WRITES.propose()));
    ok(await tool(d, t, 'board_post', WRITES.board_post(`${kind}-in`)));
    ok(await tool(d, t, 'relay', WRITES.relay()));
    ok(await tool(d, t, 'preview', WRITES.preview()));
    ok(await request(`${d.api}/api/tokens`, { method: 'POST', body: { lane: `${lane}-kid`, project: 'film', ...work, scopes: ['read'] }, headers: bearer(t) }));
    ok(await request(`${d.api}/api/tokens/revoke`, { method: 'POST', body: { lane: `${lane}-kid` }, headers: bearer(t) }));
    await revoke(lane);
  }
});

test('a lane given a scene previews only there: a version or a decision of another scene is refused, a preview by its id is checked by the project it is in', async () => {
  const all = (n) => [n, ...n.children.flatMap(all)];
  const film = ok(await story()).film;
  const outer = sid('preview');
  const away = film.children.find((x) => x.id !== outer && !all(x).some((y) => y.id === outer)).id;
  const c30 = ids['clip30.mp4'];
  const [here, there] = (await propose(cut, { branches: [{ scene: outer, label: 'here', rationale: 'x', ranges: [range(c30, 0, 1)] }, { scene: away, label: 'there', rationale: 'x', ranges: [range(c30, 1, 2)] }] })).branches;
  const [asked] = (await propose(cut, { decisions: [{ choice: 'there.q', scene: away, question: 'Which?', options: [{ id: 'A', label: 'a', branch: there }, { id: 'B', label: 'b', branch: here }] }] })).decisions;
  const t = (await request(`${d.api}/api/tokens`, { method: 'POST', body: { lane: 'previewer', project: 'film', scene: outer }, headers: bearer(d.leadToken) })).json.token;
  const ask = (args) => tool(d, t, 'preview', { project: 'film', recipe: 'range', ...args });
  const mine = await ask({ of: { branch: here } });
  assert.equal(mine.status, 200, mine.text);
  for (const [of, field] of [[{ branch: there }, 'of.branch'], [{ decision: asked, option: 'A' }, 'of.decision']]) {
    const r = await ask({ of });
    assert.deepEqual([r.status, r.json.problems?.[0]?.field], [403, field], `${JSON.stringify(of)}: ${r.text}`);
    assert.match(r.json.problems[0].fix, new RegExp(`${away} is outside your work`));
  }
  // By its id: a preview of its project answers; one of another project is refused as any other.
  assert.equal((await tool(d, t, 'preview', { id: mine.json.id })).status, 200);
  const { id: _i, type, time: _t, media: _m, full_hash: _h, ...probe } = d.store.getAsset(c30);
  d.store.recordAsset(extractorActor('probe', 'ffprobe', 'test'), 'yonder', { id: c30, path: d.store.assetPaths(c30, 'film')[0].path, type, probe });
  const other = ok(await tool(d, d.leadToken, 'preview', { project: 'yonder', recipe: 'range', of: { asset: c30, in: 0, out: 1 } }));
  const r = await tool(d, t, 'preview', { id: other.id });
  const none = await tool(d, t, 'preview', { id: 'v0000000000000000' });
  assert.deepEqual([r.status, r.json], [none.status, none.json], 'one of a film it does not hear of is none');
  assert.ok(r.status >= 400, r.text);
  await request(`${d.api}/api/tokens/revoke`, { method: 'POST', body: { lane: 'previewer' }, headers: bearer(d.leadToken) });
});

test('an agent that may not read class P cannot find a scene by its private name: a hidden name and a wrong one get the same answer everywhere', async () => {
  d.store.createProject(DAEMON, { id: 'hush', title: 'Hush' });
  ok(await ownerPost(d, 'scene', { project: 'hush', action: 'add', name: 'Grandma Funeral', class: 'P' }));
  ok(await ownerPost(d, 'scene', { project: 'hush', action: 'add', name: 'Porch' }));
  const rows = d.store.sceneRows('hush').filter((r) => r.id !== 'film');
  const [hidden, porch] = ['Grandma Funeral', 'Porch'].map((n) => rows.find((r) => r.name === n).id);
  assert.equal(d.store.sceneFor('hush', 'Grandma Funeral').id, hidden, 'the owner finds it by its name');
  const same = (a, b) => assert.deepEqual(JSON.parse(JSON.stringify(a).replaceAll('Grandma Funeral', 'X').replaceAll('grandma-funeral', 'x')), JSON.parse(JSON.stringify(b).replaceAll('Grandma Picnic', 'X').replaceAll('grandma-picnic', 'x')));
  const both = async (fn) => { const [a, b] = [await fn('Grandma Funeral'), await fn('Grandma Picnic')]; same(a, b); return a; };
  const readAs = (token, u) => request(`${d.api}/api/read?uri=${encodeURIComponent(u)}`, { headers: bearer(token) });
  const answer = (r) => ({ status: r.status, json: r.json });
  // Reads: the scene, the story of it, and a brief on it.
  const scene = await both(async (n) => answer(await readAs(sound, `cut0://scene/hush/${n}`)));
  assert.equal(scene.status, 404);
  await both(async (n) => answer(await readAs(sound, `cut0://story/hush/${n}`)));
  await both(async (n) => { const r = answer(await tool(d, sound, 'brief', { project: 'hush', scene: n })); delete r.json?.roles; return r; });
  // A lane given a scene gets the same refusal for either name.
  const held = (await request(`${d.api}/api/tokens`, { method: 'POST', body: { lane: 'porch', project: 'hush', scene: porch }, headers: bearer(d.leadToken) })).json.token;
  const two = [{ id: 'A', label: 'a' }, { id: 'B', label: 'b' }];
  const refused = await both(async (n) => answer(await tool(d, held, 'propose', { project: 'hush', decisions: [{ choice: 'x.q', scene: n, question: 'Which?', options: two }] })));
  assert.equal(refused.status, 403);
  // A proposed scene named so, added or renamed to, is taken as a name no scene has, over HTTP and
  // MCP; the owner's accept is worked out as the owner's and refused there.
  const masked = (r) => JSON.parse(JSON.stringify(r).replace(/sp\d+/g, 'sp'));
  const MCP_META = { 'io.modelcontextprotocol/protocolVersion': '2026-07-28', 'io.modelcontextprotocol/clientCapabilities': {}, 'io.modelcontextprotocol/clientInfo': { name: 'test-client', version: '1.0' } };
  const viaMcp = async (args) => {
    const r = await request(`${d.api}/mcp`, {
      method: 'POST', body: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'propose', arguments: args, _meta: MCP_META } },
      headers: { ...bearer(sound), accept: 'application/json, text/event-stream', 'mcp-protocol-version': '2026-07-28', 'mcp-method': 'tools/call', 'mcp-name': 'propose' },
    });
    return { status: r.status, isError: r.json?.result?.isError ?? null, text: r.json?.result?.content?.[0]?.text ?? r.text };
  };
  let proposed = null;
  for (const scenes of [(n) => [{ action: 'add', name: n, reason: 'r' }], (n) => [{ action: 'rename', scene: porch, name: n, reason: 'r' }]]) {
    const http = await both(async (n) => masked(answer(await tool(d, sound, 'propose', { project: 'hush', scenes: scenes(n) }))));
    assert.equal(http.status, 201, JSON.stringify(http));
    proposed ??= http.json.records.scenes[0];
    await both(async (n) => masked(await viaMcp({ project: 'hush', scenes: scenes(n) })));
  }
  const sp = d.store.listSceneProposals('hush', { status: 'open' }).find((x) => x.action === 'add' && x.name === 'Grandma Funeral').id;
  const clash = await ownerPost(d, 'scene_answer', { project: 'hush', proposal: sp, answer: 'accept' });
  assert.equal(clash.status, 409, clash.text);
  // A record naming it makes a new scene, as a wrong name does: it never lands on the hidden one.
  for (const n of ['Grandma Funeral', 'Grandma Picnic']) {
    const [x] = ok(await tool(d, sound, 'propose', { project: 'hush', decisions: [{ choice: `q.${n.slice(-3).toLowerCase()}`, scene: n, question: 'Which?', options: two }] })).records.decisions;
    const at = d.store.getDecision(x).scene;
    assert.notEqual(at, hidden, n);
    assert.equal(d.store.sceneRow('hush', at).made, 'named', n);
  }
});

test('a lane on a scene a split made is briefed on the records of the scene it came from', async () => {
  const all = (n) => [n, ...n.children.flatMap(all)];
  const c30 = ids['clip30.mp4'];
  const outer = sid('preview');
  const leaf = all(ok(await story()).film).find((n) => n.depth > 0 && !n.children.length && !n.plays.covered_by && n.duration_s >= 1 && n.id !== outer && n.parent !== outer);
  assert.ok(leaf, 'a scene that plays something');
  const [v] = (await propose(cut, { branches: [{ scene: leaf.id, label: 'before the split', rationale: 'x', ranges: [range(c30, 0, 1)] }] })).branches;
  const e = ok(await ownerPost(d, 'scene', { project: 'film', action: 'split', scene: leaf.id, at_s: Math.round(leaf.duration_s * 12) / 24 })).id;
  const t = (await request(`${d.api}/api/tokens`, { method: 'POST', body: { lane: 'after-split', project: 'film', scene: `sc${e}-2` }, headers: bearer(d.leadToken) })).json.token;
  const b = ok(await tool(d, t, 'brief', { project: 'film' }));
  assert.ok(b.branches.some((x) => x.id === v && x.scene === leaf.id), JSON.stringify(b.branches.map((x) => [x.id, x.scene])));
  await request(`${d.api}/api/tokens/revoke`, { method: 'POST', body: { lane: 'after-split' }, headers: bearer(d.leadToken) });
});

test('a lane given a scene or a thread reads the whole film, writes only there, is briefed on it, and shows in who works where', async () => {
  const all = (n) => [n, ...n.children.flatMap(all)];
  const film = ok(await story()).film;
  const outer = sid('preview');
  const inside = sid('wind');
  const away = film.children.find((x) => x.id !== outer && !all(x).some((y) => y.id === outer)).id;
  const note = ok(await ownerPost(d, 'precedent', { project: 'film', kind: 'note', text: 'keep the wind low', scene: outer })).ref;
  const th = ok(await ownerPost(d, 'thread', { project: 'film', action: 'add', name: 'Weather', spans: [{ scene: away }] })).ref;
  const tnote = ok(await ownerPost(d, 'precedent', { project: 'film', kind: 'note', text: 'grey skies', thread: th })).ref;
  const minted = await request(`${d.api}/api/tokens`, { method: 'POST', body: { lane: 'scoped', project: 'film', scene: 'preview' }, headers: bearer(d.leadToken) });
  assert.equal(minted.status, 201, minted.text);
  assert.deepEqual(minted.json.work, { project: 'film', scene: outer });
  const t = minted.json.token;
  // Writes outside are refused; inside they land.
  const outside = await tool(d, t, 'propose', { project: 'film', branches: [{ scene: away, label: 'x', rationale: 'x', ranges: [range(ids['clip30.mp4'], 0, 1)] }] });
  assert.deepEqual([outside.status, outside.json.problems[0].field], [403, 'branches[0].scene']);
  assert.match(outside.json.line, new RegExp(`${away} is outside your work: you write on ${outer} and the scenes inside it`));
  const unnamed = await tool(d, t, 'propose', { project: 'film', decisions: [{ choice: 'scoped.q', question: 'Which?', options: [{ id: 'A', label: 'a' }, { id: 'B', label: 'b' }] }] });
  assert.match(unnamed.json.line, /add scene: your work is/);
  const fresh = await tool(d, t, 'propose', { project: 'film', branches: [{ scene: 'A brand new scene', label: 'x', rationale: 'x', ranges: [range(ids['clip30.mp4'], 0, 1)] }] });
  assert.match(fresh.json.line, /name one of them, not a new scene/);
  const merge = await tool(d, t, 'propose', { project: 'film', scenes: [{ action: 'merge', scenes: [outer, away], reason: 'x' }] });
  assert.deepEqual([merge.status, merge.json.problems[0].field], [403, 'scenes[0].scenes[1]']);
  ok(await tool(d, t, 'propose', { project: 'film', branches: [{ scene: inside, label: 'gust', rationale: 'x', ranges: [range(ids['clip30.mp4'], 0, 1)] }] }));
  // Briefed on its work: the notes of its scene and the scenes around it, pushed.
  const b = ok(await tool(d, t, 'brief', { project: 'film' }));
  assert.deepEqual([b.scene, b.work.scene, b.work.scenes.includes(inside)], [outer, outer, true]);
  assert.ok(b.standing.some((p) => p.id === note) && !b.standing.some((p) => p.id === tnote), JSON.stringify(b.standing.map((p) => p.id)));
  // A lane on the thread gets the thread's notes, and writes on the scenes it spans.
  const tt = (await request(`${d.api}/api/tokens`, { method: 'POST', body: { lane: 'weather', project: 'film', thread: th }, headers: bearer(d.leadToken) })).json.token;
  assert.ok(ok(await tool(d, tt, 'brief', { project: 'film' })).standing.some((p) => p.id === tnote));
  assert.equal((await tool(d, tt, 'propose', { project: 'film', branches: [{ scene: inside, label: 'x', rationale: 'x', ranges: [range(ids['clip30.mp4'], 0, 1)] }] })).status, 403);
  // Who works where.
  const v = ok(await story());
  assert.deepEqual(v.working.map((w) => [w.lane, w.scene, w.thread]), [['scoped', outer, null], ['weather', null, th]]);
  assert.deepEqual(all(v.film).find((x) => x.id === inside).working.map((w) => w.lane), ['scoped']);
  assert.deepEqual(v.threads.find((x) => x.id === th).working.map((w) => w.lane), ['weather']);
  assert.ok(v.working.every((w) => typeof w.since === 'string' && 'role' in w.by));
  // A mint with work it cannot have is refused.
  for (const [body, status] of [[{ scene: 'preview', thread: th }, 422], [{ scene: 'Nowhere' }, 404], [{ thread: 'th999999' }, 404], [{ scene: 'film' }, 422]]) {
    const r = await request(`${d.api}/api/tokens`, { method: 'POST', body: { lane: 'nope', project: 'film', ...body }, headers: bearer(d.leadToken) });
    assert.equal(r.status, status, JSON.stringify(body));
  }
  assert.equal((await request(`${d.api}/api/tokens`, { method: 'POST', body: { lane: 'nope', scene: 'preview' }, headers: bearer(d.leadToken) })).status, 422);
});

test('the owner reads the Final Cut projects and the likely sections, and a scene laid out as ranges; an agent the same through the door, without names', async () => {
  const film = ok(await boardGet(d, '/api/board/film?project=film'));
  assert.deepEqual(film.projects.map((x) => x.sequence).sort(), [SEQ, OTHER].sort());
  assert.ok(film.projects.every((x) => x.name === null && x.duration_s > 0), 'a read that kept no names gives none');
  assert.deepEqual([film.chosen, film.suggested.op.op], [[], 'film'], 'suggested, never applied');
  const theirs = ok(await request(`${d.api}/api/read?uri=${encodeURIComponent('cut0://film/film')}`, { headers: bearer(sound) }));
  assert.deepEqual(theirs.projects.map((x) => x.sequence), film.projects.map((x) => x.sequence));
  assert.ok(theirs.projects.every((x) => (x.name ?? null) === null), 'no names the read did not keep');
  const all = (n) => [n, ...n.children.flatMap(all)];
  const one = all(ok(await story()).film).find((x) => x.plays.from === 'cut' && x.children.length === 0);
  const laid = ok(await boardGet(d, `/api/board/scene?project=film&scene=${one.id}`));
  assert.deepEqual([laid.scene, laid.duration_s, laid.ranges.at(-1).scene_out_s], [one.id, one.duration_s, one.duration_s]);
  const door = ok(await request(`${d.api}/api/read?uri=${encodeURIComponent(`cut0://scene/film/${one.id}`)}`, { headers: bearer(sound) }));
  assert.deepEqual(door.ranges.length, laid.ranges.length);
  assert.equal((await boardGet(d, '/api/board/scene?project=film&scene=nowhere')).status, 404);
});

test('versions carry direction right away while why waits until picked or revealed', async () => {
  const [d1] = (await propose(cut, { branches: [{ scene: 'Direction Scene', label: 'fast', direction: 'Cut straight into action', why: 'SECRET-WHY-FAST', ranges: [range(ids['clip30.mp4'], 0, 1)] }] })).branches;
  const [d2] = (await propose(sound, { branches: [{ scene: 'Direction Scene', label: 'slow', direction: 'Let the breath hold', rationale: 'SECRET-WHY-SLOW', ranges: [range(ids['clip30.mp4'], 1, 2)] }] })).branches;
  const choiceId = vs('direction-scene');
  // Before reveal: owner sees direction immediately, why is null and hidden in reasons.
  const beforeOwner = choiceOf(ok(await story()), choiceId);
  assert.deepEqual(beforeOwner.options.map((o) => [o.id, o.direction, o.why]), [[d1, 'Cut straight into action', null], [d2, 'Let the breath hold', null]]);
  assert.ok(!JSON.stringify(beforeOwner).includes('SECRET-WHY-FAST') && !JSON.stringify(beforeOwner).includes('SECRET-WHY-SLOW'));
  // Maker sees own why; other lane sees null and HIDDEN on cut0://branch.
  // The part is asked by its own address: by now the film has more parts than one answer holds.
  const asCut = choiceOf(ok(await tool(d, cut, 'read', { uri: `cut0://story/film/${sid('direction-scene')}` })), choiceId);
  assert.deepEqual(asCut.options.map((o) => [o.direction, o.why]), [['Cut straight into action', 'SECRET-WHY-FAST'], ['Let the breath hold', null]]);
  const otherBr = ok(await tool(d, cut, 'read', { uri: `cut0://branch/${d2}` })).branch;
  assert.deepEqual([otherBr.direction, otherBr.rationale, otherBr.why], ['Let the breath hold', HIDDEN, HIDDEN]);
  // After reveal: owner sees why on option and in reasons.
  ok(await ownerPost(d, 'reveal', { project: 'film', choice: choiceId }));
  const afterOwner = choiceOf(ok(await story()), choiceId);
  assert.deepEqual(afterOwner.options.map((o) => [o.direction, o.why, o.reasons.why, o.reasons.rationale]), [
    ['Cut straight into action', 'SECRET-WHY-FAST', 'SECRET-WHY-FAST', 'SECRET-WHY-FAST'],
    ['Let the breath hold', 'SECRET-WHY-SLOW', 'SECRET-WHY-SLOW', 'SECRET-WHY-SLOW'],
  ]);
});

test('scene.role claims through the door respect scene write scope and owner precedence', async () => {
  const s = ok(await story());
  const first = s.film.children[0];
  const second = s.film.children[1];
  const scoped = ok(await request(`${d.api}/api/tokens`, {
    method: 'POST', body: { lane: 'lane-role-scope', project: 'film', scene: first.id, role: 'story', title: 'First scene' }, headers: bearer(d.leadToken),
  })).token;
  // Allowed on its own scene (by id and by key).
  const okClaim = await tool(d, scoped, 'propose', { project: 'film', claims: [{ subject: { scene: first.key }, predicate: 'scene.role', value: 'opening hook' }] });
  assert.equal(okClaim.status, 201, okClaim.text);
  // Refused 403 on another scene (by URI, by id, and by key).
  for (const subject of [`cut0://scene/film/${second.id}`, `cut0://scene/film/${second.key}`, { scene: second.key }]) {
    const blocked = await tool(d, scoped, 'propose', { project: 'film', claims: [{ subject, predicate: 'scene.role', value: 'turn' }] });
    assert.equal(blocked.status, 403, `${JSON.stringify(subject)}: ${blocked.text}`);
  }
  // Verify story exposes the role with lane identity, then owner overrides it via scene op.
  const got1 = ok(await story()).film.children.find((x) => x.id === first.id);
  assert.equal(got1.role.text, 'opening hook');
  assert.equal(got1.role.by.lane, 'lane-role-scope');
  ok(await ownerPost(d, 'scene', { project: 'film', action: 'role', scene: first.id, role: 'cold open' }));
  const got2 = ok(await story()).film.children.find((x) => x.id === first.id);
  assert.equal(got2.role.text, 'cold open');
  assert.deepEqual(got2.role.by, { owner: true });
});

test('Class P scene.line and scene.role claims stay hidden from cut0://claim and find when share.speech is on and share.private is off', async () => {
  d.store.createProject(DAEMON, { id: 'priv-claims', title: 'Private Claims' });
  ok(await ownerPost(d, 'scene', { project: 'priv-claims', action: 'add', name: 'Quiet Room' }));
  const scId = d.store.sceneFor('priv-claims', 'quiet-room').id;
  const subj = `cut0://scene/priv-claims/${scId}`;
  const reader = await mint(d, 'lane-priv-read', ['read', 'propose']);
  const capped = d.store.mintToken(DAEMON, { lane: 'lane-priv-cap', scopes: ['read'], classes: ['D'] }).token;
  const [cLineP, cRoleP, cSceneP, cSceneD, cSpeechP] = ok(await tool(d, reader, 'propose', {
    project: 'priv-claims',
    claims: [
      { subject: subj, predicate: 'scene.line', value: 'SECRET_SCENE_LINE_ALPHA', class: 'P' },
      { subject: subj, predicate: 'scene.role', value: 'SECRET_SCENE_ROLE_BETA', class: 'P' },
      { subject: subj, predicate: 'beat.mood', value: 'SECRET_SCENE_MOOD_GAMMA', class: 'P' },
      { subject: subj, predicate: 'beat.note', value: 'PUBLIC_SCENE_NOTE', class: 'D' },
      { subject: 'project', predicate: 'speech.summary', value: 'SPEECH_SUMMARY_DELTA', class: 'P' },
    ],
  })).ids;
  ok(await ownerPost(d, 'verdict', { target: cLineP, verdict: 'edit', value: 'OWNER_EDITED_LINE_OMEGA' }));
  ok(await ownerPost(d, 'verdict', { target: cRoleP, verdict: 'edit', value: 'OWNER_EDITED_ROLE_SIGMA' }));
  // Turn share.speech ON while keeping share.private OFF.
  ok(await ownerPost(d, 'setting', { project: 'priv-claims', name: 'share.speech', value: true }));
  assert.equal((await tool(d, reader, 'read', { uri: `cut0://claim/${cLineP}` })).status, 404);
  assert.equal((await tool(d, reader, 'read', { uri: `cut0://claim/${cRoleP}` })).status, 404);
  assert.equal((await tool(d, reader, 'read', { uri: `cut0://claim/${cSceneP}` })).status, 404);
  // share.speech opens what is said in the footage alone: a private claim about it is a private record.
  assert.equal((await tool(d, reader, 'read', { uri: `cut0://claim/${cSpeechP}` })).status, 404);
  const dRead = ok(await tool(d, reader, 'read', { uri: `cut0://claim/${cSceneD}` }));
  assert.deepEqual(dRead.current['scene.line'], { claim: cLineP, ...PRIVATE_LINE });
  assert.deepEqual(dRead.current['scene.role'], { claim: cRoleP, ...PRIVATE_LINE });
  assert.deepEqual(dRead.current['beat.mood'], { claim: cSceneP, ...PRIVATE_LINE });
  for (const leak of ['SECRET_SCENE_LINE_ALPHA', 'OWNER_EDITED_LINE_OMEGA', 'SECRET_SCENE_ROLE_BETA', 'OWNER_EDITED_ROLE_SIGMA', 'SECRET_SCENE_MOOD_GAMMA']) {
    assert.ok(!JSON.stringify(dRead).includes(leak), `dRead leaked ${leak}`);
  }
  for (const term of ['SECRET_SCENE_LINE_ALPHA', 'SECRET_SCENE_ROLE_BETA', 'SECRET_SCENE_MOOD_GAMMA']) {
    const foundText = ok(await tool(d, reader, 'find', { project: 'priv-claims', text: term }));
    assert.equal(both(foundText).length, 0, `find(text=${term}) leaked`);
  }
  const foundType = ok(await tool(d, reader, 'find', { project: 'priv-claims', type: 'claim' }));
  const foundIds = foundType.items.map((x) => x.id);
  assert.ok(!foundIds.includes(cLineP) && !foundIds.includes(cRoleP) && !foundIds.includes(cSceneP), `find(type=claim) leaked: ${foundIds}`);
  assert.ok(foundIds.includes(cSceneD) && !foundIds.includes(cSpeechP));
  // Turn share.private ON: uncapped reader sees them, class-D-capped token still does not.
  ok(await ownerPost(d, 'setting', { project: 'priv-claims', name: 'share.private', value: true }));
  const openLine = ok(await tool(d, reader, 'read', { uri: `cut0://claim/${cLineP}` }));
  assert.equal(openLine.claim.owner_value, 'OWNER_EDITED_LINE_OMEGA');
  const openD = ok(await tool(d, reader, 'read', { uri: `cut0://claim/${cSceneD}` }));
  assert.equal(openD.current['scene.line'].value, 'OWNER_EDITED_LINE_OMEGA');
  assert.ok(both(ok(await tool(d, reader, 'find', { project: 'priv-claims', text: 'SECRET_SCENE_LINE_ALPHA' }))).some((x) => x.id === cLineP));
  assert.ok(ok(await tool(d, reader, 'find', { project: 'priv-claims', type: 'claim' })).items.some((x) => x.id === cRoleP));
  // Class-D-capped token sees none of the Class P claims even when both share flags are ON.
  assert.equal((await tool(d, capped, 'read', { uri: `cut0://claim/${cLineP}` })).status, 404);
  assert.equal((await tool(d, capped, 'read', { uri: `cut0://claim/${cRoleP}` })).status, 404);
  assert.equal((await tool(d, capped, 'read', { uri: `cut0://claim/${cSpeechP}` })).status, 404);
  const capD = ok(await tool(d, capped, 'read', { uri: `cut0://claim/${cSceneD}` }));
  assert.deepEqual(capD.current['scene.line'], { claim: cLineP, ...PRIVATE_LINE });
  assert.deepEqual(capD.current['scene.role'], { claim: cRoleP, ...PRIVATE_LINE });
  assert.equal(both(ok(await tool(d, capped, 'find', { project: 'priv-claims', text: 'SECRET_SCENE_LINE_ALPHA' }))).length, 0);
  assert.deepEqual(ok(await tool(d, capped, 'find', { project: 'priv-claims', type: 'claim' })).items.map((x) => x.id), [cSceneD]);
});

test('owner verdict on a Class P or Class N claim inherits class and is withheld in board_inbox and lane_resume unless shared and permitted', async () => {
  d.store.createProject(DAEMON, { id: 'priv-verdict', title: 'Private Verdict' });
  ok(await ownerPost(d, 'scene', { project: 'priv-verdict', action: 'add', name: 'Verdict Scene' }));
  const scId = d.store.sceneFor('priv-verdict', 'verdict-scene').id;
  const subj = `cut0://scene/priv-verdict/${scId}`;
  const author = await mint(d, 'lane-v-author', ['read', 'propose']);
  const [cLineP, cRoleP, cSpeechP, cClassN, cClassD] = ok(await tool(d, author, 'propose', {
    project: 'priv-verdict',
    claims: [
      { subject: subj, predicate: 'scene.line', value: 'DRAFT_LINE_P', class: 'P' },
      { subject: subj, predicate: 'scene.role', value: 'DRAFT_ROLE_P', class: 'P' },
      { subject: 'project', predicate: 'speech.note', value: 'DRAFT_SPEECH_P', class: 'P' },
      { subject: 'project', predicate: 'private.note', value: 'DRAFT_CLASS_N', class: 'N' },
      { subject: 'project', predicate: 'mood', value: 'warm', class: 'D' },
    ],
  })).ids;
  ok(await ownerPost(d, 'verdict', { target: cLineP, verdict: 'edit', value: 'OWNER_PRIVATE_LINE_EDIT', note: 'OWNER_PRIVATE_LINE_NOTE' }));
  ok(await ownerPost(d, 'verdict', { target: cRoleP, verdict: 'edit', value: 'OWNER_PRIVATE_ROLE_EDIT', note: 'OWNER_PRIVATE_ROLE_NOTE' }));
  ok(await ownerPost(d, 'verdict', { target: cSpeechP, verdict: 'edit', value: 'OWNER_SPEECH_EDIT', note: 'OWNER_SPEECH_NOTE' }));
  ok(await ownerPost(d, 'verdict', { target: cClassN, verdict: 'edit', value: 'OWNER_CLASS_N_EDIT', note: 'OWNER_CLASS_N_NOTE' }));
  ok(await ownerPost(d, 'verdict', { target: cClassD, verdict: 'edit', value: 'calm', note: 'PUBLIC_NOTE' }));
  const classOfVerdict = (ref) => d.store.db.prepare("SELECT class FROM events WHERE kind = 'verdict' AND ref = ? ORDER BY id DESC LIMIT 1").get(ref)?.class;
  assert.equal(classOfVerdict(cLineP), 'P');
  assert.equal(classOfVerdict(cRoleP), 'P');
  assert.equal(classOfVerdict(cSpeechP), 'P');
  assert.equal(classOfVerdict(cClassN), 'N');
  assert.equal(classOfVerdict(cClassD), 'D');
  const checkBoth = async (tok, fn) => {
    const inbox = ok(await tool(d, tok, 'board_inbox', { after: 0 }));
    const resume = ok(await tool(d, tok, 'lane_resume', {}));
    fn('board_inbox', inbox.items, JSON.stringify(inbox));
    fn('lane_resume', resume.inbox.items, JSON.stringify(resume));
  };
  // Both share.private and share.speech are OFF.
  await checkBoth(author, (where, items, raw) => {
    for (const secret of ['OWNER_PRIVATE_LINE_EDIT', 'OWNER_PRIVATE_LINE_NOTE', 'OWNER_PRIVATE_ROLE_EDIT', 'OWNER_PRIVATE_ROLE_NOTE', 'OWNER_SPEECH_EDIT', 'OWNER_SPEECH_NOTE', 'OWNER_CLASS_N_EDIT', 'OWNER_CLASS_N_NOTE']) {
      assert.ok(!raw.includes(secret), `${where} leaked ${secret} with both flags off`);
    }
    const lineItem = items.find((i) => i.claim === cLineP);
    assert.ok(lineItem && lineItem.type === 'verdict' && lineItem.verdict === 'edit' && lineItem.predicate === 'scene.line' && lineItem.subject === subj && lineItem.target === cLineP && lineItem.author === 'owner');
    assert.equal(lineItem.withheld, PRIVATE_LINE.withheld);
    assert.equal('value' in lineItem, false);
    assert.equal('note' in lineItem, false);
    const roleItem = items.find((i) => i.claim === cRoleP);
    assert.equal(roleItem.withheld, PRIVATE_LINE.withheld);
    assert.equal('value' in roleItem, false);
    assert.equal('note' in roleItem, false);
    const speechItem = items.find((i) => i.claim === cSpeechP);
    assert.equal(speechItem.withheld, PRIVATE_LINE.withheld);
    assert.equal('value' in speechItem, false);
    const nItem = items.find((i) => i.claim === cClassN);
    assert.equal(nItem.withheld, 'class N');
    assert.equal('value' in nItem, false);
    const dItem = items.find((i) => i.claim === cClassD);
    assert.equal(dItem.value, 'calm');
    assert.equal(dItem.note, 'PUBLIC_NOTE');
  });
  // Turn share.speech ON, keep share.private OFF: every private claim's verdict stays withheld!
  ok(await ownerPost(d, 'setting', { project: 'priv-verdict', name: 'share.speech', value: true }));
  await checkBoth(author, (where, items, raw) => {
    for (const secret of ['OWNER_PRIVATE_LINE_EDIT', 'OWNER_PRIVATE_LINE_NOTE', 'OWNER_PRIVATE_ROLE_EDIT', 'OWNER_PRIVATE_ROLE_NOTE', 'OWNER_SPEECH_EDIT', 'OWNER_SPEECH_NOTE', 'OWNER_CLASS_N_EDIT', 'OWNER_CLASS_N_NOTE']) {
      assert.ok(!raw.includes(secret), `${where} leaked ${secret} with share.private off`);
    }
    assert.equal(items.find((i) => i.claim === cLineP).withheld, PRIVATE_LINE.withheld);
    assert.equal(items.find((i) => i.claim === cRoleP).withheld, PRIVATE_LINE.withheld);
    assert.equal(items.find((i) => i.claim === cSpeechP).withheld, PRIVATE_LINE.withheld);
    assert.equal(items.find((i) => i.claim === cClassN).withheld, 'class N');
  });
  // Turn share.private ON: uncapped author sees scene.line and scene.role edits, capped token still does not.
  ok(await ownerPost(d, 'setting', { project: 'priv-verdict', name: 'share.private', value: true }));
  await checkBoth(author, (where, items) => {
    assert.equal(items.find((i) => i.claim === cLineP).value, 'OWNER_PRIVATE_LINE_EDIT');
    assert.equal(items.find((i) => i.claim === cLineP).note, 'OWNER_PRIVATE_LINE_NOTE');
    assert.equal(items.find((i) => i.claim === cRoleP).value, 'OWNER_PRIVATE_ROLE_EDIT');
    assert.equal(items.find((i) => i.claim === cRoleP).note, 'OWNER_PRIVATE_ROLE_NOTE');
    assert.equal(items.find((i) => i.claim === cClassN).withheld, 'class N');
  });
  const cappedAuthor = d.store.mintToken(DAEMON, { lane: 'lane-v-author', scopes: ['read'], classes: ['D'] }).token;
  await checkBoth(cappedAuthor, (where, items, raw) => {
    for (const secret of ['OWNER_PRIVATE_LINE_EDIT', 'OWNER_PRIVATE_LINE_NOTE', 'OWNER_PRIVATE_ROLE_EDIT', 'OWNER_PRIVATE_ROLE_NOTE', 'OWNER_SPEECH_EDIT', 'OWNER_SPEECH_NOTE', 'OWNER_CLASS_N_EDIT', 'OWNER_CLASS_N_NOTE']) {
      assert.ok(!raw.includes(secret), `capped ${where} leaked ${secret}`);
    }
    assert.equal(items.find((i) => i.claim === cLineP).withheld, PRIVATE_LINE.withheld);
    assert.equal(items.find((i) => i.claim === cRoleP).withheld, PRIVATE_LINE.withheld);
    assert.equal(items.find((i) => i.claim === cSpeechP).withheld, PRIVATE_LINE.withheld);
    assert.equal(items.find((i) => i.claim === cClassN).withheld, 'class N');
    assert.equal(items.find((i) => i.claim === cClassD).value, 'calm');
  });
});

test('once a passkey is enrolled, a pick is signed with it; the session alone is refused', async () => {
  const auth = softAuthenticator();
  const post = (p, body) => request(`http://127.0.0.1:${d.port}${p}`, { method: 'POST', body, headers: board(d) });
  const begin = ok(await post('/api/owner/passkey/begin', {}));
  ok(await post('/api/owner/passkey/finish', { response: auth.register({ challenge: begin.publicKey.challenge, origin: d.origin }) }));
  await propose(cut, { branches: [{ scene: 'Titles', label: 'white', rationale: 'x', ranges: [range(ids['clip30.mp4'], 0, 1)] }] });
  const [b] = (await propose(sound, { branches: [{ scene: 'Titles', label: 'black', rationale: 'x', ranges: [range(ids['clip30.mp4'], 1, 2)] }] })).branches;
  const op = { op: 'story_pick', project: 'film', choice: vs('titles'), option: b };
  const bare = await ownerPost(d, 'story_pick', op);
  assert.deepEqual([bare.status, bare.json.problems[0].code], [401, 'passkey-required']);
  assert.equal(choiceOf(ok(await story()), vs('titles')).status, 'open', 'nothing written');
  const signed = ok(await post('/api/owner/begin', { ops: [op] }));
  const assertion = auth.assert({ challenge: signed.publicKey.challenge, origin: d.origin, userHandle: begin.publicKey.user.id });
  const done = await post('/api/owner/finish', { challenge: signed.challenge, events: signed.events, assertion });
  assert.equal(done.status, 201, done.text);
  const titles = choiceOf(ok(await story()), vs('titles'));
  assert.deepEqual([titles.status, titles.options.map((o) => o.status)], ['picked', ['not picked', 'picked']]);
  const ev = d.store.db.prepare("SELECT payload FROM events WHERE kind = 'precedent' AND ref = ?").get(titles.ruling);
  assert.equal(JSON.parse(ev.payload).owner.proof.type, 'passkey');
  // A look at the reasons first needs the session alone, never forced to wait for the passkey.
  const [k1] = (await propose(cut, { branches: [{ scene: 'Kicker', label: 'k1', rationale: 'WHY-K1', ranges: [range(ids['clip30.mp4'], 0, 1)] }] })).branches;
  await propose(sound, { branches: [{ scene: 'Kicker', label: 'k2', rationale: 'WHY-K2', ranges: [range(ids['clip30.mp4'], 1, 2)] }] });
  const look = ok(await post('/api/owner/begin', { ops: [{ op: 'reveal', project: 'film', choice: vs('kicker') }] }));
  assert.equal(look.sign, 'session');
  const seen = await post('/api/owner/finish', { challenge: look.challenge, events: look.events });
  assert.equal(seen.status, 201, seen.text);
  assert.equal(choiceOf(ok(await story()), vs('kicker')).options[0].reasons.rationale, 'WHY-K1');
  const mixed = ok(await post('/api/owner/begin', { ops: [{ op: 'reveal', project: 'film', choice: vs('kicker') }, { op: 'story_pick', project: 'film', choice: vs('kicker'), option: k1 }] }));
  assert.equal(mixed.sign, 'passkey', 'a pick with it is signed');
  assert.equal((await post('/api/owner/finish', { challenge: mixed.challenge, events: mixed.events })).status, 401);

  // film with parts works through HTTP, MCP (film_parts), previews, and passkey-signed multi-event finish!
  d.store.createProject(DAEMON, { id: 'parts-demo', title: 'Parts Demo' });
  const c30 = ids['clip30.mp4'];
  const fcpEnv = extractorActor(EXTRACTOR, TOOL, `${TOOL} test`);
  const fcpDoc = {
    library: { libraryID: 'LIB-P' },
    assets: [{ uid: 'U-C', startR: '0s', durationR: '4s', uttype: 'public.mpeg-4', fps: 30, video: true, audio: true, ref: 'clip30.mp4' }],
    projects: [
      { id: 'PP-1A', name: 'Open v1', event: '01 Open', durationR: '60/30s', duration: 60, frameDuration: '1/30s', fps: 30, frameSize: [320, 180], modDate: '2026-01-01T10:00:00Z',
        timeline: [{ kind: 'clip', id: 'p1a', lane: 0, startR: '0s', durationR: '60/30s', sourceStartR: '0s', assetUIDs: ['U-C'], tc: '00:00:00:00' }], markers: [] },
      { id: 'PP-1B', name: 'Open v2', event: '01 Open', durationR: '90/30s', duration: 90, frameDuration: '1/30s', fps: 30, frameSize: [320, 180], modDate: '2026-01-02T10:00:00Z',
        timeline: [{ kind: 'clip', id: 'p1b', lane: 0, startR: '0s', durationR: '90/30s', sourceStartR: '30/30s', assetUIDs: ['U-C'], tc: '00:00:00:00' }], markers: [] },
    ],
  };
  const { assets: fcpAssets, items: fcpItems } = recordsOf(fcpDoc, { files: { 'U-C': { content_id: c30 } } });
  const fcpRun = d.store.startRun(fcpEnv, 'parts-demo', { params: { library: 'LIB-P', digest: 'dp1' } });
  for (const a of fcpAssets) d.store.recordAsset(fcpEnv, 'parts-demo', { id: a.id, path: a.path, reference: true, type: a.type, probe: a.probe });
  d.store.observe(fcpRun, fcpItems);
  const [P1A, P1B] = ['PP-1A', 'PP-1B'].map(sequenceAssetId);
  // Agent calls film_parts tool on parts-demo (201 Created) before owner chooses.
  const fp = await tool(d, cut, 'film_parts', {
    project: 'parts-demo',
    parts: [{ name: 'Opening', role: 'hook', current: P1B, versions: [{ sequence: P1A, label: 'Cut A', direction: 'Short two second opener', why: 'Snappier.' }, { sequence: P1B, label: 'Cut B', direction: 'Hold three seconds on motion', why: 'Lets beat breathe.' }] }],
  });
  assert.equal(fp.status, 201, fp.text);
  assert.equal(fp.json.scenes.length, 1);
  assert.equal(fp.json.branches.length, 2);
  // Preview and compare grid render to ready for Final Cut sequence versions!
  const ps1 = ok(await boardGet(d, '/api/board/story?project=parts-demo'));
  const pv = ps1.film.children[0].choices.find((c) => c.kind === 'versions');
  assert.equal(pv.options.length, 2);
  assert.deepEqual(pv.options.map((o) => [o.sequence, o.current, o.direction]), [[P1A, false, 'Short two second opener'], [P1B, true, 'Hold three seconds on motion']]);
  const rGrid = await request(`http://127.0.0.1:${d.port}/api/board/preview`, { method: 'POST', body: pv.compare.request, headers: board(d) });
  assert.ok([200, 201, 202].includes(rGrid.status), rGrid.text);
  // Now owner supersedes with passkey-signed multi-event `film` `parts` op!
  const fpBegin = ok(await post('/api/owner/begin', { ops: [{ op: 'film', project: 'parts-demo', parts: [{ name: 'Opening', role: 'cold open', current: P1B, versions: [{ sequence: P1A, label: 'v1', direction: 'Tight intro' }, { sequence: P1B, label: 'v2', direction: 'Full intro' }] }] }] }));
  assert.equal(fpBegin.sign, 'passkey');
  assert.equal(fpBegin.events.length, 3, '1 scene + 2 branches in one signed batch');
  assert.equal((await post('/api/owner/finish', { challenge: fpBegin.challenge, events: fpBegin.events })).status, 401, 'passkey required');
  const fpBegin2 = ok(await post('/api/owner/begin', { ops: [{ op: 'film', project: 'parts-demo', parts: [{ name: 'Opening', role: 'cold open', current: P1B, versions: [{ sequence: P1A, label: 'v1', direction: 'Tight intro' }, { sequence: P1B, label: 'v2', direction: 'Full intro' }] }] }] }));
  const fpAssert = auth.assert({ challenge: fpBegin2.publicKey.challenge, origin: d.origin, userHandle: begin.publicKey.user.id });
  const fpDone = await post('/api/owner/finish', { challenge: fpBegin2.challenge, events: fpBegin2.events, assertion: fpAssert });
  assert.equal(fpDone.status, 201, fpDone.text);
  assert.equal(fpDone.json.events.length, 3);
  // Agent film_parts is now refused 409 because owner chose the film!
  const fpBlocked = await tool(d, cut, 'film_parts', { project: 'parts-demo', replace: true, parts: [{ name: 'Overwrite', current: P1A }] });
  assert.equal(fpBlocked.status, 409, fpBlocked.text);

  // Even without an owner scene op, once the owner touches an agent-grouped scene (story_pick, note, verdict, thread),
  // another agent calling film_parts with replace: true is refused over HTTP and MCP!
  const META = { 'io.modelcontextprotocol/protocolVersion': '2026-07-28', 'io.modelcontextprotocol/clientCapabilities': {}, 'io.modelcontextprotocol/clientInfo': { name: 'test-client', version: '1.0' } };
  const mcpCall = (token, args) => request(`${d.api}/mcp`, {
    method: 'POST', body: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'film_parts', arguments: args, _meta: META } },
    headers: { ...bearer(token), accept: 'application/json, text/event-stream', 'mcp-protocol-version': '2026-07-28', 'mcp-method': 'tools/call', 'mcp-name': 'film_parts' },
  });
  const signOp = async (op) => {
    const b = ok(await post('/api/owner/begin', { ops: [op] }));
    const a = auth.assert({ challenge: b.publicKey.challenge, origin: d.origin, userHandle: begin.publicKey.user.id });
    const f = await post('/api/owner/finish', { challenge: b.challenge, events: b.events, assertion: a });
    assert.equal(f.status, 201, f.text);
  };
  for (const [proj, act] of [
    ['parts-pick', (fpJson) => signOp({ op: 'story_pick', project: 'parts-pick', choice: `versions:${fpJson.scenes[0].id}`, option: fpJson.branches[0].id })],
    ['parts-note', (fpJson) => signOp({ op: 'precedent', project: 'parts-note', kind: 'note', scene: fpJson.scenes[0].id, text: 'Keep this cut.' })],
    ['parts-verdict', (fpJson) => signOp({ op: 'verdict', target: fpJson.claims[0].id, verdict: 'accept' })],
    ['parts-thread', (fpJson) => signOp({ op: 'thread', project: 'parts-thread', action: 'add', name: 'Arc', spans: [{ scene: fpJson.scenes[0].id }] })],
  ]) {
    d.store.createProject(DAEMON, { id: proj, title: proj });
    const rRun = d.store.startRun(fcpEnv, proj, { params: { library: `LIB-${proj}`, digest: `d-${proj}` } });
    for (const a of fcpAssets) d.store.recordAsset(fcpEnv, proj, { id: a.id, path: a.path, reference: true, type: a.type, probe: a.probe });
    d.store.observe(rRun, fcpItems);
    const grouped = await tool(d, cut, 'film_parts', { project: proj, parts: [{ name: 'Opening', role: 'hook', current: P1B, versions: [P1A, P1B] }] });
    assert.equal(grouped.status, 201, grouped.text);
    await act(grouped.json);
    const httpTry = await tool(d, sound, 'film_parts', { project: proj, replace: true, parts: [{ name: 'Hijack', current: P1A }] });
    assert.equal(httpTry.status, 409, `${proj} HTTP: ${httpTry.text}`);
    const mcpTry = await mcpCall(sound, { project: proj, replace: true, parts: [{ name: 'Hijack', current: P1A }] });
    assert.equal(mcpTry.json?.result?.isError, true, `${proj} MCP: ${mcpTry.text}`);
    const checkStory = ok(await boardGet(d, `/api/board/story?project=${proj}`));
    assert.deepEqual(checkStory.film.children.map((c) => c.id), [grouped.json.scenes[0].id], `${proj}: owner-touched scene preserved`);
  }

  // Audit confirms every passkey-signed event (including multi-event film parts) verifies cleanly!
  assert.deepEqual(auditPasskeys(d.store.db).problems, [], 'all passkey-signed events including film parts pass audit');
});
