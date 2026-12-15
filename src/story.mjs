// branches, steps, precedents, the runner's versions (exports) and previews.
//
//   option   who made it (a lane's role and mark, or the owner when it is one range of the owner's
//            own Final Cut timeline), what it shows (a preview side), its length, its preview and
//            its status. A choice of 2 to 4 options that can be shown carries one grid of them.
//
// Reasons wait for the owner's pick, for any number of options (reasons.mjs): an option's note,
// its branch's rationale, the why of the steps made for it and the maker's recommendation show once
// the owner rules on a choice that holds the option, or reveals its reasons first (owner op
// reveal). A run's reasons stay with the run (runner.mjs), under the same rule.
//
//
// The owner picks one option with the owner op story_pick, through begin and finish (the passkey
// rule applies): one precedent of kind pick, on the decision, or on the versions compared. Its
// level is the work unless the owner names another (levels.mjs). Every lane that made an option
// hears of it in its inbox (store.inbox). A run's versions are picked with run_pick.
import { Refusal, checkProjectId } from './refusal.mjs';
import { OWNER, requestMeta } from './store.mjs';
import { partKey, partCovers, MAX_COMPARED, RULING_STATUS, HELD, PRIVATE } from './graph.mjs';
import { rangeOf, rangesVersion, exportVersion, MAX_RANGE_S, MAX_SIDE_S } from './preview-plan.mjs';
import { CELLS, LABEL } from './previews.mjs';
import { HIDDEN, shownIn } from './reasons.mjs';
import { round6 } from './records.mjs';

const VERSIONS = 'versions:';
const RUN = 'run:';
// What an option's reasons are while they wait.
const WAITING = Object.freeze({ withheld: HIDDEN });
// The owner reads everything; an agent's reader says which records and media it may see.
const OWNER_READER = Object.freeze({ owner: true, seen: () => true, shown: () => true });
const num = (id) => Number(String(id).slice(1));

