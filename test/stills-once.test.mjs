// A clip that Claude described for another film of this Mac is described in this one too, for nothing (ingest/handlers/copy.mjs
// saidBefore): its stills went once and are paid for. What was paid is counted where it was paid, also as cut0 wrote it on
// 18 December 2026, before each send had a record of its own. All of it is made up (stills-made.mjs).
import test from 'node:test';
import assert from 'node:assert/strict';
import { DAEMON } from '../src/store.mjs';
import { STILLS_CALL_MAX_USD } from '../src/stills-sent.mjs';
import { waitFor } from './helpers.mjs';
import { HELD, OPEN, film, saidThen } from './stills-made.mjs';

const NOW = 'claude-sonnet-5-6';
const THEN = 'claude-sonnet-4-6';
// What stands of a clip in a film: of each time it was described the words with their seconds, who said them, and what it was asked.
const told = (store, project, asset) => store.db.prepare("SELECT id, tool, version, params FROM main.runs WHERE project = ? AND asset = ? AND extractor = 'cut0.vlm' ORDER BY event").all(project, asset).map((r) => {
  const p = JSON.parse(r.params);
  return { id: r.id, by: [r.tool, r.version, p.model], asked: [p.pass, p.moment_range ?? null, p.keyframes_s, p.max_px], params: p, words: store.listObservations({ project, run: r.id, latest: false, full: true }).map((o) => ({ about: o.about, text: o.value.shot_description, value: o.value, class: o.class, derived: o.derived_from ?? [] })).sort((a, b) => a.about.in_s - b.about.in_s) };
});
const same = (list) => list.map(({ by, asked: q, words }) => ({ by, asked: q, words: words.map(({ about, text, class: c }) => ({ about, text, class: c })) }));
// The film of before: some of the clips of the ferry film are in it too, the very same files, described on 18 December.
function older(x) {
  const { store } = x.d;
  store.createProject({ actor: 'lead', type: 'agent' }, { id: 'winter', title: 'A made-up winter film' });
  for (const id of [...OPEN.slice(0, 6), HELD]) x.add(id, { project: 'winter' });
  const say = (id, how) => saidThen(store, 'winter', id, how);
  say(OPEN[0], { text: 'Two people board', segs: [[0, 2.5], [2.5, 6]] });
  say(OPEN[0], { text: 'One of them waves', range: [0.5, 2.5], segs: [[0.5, 2.5]], cost: 0.0112 });
  say(OPEN[0], { text: 'The ramp goes up', range: [3, 5], segs: [[3, 5]], cost: 0.0112 });
  say(OPEN[1], { text: 'What was said first' }); say(OPEN[1], { text: 'What was said last' });
  say(OPEN[2], { text: 'An older look' }); say(OPEN[2], { text: 'A gull lands', range: [1, 3], segs: [[1, 3]], cost: 0.0112 });
  say(OPEN[3], { text: 'Held in part since' });
  say(OPEN[4], { text: 'Read off another file', params: { carried_from: { asset: OPEN[0], run: 'r1', offset_s: 0 } } });
  say(OPEN[5], { segs: [] });
  say(HELD, { text: 'Never to be read' });
  store.hold(DAEMON, { asset: OPEN[3], hold: [[4, 5]], project: 'ferry' });
}

test('what Claude said of a clip for another film stands in this one from the next start on, for nothing, and names nothing of that film', { timeout: 300000 }, async () => {
  await film(async (x) => {
    older(x);
    saidThen(x.d.store, 'ferry', OPEN[2], { text: 'A newer look of its own', model: NOW, cost: 0.02 });
    await x.again();
    const { store } = x.d; const mine = (id) => told(store, 'ferry', id); const theirs = (id) => told(store, 'winter', id);
    await waitFor(() => mine(OPEN[2]).length === 2);
    assert.deepEqual(same(mine(OPEN[0])), same(theirs(OPEN[0])), 'the clip and both its moments, in their order');
    assert.deepEqual(same(mine(OPEN[1])), same(theirs(OPEN[1]).slice(1)), 'of two answers to one question the last');
    assert.deepEqual(mine(OPEN[2]).map((r) => r.words[0].text), ['A newer look of its own', 'A gull lands'], 'what this film was told itself stays, and what it never asked is added');
    for (const id of [OPEN[3], OPEN[4], OPEN[5], HELD]) assert.deepEqual(mine(id), [], id);
    assert.deepEqual(mine(OPEN[0])[0].by, ['Anthropic Claude Sonnet Vision', `${THEN}; cloud-vlm-1`, THEN], 'credited to who said it');
    // Nothing of the film it was said for, and nothing of what was paid there.
    const written = mine(OPEN[0]).concat(mine(OPEN[1])); const ids = theirs(OPEN[0]).concat(theirs(OPEN[1])).map((r) => r.id);
    for (const r of written) {
      const all = JSON.stringify([r.params, r.words]);
      assert.ok(r.params.read_before === true && !all.includes('winter') && !ids.some((id) => all.includes(`"${id}"`)), all);
      assert.deepEqual([r.params.cost_usd, r.params.input_tokens, r.params.output_tokens, r.words.every((w) => !w.value.cost_usd && !w.derived.length)], [undefined, undefined, undefined, true]);
    }
    // Started again it writes nothing more.
    const events = () => store.db.prepare("SELECT count(*) AS n FROM main.runs WHERE extractor = 'cut0.vlm'").get().n;
    const n = events(); await x.again();
    assert.deepEqual([x.d.store.db.prepare("SELECT count(*) AS n FROM main.runs WHERE extractor = 'cut0.vlm'").get().n, x.d.store.verifyChain().ok], [n, true]);
  });
});

test('what was paid on 18 December is counted in the film it was paid for, also once its folder is out of that film', { timeout: 300000 }, async () => {
  await film(async (x) => {
    older(x);
    saidThen(x.d.store, 'winter', OPEN[5], { text: 'It did not say what it cost', cost: 0 });
    await x.again();
    await waitFor(() => told(x.d.store, 'ferry', OPEN[2]).length === 2);
    const spent = async (project) => { const s = await x.said(project); return [s.clips, s.stills, Math.round(s.cost_usd * 1e6) / 1e6, s.unknown_costs, s.last === null]; };
    // Eight answers of four stills, one of them with no cost said, which counts as the most a call may cost, and three of two; the
    // one read off another file sent none.
    const was = [6, 8 * 4 + 3 * 2, Math.round((7 * 0.0247 + 3 * 0.0112 + STILLS_CALL_MAX_USD) * 1e6) / 1e6, 1, false];
    assert.deepEqual([await spent('winter'), await spent('ferry')], [was, [0, 0, 0, 0, true]]);
    const { store } = x.d; const { path: at } = store.assetPaths(OPEN[0], 'winter')[0]; const folder = at.slice(0, at.lastIndexOf('/'));
    store.addFolder(DAEMON, 'winter', { path: folder });
    store.ownerFinish(store.ownerBegin([{ op: 'take_out', project: 'winter', folder }]));
    assert.deepEqual([store.listAssets('winter').length, await spent('winter')], [0, was], 'what went stays counted, and so does the limit');
  });
});
