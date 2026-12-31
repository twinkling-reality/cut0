// How many planted links the real model on this Mac finds in the two made-up sets of test/story-links-others.mjs, whose words were
// written without sight of the rules: node scripts/links-eval/run.mjs --models <the folder models of cut0's data> [--set 0|1]
import path from 'node:path';
import { createGraphDoor } from '../../src/door-graph.mjs';
import { judgeSome } from '../../src/link-words.mjs';
import { callLocalQwenVlm, startLocalVlmServer } from '../../src/vlm.mjs';
import { mint, ownerPost, startTestDaemon, tool } from '../../test/helpers.mjs';
import { heldAgainst, madeSaid } from '../../test/story-links-made.mjs';
import { SETS } from '../../test/story-links-others.mjs';

const arg = (n) => { const i = process.argv.indexOf(n); return i < 0 ? null : process.argv[i + 1]; };
const models = arg('--models'); if (!models) { console.error('Say where the models are: --models <folder>'); process.exit(1); }
const modelsDir = path.join(models, 'qwen3-vl-8b'); const sets = arg('--set') === null ? [0, 1] : [Number(arg('--set'))];
const d = await startTestDaemon('links-eval', { workFolders: false, claudeCode: false, fcpWatch: false }); let server = null;
try {
  server = await startLocalVlmServer({ modelsDir, slots: 1, startupTimeoutMs: 120000, log: () => {} }); if (!server) throw new Error('the model did not start');
  for (const i of sets) {
    const p = `set${i}`; const plants = madeSaid(d.store, p, SETS[i], { first: 5000 + i * 1000 }); await ownerPost(d, 'setting', { project: p, name: 'share.speech', value: true }); const reader = createGraphDoor({ store: d.store }).reader();
    const token = await mint(d, `reader-${i}`, ['read']);
    const told = async (when) => { const l = (await tool(d, token, 'read', { uri: `cut0://links/${p}?limit=60` })).json.links; const h = heldAgainst(plants, l); console.log(`set ${i}, ${when}: ${h.found} of ${plants.length} found, ${h.joined} joined, ${h.wrong.length} of the first ten not planted, ${l.length} links`); return h; };
    await told('without the model'); const from = Date.now();
    const r = await judgeSome(d.store, p, reader, { ask: async ({ prompt }) => (await callLocalQwenVlm({ frames: [], prompt, modelsDir, localServerUrl: server.url, fallbackToCli: false, maxTokens: 120 })).text });
    console.log(`set ${i}: ${r.asked} pairs asked about in ${Math.round((Date.now() - from) / 1000)} s, ${r.yes} joined, ${r.silent} without an answer that can be read`);
    for (const x of (await told('with the model')).ranks) console.log(`  ${x.rank ? `rank ${x.rank}` : 'not found'}: ${x.kind}, ${x.name}`);
  }
} finally { await server?.stop?.(); await d.stop(); }
