// Named agent/account profiles stored locally in the key folder (never in backups, never carrying secrets).
// Switching the active profile rotates CLAUDE_CONFIG_DIR, agent binary, default model, or model routing preset
// in one step without touching connected lanes, tokens, or project hooks.
import fs from 'node:fs';
import path from 'node:path';
import { readRegularNoFollow, writeFileAtomic } from './io-safe.mjs';
import { Refusal, requestMeta, singleLine, unknownFields } from './refusal.mjs';
import { Said } from './cli-said.mjs';

export const PROFILES_FILE = 'agent-profiles.json';
export const PROFILE_NAME = /^[a-z0-9][a-z0-9._-]{0,39}$/i;
const RESERVED = new Set(['default', 'none']);
const MODEL = /^[A-Za-z0-9][A-Za-z0-9._[\]-]{0,79}$/;
const ROUTINGS = new Set(['same', 'tiered']);
const CONTROL = /[\x00-\x1f\x7f]/;
const SECRET = /\b(?:sk-ant-[A-Za-z0-9_-]{8,}|cut0_[A-Za-z0-9_-]{8,}|ANTHROPIC_API_KEY)\b/;
const MAX_BYTES = 64 * 1024;
const MAX_PROFILES = 32;

const fileOf = (keyDir) => path.join(keyDir, PROFILES_FILE);
const mine = (st) => !process.getuid || st.uid === process.getuid();

function checkSafeText(value, field, label) {
  if (typeof value !== 'string' || !value.trim() || CONTROL.test(value)) {
    throw new Said(`${field} must be a non-empty single-line ${label}.`);
  }
  if (SECRET.test(value)) {
    throw new Said(`${field} must not contain API keys or cut0 tokens. Keep credentials in Claude Code's config directory.`);
  }
  return value.trim();
}

export function checkProfileName(name, { allowDefault = false } = {}) {
  const s = typeof name === 'string' ? name.trim() : '';
  if (allowDefault && (!s || RESERVED.has(s.toLowerCase()))) return null;
  if (!PROFILE_NAME.test(s) || RESERVED.has(s.toLowerCase())) {
    throw new Said('Profile name must be 1 to 40 letters, digits, dots, dashes, or underscores (and not "default" or "none").');
  }
  return s;
}

export function sanitizeProfile(input = {}) {
  const out = {};
  if (input.claude_config_dir !== undefined && input.claude_config_dir !== null && input.claude_config_dir !== '') {
    out.claude_config_dir = path.resolve(checkSafeText(input.claude_config_dir, 'claude-config', 'folder path'));
  }
  if (input.agent !== undefined && input.agent !== null && input.agent !== '') {
    const prog = checkSafeText(input.agent, 'agent', 'program name or path');
    if (/\s/.test(prog)) throw new Said('agent must be a program name or path without spaces.');
    out.agent = prog.includes('/') ? path.resolve(prog) : prog;
  }
  if (input.model !== undefined && input.model !== null && input.model !== '') {
    const m = checkSafeText(input.model, 'model', 'model name');
    if (!MODEL.test(m)) throw new Said('model must be a model name or alias such as "sonnet", "haiku", or "opus".');
    out.model = m;
  }
  if (input.model_routing !== undefined && input.model_routing !== null && input.model_routing !== '') {
    const r = checkSafeText(input.model_routing, 'routing', 'routing mode');
    if (!ROUTINGS.has(r)) throw new Said('routing must be "same" or "tiered".');
    out.model_routing = r;
  }
  if (input.note !== undefined && input.note !== null && input.note !== '') {
    const n = singleLine(checkSafeText(input.note, 'note', 'short description'));
    if (n.length > 120) throw new Said('note must be at most 120 characters.');
    out.note = n;
  }
  return out;
}

export function readProfiles(keyDir) {
  if (!keyDir) return { v: 1, active: null, profiles: {} };
  try {
    const file = fileOf(keyDir);
    const st = fs.lstatSync(file, { throwIfNoEntry: false });
    if (!st || !st.isFile() || st.isSymbolicLink() || !mine(st)) return { v: 1, active: null, profiles: {} };
    const raw = JSON.parse(readRegularNoFollow(file, { maxBytes: MAX_BYTES, sameUid: true, encoding: 'utf8' }));
    if (raw?.v !== 1 || !raw.profiles || typeof raw.profiles !== 'object' || Array.isArray(raw.profiles)) {
      return { v: 1, active: null, profiles: {} };
    }
    const profiles = {};
    for (const [k, v] of Object.entries(raw.profiles)) {
      if (!PROFILE_NAME.test(k) || RESERVED.has(k.toLowerCase()) || !v || typeof v !== 'object' || Array.isArray(v)) continue;
      try { profiles[k] = sanitizeProfile(v); } catch { /* ignore malformed entry */ }
    }
    const active = typeof raw.active === 'string' && Object.hasOwn(profiles, raw.active) ? raw.active : null;
    return { v: 1, active, profiles };
  } catch {
    return { v: 1, active: null, profiles: {} };
  }
}

