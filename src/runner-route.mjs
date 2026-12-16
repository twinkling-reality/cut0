// Runner model provider inspection, managed-settings validation, Fireworks key loading,
// route isolation, child environment construction, and served-model formatting.
import fs from 'node:fs';
import path from 'node:path';
import { Refusal } from './refusal.mjs';
import { readRegularNoFollow } from './io-safe.mjs';
import { settingsClash } from './records.mjs';
import { servedWords } from './activity-lines.mjs';

// What the child's environment keeps from the daemon's. Nothing else passes.
export const ENV_KEEP = ['HOME', 'USER', 'LOGNAME', 'PATH', 'SHELL', 'LANG', 'LC_ALL', 'LC_CTYPE', 'TMPDIR', 'TZ', 'ANTHROPIC_API_KEY', 'CLAUDE_CONFIG_DIR'];

// Claude Code's managed settings on macOS: they apply even with --restricted, which ignores the
// user's, project's and local settings files.
export const MANAGED_SETTINGS = '/Library/Application Support/ClaudeCode/managed-settings.json';
const ANTHROPIC_HOST = /(^|\.)anthropic\.com$/i;
const THIRD_PARTY = [['CLAUDE_CODE_USE_BEDROCK', 'bedrock'], ['CLAUDE_CODE_USE_VERTEX', 'vertex'], ['CLAUDE_CODE_USE_FOUNDRY', 'foundry']];
const PROXY = ['HTTPS_PROXY', 'https_proxy', 'HTTP_PROXY', 'http_proxy'];

// Fireworks' Anthropic-compatible endpoint, where Nexus Auto serves Claude Code.
export const FIREWORKS_URL = 'https://api.fireworks.ai/inference';
const FIREWORKS_HOST = 'api.fireworks.ai';
// A key goes into a header and is blanked as it is: letters, digits and _ . - alone.
export const KEY_SHAPE = /^[A-Za-z0-9_.-]{20,200}$/;
export const FIREWORKS_KEY_FILE = 'fireworks.key';
export const ROUTE_LOGIN = 'cut0-routed-run';
const KEY_FILE_MAX = 1024;

// Claude Code's managed settings as an object, or null when there are none.
export function managedOf(file = MANAGED_SETTINGS) {
  try {
    const m = JSON.parse(fs.readFileSync(file, 'utf8'));
    return m && typeof m === 'object' && !Array.isArray(m) ? m : null;
  } catch { return null; }
}

// Where an agent's model calls would go, from its environment and the managed settings (which win):
// a third-party provider, a base URL's host (never the rest of it, which may carry a key), or
// Anthropic's own API by default; and proxy: true when either sets a proxy the calls go through.
export function providerOf(env = {}, managedFile = MANAGED_SETTINGS) {
  const from = (vars, source) => {
    if (!vars || typeof vars !== 'object') return null;
    for (const [k, via] of THIRD_PARTY) if (vars[k] && !['0', 'false'].includes(String(vars[k]).toLowerCase())) return { host: null, via, source, anthropic: false };
    if (typeof vars.ANTHROPIC_BASE_URL !== 'string' || !vars.ANTHROPIC_BASE_URL.trim()) return null;
    let host = null;
    try { host = new URL(vars.ANTHROPIC_BASE_URL.trim()).host.toLowerCase(); } catch { /* not a URL */ }
    return { host, via: 'base_url', source, anthropic: !!host && ANTHROPIC_HOST.test(host.replace(/:\d+$/, '')) };
  };
  const managed = managedOf(managedFile)?.env ?? null;
  const proxy = [managed, env].some((vars) => vars && typeof vars === 'object' && PROXY.some((k) => typeof vars[k] === 'string' && vars[k].trim()));
  const p = from(managed, 'managed settings') ?? from(env, 'environment') ?? { host: 'api.anthropic.com', via: 'default', source: 'default', anthropic: true };
  return proxy ? { ...p, proxy: true } : p;
}

// What a route does to the agent's process: what it adds to the environment, the variables it takes
// out (drop), the settings that must not supply anything (helpers), the variables that must not
// move where the CLI looks for a login (login; its own config folder always wins), and the model it
// uses unless the run names one.
export function routeOf(route, { key = null, dir = null } = {}) {
  if (route !== 'fireworks') return { env: {}, drop: [], helpers: [], login: [], model: null };
  return {
    env: { ANTHROPIC_BASE_URL: FIREWORKS_URL, ANTHROPIC_CUSTOM_HEADERS: `X-Fireworks-Api-Key: ${key}`, ANTHROPIC_AUTH_TOKEN: ROUTE_LOGIN, ...(dir ? { CLAUDE_CONFIG_DIR: path.join(dir, 'claude') } : {}) },
    drop: ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'CLAUDE_CODE_OAUTH_TOKEN', 'ANTHROPIC_CUSTOM_HEADERS', 'AWS_BEARER_TOKEN_BEDROCK'],
    helpers: ['apiKeyHelper', 'awsAuthRefresh', 'awsCredentialExport'],
    login: ['CLAUDE_CONFIG_DIR', 'HOME', 'XDG_CONFIG_HOME'],
    model: 'auto',
  };
}

