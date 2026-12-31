// A clip that stands three times within seconds of a cut, with other shots between (src/clip-comes-again.mjs): an agent hears it as it lays or offers a
// cut and in the list of what is wrong with it, and the person beside the cut. How often it speaks is measured on made-up cuts of many kinds.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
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

// Pieces of clips as [clip, how long it stands, from where in its source].
const laid = (...l) => { let at = 0; return l.map(([asset, d, in_s], i) => { const s = { asset, at_s: at, in_s, n: i + 1 }; at += d; return s; }); };
const is = (l, heard) => comesAgain(l, (x) => x, heard).map((y) => [y.clip, y.at.map((z) => z.at_s)]);

test('a clip that ran on while the others were seen goes on, and one whose source jumps, stands still or goes back comes back', () => {
  // Two cameras of one talk, each with its own clock, and cuts trimmed by up to half a second.
  assert.deepEqual(is(laid(['a', 1.5, 20], ['b', 1, 33.5], ['a', 1.5, 22.9], ['b', 1, 36], ['a', 1.5, 24.6], ['b', 1, 38.7])), []);
  assert.deepEqual(is(laid(['a', 1, 20], ['b', 1, 5], ['a', 1, 20], ['c', 1, 5], ['a', 1, 20])), [['a', [0, 2, 4]]], 'it stands still');
  assert.deepEqual(is(laid(['a', 1, 20], ['b', 1, 5], ['a', 1, 21], ['c', 1, 5], ['a', 1, 22])), [['a', [0, 2, 4]]], 'it goes on where it stopped');
  assert.deepEqual(is(laid(['a', 1, 20], ['b', 1, 5], ['a', 1, 17], ['c', 1, 5], ['a', 1, 40])), [['a', [0, 2, 4]]], 'it goes back, and jumps');
  // One that ran on is the stand before it still: what comes after is told from where it was last picked up.
  assert.deepEqual(is(laid(['a', 1, 20], ['b', 1, 5], ['a', 1, 22], ['c', 1, 5], ['a', 1, 40])), []); assert.deepEqual(is(laid(['a', 1, 20], ['b', 3, 5], ['a', 1, 24], ['c', 1, 5], ['a', 1, 40], ['d', 1, 5], ['a', 1, 9])), [['a', [4, 6, 8]]]);
  // Somebody is heard all the while, with words taken out of it: the picture that comes back is where the voice is.
  const cutOut = laid(['a', 1, 20], ['b', 1, 5], ['a', 1, 26], ['c', 1, 5], ['a', 1, 33]); const voice = (...l) => l.map(([at_s, end_s, in_s]) => ({ asset: 'a', at_s, end_s, in_s }));
  assert.equal(is(cutOut).length, 1); assert.deepEqual(is(cutOut, voice([0, 1.5, 20], [1.5, 3.5, 25.5], [3.5, 5, 32.5])), []);
  assert.equal(is(cutOut, voice([0, 5, 20])).length, 1, 'the voice is elsewhere than the picture'); assert.equal(is(cutOut, voice([0, 1, 20], [2, 3, 26], [4, 5, 33])).length, 1, 'the voice stops under the others'); assert.equal(is(cutOut, voice([0, 5, 20]).map((x) => ({ ...x, asset: 'z' }))).length, 1);
});

