// What a clip could be used for next, in one line each, from what was measured of it: it opens a scene, it holds under
// words, it is a breath, it can stand over the words of a clip the film plays. And what could fill a place of a version
// where nothing is seen.
//
// It is said of a clip an agent has in its hands (it looked at it, or read it) and of a hole its version has now, never
// of the footage as a whole. Each says where in the clip and what that rests on, so that an agent can check it by
// looking. Quiet and still are told against the seconds of this footage, not by a fixed number. What is not measured is
// not said, and what the film plays already is left out.
import { copyIndexOf } from './copies.mjs';
import { formatClock } from './clock.mjs';
import { projectClipProfiles } from './footage/profile-cache.mjs';
import { OPENING_ENV_LABELS, intersectSpanLists, mergeSpans, round2, subtractSpanList } from './footage/common.mjs';
import { filmUsesByAsset } from './moments.mjs';
import { versionShotsOf } from './version-shots.mjs';

const MOST = 3;
const OPENS_S = 3;
const UNDER_S = 4;
const BREATH_S = 2;
const AWAY_S = 1.5;
// So near in time two clips are of one place and one moment.
const NEAR_S = 10 * 60;
// Fewer clips than this say nothing of what is quiet in this footage.
const ENOUGH = 8;
const QUIET = 0.25;
const STILL = 0.5;
// Longer holes than this are worth a clip of their own; a shorter one is a shot that ends too early.
const HOLE_S = 0.5;
const MOST_HOLES = 2;
// Seen in most pictures taken out of doors, so said last.
const ANYWHERE = new Set(['outdoor', 'sky', 'blue_sky']);
const CLOSE = new Set(['medium_closeup', 'closeup', 'extreme_closeup']);

const clock = (s) => formatClock(Math.floor(s + 1e-6));
const from = ([a, b]) => `${round2(a)} to ${round2(b)} s`;
const many = (n, one) => `${n} ${one}${n === 1 ? '' : 's'}`;
const minutes = (s) => (s < 60 ? 'within a minute of' : `${many(Math.round(s / 60), 'minute')} from`);

const spansOf = (facts, kind, ok = () => true) => mergeSpans(facts.filter((f) => f.kind === kind && ok(f)).map((f) => [f.from_s, f.to_s]), 0.01);
const all = (...lists) => lists.reduce(intersectSpanLists);
const longest = (list, least) => list.filter(([a, b]) => b - a >= least - 1e-6).sort((x, y) => (y[1] - y[0]) - (x[1] - x[0]) || x[0] - y[0])[0] ?? null;

// How loud and how much moving the seconds of this footage are: below what a quarter of them, and half of them, lie.
const levels = new WeakMap();
function levelsOf(profiles) {
  if (levels.has(profiles)) return levels.get(profiles);
  const at = (kind, value, share) => {
    const list = profiles.measuredFacts.filter((f) => f.kind === kind && Number.isFinite(value(f)) && value(f) > -119).map((f) => ({ v: value(f), s: f.to_s - f.from_s, asset: f.asset })).sort((a, b) => a.v - b.v);
    if (new Set(list.map((x) => x.asset)).size < ENOUGH) return null;
    let left = list.reduce((n, x) => n + x.s, 0) * share;
    return list.find((x) => (left -= x.s) <= 0)?.v ?? null;
  };
  const out = { quiet: at('loudness_level', (f) => f.raw.mean_lufs, QUIET), still: at('motion_level', (f) => f.raw.ydif_mean, STILL) };
  levels.set(profiles, out);
  return out;
}

