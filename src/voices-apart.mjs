// Which lines of a clip are said by one voice and which by another, with no name for any of them: speaker-1 is the first that
// is heard. Nothing is learned about a person and nothing is kept: it is told from the sound of this one clip alone.
//
//   voicesApart(sounds, lines) -> the voice of each line, 'speaker-1' ...
//
// sounds: the same stretches twice, as they are and as the voice alone (AUSoundIsolation), each a list of
// { samples, rate: 16000, offset }. In a room the first says more, in wind and traffic the second, and under music only the second
// says anything: what plays is another thing at each line, and makes each a voice of its own. lines: for each line of the
// recogniser its words, [[in_s, out_s]]. It begins a new line where another one begins to talk: of the changes of voice
// that were looked for within a line, next to none was one.
//
// Each hundredth of a second is 19 numbers that say what the mouth and the throat are like (mel cepstra). A line is a cloud of
// them, and two clouds are of one voice where one cloud says nearly as much as the two (the Bayesian information criterion of
// Chen and Gopalakrishnan, 1998). How much less it says of two stretches of one person was measured, by how long they are, on
// meetings of eight people and on made voices in rooms, wind and streets: that is the measure here.
const WINDOW = 400, HOP = 160, N = 512, BANDS = 26, SIZE = 19;
const FPS = 100;
// What two stretches of one voice are apart, and what two of two voices are, by the seconds they have together, and where
// between the two one voice becomes another. A cloud is never thinner than FLOOR in any direction.
const SAME = (s) => 230 + 115 * s ** 0.5; const OTHER = (s) => 230 + 200 * s ** 0.87; const BETWEEN = 0.67;
const FLOOR = 0.4;
// What is shorter than this altogether ("Yes.") is no voice of its own: it goes to the one it is most like.
const LEAST_S = 1;
// And in a long talk, whoever says less than so much of it: of the 15 and 12 voices that were told in two meetings of four, all but
// 6 and 3 were a word or two of somebody who talks elsewhere, coughing, laughing or far from the microphone. Nobody who talks for
// LEAST_MOST_S altogether is taken for another by this.
const LEAST_SHARE = 0.02; const LEAST_MOST_S = 12;
// The two halves of a line of HALVES_S or more are one voice. Where they are further apart in the sound as it is than in the voice
// alone by MOVES, in the middle line of a clip, what is around changes all the time: 2.7 to 7.2 in music, -2.1 to 1.8 without.
const HALVES_S = 1.6; const MOVES = 2;
// They say too how much one voice changes in this very clip, as the camera goes about and the wind blows: two voices have to be
// further apart than OWN of the lines are from themselves. On 24 clips filmed by hand 19 of 42 lines cut in two were taken for two people
// without it, 14 with it; in meetings, where nothing moves, it changes next to nothing. With 0.9 four people of one meeting became one.
const OWN = 0.75; const FURTHEST = 1.6;
// How much of the steady noise of the clip is taken off each band, and what is left of it at the least.
const NOISE = 0.15; const LEFT = 0.05;

// ---------- the numbers of each hundredth of a second ----------
const TURN = (() => { const cos = new Float64Array(N / 2), sin = new Float64Array(N / 2); for (let i = 0; i < N / 2; i++) { cos[i] = Math.cos(2 * Math.PI * i / N); sin[i] = -Math.sin(2 * Math.PI * i / N); } return { cos, sin }; })();
const SWAP = (() => { const r = new Uint16Array(N); for (let i = 0, j = 0; i < N; i++) { r[i] = j; let b = N >> 1; for (; j & b; b >>= 1) j ^= b; j ^= b; } return r; })();
function spectrum(re, im) {
  for (let i = 0; i < N; i++) { const j = SWAP[i]; if (i < j) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; } }
  for (let len = 2, step = N / 2; len <= N; len <<= 1, step >>= 1) for (let i = 0; i < N; i += len) for (let k = 0, w = 0; k < len / 2; k++, w += step) {
    const u = i + k, v = u + len / 2; const xr = re[v] * TURN.cos[w] - im[v] * TURN.sin[w], xi = re[v] * TURN.sin[w] + im[v] * TURN.cos[w];
    re[v] = re[u] - xr; im[v] = im[u] - xi; re[u] += xr; im[u] += xi;
  }
}
const MEL = (() => {
  const mel = (f) => 2595 * Math.log10(1 + f / 700), hz = (m) => 700 * (10 ** (m / 2595) - 1); const [a, b] = [mel(80), mel(7600)];
  const at = Array.from({ length: BANDS + 2 }, (_, i) => hz(a + (b - a) * i / (BANDS + 1)) * N / 16000);
  return Array.from({ length: BANDS }, (_, m) => { const w = []; for (let k = Math.ceil(at[m]); k < at[m + 2]; k++) w.push([k, k < at[m + 1] ? (k - at[m]) / (at[m + 1] - at[m]) : (at[m + 2] - k) / (at[m + 2] - at[m + 1])]); return w; });
})();
const COS = Array.from({ length: SIZE }, (_, c) => Float64Array.from({ length: BANDS }, (_, m) => Math.sqrt(2 / BANDS) * Math.cos(Math.PI * (c + 1) * (m + 0.5) / BANDS)));
const HAMMING = Float64Array.from({ length: WINDOW }, (_, i) => 0.54 - 0.46 * Math.cos(2 * Math.PI * i / (WINDOW - 1)));