test('it is silent over made-up cuts of the usual kinds, finds what was planted, and speaks where clips are strewn by chance', (t) => {
  const { next: r } = rng(5); const long = (a, b) => a + r() * (b - a); const any = (n) => Math.floor(r() * n); const film = (s, step) => { let at = 0; const l = []; while (at < s) { const [asset, d, in_s = long(0, 20)] = step(l.length, at); l.push({ asset, at_s: at, in_s }); at += d; } return l; };
  // Two cameras that both run, the second begun some seconds off the first; words: the share of cuts where the talk goes on later, as words were taken out.
  const talk = (a, b, { trim = 0.2, words = 0, heard = false } = {}) => { const off = long(-9, 9); let gone = 30; const sounds = []; const l = film(60, (k, at) => { if (r() < words) gone += long(0.6, 3); const d = long(a, b); if (heard) for (const c of 'ab') sounds.push({ asset: c, at_s: at, end_s: at + d, in_s: at + gone + (c === 'b' ? off : 0) }); return ['ab'[k % 2], d, at + gone + (k % 2 ? off : 0) + long(-trim, trim)]; }); return [l, sounds]; };
  // One clip three times within 6 s among others: where its source is each time.
  const planted = (src) => { const d = [long(0.8, 1.6), long(0.6, 1.4), long(0.8, 1.6), long(0.6, 1.4), 1]; const x = src(d); return laid(['q', 9, 0], ['x', d[0], x[0]], ['m', d[1], 3], ['x', d[2], x[1]], ['n', d[3], 3], ['x', 1, x[2]], ['o', 5, 1]); };
  const near = (a, b) => () => { const x = long(10, 20); const y = x + long(a, b); return [x, y, y + long(a, b)]; };
  const kinds = {
    'travel, 90 clips up to twice each': [0, 0.01, () => { const deck = Array.from({ length: 180 }, (_, i) => `c${i % 90}`).sort(() => r() - 0.5); return film(180, (k) => [deck[k % 180], long(1.5, 5)]); }],
    'a scene of 12 clips': [0, 0.02, () => film(60, (k) => [`c${Math.min(11, Math.max(0, Math.floor(k / 2) + any(3) - 1))}`, long(1.5, 4)])],
    'a talk with cutaways': [0, 0, () => film(120, (k) => (k % 2 ? [`b${any(20)}`, long(1.5, 3)] : ['a', long(4, 9)]))], 'two cameras in a slow talk': [0, 0, () => talk(2, 6)],
    'a refrain': [0, 0, () => film(180, (k) => [k % 9 ? `c${k}` : 'ref', long(2, 4)])], 'two cameras in a quick talk': [0, 0.01, () => talk(1.2, 2.5)], 'the same, words taken out at a quarter of its cuts': [0, 0.25, () => talk(1.2, 2.5, { words: 0.25 })],
    'the same, and its sound laid under': [0, 0.01, () => talk(1.2, 2.5, { words: 0.25, heard: true })], 'a fast song, 30 clips by chance': [0.3, 1, () => film(60, () => [`c${any(30)}`, long(0.5, 1)])],
    'planted, anywhere in a clip of 30 s': [0.9, 1, () => planted(() => [long(0, 29), long(0, 29), long(0, 29)])], 'planted, standing still': [1, 1, () => planted(near(-0.2, 0.2))], 'planted, going on where it stopped': [1, 1, () => planted((d) => [10, 10 + d[0], 10 + d[0] + d[2]])],
    'planted, going back': [1, 1, () => planted(near(-5, -0.5))], 'planted, within 3 s either way': [0.5, 1, () => planted(near(-3, 3))], 'planted, 1 to 3 s later each time': [0, 0.5, () => planted(near(1, 3))],
  };
  for (const [name, [least, most, make]] of Object.entries(kinds)) { const share = Array.from({ length: 500 }, () => { const x = make(); return (Array.isArray(x[0]) ? is(...x) : is(x)).length > 0; }).filter(Boolean).length / 500; t.diagnostic(`${name}: said of ${Math.round(share * 1000) / 10} percent of cuts`); assert.ok(share >= least && share <= most, `${name}: ${share}`); }
});

