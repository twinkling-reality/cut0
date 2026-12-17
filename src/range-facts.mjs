// Unified Range Fact Memory query layer: queries BOTH stored hash-chained range_facts AND measured
// observations (segment.moment, music.mark, music.phrase, music.entry, music.ending, speech.text,
// sound.windows merged events, opt-in vision.faces appearances, and text-free lyric_line slots) in
// one canonical shape with subject cut0://range/<asset>/<in>-<out>.
//
// Strictly enforces holds (whole + partial + muted runs), Class P (share.speech / share.private),
// token class caps, scene scope, and bound-token 404 isolation. Memoized by log head hash.
//
//   GET /api/board/facts?project=<id>[&asset=][&kind=][&label=][&q=][&source=][&checked=][&from_s=][&to_s=][&include_measured=][&limit=]
//   read("cut0://facts/<project>[?...]")
import { Refusal, checkProjectId } from './refusal.mjs';
import { ASSET_ID, round6, rangeUri } from './records.mjs';
import { underHold, recordUnderHold, overlaps, heardRange, heardHeld, mutedBy } from './holds.mjs';
import { facesOfProject } from './faces.mjs';
import { scopeOf } from './scene-work.mjs';

const OWNER_READER = Object.freeze({ owner: true, seen: () => true, speechSeen: () => true, shown: () => true });
const SOUND_EVENT_FLOOR = 0.35;
const SOUND_MERGE_GAP_S = 0.6;
const FACE_MERGE_GAP_S = 1.6;
const DEFAULT_LIMIT = 200;
const MAX_LIMIT = 1000;
const MAX_CACHE = 64;

const ALLOWED_SOURCES = new Set(['measured', 'agent', 'owner']);
const ALLOWED_CHECKED = new Set(['measured', 'unverified', 'confirmed', 'rejected']);

const round3 = (x) => Math.round(x * 1000) / 1000;

function canSeeSpeech(reader, project, cls = 'P') {
  if (reader.owner) return true;
  if (cls === 'N') return false;
  if (typeof reader.speechSeen === 'function') return reader.speechSeen(project, cls);
  return !!reader.seen?.(project, cls);
}

function canSeeFactClass(reader, project, cls, kind) {
  if (reader.owner) return true;
  if (cls === 'N') return false;
  if (cls === 'D') return !!reader.seen?.(project, 'D');
  const isSpeech = String(kind ?? '').toLowerCase().includes('speech');
  return isSpeech ? canSeeSpeech(reader, project, 'P') : !!reader.seen?.(project, 'P');
}

// Merge contiguous/overlapping Apple SoundAnalysis windows per open-vocabulary label into [from_s, to_s] spans.
export function mergeSoundEvents(windows, { minConfidence = SOUND_EVENT_FLOOR, maxGapS = SOUND_MERGE_GAP_S } = {}) {
  if (!Array.isArray(windows) || !windows.length) return [];
  const byLabel = new Map();
  for (const w of windows) {
    const t = Number(w?.t);
    const d = Number(w?.d) > 0 ? Number(w.d) : 1;
    if (!Number.isFinite(t) || t < 0) continue;
    const tEnd = round6(t + d);
    const tops = Array.isArray(w.top) ? w.top : [];
    const seenWin = new Set();
    for (const pair of tops) {
      if (!Array.isArray(pair) || pair.length < 2) continue;
      const rawLabel = String(pair[0] ?? '').trim();
      const conf = Number(pair[1]);
      if (!rawLabel || !Number.isFinite(conf) || conf < minConfidence) continue;
      const label = rawLabel.replace(/_/g, ' ');
      if (seenWin.has(label)) continue;
      seenWin.add(label);
      let arr = byLabel.get(label);
      if (!arr) { arr = []; byLabel.set(label, arr); }
      arr.push({ from_s: round6(t), to_s: tEnd, conf });
    }
  }
  const events = [];
  for (const [label, spans] of byLabel) {
    spans.sort((a, b) => a.from_s - b.from_s || a.to_s - b.to_s);
    let cur = null;
    for (const sp of spans) {
      if (!cur || sp.from_s > cur.to_s + maxGapS) {
        if (cur) events.push(cur);
        cur = { label, from_s: sp.from_s, to_s: sp.to_s, sumConf: sp.conf, maxConf: sp.conf, count: 1 };
      } else {
        if (sp.to_s > cur.to_s) cur.to_s = sp.to_s;
        cur.sumConf += sp.conf;
        if (sp.conf > cur.maxConf) cur.maxConf = sp.conf;
        cur.count += 1;
      }
    }
    if (cur) events.push(cur);
  }
  events.sort((a, b) => a.from_s - b.from_s || b.maxConf - a.maxConf || a.label.localeCompare(b.label));
  return events.map((e) => ({
    label: e.label,
    from_s: round6(e.from_s),
    to_s: round6(e.to_s),
    confidence: round3(e.sumConf / e.count),
    max_confidence: round3(e.maxConf),
    windows: e.count,
  }));
}

