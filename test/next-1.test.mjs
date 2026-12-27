// The one order of what waits for the owner (src/board/next.js) and how each thing is read and
// answered (src/board/asking.js): what an agent has stopped for first, then the oldest; a thing with
// no asker or no time left out, and what he holds or asked himself; a question older than the version
// in the film offered nowhere; the next one past the one in his hand, those he passed after the
// others; the corner's words, a name cut after a whole word; and for each kind who asks, what stands
// on 1 and 2, and the owner action each sends. And the first minute (src/board/first-facts.js): the states
// the reads tell apart, the one act of each, and the name and id a first film takes from its folder.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalize, postOf } from '../src/board/model.js';
import { waitingOf, nextOf, nextLabel, sceneOfPost, partOf, NAME_MOST } from '../src/board/next.js';
import { wordsOf, changeWords } from '../src/board/asking.js';
import { factsOf, firstOf, filmFrom, pathOf, fieldOf, ACTS } from '../src/board/first-facts.js';
import { waitingFilm, agoIso, THINGS, LONG_QUESTION } from './next-made.mjs';

const TITLE = 'A made-up trip';
// The made-up film as the board holds it: its story normalized, its posts read, its parts in order.
function read(f) {
  const film = normalize(f.story);
  const parts = film.root.children.map((node) => ({ id: node.id, node }));
  const posts = f.posts.map(postOf).map((p) => ({ ...p }));
  for (const p of posts) p.at = sceneOfPost(film, parts, p);
  return { film, parts, runs: f.runs, posts, listens: f.listens, title: TITLE };
}
const waits = (n, change = () => {}) => { const f = waitingFilm(n); change(f); const r = read(f); return { f, ...r, list: waitingOf(r) }; };
const labels = (list) => list.map(nextLabel);

test('the order: what an agent has stopped for, then the oldest', () => {
  const { list } = waits(7);
  assert.deepEqual(list.map((x) => [x.kind, x.place, x.stopped]), [
    ['hold', 'Valley', true], ['plan', 'Rain on the road', true],
    ['question', 'Ridge at sundown', false], ['question', 'Harbour', false], ['change', 'Ferry', false], ['post', 'Market days', false], ['post', 'Slowly down the coast', false],
  ]);
  for (const group of [list.filter((x) => x.stopped && x.kind !== 'plan'), list.filter((x) => !x.stopped)]) {
    const times = group.map((x) => Date.parse(x.time));
    assert.deepEqual(times, [...times].sort((a, b) => a - b), 'each the oldest first');
  }
  const all = waits(20).list;
  assert.equal(all.length, THINGS.length);
  assert.equal(all.length, 20);
  assert.deepEqual(all.map((x) => x.stopped), [...all.map((x) => x.stopped)].sort((a, b) => b - a), 'nothing that can go on stands before what cannot');
  assert.equal(new Set(all.map((x) => x.key)).size, 20, 'each once');
  assert.deepEqual(waits(0).list, []);
  assert.equal(nextOf(waits(0).list), null);
});

test('nothing is made up: no asker or no time, and it is left out', () => {
  const q = (f) => f.part('p5').choices.find((c) => c.id === 'd1');
  assert.equal(waits(1).list.length, 1);
  assert.equal(waits(1, (f) => { delete q(f).by; }).list.length, 0, 'no asker');
  assert.equal(waits(1, (f) => { q(f).time = null; }).list.length, 0, 'no time');
  assert.equal(waits(1, (f) => { q(f).by = { owner: true }; }).list.length, 0, 'his own question');
  assert.equal(waits(1, (f) => { q(f).status = 'picked'; }).list.length, 0, 'answered');
  assert.equal(waits([1], (f) => { f.part('p3').choices[0].options.at(-1).held_by = { owner: true }; }).list.length, 0, 'a version he holds himself');
  assert.equal(waits([3], (f) => { f.posts[0].by = null; f.posts[0].lane = null; }).list.length, 0, 'a post with no author');
  assert.equal(waits([3], (f) => { f.posts[0].by = { lane: 'lane-9', role: null, name: null }; }).list[0].who, 'An agent', 'an agent with no role named is An agent');
});

test('a question older than the version it is about is offered nowhere and still read at its part', () => {
  const { list } = waits(1, (f) => { const v = f.part('p5').choices[0].options.find((o) => o.current) ?? f.part('p5').choices[0].options[0]; v.time = agoIso(2); });
  assert.deepEqual(list.map((x) => [x.kind, x.part, x.stale]), [['question', 'p5', true]]);
  assert.equal(nextOf(list), null);
  assert.match(wordsOf(list[0]).who, /^Sound, 5 h ago, before the version in the film$/);
});

