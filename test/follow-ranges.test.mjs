// A version plays what its file gives now, in every read, and what the owner said about it stays with
// the shots he said it of. Through the doors an agent and the owner use, for a version followed from
// a work folder whose file is saved again, and for a version of a Final Cut project that is changed
// by hand and read again. Every film, clip, version and word here is made up.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { isDeepStrictEqual } from 'node:util';
import fs from 'node:fs';
import path from 'node:path';
import { startTestDaemon, boardGet, ownerPost, mint, tool, tmpDir, request, bearer, waitFor } from './helpers.mjs';
import { DAEMON, OWNER, extractorActor } from '../src/store.mjs';
import { readTime } from '../src/records.mjs';
import { EXTRACTOR, TOOL, recordsOf, priorFcpSequences, sequenceAssetId } from '../src/fcp/connector.mjs';

const P = 'harbour';
const clip = (k) => `a00000000000099${k}`.padEnd(17, '0').slice(0, 17);
// Clips of 20 s. The lamp and the rope are in no version but the ones a test puts them in.
const C = { boat: clip('10'), gull: clip('20'), net: clip('30'), lamp: clip('40'), rope: clip('50') };
const S = {};
const secs = (t) => readTime(t).toNumber();
let d;
let maker;
let work;

const ok = (r, status = [200, 201]) => { assert.ok([].concat(status).includes(r.status), `${r.status} ${r.text}`); return r.json; };
const owned = async (what, body) => ok(await ownerPost(d, what, { project: P, ...body }), 201);
const refused = async (what, body) => { const r = await ownerPost(d, what, { project: P, ...body }); assert.ok(r.status >= 400, `${r.status} ${r.text}`); return r; };
const read = async (uri) => ok(await request(`${d.api}/api/read?uri=${encodeURIComponent(uri)}`, { headers: bearer(maker) }));
const board = async (p) => ok(await boardGet(d, p));
const call = async (name, args) => ok(await tool(d, maker, name, { project: P, ...args }));

// A followed folder: a file <part>-<version>.json is a version of that part.
const look = async () => { d.workFolders.tick(); await d.workFolders.idle(); d.workFolders.tick(); };
const filed = (n, rec, name, from, to, extra = {}) => ({ num: String(n), rec: [rec, rec + Math.round((to - from) * 25)], media: `${name}.mov`, in: from, out: to, what: `${name} what`, why: `${name} why`, ...extra });
// Shots one after the other, each [clip, in, out, more?].
const cut = (...list) => { let at = 0; return list.map(([name, from, to, extra], i) => { const s = filed(i + 1, at, name, from, to, extra); at = s.rec[1]; return s; }); };
const fileOf = (name, dir = work) => path.join(dir, `${name}.json`);
const write = (name, shots, { dir = work, ...more } = {}) => { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(fileOf(name, dir), JSON.stringify({ fps: 25, ...more, shots })); };
const versionAt = (rel) => d.workFolders.status().versions.find((v) => v.file === rel) ?? null;
const save = async (name, shots, more = {}) => { write(name, shots, more); await look(); return versionAt(path.relative(work, fileOf(name, more.dir ?? work)))?.branch ?? null; };
const problems = (file) => d.workFolders.status().problems.filter((x) => x.file === file && !x.warning).map((x) => x.reason);

const ranges = (id) => d.store.getBranch(id).ranges.map((r) => [r.asset, secs(r.in), secs(r.out)]);
const events = (kind) => d.store.db.prepare('SELECT count(*) AS n FROM events WHERE kind = ?').get(kind).n;
const states = (id) => d.store.db.prepare("SELECT count(*) AS n FROM events WHERE kind = 'observation' AND json_extract(payload, '$.name') = 'work_folder.version' AND json_extract(payload, '$.value.branch') = ?").get(id).n;
const results = (id) => d.store.db.prepare('SELECT data FROM version_results WHERE branch = ? ORDER BY event').all(id).map((r) => JSON.parse(r.data));
// The record of what the version plays now, once it was measured.
const measured = (id, n = 1) => waitFor(() => { const all = results(id); return all.length >= n ? all.at(-1) : null; }, { timeoutMs: 10000 });
const story = async (id, of = P) => {
  const s = await board(`/api/board/story?project=${of}`);
  const all = (x) => [x, ...x.children.flatMap(all)];
  for (const scene of all(s.film)) for (const c of scene.choices) for (const o of c.options) if (o.branch === id) return { scene, choice: c, option: o };
  return null;
};

const OPTS = { workFolders: false, workFoldersSettleMs: 0, claudeCode: false, fcpWatch: false };
const DATA = tmpDir('follow-data');

before(async () => {
  work = path.join(tmpDir('follow-work'), 'versions');
  fs.mkdirSync(work);
  d = await startTestDaemon('follow', { ...OPTS, dataDir: path.join(DATA, 'data'), keyDir: path.join(DATA, 'keys'), claudeProjects: tmpDir('follow-claude') });
  maker = await mint(d, 'lane-maker', ['read', 'propose']);
  d.store.createProject(DAEMON, { id: P, title: 'Harbour morning' });
  d.store.createProject(DAEMON, { id: 'library', title: 'Harbour in the library' });
  const probe = extractorActor('probe', 'ffprobe', 'test');
  for (const [name, id] of Object.entries(C)) for (const p of [P, 'library']) d.store.recordAsset(probe, p, { id, path: `/made/${p}/${name}.mov`, type: 'video', probe: { duration: 20, width: 1920, height: 1080, fps: 25, rate: '25', audio: 'aac' } });
  for (const name of ['Opening', 'Market', 'Evening', 'Night', 'Dawn', 'Pier', 'Hill', 'Dock', 'Yard', 'Cove', 'Reef', 'Bay', 'Cut one', 'Cut two', 'Cut three']) {
    await owned('scene', { action: 'add', name });
    S[name] = d.store.sceneRows(P).find((r) => r.name === name).id;
  }
  await owned('work_folder', { folder: work, on: true });
});
after(async () => { await d?.stop(); });

// ---------- every read of a version ----------

