// The seconds of one clip for somebody who asks: which few pieces one would take for a place of so many seconds, each with why
// (clip-seconds.mjs), what happens in it when (clip-events.mjs), and what somebody saw in it and at which second. The answer first and
// short; more of it by asking for more.
//
//   read("cut0://seconds/<project>/<clip>?long=3")      an agent, with its own rights
import { ASSET_ID } from './records.mjs';
import { Refusal } from './refusal.mjs';
import { onlyTakes } from './addresses.mjs';
import { OWNER_READER } from './footage/common.mjs';
import { playedIn } from './moments.mjs';
import { scopeOf } from './scene-work.mjs';
import { createProjectContext } from './timeline-expand.mjs';
import { seenByClip, seenTold } from './happenings.mjs';
import { saidBy } from './happenings/store.mjs';
import { candidates, namedIn, readClip } from './clip-seconds.mjs';
import { learnedIn, toldLearned } from './film-lessons.mjs';

const r2 = (x) => Math.round(x * 100) / 100;
// How far what the model on this Mac says of a stretch can be relied on: of 24 stretches of drawn clips held against their pictures it was
// wrong in 6. The seconds are measured and are not of it. A cloud model gives its own, read off the times of the stills it was shown.
const WORDS = 'who does what was said by a model on this Mac from three pictures: about one in four is wrong, so look before you rely on it; the seconds are measured';
const STILLS = (model) => `${model} was shown a few stills of the clip: what it says and its seconds are no closer than those, so look before you rely on them`;
export const LONG = 3; const PIECES = 3; const HAPPENS = 24; const MANY = 1000; const ONLY = 3;
const number = (q, name, { least, most, whole = false, fix }) => {
  const raw = q.get(name); if (raw === null || raw === '') return null;
  const n = Number(raw); if (!Number.isFinite(n) || n < least || n > most || (whole && !Number.isInteger(n))) throw new Refusal({ field: name, fix });
  return n;
};
export function parseSecondsQuery(q) {
  onlyTakes(q, 'seconds');
  return {
    long: number(q, 'long', { least: 0.2, most: 600, fix: 'long is how many seconds the place has, 0.2 to 600, as long=2.5.' }) ?? LONG,
    most: number(q, 'most', { least: 1, most: 12, whole: true, fix: 'most is how many pieces to give, 1 to 12.' }) ?? PIECES,
    limit: number(q, 'limit', { least: 1, most: MANY, whole: true, fix: `limit is how many of the things that happen to give, the surest of them, 1 to ${MANY}.` }),
    after: number(q, 'after', { least: 0, most: 1e6, fix: 'after is the second at which the same clip ends right before this place, where it does.' }),
    before: number(q, 'before', { least: 0, most: 1e6, fix: 'before is the second at which the same clip goes on right after this place, where it does.' }),
  };
}

// What moves for itself is told as one line for each time: when it begins, is strongest and is over.
export function happens(clip) {
  const out = [];
  for (const e of clip.events) {
    if (e.kind === 'movement begins' || e.kind === 'movement ends') continue;
    const range = e.kind === 'movement peaks' ? [e.from_s, e.to_s] : e.kind === 'before a laugh' ? [e.at_s, e.to_s] : null;
    const is = e.kind === 'movement peaks' ? namedIn(clip, e.from_s, e.to_s, (n) => n.moment) : null; const shows = is?.text ?? null;
    out.push({ at_s: e.at_s, ...(range ? { from_s: range[0], to_s: range[1] } : {}), what: shows ?? (e.kind === 'movement peaks' ? e.what.replace('the movement is at its strongest', 'something moves, strongest here') : e.what), sure: e.sure, by: [...e.by, ...(shows ? [`what it is: ${is.by === 'local' ? 'a model on this Mac' : saidBy(is)}`] : [])].join(', ') });
  }
  return out;
}
// What was seen in it, at the second or in the stretch it was written of, and by whom. How sure that is no number says.
const seenAt = (clip) => clip.named.filter((n) => !n.moment).map((n) => ({ at_s: r2(n.at_s ?? n.from_s), ...(n.at_s === undefined ? { from_s: r2(n.from_s), to_s: r2(n.to_s) } : {}), what: n.text, by: saidBy(n) }));

