// A song in the words a cutter needs, from numbers alone: where somebody sings and where they rest, where the whole band is in at full
// force, where it stops for a moment, where the song can be left. And of any second of it: how long until the next of these.
//
//   heardIn(raw)                 what `cut0-voice song` gives, as it is kept: { step, seconds, mix, voice, windows }
//   cutterMap(heard, known)      the map. known: what else was measured of a file (song-maps.mjs), nothing of a page
//                                a line of singing has end: 'likely' or 'perhaps' where its end is less sure than that somebody sings
//   laterBy(map, d)              the same with every second later by d
//   atSecond(map, t)             what comes after a second of it, and how soon
//   hushedAt(heard, t)           whether it has fallen silent by itself by then
//
// Levels are RMS in dB, every 0.05 s, of the whole sound and of the voice taken out of it (AUSoundIsolation). Where this Mac
// took no voice out, singing is only guessed at from what SoundAnalysis takes each second for, and says so. No word that is sung is
// understood, shown or kept.
const r2 = (x) => Math.round(x * 100) / 100; const r1 = (x) => Math.round(x * 10) / 10;
const FLOOR = -90; const DB = (x) => 10 * Math.log10(x + 1e-12); const POW = (d) => 10 ** (d / 10);
const isNum = Number.isFinite;

export function heardIn(raw) {
  const tidy = (list) => list.map((v) => (isNum(v) ? Math.max(FLOOR, r1(v)) : null));
  return { step: raw.step, seconds: r2(raw.seconds), mix: tidy(raw.mix), voice: Array.isArray(raw.voice) ? tidy(raw.voice) : null, windows: (raw.windows ?? []).filter(([, sing, talk]) => sing >= 0.1 || talk >= 0.1).map(([t, sing, talk]) => [r2(t), r2(sing), r2(talk)]) };
}
// The same with nothing known of some seconds of it, as where a part of the song is held back.
export function withoutParts(heard, parts) {
  if (!parts?.length) return heard; const inside = (t, d) => parts.some(([a, b]) => t < b && t + d > a);
  const cut = (list) => list && list.map((v, i) => (inside(i * heard.step, heard.step) ? null : v));
  return { ...heard, mix: cut(heard.mix), voice: cut(heard.voice), windows: heard.windows.filter(([t]) => !inside(t, 1)) };
}

// The mean level from a to b in dB; null where nothing of it is known.
function levelsOf(list, step) {
  const sum = new Float64Array(list.length + 1); const n = new Int32Array(list.length + 1);
  list.forEach((v, i) => { sum[i + 1] = sum[i] + (v === null ? 0 : POW(v)); n[i + 1] = n[i] + (v === null ? 0 : 1); });
  return (a, b) => { const i = Math.max(0, Math.min(list.length, Math.round(a / step))); const j = Math.max(i, Math.min(list.length, Math.round(b / step))); return n[j] > n[i] ? DB((sum[j] - sum[i]) / (n[j] - n[i])) : null; };
}
const share = (list, p) => { const s = Float64Array.from(list).sort(); return s.length ? s[Math.min(s.length - 1, Math.floor(s.length * p))] : null; };

// ---------- the voice ----------

