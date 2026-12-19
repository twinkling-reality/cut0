// What the owner's reads say of a thing that waits for him: the part a post is about, kept when an
// agent names one and said by the owner's read of it; who passed on an answer or a ruling from his
// chat, by their role, when, and his words. An agent's own read of a post is as it was.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { DAEMON } from '../src/store.mjs';
import { tmpDir, startTestDaemon, request, bearer, boardGet, ownerPost, tool } from './helpers.mjs';

const made = { how: 'written', basis: 'judged' };
const ok = (r) => { assert.ok(r.status >= 200 && r.status < 300, `${r.status}: ${r.text}`); return r.json; };

test('a post keeps its part, and a passed on answer or ruling says who, when and his words', async () => {
  const dir = tmpDir('next-engine');
  const d = await startTestDaemon('next-engine', { dataDir: path.join(dir, 'data'), keyDir: path.join(dir, 'keys'), claudeProjects: path.join(dir, 'chats') });
  try {
    d.store.createProject(DAEMON, { id: 'trip', title: 'A made-up trip' });
    const mint = async (lane, role) => ok(await request(`${d.api}/api/tokens`, { method: 'POST', headers: bearer(d.leadToken), body: { lane, scopes: ['read', 'propose', 'post', 'relay'], role, title: role } })).token;
    const sound = await mint('lane-sound', 'Sound');
    const story = await mint('lane-story', 'Story');
    const scene = ok(await ownerPost(d, 'scene', { project: 'trip', action: 'add', name: 'Harbour', parent: null })).results?.[0]?.ref ?? ok(await boardGet(d, '/api/board/story?project=trip')).film.children[0].id;

    const detail = { type: 'taste', question: 'Which way into the harbour?', answer: 'pick', options: [{ id: 'a', label: 'By the boats' }, { id: 'b', label: 'From above' }] };
    const post = ok(await tool(d, sound, 'board_post', { project: 'trip', scene: 'Harbour', kind: 'decision', title: 'Two ways in', made, detail }));
    const loose = ok(await tool(d, sound, 'board_post', { project: 'trip', kind: 'document', title: 'The sound so far', body: 'Three songs.', made }));
    const read = async (id) => ok(await boardGet(d, `/api/board/post/${id}`));
    assert.equal((await read(post.id)).scene, scene, 'the part the agent named');
    assert.equal((await read(loose.id)).scene, null, 'none named: null');
    assert.equal(ok(await boardGet(d, '/api/board/state?project=trip')).posts.find((p) => p.id === post.id).scene, scene, 'the same in the list');

    ok(await tool(d, story, 'relay', { post: post.id, option: 'b', text: 'from above please', chat_time: '2026-12-18T05:00:00Z' }));
    const passed = await read(post.id);
    assert.equal(passed.status, 'relayed');
    assert.deepEqual([passed.answers[0].by.name, passed.answers[0].option, passed.answers[0].text], ['Story', 'b', 'from above please'], 'who passed it on, by their role');
    const own = ok(await tool(d, sound, 'read', { uri: `cut0://post/${post.id}` })).post;
    assert.equal(own.answers[0].by, undefined, 'an agent reads it as before');

    const dec = ok(await tool(d, sound, 'propose', { project: 'trip', decisions: [{ scene, choice: 'song', question: 'Fast or slow?', options: [{ id: 'fast', label: 'Fast' }, { id: 'slow', label: 'Slow' }] }] })).records.decisions[0];
    const choice = async () => ok(await boardGet(d, '/api/board/story?project=trip')).film.children.flatMap((c) => c.choices).find((c) => c.id === dec);
    assert.equal((await choice()).relayed, undefined, 'an open question says nothing of it');
    ok(await tool(d, story, 'relay', { project: 'trip', precedent: { kind: 'pick', decision: dec, pick: 'slow', scene, text: 'slow, I think', words_kind: 'verbatim' } }));
    const c = await choice();
    assert.equal(c.status, 'relayed');
    assert.deepEqual([c.relayed.by.name, c.relayed.text], ['Story', 'slow, I think']);
    assert.ok(Date.parse(c.relayed.time) > 0);
    // His own pick of the same answer settles it: what was passed on waits no more.
    ok(await ownerPost(d, 'story_pick', { project: 'trip', choice: dec, option: 'slow' }));
    assert.deepEqual([(await choice()).status, (await choice()).relayed], ['picked', undefined]);
    ok(await ownerPost(d, 'confirm', { post: post.id, event: passed.answers[0].id }));
    assert.equal((await read(post.id)).status, 'answered');

    assert.equal(d.store.verifyChain().ok, true);
    assert.deepEqual(d.store.rebuildViews().changed, [], 'the part is kept in the record itself');
  } finally { await d.stop(); }
});

test('an answer to a post can be given again: the newest counts for him and for the agent, and the first stays on record', async () => {
  const dir = tmpDir('next-engine-again');
  const d = await startTestDaemon('next-engine-again', { dataDir: path.join(dir, 'data'), keyDir: path.join(dir, 'keys'), claudeProjects: path.join(dir, 'chats') });
  try {
    d.store.createProject(DAEMON, { id: 'trip', title: 'A made-up trip' });
    const sound = ok(await request(`${d.api}/api/tokens`, { method: 'POST', headers: bearer(d.leadToken), body: { lane: 'lane-sound', scopes: ['read', 'propose', 'post'], role: 'Sound', title: 'Sound' } })).token;
    const detail = { type: 'taste', question: 'Which way into the harbour?', answer: 'pick', options: [{ id: 'a', label: 'By the boats' }, { id: 'b', label: 'From above' }] };
    const post = ok(await tool(d, sound, 'board_post', { project: 'trip', kind: 'decision', title: 'Two ways in', made, detail }));
    ok(await ownerPost(d, 'answer', { post: post.id, option: 'a' }));
    ok(await ownerPost(d, 'answer', { post: post.id, option: 'b' }));
    const his = ok(await boardGet(d, `/api/board/post/${post.id}`));
    assert.deepEqual([his.status, his.answers.map((a) => a.option)], ['answered', ['a', 'b']]);
    assert.deepEqual(ok(await tool(d, sound, 'read', { uri: `cut0://post/${post.id}` })).post.answers.map((a) => a.option), ['a', 'b'], 'the agent reads both, the newest last');
    // A decision in the story takes another only once the first is reversed.
    ok(await ownerPost(d, 'scene', { project: 'trip', action: 'add', name: 'Harbour', parent: null }));
    const scene = ok(await boardGet(d, '/api/board/story?project=trip')).film.children[0].id;
    const dec = ok(await tool(d, sound, 'propose', { project: 'trip', decisions: [{ scene, choice: 'song', question: 'Fast or slow?', options: [{ id: 'fast', label: 'Fast' }, { id: 'slow', label: 'Slow' }] }] })).records.decisions[0];
    ok(await ownerPost(d, 'story_pick', { project: 'trip', choice: dec, option: 'slow' }));
    const second = await ownerPost(d, 'story_pick', { project: 'trip', choice: dec, option: 'fast' });
    assert.deepEqual([second.status, /picked already/.test(second.text)], [409, true]);
  } finally { await d.stop(); }
});
