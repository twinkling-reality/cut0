// The same thing filmed again by one camera: clips of it, some minutes apart at most, whose pictures look
// alike, and what differs between them that was measured. Never which is best: the numbers stand beside each
// other, and who makes the film takes the one the film needs.
//
// Alike is said of the pictures as they were made ready for the search by pictures (visual_embeddings): no
// picture is opened here. How alike two pictures of one shoot are anyway differs from film to film, so two
// clips have to be more alike than the clips this camera made at other times are.
import { overlaps } from '../holds.mjs';
import { n, round2 } from './common.mjs';

// Filmed again: within this of the end of the last one.
const AGAIN_S = 15 * 60;
const OTHER_TIME_S = 3600;
// Under this two pictures do not show the same thing (copies.mjs asks as much of two files of one clip).
const ALIKE = 0.85;
const OF_OTHERS = 0.99;
const PICTURES = 12;

// The faces of a clip's pictures, and how many of them no edge of the picture cuts: kept in a clip's profile.
const EDGE = 0.01;
export function facesSeen(frames) {
  let seen = 0; let whole = 0;
  for (const f of Array.isArray(frames) ? frames : []) for (const { box } of f?.face_boxes ?? []) {
    if (!Array.isArray(box)) continue;
    seen += 1;
    const [x, y, w, h] = box;
    if (x > EDGE && y > EDGE && x + w < 1 - EDGE && y + h < 1 - EDGE) whole += 1;
  }
  return seen ? { seen, whole } : null;
}

// What was measured of one clip that can be held beside another of the same thing. Only what there is.
const STEADY = new Set(['locked', 'pan_left', 'pan_right', 'tilt_up', 'tilt_down', 'push_in', 'pull_out']);
const secondsOf = (facts) => facts.reduce((s, f) => s + (f.to_s - f.from_s), 0);
export function measuresOf(c, faces) {
  const moved = c.motion?.camera_states ?? []; const all = moved.reduce((s, x) => s + x.seconds, 0);
  const heard = !!c.analyzers.sound; const long = c.duration_s || 1;
  const share = (s) => round2(Math.min(1, s / long));
  return {
    ...(Number.isFinite(c.quality?.sharpness_mean) ? { sharpness: c.quality.sharpness_mean } : {}),
    ...(all ? { steady_share: round2(moved.filter((x) => STEADY.has(x.state)).reduce((s, x) => s + x.seconds, 0) / all) } : {}),
    ...(faces ? { faces: faces.seen, faces_whole: faces.whole } : {}),
    ...(heard ? { wind_share: share(secondsOf(c.facts.filter((f) => f.kind === 'sound_event' && /\bwind\b/i.test(f.label)))) } : {}),
    ...(c.loudness ? { too_loud: c.loudness.clipping === true } : {}),
    ...(Number.isFinite(c.loudness?.integrated_lufs) ? { loudness_lufs: round2(c.loudness.integrated_lufs) } : {}),
  };
}

// What of it differs enough to be seen or heard, in words with the numbers: the one that has more of it first.
const DIFFERS = [
  ['sharper', (m) => m.sharpness, (a, b) => a >= 1.3 * b && a - b >= 5, (x) => String(Math.round(x))],
  ['steadier', (m) => m.steady_share, (a, b) => a - b >= 0.25, (x) => `${Math.round(x * 100)}% of it held still or moved smoothly`],
  ['faces whole', (m) => (m.faces >= 3 ? m.faces_whole / m.faces : undefined), (a, b) => a - b >= 0.2, (x) => `${Math.round(x * 100)}% of the faces not cut by the edge`],
  ['less wind', (m) => (m.wind_share === undefined ? undefined : 1 - m.wind_share), (a, b) => a - b >= 0.15, (x) => `wind in ${Math.round((1 - x) * 100)}% of it`],
  ['not too loud', (m) => (m.too_loud === undefined ? undefined : Number(!m.too_loud)), (a, b) => a > b, (x) => (x ? 'nothing over the top' : 'the sound goes over the top')],
];
export function differences(takes) {
  return DIFFERS.flatMap(([what, of, enough, say]) => {
    const known = takes.map((t) => ({ asset: t.asset, v: of(t.measured) })).filter((x) => x.v !== undefined).sort((a, b) => b.v - a.v);
    if (known.length < 2 || !enough(known[0].v, known.at(-1).v)) return [];
    const [a, b] = [known[0], known.at(-1)];
    return [{ what, asset: a.asset, than: b.asset, by: `${say(a.v)}, against ${say(b.v)}` }];
  });
}

