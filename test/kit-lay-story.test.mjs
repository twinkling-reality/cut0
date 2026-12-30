// `cut0 kit lay . --story`: the story the person chose becomes the film. A part for each of its places, in its order, with the best
// seconds of what happened there and why it stands there; and what each part is for stays with its list, so that a cut goes on
// saying it when another story is chosen. Everything here is made up.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { CLIPS, P, boatFilm, idOf } from './lay-made.mjs';
import { layStory } from '../src/kit/lay.mjs';
import { linesOfStory, setUpsOfStory, toldIn } from '../src/kit/lay-story.mjs';
import { happeningsFrom } from '../src/stories.mjs';

const hap = (id, title, n, a, b, more = {}) => ({ id, day: '2026-05-02', title, what: `${title}, as it is seen.`, clips: [{ asset: idOf(CLIPS[n].n), s: 9 }], best: { asset: idOf(CLIPS[n].n), in_s: a, out_s: b, why: null }, by: { what: 'agent' }, held: null, ...more });
const HAPS = [
  hap('hp1', 'Out we go', 'boat', 1, 4), hap('hp2', 'The sail tears: badly', 'sail', 2, 5), hap('hp3', 'Out we go', 'sea', 1, 4), hap('hp4', 'The rope holds', 'rope', 5, 8), hap('hp5', 'Kept back', 'gull', 1, 4, { held: 'held' }), hap('hp6', 'Nobody saw it', 'deck', 1, 4, { best: null }),
];
after(() => happeningsFrom(null));
const reader = { owner: false, seen: (_p, c) => c !== 'P', shown: () => true };
const agent = { actor: 'chat', type: 'agent' };
function told(t, moments) {
  happeningsFrom(() => HAPS); const f = boatFilm(t);
  const ref = f.store.storyWay(agent, P, null, { action: 'offer', name: 'The rope', does: 'We fear for them.', costs: 'The gull is not in it.', moments, batch: 0 }).ref;
  return { ...f, ref, choose: () => f.store.storyWay({ actor: 'relayed', type: 'agent', relayed_by: 'chat' }, P, ref, { action: 'choose', relayed_by: 'chat' }) };
}
const at = (happening, job, feel, why) => ({ happening, job, feel, why });
const ORDER = [at('hp4', 'It holds', 0.6, 'We see the rope before we know what it is for.'), at('hp2', 'It goes wrong', -0.8, 'The sail tears | and nobody speaks.'), at('hp3', 'After it', -0.2, 'The sea is as it was.'), at('hp1', 'How it began', 0.4, 'Now we know what they do not.')];

test('the story they chose becomes the film: its order, its seconds, its reasons, and what each part is for', async (t) => {
  const f = told(t, ORDER);
  assert.throws(() => linesOfStory(f.store, P, f.dir, { reader }), /They have chosen none of the 1 stories yet\..*--story sw\d+/);
  assert.equal(linesOfStory(f.store, P, f.dir, { story: f.ref, reader }).chosen, false, 'one laid by its name is not theirs yet');
  f.choose();
  const { story, text, places, without, chosen } = linesOfStory(f.store, P, f.dir, { reader });
  assert.deepEqual([story, places.length, without, chosen], [f.ref, 4, [], true]);
  const out = await layStory(f.store, P, f.dir, text);
  assert.match(out.line, /4 shots/);
  const film = fs.readFileSync(path.join(f.dir, 'film/v1/FILM.tsv'), 'utf8').trim().split('\n').slice(1).map((l) => l.split('\t')[0]);
  // Two happenings of one name are two parts, each with a name of its own.
  assert.deepEqual(film, ['The rope holds', 'The sail tears: badly', 'Out we go', 'Out we go (2)']);
  film.forEach((part, i) => {
    const [pic] = f.pics(part); const best = HAPS.find((h) => h.id === ORDER[i].happening).best;
    assert.deepEqual([pic.media, pic.src_in >= best.in_s - 0.001, pic.src_out <= best.out_s + 0.001], [best.asset, true, true]);
    assert.equal(pic.note, ORDER[i].why.replace('|', '/'));
    assert.deepEqual(toldIn(f.text(part)), { story: f.ref, happening: ORDER[i].happening, job: ORDER[i].job, feel: ORDER[i].feel, why: ORDER[i].why.replace('|', '/') });
  });
  // A shot of it changed afterwards: the part is for the same thing still.
  await layStory(f.store, P, f.dir, 'V2: 2-4');
  assert.equal(toldIn(f.text('The sail tears: badly')).job, 'It goes wrong');
});

