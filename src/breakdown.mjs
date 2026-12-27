// What Footage shows of who, what and where is seen: how much of each is in the
// film and in the footage it does not use, a page of one list at a time, each with the picture the
// screen shows for it. Everything in it is what the presence, media, places and people-moments reads
// say; they say it of every clip and every version, which a screen of one list must not wait for.
//
//   GET /api/board/breakdown?project=<id>                          the film's length, its parts, the
//                                                                  names given, each list's count
//   GET /api/board/breakdown?project=<id>&list=<list>[&offset][&limit]   a page of one list, most time
//                                                                  first: film:people, film:objects,
//                                                                  film:places, film:passing (who is only
//                                                                  seen in passing, apart from the people),
//                                                                  the same four of unused
//   GET /api/board/breakdown?project=<id>&list=<list>&clips=<id>  the clips one of a list is seen in, those
//                                                                  the list counts: a person's likely ones only
//                                                                  when there are no sure ones
//   GET /api/board/breakdown?project=<id>&person=<asset>@<s>@<box> the moments of the person whose
//                                                                  picture that is, best first
import { Refusal, checkProjectId } from './refusal.mjs';
import { presenceOfProject } from './presence.mjs';
import { projectPlaces } from './places-infer.mjs';
import { facesOfProject } from './faces.mjs';
import { clipsToRead, peopleOf, toRead } from './people.mjs';
import { peoplePerMoment } from './people-moments.mjs';
import { spaced as plain, whoIs } from './board/label-words.js';

const KINDS = ['people', 'objects', 'places'];
const SIDES = ['film', 'unused'];
const PASSING = 'passing';
const LISTS = SIDES.flatMap((s) => [...KINDS, PASSING].map((k) => `${s}:${k}`));
const PAGE = 500;
const LONGEST = 24;
const round3 = (t) => Math.round(Math.max(0, Number(t) || 0) * 1000) / 1000;
const word = (s) => plain(s).toLowerCase();

// Seconds as the presence read gives them for a still: a number, or a decimal string ("3.02").
const num = (t) => (typeof t === 'string' && /^\d+(\.\d+)?s?$/.test(t.trim()) ? Number(t.trim().replace(/s$/, '')) : t);
const stillOf = (o) => (o?.sample_still?.of?.asset ? [o.sample_still.of.asset, num(o.sample_still.of.in), num(o.sample_still.of.out)] : null);
// Which person a face's sample still shows, whichever read names it.
const sampleKey = (o) => (o?.sample_still?.of?.asset ? `${o.sample_still.of.asset}@${parseFloat(o.sample_still.of.in)}@${(o.sample_box ?? []).join(',')}` : null);
const shapeOf = (c) => (c ? [c.width ?? 0, c.height ?? 0, c.duration ?? null] : null);

// ---------- places ----------

const placeWord = (s) => plain(String(s ?? '').replace(/^geo:/, ''));
const tenth = (cell) => {
  const [la, lo] = String(cell ?? '').replace(/^geo:/, '').split(',').map((x) => (x.trim() ? Number(x) : NaN));
  return Number.isFinite(la) && Number.isFinite(lo) ? `${la.toFixed(1)},${lo.toFixed(1)}` : null;
};
// A place of the places read is one of the presence read's when it has the same name or the same GPS
// cell; the presence read counts a cell to a tenth of a degree, the places read to a hundredth.
const samePlace = (g, o) => word(o.label) === g.name.toLowerCase() || o.id === g.raw || (!!o.cell && o.cell === g.cell);

// The places read's places, each with its clips in its order.
function placesIn(places) {
  const by = new Map();
  for (const e of places ?? []) {
    if (!e?.asset || !placeWord(e.place)) continue;
    const cell = tenth(e.cell ?? (String(e.place).startsWith('geo:') ? e.place : null));
    const k = `${e.place}\u0000${cell ?? ''}`;
    if (!by.has(k)) by.set(k, { name: placeWord(e.place), raw: e.place, cell, clips: [] });
    by.get(k).clips.push(e);
  }
  return [...by.values()];
}

// A place cut0 knows by its coordinates alone has no name yet, as a person nobody named.
const COORDINATES = /^(geo:)?\s*-?\d+(\.\d+)?\s*,\s*-?\d+(\.\d+)?$/;
const wordFor = (o) => (COORDINATES.test(String(o.label ?? o.id ?? '')) ? null : o.label);

// ---------- the lists ----------

