// Who is speaking, where the pictures settle it: the face whose mouth moves with the words.
//
// A turn of speech has a number that is good within its clip alone (speaker-1), and a face has a group (person_key).
// The two are linked only where one face is seen through the turn, how far its lips are apart follows how loud the
// words are, beat by beat, closer than it follows them at any other place of the same turn, and the mouth of no other
// face in the picture does. Everything else is not known, and says why: somebody behind the camera, a person who
// listens, two who laugh. That a face is in the picture while there is speech proves nothing.
//
// Measured: moves_with is how close the two follow each other (a correlation, 1 at the most), by_chance how often the
// same mouth follows the same words as closely when they are laid on another place of the turn.
import { ffmpeg, inputOf } from './media.mjs';

// A turn has to be this long for its own mouth to be compared, and all that is compared of one voice this long together.
const TURN_S = 1.2;
const ALL_S = 4;
// The most speech of one clip that is looked at, the longest turns first, and the most of one turn.
const MOST_S = 90;
const MOST_TURN_S = 20;
// How much of a turn a face has to be seen in, and from how much on another one counts as seen with it.
const SEEN = 0.7;
const ALSO = 0.15;
// How close mouth and words have to follow each other, and how far behind every other mouth has to be.
// The shorter what is compared, the closer it has to be: two rhythms run together for a few seconds by themselves.
const moves = (s) => (s >= 8 ? 0.35 : 0.55 - (0.2 * (s - ALL_S)) / (8 - ALL_S));
const CHANCE = 0.01;
// How much of that each turn by itself has to hold to: a voice's number may be given to two people, and what was
// compared of the one says nothing of the other.
const ITSELF = 0.6;
const ALSO_CHANCE = 0.1; // up to here another mouth may be speaking too
const APART = 0.2;
// Lips that move less than this share of the face's height do not speak: how much a still mouth is misread by.
const STILL = 0.012;
const PLACES = 199; // the other places the words are laid on
const LAGS = [-2, -1, 0, 1, 2]; // frames a mouth may be ahead of its sound, or behind
const RATE = 8000;

const mean = (a) => a.reduce((n, x) => n + x, 0) / a.length;
const round2 = (x) => Math.round(x * 100) / 100;
const same = (a, b) => { const w = Math.min(a[0] + a[2], b[0] + b[2]) - Math.max(a[0], b[0]); const h = Math.min(a[1] + a[3], b[1] + b[3]) - Math.max(a[1], b[1]); return w > 0 && h > 0 ? (w * h) / (a[2] * a[3] + b[2] * b[3] - w * h) : 0; };

// The faces of the frames, each followed from frame to frame by where it is: [{ at: Map(frame index, open), boxes }].
function follow(frames) {
  const tracks = [];
  frames.forEach((f, i) => {
    const free = new Set(tracks);
    for (const face of [...f.faces].sort((a, b) => b.box[3] - a.box[3])) {
      if (!(face.sure >= 0.5) || Math.abs(face.yaw ?? 0) > 1) continue;
      const best = [...free].map((t) => [t, same(t.box, face.box)]).sort((a, b) => b[1] - a[1])[0];
      let t = best && best[1] >= 0.3 ? best[0] : null;
      if (!t) { t = { at: new Map(), boxes: new Map() }; tracks.push(t); }
      free.delete(t);
      t.box = face.box;
      t.at.set(i, face.open);
      t.boxes.set(i, face.box);
    }
  });
  return tracks;
}
// Ups and downs alone: what is there less what is there on average around it, in steps of its own size.
function beats(list, half) {
  const smooth = list.map((_, i) => mean(list.slice(Math.max(0, i - 1), i + 2)));
  const flat = smooth.map((x, i) => x - mean(smooth.slice(Math.max(0, i - half), i + half + 1)));
  const size = Math.sqrt(mean(flat.map((x) => x * x)));
  return size > 1e-9 ? flat.map((x) => x / size) : flat.map(() => 0);
}
const spread = (list) => { const m = mean(list); return Math.sqrt(mean(list.map((x) => (x - m) ** 2))); };
// How close mouths follow words over some turns, the words moved on by `by` frames in each: the best of the few lags.
const closeness = (pairs, by) => Math.max(...LAGS.map((lag) => closenessAt(pairs, by, lag)));
function closenessAt(pairs, by, lag) {
  let sum = 0;
  let n = 0;
  pairs.forEach(({ mouth, words }, k) => { const l = words.length; for (let i = 0; i < l; i++) { sum += mouth[i] * words[(((i + by[k] + lag) % l) + l) % l]; n++; } });
  return sum / n;
}
// The same numbers each time it is asked.
function dice(seed) { let s = seed >>> 0; return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 2 ** 32; }; }

