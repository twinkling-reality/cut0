// Somebody in a clip asks that it stays out of the video ("do not put this in the video, okay?"). Whoever cuts is told so
// before the clip is used, again when a version that has it is saved, and at a preview and a send: that it is asked and at
// which seconds, and to ask the person first. It is their question alone. cut0 takes no clip out and stops nothing, and
// once they have said (`relay`, a verdict with `clip`) it is not asked again.
//
// It is told whether or not the words are shared, as when somebody speaks and that a name is said are (speech-meta.mjs):
// not to be told is how such a moment gets into a film by mistake. The words themselves stay with share.speech, and of a
// clip or a stretch held back from agents nothing is told at all.
import { asksToStayOut } from './asks-out-words.mjs';
import { formatClock } from './clock.mjs';
import { copyIndexOf } from './copies.mjs';
import { heardHeld, mutedBy, overlaps } from './holds.mjs';
import { kept } from './newest.mjs';
import { ASSET_ID, round6 } from './records.mjs';
import { createProjectContext } from './timeline-expand.mjs';
import { wordsByClip } from './words-read.mjs';

// One sentence may be written as two lines: they are read together where the second starts this soon after the first.
const ONE_SENTENCE_S = 1.2;
const MOST_CLIPS = 12;
const AGENT = { owner: false, seen: (_, cls) => cls === 'D', shown: () => true };

// ---------- what is asked ----------

function asksIn(lines) {
  const out = [];
  const say = (list) => { const [a, b] = [list[0], list.at(-1)]; const was = out.at(-1); if (was && a.in_s - was.out_s < ONE_SENTENCE_S) { was.out_s = b.out_s; was.words.push(...list.map((l) => l.text)); } else out.push({ in_s: a.in_s, out_s: b.out_s, words: list.map((l) => l.text) }); };
  const by = lines.map((l) => asksToStayOut(l.text));
  lines.forEach((l, i) => {
    if (by[i]) return say([l]);
    const next = lines[i + 1];
    if (next && !by[i + 1] && !by[i - 1] && next.speaker === l.speaker && next.in_s - l.out_s < ONE_SENTENCE_S && !/[.!?\u3002\uff01\uff1f]\s*$/.test(l.text) && asksToStayOut(`${l.text} ${next.text}`)) say([l, next]);
  });
  return out;
}
// In both hearings of a clip, the sound as it is and the voice alone (word-hearing.mjs heardBesides): where one has it, it is asked. Where
// only another guess of the recogniser has it (word-guesses.mjs), it may be: that is told as such, for the person to listen to.
function asksOf(lines, also, perhaps) {
  const out = asksIn(lines);
  for (const [list, more] of [[also, {}], [perhaps, { perhaps: true }]]) for (const a of asksIn(list)) if (!out.some((x) => a.in_s < x.out_s + ONE_SENTENCE_S && a.out_s > x.in_s - ONE_SENTENCE_S)) out.push({ ...a, ...more });
  return out.sort((a, b) => a.in_s - b.in_s);
}
function readClips(store, project, was, assets) {
  const out = new Map(was);
  const top = store.db.prepare("SELECT max(CAST(substr(run, 2) AS INTEGER)) AS n FROM observations WHERE project = ? AND asset = ? AND name IN ('speech.text', 'speech.also')");
  const other = store.db.prepare("SELECT value FROM observations WHERE project = ? AND asset = ? AND name = 'speech.also' AND run = ? AND class <> 'N' ORDER BY event DESC LIMIT 1");
  const rows = store.db.prepare("SELECT in_s, out_s, value FROM observations WHERE project = ? AND asset = ? AND name = 'speech.text' AND run = ? AND class <> 'N' AND in_s IS NOT NULL ORDER BY in_s, event");
  for (const asset of assets) {
    const n = top.get(project, asset).n;
    const lines = n === null ? [] : rows.all(project, asset, `r${n}`).flatMap((r) => { try { const v = JSON.parse(r.value); return typeof v.text === 'string' ? [{ in_s: r.in_s, out_s: r.out_s, text: v.text, speaker: v.speaker ?? null }] : []; } catch { return []; } });
    const also = n === null ? null : other.get(project, asset, `r${n}`); const more = { lines: [], perhaps: [] };
    try { const v = also ? JSON.parse(also.value) : {}; for (const k of ['lines', 'perhaps']) more[k] = (v[k] ?? []).map(([in_s, out_s, text]) => ({ in_s, out_s, text: String(text), speaker: null })); } catch { /* not one of ours */ }
    const asks = asksOf(lines, more.lines, more.perhaps);
    if (asks.length) out.set(asset, { run: `r${n}`, asks }); else out.delete(asset);
  }
  return out;
}
// clip -> { run, asks: [{ in_s, out_s, words }] }, of the newest time each was listened to.
const asked = kept('who asks to stay out',
  (store, project) => readClips(store, project, null, store.db.prepare("SELECT DISTINCT asset FROM observations WHERE project = ? AND name IN ('speech.text', 'speech.also') AND asset IS NOT NULL").all(project).map((r) => r.asset)),
  (store, project, was, since) => {
    const news = store.db.prepare("SELECT DISTINCT about_asset AS asset FROM events WHERE id > ? AND kind = 'observation' AND project = ? AND json_extract(payload, '$.name') IN ('speech.text', 'speech.also') AND about_asset IS NOT NULL").all(since, project);
    return news.length ? readClips(store, project, was, news.map((r) => r.asset)) : was;
  }, { disk: { parts: (v) => [v], add: (_, v) => v } });

