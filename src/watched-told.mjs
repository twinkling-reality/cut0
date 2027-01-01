// The moments agents wrote who watched the clips, for whoever asks: the best first, each with all that was written of it, and before them how
// much was watched and how. They stand apart from what the model on this Mac saw (moments-told.mjs), and no person confirmed them.
//
//   read("cut0://turns/<project>?by=agent&kind=funny&score=4&q=door&asset=<clip>&limit=20")
import { copyIndexOf } from './copies.mjs';
import { onlyTakes } from './addresses.mjs';
import { offered } from './keep-out.mjs';
import { ASSET_ID } from './records.mjs';
import { Refusal } from './refusal.mjs';
import { howSaid, momentsWatched, watchedByClip } from './watched.mjs';

// One is about 250 tokens long.
const FEW = 20; const MOST = 400; const KIND = 80;
const num = (n) => n.toLocaleString('en-US'); const count = (n, one) => `${num(n)} ${one}${n === 1 ? '' : 's'}`;

export function parseWatched(q) {
  onlyTakes(q, 'turns'); if (q.get('by') !== 'agent') throw new Refusal({ field: 'by', fix: 'by is agent: the moments agents wrote who watched the clips. Without it you get those the model on this Mac saw.' });
  const limit = q.get('limit') === null ? FEW : Number(q.get('limit')); const score = q.get('score') === null ? null : Number(q.get('score')); const kind = (q.get('kind') ?? '').trim().toLowerCase() || null; const asset = q.get('asset') || null;
  if (!Number.isInteger(limit) || limit < 1 || limit > MOST) throw new Refusal({ field: 'limit', fix: `limit is how many moments to give, 1 to ${MOST}. Each is about 250 tokens.` });
  if (score !== null && !Number.isFinite(score)) throw new Refusal({ field: 'score', fix: 'score is the least score a moment has to have, like 4.' });
  if (kind && kind.length > KIND) throw new Refusal({ field: 'kind', fix: 'kind is one word of those who watched, like funny: the answer without it counts them.' });
  if (asset && !ASSET_ID.test(asset)) throw new Refusal({ field: 'asset', fix: 'asset is the id of a clip, like a0123456789abcdef.' });
  return { by: 'agent', limit, score, kind, asset, q: (q.get('q') ?? '').trim().toLowerCase() || null };
}

// What everybody is told who reads what the model saw: that there is more, and where.
export function watchedBeside(store, project, reader) {
  const all = momentsWatched(store, project, reader); return all.length ? `Agents wrote down ${count(all.length, 'moment')} more, in ${count(new Set(all.map((m) => m.asset)).size, 'clip')}: cut0://turns/${project}?by=agent` : null;
}

