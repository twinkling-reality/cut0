// Batch owner chat verdict relay helper extracted from src/door-tools.mjs.
import { Refusal, checkProjectId, isStr, unknownFields } from '../refusal.mjs';
import { besidePlace, placeNote } from '../film-notes.mjs';
import { leaningsOf } from '../leaning.mjs';
import { ofCut, parseNoteOrigin } from '../note-origin.mjs';
import { keptOver, keptShots } from '../kept-in-film.mjs';
import { pullsOf } from '../pulls.mjs';
import { readSentFilmTimeline, readSentLedger } from '../sent-films.mjs';
import { seesIn } from '../seen-there.mjs';
import { stretchesOf } from '../stretches.mjs';
import { answerOf } from '../asks-out.mjs';
import { answerTo, unsureIn } from '../moments-said.mjs';
import { askLine, outgrown, plainYes, suggestionsIn, takenBySaying } from '../learned.mjs';
import { OWNER_READER } from '../continuity/context.mjs';
import { clipsOfFilm, theirWords } from '../their-words.mjs';
import { keptPlace } from '../loved.mjs';
import { hears as hearsFilm } from '../own-film.mjs';
import { cutsOf } from '../places.mjs';
import { MARK, wording } from '../whose-words.mjs';
import { answerNote, askFor, calledPlace, farChecked, filmMeant, keepPlace, placeFirst, placeMeant, placeThere, praises, whereItStands, worthWriting } from '../place-said.mjs';

const KIND_MAP = Object.freeze({
  yes: 'pick',
  pick: 'pick',
  lock: 'pick',
  no: 'rejection',
  reject: 'rejection',
  rejection: 'rejection',
  rule: 'rule',
  correction: 'correction',
  reversal: 'reversal',
  note: 'note',
  unsure: 'note', // of a single moment (moments-said.mjs)
});

// "Don't touch it": the stretch stays as it is, whole (stretches.mjs). "Keep it": its shots, anywhere (kept-in-film.mjs).
// An agent says which with its verdict; a yes whose words plainly say the first is taken as that. Not where they go on to
// name something that may change.
const THIS = '(?:it|this|that|them|these|those|anything|a thing|a frame|any of (?:it|this|that|them))';
const LEAVE_IT = new RegExp(`\\b(?:(?:don'?t|do not|never) (?:ever )?(?:touch|change|move|alter|edit)(?: ${THIS})?(?=\\s*(?:$|[.,;:!?)\\u2026-]|again\\b|any ?more\\b|please\\b|now\\b|at all\\b))|(?:leave|keep) ${THIS} (?:(?:exactly|just|all) )?(?:(?:as|like|how|the way) (?:is|it is|it'?s|they are|they'?re|that|this)\\b|alone\\b)|hands off\\b)`, 'i');
const SAVE_FOR = /\b(?:but|except|only|apart from|other than|besides)\b/i;
const saysLeaveIt = (text) => { const s = String(text ?? '').replace(/[\u2018\u2019\u02bc]/g, "'"); return LEAVE_IT.test(s) && !SAVE_FOR.test(s); };

// "Yes, that one": which one stood in the chat, and is in none of what is passed on.
const WHICH = 'one approved approve pick picked take go it version cut file first second third last latest newest new other';
const namesNothing = (text) => !isStr(text) || plainYes(`yes ${text}`, WHICH);

// A time somebody reads off a clock is good to a second or two: where nothing is kept at it, what is kept right beside it is meant.
const EDGE_S = 2;
// "The music is too loud there" is of the sound alone: the pictures they said not to touch stay as they are.
const ofSoundAlone = (text) => { const all = leaningsOf(text); return all.length > 0 && all.every((x) => x.axis === 'loud'); };

const outOf = (at) => ({ film: at.film, clock: at.clock, part: at.part, shot: at.shot, row: at.row, ...(at.sees?.length ? { sees: at.sees } : {}), ...(at.shots ? { shots: at.shots.map((x) => ({ part: x.part, shot: x.shot, row: x.row })) } : {}), ...(at.or ? { or: at.or } : {}), can_keep: Boolean(at.range) });

