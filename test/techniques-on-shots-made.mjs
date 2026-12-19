// Made-up versions for the techniques cut0 finds by itself (src/techniques.mjs): a small way to write
// a version down, and many of them drawn at random with what each really holds. All of it is made up.
export const FPS = 25;
export const F = 1 / FPS;

// Numbers that look random and are the same every time.
export function seeded(seed) {
  let a = seed >>> 0;
  const next = () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const between = (x, y) => x + (y - x) * next();
  return {
    next, between, frames: (x, y) => Math.round(between(x, y) * FPS) * F, whole: (x, y) => Math.floor(between(x, y + 1)), pick: (list) => list[Math.floor(next() * list.length)],
    bell: (s) => s * Math.sqrt(-2 * Math.log(1 - next())) * Math.cos(2 * Math.PI * next()),
  };
}

// How the camera moves in a clip, one look a second: moves(t) gives [x, y] as shares of the frame a second.
export const looks = (moves, { seconds = 200, change = () => 0.2 } = {}) => ({ frames: Array.from({ length: seconds }, (_, i) => ({ t: i + 0.5, moves: moves(i + 0.5), grow: 0, change: change(i + 0.5) })) });
export const STANDS = looks(() => [0.01, -0.005]);
export const pans = (x, y = 0) => looks(() => [x, y]);

// A version from its shots, each { clip, len, in, lead, trail, sound: false, off: true, more }: lead is
// how long its sound comes before its picture, trail how long it goes on after it.
export function version(list, { songs = [], joins = [], over = [], look = {}, titles = [], opening = false, edges = [], sounds = null, fps = FPS } = {}) {
  let t = 0;
  const shots = list.map((s, i) => {
    const at = t;
    t = Math.round((t + s.len) * 1e6) / 1e6;
    return { n: i + 1, at, end: t, lane: 0, kind: 'clip', clip: s.clip, in: s.in ?? 0, still: false, held: false, retimed: false, speed: null, look: '', taken: null, mixed: false, ...s.more };
  });
  const own = list.flatMap((s, i) => (s.sound === false ? [] : [{ clip: s.clip, at: shots[i].at - (s.lead ?? 0), end: shots[i].end + (s.trail ?? 0), in: (s.in ?? 0) - (s.lead ?? 0), retimed: false, held: !!s.more?.held, off: !!s.off }]));
  return {
    fps, frame: 1 / fps, shots, joins, titles, opening, edges, sounds: sounds ?? own,
    over: over.map((o) => ({ lane: 1, kind: 'clip', in: 0, still: false, held: false, retimed: false, speed: null, look: '', taken: null, mixed: false, ...o })),
    songs: songs.map((s) => ({ id: 'song', at: 0, end: t, beats: [], downbeats: [], marks: [], ...s })),
    heard: (s) => !s.off, look: (clip) => (clip in look ? look[clip] : STANDS),
  };
}
export const beatsAt = (bpm, seconds, from = 0) => Array.from({ length: Math.floor(((seconds - from) * bpm) / 60) + 1 }, (_, i) => from + (i * 60) / bpm);
