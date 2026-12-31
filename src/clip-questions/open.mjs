// The questions about clips that only the person can answer, each made from something cut0 knows that it does not know:
//
//   agent    an agent asked it: a range fact of the kind "question" (its label is the question, value { quote, answers })
//   know     a moment of which one has to know something first, which neither picture nor words tell (moments-read.mjs)
//   laugh    a laugh with no line, no turn and no note before it, in seconds that were seen in motion
//   words    a line whose words are not sure (footage/doubt.mjs), where they matter: at a laugh or in a turn, in the film, or kept
//   person   somebody without a name who is in several happenings
//   thing    a thing that comes back on several days
//
// One question per clip and no more, and a clip that is answered is asked nothing further on cut0's own. The same question about several
// clips is one. Whatever was skipped stays away until what is known of it is something else (known). First comes what the film plays, then
// what the person kept, then what an agent waits for. FEW are offered in half a day, so that they never pile up; more stand
// behind those and are asked for.
//
//   openQuestions(store, project)                  all of them, the most important first
//   offered(store, project, { more })              those that are put to the person now, and how many wait behind them
//   openFor(store, project, reader, asset?)        as an agent may know them
import crypto from 'node:crypto';
import { NOT_MEASURED, doubtsOf, unsureOf } from '../footage/doubt.mjs';
import { laughsOfFilm } from '../footage/laughs.mjs';
import { OWNER_READER, canSeeSpeech, round2, safeJson, subtractSpanList } from '../footage/common.mjs';
import { projectClipProfiles } from '../footage/profile-cache.mjs';
import { readClip } from '../clip-seconds.mjs';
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