export function parseFactsQuery(q) {
  const allowed = new Set([
    'project', 'asset', 'kind', 'label', 'q', 'source', 'checked',
    'from_s', 'to_s', 'include_measured', 'limit',
  ]);
  for (const k of q.keys()) {
    if (!allowed.has(k)) throw new Refusal({ field: k, fix: `unknown query parameter ${JSON.stringify(k)} on facts.` });
  }
  const asset = q.get('asset') ? String(q.get('asset')).trim() : null;
  if (asset && !ASSET_ID.test(asset)) throw new Refusal({ field: 'asset', fix: 'asset is an asset id like a0123456789abcdef.' });
  const kind = q.get('kind') ? String(q.get('kind')).trim() : null;
  const label = q.get('label') ? String(q.get('label')).trim() : null;
  const text = q.get('q') ? String(q.get('q')).trim() : null;
  const source = q.get('source') ? String(q.get('source')).trim().toLowerCase() : null;
  if (source && !ALLOWED_SOURCES.has(source)) {
    throw new Refusal({ field: 'source', fix: `source is one of ${[...ALLOWED_SOURCES].join(', ')}.` });
  }
  const checked = q.get('checked') ? String(q.get('checked')).trim().toLowerCase() : null;
  if (checked && !ALLOWED_CHECKED.has(checked)) {
    throw new Refusal({ field: 'checked', fix: `checked is one of ${[...ALLOWED_CHECKED].join(', ')}.` });
  }
  let fromS = null;
  if (q.get('from_s') !== null && q.get('from_s') !== '') {
    const n = Number(q.get('from_s'));
    if (!Number.isFinite(n) || n < 0) throw new Refusal({ field: 'from_s', fix: 'from_s is a non-negative number of seconds.' });
    fromS = n;
  }
  let toS = null;
  if (q.get('to_s') !== null && q.get('to_s') !== '') {
    const n = Number(q.get('to_s'));
    if (!Number.isFinite(n) || n < 0) throw new Refusal({ field: 'to_s', fix: 'to_s is a non-negative number of seconds.' });
    toS = n;
  }
  if (fromS !== null && toS !== null && toS < fromS) {
    throw new Refusal({ field: 'to_s', fix: 'to_s must be greater than or equal to from_s.' });
  }
  let includeMeasured = true;
  const rawInc = q.get('include_measured');
  if (rawInc !== null && rawInc !== '') {
    const s = String(rawInc).trim().toLowerCase();
    if (s === 'false' || s === '0') includeMeasured = false;
    else if (s === 'true' || s === '1') includeMeasured = true;
    else throw new Refusal({ field: 'include_measured', fix: 'include_measured is true or false.' });
  }
  let limit = DEFAULT_LIMIT;
  const rawLim = q.get('limit');
  if (rawLim !== null && rawLim !== '') {
    if (!/^\d{1,4}$/.test(rawLim) || Number(rawLim) < 1) {
      throw new Refusal({ field: 'limit', fix: `limit is a whole number from 1 to ${MAX_LIMIT}.` });
    }
    limit = Math.min(MAX_LIMIT, Number(rawLim));
  }
  return { asset, kind, label, q: text, source, checked, from_s: fromS, to_s: toS, include_measured: includeMeasured, limit };
}

const factsCache = new WeakMap();
const shownIds = new WeakMap();
let nextShownId = 1;
const shownKey = (fn) => {
  if (!fn || (typeof fn !== 'function' && typeof fn !== 'object')) return '0';
  let id = shownIds.get(fn);
  if (!id) { id = nextShownId++; shownIds.set(fn, id); }
  return String(id);
};

