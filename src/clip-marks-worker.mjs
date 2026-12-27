// Reads the marks on a clip off its frames in a thread of its own (clip-marks.mjs), a pair at a time.
import fs from 'node:fs';
import { parentPort, workerData } from 'node:worker_threads';
import { marksReader } from './clip-marks.mjs';

const { file, w, h, samples, lines, times } = workerData; const fd = fs.openSync(file, 'r'); const size = w * h;
try {
  const frame = (n) => { const b = new Uint8Array(size); return fs.readSync(fd, b, 0, size, n * size) === size ? b : null; };
  const reader = marksReader({ w, h, samples, lines, at: (f) => times.get(f) ?? 0 });
  samples.forEach((s, k) => { const a = frame(s.at); if (a) reader.take(k, a, s.b === s.a ? null : frame(s.next)); });
  parentPort.postMessage(reader.end());
} finally { fs.closeSync(fd); }
