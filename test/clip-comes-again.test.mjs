// A clip that stands three times within seconds of a cut, with other shots between (src/clip-comes-again.mjs): an agent hears it as it lays or offers a
// cut and in the list of what is wrong with it, and the person beside the cut. How often it speaks is measured on made-up cuts of many kinds.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { P, standsFilm } from './stands-film.mjs';
import { boardGet, rng, tool } from './helpers.mjs';
import { comesAgain } from '../src/clip-comes-again.mjs';

// 'a2 b1.5 a2': clips with how long each stands. whys: by the number of the shot.
const cut = (text, whys = {}) => { let at = 0; return text.split(' ').map((x, i) => { const s = { asset: x[0], at_s: at, n: i + 1, why: whys[i + 1] ?? null }; at += Number(x.slice(1)); return s; }); };
const found = (...x) => comesAgain(cut(...x)).map((y) => [y.clip, y.at.map((z) => z.at_s)]);

test('three times within seconds is said, and not one shot in pieces, a cutaway, what comes back later or a return that is meant', () => {
  assert.deepEqual(found('x4 a1 b1 a1 c2 a1 d3'), [['a', [4, 6, 9]]]);
  assert.deepEqual(found('a1 b1 a1 c1 a1 d1 a1'), [['a', [0, 2, 4, 6]]], 'one line for all of them');
  assert.deepEqual(found('a1 a1 a1 b1 a1 c5'), [], 'pieces that follow one another are one, and once more is a cutaway');
  assert.deepEqual(found('a2 b8 a2 c9 a2 d7 a2'), []);
  assert.deepEqual(found('a1 b1 a1 c1 a1', { 3: 'split in two: she waits in between', 5: 'back to her' }), []); assert.deepEqual(found('a1 b1 a1 c1 a1', { 3: 'she waits', 5: 'she still waits' }), [['a', [0, 2, 4]]]);
  // Two files of one clip are one, and a piece of which nobody says where it plays is nowhere.
  assert.deepEqual(comesAgain(cut('a1 b1 A1 c1 a1'), (id) => id.toLowerCase()).map((x) => x.clip), ['a']); assert.deepEqual(comesAgain(cut('a1 b1 a1 c1 a1').map((s) => ({ ...s, at_s: null }))), []);
});

test('it is silent over made-up cuts of the usual kinds, and speaks where clips are strewn by chance', (t) => {
  const { next: r } = rng(5); const long = (a, b) => a + r() * (b - a); const any = (n) => Math.floor(r() * n); const film = (s, step) => { let at = 0; const l = []; while (at < s) { const [asset, d] = step(l.length); l.push({ asset, at_s: at }); at += d; } return l; };
  const kinds = {
    'travel, 90 clips up to twice each': [0.01, () => { const deck = Array.from({ length: 180 }, (_, i) => `c${i % 90}`).sort(() => r() - 0.5); return film(180, (k) => [deck[k % 180], long(1.5, 5)]); }],
    'a scene of 12 clips': [0.02, () => film(60, (k) => [`c${Math.min(11, Math.max(0, Math.floor(k / 2) + any(3) - 1))}`, long(1.5, 4)])],
    'a talk with cutaways': [0, () => film(120, (k) => (k % 2 ? [`b${any(20)}`, long(1.5, 3)] : ['a', long(4, 9)]))], 'two cameras in a talk': [0, () => film(120, (k) => ['ab'[k % 2], long(2, 6)])],
    'a refrain': [0, () => film(180, (k) => [k % 9 ? `c${k}` : 'ref', long(2, 4)])], 'two cameras in a quick talk': [1, () => film(60, (k) => ['ab'[k % 2], long(1.2, 2.5)])], 'a fast song, 30 clips by chance': [1, () => film(60, () => [`c${any(30)}`, long(0.5, 1)])],
  };
  for (const [name, [most, make]] of Object.entries(kinds)) { const share = Array.from({ length: 500 }, () => comesAgain(make()).length > 0).filter(Boolean).length / 500; t.diagnostic(`${name}: said of ${Math.round(share * 1000) / 10} percent of cuts`); assert.ok(share <= most, `${name}: ${share}`); }
});

test('an agent hears it as it lays or offers a cut and among its problems, and the person beside the cut', { timeout: 170000 }, async (t) => {
  const f = await standsFilm(t, 'comes-again'); const { d, id } = f; const story = (why) => `film 25 fps\n# Harbour\nmaroon, 1-9 | the boat waits\nnavy, 1-3 | she turns\nteal, 1-2 | the flag\nnavy, 5-6 | ${why[0]}\nindigo, 1-3 | the crew\nnavy, 9-10 | ${why[1]}\n# Race\nsienna, 1-9 | the race`;
  const laid = await f.lay(story(['she looks', 'she sits'])); assert.ok(laid.ok, laid.text); assert.match(laid.json.line, /This clip comes back at 0:06, 0:09 and 0:12, with other shots between: navy\.mp4\. Whoever watches sees the same clip 3 times within 6 s\./); assert.deepEqual(laid.json.before.comes_back.map((x) => [x.clip, x.at.map((y) => y.name)]), [[id.navy, ['V2', 'V4', 'V6']]]);
  const sent = await f.kit('send', f.film, '--name', 'cut-1', '--told', 'The harbour and the race.'); assert.ok(sent.ok, sent.text); assert.match(sent.json.line, /This clip comes back at 0:06/);
  const wrong = async (name) => { const r = await tool(d, d.leadToken, 'read', { uri: `cut0://problems/${P}/${name}` }); assert.equal(r.status, 200, r.text); return r.json.problems.filter((x) => x.check === 'clip_comes_back'); };
  const [p, ...more] = await wrong('cut-1'); assert.deepEqual([more.length, p.blocking, p.at_s, p.part, p.clips], [0, false, 9, 'Harbour', [id.navy]]); assert.equal(p.says, `${id.navy} comes back at 0:06, 0:09 and 0:12, with other shots between: whoever watches sees the same clip 3 times within 6 s. Where that is meant it is no fault.`);
  const { cut: seen } = (await boardGet(d, `/api/board/film-cut?project=${P}`)).json; assert.ok(seen.before.lines.some((l) => l.text === 'One clip comes back at 0:06, 0:09 and 0:12')); assert.deepEqual(seen.before.places.find((x) => x.kind === 'again').list.map((x) => x.at_s), [6, 9, 12]);
  // A version that is offered, and the same with a word that it is meant.
  const ranges = (why) => [['maroon', 0, 4], ['navy', 0, 2], ['teal', 0, 1], ['navy', 5, 6, why], ['indigo', 0, 1], ['navy', 9, 10, why]].map(([c, a, b, note]) => ({ asset: id[c], in: a, out: b, note: note ?? 'the boat waits' }));
  const offer = async (label, why) => { const r = await tool(d, f.lane, 'propose', { project: P, scene: 'Harbour', branches: [{ scene: 'Harbour', label, why: 'She waits for the boat', ranges: ranges(why) }] }); assert.equal(r.status, 201, r.text); const [b] = Object.keys(r.json.before ?? {}); return { b, before: r.json.before?.[b] }; };
  const plain = await offer('She waits', 'she looks'); assert.equal(plain.before.comes_back.length, 1); assert.deepEqual((await wrong(plain.b)).map((x) => x.at_s), [7]); const meant = await offer('She waits, split', 'split on purpose, she waits in between'); assert.equal(meant.before.comes_back, undefined); assert.deepEqual(await wrong(meant.b), []);
});
