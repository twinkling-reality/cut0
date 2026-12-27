// The ways of answering "what fits here" that fits-eval.mjs lays beside one another: plain ones that anybody could do without
// cut0, what cut0 could be asked before fits.mjs was there, and fits.mjs itself. Each is given the same place in the same
// cut with the shot gone, and gives pieces, best first: [{ clip, from_s, to_s, takes }], or null where it cannot be asked there.
//
// place: { index, prev, next, long, at_s, part, song } with prev and next the pictures before and after the hole,
// { index, clip, in, out }, either null at an end of its part. x: { store, project, clips, pool, used, code, ... }: pool the clips that
// could stand there, used those the cut plays elsewhere.
const OWNER = Object.freeze({ owner: true, seen: () => true, shown: () => true });
export const MOST = 20;

const beside = (place) => [place.prev, place.next].filter(Boolean);
// The seconds a way names where it knows only the clip: as long as the hole, in the middle of it.
export function inMiddle(c, long, at = null) {
  const dur = c.dur || long; const len = Math.min(long, dur);
  const from = Math.max(0, Math.min(dur - len, (at ?? dur / 2) - len / 2));
  return { clip: c.id, from_s: from, to_s: from + len };
}
const firstOf = (list, x, long) => list.slice(0, MOST).map((c) => inMiddle(c, long));
const unused = (x) => x.pool.filter((c) => !x.used.has(c.id));
const byKey = (list, key) => list.map((c) => ({ c, k: key(c) })).filter((o) => Number.isFinite(o.k)).sort((a, b) => a.k - b.k || (a.c.id < b.c.id ? -1 : 1)).map((o) => o.c);
// Pieces of an answer of cut0's own: one for a clip, those the cut plays elsewhere left out, no longer than the hole.
function given(list, x, long) {
  const met = new Set(); const out = [];
  for (const p of list) {
    const id = x.same(p.clip); const c = x.clips.get(id);
    if (!c || x.used.has(id) || met.has(id)) continue;
    met.add(id); const mid = Number.isFinite(p.from_s) && Number.isFinite(p.to_s) ? (p.from_s + p.to_s) / 2 : null;
    out.push(inMiddle(c, long, mid)); if (out.length === MOST) break;
  }
  return out;
}

// ---------- without cut0 ----------

const near = (x, list, place, key) => {
  const at = beside(place).map((s) => ({ s, c: x.clips.get(s.clip) })).filter((o) => Number.isFinite(o.c?.from)).map((o) => o.c.from + (o.c.still ? 0 : (o.s.in + o.s.out) / 2));
  return at.length ? byKey(list, (c) => key(at.map((t) => Math.max(0, c.from - t, t - c.to)))) : null;
};
const nearestOf = (l) => Math.min(...l);
// Between the two when both are there: what lies between them has the same way to both together, and of those the nearer to one is first.
const betweenOf = (l) => l.reduce((a, b) => a + b, 0) + Math.min(...l) / 1e6;
const DAY = 86400;
const hourApart = (a, b) => { const d = Math.abs(a - b) % DAY; return Math.min(d, DAY - d); };
const PLAIN = {
  'the clip of the shot beside it': (x, place) => {
    const out = [];
    if (place.prev) { const c = x.clips.get(place.prev.clip); if (c) out.push(inMiddle(c, place.long, place.prev.out + place.long / 2)); }
    if (place.next) { const c = x.clips.get(place.next.clip); if (c && c.id !== place.prev?.clip) out.push(inMiddle(c, place.long, place.next.in - place.long / 2)); }
    return out;
  },
  'the most used clips': (x, place) => firstOf(byKey([...x.times.keys()].map((id) => x.clips.get(id)).filter(Boolean), (c) => -x.times.get(c.id)), x, place.long),
  'filmed nearest in time': (x, place) => { const l = near(x, x.pool, place, nearestOf); return l && firstOf(l, x, place.long); },
  'filmed nearest in time, not used yet': (x, place) => { const l = near(x, unused(x), place, nearestOf); return l && firstOf(l, x, place.long); },
  'filmed between the two beside it, not used yet': (x, place) => { const l = near(x, unused(x), place, betweenOf); return l && firstOf(l, x, place.long); },
  'same time of day, not used yet': (x, place) => {
    const at = beside(place).map((s) => x.clips.get(s.clip)?.hour).filter(Number.isFinite);
    return at.length ? firstOf(byKey(unused(x), (c) => (Number.isFinite(c.hour) ? Math.min(...at.map((t) => hourApart(t, c.hour))) : NaN)), x, place.long) : null;
  },
};

