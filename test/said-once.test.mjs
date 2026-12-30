// What a person says once and means for more than the moment ("never slow motion in my videos"): the agent that passes it on is
// told to ask them once how far it holds, for this film or for every film. This film makes it a rule there. Every film does the
// same and waits for their own press, as nobody else widens a rule. What nobody asked them about waits in cut0 under Suggested, and
// a chat is told how many wait and never what. A remark on one shot, one clip or one part never does any of it. Made-up films only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { boardGet, ownerPost, startTestDaemon, tmpDir, tool } from './helpers.mjs';
import { freePort } from './free-port.mjs';
import { listFilm } from './list-film.mjs';
import { ruleWords } from '../src/board/rules.js';
import { DAEMON } from '../src/store.mjs';
import { farOf } from '../src/learned.mjs';
import { wideIn } from '../src/learned-once.mjs';
import { askFor } from '../src/claude-code/hooks.mjs';
import { askMore } from '../src/setup/program-hooks.mjs';

const P = 'made';
const ok = (r) => { assert.ok(r.status < 300, `${r.status} ${r.text}`); return r.json; };
const WORDS = 'never use slow motion in my videos';
const QUESTION = `You said '${WORDS}'. Shall that hold for this film, or for every film?`;

async function running(t, name) {
  const root = tmpDir(name);
  const d = await startTestDaemon(name, { workFolders: false, claudeCode: false, fcpWatch: false, dataDir: path.join(root, 'data'), keyDir: path.join(root, 'keys'), port: await freePort() });
  t.after(() => d.stop());
  const f = listFilm(t, { store: d.store, root: path.join(root, 'film') });
  const own = async (what, body = {}, project = P) => ok(await ownerPost(d, what, { project, ...body }));
  const chat = async (project = P) => /Bearer (\S+?)"/.exec((await own('connect', {}, project)).connect.line)[1];
  const token = await chat();
  const relay = async (v, project = P) => ok(await tool(d, token, 'relay', { project, verdicts: [v] }));
  const rules = async (project = P) => ok(await boardGet(d, `/api/board/rules?project=${project}`));
  return { d, f, own, chat, token, relay, rules, brief: async (session, more = {}) => ok(await tool(d, token, 'session_brief', { session, ...more })).text };
}

test('what is said for more than the moment, and what is of one place, is a question or tells of something', () => {
  const wide = {
    'never use slow motion in my videos': null, 'always start with a person, never with a landscape': null, 'in general keep the music under the voices': null,
    'from now on no captions over faces': null, 'I hate zoom transitions': null, 'I never want to see my face in slow motion': null, 'I love it when people look into the camera': null,
    'all my videos should feel like a memory': null, 'I prefer hard cuts over dissolves': null, "I don\u2019t like shaky clips": null, 'captions should always be white': null,
    'i dont like when clips repeat': null, 'dont ever cut someone off mid sentence': null, 'no text on screen ever': null, 'I really hate stock music': null, 'from now on send me the link': null,
    'you should always ask me before you cut': null, 'stop using dissolves': null, 'avoid drone shots': null, 'there should never be silence': null, 'I hate when the music stops suddenly': null,
    // The sentence that says it, without what leads up to it.
    'ok nice, never use slow motion in my videos': 'never use slow motion in my videos', 'The boats are great. I never want captions over a face!': 'I never want captions over a face!',
  };
  for (const [said, text] of Object.entries(wide)) assert.equal(wideIn(said), text ?? said, said);
  for (const said of [
    'I love this', 'never cut this', 'always keep it there', 'too long', 'longer please', 'love it', 'never mind', 'always', 'never ever', 'I never said that', 'you always cut too early', 'did you never see the boats?',
    'why is it always so dark', 'I love the boats', 'I like his hat', 'I always forget the names', 'the sea at 0:12 should always be loud', 'shot 5 should never be cut', 'I love Lofoten', 'that should never happen again',
    'I would love shots of the boats', 'watch all my videos before you start', 'stop asking', 'I love the disco ball opening', 'keep the pacing fast', 'make the film three minutes long', 'the video should never be longer than a minute', 'never show him', 'the boat shot must always be in', 'hello', '',
  ]) assert.equal(wideIn(said), null, said);
  // What an agent passed on as a rule is one in any words, but for those of one place or of this film alone.
  for (const said of ['No shot longer than 4 seconds', 'Hold faces longer', 'captions are white']) assert.equal(wideIn(said, { rule: true }), said);
  for (const said of ['Keep it under 3 minutes', 'this part stays quiet', 'the film is 3 minutes long', 'shot 5 stays', 'no captions here']) assert.equal(wideIn(said, { rule: true }), null, said);
});

