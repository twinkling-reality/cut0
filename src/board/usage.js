//
import { plain } from './model.js';

const list = (x) => (Array.isArray(x) ? x : []);
const obj = (x) => (x && typeof x === 'object' && !Array.isArray(x) ? x : null);
const num = (x) => (typeof x === 'number' && Number.isFinite(x) ? x : null);

const T = '(\\d+(?:\\.\\d+)?(?:/\\d+)?)';
const RANGE = new RegExp(`^cut0://range/([^/]+)/${T}-${T}$`);
const secs = (t) => { const [a, b] = t.split('/').map(Number); return b ? a / b : a; };
export function rangeOf(uri) {
  const m = RANGE.exec(String(uri ?? ''));
  if (!m) return null;
  const a = secs(m[2]); const b = secs(m[3]);
  return Number.isFinite(a) && Number.isFinite(b) && b > a ? { asset: m[1], in: a, out: b } : null;
}

function subtree(node) {
  const out = [];
  const walk = (x) => { if (!obj(x)) return; out.push(x); list(x.children).forEach(walk); };
  walk(node);
  return out;
}

const lengthOf = (x) => { const a = num(x.film_in_s) ?? 0; return Math.max(0, Math.max(a, num(x.film_out_s) ?? a) - a); };
export function canvasParts(read) {
  const film = obj(read?.film);
  if (!film) return [];
  const hasVersions = (x) => subtree(x).some((n) => list(n.choices).some((c) => obj(c) && c.kind !== 'order' && c.kind !== 'decision' && list(c.options).some((o) => obj(o) && o.id)));
  const all = list(film.children).filter(obj).map((x) => ({ x, length: lengthOf(x) }));
  const plays = all.filter(({ x, length }) => (x.plays?.from !== 'nothing' && length > 0) || hasVersions(x))
    .sort((a, b) => (num(a.x.film_in_s) ?? 0) - (num(b.x.film_in_s) ?? 0));
  const planned = all.filter((a) => !plays.includes(a)).map(({ x }) => ({ x, length: 0 }));
  return [...plays, ...planned].map(({ x, length }) => ({ id: x.id, name: plain(x.name) ?? x.key ?? null, length }));
}
const topOf = (film, id) => {
  const byId = new Map(subtree(film).map((n) => [n.id, n]));
  let n = byId.get(id);
  for (let i = 0; n && i < 50; i++) { const up = byId.get(n.parent); if (!up || up.id === film.id) return n; n = up; }
  return n ?? null;
};

export function partsOf(read) {
  const film = obj(read?.film);
  if (!film) return [];
  return subtree(film).filter((x) => x.id !== film.id && !list(x.children).length && num(x.film_in_s) != null)
    .sort((a, b) => a.film_in_s - b.film_in_s)
    .map((x) => {
      const branch = x.plays?.from === 'pick' ? (x.plays.version?.branch ?? x.plays.version?.option ?? null) : null;
      let label = null;
      if (branch) for (const c of list(x.choices)) for (const o of list(c?.options)) if (o && (o.id === branch || o.branch === branch)) label = plain(o.label) ?? plain(o.direction) ?? null;
      const top = topOf(film, x.id) ?? x;
      return { id: x.id, name: plain(x.name) ?? x.key ?? null, top: top.id, topName: plain(top.name) ?? top.key ?? null, film_in: x.film_in_s, length: num(x.duration_s), version: branch, label, preview: obj(x.preview) };
    });
}

export function usageOf(parts, scenes) {
  const uses = [];
  parts.forEach((p, i) => {
    const sc = obj(scenes[i]);
    for (const r of list(sc?.ranges)) {
      const src = list(r?.sources).map(rangeOf).filter(Boolean);
      const fil = list(r?.files).map(rangeOf).filter(Boolean);
      const fixed = rangeOf(r?.range);
      const pairs = fixed ? [[fixed, null]] : (src.length ? src : fil).map((x, k) => (src.length ? [x, fil[k] ?? null] : [null, x]));
      const sceneIn = num(r?.scene_in_s) ?? 0;
      const sceneOut = num(r?.scene_out_s) ?? sceneIn;
      for (const [s, f] of pairs) {
        const at = s ?? f;
        uses.push({
          part: p.top, name: p.topName, scene: p.id, sceneName: p.top === p.id ? null : p.name, version: p.version, label: p.label,
          asset: at.asset, source: s?.asset ?? null, file: f?.asset ?? (fixed ? fixed.asset : null), in: at.in, out: at.out,
          file_in: f?.in ?? (fixed ? fixed.in : null), file_out: f?.out ?? (fixed ? fixed.out : null),
          scene_in: sceneIn, film_in: num(r?.film_in_s) ?? (p.film_in + sceneIn), length: Math.max(0, sceneOut - sceneIn),
        });
      }
    }
  });
  const byAsset = new Map();
  const add = (id, u) => { if (id) byAsset.set(id, [...(byAsset.get(id) ?? []), u]); };
  for (const u of uses) { add(u.source, u); if (u.file !== u.source) add(u.file, u); if (!u.source && !u.file) add(u.asset, u); }
  return { parts, uses, byAsset };
}

