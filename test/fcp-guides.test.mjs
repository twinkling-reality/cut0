// "Show me how" guides: the steps between two versions stored as a guide record linked to the
// version, written by the daemon, read by the owner and through the door. Synthetic FCPXML only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { tmpDir } from './helpers.mjs';
import { grid, doc, clipOf, el } from './fcpxml-fixtures.mjs';
import { openStore, OWNER, DAEMON, agentActor, extractorActor } from '../src/store.mjs';
import { seedConcepts } from '../src/seed.mjs';
import { guideForVersion, guideForRead, createGuideViews, MOST_GUIDING, MOST_WAITING } from '../src/fcp/guides.mjs';

const lane = agentActor('run-1', { tool: 'test-model' });
const ids = [1, 2, 3].map((n) => `a${String(n).padStart(16, '0')}`);

function fresh(name) {
  const dir = tmpDir(name);
  const s = openStore(path.join(dir, 'cut0.db'));
  seedConcepts(s);
  s.createProject(DAEMON, { id: 'demo', title: 'Demo' });
  const x = extractorActor('probe', 'ffprobe', 'test');
  ids.forEach((id, i) => s.recordAsset(x, 'demo', { id, path: `/Volumes/Footage/shot-${i + 1}.mov`, type: 'video', probe: { type: 'video', duration: 3600 } }));
  let n = 0;
  s.version = (text, clips, env = lane) => {
    const file = path.join(dir, `v${++n}.fcpxml`);
    fs.writeFileSync(file, text);
    return s.recordExport(env, 'demo', { name: `cut ${n}`, file, sha256: crypto.createHash('sha256').update(text).digest('hex'), info: { clips: clips.map((c) => ({ asset: ids[c - 1] })) } }).ref;
  };
  return s;
}

const g = grid('25');
const one = doc(g, [clipOf(g, 1, { at: 0, frames: 100 }), clipOf(g, 2, { at: 100, frames: 50 })]);
const two = doc(g, [clipOf(g, 1, { at: 0, frames: 30 }), clipOf(g, 1, { at: 30, from: 60, frames: 40 }), clipOf(g, 2, { at: 70, frames: 50 }),
  clipOf(g, 3, { at: 120, frames: 25, children: [el('adjust-stabilization', { type: 'smoothCam' })] })]);

test('a version\'s guide: the steps from the version before it, linked to both, written by the daemon', async () => {
  const s = fresh('guide-version');
  const x1 = s.version(one, [1, 2], agentActor('run-0'));
  const x2 = s.version(two, [1, 2, 3]);
  const id = await guideForVersion(s, { project: 'demo', version: x2, run: 'run-1', made: [x2] });
  const guide = s.getGuide(id);
  assert.equal(guide.author, DAEMON.actor);
  assert.equal(guide.class, 'D');
  assert.deepEqual(guide.app, { name: 'Final Cut Pro', version: '13.0' });
  assert.deepEqual(guide.source_runs, [{ run: 'run-1', from: x1, to: x2 }]);
  const steps = guide.subgoals.flatMap((sg) => sg.steps);
  assert.deepEqual(steps.map((x) => x.control), ['View > Skimming', 'Trim > Blade', 'Trim > Blade', 'Edit > Delete', 'Mark > Set Range Start, Mark > Set Range End', 'Edit > Append to Storyline']);
  assert.equal(steps[3].technique, 'jump-cut');
  assert.ok(steps.every((x) => x.who === 'owner' && x.fade === 'full' && JSON.stringify(x.evidence) === JSON.stringify([x2, x1])));
  assert.match(steps[4].do, new RegExp(`the clip of ${ids[2]}`), 'media by cut0 asset id');
  assert.ok(guide.subgoals.every((sg) => sg.why_source.every((u) => u.startsWith('https://support.apple.com/guide/final-cut-pro/'))));
  assert.equal(guide.pitfalls.length, 1);
  assert.match(guide.pitfalls[0].text, /adjust-stabilization/);
  assert.ok(!/Volumes|shot-\d|Private project name/.test(JSON.stringify(guide)), 'no path, file or project name');
  assert.equal(await guideForVersion(s, { project: 'demo', version: x2, run: 'run-1', made: [x2] }), id, 'one guide a version');
  s.close();
});

