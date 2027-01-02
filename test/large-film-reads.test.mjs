// What the two longest reads of the board cost on a film as long as a whole one (large-film-made.mjs), asked first
// after a start and again after one more event: how much they take out of the database, which says the same on a busy
// Mac, and a time that is far more than they need. And that what is kept for them is what a full read says.
// test-all: alone, it measures time.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { StatementSync } from 'node:sqlite';
import { boardGet, ownerPost, startTestDaemon, tmpDir } from './helpers.mjs';
import { makeLargeFilm } from './large-film-made.mjs';
import { makeRealSize } from './real-size-made.mjs';
import { createExplain, explainFilm } from '../src/explain.mjs';
import { cameraMoves } from '../src/footage/camera-moves.mjs';
import { projectClipProfiles } from '../src/footage/profile-cache.mjs';
import { extractorActor, openStore } from '../src/store.mjs';
import { createScenePlans } from '../src/scene-plan.mjs';
import { loadShotSignals } from '../src/shot-signals.mjs';
import { createStory } from '../src/story.mjs';

const OWNER = Object.freeze({ owner: true, seen: () => true, shown: () => true });
const HOLD = Object.freeze({ port: 0, workFolders: false, claudeCode: false, fcpWatch: false });
const EXPLAIN = '/api/board/explain?project=film';
const TECHNIQUES = '/api/board/techniques?project=film';
const STORY = '/api/board/story?project=film';
const MOST_MS = 20000;

let d;
let film;
before(async () => {
  const dataDir = tmpDir('large-film');
  d = await startTestDaemon('large-film', { ...HOLD, dataDir });
  film = await makeLargeFilm(d, tmpDir('large-film-work'));
  // As the owner's page finds it after a start.
  await d.stop();
  d = await startTestDaemon('large-film', { ...HOLD, dataDir });
}, { timeout: 120000 });
after(async () => { await d?.stop(); });

// What a read of the board gives, and what was read for it: the megabytes of what was found in the clips.
async function cost(p) {
  const was = Object.fromEntries(['all', 'get', 'iterate'].map((k) => [k, StatementSync.prototype[k]]));
  let chars = 0;
  const count = (r) => { if (typeof r?.value === 'string') chars += r.value.length; return r; };
  Object.assign(StatementSync.prototype, {
    all(...a) { const rows = was.all.apply(this, a); rows.forEach(count); return rows; },
    get(...a) { return count(was.get.apply(this, a)); },
    * iterate(...a) { for (const r of was.iterate.apply(this, a)) yield count(r); },
  });
  const from = performance.now();
  try {
    const r = await boardGet(d, p);
    assert.equal(r.status, 200, r.text.slice(0, 300));
    return { mb: chars / 1e6, ms: performance.now() - from, answer: r.json };
  } finally { Object.assign(StatementSync.prototype, was); }
}
const within = (got, mb, what) => {
  assert.ok(got.mb < mb, `${what} read ${got.mb.toFixed(1)} MB, more than ${mb}`);
  assert.ok(got.ms < MOST_MS, `${what} took ${Math.round(got.ms)} ms`);
};

const named = async (title) => assert.ok((await ownerPost(d, 'project_title', { project: 'film', title })).status < 300);

test('what a whole film is made of and its techniques read each clip that plays once, and next to nothing after one more event', async () => {
  const explained = await cost(EXPLAIN);
  assert.equal(explained.answer.film.arc.length, 6);
  // With it what the checks of the versions go by, read ahead for the story (daemon/in-turns.mjs).
  within(explained, 33, 'what the film is made of, first after a start,');
  const techniques = await cost(TECHNIQUES);
  assert.equal(techniques.answer.versions, film.versions.length);
  assert.ok(techniques.answer.film.length >= 6 && techniques.answer.other.length >= 6, techniques.answer.line);
  within(techniques, 15, 'the techniques, read after it,');
  within(await cost(STORY), 6, 'the story, for which the most was read ahead,');
  await named('Another name');
  const again = await cost(EXPLAIN);
  assert.equal(again.answer.project.title, 'Another name');
  within(again, 5, 'what the film is made of, after one more event,');
  within(await cost(TECHNIQUES), 5, 'the techniques, after one more event,');
});

