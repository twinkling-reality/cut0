// What is wrong with a version, for the agent that just saved it: a shot the owner keeps that it lost,
// a part they locked that it changes, a rule of theirs it breaks and at which times, what the checks of
// the film find in it that the version before did not have, the shots with no reason, and, once its turn
// is ending, a movie that is not there.
//
// Nothing is worked out here that cut0 does not work out already: the version is measured as every
// version is (version-results.mjs), its file is read as the followed folder is
// (work-folders/follower.mjs), and the answer is as an agent may read them: numbers and times of shots,
// no word of the file, no path, nothing of a clip held back from agents. A finding is advice; nothing is
// ever refused for it.
import fs from 'node:fs';
import { Refusal } from '../refusal.mjs';
import { FILM } from '../scenes.mjs';
import { checkWordsClass, inPart, keptWords, notMeasured } from '../learning.mjs';
import { shotsOfVersion } from '../shots.mjs';
import { continuityOf } from '../continuity.mjs';
import { OWNER_READER, speechAllowed } from '../continuity/context.mjs';
import { sharedMoment } from '../continuity/duplicates.mjs';
import { laughCutSays } from '../continuity/laughs-cut.mjs';
import { standingChecksFor } from '../continuity/rules.mjs';
import { CHECKS } from '../continuity/same.mjs';
import { endWords } from '../clip-cuts.mjs';
import { markWords } from '../clip-marks-told.mjs';
import { askedLine } from '../asks-out.mjs';
import { NEVER, atSeconds } from '../keep-out.mjs';
import { lineCutSays } from '../continuity/lines-cut.mjs';
import { outstanding } from '../presence.mjs';
import { marksOf } from '../marks.mjs';
import { keptInFilm } from '../kept-in-film.mjs';
import { momentsIn } from '../moments-said.mjs';
import { momentWords } from '../note-origin.mjs';
import { readSentFilmTimeline } from '../sent-films.mjs';
import { stretchLine, stretchesOf } from '../stretches.mjs';
import { undoneIn } from '../undone.mjs';
import { nextUseOf } from '../next-use.mjs';
import { listKey } from '../work-folders/version-file.mjs';
import { versionResultsOf } from '../version-results.mjs';
import { askInFile } from '../says-why.mjs';
import { SPEECH_AT } from '../speech-switch.mjs';
import { clock, listed, numbers, place, plural, round2, MOST_TITLE, safeWords } from './words.mjs';

// The most places one rule is told at, the rest counted.
const MOST_PLACES = 4;
// Made runnable on the chat's own side (ask.mjs), which knows where cut0 is.
const USE_FOOTAGE = 'cut0 use --footage';
// The most one check of the film is told of, worst first, the rest counted.
const MOST_FOUND = 2;
// Pieces that run into another shot are told one by one, each with where to end or start it instead.
const MOST_ENDS = 8;
// Clips that are to stay out of the film are told one by one as well.
const MOST_OUT = 8;
// The checks that are told with no rule of the owner's: what was counted, or a question, and no verdict on the cut.
const UNRULED = new Set(['asked_out', 'kept_out', 'laughs_cut', 'lines_cut', 'same_words', 'shot_ends', 'put_on']);
// Things that were put on the footage before it came here, each told once with the clip it is on.
const MOST_PUT_ON = 4;
const MOST_UNSENT = 3;
// What the checks of the film find is a thing to know, by these names: with nothing else left, what was
// wrong is put right.
export const TO_KNOW = new Set(['twice', 'word', 'near', 'level', 'words', 'stands', 'hole', 'ends', 'ends yet', 'put on', 'asks out', 'ask first', 'line', 'laugh']);

// A file by its one place on this Mac, however a folder above it is named.
const whole = (file) => { try { return fs.realpathSync(file); } catch { return file; } };