test('the next one: not the one in hand, those passed after the others', () => {
  const { list } = waits(7);
  const passed = new Set();
  const seen = [];
  let inHand = null;
  for (let i = 0; i < 7; i++) { const x = nextOf(list, { inHand, passed }); if (inHand) passed.add(inHand); seen.push(x.key); inHand = x.key; }
  assert.deepEqual(seen, list.map((x) => x.key), 'one after the other, in order');
  assert.equal(nextOf(list, { inHand, passed: new Set(list.map((x) => x.key)) }).key, list[0].key, 'all passed: the first again');
  // Something an agent stops for now comes before all he has not passed.
  const more = waits(7, (f) => f.hold('p1', 'b101', { held: 'Is the dawn held long enough?', held_by: { lane: 'lane-9', role: 'cut', name: 'Cut' }, held_time: agoIso(0.01), held_options: [] })).list;
  assert.equal(nextOf(more, { inHand: list[2].key, passed: new Set([list[0].key, list[1].key]) }).place, more.find((x) => x.version === 'b101').place);
});

test('the corner names the act and the place, cut after a whole word', () => {
  const say = (act, place) => nextLabel({ act, place });
  assert.equal(say('answer', 'Harbour'), 'Answer Harbour');
  assert.equal(say('look', 'Ridge walk'), 'Look at Ridge walk');
  assert.equal(say('confirm', 'Ferry'), 'Confirm Ferry');
  assert.equal(say('answer', 'The long drive north to the hills'), 'Answer The long drive north…');
  assert.equal(say('answer', 'Abcdefghijklmnopqrstuvwxyz'), 'Answer Abcdefghijklmnopqrstuv…', 'one long word is cut where it must be');
  for (const n of [1, 7, 20]) for (const l of labels(waits(n).list)) {
    assert.ok(l.replace(/^(Answer|Look at|Confirm) /, '').length <= NAME_MOST + 1, l);
    assert.doesNotMatch(l, /\d/, 'never a number');
  }
});

test('each kind: who asks, what stands on 1 and 2, and what each sends', () => {
  const { list, film, f } = waits(10);
  const plans = new Map([['run-9', { lines: ['Cut the second shower', 'End on the dry road'], estimate: 'It usually takes about 4 min.' }]]);
  const of = (kind, act) => wordsOf(list.find((x) => x.kind === kind && (!act || x.act === act)), { project: 'film', film, plans });
  const sends = (w) => w.answers.map((a) => a.send);

  const q = wordsOf(list.find((x) => x.place === 'Harbour'), { project: 'film', film });
  assert.equal(q.who, 'Sound, 5 h ago');
  assert.deepEqual(q.answers.map((a) => a.label), ['Yes, over the dark water', 'No, only once the engines stop']);
  assert.deepEqual(sends(q), ['d1-1', 'd1-2'].map((option) => ({ op: 'story_pick', project: 'film', choice: 'd1', option })));
  assert.equal(wordsOf(list.find((x) => x.place === 'Ridge at sundown'), { film }).question, LONG_QUESTION, 'a long question whole');

  const hold = of('hold');
  assert.match(hold.who, /^Pacing, stopped for this 1 h ago$/);
  assert.deepEqual(sends(hold), ['o1', 'o2'].map((option) => ({ op: 'hold_answer', project: 'film', branch: 'b303', option })));
  assert.deepEqual([hold.other.lift.send.op, hold.other.decline.send.op], ['hold_lift', 'hold_decline']);
  assert.deepEqual([hold.words, hold.write('Neither')], ['answer', { op: 'hold_answer', project: 'film', branch: 'b303', text: 'Neither' }], 'or in his own words');

  const plan = of('plan');
  assert.match(plan.who, /^Edit agent, stopped for this, started /);
  assert.deepEqual(plan.lines, ['Cut the second shower', 'End on the dry road', 'It usually takes about 4 min.']);
  assert.deepEqual(sends(plan), [{ op: 'run_go', run: 'run-9' }, { op: 'run_decline', run: 'run-9' }]);

  const change = of('change');
  assert.equal(change.question, 'Rename Ferry to The crossing');
  assert.deepEqual(sends(change), ['accept', 'decline'].map((answer) => ({ op: 'scene_answer', project: 'film', proposal: 'sp1', answer })));

  const pick = wordsOf(list.find((x) => x.of.id === 'p31'), { film });
  assert.equal(pick.words, 'answer');
  assert.deepEqual(sends(pick).slice(0, 2), ['a', 'b'].map((option) => ({ op: 'answer', post: 'p31', option })));
  const text = wordsOf(list.find((x) => x.of.id === 'p33'), { film });
  assert.deepEqual([text.answers, text.words], [[], 'answer'], 'a question with no answers given is answered in his words');

  // What an agent passed on from his chat says so, and his number makes it his own.
  const passed = of('post', 'confirm');
  assert.match(passed.who, /^\w+ passed on your answer, 2 h ago$/);
  const mine = passed.answers.filter((a) => /^Confirm: /.test(a.label));
  assert.equal(mine.length, 1);
  assert.deepEqual(mine[0].send, { op: 'confirm', post: 'p32', event: f.posts.find((p) => p.id === 'p32').answers[0].id });

  const listen = of('listen');
  assert.equal(listen.question, 'Let cut0 listen to Rain on a tin roof on video.example?');
  assert.deepEqual(sends(listen), [{ op: 'listen_go', listen: 'l1' }, { route: '/api/owner/listen/stop', body: { listen: 'l1' } }]);
});

