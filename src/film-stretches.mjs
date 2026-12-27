// What was measured of a film that is about what is in it and not how strong it is: the stretches where nothing new comes,
// what is seen twice, and what comes back after a long time away. Like film-shape.mjs it is given numbers and opens nothing.
//
// Nothing new means nothing of what can be measured: no place, person or kind of picture that was not there in the last
// minute, no song that starts, stops or turns, nobody who begins or stops talking, no change in how fast it is cut or how
// loud it is. It says that and no more: whether such a stretch is a fault is for who makes the film. It is said only where
// every second is of a clip that was looked at. Words, black, a still picture (a card, a photo under the credits), a clip
// nobody looked at and seconds of which the lists say nothing may show anything, and no stretch goes over one of them.
import { sameMoments } from './continuity/duplicates.mjs';

export const STRETCH = Object.freeze({
  // Seen again within this, a thing is not new.
  AGAIN_S: 60,
  // Seconds of which the lists say nothing, up to this, are only where two frames are counted differently.
  SLIP_S: 0.1,
  // The least that is called a stretch, and how long a new shot is new for.
  LEAST_S: 20, NEW_FOR_S: 6,
  // How alike two pictures are, by what was recognised in them, above which they are of the same kind (0 to 1).
  ALIKE: 0.5,
  // Talk that starts after, or stops for, at least this long.
  TALK_S: 10,
  // So many shots before a cut against as many after it: this many times as long, or as much movement; and dB.
  SHOTS: 5, PACE: 1.8, MOVES: 2.5, LOUD_DB: 6, LOUD_S: 5,
  // Two shots of one clip, or as good as the same picture, this near to each other.
  CLOSE_S: 45,
  // Away for so long, and never more than so much of the film: then it comes back.
  AWAY_S: 60, AWAY_OF: 0.15, SHARE: 0.25, THING_SHARE: 0.1, THING_SURE: 0.5, TOGETHER_S: 20, BACK_MOST: 6,
  // Of the pairs near each other so many are named, those with the fewest shots between them. A film of one summer has scores.
  CLOSE_MOST: 6,
});
const mean = (xs) => xs.reduce((a, b) => a + b, 0) / (xs.length || 1);
const round = (x) => Math.round(x * 10) / 10;
const middle = (xs) => { const s = [...xs].sort((a, b) => a - b); return s[Math.floor(s.length / 2)]; };
const movesOf = (s) => (Array.isArray(s.moves) ? mean(s.moves.filter(Number.isFinite)) : s.moves);

// How alike what was recognised in two shots is, a word that most shots have counting for little: 0 to 1, or null.
export function kindOf(shots) {
  const seen = new Map();
  for (const s of shots) for (const word of Object.keys(s.things ?? {})) seen.set(word, (seen.get(word) ?? 0) + 1);
  const weigh = (word) => Math.log(1 + shots.length / seen.get(word));
  return (a, b) => {
    const [x, y] = [a.things, b.things];
    if (!x || !y) return null;
    let [ab, aa, bb] = [0, 0, 0];
    for (const [w, v] of Object.entries(x)) { const k = v * weigh(w); aa += k * k; if (y[w]) ab += k * y[w] * weigh(w); }
    for (const [w, v] of Object.entries(y)) bb += (v * weigh(w)) ** 2;
    return aa && bb ? ab / Math.sqrt(aa * bb) : null;
  };
}

// Where a film is not of such a shot: [{ from_s, to_s }]. shots: in order; seen(s): whether a shot counts; over: what lies
// over the shots there, [[from_s, to_s]].
export function unseenIn({ duration_s, shots, over = [] }, seen) {
  const out = [];
  let at = 0;
  const till = (to) => { if (to - at > STRETCH.SLIP_S) out.push([at, to]); };
  for (const s of shots) if (seen(s)) { till(s.in_s); at = Math.max(at, s.out_s); }
  till(duration_s);
  return [...out, ...over].filter(([a, b]) => b > a).sort((a, b) => a[0] - b[0])
    .reduce((all, [a, b]) => { const last = all.at(-1); if (last && a <= last[1] + STRETCH.SLIP_S) last[1] = Math.max(last[1], b); else all.push([a, b]); return all; }, [])
    .map(([from_s, to_s]) => ({ from_s, to_s }));
}
// What cut0 looked at and can say something of. A still picture stands there to be read or looked at: it is never "nothing".
const lookedAt = (s) => s.kind === 'pic' && s.known && !s.still && !s.made;
export const notLookedAt = (film) => unseenIn(film, lookedAt);