export function nextUseOf(store, project, reader) {
  // The footage is read only where something is to be said of it.
  const once = (make) => { let v; return () => (v ??= make()); };
  const profiles = once(() => projectClipProfiles(store, project, reader));
  const uses = once(() => filmUsesByAsset(store, project, reader));
  const { canonicalOf } = copyIndexOf(store, project);
  const plays = versionShotsOf(store);
  plays.sync();
  const same = (id) => canonicalOf.get(id) ?? id;
  // When a clip was filmed by its camera's own word, in seconds.
  const filmed = (c) => (c?.taken_source === 'meta.taken' && /\dT\d/.test(c.taken_time ?? '') ? Date.parse(c.taken_time) / 1000 : null);

  // What of a clip is there to use, as one picture each: not what the film plays, and not over a cut inside it.
  function free(c, span = null) {
    const whole = [[span?.[0] ?? 0, span?.[1] ?? c.duration_s]];
    return subtractSpanList(whole, [...(uses().get(c.asset.id)?.ranges ?? []), ...c.facts.filter((f) => f.kind === 'shot_change').map((f) => [f.from_s, f.to_s])]);
  }
  function parts(c, span) {
    const mute = 'audio' in c.asset && !c.asset.audio && !c.asset.sound;
    const open = free(c, span);
    return {
      open, mute,
      unspoken: mute ? open : all(open, spansOf(c.facts, 'speech_silence')),
      far: spansOf(c.facts, 'shot_framing', (f) => !CLOSE.has(f.label)),
      // Its last half second is in no sample of the camera: what is known of it is that it was not whipped round.
      steady: c.facts.some((f) => f.kind === 'camera_motion') ? subtractSpanList(open, spansOf(c.facts, 'camera_motion', (f) => f.label === 'whip_pan')) : [],
    };
  }

  // The lines of one clip, or of a stretch of it: at most three, the one that is about the film first.
  function of(asset, span = null) {
    const c = profiles().clips.get(same(asset)) ?? profiles().clips.get(asset);
    if (!c || c.asset.type !== 'video' || !(c.duration_s > 0)) return [];
    const p = parts(c, span);
    const out = [];
    const say = (what, where, why) => out.push(`${what}, ${from(where)}: ${why}`);

    const away = longest(all(p.unspoken, p.far, p.steady), AWAY_S);
    const over = away && filmed(c) !== null && wordsNear(c);
    if (over) say(`goes over the words at ${over.where}`, away, `filmed ${minutes(over.apart)} them, nobody speaks in it, no face near`);

    const place = c.facts.filter((f) => f.kind === 'vision_label' && OPENING_ENV_LABELS.has(f.raw.key));
    const empty = spansOf(c.facts, 'shot_framing', (f) => f.label === 'wide' && !(f.raw.face_height_max > 0) && !(f.raw.people_count_max > 0));
    const opens = longest(all(p.open, empty, p.steady, mergeSpans(place.map((f) => [f.from_s, f.to_s]), 0.01)), OPENS_S);
    const under = over ? null : longest(all(p.unspoken, p.far, p.steady), UNDER_S);
    // One line where both are true of nearly the same seconds.
    const both = opens && under && longest(all([opens], [under]), Math.max(UNDER_S, 0.8 * (under[1] - under[0])));
    if (opens) {
      const seen = [...new Set(place.filter((f) => f.from_s < opens[1] && f.to_s > opens[0]).sort((a, b) => ANYWHERE.has(a.raw.key) - ANYWHERE.has(b.raw.key) || b.confidence - a.confidence).map((f) => f.label))].slice(0, 2);
      say(both ? 'opens a scene or holds under words' : 'opens a scene', both || opens, `wide, nobody in it${both ? ' or speaking' : ''}, ${seen.join(' and ')}`);
    }

    const { quiet, still } = levelsOf(profiles());
    const calm = quiet === null || still === null ? null : longest(all(p.unspoken, spansOf(c.facts, 'loudness_level', (f) => f.raw.mean_lufs < quiet), spansOf(c.facts, 'motion_level', (f) => f.raw.ydif_mean < still)), BREATH_S);
    if (calm) say('a breath between two loud parts', calm, 'quieter than three quarters of this footage, and stiller than half of it');

    if (under && !both) say('holds under words', under, 'nobody speaks in it, no face near');
    return out.slice(0, MOST);
  }

  // Where a use of a clip stands: in its version by the places its file gives, else in the film.
  function placesOf(id, u) {
    const list = u.version ? plays.shownBy(u.version)?.shots : null;
    if (list) return list.filter((x) => same(x.asset) === id && x.in < u.out_s && x.out > u.in_s).map((x) => ({ in: x.in, out: x.out, where: `${clock(x.at)} of ${u.version}` }));
    return u.at_s === null ? [] : [{ in: u.in_s, out: u.out_s, where: `${clock(u.at_s)} of the film` }];
  }
  // The words the film plays that were filmed nearest in time to a clip.
  function wordsNear(c) {
    const at = filmed(c);
    let best = null;
    for (const [id, use] of uses()) {
      const o = profiles().clips.get(id);
      if (same(id) !== id || id === same(c.asset.id) || !o || o.asset.type !== 'video' || filmed(o) === null) continue;
      const apart = Math.max(0, Math.max(filmed(o) - (at + c.duration_s), at - (filmed(o) + o.duration_s)));
      if (apart > NEAR_S || (best && apart >= best.apart)) continue;
      if (!(o.sound.speech_s > 0)) continue;
      const spoken = subtractSpanList([[0, o.duration_s]], spansOf(o.facts, 'speech_silence'));
      const said = use.uses.flatMap((u) => placesOf(id, u)).find((u) => all([[u.in, u.out]], spoken).some(([a, b]) => b - a >= AWAY_S));
      if (said) best = { apart, where: said.where };
    }
    return best;
  }

  // Where nothing is seen in a version that comes from a file, by the places its file gives its shots.
  function empty(branch) {
    const v = [...plays.versions.values()].find((x) => x.branch === branch && x.project === project);
    if (!v?.shots?.length) return [];
    const shots = plays.matched(v);
    const place = plays.placeOf(project, shots, v.fps ?? null, v.fcp?.sequence ?? null);
    if (!place.placed) return [];
    const s = (f) => (f - place.first) / place.fps;
    const order = shots.map((x, i) => ({ ...x, shot: i + 1, at: s(x.rec[0]), end: s(x.rec[1]) })).sort((a, b) => a.at - b.at);
    const meant = [...(plays.shownBy(branch)?.meant ?? []).map((m) => [m.at, m.end]), ...[...(v.titles ?? []), ...(v.pieces ?? [])].map((x) => [x.from_s, x.to_s])];
    const out = [];
    let last = order[0];
    for (const x of order.slice(1)) {
      if (x.at - last.end > 0.5 / place.fps && !meant.some(([a, b]) => a < x.at && b > last.end)) out.push({ at: last.end, end: x.at, before: last, after: x, frames: Math.round((x.at - last.end) * place.fps) });
      if (x.end > last.end) last = x;
    }
    return out;
  }

  // The same in words, those the version before had left out: which shot beside it can run on, and at most two clips
  // filmed near it that hold for as long and are not in the film.
  function holes(branch, before = null) {
    const key = (h) => `${h.before.asset ?? h.before.media}|${h.after.asset ?? h.after.media}|${h.frames}`;
    const had = new Set(before ? empty(before).map(key) : []);
    const fresh = empty(branch).filter((h) => !had.has(key(h)));
    const told = fresh.slice(0, MOST_HOLES).map((h) => {
      const long = h.end - h.at;
      const [a, b] = [profiles().clips.get(same(h.before.asset)), profiles().clips.get(same(h.after.asset))];
      const more = a && typeof h.before.out === 'number' ? a.duration_s - h.before.out : 0;
      const less = b && typeof h.after.in === 'number' ? h.after.in : 0;
      const runs = [more >= long ? `shot ${h.before.shot} can run on (its clip has ${round2(more)} s more)` : null, less >= long ? `shot ${h.after.shot} can start earlier (${round2(less)} s before it)` : null].filter(Boolean);
      const clips = long < HOLE_S ? [] : near([a, b], long).map((x) => `${x.asset} ${from(x.span)} (filmed ${minutes(x.apart)} ${x.of === a ? `shot ${h.before.shot}` : `shot ${h.after.shot}`}, not in the film yet)`);
      const could = [...runs, ...clips];
      // A place is named by a shot with a clip cut0 knows: the one before it, else the one after it.
      const place = a ? `after=${h.before.shot}` : b ? `before=${h.after.shot}` : null;
      const fits_ = long < HOLE_S || !place ? '' : `. What fits there best, of all the footage: cut0://fits/${project}/${branch}?${place}&long_s=${round2(long)}`;
      return `${long < HOLE_S ? many(h.frames, 'frame') : `${round2(long)} s`} at ${clock(h.at)}, between shot ${h.before.shot} and shot ${h.after.shot}${could.length ? `. ${could.join('; ').replace(/^s/, 'S')}` : ''}${fits_}`;
    });
    return told.length ? `Nothing is seen for ${told.join('. And ')}${fresh.length > told.length ? `. And ${many(fresh.length - told.length, 'more place')}` : ''}.` : null;
  }
  function near(beside, long) {
    const out = [];
    for (const [id, c] of profiles().clips) {
      if (same(id) !== id || c.asset.type !== 'video' || uses().has(id) || filmed(c) === null) continue;
      const of = beside.filter((x) => x && filmed(x) !== null && x !== c).map((x) => ({ x, apart: Math.max(0, filmed(c) - (filmed(x) + x.duration_s), filmed(x) - (filmed(c) + c.duration_s)) })).sort((p, q) => p.apart - q.apart)[0];
      if (!of || of.apart > NEAR_S) continue;
      const { unspoken, steady } = parts(c, null);
      const span = longest(all(unspoken, steady), long);
      if (span) out.push({ asset: id, apart: of.apart, of: of.x, span: [span[0], round2(span[0] + long)] });
    }
    return out.sort((x, y) => x.apart - y.apart || (x.asset < y.asset ? -1 : 1)).slice(0, 2);
  }

  return { of, holes };
}
