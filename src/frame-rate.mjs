// The frame rate a read counts frames at, and the one tolerance for "continues across a boundary".
//
// The rate comes from the version (the first video or Final Cut project it plays), else from the
// project (the newest Final Cut project read, else the rate most of the project's videos share),
// else there is none: a project of stills and songs alone has no frames, and its frame fields are
// null. No rate is assumed.
//
// A sound continues across a part boundary when the next part picks it up within half a frame of
// where the previous part left it, at the version's rate. Why half a frame: cut0 writes every
// clip's start on a frame grid (fcpxml.mjs), so two source points less than half a frame apart land
// on the same frame and cannot be told apart in what is written; more than half a frame apart they
// land on different frames, an audible jump. With no rate the points must agree to the microsecond.
// Song joins (song-maps.mjs) and the edit table checker (edit-table.mjs) both use this.
import { frameRate } from './final-cut.mjs';

export const CONTINUES_WITHIN_FRAMES = 0.5;
const EXACT_S = 1e-6;

// Seconds two source points may differ by and still be one continuous sound, at `fps`.
export function continuesWithinS(fps) {
  const f = Number(fps);
  return Number.isFinite(f) && f > 0 ? CONTINUES_WITHIN_FRAMES / f + EXACT_S : EXACT_S;
}

export function continuesAcross(outS, inS, fps) {
  return Math.abs(Number(inS) - Number(outS)) <= continuesWithinS(fps);
}

// The project's own rate as { rate: Q, source }, or null. Source "project" is the newest Final Cut
// project (sequence) with a rate; "footage" is the rate most of its videos share (ties: the
// earliest such video).
export function projectFrameRate(store, project) {
  const assets = store.listAssets(project);
  const seqs = assets.filter((a) => a.type === 'sequence' && frameRate(a));
  if (seqs.length) {
    const newest = seqs.reduce((b, a) => (String(a.time ?? '') >= String(b.time ?? '') ? a : b));
    return { rate: frameRate(newest), source: 'project' };
  }
  const counts = new Map();
  for (const a of assets) {
    if (a.type !== 'video' || a.source === 'board') continue;
    const r = frameRate(a);
    if (!r) continue;
    const k = r.toString();
    const c = counts.get(k);
    if (c) c.n++;
    else counts.set(k, { n: 1, rate: r });
  }
  let best = null;
  for (const c of counts.values()) if (!best || c.n > best.n) best = c;
  return best ? { rate: best.rate, source: 'footage' } : null;
}

// The version's rate when it has one, else the project's: { fps (exact number), rate (string),
// source: "version" | "project" | "footage" } or { fps: null, rate: null, source: null }.
export function rateFor(store, project, versionRate = null) {
  if (versionRate) return { fps: versionRate.toNumber(), rate: versionRate.toString(), source: 'version' };
  const p = projectFrameRate(store, project);
  if (p) return { fps: p.rate.toNumber(), rate: p.rate.toString(), source: p.source };
  return { fps: null, rate: null, source: null };
}

export const DEFAULT_FPS_RATE = '24000/1001';
export const DEFAULT_FPS = 24000 / 1001;

// The exact frames a second of a rate string ("24000/1001", "25"), or null.
export function fpsOfRate(rate) {
  if (rate === null || rate === undefined || rate === '') return null;
  const [n, d = '1'] = String(rate).split('/');
  const f = Number(n) / Number(d);
  return Number.isFinite(f) && f > 0 ? f : null;
}

// Parse a frame rate (number or rational string) into { rate, fps }, falling back cleanly.
export function parseRate(v, fallback = { rate: DEFAULT_FPS_RATE, fps: DEFAULT_FPS }) {
  if (typeof v === 'number' && Number.isFinite(v) && v > 0 && v <= 240) {
    if (Math.abs(v - 23.976) < 0.02) return { rate: '24000/1001', fps: 24000 / 1001 };
    if (Math.abs(v - 29.97) < 0.02) return { rate: '30000/1001', fps: 30000 / 1001 };
    if (Math.abs(v - 59.94) < 0.02) return { rate: '60000/1001', fps: 60000 / 1001 };
    return { rate: String(v), fps: v };
  }
  if (typeof v === 'string' && v.trim()) {
    const s = v.trim();
    const fps = fpsOfRate(s);
    if (fps && Number.isFinite(fps) && fps > 0 && fps <= 240) {
      if (!s.includes('/')) {
        if (Math.abs(fps - 23.976) < 0.02) return { rate: '24000/1001', fps: 24000 / 1001 };
        if (Math.abs(fps - 29.97) < 0.02) return { rate: '30000/1001', fps: 30000 / 1001 };
        if (Math.abs(fps - 59.94) < 0.02) return { rate: '60000/1001', fps: 60000 / 1001 };
      }
      return { rate: s, fps };
    }
  }
  return fallback;
}
