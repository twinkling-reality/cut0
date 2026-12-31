// The questions about clips that only the person can answer, each made from something cut0 knows that it does not know:
//
//   agent    an agent asked it: a range fact of the kind "question" (its label is the question, value { quote, answers })
//   know     a joke, or a turn nothing brings about, of which one has to know something first, and what that may be is something of its own
//            (a name, an earlier event, a rule), and not what a model says of anything (worth.mjs)
//   words    a line right before a laugh of several, or the one that brings about a turn, with several words that say something and that
//            the second hearing leaves open (footage/doubt.mjs, worth.mjs)
//   laugh    a laugh of several with no line, no turn and no note before it, in seconds that were seen in motion
//   person   somebody without a name who is there often, or is in the cut and in another happening too, and who does not only pass by
//   thing    a thing somebody who looked said comes back, that does so often, and to which something happens in several happenings: it is
//            given, lost, passed on or laughed about (worth.mjs)
//   clock    when a clip was filmed, where the clock of its camera is likely off and one clip alone says by how much (clock-hand.mjs)
//
// All but an agent's only in a clip that is worth something: the cut plays it, the person kept it, it is the best of its happening, or
// somebody does something because of its turn. At most MOST_OPEN of them are open in a film, and of one kind no more than MOST_OF, the best
// first: what the film plays, what the person kept, then what an agent waits for. Where none is good there is none.
//
// One question is about one clip and its copies. About several only where it is about one person or one thing in all of them, or where
// an agent asked the same of several and does not say "here" or "this". A clip that is answered is asked nothing further on cut0's own.
// Whatever was skipped stays away until what is known of it is something else (known). FEW are offered in half a day.
//
//   openQuestions(store, project)                  those that are open, the most important first
//   offered(store, project, { more })              those that are put to the person now, and how many wait behind them
//   openFor(store, project, reader, asset?)        the ones put to them now, as an agent may know them
import crypto from 'node:crypto';
import { doubtsOf, unsureOf } from '../footage/doubt.mjs';
import { laughsOf, laughsOfFilm } from '../footage/laughs.mjs';
import { clockQuestions } from '../clock-hand.mjs';
import { OWNER_READER, canSeeSpeech, round2, safeJson, subtractSpanList } from '../footage/common.mjs';
import { projectClipProfiles } from '../footage/profile-cache.mjs';
import { groupsOf, readHappenings, seenByClip } from '../happenings.mjs';
import { lookedBy } from '../happenings/store.mjs';
import { overlaps } from '../holds.mjs';
import { keepsOf } from '../keeps.mjs';
import { KEPT } from '../learning.mjs';
import { filmUsesByAsset } from '../moments.mjs';
import { momentsIn } from '../moments-read.mjs';
import { forgettable, newestRuns } from '../newest.mjs';
import { movingByClip } from '../seen-moving.mjs';
import { ABOUT_OTHERS, standing } from './answers.mjs';
import { happensTo, particular, passesBy, telling, unsettled } from './worth.mjs';

export const QUESTION = 'question';
export const FEW = 5; const HALF_DAY = 12 * 3600e3;
const AROUND = 1; const LONGEST = 20; const COMES_BACK = 3; const MOST_CLIPS = 40; const MOST_CLIPS_OF = { thing: 3 }; const HAPPENS = 2;
// So many clips of a person are shown, and the answer holds for all of them. An agent's own question shows all it was asked of.
const SHOWN = 3; export const shownOf = (q) => (q.kind === 'person' ? q.clips.slice(0, SHOWN) : q.clips);
export const MOST_OPEN = 10; const MOST_OF = { agent: MOST_OPEN, know: 4, words: 4, laugh: 2, person: 3, thing: 1, clock: 2 };
// Often there: in as many happenings as this share of them all, and in COMES_BACK at least.
const OFTEN = 0.01;
// Several laugh: others than the one who speaks do, or as many people are to be seen and it is a clear and long laugh.
const SEVERAL = 3; const LAUGH_SURE = 0.6; const LAUGH_LONG_S = 1.5; const LAUGH_SOON_S = 1.5; const LEAST_WORDS = 2;
// A clock is about all clips of a camera, so it goes before all else.
const RANK = { clock: 40, agent: 5, know: 4, laugh: 3, words: 3, person: 2, thing: 0 };
const plain = (t) => String(t ?? '').toLowerCase().replace(/[^\p{L}\p{N} ]/gu, ' ').replace(/\s+/g, ' ').trim();
export const keyOf = (...parts) => `q${crypto.hash('sha256', parts.map(plain).join('\n'), 'hex').slice(0, 16)}`;
const mark = (v) => crypto.hash('sha256', JSON.stringify(v), 'hex').slice(0, 16);
const within = (a, b, list) => list.some(([x, y]) => a < y && b > x);