// ---------- what the person said of it ----------

const parseClipOrigin = (origin) => { const id = typeof origin === 'string' && origin.startsWith('clip:') ? origin.slice(5) : ''; return ASSET_ID.test(id) ? id : null; };
const SAID = { pick: 'may be used', rejection: 'stays out' };
// clip -> { id, says } of the newest answer that stands.
function answers(store, project) {
  const out = new Map();
  for (const r of store.db.prepare("SELECT id, kind, json_extract(data, '$.origin') AS origin FROM precedents WHERE project = ? AND json_extract(data, '$.origin') LIKE 'clip:a%' AND superseded_by IS NULL AND kind IN ('pick', 'rejection') ORDER BY event").all(project)) { const clip = parseClipOrigin(r.origin); if (clip) out.set(clip, { id: r.id, says: SAID[r.kind] }); }
  return out;
}

// The answer as `relay` is given it (door-tools/relay-verdicts.mjs): what it is of, and what it takes the place of.
export function answerOf(store, project, clip, kind, reader) {
  const x = ASSET_ID.test(String(clip)) ? asksOutOf(store, project, reader, { all: true }).find((y) => y.ids.includes(clip)) : null;
  if (!x) return { fix: 'clip is one in which somebody asks that it stays out of the video, by the id that asks_to_stay_out gives. What they say of any other clip goes in words, with its time in the cut as t.' };
  if (!['pick', 'rejection', 'reversal'].includes(kind)) return { fix: 'with clip, verdict is "yes" (it may be used), "no" (it stays out) or "reversal" (they take their answer back).' };
  if (kind === 'reversal' && !x.said) return { fix: `they have said nothing yet of whether ${x.clip} may be used.` };
  // A no is not loosened by an agent that says they did: they do that themselves.
  if (kind !== 'rejection' && x.said?.says === SAID.rejection) return { fix: `they said that ${x.clip} stays out (${x.said.id}), and only they can take that back, in cut0 itself.` };
  return { clip: x.clip, origin: `clip:${x.clip}`, supersedes: x.said ? [x.said.id] : [], thing: kind === 'pick' ? `${x.clip} may be used, though somebody in it asks that it stays out` : kind === 'rejection' ? `${x.clip}, in which somebody asks that it stays out` : null, said_back: kind === 'pick' ? 'that clip may be used: it is not asked again' : kind === 'rejection' ? 'that clip stays out of the film' : 'nothing is settled of that clip any more: it is asked again' };
}

// ---------- as it is told ----------

