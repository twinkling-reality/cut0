// One job on a base (export-job.mjs), worked on a thread of its own: the job comes in as
// workerData, and what it made, or why not, goes back as one message.
import { parentPort, workerData } from 'node:worker_threads';
import { runJob } from './export-job.mjs';

parentPort.postMessage(runJob(workerData));
