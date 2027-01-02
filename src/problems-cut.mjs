// What is wrong with a cut the person was sent, in one list, at the same address as that of a version of one part
// (problems.mjs): what its parts' versions are found to have, at the time it has in the film; what only the whole cut shows
// (footage that is seen again in another part, a shot they keep or a stretch they said not to touch that is not in it as it
// was, a moment they said no to that it plays or one they said yes to that no cut had, something they asked for that the cut
// before had and this one has not, a song, parts or a story other than they agreed to); and what they said of it, or since the cut
// before it was sent, and nobody answered. Beside it stands what was measured and is no fault, and how much they said before that.
// checked says of each source whether it ran, and in which part it did not.
import { Refusal } from './refusal.mjs';
import { formatClock } from './clock.mjs';
import { round6 } from './records.mjs';
import { copyIndexOf } from './copies.mjs';
import { keptInFilm } from './kept-in-film.mjs';
import { momentsIn } from './moments-said.mjs';
import { momentWords } from './note-origin.mjs';
import { notesOfProject } from './notes.mjs';
import { asAgreed, unmeasured } from './as-agreed.mjs';
import { comesAgain } from './clip-comes-again.mjs';
import { shotsOfCut } from './before-laid.mjs';
import { comesBack, inPart, problemsAt, problemsOf } from './problems.mjs';
import { findRepeats } from './repeat-finder.mjs';
import { madeOutside, readSentFilmTimeline, repliesByNote } from './sent-films.mjs';
import { shotEndsInFilm } from './continuity/shot-ends.mjs';
import { sceneProblems } from './problems-scene.mjs';
import { stretchLine, stretchesOf } from './stretches.mjs';
import { parseNoteOrigin } from './note-origin.mjs';
import { readProjectFormat } from './work-folders/project-format.mjs';
import { unanswered, undoneIn } from './undone.mjs';
import { asBeforeRead } from './as-before-told.mjs';
import { widthWords, widthsKept } from './picture-width.mjs';
import { songProblems, songsHeard } from './problems-songs.mjs';
import { beforeSongs, changesTold, songChanges } from './song-changes.mjs';