// Everything the lists need, worked out once for one state of the film: the presence read, the clips
// (id, width, height, duration, film, seen), the places read's entries, and `people`, the clips of a person by
// their id, each { asset, likely }.
export function breakdownOf({ presence: p, clips, places, people = () => [] }) {
  const byId = new Map(clips.map((c) => [c.id, c]));
  const seen = new Map();
  for (const c of clips) {
    for (const s of c.seen ?? []) {
      const k = word(s.label);
      const ranges = (s.ranges ?? []).filter(([x, y]) => y > x);
      if (!k || !ranges.length) continue;
      if (!seen.has(k)) seen.set(k, []);
      seen.get(k).push({ clip: c, ranges });
    }
  }
  // The moment a thing or a place is seen, for its picture. In the film: the longest stretch of it
  // inside what the film plays. Not in the film: the longest stretch in a clip the film leaves out.
  // Else the longest stretch there is.
  const momentOf = (side, label) => {
    let best = null;
    for (const { clip, ranges } of seen.get(word(label)) ?? []) {
      const used = clip.film?.ranges ?? [];
      for (const [x, y] of ranges) {
        const own = side === 'film' ? used.map(([u, v]) => [Math.max(x, u), Math.min(y, v)]).filter(([u, v]) => v > u) : used.length ? [] : [[x, y]];
        for (const [u, v] of own.length ? own : [[x, y]]) {
          const m = { clip, t: (u + v) / 2, own: own.length > 0, len: v - u };
          if (!best || (m.own && !best.own) || (m.own === best.own && m.len > best.len)) best = m;
        }
      }
    }
    return best;
  };
  const groups = placesIn(places);
  const placed = new Map();
  const clipsAt = (o) => {
    if (!placed.has(o.id)) placed.set(o.id, groups.filter((g) => samePlace(g, o)).flatMap((g) => g.clips));
    return placed.get(o.id);
  };
  // The places only the places read names, none of whose clips the film uses: each with its clips and
  // their length together, as the presence read gives a place's time in the footage not used.
  const added = () => {
    const known = [...(p.film?.places ?? []), ...(p.unused?.places ?? [])];
    const by = new Map();
    for (const g of groups) {
      if (known.some((o) => samePlace(g, o))) continue;
      const k = g.name.toLowerCase();
      if (!by.has(k)) by.set(k, { id: `place:${k}`, label: g.name, clips: [] });
      by.get(k).clips.push(...g.clips);
    }
    return [...by.values()].filter((x) => !x.clips.some((e) => byId.get(e.asset)?.film)).map((x) => {
      placed.set(x.id, x.clips);
      return { id: x.id, label: x.label, assets: x.clips.length, share: 0, seconds: x.clips.reduce((sum, e) => sum + (Number(byId.get(e.asset)?.duration) || 0), 0) };
    });
  };
  // Who and what is said in what the film plays, by id and by word.
  const spoken = new Map((p.film?.spoken ?? []).flatMap((x) => [[x.id, x.times], [word(x.label), x.times]]));
  const saidOf = (kind, o) => spoken.get(o.id) ?? (kind === 'people' ? null : spoken.get(word(o.label))) ?? null;
  const asks = new Set(p.who_is ?? []);
  const most = (x, y) => (Number(y.seconds) || 0) - (Number(x.seconds) || 0);
  const sides = {};
  for (const side of SIDES) for (const kind of KINDS) sides[`${side}:${kind}`] = (p[side]?.[kind] ?? []).concat(side === 'unused' && kind === 'places' ? added() : []).sort(most);
  for (const side of SIDES) {
    const all = sides[`${side}:people`];
    sides[`${side}:people`] = all.filter((o) => !o.passing);
    sides[`${side}:${PASSING}`] = all.filter((o) => o.passing);
  }

  // The names the owner gave, by person: one given in one place shows in every place.
  const called = new Map();
  for (const x of p.named_people ?? []) if (x?.person && x.name) called.set(x.person, x.name);
  for (const side of [p.film, p.unused, ...(p.parts ?? [])]) for (const o of side?.people ?? []) if (o.named && o.name) called.set(o.id, o.name);

  const parts = (p.parts ?? []).slice().sort((x, y) => (Number(x.film_in_s) || 0) - (Number(y.film_in_s) || 0));
  const inParts = new Map(KINDS.map((kind) => [kind, new Map()]));
  for (const [i, pt] of parts.entries()) {
    for (const kind of KINDS) {
      const by = inParts.get(kind);
      for (const o of pt[kind] ?? []) { if (!by.has(o.id)) by.set(o.id, []); by.get(o.id).push([i, o.seconds]); }
    }
  }
  // The same one on the other side: the same id, else, for a thing or a place, the same word.
  const others = new Map();
  for (const side of SIDES) {
    for (const kind of KINDS) {
      const ids = new Map();
      const words = new Map();
      for (const o of p[side]?.[kind] ?? []) { if (!ids.has(o.id)) ids.set(o.id, o); if (!words.has(word(o.label))) words.set(word(o.label), o); }
      others.set(`${side}:${kind}`, (o) => ids.get(o.id) ?? (kind === 'people' ? null : words.get(word(o.label))) ?? null);
    }
  }
  // Where one's picture comes from: the clip, its shape, and the still of a person's face with the
  // face in it, or the moment of a thing or a place.
  const pictureOf = (side, kind, o) => {
    if (kind === 'people') {
      const still = stillOf(o);
      return still ? { still, shape: shapeOf(byId.get(still[0])), ...(o.sample_box ? { box: o.sample_box } : {}) } : {};
    }
    const m = momentOf(side, o.label);
    // A place no clip's own list shows: the first of its clips, near its start.
    const first = m || kind !== 'places' ? null : clipsAt(o).map((e) => byId.get(e.asset)).find(Boolean);
    const at = m ? { clip: m.clip, t: m.t } : first ? { clip: first, t: Math.min(1, (Number(first.duration) || 0) / 2) } : null;
    return at ? { at: [at.clip.id, round3(at.t)], shape: shapeOf(at.clip) } : {};
  };
  function itemOf(side, kind, o) {
    const inFilm = side === 'film' ? o : others.get(`film:${kind}`)(o);
    const notUsed = side === 'unused' ? o : others.get(`unused:${kind}`)(o);
    const here = kind === 'places' ? clipsAt(o) : [];
    const gps = here.filter((e) => e.has_gps).length;
    const near = here.filter((e) => e.inferred).length;
    return {
      id: o.id, ...(kind === 'people' ? { name: called.get(o.id) ?? null, ...(o.letter ? { letter: o.letter } : {}), ...(o.is_me ? { is_me: true } : {}) } : { label: wordFor(o) }), seconds: o.seconds, clips: here.length || ((inFilm ?? notUsed).assets ?? 0), ...((inFilm ?? notUsed).only_likely_assets ? { likely_clips: (inFilm ?? notUsed).only_likely_assets } : {}),
      ...(inFilm ? { film: { seconds: inFilm.seconds, share: inFilm.share, parts: inParts.get(kind).get(inFilm.id) ?? [] } } : {}),
      ...(notUsed ? { unused: notUsed.seconds } : {}),
      ...(here.length ? { placed: [here.length, gps, near] } : {}),
      ...(inFilm && saidOf(kind, o) ? { said: saidOf(kind, o) } : {}),
      // Of a person: the face they are shown by, and whether to ask who they are.
      ...(kind === 'people' && o.face ? { face: o.face } : {}), ...(kind === 'people' && asks.has(o.id) ? { who_is: true } : {}),
      ...pictureOf(side, kind, o),
    };
  }
  // How many things and how many places there are, one on both sides counted once.
  const bothSides = () => Object.fromEntries(['objects', 'places'].map((kind) => [kind, sides[`film:${kind}`].length + sides[`unused:${kind}`].filter((o) => !others.get(`film:${kind}`)(o)).length]));
  // The people of both sides, one on both counted once.
  const everyone = () => [...new Map([p.film, p.unused].flatMap((side) => side?.people ?? []).map((o) => [o.id, o])).values()];
  const kept = new Map();
  const once = (k, f) => { if (!kept.has(k)) kept.set(k, f()); return kept.get(k); };
  return {
    // left: how many clips are still to be read for who is in them, now.
    summary: (left = p.clips_to_read ?? 0) => ({ ...(left ? { to_read: toRead(left) } : {}), ...once('summary', () => {
      const all = everyone();
      return {
        vision_faces_enabled: p.vision_faces_enabled, duration_s: p.film ? p.film.duration_s : null,
        parts: parts.map((pt) => ({ id: pt.id, name: pt.name })),
        // Whether anything is there at all, before the places only the places read names.
        any: SIDES.some((side) => KINDS.some((k) => (p[side]?.[k] ?? []).length)),
        counts: { ...Object.fromEntries(Object.entries(sides).map(([k, v]) => [k, v.length])), ...bothSides(), people: all.filter((x) => !x.passing).length, [PASSING]: all.filter((x) => x.passing).length },
        named: all.filter((x) => !x.passing && called.has(x.id)).length,
        ...(p.names_open?.length ? { names_open: p.names_open } : {}),
      };
    }) }),
    list: (name, offset, limit) => {
      const all = sides[name];
      const [side, part] = name.split(':');
      const kind = part === PASSING ? 'people' : part;
      const pictured = once(`pictured ${name}`, () => all.some((o) => Object.keys(pictureOf(side, kind, o)).length > 0));
      // The longest names of a list longer than one page: how high a page's rows stand goes by them.
      const names = all.length > limit ? once(`names ${name}`, () => [...new Set(all.map((o) => (kind === 'people' ? whoIs({ id: o.id, name: called.get(o.id) }) : wordFor(o) && (plain(o.label) || o.id))).filter(Boolean))].sort((a, b) => b.length - a.length).slice(0, LONGEST)) : undefined;
      return { total: all.length, pictured, ...(names ? { names } : {}), items: all.slice(offset, offset + limit).map((o) => itemOf(side, kind, o)) };
    },
    clip: (id) => byId.get(id) ?? null,
    // The clips one of a list is seen in: a place's those the places read puts there, when it has any.
    clips: (name, id) => {
      const part = name.split(':')[1];
      if (part === 'people' || part === PASSING) {
        const all = people(id);
        const sure = all.filter((c) => !c.likely);
        return (sure.length ? sure : all).map((c) => c.asset);
      }
      const o = sides[name]?.find((x) => x.id === id);
      if (!o) return [];
      const here = part === 'places' ? clipsAt(o).map((e) => e.asset) : [];
      return here.length ? here : (seen.get(word(o.label)) ?? []).map((x) => x.clip.id);
    },
  };
}