test('a file saved twice: every read of its version gives the shots the file has now, the owner\'s and an agent\'s', async () => {
  // The boat is much louder than the lamp; nothing is known of the net's sound.
  for (const [name, lufs] of [['boat', -12], ['lamp', -40]]) {
    const run = d.store.startRun(extractorActor('loudness', 'ffmpeg', 'test'), P, { asset: C[name], params: {} });
    d.store.observe(run, [{ name: 'loudness.momentary', about: { asset: C[name] }, value: { t0: 0.4, step: 0.05, values: Array(390).fill(lufs), unit: 'LUFS' } }]);
  }
  const base = await save('opening-v0', cut(['boat', 10, 14]));
  const id = await save('opening-v1', cut(['boat', 0, 4], ['lamp', 1, 7], ['boat', 0.4, 3.4]));
  // Two reads that say nothing of the clips: what the owner's rule on a held shot finds, and a clip used twice.
  const rule = d.store.addPrecedent(OWNER, P, { kind: 'rule', scene: 'whole film', scope: 'rule', text: 'nothing held long' }).id;
  const held = (await owned('check', { measure: 'hold.payoff', max: 5, payoff_score: 8, precedent: rule })).ref;
  const repChk = (await owned('check', { measure: 'footage.repeat', cross_part: true, precedent: rule })).ref;
  const jumpChk = (await owned('check', { measure: 'sound.level_jump', precedent: rule })).ref;
  const plays = async () => {
    const of = (list, k = 'clip') => list.map((s) => [s[k], s.source_in_s ?? s.in_s, s.source_out_s ?? s.out_s]);
    const agent = { branch: await read(`cut0://branch/${id}`), shots: await read(`cut0://shots/${P}/${id}`), brief: await call('brief', { scene: S.Opening }), story: await read(`cut0://story/${P}/${S.Opening}`) };
    const tables = await read(`cut0://edit-table/${P}/${id}`);
    const compare = { board: await board(`/api/board/compare?project=${P}&a=${base}&b=${id}`), door: await read(`cut0://compare/${P}/${base}/${id}`) };
    const explained = { board: await board(`/api/board/explain?project=${P}&version=${id}`), door: await read(`cut0://explain/${P}/${id}`) };
    const ledger = (await read(`cut0://ledger/${P}`)).parts.find((p) => p.scene === S.Opening).versions.find((v) => v.version === id);
    const option = (await story(id)).option;
    const agentOption = agent.story.film.choices.flatMap((c) => c.options).find((o) => o.branch === id);
    const brief = agent.brief.branches.find((b) => b.id === id);
    const history = (await board(`/api/board/history?project=${P}&part=${S.Opening}`)).versions.find((v) => v.id === id);
    const clips = {
      'the version itself': ranges(id),
      'a list of versions': d.store.listBranches({ project: P }).find((b) => b.id === id).ranges.map((r) => [r.asset, secs(r.in), secs(r.out)]),
      'its shots, for the owner': of((await board(`/api/board/shots?project=${P}&version=${id}`)).shots),
      'its shots, for an agent': of(agent.shots.shots),
      'its own read, for an agent': agent.branch.branch.ranges.map((r) => [r.asset, secs(r.in), secs(r.out)]),
      'its edit table': tables.rows.map((r) => [r.asset, r.src_in, r.src_out]),
      'compared, for the owner': of(compare.board.clips_added, 'asset'),
      'compared, for an agent': of(compare.door.clips_added, 'asset'),
      'explained, for the owner': explained.board.film.arc[0].clips.map((c) => [c.asset ?? c.clip, c.source_in_s ?? c.in_s, c.source_out_s ?? c.out_s]),
      'explained, for an agent': explained.door.film.arc[0].clips.map((c) => [c.asset ?? c.clip, c.source_in_s ?? c.in_s, c.source_out_s ?? c.out_s]),
    };
    const seconds = {
      'the story, for the owner': option.duration_s,
      'the story, for an agent': agentOption.duration_s,
      'brief': brief.duration_s,
      'presence': (await read(`cut0://presence/${P}/${id}`)).version.duration_s,
      'presence, for the owner': (await board(`/api/board/presence?project=${P}&version=${id}`)).version.duration_s,
      'the ledger': ledger.duration_s,
      'a preview': (await call('preview', { recipe: 'range', of: { branch: id } })).duration_s,
      'the frame at a time': (await read(`cut0://resolve/${P}/${id}?t=0`)).duration_s,
    };
    const counts = {
      'brief, its shots': brief.ranges,
      'the ledger, its shots': ledger.use_count,
      'find': Number(/(\d+) ranges/.exec((await call('find', { type: 'branch' })).items.find((x) => x.id === id).line)[1]),
      'readback': (await read(`cut0://readback/${P}/${id}`)).total_intended,
    };
    const found = {
      'taste, for the owner': (await board(`/api/board/taste?project=${P}&version=${id}`)).warnings.filter((w) => w.check === held).length,
      'taste, for an agent': (await read(`cut0://taste/${P}/${id}`)).warnings.filter((w) => w.check === held).length,
      'continuity': (await read(`cut0://continuity/${P}?version=${id}`)).duplicate_footage.length > 0,
      'the critic': (await read(`cut0://critic/${P}/${id}`)).findings.length > 0,
      'export checks': (await read(`cut0://export-checks/${P}?version=${id}`)).total > 0,
    };
    return { clips, seconds, counts, found, result: history.result?.state ?? null };
  };
  await measured(id);
  const first = await plays();
  const one = [[C.boat, 0, 4], [C.lamp, 1, 7], [C.boat, 0.4, 3.4]];
  // The reads that do not answer with what is expected, by name.
  const wrong = (got, clips, seconds, counts, found) => [
    ...Object.entries(got.clips).filter(([, x]) => !isDeepStrictEqual(x, clips)), ...Object.entries(got.seconds).filter(([, x]) => x !== seconds),
    ...Object.entries(counts).filter(([k, n]) => got.counts[k] !== n), ...Object.entries(got.found).filter(([k, x]) => x !== found[k]),
  ].map(([name]) => name);
  const shotsIn = (n) => ({ 'brief, its shots': n, 'the ledger, its shots': n, 'find': n, 'readback': n });
  assert.deepEqual(wrong(first, one, 13, shotsIn(3), { 'taste, for the owner': 1, 'taste, for an agent': 1, 'continuity': true, 'the critic': true, 'export checks': true }), []);

  const before_ = events('branch');
  await save('opening-v1', cut(['boat', 0, 2], ['net', 5, 6.4]));
  const now = await plays();
  const two = [[C.boat, 0, 2], [C.net, 5, 6.4]];
  assert.deepEqual(wrong(now, two, 3.4, shotsIn(2), { 'taste, for the owner': 0, 'taste, for an agent': 0, 'continuity': false, 'the critic': false, 'export checks': false }), [], 'reads that answer with the shots of the first save');
  await measured(id, 2);
  assert.notEqual((await plays()).result, first.result, 'the history shows the result of the shots it has now');

  // It is the same version, its record was not written again, and the log has both states of the file.
  assert.equal(events('branch'), before_);
  const kept = JSON.parse(d.store.db.prepare("SELECT payload FROM events WHERE kind = 'branch' AND ref = ?").get(id).payload);
  assert.deepEqual(kept.ranges.map((r) => r.asset), one.map((x) => x[0]), 'the log says what the version was made with');
  assert.equal(states(id), 2);
  assert.equal(d.store.verifyChain().ok, true);
  for (const retire of [held, repChk, jumpChk]) await owned('check', { retire });
});

test('the same log read by a fresh start gives the same shots, and nothing more is written', async () => {
  const before_ = d.store.head().id;
  const was = d.store.listBranches({ project: P }).map((b) => [b.id, b.duration_s, b.ranges.map((r) => r.uri)]);
  d.store.rebuildViews();
  assert.deepEqual(d.store.listBranches({ project: P }).map((b) => [b.id, b.duration_s, b.ranges.map((r) => r.uri)]), was);
  assert.equal(d.store.head().id, before_);
});

// ---------- the rules ----------

test('every standing rule is run on a file saved again, and a file put back is judged by the record of those shots', async () => {
  const rule = d.store.addPrecedent(OWNER, P, { kind: 'rule', scene: 'whole film', scope: 'rule', text: 'three seconds at most' }).id;
  const long = (await owned('check', { measure: 'shot.length', max: 3, precedent: rule })).ref;
  const hold = (await owned('check', { measure: 'hold.payoff', max: 5, payoff_score: 8, precedent: rule })).ref;
  const breaks = (r) => Object.fromEntries(r.rules.map((x) => [x.check, x.breaks]));
  const a = cut(['lamp', 0, 6]);
  const b = cut(['lamp', 0, 2], ['net', 0, 2]);
  const id = await save('market-v1', a);
  const one = await measured(id);
  assert.deepEqual(breaks(one), { [long]: 1, [hold]: 1 });
  await save('market-v1', b);
  const two = await measured(id, 2);
  assert.deepEqual([two.shots, two.rule_count, breaks(two)], [2, 2, { [long]: 0, [hold]: 0 }], 'a 6 second shot cut to 2 breaks nothing');
  assert.doesNotMatch(two.line, /could not be measured|saved again/);
  const history = async () => (await board(`/api/board/history?project=${P}&part=${S.Market}`)).versions.find((v) => v.id === id);
  assert.equal((await history()).result.breaks, 0);
  // Put back: the record of those shots stands again, and no third one is written.
  await save('market-v1', a);
  assert.deepEqual(ranges(id), [[C.lamp, 0, 6]]);
  await waitFor(async () => (await history()).result?.breaks === 2, { timeoutMs: 10000 });
  assert.equal(results(id).length, 2);
  assert.equal((await call('brief', { scene: S.Market })).newest_version.breaks, 2);
  for (const retire of [long, hold]) await owned('check', { retire });
});

// ---------- what he said stays with the shots he said it of ----------

const YOU = 'changed since you said this';
const HIM = 'changed since the owner said this';
// The same of the version he picked, beside his rules.
const YOU_PICKED = 'changed since you picked it';
const HE_PICKED = 'changed since the owner picked it';

