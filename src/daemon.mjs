// The daemon: one local server for the board (http://localhost:<port>/), the owner's routes
// (/api/owner/), the media server (/media/, board only), the agents' API (/api/tools/, /api/read)
// and MCP (/mcp). Agents authenticate with a bearer token minted per lane. The board is the
// owner's browser on the daemon's own origin, holding a session secret made at the first start and
// kept in the key folder: the browser trades the code of a one-time link the daemon prints for it, as
// a cookie kept for 30 days. Without it board, media and owner requests get 401.
//
// The key folder (outside the data folder, mode 700) holds the session secret, the HMAC key of the
// log's chain and the log's last head. At start the chain is checked under the key, the head is
// compared with the one kept there, and every view is rebuilt from the log.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import crypto from 'node:crypto';
import { openStore, DAEMON, readHeadFile } from './store.mjs';
import { keepHeadBefore } from './head-kept.mjs';
import { startHeld } from './folder-lock.mjs';
import { quoted } from './doctor-probes.mjs';
import { Refusal, MAX_JSON_DEPTH, jsonDepthOver } from './refusal.mjs';
import { keyRefusal } from './own-keys.mjs';
import { logText } from './log-text.mjs';
import { createDoor, LEAD_SCOPES } from './door.mjs';
import { agentLine, agentProgram, trialOf } from './agent-program.mjs';
import { activeProfile, createProfileViews } from './agent-profiles.mjs';
import { COST_SETTING, DEFAULT_COST_MAX_USD, FREE_LINE, usd } from './run-cost.mjs';
import { createIngest } from './ingest.mjs';
import { createDeliver } from './deliver.mjs';
import { createOwnerIngest } from './ingest/owner.mjs';
import { chooserProgram, createChooser } from './ingest/choose.mjs';
import { createSignInAsk } from './sign-in-ask.mjs';
import { createFinder, finderProgram } from './ingest/finder.mjs';
import { createExtractor } from './extract.mjs';
import { seedConcepts } from './seed.mjs';
import { backupsApart, scheduleBackups } from './backup.mjs';
import { createPlayCopies, createSpace } from './space.mjs';
import { createRoom } from './room.mjs';
import { createSmallCopies } from './small-copies.mjs';
import { diskFull, FULL_LINE, stillFull } from './sqlite-safe.mjs';
import { createFcpWatch } from './fcp/watch.mjs';
import { createOwnerViews } from './owner-views.mjs';
import { createGuideViews } from './fcp/guides.mjs';
import { createClaudeCode, defaultRoot } from './claude-code/connector.mjs';
import { createSaidYes } from './said-yes.mjs';
import { createWorkFolders } from './work-folders/follower.mjs';
import { createRunner } from './runner.mjs';
import { createStream } from './stream.mjs';
import { markOf } from './board-mark.mjs';
import { createPasskeys } from './passkeys.mjs';
import { createPlaceCopies } from './places-kept.mjs';
import { createPlacePages } from './place-pages.mjs';
import { createConnect } from './connect.mjs';
import { createChatKeys } from './agent-loop/chat-keys.mjs';
import { startLine } from './agent-loop/lines.mjs';
import { createChats } from './chats.mjs';
import { createAgentWork } from './agent-work.mjs';
import { createFilms } from './films.mjs';
import { sendJson, inside, setQos, withJobSignal } from './media.mjs';
import { createPreviews } from './previews.mjs';
import { createStory } from './story.mjs';
import { createScenePlans } from './scene-plan.mjs';
import { createThreads } from './threads.mjs';
import { createPriorRoutes } from './prior-routes.mjs';
import { createFirstCut } from './first-cut.mjs';
import { createCompare } from './compare.mjs';
import { createContinuity } from './continuity.mjs';
import { inferProjectRoot, readSentLedger, readSentFilmTimeline } from './sent-films.mjs';
import { createTries } from './tries.mjs';
import { keptInFilm } from './kept-in-film.mjs';
import { foldersOf } from './agent-loop/connection.mjs';
import { readSwitches } from './work-folders/settings.mjs';
import { compareProjectSent } from './sent-compare.mjs';
import { createFilmCut } from './film-cut.mjs';
import { createCutOpened } from './cut-opened.mjs';
import { createFits } from './fits.mjs';
import { createVersionMovies } from './version-movie.mjs';
import { createFilmStory } from './film-story.mjs';
import { createCraft } from './craft.mjs';
import { createClockWork } from './clock-work.mjs';
import { createMadeWork } from './made-work.mjs';
import { createFilmShape } from './film-shape-read.mjs';
import { sampleOutsideGroupFaces, registerFacePrecisionOp } from './face-precision.mjs';
import { createStoryPlan } from './story-plan.mjs';
import { createStories } from './stories.mjs';
import { createCutStory } from './stories-cut.mjs';
import { createClipQuestions } from './clip-questions/page.mjs';
import { createClocks } from './clock-hand.mjs';
import { createHappenings } from './happenings/page.mjs';
import { createLinkViews } from './links-page.mjs';
import { createMoments } from './moments.mjs';
import { createCoverageViews } from './coverage.mjs';
import { createCopiesViews } from './copies.mjs';
import { createLedgerViews } from './ledger.mjs';
import { createShotsViews, shotsOfVersion } from './shots.mjs';
import { createSoundPictures } from './sound-picture.mjs';
import { watchLearned } from './learned-did.mjs';
import { watchKept } from './learned-kept.mjs';
import { createLovedViews, watchLoved } from './loved.mjs';
import { createLearnedFind } from './learned-find.mjs';
import { createTechniqueViews } from './technique-places.mjs';
import { versionsAgainst } from './against.mjs';
import { createChatView } from './chat-view.mjs';
import { createOffers } from './setup/offers.mjs';
import { createFilmChanges } from './setup/film-changes.mjs';
import { createFilmsOverview } from './setup/films-overview.mjs';
import { chatAt } from './setup/caller.mjs';
import { createForward, forwardProgram } from './setup/forward.mjs';
import { createEveryFolder } from './claude-code/every-folder.mjs';
import { mendLines, takeChats } from './agent-loop/mend-connections.mjs';
import { APP, createLinks } from './links.mjs';
import { appHere } from './app-here.mjs';
import { createFrames } from './frames.mjs';
import { createExportChecksViews } from './export-checks.mjs';
import { createPeopleMomentsViews } from './people-moments.mjs';
import { createSpeechMetaViews } from './speech-meta.mjs';
import { createFusionViews } from './signal-fusion.mjs';
import { createFlagsViews } from './flag-proposals.mjs';
import { createPlacesViews } from './places-infer.mjs';
import { createWorkFolderSongs } from './work-folders/songs.mjs';
import { createSongEars } from './song-ears.mjs';
import { createSongMapsViews } from './song-maps.mjs';
import { createEditTableViews } from './edit-table.mjs';
import { createTasteViews } from './taste-rules.mjs';
import { createMovieCompareViews } from './movie-compare.mjs';
import { versionResultsOf } from './version-results.mjs';
import { ownerRulesOf } from './owner-rules.mjs';
import { keepsOf } from './keeps.mjs';
import { marksOf } from './marks.mjs';
import { actsOf } from './acts.mjs';
import { ruleHistoryOf } from './rule-history.mjs';
import { overTimeOf } from './over-time.mjs';
import { createReadbackViews } from './fcp/readback.mjs';
import { createResolve } from './resolve.mjs';
import { createReferenceViews } from './reference-metrics.mjs';
import { createCriticViews } from './critic.mjs';
import { createFaceViews } from './faces.mjs';
import { firstNumbers } from './people.mjs';
import { createWhereElseViews } from './where-else.mjs';
import { createAssemble } from './assemble.mjs';
import { createExplain, filmMark } from './explain.mjs';
import { createRangeFactViews } from './range-facts.mjs';
import { createFootageViews } from './footage-analysis.mjs';
import { createSpeechViews } from './speech-search.mjs';
import { createNotesViews } from './notes.mjs';
import { createSaidViews } from './said.mjs';
import { createPresenceViews } from './presence.mjs';
import { createBreakdownViews } from './breakdown.mjs';
import { createFindingsViews } from './findings.mjs';
import { createListener } from './listen.mjs';
import { listenOnBoth } from './loopback.mjs';
import { createKeepAwake } from './keep-awake.mjs';
import { createGate, readMemory } from './heavy/gate.mjs';
import { createMacLimits } from './heavy/setting.mjs';
import { gateFolder } from './heavy/limits.mjs';
import { createDoctorViews } from './doctor.mjs';
import { createBatches } from './batches.mjs';
import { closeVisualWorkers, defaultSiglipModelsDir, encodeVisualQuery, siglipAvailable } from './visual-search.mjs';
import { stopLocalVlmServers } from './vlm.mjs';
import { createStillsSentViews } from './stills-sent.mjs';
import { command, defaultKeyDir, keyDirOf, keysForStart, keysRoot, realOf, writeNewKey } from './key-folder.mjs';
import { noteFormatAtStart } from './log-format.mjs';
import { recordsCount, startMeter } from './start-progress.mjs';
import { startingAnswer, startingApart } from './starting-page.mjs';
import { PARTS_FROM } from './store-parts.mjs';
import { clearCut, createKeptCheck, startUpkeep } from './upkeep.mjs';
import { keepRoom } from './memory-kept.mjs';
import {
  BODY_LIMIT, SECURITY_HEADERS, STATIC_TYPES, writeSecret, readBody, refusalBody, boardFolder,
} from './daemon/http-utils.mjs';
import { lookAhead } from './daemon/in-turns.mjs';
import { keepPutDown } from './kept-over.mjs';
import { createSessionManager } from './daemon/session.mjs';
import { createMediaRoutes } from './daemon/media.mjs';
import { createOwnerRoutes } from './daemon/owner.mjs';
import { createBoardRoutes } from './daemon/board.mjs';
import { createWhileMeasured } from './while-measured.mjs';
import { createAgentRoutes } from './daemon/mcp.mjs';

