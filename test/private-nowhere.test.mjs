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
const timeless = (text) => text.replace(/\b(show|send)-[0-9a-f]{16}\b/g, '$1-ID').replace(/"heard":"[0-9a-f-]{36}"/g, '"heard":"ID"').replace(/http:\/\/(127\.0\.0\.1|localhost):\d+/g, 'HERE').replace(/\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?Z/g, 'WHEN').replace(/"([a-z_]*_ms|ms|elapsed_s|load|rate_per_min)":(null|[\d.]+)/g, '"$1":0');
function apart(one, other) {
  const a = timeless(one), b = timeless(other);
  if (a === b) return null;
  let i = 0;
  while (a[i] === b[i]) i++;
  return `${a.slice(Math.max(0, i - 60), i + 60)}  <>  ${b.slice(Math.max(0, i - 60), i + 60)}`;
}

test('nothing private is in any answer to an agent it was not shared with, and no answer tells what was kept', { timeout: 600000 }, async () => {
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
      ['session_brief {"session":"one"}', /\nCounted in [^\n]*Person \d in /]]) assert.match(answers.get(ask), says, ask);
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
  test(`shared ${said} reach the film's agents and those of no film, and neither a key that reads no class P nor an agent of another film`, { timeout: 600000 }, async () => {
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
