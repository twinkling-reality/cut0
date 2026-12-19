// Levels on synthetic records: identities, outlets and where works sit; precedents at work level
// until the owner lifts them; overrides as their own records; platform facts that are not taste;
// checks that reach down the levels and conflicts that are shown, not settled; arcs, series, setups
// and payoffs; the bible view; the person's skills; references at three levels.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { tmpDir, makeMedia, startTestDaemon, request, bearer, boardGet, ownerPost, tool, mint } from './helpers.mjs';
import { inspect } from '../src/media.mjs';
import { probeOf } from '../src/ingest.mjs';
import { extractorActor, DAEMON } from '../src/store.mjs';

let d;
let lane;
let asset;
const t = {};
const q = {};
const read = (uri, token = lane) => request(`${d.api}/api/read?uri=${encodeURIComponent(uri)}`, { headers: bearer(token) });
const owned = async (what, body) => {
  const r = await ownerPost(d, what, body);
  assert.equal(r.status, 201, r.text);
  return r.json.ref;
};
const relay = (body) => tool(d, d.leadToken, 'relay', body);
const brief = async (project, extra = {}) => {
  const r = await tool(d, lane, 'brief', { project, ...extra });
  assert.equal(r.status, 200, r.text);
  return r.json;
};
const claim = (inS, outS) => ({ subject: { asset, in: inS, out: outS }, predicate: 'pick', value: 'this one', confidence: 0.5, basis: 'judged' });

before(async () => {
  const dir = tmpDir('levels');
  const footage = path.join(dir, 'footage');
  const media = await makeMedia(footage, ['clip30.mp4']);
  d = await startTestDaemon('levels', { dataDir: path.join(dir, 'data'), footage: [footage] });
  lane = await mint(d, 'lane-levels');
  const info = await inspect(media['clip30.mp4']);
  asset = info.hash;
  for (const id of ['w1', 'w2', 'g1', 'u1']) {
    d.store.createProject(DAEMON, { id, title: id.toUpperCase() });
    d.store.recordAsset(extractorActor('probe', 'ffprobe', 'test'), id, { id: asset, path: media['clip30.mp4'], type: info.type, probe: probeOf(info) });
  }
});
after(async () => { await d?.stop(); });

test('identities, outlets and placements are the owner\'s, or relayed from his words', async () => {
  await owned('identity', { id: 'life', title: 'Life channel', about: 'the owner\'s own life' });
  const boats = await relay({ identity: { id: 'boats', title: 'Boat club' } });
  assert.equal(boats.status, 201, boats.text);
  assert.equal((await tool(d, lane, 'relay', { identity: { id: 'other', title: 'x' } })).status, 403, 'a lane does not relay');
  await owned('outlet', { id: 'life-yt', identity: 'life', platform: 'youtube', title: 'Life on YouTube' });
  assert.equal((await relay({ outlet: { id: 'boats-ig', identity: 'boats', platform: 'instagram', title: 'Boats on Instagram' } })).status, 201);
  assert.equal((await ownerPost(d, 'outlet', { id: 'x', identity: 'nope', platform: 'site', title: 'x' })).status, 422);
  assert.equal((await ownerPost(d, 'outlet', { id: 'life-yt', identity: 'boats', platform: 'youtube', title: 'moved' })).status, 422, 'an outlet belongs to one identity');
  await owned('place', { project: 'w1', identity: 'life', outlet: 'life-yt' });
  await owned('place', { project: 'w2', identity: 'life', outlet: 'life-yt' });
  assert.equal((await ownerPost(d, 'place', { project: 'g1', identity: 'life', outlet: 'boats-ig' })).status, 422, 'the outlet of another identity');
  assert.equal((await relay({ placement: { project: 'g1', identity: 'boats', outlet: 'boats-ig' } })).status, 201);
  const all = await read('cut0://identities');
  assert.deepEqual(all.json.identities.map((i) => [i.id, i.level]), [['life', 'identity'], ['boats', 'identity']]);
  const w2 = (await brief('w2')).levels;
  assert.deepEqual([w2.work, w2.identity.id, w2.outlet.id, w2.outlet.platform], [{ id: 'w2', level: 'work' }, 'life', 'life-yt', 'youtube']);
  assert.match((await brief('u1')).levels.line, /in no identity yet/);
});

