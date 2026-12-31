// The thread on which links are put together (links-kept.mjs), and clips held beside each other for them (link-marks.mjs). It opens the records
// beside the cut0 that writes them and reads only: what it made is handed over, and that cut0 writes it down. It is gone with all it read when
// it has answered.
import { parentPort, workerData } from 'node:worker_threads';
import { recordUnderHold } from './holds.mjs';
import { readerFor } from './links-kept.mjs';
import { markSome } from './link-marks.mjs';
import { openStore } from './store.mjs';
import { setOf } from './story-links.mjs';

const { file, project } = workerData; const store = openStore(file, { readOnly: true });
const DO = {
  set({ kind }) {
    // What was written up to here is in it. What comes while it reads is not seen, or makes it stale.
    const rests = store.db.prepare('SELECT max(id) AS id FROM events').get().id ?? 0; store.db.exec('BEGIN');
    const { maybe, ...links } = setOf(store, project, readerFor(kind, (about) => !about?.asset || recordUnderHold(about, store.heldOf(about.asset)))); return { rests, links: JSON.stringify(links), maybe: JSON.stringify(maybe) };
  },
  marks: () => markSome(store, project, { write: (part, done) => new Promise((go) => { parentPort.once('message', go); parentPort.postMessage({ part: { ...part, ...done } }); }) }),
};
try { parentPort.postMessage({ done: await DO[workerData.do](workerData) }); } catch (e) { parentPort.postMessage({ error: String(e?.stack ?? e) }); }