// What is told at a save, each by what tells one finding of it from another (continuity/same.mjs).
const spanOf = (r) => ({ from: r.source_in_s, to: r.source_out_s });
const bySame = {
  ...Object.fromEntries(['duplicate_footage', 'mid_word_cut', 'adjacent_same_moment', 'join_level_jump', 'shot_ends'].map((k) => [k, CHECKS[k].same])),
  // Asked at every version that has it, until the person has said (asks-out.mjs).
  asked_out: () => false,
  // What is never to be used is said for as long as it is in there, and what the person is asked about first once (keep-out.mjs).
  kept_out: (a, b) => a.limit !== NEVER && a.limit === b.limit && a.asset === b.asset && a.in_s === b.in_s && a.out_s === b.out_s,
  laughs_cut: (a, b) => a.asset === b.asset && a.edge === b.edge && a.what === b.what && Math.abs(a.to_s - b.to_s) < 0.5,
  lines_cut: (a, b) => a.asset === b.asset && a.edge === b.edge && a.not_heard === b.not_heard,
  put_on: (a, b) => a.asset === b.asset && a.what === b.what && a.where === b.where,
  same_words: (a, b) => [0, 1].every((i) => a.occurrences[i].asset === b.occurrences[i].asset && !!sharedMoment(spanOf(a.occurrences[i]), spanOf(b.occurrences[i]))),
};