// Set on made songs with a voice laid over them (test/song-cutter.test.mjs). A line is what is sung in one breath: a rest of REST_S ends it.
const VOICE = Object.freeze({ under_mix: 20, under_loud: 24, near_mix: 12, near_loud: 14, least_s: 0.3, breath_s: 0.15, soft: 40, soft_s: 0.15 });
export const REST_S = 0.35;
const LINE_SURE = 0.3; // how sure SoundAnalysis is of a voice in the same seconds, for a line to be sure
function linesByVoice({ step, mix, voice, windows }) {
  const clear = []; voice.forEach((v, i) => { if (v !== null && mix[i] !== null && v - mix[i] > -15 && v > -60) clear.push(v); });
  if (clear.length * step < 1) return [];
  const loud = share(clear, 0.8); const on = voice.map((v, i) => v !== null && mix[i] !== null && v > Math.max(loud - VOICE.under_loud, -60) && v - mix[i] > -VOICE.under_mix);
  const runs = []; on.forEach((is, i) => { if (!is) return; const last = runs.at(-1); if (last && i - last[1] < 1.5) last[1] = i; else runs.push([i, i]); });
  const lines = []; for (const [a, b] of runs) { const last = lines.at(-1); if (last && (a - last.b - 1) * step < REST_S - 1e-6) { if ((a - last.b - 1) * step >= VOICE.breath_s - 1e-6) last.breaths.push(r2((last.b + 1) * step)); last.b = b; } else lines.push({ a, b, breaths: [] }); }
  // A word may begin with a breath of sound that is no voice yet.
  for (const [k, l] of lines.entries()) { const least = Math.max(l.a - Math.round(VOICE.soft_s / step), k ? lines[k - 1].b + 2 : 0); while (l.a > least && voice[l.a - 1] !== null && voice[l.a - 1] > Math.max(loud - VOICE.soft, -75)) l.a--; }
  return lines.flatMap(({ a, b, breaths }) => {
    let near = 0; for (let i = a; i <= b; i++) if (voice[i] !== null && voice[i] - mix[i] > -VOICE.near_mix && voice[i] > loud - VOICE.near_loud) near++;
    const [from_s, to_s] = [r2(a * step), r2((b + 1) * step)]; if (to_s - from_s < VOICE.least_s - 1e-6 || near * step < VOICE.least_s / 2) return [];
    const heard = windows.some(([t, sing, talk]) => t < to_s && t + 1 > from_s && Math.max(sing, talk) >= LINE_SURE);
    return [{ from_s, to_s, sure: heard ? 'sure' : 'likely', ...(breaths.length ? { breaths } : {}) }];
  });
}
// Who sings with a band hardly pauses: a line that goes on for longer than this is looked through for where the singer breathes.
const LONG_S = 8;
const BREATH = Object.freeze({ down_db: 14, least_s: 0.08, near_s: 1, short_s: 2, long_db: 0.35, most_long: 1.5 });
// How much each thing that was measured of a dip says that a line ends there, fitted on made songs whose words are known
// (test/song-breaths-made.mjs): how long it is, how much the whole sound goes down with the voice (it does not where the voice is only
// lost for a moment), how near the next word is to the beat on which most lines begin, and how much the voice has gone down before it.
const SAYS = Object.freeze({ none: -7.3, tenth_s: 2.1, mix_db: -0.36, on_beat: 1.1, before: -0.67 });
const LOST = Object.freeze({ most_s: 1.2, down_db: -1 });
const LEAST_P = 0.35; const LIKELY_P = 0.7;
function dipsIn({ step, mix, voice }, l) {
  const V = levelsOf(voice, step); const M = levelsOf(mix, step); const out = []; const n = Math.round(l.to_s / step); const down = (i) => voice[i] !== null && voice[i] < (V(i * step - BREATH.near_s, i * step + BREATH.near_s) ?? -Infinity) - BREATH.down_db; const held = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  for (let i = Math.round((l.from_s + 0.6) / step); i < n - 0.6 / step; i++) {
    if (!down(i)) continue; let j = i; while (j < n && down(j)) j++; const [a, b] = [i * step, j * step]; i = j; if (b - a < BREATH.least_s) continue;
    const ref = V(a - BREATH.near_s, a + BREATH.near_s); const [m, x, y] = [M(a, b), M(a - 0.3, a - step), M(b + step, b + 0.3)];
    out.push({ a, b, mix: m === null || x === null || y === null ? 0 : held(m - (x + y) / 2, -8, 4), before: held((V(a - 0.5, a) ?? ref) - ref, -6, 3) });
  }
  return out;
}
function splitLong(heard, lines, beats) {
  // A short rest in which the whole sound does not go down may be a held note that was taken for an instrument, so that end is not sure.
  const M = levelsOf(heard.mix, heard.step); lines.forEach((l, k) => { const next = lines[k + 1]; if (!next || next.from_s - l.to_s > LOST.most_s) return; const [m, x, y] = [M(l.to_s, next.from_s), M(l.to_s - 0.3, l.to_s - 0.05), M(next.from_s + 0.05, next.from_s + 0.3)]; if (m !== null && x !== null && y !== null && m - (x + y) / 2 > LOST.down_db) l.end = 'perhaps'; });
  const long = lines.filter((l) => l.to_s - l.from_s > LONG_S); if (!long.length) return lines; const dips = new Map(long.map((l) => [l, dipsIn(heard, l)]));
  // On which of four beats most lines begin, by those after a rest and by the longer dips. The first of a bar is a guess of its own, so it is not asked for.
  const beatAt = (t) => { let [i, j] = [0, beats.length - 1]; while (i < j) { const k = (i + j) >> 1; if (beats[k] < t) i = k + 1; else j = k; } if (i > 0 && t - beats[i - 1] < beats[i] - t) i--; const one = i + 1 < beats.length ? beats[i + 1] - beats[i] : beats[i] - beats[i - 1]; return { of: i % 4, near: Math.max(0, 1 - Math.abs(t - beats[i]) / one / 0.5) }; };
  let most = -1; if (beats.length > 8) { const by = [0, 0, 0, 0]; const add = (t, w) => { const x = beatAt(t); by[x.of] += w * x.near; }; lines.forEach((l, k) => { if (k && l.from_s - lines[k - 1].to_s >= REST_S) add(l.from_s, 0.3); }); for (const l of dips.values()) for (const d of l) if (d.b - d.a > 0.12) add(d.b, Math.min(0.3, d.b - d.a)); most = by.indexOf(Math.max(...by)); }
  const least = Math.log(LEAST_P / (1 - LEAST_P));
  return lines.flatMap((l) => {
    const all = (dips.get(l) ?? []).map((d) => { const x = most < 0 ? null : beatAt(d.b); const sum = SAYS.none + SAYS.tenth_s * Math.min(3.5, (d.b - d.a) * 10) + SAYS.mix_db * d.mix + (x && x.of === most ? SAYS.on_beat * x.near : 0) + SAYS.before * d.before; return { ...d, sum, p: 1 / (1 + Math.exp(-sum)) }; }).filter((d) => d.p >= LEAST_P); if (!all.length) return [l];
    // Of these the set that says most, with no line shorter than 2 s. A line that stays longer than 8 s counts against it, though never so much that a poor end is taken for it.
    const costs = (s) => (s < BREATH.short_s ? 9 : s > LONG_S ? Math.min(BREATH.most_long, (s - LONG_S) * BREATH.long_db) : 0); const best = []; const ends = [...all, { a: l.to_s, b: l.to_s, sum: least }];
    ends.forEach((e, i) => { best[i] = { v: -costs(e.a - l.from_s), was: -1 }; for (let k = 0; k < i; k++) { const v = best[k].v - costs(e.a - all[k].b); if (v > best[i].v) best[i] = { v, was: k }; } best[i].v += e.sum - least; });
    const cuts = []; for (let i = best.at(-1).was; i >= 0; i = best[i].was) cuts.unshift(all[i]); let from_s = l.from_s; const { breaths = [], end: _, ...of } = l;
    return [...cuts, null].map((c) => { const to_s = c ? r2(c.a) : l.to_s; const own = breaths.filter((b) => b > from_s + 0.1 && b < to_s - 0.1); const x = { ...of, from_s, to_s, ...(c ? { end: c.p >= LIKELY_P ? 'likely' : 'perhaps' } : l.end ? { end: l.end } : {}), ...(own.length ? { breaths: own } : {}) }; if (c) from_s = r2(c.b); return x; });
  });
}
// Where no voice was taken out: the seconds SoundAnalysis takes for singing, or for talking.
function linesByWindows(windows) {
  const out = []; for (const [t, sing, talk] of windows) { if (Math.max(sing, talk) < LINE_SURE) continue; const last = out.at(-1); if (last && t <= last.to_s + 0.01) last.to_s = r2(t + 1); else out.push({ from_s: t, to_s: r2(t + 1), sure: 'estimated' }); }
  return out;
}

