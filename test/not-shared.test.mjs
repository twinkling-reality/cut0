// Every read that leaves something out of a film for a switch of its owner's says so, in one line that
// says what and why and nothing of what is there. The reads are found, not listed (every-read.mjs): each
// is asked with the switches off and again with each turned on, and one that then answers something else
// left something out.
import assert from 'node:assert/strict';
import path from 'node:path';
import { test, before, after } from 'node:test';
import { everyRead, given } from './every-read.mjs';
import { ownerPost, startTestDaemon, tool, waitFor } from './helpers.mjs';
import { makePrivateFilm } from './private-made.mjs';
import { tempDir } from './temp-folder.mjs';
import { DAEMON } from '../src/store.mjs';

let d, film, every;
const key = (lane, project = null, classes = ['D', 'P']) => d.store.mintToken(DAEMON, { lane, scopes: ['read', 'propose'], classes, budget: { calls_per_minute: 100000, ...(project ? { project } : {}) } }).token;
const share = async (words, records) => {
  for (const [name, value] of [['share.speech', words], ['share.private', records]]) { const r = await ownerPost(d, 'setting', { project: 'film', name, value }); assert.equal(r.status, 201, r.text); }
};
// How often a ruling was told grows with every read of it.
const timeless = (text) => text.replace(/(\\?"pushed\\?":)\d+/g, '$1N').replace(/\b(show|send)-[0-9a-f]{16}\b/g, '$1-ID').replace(/"heard":"[0-9a-f-]{36}"/g, '"heard":"ID"').replace(/http:\/\/(127\.0\.0\.1|localhost):\d+/g, 'HERE').replace(/\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?Z/g, 'WHEN')
  .replace(/"([a-z_]*_ms|ms|elapsed_s|load|rate_per_min)":(null|[\d.]+)/g, '"$1":0');
const SPEECH = /[Ww]hat people say\b[^.]*\b(left out|not searched|not shared with you)\b/, RECORDS = /([Pp]rivate records|private words)\b[^.]*\b(left out|not searched)\b/;
// What a rule's counts rest on says it in its own words.
const RESTS = /rests on what the owner does not share/;
// What stands on the thing itself that is kept back says it too.
const MARKED = { speech: /share\.speech/, records: /share\.private/ };

before(async () => {
  const dir = tempDir('not-shared');
  d = await startTestDaemon('not-shared', { dataDir: path.join(dir, 'data'), keyDir: path.join(dir, 'keys'), claudeProjects: path.join(dir, 'none') });
  film = await makePrivateFilm(d, dir);
  every = await everyRead(d, film);
});
after(() => d?.stop());

test('every read that leaves something out for a switch of the owner\'s says so, and none says it once it is shared', { timeout: 600000 }, async () => {
  const token = key('inside', 'film');
  const uris = every.addresses().filter((u) => !/^cut0:\/\/projects?\b/.test(u)), asks = every.calls();
  const read = async (words, records) => {
    await share(words, records);
    // What joins clips is put together in the background, and what is laid is held against it once it is there: so it is there, each time.
    await waitFor(async () => { const r = (await tool(d, token, 'read', { uri: 'cut0://links/film' })).json; return r.links && !r.made; }, { timeoutMs: 60000 });
    return (await given(d, token, uris, asks)).answers;
  };
  const off = await read(false, false);
  const silent = {};
  for (const [what, says, on] of [['speech', SPEECH, await read(true, false)], ['records', RECORDS, await read(false, true)]]) {
    for (const [asked, text] of off) if (timeless(text) !== timeless(on.get(asked)) && !says.test(text) && !MARKED[what].test(text) && !RESTS.test(text)) (silent[what] ??= []).push(asked);
  }
  assert.deepEqual(Object.fromEntries(Object.entries(silent).map(([k, v]) => [k, v.slice(0, 40)])), {});
  const all = await read(true, true);
  assert.deepEqual([...all].filter(([, text]) => SPEECH.test(text) || RECORDS.test(text)).map(([asked]) => asked).slice(0, 10), []);
});

test('the line says what is left out and why, first of all, and the same for a record that is kept back and one that is not there', async () => {
  await share(false, false);
  const me = key('reader', 'film');
  const read = async (uri, token = me) => (await tool(d, token, 'read', { uri })).json;
  const clip = film.a;
  const moments = await read('cut0://moments/film');
  assert.equal(moments.not_shared, 'Private records are left out: the owner has not shared them for this film.');
  assert.deepEqual(Object.keys(moments).slice(0, 2), ['uri', 'not_shared']);
  assert.equal((await read(`cut0://asset/${clip}`)).not_shared, 'What people say and private records are left out: the owner has not shared them for this film. The owner can share what people say in cut0: Settings, Permissions, "Spoken Words".');
  // Checks that need the words said are named, so that "none found" is not read as "none there".
  assert.equal((await read('cut0://continuity/film')).not_shared, 'What people say and private records are left out: the owner has not shared them for this film. So cuts inside a word and music over talk are not checked. The owner can share what people say in cut0: Settings, Permissions, "Spoken Words". Faces are not looked for: the owner has them off here (vision.faces).');
  assert.match((await read('cut0://footage/film?person=person-1')).not_shared, /Faces are not looked for/);
  assert.doesNotMatch((await read('cut0://footage/film')).not_shared, /Faces/);
  // One kept back, and one that is not there.
  const privateClaim = d.store.listClaims({ project: 'film' }).find((c) => c.class === 'P').id;
  const [kept, none] = [await read(`cut0://claim/${privateClaim}`), await read('cut0://claim/c99999')];
  assert.equal(kept.line.replace(privateClaim, 'ID'), none.line.replace('c99999', 'ID'));
  assert.match(none.line, /no claim c99999\. Private records are left out: the owner has not shared them for this film\.$/);
  // Where sharing would change nothing it says what would; with no film named, that it depends on the film.
  assert.match((await read('cut0://moments/film', key('capped', null, ['D']))).not_shared, /: this key may not read them\.$/);
  assert.match((await read(`cut0://asset/${clip}`, key('guest'))).not_shared, /: your work is in another film, and only this film's chats read them\.$/);
  assert.equal((await read('cut0://vocabulary', key('stranger'))).not_shared, 'Private records are left out of every film whose owner has not shared them.');
  // A rule that is kept back is not "no rule yet".
  const session = (await tool(d, key('chat-1'), 'session_brief', { session: 'one' })).json;
  assert.doesNotMatch(session.text ?? '', /has set no rule/);
});
