// Board posts: every kind's shape, refusals that say exactly what to add, one post per key,
// supersede within a lane, and the owner's answers from the board page.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { tmpDir, makeMedia, startTestDaemon, ownerPost, boardGet, tool, mint, waitFor } from './helpers.mjs';
import { validatePost, KINDS } from '../src/posts.mjs';

let d;
let tok;
let media;
const honest = { how: 'script', basis: 'judged', rough: true, silent: false, unseen: 'a test pattern' };
const written = { how: 'written', basis: 'judged' };
const decision = (title, extra = {}) => ({
  project: 'demo', kind: 'decision', title, made: written, key: title,
  detail: { type: 'taste', question: `${title}?`, options: [{ id: 'A', label: 'a' }, { id: 'B', label: 'b' }], recommend: 'A', answer: 'pick' }, ...extra,
});

before(async () => {
  const dir = tmpDir('posts');
  media = await makeMedia(path.join(dir, 'footage'), ['clip30.mp4', 'held.mp4']);
  d = await startTestDaemon('posts', { dataDir: path.join(dir, 'data'), footage: [path.join(dir, 'footage')] });
  tok = await mint(d, 'lane-p');
  await tool(d, d.leadToken, 'ingest', { project: 'demo', folder: path.join(dir, 'footage') });
});
after(async () => { await d?.stop(); });

test('every kind validates with its smallest honest shape', () => {
  const shapes = {
    preview: { media: ['/a/b.mp4'], made: honest },
    comparison: { media: ['/a/b.mp4', '/a/c.mp4'], made: honest },
    measurement: { made: { how: 'measured', basis: 'measured' }, detail: { unit: 'LUFS', command: 'ffmpeg -af ebur128', series: [{ name: 'momentary', t0: 0, dt: 0.1, values: [-23, -22] }] } },
    decision: { made: written, detail: { type: 'taste', question: 'which?', options: [{ id: 'A', label: 'a' }, { id: 'B', label: 'b' }], answer: 'pick' } },
    recipe: { made: written, detail: { editor: 'Final Cut Pro', steps: [{ do: 'cut here', why: 'the breath', check: 'the cut lands after the breath' }] } },
    critique: { made: written, detail: { issues: [{ severity: 'high', where: '0:12', text: 'jump' }] } },
    design: { made: written, detail: { sections: [{ name: 'S1', job: 'set the place', beats: [] }] } },
    document: { made: written, body: 'text' },
  };
  assert.deepEqual(Object.keys(shapes), KINDS);
  for (const [kind, s] of Object.entries(shapes)) {
    assert.doesNotThrow(() => validatePost({ project: 'demo', lane: 'lane-p', kind, title: kind, ...s }), kind);
  }
});

test('refusals name the field and say what to add', () => {
  const tries = [
    [{ kind: 'preview', title: 't', media: ['/a.mp4'] }, 'made'],
    [{ kind: 'preview', title: 't', media: ['/a.mp4'], made: { how: 'script', basis: 'judged' } }, 'made.rough'],
    [{ kind: 'preview', title: 't', media: ['rel/a.mp4'], made: honest }, 'media[0].path'],
    [{ kind: 'nope', title: 't', made: written }, 'kind'],
    [{ kind: 'recipe', title: 't', made: written, detail: { editor: 'Final Cut Pro', steps: [{ do: 'cut here', check: 'it cuts' }] } }, 'detail.steps[0].why'],
    [{ kind: 'recipe', title: 't', made: written, detail: { editor: 'Final Cut Pro', steps: [{ do: 'cut here', why: 'the breath' }] } }, 'detail.steps[0].check'],
    [{ kind: 'document', made: written }, 'title'],
    [{ kind: 'decision', title: 't', made: written, detail: { question: 'q', options: [{ id: 'A', label: 'a' }], answer: 'pick' } }, 'detail.options'],
  ];
  for (const [body, field] of tries) {
    assert.throws(() => validatePost({ project: 'demo', lane: 'lane-p', ...body }), (e) => e.name === 'Refusal' && e.problems.some((p) => p.field.startsWith(field) && p.fix.length > 10), field);
  }
});

