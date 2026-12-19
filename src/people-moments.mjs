// People per moment by stable person_key (never by private name):
//   - in_frame: stable person_keys appearing during the moment
//   - featured: stable person_keys prominent/frontal in frame
//   - speaking: stable person_key (correlated with active speech) or unnamed local speaker-N
//   - strangers: true when people/faces are in frame but ZERO known/recurring group person_keys appear
//   - me_alone: true once the owner marks `faces.me` and ONLY that person is in frame
//
//   GET /api/board/people-moments?project=<id>[&asset=<aid>&strangers=true&me_alone=true&limit=200]
//   read("cut0://people-moments/<project>[?...]")
import { Refusal, checkProjectId } from './refusal.mjs';
import { round6 } from './records.mjs';
import { scopeOf } from './scene-work.mjs';
import { facesOfProject } from './faces.mjs';
import { rankMoments } from './moments.mjs';
import { overlaps } from './holds.mjs';
import { readerKey } from './reader-key.mjs';
import { forgettable } from './newest.mjs';

const OWNER_READER = Object.freeze({ owner: true, seen: () => true, shown: () => true });
const peopleMomentsCache = forgettable();

export function parsePeopleMomentsQuery(q) {
  const allowed = new Set(['project', 'asset', 'strangers', 'me_alone', 'person', 'limit']);
  for (const k of q.keys()) {
    if (!allowed.has(k)) throw new Refusal({ field: k, fix: `unknown query parameter ${JSON.stringify(k)} on people-moments.` });
  }
  const asset = q.get('asset') ? String(q.get('asset')).trim() : null;
  if (asset && !/^a[0-9a-f]{16}$/.test(asset)) throw new Refusal({ field: 'asset', fix: 'asset is an asset id like a0123456789abcdef.' });
  const person = q.get('person') ? String(q.get('person')).trim() : null;
  const parseBool = (v) => (v === 'true' || v === '1' ? true : v === 'false' || v === '0' ? false : null);
  const strangers = parseBool(q.get('strangers'));
  const meAlone = parseBool(q.get('me_alone'));
  let limit = 200;
  const rawLim = q.get('limit');
  if (rawLim !== null && rawLim !== '') {
    if (!/^\d{1,4}$/.test(rawLim) || Number(rawLim) < 1) throw new Refusal({ field: 'limit', fix: 'limit is 1 to 1000.' });
    limit = Math.min(1000, Number(rawLim));
  }
  return { asset, person, strangers, meAlone, limit };
}

