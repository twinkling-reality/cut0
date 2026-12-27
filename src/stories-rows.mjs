// The stories of a film as they stand, for whoever reads or writes them (stories.mjs, stories-theirs.mjs): what the log keeps of each
// (stories-store.mjs), by what the happenings in it are now, and what it is after its steps, as this reader may know it.
import { OWNER_READER } from './footage/common.mjs';
import { groupsOf, happeningNow, readHappenings } from './happenings.mjs';
import { eventClass } from './private-source.mjs';

const parse = (s) => { try { return JSON.parse(s); } catch { return null; } };

// What was filmed in one go (happenings.mjs), as this reader may know it. A test gives its own.
let given = null;
export const happeningsFrom = (read) => { given = read; };
export const happenings = (store, project, reader = OWNER_READER) => (given ? given(store, project, reader) : readHappenings(store, project, reader).happenings);

// The happening an id means now: the log keeps the one a story was made with, and it may have been joined into another since, by the
// person or by a clip that came between the two (happenings.mjs).
export function idsNow(store, project) {
  const had = new Map(); let world = null;
  return (id) => {
    if (typeof id !== 'string') return id;
    if (!had.has(id)) { world ??= groupsOf(store, project); had.set(id, world.groups.some((g) => g.id === id) ? id : happeningNow(store, project, id, world)?.id ?? id); }
    return had.get(id);
  };
}
const OF_IDS = ['happening', 'for', 'sets_up', 'answers'];
const withIds = (x, now) => ({ ...x, ...Object.fromEntries(OF_IDS.filter((k) => x[k]).map((k) => [k, now(x[k])])), ...(x.instead ? { instead: x.instead.map(now) } : {}) });

export function rowsOf(store, project) {
  const now = idsNow(store, project);
  return store.db.prepare("SELECT * FROM story_ways WHERE project = ? AND status = 'standing' ORDER BY event").all(project).map((r) => ({
    ...r, moments: (parse(r.moments) ?? []).map((m) => withIds(m, now)), against: (parse(r.against) ?? []).map((a) => ({ ...a, happenings: [...new Set((a.happenings ?? []).map(now))] })),
    steps: (parse(r.steps) ?? []).map((s) => withIds(s, now)), answers: parse(r.answers) ?? [],
  }));
}
export const byPerson = (r) => r.actor_type === 'owner' || r.author === 'relayed';
const visible = (store, project, r, reader) => !!reader?.owner || eventClass(store.db, r.event, r.class) !== 'P' || !!reader?.seen?.(project, 'P');
// The stories this reader may know of, and the one that is chosen where it is one of those. A story an agent wrote with words they
// keep private in it is as private as they are (private-source.mjs), and so is what they made of it.
// The words of one step can be private in a story that is not: that step is left out, and as it only says something, no place moves by it.
export const storyRows = (store, project, reader) => rowsOf(store, project).filter((r) => visible(store, project, r, reader))
  .map((r) => ({ ...r, steps: r.steps.filter((s) => !['set', 'name'].includes(s.do) || mayHear(project, s, reader)) }));
export const chosenOf = (store, project, reader, rows = storyRows(store, project, reader)) => { const c = choiceOf(store, project); return c && rows.some((r) => r.id === c.story) ? c : null; };
export const choiceOf = (store, project) => store.db.prepare('SELECT * FROM story_choices WHERE project = ?').get(project) ?? null;
export const mayHear = (project, s, reader) => !!reader?.owner || (s.class ?? 'D') !== 'P' || !!reader?.seen?.(project, 'P');

export const OF_PLACE = ['job', 'feel', 'why', 'technique', 'sets_up', 'answers'];
// The story after its steps: { name, does, costs, moments }. A place holds, beside what an agent wrote, `mine` where the person put its
// happening there, and `was`, its place (from 0) in the story it was made from. In a step `at` and `place` are counted from 0: place is where the happening stood before it.
export function standsAs(row) {
  let { name, does, costs } = row; let told = false;
  let moments = row.moments.map((m, was) => ({ ...m, was }));
  for (const step of row.steps) {
    // What an agent said that its story leaves out was said of what was in it then. Theirs of it stays.
    if (['put', 'out', 'swap'].includes(step.do) && !told) costs = '';
    // Said of a happening: where another press took the places out from under it, it is at that one, and never at what stands there now.
    const s = !step.happening || step.do === 'put' || moments[step.place]?.happening === step.happening ? step : { ...step, place: moments.findIndex((x) => x.happening === step.happening) };
    const m = moments[s.place];
    if (s.do === 'put') moments.splice(s.at, 0, { happening: s.happening, mine: true });
    else if (s.do === 'name') name = s.text;
    else if (s.do === 'set' && s.place === undefined) { if (s.does !== undefined) ({ does } = s); if (s.costs !== undefined) { ({ costs } = s); told = true; } }
    else if (!m) continue;
    else if (s.do === 'out') moments.splice(s.place, 1);
    else if (s.do === 'move') { moments.splice(s.place, 1); moments.splice(s.at, 0, m); }
    else if (s.do === 'take') moments[s.place] = { ...m, take: s.take };
    else if (s.do === 'set') moments[s.place] = { ...m, ...Object.fromEntries(OF_PLACE.filter((k) => s[k] !== undefined).map((k) => [k, s[k]])) };
    else if (s.do === 'swap') {
      // The place keeps what it is for. Why the other one stood there was said of the other one.
      const { why: _w, take: _t, backwards: _b, ...kept } = m;
      moments = moments.map((x) => ({ ...x, ...(x.sets_up === s.happening ? { sets_up: s.for } : {}), ...(x.answers === s.happening ? { answers: s.for } : {}) }));
      moments[s.place] = { ...kept, happening: s.for, mine: true, instead: [s.happening, ...(m.instead ?? []).filter((x) => x !== s.for)].slice(0, 6) };
    }
  }
  return { name, does, costs, moments };
}
