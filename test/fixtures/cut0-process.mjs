// A cut0 in a process of its own, for a test that ends it without a stop: node cut0-process.mjs <options as JSON>.
// It says { up } with what it is, answers { write: n } with { wrote: head } after n events, one by one, says { checked } when the check beside is through, and ends at { stop }.
import { startTestDaemon } from '../helpers.mjs';
import { DAEMON } from '../../src/store.mjs';

let n = 0;
const one = (d) => d.store.createProject(DAEMON, { id: `made-${process.pid}-${++n}`, title: 'Made up' });
try {
  const d = await startTestDaemon('process', JSON.parse(process.argv[2]));
  process.on('message', async (m) => {
    if (m.write) { for (let i = 0; i < m.write; i++) one(d); process.send({ wrote: d.store.head().id }); }
    if (m.writeOn) { for (;;) { one(d); process.send({ wrote: d.store.head().id }); await new Promise((r) => { setTimeout(r, m.writeOn); }); } }
    if (m.stop) { await d.stop(); process.exit(0); }
  });
  d.checked?.then((checked) => process.send({ checked }));
  process.send({ up: { api: d.api, chain: d.chain, views: d.views, head: d.store.head() } });
} catch (e) { process.send({ failed: e.message }, () => process.exit(1)); }
