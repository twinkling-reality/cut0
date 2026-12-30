// The day and the hour a clip was filmed, where it was filmed. Many cameras write their time in UTC, as 22:26Z,
// which for a film from Fiji is the morning of the day after. Phones write how far from UTC they were. So a
// time in UTC takes the zone of the clip nearest to it in time that names one: the people were in the same
// place then. So does one that lies between two clips that name the same zone, when they are further off. Else it stays as
// it is written. The moment itself is never changed, only how it is told.
import { dayOf, dayOfClip } from './common.mjs';

const NAMED = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}.*([+-])(\d{2}):?(\d{2})$/;
const IN_UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}.*Z$/i;
const NEAR_MS = 36 * 3600e3; // within a day and a half: a flight can lie in a longer gap
const BETWEEN_MS = 14 * 86400e3; // and between two of one zone no further apart than this

const offsetOf = (t) => { const m = NAMED.exec(t); return m ? (m[1] === '-' ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3])) : null; };
const two = (n) => String(n).padStart(2, '0');

// zonesOf(times): times as clips say them. Returns (time) => the same moment with the zone it was filmed in, or
// null where the time names its zone itself, is not in UTC, or no clip near it names one.
export function zonesOf(times) {
  const known = [];
  for (const t of times) {
    const off = typeof t === 'string' ? offsetOf(t) : null; const ms = off === null ? NaN : Date.parse(t);
    if (Number.isFinite(ms)) known.push({ ms, off });
  }
  known.sort((a, b) => a.ms - b.ms);
  return (time) => {
    if (!known.length || typeof time !== 'string' || !IN_UTC.test(time)) return null;
    const ms = Date.parse(time); if (!Number.isFinite(ms)) return null;
    let [lo, hi] = [0, known.length]; while (lo < hi) { const mid = (lo + hi) >> 1; if (known[mid].ms < ms) lo = mid + 1; else hi = mid; }
    const [before, after] = [known[lo - 1], known[lo]];
    const near = [before, after].filter(Boolean).sort((a, b) => Math.abs(a.ms - ms) - Math.abs(b.ms - ms))[0];
    const between = before && after && before.off === after.off && after.ms - before.ms <= BETWEEN_MS;
    if (!between && Math.abs(near.ms - ms) > NEAR_MS) return null;
    const m = Math.abs(near.off);
    return `${new Date(ms + near.off * 60e3).toISOString().slice(0, 19)}${near.off < 0 ? '-' : '+'}${two(Math.floor(m / 60))}:${two(m % 60)}`;
  };
}

// The day each clip was taken on, where it was taken, as the Footage page has it: (asset) => "2026-07-04", or null.
export function daysOf(store, project) {
  const taken = new Map(store.db.prepare("SELECT asset, value FROM observations WHERE project = ? AND name = 'meta.taken' AND asset IS NOT NULL ORDER BY event").all(project).map((r) => [r.asset, JSON.parse(r.value)]));
  const home = zonesOf([...taken.values()].map((t) => t?.time));
  return (asset) => dayOf(home(taken.get(asset)?.time)) ?? dayOfClip(taken.get(asset), store.getAsset(asset));
}

// The order clips were filmed in, for rows { day, at (ms, or null), name, asset }: within a day those that say when
// first, then by name as a person counts (2 before 10), so that a list reads as the day went.
export const byFilmed = (a, b) => String(a.day ?? '9999').localeCompare(String(b.day ?? '9999'))
  || (a.at === null) - (b.at === null) || (a.at ?? 0) - (b.at ?? 0)
  || String(a.name ?? '').localeCompare(String(b.name ?? ''), 'en', { numeric: true }) || a.asset.id.localeCompare(b.asset.id);