const OF_FILM = new Set(['owner note', 'kept shot']);
const MOST_NOTES = 25;
const MOST_TWICE = 12;
// The shape of a cut may first have to be heard: whoever asks what is wrong does not wait longer for it than this.
const SHAPE_MS = 8000;
const clock = (s) => formatClock(s, { hours: true, floor: true });
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
const listed = (xs) => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs.at(-1)}`);
const sizeOf = (store, project, root) => { const f = root ? readProjectFormat(root, store, project) : null; return f?.width > 0 && f?.height > 0 ? { width: f.width, height: f.height } : undefined; };
const partAt = (parts, s) => parts.find((p) => s >= p.from_s - 1e-6 && s < p.to_s - 1e-6) ?? null;

// The places each moment plays at, a moment once: of pairs that share a place, all their places.
function together(pairs) {
  const out = [];
  for (const { key, occurrences } of pairs) {
    const of = out.find((x) => x.key === key && x.at.some((o) => occurrences.includes(o)));
    if (!of) out.push({ key, at: [...occurrences] });
    else for (const o of occurrences) if (!of.at.includes(o)) of.at.push(o);
  }
  for (const x of out) x.at.sort((a, b) => a.film_in_s - b.film_in_s);
  return out;
}
// By its id: a file is never named to an agent (the door holds names of files back).
const twiceSaid = ({ at }) => `${at[0].asset} is seen ${at.length === 2 ? 'twice' : `${at.length} times`} with the same moment: ${listed(at.map((o) => `in ${o.part} at ${clock(o.film_in_s)}`))}.`;

// What each part said of one source, said once for the film.
function checkedIn(parts) {
  const names = [...new Set(parts.flatMap((p) => Object.keys(p.checked)))];
  return Object.fromEntries(names.map((name) => {
    const says = parts.map((p) => [p.name, p.checked[name] ?? 'not checked']);
    if (says.every(([, v]) => v === 'checked')) return [name, 'checked'];
    if (says.every(([, v]) => v === says[0][1] && v.startsWith('not checked'))) return [name, says[0][1]];
    return [name, `in part: ${says.filter(([, v]) => v !== 'checked').map(([part, v]) => `${part}, ${v.replace(/^in part: /, '')}`).join('; ')}`];
  }));
}

// The songs of a cut with what is known of each and how loud the film is, or why that is not known. Whoever asks waits no longer for it than
// for its shape; wait: as long as it takes.
export async function songsOfCut(tl, reader, { project, ears, loud = null, name, wait = false }) {
  let timer; const late = new Promise((go) => { if (!wait) timer = setTimeout(() => go({ why: 'the film is still being listened to: ask again in half a minute' }), SHAPE_MS); }); let film = { why: 'its film was not listened to' };
  try {
    try { if (loud) film = await Promise.race([loud(name), late]); } catch (e) { if (!(e instanceof Refusal)) throw e; film = { why: 'its film could not be read' }; }
    const heard = await songsHeard(tl, reader, { project, ears, loud: film.loud ?? null });
    // Where sounds begin in the seconds before a song, for whether one of them counts it in.
    const spans = film.begins ? beforeSongs(heard) : []; const begins = spans.length ? await Promise.race([film.begins(spans), late.then(() => null)]) : null;
    return { ...heard, loud: film.loud ?? null, why: film.why ?? null, begins };
  } finally { clearTimeout(timer); }
}

// What is heard and seen where one song of a cut gives way to another: { song_changes, checked }, for a version that is the list of a film made
// outside cut0 (cut0 kit used), beside what is wrong with that.
export async function songChangesOf(store, project, name, { reader, songs, loud = null }) {
  const tl = readSentFilmTimeline(store, project, { name, lists: true }); const at = songChanges(store, project, tl, reader, await songsOfCut(tl, reader, { project, ears: songs, loud, name }));
  return { song_changes: changesTold(at), checked: at.checked };
}

// cut: { name, parent, before_at, root, parts: [{ name, from_s, to_s, made }] } (film-cut.mjs playing), made being the versions that
// play what that part of the cut plays. shape: gives its shape as an agent reads it (film-shape-read.mjs), or null; loud: how loud it is
// along its length, { loud } or { why }.
export async function problemsOfCut(store, project, cut, { reader, limit = null, shape = null, songs = null, loud = null } = {}) {
  const { name, root } = cut;
  const seen = (cls) => reader.seen(project, cls ?? 'D');
  const tl = readSentFilmTimeline(store, project, { name, root, lists: true });
  const found = [];
  const add = ({ at_s = null, part = null, clips = [], id, ...p }) => found.push({
    blocking: !!p.blocking, source: p.source, check: p.check, ...(at_s === null ? {} : { at_s: Math.round(at_s * 100) / 100 }), ...(part ? { part } : {}), says: p.says, ...(clips.length ? { clips } : {}), ...(id ? { id } : {}),
  });

  // What is found in a version of a part is so in the cut that plays it, later by where the part starts.
  const parts = cut.parts.map((p) => {
    const version = p.made.find((id) => seen(store.getBranch(id)?.class)) ?? null;
    if (!version) return { ...p, version, checked: { cut: 'cut0 has not read its list as a version yet: only where its shots end was looked at' } };
    const own = problemsOf(store, project, version, { reader, inWords: false });
    // Those of the film are told once, for the whole of it: a version is held against the parts the film has now, and
    // what plays twice in a cut is what its own parts play.
    for (const x of own.problems.filter((y) => !OF_FILM.has(y.source) && !['duplicate_footage', 'clip_comes_back'].includes(y.check))) add({ ...x, part: p.name, at_s: x.at_s === undefined ? null : x.at_s + p.from_s });
    return { ...p, version, checked: own.checked };
  });
  const unknown = new Set(parts.filter((p) => !p.version).map((p) => p.name));
  if (unknown.size) for (const x of shotEndsInFilm(store, project, tl).found.filter((y) => unknown.has(y.part))) add({ source: 'cut', check: 'shot_ends', at_s: x.film_at_s, part: x.part, says: `${x.line[0].toUpperCase()}${x.line.slice(1)}.` });
  const checked = checkedIn(parts);
  // Their rules that nothing measures are said of the cut, and not of each of its parts.
  const words = unmeasured(store, project, reader); const ruled = checked['owner rules'];
  if (words) checked['owner rules'] = !ruled || ruled === 'checked' ? `in part: ${words}` : `${ruled}; ${words}`;

  // The same moment twice, in one part or in two.
  const { canonicalOf } = copyIndexOf(store, project);
  const uses = tl.shots.filter((s) => s.kind === 'pic' && s.asset && s.src_out_s > s.src_in_s && reader.shown({ asset: s.asset, in_s: s.src_in_s, out_s: s.src_out_s }))
    .map((s) => ({ part: s.part, asset: s.asset, key: canonicalOf.get(s.asset) ?? s.asset, row: s.row, source_in_s: round6(s.src_in_s), source_out_s: round6(s.src_out_s), film_in_s: s.film_in_s, film_out_s: s.film_out_s }));
  const again = findRepeats({ uses, store, project, reader, canonicalOf });
  for (const x of together(again.findings.filter((f) => f.occurrences))) {
    add({ blocking: again.findings.some((f) => f.key === x.key && f.blocking), source: 'cut', check: 'duplicate_footage', at_s: x.at[1].film_in_s, part: x.at[1].part, says: twiceSaid(x), clips: [x.at[0].asset] });
  }

  for (const x of comesAgain(shotsOfCut(tl).filter((s) => reader.shown({ asset: s.asset, in_s: s.in_s, out_s: s.out_s })), (id) => canonicalOf.get(id) ?? id, tl.voices)) add({ ...comesBack(x), part: x.at[1].part ?? null });

  const keeps = keptInFilm(store, project, tl, { agent: true, root });
  for (const x of keeps.lost) add({ blocking: true, source: 'kept shot', check: x.state === 'gone' ? 'kept_shot_gone' : 'kept_shot_shorter', part: null, says: `${x.line}${x.text ? ` The owner said: "${x.text}"` : ''}`, id: x.id });
  // The first minute of a film alone answers for nothing that comes after it.
  const ends = tl.first_minute ? Math.max(0, ...tl.shots.map((s) => s.film_out_s)) : Infinity;
  const laterThanIt = (x) => { const on = ends < Infinity ? parseNoteOrigin(store.getPrecedent(x.id)?.origin) : null; return !!on && (on.until ?? on.t) > ends; };
  for (const x of stretchesOf(store).inFilm(project, { root, name })) {
    if (x.state === 'whole' || !seen(x.private ? 'P' : 'D') || laterThanIt(x)) continue;
    add({ blocking: true, source: 'not to touch', check: 'stretch_changed', says: stretchLine(x, { shown: (r) => reader.shown(r) }), id: x.id });
  }

  // What they said of single moments before there was a cut: a no that it plays, or what they are not sure about, and a yes that no cut had.
  const { used, unsure, missed } = momentsIn(store, project, tl, { kept: keeps });
  const moment = (x, more) => { if (reader.shown({ asset: x.clip, in_s: x.in_s, out_s: x.out_s })) add({ source: 'moment', clips: [x.clip], id: x.id, ...more, says: `${more.says}${x.text ? `: "${x.text}"` : '.'}` }); };
  for (const x of used) moment(x, { check: 'no_used', at_s: x.at_s, part: x.part, says: `It uses ${momentWords(x)}, and they said no to that moment` });
  for (const x of unsure) moment(x, { check: 'unsure_used', at_s: x.at_s, part: x.part, says: `It uses ${momentWords(x)}, and they were not sure about that moment` });
  if (!tl.first_minute) for (const x of missed) moment(x, { check: 'yes_left_out', says: `They said yes to ${momentWords(x)}, and no cut has had it` });

  // How the scenes are told, as far as it is measured: waits, faces, the way to a laugh, a clip in two parts, a sentence without what comes of it.
  const scene = sceneProblems(store, project, tl, reader, { size: sizeOf(store, project, root) });
  for (const x of scene.found) add(x);
  checked.scene = scene.checked;

  // Its song, its parts and its story, where they are others than they agreed to: said, and for them to decide.
  for (const x of asAgreed(store, project, tl, { reader, root })) add({ source: 'agreed', part: x.at_s === undefined ? null : partAt(parts, x.at_s)?.name ?? null, ...x });
  checked.agreed = 'checked';

  // Taken back with a word to them of why is no fault: they have read it under their own words.
  const replies = repliesByNote(store, project);
  const back = undoneIn(store, project, { root, name, reader });
  if (back.unread) checked['what they asked for before'] = `not checked: the list of ${back.unread} does not say when each of its pieces plays, so what they said of a second cannot be held against it`;
  // A cut that is an earlier one again was gone back to: that is told, and holds nothing up.
  for (const x of unanswered(back.undone, [...replies].flatMap(([note, all]) => all.filter((r) => r.cut === name).map((r) => ({ note, text: r.text }))))) {
    add({ blocking: !back.back, source: 'owner note', check: 'asked_for_and_undone', at_s: x.at_s, part: x.part, says: x.line, clips: x.clip ? [x.clip.asset] : [], id: x.id });
  }

  // What they said and nobody answered yet, at its time where it was said of this cut, the newest first. What they said before the cut
  // before it was sent was of what has been cut again since, and would hide the rest: it is counted below, with where it is read.
  const open = [...notesOfProject(store, project, { status: 'open', reader }).notes].sort((a, b) => String(b.at).localeCompare(String(a.at)));
  const from = Date.parse(cut.before_at ?? ''); const lately = open.filter((n) => n.written_on?.cut === name || !(Date.parse(n.at) <= from)).slice(0, MOST_NOTES); const older = open.length - lately.length;
  for (const n of lately) {
    const on = n.written_on ?? null;
    const here = on?.cut === name && Number.isFinite(on.t_s) ? on.t_s : null;
    add({ source: 'owner note', check: 'unanswered_owner_note', at_s: here, part: here === null ? null : partAt(parts, here)?.name ?? null, says: `The owner said${on?.cut && here === null ? ` of ${on.cut}${on.at ? `, at ${on.at}` : ''}` : ''}, and nobody answered yet: "${n.text.length > 160 ? `${n.text.slice(0, 157).trimEnd()}...` : n.text}"`, id: n.id });
  }

  // Its songs: what is wrong with where they are cut, and what is heard and seen at each place where one gives way to another.
  let changes = [];
  if (songs) {
    const heard = await songsOfCut(tl, reader, { project, ears: songs, loud, name });
    const wrong = songProblems(tl, heard); for (const x of wrong.found) add(x); checked.songs = wrong.checked;
    const at = songChanges(store, project, tl, reader, heard); changes = changesTold(at); checked['song changes'] = at.checked;
  }

  // Of a film that was made outside cut0, whether each clip is as wide in it as it was filmed: looked at when its list was handed over (cut0 kit used).
  const wide = tl.dir ? widthsKept(tl.dir) : null;
  if (wide) {
    for (const x of wide.other) if (reader.shown({ asset: x.asset, in_s: x.in_s, out_s: x.out_s })) add({ source: 'cut', check: 'picture_width', at_s: x.at_s, part: partAt(parts, x.at_s)?.name ?? null, says: `The picture of ${x.asset} is ${widthWords(x.times)}.`, clips: [x.asset] });
    const less = wide.not_known + wide.no_file; const why = [wide.left && `${plural(wide.left, 'piece')} ${wide.left === 1 ? 'was' : 'were'} not looked at yet, and cut0 kit used goes on with ${wide.left === 1 ? 'it' : 'them'}`, less && `${plural(less, 'piece')} could not be held against ${less === 1 ? 'its clip' : 'their clips'}`].filter(Boolean); checked['picture widths'] = why.length ? `in part: ${why.join(', and ')}` : 'checked';
  }

  // What was measured and nobody asked to be otherwise.
  const measured = [];
  if (lately.length) measured.push(`What became of a sentence of theirs is said with the cut, and they read it under their own words: --replies of cut0 kit ${tl.parts.some(madeOutside) ? 'used' : 'send'}.`);
  if (older) measured.push(`${plural(older, 'older sentence')} of theirs ${older === 1 ? 'has' : 'have'} no answer either: cut0://notes/${project}?status=open.`);
  const all = together(again.measurements.overlaps);
  if (all.length && !again.rule_count) measured.push(...all.slice(0, MOST_TWICE).map(twiceSaid), ...(all.length > MOST_TWICE ? [`${all.length - MOST_TWICE} more moments are seen twice: cut0://repeats/${project}.`] : []));
  if (shape) {
    let timer;
    const late = new Promise((go) => { timer = setTimeout(() => go(null), SHAPE_MS); });
    try {
      const told = await Promise.race([shape(name), late]);
      checked.shape = told ? 'checked' : `not checked: the film is still being listened to, and it is at cut0://film-shape/${project}/${name} in a while`;
      measured.push(...(told?.said ?? []));
    } catch (e) {
      if (!(e instanceof Refusal)) throw e;
      checked.shape = `not checked: ${e.problems?.[0]?.fix ?? 'it could not be read'}`;
    } finally { clearTimeout(timer); }
  }

  // What the cut before it had and this one was to keep, as it was measured when it was made; and which of all that was found is in what is new.
  const was = asBeforeRead(root, name, { parts: cut.parts, shown: (r) => reader.shown(r) });
  if (was) { checked.as_before = was.measured ? 'checked' : `not checked: the movie of ${was.against} is gone, so only its lists were held against these`; measured.push(was.line); for (const p of was.problems) add({ blocking: true, source: 'as before', check: p.at_s === undefined ? 'longer_than_asked' : 'not_as_before', ...p }); for (const f of found) if (f.at_s !== undefined && was.spans.some(([a, b]) => f.at_s >= a - 0.05 && f.at_s < b)) f.new = true; }

  found.sort((a, b) => Number(b.blocking) - Number(a.blocking) || (a.at_s ?? Infinity) - (b.at_s ?? Infinity));
  const blocking = found.filter((f) => f.blocking).length;
  const by_check = {};
  for (const f of found) by_check[f.check] = (by_check[f.check] ?? 0) + 1;
  const missing = Object.entries(checked).filter(([, v]) => v.startsWith('not checked')).map(([k]) => k);
  return {
    uri: problemsAt(project, name), project, version: name, parts: parts.map(({ name: n, from_s, to_s, version }) => ({ name: n, from_s, to_s, version })), blocking, advisory: found.length - blocking, by_check, checked, measured,
    ...(cut.parent ? { changed: `cut0://sent-compare/${project}/${cut.parent}/${name}` } : {}), ...(was ? { as_before: was.told } : {}),
    ...(changes.length ? { song_changes: changes } : {}), problems: limit ? found.slice(0, limit) : found,
    line: `${name}: ${found.length ? `${plural(blocking, 'problem')} to put right first, ${found.length - blocking} more to look at${was && found.some((f) => f.new) ? `, ${found.filter((f) => f.new).length} of them in what is new since ${was.against}` : ''}` : 'no problem found'}${missing.length ? `. Not checked: ${missing.join(', ')}` : ''}${words ? inPart(checked, ['owner rules']) : ''}. Nothing here stops you: the owner decides.`,
  };
}