export function createFaults({ store, graph, follows, news, carries, aside }) {
  const { plain, quoted } = safeWords(carries);
  const q = { check: store.db.prepare('SELECT * FROM checks WHERE id = ?') };
  const results = versionResultsOf(store);
  const marks = marksOf(store);

  // Where shots stand in the version: "shot 3 (0:04.2)". at: when each starts, or null when not known.
  function places(shots, at) {
    const shown = shots.slice(0, MOST_PLACES).map((n) => `shot ${n}${at?.has(n) ? ` (${place(at.get(n))})` : ''}`);
    return listed(shots.length > MOST_PLACES ? [...shown, `${shots.length - MOST_PLACES} more`] : shown);
  }
  const rulesWords = (project, id) => {
    const c = q.check.get(id);
    if (!c) return null;
    const from = c.precedent ? store.getPrecedent(c.precedent) : null;
    const reader = graph.reader();
    if ((from && !reader.ruleSeen(from.project, from.class)) || !reader.ruleSeen(c.project, checkWordsClass(store.db, c))) return null;
    // What it rests on may stay in another film while the rule itself reaches this one.
    return JSON.parse(c.data).text ?? (from?.words?.kind === 'verbatim' && graph.ruleSeen(from) ? from.words.text : null);
  };

  // What the owner's standing rules find in a version (continuity.mjs), as a lane may read it:
  // never calls an unruled measurement a problem. Only measurements backed by a standing owner check
  // are returned, and only those new since `then`.
  function found(project, b, reader, then) {
    const standing = standingChecksFor(store, project, reader);
    const hasMeasure = (m) => standing.some((c) => c.measure === m);
    const read = (branch, as) => aside(project, 'What the checks find in a version', () => continuityOf(store, project, { version: branch, reader: as, asks: true }));
    const fresh = (as, shown = () => true) => {
      const now = read(b.id, as);
      if (!now) return null;
      const was = then ? read(then, as) : null;
      const ruleOnly = (k, list) => {
        if (UNRULED.has(k)) return list;
        const mapMeasure = { duplicate_footage: 'footage.repeat', mid_word_cut: 'word.cut', adjacent_same_moment: 'clip.adjacent', join_level_jump: 'sound.level_jump' };
        if (!hasMeasure(mapMeasure[k])) return [];
        const active = new Set((now.findings ?? []).filter((f) => (f.check ?? f.kind) === k).map((f) => JSON.stringify(f.ranges ?? f.detail ?? f.at_s ?? null)));
        if (active.size) return list;
        if (k === 'duplicate_footage') return list.filter((x) => !!x.meant);
        return [];
      };
      return Object.fromEntries(Object.entries(bySame).map(([k, same]) => [k, ruleOnly(k, now[k]).filter((x) => shown(x) && !was?.[k].some((y) => same(x, y)))]));
    };
    const out = fresh(reader);
    if (out) out.shots_unread = read(b.id, reader)?.shots_unread?.waiting ?? 0;
    // Cuts inside a word are mentioned only when the owner has a standing word.cut rule AND speech is unshared.
    if (out && !speechAllowed(reader, project, 'P') && hasMeasure('word.cut')) {
      out.unsaid = fresh(OWNER_READER, (x) => !x.word_in_s || reader.shown({ asset: x.asset, in_s: x.clip.source_in_s, out_s: x.clip.source_out_s }))?.mid_word_cut.length ?? 0;
    }
    return out;
  }
  // The same in words, worst first: what and where, never that it is wrong.
  function foundWords(project, branch, c, say) {
    if (!c) return [];
    const here = store.getBranch(branch)?.scene ?? null;
    const shot = (n, at) => `${n ? `shot ${n}` : 'a shot'} (${place(at)})`;
    const some = (list, words) => {
      const left = list.length - MOST_FOUND;
      return `${list.slice(0, MOST_FOUND).map(words).join('; ')}${left > 0 ? `; and ${left} more: cut0://continuity/${project}?version=${branch}` : ''}.`;
    };
    const span = (x) => `${round2(x.in_s)} to ${round2(x.out_s)} s of`;
    const where = (o, part) => (o.scene !== part ? `${say.part(o.scene)} (${place(o.part_in_s)})` : o.inside_piece ? `a rendered piece (${place(o.part_in_s)})` : shot(o.shot, o.part_in_s));
    const all = (x) => { const at = x.occurrences.slice(0, MOST_PLACES).map((o) => where(o, x.scenes[0])); return `${span(x.overlap)} ${x.asset} in ${listed(x.times > at.length ? [...at, `${x.times - at.length} more places`] : at)}`; };
    // What its file says is meant is counted, not told: meant is also what a file lists as changed.
    const twice = c.duplicate_footage.filter((x) => !x.meant);
    const meant = c.duplicate_footage.filter((x) => x.meant?.by === 'version').length;
    const { mid_word_cut: word, adjacent_same_moment: near, join_level_jump: level, same_words: words, shot_ends: ends, shots_unread: yet = 0, put_on: put = [], asked_out: out = [], kept_out: shut = [], lines_cut: lines = [], laughs_cut: laughs = [], unsaid = 0 } = c;
    const loud = [...level].sort((a, b) => b.abs_delta_lu - a.abs_delta_lu);
    const seen = (x) => `${x.shots.length === 1 ? 'It is' : 'They are'} ${listed([...x.shots.slice(0, MOST_PLACES).map((o) => where(o, x.shots[0].scene)), ...(x.shots.length > MOST_PLACES ? [`${x.shots.length - MOST_PLACES} more`] : [])])}.`;
    const stays = (key, head, limit) => { const l = shut.filter((x) => (x.limit === NEVER) === (limit === NEVER)); return l.length ? { key, text: `${head}: ${l.slice(0, MOST_OUT).map((x) => `${x.asset}${atSeconds({ ...x, whole: x.in_s === undefined })}${x.why ? ` (${quoted(x.why, 90)})` : ''}, in ${listed([...x.shots.slice(0, MOST_PLACES).map((o) => where(o, x.shots[0].scene)), ...(x.shots.length > MOST_PLACES ? [`${x.shots.length - MOST_PLACES} more`] : [])])}`).join('; ')}${l.length > MOST_OUT ? `; and ${l.length - MOST_OUT} more: cut0://continuity/${project}?version=${branch}` : ''}.` } : null; };
    return [
      stays('kept out', 'Never to be used in this film, and it is in it', NEVER), stays('ask first', 'Only to be used once the person was asked', null),
      out.length ? { key: 'asks out', text: askedLine(out.map((x) => ({ clip: x.asset, ...x })), { seen }) } : null,
      ends.length ? { key: 'ends', text: `${ends.length === 1 ? 'One piece has' : `${ends.length} pieces have`} a few frames of another shot of the same clip (times and frames of the clip): ${ends.slice(0, MOST_ENDS).map((x) => `${x.scene && here && x.scene !== here ? `in ${say.part(x.scene)}, ` : ''}${shot(x.shot, x.part_at_s ?? x.film_at_s)} ${endWords(x.detail, { short: true })}`).join('; ')}${ends.length > MOST_ENDS ? `; and ${ends.length - MOST_ENDS} more: cut0://continuity/${project}?version=${branch}` : ''}.` } : null,
      yet ? { key: 'ends yet', text: `Not known yet for ${plural(yet, 'clip')} of it: whether a piece runs into the next shot. cut0 is still reading where the shots end inside ${yet === 1 ? 'it' : 'them'}.` } : null,
      twice.length ? { key: 'twice', text: `Shown twice: ${some(twice, all)}${meant ? ` ${meant} more in a stretch its file says is meant.` : ''}` }
        : meant ? { key: 'twice', text: `Shown twice in a stretch its file says is meant: ${plural(meant, 'moment')}.` } : null,
      word.length ? { key: 'word', text: `Cut inside a spoken word: ${some(word, (x) => `the ${x.edge === 'in' ? 'start' : 'end'} of ${shot(x.clip.shot, x.film_at_s)}${x.voice ? ' (a voice, no word of it understood)' : ''}`)}` } : null,
      unsaid ? { key: 'word', text: `Something about its spoken words is left out here: the owner does not share what is said with agents. ${SPEECH_AT}` } : null,
      lines.length ? { key: 'line', text: `Cut inside what somebody says, to know and no fault if it is meant: ${some(lines, (x) => lineCutSays(x, shot(x.clip.shot, x.film_at_s)))}` } : null,
      laughs.length ? { key: 'laugh', text: `Cut off while they laugh or before an answer, to look at and no fault if it is meant: ${some(laughs, (x) => laughCutSays(x, shot(x.clip.shot, x.film_at_s)))}` } : null,
      near.length ? { key: 'near', text: `The same clip again ${near.some((x) => x.between) ? 'within a few shots' : 'in the next shot, at the same moment'}: ${some(near, (x) => `${shot(x.clips[0].shot, x.clips[0].film_in_s)} and ${shot(x.clips[1].shot, x.clips[1].film_in_s)}`)}` } : null,
      loud.length ? { key: 'level', text: `The sound changes at a cut: ${some(loud, (x) => `${x.delta_lu < 0 ? 'falls' : 'rises'} ${Math.round(x.abs_delta_lu)} dB at ${shot(x.shot, x.film_at_s)}`)}` } : null,
      put.length ? { key: 'put on', text: `Put on its footage before it came here, to know and no fault (times of the clip): ${put.slice(0, MOST_PUT_ON).map((x) => `${x.asset} has ${markWords(x)}, seen in ${listed([...x.shots.slice(0, MOST_PLACES).map((o) => where(o, x.shots[0].scene)), ...(x.shots.length > MOST_PLACES ? [`${x.shots.length - MOST_PLACES} more`] : [])])}`).join('; ')}${put.length > MOST_PUT_ON ? `; and ${put.length - MOST_PUT_ON} more, each with its clip: cut0://asset/<id>` : ''}.` } : null,
      words.length ? { key: 'words', text: `To look at, the same words in two clips, which may be two takes of one moment: ${some(words, (x) => listed(x.occurrences.map((o) => where(o, x.occurrences[0].scene))))}` } : null,
    ].filter(Boolean);
  }

  // What they said in the chat of a cut, held against the version: a stretch not to be touched (stretches.mjs), and, for a
  // list the film is made of now, a shot to keep that no part of the film has any more (kept-in-film.mjs), a moment it plays that
  // they said no to (moments-said.mjs), and what they asked for that the newest cut has and this list has not (undone.mjs).
  function saidStays(project, b, reader) {
    const from = follows?.fileOf?.(project, b.id) ?? null;
    const names = [from?.part, b.scene && store.sceneRow(project, b.scene)?.name, b.scene].filter(Boolean);
    const seen = (x) => reader.seen(project, x.private ? 'P' : 'D');
    const all = stretchesOf(store).inVersion(project, b.id, { file: from?.file, names });
    const line = (x) => stretchLine(x, { plain, quoted, shown: reader.shown, words: seen(x) });
    const out = all.filter((x) => x.state === 'touched').map((x) => ({ key: x.id, text: line(x) }));
    const stands = all.map((x) => (x.state === 'whole' ? line(x) : null)).filter(Boolean);
    if (stands.length) out.push({ key: 'stands', text: stands.join(' ') });
    if (!from) return out;
    // As it is now, which is no cut that was sent.
    const film = readSentFilmTimeline(store, project, { working: true, lists: true });
    if (!film.parts.some((p) => p.list && whole(p.list) === whole(from.file))) return out;
    const mine = new Set(names.map(listKey)); const now = { ...film, name: null }; const kept = keptInFilm(store, project, now, { agent: true });
    for (const x of kept.lost) if (x.said?.includes(x.id) && x.was && mine.has(listKey(x.was.part))) out.push({ key: x.id, text: `${x.id}: ${plain(x.line)}${x.text ? ` ${x.by ? 'An agent put it so' : 'In their words'}: ${quoted(x.text, 80)}` : ''}` });
    for (const x of momentsIn(store, project, now, { kept }).used) if (mine.has(listKey(x.part)) && reader.shown({ asset: x.clip, in_s: x.in_s, out_s: x.out_s })) out.push({ key: x.id, text: `${x.id}: It plays ${momentWords(x)}, and they said no to that moment${x.text ? `: ${quoted(x.text, 80)}` : '.'}` });
    for (const x of undoneIn(store, project, { reader, plain, quoted }).undone) if (x.part && mine.has(listKey(x.part))) out.push({ key: `undone ${x.id}`, text: x.line });
    return out;
  }

  // The faults of one version, each { key, text }, the gravest first. end: the turn is ending, or a
  // person asks, so what a later step would have put right is said too (a movie, what is in it). all: what
  // the version before had already is said too. lane: whose work it is.
  function of(project, branch, { end = false, all = false, lane = null } = {}) {
    const reader = graph.reader();
    const b = store.getBranch(branch);
    if (!b || b.project !== project || !reader.seen(project, b.class)) return null;
    let record = null;
    try { record = results.toldTo(results.measure(project, branch), reader, project); } catch (e) { if (!(e instanceof Refusal)) throw e; }
    const say = news.names(project, reader);
    const out = [];
    const broke = (record?.rules ?? []).filter((r) => r.breaks > 0);
    let at = null;
    if (broke.some((r) => r.shots.length)) {
      try { at = new Map(shotsOfVersion(store, project, branch, { limit: 2000 }, reader).shots.map((s) => [s.index, s.film_in_s])); } catch (e) { if (!(e instanceof Refusal)) throw e; }
    }
    out.push(...aside(project, 'What they said to keep', () => saidStays(project, b, reader)) ?? []);
    const gone = broke.filter((x) => x.kept?.moment);
    if (gone.length) out.push({ key: `moments ${gone.map((x) => x.check).join(' ')}`, text: marks.lostLine(gone.map((x) => x.kept), reader) });
    const down = marks.outLine(project, branch, reader);
    if (down) out.push({ key: 'moments turned down', text: down });
    for (const { check, kept: r } of broke.filter((x) => x.kept && !x.kept.moment)) {
      if (!reader.shown({ asset: r.clip, in_s: r.in_s, out_s: r.out_s })) { out.push({ key: check, text: `${check}: a shot the owner keeps, of a clip they hold back from agents, is ${r.state === 'gone' ? 'missing' : 'cut short'} here.` }); continue; }
      const span = `${round2(r.in_s)} to ${round2(r.out_s)} s of ${r.clip}`;
      const stood = r.stood ? ` It was shot ${r.stood.shot} of ${r.stood.version}${r.stood.version === branch ? ' before this save' : ''}.` : '';
      const lost = listed([r.lost_start_s ? `${round2(r.lost_start_s)} s at its start` : null, r.lost_end_s ? `${round2(r.lost_end_s)} s at its end` : null].filter(Boolean));
      out.push({
        key: check,
        text: r.state === 'gone' ? `${check}: a shot the owner keeps is gone, ${span}.${stood}`
          : `${check}: a shot the owner keeps is cut short, ${span}. Shot ${r.shot}${at?.has(r.shot) ? ` (${place(at.get(r.shot))})` : ''} loses ${lost || 'some of it'}.`,
      });
    }
    for (const { check, locked: r } of broke.filter((x) => x.locked)) {
      const scene = JSON.parse(q.check.get(check)?.data ?? '{}').condition?.scene ?? b.scene;
      const did = [r.removed ? `drops ${r.removed}` : null, r.trimmed ? `trims ${r.trimmed}` : null, r.moved ? `moves ${r.moved}` : null, r.adjusted ? `shows ${r.adjusted} in another way` : null, r.added ? `adds ${r.added}` : null].filter(Boolean);
      out.push({ key: check, text: `${check}: ${say.part(scene)}, is locked as it stands in ${r.version}; this version changes it${did.length ? `: of its shots it ${listed(did)}` : ''}.` });
    }
    for (const r of broke.filter((x) => !x.kept && !x.locked)) {
      const words = rulesWords(project, r.check);
      const what = words ? `the owner's rule ${quoted(words, 160)}` : `the owner's rule (${plain(r.says)})`;
      out.push({ key: r.check, text: `${r.check}: ${what} is broken${r.shots.length ? ` at ${places(r.shots, at)}` : r.breaks > 1 ? ` ${r.breaks} times` : ''}.` });
    }
    const file = follows?.said?.(project, branch) ?? null;
    if (file?.kept) {
      const [at, asks] = [file.kept.at, file.kept.asks].map((id) => store.sceneRow(project, id)).map((r) => (reader.seen(project, r.class) ? quoted(r.name, 40) : null));
      out.push({ key: 'kept', text: `It stays in ${at ? `the part ${at}` : 'its part'}, as the person has said something there: only they can put that together with ${asks ? `${asks}, ` : ''}the part its file names now.` });
    }
    // While cut0 still looks through a folder it was given, the clip may be in there.
    const coming = !!file?.missing.length && store.folders(project).some((f) => ['queued', 'running'].includes(store.jobFor('scan', f.path, project)?.status));
    const lacks = file?.missing.length ? `${file.missing.length === 1 ? 'Shot' : 'Shots'} ${numbers(file.missing)} cannot be matched to a clip and a range cut0 has` : '';
    if (coming) out.push({ key: 'missing yet', text: `${lacks} yet: it is still finding the clips in the footage it was given, and matches them by itself.` });
    else if (lacks) out.push({ key: 'missing', text: `${lacks}, so ${file.missing.length === 1 ? 'it was' : 'they were'} not measured. When the clips are in a folder cut0 has not read in, ${USE_FOOTAGE} <that folder> asks the person, once.` });
    const finds = foundWords(project, branch, found(project, b, { ...reader, lane }, all ? null : file ? file.before : b.parent), say);
    out.push(...finds.filter((f) => f.key !== 'words'));
    // Where nothing is seen between two shots, which may be meant, and what could stand there.
    const hole = file ? aside(project, 'What could fill a hole', () => nextUseOf(store, project, { ...reader, lane }).holes(branch, all ? null : file.before)) : null;
    if (hole) out.push({ key: 'hole', text: hole });
    const why = file ? askInFile({ line: file.line, empty: file.empty ?? null, shots: file.shots, missing: file.no_why, before: file.before, format: file.format ?? 'json', reasonColumn: file.reason_column ?? 'note' }) : null;
    if (why) out.push({ key: 'why', text: why });
    if (end && file) {
      if (file.preview === 'none') out.push({ key: 'preview', text: `It has no preview movie beside its file${b.ranges.length ? ': the owner sees its clips one after the other, and nothing that only the movie has' : ', so the owner cannot play it'}.` });
      if (file.preview === 'failed') out.push({ key: 'preview', text: 'The preview movie beside its file cannot be played.' });
      // Movie checks only fail when a standing owner rule covers them (export.black / export.silence / cut.beat / sound.level_jump).
      if (file.movie?.findings) {
        const standing = standingChecksFor(store, project, reader);
        const movieMeasures = new Set(standing.map((c) => c.measure));
        const kindMap = { black_frames: 'export.black', silent_stretch: 'export.silence', off_beat_cut: 'cut.beat', loudness_jump: 'sound.level_jump', fade_in_speech: 'word.cut', music_stops_early: 'export.silence' };
        const ruledKinds = Object.entries(file.movie.kinds ?? {}).filter(([k, n]) => n > 0 && movieMeasures.has(kindMap[k]));
        const ruledN = ruledKinds.reduce((s, [, n]) => s + n, 0);
        if (ruledN > 0) out.push({ key: 'movie', text: `The owner's movie rules failed ${plural(ruledN, 'time')} (${listed(ruledKinds.map(([k, n]) => `${plain(k)} ${n}`))}).` });
      }
    }
    // Two takes of one moment are a question, and no fault: after what is missing.
    out.push(...finds.filter((f) => f.key === 'words'));
    return {
      branch, scene: b.scene, state: file?.state ?? record?.state ?? null, time: file?.time ?? b.time, faults: out,
      // The version named once, above what is wrong with it.
      head: `${branch}${b.label ? ` (${b.author === 'owner' ? '' : "an agent's title: "}${quoted(b.label, MOST_TITLE)}${b.scene && b.scene !== FILM ? `, part ${b.scene}` : ''})` : ''}, saved ${clock(file?.time ?? b.time)}`,
      // How many of the owner's rules it was measured against, how many could not be told of it, and what is said of
      // those that were kept in the part of it that was read.
      rules: (record?.rules ?? []).filter((r) => !notMeasured(r)).length, unmeasured: (record?.rules ?? []).filter(notMeasured).length,
      in_part: (record?.rules ?? []).filter(inPart).map((r) => `${r.check} (${plain(r.says)}): ${keptWords(r)}`),
    };
  }

  // Who and what stands out in a version (presence.mjs): counted, no fault. Null when nothing does, or the
  // owner has it off.
  function seen(project, branch) {
    return aside(project, 'Who and what stands out in a version', () => outstanding(store, project, branch, graph.reader(), { safe: plain }).map((x) => x.text).join(' ')) || null;
  }

  // The names of the film's own parts a version can stand in: none that was made for a file, and none
  // made of other parts.
  function ownNames(project) {
    const reader = graph.reader();
    const rows = store.sceneRows(project).filter((r) => r.status === 'live' && r.id !== FILM);
    const forFiles = store.scenesForFiles(project);
    const names = rows.filter((r) => reader.seen(project, r.class) && !forFiles.has(r.id) && !rows.some((x) => x.parent === r.id)).map((r) => quoted(r.name, 40));
    return names.length ? listed(names.length > 8 ? [...names.slice(0, 8), `${names.length - 8} more (cut0://story/${project})`] : names) : '';
  }
  // A file that holds a version whose part is not one of the film's, and that got none made for it: the
  // names that are. saved: how many such files its script saved, where no step named them.
  function unplaced(project, saved = 0) {
    const names = ownNames(project);
    const says = saved > 1 ? `${saved} files you saved hold versions, but the parts they name are not parts of this film, so they are not in the film yet.`
      : `${saved ? 'A file you saved' : 'The file'} holds a version, but the part it names is not a part of this film, so it is not in the film yet.`;
    return `${says}${names ? ` Its parts are named ${names}.` : ''}`;
  }
  // Those of these versions that stand in a part made for them, beside the parts the film has: where they
  // are shown, and how they get into another. Null where nothing is to be said. part: the parts it is about.
  function apart(project, branches) {
    const at = [...new Set(branches.map((b) => store.getBranch(b)?.scene))].map((id) => id && store.sceneRow(project, id)).filter((r) => r?.status === 'live' && graph.reader().seen(project, r.class) && store.sceneForFiles(project, r.id));
    const names = at.length ? ownNames(project) : '';
    return names ? {
      parts: at.map((r) => r.id),
      text: `No part of the film can take the version by the name in your file, so cut0 shows it in a new one, ${listed(at.map((r) => quoted(r.name, 40)))}, after the others. If it belongs in one the film has, name that one in the file, save it, and it moves there: ${names}.`,
    } : null;
  }

  // Edit lists cut0 found in a followed folder and shows nowhere, [{ name, why, loose }]: what each lacks.
  // Never tells an agent to rewrite the owner's working format to suit cut0.
  function unread(project, lists) {
    const called = (of) => listed(of.length > 3 ? [...of.slice(0, 2).map((x) => quoted(x.name, 40)), `${of.length - 2} more`] : of.map((x) => quoted(x.name, 40)));
    const out = [];
    const unsure = lists.filter((x) => !x.loose);
    if (unsure.length) out.push(`cut0 skipped ${called(unsure)} (${unsure.at(-1).why}). If it is a working format, describe it in the project format descriptor; if it is a backup/scratch file, mark it ignored.`);
    const loose = lists.filter((x) => x.loose);
    const names = loose.length ? ownNames(project) : '';
    if (loose.length) out.push(`cut0 read ${called(loose)}, which does not match a known part${names ? ` (${names})` : ''}. If it belongs to a part, link it in the project format descriptor, or ignore it if it is scratch.`);
    return out.join('\n');
  }

  // Finished films nobody was sent: named, the newest first, and no more than a few.
  const unsent = (films) => (films.length ? `Finished films in the renders folder that were never sent to the person: ${listed([...films.slice(0, MOST_UNSENT).map((x) => `${quoted(x.name, 40)} (${clock(x.time)})`), ...(films.length > MOST_UNSENT ? [`${films.length - MOST_UNSENT} more`] : [])])}. cut0 has none of them. Tell the person which of them still counts, if one does.` : '');

  return { of, seen, unplaced, apart, unread, unsent };
}
