// The techniques cut0 finds in a version by itself, each on the shot that uses it: where exactly, the
// numbers it rests on, and one plain sentence made from those numbers. No model is asked.
//
// A technique is found only where the version's own records settle it. Where they leave a doubt (a
// clip laid over the cut, a fade there, a clip nothing measured, media held back), nothing is said:
// a technique left out costs a look, a wrong one costs the trust in all the others. Each rule knows
// three answers: found, settled that it is not there, and not known. Two versions are compared only
// where both are settled.
//
// What is worked on is a sheet: the version's shots, what lies over them, its sounds, songs and
// transitions, in seconds. sheetOf makes one from a version cut0 lays out (timeline-expand.mjs),
// sheetOfFile one from the shots of a version file in a work folder, which says nothing of songs, and
// of a shot's sound only where it starts or ends, where it says that.
import { displaySizeOf, kindsOf } from './preview-plan.mjs';
import { SHOT_CHANGE_THRESHOLD } from './footage/common.mjs';
import { underHold } from './holds.mjs';
import { staticConceptsMap } from './technique-names.mjs';

// ---------- the numbers of the rules ----------
// Each says where it comes from. "cut0's own" is a number nobody published: it was set so that the
// made-up versions of test/techniques-on-shots.test.mjs which try to fool the rule do not.
export const RULES = Object.freeze({
  // Sound this much before its picture, or after it, is still taken as together with it: the
  // acceptable limits of ITU-R BT.1359-1 (1998), 90 ms early and 185 ms late. Only more is a J-cut or an L-cut.
  SOUND_EARLY_S: 0.09,
  SOUND_LATE_S: 0.185,
  // Sound at this level or under it is taken as off. cut0's own.
  OFF_DB: -60,
  // A jump cut leaves out at least this much of the shot, and at most this much: past it the camera,
  // looked at once a second, cannot be followed. cut0's own.
  JUMP_LEAST_S: 0.2,
  JUMP_MOST_S: 30,
  // The view is the same when the camera ends within this share of the frame of where it was. The rule
  // of 30 degrees (a cut between angles less than 30 degrees apart reads as a jump) is four tenths of
  // the frame or more on any lens no wider than 75 degrees; a quarter stays well inside it.
  VIEW_SHIFT: 0.25,
  VIEW_GROW: Math.log(1.2),
  // A hold is a shot that stays "noticeably longer than the shots around it": at least this many times
  // the longest of the two shots before it and the two after, and at least this long. cut0's own.
  HOLD_TIMES: 2,
  HOLD_LEAST_S: 2,
  // A montage: this many short shots in a row under one song, filmed over at least this long. A short
  // shot is one under 3 s; films since 2000 average just under 4 s a shot (Cutting and others, 2011,
  // "Quicker, faster, darker"). The count and the hour are cut0's own.
  MONTAGE_SHOTS: 5,
  SHORT_SHOT_S: 3,
  MONTAGE_FILMED_S: 3600,
  // A cut is on a beat within two frames of it, as everywhere in cut0 (timeline-expand.mjs). Beats are
  // close together, so some cuts land on one by chance: the cuts under a song count only when so many
  // of them do that chance gives it less than once in a hundred, and a cut counts only when most of
  // those around it do. The share and the window are cut0's own.
  BEAT_FRAMES: 2,
  BEAT_CHANCE: 0.01,
  BEAT_AROUND: 7,
  BEAT_AROUND_ON: 5,
  // The camera moves the same way on both sides of a cut: each side pans or tilts at least this share
  // of the frame a second (cut0's own line for a pan, footage/derived-vision.mjs), seen within this
  // long of the cut, in directions this near and at speeds this alike. The last three are cut0's own.
  PAN_LEAST: 0.09,
  PAN_MOST: 0.65,
  SEEN_WITHIN_S: 0.5,
  SAME_WAY: Math.cos((20 * Math.PI) / 180),
  SAME_SPEED: 1.5,
  // Slow motion, sped up as a time-lapse, and a change of speed inside a shot. cut0's own.
  SLOW_MOST: 75,
  FAST_LEAST: 400,
  RAMP_TIMES: 1.5,
  // A cut to the same view this much larger. cut0's own.
  PUNCH_LEAST: 1.15,
  // A cold open comes before the titles, which start within this long: opens last one to four minutes.
  // It was filmed later than what follows the titles by at least an hour, and lasts at least 3 s. The
  // last two are cut0's own.
  OPEN_MOST_S: 240,
  OPEN_LEAST_S: 3,
  OPEN_LATER_S: 3600,
  // What happens at a cut is played from this long before it, or before the sound that comes in early: what
  // was heard before has to be in the ear for the new sound to be noticed. cut0's own.
  PLAY_BEFORE_S: 1.5,
});
const R = RULES;

// What cut0 finds, in the order a reader is told them: the most telling first.
export const FOUND = Object.freeze([
  'cold-open', 'montage', 'j-cut', 'l-cut', 'jump-cut', 'cutaway', 'match-cut', 'punch-in', 'freeze-frame', 'speed-ramp',
  'slow-motion', 'time-lapse', 'hold', 'dip-to-color', 'fade', 'dissolve', 'hit-point', 'cut-on-beat',
]);
const RANK = new Map(FOUND.map((id, i) => [id, i]));
// Those that happen where two shots meet: from the second one's start on there is nothing left to hear or see of them.
const AT_A_CUT = new Set(['j-cut', 'l-cut', 'jump-cut', 'cutaway', 'match-cut', 'punch-in', 'dip-to-color', 'dissolve', 'hit-point', 'cut-on-beat']);

// ---------- words ----------
const r2 = (x) => Math.round(x * 100) / 100;
const r3 = (x) => Math.round(x * 1000) / 1000;
const many = (n, one) => `${n} ${one}${n === 1 ? '' : 's'}`;
const tenths = (s) => `${Math.round(s * 10) / 10} s`;
// A short time as an editor counts it, in frames, up to a second; a longer one in seconds.
const short = (s, fps) => (fps && Math.round(s * fps) <= Math.round(fps) ? many(Math.round(s * fps), 'frame') : tenths(s));
const long = (s) => (s < 5400 ? `${Math.round(s / 60)} minutes` : s < 172800 ? `${Math.round(s / 3600)} hours` : `${Math.round(s / 86400)} days`);
const nameOf = (concept) => staticConceptsMap().get(concept)?.prefLabel ?? concept;

// ---------- the pictures as they are seen ----------
const EPS = 1e-6;
const inside = (x, t) => x.at <= t + EPS && x.end > t + EPS;

