// The taste read: what the owner's taste checks find in a version, a part or the whole film. A rule
// is a record of the owner's (a check, learning.mjs, at a level, levels.mjs), never code: this read
// takes the standing checks of a taste measure that reach the work (less those an override here sets
// aside) and the open check proposals lanes made for it, and runs each measure's find over the
// version's shots with that record's condition. A finding of a check stands (standing: true); one of
// a proposal is a suggestion (standing: false). Advisory only: it flags and never blocks. No check
// and no proposal: no findings.
//
//   GET /api/board/taste?project=<id>[&version=<ref>]   owner board read
//   read("cut0://taste/<project>[/<version>]")          agent door read
import { Refusal, checkProjectId } from './refusal.mjs';
import { onlyTakes } from './addresses.mjs';
import { scopeOf } from './scene-work.mjs';
import { shotsOfVersion } from './shots.mjs';
import { facesOfProject } from './faces.mjs';
import { rankMoments } from './moments.mjs';
import { projectSongMaps } from './song-maps.mjs';
import { formatClock } from './export-checks.mjs';
import { FILM } from './scenes.mjs';
import { MEASURES, inPart, keptWords, notMeasured, readIn } from './learning.mjs';
import { readerKey } from './reader-key.mjs';
import { forgettable } from './newest.mjs';
import { hearsWords, wordCutsOf } from './word-cuts.mjs';

const OWNER_READER = Object.freeze({ owner: true, seen: () => true, shown: () => true });
const tasteCache = forgettable();
const same = (a, b) => JSON.stringify(Object.entries(a ?? {}).sort()) === JSON.stringify(Object.entries(b ?? {}).sort());

export function parseTasteQuery(q) {
  onlyTakes(q, 'taste');
  return { version: q.get('version') || q.get('part') || FILM };
}

// The records the read measures with: standing taste checks that reach the work and are not set
// aside here, then open proposals that no such check already holds.
function rulesFor(store, project) {
  const checks = store.checksFor(project).filter((c) => MEASURES[c.measure]?.taste && !c.overridden_here)
    .map((c) => ({ check: c.id, measure: c.measure, condition: c.condition, level: c.level, standing: true }));
  const proposals = store.checkProposals(project).filter((p) => MEASURES[p.measure]?.taste && !checks.some((c) => c.measure === p.measure && same(c.condition, p.condition)))
    .map((p) => ({ proposal: p.id, measure: p.measure, condition: p.condition, level: 'work', standing: false, quote: p.quote, said: p.said }));
  return [...checks, ...proposals];
}

