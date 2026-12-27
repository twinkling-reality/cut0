// What the owner has not shared is in no answer an agent gets. A made-up film holds one private text of
// every kind, each with a word of its own (private-made.mjs), and every address, tool and route an
// agent can read is read with keys that may not see them. The addresses come from the lists agents are
// given and from the source, so a new read falls in by itself; all it may need is a value for a name in
// its address that no other read has (every-read.mjs), and the test says so.
import assert from 'node:assert/strict';
import path from 'node:path';
import { test, before, after } from 'node:test';
import { everyRead, given } from './every-read.mjs';
import { mint, ownerPost, startTestDaemon, tool } from './helpers.mjs';
import { CLIPS, P, madeFilm } from './loop-made.mjs';
import { makePrivateFilm, PRIVATE } from './private-made.mjs';
import { tempDir } from './temp-folder.mjs';
import { DAEMON } from '../src/store.mjs';

// The film, and its twin: the same film in which the private texts say other things.
let d, film, twin, every;

const share = async (on, project, words, value) => {
  for (const [name, v] of [['share.speech', words], ['share.private', value]]) {
    const r = await ownerPost(on, 'setting', { project, name, value: v });
    assert.equal(r.status, 201, r.text);
  }
};
const key = (on, lane, project = null, classes = ['D', 'P']) => on.store.mintToken(DAEMON, { lane, scopes: ['read', 'propose'], classes, budget: { calls_per_minute: 100000, ...(project ? { project } : {}) } }).token;
// Who reads: an agent of no film, the lane that made the versions, an agent of this film and of another.
const READERS = { 'an agent of no film': ['stranger'], 'the lane that made the versions': ['maker'], 'an agent of this film': ['inside', 'film'], 'an agent of another film': ['outside', 'other'], 'a chat with work in another film': ['guest'], 'a chat connected to this film': ['chat'] };

before(async () => {
  const dir = tempDir('private-nowhere');
  const start = async (name) => {
    const on = await startTestDaemon(name, { dataDir: path.join(dir, name, 'data'), keyDir: path.join(dir, name, 'keys'), claudeProjects: path.join(dir, 'none') });
    const made = await makePrivateFilm(on, dir, { twin: name === 'twin', faces: true }).catch(async (e) => { await on.stop(); throw e; });
    // Another film shares everything: that says nothing of this one.
    await share(on, 'other', true, true);
    return { ...made, d: on };
  };
  film = await start('film');
  d = film.d;
  twin = await start('twin');
  every = await everyRead(d, film);
});
after(async () => { await d?.stop(); await twin?.d.stop(); });

// The private words in these answers, each with the first three reads that gave it.
function found(answers, kept = null) {
  const out = new Map();
  for (const [asked, text] of answers) for (const w of new Set((text.match(PRIVATE) ?? []).map((x) => x.toLowerCase()))) if (!kept || kept.has(w)) out.set(w, [...(out.get(w) ?? []), asked]);
  return out;
}
const report = (words) => [...words].sort().map(([w, at]) => `${w}: ${at.slice(0, 3).join('  ')}`);
// When something was, as an agent is told it by this Mac's clock: "14:02", "23 Dec, 14:02", "2026-12-23 14:02" (words.mjs clock,
// local-time.mjs). A time in a film has no second figure before the colon while the film is this short.
const BY_THE_CLOCK = /(?:\b\d{4}-\d\d-\d\d |\b\d{1,2} (?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)(?: \d{4})?, )?(?<![\d:.])(?:[01]\d|2[0-3]):[0-5]\d(?!:?\d|\.\d)/g;
// Two answers are the same but for when they were given, the number an answer is known by, which cut0 gave it, and how
// often a ruling was told: the film has more readers than its twin.
const timeless = (text) => text.replace(/(\\?"pushed\\?":)\d+/g, '$1N').replace(/\b(show|send)-[0-9a-f]{16}\b/g, '$1-ID').replace(/"heard":"[0-9a-f-]{36}"/g, '"heard":"ID"').replace(/http:\/\/(127\.0\.0\.1|localhost):\d+/g, 'HERE').replace(/\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?Z/g, 'WHEN').replace(/"([a-z_]*_ms|ms|elapsed_s|load|rate_per_min)":(null|[\d.]+)/g, '"$1":0').replace(BY_THE_CLOCK, 'WHEN');
function apart(one, other) {
  const a = timeless(one), b = timeless(other);
  if (a === b) return null;
  let i = 0;
  while (a[i] === b[i]) i++;
  return `${a.slice(Math.max(0, i - 60), i + 60)}  <>  ${b.slice(Math.max(0, i - 60), i + 60)}`;
}