// The stretches of a clip one after another: { n, x, at }, at giving the number of the frame a second of the clip falls into.
export function framesOf(stretches, { noise = false } = {}) {
  const lengths = stretches.map((s) => Math.max(0, Math.floor((s.samples.length - WINDOW) / HOP) + 1)); const n = lengths.reduce((a, b) => a + b, 0); const power = new Float32Array(n * BANDS); const re = new Float64Array(N), im = new Float64Array(N); let row = 0;
  for (const [i, { samples }] of stretches.entries()) for (let k = 0; k < lengths[i]; k++, row++) {
    re.fill(0); im.fill(0); const o = k * HOP; for (let j = 0; j < WINDOW; j++) re[j] = (samples[o + j] - 0.97 * (o + j ? samples[o + j - 1] : 0)) * HAMMING[j];
    spectrum(re, im); for (let m = 0; m < BANDS; m++) { let p = 0; for (const [b, w] of MEL[m]) p += w * (re[b] * re[b] + im[b] * im[b]); power[row * BANDS + m] = p; }
  }
  const quiet = new Float64Array(BANDS); if (noise && n) for (let m = 0; m < BANDS; m++) quiet[m] = Float32Array.from({ length: n }, (_, k) => power[k * BANDS + m]).sort()[Math.floor(n * NOISE)];
  const x = new Float32Array(n * SIZE); const e = new Float64Array(BANDS);
  for (let k = 0; k < n; k++) { for (let m = 0; m < BANDS; m++) { const p = power[k * BANDS + m]; e[m] = Math.log(Math.max(p - quiet[m], LEFT * p) + 1e-9); } for (let c = 0; c < SIZE; c++) { let v = 0; for (let m = 0; m < BANDS; m++) v += COS[c][m] * e[m]; x[k * SIZE + c] = v; } }
  const begins = []; lengths.reduce((a, b, i) => { begins[i] = a; return a + b; }, 0);
  return { n, x, at(t) { let i = 0; while (i + 1 < stretches.length && stretches[i + 1].offset <= t) i++; return stretches.length ? begins[i] + Math.max(0, Math.min(lengths[i], Math.round((t - stretches[i].offset) * FPS))) : 0; } };
}

// ---------- clouds ----------
function cloud(f, spans) {
  const s = new Float64Array(SIZE), ss = new Float64Array(SIZE * SIZE); let n = 0;
  for (const [a, b] of spans) for (let k = a; k < b; k++) { n++; const o = k * SIZE; for (let i = 0; i < SIZE; i++) { const v = f.x[o + i]; s[i] += v; for (let j = 0; j <= i; j++) ss[i * SIZE + j] += v * f.x[o + j]; } }
  return { n, s, ss };
}
const joined = (a, b) => ({ n: a.n + b.n, s: a.s.map((v, i) => v + b.s[i]), ss: a.ss.map((v, i) => v + b.ss[i]) });
// The logarithm of the room a cloud takes up.
function sizeOf({ n, s, ss }) {
  const L = new Float64Array(SIZE * SIZE); let size = 0;
  for (let i = 0; i < SIZE; i++) for (let j = 0; j <= i; j++) { let v = (ss[i * SIZE + j] - s[i] * s[j] / n) / n + (i === j ? FLOOR : 0); for (let k = 0; k < j; k++) v -= L[i * SIZE + k] * L[j * SIZE + k]; if (i === j) { L[i * SIZE + i] = Math.sqrt(Math.max(1e-6, v)); size += 2 * Math.log(L[i * SIZE + i]); } else L[i * SIZE + j] = v / L[j * SIZE + j]; }
  return size;
}
const sized = (g) => (g.size ??= g.n ? sizeOf(g) : 0);
const apart = (a, b) => { const c = joined(a, b); return 0.5 * (c.n * sized(c) - a.n * sized(a) - b.n * sized(b)); };
// How far the two halves of each longer line are apart.
function halvesOf(lines, clouds, by) {
  const long = (w) => w.reduce((a, [x, y]) => a + y - x, 0);
  return lines.filter((w) => w.length > 1 && long(w) >= HALVES_S).map((w) => { let k = 1; while (k < w.length - 1 && long(w.slice(0, k + 1)) <= long(w) / 2) k++; return by(clouds(w.slice(0, k)), clouds(w.slice(k))); });
}
// Whether what is around a voice is another thing from moment to moment, as music is.
function movesAround(halves) {
  const middle = (l) => l.sort((a, b) => a - b)[Math.floor(l.length / 2)];
  return halves.length > 0 && middle(halves.map((d) => d[0])) - middle(halves.map((d) => d[1])) > MOVES;
}