// What each of several pieces has that none of the others has, so that somebody can choose: what happens in it, and who and what is seen all through it.
const plain = (what) => what.replace(/[\d.]+/g, '').replace(/ from the (left|right)| to the (left|right)/g, '').trim();
const LOOKS = [['a face is near', (s) => (s.near ?? 0) > 0.35], ['nobody is found in it', (s, clip, own) => clip.tracks.fine && !(s.people > 0) && !(s.near > 0) && !own.some((e) => /somebody/.test(e.what))], ['the camera stands', (s) => (s.steady ?? 0) > 0.6], ['the camera is led', (s) => (s.turn ?? 0) > 0.3 || (s.cut_turn ?? 0) > 0.2]];
// Where nothing happens in a piece alone: in what of the measured it stands furthest above or below all the others.
const APART = 0.12; const MOST_OF = [['people', 'people are largest in it', 'people are smallest in it'], ['near', 'a face is nearest in it'], ['looks', 'it has the longest look at the camera'], ['steady', 'the camera is stillest in it', 'the camera moves most in it'], ['pretty', 'the picture is at its best in it'], ['talk', 'most is said in it', 'least is said in it']];
function mostIn(clip, pieces, i) {
  const talk = (p) => clip.lines.reduce((n, l) => n + Math.max(0, Math.min(p.to_s, l.to) - Math.max(p.from_s, l.from)), 0) / (p.to_s - p.from_s); const of = (p, k) => (k === 'talk' ? talk(p) : p.signs[k] ?? 0);
  let best = null; const put = (by, says) => { if (says && by > (best?.by ?? APART)) best = { by, says }; };
  for (const [k, high, low] of MOST_OF) { const own = of(pieces[i], k); const others = pieces.filter((_, j) => j !== i).map((p) => of(p, k)); put(own - Math.max(...others), high); put(Math.min(...others) - own, low); }
  return best ? [best.says] : [];
}
export function onlyIn(clip, pieces, all = happens(clip)) {
  const of = pieces.map((p) => { const own = all.filter((e) => e.at_s >= p.from_s && e.at_s <= p.to_s).sort((a, b) => b.sure - a.sure); return [...own.map((e) => ({ key: plain(e.what), says: `${e.what} at ${e.at_s} s` })), ...LOOKS.filter(([, is]) => is(p.signs, clip, own)).map(([what]) => ({ key: what, says: what }))]; });
  return of.map((list, i) => { const seen = new Set(of.flatMap((x, j) => (j === i ? [] : x.map((e) => e.key)))); const own = list.filter((e) => !seen.has(e.key) && seen.add(e.key)).slice(0, ONLY).map((e) => e.says); return own.length || pieces.length < 2 ? own : mostIn(clip, pieces, i); });
}