// Every moment at which something new comes: [{ at_s, what, name, until_s }]. until_s: how long it is new for.
//   shots: [{ in_s, out_s, kind, clip, known, still, made, places, people, someone, things, light, moves }]; still: a picture
//          and no clip; made: a ready-made piece stands in for it; places and people are ids, people null where nobody
//          looked for faces; things: { word: how sure }
//   songs: [{ asset, from_s, to_s, marks: [{ at_s, what }] }]; talk: [[from_s, to_s]] of the film; loud as film-shape.mjs has it
export function newThings({ duration_s, shots, songs = [], talk = [], loud = null, names = new Map(), over = [] }) {
  const out = [];
  const add = (at_s, what, name = null, until_s = at_s) => { if (at_s >= 0 && at_s < duration_s) out.push({ at_s, what, name, until_s }); };
  const alike = kindOf(shots);
  shots.forEach((s, k) => {
    const till = Math.min(s.out_s, s.in_s + STRETCH.NEW_FOR_S);
    const put = (what, name) => add(s.in_s, what, name, till);
    if (!lookedAt(s)) return;
    const lately = [];
    for (let j = k - 1; j >= 0 && shots[j].out_s > s.in_s - STRETCH.AGAIN_S; j--) lately.push(shots[j]);
    const fresh = (of) => (s[of] ?? []).find((id) => !lately.some((r) => r[of]?.includes(id)));
    const place = fresh('places');
    if (place !== undefined) put('place', names.get(place) ?? null);
    const person = fresh('people');
    if (person !== undefined) put('person', names.get(person) ?? null);
    else if (s.someone && k && !lately.some((r) => r.someone !== false && r.out_s > s.in_s - STRETCH.LEAST_S)) put('person', null);
    if (s.light && lately.some((r) => r.light) && !lately.some((r) => r.light === s.light)) put('light', s.light);
    if (!lately.some((r) => (alike(s, r) ?? 0) >= STRETCH.ALIKE || r.clip === s.clip) && Object.keys(s.things ?? {}).length) put('picture', wordOf(s, shots));
  });
  for (const { from_s, to_s } of notLookedAt({ duration_s, shots, over })) add(from_s, 'not looked at', null, to_s);
  for (const [i, song] of songs.entries()) {
    if (!songs.some((o, j) => j !== i && o.asset === song.asset && Math.abs(o.to_s - song.from_s) < 1)) add(song.from_s, 'song');
    if (!songs.some((o, j) => j !== i && o.from_s <= song.to_s + 1 && o.to_s > song.to_s)) add(song.to_s, 'song ends');
    for (const m of song.marks ?? []) if (m.at_s > song.from_s + 0.5 && m.at_s < song.to_s - 0.5) add(m.at_s, 'song turns', m.what);
  }
  const said = talk.reduce((all, [a, b]) => { const last = all.at(-1); if (last && a - last[1] < STRETCH.TALK_S) last[1] = Math.max(last[1], b); else all.push([a, b]); return all; }, []);
  for (const [a, b] of said) { add(a, 'talk'); if (b - a >= STRETCH.TALK_S) add(b, 'talk ends'); }
  steps(shots, (s) => s.out_s - s.in_s, STRETCH.PACE).forEach((k) => add(shots[k].in_s, 'pace'));
  steps(shots, movesOf, STRETCH.MOVES).forEach((k) => add(shots[k].in_s, 'movement'));
  if (loud?.values?.length) {
    const n = Math.round(STRETCH.LOUD_S / loud.step);
    const total = new Float64Array(loud.values.length + 1);
    loud.values.forEach((v, i) => { total[i + 1] = total[i] + Math.max(-50, Number.isFinite(v) ? v : -50); });
    let best = null;
    for (let i = n; i <= loud.values.length - n; i++) {
      const by = Math.abs((total[i + n] - total[i]) - (total[i] - total[i - n])) / n;
      if (by >= STRETCH.LOUD_DB) { if (!best || by > best.by) best = { by, i }; } else if (best) { add((loud.t0 ?? 0) + best.i * loud.step, 'loudness'); best = null; }
    }
    if (best) add((loud.t0 ?? 0) + best.i * loud.step, 'loudness');
  }
  return out.sort((a, b) => a.at_s - b.at_s);
}
// The cuts where what a shot is changes by so many times, each told once, where it changes the most.
function steps(shots, of, times) {
  const xs = shots.map(of);
  const n = STRETCH.SHOTS;
  const out = [];
  let best = null;
  for (let k = n; k <= xs.length - n; k++) {
    const [a, b] = [xs.slice(k - n, k), xs.slice(k, k + n)].map((l) => (l.every((x) => x > 0) ? middle(l) : NaN));
    const by = Math.max(a / b, b / a);
    if (by >= times) { if (!best || by > best.by) best = { by, k }; } else if (best) { out.push(best.k); best = null; }
  }
  if (best) out.push(best.k);
  return out;
}
// The word that says most of what a shot shows: sure, and rare in the film.
function wordOf(s, shots) {
  const most = shots.length * STRETCH.THING_SHARE;
  const found = Object.entries(s.things ?? {}).filter(([w, v]) => v >= STRETCH.THING_SURE && shots.filter((x) => x.things?.[w]).length <= Math.max(1, most));
  return found.sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
}

