// One reading of the shape of a cut, on a thread of its own (film-shape-read.mjs): it opens the records beside the cut0 that
// writes them, reads only, and is gone with all it read when it has answered. How loud the movie is comes in later, as
// it may still be being heard.
import { parentPort, workerData } from 'node:worker_threads';
import { shapeOfSent } from './film-shape-read.mjs';
import { openStore } from './store.mjs';

const { file, project, root, name, sees } = workerData;
const loud = new Promise((go) => { parentPort.once('message', (m) => go(m.loud)); });
const store = openStore(file, { readOnly: true });
try {
  const reader = sees ? { owner: false, seen: (_, cls) => sees.includes(cls), shown: () => true } : undefined;
  parentPort.postMessage({ shape: await shapeOfSent({ store, project, root, name, loud: () => loud, reader }) });
} finally { store.close(); }
