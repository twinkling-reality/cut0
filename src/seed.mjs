// Concepts cut0 knows from its first start: the editing techniques in concepts.json. Each is
// written once by the daemon and again only when its text changes; a concept someone else wrote
// under the same id is left as it is.
import fs from 'node:fs';
import { DAEMON } from './store.mjs';
import { conceptsFromGlossary } from './graph.mjs';

export const SEED_FILE = new URL('./concepts.json', import.meta.url);

export function seedConcepts(store, { file = SEED_FILE, log = () => {} } = {}) {
  const concepts = conceptsFromGlossary(JSON.parse(fs.readFileSync(file, 'utf8')));
  let added = 0;
  let changed = 0;
  const kept = [];
  for (const c of concepts) {
    try {
      const r = store.putConcept(DAEMON, c);
      if (r.created) added++;
      else if (r.changed) changed++;
    } catch (e) {
      if (e?.name !== 'Refusal') throw e;
      kept.push(c.id);
    }
  }
  if (added || changed) log(`concepts: ${added} added, ${changed} updated from the seed`);
  if (kept.length) log(`concepts kept as their authors wrote them: ${kept.join(', ')}`);
  return { total: concepts.length, added, changed, kept };
}