test('a verdict on a version whose file changed since says so in every read that shows it', async () => {
  const a = cut(['gull', 0, 3], ['net', 0, 2]);
  const id = await save('evening-v1', a);
  await owned('verdict', { target: id, verdict: 'reject', note: 'the gull comes too early' });
  const shown = async () => {
    const brief = await call('brief', { scene: S.Evening });
    const inbox = ok(await tool(d, maker, 'board_inbox', { after: 0 })).items.find((i) => i.type === 'verdict' && i.branch === id);
    return {
      mine: [
        (await story(id)).option.verdict, (await board(`/api/board/history?project=${P}&part=${S.Evening}`)).versions.find((v) => v.id === id).verdict,
        (await board(`/api/board/explain?project=${P}&version=${id}`)).film.arc[0].version.verdict,
      ],
      theirs: [
        brief.branches.find((b) => b.id === id).verdict, (await read(`cut0://branch/${id}`)).branch.verdict, (await read(`cut0://history/${P}/${S.Evening}`)).versions.find((v) => v.id === id).verdict,
        (await read(`cut0://explain/${P}/${id}`)).film.arc[0].version.verdict, (await read(`cut0://story/${P}/${S.Evening}`)).film.choices.flatMap((c) => c.options).find((o) => o.branch === id).verdict,
      ],
      inbox: inbox ?? null,
      md: JSON.stringify(await read(`cut0://md/${P}/brief`)),
    };
  };
  const none = await shown();
  for (const v of [...none.mine, ...none.theirs]) assert.deepEqual([v.status, v.changed_since], ['reject', undefined]);
  // Only the words of the file change: it plays what he judged.
  await save('evening-v1', a.map((s) => ({ ...s, why: 'another reason' })));
  for (const v of (await shown()).theirs) assert.equal(v.changed_since, undefined, 'a reason written again changes no shot');

  await save('evening-v1', cut(['net', 0, 2], ['gull', 0, 3]));
  const at = versionAt('evening-v1.json').changed;
  const now = await shown();
  for (const v of now.mine) assert.deepEqual([v.status, v.changed_since], ['reject', { at, line: YOU }]);
  for (const v of now.theirs) assert.deepEqual([v.status, v.changed_since], ['reject', { at, line: HIM }]);
  assert.match(now.md, /turned down \(reject\), \\+"the gull comes too early\\+", changed since the owner said this/);
  // Put back to what he judged: what he said holds again as it is.
  await save('evening-v1', a);
  for (const v of (await shown()).theirs) assert.equal(v.changed_since, undefined);
  // Said again of the version as it is now.
  await save('evening-v1', cut(['net', 0, 2]));
  await owned('version_state', { branch: id, verdict: { status: 'keep', text: 'better' } });
  assert.deepEqual([(await story(id)).option.verdict.status, (await story(id)).option.verdict.changed_since], ['keep', undefined]);
});

test('a note he wrote on a version, and an answer he checked or opened again, say the version changed since', async () => {
  const a = cut(['gull', 0, 3], ['net', 0, 2]);
  const id = await save('evening-v2', a);
  await owned('note', { sequence: id, t: 1, text: 'Hold this one longer.' });
  await owned('precedent', { kind: 'note', text: 'End on the net.', scene: S.Evening });
  const notes = async () => ok(await boardGet(d, `/api/board/notes?project=${P}&scene=${S.Evening}`)).notes;
  const one = async (text) => (await notes()).find((n) => n.text === text);
  const [on, of] = [await one('Hold this one longer.'), await one('End on the net.')];
  assert.equal(on.sequence, id);
  await owned('note_verify', { note: of.id, version: id });
  const said = async () => { const [x, y] = [await one(on.text), await one(of.text)]; return [x.changed_since, x.owner_state, y.changed_since, y.verified, y.owner_state.changed_since]; };
  assert.deepEqual(await said(), [undefined, null, undefined, true, undefined]);
  await save('evening-v2', cut(['net', 0, 2], ['gull', 0, 3]));
  const at = versionAt('evening-v2.json').changed;
  assert.deepEqual(await said(), [{ at, line: YOU }, null, undefined, true, { at, line: YOU }], 'the note said of the version, the answer he checked; a note on the part is of no version');
  const agent = (await read(`cut0://notes/${P}/${S.Evening}`)).notes;
  assert.deepEqual([agent.find((n) => n.id === on.id).changed_since, agent.find((n) => n.id === of.id).owner_state.changed_since], [{ at, line: HIM }, { at, line: HIM }], 'an agent is told it of the owner');
  // Opened again with no version named: said of the answer there was, as it is now.
  await owned('note_reopen', { note: of.id, version: id });
  assert.deepEqual((await said()).slice(3), [false, undefined]);
  await save('evening-v2', a);
  assert.deepEqual(await said(), [undefined, null, undefined, false, { at: versionAt('evening-v2.json').changed, line: YOU }], 'put back to what he wrote of, and changed since he opened it again');
});

test('the owner\'s verdict on a lane\'s own version that cannot change says nothing of a change', async () => {
  const r = ok(await tool(d, maker, 'propose', { project: P, branches: [{ scene: S.Evening, label: 'Evening by hand', rationale: 'made here', ranges: [{ asset: C.net, in: 0, out: 2 }] }] }), 201);
  const id = r.records.branches[0];
  await owned('verdict', { target: id, verdict: 'reject', note: 'no' });
  assert.equal(d.store.getBranch(id).verdict.changed_since, undefined);
  const inbox = ok(await tool(d, maker, 'board_inbox', { after: 0 })).items.find((i) => i.type === 'verdict' && i.branch === id);
  assert.deepEqual([inbox.verdict, inbox.changed_since], ['reject', undefined]);
});

test('a picked version goes on playing the shots he picked, says that it changed, and can be picked again', async () => {
  const a = await save('night-v1', cut(['boat', 0, 4]));
  const b = await save('night-v2', cut(['gull', 0, 3], ['net', 0, 2]));
  const pick = async (option) => owned('story_pick', { choice: `versions:${S.Night}`, option });
  const first = (await pick(b)).ref;
  const film = async () => (await read(`cut0://shots/${P}/${S.Night}`)).shots.map((s) => [s.clip, s.source_in_s, s.source_out_s]);
  const picked = [[C.gull, 0, 3], [C.net, 0, 2]];
  assert.deepEqual(await film(), picked);
  const clip0 = (await story(b)).scene.preview;

  await save('night-v2', cut(['rope', 0, 1]));
  assert.deepEqual(ranges(b), [[C.rope, 0, 1]], 'the version plays its file');
  assert.deepEqual(await film(), picked, 'the film plays what he picked');
  const now = await story(b);
  assert.equal(now.scene.plays.from, 'pick');
  assert.deepEqual([now.scene.plays.changed_since.line, now.scene.plays.changed_since.plays], [YOU, 'as picked']);
  assert.equal(now.scene.duration_s, 5);
  assert.deepEqual([now.option.status, now.option.changed_since.line], ['picked', YOU]);
  assert.equal((await story(a)).option.changed_since, undefined, 'the other version did not change');
  assert.equal(now.scene.preview.id, clip0.id, 'and its clip is the one of what he picked');
  // To an agent: in the rulings it must follow, and in the pick's own read.
  const told = (await call('brief', { scene: S.Night })).standing.find((p) => p.id === first);
  assert.match(told.line, /picked "[^"]+" \(changed since the owner said this\)/);
  assert.equal((await read(`cut0://precedent/${first}`)).precedent.pick.changed_since.line, HIM);

  // The same pick again is refused while nothing changed, and takes the old one's place when it did.
  const second = (await pick(b)).ref;
  assert.deepEqual(await film(), [[C.rope, 0, 1]]);
  assert.equal((await story(b)).scene.plays.changed_since, undefined);
  assert.deepEqual([d.store.getPrecedent(first).status, d.store.getPrecedent(first).superseded_by], ['superseded', second]);
  const no = await refused('story_pick', { choice: `versions:${S.Night}`, option: b });
  assert.match(no.text, /is picked already/);
});

