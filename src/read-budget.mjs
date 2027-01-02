import { asItGoes, cutTo, restAt } from './read-parts.mjs';
import { trimStandingToBudget } from './taste-rank.mjs';

// How much an agent is handed for one question. A read an agent is sent to answers within a budget:
// what is needed to act, with counts for the rest and the address that has it. Nothing is lost, it is
// only moved, and an agent that gives limit= gets that many whole. The owner's reads are not touched.
//
// Where the numbers come from. An agent works in a memory of about 200,000 tokens, and a tool answer
// above 10,000 is already one its own program warns of. Before it can propose one version it reads
// where it was (lane_resume), the brief, the story, two or three searches and what is wrong with the
// version: at the budgets below that is under 50,000 together, a quarter of its memory, with the rest
// left for the work. Each one, at the size of a large film (900 clips, 54 versions, 30 rules):
//   story       which parts there are, what each plays, its newest versions with who made them, what
//               was ruled and how many things are wrong: about 100 tokens a version, for 54 versions
//   brief       every rule in full (they must all be followed, about 90 tokens each) and the versions
//   inbox       what the person said since: their words whole, about 100 tokens each, then next
//   find        one line and one address a hit, 100 hits at most, beside the rules for the part
//   footage     enough to choose from: 50 ranges with what is seen, heard and described in each
//   facts       a page of them; the rest by clip, kind or words
//   analyzers   what measured what, a line each: it is for repair, not for cutting
//   continuity  the findings once, without the copies by kind
//   problems    what is wrong with one version, what to put right first at the top
//   acts        a page of what the person did, each with its numbers; next has the ones before
//   learning    each rule with its counts; one rule alone has its versions
//   project     how the measuring goes and what is open; its clips are found with find, so a sample
//   places      which places there are and how many clips each has; then the clips of one
//   presence    how much of each person, place and thing is in the film, a part and a version, a line each
//   people      the first moments with people, for a clip or a person that the agent names
// Tokens are counted as bytes / 4, as everywhere in cut0. None is above 7,400: an answer of 30,000 characters
// is the longest every chat takes whole (read-parts.mjs, which also holds every other read to it). footage is
// what the best shots take in a line each (footage/short.mjs): an agent takes a few of them and asks again.
// rest, below: the read is asked for the rest of a list, so nothing is left out; the entries have the same
// form and order as in the read that was cut.
export const BUDGET = Object.freeze({
  story: 7400, brief: 7400, inbox: 5000, find: 6000, footage: 1250, facts: 7400, analyzers: 3000, continuity: 7400, problems: 5000,
  acts: 5000, learning: 5000, project: 4000, places: 4000, presence: 7400, people: 5000,
});

const bytesOf = (x) => Buffer.byteLength(asItGoes(x), 'utf8');
export const tokensOf = (x) => Math.ceil(bytesOf(x) / 4);
// Kept free for the address and the line about what is left out, and for what the door adds.
const SPARE = 150;

// As many entries of out[key], in their order, as fit in the budget beside the rest of the answer, and
// at least one. The rest are counted under <key>_left_out with the address that goes on after them; or:
// another way to what is wanted, such as a name that narrows the read.
export function fitList(out, key, budget, or = null) {
  const list = out[key];
  if (!Array.isArray(list) || !list.length) return out;
  const baseBytes = bytesOf({ ...out, [key]: [] });
  const maxBytes = budget * 4;
  const cutBytes = (budget - SPARE) * 4;
  let totalBytes = baseBytes;
  let keepN = 0;
  let withinCut = true;
  let overMax = false;
  for (let i = 0; i < list.length; i++) {
    const itemBytes = bytesOf(list[i]) + (i > 0 ? 1 : 0);
    totalBytes += itemBytes;
    if (withinCut) {
      if (totalBytes <= cutBytes) keepN = i + 1;
      else withinCut = false;
    }
    if (totalBytes > maxBytes) {
      overMax = true;
      break;
    }
  }
  if (!overMax) return out;
  const n = Math.max(1, keepN);
  if (n >= list.length) return out;
  const cut = cutTo(out, [key], n, () => (out.uri ? restAt(out.uri, key, n) : or));
  if (or && out.uri) cut[`${key}_left_out`].or = or;
  return cut;
}

