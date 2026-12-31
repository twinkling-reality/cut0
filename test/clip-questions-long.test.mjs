// What cut0 asks about a film as large as a real one (clip-questions-long.mjs): the six things worth asking are among the few it asks, small
// talk and what a model fills the place with are not, nothing is asked twice in one, and a change to the film costs no wait.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { FEW, MOST_OPEN, offered, openFor, openQuestions } from '../src/clip-questions/open.mjs';
import { answersOf } from '../src/clip-questions/answers.mjs';
import { waitsTold } from '../src/clip-questions/told.mjs';
import { happensTo, particular, passesBy, telling, unsettled } from '../src/clip-questions/worth.mjs';
import { readHappenings } from '../src/happenings.mjs';
import { DAEMON, agentActor, extractorActor } from '../src/store.mjs';
import { listen, madeLong } from './clip-questions-long.mjs';
import { seenMoving } from './clip-questions-made.mjs';
import { boardGet, ownerPost, startTestDaemon } from './helpers.mjs';
import { madeClip } from './moments-made.mjs';

let d; let store; let made; const OWNER = { owner: true, seen: () => true, shown: () => true };
before(async () => {
  d = await startTestDaemon('clip-questions-long', { workFolders: false, claudeCode: false, fcpWatch: false }); store = d.store; await d.ingest.stop(); made = madeLong(store, 'long');
  const r = await ownerPost(d, 'story_pick', { project: 'long', choice: `versions:${store.getBranch(made.version).scene}`, option: made.version }); assert.ok(r.status < 300, r.text);
});
after(() => d?.stop());

test('of 3,500 clips the six that are worth asking about are among at most ten, and the rest are few', async (t) => {
  const open = openQuestions(store, 'long'); const at = (name) => open.findIndex((q) => q.clips.some((c) => (name === 'who is always there' ? made.people.get(c.asset) === 'p1' && q.kind === 'person' : c.asset === made.plants[name])));
  t.diagnostic(open.map((q, i) => `${i + 1} ${q.kind}: ${q.quote ?? q.answers[0]?.text ?? q.question}`).join('\n'));
  for (const name of Object.keys(made.plants)) assert.ok(at(name) >= 0, `${name} is not asked about`);
  assert.ok(open.length <= MOST_OPEN, String(open.length)); assert.ok(open.length - Object.keys(made.plants).length <= 4);
  assert.ok(open.every((q) => q.kind === 'person' || q.clips.length === 1), 'only the same person is asked of several clips');
  const page = (await boardGet(d, '/api/board/clip-questions?project=long')).json; assert.equal(page.questions.length, FEW); assert.ok(page.waiting <= MOST_OPEN - FEW);
  assert.equal(openFor(store, 'long', OWNER).length, FEW, 'an agent hears of the same few'); assert.equal(waitsTold(store, 'long', OWNER).waits_for_person.open, FEW);
});

// The time of the daemon's own thread, which is the same however much else the Mac has to do.
const spent = (work) => { const was = process.threadCpuUsage(); work(); const now = process.threadCpuUsage(was); return (now.user + now.system) / 1000; };
test('after a change to the film the questions are there again in under a tenth of a second', (t) => {
  openQuestions(store, 'long'); const took = made.cut.slice(0, 7).map((asset) => { listen(store, 'long', asset); return spent(() => openQuestions(store, 'long')); }).sort((a, b) => a - b);
  t.diagnostic(`with all it reads: ${took.map(Math.round).join(', ')} ms`); assert.ok(took[3] < 100, `${took[3]} ms`);
  // What every page reads of the film has its own cost: this is what the questions add to it.
  const own = made.cut.slice(7, 16).map((asset) => { listen(store, 'long', asset); readHappenings(store, 'long'); return spent(() => openQuestions(store, 'long')); }).sort((a, b) => a - b);
  t.diagnostic(`of its own: ${own.map(Math.round).join(', ')} ms`); assert.ok(own[4] < 50, `${own[4]} ms`);
});

