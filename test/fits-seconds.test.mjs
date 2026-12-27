// Which seconds what fits a place names (src/fits.mjs): those of clip-seconds.mjs, learned from what this film took so far. A made-up shoot in
// which somebody is near for some seconds of a clip and a line is said at others, and three persons who each cut it by another rule.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createFits } from '../src/fits.mjs';
import { footageOf } from '../src/fits-footage.mjs';
import { moments } from '../src/ingest/common.mjs';
import { DAEMON, extractorActor, openStore } from '../src/store.mjs';
import { CUT, P, dice, madeShoot } from './fits-made.mjs';
import { mint, ownerPost, startTestDaemon, tmpDir, tool } from './helpers.mjs';

const NEAR = 4; const LINE = 1;
// The same shoot, of each clip looked at again: a face near for NEAR seconds and at no other, a line that is said at some second, all else alike
// from its first second to its last. The cut that was sent takes its shots by one rule: those who are 'near', the seconds 'without' them, or what is 'said'.
function shoot(name, takes, store = null) {
  const own = madeShoot(tmpDir(name), { store, seed: 5, clips: 120, shots: 48, parts: 4, days: 4 }); const d = dice(77); const near = new Map(); const said = new Map();
  for (const c of own.clips) {
    const from = Math.round(d.from(0, Math.max(0, c.long - NEAR)) * 5) / 5; near.set(c.id, [from, from + NEAR]); const line = Math.round(d.from(0.4, c.long - LINE - 0.4) * 10) / 10; said.set(c.id, [line, line + LINE]);
    const frames = Array.from({ length: Math.ceil(c.long) }, (_, t) => { const is = t >= from && t < from + NEAR; return { ...c.frames[0], t, labels: [[c.place, 0.9]], people: is ? 1 : 0, faces: is ? 1 : 0, face_boxes: is ? [{ box: [0.4, 0.2, 0.2, 0.36], yaw: 0 }] : [], aesthetics: 0.3, moves: [0, 0], grow: 0 }; });
    own.store.observe(own.store.startRun(extractorActor('vision', 'apple', 'test'), P, { asset: c.id }), [{ name: 'vision.frames', about: { asset: c.id }, value: { frames } }, { name: 'motion.ydif', about: { asset: c.id }, value: { times: c.ydif.times, values: c.ydif.times.map(() => 3) } }]);
    if (takes === 'said') own.store.observe(own.store.startRun(extractorActor('speech', 'made', 'test'), P, { asset: c.id }), [{ name: 'speech.text', about: { asset: c.id, in: String(line), out: String(line + LINE) }, value: { text: 'Here we are.', words: [[line, line + 0.3, 'Here'], [line + 0.3, line + 0.6, 'we'], [line + 0.6, line + LINE, 'are.']] } }]);
  }
  const start = (c, long) => { const [n, m] = near.get(c.id); if (takes === 'near') return n + d.from(0, NEAR - long); if (takes === 'said') return said.get(c.id)[0] - d.from(0.1, long - LINE - 0.1); return n > c.long - m ? d.from(0, Math.max(0, n - long)) : Math.max(0, c.long - long - d.from(0, Math.max(0, c.long - long - m))); };
  for (const { name: part, list } of own.cuts) {
    const file = path.join(own.root, 'film/sent', CUT, `${part}.tsv`); const [head, ...rows] = fs.readFileSync(file, 'utf8').trimEnd().split('\n'); const cols = head.split('\t'); const [a, b] = [cols.indexOf('src_in'), cols.indexOf('src_out')];
    fs.writeFileSync(file, `${[head, ...rows.map((r, i) => { const v = r.split('\t'); const long = v[b] - v[a]; v[a] = String(Math.max(0, Math.min(list[i].c.long - long, Math.round(start(list[i].c, long) * 25) / 25))); v[b] = String(Math.round((Number(v[a]) + long) * 25) / 25); return v.join('\t'); })].join('\n')}\n`);
  }
  return { ...own, near, said };
}
const share = (a, b, [x, y]) => Math.max(0, Math.min(b, y) - Math.max(a, x)) / Math.min(b - a, y - x);
// How often the first of three pieces, and any of them, is one that person would take, over every other shot whose clip leaves a choice.
const all = async (own, takes, more) => {
  const fits = createFits(own); const cut = own.filmCut.reader(P); const shots = own.filmCut.partsOf(cut, P, cut.films[0]).flatMap((p) => p.shots).filter((s) => own.clips.find((c) => c.id === s.asset).long > 9).filter((_, i) => i % 2); let [first, some, n] = [0, 0, 0];
  const is = { near: (x, id) => share(x.from_s, x.to_s, own.near.get(id)) > 0.65, without: (x, id) => share(x.from_s, x.to_s, own.near.get(id)) < 0.35, said: (x, id) => share(x.from_s, x.to_s, own.said.get(id)) > 0.95 }[takes];
  for (const s of shots) { const { pieces } = await fits.seconds({ project: P, hidden: s.index, most: 3, ...more }); const right = pieces.map((x) => is(x, s.asset)); n++; if (right[0]) first++; if (right.some(Boolean)) some++; }
  assert.ok(n >= 15); return { first: first / n, some: some / n };
};

