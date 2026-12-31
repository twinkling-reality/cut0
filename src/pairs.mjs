// Pairs to look at: something said, and later something that came otherwise. A rule and the group that breaks it, a boast and the fall, a
// vow and who does it all the same, minutes or clips apart. Each is put together by ordinary code from what is stored, and is a lead: it
// says what was said, what was measured or seen, why the two stand together and what has to be looked at. None is a joke that was found.
//
//   read("cut0://pairs/<project>[/<happening>]?limit=12&kind=boast")
//
// A laugh or a movement alone never makes one. Two of them within a few seconds do, soon after in the same clip, or what somebody who
// looked wrote: that it goes wrong, or that the very thing is done. In a later clip of the same happening only words do, written or said.
import { measuredOf } from './clip-seconds.mjs';
import { burstsOf } from './clip-events.mjs';
import { STEP, tracksOf } from './clip-tracks.mjs';
import { onlyTakes } from './addresses.mjs';
import { canSeeSpeech, plainLabels, round2 } from './footage/common.mjs';
import { heardLine, heardOf } from './footage/looked.mjs';
import { knownOf, sureLine } from './known.mjs';
import { GOES_WRONG, mishapsIn } from './footage/mishaps.mjs';
import { projectClipProfiles } from './footage/profile-cache.mjs';
import { groupsOf, happeningNow, readHappenings, seenByClip } from './happenings.mjs';
import { saidBy } from './happenings/store.mjs';
import { NUMBERS, aboutOf, countsIn, criesIn, doneIn, goesInto, inWater, isIn, saysAfterAll, sentencesOf, setUpsIn, wasRight, wrongWith } from './pairs-said.mjs';
import { readerKey } from './reader-key.mjs';
import { Refusal } from './refusal.mjs';
import { rangeUri } from './records.mjs';
import { scopeOf } from './scene-work.mjs';
import { cachedCorpus } from './speech-search.mjs';
import { SPEECH_WITHHELD } from './speech-switch.mjs';
import { createProjectContext } from './timeline-expand.mjs';

export const KINDS = ['count', 'warning', 'never', 'boast', 'bet', 'claim', 'question', 'plan']; const FEW = 12; const MANY = 60;
const num = (x) => typeof x === 'number' && Number.isFinite(x);
export function parsePairs(query) {
  onlyTakes(query, 'pairs'); const limit = query.has('limit') ? Number(query.get('limit')) : FEW; const kind = query.get('kind');
  if (!Number.isInteger(limit) || limit < 1 || limit > MANY) throw new Refusal({ field: 'limit', fix: `limit is a whole number from 1 to ${MANY}.` });
  if (kind !== null && !KINDS.includes(kind)) throw new Refusal({ field: 'kind', fix: `kind is what was said first: ${KINDS.join(', ')}.` });
  return { limit, kind };
}

// How long after it was said something still counts as what came of it, in the same clip: what is measured, and what somebody saw.
const SOON_S = 30; const SEEN_S = 90; const NEXT_CLIP_S = 600;
// Two things measured that are one event, and how much of it a pair needs.
const AT_ONCE_S = 3; const ENOUGH = 2;
// A movement is sudden that is among the strongest of its clip and stands far out of the usual of it, and where that does not happen all the time.
const HIGH = 0.5; const OUT = 1.5; const OFTEN = 8;
const LAUGH = /laugh|giggl|chuckl|snicker/i; const CRY = /scream|shout|yell|gasp|shriek|groan|crying|whimper/i; const HEARD = 0.4;

