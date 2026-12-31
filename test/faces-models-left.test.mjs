// The models CoreML lays into the temporary folder for a program that reads faces: what one that was stopped left there is taken away.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { modelsLeft } from '../src/extract.mjs';
import { tmpDir } from './helpers.mjs';

test('what an ended face reader left is taken away, and nothing of another program', async () => {
  const dir = tmpDir('models-left'); const uuid = '944F04C5-3440-41F6-B24B-547F9AFBC152';
  const [own, more, longer, other] = [`onnxruntime-${uuid}-261-00000A85F890B525.model.mlmodelc`, `onnxruntime-${uuid}-261-00000A85F890B525.model.mlmodel`, `onnxruntime-${uuid}-2613-00000A85F890B525.model.mlmodel`, 'somebody-261-else'];
  fs.mkdirSync(path.join(dir, own)); fs.writeFileSync(path.join(dir, own, 'weights'), 'x'); for (const n of [more, longer, other]) fs.writeFileSync(path.join(dir, n), 'x');
  assert.equal(await modelsLeft(undefined, dir), 0); assert.equal(await modelsLeft(261, dir), 2); assert.deepEqual(fs.readdirSync(dir).sort(), [longer, other].sort());
});