test('how far they say it holds, and what is no plain answer', () => {
  for (const x of ['every film', 'all of them', 'for all my films please', 'every film, always', 'all my videos', 'yes, for every film', 'everywhere', 'this one and every other film', 'yes for all my films']) assert.equal(farOf(x, WORDS), 'every', x);
  for (const x of ['this film', 'just this one', 'only for this film', 'yes', 'yes, this film', 'not every film, just this one', 'this film only please', 'sure', 'only this video for now']) assert.equal(farOf(x, WORDS), 'film', x);
  for (const x of ['no', 'neither', 'not sure', 'every film but not the travel ones', 'this shot', 'all of the boats', 'every film?', 'the music is too loud', 'only at the lake', '']) assert.equal(farOf(x, WORDS), null, x);
});

test('a remark that is meant for more is asked about once, by the agent that passed it on; one on a shot, a clip or a part never', async (t) => {
  const { f, relay, rules, brief } = await running(t, 'once-asked');
  f.send('v1', { Lake: { shots: [['a', 0, 4], ['b', 0, 4]] } });
  for (const more of [{ t: 2, version: 'v1' }, { part: 'Lake' }]) assert.equal((await relay({ text: WORDS, verdict: 'note', ...more })).ask, undefined, JSON.stringify(more));
  assert.deepEqual((await rules()).suggested, []);
  // Said of the cut as a whole, as an agent gives it that names the cut with everything it passes on.
  const r = await relay({ text: `The boats are great. ${WORDS}`, verdict: 'note', version: 'v1' });
  const id = `said:${r.items[0].id}`;
  assert.ok(r.ask.startsWith(`Ask them once, as you next write to them: "${QUESTION}"`), r.ask);
  assert.ok(r.ask.includes(`"suggestion": "${id}"`) && r.ask.endsWith('Never answer it for them.'), r.ask);
  // Once, and not with what is said next, nor where it is said again in the same words.
  assert.equal((await relay({ text: 'the lake is calm', verdict: 'note' })).ask, undefined);
  assert.doesNotMatch(await brief('s1'), /Ask them once/);
  // Nobody has asked them yet: it waits for them, in their words.
  const [s, ...rest] = (await rules()).suggested;
  assert.deepEqual([rest.length, s.id, s.from, s.text, s.times, s.once], [0, id, 'said', WORDS, 1, true]);
  const words = ruleWords(s, { project: P });
  assert.match(words.who, /^You said it once, on \d+ \w+$/);
  assert.deepEqual(words.answers.map((a) => a.send.level ?? 'drop'), ['work', 'person', 'drop']);
});

test('this film makes it a rule there, in their words; a no leaves it a note; neither is asked about again', async (t) => {
  const { d, relay, rules, token } = await running(t, 'once-here');
  const answer = (v) => tool(d, token, 'relay', { project: P, verdicts: [v] });
  const [note] = (await relay({ text: WORDS, verdict: 'note' })).items;
  // What is no plain answer makes nothing.
  for (const text of ['every film but not the travel ones', 'maybe', 'nice weather']) { const r = await answer({ verdict: 'rule', suggestion: `said:${note.id}`, text }); assert.equal(r.status, 422, r.text); }
  const r = await relay({ verdict: 'rule', suggestion: `said:${note.id}`, text: 'just this one' });
  assert.match(r.line, new RegExp(`^It is a rule of this film now, as they said so in the chat: ${WORDS}\\. For all their films only they can set it`));
  let now = await rules();
  assert.deepEqual(now.rules.map((x) => [x.text, x.reach.level, x.exact, !!x.passed_on, x.said, x.checked]), [[WORDS, 'work', true, true, 'just this one', []]]);
  assert.deepEqual(now.suggested, []);
  assert.equal((await answer({ verdict: 'rule', suggestion: `said:${note.id}`, text: 'just this one' })).status, 404);
  assert.equal((await relay({ text: WORDS, verdict: 'note' })).ask, undefined, 'the same words again are the rule they gave');
  // Neither: it is no rule, and no agent asks again.
  const other = await relay({ text: 'I hate zoom transitions', verdict: 'note' });
  assert.match(other.ask, /I hate zoom transitions/);
  assert.equal((await answer({ verdict: 'no', suggestion: `said:${other.items[0].id}`, text: 'every film' })).status, 422, 'these words are a yes');
  assert.match((await relay({ verdict: 'no', suggestion: `said:${other.items[0].id}`, text: 'no, neither' })).line, /^It is no rule, and they are not asked again\./);
  assert.equal((await relay({ text: 'I hate zoom transitions', verdict: 'note' })).ask, undefined);
  now = await rules();
  assert.equal(now.rules.length, 1);
});