export const QUESTION = 'question';
export const FEW = 5; const HALF_DAY = 12 * 3600e3;
const AROUND = 1; const LONGEST = 20; const COMES_BACK = 3; const MOST_CLIPS = 40; const MOST_THINGS = 1;
const RANK = { agent: 5, know: 4, laugh: 3, words: 3, person: 2, thing: 0 };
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
  const profiles = projectClipProfiles(store, project); const found = []; const { put, matters } = gather(store, project, itemOf, found);
  const moments = momentsIn(store, project, OWNER_READER); const byClip = Map.groupBy(moments, (m) => itemOf.get(m.asset)?.id); const { lines: laughLines, clips: laughClips } = laughsOfFilm(store, project, profiles);
  const linesOf = lineReader(store, project);

  for (const f of store.db.prepare("SELECT id, asset, from_s, to_s, label, value, author, class FROM range_facts WHERE project = ? AND lower(kind) = ? AND actor_type = 'agent' AND superseded_by IS NULL AND checked != 'rejected' AND label IS NOT NULL ORDER BY event").all(project, QUESTION)) {
    const v = safeJson(f.value); const quote = said(v?.quote, 300); const answers = (Array.isArray(v?.answers) ? v.answers : []).map((x) => said(x, 80)).filter(Boolean).slice(0, 3);
    put({ kind: 'agent', key: keyOf('agent', f.label), known: mark([quote, answers]), question: f.label, asset: f.asset, in_s: f.from_s, out_s: f.to_s, quote, answers: answers.map((text) => ({ text })), asked_by: f.author, heard: !!quote, ...(f.class === 'D' ? {} : { class: f.class }) });
  }
  for (const m of moments) {
    if (!m.know_first) continue; const line = m.cause?.by === 'words' ? m.cause : null; const [a, b] = [Math.min(m.turn.from_s, line?.from_s ?? Infinity), Math.max(m.turn.to_s, line?.to_s ?? 0)];
    const quote = linesOf(m.asset).find((l) => (line ? Math.abs(l.from_s - line.from_s) < 0.3 : l.to_s > a && l.from_s < b))?.text ?? null;
    put({ kind: 'know', key: keyOf('know', m.know_first), known: mark([m.know_first, quote]), question: m.kind === 'joke' ? 'What do others need to know to get this joke?' : 'What do others need to know to understand this?', asset: m.asset, in_s: a, out_s: b, quote, about: sentence(m.turn.what),
      answers: [{ text: sentence(m.know_first), guess: true }, { text: 'Nothing, it is clear as it is.' }], heard: !!m.heard, more: m.kind === 'joke' ? 0.5 : 0 });
  }
  const moved = movingByClip(store, project); const seen = seenByClip(store, project);
  for (const [asset, c] of laughClips) {
    // Not listened to yet, or not seen in motion: cut0 may still find out by itself.
    if (!c.alone || !c.written) continue; const spans = moved.get(asset)?.spans ?? []; const clip = spans.length ? readClip(store, project, asset) : null; if (!clip) continue;
    const told = laughLines.filter((l) => l.asset === asset); const wrote = seen.get(asset); const turns = byClip.get(itemOf.get(asset)?.id) ?? [];
    const l = clip.laughs.filter((x) => within(x.at - 0.5, x.at + 0.5, spans) && !told.some((t) => t.laugh.from_s < x.at + 1 && t.laugh.to_s > x.at - 1) && !turns.some((m) => x.at >= m.before.from_s && x.at <= m.after.to_s)
      && !(lookedBy(wrote?.by) && Number.isFinite(wrote.at_s) && Math.abs(wrote.at_s - x.at) < 3) && !(wrote?.parts ?? []).some((p) => lookedBy(p.by) && p.from_s <= x.at && p.to_s >= x.at)).sort((x, y) => (y.sure ?? 0) - (x.sure ?? 0))[0];
    if (l) put({ kind: 'laugh', key: keyOf('laugh', asset), known: mark([linesOf(asset).length]), question: 'What is funny here?', asset, in_s: Math.max(0, l.at - 3), out_s: Math.min(l.to, l.at + 3), about: 'Somebody laughs, and nothing that is said or seen tells why.' });
  }
  const doubt = doubtsOf(store, project);
  for (const x of items) for (const asset of x.files) {
    if (x.type === 'image') break; const lines = linesOf(asset); if (!lines.length) continue; const turns = (byClip.get(x.id) ?? []).filter((m) => m.asset === asset); const laughs = laughLines.filter((l) => l.asset === asset);
    for (const l of lines) {
      if (plain(l.text).split(' ').length < 2) continue; const [a, b] = [l.from_s, l.to_s];
      const why = laughs.some((g) => g.line.from_s < b && g.line.to_s > a) ? 'laugh' : turns.some((m) => (m.cause?.by === 'words' ? m.cause.from_s < b && m.cause.to_s > a : a < m.turn.to_s && b > m.turn.from_s)) ? 'turn' : matters(asset, a, b) ? 'film' : null; if (!why) continue;
      const unsure = unsureOf(l.clear, doubt(asset, a, b)); if (!unsure || unsure === NOT_MEASURED) continue;
      put({ kind: 'words', key: keyOf('words', l.text), known: mark([l.text]), question: 'What is said here?', asset, in_s: a, out_s: b, quote: l.text, about: 'cut0 heard this, and is not sure of it.', answers: [{ text: l.text, right: true }, ...others(store, project, asset, l)], heard: true, more: why === 'laugh' ? 0.4 : why === 'turn' ? 0.2 : -0.5 });
    }
  }
  people(happenings, put);
  return oncePerClip(store, project, found);
}

// Whoever is in several happenings and has no name, and what comes back on several days.
function people(happenings, put) {
  const persons = new Map(); const things = new Map();
  for (const h of happenings) {
    for (const p of h.who) if (!p.name && p.looks) persons.set(p.key, { p, in: [...(persons.get(p.key)?.in ?? []), h] });
    for (const t of h.comes_back) things.set(plain(t), { name: t, in: [...(things.get(plain(t))?.in ?? []), h] });
  }
  const looks = Map.groupBy([...persons.values()], ({ p }) => plain(p.looks));
  for (const { p, in: list } of persons.values()) {
    if (list.length < COMES_BACK) continue; const theirs = list.flatMap((h) => h.clips.filter((c) => c.who?.includes(p.key)));
    const same = looks.get(plain(p.looks)).length > 1; const key = same ? keyOf('person', p.looks, p.key) : keyOf('person', p.looks);
    for (const c of theirs) put({ kind: 'person', key, known: mark([p.looks]), question: `Who is ${the(p.looks)}?`, asset: c.asset, ...around(c), about: `Seen in ${list.length} moments. Nobody has given a name yet.`, person: p.key, more: Math.min(0.9, list.length / 50) });
  }
  const coming = [...things.values()].filter((t) => t.in.length >= COMES_BACK && new Set(t.in.map((h) => h.day)).size > 1).sort((a, b) => b.in.length - a.in.length).slice(0, MOST_THINGS);
  for (const t of coming) for (const h of t.in) { const c = h.clips.find((x) => x.asset === h.best?.asset) ?? h.clips[0]; if (c) put({ kind: 'thing', key: keyOf('thing', t.name), known: mark([t.name]), question: `Is there a story to ${the(t.name)}?`, asset: c.asset, ...around(c), about: `It comes back in ${t.in.length} moments.` }); }
}
const the = (t) => { const s = String(t).trim(); return /^(?:the|a|an|his|her|their|our|my)\s/i.test(s) ? s.replace(/^an?\s/i, 'the ') : `the ${s}`; };
const around = (c) => ({ in_s: Math.max(0, (c.at_s ?? 0) - 1), out_s: Math.min(c.s ?? 4, (c.at_s ?? 0) + 3) });
const said = (v, most) => (typeof v === 'string' && v.trim() ? v.replace(/\s+/g, ' ').trim().slice(0, most) : null);
const sentence = (t) => { const s = String(t).trim(); return `${s[0].toUpperCase()}${s.slice(1)}${/[.!?]$/.test(s) ? '' : '.'}`; };