test('two answers that were given in two minutes, or on two days, are the same, and two that name two places of a film are not', () => {
  assert.equal(apart('saved 00:03.', 'saved 00:04.'), null);
  assert.equal(apart('{"line":"saved 23:59"}', '{"line":"saved 23 Dec, 23:59"}'), null);
  assert.equal(apart('at 2026-12-23 23:59, by', 'at 2026-12-24 00:00, by'), null);
  assert.equal(apart('- t108, 15:00: they picked', '- t108, 15:01: they picked'), null);
  assert.notEqual(apart('at 10:00:05', 'at 10:01:05'), null);
  assert.notEqual(apart('from 0:03 to 0:05', 'from 0:03 to 0:06'), null);
  assert.notEqual(apart('at 0:03.2', 'at 0:03.4'), null);
});

test('nothing private is in any answer to an agent it was not shared with, and no answer tells what was kept', { timeout: 1200000 }, async () => {
  const uris = every.addresses(), asks = every.calls();
  assert.deepEqual([...every.missing], [], 'say in VALUES what these names take, so that the reads that have them are read too');
  const wrong = {};
  for (const [who, [lane, project]] of Object.entries(READERS)) {
    const { answers, broken } = await given(d, key(d, lane, project), uris, asks);
    const other = await given(twin.d, key(twin.d, lane, project), uris, asks);
    assert.ok([...answers.values()].filter((x) => !/"error":"refused"/.test(x)).length > 200, `${who} read too little`);
    // The chat's own program is answered in words, so what it is not told is kept, not unasked.
    if (lane === 'chat') for (const [ask, says] of [['session_brief {"session":"one"}', /cut0 keeps the record of this film/], [`version_faults {"version":"${film.v1}"}`, /cut0 (checked|finds)/], ['turn_news {}', /Decided since/],
      // A name the owner gives somebody is his: the chat has a number.
      ['session_brief {"session":"one"}', /Counted in [^\n]*Person \d in /]]) assert.match(answers.get(ask), says, ask);
    const words = found(answers);
    if (lane === 'maker') for (const w of film.reasons) words.delete(w);
    const own = (text) => (lane === 'maker' ? text.replace(/spoken (loudly|quietly)/g, '') : text);
    const told = [...answers].filter(([asked]) => lane !== 'maker' || !asked.includes('loudly')).map(([asked, text]) => [asked, apart(own(text), own(other.answers.get(asked) ?? ''))]).filter(([, x]) => x).map((x) => x.join(': '));
    if (words.size) wrong[`${who} was given`] = report(words);
    if (told.length) wrong[`${who} can tell the film from its twin`] = told.slice(0, 40);
    if (broken.length) wrong[`${who}: broken reads`] = broken;
  }
  assert.deepEqual(wrong, {});
});

// The same film once its owner shares it. The lane that made the versions reads everything first, so
// that an answer saved for it and given to another shows.
for (const [words, others] of [[true, true], [true, false], [false, true]]) {
  const said = [words && 'what is said', others && 'private records'].filter(Boolean).join(' and ');
  test(`shared ${said} reach the film's agents and those of no film, and neither a key that reads no class P nor an agent of another film`, { timeout: 1200000 }, async () => {
    const keys = (on) => ({ ...Object.fromEntries(Object.entries(READERS).map(([who, [lane, project]]) => [who, key(on, lane, project)])), 'a key that reads no class P': key(on, 'capped', null, ['D']), 'a chat of this film that reads no class P': key(on, 'capped-chat', null, ['D']), 'a key of this film that reads no class P': key(on, 'capped-film', 'film', ['D']) });
    const [mine, theirs] = [keys(d), keys(twin.d)];
    for (const on of [d, twin.d]) await share(on, 'film', words, others);
    const uris = every.addresses(), asks = every.calls();
    const order = ['the lane that made the versions', ...Object.keys(mine).filter((x) => x !== 'the lane that made the versions')];
    const wrong = {};
    for (const who of order) {
      const { answers, broken } = await given(d, mine[who], uris, asks);
      const got = found(answers, film.kinds);
      if (broken.length) wrong[`${who}: broken reads`] = broken;
      // Roles are listed by who was last heard from, so the twin hears from this one too.
      await tool(twin.d, theirs[who], 'brief', { project: 'film' });
      if (who === 'a chat connected to this film' && others) assert.match(answers.get('turn_news {}'), new RegExp(PRIVATE.source), 'its news holds what is shared with it');
      if (['an agent of another film', 'a chat with work in another film', 'a key that reads no class P', 'a key of this film that reads no class P', 'a chat of this film that reads no class P'].includes(who)) {
        if (got.size) wrong[`${who} was given`] = report(got);
        const other = await given(twin.d, theirs[who], uris, asks);
        const told = [...answers].map(([asked, text]) => [asked, apart(text, other.answers.get(asked) ?? '')]).filter(([, x]) => x).map((x) => x.join(': '));
        if (told.length) wrong[`${who} can tell the film from its twin`] = told.slice(0, 40);
      } else if (words && others) {
        const never = [...film.kinds].filter((w) => !got.has(w) && !(film.toOneLane.has(w) && who !== 'the lane that made the versions'));
        if (never.length) wrong[`${who} never got`] = never;
      } else {
        const wide = [...got.keys()].filter((w) => film.ofSpeech.has(w) !== words);
        if (wide.length) wrong[`${who} was given what is not shared`] = report(new Map(wide.map((w) => [w, got.get(w)])));
      }
    }
    assert.deepEqual(wrong, {});
  });
}