// ---------- what is not known ----------

const kept = forgettable();
export function openQuestions(store, project) {
  const { happenings } = readHappenings(store, project); const hash = store.head?.()?.hash ?? null; const was = kept.get(happenings); if (was && hash !== null && was.hash === hash) return was.list;
  const list = worked(store, project, happenings); kept.set(happenings, { hash, list }); return list;
}

function worked(store, project, happenings) {
  const { items } = groupsOf(store, project); const itemOf = new Map(items.flatMap((x) => x.files.map((f) => [f, x])));
  const profiles = projectClipProfiles(store, project); const found = []; const { put, matters } = gather(store, project, itemOf, found); const idOf = (asset) => itemOf.get(asset)?.id ?? asset;
  const moments = momentsIn(store, project, OWNER_READER); const byClip = Map.groupBy(moments, (m) => idOf(m.asset)); const { lines: laughLines, clips: laughClips } = laughsOfFilm(store, project, profiles);
  const { linesOf, manyAt, again } = clipReader(store, project, profiles); const best = new Set(happenings.map((h) => h.best?.asset).filter(Boolean).map(idOf)); const isBest = (asset) => best.has(idOf(asset)); const good = (asset, a, b) => isBest(asset) || matters(asset, a, b);

  for (const f of store.db.prepare("SELECT id, asset, from_s, to_s, label, value, author, class FROM range_facts WHERE project = ? AND lower(kind) = ? AND actor_type = 'agent' AND superseded_by IS NULL AND checked != 'rejected' AND label IS NOT NULL ORDER BY event").all(project, QUESTION)) {
    const v = safeJson(f.value); const quote = said(v?.quote, 300); const answers = (Array.isArray(v?.answers) ? v.answers : []).map((x) => said(x, 80)).filter(Boolean).slice(0, 3);
    put({ kind: 'agent', key: HERE.test(f.label) ? keyOf('agent', idOf(f.asset), f.label) : keyOf('agent', f.label), known: mark([quote, answers]), question: f.label, asset: f.asset, in_s: f.from_s, out_s: f.to_s, quote, answers: answers.map((text) => ({ text })), asked_by: f.author, heard: !!quote, ...(f.class === 'D' ? {} : { class: f.class }) });
  }
  for (const { clips, ...q } of clockQuestions(store, project)) for (const c of clips) put({ kind: 'clock', key: keyOf('clock', q.id), known: mark([q.id, Math.round(q.clock.add_s / 60)]), answers: [{ text: YES }, { text: 'No' }], ...q, ...c });
  for (const m of moments) {
    const says = [m.before?.what, m.turn.what, m.after?.what, m.reaction, ...(m.who ?? [])].filter(Boolean).join('. '); if (!(m.kind === 'joke' || !m.cause) || !particular(m.know_first, says)) continue;
    const line = m.cause?.by === 'words' ? m.cause : null; const [a, b] = [Math.min(m.turn.from_s, line?.from_s ?? Infinity), Math.max(m.turn.to_s, line?.to_s ?? 0)]; if (!good(m.asset, a, b) && !m.reaction) continue;
    const quote = linesOf(m.asset).find((l) => (line ? Math.abs(l.from_s - line.from_s) < 0.3 : l.to_s > a && l.from_s < b))?.text ?? null;
    put({ kind: 'know', key: keyOf('know', idOf(m.asset), m.know_first), known: mark([m.know_first, quote]), question: m.kind === 'joke' ? 'What do others need to know to get this joke?' : 'What do others need to know to understand this?', asset: m.asset, in_s: a, out_s: b, quote, about: sentence(m.turn.what),
      answers: [{ text: sentence(m.know_first), guess: true }, { text: 'Nothing, it is clear as it is.' }], heard: !!m.heard, more: (m.kind === 'joke' ? 0.5 : 0) + (m.reaction ? 0.2 : 0) + (isBest(m.asset) ? 0.2 : 0) });
  }
  const told = Map.groupBy(laughLines, (l) => l.asset); const moved = movingByClip(store, project); const seen = seenByClip(store, project);
  for (const [asset, c] of laughClips) {
    // Not listened to yet, or not seen in motion: cut0 may still find out by itself.
    if (!c.alone || !c.written) continue; const spans = moved.get(asset)?.spans ?? []; if (!spans.length) continue; const wrote = seen.get(asset); const turns = byClip.get(idOf(asset)) ?? [];
    const l = laughsOf(profiles.laughs.get(asset)).map((g) => ({ at: g.from, to: g.to, sure: Math.max(...g.windows.map((w) => w.sure)) })).filter((x) => x.sure >= LAUGH_SURE && x.to - x.at >= LAUGH_LONG_S && good(asset, x.at, x.to) && within(x.at - 0.5, x.at + 0.5, spans)
      && !(told.get(asset) ?? []).some((t) => t.laugh.from_s < x.at + 1 && t.laugh.to_s > x.at - 1) && !turns.some((m) => x.at >= m.before.from_s && x.at <= m.after.to_s)
      && !(lookedBy(wrote?.by) && Number.isFinite(wrote.at_s) && Math.abs(wrote.at_s - x.at) < 3) && !(wrote?.parts ?? []).some((p) => lookedBy(p.by) && p.from_s <= x.at && p.to_s >= x.at) && manyAt(asset, x.at, x.to) >= SEVERAL).sort((x, y) => y.sure - x.sure)[0];
    if (l) put({ kind: 'laugh', key: keyOf('laugh', asset), known: mark([linesOf(asset).length]), question: 'What is funny here?', asset, in_s: Math.max(0, l.at - 3), out_s: Math.min(l.to, l.at + 3), about: 'Somebody laughs, and nothing that is said or seen tells why.', more: Math.min(0.4, (l.to - l.at) / 20) });
  }
  const doubt = doubtsOf(store, project);
  const line = (asset, from_s, to_s, more) => {
    for (const l of linesOf(asset)) {
      const [a, b] = [l.from_s, l.to_s]; if (!(a < to_s && b > from_s) || unsettled(l).length < LEAST_WORDS) continue;
      // Of wind that was taken for words nobody can say what was said.
      const why = unsureOf(l.clear, doubt(asset, a, b)); if (!why || why.startsWith('no speech') || !(Number.isFinite(l.clear?.alike) || Number.isFinite(l.clear?.over_db))) continue;
      const other = again(asset, l); const open = unsettled(l, other); if (open.length < LEAST_WORDS) continue;
      put({ kind: 'words', key: keyOf('words', idOf(asset), l.text), known: mark([l.text]), question: 'What is said here?', asset, in_s: a, out_s: b, quote: l.text, about: 'cut0 heard this, and is not sure of it.', answers: [{ text: l.text, right: true }, ...(other && plain(other) !== plain(l.text) ? [{ text: other }] : [])], heard: true, more: more + Math.min(0.3, open.length / 20) + (isBest(asset) ? 0.2 : 0) });
    }
  };
  for (const g of laughLines) {
    if (g.doubtful || g.who === 'the speaker' || g.gap_s > LAUGH_SOON_S || telling(g.said).length < LEAST_WORDS || !good(g.asset, g.line.from_s, g.laugh.to_s)) continue; const long = g.laugh.to_s - g.laugh.from_s;
    if (/others/.test(g.who) || (g.laugh.sure >= LAUGH_SURE && long >= LAUGH_LONG_S && manyAt(g.asset, g.laugh.from_s, g.laugh.to_s) >= SEVERAL)) line(g.asset, g.line.from_s, g.line.to_s, 0.4 + Math.min(0.2, long / 20));
  }
  for (const m of moments) if (m.cause?.by === 'words' && (m.kind || m.reaction) && (m.reaction || good(m.asset, m.cause.from_s, m.turn.to_s))) line(m.asset, m.cause.from_s, m.cause.to_s, 0.3);
  people(happenings, put, { matters, clearOf: clearReader(manyAt), toldIn: (asset) => [seen.get(asset), ...(seen.get(asset)?.parts ?? []), ...(byClip.get(idOf(asset)) ?? []).map((m) => ({ what: m.turn.what, from_s: m.turn.from_s, to_s: m.turn.to_s }))], good: (asset) => profiles.clips.get(asset)?.quality?.aesthetics_mean ?? 0 });
  return oncePerClip(store, project, found);
}

