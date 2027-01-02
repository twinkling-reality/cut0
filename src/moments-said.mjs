// A yes, a no or "not sure" to a single moment: a clip and seconds of it that they were shown before there was a cut (show_footage). They
// say it in the chat (relay, a verdict with clip, in and out) or press it where it is shown (board/shown.js), with words of their own or
// without, and kept-in-film.mjs reads both: the newest word on a moment holds. Here is the answer as relay is given it, what was said
// already of a moment that is shown, and what a cut does to them: one line for the noes it plays, one for what they are not sure about,
// and one for the yeses it leaves out. It holds nothing up: the person decides.
import { listed, plain } from './agent-loop/words.mjs';
import { keepsOf } from './keeps.mjs';
import { keptInFilm, keptShots, momentsTurnedDown, momentsUnsure, saidOfMoments } from './kept-in-film.mjs';
import { standsIn } from './marks.mjs';
import { momentWords, ofMoment, ofUnsure } from './note-origin.mjs';
import { ASSET_ID, round6 } from './records.mjs';
import { seconds } from './time.mjs';

const MOST = 4; // so many moments are named in one line, and how many more there are
const few = (xs) => listed(xs.length > MOST ? [...xs.slice(0, MOST), `${xs.length - MOST} more`] : xs);
const long = (r) => r.out_s - r.in_s;
const both = (canon, a, b) => (canon(a.asset) === canon(b.asset) ? Math.min(a.out_s, b.out_s) - Math.max(a.in_s, b.in_s) : 0);
// Whether half of a range or more is in another one.
const mostlyIn = (canon, a, b) => both(canon, a, b) >= long(a) / 2 - 1e-6;
const of = (c) => momentWords({ clip: c.asset, ...c });
const pressedKeep = (c) => !c.said?.includes(c.id);
// Their words where they are more than the answer itself.
const more = (text) => (/^\W*(?:yes|yeah|yep|ok(?:ay)?|no|nope|nah|unsure|not sure)\W*$/i.test(text ?? '') ? null : text ?? null);
// Whether what they said of one range is said of another one that is shown: each holds half of the other or more.
const sameOf = (canon, a, b) => mostlyIn(canon, a, b) && mostlyIn(canon, b, a);

// What they said of a range of a clip that still holds: { canon, yes, no, unsure }, each those of which half or more is in it, or that hold
// half of it.
function wordsOn(store, project, range) {
  const canon = keepsOf(store).canonOf(project);
  const on = (list) => list.filter((c) => mostlyIn(canon, c, range) || mostlyIn(canon, range, c));
  return { canon, yes: on(keptShots(store, project).filter((c) => !c.as_is)), no: on(momentsTurnedDown(store, project)), unsure: on(momentsUnsure(store, project)) };
}

// ---------- what was said already ----------

// For moments that are shown, a function of one ({ asset, in_s, out_s }) that gives what they said of it before, or null:
// { says: 'yes' | 'no' | 'unsure', time, text, of: [{ id, said? }] }, the newest word, with what they said beside it. A yes to a stretch of a
// cut is none. of: what has to be taken back for it to be none (board/cut-said.js unlike). reader: whose agent asks, who is told of
// nothing marked private; without one it is the person.
export function answersOf(store, project, reader = null) {
  const canon = keepsOf(store).canonOf(project);
  const all = [...keptShots(store, project).filter((c) => !c.as_is && !c.of).map((c) => ({ ...c, says: 'yes' })), ...momentsTurnedDown(store, project).map((c) => ({ ...c, says: 'no' })), ...momentsUnsure(store, project).map((c) => ({ ...c, says: 'unsure' }))].filter(mayHear(project, reader));
  const at = (c) => Math.max(...[c.id, ...(c.said ?? [])].map((id) => Number(id.slice(1))));
  return (range) => {
    const on = all.filter((c) => sameOf(canon, c, range)).sort((a, b) => at(b) - at(a));
    if (!on.length) return null;
    const same = on.filter((c) => c.says === on[0].says);
    const told = same.find((c) => more(c.text));
    return { says: on[0].says, time: on[0].time, text: told ? more(told.text) : null, ...(told?.by ? { by: told.by } : {}), of: same.map(({ id, said }) => ({ id, ...(said ? { said } : {}) })) };
  };
}
const mayHear = (project, reader) => (c) => !reader || reader.seen(project, c.private ? 'P' : 'D');
// The same of what they said of it that is no answer, a note: [{ id, time, text, by? }], the oldest first.
export function notesOn(store, project, reader = null) {
  const canon = keepsOf(store).canonOf(project);
  const all = saidOfMoments(store, project, 'note').filter(mayHear(project, reader));
  return (range) => all.filter((c) => c.text && sameOf(canon, c, range)).map(({ id, time, text, by }) => ({ id, time, text, ...(by ? { by } : {}) }));
}

