// End-to-end test of cut0 demo: port and non-empty folder guards, synthetic film with parts and
// versions, scene roles, threads, agent versions with directions and craft steps, one completed
// Agent run (sub-agent, concepts, two versions) and one live working Agent run, and clean shutdown.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { tmpDir, boardGet, BIN_DIR } from './helpers.mjs';
import { createDemo, FORBIDDEN_DEMO_PORTS } from '../src/demo.mjs';

test('createDemo refuses reserved ports and non-empty data folders without touching existing files', async () => {
  for (const port of FORBIDDEN_DEMO_PORTS) {
    await assert.rejects(() => createDemo({ port }), (e) => e.name === 'Refusal' && /reserved/.test(e.message));
  }
  const existing = tmpDir('demo-nonempty');
  const sentinel = path.join(existing, 'keep.txt');
  fs.writeFileSync(sentinel, 'do-not-touch');
  await assert.rejects(() => createDemo({ port: 0, dataDir: existing }), (e) => e.name === 'Refusal' && e.status === 409 && /not empty/.test(e.message));
  assert.equal(fs.readFileSync(sentinel, 'utf8'), 'do-not-touch');
});

test('createDemo builds a synthetic film with parts, roles, versions, threads, a finished run and a live run, and stops cleanly', { timeout: 60000 }, async () => {
  const root = tmpDir('demo-e2e');
  const dataDir = path.join(root, 'data');
  const demo = await createDemo({ port: 0, dataDir, binDir: BIN_DIR, quiet: true });
  let livePid = null;
  try {
    assert.ok(demo.boardLink.startsWith(demo.url), demo.boardLink);
    const liveRunObj = demo.daemon.runner.live.get(demo.runs.live);
    livePid = liveRunObj?.child?.pid ?? null;
    assert.ok(Number.isInteger(livePid), 'live demo agent child process is running');

    // 1. Story read: 4 ordered scenes with roles, Final Cut versions + agent versions, directions, previews, compare grids, threads.
    const stRes = await boardGet(demo.daemon, `/api/board/story?project=${demo.project}`);
    assert.equal(stRes.status, 200, stRes.text);
    const story = stRes.json;
    assert.deepEqual(story.film.children.map((c) => c.name), ['Opening', 'Middle', 'Turn', 'Ending']);
    assert.deepEqual(story.film.children.map((c) => c.role?.text), ['hook', 'build', 'turn', 'payoff']);
    assert.ok(story.film.children.every((c) => c.role?.by?.owner === true));
    assert.ok(story.film.children.every((c) => typeof c.line?.text === 'string' && c.line.text.length > 0 && c.line.by?.owner === true));

    const opening = story.film.children[0];
    const openVersions = opening.choices.find((c) => c.id === `versions:${opening.id}`);
    assert.ok(openVersions && openVersions.options.length === 3, '2 FCP project versions + 1 agent version on Opening');
    assert.ok(openVersions.options.every((o) => typeof o.direction === 'string' && o.direction.split(/\s+/).length <= 8));
    assert.ok(openVersions.options.some((o) => o.sequence && o.current === true && o.state === 'done'));
    assert.ok(openVersions.options.some((o) => o.sequence && o.current === false && o.state === 'superseded'));
    assert.ok(openVersions.options.some((o) => o.by?.lane === 'pace-editor'));
    assert.ok(openVersions.options.every((o) => o.preview?.request?.recipe === 'range' && o.duration_s > 0));
    assert.ok(openVersions.compare && openVersions.compare.options.length === 3 && openVersions.compare.request.recipe === 'grid');

    // Middle has a building version with built_s, row and held; Ending has a not-built version with held.
    const midVersions = story.film.children[1].choices.find((c) => c.kind === 'versions').options;
    const building = midVersions.find((o) => o.state === 'building');
    assert.ok(building && building.built_s === 2 && building.row === 'Row 6' && building.held === 'owner go');
    const endVersions = story.film.children[3].choices.find((c) => c.kind === 'versions').options;
    const notBuilt = endVersions.find((o) => o.state === 'not built');
    assert.ok(notBuilt && notBuilt.duration_s === 3.5 && notBuilt.held === 'closing title card' && notBuilt.side === null);

    // Prior route carries replaced pieces and one dropped piece.
    assert.equal(story.prior_routes.length, 1);
    assert.equal(story.prior_routes[0].name, 'Harbor Rough Cut v1');
    assert.equal(story.prior_routes[0].pieces.length, 5);
    assert.equal(story.prior_routes[0].pieces[0].replaced_by, opening.id);
    assert.equal(story.prior_routes[0].pieces[4].replaced_by, null);

    // Threads cover all four kinds: look, clip sound, song, voice.
    assert.equal(story.threads.length, 4);
    assert.deepEqual(story.threads.map((t) => [t.name, t.kind]), [
      ['Morning light', 'look'],
      ['Harbor soundscape', 'clip sound'],
      ['Harbor theme', 'song'],
      ['Opening voice', 'voice'],
    ]);

    // 2. Concepts read on board serves seeded concepts.
    const conceptsRes = await boardGet(demo.daemon, '/api/board/concepts');
    assert.equal(conceptsRes.status, 200, conceptsRes.text);
    const conceptIds = new Set(conceptsRes.json.concepts.map((c) => c.id));
    for (const id of ['j-cut', 'l-cut', 'match-cut', 'hard-cut']) assert.ok(conceptIds.has(id), id);

    // 3. Completed Agent run: status choose, sub-agent, step timing, craft concepts + exact film ranges, two options with directions.
    const compRes = await boardGet(demo.daemon, `/api/board/runs/${demo.runs.completed}`);
    assert.equal(compRes.status, 200, compRes.text);
    const comp = compRes.json;
    assert.equal(comp.status, 'choose');
    assert.equal(comp.options.length, 2);
    assert.deepEqual(comp.options.map((o) => o.direction), [
      'Pull incoming voice ahead of cut',
      'Hold outgoing room tone past cut',
    ]);
    assert.equal(comp.subagents.length, 1);
    assert.equal(comp.subagents[0].status, 'done');
    assert.ok(comp.steps.every((s) => Date.parse(s.started) <= Date.parse(s.ended)));
    const foundConcepts = new Set(comp.steps.map((s) => s.concept).filter(Boolean));
    assert.ok(foundConcepts.has('j-cut') && foundConcepts.has('l-cut'), `concepts: ${[...foundConcepts].join(', ')}`);
    assert.ok(comp.steps.some((s) => s.concept === 'j-cut' && s.film_range && s.film_range.out_s > s.film_range.in_s));

    // 4. Live working Agent run: status running, active running[] call, active sub-agent.
    const liveRes = await boardGet(demo.daemon, `/api/board/runs/${demo.runs.live}`);
    assert.equal(liveRes.status, 200, liveRes.text);
    const live = liveRes.json;
    assert.equal(live.status, 'running');
    assert.ok(live.running.length >= 1, 'live run has in-flight call(s)');
    assert.ok(live.subagents.some((s) => s.status === 'running'), 'live run has an active sub-agent');
    assert.ok(live.steps.some((s) => s.concept === 'l-cut' && s.film_range?.in === '1' && s.film_range?.out === '4'));
  } finally {
    await demo.stop();
  }
  assert.equal(demo.daemon.runner.live.size, 0, 'all live runs stopped');
  if (livePid) {
    // Verify the live demo-agent child exited cleanly (kill(pid, 0) throws ESRCH).
    let alive = false;
    try { process.kill(livePid, 0); alive = true; } catch { alive = false; }
    assert.equal(alive, false, `demo agent process ${livePid} should have exited`);
  }
});
