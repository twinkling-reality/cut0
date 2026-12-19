// One sample of the daemon's own story read, kept in test/fixtures/story-sample.json: the read of
// the synthetic film of canvas-real.mjs, with a version picked. This test checks that the daemon
// still reads the film in that shape, and that the canvas fixture sends nothing the daemon does
// not, so the board's tests on the fixture cannot drift from the daemon. When the daemon's read
// changes on purpose, write the sample again: CUT0_WRITE_SAMPLE=1 node --test test/story-sample.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, ownerPost, tool, request, bearer } from './helpers.mjs';
import { realFilm } from './canvas-real.mjs';
import { canvasStory } from './canvas-harness.mjs';
import { shapeOf, outside } from './story-shape.mjs';

const SAMPLE = path.join(ROOT, 'test', 'fixtures', 'story-sample.json');
// What the daemon sends that this small film does not hold, each named in docs/reference/story.md:
// a version the owner made (an option whose ranges are the owner's own), the boundaries cut0
// suggests (a Final Cut project with markers inside a scene), and a note an agent relayed.
const BEYOND = [
  'scenes[].choices[].options[].by.owner: the daemon never sends it',
  'scenes[].suggested[]: the daemon never sends it',
  'threads[].notes[].by.lane: the daemon never sends it',
  'threads[].notes[].by.relayed: the daemon never sends it',
];
// A read with its scenes in one list, so a scene at any depth is held to every scene's shape.
const flat = (read) => {
  const scenes = [];
  const walk = (n) => { const { children, ...rest } = n; scenes.push({ ...rest, children: children.length ? [] : children }); children.forEach(walk); };
  walk(read.film);
  const { film, ...rest } = read;
  return { ...rest, scenes };
};

test('the sample is the daemon\'s own read, and the canvas fixture is in its shape', { timeout: 120000 }, async () => {
  const f = await realFilm('story-sample');
  try {
    // As much of what the daemon sends as one small film holds: a version made from another, a
    // thread an agent made and a lane given it, notes on a thread, a proposal's reason shown, a
    // version picked, and previews made.
    const ok = (r) => { assert.ok(r.status < 300, r.text); return r.json; };
    // The sample keeps the shape of a film whose reasons wait for the pick.
    ok(await ownerPost(f.d, 'setting', { project: 'film', name: 'reasons.before_pick', value: false }));
    const before = await f.read();
    const middle = before.film.children[1];
    const choice = middle.choices[0];
    ok(await tool(f.d, f.lanes['lane-pace'], 'propose', { project: 'film', branches: [{ scene: middle.id, label: 'tighter still', direction: 'Trim head to open faster', rationale: 'less', state: 'building', built_s: 1.5, row: 'Row 3', held: 'owner go', parent: choice.options[0].branch, ranges: [{ asset: f.ids['clip25.mov'], in: 0, out: 1.5 }] }] }));
    const [thread] = ok(await tool(f.d, f.lanes['lane-music'], 'propose', { project: 'film', threads: [{ action: 'add', name: 'The weather', kind: 'look', purpose: 'the sky turns', spans: [{ scene: f.scenes.square, line: 'grey' }] }] })).records.threads;
    ok(await ownerPost(f.d, 'scene', { project: 'film', action: 'role', scene: middle.id, role: 'build' }));
    ok(await ownerPost(f.d, 'scene', { project: 'film', action: 'line', scene: middle.id, line: 'Tighten the middle rhythm before the ending.' }));
    ok(await ownerPost(f.d, 'prior_route', { project: 'film', action: 'add', name: 'Rough Cut v1', dropped_at: '2025-06-10', why: 'Replaced by the tighter three-part structure.', pieces: [{ name: 'Old Middle', duration_s: 2, replaced_by: middle.id, why: 'Rebuilt tighter' }] }));
    ok(await request(`${f.d.api}/api/tokens`, { method: 'POST', body: { lane: 'lane-sky', project: 'film', thread, role: 'colour', title: 'Colour' }, headers: bearer(f.d.leadToken) }));
    ok(await ownerPost(f.d, 'precedent', { project: 'film', kind: 'note', text: 'Keep it grey.', thread }));
    ok(await ownerPost(f.d, 'reveal', { project: 'film', choice: f.proposal }));
    ok(await ownerPost(f.d, 'story_pick', { project: 'film', choice: choice.id, option: choice.options[0].id }));
    const oven = before.film.children[0].children[0];
    for (const ask of [oven.preview.request, oven.choices[0].options[0].preview.request]) ok(await request(`http://127.0.0.1:${f.d.port}/api/board/preview`, { method: 'POST', body: ask, headers: (await import('./helpers.mjs')).board(f.d) }));
    await f.d.previews.idle();
    const read = await f.read();
    if (process.env.CUT0_WRITE_SAMPLE === '1') fs.writeFileSync(SAMPLE, `${JSON.stringify(read, null, 2)}\n`);
    const sample = JSON.parse(fs.readFileSync(SAMPLE, 'utf8'));
    assert.deepEqual(shapeOf(flat(read)), shapeOf(flat(sample)), 'the daemon reads the film in the sample\'s shape: write the sample again if that is meant');
    assert.deepEqual(outside(shapeOf(flat(canvasStory())), shapeOf(flat(sample))).filter((l) => !BEYOND.includes(l)), [], 'the canvas fixture sends only what the daemon does');
  } finally {
    await f.stop();
  }
});

test('a shape names where a read sends what the daemon does not', () => {
  const daemon = shapeOf({ plays: { from: 'pick', version: { branch: 'b1' } }, url: null, list: [{ a: 1 }, { b: 'x' }] });
  assert.deepEqual(outside(shapeOf({ plays: { from: 'pick', version: 'b1' }, url: null, list: [{ a: 2, c: true }] }), daemon), [
    'list[].c: the daemon never sends it',
    'plays.version: string, the daemon sends object',
  ]);
  assert.deepEqual(outside(shapeOf({ plays: { from: 'cut', version: null }, list: [] }), daemon), []);
});
