// The long reads of a film, taken apart: before a route that needs several of them puts its answer together, each
// is made by itself, with the other requests answered in between. All of them are kept until something they are made
// of changes (newest.mjs and each one's own mark), so the route finds them made, and what it says is what it would have
// said. What was written meanwhile is read on by the route itself, which is little.
import { OWNER_READER } from '../footage/common.mjs';
import { found, fileLinks } from '../newest.mjs';
import { compareInTurns, copyIndexOf, lookedAtFirst } from '../copies.mjs';
import { signalsOf, rankMoments } from '../moments.mjs';
import { projectClipProfiles } from '../footage/profile-cache.mjs';
import { presenceOfProject } from '../presence.mjs';
import { readHappenings } from '../happenings.mjs';

const copies = async (s, p) => { await compareInTurns(s, p); copyIndexOf(s, p); };
const names = (s, p) => { found(s, p); fileLinks(s, p); };
const signals = (s, p) => signalsOf(s, p);
const moments = (s, p) => rankMoments(s, p, { limit: 1 });
const profiles = (s, p) => projectClipProfiles(s, p, OWNER_READER);
const presence = (s, p) => presenceOfProject(s, p, { versions: false });
const happenings = (s, p) => readHappenings(s, p, OWNER_READER);

const NEEDS = {
  state: [copies],
  footage: [copies, names, profiles],
  media: [copies, names, profiles],
  breakdown: [copies, names, profiles, presence, happenings],
  search: [copies, names, profiles],
  flags: [copies, signals, moments],
  moments: [copies, signals, moments],
  learned: [copies, signals, moments],
  findings: [copies, signals],
  techniques: [copies, names],
  coverage: [copies, names],
  story: [copies],
  ledger: [copies],
};
const HERE = '/api/board/';

export async function readInTurns(store, p, project) {
  try { await lookedAtFirst(store, project); } catch { /* said by the route */ }
  const list = NEEDS[p.slice(HERE.length).split('/')[0]];
  if (!list || !project || !store.getProject(project)) return;
  for (const read of list) {
    const t = performance.now();
    // What cannot be read is said by the route.
    try { await read(store, project); } catch { return; }
    if (performance.now() - t > 5) await new Promise((go) => { setImmediate(go); });
  }
}

// The first look at the clips of all films soon after a start, one after the other, before anybody asks: the one something happened in last comes first.
export async function lookAhead(store, { signal }) {
  const films = store.db.prepare('SELECT project FROM events WHERE project IS NOT NULL GROUP BY project ORDER BY max(id) DESC').all();
  for (const { project } of films) { if (signal.aborted) return; try { await lookedAtFirst(store, project); } catch { return; } await new Promise((go) => { setImmediate(go); }); }
}
