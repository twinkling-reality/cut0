// Whether one video is the same recording as another, written again: another codec, size, frame rate or
// container, the same pictures and the same sound from its first frame to its last. Both files are read
// at a few places of a second or two, as very small pictures and as thin sound, so it costs seconds
// where the analysis costs minutes, and it is done before the analysis. A yes is looked at once more from
// end to end, or at many places of a long clip, as one part of a file may be of another take.
//
// A wrong yes is worse than a missed one: the analysis of one clip would then be read as another's. So
// nothing is taken for the same because it looks alike. Two takes of one scene look alike, and so do two
// clips of one length. What two files of one recording share, and no two recordings do, is how the
// picture changes from one moment to the next (a hand is never held still the same way twice) and the
// sound wave itself, down to the noise of the room. The pictures have to say yes by how they change: by
// themselves where much moves, with the sound beside them where little does. Sound alone is no yes: one
// song lies under many clips. Where nothing moves nothing is said, and the two stay two clips.
import { ffmpeg, inputOf } from './media.mjs';
import { movement, slots } from './copies.mjs';

export const W = 48;
export const H = 27;
const PX = W * H;
const RATE = 4000; // samples a second of the thin sound
export const LENGTH_OFF = 0.12; // seconds two copies may differ in length, beside a frame of the slower one
const LAG = 0.15; // seconds one may start after the other
const MOST_RATE = 60;
const STEP = 0.2; // seconds between two pictures whose change is compared
const PLACES = 6;
const PLACE = 1.2; // seconds of each
const PIECE = 0.6; // seconds looked at on their own: a swapped part this long or longer is seen
const WHOLE = 180; // seconds up to which a second look reads the whole clip, and for a longer one
const MANY = 40; // how many places it reads

// What each number has to be. test/copy-look.test.mjs tries to fool them.
const LOOKS = 0.95; // how alike two small pictures are, at the least alike place
const LOOKS_OTHER = 0.88;
const MOVES = 0.9; // how alike the changes are, all places together
const MOVES_OTHER = 0.6;
const CHANGES = 0.8; // how much a picture has to change, in levels of 256, for its change to say it alone
// Where little moves and the sound says yes too, the places in the picture that change by MOVED levels count
// alone: the grain of two encodings is under it, somebody who walks by is not. Two files of one recording
// were 0.91 and more alike there, two takes and files with a part of another take 0.62 and less.
const MOVED = 2;
const MOVED_ALIKE = 0.85;
const MOVED_SHARE = 0.005; // how much of what is compared has to change at all
const GLANCE = 0.75; // how alike the one small picture of each clip has to be for a closer look
const PLAIN = 4; // levels of 256: a picture with less contrast (a dark room) tells nothing at a glance
const DRIFT = 0.025; // seconds the end of a clip may be later than its start, in the other file
const PATCH = 0.4; // how far one patch of a picture that stands still may be off, in shares of its contrast
const HEARD = 0.8; // how alike the sound waves are, the middle place
const HEARD_LEAST = 0.5;
const HEARD_OTHER = 0.5;
const QUIET = 0.0008; // the level under which a place is silent (about -62 dB)
const FAINT = 0.25; // of the usual level: a place this much quieter need not agree
const SAME_LAG = 0.012; // seconds the places may disagree on how much later the sound is

// The places looked at: the whole clip when it is short, else PLACES of them over its length.
export function placesOf(duration, count = PLACES) {
  const d = Math.max(0, duration);
  if (d <= 7) return [{ at: 0, for: Math.max(0.1, d) }];
  const first = 0.1;
  const last = Math.max(first, d - PLACE - 0.3);
  return Array.from({ length: count }, (_, i) => ({ at: Math.round((first + ((last - first) * i) / (count - 1)) * 1000) / 1000, for: PLACE }));
}

async function raw(args) {
  const parts = [];
  await ffmpeg(args, { onData: (d) => parts.push(d) });
  return Buffer.concat(parts);
}

