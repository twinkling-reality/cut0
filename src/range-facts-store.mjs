// Canonical hash-chained range fact schema, validation, event projection, and store helpers.
// Zero fixed enum on kind or label: open-vocabulary facts attached to cut0://range/<asset>/<in>-<out>,
// supporting measured, agent, and owner sources plus peer/critic/owner verification.
import { readRangeUri } from './time.mjs';
import { STAYS } from './clips-out.mjs';
import { Refusal, isStr, isNum, singleLine, unknownFields } from './refusal.mjs';
import { ASSET_ID, CLASSES, round6, readTime, toRange, rangeUri } from './records.mjs';
import { hearsOfClip } from './own-film.mjs';
import { clockFix } from './clock-kinds.mjs';

export const RANGE_FACT_KINDS = Object.freeze({
  owner: ['range_fact', 'range_fact_check'],
  agent: ['range_fact', 'range_fact_check'],
  daemon: ['range_fact', 'range_fact_check'],
});

export const RANGE_FACT_VIEWS = `
CREATE TABLE IF NOT EXISTS range_facts (
  id TEXT PRIMARY KEY,
  event INTEGER NOT NULL,
  time TEXT NOT NULL,
  project TEXT NOT NULL,
  author TEXT NOT NULL,
  actor_type TEXT NOT NULL,
  asset TEXT NOT NULL,
  subject TEXT NOT NULL,
  t_in TEXT,
  t_out TEXT,
  from_s REAL NOT NULL,
  to_s REAL NOT NULL,
  kind TEXT NOT NULL,
  label TEXT,
  value TEXT,
  raw TEXT,
  confidence REAL,
  source TEXT NOT NULL,
  analyzer TEXT,
  analyzer_version TEXT,
  run_id TEXT,
  checked TEXT NOT NULL,
  checked_by TEXT,
  checked_by_type TEXT,
  checked_at TEXT,
  checked_note TEXT,
  note TEXT,
  supersedes TEXT,
  superseded_by TEXT,
  class TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS range_facts_proj_asset ON range_facts (project, asset, from_s, to_s);
CREATE INDEX IF NOT EXISTS range_facts_proj_kind ON range_facts (project, kind, checked, event);
CREATE INDEX IF NOT EXISTS range_facts_asset_global ON range_facts (asset, kind, checked);
CREATE INDEX IF NOT EXISTS range_facts_analyzer ON range_facts (project, analyzer, analyzer_version, asset);
`;

export const RANGE_FACT_TABLES = ['range_facts'];

export const DEAD_RANGE_KIND_RE = /^(?:dead(?:[_ .-]?range)?|unusable|bad[_ .-]?take|outtake|avoid|skip(?:[_ .-]?range)?)$/i;
export const PAYOFF_KIND_RE = /^(?:payoff|action[_ .-]?payoff|completion|climax|peak|action[_ .-]?peak|punchline|landing)$/i;

const MAX_VALUE_BYTES = 16 * 1024;
const RF_ID = /^rf\d+$/;
const CHECK_ACTIONS = Object.freeze({
  confirm: 'confirmed',
  confirmed: 'confirmed',
  verify: 'confirmed',
  verified: 'confirmed',
  reject: 'rejected',
  rejected: 'rejected',
  dispute: 'rejected',
  disputed: 'rejected',
  unverified: 'unverified',
});

// Distinguish range facts from platform facts inside propose.facts / op fact.
export function isRangeFactInput(item) {
  if (!item || typeof item !== 'object' || Array.isArray(item)) return false;
  if (item.platform !== undefined && item.asset === undefined && item.range === undefined) return false;
  return item.asset !== undefined
    || item.range !== undefined
    || item.from_s !== undefined
    || item.to_s !== undefined
    || item.kind !== undefined;
}

function cleanOpenText(v, field, max) {
  if (v === undefined || v === null || v === '') return null;
  if (typeof v !== 'string' || v.length > max * 4) {
    throw new Refusal({ field, fix: `${field} is text of up to ${max} characters.` });
  }
  const s = singleLine(v);
  if (!s || s.length > max) {
    throw new Refusal({ field, fix: `${field} is non-empty text of up to ${max} characters.` });
  }
  return s;
}

function parseBound(raw, field) {
  if (raw === undefined || raw === null) return null;
  if (typeof raw === 'number') {
    if (!Number.isFinite(raw) || raw < 0 || raw > 1e9) {
      throw new Refusal({ field, fix: `${field} is a non-negative number of seconds.` });
    }
    return raw;
  }
  const q = readTime(raw);
  if (!q) throw new Refusal({ field, fix: `${field} is a non-negative number of seconds or exact fraction like "75/2".` });
  return q.toNumber();
}

