// What stands against a cut before it is made: shots of which nobody said why they follow the one before, shots of clips that nobody saw in
// motion, a clip that comes back again and again within seconds, and what of it the person said no to or doubted already. An agent hears it as it lays the cut (kit/lay.mjs), offers it or makes the
// file (door-tools), and the person sees the same lines on the version. It is a warning and stops nothing.
//
//   beforeLaid(store, project, reader, { root })   -> (shots, songs, { self, heard }) => what stands against them, or null where nothing does
//     shots   the pictures in their order: [{ asset, in_s, out_s, at_s, why, name?, part? }], times in seconds, at_s where the shot is in the cut,
//             theirs where the person put it there and nobody is asked why
//     songs   [{ asset | null, name, at_s }]
//     heard   [{ asset, in_s, at_s, end_s }], where the sound of a clip is laid beside the pictures, where that is known
//     back    what they had taken out of an earlier cut and is in this one again, as undone.mjs has it, where that was looked for
//     self    what the cut itself is called, so that a no to it is not said of it again
//   toldTo(out)                                    the same as an answer to an agent has it
//   seenBy(out)                                    the same for the person: at most four short lines, and behind them each place
//   shotsOfCut(tl), shotsOfVersion(store, branch)  the pictures of a cut that was sent, or of a version, as they go in
//   heardInVersion(store, branch)                  what is heard there of a clip beside its picture; of a cut it is tl.voices (sent-films.mjs)
//
// "No cause given" is what is counted, never "no cause": whether one shot leads to the next is for whoever watches. A cause is given where the list says
// why the shot is there in words that say something; where one moment that was found (moments-read.mjs) holds both; where the clip goes on
// where it stopped; or where a link that is likely joins the two (linkedIn). What they turned down is known by the clip and its seconds, by the version
// itself or by the name of the song in their own words, and never by what sounds alike.
import { saidOfSongs } from './as-agreed.mjs';
import { comesAgain, timesSaid } from './clip-comes-again.mjs';
import { copyIndexOf } from './copies.mjs';
import { OWNER_READER } from './footage/common.mjs';
import { rowsOf } from './places.mjs';
import { unlookedChecker } from './happenings.mjs';
import { momentsIn as momentsSaid, standingOf } from './moments-said.mjs';
import { momentsIn as momentsFound } from './moments-read.mjs';
import { formatClock } from './clock.mjs';
import { quoted } from './agent-loop/words.mjs';
import { readSentFilmTimeline } from './sent-films.mjs';
import { movingByClip } from './seen-moving.mjs';
import { noReason } from './says-why.mjs';
import { round6 } from './records.mjs';
import { joinsOf } from './story-links.mjs';
import { seconds } from './time.mjs';
import { versionShotsOf } from './version-shots.mjs';
import { watchedByClip } from './watched.mjs';
import { andSo, wording } from './whose-words.mjs';

const ON_S = 0.2; // a clip that goes on so near to where it stopped is one shot in two pieces
const MOST = 3; // so many are named in a line of an answer
const MOST_PLACES = 60; // so many places of each kind go along
const clock = (s) => formatClock(s, { hours: true, floor: true });
const shots_ = (n) => `${n} ${n === 1 ? 'shot' : 'shots'}`;
const bareName = (n) => String(n ?? '').replace(/\.(?:wav|mp3|m4a|aac|aiff?|flac|ogg|caf|mov|mp4)$/i, '');
const day = (time) => { const d = new Date(time); return Number.isNaN(d.getTime()) ? null : `${d.getDate()} ${['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'][d.getMonth()]}`; };

// ---------- whether a cause is given ----------

// Words that only say that it comes after the one before, or that it is a shot.
const ONLY_AFTER = new Set(`next then after afterwards before now here there follow follows following followed continue continues continued continuing continuation goes go going on moves move moving onto along so because since also too still again
  connects connect link links linked transition transitions b roll broll cutaway filler insert beat pause show shows showing see seen view look looks scene clip footage picture image moment video sequence story flow flows pacing rhythm variety`.split(/\s+/));