// A cut that was sent has a list for each part, under its name: the one kept private stands there too, and in what is said of the
// cut, of its shots, of what was kept and tried in them, and of what the lists that are worked on have of it.
test('the private name of a part is in no answer where a cut that was sent has a list of it, and none tells it from another name', { timeout: 1200000 }, async () => {
  const dir = tempDir('private-cuts');
  const on = [];
  try {
    for (const name of ['one', 'other']) {
      const at = await startTestDaemon(`cuts-${name}`, { dataDir: path.join(dir, name, 'data'), keyDir: path.join(dir, name, 'keys'), claudeProjects: path.join(dir, 'none') });
      on.push({ d: at });
      Object.assign(on.at(-1), await makePrivateFilm(at, dir, { twin: name === 'other', faces: true, cuts: true }));
    }
    const [one, other] = on;
    const cuts = ['harbour-v1', 'harbour-v2'];
    const all = await everyRead(one.d, one, { films: ['film'], more: { cut: cuts, version: cuts, a: [cuts[0]], b: [cuts[1]] } });
    const uris = all.addresses(), asks = all.calls();
    // How often a ruling was told is not the same for both, as they answer many questions at once.
    const plain = (text) => text.replace(/(\\?"times\\?":)\d+/g, '$1N');
    const wrong = {};
    // The chat reads each address as the agent does; what its program hears by itself is its own.
    for (const [who, addresses] of [['an agent of this film', uris], ['a chat connected to this film', ['cut0://so-far/film/shots']]]) {
      const [lane, project] = READERS[who];
      const { answers, broken } = await given(one.d, key(one.d, lane, project), addresses, asks);
      const theirs = (await given(other.d, key(other.d, lane, project), addresses, asks)).answers;
      const words = found(answers);
      const told = [...answers].map(([asked, text]) => [asked, apart(plain(text), plain(theirs.get(asked) ?? ''))]).filter(([, x]) => x).map((x) => x.join(': '));
      if (words.size) wrong[`${who} was given`] = report(words);
      if (told.length) wrong[`${who} can tell the film from its twin`] = told.slice(0, 40);
      if (broken.length) wrong[`${who}: broken reads`] = broken;
      if (!answers.get('cut0://so-far/film/shots').includes(`${one.hidden}, 0:02 to 0:06`)) wrong[`${who} is not told the part by its id`] = answers.get('cut0://so-far/film/shots');
    }
    assert.deepEqual(wrong, {});
    // Shared, it has its name for who may read it, also in what is kept of an answer, and for nobody else.
    await share(one.d, 'film', true, true);
    const some = ['story/film', 'notes/film', 'so-far/film', 'so-far/film/said', 'so-far/film/tried', 'so-far/film/left', 'film-shape/film/harbour-v2', 'problems/film/harbour-v2', `sent-compare/film/${cuts.join('/')}`].map((x) => `cut0://${x}`);
    const [may, not] = [key(one.d, 'inside', 'film'), key(one.d, 'capped', 'film', ['D'])];
    for (const [k, has] of [[may, true], [not, false], [may, true]]) for (const [uri, text] of (await given(one.d, k, some, [])).answers) assert.equal(text.includes('quokkascene'), has, `${uri} ${has ? 'has no name for who may read it' : 'has the name'}`);
  } finally { for (const x of on) await x.d.stop(); }
});

