// What a chat gives the person it works for at the end of a turn in which something new can be looked at
// (src/agent-loop/hand-over.mjs): one line with one address, once for each thing, and nothing when there
// is nothing. Through Claude Code's hooks, as `cut0 check --at end` runs it, and in the answer of propose
// for a chat with no hooks. A helper never gets it; the chat that started it does. Made-up films.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { makeMedia, startTestDaemon, tmpDir, tool } from './helpers.mjs';
import { madeFilm, claudeCode, cut0, freePort, ok, CLIPS, P } from './loop-made.mjs';
import { writeKey } from '../src/agent-loop/connection.mjs';
import { askFor } from '../src/claude-code/hooks.mjs';

let f;
let c;
const origin = () => `http://localhost:${f.d.port}`;
const propose = (token, body) => f.ask(token, 'propose', { project: P, ...body });
const branch = (label, part, more = {}) => ({ label, scene: f.S[part], rationale: 'made up', ranges: [{ asset: CLIPS.boat, in: 0, out: 2 }], ...more });
const question = (choice, scene) => ({ choice, question: `${choice}?`, scene, options: [{ id: 'a', label: 'One' }, { id: 'b', label: 'Other' }] });
before(async () => {
  f = await madeFilm('hand-over', { parts: ['Opening', 'Market', 'Evening'], loopTiming: { stepMs: 300 } });
  c = await f.chat();
  await f.hooksOn(c);
});
after(async () => { await f?.d.stop(); });
const settings = () => path.join(f.root, `project of ${c.lane}`, '.claude', 'settings.local.json');
const line = (text) => text.split('\n').at(-1);
// A preview that cannot be played may be found while a turn goes on: it is said apart from the line.
const nothing = (text, why) => assert.doesNotMatch(text, /#\/see\//, why);

test('three openings: one line with one address as the turn ends, once, and no word for nothing new', async () => {
  const cc = claudeCode({ settings: settings(), cwd: f.work, session: 'hand-1' });
  await cc.start();
  await cc.message('make me three openings');
  assert.equal(await cc.stop(), '', 'nothing was made yet');
  for (const n of [1, 2, 3]) {
    fs.writeFileSync(path.join(f.work, `opening-v${n}-preview.mp4`), 'made up');
    await cc.wrote(f.write(`opening-v${n}`, f.cut(['boat', 0, n], ['gull', 1, 4])));
  }
  const [a, b, d] = [1, 2, 3].map((n) => f.branch(`opening-v${n}`));
  const told = await cc.stop();
  assert.match(told, /(?:New for the person to look at\. Say only this line to them now|Then end your answer to the person with this line, and say before it what you left as it is), in the language you speak with them, the address as it stands:\nThree/);
  assert.equal(line(told), `Three versions of Opening are ready to compare: ${origin()}/#/see/${a}-${b}-${d}`);
  assert.ok(!told.includes(f.root), 'no path in it');
  nothing(await cc.stop(), 'once');
  // One saved again is a new thing to look at.
  await cc.wrote(f.write('opening-v3', f.cut(['boat', 0, 5], ['gull', 1, 4])));
  assert.equal(line(await cc.stop()), `A new version of Opening is ready to look at: ${origin()}/#/see/${d}`);
  nothing(await cc.stop());
});

test('a version of a piece cut0 does not hold, its movie saved a moment before the turn ends: handed over with the others', async () => {
  const cc = claudeCode({ settings: settings(), cwd: f.work, session: 'hand-movie' });
  await cc.start();
  const movie = (await makeMedia(tmpDir('hand-movie'), ['clip30.mp4']))['clip30.mp4'];
  for (const n of [7, 8]) fs.copyFileSync(movie, path.join(f.work, `evening-v${n}-preview.mp4`));
  for (const n of [7, 8, 9]) await cc.wrote(f.write(`evening-v${n}`, f.cut([n === 7 ? 'boat' : 'a title', 0, n])));
  const [a, b, none] = [7, 8, 9].map((n) => f.branch(`evening-v${n}`));
  assert.deepEqual([a, b, none].map((x) => f.d.store.getBranch(x).state), ['done', 'not built', 'not built']);
  assert.equal(line(await cc.stop()), `Two versions of Evening are ready to compare: ${origin()}/#/see/${a}-${b}`, 'and nothing of the one with no movie');
  await f.look();
  assert.equal(f.d.store.getBranch(b).state, 'done');
  nothing(await cc.stop(), 'once');
  fs.rmSync(f.file('evening-v9'));
});

test('several things are one line, the part named as it is, and a question among them', async () => {
  const cc = claudeCode({ settings: settings(), cwd: f.work, session: 'hand-2' });
  await cc.start();
  const r = await propose(c.token, {
    branches: [branch('M1', 'Market'), branch('M2', 'Market'), branch('E1', 'Evening'), branch('being made', 'Evening', { state: 'building' })],
    decisions: [question('evening.end', f.S.Evening)],
  });
  const [m1, m2, e1] = r.records.branches;
  assert.equal(line(await cc.stop()), `Two versions of Market and one of Evening are ready to look at, and one question needs your answer: ${origin()}/#/see/${m1}-${m2}-${e1}-${r.records.decisions[0]}`);
  // One made from another in the same turn stands for it: what it was made from is a step on the way.
  const first = (await propose(c.token, { branches: [branch('M3', 'Market')] })).records.branches[0];
  const second = (await propose(c.token, { branches: [branch('M4', 'Market', { parent: first })] })).records.branches[0];
  assert.equal(line(await cc.stop()), `A new version of Market is ready to look at: ${origin()}/#/see/${second}`);
  // A question alone, and a version held on one.
  const q = (await propose(c.token, { decisions: [question('market.song', f.S.Market)] })).records.decisions[0];
  assert.equal(line(await cc.stop()), `One question needs your answer: ${origin()}/#/see/${q}`);
  await propose(c.token, { version_states: [{ branch: second, held: 'Loud or quiet?', held_options: [{ id: 'l', label: 'Loud' }, { id: 'q', label: 'Quiet' }] }] });
  assert.equal(line(await cc.stop()), `One question needs your answer: ${origin()}/#/see/${second}`);
  assert.equal(await cc.stop(), '');
});

test('what is wrong comes first, and the line is for after it; a line it gave itself is not asked for again', async () => {
  const cc = claudeCode({ settings: settings(), cwd: f.work, session: 'hand-3' });
  await cc.start();
  await cc.wrote(f.write('evening-v1', f.cut(['boat', 0, 4])));
  const told = await cc.stop();
  assert.match(told, /no preview movie beside its file/);
  assert.match(told, /\nThen end your answer to the person with this line, and say before it what you left as it is, in the language you speak with them, the address as it stands:\nA new version of Evening is ready to look at: \S+$/);

  const said = (await propose(c.token, { branches: [branch('E2', 'Evening')] })).records.branches[0];
  const rest = (await propose(c.token, { branches: [branch('E3', 'Evening')] })).records.branches[0];
  const ends = (text) => cc.fire('Stop', { stop_hook_active: false, last_assistant_message: text });
  assert.equal(line(await ends(`Done. Have a look: ${origin()}/#/see/${said}`)), `A new version of Evening is ready to look at: ${origin()}/#/see/${rest}`);
  assert.equal(await ends(`And ${origin()}/#/see/${rest}.`), '');
  // Of its last words only the ids leave the hook.
  const args = askFor({ hook_event_name: 'Stop', session_id: 's', cwd: '/made', last_assistant_message: 'My secret plan: http://localhost:1/#/see/b3-b4 and http://localhost:1/#/see/d7.' }).args;
  assert.deepEqual(args, { session: 's', cwd: '/made', at: 'end', said: 'b3-b4-d7' });
});

test('a helper never hands over: its chat does, as the chat\'s own turn ends', async () => {
  const cc = claudeCode({ settings: settings(), cwd: f.work, session: 'hand-4' });
  await cc.start();
  await cc.helperStart('h1');
  fs.writeFileSync(path.join(f.work, 'market-v9-preview.mp4'), 'made up');
  await cc.wrote(f.write('market-v9', f.cut(['net', 0, 4])), 'h1');
  assert.doesNotMatch(await cc.helperStop('h1'), /#\/see\//, 'not to the helper');
  assert.doesNotMatch(await cc.helperDone(), /#\/see\//, 'nor in the middle of the chat\'s turn');
  assert.equal(line(await cc.stop()), `A new version of Market is ready to look at: ${origin()}/#/see/${f.branch('market-v9')}`);
});

test('a chat with no hooks has the line in the answer of propose, all of its turn in one, and at the end', async () => {
  const free = await f.chat({ name: 'By hand' });
  const one = await propose(free.token, { branches: [branch('O7', 'Opening')] });
  const url = (...ids) => `${origin()}/#/see/${ids.join('-')}`;
  assert.deepEqual(one.for_person, { line: `A new version of Opening is ready to look at: ${url(one.records.branches[0])}`, url: url(one.records.branches[0]), say: one.for_person.say });
  assert.match(one.for_person.say, /^As you end your turn, give the person this line/);
  const two = await propose(free.token, { branches: [branch('O8', 'Opening')] });
  assert.equal(two.for_person.line, `Two versions of Opening are ready to compare: ${url(one.records.branches[0], two.records.branches[0])}`, 'the turn so far, so that there is one address');
  assert.equal((await propose(free.token, { branches: [branch('O9', 'Opening', { state: 'building' })] })).for_person, undefined, 'nothing new to see');
  // Its turn over, the next one begins anew.
  const at = (...more) => cut0(['check', '--at', 'end', '--port', String(f.d.port), '--keys', f.keyDir, ...more], { env: { CUT0_LANE_TOKEN: free.token } });
  const end = await at();
  assert.equal(end.code, 0, end.err);
  assert.equal(end.out, '', 'it had the line from propose');
  const three = await propose(free.token, { branches: [branch('O10', 'Opening')] });
  assert.equal(three.for_person.line, `A new version of Opening is ready to look at: ${url(three.records.branches[0])}`);
  // A chat whose hooks are on gets it from them alone.
  assert.equal((await propose(c.token, { branches: [branch('O11', 'Opening')] })).for_person, undefined);
});

test('what the person does with what they were sent comes back as the answer to it, first and once', async () => {
  const cc = claudeCode({ settings: settings(), cwd: f.work, session: 'hand-5' });
  await cc.start();
  const { branches: [a, b, d], decisions: [q] } = (await propose(c.token, { branches: ['S1', 'S2', 'S3'].map((n) => branch(n, 'Opening')), decisions: [question('opening.song', f.S.Opening)] })).records;
  const told = await cc.stop();
  assert.equal(line(told), `Three versions of Opening are ready to compare, and one question needs your answer: ${origin()}/#/see/${a}-${b}-${d}-${q}`);
  // A rule of theirs is no answer to what was sent, and comes after it, though a rule goes first as a rule.
  await f.owned('precedent', { kind: 'rule', scope: 'rule', scene: f.S.Opening, text: 'no drone shots' });
  const pick = (await f.owned('precedent', { kind: 'pick', scene: f.S.Opening, pick: b, text: 'the boat comes first' })).ref;
  await f.owned('precedent', { kind: 'rejection', scope: 'item', scene: f.S.Opening, rejected: [{ option: d }], text: 'too slow' });
  await f.owned('story_pick', { choice: q, option: 'a' });
  // The line that says what it answers, and under it the news itself.
  const heard = (await cc.message('go on')).replace(/^(- You sent them .*)\n/gm, '$1 | ').split('\n').filter((l) => l.startsWith('- '));
  const at = '\\d\\d:\\d\\d';
  assert.equal(heard.length, 4, heard.join('\n'));
  const one = (re) => { const i = heard.findIndex((l) => re.test(l)); assert.ok(i >= 0, `${re}\n${heard.join('\n')}`); return i; };
  const places = [
    one(new RegExp(`^- You sent them three versions of Opening at ${at}: they picked the second\\. \\| - ${pick}, ${at}: the owner picked version ${b}, .*In their words: "the boat comes first"$`)),
    one(new RegExp(`^- You sent them three versions of Opening at ${at}: they said no to the third\\. \\| - .*In their words: "too slow"$`)),
    one(new RegExp(`^- You sent them a question at ${at}: they answered it\\. \\| - .* on ${q}`)),
  ];
  assert.ok(Math.max(...places) < one(/^- t\d+, .*set a rule/), 'what answers comes first');
  assert.doesNotMatch(await cc.message('and now?'), /You sent them/, 'once');
  // What no address ever named is told as before.
  const own = (await f.owned('precedent', { kind: 'pick', scene: f.S.Market, pick: f.branch('market-v9'), text: 'fine' })).ref;
  assert.match(await cc.message('next'), new RegExp(`- You sent them a version of Market at ${at}: they picked it\\.\n- ${own}, `), 'a version sent in an earlier chat window is this chat\'s all the same');
});

test('cut0 not running: a chat is told so once, as it starts, with the line that starts it; and nothing after', async () => {
  const dir = path.join(f.root, 'stopped-keys');
  fs.mkdirSync(dir);
  writeKey(dir, { lane: 'chat-9', api: `http://127.0.0.1:${await freePort()}`, token: `cut0_${'k'.repeat(32)}` });
  const hear = (hook_event_name) => cut0(['hook', 'chat-9', '--keys', dir], { input: JSON.stringify({ session_id: 's', cwd: f.work, hook_event_name }) });
  const start = await hear('SessionStart');
  assert.match(JSON.parse(start.out).hookSpecificOutput.additionalContext, /^cut0, which keeps the record of this film, is not running, .* Start it: zsh \S+\/scripts\/dev\.zsh start \. If you may not, give the person that line to paste into Terminal\.$/);
  for (const event of ['UserPromptSubmit', 'Stop']) assert.deepEqual([(await hear(event)).out, (await hear(event)).err], ['', ''], event);
});

test('a chat that worked for days before cut0 handed anything over gets a line for what it makes from then on', async () => {
  const old = await f.chat({ name: 'Days of work' });
  const made = await propose(old.token, { branches: [1, 2, 3].map((n) => branch(`Old ${n}`, 'Opening')), decisions: [question('old.end', f.S.Opening)] });
  await propose(old.token, { version_states: [{ branch: made.records.branches[0], held: 'This one?' }] });
  const { dataDir } = f.d;
  await f.d.stop();
  const db = new DatabaseSync(path.join(dataDir, 'cut0.db'));
  db.exec('DROP TABLE loop_shown');
  db.close();
  f.d = await startTestDaemon('hand-over-after', { dataDir, keyDir: f.keyDir, port: await freePort(), workFolders: false, claudeCode: false, fcpWatch: false });
  const ends = async (token) => ok(await tool(f.d, token, 'version_faults', { session: 'hand-old', at: 'end' })).text;
  nothing(await ends(old.token), 'nor at the end of a turn that made nothing');
  const one = ok(await tool(f.d, old.token, 'propose', { project: P, branches: [branch('New', 'Opening')] }));
  assert.equal(one.for_person.line, `A new version of Opening is ready to look at: ${origin()}/#/see/${one.records.branches[0]}`);
});
