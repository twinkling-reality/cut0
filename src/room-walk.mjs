// Goes through the folders of one film (room.mjs), in a process of its own.
import { goThrough } from './room.mjs';

process.on('message', (what) => { process.send(goThrough(what), () => process.exit(0)); });
process.on('disconnect', () => process.exit(0));
process.send('awake');
