// What a person said and did that an order of their film has to know of, by the happening each is about: the shots they keep, what they
// turned down, what they put in and took out of the stories so far, their rules and wishes for the film as a whole, and how they had
// other films told. An agent reads it before it thinks of an order, and an offer that goes against one of these says so (stories.mjs
// `against`). Only what they said: nothing here is a guess at their taste.
import { copyIndexOf } from './copies.mjs';
import { placeOfNote } from './film-notes.mjs';
import { keptShots, momentsTurnedDown } from './kept-in-film.mjs';
import { leaningsOf } from './leaning.mjs';
import { placementOf } from './levels.mjs';
import { parseMoment } from './note-origin.mjs';
import { byPerson, chosenOf, happenings, standsAs, storyRows } from './stories-rows.mjs';

const parse = (s) => { try { return JSON.parse(s); } catch { return null; } };
const MOST = { rules: 12, wishes: 8, elsewhere: 3, elsewhereSame: 5, references: 6, setups: 8 };
const OF_HOW = /\b(?:longer|shorter|louder|quieter|slower|faster|too (?:long|short|quick(?:ly)?|fast|slow(?:ly)?|loud|quiet|dark|bright|late|early|soon|much|little))\b/i;
const asks = (t) => /\?\s*$/.test(t);
const median = (nums) => { if (!nums.length) return null; const s = [...nums].sort((a, b) => a - b); const m = Math.floor(s.length / 2); return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };

function brandOf(store, project, reader) {
  if (typeof store.levelsOf !== 'function') return null;
  let lv;
  try { lv = store.levelsOf(project); } catch { return null; }
  if (!lv) return null;
  const maySee = (r) => reader.owner || reader.seen(r.project ?? project, r.class ?? 'D');
  const arcs = (lv.arcs ?? []).filter(maySee);
  const series = (lv.series ?? []).filter(maySee);
  const openSetups = (lv.open_setups ?? []).filter(maySee).slice(0, MOST.setups);
  const refs = [
    ...(lv.references?.identity ?? []),
    ...(lv.references?.work ?? []),
    ...(lv.references?.person ?? []),
  ].filter(maySee).slice(0, MOST.references);
  const facts = lv.outlet?.facts ?? [];
  const hasAny = !!(lv.identity || lv.outlet || arcs.length || series.length || openSetups.length || refs.length);
  if (!hasAny) return null;
  return {
    identity: lv.identity ? { id: lv.identity.id, title: lv.identity.title, ...(lv.identity.about ? { about: lv.identity.about } : {}) } : null,
    outlet: lv.outlet ? { id: lv.outlet.id, title: lv.outlet.title, platform: lv.outlet.platform, facts: facts.map((f) => ({ id: f.id, text: f.text, ...(f.measure ? { measure: f.measure, condition: f.condition } : {}) })) } : null,
    arcs: arcs.map((a) => ({ id: a.id, destination: a.destination, ...(a.routes?.length ? { routes: a.routes } : {}) })),
    series: series.map((s) => ({ id: s.id, title: s.title, ...(s.about ? { about: s.about } : {}) })),
    open_setups: openSetups.map((s) => ({ id: s.id, ...(s.project ? { project: s.project } : {}), promise: s.promise, ...(s.arc ? { arc: s.arc } : {}) })),
    references: refs.map((r) => ({ id: r.id, level: r.level, reason: r.reason, ...(r.url ? { url: r.url } : r.uses ? { uses: r.uses } : {}) })),
  };
}

function patternsOf(sameIdentity) {
  if (sameIdentity.length < 2) return null;
  const counts = sameIdentity.map((e) => standsAs(e.story).moments.length).filter((n) => n > 0);
  const techCounts = new Map();
  const againstReasons = new Map();
  for (const e of sameIdentity) {
    const s = standsAs(e.story);
    const seenTech = new Set();
    for (const m of s.moments) {
      const tech = typeof m.technique === 'string' ? m.technique : m.technique?.id;
      if (tech && !seenTech.has(tech)) { seenTech.add(tech); techCounts.set(tech, (techCounts.get(tech) ?? 0) + 1); }
    }
    const seenWhy = new Set();
    for (const a of s.against ?? []) {
      const w = String(a?.why ?? '').trim();
      const k = w.toLowerCase();
      if (w && !seenWhy.has(k)) { seenWhy.add(k); againstReasons.set(k, { why: w, n: (againstReasons.get(k)?.n ?? 0) + 1 }); }
    }
  }
  const techniques = [...techCounts.entries()].filter(([, n]) => n >= 2).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 6).map(([id, n]) => ({ id, films: n }));
  const against = [...againstReasons.values()].filter((x) => x.n >= 2).sort((a, b) => b.n - a.n).slice(0, 4);
  return { films: sameIdentity.length, median_moments: median(counts), techniques, against };
}

