// The links of one clip as the person's page shows them, few and short (src/board/link-rows.js).
//
//   GET /api/board/links?project=<id>&asset=<clip>[&t=<second>]
//
// Asking is what has the clips compared, when nothing else is to be done (ingest/handlers/links.mjs).
import { OWNER_READER } from './footage/common.mjs';
import { checkProjectId } from './refusal.mjs';
import { parseLinks, tellLinks } from './story-links.mjs';

const MOST = 3;
export function createLinkViews({ store, ingest }) {
  return {
    route(p, q) { return p === '/api/board/links' ? links(q) : undefined; },
  };
  async function links(q) {
    const project = checkProjectId(q.get('project'), 'project'); const asked = new URLSearchParams([...q].filter(([k]) => k === 'asset' || k === 't')); const { asset, next = [], before = [] } = await tellLinks(store, project, { ...parseLinks(asked), limit: MOST }, OWNER_READER); ingest.compareLinks?.(project);
    const row = (way) => ({ kind, asset: to, in_s, out_s, why, sure, against }) => ({ way, kind, asset: to, in_s, out_s, why, sure, ...(against ? { against: against[0] } : {}) });
    // What goes both ways stands once.
    const links = [...next.map(row('next')), ...before.map(row('before'))].filter((x, i, all) => all.findIndex((y) => y.asset === x.asset && y.kind === x.kind) === i).sort((a, b) => b.sure - a.sure).slice(0, MOST);
    return { project, asset: asset ?? null, links };
  }
}
