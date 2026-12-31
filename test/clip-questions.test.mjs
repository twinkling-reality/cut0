// The questions about clips (src/clip-questions/), through cut0 as it runs: a line that was hardly heard before a laugh becomes one question,
// what the person answers stands with the clip on their page, for an agent, in the search and in another film with the same file, and one
// that was skipped stays away. The clips are made up (clip-questions-made.mjs).
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { offered } from '../src/clip-questions/open.mjs';
import { DAEMON, extractorActor } from '../src/store.mjs';
import { KNOW, UNSURE, madeQuestions, seenMoving } from './clip-questions-made.mjs';
import { boardGet, mint, ownerPost, startTestDaemon, tool } from './helpers.mjs';
import { madeClip } from './moments-made.mjs';

const RIGHT = 'put the cattle on the raft'; const WAGER = 'He bet that it would rain, and lost his dry clothes';
let d; let store; let c; let token;
before(async () => {
  d = await startTestDaemon('clip-questions', { workFolders: false, claudeCode: false, fcpWatch: false }); store = d.store; await d.ingest.stop();
  c = madeQuestions(store, 'lake'); store.createProject(DAEMON, { id: 'later', title: 'A Later Film' });
  madeClip(store, 'later', { n: 1, at: '2024-06-01T10:00:00+02:00' }); madeClip(store, 'later', { n: 40, at: '2024-07-01T10:00:00+02:00' }); // the same file as the first
  token = await mint(d, 'cutter', ['read', 'propose']);
});
after(() => d?.stop());

const page = async (project = 'lake', more = '') => { const r = await boardGet(d, `/api/board/clip-questions?project=${project}${more}`); assert.equal(r.status, 200, r.text); return r.json; };
const act = async (body, status = 201, project = 'lake') => { const r = await ownerPost(d, 'clip_answer', { project, ...body }); assert.equal(r.status, status, r.text); return r.json; };
const ask = async (name, args) => { const r = await tool(d, token, name, args); assert.ok(r.status < 300, r.text.slice(0, 600)); return r.json; };
const read = (uri) => ask('read', { uri });
const share = (name, value, project = 'lake') => ownerPost(d, 'setting', { project, name, value });
const waits = async (project) => (await read(`cut0://turns/${project}`)).waits_for_person?.open ?? 0;
const ofKind = async (kind, project) => (await page(project)).questions.find((q) => q.kind === kind) ?? null;
const marked = async (asset, project = 'lake') => (await boardGet(d, `/api/board/asset/${asset}/record?project=${project}&known=1`)).json;

test('each thing that is not known becomes one question about one clip, and what is clear, does not matter or is held becomes none', async () => {
  const { questions, waiting } = await page(); assert.equal(waiting, 0);
  assert.deepEqual(questions.map((q) => [q.kind, q.clips.map((x) => x.asset)]), [['know', [c.bet]], ['words', [c.kettle]], ['laugh', [c.laugh]], ['person', [c.red, c.red2, c.red3]]]);
  const all = questions.flatMap((q) => q.clips.map((x) => x.asset)); assert.equal(new Set(all).size, all.length, 'one question per clip');
  const words = questions[1]; assert.equal(words.quote, UNSURE); assert.deepEqual(words.clips[0].play, [1, 4.88], 'a second before and after'); assert.equal(words.clips[0].in_s, 2);
  assert.equal(questions[0].answers[0].guess, true); assert.match(questions[0].answers[0].text, /lost a bet/); assert.doesNotMatch(JSON.stringify(questions), /nobody may hear/);
  assert.equal(questions[3].question, 'Who is the man in a red hat?');
});

test('an agent is told what waits and not to guess at it, without the words that are not shared', async () => {
  const turns = await read('cut0://turns/lake'); assert.equal(turns.waits_for_person.open, 4); assert.match(turns.waits_for_person.line, /Do not guess/); assert.doesNotMatch(JSON.stringify(turns.waits_for_person), /kettle/);
  const clip = await read(`cut0://asset/${c.kettle}`); assert.equal(clip.waits_for_person.length, 1); assert.match(clip.waits_for_person[0].line, /do not guess/); assert.equal(clip.waits_for_person[0].quote, undefined); assert.equal(clip.person_says, undefined);
  assert.equal((await read(`cut0://range/${c.kettle}/8-10`)).waits_for_person, undefined, 'of other seconds nothing waits');
});

