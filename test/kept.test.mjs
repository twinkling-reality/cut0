// What cut0 keeps of a film between two reads (src/newest.mjs), held beside a full read after thousands of
// events of every kind cut0 knows, in an order that looks random and is the same for the same seed. A seed
// that failed is run again with: CUT0_SEED=<seed> node --test test/kept.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { openStore, DAEMON, OWNER, agentActor, extractorActor } from '../src/store.mjs';
import { OWNER_KINDS, AGENT_KINDS, EXTRACTOR_KINDS, DAEMON_KINDS } from '../src/store-schema.mjs';
import { compareKept, fileLinks, found } from '../src/newest.mjs';
import { analyzersOfProject, loadRunsIndex, projectClipProfiles } from '../src/footage-analysis.mjs';
import { copyIndexOf } from '../src/copies.mjs';
import { loadShotSignals } from '../src/shot-signals.mjs';
import { projectCoverage } from '../src/coverage.mjs';
import { boardFind } from '../src/board-find.mjs';
import { createOwnerViews } from '../src/owner-views.mjs';
import { createVersionResults } from '../src/version-results.mjs';
import { tmpDir } from './helpers.mjs';

const EVENTS = Number(process.env.CUT0_EVENTS) || 3000;
const SEEDS = process.env.CUT0_SEED ? [Number(process.env.CUT0_SEED)] : [1, 20, 300];
const FILMS = ['made-up', 'made-up-too'];
const clipId = (n) => `a${n.toString(16).padStart(16, '0')}`;

// What a look at two clips said of them.
const copied = (asset, same) => ({ of: same ? asset : null, looked: [{ asset, same }] });

// Two clips of one length whose pictures move alike, and that do not sound unlike, are copies: there are
// three ways to do either, and two of them say enough.
const CURVES = [(i) => -20 - i, (i) => -20 - (i % 3), (i) => -20 - ((i * 7) % 5)].map((f) => Array.from({ length: 14 }, (_, i) => f(i)));
const TIMES = CURVES[0].map((_, i) => i / 5 + 0.1);

