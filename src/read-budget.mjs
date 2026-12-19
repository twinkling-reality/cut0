import { cutTo, restAt } from './read-parts.mjs';

// How much an agent is handed for one question. A read an agent is sent to answers within a budget:
// what is needed to act, with counts for the rest and the address that has it. Nothing is lost, it is
// only moved, and an agent that gives limit= gets that many whole. The owner's reads are not touched.
//
// Where the numbers come from. An agent works in a memory of about 200,000 tokens, and a tool answer
// above 10,000 is already one its own program warns of. Before it can propose one version it reads
// where it was (lane_resume), the brief, the story, two or three searches and what is wrong with the
// version: at the budgets below that is under 50,000 together, a quarter of its memory, with the rest
//   story       which parts there are, what each plays, its newest versions with who made them, what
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
// rest, below: the read is asked for the rest of a list, so nothing is left out; the entries have the same
// form and order as in the read that was cut.
export const BUDGET = Object.freeze({
  story: 7400, brief: 7400, inbox: 5000, find: 6000, footage: 7400, facts: 7400, analyzers: 3000, continuity: 7400, problems: 5000,
  acts: 5000, learning: 5000, project: 4000, places: 4000, presence: 7400, people: 5000,
});

const bytesOf = (x) => Buffer.byteLength(JSON.stringify(x) ?? '', 'utf8');
export const tokensOf = (x) => Math.ceil(bytesOf(x) / 4);
// Kept free for the address and the line about what is left out, and for what the door adds.
const SPARE = 150;

// As many entries of out[key], in their order, as fit in the budget beside the rest of the answer, and
// at least one. The rest are counted under <key>_left_out with the address that goes on after them; or:
// another way to what is wanted, such as a name that narrows the read.
export function fitList(out, key, budget, or = null) {
  const list = out[key];
  if (!Array.isArray(list) || tokensOf(out) <= budget) return out;
  let room = (budget - SPARE) * 4 - bytesOf({ ...out, [key]: [] });
  let n = 0;
  while (n < list.length && (room -= bytesOf(list[n]) + 1) >= 0) n++;
  n = Math.max(1, n);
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
  const counted = eachOption(story, (c) => (c.options ? { ...c, options: c.options.map((o) => (o.checks ? { ...o, checks: checksOut(o.checks) } : o)) } : c));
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

// Every rule stays. Of the versions, the newest of each part and those the person ruled on stay, when
// all of them do not fit.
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
  return out;
}

// ---------- the inbox ----------

// The items in their order, as many as fit, and next at the last of them: the rest come with the next read.
export function inboxForAgent(box, { budget = BUDGET.inbox } = {}) {
  const { items_left_out: left, ...fit } = fitList(box, 'items', budget, null);
  return left ? { ...fit, next: fit.items.at(-1).event, more: true } : box;
}


const MAIN = { motion: 'ydif_mean', loudness: 'mean_lufs', visual_quality: 'aesthetics_mean', camera_motion: 'speed_mean' };
function slimMatch(x) {
  const m = {};
  for (const [k, v] of Object.entries(x.measurements ?? {})) {
    if (empty(v)) continue;
    if (k === 'vlm') m.vlm = full({ shot_description: v.shot_description, action: v.action, framing: v.framing });
    else if (k === 'speech_silence') continue;
    else if (v && typeof v === 'object' && 'label' in v) m[k] = { label: v.label, ...(MAIN[k] && v[MAIN[k]] !== undefined ? { [MAIN[k]]: v[MAIN[k]] } : {}) };
    else if (v !== false && v !== 0) m[k] = v;
  }
  const { analyzers: _a, subject, asset, from_s, to_s, duration_s, clip, ...rest } = x;
  return { asset, subject, from_s, to_s, duration_s, ...(clip ? { clip: { device: clip.device ?? null, day: clip.day ?? null, in_film: clip.in_film } } : {}), ...full(rest), measurements: m };
}
export function footageForAgent(res, { project, query = '', rest = false, budget = rest ? Infinity : BUDGET.footage } = {}) {
  if (!Array.isArray(res.matches) || (!rest && tokensOf(res) <= budget)) return res;
  const more = `cut0://footage/${project}?${query ? `${query}&` : ''}limit=<1 to 500>`;
  return fitList({ ...res, matches: res.matches.map(slimMatch), short: `Only each measure's word and main number is here. All of them: the range's own address (subject), or ${more}` }, 'matches', budget, more);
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
  const { uri, all_problems, project: p, scene: s, version: v, threshold_lu, counts, beat_sync: beat, line, version_pin, findings } = res;
  const here = `cut0://continuity/${project}${scene ? `/${scene}` : ''}`;
  const whole = `${here}?${version ? `version=${version}&` : ''}limit=<n>`;
  const out = {
    ...full({ uri, all_problems, project: p, scene: s, version: v, threshold_lu, counts, version_pin }),
    beat_sync: beat && typeof beat === 'object' ? Object.fromEntries(Object.entries(beat).filter(([, x]) => !Array.isArray(x))) : beat,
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
const FIRST = { sequence: 0, audio: 1 };
export const firstAssets = (assets) => [...assets].sort((a, b) => (FIRST[a.type] ?? 2) - (FIRST[b.type] ?? 2));
export function projectForAgent(res, { project, rest = false, budget = rest ? Infinity : BUDGET.project } = {}) {
  if (!Array.isArray(res.assets) || (!rest && tokensOf(res) <= budget)) return res;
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
export function presenceForAgent(res, { project, rest = false, budget = rest ? Infinity : BUDGET.presence } = {}) {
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