// The moments of the person whose picture `sample` is (a still and the face's box in it, as the lists
// give them: asset@in@box), best first (score_5, then as the read orders them), each with its clip's
// shape; how many show them alone and how many have them speaking. Alone: the read's own word for the
// owner; for anyone else the same rule, the only one in frame. Nothing when no face is that one.
export function momentsOf(faces, sample, momentsRead, clip = () => null) {
  const key = (faces?.clusters ?? []).find((c) => c?.person_key && sampleKey(c) === sample)?.person_key;
  if (!key) return { moments: null };
  const r = momentsRead(key);
  const list = (r?.moments ?? []).filter((m) => m?.asset && m.in_frame?.includes(key) && Number.isFinite(Number(m.peak_s))).sort((x, y) => (Number(y.score_5) || 0) - (Number(x.score_5) || 0));
  const alone = (m) => (key === r.me_person_key ? m.me_alone === true : m.in_frame.length === 1 && (Number(m.max_people) || 0) <= 1);
  return {
    moments: list.map((m) => [m.asset, Number(m.peak_s), ...(shapeOf(clip(m.asset)) ?? [0, 0, null])]),
    alone: list.filter(alone).length, speaking: list.filter((m) => m.speaking?.includes(key)).length,
  };
}

const whole = (q, name, least, most, none) => {
  const v = q.get(name);
  if (v === null) return none;
  if (!/^\d{1,7}$/.test(v) || Number(v) < least || Number(v) > most) throw new Refusal({ field: name, fix: `${name} is a whole number from ${least} to ${most}.` });
  return Number(v);
};