// ---------- the band ----------

const FULL = Object.freeze({ rise_db: 3, under_top_db: 2.5, after_s: 4, before_s: 4, apart_s: 6 });
const HOLE = Object.freeze({ under_db: 12, least_s: 0.3, most_s: 6, back_db: 5, before_s: 3, under_top_db: 7, sudden_db: 6 });
// The band is what sounds less the voice: somebody who begins to sing is no band that comes in.
function bandOf({ step, mix, voice, seconds }) {
  const band = voice ? mix.map((m, i) => (m === null || voice[i] === null ? m : Math.max(FLOOR, r1(DB(Math.max(0, POW(m) - POW(voice[i]))))))) : mix; const L = levelsOf(band, step); let top = -Infinity; for (let t = 0; t + 4 <= seconds; t += 0.5) { const l = L(t, t + 4); if (l !== null) top = Math.max(top, l); }
  if (!isNum(top)) { const all = L(0, seconds); top = all ?? -Infinity; }
  // The second at which it gets louder the quickest, near t.
  const edge = (t, w = 0.6) => { let [best, at] = [-Infinity, t]; for (let i = Math.max(1, Math.round((t - w) / step)); i <= Math.round((t + w) / step); i++) { const s = i * step; const [a, b] = [L(s - 0.3, s), L(s, s + 0.15)]; if (a !== null && b !== null && b - a > best) { best = b - a; at = s; } } return at; };
  return { L, top, edge };
}
// Where nearly nothing sounds for a moment and then all of it again.
function holesOf({ step, mix, seconds }, { top }, marks) {
  const L = levelsOf(mix, step); const out = []; let i = 0;
  while (i < mix.length) {
    const t = i * step; const ref = L(t - HOLE.before_s, t);
    if (t < 1 || ref === null || ref < top - HOLE.under_top_db || mix[i] === null || mix[i] > ref - HOLE.under_db) { i++; continue; }
    let j = i; while (j < mix.length && mix[j] !== null && mix[j] <= ref - HOLE.under_db) j++;
    const long = (j - i) * step; const back = j * step; const after = back + 1 <= seconds ? L(back, back + 1) : null;
    const [last, now] = [L(t - 0.2, t), L(t, t + 0.2)];
    if (last - now >= HOLE.sudden_db && long >= HOLE.least_s - 1e-6 && long <= HOLE.most_s && after !== null && after >= ref - HOLE.back_db) out.push({ from_s: r2(t), to_s: r2(back), full_after: after >= top - 3, sure: long >= 0.5 || marks.some((m) => ['stop', 'silence'].includes(m.kind) && Math.abs(m.at_s - t) < 0.6) ? 'sure' : 'likely' });
    i = Math.max(j, i + 1);
  }
  return out;
}
function fullOf({ seconds }, { L, top, edge }, { marks, biggest, holes }) {
  const all = [];
  for (let t = FULL.before_s; t + FULL.after_s <= seconds; t += 0.1) { const [a, b] = [L(t, t + FULL.after_s), L(t - FULL.before_s, t)]; if (a === null || b === null || a < top - FULL.under_top_db || a - b < FULL.rise_db) continue; all.push({ t, rise: a - b }); }
  for (const m of marks) if (['lift', 'drop'].includes(m.kind)) { const a = L(m.at_s, m.at_s + FULL.after_s); if (a !== null && a >= top - FULL.under_top_db - 0.5) all.push({ t: m.at_s, rise: m.rise_db ?? FULL.rise_db, mark: true }); }
  all.sort((a, b) => b.rise - a.rise); const out = [];
  const put = (x) => { if (out.every((y) => Math.abs(y.at_s - x.at_s) >= FULL.apart_s)) out.push(x); };
  for (const h of holes) if (h.full_after) out.push({ at_s: h.to_s, sure: 'sure', after_hole: true });
  for (const x of all) { const at = edge(x.t); put({ at_s: r2(at), rise_db: r1(x.rise), sure: x.rise >= 5 || x.mark ? 'sure' : 'likely' }); }
  // Pressed songs are as loud in the verse as in the chorus, nearly: there the map of the song says where it is at its biggest (song-maps.mjs).
  if (biggest && out.every((y) => Math.abs(y.at_s - biggest.from_s) > 2)) out.push({ at_s: r2(biggest.from_s), sure: 'likely' });
  return out.sort((a, b) => a.at_s - b.at_s);
}

