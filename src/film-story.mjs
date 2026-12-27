// The story of a cut, for what stands beside the film while it plays (src/board/cut.js): what the film is about, what
// each part does in it, why each shot is there, and the techniques the cut uses, each with the moments that show it.
//
//   GET /api/board/film-cut/story?project=<id>[&name=<cut>]
//
// Every word was said by somebody or measured, and what nobody said is null. A cut has no reasons of its own: they are
// those of the version of a part an agent made that plays the same shots (film-cut.mjs), and so are the techniques cut0
// found in it (played.mjs). The two may still join or sound otherwise, so a technique is taken only from a version that,
// around that shot, shows it as the cut's own list says, and what is said of its sound only where that list has it so;
// a part that no version plays has neither.
import fs from 'node:fs';
import { Refusal, checkProjectId } from './refusal.mjs';
import { cameraMoves } from './footage/camera-moves.mjs';
import { resolveFilmPremise } from './explain.mjs';
import { shapeSoon } from './film-shape-read.mjs';
import { toldIn } from './kit/lay-story.mjs';
import { kept, keptTurn } from './newest.mjs';
import { playedShots, rankOf, techniquesWith } from './played.mjs';
import { RULES } from './techniques.mjs';
import { plannedStory } from './story-plan.mjs';
import { OWNER } from './store.mjs';
import { sceneClaims } from './story.mjs';
import { staticConceptsMap } from './technique-names.mjs';
import { saidOfPart } from './unsaid.mjs';
import { adjustedOf } from './work-folders/changes.mjs';
import { readEditTable } from './work-folders/edit-rows.mjs';
import { listKey } from './work-folders/version-file.mjs';

const READER = Object.freeze({ owner: true, seen: () => true, shown: () => true });
// Times that are the same, one counted in frames and the other in seconds (film-cut.mjs).
const SAME_S = 0.06;
const near = (a, b) => Math.abs(a - b) < SAME_S;
const round3 = (x) => Math.round(x * 1000) / 1000;
// How long it plays on after a technique has happened: long enough to see what it did.
const AFTER_S = 2.5;
// These last as long as their shot does, or their shots; the others happen at one moment.
const LASTS = new Set(['hold', 'slow-motion', 'time-lapse', 'speed-ramp', 'freeze-frame', 'montage', 'cold-open']);
const breathe = () => new Promise((go) => { setImmediate(go); });

// ---------- what is kept ----------

// What is written that no story is made of: what was asked, answered, run and sent, who and where somebody is, a note or
// a like, and what was found in a clip other than its picture, its movement and its sound. After anything else each
// story is made again when it is asked for.
const OTHER = `kind IN ('comment', 'post', 'checkpoint', 'owner_words', 'token', 'revoke', 'passkey', 'check', 'practice', 'export', 'export_download', 'post-media',
    'run', 'run_decision', 'allow', 'role', 'role_join', 'role_merge', 'connect', 'disconnect', 'batch', 'batch_state', 'agent_ask', 'agent_ask_reply', 'note_status',
    'concept_link', 'person_name', 'person_link', 'place_name', 'asset_label', 'range_fact', 'range_fact_check', 'version_result')
  OR (kind = 'precedent' AND json_extract(payload, '$.decision') IS NULL AND json_extract(payload, '$.branches') IS NULL AND json_extract(payload, '$.kind') <> 'pick')
  OR (kind = 'observation' AND (json_extract(payload, '$.name') GLOB 'speech.*' OR json_extract(payload, '$.name') GLOB 'sound.*' OR json_extract(payload, '$.name') GLOB 'vlm.*'
    OR json_extract(payload, '$.name') GLOB 'music.*' OR json_extract(payload, '$.name') GLOB 'segment.*' OR json_extract(payload, '$.name') GLOB 'vision.faces*'))`;