const NUMBERED = /^(?:v|a|s|shot|row|clip|img|mvi|gx|dji|dsc)?_?\d+[a-z]?$/;
// Whether a text says why a shot is there, and not only that it comes next.
export function givesCause(text) {
  const t = String(text ?? '').trim(); if (!t || noReason(t)) return false;
  const words = t.normalize('NFC').toLowerCase().match(/[\p{L}\p{N}_]+/gu) ?? [];
  return words.some((w) => !ONLY_AFTER.has(w) && !NUMBERED.test(w) && noReason(w) === null);
}

// A link that was found between two clips (story-links.mjs) is a cause where it says that the second comes of the first, or answers it: the same person or
// place, or two pictures of one shape, are none. Links are found by what is said and seen, so one that is less likely than not counts for nothing here.
const CAUSES = new Set(['cause', 'answer', 'joke', 'back', 'missing']); const LIKELY = 0.5;
const linkedIn = (store, project, reader) => { const of = joinsOf(store, project, reader); return Object.assign((a, b) => { const x = of(a, b); return x && CAUSES.has(x.kind) && x.sure >= LIKELY ? x : null; }, { known: of.known, shared: of.shared }); };

// What of the links is not in that answer.
const NOT_YET = 'What joins clips across the footage is still being put together, so it is not looked at here.';
const linksLeft = ({ known, shared }) => (!known ? { links: NOT_YET } : !shared ? { links: 'What joins two clips is not told where it rests on what the owner does not share.' } : {});

// ---------- all of it ----------