const tally = (list, keyOf) => { const out = {}; for (const x of list) { const k = keyOf(x); out[k] = (out[k] ?? 0) + 1; } return out; };
const empty = (v) => v === null || v === undefined || (Array.isArray(v) && !v.length);
const full = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => !empty(v)));

// ---------- the story ----------

// A version's checks as counts. What each one says is at checks_read.
const checksOut = (c) => (c ? { count: c.count, ...(c.findings?.length ? { kinds: tally(c.findings, (f) => f.check ?? f.kind ?? 'other') } : {}) } : c);
// What stands against a version, as counts: things turned down or doubted that are in it, shots with no cause given, shots never seen in motion.
// How many have no cause given is no count yet while it is not known what joins the clips.
const AGAINST = { said: 'turned_down_or_doubted', cause: 'no_cause_given', still: 'never_seen_in_motion', again: 'clips_that_come_back_within_seconds' };
export const againstOut = (b) => (b.lines ? Object.fromEntries(b.lines.map((l) => [AGAINST[l.kind] ?? l.kind, l.open ? 'not known yet' : l.count])) : b);
const eachOption = (story, choiceOf) => {
  const scene = (s) => ({ ...s, choices: (s.choices ?? []).map((c) => choiceOf(c, s.id)), ...(s.children ? { children: s.children.map(scene) } : {}) });
  return { ...story, film: scene(story.film), earlier: (story.earlier ?? []).map(scene), unplaced: (story.unplaced ?? []).map((c) => choiceOf(c, null)) };
};
// What must stay in view whatever its age: what was ruled or said of a version, and what waits on the person.
const stands = (o) => ['picked', 'rejected'].includes(o.status) || !!o.verdict || !empty(o.held);
const WORDS = 400;
const shorter = (v) => (typeof v === 'string' ? (v.length > WORDS ? `${v.slice(0, WORDS)} ...` : v)
  : Array.isArray(v) ? v.map(shorter)
    : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, shorter(x)])) : v);
// An option, a choice and a scene without what is empty, what another field says again, what happened
// to each of its shots, and the end of a very long text. why stays, also as null: no reason was given.
const maker = (by) => (by ? Object.fromEntries(Object.entries(by).filter(([k, v]) => k === 'lane' || (!empty(v) && k !== 'mark' && v !== by.lane))) : by);
const seenAs = (p) => (p ? (({ request: _request, ...seen }) => seen)(p) : p);
function slimOption(o) {
  const { preview, followed, by, side, why, ...rest } = o;
  const { changes: _changes, lost_liked_shots: _lost, ...counts } = followed ?? {};
  return shorter({
    ...full(rest), ...('why' in o ? { why } : {}), ...(by ? { by: maker(by) } : {}), ...(side && side.branch !== o.branch ? { side } : {}),
    ...(preview ? { preview: seenAs(preview) } : {}), ...(followed ? { followed: counts } : {}),
  });
}
const slimChoice = (c) => (c.options ? { ...full(c), ...(c.by ? { by: maker(c.by) } : {}), ...(c.compare ? { compare: seenAs(c.compare) } : {}), options: c.options.map(slimOption) } : c);
const slimScene = (s) => ({ ...full(s), ...(s.preview ? { preview: seenAs(s.preview) } : {}), choices: s.choices, ...(s.children ? { children: s.children.map(slimScene) } : {}) });