// Whoever is often there and has no name, and what comes back again and again.
function people(happenings, put, { matters, clearOf, toldIn, good }) {
  const persons = new Map(); const things = new Map(); const often = Math.max(COMES_BACK, Math.ceil(happenings.length * OFTEN));
  for (const h of happenings) {
    for (const p of h.who) if (!p.name && p.looks && !passesBy(p.looks)) { const x = persons.get(p.key); if (x) x.in.push(h); else persons.set(p.key, { p, in: [h] }); }
    if (h.raw?.wrote?.comes_back && h.raw.wrote.comes_back !== 'local') for (const t of h.comes_back) { const x = things.get(plain(t)); if (x) x.in.push(h); else if (telling(t).length) things.set(plain(t), { name: t, in: [h] }); }
  }
  const looks = Map.groupBy([...persons.values()], ({ p }) => plain(p.looks));
  for (const { p, in: list } of persons.values()) {
    const dayOf = new Map(); const theirs = list.flatMap((h) => h.clips.filter((c) => c.who?.includes(p.key)).map((c) => { dayOf.set(c.asset, h.day); return c; })); if (!(list.length >= often || (list.length > 1 && theirs.some((c) => matters(c.asset, ...Object.values(around(c))))))) continue;
    const same = looks.get(plain(p.looks)).length > 1; const key = same ? keyOf('person', p.looks, p.key) : keyOf('person', p.looks);
    for (const c of theirs) put({ kind: 'person', key, known: mark([p.looks]), question: `Who is ${the(p.looks)}?`, asset: c.asset, ...around(c), clear: clearOf(c), day: dayOf.get(c.asset), about: `Seen in ${list.length} moments. Nobody has given a name yet.`, person: p.key, more: Math.min(0.9, list.length / 50) });
  }
  for (const t of things.values()) {
    if (t.in.length < often || new Set(t.in.map((h) => h.day)).size < 2) continue;
    // Of each happening the clip in which something happens to it, at those seconds.
    const told = t.in.flatMap((h) => h.clips.flatMap((c) => { const x = toldIn(c.asset).find((y) => y && happensTo(t.name, y.what)); return x ? [{ c, x, clear: good(c.asset) }] : []; }).sort((p, q) => q.clear - p.clear).slice(0, 1)); if (told.length < HAPPENS) continue;
    for (const { c, x, clear } of told) put({ kind: 'thing', key: keyOf('thing', t.name), known: mark([t.name]), question: `Is there a story to ${the(t.name)}?`, asset: c.asset, ...(Number.isFinite(x.from_s) ? { in_s: x.from_s, out_s: x.to_s } : around(c)), clear, about: `Something happens to it in ${told.length} moments.`, more: Math.min(0.9, told.length / 50) });
  }
}
// An agent who asks what is said "here" means one clip.
const HERE = /\b(?:here|this|that|these|those|now)\b/i;
const the = (t) => { const s = String(t).trim(); return /^(?:the|a|an|his|her|their|our|my)\s/i.test(s) ? s.replace(/^an?\s/i, 'the ') : `the ${s}`; };
const around = (c) => ({ in_s: Math.max(0, (c.at_s ?? 0) - 1), out_s: Math.min(c.s ?? 4, (c.at_s ?? 0) + 3) });
const said = (v, most) => (typeof v === 'string' && v.trim() ? v.replace(/\s+/g, ' ').trim().slice(0, most) : null);
const sentence = (t) => { const s = String(t).trim(); return `${s[0].toUpperCase()}${s.slice(1)}${/[.!?]$/.test(s) ? '' : '.'}`; };

