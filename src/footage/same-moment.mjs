// One moment that lies in a film as several files: a photo, the short movie a phone makes with it, and either of them once more under
// a name with " (1)" behind it. In a list of what was found it has one place, that of the file which fits best, and the others stand
// beside it in `also`. Told by the name together with the time it was taken, since a camera gives one number to many pictures.
import path from 'node:path';

const LIVE_S = 4.2; const NEAR_S = 5; const SAME_S = 1.01; const LONG_S = 0.15;
const stemOf = (file) => path.parse(file).name.replace(/(?:\s*\(\d{1,3}\)|\s+copy(?: \d+)?)$/i, '').toLowerCase();
// The time as a clock showed it there, in seconds: a photo often says no zone where its movie does.
const clockOf = (c) => { const m = c?.taken_source === 'container.created' ? null : /^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2}:\d{2})/.exec(c?.taken_time ?? ''); return m ? Date.parse(`${m[1]}T${m[2]}Z`) / 1000 : null; };

export function sameMoment(a, b) {
  if (a.stem !== b.stem || !a.stem) return false; const apart = a.at === null || b.at === null ? null : Math.abs(a.at - b.at);
  if (a.type !== b.type) return (a.type === 'video' ? a : b).long <= LIVE_S && [a.type, b.type].includes('image') && (apart === null ? a.at === b.at && a.dir === b.dir : apart <= NEAR_S);
  return apart !== null && apart <= SAME_S && Math.abs(a.long - b.long) <= LONG_S;
}
// list: what was found, the best first, each with its asset. clips: the profiles of the film.
export function oncePerMoment(store, project, clips, list) {
  if (list.length < 2) return list;
  const files = new Map(store.db.prepare('SELECT asset, min(path) AS path FROM asset_paths WHERE project = ? GROUP BY asset').all(project).map((r) => [r.asset, r.path])); const by = new Map(); const out = [];
  for (const m of list) {
    const file = files.get(m.asset); const c = clips.get(m.asset); if (!file || !c) { out.push(m); continue; }
    const x = { m, id: m.asset, stem: stemOf(file), dir: path.dirname(file), type: c.asset.type, long: c.duration_s || 0, at: clockOf(c), also: null }; const same = by.get(x.stem) ?? [];
    const first = same.find((y) => y.id !== x.id && sameMoment(y, x)); const root = first && (first.under ?? first);
    if (root) { x.under = root; if (root.id !== x.id && !(root.also ??= new Set()).has(x.id)) root.also.add(x.id); } else out.push(x);
    by.set(x.stem, [...same, x]);
  }
  return out.map((x) => (x.m === undefined ? x : x.also ? { ...x.m, also: [...x.also].map((asset) => ({ asset })) } : x.m));
}