// What was worked out of a clip for this reader, kept as long as the clip stays as it is.
const kept = new WeakMap();
function keptOf(profile, reader, project) {
  if (!profile) return {}; const key = readerKey(reader, project); let of = kept.get(profile); if (!of) kept.set(profile, of = new Map()); if (!of.has(key)) of.set(key, {}); return of.get(key);
}
// What a clip has that can be what came of it: { sudden, laughs, cries, cheers }, each with its seconds.
function eventsIn(store, project, asset, reader, profile) {
  const own = keptOf(profile, reader, project); if (own.events) return own.events;
  const hold = createProjectContext(store, project, reader).mergedHoldOf(asset); const m = hold === true ? null : measuredOf(store, project, asset, { reader, hold, hear: false }); const out = { sudden: [], laughs: [], cries: [], cheers: [] };
  if (m) {
    const tr = tracksOf(m.measured, { dur: m.dur, wide: m.wide }); const all = burstsOf(tr); const top = Math.max(0, ...all.map((b) => b.high));
    const far = all.filter((b) => b.high >= top * HIGH && Math.log2((b.high + 0.3) / (b.floor + 0.3)) >= OUT).map((b) => ({ from: b.from * STEP, at: (b.peak + 0.5) * STEP, to: (b.to + 1) * STEP, times: Math.round(((b.high + 0.3) / (b.floor + 0.3)) * 10) / 10 }));
    if ((far.length * 60) / Math.max(m.dur, 30) <= OFTEN) out.sudden = far;
    const sounds = (is) => { const l = []; for (const w of tr.sounds) { const x = (w.top ?? []).find(([label, sure]) => sure >= HEARD && is.test(label)); if (!x) continue; const [a, b] = [w.t, w.t + (w.d || 1)]; const last = l.at(-1); if (last && a <= last.to + 0.6) { last.to = b; if (x[1] > last.sure) Object.assign(last, { sure: x[1], label: x[0] }); } else l.push({ from: a, at: a + (b - a) / 2, to: b, label: x[0], sure: x[1] }); } return l; };
    out.laughs = sounds(LAUGH); out.cries = sounds(CRY); out.cheers = sounds(/cheer|applau|clap/i);
  }
  own.events = out; return out;
}

const s1 = (x) => `${Math.round(x * 10) / 10} s`;
const heardAs = (x) => `${plainLabels([x.label])[0]} heard at about ${s1(x.from)} (sure ${round2(x.sure)})`;
// What somebody wrote of a clip, each line with its second where it has one. A line about the whole clip says only that it is in it.
const linesOf = (seen) => [...(seen?.what ? [{ what: seen.what, at: seen.at_s ?? null, to: null, by: seen }] : []), ...(seen?.parts ?? []).map((p) => ({ what: p.what, at: p.from_s, to: p.to_s, by: p }))];

// What a written line says: what goes wrong in it, and what it is about.
const lines = new Map();
function readLine(what) {
  let x = lines.get(what); if (x) return x; x = { wrong: mishapsIn(what).find((m) => m.mark === GOES_WRONG)?.said ?? wrongWith(what), roots: new Set(aboutOf(what)) };
  if (lines.size > 20000) lines.clear(); lines.set(what, x); return x;
}