test('every film: a rule of this film at once, and one press of theirs away from all of them', async (t) => {
  const { d, own, relay, rules } = await running(t, 'once-all');
  const [note] = (await relay({ text: WORDS, verdict: 'note' })).items;
  const r = await relay({ verdict: 'rule', suggestion: `said:${note.id}`, text: 'every film please' });
  assert.match(r.line, /^It is a rule of this film now.* They want it for every film, and only they can do that: one press in cut0, under Settings, Suggested\. Tell them so\./);
  const [rule] = (await rules()).rules;
  assert.equal(rule.reach.level, 'work', 'nobody but them widens it');
  const [s, ...rest] = (await rules()).suggested;
  assert.deepEqual([rest.length, s.id, s.from, s.text, s.reach.level, s.quote], [0, `auto-lift:${rule.id}`, 'lift', WORDS, 'person', 'every film please']);
  const words = ruleWords(s, { project: P });
  assert.match(words.who, /^You want it for all your films, as you said on \d+ \w+$/);
  assert.equal(words.said, 'You said \u201cevery film please\u201d');
  assert.deepEqual(words.answers.map((a) => [a.label, a.send.level]), [['Keep for this film', 'work'], ['Keep for all my work', 'person']]);
  await own('rule', { suggestion: s.id, level: 'person' });
  assert.deepEqual([(await rules()).suggested.length, (await rules()).rules[0].reach.level], [0, 'person']);
  d.store.createProject(DAEMON, { id: 'later', title: 'Later' });
  assert.deepEqual((await rules('later')).rules.map((x) => x.text), [WORDS]);
});

test('a rule an agent passed on is asked about the same way, and stays the rule it is', async (t) => {
  const { relay, rules, own } = await running(t, 'once-rule');
  const r = await relay({ text: 'No shot longer than 4 seconds', verdict: 'rule' });
  assert.match(r.ask, /You said 'No shot longer than 4 seconds'\. Shall that hold for this film, or for every film\?/);
  assert.deepEqual((await rules()).suggested, [], 'it is a rule already, with its own row');
  const { id } = r.items[0];
  await relay({ verdict: 'rule', suggestion: `said:${id}`, text: 'all my films' });
  const now = await rules();
  assert.deepEqual([now.rules.map((x) => x.id), now.suggested.map((x) => [x.id, x.reach.level])], [[id], [[`auto-lift:${id}`, 'person']]]);
  // Kept for this film alone it waits no more; and one press for all measures it there, as it would have been typed.
  await own('rule', { suggestion: `auto-lift:${id}`, level: 'person' });
  const [kept] = (await rules()).rules;
  assert.deepEqual([kept.id, kept.reach.level, kept.checked.map((c) => c.measure)], [id, 'person', ['shot.length']]);
  // One of one place, or of this film, is not.
  for (const text of ['this part stays quiet', 'the film is 3 minutes long']) assert.equal((await relay({ text, verdict: 'rule' })).ask, undefined, text);
});