// The pictures of a sheet in the order they are seen, the highest one on top: each from where it
// starts to where another takes its place. A clip cut in two that plays straight on is one picture.
// mixed: more than one picture at once, or one cut0 cannot be sure hides the other.
export function picturesOf(sheet) {
  const { shots, over, joins, frame } = sheet;
  const marks = [...new Set([...shots, ...over].flatMap((x) => [x.at, x.end]).map((t) => Math.round(t * 1e6) / 1e6))].sort((a, b) => a - b);
  const out = [];
  for (let i = 0; i + 1 < marks.length; i++) {
    const [a, b] = [marks[i], marks[i + 1]];
    const m = (a + b) / 2;
    const shot = shots.find((s) => inside(s, m)) ?? null;
    const on = over.filter((o) => inside(o, m));
    const lane = Math.max(...on.map((o) => o.lane), -Infinity);
    const top = on.filter((o) => o.lane === lane);
    const x = top[0] ?? shot;
    if (!x) continue;
    const mixed = top.length > 1 || on.some((o) => o.mixed) || !!x.mixed;
    const last = out.at(-1);
    if (last && last.of === x && last.mixed === mixed && Math.abs(last.end - a) < EPS) { last.end = b; continue; }
    out.push({ of: x, at: a, end: b, shot: shot?.n ?? null, over: !!top[0], mixed, clip: x.clip, in: x.in === null ? null : x.in + (a - x.at) * speedOf(x), still: x.still, held: x.held || !!shot?.held, look: x.look, speed: x.speed });
  }
  const seen = [];
  for (const p of out) {
    const q = seen.at(-1);
    const on = q && Math.abs(q.end - p.at) < EPS && q.clip && q.clip === p.clip && q.over === p.over && !q.mixed && !p.mixed && q.look === p.look
      && plain(q) && plain(p) && q.in !== null && p.in !== null && Math.abs((p.in - p.at) - (q.in - q.at)) < frame / 2 && !joins.some((j) => inside(j, p.at - EPS) || Math.abs(j.at - p.at) < frame);
    if (on) { q.end = p.end; (q.joined ??= []).push(p.shot); } else seen.push(p);
  }
  return seen.map((p, i) => ({ ...p, i, out: p.in === null ? null : p.in + (p.end - p.at) * speedOf(p) }));
}
const speedOf = (x) => (typeof x.speed === 'number' && x.speed > 0 ? x.speed / 100 : 1);
// It plays its clip at its own speed, as far as anything says.
const plain = (p) => p.speed === null || p.speed === 100;
const footage = (p) => !!p && !!p.clip && !p.mixed && !p.held;

// ---------- the camera between two moments of a clip ----------
// The looks the picture step took of a clip between two times: null when one of them is missing.
function looksBetween(look, a, b) {
  const list = look?.frames;
  if (!Array.isArray(list) || !(b > a)) return null;
  const got = list.filter((f) => f.t >= a - 1 && f.t <= b + 1);
  if (!got.length || got[0].t > a + 1 || got.at(-1).t < b - 1) return null;
  for (let i = 0; i < got.length; i++) {
    if (!Array.isArray(got[i].moves) || !Number.isFinite(got[i].moves[0]) || !Number.isFinite(got[i].moves[1])) return null;
    if (i && got[i].t - got[i - 1].t > 2) return null;
  }
  return got;
}
// How far the camera went from a to b, as a share of the frame, from its movement at each look; null
// when that is not known, or the clip itself holds a cut there.
function travelled(look, a, b) {
  const got = looksBetween(look, a, b);
  if (!got) return null;
  let [x, y, g, fast] = [0, 0, 0, 0];
  for (let i = 0; i < got.length; i++) {
    const f = got[i];
    if (i && typeof f.change === 'number' && f.change >= SHOT_CHANGE_THRESHOLD) return null;
    const from = Math.max(a, i ? (got[i - 1].t + f.t) / 2 : -Infinity);
    const to = Math.min(b, i + 1 < got.length ? (f.t + got[i + 1].t) / 2 : Infinity);
    fast = Math.max(fast, Math.hypot(f.moves[0], f.moves[1]));
    if (to <= from) continue;
    x += f.moves[0] * (to - from);
    y += f.moves[1] * (to - from);
    g += (Number.isFinite(f.grow) ? f.grow : 0) * (to - from);
  }
  return { shift: Math.hypot(x, y), grow: g, fast };
}
// The camera's movement at the look nearest to a time, inside [a, b].
function moveAt(look, t, a, b) {
  let best = null;
  for (const f of look?.frames ?? []) {
    if (f.t < a || f.t > b || Math.abs(f.t - t) > R.SEEN_WITHIN_S || !Array.isArray(f.moves)) continue;
    if (!best || Math.abs(f.t - t) < Math.abs(best.t - t)) best = f;
  }
  return best && Number.isFinite(best.moves[0]) && Number.isFinite(best.moves[1]) ? best.moves : null;
}