// What a chat hears by itself is put together from records, each with a name in it. The same three names,
// with something new about each: as it saves, as its turn ends, and as a chat starts.
test('the private name of a part, of a version and of another film is in nothing a chat hears by itself', { timeout: 120000 }, async () => {
  const f = await madeFilm('private-names', { parts: ['Opening', 'Market'] });
  try {
    const chat = await f.chat();
    const one = { session: 'names-1' };
    const said = [];
    const hear = async (at, what, args = {}, who = one) => { const t = await f.hear(chat.token, what, { ...who, ...args }); said.push([at, t]); return t; };
    await hear('a start, all open', 'session_brief');

    // The part: open as the chat saved to it, then named anew for the owner alone, and locked.
    const v1 = await f.save('opening-v1', f.cut(['boat', 0, 4], ['gull', 1, 4]));
    assert.match(await hear('the end, all open', 'version_faults', { at: 'end' }), /A new version of Opening is ready to look at/);
    await f.owned('scene', { action: 'rename', scene: f.S.Opening, name: 'Quokkagate', class: 'P' });
    await f.owned('lock', { version: v1 });
    // The version: another agent's, its title for the owner alone, with a shot they keep and their verdict.
    const maker = await f.lane('maker');
    const hidden = (await f.ask(maker, 'propose', { project: P, branches: [{ scene: f.S.Market, label: 'Quokkacut', rationale: 'made up', ranges: [{ asset: CLIPS.net, in: 0, out: 4 }], class: 'P' }] })).records.branches[0];
    await f.owned('keep', { version: hidden, shot: 1 });
    await f.owned('verdict', { target: hidden, verdict: 'accept' });
    // The other film: a rule of it that holds for every film of theirs.
    f.d.store.createProject(DAEMON, { id: 'other', title: 'Quokkafilm' });
    await f.owned('rule', { project: 'other', text: 'No shot under half a second', level: 'person' });

    const news = await hear('the next message', 'turn_news');
    assert.match(news, /No shot under half a second/);
    assert.match(news, new RegExp(`locked .*${f.S.Opening}|${f.S.Opening}.* locked`));
    const save = await hear('a save', 'version_faults', { at: 'step', files: [f.write('opening-v1', f.cut(['net', 1, 3], ['gull', 1, 4]))] });
    assert.match(save, new RegExp(`part ${f.S.Opening}, is locked as it stands in ${v1}`));
    // The line for the person has no name, and the same address.
    assert.match(await hear('the end', 'version_faults', { at: 'end' }), new RegExp(`\\nA new version is ready to look at: http://localhost:\\d+/#/see/${v1}$`));
    // What the owner said of it, as the answer to what the chat sent them.
    await f.owned('verdict', { target: v1, verdict: 'revise', note: 'slower' });
    assert.match(await hear('the message after', 'turn_news'), /You sent them a version at \d\d:\d\d: /);
    const start = await hear('a start', 'session_brief', {}, { session: 'names-2' });
    assert.match(start, new RegExp(`\\(locked\\): part ${f.S.Opening}, as it stands in ${v1}`));
    assert.match(start, /keep this shot whole/);

    // A file that names the part by its id, which the chat was told: the version's title is every agent's to read.
    const byId = [f.write('gate-v2', f.cut(['boat', 0, 4], ['gull', 1, 4], ['rope', 1, 3, { why: '' }]), { part: f.S.Opening, version: 'v2' })];
    assert.match(await hear('a save by the id of the part', 'version_faults', { at: 'step', files: byId }), new RegExp(`an agent's title: "v2", part ${f.S.Opening}\\)`));
    const two = (await f.ask(chat.token, 'propose', { project: P, branches: ['Opening', 'Market'].map((n) => ({ scene: f.S[n], label: `made for ${n}`, rationale: 'made up', ranges: [{ asset: CLIPS.lamp, in: 0, out: 3 }] })) })).for_person.line;
    said.push(['the answer of propose', two]);
    assert.match(two, /^(?:Two|Three|Four) versions of a part and one of Market are ready to look at|^One version of a part and one of Market are ready to look at/);
    for (const uri of [`cut0://story/${P}`, `cut0://md/${P}/brief`, `cut0://branch/${f.branch('gate-v2')}`]) said.push([uri, JSON.stringify(await f.ask(chat.token, 'read', { uri }))]);
    assert.deepEqual(report(found(said)), []);

    // Shared, the part has its name again.
    await share(f.d, P, true, true);
    f.write('opening-v1', f.cut(['net', 1, 3], ['gull', 1, 5]));
    await hear('shared', 'version_faults', { at: 'step', files: [f.file('opening-v1')] });
    assert.match(await hear('the end, shared', 'version_faults', { at: 'end' }), /of Quokkagate/);
  } finally { await f.d.stop(); }
});
