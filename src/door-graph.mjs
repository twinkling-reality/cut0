// Story records through the door: decisions, the owner's precedents, branch versions of a scene,
// concepts and their links, and the build log (steps, actions, guides). Agents add them with
// propose, search them with find (one phrasing or several, with topics), read them by address, and
// get the owner's standing precedents pushed to them whenever a call names a scene or topics (brief,
// propose, find and board_post): searching alone misses the general rules.
//
// Nothing here widens what the owner said: each precedent goes out with its own scope (one item, a
// kind of item, or a standing rule), its words marked verbatim or paraphrase, and its status
// (standing, open, superseded, reversed); replaced ones come after what replaced them. Sources are
// quoted by text and file; the line is found when the source is shown. The door's filters apply:
// class P only when the owner turns on share.private for the project, nothing about held media.
import { withAskedOut } from './asks-out.mjs';
import { keepOutSaid } from './keep-out.mjs';
import { readRangeUri } from './time.mjs';
import fs from 'node:fs';
import { limitsRead } from './limits.mjs';
import path from 'node:path';
import { AsyncLocalStorage } from 'node:async_hooks';
import { Refusal, isStr, unknownFields, didYouMean } from './refusal.mjs';
import { skillParts, skillText } from './skill-parts.mjs';
import { ASSET_ID, readTime } from './records.mjs';
import { recordUnderHold } from './holds.mjs';
import { inside } from './media.mjs';
import { HELD, PRIVATE } from './graph.mjs';
import { FILM } from './scenes.mjs';
import { proposeScene } from './scene-plan.mjs';
import { SLUG, TURNED_DOWN, topicOf } from './graph/schema.mjs';
import { threadChange } from './threads.mjs';
import { priorRouteChange } from './prior-routes.mjs';
import { checkScope, scopeOf, writeScopeOf } from './scene-work.mjs';
import { heard, heardKey, hears, within } from './own-film.mjs';
import { filmChoices, sceneRanges } from './first-cut.mjs';
import { compareVersions } from './compare.mjs';
import { continuityOf, continuitySummary, checkLoudnessThreshold } from './continuity.mjs';
import { projectRepeats } from './repeat-finder.mjs';
import { readSentLedger, repliesByNote, sentMark } from './sent-films.mjs';
import { placeOfNote } from './film-notes.mjs';
import { saidOnly } from './kept-in-film.mjs';
import { stretchesOf } from './stretches.mjs';
import { compareProjectSent } from './sent-compare.mjs';
import { readStoriesAt } from './door-tools/stories.mjs';
import { askedAt, askedAtWords } from './stories.mjs';
import { readStoryPlan } from './story-plan.mjs';
import { rankMoments, parseMomentsQuery } from './moments.mjs';
import { seenTold } from './happenings.mjs';
import { parseSecondsQuery, tellSeconds } from './clip-seconds-told.mjs';
import { withEvening } from './happenings/evening.mjs';
import { happeningsOf } from './happenings/given.mjs';
import { parsePairs, tellPairs } from './pairs.mjs';
import { parseLinks, tellLinks } from './story-links.mjs';
import { parseTurns, tellTurns } from './moments-told.mjs';
import { projectCoverage, parseCoverageQuery } from './coverage.mjs';
import { projectCopies, parseCopiesQuery } from './copies.mjs';
import { projectLedger, parseLedgerQuery } from './ledger.mjs';
import { shotsOfVersion, parseShotsQuery } from './shots.mjs';
import { askPoints } from './ask-techniques.mjs';
import { readExportChecks, parseExportChecksQuery, followMovies } from './export-checks.mjs';
import { peoplePerMoment, parsePeopleMomentsQuery } from './people-moments.mjs';
import { speechMetaOfProject, parseSpeechMetaQuery } from './speech-meta.mjs';
import { fusionOfProject, parseFusionQuery } from './signal-fusion.mjs';
import { projectFlagProposals, parseFlagsQuery } from './flag-proposals.mjs';
import { projectPlaces, parsePlacesQuery } from './places-infer.mjs';
import { placesNamed } from './places-named.mjs';
import { projectSongMaps, parseSongMapsQuery } from './song-maps.mjs';
import { editTableOfVersion, parseEditTableQuery } from './edit-table.mjs';
import { evaluateTasteRules, parseTasteQuery } from './taste-rules.mjs';
import { versionResultsOf } from './version-results.mjs';
import { firstOf } from './read-parts.mjs';
import { BEST, BESIDE, IN_LINES } from './footage/short.mjs';
import { MORE_COME, NOTHING } from './footage/looked.mjs';
import { findingClips } from './kit/files-in.mjs';
import { problemsOfCut, songChangesOf } from './problems-cut.mjs';
import { cutUsed } from './work-folders/edit-names.mjs';
import { problemsOf, problemsForAgent, problemsAt } from './problems.mjs';
import { askMap } from './ask-map.mjs';
import { askTool } from './tool-list.mjs';
import { FULL_TOOLS } from './mcp.mjs';
import { BUDGET, storyForAgent, briefForAgent, factsForAgent, analyzersForAgent, continuityForAgent, actsForAgent, learningForAgent, placesForAgent, presenceForAgent, peopleForAgent } from './read-budget.mjs';
import { keepsOf, keepsLine } from './keeps.mjs';
import { actsOf } from './acts.mjs';
import { ruleHistoryOf } from './rule-history.mjs';
import { actIn, lengthsOf, restsOn } from './act-records.mjs';
import { readbackProjectVersion, parseReadbackQuery } from './fcp/readback.mjs';
import { readMovieCompare } from './movie-compare.mjs';
import { resolveTimecode } from './resolve.mjs';
import { projectReferences } from './reference-metrics.mjs';
import { reviewVersion } from './critic.mjs';
import { facesOfProject } from './faces.mjs';
import { addressOf, passagesFor, songAsked, songsFor, songsTold, songTold, twoFor } from './door-tools/song.mjs';
import { fitsAsked, fitsTold } from './door-tools/fits.mjs';
import { happeningsForAgent } from './door-tools/happenings.mjs';
import { askedOf, whereElse } from './where-else.mjs';
import { assembleBeatFit, parseAssembleQuery } from './assemble.mjs';
import { explainFilm } from './explain.mjs';
import { isRangeFactInput } from './range-facts-store.mjs';
import { queryRangeFacts, parseFactsQuery, briefVerifiedFacts } from './range-facts.mjs';
import { lookUp, wantedOf, withPictureWords } from './footage/picture-words.mjs';
import { turn } from './turns.mjs';
import { footageLooked, queryFootage, querySteps, queryFootageAsync, parseFootageQuery, analyzersOfProject, parseAnalyzersQuery } from './footage-analysis.mjs';
import { searchSpeech, parseSpeechQuery } from './speech-search.mjs';
import { notesOfProject, parseNotesQuery, briefOpenNotes } from './notes.mjs';
import { presenceOfProject } from './presence.mjs';
import { checkWordsClass, countersOf, createChecks, MEASURES, wordless } from './learning.mjs';
import { roleViews } from './roles.mjs';
import { storyOf } from './story.mjs';
import { HIDDEN, agentShown } from './reasons.mjs';
import { alwaysTold } from './graph/precedents.mjs';
import { ASK_FIRST, forBrief } from './like-before.mjs';
import { readRule, atOdds } from './rule-parse.mjs';
import { dedupeStanding, annotateConflicts, rankStanding, effectiveAlwaysTold } from './taste-rank.mjs';
import { heardDoor } from './claude-code/heard.mjs';
import { notSearched, leftOutLine } from './not-searched.mjs';
import { createMarkdownViews } from './door-graph/markdown.mjs';
import { exportClass } from './private-source.mjs';
import { checkMadeFile, lovedFor, lovedTold } from './loved.mjs';
import { parseTry } from './note-origin.mjs';

export const GRAPH_TYPES = ['decision', 'precedent', 'branch', 'concept', 'step', 'guide'];
// What propose takes besides claims, in the order they are written (a link or step may name a
// concept added in the same call), and the event kind of each.
// Level records lanes write (levels.mjs): setups and payoffs on ranges, platform facts with their
// source, lift proposals, reported conflicts and lookbook references.
export const LEVEL_LISTS = { setups: 'setup', payoffs: 'payoff', facts: 'fact', lifts: 'lift_proposal', conflicts: 'conflict', references: 'reference', check_proposals: 'check_proposal' };
export const LEVEL_PROJECT_LISTS = new Set(['setups', 'payoffs', 'conflicts', 'references', 'check_proposals']);
const PROPOSE_LEVEL_FIELDS = {
  setups: ['range', 'promise', 'arc', 'class'],
  payoffs: ['range', 'setup', 'text', 'class'],
  conflicts: ['between', 'why'],
  check_proposals: ['measure', 'quote', 'said', 'acts', 'precedent', 'why', 'heard', 'scene', 'person', ...new Set(Object.values(MEASURES).flatMap((m) => [...Object.keys(m.params), ...Object.keys(m.lists ?? {}), ...(m.booleans ?? []), ...Object.keys(m.enums ?? {})]))],
};
// scenes: changes to the film's scenes, as proposals for the owner (scene-plan.mjs).
// threads: threads across scenes, a lane's own (threads.mjs).
// withdraw: questions of its own the caller takes back (graph/withdraw.mjs).
export const RECORD_LISTS = { concepts: 'concept', decisions: 'decision', branches: 'branch', version_states: 'version_state', links: 'concept_link', steps: 'step', guides: 'guide', actions: 'action', ...LEVEL_LISTS, range_facts: 'range_fact', fact_checks: 'range_fact_check', scenes: 'scene_proposal', threads: 'thread', prior_routes: 'prior_route', withdraw: 'decision' };
export const MD_VIEWS = ['brief', 'precedents', 'decisions', 'glossary', 'bible'];
// What the lead relays from the owner's chat words, beside precedents and practice.
export const RELAY_LEVELS = { identity: 'identity', outlet: 'outlet', placement: 'placement', override: 'override', arc: 'arc', series: 'series', reference: 'reference' };
// The most of what they kept for all their films that one search names.
const MOST_LOVED = 8;
const NOTE_EXT = new Set(['.md', '.markdown', '.txt']);
const MAX_NOTE = 4 * 1024 * 1024;
// Words that say nothing of what is looked for.
const SMALL_WORDS = new Set('the and for with from that this are was were has have had not but you your our his her its their them they into onto over when where what which who how then than there here very just like some any all one out off about before after while make made does did can will would should'.split(' '));
const ASSET_URI = /^cut0:\/\/asset\/(a[0-9a-f]{16})$/;
const short = (v, n = 120) => {
  const s = String(v ?? '').replace(/\s+/g, ' ').trim();
  return s.length > n ? `${s.slice(0, n - 3)}...` : s;
};
const secs = (t) => (t === null || t === undefined ? null : readTime(t)?.toNumber() ?? null);

// The most of the owner's standing rules one answer lists, his noes and locked rules aside: those are
// all listed, always.
const STANDING_MOST = 40;

// What a media address is about: an asset, and seconds for a range.
export function aboutOf(uri) {
  const r = readRangeUri(uri);
  if (r) return { asset: r.asset, in_s: secs(r.in), out_s: secs(r.out) };
  const m = ASSET_URI.exec(uri ?? '');
  return m ? { asset: m[1], in_s: null, out_s: null } : null;
}

// Where a quote is in a text now: the 1-based line it starts on, or null. Runs of white space count
// as one space, so a quote still matches after the text is rewrapped.
export function lineOfQuote(text, quote) {
  if (!isStr(quote)) return null;
  let i = text.indexOf(quote);
  if (i < 0) {
    const want = quote.replace(/\s+/g, ' ').trim();
    let flat = '';
    const at = [];
    let space = false;
    for (let k = 0; k < text.length; k++) {
      if (/\s/.test(text[k])) { space = true; continue; }
      if (space && flat) { flat += ' '; at.push(k); }
      space = false;
      flat += text[k];
      at.push(k);
    }
    const j = flat.indexOf(want);
    if (j < 0) return null;
    i = at[j];
  }
  return text.slice(0, i).split('\n').length;
}

// The lane of the call being answered (door.mjs runs each call in as()), the classes its token is capped
// to, if it is, and the project it is bound to, if any.
const calling = new AsyncLocalStorage();
const capping = new AsyncLocalStorage();
const binding = new AsyncLocalStorage(); // the films a call hears of are own-film.mjs's
const allows = (cls) => { const cap = capping.getStore(); return !cap || cap.includes(cls); };

const CLASS_N = Object.freeze({ withheld: 'class N' });