// Movement, laughter and a cry that come together after `after`: the best of them, { weight, from, to, measured }.
function together(clip, after, before, all = false) {
  const { sudden, laughs, cries } = clip.events; const calls = [...cries.map((c) => ({ ...c, says: heardAs(c) })), ...clip.said_cries.map((c) => ({ from: c.at_s, at: c.at_s, to: c.to_s, says: `"${c.words}" said at ${s1(c.at_s)}`, words: c.words }))]; let best = null;
  for (const b of sudden) {
    if (b.at <= after || b.at > before) continue;
    const near = (l) => l.filter((x) => x.to > after && x.from >= b.from - 1 && x.from <= b.to + AT_ONCE_S).sort((x, y) => Math.abs(x.from - b.at) - Math.abs(y.from - b.at))[0] ?? null; const [laugh, call] = [near(laughs), near(calls)]; if (!laugh && !call) continue; const words = all && calls.find((c) => c.words && c.from >= b.from - 1 && c.from <= b.to + AT_ONCE_S); if (all && !(words && (laugh || near(cries)))) continue;
    const x = { weight: 1 + (laugh ? 1 : 0) + (call ? 1.2 : 0), at: b.at, from: Math.min(b.from, call?.from ?? b.from), to: Math.max(b.to, laugh?.from ?? 0, call?.to ?? 0), measured: [`a sudden movement at ${s1(b.at)}, ${b.times} times what is usual in the clip`, ...(call ? [call.says] : []), ...(words && words !== call ? [words.says] : []), ...(laugh ? [heardAs(laugh)] : [])] };
    x.weight -= (b.at - after) / 60; if (!best || x.weight > best.weight) best = x;
  }
  return best && best.weight >= ENOUGH - (best.at - after) / 60 ? best : null;
}
// A count that came after the rule, and the strongest movement of it on another number than the rule has.
function countBroken(set, clip, after) {
  const last = set.rules.reduce((x, y) => (y.n === 'go' ? 11 : NUMBERS.indexOf(y.n)) > (x.n === 'go' ? 11 : NUMBERS.indexOf(x.n)) ? y : x);
  for (const c of clip.counts) {
    const k = c.beats.findIndex(([w]) => w === last.n); if (c.from_s < after || k < 0) continue; const from = c.beats[0][1]; const end = c.beats[k + 1]?.[1] ?? c.beats[k][1] + 1.5;
    const all = clip.events.sudden.filter((b) => b.at >= from - 0.5 && b.at <= c.to_s + 2).sort((a, b) => b.times - a.times); const b = all[0]; if (!b) continue;
    const ruled = c.beats[k][1]; if (b.at >= ruled - 0.2 && b.at < end) continue;
    const at = c.beats.findLast(([, t]) => t <= b.at + 0.1); const laugh = clip.events.laughs.find((l) => l.from >= b.from - 1 && l.from <= b.to + AT_ONCE_S);
    return { weight: 3 + (laugh ? 0.5 : 0), at: b.at, from: from, to: Math.max(b.to, c.to_s), words: c.beats.map(([w, t]) => `${w}[${round2(t)}]`).join(' '), measured: [`the strongest movement of the count is at ${s1(b.at)}, ${at ? `on "${at[0]}"` : `before "${c.beats[0][0]}"`}, ${b.times} times what is usual in the clip`, `"${last.n}" is said at ${s1(ruled)}`, ...(laugh ? [heardAs(laugh)] : [])], why: `The rule was "${last.what} on ${last.n}", and what moves most does not move on "${last.n}".`, look: 'who moves on which number, and whether they do what the rule asked' };
  }
  return null;
}

const ASKS = {
  warning: ['Somebody said not to, or to take care', 'whether it is what was warned of, and who does it'], boast: ['Somebody said it would be easy, or to watch them', 'whether it is they who fail, and at that'], bet: ['A bet or a dare was made', 'whether it is what the bet was about, and who lost it'],
  claim: ['Somebody said how it is or that it will hold', 'whether it turns out otherwise'], question: ['Somebody asked whether it is safe or will hold', 'whether that is the answer'], never: ['Somebody said they would not do it', 'whether it is the same person who does it after all'], plan: ['A plan was said', 'whether it is that plan that goes wrong'],
};

