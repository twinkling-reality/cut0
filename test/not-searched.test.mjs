// A search says what it did not look in, and never whether something is there: a word that is said in
// the film and one that is not are answered alike.
import assert from 'node:assert/strict';
import path from 'node:path';
import { test, before, after } from 'node:test';
import { ownerPost, startTestDaemon, tool } from './helpers.mjs';
import { makePrivateFilm } from './private-made.mjs';
import { tempDir } from './temp-folder.mjs';
import { DAEMON } from '../src/store.mjs';
import { notSearched } from '../src/not-searched.mjs';
import { SPEECH_AT } from '../src/speech-switch.mjs';

let d, keys;
const key = (lane, project = null, classes = ['D', 'P']) => d.store.mintToken(DAEMON, { lane, scopes: ['read'], classes, budget: { calls_per_minute: 100000, ...(project ? { project } : {}) } }).token;
const share = async (name, value) => { const r = await ownerPost(d, 'setting', { project: 'film', name, value }); assert.equal(r.status, 201, r.text); };

before(async () => {
  const dir = tempDir('not-searched');
  d = await startTestDaemon('not-searched', { dataDir: path.join(dir, 'data'), keyDir: path.join(dir, 'keys'), claudeProjects: path.join(dir, 'none') });
  await makePrivateFilm(d, dir, { softly: SAID });
  assert.deepEqual([SAID, UNSAID].flatMap((text) => d.store.search({ text })), [], 'neither word is in an open record, as in one that says what a technique is');
  keys = { 'no film': key('stranger'), 'this film': key('inside', 'film'), 'another film': key('outside', 'other'), 'work in another film': key('guest'), 'no class P': key('capped', null, ['D']) };
});
after(() => d?.stop());

// Every private text of the made-up film holds the first word. No text holds the other.
const SAID = 'murmured', UNSAID = 'zeppelin';
const ASKS = {
  'find in the film': (w) => ['find', { text: w, project: 'film' }],
  'find on a clip': (w, a) => ['find', { text: w, project: 'film', asset: a }],
  'find what is said': (w) => ['find', { text: w, project: 'film', type: 'observation' }],
  "find the owner's words": (w) => ['find', { text: w, project: 'film', type: 'owner_words' }],
  'find a claim': (w) => ['find', { text: w, project: 'film', type: 'claim' }],
  'find a fact': (w) => ['find', { text: w, project: 'film', type: 'fact' }],
  'find a precedent': (w) => ['find', { phrasings: [w], project: 'film', type: 'precedent' }],
  'find anywhere': (w) => ['find', { text: w }],
  'speech?q': (w) => ['read', { uri: `cut0://speech/film?q=${w}` }],
  'facts?q': (w) => ['read', { uri: `cut0://facts/film?q=${w}` }],
  'footage?speech_q': (w) => ['read', { uri: `cut0://footage/film?speech_q=${w}` }],
};
const answer = async (who, ask, word) => {
  const [name, args] = ASKS[ask](word, d.store.listAssets('film')[0].id);
  const r = await tool(d, keys[who], name, args);
  return { status: r.status, line: r.json?.line ?? null, items: r.json?.items, text: r.text.replaceAll(word, 'WORD').replace(/\d{4}-\d\d-\d\dT[\d:.]+Z/g, 'WHEN').replace(/"(ms|[a-z_]*_ms)":[\d.]+/g, '"$1":0') };
};
const alike = async (who, asks = Object.keys(ASKS)) => {
  for (const ask of asks) {
    const [said, unsaid] = [await answer(who, ask, SAID), await answer(who, ask, UNSAID)];
    assert.equal(said.text, unsaid.text, `${who}, ${ask}: a word that is said is answered as one that is not`);
  }
};
const line = async (who, ask) => (await answer(who, ask, SAID)).line ?? '';

test('a search that covers what the owner has not shared says so, whatever word it looks for', async () => {
  for (const who of Object.keys(keys)) await alike(who);

  const speech = `What people say is not searched: the owner has not shared it for this film. ${SPEECH_AT}`;
  for (const ask of ['speech?q', 'footage?speech_q']) assert.equal(await line('this film', ask), speech, ask);
  assert.equal(await line('this film', 'find in the film'), `What people say, the owner's private words and private records are not searched: the owner has not shared them for this film. ${SPEECH_AT}`);
  assert.equal(await line('this film', "find the owner's words"), "The owner's private words are not searched: the owner has not shared them for this film.");
  assert.match(await line('this film', 'facts?q'), /^0 range facts in film\. What people say and private records are not searched: the owner has not shared them for this film\. The owner can share what people say in cut0: Settings, Permissions, "Read what people say"\.$/);

  // Where sharing would change nothing, it says what would.
  assert.equal(await line('no class P', 'speech?q'), 'What people say is not searched: this key may not read it.');
  assert.equal(await line('work in another film', "find the owner's words"), "The owner's private words are not searched: your work is in another film, and only this film's chats read them.");
  assert.match(await line('no film', 'find anywhere'), /are not searched without a project: name one\.$/);
});

test('once what people say is shared it is searched, and the line names only what is still left out', async () => {
  await share('share.speech', true);
  assert.match((await answer('this film', 'speech?q', SAID)).text, /quokkaspeech/);
  assert.equal(await line('this film', 'find what is said'), 'Private records are not searched: the owner has not shared them for this film.');
  for (const [ask, what] of [["find the owner's words", "The owner's private words"], ['find a claim', 'Private records']]) assert.equal(await line('this film', ask), `${what} are not searched: the owner has not shared them for this film.`);
  for (const ask of ['speech?q', 'footage?speech_q']) assert.doesNotMatch(await line('this film', ask), /not searched/, ask);
  // Sharing reaches the film's own agents and those of no film, no one else.
  assert.match((await answer('no film', 'speech?q', SAID)).text, /quokkaspeech/);
  for (const who of ['another film', 'work in another film', 'no class P']) await alike(who);
  assert.match(await line('work in another film', 'find what is said'), /your work is in another film/);
  assert.match(await line('no class P', 'speech?q'), /this key may not read it\.$/);

  await share('share.private', true);
  for (const ask of Object.keys(ASKS)) if (ask !== 'find anywhere') assert.doesNotMatch(await line('this film', ask), /not searched/, ask);
  for (const who of ['another film', 'work in another film', 'no class P']) await alike(who);

  // Private records alone: a search does not tell which lines were said.
  await share('share.speech', false);
  await alike('this film', ['find what is said', 'speech?q', 'footage?speech_q']);
  assert.equal(await line('this film', 'find what is said'), `What people say is not searched: the owner has not shared it for this film. ${SPEECH_AT}`);
});

test('the line says what is left out and where it can be shared, and there is none when nothing is', () => {
  assert.equal(notSearched([]), null);
  assert.equal(notSearched(['speech']), `What people say is not searched: the owner has not shared it for this film. ${SPEECH_AT}`);
  assert.equal(notSearched(['records', 'speech']), `What people say and private records are not searched: the owner has not shared them for this film. ${SPEECH_AT}`);
});
