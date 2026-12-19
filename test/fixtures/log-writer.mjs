// Another program that writes to cut0's log itself: it asks for the data folder and the key folder as
// cut0 does, and once it has them makes one project and records made-up suggestions in it.
//   node test/fixtures/log-writer.mjs <data folder> <its key folder> <project>
import fs from 'node:fs';
import path from 'node:path';
import { openStore, readHeadFile, DAEMON } from '../../src/store.mjs';
import { holdFolder } from '../../src/folder-lock.mjs';
import { writeFileAtomic } from '../../src/io-safe.mjs';
import { suggestMade } from '../taste-made.mjs';

const [data, keys, project] = process.argv.slice(2);
const held = [];
try { held.push(await holdFolder(data)); held.push(await holdFolder(keys, { keys: true })); } catch (e) {
  if (e.name !== 'InUse') throw e;
  console.error(e.message);
  process.exit(2);
}
const headFile = path.join(keys, 'head.json');
const store = openStore(path.join(data, 'cut0.db'), {
  key: Buffer.from(fs.readFileSync(path.join(keys, 'log.key'), 'utf8').trim(), 'hex'), keyDir: keys, expectedHead: readHeadFile(headFile), requireHead: true,
  onHead: (h) => writeFileAtomic(headFile, `${JSON.stringify({ id: h.id, hash: h.hash })}\n`, { mode: 0o600, fsync: false }),
});
try {
  store.createProject(DAEMON, { id: project, title: 'Made up' });
  console.log(`${suggestMade(store, project, 'log-writer').ids.length} suggestions recorded`);
} finally {
  store.close();
  for (const h of held) h.release();
}