// What was found in a clip, read once for as long as nothing new is found in it: its profile is the same thing until then (profile-cache.mjs).
//   linesOf(asset)            its lines from the newest time it was listened to, none of what is held back
//   again(asset, line)        how the voice alone was understood over a line, where that is about as long, or null
//   manyAt(asset, from, to)   how many people are to be seen in the middle of those seconds, and with no seconds the pictures looked at
const readOf = new WeakMap();
function clipReader(store, project, profiles) {
  const newest = newestRuns(store.db); const rows = store.db.prepare('SELECT in_s, out_s, value FROM observations WHERE project = ? AND asset = ? AND name = ? AND run = ? ORDER BY in_s');
  const found = (asset, name) => { const run = newest(project, asset, name); return run ? rows.all(project, asset, name, run) : []; };
  const once = (what, make) => (asset) => { const clip = profiles.clips.get(asset); if (!clip) return []; let of = readOf.get(clip); if (!of) readOf.set(clip, of = {}); return of[what] ??= make(asset); };
  const linesOf = once('lines', (asset) => { const hold = store.heldOf(asset); return hold === true ? [] : found(asset, 'speech.text').filter((r) => r.in_s !== null && r.out_s !== null && !(Array.isArray(hold) && overlaps(r.in_s, r.out_s, hold))).map((r) => { const v = safeJson(r.value) ?? {}; return { from_s: r.in_s, to_s: r.out_s, text: said(v.text, 300) ?? '', clear: v.clear ?? null }; }).filter((l) => l.text); });
  const others = once('others', (asset) => (safeJson(found(asset, 'speech.also')[0]?.value)?.lines ?? []).filter(([, , t]) => typeof t === 'string'));
  const pictures = once('pictures', (asset) => (safeJson(found(asset, 'vision.frames')[0]?.value)?.frames ?? []).filter((f) => Number.isFinite(f?.t)).map((f) => ({ t: f.t, n: Math.max(Number(f.people) || 0, Number(f.faces) || 0), face: Number(f.faces) > 0 })));
  return {
    linesOf, again: (asset, l) => said(others(asset).find(([a, b]) => Math.min(b, l.to_s) - Math.max(a, l.from_s) > 0.7 * Math.max(b - a, l.to_s - l.from_s))?.[2], 300),
    manyAt: (asset, from = null, to = null) => { const list = pictures(asset); if (from === null) return list; const on = list.filter((f) => f.t >= from - 1 && f.t <= to + 1).map((f) => f.n).sort((a, b) => a - b); return on[on.length >> 1] ?? 0; },
  };
}
// How clearly somebody is to be seen in a clip: alone in its line, a face there, and few beside them.
const clearReader = (manyAt) => (c) => { const at = c.at_s ?? 0; const f = manyAt(c.asset).reduce((m, x) => (!m || Math.abs(x.t - at) < Math.abs(m.t - at) ? x : m), null); return (c.who?.length === 1 ? 1 : 0) + (f?.face ? 1 : 0) + (f?.n > 0 ? 1 / f.n : 0); };

