// What is wrong with a version, for the agent that just saved it: a shot the owner keeps that it lost,
//
// Nothing is worked out here that cut0 does not work out already: the version is measured as every
// version is (version-results.mjs), its file is read as the followed folder is
// (work-folders/follower.mjs), and the answer is as an agent may read them: numbers and times of shots,
// no word of the file, no path, nothing of a clip held back from agents. A finding is advice; nothing is
// ever refused for it.
import { Refusal } from '../refusal.mjs';
import { FILM } from '../scenes.mjs';
import { checkWordsClass } from '../learning.mjs';
import { shotsOfVersion } from '../shots.mjs';
import { versionResultsOf } from '../version-results.mjs';
import { clock, listed, numbers, place, plural, round2, MOST_TITLE, safeWords } from './words.mjs';

// The most places one rule is told at, the rest counted.
const MOST_PLACES = 4;

export function createFaults({ store, graph, follows, news, carries }) {
  const { plain, quoted } = safeWords(carries);
  const q = { check: store.db.prepare('SELECT * FROM checks WHERE id = ?') };
  const results = versionResultsOf(store);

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
    if ((from && !reader.seen(from.project, from.class)) || !reader.seen(c.project, checkWordsClass(store.db, c))) return null;
    return JSON.parse(c.data).text ?? (from?.words?.kind === 'verbatim' ? from.words.text : null);
  };

  // The faults of one version, each { key, text }, the gravest first. end: the turn is ending, or a
  function of(project, branch, { end = false } = {}) {
    const reader = graph.reader();
    const b = store.getBranch(branch);
    if (!b || b.project !== project || !reader.seen(project, b.class)) return null;
    let record = null;
    try { record = results.measure(project, branch); } catch (e) { if (!(e instanceof Refusal)) throw e; }
    const say = news.names(project, reader);
    const out = [];
    const broke = (record?.rules ?? []).filter((r) => r.breaks > 0);
    let at = null;
    if (broke.some((r) => r.shots.length)) {
      try { at = new Map(shotsOfVersion(store, project, branch, { limit: 2000 }, reader).shots.map((s) => [s.index, s.film_in_s])); } catch (e) { if (!(e instanceof Refusal)) throw e; }
    }
    for (const { check, kept: r } of broke.filter((x) => x.kept)) {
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
    if (file?.missing.length) out.push({ key: 'missing', text: `${file.missing.length === 1 ? 'Shot' : 'Shots'} ${numbers(file.missing)} cannot be matched to a clip and a range cut0 has, so ${file.missing.length === 1 ? 'it was' : 'they were'} not measured.` });
    if (file?.no_why.length) out.push({ key: 'why', text: file.no_why.length === file.shots ? 'No shot gives a reason (its why).' : `No reason (why) is given for ${file.no_why.length === 1 ? 'shot' : 'shots'} ${numbers(file.no_why)}.` });
    if (end && file) {
      if (file.preview === 'none') out.push({ key: 'preview', text: `It has no preview movie beside its file${b.ranges.length ? ': the owner sees its clips one after the other, and nothing that only the movie has' : ', so the owner cannot play it'}.` });
      if (file.preview === 'failed') out.push({ key: 'preview', text: 'The preview movie beside its file cannot be played.' });
      if (file.movie?.findings) out.push({ key: 'movie', text: `The checks on its movie found ${plural(file.movie.findings, 'thing')} (${listed(Object.entries(file.movie.kinds).map(([k, n]) => `${plain(k)} ${n}`))}).` });
    }
    return {
      branch, scene: b.scene, state: file?.state ?? record?.state ?? null, time: file?.time ?? b.time, faults: out,
      // The version named once, above what is wrong with it.
      head: `${branch}${b.label ? ` (${b.author === 'owner' ? '' : "an agent's title: "}${quoted(b.label, MOST_TITLE)}${b.scene && b.scene !== FILM ? `, part ${b.scene}` : ''})` : ''}, saved ${clock(file?.time ?? b.time)}`,
      rules: record?.rule_count ?? 0,
    };
  }

  function unplaced(project) {
    const reader = graph.reader();
    const parts = store.sceneRows(project).filter((r) => r.status === 'live' && r.id !== FILM && reader.seen(project, r.class)).map((r) => quoted(r.name, 40));
    return `The file holds a version, but the part it names is not a part of this film, so it is not in the film yet.${parts.length ? ` Its parts are named ${listed(parts.length > 8 ? [...parts.slice(0, 8), `${parts.length - 8} more (cut0://story/${project})`] : parts)}.` : ' The film has no parts yet.'}`;
  }

  return { of, unplaced };
}