// ---------- the answer, passed on ----------

const secondsOf = (x) => { try { return round6(seconds(x).toNumber()); } catch { return null; } };
// As relay is given it (door-tools/relay-verdicts.mjs), like an answer for a whole clip (asks-out.mjs answerOf): what it is of and what it
// takes the place of, or { field, fix }. holds: the ids of the same answer that stand, so that the same words again are no second one.
// called: what the moment is said back as, where they named it by its time in a cut.
export function answerTo(store, project, v, kind, { called = null } = {}) {
  const bad = (field, fix) => ({ field, fix });
  const { clip } = v;
  if (!ASSET_ID.test(String(clip)) || !store.inProject(project, clip)) return bad('clip', 'that is no clip of this film: give its id, as show_footage and find give it, with in and out in seconds of it.');
  if (store.getAsset(clip).type === 'image') return bad('clip', `${clip} is a photo and has no seconds: what they say of it goes in words, without clip.`);
  const word = String(v.verdict).toLowerCase(); const says = word === 'unsure' ? word : { pick: 'yes', rejection: 'no', note: 'note', reversal: 'reversal' }[kind];
  if (word === 'lock' || !says) return bad('verdict', 'with in and out, verdict is "yes" (they want that moment in the film), "no" (they do not), "unsure" (they said they are not sure), "note" (what else they say of it) or "reversal" (they take back what they said).');
  for (const k of ['in', 'out']) if (v[k] === undefined || v[k] === null) return bad(k, 'give both in and out, the seconds of the clip at which the moment begins and ends.');
  const [in_s, out_s] = [v.in, v.out].map(secondsOf);
  for (const [k, s] of [['in', in_s], ['out', out_s]]) if (s === null || s < 0) return bad(k, `${k} is seconds from the start of the clip, as a number (3.5) or exactly ("7007/2000").`);
  if (!(out_s > in_s)) return bad('out', 'out is later than in.');
  const length = store.getAsset(clip).duration;
  if (length > 0 && out_s > length + 0.1) return bad('out', `${clip} is ${round6(length)} s long: out is at most that.`);

  const range = { asset: clip, in_s, out_s }; const words = called ?? of(range);
  // Words that are no answer stand beside whatever they answered.
  if (says === 'note') return { clip, origin: ofMoment(clip, in_s, out_s), thing: words, supersedes: [], said_back: `${words}: noted` };
  const { canon, yes, no, unsure } = wordsOn(store, project, range);
  // What they pressed themselves no agent takes back. Where they were not sure there, they can say yes or no here.
  const keep = says === 'yes' ? null : yes.find(pressedKeep); const left = ['yes', 'unsure'].includes(says) ? no.find((c) => c.pressed) : null; const open = says === 'reversal' ? unsure.find((c) => c.pressed) : null;
  if (keep) return bad('clip', `they said yes to ${of(keep)} in cut0 itself (${keep.id}), so only they take that back, there. Tell them so.`);
  if (left) return bad('clip', `they said no to ${of(left)} in cut0 itself (${left.pressed}), so only they take that back, there. Tell them so.`);
  if (open) return bad('clip', `they said in cut0 itself that they are not sure about ${of(open)} (${open.pressed}), so only they take that back, there. Where they say yes or no now, pass that on.`);
  const inIt = (list) => list.filter((c) => mostlyIn(canon, c, range)); const idsOf = (list) => list.flatMap((c) => c.said ?? []);
  const ended = { yes: [...inIt(no), ...inIt(unsure)], no: [...inIt(yes), ...inIt(unsure)], unsure: [...inIt(yes), ...inIt(no)], reversal: [...inIt(yes), ...inIt(unsure)] }[says];
  if (says === 'reversal' && !ended.length) return bad('verdict', no.length ? `they said no to it (${no.at(-1).id}), and only they take that back, in cut0 itself. Where they want it in the film now, pass that on as a yes.` : `they said nothing yet of ${words}.`);
  const before = [['yes', yes], ['no', no]].map(([was, list]) => [was, idsOf(ended.filter((c) => list.includes(c)))]).filter(([was, ids]) => was !== says && ids.length).map(([was, ids]) => `, and their ${was} to it before (${ids.join(', ')}) holds no longer`).join('');
  return {
    clip, origin: (says === 'unsure' ? ofUnsure : ofMoment)(clip, in_s, out_s), thing: words,
    // A no that stands is taken back by them alone, and so is what they pressed: a word after it stands beside it and holds as the newer
    // one. A yes to a stretch of a cut is of more moments than this one.
    supersedes: idsOf(ended.filter((c) => !no.includes(c) && !c.pressed && (says === 'reversal' || !c.of))),
    holds: idsOf({ yes, no, unsure }[says] ?? []),
    said_back: says === 'reversal' ? `nothing is settled of ${words} any more${ended.some((c) => c.of) ? ', nor of the rest of the stretch they said yes to with it' : ''}` : `${words}: ${{ yes: 'yes, kept for the film', no: 'no, left out of it', unsure: 'they are not sure, so ask again before a cut plays it' }[says]}${before}`,
  };
}