test('an answer stands with the clip as their words: on their page, for an agent, in the search and in another film with the same file', async () => {
  const was = (await marked(c.kettle)).known; assert.equal(was.person, false); const q = await ofKind('words'); await act({ question: q.key, text: `  ${RIGHT} ` });
  assert.equal(await ofKind('words'), null);
  const now = await marked(c.kettle); assert.equal(now.known.person, true); assert.equal(now.known.words, 'unsure', 'cut0 heard it no clearer than before'); assert.equal(now.answers.length, 1);
  const [mine] = now.answers; assert.deepEqual([mine.question, mine.quote, mine.said, mine.in_s], ['What is said here?', UNSURE, RIGHT, 2]); assert.ok(Date.now() - Date.parse(mine.at) < 60000);
  // Spoken words are told once the person shares them, and that there is an answer before.
  let told = await read(`cut0://asset/${c.kettle}`); assert.equal(told.waits_for_person, undefined); assert.equal(told.person_says[0].words_kept, true); assert.doesNotMatch(JSON.stringify(told), /cattle/); assert.match(told.known, /confirmed by a person/); assert.doesNotMatch(told.known, /not confirmed/);
  await share('share.speech', true); told = await read(`cut0://asset/${c.kettle}`); assert.equal(told.person_says[0].said, RIGHT); assert.equal(told.person_says[0].quote, UNSURE);
  assert.deepEqual((await read(`cut0://seconds/lake/${c.kettle}`)).person_says, [`What is said: ${RIGHT}`], 'and with the seconds of it');
  const found = await ask('find', { project: 'lake', phrasings: ['cattle on the raft'] }); assert.match(JSON.stringify(found), /cattle/, 'found by their words'); assert.ok(JSON.stringify(found).includes(c.kettle));
  // The other film never heard the line itself.
  const later = await marked(c.kettle, 'later'); assert.equal(later.known.person, true); assert.equal(later.answers[0].said, RIGHT); assert.deepEqual((await page('later')).questions, []);
  assert.equal(offered(store, 'later').waiting, 0); await share('share.speech', true, 'later');
  const there = await ask('find', { project: 'later', phrasings: ['cattle on the raft'] }); assert.ok(JSON.stringify(there).includes(c.kettle), 'and in the search of the other film'); assert.doesNotMatch(JSON.stringify(there), /lake/i);
});

test('one that is skipped stays away, and comes back when something new is known of it', async () => {
  const q = await ofKind('laugh'); await act({ question: q.key, skip: true }); assert.equal(await ofKind('laugh'), null); assert.equal((await page('lake', '&more=1')).questions.some((x) => x.kind === 'laugh'), false);
  assert.equal((await marked(c.laugh)).known.person, false); assert.equal((await marked(c.laugh)).answers.length, 0); assert.equal((await read(`cut0://asset/${c.laugh}`)).waits_for_person, undefined);
  // Listened to again, and now there is one more line in it.
  const put = (from, to, text) => ({ name: 'speech.text', class: 'P', about: { asset: c.laugh, in: String(from), out: String(to), in_s: from, out_s: to }, value: { text, words: [], clear: { alike: 1, over_db: 20 } }, text });
  store.observe(store.startRun(extractorActor('speech', 'made', '2'), 'lake', { asset: c.laugh }), [put(0.5, 1.5, 'nice weather today'), put(10.4, 11.4, 'stop it now')]);
  assert.equal((await ofKind('laugh'))?.key, q.key); await act({ question: q.key, skip: true }); assert.equal(await ofKind('laugh'), null);
});

test('an answer can be changed and taken back, a guess is theirs only once they said so, and an agent has it beside the moment', async () => {
  const q = await ofKind('know'); assert.match((await read('cut0://turns/lake')).waits_for_person.questions.find((x) => x.kind === 'know').guess, /lost a bet/); await act({ question: q.key, text: q.answers[0].text });
  assert.equal((await marked(c.bet)).answers[0].said, `T${KNOW.slice(1)}.`); await act({ question: q.key, text: WAGER });
  const { answers } = await marked(c.bet); assert.deepEqual(answers.map((a) => a.said), [WAGER], 'the newest alone');
  const m = (await read('cut0://turns/lake')).moments.find((x) => x.asset === c.bet); assert.equal(m.person_says[0].said, WAGER);
  await act({ question: q.key, take_back: true }); assert.deepEqual((await marked(c.bet)).answers, []); assert.equal((await marked(c.bet)).known.person, false); assert.equal((await ofKind('know')).key, q.key, 'and it is open again');
  await act({ question: q.key, take_back: true }, 409); await act({ question: 'q0000000000000000', text: 'no' }, 404); await act({ question: q.key }, 422); await act({ question: q.key, text: '   ' }, 422);
});