export function beforeLaid(store, project, reader = OWNER_READER, { root = null, cutOf = (name) => readSentFilmTimeline(store, project, { name, root }) } = {}) {
  const { canonicalOf } = copyIndexOf(store, project); const one = (id) => canonicalOf.get(id) ?? id;
  const lazy = (make) => { let is; let done = false; return () => { if (!done) { is = make(); done = true; } return is; }; };
  const linked = lazy(() => linkedIn(store, project, reader)); const looked = lazy(() => unlookedChecker(store, project, reader));
  const moments = lazy(() => Map.groupBy(momentsFound(store, project, reader), (m) => one(m.asset)));
  // What was seen of a clip in motion, in any of its files, and the clips an agent says it watched (watched.mjs).
  const watched = lazy(() => new Set([...watchedByClip(store, project, reader).keys()].map(one)));
  const moving = lazy(() => { const all = new Map(); for (const [id, m] of movingByClip(store, project)) { const k = one(id); const was = all.get(k); all.set(k, { seen: was?.seen || m.state === 'seen', spans: [...was?.spans ?? [], ...m.spans] }); } return all; });
  const types = new Map(); const typeOf = (id) => { if (!types.has(id)) types.set(id, store.getAsset(id)?.type ?? null); return types.get(id); };
  const songsSaid = new Map(); const moment = lazy(() => standingOf(store, project));
  const noes = lazy(() => versionsTurnedDown(store, project, reader, { cutOf, one }));

  const inMotion = (s) => { if (watched().has(one(s.asset))) return true; const m = moving().get(one(s.asset)); return !!m && (m.seen || m.spans.some(([a, b]) => Math.min(b, s.out_s) - Math.max(a, s.in_s) > 0)); };
  const oneMoment = (a, b) => (one(a.asset) !== one(b.asset) ? null : moments().get(one(a.asset))?.find((m) => [a, b].every((s) => Math.min(m.after.to_s, s.out_s) - Math.max(m.before.from_s, s.in_s) > 0)) ?? null);
  const goesOn = (a, b) => one(a.asset) === one(b.asset) && Math.abs(b.in_s - a.out_s) <= ON_S;

  return (given, songs = [], { self = [], heard = [], back = [] } = {}) => {
    const shots = given.filter((s) => s.asset && store.heldOf(s.asset) !== true).map((s, i) => ({ ...s, n: s.n ?? i + 1 })); const at = (s) => ({ shot: s.n, at_s: s.at_s ?? null, ...(s.name ? { name: s.name } : {}), ...(s.part ? { part: s.part } : {}) });
    const none = shots.filter((s, i) => i && !s.theirs && !givesCause(s.why) && !goesOn(shots[i - 1], s) && !oneMoment(shots[i - 1], s) && !linked()(shots[i - 1], s));
    const videos = shots.filter((s) => typeOf(s.asset) === 'video'); const still = videos.filter((s) => !inMotion(s));
    const said = [...back.map((x) => ({ what: 'moment', says: 'no', back: true, clip: x.clip.asset, in_s: x.clip.in_s, out_s: x.clip.out_s, text: x.text, ...(x.by ? { by: x.by } : {}), id: x.id, time: x.time, shot: x.shot, at_s: x.at_s })), ...songsIn(songs), ...momentsIn(shots).filter((x) => !back.some((b) => b.id === x.id)), ...noes()(shots, self)]; const unlooked = looked()(shots.map((s) => s.asset)); const again = comesAgain(shots, one, heard);
    if (!none.length && !still.length && !said.length && !unlooked && !again.length) return null;
    return { shots: shots.length, cause: { none: none.length, of: shots.filter((s) => !s.theirs).length, at: none.map(at), ...(none.length ? linksLeft(linked()) : {}) }, still: { shots: still.length, of: videos.length, clips: new Set(still.map((s) => one(s.asset))).size, unlooked: unlooked ? looked()(still.map((s) => s.asset))?.shots ?? 0 : 0, at: still.map(at) }, ...(again.length ? { again } : {}), said, unlooked: unlooked && { shots: unlooked.shots, of: unlooked.of, clips: unlooked.clips } };
  };

  function songsIn(songs) {
    const key = (s) => `${s.asset ?? ''}\n${s.name ?? ''}`; const fresh = songs.filter((s) => !songsSaid.has(key(s))); for (const s of fresh) songsSaid.set(key(s), null);
    if (fresh.length) for (const x of saidOfSongs(store, project, fresh, { reader, root })) songsSaid.set(key(fresh[x.index]), x);
    return songs.flatMap((s) => { const x = songsSaid.get(key(s)); return x && x.says !== 'yes' ? [{ what: 'song', says: x.says, name: bareName(s.name ?? x.name), clip: s.asset ?? null, text: x.text || x.asked || null, ...(x.by ? { by: x.by } : {}), id: x.id, time: x.time, at_s: s.at_s ?? null }] : []; });
  }
  function momentsIn(shots) {
    const tl = { shots: shots.map((s) => ({ kind: 'pic', asset: s.asset, src_in_s: s.in_s, src_out_s: s.out_s, film_in_s: s.at_s ?? 0, film_out_s: (s.at_s ?? 0) + s.out_s - s.in_s, index: s.n, part: s.part ?? '' })) };
    const { used, unsure } = momentsSaid(store, project, tl, { kept: { missed: [] }, said: moment() }); const time = (id) => store.getPrecedent(id)?.time ?? null;
    return [['no', used], ['unsure', unsure]].flatMap(([says, list]) => list.filter((x) => reader.shown({ asset: x.clip, in_s: x.in_s, out_s: x.out_s })).map((x) => ({ what: 'moment', says, clip: x.clip, in_s: x.in_s, out_s: x.out_s, text: x.text, ...(x.by ? { by: x.by } : {}), id: x.id, time: time(x.id), shot: x.shot, at_s: shots.find((s) => s.n === x.shot)?.at_s ?? null })));
  }
}

// ---------- versions and cuts they said no to ----------

