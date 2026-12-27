// A word of a question that nothing in the film is described, recognised or said with is looked for in the pictures
// themselves, where the files for that are here (src/footage/picture-words.mjs): the clip whose picture stands out comes
// first and says that its picture is all there is to go by, the answer never says that the thing is there, and a word
// that is looked up too slowly, or not at all, is left out and named. The made-up weekend has pictures of random numbers
// here, and "kiosk" the numbers of three seconds of one clip.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { boardGet, ownerPost, tool } from './helpers.mjs';
import { startAsked } from './ask-footage-score.mjs';
import { CLIPS, clipId, clipName } from './ask-film-made.mjs';
import { SIGLIP2_DIM, defaultSiglipModelsDir, keepVector, upsertVisualEmbeddings } from '../src/visual-search.mjs';
import { queryFootage } from '../src/footage-analysis.mjs';
import { lookUp, wantedOf, withPictureWords } from '../src/footage/picture-words.mjs';

let seed = 7;
const random = () => { seed = (Math.imul(1664525, seed) + 1013904223) >>> 0; return seed / 0xffffffff; };
const picture = () => { const v = Float32Array.from({ length: SIGLIP2_DIM }, () => random() + random() + random() - 1.5); const n = Math.hypot(...v); return v.map((x) => x / n); };
const OWNER = { owner: true };