// The best thing that came of a set-up, or null.
function payOff(set, place, clips) {
  const own = clips[place]; const { kind } = set; const found = [];
  if (kind === 'count') {
    for (let i = place; i < Math.min(clips.length, place + 3); i += 1) { const x = countBroken(set, clips[i], i === place ? set.to_s : -1); if (x) { found.push({ ...x, i }); break; } }
    return found[0] ?? null;
  }
  const put = (x) => { if (x) found.push(x); };
  // ---------- soon after, in the same clip ----------
  if (kind !== 'never' && kind !== 'plan' && !set.only_done) { const x = together(own, set.to_s, set.to_s + SOON_S); if (x) put({ ...x, i: place, why: `${ASKS[kind][0]}, and ${Math.round((x.at - set.to_s) * 10) / 10} s later ${x.measured.length > 2 ? 'three' : 'two'} things that go with a mishap fall together.`, look: ASKS[kind][1] }); }
  // In the next clip only where all three come together, and somebody says so: a movement, a cry or a laugh, and "oh no".
  const after = clips[place + 1]; const soon = after && num(after.start) && num(own.start) && after.start - own.start <= NEXT_CLIP_S;
  if (soon && ['boast', 'warning', 'bet', 'claim'].includes(kind) && !set.only_done && after.said_cries.length) { const x = together(after, -1, SOON_S, true); if (x) put({ ...x, weight: 2.1, i: place + 1, why: `${ASKS[kind][0]}, and in the next clip three things that go with a mishap fall together.`, look: ASKS[kind][1] }); }
  // ---------- what somebody saw, here or later in the happening ----------
  for (let i = place; i < clips.length; i += 1) {
    const c = clips[i]; const here = i === place; const gap = here ? 0 : num(c.start) && num(own.start) ? c.start - own.start : null;
    for (const l of c.lines) {
      if (here && ((l.at === null && kind !== 'never' && kind !== 'warning') || (l.at !== null && ((l.to ?? l.at) <= set.to_s || l.at > set.to_s + SEEN_S)))) continue;
      const { wrong, roots } = readLine(l.what); const shared = (set.about ?? []).filter((r) => roots.has(r));
      const done = (set.deed && doneIn(l.what, set.deed)) || (set.denied && doneIn(l.what, set.denied)) || (kind === 'never' && set.into && isIn(l.what) ? shared[0] ?? (inWater(set.words, l.what) ? 'into the water' : null) : null);
      // Not the deed but the thing it was about, and people who laugh or cheer at it.
      const glad = (kind === 'never' || kind === 'bet') && !done && shared.length > 0 && l.at !== null ? c.events.laughs.concat(c.events.cheers).find((x) => x.to > l.at && x.from < l.at + AT_ONCE_S + 1) : null;
      const next = !here && i === place + 1 && (gap === null || gap <= NEXT_CLIP_S);
      const fits = set.only_done ? !!done : kind === 'never' ? !!done || !!glad : kind === 'plan' ? !!wrong && shared.length > 0 : kind === 'warning' ? !!done || (!!wrong && ((here && set.care) || shared.length > 0)) : (!!wrong && (here || shared.length > 0 || (next && (kind === 'boast' || kind === 'claim')))) || !!glad || (!!done && (kind === 'bet' || kind === 'claim'));
      if (!fits) continue; const events = l.at === null ? [] : [c.events.sudden.find((b) => Math.abs(b.at - l.at) <= 1.5)].filter(Boolean);
      const near = here ? 0 : Math.min(1, (i - place) * 0.1);
      put({
        i, weight: 2.4 + (wrong ? 0.4 : 0) + (done || shared.length ? 0.5 : 0) - (glad ? 0.6 : 0) + (events.length ? 0.5 : 0) + (l.at === null ? -0.4 : 0) - near, at: l.at, from: l.at === null ? 0 : Math.max(0, l.at - 1), to: l.at === null ? c.long : Math.min(c.long, (l.to ?? l.at) + 2),
        measured: [`${saidBy(l.by)} wrote ${l.at === null ? 'of the clip, without a second' : `at ${s1(l.at)}`}: "${l.what}"`, ...events.map((b) => `a sudden movement at ${s1(b.at)}, ${b.times} times what is usual in the clip`), ...(glad ? [heardAs(glad)] : [])],
        why: `${ASKS[kind][0]}, and ${here ? 'in the same clip' : `${i - place === 1 ? 'in the next clip' : `${i - place} clips later`}`} ${done ? `it is ${kind === 'claim' ? 'so' : 'done'}: "${done}"` : glad ? 'the same thing is seen' : `it goes wrong: "${wrong}"`}${!done && !glad && shared.length ? ', with the same thing in both' : ''}.`, look: ASKS[kind][1],
      });
    }
    // ---------- somebody says they were right ----------
    const right = (here || (i === place + 1 && (gap === null || gap <= NEXT_CLIP_S))) && c.sentences.find((s) => (!here || s.from_s > set.to_s) && wasRight(s));
    const b = right ? c.events.sudden.findLast((x) => x.at < right.from_s && x.at > right.from_s - 15 && (!here || x.at > set.to_s)) : null;
    if (b) put({ i, weight: 2.5 - (here ? 0 : 0.1), at: b.at, from: b.from, to: right.to_s, words: right.said, measured: [`a sudden movement at ${s1(b.at)}, ${b.times} times what is usual in the clip`, `said at ${s1(right.from_s)}${right.speaker ? ` by ${right.speaker}` : ''}`], why: `${ASKS[kind][0]}, and ${here ? 'in the same clip' : 'in the next clip'} somebody says they were right, just after a sudden movement.`, look: ASKS[kind][1] });
    // ---------- the opposite said ----------
    if (set.denied) for (const s of c.sentences) if ((!here || s.from_s > set.to_s) && saysAfterAll(s, set.denied)) { put({ i, weight: 2.5 - Math.min(1, (i - place) * 0.1), at: s.from_s, from: s.from_s, to: s.to_s, words: s.said, measured: [`said at ${s1(s.from_s)}${s.speaker ? ` by ${s.speaker}` : ''}`], why: `First it was denied, and ${here ? 'later in the same clip' : 'in a later clip'} it is said to be so.`, look: 'whether both speak of the same thing' }); break; }
  }
  return found.sort((a, b) => b.weight - a.weight)[0] ?? null;
}
// The words of a sentence as they are stored.
export const asSaid = (segments, s) => segments.flatMap((x) => (x.words.length ? x.words.filter(([a, b]) => a >= s.from_s - 1e-6 && b <= s.to_s + 1e-6).map((w) => w[2]) : x.segment_in_s <= s.from_s + 1e-6 && x.segment_out_s >= s.to_s - 1e-6 ? [x.text] : [])).join(' ');

