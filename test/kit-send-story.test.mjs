// A cut that was laid from the story they chose is sent with what the story says: why each part is as it is, and what is set up in it
// and where that comes back. Nobody is asked for it a second time, and what is changed later is asked for as in any other cut.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { change, kitFilmFolder } from './kit-film.mjs';
import { buildKitPreview } from '../src/kit/preview.mjs';

const STORY = {
  OPENING: '# story sw7 hp1 sets up hp3 | The hat | 0.2 | The wind takes his hat, and he runs after it.',
  MIDDLE: '# story sw7 hp2 | The ball | 0 | The ball is gone, and nobody catches it.',
  ENDING: '# story sw7 hp3 answers hp1 | A hat is given | 0.6 | He sleeps, and somebody puts a hat on him.',
};
const list = (at, part) => path.join(at, 'film/v1', `${part}.tsv`);
const said = (at, name) => JSON.parse(fs.readFileSync(path.join(at, 'film/v1/sent', name, 'SENT.json'), 'utf8'));

test('a cut laid from a story is sent with its reasons and its set-ups, and nobody is asked for them', async () => {
  const at = kitFilmFolder(); for (const [part, line] of Object.entries(STORY)) fs.appendFileSync(list(at, part), `${line}\n`);
  const one = await buildKitPreview(at, { name: 'cut-1', sent: true, told: 'The story you chose.' });
  const all = [one.line, ...one.sent.shape, one.sent.asks].join('\n');
  assert.doesNotMatch(all, /Nothing says why|Nobody has said/);
  assert.deepEqual(said(at, 'cut-1').whys, { Opening: 'The wind takes his hat, and he runs after it.', Middle: 'The ball is gone, and nobody catches it.', Ending: 'He sleeps, and somebody puts a hat on him.' });
  assert.deepEqual(said(at, 'cut-1').set_ups, [{ at_s: 0, back_s: 8, text: 'The hat', how: 'A hat is given' }]);

  // One shot of a part is another, under the same word of the story: that word is no reason for it. What was set up stands from the cut before.
  const other = (part, colour, line) => { change(list(at, part), (rows) => rows.map((r) => (r.row === 'V1' ? { ...r, file: `Footage/${colour}.mp4`, note: 'Another one.' } : r))); fs.appendFileSync(list(at, part), `${line}\n`); };
  const seen = 'The ball is seen from the other side now.'; other('MIDDLE', 'gray', STORY.MIDDLE);
  await buildKitPreview(at, { name: 'cut-2', sent: true, told: seen });
  assert.equal(said(at, 'cut-2').whys.Middle, seen); assert.equal(said(at, 'cut-2').set_ups, undefined);
  // Two parts are other ones, and of one of them the story says something new: only the other is asked for.
  other('MIDDLE', 'blue', '# story sw7 hp4 | The umbrella | 0.1 | The umbrella turns inside out, and she laughs.'); other('ENDING', 'red', STORY.ENDING);
  await assert.rejects(buildKitPreview(at, { name: 'cut-3', sent: true, told: 'There is more of the weather in it.' }), (e) => /^Ending is not as it was in cut-2, and nothing says why/.test(e.message) && !/Middle/.test(e.message));
});