test('a precedent stays in its work until the owner lifts it; a lane proposes a lift citing the works', async () => {
  const bad = await relay({ project: 'w1', precedent: { kind: 'rule', scope: 'rule', topics: ['song'], text: 'no brass songs', words_kind: 'verbatim', level: 'identity' } });
  assert.equal(bad.status, 422);
  assert.match(bad.text, /only the owner records a precedent above its work/);
  t.song = await owned('precedent', { project: 'w1', kind: 'rule', topics: ['song'], text: 'no brass songs' });
  assert.ok(!(await brief('w2', { topics: ['song'] })).standing.some((p) => p.id === t.song), 'a work precedent does not reach another work');
  t.song2 = await owned('precedent', { project: 'w2', kind: 'rule', topics: ['song'], text: 'no brass songs here either' });
  const other = await tool(d, lane, 'propose', { project: 'w1', lifts: [{ precedent: t.song, level: 'identity', works: ['g1'], why: 'it came up again' }] });
  assert.equal(other.status, 422, 'a work of another identity');
  const asked = await tool(d, lane, 'propose', { project: 'w1', lifts: [{ precedent: t.song, level: 'identity', works: ['w2'], precedents: [t.song2], why: 'the owner said it in both works' }] });
  assert.equal(asked.status, 201, asked.text);
  const u = asked.json.records.lifts[0];
  assert.match(u, /^u\d+$/);
  assert.equal((await boardGet(d, '/api/board/levels?project=w1')).json.lift_proposals[0].id, u);
  assert.equal((await request(`http://127.0.0.1:${d.port}/api/owner/begin`, { method: 'POST', body: { ops: [{ op: 'lift', precedent: t.song, level: 'identity' }] }, headers: bearer(lane) })).status, 403);
  await owned('lift', { precedent: t.song, level: 'identity', lock: 'locked', proposal: u });
  const w2 = await brief('w2', { topics: ['song'] });
  const lifted = w2.standing.find((p) => p.id === t.song);
  assert.deepEqual([lifted.level, lifted.identity, lifted.lock, lifted.from], ['identity', 'life', 'locked', 'w1']);
  assert.match(lifted.line, /\[level identity, locked\]$/);
  assert.ok(!(await brief('g1', { topics: ['song'] })).standing.some((p) => p.id === t.song), 'identities never inherit from each other');
  assert.equal((await read(`cut0://lift/${u}`)).json.lift.status, 'lifted');
  const box = (await tool(d, lane, 'board_inbox', { after: 0 })).json.items.filter((i) => i.type === 'lift');
  assert.deepEqual(box.map((i) => [i.outcome, i.proposal, i.precedent, i.level, i.lock, i.author]), [['lifted', u, t.song, 'identity', 'locked', 'owner']]);
  const again = await tool(d, lane, 'propose', { project: 'w2', lifts: [{ precedent: t.song2, level: 'identity', works: ['w1'], why: 'same call' }] });
  const u2 = again.json.records.lifts[0];
  await owned('lift', { decline: u2, reason: 'only for this work' });
  assert.equal((await read(`cut0://lift/${u2}`)).json.lift.status, 'declined');
  assert.equal((await read(`cut0://precedent/${t.song2}`)).json.precedent.level, 'work', 'a declined lift changes nothing');
  const told = (await tool(d, lane, 'board_inbox', { after: 0 })).json.items.filter((i) => i.type === 'lift').at(-1);
  assert.deepEqual([told.outcome, told.proposal, told.reason], ['declined', u2, 'only for this work']);
  assert.equal((await ownerPost(d, 'lift', { decline: u2 })).status, 404, 'answered already');
  t.faces = await owned('precedent', { project: 'w1', kind: 'rule', topics: ['people'], text: 'never put names on faces', level: 'person' });
  for (const w of ['g1', 'u1']) assert.ok((await brief(w)).standing.some((p) => p.id === t.faces && p.level === 'person'), `${w} gets the person rule`);
  assert.ok((await read('cut0://precedents/g1')).json.from_levels.some((p) => p.id === t.faces));
});