const dot = (a, i, b, j, dim) => { let s = 0; for (let k = 0; k < dim; k += 1) s += a[i + k] * b[j + k]; return s; };
// How alike the pictures of two clips are: each picture beside its nearest in the other clip, on the average,
// of the clip where that is less.
function likeness(matrix, a, b, dim) {
  const near = (x, y) => x.reduce((s, i) => { let best = -1; for (const j of y) best = Math.max(best, dot(matrix, i, matrix, j, dim)); return s + best; }, 0) / x.length;
  return Math.min(near(a, b), near(b, a));
}
const few = (list) => (list.length <= PICTURES ? list : Array.from({ length: PICTURES }, (_, k) => list[Math.round((k * (list.length - 1)) / (PICTURES - 1))]));

// pictures: as visual-search.mjs gives them by clip. clips: { asset, cam, start, end, held } of one film, start
// and end in seconds by the settled clocks, each clip in one file only, held the parts of it whose pictures
// are not looked at. Returns { groups, without }: the groups of clips of one thing, the most alike first,
// each { alike, usual, takes } in the order they were filmed, and how many clips have no pictures made ready.
export function filmedAgain({ dim, matrix, of }, clips) {
  const ready = clips.map((c) => {
    const pictures = few((of.get(c.asset) ?? []).filter((p) => !overlaps(Math.max(0, p.t - 0.5), p.t + 0.5, c.held))).map((p) => p.at);
    const middle = new Float32Array(dim);
    for (const at of pictures) for (let k = 0; k < dim; k += 1) middle[k] += matrix[at + k];
    const g = 1 / (Math.sqrt(dot(middle, 0, middle, 0, dim)) || 1);
    for (let k = 0; k < dim; k += 1) middle[k] *= g;
    return { ...c, middle, pictures };
  }).filter((c) => c.pictures.length);
  const groups = [];
  const byCam = new Map();
  for (const c of ready) { if (!byCam.has(c.cam)) byCam.set(c.cam, []); byCam.get(c.cam).push(c); }
  for (const list of byCam.values()) {
    list.sort((a, b) => a.start - b.start);
    // How alike this camera's clips of other times are: what two clips of one thing have to be above.
    const others = [];
    const step = Math.max(1, Math.floor((list.length * list.length) / 20000));
    for (let i = 0, k = 0; i < list.length; i += 1) for (let j = i + 1; j < list.length; j += 1) if (list[j].start - list[i].end > OTHER_TIME_S && (k += 1) % step === 0) others.push(dot(list[i].middle, 0, list[j].middle, 0, dim));
    others.sort((a, b) => a - b);
    const usual = others.length >= 20 ? others[Math.floor(others.length * OF_OTHERS)] : 0;
    const least = Math.max(ALIKE, usual);
    const open = [];
    for (const c of list) {
      let best = null;
      for (const g of open) {
        if (c.start - g.takes.at(-1).end > AGAIN_S) continue;
        if (g.takes.some((t) => c.start < t.end - 1) || dot(c.middle, 0, g.takes[0].middle, 0, dim) < least) continue;
        const alike = Math.min(...g.takes.map((t) => likeness(matrix, t.pictures, c.pictures, dim)));
        if (alike >= least && (!best || alike > best.alike)) best = { g, alike };
      }
      if (best) { best.g.takes.push(c); best.g.alike = Math.min(best.g.alike, best.alike); } else open.push({ takes: [c], alike: 1, usual });
    }
    groups.push(...open.filter((g) => g.takes.length > 1));
  }
  return { without: clips.length - ready.length, groups: groups.sort((a, b) => b.alike - a.alike) };
}

export function retakesLine(found, without, all) {
  if (!all) return 'No clip says when it was filmed.';
  return [
    `${n(found, 'thing')} filmed more than once by one camera within a quarter of an hour.`,
    without ? `${n(without, 'clip')} ${without === 1 ? 'has' : 'have'} no pictures made ready for the search yet: nothing is said of ${without === 1 ? 'it' : 'them'}.` : null,
  ].filter(Boolean).join(' ');
}