// turns: [{ in_s, out_s, speaker }]. frames: [{ t, faces: [{ box, open, sure, yaw? }] }], also those with no face, in order.
// loud: how loud the words are at each of the frames, in dB. fps: how many frames a second. For each turn
// { in_s, out_s, speaker, face: { t, box } | null, moves_with?, by_chance?, why? }.
export function linkTurns({ turns, frames, loud, fps }) {
  const tracks = follow(frames);
  const half = Math.round(fps);
  const top = Math.max(...loud.filter(Number.isFinite), -120);
  const level = loud.map((x) => Math.max(Number.isFinite(x) ? x : -120, top - 35));
  const inside = (turn) => frames.flatMap((f, i) => (f.t >= turn.in_s && f.t < turn.out_s ? [i] : []));
  const out = turns.map((t) => ({ in_s: t.in_s, out_s: t.out_s, speaker: t.speaker, face: null, at: inside(t) }));
  const share = (track, at) => at.filter((i) => track.at.has(i)).length / at.length;
  for (const speaker of new Set(turns.map((t) => t.speaker))) {
    const mine = out.filter((t) => t.speaker === speaker);
    const long = mine.filter((t) => t.at.length >= TURN_S * fps);
    const looked = tracks.map((track) => {
      const on = long.filter((t) => share(track, t.at) >= SEEN);
      const pairs = on.map((t) => {
        // Where the face is lost for a frame or two its mouth stays as it was.
        let last = track.at.get(t.at.find((i) => track.at.has(i)));
        const mouth = t.at.map((i) => (last = track.at.get(i) ?? last));
        return { mouth: beats(mouth, half), words: beats(t.at.map((i) => level[i]), half), moves: spread(mouth) };
      });
      const all = pairs.reduce((n, p) => n + p.mouth.length, 0);
      if (all < ALL_S * fps) return { track, on, moves_with: null };
      const moves_with = closeness(pairs, pairs.map(() => 0));
      const roll = dice(all);
      const near = Math.round(fps / 2);
      let as_close = 0;
      for (let k = 0; k < PLACES; k++) if (closeness(pairs, pairs.map(({ mouth }) => near + Math.floor(roll() * (mouth.length - 2 * near)))) >= moves_with) as_close++;
      // The turns in which this mouth does not go with the words, whatever it does in the others of that voice.
      const lag = LAGS.find((l) => closenessAt(pairs, pairs.map(() => 0), l) === moves_with);
      const not = on.filter((_, k) => pairs[k].moves < STILL || closenessAt([pairs[k]], [0], lag) < ITSELF * moves_with);
      return { track, on, not, moves_with, long_s: all / fps, by_chance: (as_close + 1) / (PLACES + 1), still: mean(pairs.map((p) => p.moves)) < STILL };
    });
    const speaks = (x) => x.moves_with !== null && !x.still && x.moves_with >= moves(x.long_s) && x.by_chance <= CHANCE;
    const may = looked.filter(speaks);
    for (const t of mine) {
      const there = looked.filter((x) => t.at.length && share(x.track, t.at) >= ALSO);
      const it = there.find((x) => speaks(x) && share(x.track, t.at) >= SEEN);
      const other = it && (may.some((x) => x !== it && x.on.some((o) => it.on.includes(o))) || there.some((x) => x !== it && x.moves_with !== null && !x.still && (x.by_chance <= ALSO_CHANCE || x.moves_with > it.moves_with - APART)));
      if (it && !other && it.not.includes(t)) t.why = 'the mouth that is seen does not move with the words';
      else if (it && !other && it.on.includes(t)) {
        const i = t.at.filter((k) => it.track.at.has(k))[Math.floor(t.at.length / 3)] ?? t.at.find((k) => it.track.at.has(k));
        Object.assign(t, { face: { t: frames[i].t, box: it.track.boxes.get(i) }, moves_with: round2(it.moves_with), by_chance: it.by_chance });
      } else {
        t.why = !there.length ? 'no face is seen' : other ? 'more than one mouth moves' : it || there.every((x) => x.moves_with === null) ? 'too short, or seen too little, to tell' : 'the mouth that is seen does not move with the words';
      }
    }
  }
  return out.map(({ at: _at, ...t }) => t);
}

