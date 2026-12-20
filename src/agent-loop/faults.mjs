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
import { Refusal } from '../refusal.mjs';
import { FILM } from '../scenes.mjs';
import { checkWordsClass, inPart, keptWords, notMeasured } from '../learning.mjs';
import { shotsOfVersion } from '../shots.mjs';
import { continuityOf } from '../continuity.mjs';
import { OWNER_READER, speechAllowed } from '../continuity/context.mjs';
import { sharedMoment } from '../continuity/duplicates.mjs';
import { CHECKS } from '../continuity/same.mjs';
import { outstanding } from '../presence.mjs';
import { marksOf } from '../marks.mjs';
import { versionResultsOf } from '../version-results.mjs';
import { askInFile } from '../says-why.mjs';
import { clock, listed, numbers, place, plural, round2, MOST_TITLE, safeWords } from './words.mjs';

// The most places one rule is told at, the rest counted.
const MOST_PLACES = 4;
// Made runnable on the chat's own side (ask.mjs), which knows where cut0 is.
const USE_FOOTAGE = 'cut0 use --footage';
// The most one check of the film is told of, worst first, the rest counted.
const MOST_FOUND = 2;
// What the checks of the film find is a thing to know, by these names: with nothing else left, what was
// wrong is put right.
export const TO_KNOW = new Set(['twice', 'word', 'near', 'level', 'words']);

// What is told at a save, each by what tells one finding of it from another (continuity/same.mjs).
const spanOf = (r) => ({ from: r.source_in_s, to: r.source_out_s });
const bySame = {
  ...Object.fromEntries(['duplicate_footage', 'mid_word_cut', 'adjacent_same_moment', 'join_level_jump'].map((k) => [k, CHECKS[k].same])),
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

  // What the checks of the film find in a version (continuity.mjs), as a lane may read it: by check, only
  // what the version before did not have already (then; none to say all). Null when it may not read it.
  function found(project, b, reader, then) {
    const read = (branch, as) => aside(project, 'What the checks find in a version', () => continuityOf(store, project, { version: branch, reader: as, asks: true }));
    const fresh = (as, shown = () => true) => {
      const now = read(b.id, as);
      if (!now) return null;
      const was = then ? read(then, as) : null;
      return Object.fromEntries(Object.entries(bySame).map(([k, same]) => [k, now[k].filter((x) => shown(x) && !was?.[k].some((y) => same(x, y)))]));
    };
    const out = fresh(reader);
    // Cuts inside a word are told only when what is said is shared: else that there are some.
    if (out && !speechAllowed(reader, project, 'P')) {
      out.unsaid = fresh(OWNER_READER, (x) => !x.word_in_s || reader.shown({ asset: x.asset, in_s: x.clip.source_in_s, out_s: x.clip.source_out_s }))?.mid_word_cut.length ?? 0;
    }
    return out;
  }
  // The same in words, worst first: what and where, never that it is wrong.
  function foundWords(project, branch, c, say) {
    if (!c) return [];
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
    const { mid_word_cut: word, adjacent_same_moment: near, join_level_jump: level, same_words: words, unsaid = 0 } = c;
    const loud = [...level].sort((a, b) => b.abs_delta_lu - a.abs_delta_lu);
    return [
      twice.length ? { key: 'twice', text: `Shown twice: ${some(twice, all)}${meant ? ` ${meant} more in a stretch its file says is meant.` : ''}` }
        : meant ? { key: 'twice', text: `Shown twice in a stretch its file says is meant: ${plural(meant, 'moment')}.` } : null,
      word.length ? { key: 'word', text: `Cut inside a spoken word: ${some(word, (x) => `the ${x.edge === 'in' ? 'start' : 'end'} of ${shot(x.clip.shot, x.film_at_s)}`)}` } : null,
      unsaid ? { key: 'word', text: 'Something about its spoken words is left out here: the owner does not share what is said with agents.' } : null,
      near.length ? { key: 'near', text: `The same clip again ${near.some((x) => x.between) ? 'within a few shots' : 'in the next shot, at the same moment'}: ${some(near, (x) => `${shot(x.clips[0].shot, x.clips[0].film_in_s)} and ${shot(x.clips[1].shot, x.clips[1].film_in_s)}`)}` } : null,
      loud.length ? { key: 'level', text: `The sound changes at a cut: ${some(loud, (x) => `${x.delta_lu < 0 ? 'falls' : 'rises'} ${Math.round(x.abs_delta_lu)} dB at ${shot(x.shot, x.film_at_s)}`)}` } : null,
      words.length ? { key: 'words', text: `To look at, the same words in two clips, which may be two takes of one moment: ${some(words, (x) => listed(x.occurrences.map((o) => where(o, x.occurrences[0].scene))))}` } : null,
    ].filter(Boolean);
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
    const why = file ? askInFile({ line: file.line, shots: file.shots, missing: file.no_why, before: file.before }) : null;
    if (why) out.push({ key: 'why', text: why });
    if (end && file) {
      if (file.preview === 'none') out.push({ key: 'preview', text: `It has no preview movie beside its file${b.ranges.length ? ': the owner sees its clips one after the other, and nothing that only the movie has' : ', so the owner cannot play it'}.` });
      if (file.preview === 'failed') out.push({ key: 'preview', text: 'The preview movie beside its file cannot be played.' });
      if (file.movie?.findings) out.push({ key: 'movie', text: `The checks on its movie found ${plural(file.movie.findings, 'thing')} (${listed(Object.entries(file.movie.kinds).map(([k, n]) => `${plain(k)} ${n}`))}).` });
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

  // Edit lists cut0 found in a followed folder and shows nowhere, [{ name, why, loose }]: what each lacks, and
  // how it is seen. loose: it is an edit, and of no part the film has.
  function unread(project, lists) {
    const called = (of) => listed(of.length > 3 ? [...of.slice(0, 2).map((x) => quoted(x.name, 40)), `${of.length - 2} more`] : of.map((x) => quoted(x.name, 40)));
    const out = [];
    const unsure = lists.filter((x) => !x.loose);
    if (unsure.length) out.push(`cut0 does not show the edit list${unsure.length === 1 ? '' : 's'} ${called(unsure)} as a version: ${unsure.at(-1).why}. It reads a table with one row to a shot that names the clip, its start and its end in the clip in seconds, its place in the film and the reason (columns clip, in, out, rec_in, rec_out, why), or a version file. Saved so, it is in cut0 at once.`);
    const loose = lists.filter((x) => x.loose);
    const names = loose.length ? ownNames(project) : '';
    if (loose.length) out.push(`cut0 can read the edit list${loose.length === 1 ? '' : 's'} ${called(loose)}, but the film has no part of that name, so ${loose.length === 1 ? 'it is' : 'they are'} not shown. If ${loose.length === 1 ? 'it is' : 'one is'} for the person to see, name it for a part and a version, such as "ending-v2"${names ? `; the parts are ${names}` : ''}.`);
    return out.join('\n');
  }

  return { of, seen, unplaced, apart, unread };
}