// The Fireworks key: CUT0_FIREWORKS_KEY in the environment, taken out of it so no other child of
// the daemon inherits it, else the file fireworks.key in the key folder, readable by its owner
// alone. Opened once with O_NOFOLLOW | O_NONBLOCK and verified on the open descriptor.
export function fireworksKeyOf({ keyDir = null, env = process.env } = {}) {
  const fromEnv = typeof env.CUT0_FIREWORKS_KEY === 'string' ? env.CUT0_FIREWORKS_KEY.trim() : '';
  delete env.CUT0_FIREWORKS_KEY;
  if (fromEnv) return { key: fromEnv, fix: null };
  if (!keyDir) return { key: null, fix: null };
  const name = `${FIREWORKS_KEY_FILE} in cut0's key folder`;
  try {
    const text = readRegularNoFollow(path.join(keyDir, FIREWORKS_KEY_FILE), {
      maxBytes: KEY_FILE_MAX,
      sameUid: true,
      modeMask: 0o077,
      encoding: 'utf8',
    });
    return { key: text.trim(), fix: null };
  } catch (e) {
    if (e.code === 'ENOENT') return { key: null, fix: null };
    if (e.code === 'EIO_NOT_REGULAR') return { key: null, fix: `${name} is not a file: put the key in a file of that name, mode 600, then start cut0 again.` };
    if (e.code === 'EIO_UID') return { key: null, fix: `${name} belongs to another user: make it yours, mode 600, then start cut0 again.` };
    if (e.code === 'EIO_MODE') return { key: null, fix: `${name} can be read by others: chmod 600 it, then start cut0 again.` };
    if (e.code === 'EIO_TOO_LARGE') return { key: null, fix: `${name} is too large for a key: put the key alone in it, mode 600, then start cut0 again.` };
    return { key: null, fix: `${name} cannot be read: chmod 600 it, then start cut0 again.` };
  }
}

export function buildChildEnv(route = 'anthropic', { key = null, dir = null, envKeep = ENV_KEEP } = {}) {
  const r = routeOf(route, { key, dir });
  const out = {};
  for (const k of envKeep) if (process.env[k] !== undefined && !r.drop.includes(k)) out[k] = process.env[k];
  // No telemetry, error reports or update checks from a run.
  out.CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC = '1';
  return { ...out, ...r.env };
}

// Validate a project's run.provider and run.route settings against environment and managed settings.
export function inspectRouteProvider({ store, project, fw, key, envKeep, managedSettings }) {
  const settings = store.settingsOf(project);
  const rule = settings['run.provider'] ?? 'any';
  const route = settings['run.route'] ?? 'anthropic';
  if (route === 'fireworks') {
    const refuse = (fix) => { throw new Refusal({ field: 'route', fix }, 409); };
    if (rule === 'anthropic') refuse(`run.route is "fireworks" for ${project}, and run.provider "anthropic" keeps its runs on Anthropic. Set run.route to "anthropic", or run.provider to "any".`);
    if (settingsClash(settings, project, 'run.route')) refuse(`run.route is "fireworks" for ${project}, and it shares transcript lines or private records, which never go to Fireworks. Turn share.speech and share.private off, or set run.route to "anthropic".`);
    if (fw.fix) refuse(`run.route is "fireworks" for ${project}, and ${fw.fix}`);
    if (!key) refuse(`run.route is "fireworks" for ${project}, and cut0 has no Fireworks key: start it with CUT0_FIREWORKS_KEY in its environment or the file ${FIREWORKS_KEY_FILE} in its key folder, or set run.route to "anthropic".`);
  }
  const p = providerOf(buildChildEnv(route, { key, envKeep }), managedSettings);
  // Managed settings win in Claude Code: a route they would send elsewhere does not start.
  if (route === 'fireworks' && !(p.host === FIREWORKS_HOST && p.source === 'environment')) {
    throw new Refusal({ field: 'route', fix: `run.route is "fireworks" for ${project}, and Claude Code's managed settings send its model calls to ${p.host ?? p.via}, not Fireworks. Take that routing out of them, or set run.route to "anthropic".` }, 409);
  }
  if (route === 'fireworks') {
    const m = managedOf(managedSettings);
    const r = routeOf(route);
    const given = [...r.drop.filter((k) => m?.env && typeof m.env === 'object' && m.env[k] !== undefined), ...r.helpers.filter((k) => m?.[k] !== undefined)];
    if (given.length) throw new Refusal({ field: 'route', fix: `run.route is "fireworks" for ${project}, and Claude Code's managed settings give the agent an Anthropic credential (${given.join(', ')}), which never goes to Fireworks. Take it out of them, or set run.route to "anthropic".` }, 409);
    const moved = r.login.filter((k) => m?.env && typeof m.env === 'object' && m.env[k] !== undefined);
    if (moved.length) throw new Refusal({ field: 'route', fix: `run.route is "fireworks" for ${project}, and Claude Code's managed settings move where the agent looks for a login (${moved.join(', ')}), away from the empty folder of its own a routed run has. Take that out of them, or set run.route to "anthropic".` }, 409);
  }
  if (rule === 'anthropic' && !p.anthropic) {
    throw new Refusal({ field: 'provider', fix: `run.provider is "anthropic" for ${project}, and this run's agent would send its model calls to ${p.host ?? p.via} (from ${p.source}). Turn that routing off, or set run.provider to "any".` }, 409);
  }
  return { ...p, rule, route };
}

// A make phase goes to Fireworks only if its plan was made there.
export function checkMadeWherePlanned(id, startArgs, provider) {
  if (provider.route === 'fireworks' && startArgs.provider?.route !== 'fireworks') {
    throw new Refusal({ field: 'route', fix: `${id} was planned on the default route, where its plan could read transcript lines and private records, and they never go to Fireworks: start the run again to plan it on Fireworks, or set run.route to "anthropic" to make it as planned.` }, 409);
  }
}

export function formatServed(readyProvider, planModels, endModels, fallbackModel) {
  return readyProvider ? servedWords(readyProvider, [...(planModels ?? []), ...(endModels ?? [])], fallbackModel) : null;
}
