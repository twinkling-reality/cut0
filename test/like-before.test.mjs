// What they loved and turned down before, asked for before something is made (src/like-before.mjs): one sentence goes in, and out come the
// loved places it can be built like, what it comes near of what they turned down, and how much stands behind that. People, films and
// words are made up, and no clip is opened.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { Refusal } from '../src/refusal.mjs';
import { DAEMON, agentActor } from '../src/store.mjs';
import { besideOf, comesBack, forBrief, inShort, likeBefore, lovedAndRefused, shortLines } from '../src/like-before.mjs';
import { watchLoved } from '../src/loved.mjs';
import { within } from '../src/own-film.mjs';
import { tryPart } from '../src/kit/try.mjs';
import { ownerPost, startTestDaemon, tmpDir, tool } from './helpers.mjs';
import { listFilm } from './list-film.mjs';

const AGENT = agentActor('harbour-edit');
// A film of 200 s: a beginning, the town, the night, and the way home.
const CUT = { Start: { shots: [['a', 0, 10], ['b', 0, 10]] }, Town: { shots: [['c', 0, 40], ['d', 0, 40]] }, Night: { shots: [['e', 0, 30], ['f', 0, 30]] }, Home: { shots: [['g', 0, 20], ['h', 0, 20]] } };
const WORKS = 'The radio is heard before anything is seen, so the picture answers a question';
const NOWHERE = 'Nothing before the cut leads to what comes after it';
const FLAT = 'The last picture shows one person, and the day was of all of them';

// What they said of this film: an opening they love, three changes that come out of nowhere, two endings, and a yes that says nothing more.
function said(film) {
  const say = (v) => film.relay(v).items[0].id;
  const ref = (reason, place) => film.store.addLevel(AGENT, 'reference', { project: film.project, level: 'work', reason, ai_made: false, place }).id;
  const love = say({ version: 'cut-1', t: '0:02 to 0:12', verdict: 'yes', text: 'I love how the radio opens it' });
  const radio = ref(WORKS, { name: 'The Radio', cut: 'cut-1', from: 2, to: 12, said: [love], steps: [{ t: 2, what: 'Only the radio is heard' }, { t: 6, what: 'The camera comes closer to the window' }], made: { with: 'Blender' } });
  const noes = [
    say({ version: 'cut-1', t: 101, verdict: 'no', text: 'the night comes out of nowhere' }),
    say({ verdict: 'no', text: 'suddenly there is a boat, it comes out of nowhere', topics: ['transition'] }),
    say({ verdict: 'no', text: 'no reason at all to go to the market here', topics: ['transition'] }),
  ];
  const why = ref(NOWHERE, { said: noes });
  const ends = ['the ending is only about one of us', 'an ending with one face on it, come on'].map((text) => say({ verdict: 'no', text, topics: ['ending'] }));
  const flat = ref(FLAT, { said: ends });
  const yes = say({ version: 'cut-1', t: '3:05 to 3:15', verdict: 'yes', text: 'yes, take that one' });
  return { love, radio, noes, why, ends, flat, yes, say, ref };
}
function made(t) {
  const film = listFilm(t, { name: 'like-before', project: 'harbour', title: 'The Harbour' });
  film.send('cut-1', CUT);
  const like = (idea, more = {}, how) => likeBefore(film.store, 'harbour', { idea, ...more }, how);
  return { ...film, ...said(film), like };
}
const ids = (list) => list.map((x) => x.id);

test('an idea for an opening gets the one they loved, with what makes it work, step by step, and no other place of the film', (t) => {
  const f = made(t);
  const out = f.like('The film opens on a window, and a radio plays inside.');
  assert.equal(out.where, 'opening', 'told by the sentence');
  const [one, ...rest] = out.build_it_like;
  assert.equal(rest.length, 0);
  assert.deepEqual([one.id, one.name, one.where, one.what_makes_it_work, one.they_said, one.at, one.made_with], [f.radio, 'The Radio', 'opening', WORKS, ['I love how the radio opens it'], '0:02 to 0:12 of cut-1', 'Blender']);
  assert.deepEqual(one.steps, [{ after_s: 0, what: 'Only the radio is heard' }, { after_s: 4, what: 'The camera comes closer to the window' }], 'by its own seconds');
  assert.match(one.read_by, /not confirmed by them/);
  assert.match(one.watch, new RegExp(`^cut0 kit loved ${f.radio}$`));
  assert.ok(one.shares.includes('radio') && one.shares.includes('window'), String(one.shares));
  assert.deepEqual(out.not_like, [], 'no opening was turned down');
  assert.match(out.how_sure, /^Of openings in this film they turned down 0, praised 1\. Some share words with your idea: /);
  assert.match(out.line, /Closest to what they loved: "The Radio"\. What makes it work: /);
});

