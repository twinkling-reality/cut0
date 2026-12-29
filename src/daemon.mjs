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
import { Refusal, checkProjectId, isStr, unknownFields, MAX_JSON_DEPTH, jsonDepthOver } from './refusal.mjs';
import { readRegularNoFollow } from './io-safe.mjs';
import { sameText as same, keyRefusal } from './own-keys.mjs';
import { logText } from './log-text.mjs';
import { proofFor, proofForLane, QUESTION } from './lead-door.mjs';
import { createDoor, LEAD_SCOPES } from './door.mjs';
import { agentLine, agentProgram, trialOf } from './agent-program.mjs';
import { activeProfile, createProfileViews } from './agent-profiles.mjs';
import { COST_SETTING, DEFAULT_COST_MAX_USD, FREE_LINE, usd } from './run-cost.mjs';
import { createIngest } from './ingest.mjs';
import { createDeliver } from './deliver.mjs';
import { createOwnerIngest } from './ingest/owner.mjs';
import { chooserProgram, createChooser } from './ingest/choose.mjs';
import { browserSaid, createSignedIn, createSignInAsk, signedInFile } from './sign-in-ask.mjs';
import { createFinder, finderProgram } from './ingest/finder.mjs';
import { createExtractor } from './extract.mjs';
import { handleMcp } from './mcp.mjs';
import { seedConcepts } from './seed.mjs';
import { backupsApart, scheduleBackups } from './backup.mjs';
import { createPlayCopies, createSpace } from './space.mjs';
import { diskFull, FULL_LINE, stillFull } from './sqlite-safe.mjs';
import { importBoard } from './board-import.mjs';
import { importFcp } from './fcp/connector.mjs';
import { createFcpWatch } from './fcp/watch.mjs';
import { BASE_LIMIT, SUGGESTED_FOLDER } from './fcp/bases.mjs';
import { createOwnerViews } from './owner-views.mjs';
import { createGuideViews } from './fcp/guides.mjs';
import { createClaudeCode } from './claude-code/connector.mjs';
import { createWorkFolders } from './work-folders/follower.mjs';
import { createRunner } from './runner.mjs';
import { createStream } from './stream.mjs';
import { markOf } from './board-mark.mjs';
import { createPasskeys } from './passkeys.mjs';
import { createConnect } from './connect.mjs';
import { createChatKeys } from './agent-loop/chat-keys.mjs';
import { doctorLine, linkLine, startLine } from './agent-loop/lines.mjs';
import { createChats } from './chats.mjs';
import { createAgentWork } from './agent-work.mjs';
import { createFilms } from './films.mjs';
import { slimOf } from './board-slim.mjs';
import { AGAIN_LINE, sendJson, attachJsonBuf, serveMedia, serveFile, inside, setQos, withJobSignal, withQos, relocateDataPath } from './media.mjs';
import { createPreviews } from './previews.mjs';
import { createStory } from './story.mjs';
import { createScenePlans } from './scene-plan.mjs';
import { createThreads } from './threads.mjs';
import { createPriorRoutes } from './prior-routes.mjs';
import { createFirstCut } from './first-cut.mjs';
import { createCompare } from './compare.mjs';
import { createContinuity } from './continuity.mjs';
import { readSentLedger, readSentFilmTimeline, resolveSentFilmMedia } from './sent-films.mjs';
import { keptInFilm } from './kept-in-film.mjs';
import { compareProjectSent } from './sent-compare.mjs';
import { createFilmCut } from './film-cut.mjs';
import { createCutOpened } from './cut-opened.mjs';
import { createFits } from './fits.mjs';
import { createVersionMovies } from './version-movie.mjs';
import { createFilmStory } from './film-story.mjs';
import { createCraft } from './craft.mjs';
import { createFilmShape } from './film-shape-read.mjs';
import { sampleOutsideGroupFaces, registerFacePrecisionOp } from './face-precision.mjs';
import { createStoryPlan } from './story-plan.mjs';
import { createStories } from './stories.mjs';
import { createCutStory } from './stories-cut.mjs';
import { createHappenings } from './happenings/page.mjs';
import { createMoments } from './moments.mjs';
import { createCoverageViews } from './coverage.mjs';
import { createCopiesViews } from './copies.mjs';
import { createLedgerViews } from './ledger.mjs';
import { createShotsViews, shotsOfVersion } from './shots.mjs';
import { createSoundPictures } from './sound-picture.mjs';
import { watchLearned } from './learned-did.mjs';
import { watchKept } from './learned-kept.mjs';
import { createLearnedFind } from './learned-find.mjs';
import { createTechniqueViews } from './technique-places.mjs';
import { versionsAgainst } from './against.mjs';
import { createChatView } from './chat-view.mjs';
import { createOffers } from './setup/offers.mjs';
import { chatAt } from './setup/caller.mjs';
import { createForward, forwardProgram } from './setup/forward.mjs';
import { createEveryFolder } from './claude-code/every-folder.mjs';
import { createLinks } from './links.mjs';
import { createFrames } from './frames.mjs';
import { createExportChecksViews } from './export-checks.mjs';
import { createPeopleMomentsViews } from './people-moments.mjs';
import { createSpeechMetaViews } from './speech-meta.mjs';
import { createFlagsViews } from './flag-proposals.mjs';
import { createPlacesViews } from './places-infer.mjs';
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
import { createExplain } from './explain.mjs';
import { createRangeFactViews } from './range-facts.mjs';
import { createFootageViews } from './footage-analysis.mjs';
import { createSpeechViews } from './speech-search.mjs';
import { alignLyricsLocal } from './lyrics-align.mjs';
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
import { command, defaultKeyDir, keyDirOf, keysForStart, realOf, writeNewKey } from './key-folder.mjs';
import { noteFormatAtStart } from './log-format.mjs';
import { recordsCount, startMeter } from './start-progress.mjs';
import { startingAnswer, startingApart } from './starting-page.mjs';
import { messagePage } from './message-page.mjs';
import { PAGES } from './board/page-words.js';
import { PARTS_FROM } from './store-parts.mjs';
import { clearCut, createKeptCheck, startUpkeep } from './upkeep.mjs';
import { keepRoom } from './memory-kept.mjs';
import {
  SESSION_HEADER, SESSION_COOKIE_MAX_AGE_S, BODY_LIMIT,
  SECURITY_HEADERS, STATIC_TYPES, parseCookie, writeSecret,
  loadOrCreateSession, readBody, readJson, refusalBody, fcpSource, boardFolder,
} from './daemon/http-utils.mjs';
import { heldSince, holdsNow } from './held-copies.mjs';