// The stretches of at least 20 seconds in which nothing new comes, the longest first: [{ from_s, to_s, long_s, shots,
// shot_s, clips, same }]. same: what of it is known to stay the same, as far as anything is known.
export function nothingNew(film) {
  const { duration_s, shots } = film;
  const events = newThings(film);
  const out = [];
  let from = 0;
  const till = (to) => {
    if (to - from < STRETCH.LEAST_S) return;
    const inside = shots.filter((s) => s.out_s > from + 0.05 && s.in_s < to - 0.05);
    const whole = inside.filter((s) => s.in_s >= from - 0.05 && s.out_s <= to + 0.05);
    const all = (of) => { const sets = inside.map(of); return sets.every((x) => x?.length) ? [...new Set(sets.flat())] : []; };
    const places = all((s) => s.places);
    const people = inside.every((s) => s.people !== null && s.people !== undefined) ? [...new Set(inside.flatMap((s) => s.people))] : null;
    const song = (film.songs ?? []).find((x) => x.from_s <= from + 0.5 && x.to_s >= to - 0.5) ?? null;
    out.push({
      from_s: round(from), to_s: round(to), long_s: round(to - from), shots: inside.length, shot_s: whole.length ? round(mean(whole.map((s) => s.out_s - s.in_s))) : null,
      clips: new Set(inside.map((s) => s.clip)).size,
      same: { places, people, nobody: inside.every((s) => s.someone === false), song: song?.asset ?? null, talk: (film.talk ?? []).some(([a, b]) => b > from && a < to) },
    });
  };
  for (const e of events) { till(e.at_s); from = Math.max(from, e.until_s); }
  till(duration_s);
  return out.sort((a, b) => b.long_s - a.long_s);
}

// What is seen twice: `moments`, the same moment of one clip, wherever it stands; `close`, two shots near each other that are
// of one clip or, where the pictures were compared (asked: alike(a, b)), as good as the same picture. A shot that only goes
// on after a cut in its own clip is the same shot, and not told.
export function seenTwice({ shots }, alike = () => false) {
  const pics = shots.filter((s) => s.kind === 'pic' && s.clip && s.src_out > s.src_in);
  const moments = sameMoments(pics.map((s) => ({ clip: s.clip, from: s.src_in, to: s.src_out, s })))
    .map(({ uses, from, to }) => ({ clip: uses[0].s.clip, from_s: round(from), to_s: round(to), at_s: uses.map((u) => round(u.s.in_s)).sort((a, b) => a - b), shots: uses.map((u) => u.s.index).sort((a, b) => a - b) }))
    .sort((a, b) => a.at_s[0] - b.at_s[0]);
  const close = [];
  pics.forEach((a, i) => {
    for (let j = i + 1; j < pics.length && pics[j].in_s - a.out_s <= STRETCH.CLOSE_S; j++) {
      const b = pics[j];
      if (moments.some((m) => m.shots.includes(a.index) && m.shots.includes(b.index))) continue;
      const one = a.clip === b.clip;
      if (one && j === i + 1 && Math.abs(b.src_in - a.src_out) < 0.2) continue;
      if (one || alike(a, b)) close.push({ shots: [a.index, b.index], at_s: [round(a.in_s), round(b.in_s)], one_clip: one });
    }
  });
  return { moments, close };
}