const HALF = 0.5; const FEW_SHOTS = 2;
const WHOLE_S = 120; // a cut that is longer is a film, and has more in it than the one thing a sentence was of
const mostly = (a, b, one) => one(a.asset) === one(b.asset) && Math.min(a.out_s, b.out_s) - Math.max(a.in_s, b.in_s) >= (a.out_s - a.in_s) * HALF - 1e-6;
// The versions and whole cuts they said no to, as that still stands: a function of shots that gives those of which half or more of the shots are played again, by the
// same seconds of the same clips. A version is no other one because it is a later one: its own seconds say what it is. Where a sentence was passed on
// with a whole film, and somebody put it since to a place of it or to a reason (places.mjs), it was of that and not of every shot there is.
function versionsTurnedDown(store, project, reader, { cutOf, one }) {
  const rows = store.listPrecedents({ project, kind: 'rejection', classes: ['D', 'P'].filter((c) => reader.seen(project, c)) }).filter((p) => p.status === 'standing' && !p.superseded_by && ['owner', 'relayed'].includes(p.voice));
  const placed = new Set(rowsOf(store, project).flatMap((r) => r.place.said));
  const list = rows.flatMap((p) => {
    const cut = /^cut:(.+)$/.exec(p.origin ?? '')?.[1] ?? null; const base = { says: 'no', what: 'version', text: p.words?.text ?? p.rejected?.find((r) => r.reason)?.reason ?? null, ...wording(p), id: p.id, time: p.time };
    if (cut) return [{ ...base, name: cut, of: () => { const tl = cutOf(cut); return tl?.sent === false || (placed.has(p.id) && tl?.duration_s > WHOLE_S) ? [] : shotsOfCut(tl); } }];
    return [...new Set((p.rejected ?? []).map((r) => r.id).filter((id) => /^b\d+$/.test(id ?? '')))].map((id) => ({ ...base, name: id, of: () => shotsOfVersion(store, store.getBranch(id)) }));
  });
  return (shots, self) => list.filter((x) => !self.includes(x.name)).flatMap((x) => {
    x.its ??= x.of(); const again = x.its.map((s) => shots.find((o) => mostly(s, o, one)) ?? null).filter(Boolean); const { its, of: _, ...rest } = x;
    return its.length >= FEW_SHOTS && again.length >= FEW_SHOTS && again.length >= its.length * HALF ? [{ ...rest, again: again.length, of: its.length, at_s: Math.min(...again.map((s) => s.at_s ?? 0)) }] : [];
  });
}

// ---------- the shots of a cut and of a version ----------

export const shotsOfCut = (tl) => (tl?.shots ?? []).filter((s) => s.kind === 'pic' && s.asset && s.src_in_s !== null && s.src_out_s > s.src_in_s).map((s) => ({ asset: s.asset, in_s: s.src_in_s, out_s: s.src_out_s, at_s: s.film_in_s, why: s.note || null, name: s.row, part: s.part, n: s.index }));
export function shotsOfVersion(store, branch) {
  if (!branch) return []; const secs = (x) => { try { return x === null || x === undefined ? null : seconds(x).toNumber(); } catch { return null; } };
  // A list of used pieces may not say when each plays (work-folders/used-list.mjs): one after the other, as it names them, is a guess then.
  const plays = versionShotsOf(store); const filed = () => plays.filedAt(branch.id, { event: Infinity }) ?? []; const guessed = branch.scene === 'film' && filed().some((s) => !s.rec) ? { placed: false } : {};
  // Where its file says when each plays, by that: one that is slowed plays longer than what it takes of its clip.
  const shown = (branch.id && plays.shownBy(branch.id)?.shots) || []; const same = !guessed.placed && shown.length === branch.ranges?.length && shown.every((s, i) => s.asset === branch.ranges[i].asset);
  if (branch.ranges?.length) { let at = 0; return branch.ranges.flatMap((r, i) => { const [a, b] = [secs(r.in), secs(r.out)]; if (!r.asset || a === null || b === null || !(b > a)) return []; const s = { asset: r.asset, in_s: a, out_s: b, at_s: round6(same ? shown[i].at : at), why: r.note ?? null, n: i + 1, ...guessed }; at += b - a; return [s]; }); }
  const its = shown; const file = its.length ? filed() : [];
  return its.map((s) => ({ asset: s.asset, in_s: s.in, out_s: s.out, at_s: s.at, why: file[s.shot - 1]?.why ?? null, n: s.shot, ...guessed }));
}

