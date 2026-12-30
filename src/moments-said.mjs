// A yes or a no to a single moment: a clip and seconds of it that they were shown before there was a cut (show_footage). They say it in the
// chat (relay, a verdict with clip, in and out) or press it where it is shown (board/shown.js), and kept-in-film.mjs reads both: the newest
// word on a moment holds. Here is the answer as relay is given it, what was said already of a moment that is shown, and what a cut does to
// them: one line for the noes it plays and one for the yeses it leaves out. It holds nothing up: the person decides.
import { listed, plain } from './agent-loop/words.mjs';
import { keepsOf } from './keeps.mjs';
import { keptInFilm, keptShots, momentsTurnedDown } from './kept-in-film.mjs';
import { standsIn } from './marks.mjs';
import { momentWords, ofMoment } from './note-origin.mjs';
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
// Their words where they are more than a yes or a no.
const more = (text) => (/^\W*(?:yes|yeah|yep|ok(?:ay)?|no|nope|nah)\W*$/i.test(text ?? '') ? null : text);

// What they said of a range of a clip that still holds: { canon, yes, no }, each those of which half or more is in it, or that hold half of it.
function wordsOn(store, project, range) {
  const canon = keepsOf(store).canonOf(project);
  const on = (list) => list.filter((c) => mostlyIn(canon, c, range) || mostlyIn(canon, range, c));
  return { canon, yes: on(keptShots(store, project).filter((c) => !c.as_is)), no: on(momentsTurnedDown(store, project)) };
}

// ---------- what was said already ----------

// For moments that are shown, a function of one ({ asset, in_s, out_s }) that gives what they said of it before, or null:
// { says: 'yes' | 'no', time, of: [{ id, said? }] }, the newest word. It is of this moment where each holds half of the other or more, and
// a yes to a stretch of a cut is none. of: what has to be taken back for it to be none (board/cut-said.js unlike). reader: whose agent
// asks, who is told of nothing marked private; without one it is the person.
export function answersOf(store, project, reader = null) {
  const canon = keepsOf(store).canonOf(project);
  const may = (c) => !reader || reader.seen(project, c.private ? 'P' : 'D');
  const all = [...keptShots(store, project).filter((c) => !c.as_is && !c.of).map((c) => ({ ...c, says: 'yes' })), ...momentsTurnedDown(store, project).map((c) => ({ ...c, says: 'no' }))].filter(may);
  const at = (c) => Math.max(...[c.id, ...(c.said ?? [])].map((id) => Number(id.slice(1))));
  return (range) => {
    const on = all.filter((c) => mostlyIn(canon, c, range) && mostlyIn(canon, range, c)).sort((a, b) => at(b) - at(a));
    if (!on.length) return null;
    return { says: on[0].says, time: on[0].time, of: on.filter((c) => c.says === on[0].says).map(({ id, said }) => ({ id, ...(said ? { said } : {}) })) };
  };
}

// ---------- the answer, passed on ----------

