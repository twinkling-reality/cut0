// Which happening each clip of an answer is of, so that who finds one clip has all that was filmed around it: the person thinks of
// "that night at the lake", 27 clips in 45 minutes, and not of one of them.
//
//   happening: { id, title?, clips: 27, minutes: 45 }
//   minutes: from the first picture of it to the last; not there where no clip of it says when it was filmed
import { groupsOf, readHappenings } from '../happenings.mjs';

const LISTS = ['matches', 'near', 'laughs', 'moments', 'hits', 'angles', 'pairs', 'retakes', 'said_again'];
export const minutesOf = (h) => (h.from && h.to ? Math.max(1, Math.round((Date.parse(`${h.to}Z`) - Date.parse(`${h.from}Z`)) / 60000)) : null);

const kept = new WeakMap();
// What is said of the happening of a clip, by every file of it: only of what this reader may see.
export function happeningTold(store, project, reader) {
  const { happenings } = readHappenings(store, project, reader); let of = kept.get(happenings);
  if (!of) {
    const files = new Map(groupsOf(store, project).items.map((x) => [x.id, x.files])); of = new Map(); kept.set(happenings, of);
    for (const h of happenings) h.clips.forEach((c) => {
      const minutes = minutesOf(h); const x = { id: h.id, ...(h.title ? { title: h.title } : {}), clips: h.clips.length, ...(minutes ? { minutes } : {}) };
      for (const f of files.get(c.asset) ?? [c.asset]) of.set(f, x);
    });
  }
  return (asset) => of.get(asset) ?? null;
}
// An answer with it on every clip it gives.
export function withEvening(store, project, reader, res) {
  const lists = LISTS.filter((k) => Array.isArray(res?.[k]) && res[k].length); if (!lists.length) return res;
  const told = happeningTold(store, project, reader); let any = false;
  // In a short answer how long it was is said with the first clip of it.
  const said = new Set();
  const add = (x) => { const h = told(x?.asset ?? x?.takes?.[0]?.asset); if (!h) return x; any = true; const again = res.short && said.has(h.id); said.add(h.id); return { ...x, happening: again ? { id: h.id } : h }; };
  const out = { ...res, ...Object.fromEntries(lists.map((k) => [k, res[k].map(add)])) };
  return any ? { ...out, all_of_a_happening: `cut0://happenings/${project}/<id>` } : res;
}