export { defaultKeyDir, BODY_LIMIT, boardFolder };
export const DEFAULT_PORT = 4756;
// A database this large is not looked through in a moment (answerEarly).
const APART_BYTES = 256 * 2 ** 20;
const MEDIA_TTL_S = 3600;
// How long a clip that is asked for waits for its playback copy to be made again.
const COPY_WAIT_MS = 20000;
// How long after it was written to, and how often else, the database is looked at for how it is left.
const LEFT_SOON_MS = 100;
const LEFT_MS = 1000;
export { MAX_JSON_DEPTH, jsonDepthOver };
// Tools whose call adds a record: answered 201 Created.
const WRITES = new Set(['propose', 'propose_many', 'board_post', 'lane_checkpoint', 'export_fcpxml', 'relay', 'film_parts']);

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
  const store = openStore(path.join(realData, 'cut0.db'), {
    onStep: (...a) => { at = a; count.step(...a); meter?.step(...a); servers.apart?.at(a, count); },
    key, keyDir: realKeys, verifyFull: opts.verifyFull === true || opts.acceptLog === true,
    expectedHead: fresh || opts.acceptLog ? null : keptHead, requireHead: !fresh,
    onHead: (h) => { try { writeHead(h); } finally { stream?.wake(); versionResults?.soon(); loop?.moved(); } },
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
  const macLimits = createMacLimits({ store, dir: macFolder, by: path.basename(realKeys), log, ...(opts.heavy?.mac ? { mac: opts.heavy.mac } : {}) });
  const freeNow = opts.heavy?.gate?.memory ?? readMemory;
  const heavy = createGate({
    dir: macFolder, limits: macLimits.limits, log, ...(opts.heavy?.gate ?? {}),
    memory: opts.pressure ? async () => ({ ...(await freeNow()), pressure: await opts.pressure() }) : freeNow,
  });
  // The playback copies, put away while nobody plays them, and what cut0 takes on this Mac (space.mjs).
  const copies = createPlayCopies({ store, dataDir: realData, dir: path.join(realData, 'proxies'), log });
  const space = createSpace({ store, dataDir: realData, backupDir, copies });
  // The page waits a moment for one that has to be made again, as for one that loads. false: it takes longer.
  const copyHere = (id) => Promise.race([copies.here(id).then(() => true, () => true), new Promise((r) => { setTimeout(r, COPY_WAIT_MS, false).unref(); })]);
  const ingest = createIngest({
    agent, heavy, copies,
    store, extractor, dataDir: realData, keyDir: realKeys, log, loadLimit: opts.loadLimit, pollMs: opts.pollMs ?? 2000,
    remuxHevc: opts.remuxHevc === true, ...(opts.pressure ? { pressure: opts.pressure } : {}), fcpWait: opts.fcpWait,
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
  const hosts = new Set([`127.0.0.1:${port}`, `localhost:${port}`, `[::1]:${port}`]);
  // Preview clips for the owner, signed with the owner session (made below) and read from the served files.
  const previews = createPreviews({
    store, dataDir: realData, log, secret: () => session, roots: () => mediaRoots(), loadLimit: opts.loadLimit, heavy, copies,
    pathOf: (fd, st) => pathOf(fd, st),
    ...(opts.previewCapBytes ? { capBytes: opts.previewCapBytes } : {}), ...(opts.previewCacheBytes ? { cacheBytes: opts.previewCacheBytes } : {}),
  });
  // Work folders the owner turned on, followed read only (none by default): a version file an agent
  // saves there becomes a version of its part, with no call from the agent. The Claude Code
  // connector tells it where a folder named by its Claude Code name is.
  const workFolders = createWorkFolders({
    store, dataDir: realData, keyDir: realKeys, previews, log, heavy, onChange: () => { stream?.wake(['work_folders']); filmShape?.ahead(); }, places: claudeCode.places,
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
  const listener = createListener({ store, binDir: opts.binDir ?? path.join(realData, 'bin'), log, ...(opts.listen ?? {}) });
  // What a chat shows the person of their footage, from this Mac (chat-view.mjs).
  const chatView = createChatView({
    store, previews, dataDir: realData, log, api: `http://127.0.0.1:${port}`, boardOrigin, pathOf: (fd, st) => pathOf(fd, st),
    shotsOf: (project, ref, reader) => {
      const own = shotsOfVersion(store, project, ref, { limit: 1000 }, reader ?? undefined);
      return workFolders.shots(project, own.version, { limit: 1000 }) ?? own;
    },
    ...(opts.chatNow ? { now: opts.chatNow } : {}),
  });
  // What the address an agent hands the person names now (links.mjs).
  const links = createLinks({ store, setup: (id) => offers.get(id) });
  // Still pictures for an agent's own eyes, where the owner allows them (frames.mjs).
  const frames = createFrames({ store, heavy, dataDir: realData, fileFor: previews.fileFor, roots: () => mediaRoots(), pathOf: (fd, st) => pathOf(fd, st), log, ...(opts.framesNow ? { now: opts.framesNow } : {}) });
  const door = createDoor({ store, ingest, heavy, dataDir: realData, keyDir: realKeys, origin: boardOrigin, footage, notes, log, previews, listener, deliver, chatView, frames, workFolders: workFolders.story, filmShape: { read: (...a) => filmShape.read(...a) }, filmCut: { playing: (...a) => filmCut.playing(...a), fits: { at: (...a) => fits.at(...a) }, story: (...a) => cutStory(...a) }, remakeFor: ingest.holdChanged, ...(opts.loopTiming ? { loopTiming: opts.loopTiming } : {}), ...(opts.exportStep ? { exportStep: opts.exportStep } : {}) });
  // What agents hear by themselves (agent-loop/): a chat that waits to be woken looks when the log moves.
  loop = door.loop;
  // The owner's passkeys, read from the log; once one is enrolled, owner writes need its signature.
  const passkeys = createPasskeys({ store, origin: boardOrigin });
  // The chats connected to a film, when each was last heard from, and the calls refused since its key ended (chats.mjs).
  const chats = createChats({ store, dataDir: realData, keyDir: realKeys, log });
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
  const every = createEveryFolder({ store, keyDir: realKeys, can: !!opts.claude?.home || ownMac, log, ...(opts.claude?.home ? { home: opts.claude.home } : {}) });
  every.start();
  const forward = createForward({ program: forwardProgram({ named: opts.setup?.forward, usual: opts.chooser?.usual === true, dataDir: realData }), log });
  // cut0-extract, the program that looks at footage and listens to songs, takes half a minute to make, and minutes on a full Mac. So it is
  // made soon after cut0 is up, and at once when a chat asks for a film, and not when a first cut waits for its song. It looks at nothing of theirs.
  const making = new AbortController();
  const makeReader = () => { withJobSignal(making.signal, () => extractor.info()).catch(() => { /* the first step that needs it says why */ }); };
  const offers = createOffers({ store, signedIn: () => signedIn(), ready: makeReader, origin: boardOrigin, dataDir: realData, keyDir: realKeys, connect, chatKeys, ingest: ownerIngest, workFolders, log, every, caller: opts.setup?.caller ?? (ownMac ? chatAt : undefined), forward, showThere: (project) => stream?.show(project) ?? false, ...(opts.setup?.free ? { free: opts.setup.free } : {}), ...(opts.claude?.home ? { home: opts.claude.home } : {}) });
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
    const js = store.jobSummary();
    const left = (js.running ?? 0) + (js.queued ?? 0);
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
  stream = createStream({ store, guard: door.guard, waiting: runner.waiting, listens: listener.waiting, followed: claudeCode.followed, workFolders: workFolders.streamState, page: markOf(boardFiles, STATIC_TYPES), full: () => stillFull(realData), log, ...(opts.stream ?? {}) });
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
  const happenings = createHappenings({ store });
  registerFacePrecisionOp(store);
  // A cut as the owner watches it, with a frame of it for each of its shots.
  const filmCut = createFilmCut({ store, followed: workFolders });
  previews.frames(filmCut.pictureOf);
  const cutStory = createCutStory({ store, filmCut });
  const storyWays = createStories({ store, cutStory });
  const cutOpened = createCutOpened({ store, cuts: (project) => readSentLedger(store, project).films.map((f) => f.name) });
  const filmStory = createFilmStory({ store, followed: workFolders, filmCut });
  // What fits a place in a cut (fits.mjs). Words are held against pictures where the model for it is on this Mac.
  const modelsDir = defaultSiglipModelsDir(realData);
  const fits = createFits({ store, filmCut, picture: (words) => (siglipAvailable(modelsDir) ? heavy.answer({ kind: 'finding pictures by words' }, () => encodeVisualQuery(words, { modelsDir })) : null) });
  const versionMovies = createVersionMovies({ store, dataDir: realData, at: filmCut.versionAt, previews, followed: workFolders.story, heavy, log });
  const craft = createCraft({ store, filmCut, filmStory, previews, dataDir: realData, heavy });
  const filmShape = createFilmShape({ store, filmCut, dataDir: realData, heavy, log });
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
  const stillsSentViews = createStillsSentViews({ store });
  const copiesViews = createCopiesViews({ store });
  const ledgerViews = createLedgerViews({ store });
  const shotsViews = createShotsViews({ store, followed: workFolders, keeps, against: versionsAgainst });
  watchLearned({ store });
  watchKept({ store });
  const shotsFor = (project, version) => shotsViews.route('/api/board/shots', new URLSearchParams({ project, version, limit: '2000' }));
  const learnedFind = createLearnedFind({ store, shots: shotsFor });
  const heardFrom = { shots: shotsFor, clipFile: (id) => previews.fileFor(id)?.path ?? null, movieFile: (id) => previews.movieFile(id) };
  const soundPictures = createSoundPictures({ store, ...heardFrom });
  overTimeOf(store).use(heardFrom);
  const techniqueViews = createTechniqueViews({ store, followed: workFolders });
  const exportChecksViews = createExportChecksViews({ store });
  const peopleMomentsViews = createPeopleMomentsViews({ store });
  const speechMetaViews = createSpeechMetaViews({ store });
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

  // ---------- the owner's session ----------
  // A secret persisted (mode 600) in the key folder so reloads, extra tabs, and daemon restarts
  // survive without landing on a dead end. Issued as a host-only HttpOnly SameSite=Strict cookie
  // (never readable by page script) on POST /api/session, /api/session/ask/wait and /api/session/passkey/finish,
  // while still accepting X-Cut0-Session for backward compatibility. Media elements also accept
  // HMAC-signed URLs derived from the session secret.
  const sessionFile = path.join(realKeys, 'session');
  let session = loadOrCreateSession(sessionFile);
  let sessionKey = crypto.createSecretKey(Buffer.from(session));
  const sessionCookieName = `cut0_session_${port}`;
  const sessionCookieHeader = () => `${sessionCookieName}=${session}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${SESSION_COOKIE_MAX_AGE_S}`;
  const clearCookieHeaders = () => [
    `${sessionCookieName}=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0`,
    'cut0_session=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0',
  ];
  const signedInBy = createSignedIn({ file: signedInFile(realKeys), log });
  const rotateSession = () => {
    session = crypto.randomBytes(32).toString('base64url');
    writeSecret(sessionFile, `${session}\n`);
    sessionKey = crypto.createSecretKey(Buffer.from(session));
    signCache.clear();
  };
  let code = null;
  const newCode = () => {
    code = crypto.randomBytes(16).toString('base64url');
    writeSecret(path.join(realKeys, 'board-link'), `${boardOrigin}/#code=${code}\n`);
    return `${boardOrigin}/#code=${code}`;
  };
  newCode();
  const cookieSession = (req) => parseCookie(req.headers.cookie, sessionCookieName) ?? parseCookie(req.headers.cookie, 'cut0_session');
  // When the person last had cut0 open in a browser: kept in memory, and after a start told by what they did last.
  let openedAt = 0;
  const newestOwner = store.db.prepare("SELECT time FROM events WHERE actor_type = 'owner' ORDER BY id DESC LIMIT 1");
  signedIn = () => Date.now() - Math.max(openedAt, Date.parse(newestOwner.get()?.time ?? 0) || 0) < SESSION_COOKIE_MAX_AGE_S * 1000;
  const hasSession = (req) => {
    const is = same(req.headers[SESSION_HEADER], session) || same(cookieSession(req), session);
    if (is) openedAt = Date.now();
    return is;
  };
  // Media URLs for the board's <video> and <img>, signed with the session and an expiry an hour on.
  const sign = (p, exp) => crypto.createHmac('sha256', sessionKey).update(`media\n${p}\n${exp}`).digest('base64url');
  let signBucket = -1;
  const signCache = new Map();
  const signed = (p) => {
    const bucket = Math.floor(Date.now() / 30000);
    if (bucket !== signBucket) { signBucket = bucket; signCache.clear(); }
    let hit = signCache.get(p);
    if (!hit) {
      const exp = bucket * 30 + MEDIA_TTL_S;
      hit = `${p}?exp=${exp}&sig=${sign(p, exp)}`;
      if (signCache.size >= 8192) signCache.clear();
      signCache.set(p, hit);
    }
    return hit;
  };
  const qJobsSig = store.db.prepare(
    "SELECT count(*) AS n, coalesce(max(id), 0) AS m, coalesce(max(coalesce(ended, started, created)), '') AS t, coalesce(sum(CASE WHEN status = 'running' THEN 1 ELSE 0 END), 0) AS r, coalesce(sum(CASE WHEN status = 'done' THEN 1 ELSE 0 END), 0) AS d, coalesce(sum(CASE WHEN status = 'failed' THEN 1 ELSE 0 END), 0) AS f FROM jobs",
  );
  const qSeenSig = store.db.prepare("SELECT count(*) AS n, coalesce(max(event_id), 0) AS e, coalesce(max(time), '') AS t FROM owner_seen");
  const stateCache = new Map();
  const signedNow = (p, url) => {
    const exp = Number(url.searchParams.get('exp'));
    const now = Math.floor(Date.now() / 1000);
    return Number.isSafeInteger(exp) && exp >= now && exp <= now + MEDIA_TTL_S && same(url.searchParams.get('sig'), sign(p, exp));
  };
  const noSession = (res) => sendJson(res, 401, { error: 'no owner session', line: 'This needs the owner\'s board session. Open the board from the link cut0 printed when it started (cut0 board-link prints a fresh one).' });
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
  const mediaRoots = () => [ingest.dirs.proxies, ingest.dirs.posters, path.join(realData, 'store'), ...store.allFolders(), ...footage];

  const tokenCtx = (req) => {
    const m = /^Bearer\s+(\S+)$/i.exec(String(req.headers.authorization || ''));
    const t = m ? store.tokenFor(m[1]) : null;
    return t ? { lane: t.lane, key: t.event, scopes: t.scopes, budget: t.budget, ...(t.classes ? { classes: t.classes } : {}), ...(t.tools ? { tools: t.tools } : {}), ...(t.by_person ? { by_person: true } : {}) } : null;
  };
  const needToken = (req) => {
    const ctx = tokenCtx(req);
    if (!ctx) chats.refused(req.headers.authorization);
    if (!ctx) throw Object.assign(new Refusal({ field: 'authorization', fix: 'send your lane token: Authorization: Bearer <token>. The lead mints one per lane with `cut0 token mint --lane <name>`.' }, 401), { bearer: true });
    return ctx;
  };
  // The owner's browser on the board's own origin. Scripts outside a browser can forge these
  // headers, so owner and board routes also need the owner session (hasSession).
  const fromBoard = (req) => req.headers.host === `localhost:${port}` && req.headers['sec-fetch-site'] === 'same-origin';
  const notBoard = (res) => sendJson(res, 403, { error: 'board only', line: `Only the board page at ${boardOrigin} reads this. Agents use MCP or the API with a lane token.` });
  const meta = (req) => ({ sec_fetch_site: req.headers['sec-fetch-site'], sec_fetch_mode: req.headers['sec-fetch-mode'], user_agent: req.headers['user-agent'] });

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
  // A file of the page: a kind a page is made of, inside the folder where its links lead, with no
  // dot at the start of any name on the way, asked for or resolved.
  const dotted = (parts) => parts.some((x) => x.startsWith('.'));
  const boardFile = (rel) => {
    if (dotted(rel.split('/')) || !STATIC_TYPES[path.extname(rel).toLowerCase()]) return null;
    let real;
    try { real = fs.realpathSync(path.join(boardFiles, rel)); } catch { return null; }
    const type = STATIC_TYPES[path.extname(real).toLowerCase()];
    if (!type || !inside(real, [boardFiles]) || real === boardFiles || dotted(path.relative(boardFiles, real).split(path.sep))) return null;
    return { real, type };
  };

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
      if (req.method === 'OPTIONS') { res.writeHead(204, { allow: 'GET, HEAD, POST' }); return res.end(); }

      if (p === '/mcp') {
        if (req.method !== 'POST') { res.writeHead(405, { allow: 'POST' }); return res.end(); }
        const ctx = { ...needToken(req), via: 'mcp' };
        chats.heard(ctx.lane);
        door.gate.route(req.method, p, door.boundOf(ctx));
        const text = await readBody(req);
        if (jsonDepthOver(text)) return sendJson(res, 400, { jsonrpc: '2.0', id: null, error: { code: -32700, message: `Parse error: the JSON body is nested more than ${MAX_JSON_DEPTH} levels deep.` } });
        let msg;
        try { msg = JSON.parse(text); } catch { return sendJson(res, 400, { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error: the body is not JSON.' } }); }
        const out = await handleMcp({ msg, headers: req.headers, door, ctx });
        if (out.body === undefined) { res.writeHead(out.status); return res.end(); }
        return sendJson(res, out.status, out.body, out.headers);
      }

      // A browser that is signed in stays so for as long as it is used.
      if ((p === '/' || p === '/api/session/status' || p === '/api/board/state') && same(cookieSession(req), session)) res.setHeader('set-cookie', sessionCookieHeader());

      if (p === '/api/session/status') {
        if (req.method !== 'GET') return sendJson(res, 405, { error: 'method not allowed' });
        if (!fromBoard(req) || (origin !== undefined && origin !== boardOrigin)) return notBoard(res);
        const enrolled = passkeys.enrolled();
        return sendJson(res, 200, {
          signed_in: hasSession(req),
          passkey_enrolled: enrolled,
          can_passkey_signin: enrolled,
          can_ask: asks.can,
          link_line: linkLine(realKeys),
          ...(hasSession(req) ? { started } : {}),
          // While the log does not hold together: the whole line for Terminal that says how it is put right. Not in
          // the stream, whose paths are held back.
          ...(store.logTrouble?.() && hasSession(req) ? { doctor_line: doctorLine(realData) } : {}),
          cookie: true,
        });
      }

      // This Mac asks the person whether this browser may come in, and then the page for the answer.
      if (p === '/api/session/ask' || p === '/api/session/ask/wait') {
        if (req.method !== 'POST') return sendJson(res, 405, { error: 'method not allowed' });
        if (!fromBoard(req) || origin !== boardOrigin) return notBoard(res);
        const body = await readJson(req);
        if (p === '/api/session/ask') {
          const r = await asks.begin({ port: req.socket.remotePort, ua: String(req.headers['user-agent'] ?? '') });
          return sendJson(res, r.status, r.body);
        }
        const r = await asks.wait(body?.ask, res);
        if (r.state !== 'yes') return sendJson(res, 200, { state: r.state });
        signedInBy('mac', r.browser);
        return sendJson(res, 200, { state: 'yes', signed_in: true }, { 'set-cookie': sessionCookieHeader() });
      }

      if (p === '/api/session/passkey/begin') {
        if (req.method !== 'POST') return sendJson(res, 405, { error: 'method not allowed' });
        if (!fromBoard(req) || origin !== boardOrigin) return notBoard(res);
        await readJson(req);
        return sendJson(res, 200, passkeys.signInBegin());
      }

      if (p === '/api/session/passkey/finish') {
        if (req.method !== 'POST') return sendJson(res, 405, { error: 'method not allowed' });
        if (!fromBoard(req) || origin !== boardOrigin) return notBoard(res);
        const body = await readJson(req);
        const out = passkeys.signInFinish(body);
        signedInBy('passkey', browserSaid(req.headers['user-agent']));
        return sendJson(res, 200, {
          signed_in: true,
          credential: out.credential,
          line: 'Signed in with passkey. Owner writes still require your passkey.',
        }, { 'set-cookie': sessionCookieHeader() });
      }

      if (p === '/api/session/logout') {
        if (req.method !== 'POST') return sendJson(res, 405, { error: 'method not allowed' });
        if (!fromBoard(req) || origin !== boardOrigin) return notBoard(res);
        const body = await readJson(req);
        const rotated = body?.rotate === true && hasSession(req);
        if (rotated) rotateSession();
        return sendJson(res, 200, { signed_in: false, rotated }, { 'set-cookie': clearCookieHeaders() });
      }

      if (p === '/api/session') {
        if (req.method !== 'POST') return sendJson(res, 405, { error: 'method not allowed' });
        if (!fromBoard(req) || origin !== boardOrigin) return notBoard(res);
        const body = await readJson(req);
        if (!same(body.code, code)) return sendJson(res, 403, { error: 'bad code', line: 'That board link was used already or is wrong. Open the newest one: cut0 board-link prints it.' });
        newCode();
        signedInBy('link', browserSaid(req.headers['user-agent']));
        // The session goes in the cookie alone, where no page script can read it.
        return sendJson(res, 200, {
          signed_in: true,
          line: 'Session cookie set (HttpOnly, SameSite=Strict, localhost only); X-Cut0-Session also accepted.',
        }, { 'set-cookie': sessionCookieHeader() });
      }

      if (p.startsWith('/media/')) {
        if (!['GET', 'HEAD'].includes(req.method)) return sendJson(res, 405, { error: 'method not allowed' });
        if (!fromBoard(req)) return notBoard(res);
        if (p.startsWith('/media/preview/')) return await previews.serve(req, res, url, { session: hasSession(req), pathOf });
        if (p.startsWith('/media/still/')) return await previews.serveStill(req, res, url, { session: hasSession(req), pathOf });
        if (!hasSession(req) && !signedNow(p, url)) return noSession(res);
        const relocateItem = (item, roots) => {
          const out = { ...item };
          const has = (p) => typeof p === 'string' && p.startsWith('/') && fs.existsSync(p) && inside((() => { try { return fs.realpathSync(p); } catch { return ''; } })(), roots);
          if (typeof out.serve === 'string' && !has(out.serve)) {
            const rel = (out.proxy || out.remux || out.serve.includes('/proxies/') ? relocateDataPath(out.serve, realData, 'proxies') : null)
              ?? relocateDataPath(out.serve, realData, 'store');
            if (rel) out.serve = rel;
          }
          if (typeof out.poster === 'string' && !has(out.poster)) {
            const rel = relocateDataPath(out.poster, realData, 'posters');
            if (rel) out.poster = rel;
          }
          if (typeof out.path === 'string' && !has(out.path)) {
            const rel = relocateDataPath(out.path, realData, 'store');
            if (rel) out.path = rel;
          }
          return out;
        };
        let m = /^\/media\/post\/(p\d+)\/(\d+)(\/poster)?$/.exec(p);
        if (m) {
          const post = store.getPost(m[1]);
          const item = post?.media.find((x) => x.n === Number(m[2]));
          if (!item) return sendJson(res, 404, { error: 'no such media' });
          if (item.preview) return m[3] ? sendJson(res, 404, { error: 'a preview has no poster' }) : await previews.serveId(req, res, item.preview, { pathOf });
          const roots = mediaRoots();
          if (!m[3] && item.asset && !(await copyHere(item.asset))) return sendJson(res, 503, { status: 'pending', line: AGAIN_LINE }, { 'retry-after': '2' });
          return await serveMedia(req, res, relocateItem(item, roots), m[3] ? 'poster' : 'file', {
            hold: store.holdOf(item.asset, item.source ?? item.path), roots, pathOf,
            onStale: () => ingest.remake('post-media', post.project, post.id, { n: item.n }),
          });
        }
        m = /^\/media\/asset\/(a[0-9a-f]{16})\/(file|poster)$/.exec(p);
        if (m) {
          const a = store.getAsset(m[1]);
          const where = a && store.assetPaths(a.id)[0];
          if (!where) return sendJson(res, 404, { error: 'no such asset' });
          const roots = [ingest.dirs.proxies, ingest.dirs.posters, path.join(realData, 'store'), ...store.folders(where.project, { ever: true }).map((f) => f.path), ...footage];
          if (m[2] === 'file' && !(await copyHere(a.id))) return sendJson(res, 503, { status: 'pending', line: AGAIN_LINE }, { 'retry-after': '2' });
          const item = relocateItem({ ...a.media, path: where.path, status: a.media?.status ?? 'pending', poster_status: a.media?.poster_status ?? 'pending' }, roots);
          return await serveMedia(req, res, item, m[2] === 'poster' ? 'poster' : 'file', {
            hold: store.holdOf(a.id, where.path), roots, pathOf,
            onStale: () => ingest.remake('proxy', where.project, a.id),
          });
        }
        return sendJson(res, 404, { error: 'not found' });
      }

      if (p === '/api/owner/stream' || p === '/api/board/events') {
        if (req.method !== 'GET') return sendJson(res, 405, { error: 'method not allowed' });
        // A same-origin GET carries no Origin (Fetch); any other origin is refused.
        if (!fromBoard(req) || (origin !== undefined && origin !== boardOrigin)) return notBoard(res);
        if (!hasSession(req)) return noSession(res);
        return stream.serve(req, res);
      }

      if (p.startsWith('/api/owner/')) {
        if (req.method !== 'POST') return sendJson(res, 405, { error: 'method not allowed' });
        // The exact origin: a page on another localhost port is another origin.
        if (!fromBoard(req) || origin !== boardOrigin) {
          return sendJson(res, 403, { error: 'owner only', line: `The owner's answers, verdicts and words are accepted only from the board page at ${boardOrigin}. Agents read them with board_inbox; they cannot write them.` });
        }
        if (!hasSession(req)) return noSession(res);
        // A picture to look up (frame-lookup.mjs), sent as its own bytes or as JSON; nothing is written.
        if (p === '/api/owner/frame-lookup') return sendJson(res, 200, await ingest.frames.forOwner(req, url.searchParams, { card: assetCard, footage }));
        const body = ownerText(await readJson(req));
        const what = p.slice('/api/owner/'.length);
        const ran = await runner.owner(what, body, meta(req)) ?? await listener.owner(what, body, meta(req)) ?? await deliver.owner(what, body);
        if (ran) return sendJson(res, ran.status, ran.body);
        // A folder chosen in the Mac's own window, and what is in it before it is added: neither writes.
        if (what === 'choose-folder') return await chooser.serve(res, body);
        if (what === 'show-in-finder') return sendJson(res, 200, await finder.show(body));
        if (what === 'count-folder') return sendJson(res, 200, await ownerIngest.look(body));
        // What would leave the film with a folder taken out: it changes nothing.
        if (what === 'leaving') return sendJson(res, 200, ownerIngest.leaving(body));
        // What failed in a folder tried again, once what stopped it is put right (ingest/again.mjs).
        // It writes nothing of the owner's: only jobs that failed are queued.
        if (what === 'try-again') {
          const bad = unknownFields(body ?? {}, ['project', 'folder', 'why'], { what: 'trying again' });
          if (bad.length) throw new Refusal(bad);
          checkProjectId(body?.project, 'project');
          if (!isStr(body.folder)) throw new Refusal({ field: 'folder', fix: 'folder is the path of one folder of footage of this project, as the folders read gives it.' });
          const { said, ...r } = await ingest.tryAgain(body.project, { folder: body.folder, why: body.why ?? null });
          return sendJson(res, 201, { ...r, line: said, progress: ownerIngest.progress(body.project, body.folder) });
        }
        if (what === 'reanalyse') {
          checkProjectId(body?.project, 'project');
          store.needProject(body.project);
          const assets = body.assets === undefined || body.assets === null ? null : (Array.isArray(body.assets) ? body.assets : [body.assets]);
          if (assets && (!assets.length || assets.length > 2000 || !assets.every((id) => typeof id === 'string' && /^a[0-9a-f]{16}$/.test(id)))) {
            throw new Refusal({ field: 'assets', fix: 'assets is a list of 1 to 2000 asset ids.' });
          }
          const r = ingest.reanalyseLayer(body.project, body.layer, {
            assets,
            downstream: body.downstream === true,
            ...(body.backend !== undefined ? { backend: body.backend } : {}),
            ...(body.pass !== undefined ? { pass: body.pass } : {}),
            ...(body.cap_usd !== undefined ? { cap_usd: body.cap_usd } : {}),
            ...(body.local_server_url !== undefined ? { local_server_url: body.local_server_url } : {}),
            ...(body.max_frames !== undefined ? { max_frames: body.max_frames } : {}),
            ...(body.concurrency !== undefined ? { concurrency: body.concurrency } : {}),
            ...(body.force !== undefined ? { force: body.force === true } : {}),
            ...(Array.isArray(body.items) ? { items: body.items } : {}),
          });
          return sendJson(res, 201, {
            ...r,
            line: `Queued non-destructive ${r.layer} re-run for ${r.queued} asset${r.queued === 1 ? '' : 's'} in ${body.project}; previous runs stay intact for comparison.`,
          });
        }
        // Begin builds the owner's events and a challenge over them; finish writes them.
        if (what === 'begin') return sendJson(res, 200, passkeys.begun(store.ownerBegin(body.ops ?? body, meta(req))));
        if (what === 'finish') {
          const held = holdsNow(store);
          const written = store.ownerFinish(body, passkeys.proof(body));
          // Applied at once, before anything waits, so that the same act from another window finds it done.
          const ran = runner.written(written);
          ran.catch(() => { /* answered below */ });
          const holdActions = [];
          const released = new Set();
          for (const ev of body.events) {
            if (ev.kind === 'version_hold') {
              const p = ev.payload ?? {};
              holdActions.push({
                action: p.action, project: ev.project, branch: p.branch, cleared: true,
                to: p.to ?? null, held_was: p.held_was ?? null,
                ...(p.option !== undefined ? { option: p.option, option_label: p.option_label ?? null } : {}),
                ...(p.text !== undefined ? { text: p.text } : {}),
              });
              continue;
            }
            if (ev.kind === 'setting') {
              syncKeepAwake();
              if (ev.payload?.name === 'vision.faces' && ev.payload?.value === true && ev.project) ingest.backfillFaces(ev.project);
              if (ev.payload?.name === 'look.here' && ev.payload?.value === true && ev.project) ingest.lookHere(ev.project);
              continue;
            }
            // A release by path frees each file recorded at that path; the files of a clip are named one by one.
            if (ev.kind === 'hold' && ev.payload.release) for (const id of ev.payload.asset ? [ev.payload.asset] : store.assetsAt(ev.payload.path)) released.add(id);
          }
          for (const id of released) ingest.holdChanged(id, { released: true });
          for (const id of heldSince(store, held)) if (!released.has(id)) ingest.holdChanged(id);
          const holdExtra = holdActions.length ? { hold: holdActions[0], ...(holdActions.length > 1 ? { holds: holdActions } : {}) } : {};
          // The film one yes makes comes before what is done in it.
          offers.making(written);
          const out = { ...passkeys.written(written), ...connect.written(written), ...(await ownerIngest.written(written)), ...(await ran), ...(await batches.written(written)), ...listener.written(written), ...resolve.written(written), ...versionResults.written(written), ...ownerRules.written(written), ...happenings.written(written), ...storyWays.written(written) };
          Object.assign(out, every.written(written), offers.written(written, out), profiles.written(written));
          return sendJson(res, 201, { events: written.map((ev) => ({ id: ev.id, ref: ev.ref, time: ev.time })), id: written[0].id, ref: written[0].ref, time: written[0].time, ...holdExtra, ...out });
        }
        // Enrolment, one more passkey with a ticket, or one with a recovery code.
        const enrol = what.startsWith('passkey/') ? passkeys.route(what.slice('passkey/'.length), body, meta(req)) : null;
        if (enrol) return sendJson(res, enrol.status, enrol.body);
        return sendJson(res, 404, { error: 'not found', line: 'Owner actions go through /api/owner/begin, then /api/owner/finish; passkeys through /api/owner/passkey/begin, then /finish.' });
      }

      if (p === '/api/board/preview' || p.startsWith('/api/board/preview/') || p === '/api/board/previews' || p === '/api/board/stills') {
        if (!fromBoard(req) || (req.method === 'POST' && origin !== boardOrigin)) return notBoard(res);
        if (!hasSession(req)) return noSession(res);
        return await previews.board(req, res, p, url, req.method === 'POST' ? ownerText(await readJson(req)) : null);
      }

      // A version of a part, to play on the Film page: made on this Mac where it has no movie (version-movie.mjs).
      if (p === '/api/board/film-cut/movie' && req.method === 'POST') {
        if (!fromBoard(req) || origin !== boardOrigin) return notBoard(res);
        if (!hasSession(req)) return noSession(res);
        const a = ownerText(await readJson(req));
        return sendJson(res, 200, versionMovies.ask(checkProjectId(a.project, 'project'), { name: a.name ?? null, part: a.part, version: a.version }));
      }

      // That they watch a cut on the Film page (cut-opened.mjs).
      if (p === '/api/board/film-cut/opened' && req.method === 'POST') {
        if (!fromBoard(req) || origin !== boardOrigin) return notBoard(res);
        if (!hasSession(req)) return noSession(res);
        return sendJson(res, 200, cutOpened.mark(ownerText(await readJson(req))));
      }

      // The owner's own timeline as a base for exports: an FCPXML file dropped on the board (the
      // body is the file), or the folder cut0 looks in for them (fcp/bases.mjs).
      if (p === '/api/board/base' || p === '/api/board/base/folder') {
        if (!fromBoard(req) || (req.method === 'POST' && origin !== boardOrigin)) return notBoard(res);
        if (!hasSession(req)) return noSession(res);
        if (req.method === 'GET') {
          if (p === '/api/board/base/folder') return sendJson(res, 200, { folders: door.bases.folders(), suggested: SUGGESTED_FOLDER });
          const project = checkProjectId(url.searchParams.get('project') ?? '', 'project');
          store.needProject(project);
          return sendJson(res, 200, { bases: door.bases.list(project) });
        }
        if (req.method !== 'POST') return sendJson(res, 405, { error: 'method not allowed' });
        if (p === '/api/board/base') return sendJson(res, 201, await door.bases.take(checkProjectId(url.searchParams.get('project') ?? '', 'project'), await readBody(req, BASE_LIMIT, { raw: true }), { source: 'drop' }));
        const a = ownerText(await readJson(req));
        return sendJson(res, 201, door.bases.setFolder(checkProjectId(a.project, 'project'), a.folder ?? null));
      }

      if (p === '/api/board/seen') {
        if (req.method !== 'POST') return sendJson(res, 405, { error: 'method not allowed' });
        if (!fromBoard(req) || origin !== boardOrigin) return notBoard(res);
        if (!hasSession(req)) return noSession(res);
        return sendJson(res, 200, batches.markSeen(ownerText(await readJson(req))));
      }
      if (req.method === 'POST' && (p === '/api/board/craft' || p === '/api/board/craft/pair')) {
        if (!fromBoard(req) || origin !== boardOrigin) return notBoard(res);
        if (!hasSession(req)) return noSession(res);
        return sendJson(res, 200, await craft.post(p, await readJson(req)));
      }

      // Local on-demand lyric alignment from owner-supplied lyric text ONLY: never logs or persists raw lyric text.
      if (p === '/api/board/lyrics') {
        if (req.method !== 'POST') return sendJson(res, 405, { error: 'method not allowed' });
        if (!fromBoard(req) || origin !== boardOrigin) return notBoard(res);
        if (!hasSession(req)) return noSession(res);
        return sendJson(res, 200, alignLyricsLocal(store, await readJson(req)));
      }

      if (p.startsWith('/api/board/')) {
        if (!['GET', 'HEAD'].includes(req.method)) return sendJson(res, 405, { error: 'method not allowed' });
        if (!fromBoard(req)) return notBoard(res);
        if (!hasSession(req)) return noSession(res);
        // What a view leaves out of what it reads (board-slim.mjs).
        const slim = slimOf(url.searchParams);
        const answer = (body) => sendJson(res, 200, slim ? slim(body) : body);
        const followedView = workFolders.route(p, url.searchParams) ?? every.route(p, url.searchParams) ?? profiles.route(p, url.searchParams) ?? chats.route(p, url.searchParams) ?? agentWork.route(p, url.searchParams) ?? chatView.route(p, url.searchParams) ?? links.route(p, url.searchParams) ?? offers.route(p, url.searchParams) ?? frames.route(p, url.searchParams);
        if (followedView !== undefined) return answer(followedView);
        // For the Film page: whether a chat is there to hear what they say, and which of these it has been told.
        if (p === '/api/board/film-cut/agent') {
          const project = checkProjectId(url.searchParams.get('project'), 'project');
          const of = chats.view(project);
          return sendJson(res, 200, { there: [...of.chats, ...of.everywhere].some((c) => c.live), heard: loop.heard(project, (url.searchParams.get('notes') ?? '').split(',').filter((id) => /^t\d{1,12}$/.test(id)).slice(0, 50)) });
        }
        // Who was told of each of the owner's decisions, when and how (agent-loop/loop.mjs).
        if (p === '/api/board/told') return answer(loop.view(checkProjectId(url.searchParams.get('project'), 'project')));
        const rulesView = ownerRules.route(p, url.searchParams) ?? acts.route(p, url.searchParams) ?? ruleHistoryOf(store).route(p, url.searchParams) ?? overTimeOf(store).route(p, url.searchParams);
        if (rulesView !== undefined) return answer(rulesView);
        const view = macLimits.route(p) ?? space.route(p) ?? marks.route(p, url.searchParams) ?? soundPictures.route(p, url.searchParams) ?? learnedFind.route(p, url.searchParams) ?? deliver.route(p, url.searchParams) ?? ownerViews.route(p, url.searchParams) ?? guideViews.route(p, url.searchParams) ?? claudeCode.route(p, url.searchParams) ?? runner.view(p, url.searchParams) ?? batches.view(p, url.searchParams) ?? story.route(p, url.searchParams, { without: slim?.without }) ?? films.route(p) ?? firstCut.route(p, url.searchParams) ?? compare.route(p, url.searchParams) ?? continuity.route(p, url.searchParams) ?? sentViews.route(p, url.searchParams) ?? moments.route(p, url.searchParams) ?? coverageViews.route(p, url.searchParams) ?? stillsSentViews.route(p, url.searchParams) ?? copiesViews.route(p, url.searchParams) ?? ledgerViews.route(p, url.searchParams) ?? shotsViews.route(p, url.searchParams) ?? techniqueViews.route(p, url.searchParams) ?? exportChecksViews.route(p, url.searchParams) ?? peopleMomentsViews.route(p, url.searchParams) ?? speechMetaViews.route(p, url.searchParams) ?? flagsViews.route(p, url.searchParams) ?? placesViews.route(p, url.searchParams) ?? happenings.route(p, url.searchParams) ?? songMapsViews.route(p, url.searchParams) ?? editTableViews.route(p, url.searchParams) ?? tasteViews.route(p, url.searchParams) ?? versionResults.route(p, url.searchParams) ?? keeps.route(p, url.searchParams) ?? movieCompareViews.route(p, url.searchParams) ?? readbackViews.route(p, url.searchParams) ?? resolve.route(p, url.searchParams) ?? references.route(p, url.searchParams) ?? critic.route(p, url.searchParams) ?? whereElse.route(p, url.searchParams) ?? faces.route(p, url.searchParams) ?? presenceViews.route(p, url.searchParams) ?? breakdownViews.route(p, url.searchParams) ?? findings.route(p, url.searchParams) ?? assemble.route(p, url.searchParams) ?? explain.route(p, url.searchParams) ?? rangeFacts.route(p, url.searchParams) ?? footageViews.route(p, url.searchParams) ?? speechSearch.route(p, url.searchParams) ?? notesViews.route(p, url.searchParams) ?? saidViews.route(p, url.searchParams) ?? doctorViews.route(p) ?? listener.view(p);
        if (view !== undefined) return answer(await view);
        const project = url.searchParams.get('project') || undefined;
        if (p === '/api/board/passkeys') return answer(passkeys.view());
        if (p === '/api/board/state') {
          if (project) store.needProject(project);
          const bucket = Math.floor(Date.now() / 30000);
          const js = qJobsSig.get();
          const ss = qSeenSig.get();
          const paused = ingest.paused;
          const waitNote = ingest.waitNote?.() ?? '';
          const stateKey = `${store.head().hash}|${js.n}:${js.m}:${js.t}:${js.r}:${js.d}:${js.f}|${ss.n}:${ss.e}:${ss.t}|${store.activity.lastId()}|${previews.version()}|${JSON.stringify(paused ?? null)}|${waitNote}|${bucket}`;
          const cacheSlot = project ?? '';
          const hit = stateCache.get(cacheSlot);
          if (hit && hit.key === stateKey) return answer(hit.body);
          const projects = store.listProjects();
          let assets = [];
          if (project) {
            const firstPaths = store.hasHolds() ? store.assetFirstPaths(project) : null;
            assets = store.listAssets(project).map((a) => assetCard(a, project, firstPaths ? (firstPaths.get(a.id) ?? null) : null));
          }
          const jobSum = store.jobSummary(project);
          const body = {
            projects, queue: store.queue(project).map(present),
            posts: store.listPosts({ project }).slice(-200).map(present),
            assets,
            claims: project ? store.listClaims({ project, limit: 1000 }) : [],
            jobs: { ...jobSum, paused, line: ingest.statusLine(jobSum) },
            exports: project ? store.listExports(project).map(({ file, ...x }) => ({ ...x, url: `/api/board/export/${x.id}` })) : [],
            since_seen: project ? store.sinceSeen(project) : store.sinceSeenAll(),
            stream: stream.cursor(),
            identity_ready: true,
          };
          attachJsonBuf(body, Buffer.from(JSON.stringify(body)));
          if (stateCache.size >= 16) stateCache.clear();
          stateCache.set(cacheSlot, { key: stateKey, body });
          return answer(body);
        }
        let m = /^\/api\/board\/post\/(p\d+)$/.exec(p);
        if (m) { const post = store.getPost(m[1]); return post ? sendJson(res, 200, present(post)) : sendJson(res, 404, { error: 'no such post' }); }
        m = /^\/api\/board\/asset\/(a[0-9a-f]{16})$/.exec(p);
        if (m) {
          const a = store.getAsset(m[1]);
          const proj = a && store.assetPaths(a.id)[0]?.project;
          return a ? sendJson(res, 200, { ...assetCard(a, proj), observations: store.listObservations({ asset: a.id, project: proj }), claims: store.listClaims({ project: proj, asset: a.id }) }) : sendJson(res, 404, { error: 'no such asset' });
        }
        // Stream a sent film MP4 inline for the owner watch player (owner session only).
        if (p === '/api/board/craft/clip') {
          const file = craft.clipFile(url.searchParams);
          return file ? serveFile(req, res, file, 'video/mp4', { roots: [craft.dir], pathOf: (fd, st) => pathOf(fd, st) }) : sendJson(res, 404, { error: 'no such clip' });
        }
        if (p === '/api/board/sent-films/video') {
          const film = checkProjectId(url.searchParams.get('project'), 'project');
          const media = resolveSentFilmMedia(store, film, url.searchParams.get('name') || null, { clean: url.searchParams.get('clean') === '1' });
          if (!media) return sendJson(res, 404, { error: 'no sent video', line: 'No playable MP4 was found for that sent version.' });
          return serveFile(req, res, media.path, path.extname(media.path) === '.mov' ? 'video/quicktime' : 'video/mp4', { roots: [path.dirname(media.path)], pathOf: (fd, st) => pathOf(fd, st) });
        }
        // The movie of a version that had none, once it was made (version-movie.mjs).
        if (p === '/api/board/film-cut/movie') {
          const file = versionMovies.fileOf(url.searchParams.get('id'));
          return file ? serveFile(req, res, file, 'video/mp4', { roots: [path.dirname(file)], pathOf: (fd, st) => pathOf(fd, st) }) : sendJson(res, 404, { error: 'no such movie' });
        }
        // The film file, or its phone copy, to keep or to play (deliver.mjs).
        if (p === '/api/board/deliver/file') {
          const film = checkProjectId(url.searchParams.get('project'), 'project');
          const file = deliver.fileOf(film, { phone: url.searchParams.get('phone') === '1' });
          if (!file) return sendJson(res, 404, { error: 'no film file', line: 'The film file is not there: it was not made yet, or it was moved.' });
          if (url.searchParams.get('inline') !== '1') {
            res.setHeader('content-disposition', `attachment; filename="${path.basename(file).replace(/[^\w .-]/g, '')}"; filename*=UTF-8''${encodeURIComponent(path.basename(file))}`);
          }
          return serveFile(req, res, file, path.extname(file) === '.mov' ? 'video/quicktime' : 'video/mp4', { roots: [path.dirname(file)], pathOf: (fd, st) => pathOf(fd, st) });
        }
        // What a file is, without taking it: which film and which version it is of. For a link to it (#/x/x40).
        m = /^\/api\/board\/export\/(x\d+)\/about$/.exec(p);
        if (m) {
          const x = store.getExport(m[1]);
          return x ? sendJson(res, 200, { id: x.id, project: x.project, name: x.name, time: x.time, version: x.version ?? null, url: `/api/board/export/${x.id}` }) : sendJson(res, 404, { error: 'no such export' });
        }
        m = /^\/api\/board\/export\/(x\d+)$/.exec(p);
        if (m) {
          const x = store.getExport(m[1]);
          if (!x || !inside(x.file, [path.join(realData, 'exports')])) return sendJson(res, 404, { error: 'no such export' });
          let data;
          try { data = fs.readFileSync(x.file); } catch (e) {
            if (e.code === 'ENOENT') return sendJson(res, 404, { error: 'no such export' });
            throw e;
          }
          if (req.method === 'GET') store.recordExportDownload(DAEMON, x.id);
          res.writeHead(200, { 'content-type': 'application/xml; charset=utf-8', 'content-length': data.length, 'content-disposition': `attachment; filename="${x.name.replace(/[^\w .-]/g, '')}.fcpxml"` });
          return res.end(req.method === 'HEAD' ? undefined : data);
        }
        return sendJson(res, 404, { error: 'not found' });
      }

      // What the command line asks before it sends the lead's key: that this is the cut0 that knows it.
      if (p === QUESTION) {
        if (req.method !== 'GET') return sendJson(res, 405, { error: 'method not allowed' });
        const asks = url.searchParams.get('lane');
        const proof = asks === null ? proofFor(leadToken, url.searchParams.get('n'), req.socket) : proofForLane(chatKeys.keyOf(asks), asks, url.searchParams.get('n'), req.socket);
        return proof ? sendJson(res, 200, { proof }) : sendJson(res, 400, { error: 'bad number', line: 'Ask with n, a random number of 32 bytes in base64url.' });
      }

      if (p.startsWith('/api/')) {
        const ctx = { ...needToken(req), via: 'http' };
        chats.heard(ctx.lane);
        // A run's token: only the routes bound.mjs opens to it.
        const bound = door.boundOf(ctx);
        door.gate.route(req.method, p, bound);
        // Each route of the agents' API is a read or a write (door.mjs ROUTE_KINDS): its body is read
        // and checked there; a tool is checked as its tool, in door.call.
        const bodyOf = async () => { const body = await readJson(req); door.route(ctx, req.method, p, body); return body; };
        let m = /^\/api\/tools\/([a-z_]+)$/.exec(p);
        if (m && req.method === 'POST') {
          const out = await door.call(m[1], ctx, await readJson(req));
          // an export that wrote nothing (a dry run, a base listed) has no id
          return sendJson(res, WRITES.has(m[1]) && !out.duplicate && !out.dry_run && !(m[1] === 'export_fcpxml' && out.id === undefined) ? 201 : 200, out);
        }
        if (p === '/api/read' && req.method === 'GET') return sendJson(res, 200, await door.read(ctx, url.searchParams.get('uri')));
        if (p === '/api/tokens' && req.method === 'POST') {
          const made = door.mint(ctx, await bodyOf());
          chatKeys.made(made.lane, made.token);
          return sendJson(res, 201, made);
        }
        if (p === '/api/tokens/keep' && req.method === 'POST') return sendJson(res, 200, chatKeys.keep(ctx, await bodyOf()));
        if (p === '/api/setup' && req.method === 'POST') return sendJson(res, 201, await offers.ask(ctx, await bodyOf(), req.socket.remotePort));
        if (p === '/api/setup' && req.method === 'GET') return sendJson(res, 200, offers.state(ctx, url.searchParams.get('id')));
        if (p === '/api/tokens/revoke' && req.method === 'POST') {
          const out = door.revoke(ctx, await bodyOf());
          chatKeys.ended();
          return sendJson(res, 200, out);
        }
        if (p === '/api/import/board' && req.method === 'POST') {
          if (!ctx.scopes.includes('tokens')) throw new Refusal({ field: 'token', fix: 'an import is the lead\'s: send the lead token.' }, 403);
          const a = await bodyOf();
          checkProjectId(a.project, 'project');
          return sendJson(res, 201, await door.track(ctx, 'import_board', a, () => importBoard({ store, project: a.project, from: a.from, lane: ctx.lane, log })));
        }
        if (p === '/api/import/fcp' && req.method === 'POST') {
          if (!ctx.scopes.includes('tokens')) throw new Refusal({ field: 'token', fix: 'an import is the lead\'s: send the lead token.' }, 403);
          const a = await bodyOf();
          checkProjectId(a.project, 'project');
          // The lead waits for this one: utility QoS, like the media the owner waits for.
          return sendJson(res, 201, await door.track(ctx, 'import_fcp', a, () => heavy.answer({ kind: 'reading a Final Cut library' }, () => withQos('utility', () => importFcp({
            store, project: a.project, source: fcpSource(a), dataDir: realData, ingest,
            allowedRoots: [...store.allFolders(), path.join(realData, 'store'), ...footage],
            log, wait: opts.fcpWait,
          })))));
        }
        if (p === '/api/import/fcp/watch') {
          if (!ctx.scopes.includes('tokens')) throw new Refusal({ field: 'token', fix: 'a library watch is the lead\'s: send the lead token.' }, 403);
          if (req.method === 'GET') return sendJson(res, 200, { watches: fcpWatch.list() });
          if (req.method === 'POST') {
            const a = await bodyOf();
            checkProjectId(a.project, 'project');
            if (a.bundle !== undefined || a.copy !== undefined) throw new Refusal({ field: a.bundle !== undefined ? 'bundle' : 'copy', fix: 'a watch reads the automatic backups: give backups {"root", "library"}, both optional.' });
            if (a.on !== undefined && typeof a.on !== 'boolean') throw new Refusal({ field: 'on', fix: 'on is true or false.' });
            return sendJson(res, 201, door.track(ctx, 'import_fcp_watch', a, () => {
              const { backups } = fcpSource(a);
              const w = fcpWatch.set({ project: a.project, library: backups.library ?? null, root: backups.root ?? null, on: a.on !== false });
              const queued = a.on === false ? [] : fcpWatch.tick();
              return { ...w, queued: queued.length, line: a.on === false ? 'The watch is off.' : `Watching the backups for ${a.project}: each new finished backup is read at background QoS.` };
            }));
          }
        }
        if (p === '/api/backup' && req.method === 'POST') {
          if (!ctx.scopes.includes('tokens')) throw new Refusal({ field: 'token', fix: 'a backup is the lead\'s: send the lead token.' }, 403);
          await bodyOf();
          return sendJson(res, 201, await door.track(ctx, 'backup', {}, async () => {
            const b = await backupMaker.make({ force: true, hand: true });
            const bad = b.broken === null ? '' : ` The log in it does not hold together${b.broken ? ` at event ${b.broken}` : ''}, so cut0 restore will not take it: run cut0 doctor.`;
            return { name: b.name, bytes: b.bytes, head: b.head, whole: b.broken === null, line: `Backed up ${b.events} ${b.events === 1 ? 'event' : 'events'} as ${b.name} (${b.bytes} bytes) in the backups folder. It is kept for 30 days, and longer when no newer backup holds everything in it.${bad}` };
          }));
        }
        if (p === '/api/status' && req.method === 'GET') {
          if (!ctx.scopes.includes('read')) throw new Refusal({ field: 'token', fix: 'this needs the read scope.' }, 403);
          const films = door.filmsOf(ctx); // null for all (own-film.mjs)
          const { running, ...jobs } = store.jobSummary(films ?? undefined);
          const batchProgress = store.batchProgressSummary(films ?? undefined);
          const { ok, events } = store.verifyChain({ incremental: true });
          return sendJson(res, 200, door.guard({
            lane: ctx.lane, scopes: ctx.scopes, chain: { ok, ...(films && !bound ? {} : { events }), ...(ok ? {} : { line: store.logTrouble()?.line }) },
            jobs: { ...jobs, running: running.map((j) => ({ id: j.id, kind: j.kind, progress: j.progress, ...(j.live_progress ? { live_progress: j.live_progress } : {}) })) },
            progress: { jobs: jobs.progress, batches: batchProgress },
            paused: ingest.paused, projects: store.listProjects().map((x) => x.id).filter((id) => !films || films.includes(id)),
          }));
        }
        m = null;
        return sendJson(res, 404, { error: 'not found' });
      }

      if (!['GET', 'HEAD'].includes(req.method)) return sendJson(res, 405, { error: 'method not allowed' });
      // The board lives on http://localhost, the origin a passkey can be bound to.
      if (req.headers.host !== `localhost:${port}`) { res.writeHead(302, { location: `${boardOrigin}${p}` }); return res.end(); }
      const rel = p === '/' ? 'index.html' : p.slice(1);
      const file = boardFile(rel);
      if (file) {
        try {
          // The very file checked: its resolved path, opened without following a link put there since.
          const data = readRegularNoFollow(file.real);
          res.writeHead(200, { 'content-type': file.type, 'content-length': data.length, 'cache-control': 'no-cache' });
          return res.end(req.method === 'HEAD' ? undefined : data);
        } catch { /* gone or swapped since: not found */ }
      }
      // An address somebody opened in a browser gets a page; a program gets the word for it.
      if (req.headers['sec-fetch-dest'] === 'document') {
        res.writeHead(404, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
        return res.end(req.method === 'HEAD' ? undefined : messagePage({ title: PAGES.noPage.title, action: { label: PAGES.noPage.button, href: '/' } }));
      }
      return sendJson(res, 404, { error: 'not found' });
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
  const backupMaker = backupsApart({ file: path.join(realData, 'cut0.db'), dir: backupDir, key });
  const cleanup = async () => {
    stream.stop();
    await Promise.all([chooser.stop(), asks.stop()]);
    versionResults.stop();
    ownerRules.stop();
    clearInterval(statusTimer);
    isUp = false;
    overTimeOf(store).stop();
    backups?.stop();
    await backupMaker.stop();
    upkeep?.stop();
    copies.stop();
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
    ingest.start();
    try { await previews.recover(); } catch (e) { log('preview queue recovery error:', e?.message || e); }
    batches.start();
    if (opts.fcpWatch !== false) fcpWatch.start();
    if (opts.fcpBases !== false) door.bases.start();
    if (opts.claudeCode !== false) claudeCode.start();
    if (opts.workFolders !== false) workFolders.start();
    filmShape.ahead(opts.aheadMs ?? 15000);
    if (opts.readerMs !== null) { const soon = setTimeout(makeReader, opts.readerMs ?? 5000); soon.unref(); making.signal.addEventListener('abort', () => clearTimeout(soon), { once: true }); }
    // A backup every night, into the data folder's backups folder unless --backups names another.
    backups = opts.backup === false ? null : scheduleBackups({ db: store.db, dir: backupDir, hour: opts.backupHour ?? 3, make: backupMaker.make, onBroken: () => store.verifyChain(), log });
    upkeep = startUpkeep({ db: store.db, dataDir: realData, putAway: copies.putAway, look: () => store.verifyChain({ incremental: true }), kept: keptCheck, log });
    isUp = true;
    statusTimer = setInterval(syncLiveStatus, 2500);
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
    origin: boardOrigin, api: `http://127.0.0.1:${port}`, port, store, door, runner, batches, keepAwake, listener, stream, ingest, heavy, deliver, fcpWatch, claudeCode, workFolders, extractor, previews, dataDir: realData, keyDir: realKeys, leadToken, chain, views, checked: checked ?? null,
    get ownerSession() { return session; }, backupDir, copies, passkeys,
    get bootstrap() { return `${boardOrigin}/#code=${code}`; },
    backup: (o = {}) => backupMaker.make({ force: true, hand: true, ...o }),
    stop: cleanup,
  };
}