test('a ruling an agent passed on waits as that', () => {
  const { list, film } = waits(1, (f) => { const q = f.part('p5').choices.find((c) => c.id === 'd1'); Object.assign(q, { status: 'relayed', relayed: { by: { lane: 'lane-story', role: 'story', name: 'Story' }, time: agoIso(1), text: 'over the dark water' } }); q.options[0].status = 'picked'; });
  assert.deepEqual([list[0].act, nextLabel(list[0])], ['confirm', 'Confirm Harbour']);
  const w = wordsOf(list[0], { project: 'film', film });
  assert.equal(w.who, 'Story passed on your answer, 1 h ago');
  assert.equal(w.said, '“over the dark water”');
  assert.deepEqual([w.answers[0].label, w.answers[0].send.op, w.answers[0].done], ['Confirm: Yes, over the dark water', 'story_pick', 'Yes, over the dark water']);
});

test('where a post is about: the part it names, its section, its time, else the film', () => {
  const { film, parts } = waits(0);
  assert.equal(sceneOfPost(film, parts, { scene: 'p5' }), 'p5');
  assert.equal(sceneOfPost(film, parts, { section: 'HARBOUR' }), 'p5');
  assert.equal(sceneOfPost(film, parts, { film_t: parts[2].node.in + 0.5 }), parts[2].id);
  assert.equal(sceneOfPost(film, parts, { scene: 'gone' }), null);
  assert.equal(sceneOfPost(film, parts, {}), null);
  assert.equal(partOf(film, parts, 'gone'), null);
  assert.equal(partOf(film, parts, 'p5'), 'p5');
});

test('a suggested rule comes after everything else, and says nobody when the read names nobody', () => {
  const rule = { project: 'film', waiting: 3, since: agoIso(900), next: { id: 'y7', text: 'No shot under 1.5 seconds in the opening' } };
  const r = read(waitingFilm(7));
  // Two cuts went out since: what was asked before them waits no more; with one it does, as it may be about that one.
  const all = waitingOf(r);
  const late = new Date(Math.max(...all.map((x) => Date.parse(x.time))) + 60000).toISOString();
  const later = new Date(Date.parse(late) + 60000).toISOString();
  assert.deepEqual(waitingOf({ ...r, cuts: [late] }).map((x) => x.stale), all.map((x) => x.stale));
  assert.ok(waitingOf({ ...r, cuts: [later, late] }).every((x) => x.stale));
  const list = waitingOf({ ...r, rule });
  assert.deepEqual(list.map((x) => x.key), [...waitingOf(r).map((x) => x.key), 'rule:y7'], 'last, though the oldest');
  const x = list.at(-1);
  assert.deepEqual([x.part, x.who, x.stopped, nextLabel(x)], [null, null, false, 'Look at a suggested rule']);
  assert.equal(wordsOf(x).question, rule.next.text);
  assert.equal(waitingOf({ ...r, rule: { ...rule, next: { ...rule.next, by: { name: 'Story' } } } }).at(-1).who, 'Story');
  for (const none of [null, {}, { waiting: 0, since: null, next: null }, { ...rule, since: null }, { ...rule, next: { id: 'y7' } }]) assert.equal(waitingOf({ ...r, rule: none }).length, 7);
});