test('what waits for them is told to a chat as a number alone, and no more once they answered', async (t) => {
  const { d, own, relay, rules, brief, chat } = await running(t, 'once-count');
  assert.doesNotMatch(await brief('s0'), /wait for their/);
  const [note] = (await relay({ text: WORDS, verdict: 'note' })).items;
  await relay({ text: 'I hate zoom transitions', verdict: 'note' });
  const line = (await brief('s1')).split('\n').filter((l) => /wait for their/.test(l));
  assert.deepEqual(line, ['2 suggested rules wait for their yes or no in cut0, under Settings, Suggested. None of them holds until then: tell them once.']);
  assert.doesNotMatch(await brief('s1', { helper: 'h' }), /wait for their/, 'a helper asks nobody');
  await own('rule', { suggestion: `said:${note.id}`, level: 'work' });
  assert.match(await brief('s2'), /\n1 suggested rule waits for their yes or no in cut0, under Settings, Suggested\. It does not hold until then: tell them once\.\n/);
  const { suggested: [s] } = await rules();
  await own('rule', { suggestion: s.id, drop: true });
  assert.doesNotMatch(await brief('s3'), /for their yes or no/);
  // Words they keep to themselves wait for them alone: no chat is asked to ask, and none hears that one more waits, before they share those.
  const secret = await relay({ text: 'I never want to see the blue door', verdict: 'note', class: 'P' });
  assert.equal(secret.ask, undefined);
  assert.deepEqual((await rules()).suggested.map((x) => x.id), [`said:${secret.items[0].id}`]);
  assert.doesNotMatch(await brief('s4'), /for their yes or no|blue door/);
  await own('setting', { name: 'share.private', value: true });
  assert.match(await brief('s5'), /\n1 suggested rule waits for their yes or no/);
  // Rules of an earlier film wait on a new one: its chat hears that they do, and nothing of what they say or where they are from.
  await own('rule', { text: 'Captions are always white', level: 'work' });
  d.store.createProject(DAEMON, { id: 'later', title: 'Later' });
  const text = ok(await tool(d, await chat('later'), 'session_brief', { session: 'n' })).text;
  assert.match(text, /\n2 suggested rules wait for their yes or no in cut0/);
  assert.doesNotMatch(text, /slow motion|captions|made up/i);
});

test('several messages with nothing passed on: one line says so, and again only after something was', async (t) => {
  const { d, token, own, relay, brief } = await running(t, 'once-typed');
  const hear = async (more = { typed: true }, what = 'turn_news') => { const r = ok(await tool(d, token, what, { session: 's', ...more })); if (r.heard) ok(await tool(d, token, 'turn_news', { heard: r.heard })); return r.text; };
  await hear({}, 'session_brief');
  const NOTHING = /^(\d) messages came in here and nothing of them was passed on\. Where they said what they want/;
  // A program that asks at each step it takes, and a session that goes on, are no message of theirs.
  for (let i = 0; i < 7; i++) assert.equal(await hear({}), '');
  assert.equal(await hear({ again: true }, 'session_brief'), '');
  const told = [];
  for (let i = 0; i < 9; i++) told.push(NOTHING.exec(await hear())?.[1] ?? null);
  assert.deepEqual(told, [null, null, null, null, '5', null, null, null, null], 'once');
  await relay({ text: 'the lake is calm', verdict: 'note' });
  for (let i = 0; i < 4; i++) assert.equal(await hear(), '');
  // What they decided in cut0 is told alone, and this waits for a turn with nothing else to say.
  await own('precedent', { kind: 'note', text: 'softer music' });
  assert.match(await hear(), /^From cut0, on the film made\. Decided since this chat last heard:\n- t\d+.*softer music.*$/);
  assert.equal(NOTHING.exec(await hear())?.[1], '6');
  // A helper of the chat hears what is decided, and nothing of this.
  await hear({ helper: 'h', typed: true });
  for (let i = 0; i < 7; i++) assert.equal(await hear({ helper: 'h', typed: true }), '');
  // The hook of a program says so where a message is sent, and at no other moment.
  const at = (hook_event_name, more = {}) => askFor({ session_id: 's', hook_event_name, ...more })?.args.typed;
  assert.deepEqual([at('UserPromptSubmit'), at('UserPromptSubmit', { agent_id: 'h' }), at('SessionStart'), at('Stop')], [true, undefined, undefined, undefined]);
  assert.ok(askMore({ session_id: 's', hook_event_name: 'PreInvocation' }).every((x) => !x.args.typed));
});
