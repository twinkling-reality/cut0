// A camera wrote most clips, and what is told of those has to be right first: one shot, nothing put on it. Clips drawn in
// code as somebody films them (filmed-clips-made.mjs), without a camera's name in the file so that they are looked at. Each
// was once told to have words put on it, a logo or another shot. scripts/filmed-eval.mjs measures more of them.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { BIN_DIR, tmpDir } from './helpers.mjs';
import { filmedClip, writeFilmed } from './filmed-clips-made.mjs';
import { createExtractor } from '../src/extract.mjs';

const dir = tmpDir('filmed-clips'); const ex = createExtractor({ binDir: BIN_DIR, workDir: path.join(dir, 'work') });
async function told(kind, round) {
  const clip = filmedClip(kind, round, path.join(dir, 'words')); const file = path.join(dir, `${kind.replace(/\W+/g, '-')}.mp4`); await writeFilmed(file, clip); const [width, height] = clip.spec.size;
  const about = { width, height, rate: clip.spec.rate, duration: clip.length }; const shots = await ex.shots(file, about); const marks = await ex.marks(file, { ...about, shots }); fs.rmSync(file);
  return { shots, marks, put: marks.text.filter((x) => x.kind === 'put on').map((x) => ({ words: marks.words.filter((w) => w.text === x.n).map((w) => w.words), box: x.box, told: x.told })) };
}
const nothing = async (list) => { for (const [kind, round] of list) { const { shots, marks, put } = await told(kind, round); assert.deepEqual([put, marks.logos, marks.pictures, shots.changes], [[], [], [], []], `${kind}, ${round}`); } };

test('words on a thing in the hand, on the wrist or in a car were not put on the clip', () => nothing([['a phone in the hand', 1], ['a watch', 3], ["a car's panel, from a mount", 0], ['a page of a book', 2]]));
test('a sign that is half out of the frame for one look was not put on, and a person who stands in a corner is no logo', () => nothing([['a sign for a moment', 2], ['a hand before the lens', 0]]));
test('a white page, a hand right before the lens and frames that are missing in a quick turn are no other shot', () => nothing([['a screen, by hand', 3], ['a hand right before the lens', 3], ['a turn with frames missing', 1]]));
