// Where else in their film a technique could work: at most three places of the cut in hand, or stretches of their other
// clips, found by what was measured there. It is an offer and no fault: a place that is not here is not wrong, and one
// that is may still not be wanted.
//
//   nextFor(concept, { store, project, laid, taken })   [{ why, note, at_s, from_s, to_s, shot } or { why, note, clip, in_s, out_s }]
//
//   laid: the cut as it was laid out (craft-lay.mjs); taken: the shots that use the technique already. why: what is there
//   and what would happen, to who sees it play; note: what was measured, by the number of the shot, for who makes it.
//
// Of a technique nothing can be measured for, the list is empty, and no place is made up.
import { cameraMoves } from './footage/camera-moves.mjs';
import { READER, movesAt, songsIn } from './craft-lay.mjs';
import { cap, lasting, sentenceAt, soundAt } from './craft-said.mjs';
import { clipSignals } from './shot-signals.mjs';
import { wordsIn } from './stretch-facts.mjs';
import { RULES } from './techniques.mjs';
import { loudnessOnSpan } from './timeline-expand.mjs';

const MOST = 3;
// Two places this near each other are one to the eye.
const APART_S = 12;
// How much of a sound before a cut, or after it, is listened to, and how loud it has to be to carry (LUFS).
const HEARD_S = 0.9;
const CARRIES = -42;
const LOUDER_DB = 3;
// How long a camera has to stand still for a jump, for a shot that is looked at again closer, and for clouds to pass.
const JUMP_STILL_S = 5;
const CLOSER_S = 2.5;
const LAPSE_S = 20;
// How much larger than the film a clip was filmed, to be shown closer and stay sharp.
const LARGER = 1.4;
// A night lies between two shots, or as good as.
const LATER_S = 6 * 3600;
const breathe = () => new Promise((go) => { setImmediate(go); });

export async function nextFor(concept, { store, project, laid, taken = new Set() }) {
  const find = FIND[concept];
  if (!find || !laid) return [];
  const { lay, files, fps, tl } = laid;
  const moves = cameraMoves(store, project, READER);
  const signals = (id) => (id ? clipSignals(store.db, project, id).values : new Map());
  const pics = tl.shots.filter((s) => s.kind === 'pic').map((s) => {
    const p = lay.pics.find((q) => q.at === Math.round(s.film_in_s * fps));
    const id = p ? files.get(p.file)?.asset ?? null : null;
    return p ? { ...p, shot: s.index, id, out: p.in + ((p.end - p.at) / fps) * ((p.speed || 100) / 100), long: (p.end - p.at) / fps, all: files.get(p.file)?.lasts ?? 0, asset: id ? laid.assetOf(id) : null } : null;
  });
  const plain = (p) => p && p.id && !p.piece && p.speed === 100 && Number.isFinite(p.all);
  const loud = (id, a, b) => loudnessOnSpan(signals(id).get('loudness.momentary'), a, b);
  // Whether its own sound is in the cut there.
  const sounds = (p) => lay.sounds.some((s) => s.key === p.key && s.at < p.end && s.end > p.at);
  const facts = (id) => (id && moves.get(id)?.facts || []).filter((f) => f.kind === 'camera_motion');
  const stands = (id, a, b) => facts(id).some((f) => f.label === 'locked' && f.from_s <= a + 0.25 && f.to_s >= b - 0.25);
  const near = [];
  const put = (score, p, why, more = {}) => near.push({ of: more.of ?? p.id, score, why, note: more.note ?? why, shot: p.shot, at_s: p.at / fps, from_s: Math.max(0, p.at / fps - (more.before ?? 2)), to_s: Math.min(lay.end / fps, p.at / fps + (more.after ?? 3)) });
  // Clips that no shot of this cut plays there yet.
  const played = (id, a, b) => pics.some((p) => p?.id === id && Math.min(b, p.out) - Math.max(a, p.in) > 0.3);
  const clips = [];
  const clip = (score, id, a, b, why, note = why) => clips.push({ score, why, note, clip: id, in_s: a, out_s: b });
  const footage = () => [...new Set(store.db.prepare('SELECT asset FROM asset_paths WHERE project = ? AND reference = 0').all(project).map((r) => laid.sameAs(r.asset)))].filter((id) => ['video'].includes(laid.assetOf(id)?.type));

  await find({ pics, plain, loud, sounds, facts, stands, put, clip, played, footage, taken, store, project, laid, signals });
  const out = [];
  const seen = new Set();
  // Not the same picture three times: one of a clip, however often the cut plays it.
  for (const { of, ...x } of near.sort((a, b) => b.score - a.score)) if (out.length < MOST && !seen.has(of) && !out.some((y) => Math.abs(y.at_s - x.at_s) < APART_S)) { seen.add(of); out.push(x); }
  for (const x of clips.sort((a, b) => b.score - a.score)) if (out.length < MOST && !seen.has(x.clip)) { seen.add(x.clip); out.push(x); }
  return out.map(({ score, ...x }) => x);
}

