// A cut0 with little memory where one film after another is opened, each of which leaves something large in it:
// node --max-old-space-size=<MB> many-films.mjs <data folder> <films>. Says { read, left } when all were.
import { startTestDaemon } from '../helpers.mjs';
import { DAEMON } from '../../src/store.mjs';
import { kept } from '../../src/newest.mjs';

const [dataDir, films] = [process.argv[2], Number(process.argv[3])];
const large = kept('something large of a film', () => Array.from({ length: 1e6 }, (_, i) => ({ i })));
const said = [];
console.log = (...a) => said.push(a.slice(1).join(' '));
const d = await startTestDaemon('many-films', { dataDir, quiet: false, seed: false });
for (let i = 0; i < films; i++) d.store.createProject(DAEMON, { id: `film-${i}`, title: 'Made up' });
let read = 0;
for (let i = 0; i < films; i++) {
  read += large(d.store, `film-${i}`).length;
  await new Promise((r) => { setTimeout(r, 20); });
}
await d.stop();
process.send({ read, said: said.filter((l) => /memory/.test(l)) }, () => process.exit(0));