test('what stands just below the bar is not asked, and a film with nothing better is asked nothing', () => {
  store.createProject(DAEMON, { id: 'near', title: 'Near' }); const LOW = { alike: 0.3, over_db: 18 }; const laugh = (from = 5, to = 7.5) => [[from, to, 'laughter', 0.95]]; let n = 70000;
  const clip = (more) => madeClip(store, 'near', { n: ++n, at: new Date(Date.UTC(2024, 5, 1) + (n - 70000) * 864e5).toISOString(), people: 5, ...more }); const line = (text, clear = LOW) => [[2, 'speaker-1', text, clear]];
  for (let i = 0; i < 3; i++) clip({ said: line('are you ready now guys'), heard: laugh() });
  clip({ said: line('the goose stole his passport'), heard: laugh(), people: 1 }); clip({ said: line('the goose stole his passport'), heard: laugh(9, 11.5) }); clip({ said: line('the goose stole his passport', { alike: 0.9, over_db: 2 }), heard: laugh() }); clip({ said: line('the goose stole his passport') });
  const twice = clip({ said: line('the goose stole his passport'), heard: laugh() }); store.observe(store.startRun(extractorActor('speech', 'made', '2'), 'near', { asset: twice }), [{ name: 'speech.text', class: 'P', about: { asset: twice, in: '2', out: '3.56', in_s: 2, out_s: 3.56 }, value: { text: 'the goose stole his passport', words: [], speaker: 'speaker-1', clear: LOW } }, { name: 'speech.also', class: 'P', about: { asset: twice }, value: { lines: [[2, 3.56, 'a goose stole his passport']] } }]);
  const m = (know_first, kind = 'joke') => ({ before: { from_s: 1, to_s: 4, what: 'a man stands there' }, turn: { from_s: 4, to_s: 5, at_s: 4.5, at_by: 'measured', what: 'he splashes the others' }, after: { from_s: 5, to_s: 8, what: 'they laugh' }, who: ['man'], reaction: 'they laugh', kind, know_first, said: [], heard: false });
  for (const know of ['The splashing is a playful gesture', 'they are friends', 'It is a tradition']) seenMoving(store, 'near', clip({}), [[0, 12]], [m(know)]);
  assert.deepEqual(openQuestions(store, 'near').map((q) => [q.kind, q.quote ?? q.answers[0]?.text]), []); assert.deepEqual(waitsTold(store, 'near', OWNER), {});
  // The same words in two clips are two moments, and two questions.
  const two = [0, 1].map(() => clip({ said: line('the goose stole his passport'), heard: laugh() })); assert.deepEqual(openQuestions(store, 'near').map((q) => q.clips.map((c) => c.asset)).flat().sort(), two.sort()); assert.equal(offered(store, 'near').questions.length, 2);
  // One that was skipped when such words in several clips were still one question stays away, though it has another key now.
  const [q] = openQuestions(store, 'near'); store.db.prepare("INSERT INTO main.clip_answers VALUES (999999999, 'near', ?, 'skip', 'qbefore', ?, 'D')").run(new Date().toISOString(), JSON.stringify({ question: q.question, kind: q.kind, known: q.known, clips: q.clips.map(({ asset, in_s, out_s }) => ({ asset, in_s, out_s })) }));
  listen(store, 'near', two[0]); assert.deepEqual(openQuestions(store, 'near').map((x) => x.key), [openQuestions(store, 'near')[0].key]); assert.notEqual(openQuestions(store, 'near')[0].key, q.key);
});

test('a thing is asked about only where something happens to it in several happenings, with three clips at most', async () => {
  store.createProject(DAEMON, { id: 'things', title: 'Things' }); const looker = agentActor('looker', { tool: 'test' }); const tells = ['P1 gives P2 the brass lantern', 'the brass lantern is lost in the snow', 'everybody laughs at the lantern', 'P2 passes the lantern to a child', 'somebody holds the lantern'];
  tells.forEach((what, i) => {
    const asset = madeClip(store, 'things', { n: 80000 + i, at: new Date(Date.UTC(2024, 6, 1 + i, 10)).toISOString() }); const h = readHappenings(store, 'things').happenings.find((x) => x.clips.some((c) => c.asset === asset)).id;
    store.addRangeFact(looker, 'things', { asset, from_s: 0, to_s: 12, kind: 'shot_description', label: `${what}, a man with headphones laughs at his friend`, value: { happening: h, at_s: 4 } });
    store.addHappeningAct(looker, 'things', { act: 'look', happening: h, clips: [asset], comes_back: ['headphones', 'brass lantern'] });
  });
  const open = openQuestions(store, 'things'); assert.deepEqual(open.map((q) => [q.question, q.clips.length]), [['Is there a story to the brass lantern?', 3]]); assert.equal(open[0].about, 'Something happens to it in 4 moments.');
  const r = await ownerPost(d, 'clip_answer', { project: 'things', question: open[0].key, text: 'It was his grandfather\'s' }); assert.equal(r.status, 201, r.text); assert.deepEqual(openQuestions(store, 'things'), [], 'and not again with the clips that were not shown');
});

