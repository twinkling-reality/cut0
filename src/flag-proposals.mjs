// Proposed flags with time ranges (proposals ONLY; holds remain strictly the owner's decision):
//   - number_plate: readable vehicle license / number plates in VLM OCR or descriptions
//   - readable_sign: readable signs / text in frame (VLM OCR)
//   - private_talk: locally detected private conversation cues (strictly Class D range only, zero words!)
//   - food: food / meal / restaurant clips (Vision labels + VLM cues)
//   - strangers: moments with strangers / staff / non-group people in frame
//
//   GET /api/board/flags?project=<id>[&kind=number_plate|readable_sign|private_talk|food|strangers&asset=<aid>&limit=200]
//   read("cut0://flags/<project>[?...]")
import { Refusal, checkProjectId } from './refusal.mjs';
import { onlyTakes } from './addresses.mjs';
import { round6 } from './records.mjs';
import { scopeOf } from './scene-work.mjs';
import { overlaps, heardRange, heardHeld, mutedBy } from './holds.mjs';
import { peoplePerMoment } from './people-moments.mjs';
import { readerKey } from './reader-key.mjs';
import { forgettable } from './newest.mjs';

const OWNER_READER = Object.freeze({ owner: true, seen: () => true, shown: () => true });
export const FLAG_KINDS = Object.freeze(['number_plate', 'readable_sign', 'private_talk', 'food', 'strangers']);
const flagsCache = forgettable();

const PLATE_RE = /\b(?:license\s*plate|licence\s*plate|number\s*plate|registration\s*plate)\b/i;
const PLATE_OCR_RE = /\b[A-Z]{2,3}[\s-]?\d{2,4}\b/;
const FOOD_VISION_RE = /\b(?:food|meal|dish|breakfast|lunch|dinner|pizza|burger|sushi|noodle|ramen|dessert|cake|coffee|drink|beverage|restaurant|cafe|bakery|cuisine|plate|bowl|steak|pasta|salad|sandwich|seafood|ice_cream)\b/i;
const FOOD_VLM_RE = /\b(?:food|meal|dinner|breakfast|lunch|eating|plate of|bowl of|dish|burger|pizza|sushi|ramen|dessert|restaurant|cafe table|coffee cup|menu)\b/i;
// Words that often stand in talk nobody meant for a film: health, work, money, the law, family, what
// opens an account or a door, and what somebody asks to keep quiet.
const PRIVATE_TALK_RE = new RegExp(`\\b(?:${[
  'doctor|hospital|diagnos(?:is|ed)|test results|prescription|medication|therapist|therapy|pregnant|surgery',
  'got fired|laid off|quit my job|my boss|job interview|salary|pay rise|rent|mortgage|in debt|loan|how much did',
  'police|cops?|arrested|lawyer|court date|in court|fined|parking ticket|speeding ticket|pulled over|insurance claim',
  'divorced?|custody|broke up|breaking up|funeral',
  'passport|credit card|bank account|password|pin number|door code|social security|booking confirmation|flight number|room number|address is|phone number|email is',
  "texted me|don'?t tell|keep it secret|between us|off the record|private",
].join('|')})\\b`, 'i');
const STRANGER_VLM_RE = /\b(?:driver|guide|staff|employee|waiter|waitress|cashier|tourists|passersby|bystanders|crowd of strangers|other visitors)\b/i;

export function parseFlagsQuery(q) {
  onlyTakes(q, 'flags');
  const kind = q.get('kind') ? String(q.get('kind')).trim() : null;
  if (kind && !FLAG_KINDS.includes(kind)) {
    throw new Refusal({ field: 'kind', fix: `kind must be one of ${FLAG_KINDS.join(', ')}.` });
  }
  const asset = q.get('asset') ? String(q.get('asset')).trim() : null;
  if (asset && !/^a[0-9a-f]{16}$/.test(asset)) throw new Refusal({ field: 'asset', fix: 'asset is an asset id like a0123456789abcdef.' });
  let limit = 200;
  const rawLim = q.get('limit');
  if (rawLim !== null && rawLim !== '') {
    if (!/^\d{1,4}$/.test(rawLim) || Number(rawLim) < 1) throw new Refusal({ field: 'limit', fix: 'limit is 1 to 1000.' });
    limit = Math.min(1000, Number(rawLim));
  }
  return { kind, asset, limit };
}

