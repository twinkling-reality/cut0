// A page of a film, and a place on it, as an address: ?project=&view=&at= in a browser, #/at/<film>/<page>/<place>
// as the Mac app hands it to the page, and cut0://at/<film>/<page>/<place> as a chat gives it (src/links.mjs,
// mac/App.swift). It only says what to look at. What a page does not know it does not open.
import { idsIn } from './linked.js';

const FILM = /^[a-z0-9][a-z0-9._-]{0,63}$/;
const VIEW = /^[a-z][a-z-]{0,30}$/;
const SPOT = /^[\p{L}\p{N}][\p{L}\p{N} ._:&()+-]{0,79}$/u;
const good = (p) => (p && FILM.test(p.project ?? '') && (!p.view || VIEW.test(p.view)) && (!p.at || (p.view && SPOT.test(p.at))) ? { project: p.project, view: p.view || null, at: p.at || null } : null);

// What the app handed over, null for anything else.
export function placeIn(hash) {
  const m = /^#\/at\/([^/]+)(?:\/([^/]+)(?:\/([^/]+))?)?$/.exec(hash ?? '');
  try { return m && good({ project: decodeURIComponent(m[1]), view: m[2] && decodeURIComponent(m[2]), at: m[3] && decodeURIComponent(m[3]) }); } catch { return null; }
}
export function placeOf(search) {
  const q = new URLSearchParams(search);
  return good({ project: q.get('project'), view: q.get('shown') ? 'shown' : q.get('view'), at: q.get('shown') ?? q.get('version') ?? q.get('at') });
}
export const searchOf = ({ project, view, at }) => `?${new URLSearchParams({ project, ...(view ? { view, ...(at ? { at } : {}) } : {}) })}`;

// The place an address named, kept while he signs in: the one-time link that lets him in is another address. In this
// browser, an hour at most, and taken once (linked.js keeps what an address names the same way).
const KEPT = 'cut0.place';
const KEPT_MS = 3600000;
export function keepPlace(place) { try { if (place) localStorage.setItem(KEPT, JSON.stringify({ ...place, kept: Date.now() })); } catch { /* it opens on the film */ } }
export function takePlace() {
  try {
    const was = JSON.parse(localStorage.getItem(KEPT));
    localStorage.removeItem(KEPT);
    return was && Date.now() - was.kept < KEPT_MS && was.kept <= Date.now() ? good(was) : null;
  } catch { return null; }
}

// The same address in the Mac app. ids: of what an address that names things names (linked.js), where it does.
export function appLink({ search = location.search, hash = location.hash, ids = idsIn(hash) } = {}) {
  const file = ids?.[0]?.startsWith('file:') ? ids[0].slice(5) : null;
  if (file) return `cut0://x/${file}`;
  if (ids?.length) return `cut0://see/${ids.slice(0, 12).join('-')}`;
  const p = placeIn(hash) ?? placeOf(search);
  return p ? `cut0://at/${[p.project, p.view, p.at].filter(Boolean).map(encodeURIComponent).join('/')}` : 'cut0://open';
}