// The lines of a clip from the newest time it was listened to, none of what is held back.
function lineReader(store, project) {
  const newest = newestRuns(store.db); const rows = store.db.prepare("SELECT in_s, out_s, value FROM observations WHERE project = ? AND asset = ? AND name = 'speech.text' AND run = ? AND in_s IS NOT NULL AND out_s IS NOT NULL ORDER BY in_s"); const all = new Map();
  return (asset) => {
    if (!all.has(asset)) { const run = newest(project, asset, 'speech.text'); const hold = store.heldOf(asset); all.set(asset, !run || hold === true ? [] : rows.all(project, asset, run).filter((r) => !Array.isArray(hold) || !overlaps(r.in_s, r.out_s, hold)).map((r) => { const v = safeJson(r.value) ?? {}; return { from_s: r.in_s, to_s: r.out_s, text: said(v.text, 300) ?? '', clear: v.clear ?? null }; }).filter((l) => l.text)); }
    return all.get(asset);
  };
}
// How the voice alone was understood over a line, where that is something else and about as long.
function others(store, project, asset, l) {
  const run = newestRuns(store.db)(project, asset, 'speech.also'); const v = run && safeJson(store.db.prepare("SELECT value FROM observations WHERE project = ? AND asset = ? AND name = 'speech.also' AND run = ? LIMIT 1").get(project, asset, run)?.value);
  const over = (v?.lines ?? []).filter(([a, b, t]) => typeof t === 'string' && Math.min(b, l.to_s) - Math.max(a, l.from_s) > 0.7 * Math.max(b - a, l.to_s - l.from_s) && plain(t) !== plain(l.text));
  return over.slice(0, 1).map(([, , text]) => ({ text: said(text, 300) }));
}

// ---------- put together ----------

// put: one clip's part of a question; the same question about another clip joins it. Nothing over what is held back, and of a clip in several
// files the one that is shown.
function gather(store, project, itemOf, found) {
  const uses = filmUsesByAsset(store, project); const shots = keepsOf(store).standing(project).filter((c) => c.measure === KEPT && c.asset); const byKey = new Map();
  const files = (asset) => itemOf.get(asset)?.files ?? [asset]; const inFilm = (asset, a, b) => files(asset).some((f) => within(a, b, uses.get(f)?.ranges ?? [])); const isKept = (asset, a, b) => files(asset).some((f) => shots.some((k) => k.asset === f && a < k.out_s && b > k.in_s));
  const put = ({ asset, in_s, out_s, more = 0, ...q }) => {
    const x = itemOf.get(asset); if (!x) return; const hold = files(asset).map((f) => store.heldOf(f)).filter(Boolean); if (hold.includes(true)) return; const dur = x.type === 'image' ? 0 : x.dur;
    const [a, b] = [Math.max(0, in_s ?? 0), dur ? Math.min(dur, out_s ?? dur) : 0]; const shut = hold.flat(); if (dur && !(b > a)) return; if (dur && shut.length && overlaps(a, b, shut)) return;
    // What plays: a second more on both sides, and never into what is held back.
    const [from, to] = [Math.max(0, a - AROUND), Math.min(dur, Math.min(b, a + LONGEST) + AROUND)]; const [lo, hi] = !dur ? [0, 0] : subtractSpanList([[from, to]], shut).find(([p, r]) => p <= a + 1e-6 && r >= Math.min(b, a + LONGEST) - 1e-6) ?? [a, b];
    const used = inFilm(asset, a, b || 1e9); const liked = isKept(asset, a, b || 1e9); const worth = (used ? 20 : 0) + (liked ? 10 : 0) + RANK[q.kind] + more;
    const clip = { asset, shown: x.id, in_s: round2(a), out_s: round2(b), play: [round2(lo), round2(hi)], worth, ...(used ? { in_film: true } : {}), ...(liked ? { kept: true } : {}), ...(dur ? {} : { photo: true }) };
    const was = byKey.get(q.key); if (was) { if (!was.clips.some((c) => c.shown === x.id)) was.clips.push(clip); was.worth = Math.max(was.worth, worth); return; }
    const one = { ...q, worth, clips: [clip] }; byKey.set(q.key, one); found.push(one);
  };
  return { put, matters: (asset, a, b) => inFilm(asset, a, b) || isKept(asset, a, b) };
}

