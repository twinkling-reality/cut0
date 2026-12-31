// The thread that works out what is known of a large film where cut0 has nothing of it that holds (kept-over.mjs). It opens the records beside
// the cut0 that writes them and reads only: what it made is handed over a few clips at a time, and that cut0 writes it down.
import { parentPort, workerData } from 'node:worker_threads';
import { projectClipProfiles } from './footage/profile-cache.mjs';
import { groupsOf } from './happenings.mjs';
import { asKind, programMark, putDown, takeUp } from './kept-over.mjs';
import { keptOver } from './newest.mjs';
import { openStore } from './store.mjs';

const { file, project, kinds, mark } = workerData; const store = openStore(file, { readOnly: true });
try {
  if (await programMark() !== mark) throw new Error('cut0 is being replaced by another');
  store.db.exec('BEGIN'); parentPort.postMessage({ from: store.db.prepare('SELECT max(id) AS id FROM events').get().id ?? 0 });
  for (const step of takeUp(store, project, kinds, mark, { anyway: true })) void step;
  for (const t of keptOver()) t.read(store, project);
  for (const kind of kinds) asKind(store, kind, (reader) => projectClipProfiles(store, project, reader));
  groupsOf(store, project);
  const list = []; putDown(store, project, kinds, mark, (x) => list.push(x));
  for (const give of list) await new Promise((go) => { parentPort.once('message', go); parentPort.postMessage({ give }); });
  parentPort.postMessage({ done: true });
} catch (e) { parentPort.postMessage({ error: String(e?.stack ?? e) }); }
