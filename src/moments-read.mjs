// Moments: the level below a scene. Each has how it was before, what turns it and how it is after, with their seconds, who is in
// it, what is heard, what somebody does because of it, of what kind it is and what one has to know to get it. A stretch in
// which all goes on as it began has no moment, however much moves in it.
//
// Where to look is measured and costs nothing: around a laugh, a shout or a bang, a sudden movement, and what is said
// (placesOf). There the model on this Mac is shown PER_S pictures a second with the words and the sounds beside them, in one
// question, since what is said and what is seen are one moment. It names pictures by their number and never a second: the seconds are those of
// the pictures, and where something was measured in the turn, of that (momentFrom).
//
//   placesOf(clip)                                  where to look in a clip: [{ from_s, to_s, at_s, said, sounds }]
//   lookMoving(store, project, asset, {...})        looks there and writes it down: { looked, left, moments } or { skipped }
//   momentsIn(store, project, reader, { asset })    what is known, for who asks
//   leftMoving(store, project, { assets, but, inOrder })   which clips are still to be looked at, those with a laugh first
//
// A run writes one record of the clip (clip.motion, seen-moving.mjs: which stretches were seen in motion, how many are left) and one
// moment.turn for each moment. A stretch that was seen with the same words is never looked at again: what it gave is written
// again with the next run, so that the newest run of a clip is all that is known of it.
import crypto from 'node:crypto';
import { extractorActor } from './store.mjs';
import { OWNER_READER, canSeeSpeech, mergeSpans, safeJson } from './footage/common.mjs';
import { STEP } from './clip-tracks.mjs';
import { copyIndexOf } from './copies.mjs';
import { readClip } from './clip-seconds.mjs';
import { createProjectContext } from './timeline-expand.mjs';
import { overlaps } from './holds.mjs';
import { neverOf } from './keep-out.mjs';
import { MOTION, PER_S } from './seen-moving.mjs';
import { VLM_LOCAL_MODEL, VLM_LOCAL_TOOL, parseVlmJson } from './vlm.mjs';
import { watchedByClip } from './watched.mjs';

export const TURN = 'moment.turn';
export const KINDS = Object.freeze(['joke', 'daring', 'tender', 'wonder', 'trouble', 'ritual']);
export const PX = 448;
// What the questions are: another number has every clip looked at anew.
const VERSION = 2;
const LONGEST = 8; const OVER = 2; const SHORTEST = 3; const BEFORE = 3; const AFTER = 3;
// So close to what is held back no picture is taken (vlm.mjs).
const RIM = 0.55;
// Of a clip that goes on and on so many stretches are looked at, and the rest is said to be left.
const MOST = 60;
const LOUD = 12; // dB that a sound rises by to be one that somebody turns round for
const r2 = (x) => Math.round(x * 100) / 100;
const inside = (a, b, c, d) => Math.max(0, Math.min(b, d) - Math.max(a, c));

// ---------- where to look ----------