export function rangeFactStore(db, { append, tx, needProject, getAsset, inProject }) {
  const get = (sql, ...a) => db.prepare(sql).get(...a);
  const all = (sql, ...a) => db.prepare(sql).all(...a);

  function rowOut(r) {
    if (!r) return null;
    let val = null;
    if (r.value !== null && r.value !== undefined) {
      try { val = JSON.parse(r.value); } catch { val = r.value; }
    }
    let raw = null;
    if (r.raw !== null && r.raw !== undefined) {
      try { raw = JSON.parse(r.raw); } catch { raw = r.raw; }
    }
    const analyzerName = r.analyzer ?? r.author ?? null;
    const analyzerVer = r.analyzer_version ?? null;
    return {
      id: r.id,
      uri: `cut0://fact/${r.id}`,
      subject: r.subject,
      project: r.project,
      asset: r.asset,
      in: r.t_in ?? null,
      out: r.t_out ?? null,
      from_s: r.from_s,
      to_s: r.to_s,
      kind: r.kind,
      label: r.label ?? null,
      value: val,
      raw,
      confidence: r.confidence ?? null,
      source: r.source,
      analyzer: {
        name: analyzerName,
        version: analyzerVer,
        ...(r.run_id ? { run: r.run_id } : {}),
      },
      checked: r.checked,
      checked_by: r.checked_by ?? null,
      checked_by_type: r.checked_by_type ?? null,
      checked_at: r.checked_at ?? null,
      checked_note: r.checked_note ?? null,
      author: r.author,
      actor_type: r.actor_type,
      time: r.time,
      note: r.note ?? null,
      supersedes: r.supersedes ?? null,
      superseded_by: r.superseded_by ?? null,
      class: r.class,
      event: r.event,
    };
  }

  function buildRangeFactDraft(env, project, input) {
    needProject(project);
    if (!input || typeof input !== 'object' || Array.isArray(input)) {
      throw new Refusal({ field: 'fact', fix: 'a range fact is {"asset", "from_s", "to_s", "kind", "label"?, "value"?, "confidence"?, "note"?, "class"?}.' });
    }
    const allowed = [
      'asset', 'range', 'from_s', 'to_s', 'in', 'out', 'kind', 'label', 'value', 'raw',
      'confidence', 'source', 'analyzer', 'analyzer_version', 'run', 'checked', 'note', 'class', 'supersedes', 'project',
    ];
    const bad = unknownFields(input, allowed, { what: 'range fact' });
    if (bad.length) throw new Refusal(bad);

    let assetId = input.asset;
    let rawFrom = input.from_s !== undefined ? input.from_s : input.in;
    let rawTo = input.to_s !== undefined ? input.to_s : input.out;

    if (input.range !== undefined && input.range !== null) {
      if (typeof input.range === 'string') {
        const m = readRangeUri(input.range.trim());
        if (!m) throw new Refusal({ field: 'range', fix: 'range is cut0://range/<asset>/<in>-<out> or {"asset", "from_s", "to_s"}.' });
        assetId = assetId ?? m.asset;
        if (rawFrom === undefined) rawFrom = m.in;
        if (rawTo === undefined) rawTo = m.out;
      } else if (typeof input.range === 'object' && !Array.isArray(input.range)) {
        assetId = assetId ?? input.range.asset;
        if (rawFrom === undefined) rawFrom = input.range.from_s !== undefined ? input.range.from_s : input.range.in;
        if (rawTo === undefined) rawTo = input.range.to_s !== undefined ? input.range.to_s : input.range.out;
      } else {
        throw new Refusal({ field: 'range', fix: 'range is cut0://range/<asset>/<in>-<out> or {"asset", "from_s", "to_s"}.' });
      }
    }

    if (typeof assetId !== 'string' || !ASSET_ID.test(assetId) || !inProject(project, assetId)) {
      throw new Refusal({ field: 'asset', fix: `asset ${JSON.stringify(assetId)} is not in project ${project}.` }, 404);
    }
    const asset = getAsset(assetId);
    if (!asset) {
      throw new Refusal({ field: 'asset', fix: `asset ${JSON.stringify(assetId)} does not exist.` }, 404);
    }

    const fromNum = parseBound(rawFrom, 'from_s');
    const toNum = parseBound(rawTo, 'to_s');
    let fromS;
    let toS;
    let tIn = null;
    let tOut = null;
    let subject;

    if (asset.type === 'image') {
      fromS = round6(fromNum ?? 0);
      toS = round6(toNum ?? fromS);
      if (toS < fromS) throw new Refusal({ field: 'to_s', fix: 'to_s must be greater than or equal to from_s.' });
      tIn = String(fromS);
      tOut = String(toS);
      subject = rangeUri(asset.id, tIn, tOut);
    } else {
      if (fromNum === null || toNum === null) {
        throw new Refusal({ field: fromNum === null ? 'from_s' : 'to_s', fix: 'give from_s and to_s in seconds (with to_s >= from_s).' });
      }
      if (toNum < fromNum) {
        throw new Refusal({ field: 'to_s', fix: 'to_s must be greater than or equal to from_s.' });
      }
      const dur = Number(asset.duration);
      if (Number.isFinite(dur) && dur > 0 && toNum > dur + 0.1) {
        throw new Refusal({ field: 'to_s', fix: `to_s (${round6(toNum)} s) is past the end of ${asset.id} (${dur} s).` });
      }
      if (toNum > fromNum) {
        try {
          const snapped = toRange(asset, rawFrom, rawTo, 'from_s');
          tIn = snapped.in.toString();
          tOut = snapped.out.toString();
          fromS = round6(snapped.in.toNumber());
          toS = round6(snapped.out.toNumber());
          subject = rangeUri(asset.id, tIn, tOut);
        } catch (e) {
          // If an asset has no grid or sub-frame point range, preserve exact numeric bounds.
          fromS = round6(fromNum);
          toS = round6(Math.min(toNum, Number.isFinite(dur) && dur > 0 ? dur : toNum));
          tIn = String(fromS);
          tOut = String(toS);
          subject = rangeUri(asset.id, tIn, tOut);
        }
      } else {
        fromS = round6(fromNum);
        toS = fromS;
        tIn = String(fromS);
        tOut = String(toS);
        subject = rangeUri(asset.id, tIn, tOut);
      }
    }

    const kind = cleanOpenText(input.kind, 'kind', 80);
    if (!kind) throw new Refusal({ field: 'kind', fix: 'add kind: open-vocabulary fact kind (e.g. "payoff", "dead_range", "talking_to_camera").' });
    const label = cleanOpenText(input.label, 'label', 200);
    const note = cleanOpenText(input.note, 'note', 1000);

    let value = null;
    if (input.value !== undefined) {
      const sz = Buffer.byteLength(JSON.stringify(input.value) ?? '');
      if (sz > MAX_VALUE_BYTES) throw new Refusal({ field: 'value', fix: `value is ${sz} bytes; maximum is ${MAX_VALUE_BYTES}.` });
      value = input.value;
    }
    const wrong = clockFix(kind, value, assetId, (id) => typeof id === 'string' && inProject(project, id)); if (wrong) throw new Refusal({ field: 'value', fix: wrong });

    let raw = null;
    if (input.raw !== undefined && input.raw !== null) {
      const sz = Buffer.byteLength(JSON.stringify(input.raw) ?? '');
      if (sz > MAX_VALUE_BYTES) throw new Refusal({ field: 'raw', fix: `raw is ${sz} bytes; maximum is ${MAX_VALUE_BYTES}.` });
      raw = input.raw;
    }

    let analyzer = null;
    let analyzerVersion = null;
    let runId = null;
    if (input.analyzer && typeof input.analyzer === 'object' && !Array.isArray(input.analyzer)) {
      const badAn = unknownFields(input.analyzer, ['name', 'version', 'run'], { what: 'analyzer' });
      if (badAn.length) throw new Refusal(badAn);
      analyzer = cleanOpenText(input.analyzer.name, 'analyzer.name', 120);
      analyzerVersion = cleanOpenText(input.analyzer.version, 'analyzer.version', 120);
      runId = cleanOpenText(input.analyzer.run, 'analyzer.run', 80);
    } else if (input.analyzer !== undefined) {
      analyzer = cleanOpenText(input.analyzer, 'analyzer', 120);
    }
    if (input.analyzer_version !== undefined) {
      analyzerVersion = cleanOpenText(input.analyzer_version, 'analyzer_version', 120);
    }
    if (input.run !== undefined) {
      runId = cleanOpenText(input.run, 'run', 80);
    }
    if (!analyzer) analyzer = env.tool ?? env.actor ?? null;
    if (!analyzerVersion) analyzerVersion = env.version ?? env.model ?? null;
    if (!runId && env.run) runId = String(env.run);

    let confidence = null;
    if (input.confidence !== undefined && input.confidence !== null) {
      if (!isNum(input.confidence) || input.confidence < 0 || input.confidence > 1) {
        throw new Refusal({ field: 'confidence', fix: 'confidence is a number from 0 to 1.' });
      }
      confidence = round6(input.confidence);
    }

    // Source and initial checked state are bound to the caller's actual identity, never spoofed.
    let source;
    let checked;
    if (env.type === 'owner') {
      if (input.source !== undefined && !['owner', 'measured'].includes(input.source)) {
        throw new Refusal({ field: 'source', fix: 'owner range facts use source "owner" (default) or "measured".' });
      }
      source = input.source ?? 'owner';
      checked = input.checked !== undefined ? (CHECK_ACTIONS[String(input.checked).toLowerCase()] ?? (input.checked === 'measured' ? 'measured' : null)) : (source === 'measured' ? 'measured' : 'confirmed');
      if (!checked) throw new Refusal({ field: 'checked', fix: 'checked is measured, unverified, confirmed, or rejected.' });
    } else if (env.type === 'daemon' || env.type === 'extractor') {
      source = 'measured';
      checked = 'measured';
    } else {
      if (input.source !== undefined && input.source !== 'agent') {
        throw new Refusal({ field: 'source', fix: 'agents only write facts with source "agent".' }, 403);
      }
      if (input.checked !== undefined && input.checked !== 'unverified') {
        throw new Refusal({ field: 'checked', fix: 'new agent facts start as checked: "unverified"; peer/critic/owner verification updates them.' }, 403);
      }
      source = 'agent';
      checked = 'unverified';
    }

    let supersedes = null;
    if (input.supersedes !== undefined && input.supersedes !== null) {
      if (!isStr(input.supersedes) || !RF_ID.test(input.supersedes)) {
        throw new Refusal({ field: 'supersedes', fix: 'supersedes is a range fact id like "rf12".' });
      }
      const old = get('SELECT id, project, author, actor_type, superseded_by FROM range_facts WHERE id = ?', input.supersedes);
      if (!old || old.project !== project) {
        throw new Refusal({ field: 'supersedes', fix: `range fact ${input.supersedes} does not exist in project ${project}.` }, 404);
      }
      if (old.superseded_by) {
        throw new Refusal({ field: 'supersedes', fix: `range fact ${old.id} was already superseded by ${old.superseded_by}.` }, 409);
      }
      if (env.type !== 'owner' && old.actor_type === 'owner') {
        throw new Refusal({ field: 'supersedes', fix: `${old.id} was set by the owner: a lane cannot supersede it.` }, 422);
      }
      if (env.type !== 'owner' && old.author !== env.actor) {
        throw new Refusal({ field: 'supersedes', fix: `${old.id} is ${old.author}'s: supersede only your own range facts, or dispute it with a check.` }, 403);
      }
      supersedes = old.id;
    }

    const cls = input.class ?? 'D';
    if (!CLASSES.includes(cls)) throw new Refusal({ field: 'class', fix: 'class is "D", "P", or "N".' });

    return {
      kind: 'range_fact',
      project,
      ref_prefix: 'rf',
      about: { asset: asset.id, in: tIn, out: tOut },
      class: cls,
      payload: {
        asset: asset.id,
        subject,
        t_in: tIn,
        t_out: tOut,
        from_s: fromS,
        to_s: toS,
        kind,
        ...(label !== null ? { label } : {}),
        ...(value !== null ? { value } : {}),
        ...(raw !== null ? { raw } : {}),
        ...(confidence !== null ? { confidence } : {}),
        source,
        ...(analyzer !== null ? { analyzer } : {}),
        ...(analyzerVersion !== null ? { analyzer_version: analyzerVersion } : {}),
        ...(runId !== null ? { run_id: runId } : {}),
        checked,
        ...(note !== null ? { note } : {}),
        ...(supersedes ? { supersedes } : {}),
      },
    };
  }

  function buildRangeFactCheckDraft(env, project, input) {
    needProject(project);
    if (!input || typeof input !== 'object' || Array.isArray(input)) {
      throw new Refusal({ field: 'fact_check', fix: 'a fact check is {"fact": "rf12", "checked": "confirmed" | "rejected", "note"?}.' });
    }
    const bad = unknownFields(input, ['fact', 'id', 'checked', 'action', 'note', 'project'], { what: 'range fact check' });
    if (bad.length) throw new Refusal(bad);

    const factId = input.fact ?? input.id;
    if (!isStr(factId) || !RF_ID.test(factId)) {
      throw new Refusal({ field: 'fact', fix: 'fact is a range fact id like "rf12".' });
    }
    const row = get('SELECT * FROM range_facts WHERE id = ?', factId);
    if (!row || row.project !== project) {
      throw new Refusal({ field: 'fact', fix: `range fact ${factId} does not exist in project ${project}.` }, 404);
    }

    const rawAction = input.checked ?? input.action;
    const targetState = typeof rawAction === 'string' ? CHECK_ACTIONS[rawAction.trim().toLowerCase()] : null;
    if (!targetState) {
      throw new Refusal({ field: 'checked', fix: 'checked/action is one of confirm, confirmed, reject, rejected, dispute, or (owner only) unverified.' });
    }
    if (targetState === 'unverified' && env.type !== 'owner') {
      throw new Refusal({ field: 'checked', fix: 'only the owner resets a fact back to unverified.' }, 403);
    }
    if (env.type === 'agent') {
      if (row.actor_type === 'owner' || row.checked_by_type === 'owner') {
        throw new Refusal({ field: 'fact', fix: `${row.id} was established or verified by the owner: a lane cannot change it.` }, 422);
      }
      if (targetState === 'confirmed' && row.author === env.actor) {
        throw new Refusal({ field: 'fact', fix: `${row.id} is your own fact: confirmation requires a peer lane, critic, or the owner.` }, 403);
      }
    }
    const note = cleanOpenText(input.note, 'note', 1000);
    const isDispute = typeof rawAction === 'string' && rawAction.trim().toLowerCase().startsWith('disput');
    return {
      kind: 'range_fact_check',
      project,
      ref: row.id,
      about: { asset: row.asset, in: row.t_in, out: row.t_out },
      class: row.class,
      payload: {
        fact: row.id,
        checked: targetState,
        ...(isDispute ? { dispute: true } : {}),
        ...(note !== null ? { note } : {}),
      },
    };
  }

  return {
    rangeFactDraft: buildRangeFactDraft,
    rangeFactCheckDraft: buildRangeFactCheckDraft,
    addRangeFact(env, project, input) {
      const d = buildRangeFactDraft(env, project, input);
      const ev = tx(() => append({ ...env, project, ref: (id) => `rf${id}`, about: d.about, class: d.class }, 'range_fact', d.payload));
      return rowOut(get('SELECT * FROM range_facts WHERE id = ?', ev.ref));
    },
    checkRangeFact(env, project, input) {
      const d = buildRangeFactCheckDraft(env, project, input);
      tx(() => append({ ...env, project, ref: d.ref, about: d.about, class: d.class }, 'range_fact_check', d.payload));
      return rowOut(get('SELECT * FROM range_facts WHERE id = ?', d.ref));
    },
    getRangeFact(id) {
      return rowOut(get('SELECT * FROM range_facts WHERE id = ?', id));
    },
    listRangeFacts({ project, asset, kind, checked, live = true, overlap, includeCrossProject = false, limit = 5000 } = {}) {
      const where = [];
      const args = [];
      if (project && includeCrossProject) {
        // What was said of a clip in another film is read here while the clip is in this one, whether
        // or not it is out of that one.
        where.push(`((project = ? AND ${STAYS('range_facts')}) OR (class = 'D' AND checked IN ('confirmed', 'measured') AND asset IN (SELECT asset FROM asset_paths WHERE project = ?)))`);
        args.push(project, project);
      } else if (project) {
        where.push('project = ?');
        args.push(project);
      }
      if (asset) { where.push('asset = ?'); args.push(asset); }
      if (kind) { where.push('lower(kind) = lower(?)'); args.push(kind); }
      if (checked) { where.push('checked = ?'); args.push(checked); }
      if (live) where.push('superseded_by IS NULL');
      if (overlap) { where.push('from_s <= ? AND to_s >= ?'); args.push(overlap[1], overlap[0]); }
      return all(`SELECT * FROM ${project && includeCrossProject ? 'main.' : ''}range_facts ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY asset, from_s, event LIMIT ?`, ...args, limit).filter((r) => hearsOfClip(r.project)).map(rowOut);
    },
  };
}