export { defaultKeyDir, BODY_LIMIT, boardFolder };
export const DEFAULT_PORT = 4756;
// A database this large is not looked through in a moment (answerEarly).
const APART_BYTES = 256 * 2 ** 20;
// How long a clip that is asked for waits for its playback copy to be made again.
const COPY_WAIT_MS = 20000;
// How long after it was written to, and how often else, the database is looked at for how it is left.
const LEFT_SOON_MS = 100;
const LEFT_MS = 1000;
export { MAX_JSON_DEPTH, jsonDepthOver };

// Its data folder and its key folder are held for as long as it runs (folder-lock.mjs): one cut0 per
// data folder, and one data folder per key folder.
export const startDaemon = (opts = {}) => startHeld(opts, start);

// What was opened for the start is closed again when it does not come up.
async function start(opts, hold, say) {
  const servers = [];
  try { return await startOn(servers, opts, hold, say); } catch (e) {
    for (const s of servers) { s.close(); s.closeAllConnections?.(); }
    await servers.apart?.end();
    throw e;
  }
}

async function startOn(servers, opts, hold, say = () => {}) {
  process.umask(0o077);
  const dataDir = path.resolve(opts.dataDir);
  // Held before its log and its key folder are looked at; one that is not there yet, once it is made.
  const isDir = (p) => fs.statSync(p, { throwIfNoEntry: false })?.isDirectory() === true;
  const there = isDir(dataDir);
  if (there) { fs.chmodSync(dataDir, 0o700); await hold(fs.realpathSync(dataDir)); }
  let at = null;
  const count = recordsCount();
  // The port on both loopback addresses (loopback.mjs); a test can ask for any free one (0).
  let port = null;
  const listen = async () => {
    await listenOnBoth(servers, opts.port ?? DEFAULT_PORT);
    ({ port } = servers[0].address());
  };
  // A start that reads a long log says so on its port meanwhile (starting-page.mjs). A short one is over
  // before anybody would ask. From APART_BYTES on it is said from before the log is looked at, and by a
  // process of its own: making an index, or the tables again, keeps this one busy for longer than
  // anybody would wait for an answer.
  let starting = null;
  const answerEarly = async () => {
    await listen();
    // Each question on a connection of its own: who answers the next one may be another.
    const page = { port, files: fileURLToPath(new URL('./board', import.meta.url)), headers: { ...SECURITY_HEADERS, connection: 'close' } };
    starting = startingAnswer({ at: () => at, count: () => count.text(), ...page });
    for (const s of servers) s.on('request', starting);
    return page;
  };
  const bytes = ['', '-wal'].reduce((n, x) => n + (fs.statSync(path.join(dataDir, 'cut0.db') + x, { throwIfNoEntry: false })?.size ?? 0), 0);
  if (bytes >= (opts.apartBytes ?? APART_BYTES)) servers.apart = await startingApart(servers, await answerEarly());
  const ofKeys = opts.keyDir ? path.resolve(opts.keyDir) : keyDirOf(realOf(dataDir), { root: opts.keysRoot });
  if (isDir(ofKeys)) await hold(ofKeys, { keys: true });
  const keys = keysForStart(opts);
  fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  fs.chmodSync(dataDir, 0o700);
  const realData = fs.realpathSync(dataDir);
  if (!there) await hold(realData);
  // A key cut0 keeps secret is blanked in every log line, an error's included (see activity.mjs).
  let unsecret = (t) => t;
  const log = opts.quiet ? () => {} : (...a) => console.log(new Date().toISOString(), ...a.map((x) => (typeof x === 'string' ? logText(unsecret(x)) : x instanceof Error ? logText(unsecret(x.stack ?? String(x))) : x)));
  // By default each job sets its own QoS (utility for proxies, background for analysis); qos
  // "background", "utility" or null sets one level for all of them.
  setQos(opts.qos === undefined ? 'tier' : opts.qos);
  const footage = [].concat(opts.footage ?? []).map((r) => { try { return fs.realpathSync(r); } catch { return path.resolve(r); } });
  // Folders of the owner's notes: where a precedent's quoted source is looked up to show its line.
  const notes = [].concat(opts.notes ?? []).map((r) => { try { return fs.realpathSync(r); } catch { return path.resolve(r); } });

  // ---------- the key folder, the chain and the head ----------
  const keyDir = keys.dir;
  fs.mkdirSync(keyDir, { recursive: true, mode: 0o700 });
  fs.chmodSync(keyDir, 0o700);
  const realKeys = fs.realpathSync(keyDir);
  const backupDir = path.resolve(opts.backupDir ?? path.join(realData, 'backups'));
  if (inside(realKeys, [realData]) || inside(realData, [realKeys])) throw new Error('cut0 will not start: the key folder must be outside the data folder, and the data folder outside it.');
  await hold(realKeys, { keys: true });
  clearCut([realData, realKeys]);
  const boardDir = opts.boardDir ? boardFolder(opts.boardDir, [realData, realKeys, ...footage, ...notes]) : null;
  const keyFile = path.join(realKeys, 'log.key');
  const headFile = path.join(realKeys, 'head.json');
  const fresh = !fs.existsSync(keyFile);
  const key = fresh ? crypto.randomBytes(32) : Buffer.from(fs.readFileSync(keyFile, 'utf8').trim(), 'hex');
  if (key.length !== 32) throw new Error(`cut0 will not start: ${keyFile} is not a 32-byte key.`);
  const before = keepHeadBefore(realKeys, { log, everyMs: opts.headKeptMs });
  const writeHead = (h) => { writeSecret(headFile, `${JSON.stringify({ id: h.id, hash: h.hash })}\n`); before.moved(h); };
  const keptHead = !fresh && !opts.acceptLog ? readHeadFile(headFile) : null;
  let stream = null;
  let versionResults = null;
  // How far it is while it reads all of the log (start-progress.mjs); nothing once it is up.
  let meter = startMeter({ say, log, ...(opts.meter ?? {}) });
  let loop = null;
  let placesKept = null;
  let triesTimer = null;
  const store = openStore(path.join(realData, 'cut0.db'), {
    onStep: (...a) => { at = a; count.step(...a); meter?.step(...a); servers.apart?.at(a, count); },
    key, keyDir: realKeys, verifyFull: opts.verifyFull === true || opts.acceptLog === true,
    expectedHead: fresh || opts.acceptLog ? null : keptHead, requireHead: !fresh,
    onHead: (h) => { try { writeHead(h); } finally { stream?.wake(); versionResults?.soon(); loop?.moved(); placesKept?.soon(); } },
    log, asItIs: opts.acceptLog === true, checksNext: true, asLeftFrom: opts.partsFrom ?? PARTS_FROM,
  });
  const leaveRoom = keepRoom(store.db, { log });
  unsecret = (t) => store.activity.unsecret(t);
  // The owner's own text is refused when it carries a key, cut0's own or one it keeps secret: the
  // event log cannot be edited, so a pasted key must never reach it. The refusal is the same whatever
  // part held it.
  const ownerText = (body) => {
    const key = store.activity.carries(JSON.stringify(body ?? null));
    if (key) throw keyRefusal(key);
    return body;
  };
  let chain;
  let views;
  let back = null;
  // A long log that is as this cut0 left it is read through while cut0 is used already (as-left.mjs).
  let beside = null;
  try {
    if (store.asLeft) beside = await store.checkBeside();
    if (beside) log(`the log and its tables are as cut0 left them, ${store.head().id} events: all of it is checked while cut0 runs`);
    if (!store.fastPath && !beside && store.head().id >= (opts.partsFrom ?? PARTS_FROM)) {
      at = ['check', 0, store.head().id];
      if (!starting) await answerEarly();
    }
    if (beside || (store.fastPath && !opts.verifyFull && !opts.acceptLog && !fresh)) {
      const now = store.head();
      chain = { ok: true, events: now.id, head: now.hash, keyed: store.verifiedKeyed, ...(beside ? { asLeft: true } : { fastPath: true }) };
      views = { changed: [], fastPath: !beside };
      if (opts.seed !== false) seedConcepts(store, { log });
    } else {
      const stop = (why) => {
        if (opts.acceptLog) { store.invalidateCheckpoint(); log(`ACCEPTED AS IT IS (--accept-log): ${why}`); return; }
        throw new Error(`cut0 will not start: ${why} Start with --accept-log only if you know why, for example after restoring a backup.`);
      };
      const keyed = store.db.prepare('SELECT 1 FROM events WHERE schema >= 2 LIMIT 1').get();
      if (fresh && keyed) throw new Error(`cut0 will not start: the event log was chained with a key that is not in ${realKeys}.`);
      const parts = await store.checkInParts({ from: opts.partsFrom ?? PARTS_FROM });
      chain = parts?.chain ?? store.verifyChain();
      if (!chain.ok) stop(`the event log does not match its chain at event ${chain.bad}: ${chain.earlier ? `${chain.why}, outside the daemon; which one cannot be told` : 'it was changed outside the daemon'}. To see what can still be proven: ${command('lost-key', '--data', realData, ...(opts.keyDir ? ['--keys', realKeys] : []))}.`);
      const now = store.head();
      const kept = readHeadFile(headFile);
      if (kept) {
        const at = kept.id > 0 ? store.db.prepare('SELECT hash FROM events WHERE id = ?').get(kept.id) : null;
        if (kept.id > now.id) back = now.id;
        if (kept.id > now.id) stop(`the event log ends at event ${now.id}, but the head kept in the key folder is event ${kept.id}: events were cut off the end.`);
        else if (kept.id > 0 && at?.hash !== kept.hash) stop(`event ${kept.id} no longer matches the head kept in the key folder.`);
      } else if (!fresh && now.id > 0) {
        let hasHead = false;
        try { fs.lstatSync(headFile); hasHead = true; } catch { hasHead = false; }
        stop(hasHead ? 'the log head kept in the key folder is unreadable or not a regular file.' : 'the log head kept in the key folder is missing.');
      }
      if (fresh) {
        writeNewKey(realKeys, key);
        if (now.id > 0) log(`made a log key; the ${now.id} events before it are chained with SHA-256 and anchored by the head`);
      }
      writeHead(now);
      // Views are rebuilt from the log at every full start; a table that differs was changed outside the daemon.
      views = parts?.views?.() ?? store.rebuildViews();
      if (views.changed.length) log(`views rebuilt from the log; these differed from it: ${views.changed.join(', ')}`);
      if (opts.seed !== false) seedConcepts(store, { log });
    }
    before.moved(store.head());
    store.wentBack(keys.done(log, { whole: chain.ok, back }));
    // On a full disk the next start notes it.
    try { noteFormatAtStart(store); } catch (e) { if (!diskFull(e)) throw e; }
  } catch (e) {
    leaveRoom();
    await store.stopBeside();
    store.close();
    await before.stop();
    throw e;
  }
  meter.end();
  meter = null;
  const besideAt = performance.now();
  const checked = beside?.done.then((r) => {
    if (r?.ok) log(`the whole log was read through while cut0 ran: intact, ${r.events} events, in ${Math.round((performance.now() - besideAt) / 1000)} seconds`);
    return r;
  });
  // How the database is left is kept soon after it was written to, and else looked at now and then.
  let leaving = null;
  const keepLeft = () => { let did = false; try { did = store.keepLeft(); } catch { /* the next look */ } leaving = setTimeout(keepLeft, did ? LEFT_SOON_MS : LEFT_MS); leaving.unref(); };
  keepLeft();
  const extractor = createExtractor({
    binDir: opts.binDir ?? path.join(realData, 'bin'),
    ...(opts.cacheDir !== undefined ? { cacheDir: opts.cacheDir } : {}),
    workDir: path.join(realData, 'work'),
    log,
  });
  // The one agent program this daemon may start, if any.
  const agent = agentProgram({ named: opts.agent?.command, usual: opts.agent?.usual === true, dataDir: realData });
  // All heavy work on this Mac goes through one gate, shared with `cut0 run` (heavy/gate.mjs), inside
  // the limits the owner set in Settings, This Mac.
  const macFolder = gateFolder(realKeys, opts.keysRoot);
  // The folders a film is worked on in: its footage, those its versions are followed in, and those of its chats.
  const joinedTo = store.db.prepare("SELECT DISTINCT lane FROM role_joins WHERE project = ? AND source = 'mint'");
  const followed = { folders: new Map(), last: 0 };
  const workedIn = (film) => [
    ...store.folders(film).filter((f) => !f.reference).map((f) => f.path), ...[...readSwitches(store.db, followed).folders].filter(([, s]) => s.on && s.project === film).map(([root]) => root),
    ...joinedTo.all(film).flatMap(({ lane }) => foldersOf(realKeys, lane).map((f) => f.folder)),
  ];
  const macLimits = createMacLimits({ store, dir: macFolder, by: path.basename(realKeys), log, foldersOf: workedIn, ...(opts.heavy?.mac ? { mac: opts.heavy.mac } : {}) });
  const freeNow = opts.heavy?.gate?.memory ?? readMemory;
  const heavy = createGate({
    dir: macFolder, limits: macLimits.limits, first: () => macLimits.first()?.film ?? null, log, ...(opts.heavy?.gate ?? {}),
    memory: opts.pressure ? async () => ({ ...(await freeNow()), pressure: await opts.pressure() }) : freeNow,
  });
  // The playback copies, put away while nobody plays them, and what cut0 takes on this Mac (space.mjs).
  const copies = createPlayCopies({ store, dataDir: realData, dir: path.join(realData, 'proxies'), log });
  // The small ones stills are taken from, kept and put away with them (small-copies.mjs).
  const small = createSmallCopies({ store, dataDir: realData, heavy, log, ...(opts.smallMs ? { everyMs: opts.smallMs } : {}) });
  const kept = { old: (ms) => [...copies.old(ms), ...small.old(ms)], putAway: (o) => { const [a, b] = [copies.putAway(o), small.putAway(o)]; return { ...a, copies: a.copies + b.copies, bytes: a.bytes + b.bytes }; } };
  // How full this Mac is, how fast that goes, and what of each film takes the room (room.mjs).
  const room = createRoom({ store, dataDir: realData, log, ...(opts.room ?? {}) });
  const space = createSpace({ store, dataDir: realData, backupDir, copies: kept, room });
  // The page waits a moment for one that has to be made again, as for one that loads. false: it takes longer.
  const copyHere = (id) => Promise.race([copies.here(id).then(() => true, () => true), new Promise((r) => { setTimeout(r, COPY_WAIT_MS, false).unref(); })]);
  const ingest = createIngest({
    agent, heavy, copies, small,
    store, extractor, dataDir: realData, keyDir: realKeys, log, loadLimit: opts.loadLimit, pollMs: opts.pollMs ?? 2000,
    remuxHevc: opts.remuxHevc === true, ...(opts.pressure ? { pressure: opts.pressure } : {}), fcpWait: opts.fcpWait, ...(opts.again ? { again: opts.again } : {}),
    reads: { pathOf: (fd, st) => pathOf(fd, st), roots: () => mediaRoots() }, doctor: { options: () => doctorOptions(), deps: opts.doctor?.deps },
  });
  const ownerViews = createOwnerViews({ store, card: (a, project) => assetCard(a, project), ingestWait: () => ingest.waitNote?.() ?? null, ingest: () => ingest });
  const guideViews = createGuideViews({ store, again: (project, version) => runner.guideAgain(project, version) });
  // Final Cut libraries read again after each finished automatic backup.
  const fcpWatch = createFcpWatch({ store, dataDir: realData, ingest, log, ...(opts.fcpWatchMs ? { everyMs: opts.fcpWatchMs } : {}) });
  // Claude Code sessions' tool calls, read only, from the folders the owner turns on (none by default).
  const initialClaudeConfig = opts.agent?.claudeConfigDir ?? activeProfile(realKeys, { override: opts.agent?.profile })?.claude_config_dir ?? null;
  const claudeRoot = opts.claudeProjects ? path.resolve(opts.claudeProjects) : (initialClaudeConfig ? path.join(path.resolve(initialClaudeConfig), 'projects') : undefined);
  const claudeCode = createClaudeCode({
    store, dataDir: realData, log, ...(claudeRoot ? { root: claudeRoot } : {}),
    ...(opts.claudeCodeMs ? { everyMs: opts.claudeCodeMs } : {}), ...(opts.loadLimit ? { loadLimit: opts.loadLimit } : {}),
    ...(opts.claudeSkip ? { skipDirs: [].concat(opts.claudeSkip).map((d) => path.resolve(d)) } : {}),
  });
  // The data folder as it was named, too: Claude Code names a folder by the path it was started in.
  claudeCode.skipWorkingFolder(path.resolve(dataDir), { under: true });

  // The lead's token: minted once, kept in the data folder (mode 600), never in the log.
  const leadFile = path.join(realData, 'lead.token');
  let leadToken = fs.existsSync(leadFile) ? fs.readFileSync(leadFile, 'utf8').trim() : null;
  if (!leadToken || !store.tokenFor(leadToken)) {
    leadToken = store.mintToken(DAEMON, { lane: 'lead', scopes: LEAD_SCOPES, note: 'the lead, minted at first start' }).token;
    fs.writeFileSync(leadFile, `${leadToken}\n`, { mode: 0o600 });
  }

  // Listen first, so that the origin names the real port.
  if (port === null) await listen().catch((e) => { store.close(); throw e; });
  for (const s of servers) s.on('connection', (sock) => sock.setNoDelay(true));
  const boardOrigin = `http://localhost:${port}`;
  // What an agent gives the person to open opens in the Mac app, where that is there.
  const app = opts.app ?? appHere({ usual: opts.chooser?.usual === true, dataDir: realData, port });
  const opens = app ? APP : boardOrigin;
  const hosts = new Set([`127.0.0.1:${port}`, `localhost:${port}`, `[::1]:${port}`]);
  // Preview clips for the owner, signed with the owner session (made below) and read from the served files.
  let sessionMgr = null;
  const previews = createPreviews({
    store, dataDir: realData, log, secret: () => sessionMgr.getSession(), roots: () => mediaRoots(), loadLimit: opts.loadLimit, heavy, copies,
    pathOf: (fd, st) => pathOf(fd, st),
    ...(opts.stillRetryMs ? { retryMs: opts.stillRetryMs } : {}), ...(opts.previewCapBytes ? { capBytes: opts.previewCapBytes } : {}), ...(opts.previewCacheBytes ? { cacheBytes: opts.previewCacheBytes } : {}),
  });
  // Work folders the owner turned on, followed read only (none by default): a version file an agent
  // saves there becomes a version of its part, with no call from the agent. The Claude Code
  // connector tells it where a folder named by its Claude Code name is.
  const folderSongs = createWorkFolderSongs({ store, extractor, heavy, log, ...(opts.workFoldersSettleMs !== undefined ? { settleMs: opts.workFoldersSettleMs } : {}), changed: () => store.activity.changed?.() });
  const workFolders = createWorkFolders({
    songs: folderSongs, store, dataDir: realData, keyDir: realKeys, previews, log, heavy, onChange: () => { stream?.wake(['work_folders']); filmShape?.ahead(); madeWork?.ahead(opts.madeMs); }, places: claudeCode.places,
    ...(opts.workFoldersMs ? { everyMs: opts.workFoldersMs } : {}), ...(opts.workFoldersSettleMs !== undefined ? { settleMs: opts.workFoldersSettleMs } : {}),
  });
  // The film as one file, made of the movies exported of its parts (deliver.mjs).
  const deliver = createDeliver({
    store, dataDir: realData, keyDir: realKeys, ingest, log, movieFor: workFolders.movieFor, playFile: (id) => previews.fileFor(id)?.path ?? null, changed: () => store.activity.changed?.(),
    footage: () => [...footage, ...workFolders.status().folders.filter((f) => f.on).map((f) => f.folder)], ...(opts.deliver ?? {}),
  });
  // What the owner keeps (keeps.mjs), read in versions from followed files too.
  const keeps = keepsOf(store);
  keeps.follow(workFolders);
  // The moments they liked and turned down, as the lists beside their versions say (marks.mjs).
  const marks = marksOf(store);
  marks.follow(workFolders);
  // Listening to a clip's sound for an agent, once the owner says yes (listen.mjs).
  const listener = createListener({ store, binDir: opts.binDir ?? path.join(realData, 'bin'), log, songEar: () => extractor.voiceTool(), ...(opts.listen ?? {}) });
  // What a chat shows the person of their footage, from this Mac (chat-view.mjs).
  const chatView = createChatView({
    store, previews, dataDir: realData, log, api: `http://127.0.0.1:${port}`, boardOrigin, opens, pathOf: (fd, st) => pathOf(fd, st),
    shotsOf: (project, ref, reader) => {
      const own = shotsOfVersion(store, project, ref, { limit: 1000 }, reader ?? undefined);
      return workFolders.shots(project, own.version, { limit: 1000 }) ?? own;
    },
    ...(opts.chatNow ? { now: opts.chatNow } : {}),
  });
  // What the address an agent hands the person names now (links.mjs).
  const links = createLinks({ store, setup: (id) => offers.get(id) });
  // Still pictures for an agent's own eyes, where the owner allows them (frames.mjs).
  const frames = createFrames({ store, heavy, dataDir: realData, fileFor: previews.fileFor, small: small.dir, roots: () => mediaRoots(), pathOf: (fd, st) => pathOf(fd, st), log, ...(opts.framesNow ? { now: opts.framesNow } : {}) });
  // A yes typed in a chat, for what the owner lets one be enough for (said-yes.mjs).
  const saidYes = createSaidYes({ store, dataDir: realData, root: claudeRoot ?? defaultRoot(), skip: claudeCode.skips, log });
  const door = createDoor({ store, ingest, heavy, little: room.little, saidYes, dataDir: realData, keyDir: realKeys, origin: opens, footage, notes, log, previews, listener, deliver, chatView, frames, workFolders: workFolders.story, filmShape: { read: (...a) => filmShape.read(...a), loud: (...a) => filmShape.loud(...a) }, filmCut: { playing: (...a) => filmCut.playing(...a), reader: (...a) => filmCut.reader(...a), listOf: (...a) => filmCut.listOf(...a), cutsWith: (...a) => filmCut.cutsWith(...a), fits: { at: (...a) => fits.at(...a) }, songs: { of: (...a) => songEars.of(...a), songs: (...a) => songEars.songs(...a), list: (...a) => songEars.list(...a), reach: (...a) => songEars.reach(...a), songOf: (...a) => songEars.songOf(...a) }, story: (...a) => cutStory(...a) }, remakeFor: ingest.holdChanged, ...(opts.loopTiming ? { loopTiming: opts.loopTiming } : {}), ...(opts.exportStep ? { exportStep: opts.exportStep } : {}) });
  // What agents hear by themselves (agent-loop/): a chat that waits to be woken looks when the log moves.
  loop = door.loop;
  // The owner's passkeys, read from the log; once one is enrolled, owner writes need its signature.
  const passkeys = createPasskeys({ store, origin: boardOrigin });
  // The chats connected to a film, when each was last heard from, and the calls refused since its key ended (chats.mjs).
  const chats = createChats({ store, dataDir: realData, keyDir: realKeys, allowed: saidYes.told, log });
  const agentWork = createAgentWork({ store, titleOf: claudeCode.titleOfLane, called: (project) => offers.called(project), pictures: (project) => ingest.pictures(project) });
  // A chat's key is kept for its hooks alone, once the owner turns them on (agent-loop/chat-keys.mjs).
  const chatKeys = createChatKeys({ store, keyDir: realKeys, api: `http://127.0.0.1:${port}`, log, ...(opts.claude?.home ? { home: opts.claude.home } : {}) });
  chatKeys.ended();
  // The owner's connect and disconnect (connect.mjs) mint and revoke as the lead.
  const connect = createConnect({ store, door, chats, keyDir: realKeys, chatKeys, api: `http://127.0.0.1:${port}`, lead: () => { const t = store.tokenFor(leadToken); return { lane: t.lane, scopes: t.scopes, budget: t.budget }; } });
  // The owner's own ingest (ingest/owner.mjs): a folder of footage added from the board starts the
  // ingest the lead's `cut0 ingest` starts, kept as the owner's doing.
  const ownerIngest = createOwnerIngest({ store, ingest, dataDir: realData, keyDir: realKeys });
  // Turning cut0 on for a folder with one yes, asked through the agent (setup/offers.mjs).
  let signedIn = () => false;
  // The one press after which a chat needs none (claude-code/every-folder.mjs), and cut0 opening by itself on
  // the film of one. A trial, and a test that names no stand-in, writes no settings and opens nothing.
  const ownMac = opts.chooser?.usual === true && process.platform === 'darwin' && !trialOf({ dataDir: realData });
  // The chats that were connected before cut0, or its data, was moved go on hearing it (agent-loop/mend-connections.mjs).
  if (opts.claude?.home || ownMac) {
    try {
      const from = takeChats({ keyDir: realKeys, root: opts.keysRoot ?? keysRoot() });
      const { mended, failed } = mendLines({ keyDir: realKeys, from, ...(opts.claude?.home ? { home: opts.claude.home } : {}) });
      if (mended.length) log(`cut0 was moved: the lines that make chats hear it were written again in ${mended.join(', ')}. A chat that is open hears it from its next start.`);
      for (const f of failed) log(`the lines that make a chat hear cut0 in ${f.folder} lead nowhere, and could not be written again: ${f.why}`);
    } catch (e) { log(`the chats connected before could not be looked at: ${String(e?.message ?? e).slice(0, 200)}`); }
  }
  const every = createEveryFolder({ store, keyDir: realKeys, can: !!opts.claude?.home || ownMac, log, ...(opts.claude?.home ? { home: opts.claude.home } : {}) });
  every.start();
  const forward = createForward({ program: forwardProgram({ named: opts.setup?.forward, usual: opts.chooser?.usual === true, dataDir: realData }), log });
  // cut0-extract, the program that looks at footage and listens to songs, takes half a minute to make, and minutes on a full Mac. So it is
  // made soon after cut0 is up, and at once when a chat asks for a film, and not when a first cut waits for its song. It looks at nothing of theirs.
  const making = new AbortController();
  const makeReader = () => { withJobSignal(making.signal, () => extractor.info()).catch(() => { /* the first step that needs it says why */ }); };
  // All films for an agent to read, and changes over any of them with one press (setup/film-changes.mjs).
  const overview = createFilmsOverview({ store, ingest: ownerIngest, chats, called: (project) => offers.called(project), waiting: () => films.waiting() });
  const filmChanges = createFilmChanges({ store, overview, ingest: ownerIngest, origin: opens, signedIn: () => !!app || signedIn(), wake: () => ingest.kick(), log });
  const offers = createOffers({ store, films: filmChanges, signedIn: () => !!app || signedIn(), ready: makeReader, origin: opens, dataDir: realData, keyDir: realKeys, connect, chatKeys, ingest: ownerIngest, workFolders, log, every, caller: opts.setup?.caller ?? (ownMac ? chatAt : undefined), forward, showThere: (project) => stream?.show(project) ?? false, ...(opts.setup?.free ? { free: opts.setup.free } : {}), ...(opts.claude?.home ? { home: opts.claude.home } : {}) });
  loop.asks(offers);
  // The Mac's own window for choosing a folder (ingest/choose.mjs).
  // The Mac's own window that asks whether a browser may sign in (sign-in-ask.mjs), under the same switch.
  const asks = createSignInAsk({ program: chooserProgram({ named: opts.asks?.command, usual: opts.chooser?.usual === true, dataDir: realData }), log, ...(opts.asks?.who ? { who: opts.asks.who } : {}), ...(opts.asks?.times ?? {}) });
  const chooser = createChooser({ program: chooserProgram({ named: opts.chooser?.command, usual: opts.chooser?.usual === true, dataDir: realData }), log });
  // A held clip's file shown in Finder (ingest/finder.mjs).
  const finder = createFinder({ store, program: finderProgram({ named: opts.chooser?.finder, usual: opts.chooser?.usual === true, dataDir: realData }), log });
  // Sleep assertion held only while runs or active batches opting into keep-awake are running.
  const keepAwake = createKeepAwake({ log, ...(opts.keepAwake ?? {}) });
  let runner = null;
  let batches = null;
  let isUp = false;
  let lastLiveStatus = null;
  let statusTimer = null;
  const liveStatus = () => {
    const parts = [];
    const runs = runner ? runner.live.size : 0;
    if (runs > 0) parts.push(`${runs} ${runs === 1 ? 'agent' : 'agents'} running`);
    const activeBatches = batches ? batches.active().length : 0;
    if (activeBatches > 0) parts.push(`${activeBatches} ${activeBatches === 1 ? 'batch' : 'batches'} running`);
    const js = store.jobSummary(undefined, { late: true });
    const runningJobs = Array.isArray(js.running) ? js.running.length : (js.by_status?.running ?? 0);
    const queuedJobs = js.by_status?.queued ?? 0;
    const left = runningJobs + queuedJobs;
    if (left > 0) parts.push(`Reading footage (${left} left)`);
    return parts.length ? parts.join(' \u00b7 ') : null;
  };
  const syncLiveStatus = () => {
    if (!isUp) return;
    try {
      const next = liveStatus();
      if (next === lastLiveStatus) return;
      lastLiveStatus = next;
      say({ status: next });
    } catch { /* ignore */ }
  };
  const syncKeepAwake = () => {
    let needed = 0;
    if (runner) {
      for (const run of runner.live.values()) {
        if (store.settingsOf(run.project)['run.keep_awake'] === true) needed += 1;
      }
    }
    if (batches) {
      for (const b of batches.active()) {
        if (b.policy?.keep_awake === true || store.settingsOf(b.project)['run.keep_awake'] === true) needed += 1;
      }
    }
    keepAwake.sync(needed, needed > 0);
    syncLiveStatus();
  };
  // Runs: the owner's Ask and Agent requests, each run by an agent with its own short-lived token.
  const profiles = createProfileViews({ store, keyDir: realKeys, cliProfile: opts.agent?.profile ?? null });
  runner = createRunner({
    store, door, api: `http://127.0.0.1:${port}`, dataDir: realData, keyDir: realKeys, log, onLiveChange: syncKeepAwake,
    ...(opts.maxRuns !== undefined ? { maxRuns: opts.maxRuns } : {}),
    ...(opts.agent ?? {}), command: agent.command, why: agent.why,
  });
  // Durable unattended batches driven sequentially by the daemon (batches.mjs).
  batches = createBatches({ store, runner, previews, door, dataDir: realData, log, onActiveChange: syncKeepAwake, ...(opts.batches ?? {}) });
  // The board's files: the folder --board names, else the page in src/board. The page holds no data
  // itself; it trades the link's one-time code for the session and reads the board with it.
  const boardFiles = boardDir ?? fs.realpathSync(new URL('./board', import.meta.url));
  // The live stream of what agents are doing, for the owner's board (stream.mjs).
  const tries = createTries({ rootOf: (id) => inferProjectRoot(store, id), projects: () => store.listProjects().map((p) => p.id), log, ...(opts.triesMs && { noneMs: opts.triesMs }) });
  const placePages = createPlacePages({ store, tries });
  stream = createStream({ store, guard: door.guard, waiting: runner.waiting, listens: listener.waiting, followed: claudeCode.followed, workFolders: workFolders.streamState, places: () => placePages.state(copiesMade), page: markOf(boardFiles, STATIC_TYPES), full: () => stillFull(realData), little: room.little, log, ...(opts.stream ?? {}) });
  // The story as parts, choices and options, for the owner's board.
  const story = createStory({ store, previews, runner, followed: workFolders.story, called: offers.called, names: agentWork.names });
  // Every film as a card, from the same reads its own page has.
  const films = createFilms({
    store, runs: runner.waiting, listens: listener.waiting, version: workFolders.story.version, working: agentWork.working,
    reads: (project) => ({ story: story.read(project), asks: store.listAsks(project), posts: store.listPosts({ project }).slice(-200).map((x) => present(x)), keeps: keeps.viewFor(project).reaching() }),
  });
  createScenePlans({ store });
  createThreads({ store });
  createPriorRoutes({ store });
  const firstCut = createFirstCut({ store });
  const compare = createCompare({ store });
  const continuity = createContinuity({ store });
  const storyPlanViews = createStoryPlan({ store });
  const happenings = createHappenings({ store }); const linkViews = createLinkViews({ store, ingest });
  const clipQuestions = createClipQuestions({ store }); const clocks = createClocks({ store });
  registerFacePrecisionOp(store);
  // A cut as the owner watches it, with a frame of it for each of its shots.
  const filmCut = createFilmCut({ store, followed: workFolders });
  previews.frames(filmCut.pictureOf);
  const cutStory = createCutStory({ store, filmCut });
  const storyWays = createStories({ store, cutStory });
  const cutOpened = createCutOpened({ store, cuts: (project) => readSentLedger(store, project).films.map((f) => f.name) });
  // The songs of the film as a cutter needs them (song-cutter.mjs).
  const songEars = createSongEars({ store, extractor, sourceOf: ingest.sourceOf, heavy, log, found: folderSongs });
  const filmStory = createFilmStory({ store, followed: workFolders, filmCut });
  // What fits a place in a cut (fits.mjs). Words are held against pictures where the model for it is on this Mac.
  const modelsDir = defaultSiglipModelsDir(realData);
  const fits = createFits({ store, filmCut, picture: (words) => (siglipAvailable(modelsDir) ? heavy.answer({ kind: 'finding pictures by words' }, () => encodeVisualQuery(words, { modelsDir })) : null) });
  const versionMovies = createVersionMovies({ store, dataDir: realData, at: filmCut.versionAt, previews, followed: workFolders.story, heavy, log });
  const craft = createCraft({ store, filmCut, filmStory, previews, dataDir: realData, heavy });
  const filmShape = createFilmShape({ store, filmCut, dataDir: realData, heavy, log });
  const madeWork = opts.madePieces === false ? null : createMadeWork({ store, extractor, dataDir: realData, sourceOf: ingest.sourceOf, heavy, log });
  const clockWork = opts.clocks === false ? null : createClockWork({ store, heavy, log });
  let copiesMade = 0;
  placesKept = opts.placesMs === null ? null : createPlaceCopies({ store, dataDir: realData, tries, heavy, log, made: () => { copiesMade++; stream?.wake(['places']); }, ...(opts.placesMs === undefined ? {} : { afterMs: opts.placesMs }) });
  // A movie that was sent is written into the film's folder by the chat it was sent in, and in no log: looked for every few seconds.
  let triesAt = tries.written();
  triesTimer = setInterval(() => { const at = tries.written(); if (at !== triesAt) { triesAt = at; stream.wake(['places']); placesKept?.soon(); } }, opts.triesMs ?? 5000);
  triesTimer.unref();
  const sentViews = {
    route(p, q) {
      if (p === '/api/board/sent-films') return readSentLedger(store, q.get('project'), { reader: { owner: true, seen: () => true, shown: () => true } });
      if (p === '/api/board/sent-films/timeline') {
        const tl = readSentFilmTimeline(store, q.get('project'), { name: q.get('name') || null, t: q.get('t') });
        return { ...tl, keeps: keptInFilm(store, q.get('project'), tl) };
      }
      if (p === '/api/board/sent-compare') return compareProjectSent(store, q.get('project'), q.get('prev') || 'last', q.get('cur') || 'working');
      if (p === '/api/board/faces/precision-sample') return sampleOutsideGroupFaces(store, q.get('project'), { limit: Number(q.get('limit')) || 20 });
      return filmCut.route(p, q) ?? craft.route(p, q) ?? filmStory.route(p, q) ?? filmShape.route(p, q) ?? storyPlanViews.route(p, q) ?? storyWays.route(p, q);
    },
  };
  const findings = createFindingsViews({ store, read: (q) => continuity.route('/api/board/continuity', q) });
  const moments = createMoments({ store });
  const coverageViews = createCoverageViews({ store });
  const stillsSentViews = createStillsSentViews({ store, starts: ingest.cloudStarts });
  const copiesViews = createCopiesViews({ store });
  const ledgerViews = createLedgerViews({ store });
  const shotsViews = createShotsViews({ store, followed: workFolders, keeps, against: versionsAgainst });
  watchLearned({ store });
  watchKept({ store });
  watchLoved({ store });
  const loved = createLovedViews({ store });
  const shotsFor = (project, version) => shotsViews.route('/api/board/shots', new URLSearchParams({ project, version, limit: '2000' }));
  const learnedFind = createLearnedFind({ store, shots: shotsFor });
  const heardFrom = { shots: shotsFor, clipFile: (id) => previews.fileFor(id)?.path ?? null, movieFile: (id) => previews.movieFile(id) };
  const soundPictures = createSoundPictures({ store, ...heardFrom });
  overTimeOf(store).use(heardFrom);
  const techniqueViews = createTechniqueViews({ store, followed: workFolders });
  const exportChecksViews = createExportChecksViews({ store });
  const peopleMomentsViews = createPeopleMomentsViews({ store });
  const speechMetaViews = createSpeechMetaViews({ store });
  const fusionViews = createFusionViews({ store });
  const flagsViews = createFlagsViews({ store });
  const placesViews = createPlacesViews({ store });
  const songMapsViews = createSongMapsViews({ store });
  const editTableViews = createEditTableViews({ store });
  const tasteViews = createTasteViews({ store });
  const movieCompareViews = createMovieCompareViews({ store });
  // Every version measured against the owner's standing rules when it appears or changes.
  versionResults = versionResultsOf(store);
  // The owner's rules as he sees and changes them, and the suggestions that wait for his answer.
  const ownerRules = ownerRulesOf(store);
  // What he did on a film, as facts (acts.mjs).
  const acts = actsOf(store);
  const readbackViews = createReadbackViews({ store });
  const resolve = createResolve({ store });
  const references = createReferenceViews({ store });
  const critic = createCriticViews({ store });
  const faces = createFaceViews({ store });
  const whereElse = createWhereElseViews({ store });
  const assemble = createAssemble({ store });
  const explain = createExplain({ store, followed: workFolders.story });
  const rangeFacts = createRangeFactViews({ store });
  const footageViews = createFootageViews({ store, dataDir: realData, heavy });
  const speechSearch = createSpeechViews({ store });
  const notesViews = createNotesViews({ store });
  const saidViews = createSaidViews({ store });
  const presenceViews = createPresenceViews({ store });
  const breakdownViews = createBreakdownViews({ store, clips: ownerViews.clips });
  // How this one was started and what starts it again, for the page to say once nothing answers (how-started.js).
  const started = { how: opts.service === true ? 'service' : 'hand', line: startLine(realKeys, { port, data: realData }) + (realKeys === defaultKeyDir(realData) ? '' : ` --keys ${quoted(realKeys)}`) };
  // What this Mac has and lacks for cut0, as cut0 doctor lists it, for the way this daemon was started.
  const keptCheck = createKeptCheck({ store, dataDir: realData, log });
  const doctorOptions = () => ({
    kept: keptCheck, dataDir: realData, keyDir: realKeys, backupDir, port, running: true, broken: store.logTrouble, binDir: opts.binDir ?? path.join(realData, 'bin'),
    ...(opts.cacheDir !== undefined ? { cacheDir: opts.cacheDir } : {}), ...(opts.claudeProjects ? { claudeProjects: opts.claudeProjects } : {}),
    ...(agent.command ? { agent: agent.command[0], freeAgent: opts.agent?.free === true } : { noAgent: agent.why }), separate: opts.listen?.separate ?? null,
    ...(opts.doctor?.options ?? {}),
  });
  const doctorViews = createDoctorViews({ options: doctorOptions, deps: opts.doctor?.deps ?? {} });

  // ---------- session, media, owner, board, and agent route groups ----------
  sessionMgr = createSessionManager({ store, realKeys, realData, port, boardOrigin, passkeys, asks, started, log });
  signedIn = sessionMgr.signedIn;
  const { signed, signedNow, hasSession, fromBoard, notBoard, noSession, meta } = sessionMgr;

  // The kernel's path of each file the media server opens, cached by device and inode for a minute,
  // so repeated range requests for one file cost one lookup.
  const opened = new Map();
  const pathOf = async (fd, st) => {
    const k = `${st.dev}:${st.ino}:${st.birthtimeMs}`;
    const hit = opened.get(k);
    // Only while that path still names the file: one that was given its name since is asked for again.
    const named = hit && Date.now() - hit.at < 60000 ? fs.statSync(hit.path, { throwIfNoEntry: false }) : null;
    if (named && named.dev === st.dev && named.ino === st.ino) return hit.path;
    const p = await extractor.fdPath(fd).catch(() => null);
    if (p) opened.set(k, { path: p, at: Date.now() });
    if (opened.size > 5000) opened.clear();
    return p;
  };
  const mediaRoots = () => [ingest.dirs.proxies, small.dir, ingest.dirs.posters, path.join(realData, 'store'), ...store.allFolders(), ...footage];

  // What the board shows of a post: media by URL, never by path.
  const postBy = (lane) => (lane === 'owner' ? { owner: true } : { lane, ...(store.roleOfLane(lane) ?? { role: null, name: null, mark: null }) });
  const present = (post) => post && {
    id: post.id, time: post.time, project: post.project, kind: post.kind, lane: post.lane, by: postBy(post.lane), title: post.title, body: post.body,
    media: post.media.map((m) => ({
      n: m.n, label: m.label ?? null, asset: m.asset, url: signed(`/media/post/${post.id}/${m.n}`), poster: m.type === 'audio' || m.preview ? null : signed(`/media/post/${post.id}/${m.n}/poster`),
      type: m.type, duration: m.duration ?? null, width: m.width ?? null, height: m.height ?? null, fps: m.fps ?? null,
      ...(m.preview ? { preview: m.preview, ...(previews.peek(m.preview) ?? { status: 'gone' }) }
        : { status: store.holdOf(m.asset, m.source ?? m.path) === true ? 'held' : m.status }),
    })),
    made: post.made, detail: post.detail, where: post.where, scene: post.scene, supersedes: post.supersedes, superseded_by: post.superseded_by, older: post.older,
    // Who relayed an answer from chat, by their role, beside the answer itself.
    status: post.status, answers: post.answers.map((a) => (a.relayed_by ? { ...a, by: postBy(a.relayed_by) } : a)), comments: post.comments,
  };
  const assetCard = (a, project, firstPath = undefined) => a && {
    id: a.id, type: a.type, duration: a.duration ?? null, width: a.width ?? null, height: a.height ?? null, rate: a.rate ?? null,
    status: store.holdOf(a.id, firstPath !== undefined ? firstPath : store.assetPaths(a.id, project)[0]?.path) === true ? 'held' : a.media?.status ?? 'pending',
    url: signed(`/media/asset/${a.id}/file`), poster: a.type === 'audio' ? null : signed(`/media/asset/${a.id}/poster`),
  };

  const mediaRoutes = createMediaRoutes({ store, ingest, previews, realData, footage, copyHere, pathOf, mediaRoots, fromBoard, notBoard, hasSession, noSession, signedNow });
  const ownerRoutes = createOwnerRoutes({
    store, ingest, runner, batches, listener, deliver, chooser, finder, ownerIngest,
    passkeys, connect, offers, every, profiles, resolve, versionResults, ownerRules,
    happenings, clocks, storyWays, syncKeepAwake, assetCard, footage, ownerText,
    fromBoard, notBoard, hasSession, noSession, meta, boardOrigin, stream,
  });
  const whileMeasured = createWhileMeasured({ store, mark: (project) => filmMark(store, project, workFolders.story) });
  const boardRoutes = createBoardRoutes({
    store, ingest, previews, door, batches, craft, versionMovies, placesKept, cutOpened, deliver,
    passkeys, stream, chats, loop, realData, boardFiles, boardOrigin, port, app,
    fromBoard, notBoard, hasSession, noSession, ownerText, pathOf, present, assetCard,
    followedRoute: (p, q) => workFolders.route(p, q) ?? every.route(p, q) ?? profiles.route(p, q) ?? chats.route(p, q) ?? agentWork.route(p, q) ?? chatView.route(p, q) ?? links.route(p, q) ?? offers.route(p, q) ?? frames.route(p, q),
    rulesRoute: (p, q) => ownerRules.route(p, q) ?? acts.route(p, q) ?? ruleHistoryOf(store).route(p, q) ?? overTimeOf(store).route(p, q),
    whileMeasured,
    viewRoute: (p, q, slim) => macLimits.route(p) ?? space.route(p) ?? marks.route(p, q) ?? loved.route(p, q) ?? placePages.route(p, q) ?? soundPictures.route(p, q) ?? learnedFind.route(p, q) ?? deliver.route(p, q) ?? ownerViews.route(p, q) ?? guideViews.route(p, q) ?? claudeCode.route(p, q) ?? runner.view(p, q) ?? batches.view(p, q) ?? story.route(p, q, { without: slim?.without }) ?? films.route(p) ?? firstCut.route(p, q) ?? compare.route(p, q) ?? continuity.route(p, q) ?? sentViews.route(p, q) ?? moments.route(p, q) ?? coverageViews.route(p, q) ?? stillsSentViews.route(p, q) ?? copiesViews.route(p, q) ?? ledgerViews.route(p, q) ?? shotsViews.route(p, q) ?? techniqueViews.route(p, q) ?? exportChecksViews.route(p, q) ?? peopleMomentsViews.route(p, q) ?? speechMetaViews.route(p, q) ?? fusionViews.route(p, q) ?? flagsViews.route(p, q) ?? placesViews.route(p, q) ?? happenings.route(p, q) ?? clipQuestions.route(p, q) ?? clocks.route(p, q) ?? linkViews.route(p, q) ?? songMapsViews.route(p, q) ?? editTableViews.route(p, q) ?? tasteViews.route(p, q) ?? versionResults.route(p, q) ?? keeps.route(p, q) ?? movieCompareViews.route(p, q) ?? readbackViews.route(p, q) ?? resolve.route(p, q) ?? references.route(p, q) ?? critic.route(p, q) ?? whereElse.route(p, q) ?? faces.route(p, q) ?? presenceViews.route(p, q) ?? breakdownViews.route(p, q) ?? findings.route(p, q) ?? assemble.route(p, q) ?? explain.route(p, q) ?? rangeFacts.route(p, q) ?? footageViews.route(p, q) ?? speechSearch.route(p, q) ?? notesViews.route(p, q) ?? saidViews.route(p, q) ?? doctorViews.route(p) ?? listener.view(p),
  });
  const backupMaker = backupsApart({ file: path.join(realData, 'cut0.db'), dir: backupDir, key });
  const agentRoutes = createAgentRoutes({ store, door, chats, chatKeys, offers, overview, filmChanges, ingest, heavy, fcpWatch, backupMaker, leadToken, realData, footage, opts, log, opens });

  const handler = async (req, res) => {
    for (const [k, v] of Object.entries(SECURITY_HEADERS)) res.setHeader(k, v);
    let p = null;
    try {
      const url = URL.parse(req.url, boardOrigin);
      if (!url) return sendJson(res, 400, { error: 'bad address', line: `That address cannot be read. The board is at ${boardOrigin}.` });
      p = url.pathname;
      // DNS rebinding: only our own loopback names.
      if (!hosts.has(String(req.headers.host || ''))) return sendJson(res, 403, { error: 'wrong host', line: `This server answers only on ${boardOrigin}.` });
      // The one way in for another page: the view in a chat, with its ticket or its pass.
      if (p.startsWith('/chat/')) return await chatView.http(req, res, p, { body: (most) => readBody(req, most) });
      const origin = req.headers.origin;
      if (!['GET', 'HEAD'].includes(req.method) && origin !== undefined && origin !== boardOrigin) {
        return sendJson(res, 403, { error: 'foreign origin', line: `Requests from ${origin} are refused.` });
      }
      if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method) && p !== '/mcp') { whileMeasured.forget(); res.once('finish', whileMeasured.forget); }
      if (req.method === 'OPTIONS') { res.writeHead(204, { allow: 'GET, HEAD, POST' }); return res.end(); }

      if (await agentRoutes.routeMcp(req, res, p)) return;
      sessionMgr.refreshCookie(req, res, p);
      if (await sessionMgr.route(req, res, p, origin)) return;
      if (await mediaRoutes.route(req, res, p, url)) return;
      if (await ownerRoutes.route(req, res, p, url, origin)) return;
      if (await boardRoutes.route(req, res, p, url, origin)) return;
      if (agentRoutes.routeProof(req, res, p, url)) return;
      if (await agentRoutes.routeApi(req, res, p, url)) return;
      return boardRoutes.serveStatic(req, res, p, url);
    } catch (e) {
      if (e instanceof Refusal || e?.name === 'Refusal') {
        const headers = e.bearer ? { 'www-authenticate': 'Bearer realm="cut0"' } : {};
        // Too large: the rest of the body is never read. The socket stays open (paused) long enough
        // for the client to read the 413, then it is dropped; closing at once would reset the connection.
        if (e.status === 413) setTimeout(() => req.socket?.destroy(), 2000).unref();
        return sendJson(res, e.status || 422, refusalBody(e), headers);
      }
      if (e?.withheld) return sendJson(res, 500, { error: 'withheld', line: e.message });
      log('error', req.method, p, e);
      // A response already under way (its client went away) is ended, never answered twice.
      if (res.headersSent) return res.destroy();
      if (diskFull(e)) return sendJson(res, 507, { error: 'disk full', line: FULL_LINE });
      return sendJson(res, 500, { error: 'server error', line: unsecret(door.scrub(e.message || e)) });
    }
  };

  let backups = null;
  let upkeep = null;
  const cleanup = async () => {
    stream.stop();
    await Promise.all([chooser.stop(), asks.stop()]);
    versionResults.stop();
    ownerRules.stop();
    clearInterval(statusTimer);
    isUp = false;
    overTimeOf(store).stop();
    backups?.stop();
    await room.stop();
    await backupMaker.stop();
    upkeep?.stop();
    copies.stop();
    await small.stop();
    leaveRoom();
    making.abort();
    // A listen first: its page closes while its tap still holds the sound.
    await listener.stopAll();
    await batches.stopAll();
    await runner.stopAll();
    await keepAwake.stop();
    fcpWatch.stop();
    await door.bases.stop();
    claudeCode.stop();
    chats.stop();
    loop.stop();
    await workFolders.stop();
    await folderSongs.stop();
    await madeWork?.close();
    await clockWork?.close();
    clearInterval(triesTimer);
    await placesKept?.close();
    await ingest.stop();
    extractor.closeWorkers?.();
    closeVisualWorkers();
    await stopLocalVlmServers();
    await previews.stop();
    filmShape.close();
    heavy.close();
    await Promise.all(servers.map((s) => { const c = new Promise((r) => s.close(r)); s.closeAllConnections?.(); return c; }));
    clearTimeout(leaving);
    await store.stopBeside();
    store.close();
    await before.stop();
  };
  try {
    // Nothing a request holds may end cut0: what handler could not answer is answered here, and the
    // line names the kind of fault alone, never the request's words.
    const answer = (req, res) => {
      // An older cut0 started beside this one may have made the tables again (store.mjs). One that is
      // still at it is looked at again at the next request.
      try { store.keepTables(); } catch (e) { log(`the tables could not be built again yet: ${e.message}`); }
      return handler(req, res).catch((e) => {
        try { log(`cut0 could not answer a request: ${e?.name} ${e?.code ?? ''}`.trim()); } catch { /* the answer comes first */ }
        try { if (res.headersSent) res.destroy(); else sendJson(res, 500, { error: 'server error' }); } catch { res.destroy(); }
      });
    };
    // First the port, then the board's answers: whoever is told that cut0 is up finds a start that is as
    // good as through, which a stop ends as it should.
    await servers.apart?.back();
    for (const s of servers) { if (starting) s.off('request', starting); s.on('request', answer); }
    // Before any face is added, the people a film shows keep the numbers they have.
    try { firstNumbers(store); } catch (e) { log(`the people in the footage have no numbers yet: ${e?.message || e}`); }
    try { await filmChanges.takeUp(); } catch (e) { log(`changes to the films that were said yes to could not be carried out: ${e?.message || e}`); }
    ingest.start();
    try { await previews.recover(); } catch (e) { log('preview queue recovery error:', e?.message || e); }
    batches.start();
    if (opts.fcpWatch !== false) fcpWatch.start();
    if (opts.fcpBases !== false) door.bases.start();
    if (opts.claudeCode !== false) claudeCode.start();
    if (opts.workFolders !== false) workFolders.start();
    small.start();
    // What is known of the films, and which clips are copies, is there before somebody waits for it.
    { const soon = setTimeout(() => lookAhead(store, { signal: making.signal, log }), opts.aheadMs ?? 3000); soon.unref(); making.signal.addEventListener('abort', () => clearTimeout(soon), { once: true }); }
    keepPutDown(store, { signal: making.signal, log });
    filmShape.ahead(opts.aheadMs ?? 15000);
    if (opts.workFolders !== false) madeWork?.ahead(opts.madeMs ?? 60000);
    clockWork?.ahead(opts.clockMs ?? 90000);
    placesKept?.begin(opts.placesMs ?? 45000);
    if (opts.readerMs !== null) { const soon = setTimeout(makeReader, opts.readerMs ?? 5000); soon.unref(); making.signal.addEventListener('abort', () => clearTimeout(soon), { once: true }); }
    // A backup every night, into the data folder's backups folder unless --backups names another.
    room.start();
    backups = opts.backup === false ? null : scheduleBackups({ db: store.db, dir: backupDir, hour: opts.backupHour ?? 3, make: backupMaker.make, onBroken: () => store.verifyChain(), log });
    upkeep = startUpkeep({ db: store.db, dataDir: realData, putAway: kept.putAway, look: () => store.verifyChain({ incremental: true }), kept: keptCheck, log });
    isUp = true;
    syncLiveStatus();
    // And what cut0 run is to know: the limits of this Mac and the folders of the film with the first place, also while cut0 has nothing to do.
    statusTimer = setInterval(() => { syncLiveStatus(); macLimits.limits(); }, opts.statusMs ?? 2500);
    statusTimer.unref();
  } catch (e) {
    await cleanup().catch(() => {});
    throw e;
  }
  log(`cut0 on ${boardOrigin} (MCP at http://127.0.0.1:${port}/mcp); log ${chain.ok ? `${chain.asLeft ? 'as it was left' : 'intact'}, ${chain.events} events${chain.since ? `, under a new chain from event ${chain.since} on` : ''}` : `CHANGED OUTSIDE THE DAEMON at event ${chain.bad}`}`);
  log(opts.agent?.free ? FREE_LINE : agentLine(agent, `, up to ${usd(DEFAULT_COST_MAX_USD)} unless you set another limit (${COST_SETTING})`));
  // The link signs in as the owner, so it is never in a log file; the key folder's board-link holds it.
  log(`open the board: a one-time link was made. To see it: node bin/cut0.mjs board-link --data ${quoted(realData)}${opts.keyDir ? ` --keys ${quoted(realKeys)}` : ''}`);
  return {
    origin: boardOrigin, api: `http://127.0.0.1:${port}`, port, store, door, runner, batches, keepAwake, listener, stream, ingest, heavy, deliver, fcpWatch, claudeCode, workFolders, folderSongs, madeWork, clockWork, placesKept, extractor, previews, dataDir: realData, keyDir: realKeys, leadToken, chain, views, checked: checked ?? null,
    get ownerSession() { return sessionMgr.getSession(); }, backupDir, copies, small, passkeys,
    get bootstrap() { return sessionMgr.getBootstrap(); },
    backup: (o = {}) => backupMaker.make({ force: true, hand: true, ...o }),
    stop: cleanup,
  };
}