const stories = kept(
  'the story of each cut', () => new Map(),
  (store, project, was, since) => (store.db.prepare(`SELECT 1 FROM events WHERE id > ? AND (project = ? OR project IS NULL OR kind IN ('asset', 'asset-path', 'asset-media', 'asset-hash', 'hold')) AND NOT (${OTHER}) LIMIT 1`).get(since, project) ? null : was),
  { say: () => null },
);

// ---------- how the cut's own list has a shot ----------

// Each shot of a part as the list it was cut from says it is shown and heard, by the frame it starts at in the part, read
// as a version made of a list is (edit-rows.mjs). A sent list counts seconds in its clips and frames in the part
// (sent-films.mjs), which its columns do not say. Empty where the list cannot be read so.
// Where it is blank, the shot is shown whole, at its own speed, and ends in a cut; and with no sound row of its own it is
// heard from its first picture to its last (kit/render-part.mjs).
const PLAIN = Object.freeze({ transition_out: { kind: 'cut', frames: null }, scale: 100, speed: 100 });
const counted = (header) => header.replace(/\bsrc_(in|out)\b/g, 'src_$1_s').replace(/\brec_(in|out)\b/g, 'rec_$1_f');
// What a part is for, as its list says it that was laid from a story, or null.
const forWhat = (file) => { try { return file ? toldIn(fs.readFileSync(file, 'utf8')) : null; } catch { return null; } };
function listed(part, fps) {
  let text;
  try { text = part.list ? fs.readFileSync(part.list, 'utf8') : ''; } catch { text = ''; }
  const shots = text ? readEditTable(text.replace(/^.*$/m, counted), { part: part.name }, { rate: fps }).edit?.shots ?? [] : [];
  return new Map(shots.filter((s) => s.rec).map((s) => [s.rec[0], { ...PLAIN, ...s }]));
}
const early = (s) => s.in - (s.sound_in ?? s.in);
const late = (s) => (s.sound_out ?? s.out) - s.out;
// Whether a shot of a version (a) is shown, and heard, as the cut's list has it (b), where another picture may lie over it.
// What a version leaves out is no difference.
const shown = (a, b) => !a || !b || (near(a.in, b.in) && near(a.out, b.out) && !adjustedOf(a, b).length);
const heard = (a, b) => !a || !b || ((a.sound_in === undefined || near(early(a), early(b))) && (a.sound_out === undefined || near(late(a), late(b))));
// Whether what a technique at a cut says of the sound is so in the cut's list: before, on: the two shots there. A song is
// in no list of the shots, so what lands on one is never said of the cut.
function soundIs(t, before, on) {
  if (t.concept === 'j-cut') return !!on && near(early(on), t.numbers.sound_s);
  if (t.concept === 'l-cut') return !!before && near(late(before), t.numbers.sound_s);
  if (t.concept === 'hit-point' || t.concept === 'cut-on-beat') return false;
  return !t.numbers?.sound_goes_on || (!!before && late(before) > t.numbers.away_s - SAME_S);
}