// The version as the measures read it: each shot with its people (face group keys), what the shot
// is described as, whether a line is spoken, its moments, whether it is empty of people and its
// place; the song's full sections and drops; the recurring people; missing: the shots that could not be read, their
export function filmOf(store, project, versionRef, reader) {
  const shotData = shotsOfVersion(store, project, versionRef, { limit: 2000 }, reader);
  const shots = shotData.shots.filter((s) => !s.withheld && s.clip);
  const faceRes = facesOfProject(store, project, { reader });
  const clusters = faceRes.enabled ? (faceRes.clusters ?? []) : [];
  const momentsRes = rankMoments(store, project, { limit: 10000 }, reader);
  const songMapsRes = projectSongMaps(store, project, {}, reader);
  const group = (map, k, v) => { let arr = map.get(k); if (!arr) { arr = []; map.set(k, arr); } arr.push(v); };

  const appsByAsset = new Map();
  for (const cl of clusters) for (const ap of cl.appearances ?? []) group(appsByAsset, ap.asset, { t: Number(ap.t) || 0, person_key: cl.person_key });
  const momentsByAsset = new Map();
  for (const m of momentsRes.moments) group(momentsByAsset, m.asset, m);

  const clipIds = [...new Set(shots.map((s) => s.clip))];
  const vlmByAsset = new Map();
  const speechByAsset = new Map();
  const visionByAsset = new Map();
  if (clipIds.length) {
    const ph = clipIds.map(() => '?').join(',');
    for (const r of store.db.prepare(`SELECT asset, name, in_s, out_s, value FROM observations WHERE project = ? AND asset IN (${ph}) AND name IN ('vlm.shot','speech.text','vision.frames') ORDER BY event DESC`).all(project, ...clipIds)) {
      if (r.name === 'vlm.shot') {
        try { group(vlmByAsset, r.asset, { in_s: Number(r.in_s ?? 0), out_s: Number(r.out_s ?? 9999), val: JSON.parse(r.value) }); } catch { /* ignore */ }
      } else if (r.name === 'speech.text') {
        group(speechByAsset, r.asset, [Number(r.in_s ?? 0), Number(r.out_s ?? 0)]);
      } else if (r.name === 'vision.frames' && !visionByAsset.has(r.asset)) {
        try { visionByAsset.set(r.asset, JSON.parse(r.value)?.frames ?? []); } catch { /* ignore */ }
      }
    }
  }

  const full = [];
  const hits = [];
  for (const song of songMapsRes.songs) {
    for (const sec of song.sections ?? []) if (sec.kind === 'chorus_or_full') full.push([sec.from_s, sec.to_s]);
    for (const h of song.hits ?? []) if (h.kind === 'drop' || h.kind === 'lift') hits.push(h.at_s);
  }

  const read = shots.map((s) => {
    const inShot = (t) => t >= s.source_in_s - 0.5 && t <= s.source_out_s + 0.5;
    const people = new Set((appsByAsset.get(s.clip) ?? []).filter((ap) => inShot(ap.t)).map((a) => a.person_key));
    const vlm = (vlmByAsset.get(s.clip) ?? []).filter((v) => v.in_s < s.source_out_s && v.out_s > s.source_in_s);
    const clipMoments = momentsByAsset.get(s.clip) ?? [];
    const over = clipMoments.filter((m) => m.in_s < s.source_out_s && m.out_s > s.source_in_s).sort((a, b) => b.score - a.score);
    const frames = (visionByAsset.get(s.clip) ?? []).filter((f) => inShot(Number(f.t)));
    return {
      index: s.index, film_in_s: s.film_in_s, duration_s: s.duration_s, source_in_s: s.source_in_s, source_out_s: s.source_out_s, people,
      described: vlm.map((v) => [v.val?.shot_description, v.val?.action, v.val?.expression].filter(Boolean).join(' ')).join(' '),
      spoken: (speechByAsset.get(s.clip) ?? []).some(([a, b]) => a < s.source_out_s && b > s.source_in_s),
      moments: clipMoments, best: over[0] ?? null,
      empty: people.size === 0 && !frames.some((f) => (Number(f.faces) || 0) > 0 || (Number(f.people) || 0) > 0),
      place: (vlm[0]?.val?.place_setting ?? '').trim().toLowerCase(),
    };
  });
  // Where it cuts inside a spoken word, worked out only when a rule asks; null when what is said is not
  let words;
  const nowhere = shotData.from_file && !/^b\d+$/.test(shotData.version);
  const wordsIn = () => (nowhere && hearsWords(reader, project) ? { cuts: [], unread: shots.map((s) => s.index), unsaid: [], looked: 0 } : wordCutsOf(store, project, shotData.version, shots, reader));
  return {
    version: shotData.version,
    film: {
      shots: read, missing: shotData.shots.filter((s) => s.missing).map((s) => ({ index: s.index, duration_s: s.duration_s })), song: { full, hits }, recurring: clusters.filter((c) => c.recurring && !c.passing && !c.is_me).map((c) => c.person_key), clock: formatClock,
      get words() { return words === undefined ? (words = wordsIn()) : words; },
    },
  };
}

