// The clips of a film that a step looked at and failed on, so that no answer takes them for clips with nobody and nothing in
// them. How many and why, in few words, for find, the footage, the faces and the brief; words-read.mjs says the same of what is said.
// A clip that is held back is in no count, as it is in no answer. No file is named, and no answer of a tool is given.
import { isNeed, whyOf } from './ingest/why.mjs';
import { stoppedByMac } from './ingest/second-look.mjs';
import { betterFor } from './ingest/backfill.mjs';

// What of a clip each step gives: where it is there from before, a later failure takes nothing away.
const GIVES = { vision: 'vision.frames', faces: 'vision.faces', 'faces-reid': 'vision.faces_reid' };
export const SEEN = ['vision'];
export const WHO = ['faces', 'faces-reid'];
export const BY_PICTURE = ['visual-embed'];

const BUSY = 'this Mac had too much to do';
const OLDER = 'an older cut0 could not open the picture';
const WHY = {
  damaged: 'the file is damaged and has to be fetched again', gone: 'the file is not where it was', link: 'a link is where the file was',
  denied: 'macOS did not let cut0 open the file', closed: 'the permissions do not let cut0 read the file', kind: 'cut0 does not read this kind of file',
  disk: 'the disk was almost full', other: 'the step that looks at it failed',
};
const whySaid = (r) => (stoppedByMac(r) ? BUSY : r.better?.id === 'stills' ? OLDER : WHY[r.why] ?? (isNeed(r.why) ? 'a tool it needs is missing on this Mac' : r.why === 'other' ? WHY.other : 'it took more than a job may'));

// Of the steps kinds: Map(asset, { why, again }). again: cut0 tries it again by itself.
export function notLooked(store, project, kinds) {
  const out = new Map();
  const rows = store.db.prepare(`SELECT j.ref, j.kind, j.error, j.data FROM jobs j WHERE j.project = ? AND j.status = 'failed' AND j.kind IN (SELECT value FROM json_each(?)) AND j.ref IS NOT NULL
    AND NOT EXISTS (SELECT 1 FROM jobs k WHERE k.kind = j.kind AND k.ref = j.ref AND k.project = j.project AND k.id > j.id)`).all(project, JSON.stringify(kinds));
  if (!rows.length || (kinds === WHO && store.settingOf(project, 'vision.faces') !== true)) return out;
  const has = store.db.prepare('SELECT 1 FROM observations WHERE project = ? AND asset = ? AND name = ? LIMIT 1');
  const pictures = kinds.includes('visual-embed') ? store.db.prepare('SELECT 1 FROM visual_embeddings WHERE project = ? AND asset = ? LIMIT 1') : null;
  for (const r of rows) {
    if (out.has(r.ref) || store.heldOf(r.ref) === true) continue;
    if (GIVES[r.kind] ? has.get(project, r.ref, GIVES[r.kind]) : pictures?.get(project, r.ref)) continue;
    const data = JSON.parse(r.data || '{}');
    const x = { ...r, why: whyOf({ data }), better: betterFor({ ...r, better: data.better }) };
    out.set(r.ref, { why: whySaid(x), again: stoppedByMac(x) || !!x.better });
  }
  return out;
}

// What changes when a step fails or is tried again, for an answer that is kept.
export const failedMark = (store, project) => Object.values(store.db.prepare(`SELECT count(*) AS n, max(ended) AS last FROM jobs WHERE project = ? AND status = 'failed' AND kind IN (SELECT value FROM json_each(?))`).get(project, JSON.stringify([...SEEN, ...WHO, ...BY_PICTURE]))).join();

// what: said of the clips after "which does not say that". ids: only these clips. more: other clips were counted before.
export function notLookedLine(lost, { ids = null, what = 'nothing is in', more = false } = {}) {
  const list = [...lost].filter(([id]) => !ids || ids.has(id)).map(([, x]) => x);
  if (!list.length) return null;
  const n = list.length;
  const [be, them] = n === 1 ? ['clip', 'it'] : ['clips', 'them'];
  const by = new Map();
  for (const x of list) by.set(x.why, (by.get(x.why) ?? 0) + 1);
  const causes = [...by].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([w, k]) => (by.size > 1 ? `${w} (${k})` : w)).join('; ');
  const again = list.filter((x) => x.again).length;
  return `${n}${more ? ' more' : ''} ${be} could not be looked at, which does not say that ${what} ${them}: ${causes}.${again ? ` cut0 tries ${again === n ? them : `${again} of them`} again by itself.` : ''}`;
}
export const NOBODY = 'nobody is in';
// Of one clip: what of it is not known, and why, or null.
export function notLookedIn(store, project, asset) {
  const [seen, who] = [SEEN, WHO].map((kinds) => notLooked(store, project, kinds).get(asset)?.why);
  return seen || who ? { ...(seen ? { what_is_seen: seen } : {}), ...(who ? { who_is_in_it: who } : {}) } : null;
}