export function storyOf(store, project, { previews = null, runner = null, part = null, film = null, reader } = {}) {
  if (!reader) throw new Error('storyOf needs a reader');
  checkProjectId(project, 'project');
  store.needProject(project);
  const want = part === null ? null : partKey(part);
  if (part !== null && !want) throw new Refusal({ field: 'part', fix: 'part is a part\'s key or label, e.g. "opening".' });
  const decisions = store.listDecisions({ project });
  const branches = store.listBranches({ project });
  const branchById = new Map(branches.map((b) => [b.id, b]));
  // An agent's reader counts only the rulings it may see (reasons.mjs).
  const revealed = shownIn(store, project, reader.owner ? null : ['D', 'P'].filter((c) => reader.seen(project, c)));
  const mine = (author) => !reader.owner && typeof reader.lane === 'string' && author === reader.lane;
  // Each record is read once a story: assets, roles, steps by branch, standing rulings on versions.
  const once = (fn) => { const m = new Map(); return (k) => { if (!m.has(k)) m.set(k, fn(k)); return m.get(k); }; };
  const sequence = once((asset) => typeof asset === 'string' && store.getAsset(asset)?.type === 'sequence');
  const roleOf = once((lane) => store.roleOfLane(lane));
  const stepsOf = new Map();
  for (const s of store.listSteps({ project })) if (s.branch) stepsOf.set(s.branch, [...(stepsOf.get(s.branch) ?? []), s]);
  const onVersions = store.listPrecedents({ project, status: 'standing' }).filter((p) => p.branches && RULING_STATUS[p.kind]);

  // ---------- options ----------

  const byOf = (lane) => ({ lane, ...(roleOf(lane) ?? { role: null, name: null, mark: null }) });
  // One range of a sequence (the owner's own timeline, as a read of the library places it), or null.
  const timeline = (list) => {
    const one = list.length === 1 ? rangeOf(list[0]) : null;
    return one && sequence(one.asset) && one.in && one.out ? one : null;
  };
  // What an option shows, as a preview side: one range of a sequence plays as the sequence (to max
  // seconds); any other list of ranges as its record.
  function sideOf(list, record, max) {
    const one = timeline(list);
    if (!one) return record;
    const out = one.out.sub(one.in).cmp(max) > 0 ? one.in.add(max) : one.out;
    return { asset: one.asset, in: one.in.toString(), out: out.toString() };
  }
  const ownerMade = (list) => timeline(list) !== null;
  const heldIn = (list) => list.some((x) => {
    const r = rangeOf(x);
    return r && !reader.shown({ asset: r.asset, in_s: r.in?.toNumber() ?? null, out_s: r.out?.toNumber() ?? null });
  });
  function previewOf(request) {
    if (!previews) return null;
    try { return { request, ...previews.lookup(request, { owner: !!reader.owner }) }; } catch (e) {
      if (e instanceof Refusal) return { request, status: 'none', line: e.problems[0]?.fix ?? 'it cannot be shown' };
      throw e;
    }
  }
  // One option: { id, label, maker, list (its ranges or media), record (its preview side), branch, reasons },
  // its reasons all shown when `told`.
  function optionOut(o, told) {
    const shownSide = o.list.length ? sideOf(o.list, o.record, MAX_RANGE_S) : null;
    const held = !reader.owner && shownSide && heldIn(o.list);
    const steps = o.branch ? (stepsOf.get(o.branch.id) ?? []).filter((s) => reader.seen(s.project, s.class)) : [];
    const length = o.list.length ? rangesVersion(store, o.list).length.toNumber() : null;
    return {
      id: o.id, label: o.label, by: ownerMade(o.list) ? { owner: true } : byOf(o.maker),
      ...(o.branch ? { branch: o.branch.id, parent: o.branch.parent ?? null } : {}),
      side: held ? HELD : shownSide ? sideOf(o.list, o.record, MAX_SIDE_S) : null,
      duration_s: length === null ? null : round6(length),
      steps: steps.map((s) => ({ id: s.id, do: s.do })),
      preview: held || !shownSide ? null : previewOf({ project, recipe: 'range', of: shownSide }),
      reasons: o.reasons(steps, told),
    };
  }
  // A choice's options with their status and reasons, and a grid of 2 to 4 of them. A ruling this
  // reader may not see is withheld, and with it what it would show.
  function choiceOut(base, raw, found, given) {
    const hidden = found && !reader.seen(found.project, found.class);
    const ruling = hidden ? null : found;
    const status = hidden ? 'withheld' : given;
    // A pick among versions leaves the ones it did not compare open.
    const compared = (o) => !ruling?.branches || ruling.branches.includes(o.id);
    const options = raw.map((o) => {
      const out = optionOut(o, !hidden && o.shown);
      const st = hidden ? 'withheld' : ruling?.pick?.id === o.id ? 'picked' : ruling?.rejected.some((x) => x.id === o.id) ? 'rejected' : ruling?.kind === 'pick' && compared(o) ? 'not picked' : 'open';
      return { ...out, status: st };
    });
    const cells = options.filter((o) => o.side && !o.side.withheld);
    let compare = null;
    if (cells.length >= 2 && cells.length <= CELLS.length) {
      const labels = cells.map((o) => o.label.trim());
      compare = { options: cells.map((o) => o.id), ...previewOf({ project, recipe: 'grid', cells: cells.map((o) => o.side), ...(labels.every((l) => LABEL.test(l)) ? { labels } : {}) }) };
    }
    return { ...base, status, ruling: hidden ? PRIVATE : ruling?.id ?? null, options, compare };
  }
  // An option's reasons: a decision's option `o` asked by `asker`, its version `b` and the steps made
  // for it. Until the choice is shown an agent reads the ones its lane wrote, each by its writer, and
  // the rest wait (reasons.mjs); with none of its own, all of them wait.
  const reasonsOf = (o, b, asker = null) => (steps, told) => {
    const may = (author) => told || mine(author);
    if (!told && !(o && mine(asker)) && !(b && mine(b.author)) && !steps.some((s) => mine(s.author))) return WAITING;
    return {
      recommended: !o ? false : may(asker) ? o.recommended === true : HIDDEN,
      note: !o ? null : may(asker) ? o.note ?? null : HIDDEN,
      rationale: !b ? null : may(b.author) ? b.rationale ?? null : HIDDEN,
      steps: steps.map((s) => ({ id: s.id, why: may(s.author) ? s.why ?? null : HIDDEN })),
    };
  };

  // ---------- choices ----------

  const live = new Set(decisions.map((x) => x.id));
  // The branch that answers a decision's option, newest first: its own, or one that names it.
  const answering = new Map();
  for (const b of branches) if (b.option && live.has(b.option.decision)) answering.set(`${b.option.decision}/${b.option.option}`, b);
  const claimed = new Set();
  for (const x of decisions) for (const o of x.options) { const b = (o.branch && branchById.get(o.branch)) || answering.get(`${x.id}/${o.id}`); if (b) claimed.add(b.id); }

  function decisionChoice(x) {
    if (!reader.seen(x.project, x.class)) return { id: x.id, kind: 'decision', ...PRIVATE };
    const raw = x.options.map((o) => {
      const b = (o.branch && branchById.get(o.branch)) || answering.get(`${x.id}/${o.id}`) || null;
      const shown = b && reader.seen(b.project, b.class) ? b : null;
      return {
        id: o.id, label: o.label, maker: shown?.author ?? x.author, branch: shown,
        list: shown ? shown.ranges : b ? [] : o.media ?? [], record: shown ? { branch: shown.id } : { decision: x.id, option: o.id },
        reasons: reasonsOf(o, shown, x.author), shown: revealed.decision(x.id) && (!shown || revealed.branch(shown.id)),
      };
    });
    const ruling = x.ruling ? store.getPrecedent(x.ruling) : null;
    return choiceOut({ id: x.id, kind: 'decision', choice: x.choice, question: x.question, context: x.context }, raw, ruling, x.status === 'answered' ? 'open' : x.status);
  }
  // all, or, past the most one pick compares, when it compared that many and every version left out
  // was made before it.
  function versionsChoice(key, list) {
    const shown = list.filter((b) => reader.seen(b.project, b.class));
    const raw = shown.map((b) => ({ id: b.id, label: b.label, maker: b.author, branch: b, list: b.ranges, record: { branch: b.id }, reasons: reasonsOf(null, b), shown: revealed.branch(b.id) }));
    const many = list.length > MAX_COMPARED;
    const covers = (p) => list.every((b) => p.branches.includes(b.id) || (many && p.branches.length === MAX_COMPARED && num(b.id) < num(p.id)));
    const ruling = onVersions.filter((p) => p.part === key && covers(p)).at(-1) ?? null;
    const status = ruling ? (ruling.voice === 'relayed' ? 'relayed' : RULING_STATUS[ruling.kind]) : 'open';
    const out = choiceOut({ id: `${VERSIONS}${key}`, kind: 'versions', question: null, context: null }, raw, ruling, status);
    return shown.length < list.length ? { ...out, withheld: `${list.length - shown.length} more ${PRIVATE.withheld}` } : out;
  }
  // A run's two versions, for the owner; its pick is the run's own.
  function runChoices() {
    if (!runner || !reader.owner) return [];
    return runner.view('/api/board/runs', new URLSearchParams({ project, limit: '200' })).runs.filter((x) => x.options?.length).reverse().map((x) => {
      const done = x.status !== 'choose';
      const options = x.options.map((o) => {
        const ex = store.getExport(o.version);
        return {
          id: o.key, label: o.label, version: o.version, by: byOf(x.run), side: { export: o.version },
          duration_s: ex ? round6(exportVersion(store, ex).length.toNumber()) : null, steps: [],
          preview: previewOf({ project, recipe: 'range', of: { export: o.version } }), status: done ? (x.version === o.version ? 'picked' : 'not picked') : 'open', reasons: null,
        };
      });
      const cells = options.map((o) => o.side);
      return {
        id: `${RUN}${x.run}`, kind: 'run', run: x.run, question: x.title ?? x.request ?? null, context: null, status: done ? 'picked' : 'open', ruling: null, options,
        compare: { options: options.map((o) => o.id), ...previewOf({ project, recipe: 'grid', cells }) }, reasons: `with the run: /api/board/runs/${x.run}`,
      };
    });
  }


  const parts = new Map();
  const partOf = (key, label, at) => {
    const p = parts.get(key) ?? { part: key, label, film_t: null, first: at, choices: [] };
    if (at < p.first) Object.assign(p, { label: label ?? p.label, first: at });
    parts.set(key, p);
    return p;
  };
  const lists = [...branches.filter((b) => reader.seen(b.project, b.class)).map((b) => b.ranges), ...decisions.filter((x) => reader.seen(x.project, x.class)).flatMap((x) => x.options.map((o) => o.media ?? []))];
  let theFilm = null;
  if (film !== null) {
    if (!sequence(film) || !store.inProject(project, film)) throw new Refusal({ field: 'film', fix: `film is the asset id of a sequence (a Final Cut project) of ${project}.` });
    theFilm = film;
  } else {
    const uses = new Map();
    for (const r of lists.flat().map(rangeOf)) if (r && sequence(r.asset)) uses.set(r.asset, (uses.get(r.asset) ?? 0) + 1);
    for (const [asset, n] of uses) if (theFilm === null || n > uses.get(theFilm)) theFilm = asset;
  }
  const newest = (id) => {
    let p = id ? store.getPost(id) : null;
    while (p?.superseded_by) p = store.getPost(p.superseded_by);
    return p;
  };
  const place = (p, list, post) => {
    const at = newest(post)?.where?.film_t ?? null;
    const times = [at, ...list.map(rangeOf).filter((r) => r && r.asset === theFilm).map((r) => r.in?.toNumber() ?? 0)];
    for (const t of times) if (Number.isFinite(t) && (p.film_t === null || t < p.film_t)) p.film_t = t;
  };
  const loose = new Map();
  for (const b of branches) {
    if (reader.seen(b.project, b.class)) place(partOf(b.part, b.part_label, num(b.id)), b.ranges, b.post);
    if (!claimed.has(b.id)) loose.set(b.part, [...(loose.get(b.part) ?? []), b]);
  }
  const unplaced = [];
  for (const x of decisions) {
    if (!x.part || !reader.seen(x.project, x.class)) { unplaced.push(decisionChoice(x)); continue; }
    const p = partOf(x.part, x.part_label, num(x.id));
    place(p, x.options.flatMap((o) => o.media ?? []), x.post);
    p.choices.push(decisionChoice(x));
  }
  const ordered = [...parts.values()].filter((p) => partCovers(want, p.part))
    .sort((a, b) => (a.film_t === null) - (b.film_t === null) || (a.film_t ?? 0) - (b.film_t ?? 0) || a.first - b.first)
    .map(({ first, ...p }) => ({ ...p, label: p.label ?? p.part, choices: loose.has(p.part) ? [...p.choices, versionsChoice(p.part, loose.get(p.part))] : p.choices }));
  const all = want ? [] : [...unplaced, ...runChoices()];
  const choices = [...ordered.flatMap((p) => p.choices), ...all];
  const waiting = choices.filter((c) => c.status === 'open' && c.options?.length >= 2).length;
  return {
    project, ...(want ? { part: want } : {}), film: theFilm, parts: ordered, unplaced: all,
    line: `${ordered.length} part${ordered.length === 1 ? '' : 's'} in film order and ${choices.length} choice${choices.length === 1 ? '' : 's'}; ${waiting} wait${waiting === 1 ? 's' : ''} for the owner's pick.`,
  };
}

