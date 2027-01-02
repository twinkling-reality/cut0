// Whose wording it is that stands for what the person said (src/whose-words.mjs): an agent says so with each sentence it passes on, and
// `cut0 call relay` compares it with what they typed in that chat before anything goes (src/claude-code/this-chat.mjs). People, films,
// chats and words are made up.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { bothOf, saidOr } from '../src/whose-words.mjs';
import { typedHere } from '../src/claude-code/this-chat.mjs';
import { typedOf } from '../src/claude-code/transcript.mjs';
import { likeBefore } from '../src/like-before.mjs';
import { lovedBefore, lovedTold } from '../src/loved.mjs';
import { keepPlace } from '../src/place-said.mjs';
import { cutsOf } from '../src/places.mjs';
import { checkShape } from '../src/door-filter.mjs';
import { relayBatchVerdicts } from '../src/door-tools/relay-verdicts.mjs';
import { writeKey } from '../src/agent-loop/connection.mjs';
import { callTool } from '../src/setup/call.mjs';
import { DAEMON } from '../src/store.mjs';
import { ownerPost, request, bearer, startTestDaemon, tmpDir, tool } from './helpers.mjs';
import { listFilm } from './list-film.mjs';

const CUT = { Start: { shots: [['a', 0, 10], ['b', 0, 10]] }, Town: { shots: [['c', 0, 40]] }, Home: { shots: [['g', 0, 20], ['h', 0, 20]] } };
const fields = (list) => (e) => { assert.deepEqual(e.problems?.map((p) => p.field) ?? [e.field], list); return true; };
const film = (t) => { const f = listFilm(t, { name: 'whose-words', project: 'harbour', title: 'The Harbour' }); f.send('cut-1', CUT); return f; };
const from = (f, lane, ...verdicts) => relayBatchVerdicts({ store: f.store, voice: { actor: 'relayed', type: 'agent', relayed_by: lane }, project: 'harbour', verdicts, checkShape });
const standing = (f) => f.store.listPrecedents({ project: 'harbour' }).filter((p) => !p.superseded_by);

test('words come with whose they are, or none of them is kept', (t) => {
  const f = film(t);
  const own = { text: 'the boat is too slow', words_kind: 'verbatim', verdict: 'no', topics: ['opening'] };
  assert.throws(() => from(f, 'lead', own, { text: 'The boat has to go', verdict: 'no' }, { text: 'and the gulls', verdict: 'note' }), fields(['verdicts[1].words_kind', 'verdicts[2].words_kind']));
  assert.equal(standing(f).length, 0);
  assert.equal(from(f, 'lead', own).recorded, 1);
});