const shortStories = new WeakMap();
export function storyForAgent(story, { budget = BUDGET.story } = {}) {
  const kept = shortStories.get(story);
  if (kept) return kept;
  const { project } = story;
  const counted = eachOption(story, (c) => (c.options ? { ...c, options: c.options.map((o) => ({ ...o, ...(o.checks ? { checks: checksOut(o.checks) } : {}), ...(o.before ? { before: againstOut(o.before) } : {}) })) } : c));
  let out = { ...counted, checks_read: `cut0://problems/${project}/<version>` };
  if (tokensOf(out) > budget) {
    const whole = eachOption(out, slimChoice);
    const slim = { ...whole, film: slimScene(whole.film), earlier: whole.earlier.map(slimScene) };
    const read = (scene) => (story.scene || !scene ? `find {"project": "${project}", "type": "branch"${scene ? `, "scene": "${scene}"` : ''}}` : `cut0://story/${project}/${scene}`);
    // The choices that take the most room give way first: each keeps its newest versions up to a size
    // that is the same for all, two at least, so one long choice never costs the others theirs.
    const sizes = new Map();
    const sizeOf = (o) => { if (!sizes.has(o)) sizes.set(o, tokensOf(o)); return sizes.get(o); };
    const upTo = (room) => ({
      ...eachOption(slim, (c, scene) => {
        if (!c.options) return c;
        let left = room;
        const keep = new Set();
        for (const o of [...c.options].reverse()) { left -= sizeOf(o); if (left < 0 && keep.size > 1) break; keep.add(o); }
        const options = c.options.filter((o) => keep.has(o) || stands(o));
        return options.length === c.options.length ? c : { ...c, options, options_left_out: { count: c.options.length - options.length, read: read(scene) } };
      }),
      short: `Too long to give whole: empty fields are left out, very long texts are cut, and where options_left_out stands, a choice shows what was ruled on and its newest versions, and says where the others are. cut0://branch/<version> has one version whole.`,
    });
    let room = Infinity;
    out = upTo(room);
    if (tokensOf(out) > budget) for (room = budget; room > 60 && tokensOf(out = upTo(room)) > budget;) room = Math.floor(room * 0.85);
  }
  shortStories.set(story, out);
  return out;
}

// ---------- the brief ----------

const standingLeftNote = (project, count) => {
  const uri = `cut0://precedents/${project}`;
  return { count, uri, line: `${count} more of the owner's standing rules reach${count === 1 ? 'es' : ''} this work and ${count === 1 ? 'is' : 'are'} not listed here: read ${uri}.` };
};

// The notes nobody answered, where there is no room for all of them: the newest, each by its beginning.
const NOTES = Object.freeze({ most: 12, letters: 180 });
function fewNotes(brief, project) {
  const all = Array.isArray(brief.open_notes) ? brief.open_notes : [];
  const at = (n) => Number(String(n.id ?? '').replace(/\D/g, '')) || 0;
  const newest = new Set([...all].sort((a, b) => at(b) - at(a)).slice(0, NOTES.most));
  const open_notes = all.filter((n) => newest.has(n)).map(({ uri: _uri, ...n }) => full({ ...n, ...(typeof n.text === 'string' && n.text.length > NOTES.letters ? { text: `${n.text.slice(0, NOTES.letters - 3).trimEnd()}...` } : {}) }));
  return { ...brief, open_notes, ...(all.length > open_notes.length ? { open_notes_left_out: { count: all.length - open_notes.length, read: `cut0://notes/${project}` } } : {}) };
}

// Active noes and locked rules stay, along with top-ranked standing rules. Of the versions, the
// newest of each part and those the person ruled on stay, when all of them do not fit. If a brief
// still exceeds its budget after trimming versions, the notes nobody answered are told by the newest of
// them, and then trailing lower-priority non-locked standing rules yield down to the top 5, a few that are
// no single no among them, while reporting the exact count left out.
export function briefForAgent(brief, { budget = BUDGET.brief } = {}) {
  if (tokensOf(brief) <= budget) return brief;
  const { project, scene } = { project: brief.project.id, scene: brief.scene };
  const slim = { ...brief, branches: brief.branches.map(({ uri: _uri, ...b }) => full(b)) };
  const withNewest = (n) => {
    const left = new Map();
    for (const b of slim.branches) left.set(b.scene, (left.get(b.scene) ?? 0) + 1);
    const branches = slim.branches.filter((b) => { const k = left.get(b.scene); left.set(b.scene, k - 1); return k <= n || !!b.verdict; });
    const gone = slim.branches.length - branches.length;
    return gone ? { ...slim, branches, branches_left_out: { count: gone, read: `cut0://story/${project}${scene ? `/${scene}` : ''}` } } : slim;
  };
  let n = Math.max(1, slim.branches.length);
  let out = withNewest(n);
  while (n > 1 && tokensOf(out) > budget) { n = Math.min(n - 1, Math.floor(n * 0.7)); out = withNewest(n); }
  if (tokensOf(out) > budget) out = fewNotes(out, project);
  if (tokensOf(out) > budget && Array.isArray(out.standing) && out.standing.length > 5) {
    const withoutStanding = tokensOf({ ...out, standing: [], standing_left_out: standingLeftNote(project, out.standing.length) });
    const room = Math.max(0, budget - withoutStanding - SPARE);
    const { kept, trimmed } = trimStandingToBudget(out.standing, { maxTokens: room, keepTop: 5, tokenEstimator: tokensOf });
    if (trimmed > 0) {
      const totalLeft = (out.standing_left_out?.count ?? 0) + trimmed;
      out = { ...out, standing: kept, standing_left_out: standingLeftNote(project, totalLeft) };
    }
  }
  return out;
}