export function createGraphDoor({ store, notes = [], guard = (x) => x, markClean = (x) => x, previews = null, dataDir = null, workFolders = null, heavy = null, filmShape = null, filmCut = null, compareLinks = null }) {
  followMovies(store, workFolders);
  const heldOf = (asset) => (typeof asset === 'string' ? store.heldOf(asset) : null);
  const shown = (about) => !about?.asset || recordUnderHold(about, heldOf(about.asset));
  // The film a lane is given work in, or null for one given none (the lead's, or one it made for no
  // film): worked out once for each state of the log.
  let filmMemo = { head: null, of: new Map() };
  const filmOfLane = (lane) => {
    if (!lane) return null;
    const head = store.head().hash;
    if (filmMemo.head !== head) filmMemo = { head, of: new Map() };
    if (!filmMemo.of.has(lane)) filmMemo.of.set(lane, writeScopeOf(store, lane)?.project ?? null);
    return filmMemo.of.get(lane);
  };
  // Whether a lane is one of a film's agents: one given work in another film is not, whatever that film
  // shares, and neither is a call whose key is bound to another.
  const ofFilm = (lane, project) => [filmOfLane(lane), binding.getStore()].every((film) => !film || film === project);
  // May a record go out: class D always, class N never, class P when the owner shares it for its film,
  // and then to the agents of that film and those of no film alone. The caller's cap comes first,
  // whatever the project shares.
  const shares = (project, name) => !!project && !!store.settingOf(project, name) && ofFilm(calling.getStore(), project);
  // Why a chat reads nothing private of a film whatever its owner shares: its key, its work, or null.
  const unread = (project) => (!allows('P') ? 'key' : project && !ofFilm(calling.getStore(), project) ? 'film' : null);
  // What a saved answer depends on beside the log and the lane: the caller's cap and its film.
  const readsAs = () => `${allows('D') ? 1 : 0}${allows('P') ? 1 : 0}|${filmOfLane(calling.getStore()) ?? ''}|${binding.getStore() ?? ''}|${heardKey()}`;
  // A record of a film the call does not hear of never goes out (own-film.mjs); `classSeen` leaves that out, for
  // a rule of the owner's that reaches a film from another one.
  const classSeen = (project, cls) => allows(cls) && (cls === 'D' || (cls === 'P' && shares(project, 'share.private')));
  const seen = (project, cls) => hears(project) && classSeen(project, cls);
  const speechSeen = (project, cls) => hears(project) && allows(cls) && (cls === 'D' || (cls === 'P' && shares(project, 'share.speech')));
  const claimSeen = (c) => !!c && seen(c.project, c.class);
  const notesReal = notes.map((n) => { try { return fs.realpathSync(n); } catch { return null; } }).filter(Boolean);
  const noteCache = new Map();

  // ---------- views ----------

  // Another lane's reasons wait until the owner has ruled on their choice or looked (reasons.mjs),
  // each field marked on every record alike, so none shows which has one.
  const reasons = (project) => agentShown(store, project, calling.getStore() ?? null, ['D', 'P'].filter((c) => seen(project, c)));
  const waiting = (keys) => Object.fromEntries(keys.map((k) => [k, HIDDEN]));

  // What an answer plays, and what a question is about, as an agent may read it: anything the owner
  // keeps private is held.
  const unheld = (list) => list.map((u) => (shown(aboutOf(u)) ? u : HELD));
  const played = (o) => ({ ...(o.media ? { media: unheld(o.media) } : {}), ...(o.song && heldOf(o.song.asset) ? { song: HELD } : {}) });
  // A decision as an agent sees it: a ruling this agent may not see is withheld, and so is the status
  // it gives (as in the story, story.mjs).
  function decisionView(d) {
    if (!d || !seen(d.project, d.class)) return null;
    const known = d.precedents.filter((id) => { const p = store.getPrecedent(id); return p && seen(p.project, p.class); });
    const hidden = d.ruling && !known.includes(d.ruling);
    const told = reasons(d.project).decision(d);
    return {
      ...d,
      precedents: known,
      ...(hidden ? { status: 'withheld', ruling: PRIVATE } : d.status === 'answered' && !known.length ? { status: 'open' } : {}),
      options: d.options.map((o) => ({
        ...o, ...(told ? {} : waiting(['note', 'recommended'])), ...played(o),
      })),
      ...(d.about ? { about: unheld(d.about) } : {}),
    };
  }
  // A precedent names no ruling this reader may not see: not one it superseded, nor the one that
  // superseded it.
  // A rule of the owner's that they placed above its film reaches others: an agent of one of those reads
  // it there, and nothing of where it comes from (fromElsewhere).
  const ruleSeen = (p) => seen(p.project, p.class) || (!hears(p.project) && classSeen(p.project, p.class) && (p.level ?? 'work') !== 'work' && heard().some((film) => store.reachesFilm(film, p)));
  const OF_A_RULE = ['id', 'uri', 'time', 'kind', 'status', 'superseded_by', 'level', 'identity', 'outlet', 'lock', 'voice', 'class', 'topics', 'scope', 'kind_of', 'words', 'feeling', 'said_at', 'supersedes'];
  const fromElsewhere = (p) => (hears(p.project) ? p : { ...Object.fromEntries(OF_A_RULE.filter((k) => p[k] !== undefined).map((k) => [k, p[k]])), project: null, scene: null, decision: null, options: [], pick: null, rejected: [], source: [] });
  const seenRuling = (id) => { const x = store.getPrecedent(id); return !!x && ruleSeen(x); };
  const originSeen = (id) => (id[0] === 't' ? seenRuling(id) : ((c) => !!c && ruleSeen({ ...c, class: checkWordsClass(store.db, c) }))(checkRow(id)));
  function precedentView(p) {
    if (!p || !ruleSeen(p)) return null;
    p = fromElsewhere(p);
    // A rule that came from another film does not say which.
    if (/^[tq]\d+$/.test(p.origin ?? '') && !originSeen(p.origin)) p = { ...p, origin: null };
    const v = p.supersedes.length || p.superseded_by
      ? { ...p, supersedes: p.supersedes.length ? p.supersedes.filter(seenRuling) : p.supersedes, superseded_by: p.superseded_by && seenRuling(p.superseded_by) ? p.superseded_by : null }
      : p;
    return { ...v, line: precedentLine(v) };
  }
  function branchView(b) {
    if (!b || !seen(b.project, b.class)) return null;
    const st = store.branchStateRow(b.id);
    const rowCls = st?.row_class ?? b.class;
    const heldCls = st?.held_class ?? b.class;
    const told = reasons(b.project).branch(b);
    const heldOptsOut = !Array.isArray(b.held_options) ? undefined
      : seen(b.project, heldCls)
        ? b.held_options.map((o) => ({ ...o, ...(told ? {} : waiting(['note', 'recommended'])), ...played(o) }))
        : PRIVATE;
    const holdRes = b.hold_response
      ? (seen(b.project, b.hold_response.class ?? b.class) ? b.hold_response : PRIVATE)
      : undefined;
    const verdictCls = st?.verdict_class ?? b.class;
    const verdictOut = b.verdict
      ? (seen(b.project, verdictCls) ? b.verdict : PRIVATE)
      : null;
    const exportOut = (() => {
      if (!b.export) return null;
      if (!seen(b.project, exportClass(store.db, st, b.class))) return PRIVATE;
      const exp = { ...b.export };
      delete exp.file; // Class N file path/name never leaves through the agent door.
      if (exp.asset && !shown({ asset: exp.asset, in_s: null, out_s: null })) delete exp.asset;
      return Object.keys(exp).length ? exp : null;
    })();
    return {
      ...b,
      date: b.date ?? null,
      verdict: verdictOut,
      export: exportOut,
      row: b.row === null || b.row === undefined ? null : (seen(b.project, rowCls) ? b.row : PRIVATE),
      held: b.held === null || b.held === undefined ? null : (seen(b.project, heldCls) ? b.held : PRIVATE),
      ...(heldOptsOut !== undefined ? { held_options: heldOptsOut } : {}),
      ...(b.held_about ? { held_about: seen(b.project, heldCls) ? unheld(b.held_about) : PRIVATE } : {}),
      ...(holdRes !== undefined ? { hold_response: holdRes } : {}),
      ...(told ? {} : waiting(['rationale', 'why'])),
      ranges: b.ranges.map((r) => (shown({ asset: r.asset, in_s: secs(r.in), out_s: secs(r.out) }) ? r : HELD)),
      ...(b.song && heldOf(b.song.asset) ? { song: HELD } : {}),
    };
  }
  // A version's own read says what it does to what the owner keeps (keeps.mjs), or null when nothing of
  // it reaches the version.
  const reader = () => ({ owner: false, seen, ruleSeen: classSeen, speechSeen, shown, why: (b) => { const v = branchView(b); return v?.why ?? v?.rationale ?? null; } });
  // A suggestion cites the acts its reader may have, and no others (learning.mjs actsCited).
  store.mayCite = (project, act) => actsOf(store).mayCite(project, reader(), act);
  store.holdsAct = (project, act) => keepsOf(store).holdsAct(project, act);
  // The shot an ask asks back (shot-back.mjs), as this reader may see it.
  const shotBack = (project, ask) => keepsOf(store).shotBack(project, reader(), ask);
  // The owner's open asks a lane should answer (agent-asks.mjs), for brief and lane_resume, each with how
  // to answer it. One of a class this reader may not see is left out.
  function openAsksOf(project, { lane = null, scene = null } = {}) {
    const role = lane ? store.roleOfLane?.(lane)?.role ?? null : null;
    return store.openAsksFor(project, { lane, role, scene, limit: 100 }).filter((a) => seen(project, a.class)).map((a) => {
      // The technique it names, with its meaning, and the shot it points at (ask-techniques.mjs).
      const points = askPoints(store, project, a, { ...reader(), lane });
      const at = askedAt(store, project, a.event, reader());
      const on = a.scene ? ` on ${scenesOf(project).find((s) => s.id === a.scene)?.name ?? a.scene}${a.branch ? ` (${a.branch})` : ''}` : a.branch ? ` on ${a.branch}` : askedAtWords(at, JSON.stringify);
      return {
        id: a.id, time: a.time, lane: a.lane, role: a.role, scene: a.scene, branch: a.branch, ...(at ? { story: at.story, happening: at.happening } : {}), text: a.text, for: a.for, ...(a.shot_back ? { shot_back: shotBack(project, a) } : {}), ...(points ? { techniques: points.techniques, points_at: points.points_at, there_now: points.now, means: points.line } : {}),
        line: `The owner asks${on}: "${a.text}"${points ? ` ${points.line}` : ''}${a.for === 'anyone' ? ' No agent is on this part, so it is yours to answer.' : ''} ${a.shot_back ? 'Propose a version that plays the shot.' : `Answer with answers_asks ["${a.id}"] in propose or board_post.`}`,
      };
    });
  }
  const withKeeps = (b) => ({ ...b, keeps: keepsOf(store).viewFor(b.project, reader()).forVersion(b.id) });
  // The owner's own verdict on a version, for the brief: the word, his text and when. An agent's
  // report of one is not his (verified false) and is left to the version's own read.
  function ownerVerdict(b) {
    if (!b.verdict) return null;
    if (b.verdict.withheld) return store.branchStateRow(b.id)?.verdict_owner_event ? b.verdict : null;
    if (b.verdict.verified !== true) return null;
    const { status, text, at, changed_since: since } = b.verdict;
    return { status, text, at, ...(TURNED_DOWN.has(status) ? { turned_down: true } : {}), ...(since ? { changed_since: since } : {}) };
  }
  // A clip that left the film with its folder (clips-out.mjs) is in no answer, so nor is what an agent or
  // the owner linked from it or promised with it: it is back with the clip.
  const leftWith = store.db.prepare('SELECT 1 FROM main.clips_out WHERE project = ? AND asset = ?');
  const left = (project, asset) => !!project && !!asset && !!leftWith.get(project, asset);
  const linkShown = (l) => (l.project ? seen(l.project, l.class) : l.class === 'D') && shown(aboutOf(l.from)) && !left(l.project, aboutOf(l.from)?.asset);
  function conceptView(c) {
    if (!c) return null;
    return { ...c, examples: c.examples.filter(linkShown), used_by: c.used_by.filter(linkShown) };
  }
  const stepView = (s) => (s && seen(s.project, s.class) ? { ...s, ...(reasons(s.project).step(s) ? {} : waiting(['why'])) } : null);
  const guideView = (g) => (g && seen(g.project, g.class) ? g : null);

  // One line that says what the owner said and how far it reaches.
  function precedentLine(p) {
    // What he said it of changed since: said beside it.
    const since = (x) => (x?.changed_since ? ` (${x.changed_since.line})` : '');
    const labels = (rs) => rs.map((r) => `"${short(r.label ?? r.id, 60)}"${since(r)}`).join(', ');
    const what = {
      pick: () => (p.pick ? `picked "${short(p.pick.label ?? p.pick.id, 80)}"${since(p.pick)}` : 'picked'),
      rejection: () => (p.scope === 'kind' ? `no to a kind of item: ${short(p.kind_of, 80)}`
        : p.scope === 'rule' ? 'no, as a standing rule' : `no to this one item${p.rejected.length ? ` (${labels(p.rejected)})` : ''}, not to others like it`),
      rule: () => 'standing rule',
      delegation: () => 'left the choice to the agents',
      reversal: () => `reversed ${p.supersedes.join(', ')}`,
      ask: () => 'asked for',
      correction: () => 'correction',
      note: () => 'note',
      question: () => 'open question',
    }[p.kind]?.() ?? p.kind;
    const q = p.question ? ` on "${short(p.question, 80)}"` : '';
    const who = p.voice === 'owner' ? 'owner' : 'relayed';
    const words = p.words ? `; ${who}, ${p.words.kind}: "${short(p.words.text, 160)}"` : `; ${who}, no words recorded`;
    const st = p.status === 'standing' ? '' : ` [${p.status}${p.superseded_by ? ` by ${p.superseded_by}` : ''}]`;
    const lv = p.level && p.level !== 'work' ? ` [level ${p.level}${p.lock === 'locked' ? ', locked' : ''}]` : '';
    return `${what}${q}${words}${st}${lv}`;
  }
  const compactLine = (p, line) => ({
    // Said of one try (ideas.js): which one, as its movie is in no cut.
    id: p.id, uri: p.uri, line, ...(p.context && parseTry(p.origin) ? { about: p.context } : {}), kind: p.kind, scope: p.scope, ...(p.kind_of ? { kind_of: p.kind_of } : {}), status: p.status,
    scene: p.scene, topics: p.topics, voice: p.voice, words: p.words, ...(p.decision ? { decision: p.decision } : {}),
    level: p.level ?? 'work', ...(p.level && p.level !== 'work' && p.project ? { from: p.project } : {}), ...(p.identity ? { identity: p.identity } : {}), ...(p.outlet ? { outlet: p.outlet } : {}), ...(p.lock ? { lock: p.lock } : {}),
  });
  const compact = (p) => compactLine(p, p.line ?? precedentLine(p));
  // A pushed precedent says when an override in this work or its outlet sets it aside here.
  const overriddenIn = (project) => {
    const o = asides(project);
    if (!o.size) return (p) => p;
    return (p) => (o.has(p.id) ? { ...p, overridden_here: o.get(p.id) } : p);
  };

  const lineOf = {
    decision: (d) => ({ id: d.id, type: 'decision', uri: d.uri, line: `decision "${short(d.question, 100)}" (${d.status}; ${d.options.length} options${d.scene ? `; scene ${d.scene}` : ''})`, status: d.status }),
    precedent: (p) => ({ id: p.id, type: 'precedent', uri: p.uri, line: p.line, status: p.status, scope: p.scope }),
    branch: (b) => ({ id: b.id, type: 'branch', uri: b.uri, line: `version "${short(b.label, 80)}" of ${b.scene} (${b.duration_s === null || b.duration_s === undefined ? 'unbuilt' : `${b.duration_s} s`}, ${b.ranges.length} ranges${b.parent ? `, from ${b.parent}` : ''})` }),
    concept: (c) => ({ id: c.id, type: 'concept', uri: c.uri, line: `${c.prefLabel}${c.altLabel?.length ? ` (${c.altLabel.slice(0, 3).join(', ')})` : ''}: ${short(c.definition, 140)}` }),
    step: (s) => ({ id: s.id, type: 'step', uri: s.uri, line: `step: ${short(s.do, 80)}; why: ${short(s.why, 60)}; check: ${short(s.check, 60)}` }),
    guide: (g) => ({ id: g.id, type: 'guide', uri: g.uri, line: `guide "${short(g.title, 80)}": ${short(g.goal, 100)}` }),
  };
  const viewOf = {
    decision: (id) => decisionView(store.getDecision(id)),
    precedent: (id) => precedentView(store.getPrecedent(id)),
    branch: (id) => branchView(store.getBranch(id)),
    concept: (id) => conceptView(store.getConcept(id)),
    step: (id) => stepView(store.getStep(id)),
    guide: (id) => guideView(store.getGuide(id)),
  };
  // A search hit of a story record as one line, null when it may not go out, undefined for other types.
  function line(hit) {
    if (!GRAPH_TYPES.includes(hit.type)) return undefined;
    const v = viewOf[hit.type](hit.ref);
    return v ? lineOf[hit.type](v) : null;
  }

  // ---------- what a call declares ----------

  // The scene a call names: { scene } of a live one, or { scene_name } of one no record has made yet.
  function declared(a) {
    const out = {};
    if (a.part !== undefined) throw new Refusal({ field: 'part', fix: 'parts are scenes now: send scene, a scene\'s id or key from cut0://story/<project>, in place of part.' });
    if (a.scene !== undefined && a.scene !== null) {
      if (!isStr(a.project)) throw new Refusal({ field: 'project', fix: 'a scene is a scene of one project: give project too.' });
      store.needProject(a.project);
      const s = store.sceneFor(a.project, a.scene);
      if (s?.id) out.scene = s.id;
      else if (s?.name) out.scene_name = s.name;
    }
    if (a.topics !== undefined && a.topics !== null) {
      const topics = Array.isArray(a.topics) ? a.topics.map(topicOf) : null;
      if (!topics || topics.length > 12 || topics.some((t) => typeof t !== 'string' || t.length > 32 || !SLUG.test(t))) {
        throw new Refusal({ field: 'topics', fix: 'topics are up to 12 short lowercase words or dashed words, e.g. ["song", "pace"]. Topic names: read cut0://vocabulary.' });
      }
      out.topics = [...new Set(topics)];
    }
    return out;
  }
  function phrasingsOf(a) {
    if (a.phrasings === undefined) return [];
    if (!Array.isArray(a.phrasings) || !a.phrasings.length || a.phrasings.length > 8 || a.phrasings.some((p) => !isStr(p) || p.length > 500)) {
      throw new Refusal({ field: 'phrasings', fix: 'phrasings is a list of 1 to 8 texts of up to 500 characters: the same question put several ways, in the owner\'s words (feeling words, topic and technique names from cut0://vocabulary).' });
    }
    return a.phrasings;
  }

  // The owner's precedents an agent must follow for a scene and topics, found without searching.
  // A lane given a scene or a thread (scene-work.mjs) gets those of its work when it names no scene.
  function standing(project, { scene, topics } = {}, { conflicts = null, every = false } = {}) {
    const work = scene ? null : scopeOf(store, calling.getStore());
    const mine = work?.project === project ? work : null;
    if (!project || (!scene && !mine && !topics?.length)) return undefined;
    const activeScene = scene ?? mine?.scene ?? null;
    const activeThread = mine?.thread ?? null;
    const near = activeScene ? store.scenesAround(project, activeScene) : null;
    const threads = new Set(activeThread ? [activeThread] : activeScene ? store.threadsOver(project, activeScene) : []);
    const raw = store.standingFor({ project, scene: activeScene, thread: activeThread, topics: topics ?? [], projects: classSeen })
      .map(precedentView).filter(Boolean).map(compact).map(overriddenIn(project));
    const deduped = dedupeStanding(raw);
    const annotated = annotateConflicts(deduped, { parseRule: readRule, atOdds, conflicts: conflicts ?? store.conflictsOf(project) });
    const ranked = rankStanding(annotated, { scene: activeScene, ancestorScenes: near, threads, topics: topics ?? [] });
    return every ? { list: ranked, left: null } : told(project, ranked);
  }
  // Those rules as one answer carries them: { list, left }. Past STANDING_MOST the ones that apply least
  // are left out, never an active no or locked rule, and left says how many and where they all are.
  function told(project, all) {
    const mustCount = all.filter((p) => !p.overridden_here && (alwaysTold(p) || effectiveAlwaysTold(p))).length;
    const keep = Math.max(STANDING_MOST, mustCount);
    const count = Math.max(0, all.length - keep);
    const uri = `cut0://precedents/${project}`;
    return {
      list: all.slice(0, keep),
      left: count > 0 ? { count, uri, line: `${count} more of the owner's standing rules reach${count === 1 ? 'es' : ''} this work and ${count === 1 ? 'is' : 'are'} not listed here: read ${uri}.` } : null,
    };
  }
  // Every live precedent of a project that reaches past one item, and those about the whole film,
  // then those lifted to a level that reaches it from other works. Memoized per log head and caller
  // class cap so repeated brief/markdown reads skip re-parsing unchanged standing rules.
  let standingAllMemo = { head: null, byKey: new Map() };
  function standingAll(project, { conflicts = null } = {}) {
    const head = store.head().hash;
    if (standingAllMemo.head !== head) standingAllMemo = { head, byKey: new Map() };
    const capKey = `${project}\n${readsAs()}`;
    const hit = standingAllMemo.byKey.get(capKey);
    if (hit) return [...hit];
    const ownClasses = ['D', 'P'].filter((c) => seen(project, c));
    const own = ownClasses.length ? store.listPrecedents({ project, status: ['standing', 'open'], wideOnly: true, classes: ownClasses }).reverse() : [];
    const above = store.standingFor({ project, scene: null, topics: [], projects: classSeen, otherOnly: true });
    const o = asides(project);
    const out = [];
    const pushCompact = (p) => {
      if (!ruleSeen(p)) return;
      p = fromElsewhere(p);
      const v = p.supersedes.length || p.superseded_by
        ? { ...p, supersedes: p.supersedes.length ? p.supersedes.filter(seenRuling) : p.supersedes, superseded_by: p.superseded_by && seenRuling(p.superseded_by) ? p.superseded_by : null }
        : p;
      const c = compactLine(v, precedentLine(v));
      out.push(o.size && o.has(c.id) ? { ...c, overridden_here: o.get(c.id) } : c);
    };
    for (const p of own) {
      if (p.scope !== 'item' || ['rule', 'reversal', 'correction'].includes(p.kind) || (!p.scene && !p.thread) || p.scene === FILM) pushCompact(p);
    }
    for (const p of above) pushCompact(p);
    const ranked = rankStanding(
      annotateConflicts(dedupeStanding(out), { parseRule: readRule, atOdds, conflicts: conflicts ?? store.conflictsOf(project) }),
    );
    standingAllMemo.byKey.set(capKey, ranked);
    return [...ranked];
  }

  // ---------- levels ----------

  const rangeShown = (r) => seen(r.project, r.class) && shown({ asset: r.asset, in_s: r.in_s, out_s: r.out_s });
  // One they liked in another film is told with what they said of it and how it was made (loved.mjs).
  const refShown = (r, short = false) => { const t = lovedTold(store, r, { short }); return t?.asset && heldOf(t.asset) ? { ...t, asset: undefined, range: undefined, withheld: HELD.withheld } : t; };
  const checkRow = (id) => store.db.prepare('SELECT * FROM checks WHERE id = ?').get(id);
  // What rests on something the owner keeps private (private-source.mjs) is told without its words: the
  // reason for setting a private rule aside, the quote and the reasons of a suggestion made from one. Nor
  // does a key that may not have the owner's chats read what was quoted from one. Nor the proof of his act,
  // which is a hash over them.
  const WORDS = { check_proposal: ['quote', 'said', 'why'], lift: ['why'], override: ['reason'], conflict: ['why'] };
  const filmOf = (r) => r.project ?? (/^q/.test(r.rule ?? '') ? checkRow(r.rule) : store.getPrecedent(r.rule))?.project ?? null;
  const wordsSeen = (r) => classSeen(filmOf(r), r.class ?? 'D') && (!r.heard || allows('P'));
  function worded(r) {
    if (!r || !WORDS[r.type] || wordsSeen(r)) return r;
    const out = { ...r, ...PRIVATE };
    for (const k of [...WORDS[r.type], 'owner']) delete out[k];
    return out;
  }
  // The rules set aside in a work, each with the override that does it, as this reader may have it.
  const asides = (project) => new Map([...store.overridesIn(project)].map(([rule, o]) => {
    const { reason, withheld } = worded(store.getLevelRecord('override', o.id));
    return [rule, withheld ? { id: o.id, level: o.level, withheld } : { ...o, reason }];
  }));
  const clashShown = (x) => {
    const r = x.type === 'reported' ? worded(store.getLevelRecord('conflict', x.id)) : null;
    return r?.withheld ? { ...x, line: `${r.author} reports that ${x.between.join(' and ')} clash.`, withheld: r.withheld } : x;
  };
  // A check made from, or with, a precedent this agent may not read keeps its id, its condition and its
  // clip, which the agent needs to comply; never the owner's words on it.
  const checkShown = (c) => ((!c.text && !c.quote) || (classSeen(c.project ?? checkRow(c.id)?.project, checkWordsClass(store.db, checkRow(c.id))) && (!c.heard || allows('P'))) ? c : wordless(c));
  // The checks of a film, and those placed above another that reach it, of which one that does not hear of that
  // film is told what it measures and the words, never where it comes from.
  const checksHeard = (project) => createChecks({ store }).list(project).filter((c) => hears(c.project) || store.hearsClip(c.asset)).map((c) => {
    if (hears(c.project)) return c;
    const { proposal: _p, said: _s, acts: _a, heard: _h, quote_verified: _q, confirmed: _c, superseded_by: _b, ...rest } = c;
    return { ...rest, project: null, precedent: seenRuling(c.precedent) ? c.precedent : null, cites: (c.cites ?? []).filter(seenRuling) };
  });
  // Where a work sits, each record labelled with its level, as an agent may see it.
  function levelsView(project) {
    const l = store.levelsOf(project);
    const refs = l.references;
    // A rule the owner took as a check alone is told here: what it measures, and his own words for it
    // (never those of a rule this reader may not read).
    const set = asides(project);
    const told = ({ overridden_here: _o, ...c }) => {
      const row = checkRow(c.id);
      const { text } = JSON.parse(row?.data ?? '{}');
      return { ...c, says: MEASURES[c.measure]?.says(c.condition) ?? c.measure, ...(text && classSeen(row.project, checkWordsClass(store.db, row)) ? { text } : {}), ...(set.has(c.id) ? { overridden_here: set.get(c.id) } : {}) };
    };
    return {
      ...l, overrides: l.overrides.map(({ rule }) => ({ ...set.get(rule), rule })), conflicts: l.conflicts.map(clashShown), lift_proposals: l.lift_proposals.map(worded), checks: l.checks.map(told), check_proposals: l.check_proposals.filter((p) => restsOn(store.db, project, p, (a) => store.holdsAct(project, a)).enough).map((p) => citing(project, worded(p))), open_setups: l.open_setups.filter(rangeShown),
      references: Object.fromEntries(['person', 'identity', 'work'].map((k) => [k, refs[k].map((r) => refShown(r, true))])),
    };
  }
  function levelRecordView(type, id) {
    const r = store.getLevelRecord(type, id);
    if (!r) return null;
    if (['setup', 'payoff'].includes(type)) return rangeShown(r) && !left(r.project, r.asset) ? r : null;
    return type === 'reference' ? refShown(store.levelHeard(r)) : worded(r);
  }
  function identityShown(id) {
    const v = store.identityView(id);
    if (!v) return null;
    const ps = (ids) => ids.map((x) => precedentView(store.getPrecedent(x))).filter(Boolean).map(compact);
    return {
      ...v, precedents: ps(v.precedents), outlet_precedents: ps(v.outlet_precedents), person_precedents: ps(v.person_precedents),
      setups: v.setups.filter(rangeShown), payoffs: v.payoffs.filter(rangeShown), look_book: v.look_book.map((r) => refShown(r, true)), overrides: v.overrides.map(worded),
    };
  }
  const relayKey = (a) => Object.keys(RELAY_LEVELS).find((k) => a?.[k] !== undefined) ?? null;
  function relayLevel(voice, key, input) {
    const r = store.addLevel(voice, RELAY_LEVELS[key], input);
    return { id: r.id, line: `Recorded the owner's ${key} as ${r.id} (author relayed).` };
  }

  // ---------- search and lists ----------

  // Search hits by what records show, and by a version's or a step's reasons where this reader may
  // read them: its own lane's, or once the owner has ruled or looked (reasons.mjs). Best first.
  function hits(args) {
    const mayRead = (h) => {
      const r = h.type === 'branch' ? store.getBranch(h.ref) : h.type === 'step' ? store.getStep(h.ref) : null;
      return !!r && reasons(r.project)[h.type](r);
    };
    // Reason hits this reader may not read are passed over, down to `limit` it may.
    const readable = [];
    for (const h of store.search({ ...args, reasons: true })) {
      if (readable.length >= args.limit) break;
      if (mayRead(h)) readable.push(h);
    }
    const out = new Map();
    for (const h of [...store.search(args), ...readable]) {
      const k = `${h.type}/${h.ref}`;
      if (!out.has(k) || h.score < out.get(k).score) out.set(k, h);
    }
    return [...out.values()].sort((a, b) => a.score - b.score).slice(0, args.limit);
  }
  // Up to `limit` of the records found, each as show gives it. One show gives nothing for is passed
  // over and takes no other's place, so a short answer never tells that a hidden record matched.
  function shownHits(args, limit, show) {
    const had = new Map();
    for (let n = limit * 4; ; n *= 4) {
      const found = hits({ ...args, limit: n });
      const out = [];
      for (const h of found) {
        const k = `${h.type}/${h.ref}`;
        if (!had.has(k)) had.set(k, show(h));
        if (had.get(k)) out.push(had.get(k));
        if (out.length >= limit) break;
      }
      if (out.length >= limit || found.length < n) return out;
    }
  }
  // The types whose class P records this reader may search in a film, and the line for what a search of
  // these types (and kind of range fact) leaves out (not-searched.mjs).
  const privateTypes = (project) => [...new Set([
    ...(speechSeen(project, 'P') ? ['observation'] : []),
    ...(seen(project, 'P') ? ['observation', 'owner_words', 'claim', 'range_fact', ...GRAPH_TYPES] : []),
  ])];
  function leftOut(project, types, kind = null) {
    const covers = { observation: ['speech', 'records'], owner_words: ['words'], claim: ['records'], decision: ['records'], precedent: ['records'], branch: ['records'], step: ['records'], guide: ['records'] };
    covers.fact = covers.range_fact = !kind || String(kind).toLowerCase().includes('speech') ? ['speech', 'records'] : ['records'];
    const what = (types ?? Object.keys(covers)).flatMap((t) => covers[t] ?? []);
    return notSearched(what.filter((w) => !(w === 'speech' ? speechSeen : seen)(project, 'P')), { project: !!project, because: unread(project) });
  }
  // The line for what a read of a film leaves out for a switch of its owner's, or null. what: what the
  // read covers (not-searched.mjs). Without a film, what is kept back in any.
  function notShared(what, project = null) {
    const films = project ? [project].filter((p) => hears(p) && store.getProject(p)) : store.listProjects().map((p) => p.id).filter(hears);
    const may = { speech: (p) => speechSeen(p, 'P'), joins: (p) => speechSeen(p, 'P'), records: (p) => seen(p, 'P'), faces: (p) => !project || store.settingOf(p, 'vision.faces') === true };
    return leftOutLine(what.filter((k) => films.some((p) => !may[k](p))), { project: !!project, because: unread(project) });
  }
  // The union of one or more phrasings: precedents and decisions first, best first, then the other
  // types asked for. Up to `limit` of each group. show: how a hit that is no story record is shown.
  function search({ text, phrasings = [], project, scene, topics, types, limit = 20, show = null }) {
    const all = [...(isStr(text) ? [text] : []), ...phrasings];
    const want = types?.length ? types.filter((t) => GRAPH_TYPES.includes(t)) : ['precedent', 'decision', 'concept'];
    const items = [];
    if (want.includes('precedent') || want.includes('decision')) {
      const hits = store.searchPrecedents({ phrasings: all, project, scene, topics: topics ?? [], projects: seen, limit: limit * 2 });
      items.push(...hits.filter((h) => want.includes(h.type)).map((h) => line({ type: h.type, ref: h.id })).filter(Boolean).slice(0, limit));
    }
    const rest = want.filter((t) => t !== 'precedent' && t !== 'decision');
    if (rest.length) {
      items.push(...shownHits({ text: all.join(' '), project, types: rest, classes: ['D', 'P'], any: true }, limit, line));
    }
    const found = (types ?? []).filter((t) => !GRAPH_TYPES.includes(t));
    const words = [...new Set(all.join(' ').toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [])].filter((w) => w.length > 2 && !SMALL_WORDS.has(w));
    if (show && project && found.length && words.length) {
      items.push(...shownHits({ text: words.join(' '), project, types: found, classes: ['D'].filter(allows), privateTypes: privateTypes(project), any: true }, limit, show));
    }
    return items;
  }
  // The footage of a film by one thing said in several ways: the best shot of each clip that has any of it, by
  // what it is described as, and by what was recognised, heard and, where it is shared, said in it.
  const footageReader = () => ({ owner: false, seen, speechSeen, shown, unread });
  const inEvening = (project, res) => withEvening(store, project, reader(), res);
  // pieces: the question taken apart already (footage/sentence.mjs).
  function shotsFound(project, ways, { asset = null, within = null, pieces = null } = {}) {
    return queryFootage(...shotsAsked(project, ways, { asset, within, pieces }));
  }
  const shotsAsked = (project, ways, { asset = null, within = null, pieces = null } = {}) => [store, project, { ...parseFootageQuery(new URLSearchParams()), ways, ...(pieces ? { pieces } : {}), view: 'clips', short: true, asset, within }, footageReader(), { dataDir }];
  // The same, looked for once with others answered in between, as it takes a while in a large film.
  async function shotsReady(...asked) {
    const steps = querySteps(...shotsAsked(...asked)); let t = performance.now();
    while (!steps.next().done) if (performance.now() - t > 20) { await turn(); t = performance.now(); }
  }
  const shotsFor = (project, ...asked) => inEvening(project, shotsFound(project, ...asked));
  // The words of it nothing here knows, while they are looked up for the pictures (footage/picture-words.mjs); null where
  // there is nothing to wait for.
  function picturesFirst(...asked) {
    const words = wantedOf(shotsFound(...asked), { dataDir });
    return words.length ? lookUp(words, { dataDir, heavy }) : null;
  }
  // The lines that end in a laugh, for a question with laughing in it: the first few, and where they all are.
  function laughsFor(project, asked, { asset = null } = {}) {
    if (!asked.some((x) => /\b(?:laugh|giggl|chuckl|jok(?:e|es|ing)\b|funny|punch ?line)/i.test(x))) return null;
    const uri = `cut0://footage/${project}?${asset ? `asset=${asset}&` : ''}view=laughs`;
    const { total, clean, laughs, words } = inEvening(project, queryFootage(store, project, { ...parseFootageQuery(new URLSearchParams()), view: 'laughs', asset, limit: BESIDE.shots }, footageReader(), { dataDir }));
    return total ? { line: `${total} ${total === 1 ? 'line ends' : 'lines end'} in a laugh, ${clean} of them clean.`, ...(words ? { words } : {}), best: laughs, read: uri } : null;
  }
  // Whether a list of the clips of a film may be short because cut0 still goes through a folder of it.
  const comingFor = (project) => (findingClips(store, project) ? MORE_COME : null);
  const lookedFor = (project, opts) => footageLooked(store, project, footageReader(), { ...opts, dataDir });
  const saysLooked = ({ uri, ...res }, found, { looked, next }) => ({ uri, looked, ...(found ? {} : { next: `${NOTHING} ${next}` }), ...res });
  function list(type, { project, scene, status, kind, decision, branch }) {
    const sc = scene ?? undefined;
    const rows = {
      decision: () => store.listDecisions({ project, scene: sc, live: status !== 'withdrawn' }).map(decisionView),
      precedent: () => store.listPrecedents({ project, scene: sc, status, kind }).map(precedentView),
      branch: () => store.listBranches({ project, scene: sc }).map(branchView),
      concept: () => store.listConcepts().map(conceptView),
      step: () => store.listSteps({ project, decision, branch }).map(stepView),
      guide: () => store.listGuides({ project }).map(guideView),
    }[type]();
    return rows.filter(Boolean).filter((r) => type !== 'decision' || !status || r.status === status).map((r) => lineOf[type](r));
  }

  // ---------- writing ----------

  // The record lists a propose call carries, checked for shape.
  function listsIn(a) {
    const out = [];
    for (const k of Object.keys(RECORD_LISTS)) {
      if (a[k] === undefined) continue;
      if (!Array.isArray(a[k]) || !a[k].length || a[k].length > 500) throw new Refusal({ field: k, fix: `${k} is a list of 1 to 500 records.` });
      out.push(k);
    }
    return out;
  }
  // Write each list; a refusal names the list and the item. Runs inside the caller's transaction.
  function writeLists(env, project, a, lists) {
    const out = {};
    const at = (e, f) => {
      if (e instanceof Refusal) e.problems = e.problems.map((p) => ({ ...p, field: `${f}.${p.field}` }));
      return e;
    };
    for (const k of Object.keys(RECORD_LISTS).filter((x) => lists.includes(x))) {
      if (LEVEL_LISTS[k]) {
        out[k] = a[k].map((item, i) => {
          if (k === 'facts' && isRangeFactInput(item)) {
            try { return store.addRangeFact(env, project, item).id; } catch (e) { throw at(e, `${k}[${i}]`); }
          }
          if (item && typeof item === 'object' && !Array.isArray(item)) {
            if (PROPOSE_LEVEL_FIELDS[k]) {
              const extra = unknownFields(item, PROPOSE_LEVEL_FIELDS[k], { what: LEVEL_LISTS[k] });
              if (extra.length) throw at(new Refusal(extra), `${k}[${i}]`);
            } else if (k === 'references' && Object.hasOwn(item, 'project') && item.project !== project) {
              throw at(new Refusal({ field: 'project', fix: `references in propose belong to "${project}", not ${JSON.stringify(item.project)}: remove "project" or match the propose call.` }), `${k}[${i}]`);
            }
          }
          const input = item && typeof item === 'object' && !Array.isArray(item) && LEVEL_PROJECT_LISTS.has(k) ? { ...item, project } : item;
          try { return store.addLevel(env, LEVEL_LISTS[k], input).id; } catch (e) { throw at(e, `${k}[${i}]`); }
        });
        continue;
      }
      if (k === 'range_facts') {
        out[k] = a[k].map((item, i) => {
          try { return store.addRangeFact(env, project, item).id; } catch (e) { throw at(e, `${k}[${i}]`); }
        });
        continue;
      }
      if (k === 'fact_checks') {
        out[k] = a[k].map((item, i) => {
          try { return store.checkRangeFact(env, project, item).id; } catch (e) { throw at(e, `${k}[${i}]`); }
        });
        continue;
      }
      if (k === 'actions') {
        const r = store.addActions(env, project, a.actions);
        out.actions = r.ids;
        if (r.skipped) out.actions_skipped = r.skipped;
        continue;
      }
      out[k] = a[k].map((item, i) => {
        try {
          checkScope(store, env.actor, project, k, item);
          if (k === 'concepts') return store.putConcept(env, item).id;
          if (k === 'decisions') return store.addDecision(env, project, item).id;
          if (k === 'branches') return store.addBranch(env, project, item).id;
          if (k === 'version_states') return store.setVersionState(env, project, item).id;
          if (k === 'scenes') return proposeScene(store, env, project, item).id;
          if (k === 'threads') return store.addThread(env, project, threadChange(store, env, project, item)).id;
          if (k === 'prior_routes') return store.addPriorRoute(env, project, priorRouteChange(store, env, project, item)).id;
          if (k === 'links') return store.addLink(env, project, item).id;
          if (k === 'steps') return store.addStep(env, project, item).id;
          if (k === 'withdraw') return store.withdrawQuestion(env, project, item).id;
          checkMadeFile(store, project, item?.made);
          return store.addGuide(env, project, item).id;
        } catch (e) { throw at(e, `${k}[${i}]`); }
      });
    }
    return out;
  }

  // An inbox item as this reader may see it: a precedent or verdict it may not see omits the
  // owner's words, value and note; a precedent it may see names no ruling it may not see.
  function inboxItem(item) {
    if (item.type === 'precedent') {
      if (seen(item.project, item.class)) {
        const on = placeOfNote(store, item.project, item.origin, { shown });
        return { ...item, ...(on ? { written_on: on } : {}), ...(item.supersedes ? { supersedes: item.supersedes.filter(seenRuling) } : {}) };
      }
      return { type: item.type, project: item.project, time: item.time, author: item.author, ...PRIVATE };
    }
    if (item.type === 'version_hold') {
      if (seen(item.project, item.class)) return item;
      return { event: item.event, type: item.type, project: item.project, branch: item.branch, action: item.action, time: item.time, author: item.author, ...PRIVATE };
    }
    if (item.type === 'agent_ask') {
      if (seen(item.project, item.class)) return item.shot_back ? { ...item, shot_back: shotBack(item.project, { id: item.ask, branch: item.branch, shot_back: item.shot_back }) } : item;
      return { event: item.event, type: item.type, project: item.project, ask: item.ask, time: item.time, author: item.author, ...PRIVATE };
    }
    // As it was measured then, for this reader: no clip the owner holds. His words are never in it.
    if (item.type === 'keep_broken') {
      const head = { event: item.event, type: item.type, project: item.project, branch: item.branch, time: item.time, author: item.author };
      if (!seen(item.project, item.class)) return { ...head, ...PRIVATE };
      const held = item.broken.some((x) => !shown({ asset: x.clip, in_s: x.in_s, out_s: x.out_s }));
      return {
        ...head, label: item.label, scene: item.scene,
        broken: item.broken.map((x) => (shown({ asset: x.clip, in_s: x.in_s, out_s: x.out_s }) ? { ...x, replaced_by: x.replaced_by ? { shot: x.replaced_by.shot } : null } : { check: x.check, state: x.state, lost_s: x.lost_s, ...HELD })),
        locked: item.locked, line: held ? 'This version loses a shot the owner keeps: broken lists it.' : item.line, read: `cut0://branch/${item.branch}`, all_problems: problemsAt(item.project, item.branch),
      };
    }
    if (item.type === 'lift' && !seen(item.project, item.class ?? 'D')) return { ...item, reason: undefined, ...PRIVATE };
    if (item.type === 'verdict' && item.branch) {
      if (seen(item.project, item.class)) return item;
      return { event: item.event, type: item.type, project: item.project, branch: item.branch, time: item.time, author: item.author, ...PRIVATE };
    }
    if (item.type === 'verdict') {
      const c = store.getClaim(item.claim);
      if (c && claimSeen(c) && shown(c.about)) return item;
      const reason = !c || c.class === 'N' ? CLASS_N : !claimSeen(c) ? PRIVATE : HELD;
      return {
        event: item.event, type: 'verdict', project: item.project, claim: item.claim, predicate: item.predicate,
        subject: item.subject, time: item.time, author: item.author, target: item.target, verdict: item.verdict, ...reason,
      };
    }
    return item;
  }

  // ---------- sources ----------

  // Each source with the line its quote starts on now, in the notes folders the owner named.
  function located(sources) {
    return (sources ?? []).map((s) => ({ ...s, line: noteLine(s.file, s.quote) }));
  }
  function noteLine(file, quote) {
    if (!notesReal.length || typeof file !== 'string' || !NOTE_EXT.has(path.extname(file).toLowerCase())) return null;
    for (const root of notesReal) {
      const full = path.resolve(root, file);
      if (!inside(full, [root])) continue;
      let real;
      let st;
      try { real = fs.realpathSync(full); st = fs.statSync(real); } catch { continue; }
      if (!inside(real, notesReal) || !st.isFile() || st.size > MAX_NOTE) continue;
      const key = `${real}\n${st.mtimeMs}\n${quote}`;
      if (!noteCache.has(key)) {
        if (noteCache.size > 2000) noteCache.clear();
        let text = '';
        try { text = fs.readFileSync(real, 'utf8'); } catch { /* unreadable: no line */ }
        noteCache.set(key, lineOfQuote(text, quote));
      }
      const n = noteCache.get(key);
      if (n) return n;
    }
    return null;
  }

  // ---------- reads ----------

  // The live scenes of a project, each with its id, key and name (a class P name only when shared).
  function scenesOf(project) {
    return store.sceneRows(project).filter((r) => r.status === 'live' && r.id !== FILM && seen(project, r.class))
      .map((r) => ({ id: r.id, key: r.key, name: r.name, parent: r.parent }));
  }
  function vocabulary(bound = null) {
    const project = bound ?? writeScopeOf(store, calling.getStore())?.project ?? null;
    const v = store.vocabulary({ projects: (p, cls) => (!project || p === project) && seen(p, cls) });
    const list = project ? store.listProjects().filter((p) => p.id === project) : store.listProjects().filter((p) => hears(p.id));
    const scenes = list.flatMap((p) => scenesOf(p.id).map((x) => ({ project: p.id, ...x })));
    return { ...v, scenes };
  }
  let briefMemo = { head: null, byKey: new Map() };
  let mdBriefMemo = { head: null, byKey: new Map() };
  const briefCached = (a = {}) => {
    const project = a.project;
    store.needProject(project);
    const d = declared(a);
    const head = store.head().hash;
    if (briefMemo.head !== head) briefMemo = { head, byKey: new Map() };
    const laneNow = calling.getStore() ?? '';
    const capKey = readsAs();
    const bKey = `${project}\0${laneNow}\0${capKey}\0${d.scene ?? ''}\0${d.scene_name ?? ''}\0${(d.topics ?? []).join(',')}\0${sentMark(store, project)}`;
    const cached = briefMemo.byKey.get(bKey);
    if (cached) return cached;
    const p = store.getProject(project);
    // A lane given work (scene-work.mjs) is briefed on it when it names no scene.
    const w = d.scene || d.scene_name !== undefined ? null : scopeOf(store, calling.getStore());
    const work = w?.project === project ? { ...(w.scene ? { scene: w.scene } : { thread: w.thread }), scenes: [...w.scenes] } : null;
    const scene = d.scene ?? work?.scene ?? null;
    const levels = levelsView(project);
    const { list: every, left: rulesLeft } = scene || work || d.topics?.length
      ? standing(project, d, { conflicts: levels.conflicts })
      : { list: standingAll(project, { conflicts: levels.conflicts }), left: null };
    // A scene no record has made yet holds nothing.
    const none = d.scene_name !== undefined;
    // A scene's records, the scenes inside it, and those of the scenes a change ended whose material
    // it now holds (a split, a merge, an unnest): a lane on it is briefed on what came before.
    const under = scene ? store.scenesUnder(project, scene) : null;
    const reach = under ? new Set([...under, ...store.scenesBefore(project, [...under])]) : null;
    const on = (x) => !reach || reach.has(x.scene);
    const open = none ? [] : store.listDecisions({ project }).filter(on).map(decisionView).filter(Boolean).filter((x) => ['open', 'relayed'].includes(x.status));
    const versions = none ? [] : store.listBranches({ project }).filter(on).map(branchView).filter(Boolean);
    const laneScope = scopeOf(store, calling.getStore());
    const briefReader = { owner: false, seen, speechSeen, shown, lane: calling.getStore() ?? null };
    let continuity;
    if (none || (laneScope && (laneScope.project !== project || (scene && !laneScope.scenes.has(scene))))) {
      const scopeScene = laneScope?.project === project ? laneScope.scene : null;
      continuity = {
        duplicate_footage: 0, flash_frames: 0, shot_ends: 0, gaps: 0, loudness_jumps: 0,
        adjacent_same_moment: 0, weak_drop_pick: 0, song_fade_cut: 0, camera_clash: 0,
        placeholder_done: 0, mid_word_cut: 0, unducked_music: 0, findings: 0,
        beat_sync: { available: false, aligned: 0, off_beat: 0, total: 0, share: null },
        total_issues: 0, uri: `cut0://continuity/${project}${scopeScene ? `/${scopeScene}` : (scene ? `/${scene}` : '')}`,
      };
    } else {
      const allowedScenes = !scene && laneScope && laneScope.project === project ? laneScope.scenes : null;
      continuity = continuitySummary(store, project, { scene, reader: briefReader, allowedScenes });
    }
    const outOfScope = Boolean(laneScope && (laneScope.project !== project || (scene && !laneScope.scenes.has(scene))));
    // A no whose reason stands with what they liked and turned down by its place in the film is told there, and not one by one in front of the rules.
    const judged = none || outOfScope ? null : forBrief(store, project, { reader: briefReader });
    const rules = judged ? every.filter((r) => !(r.kind === 'rejection' && r.scope === 'item' && judged.by_reason.has(r.id))) : every;
    const alone = new Set(rules.map((r) => r.id)); const byReason = judged ? [...judged.by_reason].filter((id) => !alone.has(id)).length : 0;
    const verifiedFacts = outOfScope ? [] : briefVerifiedFacts(store, project, { reader: briefReader });
    const openNotes = none || outOfScope ? [] : briefOpenNotes(store, project, { scene, reader: briefReader });
    const reportedScene = !scene && laneNow ? (() => {
      const aw = store.activeWorkOf?.(laneNow);
      return aw?.project === project ? aw.scene : null;
    })() : null;
    const openAsks = none || outOfScope ? [] : openAsksOf(project, { lane: laneNow || null, scene: scene ?? reportedScene });
    // What the owner keeps that reaches this part, to be followed before anything is cut (keeps.mjs).
    const kept = none || outOfScope ? { kept_shots: [], locked_parts: [] } : keepsOf(store).viewFor(project, briefReader).reaching(scene);
    if (!none && !outOfScope) kept.kept_shots.push(...saidOnly(store, project, briefReader));
    const whole = none || outOfScope ? [] : stretchesOf(store).forReader(project, briefReader);
    // What a cut they were sent since says of a note: it is done, and stays done.
    const replies = repliesByNote(store, project);
    const answered = (r) => { const by = replies.get(r.id)?.at(-1); return by ? { ...r, answered: { cut: by.cut, text: by.text } } : r; };
    const keptLine = keepsLine({ kept_shots: kept.kept_shots.length, locked_parts: kept.locked_parts.length });
    const turnedDown = versions.filter((b) => ownerVerdict(b)?.turned_down).length;
    const unshared = notShared(['records', 'joins'], project); const out = keepOutSaid(store, project, briefReader);
    const rawRes = {
      project: { id: p.id, title: p.title }, ...(unshared ? { not_shared: unshared } : {}), ...(out ? { keep_out: out } : {}), ...withAskedOut(store, project, briefReader, {}, { always: true }), scene, ...(none ? { scene_name: d.scene_name } : {}), ...(work ? { work } : {}), topics: d.topics ?? [],
      standing: replies.size ? rules.map(answered) : rules,
      ...(rulesLeft ? { standing_left_out: rulesLeft } : {}),
      ...(judged ? { taste: { ask_first: ASK_FIRST(project), ...(byReason ? { line: `${byReason} of their noes ${byReason === 1 ? 'is' : 'are'} told here by the reason they have in common, and not again in standing: cut0://precedent/<id>.` } : {}), places: judged.places } } : {}),
      kept_shots: kept.kept_shots,
      locked_parts: kept.locked_parts,
      ...(whole.length ? { not_to_touch: whole } : {}),
      open_decisions: open.map((x) => ({ id: x.id, uri: x.uri, question: x.question, status: x.status, scene: x.scene, options: x.options.map((o) => ({ id: o.id, label: o.label, ...(o.recommended === true ? { recommended: true } : {}) })) })),
      open_notes: openNotes,
      open_asks: openAsks,
      // What the newest version of this part broke of the owner's standing rules (version-results.mjs).
      ...(scene && !none && !outOfScope ? { newest_version: versionResultsOf(store).newestOf(project, scene, reader()) } : {}),
      branches: versions.map((b) => ({ id: b.id, uri: b.uri, label: b.label, scene: b.scene, parent: b.parent, duration_s: b.duration_s, ranges: b.ranges.length, children: b.children, verdict: ownerVerdict(b) })),
      scenes: scenesOf(project),
      levels,
      verified_facts: verifiedFacts,
      continuity,
      ...(versions.length ? { problems_read: problemsAt(project, '<version>') } : {}),
      // Where to go on from here; everything else that can be asked is at cut0://ask.
      read_next: ['cut0://ask', `cut0://story/${project}${scene ? `/${scene}` : ''}`, 'cut0://vocabulary', `cut0://moments/${project}?limit=10`, `cut0://footage/${project}`, `cut0://facts/${project}`, `cut0://notes/${project}${scene ? `/${scene}` : ''}`, `cut0://precedents/${project}${scene ? `/${scene}` : ''}`, `cut0://acts/${project}`, `cut0://learning/${project}`, continuity.uri],
      line: `${p.title}${scene ? `, scene ${scene}` : none ? `, a scene "${d.scene_name}" no record has made yet` : ''}: ${rules.length} standing precedent${rules.length === 1 ? '' : 's'} to follow${rulesLeft ? ` (${rulesLeft.count} more not listed: read ${rulesLeft.uri})` : ''}, ${open.length} open decision${open.length === 1 ? '' : 's'}, ${versions.length} version${versions.length === 1 ? '' : 's'}${turnedDown ? ` (${turnedDown} turned down by the owner)` : ''}.${keptLine}${openAsks.length ? ` The owner waits for ${openAsks.length} answer${openAsks.length === 1 ? '' : 's'}${openAsks.length >= 100 ? ' or more' : ''}: open_asks lists what he asked and how to answer.` : ''} ${levels.line}`,
    };
    const res = guard(briefForAgent(rawRes));
    const jsonStr = JSON.stringify(res);
    const prefixBuf = Buffer.from(jsonStr.slice(0, -1));
    const pushedIds = [];
    const standingById = new Map();
    for (const p of Array.isArray(res.standing) ? res.standing : []) {
      if (typeof p?.id === 'string' && !standingById.has(p.id)) {
        standingById.set(p.id, p);
        if (pushedIds.length < 5000) pushedIds.push(p.id);
      }
    }
    const entry = { res, prefixBuf, pushedIds, standingById };
    if (briefMemo.byKey.size >= 32) briefMemo.byKey.delete(briefMemo.byKey.keys().next().value);
    briefMemo.byKey.set(bKey, entry);
    return entry;
  };
  const brief = (a = {}) => {
    const r = briefCached(a).res;
    return { ...r, standing: [...r.standing] };
  };
  function precedentsOf(project, sceneText) {
    store.needProject(project);
    const named = sceneText ? store.sceneFor(project, sceneText) : null;
    if (named?.name) throw new Refusal({ field: 'uri', fix: `no scene ${JSON.stringify(sceneText)} in project ${project}: read cut0://story/${project} for its scenes.` }, 404);
    const scene = named?.id ?? null;
    const all = store.listPrecedents({ project, scene: scene ?? undefined }).map(precedentView).filter(Boolean);
    const wide = (p) => (p.scope !== 'item' || ['rule', 'reversal', 'correction'].includes(p.kind) ? 0 : 1);
    const byTime = (x, y) => (x.time < y.time ? 1 : x.time > y.time ? -1 : 0);
    const live = all.filter((p) => p.status === 'standing' || p.status === 'open').sort((x, y) => wide(x) - wide(y) || byTime(x, y));
    const replaced = all.filter((p) => p.status === 'superseded' || p.status === 'reversed').sort(byTime);
    const open = store.listDecisions({ project, scene: scene ?? undefined }).map(decisionView).filter(Boolean).filter((x) => ['open', 'relayed'].includes(x.status));
    const counts = countersOf(store.db, project);
    return {
      project, scene,
      precedents: [...live, ...replaced].map((p) => ({ ...p, source: located(p.source), counts: counts.get(p.id) ?? { pushed: 0, followed: 0, edited: 0, overridden: 0 } })),
      // Rules of other works lifted to a level that reaches this one: its outlet, identity, the person.
      from_levels: store.standingFor({ project, scene: null, topics: [], projects: classSeen, otherOnly: true }).map(precedentView).filter(Boolean).map(compact).map(overriddenIn(project)),
      open_decisions: open.map((x) => lineOf.decision(x)),
      search: `find {"project": "${project}"${scene ? `, "scene": "${scene}"` : ''}, "phrasings": ["...", "..."], "topics": [...]}`,
    };
  }

  // ---------- Markdown ----------

  // One line: each run of white space with a line break in it becomes one space (one pass, linear).
  const one = (s) => String(s ?? '').replace(/\s+/g, (w) => (w.includes('\n') ? ' ' : w));
  const HEAD = 'Read-only: made from cut0\'s records. Changes go through cut0 (propose, the board), never into this file.';
  // What every such file starts with: that, and what is left out of it for a switch of the owner's.
  const headOf = (line) => [HEAD, ...(line ? ['', line] : [])];
  function mdPrecedent(p) {
    const out = [`- **${p.id}** ${one(p.line)}`];
    for (const s of p.source ?? []) out.push(`  - source: ${one(s.file)}${s.line ? `, line ${s.line} now` : ''}: "${one(short(s.quote, 300))}"`);
    if (p.rejected?.some((r) => r.reason)) for (const r of p.rejected.filter((x) => x.reason)) out.push(`  - turned down "${one(r.label ?? r.id)}": ${one(r.reason)}`);
    return out.join('\n');
  }
  const markdown = createMarkdownViews({
    store, guard, brief, precedentsOf, decisionView, conceptView, bibleOf, notShared, headOf, HEAD, mdPrecedent, one, short,
  });

  // What he did and whether it helps stay in the film they are about: a lane whose work is in one
  // project, whole or one scene of it, reads them for no other, though it may read other works' records.
  const awayFrom = (project) => { const w = writeScopeOf(store, calling.getStore() ?? null); return w && w.project !== project ? w.project : null; };
  function oneFilm(project, what) {
    const mine = awayFrom(project);
    if (mine) throw new Refusal({ field: 'project', fix: `your work is in project ${mine}: read ${what} inside that project.` }, 403);
  }
  // A suggestion or a check as a reader of one film has it: of the acts it cites, those that still
  // stand and that it may have, and none of another film's; for a rule about a shot's length, with how
  // long the shots he acted on are.
  function citing(project, r) {
    if (!r.acts) return r;
    const { acts, ...rest } = r;
    if (r.project !== project || awayFrom(project)) return rest;
    const mine = acts.map((id) => actIn(store.db, project, id)).filter((a) => a && store.holdsAct(project, a) && store.mayCite(project, a));
    const lengths = MEASURES[r.measure]?.shot_length ? lengthsOf(mine) : null;
    return { ...rest, acts: mine.map((a) => a.id), ...(lengths ? { lengths } : {}) };
  }

  // A story-record address as an object, or null when the address is not one of these. rest: nothing is
  // left out, for the rest of a list (read-parts.mjs): { limit } when that many of it were asked for.
  function read(uri, bound = null, rest = false) {
    const role = roleView.read(uri, bound);
    if (role) return role;
    let m;
    // Asked without a limit, all there is is found, as many are given as the read gives by itself, and the
    // rest is counted with its address.
    const listed = (keys, query, asked, find) => {
      const out = { uri, ...find(query.has('limit') ? asked : { ...asked, limit: Infinity }) };
      return query.has('limit') || rest ? out : [].concat(keys).reduce((x, key) => firstOf(x, key, asked.limit), out);
    };
    // With the clips an answer lists goes what was written of the happenings they belong to.
    const withWritten = (project, reader, out, clips) => { const its = happeningsOf(store, project, reader, clips(out).map((x) => x.asset).filter(Boolean)); return its.length ? { ...out, happenings: its } : out; };
    const found = (v, what, id) => {
      if (!v) throw new Refusal({ field: 'uri', fix: `no ${what} ${id}.` }, 404);
      return v;
    };
    if ((m = /^cut0:\/\/decision\/(d\d+)$/.exec(uri))) return { uri, decision: found(viewOf.decision(m[1]), 'decision', m[1]) };
    if ((m = /^cut0:\/\/precedent\/(t\d+)$/.exec(uri))) {
      const p = found(viewOf.precedent(m[1]), 'precedent', m[1]);
      return { uri, precedent: { ...p, source: located(p.source) } };
    }
    if ((m = /^cut0:\/\/branch\/(b\d+)$/.exec(uri))) return { uri, branch: withKeeps(found(viewOf.branch(m[1]), 'branch', m[1])) };
    if ((m = /^cut0:\/\/step\/(s\d+)$/.exec(uri))) return { uri, step: found(viewOf.step(m[1]), 'step', m[1]) };
    if ((m = /^cut0:\/\/guide\/(g\d+)$/.exec(uri))) return { uri, guide: found(viewOf.guide(m[1]), 'guide', m[1]) };
    if ((m = /^cut0:\/\/concept\/([a-z0-9-]{1,64})$/.exec(uri))) return { uri, concept: found(viewOf.concept(m[1]), 'concept', m[1]) };
    if ((m = /^cut0:\/\/checks\/([^/]+)$/.exec(uri))) {
      store.needProject(m[1]);
      return { uri, checks: checksHeard(m[1]).map((c) => citing(m[1], checkShown(c))), use: 'Standing checks run on every proposal of ranges and on export_fcpxml; failures come back in checks.failed.' };
    }
    if (uri === 'cut0://identities') return { uri, identities: store.listIdentities() };
    if ((m = /^cut0:\/\/identity\/([a-z0-9-]{1,64})$/.exec(uri))) return { uri, ...found(identityShown(m[1]), 'identity', m[1]) };
    if ((m = /^cut0:\/\/outlet\/([a-z0-9-]{1,64})$/.exec(uri))) return { uri, outlet: found(store.getOutlet(m[1]), 'outlet', m[1]) };
    if ((m = /^cut0:\/\/levels\/([^/]+)$/.exec(uri))) { store.needProject(m[1]); return { uri, ...levelsView(m[1]) }; }
    if (uri === 'cut0://skills') return { uri, skills: store.skills(hears), use: 'The person\'s skill with each concept: met, guided, unaided and explained. Learned means done unaided in a later work. There are no scores.' };
    if ((m = /^cut0:\/\/bible\/([a-z0-9-]{1,64})$/.exec(uri))) { found(store.getIdentity(m[1]), 'identity', m[1]); return { uri, mimeType: 'text/markdown', markdown: bibleOf(m[1]) }; }
    if ((m = /^cut0:\/\/fact\/(rf\d+)$/.exec(uri))) {
      const rf = store.getRangeFact(m[1]);
      if (!rf) throw new Refusal({ field: 'uri', fix: `no fact ${m[1]}.` }, 404);
      if (!seen(rf.project, rf.class)) {
        throw new Refusal({ field: 'uri', fix: `no fact ${m[1]}.` }, 404);
      }
      if (!shown({ asset: rf.asset, in_s: rf.from_s, out_s: rf.to_s })) {
        throw new Refusal({ field: 'uri', fix: `${m[1]} is about media the owner holds; it is not shared.` }, 403);
      }
      return { uri, fact: rf };
    }
    if ((m = /^cut0:\/\/(fact|override|arc|series|setup|payoff|reference|lift|conflict)\/([a-z]\d+)$/.exec(uri))) return { uri, [m[1]]: found(levelRecordView(m[1], m[2]), m[1], m[2]) };
    if (uri === 'cut0://concepts') {
      const allConcepts = store.listConcepts();
      const labelById = new Map(allConcepts.map((c) => [c.id, c.prefLabel]));
      return {
        uri,
        concepts: allConcepts.map((c) => {
          const broaderLabels = (c.broader ?? []).map((id) => ({ id, label: labelById.get(id) ?? id }));
          return {
            id: c.id,
            uri: c.uri,
            label: c.prefLabel,
            aliases: c.altLabel,
            broader: c.broader,
            broader_labels: broaderLabels,
            ...(broaderLabels.length ? { broader_label: broaderLabels[0].label } : {}),
            narrower: c.narrower,
          };
        }),
      };
    }
    if (uri === 'cut0://limits') return limitsRead();
    if (uri === 'cut0://vocabulary') return { uri, ...vocabulary(bound), use: 'Words for writing find phrasings in the owner\'s terms. No records.' };
    if ((m = /^cut0:\/\/film\/([^/]+)$/.exec(uri))) return { uri, ...filmChoices(store, m[1], { seen, shown }) };
    if (uri.startsWith('cut0://compare/')) {
      const cm = /^cut0:\/\/compare\/([^/]+)\/([^/]+)\/([^/]+)$/.exec(uri);
      if (!cm) throw new Refusal({ field: 'uri', fix: 'compare address is cut0://compare/<project>/<a>/<b> (refs: branch b<n>, export x<n>, scene sc<n>, or sequence a<hex>).' });
      let proj; let refA; let refB;
      try {
        proj = decodeURIComponent(cm[1]);
        refA = decodeURIComponent(cm[2]);
        refB = decodeURIComponent(cm[3]);
      } catch {
        throw new Refusal({ field: 'uri', fix: 'compare address is cut0://compare/<project>/<a>/<b>.' });
      }
      return { uri, ...compareVersions(store, proj, refA, refB, { techniques: true, reader: { owner: false, seen, shown, lane: calling.getStore() ?? null } }) };
    }
    if (uri.startsWith('cut0://sent-compare/')) {
      const scm = /^cut0:\/\/sent-compare\/([^/?]+)\/([^/?]+)\/([^/?]+)$/.exec(uri);
      if (!scm) throw new Refusal({ field: 'uri', fix: 'sent-compare address is cut0://sent-compare/<project>/<prev>/<cur>.' });
      let proj; let a; let b;
      try { proj = decodeURIComponent(scm[1]); a = decodeURIComponent(scm[2]); b = decodeURIComponent(scm[3]); } catch { throw new Refusal({ field: 'uri', fix: 'sent-compare address is cut0://sent-compare/<project>/<prev>/<cur>.' }); }
      return { uri, ...compareProjectSent(store, proj, a, b) };
    }
    if (uri.startsWith('cut0://sent-films/')) {
      const sm = /^cut0:\/\/sent-films\/([^/?]+)$/.exec(uri);
      if (!sm) throw new Refusal({ field: 'uri', fix: 'sent-films address is cut0://sent-films/<project>.' });
      let proj;
      try { proj = decodeURIComponent(sm[1]); } catch { throw new Refusal({ field: 'uri', fix: 'sent-films address is cut0://sent-films/<project>.' }); }
      return { uri, ...readSentLedger(store, proj, { reader: { owner: false, seen, shown, lane: calling.getStore() ?? null } }) };
    }
    if ((m = /^cut0:\/\/film-shape\/([^/?]+)(?:\/([^/?]+))?$/.exec(uri)) && filmShape) {
      let [proj, cut] = [];
      try { [proj, cut] = [decodeURIComponent(m[1]), m[2] ? decodeURIComponent(m[2]) : null]; } catch { throw new Refusal({ field: 'uri', fix: 'film-shape address is cut0://film-shape/<project> or cut0://film-shape/<project>/<cut>.' }); }
      return filmShape.read(proj, cut, { owner: false, seen, shown, lane: calling.getStore() ?? null }).then((r) => ({ uri, ...r }));
    }
    if (uri.startsWith('cut0://song/') && filmCut?.songs) {
      const { project, song, at, scene, on, long, then, into } = songAsked(uri); const reader = { owner: false, seen, speechSeen, shown, lane: calling.getStore() ?? null };
      if (song !== null && then) return twoFor(uri, { store, project, filmCut, song, then, at, into, reader });
      if (song !== null && (scene !== null || long !== null)) return passagesFor(uri, { store, project, filmCut, song, scene, long, on, reader });
      if (scene !== null) return songsFor(uri, { store, project, filmCut, scene, on, reader });
      return song === null ? songsTold(uri, filmCut.songs.list(project, reader)) : filmCut.songs.of(project, song, reader).then((s) => songTold(addressOf(uri, project, s.ref), s, at));
    }
    if (uri.startsWith('cut0://fits/') && filmCut?.fits) return filmCut.fits.at({ ...fitsAsked(uri), reader: { owner: false, seen, speechSeen, shown, lane: calling.getStore() ?? null } }).then((a) => fitsTold(uri, a));
    if (uri.startsWith('cut0://repeats/')) {
      const rm = /^cut0:\/\/repeats\/([^/?]+)$/.exec(uri);
      if (!rm) throw new Refusal({ field: 'uri', fix: 'repeats address is cut0://repeats/<project>.' });
      let proj;
      try { proj = decodeURIComponent(rm[1]); } catch { throw new Refusal({ field: 'uri', fix: 'repeats address is cut0://repeats/<project>.' }); }
      return { uri, ...projectRepeats(store, proj, { reader: { owner: false, seen, shown, lane: calling.getStore() ?? null } }) };
    }
    if (uri.startsWith('cut0://story-plan/')) {
      const spm = /^cut0:\/\/story-plan\/([^/?]+)$/.exec(uri);
      if (!spm) throw new Refusal({ field: 'uri', fix: 'story-plan address is cut0://story-plan/<project>.' });
      let proj;
      try { proj = decodeURIComponent(spm[1]); } catch { throw new Refusal({ field: 'uri', fix: 'story-plan address is cut0://story-plan/<project>.' }); }
      return { uri, ...readStoryPlan(store, proj, { reader: { owner: false, seen, shown, lane: calling.getStore() ?? null } }) };
    }
    if (uri.startsWith('cut0://stories/')) return readStoriesAt(store, uri, { reader: { owner: false, seen, shown, lane: calling.getStore() ?? null }, cutStory: (...a) => filmCut?.story?.(...a) ?? null, rulings: standingAll });
    if (uri.startsWith('cut0://continuity/')) {
      const qIdx = uri.indexOf('?');
      const baseUri = qIdx >= 0 ? uri.slice(0, qIdx) : uri;
      const query = qIdx >= 0 ? new URLSearchParams(uri.slice(qIdx + 1)) : null;
      const cm = /^cut0:\/\/continuity\/([^/]+)(?:\/([^/]+))?$/.exec(baseUri);
      if (!cm) throw new Refusal({ field: 'uri', fix: 'continuity address is cut0://continuity/<project> or cut0://continuity/<project>/<scene>.' });
      let proj; let scene = null;
      try {
        proj = decodeURIComponent(cm[1]);
        scene = cm[2] !== undefined ? decodeURIComponent(cm[2]) : null;
      } catch {
        throw new Refusal({ field: 'uri', fix: 'continuity address is cut0://continuity/<project> or cut0://continuity/<project>/<scene>.' });
      }
      let loudnessLu;
      let version = null;
      let limit = null;
      if (query) {
        if (query.has('limit')) {
          limit = Number(query.get('limit'));
          if (!Number.isInteger(limit) || limit < 1 || limit > 5000) throw new Refusal({ field: 'limit', fix: 'limit is how many findings to give whole, 1 to 5000.' });
        }
        if (query.has('loudness_lu')) loudnessLu = checkLoudnessThreshold(query.get('loudness_lu'), 'loudness_lu');
        if (query.has('version')) version = query.get('version');
      }
      return continuityForAgent({ uri, ...(version ? { all_problems: problemsAt(proj, version) } : {}), ...continuityOf(store, proj, { scene, ...(version ? { version } : {}), ...(loudnessLu !== undefined ? { loudnessLu } : {}), reader: { owner: false, seen, speechSeen, shown, lane: calling.getStore() ?? null } }) }, { project: proj, scene, version, limit, rest });
    }
    if (uri.startsWith('cut0://moments/')) {
      const qIdx = uri.indexOf('?');
      const baseUri = qIdx >= 0 ? uri.slice(0, qIdx) : uri;
      const query = qIdx >= 0 ? new URLSearchParams(uri.slice(qIdx + 1)) : new URLSearchParams();
      const mm = /^cut0:\/\/moments\/([^/]+)$/.exec(baseUri);
      if (!mm) throw new Refusal({ field: 'uri', fix: 'moments address is cut0://moments/<project>[?from=&to=&max_s=&in_film=false&sort=climax&limit=&min_score=].' });
      let proj;
      try { proj = decodeURIComponent(mm[1]); } catch { throw new Refusal({ field: 'uri', fix: 'moments address is cut0://moments/<project>.' }); }
      const reader = { owner: false, seen, speechSeen, shown, lane: calling.getStore() ?? null };
      return withWritten(proj, reader, listed('moments', query, parseMomentsQuery(query), (asked) => {
        const out = rankMoments(store, proj, asked, reader); const told = seenTold(store, proj, reader);
        return inEvening(proj, { ...out, moments: out.moments.map((x) => ({ ...x, ...told(x.asset, x.in_s, x.out_s) })) });
      }), (x) => x.moments);
    }
    if ((m = /^cut0:\/\/seconds\/([^/?]+)\/([^/?]+)(?:\?(.*))?$/.exec(uri))) {
      let proj; let clip;
      try { [proj, clip] = [decodeURIComponent(m[1]), decodeURIComponent(m[2])]; } catch { throw new Refusal({ field: 'uri', fix: 'seconds address is cut0://seconds/<project>/<clip>[?long=3].' }); }
      return { uri, ...tellSeconds(store, proj, clip, parseSecondsQuery(new URLSearchParams(m[3] ?? '')), { owner: false, seen, speechSeen, shown, lane: calling.getStore() ?? null }) };
    }
    if ((m = /^cut0:\/\/turns\/([^/?]+)(?:\?(.*))?$/.exec(uri))) {
      let proj; try { proj = decodeURIComponent(m[1]); } catch { throw new Refusal({ field: 'uri', fix: 'turns address is cut0://turns/<project>[?kind=joke&asset=<clip>].' }); }
      return { uri, ...tellTurns(store, proj, parseTurns(new URLSearchParams(m[2] ?? '')), { ...reader(), lane: calling.getStore() ?? null }) };
    }
    if ((m = /^cut0:\/\/pairs\/([^/?]+)(?:\/([^/?]+))?(?:\?(.*))?$/.exec(uri))) {
      let proj; let of;
      try { [proj, of] = [decodeURIComponent(m[1]), m[2] ? decodeURIComponent(m[2]) : null]; } catch { throw new Refusal({ field: 'uri', fix: 'pairs address is cut0://pairs/<project>[/<happening>][?kind=boast].' }); }
      const query = new URLSearchParams(m[3] ?? ''); return { uri, ...tellPairs(store, proj, of, parsePairs(query), { ...reader(), lane: calling.getStore() ?? null }) };
    }
    if ((m = /^cut0:\/\/links\/([^/?]+)(?:\?(.*))?$/.exec(uri))) {
      let proj; try { proj = decodeURIComponent(m[1]); } catch { throw new Refusal({ field: 'uri', fix: 'links address is cut0://links/<project>[?asset=<clip>&t=<second>&kind=joke].' }); }
      return tellLinks(store, proj, parseLinks(new URLSearchParams(m[2] ?? '')), { ...reader(), lane: calling.getStore() ?? null }).then((out) => { compareLinks?.(proj); return { uri, ...out }; });
    }
    if (uri.startsWith('cut0://coverage/')) {
      const qIdx = uri.indexOf('?');
      const baseUri = qIdx >= 0 ? uri.slice(0, qIdx) : uri;
      const query = qIdx >= 0 ? new URLSearchParams(uri.slice(qIdx + 1)) : new URLSearchParams();
      const cm = /^cut0:\/\/coverage\/([^/]+)$/.exec(baseUri);
      if (!cm) throw new Refusal({ field: 'uri', fix: 'coverage address is cut0://coverage/<project>[?prefix=&layer=&missing_only=true].' });
      let proj;
      try { proj = decodeURIComponent(cm[1]); } catch { throw new Refusal({ field: 'uri', fix: 'coverage address is cut0://coverage/<project>.' }); }
      return { uri, ...projectCoverage(store, proj, parseCoverageQuery(query), { owner: false, seen, shown, lane: calling.getStore() ?? null }) };
    }
    if (uri.startsWith('cut0://copies/')) {
      const qIdx = uri.indexOf('?');
      const baseUri = qIdx >= 0 ? uri.slice(0, qIdx) : uri;
      const query = qIdx >= 0 ? new URLSearchParams(uri.slice(qIdx + 1)) : new URLSearchParams();
      const cm = /^cut0:\/\/copies\/([^/]+)$/.exec(baseUri);
      if (!cm) throw new Refusal({ field: 'uri', fix: 'copies address is cut0://copies/<project>[?asset=<aid>].' });
      let proj;
      try { proj = decodeURIComponent(cm[1]); } catch { throw new Refusal({ field: 'uri', fix: 'copies address is cut0://copies/<project>.' }); }
      return { uri, ...projectCopies(store, proj, parseCopiesQuery(query), { owner: false, seen, shown, lane: calling.getStore() ?? null }) };
    }
    if (uri.startsWith('cut0://ledger/')) {
      const qIdx = uri.indexOf('?');
      const baseUri = qIdx >= 0 ? uri.slice(0, qIdx) : uri;
      const query = qIdx >= 0 ? new URLSearchParams(uri.slice(qIdx + 1)) : new URLSearchParams();
      const lm = /^cut0:\/\/ledger\/([^/]+)$/.exec(baseUri);
      if (!lm) throw new Refusal({ field: 'uri', fix: 'ledger address is cut0://ledger/<project>[?view=all|unused|around|duplicates|version|claims&version=&part=&min_score=4&limit=].' });
      let proj;
      try { proj = decodeURIComponent(lm[1]); } catch { throw new Refusal({ field: 'uri', fix: 'ledger address is cut0://ledger/<project>.' }); }
      return listed(['unused_moments', 'around', 'duplicate_uses'], query, parseLedgerQuery(query), (asked) => projectLedger(store, proj, asked, { owner: false, seen, shown, lane: calling.getStore() ?? null }));
    }
    if (uri.startsWith('cut0://shots/')) {
      const qIdx = uri.indexOf('?');
      const baseUri = qIdx >= 0 ? uri.slice(0, qIdx) : uri;
      const query = qIdx >= 0 ? new URLSearchParams(uri.slice(qIdx + 1)) : new URLSearchParams();
      const sm = /^cut0:\/\/shots\/([^/]+)(?:\/([^/]+))?$/.exec(baseUri);
      if (!sm) throw new Refusal({ field: 'uri', fix: 'shots address is cut0://shots/<project>[/<version>][?part=&limit=].' });
      let proj; let ver = null;
      try {
        proj = decodeURIComponent(sm[1]);
        ver = sm[2] ? decodeURIComponent(sm[2]) : null;
      } catch { throw new Refusal({ field: 'uri', fix: 'shots address is cut0://shots/<project>[/<version>].' }); }
      const pq = parseShotsQuery(query);
      return listed('shots', query, pq, ({ limit }) => shotsOfVersion(store, proj, ver ?? pq.version, { limit, techniques: true }, { owner: false, seen, shown, lane: calling.getStore() ?? null }));
    }
    if (uri.startsWith('cut0://export-checks/')) {
      const qIdx = uri.indexOf('?');
      const baseUri = qIdx >= 0 ? uri.slice(0, qIdx) : uri;
      const query = qIdx >= 0 ? new URLSearchParams(uri.slice(qIdx + 1)) : new URLSearchParams();
      const em = /^cut0:\/\/export-checks\/([^/]+)(?:\/([^/]+))?$/.exec(baseUri);
      if (!em) throw new Refusal({ field: 'uri', fix: 'export-checks address is cut0://export-checks/<project>[/<export>][?version=&scene=].' });
      let proj; let expId = null;
      try {
        proj = decodeURIComponent(em[1]);
        expId = em[2] ? decodeURIComponent(em[2]) : null;
      } catch { throw new Refusal({ field: 'uri', fix: 'export-checks address is cut0://export-checks/<project>[/<export>].' }); }
      const pq = parseExportChecksQuery(query);
      return { uri, ...(pq.version ? { all_problems: problemsAt(proj, pq.version) } : {}), ...readExportChecks(store, proj, { ...pq, exportId: expId ?? pq.exportId }, { owner: false, seen, shown, lane: calling.getStore() ?? null }) };
    }
    if (uri.startsWith('cut0://people-moments/')) {
      const qIdx = uri.indexOf('?');
      const baseUri = qIdx >= 0 ? uri.slice(0, qIdx) : uri;
      const query = qIdx >= 0 ? new URLSearchParams(uri.slice(qIdx + 1)) : new URLSearchParams();
      const pm = /^cut0:\/\/people-moments\/([^/]+)$/.exec(baseUri);
      if (!pm) throw new Refusal({ field: 'uri', fix: 'people-moments address is cut0://people-moments/<project>[?asset=&person=&strangers=true&me_alone=true&limit=].' });
      let proj;
      try { proj = decodeURIComponent(pm[1]); } catch { throw new Refusal({ field: 'uri', fix: 'people-moments address is cut0://people-moments/<project>.' }); }
      const people = listed('moments', query, parsePeopleMomentsQuery(query), (asked) => peoplePerMoment(store, proj, asked, { owner: false, seen, shown, lane: calling.getStore() ?? null }));
      return query.has('limit') ? people : peopleForAgent(people, { project: proj, query: query.toString(), rest });
    }
    if (uri.startsWith('cut0://speech-meta/')) {
      const qIdx = uri.indexOf('?');
      const baseUri = qIdx >= 0 ? uri.slice(0, qIdx) : uri;
      const query = qIdx >= 0 ? new URLSearchParams(uri.slice(qIdx + 1)) : new URLSearchParams();
      const sm = /^cut0:\/\/speech-meta\/([^/]+)$/.exec(baseUri);
      if (!sm) throw new Refusal({ field: 'uri', fix: 'speech-meta address is cut0://speech-meta/<project>[?asset=&delivery=to_camera|background&mentions_name=true&limit=].' });
      let proj;
      try { proj = decodeURIComponent(sm[1]); } catch { throw new Refusal({ field: 'uri', fix: 'speech-meta address is cut0://speech-meta/<project>.' }); }
      return listed('lines', query, parseSpeechMetaQuery(query), (asked) => speechMetaOfProject(store, proj, asked, { owner: false, seen, shown, lane: calling.getStore() ?? null }));
    }
    if (uri.startsWith('cut0://fusion/')) {
      const qIdx = uri.indexOf('?');
      const baseUri = qIdx >= 0 ? uri.slice(0, qIdx) : uri;
      const query = qIdx >= 0 ? new URLSearchParams(uri.slice(qIdx + 1)) : new URLSearchParams();
      const fm = /^cut0:\/\/fusion\/([^/]+)(?:\/([^/]+))?$/.exec(baseUri);
      if (!fm) throw new Refusal({ field: 'uri', fix: 'fusion address is cut0://fusion/<project>[/<asset>][?song=&kind=&min_lead_s=&max_lead_s=&include_words=&limit=].' });
      let proj; let aid = null;
      try {
        proj = decodeURIComponent(fm[1]);
        aid = fm[2] ? decodeURIComponent(fm[2]) : null;
      } catch { throw new Refusal({ field: 'uri', fix: 'fusion address is cut0://fusion/<project>[/<asset>].' }); }
      const parsed = parseFusionQuery(query);
      if (aid && !/^a[0-9a-f]{16}$/.test(aid)) throw new Refusal({ field: 'asset', fix: 'asset is an asset id like a0123456789abcdef.' });
      return listed('clips', query, { ...parsed, ...(aid ? { asset: aid } : {}) }, (asked) => fusionOfProject(store, proj, asked, { owner: false, seen, speechSeen, shown, lane: calling.getStore() ?? null }));
    }
    if (uri.startsWith('cut0://flags/')) {
      const qIdx = uri.indexOf('?');
      const baseUri = qIdx >= 0 ? uri.slice(0, qIdx) : uri;
      const query = qIdx >= 0 ? new URLSearchParams(uri.slice(qIdx + 1)) : new URLSearchParams();
      const fm = /^cut0:\/\/flags\/([^/]+)$/.exec(baseUri);
      if (!fm) throw new Refusal({ field: 'uri', fix: 'flags address is cut0://flags/<project>[?kind=number_plate|readable_sign|private_talk|food|strangers&asset=&limit=].' });
      let proj;
      try { proj = decodeURIComponent(fm[1]); } catch { throw new Refusal({ field: 'uri', fix: 'flags address is cut0://flags/<project>.' }); }
      return listed('flags', query, parseFlagsQuery(query), (asked) => projectFlagProposals(store, proj, asked, { owner: false, seen, shown, lane: calling.getStore() ?? null }));
    }
    if (uri.startsWith('cut0://happenings/')) return happeningsForAgent(store, uri, { owner: false, seen, speechSeen, shown, lane: calling.getStore() ?? null });
    if (uri.startsWith('cut0://places/')) {
      const qIdx = uri.indexOf('?');
      const baseUri = qIdx >= 0 ? uri.slice(0, qIdx) : uri;
      const query = qIdx >= 0 ? new URLSearchParams(uri.slice(qIdx + 1)) : new URLSearchParams();
      const plm = /^cut0:\/\/places\/([^/]+)$/.exec(baseUri);
      if (!plm) throw new Refusal({ field: 'uri', fix: 'places address is cut0://places/<project>[?place=&asset=&inferred_only=true&max_gap_s=&limit=].' });
      let proj;
      try { proj = decodeURIComponent(plm[1]); } catch { throw new Refusal({ field: 'uri', fix: 'places address is cut0://places/<project>.' }); }
      // Asked without a limit, the clips of each place are counted over the whole film, then shortened.
      // named: the places that somebody gave a name, with how many clips each has (places-named.mjs).
      const as = { owner: false, seen, shown, lane: calling.getStore() ?? null }; const named = placesNamed(store, proj, as).names; const where = { uri, ...(named.length ? { named } : {}), ...projectPlaces(store, proj, { ...parsePlacesQuery(query), ...(query.has('limit') ? {} : { limit: Infinity }) }, as) };
      return query.has('limit') ? where : placesForAgent(where, { project: proj, query: query.toString(), rest });
    }
    if (uri.startsWith('cut0://song-maps/')) {
      const qIdx = uri.indexOf('?');
      const baseUri = qIdx >= 0 ? uri.slice(0, qIdx) : uri;
      const query = qIdx >= 0 ? new URLSearchParams(uri.slice(qIdx + 1)) : new URLSearchParams();
      const sm = /^cut0:\/\/song-maps\/([^/]+)(?:\/(.+))?$/.exec(baseUri);
      if (!sm) throw new Refusal({ field: 'uri', fix: 'song-maps address is cut0://song-maps/<project>[/<song>].' });
      let proj; let song = null;
      try {
        proj = decodeURIComponent(sm[1]);
        song = sm[2] ? decodeURIComponent(sm[2]) : null;
      } catch { throw new Refusal({ field: 'uri', fix: 'song-maps address is cut0://song-maps/<project>[/<song>].' }); }
      const pq = parseSongMapsQuery(query);
      const who = { owner: false, seen, shown, lane: calling.getStore() ?? null }; const maps = (id, at = uri) => ({ uri: at, ...projectSongMaps(store, proj, { song: id }, who) }); song ??= pq.song ?? null;
      return song && !ASSET_ID.test(song) && filmCut?.songs ? filmCut.songs.reach(proj, song, who).then((s) => maps(s.ref, `cut0://song-maps/${encodeURIComponent(proj)}/${s.ref}`)) : maps(song);
    }
    if (uri.startsWith('cut0://edit-table/')) {
      const qIdx = uri.indexOf('?');
      const baseUri = qIdx >= 0 ? uri.slice(0, qIdx) : uri;
      const query = qIdx >= 0 ? new URLSearchParams(uri.slice(qIdx + 1)) : new URLSearchParams();
      const em = /^cut0:\/\/edit-table\/([^/]+)(?:\/([^/]+))?$/.exec(baseUri);
      if (!em) throw new Refusal({ field: 'uri', fix: 'edit-table address is cut0://edit-table/<project>[/<version>].' });
      let proj; let ver = null;
      try {
        proj = decodeURIComponent(em[1]);
        ver = em[2] ? decodeURIComponent(em[2]) : null;
      } catch { throw new Refusal({ field: 'uri', fix: 'edit-table address is cut0://edit-table/<project>[/<version>].' }); }
      const pq = parseEditTableQuery(query);
      return { uri, ...(/^b\d+$/.test(ver ?? pq.version ?? '') ? { all_problems: problemsAt(proj, ver ?? pq.version) } : {}), ...editTableOfVersion(store, proj, ver ?? pq.version, { owner: false, seen, shown, lane: calling.getStore() ?? null }) };
    }
    // What the owner typed in followed chats, unconfirmed (claude-code/heard.mjs). A run's token is
    // refused before this (bound.mjs); a token capped to class D sees each record withheld.
    if (uri.startsWith('cut0://heard/')) {
      const hm = /^cut0:\/\/heard\/([^/?#]+)$/.exec(uri);
      if (!hm) throw new Refusal({ field: 'uri', fix: 'heard address is cut0://heard/<project>.' });
      let proj;
      try { proj = decodeURIComponent(hm[1]); } catch { throw new Refusal({ field: 'uri', fix: 'heard address is cut0://heard/<project>.' }); }
      store.needProject(proj);
      if (!ofFilm(calling.getStore(), proj)) throw new Refusal({ field: 'uri', fix: `what the owner typed in the chats of a film is read by the agents of that film alone: your work is in project ${filmOfLane(calling.getStore()) ?? binding.getStore()}.` }, 403);
      return { uri, ...heardDoor(store.db, proj, { sharesP: allows('P'), lane: calling.getStore() ?? null, shown: (cls) => seen(proj, cls) }) };
    }
    if (uri.startsWith('cut0://taste/')) {
      const qIdx = uri.indexOf('?');
      const baseUri = qIdx >= 0 ? uri.slice(0, qIdx) : uri;
      const query = qIdx >= 0 ? new URLSearchParams(uri.slice(qIdx + 1)) : new URLSearchParams();
      const tm = /^cut0:\/\/taste\/([^/]+)(?:\/([^/]+))?$/.exec(baseUri);
      if (!tm) throw new Refusal({ field: 'uri', fix: 'taste address is cut0://taste/<project>[/<version>].' });
      let proj; let ver = null;
      try {
        proj = decodeURIComponent(tm[1]);
        ver = tm[2] ? decodeURIComponent(tm[2]) : null;
      } catch { throw new Refusal({ field: 'uri', fix: 'taste address is cut0://taste/<project>[/<version>].' }); }
      const pq = parseTasteQuery(query);
      return { uri, ...(/^b\d+$/.test(ver ?? pq.version ?? '') ? { all_problems: problemsAt(proj, ver ?? pq.version) } : {}), ...evaluateTasteRules(store, proj, ver ?? pq.version, { owner: false, seen, speechSeen, shown, lane: calling.getStore() ?? null }) };
    }
    if (uri.startsWith('cut0://movie-compare/')) {
      const mm = /^cut0:\/\/movie-compare\/([^/?]+)\/([^/?]+)$/.exec(uri);
      if (!mm) throw new Refusal({ field: 'uri', fix: 'movie-compare address is cut0://movie-compare/<project>/<version>.' });
      let proj; let ver;
      try { proj = decodeURIComponent(mm[1]); ver = decodeURIComponent(mm[2]); } catch { throw new Refusal({ field: 'uri', fix: 'movie-compare address is cut0://movie-compare/<project>/<version>.' }); }
      return { uri, ...readMovieCompare(store, proj, ver, { owner: false, seen, shown, lane: calling.getStore() ?? null }) };
    }
    if (uri.startsWith('cut0://history/')) {
      const hm = /^cut0:\/\/history\/([^/?]+)\/([^/?]+)$/.exec(uri);
      if (!hm) throw new Refusal({ field: 'uri', fix: 'history address is cut0://history/<project>/<part>.' });
      let proj; let part;
      try { proj = decodeURIComponent(hm[1]); part = decodeURIComponent(hm[2]); } catch { throw new Refusal({ field: 'uri', fix: 'history address is cut0://history/<project>/<part>.' }); }
      const lane = calling.getStore() ?? null;
      const sc = scopeOf(store, lane);
      if (sc && sc.project !== proj) throw new Refusal({ field: 'project', fix: `your work is in project ${sc.project}: read history inside that project.` }, 403);
      return { uri, all_problems: problemsAt(proj, '<version>'), ...versionResultsOf(store).history(proj, part, { ...reader(), lane }) };
    }
    // What the owner did on a film, as facts (acts.mjs). An agent whose work is in one film reads no other's.
    if (uri.startsWith('cut0://acts/')) {
      const [base, query = ''] = uri.split('?');
      const am = /^cut0:\/\/acts\/([^/]+)$/.exec(base);
      let proj = null;
      try { proj = am && decodeURIComponent(am[1]); } catch { /* refused below */ }
      if (!proj) throw new Refusal({ field: 'uri', fix: 'acts address is cut0://acts/<project>[?kind=&before=&limit=].' });
      oneFilm(proj, 'what the owner did');
      store.needProject(proj);
      const acts = actsOf(store);
      const asked = acts.asked(new URLSearchParams(query), 'cut0://acts');
      const page = (more) => ({ uri, ...acts.read(proj, reader(), { ...asked, ...more }) });
      return asked.limit ? page({}) : actsForAgent(page({}), (limit) => page({ limit }));
    }
    // Whether his rules are broken less often, and what he said more than once (rule-history.mjs).
    if (uri.startsWith('cut0://learning/')) {
      const [base, query = ''] = uri.split('?');
      const lm = /^cut0:\/\/learning\/([^/]+)$/.exec(base);
      let proj = null;
      try { proj = lm && decodeURIComponent(lm[1]); } catch { /* refused below */ }
      if (!proj) throw new Refusal({ field: 'uri', fix: 'learning address is cut0://learning/<project>[?rule=].' });
      oneFilm(proj, 'whether it gets better');
      const past = ruleHistoryOf(store);
      return learningForAgent({ uri, ...past.read(proj, { ...reader(), heard: !bound && allows('P') }, past.asked(new URLSearchParams(query), 'cut0://learning')) }, { project: proj, rest });
    }
    if (uri.startsWith('cut0://readback/')) {
      const qIdx = uri.indexOf('?');
      const baseUri = qIdx >= 0 ? uri.slice(0, qIdx) : uri;
      const query = qIdx >= 0 ? new URLSearchParams(uri.slice(qIdx + 1)) : new URLSearchParams();
      const rm = /^cut0:\/\/readback\/([^/]+)(?:\/([^/]+))?$/.exec(baseUri);
      if (!rm) throw new Refusal({ field: 'uri', fix: 'readback address is cut0://readback/<project>[/<version>][?sequence=<aid>].' });
      let proj; let ver = null;
      try {
        proj = decodeURIComponent(rm[1]);
        ver = rm[2] ? decodeURIComponent(rm[2]) : null;
      } catch { throw new Refusal({ field: 'uri', fix: 'readback address is cut0://readback/<project>[/<version>].' }); }
      const pq = parseReadbackQuery(query);
      return { uri, ...readbackProjectVersion(store, proj, { ...pq, version: ver ?? pq.version }, { owner: false, seen, shown, lane: calling.getStore() ?? null }) };
    }
    if (uri.startsWith('cut0://resolve/')) {
      const qIdx = uri.indexOf('?');
      const baseUri = qIdx >= 0 ? uri.slice(0, qIdx) : uri;
      const query = qIdx >= 0 ? new URLSearchParams(uri.slice(qIdx + 1)) : new URLSearchParams();
      const rm = /^cut0:\/\/resolve\/([^/]+)\/([^/]+)$/.exec(baseUri);
      if (!rm) throw new Refusal({ field: 'uri', fix: 'resolve address is cut0://resolve/<project>/<sequence>?t=<seconds or timecode>.' });
      let proj; let sequence;
      try {
        proj = decodeURIComponent(rm[1]);
        sequence = decodeURIComponent(rm[2]);
      } catch {
        throw new Refusal({ field: 'uri', fix: 'resolve address is cut0://resolve/<project>/<sequence>?t=<seconds or timecode>.' });
      }
      return { uri, ...resolveTimecode(store, proj, { sequence, t: query.get('t'), reader: { owner: false, seen, shown, lane: calling.getStore() ?? null } }) };
    }
    if (uri.startsWith('cut0://references/')) {
      const qIdx = uri.indexOf('?');
      const baseUri = qIdx >= 0 ? uri.slice(0, qIdx) : uri;
      const query = qIdx >= 0 ? new URLSearchParams(uri.slice(qIdx + 1)) : new URLSearchParams();
      const rm = /^cut0:\/\/references\/([^/]+)$/.exec(baseUri);
      if (!rm) throw new Refusal({ field: 'uri', fix: 'references address is cut0://references/<project>[?asset=<aid>&version=<ref>].' });
      let proj;
      try { proj = decodeURIComponent(rm[1]); } catch { throw new Refusal({ field: 'uri', fix: 'references address is cut0://references/<project>.' }); }
      return {
        uri,
        ...projectReferences(store, proj, {
          asset: query.get('asset') || null,
          version: query.get('version') || null,
          reader: { owner: false, seen, shown, lane: calling.getStore() ?? null },
        }),
      };
    }
    if (uri.startsWith('cut0://problems/')) {
      const takes = 'problems address is cut0://problems/<project>/<version>[?limit=<n>]: one at a time, a version of a part ("b12", from cut0://story/<project>) or a cut you sent, by its name (from cut0://sent-films/<project>).';
      const pm = /^cut0:\/\/problems\/([^/?]+)\/([^/?]+)(?:\?limit=(\d{1,4}))?$/.exec(uri);
      if (!pm) throw new Refusal({ field: 'uri', fix: takes });
      let proj; let version;
      try { proj = decodeURIComponent(pm[1]); version = decodeURIComponent(pm[2]); } catch { throw new Refusal({ field: 'uri', fix: takes }); }
      const limit = pm[3] ? Math.max(1, Number(pm[3])) : null;
      const who = { ...reader(), owner: false, seen, speechSeen, shown, lane: calling.getStore() ?? null };
      const out = (all) => (limit || rest ? all : problemsForAgent(all, BUDGET.problems));
      store.needProject(proj);
      const cut = filmCut?.playing(proj, version) ?? null;
      const loud = filmShape?.loud ? (name) => filmShape.loud(proj, name) : null;
      if (cut) return problemsOfCut(store, proj, cut, { limit, reader: who, songs: filmCut?.songs ?? null, shape: filmShape ? (name) => filmShape.read(proj, name, who) : null, loud }).then(out);
      if (!/^(?:[bx]\d+|sc\d+|a[0-9a-f]{16}|film)$/.test(version)) {
        const cuts = readSentLedger(store, proj, { reader: who }).films.map((x) => x.name);
        throw new Refusal({ field: 'version', fix: `${JSON.stringify(version)} is no cut that was sent${cuts.length ? ` (the newest: ${cuts.slice(-5).join(', ')})` : ', and none was sent yet'}, and no version of a part ("b12", from cut0://story/${proj}).` }, 404);
      }
      const own = problemsOf(store, proj, version, { limit, reader: who }); const list = filmCut?.listOf(proj, version)?.list; const of = list ? cutUsed(list) : null;
      return of && filmCut.songs ? songChangesOf(store, proj, of, { reader: who, songs: filmCut.songs, loud }).then((at) => out({ ...own, cut: problemsAt(proj, of), checked: { ...own.checked, 'song changes': at.checked }, ...(at.song_changes.length ? { song_changes: at.song_changes } : {}) })) : out(own);
    }
    if (uri.startsWith('cut0://critic/')) {
      const qIdx = uri.indexOf('?');
      const baseUri = qIdx >= 0 ? uri.slice(0, qIdx) : uri;
      const query = qIdx >= 0 ? new URLSearchParams(uri.slice(qIdx + 1)) : new URLSearchParams();
      const cm = /^cut0:\/\/critic\/([^/]+)\/([^/]+)$/.exec(baseUri);
      if (!cm) throw new Refusal({ field: 'uri', fix: 'critic address is cut0://critic/<project>/<version>[?reference=<aid>].' });
      let proj; let version;
      try {
        proj = decodeURIComponent(cm[1]);
        version = decodeURIComponent(cm[2]);
      } catch {
        throw new Refusal({ field: 'uri', fix: 'critic address is cut0://critic/<project>/<version>[?reference=<aid>].' });
      }
      return {
        uri, all_problems: problemsAt(proj, version),
        ...reviewVersion(store, proj, version, {
          reference: query.get('reference') || null,
          reader: { owner: false, seen, speechSeen, shown, lane: calling.getStore() ?? null },
        }),
      };
    }
    if (uri.startsWith('cut0://faces/')) {
      const qIdx = uri.indexOf('?');
      const baseUri = qIdx >= 0 ? uri.slice(0, qIdx) : uri;
      const query = qIdx >= 0 ? new URLSearchParams(uri.slice(qIdx + 1)) : new URLSearchParams();
      const fm = /^cut0:\/\/faces\/([^/]+)$/.exec(baseUri);
      if (!fm) throw new Refusal({ field: 'uri', fix: 'faces address is cut0://faces/<project>[?version=<ref>&end_s=<n>], or ?clip=<clip>[&at_s=<n>] or ?person=<person> for where else somebody is.' });
      let proj;
      try { proj = decodeURIComponent(fm[1]); } catch { throw new Refusal({ field: 'uri', fix: 'faces address is cut0://faces/<project>.' }); }
      const elsewhere = query.has('clip') || query.has('person');
      for (const k of elsewhere ? ['version', 'end_s'] : ['at_s']) if (query.has(k)) throw new Refusal({ field: k, fix: 'cut0://faces takes version and end_s, or clip (with at_s) or person: one of the two questions at a time.' });
      if (elsewhere) return { uri, ...whereElse(store, proj, { ...askedOf(query), reader: { owner: false, seen, shown, lane: calling.getStore() ?? null } }) };
      const rawEnd = query.get('end_s');
      let endS = 10;
      if (rawEnd !== null && rawEnd !== '') {
        const n = Number(rawEnd);
        if (!Number.isFinite(n) || n <= 0 || n > 300) throw new Refusal({ field: 'end_s', fix: 'end_s is a positive number of seconds up to 300.' });
        endS = n;
      }
      return {
        uri,
        ...facesOfProject(store, proj, {
          version: query.get('version') || null,
          endS,
          reader: { owner: false, seen, shown, lane: calling.getStore() ?? null },
        }),
      };
    }
    if (uri.startsWith('cut0://presence/')) {
      const qIdx = uri.indexOf('?');
      const baseUri = qIdx >= 0 ? uri.slice(0, qIdx) : uri;
      const query = qIdx >= 0 ? new URLSearchParams(uri.slice(qIdx + 1)) : new URLSearchParams();
      const pm = /^cut0:\/\/presence\/([^/]+)(?:\/([^/]+))?$/.exec(baseUri);
      if (!pm) throw new Refusal({ field: 'uri', fix: 'presence address is cut0://presence/<project>[/<version>][?scene=<id>].' });
      let proj; let ver = null;
      try {
        proj = decodeURIComponent(pm[1]);
        ver = pm[2] ? decodeURIComponent(pm[2]) : (query.get('version') || null);
      } catch {
        throw new Refusal({ field: 'uri', fix: 'presence address is cut0://presence/<project>[/<version>].' });
      }
      return presenceForAgent({
        uri,
        ...presenceOfProject(store, proj, {
          version: ver,
          scene: query.get('scene') || null,
          reader: { owner: false, seen, shown, lane: calling.getStore() ?? null },
        }),
      }, { project: proj, rest });
    }
    if (uri.startsWith('cut0://assemble/')) {
      const qIdx = uri.indexOf('?');
      const baseUri = qIdx >= 0 ? uri.slice(0, qIdx) : uri;
      const query = qIdx >= 0 ? new URLSearchParams(uri.slice(qIdx + 1)) : new URLSearchParams();
      const am = /^cut0:\/\/assemble\/([^/]+)\/(.+)$/.exec(baseUri);
      if (!am) throw new Refusal({ field: 'uri', fix: 'assemble address is cut0://assemble/<project>/<song>[?from=&to=&reference=&max_s=&in_film=&target_shot_s=&start_s=&end_s=&limit=&speech_aware=&split_edits=&split_s=&duck_music=&duck_db=].' });
      let proj; let song;
      try {
        proj = decodeURIComponent(am[1]);
        song = decodeURIComponent(am[2]);
      } catch {
        throw new Refusal({ field: 'uri', fix: 'assemble address is cut0://assemble/<project>/<song>.' });
      }
      if (query.has('project') || query.has('song')) {
        throw new Refusal({ field: 'uri', fix: 'project and song go in the path of cut0://assemble/<project>/<song>, not in the query string.' });
      }
      const opts = parseAssembleQuery(query, { requireSong: false });
      const who = { owner: false, seen, speechSeen, shown, lane: calling.getStore() ?? null }; const made = (id, at = uri) => ({ uri: at, ...assembleBeatFit(store, proj, { ...opts, song: id }, who) });
      return !ASSET_ID.test(song) && filmCut?.songs ? filmCut.songs.reach(proj, song, who).then((s) => made(s.ref, addressOf(uri, proj, s.ref))) : made(song);
    }
    if (uri.startsWith('cut0://notes/')) {
      const qIdx = uri.indexOf('?');
      const baseUri = qIdx >= 0 ? uri.slice(0, qIdx) : uri;
      const query = qIdx >= 0 ? new URLSearchParams(uri.slice(qIdx + 1)) : new URLSearchParams();
      const nm = /^cut0:\/\/notes\/([^/]+)(?:\/([^/]+))?$/.exec(baseUri);
      if (!nm) throw new Refusal({ field: 'uri', fix: 'notes address is cut0://notes/<project>[/<scene>][?status=open|answered|all].' });
      let proj; let sc = null;
      try {
        proj = decodeURIComponent(nm[1]);
        sc = nm[2] !== undefined ? decodeURIComponent(nm[2]) : null;
      } catch {
        throw new Refusal({ field: 'uri', fix: 'notes address is cut0://notes/<project>[/<scene>].' });
      }
      if (query.has('project')) throw new Refusal({ field: 'uri', fix: 'project goes in the path of cut0://notes/<project>, not in the query string.' });
      const parsed = parseNotesQuery(query);
      return {
        uri,
        ...notesOfProject(store, proj, {
          scene: sc ?? parsed.scene,
          status: parsed.status,
          reader: { owner: false, seen, speechSeen, shown, lane: calling.getStore() ?? null },
        }),
      };
    }
    if (uri.startsWith('cut0://speech/')) {
      const qIdx = uri.indexOf('?');
      const baseUri = qIdx >= 0 ? uri.slice(0, qIdx) : uri;
      const query = qIdx >= 0 ? new URLSearchParams(uri.slice(qIdx + 1)) : new URLSearchParams();
      const sm = /^cut0:\/\/speech\/([^/]+)$/.exec(baseUri);
      if (!sm) throw new Refusal({ field: 'uri', fix: 'speech address is cut0://speech/<project>[?q=<query>&asset=<aid>&speaker=speaker-1&takes=1&partly=1&limit=<n>].' });
      let proj;
      try { proj = decodeURIComponent(sm[1]); } catch { throw new Refusal({ field: 'uri', fix: 'speech address is cut0://speech/<project>.' }); }
      if (query.has('project')) throw new Refusal({ field: 'uri', fix: 'project goes in the path of cut0://speech/<project>, not in the query string.' });
      const what = parseSpeechQuery(query); const reader = { owner: false, seen, speechSeen, shown, lane: calling.getStore() ?? null, unread };
      const spoken = withWritten(proj, reader, listed(what.partly ? 'partly' : what.takes ? 'said_again' : 'hits', query, what, (asked) => inEvening(proj, searchSpeech(store, proj, asked, reader))), (x) => x.hits ?? x.said_again?.flatMap((g) => g.takes) ?? []);
      return query.get('q') && !what.partly ? saysLooked(spoken, (spoken.hits ?? spoken.said_again)?.length, lookedFor(proj, { asset: query.get('asset'), speech: true })) : spoken;
    }
    if (uri.startsWith('cut0://facts/')) {
      const qIdx = uri.indexOf('?');
      const baseUri = qIdx >= 0 ? uri.slice(0, qIdx) : uri;
      const query = qIdx >= 0 ? new URLSearchParams(uri.slice(qIdx + 1)) : new URLSearchParams();
      const fm = /^cut0:\/\/facts\/([^/]+)$/.exec(baseUri);
      if (!fm) throw new Refusal({ field: 'uri', fix: 'facts address is cut0://facts/<project>[?asset=&kind=&label=&q=&source=&checked=&from_s=&to_s=&include_measured=&analyzer=&version=&run=&include_history=&limit=].' });
      let proj;
      try { proj = decodeURIComponent(fm[1]); } catch { throw new Refusal({ field: 'uri', fix: 'facts address is cut0://facts/<project>.' }); }
      if (query.has('project')) throw new Refusal({ field: 'uri', fix: 'project goes in the path of cut0://facts/<project>, not in the query string.' });
      const facts = listed('facts', query, parseFactsQuery(query), (asked) => queryRangeFacts(store, proj, asked, { owner: false, seen, speechSeen, shown, lane: calling.getStore() ?? null, leftOut }, { bound }));
      const given = query.has('limit') ? facts : factsForAgent(facts, { project: proj, query: query.toString(), rest });
      return query.get('q') ? saysLooked(given, facts.facts.length, lookedFor(proj, { asset: query.get('asset'), said: ['speech', 'records'], words: false, found: facts.facts.length })) : given;
    }
    if (uri.startsWith('cut0://footage/')) {
      const qIdx = uri.indexOf('?');
      const baseUri = qIdx >= 0 ? uri.slice(0, qIdx) : uri;
      const query = qIdx >= 0 ? new URLSearchParams(uri.slice(qIdx + 1)) : new URLSearchParams();
      const fm = /^cut0:\/\/footage\/([^/]+)$/.exec(baseUri);
      if (!fm) throw new Refusal({ field: 'uri', fix: 'footage address is cut0://footage/<project>[?view=ranges|clips|laughs|takes|angles|retakes|beats|concepts|people&seen=&sound=&person=&camera_motion=&framing=&no_speech=true&...].' });
      let proj;
      try { proj = decodeURIComponent(fm[1]); } catch { throw new Refusal({ field: 'uri', fix: 'footage address is cut0://footage/<project>.' }); }
      if (query.has('project')) throw new Refusal({ field: 'uri', fix: 'project goes in the path of cut0://footage/<project>, not in the query string.' });
      const parsed = parseFootageQuery(query);
      const rdr = { owner: false, seen, speechSeen, shown, lane: calling.getStore() ?? null, unread };
      // An agent that says how many it wants gets that many whole, any other the best in a line each.
      const key = { ranges: 'matches', clips: 'matches', people: 'people', takes: 'pairs', laughs: 'laughs', angles: 'angles', retakes: 'retakes' }[parsed.view];
      const short = key === 'matches' && !query.has('limit') && !(rest && rest.limit);
      const best = (res) => (rest ? { uri, ...res } : firstOf({ uri, ...res }, 'matches', BEST));
      if (parsed.visual_q) {
        return queryFootageAsync(store, proj, { ...parsed, ...(short ? { short } : {}) }, rdr, { bound, dataDir, ...(heavy ? { heavy } : {}) }).then((res) => inEvening(proj, res)).then((res) => (short ? best(res) : { uri, ...res }));
      }
      let raw = null;
      const ask = (asked) => inEvening(proj, (raw = queryFootage(store, proj, asked, rdr, { bound, dataDir })));
      const answer = () => (short ? best(ask({ ...parsed, short })) : key ? listed(key, query, IN_LINES.has(key) && !query.has('limit') ? { ...parsed, limit: BEST } : parsed, ask) : { uri, ...ask(parsed) });
      return withPictureWords(answer, { dataDir, heavy, raw: () => raw });
    }
    if (uri.startsWith('cut0://analyzers/')) {
      const qIdx = uri.indexOf('?');
      const baseUri = qIdx >= 0 ? uri.slice(0, qIdx) : uri;
      const query = qIdx >= 0 ? new URLSearchParams(uri.slice(qIdx + 1)) : new URLSearchParams();
      const am = /^cut0:\/\/analyzers\/([^/]+)$/.exec(baseUri);
      if (!am) throw new Refusal({ field: 'uri', fix: 'analyzers address is cut0://analyzers/<project>[?layer=&asset=&run_a=&run_b=].' });
      let proj;
      try { proj = decodeURIComponent(am[1]); } catch { throw new Refusal({ field: 'uri', fix: 'analyzers address is cut0://analyzers/<project>.' }); }
      if (query.has('project')) throw new Refusal({ field: 'uri', fix: 'project goes in the path of cut0://analyzers/<project>, not in the query string.' });
      const inventory = listed('multi_run_assets', query, parseAnalyzersQuery(query), (asked) => analyzersOfProject(store, proj, asked, { owner: false, seen, speechSeen, shown, lane: calling.getStore() ?? null }));
      return query.has('limit') || query.has('asset') ? inventory : analyzersForAgent(inventory, { project: proj, rest });
    }
    if (uri.startsWith('cut0://explain/')) {
      const qIdx = uri.indexOf('?');
      const baseUri = qIdx >= 0 ? uri.slice(0, qIdx) : uri;
      const query = qIdx >= 0 ? new URLSearchParams(uri.slice(qIdx + 1)) : new URLSearchParams();
      const em = /^cut0:\/\/explain\/([^/]+)(?:\/([^/]+))?$/.exec(baseUri);
      if (!em) throw new Refusal({ field: 'uri', fix: 'explain address is cut0://explain/<project>[/<version>][?compare_to=<ref>&clip=<item>].' });
      let proj; let ver = null;
      try {
        proj = decodeURIComponent(em[1]);
        ver = em[2] !== undefined ? decodeURIComponent(em[2]) : null;
      } catch {
        throw new Refusal({ field: 'uri', fix: 'explain address is cut0://explain/<project>[/<version>].' });
      }
      const effVer = ver ?? (query.get('version') || null);
      return {
        uri,
        ...explainFilm(store, proj, {
          version: effVer,
          compareTo: query.get('compare_to') || null,
          clip: query.get('clip') || null,
          followed: workFolders,
          reader: { owner: false, seen, speechSeen, shown, lane: calling.getStore() ?? null },
        }),
      };
    }
    if (uri.startsWith('cut0://scene/')) {
      const qIdx = uri.indexOf('?');
      const baseUri = qIdx >= 0 ? uri.slice(0, qIdx) : uri;
      const query = qIdx >= 0 ? new URLSearchParams(uri.slice(qIdx + 1)) : new URLSearchParams();
      if ((m = /^cut0:\/\/scene\/([^/]+)\/([^/]+)$/.exec(baseUri))) {
        let scene;
        try { scene = decodeURIComponent(m[2]); } catch { throw new Refusal({ field: 'uri', fix: 'the scene in cut0://scene/<project>/<scene> is a scene id or key, e.g. "sc12".' }); }
        return { uri, ...sceneRanges(store, m[1], scene, { seen, shown }, { version: query.get('version') || null }) };
      }
    }
    if ((m = /^cut0:\/\/story\/([^/]+)(?:\/([^/]+))?$/.exec(uri))) {
      let scene = null;
      try { scene = m[2] ? decodeURIComponent(m[2]) : null; } catch { throw new Refusal({ field: 'uri', fix: 'the scene in cut0://story/<project>/<scene> is a scene id or key, e.g. "sc12" or "opening".' }); }
      return { uri, ...storyForAgent(storyOf(store, m[1], { previews, scene, followed: workFolders, reader: { seen, speechSeen, shown, lane: calling.getStore() ?? null } })) };
    }
    if ((m = /^cut0:\/\/precedents\/([^/]+)(?:\/([^/]+))?$/.exec(uri))) {
      let scene = null;
      try { scene = m[2] ? decodeURIComponent(m[2]) : null; } catch { throw new Refusal({ field: 'uri', fix: 'the scene in cut0://precedents/<project>/<scene> is a scene id or key, e.g. "sc12" or "opening-scene".' }); }
      return { uri, ...precedentsOf(m[1], scene) };
    }
    if (uri === 'cut0://md/glossary') return { uri, mimeType: 'text/markdown', markdown: markdown.glossary() };
    if (uri === 'cut0://ask') return askMap();
    if (uri.startsWith('cut0://ask/')) {
      const m = /^cut0:\/\/ask\/([a-z_]{1,40})(?:\/([a-z_]{1,40}))?$/i.exec(uri);
      const said = m && askTool(FULL_TOOLS, m[1], m[2] ?? null);
      if (said) return said;
      const t = m && FULL_TOOLS.find((x) => x.name === m[1]);
      throw new Refusal({ field: 'uri', fix: t ? `${m[1]} has no field ${m[2]}.${didYouMean(m[2], Object.keys(t.inputSchema.properties))} Its fields: ${Object.keys(t.inputSchema.properties).join(', ')}.` : `ask about a tool: cut0://ask/<tool> or cut0://ask/<tool>/<field>. The tools: ${FULL_TOOLS.map((x) => x.name).filter((x) => x !== 'open_shown').join(', ')}.` }, 404);
    }
    if ((m = /^cut0:\/\/skill(?:\/([a-z0-9-]{1,60}))?$/.exec(uri))) {
      const markdown = skillText(m[1] ?? null); if (markdown === null) throw new Refusal({ field: 'uri', fix: `how to work with cut0 has no part ${m[1]}.${didYouMean(m[1], skillParts())} The parts: ${skillParts().join(', ')}.` }, 404);
      return { uri, mimeType: 'text/markdown', markdown };
    }
    if ((m = /^cut0:\/\/md\/([^/]+)\/([a-z]+)$/.exec(uri))) {
      if (!MD_VIEWS.includes(m[2])) throw new Refusal({ field: 'uri', fix: `the Markdown views are ${MD_VIEWS.map((v) => `cut0://md/<project>/${v}`).join(', ')}.` }, 404);
      if (m[2] === 'glossary') return { uri, mimeType: 'text/markdown', markdown: markdown.glossary() };
      store.needProject(m[1]);
      if (m[2] === 'brief') {
        const head = store.head().hash;
        if (mdBriefMemo.head !== head) mdBriefMemo = { head, byKey: new Map() };
        const laneNow = calling.getStore() ?? '';
        const capKey = readsAs();
        const mKey = `${m[1]}\0${laneNow}\0${capKey}`;
        const hit = mdBriefMemo.byKey.get(mKey);
        if (hit) return hit;
        const obj = guard({ uri, mimeType: 'text/markdown', markdown: markdown.brief(m[1]) });
        markClean(obj, Buffer.from(JSON.stringify(obj)));
        if (mdBriefMemo.byKey.size >= 32) mdBriefMemo.byKey.delete(mdBriefMemo.byKey.keys().next().value);
        mdBriefMemo.byKey.set(mKey, obj);
        return obj;
      }
      return { uri, mimeType: 'text/markdown', markdown: markdown[m[2]](m[1]) };
    }
    return null;
  }

  // The bible of an identity as Markdown, from its records.
  function bibleOf(id) {
    const v = identityShown(id);
    const out = [`# ${one(v.identity.title)}: bible`, '', ...headOf(notShared(['records'], binding.getStore() ?? null)), ''];
    if (v.identity.about) out.push(one(v.identity.about), '');
    const list = (title, items, none = 'None yet.') => out.push(`## ${title}`, '', ...(items.length ? items : [none]), '');
    list('Where it publishes', v.outlets.flatMap((o) => [`- **${o.id}** ${o.platform}: ${one(o.title)}`, ...o.facts.map((f) => `  - Platform fact **${f.id}**: ${one(f.text)} (${f.source.url ?? one(f.source.title)}, as of ${f.as_of})`)]));
    const arcs = v.arcs.filter((a) => a.status === 'standing');
    list('Arc', arcs.flatMap((a) => [`Destination, in the owner's words (**${a.id}**): "${one(a.destination)}"`, ...(a.routes ?? []).map((r) => `- Alternative route: ${one(r.text)}${r.when ? ` (when ${one(r.when)})` : ''}`)]));
    const old = v.arcs.filter((a) => a.status !== 'standing');
    if (old.length) list('Earlier destinations, kept', old.map((a) => `- **${a.id}** "${one(a.destination)}" (superseded by ${a.by})`));
    list('Series', v.series.filter((s) => s.status === 'standing').map((s) => `- **${s.id}** ${one(s.title)}${s.about ? `: ${one(s.about)}` : ''}${s.outlet ? ` (${s.outlet}${s.playlist ? `, ${one(s.playlist)}` : ''})` : ''}`));
    const rule = (p) => `- **${p.id}** ${one(p.line)}`;
    list('Rules of this identity', v.precedents.filter((p) => p.status === 'standing').map(rule));
    list('Rules of its outlets', v.outlet_precedents.filter((p) => p.status === 'standing').map(rule));
    list('Rules for everything the owner makes', v.person_precedents.filter((p) => p.status === 'standing').map(rule));
    list('Overrides of these rules', v.overrides.map((o) => `- **${o.id}** in ${o.project ?? o.outlet} sets aside ${o.rule}${o.reason ? `: "${one(o.reason)}"` : '. Why is withheld here'}`), 'None.');
    list('Open setups', v.setups.filter((s) => s.status === 'open').map((s) => `- **${s.id}** in ${s.project}: ${one(s.promise)}${s.arc ? ` (arc ${s.arc})` : ''}`), 'None.');
    list('Paid setups', v.setups.filter((s) => s.status === 'paid').map((s) => `- **${s.id}** in ${s.project}: ${one(s.promise)}, paid by ${s.by}`), 'None.');
    list('Look book', v.look_book.map((r) => `- **${r.id}** ${one(r.reason)}${r.url ? ` (${r.url})` : ''}${r.ai_made ? ', made by AI' : ''}`));
    list('Works', v.works.map((w) => `- ${w}`));
    return out.join('\n');
  }

  // Agent roles: the known ones and the caller's own, as agents may see them (roles.mjs).
  const roleView = roleViews({ store, seen, precedent: (id) => precedentView(store.getPrecedent(id)) });
  // The owner's standing rulings that reach a work, as brief gives them, with nothing else worked out:
  // for the part a lane works on or names, else every one that reaches the film.
  const rulingsFor = (project, scene = null) => {
    const on = scopeOf(store, calling.getStore());
    return scene || on?.project === project ? standing(project, scene ? { scene } : {}, { every: true }) : { list: standingAll(project), left: null };
  };
  return { rulingsFor, loved: (ways, project) => (ways.length ? lovedFor(store, ways, { project }).slice(0, MOST_LOVED) : []), asking: () => calling.getStore() ?? null, as: (lane, fn, cap = null, film = null, films = film ? [film] : null) => within(films, () => binding.run(film, () => capping.run(cap, () => calling.run(lane, () => store.namedBy((project) => seen(project, 'P'), fn)))), { run: !!film }), allows, ofFilm, seen, ruleSeen, asHeard: fromElsewhere, speechSeen, reader, openAsks: openAsksOf, shownHits, privateTypes, leftOut, notShared, line, list, search, shotsFor, picturesFirst, shotsReady, laughsFor, lookedFor, comingFor, declared, phrasingsOf, standing, listsIn, writeLists, inboxItem, brief, briefCached, read, vocabulary, relayKey, relayLevel, roles: roleView.brief };
}