const secondsOf = (x) => { try { return round6(seconds(x).toNumber()); } catch { return null; } };
// As relay is given it (door-tools/relay-verdicts.mjs), like an answer for a whole clip (asks-out.mjs answerOf): what it is of and what it
// takes the place of, or { field, fix }. holds: the ids of the same answer that stand, so that the same words again are no second one.
export function answerTo(store, project, v, kind) {
  const bad = (field, fix) => ({ field, fix });
  const { clip } = v;
  if (!ASSET_ID.test(String(clip)) || !store.inProject(project, clip)) return bad('clip', 'that is no clip of this film: give its id, as show_footage and find give it, with in and out in seconds of it.');
  if (store.getAsset(clip).type === 'image') return bad('clip', `${clip} is a photo and has no seconds: what they say of it goes in words, without clip.`);
  if (String(v.verdict).toLowerCase() === 'lock' || !['pick', 'rejection', 'reversal'].includes(kind)) return bad('verdict', 'with in and out, verdict is "yes" (they want that moment in the film), "no" (they do not) or "reversal" (they take back what they said). What else they say of it goes in words, without clip.');
  for (const k of ['in', 'out']) if (v[k] === undefined || v[k] === null) return bad(k, 'give both in and out, the seconds of the clip at which the moment begins and ends.');
  const [in_s, out_s] = [v.in, v.out].map(secondsOf);
  for (const [k, s] of [['in', in_s], ['out', out_s]]) if (s === null || s < 0) return bad(k, `${k} is seconds from the start of the clip, as a number (3.5) or exactly ("7007/2000").`);
  if (!(out_s > in_s)) return bad('out', 'out is later than in.');
  const length = store.getAsset(clip).duration;
  if (length > 0 && out_s > length + 0.1) return bad('out', `${clip} is ${round6(length)} s long: out is at most that.`);

  const range = { asset: clip, in_s, out_s }; const words = of(range);
  const { canon, yes, no } = wordsOn(store, project, range);
  // What they pressed themselves no agent takes back.
  const keep = kind === 'pick' ? null : yes.find(pressedKeep); const left = kind === 'pick' ? no.find((c) => c.pressed) : null;
  if (keep) return bad('clip', `they pressed Keep on ${of(keep)} in cut0 (${keep.id}), so only they can stop keeping it, there. Tell them so.`);
  if (left) return bad('clip', `they left ${of(left)} out in cut0 (${left.pressed}), so only they can put it back, there. Tell them so.`);
  const ended = (kind === 'pick' ? no : yes).filter((c) => mostlyIn(canon, c, range));
  if (kind === 'reversal' && !ended.length) return bad('verdict', no.length ? `they said no to it (${no.at(-1).id}), and only they take that back, in cut0 itself. Where they want it in the film now, pass that on as a yes.` : `they said nothing yet of ${words}.`);
  const ids = ended.flatMap((c) => c.said ?? []); const before = ids.length ? `, and their ${kind === 'pick' ? 'no' : 'yes'} to it before (${ids.join(', ')}) holds no longer` : '';
  return {
    clip, origin: ofMoment(clip, in_s, out_s), thing: words,
    // A no that stands is taken back by them alone, so a yes after it stands beside it and holds as the newer word. A yes to a stretch of
    // a cut is of more moments than this one.
    supersedes: kind === 'pick' ? [] : ended.filter((c) => kind === 'reversal' || !c.of).flatMap((c) => c.said ?? []),
    holds: (kind === 'pick' ? yes : no).flatMap((c) => c.said ?? []),
    said_back: kind === 'reversal' ? `nothing is settled of ${words} any more${ended.some((c) => c.of) ? ', nor of the rest of the stretch they said yes to with it' : ''}` : `${words}: ${kind === 'pick' ? 'yes, kept for the film' : 'no, left out of it'}${before}`,
  };
}

// ---------- what a cut does to them ----------

// { used, missed } of the shots of a cut (sent-films.mjs readSentFilmTimeline). used: the noes it plays, each at the first shot that does:
// { id, clip, in_s, out_s, text, shot, part, at_s }. missed: the yeses that no cut had so far, the same without a place. text: what they
// said where it is more than yes or no. kept: keptInFilm of the same cut. It is for an agent: words marked private stay out.
export function momentsIn(store, project, tl, { kept = keptInFilm(store, project, tl, { agent: true }) } = {}) {
  const noes = momentsTurnedDown(store, project); const missed = (kept.missed ?? []).map((x) => ({ ...x, text: more(x.text) }));
  if (!noes.length) return { used: [], missed };
  const canon = keepsOf(store).canonOf(project);
  const shots = (tl?.shots ?? []).filter((s) => s.kind === 'pic' && s.asset).map((s) => ({ asset: s.asset, in: s.src_in_s, out: s.src_out_s, at: s.film_in_s, end: s.film_out_s, shot: s }));
  const used = noes.flatMap((c) => {
    const at = c.left.map(([from_s, to_s]) => standsIn({ shots, pieces: [] }, { from_s, to_s }, (a) => canon(a) === canon(c.asset))).find((x) => x?.shot);
    return at ? [{ id: c.id, clip: c.asset, in_s: c.in_s, out_s: c.out_s, text: c.private ? null : more(c.text), shot: at.shot.index, part: at.shot.part, at_s: at.at_s }] : [];
  });
  return { used, missed };
}
// Both in a line each, where there is something to say. nameOf: what a clip is called there, its id where nothing else may be said.
export function momentLines({ used, missed }, nameOf = (clip) => clip) {
  const words = (x) => momentWords({ ...x, clip: nameOf(x.clip) }); const it = (list) => (list.length === 1 ? 'it' : 'them');
  return [
    used.length ? `It uses ${used.length === 1 ? 'a moment' : `${used.length} moments`} they said no to: ${few(used.map((x) => `${words(x)}, shot ${x.shot} in ${plain(x.part)}`))}. Take ${it(used)} out, or tell them why ${used.length === 1 ? 'it is' : 'they are'} there.` : null,
    missed.length ? `Not in it, though they said yes: ${few(missed.map(words))}. Put ${it(missed)} in a coming cut, or tell them why not.` : null,
  ].filter(Boolean);
}
