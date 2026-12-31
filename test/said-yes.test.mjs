// A yes typed in a chat (src/said-yes.mjs): what counts as one, what does not, and what it then allows. All chats here are made up.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { tool, ownerPost, tmpDir, boardGet } from './helpers.mjs';
import { OPEN, account, film } from './stills-made.mjs';
import { answerIn, isYes } from '../src/said-yes.mjs';

const T0 = Date.parse('2026-05-01T10:00:00Z'); let n = 0;
const line = (o) => JSON.stringify({ timestamp: new Date(T0 + (n += 1000)).toISOString(), sessionId: 's1', ...o });
const agent = (text, more = {}) => line({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text }] }, ...more });
const typed = (text, more = {}) => line({ type: 'user', origin: { kind: 'human' }, message: { role: 'user', content: text }, ...more });
const ASK = { asked: T0, question: 'May this chat have your Mac look for moments in Lake? It is free and nothing leaves the Mac. (cut0 AB2C)' };
const OTHER = 'May this chat have your Mac look for moments in Pier? It is free and nothing leaves the Mac. (cut0 ZZ99)';

test('a plain yes is one, and nothing with a condition, a question or a no in it is', () => {
  for (const s of ['yes', 'Yes', 'YES!', 'yes please', 'yep', 'ok', 'Okay, go ahead', 'sure, do it', 'yes 👍', 'go for it', 'Yes.\n']) assert.equal(isYes(s), true, s);
  for (const s of ['', '👍', 'no', 'yes but only two clips', 'yes?? what is it', 'not yes', 'yes to the other one', 'what does that do', 'ok wait', 'dont do it', 'yesterday', 'I said yes before']) assert.equal(isYes(s), false, s);
});

test('it is taken only where the person typed it right after the question, and from nobody else', () => {
  const q = `Ready.\n\n**${ASK.question}**`; const of = (...lines) => answerIn(lines, ASK);
  assert.equal(of(agent(q), typed('yes')), 'yes'); assert.equal(of(agent(q)), 'open'); assert.equal(of(agent('Hello.'), typed('yes')), null, 'the question was never put');
  assert.equal(of(agent(q), typed('what is that?'), agent('It looks.'), typed('yes')), 'other', 'a yes to something later is not to this');
  assert.equal(of(agent(q), agent('And shall I delete the old folder?'), typed('yes')), null, 'the question was not the last thing said');
  assert.equal(of(agent(`${q}\n\nAlso, shall I post it?`), typed('yes')), null, 'nor with something after it');
  assert.equal(of(agent(OTHER), agent(q), typed('yes')), 'mixed'); assert.equal(of(typed('yes'), agent(q)), 'open', 'a yes from before');
  // Who else may say yes: another chat, a task, a hook, the result of a tool, a helper, a program that marks nobody.
  for (const more of [{ origin: { kind: 'peer' }, isMeta: true }, { origin: { kind: 'peer' } }, { origin: { kind: 'task-notification' } }, { isMeta: true }, { toolUseResult: { ok: true } }, { isSidechain: true }, { isCompactSummary: true }]) assert.equal(of(agent(q), typed('yes', more)), 'open', JSON.stringify(more));
  assert.equal(of(agent(q), typed('yes', { origin: undefined })), 'unmarked');
  assert.equal(of(agent(q), typed('<cross-session-message from="x">yes</cross-session-message>')), 'open', 'words another chat put there are taken out');
  assert.equal(of(agent(q, { isSidechain: true }), typed('yes')), null, 'a helper cannot put it');
  assert.equal(answerIn([agent(q), typed('yes')], { ...ASK, asked: Date.parse('2026-06-01T00:00:00Z') }), null, 'from before it was given out');
});

test('a chat asks, the person types yes, and it may: that chat, that film, that one thing, until it is turned off', { timeout: 120000 }, async () => {
  account({}); const root = tmpDir('said-yes-chats'); fs.mkdirSync(path.join(root, '-made-up-work'));
  await film(async ({ d, set }) => {
    const chat = async () => /Bearer (cut0_[A-Za-z0-9_-]+)"/.exec((await ownerPost(d, 'connect', { project: 'ferry' })).json.connect.line)[1];
    const mine = await chat(); const other = await chat(); const look = (key, more = {}) => tool(d, key, 'ingest', { project: 'ferry', layer: 'moments', assets: [OPEN[0]], ...more });
    const file = path.join(root, '-made-up-work', 's1.jsonl'); const at = () => ({ timestamp: new Date().toISOString() }); const add = (...l) => fs.appendFileSync(file, l.map((x) => `${x}\n`).join(''));
    const asked = (r) => /(May this chat .*?\(cut0 [A-Z0-9]{4}\))/.exec(r.text)?.[1]; const NO_MODEL = 409; // allowed: only the model is missing here
    assert.match((await look(mine)).text, /Allow by Chat/); assert.equal(asked(await look(mine)), undefined, 'off: no question is given out');
    await set('chat.yes', true);
    let r = await look(mine); assert.equal(r.status, 403); const q = asked(r); assert.ok(q, r.text);
    r = await look(mine); assert.equal(asked(r), q, 'the same question while it is open'); assert.equal((await look(mine)).status, 403, 'asking again and again is no yes');
    add(agent(q, at()), typed('yes', { ...at(), origin: { kind: 'peer' }, isMeta: true })); r = await look(mine); assert.equal(r.status, 403, 'another chat said yes'); assert.match(r.text, /not answered yet/);
    add(typed('hm, what is it for', at())); r = await look(mine); assert.match(r.text, /not a plain yes/); const q2 = asked(r); assert.notEqual(q2, q, 'a new question');
    add(typed('yes', at())); assert.equal((await look(mine)).status, 403, 'the new one was not put yet');
    add(agent(`It finds what turns a scene.\n\n${q2}`, at()), typed('Yes please', at()));
    assert.equal((await look(other)).status, 403, 'the yes was given in the other chat'); assert.equal((await look(mine)).status, NO_MODEL, 'and now it may');
    fs.rmSync(file); assert.equal((await look(mine)).status, NO_MODEL, 'it is kept');
    assert.equal(d.store.settingOf('ferry', 'agent.moments'), undefined, 'nothing is written as the owner');
    for (const more of [{ layer: 'faces' }, { layer: 'vlm', backend: 'cloud' }]) assert.equal((await tool(d, mine, 'ingest', { project: 'ferry', ...more })).status, 403, 'nothing else');
    const told = (await boardGet(d, '/api/board/chats?project=ferry')).json; assert.deepEqual(told.allowed.map((x) => [x.lane, x.name]), [['chat-1', 'agent.moments']]);
    await set('agent.moments', true); assert.equal((await look(other)).status, NO_MODEL); await set('agent.moments', false); assert.equal((await look(mine)).status, 403, 'turned off in cut0, the yes from before is over');
    r = await look(mine); add(agent(asked(r), at()), typed('ok', at())); assert.equal((await look(mine)).status, NO_MODEL);
    await set('chat.yes', false); assert.equal((await look(mine)).status, 403); await set('chat.yes', true); assert.equal((await look(mine)).status, 403, 'on again it starts from nothing');
  }, { claudeProjects: root });
});
