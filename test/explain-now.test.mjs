// What cut0 explains of the film is the film as the Film page has it: where Final Cut still plays an older cut than the
// version that is in the film now, that version, its length, its reason, its clips and the techniques found in it, for
// the person and for an agent. Everything is made up.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bearer, boardGet, mint, request } from './helpers.mjs';
import { P, ok, replaced } from './film-replaced-made.mjs';

test('the film is explained by the versions that are in it now, not by the older cuts Final Cut still plays', async () => {
  const f = await replaced('explain-now', { movies: false });
  try {
    const token = await mint(f.d, 'lane-story', ['read']);
    const explained = async (q = '') => ok(await boardGet(f.d, `/api/board/explain?project=${P}${q}`));
    const inFilm = async () => (await f.story()).film.children.map((c) => c.in_film.version);
    const named = (r) => r.film.arc.map((p) => p.version.id);
    const times = (r) => [r.film.duration_s, r.film.arc.map((p) => [p.name, p.film_in_s, p.film_out_s, p.duration_s])];
    const id = async (part, film) => f.option(await f.story(), part, film).id;

    let r = await explained();
    assert.deepEqual(named(r), await inFilm());
    assert.deepEqual(named(r).slice(0, 2), [await id('Opening', 'v2'), await id('Market', 'v2')]);
    assert.deepEqual(times(r), [21, [['Opening', 0, 10, 10], ['Market', 10, 18, 8], ['Evening', 18, 21, 3]]]);
    assert.match(r.line, /3 parts, 21 s/);
    // Its own clips, where they play in the film, and the techniques found in it.
    const { net, boat, rope } = f.CLIPS;
    assert.deepEqual(r.film.arc.map((p) => p.clips.map((c) => [c.asset, c.film_in_s])), [[[net, 0], [net, 1], [net, 2], [net, 8], [net, 9]], [[boat, 10]], [[rope, 18]]]);
    assert.deepEqual(r.film.arc.map((p) => p.methods.filter((m) => m.measured).map((m) => m.concept).includes('hold')), [true, false, false]);
    assert.equal(ok(await boardGet(f.d, `/api/board/explain/clip?project=${P}&clip=${boat}`)).clip.part.name, 'Market');
    // What changed is against the version before it, not against the cut it stands for.
    assert.equal(r.film.changed_since_last.compare_to, await id('Opening', 'v1'));
    // An agent is told the same versions and the same length.
    const told = ok(await request(`${f.d.api}/api/read?uri=${encodeURIComponent(`cut0://explain/${P}`)}`, { headers: bearer(token) }));
    assert.deepEqual([named(told), times(told)], [named(r), times(r)]);

    // His pick stays his.
    const market = (await f.story()).film.children[1].choices[0];
    await f.own('story_pick', { choice: market.id, option: await id('Market', 'v1') });
    r = await explained();
    assert.deepEqual([named(r), named(r)[1]], [await inFilm(), await id('Market', 'v1')]);
    assert.deepEqual(times(r), [18, [['Opening', 0, 10, 10], ['Market', 10, 15, 5], ['Evening', 15, 18, 3]]]);
  } finally { await f.d.stop(); }
});
