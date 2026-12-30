// The reads that answer a part at a time, for the stand-in daemons: each worked out from a stand-in's own
// made-up clips, presence read and checks by the code the daemon works it out with, so that what a view is
// given here is what cut0 would give it.
import { shortRows } from '../src/owner-views.mjs';
import { breakdownOf, momentsOf } from '../src/breakdown.mjs';
import { findingsOf } from '../src/findings.mjs';

// The media read by its two shorter forms (index=1, ids=a,b), of `assets` as the whole read gives them;
// null when it is asked whole. `copies`: the ids of a clip's other files, under its own.
export function mediaPart(q, project, assets, copies = {}) {
  const head = (n) => ({ project, sources: 'files', total: assets.length, matching: n });
  if (q.get('index') === '1') {
    const offset = Number(q.get('offset') ?? 0);
    const clips = assets.filter((c) => !q.get('kind') || (c.type ?? 'video') === q.get('kind'));
    return { ...head(clips.length), offset, limit: 10000, ...shortRows(clips.slice(offset, offset + 10000).map((c) => ({ ...c, asset: c, has: c.has ?? [] }))), copies };
  }
  if (q.has('numbers')) {
    const asked = q.get('numbers').split(',').map(Number);
    const found = asked.flatMap((n) => assets.filter((c) => c.number === n));
    return { ...head(found.length), assets: found, no_clip: asked.filter((n) => !found.some((c) => c.number === n)) };
  }
  if (!q.has('ids')) return null;
  const ids = new Set(q.get('ids').split(','));
  const found = assets.filter((c) => ids.has(c.id));
  return { ...head(found.length), assets: found };
}

// The Breakdown's read, of a made-up presence read, its clips and the places, faces and moments reads
// (`moments`: (person_key) to the people-moments read's answer), each none when a stand-in has none.
export function breakdownPart(q, project, { presence, clips = [], places = [], faces = null, moments = () => null }) {
  const of = breakdownOf({ presence, clips, places, people: (id) => clips.filter((c) => c.who?.some((x) => x.id === id)).map((c) => ({ asset: c.id, likely: c.who.find((x) => x.id === id).likely })) });
  if (q.has('person')) return { project, ...momentsOf(faces, q.get('person'), moments, of.clip) };
  if (!q.has('list')) return { project, ...of.summary() };
  if (q.has('clips')) return { project, list: q.get('list'), clips: of.clips(q.get('list'), q.get('clips')) };
  return { project, list: q.get('list'), ...of.list(q.get('list'), Number(q.get('offset') ?? 0), Number(q.get('limit') ?? 500)) };
}

// The checks' findings a check at a time, of a made-up whole read.
export const findingsPart = (q, continuity) => findingsOf(continuity, q);
