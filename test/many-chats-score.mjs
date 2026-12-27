// How much a new chat is told of a film made in many chats (many-chats.mjs), as numbers: 30 questions it would have to be
// able to answer to go on without asking the person, at 2, 40 and 300 notes.
//
//   node test/many-chats-score.mjs [--seeds 1,2] [--sizes 2,40,300] [--page] [--aside] [--each]
//
// --page prints what the chat starts with. --each prints the questions that were not answered. --aside prints those kept
// aside by name too, which is for when the work is done.
import { pathToFileURL } from 'node:url';
import { answersOf, totals } from './many-chats-asked.mjs';
import { manyChats } from './many-chats.mjs';

export const SIZES = { 2: { cuts: 2, notes: 2, chats: 1 }, 40: { cuts: 8, notes: 40, chats: 4 }, 300: { cuts: 40, notes: 300, chats: 12 } };

export async function scored(size, seed, use = answersOf) {
  const after = [];
  const film = await manyChats({ after: (f) => after.push(f) }, { ...SIZES[size], seed });
  try { const cpu = process.cpuUsage(); const first = await film.hear('session_brief'); const ms = process.cpuUsage(cpu); return { first, ms: Math.round((ms.user + ms.system) / 1000), notes: film.count(), ...await use(film, first) }; } finally { for (const f of after.reverse()) await f(); }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const given = (name, or) => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1].split(',').map(Number) : or; };
  const has = (name) => process.argv.includes(name);
  for (const size of given('--sizes', [2, 40, 300])) for (const seed of given('--seeds', [1])) {
    const r = await scored(size, seed);
    console.log(`${size} notes (${r.notes}), seed ${seed}: ${r.tokens} tokens, ${r.words} words, ${r.ms} ms of processor`);
    console.log(`  to build with: ${JSON.stringify(totals(r.rows.filter((x) => !x.aside)))}`);
    console.log(`  kept aside:    ${JSON.stringify(totals(r.rows.filter((x) => x.aside)))}`);
    const list = r.rows.filter((x) => has('--aside') || !x.aside);
    if (has('--each')) console.log(`  not on the first page: ${list.filter((x) => !x.first).map((x) => `${x.id}${x.more ? ` (${x.by}, ${x.tokens})` : ''}${x.old ? ' OLD' : ''}`).join(', ')}\n  names: ${r.names.join(', ')}`);
    if (has('--page')) console.log(r.first);
  }
  process.exit(0);
}