export function evaluateTasteRules(store, project, versionRef = FILM, reader = OWNER_READER) {
  checkProjectId(project, 'project');
  const isOwner = !!reader.owner;
  const scope = !isOwner && typeof reader.lane === 'string' ? scopeOf(store, reader.lane) : null;
  if (scope && scope.project !== project) {
    throw new Refusal({ field: 'project', fix: `your work is in project ${scope.project}: read taste warnings inside that project.` }, 403);
  }
  store.needProject(project);

  const head = store.head?.()?.hash ?? null;
  const cacheKey = `${project}\0${versionRef}\0${readerKey(reader, project)}`;
  if (head) {
    let entry = tasteCache.get(store);
    if (!entry || entry.head !== head) {
      entry = { head, byKey: new Map() };
      tasteCache.set(store, entry);
    }
    const hit = entry.byKey.get(cacheKey);
    if (hit) return hit;
  }

  const rules = rulesFor(store, project);
  const { version, film } = rules.length ? filmOf(store, project, versionRef, reader) : { version: shotsOfVersion(store, project, versionRef, { limit: 1 }, reader).version, film: null };
  const warnings = [];
  for (const r of rules) {
    const m = MEASURES[r.measure];
    const add = (shot, sentence, detail = {}) => warnings.push({
      rule: m.taste, severity: 'advisory', blocking: false, shot_index: shot?.index ?? null, at_s: shot ? shot.film_in_s : 0, time: formatClock(shot ? shot.film_in_s : 0),
      sentence, detail, ...(r.standing ? { check: r.check } : { proposal: r.proposal }), measure: r.measure, level: r.level, standing: r.standing, condition: r.condition,
    });
    m.find(film, r.condition, add);
    if (m.words && film.words === null) { r.left_out = 'what people say is not shared with agents, so nothing is said of this one'; continue; }
    const { unmeasured, ...of } = readIn(r.measure, film, r.condition);
    Object.assign(r, of, unmeasured ? { unmeasured } : {});
  }
  warnings.sort((a, b) => a.at_s - b.at_s || (a.shot_index ?? 0) - (b.shot_index ?? 0));

  const counts = {};
  for (const w of warnings) counts[w.rule] = (counts[w.rule] ?? 0) + 1;
  const standing = rules.filter((r) => r.standing).length;
  // Of those with no warning: how much of the version they were measured on, where that is not all of it.
  const breaks = (r) => warnings.filter((w) => (r.standing ? w.check === r.check : w.proposal === r.proposal)).length;
  for (const r of rules) { const x = { ...r, breaks: breaks(r) }; if (inPart(x) || notMeasured(x)) r.in_part = keptWords(x); }
  const part = rules.filter((r) => r.in_part);
  const out = {
    project,
    version,
    advisory_only: true,
    blocking: false,
    warning_count: warnings.length,
    counts,
    warnings,
    // What was measured: the owner's rules, then lanes' suggestions. The owner's own quoted words
    // and where he said them go to the owner's board only.
    rules: rules.map(({ quote, said, ...r }) => ({ ...r, says: MEASURES[r.measure].says(r.condition), ...(isOwner && !r.standing ? { quote, said } : {}) })),
    line: rules.length
      ? `Taste for ${version}: ${warnings.length} advisory warning${warnings.length === 1 ? '' : 's'} (never blocking) from ${standing} rule${standing === 1 ? '' : 's'} of the owner's and ${rules.length - standing} suggestion${rules.length - standing === 1 ? '' : 's'}.${part.length ? ` Not read in all of it: ${part.map((r) => `${r.check ?? r.proposal} ${r.in_part}`).join('; ')}.` : ''}`
      : `Taste for ${version}: no rule of the owner's and no suggestion reaches this work yet.`,
  };
  if (head) tasteCache.get(store)?.byKey.set(cacheKey, out);
  return out;
}

export function createTasteViews({ store }) {
  return {
    route(p, q) {
      if (p !== '/api/board/taste') return undefined;
      const project = q.get('project');
      checkProjectId(project, 'project');
      const { version } = parseTasteQuery(q);
      return evaluateTasteRules(store, project, version, OWNER_READER);
    },
  };
}
