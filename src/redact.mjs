// Redaction for what an agent did, before it is kept: secrets, file paths and media file names
// are taken out of text, and long text (file contents, prompts, outputs) is kept as its size and
// SHA-256 unless full text is on. Full text still has its secrets and paths taken out.
//
// In text, a secret becomes [secret], a path <path> and a media file name <file>. A web address
// keeps its host and path; its query and fragment become ?<query>. A field that names a file
// (file_path and the like) becomes { withheld: 'path', ext, tag }: the extension, and a tag (an
// HMAC of the path under a key of the data folder) that is the same each time one file comes up.
import crypto from 'node:crypto';
import path from 'node:path';
import { VIDEO_EXT, STILL_EXT, AUDIO_EXT } from './media.mjs';
import { withoutKeys } from './own-keys.mjs';

export const SECRET = '[secret]';
export const PATH = '<path>';
export const FILE = '<file>';
// The longest text kept when full text is on; past it, the rest is measured.
export const TEXT_MAX = 64 * 1024;
// Strings longer than this are text, measured unless full text is on.
export const STRING_MAX = 2000;

// Secrets with a shape of their own.
const SECRET_SHAPES = [
  /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY-----|$)/g,
  /\bsk-(?:ant-|proj-)?[A-Za-z0-9_-]{16,}/g,
  /\bgh[pousr]_[A-Za-z0-9]{20,}/g,
  /\bgithub_pat_[A-Za-z0-9_]{20,}/g,
  /\bglpat-[A-Za-z0-9_-]{20,}/g,
  /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g,
  /\bxox[abposr]-[A-Za-z0-9-]{10,}/g,
  /\bAIza[0-9A-Za-z_-]{30,}/g,
  /\b[rsp]k_(?:live|test)_[A-Za-z0-9]{10,}/g,
  /\bnpm_[A-Za-z0-9]{30,}/g,
  /\bcut0_[A-Za-z0-9_-]{16,}/g,
  /\bfw_[A-Za-z0-9]{20,}/g,
  /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g,
];
// A run of 40 or more letters, digits and token marks with upper case, lower case and digits in
// it: a key or token of no known shape. Hex hashes and ids (lower case only) are kept.
const RANDOM_LOOKING = /(?<![A-Za-z0-9+_=-])(?=[A-Za-z0-9+_=-]*[A-Z])(?=[A-Za-z0-9+_=-]*[a-z])(?=[A-Za-z0-9+_=-]*[0-9])[A-Za-z0-9+_=-]{40,}(?![A-Za-z0-9+_=-])/g;
const AUTH_HEADER = /\b(authorization|proxy-authorization|x-api-key|api-key|cookie|set-cookie|x-cut0-session)(["']?\s*:\s*)[^\n"']+/gi;
// A credential after its scheme has a digit or padding in it ("Basic authentication" is kept).
const AUTH_SCHEME = /\b(Bearer|Basic)\s+(?=[A-Za-z0-9._~+/=-]*[0-9=])[A-Za-z0-9._~+/=-]{8,}/g;
// The patterns below start only where their run of name characters starts, so a long run is read once.
const URL_CREDENTIALS = /(?<![a-z0-9+.-])([a-z][a-z0-9+.-]*:\/\/)[^\s/:@]+:[^\s/@]+@/gi;
// name = value, name: value and "name": "value" where the name says it is secret.
const ASSIGNED = /(?<![A-Za-z0-9])([A-Za-z0-9_.-]{0,64}?(?:passw(?:or)?d|secret|token|api[_-]?key|access[_-]?key|private[_-]?key|auth|credential|session[_-]?key)[A-Za-z0-9_.-]{0,64})(["']?[ \t]{0,8}[:=][ \t]{0,8})("[^"\n]*"|'[^'\n]*'|[^\s"',;&|)]+)/gi;

// Values that are not secrets: small numbers, true and false, a variable's name, or already blanked.
const PLAIN_VALUE = /^(?:\d{1,7}|true|false|null|undefined|\$\{?\w+\}?|\[secret\])$/i;

const WEB_ADDRESS = /\b(?:https?|wss?|ftp):\/\/[^\s"'<>`)\]]+/gi;
const FILE_URL = /\bfile:\/\/[^\s"'<>`)\]]*/gi;
const DRIVE = /(?<![\p{L}\p{N}_])[A-Za-z]:\\[^\s"'`<>|]*/gu;
const ABSOLUTE = /(?<![\p{L}\p{N}_.:/~*\\-])\/(?=[^\s/])[^\s"'`<>|;&()]*/gu;
const HOME = /(?<![\p{L}\p{N}_.:/~-])~[\w.-]*\/[^\s"'`<>|;&()]*/gu;
// Relative paths: from ./ or ../, or two or more parts, or parts that end in a file name with an
// extension, with at least one part that names something. "origin/main", "and/or" and a pattern
// like "**/*.mjs" are kept.
const RELATIVE = /(?<![\p{L}\p{N}_.:/~@*\\-])(?:\.{1,2}\/[^\s"'`<>|;&()]*|[\p{L}\p{N}_.*-]+(?:\/[\p{L}\p{N}_.*-]+)+\/?)/gu;
const MEDIA = [...VIDEO_EXT, ...STILL_EXT, ...AUDIO_EXT, '.fcpxml', '.fcpbundle', '.braw', '.r3d'].map((e) => e.slice(1)).join('|');
// Each match starts where a word starts, so a long run of text is scanned once.
const MEDIA_NAME = new RegExp(`(?<![^\\s"'\`<>|;&()/\\\\])[^\\s"'\`<>|;&()/\\\\]+\\.(?:${MEDIA})(?![\\p{L}\\p{N}_])`, 'giu');

const names = (seg) => /[\p{L}\p{N}]/u.test(seg.replace(/\.[A-Za-z0-9]{1,8}$/, ''));
const isRelativePath = (s) => (/^\.{1,2}\//.test(s) || (s.match(/\//g) ?? []).length >= 2 || /\/[^/]*\.[A-Za-z0-9]{1,8}$/.test(s)) && s.split('/').some(names);

export const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');
export const bytesOf = (s) => Buffer.byteLength(String(s), 'utf8');
// The hash a text is kept by. One with a key to cut0 in it is hashed without the key, as the door keeps
// its own side of a call (link.mjs): the log knows a key by its hash, so that hash is never given.
export const textHash = (s) => sha256(withoutKeys(String(s)));
// Text as its size and hash: what is kept when full text is off.
export const measure = (s) => ({ withheld: 'text', bytes: bytesOf(s), sha256: textHash(s) });

// Secrets out of one text.
export function noSecrets(text) {
  let s = String(text);
  s = s.replace(AUTH_HEADER, (_, name, sep) => `${name}${sep}${SECRET}`);
  s = s.replace(AUTH_SCHEME, (_, scheme) => `${scheme} ${SECRET}`);
  s = s.replace(URL_CREDENTIALS, (_, scheme) => `${scheme}${SECRET}@`);
  s = withoutKeys(s);
  for (const re of SECRET_SHAPES) s = s.replace(re, SECRET);
  s = s.replace(ASSIGNED, (all, name, sep, value) => (PLAIN_VALUE.test(value.replace(/^["']|["']$/g, '')) ? all : `${name}${sep}${SECRET}`));
  return s.replace(RANDOM_LOOKING, SECRET);
}

// A web address as kept: its scheme, host and path; any query or fragment as ?<query>.
function address(u) {
  const cut = u.search(/[?#]/);
  return cut < 0 ? u : `${u.slice(0, cut)}?<query>`;
}

// Secrets, paths and media file names out of one text.
export function redactText(text) {
  let s = noSecrets(text);
  const kept = [];
  const keep = (v) => { kept.push(v); return `\u0000${kept.length - 1}\u0000`; };
  s = s.replace(FILE_URL, PATH);
  s = s.replace(WEB_ADDRESS, (u) => keep(address(u)));
  s = s.replace(DRIVE, PATH);
  s = s.replace(ABSOLUTE, PATH);
  s = s.replace(HOME, PATH);
  s = s.replace(RELATIVE, (m) => (isRelativePath(m) ? PATH : m));
  s = s.replace(MEDIA_NAME, FILE);
  // Paths next to each other ("<path><path>") read as one.
  s = s.replace(/(?:<path>){2,}/g, PATH);
  return s.replace(/\u0000(\d+)\u0000/g, (_, i) => kept[Number(i)]);
}

// A path as kept: withheld, with its extension and a tag that is the same for the same path.
export function pathField(p, key) {
  const ext = path.extname(String(p)).toLowerCase();
  return {
    withheld: 'path',
    ...(/^\.[a-z0-9]{1,8}$/.test(ext) ? { ext } : {}),
    ...(key ? { tag: crypto.createHmac('sha256', key).update(String(p)).digest('hex').slice(0, 10) } : {}),
  };
}

// The body of each here-document in a shell command, measured (or kept, with full text).
function hereDocs(command, full) {
  return command.replace(/(<<-?\s*(['"]?)([A-Za-z_]\w*)\2[^\n]*\n)([\s\S]*?)(\n[ \t]*\3[ \t]*(?:\n|$))/g, (_, open, _q, _tag, body, close) => {
    if (full) return `${open}${redactText(body)}${close}`;
    const m = measure(body);
    return `${open}<text: ${m.bytes} bytes, sha256 ${m.sha256.slice(0, 16)}>${close}`;
  });
}

// Long text as kept: with full text, its first TEXT_MAX characters redacted (and the rest measured);
// without, its size and hash.
export function textField(s, full) {
  if (!full) return measure(s);
  if (s.length <= TEXT_MAX) return redactText(s);
  return { text: redactText(s.slice(0, TEXT_MAX)), rest: measure(s.slice(TEXT_MAX)) };
}

// Fields that name a file or folder, and fields that carry file contents, prompts or messages.
export const PATH_KEYS = new Set(['file_path', 'filePath', 'notebook_path', 'path', 'paths', 'cwd', 'dir', 'directory', 'folder', 'file', 'files', 'outputFile', 'output_file', 'source_path', 'target_path']);
export const TEXT_KEYS = new Set(['content', 'old_string', 'new_string', 'new_source', 'old_str', 'new_str', 'file_text', 'insert_text', 'prompt', 'message', 'text', 'body', 'plan', 'stdin', 'data', 'activeForm']);

// A tool's input as kept. full: keep text (redacted) instead of its size and hash. key: for path tags.
export function redactValue(v, { full = false, key = null } = {}, depth = 0, field = null) {
  if (depth > 8) return { withheld: 'nested' };
  if (typeof v === 'string') {
    if (field && PATH_KEYS.has(field) && !/^https?:\/\//i.test(v)) return pathField(v, key);
    if (field === 'command') {
      const c = hereDocs(v, full);
      return c.length > STRING_MAX ? textField(c, full) : redactText(c);
    }
    if ((field && TEXT_KEYS.has(field)) || v.length > STRING_MAX) return textField(v, full);
    return redactText(v);
  }
  if (Array.isArray(v)) {
    const out = v.slice(0, 200).map((x) => redactValue(x, { full, key }, depth + 1, field && PATH_KEYS.has(field) ? field : field && TEXT_KEYS.has(field) ? field : null));
    if (v.length > 200) out.push({ withheld: 'items', count: v.length - 200 });
    return out;
  }
  if (v && typeof v === 'object') {
    const out = {};
    for (const [k, x] of Object.entries(v)) {
      let name = redactText(k).slice(0, 120);
      while (Object.hasOwn(out, name)) name += "'";
      out[name] = redactValue(x, { full, key }, depth + 1, k);
    }
    return out;
  }
  return typeof v === 'number' || typeof v === 'boolean' || v === null ? v : String(v);
}

// The words of a task list, the owner's progress bar: TodoWrite's items (content, activeForm) and,
// for any tool whose name ends in update_plan, its items' content. Each is kept as text when it is
// at most PLAN_WORDS_MAX characters with its secrets and paths taken out; a longer one stays its
// size and hash. Everything else of the input is kept as redactValue keeps it.
export const PLAN_WORDS_MAX = 200;
export const isPlanTool = (tool) => tool === 'TodoWrite' || (typeof tool === 'string' && tool.endsWith('update_plan'));
export function redactInput(tool, input, opts = {}) {
  const out = redactValue(input, opts);
  if (opts.full || !isPlanTool(tool) || !input || typeof input !== 'object' || !out || typeof out !== 'object') return out;
  const [list, keys] = tool === 'TodoWrite' ? ['todos', ['content', 'activeForm']] : ['items', ['content']];
  if (!Array.isArray(input[list]) || !Array.isArray(out[list])) return out;
  input[list].slice(0, 200).forEach((x, i) => {
    const o = out[list][i];
    if (!x || typeof x !== 'object' || !o || typeof o !== 'object' || Array.isArray(o)) return;
    for (const k of keys) {
      if (typeof x[k] !== 'string' || !Object.hasOwn(o, k)) continue;
      const w = redactText(x[k]);
      if (w.length <= PLAN_WORDS_MAX) o[k] = w;
    }
  });
  return out;
}
