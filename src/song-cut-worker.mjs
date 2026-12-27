// Finds the ways to cut a song on a thread of its own, so that cut0 goes on answering meanwhile: a song of four minutes takes a
// core about three seconds. It hears one song, once, and is asked for as many lengths of it as are wanted (src/kit/song-ways.mjs).
import { parentPort, workerData } from 'node:worker_threads';
import { firstWays, hearFile } from './song-cut-file.mjs';

let heard = null;
parentPort.on('message', async ({ n, asks }) => { try { heard ??= hearFile(workerData.file, workerData); const { song, without } = await heard; parentPort.postMessage({ n, ways: firstWays(song, asks, without) }); } catch (e) { parentPort.postMessage({ n, wrong: String(e?.message ?? e) }); } });
