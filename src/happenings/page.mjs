// The happenings of a film as the person's page asks for them, and what they put right there. In a module of its own, since what
// they put right and what plays in the film are read from the happenings themselves.
//
//   GET /api/board/story/happenings?project=<id>
//
// looked: how many of the total somebody described. That is one of four marks, and known has the counts of all of them (known.mjs).
import { OWNER_READER } from '../footage/common.mjs';
import { lineOf, lookedAt, readHappenings } from '../happenings.mjs';
import { knownOf } from '../known.mjs';
import { checkProjectId } from '../refusal.mjs';
import { inFilm } from './in-film.mjs';
import { changedBy, registerTheirs } from './theirs.mjs';
import { workingOn } from './working.mjs';

export function createHappenings({ store }) {
  registerTheirs(store);
  return {
    route(p, q) {
      if (p !== '/api/board/story/happenings') return undefined;
      const project = checkProjectId(q.get('project'), 'project'); store.needProject(project);
      // Who looks at one now is of this minute and in no kept read.
      const { happenings } = readHappenings(store, project);
      const list = inFilm(store, project, OWNER_READER, happenings).map((h) => { const working = workingOn(store, project, h.id); return working ? { ...h, working } : h; });
      const looked = list.filter(lookedAt).length;
      const looking = list.filter((h) => !lookedAt(h) && !!h.working).length;
      return { project, happenings: list, line: lineOf(happenings), looked, total: list.length, looking, known: knownOf(store, project) };
    },
    written: (events) => changedBy(store, events),
  };
}