function buildPeopleMomentsSnapshot(store, project, reader) {
  const isOwner = !!reader.owner;
  const head = store.head?.()?.hash ?? null;
  const meSetting = String(store.settingOf(project, 'faces.me') ?? '').trim();
  const visKey = `${project}\0${readerKey(reader, project)}\0${meSetting}`;
  if (head) {
    let entry = peopleMomentsCache.get(store);
    if (!entry || entry.head !== head) {
      entry = { head, byKey: new Map() };
      peopleMomentsCache.set(store, entry);
    }
    const hit = entry.byKey.get(visKey);
    if (hit) return hit;
  }

  const faceRes = facesOfProject(store, project, { reader });
  const clusters = faceRes.enabled ? (faceRes.clusters ?? []) : [];
  const meCluster = clusters.find((c) => c.is_me) ?? null;
  const meKey = meCluster?.person_key ?? (meSetting || null);
  const knownGroupKeys = new Set(clusters.filter((c) => c.recurring || c.is_me).map((c) => c.person_key));

  // Index cluster appearances by asset for O(1) lookup per moment (never storing private names!).
  const appsByAsset = new Map();
  for (const cl of clusters) {
    const pkey = cl.person_key;
    const isKnown = knownGroupKeys.has(pkey);
    for (const ap of cl.appearances ?? []) {
      let arr = appsByAsset.get(ap.asset);
      if (!arr) { arr = []; appsByAsset.set(ap.asset, arr); }
      const boxH = Array.isArray(ap.box) ? Number(ap.box[3]) || 0 : 0;
      const boxW = Array.isArray(ap.box) ? Number(ap.box[2]) || 0 : 0;
      arr.push({
        t: Number(ap.t) || 0,
        person_key: pkey,
        person_id: cl.id,
        known: isKnown,
        box_h: boxH,
        box_area: boxW * boxH,
        quality: Number(ap.capture_quality) || 0,
      });
    }
  }

  // Load latest vision.frames (for total faces/people count) & speech.turn/speech.text timings (no words!).
  const visionByAsset = new Map();
  for (const r of store.db.prepare("SELECT asset, value FROM observations WHERE project = ? AND name = 'vision.frames' AND asset IS NOT NULL ORDER BY event DESC").all(project)) {
    if (visionByAsset.has(r.asset)) continue;
    try { visionByAsset.set(r.asset, JSON.parse(r.value)?.frames ?? []); } catch { /* ignore */ }
  }
  const speechByAsset = new Map();
  for (const r of store.db.prepare("SELECT asset, in_s, out_s, value FROM observations WHERE project = ? AND name IN ('speech.turn', 'speech.text') AND asset IS NOT NULL AND in_s IS NOT NULL AND out_s IS NOT NULL").all(project)) {
    let arr = speechByAsset.get(r.asset);
    if (!arr) { arr = []; speechByAsset.set(r.asset, arr); }
    let spk = null;
    try { spk = JSON.parse(r.value)?.speaker ?? null; } catch { spk = null; }
    arr.push({ in_s: Number(r.in_s), out_s: Number(r.out_s), speaker: typeof spk === 'string' && /^speaker-\d+$/i.test(spk) ? spk : null });
  }

  const ranked = rankMoments(store, project, { limit: 10000, sort: 'time' }, reader);
  const items = [];
  for (const m of ranked.moments) {
    const aid = m.asset;
    const hold = store.heldOf(aid);
    if (!isOwner && (hold === true || (Array.isArray(hold) && overlaps(m.in_s, m.out_s, hold)))) continue;

    const apps = (appsByAsset.get(aid) ?? []).filter((ap) => ap.t >= m.in_s - 0.5 && ap.t <= m.out_s + 0.5);
    const byKey = new Map();
    for (const ap of apps) {
      let cur = byKey.get(ap.person_key);
      if (!cur) { cur = { person_key: ap.person_key, known: ap.known, count: 0, max_box_h: 0, max_area: 0 }; byKey.set(ap.person_key, cur); }
      cur.count++;
      if (ap.box_h > cur.max_box_h) cur.max_box_h = ap.box_h;
      if (ap.box_area > cur.max_area) cur.max_area = ap.box_area;
    }

    const vframes = (visionByAsset.get(aid) ?? []).filter((f) => {
      const ft = Number(f.t);
      return Number.isFinite(ft) && ft >= m.in_s - 0.5 && ft <= m.out_s + 0.5;
    });
    let maxPeople = 0;
    let maxFaces = 0;
    for (const f of vframes) {
      if ((Number(f.people) || 0) > maxPeople) maxPeople = Number(f.people) || 0;
      if ((Number(f.faces) || 0) > maxFaces) maxFaces = Number(f.faces) || 0;
    }

    const sortedPeople = [...byKey.values()].sort((a, b) => b.max_area - a.max_area || b.count - a.count || a.person_key.localeCompare(b.person_key));
    const inFrame = sortedPeople.map((p) => p.person_key);
    const topArea = sortedPeople[0]?.max_area ?? 0;
    const featured = sortedPeople
      .filter((p) => p.max_box_h >= 0.12 || (topArea > 0 && p.max_area >= topArea * 0.55) || (sortedPeople.length === 1 && p.count >= 1))
      .map((p) => p.person_key);

    // Speaking attribution (strictly unnamed: person_key when single featured face + speech, else speaker-N).
    const spSpans = (speechByAsset.get(aid) ?? []).filter((s) => s.in_s < m.out_s && s.out_s > m.in_s);
    const speakingSet = new Set();
    if (spSpans.length) {
      if (featured.length === 1) {
        speakingSet.add(featured[0]);
      } else {
        for (const s of spSpans) {
          if (s.speaker) speakingSet.add(s.speaker);
        }
        if (!speakingSet.size && featured.length > 0) speakingSet.add(featured[0]);
      }
    }

    const hasKnown = sortedPeople.some((p) => p.known);
    const hasPeople = maxPeople > 0 || maxFaces > 0 || inFrame.length > 0;
    const strangers = hasPeople && !hasKnown;
    const meAlone = Boolean(meKey) && inFrame.length === 1 && inFrame[0] === meKey && maxPeople <= 1 && maxFaces <= 1;

    items.push({
      asset: aid,
      in_s: round6(m.in_s),
      out_s: round6(m.out_s),
      peak_s: m.peak_s,
      score_5: m.score_5,
      in_frame: inFrame,
      featured,
      speaking: [...speakingSet],
      strangers,
      me_alone: meAlone,
      max_people: Math.max(maxPeople, inFrame.length),
    });
  }

  const snap = {
    faces_enabled: faceRes.enabled,
    me_marked: Boolean(meKey),
    me_person_key: meKey,
    known_group_count: knownGroupKeys.size,
    items,
  };
  if (head) peopleMomentsCache.get(store)?.byKey.set(visKey, snap);
  return snap;
}

export function peoplePerMoment(store, project, opts = {}, reader = OWNER_READER) {
  checkProjectId(project, 'project');
  const isOwner = !!reader.owner;
  const scope = !isOwner && typeof reader.lane === 'string' ? scopeOf(store, reader.lane) : null;
  if (scope && scope.project !== project) {
    throw new Refusal({ field: 'project', fix: `your work is in project ${scope.project}: read people-moments inside that project.` }, 403);
  }
  store.needProject(project);

  const snap = buildPeopleMomentsSnapshot(store, project, reader);
  let list = snap.items;
  if (opts.asset) list = list.filter((x) => x.asset === opts.asset);
  if (opts.person) list = list.filter((x) => x.in_frame.includes(opts.person) || x.featured.includes(opts.person) || x.speaking.includes(opts.person));
  if (opts.strangers !== null && opts.strangers !== undefined) list = list.filter((x) => x.strangers === opts.strangers);
  if (opts.meAlone !== null && opts.meAlone !== undefined) list = list.filter((x) => x.me_alone === opts.meAlone);

  const total = list.length;
  const strangerCount = list.filter((x) => x.strangers).length;
  const meAloneCount = list.filter((x) => x.me_alone).length;
  const limit = opts.limit ?? 200;

  return {
    project,
    faces_enabled: snap.faces_enabled,
    me_marked: snap.me_marked,
    me_person_key: snap.me_person_key,
    known_group_count: snap.known_group_count,
    total,
    strangers_count: strangerCount,
    me_alone_count: meAloneCount,
    moments: list.slice(0, limit),
    line: `People per moment for ${project}: ${total} moments (${strangerCount} strangers-only, ${meAloneCount} me-alone, me_marked=${snap.me_marked}).`,
  };
}

export function createPeopleMomentsViews({ store }) {
  return {
    route(p, q) {
      if (p !== '/api/board/people-moments') return undefined;
      const project = q.get('project');
      checkProjectId(project, 'project');
      return peoplePerMoment(store, project, parsePeopleMomentsQuery(q), OWNER_READER);
    },
  };
}