// The owner's story on the board, and the owner's pick of one option.
export function createStory({ store, previews, runner = null }) {
  function pickDraft(input, request) {
    const { project, choice, option, text, rejected, level, lock } = input ?? {};
    if (typeof choice !== 'string' || !choice) throw new Refusal({ field: 'choice', fix: 'choice is the id of a choice in the story: a decision id, or "versions:<part>".' });
    if (choice.startsWith(RUN)) {
      throw new Refusal({ field: 'choice', fix: `a run's versions are picked with the run: {"op": "run_pick", "run": "${choice.slice(RUN.length)}", "version": "<export id>"}, which ends the run.` });
    }
    const now = () => {
      const s = storyOf(store, project, { reader: OWNER_READER });
      return [...s.parts.flatMap((p) => p.choices), ...s.unplaced].find((x) => x.id === choice);
    };
    const c = now();
    if (!c) throw new Refusal({ field: 'choice', fix: `no choice ${JSON.stringify(choice)} in project ${project}: read the story (/api/board/story?project=${project}) for its choices.` }, 404);
    if (c.options.length < 2) throw new Refusal({ field: 'choice', fix: `nothing to choose between: ${choice} has one option.` }, 409);
    const once = (x) => {
      if (x?.status !== 'picked') return;
      // A reversal is at the level of what it reverses (levels.mjs).
      const { level } = store.getPrecedent(x.ruling);
      const at = level === 'work' ? '' : `, "level": "${level}"`;
      throw new Refusal({ field: 'choice', fix: `${choice} is picked already (${x.ruling}). To pick again, reverse that pick first: {"op": "precedent", "project": "${project}", "kind": "reversal", "supersedes": ["${x.ruling}"]${at}}.` }, 409);
    };
    once(c);
    if (!c.options.some((o) => o.id === option)) throw new Refusal({ field: 'option', fix: `option is one of ${c.options.map((o) => o.id).join(', ')}.` });
    if (c.options.length > MAX_COMPARED) {
      const fix = `{"op": "precedent", "project": "${project}", "kind": "pick", "branches": [up to ${MAX_COMPARED} of them, "${option}" among them], "pick": "${option}"}`;
      throw new Refusal({ field: 'choice', fix: `${choice} has ${c.options.length} versions, more than the ${MAX_COMPARED} one pick compares: pick among the ones you compared with ${fix}.` }, 409);
    }
    const d = store.precedentDraft(OWNER, project, {
      kind: 'pick', ...(c.kind === 'decision' ? { decision: c.id } : { branches: c.options.map((o) => o.id) }), pick: option,
      ...(text !== undefined ? { text } : {}), ...(rejected !== undefined ? { rejected } : {}), ...(level !== undefined ? { level } : {}), ...(lock !== undefined ? { lock } : {}),
      ...(input.class !== undefined ? { class: input.class } : {}),
    });
    // A pick after a look at the reasons names the look, for the learning record.
    const look = store.listReveals(project).filter((r) => r.choice === choice).at(-1);
    return { ...d, payload: { ...d.payload, ...(look ? { revealed: look.event } : {}), request: requestMeta(request) }, check: (earlier) => { d.check(earlier); once(now()); } };
  }
  store.ownerOp('story_pick', pickDraft);
  // The owner looks at a choice's reasons before picking: the choice and the options it holds now.
  // The session alone writes it (SESSION_KINDS).
  function revealDraft(input, request) {
    const { project, choice } = input ?? {};
    if (typeof choice !== 'string' || !choice) throw new Refusal({ field: 'choice', fix: 'choice is the id of a choice in the story: a decision id, "versions:<part>" or "run:<run>".' });
    const s = storyOf(store, project, { runner, reader: OWNER_READER });
    const c = [...s.parts.flatMap((p) => p.choices), ...s.unplaced].find((x) => x.id === choice);
    if (!c) throw new Refusal({ field: 'choice', fix: `no choice ${JSON.stringify(choice)} in project ${project}: read the story (/api/board/story?project=${project}) for its choices.` }, 404);
    const branches = c.kind === 'decision' ? c.options.map((o) => o.branch).filter(Boolean) : [];
    return { kind: 'reveal', project, ref: null, about: null, class: 'D', payload: { choice, options: c.options.map((o) => o.id), ...(branches.length ? { branches } : {}), request: requestMeta(request) } };
  }
  store.ownerOp('reveal', revealDraft);
  return {
    // The answer for one path, or undefined when the path is not this one.
    route(p, q) {
      if (p !== '/api/board/story') return undefined;
      return storyOf(store, q.get('project'), { previews, runner, part: q.get('part'), film: q.get('film'), reader: OWNER_READER });
    },
  };
}
