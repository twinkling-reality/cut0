// "This clip shows them: who is it, and where else are they?" One question, by a clip that somebody is
// known to be in, or by the person. Each other clip is said to be sure or only likely (people.mjs): a
// group of faces that took in somebody else does not read as one person. For each clip, whether the film
// plays it with them in it, so that what is not used yet is seen at once.
//
//   read("cut0://faces/<project>?clip=<clip>[&clip=<clip>][&at_s=<n>]")
//   read("cut0://faces/<project>?person=<person>")
//   GET /api/board/faces?project=<id>&clip=... or &person=...
import { Refusal, checkProjectId } from './refusal.mjs';
import { createProjectContext } from './timeline-expand.mjs';
import { seenIn } from './on-screen.mjs';
import { peopleOf } from './people.mjs';
import { lasting, whoIs } from './presence-words.mjs';
import { playedInFilm } from './presence.mjs';
import { versionShotsOf } from './version-shots.mjs';
import { NOBODY, WHO, notLooked, notLookedLine } from './not-looked.mjs';

const MOST_CLIPS_ASKED = 8;
const MOST_PEOPLE = 4;
const MOST_SURE = 60;
const MOST_LIKELY = 30;
// This far from the second asked about somebody still counts as seen there.
const NEAR_S = 0.6;

const round2 = (x) => Math.round(x * 100) / 100;
const many = (n, one) => `${n} ${one}${n === 1 ? '' : 's'}`;
const secondsIn = (spans) => round2(spans.reduce((n, [a, b]) => n + b - a, 0));

// The question as an address asks it.
export function askedOf(q) {
  const at = q.get('at_s');
  return { clips: q.getAll('clip').map((x) => x.trim()).filter(Boolean), at: at === null || at === '' ? null : Number(at), person: q.get('person') || null };
}