const PAGE = 1000;
const libCache = new Map();
export async function libraryClips(api, project, files, usage, query = '') {
  if (!usage) return [];
  const have = new Set(list(files).map((x) => x.id));
  const missing = new Set();
  for (const u of usage.uses) if (u.source && !have.has(u.source) && !(u.file && have.has(u.file))) missing.add(u.source);
  if (!missing.size) return [];
  const key = `${project} ${usage.key} ${query}`;
  if (!libCache.has(key)) {
    libCache.set(key, (async () => {
      const out = [];
      for (let offset = 0; ; offset += PAGE) {
        const r = await api.read(`/api/board/media?project=${encodeURIComponent(project)}&sources=library${query ? `&${query}` : ''}&limit=${PAGE}&offset=${offset}`).catch(() => null);
        out.push(...list(r?.assets).filter(obj));
        if (!r || offset + PAGE >= (num(r.matching) ?? num(r.total) ?? 0) || !list(r.assets).length) break;
      }
      return out;
    })());
  }
  const lib = await libCache.get(key);
  return lib.filter((x) => missing.has(x.id) && !have.has(x.id)).map((x) => ({ ...x, library: true }));
}
export function filmSplit(clips, usage) {
  const inIds = [];
  const outIds = [];
  for (const c of list(clips)) (usage?.byAsset.has(c.id) ? inIds : outIds).push(c.id);
  return { in: inIds.length, out: outIds.length, inIds, outIds };
}
export function filmPlays(ids, usage) {
  let t = 0;
  for (const id of list(ids)) t += joined(list(usage?.byAsset.get(id)).map((u) => rangeIn(u, id))).reduce((s, [a, b]) => s + b - a, 0);
  return t;
}

export function filmUse(scenes) {
  const by = new Map();
  for (const sc of list(scenes)) for (const r of list(sc?.ranges)) {
    for (const u of [...list(r?.files), r?.range].filter(Boolean)) {
      const x = rangeOf(u);
      if (x) by.set(x.asset, [...(by.get(x.asset) ?? []), [x.in, x.out]]);
    }
  }
  const out = new Map();
  for (const [asset, spans] of by) out.set(asset, joined(spans).reduce((t, [a, b]) => t + b - a, 0));
  return out;
}
export function joined(spans) {
  const out = [];
  for (const [a, b] of [...spans].sort((x, y) => x[0] - y[0])) {
    const last = out.at(-1);
    if (last && a <= last[1]) last[1] = Math.max(last[1], b); else out.push([a, b]);
  }
  return out;
}

let current = null;
let pending = null;
export function loadUsage(api, project, read) {
  const parts = partsOf(read);
  const key = `${project} ${parts.map((p) => `${p.id}:${p.length}:${p.version}`).join(' ')}`;
  if (current?.key === key) return Promise.resolve(current);
  if (pending?.key === key) return pending.promise;
  const promise = Promise.all(parts.map((p) => api.read(`/api/board/scene?project=${encodeURIComponent(project)}&scene=${encodeURIComponent(p.id)}`).catch(() => null)))
    .then((scenes) => {
      const u = { key, project, scenes, complete: scenes.every(obj), ...usageOf(parts, scenes) };
      if (pending?.key === key) { current = u; pending = null; }
      return u;
    });
  pending = { key, promise };
  return promise;
}
export const usageNow = () => current;
export const rangeIn = (u, id) => (id === u.file && u.file_in != null ? [u.file_in, u.file_out] : [u.in, u.out]);

export function usesInPart(part, version = null, usage = current) {
  return list(usage?.uses).filter((u) => (u.part === part || u.scene === part) && (version == null || u.version === version)).sort((a, b) => a.film_in - b.film_in);
}