export function placesOf(c) {
  const want = []; const put = (from, to, at) => want.push([from, to, at]);
  for (const l of c.laughs) put(Math.min(l.from_before ?? l.at - BEFORE, l.at - 2), Math.max(l.at + 2, Math.min(l.to, l.at + AFTER)), l.at);
  for (const e of c.events) {
    if (e.kind === 'a sound' && e.high >= LOUD) put(e.at_s - BEFORE, e.at_s + AFTER, e.at_s);
    if (['arms up', 'jumps', 'goes down', 'gets up', 'comes in', 'goes out'].includes(e.kind)) put(e.at_s - BEFORE, e.at_s + AFTER, e.at_s);
  }
  for (const b of c.bursts) { const at = (b.peak + 0.5) * STEP; put(at - BEFORE, at + AFTER, at); }
  for (const l of c.lines) put(l.from - 1, l.to + 1.5, (l.from + l.to) / 2);
  const free = roomsOf(c); const spans = mergeSpans(want.map(([a, b]) => [Math.max(0, a), Math.min(c.dur, b)]).filter(([a, b]) => b > a), 0.5); const out = [];
  for (const [lo, hi] of free) for (const s of spans) {
    let [a, b] = [Math.max(lo, s[0]), Math.min(hi, s[1])]; if (b - a < 0.5) continue;
    const less = SHORTEST - (b - a); if (less > 0) { a = Math.max(lo, a - less / 2); b = Math.min(hi, a + SHORTEST); a = Math.max(lo, b - SHORTEST); }
    // A long one is looked at in parts that lie over each other, so that no turn falls between two.
    const n = b - a <= LONGEST ? 1 : Math.ceil((b - a - OVER) / (LONGEST - OVER)); const step = n > 1 ? (b - a - LONGEST) / (n - 1) : 0;
    for (let i = 0; i < n; i++) { const from = a + step * i; out.push([from, n > 1 ? from + LONGEST : b]); }
  }
  return out.map(([from, to]) => ({
    from_s: r2(from), to_s: r2(to), at_s: want.map((w) => w[2]).filter((t) => t >= from && t <= to).map(r2),
    said: c.lines.filter((l) => l.to > from + 0.1 && l.from < to - 0.1).map((l) => ({ from_s: r2(l.from), to_s: r2(l.to), text: l.text })),
    sounds: c.events.filter((e) => (e.kind === 'a laugh' || (e.kind === 'a sound' && e.high >= LOUD)) && e.at_s >= from && e.at_s <= to).map((e) => ({ at_s: e.at_s, what: e.what })),
  }));
}
// The parts of a clip between its cuts and what is held back, with room to it.
function roomsOf(c) {
  const shut = [...c.closed.map(([a, b]) => [a - RIM, b + RIM]), ...c.tracks.limits].sort((a, b) => a[0] - b[0]); const out = []; let t = 0;
  for (const [a, b] of shut) { if (a > t) out.push([t, a]); t = Math.max(t, b); }
  if (t < c.dur) out.push([t, c.dur]);
  return out;
}
const timesOf = (p) => { const n = Math.max(2, Math.ceil((p.to_s - p.from_s) * PER_S)); return Array.from({ length: n }, (_, i) => r2(p.from_s + (i + 0.5) * ((p.to_s - p.from_s) / n))); };

// ---------- what is asked, and what it answers ----------

