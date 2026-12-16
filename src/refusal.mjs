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
export const VERSION = '0.1.0';
export const OWNER = Object.freeze({ actor: 'owner', type: 'owner' });
export const DAEMON = Object.freeze({ actor: 'cut0.daemon', type: 'daemon', tool: 'cut0', version: VERSION });
export const extractorActor = (name, tool, version) => ({ actor: `cut0.${name}`, type: 'extractor', tool, version });
export const agentActor = (lane, { tool = null, version = null } = {}) => ({ actor: checkLane(lane), type: 'agent', tool, version });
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
export const isObj = (v) => Boolean(v) && typeof v === 'object' && !Array.isArray(v);

// Normalise text to a single line (NFKC, control characters and whitespace runs collapsed to
// single spaces), optionally capped without splitting a trailing UTF-16 high surrogate.
export function singleLine(s, max = null) {
  if (typeof s !== 'string') return '';
  let out = s.normalize('NFKC').replace(/\p{C}+/gu, ' ').replace(/\s+/g, ' ').trim();
  if (max !== null && max !== undefined && out.length > max) {
    out = out.slice(0, max).replace(/[\ud800-\udbff]$/, '').trim();
  }
  return out;
}

export const requestMeta = (r = {}) => ({
  sec_fetch_site: r?.sec_fetch_site ?? null,
  sec_fetch_mode: r?.sec_fetch_mode ?? null,
  user_agent: r?.user_agent ?? null,
});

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

export const MAX_JSON_DEPTH = 64;
// Linear stack-free scan for JSON container nesting depth before JSON.parse so deep inputs fail
// cleanly instead of overflowing V8's parser or downstream recursive walkers.
export function jsonDepthOver(text, max = MAX_JSON_DEPTH) {
  let depth = 0;
  let inStr = false;
  let esc = false;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (inStr) {
      if (esc) esc = false;
      else if (c === 0x5c) esc = true;
      else if (c === 0x22) inStr = false;
      continue;
    }
    if (c === 0x22) inStr = true;
    else if (c === 0x7b || c === 0x5b) { if (++depth > max) return true; }
    else if (c === 0x7d || c === 0x5d) { if (depth > 0) depth--; }
  }
  return false;
}