test('what a place sets up goes with it into its list, by the place that answers it, and into what the cut sets up', async (t) => {
  const f = told(t, [{ ...ORDER[0], sets_up: 'hp1' }, ORDER[1], { ...ORDER[2], sets_up: 'hp5' }, { ...ORDER[3], answers: 'hp4' }, at('hp5', 'Held', 0, 'It is held.')]); f.choose();
  const { text } = linesOfStory(f.store, P, f.dir, { reader }); await layStory(f.store, P, f.dir, text);
  const lists = ['The rope holds', 'The sail tears: badly', 'Out we go', 'Out we go (2)'].map((p) => f.text(p));
  assert.deepEqual(lists.map((l) => { const { sets_up, answers } = toldIn(l); return [sets_up ?? null, answers ?? null]; }), [['hp1', null], [null, null], [null, null], [null, 'hp4']]);
  // Told by the jobs of both, once, and nothing of the one that is held back.
  assert.deepEqual(setUpsOfStory(lists, 25), [{ at_s: 0, back_s: 9, text: 'It holds', how: 'How it began' }]);
  assert.equal(setUpsOfStory([...lists].reverse(), 25), null);
  assert.doesNotMatch(text, /hp5/);
});

test('a film that was another before is the story now, and what was in it stays beside it', async (t) => {
  const f = told(t, ORDER); f.choose();
  await layStory(f.store, P, f.dir, '# Morning\nboat, 1-4\n# Evening\ngull, 1-4');
  const evening = f.text('Evening');
  const out = await layStory(f.store, P, f.dir, linesOfStory(f.store, P, f.dir, { reader }).text);
  assert.match(out.line, /the film is the story now, so Morning, Evening are not in it any more/);
  assert.doesNotMatch(fs.readFileSync(path.join(f.dir, 'film/v1/FILM.tsv'), 'utf8'), /Morning|Evening/);
  assert.equal(f.text('Evening'), evening);
});

test('a part whose happening takes a whole line to say is called by what it is for', (t) => {
  const f = told(t, ORDER); const long = 'The one in the green jacket and the one in the white coat hold the rope'; happeningsFrom(() => HAPS.map((h) => (h.id === 'hp4' ? { ...h, title: long } : h)));
  assert.deepEqual(linesOfStory(f.store, P, f.dir, { story: f.ref, reader }).places.map((p) => p.part), ['It holds', 'The sail tears: badly', 'Out we go', 'Out we go (2)']);
});

test('two places that are one happening since two were joined are laid once, and it is said', (t) => {
  const f = told(t, [...ORDER, { ...at('hp2', 'Once more', -0.5, 'It tears again.'), sets_up: 'hp2' }]); const { places, without, text } = linesOfStory(f.store, P, f.dir, { story: f.ref, reader });
  assert.deepEqual([places.length, without], [4, ['The sail tears: badly (place 5: its seconds are in The sail tears: badly already)']]); assert.doesNotMatch(text, /sets up/);
});

test('what cannot be played is named, and nothing of what is held back', async (t) => {
  const f = told(t, [...ORDER, at('hp5', 'Held', 0, 'It is held.'), at('hp6', 'Not seen', 0, 'It is not known.')]); f.choose();
  const { without, text } = linesOfStory(f.store, P, f.dir, { reader });
  assert.deepEqual(without, ['hp5 (held back, or no longer a happening)', 'Nobody saw it (no best seconds of it are known: look at it first)']);
  assert.doesNotMatch(text, /Kept back|It is held/);
  assert.throws(() => linesOfStory(f.store, P, f.dir, { story: 'sw999', reader }), /sw999 is no story of this film\. There is sw\d+/);
});