test('the seconds that are named are those one would take by what happens in the clip, and by what this film took', async () => {
  const says = {}; const shoots = {};
  for (const takes of ['near', 'without', 'said']) { const own = shoots[takes] = shoot(`fits-seconds-${takes}`, takes); after(() => own.close()); says[takes] = { now: await all(own, takes, {}), even: await all(own, takes, { weights: 'even' }) }; }
  const text = JSON.stringify(says); assert.ok(says.near.now.first > 0.85 && says.without.now.first > 0.7 && says.said.now.first > 0.8, text);
  assert.ok(Object.values(says).every((x) => x.now.some >= 0.9), text);
  // Who takes the seconds without anybody is learned from their film alone: with nothing learned the first piece is one of somebody near.
  assert.ok(says.without.now.first > says.without.even.first + 0.3, text);
  // By how a piece stands beside the shots around it alone, as it was before, nothing of what is said is known.
  const before = await all(shoots.said, 'said', { inside: false }); assert.ok(says.said.now.first > before.first + 0.3, `${text} ${JSON.stringify(before)}`);
});

test('of a clip that is shorter than the place no seconds are named, and none past its end of any other', async () => {
  const own = shoot('fits-seconds-short', 'near'); after(() => own.close()); const fits = createFits(own); const by = [...own.clips].sort((a, b) => a.long - b.long); const short = by[0]; const long_s = short.long + 4;
  assert.deepEqual((await fits.seconds({ project: P, place: { after: 9 }, clip: short.id, long_s })).pieces, []);
  const { pieces } = await fits.seconds({ project: P, place: { after: 9 }, clip: by.at(-1).id, long_s }); assert.ok(pieces.length); for (const x of pieces) assert.ok(x.to_s <= by.at(-1).long + 0.02 && Math.abs(x.to_s - x.from_s - long_s) < 0.02, JSON.stringify(x));
});