export function tellSeconds(store, project, id, { long = LONG, most = PIECES, limit = null, after = null, before = null } = {}, reader = OWNER_READER) {
  store.needProject(project);
  const scope = !reader.owner && typeof reader.lane === 'string' ? scopeOf(store, reader.lane) : null;
  if (scope && scope.project !== project) throw new Refusal({ field: 'project', fix: `your work is in project ${scope.project}: read seconds inside that project.` }, 403);
  if (!ASSET_ID.test(String(id))) throw new Refusal({ field: 'clip', fix: 'clip is the id of a clip, like a0123456789abcdef: cut0://footage/<project> has them.' });
  const asset = store.db.prepare('SELECT 1 FROM asset_paths WHERE project = ? AND asset = ? LIMIT 1').get(project, id) ? store.getAsset(id) : null;
  if (!asset) throw new Refusal({ field: 'clip', fix: `there is no clip ${id} in ${project}: cut0://footage/${project} has them.` }, 404);
  const hold = createProjectContext(store, project, reader).mergedHoldOf(id);
  if (hold === true) throw new Refusal({ field: 'clip', fix: `${id} is held back by the owner: nothing of it is told.` }, 403);
  if (asset.type !== 'video') throw new Refusal({ field: 'clip', fix: `${id} is ${asset.type === 'image' ? 'a photo' : 'sound alone'}: only a video has seconds to choose from.` });
  const written = seenByClip(store, project, reader).get(id) ?? null; const clip = readClip(store, project, id, { reader, hold, written });
  // What is seen in it goes first where it is not told at a second further on. A word of the model on this Mac stands with the movement it was asked about.
  const at = clip ? seenAt(clip) : []; const bare = (t) => t.replace(/[.\s]+$/, ''); const { seen, looked_at, person_says } = seenTold(store, project, reader)(id);
  const who = { ...(person_says ? { person_says } : {}), ...(seen && written.by !== 'local' && !seen.what.split('; ').every((t) => at.some((x) => bare(x.what) === bare(t))) ? { seen } : {}), ...(looked_at === false ? { looked_at } : {}) };
  const ask = `ingest {"project": "${project}", "layer": "follow", "assets": ["${id}"]}`;
  if (!clip) return { project, clip: id, lasts_s: r2(Number(asset.duration) || 0), ...who, take: [], happens: [], line: `Nothing was measured of this clip yet: ${who.seen ? 'which seconds of it to take' : 'what happens in it'} is not known${who.seen ? '' : ', which is not that nothing does'}.`, next: `cut0://coverage/${project}` };
  const film = playedIn(store, project, null, reader); const use = film.uses.get(id); const used = use?.ranges ?? [];
  const how = [...new Map((use?.uses ?? []).filter((u) => u.how).map((u) => [`${u.in_s} ${u.out_s} ${u.how}`, `${r2(u.in_s)} to ${r2(u.out_s)} s ${u.how}`])).values()]; const maybe = film.open.flatMap((p) => p.maybe.filter((m) => m.asset === id).map((m) => `${r2(m.in_s)} to ${r2(m.out_s)} s may be in the film inside a made ${p.kind}: it looks or sounds alike, and is not sure`));
  const learnt = learnedIn(store, project, reader, { without: id }); const learned = toldLearned(learnt);
  const pieces = candidates(clip, long, { used, most, learnt, ...(after === null ? {} : { goes_on: after }), ...(before === null ? {} : { leads_to: before }) });
  const measured = happens(clip); const all = [...measured, ...at].sort((a, b) => a.at_s - b.at_s); const give = limit ?? HAPPENS; const shown = all.length > give ? [...all].sort((a, b) => (b.sure ?? 1) - (a.sure ?? 1)).slice(0, give).sort((a, b) => a.at_s - b.at_s) : all;
  const only = pieces.length > 1 ? onlyIn(clip, pieces, measured) : []; const stills = clip.named.find((n) => n.by === 'cloud');
  const fine = clip.tracks.fine; const first = pieces[0]; const nameless = !clip.named.length && clip.events.some((e) => e.kind === 'movement peaks');
  return {
    project, clip: id, lasts_s: r2(clip.dur), long_s: long, ...who,
    line: first ? `${first.from_s} to ${first.to_s} s: ${[first.shows, ...first.why].filter(Boolean).join('; ')}.${pieces.length > 1 ? ` Which of these ${pieces.length} somebody would take is not told by what is measured: look at each before you choose.` : ''}` : 'No piece of that length is free of a cut inside the clip or of seconds that are held back.',
    take: pieces.map((p, i) => ({ from_s: p.from_s, to_s: p.to_s, ...(p.shows ? { shows: p.shows } : {}), why: p.why.join('; '), ...(only[i]?.length ? { only_here: only[i].join('; ') } : {}), ...(p.but ? { but: p.but.join('; ') } : {}), ...(p.at_s === undefined ? {} : { strongest_s: p.at_s }), sure: p.sure, by: [...p.by, ...(p.said_by ? [`what it shows: ${p.said_by}`] : [])].join(', ') })),
    ...(learned ? { learned } : {}),
    ...(used.length ? { in_the_film: used.map(([a, b]) => [r2(a), r2(b)]) } : {}), ...(how.length ? { in_the_film_by: how } : {}), ...(maybe.length ? { may_be_in_the_film: maybe } : {}),
    ...(clip.closed.length ? { held_back: clip.closed.map(([a, b]) => [r2(a), r2(b)]) } : {}),
    happens: shown, ...(shown.length < all.length ? { happens_left_out: all.length - shown.length, ...(shown.length < MANY ? { [all.length > MANY ? 'more' : 'all']: `cut0://seconds/${project}/${id}?limit=${Math.min(MANY, all.length)}` } : {}) } : {}),
    right_to: fine ? 'about 0.2 s' : 'about half a second, movement less: once a second was looked at', ...(fine ? {} : { closer: ask }),
    ...(clip.named.some((n) => n.by === 'local') || stills ? { words: [clip.named.some((n) => n.by === 'local') ? WORDS : null, stills ? STILLS(stills.model ?? 'a cloud model') : null].filter(Boolean).join('. ') } : {}),
    ...(nameless ? { what_moves: `not named yet: ingest {"project": "${project}", "layer": "vlm", "pass": "moment", "assets": ["${id}"]} has a model on this Mac say it` } : {}),
  };
}
