// What a version plays and the techniques in it: the one read for every view that names them, so that no two
// name different ones for the same version (explain.mjs, technique-places.mjs).
import { FOUND } from './techniques.mjs';
import { conceptLookup, staticConceptsMap, techniquesNamed } from './technique-names.mjs';
import { shotsOfVersion } from './shots.mjs';
import { FILM } from './scenes.mjs';

const OWNER_READER = Object.freeze({ owner: true, seen: () => true, shown: () => true });
const MOST = 2000;
// The join that is there when there is no other: every cut is one, so it is not listed.
const PLAIN = new Set(['hard-cut']);

// The shots of a version, or of a scene of the film, with what cut0 finds on each. A version followed from a file
// is read as its file gives it: cut0 plays nothing for one of which it lacks a clip, and its shots stand there
// alone. followed: the work folders (work-folders/follower.mjs), or null. An agent is refused here what it may
// not read of any version, and gets of a followed one no word of its file and nothing of footage held back.
export function playedShots(store, project, ref, { followed = null, limit = MOST } = {}, reader = OWNER_READER) {
  const own = () => shotsOfVersion(store, project, ref, { limit, techniques: true }, reader);
  const version = reader.owner ? ref : own().version;
  return (/^b\d+$/.test(version) ? followed?.shots(project, version, { limit, reader }) : null) ?? own();
}
// What the shots of a part are read by: x is its version as the film has it (scene-tree.mjs madeOf), or undefined.
// The version, the scene where that plays something else than its file says now, or the film.
export const refOf = (x, branch) => (x && (x.branch ?? null) === (branch ?? null) ? x.ref : branch ?? FILM);

// ---------- what the camera does ----------
// Read from how the picture moves between looks at a clip (derived-vision.mjs), where one look alone is
// as often somebody moving in the picture: so only a move that goes on this long inside the shot counts.
export const MOVE_LEAST_S = 2;
// A camera in a hand moves the whole picture a little, to and fro, for most of the shot: at least this
// much of it a second, turning round at least this often.
const HAND = Object.freeze({ share: 0.5, speed: 0.03, turns: 0.25 });
export const byHand = (f) => f.raw?.speed_mean >= HAND.speed && f.raw.direction_jitter >= HAND.turns;
const tenths = (s) => `${Math.round(s * 10) / 10} s`;
const CAMERA = {
  push_in: ['push-in', (s) => `The view moves closer for ${s}.`],
  pull_out: ['pull-back', (s) => `The view moves away for ${s}.`],
  pan_left: ['pan-tilt', (s) => `The camera turns to the left for ${s}.`],
  pan_right: ['pan-tilt', (s) => `The camera turns to the right for ${s}.`],
  tilt_up: ['pan-tilt', (s) => `The camera turns up for ${s}.`],
  tilt_down: ['pan-tilt', (s) => `The camera turns down for ${s}.`],
  handheld: ['handheld', () => 'The picture moves a little all the time, as with a camera held by hand.'],
};
function cameraIn(facts, s) {
  const out = new Map();
  const lasts = s.source_out_s - s.source_in_s;
  for (const f of facts ?? []) {
    const c = f.kind === 'camera_motion' ? CAMERA[f.label] : null;
    if (!c) continue;
    const [from, to] = [Math.max(f.from_s, s.source_in_s), Math.min(f.to_s, s.source_out_s)];
    const here = to - from;
    if (here < MOVE_LEAST_S) continue;
    if (f.label === 'handheld' && (here < lasts * HAND.share || !byHand(f))) continue;
    if (!(out.get(c[0])?.here >= here)) out.set(c[0], { here, concept: c[0], line: c[1](tenths(here)), moves: [from, to] });
  }
  return [...out.values()];
}
// Every technique in the order they are told: those cut0 finds, the most telling first, then those only an agent
// names, then what the camera does, a camera in a hand last of all.
export const CAMERA_MOVES = [...new Set(Object.values(CAMERA).map(([id]) => id))];
const RANK = new Map([...FOUND, ...staticConceptsMap().keys()].filter((id, i, all) => all.indexOf(id) === i).map((id, i) => [id, i]));
export const rankOf = (id, said) => (CAMERA_MOVES.includes(id) ? 1e6 : said * 1e4) + (RANK.get(id) ?? 1e3);