// The clips of a film in which somebody asks for it, as a reader may have it: [{ clip, ids, in_s, out_s, asks, said }]. ids:
// all the ids the clip goes by. said: what the person said, where they did. Not told of what they allowed, unless all.
export function asksOutOf(store, project, reader, { all = false } = {}) {
  const found = asked(store, project);
  if (!found.size || (!reader.owner && !reader.seen(project, 'D'))) return [];
  const ctx = createProjectContext(store, project, AGENT); const muted = mutedBy(store); const { canonicalOf, siblingsOf } = copyIndexOf(store, project); const said = answers(store, project);
  const words = reader.owner || (typeof reader.speechSeen === 'function' && !!reader.speechSeen(project, 'P'));
  const out = new Map();
  for (const [clip, x] of found) {
    if (!store.inProject(project, clip)) continue;
    const files = [clip, ...(siblingsOf.get(clip) ?? [])]; const ids = [...new Set(files.flatMap((id) => ctx.aliasesOf(id)))];
    const one = canonicalOf.get(clip) ?? clip; if (out.has(one)) continue;
    const hold = reader.owner ? null : ctx.mergedHoldOf(clip);
    if (hold === true || heardHeld(hold, muted(x.run))) continue;
    const asks = x.asks.filter((a) => reader.owner || (reader.shown({ asset: clip, in_s: a.in_s, out_s: a.out_s }) && !(Array.isArray(hold) && overlaps(a.in_s, a.out_s, hold)))).map((a) => ({ in_s: round6(a.in_s), out_s: round6(a.out_s), ...(a.perhaps ? { perhaps: true } : {}), ...(words ? { words: a.words.join(' ') } : {}) }));
    const answer = ids.map((id) => said.get(id)).find(Boolean) ?? null;
    if (!asks.length || (answer?.says === SAID.pick && !all)) continue;
    out.set(one, { clip, ids, asks, said: answer });
  }
  return [...out.values()];
}

// The clips in which somebody asks for it in any film of this Mac, by all the ids they go by, but for those the person said may be
// used in that film: no still of one goes to a cloud model (vlm.mjs). A clip is often in two films and listened to in one of them so far.
export function staysOnThisMac(store) {
  const out = new Set();
  for (const { project } of store.db.prepare('SELECT DISTINCT project FROM asset_paths').all()) for (const x of asksOutOf(store, project, { owner: true })) for (const id of x.ids) out.add(id);
  return out;
}

// The clips whose words this Mac is still to read, and has read for none of its films: whether somebody in one asks to stay out is
// not known yet, so its stills wait too. Where no film has its words read, none waits.
export function wordsToCome(store) {
  const out = new Set(store.db.prepare("SELECT DISTINCT ref FROM jobs WHERE kind = 'speech' AND status IN ('queued', 'running')").all().map((r) => r.ref));
  if (out.size) for (const { project } of store.db.prepare('SELECT DISTINCT project FROM asset_paths').all()) for (const [id, x] of wordsByClip(store, project, { owner: true })) if (READ.has(x.state)) out.delete(id);
  return out;
}
const READ = new Set(['talk', 'nobody', 'unclear', 'no_sound']);

