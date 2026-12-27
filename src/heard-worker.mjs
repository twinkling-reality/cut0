// The thread of heard-thread.mjs, and what it can be asked.
import { parentPort, workerData } from 'node:worker_threads';
import { leveled } from './voice-sounds.mjs';
import { voicesApart } from './voices-apart.mjs';
import { readings } from './word-guesses.mjs';

export const WORK = { leveled, readings, voicesApart };
if (workerData?.heard) { try { parentPort.postMessage({ out: WORK[workerData.heard](...workerData.args) }); } catch (e) { parentPort.postMessage({ error: String(e?.message ?? e) }); } }