export function createFilmStory({ store, followed = null, filmCut }) {
  // What cut0 finds in a version of a part, at the shots of the cut it is asked for (`at`: their places in the part):
  // [{ concept, shot, at_s, from_s, to_s, line }], in the cut's own time. own(k): the shot at k as the cut's list has it.
  function foundIn(project, v, part, at, own) {
    const read = playedShots(store, project, v.id, { followed }, READER);
    const place = new Map(v.shots.map((s, k) => [s.n, k]));
    const seen = (k) => read.shots[v.shots[k].n - 1];
    const lasts = (k) => near(seen(k).film_out_s - seen(k).film_in_s, part.shots[k].out_s - part.shots[k].in_s);
    // Whether the cut plays these shots as the version does: each as long, one straight after the other.
    const asThere = (a, b) => {
      for (let k = a; k <= b; k++) if (!part.shots[k] || !lasts(k) || (k > a && (v.shots[k].n !== v.shots[k - 1].n + 1 || !near(part.shots[k - 1].out_s, part.shots[k].in_s)))) return false;
      return true;
    };
    // The words of its agent are not asked for: only what was measured is told here.
    const found = techniquesWith(store, cameraMoves(store, project, READER))(read, { words: read.shots.map(() => ({})) });
    return found.flatMap((t) => {
      const k = place.get(t.shot.index);
      // A camera held by hand is how it was filmed, and nothing that was done with the shot.
      if (k === undefined || !at.has(k) || t.concept === 'handheld') return [];
      const s = part.shots[k];
      const out = (happens, from, to) => [{ concept: t.concept, shot: s.index, at_s: round3(happens), from_s: round3(from), to_s: round3(to), line: t.line }];
      if (t.moves) {
        const [from, to] = t.moves.map((x) => s.in_s + ((x - s.in) * (s.out_s - s.in_s)) / (s.out - s.in));
        return out(from, from - RULES.PLAY_BEFORE_S, to);
      }
      const last = t.to ? place.get(t.to.index) : k;
      const cut = t.play_from_s !== undefined;
      const around = cut ? [k - 1, t.concept === 'cutaway' ? k + 1 : k] : t.concept === 'hold' ? [Math.max(0, k - 2), Math.min(part.shots.length - 1, k + 2)] : [k, last];
      // A film opens before its title once: at the start of the cut.
      if (t.concept === 'cold-open' && s.in_s > SAME_S) return [];
      if (last === undefined || !asThere(...around) || !soundIs(t, own(k - 1), own(k))) return [];
      if (LASTS.has(t.concept)) return out(s.in_s, s.in_s - RULES.PLAY_BEFORE_S, part.shots[last].out_s);
      const here = (time) => s.in_s + time - seen(k).film_in_s;
      const happens = cut ? s.in_s : here(t.at_s);
      return out(happens, cut ? here(t.play_from_s) : happens - RULES.PLAY_BEFORE_S, Math.max(happens + AFTER_S, t.to_s === undefined ? 0 : here(t.to_s) + 0.5));
    });
  }

  async function make(project, from, film) {
    const tl = from.cut(film.name);
    const made = filmCut.madeIn(project);
    const why = new Map();
    const places = [];
    for (const part of filmCut.partsOf(from, project, film)) {
      const list = made.playing(part);
      if (!list.length) continue;
      await breathe();
      const rows = listed(part, tl.fps);
      const own = (k) => (part.shots[k] ? rows.get(part.shots[k].rec_in) : undefined);
      const as = (v, k, is) => [k - 1, k, k + 1].every((j) => !part.shots[j] || is(v.shots[j].file, own(j)));
      const by = new Map();
      part.shots.forEach((s, k) => {
        why.set(s.index, filmCut.whyAt(project, list, k));
        const showing = list.filter((x) => as(x, k, shown));
        const v = showing.find((x) => as(x, k, heard)) ?? showing[0];
        if (v) by.set(v, (by.get(v) ?? new Set()).add(k));
      });
      for (const [v, at] of by) places.push(...foundIn(project, v, part, at, own));
    }
    const inside = (t) => Math.min(tl.duration_s, Math.max(0, t));
    const used = new Map();
    const on = new Map();
    for (const { concept, ...p } of places) {
      used.set(concept, [...(used.get(concept) ?? []), { ...p, from_s: inside(p.from_s), to_s: inside(p.to_s) }]);
      on.set(p.shot, (on.get(p.shot) ?? new Set()).add(concept));
    }
    for (const list of used.values()) list.sort((a, b) => a.at_s - b.at_s);
    const words = staticConceptsMap();
    const parts = partsOf(project, tl, new Map(filmCut.partsOf(from, project, film).map((p) => [listKey(p.name), forWhat(p.list)])));
    // The cut that what an agent says of the parts was written with: the first that was sent after the last word of it.
    const last = Math.max(...parts.map((p) => (p.by === 'agent' && p.at ? Date.parse(p.at) : NaN)).filter(Number.isFinite));
    const written_with = Number.isFinite(last) ? from.films.find((f) => Date.parse(f.date) >= last)?.name ?? null : null;
    return {
      project, name: film.name, ...premiseOf(project), parts: parts.map(({ at, ...p }) => p), written_with,
      // What is known of its shape already (film-shape-read.mjs): the page holds the room for it.
      shape: await shapeSoon({ store, project, tl: { ...tl, name: film.name }, films: from.films, cut: (n) => from.cut(n) }).catch(() => null),
      shots: tl.shots.filter((s) => s.kind === 'pic').map((s) => ({ index: s.index, part: s.part, in_s: s.film_in_s, out_s: s.film_out_s, why: why.get(s.index) ?? null, techniques: [...(on.get(s.index) ?? [])] })),
      techniques: [...used].sort(([a, x], [b, y]) => x[0].at_s - y[0].at_s || rankOf(a, 0) - rankOf(b, 0))
        .map(([id, list]) => ({ id, label: words.get(id)?.prefLabel ?? id, what: words.get(id)?.definition ?? null, count: list.length, places: list })),
    };
  }

  // What the film is about: as its owner agreed to it in the plan, else as it is said on the film, else as an agent
  // proposed it in the plan. { premise, premise_by }: whose word it is, 'owner' or 'agent', left out where nobody said it.
  function premiseOf(project) {
    const plan = plannedStory(store, project);
    const of = (premise, by) => ({ premise, premise_by: by });
    return (plan?.agreed && plan.premise ? of(plan.premise, 'owner') : null)
      ?? resolveFilmPremise(store, project, { reader: READER, sentence: (text, by, _at, { actorType } = {}) => of(text.trim(), actorType === 'owner' || by === OWNER.actor ? 'owner' : 'agent') })
      ?? (plan?.premise ? of(plan.premise, 'agent') : { premise: null });
  }
  // The parts of a cut with what each does in the film and why it is there, from the part of the film of that name.
  // for_: what its own list says of each, where it was laid from a story the person chose (kit/lay-story.mjs).
  function partsOf(project, tl, for_ = new Map()) {
    const claims = sceneClaims(store, project);
    const plan = plannedStory(store, project);
    const agreed = !!plan?.agreed;
    const planned = new Map((plan?.parts ?? []).map((p) => [listKey(p.name), p]));
    return tl.parts.map(({ name, start_s, end_s }) => {
      const { line, role } = saidOfPart(store, project, name, claims);
      const inPlan = planned.get(listKey(name))?.role ?? null;
      const told = for_.get(listKey(name)) ?? null;
      const from = line ?? role;
      // Whose word it is, and when it was said.
      const by = from ? { by: from.by === OWNER.actor ? 'owner' : 'agent', at: from.time ?? null } : inPlan ? { by: agreed ? 'owner' : 'agent', at: null } : told?.job || told?.why ? { by: 'agent', at: null } : { by: null, at: null };
      return { name, start_s, end_s, role: role?.text ?? inPlan ?? told?.job ?? null, line: line?.text ?? told?.why ?? null, ...by };
    });
  }

  function storyOf(project, name) {
    checkProjectId(project, 'project');
    store.needProject(project);
    const from = filmCut.reader(project);
    const film = from.films.find((f) => f.name === (name || from.current));
    if (!film) {
      if (!from.films.length && !name) return { project, name: null, ...premiseOf(project), parts: [], shots: [], techniques: [] };
      throw new Refusal({ field: 'name', fix: 'name is a cut this film was sent as.' }, 404);
    }
    const of = stories(store, project);
    // Where the parts of an older cut start is read beside the newest one's (sent-films.mjs).
    const key = [film.date, from.current, from.films.length, followed?.story?.version?.(), keptTurn()].join('\u0000');
    let was = of.get(film.name);
    if (was?.key !== key) {
      was = { key, story: make(project, from, film) };
      of.set(film.name, was);
      was.story.catch(() => { if (of.get(film.name) === was) of.delete(film.name); });
    }
    return was.story;
  }

  return { route: (p, q) => (p === '/api/board/film-cut/story' ? storyOf(q.get('project'), q.get('name') || null) : undefined) };
}