// The small pictures and the thin sound of one file at each place. stream, sound: which streams hold
// them (sound null for none). rate: pictures a second both files are read at.
export async function read(file, places, { rate, stream = 0, sound = null }) {
  const out = [];
  for (const p of places) {
    const head = ['-nostdin', '-hide_banner', '-loglevel', 'error', '-ss', String(p.at), '-t', String(p.for)];
    const still = ['-map', `0:v:${stream}`, '-vf', `fps=${rate}:start_time=0,scale=${W}:${H}:flags=area,format=gray`, '-f', 'rawvideo', '-'];
    let pixels;
    try { pixels = await raw([...head.slice(0, 4), '-hwaccel', 'videotoolbox', ...head.slice(4), ...inputOf(file), ...still]); } catch (e) {
      if (e?.name === 'AbortError' || e?.missing) throw e;
      pixels = await raw([...head, ...inputOf(file), ...still]);
    }
    const pictures = [];
    for (let i = 0; i + PX <= pixels.length; i += PX) pictures.push(Float32Array.from(pixels.subarray(i, i + PX)));
    let wave = null;
    if (sound !== null) {
      const bytes = await raw([...head, ...inputOf(file), '-map', `0:a:${sound}`, '-af', `aresample=${RATE}:first_pts=0`, '-ac', '1', '-ar', String(RATE), '-f', 's16le', '-']);
      wave = new Float32Array(bytes.length >> 1);
      for (let i = 0; i < wave.length; i++) wave[i] = bytes.readInt16LE(i * 2) / 32768;
    }
    out.push({ pictures, small: pictures.map(blocks), wave });
  }
  return out;
}

function pearson(a, b) {
  const n = Math.min(a.length, b.length);
  let ma = 0, mb = 0;
  for (let i = 0; i < n; i++) { ma += a[i]; mb += b[i]; }
  ma /= n; mb /= n;
  let ab = 0, aa = 0, bb = 0;
  for (let i = 0; i < n; i++) { const x = a[i] - ma, y = b[i] - mb; ab += x * y; aa += x * x; bb += y * y; }
  return aa > 1e-9 && bb > 1e-9 ? ab / Math.sqrt(aa * bb) : null;
}
const median = (list) => { const s = [...list].sort((x, y) => x - y); return s.length ? s[s.length >> 1] : null; };
const round = (x, n = 3) => (x === null || x === undefined || !Number.isFinite(x) ? null : Math.round(x * 10 ** n) / 10 ** n);

// A picture in blocks of three by three: the grain of two encodings averages out, a movement does not.
const BW = Math.floor(W / 3);
const BLOCKS = BW * Math.floor(H / 3);
function blocks(picture) {
  const out = new Float32Array(BLOCKS);
  for (let k = 0; k < BLOCKS; k++) {
    const at = Math.floor(k / BW) * 3 * W + (k % BW) * 3;
    let sum = 0;
    for (let j = 0; j < 3; j++) for (let i = 0; i < 3; i++) sum += picture[at + j * W + i];
    out[k] = sum / 9;
  }
  return out;
}

// How alike the changes of two clips are at a lag (in pictures) of the second, over the pictures of one
// place or of several together, so that a place that stands still weighs nothing. level: how much the one
// that changes less does, most: the other.
// from: the levels one of the two has to change by for a block to count at all; share: how many do.
function changes(a, b, lag, step, from = 0) {
  let ab = 0, aa = 0, bb = 0, n = 0, all = 0;
  for (const [k, { small: A }] of a.entries()) {
    const B = b[k].small;
    for (let i = Math.max(0, -lag); i + step < A.length && i + step + lag < B.length; i++) {
      const x1 = A[i + step], x0 = A[i], y1 = B[i + step + lag], y0 = B[i + lag];
      for (let p = 0; p < BLOCKS; p++) {
        const x = x1[p] - x0[p], y = y1[p] - y0[p];
        if (Math.abs(x) < from && Math.abs(y) < from) continue;
        ab += x * y; aa += x * x; bb += y * y; n++;
      }
      all += BLOCKS;
    }
  }
  return { alike: aa > 1e-6 && bb > 1e-6 ? ab / Math.sqrt(aa * bb) : null, level: all ? Math.sqrt(Math.min(aa, bb) / all) : 0, most: all ? Math.sqrt(Math.max(aa, bb) / all) : 0, share: all ? n / all : 0 };
}
// The lag at which the changes fit best, between the pictures too, and how well.
function fit(a, b, most, step) {
  const at = [];
  let best = null;
  for (let l = -most; l <= most; l++) {
    const c = { ...changes(a, b, l, step), lag: l };
    at.push(c);
    if (c.alike !== null && (!best || c.alike > best.alike)) best = c;
  }
  if (!best) return null;
  const i = best.lag + most;
  const [l, m, r] = [at[i - 1]?.alike, best.alike, at[i + 1]?.alike];
  const bend = l === undefined || r === undefined || l === null || r === null ? 0 : l - 2 * m + r;
  return { ...best, all: at, exact: best.lag + (bend < -1e-6 ? Math.max(-0.5, Math.min(0.5, (l - r) / (2 * bend))) : 0) };
}