// ---------- the rules ----------
// Everything found in a sheet, and for each shot what is settled not to be there, with what is there
// instead. { found: [...], settled: Map(shot -> Map(concept -> { line, was, value })) }
export function findTechniques(sheet) {
  const { fps, frame } = sheet;
  const pics = picturesOf(sheet);
  const found = [];
  const settled = new Map();
  // was: what a version did, after its name, where another one differs from it (differences below).
  const yes = (concept, shot, at, line, was, numbers, more = {}) => {
    if (shot === null) return;
    found.push({ concept, shot, at_s: r3(at), ...(fps ? { at_frame: Math.round(at * fps) } : {}), numbers, line, was, ...more });
  };
  const no = (concept, shot, line, was, value = null) => {
    if (shot === null) return;
    if (!settled.has(shot)) settled.set(shot, new Map());
    settled.get(shot).set(concept, { line, was, value });
  };
  // Where nothing is known of the sound: at the border of two parts, and in a part whose version file
  // says nothing of it.
  const deaf = (t) => sheet.edges.some((x) => Math.abs(x - t) < frame) || (sheet.deaf ?? []).some((x) => x.at < t + frame && x.end > t - frame);
  const fadeAt = (t) => sheet.joins.find((j) => j.at - frame <= t && j.end + frame >= t) ?? null;
  // A clean cut between two pictures, seen as one: nothing fades there and no picture is unsure.
  const cutAt = (i) => {
    const [p, n] = [pics[i - 1], pics[i]];
    return p && n && Math.abs(p.end - n.at) < EPS && !p.held && !n.held && !fadeAt(n.at) ? [p, n] : null;
  };

  // Sound before the picture, and after it.
  for (let i = 1; i < pics.length; i++) {
    const c = cutAt(i);
    if (!c || !sheet.sounds || !footage(c[0]) || !footage(c[1]) || c[0].over || c[1].over || deaf(c[1].at)) continue;
    const [p, n] = c;
    const t = n.at;
    const own = (pic) => (!plain(pic) || pic.in === null || pic.still ? null : sheet.sounds.filter((s) => s.clip === pic.clip && !s.retimed && s.in !== null && Math.abs((s.in - s.at) - (pic.in - pic.at)) <= frame + EPS));
    // The same clip seen in step a little earlier or later: its sound only ran on while another picture stood there.
    const inStep = (pic, a, b) => pics.some((q) => q !== pic && q.clip === pic.clip && q.in !== null && q.at < b - EPS && q.end > a + EPS && Math.abs((q.in - q.at) - (pic.in - pic.at)) <= frame + EPS);
    const sized = (x) => ({ sound_s: r3(x), ...(fps ? { sound_frames: Math.round(x * fps) } : {}) });
    const next = own(n);
    if (next?.length && !next.some((s) => s.held || s.from_unknown)) {
      const on = next.filter((s) => s.at < n.end - EPS && s.end >= t - frame);
      const first = on.length ? on.reduce((m, s) => (s.at < m.at ? s : m)) : null;
      if (first) {
        const lead = t - first.at;
        const heard = lead <= frame / 2 || sheet.heard(first, first.at, t);
        if (lead <= R.SOUND_EARLY_S) {
          if (lead > -frame / 2) no('j-cut', n.shot, lead < frame / 2 ? 'The sound comes in with the picture.' : `The sound comes in ${short(lead, fps)} before the picture.`, lead < frame / 2 ? 'had them together' : `had it ${short(lead, fps)} before the picture`, lead);
        } else if (first.at >= p.at - frame / 2 && heard && !inStep(n, first.at - frame, t)) {
          yes('j-cut', n.shot, first.at, `The sound comes in ${short(lead, fps)} before the picture.`, `had it ${short(lead, fps)} before the picture`, sized(lead), { value: lead, cut_s: r3(t) });
        }
      }
    }
    const before = own(p);
    if (before?.length && !before.some((s) => s.held || s.to_unknown)) {
      const on = before.filter((s) => s.end > p.at + EPS && s.at <= t + frame);
      const last = on.length ? on.reduce((m, s) => (s.end > m.end ? s : m)) : null;
      if (last) {
        const trail = last.end - t;
        const heard = trail <= frame / 2 || sheet.heard(last, t, last.end);
        if (trail <= R.SOUND_LATE_S) {
          if (trail > -frame / 2) no('l-cut', n.shot, trail < frame / 2 ? 'The sound of the shot before ends with its picture.' : `The sound of the shot before goes on for ${short(trail, fps)} under this one.`, trail < frame / 2 ? 'ended it with its picture' : `let it go on for ${short(trail, fps)}`, trail);
        } else if (last.end <= n.end + frame / 2 && heard && !inStep(p, t, last.end + frame)) {
          yes('l-cut', n.shot, t, `The sound of the shot before goes on for ${short(trail, fps)} under this one.`, `let it go on for ${short(trail, fps)}`, sized(trail), { value: trail, to_s: r3(last.end) });
        }
      }
    }
  }

  // A jump inside one shot, and the same view again but larger.
  for (const p of pics) for (const n of p.joined ?? []) no('jump-cut', n, 'The shot plays straight on over this cut.', 'played straight on');
  for (let i = 1; i < pics.length; i++) {
    const c = cutAt(i);
    if (!c) continue;
    const [p, n] = c;
    if (!footage(p) || !footage(n)) continue;
    if (p.clip !== n.clip) { no('jump-cut', n.shot, 'This shot is another clip than the one before it.', 'had another clip before it'); continue; }
    if (p.still || n.still || p.in === null || n.in === null || p.speed !== n.speed || p.of.retimed || n.of.retimed) continue;
    const gone = n.in - p.out;
    const larger = typeof p.of.scale === 'number' && typeof n.of.scale === 'number' && p.of.scale > 0 ? n.of.scale / p.of.scale : null;
    const way = gone > frame / 2 ? travelled(sheet.look(p.clip), p.out, n.in) : { shift: 0, grow: 0, fast: 0 };
    const still = way && way.shift <= R.VIEW_SHIFT && Math.abs(way.grow) <= R.VIEW_GROW && way.fast < R.PAN_MOST;
    if (larger !== null && larger >= R.PUNCH_LEAST && gone >= -frame / 2 && gone <= R.JUMP_MOST_S && still && p.of.reframe === n.of.reframe) {
      yes('punch-in', n.shot, n.at, `The same view, ${r2(larger)} times as large from here.`, `had it ${r2(larger)} times as large`, { times_as_large: r2(larger) }, { value: larger });
      continue;
    }
    if (gone < frame / 2) { if (gone > -frame / 2) no('jump-cut', n.shot, 'The shot plays straight on over this cut.', 'played straight on'); continue; }
    if (p.look !== n.look || gone < R.JUMP_LEAST_S || gone > R.JUMP_MOST_S || !still) continue;
    yes('jump-cut', n.shot, n.at, `${cap(short(gone, fps))} of the same shot ${short(gone, fps) === '1 frame' ? 'is' : 'are'} left out, and the camera stands where it stood.`, `left out ${short(gone, fps)} of one shot here`,
      { left_out_s: r3(gone), ...(fps ? { left_out_frames: Math.round(gone * fps) } : {}), camera_shift: r3(way.shift) }, { value: gone });
  }

  // Away from a shot and back to it, while it goes on underneath.
  for (let i = 1; i + 1 < pics.length; i++) {
    const [p, x, n] = [pics[i - 1], pics[i], pics[i + 1]];
    if (!cutAt(i) || !cutAt(i + 1) || ![p, x, n].every(footage) || p.clip === x.clip || p.clip !== n.clip || p.in === null || n.in === null || !plain(p) || !plain(n)) continue;
    if (Math.abs((n.in - n.at) - (p.in - p.at)) > frame + EPS) continue;
    // Two clips that take turns are two sides of one scene, not one shot left for another.
    if (pics[i - 2]?.clip === x.clip || pics[i + 2]?.clip === x.clip) continue;
    const away = x.end - x.at;
    const under = !sheet.sounds || deaf(x.at) ? [] : sheet.sounds.filter((s) => s.clip === p.clip && s.in !== null && !s.retimed && !s.held && Math.abs((s.in - s.at) - (p.in - p.at)) <= frame + EPS);
    const runs = under.some((s) => s.at <= x.at + frame && s.end >= x.end - frame && sheet.heard(s, x.at, x.end));
    // It stops somewhere under the other picture, or cut0 does not know: then nothing is said of it.
    const stops = under.length > 0 && !under.some((s) => s.from_unknown || s.to_unknown || (s.at < x.end - frame && s.end > x.at + frame));
    yes('cutaway', x.shot, x.at, `The picture leaves the shot for ${tenths(away)}${runs ? ' while its sound goes on' : ''}, and comes back to it.`, `left the shot for ${tenths(away)}`, { away_s: r3(away), ...(runs || stops ? { sound_goes_on: runs } : {}) }, { value: away, to_s: r3(x.end), ...(x.over ? { over: true } : {}) });
  }

  // The camera moves the same way before the cut and after it.
  for (let i = 1; i < pics.length; i++) {
    const c = cutAt(i);
    if (!c || !footage(c[0]) || !footage(c[1]) || c[0].clip === c[1].clip) continue;
    const [p, n] = c;
    if (p.in === null || n.in === null || p.still || n.still || !plain(p) || !plain(n) || p.of.retimed || n.of.retimed) continue;
    const a = moveAt(sheet.look(p.clip), p.out, p.in, p.out);
    const b = moveAt(sheet.look(n.clip), n.in, n.in, n.out);
    if (!a || !b) continue;
    const [sa, sb] = [Math.hypot(...a), Math.hypot(...b)];
    const pans = (s) => s >= R.PAN_LEAST && s < R.PAN_MOST;
    if (!pans(sa) || !pans(sb)) { no('match-cut', n.shot, 'The camera does not move the same way on both sides of the cut.', 'did not have the same movement on both sides'); continue; }
    if ((a[0] * b[0] + a[1] * b[1]) / (sa * sb) < R.SAME_WAY || Math.max(sa, sb) / Math.min(sa, sb) > R.SAME_SPEED) continue;
    const way = Math.abs(a[0]) >= Math.abs(a[1]) ? (a[0] > 0 ? 'right' : 'left') : (a[1] > 0 ? 'down' : 'up');
    yes('match-cut', n.shot, n.at, `The camera moves ${way} at about the same speed on both sides of the cut.`, 'had the same movement on both sides', { way, before: r3(sa), after: r3(sb) }, { value: 1 });
  }

  // A shot that stays.
  for (let i = 0; i < pics.length; i++) {
    const p = pics[i];
    if (!footage(p) || p.over) continue;
    const near = [-2, -1, 1, 2].map((d) => pics[i + d]).filter(Boolean);
    if (near.length < 3 || near.some((q) => q.mixed)) continue;
    // Only shots that follow each other without a hole between them.
    if (pics.slice(Math.max(1, i - 1), i + 3).some((q) => Math.abs(pics[q.i - 1].end - q.at) > EPS)) continue;
    const [stays, longest] = [p.end - p.at, Math.max(...near.map((q) => q.end - q.at))];
    if (stays >= R.HOLD_LEAST_S && stays >= R.HOLD_TIMES * longest) {
      yes('hold', p.shot, p.at, `It stays ${tenths(stays)}; the longest of the ${near.length} shots around it stays ${tenths(longest)}.`, `showed it for ${tenths(stays)}`, { stays_s: r3(stays), longest_around_s: r3(longest), around: near.length }, { value: stays, to_s: r3(p.end) });
    } else no('hold', p.shot, `It stays ${tenths(stays)}; the longest of the ${near.length} shots around it stays ${tenths(longest)}.`, `showed it for ${tenths(stays)}`, stays);
  }

  // Cuts under a song of the version's own.
  for (const s of sheet.songs) {
    if (!s.beats.length && !s.marks.length) continue;
    const cuts = [];
    for (let i = 1; i < pics.length; i++) {
      const c = cutAt(i);
      if (!c || c[1].at <= s.at + EPS || c[1].at >= s.end - EPS || c[0].mixed || c[1].mixed) continue;
      // Where two songs play at once nobody can say which one a cut follows.
      if (sheet.songs.some((o) => o !== s && o.at <= c[1].at && o.end >= c[1].at)) continue;
      cuts.push(c[1]);
    }
    if (fps && s.beats.length > 1 && cuts.length) {
      const near = cuts.map((n) => { const b = nearest(s.beats, n.at); return { n, off: (n.at - b) * fps, on: Math.abs(n.at - b) * fps <= R.BEAT_FRAMES + 1e-3 }; });
      const on = near.filter((x) => x.on).length;
      const step = (s.beats.at(-1) - s.beats[0]) / (s.beats.length - 1);
      const chance = Math.min(1, (2 * R.BEAT_FRAMES) / fps / step);
      const meant = atLeast(cuts.length, on, chance) <= R.BEAT_CHANCE;
      near.forEach((x, i) => {
        const off = Math.round(x.off) || 0;
        const was = off === 0 ? 'had it on the beat' : `had it ${many(Math.abs(off), 'frame')} ${off > 0 ? 'after' : 'before'} the beat`;
        if (!x.on) { no('cut-on-beat', x.n.shot, `The cut is ${many(Math.abs(off), 'frame')} ${off > 0 ? 'after' : 'before'} the nearest beat.`, was, x.off); return; }
        const a = Math.max(0, Math.min(i - (R.BEAT_AROUND - 1) / 2, near.length - R.BEAT_AROUND));
        const around = near.slice(a, a + R.BEAT_AROUND);
        const need = around.length < R.BEAT_AROUND ? around.length : R.BEAT_AROUND_ON;
        if (!meant || around.filter((y) => y.on).length < need) return;
        const down = s.downbeats.length ? Math.abs(nearest(s.downbeats, x.n.at) - x.n.at) * fps <= R.BEAT_FRAMES + 1e-3 : null;
        yes('cut-on-beat', x.n.shot, x.n.at, `The cut is ${off === 0 ? 'on' : `${many(Math.abs(off), 'frame')} from`} ${down ? 'the first beat of a bar' : 'a beat'}; ${on === cuts.length ? 'every cut' : `${on} of the ${cuts.length} cuts`} under the song ${on === cuts.length ? 'is' : 'are'} on one.`, was,
          { off_frames: off, first_of_bar: down, on_a_beat: on, cuts: cuts.length }, { value: x.off });
      });
    }
    for (const m of s.marks) {
      const hit = fps ? cuts.find((n) => Math.abs(n.at - m.t) * fps <= R.BEAT_FRAMES + 1e-3) : null;
      if (hit) yes('hit-point', hit.shot, hit.at, `The cut lands on the ${m.kind} of the song.`, `had it on the ${m.kind}`, { mark: m.kind, off_frames: Math.round((hit.at - m.t) * fps) }, { value: 1 });
    }
  }

  // A run of short shots under one song that sums up a longer time.
  for (let i = 0; i < pics.length; i++) {
    let j = i;
    const ok = (p) => footage(p) && p.end - p.at < R.SHORT_SHOT_S - EPS;
    if (!ok(pics[i])) continue;
    while (j + 1 < pics.length && ok(pics[j + 1]) && Math.abs(pics[j].end - pics[j + 1].at) < EPS) j++;
    for (const s of sheet.songs) {
      const run = pics.slice(i, j + 1).filter((p) => p.at >= s.at - frame && p.end <= s.end + frame);
      if (run.length < R.MONTAGE_SHOTS) continue;
      const when = run.filter((p) => typeof p.of.taken === 'number' && p.in !== null);
      if (new Set(when.map((p) => p.clip)).size < R.MONTAGE_SHOTS) continue;
      const times = when.map((p) => p.of.taken + p.in);
      const spans = Math.max(...times) - Math.min(...times);
      if (spans < R.MONTAGE_FILMED_S) continue;
      const lasts = run.at(-1).end - run[0].at;
      yes('montage', run[0].shot, run[0].at, `${many(run.length, 'shot')} in ${tenths(lasts)} under one song, filmed over ${long(spans)}.`, `had ${many(run.length, 'shot')} in ${tenths(lasts)}`, { shots: run.length, lasts_s: r3(lasts), filmed_over_s: Math.round(spans) },
        { value: run.length, to_s: r3(run.at(-1).end), shots: [run[0].shot, run.at(-1).shot], whole: true });
      break;
    }
    i = j;
  }

  // What the version says of its own transitions.
  for (const j of sheet.joins) {
    if (j.unknown || !j.concept || j.held) continue;
    const lasts = j.end - j.at;
    // With no picture before it or none after it, the picture comes up or goes down.
    const seen = (t) => pics.find((p) => p.at <= t && p.end > t) ?? null;
    const [first, last] = [!seen(j.at - frame / 2), !seen(j.end + frame / 2)];
    const at = last ? seen(j.end - frame / 2) : pics.find((p) => p.at >= j.at - frame && p.at <= j.end + frame) ?? null;
    if (!at || at.held || at.mixed || (first && last)) continue;
    const concept = first || last ? 'fade' : j.concept;
    if (concept === 'fade' && !first && !last) continue;
    const words = { dissolve: `The two shots run into each other over ${short(lasts, fps)}.`, fade: `The picture fades ${first ? 'in' : 'out'} over ${short(lasts, fps)}.`, 'dip-to-color': `The picture goes through a plain colour for ${short(lasts, fps)}.` }[concept];
    yes(concept, at.shot, j.at, lasts > 0 ? words : words.replace(/ (?:over|for) .*\.$/, '.'), { dissolve: 'had a dissolve', fade: 'had a fade', 'dip-to-color': 'went through a plain colour' }[concept] + (lasts > 0 ? ` ${concept === 'dip-to-color' ? 'for' : 'of'} ${short(lasts, fps)}` : ''), lasts > 0 ? { lasts_s: r3(lasts), ...(fps ? { lasts_frames: Math.round(lasts * fps) } : {}) } : {}, { value: lasts, to_s: r3(j.end) });
  }
  for (let i = 1; i < pics.length; i++) if (cutAt(i)) for (const c of ['dissolve', 'fade', 'dip-to-color']) no(c, pics[i].shot, 'A plain cut.', 'had a plain cut');

  // The speed a shot plays at, where the version says it.
  for (const s of sheet.shots) {
    if (s.held || !s.clip) continue;
    const of = (v) => `${Math.round(v)} percent of its speed`;
    const played = (v) => (Math.round(v) === 100 ? 'played it at full speed' : `played it at ${Math.round(v)} percent`);
    if (s.speeds?.length > 1) {
      const real = s.speeds.filter((v) => v > 0);
      const [least, most] = [Math.min(...real), Math.max(...real)];
      if (s.speeds.includes(0)) yes('freeze-frame', s.n, s.at, 'One frame of the shot is held still.', 'held one frame still', { speeds: s.speeds }, { value: 0 });
      if (real.length > 1 && s.smooth && most >= R.RAMP_TIMES * least) yes('speed-ramp', s.n, s.at, `The speed goes from ${Math.round(real[0])} to ${Math.round(real.at(-1) === real[0] ? (real[0] === least ? most : least) : real.at(-1))} percent inside the shot.`, 'changed the speed inside the shot', { speeds: s.speeds }, { value: most / least });
      continue;
    }
    if (typeof s.speed !== 'number') continue;
    if (s.speed === 0) yes('freeze-frame', s.n, s.at, `One frame is held still for ${tenths(s.end - s.at)}.`, `held it still for ${tenths(s.end - s.at)}`, { stays_s: r3(s.end - s.at) }, { value: 0, to_s: r3(s.end) });
    else if (s.speed > 0 && s.speed <= R.SLOW_MOST) yes('slow-motion', s.n, s.at, `It plays at ${of(s.speed)}.`, played(s.speed), { speed: s.speed }, { value: s.speed, to_s: r3(s.end) });
    else if (s.speed >= R.FAST_LEAST) yes('time-lapse', s.n, s.at, `It plays ${r2(s.speed / 100)} times as fast.`, `played it ${r2(s.speed / 100)} times as fast`, { speed: s.speed }, { value: s.speed, to_s: r3(s.end) });
    if (s.speed > R.SLOW_MOST) no('slow-motion', s.n, `It plays at ${of(s.speed)}.`, played(s.speed), s.speed);
  }

  // The film starts before its titles, with something filmed later than what comes after them.
  const title = sheet.opening ? sheet.titles.reduce((m, x) => (m && m.at <= x.at ? m : x), null) : null;
  if (title && title.at >= R.OPEN_LEAST_S && title.at <= R.OPEN_MOST_S) {
    const clock = (p) => (footage(p) && typeof p.of.taken === 'number' && p.in !== null ? p.of.taken + p.in : null);
    const open = pics.filter((p) => p.end <= title.at + frame && p.at < title.at);
    const after = pics.filter((p) => p.at >= title.at - frame && p.clip).slice(0, 3);
    const [a, b] = [open.map(clock), after.map(clock)];
    if (open.length && after.length === 3 && ![...a, ...b].includes(null)) {
      const later = Math.min(...a) - Math.max(...b);
      if (later >= R.OPEN_LATER_S) {
        yes('cold-open', open[0].shot, open[0].at, `It opens with ${many(open.length, 'shot')} filmed ${long(later)} after what follows the title.`, `opened with ${many(open.length, 'shot')} from later`, { shots: open.length, title_at_s: r3(title.at), filmed_later_s: Math.round(later) },
          { value: open.length, to_s: r3(title.at), shots: [open[0].shot, open.at(-1).shot], whole: true });
      }
    }
  }

  found.sort((x, y) => (x.cut_s ?? x.at_s) - (y.cut_s ?? y.at_s) || RANK.get(x.concept) - RANK.get(y.concept));
  return { found, settled, frame, fps };
}