// Keep find answers within BUDGET.find without letting a long standing-rules tail starve the top
// search results: when over budget, trim excess `near` misses and trailing non-locked standing
// rules (always keeping all active rejections/locked rules and at least the top 5 ranked rules),
// then apply fitList on `items`.
export function fitFindBudget(base, { standing = null, project = null, budget = BUDGET.find, keepTopStanding = 5 } = {}) {
  const rulesBlock = (st) => (st ? { standing: st.list, ...(st.left ? { standing_left_out: st.left } : {}) } : {});
  let cur = { ...base, ...rulesBlock(standing) };
  if (tokensOf(cur) <= budget) return fitList(cur, 'items', budget, null);
  // 1. If we already have >= 3 strong matches in `items`, cap secondary `near` misses before trimming items.
  if (Array.isArray(cur.near) && cur.near.length > 3 && Array.isArray(cur.items) && cur.items.length >= 3) {
    cur = { ...cur, near: cur.near.slice(0, 3) };
    if (tokensOf(cur) <= budget) return fitList(cur, 'items', budget, null);
  }
  // 2. Trim trailing lower-priority standing rules down to top 5 (preserving all active alwaysTold rules).
  if (standing && Array.isArray(standing.list) && standing.list.length > keepTopStanding && project) {
    const itemsHead = Array.isArray(cur.items) ? cur.items.slice(0, Math.min(cur.items.length, 5)) : [];
    const baseTokens = tokensOf({ ...cur, items: itemsHead, standing: [], standing_left_out: standingLeftNote(project, standing.list.length) });
    const room = Math.max(0, budget - baseTokens - SPARE);
    const { kept, trimmed } = trimStandingToBudget(standing.list, { maxTokens: room, keepTop: keepTopStanding, tokenEstimator: tokensOf });
    if (trimmed > 0) {
      const totalLeft = (standing.left?.count ?? 0) + trimmed;
      cur = { ...cur, standing: kept, standing_left_out: standingLeftNote(project, totalLeft) };
    }
  }
  return fitList(cur, 'items', budget, null);
}

// ---------- the inbox ----------

// The items in their order, as many as fit, and next at the last of them: the rest come with the next read.
export function inboxForAgent(box, { budget = BUDGET.inbox } = {}) {
  const { items_left_out: left, ...fit } = fitList(box, 'items', budget, null);
  return left ? { ...fit, next: fit.items.at(-1).event, more: true } : box;
}

// ---------- facts, analyzers, continuity ----------

const slimFact = ({ id, subject, asset, from_s, to_s, kind, label, value, confidence, source, checked, by }) => full({
  id, subject, asset, from_s, to_s, kind, label, ...(value !== null && typeof value === 'object' ? {} : { value }), confidence, source, checked, by: by?.name ?? by,
});
export function factsForAgent(res, { project, query = '', rest = false, budget = rest ? Infinity : BUDGET.facts } = {}) {
  if (!Array.isArray(res.facts) || (!rest && tokensOf(res) <= budget)) return res;
  const more = `cut0://facts/${project}?${query ? `${query}&` : ''}limit=<n>, or narrow it with asset=, kind=, label= or q=`;
  return fitList({ ...res, facts: res.facts.map(slimFact), short: `Only each fact's word is here. Its numbers: ${more}` }, 'facts', budget, more);
}

