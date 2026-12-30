// Which clips were seen in motion: every place of the clip where something happens by what was measured was looked at with
// PER_S pictures a second or more (moments-read.mjs), and not in stills that stand seconds apart. A clip in which nothing was
// measured was not seen in motion either, and is told apart: nobody looked at it that way, and nothing says that it is needed.
//
//   movingByClip(store, project) -> Map(asset, { state: 'seen' | 'partly' | 'nothing_measured', by, model, spans, left })
//
// A clip that is not in it was not looked at. The record is the observation clip.motion of the newest run of the clip:
//   { per_s, spans: [[from_s, to_s]], left: how many places were not looked at, by: 'local' | 'agent' | 'person', model }
import { safeJson } from './footage/common.mjs';

export const MOTION = 'clip.motion';
export const PER_S = 4;

export function movingByClip(store, project) {
  const out = new Map();
  for (const r of store.db.prepare(`SELECT asset, value FROM observations WHERE project = ? AND name = '${MOTION}' AND asset IS NOT NULL ORDER BY event`).all(project)) {
    const v = safeJson(r.value); if (!v || !(v.per_s >= PER_S)) continue;
    const spans = Array.isArray(v.spans) ? v.spans : []; const left = Number(v.left) || 0;
    if (store.heldOf(r.asset) === true) { out.delete(r.asset); continue; }
    out.set(r.asset, { state: spans.length ? (left ? 'partly' : 'seen') : left ? 'partly' : 'nothing_measured', by: v.by ?? null, model: v.model ?? null, spans, left });
  }
  return out;
}
