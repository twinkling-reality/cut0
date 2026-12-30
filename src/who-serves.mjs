// Whether Anthropic serves the Claude Code that the stills of clips would go to, asked of that same
// program before any of them does. Two requests on its own stream, neither a question to a model, so there
// is nothing to pay for: `initialize`, whose answer names the provider it is set up for, and `get_settings`, the
// settings as it merged them itself, whose environment could send its calls to another address, with the
// provider of its next request. It is the program's own word, and all there is before a picture leaves.
//
// A yes is not kept: each program that gets stills is asked itself. A no is kept for a while for that
// program as it stands, so that a pass over many clips starts it once and says it once.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { providerOf } from './runner-route.mjs';

export const WHO_SERVES = Object.freeze(['initialize', 'get_settings']);
// How long the program has to answer both: it has to start, and may fetch an organization's settings.
export const ANSWER_MS = 30_000;
// How long a no stands. A new version, another environment or other managed settings ask again at once;
// a new sign-in or an organization's own settings cannot be seen from outside, so whoever puts one of
// those right waits no longer than this.
export const REFUSED_MS = 5 * 60_000;

const ANTHROPIC = 'firstParty';

// What the two answers say against sending it stills, or null. `env` is the environment it was given.
export function notAnthropic([initialized, settings], { env, managedSettings }) {
  const provider = initialized?.account?.apiProvider;
  if (typeof provider !== 'string') return 'Claude Code does not say who serves it';
  const next = settings?.applied?.apiProvider;
  for (const p of [provider, next]) if (typeof p === 'string' && p !== ANTHROPIC) return `Claude Code says that its calls go to ${word(p)}, not to Anthropic`;
  const merged = settings?.effective;
  if (settings?.withheld === true || !merged || typeof merged !== 'object') return 'Claude Code does not show the settings it goes by';
  const to = providerOf({ ...env, ...(merged.env && typeof merged.env === 'object' ? merged.env : {}) }, managedSettings);
  return to.anthropic ? null : `Claude Code's settings send its calls to ${to.host ?? to.via}, not to Anthropic`;
}
// Who pays for what that program is asked, by its answer to `initialize` (code.claude.com, Agent SDK, AccountInfo): 'api', the
// credits of an account of Anthropic's API, where it goes by a key; 'plan' where it is signed in to a Claude plan with none; null
// where it says neither.
export function payerOf(initialized) {
  const { apiKeySource: key, subscriptionType: plan } = initialized?.account ?? {};
  if (typeof key === 'string' && key && key !== 'none') return 'api';
  return typeof plan === 'string' && plan ? 'plan' : null;
}
const word = (s) => (/^[A-Za-z][A-Za-z0-9_-]{0,40}$/.test(s) ? s : 'another provider');

// The program as it stands, as one hash: its file (a new version is another file, or another time on it),
// what else its command names, the environment it gets and what the managed settings say.
export function standingOf({ program, env, managedSettings }) {
  const mark = (file) => {
    try {
      const real = fs.realpathSync(file);
      const s = fs.statSync(real, { bigint: true });
      return [real, s.ino, s.size, s.mtimeNs].map(String);
    } catch { return null; }
  };
  const onPath = (name) => (name.includes('/') ? name : String(env.PATH ?? '').split(':').filter(Boolean).map((d) => path.join(d, name)).find((f) => fs.existsSync(f)) ?? name);
  let managed = null;
  try { managed = fs.readFileSync(managedSettings, 'utf8'); } catch { /* there are none */ }
  return crypto.createHash('sha256').update(JSON.stringify([program, program.map((p, i) => mark(i ? p : onPath(p))), env, managed])).digest('hex');
}

const refused = new Map(); // standing -> { why, until }
export function refusalOf(standing, now = Date.now()) {
  for (const [k, r] of refused) if (r.until <= now) refused.delete(k);
  return refused.get(standing)?.why ?? null;
}
// Keeps a no. True when it is the first, which is the one that is said.
export function keepRefusal(standing, why, now = Date.now()) {
  const first = refusalOf(standing, now) === null;
  if (first) refused.set(standing, { why, until: now + REFUSED_MS });
  return first;
}