test('an override is its own record with the owner\'s reason; a locked rule needs the board; facts are not overridden', async () => {
  const locked = await relay({ override: { project: 'w2', rule: t.song, reason: 'it is a parody' } });
  assert.equal(locked.status, 422);
  assert.match(locked.text, /locked: only the owner overrides it/);
  const v = await owned('override', { project: 'w2', rule: t.song, reason: 'this one is a brass parody' });
  const w2 = (await brief('w2', { topics: ['song'] })).standing.find((p) => p.id === t.song);
  assert.deepEqual(w2.overridden_here, { id: v, level: 'work', reason: 'this one is a brass parody' });
  assert.equal(w2.status, 'standing', 'the rule itself is unchanged');
  assert.equal((await brief('w1', { topics: ['song'] })).standing.find((p) => p.id === t.song).overridden_here, undefined);
  const edit = await ownerPost(d, 'precedent', { project: 'w2', kind: 'rule', topics: ['song'], text: 'brass is fine', supersedes: [t.song] });
  assert.equal(edit.status, 422, 'a work does not replace an identity rule');
  t.grade = await owned('precedent', { project: 'w1', kind: 'rule', topics: ['look'], text: 'a warm grade', level: 'identity' });
  assert.equal((await relay({ override: { project: 'w2', rule: t.grade, reason: 'a cold night shoot' } })).status, 201, 'a default rule is overridden from chat');
  assert.equal((await ownerPost(d, 'override', { project: 'w2', rule: t.grade, reason: 'again' })).status, 422, 'one override per rule and place');
  assert.equal((await ownerPost(d, 'override', { project: 'w1', rule: t.song2, reason: 'x' })).status, 422, 'a rule of another work does not reach');
});

test('platform facts carry a source and a date; an export that breaks one is flagged; a check that cannot meet one is a conflict', async () => {
  const fact = { platform: 'youtube', text: 'A short is at most 2 seconds long.', source: { url: 'https://example.com/help/shorts', title: 'Help page' }, as_of: '2026-10-01', measure: 'export.duration', max: 2 };
  assert.equal((await tool(d, lane, 'propose', { project: 'w2', facts: [{ ...fact, source: undefined }] })).status, 422);
  assert.equal((await tool(d, lane, 'propose', { project: 'w2', facts: [{ ...fact, as_of: 'October' }] })).status, 422);
  const r = await tool(d, lane, 'propose', { project: 'w2', facts: [fact] });
  assert.equal(r.status, 201, r.text);
  const f = r.json.records.facts[0];
  const no = await ownerPost(d, 'override', { project: 'w2', rule: f, reason: 'x' });
  assert.equal(no.status, 422);
  assert.match(no.text, /not taste/);
  assert.equal((await brief('w2')).levels.outlet.facts[0].id, f);
  const x = await tool(d, lane, 'export_fcpxml', { project: 'w2', name: 'too long', ranges: [{ asset, in: 0, out: 2.5 }] });
  assert.equal(x.status, 201, x.text);
  const broke = x.json.checks.failed.find((c) => c.check === f);
  assert.equal(broke.fact, true);
  assert.match(broke.words, /^the export is 2\.5 s; the longest allowed is 2 s \(it breaks the platform fact f\d+: "A short is at most 2 seconds long\.", https:\/\/example\.com\/help\/shorts, as of 2026-10-01\)$/);
  assert.equal((await tool(d, lane, 'export_fcpxml', { project: 'g1', name: 'boat cut', ranges: [{ asset, in: 0, out: 2.5 }] })).json.checks, undefined, 'another platform');
  q.long = await owned('check', { project: 'w2', measure: 'export.duration', min: 3, precedent: t.song2 });
  const c = (await boardGet(d, '/api/board/levels?project=w2')).json.conflicts.find((x) => x.type === 'fact');
  assert.deepEqual(c.between, [q.long, f]);
  await owned('check', { project: 'w2', retire: q.long });
});

