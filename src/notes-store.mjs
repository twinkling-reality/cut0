// Event-sourced owner note lifecycle state (open -> answered -> verified / reopened).
// Zero circular imports: depends only on refusal.mjs.
import { Refusal, isStr, singleLine, unknownFields, requestMeta } from './refusal.mjs';

export const NOTE_KINDS = Object.freeze({
  owner: ['note_status'],
});

export const NOTE_VIEWS = `
CREATE TABLE IF NOT EXISTS note_states (
  note TEXT PRIMARY KEY,
  project TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('open', 'answered')),
  version TEXT,
  verified INTEGER NOT NULL DEFAULT 0,
  reason TEXT,
  by TEXT NOT NULL,
  time TEXT NOT NULL,
  event INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS note_states_proj_status ON note_states (project, status, event);
`;

export const NOTE_TABLES = ['note_states'];

const NOTE_ID = /^t\d+$/;
const VERSION_ID = /^[bx]\d+$/;

export function noteStateStore(db, { needProject }) {
  const get = (sql, ...a) => db.prepare(sql).get(...a);

  function noteStatusDraft(input = {}, request, { forceStatus = null, forceVerified = null } = {}) {
    const a = input ?? {};
    const bad = unknownFields(a, ['project', 'note', 'status', 'version', 'verified', 'reason'], { what: 'note_status' });
    if (bad.length) throw new Refusal(bad);
    const project = a.project;
    needProject(project);
    if (!isStr(a.note) || !NOTE_ID.test(a.note.trim())) {
      throw new Refusal({ field: 'note', fix: 'note is a note precedent id like "t12".' });
    }
    const noteId = a.note.trim();
    const row = get('SELECT id, project, kind, class FROM precedents WHERE id = ?', noteId);
    if (!row || row.project !== project || row.kind !== 'note') {
      throw new Refusal({ field: 'note', fix: `note ${noteId} does not exist in project ${project}.` }, 404);
    }
    const status = forceStatus ?? (typeof a.status === 'string' ? a.status.trim().toLowerCase() : null);
    if (status !== 'open' && status !== 'answered') {
      throw new Refusal({ field: 'status', fix: 'status is "open" or "answered".' });
    }
    let version = null;
    if (a.version !== undefined && a.version !== null && a.version !== '') {
      if (!isStr(a.version) || !VERSION_ID.test(a.version.trim())) {
        throw new Refusal({ field: 'version', fix: 'version is a branch id ("b12") or export id ("x5").' });
      }
      version = a.version.trim();
      const exists = version.startsWith('b')
        ? get('SELECT 1 FROM branches WHERE id = ? AND project = ?', version, project)
        : get('SELECT 1 FROM exports WHERE id = ? AND project = ?', version, project);
      if (!exists) throw new Refusal({ field: 'version', fix: `version ${version} does not exist in project ${project}.` }, 404);
    }
    const verified = forceVerified !== null
      ? !!forceVerified
      : (status === 'answered' ? (a.verified !== undefined ? Boolean(a.verified) : true) : false);
    let reason = null;
    if (a.reason !== undefined && a.reason !== null && a.reason !== '') {
      if (typeof a.reason !== 'string' || a.reason.length > 2000) {
        throw new Refusal({ field: 'reason', fix: 'reason is text of up to 500 characters.' });
      }
      const clean = singleLine(a.reason);
      if (clean.length > 500) throw new Refusal({ field: 'reason', fix: 'reason is text of up to 500 characters.' });
      reason = clean || null;
    }
    return {
      kind: 'note_status',
      project,
      ref: noteId,
      about: null,
      class: row.class ?? 'D',
      payload: {
        note: noteId,
        status,
        ...(version ? { version } : {}),
        verified,
        ...(reason ? { reason } : {}),
        request: requestMeta(request),
      },
    };
  }

  return { noteStatusDraft };
}

export function applyNoteStates(db, ev, p) {
  if (ev.kind !== 'note_status') return false;
  db.prepare(`INSERT INTO note_states (note, project, status, version, verified, reason, by, time, event)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT (note) DO UPDATE SET
      status = excluded.status,
      version = excluded.version,
      verified = excluded.verified,
      reason = excluded.reason,
      by = excluded.by,
      time = excluded.time,
      event = excluded.event`).run(
    p.note,
    ev.project,
    p.status,
    p.version ?? null,
    p.verified ? 1 : 0,
    p.reason ?? null,
    ev.actor,
    ev.time,
    ev.id,
  );
  return true;
}