function buildFlagsSnapshot(store, project, reader) {
  const isOwner = !!reader.owner;
  const head = store.head?.()?.hash ?? null;
  const visKey = `${project}\0${readerKey(reader, project)}`;
  if (head) {
    let entry = flagsCache.get(store);
    if (!entry || entry.head !== head) {
      entry = { head, byKey: new Map() };
      flagsCache.set(store, entry);
    }
    const hit = entry.byKey.get(visKey);
    if (hit) return hit;
  }

  const db = store.db;
  const muted = mutedBy(store);
  const proposals = [];

  const pushProposal = (p) => {
    const hold = store.heldOf(p.asset);
    const alreadyHeld = hold === true || (Array.isArray(hold) && overlaps(p.in_s, p.out_s, hold));
    if (hold === true || (!isOwner && alreadyHeld)) return;
    proposals.push({
      asset: p.asset,
      in_s: round6(p.in_s),
      out_s: round6(p.out_s),
      kind: p.kind,
      proposal: true,
      held: alreadyHeld,
      source: p.source,
      reason: p.reason,
      confidence: p.confidence ?? 0.75,
    });
  };

  // 1. VLM shots -> number_plate, readable_sign, food, strangers (staff/crowd cues)
  const vlmRows = db.prepare(`
    SELECT asset, in_s, out_s, value FROM observations
    WHERE project = ? AND name = 'vlm.shot' AND asset IS NOT NULL AND in_s IS NOT NULL AND out_s IS NOT NULL
    ORDER BY event DESC
  `).all(project);
  const seenVlm = new Set();
  for (const r of vlmRows) {
    const spanKey = `${r.asset}:${Math.round(Number(r.in_s) * 2)}:${Math.round(Number(r.out_s) * 2)}`;
    if (seenVlm.has(spanKey)) continue;
    seenVlm.add(spanKey);
    let val = null;
    try { val = JSON.parse(r.value); } catch { continue; }
    if (!val) continue;
    const inS = Number(r.in_s);
    const outS = Number(r.out_s);
    const ocrArr = Array.isArray(val.ocr_signs) ? val.ocr_signs.filter((x) => typeof x === 'string' && x.trim()) : (typeof val.ocr_signs === 'string' && val.ocr_signs.trim() ? [val.ocr_signs.trim()] : []);
    const textBlob = [val.shot_description, val.action, val.place_setting, val.quality_notes, ...ocrArr].filter(Boolean).join(' ');

    if (PLATE_RE.test(textBlob) || ocrArr.some((s) => PLATE_OCR_RE.test(s))) {
      pushProposal({ asset: r.asset, in_s: inS, out_s: outS, kind: 'number_plate', source: 'vlm.shot', reason: 'possible vehicle number plate visible in frame', confidence: 0.85 });
    }
    if (ocrArr.length > 0) {
      pushProposal({ asset: r.asset, in_s: inS, out_s: outS, kind: 'readable_sign', source: 'vlm.shot', reason: `${ocrArr.length} readable sign${ocrArr.length === 1 ? '' : 's'} detected in frame`, confidence: 0.8 });
    }
    if (FOOD_VLM_RE.test(textBlob)) {
      pushProposal({ asset: r.asset, in_s: inS, out_s: outS, kind: 'food', source: 'vlm.shot', reason: 'food or meal setting detected', confidence: 0.78 });
    }
    if (STRANGER_VLM_RE.test(textBlob)) {
      pushProposal({ asset: r.asset, in_s: inS, out_s: outS, kind: 'strangers', source: 'vlm.shot', reason: 'staff or non-group bystanders detected in frame', confidence: 0.7 });
    }
  }

  // 2. Vision labels -> food (when not already covered by VLM)
  const visRows = db.prepare(`
    SELECT asset, value FROM observations
    WHERE project = ? AND name = 'vision.frames' AND asset IS NOT NULL
    ORDER BY event DESC
  `).all(project);
  const seenVis = new Set();
  for (const r of visRows) {
    if (seenVis.has(r.asset)) continue;
    seenVis.add(r.asset);
    let frames = [];
    try { frames = JSON.parse(r.value)?.frames ?? []; } catch { continue; }
    let runStart = null;
    let runEnd = null;
    for (const f of frames) {
      const ft = Number(f.t);
      if (!Number.isFinite(ft)) continue;
      const isFood = (f.labels ?? []).some((p) => {
        const lbl = Array.isArray(p) ? String(p[0] ?? '') : String(p ?? '');
        const conf = Array.isArray(p) ? Number(p[1] ?? 1) : 1;
        return conf >= 0.45 && FOOD_VISION_RE.test(lbl);
      });
      if (isFood) {
        if (runStart === null) runStart = ft;
        runEnd = ft + 1;
      } else if (runStart !== null) {
        pushProposal({ asset: r.asset, in_s: runStart, out_s: runEnd, kind: 'food', source: 'vision.frames', reason: 'food label detected', confidence: 0.72 });
        runStart = null;
        runEnd = null;
      }
    }
    if (runStart !== null) {
      pushProposal({ asset: r.asset, in_s: runStart, out_s: runEnd, kind: 'food', source: 'vision.frames', reason: 'food label detected', confidence: 0.72 });
    }
  }

  // 3. Local speech privacy cues -> private_talk (Class D time range ONLY, zero words emitted!)
  const spRows = db.prepare(`
    SELECT asset, run, in_s, out_s, value FROM observations
    WHERE project = ? AND name = 'speech.text' AND asset IS NOT NULL AND in_s IS NOT NULL AND out_s IS NOT NULL
    ORDER BY event DESC
  `).all(project);
  const topSpRun = new Map();
  for (const r of spRows) {
    const runNum = Number(String(r.run).slice(1));
    const cur = topSpRun.get(r.asset);
    if (cur === undefined) topSpRun.set(r.asset, runNum);
    else if (runNum !== cur) continue;
    const hold = store.heldOf(r.asset);
    if (hold === true || (!isOwner && (heardHeld(hold, muted(r.run)) || (Array.isArray(hold) && overlaps(...heardRange('speech.text', Number(r.in_s), Number(r.out_s)), hold))))) continue;
    let txt = '';
    try { txt = String(JSON.parse(r.value)?.text ?? ''); } catch { continue; }
    if (PRIVATE_TALK_RE.test(txt)) {
      pushProposal({ asset: r.asset, in_s: Number(r.in_s), out_s: Number(r.out_s), kind: 'private_talk', source: 'speech.local', reason: 'possible private topic in speech (review before use)', confidence: 0.75 });
    }
  }

  // 4. Strangers from people-moments (nobody known in frame)
  try {
    const pm = peoplePerMoment(store, project, { strangers: true, limit: 1000 }, reader);
    for (const m of pm.moments) {
      pushProposal({ asset: m.asset, in_s: m.in_s, out_s: m.out_s, kind: 'strangers', source: 'people-moments', reason: 'people in frame with no known group person key', confidence: 0.72 });
    }
  } catch { /* faces off */ }

  // Merge overlapping proposals of the same (asset, kind)
  proposals.sort((a, b) => a.asset.localeCompare(b.asset) || a.kind.localeCompare(b.kind) || a.in_s - b.in_s);
  const merged = [];
  for (const p of proposals) {
    const prev = merged[merged.length - 1];
    if (prev && prev.asset === p.asset && prev.kind === p.kind && p.in_s <= prev.out_s + 1.0) {
      prev.out_s = round6(Math.max(prev.out_s, p.out_s));
      prev.confidence = Math.max(prev.confidence, p.confidence);
      prev.held = prev.held || p.held;
    } else {
      merged.push(p);
    }
  }

  const snap = { proposals: merged };
  if (head) flagsCache.get(store)?.byKey.set(visKey, snap);
  return snap;
}