const cap = (s) => s[0].toUpperCase() + s.slice(1);
function nearest(sorted, t) {
  let best = sorted[0];
  let [lo, hi] = [0, sorted.length - 1];
  while (lo <= hi) {
    const m = (lo + hi) >> 1;
    if (Math.abs(sorted[m] - t) < Math.abs(best - t)) best = sorted[m];
    if (sorted[m] < t) lo = m + 1; else hi = m - 1;
  }
  return best;
}
// The chance that at least k of n land when each lands with chance p.
function atLeast(n, k, p) {
  if (k <= 0 || p >= 1) return 1;
  let term = (1 - p) ** n;
  if (!(term > 0)) return 0;
  let under = 0;
  for (let i = 0; i < k; i++) { under += term; term *= ((n - i) / (i + 1)) * (p / (1 - p)); }
  return Math.max(0, 1 - under);
}

// ---------- what a reader gets ----------
// One technique as it is told: its name, where, the numbers, the sentence, and for one at a cut the
// moment to play it from (play_from_s), so that it is heard and seen to happen. measured says that cut0
// worked it out; an agent's word is told beside it as { measured: false, by }.
export function told(x) {
  const { concept, shot, at_s, at_frame, to_s, shots, numbers, line, cut_s, over } = x;
  return { concept, label: nameOf(concept), measured: true, ...(shots ? { shots } : { shot }), at_s, ...(at_frame !== undefined ? { at_frame } : {}), ...(to_s !== undefined ? { to_s } : {}), ...(cut_s !== undefined ? { cut_s } : {}), ...(over ? { over: true } : {}), ...(AT_A_CUT.has(concept) ? { play_from_s: r3(Math.max(0, at_s - R.PLAY_BEFORE_S)) } : {}), numbers, line };
}
const ordered = (list) => [...list].sort((a, b) => RANK.get(a.concept) - RANK.get(b.concept) || a.at_s - b.at_s);
// Those of one shot, the most telling first, and those of the version as a whole.
export function byShot(read) {
  const map = new Map();
  for (const x of read.found) if (!x.whole) { if (!map.has(x.shot)) map.set(x.shot, []); map.get(x.shot).push(x); }
  return new Map([...map].map(([n, list]) => [n, ordered(list).map(told)]));
}
export const ofWhole = (read) => ordered(read.found.filter((x) => x.whole)).map(told);
// How often each is used, by its name.
export function countsOf(read) {
  const n = new Map();
  for (const x of read.found) n.set(x.concept, (n.get(x.concept) ?? 0) + 1);
  return [...n].sort((a, b) => RANK.get(a[0]) - RANK.get(b[0])).map(([concept, count]) => ({ concept, label: nameOf(concept), count }));
}