function writeProfiles(keyDir, state) {
  if (!keyDir) throw new Said('No key folder found. Pass --keys <dir> or start cut0 once first.');
  fs.mkdirSync(keyDir, { recursive: true, mode: 0o700 });
  const file = fileOf(keyDir);
  const st = fs.lstatSync(file, { throwIfNoEntry: false });
  if (st && (st.isSymbolicLink() || !st.isFile() || !mine(st))) {
    throw new Said(`${file} is not a plain file owned by you, so cut0 will not write it.`);
  }
  writeFileAtomic(file, `${JSON.stringify({ v: 1, active: state.active ?? null, profiles: state.profiles }, null, 2)}\n`, { mode: 0o600, fsync: false });
}

export function activeProfile(keyDir, { override = null } = {}) {
  const data = readProfiles(keyDir);
  const name = typeof override === 'string' && override.trim() ? override.trim() : data.active;
  if (!name || !Object.hasOwn(data.profiles, name)) return null;
  return { name, ...data.profiles[name] };
}

export function listProfiles(keyDir, { cliProfile = null } = {}) {
  const data = readProfiles(keyDir);
  const names = Object.keys(data.profiles).sort((a, b) => a.localeCompare(b));
  const effective = cliProfile && Object.hasOwn(data.profiles, cliProfile) ? cliProfile : data.active;
  return {
    active: data.active,
    effective: effective ?? null,
    ...(cliProfile ? { cli_profile: cliProfile } : {}),
    profiles: names.map((name) => ({ name, active: name === (effective ?? null), ...data.profiles[name] })),
  };
}

export function setProfile(keyDir, rawName, fields = {}, { use = false } = {}) {
  const name = checkProfileName(rawName);
  const data = readProfiles(keyDir);
  if (!Object.hasOwn(data.profiles, name) && Object.keys(data.profiles).length >= MAX_PROFILES) {
    throw new Said(`At most ${MAX_PROFILES} profiles may be saved. Remove an unused profile first.`);
  }
  const merged = { ...(data.profiles[name] ?? {}), ...sanitizeProfile(fields) };
  if (!Object.keys(merged).length) {
    throw new Said('Give at least one setting: --claude-config <dir>, --agent <program>, --model <name>, or --routing same|tiered.');
  }
  data.profiles[name] = merged;
  if (use) data.active = name;
  writeProfiles(keyDir, data);
  return { name, profile: merged, ...listProfiles(keyDir) };
}

export function useProfile(keyDir, rawName) {
  const name = checkProfileName(rawName, { allowDefault: true });
  const data = readProfiles(keyDir);
  if (name && !Object.hasOwn(data.profiles, name)) {
    const known = Object.keys(data.profiles).sort();
    throw new Said(known.length ? `No profile named "${name}". Saved profiles: ${known.join(', ')}.` : `No profile named "${name}". Save one first with cut0 profile set ${name} --claude-config <dir>.`);
  }
  data.active = name;
  writeProfiles(keyDir, data);
  return listProfiles(keyDir);
}

export function removeProfile(keyDir, rawName) {
  const name = checkProfileName(rawName);
  const data = readProfiles(keyDir);
  if (!Object.hasOwn(data.profiles, name)) throw new Said(`No profile named "${name}".`);
  delete data.profiles[name];
  if (data.active === name) data.active = null;
  writeProfiles(keyDir, data);
  return { removed: name, ...listProfiles(keyDir) };
}

// Board read (/api/board/profiles) and owner op (agent_profile) for one-click profile switching.
const PROFILE_SOURCE = 'agent-profile';
export function createProfileViews({ store, keyDir, cliProfile = null }) {
  const read = store.db.prepare("SELECT payload FROM events WHERE id = ? AND kind = 'connector' AND actor_type = 'owner' AND json_extract(payload, '$.source') = ?");
  store.ownerOp('agent_profile', (input, request) => {
    const extra = unknownFields(input ?? {}, ['op', 'name'], { what: 'agent profile' });
    if (extra.length) throw new Refusal(extra);
    if (input.name !== null && input.name !== undefined && typeof input.name !== 'string') {
      throw new Refusal({ field: 'name', fix: 'name is a saved profile name, or null for the default account.' });
    }
    const raw = input.name === null || input.name === undefined ? null : input.name.trim();
    const target = !raw || RESERVED.has(raw.toLowerCase()) ? null : raw;
    const check = () => {
      if (cliProfile) throw new Refusal({ field: 'name', fix: `cut0 was started with --profile ${cliProfile}; restart without --profile to switch profiles from Settings.` }, 409);
      if (target && !Object.hasOwn(readProfiles(keyDir).profiles, target)) {
        throw new Refusal({ field: 'name', fix: `no saved profile named "${target}".` }, 404);
      }
    };
    check();
    return { kind: 'connector', project: null, ref: target, about: null, class: 'D', payload: { source: PROFILE_SOURCE, name: target, request: requestMeta(request) }, check };
  });

  return {
    route(p, params) {
      if (p !== '/api/board/profiles') return undefined;
      for (const k of params.keys()) throw new Refusal({ field: k, fix: 'this read takes nothing.' });
      return listProfiles(keyDir, { cliProfile });
    },
    written(list) {
      const p = list.map((w) => read.get(w.id, PROFILE_SOURCE)).filter(Boolean).map((r) => JSON.parse(r.payload)).at(-1);
      if (!p) return {};
      useProfile(keyDir, p.name);
      return { profiles: listProfiles(keyDir, { cliProfile }) };
    },
  };
}