// Of a sound at a cut: whether somebody speaks there, or it is loud on its own and against what is there now.
function carried({ store, project, loud, sounds }, from, a, b, over, c, d) {
  const said = sentenceAt(store, project, from.id, a, b);
  if (said) return { score: 40, said };
  const [is, other] = [loud(from.id, a, b), sounds(over) ? loud(over.id, c, d) : null];
  if (is === null || is < CARRIES || (other !== null && is - other < LOUDER_DB)) return null;
  return { score: other === null ? Math.min(20, is - CARRIES) : Math.min(30, is - other), said: null, what: cap(soundAt(store, project, from.id, a, b) ?? 'what you hear') };
}
// Clips in which the camera does this, for the longest first.
const cameraDoes = (labels, says) => async ({ footage, facts, played, clip }) => {
  let n = 0;
  for (const id of footage()) {
    if (++n % 20 === 0) await breathe();
    for (const f of facts(id)) {
      const long = f.to_s - f.from_s;
      if (labels[f.label] && long >= 1.5 && !played(id, f.from_s, f.to_s)) clip(Math.min(long, 6), id, f.from_s, Math.min(f.to_s, f.from_s + 8), ...((says) => [says.join(' '), says[0]])(says(labels[f.label], lasting(long))));
    }
  }
};

