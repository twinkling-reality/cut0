// End-to-end test of cut0 demo: port and non-empty folder guards, synthetic film with parts and
// versions, scene roles, threads, agent versions with directions and craft steps, one completed
// Agent run (sub-agent, concepts, two versions) and one live working Agent run, and clean shutdown.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { tmpDir, board, boardGet, request, waitFor, BIN_DIR } from './helpers.mjs';
import { createDemo, demoPort, FORBIDDEN_DEMO_PORTS } from '../src/demo.mjs';
import { plainError } from '../src/cli-said.mjs';
import { holdFolder } from '../src/folder-lock.mjs';

test('createDemo refuses reserved ports and non-empty data folders without touching existing files', async () => {
  for (const port of FORBIDDEN_DEMO_PORTS) {
    await assert.rejects(() => createDemo({ port }), (e) => e.name === 'Refusal' && /reserved/.test(e.message));
  }
  // cut0's own default port is the only one: any other free port can be asked for.
  assert.deepEqual(FORBIDDEN_DEMO_PORTS, [4756]);
  assert.equal(await demoPort(4777, async () => ({ state: 'free' })), 4777);
  const existing = tmpDir('demo-nonempty');
  const sentinel = path.join(existing, 'keep.txt');
  fs.writeFileSync(sentinel, 'do-not-touch');
  await assert.rejects(() => createDemo({ port: 0, dataDir: existing }), (e) => e.name === 'Refusal' && e.status === 409 && /not empty/.test(e.message));
  assert.equal(fs.readFileSync(sentinel, 'utf8'), 'do-not-touch');
});

