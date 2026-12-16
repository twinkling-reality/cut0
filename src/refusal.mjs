// Refusals that say exactly what to fix, and the rules for who may author what.

export class Refusal extends Error {
  constructor(problems, status = 422) {
    const list = Array.isArray(problems) ? problems : [problems];
    super(list.map((p) => `${p.field}: ${p.fix}`).join('\n'));
    this.name = 'Refusal';
    this.problems = list;
    this.status = status;
  }
}

// Names the daemon itself writes under, or that could read as the owner. No agent may use them,
// nor any name that starts with cut0 (the daemon's extractors write as cut0.<name>).
export const RESERVED = new Set(['door', 'board', 'system', 'admin', 'root', 'api', 'mcp', 'media', 'ingest', 'cut0', 'daemon', 'relayed']);
// Who speaks for the owner: the owner on the board, or the lead relaying the owner's chat words.
export const OWNER_VOICES = ['owner', 'relayed'];
const NAME = /^[a-z0-9][a-z0-9._-]{0,63}$/;

// An agent's author id (its lane name): lowercase words and dashes, never the owner or the daemon.
export function checkLane(lane, field = 'lane') {
  const fix = `add your own lane name, lowercase letters, digits and dashes, e.g. "${field}": "story-intro".`;
  if (typeof lane !== 'string' || lane === '') throw new Refusal({ field, fix: `${field} is missing: ${fix}` });
  if (/^\s*(owner|you$)/i.test(lane)) {
    throw new Refusal({ field, fix: `${field} "${lane}" is reserved: only the owner answers, on the board. ${fix}` }, 403);
  }
  if (!NAME.test(lane)) throw new Refusal({ field, fix: `${field} "${lane}" is not a lane name: ${fix}` });
  if (RESERVED.has(lane) || lane.startsWith('cut0')) throw new Refusal({ field, fix: `${field} "${lane}" is reserved for the daemon itself: ${fix}` }, 403);
  return lane;
}

export function checkProjectId(id, field = 'project') {
  if (typeof id !== 'string' || !NAME.test(id)) {
    throw new Refusal({ field, fix: `${field} must be a project id: lowercase letters, digits and dashes, e.g. "${field}": "my-film".` });
  }
  return id;
}

export const isStr = (v) => typeof v === 'string' && v.trim() !== '';
export const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
export const isBool = (v) => typeof v === 'boolean';

export function unknownFields(obj, allowed, { prefix = '', what = '', skip = [] } = {}) {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return [];
  const accept = new Set(allowed);
  const ignored = new Set(skip);
  const list = [...allowed].join(', ');
  const out = [];
  for (const k of Object.keys(obj)) {
    if (accept.has(k) || ignored.has(k)) continue;
    const field = prefix ? `${prefix}.${k}` : k;
    out.push({ field, code: 'unknown-field', fix: `${k} is not a field of ${what || prefix || 'this object'}. Accepted fields: ${list}.` });
  }
  return out;
}
