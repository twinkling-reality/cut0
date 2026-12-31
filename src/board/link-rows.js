// What a moment goes with elsewhere in the footage (src/links-page.mjs), as short rows on a clip: what it is to it, the other clip and
// why. A press goes there. Nothing stands there while it is read or where there is none.
import { h } from './view.js';
import { sheet } from './live.js';

const REST_MS = 250; const SURE = 0.5;
const BOTH = { joke: 'Same Joke', back: 'Comes Back', person: 'Same Person', place: 'Same Place', shape: 'Same Shape', movement: 'Same Movement' };
const CALLED = { next: { ...BOTH, cause: 'Leads To', answer: 'Answered', missing: 'All There' }, before: { ...BOTH, cause: 'Set Up', answer: 'Question', missing: 'Was Missing' } };
const upper = (t) => t.charAt(0).toUpperCase() + t.slice(1);

// `changed` draws the page again once they are there.
export function createLinkRows({ api, project, changed }) {
  const kept = new Map(); let timer = 0; let want = null; let ended = false; sheet('link-rows');
  const read = async (key, asset, t) => { const r = await api.read(`/api/board/links?${new URLSearchParams({ project, asset, ...(t === null ? {} : { t: String(t) }) })}`).catch(() => null); if (ended) return; kept.set(key, Array.isArray(r?.links) ? r.links : []); if (kept.get(key).length) changed(); };
  return {
    // Of a clip, or of a second of it: the last answer until a new one has come.
    of(asset, t = null) {
      const s = t === null ? null : Math.round(t * 10) / 10; const key = `${asset} ${s}`; if (kept.has(key)) return kept.get(key) ?? [];
      // Those the arrows go past are not asked about.
      if (want !== key) { want = key; clearTimeout(timer); timer = setTimeout(() => { if (want !== key) return; want = null; kept.set(key, null); read(key, asset, s); }, REST_MS); } return [];
    },
    forget() { kept.clear(); want = null; }, end() { ended = true; clearTimeout(timer); },
  };
}
// `nameOf` gives the other clip as this page names it, or null where it has none; `go` goes there.
export function linkRows(list, { nameOf, go }) {
  const rows = list.map((x) => [x, nameOf(x)]).filter(([, name]) => name); if (!rows.length) return null;
  return h('div', { class: 'link-rows', role: 'group', 'aria-label': 'Links' }, ...rows.map(([x, name]) => h('button', { class: 'link-row', type: 'button', 'data-link': x.asset, 'data-kind': x.kind, onmousedown: (ev) => ev.preventDefault(), onclick: () => go(x) },
    h('span', { class: 'link-to' }, h('b', { text: CALLED[x.way]?.[x.kind] ?? upper(x.kind) }), ` ${name}`), h('span', { class: 'link-why', text: [x.why, x.against && `${upper(x.against)}.`, x.sure < SURE && 'Not certain.'].filter(Boolean).join(' ') }))));
}