test('what a new version broke of his comes after everything an agent asks and before a suggested rule', () => {
  const f = waitingFilm(7);
  f.breaks('p7', 'b401');
  const r = { ...read(f), keeps: f.keeps, read: f.story, rule: { waiting: 1, since: agoIso(90), next: { id: 'y7', text: 'No shot under a second' } } };
  const list = waitingOf(r);
  assert.deepEqual(list.slice(-2).map((x) => [x.kind, x.place, x.stopped]), [['kept', 'Market days', false], ['rule', 'A suggested rule', false]], 'one thing a version, after the seven, though it is older');
  assert.equal(list.length, 9);
  const x = list.at(-2);
  assert.deepEqual([x.version, x.who, nextLabel(x)], ['b401', 'Story', 'Look at Market days']);
  const w = wordsOf(x, { project: 'film', film: r.film });
  assert.deepEqual([w.question, w.said], ['A kept shot is gone: The gull on the rail', '\u201cit turns its head\u201d']);
  const first = r.film.byId.get('p7').versions.find((v) => v.branch === 'b402').label;
  const last = r.film.byId.get('p7').versions.find((v) => v.branch === 'b401').label;
  assert.equal(w.more, `${last} also changes the part you locked as ${first}.`);
  assert.deepEqual(w.answers.map((a) => a.send), [
    [{ op: 'ask_agent', project: 'film', shot_back: { version: 'b401', check: 'q7' }, text: `Put back shot 2 of ${first}, which ${last} lost.` }], [{ op: 'keep', project: 'film', let_go: 'q7' }]]);
  // The kept shot let go, the lock is what is left; asked back, an agent has it and nothing is offered.
  const of = (change) => waitingOf({ ...r, ...change }).filter((y) => y.kind === 'kept' || y.kind === 'lock');
  const [lock] = of({ keeps: { ...f.keeps, kept_shots: [] } });
  assert.equal(wordsOf(lock, { project: 'film', film: r.film }).question, `This changes the part you locked as ${first}: 3 changed: 1 gone, 2 new`);
  assert.deepEqual(wordsOf(lock, { project: 'film', film: r.film }).answers.map((a) => [a.label, [a.send].flat()[0].op]), [['Lock this version instead', 'lock'], ['Unlock the part', 'lock'], ['Drop this version', 'verdict']]);
  assert.deepEqual(of({ asks: [{ id: 'k1', status: 'open', scene: 'p7', shot_back: { clip: 'a7', in_s: 2, out_s: 5 } }] }), []);
  assert.deepEqual([of({ keeps: null }), of({ keeps: { kept_shots: [{ ...f.keeps.kept_shots[0], broken_in: [] }], locked_parts: [] } })], [[], []], 'an older cut0, and a version that is not the newest');
  const raw = f.part('p7').choices[0].options.find((o) => o.branch === 'b401').keeps.broken[0];
  Object.assign(raw, { state: 'shortened', lost_s: 0.5, lost_start_s: 0, lost_end_s: 0.5 });
  assert.equal(wordsOf(of({})[0], { project: 'film', film: r.film }).question, 'A kept shot is shorter: The gull on the rail, 0.5 s at its end');
  assert.deepEqual([changeWords({ action: 'divide', at: 'p7', at_s: [] }, r.film), changeWords({ action: 'film', parts: 1 }, r.film), changeWords({ action: 'film', parts: 4 }, r.film)], ['Divide Market days into 1 part', 'Lay out the film in 1 part', 'Lay out the film in 4 parts']);
  // One he gave a verdict on, or chose, is settled.
  const v = r.film.byId.get('p7').versions.find((y) => y.branch === 'b401');
  for (const settled of [{ verdict: { status: 'keep', by: 'you' } }, { status: 'picked' }, { state: 'superseded' }, { owner: true }]) { const was = { ...v }; Object.assign(v, settled); assert.deepEqual(of({}), []); Object.assign(v, was); }
});