// What the camera does is no moment, whatever comes into view: somebody has to do or say something. "Splashes the camera" is one.
const CAMERA = /^(?:then )?(?:the |a |our )?(?:camera|view|viewpoint|shot|scene|video|footage|picture|frame|lens|focus|perspective|angle)(?:'s (?:view|angle|focus|perspective))? (?:\w+ly )?(?:then )?(?:is (?:turned|moved|tilted|panned) |pans?|moves?|turns?|tilts?|shifts?|zooms?|swings?|follows?|dips?|changes?|cuts?|switch(?:es)?|rotates?|pulls?|goes|reveals?|shows?|transitions?|widens?|gets closer|continues?)\b/i;
export const cameraOnly = (turn) => CAMERA.test(String(turn ?? '').trim());
const letter = (i) => String.fromCharCode(65 + i);
// What is heard in a stretch, in the order of time and each with a letter, so that the model can say which of it brought the turn about.
const heardIn = (p) => [...p.said.map((l) => ({ from_s: l.from_s, to_s: l.to_s, text: l.text })), ...p.sounds.map((s) => ({ from_s: s.at_s, to_s: s.at_s, what: s.what }))].sort((a, b) => a.from_s - b.from_s).slice(0, 26);
const quoted = (s) => String(s).replace(/["\n\r]+/g, ' ').slice(0, 300);
// again: the first answer was only what the camera does.
export function askTurn(p, times, { again = false } = {}) {
  const nth = (t) => { let k = 0; times.forEach((x, i) => { if (Math.abs(x - t) < Math.abs(times[k] - t)) k = i; }); return k + 1; };
  const heard = heardIn(p).map((x, i) => `${letter(i)}. picture ${x.text ? `${nth(x.from_s)} to ${nth(x.to_s)}: somebody says "${quoted(x.text)}"` : `${nth(x.from_s)}: ${x.what}`}`);
  return `These ${times.length} pictures are from one video, ${PER_S} a second, in the order of time. The number of each stands before it.
${heard.length ? `What is heard, written down by a program that may have misheard:\n${heard.join('\n')}` : 'Nothing is said.'}
Tell a friend what happens. First how it is at the beginning, then whether something happens that CHANGES it, then how it is at the end.
Often nothing changes: somebody walks on, talks on, dances on. Then "turn" is null. Who moves, waves, eats or talks as before has not changed anything.
What the camera does is never a change, also when it turns to something else. Tell what somebody does or says, or what happens to them.${heard.length ? `
What is said can be the change: an answer nobody expected, a joke, a tease, bad news. So can a laugh or a face. Small talk is none. Where something heard is the change or brings it about, give its letter in "because_of".` : ''}${again ? `
You said before that the camera moves. That is no answer: tell what somebody does or says in it, or null.` : ''}
Do not name people or places, and name no times.
Return ONLY this JSON object:
{"before":"<how it is in the first pictures, one short sentence>","after":"<how it is in the last pictures, one short sentence>","turn":<null, or "what happens that changes it, one short sentence with a verb">,"turn_from":<number of the picture in which it begins, or null>,"turn_to":<number of the picture in which it has happened, or null>,"who":["<who is in it, by how they look: man in a red shirt>"],${heard.length ? '"because_of":"<the letter of what is heard that brings it about, or none>",' : ''}"reaction":"<what somebody does because of it, or none>","kind":"<joke: somebody is funny or teases, or others laugh at it; daring: somebody takes a risk; tender; wonder; trouble; ritual; or none>","know_first":"<what one has to know to get it, or none>"}`;
}

const NONE = /^(none|no|null|nothing|empty|n\/a|-|no change|nothing changes)?\.?$/i;
const text = (v, most = 220) => { const s = typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, most) : ''; return NONE.test(s) ? null : s; };
const bare = (s) => s.toLowerCase().replace(/[^\p{L}\p{N} ]/gu, '').replace(/\b(the|a|an|same|still|continues to|is|are)\b/g, '').replace(/\s+/g, ' ').trim();
// The moment out of the model's answer, or null where nothing turns; throws where there is no answer in it. It has to have a before
// and an after that are not the same, and to begin after the first picture: of what was so from the start nobody saw the turn.
export function momentFrom(answer, p, times, measured = []) {
  const o = parseVlmJson(answer); if (!o || typeof o !== 'object' || !('turn' in o)) throw new Error('the answer is not about a turn');
  const [turn, before, after] = [text(o.turn), text(o.before), text(o.after)]; if (!turn || !before || !after || bare(before) === bare(after) || cameraOnly(turn)) return null;
  let [a, b] = [Number(o.turn_from), Number(o.turn_to)].map((k) => (Number.isInteger(k) && k >= 1 && k <= times.length ? k - 1 : null)); a ??= b; b ??= a; if (a === null) return null; if (b < a) [a, b] = [b, a]; if (!a) return null;
  const half = 1 / PER_S / 2; let [from, to] = [times[a] - half, times[b] + half];
  // What was measured in it says when, the strongest first: the picture says so to a quarter of a second at best.
  // Of a turn that takes long the later counts more: at its end it has happened, at its beginning somebody only sets out.
  const late = (e) => e.weight * (1 - 0.6 * Math.min(1, Math.max(0, to - e.at_s) / Math.max(1, to - from)));
  const at = measured.filter((e) => e.at_s >= from - 0.4 && e.at_s <= to + 0.4).sort((x, y) => late(y) - late(x))[0]; if (at) { from = Math.min(from, at.at_s); to = Math.max(to, at.at_s); }
  from = Math.max(p.from_s, from); to = Math.min(p.to_s, to); const kind = String(o.kind ?? '').toLowerCase().trim().split(/[^a-z]/)[0];
  const cause = heardIn(p)[/^[A-Z]\b/.test(String(o.because_of ?? '').trim()) ? String(o.because_of).trim().charCodeAt(0) - 65 : -1];
  // Nothing measured or heard in it and of no kind: a face that looks a little different, and no moment.
  if (!at && !cause && !KINDS.includes(kind)) return null;
  return {
    before: { from_s: p.from_s, to_s: r2(from), what: before }, turn: { from_s: r2(from), to_s: r2(to), at_s: r2(at?.at_s ?? (from + to) / 2), at_by: at ? 'measured' : 'pictures', what: turn }, after: { from_s: r2(to), to_s: p.to_s, what: after },
    who: [...new Set((Array.isArray(o.who) ? o.who : []).map((w) => text(w, 80)).filter(Boolean))].slice(0, 6), reaction: text(o.reaction), kind: KINDS.includes(kind) ? kind : null, know_first: text(o.know_first),
    // Of words only when they are said: who may have them reads them there.
    ...(cause ? { cause: { from_s: cause.from_s, to_s: cause.to_s, by: cause.text ? 'words' : 'a sound', ...(cause.what ? { what: cause.what } : {}) } } : {}),
    said: p.said.map((l) => [l.from_s, l.to_s]), heard: p.said.length > 0,
  };
}
// What in a clip can be the instant of a turn, each with how much it counts.
const WEIGHT = { 'a sound': 3, jumps: 3, 'goes down': 3, 'movement peaks': 2, 'arms up': 1.5, 'gets up': 1.5, 'comes in': 1, 'a laugh': 0.5 };
const instantsOf = (c) => c.events.filter((e) => WEIGHT[e.kind]).map((e) => ({ at_s: e.at_s, weight: WEIGHT[e.kind] * e.sure }));

// Two stretches that lie over each other tell of one turn twice: the one stays that saw more of before and after.
export function eachOnce(list) {
  const room = (m) => Math.min(m.turn.from_s - m.before.from_s, m.after.to_s - m.turn.to_s); const out = [];
  for (const m of [...list].sort((a, b) => room(b) - room(a))) if (!out.some((o) => inside(o.turn.from_s - 0.5, o.turn.to_s + 0.5, m.turn.from_s, m.turn.to_s) > 0 || Math.abs(o.turn.at_s - m.turn.at_s) < 1)) out.push(m);
  return out.sort((a, b) => a.turn.at_s - b.turn.at_s);
}

// ---------- what is known already ----------

const lineKey = (l) => crypto.hash('sha256', `${l.from_s.toFixed(1)} ${l.text}`, 'hex').slice(0, 12);
// The newest look at a clip that these questions made: its record and its moments. Of the film itself, or else of another film that has the same file.
function knownOf(store, project, asset) {
  const rows = store.db.prepare(`SELECT project, run, value FROM observations WHERE asset = ? AND name = '${MOTION}' ORDER BY (project = ?) DESC, event DESC`).all(asset, project);
  for (const r of rows) {
    const v = safeJson(r.value); if (v?.version !== VERSION || v.by !== 'local') { if (r.project === project) break; continue; }
    return { ...v, project: r.project, moments: store.db.prepare(`SELECT value FROM observations WHERE run = ? AND name = '${TURN}' ORDER BY in_s`).all(r.run).map((x) => safeJson(x.value)).filter(Boolean) };
  }
  return null;
}
// Whether a stretch was seen: nearly all of it lies in what was looked at, and all that is said in it was known then.
const wasSeen = (known, p) => {
  if (!known) return false; const long = p.to_s - p.from_s;
  return (known.spans ?? []).reduce((n, [a, b]) => n + inside(a, b, p.from_s, p.to_s), 0) >= long * 0.85 && p.said.every((l) => known.lines?.includes(lineKey(l)));
};
// Asked about once and the model gave nothing one can read, or the clip breaks off there: not seen, and not asked again with the same words.
const wasAsked = (known, p) => (known?.no_answer ?? []).some(([a, b, said]) => Math.abs(a - p.from_s) < 0.3 && Math.abs(b - p.to_s) < 0.3 && said === p.said.map(lineKey).join(' '));
const stillThere = (m, hold) => !Array.isArray(hold) || !overlaps(m.before.from_s, m.after.to_s, hold);

// What is to be looked at in a clip: { clip, places, left, unseen }, or null where nothing was measured of it yet. unseen: how many are not seen
// in motion, which are those that are left, those the model said nothing of, and those over MOST.
export function toLook(store, project, asset) {
  const clip = readClip(store, project, asset); if (!clip) return null;
  const places = placesOf(clip); const known = knownOf(store, project, asset); const open = places.slice(0, MOST).filter((p) => !wasSeen(known, p)); const left = open.filter((p) => !wasAsked(known, p));
  return { clip, places, known, left, unseen: places.length - Math.min(places.length, MOST) + open.length };
}

// ---------- the look ----------

// file: the clip; stills({ file, hold, times, px }) gives { frames: [{ t, path }], cleanup }; ask({ frames, prompt }) the model's words;
// stop: whether to end here. What was seen until then is kept.
export async function lookMoving(store, project, asset, { file, stills, ask, stop = () => false, onPlace = () => {} }) {
  const hold = store.heldOf(asset); if (hold === true) return { skipped: 'held' };
  const plan = toLook(store, project, asset); if (!plan) return { skipped: 'nothing_measured' }; const { clip, places, known, left, unseen } = plan;
  if (!left.length && known?.project === project) return { skipped: 'seen' };
  const measured = instantsOf(clip); const kept = { ...(known ?? {}) }; const spans = [...(kept.spans ?? [])]; const lines = new Set(kept.lines ?? []); const found = [...(kept.moments ?? [])]; const silent = [...(kept.no_answer ?? [])]; const none = (p) => { silent.push([p.from_s, p.to_s, p.said.map(lineKey).join(' ')]); asked += 1; }; let asked = 0; let looked = 0; let seconds = 0;
  for (const p of left) {
    if (stop()) break;
    const got = await stills({ file, hold, times: timesOf(p), px: PX });
    try {
      // Fewer pictures than that is not in motion: a clip that breaks off.
      if (got.frames.length < timesOf(p).length * 0.8) { none(p); continue; }
      const shown = got.frames.map((f) => f.t); let m; try {
        const said = await ask({ frames: got.frames, prompt: askTurn(p, shown) }); m = momentFrom(said, p, shown, measured);
        if (!m && cameraOnly(parseVlmJson(said)?.turn)) m = momentFrom(await ask({ frames: got.frames, prompt: askTurn(p, shown, { again: true }) }), p, shown, measured);
      } catch (e) { if (e?.name === 'AbortError') throw e; if (!/VLM output|not about a turn/.test(e?.message ?? '')) throw e; none(p); continue; }
      for (let i = found.length - 1; i >= 0; i--) if (found[i].turn.at_s >= p.from_s && found[i].turn.at_s <= p.to_s && p.said.some((l) => !lines.has(lineKey(l)))) found.splice(i, 1);
      if (m) found.push(m); spans.push([p.from_s, p.to_s]); for (const l of p.said) lines.add(lineKey(l)); looked += 1; asked += 1; seconds += p.to_s - p.from_s; onPlace(asked, left.length);
    } finally { await got.cleanup?.(); }
  }
  // Held back while the model looked: nothing of it is written.
  const now = store.heldOf(asset); if (now === true || JSON.stringify(now) !== JSON.stringify(hold)) return { skipped: 'held' };
  if (left.length && !asked) return { looked, to_ask: left.length, moments: 0 };
  const moments = eachOnce(found.filter((m) => stillThere(m, hold)));
  const run = store.startRun(extractorActor('moments', VLM_LOCAL_TOOL, `${VLM_LOCAL_MODEL}; moments-${VERSION}`), project, { asset, params: { per_s: PER_S, px: PX, looked, of: places.length, seconds: r2(seconds), ...(asked > looked ? { no_answer: asked - looked } : {}) } });
  store.observe(run, [
    { name: MOTION, about: { asset }, value: { version: VERSION, per_s: PER_S, by: 'local', model: VLM_LOCAL_MODEL, spans: mergeSpans(spans).map(([a, b]) => [r2(a), r2(b)]), left: unseen - looked, lines: [...lines], ...(silent.length ? { no_answer: silent } : {}) }, class: 'D' },
    // What was told of it was told with the words beside it, so it is as private as they are.
    ...moments.map((m) => ({ name: TURN, about: { asset, in: String(m.before.from_s), out: String(m.after.to_s), in_s: m.before.from_s, out_s: m.after.to_s }, value: m, text: [m.before.what, m.turn.what, m.after.what, m.reaction, m.kind, ...m.who].filter(Boolean).join(' '), class: m.heard ? 'P' : 'D' })),
  ]);
  return { run, looked, to_ask: left.length - asked, moments: moments.length, seconds: r2(seconds), no_answer: asked - looked };
}

// ---------- which clips, and in which order ----------

// The clips of a film that are still to be looked at: [{ asset, places, worth }], first those in which somebody laughs or something bangs, then
// those that talk, then those that move, and none that is never to be used in this film (keep-out.mjs). assets: only these, whatever they are.
// but: none of these, or BY_AGENT for none that an agent watched (watched.mjs), in whichever of its files. inOrder: as assets has them, and not by what
// is heard in them. It reads what was measured of every clip, so it lets others go in between.
export async function leftMoving(store, project, { assets = null, but = null, inOrder = false, stop = () => false } = {}) {
  const only = assets?.length ? new Map(assets.map((id, i) => [id, i])) : null; const never = only ? new Map() : neverOf(store, project); const not = leftAside(store, project, but); const out = []; let n = 0;
  for (const a of store.listAssets(project)) {
    if (a.type !== 'video' || (only && !only.has(a.id)) || not.has(a.id) || never.get(a.id) === true || store.heldOf(a.id) === true) continue;
    if (stop()) break; if (++n % 8 === 0) await new Promise((r) => setImmediate(r));
    const p = toLook(store, project, a.id); if (!p) continue;
    if (!p.left.length && p.known?.project === project) continue;
    out.push({ asset: a.id, places: p.left.length, worth: p.clip.laughs.length * 3 + p.left.filter((x) => x.sounds.length).length + Math.min(3, p.clip.lines.length) * 0.5 });
  }
  return out.sort(only && inOrder ? (a, b) => only.get(a.asset) - only.get(b.asset) : (a, b) => b.worth - a.worth);
}
// The clips that are not to be looked at, by all the ids they go by: these, or those an agent watched.
export const BY_AGENT = 'watched';
export function leftAside(store, project, but) {
  if (!but || (Array.isArray(but) && !but.length)) return new Set(); const { canonicalOf, siblingsOf } = copyIndexOf(store, project);
  return new Set([...(but === BY_AGENT ? watchedByClip(store, project).keys() : but)].flatMap((id) => [id, canonicalOf.get(id) ?? id, ...(siblingsOf.get(id) ?? [])]));
}

// ---------- what is known, for who asks ----------

// The moments of a film or of one clip in the order of their clips, as somebody may have them: nothing over what is held back, and of a moment
// that was told with the words beside it, to one who may not have those, only when it is and of what kind.
export function momentsIn(store, project, reader = OWNER_READER, { asset = null } = {}) {
  const ctx = createProjectContext(store, project, reader); const newest = new Map(); const holds = new Map(); const out = [];
  for (const r of store.db.prepare(`SELECT asset, run FROM observations WHERE project = ? AND name = '${MOTION}' ${asset ? 'AND asset = ?' : ''} ORDER BY event`).all(...[project, asset].filter(Boolean))) newest.set(r.asset, r.run);
  for (const r of store.db.prepare(`SELECT id, asset, run, class, value, in_s, out_s FROM observations WHERE project = ? AND name = '${TURN}' ${asset ? 'AND asset = ?' : ''} ORDER BY asset, in_s`).all(...[project, asset].filter(Boolean))) {
    if (newest.get(r.asset) !== r.run) continue; if (!holds.has(r.asset)) holds.set(r.asset, ctx.mergedHoldOf(r.asset)); const hold = holds.get(r.asset);
    if (hold === true || (Array.isArray(hold) && overlaps(r.in_s, r.out_s, hold))) continue;
    if (r.class === 'N' && !reader.owner) continue; const v = safeJson(r.value); if (!v || cameraOnly(v.turn?.what)) continue;
    out.push({ id: r.id, asset: r.asset, ...(v.heard && !canSeeSpeech(reader, project, 'P') ? { before: secondsOf(v.before), turn: secondsOf(v.turn), after: secondsOf(v.after), kind: v.kind, heard: true, words_kept: true } : v) });
  }
  return out;
}
const secondsOf = ({ what, ...x }) => x;