test('who somebody is stands for every clip they are in and in the lines, and is private as a name is', async () => {
  const q = await ofKind('person'); await act({ question: q.key, text: 'Uncle Bo' }); assert.equal(await ofKind('person'), null);
  const lines = (await boardGet(d, '/api/board/story/happenings?project=lake')).json.happenings.flatMap((h) => h.clips).filter((x) => [c.red, c.red2, c.red3].includes(x.asset)).map((x) => x.what); assert.deepEqual(new Set(lines), new Set(['Uncle Bo waves from the shore']));
  assert.equal((await marked(c.red2)).answers[0].said, 'Uncle Bo'); assert.equal((await marked(c.red2)).known.person, false, 'it says nothing of what happens there'); assert.doesNotMatch(JSON.stringify(await read(`cut0://asset/${c.red}`)), /Uncle Bo/);
  await act({ question: q.key, take_back: true }); assert.equal((await ofKind('person')).key, q.key);
});

test('an agent can add one, once for the same question, and it comes before the others', async () => {
  const fact = (asset) => ({ asset, from_s: 1, to_s: 3, kind: 'question', label: 'Which of the two boats is yours?', value: { answers: ['The green one', 'The white one'] } });
  await ask('propose', { project: 'lake', range_facts: [c.clear, c.idle].map(fact) });
  const [q] = (await page()).questions; assert.equal(q.kind, 'agent'); assert.equal(q.asked_by, 'cutter'); assert.deepEqual(q.clips.map((x) => x.asset).sort(), [c.clear, c.idle].sort()); assert.deepEqual(q.answers.map((a) => a.text), ['The green one', 'The white one']);
  assert.doesNotMatch(JSON.stringify(await ask('find', { project: 'lake', phrasings: ['which boat is yours'] })), /Which of the two/, 'a question is nothing that was seen');
  await act({ question: q.key, text: 'The green one' }); for (const asset of [c.clear, c.idle]) assert.match((await read(`cut0://asset/${asset}`)).person_says[0].said, /green/);
});

test('no more than five are offered in half a day, and the others are there for who asks for more', async () => {
  store.createProject(DAEMON, { id: 'long', title: 'Long' }); const clip = (n, more = {}) => madeClip(store, 'long', { n: 100 + n, at: `2024-08-0${n + 1}T10:00:00+02:00`, ...more });
  for (let n = 0; n < 5; n++) clip(n, { said: [[2, 'speaker-1', `the pelican swallowed lantern ${n}`, { alike: 0.3, over_db: 20 }]], heard: [[4.6, 6.6, 'laughter', 0.9]], people: 4 });
  for (let n = 5; n < 8; n++) seenMoving(store, 'long', clip(n), [[0, 12]], [{ before: { from_s: 1, to_s: 4, what: 'a man stands there' }, turn: { from_s: 4, to_s: 5, at_s: 4.5, at_by: 'measured', what: 'he bows' }, after: { from_s: 5, to_s: 8, what: 'they laugh' }, who: ['man'], reaction: 'they laugh', kind: 'joke', know_first: `he lost a bet about lantern ${n}`, said: [], heard: false }]);
  let p = await page('long'); assert.deepEqual([p.questions.length, p.waiting], [5, 2], 'and of one kind no more than four'); assert.equal((await waits('long')), 5); for (const q of p.questions.slice(0, 3)) await act({ question: q.key, skip: true }, 201, 'long');
  p = await page('long'); assert.equal(p.questions.length, 2); assert.equal(await waits('long'), 2, 'an agent hears of the same'); p = await page('long', '&more=1'); assert.deepEqual([p.questions.length, p.waiting], [4, 0]);
  assert.equal(offered(store, 'long', { now: Date.now() + 13 * 3600e3 }).questions.length, 4, 'and half a day later all that are left');
});