// clips(project): the project's clips as the media read has them (owner-views.mjs), the same list for
// as long as nothing in it changes.
export function createBreakdownViews({ store, clips }) {
  // One film's lists, kept until anything is written.
  const kept = new Map();
  // The places read adds to the lists; without it they stand as they are.
  function placesOf(project) {
    try { return projectPlaces(store, project, { limit: Infinity }).places; } catch { return []; }
  }
  function at(project) {
    const head = store.head().hash;
    const list = clips(project);
    const was = kept.get(project);
    if (was?.head === head && was.list === list) return was.of;
    const of = breakdownOf({ presence: presenceOfProject(store, project, { versions: false }), clips: list, places: placesOf(project), people: (id) => peopleOf(store, project).seenBy({ owner: true }).find((x) => x.id === id)?.clips ?? [] });
    if (kept.size >= 4) kept.delete(kept.keys().next().value);
    kept.set(project, { head, list, of });
    return of;
  }
  return {
    route(p, q) {
      if (p !== '/api/board/breakdown') return undefined;
      for (const k of q.keys()) if (!['project', 'list', 'offset', 'limit', 'person', 'clips'].includes(k)) throw new Refusal({ field: k, fix: `unknown query parameter ${JSON.stringify(k)} on breakdown.` });
      const project = q.get('project');
      checkProjectId(project, 'project');
      store.needProject(project);
      if (q.has('person')) {
        return { project, ...momentsOf(facesOfProject(store, project), q.get('person'), (key) => peoplePerMoment(store, project, { person: key, limit: 1000 }), at(project).clip) };
      }
      const list = q.get('list');
      if (list === null) return { project, ...at(project).summary(clipsToRead(store, project)) };
      if (!LISTS.includes(list)) throw new Refusal({ field: 'list', fix: `list is one of ${LISTS.join(', ')}.` });
      if (q.has('clips')) return { project, list, clips: at(project).clips(list, q.get('clips')) };
      return { project, list, ...at(project).list(list, whole(q, 'offset', 0, 1e6, 0), whole(q, 'limit', 1, PAGE, PAGE)) };
    },
  };
}