// The same numbers for the same seed (mulberry32).
function numbers(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// An event of any kind, with words in every field that any of them reads.
const WORDS = `title text name value project path type asset tag subject predicate basis how target verdict key lane scene branch label rationale state kind quote measure
  level scope sha256 file hash choice decision lever person cell place note post op statement outlet identity precedent from_level to_level concept version to from source
  run data role child parent thread context fact setup payoff route reason ref relation strength class action platform shape colour guide step checked goal why answer by id prefLabel digest into`;
const ANY = {
  ...Object.fromEntries(WORDS.split(/\s+/).map((k) => [k, 'made up'])), status: 'open', n: 1, seq: 1, event: 1, confidence: 0.5, from_s: 0, to_s: 1, supersedes: null,
  ...Object.fromEntries('options branches media scopes subgoals cites evidence alternatives parts assets steps'.split(' ').map((k) => [k, []])),
};
const OWN = {
  precedent: { source: [], kind: 'note', scope: 'item' }, practice: { source: [] }, verdict: { target: 'b1', verdict: 'reject' },
  happening: { act: 'take_back' }, clock: { act: 'take_back' }, clip_answer: { act: 'skip', key: 'q0000000000000001' },
  branch: { ranges: [{ asset: clipId(1), in: 0, out: 1 }], sources: [] }, asset: { type: 'video', probe: { duration: 9, width: 1920, height: 1080 } }, run: { params: {} },
};
const ACTORS = {
  extractor: { kinds: [...EXTRACTOR_KINDS, 'step'], env: { ...extractorActor('fcp-library', 'cut0.fcp', 'test') } },
  daemon: { kinds: DAEMON_KINDS, env: DAEMON },
  relayed: { kinds: AGENT_KINDS, env: { actor: 'relayed', type: 'agent', relayed_by: 'lead' } },
  agent: { kinds: AGENT_KINDS, env: agentActor('editor', { tool: 'made', version: '1' }) },
  owner: { kinds: OWNER_KINDS, env: OWNER },
};
const KINDS = [...new Set(Object.values(ACTORS).flatMap((a) => a.kinds))];

function anyEvent(store, kind, project, { clip, run, n = 1 }) {
  const about = { asset: clip };
  const ref = kind.startsWith('asset') && kind !== 'asset_tag' && kind !== 'asset_label' ? clip : (id) => `${kind === 'run' ? 'r' : kind === 'observation' ? 'o' : 'x'}${id}`;
  let why = null;
  for (const { kinds, env } of Object.values(ACTORS)) {
    if (!kinds.includes(kind)) continue;
    try { return store.appendEvents([{ env: { ...env, project, ref, about, class: 'D', ...(kind === 'observation' ? { run } : {}) }, kind, payload: { ...ANY, ...OWN[kind], ...(['post', 'token'].includes(kind) ? { key: `${n}`, hash: `${n}` } : {}) } }]); } catch (e) { why = e; }
  }
  throw new Error(`no ${kind} could be written: ${why?.message}`, { cause: why });
}

const answer = (fn) => { try { return JSON.stringify(fn()); } catch (e) { return `refused: ${e.message}`; } };

async function live(seed) {
  const rnd = numbers(seed);
  const pick = (list) => list[Math.floor(rnd() * list.length)];
  const dir = tmpDir('kept');
  let file = path.join(dir, 'cut0.db');
  const copy = path.join(dir, 'copy.db');
  let store = null;
  let beside = null; // another reader of the same file, open while the log is set back under it
  let runs = new Map(FILMS.map((p) => [p, []]));
  const seen = new Set();
  let clips = 0;
  let written = 0;
  let made = 0;
  let wrote = 'nothing';
  const open = () => { store = openStore(file); };
  const close = () => { store.close(); };
  const look = () => {
    for (const p of FILMS) {
      for (const read of [fileLinks, found, loadRunsIndex, copyIndexOf, projectCoverage]) read(store, p);
      signals(store, p);
      boardFind(store, new URLSearchParams({ project: p, q: 'made' }));
      createVersionResults({ store }).learning(p);
      for (const read of [fileLinks, found, loadRunsIndex]) read(beside, p);
    }
  };
  const clip = () => clipId(1 + Math.floor(rnd() * Math.max(1, clips)));
  const signals = (s, p) => [...loadShotSignals(s.db, p, new Set(Array.from({ length: clips }, (_, i) => clipId(i + 1))))].map(([id, of]) => [id, [...of]]);
  const extractors = ['prints', 'speech', 'fcp-library', 'vlm-sent', 'loudness'].map((x) => extractorActor(x, 'made', 'test'));
  const newClip = (p) => { clips++; const id = clipId(clips); store.recordAsset(extractorActor('probe', 'made', 'test'), p, { id, path: `/made/${id}.mov`, type: 'video', probe: { duration: 1 + (clips % 7), width: 1920, height: 1080, rate: '25' } }); };
  const steps = [
    [3, 'a clip', newClip],
    [1, 'a clip at another path', (p) => store.recordAsset(extractorActor('probe', 'made', 'test'), p, { id: clip(), path: `/made/again/${Math.floor(rnd() * 20)}.mp4`, type: 'video', probe: { duration: 5 } })],
    [10, 'a run over one clip', (p) => runs.get(p).push(store.startRun(pick(extractors), p, { asset: clip() }))],
    [10, 'a run over many clips', (p) => runs.get(p).push(store.startRun(pick(extractors), p, {}))],
    [40, 'what a run found, new or old', (p) => {
      const run = rnd() < 0.7 ? runs.get(p).at(-1) : pick(runs.get(p));
      if (!run) return;
      store.observe(run, Array.from({ length: 1 + Math.floor(rnd() * 4) }, () => {
        const name = pick(['fcp.file', 'fcp.file', 'fcp.use', 'made.up', 'made.up.too', 'loudness.momentary', 'motion.ydif', 'vlm.shot', 'music.beats', 'copy.of']);
        const value = name === 'fcp.file' ? { asset: pick([clip(), clip(), clip(), null, 'no clip']) } : name === 'fcp.use' ? { sequence: clip() } : name === 'copy.of' ? copied(clip(), rnd() < 0.5) : { values: pick(CURVES), times: TIMES, beats: [1] };
        return { name, about: { asset: clip() }, value };
      }));
    }],
    [4, 'another name for the film', (p) => store.appendEvents([{ env: { ...OWNER, project: p, ref: p }, kind: 'project_title', payload: { title: `Made up ${Math.floor(rnd() * 100)}` } }])],
    [30, 'an event of any kind', (p) => {
      const left = KINDS.filter((k) => !seen.has(k));
      const kind = left.length ? pick(left) : pick(KINDS);
      if (kind === 'observation' && !runs.get(p).length) return;
      anyEvent(store, kind, kind === 'project' ? `film-${written}` : p, { clip: clip(), run: pick(runs.get(p)), n: ++made });
      seen.add(kind);
      wrote += `: ${kind}`;
    }],
    [2, 'one look in between', (p) => pick([fileLinks, found, loadRunsIndex, copyIndexOf])(store, p)],
  ];
  const all = steps.reduce((n, [w]) => n + w, 0);
  const step = () => {
    let at = rnd() * all;
    const [, what, does] = steps.find(([w]) => (at -= w) < 0);
    wrote = what;
    does(pick(FILMS));
  };
  const undone = () => {
    const kept = new Map([...runs].map(([p, list]) => [p, [...list]]));
    const [had, kinds] = [clips, [...seen]];
    assert.throws(() => store.atomic(() => { for (let i = 0; i < 5; i++) step(); if (rnd() < 0.6) look(); throw new Error('undone'); }), /undone/);
    [runs, clips] = [kept, had];
    seen.clear();
    for (const k of kinds) seen.add(k);
    wrote = 'a write that was undone';
  };
  const last = () => store.db.prepare('SELECT max(id) AS n FROM events').get().n;
  const known = () => { for (const p of FILMS) runs.set(p, store.db.prepare('SELECT id FROM runs WHERE project = ? ORDER BY event').all(p).map((r) => r.id)); };
  // The log ends earlier than it did, and goes on from there under the same numbers.
  const setBack = () => {
    const to = last() - 1 - Math.floor(rnd() * 150);
    close();
    const db = new DatabaseSync(file);
    db.exec(`DROP TRIGGER events_no_delete; DELETE FROM events WHERE id > ${to}`);
    db.close();
    open();
    store.rebuildViews();
    known();
    wrote = `the log set back to event ${to}`;
  };
  // The copy from before in its place, in a folder of another name.
  const restored = () => {
    close();
    beside.db.close();
    const moved = path.join(dir, `moved-${written}`);
    fs.mkdirSync(moved);
    file = path.join(moved, 'cut0.db');
    fs.copyFileSync(copy, file);
    open();
    beside = { db: new DatabaseSync(file, { readOnly: true }) };
    known();
    wrote = 'the copy put back, in a folder that moved';
  };
  const hold = async () => {
    look();
    for (const [who, s, least] of [['the store', store, 16], ['another reader', beside, 6]]) {
      const { compared, differed } = await compareKept(s, { between: () => {} });
      assert.deepEqual(differed, [], `${who}: what is kept is not what a full read says`);
      assert.ok(compared >= least, `${who}: only ${compared} things were held beside a full read`);
    }
  };
  // What the board says, from what this store kept through all of it and from one that was just opened.
  const boards = () => {
    const other = openStore(file);
    try {
      for (const p of FILMS) {
        const q = new URLSearchParams({ project: p, limit: '200' });
        for (const [what, say] of Object.entries({
          media: (s) => createOwnerViews({ store: s }).route('/api/board/media', q),
          analyzers: (s) => analyzersOfProject(s, p),
          clips: (s) => [...projectClipProfiles(s, p).clips],
          coverage: (s) => projectCoverage(s, p),
          signals: (s) => signals(s, p),
        })) assert.equal(answer(() => say(store)), answer(() => say(other)), `${what} of ${p} is not what a cut0 that was just started says`);
      }
    } finally { other.close(); }
  };
  try {
    open();
    beside = { db: new DatabaseSync(file, { readOnly: true }) };
    for (const p of FILMS) { store.createProject(DAEMON, { id: p, title: p }); for (let i = 0; i < 4; i++) newClip(p); }
    look();
    let next = 100;
    let turn = 0;
    while (written < EVENTS) {
      const before = last();
      // Now and then right before and after one step: among a hundred events another may hide what one missed.
      const closely = rnd() < 0.15;
      if (closely) look();
      if (rnd() < 0.04) undone(); else step();
      written += last() - before;
      if (closely) await hold();
      if (written < next) continue;
      next += 100;
      turn++;
      if (turn === 5) store.db.exec(`VACUUM INTO '${copy}'`);
      await hold();
      if (turn % 7 === 0) { setBack(); await hold(); }
      if (turn % 12 === 0) { restored(); await hold(); }
      if (turn % 10 === 0) boards();
    }
    assert.deepEqual(KINDS.filter((k) => !seen.has(k)), [], 'every kind cut0 knows was in the log');
    boards();
  } catch (e) {
    e.message = `CUT0_SEED=${seed}, after ${written} events, the last thing ${wrote}: ${e.message}`;
    throw e;
  } finally {
    try { close(); } catch { /* it was closed when it failed */ }
    try { beside?.db.close(); } catch { /* the same */ }
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

for (const seed of SEEDS) test(`what is kept of two films is what a full read says through ${EVENTS} events of every kind, seed ${seed}`, () => live(seed));
