// What is worked out of a long sound, on a thread of its own, so that cut0 goes on answering meanwhile: to tell the voices of an hour
// of talk apart takes a core about 25 seconds, and to read it with the other guesses of the recogniser 20.
//
//   aside(name, size, ...args)    -> what the function of that name gives (heard-worker.mjs)
//
// size: how many seconds of sound it is about. What is short is done here, one after another with whatever waits in between: a
// thread takes longer to begin.
import { Worker } from 'node:worker_threads';
import { jobSignalNow } from './media.mjs';

const WORKER = new URL('./heard-worker.mjs', import.meta.url); const SHORT_S = 20;
export async function aside(name, size, ...args) {
  const { WORK } = await import('./heard-worker.mjs'); if (!(size > SHORT_S)) { const out = WORK[name](...args); await new Promise((go) => { setImmediate(go); }); return out; }
  const signal = jobSignalNow(); const gone = () => Object.assign(new Error('what was heard is not wanted any more'), { name: 'AbortError' }); if (signal?.aborted) throw gone();
  const thread = new Worker(WORKER, { workerData: { heard: name, args } }); let stop = null;
  try {
    return await new Promise((resolve, reject) => {
      stop = () => reject(gone()); signal?.addEventListener('abort', stop, { once: true });
      thread.on('message', ({ out, error }) => (error ? reject(new Error(error)) : resolve(out))); thread.on('error', reject); thread.on('exit', (code) => reject(new Error(`the thread of ${name} ended with ${code}`)));
    });
  } finally { signal?.removeEventListener('abort', stop); await thread.terminate(); }
}