export function applyRangeFacts({ db, index }, ev, p) {
  if (ev.kind === 'range_fact') {
    const checkedBy = ev.actor_type === 'owner' ? ev.actor : null;
    const checkedByType = ev.actor_type === 'owner' ? 'owner' : null;
    const checkedAt = ev.actor_type === 'owner' ? ev.time : null;
    const analyzer = p.analyzer ?? ev.actor_tool ?? ev.actor ?? null;
    const analyzerVersion = p.analyzer_version ?? ev.actor_version ?? null;
    const runId = p.run_id ?? ev.run ?? null;
    db.prepare(`INSERT INTO main.range_facts (
      id, event, time, project, author, actor_type, asset, subject, t_in, t_out, from_s, to_s,
      kind, label, value, raw, confidence, source, analyzer, analyzer_version, run_id,
      checked, checked_by, checked_by_type, checked_at, checked_note,
      note, supersedes, superseded_by, class
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, NULL, ?)`).run(
      ev.ref, ev.id, ev.time, ev.project, ev.actor, ev.actor_type, p.asset, p.subject,
      p.t_in ?? null, p.t_out ?? null, p.from_s, p.to_s,
      p.kind, p.label ?? null, p.value !== undefined ? JSON.stringify(p.value) : null,
      p.raw !== undefined ? JSON.stringify(p.raw) : null,
      p.confidence ?? null,
      p.source, analyzer, analyzerVersion, runId,
      p.checked, checkedBy, checkedByType, checkedAt,
      p.note ?? null, p.supersedes ?? null, ev.class,
    );
    if (p.supersedes) {
      db.prepare('UPDATE main.range_facts SET superseded_by = ? WHERE id = ?').run(ev.ref, p.supersedes);
    }
    // Index open-vocabulary kind, label, and note into FTS (never lyric text: lyric_line facts carry no raw lyrics).
    const parts = [p.kind.replace(/[_.-]+/g, ' '), p.label ?? '', p.note ?? ''];
    if (typeof p.value === 'string' && p.kind !== 'lyric_line') parts.push(p.value);
    index?.(parts.filter(Boolean).join(' '), ev.ref, 'range_fact', ev.project, ev.class, p.asset);
    return true;
  }
  if (ev.kind === 'range_fact_check') {
    db.prepare(`UPDATE main.range_facts SET checked = ?, checked_by = ?, checked_by_type = ?, checked_at = ?, checked_note = ? WHERE id = ?`)
      .run(p.checked, ev.actor, ev.actor_type, ev.time, p.note ?? null, p.fact);
    return true;
  }
  return false;
}