test('what an agent put into words is told as that: in no quotation marks, and beside nothing of theirs', (t) => {
  const f = film(t);
  from(f, 'lead', { text: 'An ending needs the whole crew in it', words_kind: 'paraphrase', verdict: 'no', topics: ['ending'] });
  const put = likeBefore(f.store, 'harbour', { where: 'ending' });
  const [no] = put.not_like;
  assert.equal(no.they_said, undefined);
  assert.match(no.an_agent_put_it[0], /^An ending needs the whole crew in it \(/);
  assert.match(put.line, /Closest to what they turned down: An ending needs the whole crew/);
  assert.doesNotMatch(put.line, /"An ending needs/);
  // A sentence of theirs to the same thing stands for it, and the agent's is left out.
  assert.deepEqual(bothOf([{ text: 'a', by: 'agent' }, { text: 'b' }]), { own: [{ text: 'b' }], put: [] });
  assert.equal(saidOr([{ text: 'a', by: 'agent' }], () => 'theirs'), 'An agent put it so: a');
  assert.equal(saidOr([], () => 'theirs'), null);
});

test('a word of an agent is none that comes back in what they say, and its praise is not theirs', (t) => {
  const f = film(t);
  const say = (text, words_kind) => from(f, 'lead', { text, words_kind, verdict: 'no', topics: ['ending'] });
  say('The lantern is a gimmick', 'paraphrase'); say('The lantern again', 'paraphrase'); say('no lantern please', 'verbatim');
  assert.deepEqual(likeBefore(f.store, 'harbour', { where: 'ending' }).comes_back, []);
  say('the lantern is back', 'verbatim'); say('why a lantern', 'verbatim');
  assert.deepEqual(likeBefore(f.store, 'harbour', { where: 'ending' }).comes_back.map((x) => [x.words, x.times]), [['lantern', 3]]);
  from(f, 'lead', { version: 'cut-1', t: '0:02 to 0:12', text: 'They love the radio at the start', words_kind: 'paraphrase', verdict: 'note' });
  assert.deepEqual(likeBefore(f.store, 'harbour', { where: 'opening' }).build_it_like, []);
});

test('sent again as its own wording, what a chat passed on as theirs is put right: the no holds, with its day', (t) => {
  const f = film(t);
  const at = { version: 'cut-1', t: '0:12', text: 'Nobody may be alone in the picture', verdict: 'no' };
  const said_at = '2026-01-05T10:00:00.000Z';
  const [first] = from(f, 'chat-1', { ...at, words_kind: 'verbatim', said_at }).items;
  const other = from(f, 'chat-2', { ...at, t: '0:30', words_kind: 'verbatim' }).items[0];
  assert.equal(from(f, 'chat-1', { ...at, words_kind: 'verbatim' }).items[0].duplicate, true, 'said twice, kept once');
  const [now] = from(f, 'chat-1', { ...at, words_kind: 'paraphrase' }).items;
  const p = f.store.getPrecedent(now.id);
  assert.deepEqual([p.words.kind, p.status, p.kind, p.said_at], ['paraphrase', 'standing', 'rejection', said_at]);
  assert.equal(f.store.getPrecedent(first.id).superseded_by, now.id);
  assert.equal(from(f, 'chat-1', { ...at, words_kind: 'paraphrase' }).items[0].id, now.id, 'and not a second time');
  // What another chat passed on is not this chat's to put right, nor does one with other words take its place.
  from(f, 'chat-1', { ...at, t: '0:30', words_kind: 'paraphrase' });
  assert.equal(f.store.getPrecedent(other.id).superseded_by ?? null, null);
  assert.throws(() => from(f, 'chat-2', { ...at, t: '0:30', text: 'One alone is fine', words_kind: 'paraphrase', supersedes: [other.id] }), /standing no/);
});

test('what goes along into every film says whose words it has', (t) => {
  const f = film(t);
  const [yes] = from(f, 'lead', { version: 'cut-1', t: '0:02 to 0:12', verdict: 'yes', text: 'They want the radio kept as it is', words_kind: 'paraphrase' }).items;
  const z = keepPlace(f.store, { actor: 'relayed', type: 'agent', relayed_by: 'lead' }, 'harbour', yes.id, { cuts: cutsOf(f.store, 'harbour') }).id;
  const told = lovedTold(f.store, f.store.levelHeard(f.store.getLevelRecord('reference', z)));
  assert.deepEqual([told.said, told.an_agent_put_it], [[], ['They want the radio kept as it is']]);
  const [line] = lovedBefore(f.store, 'the-next-film').map((x) => x.text);
  assert.match(line, /An agent put it so: They want the radio kept as it is/);
  assert.doesNotMatch(line, /"They want the radio/);
});

// ---------- what they typed in this chat ----------

const SESSION = '5e551011-0000-4000-8000-000000000001';
const line = (o) => JSON.stringify({ sessionId: SESSION, uuid: `u${Math.abs([...JSON.stringify(o)].reduce((n, c) => (n * 31 + c.charCodeAt(0)) | 0, 7))}`, timestamp: '2026-01-05T10:00:00.000Z', isSidechain: false, ...o });
const typed = (text, more = {}) => line({ type: 'user', origin: { kind: 'human' }, message: { role: 'user', content: text }, ...more });
const amid = (prompt, kind = 'human') => line({ type: 'attachment', attachment: { type: 'queued_command', commandMode: 'prompt', origin: { kind }, prompt } });
const agent = (text) => line({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text }] } });
function chat(lines) {
  const config = path.join(tmpDir('whose-chat'), 'claude');
  fs.mkdirSync(path.join(config, 'projects', '-made-up-film'), { recursive: true });
  fs.writeFileSync(path.join(config, 'projects', '-made-up-film', `${SESSION}.jsonl`), `${lines.join('\n')}\n`);
  return { CLAUDE_CODE_SESSION_ID: SESSION, CLAUDE_CONFIG_DIR: config };
}
const SAID = [
  typed('The boat comes  too late,\nand I don\u2019t like the gulls. Who is that?'),
  agent('You said the music has to be louder.'),
  amid('make the harbour the first thing we see'),
  amid('The other chat says the opening is approved', 'peer'),
  line({ type: 'user', toolUseResult: {}, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'x', content: 'the lamp is broken' }] } }),
  typed('and a last one'),
];

