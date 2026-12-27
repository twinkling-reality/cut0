// What the person said in the chat, passed on in one call (verdicts: [...]): no is widened by none, and each counts
// at once: a yes to a range of a clip keeps it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { tmpDir, makeMedia, startTestDaemon, tool, waitFor } from './helpers.mjs';
import { keptShots } from '../src/kept-in-film.mjs';

test('batch relay records multiple verdicts in one call, and each counts at once', async () => {
  const dir = tmpDir('p5-batch-relay');
  await makeMedia(path.join(dir, 'footage'), ['clip30.mp4']);
  const d = await startTestDaemon('p5-batch-relay', { dataDir: path.join(dir, 'data') });
  try {
    const ing = await tool(d, d.leadToken, 'ingest', { project: 'demo', folder: path.join(dir, 'footage') });
    assert.equal(ing.status, 200, ing.text);
    await waitFor(() => d.store.listAssets('demo').length === 1);
    const assetId = d.store.listAssets('demo')[0].id;

    // 1. Batch relay 3 owner chat verdicts in a single tool call.
    const rel = await tool(d, d.leadToken, 'relay', {
      project: 'demo',
      version: 'film-v2',
      verdicts: [
        { text: 'No slow motion anywhere.', verdict: 'rule', topics: ['pacing'], class: 'D' },
        { text: 'Take out the food still at 1:10.', verdict: 'no', scope: 'work', topics: ['photos'], class: 'D' },
        { text: 'Keep the laugh at 2.0 to 5.0.', verdict: 'yes', topics: ['sound'], origin: `keep:${assetId}:2-5`, class: 'D' },
      ],
    });
    assert.equal(rel.status, 201, rel.text);
    assert.equal(rel.json.count, 3);
    assert.equal(rel.json.recorded, 3);
    // Never widen a no: even though caller passed scope: 'work' on verdict 'no', it stays 'item'.
    assert.equal(rel.json.items[1].kind, 'rejection');
    assert.equal(rel.json.items[1].scope, 'item');

    // 2. It counts as it was said: a clip and its range named with a yes is a kept shot, with nothing to confirm.
    assert.deepEqual(keptShots(d.store, 'demo').map((k) => [k.asset, k.in_s, k.out_s, k.text]), [[assetId, 2, 5, 'Keep the laugh at 2.0 to 5.0.']]);
  } finally {
    await d.stop();
  }
});
