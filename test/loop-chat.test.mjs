// A made-up chat in Claude Code, driven by a script that runs the hooks as Claude Code does, over a
// running cut0: the whole loop of a version saved, its faults heard, put right, and the owner's
// decisions heard; its helpers; a chat that has finished its turn; and the whole circle from footage
// to a rule the next chat follows.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { request, bearer, tool, waitFor, makeMedia, ownerPost } from './helpers.mjs';
import { madeFilm, claudeCode, claudeProgram, cut0, ok, P, wordsIn } from './loop-made.mjs';

let f;
const settings = () => path.join(f.work, '.claude', 'settings.local.json');
// The second half of the line the owner pastes, run in a project's folder with their yes.
async function pasted(line, cwd) {
  const r = await cut0([.../ && (.*)$/.exec(line)[1].split(' ').slice(2), '--yes'], { cwd, env: claudeProgram().env });
  assert.equal(r.code, 0, r.err);
}
async function connected(body) {
  const c = await f.chat(body);
  await pasted(c.line, f.work);
  return c;
}
before(async () => {
  f = await madeFilm('chat', { parts: ['Opening', 'Market', 'Evening', 'Night', 'Dawn'], loopTiming: { stepMs: 300, settleMs: 400, settleMostMs: 2000, holdMs: 3000 } });
  await f.look();
});
after(async () => { await f?.d.stop(); });