export function heardInVersion(store, branch) {
  const plays = branch?.id && versionShotsOf(store).shownBy(branch.id); if (!plays) return [];
  return [...(plays.heard ?? []).map((x) => ({ asset: x.asset, in_s: x.in, at_s: x.at, end_s: x.end })), ...plays.shots.flatMap((s) => [s.lead && { asset: s.asset, in_s: s.in - s.lead, at_s: s.at - s.lead, end_s: s.at }, s.trail && { asset: s.asset, in_s: s.out, at_s: s.end, end_s: s.end + s.trail }].filter(Boolean))];
}

// ---------- in words ----------

const said_ = { no: 'said no to', unsure: 'were not sure about' };
const named = (x, files, nameOf) => (x.what === 'song' ? `the song ${files ? x.name : x.clip ?? x.name}` : x.what === 'version' ? `${x.name}, of which ${x.again} of ${shots_(x.of)} ${x.again === 1 ? 'is' : 'are'} in it again` : `${Math.round(x.in_s * 100) / 100} to ${Math.round(x.out_s * 100) / 100} s of ${nameOf(x.clip)}${x.at_s === null ? '' : `, at ${clock(x.at_s)}`}`);
const places = (list) => { const l = list.slice(0, MOST).map((x) => [x.name, x.at_s === null ? null : `at ${clock(x.at_s)}`].filter(Boolean).join(' ') || `shot ${x.shot}`); return ` (${l.join(', ')}${list.length > MOST ? ` and ${list.length - MOST} more` : ''})`; };

// For an agent: { before: {...}, line }. files: whether a song may go by the name of its file. how: how it says why a shot follows, where it works.
// head: how the lines begin. skip: what of it that answer says itself. nameOf: what a clip is called there.
export function toldTo(out, { files = true, how = 'Say of each why it follows the one before', head = 'Before it is made, and nothing is held up by it', skip = [], nameOf = (id) => id } = {}) {
  if (!out) return null; const { cause, still, unlooked, again = [] } = out; const said = out.said.filter((x) => !skip.includes(x.what)); if (!cause.none && !still.shots && !said.length && !unlooked && !again.length) return null;
  // Where the shots nobody looked at are the ones never seen in motion too, one line says both.
  const both = Boolean(unlooked && still.shots && still.shots === unlooked.shots && still.unlooked === still.shots);
  const lines = [
    ...again.slice(0, MOST).map((x) => `This clip comes back ${timesSaid(x.at, clock)}, with other shots between: ${nameOf(x.clip)}. Whoever watches sees the same clip ${x.at.length} times within ${x.over_s} s. If it is meant, say so in the why.`), again.length > MOST ? `${again.length - MOST} more ${again.length - MOST === 1 ? 'clip comes' : 'clips come'} back like that.` : null,
    cause.none ? `${cause.none} of ${shots_(cause.of)} ${cause.none === 1 ? 'has' : 'have'} no cause given${places(cause.at)}: nothing says why ${cause.none === 1 ? 'it follows' : 'they follow'} the one before. ${how}, or take another.${cause.links ? ` ${cause.links}` : ''}` : null,
    still.shots && !both ? `${still.shots} of ${shots_(still.of)} ${still.shots === 1 ? 'comes' : 'come'} from clips never seen in motion${places(still.at)}: what happens in them is known from stills, or not at all.` : null,
    unlooked ? `${unlooked.shots} of ${shots_(unlooked.of)} ${unlooked.shots === 1 ? 'comes' : 'come'} from clips nobody looked at yet${both ? `, and never seen in motion${places(still.at)}` : ''}. Look first with cut0 kit look or look_at_happenings.` : null,
    ...said.slice(0, 6).map((x) => `They ${said_[x.says]} ${named(x, files, nameOf)}${andSo(x, (t) => quoted(t, 160))}${x.time || x.id ? ` (${[x.time && day(x.time), x.id].filter(Boolean).join(', ')})` : ''}.`), said.length > 6 ? `And ${said.length - 6} more they turned down or doubted.` : null,
  ].filter(Boolean);
  const cap = ({ unlooked: _, ...x }) => ({ ...x, at: x.at.slice(0, MOST_PLACES) });
  return { ...(unlooked ? { unlooked } : {}), before: { no_cause_given: cap(cause), never_in_motion: cap(still), ...(again.length ? { comes_back: again } : {}), turned_down: said.map((x) => (files || x.what !== 'song' ? x : { ...x, name: x.clip ?? x.name })) }, line: `${head}:\n${lines.map((l) => `  ${l}`).join('\n')}` };
}