// How alike the pictures themselves are at each place, and the patch that is furthest off once the one
// is brought to the light and contrast of the other.
function looks(a, b, lag) {
  return a.map((pa, k) => {
    const A = pa.pictures, B = b[k].pictures;
    const alike = [];
    const ma = new Float32Array(PX), mb = new Float32Array(PX);
    let n = 0;
    for (let i = Math.max(0, -lag); i < A.length && i + lag < B.length; i++) {
      const r = pearson(A[i], B[i + lag]);
      if (r !== null) alike.push(r);
      for (let p = 0; p < PX; p++) { ma[p] += A[i][p]; mb[p] += B[i + lag][p]; }
      n++;
    }
    if (!n) return { alike: null, patch: null };
    let sa = 0, sb = 0;
    for (let p = 0; p < PX; p++) { ma[p] /= n; mb[p] /= n; sa += ma[p]; sb += mb[p]; }
    sa /= PX; sb /= PX;
    let va = 0, cov = 0, vb = 0;
    for (let p = 0; p < PX; p++) { va += (ma[p] - sa) ** 2; vb += (mb[p] - sb) ** 2; cov += (ma[p] - sa) * (mb[p] - sb); }
    const gain = vb > 1e-6 ? cov / vb : 0;
    const contrast = Math.sqrt(va / PX);
    let patch = 0;
    for (let y = 0; y + 3 <= H; y++) for (let x = 0; x + 3 <= W; x++) {
      let d = 0;
      for (let j = 0; j < 3; j++) for (let i = 0; i < 3; i++) { const p = (y + j) * W + x + i; d += ma[p] - sa - gain * (mb[p] - sb); }
      patch = Math.max(patch, Math.abs(d / 9));
    }
    return { alike: alike.length ? median(alike) : null, patch: contrast > 1 ? patch / contrast : patch };
  });
}

// How alike two sound waves are at the lag (in samples) where they fit best, and how alike they are away
// from it: a tone or a hum fits itself at many lags, so it cannot say which recording it is of.
function hear(a, b) {
  const most = Math.round(LAG * RATE);
  const n = Math.min(a.length, b.length) - 2 * most;
  if (n < RATE / 4) return null;
  let ea = 0;
  for (let i = 0; i < n; i++) ea += a[i + most] ** 2;
  let eb = 0;
  for (let i = 0; i < b.length; i++) eb += b[i] ** 2;
  if (Math.sqrt(ea / n) < QUIET && Math.sqrt(eb / b.length) < QUIET) return { silent: true };
  if (Math.sqrt(ea / n) < QUIET || Math.sqrt(eb / b.length) < QUIET) return { alike: 0, lag: 0, away: 0, level: Math.max(Math.sqrt(ea / n), Math.sqrt(eb / b.length)) };
  const at = new Float32Array(2 * most + 1);
  let win = 0;
  for (let i = 0; i < n; i++) win += b[i] ** 2;
  for (let l = 0; l <= 2 * most; l++) {
    let ab = 0;
    for (let i = 0; i < n; i++) ab += a[i + most] * b[i + l];
    at[l] = win > 1e-9 ? ab / Math.sqrt(ea * win) : 0;
    win += b[l + n] ** 2 - b[l] ** 2;
  }
  let best = 0;
  for (let l = 1; l < at.length; l++) if (at[l] > at[best]) best = l;
  let away = 0;
  for (let l = 0; l < at.length; l++) if (Math.abs(l - best) > 0.004 * RATE) away = Math.max(away, at[l]);
  return { alike: at[best], lag: (best - most) / RATE, away, level: Math.sqrt(ea / n) };
}

// The first and the last part of what was read: places, or the halves of a short clip.
function halvesOf(a, b) {
  const third = Math.max(1, Math.floor(a.length / 3));
  if (a.length > 1) return [[a.slice(0, third), b.slice(0, third)], [a.slice(-third), b.slice(-third)]];
  const cut = (p, from, to) => [{ small: p.small.slice(from, to) }];
  const n = Math.min(a[0].small.length, b[0].small.length), h = Math.floor(n / 3);
  return [[cut(a[0], 0, h), cut(b[0], 0, h)], [cut(a[0], n - h, n), cut(b[0], n - h, n)]];
}

