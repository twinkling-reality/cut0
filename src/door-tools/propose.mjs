// Door tool handlers for find, propose_many, and propose.
import { clipNumbers, numbersBeside, numbersIn } from '../clip-numbers.mjs';
import { albumCheck } from '../album-check.mjs';
import { Refusal, checkProjectId, isStr, unknownFields } from '../refusal.mjs';
import { readTime, round6, ASSET_ID } from '../records.mjs';
import { seconds, readRangeUri } from '../time.mjs';
import { GRAPH_TYPES, RECORD_LISTS } from '../door-graph.mjs';
import { reviewVersion, applyCriticHold } from '../critic.mjs';
import { BUDGET, fitFindBudget, fitList, tokensOf } from '../read-budget.mjs';
import { BEST, BESIDE } from '../footage/short.mjs';
import { LOOK_AT_THEM, NOTHING } from '../footage/looked.mjs';
import { emptiedLine } from '../footage/asked.mjs';
import { happeningsOf, happeningsSaying } from '../happenings/given.mjs';
import { piecesGiven } from '../footage/sentence.mjs';
import { problemsAt } from '../problems.mjs';
import { askInRecords, needReasons } from '../says-why.mjs';
import { clipsWhen } from '../clip-when.mjs';
import { checkShape } from '../door-filter.mjs';
import { namedLine } from '../named-clips.mjs';
import { queryRangeFacts } from '../range-facts.mjs';
import { validateStoryPlanInput, storyPlanAdvisory } from '../story-plan.mjs';
import { isRangeFactInput } from '../range-facts-store.mjs';
import { besideItsFile } from '../places.mjs';
import { offered, offeredLine } from './stories.mjs';
import { short, plural, rulesIn, tookBack, stillOpen, measuredReply, doneOf, againstVersions } from './views.mjs';

const PROPOSE_MANY_MAX = 50;
const MOST_HAPPENINGS = 5; // whose words go along with what find gives
const DIRECT_CLAIM_FIELDS = ['subject', 'asset', 'in', 'out', 'predicate', 'value', 'confidence', 'basis', 'how', 'evidence', 'supersedes', 'class'];
const DIRECT_FACT_FIELDS = ['asset', 'range', 'from_s', 'to_s', 'in', 'out', 'kind', 'label', 'value', 'raw', 'confidence', 'source', 'analyzer', 'analyzer_version', 'run', 'checked', 'note', 'class', 'supersedes'];

const ONE = {
  concepts: 'concept', decisions: 'decision', branches: 'branch', version_states: 'version state',
  links: 'link', steps: 'step', guides: 'guide', actions: 'action', setups: 'setup', payoffs: 'payoff',
  facts: 'fact', range_facts: 'range fact', fact_checks: 'fact check', lifts: 'lift', check_proposals: 'check proposal', conflicts: 'conflict', references: 'reference', scenes: 'scene change',
  threads: 'thread', prior_routes: 'prior route',
};
const MANY = { scenes: 'scene changes', version_states: 'version states', prior_routes: 'prior routes', range_facts: 'range facts', fact_checks: 'fact checks' };

// What names a thing in the footage, not a record of the story.
const FOOTAGE_TYPES = new Set(['asset', 'observation', 'fact', 'range_fact']);

// What the lines of find beside its lists take of its budget, in tokens: how many fit, what is not all given, and how to read on.
const SAID = 250;