test('checks reach down the levels; two that differ are a conflict until an override says which holds', async () => {
  q.shot = await owned('check', { project: 'w1', measure: 'shot.length', min: 1, level: 'identity', precedent: t.song });
  const w2 = await tool(d, lane, 'propose', { project: 'w2', claims: [claim(1, 1.5)] });
  assert.ok(w2.json.checks.failed.some((x) => x.check === q.shot && /at level identity/.test(x.words)), w2.text);
  assert.equal((await tool(d, lane, 'propose', { project: 'g1', claims: [claim(1, 1.5)] })).json.checks, undefined);
  q.near = await owned('check', { project: 'w2', measure: 'shot.length', min: 0.25, precedent: t.song2 });
  const levels = (await brief('w2')).levels;
  assert.deepEqual(levels.conflicts.find((x) => x.type === 'checks').between, [q.shot, q.near]);
  assert.ok(levels.checks.some((x) => x.id === q.shot && x.level === 'identity'));
  await owned('override', { project: 'w2', rule: q.shot, reason: 'short cuts are the point of this one' });
  assert.ok(!(await brief('w2')).levels.conflicts.some((x) => x.type === 'checks'), 'the override settles it');
  const after = await tool(d, lane, 'propose', { project: 'w2', claims: [claim(1, 1.5)] });
  assert.ok(!(after.json.checks?.failed ?? []).some((x) => x.check === q.shot));
  const told = await tool(d, lane, 'propose', { project: 'w2', conflicts: [{ between: [t.faces, t.song2], why: 'the song names the people on screen' }] });
  assert.equal(told.status, 201, told.text);
  assert.ok((await boardGet(d, '/api/board/levels?project=w2')).json.conflicts.some((x) => x.type === 'reported' && x.id === told.json.records.conflicts[0]));
});

test('arcs and series live at identity level; an arc is superseded, not overwritten; setups stay open until paid', async () => {
  assert.equal((await relay({ arc: { identity: 'life', destination: 'from tourist to local' } })).status, 422, 'relayed words are verbatim');
  const h1 = (await relay({ arc: { identity: 'life', destination: 'from tourist to local', words_kind: 'verbatim', routes: [{ text: 'move cities', when: 'if the job ends' }] } })).json.id;
  assert.equal((await ownerPost(d, 'arc', { identity: 'life', destination: 'learning to stay' })).status, 422, 'one arc at a time');
  const h2 = await owned('arc', { identity: 'life', destination: 'learning to stay', supersedes: h1 });
  assert.equal((await read(`cut0://arc/${h1}`)).json.arc.status, 'superseded');
  await owned('series', { identity: 'life', title: 'Weekend trips', outlet: 'life-yt', playlist: 'Weekend trips' });
  const set = await tool(d, lane, 'propose', { project: 'w1', setups: [{ range: { asset, in: 1, out: 2 }, promise: 'the locked door', arc: h2 }] });
  assert.equal(set.status, 201, set.text);
  const m = set.json.records.setups[0];
  assert.deepEqual((await brief('w2')).levels.open_setups.map((s) => [s.id, s.project, s.promise]), [[m, 'w1', 'the locked door']]);
  assert.deepEqual((await brief('g1')).levels.open_setups, []);
  assert.equal((await tool(d, lane, 'propose', { project: 'g1', payoffs: [{ range: { asset, in: 2, out: 3 }, setup: m }] })).status, 422, 'another identity');
  const pay = await tool(d, lane, 'propose', { project: 'w2', payoffs: [{ range: { asset, in: 2, out: 3 }, setup: m, text: 'the door opens' }] });
  assert.equal(pay.status, 201, pay.text);
  assert.equal((await read(`cut0://setup/${m}`)).json.setup.status, 'paid');
  assert.deepEqual((await brief('w2')).levels.open_setups, []);
  const bible = (await read('cut0://bible/life')).json.markdown;
  for (const s of ['# Life channel: bible', 'Destination, in the owner\'s words', '"learning to stay"', '## Earlier destinations, kept', '"from tourist to local"', 'Weekend trips', `**${t.song}** standing rule`, '[level identity, locked]', `paid by ${pay.json.records.payoffs[0]}`, 'Platform fact', '- w1']) {
    assert.ok(bible.includes(s), `${s} in the bible`);
  }
  assert.equal((await read('cut0://md/w2/bible')).json.markdown, bible);
  assert.match((await read('cut0://md/u1/bible')).json.markdown, /in no identity yet/);
});