// Which happening the seconds of a clip are in.
export function homesOf(store, project, all) {
  const { canonicalOf } = copyIndexOf(store, project);
  const of = new Map(all.flatMap((h) => (h.clips ?? []).map((c) => [c.asset, h])));
  return (asset) => (asset ? of.get(asset) ?? of.get(canonicalOf.get(asset)) ?? null : null);
}

// The happening that what they said was said of, by the clip it names or the moment of a cut it was said at: { happening, clip }, or null.
const placesIn = (store, project, { shown, home }) => (origin) => {
  const m = parseMoment(origin); const own = m && { asset: m.clip, in_s: m.in_s, out_s: m.out_s };
  const clip = /^clip:/.test(origin ?? '') ? { asset: origin.slice(5) } : own ? (shown(own) ? own : null) : origin ? placeOfNote(store, project, origin, { shown })?.clip ?? null : null;
  const h = clip && home(clip.asset);
  return h ? { happening: h.id, clip: { asset: clip.asset, in_s: clip.in_s ?? null, out_s: clip.out_s ?? null } } : null;
};

// Shots they keep, and what they turned down: [{ happening, ref, words, clip: { asset, in_s, out_s } }], and for a happening they
// took out of a story [{ happening, ref: the story, words: null, out: true }].
export function keptAndTurnedDown(store, project, { reader, all = happenings(store, project, reader) }) {
  const home = homesOf(store, project, all);
  const shown = (c) => !!reader.owner || !reader.shown || reader.shown(c);
  const placed = (k) => {
    const clip = { asset: k.asset, in_s: k.in_s, out_s: k.out_s };
    const h = shown(clip) ? home(k.asset) : null;
    return h ? [{ happening: h.id, ref: k.id, words: k.private && !reader.owner && !reader.seen(project, 'P') ? null : k.text || null, clip, ...(k.as_is ? { liked: true } : {}) }] : [];
  };
  // Pressed Keep on, and said in the chat to keep, or to be good as it is; and the single moments they said no to, whatever the words.
  const kept = keptShots(store, project).flatMap(placed); const down = momentsTurnedDown(store, project).flatMap(placed);
  const placeOf = placesIn(store, project, { shown, home });
  for (const r of store.db.prepare("SELECT id, class, data FROM precedents WHERE project = ? AND author IN ('owner', 'relayed') AND kind = 'rejection' AND scope = 'item' AND status IN ('standing', 'open') AND superseded_by IS NULL ORDER BY event").all(project)) {
    if (!reader.owner && !reader.seen(project, r.class)) continue;
    const d = parse(r.data) ?? {};
    if (parseMoment(d.origin)) continue; // told above, where it still holds
    // Too long, too loud, too dark: that is said of how it was cut, and what happened there is still wanted. "Leave that one out" is
    // not, also where they say why: "leave that one out, it is too dark".
    const asked = leaningsOf(d.text ?? ''); const out = asked.some((x) => x.axis === 'in' && x.dir < 0);
    if (!out && (OF_HOW.test(d.text ?? '') || asked.some((x) => x.axis !== 'in' || x.dir > 0))) continue;
    const at = placeOf(d.origin);
    if (at) down.push({ ...at, ref: r.id, words: typeof d.text === 'string' ? d.text : null });
  }
  // Taken out of a story, and in no story of theirs since.
  const rows = storyRows(store, project, reader).filter(byPerson);
  const standing = new Set(rows.flatMap((r) => standsAs(r).moments.map((m) => m.happening)));
  for (const r of rows) {
    for (const s of r.steps) if ((s.do === 'out' || s.do === 'swap') && !standing.has(s.happening) && !down.some((x) => x.happening === s.happening) && all.some((h) => h.id === s.happening)) down.push({ happening: s.happening, ref: r.id, words: null, out: true });
  }
  return { kept, down };
}