test('his rules are read on the shots the film plays, and the file of a picked version saved again stands beside them', async () => {
  await save('cove-v1', cut(['boat', 0, 2]));
  const b = await save('cove-v2', cut(['boat', 0, 4], ['gull', 1, 5]));
  const write = async (text) => { await owned('rule', { text, level: 'work' }); return (await board(`/api/board/rules?project=${P}`)).rules.find((r) => r.text === text).id; };
  const drop = (id) => owned('rule', { rule: id, drop: true });
  const long = await write('No shots longer than 3.5 s');
  const faces = await write('Nobody in more than 4 shots in a row');
  const pick = async () => owned('story_pick', { choice: `versions:${S.Cove}`, option: b });
  // What the page says of this version, how much of the film breaks his rules, and what words he
  // types would catch.
  const page = async (id = long) => {
    const read = await board(`/api/board/rules?project=${P}`);
    const rule = read.rules.find((r) => r.id === id);
    const of = (list) => list.filter((x) => x.version === b).map((x) => [x.in_film ? 'film' : 'other', x.shots, x.changed_since?.line ?? null]);
    const { shots } = await board(`/api/board/rules/one?project=${P}&rule=${id}`);
    const { would, shots: caught } = await board(`/api/board/rules/reading?project=${P}&text=${encodeURIComponent('No shot longer than 3 s')}`);
    return {
      broken: of(rule.broken), kept: rule.kept, film: read.broken_in_film.find((x) => x.reach.level === 'work') ?? null,
      pictures: shots.filter((s) => s.version === b).map((s) => [s.in_film ? 'film' : 'other', s.shot, s.clip, s.in_s, s.out_s]),
      would: of(would), caught: caught.filter((s) => s.version === b).map((s) => [s.clip, s.in_s, s.out_s]),
    };
  };
  const newest = async () => (await call('brief', { scene: S.Cove })).newest_version;
  const told = async () => {
    const now = await newest();
    const history = (await read(`cut0://history/${P}/${S.Cove}`)).versions.find((v) => v.id === b);
    assert.equal(now.id, b);
    assert.deepEqual(history.as_picked, now.as_picked, 'a brief and the history say the same');
    assert.equal(history.result.breaks, now.breaks);
    return [now.breaks, now.as_picked?.breaks ?? null];
  };
  const again = async (shots) => { const n = results(b).length; await save('cove-v2', shots); await measured(b, n + 1); };
  await pick();
  const first = await page();
  const two = [['film', 1, C.boat, 0, 4], ['film', 2, C.gull, 1, 5]];
  assert.deepEqual([first.broken, first.pictures, first.would], [[['film', 2, null]], two, [['film', 2, null]]]);
  assert.deepEqual(await told(), [2, null], 'nothing more to say while the film plays the file');

  // The file keeps the rule now; the film goes on playing two shots that break it.
  await again(cut(['net', 0, 1]));
  assert.deepEqual(await page(), first, 'the page says what the film plays, as before');
  assert.deepEqual(await told(), [0, 2]);
  const picked = (await newest()).as_picked;
  assert.equal(picked.changed_since.line, HE_PICKED);
  assert.deepEqual(picked.broke.map((x) => [x.says, x.breaks]), [['shots 3.5 s or shorter', 2]]);
  assert.match(picked.line, /^The film plays the shots of b\d+ as the owner picked them, not its file as it is now\. Those shots break the owner's rules 2 times\.$/);
  assert.equal((await board(`/api/board/history?project=${P}&part=${S.Cove}`)).versions.find((v) => v.id === b).as_picked.changed_since.line, YOU_PICKED);
  assert.deepEqual((await page(faces)).broken, []);

  // The other way round: he picks the short one, and a long shot comes into the file after it.
  await pick();
  const kept = await page();
  assert.deepEqual([kept.broken, kept.pictures, kept.would, kept.caught], [[], [], [], []]);
  assert.deepEqual([kept.kept, kept.film?.shots ?? 0], [first.kept + 1, first.film.shots - 2]);
  assert.deepEqual(await told(), [0, null]);
  await again(cut(['net', 0, 1], ['boat', 2, 7]));
  const now = await page();
  assert.deepEqual([now.broken, now.pictures], [[['other', 1, YOU_PICKED]], [['other', 2, C.boat, 2, 7]]], 'the long shot is in the file, not in the film');
  assert.deepEqual([now.kept, now.film, now.would], [kept.kept, kept.film, []], 'and nothing of the film is said to break it');
  assert.deepEqual(await told(), [1, 0]);
  // What nothing could measure is said, never taken for kept: nothing is known of the net's sound.
  const loud = await write('-14 LUFS');
  assert.match((await newest()).as_picked.line, /Those shots break none of the owner's rules, and 1 rule could not be measured on them\.$/);
  await drop(loud);

  // Both: the film's shots with no word, the file's beside them with the words.
  await pick();
  assert.deepEqual((await page()).broken, [['film', 1, null]]);
  await again(cut(['lamp', 0, 6], ['lamp', 8, 14]));
  const both = await page();
  assert.deepEqual(both.broken, [['film', 1, null], ['other', 2, YOU_PICKED]]);
  assert.deepEqual(both.pictures, [['film', 2, C.boat, 2, 7], ['other', 1, C.lamp, 0, 6], ['other', 2, C.lamp, 8, 14]]);
  // A rule he takes now is read on both too.
  const short = await write('No shot longer than 5.5 s');
  assert.deepEqual((await page(short)).broken, [['other', 2, YOU_PICKED]]);
  for (const id of [long, faces, short]) await drop(id);
});

test('a version he turned down is known by the shots it had then, and an option of a decision says it changed', async () => {
  const a = await save('dawn-v1', cut(['boat', 0, 4]));
  const b = await save('dawn-v2', cut(['gull', 0, 3]));
  const dec = ok(await tool(d, maker, 'propose', { project: P, decisions: [{ choice: 'dawn', scene: S.Dawn, question: 'Which dawn?', options: [{ id: 'A', label: 'boat', branch: a }, { id: 'B', label: 'gull', branch: b }] }] }), 201).records.decisions[0];
  const t = (await owned('story_pick', { choice: dec, option: 'A', rejected: [{ option: 'B', reason: 'no gulls at dawn' }] })).ref;
  assert.equal(d.store.getPrecedent(t).rejected[0].changed_since, undefined);
  await save('dawn-v2', cut(['net', 0, 3]));
  const p = d.store.getPrecedent(t);
  assert.equal(p.pick.changed_since, undefined);
  assert.equal(p.rejected[0].changed_since.line, HIM);
  const c = (await story(b)).choice;
  assert.deepEqual(c.options.map((o) => [o.status, o.changed_since?.line ?? null]), [['picked', null], ['rejected', YOU]]);
  // A no to versions compared: an export of what it was then is still held to it, one of what it is now is not.
  const no = (await owned('precedent', { kind: 'rejection', scope: 'item', branches: [a, b], rejected: [{ option: b }], text: 'not this one' })).ref;
  const held = (name) => d.door.rulings.inPlan(P, `Trim cut0://range/${C[name]}/0-1 at the start.`).list.map((x) => x.ruling);
  assert.deepEqual([held('net').includes(no), held('rope').includes(no)], [true, false]);
  await save('dawn-v2', cut(['rope', 0, 3]));
  d.store.rebuildViews();
  assert.deepEqual([held('net').includes(no), held('rope').includes(no)], [true, false], 'what he said no to, not what came after');
  assert.equal(d.store.getPrecedent(no).rejected[0].changed_since.line, HIM);
});

test('a kept shot and a locked part hold a file saved again to what he kept, and say the version changed', async () => {
  const id = await save('pier-v1', cut(['boat', 0, 4], ['gull', 2, 5], ['net', 0, 2]));
  const keep = (await owned('keep', { version: id, shot: 2, text: 'the gull stays' })).ref;
  const lock = (await owned('lock', { version: id })).ref;
  assert.equal(d.store.head().id > 0, true);
  const kept = async () => { const k = await board(`/api/board/keeps?project=${P}`); return [k.kept_shots.find((x) => x.id === keep), k.locked_parts.find((x) => x.id === lock)]; };
  let [k, l] = await kept();
  assert.deepEqual([k.from.changed_since, l.changed_since, k.broken_in, l.changed_in], [undefined, undefined, [], []]);
  assert.match(k.line, /gull what/);

  await save('pier-v1', cut(['boat', 0, 4], ['net', 0, 2]));
  const r = await measured(id, 2);
  assert.deepEqual(r.rules.filter((x) => [keep, lock].includes(x.check)).map((x) => [x.check, x.breaks]), [[keep, 1], [lock, 1]]);
  [k, l] = await kept();
  assert.deepEqual([k.from.changed_since.line, l.changed_since.line, k.broken_in, l.changed_in], [YOU, YOU, [id], [id]]);
  assert.match(k.line, /gull what/, 'the shot is still called what its file called it when he kept it');
  const broken = (await board(`/api/board/shots?project=${P}&version=${id}`)).keeps.broken[0];
  assert.match(broken.line, /It stood as shot 2 of this version, which changed since the shot was kept\./);

  // Asked back: the shot is named as it stood, though the file no longer has it.
  const ask = (await owned('ask_agent', { shot_back: { version: id, check: keep } })).ref;
  const back = (await call('brief', { scene: S.Pier })).open_asks.find((x) => x.id === ask).shot_back;
  assert.deepEqual([back.clip, back.in_s, back.out_s, back.stood.version, back.stood.shot, back.stood.of], [C.gull, 2, 5, id, 2, 3]);
  // A save that does not play it closes nothing; the one that does closes the ask.
  await save('pier-v1', cut(['boat', 0, 4], ['net', 0, 3]));
  await measured(id, 3);
  const open = () => d.store.openShotAsks(P).some((x) => x.id === ask);
  assert.equal(open(), true);
  await save('pier-v1', cut(['gull', 2, 5], ['boat', 0, 4], ['net', 0, 2]));
  await waitFor(() => !open(), { timeoutMs: 10000 });
  assert.equal((await kept())[0].broken_in.length, 0);
  for (const [what, body] of [['keep', { let_go: keep }], ['lock', { unlock: lock }]]) await owned(what, body);
});

// What he keeps as the reads give it: for a keep or a lock, the versions that break it and whether the
// film holds it; and what a version is told of it, on its own page.
const keptNow = async (id) => {
  const mine = (k) => { const x = [...k.kept_shots, ...k.locked_parts].find((y) => y.id === id); return x && [x.broken_in ?? x.changed_in, x.in_film]; };
  const own = mine(await board(`/api/board/keeps?project=${P}`));
  assert.deepEqual(mine(await call('brief', {})), own, 'an agent is told the same');
  return own;
};
const toldOf = async (version, id) => {
  const { keeps } = await board(`/api/board/shots?project=${P}&version=${version}`);
  assert.deepEqual((await story(version)).option.keeps ?? null, keeps, 'the film read says the same');
  return [...(keeps?.broken ?? []).map((b) => [b.check, b.state]), ...(keeps?.locked ?? []).map((l) => [l.check, l.changes])].find(([check]) => check === id)?.[1] ?? null;
};
// Picks a version of a part; an earlier pick of another one is taken back first.
const pickOf = (part) => {
  let last = null;
  return async (option) => {
    if (last && last.option !== option) await owned('precedent', { kind: 'reversal', supersedes: [last.ref] });
    last = { option, ref: (await owned('story_pick', { choice: `versions:${S[part]}`, option })).ref };
  };
};

test('a kept shot is safe only where the film plays it: not in the file of a version he picked before it was saved again', async () => {
  const pick = pickOf('Reef');
  const bay = await save('bay-v1', cut(['gull', 10, 13], ['net', 0, 1]));
  const keep = (await owned('keep', { version: bay, shot: 1 })).ref;
  await save('reef-v1', cut(['boat', 0, 2]));
  const reef = await save('reef-v2', cut(['net', 3, 4]));
  await pick(reef);
  // The shot comes into the file he picked before, so no film plays it there; and the bay loses it.
  await save('reef-v2', cut(['gull', 10, 13]));
  const lost = await save('bay-v2', cut(['net', 0, 1]));
  assert.deepEqual((await measured(lost)).rules.filter((r) => r.check === keep).map((r) => [r.breaks, r.kept.state]), [[1, 'gone']], 'and its record says it, so its maker is told');
  assert.equal(await toldOf(lost, keep), 'gone');
  assert.deepEqual(await keptNow(keep), [[lost], false]);
  // He picks it as it is now: the film has the shot, and nothing is missing.
  await pick(reef);
  assert.deepEqual([await toldOf(lost, keep), await keptNow(keep)], [null, [[], true]]);
  // The other way round: the file loses it again, and the film goes on playing it.
  await save('reef-v2', cut(['net', 3, 4]));
  assert.equal(await toldOf(lost, keep), null, 'the film still plays it in the reef');
  assert.equal(await toldOf(reef, keep), 'gone', 'the version itself plays its file');
  assert.deepEqual(await keptNow(keep), [[reef], true]);
  await owned('keep', { let_go: keep });
});

test('an older version he picked is the film: it is asked for what he keeps, and a newer one for what it would lose', async () => {
  const pick = pickOf('Bay');
  const b3 = await save('bay-v3', cut(['rope', 14, 17], ['net', 0, 1]));
  const b4 = await save('bay-v4', cut(['net', 0, 1]));
  await pick(b3);
  // Kept by its clip, with no version named: the film has it in the version he picked, not the newest.
  const rope = (await owned('keep', { asset: C.rope, in: 14, out: 17 })).ref;
  assert.deepEqual(await keptNow(rope), [[b4], true], 'the film has it, and the newest version would lose it');
  const b5 = await save('bay-v5', cut(['boat', 0, 1]));
  assert.equal(await toldOf(b5, rope), 'gone', 'it would take the shot out of the film');
  assert.equal(await toldOf(b4, rope), null, 'an old version that is neither the newest nor in the film is left alone');
  await owned('keep', { let_go: rope });

  // A shot he keeps, and a part he locks, as they stand in the newest: the film plays an older one.
  const b6 = await save('bay-v6', cut(['lamp', 15, 18], ['net', 0, 1]));
  await pick(b4);
  const lamp = (await owned('keep', { version: b6, shot: 1, scene: S.Bay })).ref;
  const lock = (await owned('lock', { version: b6 })).ref;
  assert.deepEqual([await toldOf(b4, lamp), await toldOf(b4, lock), await toldOf(b5, lamp), await toldOf(b5, lock)], ['gone', 1, null, null]);
  assert.deepEqual([await keptNow(lamp), await keptNow(lock)], [[[b4], false], [[b4], false]]);
  // He picks the newest, and its file is saved again: the film plays what he locked, the file does not.
  await pick(b6);
  assert.deepEqual([await keptNow(lamp), await keptNow(lock)], [[[], true], [[], true]]);
  await save('bay-v6', cut(['net', 0, 1]));
  assert.deepEqual([await keptNow(lamp), await keptNow(lock)], [[[b6], true], [[b6], true]]);
  await owned('keep', { let_go: lamp });
  await owned('lock', { unlock: lock });
});

test('a range he keeps anywhere in the film is missed when the file that held it loses it, with no version named', async () => {
  const id = await save('hill-v1', cut(['rope', 3, 6], ['net', 0, 2]));
  const q = (await owned('keep', { asset: C.rope, in: 3, out: 6 })).ref;
  await save('hill-v1', cut(['net', 0, 2]));
  const k = (await board(`/api/board/keeps?project=${P}`)).kept_shots.find((x) => x.id === q);
  assert.deepEqual(k.broken_in, [id]);
  // A part that never held it is told nothing.
  const other = await save('yard-v1', cut(['boat', 0, 2]));
  await save('yard-v1', cut(['boat', 0, 3]));
  assert.equal((await board(`/api/board/shots?project=${P}&version=${other}`)).keeps, null);
  await owned('keep', { let_go: q });
});

test('what a file reports he liked goes with the shot it is on, and a save that loses or trims it says so', async () => {
  const liked = { liked: { said: 'in the chat', quote: 'love this one' } };
  await save('yard-v2', cut(['gull', 0, 3, liked], ['net', 0, 2]));
  await save('yard-v3', cut(['gull', 0, 3], ['net', 0, 2]), { after: 'v2' });
  const v = () => versionAt('yard-v3.json');
  assert.deepEqual([v().liked, v().lost_liked], [1, 0], 'carried while the same shot is there');
  await save('yard-v3', cut(['rope', 0, 3], ['net', 0, 2]), { after: 'v2' });
  assert.deepEqual([v().liked, v().lost_liked, v().lost_liked_shots[0].how], [0, 1, 'removed'], 'never carried to another shot');
  // His own like is a tag on the clip, whatever a version does.
  await owned('asset_tag', { asset: C.gull, tag: 'favorite', on: true }).catch(() => null);
});

test('a preview shows the shots it was asked for, and one asked after a save shows the new ones', async () => {
  const id = await save('dock-v1', cut(['boat', 0, 6]));
  const one = await call('preview', { recipe: 'range', of: { branch: id } });
  await save('dock-v1', cut(['net', 0, 2]));
  const two = await call('preview', { recipe: 'range', of: { branch: id } });
  assert.notEqual(one.id, two.id);
  assert.deepEqual([one.duration_s, two.duration_s], [6, 2]);
  const again = ok(await tool(d, maker, 'preview', { id: one.id }));
  assert.equal(again.duration_s, 6, 'the first one still shows what it showed');
  await save('dock-v1', cut(['boat', 0, 6]));
  assert.equal((await call('preview', { recipe: 'range', of: { branch: id } })).id, one.id, 'put back, it is the same one');
});

// ---------- how files are saved ----------

test('a file half written, emptied of shots or saved empty leaves its version as it was last read, and says so', async () => {
  const a = cut(['boat', 0, 4], ['net', 0, 2]);
  const id = await save('cut-one-v1', a);
  const was = ranges(id);
  const n = states(id);
  const file = fileOf('cut-one-v1');
  for (const [text, says] of [
    [JSON.stringify({ shots: a }).slice(0, 60), /not valid JSON \(it may have been cut short while it was saved\)/],
    ['', /the file is empty: the version stays as it was last read/],
    ['   \n', /the file is empty/],
    ['{"shots": []}', /it has no shots/],
    ['{"note": "nothing here"}', /the file holds no version now: the version stays as it was last read/],
  ]) {
    fs.writeFileSync(file, text);
    await look();
    const [reason] = problems('cut-one-v1.json');
    assert.match(reason ?? '', says, JSON.stringify(text));
    assert.deepEqual(ranges(id), was);
    assert.equal(states(id), n, 'nothing is written for a file that cannot be read');
  }
  // Whole again, with new shots: read, and the problem is gone.
  await save('cut-one-v1', cut(['gull', 0, 1]));
  assert.deepEqual(problems('cut-one-v1.json'), []);
  assert.deepEqual(ranges(id), [[C.gull, 0, 1]]);
  // An empty file that never held a version is none of cut0's business.
  fs.writeFileSync(path.join(work, 'notes.json'), '');
  await look();
  assert.deepEqual(problems('notes.json'), []);
});

test('a file is not read while it is still being written', async () => {
  const slow = path.join(tmpDir('follow-slow'), 'versions');
  fs.mkdirSync(slow);
  const e = await startTestDaemon('follow-slow', { ...OPTS, workFoldersSettleMs: 400, claudeProjects: tmpDir('follow-slow-claude') });
  try {
    e.store.createProject(DAEMON, { id: P, title: 'Harbour morning' });
    ok(await ownerPost(e, 'scene', { project: P, action: 'add', name: 'Opening' }), 201);
    ok(await ownerPost(e, 'work_folder', { project: P, folder: slow, on: true }), 201);
    fs.writeFileSync(path.join(slow, 'opening-v1.json'), '{"shots": [{"media": "boat.mov", "in"');
    e.workFolders.tick();
    assert.deepEqual([e.workFolders.status().versions.length, e.workFolders.status().problems.length], [0, 0]);
    write('opening-v1', cut(['boat', 0, 4]), { dir: slow });
    await waitFor(() => { e.workFolders.tick(); return e.workFolders.status().versions.length === 1; }, { timeoutMs: 10000 });
    assert.equal(e.workFolders.status().problems.length, 0);
  } finally { await e.stop(); }
});

test('saved with the same content: no new work and no new record', async () => {
  const shots = cut(['boat', 0, 4]);
  const id = await save('cut-one-v2', shots);
  await measured(id);
  const head = d.store.head().id;
  const body = fs.readFileSync(fileOf('cut-one-v2'));
  for (let i = 1; i <= 3; i++) {
    fs.writeFileSync(fileOf('cut-one-v2'), body);
    fs.utimesSync(fileOf('cut-one-v2'), new Date(), new Date(Date.now() - i * 1000));
    await look();
  }
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(d.store.head().id, head);
  assert.equal(versionAt('cut-one-v2.json').revisions, 1);
  assert.equal(states(id), 1);
});

test('a renamed file goes on being the version it was, and its old name is free for another', async () => {
  // The file names its own part and version, so a new file name changes neither.
  const named = { part: 'Cut two', version: 'v1' };
  const id = await save('draft-a', cut(['boat', 0, 4]), named);
  await owned('verdict', { target: id, verdict: 'keep', note: 'this one' });
  const n = d.store.listBranches({ project: P }).length;
  fs.renameSync(fileOf('draft-a'), fileOf('draft-b'));
  await look();
  assert.equal(d.store.listBranches({ project: P }).length, n, 'no second version');
  assert.equal(versionAt('draft-b.json').branch, id);
  assert.equal(versionAt('draft-a.json'), null);
  assert.equal(d.store.getBranch(id).verdict.changed_since, undefined, 'a new name changes no shot');
  // Saved again under its new name: still that version.
  await save('draft-b', cut(['net', 0, 2]), named);
  assert.deepEqual(ranges(id), [[C.net, 0, 2]]);
  assert.equal(d.store.getBranch(id).verdict.changed_since.line, HIM);
  // A new file under the old name is another version, and both go on apart.
  const other = await save('draft-a', cut(['gull', 0, 1]), { part: 'Cut two', version: 'v2' });
  assert.notEqual(other, id);
  await save('draft-a', cut(['gull', 0, 2]), { part: 'Cut two', version: 'v2' });
  assert.deepEqual([ranges(other), ranges(id)], [[[C.gull, 0, 2]], [[C.net, 0, 2]]]);
  // A copy beside the first is a version of its own; so is a file whose name names another version.
  fs.copyFileSync(fileOf('draft-b'), fileOf('draft-c'));
  await look();
  assert.notEqual(versionAt('draft-c.json').branch, id);
  const v5 = await save('cut-two-v5', cut(['rope', 0, 1]));
  fs.renameSync(fileOf('cut-two-v5'), fileOf('cut-two-v6'));
  await look();
  assert.notEqual(versionAt('cut-two-v6.json').branch, v5);
});

test('deleted and written again: the version stays as last read, then plays the new file', async () => {
  const id = await save('cut-one-v3', cut(['boat', 0, 4]));
  fs.rmSync(fileOf('cut-one-v3'));
  await look();
  assert.deepEqual(ranges(id), [[C.boat, 0, 4]]);
  assert.equal(await save('cut-one-v3', cut(['boat', 0, 4])), id);
  assert.equal(states(id), 1, 'written again as it was: nothing new');
  fs.rmSync(fileOf('cut-one-v3'));
  await look();
  assert.equal(await save('cut-one-v3', cut(['gull', 0, 1])), id);
  assert.deepEqual([ranges(id), states(id)], [[[C.gull, 0, 1]], 2]);
});

test('two files of one name in two folders are two versions, each followed by itself', async () => {
  const a = await save('cut-three-v1', cut(['boat', 0, 4]), { dir: path.join(work, 'one') });
  const b = await save('cut-three-v1', cut(['gull', 0, 3]), { dir: path.join(work, 'two') });
  assert.ok(a && b && a !== b);
  await save('cut-three-v1', cut(['net', 0, 2]), { dir: path.join(work, 'two') });
  assert.deepEqual([ranges(a), ranges(b)], [[[C.boat, 0, 4]], [[C.net, 0, 2]]]);
  await save('cut-three-v1', cut(['rope', 0, 1]), { dir: path.join(work, 'one') });
  assert.deepEqual([ranges(a), ranges(b)], [[[C.rope, 0, 1]], [[C.net, 0, 2]]]);
});

test('a clip cut0 does not have, named by a later save: the version has nothing to play, and plays again once the clip is there', async () => {
  const id = await save('cut-three-v2', cut(['boat', 0, 4]));
  await save('cut-three-v2', [...cut(['boat', 0, 4]), filed(2, 100, 'kite', 0, 2)]);
  const b = d.store.getBranch(id);
  assert.deepEqual([b.ranges, b.duration_s, b.state], [[], 6, 'not built'], 'never the shots it had before');
  const kite = clip('60');
  d.store.recordAsset(extractorActor('probe', 'ffprobe', 'test'), P, { id: kite, path: `/made/${P}/kite.mov`, type: 'video', probe: { duration: 20, width: 1920, height: 1080, fps: 25, rate: '25' } });
  assert.deepEqual([ranges(id), d.store.getBranch(id).state], [[[C.boat, 0, 4], [kite, 0, 2]], 'done']);
});

test('300 saves in a row: one version, one state for each, the last one played, and the reads stay quick', async () => {
  const id = await save('cut-three-v3', cut(['boat', 0, 1]));
  await owned('verdict', { target: id, verdict: 'keep', note: 'the first one' });
  const branches = events('branch');
  for (let i = 1; i <= 300; i++) {
    write('cut-three-v3', cut(['boat', 0, 1 + i * 0.04], ['net', 0, 1]));
    fs.utimesSync(fileOf('cut-three-v3'), new Date(), new Date(Date.now() - 1000 + i));
    d.workFolders.tick();
    if (i % 10 === 0) await new Promise((r) => setTimeout(r, 1));
  }
  // On a busy Mac that is longer than a connection is kept open: let the old ones close.
  await new Promise((r) => setTimeout(r, 200));
  assert.deepEqual(ranges(id), [[C.boat, 0, 13], [C.net, 0, 1]]);
  assert.deepEqual([events('branch'), states(id), versionAt('cut-three-v3.json').revisions], [branches, 301, 301]);
  assert.equal(d.store.getBranch(id).verdict.changed_since.line, HIM);
  const t = performance.now();
  for (let i = 0; i < 100; i++) d.store.getBranch(id);
  assert.ok(performance.now() - t < 1000, 'a hundred reads of it in less than a second');
  // And back to the first: what he said of it holds again.
  await save('cut-three-v3', cut(['boat', 0, 1]));
  assert.equal(d.store.getBranch(id).verdict.changed_since, undefined);
});

test('a write that is undone leaves no trace in what a version plays', async () => {
  const id = await save('cut-three-v4', cut(['boat', 0, 4]));
  const v = d.store.db.prepare("SELECT value FROM observations WHERE name = 'work_folder.version' AND json_extract(value, '$.branch') = ? ORDER BY event DESC LIMIT 1").get(id);
  const value = { ...JSON.parse(v.value), hash: 'made up', shots: [{ media: 'gull.mov', asset: C.gull, in: 0, out: 1, rec: [0, 25] }] };
  const env = extractorActor('work-folder', 'cut0', '1');
  const run = d.store.startRun(env, P, { params: {} });
  d.store.db.exec('BEGIN');
  d.store.db.exec('ROLLBACK');
  d.store.observe(run, [{ name: 'work_folder.version', value, class: 'N' }]);
  assert.deepEqual(ranges(id), [[C.gull, 0, 1]], 'a state in the log is what it plays');
  await save('cut-three-v4', cut(['net', 0, 2]));
  assert.deepEqual(ranges(id), [[C.net, 0, 2]]);
});

// ---------- a version of a Final Cut project ----------

const LIB = { libraryID: 'LIB-MADE', storeUUID: 'LIB-MADE-STORE', name: 'Made Library', backupDate: '2026-03-17T10:00:00Z' };
// A made-up project: clips one after the other, [media, in, out], saved at a time.
const project = (id, name, clips, saved, extra = {}) => {
  let at = 0;
  const timeline = clips.map(([uid, from, to], i) => {
    const item = { kind: 'clip', id: `${id}-c${i + 1}`, lane: 0, start: at, startR: `${at}s`, duration: to - from, durationR: `${to - from}s`, sourceStart: from, sourceStartR: `${from}s`, tc: '00:00:00:00', assetUIDs: [uid], ...(extra[i] ?? {}) };
    at += to - from;
    return item;
  });
  return { id, storeUUID: id, sequenceUID: `${id}-SEQ`, name, event: 'Day 1', modDate: saved, duration: at, durationR: `${at}s`, durationTC: '00:00:00:00', frameDuration: '1/25s', frameDurationR: '1/25s', fps: 25, frameSize: [1920, 1080], markers: [], timeline };
};
const F = 'library';
const media = { 'M-BOAT': C.boat, 'M-GULL': C.gull, 'M-NET': C.net };
// One read of the library, as the Final Cut connector keeps it.
function readLibrary(projects) {
  const doc = {
    library: LIB, projects, references: [], reader: { read_at: '2026-03-17T10:00:00Z', copy: 'c1', copyFolder: 'c1', portVersion: 1 },
    assets: Object.keys(media).map((uid) => ({ uid, ref: `${uid}.mov`, uttype: 'public.mpeg-4', video: true, audio: true, duration: 20, durationR: '20s', startR: '0s', fps: 25, audioRate: 48000, audioChannels: 2 })),
  };
  const files = Object.fromEntries(Object.entries(media).map(([uid, id]) => [uid, { content_id: id, size: 1 }]));
  const r = recordsOf(doc, { keepNames: true, files, priorSequences: priorFcpSequences(d.store, F) });
  const env = extractorActor(EXTRACTOR, TOOL, `${TOOL} test`);
  const run = d.store.startRun(env, F, { params: { library: LIB.libraryID, digest: `made-${Math.random()}`, names: true } });
  for (const a of r.assets) d.store.recordAsset(env, F, { id: a.id, path: a.path, reference: true, type: a.type, probe: a.probe });
  d.store.observe(run, r.items);
}

test('a version of a Final Cut project: a keep, a lock, a verdict, a pick and a compare, and the project changed by hand and read again', async () => {
  const film = (one, saved) => [project('PROJ-ONE', 'Harbour cut', one, saved), project('PROJ-TWO', 'Harbour other', [['M-NET', 0, 5]], '2026-03-17 09:00:00 +0000')];
  const A = [['M-BOAT', 0, 4], ['M-GULL', 2, 5], ['M-NET', 0, 2]];
  readLibrary(film(A, '2026-03-17 10:00:00 +0000'));
  const [one, two] = ['PROJ-ONE', 'PROJ-TWO'].map(sequenceAssetId);
  ok(await tool(d, maker, 'film_parts', { project: F, parts: [{ name: 'Edited part', current: one, versions: [{ sequence: one, label: 'edit one' }, { sequence: two, label: 'edit two' }] }] }), 201);
  const by = (label) => d.store.listBranches({ project: F }).find((b) => b.label === label);
  const id = by('edit one').id;
  const scene = by('edit one').scene;
  const shots = async () => (await read(`cut0://shots/${F}/${id}`)).shots.map((s) => [s.clip, s.source_in_s, s.source_out_s]);
  const plain = (list) => list.map(([uid, from, to]) => [media[uid], from, to]);
  assert.deepEqual(await shots(), plain(A));

  // What he says of it as it stands.
  const keep = (await owned('keep', { project: F, version: id, shot: 2, text: 'this gull' })).ref;
  const anywhere = (await owned('keep', { project: F, asset: C.boat, in: 0, out: 4 })).ref;
  const lock = (await owned('lock', { project: F, version: id })).ref;
  await owned('verdict', { project: F, target: id, verdict: 'keep', note: 'nearly there' });
  const t = (await owned('story_pick', { project: F, choice: `versions:${scene}`, option: id })).ref;
  const broken = async () => (await board(`/api/board/shots?project=${F}&version=${id}`)).keeps;
  let k = await broken();
  assert.deepEqual([k.kept, k.broken, k.locked], [2, [], []]);

  // Read again with nothing changed in it: nothing to say.
  readLibrary(film(A, '2026-03-17 10:00:00 +0000'));
  assert.equal(d.store.getBranch(id).verdict.changed_since, undefined);
  const states_ = results(id).length;

  // Changed by hand: the gull is gone, the boat is cut short, and the project is a second longer.
  const B = [['M-BOAT', 0, 2], ['M-NET', 0, 8]];
  readLibrary(film(B, '2026-03-17 11:00:00 +0000'));
  const now = d.store.getBranch(id);
  assert.deepEqual([await shots(), now.duration_s, now.ranges.map((r) => [r.asset, r.in, r.out])], [plain(B), 10, [[one, '0', '10']]], 'the whole project as it is now, to its end');
  assert.equal(by('edit two').duration_s, 5);
  assert.equal(now.verdict.changed_since.line, HIM);
  k = await broken();
  assert.deepEqual(k.broken.map((x) => [x.check, x.state]).sort(), [[anywhere, 'shortened'], [keep, 'gone']].sort());
  assert.deepEqual([k.locked[0].check, k.locked[0].removed, k.locked[0].trimmed], [lock, 1, 2]);
  const kept = await board(`/api/board/keeps?project=${F}`);
  assert.deepEqual([kept.kept_shots.find((x) => x.id === keep).from.changed_since.line, kept.locked_parts.find((x) => x.id === lock).changed_since.line], [YOU, YOU]);
  await waitFor(() => results(id).length > states_, { timeoutMs: 10000 });
  assert.deepEqual(results(id).at(-1).rules.filter((x) => x.breaks).map((x) => x.check).sort(), [keep, anywhere, lock].sort());
  // The pick: the film plays the project as it is now, and says that it changed.
  const s = await story(id, F);
  assert.deepEqual([s.scene.plays.changed_since.line, s.scene.plays.changed_since.plays, s.option.changed_since.line], [YOU, 'as it is now', YOU]);
  assert.equal(d.store.getPrecedent(t).pick.changed_since.line, HIM);
  // Compared with the other project: its shots now, over its whole length.
  const c = await board(`/api/board/compare?project=${F}&a=${by('edit two').id}&b=${id}`);
  assert.deepEqual([c.a.duration_s, c.b.duration_s, c.shot_count.b], [5, 10, 2]);
  // An edit of another project says nothing of this one, and neither does a change of a later range he did not judge.
  await owned('verdict', { project: F, target: id, verdict: 'keep', note: 'as it is now' });
  readLibrary([project('PROJ-ONE', 'Harbour cut', B, '2026-03-17 11:00:00 +0000'), project('PROJ-TWO', 'Harbour other', [['M-NET', 0, 6]], '2026-03-17 12:00:00 +0000')]);
  assert.equal(d.store.getBranch(id).verdict.changed_since, undefined);
  assert.equal(by('edit two').duration_s, 6);
  // Put back by hand: the lock holds again.
  readLibrary(film(A, '2026-03-17 13:00:00 +0000'));
  k = await broken();
  assert.deepEqual([k.kept, k.broken, k.locked], [2, [], []]);
  assert.equal(d.store.getPrecedent(t).pick.changed_since, undefined, 'the cut he picked');
});

test('a no to a version of a Final Cut project is not held against the project once it was changed', async () => {
  const id = d.store.listBranches({ project: F }).find((b) => b.label === 'edit one').id;
  const two = d.store.listBranches({ project: F }).find((b) => b.label === 'edit two').id;
  const t = (await owned('precedent', { project: F, kind: 'rejection', scope: 'item', branches: [id, two], rejected: [{ option: two }], text: 'not the other one' })).ref;
  assert.equal(d.store.getPrecedent(t).rejected[0].changed_since, undefined);
  readLibrary([project('PROJ-ONE', 'Harbour cut', [['M-BOAT', 0, 4], ['M-GULL', 2, 5], ['M-NET', 0, 2]], '2026-03-17 13:00:00 +0000'), project('PROJ-TWO', 'Harbour other', [['M-GULL', 0, 6]], '2026-03-17 14:00:00 +0000')]);
  assert.equal(d.store.getPrecedent(t).rejected[0].changed_since.line, HIM, 'the same length, other shots');
});

test('a followed file that names its Final Cut project plays the project: both its own saves and a change by hand are a change', async () => {
  const other = (clips, saved) => readLibrary([project('PROJ-THREE', 'Harbour third', clips, saved)]);
  other([['M-NET', 0, 5]], '2026-03-17 15:00:00 +0000');
  const folder = path.join(tmpDir('follow-tied'), 'versions');
  fs.mkdirSync(folder);
  await owned('work_folder', { project: F, folder, on: true });
  const tied = { part: 'Edited part', version: 'v9', fcp: 'Harbour third' };
  write('tied', cut(['net', 0, 5]), { dir: folder, ...tied });
  await look();
  const id = d.workFolders.status().versions.find((v) => v.file === 'tied.json').branch;
  const three = sequenceAssetId('PROJ-THREE');
  assert.deepEqual([ranges(id), d.store.getBranch(id).duration_s], [[[three, 0, 5]], 5]);
  const say = async () => owned('verdict', { project: F, target: id, verdict: 'keep', note: 'yes' });
  const changed = () => d.store.getBranch(id).verdict.changed_since?.line;
  await say();
  other([['M-NET', 0, 5], ['M-GULL', 0, 2]], '2026-03-17 16:00:00 +0000');
  assert.deepEqual([ranges(id), changed()], [[[three, 0, 7]], HIM]);
  await say();
  assert.equal(changed(), undefined);
  write('tied', cut(['net', 0, 5], ['gull', 0, 2]), { dir: folder, ...tied });
  await look();
  assert.equal(changed(), HIM);
  await owned('work_folder', { project: F, folder, on: false });
});

// ---------- started again ----------

test('cut0 started again between two saves: the version goes on, and what changed while it was off is found', async () => {
  const id = await save('cut-one-v9', cut(['boat', 0, 4]));
  await owned('verdict', { target: id, verdict: 'keep', note: 'good' });
  await save('cut-one-v9', cut(['boat', 0, 3]));
  const other = versionAt('draft-b.json').branch;
  const was = d.store.listBranches({ project: P }).map((b) => [b.id, b.ranges.map((r) => r.uri), b.verdict?.changed_since ?? null]);
  const opts = { ...OPTS, dataDir: path.join(DATA, 'data'), keyDir: path.join(DATA, 'keys'), claudeProjects: tmpDir('follow-claude-2') };
  await d.stop();
  d = await startTestDaemon('follow', opts);
  maker = await mint(d, 'lane-maker-2', ['read', 'propose']);
  assert.deepEqual(d.store.listBranches({ project: P }).map((b) => [b.id, b.ranges.map((r) => r.uri), b.verdict?.changed_since ?? null]), was);
  await d.stop();
  // Saved while cut0 was off, and one put back to what he judged.
  write('cut-one-v9', cut(['boat', 0, 4]));
  write('draft-b', cut(['rope', 0, 2]), { part: 'Cut two', version: 'v1' });
  d = await startTestDaemon('follow', opts);
  maker = await mint(d, 'lane-maker-3', ['read', 'propose']);
  const n = d.store.listBranches({ project: P }).length;
  await look();
  assert.equal(d.store.listBranches({ project: P }).length, n);
  assert.deepEqual([ranges(id), d.store.getBranch(id).verdict.changed_since], [[[C.boat, 0, 4]], undefined]);
  assert.deepEqual(ranges(other), [[C.rope, 0, 2]]);
  assert.equal(d.store.verifyChain().ok, true);
});