// The clips of a happening in order, each with all of it that a pair is made of. What is measured of one is read when it is asked for.
function clipsOf(store, project, reader, h, { spoken, files, seen, profiles }) {
  return h.clips.map((c) => {
    const all = files.get(c.asset) ?? [c.asset]; const id = all.find((f) => spoken.has(f)) ?? c.asset; const segments = spoken.get(id) ?? [];
    const profile = profiles.clips.get(id) ?? null; const own = keptOf(profile, reader, project); const from = segments.map((x) => `${x.observation} ${x.words.length}`).join(' ');
    if (own.from !== from) { const sentences = sentencesOf(segments); for (const x of sentences) x.said = asSaid(segments, x); Object.assign(own, { from, sentences, sets: sentences.map(setUpsIn), counts: countsIn(sentences), cries: criesIn(sentences) }); }
    let events = null; return { asset: id, long: Number(c.s) || 0, start: c.filmed ? Date.parse(`${c.filmed}Z`) / 1000 : null, sentences: own.sentences, sets: own.sets, counts: own.counts, said_cries: own.cries, lines: linesOf(seen.get(id)), get events() { return (events ??= eventsIn(store, project, id, reader, profile)); } };
  });
}

const answers = new WeakMap();
export function allPairs(store, project, reader) {
  const { happenings } = readHappenings(store, project, reader); const was = answers.get(happenings); if (was) return was;
  const spoken = Map.groupBy(cachedCorpus(store, project, reader).segments, (s) => s.asset); const files = new Map(groupsOf(store, project).items.map((x) => [x.id, x.files])); const seen = seenByClip(store, project, reader); const profiles = projectClipProfiles(store, project, reader);
  const pairs = [];
  for (const h of happenings) {
    if (!h.clips.some((c) => (files.get(c.asset) ?? [c.asset]).some((f) => spoken.has(f)))) continue;
    const clips = clipsOf(store, project, reader, h, { spoken, files, seen, profiles }); const mine = [];
    clips.forEach((c, i) => { for (const [k, s] of c.sentences.entries()) for (const found of c.sets[k]) { const set = { ...found, into: goesInto(s.text), words: s.said, asset: c.asset, i, start: c.start }; const x = payOff(set, i, clips); if (x) mine.push({ h, set, x, clip: clips[x.i] }); } });
    // What came of several is given with the one that has most to do with it.
    const by = Map.groupBy(mine, (p) => `${p.clip.asset} ${Math.round((p.x.at ?? 0) / 2)}`);
    for (const l of by.values()) pairs.push(l.sort((a, b) => b.x.weight - a.x.weight || a.x.i - a.set.i - (b.x.i - b.set.i) || b.set.from_s - a.set.from_s)[0]);
  }
  pairs.sort((a, b) => b.x.weight - a.x.weight || a.set.asset.localeCompare(b.set.asset) || a.set.from_s - b.set.from_s); answers.set(happenings, pairs); return pairs;
}