// A note with a time (t) is placed on its shot, and said back so that the person can put it right. What they said
// counts at once: a yes keeps the shot, a lock the stretch as it is, a reversal lets it go.
const pressed = (c) => !c.said?.includes(c.id);
const thingAt = (at) => `${at.name} at ${at.clock} in ${at.film}`;
const orElse = (at) => (at.or ? ` (or ${[at.or.name, ...at.or.sees ?? []].join(', ')}: a cut falls in that second)` : '');
function saidBack(at, kind, held, { lock = null, let_go = null, sound = null, settled = false } = {}) {
  const name = at.edge ? `at the edge of ${at.edge}` : at.name;
  const then = sound ? `, the sound of it may be another from ${sound}, and all else they said not to touch stays: its pictures, and the rest of its sound`
    : lock ? (lock.cannot ? `, noted, but cut0 cannot watch over it: ${lock.cannot}` : ', not to be touched: it stays whole, as it is there')
    : kind === 'pick' ? (at.range ? ', kept' : `, noted, but cut0 cannot watch over that shot: ${at.why}`)
    : let_go?.length ? `, may be changed again${let_go.some((p) => parseNoteOrigin(p.origin)?.until !== undefined) ? ', with the rest of the stretch they said not to touch' : ''}${held.some(pressed) ? ', and still kept: they pressed Keep in cut0' : ''}`
    : kind === 'reversal' && settled && !held.length ? ', and nothing is settled of it any more'
    : kind === 'reversal' ? `, not kept any more${held.some((c) => c.of > 1) ? ', with the rest of the stretch they kept it in' : ''}`
      : held.length ? ', noted, and still kept' : ', noted';
  return `${at.clock}: ${name}${at.sees?.length ? ` (${at.sees.join(', ')})` : ''}${orElse(at)}${then}`;
}

// What a verdict says of a place by its id, or of a place of another film by that film's name (place-said.mjs): { v, p, kept, answer, film,
// there }, v: the verdict as the rest of this reads it. answer: it says how far a place goes, and nothing else.
function ofPlace(store, project, v, i, { reader, cuts }) {
  const f = (k) => `verdicts[${i}].${k}`;
  const given = (k) => v[k] !== undefined && v[k] !== null;
  if (given('for') && !given('place') && !given('t')) throw new Refusal({ field: f('for'), fix: 'for goes with a place they like: give place, its id, or t, its time in the cut.' });
  if (!given('place') && !given('film')) return { v };
  const also = [...(given('place') ? ['film', 't', 'version'] : []), 'clip', 'origin'].find(given);
  if (also) throw new Refusal({ field: f(also), fix: `leave ${also} out where ${given('place') ? 'place' : 'film'} is given.` });
  const { place, film, for: far, ...rest } = v;
  if (given('place')) {
    const of = isStr(place) ? placeMeant(store, project, place, { reader, cuts }) : null;
    if (!of) throw new Refusal({ field: f('place'), fix: `${JSON.stringify(place)} is no place of ${project} that they liked or turned down, and nothing they keep for all their films.` });
    if (far !== undefined && of.kept) throw new Refusal({ field: f('for'), fix: `${of.kept.id} is kept for all their films already. They take it back themselves, under Taste.` });
    if (far !== undefined && !(KIND_MAP[String(v.verdict ?? '').toLowerCase()] === 'pick' && praises(v.text))) return { v: rest, ...of, answer: far };
    return { v: { ...rest, ...whereItStands(store, of), ...(far === undefined ? {} : { for: far }) }, ...of };
  }
  if (far !== undefined) throw new Refusal({ field: f('for'), fix: 'leave for out: what they like in another film and name here goes along into all of them.' });
  const other = isStr(film) ? filmMeant(store, film, { but: project }) : null;
  if (!other) throw new Refusal({ field: f('film'), fix: `cut0 has no other film called ${JSON.stringify(film)} with a cut or with words of theirs in it. Ask them for its title as it stands under Films.` });
  if (!other.alone) throw new Refusal({ field: f('film'), fix: `more than one film fits ${JSON.stringify(film)}: ask them for its whole title.` });
  const { t, version, ...words } = rest;
  const at = t === undefined || t === null ? null : placeNote(store, other.film.id, { film: version ?? null, t, field: f('t') });
  const there = placeThere(store, other, { text: v.text, topics: Array.isArray(v.topics) ? v.topics : [], name: film, version: version ?? null, at });
  if (!there && KIND_MAP[String(v.verdict ?? '').toLowerCase()] === 'pick') throw new Refusal({ field: f('film'), fix: 'these words do not say which place of that film they mean. Ask them, and give it as t, by the clock of that film, or in topics: "opening", "transition" or "ending".' });
  return { v: { ...words, origin: `film:${other.film.id}${there?.id ? `:${there.id}` : ''}` }, film: other.film.id, there };
}

// A place of another film that nobody took apart yet, for a chat that hears that film too: how it is written down there, on these words.
const unwritten = (store, film, kept, word) => (hearsFilm(film) && !keptPlace(store, kept)?.loved.principle
  ? ` Nothing says yet what makes it work. Look at it and write it down once, where it is: propose {"project": "${film}", "references": [{"level": "work", "reason": "<what makes it work, in one sentence>", "ai_made", "place": {"name", "cut" or "file", "from", "to", "said": ["${word}"], "steps"}}]}.` : '');