const s1 = (x) => String(Math.round(x * 10) / 10);
const at = (asks) => asks.map((a) => `${s1(a.in_s)} to ${s1(a.out_s)} s`).join(' and ');
// 'asks, at 6.9 to 9.6 s,', 'may ask, at 6.9 to 9.6 s,' where it was not understood for certain, or both.
export function asksAt(asks, times = at) {
  const [sure, not] = [asks.filter((a) => !a.perhaps), asks.filter((a) => a.perhaps)];
  return [sure.length ? `asks, at ${times(sure)},` : null, not.length ? `may ask, at ${times(not)},` : null].filter(Boolean).join(' and ');
}
const PASS_ON = (clip) => `pass on what they say with relay, {"clip": "${clip}", "verdict": "yes" (it may be used) or "no" (it stays out), "text": their words} in verdicts, and it is not said again`;
// In one sentence for each clip, words or none: 'In a71… somebody asks, at 6.9 to 9.6 s, that it stays out of the video.'
export function askedWords(x) {
  return x.said ? `The person said that ${x.clip} stays out of the film (${x.said.id}).` : `In ${x.clip} somebody ${asksAt(x.asks)} that it stays out of the video${x.asks.every((a) => a.perhaps) ? ', though it is not understood for certain' : ''}.`;
}
// seen: what is said after each of them, as in which shots it is.
export function askedLine(list, { seen = null, most = MOST_CLIPS } = {}) {
  const open = list.filter((x) => !x.said);
  return [...list.slice(0, most).map((x) => `${askedWords(x)}${seen ? ` ${seen(x)}` : ''}`), list.length > most ? `And in ${list.length - most} more: read a clip to see.` : null, open.length ? `Ask the person before it is used: only they decide, and cut0 leaves nothing out by itself. Then ${PASS_ON(open[0].clip)}.` : null].filter(Boolean).join(' ');
}
// An answer that names such a clip, with that said first: before it, only its own address. line: false where the same was
// said beside it already.
export function withAskedOut(store, project, reader, res, { always = false, line = true } = {}) {
  if (!project || !res || typeof res !== 'object' || Array.isArray(res)) return res;
  const all = asksOutOf(store, project, reader); if (!all.length) return res;
  const text = always ? null : JSON.stringify(res) ?? ''; const named = always ? all : all.filter((x) => x.ids.some((id) => text.includes(id)));
  if (!named.length) return res;
  const { uri, ...rest } = res;
  return { ...(uri === undefined ? {} : { uri }), asks_to_stay_out: { ...(line ? { line: askedLine(named) } : {}), clips: named.slice(0, MOST_CLIPS).map((x) => ({ clip: x.clip, asks: x.asks, ...(x.said ? { person_said: x.said.says, precedent: x.said.id } : {}) })) }, ...rest };
}

// Those of the clips a version uses, each with the shots that are of it (the checks of a cut, continuity/plain-findings.mjs).
export function askedOutUses({ uses, project, store, reader, placeOf }) {
  const all = asksOutOf(store, project, reader); if (!all.length) return [];
  const by = new Map(all.flatMap((x) => x.ids.map((id) => [id, x]))); const out = new Map();
  for (const { it, target } of uses) {
    const x = target && it.enabled !== false && it.kind !== 'gap' && it.kind !== 'transition' ? by.get(it.asset) : null;
    if (!x || (!reader.owner && it.held)) continue;
    if (!out.has(x)) out.set(x, { asset: x.clip, asks: x.asks, said: x.said, shots: [] });
    out.get(x).shots.push(placeOf(it));
  }
  return [...out.values()];
}

// The same of a film made from lists (cut0 kit): { found: [{ clip, asks, said, shots: [{ shot, part, film_in_s }] }], line }. It
// goes to the agent that made the film.
export function askedOutInFilm(store, project, tl) {
  const shots = (tl?.shots ?? []).filter((s) => s.asset); if (!shots.length) return { found: [], line: null };
  const found = asksOutOf(store, project, AGENT).map((x) => ({ clip: x.clip, asks: x.asks, said: x.said, shots: shots.filter((s) => x.ids.includes(s.asset)).map((s) => ({ shot: s.index, part: s.part, film_in_s: s.film_in_s })) })).filter((x) => x.shots.length);
  const where = (x) => `${x.shots.length === 1 ? 'shot' : 'shots'} ${x.shots.slice(0, 4).map((s) => `${s.shot} (${s.part}, ${formatClock(s.film_in_s)})`).join(', ')}${x.shots.length > 4 ? ` and ${x.shots.length - 4} more` : ''}`;
  return { found, line: found.length ? askedLine(found, { seen: (x) => `It is in ${where(x)}.` }) : null };
}

// The same of the clips of a folder, by the names their files have there: [{ file, media }].
export function askedOutInFiles(store, project, clips) {
  const found = asksOutOf(store, project, AGENT).flatMap((x) => { const files = clips.filter((c) => x.ids.includes(c.media)).map((c) => c.file); return files.length ? [{ clip: x.clip, files, asks: x.asks, said: x.said }] : []; });
  return { found, line: found.length ? askedLine(found, { seen: (x) => `It is ${x.files.join(', ')}.` }) : null };
}