const clockAt = (asset, from, to) => `${rangeUri(asset, String(round2(Math.max(0, from))), String(round2(to)))}?view=clock`;
function tell({ h, set, x, clip }) {
  const apart = clip.asset === set.asset ? s1(Math.max(0, (x.at ?? x.from) - set.to_s)) : `${x.i - set.i} ${x.i - set.i === 1 ? 'clip' : 'clips'}${num(set.start) && num(clip.start) ? `, ${Math.max(1, Math.round((clip.start - set.start) / 60))} min` : ''}`;
  const one = clip.asset === set.asset && x.to - set.from_s <= 40;
  return {
    kind: set.kind, set_up: { asset: set.asset, from_s: round2(set.from_s), to_s: round2(set.to_s), said: set.words, ...(set.speaker ? { by: set.speaker } : {}) },
    pay_off: { asset: clip.asset, from_s: round2(x.from), to_s: round2(x.to), ...(x.words ? { said: x.words } : {}), measured: x.measured }, ...(x.at === null && clip.asset === set.asset ? { order: 'not known: what was seen has no second' } : { apart }),
    why: x.why, look_at: `Not known: ${x.look}.`, clock: one ? [clockAt(set.asset, set.from_s - 0.5, x.to + 1)] : [clockAt(set.asset, set.from_s - 0.5, set.to_s + 1), clockAt(clip.asset, x.from - 0.5, x.to + 1)], happening: { id: h.id, ...(h.title ? { title: h.title } : {}) },
  };
}

export function tellPairs(store, project, happening, { limit = FEW, kind = null } = {}, reader) {
  store.needProject(project); const scope = !reader.owner && typeof reader.lane === 'string' ? scopeOf(store, reader.lane) : null;
  if (scope && scope.project !== project) throw new Refusal({ field: 'project', fix: `your work is in project ${scope.project}: read pairs inside that project.` }, 403);
  const LEAD = 'Each is a lead: two stretches that ordinary code put together. None is a joke that was found. Look at both before you offer one.';
  // Nothing of it is told, not even how many: that too would say what people said.
  if (!canSeeSpeech(reader, project, 'P')) return { project, pairs: [], words: SPEECH_WITHHELD, line: 'Pairs are made from what people say, which is not shared here: whether there are any is not known.' };
  const { happenings } = readHappenings(store, project, reader); const now = happening ? happeningNow(store, project, happening) : null; const h = now && (happenings.find((x) => x.id === now.id) ?? null);
  if (happening && !h) throw new Refusal({ field: 'uri', fix: `there is no happening ${happening} in this film: cut0://happenings/${project} lists them.` }, 404);
  const { clips } = projectClipProfiles(store, project, reader); const of = h ? new Set(h.clips.map((c) => c.asset)) : null;
  const read = heardOf(store, project, clips.values(), (c) => !of || of.has(c.asset.id));
  const all = allPairs(store, project, reader).filter((p) => (!h || p.h.id === h.id) && (!kind || p.set.kind === kind)); const given = all.slice(0, limit);
  return {
    project, ...(h ? { happening: h.id } : {}), total: all.length, line: all.length ? LEAD : 'Nothing said here was followed by anything that ordinary code could tell. That is not that there is nothing: a pay-off that is only seen has to be written down first, or looked for.', looked: heardLine(read, true, { known: sureLine(knownOf(store, project, reader, of)) }),
    pairs: given.map(tell), ...(given.length < all.length ? { more: all.length - given.length } : {}),
  };
}
