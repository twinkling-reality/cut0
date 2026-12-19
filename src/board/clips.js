// The clips a view shows, asked of the media read by their ids and only for what the view shows of
// them (src/owner-views.mjs, board-slim.mjs): a view never waits for everything found in all the
// footage there is.
import { calledOf } from './clip-name.js';

const IDS_MOST = 120;

// What is known of each clip named, by its id; one cut0 does not list is not in it. Throws as the read does.
// `more`: other words of the read, such as kind=video for clips alone.
export async function clipsById(api, project, ids, fields, more = {}) {
  const want = [...new Set(ids)].filter((x) => typeof x === 'string' && x);
  const asks = [];
  for (let i = 0; i < want.length; i += IDS_MOST) asks.push(api.read(`/api/board/media?${new URLSearchParams({ project, ...more, ids: want.slice(i, i + IDS_MOST).join(','), fields: `id,${fields}` })}`));
  return new Map((await Promise.all(asks)).flatMap((r) => (Array.isArray(r?.assets) ? r.assets : [])).map((c) => [c.id, c]));
}

// What a view says a clip is called, by the clip's id (clip-name.js); null when only the camera named it.
// `want(ids)` asks those not asked yet and calls `changed` when they have come; `known(id)` says
// whether it has come. One that cannot be read is not asked again, and says nothing.
export function clipLabels({ api, project, changed }) {
  const asked = new Set();
  const labels = new Map();
  return {
    want(ids) {
      const now = [...new Set(ids)].filter((x) => typeof x === 'string' && x && !asked.has(x));
      if (!now.length) return;
      for (const id of now) asked.add(id);
      clipsById(api, project, now, 'label,label_source', { kind: 'video' }).then((found) => {
        // Undefined for a clip the project does not list.
        for (const id of now) labels.set(id, found.has(id) ? calledOf(found.get(id)) : undefined);
        changed();
      }, () => {});
    },
    known: (id) => labels.has(id),
    listed: (id) => labels.get(id) !== undefined,
    get: (id) => labels.get(id) ?? null,
  };
}