test('the person\'s skill per concept: learned only when done unaided in a later work, with no scores', async () => {
  const guide = (project) => tool(d, lane, 'propose', { project, guides: [{ title: 'A J-cut', goal: 'sound first', why: 'to lead in', subgoals: [{ label: 'Cut', steps: [{ do: 'drag the audio left', why: 'to start the sound early', check: 'the sound starts first', technique: 'j-cut' }] }] }] });
  const g1 = (await guide('w1')).json.records.guides[0];
  await owned('practice', { project: 'w1', guide: g1, step: 1, state: 'done', fade: 'hint' });
  await owned('practice', { project: 'w1', guide: g1, step: 1, state: 'done-unaided' });
  assert.equal((await ownerPost(d, 'practice', { project: 'w1', guide: g1, step: 1, state: 'explained' })).status, 422, 'an explanation is in his words');
  await owned('practice', { project: 'w1', guide: g1, step: 1, state: 'explained', text: 'the next sound comes in before the picture' });
  const before = (await read('cut0://skills')).json.skills.find((s) => s.concept === 'j-cut');
  assert.equal(before.learned, false, 'unaided in the same work is not learned');
  const g2 = (await guide('w2')).json.records.guides[0];
  await owned('practice', { project: 'w2', guide: g2, step: 1, state: 'done-unaided' });
  const s = (await boardGet(d, '/api/board/skills')).json.skills.find((x) => x.concept === 'j-cut');
  assert.equal(s.learned, true);
  assert.deepEqual([s.met.map((x) => x.work), s.guided.length, s.unaided.map((x) => x.later_work), s.explained[0].words], [['w1', 'w2'], 1, [false, true], 'the next sound comes in before the picture']);
  const keys = JSON.stringify(s).match(/"(\w+)":/g).map((k) => k.slice(1, -2));
  for (const banned of ['score', 'points', 'streak', 'badge', 'rank']) assert.ok(!keys.includes(banned), banned);
});

test('references at three levels, each use with its own reason; AI-made ones are marked', async () => {
  const z1 = await owned('reference', { level: 'person', url: 'https://example.com/a-film', reason: 'how it holds a shot', ai_made: false });
  const z2 = (await relay({ reference: { level: 'identity', identity: 'life', uses: z1, reason: 'the pace for this channel', in: 10, out: 20 } })).json.id;
  assert.equal((await ownerPost(d, 'reference', { level: 'person', url: 'https://example.com/b', reason: 'x' })).status, 422, 'marked or not, always said');
  assert.equal((await tool(d, lane, 'propose', { project: 'w2', references: [{ level: 'identity', identity: 'life', url: 'https://example.com/c', reason: 'x', ai_made: false }] })).status, 422);
  const z3 = await tool(d, lane, 'propose', { project: 'w2', references: [{ level: 'work', asset, reason: 'the light here', in: 0, out: 1, ai_made: true }] });
  assert.equal(z3.status, 201, z3.text);
  const refs = (await brief('w2')).levels.references;
  assert.deepEqual([refs.person[0].id, refs.identity[0].id, refs.identity[0].uses, refs.identity[0].ai_made, refs.identity[0].range, refs.work[0].ai_made], [z1, z2, z1, false, { in: 10, out: 20 }, true]);
  assert.deepEqual((await brief('g1')).levels.references.identity, [], 'a look book stays in its identity');
});

test('the level views are rebuilt from the log as they were', () => {
  assert.deepEqual(d.store.rebuildViews().changed, []);
});