export function projectFlagProposals(store, project, opts = {}, reader = OWNER_READER) {
  checkProjectId(project, 'project');
  const isOwner = !!reader.owner;
  const scope = !isOwner && typeof reader.lane === 'string' ? scopeOf(store, reader.lane) : null;
  if (scope && scope.project !== project) {
    throw new Refusal({ field: 'project', fix: `your work is in project ${scope.project}: read flags inside that project.` }, 403);
  }
  store.needProject(project);

  const snap = buildFlagsSnapshot(store, project, reader);
  let list = snap.proposals;
  if (opts.kind) list = list.filter((p) => p.kind === opts.kind);
  if (opts.asset) list = list.filter((p) => p.asset === opts.asset);

  const byKind = {};
  for (const k of FLAG_KINDS) byKind[k] = list.filter((p) => p.kind === k).length;
  const limit = opts.limit ?? 200;

  return {
    project,
    proposals_only: true,
    note: 'Proposals only. Holds remain strictly an owner decision.',
    total: list.length,
    counts: byKind,
    flags: list.slice(0, limit),
    line: `${list.length} proposed flag${list.length === 1 ? '' : 's'} in ${project} (${FLAG_KINDS.map((k) => `${k}: ${byKind[k]}`).join(', ')}).`,
  };
}

export function createFlagsViews({ store }) {
  return {
    route(p, q) {
      if (p !== '/api/board/flags') return undefined;
      const project = q.get('project');
      checkProjectId(project, 'project');
      return projectFlagProposals(store, project, parseFlagsQuery(q), OWNER_READER);
    },
  };
}