// How two versions of a part differ in what cut0 finds, shot by shot: pairs are [shot in a, shot in b].
// Said from b's side: what it does now, then what a did. other: a's name, as a sentence starts with it.
// Only where both are settled.
export function differences(a, b, pairs, other = 'The version before') {
  const at = (read) => { const m = new Map(); for (const x of read.found) if (!x.whole) m.set(`${x.shot} ${x.concept}`, m.get(`${x.shot} ${x.concept}`) ?? x); return m; };
  const [fa, fb] = [at(a), at(b)];
  // One frame is the least that can differ.
  const step = Math.max(a.frame, b.frame) * 0.75;
  const out = [];
  for (const [na, nb] of pairs) {
    for (const concept of FOUND) {
      const [x, y] = [fa.get(`${na} ${concept}`) ?? null, fb.get(`${nb} ${concept}`) ?? null];
      const [p, q] = [x ?? a.settled.get(na)?.get(concept) ?? null, y ?? b.settled.get(nb)?.get(concept) ?? null];
      if ((!x && !y) || !p || !q || p.was === q.was) continue;
      // Both have it: told when what it rests on differs, for the techniques that have a size.
      if (x && y && (!SIZED.has(concept) || Math.abs(x.value - y.value) < step)) continue;
      out.push({
        concept, label: nameOf(concept), shot_a: na, shot_b: nb, in_a: !!x, in_b: !!y, ...(x ? { a: x.numbers } : {}), ...(y ? { b: y.numbers } : {}),
        line: `${q.line} ${other} ${p.was}.`,
      });
    }
  }
  return out.sort((x, y) => x.shot_b - y.shot_b || RANK.get(x.concept) - RANK.get(y.concept));
}
const SIZED = new Set(['j-cut', 'l-cut', 'dissolve', 'fade', 'dip-to-color', 'slow-motion']);