const FIND = {
  'l-cut'(x) {
    for (let k = 1; k < x.pics.length; k++) {
      const [p, n] = [x.pics[k - 1], x.pics[k]];
      if (!x.plain(p) || !n?.id || p.end !== n.at || x.taken.has(n.shot) || n.long < 1 || p.out + 1 > p.all || p.id === n.id) continue;
      const is = carried(x, p, p.out, p.out + HEARD_S, n, n.in, n.in + HEARD_S);
      if (!is) continue;
      if (is.said) x.put(is.score, n, `Somebody is still speaking when this shot ends: “${is.said}” Let them finish over the next one.`, { of: p.id, note: `Somebody is still speaking when shot ${p.shot} ends: “${is.said}”` });
      else x.put(is.score, n, `${is.what} in this shot is louder than what comes after it. Let it run on under the next one.`, { of: p.id, note: `Shot ${p.shot} sounds on after its cut, louder than what comes next.` });
    }
  },
  'j-cut'(x) {
    for (let k = 1; k < x.pics.length; k++) {
      const [p, n] = [x.pics[k - 1], x.pics[k]];
      if (!x.plain(n) || !p?.id || p.end !== n.at || x.taken.has(n.shot) || p.long < 1 || n.in < 1 || p.id === n.id) continue;
      const is = carried(x, n, n.in - HEARD_S, n.in, p, p.out - HEARD_S, p.out);
      if (!is) continue;
      if (is.said) x.put(is.score, n, `Somebody speaks just before the second picture begins: “${is.said}” Let us hear it while we still see the first.`, { note: `Somebody speaks just before shot ${n.shot} begins: “${is.said}”` });
      else x.put(is.score, n, `${is.what} is there just before the second picture begins, louder than what is heard now. Let it come in under the first.`, { note: `Shot ${n.shot} is loud just before its picture begins.` });
    }
  },
  hold(x) {
    for (const p of x.pics) {
      if (!x.plain(p) || x.taken.has(p.shot) || p.long > 5) continue;
      const more = p.all - p.out;
      if (more < p.long || !x.stands(p.id, p.in, p.out + p.long)) continue;
      x.put(Math.min(more, 10) + p.long, p, `The camera stands still, and the clip goes on for ${lasting(more)} more. Stay on it.`, { before: 1, after: p.long + 1, note: `Its clip goes on for ${lasting(more)} more, and the camera stands still.` });
    }
  },
  'match-cut'(x) {
    const frames = (id) => x.signals(id).get('vision.frames')?.frames ?? [];
    for (let k = 1; k < x.pics.length; k++) {
      const [p, n] = [x.pics[k - 1], x.pics[k]];
      if (!x.plain(p) || !x.plain(n) || x.taken.has(n.shot) || p.id === n.id) continue;
      const a = movesAt(frames(p.id), p.out);
      const s = a ? Math.hypot(...a) : 0;
      if (s < RULES.PAN_LEAST || s >= RULES.PAN_MOST) continue;
      const same = (m) => { const o = Math.hypot(...m); return o >= RULES.PAN_LEAST && o < RULES.PAN_MOST && (m[0] * a[0] + m[1] * a[1]) / (s * o) >= RULES.SAME_WAY && Math.max(s, o) / Math.min(s, o) <= RULES.SAME_SPEED; };
      const at = frames(n.id).filter((f) => Array.isArray(f.moves) && same(f.moves) && Math.abs(f.t - n.in) > 0.5 && f.t + n.long <= n.all).sort((f, g) => Math.abs(f.t - n.in) - Math.abs(g.t - n.in))[0];
      if (!at) continue;
      const way = Math.abs(a[0]) >= Math.abs(a[1]) ? (a[0] > 0 ? 'right' : 'left') : (a[1] > 0 ? 'down' : 'up');
      const when = `${lasting(Math.abs(at.t - n.in))} ${at.t > n.in ? 'later' : 'earlier'}`;
      x.put(10 - Math.min(9, Math.abs(at.t - n.in)), n, `The camera goes ${way} as the first shot ends, and in the clip of the second it does so too, ${when}. Begin it there, and one movement runs over the cut.`, { note: `The camera goes ${way} as shot ${p.shot} ends, and so it does ${when} in the clip of shot ${n.shot}.` });
    }
  },
  'jump-cut'(x) {
    for (const p of x.pics) {
      if (!x.plain(p) || p.long < 3 || x.taken.has(p.shot) || x.taken.has(p.shot + 1)) continue;
      const to = Math.max(p.out, p.in + JUMP_STILL_S);
      if (to > p.all || !x.stands(p.id, p.in, to)) continue;
      x.put(p.long, p, `The camera stands still here for ${lasting(to - p.in)}. Take out the middle, and only what moves will jump.`, { before: 1, after: p.long, note: `The camera stands still in it for ${lasting(to - p.in)}.` });
    }
  },
  'punch-in'(x) {
    for (const p of x.pics) {
      if (!x.plain(p) || p.long < CLOSER_S || x.taken.has(p.shot) || x.taken.has(p.shot + 1) || !x.stands(p.id, p.in, p.out)) continue;
      const [w, movie] = [Math.min(p.asset?.width ?? 0, p.asset?.height ?? 0), x.laid.full];
      if (!movie || w / movie < LARGER) continue;
      x.put(p.long, p, `The camera stands still, and it was filmed larger than the film is. Go closer in the middle of it, and it stays sharp.`, { before: 1, after: p.long, note: `The camera stands still, and it was filmed ${Math.round((w / movie) * 10) / 10} times as large as the film.` });
    }
  },
  cutaway(x) {
    for (const p of x.pics) {
      if (!x.plain(p) || p.long < 5 || !x.sounds(p)) continue;
      const said = wordsIn(x.store, x.project, p.id, p.in + 1, p.out - 1).length ? sentenceAt(x.store, x.project, p.id, p.in + p.long / 3, p.out - p.long / 3) : '';
      if (said) x.put(p.long, p, `Somebody speaks here for ${lasting(p.long)} over one picture: “${said}” Show what they speak of for a moment, and come back.`, { before: 0, after: p.long, note: `Somebody speaks for ${lasting(p.long)} over one picture: “${said}”` });
    }
  },
  dissolve: (x) => later(x, 'Let the one melt into the other, and the time is felt.'),
  'dip-to-color': (x) => later(x, 'Let it go dark for an instant between them, like a breath.'),
  fade(x) {
    const last = x.pics.at(-1);
    if (last && !x.taken.has(last.shot) && !/^(?:fade|dissolve)/.test(last.trans ?? '')) x.put(1, last, 'The film ends in a plain cut. Let its last picture go dark slowly.', { before: 0, after: last.long, note: 'The film ends in a plain cut.' });
  },
  async 'slow-motion'(x) {
    for (const p of x.pics) {
      const fps = Number(p?.asset?.fps) || 0;
      if (x.plain(p) && !x.taken.has(p.shot) && fps >= x.laid.fps * 1.9) x.put(fps / x.laid.fps - p.long / 10, p, `It was filmed with ${Math.round(fps)} pictures a second. Play it at half its speed, and it stays smooth.`, { before: 1, after: p.long, note: `It was filmed with ${Math.round(fps)} pictures a second.` });
    }
  },
  async 'time-lapse'(x) {
    for (const id of x.footage()) {
      const f = x.facts(id).filter((y) => y.label === 'locked' && y.to_s - y.from_s >= LAPSE_S).sort((a, b) => (b.to_s - b.from_s) - (a.to_s - a.from_s))[0];
      if (f) x.clip(f.to_s - f.from_s, id, f.from_s, Math.min(f.to_s, f.from_s + 10), `The camera stands still here for ${lasting(f.to_s - f.from_s)}. Play it many times as fast, and what is slow in it moves.`, `The camera stands still in it for ${lasting(f.to_s - f.from_s)}.`);
    }
  },
  'cut-on-beat'(x) {
    for (const s of songsIn(x.store, x.project, x.laid)) {
      for (const p of x.pics) {
        if (!p || x.taken.has(p.shot) || p.at <= s.at || p.at >= s.end || !s.beats.length) continue;
        const off = p.at - s.beats.reduce((m, b) => (Math.abs(b - p.at) < Math.abs(m - p.at) ? b : m));
        const n = Math.round(Math.abs(off));
        if (n > RULES.BEAT_FRAMES && n <= 6) x.put(10 - n, p, `This cut comes an instant ${off > 0 ? 'after' : 'before'} a beat of the song. Put it on the beat.`, { note: `The cut into shot ${p.shot} comes ${n} frames ${off > 0 ? 'after' : 'before'} a beat.` });
      }
    }
  },
  'hit-point'(x) {
    for (const s of songsIn(x.store, x.project, x.laid)) {
      for (const m of s.marks) {
        const p = x.pics.findLast((q) => q && q.at <= m.at + RULES.BEAT_FRAMES);
        if (!p || Math.abs(p.at - m.at) <= RULES.BEAT_FRAMES) continue;
        x.put(m.kind === 'drop' ? 2 : 1, { shot: p.shot, at: m.at }, `The song gets big here, in the middle of a shot. Let the picture change with it.`, { note: `The song gets big in the middle of shot ${p.shot}.` });
      }
    }
  },
  'pan-tilt': cameraDoes({ pan_left: 'to the left', pan_right: 'to the right', tilt_up: 'up', tilt_down: 'down' }, (way, long) => [`The camera turns ${way} here for ${long}. It is not in this cut.`, 'It could show a place bit by bit.']),
  'push-in': cameraDoes({ push_in: 'closer' }, (way, long) => [`The view moves closer here for ${long}. It is not in this cut.`, 'It could take us to what matters.']),
  'pull-back': cameraDoes({ pull_out: 'away' }, (way, long) => [`The view moves away here for ${long}. It is not in this cut.`, 'It could show where we are, or end a scene.']),
};
// Two shots with hours between them, cut one straight after the other.
function later(x, then) {
  const taken = (id) => { const r = id && x.store.db.prepare("SELECT value FROM observations WHERE project = ? AND asset = ? AND name = 'meta.taken' ORDER BY event DESC LIMIT 1").get(x.project, id); try { return r ? JSON.parse(r.value)?.time : null; } catch { return null; } };
  const when = (p) => { const t = Date.parse(taken(p?.id) ?? p?.asset?.taken ?? '') / 1000; return Number.isFinite(t) && p.in !== null ? t + p.in : null; };
  for (let k = 1; k < x.pics.length; k++) {
    const [p, n] = [x.pics[k - 1], x.pics[k]];
    const [a, b] = [when(p), when(n)];
    if (a === null || b === null || x.taken.has(n.shot) || x.taken.has(p.shot) || !/^cut$/i.test(p.trans ?? 'cut') || Math.abs(b - a) < LATER_S) continue;
    const h = Math.round(Math.abs(b - a) / 3600);
    const lie = `${h < 36 ? `${h} hours` : `${Math.round(h / 24)} days`} lie between these two shots, and it is a plain cut.`;
    x.put(Math.min(h, 72), n, `${lie} ${then}`, { note: lie });
  }
}
export const NEXT_FOUND = Object.freeze(Object.keys(FIND));
