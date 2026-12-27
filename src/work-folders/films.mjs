// The whole films a followed folder holds: a folder with one edit list to a part is one version of the whole
// film (edit-names.mjs), and each of its lists stands for a version of its part. A part that did not change
// from one film to the next is one version that stands in both, so a film is kept as what it is made of:
//
//   work_folder.film { id, folder, dir, name, working, made, sent, rejected, parts: [[part, version id]], in_order }
//
// an observation of class N, written when what a film is made of changes. made: when its lists were first
// saved, the last of them, so that touching an old film does not make it the newest; of the film being worked
// on, when it was last saved. in_order: its folder says in which order the parts play, and they are listed so.
//
// What is worked out at each read: a film that is all in another one is that one, saved twice; the newest; and
// which version of each part the film has now, where the person picked none. Where films of a project have a
// version in their name, a folder that has none ("next", "test") is a try, unless it was sent.
import crypto from 'node:crypto';
import { saysVersion } from './edit-names.mjs';
import { nameKey } from './version-file.mjs';

export const FILM_STATE = 'work_folder.film';
export const filmId = (root, dir, name) => `wff${crypto.createHash('sha256').update(`${root}\0${dir}\0${name}`).digest('hex').slice(0, 12)}`;
const parse = (s) => { try { return JSON.parse(s); } catch { return null; } };

export function createFilms({ db }) {
  const q = {
    // Film by film, as that is how a measurement is found by its name.
    since: db.prepare('SELECT event, project, value FROM main.observations WHERE project IN (SELECT id FROM main.projects) AND name = ? AND event > ? ORDER BY event'),
    hash: db.prepare('SELECT hash FROM events WHERE id = ?'),
  };
  // By its id: the newest record of each film.
  const kept = new Map();
  let last = { event: 0, hash: null };
  function sync() {
    if (last.event && q.hash.get(last.event)?.hash !== last.hash) { kept.clear(); last = { event: 0, hash: null }; }
    for (const r of q.since.all(FILM_STATE, last.event)) {
      const v = parse(r.value);
      if (v?.id && Array.isArray(v.parts)) kept.set(v.id, { ...v, project: r.project, event: r.event });
      last = { event: r.event, hash: q.hash.get(r.event)?.hash ?? null };
    }
  }

  // The films of a project, the one made last first, each one once: { id, name, also, made, working, sent,
  // rejected, tried, parts: Map(part's key -> version id) }. savedAt(film): when the film being worked on was last saved.
  function list(project, savedAt = () => null) {
    const all = [...kept.values()].filter((f) => f.project === project && f.parts.length > 1);
    const named = all.some((f) => !f.working && saysVersion(f.name));
    const of = all.map((f) => ({ ...f, made: f.working ? savedAt(f) ?? f.made : f.made, also: [], tried: named && !f.working && !saysVersion(f.name) && !f.sent, parts: new Map(f.parts) }))
      .sort((a, b) => Number(a.working) - Number(b.working) || Number(a.tried) - Number(b.tried) || a.made - b.made || a.event - b.event);
    const out = [];
    for (const f of of) {
      const same = out.findLast((g) => [...f.parts].every(([k, v]) => g.parts.get(k) === v));
      if (!same) { out.push(f); continue; }
      if (f.working) same.working = true; else if (nameKey(f.name) !== nameKey(same.name)) same.also.push(f.name);
      // The folder's own name of a film comes before that of a copy ("for the editor").
      if (f.named && !same.named && !f.tried) [same.name, same.named, same.also] = [f.name, true, [...same.also.filter((n) => n !== f.name), same.name]];
      same.sent ||= f.sent;
      same.rejected ||= f.rejected;
    }
    return out.sort((a, b) => b.made - a.made || b.event - a.event);
  }

  return { sync, get: (id) => kept.get(id) ?? null, list };
}

// Which version of each part the film has now, by what was made last: Map(part -> { id, film }), film null for
// one that stands in none. films: as list gives them. alone: versions that stand in no film, [{ part, id,
// made }]. A film counts as a whole one when it has half the parts of the largest; one with fewer, and a
// version saved after the newest whole film, say what their own parts are and no more.
export function filmNow(films, alone = []) {
  const kept = films.filter((f) => !f.rejected);
  const most = Math.max(0, ...kept.map((f) => f.parts.size));
  const whole = kept.find((f) => f.parts.size * 2 >= most) ?? null;
  const since = whole?.made ?? -Infinity;
  const at = new Map();
  const now = new Map();
  const put = (part, id, made, film) => { if (!at.has(part) || made > at.get(part)) { at.set(part, made); now.set(part, { id, film }); } };
  for (const f of whole ? [whole, ...kept.filter((x) => x !== whole && x.made > since)] : []) for (const [part, id] of f.parts) put(part, id, f.made, f);
  for (const x of alone) if (x.made > since) put(x.part, x.id, x.made, null);
  return now;
}