// clips: ids or file names. at: a second of the first of them, where several people are in it.
export function whereElse(store, project, { clips = [], at = null, person = null, reader }) {
  checkProjectId(project, 'project');
  store.needProject(project);
  if (!clips.length === !person) throw new Refusal({ field: 'clip', fix: 'ask by clip (its id or its file name) or by person, one of the two.' });
  if (clips.length > MOST_CLIPS_ASKED) throw new Refusal({ field: 'clip', fix: `name at most ${MOST_CLIPS_ASKED} clips the person is in.` });
  if (at !== null && (clips.length !== 1 || !Number.isFinite(at) || at < 0)) throw new Refusal({ field: 'at_s', fix: 'at_s is a second of the one clip named with clip.' });
  if (store.settingOf(project, 'vision.faces') !== true) {
    return { project, enabled: false, people: [], line: 'Nobody can be told apart: finding faces is off for this film. The owner turns it on in Settings, Find Faces.' };
  }
  const ctx = createProjectContext(store, project, reader);
  const plays = versionShotsOf(store);
  if (clips.length) plays.sync();
  const asked = [...new Set(clips.map((said) => {
    const id = store.inProject(project, said) ? said : plays.clipOf(project, said);
    const asset = id ? ctx.canonicalAsset(id) : null;
    if (!asset || (!reader.owner && ctx.mergedHoldOf(asset) === true)) throw new Refusal({ field: 'clip', fix: `no clip ${JSON.stringify(said)} in this film. Give its id or its file name.` }, 404);
    return asset;
  }))];

  const found = peopleOf(store, project);
  const names = found.named(reader);
  const open = (asset, spans) => spans.filter(([a, b]) => reader.owner || reader.shown({ asset, in_s: a, out_s: b }));
  const people = found.seenBy(reader).map((p) => ({ ...p, clips: p.clips.map((c) => ({ ...c, ranges: open(c.asset, c.ranges) })).filter((c) => c.ranges.length) })).filter((p) => p.clips.length);
  const within = (p, asset) => p.clips.find((c) => c.asset === asset);
  const seen = (c) => c.ranges.some(([a, b]) => at === null || (at >= a - NEAR_S && at <= b + NEAR_S));
  let who;
  if (person) {
    const word = person.trim().toLowerCase();
    const numbered = found.numbered(word)?.id;
    who = people.filter((p) => p.id === numbered || p.person_key === word || names.get(p.id)?.name.trim().toLowerCase() === word);
    if (!who.length) throw new Refusal({ field: 'person', fix: `nobody ${JSON.stringify(person)} is known in this film. cut0://presence/${project} lists who is.` }, 404);
  } else {
    // Those in every clip asked about, or where none is, those in any.
    const any = people.filter((p) => asked.some((a) => within(p, a) && seen(within(p, a))));
    const all = any.filter((p) => asked.every((a) => within(p, a)));
    const there = (p) => asked.reduce((n, a) => n + (within(p, a)?.seconds ?? 0), 0);
    who = (all.length ? all : any).sort((a, b) => there(b) - there(a));
  }

  const inFilm = playedInFilm(store, project, reader);
  const entry = (c, more = {}) => ({ clip: c.asset, seconds: secondsIn(c.ranges), ranges: c.ranges, in_film: (inFilm.get(c.asset) ?? []).some((x) => seenIn(c.ranges, x).length > 0), ...more });
  // What the film does not play yet comes first, then the longest.
  const inOrder = (list) => list.sort((a, b) => Number(a.in_film) - Number(b.in_film) || b.seconds - a.seconds || a.clip.localeCompare(b.clip));
  const out = who.slice(0, MOST_PEOPLE).map((p) => {
    const { likely, maybe } = found.beside(p, asked);
    const also = new Set(maybe.map((q) => q.id));
    const rest = p.clips.filter((c) => !asked.includes(c.asset));
    const sure = inOrder(rest.filter((c) => !likely.has(c.asset)).map((c) => entry(c)));
    const perhaps = inOrder([
      ...rest.filter((c) => likely.has(c.asset)).map((c) => entry(c)),
      ...people.filter((q) => also.has(q.id)).flatMap((q) => q.clips.filter((c) => !asked.includes(c.asset)).map((c) => entry(c, { counted_as: q.id }))),
    ]);
    const name = names.get(p.id)?.name ?? null;
    const unused = (list) => list.filter((c) => !c.in_film).length;
    const notIn = (list) => {
      const n = unused(list);
      if (list.length === 1) return n ? 'not in the film' : 'in the film';
      return n === list.length ? 'none in the film' : n ? `${n} of them not in the film` : 'all in the film';
    };
    const other = asked.length ? 'other clip' : 'clip';
    const where = [
      sure.length ? `surely in ${many(sure.length, other)} (${notIn(sure)})` : perhaps.length ? `surely in no ${other}` : `in no ${other}`,
      ...(perhaps.length ? [`only likely in ${many(perhaps.length, sure.length ? 'more clip' : 'clip')} (${notIn(perhaps)}), to be looked at first`] : []),
    ];
    return {
      person: p.id, ...(name ? { name } : {}),
      ...(asked.length ? { here: asked.filter((a) => within(p, a)).map((a) => ({ clip: a, ranges: within(p, a).ranges })) } : {}),
      line: `${whoIs({ id: p.id, name, label: p.id })}: ${where.join('; ')}.`,
      sure: sure.slice(0, MOST_SURE), likely: perhaps.slice(0, MOST_LIKELY),
      ...(sure.length > MOST_SURE || perhaps.length > MOST_LIKELY ? { left_out: { sure: Math.max(0, sure.length - MOST_SURE), likely: Math.max(0, perhaps.length - MOST_LIKELY), line: `The longest are given, those the film does not play first. Every one: cut0://footage/${project}?person=${p.id}&view=clips` } } : {}),
    };
  });
  const faces = many(who.length, 'person').replace('persons', 'people');
  // Somebody may be in a clip that could not be looked at: of the clips asked about where nobody was found there, else of all.
  const lost = notLookedLine(notLooked(store, project, WHO), { what: NOBODY, ids: out.length ? null : new Set(asked) });
  return {
    project, enabled: true, ...(asked.length ? { asked_by: { clips: asked, ...(at === null ? {} : { at_s: at }) } } : {}),
    people: out,
    line: [!out.length ? `No face was found ${at === null ? `in ${asked.length === 1 ? 'that clip' : 'those clips'}` : `at ${lasting(at)} of that clip`}: cut0 cannot say who is there.`
      : out.length === 1 ? out[0].line
        : `${faces} ${asked.length === 1 ? 'are in that clip' : 'are in those clips'}${at === null && asked.length === 1 ? ': add at_s=<second>, or a second clip of the one you mean' : ''}. ${out.map((p) => p.line).join(' ')}`, lost].filter(Boolean).join(' '),
  };
}

// The owner's read. It stands before the one of faces.mjs, which answers the same address without a clip or a person.
export function createWhereElseViews({ store }) {
  return {
    route(p, q) {
      if (p !== '/api/board/faces' || !(q.has('clip') || q.has('person'))) return undefined;
      for (const k of q.keys()) if (!['project', 'clip', 'at_s', 'person'].includes(k)) throw new Refusal({ field: k, fix: 'faces asked by clip or person takes clip, at_s and person alone.' });
      return whereElse(store, q.get('project'), { ...askedOf(q), reader: { owner: true, seen: () => true, shown: () => true } });
    },
  };
}