export const YES = 'Yes'; const waitedFor = (q) => q.kind === 'agent' || q.kind === 'clock';

// ---------- put together ----------

// put: one clip's part of a question; the same question about another clip joins it. Nothing over what is held back, and of a clip in several
// files the one that is shown.
function gather(store, project, itemOf, found) {
  const uses = filmUsesByAsset(store, project); const shots = keepsOf(store).standing(project).filter((c) => c.measure === KEPT && c.asset); const byKey = new Map();
  const files = (asset) => itemOf.get(asset)?.files ?? [asset]; const inFilm = (asset, a, b) => files(asset).some((f) => within(a, b, uses.get(f)?.ranges ?? [])); const isKept = (asset, a, b) => files(asset).some((f) => shots.some((k) => k.asset === f && a < k.out_s && b > k.in_s));
  const put = ({ asset, in_s, out_s, more = 0, clear = 0, day = null, ...q }) => {
    const x = itemOf.get(asset); if (!x) return; const hold = files(asset).map((f) => store.heldOf(f)).filter(Boolean); if (hold.includes(true)) return; const dur = x.type === 'image' ? 0 : x.dur;
    const [a, b] = [Math.max(0, in_s ?? 0), dur ? Math.min(dur, out_s ?? dur) : 0]; const shut = hold.flat(); if (dur && !(b > a)) return; if (dur && shut.length && overlaps(a, b, shut)) return;
    // What plays: a second more on both sides, and never into what is held back.
    const [from, to] = [Math.max(0, a - AROUND), Math.min(dur, Math.min(b, a + LONGEST) + AROUND)]; const [lo, hi] = !dur ? [0, 0] : subtractSpanList([[from, to]], shut).find(([p, r]) => p <= a + 1e-6 && r >= Math.min(b, a + LONGEST) - 1e-6) ?? [a, b];
    const used = inFilm(asset, a, b || 1e9); const liked = isKept(asset, a, b || 1e9); const worth = (used ? 20 : 0) + (liked ? 10 : 0) + RANK[q.kind] + more;
    const clip = { asset, shown: x.id, in_s: round2(a), out_s: round2(b), play: [round2(lo), round2(hi)], worth, clear, day, ...(used ? { in_film: true } : {}), ...(liked ? { kept: true } : {}), ...(dur ? {} : { photo: true }) };
    const was = byKey.get(q.key); if (was) { if (!was.clips.some((c) => c.shown === x.id)) was.clips.push(clip); was.worth = Math.max(was.worth, worth); return; }
    const one = { ...q, worth, clips: [clip] }; byKey.set(q.key, one); found.push(one);
  };
  return { put, matters: (asset, a, b) => inFilm(asset, a, b) || isKept(asset, a, b) };
}

