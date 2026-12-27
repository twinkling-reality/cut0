// What fits a place in a film (src/fits.mjs), asked by an agent, where the person holds seconds of a clip back: nothing that is
// known of those seconds alone is in an answer, by whichever way it would come there.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createFits } from '../src/fits.mjs';
import { madeShoot, P, seenAt } from './fits-made.mjs';
import { mint, ownerPost, startTestDaemon, tmpDir, tool } from './helpers.mjs';

test('an agent that asks what fits is told nothing of the seconds of a clip that are held back', async (t) => {
  const d = await startTestDaemon('fits-held', { claudeCode: false, fcpWatch: false, workFolders: false, dataDir: tmpDir('fits-held-data') });
  t.after(() => d.stop());
  const own = madeShoot(tmpDir('fits-held-film'), { store: d.store, seed: 31, clips: 120, shots: 40, parts: 4, days: 3 });
  const lane = await mint(d, 'lane-held', ['read']);
  const ask = async (more) => { const r = await tool(d, lane, 'read', { uri: `cut0://fits/${P}?${more}` }); assert.equal(r.status, 200, r.text); return r.json; };
  const hold = async (asset, list) => { const r = await ownerPost(d, 'hold', { project: P, asset, hold: list }); assert.equal(r.status, 201, r.text); };
  const cut = own.filmCut.reader(P);
  const shots = own.filmCut.partsOf(cut, P, cut.films[0]).flatMap((p) => p.shots);
  const played = new Set(shots.map((s) => s.asset));

  // A thing that is seen in the held seconds alone.
  const some = own.clips.filter((c) => !played.has(c.id) && c.long > 14).slice(0, 3);
  for (const c of some) seenAt(d.store, c, 'windmill', 8, 10);
  assert.match(JSON.stringify((await ask('after=12&need=a%20windmill')).pieces), /asked for there: windmill/);
  for (const c of some) await hold(c.id, [[7, 12]]);
  const now = await ask('after=12&need=a%20windmill&most=50');
  assert.doesNotMatch(JSON.stringify(now.pieces), /windmill/i);
  assert.match(now.line, /^What you asked for is not in this order/);

  // A shot of the cut that lies in held seconds: no piece is held against what is seen in it.
  const k = shots.findIndex((s, i) => i > 2 && i < 36 && own.clips.find((c) => c.id === s.asset).size >= 0.17 && shots[i + 1].asset !== s.asset);
  const beside = (a) => a.pieces.flatMap((p) => p.why.split('; ')).filter((w) => /the shot before it|both shots|between the two shots|between two shots/.test(w) && !/numbers of the files/.test(w));
  assert.ok(beside(await ask(`after=${shots[k].index}&most=20`)).length > 5);
  await hold(shots[k].asset, [[Math.max(0, shots[k].in - 0.5), shots[k].out + 0.5]]);
  const held = await ask(`after=${shots[k].index}&most=20`);
  assert.equal(held.place.after, shots[k].index);
  assert.deepEqual(beside(held), []);

  // Nor that the film plays them, or where they end: what is left of that clip is a clip like any other.
  const of = async (s) => (await ask(`after=${s.index}&long_s=1.5&most=50`)).pieces.find((p) => p.clip === s.asset);
  let again = null;
  for (const s of shots.slice(3, 36)) if (!again && own.clips.find((c) => c.id === s.asset).long - s.out > 6 && /in the film already/.test((await of(s))?.but)) again = s;
  assert.ok(again, 'a shot whose own clip is among the pieces after it');
  await hold(again.asset, [[0, again.out]]);
  const left = await of(again);
  assert.ok(left, 'what is left of it stands where a clip that is not in the film would');
  assert.ok(left.from_s >= again.out, 'the rest of that clip is still a piece that could stand there');
  assert.doesNotMatch(JSON.stringify(left), /in the film already|go on from the shot before/);

  // Its owner is told all of it.
  const mine = await createFits(own).at({ project: P, place: { after: 12 }, need: 'a windmill' });
  assert.equal(mine.need_known, true);
});

test('a part whose name the person keeps to themselves is told to an agent by its id, and no word of its name', async (t) => {
  const d = await startTestDaemon('fits-part', { claudeCode: false, fcpWatch: false, workFolders: false, dataDir: tmpDir('fits-part-data') });
  t.after(() => d.stop());
  const own = madeShoot(tmpDir('fits-part-film'), { store: d.store, seed: 32, clips: 60, shots: 12, parts: 3, days: 3 });
  const lane = await mint(d, 'lane-part', ['read']);
  const ask = async () => { const r = await tool(d, lane, 'read', { uri: `cut0://fits/${P}?after=6&most=50` }); assert.equal(r.status, 200, r.text); return r.json; };
  // Something in the footage has the word that the name of the part has.
  for (const c of own.clips) if (c.i % 5 === 0) seenAt(d.store, c, 'part', 0, 30);
  const open = await ask();
  assert.equal(open.place.part, 'PART 2');
  assert.match(JSON.stringify(open.pieces), /said of this part: part/);
  const r = await ownerPost(d, 'scene', { project: P, action: 'add', name: 'PART 2', class: 'P' });
  assert.equal(r.status, 201, r.text);
  const now = await ask();
  assert.match(now.place.part, /^sc\d+$/);
  assert.doesNotMatch(JSON.stringify(now), /PART 2|said of this part/);
  assert.equal((await createFits(own).at({ project: P, place: { after: 6 } })).place.part, 'PART 2');
});
