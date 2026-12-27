// The story of the cut there is, in the form of every other story (stories.mjs), beside those an agent offers: which happenings the
// newest cut plays, one after another, part by part, and so what it leaves out. Nobody wrote it.
//
// What is measured is said as measured: the order, the seconds, what is left out. What a place is for, and how well things go there,
// is an agent's judgement: of a cut that was laid from a story its lists say it (kit/lay-story.mjs), else it is taken from a story that
// has the same happening; and it says from which (judged_by).
import fs from 'node:fs';
import { toldIn } from './kit/lay-story.mjs';
import { happenings, idsNow, standsAs, storyRows, byPerson, chosenOf, sameOrder, OWNER_READER } from './stories.mjs';

const idOf = (name) => `cut-${String(name).replace(/[^\w.-]+/g, '-').slice(0, 80)}`;
const NAMED = 3; // so many of what is left out are named
const ITS_ORDER = 0.8; // a cut that keeps so much of the order of the story chosen before it is that story, also where its lists do not say so

export function createCutStory({ store, filmCut }) {
  // The happenings a cut plays: [{ happening, part, shots, at_s, take, why }], once for each stretch of the film it is in. Two that
  // are cut into each other in one part stand once each, where each begins.
  function played(project, film, from, homeOf) {
    const out = [];
    const made = filmCut.madeIn(project); const now = idsNow(store, project);
    for (const part of filmCut.partsOf(from, project, film)) {
      const here = new Map();
      const list = made.playing(part);
      const told = (() => { try { return part.list ? toldIn(fs.readFileSync(part.list, 'utf8')) : null; } catch { return null; } })();
      part.shots.forEach((s, k) => {
        const h = homeOf.get(s.asset);
        if (!h) return;
        const last = out.at(-1);
        const x = here.get(h) ?? (last?.happening === h ? last : null) ?? { happening: h, part: part.name, shots: 0, at_s: s.in_s, take: null, why: filmCut.whyAt(project, list, k), told: told && now(told.happening) === h ? { ...told, ...(told.sets_up ? { sets_up: now(told.sets_up) } : {}), ...(told.answers ? { answers: now(told.answers) } : {}) } : null };
        if (!here.has(h)) { here.set(h, x); if (x !== last) out.push(x); }
        x.shots++;
        if (!x.take || s.out - s.in > x.take.out_s - x.take.in_s) x.take = { asset: s.asset, in_s: s.in, out_s: s.out };
      });
    }
    return out;
  }
  // Whose judgement it is: of a story of the person's, the agent's whose story it was made from.
  const judgeOf = (r) => (byPerson(r) ? store.db.prepare('SELECT author FROM story_ways WHERE project = ? AND id = ?').get(r.project, r.from_story)?.author ?? null : r.author);
  // What the stories an agent wrote say of each happening, the chosen one first: { job, feel, why, technique, ... , judged_by }.
  function judged(project, reader) {
    const out = new Map();
    const all = storyRows(store, project, reader);
    const chosen = chosenOf(store, project, reader, all)?.story;
    const rows = all.sort((a, b) => (b.id === chosen) - (a.id === chosen) || b.event - a.event);
    for (const r of rows) {
      for (const m of standsAs(r).moments) {
        if (m.feel === undefined || out.has(m.happening)) continue;
        out.set(m.happening, { feel: m.feel, ...(r.id === chosen && m.job ? { job: m.job } : {}), judged_by: { story: r.id, name: r.name, by: judgeOf(r) } });
      }
    }
    return { of: out, wanted: rows.flatMap((r) => r.moments.map((m) => m.happening)) };
  }

  // The story of the newest cut, or of the one with this id; null where the film was never sent as a cut, or nothing of it is known.
  return function cutStory(project, { id = null, reader = OWNER_READER } = {}) {
    const all = happenings(store, project, reader);
    if (!all.length) return null;
    const from = filmCut.reader(project);
    const film = from.films.find((f) => (id ? idOf(f.name) === id : f.name === from.current));
    if (!film) return null;
    const homeOf = new Map(all.flatMap((h) => (h.clips ?? []).map((c) => [c.asset, h.id])));
    const { of, wanted } = judged(project, reader);
    // A story this reader may not know of is not named: what its lists say was written in the folder it works in.
    const stories = new Map(storyRows(store, project, reader).map((r) => [r.id, r]));
    const laidFrom = new Map();
    const moments = played(project, film, from, homeOf).map(({ why, told, ...m }) => {
      const s = told && stories.get(told.story);
      if (!s) return { ...m, ...(reader.owner && why ? { why } : {}), ...(of.get(m.happening) ?? {}) };
      laidFrom.set(s.id, (laidFrom.get(s.id) ?? 0) + 1);
      return { ...m, ...(told.why ? { why: told.why } : {}), ...(told.job ? { job: told.job } : {}), ...(told.feel === null ? {} : { feel: told.feel }), ...(told.sets_up ? { sets_up: told.sets_up } : told.answers ? { answers: told.answers } : {}), judged_by: { story: s.id, name: standsAs(s).name, by: judgeOf(s) } };
    });
    if (!moments.length) return null;
    const chosen = chosenOf(store, project, reader);
    const theirs = chosen && Date.parse(chosen.time) <= Date.parse(film.date) ? standsAs(stories.get(chosen.story)).moments.map((m) => m.happening) : [];
    const laid_from = [...laidFrom].sort((a, b) => b[1] - a[1])[0]?.[0] ?? (theirs.length > 2 && sameOrder(theirs, moments.map((m) => m.happening)) >= ITS_ORDER ? chosen.story : undefined);
    const inIt = new Set(moments.map((m) => m.happening));
    const out = all.filter((h) => !inIt.has(h.id) && h.held !== 'held');
    const asked = (h) => wanted.filter((x) => x === h.id).length;
    const named = out.filter((h) => h.title).sort((a, b) => asked(b) - asked(a)).slice(0, NAMED).map((h) => h.title);
    return {
      id: idOf(film.name), name: film.name, does: null, by: { kind: 'cut', name: film.name, time: film.date ?? null },
      costs: out.length ? `It leaves out ${out.length} of ${all.length} happenings${named.length ? `, among them ${named.join(', ')}` : ''}.` : 'It leaves nothing out.',
      ...(laid_from ? { laid_from } : {}), moments,
    };
  };
}
