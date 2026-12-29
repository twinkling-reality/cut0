// Runner model provider inspection, managed-settings validation, child environment construction,
// and served-model formatting.
import fs from 'node:fs';
import { Refusal } from './refusal.mjs';
import { servedWords } from './activity-lines.mjs';

// What the child's environment keeps from the daemon's. Nothing else passes.
export const ENV_KEEP = ['HOME', 'USER', 'LOGNAME', 'PATH', 'SHELL', 'LANG', 'LC_ALL', 'LC_CTYPE', 'TMPDIR', 'TZ', 'ANTHROPIC_API_KEY', 'CLAUDE_CONFIG_DIR'];

// Claude Code's managed settings on macOS: they apply even with --restricted, which ignores the
// user's, project's and local settings files.
export const MANAGED_SETTINGS = '/Library/Application Support/ClaudeCode/managed-settings.json';
const ANTHROPIC_HOST = /(^|\.)anthropic\.com$/i;
const THIRD_PARTY = [['CLAUDE_CODE_USE_BEDROCK', 'bedrock'], ['CLAUDE_CODE_USE_VERTEX', 'vertex'], ['CLAUDE_CODE_USE_FOUNDRY', 'foundry']];
const PROXY = ['HTTPS_PROXY', 'https_proxy', 'HTTP_PROXY', 'http_proxy'];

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

export function buildChildEnv({ envKeep = ENV_KEEP, claudeConfigDir = null } = {}) {
  const out = {};
  for (const k of envKeep) if (process.env[k] !== undefined) out[k] = process.env[k];
  if (typeof claudeConfigDir === 'string' && claudeConfigDir.trim()) out.CLAUDE_CONFIG_DIR = claudeConfigDir.trim();
  // No telemetry, error reports or update checks from a run.
  out.CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC = '1';
  return out;
}

// Validate a project's run.provider setting against environment and managed settings.
export function inspectRouteProvider({ store, project, envKeep, managedSettings, claudeConfigDir = null }) {
  const settings = store.settingsOf(project);
  const rule = settings['run.provider'] ?? 'any';
  const p = providerOf(buildChildEnv({ envKeep, claudeConfigDir }), managedSettings);
  if (rule === 'anthropic' && !p.anthropic) {
    throw new Refusal({ field: 'provider', fix: `run.provider is "anthropic" for ${project}, and this run's agent would send its model calls to ${p.host ?? p.via} (from ${p.source}). Turn that routing off, or set run.provider to "any".` }, 409);
  }
  return { ...p, rule };
}

export function formatServed(readyProvider, planModels, endModels, fallbackModel) {
  return readyProvider ? servedWords(readyProvider, [...(planModels ?? []), ...(endModels ?? [])], fallbackModel) : null;
}