// ---------- sheets ----------
const num = (q) => (q === null || q === undefined ? null : q.toNumber());
const FRAME_UNKNOWN = 1 / 30;
// What a transition is called, as a technique: null for one cut0 has no name for.
export function transitionConcept(name) {
  const s = String(name ?? '').toLowerCase();
  if (/dip|flash|fade to colou?r|through (?:black|white)/.test(s)) return 'dip-to-color';
  if (/^\s*fade/.test(s)) return 'fade';
  if (/^\s*(?:(?:cross|lap|x)[ _-]*)?(?:dissolve|mix)\s*$/.test(s)) return 'dissolve';
  return null;
}
const NO_TRANSITION = /^\s*(?:|none|(?:hard|straight|plain)?[ _-]*cut)\s*$/i;

// A version cut0 lays out (timeline-expand.mjs resolveRef or expandSegments): active, the shots as the
// reader is told them, in order; clipOf, the clip a copy stands for; helpers, the checks' readers
// (continuity/context.mjs); sigs, each clip's vision.frames; edges, film times where two parts meet,
// across which a part's sound was not read; opening, whether the version starts the film.
export function sheetOf({ ctx, helpers, tl, active, clipOf = (id) => id, sigs, fps, edges = [], opening = false }) {
  const owner = !!ctx.reader.owner;
  const frame = fps ? 1 / fps : FRAME_UNKNOWN;
  const effects = new Map();
  const effectsOf = (it) => {
    if (!it.sequence || !it.run || !it.item) return [];
    const key = `${it.sequence}\0${it.run}`;
    if (!effects.has(key)) {
      const m = new Map();
      for (const o of helpers.seqObs(it.sequence, it.run, 'fcp.effect')) { const k = o.value?.item; if (!m.has(k)) m.set(k, []); m.get(k).push(o.value); }
      effects.set(key, m);
    }
    return effects.get(key).get(String(it.item).split('/')[0]) ?? [];
  };
  const isSpeed = (e) => /^(?:retime|ffretime(?:audio)?)$/i.test(String(e.name ?? '')) || (e.params ?? []).some((p) => p?.param === 'Speed');
  // How a shot's picture is shown: what Final Cut does to it, and where inside a compound clip it lies.
  const lookOf = (it) => JSON.stringify([String(it.item ?? '').split('/').slice(1), effectsOf(it).filter((e) => !isSpeed(e)).map((e) => [e.name ?? e.id ?? null, e.params ?? null, e.values ?? null])]);
  const speedsOf = (it) => {
    if (!it.retimed) return { speed: null };
    for (const e of effectsOf(it)) {
      const p = (e.params ?? []).find((x) => x?.param === 'Speed');
      if (!p) continue;
      if (Array.isArray(p.values) && p.values.length > 1) return { speed: null, speeds: p.values.map(Number), smooth: (p.interpolation ?? []).some((x) => x && x !== 'none') };
      const v = Number(p.value ?? p.values?.[0]);
      if (Number.isFinite(v)) return { speed: v };
    }
    return { speed: null };
  };
  const taken = (id) => {
    const t = helpers.latestAssetObs(id, 'meta.taken')[0]?.value?.time ?? ctx.assetOf(id)?.taken ?? null;
    const ms = t ? Date.parse(t) : NaN;
    return Number.isFinite(ms) ? ms / 1000 : null;
  };
  const piece = (it, lane) => {
    const id = it.asset ?? it.libAsset ?? null;
    const asset = id ? ctx.assetOf(id) : null;
    const held = !owner && !!it.held;
    const { still, picture } = kindsOf(asset);
    const s = speedsOf(it);
    return {
      at: num(it.at), end: num(it.end), lane, kind: it.kind, clip: id && picture ? clipOf(id) : null, in: num(it.sourceIn), still, held,
      retimed: !!it.retimed, ...s, look: lookOf(it), taken: id && !held && !still ? taken(id) : null, asset,
    };
  };
  // A picture cut0 can see whole: a clip or a still. A title on its own is a card; anything else (a
  // compound clip it could not open, a drawn background) may hold more than one picture.
  const shots = active.map((it, i) => { const p = piece(it, 0); return { n: i + 1, ...p, mixed: !p.clip && it.kind !== 'title' }; });
  const full = fullFrame(ctx, tl, active);
  const over = (tl.overlays ?? []).filter((o) => o.kind !== 'title').map((o) => {
    const p = piece(o, o.lane);
    const size = displaySizeOf(p.asset);
    // It hides what is under it only when it fills the frame and nothing was done to its picture.
    const hides = !!p.clip && !p.still && !effectsOf(o).some((e) => !isSpeed(e)) && !!size && size[0] / size[1] >= full - 0.01;
    return { ...p, mixed: !hides };
  });
  const names = new Map();
  const joins = (tl.transitions ?? []).map((j) => {
    const key = `${j.sequence}\0${j.run}`;
    if (!names.has(key)) names.set(key, new Map(helpers.seqObs(j.sequence, j.run, 'fcp.transition').map((o) => [o.value?.item, o.value?.effects?.[0]])));
    const e = names.get(key).get(j.item);
    const concept = transitionConcept(typeof e === 'string' ? e : e?.name);
    return { at: num(j.at), end: num(j.end), concept: j.lane === 0 ? concept : null, unknown: !concept, held: !owner && !!j.held };
  });
  for (const t of tl.transition_ats ?? []) if (Number.isFinite(t)) joins.push({ at: t, end: t, concept: null, unknown: true });

  const sounds = [];
  const songs = [];
  const song = (id, from, at, end, db) => {
    if (songs.some((s) => s.id === id && Math.abs(s.at - at) < frame && Math.abs(s.from - from) < frame)) return;
    const series = ctx.getBeats(id);
    const put = (list) => (list ?? []).filter((t) => t >= from - EPS && t <= from + (end - at) + EPS).map((t) => at + (t - from));
    const last = songs.find((s) => s.id === id && Math.abs(s.end - at) < frame && Math.abs(s.from + (s.end - s.at) - from) < frame);
    const add = { beats: db <= R.OFF_DB ? [] : put(series?.beats?.length ? series.beats : series?.downbeats), downbeats: db <= R.OFF_DB ? [] : put(series?.downbeats), marks: db <= R.OFF_DB ? [] : helpers.songMarksOf(id).filter((m) => MARKED.has(m.kind) && m.t >= from && m.t <= from + (end - at)).map((m) => ({ kind: m.kind, t: at + (m.t - from) })) };
    if (last) { last.end = end; for (const k of ['beats', 'downbeats', 'marks']) last[k].push(...add[k]); } else songs.push({ id, at, end, from, ...add });
  };
  for (const tr of tl.audioTracks ?? []) {
    const id = tr.asset ?? tr.libAsset;
    const asset = id ? ctx.assetOf(id) : null;
    const held = !owner && !!tr.held;
    const at = num(tr.at);
    const end = num(tr.end);
    const from = num(tr.sourceIn);
    if (helpers.isMusicTrack(tr)) { if (!held && !tr.retimed && from !== null) song(id, from, at, end, helpers.trackVolumeDb(tr, 0, end - at)); continue; }
    if (!id || !kindsOf(asset).sound) continue;
    sounds.push({ clip: clipOf(id), at, end, in: from, retimed: !!tr.retimed, held, tr, id });
  }
  for (const s of tl.songs ?? []) {
    const at = num(s.filmIn);
    const end = s.filmOut ? num(s.filmOut) : num(tl.duration);
    if (end > at && (owner || !ctx.isAssetRangeHeld(s.asset, s.songIn, s.songIn.add(s.filmOut ? s.filmOut.sub(s.filmIn) : tl.duration.sub(s.filmIn))))) song(s.asset, num(s.songIn), at, end, 0);
  }
  for (const s of songs) { s.beats.sort((a, b) => a - b); s.downbeats.sort((a, b) => a - b); }
  return {
    fps, frame, shots, over, joins, sounds, songs, edges, opening,
    // Whether a sound can be heard from a to b: its level is not down, and its file is not silent there.
    heard(s, a, b) {
      if (helpers.trackVolumeDb(s.tr, a - s.at, b - s.at) <= R.OFF_DB) return false;
      return audible(ctx.getLoudness(s.id), s.in + (a - s.at), s.in + (b - s.at));
    },
    look: (clip) => sigs(clip),
    titles: [...(tl.overlays ?? []).filter((o) => o.kind === 'title'), ...active.filter((it) => it.kind === 'title')].map((o) => ({ at: num(o.at), end: num(o.end) })),
  };
}
// Whether a clip's sound is there from a to b, by its measured loudness; taken as there when nobody
// measured it. Each value is that of the 0.4 s that end with it. Sound before a or after b is not sound
// between them: a value counts when its 0.4 s lie between the two. Where none fits, both the last that
// ends by b and the first that starts at a have to be loud.
export function audible(loud, a, b) {
  if (!loud || !Array.isArray(loud.values) || !(loud.step > 0)) return true;
  const on = (k) => typeof loud.values[k] === 'number' && loud.values[k] > R.OFF_DB;
  const first = Math.max(0, Math.ceil((a + 0.4 - loud.t0) / loud.step - EPS));
  const last = Math.min(loud.values.length - 1, Math.floor((b - loud.t0) / loud.step + EPS));
  for (let k = first; k <= last; k++) if (on(k)) return true;
  if (first <= last) return false;
  return on(last < 0 ? first : last) && on(first >= loud.values.length ? last : first);
}
const MARKED = new Set(['drop', 'lift']);
// The frame's own shape: that of the sequence the version is cut in, else a wide screen's.
function fullFrame(ctx, tl, active) {
  const a = active.find((it) => it.sequence) ? ctx.assetOf(active.find((it) => it.sequence).sequence) : null;
  const size = displaySizeOf(a);
  return size ? size[0] / size[1] : 16 / 9;
}