// ---------- what is in a version ----------
// What an agent named for a version, beside the words on its shots: [{ concept, note, source, by, at, of }], of the
// record it stands in, for who may read it. steps and links: those of the project, as the store has them; scene: with
// what is named for the whole scene.
export function namedFor({ project, branch, scene = null, steps = [], links = [] }) {
  const list = (from, source) => (Array.isArray(from) ? from : []).map((m) => (typeof m === 'string' ? { concept: m } : m)).filter((m) => m?.concept)
    .map((m) => ({ concept: m.concept, note: m.note ?? null, source, by: branch.author, at: branch.time, of: null }));
  const out = branch ? [...list(branch.methods, 'branch'), ...(branch.ranges ?? []).flatMap((r) => list(r?.concepts, 'clip'))] : [];
  for (const s of steps) if (s.technique) out.push({ concept: s.technique, note: null, source: 'step', by: s.author, at: s.time, of: s });
  const from = new Set([...(branch ? [`cut0://branch/${branch.id}`, ...(branch.ranges ?? []).map((r) => r.uri).filter(Boolean)] : []), ...(scene ? [`cut0://scene/${project}/${scene}`] : []), ...steps.map((s) => `cut0://step/${s.id}`)]);
  for (const l of links) {
    if (l.retracted_by || !from.has(l.from_uri)) continue;
    let data = {};
    try { data = JSON.parse(l.data); } catch { /* a note that cannot be read is none */ }
    out.push({ concept: l.concept, note: data?.note ?? null, source: 'link', by: l.author, at: l.time, of: l });
  }
  return out.filter((m) => !PLAIN.has(m.concept));
}

// For one read of many versions: techniquesOf(read, { only, words, branch, named }) lists what is found in the
// shots of one (playedShots), and then what only its agent names: each { concept, shot, line or said, measured },
// shot as it is numbered among those taken. Several may be on one shot, each technique once there.
//   only: which shots are taken, a part's of a read of the whole film; words: the shots as their file had them,
//   where the read does not say what their agent called them; named: what is named for the whole (namedFor).
//   clips: what the camera does in each clip (footage/camera-moves.mjs); moves: from when to when in the clip it does.
export function techniquesWith(store, clips) {
  const told = new Map();
  const inWords = (text) => { if (!told.has(text)) told.set(text, techniquesNamed(text, { store }).map((t) => t.concept).filter((id) => !PLAIN.has(id))); return told.get(text); };
  const look = conceptLookup(store);
  return (read, { only = () => true, words = null, branch = null, named = [] } = {}) => {
    const shots = read.shots.filter(only);
    const first = shots[0]?.index ?? 1;
    const mine = new Map(shots.map((s) => [s.index, { ...s, index: s.index - first + 1 }]));
    const out = [];
    const add = (concept, s, what) => out.push({ concept, shot: s, ...what });
    const said = (m) => m.note ?? look(m.concept)?.label ?? m.concept;
    for (const t of read.techniques?.whole ?? []) {
      const [from, to] = [mine.get(t.shots[0]), mine.get(t.shots[1])];
      if (from && to) add(t.concept, from, { to, line: t.line, numbers: t.numbers, measured: true });
    }
    const there = new Set((read.techniques?.whole ?? []).map((t) => t.concept));
    for (const [i, raw] of shots.entries()) {
      const s = mine.get(raw.index);
      const here = new Set();
      for (const t of raw.techniques ?? []) { here.add(t.concept); add(t.concept, s, { line: t.line, numbers: t.numbers, measured: true, at_s: t.at_s, play_from_s: t.play_from_s, to_s: t.to_s }); }
      const file = words && words.length === shots.length ? words[i] : raw;
      for (const text of [file.method, file.join].map((x) => (typeof x === 'string' ? x : x?.text)).filter(Boolean)) {
        for (const concept of inWords(text)) if (!here.has(concept)) { here.add(concept); add(concept, s, { said: text.trim(), measured: false }); }
      }
      for (const m of branch?.ranges?.length === shots.length ? namedFor({ branch: { ...branch, methods: [], ranges: [branch.ranges[i]] } }) : []) if (!here.has(m.concept)) { here.add(m.concept); add(m.concept, s, { said: said(m), measured: false }); }
      for (const id of here) there.add(id);
      for (const c of raw.clip ? cameraIn(clips.get(raw.clip)?.facts, raw) : []) if (!here.has(c.concept)) add(c.concept, s, { line: c.line, measured: true, moves: c.moves });
    }
    // Named for the version and found on no shot of it: the version as a whole, from its first shot.
    const last = mine.get(shots.at(-1)?.index);
    for (const m of last ? named : []) if (!there.has(m.concept)) { there.add(m.concept); add(m.concept, mine.get(first), { to: last, said: said(m), measured: false }); }
    return out;
  };
}