// All of them or none: were the ones before a refused one kept, they would be there twice when all are sent again.
export const relayBatchVerdicts = (of) => of.store.atomic(() => relayAll(of));
function relayAll({ store, voice, project, verdicts: given, defaultVersion = null, checkShape, hears = {} }) {
  let verdicts = given;
  if (!Array.isArray(verdicts) || verdicts.length < 1 || verdicts.length > 50) {
    throw new Refusal({ field: 'verdicts', fix: 'verdicts is a list of 1 to 50 owner chat verdicts.' });
  }
  checkProjectId(project, 'project');
  store.needProject(project);
  // Whose wording it is, is never guessed: taken for theirs, a sentence an agent wrote would be told to every chat as what they said.
  const unmarked = verdicts.flatMap((v, i) => (v && typeof v === 'object' && isStr(v.text) && (v.words_kind === undefined || v.words_kind === null) ? [{ field: `verdicts[${i}].words_kind`, fix: `say whose words these are: ${MARK}.` }] : []));
  if (unmarked.length) throw new Refusal(unmarked);
  // What they said is taken as they said it; the rest is the agent's, who names no file.
  verdicts = verdicts.map((v, i) => (v && typeof v === 'object' && isStr(v.text) ? { ...v, text: theirWords(v.text, `verdicts[${i}].text`, clipsOfFilm(store, project)) } : v));
  checkShape(verdicts.map((v) => (v && typeof v === 'object' && isStr(v.text) ? { ...v, text: undefined } : v)), 'verdicts');
  const cuts = cutsOf(store, project);
  const meant = verdicts.map((v, i) => (v && typeof v === 'object' && !Array.isArray(v) ? ofPlace(store, project, v, i, { reader: hears.reader ?? OWNER_READER, cuts }) : { v }));
  verdicts = meant.map((m) => m.v);
  // What they say of a moment of a clip, by its seconds (moments-said.mjs), or of a clip in which somebody asks that it stays out of
  // the video (asks-out.mjs).
  const clips = verdicts.map((v, i) => {
    if (!v || typeof v !== 'object') return null;
    const given = (k) => v[k] !== undefined && v[k] !== null;
    const moment = ['in', 'out'].find(given);
    const unsure = String(v.verdict ?? '').toLowerCase() === 'unsure';
    if (v.clip === undefined) {
      if (moment) throw new Refusal({ field: `verdicts[${i}].${moment}`, fix: 'in and out go with clip, the clip they are seconds of. A time in a cut they were sent is t.' });
      if (unsure && !given('t')) throw new Refusal({ field: `verdicts[${i}].verdict`, fix: 'unsure is what they say of a single moment: give t, its time in a cut they were sent, or the clip you showed them with in and out. Of anything else, pass their words on as a note.' });
      return null;
    }
    const also = ['t', 'origin'].find(given);
    if (also) throw new Refusal({ field: `verdicts[${i}].${also}`, fix: `leave ${also} out where clip is given: the answer is of ${moment ? 'those seconds of the clip' : 'the whole clip'}.` });
    const kind = KIND_MAP[String(v.verdict ?? '').toLowerCase()];
    const x = moment || unsure ? answerTo(store, project, v, kind) : answerOf(store, project, v.clip, kind, hears.reader ?? OWNER_READER);
    if (x.fix) throw new Refusal({ field: `verdicts[${i}].${x.field ?? 'clip'}`, fix: x.fix });
    return x;
  });
  // Every time is placed before anything is written: one that points past the end refuses them all.
  const places = verdicts.map((v, i) => (v && typeof v === 'object' && v.t !== undefined && v.t !== null
    ? placeNote(store, project, { film: v.version ?? defaultVersion ?? null, t: v.t, field: `verdicts[${i}].t` }) : null));
  // What is seen at each (seen-there.mjs), so that whoever passes it on can hold it against what they said.
  const looks = new Map(); const seesAt = (film, shots) => { if (!looks.has(film)) looks.set(film, seesIn(store, project, readSentFilmTimeline(store, project, { name: film }), { reader: hears.reader ?? OWNER_READER })); const sees = looks.get(film)(shots); return sees.length ? { sees } : {}; };
  for (const at of places) if (at?.shot) { Object.assign(at, seesAt(at.film, (at.shots ?? [at]).map((x) => x.shot))); if (at.or) Object.assign(at.or, seesAt(at.film, [at.or.shot])); }
  // Not being sure about a time of a cut is of the clip as it plays there, so that they are asked again wherever a later cut has it
  // (moments-said.mjs). Of a stretch over several shots, and of a place that plays no clip, their words are a note.
  const wordOf = (i) => String(verdicts[i]?.verdict ?? '').toLowerCase();
  places.forEach((at, i) => {
    const range = at?.shots?.length > 1 ? null : at?.range;
    if (!range || wordOf(i) !== 'unsure' || store.getAsset(range.asset)?.type === 'image') return;
    const x = answerTo(store, project, { verdict: 'unsure', clip: range.asset, in: range.in_s, out: range.out_s }, 'note', { called: `${thingAt(at)}${orElse(at)}` });
    if (x.fix) throw new Refusal({ field: `verdicts[${i}].t`, fix: x.fix });
    clips[i] = x;
  });
  // And what they were not sure about there, which a yes, a no or a reversal at its place settles.
  const open = places.map((at, i) => (at && ['pick', 'rejection', 'reversal'].includes(KIND_MAP[wordOf(i)]) ? [...new Set((at.shots ?? [at]).flatMap((x) => (x.range ? unsureIn(store, project, x.range) : [])))] : []));
  // The kept shots a note is about. Letting go takes back what was said in the chat, never what they pressed.
  const all = places.some((at) => at?.range || at?.shots) ? keptShots(store, project) : [];
  const held = places.map((at) => [...new Set((at?.shots ?? [at]).flatMap((x) => (x?.range ? keptOver(store, project, x.range, { all }) : [])))]);
  const locks = verdicts.map((v, i) => {
    const word = String(v?.verdict ?? '').toLowerCase();
    if (word === 'lock' && !places[i]) throw new Refusal({ field: `verdicts[${i}].t`, fix: 'a lock takes t, the stretch they mean, by the clock of the cut: "0:20 to 0:27". For a whole part, from its start to its end.' });
    return places[i] && (word === 'lock' || (KIND_MAP[word] === 'pick' && saysLeaveIt(v.text))) ? { cannot: stretchesOf(store).cannot(project, places[i].origin) } : null;
  });
  // What they said not to touch, and now let go of.
  const free = verdicts.map((v, i) => (places[i] && String(v?.verdict ?? '').toLowerCase() === 'reversal' ? stretchesOf(store).over(project, places[i].origin) : []));
  const all_kept = () => (all.length ? all : keptShots(store, project));
  verdicts.forEach((v, i) => {
    const at = places[i];
    if (String(v?.verdict ?? '').toLowerCase() !== 'reversal' || !at || free[i].length || held[i].length || open[i].length) return;
    const near = besidePlace(store, project, at, EDGE_S).map((x) => ({ x, free: stretchesOf(store).over(project, x.origin), held: x.range ? keptOver(store, project, x.range, { all: all_kept() }) : [] })).filter((n) => n.free.length || n.held.length);
    const which = (n) => (n.free.length ? stretchesOf(store).clockIn(project, n.free[0].id, at.film) ?? n.x.name : n.x.name);
    const other = near.find((n) => which(n) !== which(near[0]) && n.x.by_s - near[0].x.by_s <= 1.001);
    if (other) throw new Refusal({ field: `verdicts[${i}].t`, fix: `${at.clock} is between two things they said to leave, ${[near[0], other].sort((a, b) => a.x.t_s - b.x.t_s).map(which).join(' and ')}. Ask which they mean, and give a time in that one.` });
    if (!near.length) return;
    [places[i], free[i], held[i]] = [{ ...near[0].x, edge: near[0].free.length ? `${which(near[0])}, which they said not to touch` : `${which(near[0])}, which they keep` }, near[0].free, near[0].held];
  });
  // What of it they let go of: all, or its sound at that place alone. In words of the sound alone it is the second.
  const sounds = verdicts.map((v, i) => {
    const field = `verdicts[${i}].lets_go`;
    if (!v || typeof v !== 'object') return false;
    if (v.lets_go !== undefined && v.lets_go !== null) {
      if (!['sound', 'all'].includes(v.lets_go)) throw new Refusal({ field, fix: 'lets_go is "sound", what is heard at that place while the pictures stay as they are, or "all".' });
      if (String(v.verdict).toLowerCase() !== 'reversal' || !places[i]) throw new Refusal({ field, fix: 'lets_go goes with a reversal at a time t.' });
    }
    if (String(v.verdict).toLowerCase() !== 'reversal' || !places[i] || v.lets_go === 'all' || !(v.lets_go === 'sound' || (isStr(v.text) && ofSoundAlone(v.text)))) return false;
    if (!free[i].length && held[i].length) throw new Refusal({ field, fix: `they keep the pictures of ${places[i].name}, and its sound may be another as it is: relay these words as a note. Where they let the shot go, say "lets_go": "all".` });
    return free[i].length > 0;
  });
  const lets = verdicts.map((v, i) => {
    if (!v || typeof v !== 'object' || String(v.verdict).toLowerCase() !== 'reversal' || !places[i] || sounds[i]) return null;
    const theirs = held[i].some(pressed);
    if (free[i].length || open[i].length || (held[i].length && !theirs)) return [...new Set([...free[i].map((p) => p.id), ...held[i].flatMap((c) => c.said ?? []), ...open[i]])];
    throw new Refusal({ field: `verdicts[${i}].t`, fix: theirs ? `they kept ${places[i].name} in cut0 itself, so only they can stop keeping it, there, on the Film page.` : `nothing is kept at ${places[i].clock} in ${places[i].film}, or within ${EDGE_S} s of it. Ask which moment they mean.` });
  });
  // Said already: the same words, with the same answer, at the same time.
  const said = store.db.prepare("SELECT id, kind, json_extract(data, '$.words_kind') AS words FROM precedents WHERE project = ? AND author IN ('relayed', 'owner') AND kind = ? AND json_extract(data, '$.origin') = ? AND json_extract(data, '$.text') = ? AND coalesce(json_extract(data, '$.as_is'), 0) = ? AND superseded_by IS NULL ORDER BY event DESC LIMIT 1");
  const asTheirs = store.db.prepare("SELECT id, coalesce(said_at, time) AS at FROM (SELECT id, event, time, json_extract(data, '$.said_at') AS said_at, data FROM precedents WHERE project = ? AND author = 'relayed' AND kind = ? AND scope = 'item' AND superseded_by IS NULL) WHERE json_extract(data, '$.text') = ? AND json_extract(data, '$.relayed_by') = ? AND coalesce(json_extract(data, '$.words_kind'), 'verbatim') = 'verbatim' AND coalesce(json_extract(data, '$.origin'), '') = ? AND coalesce(json_extract(data, '$.as_is'), 0) = ? ORDER BY event DESC");
  // Of a cut as a whole, where they name no time.
  const { films } = readSentLedger(store, project);
  const sent = new Set(films.map((f) => f.name));
  const newest = films.find((f) => f.current)?.name ?? null;
  const items = [];
  let recorded = 0;
  let duplicates = 0;
  for (let i = 0; i < verdicts.length; i++) {
    const v = verdicts[i];
    if (!v || typeof v !== 'object' || Array.isArray(v)) {
      throw new Refusal({ field: `verdicts[${i}]`, fix: 'each verdict is {"text", "verdict": "yes" | "lock" | "no" | "unsure" | "note" | "rule" | "correction" | "reversal", "t"?, "place"?, "film"?, "for"?, "clip"?, "in"?, "out"?, "version"?, "scope"?, "part"?, "scene"?, "kind_of"?, "topics"?, "words_kind"?: "verbatim" or, where the words are yours, "paraphrase"}.' });
    }
    const vBad = unknownFields(v, [
      'text', 'verdict', 'version', 'scene', 'part', 'scope', 'kind_of', 'topics',
      'context', 'said_at', 'chat_time', 'words_kind', 'class', 'supersedes', 'origin', 'source', 't', 'clip', 'in', 'out', 'lets_go', 'suggestion', 'for',
    ], { prefix: `verdicts[${i}]`, what: 'verdict' });
    if (vBad.length) throw new Refusal(vBad);
    // Whether a place they like is for all their films: their answer, and nothing else.
    if (meant[i].answer) {
      const { p } = meant[i];
      const far = farChecked(store, project, { ...v, for: meant[i].answer }, p, { field: `verdicts[${i}]`, answer: true, hears });
      const r = store.addPrecedent(voice, project, answerNote(v, p, far));
      const kept = far === 'all' ? keepPlace(store, voice, project, p.id, { cuts }) : null;
      if (r.duplicate) duplicates++; else recorded++;
      items.push({ id: r.id, kind: 'note', scope: 'item', place: p.id, for: meant[i].answer, duplicate: r.duplicate, ...(kept ? { kept: kept.id } : {}), line: far === 'all' ? `${placeFirst({ p })} goes along into all their films as ${kept.id}: chats of other films are told what makes it work, and not where it is from. They take it back under Taste.` : `${placeFirst({ p })} stays with this film, and they are not asked again.` });
      continue;
    }
    const kind = sounds[i] ? 'note' : KIND_MAP[String(v.verdict || 'note').toLowerCase()];
    if (!kind) {
      throw new Refusal({ field: `verdicts[${i}].verdict`, fix: 'verdict is one of yes, lock, no, unsure, note, rule, correction, reversal.' });
    }
    // Their yes or no to what cut0 suggested as a rule (learned.mjs).
    // A bare "yes" says nothing by itself: as a rule it would be told to every agent, and the question asked again.
    if (kind === 'rule' && v.suggestion === undefined && plainYes(v.text)) throw new Refusal({ field: `verdicts[${i}].suggestion`, fix: 'a yes is no rule by itself: give the id of the suggestion they said yes to, or as the text the rule in their words.' });
    if (v.suggestion !== undefined) {
      const also = Object.keys(v).find((k) => !['suggestion', 'text', 'verdict', 'words_kind', 'said_at', 'chat_time'].includes(k));
      if (also) throw new Refusal({ field: `verdicts[${i}].${also}`, fix: `leave ${also} out: a yes to a suggestion holds as it was asked, for this film.` });
      if (!['rule', 'pick', 'rejection'].includes(kind)) throw new Refusal({ field: `verdicts[${i}].verdict`, fix: 'to a suggestion the verdict is "rule", where they say yes, or "no".' });
      const x = takenBySaying(store, project, { id: v.suggestion, text: v.text, no: kind === 'rejection', words_kind: v.words_kind, said_at: v.said_at ?? v.chat_time ?? null }, { reader: hears.reader ?? OWNER_READER, mayHear: hears.typed === true, field: `verdicts[${i}].suggestion`, plain: hears.plain });
      const r = store.addPrecedent({ ...voice, of_suggestion: true }, project, x.precedent);
      recorded++;
      items.push({ id: r.id, kind: x.precedent.kind, scope: x.precedent.scope, suggestion: v.suggestion, taken: x.taken, text: x.taken ? x.precedent.question : undefined, line: x.line });
      continue;
    }
    // The id of what these words take the place of, or a list of such. Left out without a word, the one before would stand.
    const instead = isStr(v.supersedes) ? [v.supersedes] : v.supersedes ?? [];
    if (!Array.isArray(instead) || !instead.every(isStr)) throw new Refusal({ field: `verdicts[${i}].supersedes`, fix: 'supersedes is a list of the ids these words take the place of, such as ["t12"].' });
    if (kind === 'pick' && !places[i] && !clips[i] && !['origin', 'context', 'scene', 'part', 'source', 'supersedes'].some((k) => v[k]) && v.scope !== 'work' && !(v.version ?? defaultVersion) && namesNothing(v.text)) {
      const newest = hears.newestPieces?.(project) ?? [];
      throw new Refusal({ field: `verdicts[${i}].version`, fix: `this yes does not say to what. Where this chat does not know it, ask the person which piece they mean, then give it as version, or as t its time in a cut they were sent.${newest.length ? ` The newest here: ${newest.join(', ')}.` : ''}` });
    }
    const far = v.for === undefined ? null : kind === 'pick' && (places[i] || meant[i].p) ? farChecked(store, project, v, { liked: true, said: [] }, { field: `verdicts[${i}]`, answer: false, hears }) : (() => { throw new Refusal({ field: `verdicts[${i}].for`, fix: 'for goes with a yes: what they like at that place.' }); })();
    const wordsKind = v.words_kind;
    // Passed on as theirs before, and now as what this chat made of it: it is put right, and no second time the same.
    const own = wordsKind !== 'paraphrase';
    const at = places[i];
    const ver = at?.film ?? v.version ?? defaultVersion ?? null;
    const of = clips[i];
    const there = meant[i].there ?? null;
    const thing = at ? thingAt(at) : of?.thing ?? (meant[i].p || meant[i].kept ? calledPlace(meant[i]) : there ? `${calledPlace({ p: there })}, of another film of theirs` : null);
    if (at) {
      if (v.origin) throw new Refusal({ field: `verdicts[${i}].origin`, fix: 'leave origin out where t is given: cut0 writes it.' });
      // What is kept now is let go, however often they said so before.
      const before = isStr(v.text) && !of && !lets[i] && !sounds[i] ? said.get(project, kind, at.origin, v.text, locks[i] ? 1 : 0) : null;
      if (before && (own || before.words === 'paraphrase')) {
        duplicates++;
        items.push({ id: before.id, kind: before.kind, scope: 'item', class: v.class ?? 'D', duplicate: true, at: outOf(at), said_back: saidBack(at, before.kind, held[i], { lock: locks[i] }) });
        continue;
      }
    }
    const again = of && isStr(v.text) && kind !== 'reversal' ? said.get(project, kind, of.origin, v.text, 0) : null;
    // Said again after they had changed their mind, it is a new word.
    if (again && (own || again.words === 'paraphrase') && (!of.holds || of.holds.includes(again.id))) { duplicates++; items.push({ id: again.id, kind: again.kind, scope: 'item', class: v.class ?? 'D', duplicate: true, clip: of.clip, ...(at ? { at: outOf(at) } : {}), said_back: of.said_back }); continue; }
    // The same words, passed on as a note of that place before they could be this.
    const noted = at && of && isStr(v.text) ? said.get(project, 'note', at.origin, v.text, 0) : null;
    const ends = [...new Set([...of?.supersedes ?? [], ...lets[i] ?? instead, ...(sounds[i] ? [] : open[i]), ...(noted && store.getPrecedent(noted.id).voice === 'relayed' ? [noted.id] : [])])];
    // Said of a cut as a whole, it is about what they say, and not a choice of that cut.
    const what = thing || (sent.has(ver) && isStr(v.text) ? v.text : ver);
    const scene = v.scene ?? v.part ?? (v.scope === 'work' ? 'film' : undefined);
    let scope = 'item';
    if (kind === 'rule') scope = 'rule';
    else if (v.scope === 'kind' && v.kind_of && wordsKind === 'verbatim') scope = 'kind';
    else if (v.scope === 'rule' && kind !== 'rejection' && wordsKind === 'verbatim') scope = 'rule';
    // Never widen a no automatically: scope stays 'item' unless kind_of + verbatim were explicitly given.
    const prec = {
      kind,
      ...(scene ? { scene } : {}),
      ...(Array.isArray(v.topics) ? { topics: v.topics } : {}),
      scope,
      ...(scope === 'kind' && v.kind_of ? { kind_of: v.kind_of } : {}),
      ...(kind === 'pick' ? { pick: String(what || v.context || v.text || 'approved').slice(0, 280) } : {}),
      ...(kind === 'rejection' ? { rejected: [{ option: String(what || v.kind_of || 'named item').slice(0, 280), reason: String(v.text || '').slice(0, 1500) }] } : {}),
      text: v.text,
      words_kind: wordsKind,
      ...(ends.length ? { supersedes: ends } : {}),
      ...(Array.isArray(v.source) && v.source.length ? { source: v.source } : {}),
      ...(at || of ? { origin: (of ?? at).origin } : v.origin ? { origin: v.origin } : sent.has(ver) ? { origin: ofCut(ver) } : {}),
      ...(locks[i] ? { as_is: true } : {}),
      ...(sounds[i] ? { frees: 'sound' } : {}),
      ...(far ? { for_films: far } : {}),
      ...(v.said_at ? { said_at: v.said_at } : v.chat_time ? { chat_time: v.chat_time } : {}),
      ...(v.context || ver || thing ? { context: [thing ? `About ${thing}` : ver ? `About ${ver}` : null, v.context || null].filter(Boolean).join(': ') } : {}),
      ...(v.class ? { class: v.class } : {}),
    };
    const wrong = own || !isStr(v.text) ? [] : asTheirs.all(project, kind, v.text.trim(), voice.relayed_by, prec.origin ?? '', locks[i] ? 1 : 0);
    if (wrong.length) { prec.supersedes = [...new Set([...prec.supersedes ?? [], ...wrong.map((x) => x.id)])]; if (!prec.said_at && !prec.chat_time) prec.said_at = wrong.at(-1).at; }
    const r = store.addPrecedent({ ...voice, newest_cut: newest }, project, prec);
    if (r.duplicate) duplicates++;
    else recorded++;
    // What they like in another film and name here, and what they say is for all of them, goes along into every film.
    const kept = there && kind === 'pick' ? keepPlace(store, voice, meant[i].film, there, { more: [{ id: r.id, text: v.text, ...wording(v), ...(v.class && v.class !== 'D' ? { private: true } : {}) }] })
      : far === 'all' ? keepPlace(store, voice, project, placeMeant(store, project, r.id, { cuts }).p.id, { cuts }) : null;
    items.push({ id: r.id, kind, scope, class: v.class ?? 'D', duplicate: r.duplicate, ...(kept ? { kept: kept.id, line: there ? `They mean ${calledPlace({ p: there })}: cut0://reference/${kept.id} has what makes it work and how it was made, as far as anybody wrote it down. Show it to them, so that it is the one they mean.${unwritten(store, meant[i].film, kept.id, r.id)}` : `It goes along into all their films as ${kept.id}. They take it back under Taste.` } : {}), ...(of ? { clip: of.clip, said_back: of.said_back } : {}), ...(at ? { at: outOf(at), said_back: of?.said_back ?? saidBack(at, kind, held[i], { lock: locks[i], let_go: free[i], settled: open[i].length > 0, sound: sounds[i] ? stretchesOf(store).clockIn(project, free[i][0].id, at.film, { origin: at.origin }) : null }) } : {}), ...(sounds[i] ? { frees: 'sound' } : {}) });
  }
  // What of this goes against what they said before: for the agent alone.
  const pulls = items.flatMap((x, i) => {
    const all = x.duplicate ? [] : pullsOf(store).against(project, x.id, hears);
    if (all.length) x.goes_against = all.map(({ line, ...of }) => of);
    return all.map((p) => `${places[i] ? `${places[i].clock}: ` : ''}${p.line}`);
  });
  // What they now said often enough to be asked about, and a rule they went against again: only what these words are part of.
  const mine = new Set(items.filter((x) => !x.duplicate && !x.suggestion).map((x) => x.id));
  const how = { plain: hears.plain, quoted: hears.quoted };
  const learnt = (what, f) => { try { return f(); } catch (e) { if (hears.log) hears.log(`${what}: ${e.message}`); return []; } };
  const said_now = items.flatMap((x, i) => (mine.has(x.id) && verdicts[i].text && x.for === undefined ? [{ id: x.id, text: verdicts[i].text, ...wording(verdicts[i]), kind: x.kind, at: Boolean(places[i] || clips[i] || verdicts[i].origin) }] : []));
  // One question at a time, and what they like comes first.
  const howFar = said_now.length ? learnt('Whether what they like is for all their films', () => [askFor(store, project, said_now.filter((x) => ['pick', 'note'].includes(x.kind) && x.at), { reader: hears.reader ?? OWNER_READER, cuts, ...how })].filter(Boolean))[0] : null;
  const ask = mine.size && !howFar ? learnt('What they ask for again and again', () => suggestionsIn(store, project, hears.reader ?? OWNER_READER, { ...how, newly: mine }))[0] : null;
  const toWrite = said_now.length ? learnt('What they like and nobody took apart', () => [worthWriting(store, project, said_now, { reader: hears.reader ?? OWNER_READER, cuts })].filter(Boolean))[0] : null;
  for (const x of mine.size ? learnt('What they did against a rule since', () => outgrown(store, project, hears.reader ?? OWNER_READER, { ...how, who: 'they' })) : []) if (x.on.some((o) => mine.has(o.id))) pulls.push(`Their rule ${x.rule}, ${(how.quoted ?? ((s) => `"${s}"`))(x.text)}. ${x.line} Ask them whether it still holds.`);
  const back = items.filter((x) => x.said_back);
  // A no to a cut, and not the first in a row: the chat hears now what comes next, as it makes the next one before a new chat would read it.
  const noes = items.some((x) => x.kind === 'rejection' && !x.duplicate && !x.at && !x.clip && !x.suggestion) ? hears.afterNoes?.(project) ?? null : null;
  // Where a cut falls in the second they named, another shot may be the one they mean.
  const either = items.find((x, i) => x.said_back && x.at?.or && x.at.film === newest && !locks[i]);
  return {
    count: items.length,
    recorded,
    duplicates,
    items,
    ...(back.length ? { say_back: back.map((x) => x.said_back) } : {}),
    ...(pulls.length ? { against: pulls } : {}),
    ...(howFar ? { ask: howFar.line } : ask ? { ask: askLine(ask, how) } : {}),
    line: `${items.filter((x) => x.line).map((x) => `${x.line} `).join('')}Relayed ${recorded} owner verdict${recorded === 1 ? '' : 's'}${duplicates ? ` (${duplicates} already recorded)` : ''} for ${project}.${back.some((x) => x.at) ? ' Tell the person now what is kept and what is noted, by the time and by what is seen there: say_back is for you, and a shot\'s number says nothing to them.' : ''}${back.some((x) => x.at?.sees) ? ' What cut0 sees there is in brackets. Where they spoke of something else, look at what plays around it, and send the same words again with the right time and "supersedes": [the id of this one].' : ''}${either ? ` A cut falls in the second of ${either.at.clock}. If they mean the other shot, send the same words again with a time in that one and "supersedes": ["${either.id}"].` : ''}${sounds.some((x, i) => x && !verdicts[i].lets_go) ? ' Their words are of the sound alone, so the pictures they said not to touch still stay. Where they let go of all of it, send it again with "lets_go": "all".' : ''}${pulls.length ? ' Some of it goes against what they said before: against has both, for you.' : ''}${noes ? ` ${noes[0].toUpperCase()}${noes.slice(1)}` : ''}${toWrite ? ` ${toWrite}` : ''}`,
  };
}