// ---------- people ----------
export function voicesApart(sounds, lines) {
  const rows = sounds.filter((s) => s?.length).map((s, i) => framesOf(s, { noise: i === 0 }));
  const clouds = (words) => rows.map((f) => cloud(f, words.map(([a, b]) => { const from = Math.min(f.n - 1, f.at(a)); return [from, Math.min(f.n, Math.max(from + 1, f.at(b) - 2))]; })));
  const name = (list) => { const seen = new Map(); return list.map((k) => { if (!seen.has(k)) seen.set(k, `speaker-${seen.size + 1}`); return seen.get(k); }); };
  if (!rows.length || !rows[0].n) return name(lines.map(() => 0));
  const by = (a, b) => { const s = a[0].n * b[0].n / (a[0].n + b[0].n) / FPS; return rows.map((_, r) => (apart(a[r], b[r]) - SAME(s)) / (OTHER(s) - SAME(s) + 40)); };
  const mean = (l) => l.reduce((a, b) => a + b, 0) / l.length; const halves = halvesOf(lines, clouds, by); const from = rows.length > 1 && movesAround(halves) ? 1 : 0;
  const own = halves.map((d) => mean(d.slice(from))).sort((a, b) => a - b); const edge = own.length ? Math.min(FURTHEST, Math.max(BETWEEN, own[Math.min(own.length - 1, Math.floor(own.length * OWN))])) : BETWEEN;
  const far = (a, b) => mean(by(a.g, b.g).slice(from)) - edge;
  // The two nearest become one, until no two are near enough.
  let id = 0; let groups = lines.flatMap((words, i) => (words.length ? [{ id: id++, lines: [i], g: clouds(words), to: new Map() }] : []));
  const seek = (c) => { c.near = null; c.d = Infinity; for (const o of groups) if (o !== c) { const d = c.to.get(o.id); if (d < c.d) { c.d = d; c.near = o; } } };
  groups.forEach((a, i) => { for (let j = 0; j < i; j++) { const d = far(a, groups[j]); a.to.set(groups[j].id, d); groups[j].to.set(a.id, d); } }); groups.forEach(seek);
  const merge = (a, b) => {
    const c = { id: id++, lines: [...a.lines, ...b.lines], g: a.g.map((g, r) => joined(g, b.g[r])), to: new Map() }; groups = groups.filter((x) => x !== a && x !== b);
    for (const o of groups) { const d = far(o, c); o.to.set(c.id, d); c.to.set(o.id, d); }
    groups.push(c); for (const o of groups) if (o === c || o.near === a || o.near === b) seek(o); else if (o.to.get(c.id) < o.d) { o.d = o.to.get(c.id); o.near = c; }
  };
  for (;;) { let a = null; for (const c of groups) if (c.d < 0 && (!a || c.d < a.d)) a = c; if (!a) break; merge(a, a.near); }
  const least = FPS * Math.max(LEAST_S, Math.min(LEAST_MOST_S, LEAST_SHARE * groups.reduce((n, c) => n + c.g[0].n, 0) / FPS));
  for (;;) { let a = null; for (const c of groups) if (c.g[0].n < least && c.near && (!a || c.g[0].n < a.g[0].n)) a = c; if (!a) break; merge(a, a.near); }
  const who = new Array(lines.length).fill(-1); for (const [k, c] of groups.entries()) for (const i of c.lines) who[i] = k;
  // A line of which no word has a time has the voice of the one before it.
  who.forEach((k, i) => { if (k < 0) who[i] = i ? who[i - 1] : 0; });
  return name(who);
}

// The turns of a talk: a voice goes on until another one is heard, or nobody for so long. lines: [{ t, t_end, speaker, words }].
const TURN_PAUSE_S = 1.5;
export function turnsOf(lines) {
  const out = [];
  for (const l of lines) { const last = out.at(-1); if (last && last.speaker === l.speaker && l.t <= last.t_end + TURN_PAUSE_S) { last.t_end = Math.max(last.t_end, l.t_end); last.words_count += l.words?.length ?? 0; } else out.push({ speaker: l.speaker, t: l.t, t_end: l.t_end, words_count: l.words?.length ?? 0 }); }
  return out;
}