const tally = (list, of) => [...Map.groupBy(list.filter((m) => of(m) !== undefined), of)].map(([k, l]) => [k, l.length]);
export function tellWatched(store, project, { limit = FEW, score = null, kind = null, asset = null, q = null } = {}, reader) {
  store.needProject(project); const { canonicalOf } = copyIndexOf(store, project); const one = (id) => canonicalOf.get(id) ?? id;
  const clips = new Set(store.listAssets(project).filter((a) => a.type === 'video' && store.heldOf(a.id) !== true && (reader.owner || reader.shown({ asset: a.id }) !== false)).map((a) => one(a.id))); const taken = new Map(store.db.prepare("SELECT asset, json_extract(value, '$.time') AS t FROM observations WHERE project = ? AND name = 'meta.taken' AND asset IS NOT NULL ORDER BY event").all(project).map((r) => [one(r.asset), r.t ?? '~']));
  if (asset && !clips.has(one(asset))) throw new Refusal({ field: 'asset', fix: `there is no video ${asset} in ${project} that you may read: cut0://footage/${project} has them.` }, 404);
  const here = (id) => !asset || one(id) === one(asset); const watched = new Map([...watchedByClip(store, project, reader)].map(([id, w]) => [one(id), w])); const { list: all, asks, line: shut } = offered(store, project, reader, momentsWatched(store, project, reader).filter((m) => here(m.asset)), { span: (m) => [m.from_s, m.to_s], asset }); const words = q ? q.split(/\s+/).map((w) => new RegExp(`(?<![\\p{L}\\p{N}])${w.replace(/[$()*+./?[\\\]^{|}]/g, '\\$&')}`, 'u')) : [];
  const says = (m) => [m.what, m.who, m.place, m.kind].filter(Boolean).join(' ').toLowerCase(); const when = (m) => taken.get(one(m.asset)) ?? '~';
  const fit = all.filter((m) => (!kind || m.kind?.toLowerCase() === kind) && (score === null || (m.score ?? -Infinity) >= score) && words.every((w) => w.test(says(m)))).sort((a, b) => (b.score ?? -1) - (a.score ?? -1) || (when(a) < when(b) ? -1 : when(a) > when(b) ? 1 : 0) || a.asset.localeCompare(b.asset) || a.from_s - b.from_s);
  const seen = [...watched].filter(([id]) => clips.has(id) && here(id)); const nothing = seen.filter(([, w]) => w.moments === 0); const how = howSaid(seen.map(([, w]) => w)); const narrow = kind || q || score !== null;
  const kinds = tally(all, (m) => m.kind).sort((a, b) => b[1] - a[1]); const scores = tally(all, (m) => m.score).sort((a, b) => b[0] - a[0]); const named = (l, of) => l.map(([k, n]) => of(k, num(n))).join(', ');
  const line = asset ? [seen.length ? `An agent watched this clip${how ? ` (${how})` : ''} and wrote down ${all.length ? count(all.length, 'moment') : 'no moment'}${narrow ? `, of which ${num(fit.length)} fit${fit.length === 1 ? 's' : ''}` : ''}${nothing.length && seen[0][1].what ? `. What it is: ${seen[0][1].what.replace(/\.$/, '')}` : ''}.` : all.length ? `An agent wrote down ${count(all.length, 'moment')} of this clip.` : 'No agent is said to have watched this clip.']
    : [!all.length && !seen.length ? `No agent is said to have watched a clip of ${project}. cut0 kit watched takes in what one wrote who did.` : `${narrow ? `${num(fit.length)} of ` : ''}${count(all.length, 'moment')}, as agents wrote them.${seen.length ? ` ${num(seen.length)} of ${count(clips.size, 'video')} ${seen.length === 1 ? 'counts' : 'count'} as watched by an agent${how ? ` (${how})` : ''}${nothing.length ? `, and in ${num(nothing.length)} of these nothing happens` : ''}.` : ''}`];
  const sure = all.filter((m) => m.person_confirmed).length; if (all.length) line.push(sure ? `The person confirmed ${num(sure)} of them (person_confirmed), and no other.` : 'No person confirmed them.', 'What nobody wrote of one is left out.'); if (!asset && all.length) line.push(...(kinds.length ? [`By kind: ${named(kinds, (k, n) => `${k} ${n}`)}.`] : []), ...(scores.length ? [`By score: ${named(scores, (k, n) => `${n} with ${k}`)}.`] : []));
  return {
    project, line: line.join(' '), ...(shut ? { never_used: shut } : {}), moments: fit.slice(0, limit).map(({ id, first, last, ...m }) => ({ ...m, ...asks(m), ...(first ? { first_second: first } : {}), ...(last ? { last_second: last } : {}), fact: id })),
    ...(fit.length > limit ? { left_out: fit.length - limit, more: [limit < MOST ? `limit=${Math.min(MOST, fit.length)} gives ${fit.length > MOST ? 'the best of them' : 'all'}, each about 250 tokens` : null, narrow ? null : 'kind=, score= (the least), q= and asset= narrow it'].filter(Boolean).join('; ') || 'kind=, score=, q= and asset= together narrow it' } : {}),
  };
}
