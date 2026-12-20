// What is wrong with one version, in one list: what must be put right first, then the rest, each in
// order of time and each with the check it came from. The cut checks, the critic, the finished movie,
// the edit table, the owner's rules and kept shots, the owner's notes and taste each find their own;
// this is where they are put together, so an agent asks once and the answers cannot disagree.
// checked says of each source whether it ran: a source that could not is never read as "nothing wrong".
import { Refusal } from './refusal.mjs';
import { reviewVersion } from './critic.mjs';
import { readExportChecks } from './export-checks.mjs';
import { editTableOfVersion } from './edit-table.mjs';
import { evaluateTasteRules } from './taste-rules.mjs';
import { versionResultsOf } from './version-results.mjs';
import { fitList } from './read-budget.mjs';

const round2 = (x) => Math.round(Number(x) * 100) / 100;
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
// The movie's findings that the cut checks do not say already.
const OF_MOVIE = new Set(['silent_stretch', 'black_frames', 'fade_in_speech', 'music_stops_early']);
const MOVIE_MUST = new Set(['silent_stretch', 'black_frames']);
// Names two sources have for one fault, so that it is told once, by the first.
const ONE_FAULT = { clip_used_twice: 'twice', duplicate_footage: 'twice', unintended_gap: 'gap', gap: 'gap', black_frames: 'gap', song_fade_cut: 'music_end', music_stops_early: 'music_end', mid_word_cut: 'word', fade_in_speech: 'word', speech_fade: 'word' };

export const problemsAt = (project, version) => `cut0://problems/${project}/${version}`;

export function problemsOf(store, project, version, { reader, limit = null } = {}) {
  const found = [];
  const checked = {};
  const told = new Map();
  const add = (p) => {
    const at = p.at_s === null || p.at_s === undefined || !Number.isFinite(Number(p.at_s)) ? null : round2(p.at_s);
    const one = ONE_FAULT[p.check] && at !== null ? `${ONE_FAULT[p.check]}\0${Math.round(at * 10)}` : null;
    const before = one ? told.get(one) : null;
    // Told by the first that says it, unless only the later one says that it has to be mended.
    if (before && before.source !== p.source && (found[before.n].blocking || !p.blocking)) return;
    const n = before && before.source !== p.source ? before.n : found.length;
    if (one) told.set(one, { source: p.source, n });
    found.splice(n, n === found.length ? 0 : 1, { blocking: !!p.blocking, source: p.source, check: p.check, ...(at === null ? {} : { at_s: at }), says: String(p.says ?? p.check), ...(p.clips?.length ? { clips: p.clips } : {}), ...(p.id ? { id: p.id } : {}) });
  };

  // The cut, the reference videos and the open notes. An unknown version is refused here.
  const review = reviewVersion(store, project, version, { reader });
  for (const f of review.findings) {
    const source = f.source === 'note' ? 'owner note' : f.source === 'reference' ? 'reference' : 'cut';
    add({ blocking: f.severity === 'blocking', source, check: f.kind, at_s: f.at_s ?? f.ranges?.[1]?.film_in_s ?? f.ranges?.[0]?.film_in_s ?? f.pin?.film_s ?? null, says: f.summary, clips: [...new Set((f.ranges ?? []).map((r) => r.asset).filter(Boolean))], id: f.note });
  }
  checked.cut = 'checked';

  const ask = (name, fn) => {
    try { checked[name] = fn() ?? 'checked'; } catch (e) {
      if (!(e instanceof Refusal)) throw e;
      checked[name] = `not checked: ${e.problems?.[0]?.fix ?? 'it could not be read'}`;
    }
  };
  ask('movie', () => {
    const m = readExportChecks(store, project, { version }, reader);
    for (const f of m.findings.filter((x) => OF_MOVIE.has(x.kind))) add({ blocking: MOVIE_MUST.has(f.kind), source: 'movie', check: f.kind, at_s: f.at_s, says: f.sentence });
    return m.measured_file ? 'checked' : `not checked: ${m.movie?.status === 'pending' ? 'its movie is being measured' : m.movie?.status === 'failed' ? 'its movie could not be measured' : 'cut0 has no finished movie of it'}`;
  });
  ask('edit table', () => {
    const t = editTableOfVersion(store, project, version, reader);
    const fps = Number(t.fps);
    const atOf = (row) => { const r = t.rows.find((x) => x.row === row); return r && fps > 0 ? r.rec_in / fps : null; };
    for (const [list, blocking] of [[t.checks.faults, true], [t.checks.warnings, false]]) {
      for (const f of list ?? []) add({ blocking, source: 'edit table', check: f.check, at_s: atOf(f.row), says: f.message });
    }
    return t.missing_shots ? `in part: cut0 cannot read ${t.missing_shots} of its shots`
      : t.checks.notes?.some((n) => n.check === 'no_frame_rate') ? 'in part: there is no frame rate, so the frame checks did not run' : null;
  });
  ask('owner rules', () => {
    const list = versionResultsOf(store).warnings(project, version, reader);
    if (!list) return 'not checked yet';
    for (const w of list.filter((x) => !x.taste)) add({ blocking: true, source: w.kept ? 'kept shot' : w.locked ? 'locked part' : 'owner rule', check: w.measure ?? w.check, says: w.line, id: w.check });
    const left = versionResultsOf(store).unmeasuredIn(project, version, reader);
    return left ? `in part: ${left} of them could not be measured on every shot` : null;
  });
  ask('taste', () => {
    const t = evaluateTasteRules(store, project, version, reader);
    for (const w of t.warnings) add({ blocking: false, source: w.standing ? 'taste' : 'taste suggestion', check: w.measure, at_s: w.at_s, says: w.sentence });
    const left = t.rules.filter((r) => r.unmeasured).length;
    return left ? `in part: ${left} of them could not be measured on every shot` : null;
  });

  found.sort((a, b) => Number(b.blocking) - Number(a.blocking) || (a.at_s ?? Infinity) - (b.at_s ?? Infinity));
  const blocking = found.filter((f) => f.blocking).length;
  const by_check = {};
  for (const f of found) by_check[f.check] = (by_check[f.check] ?? 0) + 1;
  const missing = Object.entries(checked).filter(([, v]) => v.startsWith('not checked')).map(([k]) => k);
  const out = {
    uri: problemsAt(project, version), project, version, blocking, advisory: found.length - blocking, by_check, checked,
    problems: limit ? found.slice(0, limit) : found,
    line: `${version}: ${found.length ? `${plural(blocking, 'problem')} to put right first, ${found.length - blocking} more to look at` : 'no problem found'}${missing.length ? `. Not checked: ${missing.join(', ')}` : ''}. Nothing here stops you: the owner decides.`,
  };
  return out;
}

// The same for an agent, within its budget.
export const problemsForAgent = (out, budget) => fitList(out, 'problems', budget, `${out.uri}?limit=<n>`);