// The clearest of each day before a second one of any day.
const byDay = (clips) => { const days = new Set(); const first = clips.filter((c) => c.day && !days.has(c.day) && days.add(c.day)); return [...first, ...clips.filter((c) => !first.includes(c))]; };

// What is left of them once those that are answered or skipped are gone, each clip in one question alone.
function oncePerClip(store, project, found) {
  const { acts, of } = standing(store); const mine = new Map(acts.filter((a) => a.project === project).map((a) => [a.key, a])); const taken = new Set(); const out = []; const many = new Map();
  const own = (kind) => kind !== 'agent' && !ABOUT_OTHERS.has(kind);
  // Answered, as this question or as another about the same clip; or skipped, with nothing new known since.
  const over = (q, c) => (of.get(c.asset) ?? []).concat(c.shown === c.asset ? [] : of.get(c.shown) ?? []).some((a) => (a.key === q.key ? a.act === 'answer' || a.known === q.known : own(q.kind) && own(a.kind) && (a.act === 'answer' || a.kind !== q.kind || a.known === q.known)));
  for (const q of found.sort((a, b) => b.worth - a.worth || a.clips[0].asset.localeCompare(b.clips[0].asset) || a.clips[0].in_s - b.clips[0].in_s)) {
    if ((many.get(q.kind) ?? 0) >= MOST_OF[q.kind]) continue;
    // A thing is asked about with a few of its clips, and what they said of it holds for all.
    const was = mine.get(q.key); if ((was?.act === 'skip' && was.known === q.known) || (was?.act === 'answer' && q.kind === 'thing')) continue;
    const clips = byDay(q.clips.filter((c) => !taken.has(c.shown) && !over(q, c)).sort((a, b) => b.clear - a.clear || b.worth - a.worth)).slice(0, MOST_CLIPS_OF[q.kind] ?? MOST_CLIPS); if (!clips.length) continue;
    for (const c of clips) taken.add(c.shown); many.set(q.kind, (many.get(q.kind) ?? 0) + 1);
    // Answered before for other clips: that is the likeliest now, and theirs to say again.
    const before = acts.findLast((a) => a.key === q.key && a.act === 'answer'); const answers = [...(before ? [{ text: before.text, before: true }] : []), ...(q.answers ?? []).filter((a) => plain(a.text) !== plain(before?.text))].slice(0, 3);
    out.push({ ...q, clips, answers });
  }
  // What an agent waits for has its place among them, whatever stands before it.
  let room = MOST_OPEN - (many.get('agent') ?? 0); return out.filter((q) => waitedFor(q) || room-- > 0);
}

// ---------- put to the person, and told to agents ----------

// A handful in half a day, counting those they answered or skipped in it; what an agent waits for comes all the same.
export function offered(store, project, { more = false, now = Date.now() } = {}) {
  const all = openQuestions(store, project); const lately = standing(store).acts.filter((a) => a.project === project && now - Date.parse(a.time) < HALF_DAY && a.asked_by === undefined).length;
  let room = more ? FEW : Math.max(0, FEW - lately); const list = all.filter((q) => waitedFor(q) || room-- > 0).slice(0, FEW); return { questions: list, waiting: all.length - list.length };
}

// The same few the person has before them: what is not put to them now, nobody waits for.
export function openFor(store, project, reader, asset = null) {
  const speech = canSeeSpeech(reader, project, 'P'); const out = [];
  for (const q of offered(store, project).questions) {
    if (q.class && !reader.owner && !reader.seen(project, q.class)) continue;
    const clips = q.clips.filter((c) => (!asset || c.asset === asset || c.shown === asset) && (reader.owner || !reader.shown || reader.shown({ asset: c.asset, in_s: c.in_s, out_s: c.out_s }))); if (!clips.length) continue;
    const may = !q.heard || speech; const guess = may && q.answers.find((a) => a.guess)?.text;
    // The words of a question an agent wrote may quote what is said.
    out.push({ question: q.kind === 'agent' && !may ? 'An agent asked about words that are not shared.' : q.question, ...(may && q.quote ? { quote: q.quote } : {}), ...(guess ? { guess } : {}), clips: (asset ? clips : shownOf({ kind: q.kind, clips })).map((c) => ({ asset: c.asset, in_s: c.in_s, out_s: c.out_s })), kind: q.kind, ...(q.asked_by ? { asked_by: q.asked_by } : {}) });
  }
  return out;
}