export function analyzersForAgent(res, { project, rest = false, budget = rest ? Infinity : BUDGET.analyzers } = {}) {
  if (!Array.isArray(res.multi_run_assets) || (!rest && tokensOf(res) <= budget)) return res;
  const short = res.multi_run_assets.map(({ runs, ...x }) => ({ ...x, first: runs?.[0]?.id ?? null, last: runs?.at(-1)?.id ?? null }));
  return fitList({ ...res, multi_run_assets: short }, 'multi_run_assets', budget, `cut0://analyzers/${project}?asset=<id>, with every run of one clip`);
}

// Each finding is in a read of the cut up to three times: whole, as a plain sentence, and in the list of
// its kind. An agent gets each once; of the whole film, a line each. limit: how many it asked for whole.
const slimFinding = ({ check, severity, message, scene, version, at_s, detail, pin }) => full({ check, severity, message, scene, version, at_s: at_s ?? detail?.film_at_s ?? pin?.film_s ?? null });
export function continuityForAgent(res, { project, scene = null, version = null, limit = null, rest = false, budget = rest ? Infinity : BUDGET.continuity } = {}) {
  if (!Array.isArray(res.findings) || (!rest && tokensOf(res) <= budget)) return res;
  if (version && !limit) {
    const { measurements: _m, plain_findings: _p, ...lighter } = res;
    if (tokensOf(lighter) <= budget) return lighter;
  }
  const { uri, all_problems, project: p, scene: s, version: v, threshold_lu, counts, beat_sync: beat, line, version_pin, findings } = res;
  const here = `cut0://continuity/${project}${scene ? `/${scene}` : ''}`;
  const whole = `${here}?${version ? `version=${version}&` : ''}limit=<n>`;
  const out = {
    ...full({ uri, all_problems, project: p, scene: s, version: v, threshold_lu, counts, version_pin }),
    beat_sync: beat && typeof beat === 'object' ? Object.fromEntries(Object.entries(beat).filter(([, x]) => !Array.isArray(x))) : beat,
    // Told with no rule of the owner's, so it is in no finding: a line of each.
    ...full({ shot_ends: res.shot_ends?.length ? res.shot_ends.map((x) => `shot ${x.shot}${x.scene && !version ? ` of ${x.scene}` : ''} ${x.message.slice('This shot '.length)}`) : null, shots_unread: res.shots_unread }),
    findings, line,
  };
  if (limit) return { ...out, findings: findings.slice(0, limit), ...(limit < findings.length ? { findings_left_out: { count: findings.length - limit, read: whole } } : {}) };
  if (version && tokensOf(out) <= BUDGET.continuity) return out;
  return fitList({ ...out, findings: findings.map(slimFinding), short: `Each finding is one line here. With the clips on both sides: ${whole}` }, 'findings', budget, whole);
}

// ---------- what the person did, and whether it gets better ----------

// read: (limit) => the same page with that many acts, so that its next starts where this one ends.
export function actsForAgent(page, read, budget = BUDGET.acts) {
  const { acts, acts_left_out: left } = fitList(page, 'acts', budget, null);
  return left ? read(acts.length) : page;
}
export const learningForAgent = (res, { project, rest = false, budget = rest ? Infinity : BUDGET.learning }) => fitList(res, 'rules', budget, `cut0://learning/${project}?rule=<check>, one rule with its versions`);

// ---------- the project, its places, who and what is in it ----------

// What is few and looked for first (the edits, the songs) before the clips, which find gives by words.
export function firstAssets(assets) {
  const seqs = [];
  const audios = [];
  const rest = [];
  for (const a of assets) {
    if (a.type === 'sequence') seqs.push(a);
    else if (a.type === 'audio') audios.push(a);
    else rest.push(a);
  }
  return [...seqs, ...audios, ...rest];
}
export function projectForAgent(res, { project, rest = false, budget = rest ? Infinity : BUDGET.project } = {}) {
  if (!Array.isArray(res.assets)) return res;
  // Avoid serializing 10k-element asset arrays twice when the array alone clearly exceeds budget.
  if (!rest && res.assets.length * 16 <= budget && tokensOf(res) <= budget) return res;
  if (rest) return res;
  const whole = `cut0://project/${project}?limit=<n>`;
  const assets = firstAssets(res.assets).map(({ uri: _uri, ...a }) => a);
  // The newest exports, up to a third of the room.
  const newest = fitList({ uri: res.uri, exports: [...res.exports].reverse() }, 'exports', Math.floor(budget / 3), `${whole}, all of them`);
  return fitList({
    ...res, ...newest, assets,
    short: `The edits and the sounds stand first, then the clips; of the exports the newest. A clip's own record: cut0://asset/<id>. Clips by what is in them: find {"project": "${project}", "type": "asset", "text": "..."}`,
  }, 'assets', budget, `${whole}, or find with words`);
}