// What comes back after a long time away, the longest away first: a person, a place, a thing that few shots show, a song,
// or a clip. Each { what, id, name, first, back, away_s }, first and back { from_s, to_s, shots }: the two sides of the
// longest time away. What is seen all through the film never went away, and is not told.
export function comesBack({ duration_s, shots, songs = [], names = new Map() }) {
  const seen = new Map();
  const put = (what, id, s, name = null) => { const k = `${what}\u0000${id}`; const e = seen.get(k) ?? { what, id, name: name ?? names.get(id) ?? null, at: [] }; e.at.push(s); seen.set(k, e); };
  const often = new Map();
  for (const s of shots) for (const [w, v] of Object.entries(s.things ?? {})) if (v >= STRETCH.THING_SURE) often.set(w, (often.get(w) ?? 0) + 1);
  for (const s of shots) {
    const at = { from_s: s.in_s, to_s: s.out_s, shots: [s.index] };
    for (const id of s.people ?? []) put('person', id, at);
    for (const id of s.places ?? []) put('place', id, at);
    for (const [w, v] of Object.entries(s.things ?? {})) if (v >= STRETCH.THING_SURE && often.get(w) <= Math.max(2, shots.length * STRETCH.THING_SHARE)) put('thing', w, at, w);
    if (s.kind === 'pic' && s.clip) put('clip', s.clip, at);
  }
  for (const x of songs) put('song', x.asset, { from_s: x.from_s, to_s: x.to_s, shots: [] });
  const least = Math.max(STRETCH.AWAY_S, duration_s * STRETCH.AWAY_OF);
  const found = [];
  for (const { what, id, name, at } of seen.values()) {
    const blocks = [];
    for (const x of at.sort((a, b) => a.from_s - b.from_s)) {
      const last = blocks.at(-1);
      if (last && x.from_s - last.to_s < STRETCH.TOGETHER_S) { last.to_s = Math.max(last.to_s, x.to_s); last.shots = [...last.shots, ...x.shots]; } else blocks.push({ ...x });
    }
    const share = at.reduce((n, x) => n + x.to_s - x.from_s, 0) / duration_s;
    if (blocks.length < 2 || (what !== 'song' && share > STRETCH.SHARE)) continue;
    const gaps = blocks.slice(1).map((b, i) => ({ first: blocks[i], back: b, away_s: b.from_s - blocks[i].to_s })).sort((a, b) => b.away_s - a.away_s);
    if (gaps[0].away_s < least) continue;
    found.push({ what, id, name, ...gaps[0], share, times: blocks.length });
  }
  // Two shots tell one return, whatever else is in both of them: the one that is most itself. A place is where many things are.
  const RANK = { person: 0, clip: 1, thing: 2, place: 3, song: 4 };
  const out = [];
  const near = (a, b) => Math.abs(a.from_s - b.from_s) < STRETCH.TOGETHER_S;
  for (const f of found.sort((a, b) => a.times - b.times || RANK[a.what] - RANK[b.what] || b.away_s - a.away_s)) if (!out.some((o) => near(o.first, f.first) && near(o.back, f.back))) out.push(f);
  const side = (x) => ({ from_s: round(x.from_s), to_s: round(x.to_s), shots: x.shots });
  return out.slice(0, STRETCH.BACK_MOST).map(({ what, id, name, first, back, away_s }) => ({ what, id, name, first: side(first), back: side(back), away_s: round(away_s) })).sort((a, b) => b.away_s - a.away_s);
}