// ---------- what cut0 has today ----------

// The pictures of the clips a search can look through that are most like those of the shots beside, by the numbers cut0 keeps of
// each picture. One second of a clip each, not used yet.
function likeBeside(x, place) {
  const { dim, matrix, of } = x.pictures();
  if (!of.size) return null;
  const q = new Float32Array(dim); let any = false;
  for (const s of beside(place)) {
    const all = of.get(s.clip) ?? []; if (!all.length) continue;
    const mid = (s.in + s.out) / 2; const inside = all.filter((p) => p.t >= s.in - 0.5 && p.t <= s.out + 0.5);
    const those = inside.length ? inside : [all.reduce((a, b) => (Math.abs(b.t - mid) < Math.abs(a.t - mid) ? b : a))];
    for (const p of those) for (let k = 0; k < dim; k++) q[k] += matrix[p.at + k] / those.length;
    any = true;
  }
  if (!any) return null;
  const best = [];
  for (const c of unused(x)) {
    let top = null;
    for (const p of of.get(c.id) ?? []) { let d = 0; for (let k = 0; k < dim; k++) d += matrix[p.at + k] * q[k]; if (!top || d > top.d) top = { d, t: p.t }; }
    if (top) best.push({ c, ...top });
  }
  return best.sort((a, b) => b.d - a.d || (a.c.id < b.c.id ? -1 : 1)).slice(0, MOST).map((b) => inMiddle(b.c, place.long, b.t));
}
// What is written of a shot's own seconds, in the words of the reader that looked at it; else what was recognised in them.
function wordsOf(x, s) {
  const facts = (x.profiles().clips.get(s.clip)?.facts ?? []).filter((f) => f.from_s < s.out && f.to_s > s.in);
  const told = facts.filter((f) => f.kind === 'vlm_shot' && f.raw?.shot_description).sort((a, b) => Math.min(b.to_s, s.out) - Math.max(b.from_s, s.in) - (Math.min(a.to_s, s.out) - Math.max(a.from_s, s.in)))[0];
  if (told) return told.raw.shot_description.slice(0, 400);
  const seen = [...new Set(facts.filter((f) => f.kind === 'vision_label').sort((a, b) => (b.confidence ?? 0) - (a.confidence ?? 0)).map((f) => f.label))].slice(0, 4);
  return seen.length ? seen.join(' ') : null;
}
const TODAY = {
  'cut0: looks like the shots beside it': likeBeside,
  'cut0: search with the words of the shots beside it': (x, place) => {
    const ways = beside(place).map((s) => wordsOf(x, s)).filter(Boolean);
    if (!ways.length) return null;
    const r = x.code.queryFootage(x.store, x.project, { ...x.code.parseFootageQuery(new URLSearchParams()), ways, view: 'clips', limit: 400 }, OWNER);
    return given([...(r.matches ?? []), ...(r.near ?? [])].map((m) => ({ clip: m.asset, from_s: m.from_s, to_s: m.to_s })), x, place.long);
  },
  'cut0: assemble on the song there': (x, place) => {
    if (!place.song) return null;
    const { clip, at_s } = place.song;
    const r = x.code.assembleBeatFit(x.store, x.project, { ...x.code.parseAssembleQuery(new URLSearchParams({ song: clip })), inFilm: null, startS: at_s, endS: at_s + Math.max(4, place.long) * MOST * 4, targetShotS: Math.max(0.4, Math.min(30, place.long)), limit: 120 }, OWNER);
    return given((r.shots ?? []).map((s) => ({ clip: s.asset, from_s: s.in_s, to_s: s.out_s })), x, place.long);
  },
  'cut0: where else the same people are': (x, place) => {
    const out = [];
    for (const s of beside(place)) {
      if (x.clips.get(s.clip)?.still) continue;
      const r = x.code.whereElse(x.store, x.project, { clips: [s.clip], at: (s.in + s.out) / 2, reader: OWNER });
      for (const p of r.people ?? []) out.push([...p.sure, ...p.likely].map((e) => ({ clip: e.clip, from_s: e.ranges[0]?.[0], to_s: e.ranges[0]?.[1] })));
    }
    // One of each list in turn, so that nobody seen beside it is left to the end.
    const turns = []; for (let i = 0; i < Math.max(0, ...out.map((l) => l.length)); i++) for (const l of out) if (l[i]) turns.push(l[i]);
    return turns.length ? given(turns, x, place.long) : null;
  },
  'cut0: what could fill the hole': (x, place) => {
    if (!place.hole) return null;
    const said = x.holes(place.hole); if (!said) return [];
    const out = [...said.matchAll(/\b(a[0-9a-f]{16}) ([\d.]+) to ([\d.]+) s/g)].map((m) => ({ clip: m[1], from_s: Number(m[2]), to_s: Number(m[3]) }));
    // It also says where the shot before can run on, or the one after start earlier: that is an answer too, and it says it first.
    const [prev, next] = [x.clips.get(x.same(place.prev.clip)), x.clips.get(x.same(place.next.clip))];
    const runs = [prev && /\bshot \S+ can run on \(/i.test(said) ? inMiddle(prev, place.long, place.prev.out + place.long / 2) : null, next && /\bshot \S+ can start earlier \(/i.test(said) ? inMiddle(next, place.long, place.next.in - place.long / 2) : null].filter(Boolean);
    return [...runs, ...given(out, x, place.long)].slice(0, MOST);
  },
};

// ---------- fits.mjs, where this cut0 has it ----------

const taken = (a) => ({ well: a.fits_well !== false, pieces: (a.pieces ?? []).slice(0, MOST).map((p) => ({ clip: p.clip, from_s: Number(p.from_s), to_s: Number(p.to_s), takes: (p.takes ?? []).map((t) => ({ clip: t.clip })) })), 
  // Where it says it looked, to be held against where the shot was.
  place: a.place ? { at_s: Number(a.place.at_s), long_s: Number(a.place.long_s), after: a.place.after ?? null, before: a.place.before ?? null } : null });
const at = (place) => (place.prev && place.prev.part === place.part ? { after: place.prev.index } : place.next ? { before: place.next.index } : { after: place.prev.index });
export const askFits = (more = {}) => async (x, place) => taken(await x.fits.at({ project: x.project, cut: null, place: at(place), long_s: place.long, most: MOST, ...more }));
export const askHidden = (more = {}) => async (x, place) => taken(await x.fits.at({ project: x.project, cut: x.cut ?? null, hidden: place.index, most: MOST, ...more }));

export const WAYS = { ...PLAIN, ...TODAY };
export const plainNames = Object.keys(PLAIN); export const todayNames = Object.keys(TODAY);

// ---------- the seconds of a known clip ----------

// What stands for the best seconds of a clip where nobody asked for more: its start, its middle, its strongest moment.
export const SECONDS = {
  'the start of the clip': (x, c, long) => inMiddle(c, long, 0),
  'the middle of the clip': (x, c, long) => inMiddle(c, long),
  "cut0: the clip's strongest moment": (x, c, long) => {
    const m = x.code.rankMoments(x.store, x.project, { asset: c.id, limit: 1 }, OWNER).moments[0];
    return m ? inMiddle(c, long, (m.in_s + m.out_s) / 2) : null;
  },
  // The pieces somebody would take of this clip, from what was measured of it (clip-seconds.mjs): the first of them, and the nearest of
  // three and of five, each beside as many guesses spread evenly. With what the cut has of the clip already, where it goes on, and what is
  // learned from the shots of the cut that are not hidden (clip-learnt.mjs), without those of the scene that is asked about.
  'cut0: its seconds, the first': (x, c, long, own) => pieces(x, c, long, own, 1)?.[0] ?? null,
  'cut0: its seconds, the first, nothing told of the cut': (x, c, long) => pieces(x, c, long, null, 1)?.[0] ?? null,
  'cut0: its seconds, the first, nothing learned': (x, c, long, own) => pieces(x, c, long, { ...own, learnt: null }, 1)?.[0] ?? null,
  'cut0: its seconds, the nearest of three': (x, c, long, own) => pieces(x, c, long, own, 3),
  'cut0: its seconds, the nearest of three, nothing learned': (x, c, long, own) => pieces(x, c, long, { ...own, learnt: null }, 3),
  'three guesses spread evenly': (x, c, long) => evenly(c, long, 3),
  'cut0: its seconds, the nearest of five': (x, c, long, own) => pieces(x, c, long, own, 5),
  'cut0: its seconds, the nearest of five, nothing learned': (x, c, long, own) => pieces(x, c, long, { ...own, learnt: null }, 5),
  'five guesses spread evenly': (x, c, long) => evenly(c, long, 5),
};
function pieces(x, c, long, own, most) {
  if (!x.code.candidates) return null;
  const read = (x.secondsRead ??= new Map()); if (!read.has(c.id)) read.set(c.id, x.code.readClip(x.store, x.project, c.id));
  const clip = read.get(c.id); if (!clip) return null;
  const { prev, next } = own?.place ?? {}; const place = own ? { used: own.used, learnt: own.learnt ?? null, ...(prev?.clip === c.id ? { goes_on: prev.out } : {}), ...(next?.clip === c.id ? { leads_to: next.in } : {}) } : {};
  return x.code.candidates(clip, long, { ...place, most }).map((p) => ({ clip: c.id, from_s: p.from_s, to_s: p.to_s }));
}
const evenly = (c, long, many) => { const room = Math.max(0, (c.dur || long) - long); return Array.from({ length: many }, (_, i) => { const from = (room * (i + 0.5)) / many; return { clip: c.id, from_s: from, to_s: from + Math.min(long, c.dur || long) }; }); };
// more: what it is asked besides; most: so many pieces, of which the nearest counts; own: only of a cut0 that takes these seconds from
// clip-seconds.mjs, and can be told not to (inside: false), as it did before.
export const FIT_SECONDS = {
  'fits.seconds, told how long': { told: true },
  'fits.seconds, told how long, by the place alone, as before': { told: true, more: { inside: false }, own: true },
  'fits.seconds, told how long, nothing learned': { told: true, more: { weights: 'even' }, own: true },
  'fits.seconds, the nearest of three': { told: true, most: 3 },
  'fits.seconds, the nearest of three, by the place alone, as before': { told: true, most: 3, more: { inside: false }, own: true },
  'fits.seconds, the nearest of three, nothing learned': { told: true, most: 3, more: { weights: 'even' }, own: true },
  'fits.seconds, not told how long': { told: false },
};
export const askSeconds = ({ told, more = {}, most = 1 }) => async (x, c, place) => { const a = await x.fits.seconds({ project: x.project, cut: null, place: at(place), clip: c.id, ...(told ? { long_s: place.long } : {}), most: 5, ...more }); const p = (a.pieces ?? []).slice(0, most).map((y) => ({ clip: c.id, from_s: Number(y.from_s), to_s: Number(y.to_s) })); return most === 1 ? p[0] ?? null : p; };
// What is laid beside what over the same shots: as many guesses, and the same without what the rest of the cut teaches.
export const BESIDE = Object.fromEntries([...[["cut0: its seconds, the first", 'a guess'], ['cut0: its seconds, the nearest of three', 'three guesses spread evenly'], ['cut0: its seconds, the nearest of five', 'five guesses spread evenly'], ['fits.seconds, told how long', 'a guess'], ['fits.seconds, the nearest of three', 'three guesses spread evenly']]
  .flatMap(([name, guess]) => [[name, { guess, without: `${name}, nothing learned`, before: `${name}, by the place alone, as before` }], [`${name}, nothing learned`, { guess }], [`${name}, by the place alone, as before`, { guess }]])]);
export const secondsNames = [...Object.keys(SECONDS), ...Object.keys(FIT_SECONDS)];