test('a guide of more edits than it has subgoals packs them, each label within what a guide holds', async () => {
  const s = fresh('guide-pack');
  const fx = { effects: [['e1', 'Glow '.repeat(60).trim(), 'FFGlow']] };
  const clips = (n, first = []) => Array.from({ length: n }, (_, i) => clipOf(g, 1, { at: i * 10, from: i * 10, frames: 10, ...(i < 2 ? { children: first } : {}) }));
  s.version(doc(g, clips(1), fx), [1], agentActor('run-0'));
  const x2 = s.version(doc(g, clips(41, [el('filter-video', { ref: 'e1' })]), fx), [1]);
  const guide = s.getGuide(await guideForVersion(s, { project: 'demo', version: x2, run: 'run-1', made: [x2] }));
  assert.equal(guide.subgoals.length, 21);
  assert.match(guide.subgoals.at(-1).label, /^Add Glow Glow/);
  assert.ok(guide.subgoals.every((sg) => sg.label.length <= 300));
  s.close();
});

test('what holds for every lane in a guide is said with why it is worth following, and takes no place from the pitfalls', async () => {
  const s = fresh('guide-notes');
  const stab = [el('adjust-stabilization', { type: 'smoothCam' })];
  const clips = (more) => Array.from({ length: 20 }, (_, i) => clipOf(g, 1, { at: i * 10, from: i * 10, frames: 10, children: [...more, ...(i === 0 ? [clipOf(g, 2, { at: 2, frames: 5, lane: 2 })] : [])] }));
  s.version(doc(g, clips([])), [1, 2], agentActor('run-0'));
  const x2 = s.version(doc(g, clips(stab).map((c, i) => (i === 0 ? c.replace('lane="2"', 'lane="3"') : c))), [1, 2]);
  const guide = s.getGuide(await guideForVersion(s, { project: 'demo', version: x2, run: 'run-1', made: [x2] }));
  assert.match(guide.subgoals.flatMap((sg) => sg.steps).map((st) => st.do).join(' '), /lane 3/);
  assert.match(guide.why, /^To make the change yourself, in Final Cut Pro's own commands, and see which techniques it uses\. In these steps, a lane is the number Final Cut Pro keeps/);
  assert.equal(guide.pitfalls.length, 20);
  assert.ok(guide.pitfalls.every((p) => /adjust-stabilization/.test(p.text)), 'twenty changes, each its own pitfall');
  s.close();
});

test('a first version is built from an empty project; versions of the same run are not each other\'s base', async () => {
  const s = fresh('guide-first');
  const x1 = s.version(one, [1, 2]);
  const x2 = s.version(two, [1, 2, 3]);
  const guide = s.getGuide(await guideForVersion(s, { project: 'demo', version: x2, run: 'run-1', made: [x1, x2] }));
  assert.deepEqual(guide.source_runs, [{ run: 'run-1', to: x2 }]);
  assert.match(guide.goal, /from an empty project/);
  assert.deepEqual(guide.subgoals.flatMap((sg) => sg.steps).filter((x) => x.control.startsWith('Edit')).map((x) => x.control),
    ['Edit > Append to Storyline', 'Edit > Append to Storyline', 'Edit > Append to Storyline', 'Edit > Append to Storyline']);
  s.close();
});

test('a version file changed on disk, or no change at all, makes no guide', async () => {
  const s = fresh('guide-refusals');
  const x1 = s.version(one, [1, 2]);
  const x2 = s.version(one, [1, 2]);
  // Identical exports return null immediately without spawning a worker thread (succeeds even with ms: 1)
  assert.equal(await guideForVersion(s, { project: 'demo', version: x2, run: 'run-1', made: [x2], ms: 1 }), null, 'the same timeline twice skips worker');
  fs.appendFileSync(s.getExport(x1).file, '<!-- changed -->');
  await assert.rejects(guideForVersion(s, { project: 'demo', version: x1, run: 'run-1', made: [x1] }), (e) => e.name === 'Refusal' && e.status === 409 && /changed since cut0 wrote it/.test(e.message));
  await assert.rejects(guideForVersion(s, { project: 'demo', version: 'x99', run: 'run-1', made: [] }), (e) => e.name === 'Refusal' && e.status === 404);
  assert.equal(s.listGuides({ project: 'demo' }).length, 0);
  s.close();
});

test('a version\'s steps are worked out off the daemon\'s thread, and a guide that takes longer than its time is not made', async () => {
  const s = fresh('guide-deadline');
  s.version(one, [1, 2]);
  const x2 = s.version(two, [1, 2, 3]);
  await assert.rejects(guideForVersion(s, { project: 'demo', version: x2, run: 'run-1', made: [x2], ms: 1 }), /its steps took longer than 0.001 s/);
  const stop = new AbortController();
  const made = guideForVersion(s, { project: 'demo', version: x2, run: 'run-1', made: [x2], signal: stop.signal });
  stop.abort();
  await assert.rejects(made, /stopped before its steps were made/);
  assert.equal(s.listGuides({ project: 'demo' }).length, 0);
  // the thread stays free while the steps are made
  let ticks = 0;
  const tick = setInterval(() => { ticks++; }, 1);
  const id = await guideForVersion(s, { project: 'demo', version: x2, run: 'run-1', made: [x2] });
  clearInterval(tick);
  assert.match(id, /^g\d+$/);
  assert.ok(ticks > 0);
  s.close();
});

test('the owner reads the guides of a project, or of one version', async () => {
  const s = fresh('guide-view');
  s.version(one, [1, 2]);
  const x2 = s.version(two, [1, 2, 3]);
  const id = await guideForVersion(s, { project: 'demo', version: x2, run: 'run-1', made: [x2] });
  const views = createGuideViews({ store: s });
  assert.equal(views.route('/api/board/other', new URLSearchParams()), undefined);
  assert.deepEqual(views.route('/api/board/guides', new URLSearchParams({ project: 'demo' })).guides.map((x) => x.id), [id]);
  assert.deepEqual(views.route('/api/board/guides', new URLSearchParams({ project: 'demo', version: x2 })).guides.map((x) => x.id), [id]);
  assert.deepEqual(views.route('/api/board/guides', new URLSearchParams({ project: 'demo', version: 'x1' })).guides, []);
  assert.throws(() => views.route('/api/board/guides', new URLSearchParams({ project: 'demo', version: 'nope' })), (e) => e.name === 'Refusal' && /version/.test(e.message));
  assert.throws(() => views.route('/api/board/guides', new URLSearchParams()), (e) => e.name === 'Refusal');
  // The owner met the jump cut in this guide and did it unaided in a later work: learned, so in
  // the next version's guide it is a hint.
  s.createProject(DAEMON, { id: 'later', title: 'Later' });
  const there = s.addGuide(lane, 'later', { title: 'Cut', goal: 'g', why: 'w', subgoals: [{ label: 'cut', steps: [{ do: 'Cut', why: 'w', check: 'c', technique: 'jump-cut' }] }] }).id;
  s.addPractice(OWNER, 'later', { guide: there, step: 1, state: 'done-unaided' });
  const x3 = s.version(doc(g, [clipOf(g, 1, { at: 0, frames: 30 }), clipOf(g, 1, { at: 30, from: 60, frames: 10 }), clipOf(g, 1, { at: 40, from: 90, frames: 10 }), clipOf(g, 2, { at: 50, frames: 50 }),
    clipOf(g, 3, { at: 100, frames: 25, children: [el('adjust-stabilization', { type: 'smoothCam' })] })]), [1, 2, 3]);
  const next = s.getGuide(await guideForVersion(s, { project: 'demo', version: x3, run: 'run-2', made: [x3] }));
  const jump = next.subgoals.flatMap((sg) => sg.steps).filter((x) => x.technique === 'jump-cut');
  assert.ok(jump.length && jump.every((x) => x.fade === 'hint'), JSON.stringify(next.subgoals.map((sg) => sg.steps.map((x) => [x.control, x.fade]))));
  s.close();
});

test('a stored guide that leaves out steps past what a subgoal holds says how many, and which of them name connected items that share time', () => {
  const s = fresh('guide-left');
  const read = s.version(one, [1, 2]);
  const st = (i, check) => ({ do: `Step ${i}.`, why: 'to test', check, panel: 'timeline', control: 'Timeline', at: `00:00:${String(i % 60).padStart(2, '0')}:00`, who: 'owner', action: { op: 'look' } });
  const steps = Array.from({ length: 70 }, (_, i) => st(i, i === 64 ? 'the clip of a1 at 00:00:04:00 and the clip of a2 at 00:00:04:10 share time in lane 1: look' : 'it is done'));
  const guide = s.getGuide(guideForRead(s, { project: 'demo', sequence: ids[0], run: read, how: { subgoals: [{ label: 'Many', why_source: [], steps }], unsupported: [], notes: [] } }));
  assert.equal(guide.subgoals[0].steps.length, 60);
  assert.deepEqual(guide.pitfalls.map((p) => p.text), ['10 steps are left out: a subgoal holds at most 60 steps. 1 of them says which connected items share time, at 00:00:04:00: look at where Final Cut Pro puts them there.']);
  // the line is kept when there are more pitfalls than a guide holds
  const many = Array.from({ length: 30 }, (_, i) => ({ step: 'clip.added', text: `cut0 cannot turn this change into Final Cut steps: change ${i}` }));
  const full = s.getGuide(guideForRead(s, { project: 'demo', sequence: ids[0], run: read, how: { subgoals: [{ label: 'Many', why_source: [], steps }], unsupported: many, notes: [] } }));
  assert.match(full.pitfalls[0].text, /^10 steps are left out/);
});

test('guides are worked out on at most two threads at once, each with a heap of its own; the rest wait their turn, and past those none is made', async () => {
  const s = fresh('guide-threads');
  s.version(one, [1, 2]);
  const xs = Array.from({ length: MOST_GUIDING + MOST_WAITING + 1 }, () => s.version(two, [1, 2, 3]));
  const all = xs.map((x) => guideForVersion(s, { project: 'demo', version: x, run: 'run-1', made: xs }).then((id) => id, (e) => e.message));
  const got = await Promise.all(all);
  assert.equal(got.filter((x) => /^g\d+$/.test(x)).length, MOST_GUIDING + MOST_WAITING);
  assert.deepEqual(got.filter((x) => !/^g\d+$/.test(x)), [`${MOST_GUIDING} guides were being made and ${MOST_WAITING} more waited`]);
  // a thread that needs more heap than it has ends, and the guide is not made
  const x = s.version(one, [1, 2]);
  await assert.rejects(guideForVersion(s, { project: 'demo', version: x, run: 'run-2', made: [x], heapMb: 1 }), /took more than 1 MB to work out|stopped with code/);
  s.close();
});

test('a guide whose thread cannot start gives its place back, and the guides around it are made', async () => {
  const s = fresh('guide-thread-start');
  s.version(one, [1, 2]);
  const xs = Array.from({ length: MOST_GUIDING + 1 }, () => s.version(two, [1, 2, 3]));
  // what the thread is given cannot be sent to it, so it does not start
  const broken = new Proxy(s, { get: (t, k) => (k === 'listConcepts' ? () => [{ id: Symbol('not sent') }] : typeof t[k] === 'function' ? t[k].bind(t) : t[k]) });
  const ask = (store, x) => guideForVersion(store, { project: 'demo', version: x, run: 'run-1', made: xs }).then((id) => id, (e) => e.name);
  // the third waits for a place, and gets one when the first is made
  const got = await Promise.all([ask(s, xs[0]), ask(s, xs[1]), ask(broken, xs[2])]);
  assert.deepEqual([/^g\d+$/.test(got[0]), /^g\d+$/.test(got[1]), got[2]], [true, true, 'DataCloneError']);
  // every place is free again: as many guides as may run and wait are all made
  const more = Array.from({ length: MOST_GUIDING + MOST_WAITING }, () => s.version(two, [1, 2, 3]));
  const made = await Promise.all(more.map((x) => guideForVersion(s, { project: 'demo', version: x, run: 'run-2', made: [...xs, ...more] })));
  assert.ok(made.every((id) => /^g\d+$/.test(id)));
  s.close();
});