// ---------- where it can be left ----------

const LEAVE = Object.freeze({ rest_s: 3, edge_s: 1.2 });
const inLine = (lines, t, close = 0.12) => lines.find((l) => t > l.from_s + close && t < l.to_s - close) ?? null;
function stopsOf({ step, mix, seconds }, { L, top }, { lines, holes, endings, edges, whole }) {
  const out = []; const put = (x) => { if (!inLine(lines, x.at_s) && out.every((y) => Math.abs(y.at_s - x.at_s) > 1)) out.push(x); };
  // Its own end: the last that is heard of it, and the last time it is struck.
  let last = mix.length - 1; while (last > 0 && !(mix[last] !== null && mix[last] > Math.max(-60, top - 40))) last--;
  if (last > 0 && mix.at(-1) !== null && (whole || (mix.length - last) * step >= 0.5)) { let strike = last; for (let i = last; i > Math.max(1, last - 12 / step); i--) { const [a, b] = [L(i * step - 0.2, i * step), L(i * step, i * step + 0.2)]; if (a !== null && b !== null && b - a >= 4 && b > top - 24) { strike = i; break; } } out.push({ at_s: r2((last + 1) * step), why: 'its own end', ...(last - strike > 0.4 / step ? { last_struck_s: r2(strike * step) } : {}), sure: 'sure' }); }
  for (const h of holes) put({ at_s: h.from_s, why: 'the band stops dead', sure: h.sure });
  for (const e of endings) if (e.kind === 'decay') put({ at_s: r2(e.at_s), why: 'it goes down at the end of a phrase', sure: 'likely' });
  lines.forEach((l, k) => {
    const next = lines[k + 1]?.from_s ?? seconds; if (l.sure !== 'sure') return;
    const edge = edges.find((e) => e >= l.to_s - 0.3 && e <= l.to_s + LEAVE.edge_s && e <= next + 0.1);
    if (edge !== undefined) put({ at_s: r2(Math.max(edge, l.to_s)), why: 'a line is over, and a new part of the song begins', sure: 'likely', let_ring: true });
    else if (next - l.to_s >= LEAVE.rest_s) put({ at_s: r2(l.to_s), why: `a line is over, and nobody sings for ${r1(next - l.to_s)} s`, sure: 'likely', let_ring: true });
  });
  return out.sort((a, b) => a.at_s - b.at_s);
}