function buildCorpus(store, project, reader, { bound = null } = {}) {
  const isOwner = !!reader.owner;
  const roleCache = new Map();
  const byOf = (actor, actorType = null) => {
    if (!actor) return null;
    if (actor === 'owner' || actorType === 'owner') return { kind: 'owner' };
    if (actor === 'cut0.critic') return { kind: 'critic', name: 'cut0 critic' };
    if (actorType === 'extractor' || actorType === 'daemon' || actor.startsWith('cut0.')) {
      return { kind: 'extractor', name: actor };
    }
    if (!roleCache.has(actor)) roleCache.set(actor, store.roleOfLane(actor) ?? null);
    const r = roleCache.get(actor);
    const kind = r?.role && String(r.role).toLowerCase() === 'critic' ? 'critic' : 'agent';
    return { kind, lane: actor, ...(r?.role ? { role: r.role } : {}), ...(r?.name ? { name: r.name } : {}) };
  };

  const heldOf = (asset) => (typeof asset === 'string' ? store.heldOf(asset) : null);
  const muted = mutedBy(store);
  const facts = [];

  // 1) Stored canonical hash-chained range_facts (own project + cross-project verified Class D on shared assets).
  const stored = store.listRangeFacts({ project, includeCrossProject: true, limit: 10000 });
  for (const rf of stored) {
    if (!canSeeFactClass(reader, project, rf.class, rf.kind)) continue;
    const hold = heldOf(rf.asset);
    if (!isOwner) {
      if (hold === true) continue;
      if (Array.isArray(hold) && !recordUnderHold({ asset: rf.asset, in_s: rf.from_s, out_s: rf.to_s }, hold)) continue;
    }
    const inherited = rf.project !== project;
    facts.push({
      id: rf.id,
      subject: rf.subject,
      asset: rf.asset,
      from_s: rf.from_s,
      to_s: rf.to_s,
      kind: rf.kind,
      label: rf.label ?? null,
      value: rf.value,
      confidence: rf.confidence ?? null,
      source: rf.source,
      checked: rf.checked,
      checked_by: rf.checked_by ? byOf(rf.checked_by, rf.checked_by_type) : null,
      checked_at: rf.checked_at ?? null,
      checked_note: rf.checked_note ?? null,
      by: byOf(rf.author, rf.actor_type),
      at: rf.time,
      note: rf.note ?? null,
      class: rf.class,
      ...(inherited ? { inherited: true, ...(bound ? {} : { origin_project: rf.project }) } : {}),
    });
  }

  const MEASURED_NAMES = [
    'segment.moment', 'music.mark', 'music.phrase', 'music.entry', 'music.ending',
    'speech.text', 'sound.windows',
  ];
  const obsRows = store.db.prepare(`SELECT id, time, run, extractor, asset, t_in, t_out, in_s, out_s, name, class, value
    FROM observations
    WHERE project = ? AND asset IS NOT NULL AND name IN (${MEASURED_NAMES.map(() => '?').join(',')})
    ORDER BY CAST(substr(run, 2) AS INTEGER) DESC, event DESC`).all(project, ...MEASURED_NAMES);

  const topRun = new Map();
  const keptObs = [];
  for (const r of obsRows) {
    const k = `${r.asset}\0${r.name}`;
    const rn = Number(String(r.run).slice(1));
    const cur = topRun.get(k);
    if (cur === undefined) topRun.set(k, rn);
    else if (rn !== cur) continue;
    keptObs.push(r);
  }
  keptObs.reverse();

  for (const r of keptObs) {
    if (!isOwner && r.class === 'N') continue;
    if (r.name === 'speech.text' && !canSeeSpeech(reader, project, r.class)) continue;
    if (r.name !== 'speech.text' && !isOwner && !reader.seen(project, r.class)) continue;
    const hold = heldOf(r.asset);
    if (!isOwner && hold === true) continue;

    let val;
    try { val = JSON.parse(r.value); } catch { continue; }

    const obsObj = {
      id: r.id, name: r.name, run: r.run, class: r.class,
      about: r.in_s !== null && r.out_s !== null ? { asset: r.asset, in_s: r.in_s, out_s: r.out_s } : null,
      value: val,
    };
    const safeObs = isOwner ? obsObj : underHold(obsObj, hold, muted);
    if (!safeObs) continue;

    const extractorBy = byOf(r.extractor, 'extractor');

    if (r.name === 'sound.windows') {
      const merged = mergeSoundEvents(safeObs.value?.windows ?? []);
      merged.forEach((ev, idx) => {
        if (!isOwner && Array.isArray(hold) && overlaps(ev.from_s, ev.to_s, hold)) return;
        facts.push({
          id: `${r.id}:sound:${idx}`,
          subject: rangeUri(r.asset, String(ev.from_s), String(ev.to_s)),
          asset: r.asset,
          from_s: ev.from_s,
          to_s: ev.to_s,
          kind: 'sound_event',
          label: ev.label,
          value: { max_confidence: ev.max_confidence, windows: ev.windows },
          confidence: ev.confidence,
          source: 'measured',
          checked: 'measured',
          checked_by: null,
          by: extractorBy,
          at: r.time,
          note: null,
          class: 'D',
          observation: r.id,
        });
      });
      continue;
    }

    if (r.in_s === null || r.out_s === null) continue;
    const fromS = round6(r.in_s);
    const toS = round6(r.out_s);
    if (!isOwner && Array.isArray(hold)) {
      if ((r.name.startsWith('music.') || r.name.startsWith('speech.')) && heardHeld(hold, muted(r.run))) continue;
      if (overlaps(...heardRange(r.name, fromS, toS), hold)) continue;
    }
    const subj = rangeUri(r.asset, r.t_in ?? String(fromS), r.t_out ?? String(toS));

    if (r.name === 'segment.moment') {
      const whyList = Array.isArray(safeObs.value?.why) ? safeObs.value.why : [];
      facts.push({
        id: r.id,
        subject: subj,
        asset: r.asset,
        from_s: fromS,
        to_s: toS,
        kind: 'moment',
        label: whyList.length ? whyList.join(', ') : 'moment',
        value: safeObs.value,
        confidence: null,
        source: 'measured',
        checked: 'measured',
        checked_by: null,
        by: extractorBy,
        at: r.time,
        note: null,
        class: r.class,
        observation: r.id,
      });
    } else if (r.name === 'music.mark') {
      facts.push({
        id: r.id,
        subject: subj,
        asset: r.asset,
        from_s: fromS,
        to_s: toS,
        kind: 'music_mark',
        label: safeObs.value?.kind ?? 'mark',
        value: safeObs.value,
        confidence: typeof safeObs.value?.confidence === 'number' ? safeObs.value.confidence : null,
        source: 'measured',
        checked: 'measured',
        checked_by: null,
        by: extractorBy,
        at: r.time,
        note: null,
        class: r.class,
        observation: r.id,
      });
    } else if (r.name === 'music.phrase') {
      facts.push({
        id: r.id,
        subject: subj,
        asset: r.asset,
        from_s: fromS,
        to_s: toS,
        kind: 'music_phrase',
        label: safeObs.value?.bars ? `${safeObs.value.bars}-bar phrase` : 'phrase',
        value: safeObs.value,
        confidence: typeof safeObs.value?.confidence === 'number' ? safeObs.value.confidence : null,
        source: 'measured',
        checked: 'measured',
        checked_by: null,
        by: extractorBy,
        at: r.time,
        note: null,
        class: r.class,
        observation: r.id,
      });
    } else if (r.name === 'music.entry') {
      facts.push({
        id: r.id,
        subject: subj,
        asset: r.asset,
        from_s: fromS,
        to_s: toS,
        kind: 'music_entry',
        label: safeObs.value?.kind ?? 'entry',
        value: safeObs.value,
        confidence: typeof safeObs.value?.confidence === 'number' ? safeObs.value.confidence : null,
        source: 'measured',
        checked: 'measured',
        checked_by: null,
        by: extractorBy,
        at: r.time,
        note: null,
        class: r.class,
        observation: r.id,
      });
    } else if (r.name === 'music.ending') {
      facts.push({
        id: r.id,
        subject: subj,
        asset: r.asset,
        from_s: fromS,
        to_s: toS,
        kind: 'music_ending',
        label: safeObs.value?.kind ?? 'ending',
        value: safeObs.value,
        confidence: typeof safeObs.value?.confidence === 'number' ? safeObs.value.confidence : null,
        source: 'measured',
        checked: 'measured',
        checked_by: null,
        by: extractorBy,
        at: r.time,
        note: null,
        class: r.class,
        observation: r.id,
      });
    } else if (r.name === 'speech.text') {
      facts.push({
        id: r.id,
        subject: subj,
        asset: r.asset,
        from_s: fromS,
        to_s: toS,
        kind: 'speech',
        label: safeObs.value?.speaker ?? 'speech',
        value: {
          text: safeObs.value?.text ?? '',
          ...(safeObs.value?.speaker ? { speaker: safeObs.value.speaker } : {}),
          words: Array.isArray(safeObs.value?.words) ? safeObs.value.words.length : 0,
          locale: safeObs.value?.locale ?? null,
        },
        confidence: null,
        source: 'measured',
        checked: 'measured',
        checked_by: null,
        by: extractorBy,
        at: r.time,
        note: null,
        class: 'P',
        observation: r.id,
      });
    }
  }

  if (store.settingOf(project, 'vision.faces') === true) {
    try {
      const faceOut = facesOfProject(store, project, { reader });
      for (const cl of faceOut.clusters ?? []) {
        const byAsset = new Map();
        for (const ap of cl.appearances ?? []) {
          let arr = byAsset.get(ap.asset);
          if (!arr) { arr = []; byAsset.set(ap.asset, arr); }
          arr.push(ap.t);
        }
        for (const [assetId, times] of byAsset) {
          const hold = heldOf(assetId);
          if (!isOwner && hold === true) continue;
          times.sort((a, b) => a - b);
          const spans = [];
          for (const t of times) {
            const prev = spans[spans.length - 1];
            if (prev && t <= prev.to_s + FACE_MERGE_GAP_S) {
              prev.to_s = round6(Math.max(prev.to_s, t + 0.5));
              prev.count += 1;
            } else {
              spans.push({ from_s: round6(t), to_s: round6(t + 0.5), count: 1 });
            }
          }
          spans.forEach((sp, idx) => {
            if (!isOwner && Array.isArray(hold) && overlaps(sp.from_s, sp.to_s, hold)) return;
            facts.push({
              id: `face:${cl.id}:${assetId}:${idx}`,
              subject: rangeUri(assetId, String(sp.from_s), String(sp.to_s)),
              asset: assetId,
              from_s: sp.from_s,
              to_s: sp.to_s,
              kind: 'face_appearance',
              label: cl.id,
              value: { person: cl.id, appearances: sp.count },
              confidence: null,
              source: 'measured',
              checked: 'measured',
              checked_by: null,
              by: { kind: 'extractor', name: 'cut0.faces' },
              at: null,
              note: null,
              class: 'D',
            });
          });
        }
      }
    } catch { /* ignore if face observations absent */ }
  }

  facts.sort((a, b) => String(a.asset).localeCompare(String(b.asset)) || a.from_s - b.from_s || a.to_s - b.to_s || String(a.id).localeCompare(String(b.id)));
  return facts;
}