test('others are answered while what the film is made of is read, and it is of one moment', async () => {
  const q = new URLSearchParams({ project: 'film' });
  const { route } = createExplain({ store: d.store, followed: d.workFolders.story });
  const ask = () => route('/api/board/explain', q);
  await named('A name');
  let turns = 0;
  let next = setImmediate(function turn() { turns++; next = setImmediate(turn); });
  const [one, two] = await Promise.all([ask(), ask()]);
  clearImmediate(next);
  assert.ok(turns >= 12, `it gave way ${turns} times`);
  assert.equal(one, two, 'asked for twice at once, it is read once');
  assert.deepEqual(one, explainFilm(d.store, 'film', { followed: d.workFolders.story }));
  // The name is another one after its first step.
  await named('A name before');
  const begun = ask();
  const { challenge, events } = d.store.ownerBegin([{ op: 'project_title', project: 'film', title: 'A name since' }]);
  d.store.ownerFinish({ challenge, events });
  assert.equal((await begun).project.title, 'A name since');
});

test('what the camera does in a clip is what the profile of the clip says, for whoever asks, also where it is held or measured again', () => {
  const store = openStore(':memory:');
  createStory({ store });
  createScenePlans({ store });
  const { project, clips } = makeRealSize(store, { size: { clips: 24, parts: 2, versions: 1, shots: 4, rules: 1, reads: 1, whole: true } });
  const owner = (op) => { const { challenge, events } = store.ownerBegin([op]); store.ownerFinish({ challenge, events }); };
  const readers = { owner: OWNER, agent: { seen: () => true, shown: () => false }, other: { seen: () => false, shown: () => false } };
  const told = (facts) => facts?.filter((f) => f.kind === 'camera_motion').map((f) => [f.label, f.from_s, f.to_s, f.raw]);
  const same = (when) => {
    for (const [who, reader] of Object.entries(readers)) {
      const { clips: whole } = projectClipProfiles(store, project, reader);
      const mine = cameraMoves(store, project, reader);
      for (const c of clips) assert.deepEqual(told(mine.get(c.id)?.facts), told(whole.get(c.id)?.facts), `${when}: ${who}, ${c.id}`);
    }
  };
  same('as it was made');
  assert.ok(new Set(clips.flatMap((c) => told(cameraMoves(store, project, OWNER).get(c.id).facts).map(([label]) => label))).size >= 5);
  owner({ op: 'hold', asset: clips[2].id, hold: true });
  owner({ op: 'hold', asset: clips[3].id, hold: [[0, 4]] });
  same('with two clips held');
  assert.equal(cameraMoves(store, project, readers.agent).get(clips[2].id), undefined);
  assert.equal(cameraMoves(store, project, OWNER).get('a0000000000000000'), undefined, 'a clip that is not in the film');
  // Measured again: the newest run counts, and an older one that says something late does not.
  const eye = extractorActor('vision', 'Vision', '2');
  const run = () => store.startRun(eye, project, { asset: clips[5].id });
  const see = (at, moves) => store.observe(at, [{ name: 'vision.frames', about: { asset: clips[5].id }, value: { frames: Array.from({ length: 9 }, (_, t) => ({ t, moves, grow: 0 })) } }]);
  const [older, newer] = [run(), run()];
  see(newer, [0.3, 0]);
  see(older, [0, 0.3]);
  same('measured again');
  assert.deepEqual(told(cameraMoves(store, project, OWNER).get(clips[5].id).facts).map(([label]) => label), ['pan_right']);
  const before = loadShotSignals(store.db, project, new Set([clips[5].id, clips[6].id]));
  assert.throws(() => store.atomic(() => { see(run(), [0, 0]); same('in a write'); throw new Error('undone'); }), /undone/);
  same('after a write that was undone');
  const since = loadShotSignals(store.db, project, new Set([clips[5].id, clips[6].id]));
  assert.deepEqual(since, before);
  see(run(), [-0.3, 0]);
  assert.equal(loadShotSignals(store.db, project, new Set([clips[6].id])).get(clips[6].id), since.get(clips[6].id), 'a clip nothing new was found in is not read again');
  same('and measured once more');
  store.close();
});