// Both clips in pieces: how each changes over most pictures, one piece after the other.
function piecesOf(a, b, lag, step, most) {
  const out = [];
  const room = step + Math.abs(lag);
  for (const [k, { small: A }] of a.entries()) {
    const B = b[k].small;
    const all = Math.min(A.length, B.length) - room;
    const count = Math.max(1, Math.round(all / most));
    for (let i = 0; i < count && all > 0; i++) {
      const [from, to] = [Math.round((all * i) / count), Math.round((all * (i + 1)) / count) + room];
      out.push([{ small: A.slice(from, to) }, { small: B.slice(from, to) }]);
    }
  }
  return out;
}

// Two clips already read: { same, offset_s, sound_offset_s, pictures, sound, numbers }. offset_s is how much
// later the second shows what the first shows, sound_offset_s how much later it sounds: a file written at
// another frame rate moves the pictures by up to a frame or two and leaves the sound where it was.
export function compare(a, b, { rate }) {
  const most = Math.round(LAG * rate);
  const step = Math.max(1, Math.round(STEP * rate));
  const heard = a.map((p, k) => (p.wave && b[k].wave ? hear(p.wave, b[k].wave) : null)).filter(Boolean);
  const spoken = heard.filter((h) => !h.silent);
  const oneSided = a.some((p) => p.wave) !== b.some((p) => p.wave);

  let sound = 'nothing';
  let soundLag = null;
  if (spoken.length) {
    const alike = median(spoken.map((h) => h.alike));
    const near = spoken.filter((h) => h.alike >= HEARD_LEAST);
    soundLag = median(near.map((h) => h.lag)) ?? 0;
    // What is far quieter than the rest is what the writing of a file changes most: it need not agree.
    const usual = median(spoken.map((h) => h.level));
    const agree = spoken.every((h) => h.level < usual * FAINT || (h.alike >= HEARD_LEAST && Math.abs(h.lag - soundLag) <= SAME_LAG));
    const ownWave = median(spoken.map((h) => h.away / Math.max(h.alike, 1e-6))) < 0.9;
    sound = alike < HEARD_OTHER ? 'other' : alike >= HEARD && agree && ownWave ? 'same' : !ownWave && alike >= HEARD ? 'nothing' : alike >= HEARD && !agree ? 'other' : 'unsure';
  }
  if (oneSided) sound = 'other';

  const best = fit(a, b, most, step);
  const moving = !!best && best.level >= CHANGES;
  // Two files of one recording keep the same step from end to end. One that runs a little faster does not.
  const halves = moving ? halvesOf(a, b).map(([x, y]) => fit(x, y, most, step)).filter((f) => f && f.level >= CHANGES && f.alike >= MOVES_OTHER) : [];
  const drift = halves.length === 2 ? Math.abs(halves[0].exact - halves[1].exact) / rate : 0;
  // Where a camera hardly moves, two or three lags fit the pictures as well: the one nearest to the sound
  // counts, or with no sound the one nearest to none.
  const heardAt = Math.max(-most, Math.min(most, Math.round((soundLag ?? 0) * rate)));
  const near = moving ? best.all.filter((c) => c.alike !== null && c.alike >= best.alike - 0.01).sort((x, y) => Math.abs(x.lag - heardAt) - Math.abs(y.lag - heardAt))[0] : null;
  const whole = moving && best.alike >= MOVES;
  // Where that cannot say it: the few places that change, a picture or two around the sound.
  const few = !whole && sound === 'same' ? [0, -1, 1, -2, 2].map((l) => heardAt + l).filter((l) => Math.abs(l) <= most).map((l) => ({ ...changes(a, b, l, step, MOVED), lag: l })).filter((c) => c.alike !== null && c.share >= MOVED_SHARE) : [];
  const likest = Math.max(0, ...few.map((c) => c.alike));
  const little = likest >= MOVED_ALIKE ? few.find((c) => c.alike >= likest - 0.01) : null;
  const lag = whole ? near.lag : little?.lag ?? heardAt;
  const seen = looks(a, b, lag);
  // Every place where something moves has to move alike: one part of a clip may have been swapped.
  const cut = piecesOf(a, b, lag, step, Math.round(PIECE * rate));
  const by = (from, says) => cut.map(([x, y]) => changes([x], [y], lag, step, from)).filter((c) => says(c)).map((c) => c.alike ?? 0);
  const own = [...(moving ? by(0, (c) => c.most >= 2 * CHANGES) : []), ...(little ? by(MOVED, (c) => c.share >= 2 * MOVED_SHARE) : [])];
  const least = own.length ? Math.min(...own) : 1;
  const alike = seen.some((s) => s.alike === null) ? null : Math.min(...seen.map((s) => s.alike));
  const patch = Math.max(...seen.map((s) => s.patch ?? Infinity));
  let pictures;
  if (alike === null || alike < LOOKS_OTHER) pictures = 'other';
  else if (drift > DRIFT) pictures = 'other';
  else if ((moving && best.alike < MOVES_OTHER) || least < MOVES_OTHER) pictures = 'other';
  else if (moving && best.alike >= MOVES && alike >= LOOKS) pictures = 'same';
  else if (alike < LOOKS || patch > PATCH) pictures = 'other';
  else if (little) pictures = 'little';
  else pictures = moving ? 'unsure' : 'nothing';
  // Picture and sound move together, or they are not of one file.
  if (pictures === 'same' && sound === 'same' && Math.abs(soundLag - lag / rate) > 0.1) sound = 'other';

  const same = pictures === 'same' ? sound === 'same' || sound === 'nothing' : pictures === 'little' && sound === 'same';
  return {
    same, pictures, sound, offset_s: round(lag / rate, 6), sound_offset_s: round(sound === 'same' ? (Math.abs(soundLag) < 0.005 ? 0 : soundLag) : lag / rate, 6),
    numbers: { looks: round(alike), moves: round(best?.alike), moves_least: round(least), moves_level: round(best?.level, 2), moved: few.length ? round(likest) : null, drift_s: round(drift, 4), patch: round(patch), heard: spoken.length ? round(median(spoken.map((h) => h.alike))) : null, heard_least: spoken.length ? round(Math.min(...spoken.map((h) => h.alike))) : null, heard_away: spoken.length ? round(median(spoken.map((h) => h.away))) : null, sound_offset_s: round(soundLag, 4) },
  };
}

