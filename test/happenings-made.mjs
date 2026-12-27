// A made-up trip for the tests of happenings: things that happened on two days, each filmed in one go by one or two
// cameras at one place with pictures of its own, straight into a store and without any media.
import { DAEMON, extractorActor } from '../src/store.mjs';
import { SIGLIP2_DIM, upsertVisualEmbeddings } from '../src/visual-search.mjs';
import { dice } from './fits-made.mjs';

const DIM = SIGLIP2_DIM;
const unit = (v) => { const g = Math.sqrt(v.reduce((a, b) => a + b * b, 0)); return Float32Array.from(v, (x) => x / g); };
export const looksLike = (d) => unit(Array.from({ length: DIM }, () => d.normal()));
const near = (v, d, by = 0.6) => unit(v.map((x) => x + (d.normal() * by) / Math.sqrt(DIM)));
export const assetOf = (i) => `a${(0xabc000 + i).toString(16).padStart(16, '0')}`;

// things: [{ name, at: '2024-06-01T09:00:00Z', clips: 6, rest: 20 (seconds between two), cam, files (their first letters), look (the name of another thing it looks like) }].
export const THINGS = [
  { name: 'boat', at: '2024-06-01T09:00:00+02:00', clips: 6 }, { name: 'market', at: '2024-06-01T11:00:00+02:00', clips: 5 }, { name: 'kite', at: '2024-06-01T14:00:00+02:00', clips: 8 },
  { name: 'dinner', at: '2024-06-01T19:30:00+02:00', clips: 7 }, { name: 'sunrise', at: '2024-06-02T05:30:00+02:00', clips: 5 }, { name: 'walk', at: '2024-06-02T10:00:00+02:00', clips: 9 }, { name: 'fire', at: '2024-06-02T21:00:00+02:00', clips: 6 },
];
export function madeTrip(store, project, things = THINGS, { seed = 5, first = 0, create = true, looks = new Map() } = {}) {
  const d = dice(seed); if (create) store.createProject(DAEMON, { id: project, title: 'A made-up trip' });
  const probe = extractorActor('probe', 'ffprobe', 'test'); const vision = extractorActor('vision', 'apple', 'test'); const made = []; let i = first;
  for (const t of things) {
    const like = t.look ?? t.name; if (!looks.has(like)) looks.set(like, looksLike(d)); let at = t.at ? Date.parse(t.at) / 1000 : null; const zone = /([+-]\d\d:\d\d)$/.exec(t.at ?? '')?.[1] ?? 'Z'; const off = zone === 'Z' ? 0 : Number(zone.slice(0, 3)) * 3600;
    for (let k = 0; k < t.clips; k += 1) {
      const long = Math.round(d.from(5, 12) * 10) / 10; const id = assetOf(i); const file = `/made/${project}/${t.files ?? 'C'}${String(i + (t.count ?? 0)).padStart(4, '0')}.MP4`;
      store.recordAsset(probe, project, { id, path: file, type: 'video', probe: { duration: long, width: 1920, height: 1080, fps: 25, rate: '25', audio: 'aac' } });
      store.observe(store.startRun(vision, project, { asset: id }), [
        ...(at === null ? [] : [{ name: 'meta.taken', about: { asset: id }, value: { time: new Date((at + off) * 1000).toISOString().replace(/\.\d+Z$/, zone) } }]),
        { name: 'meta.camera', about: { asset: id }, value: { make: 'Made', model: t.cam ?? 'A' } },
      ]);
      upsertVisualEmbeddings(store, project, id, [0, 1, 2].map((s) => ({ t: (long * (s + 0.5)) / 3, vec: near(looks.get(like), d) })));
      made.push({ id, thing: t.name, file, long, at }); i += 1; if (at !== null) at += long + (t.rest ?? 20);
    }
  }
  return { clips: made, looks, next: i, of: (name) => made.filter((c) => c.thing === name).map((c) => c.id) };
}