// The looks of a clip for a reader: what is held is not in them. Kept for the length of one read.
export function looksFor(ctx, sigMap, clipsOf = (id) => [id]) {
  const kept = new Map();
  return (clip) => {
    if (!kept.has(clip)) {
      let got = null;
      for (const id of clipsOf(clip)) {
        const v = sigMap.get(id)?.get('vision.frames');
        if (!v) continue;
        const hold = ctx.mergedHoldOf(id);
        got = ctx.reader.owner && hold !== true ? v : underHold({ name: 'vision.frames', value: v }, hold)?.value ?? null;
        if (got) break;
      }
      kept.set(clip, got ? { frames: (got.frames ?? []).filter((f) => Number.isFinite(f?.t)).sort((a, b) => a.t - b.t) } : null);
    }
    return kept.get(clip);
  };
}

// A version file's shots, as the follower gives them (work-folders/follower.mjs): where each is, its
// range, speed, size, how it goes over into the next, and where its own sound starts and ends when the
// file says that (sound_in_s, sound_out_s). The file says nothing of songs. pieces: where a rendered piece
// covers them ([{ from_s, to_s }]): what is seen and heard there is the piece, so nothing is known of a
// shot under one.
export function sheetOfFile({ shots, fps = null, titles = null, pieces = [], look, takenOf = () => null, stillOf = () => false, heldOf = () => false, soundIn = () => true, loudOf = () => null, opening = false }) {
  const frame = fps ? 1 / fps : FRAME_UNKNOWN;
  const placed = shots.filter((s) => typeof s.film_in_s === 'number' && typeof s.film_out_s === 'number' && s.film_out_s > s.film_in_s);
  const list = placed.map((s) => {
    const under = pieces.some((p) => s.film_in_s < p.to_s - frame / 2 && s.film_out_s > p.from_s + frame / 2);
    const clip = s.missing || under ? null : s.clip ?? null;
    const [long, plays] = [s.film_out_s - s.film_in_s, typeof s.source_in_s === 'number' && typeof s.source_out_s === 'number' ? s.source_out_s - s.source_in_s : null];
    const speed = typeof s.speed === 'number' ? s.speed : null;
    // A place whose length is not that of the range, with no speed that says why, plays cut0 knows not what.
    const odd = plays !== null && Math.abs(plays / speedOf({ speed }) - long) > frame + EPS;
    return {
      n: s.index, at: s.film_in_s, end: s.film_out_s, lane: 0, kind: 'clip', clip, in: odd ? null : s.source_in_s ?? null, still: clip ? stillOf(s.asset) : false, held: clip ? heldOf(s) : false, retimed: false, speed,
      look: JSON.stringify([s.scale ?? null, s.reframe ?? null]), scale: s.scale ?? null, reframe: JSON.stringify(s.reframe ?? null), taken: clip ? takenOf(s.asset) : null, mixed: !clip || odd, ...(under ? { under } : {}),
    };
  });
  const joins = [];
  placed.forEach((s, i) => {
    const t = s.transition_out;
    if (!t || NO_TRANSITION.test(t.kind ?? '')) return;
    const half = (t.frames ?? 0) * frame / 2;
    const concept = transitionConcept(t.kind);
    joins.push({ at: list[i].end - half, end: list[i].end + half, concept, unknown: !concept, held: false });
  });
  // A shot's sound, where the file says where it starts or where it ends: the other end is not known.
  const sounds = placed.flatMap((s, i) => {
    const [a, b, x] = [s.sound_in_s ?? null, s.sound_out_s ?? null, list[i]];
    if ((a === null && b === null) || !x.clip || x.in === null || x.still || !soundIn(s.asset)) return [];
    const [from, to] = [a ?? s.source_in_s, b ?? s.source_out_s];
    return [{ clip: x.clip, id: s.asset, in: from, at: x.at + (from - s.source_in_s), end: x.at + (to - s.source_in_s), from_unknown: a === null, to_unknown: b === null, retimed: !plain(x), held: heldOf({ ...s, source_in_s: Math.min(from, s.source_in_s), source_out_s: Math.max(to, s.source_out_s) }) }];
  });
  const heard = (s, a, b) => audible(loudOf(s.id), s.in + (a - s.at), s.in + (b - s.at));
  return { fps, frame, shots: list, over: [], joins, sounds: sounds.length ? sounds : null, songs: [], edges: [], opening, heard, look, titles: (titles ?? []).map((t) => ({ at: t.from_s, end: t.to_s })) };
}