test('the whole loop: a version saved, its faults heard, put right, a pick heard the next turn, a rule heard once', async () => {
  const c = await connected();
  const cc = claudeCode({ settings: settings(), cwd: f.work, session: '11111111-a' });
  assert.match(await cc.start(), /^cut0 keeps the record of this film/);
  assert.equal(await cc.message('cut the opening'), '');

  // A script writes the version, as chats often do, and the tool that ran it names the file.
  f.write('opening-v1', f.cut(['boat', 0, 4], ['gull', 1, 5]));
  fs.writeFileSync(path.join(f.work, 'opening-v1-preview.mp4'), 'made up');
  // Nothing is wrong with it: the chat hears, this once, how a file says where a sound starts.
  assert.match(await cc.ran('node build.mjs', 'wrote opening-v1.json'), /^cut0 checked b\d+ [^\n]*:\n- When a shot's sound starts [^\n]*$/);
  const one = f.branch('opening-v1');
  assert.ok(one, 'cut0 has the version already');

  // The person keeps a shot; the next version loses it, and the chat hears it in the same step.
  const keep = (await f.owned('keep', { version: one, shot: 2 })).ref;
  assert.match(await cc.message('make it shorter'), new RegExp(`- ${keep}, \\d\\d:\\d\\d: the owner keeps a shot`));
  const second = f.write('opening-v2', f.cut(['boat', 0, 3]));
  assert.match(await cc.wrote(second), new RegExp(`- ${keep}: a shot the owner keeps is gone`));
  f.write('opening-v2', f.cut(['boat', 0, 3], ['gull', 1, 5]));
  assert.match(await cc.ran('node build.mjs opening-v2.json'), /what it found before is put right\./);
  assert.match(await cc.stop(), /no preview movie beside its file/, 'what is missing as the turn ends is said while it can still be made');
  assert.equal(await cc.stop(true), '');

  // The person picks, and sets a rule.
  const pick = (await f.owned('precedent', { kind: 'pick', scene: f.S.Opening, pick: f.branch('opening-v2'), text: 'this one' })).ref;
  assert.match(await cc.message('next: the market'), new RegExp(`- ${pick}, \\d\\d:\\d\\d: the owner picked version ${f.branch('opening-v2')}`));
  const rule = (await f.owned('rule', { text: 'Shots 6 s or shorter', level: 'work' })).ref;
  assert.match(await cc.message(), new RegExp(`- ${rule}, .*"Shots 6 s or shorter"`));
  // Five messages by now, and the chat passed nothing on of what they said: it hears that once.
  assert.match(await cc.message(), /^5 messages came in and nothing was passed on\./);
  assert.equal(await cc.message(), '');
  const all = cc.heard.map((x) => x.text).join('\n');
  for (const id of [pick, rule]) assert.equal(all.match(new RegExp(`- ${id}, `, 'g')).length, 1, 'told once');
  assert.ok(wordsIn(all) < 420, `${wordsIn(all)} words in the whole chat`);

  // cut0 says who has heard what.
  const view = await f.board(`/api/board/told?project=${P}`);
  assert.deepEqual(view.decisions.find((d) => d.id === pick).heard.map((h) => [h.lane, h.how]), [[c.lane, 'turn']]);
});

test('helpers: each starts with what concerns it, hears of its own version, and the parent of what it left', async () => {
  await connected();
  const cc = claudeCode({ settings: settings(), cwd: f.work, session: '22222222-a' });
  await cc.start();
  for (const s of await Promise.all(['helper-a', 'helper-b'].map((h) => cc.helperStart(h)))) {
    assert.match(s, /The chat that started you is chat-\d+ there/);
    assert.match(s, /"Shots 6 s or shorter"/);
    assert.match(s, /What has to stay \(1 shot\)/);
    assert.doesNotMatch(s, /The owner waits|last note/);
  }
  const a = f.write('evening-v1', f.cut(['lamp', 0, 9]));
  const b = f.write('night-v1', f.cut(['rope', 0, 4]));
  assert.match(await cc.wrote(a, 'helper-a'), /Evening v1[^]*"Shots 6 s or shorter" is broken at shot 1 \(0:00\.0\)/);
  assert.equal(await cc.wrote(b, 'helper-b'), '');

  // The person changes their mind while the helpers work: a standing no reaches them in the middle of it.
  const no = (await f.owned('precedent', { kind: 'rejection', scene: 'whole film', scope: 'rule', text: 'never end on black' })).ref;
  await f.owned('ask_agent', { text: 'How long is it now?' });
  await new Promise((r) => setTimeout(r, 350));
  const midway = await cc.ran('ls', '', 'helper-a');
  assert.match(midway, new RegExp(`Decided since this helper started:\n- ${no}, .*never end on black`));
  assert.doesNotMatch(midway, /How long/, 'an ask is for the chat, not for its helpers');
  assert.match(await cc.helperStop('helper-a'), /no preview movie/);
  assert.equal(await cc.helperStop('helper-a', true), '');
  const parent = await cc.helperDone();
  assert.match(parent, /Evening v1[^]*is broken at shot 1/, 'the parent hears what its helper left behind');
  assert.match(parent, /Night v1[^]*no preview movie/);
  const step = await cc.ran('ls');
  assert.match(step, /never end on black/);
  assert.match(step, /How long is it now\?/);

  // Joined to while it ran, or with no word at its start: the first step brings a helper its part.
  const late = claudeCode({ settings: settings(), cwd: f.work, session: '33333333-a' });
  assert.match(await late.ran('ls', '', 'helper-c'), /^cut0 keeps the record of this film[^]*The chat that started you/);
  assert.match(await late.message(), /^cut0 keeps the record of this film[^]*This chat is chat-/);
});

test('a chat that has finished its turn is woken only when the owner lets it be, and only by them', async () => {
  const c = await connected();
  const cc = claudeCode({ settings: settings(), cwd: f.work, session: '44444444-a' });
  await cc.start();
  const told = () => f.board(`/api/board/told?project=${P}`);
  const mine = async () => (await told()).chats.find((x) => x.lane === c.lane);
  const saidOf = async (id) => (await told()).decisions.find((d) => d.id === id);

  // Off at first: the wait ends at once, and a decision is heard at the next turn.
  assert.deepEqual([(await mine()).wakes, (await mine()).most_a_day], [false, 5]);
  const t0 = Date.now();
  assert.equal(await cc.idle(), '');
  assert.ok(Date.now() - t0 < 2500);
  const late = (await f.owned('precedent', { kind: 'rule', scene: 'whole film', scope: 'rule', text: 'keep the gulls' })).ref;
  assert.equal((await saidOf(late)).not_yet.find((x) => x.lane === c.lane).hears, 'at its next turn');
  assert.match(await cc.message(), /keep the gulls/);

  for (const [body, status] of [[{ lane: c.lane, on: 'yes' }, 422], [{ lane: 'chat-99', on: true }, 404], [{ lane: 'lead', on: true }, 404], [{ lane: c.lane, on: true, most_a_day: 0 }, 422]]) assert.equal((await ownerPost(f.d, 'chat_wakes', { project: P, ...body })).status, status);
  assert.ok((await tool(f.d, c.token, 'propose', { project: P, chat_wakes: { on: true } })).status >= 400, 'an agent cannot turn it on');
  await f.owned('chat_wakes', { lane: c.lane, on: true, most_a_day: 2 });
  assert.deepEqual([(await mine()).wakes, (await mine()).most_a_day], [true, 2]);

  // What an agent reports, and a verdict, do not wake it.
  let woken = null;
  const wait = cc.idle().then((t) => { woken = t; return t; });
  await waitFor(async () => (await mine()).waiting);
  ok(await request(`${f.d.api}/api/tools/relay`, { method: 'POST', body: { project: P, precedent: { kind: 'rule', scene: 'whole film', scope: 'rule', topics: ['light'], text: 'Faces in soft light', words_kind: 'verbatim' } }, headers: bearer(f.d.leadToken) }));
  await f.owned('verdict', { target: f.branch('night-v1'), verdict: 'keep' });
  await new Promise((r) => setTimeout(r, 900));
  assert.equal(woken, null);
  // Two of the owner's own decisions, one after the other, wake it once.
  const pick = (await f.owned('precedent', { kind: 'pick', scene: f.S.Night, pick: f.branch('night-v1'), text: 'yes, this night' })).ref;
  assert.equal((await saidOf(pick)).not_yet.find((x) => x.lane === c.lane).hears, 'cut0 wakes it');
  const no = (await f.owned('precedent', { kind: 'rejection', scene: f.S.Evening, scope: 'rule', text: 'the evening is too slow' })).ref;
  const text = await wait;
  for (const id of [pick, no]) assert.match(text, new RegExp(`- ${id}, \\d\\d:\\d\\d: the owner `));
  assert.match(text, /the agent lead reports/, 'what came meanwhile is told with it');
  assert.deepEqual((await saidOf(pick)).heard.map((h) => [h.lane, h.how, h.helpers]), [[c.lane, 'woken', 0]]);
  assert.equal((await mine()).woken_today, 1);
  assert.equal(await cc.message(), '', 'and not told again at the next turn');

  // The person writes first: the wait ends, and the turn hears it.
  const wait2 = cc.idle();
  await waitFor(async () => (await mine()).waiting);
  assert.equal(await cc.message(), '');
  assert.equal(await wait2, '');
  // The day's last one, and then none: at its next turn.
  const wait3 = cc.idle();
  await waitFor(async () => (await mine()).waiting);
  await f.owned('precedent', { kind: 'rule', scene: 'whole film', scope: 'rule', text: 'second of the day' });
  assert.match(await wait3, /second of the day/);
  assert.equal(await cc.idle(), '');
  // Off again ends a wait that is on.
  await f.owned('chat_wakes', { lane: c.lane, on: true, most_a_day: 9 });
  const wait4 = cc.idle();
  await waitFor(async () => (await mine()).waiting);
  await f.owned('chat_wakes', { lane: c.lane, on: false });
  assert.equal(await wait4, '');
});

test('the circle: footage in, searched, cut, checked, put right, refused, ruled, and followed by another chat', async () => {
  const FILM = 'meadow';
  const { d } = f;
  const owned = async (what, body) => ok(await ownerPost(d, what, { project: FILM, ...body }), 201);
  const dir = path.join(f.root, 'meadow');
  // 1. Footage arrives and cut0 analyses it. Pressed: somebody adds the folder.
  const media = path.join(dir, 'footage');
  await makeMedia(media, ['clip30.mp4', 'clip25.mov']);
  ok(await tool(d, d.leadToken, 'ingest', { project: FILM, folder: media, title: 'Meadow' }));
  const clips = await waitFor(() => { const a = d.store.listAssets(FILM).filter((x) => x.type === 'video'); return a.length === 2 ? a : null; });
  const long = clips.find((x) => Math.round(x.duration) === 4).id;
  const short = clips.find((x) => Math.round(x.duration) === 3).id;
  await waitFor(() => d.store.listObservations({ project: FILM, asset: long }).length > 0);
  await owned('scene', { action: 'add', name: 'Meadow' });
  const part = d.store.sceneRows(FILM).find((r) => r.name === 'Meadow').id;
  const work = path.join(dir, 'cuts');
  fs.mkdirSync(work);
  await owned('work_folder', { folder: work, on: true });
  d.workFolders.tick();

  const chat = async (session) => {
    const out = (await owned('connect', {})).connect;
    await pasted(out.line, work);
    return { ...out, token: /Bearer (\S+?)"/.exec(out.line)[1], cc: claudeCode({ settings: path.join(work, '.claude', 'settings.local.json'), cwd: work, session }) };
  };
  const names = { [long]: 'clip30.mp4', [short]: 'clip25.mov' };
  const write = (n, line, shots) => {
    let at = 0;
    const list = shots.map(([id, from, to, why], i) => { const len = Math.round((to - from) * 25); const s = { num: String(i + 1), rec: [at, at + len], media: names[id], in: from, out: to, what: 'made up', why }; at += len; return s; });
    fs.writeFileSync(path.join(work, `${n}.json`), JSON.stringify({ fps: 25, line, shots: list }));
    return path.join(work, `${n}.json`);
  };

  // 2. A chat starts, searches the footage through its key, and saves a version.
  await owned('rule', { text: 'Shots 2 s or shorter', level: 'work' });
  const one = await chat('55555555-a');
  assert.match(await one.cc.start(), /"Shots 2 s or shorter"/);
  assert.ok(JSON.stringify(ok(await tool(d, one.token, 'find', { project: FILM, type: 'asset' }))).includes(long));
  // 3 and 4. cut0 checks it as it is saved, and the chat that made it hears it.
  const bad = await one.cc.wrote(write('meadow-v1', 'the whole meadow before anybody is in it', [[long, 0, 3, 'the wide one'], [short, 0, 1.5, '']]));
  assert.match(bad, /"Shots 2 s or shorter" is broken at shot 1 \(0:00\.0\)/);
  assert.match(bad, /Shot 2 gives no reason\. Write it in the file/);
  // 5. The next version is better.
  // Until where their shots end is read, that is said of the clips a version uses (shot-ends.test.mjs).
  await waitFor(() => d.store.listObservations({ project: FILM, name: 'clip.shots' }).length === 2, { timeoutMs: 60000 });
  assert.equal(await one.cc.wrote(write('meadow-v2', 'the wide one is shorter, so the turn comes sooner', [[long, 0, 2, 'the wide one'], [short, 0, 1.5, 'the turn']])), '');
  // 6. The person says no, three times, about the same thing. Pressed: each of them.
  const nos = [];
  for (const text of ['not the slow pan', 'no slow pans here', 'drop the slow pan']) nos.push((await owned('precedent', { kind: 'rejection', scene: part, topics: ['pace', 'pan'], text })).ref);
  const heard = await one.cc.message();
  for (const id of nos) assert.ok(heard.includes(`- ${id}, `), heard);
  // 7. Three that agree are evidence: cut0 offers the rule. Pressed: the person takes it.
  const offered = (await f.board(`/api/board/rules?project=${FILM}`)).suggested;
  assert.equal(offered.length, 1);
  const rule = (await owned('rule', { suggestion: offered[0].id, level: 'person' })).ref;
  assert.match(await one.cc.message(), new RegExp(`- ${rule}, .*set a rule, for every film of theirs.*"drop the slow pan"`));
  // 8. Another chat, that was never told, has it from its first word, and its version is checked too.
  const two = await chat('66666666-a');
  const brief = await two.cc.start();
  assert.match(brief, new RegExp(`- ${rule} \\(a rule, for every film of theirs\\): "drop the slow pan"`));
  assert.match(brief, /"Shots 2 s or shorter"/);
  assert.equal(await two.cc.wrote(write('meadow-v3', 'only the turn, without the wide one before it', [[long, 1, 3, 'the turn alone']])), '');
  for (const n of ['meadow-v1', 'meadow-v2', 'meadow-v3']) assert.ok(d.workFolders.status().versions.find((v) => v.file === `${n}.json`)?.branch, n);
  // And a helper of it, with nobody passing it on.
  assert.match(await two.cc.helperStart('helper-z'), /"drop the slow pan"/);
});

test('no agent was ever started by a cut0 of these tests', () => {
  assert.equal(f.d.store.db.prepare("SELECT count(*) AS n FROM calls WHERE tool IN ('run_start', 'run_go')").get().n, 0);
  assert.equal(f.d.store.db.prepare("SELECT count(*) AS n FROM tokens WHERE lane LIKE 'run-%'").get().n, 0);
});