function cachedCorpus(store, project, reader, { bound = null } = {}) {
  const head = store.head?.()?.hash ?? null;
  if (!head) return buildCorpus(store, project, reader, { bound });
  let slot = factsCache.get(store);
  if (!slot || slot.head !== head) {
    slot = { head, entries: new Map() };
    factsCache.set(store, slot);
  }
  const visKey = reader.owner
    ? 'O'
    : `${reader.seen?.(project, 'D') ? 1 : 0}${reader.seen?.(project, 'P') ? 1 : 0}${canSeeSpeech(reader, project, 'P') ? 1 : 0}|${bound ?? ''}|${shownKey(reader.shown)}`;
  const key = `${project}\0${visKey}`;
  let list = slot.entries.get(key);
  if (!list) {
    list = buildCorpus(store, project, reader, { bound });
    if (slot.entries.size >= MAX_CACHE) slot.entries.clear();
    slot.entries.set(key, list);
  }
  return list;
}

export function queryRangeFacts(store, project, opts = {}, reader = OWNER_READER, { bound = null } = {}) {
  checkProjectId(project, 'project');
  const isOwner = !!reader.owner;
  const scope = !isOwner && typeof reader.lane === 'string' ? scopeOf(store, reader.lane) : null;
  if (scope && scope.project !== project) {
    throw new Refusal({ field: 'project', fix: `your work is in project ${scope.project}: query facts inside that project.` }, 403);
  }
  store.needProject(project);

  const {
    asset = null, kind = null, label = null, q = null,
    source = null, checked = null, from_s = null, to_s = null,
    include_measured = true, limit = DEFAULT_LIMIT,
  } = opts;

  const corpus = cachedCorpus(store, project, reader, { bound });
  const kindLower = kind ? kind.toLowerCase() : null;
  const labelLower = label ? label.toLowerCase() : null;
  const qTokens = q ? q.toLowerCase().split(/\s+/).filter(Boolean) : [];

  const matched = [];
  const kindCounts = new Map();
  const sourceCounts = { measured: 0, agent: 0, owner: 0 };

  for (const f of corpus) {
    if (!include_measured && f.source === 'measured' && !f.id.startsWith('rf')) continue;
    if (asset && f.asset !== asset) continue;
    if (kindLower && f.kind.toLowerCase() !== kindLower) continue;
    if (labelLower && !(typeof f.label === 'string' && f.label.toLowerCase().includes(labelLower))) continue;
    if (source && f.source !== source) continue;
    if (checked && f.checked !== checked) continue;
    if (from_s !== null && f.to_s < from_s) continue;
    if (to_s !== null && f.from_s > to_s) continue;
    if (qTokens.length) {
      const valText = f.kind === 'speech'
        ? String(f.value?.text ?? '')
        : (typeof f.value === 'string' ? f.value : '');
      const hay = `${f.kind} ${f.label ?? ''} ${f.note ?? ''} ${valText}`.toLowerCase();
      if (!qTokens.every((t) => hay.includes(t))) continue;
    }
    kindCounts.set(f.kind, (kindCounts.get(f.kind) ?? 0) + 1);
    if (sourceCounts[f.source] !== undefined) sourceCounts[f.source] += 1;
    matched.push(f);
  }

  const out = matched.slice(0, limit);
  return {
    project,
    total: matched.length,
    count: out.length,
    counts_by_source: sourceCounts,
    kinds: [...kindCounts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([k, count]) => ({ kind: k, count })),
    facts: out,
    line: `${matched.length} range fact${matched.length === 1 ? '' : 's'} in ${project}${kind ? ` (kind ${kind})` : ''}${asset ? ` on ${asset}` : ''}.`,
  };
}

