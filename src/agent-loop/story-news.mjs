// What the person did to the ways of telling the film (stories.mjs), for their agent to hear: a line for each thing, in the order they
// did it. What they took back before the agent heard of it was never there; what it did hear of is told as taken back.
import { happenings, idsNow, standsAs, stepTold, storyRows, byPerson, whoIn } from '../stories.mjs';
import { MOST_TITLE, listed } from './words.mjs';

const parse = (s) => { try { return JSON.parse(s); } catch { return null; } };

// [{ event, ref, text }] with text behind "the owner". knew(event): whether this agent heard of it before.
export function storyNews(store, project, { reader, quoted, after, upto, knew }) {
  const events = store.db.prepare("SELECT id, ref, payload FROM events WHERE project = ? AND kind = 'story_way' AND actor_type = 'owner' AND id > ? AND id <= ? ORDER BY id").all(project, after, upto);
  if (!events.length) return [];
  const known = new Map(happenings(store, project, reader).map((h) => [h.id, h]));
  const now = idsNow(store, project); const titleOf = (id) => { const h = known.get(now(id)); return h && h.held !== 'held' ? quoted(h.title || h.id, MOST_TITLE) : null; };
  const rows = new Map(storyRows(store, project, reader).map((r) => [r.id, r]));
  const who = whoIn(store, project, reader);
  const called = (r) => `${quoted(who(standsAs(r).name), MOST_TITLE)} (${r.id})`;
  const story = (r) => (!byPerson(r) ? called(r) : r.from_story ? `a story of their own, ${r.id}, made from ${rows.has(r.from_story) ? called(rows.get(r.from_story)) : r.from_story}` : `a story of their own, ${r.id}`);
  const short = (r) => `their story ${r.id}`;
  const out = [];
  const said = new Set();
  const chosen = store.db.prepare('SELECT event FROM story_choices WHERE project = ?').get(project)?.event;
  const add = (e, r, text) => out.push({ event: e.id, ref: e.ref, story: r?.id ?? null, text });
  for (const e of events) {
    const p = parse(e.payload) ?? {};
    const r = rows.get(e.ref);
    const name = r && (said.has(r.id) ? short(r) : story(r));
    if (p.action === 'begin' && r) add(e, r, `began ${name}: ${listed(p.moments.map((m) => titleOf(m.happening) ?? 'one they hold back'))}.`);
    else if (p.action === 'change' && r?.steps.some((s) => s.event === e.id)) add(e, r, `${stepTold(who(p.step), { story: name, titleOf, quoted })}.`);
    else if (p.action === 'undo' && p.step !== undefined && knew(p.step)) {
      const was = parse(store.db.prepare('SELECT payload FROM events WHERE id = ?').get(p.step)?.payload ?? 'null')?.step;
      if (was) add(e, r, `took back what you heard before: they ${stepTold(who(was), { story: name ?? `their story ${e.ref}`, titleOf, quoted })}.${r ? '' : ' Their story is gone with it.'}`);
    } else if (p.action === 'choose') {
      if (p.none) { if (!chosen && events.findLast((x) => parse(x.payload)?.action === 'choose') === e && events.every((x) => x === e || parse(x.payload)?.action !== 'choose')) add(e, r, `no longer chooses ${r ? called(r) : e.ref}: no story is chosen.`); continue; }
      if (r && e.id === chosen) add(e, r, `chose ${byPerson(r) ? story(r) : called(r)} as the story of the film. \`cut0 kit lay . --story\` in the film's folder lays a cut from it.`);
      continue;
    } else continue;
    if (r) said.add(r.id);
  }
  // Once, behind the last of them: where it stands whole, and how it is answered.
  const last = out.findLast((x) => x.story && byPerson(rows.get(x.story)) && rows.get(x.story).steps.length);
  if (last) last.text += ` As it stands now: cut0://stories/${project}/${last.story}. Think about what it does to the film and answer: propose stories [{on: "${last.story}", says: "..."}], or another one beside it with from: "${last.story}". Theirs stays theirs.`;
  return out;
}