// What an order goes against: [{ happening, ref, words, left_out | in_it }]. moments: [{ happening, plays: the seconds of it, or null }].
export function goesAgainst(moments, { kept, down }) {
  const inIt = new Map(moments.map((m) => [m.happening, m]));
  // Turned down as seconds of a clip, a happening can still be told with others of its clips.
  const plays = ({ out, clip }, m) => out || !m.plays || (m.plays.asset === clip.asset && (clip.in_s === null || Math.min(m.plays.out_s, clip.out_s) - Math.max(m.plays.in_s, clip.in_s) > 0.2));
  const once = new Set();
  const first = (x) => { const k = `${x.happening} ${x.left_out ? 1 : 0}`; if (once.has(k)) return false; once.add(k); return true; };
  return [
    ...kept.filter((k) => !inIt.has(k.happening)).map((k) => ({ ...k, left_out: true })),
    ...down.filter((d) => inIt.has(d.happening) && plays(d, inIt.get(d.happening))).map((d) => ({ ...d, in_it: true })),
  ].filter(first);
}

// All of it, as an agent is told before it thinks of an order. rules: the standing rules that reach this film, as its reader has them.
export function theirs(store, project, { reader, rules = [], all = happenings(store, project, reader) }) {
  const { kept, down } = keptAndTurnedDown(store, project, { reader, all });
  const inPlace = new Set([...kept, ...down].map((x) => x.ref));
  const once = (list) => { const had = new Set(); return list.filter((r) => { const k = words(r).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim(); return !had.has(k) && had.add(k); }); };
  const shown = (c) => !!reader.owner || !reader.shown || reader.shown(c);
  const placeOf = placesIn(store, project, { shown, home: homesOf(store, project, all) });
  const originOf = store.db.prepare('SELECT data FROM precedents WHERE id = ? AND project = ?');
  const at = (r) => { const o = parse(originOf.get(r.id, project)?.data)?.origin; return o ? placeOf(o)?.happening ?? null : null; };
  const words = (r) => r.words?.text ?? r.text ?? null;
  const whole = rules.filter((r) => words(r) && !inPlace.has(r.id));
  const isRule = (r) => r.kind === 'rule' || r.kind === 'correction' || (r.kind === 'rejection' && r.scope !== 'item');
  const wishes = once(whole.filter((r) => r.kind === 'note' && !asks(words(r)))).slice(0, MOST.wishes);
  const brand = brandOf(store, project, reader);
  const myIdentity = brand?.identity?.id ?? (store.db ? placementOf(store.db, project)?.identity ?? null : null);
  // How other films of theirs were told, where this reader may know of them: same identity first, then others.
  const otherRows = store.db.prepare("SELECT project, max(event) AS e FROM story_ways WHERE project <> ? AND status = 'standing' GROUP BY project ORDER BY e DESC").all(project).flatMap(({ project: other, e }) => {
    if (!reader.owner && !reader.seen(other, 'D')) return [];
    const rows = storyRows(store, other, reader);
    const choice = chosenOf(store, other, reader, rows)?.story;
    const chosen = rows.find((r) => r.id === choice) ?? rows.findLast((r) => byPerson(r) && r.steps.length);
    if (!chosen) return [];
    const otherId = placementOf(store.db, other)?.identity ?? null;
    const sameIdentity = !!myIdentity && otherId === myIdentity;
    return [{ film: store.db.prepare('SELECT title FROM projects WHERE id = ?').get(other)?.title ?? other, project: other, story: chosen, chosen: choice === chosen.id, same_identity: sameIdentity, e }];
  });
  otherRows.sort((a, b) => Number(b.same_identity) - Number(a.same_identity) || b.e - a.e);
  const sameIdRows = otherRows.filter((x) => x.same_identity);
  const limit = sameIdRows.length ? MOST.elsewhereSame : MOST.elsewhere;
  const elsewhere = otherRows.slice(0, limit).map(({ e: _e, ...x }) => x);
  const patterns = patternsOf(sameIdRows);
  return { kept, down, rules: once(whole.filter(isRule)).slice(0, MOST.rules).map((r) => ({ id: r.id, words: words(r), happening: at(r), everywhere: (r.level ?? 'work') !== 'work' })), wishes: wishes.map((r) => ({ id: r.id, words: words(r), happening: at(r) })), elsewhere, ...(brand ? { brand } : {}), ...(patterns ? { patterns } : {}) };
}