export function placesForAgent(res, { project, query = '', rest: whole = false, budget = whole ? Infinity : BUDGET.places } = {}) {
  if (!Array.isArray(res.places) || (!whole && tokensOf(res) <= budget)) return res;
  const by = new Map();
  for (const { place, taken } of res.places) {
    const p = by.get(place ?? null) ?? { place: place ?? null, clips: 0, from: taken ?? null, to: taken ?? null };
    p.clips += 1;
    if (taken && (!p.from || taken < p.from)) p.from = taken;
    if (taken && (!p.to || taken > p.to)) p.to = taken;
    by.set(place ?? null, p);
  }
  const more = `cut0://places/${project}?${query ? `${query}&` : ''}`;
  const { places, ...rest } = res;
  const named = fitList({ uri: res.uri, by_place: [...by.values()].sort((a, b) => b.clips - a.clips) }, 'by_place', Math.floor(budget / 2), `${more}limit=<1 to 2000>`);
  return fitList({ ...rest, ...named, places: places.map(({ asset, taken, place, source }) => ({ asset, taken, place, source })) }, 'places', budget, `${more}place=<place>, one place's clips, or ${more}limit=<1 to 2000>`);
}

const slimRow = (r) => ({ ...(r.person ? { person: r.person } : {}), ...(r.name ? { name: r.name } : {}), ...(r.label && r.label !== r.name ? { label: r.label } : {}), ...(r.id && r.id !== r.label && r.id !== r.person ? { id: r.id } : {}), seconds: r.seconds, share: r.share });
const slimPresence = (p) => ({ ...p, ...Object.fromEntries(['people', 'places', 'objects'].filter((k) => Array.isArray(p[k])).map((k) => [k, p[k].map(slimRow)])) });
// Each version is in the read twice, in its part and in the list of all: an agent gets it once, the one
// in the film and the newest first.
export function presenceForAgent(all, { project, rest = false, budget = rest ? Infinity : BUDGET.presence } = {}) {
  // One version asked for: that version, beside the one before it, and not the whole film around it.
  const { film: _f, parts: _p, versions: _v, unused: _u, ...one } = all;
  const res = all.version ? one : all;
  if (!Array.isArray(res.versions) || (!rest && tokensOf(res) <= budget)) return res;
  const { parts, versions, ...other } = res;
  const out = {
    ...other, film: slimPresence(res.film), unused: slimPresence(res.unused),
    parts: parts.map(({ versions: own, ...p }) => ({ ...slimPresence(p), version_count: own.length })),
    short: 'Only the seconds and the share of each are here. With the clips they come from: cut0://presence/<project>/<version> under version.',
    versions: [...versions].reverse().sort((a, b) => Number(b.in_film) - Number(a.in_film)).map(slimPresence),
  };
  return fitList(fitList(out, 'versions', budget, `cut0://presence/${project}?scene=<part>, or cut0://presence/${project}/<version>`), 'parts', budget, `cut0://presence/${project}?scene=<part>`);
}

// What is not said is no: nobody known, nobody speaking, not only strangers.
const slimPeople = (m) => Object.fromEntries(Object.entries(m).filter(([, v]) => !empty(v) && v !== false && v !== 0));
export function peopleForAgent(res, { project, query = '', rest = false, budget = rest ? Infinity : BUDGET.people } = {}) {
  if (!Array.isArray(res.moments) || (!rest && tokensOf(res) <= budget)) return res;
  const more = `cut0://people-moments/${project}?${query ? `${query}&` : ''}`;
  return fitList({ ...res, moments: res.moments.map((m) => ({ ...slimPeople(m), in_s: m.in_s })), short: 'What a moment does not say is no or none.' }, 'moments', budget, `${more}limit=<1 to 1000>, or narrow it with asset=, person=, strangers= or me_alone=`);
}