// ---------- the map ----------

const MUCH = 0.15; // so much of a song with something like a voice in it is no violin that was left in by accident
const PAUSE_S = 2; // a rest so long is a pause of the singing, and not a breath between two lines
export function cutterMap(heard, { marks = [], endings = [], edges = [], biggest = null, given = [], beats = [], whole = true } = {}) {
  const band = bandOf(heard); const byVoice = heard.voice ? linesByVoice(heard) : null; const sound = linesByWindows(heard.windows);
  // A voice this Mac could not take out, though it takes the sound for singing: said as what it is.
  const missed = byVoice && !byVoice.length && sound.reduce((s, l) => s + l.to_s - l.from_s, 0) >= 3;
  // Something like a voice that the sound is nowhere taken for: a violin and a synthesizer are left in it too, now and then.
  const few = byVoice?.length > 0 && byVoice.filter((l) => l.sure === 'sure').length < byVoice.length / 4; const long = (byVoice ?? []).reduce((n, l) => n + l.to_s - l.from_s, 0) >= heard.seconds * MUCH;
  const unsure = few && !long; if (unsure) for (const l of byVoice) l.sure = 'unsure';
  const lines = byVoice && !missed ? splitLong(heard, byVoice, beats) : sound;
  const how = unsure ? 'something like a voice was measured in these seconds, and nothing else says that somebody sings: it may be an instrument' : few && !missed ? 'the voice was taken out of the song and measured, and little of it is taken for singing by itself: an instrument like a voice may be among it' : byVoice?.length && !missed ? 'the voice was taken out of the song and measured' : sound.length ? 'only what each second of the sound is taken for, so half a second off and more' : heard.voice ? 'no voice was heard in it' : 'this Mac took no voice out of it, and no second of it is taken for singing: whether somebody sings is not known';
  for (const [from_s, to_s] of given) if (!lines.some((l) => l.from_s < to_s && l.to_s > from_s)) lines.push({ from_s: r2(from_s), to_s: r2(to_s), sure: 'said by an agent or a person' });
  lines.sort((a, b) => a.from_s - b.from_s);
  const holes = holesOf(heard, band, marks); const full = fullOf(heard, band, { marks, biggest, holes }); const stops = stopsOf(heard, band, { lines, holes, endings, edges, whole });
  const pauses = []; let at = 0; for (const l of [...lines, { from_s: heard.seconds }]) { if (l.from_s - at >= PAUSE_S) pauses.push({ from_s: r2(at), to_s: r2(l.from_s) }); at = Math.max(at, l.to_s ?? at); }
  return {
    from_s: 0, seconds: heard.seconds, within_s: heard.step,
    singing: { known: !unsure && (lines.length > 0 || !!heard.voice), how, lines, pauses: lines.length ? pauses : [] },
    full_hits: full, holes, can_stop: stops, level: { loudest_db: isNum(band.top) ? r1(band.top) : null },
  };
}