// Concise verified facts summary for agent brief (stored confirmed/measured/owner facts only, capped at 50).
export function briefVerifiedFacts(store, project, { reader, limit = 50 } = {}) {
  const isOwner = !!reader.owner;
  const rows = store.listRangeFacts({ project, includeCrossProject: true, limit: 500 });
  const out = [];
  for (const rf of rows) {
    if (!['confirmed', 'measured'].includes(rf.checked)) continue;
    if (!canSeeFactClass(reader, project, rf.class, rf.kind)) continue;
    const hold = store.heldOf(rf.asset);
    if (!isOwner) {
      if (hold === true) continue;
      if (Array.isArray(hold) && !recordUnderHold({ asset: rf.asset, in_s: rf.from_s, out_s: rf.to_s }, hold)) continue;
    }
    out.push({
      id: rf.id,
      subject: rf.subject,
      asset: rf.asset,
      from_s: rf.from_s,
      to_s: rf.to_s,
      kind: rf.kind,
      label: rf.label ?? null,
      source: rf.source,
      checked: rf.checked,
      ...(rf.note ? { note: rf.note } : {}),
      ...(rf.project !== project ? { inherited: true } : {}),
    });
    if (out.length >= limit) break;
  }
  return out;
}

export function createRangeFactViews({ store }) {
  return {
    route(p, q) {
      if (p !== '/api/board/facts') return undefined;
      const project = q.get('project');
      checkProjectId(project, 'project');
      const opts = parseFactsQuery(q);
      return queryRangeFacts(store, project, opts, OWNER_READER);
    },
  };
}