// What is left of them once those that are answered or skipped are gone, each clip in one question alone.
function oncePerClip(store, project, found) {
  const { acts, of } = standing(store); const mine = new Map(acts.filter((a) => a.project === project).map((a) => [a.key, a])); const taken = new Set(); const out = [];
  const own = (kind) => kind !== 'agent' && !ABOUT_OTHERS.has(kind);
  // Answered, as this question or as another about the same clip; or skipped, with nothing new known since.
  const over = (q, c) => (of.get(c.asset) ?? []).concat(c.shown === c.asset ? [] : of.get(c.shown) ?? []).some((a) => (a.key === q.key ? a.act === 'answer' || a.known === q.known : own(q.kind) && own(a.kind) && (a.act === 'answer' || a.kind !== q.kind)));
  for (const q of found.sort((a, b) => b.worth - a.worth || a.clips[0].asset.localeCompare(b.clips[0].asset) || a.clips[0].in_s - b.clips[0].in_s)) {
    const was = mine.get(q.key); if (was?.act === 'skip' && was.known === q.known) continue;
    const clips = q.clips.filter((c) => !taken.has(c.shown) && !over(q, c)).sort((a, b) => b.worth - a.worth).slice(0, MOST_CLIPS); if (!clips.length) continue;
    for (const c of clips) taken.add(c.shown);
    // Answered before for other clips: that is the likeliest now, and theirs to say again.
    const before = acts.findLast((a) => a.key === q.key && a.act === 'answer'); const answers = [...(before ? [{ text: before.text, before: true }] : []), ...(q.answers ?? []).filter((a) => plain(a.text) !== plain(before?.text))].slice(0, 3);
    out.push({ ...q, clips, ...(answers.length ? { answers } : { answers: [] }) });
  }
  return out;
}

// ---------- put to the person, and told to agents ----------

// A handful in half a day, counting those they answered or skipped in it; what an agent waits for comes all the same.
export function offered(store, project, { more = false, now = Date.now() } = {}) {
  const all = openQuestions(store, project); const lately = standing(store).acts.filter((a) => a.project === project && now - Date.parse(a.time) < HALF_DAY && a.asked_by === undefined).length;
  let room = more ? FEW : Math.max(0, FEW - lately); const list = all.filter((q) => q.kind === 'agent' || room-- > 0).slice(0, FEW); return { questions: list, waiting: all.length - list.length };
}

export function openFor(store, project, reader, asset = null) {
  const speech = canSeeSpeech(reader, project, 'P'); const out = [];
  for (const q of openQuestions(store, project)) {
    if (q.class && !reader.owner && !reader.seen(project, q.class)) continue;
    const clips = q.clips.filter((c) => (!asset || c.asset === asset || c.shown === asset) && (reader.owner || !reader.shown || reader.shown({ asset: c.asset, in_s: c.in_s, out_s: c.out_s }))); if (!clips.length) continue;
    const may = !q.heard || speech; const guess = may && q.answers.find((a) => a.guess)?.text;
    // The words of a question an agent wrote may quote what is said.
    out.push({ question: q.kind === 'agent' && !may ? 'An agent asked about words that are not shared.' : q.question, ...(may && q.quote ? { quote: q.quote } : {}), ...(guess ? { guess } : {}), clips: clips.map((c) => ({ asset: c.asset, in_s: c.in_s, out_s: c.out_s })), kind: q.kind, ...(q.asked_by ? { asked_by: q.asked_by } : {}) });
  }
  return out;
}