// Fast lookup of active verified/owner/measured dead_range and payoff facts per asset in a project.
// Used directly by rankMoments, assembleBeatFit, and continuity checks (zero circular imports).
export function activeGuidanceFactsByAsset(db, project, { canSee = () => true, isHeld = () => false, includeCrossProject = true } = {}) {
  const hasTbl = !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'range_facts'").get();
  const out = new Map();
  if (!hasTbl) return out;
  const rows = includeCrossProject
    ? db.prepare(`SELECT id, project, asset, from_s, to_s, kind, label, value, confidence, source, checked, class, note
        FROM main.range_facts
        WHERE superseded_by IS NULL AND checked IN ('confirmed', 'measured')
          AND ((project = ? AND ${STAYS('range_facts')}) OR (class = 'D' AND asset IN (SELECT asset FROM asset_paths WHERE project = ?)))
        ORDER BY asset, from_s, event`).all(project, project)
    : db.prepare(`SELECT id, project, asset, from_s, to_s, kind, label, value, confidence, source, checked, class, note
        FROM range_facts
        WHERE superseded_by IS NULL AND checked IN ('confirmed', 'measured') AND project = ?
        ORDER BY asset, from_s, event`).all(project);
  for (const r of rows) {
    if (!canSee(r.class) || !hearsOfClip(r.project)) continue;
    if (isHeld(r.asset, r.from_s, r.to_s)) continue;
    const k = String(r.kind ?? '').trim();
    const isDead = DEAD_RANGE_KIND_RE.test(k);
    const isPayoff = PAYOFF_KIND_RE.test(k);
    if (!isDead && !isPayoff) continue;
    let entry = out.get(r.asset);
    if (!entry) { entry = { dead: [], payoffs: [] }; out.set(r.asset, entry); }
    const rec = { id: r.id, from_s: r.from_s, to_s: r.to_s, kind: k, label: r.label ?? null, source: r.source, checked: r.checked, note: r.note ?? null };
    if (isDead) entry.dead.push(rec);
    if (isPayoff) entry.payoffs.push(rec);
  }
  return out;
}