test('an agent is given other seconds of the same clip in few words, each with what only it has, and what the seconds rest on', async (t) => {
  const d = await startTestDaemon('fits-seconds', { claudeCode: false, fcpWatch: false, workFolders: false, dataDir: tmpDir('fits-seconds-data') }); t.after(() => d.stop());
  const own = shoot('fits-seconds-told', 'near', d.store); const lane = await mint(d, 'lane-seconds', ['read']); const plays = own.cuts.flatMap((c) => c.list.map((x) => x.c.id));
  const ask = async (more = '') => { const r = await tool(d, lane, 'read', { uri: `cut0://fits/${P}?after=9&long_s=2&most=20${more}` }); assert.equal(r.status, 200, r.text); return r.json; };
  const said = await ask(); const text = JSON.stringify(said.pieces);
  assert.match(said.seconds_rest_on, /^from \d+ shots of this film: against the rest of their clips the seconds that were taken have .*(a larger face|people larger in the picture) in \d+ of \d+/);
  const some = said.pieces.filter((p) => p.or); assert.ok(some.length > 10, text); assert.match(said.more, /`or` has other seconds of the same clip/);
  for (const p of some) {
    const at = [p.from_s, ...p.or.map((x) => Number(/^([\d.]+)-/.exec(x)[1]))]; assert.ok(at.length <= 3); assert.ok(JSON.stringify(p.or).length < 260, JSON.stringify(p.or));
    for (const [i, a] of at.entries()) for (const b of at.slice(i + 1)) assert.ok(Math.abs(a - b) >= 1, `${a} and ${b} are the same seconds`);
  }
  // What one has and the others have not is said at that one alone.
  const own_ = some.map((p) => [p.only_here, ...p.or.map((x) => x.split(': ')[1])].filter(Boolean).flatMap((x) => x.split('; ')).map((x) => x.replace(/ at [\d.]+ s$/, '')));
  assert.ok(own_.filter((l) => l.some((x) => /somebody is (seen from here on|not seen any more)/.test(x))).length > some.length / 2, text); for (const l of own_) assert.equal(new Set(l).size, l.length, l.join());
  // Seconds that are held back are in none of them, and the same clip asked by itself names the same first seconds.
  const p = some.find((x) => !plays.includes(x.clip)); const r = await ownerPost(d, 'hold', { project: P, asset: p.clip, hold: [[p.from_s + 0.4, p.from_s + 0.6]] }); assert.equal(r.status, 201, r.text);
  const after_ = (await ask()).pieces.find((x) => x.clip === p.clip);
  if (after_) for (const x of [`${after_.from_s}-${after_.to_s}`, ...(after_.or ?? [])]) { const [a, b] = /^([\d.]+)-([\d.]+)/.exec(x).slice(1).map(Number); assert.ok(b <= p.from_s + 0.42 || a >= p.from_s + 0.58, `${x} runs over what is held back`); }
});

test('the same movement filmed at more pictures a second is as lively, and cuts a clip into the same pieces', (t) => {
  // Each picture differs from the one before by what was moved since: at 120 a second a quarter of what it is at 30.
  const ydif = (rate) => ({ times: Array.from({ length: 4 * rate }, (_, k) => Math.round((k / rate) * 1e4) / 1e4), values: Array.from({ length: 4 * rate }, (_, k) => (k ? (90 / rate) * (k < 2 * rate ? 1 : 0.05) : 0)) });
  const store = openStore(path.join(tmpDir('rates'), 'cut0.db')); t.after(() => store.close());
  store.createProject(DAEMON, { id: 'rates', title: 'Rates' });
  const rates = [24, 30, 60, 120, 240]; const id = (r) => `a${String(r).padStart(16, '0')}`;
  for (const r of rates) {
    store.recordAsset(extractorActor('probe', 'ffprobe', 'test'), 'rates', { id: id(r), path: `/made/at-${r}.mov`, type: 'video', probe: { duration: 4, width: 640, height: 360, rate: String(r), fps: r } });
    store.observe(store.startRun(extractorActor('motion', 'ffmpeg', 'test'), 'rates', { asset: id(r) }), [{ name: 'motion.ydif', about: { asset: id(r) }, value: ydif(r) }]);
  }
  const { clips } = footageOf(store, 'rates', { owner: true, seen: () => true, shown: () => true });
  const second = (r) => Math.round(clips.get(id(r)).moves[1] * 10) / 10;
  assert.deepEqual([30, 60, 120, 240].map(second), [3, 3, 3, 3]);
  assert.equal(second(24), 3.8, 'what is no faster than 30 stays as it was measured');
  const pieces = (r) => moments({ duration: 4 }, { motion: ydif(r) }).map((p) => [p.t, p.t_end, p.why]);
  for (const r of [60, 120, 240]) assert.deepEqual(pieces(r), pieces(30), String(r));
  assert.equal(pieces(30).length, 2);
});