test('what they turned down stands together by its reason, once, with the words that come back', (t) => {
  const f = made(t);
  const out = f.like('A change from the town to the night, straight on the drum.');
  assert.equal(out.where, 'change');
  const [one, ...rest] = out.not_like;
  assert.equal(rest.length, 0, 'three noes, one reason');
  assert.deepEqual([one.because, one.times, [...one.ids].sort(), one.they_said.length], [NOWHERE, 3, [...f.noes].sort(), 2]);
  assert.match(one.read_by, /not confirmed by them/, 'an agent read it, they did not say it');
  assert.ok(one.they_said.every((w) => /\(.+\)$/.test(w)), 'each with its day');
  assert.deepEqual(out.comes_back.map((x) => [x.words, x.times]), [['comes out of nowhere', 2]]);
  assert.match(out.line, /What comes back in their noes: "comes out of nowhere" twice\./);
  assert.match(out.line, /do it otherwise, or say when you show it what is different now/);
  // They praised none, and that is said, with no loved place of another kind put in its room.
  assert.deepEqual(out.build_it_like, []);
  assert.match(out.line, /Nothing of this kind was loved yet/);
});

test('a yes that says nothing more is no praise, and is told as what it is', (t) => {
  const f = made(t);
  const out = f.like('The ending: all of them wave from the boat.');
  assert.deepEqual(out.build_it_like.map((x) => [x.id, x.only_a_yes]), [[f.yes, true]]);
  assert.match(out.how_sure, /they turned down 2, said yes to 1, praised none\./);
  assert.equal(out.not_like[0].because, FLAT);
});

test('an idea that names no place is held against all of them, by its words alone', (t) => {
  const f = made(t);
  const near = f.like('Somebody turns a radio on, and everybody looks up.');
  assert.equal(near.where, null);
  assert.deepEqual(ids(near.build_it_like), [f.radio]);
  const far = f.like('Snow falls over a bridge.');
  assert.deepEqual([far.build_it_like, far.not_like], [[], []]);
  assert.match(far.line, /Nothing of this kind was loved yet/);
  // Said to be of a place, it gets what they judged there though no word is shared, and is told so.
  const end = f.like('Snow falls over a bridge.', { where: 'ending' });
  assert.equal(end.not_like.length, 1);
  assert.match(end.how_sure, /None shares a word with your idea: they are only of the same place in a film\./);
});

test('of a film they judged nothing of it says that, and makes up nothing', (t) => {
  const f = made(t);
  f.store.createProject(DAEMON, { id: 'island', title: 'The Island' });
  const out = likeBefore(f.store, 'island', { idea: 'The film opens with a radio.' });
  assert.deepEqual([out.build_it_like, out.not_like, out.comes_back, out.holds], [[], [], [], []]);
  assert.match(out.how_sure, /^They judged no openings of this film yet\./);
  assert.equal(forBrief(f.store, 'island'), null);
  assert.deepEqual(besideOf(f.store, 'island', 'The film opens with a radio.'), []);
});

// ---------- another film of theirs ----------

const keep = (store, of, place) => { const { challenge, events } = store.ownerBegin([{ op: 'keep_for_all', project: of, place }], null); return store.ownerFinish({ challenge, events })[0].ref; };

test('what they keep for all their films is there in the next one, and not which film it is of', (t) => {
  const f = made(t);
  watchLoved({ store: f.store });
  const two = listFilm(t, { name: 'like-before-two', project: 'island', title: 'The Island', store: f.store });
  two.send('cut-1', CUT);
  const idea = 'The film opens with a radio.';
  assert.deepEqual(likeBefore(f.store, 'island', { idea }).build_it_like, [], 'nothing of another film before they say so');
  const kept = keep(f.store, 'harbour', f.radio);
  const out = within(['island'], () => likeBefore(f.store, 'island', { idea, film: 'the harbour' }));
  const [one] = out.build_it_like;
  assert.deepEqual([one.id, one.where, one.from, one.what_makes_it_work], [kept, 'opening', 'another film of theirs, kept for all of them', WORKS]);
  assert.equal(out.in_that_film.id, kept, 'the film they name is found by what they keep of it');
  assert.ok(!JSON.stringify(out.build_it_like).toLowerCase().includes('harbour'), 'without its name');
  // The film named, and nothing of that kind kept of it: the way to it is told, and nothing of that film.
  const end = within(['island'], () => likeBefore(f.store, 'island', { idea: 'All of them in one tent.', where: 'ending', film: 'The Harbour' }));
  assert.equal(end.in_that_film.found, false);
  assert.match(end.in_that_film.line, /Pass on what they said of it with relay, and cut0 finds the place/);
});