// For the person: { lines: [{ kind, text }], places: [{ kind, heading, list: [{ at_s, shot, part?, text? }] }] }.
// most: so many places of each kind go along; none of them with 0.
export function seenBy(out, { most = MOST_PLACES } = {}) {
  if (!out) return null; const { cause, still, said, again = [] } = out; const lines = [];
  // Said twice of one version it is one thing.
  const kinds = (says) => new Set(said.filter((x) => x.says === says).map((x, i) => (x.what === 'version' ? x.name : i))).size; const [no, unsure] = [kinds('no'), kinds('unsure')];
  if (said.length) lines.push({ kind: 'said', count: no + unsure, text: no + unsure === 1 ? `You ${said_[said[0].says]} ${said[0].what === 'song' ? `its song ${said[0].name}` : said[0].what === 'version' ? `a version much like it` : 'a moment in it'}` : [no && `You said no to ${no} ${no === 1 ? 'thing' : 'things'} in it`, unsure && `${no ? 'you' : 'You'} were not sure about ${unsure}${no ? '' : ` ${unsure === 1 ? 'thing' : 'things'} in it`}`].filter(Boolean).join(', ') });
  if (cause.none) lines.push({ kind: 'cause', count: cause.none, text: `${cause.none} of ${shots_(cause.of)} with no cause given`, ...(cause.links === NOT_YET ? { open: true } : {}) });
  if (again.length) lines.push({ kind: 'again', count: again.length, text: again.length === 1 ? `One clip comes back ${timesSaid(again[0].at, clock)}` : `${again.length} clips come back within seconds` });
  if (still.shots) lines.push({ kind: 'still', count: still.shots, text: `${still.shots} of ${shots_(still.of)} from clips never seen in motion${still.unlooked ? `, ${still.unlooked === still.shots ? (still.shots === 1 ? 'nor looked at' : 'none of them looked at') : `${still.unlooked} of them not looked at`}` : ''}` });
  else if (out.unlooked) lines.push({ kind: 'looked', count: out.unlooked.shots, text: `${out.unlooked.shots} of ${shots_(out.unlooked.of)} from clips nobody looked at` });
  const about = (x) => (x.what === 'song' ? `The song ${x.name}` : x.what === 'version' ? `${x.again} of its ${shots_(x.of)} again` : x.back ? 'You had this taken out' : 'This moment');
  if (!most) return { lines };
  return { lines, places: [
    said.length ? { kind: 'said', heading: 'Turned Down', list: said.map((x) => ({ at_s: x.at_s, shot: x.shot ?? null, says: x.says, about: about(x), ...(x.what === 'version' ? { cut: x.name } : {}), text: x.text, ...(x.by ? { by: x.by } : {}), day: x.time ? day(x.time) : null })) } : null,
    cause.none ? { kind: 'cause', heading: 'No Cause Given', list: cause.at.slice(0, most), more: Math.max(0, cause.at.length - most) } : null,
    again.length ? { kind: 'again', heading: 'Comes Back', list: again.flatMap((x) => x.at).slice(0, most), more: Math.max(0, again.flatMap((x) => x.at).length - most) } : null,
    still.shots ? { kind: 'still', heading: 'Never Seen in Motion', list: still.at.slice(0, most), more: Math.max(0, still.at.length - most) } : null,
  ].filter(Boolean) };
}