test('createDemo refuses non-empty or non-directory sibling -keys, -footage, and explicit keyDir without creating dataDir', async () => {
  const root = tmpDir('demo-siblings');
  const tryDemo = async (opts) => {
    const res = await createDemo(opts);
    await res.stop();
  };

  // Non-empty sibling <dataDir>-keys
  const dataA = path.join(root, 'a');
  const keysA = `${dataA}-keys`;
  fs.mkdirSync(keysA, { recursive: true, mode: 0o700 });
  const keySentinel = path.join(keysA, 'log.key');
  fs.writeFileSync(keySentinel, 'keep-key');
  await assert.rejects(
    () => tryDemo({ port: 0, dataDir: dataA }),
    (e) => e.name === 'Refusal' && e.status === 409 && /keys/.test(e.message) && /not empty/.test(e.message),
  );
  assert.equal(fs.existsSync(dataA), false, 'dataDir must not be created when -keys is refused');
  assert.equal(fs.readFileSync(keySentinel, 'utf8'), 'keep-key');

  // Non-empty sibling <dataDir>-footage
  const dataB = path.join(root, 'b');
  const footageB = `${dataB}-footage`;
  fs.mkdirSync(footageB, { recursive: true, mode: 0o700 });
  const clipSentinel = path.join(footageB, 'dawn.mp4');
  fs.writeFileSync(clipSentinel, 'keep-clip');
  await assert.rejects(
    () => tryDemo({ port: 0, dataDir: dataB }),
    (e) => e.name === 'Refusal' && e.status === 409 && /footage/.test(e.message) && /not empty/.test(e.message),
  );
  assert.equal(fs.existsSync(dataB), false, 'dataDir must not be created when -footage is refused');
  assert.equal(fs.readFileSync(clipSentinel, 'utf8'), 'keep-clip');

  // Regular file at sibling <dataDir>-footage
  const dataC = path.join(root, 'c');
  const fileFootageC = `${dataC}-footage`;
  fs.writeFileSync(fileFootageC, 'not-a-dir');
  await assert.rejects(
    () => tryDemo({ port: 0, dataDir: dataC }),
    (e) => e.name === 'Refusal' && e.status === 409 && /not a folder/.test(e.message),
  );
  assert.equal(fs.existsSync(dataC), false, 'dataDir must not be created when -footage is a file');
  assert.equal(fs.readFileSync(fileFootageC, 'utf8'), 'not-a-dir');

  // Non-empty explicit keyDir
  const dataD = path.join(root, 'd');
  const explicitKeys = path.join(root, 'custom-keys');
  fs.mkdirSync(explicitKeys, { recursive: true, mode: 0o700 });
  const expSentinel = path.join(explicitKeys, 'head.json');
  fs.writeFileSync(expSentinel, '{}');
  await assert.rejects(
    () => tryDemo({ port: 0, dataDir: dataD, keyDir: explicitKeys }),
    (e) => e.name === 'Refusal' && e.status === 409 && /keys/.test(e.message) && /not empty/.test(e.message),
  );
  assert.equal(fs.existsSync(dataD), false, 'dataDir must not be created when explicit keyDir is refused');
  assert.equal(fs.readFileSync(expSentinel, 'utf8'), '{}');

  // Existing non-directory, symlinked, or group/world-writable cacheDir is refused cleanly
  const dataE = path.join(root, 'e');
  const badCache = path.join(root, 'cache-file');
  fs.writeFileSync(badCache, 'not-a-dir');
  await assert.rejects(
    () => tryDemo({ port: 0, dataDir: dataE, cacheDir: badCache }),
    (e) => e.name === 'Refusal' && e.status === 409 && /cache/.test(e.message),
  );
  assert.equal(fs.existsSync(dataE), false, 'dataDir must not be created when cacheDir is a file');

  const dataF = path.join(root, 'f');
  const realCache = path.join(root, 'real-cache');
  fs.mkdirSync(realCache, { recursive: true, mode: 0o700 });
  const symCache = path.join(root, 'sym-cache');
  fs.symlinkSync(realCache, symCache);
  await assert.rejects(
    () => tryDemo({ port: 0, dataDir: dataF, cacheDir: symCache }),
    (e) => e.name === 'Refusal' && e.status === 409 && /cache/.test(e.message),
  );
  assert.equal(fs.existsSync(dataF), false, 'dataDir must not be created when cacheDir is a symlink');

  const dataG = path.join(root, 'g');
  const wideCache = path.join(root, 'wide-cache');
  fs.mkdirSync(wideCache, { recursive: true, mode: 0o700 });
  fs.chmodSync(wideCache, 0o777);
  await assert.rejects(
    () => tryDemo({ port: 0, dataDir: dataG, cacheDir: wideCache }),
    (e) => e.name === 'Refusal' && e.status === 409 && /cache/.test(e.message),
  );
  assert.equal(fs.existsSync(dataG), false, 'dataDir must not be created when cacheDir is 0o777');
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

    // What it says of money: its agent is a stand-in, on nobody's account.
    const money = (await boardGet(demo.daemon, '/api/board/run-cost?project=demo-film')).json;
    assert.deepEqual([money.can_start, money.paid.free, money.paid.account, money.so_far], [true, true, null, null]);
    assert.match(money.paid.line, /it asks no model and costs nothing\.$/);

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

test("the example film has an empty folder of its own for Claude Code chats, and never looks in the person's own", { timeout: 60000 }, async () => {
  const root = tmpDir('demo-chats');
  const home = path.join(root, 'home');
  const own = path.join(home, '.claude', 'projects', '-made-up-work-family-film');
  fs.mkdirSync(own, { recursive: true });
  fs.writeFileSync(path.join(own, '11111111-1111-4111-8111-111111111111.jsonl'), '{}\n');
  const before = process.env.HOME;
  process.env.HOME = home;
  let demo = null;
  try {
    demo = await createDemo({ port: 0, dataDir: path.join(root, 'data'), binDir: BIN_DIR, quiet: true });
    const chats = (await boardGet(demo.daemon, '/api/board/claude-code')).json;
    assert.equal(chats.found, true, 'its own folder is there');
    assert.deepEqual(chats.folders, [], 'and holds no chat');
    const said = (await boardGet(demo.daemon, '/api/board/doctor')).text;
    assert.ok(said.includes('Claude Code chats') && !said.includes(path.join(home, '.claude')), 'what this Mac has and lacks names no folder of theirs');
  } finally {
    if (before === undefined) delete process.env.HOME; else process.env.HOME = before;
    await demo?.stop();
  }
});

test('the example film becomes a file: its parts play Final Cut projects, and cut0 makes them from their clips once asked', { timeout: 240000 }, async () => {
  const demo = await createDemo({ port: 0, dataDir: path.join(tmpDir('demo-movie'), 'data'), binDir: BIN_DIR, quiet: true });
  try {
    const d = demo.daemon;
    const make = (body) => request(`http://127.0.0.1:${d.port}/api/owner/deliver/make`, { method: 'POST', body: { project: demo.project, ...body }, headers: board(d) });
    const asked = await make({});
    assert.equal(asked.status, 409, asked.text);
    assert.equal(asked.json.problems.length, 4);
    assert.ok(asked.json.problems.every((p) => p.kind === 'no file' && p.can.join() === 'own,without'), asked.text);
    const yes = await make({ own: asked.json.problems.map((p) => p.scene) });
    assert.equal(yes.status, 202, yes.text);
    const v = await waitFor(async () => { const r = (await boardGet(d, `/api/board/deliver?project=${demo.project}`)).json; return ['queued', 'being made'].includes(r.status) ? null : r; }, { timeoutMs: 200000, everyMs: 200 });
    assert.equal(v.status, 'made', v.line);
    assert.ok(v.film.parts.every((p) => p.from_clips && /layers of its Final Cut project/.test(p.not_in_it.join())), JSON.stringify(v.film.parts));
    assert.equal(v.film.seconds, 12.5);
    assert.equal(v.film.there, true);
  } finally { await demo.stop(); }
});

test('on a Mac too busy to read the clips in, the example film says so in plain words and leaves nothing running', { timeout: 120000 }, async () => {
  const dataDir = path.join(tmpDir('demo-late'), 'data');
  await assert.rejects(createDemo({ port: 0, dataDir, binDir: BIN_DIR, quiet: true, readMs: 0 }), (e) => {
    assert.equal(plainError(e)?.line, 'the clips of the example film were not read in: this Mac is busy now. Run cut0 demo again when it is less so.');
    return true;
  });
  // The folder is let go: another cut0 may hold it.
  const held = await holdFolder(dataDir, { what: 'a test' });
  held.release();
});
