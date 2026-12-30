// What is wrong with a version is asked at one address: what to put right first at the top, each
// finding with its source, and every other place that says part of it leads there.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startTestDaemon, mint, tool, ownerPost, boardGet } from './helpers.mjs';
import { makeRealSize } from './real-size-made.mjs';
import { followMovies } from '../src/export-checks.mjs';

let d;
let film;
let token;
const read = async (uri, status = 200) => { const r = await tool(d, token, 'read', { uri }); assert.equal(r.status, status, `${uri}: ${r.text.slice(0, 300)}`); return r.json; };
before(async () => {
  d = await startTestDaemon('problems', { workFolders: false, claudeCode: false, fcpWatch: false });
  film = makeRealSize(d.store);
  for (const measure of ['footage.repeat', 'clip.adjacent', 'sound.level_jump', 'camera.clash', 'export.silence', 'export.black']) {
    assert.equal((await ownerPost(d, 'check', { project: 'film', measure, text: `rule for ${measure}` })).status, 201);
  }
  token = await mint(d, 'cutter', ['read', 'propose', 'post']);
});
after(async () => { await d?.stop(); });

test('one list: what to put right first, then by time, each with its source, and what was not checked is said', async () => {
  const v = film.versions[0];
  const p = await read(`cut0://problems/film/${v}`);
  assert.ok(p.problems.length > 0 && p.problems.every((x) => x.source && x.check && x.says), JSON.stringify(p.problems[0]));
  assert.deepEqual(p.problems.map((x) => x.blocking), [...p.problems.map((x) => x.blocking)].sort((a, b) => Number(b) - Number(a)), 'what blocks comes first');
  const first = p.problems.filter((x) => x.blocking).map((x) => x.at_s ?? Infinity);
  assert.deepEqual(first, [...first].sort((a, b) => a - b), 'in order of time');
  assert.match(p.checked.movie, /^not checked: cut0 has no finished movie/);
  assert.match(p.line, /Not checked: [^.]*movie/);
  // It agrees with the places it is made from.
  const critic = await read(`cut0://critic/film/${v}`);
  assert.ok(p.blocking >= critic.blocking);
  const cut = await read(`cut0://continuity/film?version=${v}`);
  assert.equal(p.problems.filter((x) => x.source === 'cut').length, cut.findings.length);
  const faults = (await read(`cut0://edit-table/film?version=${v}`)).checks.faults;
  for (const f of faults) assert.ok(p.problems.some((x) => x.source === 'edit table' && x.says === f.message || x.source === 'cut'), f.message);
  assert.ok((await read(`cut0://problems/film/${v}?limit=2`)).problems.length === 2);
  await read('cut0://problems/film/b99999', 404);
  await read('cut0://problems/film', 422);
});

test('silence and black in the movie are at the top, once the movie was measured', async () => {
  const v = film.versions[1];
  const check = { status: 'done', at: '2026-01-01T00:00:00.000Z', duration_s: 60, silent_stretches: [{ from_s: 10, to_s: 14, duration_s: 4 }], black_frames: [{ from_s: 20, to_s: 21, duration_s: 1 }], loudness: { integrated_lufs: -14 } };
  followMovies(d.store, { version: () => 'made', movieCheck: (_p, b) => (b === v ? check : { status: 'no movie' }), followedBranches: () => [v] });
  const p = await read(`cut0://problems/film/${v}`);
  assert.equal(p.checked.movie, 'checked');
  const movie = p.problems.filter((x) => x.source === 'movie');
  assert.deepEqual(movie.map((x) => [x.check, x.at_s, x.blocking]), [['silent_stretch', 10, true], ['black_frames', 20, true]]);
});

test('every place that says part of it leads there, and the owner\'s reads keep their form', async () => {
  const v = film.versions[2];
  const there = `cut0://problems/film/${v}`;
  for (const uri of [`cut0://critic/film/${v}`, `cut0://taste/film/${v}`, `cut0://edit-table/film?version=${v}`, `cut0://export-checks/film?version=${v}`, `cut0://continuity/film?version=${v}`]) {
    assert.equal((await read(uri)).all_problems, there, uri);
  }
  const any = 'cut0://problems/film/<version>';
  assert.equal((await read(`cut0://history/film/${film.scenes[0]}`)).all_problems, any);
  assert.equal((await read('cut0://story/film')).checks_read, any);
  assert.equal((await tool(d, token, 'brief', { project: 'film' })).json.problems_read, any);
  const made = await tool(d, token, 'propose', { project: 'film', branches: [{ scene: film.scenes[0], label: 'Another', rationale: 'made up', ranges: [{ asset: film.clips[0].id, in: 0, out: 2 }] }] });
  assert.equal(made.status, 201, made.text);
  const id = made.json.records.branches[0];
  assert.deepEqual(made.json.problems, [`cut0://problems/film/${id}`]);
  assert.ok(made.json.line.includes(`cut0://problems/film/${id}`));
  assert.equal((await read(`cut0://problems/film/${id}`)).version, id);
  const board = (await boardGet(d, `/api/board/taste?project=film&version=${v}`)).json;
  assert.equal(board.all_problems, undefined);
});

test('a shot the owner keeps comes first when a version loses it, and the inbox leads there', async () => {
  const scene = film.scenes[2];
  const make = async (label, ranges, parent) => {
    const r = await tool(d, token, 'propose', { project: 'film', branches: [{ scene, label, rationale: `made up to show ${label}`, ranges, ...(parent ? { parent } : {}) }] });
    assert.equal(r.status, 201, r.text);
    return r.json.records.branches[0];
  };
  const one = { asset: film.clips[0].id, in: 0, out: 2 };
  const two = { asset: film.clips[1].id, in: 0, out: 2 };
  const whole = await make('Whole', [one, two]);
  const kept = await ownerPost(d, 'keep', { project: 'film', version: whole, shot: 2, scene, text: 'this one stays' });
  assert.equal(kept.status, 201, kept.text);
  const lost = await make('Lost it', [one], whole);
  const p = await read(`cut0://problems/film/${lost}`);
  const found = p.problems.filter((x) => x.source === 'kept shot');
  assert.equal(found.length, 1, JSON.stringify(p));
  assert.equal(found[0].blocking, true);
  assert.match(p.checked['owner rules'], /^in part: cut0 cannot measure "Made-up rule .* and \d+ more of their rules \(cut0:\/\/precedents\/film\)$/, 'its rules in words are measured by nothing');
  const item = (await tool(d, token, 'board_inbox', {})).json.items.find((i) => i.type === 'keep_broken' && i.branch === lost);
  assert.equal(item.all_problems, `cut0://problems/film/${lost}`);
});
