// The frame rate and the length of a version where an editor sees them: the file for Final Cut Pro and the
// preview. A version counts in its own rate, else in the film's, else in the one most of its clips have, and
// every cut, length and sound is where the version has it, to the frame, whatever its clips were filmed at.
// Every clip, version and word here is made up.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { extractorActor } from '../src/store.mjs';
import { buildFcpxml } from '../src/fcpxml.mjs';
import { conformName, rateOf } from '../src/time.mjs';
import { madeFilm, ok, P } from './loop-made.mjs';
import { mint, tool } from './helpers.mjs';

const RATES = ['24000/1001', '24', '25', '30000/1001', '50', '60000/1001'];
const fps = (rate) => rateOf(rate).toNumber();
const idOf = (i) => `a0000000000000${i}f0`;
const r4 = (x) => Math.round(x * 1e4) / 1e4;

let f;
let token;
before(async () => {
  f = await madeFilm('version-rate');
  clipsAt(f, RATES);
  token = await mint(f.d, 'lane-cutter', ['read', 'export', 'propose']);
});
after(async () => { await f?.d.stop(); });

function clipsAt(film, rates) {
  const probe = extractorActor('probe', 'ffprobe', 'test');
  rates.forEach((rate, i) => film.d.store.recordAsset(probe, P, { id: idOf(i), path: `/made/${P}/at${i}.mov`, type: 'video', probe: { duration: 20, width: 1920, height: 1080, fps: fps(rate), rate, sound: { rate: 48000, channels: 2 } } }));
}
// Shots by whole frames of a rate: [clip, from, frames, { early }], written as a file writes them, in seconds
// to four places. early: frames its sound comes in before it, while the sound of the shot before ends.
function shotsAt(rate, list) {
  const at = fps(rate);
  let rec = 0;
  return list.map(([clip, from, frames, { early = 0 } = {}], i) => {
    const next = list[i + 1]?.[3]?.early ?? 0;
    const s = {
      num: String(i + 1), media: `at${clip}.mov`, in: r4(from / at), out: r4((from + frames) / at), rec: [rec, rec + frames], what: `shot ${i + 1}`, why: 'made up',
      ...(early ? { sound_in: r4((from - early) / at) } : {}), ...(next ? { sound_out: r4((from + frames - next) / at) } : {}),
    };
    rec += frames;
    return s;
  });
}
const write = async (version, more = {}) => {
  const r = ok(await tool(f.d, token, 'export_fcpxml', { project: P, name: `the file of ${version}`, version, ...more }));
  return { ...r, info: f.d.store.getExport(r.id) };
};

test('a version of clips of every rate, at every rate: its file and its preview are as long as it is, each cut and each sound on its frame', async (t) => {
  for (const [k, rate] of RATES.entries()) {
    await t.test(`at ${rate}`, async () => {
      const first = (k + 1) % RATES.length;
      const list = [[first, 7, 31], [0, 13, 48], [1, 101, 17], [2, 55, 41], [3, 22, 80, { early: 22 }], [4, 9, 23], [5, 77, 64, { early: 11 }], [first, 200, 9], [3, 301, 53]];
      const total = list.reduce((n, x) => n + x[2], 0);
      const b = await f.save(`market-v${k + 1}`, shotsAt(rate, list), { fps: rate });
      const { info, ...told } = await write(b);
      assert.equal(told.rate, conformName(rateOf(rate)));
      assert.equal(told.duration_s, Math.round((total / fps(rate)) * 1e6) / 1e6);
      assert.deepEqual(info.clips.map((c) => c.frames), list.map((x) => x[2]));
      assert.deepEqual(info.clips.map((c) => c.audio?.lead ?? 0), list.map((x) => x[3]?.early ?? 0));
      // The sound of each shot begins where the one before it ends: no hole and nothing twice.
      let at = 0;
      const heard = info.clips.map((c) => { const from = at - (c.audio?.lead ?? 0); at += c.frames; return [from, from + (c.audio?.frames ?? c.frames)]; });
      heard.forEach((s, i) => assert.equal(s[1], heard[i + 1]?.[0] ?? total, `the sound of shot ${i + 1}`));
      // The preview, at the same rate, above 30 frames a second at half of it.
      const p = ok(await tool(f.d, await mint(f.d, `lane-looks-${k}`, ['read']), 'preview', { project: P, recipe: 'range', of: { branch: b } }));
      const half = fps(rate) > 31 ? 2 : 1;
      assert.equal(p.fps, Math.round((fps(rate) / half) * 1e6) / 1e6);
      assert.equal(p.duration_s, Math.round((Math.round(total / half) / (fps(rate) / half)) * 1e6) / 1e6);
      assert.ok(Math.abs(f.d.store.getBranch(b).duration_s - total / fps(rate)) < 1e-5, 'and its length as it is told');
    });
  }
});

test('the file of shots that give no rec is as long as their own in and out', async () => {
  const shots = shotsAt('24000/1001', [[3, 5, 72], [3, 22, 48, { early: 22 }], [4, 9, 35]]).map(({ rec: _rec, ...s }) => s);
  const { info } = await write(await f.save('market-v8', shots, { fps: '24000/1001' }));
  assert.deepEqual([info.clips.map((c) => c.frames), info.clips[1].audio.lead], [[72, 48, 35], 22]);
});