const rateOf = (clip) => { const [n, d = 1] = String(clip.rate ?? 30).split('/').map(Number); return n / d || 30; };
const shapeOf = (clip) => clip.width / clip.height; // as it is seen, turned

// Whether two clips may be copies, by what their files say of themselves alone: the same length and shape.
export function mayBe(a, b) {
  if (!(a.duration > 0.5) || !(b.duration > 0.5)) return false;
  if (Math.abs(a.duration - b.duration) > LENGTH_OFF + 1 / Math.min(rateOf(a), rateOf(b))) return false;
  const [x, y] = [shapeOf(a), shapeOf(b)];
  return !(x > 0 && y > 0) || Math.abs(x - y) / Math.max(x, y) <= 0.03;
}

// One small picture from near the start of a clip, and whether two of them can be of one recording at all.
// Most clips of one length are told apart by it, for the price of one frame.
export async function glance(clip) {
  const at = Math.min(0.5, Math.max(0, clip.duration / 2));
  const [one] = await read(clip.file, [{ at, for: 2 / rateOf(clip) }], { ...clip, rate: Math.min(MOST_RATE, Math.round(rateOf(clip))), sound: null });
  return one.pictures[0] ?? null;
}
export function alikeAtAll(a, b) {
  if (!a || !b) return true;
  const alike = pearson(a, b);
  return alike === null || spread(Array.from(a)) < PLAIN || spread(Array.from(b)) < PLAIN || alike >= GLANCE;
}

// Looks at two files. Each: { file, duration, rate, stream, sound }. places: where, else over the clip.
export async function lookAt(a, b, { places = placesOf(Math.min(a.duration, b.duration)) } = {}) {
  const rate = Math.min(MOST_RATE, Math.round(Math.max(rateOf(a), rateOf(b))));
  const both = async (at) => [await read(a.file, at, { ...a, rate }), await read(b.file, at, { ...b, rate })];
  const said = compare(...await both(places), { rate });
  const long = Math.min(a.duration, b.duration);
  if (!said.same || places[0].for >= long) return said;
  // A yes is looked at once more, between those places too: one part of a clip may be of another take.
  const again = compare(...(long <= WHOLE ? inPlaces(...await both([{ at: 0, for: long }]), rate) : await both(placesOf(long, MANY))), { rate });
  if (again.pictures !== 'other' && again.sound !== 'other') return again.same ? again : said;
  return { ...again, same: false };
}
// What was read of both in one go, as places one after the other. The last one takes what is left over.
function inPlaces([a], [b], rate) {
  const n = Math.round(PLACE * rate);
  const count = Math.max(1, Math.floor(Math.min(a.pictures.length, b.pictures.length) / n));
  const cut = ({ pictures, small, wave }) => Array.from({ length: count }, (_, k) => {
    const [from, to] = [k * n, k === count - 1 ? pictures.length : (k + 1) * n];
    return { pictures: pictures.slice(from, to), small: small.slice(from, to), wave: wave && wave.subarray(Math.round((from * RATE) / rate), Math.round((to * RATE) / rate)) };
  });
  return [cut(a), cut(b)];
}