test('one post per key; supersede folds the old version under the new one', async () => {
  const a = await tool(d, tok, 'board_post', { project: 'demo', kind: 'preview', title: 'v1', made: honest, media: [{ path: media['clip30.mp4'] }], key: 'k1' });
  const again = await tool(d, tok, 'board_post', { project: 'demo', kind: 'preview', title: 'v1 changed', made: honest, media: [{ path: media['clip30.mp4'] }], key: 'k1' });
  assert.equal(a.status, 201);
  assert.equal(again.status, 200);
  assert.equal(again.json.id, a.json.id);
  assert.equal(again.json.duplicate, true);
  const v2 = await tool(d, tok, 'board_post', { project: 'demo', kind: 'preview', title: 'v2', made: honest, media: [{ path: media['held.mp4'] }], key: 'k2', supersedes: a.json.id });
  assert.equal(v2.status, 201);
  assert.equal(d.store.getPost(a.json.id).superseded_by, v2.json.id);
  assert.deepEqual(d.store.getPost(v2.json.id).older, [a.json.id]);
  const state = (await boardGet(d, '/api/board/state?project=demo')).json;
  assert.ok(!state.posts.some((p) => p.id === a.json.id), 'the board lists the newest version');
  for (const p of state.posts) for (const m of p.media) assert.match(m.url, /^\/media\/post\/p\d+\/\d+\?exp=\d+&sig=[\w-]+$/);
  assert.ok(!JSON.stringify(state).includes(media['clip30.mp4']), 'the board gets media by URL, not by path');
});

test('the owner answers from the board; the queue empties; the lane reads it verbatim with a cursor', async () => {
  const id = (await tool(d, tok, 'board_post', decision('pick one'))).json.id;
  assert.ok(d.store.queue('demo').some((p) => p.id === id));
  const bad = await ownerPost(d, 'answer', { post: id, option: 'Z' });
  assert.equal(bad.status, 422);
  const ok = await ownerPost(d, 'answer', { post: id, option: 'B', text: 'B, it breathes' });
  assert.equal(ok.status, 201);
  assert.ok(!d.store.queue('demo').some((p) => p.id === id));
  const box = (await tool(d, tok, 'board_inbox', { after: 0 })).json;
  const item = box.items.find((i) => i.post === id);
  assert.deepEqual([item.author, item.option, item.text, item.proof], ['owner', 'B', 'B, it breathes', 'session']);
  assert.equal(item.unverified, undefined, 'sent with browser fetch metadata');
  const cp = await tool(d, tok, 'lane_checkpoint', { done: 'asked', next: 'cut', cursor: box.next });
  assert.equal(cp.status, 201);
  const resume = (await tool(d, tok, 'lane_resume', {})).json;
  assert.equal(resume.cursor, box.next);
  assert.equal(resume.inbox.items.length, 0);
  const comment = await ownerPost(d, 'comment', { post: id, text: 'and slower' });
  assert.equal(comment.status, 201);
  assert.equal((await tool(d, tok, 'lane_resume', {})).json.inbox.items[0].text, 'and slower');
});

test('owner comment, answer and confirm refuse missing or unknown post with 422 or 404 instead of 500', async () => {
  for (const op of ['comment', 'answer', 'confirm']) {
    const missing = await ownerPost(d, op, { text: 'hello' });
    assert.equal(missing.status, 422, `${op} missing post: ${missing.status} ${missing.text}`);
    assert.equal(missing.json.problems[0].field, 'post');
    assert.match(missing.json.problems[0].fix, /post is the id of a post/);

    const nonStr = await ownerPost(d, op, { post: 42, text: 'hello' });
    assert.equal(nonStr.status, 422, `${op} non-string post: ${nonStr.status} ${nonStr.text}`);
    assert.equal(nonStr.json.problems[0].field, 'post');

    const badFmt = await ownerPost(d, op, { post: 'nope', text: 'hello' });
    assert.equal(badFmt.status, 422, `${op} malformed post: ${badFmt.status} ${badFmt.text}`);
    assert.equal(badFmt.json.problems[0].field, 'post');

    const absent = await ownerPost(d, op, { post: 'p999999', text: 'hello' });
    assert.equal(absent.status, 404, `${op} absent post: ${absent.status} ${absent.text}`);
    assert.equal(absent.json.problems[0].field, 'post');
    assert.match(absent.json.problems[0].fix, /does not exist/);
  }
});