// How loud the voices of a sound are at some times of it, in dB, from the samples between them alone.
export function loudAt(pcm, from, times, fps) {
  const half = Math.round(RATE / fps / 2) + 1;
  return times.map((t) => {
    const mid = Math.round((t - from) * RATE);
    const [a, b] = [Math.max(0, mid - half), Math.min(pcm.length, mid + half)];
    let sum = 0;
    for (let i = a; i < b; i++) sum += pcm[i] * pcm[i];
    return b > a && sum > 0 ? 10 * Math.log10(sum / (b - a)) : -120;
  });
}
// The sound of a span with what is below and above a voice left out, as samples from -1 to 1.
async function voiceOf(file, stream, [a, b]) {
  const parts = [];
  await ffmpeg(['-nostdin', '-hide_banner', '-loglevel', 'error', '-ss', String(a), '-t', String(b - a), ...inputOf(file), '-map', `0:a:${stream}`, '-af', `highpass=f=200,lowpass=f=3400,aresample=${RATE}:first_pts=0`, '-ac', '1', '-ar', String(RATE), '-f', 's16le', '-'], { onData: (d) => parts.push(d) });
  const buf = Buffer.concat(parts);
  return Float32Array.from({ length: buf.length >> 1 }, (_, i) => buf.readInt16LE(i * 2) / 32768);
}
// The stretches of the turns that are looked at.
function spansOf(turns) {
  const out = [];
  let left = MOST_S;
  for (const t of [...turns].sort((a, b) => b.out_s - b.in_s - (a.out_s - a.in_s))) {
    const long = Math.min(t.out_s - t.in_s, MOST_TURN_S, left);
    if (long < TURN_S) continue;
    out.push({ ...t, out_s: t.in_s + long, whole: t.out_s });
    left -= long;
  }
  return out.sort((a, b) => a.in_s - b.in_s);
}
// Measured on a clip: which face says each of its turns. file: what is looked at, sound: what is listened to.
export async function speakingFaces(extractor, { file, sound = file, stream = 0, turns }) {
  const spans = spansOf(turns);
  if (!spans.length) return [];
  const { frames, fps } = await extractor.mouths(file, spans.map((t) => [t.in_s, t.out_s]));
  const all = [];
  const loud = [];
  for (const t of spans) {
    const times = Array.from({ length: Math.ceil((t.out_s - t.in_s) * fps) }, (_, i) => t.in_s + i / fps);
    // The frame nearest to each time: those of the clip fall between them.
    let k = 0;
    const near = (at) => { while (k + 1 < frames.length && Math.abs(frames[k + 1].t - at) <= Math.abs(frames[k].t - at)) k++; return Math.abs((frames[k]?.t ?? Infinity) - at) <= 0.75 / fps ? frames[k].faces : []; };
    all.push(...times.map((at) => ({ t: at, faces: near(at) })));
    loud.push(...loudAt(await voiceOf(sound, stream, [t.in_s, t.out_s]), t.in_s, times, fps));
  }
  return linkTurns({ turns: spans, frames: all, loud, fps }).map((t, i) => ({ ...t, out_s: spans[i].whole }));
}

// ---------- what was measured, for who reads it ----------

// Who says each turn of a film's speech, as the pictures settle it: by clip, [{ in_s, out_s, speaker, person_key | null,
// moves_with?, by_chance?, why? }]. Only turns that were measured, as the speech is known now. clusters: the groups of faces
// this reader may have (faces.mjs).
export function speakersOf(store, project, clusters) {
  const newest = (name) => {
    const out = new Map();
    for (const r of store.db.prepare('SELECT asset, run, in_s, out_s, value FROM observations WHERE project = ? AND name = ? AND asset IS NOT NULL AND in_s IS NOT NULL ORDER BY event DESC').all(project, name)) {
      const of = out.get(r.asset);
      if (!of) out.set(r.asset, { run: r.run, rows: [r] }); else if (of.run === r.run) of.rows.push(r);
    }
    return out;
  };
  const measured = newest('speech.face');
  if (!measured.size) return new Map();
  const turns = newest('speech.turn');
  const seen = new Map();
  for (const c of clusters) for (const a of c.appearances ?? []) if (Array.isArray(a.box)) { if (!seen.has(a.asset)) seen.set(a.asset, []); seen.get(a.asset).push({ t: Number(a.t) || 0, box: a.box, person_key: c.person_key }); }
  const groupOf = (asset, face, turn) => {
    const near = (seen.get(asset) ?? []).filter((a) => a.t > turn.in_s - 0.6 && a.t < turn.out_s + 0.6 && same(a.box, face.box) >= 0.3).sort((a, b) => Math.abs(a.t - face.t) - Math.abs(b.t - face.t));
    // Where that place in the picture is two people's within the turn, it is no longer sure which.
    return near.length && near.every((a) => a.person_key === near[0].person_key) ? near[0].person_key : null;
  };
  const out = new Map();
  for (const [asset, { rows }] of measured) {
    const now = turns.get(asset)?.rows ?? [];
    const list = rows.flatMap((r) => {
      const { speaker, face, ...how } = JSON.parse(r.value);
      if (!now.some((t) => Math.abs(t.in_s - r.in_s) < 0.05 && Math.abs(t.out_s - r.out_s) < 0.05 && JSON.parse(t.value).speaker === speaker)) return [];
      const person_key = face ? groupOf(asset, face, r) : null;
      return [{ in_s: r.in_s, out_s: r.out_s, speaker, person_key, ...(face && !person_key ? { why: 'its face is in no group' } : how) }];
    });
    if (list.length) out.set(asset, list.sort((a, b) => a.in_s - b.in_s));
  }
  return out;
}
