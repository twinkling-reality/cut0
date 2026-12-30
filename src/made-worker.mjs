// The thread on which the footage is held against a made piece of the film (made-work.mjs): only arithmetic. It opens the small
// files of prints, and asks for every other sound and picture, so that all decoding is done where the gate for heavy work sees it.
import fs from 'node:fs';
import { parentPort } from 'node:worker_threads';
import { readPrints } from './frame-lookup.mjs';
import { findInPicture, packed } from './inside-picture.mjs';
import { findInSound, printOf } from './inside-sound.mjs';

let n = 0; const waiting = new Map();
const ask = (what) => new Promise((resolve, reject) => { waiting.set(++n, { resolve, reject }); parentPort.postMessage({ ask: n, ...what }); });
const printsIn = (file) => { const b = fs.readFileSync(file); return new Uint32Array(b.buffer.slice(b.byteOffset, b.byteOffset + (b.length & ~3))); };
const DO = {
  print: ({ wave }) => printOf(wave),
  sound: ({ wave, clips }) => findInSound(wave, clips.map((c) => ({ id: c.id, print: printsIn(c.file) })), (id, from, to) => ask({ wave: { id, from, to } })),
  picture({ made, file, clips }) {
    const each = { * [Symbol.iterator]() { for (const c of clips) { const p = readPrints(c.file); if (p) yield packed(c.id, p, c.hold); } } };
    return findInPicture(made, readPrints(file)?.entries ?? [], each, (id, from, lasts, tall, rate) => ask({ thin: { id, from, lasts, tall, rate } }));
  },
};
parentPort.on('message', async (m) => {
  if (m.answer) { const w = waiting.get(m.answer); waiting.delete(m.answer); if (m.error) w?.reject(new Error(m.error)); else w?.resolve(m.out); return; }
  try { parentPort.postMessage({ out: await DO[m.do](m) }); } catch (e) { parentPort.postMessage({ error: String(e?.stack ?? e) }); }
});