test('an agent hears it as it lays or offers a cut and among its problems, and the person beside the cut', { timeout: 300000 }, async (t) => {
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
  // The preview, and the file for Final Cut, of a version, of a list of clips, and of one with the voice of the clip under the others.
  const said = /comes back at 0:06, 0:09 and 0:12, with other shots between/; const seenIn = await f.kit('preview', f.film, '--name', 'look'); assert.ok(seenIn.ok, seenIn.text); assert.match(seenIn.json.line, said);
  const file = async (more) => { const r = await tool(d, f.lane, 'export_fcpxml', { project: P, name: 'harbour', dry_run: true, ...more }); assert.equal(r.status, 200, r.text); return r.json; };
  const spine = (list) => list.map(([c, a, b]) => ({ asset: id[c], in: a, out: b, note: 'the boat waits' })); const jumps = [['maroon', 0, 4], ['navy', 0, 2], ['teal', 0, 1], ['navy', 5, 6], ['indigo', 0, 1], ['navy', 9, 10]];
  for (const how of [{ version: plain.b }, { cut_list: { spine: spine(jumps) } }]) { const x = await file(how); assert.deepEqual(x.before.comes_back.map((y) => [y.clip, y.at.map((z) => z.at_s)]), [[id.navy, [4, 7, 9]]]); assert.match(x.line, /comes back at 0:04, 0:07 and 0:09/); }
  assert.equal((await file({ version: meant.b })).before.comes_back, undefined);
  const under = [[4, 0, 2.5], [6.5, 4.5, 6.5], [8.5, 8.5, 10]].map(([at_s, a, b]) => ({ lane: -1, at_s, asset: id.navy, in: a, out: b, role: 'dialogue' })); assert.equal((await file({ cut_list: { spine: spine(jumps), connected: under } })).before.comes_back, undefined);
  // Two cameras in a quick talk, where each is as much later as the film is: laid, previewed, sent, offered and written out, nobody says it.
  const talk = `film 25 fps\n# Harbour\n${[['navy', 1, 3], ['teal', 8, 9.5], ['navy', 4.6, 6], ['teal', 11.3, 13], ['navy', 7.7, 9], ['teal', 14.5, 16]].map(([c, a, b]) => `${c}, ${a}-${b} | they talk`).join('\n')}`;
  const quick = await f.lay(talk); assert.ok(quick.ok, quick.text); assert.equal(quick.json.before.comes_back, undefined);
  const two = await f.kit('send', f.film, '--name', 'cut-2', '--told', 'They talk.'); assert.ok(two.ok, two.text); assert.doesNotMatch(two.json.line, /This clip comes back/); assert.deepEqual(await wrong('cut-2'), []);
  // The first story again, whose source jumps: with the voice of the clip laid under all of it in the lists, nobody says it either.
  const back = await f.lay(story(['she looks', 'she sits'])); assert.ok(back.ok, back.text); assert.equal(back.json.before.comes_back.length, 1);
  const list = path.join(f.film, 'film/v1/HARBOUR.tsv'); const text = fs.readFileSync(list, 'utf8').trimEnd(); const head = text.split('\n').find((l) => l.startsWith('kind\t')).split('\t'); const pic = Object.fromEntries(text.split('\n').find((l) => /\tV2\t/.test(l)).split('\t').map((v, i) => [head[i], v]));
  const rows = [[6, 8, 1], [8, 10, 4], [10, 13, 7]].map(([a, b, src], i) => head.map((h) => ({ kind: 'snd', row: `A${i + 1}`, media: pic.media, file: pic.file, src_in: src, src_out: src + b - a, rec_in: a * 25, rec_out: b * 25, lane: 1, level_db: 0, role: 'dialogue' })[h] ?? '').join('\t'));
  fs.writeFileSync(list, `${[text, ...rows].join('\n')}\n`); const heard = await f.kit('send', f.film, '--name', 'cut-3', '--told', 'She talks all the while.'); assert.ok(heard.ok, heard.text); assert.doesNotMatch(heard.json.line, /This clip comes back/); assert.deepEqual(await wrong('cut-3'), []);
  const now = (await boardGet(d, `/api/board/film-cut?project=${P}`)).json.cut; assert.equal(now.name, 'cut-3'); assert.ok(!now.before?.lines.some((l) => l.kind === 'again'));
});