test('whoever hears of all films gets the place of the film they named as it stands there', (t) => {
  const f = made(t);
  listFilm(t, { name: 'like-before-three', project: 'island', title: 'The Island', store: f.store }).send('cut-1', CUT);
  const out = likeBefore(f.store, 'island', { idea: 'The film opens with a radio, as in that one.', film: 'The Harbour' });
  assert.deepEqual([out.in_that_film.film, out.in_that_film.id, out.in_that_film.what_makes_it_work], ['The Harbour', f.radio, WORKS]);
});

// ---------- who may hear it ----------

test('what they keep to themselves is in no answer to an agent', (t) => {
  const f = made(t);
  f.store.addPrecedent({ actor: 'owner', type: 'owner' }, 'harbour', { kind: 'rejection', scope: 'item', class: 'P', rejected: [{ option: 'the violin' }], text: 'no violin in the opening, that song is only mine' });
  const reader = { owner: false, seen: (_p, c) => c !== 'P', shown: () => true };
  const idea = 'The film opens with a violin.';
  assert.match(JSON.stringify(f.like(idea)), /violin in the opening/);
  assert.doesNotMatch(JSON.stringify(f.like(idea, {}, { reader })), /violin in the opening|only mine/);
  assert.match(f.like(idea, {}, { reader }).how_sure, /turned down 0/, 'nor is it counted');
});

test('the tool takes one sentence, a place it knows and nothing else', (t) => {
  const f = made(t);
  const ask = (a) => lovedAndRefused({ project: 'harbour', ...a }, { store: f.store });
  const wrong = (a, field, says) => assert.throws(() => ask(a), (e) => e instanceof Refusal && e.problems.some((p) => p.field === field && says.test(p.fix)), field);
  wrong({}, 'idea', /in one sentence/);
  wrong({ idea: 'x'.repeat(601) }, 'idea', /in one sentence/);
  wrong({ idea: 'An ending', where: 'finale' }, 'where', /one of opening, change, ending/);
  wrong({ idea: 'An ending', film: 3 }, 'film', /title of another film/);
  wrong({ idea: 'An ending', color: 'red' }, 'color', /./);
  assert.equal(ask({ idea: '  An ending on the pier.  ', where: null }).project, 'harbour');
});

// ---------- words that come back ----------

test('words come back where several of their sentences have them, also mistyped, and not those of every day', () => {
  const of = (...texts) => texts.map((text, i) => ({ id: `t${i}`, text }));
  assert.deepEqual(comesBack(of('it comes out of nowhere', 'this boat comes out of nowhere too', 'no')).map((x) => [x.words, x.times, x.ids]), [['comes out of nowhere', 2, ['t0', 't1']]]);
  assert.deepEqual(comesBack(of('so random', 'why is it ranodm', 'a random boat')).map((x) => [x.words, x.times]), [['random', 3]]);
  assert.deepEqual(comesBack(of('so random', 'so random', 'So  random')), [], 'said again letter for letter it is once');
  assert.deepEqual(comesBack(of('I hate it', 'hate it', 'I hate this'), {}), [], 'that they do not like it is no reason');
  // What they say as often where they like something says nothing of their noes.
  const noes = of('the music is late', 'music too loud here', 'that music again');
  assert.deepEqual(comesBack(noes).map((x) => x.words), ['music']);
  assert.deepEqual(comesBack(noes, { against: of('love the music', 'more of that music', 'the music is right') }), []);
});

// ---------- a whole film in short ----------

test('a whole film in short: for each place how often, what makes the loved ones work and what the noes have in common', (t) => {
  const f = made(t);
  const short = inShort(f.store, 'harbour');
  assert.deepEqual(short.map((x) => [x.where, x.turned_down, x.yes, x.loved, ids(x.works), ids(x.not)]), [['opening', 0, 0, 1, [f.radio], []], ['change', 3, 0, 0, [], [f.why]], ['ending', 2, 1, 0, [], [f.flat]]]);
  const lines = shortLines(short);
  assert.equal(lines.length, 3);
  assert.ok(lines[0].includes('Opening: turned down 0, praised 1.') && lines[0].includes(WORKS), lines[0]);
  assert.ok(lines[1].includes('turned down 3, praised none.') && lines[1].includes(NOWHERE) && lines[1].includes('3 times'), lines[1]);
  assert.deepEqual([...forBrief(f.store, 'harbour').by_reason].sort(), [...f.noes, ...f.ends].sort());
});

