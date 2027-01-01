// The moments of a film for an agent that asks: what was before, what turned it, what came after, each with its seconds, and
// how far the clips were looked at for it (moments-read.mjs). The answer first: how many there are and what is not known.
//
//   read("cut0://turns/<project>?kind=joke&q=boat&asset=<id>&limit=40")
//
// With ?by=agent it is what agents wrote who watched the clips (watched-told.mjs), which is never mixed with this.
import { answersOf } from './clip-questions/answers.mjs';
import { waitsTold } from './clip-questions/told.mjs';
import { ASSET_ID } from './records.mjs';
import { Refusal } from './refusal.mjs';
import { onlyTakes } from './addresses.mjs';
import { offered } from './keep-out.mjs';
import { scopeOf } from './scene-work.mjs';
import { KINDS, momentsIn } from './moments-read.mjs';
import { movingByClip } from './seen-moving.mjs';
import { createProjectContext } from './timeline-expand.mjs';
import { parseWatched, tellWatched, watchedBeside } from './watched-told.mjs';

const FEW = 40; const MOST = 400;
// Held against drawn clips alone (scripts/moments-eval): how right it is about filmed ones was not measured, and that is said.
export const BY = 'a model on this Mac wrote these from four pictures a second and the words heard: look before you rely on one, and least on one whose kind is null. Its seconds are the pictures\', or measured where at_by says so';

export function parseTurns(q) {
  onlyTakes(q, 'turns'); if (q.get('by') !== null) return parseWatched(q); if (q.get('score') !== null) throw new Refusal({ field: 'score', fix: 'only what agents wrote who watched the clips has a score: put by=agent with it.' }); const limit = q.get('limit') === null ? FEW : Number(q.get('limit')); const kind = q.get('kind') || null; const asset = q.get('asset') || null;
  if (!Number.isInteger(limit) || limit < 1 || limit > MOST) throw new Refusal({ field: 'limit', fix: `limit is how many moments to give, 1 to ${MOST}.` });
  if (kind && !KINDS.includes(kind)) throw new Refusal({ field: 'kind', fix: `kind is one of ${KINDS.join(', ')}.` });
  if (asset && !ASSET_ID.test(asset)) throw new Refusal({ field: 'asset', fix: 'asset is the id of a clip, like a0123456789abcdef.' });
  return { limit, kind, asset, q: (q.get('q') ?? '').trim().toLowerCase() || null };
}
const says = (m) => [m.before.what, m.turn.what, m.after.what, m.reaction, m.know_first, ...(m.who ?? [])].filter(Boolean).join(' ').toLowerCase();
const count = (n, what) => `${n.toLocaleString('en-US')} ${what}${n === 1 ? '' : 's'}`;

export function tellTurns(store, project, { by = null, limit = FEW, kind = null, asset = null, q = null, score = null } = {}, reader) {
  store.needProject(project); const scope = !reader.owner && typeof reader.lane === 'string' ? scopeOf(store, reader.lane) : null;
  if (scope && scope.project !== project) throw new Refusal({ field: 'project', fix: `your work is in project ${scope.project}: read turns inside that project.` }, 403);
  if (by === 'agent') return tellWatched(store, project, { limit, kind, asset, q, score }, reader); const beside = watchedBeside(store, project, reader);
  // The videos one may read, in the order they were taken, those of which that is not known at the end.
  const { mergedHoldOf } = createProjectContext(store, project, reader); const taken = new Map(store.db.prepare("SELECT asset, json_extract(value, '$.time') AS t FROM observations WHERE project = ? AND name = 'meta.taken' AND asset IS NOT NULL ORDER BY event").all(project).map((r) => [r.asset, r.t ?? '~']));
  const when = (id) => taken.get(id) ?? '~'; const mine = store.listAssets(project).filter((a) => a.type === 'video' && (!asset || a.id === asset) && mergedHoldOf(a.id) !== true).map((a) => a.id).sort((a, b) => (when(a) < when(b) ? -1 : when(a) > when(b) ? 1 : 0)); const at = new Map(mine.map((id, i) => [id, i]));
  if (asset && !mine.length) throw new Refusal({ field: 'asset', fix: `there is no video ${asset} in ${project} that you may read: cut0://footage/${project} has them.` }, 404);
  const { list: all, asks, line: shut } = offered(store, project, reader, momentsIn(store, project, reader, { asset }).filter((m) => at.has(m.asset)), { span: (m) => [m.before.from_s, m.after.to_s], asset }); const words = q ? q.split(/\s+/) : [];
  const fit = all.filter((m) => (!kind || m.kind === kind) && words.every((w) => says(m).includes(w))).sort((a, b) => at.get(a.asset) - at.get(b.asset) || a.turn.at_s - b.turn.at_s);
  const moving = movingByClip(store, project); const states = mine.map((id) => moving.get(id)?.state ?? null); const of = (s) => states.filter((x) => x === s).length; const [seen, partly, nothing] = [of('seen'), of('partly'), of('nothing_measured')]; const not = mine.length - seen - partly - nothing;
  const kept = fit.filter((m) => m.words_kept).length;
  // What the person answered about it stands over what a model takes one to have to know.
  const saidOf = (m) => { const l = answersOf(store, project, m.asset, reader).filter((a) => a.said && a.in_s < m.after.to_s && a.out_s > m.before.from_s).map(({ question, said, at }) => ({ question, said, at })); return l.length ? { person_says: l } : {}; };
  const line = [`${count(fit.length, 'moment')}${kind || q ? ` of ${count(all.length, 'moment')} fit` : ''} from ${count(mine.length, 'video')}: ${seen} seen in motion, ${partly} in part, ${not} not yet${nothing ? `, and in ${nothing} nothing was measured to look at` : ''}`,
    ...(not + partly ? ['a clip that was not seen in motion may have moments nobody knows of'] : []), ...(kept ? [`of ${kept} only the seconds are told: they were written with spoken words the person does not share`] : [])].join('; ');
  return {
    project, line: `${line}.`, ...(shut ? { never_used: shut } : {}), ...(beside ? { watched: beside } : {}), moments: fit.slice(0, limit).map(({ heard, words_kept, said, id, ...m }) => ({ ...m, ...asks(m), ...saidOf(m), ...(words_kept ? { words_kept } : {}), ...(said?.length ? { said_at: said, words: `cut0://speech/${project}?asset=${m.asset}` } : {}) })), ...(fit.length > limit ? { left_out: fit.length - limit } : {}),
    ...waitsTold(store, project, reader, asset), ...(fit.length ? { by: BY } : {}), ...(not + partly ? { look: `ingest {"project": "${project}", "layer": "moments"${asset ? `, "assets": ["${asset}"]` : ''}} has the model on this Mac look, when nothing else is to be done and about as long as the footage lasts; ${beside && !asset ? '"except": "watched" leaves out what an agent watched; ' : ''}"stop": true ends it, and what was seen stays` } : {}),
  };
}
