// How much of this Mac heavy work may take: the four numbers of Settings, This Mac. Each has a
// default worked out from the Mac, a range the Mac can stand, and the name it is kept under.
// The owner's own numbers are events in the log, signed like every owner act (setting.mjs). The
// daemon writes them down once more in the gate's folder (limits.json), because `cut0 run` must know
// them when no cut0 runs.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { defaultResourceSlots } from '../store-schema.mjs';
import { MAC_FOLDER, keysRoot } from '../key-folder.mjs';

const GB = 1024 ** 3;
export const LIMITS_FILE = 'limits.json';
// Programs one job may run at once. No setting: no heavy command of a film comes near it, and a
// command that starts itself over and over is past it in a second.
export const MOST_PROGRAMS = 200;
export const MAC_LIMITS = Object.freeze(['jobs_at_once', 'job_memory_gb', 'job_minutes', 'free_memory_gb']);

// The Mac as the limits see it: its cores and its memory in whole GB.
export const thisMac = () => ({ cores: os.cpus().length, memory_gb: Math.max(1, Math.round(os.totalmem() / GB)) });

const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));
// What each number is when the owner set none.
export function defaultsFor({ cores, memory_gb: memory }) {
  const pools = defaultResourceSlots({ cpus: cores, memGb: memory });
  const places = pools.encode + pools.decode + pools.cpu + pools.gpu;
  return {
    // As many as cut0's own kinds of work run side by side, and never more than one for every 2 GB.
    jobs_at_once: clamp(Math.min(places, Math.floor(memory / 2)), 1, 16),
    // A quarter of the memory: 8 GB where there is as much to give, half of it on a smaller Mac.
    job_memory_gb: clamp(Math.round(memory / 4), Math.min(8, Math.max(1, Math.round(memory / 2))), 32),
    job_minutes: cores < 8 ? 240 : 120,
    // A fifth, rounded down: a small Mac in use has little more than that free, and must still get on.
    free_memory_gb: Math.max(1, Math.floor(memory / 5)),
  };
}
// The least and the most each may be on this Mac.
export function rangesFor({ cores, memory_gb: memory }) {
  return {
    jobs_at_once: [1, Math.max(2, Math.min(32, cores))],
    job_memory_gb: [1, Math.max(1, memory)],
    job_minutes: [1, 24 * 60],
    free_memory_gb: [1, Math.max(1, Math.floor(memory / 2))],
  };
}
// The numbers that hold: what the owner set on this Mac, held inside its ranges, else the defaults.
export function limitsFor(mac, set = {}) {
  const usual = defaultsFor(mac);
  const ranges = rangesFor(mac);
  return Object.fromEntries(MAC_LIMITS.map((k) => [k, Number.isInteger(set?.[k]) ? clamp(set[k], ...ranges[k]) : usual[k]]));
}
export const sameMac = (a, b) => a?.cores === b?.cores && a?.memory_gb === b?.memory_gb;

// Where the gate keeps its line, its places and the copy of the limits. One folder for this Mac,
// beside the key folders, so every cut0 of this person and every `cut0 run` share it. A cut0 whose
// keys live elsewhere (a trial, a test) has its own, in its key folder.
export function gateFolder(keyDir, root = keysRoot()) {
  if (!keyDir) return path.join(root, MAC_FOLDER);
  return path.join(path.dirname(path.resolve(keyDir)) === path.resolve(root) ? root : keyDir, MAC_FOLDER);
}

// by: whose they are, where several cut0 share the folder.
// first: the film the owner gave the first place, as { film, folders }: whoever runs a command in one of these works on it.
export function writeLimits(dir, { mac, set, by = null, first = null }) {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const file = path.join(dir, LIMITS_FILE);
  const tmp = `${file}.part-${process.pid}`;
  fs.writeFileSync(tmp, `${JSON.stringify({ mac, set, by, ...(first ? { first } : {}) })}\n`, { mode: 0o600 });
  fs.renameSync(tmp, file);
}
// What the owner set, as the last cut0 wrote it down: nothing where none did, or for another Mac
// (a folder that came along to a new one).
export const limitsBy = (dir) => { try { return JSON.parse(fs.readFileSync(path.join(dir, LIMITS_FILE), 'utf8')).by ?? null; } catch { return null; } };
// The film that has the first place: { film, folders }, or null.
export function readFirst(dir) {
  try {
    const { first } = JSON.parse(fs.readFileSync(path.join(dir, LIMITS_FILE), 'utf8'));
    return typeof first?.film === 'string' && Array.isArray(first.folders) ? { film: first.film, folders: first.folders.filter((f) => typeof f === 'string') } : null;
  } catch { return null; }
}
export function readLimits(dir, mac = thisMac()) {
  try {
    const { mac: of, set } = JSON.parse(fs.readFileSync(path.join(dir, LIMITS_FILE), 'utf8'));
    return sameMac(of, mac) && set && typeof set === 'object' ? set : {};
  } catch { return {}; }
}
