// The long reads of a film, taken apart: before a route that needs several of them puts its answer together, each
// is made by itself, with the other requests answered in between. All of them are kept until something they are made
// of changes (newest.mjs and each one's own mark), so the route finds them made, and what it says is what it would have
// said. What was written meanwhile is read on by the route itself, which is little.
import { OWNER_READER } from '../footage/common.mjs';
import { found, fileLinks } from '../newest.mjs';
import { clipNumbers } from '../clip-numbers.mjs';
import { songPaths } from '../film-songs.mjs';
import { compareInTurns, copyIndexOf, lookedAtFirst } from '../copies.mjs';
import { signalsOf, rankMoments } from '../moments.mjs';
import { projectClipProfiles } from '../footage/profile-cache.mjs';
import { presenceOfProject } from '../presence.mjs';
import { partedSteps, readHappenings, seenByClip } from '../happenings.mjs';
import { asKind, filmReady, inSteps, lookedOver, readyAhead } from '../kept-over.mjs';
import { checkRowsSteps } from '../continuity.mjs';
import { wordsReady } from '../footage/query.mjs';
import { timesSteps } from '../footage/together.mjs';
import { linesSteps } from '../happenings/search.mjs';
import { groupedBefore, peopleSteps } from '../people.mjs';
import { knownOf, sureSteps } from '../known.mjs';
import { movingByClip } from '../seen-moving.mjs';
import { turn } from '../turns.mjs';
import { picturesByClip, visualSteps } from '../visual-search.mjs';
import { doubtedSteps, wordsByClip } from '../words-read.mjs';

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

// The pieces an answer about the whole film is made of, for this reader, the longest apart.
export function* piecesOf(store, project, reader = OWNER_READER) {
  copyIndexOf(store, project); yield; projectClipProfiles(store, project); yield; yield* visualSteps(store, project); picturesByClip(store, project); yield; yield* partedSteps(store, project); yield; const mine = projectClipProfiles(store, project, reader); yield; yield* timesSteps(store, project, mine, reader, true); yield;
  readHappenings(store, project, reader); yield; yield* doubtedSteps(store, project); wordsByClip(store, project, { owner: !!reader.owner }); yield; seenByClip(store, project, reader); yield; movingByClip(store, project); yield;
  yield* sureSteps(store, project, reader); yield; knownOf(store, project, reader); yield; clipNumbers(store, project); yield; songPaths(store); yield; yield* wordsReady(store, project, reader); yield; yield* linesSteps(store, project, reader); yield;
  // Who is who, and what the checks of a version read, is asked by the page alone.
  if (reader.owner) { yield* peopleSteps(store, project); yield; yield* checkRowsSteps(store, project); }
}

// What is known of a film as this chat may have it, there to be asked (door.mjs readerIn: how it reads).
export async function readyFor(store, project, { kind, reader, run }) {
  await lookedAtFirst(store, project); await filmReady(store, project, kind); await lookedOver(store, project, (s, p) => piecesOf(s, p, reader()), { key: kind, run }); await grouped(store, project);
}
// Who is who, where faces were read since: grouped here with others answered in between, and not by the answer that needs it. After a start it is
// known from what was put down, and nobody waits for it.
async function grouped(store, project) { try { if (groupedBefore(store, project)) await inSteps(peopleSteps(store, project)); } catch { /* said by whoever asks for it */ } }

export async function readInTurns(store, p, project) {
  // The list of the films is made of what is known of each.
  const films = p === `${HERE}films` ? store.db.prepare('SELECT id FROM projects').all().map((r) => r.id) : [project];
  try { for (const id of films) { await lookedAtFirst(store, id); await filmReady(store, id); await lookedOver(store, id, piecesOf); await grouped(store, id); } } catch { /* said by the route */ }
  const list = NEEDS[p.slice(HERE.length).split('/')[0]];
  if (!list || !project || !store.getProject(project)) return;
  for (const read of list) {
    const t = performance.now();
    // What cannot be read is said by the route.
    try { await read(store, project); } catch { return; }
    if (performance.now() - t > 5) await turn();
  }
}

// The same soon after a start, for all films, before anybody asks: the one something happened in last comes first.
export const lookAhead = (store, { signal, log }) => readyAhead(store, { signal, log, first: (project) => lookedAtFirst(store, project), then: (project, kind) => lookedOver(store, project, (s, p) => asKind(s, kind, (reader) => piecesOf(s, p, reader)), { key: kind, run: (fn) => asKind(store, kind, fn), later: true }) });