// ---------- the later look, over the whole clips ----------
// By the time the analysis of a copy would begin, cut0 has measured how loud both clips are and how much
// their pictures change, from end to end. Where one part was swapped between two of the places looked at
// above, or the two drift apart, it shows here. Each: { loud: { t0, step, values }, motion: { times,
// values } } as they are kept, either may be missing. Says only what speaks against: { same, why, numbers }.
const BIN = 0.25; // seconds
const SPAN = 12; // bins of one stretch looked at on its own (3 s)
const LOUD_OFF = 4; // LUFS a stretch may be off, once the one is made as loud as the other
const FLOOR = -55; // LUFS: what is quieter than this is all the same
const MOTION_SAYS = 0.65; // levels of 256 between the still and the moved parts, for the movement to say anything: grain alone varies by 0.6
const MOTION_ALIKE = 0.8; // how alike the movement of two copies is, at least
const MOTION_APART = 0.9; // how far their worst second may be apart, in shares of how much the clip varies

function bins(times, values, length, shift) {
  const n = Math.max(0, Math.floor(length / BIN));
  const sum = new Float64Array(n), count = new Uint32Array(n);
  for (let i = 0; i < values.length; i++) {
    const k = Math.floor((times(i) + shift) / BIN);
    if (k >= 0 && k < n && Number.isFinite(values[i])) { sum[k] += values[i]; count[k]++; }
  }
  return Array.from(sum, (x, k) => (count[k] ? x / count[k] : null));
}
// A link that was undone for the sound alone: the pictures of the two go together from end to end, or too little moves in them to say
// that they do not. A voice made clean, or other sound laid under a clip, is that: the one shows what the other does.
const partWays = (n) => n?.motion_varies >= MOTION_SAYS && (n.motion < MOTION_ALIKE || n.motion_apart > MOTION_APART);
export const onlySoundParts = (undone) => undone?.why === 'sound' && !partWays(undone.numbers);
export function later(a, b, { duration, offset_s: offset = 0, sound_offset_s: heardLater = offset }) {
  const out = { same: true, why: null, numbers: {} };
  const no = (why) => { out.same = false; out.why ??= why; };
  if (a.loud?.values?.length && b.loud?.values?.length) {
    const read = (l, shift) => bins((i) => (l.t0 ?? 0) + i * (l.step ?? 0.05), l.values.map((v) => Math.max(FLOOR, v)), duration, shift);
    const x = read(a.loud, heardLater), y = read(b.loud, 0);
    const off = x.map((v, k) => (v === null || y[k] === null ? null : v - y[k])).filter((v) => v !== null);
    const gain = median(off) ?? 0;
    let worst = 0;
    for (let k = 0; k + SPAN <= off.length; k++) worst = Math.max(worst, median(off.slice(k, k + SPAN).map((v) => Math.abs(v - gain))));
    out.numbers.loud_off = round(worst, 2);
    if (worst > LOUD_OFF) no('sound');
  }
  if (a.motion?.values?.length && b.motion?.values?.length) {
    const m = movement(slots(a.motion, duration, offset), slots(b.motion, duration));
    if (m) {
      Object.assign(out.numbers, { motion: round(m.alike), motion_varies: round(m.most, 2), motion_apart: round(m.apart, 2) });
      if (m.most >= MOTION_SAYS && (m.alike < MOTION_ALIKE || m.apart > MOTION_APART)) no('pictures');
    }
  }
  return out;
}
function spread(list) { const m = list.reduce((s, v) => s + v, 0) / Math.max(1, list.length); return Math.sqrt(list.reduce((s, v) => s + (v - m) ** 2, 0) / Math.max(1, list.length)); }