// The same map with every second later by d: of a page that was listened to from its second d on.
export function laterBy(map, d) {
  if (!d) return map; const by = (x) => (Array.isArray(x) ? x.map(by) : x && typeof x === 'object' ? Object.fromEntries(Object.entries(x).map(([k, v]) => [k, isNum(v) && /^(at|from|to|last_struck)_s$/.test(k) ? r2(v + d) : k === 'breaths' ? v.map((b) => r2(b + d)) : by(v)])) : x); return by(map);
}

// How loud all of it is from a to b, in dB; null where that is not known.
const levels = new WeakMap();
export function levelIn(heard, a, b) { if (!levels.has(heard)) levels.set(heard, levelsOf(heard.mix, heard.step)); const l = levels.get(heard)(Math.max(0, a), b); return l === null ? null : r1(l); }
// Whether by second t it has fallen silent by itself, as where the whole band stops and lets its last chord ring: { at_s, by_s }, where that began and how long before t,
// or null. It is so much quieter than the loudest of the seconds before, and has been on its way there for a while.
const HUSH = Object.freeze({ back_s: 4, down: 20, left: 12, least_s: 0.6 });
export function hushedAt(heard, t) {
  let loud = -Infinity; for (let s = Math.max(0, t - HUSH.back_s); s < t - 0.4; s += 0.2) loud = Math.max(loud, levelIn(heard, s, s + 0.4) ?? -Infinity); const is = levelIn(heard, t - 0.3, t); if (is === null || is > loud - HUSH.down) return null;
  let s = t; while (s > t - HUSH.back_s && (levelIn(heard, s - 0.1, s) ?? loud) < loud - HUSH.left) s -= 0.1; return t - s >= HUSH.least_s ? { at_s: r1(s), by_s: r1(t - s) } : null;
}

export function atSecond(map, t) {
  const { singing: { lines, known }, full_hits: full, holes, can_stop: stops } = map; const next = (list, of) => { const x = list.find((y) => of(y) > t + 1e-6); return x ? { at_s: of(x), in_s: r2(of(x) - t), sure: x.sure } : null; };
  const here = inLine(lines, t, 0); const line = here && { from_s: here.from_s, to_s: here.to_s, sure: here.sure };
  return {
    at_s: r2(t), singing: known ? (line ? 'inside a sung line' : 'nobody sings') : 'not known', ...(line ? { line } : {}),
    next_voice: next(lines, (l) => l.from_s), next_line_end: next(lines, (l) => l.to_s), next_full_hit: next(full, (h) => h.at_s), next_stop: next(stops, (s) => s.at_s), ...(holes.some((h) => t >= h.from_s && t < h.to_s) ? { in_hole: true } : {}),
  };
}
// The nearest second at which nobody is in the middle of a line, before or after t: { at_s, by_s } or null where nothing is known.
export function clearNear(map, t) {
  const { lines, known } = map.singing; if (!known) return null; const l = inLine(lines, t); if (!l) return { at_s: r2(t), by_s: 0 };
  const list = [l.from_s - 0.05, l.to_s + 0.05, ...(l.breaths ?? [])].filter((x) => x >= map.from_s && x <= map.from_s + map.seconds); const at = list.sort((a, b) => Math.abs(a - t) - Math.abs(b - t))[0]; return at === undefined ? null : { at_s: r2(at), by_s: r2(at - t) };
}
