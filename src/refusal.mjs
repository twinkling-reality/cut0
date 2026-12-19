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

// What people and agents call a field that has another name here, when the name meant is one of allowed.
const MEANT = {
  q: ['text'], text: ['q'], query: ['text', 'q'], search: ['text', 'q'], words: ['text', 'q'], keyword: ['text', 'q'], keywords: ['text', 'q'], description: ['q'], describe: ['q'],
  phrase: ['phrasings'], phrases: ['phrasings'], queries: ['phrasings'], film: ['project'], version: ['branch'], clip: ['asset'], from: ['in', 'from_s'], to: ['out', 'to_s'], start: ['in', 'from_s'], end: ['out', 'to_s'], max: ['limit'], count: ['limit'], n: ['limit'], cursor: ['after'], since: ['after'], address: ['uri'], url: ['uri'], addresses: ['uris'], part: ['scene'], tags: ['topics'],
  faces: ['people'], persons: ['people'], humans: ['people'], nobody: ['people'], empty: ['people'], crowd: ['people'], hour: ['time_of_day'], time: ['time_of_day'], daytime: ['time_of_day'], light: ['time_of_day'], date: ['day'], location: ['place'], where: ['place'],
  top: ['limit'], size: ['limit'], maxresults: ['limit'], perpage: ['limit'], object: ['seen'], objects: ['seen'], media: ['asset'], id: ['asset'], who: ['person'], camera: ['device'],
};
const plainName = (x) => String(x).toLowerCase().replace(/[^a-z0-9]/g, '');
// How many letters are to be added, left out, changed or swapped with the next to make a into b.
function apart(a, b) {
  const rows = [Array.from({ length: b.length + 1 }, (_, j) => j)];
  for (let i = 1; i <= a.length; i++) {
    rows[i] = [i];
    for (let j = 1; j <= b.length; j++) {
      rows[i][j] = Math.min(rows[i - 1][j] + 1, rows[i][j - 1] + 1, rows[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) rows[i][j] = Math.min(rows[i][j], rows[i - 2][j - 2] + 1);
    }
  }
  return rows[a.length][b.length];
}
// The allowed name a misspelt one most likely stands for, or null when none is near. other: what some
// names here are called elsewhere.
export function nearestField(name, allowed, other = MEANT) {
  const list = [...allowed];
  const k = plainName(name);
  if (!k || k.length > 40) return null;
  const same = list.find((x) => plainName(x) === k);
  if (same) return same;
  const meant = Object.hasOwn(other, k) ? other[k].find((x) => list.includes(x)) : undefined;
  if (meant) return meant;
  let best = null;
  for (const x of list) {
    const y = plainName(x);
    const far = apart(k, y);
    const near = far <= Math.max(1, Math.floor(Math.max(k.length, y.length) / 3)) && far < Math.min(k.length, y.length) ? far : (Math.min(k.length, y.length) >= 3 && (y.startsWith(k) || k.startsWith(y)) ? 3 : Infinity);
    if (near < (best?.near ?? Infinity)) best = { x, near };
  }
  return best?.x ?? null;
}
export const didYouMean = (name, allowed) => { const x = nearestField(name, allowed); return x ? ` Did you mean ${x}?` : ''; };

export function unknownFields(obj, allowed, { prefix = '', what = '', skip = [] } = {}) {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return [];
  const accept = new Set(allowed);
  const ignored = new Set(skip);
  const list = [...allowed].join(', ');
  const out = [];
  for (const k of Object.keys(obj)) {
    if (accept.has(k) || ignored.has(k)) continue;
    const field = prefix ? `${prefix}.${k}` : k;
    out.push({ field, code: 'unknown-field', fix: `${k} is not a field of ${what || prefix || 'this object'}.${didYouMean(k, accept)} Accepted fields: ${list}.` });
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
