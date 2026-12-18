//
//   GET /api/board/taste?project=<id>[&version=<ref>]   owner board read
//   read("cut0://taste/<project>[/<version>]")          agent door read
import { Refusal, checkProjectId } from './refusal.mjs';
import { round6 } from './records.mjs';
import { scopeOf } from './scene-work.mjs';
import { shotsOfVersion } from './shots.mjs';
import { facesOfProject } from './faces.mjs';
import { rankMoments } from './moments.mjs';
import { projectSongMaps } from './song-maps.mjs';
import { formatClock } from './export-checks.mjs';
import { FILM } from './scenes.mjs';

const OWNER_READER = Object.freeze({ owner: true, seen: () => true, shown: () => true });
const tasteCache = new WeakMap();
const POSED_RE = /\b(?:posed|posing|staring at camera|smiling at camera|smiling for the camera|peace sign|group photo|looking at lens smiling)\b/i;

export function parseTasteQuery(q) {
  const allowed = new Set(['project', 'version', 'part']);
  for (const k of q.keys()) {
    if (!allowed.has(k)) throw new Refusal({ field: k, fix: `unknown query parameter ${JSON.stringify(k)} on taste.` });
  }
  return { version: q.get('version') || q.get('part') || FILM };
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
  const cacheKey = `${project}\0${versionRef}\0${isOwner ? 'O' : 'A'}`;
  if (head) {
    let entry = tasteCache.get(store);
    if (!entry || entry.head !== head) {
      entry = { head, byKey: new Map() };
      tasteCache.set(store, entry);
    }
    const hit = entry.byKey.get(cacheKey);
    if (hit) return hit;
  }

  const shotData = shotsOfVersion(store, project, versionRef, { limit: 2000 }, reader);
  const shots = shotData.shots.filter((s) => !s.withheld && s.clip);
  const faceRes = facesOfProject(store, project, { reader });
  const clusters = faceRes.enabled ? (faceRes.clusters ?? []) : [];
  const momentsRes = rankMoments(store, project, { limit: 10000 }, reader);
  const songMapsRes = projectSongMaps(store, project, {}, reader);

  const appsByAsset = new Map();
  for (const cl of clusters) {
    for (const ap of cl.appearances ?? []) {
      let arr = appsByAsset.get(ap.asset);
      if (!arr) { arr = []; appsByAsset.set(ap.asset, arr); }
      arr.push({ t: Number(ap.t) || 0, person_key: cl.person_key, recurring: Boolean(cl.recurring), is_me: Boolean(cl.is_me) });
    }
  }

  const momentsByAsset = new Map();
  for (const m of momentsRes.moments) {
    let arr = momentsByAsset.get(m.asset);
    if (!arr) { arr = []; momentsByAsset.set(m.asset, arr); }
    arr.push(m);
  }

  const clipIds = [...new Set(shots.map((s) => s.clip))];
  const vlmByAsset = new Map();
  const speechByAsset = new Map();
  const visionByAsset = new Map();
  if (clipIds.length) {
    const ph = clipIds.map(() => '?').join(',');
    for (const r of store.db.prepare(`SELECT asset, name, in_s, out_s, value FROM observations WHERE project = ? AND asset IN (${ph}) AND name IN ('vlm.shot','speech.text','vision.frames') ORDER BY event DESC`).all(project, ...clipIds)) {
      if (r.name === 'vlm.shot') {
        let arr = vlmByAsset.get(r.asset);
        if (!arr) { arr = []; vlmByAsset.set(r.asset, arr); }
        try { arr.push({ in_s: Number(r.in_s ?? 0), out_s: Number(r.out_s ?? 9999), val: JSON.parse(r.value) }); } catch { /* ignore */ }
      } else if (r.name === 'speech.text') {
        let arr = speechByAsset.get(r.asset);
        if (!arr) { arr = []; speechByAsset.set(r.asset, arr); }
        arr.push([Number(r.in_s ?? 0), Number(r.out_s ?? 0)]);
      } else if (r.name === 'vision.frames' && !visionByAsset.has(r.asset)) {
        try { visionByAsset.set(r.asset, JSON.parse(r.value)?.frames ?? []); } catch { /* ignore */ }
      }
    }
  }

  const highEnergyIntervals = [];
  for (const song of songMapsRes.songs) {
    for (const sec of song.sections ?? []) {
      if (sec.kind === 'chorus_or_full') highEnergyIntervals.push([sec.from_s, sec.to_s]);
    }
    for (const h of song.hits ?? []) {
      if (h.kind === 'drop' || h.kind === 'lift') highEnergyIntervals.push([h.at_s, h.at_s + 8]);
    }
  }

  const warnings = [];
  const addWarn = (rule, shot, sentence, detail = {}) => {
    warnings.push({
      rule,
      severity: 'advisory',
      blocking: false,
      shot_index: shot?.index ?? null,
      at_s: shot ? shot.film_in_s : 0,
      time: formatClock(shot ? shot.film_in_s : 0),
      sentence,
      detail,
    });
  };

  const shotPeople = shots.map((s) => {
    const apps = (appsByAsset.get(s.clip) ?? []).filter((ap) => ap.t >= s.source_in_s - 0.5 && ap.t <= s.source_out_s + 0.5);
    return new Set(apps.map((a) => a.person_key));
  });

  const streaks = new Map();
  for (let i = 0; i < shots.length; i++) {
    const curPeople = shotPeople[i];
    for (const [pk, st] of [...streaks.entries()]) {
      if (!curPeople.has(pk)) streaks.delete(pk);
    }
    for (const pk of curPeople) {
      const prev = streaks.get(pk);
      const nextCount = prev ? prev.count + 1 : 1;
      streaks.set(pk, { count: nextCount, startIdx: prev ? prev.startIdx : shots[i].index });
      if (nextCount === 3) {
        addWarn('person_streak', shots[i], `At ${formatClock(shots[i].film_in_s)}, the same person appears in 3 or more shots in a row.`, { person_key: pk, start_shot: prev.startIdx, shot: shots[i].index });
      }
    }
  }

  const sceneryPlacesSeen = new Map();
  const introducedPeople = new Set();

  for (let i = 0; i < shots.length; i++) {
    const s = shots[i];
    const people = shotPeople[i];
    for (const pk of people) introducedPeople.add(pk);

    const vlmHits = (vlmByAsset.get(s.clip) ?? []).filter((v) => v.in_s < s.source_out_s && v.out_s > s.source_in_s);
    const vlmText = vlmHits.map((v) => [v.val?.shot_description, v.val?.action, v.val?.expression].filter(Boolean).join(' ')).join(' ');
    const speechHits = (speechByAsset.get(s.clip) ?? []).filter(([a, b]) => a < s.source_out_s && b > s.source_in_s);
    const clipMoments = momentsByAsset.get(s.clip) ?? [];
    const overlappingMoments = clipMoments.filter((m) => m.in_s < s.source_out_s && m.out_s > s.source_in_s);
    const bestMoment = overlappingMoments.sort((a, b) => b.score - a.score)[0] ?? null;

    if (POSED_RE.test(vlmText)) {
      const inHighEnergy = !highEnergyIntervals.length || highEnergyIntervals.some(([a, b]) => s.film_in_s >= a && s.film_in_s <= b);
      if (inHighEnergy) {
        addWarn('posed_smile_on_drop', s, `At ${formatClock(s.film_in_s)}, a posed smiling shot lands during a high-energy section.`, { shot: s.index });
      }
    }

    if (s.duration_s > 2.6) {
      const hasPayoff = speechHits.length > 0
        || (bestMoment && (bestMoment.score >= 68 || bestMoment.why?.some((w) => /laughter|payoff|high motion|line said/i.test(w))));
      if (!hasPayoff) {
        addWarn('long_hold_no_payoff', s, `At ${formatClock(s.film_in_s)}, a shot holds for ${round6(s.duration_s)} seconds without a clear payoff or spoken line.`, { duration_s: s.duration_s });
      }
    }

    const cutBeforePeak = clipMoments.find((m) => m.score >= 65 && m.peak_s > s.source_out_s && m.peak_s <= s.source_out_s + 2.5 && m.setup_s < s.source_out_s);
    if (cutBeforePeak) {
      addWarn('action_missing_setup_or_payoff', s, `At ${formatClock(s.film_in_s)}, a shot cuts out just before the clip's action peak.`, { source_out_s: s.source_out_s, peak_s: cutBeforePeak.peak_s });
    } else if (bestMoment && bestMoment.score >= 65 && bestMoment.peak_s - s.source_in_s < 0.25 && bestMoment.peak_s > 0.5) {
      addWarn('action_missing_setup_or_payoff', s, `At ${formatClock(s.film_in_s)}, a shot starts right on the peak with almost no set-up.`, { source_in_s: s.source_in_s, peak_s: bestMoment.peak_s });
    }

    const vFrames = (visionByAsset.get(s.clip) ?? []).filter((f) => Number(f.t) >= s.source_in_s - 0.5 && Number(f.t) <= s.source_out_s + 0.5);
    const anyPersonInShot = people.size > 0 || vFrames.some((f) => (Number(f.faces) || 0) > 0 || (Number(f.people) || 0) > 0);
    const placeKey = (vlmHits[0]?.val?.place_setting ?? '').trim().toLowerCase();
    if (!anyPersonInShot && placeKey.length >= 6) {
      const prevIdx = sceneryPlacesSeen.get(placeKey);
      if (prevIdx !== undefined) {
        addWarn('duplicate_scenery_reveal', s, `At ${formatClock(s.film_in_s)}, a second empty scenery reveal repeats the same setting as shot ${prevIdx}.`, { first_shot: prevIdx, shot: s.index });
      } else {
        sceneryPlacesSeen.set(placeKey, s.index);
      }
    }
  }

  const recurringGroup = clusters.filter((c) => c.recurring && !c.is_me);
  const missingGroup = recurringGroup.filter((c) => !introducedPeople.has(c.person_key));
  if (missingGroup.length > 0 && shots.length >= 4) {
    addWarn('missing_group_introduction', shots[0], `${missingGroup.length} recurring group member${missingGroup.length === 1 ? '' : 's'} do not appear yet in this cut.`, {
      missing_person_keys: missingGroup.map((c) => c.person_key),
      introduced_count: recurringGroup.length - missingGroup.length,
      total_group: recurringGroup.length,
    });
  }

  const byRule = {};
  for (const w of warnings) byRule[w.rule] = (byRule[w.rule] ?? 0) + 1;

  const out = {
    project,
    version: shotData.version,
    advisory_only: true,
    blocking: false,
    warning_count: warnings.length,
    counts: byRule,
    warnings,
    line: `Taste check for ${shotData.version}: ${warnings.length} advisory warning${warnings.length === 1 ? '' : 's'} (never blocking).`,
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