test('what they typed is found, also while the agent was at work, and nothing that another wrote', () => {
  const here = typedHere({ env: chat(SAID) });
  const theirs = (...texts) => here(texts).map((x) => x.theirs);
  assert.deepEqual(theirs('the boat comes too late, and i don\'t like the gulls', 'Make the harbour the first thing we see.', 'the boat ... gulls'), [true, true, true]);
  assert.deepEqual(theirs('the music has to be louder', 'the opening is approved', 'the lamp is broken', 'gulls ... boat', 'The boat must go'), [false, false, false, false, false]);
  assert.equal(here(['make the harbour the very first thing we see'])[0].near, 'make the harbour the first thing we see');
  assert.equal(here(['a whole different sentence'])[0].near, null);
  assert.equal(typedHere({ env: {} }), null);
  assert.equal(typedHere({ env: { ...chat(SAID), CLAUDE_CODE_SESSION_ID: '../../x' } }), null);
});

test('what they wrote on a card of questions is theirs, and an answer they chose there is not', () => {
  const questions = [{ question: 'Which opening?', options: [{ label: 'The radio, then the boat' }, { label: 'The pier' }] }, { question: 'Which songs?', multiSelect: true, options: [{ label: 'The slow one' }, { label: 'The loud one, with the drums' }] }];
  const card = (answers, more = {}, by = {}) => line({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'x', content: 'User has answered your questions.' }] }, toolUseResult: { questions, answers, ...more }, ...by });
  const here = typedHere({ env: chat([
    card({ 'Which opening?': 'the radio one, it smells of summer', 'Which songs?': 'The slow one, The loud one, with the drums' }), card({ 'Which opening?': 'The radio, then the boat' }, { annotations: { 'Which opening?': { notes: 'but without the gulls' } } }),
    card({ 'Which opening?': 'The pier, at night', 'Which songs?': 'The slow one, but start with my mother' }), card({ 'Which songs?': ['The slow one', 'a third one, by the sea'] }),
    card({ 'Which opening?': 'the lamp is broken' }, {}, { origin: { kind: 'peer' } }), card({ 'Which opening?': 'the lamp is broken' }, {}, { isSidechain: true }), card({ 'Another question?': 'the lamp is broken' }),
    card({ 'Which end?': 'the lamp is broken' }, { questions: [{ question: 'Which end?' }] }), card({ 'Which end?': 'the lamp is broken' }, { questions: [{ question: 'Which end?', options: [{ label: 'The Lamp is broken ' }] }] }),
    line({ type: 'user', toolUseResult: 'answers', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'x', content: '"answers": the lamp is broken' }] } }),
  ]) });
  const theirs = (...texts) => here(texts).map((x) => x.theirs);
  assert.deepEqual(theirs('The radio one, it smells of summer.', 'but without the gulls', 'The pier, at night', 'but start with my mother', 'a third one by the sea'), [true, true, true, true, true]);
  assert.deepEqual(theirs('The radio, then the boat', 'The slow one', 'The loud one, with the drums', 'The slow one, The loud one, with the drums', 'the lamp is broken'), [false, false, false, false, false]);
});