// The ids of what they said in the chat they are not sure about in a range of a clip, for a word of theirs on the place where a cut plays it.
export function unsureIn(store, project, range) {
  const said = momentsUnsure(store, project).filter((c) => !c.pressed); if (!said.length) return [];
  const canon = keepsOf(store).canonOf(project);
  return said.filter((c) => mostlyIn(canon, c, range)).flatMap((c) => c.said);
}

// ---------- what a cut does to them ----------

// What they said no to and are not sure about, for who holds many cuts against it.
export const standingOf = (store, project) => ({ no: momentsTurnedDown(store, project), unsure: momentsUnsure(store, project) });
// { used, unsure, missed } of the shots of a cut (sent-films.mjs readSentFilmTimeline). used: the noes it plays, each at the first shot that
// does: { id, clip, in_s, out_s, text, shot, part, at_s }. unsure: the same of what they are not sure about. missed: the yeses that no cut had
// so far, the same without a place. text: what they said where it is more than the answer itself. kept: keptInFilm of the same cut. It is for
// an agent: words marked private stay out. said: standingOf, where it is known.
export function momentsIn(store, project, tl, { kept = keptInFilm(store, project, tl, { agent: true }), said = standingOf(store, project) } = {}) {
  let [canon, shots] = [null, null];
  const played = (moments) => {
    if (!moments.length) return [];
    canon ??= keepsOf(store).canonOf(project);
    shots ??= (tl?.shots ?? []).filter((s) => s.kind === 'pic' && s.asset).map((s) => ({ asset: s.asset, in: s.src_in_s, out: s.src_out_s, at: s.film_in_s, end: s.film_out_s, shot: s }));
    return moments.flatMap((c) => {
      const at = c.left.map(([from_s, to_s]) => standsIn({ shots, pieces: [] }, { from_s, to_s }, (a) => canon(a) === canon(c.asset))).find((x) => x?.shot);
      return at ? [{ id: c.id, clip: c.asset, in_s: c.in_s, out_s: c.out_s, text: c.private ? null : more(c.text), ...(c.by ? { by: c.by } : {}), shot: at.shot.index, part: at.shot.part, at_s: at.at_s }] : [];
    });
  };
  return { used: played(said.no), unsure: played(said.unsure), missed: (kept.missed ?? []).map((x) => ({ ...x, text: more(x.text) })) };
}
// Each in a line, where there is something to say. nameOf: what a clip is called there, its id where nothing else may be said.
export function momentLines({ used, unsure = [], missed }, nameOf = (clip) => clip) {
  const words = (x) => momentWords({ ...x, clip: nameOf(x.clip) }); const it = (list) => (list.length === 1 ? 'it' : 'them');
  const plays = (list, what) => `It uses ${list.length === 1 ? 'a moment' : `${list.length} moments`} they ${what}: ${few(list.map((x) => `${words(x)}, shot ${x.shot} in ${plain(x.part)}`))}.`;
  return [
    used.length ? `${plays(used, 'said no to')} Take ${it(used)} out, or tell them why ${used.length === 1 ? 'it is' : 'they are'} there.` : null,
    unsure.length ? `${plays(unsure, 'were not sure about')} Ask them about ${unsure.length === 1 ? 'it' : 'each'} as you show the cut.` : null,
    missed.length ? `Not in it, though they said yes: ${few(missed.map(words))}. Put ${it(missed)} in a coming cut, or tell them why not.` : null,
  ].filter(Boolean);
}