test('ranges given by their seconds keep their length, whatever frames their clips have', async () => {
  const at = fps('24000/1001');
  const s = (frames) => Math.round((frames / at) * 1e6) / 1e6;
  const ranges = [[3, 0, 72], [3, 22, 80], [4, 35, 47], [5, 11, 96]].map(([c, from, n]) => ({ asset: idOf(c), in: s(from), out: s(from + n) }));
  Object.assign(ranges[1], { audioStart: 0, audioDuration: s(102) });
  ranges[0].audioDuration = s(50);
  const r = ok(await tool(f.d, token, 'export_fcpxml', { project: P, name: 'by seconds', ranges, rate: '24000/1001' }));
  const { clips } = f.d.store.getExport(r.id);
  assert.deepEqual([clips.map((c) => c.frames), clips[0].audio, clips[1].audio], [[72, 80, 47, 96], { lead: 0, frames: 50 }, { lead: 22, frames: 102 }]);
});

test('lengths that are no whole frames do not add up to a later cut: each one lands on the frame nearest to where it belongs', () => {
  const asset = { id: 'a0000000000000001', type: 'video', width: 1920, height: 1080, duration: 60, rate: '25', sound: { channels: 2, rate: 48000 }, tc_start: '0' };
  const clips = Array.from({ length: 60 }, (_, i) => ({ asset, src: '/made/a.mov', in: `${i}/5`, out: `${i * 5 + 8}/25` }));
  const { info } = buildFcpxml({ title: 't', event: 'e', clips, rate: '24000/1001' });
  let at = 0;
  for (const [i, c] of info.clips.entries()) { assert.equal(at, Math.round(((i * 8) / 25) * fps('24000/1001')), `cut ${i + 1}`); at += c.frames; }
});

test('a version that gives no rate takes the one of the film, else the one most of its clips have; one that is asked for stands', async (t) => {
  const g = await madeFilm('version-rate-none');
  t.after(() => g.d.stop());
  clipsAt(g, RATES);
  const lane = await mint(g.d, 'lane-cutter', ['read', 'export', 'propose']);
  const rate = async (args) => ok(await tool(g.d, lane, 'export_fcpxml', { project: P, name: 'a file', dry_run: true, ...args })).rate;
  const ranges = [3, 2, 2].map((c, i) => ({ asset: idOf(c), in: i, out: i + 1 }));
  // Nothing has said a rate yet: the one most of the clips have, which the first of them has not.
  assert.equal(await rate({ ranges }), '25');
  assert.equal(await rate({ ranges, rate: '24' }), '24');
  const b = ok(await tool(g.d, lane, 'propose', { project: P, branches: [{ scene: g.S.Opening, label: 'three shots', rationale: 'made up', state: 'done', ranges }] }), [200, 201]).records.branches[0];
  const shown = async () => ok(await tool(g.d, lane, 'preview', { project: P, recipe: 'range', of: { branch: b } })).fps;
  assert.equal(await shown(), 25);
  // The versions its files hold count in one rate: the film's.
  await g.save('market-v1', shotsAt('24000/1001', [[3, 5, 72], [4, 9, 35]]), { fps: '24000/1001' });
  assert.equal(await rate({ ranges }), '23.98');
  assert.equal(await rate({ version: b }), '23.98');
  assert.equal(await shown(), 23.976024);
  // The film's own project in Final Cut says it before them, and a version keeps its own.
  g.d.store.recordAsset(extractorActor('fcp-library', 'fcp-connector', 'test'), P, { id: 'a000000000000c0de', path: 'fcp://library/made-up/project/ONE', reference: true, type: 'sequence', probe: { type: 'sequence', rate: '30000/1001', duration: 12 } });
  assert.equal(await rate({ ranges }), '29.97');
  assert.equal(await rate({ version: g.branch('market-v1') }), '23.98');
  assert.equal(await rate({ cut_list: { spine: [{ kind: 'clip', asset: idOf(2), in: 1, out: 2 }] } }), '29.97');
});

test('a version the owner turned down is known again in its file, by its name and by its shots in seconds', async () => {
  const shots = shotsAt('24000/1001', [[3, 11, 71], [4, 35, 47], [5, 13, 29]]);
  const b = await f.save('evening-v1', shots, { fps: '24000/1001' });
  const other = await f.save('evening-v2', shotsAt('24000/1001', [[3, 11, 61], [4, 35, 47], [5, 13, 29]]), { fps: '24000/1001' });
  await f.owned('precedent', { kind: 'rejection', branches: [b, other], rejected: [{ option: b }], text: 'not the long one' });
  const status = async (args) => (await tool(f.d, token, 'export_fcpxml', { project: P, name: 'again', dry_run: true, ...args })).status;
  assert.equal(await status({ version: other }), 200);
  assert.equal(await status({ version: b }), 409);
  assert.equal(await status({ rate: '24000/1001', ranges: shots.map((s) => ({ asset: idOf(Number(s.media[2])), in: s.in, out: s.out })) }), 409);
  assert.equal(await status({ rate: '24000/1001', ranges: f.d.store.getBranch(b).ranges.map((r) => ({ asset: r.asset, in: r.in, out: r.out })) }), 409);
});