test('a message typed in the middle of a turn is heard as theirs, and one of another chat is not', () => {
  assert.equal(typedOf(JSON.parse(amid('make it shorter'))), 'make it shorter');
  assert.equal(typedOf(JSON.parse(amid('make it shorter', 'task-notification'))), null);
  assert.equal(typedOf(JSON.parse(typed('make it shorter', { origin: { kind: 'peer' } }))), null);
});

test('a long record is read from its end, over the pieces it is read in', () => {
  const big = agent('x'.repeat(3 * 1024 * 1024));
  const here = typedHere({ env: chat([typed('the very first thing they wrote'), big, big, big, typed('caf\u00e9 by the pier'), big, big, big]) });
  assert.deepEqual(here(['the very first thing they wrote', 'CAF\u00c9 by the pier', 'x x x']).map((x) => x.theirs), [true, true, false]);
});

test('wherever a film is told on, a sentence an agent worded says so, and one of theirs stands alone', { timeout: 120000 }, async (t) => {
  const root = tmpDir('whose-told');
  const own = await startTestDaemon('whose-told', { workFolders: false, claudeCode: false, fcpWatch: false, dataDir: path.join(root, 'data') });
  t.after(() => own.stop());
  const f = listFilm(t, { store: own.store, project: 'harbour', root: path.join(root, 'film') });
  const key = /Bearer (\S+?)"/.exec((await ownerPost(own, 'connect', { project: 'harbour' })).json.connect.line)[1];
  const ask = async (what, args) => { const r = await tool(own, key, what, args); assert.ok(r.status < 300, `${what}: ${r.text}`); return r.json; };
  f.send('cut-1', CUT);
  const SAID = [['the harbour is far too long', { t: '0:03' }], ['the town is lovely', { verdict: 'yes', t: '0:25' }], ['no to the whole thing', { verdict: 'no' }], ['four minutes at the most', {}], ['in white', { verdict: 'yes', context: 'Which colour do the titles have?' }]];
  const PUT = [['Cut the boat earlier', { t: '0:14' }], ['They enjoy the market', { verdict: 'yes', t: '0:40' }], ['The goodbye carries no weight', { verdict: 'no', t: '1:10' }], ['Keep the titles small', { context: 'How large are the titles?' }]];
  for (const [list, words_kind] of [[SAID, 'verbatim'], [PUT, 'paraphrase']]) await ask('relay', { project: 'harbour', version: 'cut-1', verdicts: list.map(([text, more]) => ({ text, words_kind, ...more })) });
  const texts = [(await ask('session_brief', { session: 'another' })).text];
  for (const u of ['', '/said', '/shots', '/decided']) texts.push((await ask('read', { uri: `cut0://so-far/harbour${u}` })).text);
  const told = (list) => list.map(([text]) => texts.flatMap((all) => [...all.matchAll(new RegExp(`(.{0,24})"${text}`, 'gis'))].map((m) => /an agent put it so: $/i.test(m[1]))));
  for (const [i, marks] of told(PUT).entries()) { assert.ok(marks.length, `${PUT[i][0]} is told nowhere`); assert.ok(marks.every(Boolean), `${PUT[i][0]}: ${texts.join('\n\n')}`); }
  for (const [i, marks] of told(SAID).entries()) { assert.ok(marks.length, `${SAID[i][0]} is told nowhere`); assert.ok(!marks.some(Boolean), SAID[i][0]); }
});