test('the first minute: each state the reads tell apart, and its one act', () => {
  const folder = (state, more = {}) => ({ path: '/made/up', ingest: { state, line: 'Finding clips', steps: { finished: 0, total: 0 }, ...more } });
  const at = (assets, folders = [], more = {}) => firstOf(factsOf({ project: 'trip', state: { projects: [{ id: 'trip', assets }] }, folders: { folders }, ...more }));
  const is = (x, state, act) => assert.deepEqual([x.state, x.act], [state, act]);
  is(firstOf(factsOf()), 'nothing', 'add');
  is(firstOf(factsOf({ project: 'trip', state: { projects: [] } })), 'nothing', 'add');
  is(at({}), 'nothing', 'add');
  is(at({}, [folder('finding')]), 'finding', null);
  assert.equal(at({}, [folder('finding')]).line, 'Finding clips');
  const none = at({}, [folder('done', { line: 'Nothing read in', wrong: 'No clips were found in the folder.' })]);
  is(none, 'wrong', 'add');
  assert.deepEqual([none.note, none.fault, none.path], ['No clips were found in the folder.', true, '/made/up']);
  const reading = at({ video: 3 }, [folder('reading', { line: 'Reading in, 4 percent', waiting: 'This Mac is busy now.', steps: { total: 9 } })]);
  is(reading, 'reading', 'connect');
  assert.deepEqual([reading.note, reading.fault], ['This Mac is busy now.', false]);
  is(at({ video: 3 }, [folder('done')]), 'ready', 'connect');
  assert.equal(at({ video: 3 }, [folder('done', { wrong: 'No clips were found in the folder.' })]).note, null, 'footage there: a folder that gave none is not news');
  assert.equal(at({ video: 3 }, [folder('done', { wrong: '1 step failed.', steps: { total: 9 } })]).note, '1 step failed.');
  // A folder where something failed is tried again first when what stopped it is put right, or is a
  // tool without which nothing can be looked at; any other step that failed leaves footage to cut from.
  const failed = (why, more = {}) => folder('partly', { wrong: 'Steps failed.', steps: { total: 9, failed: 4 }, problems: [{ why, ready: false, fault: true, steps: 4, ...more }] });
  is(at({ video: 3 }, [failed('ffmpeg')]), 'ready', 'again');
  assert.deepEqual([at({ video: 3 }, [failed('ffmpeg')]).note, at({ video: 3 }, [failed('ffmpeg')]).path], ['Steps failed.', '/made/up']);
  is(at({ video: 3 }, [failed('macos')]), 'ready', 'connect');
  is(at({ video: 3 }, [failed('macos', { ready: true })]), 'ready', 'again');
  is(at({ video: 3 }, [failed('damaged', { fault: false })]), 'ready', 'connect');
  is(at({}, [failed('ffprobe')]), 'wrong', 'again');
  is(at({ video: 3 }, [failed('ffmpeg'), folder('reading', { steps: { total: 9 } })]), 'reading', 'connect');
  const chat = { connected: [{ lane: 'lane-story', by: { name: 'Story' } }], lanes: { lanes: [{ lane: 'lane-story', last_call: null }] } };
  is(at({ video: 3 }, [], chat), 'ready', 'premise');
  is(at({ video: 3 }, [], { ...chat, premise: { text: 'An island before the rain.' } }), 'ready', 'ask');
  is(at({ video: 3 }, [], { ...chat, premise: { text: 'An island before the rain.' }, asks: [{ text: 'Two minutes', status: 'open' }] }), 'ready', null);
  is(at({ video: 3 }, [], { ...chat, premise: { text: 'An island before the rain.' }, asks: [{ text: 'Shorter', scene: 'p1' }] }), 'ready', 'ask');
  assert.ok(Object.values(ACTS).every((t) => t.length <= NAME_MOST));
  // Two chats: the one last heard from is the one a first cut is asked of, and it is named.
  const two = factsOf({ connected: [{ lane: 'lane-a', by: { name: 'Story' } }, { lane: 'lane-b', by: { name: 'Sound' } }, { lane: 'lane-c', by: {} }], lanes: { lanes: [{ lane: 'lane-a', last_call: agoIso(3) }, { lane: 'lane-b', last_call: agoIso(1) }] } });
  assert.deepEqual(two.chats.map((c) => c.name), ['Sound', 'Story', 'A chat']);
  assert.equal(fieldOf('ask', two), 'What Sound should cut first');
});

test('a first film takes its folder\'s name, and an id no film has', () => {
  assert.deepEqual(filmFrom('/Volumes/Made up/Coast trip/'), { title: 'Coast trip', id: 'coast-trip' });
  assert.equal(filmFrom('/a/Coast trip', ['coast-trip', 'coast-trip-2']).id, 'coast-trip-3');
  assert.equal(filmFrom('/a/Été à la mer!').id, 'ete-a-la-mer');
  assert.deepEqual(filmFrom('/a/海辺'), { title: '海辺', id: 'film' });
  assert.equal(filmFrom('/a/海辺', ['film']).id, 'film-2');
  for (const name of ['-- x --', '.hidden', `${'long name '.repeat(30)}`, '100%', 'A']) {
    const { id, title } = filmFrom(`/a/${name}`, []);
    assert.match(id, /^[a-z0-9][a-z0-9._-]{0,63}$/, name);
    assert.ok(title && title.length <= 200);
  }
  assert.equal(pathOf("  '/a/Coast trip' "), '/a/Coast trip');
  assert.equal(pathOf('"/a/Coast trip"'), '/a/Coast trip');
  assert.equal(pathOf("/a/Ann's trip"), "/a/Ann's trip");
});
