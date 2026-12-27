// HTTP request/response utilities, session helpers, and static security headers for the daemon.
import fs from 'node:fs';
import os from 'node:os';
import crypto from 'node:crypto';
import { Refusal, MAX_JSON_DEPTH, jsonDepthOver } from '../refusal.mjs';
import { readRegularNoFollow, writeFileAtomic } from '../io-safe.mjs';
import { inside } from '../media.mjs';

export const SESSION_HEADER = 'x-cut0-session';
export const SESSION_TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;
// From the last use: each opening of the page and each read of where cut0 stands gives the cookie anew.
export const SESSION_COOKIE_MAX_AGE_S = 30 * 24 * 3600;
export const BODY_LIMIT = 1024 * 1024;

export const SECURITY_HEADERS = {
  'content-security-policy': "default-src 'self'; img-src 'self' data:; media-src 'self'; style-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'; require-trusted-types-for 'script'",
  'x-frame-options': 'DENY',
  'referrer-policy': 'no-referrer',
  'cross-origin-resource-policy': 'same-origin',
  'x-content-type-options': 'nosniff',
};

export const STATIC_TYPES = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.ico': 'image/x-icon',
};


export function parseCookie(header, name) {
  if (typeof header !== 'string' || !header) return null;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    if (part.slice(0, idx).trim() === name) return part.slice(idx + 1).trim();
  }
  return null;
}

export function writeSecret(file, text) {
  writeFileAtomic(file, text, { mode: 0o600, fsync: false });
}

export function loadOrCreateSession(file) {
  try {
    const existing = readRegularNoFollow(file).toString('utf8').trim();
    if (SESSION_TOKEN_RE.test(existing)) return existing;
  } catch { /* missing or unreadable: generate fresh */ }
  const fresh = crypto.randomBytes(32).toString('base64url');
  writeSecret(file, `${fresh}\n`);
  return fresh;
}

export function readBody(req, limit = BODY_LIMIT, { raw = false } = {}) {
  return new Promise((resolve, reject) => {
    const declared = Number(req.headers['content-length']);
    if (Number.isFinite(declared) && declared > limit) {
      reject(new Refusal({ field: 'body', fix: `the request is ${declared} bytes; the most is ${limit}. Send paths to media, not the media.` }, 413));
      return;
    }
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) {
        req.pause();
        reject(new Refusal({ field: 'body', fix: `the request is over ${limit} bytes. Send paths to media, not the media.` }, 413));
      } else chunks.push(c);
    });
    req.on('end', () => { const buf = Buffer.concat(chunks); resolve(raw ? buf : buf.toString('utf8')); });
    req.on('error', reject);
  });
}

export async function readJson(req) {
  const ct = String(req.headers['content-type'] || '');
  if (!/^application\/json\b/i.test(ct)) throw new Refusal({ field: 'content-type', fix: 'send JSON with Content-Type: application/json.' }, 415);
  const text = await readBody(req);
  if (!text.trim()) return {};
  if (jsonDepthOver(text)) throw new Refusal({ field: 'body', fix: `the JSON body is nested more than ${MAX_JSON_DEPTH} levels deep.` }, 400);
  let body;
  try { body = JSON.parse(text); } catch { throw new Refusal({ field: 'body', fix: 'the body is not valid JSON.' }, 400); }
  if (body === null || typeof body !== 'object') throw new Refusal({ field: 'body', fix: 'the body is a JSON object, such as {"project": "my-film"}.' }, 400);
  return body;
}

export const refusalBody = (e) => ({ error: 'refused', line: `Refused: ${e.problems.map((p) => p.fix).join(' ')}`.slice(0, 2000), ...(e.mend ? { mend: e.mend } : {}), problems: e.problems, ...(e.ask ? { ask: e.ask } : {}) });

// Where a Final Cut import reads from: one of a library bundle, a folder of copies, or the
// automatic backups (a backups folder and a library name, both optional).
export function fcpSource(a) {
  const given = ['bundle', 'copy', 'backups'].filter((k) => a[k] !== undefined);
  if (given.length > 1) throw new Refusal({ field: given[1], fix: 'name one source: bundle, copy or backups.' });
  for (const k of ['bundle', 'copy']) {
    if (a[k] !== undefined && !(typeof a[k] === 'string' && a[k].startsWith('/') && a[k].length < 4096)) throw new Refusal({ field: k, fix: `${k} is an absolute path.` });
  }
  if (a.bundle) return { bundle: a.bundle };
  if (a.copy) return { copy: a.copy };
  const b = a.backups ?? {};
  if (typeof b !== 'object' || Array.isArray(b)) throw new Refusal({ field: 'backups', fix: 'backups is {"root", "library"}, both optional.' });
  if (b.root !== undefined && !(typeof b.root === 'string' && b.root.startsWith('/'))) throw new Refusal({ field: 'backups.root', fix: 'backups.root is an absolute path.' });
  if (b.library !== undefined && !(typeof b.library === 'string' && b.library && !b.library.includes('/') && b.library.length <= 255)) throw new Refusal({ field: 'backups.library', fix: 'backups.library is the library\'s folder name in the backups folder.' });
  return { backups: { root: b.root, library: b.library } };
}

// The folder --board names, as it really is. The board's files go out to any local process with no
// session, so it is never a folder that is, holds or sits in one cut0 keeps private (own), nor one
// that holds the home folder.
export function boardFolder(dir, own) {
  const boardDir = fs.realpathSync(dir);
  let home = os.homedir();
  try { home = fs.realpathSync(home); } catch { /* the home folder as given */ }
  if (own.some((r) => inside(boardDir, [r]) || inside(r, [boardDir])) || inside(home, [boardDir])) {
    throw new Error(`cut0 will not start: --board ${boardDir} is, holds or sits in a folder cut0 keeps private (its data, keys, footage or notes) or holds the home folder. Name a folder of page files only.`);
  }
  return boardDir;
}
