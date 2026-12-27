// A made-up shoot with a made-up film cut from it, for the tests of what fits a place (src/fits*.mjs): days, places, cameras
// and clips with what a reading of them would have found, and a cut whose shots were taken by a rule that is known here and
// nowhere told: mostly from one place and in the order of filming, a strong second of a clip, another size than the shot
// before it, movement that runs on, and now and then something else altogether. Every number comes from one seed.
import fs from 'node:fs';
import path from 'node:path';
import { EDIT_TABLE_COLUMNS } from '../src/edit-table.mjs';
import { createFilmCut } from '../src/film-cut.mjs';
import { DAEMON, extractorActor, openStore } from '../src/store.mjs';
import { saveProjectFormat } from '../src/work-folders/project-format.mjs';
import { SIGLIP2_DIM, upsertVisualEmbeddings } from '../src/visual-search.mjs';

export const P = 'shoot';
export const CUT = 'film-1';
export function dice(seed) {
  let s = seed >>> 0 || 1;
  const next = () => { s = (s + 0x6d2b79f5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const normal = () => Math.sqrt(-2 * Math.log(1 - next())) * Math.cos(2 * Math.PI * next());
  return { next, normal, from: (a, b) => a + (b - a) * next(), one: (l) => l[Math.floor(next() * l.length)] };
}
const DIM = SIGLIP2_DIM;
const dir = (d) => { const v = Float32Array.from({ length: DIM }, () => d.normal()); const g = Math.sqrt(v.reduce((a, b) => a + b * b, 0)); return v.map((x) => x / g); };
const mix = (...parts) => { const v = new Float32Array(DIM); for (const [k, w] of parts) for (let i = 0; i < DIM; i++) v[i] += k * w[i]; const g = Math.sqrt(v.reduce((a, b) => a + b * b, 0)); return v.map((x) => x / g); };
const PLACES = ['harbour', 'market', 'forest', 'lake', 'bridge', 'castle', 'cabin', 'beach', 'station', 'garden', 'mountain', 'cafe', 'river', 'museum', 'field', 'street'];
const THINGS = ['boat', 'dog', 'bicycle', 'tree', 'cake', 'horse', 'lantern', 'flag', 'kite', 'bread', 'guitar', 'fish', 'umbrella', 'snow', 'bird', 'tent'];

// goes_on: how often a shot goes on with the clip of the one before it; back: with that of the one before that. undated, unread: the share of the clips that do not say
// when they were filmed, and of those the film does not play that nobody looked at yet. numbered: false gives the files names
// that say nothing.
export function madeShoot(root, { store: given = null, project = P, seed = 1, clips: many = 220, shots: want = 60, parts: nParts = 6, days = 6, wild = 0.12, again = 0, taste = { near: 1.2, size: 0.8, way: 0.7, light: 0, new: 0, strong: 0, same: 0, dice: 0.6 }, bare = [], reasons = false, goes_on = 0, back = 0, undated = 0, unread = 0, numbered = true } = {}) {
  const d = dice(seed);
  if (!given) fs.mkdirSync(path.join(root, 'data'), { recursive: true });
  const store = given ?? openStore(path.join(root, 'data', 'cut0.db'));
  store.createProject(DAEMON, { id: project, title: 'A made-up shoot' });
  const base = dir(d);
  const where = PLACES.map((name) => ({ name, v: dir(d), light: d.from(70, 170), warm: d.from(-0.2, 0.3) }));
  const what = THINGS.map((name) => ({ name, v: dir(d) }));
  const vision = extractorActor('vision', 'apple', 'test');
  const probe = extractorActor('probe', 'ffprobe', 'test');
  // Each stop of the trip is one place on one day; a place may be gone to twice.
  const stops = Array.from({ length: Math.round(many / 14) }, (_, i) => ({ place: where[i % where.length], start: Date.UTC(2024, 5, 1 + Math.floor((i * days) / (many / 14)), 8) / 1000 + (i % Math.ceil(many / 14 / days)) * 5400 + d.from(0, 900) }));
  const all = [];
  for (let i = 0; i < many; i++) {
    const stop = stops[Math.floor((i * stops.length) / many)];
    const n = i - Math.floor((stops.indexOf(stop) * many) / stops.length);
    const long = Math.round(d.from(5, 24) * 10) / 10;
    const at = stop.start + n * d.from(60, 180);
    const thing = d.one(what);
    const cam = d.one(['A', 'A', 'B']);
    const way = d.one([[0, 0], [0, 0], [0.18, 0], [-0.18, 0], [0, -0.12]]);
    const size = d.one([0, 0, 0.1, 0.17, 0.3]);
    const peak = d.from(1.5, long - 1.5);
    const good = d.next();
    const frames = []; const vecs = [];
    for (let t = 0; t < long; t++) {
      const near = Math.exp(-((t - peak) ** 2) / 4);
      const f = size ? Math.max(0.02, size + d.normal() * 0.01) : 0;
      frames.push({
        t, labels: [[stop.place.name, 0.9], [thing.name, 0.65 + 0.3 * near]], people: size ? 1 : 0, faces: size ? 1 : 0, face_boxes: size ? [{ box: [0.4 + way[0] * 0.5, 0.3, f * 0.7, f], yaw: 0 }] : [],
        saliency: [0.3 + way[0], 0.3, 0.3, 0.3], aesthetics: 0.1 + 0.5 * near * (0.4 + good) + d.normal() * 0.05, utility: false, change: 0.05, moves: [way[0] + d.normal() * 0.01, way[1] + d.normal() * 0.01], grow: 0,
        quality: { luma_mean: stop.place.light + d.normal() * 6, luma_std: 40, clip_high: 0, clip_low: 0, saturation: 0.3, warmth: stop.place.warm + d.normal() * 0.02, sharpness: 0.5 + d.normal() * 0.05 },
      });
      vecs.push({ t, vec: mix([1, base], [0.55, stop.place.v], [0.45, thing.v], [0.35, dir(d)]) });
    }
    const id = `a${seed.toString(16).padStart(4, '0')}${i.toString(16).padStart(12, '0')}`;
    const file = `/made/${project}/${cam}/${numbered ? `C${String(i).padStart(4, '0')}` : [...String(i)].map((x) => 'qwertyuiop'[x]).join('')}.mov`;
    const ydif = { times: Array.from({ length: Math.floor(long * 5) }, (_, k) => k / 5), values: Array.from({ length: Math.floor(long * 5) }, (_, k) => 2 + 20 * Math.hypot(...way) + 6 * (0.4 + good) * Math.exp(-((k / 5 - peak) ** 2) / 4) + Math.abs(d.normal())) };
    all.push({ id, i, file, long, at, place: stop.place.name, stop, thing: thing.name, way, size, peak, cam, good, frames, vecs, ydif });
  }

  // The film: each part is of one place or two, its shots mostly as they were filmed.
  const names = Array.from({ length: nParts }, (_, i) => `PART ${i + 1}`);
  const cuts = []; const used = new Set(); const seen = new Set();
  const order = [...stops];
  names.forEach((name, k) => {
    const n = Math.round((want * (k + 1)) / nParts) - Math.round((want * k) / nParts);
    const from = Math.floor((k * order.length) / nParts); const here = order.slice(from, from + 2);
    const list = [];
    let prev = null;
    for (let j = 0; j < n; j++) {
      const stop = here[Math.floor((j * here.length) / n)];
      const odd = d.next() < wild;
      const pool = all.filter((c) => (!used.has(c.id) || (c !== prev && d.next() < again)) && (odd || c.stop === stop));
      const long = Math.round(d.from(1.2, 4) * 25) / 25;
      const score = (c) => (prev && c.at > prev.at && c.at - prev.at < 1500 ? taste.near : 0) + (prev && c.size !== prev.size ? taste.size : 0) + (prev && c.way[0] === prev.way[0] && c.way[1] === prev.way[1] ? taste.way : 0)
        + (seen.has(c.thing) ? 0 : taste.new) + taste.strong * c.good - (prev && c.thing === prev.thing ? taste.same : 0) + d.normal() * taste.dice;
      const lasts = (x) => x && x.to_s + long + 0.4 < x.c.long;
      const on = goes_on && lasts(list.at(-1)) && d.next() < goes_on ? list.at(-1) : back && list.at(-2)?.c !== prev && lasts(list.at(-2)) && d.next() < back ? list.at(-2) : null;
      const c = on ? on.c : pool.map((x) => [score(x), x]).sort((a, b) => b[0] - a[0])[0]?.[1];
      if (!c) continue;
      const from_s = on ? Math.round((on.to_s + 0.4) * 25) / 25 : Math.round(Math.max(0, Math.min(c.long - long, c.peak - long / 2 + d.normal() * 0.4)) * 25) / 25;
      used.add(c.id); seen.add(c.thing); prev = c;
      list.push({ c, from_s, to_s: Math.round((from_s + long) * 25) / 25 });
    }
    cuts.push({ name, list, here });
  });
  // What the reading of a clip found. bare: the parts of whose places nothing is there but what the film plays.
  const gone = new Set(bare.flatMap((k) => all.filter((c) => cuts[k].here.includes(c.stop) && !used.has(c.id))));
  for (const { id, file, long, at, cam, frames, vecs, ydif } of all) {
    if (gone.has(all.find((c) => c.id === id))) continue;
    store.recordAsset(probe, project, { id, path: file, type: 'video', probe: { duration: long, width: 1920, height: 1080, fps: 25, rate: '25', audio: 'aac' } });
    if (unread && !used.has(id) && d.next() < unread) continue;
    const dated = !(undated && d.next() < undated);
    store.observe(store.startRun(vision, project, { asset: id }), [
      { name: 'vision.frames', about: { asset: id }, value: { frames } },
      ...(dated ? [{ name: 'meta.taken', about: { asset: id }, value: { time: new Date(at * 1000).toISOString() } }] : []),
      { name: 'meta.camera', about: { asset: id }, value: { make: 'Made', model: cam } },
      { name: 'motion.ydif', about: { asset: id }, value: ydif },
    ]);
    upsertVisualEmbeddings(store, project, id, vecs);
  }
  const sent = path.join(root, 'film', 'sent', CUT);
  fs.mkdirSync(sent, { recursive: true });
  const cols = [...EDIT_TABLE_COLUMNS];
  const film = ['part\ttable\tstart_f\tframes'];
  let at = 0;
  for (const { name, list } of cuts) {
    let rec = 0;
    const lines = [cols.join('\t')];
    list.forEach(({ c, from_s, to_s }, i) => {
      const len = Math.round((to_s - from_s) * 25);
      const row = { kind: 'pic', row: String(i + 1), media: path.basename(c.file), file: c.file, src_in: from_s, src_out: to_s, rec_in: rec, rec_out: rec + len, lane: 0, note: reasons ? `${c.thing} at the ${c.place}` : '' };
      lines.push(cols.map((k) => row[k] ?? '').join('\t'));
      rec += len;
    });
    fs.writeFileSync(path.join(sent, `${name}.tsv`), `${lines.join('\n')}\n`);
    film.push([name, `film/${name}.tsv`, at, rec].join('\t'));
    at += rec;
  }
  fs.writeFileSync(path.join(root, 'film', 'FILM.tsv'), `${film.join('\n')}\n`);
  fs.writeFileSync(path.join(root, 'film', 'LAST-SENT.txt'), `${CUT}\n`);
  saveProjectFormat(store, DAEMON, project, { manifest: 'film/FILM.tsv', parts_dir: 'film', part_tables: 'film/*.tsv', fps: 25, sent_dir: 'film/sent', last_sent_file: 'film/LAST-SENT.txt', project_root: root });
  return { store, root, clips: all, cuts, filmCut: createFilmCut({ store, followed: null }), close: () => store.close() };
}
// Looks at a clip of it again: a thing is seen at some seconds and nowhere else in the footage.
export function seenAt(store, clip, word, from, to) {
  const frames = clip.frames.map((f) => ({ ...f, labels: [...f.labels, ...(f.t >= from && f.t <= to ? [[word, 0.9]] : [])] }));
  store.observe(store.startRun(extractorActor('vision', 'apple', 'test'), P, { asset: clip.id }), [{ name: 'vision.frames', about: { asset: clip.id }, value: { frames } }]);
}