test('before an agent wrote down a reason it is the words that come back, and a place with neither is no news for a page', (t) => {
  const film = listFilm(t, { name: 'like-before-bare', project: 'harbour', title: 'The Harbour' });
  film.send('cut-1', CUT);
  const no = (text, topic) => film.relay({ verdict: 'no', text, topics: [topic] });
  no('it comes out of nowhere', 'transition');
  no('the boat comes out of nowhere too', 'transition');
  no('not like this', 'ending');
  const [change, end] = inShort(film.store, 'harbour');
  assert.deepEqual([change.not, change.comes_back, end.turned_down, end.comes_back], [[], [{ words: 'comes out of nowhere', times: 2 }], 1, []]);
  assert.match(shortLines([change])[0], /In their noes comes back "comes out of nowhere" twice\./);
  assert.deepEqual(forBrief(film.store, 'harbour', { telling: true }).places.map((x) => x.where), ['change']);
});

// ---------- where an agent meets it ----------

const ends = [];
let d, film, token, now;
before(async () => {
  const root = tmpDir('like-before-door');
  d = await startTestDaemon('like-before', { workFolders: false, claudeCode: false, fcpWatch: false, dataDir: path.join(root, 'data') });
  film = listFilm({ after: (x) => ends.push(x) }, { store: d.store, project: 'pier', title: 'The Pier', root: path.join(root, 'pier') });
  film.send('cut-1', CUT);
  now = said(film);
  token = /Bearer (\S+?)"/.exec((await ownerPost(d, 'connect', { project: 'pier' })).json.connect.line)[1];
});
after(async () => { await d.stop(); for (const f of ends) await f(); });
const ask = async (what, args) => { const r = await tool(d, token, what, { project: 'pier', ...args }); assert.ok(r.status < 300, r.text); return r.json; };

test('a chat asks it as a tool, and every chat is told to', async () => {
  const out = await ask('loved_and_refused', { idea: 'The film opens with a radio in a window.' });
  assert.deepEqual([out.project, out.where, ids(out.build_it_like)], ['pier', 'opening', [now.radio]]);
  const r = await tool(d, token, 'loved_and_refused', { project: 'pier' });
  assert.equal(r.status, 422);
  assert.equal(r.json.problems[0].field, 'idea');
});

test('the brief tells a no by the reason it has in common with others, and not again by itself', async () => {
  const rule = (await ask('relay', { verdicts: [{ text: 'never put a clock on the screen', verdict: 'rule' }] })).items[0].id;
  const alone = (await ask('relay', { verdicts: [{ text: 'no balloons', verdict: 'no' }] })).items[0].id;
  const b = await ask('brief', {});
  const told = b.loved_and_turned_down;
  assert.match(told.ask_first, /ask loved_and_refused \{"project": "pier"/);
  assert.deepEqual(told.places.map((x) => x.where), ['opening', 'change', 'ending']);
  const standing = ids(b.standing);
  assert.ok(standing.includes(rule) && standing.includes(alone), 'a rule, and a no that stands alone, are told as ever');
  for (const id of [...now.noes, ...now.ends]) assert.ok(!standing.includes(id), `${id} is told by its reason`);
  assert.match(told.line, /^5 of their noes are told here by the reason they have in common/);
  // None of them is lost: each is named with its reason.
  assert.deepEqual(told.places.flatMap((x) => x.not.flatMap((n) => n.of)).sort(), [...now.noes, ...now.ends].sort());
});

test('a version begun and a question put to them carry what they loved and turned down that is like it', async () => {
  const out = await tryPart(film.root, { part: 'Start', name: 'window', why: 'The film opens with a radio behind a window.', store: d.store, project: 'pier' });
  assert.deepEqual(out.loved_and_refused, [`They loved ${now.radio} "The Radio", an opening. What makes it work: "${WORKS}"`]);
  assert.ok(out.line.includes(out.loved_and_refused[0]), out.line);
  const q = 'Which ending shall it be?';
  const post = await ask('board_post', { kind: 'decision', title: q, key: q, made: { how: 'written', basis: 'judged' }, detail: { type: 'logistics', question: q, options: [{ id: 'a', label: 'One face in the last light', blurb: 'her alone' }, { id: 'b', label: 'The empty pier', blurb: 'nobody' }] } });
  assert.deepEqual(post.loved_and_refused, [`They turned down 2 like it: "${FLAT}"`]);
  // Of an idea that is near nothing they judged no word is said.
  const other = await tryPart(film.root, { part: 'Town', name: 'rain', why: 'Rain on the roofs, so that it smells of water.', store: d.store, project: 'pier' });
  assert.equal(other.loved_and_refused, undefined);
});