test('a board_post with 4 media items makes all 4 ready, not just the first', async () => {
  await waitFor(() => { const j = d.store.jobSummary('demo'); return j.total > 0 && j.idle; }, { timeoutMs: 60000 });
  const r = await tool(d, tok, 'board_post', {
    project: 'demo', kind: 'comparison', title: 'four takes', made: honest, key: 'four-media',
    media: [
      { path: media['clip30.mp4'], label: 'A' },
      { path: media['held.mp4'], label: 'B' },
      { path: media['clip30.mp4'], label: 'C' },
      { path: media['held.mp4'], label: 'D' },
    ],
  });
  assert.equal(r.status, 201, r.text);
  const id = r.json.id;
  await waitFor(() => d.store.jobSummary('demo').idle, { timeoutMs: 60000 });
  const post = d.store.getPost(id);
  assert.equal(post.media.length, 4);
  for (const m of post.media) {
    assert.equal(m.status, 'ready', `item ${m.n} status should be ready, got ${m.status}`);
    assert.equal(m.poster_status, 'ready', `item ${m.n} poster_status should be ready, got ${m.poster_status}`);
  }
  // Adding a partial hold remakes both items referencing that asset in the same post.
  const asset = post.media[0].asset;
  const held = await ownerPost(d, 'hold', { asset, hold: [[0.5, 1]] });
  assert.equal(held.status, 201, held.text);
  await waitFor(() => d.store.jobSummary('demo').idle, { timeoutMs: 60000 });
  const afterHold = d.store.getPost(id);
  assert.ok(afterHold.media[0].held_tag, 'item 0 got held copy');
  assert.equal(afterHold.media[2].held_tag, afterHold.media[0].held_tag, 'item 2 also got held copy');
});

test('a single board_post merges repeated media holds against existing holds before capping at 64', async () => {
  const ranges = (start, n) => Array.from({ length: n }, (_, i) => [+(start + i * 0.005).toFixed(4), +(start + i * 0.005 + 0.002).toFixed(4)]);
  const clipAssetId = d.store.listAssets('demo').find((a) => d.store.assetPaths(a.id, 'demo').some((p) => p.path === media['clip30.mp4']))?.id;
  if (clipAssetId) await ownerPost(d, 'hold', { asset: clipAssetId, hold: [[0.5, 1]] });
  // clip30.mp4 carries owner hold [[0.5, 1]]; two items adding 40 + 40 sub-ranges inside it stay merged.
  const ok = await tool(d, tok, 'board_post', {
    project: 'demo', kind: 'comparison', title: 'nested sub-holds', made: honest, key: 'nested-sub-holds',
    media: [
      { path: media['clip30.mp4'], label: 'A', hold: ranges(0.51, 40) },
      { path: media['clip30.mp4'], label: 'B', hold: ranges(0.75, 40) },
    ],
  });
  assert.equal(ok.status, 201, ok.text);
  const clipAsset = d.store.getPost(ok.json.id).media[0].asset;
  assert.deepEqual(d.store.heldOf(clipAsset), [[0.5, 1]], 'nested ranges across items must not collapse to whole-file hold');
  // held.mp4 shows the same picture, so it carries that hold too; outside it, two items adding 40 + 40 disjoint ranges
  // exceed 64 and are refused cleanly.
  const over = await tool(d, tok, 'board_post', {
    project: 'demo', kind: 'comparison', title: 'over cap same post', made: honest, key: 'over-cap-same-post',
    media: [
      { path: media['held.mp4'], label: 'A', hold: ranges(2, 40) },
      { path: media['held.mp4'], label: 'B', hold: ranges(2.5, 40) },
    ],
  });
  assert.equal(over.status, 422, over.text);
  assert.equal(over.json.problems[0].field, 'media[1].hold');
});
