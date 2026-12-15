// The Final Cut Pro steps between two versions, worked out on a thread of their own (guides.mjs
// guideForVersion): the texts, the asset of each media file and the known concepts come in as
// workerData, and the steps go back as one message.
import { parentPort, workerData } from 'node:worker_threads';
import { finalCutHow } from './steps.mjs';

const { oldText, newText, labels, concepts, evidence } = workerData;
const assets = new Map(labels);
parentPort.postMessage(finalCutHow(oldText, newText, { label: (src) => assets.get(src) ?? null, concepts: new Set(concepts), evidence }));