test('a word nobody knows is looked for in the pictures: what stands out comes first, and is never said to be there', async () => {
  const { d, token } = await startAsked('picture-words');
  try {
    const { dataDir } = d;
    const modelsDir = defaultSiglipModelsDir(dataDir);
    const stall = picture();
    for (const [name, c] of Object.entries(CLIPS)) {
      const n = c.image ? 1 : Math.max(1, Math.floor(c.s));
      const own = (t) => (name === 'lake_pair_film' && t >= 6 && t < 9);
      upsertVisualEmbeddings(d.store, 'film', clipId(name), Array.from({ length: n }, (_, t) => { const v = picture(); return { t: t + 0.5, vec: own(t) ? v.map((x, i) => x * 0.8 + stall[i] * 0.6) : v }; }));
    }
    const ask = (q) => queryFootage(d.store, 'film', { q, view: 'clips', short: true }, OWNER, { dataDir });
    const names = (r) => r.matches.map((m) => clipName(m.asset));
    const plain = ask('quiet moments by the water with two people');
    assert.ok(names(plain).length > 1 && names(plain)[0] !== 'lake_pair_film', `another one is first without it: ${names(plain)}`);

    // Not here: the files. The word is left out, and nothing is asked for.
    const without = ask('quiet moments by the water with two people and a kiosk');
    assert.deepEqual([names(without), wantedOf(without, { dataDir })], [names(plain), []]);
    assert.deepEqual(without.asked.could_not_use.map((x) => x.said), ['kiosk']);

    // Here, and not looked up yet: the answer is there at once, and says what it still lacks.
    fs.mkdirSync(path.join(modelsDir, 'onnx'), { recursive: true });
    for (const f of ['tokenizer.model', 'onnx/text_model.onnx']) fs.writeFileSync(path.join(modelsDir, f), '');
    const early = ask('quiet moments by the water with two people and a kiosk');
    assert.deepEqual([names(early), wantedOf(early, { dataDir })], [names(plain), ['kiosk']]);
    assert.deepEqual(wantedOf(ask('quiet moments by the water'), { dataDir }), [], 'nothing is looked up where every word is known');
    // One that cannot be looked up is not tried again at once, and the answer stays as it was.
    const broken = { dataDir, heavy: { answer: async () => { throw new Error('no program'); } } };
    assert.equal(await lookUp(['periscope'], broken), false);
    const gone = await withPictureWords(() => ask('water and a periscope'), broken);
    assert.deepEqual([wantedOf(gone, { dataDir }), gone.asked.could_not_use.map((x) => x.said)], [[], ['periscope']]);
    // One that takes too long: the answer without it.
    const slow = { dataDir, heavy: { answer: () => new Promise(() => {}) }, waitMs: 20 };
    const late = await withPictureWords(() => ask('water and a turnstile'), slow);
    assert.deepEqual([wantedOf(late, { dataDir }), late.asked.could_not_use.map((x) => x.said)], [[], ['turnstile']]);

    // One that comes in time: the answer is made again, with it.
    const quick = { dataDir, heavy: { answer: async () => keepVector('birdbath', stall, { modelsDir }) } };
    const soon = await withPictureWords(() => ask('quiet moments by the water with two people and a birdbath'), quick);
    assert.deepEqual([names(soon)[0], soon.asked.could_not_use[0].pictures], ['lake_pair_film', 1]);
    // An agent's answer that had to wait keeps to what the agent may see: here the program fails at once.
    const waited = (await tool(d, token, 'find', { project: 'film', phrasings: ['the water and a weathervane'] })).json;
    const atOnce = (await tool(d, token, 'find', { project: 'film', phrasings: ['the water and a weathervane'] })).json;
    assert.deepEqual([waited.items, waited.looked, waited.asked.could_not_use], [atOnce.items, atOnce.looked, atOnce.asked.could_not_use]);
    assert.ok(waited.items.length);

    // Looked up: the one whose picture stands out is first, at the seconds of that picture, and says so.
    keepVector('kiosk', stall, { modelsDir });
    const seen = ask('quiet moments by the water with two people and a kiosk');
    assert.deepEqual([...names(seen)].sort(), [...names(plain)].sort(), 'no clip more and none less');
    const [first] = seen.matches;
    assert.equal(clipName(first.asset), 'lake_pair_film');
    assert.match(first.why, /^two people, water, quieter than most.*, a picture in it looks like kiosk$/);
    assert.ok(first.from_s >= 5.5 && first.to_s <= 9.5, `at the seconds of the picture: ${first.from_s} to ${first.to_s}`);
    assert.deepEqual(seen.asked.could_not_use.map((x) => [x.said, x.pictures]), [['kiosk', 1]]);
    assert.ok(seen.matches.slice(1).every((m) => !/kiosk/.test(m.why)));

    // A question about that alone: nothing fits, the picture comes near.
    const alone = ask('a kiosk');
    assert.deepEqual([alone.matches, alone.near.map((m) => [clipName(m.asset), m.why, m.without])], [[], [['lake_pair_film', 'a picture in it looks like kiosk', 'nothing says kiosk']]]);
    // A word for which no picture stands out.
    keepVector('trebuchet', picture(), { modelsDir });
    const none = ask('water and a trebuchet');
    assert.match(none.asked.could_not_use[0].because, /no picture stands out for it$/);

    // The same for an agent and on the page.
    const found = await tool(d, token, 'find', { project: 'film', phrasings: ['quiet moments by the water with two people and a kiosk'] });
    assert.equal(clipName(found.json.items[0].asset), 'lake_pair_film', found.text);
    assert.match(found.json.line, / "kiosk": looked for in the pictures alone, and what looks most like it stands first\./);
    const page = await boardGet(d, `/api/board/footage?project=film&view=clips&short=true&q=${encodeURIComponent('two people by the water and a kiosk')}`);
    assert.equal(clipName(page.json.matches[0].asset), 'lake_pair_film');
    // One macOS would have named and did not: it is not said to be there, and the picture comes near.
    keepVector('statue', stall, { modelsDir });
    const statue = ask('a statue');
    assert.deepEqual([statue.matches, statue.near.map((m) => clipName(m.asset)), Object.keys(statue.asked.not_there[0])], [[], ['lake_pair_film'], ['said', 'because', 'pictures']]);
    // One that is known by its kind only: of all the water here the one whose picture looks like it comes first.
    keepVector('wetland', stall, { modelsDir });
    const falls = ask('a wetland');
    assert.deepEqual([falls.matches, clipName(falls.near[0].asset), falls.near[0].without], [[], 'lake_pair_film', 'nothing says wetland']);
    assert.match(falls.near[0].why, /a picture in it looks like wetland$/);
    assert.ok(falls.near.slice(1).every((m) => !/looks like/.test(m.why)));
    // What is held back is not found by its picture either.
    assert.equal((await ownerPost(d, 'hold', { project: 'film', asset: clipId('lake_pair_film'), hold: true })).status, 201);
    const held = await tool(d, token, 'find', { project: 'film', phrasings: ['a kiosk'] });
    assert.ok(![...held.json.items, ...(held.json.near ?? [])].some((m) => m.asset === clipId('lake_pair_film')), held.text);
  } finally { await d.stop(); }
});
