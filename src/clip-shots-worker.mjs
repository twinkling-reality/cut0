// The thread the shots of a clip are read on (clip-read.mjs): frames come in as raw bytes and are held against each
// other a stretch at a time, each lying over the end of the one before it, so that what is cut by the end of one is whole
// in the next.
import { parentPort, workerData } from 'node:worker_threads';
import { createStretches } from './clip-shots.mjs';

const s = createStretches(workerData); let got = 0;
parentPort.on('message', (m) => {
  try {
    if (m.data) { got += m.data.length; s.push(m.data); parentPort.postMessage({ read: got }); return; }
    parentPort.postMessage(s.end()); parentPort.close();
  } catch (e) { parentPort.postMessage({ error: String(e?.stack ?? e) }); parentPort.close(); }
});