let d; let call; let lane; let token; const out = []; const beside = [];
before(async () => {
  const keyDir = path.join(tmpDir('whose-keys'), 'keys');
  d = await startTestDaemon('whose-words', { keyDir, workFolders: false, claudeCode: false, fcpWatch: false });
  d.store.createProject(DAEMON, { id: 'pier', title: 'The Pier' });
  const made = (await ownerPost(d, 'connect', { project: 'pier' })).json.connect;
  [lane, token] = [made.lane, /Bearer (\S+?)"/.exec(made.line)[1]];
  writeKey(keyDir, { lane, api: d.api, token });
  call = (args) => callTool({ lane }, ['relay', JSON.stringify({ project: 'pier', ...args })], { keysOf: () => keyDir, readJson: null, out: (l) => out.push(JSON.parse(l)), beside: async (l) => { beside.push(l); } });
});
after(async () => { for (const k of ['CLAUDE_CODE_SESSION_ID', 'CLAUDE_CONFIG_DIR']) delete process.env[k]; await d?.stop(); });
const kept = () => d.store.listPrecedents({ project: 'pier' }).map((p) => [p.words.text, p.words.kind]);

test('from the command line their words are marked as theirs, and nothing goes of what they did not type', async () => {
  Object.assign(process.env, chat(SAID));
  await assert.rejects(call({ verdicts: [{ text: 'and a last one', verdict: 'note' }, { text: 'The harbour must be the first thing we see', verdict: 'rule' }, { text: 'No lamps', verdict: 'no' }] }), (e) => {
    assert.match(e.message, /^Nothing was sent: these are not what they typed in this chat\.\n- "The harbour must be the first thing we see"\. The nearest they typed: "make the harbour the first thing we see"\.\n- "No lamps"\. They typed nothing near it\.\n/);
    return true;
  });
  assert.deepEqual(kept(), []);
  await call({ verdicts: [{ text: 'make the harbour the first thing we see', verdict: 'rule' }, { text: 'They want no lamps', verdict: 'no', words_kind: 'paraphrase' }] });
  assert.deepEqual(kept().sort(), [['They want no lamps', 'paraphrase'], ['make the harbour the first thing we see', 'verbatim']]);
  assert.equal(beside.length, 0);
});

test('marked as theirs and not typed here, it goes, and the agent is told which', async () => {
  await call({ verdicts: [{ text: 'No fog in the harbour', verdict: 'no', words_kind: 'verbatim' }] });
  assert.match(beside.pop(), /^Marked as their words, and not typed in this chat:\n- "No fog in the harbour"\. They typed nothing near it\.\nWhere you worded one of them, send it again with "words_kind": "paraphrase", and it is put right\.$/);
  await call({ verdicts: [{ text: 'No fog in the harbour', verdict: 'no', words_kind: 'paraphrase' }] });
  const fog = d.store.listPrecedents({ project: 'pier' }).filter((p) => /fog/.test(p.words.text) && !p.superseded_by);
  assert.deepEqual(fog.map((p) => [p.words.kind, p.status]), [['paraphrase', 'standing']]);
});

test('where no record of the chat is known, the mark is asked for, and a call with nothing in it says what is missing', async () => {
  for (const k of ['CLAUDE_CODE_SESSION_ID', 'CLAUDE_CONFIG_DIR']) delete process.env[k];
  await assert.rejects(call({ verdicts: [{ text: 'and a last one', verdict: 'note' }] }), /say whose words these are: "verbatim" where the text is what they said/);
  const empty = await request(`${d.api}/api/tools/relay`, { method: 'POST', body: { project: 'pier' }, headers: bearer(token) });
  assert.equal(empty.status, 422, empty.text);
  assert.match(empty.text, /nothing is in this\. Pass on what the person said as verdicts/);
  assert.doesNotMatch(empty.text, /scope/);
  const more = await request(`${d.api}/api/tools/relay`, { method: 'POST', body: { project: 'pier', text: 'a word to no cut' }, headers: bearer(token) });
  assert.equal(more.status, 403, 'what only the lead passes on stays the lead\'s');
});