export function createProposeTools({
  store, graph, checks, need, sameLane, env, hourAgo, boundOf, views, handed, askedFirst,
}) {
  const {
    speechAllowed, privateAllowed, heldOf, clipsTold, visible, clipNames, checkModel, resolveModel, line,
  } = views;

  const clipItems = (project, { type, only = null } = {}) => clipsTold(project, { type }).filter((x) => !only || only.has(x.id)).map((x) => ({ id: x.id, type: 'asset', uri: `cut0://asset/${x.id}`, line: `${x.type} ${x.duration ?? ''}${x.duration ? ' s' : ''} ${x.width ? `${x.width}x${x.height}` : ''} ${x.rate ? `${round6(seconds(x.rate).toNumber())} fps` : ''}`.replace(/\s+/g, ' ').trim() }));
  // Each clip handed out with its number, how long it is and when it was filmed, behind its id: put there before the answer is cut to its length.
  const withWhen = (project, list) => {
    let of = null; let numbers = null; const clip = (v) => (typeof v.asset === 'string' ? v.asset : v.type === 'asset' ? v.id : null);
    return !project ? list : list.map((v) => { const id = clip(v); if (!id) return v; of ??= clipsWhen(store, project, graph.reader()); numbers ??= clipNumbers(store, project).of; const n = numbers.get(id);
      const { id: own, asset, ...rest } = v; return { ...(own === undefined ? {} : { id: own }), ...(asset === undefined ? {} : { asset }), ...(n ? { number: n } : {}), ...of(id), ...rest }; });
  };
  function findRaw(ctx, a = {}) {
    need(ctx, 'read');
    const limit = Math.max(1, Math.min(100, Number(a.limit) || 20));
    if (a.project !== undefined) store.needProject(a.project);
    if (a.album !== undefined) {
      const beside = Object.keys(a).filter((k) => !['album', 'project', 'limit'].includes(k));
      if (!a.project || beside.length) throw new Refusal({ field: a.project ? beside[0] : 'project', fix: 'album is asked alone, with the project whose files it is compared with.' });
      return albumCheck(store, a.project, a.album, { hidden: (id) => heldOf(id) === true });
    }
    const numbers = a.project && isStr(a.text) ? numbersIn(store, a.project, a.text) : null;
    if (numbers?.asset) a = { ...a, asset: numbers.asset, text: numbers.text };
    const types = a.type ? [].concat(a.type) : undefined;
    const known = ['claim', 'observation', 'post', 'owner_words', 'asset', 'fact', 'range_fact', ...GRAPH_TYPES];
    if (types && types.some((t) => !known.includes(t))) throw new Refusal({ field: 'type', fix: `type is one of ${known.join(', ')}.` });
    let phrasings = graph.phrasingsOf(a);
    if (a.pieces !== undefined && !a.project) throw new Refusal({ field: 'project', fix: 'pieces are looked for in the footage of one film: name its project.' });
    const pieces = a.pieces === undefined ? null : piecesGiven(a.pieces);
    const said = graph.declared(a);
    const standing = a.project ? graph.standing(a.project, said) : undefined;
    let asked = isStr(a.text) ? a.text.trim() : '';
    const ofFootage = !types || types.some((t) => FOOTAGE_TYPES.has(t));
    // Who looks for laughing is told which lines end in a laugh, which no words find.
    const laughs = a.project && ofFootage ? graph.laughsFor(a.project, [asked, ...phrasings], { asset: a.asset ?? null }) : null;
    // What was written of the happenings the clips belong to, each once: how it feels, what it is good for, what comes back, the place, its moments.
    const written = (list, first = []) => { const all = a.project && ofFootage ? happeningsOf(store, a.project, graph.reader(), list.map((x) => x.asset).filter(Boolean), { most: MOST_HAPPENINGS, first }) : []; return all.length ? { happenings: all } : {}; };
    const out = (found, past = 0, left = null, first = []) => {
      // Where the footage was searched too: how much of it there was to look through, and where to look next.
      const there = a.project && asked && ofFootage ? graph.lookedFor(a.project, { asset: a.asset ?? null, said: ['speech', 'records'], found: found.length }) : null;
      const coming = !there && a.project && types && ofFootage ? graph.comingFor(a.project) : null;
      const looked = there ? { looked: there.looked, ...(found.length ? {} : { next: `${NOTHING} ${there.next}` }) } : coming ? { looked: coming } : {};
      const { items, items_left_out: cut, standing: stList, standing_left_out: stLeft, happenings } = fitFindBudget({ items: withWhen(a.project, found), ...(laughs ? { laughs } : {}), ...written(found.slice(0, limit), first) }, { standing, project: a.project, budget: BUDGET.find });
      const more = past + (cut?.count ?? 0);
      return { count: items.length, ...(more ? { more, line: `${items.length} of ${items.length + more} listed: ${cut ? 'more would be too long for one answer, so narrow the list' : 'give limit (up to 100), or narrow the list,'} for the rest.${left ? ` ${left}` : ''}` } : left ? { line: left } : {}), ...looked, ...(laughs ? { laughs } : {}), items, ...(happenings ? { happenings } : {}), ...(stList !== undefined ? { standing: stList, ...(stLeft ? { standing_left_out: stLeft } : {}) } : {}) };
    };
    let ready = false;
    // What a text found that is no shot, and the clips it names.
    let beside = []; let named = [];
    const inFootage = () => {
      // One thing said in several ways. What is asked for by its type, or the footage where no type or one of
      // footage is named, is in items; the other of the two stands beside it under its own name.
      const own = types?.filter((t) => !FOOTAGE_TYPES.has(t));
      const records = graph.search({ text: asked, phrasings: phrasings.length || asked ? phrasings : pieces.filter((p) => typeof p.value === 'string').map((p) => p.value), project: a.project, scene: said.scene, topics: said.topics, types: own, limit, show: (h) => line(h, true) });
      if (!a.project) {
        const footage = { looked: 'No footage was searched: it is searched in one film at a time, so name a project.' };
        return types && !own.length ? { count: 0, ...footage, items: [], records: records.slice(0, BESIDE.records) } : { ...out(records, 0, graph.notShared(['records'])), ...footage };
      }
      const time = (t) => (t === undefined || t === null ? NaN : Number(readTime(t)?.toNumber()));
      const within = a.asset ? [time(a.in), time(a.out)] : [];
      const question = [a.project, asked ? [asked, ...phrasings] : phrasings, { asset: a.asset ?? null, within: within.length && within.every(Number.isFinite) ? within : null, pieces: a.pieces ?? null }];
      const first = ready ? graph.picturesFirst(...question) : graph.shotsReady(...question); ready = true;
      if (first) return first.then(inFootage);
      const shots = graph.shotsFor(...question);
      const typed = withWhen(a.project, shots.matches.map((m) => ({ type: 'shot', ...m })));
      if (own?.length) return { ...out(records, 0, graph.leftOut(a.project, own)), looked: shots.looked, shots: typed.slice(0, BESIDE.shots), ...written(typed.slice(0, BESIDE.shots)) };
      const theirs = [...beside, ...records.filter((r) => !beside.some((b) => b.id === r.id))]; const listing = theirs.slice(0, Math.max(BESIDE.records, Math.min(beside.length, limit)));
      // The shots go before them where both would be too long for one answer.
      const told = fitList({ records: listing }, 'records', BUDGET.find * (typed.length ? 0.3 : 0.6)).records;
      const byName = withWhen(a.project, named.filter((n) => !typed.some((t) => t.asset === n.asset)));
      const { items, items_left_out: cut, ...others } = fitFindBudget({ items: [...byName, ...typed].slice(0, a.limit === undefined ? BEST : limit), ...(shots.near ? { near: withWhen(a.project, shots.near) } : {}), ...written(typed.slice(0, a.limit === undefined ? BEST : limit)), records: told, ...(laughs ? { laughs } : {}) }, { standing, project: a.project, budget: BUDGET.find - SAID - tokensOf({ looked: shots.looked, asked: shots.asked ?? null }) });
      const { total_clips: all, near, near_clips: some } = shots;
      const part = near ? `${plural(some, 'clip')} ${some === 1 ? 'has' : 'have'} a part of it: near holds the best, each with what it lacks.` : null;
      const fit = !all && byName.length ? `${plural(byName.length, 'clip')} by name.${part ? ` ${part}` : ''}` : !all ? `${near ? `Nothing fits all of it, which does not say that there is none. ${part}` : NOTHING}${shots.asked?.emptied_by ? ` ${emptiedLine(shots.asked)}` : ''}` : `${plural(all, 'clip')} ${all === 1 ? 'fits' : 'fit'}, best first.${part ? ` ${part}` : ''}`;
      const [alone, never] = [true, false].map((seen) => (shots.asked?.could_not_use ?? []).filter((x) => !!x.pictures === seen).map((x) => `"${x.said}"`).join(', '));
      const not = `${never ? ` Without ${never}, which could not be looked for.` : ''}${alone ? ` ${alone}: looked for in the pictures alone, and what looks most like it stands first.` : ''}`;
      const words = beside.length ? ` ${beside.length < limit ? plural(beside.length, 'record') : `At least ${beside.length} records`} ${beside.length === 1 ? 'has' : 'have'} all of these words: records begins with them.` : '';
      const rest = all > items.length ? ` ${items.length} given: ${cut ? 'more would be too long for one answer' : 'limit (up to 100) gives more'}.` : '';
      const how = [...(items.length ? [`One shot with every measure: cut0://range/<asset>/<from_s>-<to_s>; with its words, sounds and movement on one clock: ?view=clock after it. All that was filmed around it: cut0://happenings/${a.project}/<id of its happening>. With a shell, straight to a clip and its stills: cut0 kit look . --clip <number>.`] : []), ...(theirs.length > told.length ? ['More of the records: name their type.'] : [])].join(' ');
      return {
        count: items.length, ...(all > items.length ? { more: all - items.length } : {}), line: `${fit}${not}${shots.short_events ? ` ${shots.short_events}` : ''}${rest}${words}`, looked: shots.looked, ...(shots.asked ? { asked: shots.asked } : {}),
        ...(shots.short_events ? { next: LOOK_AT_THEM } : all ? {} : { next: graph.lookedFor(a.project, { asset: a.asset ?? null, ways: phrasings.length }).next }), items, ...(how ? { how } : {}), ...others,
      };
    };
    if (numbers?.clips) return out(clipItems(a.project, { only: new Set(numbers.clips) }).slice(0, limit), Math.max(0, numbers.clips.length - limit));
    if (phrasings.length || pieces) return inFootage();
    if (types?.length === 1 && (types[0] === 'fact' || types[0] === 'range_fact')) {
      if (!a.project) throw new Refusal({ field: 'project', fix: 'give project to search or list range facts, e.g. {"project": "demo", "type": "fact"}.' });
      const fromS = a.in !== undefined && a.in !== null ? Number(readTime(a.in)?.toNumber()) : null;
      const toS = a.out !== undefined && a.out !== null ? Number(readTime(a.out)?.toNumber()) : null;
      const res = queryRangeFacts(
        store,
        a.project,
        {
          asset: a.asset ?? null,
          kind: a.kind ?? null,
          label: a.label ?? null,
          q: isStr(a.text) ? a.text : null,
          source: a.source ?? null,
          checked: a.checked ?? a.status ?? null,
          from_s: Number.isFinite(fromS) ? fromS : null,
          to_s: Number.isFinite(toS) ? toS : null,
          limit,
        },
        {
          owner: false,
          seen: (p, cls) => privateAllowed(cls, p),
          speechSeen: (p, cls) => speechAllowed(cls, p),
          shown: visible,
          lane: ctx.lane,
        },
        { bound: boundOf(ctx) },
      );
      const mapped = res.facts.map((f) => ({
        id: f.id,
        type: 'range_fact',
        uri: f.id.startsWith('rf') ? `cut0://fact/${f.id}` : f.subject,
        subject: f.subject,
        asset: f.asset,
        from_s: f.from_s,
        to_s: f.to_s,
        kind: f.kind,
        label: f.label,
        source: f.source,
        checked: f.checked,
        line: `${f.kind}${f.label ? ` (${short(f.label, 60)})` : ''} on ${f.asset} ${f.from_s}-${f.to_s} s (${f.source}, ${f.checked})`,
      }));
      return out(mapped, 0, graph.leftOut(a.project, types, a.kind));
    }
    if (isStr(a.text)) {
      const among = types?.some((t) => t !== 'asset') ? types.filter((t) => t !== 'asset') : undefined;
      const hits = graph.shownHits({ text: a.text, project: a.project, types: among, classes: ['D'].filter(graph.allows), privateTypes: a.project ? graph.privateTypes(a.project) : [] }, limit, (h) => {
        if (a.asset && h.asset !== a.asset) return null;
        const l = line(h, true);
        return l && (!a.status || l.status === a.status) ? l : null;
      });
      // Of a film, with no type named, footage is looked for: the shots as for a phrasing, which need not have every word. What else has
      // the words, a post or a plan or a label, stands apart from them. A clip by the name of its file is one of the shots.
      const says = a.project && ofFootage && !a.asset ? happeningsSaying(store, a.project, graph.reader(), asked) : [];
      if (a.project && !types && !a.asset && (hits.some((h) => h.type !== 'asset') || says.length || /\S\s+\S/.test(asked))) {
        beside = hits.filter((h) => h.type !== 'asset'); named = hits.filter((h) => h.type === 'asset'); [phrasings, asked] = [[asked], '']; return inFootage();
      }
      return out(hits, 0, graph.leftOut(a.project, among), says);
    }
    let items = [];
    if (!a.project) throw new Refusal({ field: 'text', fix: 'give text to search for, or a project and a type to list, e.g. {"project": "demo", "type": "asset"}.' });
    const t = types?.[0] ?? 'asset';
    const overlap = a.asset && a.in !== undefined && a.out !== undefined ? [Number(readTime(a.in)?.toNumber()), Number(readTime(a.out)?.toNumber())] : undefined;
    if (t === 'asset') items = clipItems(a.project, { type: a.kind });
    if (t === 'claim') items = store.listClaims({ project: a.project, asset: a.asset, predicate: a.predicate, status: a.status, author: a.author, overlap }).map((c) => line({ type: 'claim', ref: c.id })).filter(Boolean);
    if (t === 'observation') items = store.listObservations({ project: a.project, asset: a.asset, prefix: a.name, overlap }).map((o) => line({ type: 'observation', ref: o.id })).filter(Boolean);
    if (t === 'post') items = store.listPosts({ project: a.project, lane: a.lane }).map((p) => line({ type: 'post', ref: p.id }));
    if (t === 'owner_words') items = store.listOwnerWords({ project: a.project, asset: a.asset }).map((w) => line({ type: 'owner_words', ref: w.id, project: a.project })).filter(Boolean);
    if (GRAPH_TYPES.includes(t)) items = graph.list(t, { project: a.project, scene: said.scene, status: a.status, kind: a.kind, decision: a.decision, branch: a.branch });
    // The rules that reach the part named come with the list, so what is kept back of them is said too.
    return out(items.slice(0, limit), Math.max(0, items.length - limit), graph.leftOut(a.project, [t, ...(standing ? ['precedent'] : [])]));
  }

  function find(ctx, a = {}) {
    const r = findRaw(ctx, a);
    // What they kept for all their films (loved.mjs) stands beside what was found, where the words ask for such a thing.
    const liked = a.type && [].concat(a.type).every((t) => FOOTAGE_TYPES.has(t)) ? [] : graph.loved([a.text, ...(Array.isArray(a.phrasings) ? a.phrasings : [])].filter(isStr), a.project ?? null);
    const say = (x) => ({ ...askedFirst(a.project, numbersBeside(store, a.project, 'find', x)), ...(liked.length ? { liked } : {}) });
    return typeof r?.then === 'function' ? r.then(say) : say(r);
  }

  function propose_many(ctx, a = {}) {
    const b = need(ctx, 'propose');
    sameLane(ctx, a);
    const bad = unknownFields(a, ['project', 'model', 'scene', 'topics', 'items', 'lane'], { what: 'propose_many' });
    if (bad.length) throw new Refusal(bad);
    checkProjectId(a.project, 'project');
    store.needProject(a.project);
    if (!Array.isArray(a.items) || a.items.length < 1 || a.items.length > PROPOSE_MANY_MAX) {
      throw new Refusal({ field: 'items', fix: `items must be a list of 1 to ${PROPOSE_MANY_MAX} proposal objects.` });
    }
    const recordListKeys = Object.keys(RECORD_LISTS);
    const bundleAllowed = ['scene', 'topics', 'claims', ...recordListKeys];
    // A claim or a label stands by itself: one that is wrong is given back with its reason, and the others are written. The records of
    // a bundle belong together, and what is held back or not this lane's to write is no slip of the pen: those refuse the whole call.
    const alone = (item) => !!item && typeof item === 'object' && !Array.isArray(item) && item.claims === undefined && !recordListKeys.some((k) => item[k] !== undefined);
    const wrong = new Map(); // the number of an item: { problems, status }
    const giveBack = (i, e) => {
      if (!(e instanceof Refusal) || [403, 429].includes(e.status) || !alone(a.items[i])) throw e;
      wrong.set(i, { problems: e.problems, status: e.status });
    };
    const taken = a.items.map((item, i) => {
      if (!item || typeof item !== 'object' || Array.isArray(item)) return { i, input: item, named: [], already: new Map() };
      try {
        const t = { i, ...clipNames.take(a.project, item, { mayAsk: graph.ofFilm(ctx.lane, a.project), item: `items[${i}]` }) };
        checkShape(t.input, `items[${i}]`);
        return t;
      } catch (e) { giveBack(i, e); return null; }
    }).filter(Boolean);
    // A version cut0 has from its file is not added once more; an item that was nothing else is done.
    const items = taken.filter((t) => !(t.already.size && !Object.keys(t.input).some((k) => !['scene', 'topics'].includes(k))));
    if (!items.length && !wrong.size) { const all = taken.flatMap((t) => t.named); return { project: a.project, items_count: taken.length, committed: 0, ids: [], named: all, line: namedLine(all) }; }
    // What is written, and the number of the item each is of, null for one of a bundle.
    let allClaims = []; let claimsOf = [];
    const mergedLists = {}; const listsOf = {};
    const addClaim = (c, i = null) => { allClaims.push(c); claimsOf.push(i); };
    const addListItem = (k, v, i = null) => { (mergedLists[k] ??= []).push(v); (listsOf[k] ??= []).push(i); };

    const checkHeldRef = (assetId, inVal, outVal, field) => {
      if (typeof assetId !== 'string' || !ASSET_ID.test(assetId)) return;
      const hold = heldOf(assetId);
      if (!hold) return;
      const lo = inVal !== undefined && inVal !== null ? (readTime(inVal)?.toNumber() ?? null) : null;
      const hi = outVal !== undefined && outVal !== null ? (readTime(outVal)?.toNumber() ?? null) : null;
      if (!visible({ asset: assetId, in_s: lo, out_s: hi })) {
        throw new Refusal({ field, fix: `${assetId} is held by the owner; proposals on held media are not allowed.` }, 403);
      }
    };

    const checkClaimHold = (c, field) => {
      const sub = c?.subject;
      if (typeof sub === 'string') {
        const m = /^cut0:\/\/asset\/(a[0-9a-f]{16})$/.exec(sub);
        if (m) checkHeldRef(m[1], null, null, field);
        const r = readRangeUri(sub);
        if (r) checkHeldRef(r.asset, r.in, r.out, field);
      } else if (sub && typeof sub === 'object' && !Array.isArray(sub) && sub.asset) {
        checkHeldRef(sub.asset, sub.in, sub.out, field);
      }
    };

    const checkFactHold = (f, field) => {
      let assetId = f?.asset ?? null;
      let inVal = f?.from_s ?? f?.in ?? null;
      let outVal = f?.to_s ?? f?.out ?? null;
      if (typeof f?.range === 'string') {
        const r = readRangeUri(f.range.trim());
        if (r) { assetId = assetId ?? r.asset; inVal = inVal ?? r.in; outVal = outVal ?? r.out; }
      } else if (f?.range && typeof f.range === 'object') {
        assetId = assetId ?? f.range.asset;
        inVal = inVal ?? f.range.from_s ?? f.range.in;
        outVal = outVal ?? f.range.to_s ?? f.range.out;
      }
      if (assetId) checkHeldRef(assetId, inVal, outVal, field);
    };

    const sort = (item, i) => {
      const pf = `items[${i}]`;
      if (!item || typeof item !== 'object' || Array.isArray(item)) {
        throw new Refusal({ field: pf, fix: `${pf} must be a claim, clip label / range fact, or proposal bundle object.` });
      }
      const hasBundleKey = item.claims !== undefined || recordListKeys.some((k) => item[k] !== undefined);
      if (hasBundleKey) {
        const badItem = unknownFields(item, bundleAllowed, { prefix: pf, what: 'a proposal item' });
        if (badItem.length) throw new Refusal(badItem);
        if (item.claims !== undefined) {
          if (!Array.isArray(item.claims) || !item.claims.length) {
            throw new Refusal({ field: `${pf}.claims`, fix: 'claims must be a non-empty list.' });
          }
          item.claims.forEach((c, ci) => { checkClaimHold(c, `${pf}.claims[${ci}]`); addClaim(c); });
        }
        for (const k of recordListKeys) {
          if (item[k] === undefined) continue;
          if (!Array.isArray(item[k]) || !item[k].length) {
            throw new Refusal({ field: `${pf}.${k}`, fix: `${k} must be a non-empty list.` });
          }
          for (let j = 0; j < item[k].length; j++) {
            if (k === 'range_facts' || (k === 'facts' && isRangeFactInput(item[k][j]))) {
              checkFactHold(item[k][j], `${pf}.${k}[${j}]`);
            }
            addListItem(k, item[k][j]);
          }
        }
      } else if (item.predicate !== undefined) {
        const badItem = unknownFields(item, DIRECT_CLAIM_FIELDS, { prefix: pf, what: 'a claim item' });
        if (badItem.length) throw new Refusal(badItem);
        const claim = { ...item };
        if (claim.subject === undefined && typeof claim.asset === 'string') {
          claim.subject = claim.in !== undefined || claim.out !== undefined
            ? { asset: claim.asset, ...(claim.in !== undefined ? { in: claim.in } : {}), ...(claim.out !== undefined ? { out: claim.out } : {}) }
            : `cut0://asset/${claim.asset}`;
          delete claim.asset;
          delete claim.in;
          delete claim.out;
        }
        checkClaimHold(claim, pf);
        addClaim(claim, i);
      } else if (item.asset !== undefined || item.range !== undefined || item.label !== undefined || item.kind !== undefined) {
        const badItem = unknownFields(item, DIRECT_FACT_FIELDS, { prefix: pf, what: 'a clip label or range fact item' });
        if (badItem.length) throw new Refusal(badItem);
        const fact = { ...item, kind: item.kind ?? 'label' };
        checkFactHold(fact, pf);
        addListItem('range_facts', fact, i);
      } else {
        throw new Refusal({ field: pf, fix: `${pf} must specify a claim (subject + predicate + value), a clip label / range fact (asset + from_s/to_s + kind/label), or a proposal bundle (claims / range_facts / branches / etc.).` });
      }
    };
    for (const { i, input } of items) { try { sort(input, i); } catch (e) { giveBack(i, e); } }
    const refuseAll = () => { throw new Refusal([...wrong.values()].flatMap((x) => x.problems), [...wrong.values()][0].status); };

    let listKeys = Object.keys(mergedLists);
    const count = () => allClaims.length + listKeys.reduce((s, k) => s + mergedLists[k].length, 0);
    let totalCount = count();
    if (totalCount === 0 && wrong.size) refuseAll();
    if (totalCount === 0) throw new Refusal({ field: 'items', fix: 'items must contain at least one claim or record to propose.' });
    if (allClaims.length > 500 || totalCount > 500) {
      throw new Refusal({ field: 'items', fix: `propose_many accepts up to 500 total claims/records across up to ${PROPOSE_MANY_MAX} items (got ${totalCount}).` });
    }
    const used = store.countSince(ctx.lane, ['claim', 'project_premise', 'story_plan', 'story_way', 'agent_ask_reply', ...Object.values(RECORD_LISTS)], hourAgo());
    if (used + totalCount > b.claims_per_hour) {
      throw new Refusal({ field: 'budget', fix: `${ctx.lane} proposed ${used} claims and records in the last hour; the budget is ${b.claims_per_hour}.` }, 429);
    }

    const explicitModel = checkModel(a.model);
    const who = env({ ...ctx, model: explicitModel ?? ctx.model });
    const said = graph.declared(a);
    const write = () => store.atomic(() => {
      const outIds = allClaims.length ? store.propose(who, a.project, allClaims) : [];
      const outRecords = listKeys.length ? graph.writeLists(who, a.project, { project: a.project, ...mergedLists }, listKeys) : {};
      needReasons(store, a.project, mergedLists.branches);
      return { ids: outIds, records: outRecords };
    });
    // The items a refusal is about, taken out; it goes up where it is about more than single claims and labels.
    const takeOut = (e) => {
      if (!(e instanceof Refusal)) throw e;
      const of = new Map();
      for (const p of e.problems) {
        const [, list, n, rest] = /^(claims|range_facts)\[(\d+)\](.*)$/.exec(p.field ?? '') ?? [];
        const i = list === 'claims' ? claimsOf[n] : listsOf.range_facts?.[n];
        if (i === undefined || i === null) throw e;
        of.set(i, [...of.get(i) ?? [], { ...p, field: `items[${i}]${rest}` }]);
      }
      if (!of.size) throw e;
      for (const [i, problems] of of) giveBack(i, new Refusal(problems, e.status));
      const stays = (list) => (_, n) => !of.has(list[n]);
      allClaims = allClaims.filter(stays(claimsOf)); claimsOf = claimsOf.filter((i) => !of.has(i));
      if (mergedLists.range_facts) {
        mergedLists.range_facts = mergedLists.range_facts.filter(stays(listsOf.range_facts)); listsOf.range_facts = listsOf.range_facts.filter((i) => !of.has(i));
        if (!mergedLists.range_facts.length) delete mergedLists.range_facts;
      }
      listKeys = Object.keys(mergedLists); totalCount = count();
      if (!totalCount) refuseAll();
    };
    let written = null;
    while (!written) { try { written = write(); } catch (e) { takeOut(e); } }
    const { ids, records } = written;
    const named = taken.filter((t) => !wrong.has(t.i)).flatMap((t) => t.named);
    const leftOut = [...wrong].sort(([x], [y]) => x - y).map(([i, x]) => ({ item: i, problems: x.problems.map(({ field, fix }) => ({ field, fix })) }));
    const tookItems = items.length - items.filter((t) => wrong.has(t.i)).length;
    const standing = graph.standing(a.project, said);
    const checked = checks.run(a.project, checks.rangesOf(ids, records));
    const measured = measuredReply(store, a.project, graph.reader(), records);
    const planAdv = records.branches?.length ? storyPlanAdvisory(store, a.project, { reader: graph.reader() }) : null;
    const against = againstVersions(store, a.project, records.branches, graph.reader());
    const counts = [
      ...(ids.length ? [`${ids.length} claim${ids.length === 1 ? '' : 's'} (${ids.slice(0, 5).join(', ')}${ids.length > 5 ? ', ...' : ''})`] : []),
      ...Object.entries(records).filter(([k]) => k !== 'actions_skipped' && k !== 'withdraw').map(([k, v]) => `${v.length} ${v.length === 1 ? ONE[k] : MANY[k] ?? k}`),
    ];
    return {
      project: a.project,
      items_count: tookItems,
      committed: totalCount,
      ids,
      ...(leftOut.length ? { left_out: leftOut } : {}),
      ...(listKeys.length ? { records } : {}),
      ...handed(ctx, a.project, records),
      ...(named.length ? { named } : {}),
      ...rulesIn(standing),
      ...(checked.checks && checked.ranges ? { checks: checked } : {}),
      ...(planAdv ? { advisories: [planAdv] } : {}),
      ...against.reply,
      ...measured.reply,
      line: records.withdraw && !counts.length ? tookBack(records).trim() : `${tookBack(records)}Proposed ${counts.join(', ') || 'nothing new'} across ${tookItems} item${tookItems === 1 ? '' : 's'} in ${a.project}.${leftOut.length ? ` Not written: ${leftOut.length} of ${a.items.length}, each with its reason in left_out. Put ${leftOut.length === 1 ? 'it' : 'them'} right and send ${leftOut.length === 1 ? 'it' : 'them'} alone.` : ''}${named.length ? ` ${namedLine(named)}` : ''}${checks.line(checked)}${measured.line}${planAdv ? ` Advisory: ${planAdv.message}` : ''}${against.line}${askInRecords(store, a.project, doneOf(mergedLists.version_states), ctx.lane)}`,
    };
  }

  function propose(ctx, a = {}) {
    const b = need(ctx, 'propose');
    sameLane(ctx, a);
    const bad = unknownFields(a, ['project', 'model', 'scene', 'topics', 'claims', 'premise', 'story_plan', 'stories', 'answers_asks', ...Object.keys(RECORD_LISTS), 'lane'], { what: 'propose', skip: ['part'] });
    if (bad.length) throw new Refusal(bad);
    const { input, named, already } = clipNames.take(a.project, a, { mayAsk: graph.ofFilm(ctx.lane, a.project) });
    a = input;
    if (already.size && !['claims', 'premise', 'story_plan', 'stories', 'answers_asks', ...Object.keys(RECORD_LISTS)].some((k) => a[k] !== undefined)) return { ids: [], named, line: namedLine(named) };
    const lists = graph.listsIn(a);
    const said = graph.declared(a);
    const hasPremise = a.premise !== undefined;
    const hasStoryPlan = a.story_plan !== undefined;
    const hasAsks = a.answers_asks !== undefined;
    const stories = offered(store, a, { reader: graph.reader(), lane: ctx.lane });
    if (a.claims === undefined && !lists.length && !hasPremise && !hasStoryPlan && !stories && !hasAsks) throw new Refusal({ field: 'claims', fix: `add claims, premise, story_plan, stories, answers_asks, or one of ${Object.keys(RECORD_LISTS).join(', ')}: each a list of records.` });
    const n = (Array.isArray(a.claims) ? a.claims.length : 0) + (hasPremise ? 1 : 0) + (hasStoryPlan ? 1 : 0) + (stories?.n ?? 0) + (hasAsks ? 1 : 0) + lists.reduce((s, k) => s + a[k].length, 0);
    const used = store.countSince(ctx.lane, ['claim', 'project_premise', 'story_plan', 'story_way', 'agent_ask_reply', ...Object.values(RECORD_LISTS)], hourAgo());
    if (used + n > b.claims_per_hour) throw new Refusal({ field: 'budget', fix: `${ctx.lane} proposed ${used} claims and records in the last hour; the budget is ${b.claims_per_hour}.` }, 429);
    if (Array.isArray(a.claims)) checkShape(a.claims, 'claims');
    if (hasPremise) checkShape(a.premise, 'premise');
    let cleanStoryPlan = null;
    if (hasStoryPlan) {
      checkShape(a.story_plan, 'story_plan');
      cleanStoryPlan = validateStoryPlanInput(a.story_plan, { store, project: a.project });
    }
    for (const k of lists) checkShape(k === 'references' ? a[k].map(besideItsFile) : a[k], k);
    const explicitModel = checkModel(a.model);
    const answerModel = resolveModel(ctx, explicitModel);
    const who = env({ ...ctx, model: explicitModel ?? ctx.model });
    const { ids, records, premiseRecorded, storyPlanRecorded, storiesMade, asksAnswered } = store.atomic(() => {
      const outIds = a.claims !== undefined ? store.propose(who, a.project, a.claims) : [];
      const outRecords = lists.length ? graph.writeLists(who, a.project, a, lists) : {};
      needReasons(store, a.project, a.branches);
      let prem = null;
      if (hasPremise) {
        const ev = store.setProjectPremise(who, a.project, a.premise);
        prem = ev.id;
      }
      let sp = null;
      if (cleanStoryPlan) {
        const ev = store.setStoryPlan(who, a.project, cleanStoryPlan);
        sp = ev.id;
      }
      const made = stories?.write(who) ?? null;
      let answered = null;
      if (hasAsks) {
        const linkedRef = outRecords.branches?.[0] ?? outRecords.version_states?.[0] ?? outRecords.decisions?.[0] ?? outIds[0] ?? made?.[0]?.story ?? null;
        const ev = store.answerAsks(who, a.project, a.answers_asks, { ref: linkedRef, model: answerModel });
        answered = ev.id;
      }
      return { ids: outIds, records: outRecords, premiseRecorded: prem, storyPlanRecorded: sp, storiesMade: made, asksAnswered: answered };
    });
    const standing = graph.standing(a.project, said);
    const checked = checks.run(a.project, checks.rangesOf(ids, records));
    const measured = measuredReply(store, a.project, graph.reader(), records);
    const planAdv = records.branches?.length ? storyPlanAdvisory(store, a.project, { reader: graph.reader() }) : null;
    const against = againstVersions(store, a.project, records.branches, graph.reader());
    const open = hasAsks ? stillOpen(store, a.answers_asks) : null;
    let criticHolds = null;
    if (records.branches?.length && store.settingsOf(a.project)['run.critic'] === true) {
      criticHolds = [];
      for (let i = 0; i < records.branches.length; i++) {
        const bid = records.branches[i];
        const srcBr = Array.isArray(a.branches) ? a.branches[i] : null;
        if (srcBr?.held !== undefined && srcBr?.held !== null) continue;
        const br = store.getBranch(bid);
        if (!br?.ranges?.length) continue;
        try {
          const rev = reviewVersion(store, a.project, bid);
          if (rev.verdict === 'hold') {
            const applied = applyCriticHold(store, a.project, bid, rev);
            if (applied.held) criticHolds.push({ branch: bid, verdict: 'hold', reason: rev.reason, blocking: rev.blocking, findings: rev.findings });
          }
        } catch { /* ignore unmeasurable branches */ }
      }
      if (!criticHolds.length) criticHolds = null;
    }
    const counts = [
      ...(ids.length ? [`${ids.length} claim${ids.length === 1 ? '' : 's'} (${ids.slice(0, 5).join(', ')}${ids.length > 5 ? ', ...' : ''})`] : []),
      ...(premiseRecorded ? ['film premise'] : []),
      ...(storyPlanRecorded ? ['story and songs plan'] : []),
      ...(storiesMade ? offeredLine(storiesMade) : []),
      ...(asksAnswered ? ['ask reply'] : []),
      ...Object.entries(records).filter(([k]) => k !== 'actions_skipped' && k !== 'withdraw').map(([k, v]) => `${v.length} ${v.length === 1 ? ONE[k] : MANY[k] ?? k}`),
    ];
    return {
      ids, ...(lists.length ? { records } : {}), ...(named.length ? { named } : {}), ...handed(ctx, a.project, records), ...(premiseRecorded ? { premise_event: premiseRecorded } : {}), ...(storyPlanRecorded ? { story_plan_event: storyPlanRecorded } : {}), ...(storiesMade ? { stories: storiesMade } : {}), ...(asksAnswered ? { ask_reply_event: asksAnswered } : {}), ...rulesIn(standing), ...(checked.checks && checked.ranges ? { checks: checked } : {}), ...(criticHolds ? { critic: criticHolds } : {}), ...(records.branches?.length ? { problems: records.branches.map((id) => problemsAt(a.project, id)) } : {}), ...(planAdv ? { advisories: [planAdv] } : {}), ...against.reply, ...measured.reply, ...(open ? { asks_open: open.asks } : {}),
      line: records.withdraw && !counts.length ? tookBack(records).trim() : `${tookBack(records)}Proposed ${counts.join(', ') || 'nothing new'} in ${a.project}.${named.length ? ` ${namedLine(named)}` : ''} The owner's verdicts and rulings come back in board_inbox.${standing?.list.length ? ` Follow the ${standing.list.length} standing precedent${standing.list.length === 1 ? '' : 's'} listed for this scene and its topics.${standing.left ? ` ${standing.left.line}` : ''}` : ''}${checks.line(checked)}${criticHolds ? ` Critic held back ${criticHolds.map((h) => h.branch).join(', ')}.` : ''}${measured.line}${planAdv ? ` Advisory: ${planAdv.message}` : ''}${against.line}${records.branches?.length ? ` What is wrong with ${records.branches.length === 1 ? 'it' : 'each'}, in one list: read ${problemsAt(a.project, records.branches.length === 1 ? records.branches[0] : '<version>')}.` : ''}${askInRecords(store, a.project, doneOf(a.version_states), ctx.lane)}${open?.line ?? ''}`,
    };
  }

  return { find, propose_many, propose };
}