test('somebody is shown in three clips at most, the clearest first and from different days, and the answer is for all of theirs', async () => {
  store.createProject(DAEMON, { id: 'who', title: 'Who' }); const looker = agentActor('looker', { tool: 'test' }); const ids = [];
  // The three alone in the picture are all of the first day; on the other days more people stand there.
  for (const [i, [day, people]] of [[1, 1], [1, 1], [1, 1], [2, 4], [3, 2], [4, 6]].entries()) ids.push(madeClip(store, 'who', { n: 90000 + i, at: new Date(Date.UTC(2024, 7, day, 6 + i * 3)).toISOString(), people }));
  store.addHappeningAct(looker, 'who', { act: 'person', key: 'p1', looks: 'woman in a red beret', clips: [ids[0]] });
  for (const asset of ids) store.addRangeFact(looker, 'who', { asset, from_s: 0, to_s: 12, kind: 'shot_description', label: 'The woman waves', value: { happening: 'hp0123456789', raw: 'P1 waves', who: ['p1'], at_s: 4 } });
  const [q] = (await boardGet(d, '/api/board/clip-questions?project=who')).json.questions; assert.equal(q.kind, 'person'); assert.equal(q.clips.length, 3); assert.ok(ids.slice(0, 3).includes(q.clips[0].asset)); assert.deepEqual(q.clips.slice(1).map((c) => c.asset), [ids[4], ids[3]]);
  assert.equal(waitsTold(store, 'who', OWNER).waits_for_person.questions[0].clips.length, 3); assert.equal(openFor(store, 'who', OWNER, ids[5]).length, 1, 'and it is open of a clip that is not shown');
  const r = await ownerPost(d, 'clip_answer', { project: 'who', question: q.key, text: 'Aunt Bo' }); assert.equal(r.status, 201, r.text); for (const asset of ids) assert.equal(answersOf(store, 'who', asset, OWNER)[0]?.said, 'Aunt Bo'); assert.deepEqual(openQuestions(store, 'who'), []);
});

test('what is worth asking is told from the words', () => {
  for (const x of ['We are.', 'A date?', 'I feel great.', 'what is that over there', 'you look so happy right now']) assert.ok(telling(x).length < 2, x);
  assert.deepEqual(unsettled({ text: 'the goose stole his passport', clear: { alike: 0.4 } }, 'the goose sold his passport'), ['stol']); assert.deepEqual(unsettled({ text: 'the goose stole his passport', clear: { alike: 0.9 } }), []);
  for (const x of ['The splashing is a playful gesture', 'they are friends', 'he is joking again', 'the group is on a trip', 'People take pictures of beautiful places', 'they have to be careful', 'It is a common Korean gesture', 'She is excited about the food', 'the water is very cold', null, '']) assert.equal(particular(x), null, String(x));
  assert.equal(particular('he fell off the same rock the day before'), 'an earlier event'); assert.equal(particular('he lost a bet about the shoe'), 'an earlier event'); assert.equal(particular('the boat is called after Hildegard'), 'a name'); assert.equal(particular('whoever blinks first has to wash the dishes'), 'a rule');
  for (const x of ['woman walking past', 'man in the background', 'Tourist with a camera', 'a waiter']) assert.ok(passesBy(x), x); assert.ok(!passesBy('woman in a red beret'));
  for (const x of ['she gives him the headphones', 'he loses his headphones', 'the headphones are lost', 'they laugh about the headphones', 'he hands her the white headphones']) assert.ok(happensTo('white headphones', x), x);
  for (const x of ['a man with headphones laughs', 'he gives a thumbs up with headphones on', 'she wears headphones and finds her seat', 'he puts on his headphones', 'they laugh, headphones round the neck', 'he passes a woman wearing headphones', 'she laughs at a man with headphones', '']) assert.ok(!happensTo('headphones', x), x);
});
