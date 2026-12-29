// Auth log index (tokens, settings, holds, passkey) and chain/checkpoint/as-left lifecycle.
import {
  ZERO, ensureSchema,
} from '../store-schema.mjs';
import {
  verifyChain as verifyChainRows, snapshotViews,
  holdIndex, applyHold, prepApply, makerOf, rebuildAllViews, rebuildViews as rebuildViewsDiff,
  writeCleanCheckpoint, closeWithCheckpoint, invalidateCheckpoint as invalidateCpFile,
} from '../store-chain.mjs';
import { checkInParts, clearMade, fillTables } from '../store-parts.mjs';
import { filesNow, removeLeft, sameFiles, writeLeft } from '../as-left.mjs';
import { ALL_FILMS, SETTINGS } from '../records.mjs';
import { forgetAll } from '../newest.mjs';
import { hide } from '../clips-out.mjs';
import { diskFull, timesEmptied } from '../sqlite-safe.mjs';

// How many threads check beside everything else: cut0 is used meanwhile, and so is the Mac.
const BESIDE = 3;
const AUTH_KINDS = ['token', 'revoke', 'setting', 'hold', 'passkey'];

export function createAuthState(db) {
  // Tokens, settings and holds as the log says, built from the events at open and kept up to date by
  // append(). Rows written into their view tables from outside change nothing here. passkey: whether
  // the owner has enrolled one (src/passkeys.mjs keeps the rest). at: counts the changes to tokens.
  const auth = { tokens: new Map(), settings: new Map(), globalSettings: new Map(), holds: holdIndex(), passkey: false, at: 0 };
  const settingsCache = new Map();

  function authApply(ev) {
    if (!AUTH_KINDS.includes(ev.kind)) return;
    if (ev.kind === 'token' || ev.kind === 'revoke') auth.at++;
    if (ev.kind === 'passkey') { auth.passkey = true; return; }
    const p = JSON.parse(ev.payload);
    if (ev.kind === 'token') {
      if (!auth.tokens.has(p.hash)) auth.tokens.set(p.hash, { lane: p.lane, scopes: p.scopes, budget: p.budget ?? {}, event: ev.id, time: ev.time, actor: makerOf(ev, p), note: p.note ?? null, revoked: false, expires: p.expires ?? null, ...(p.classes ? { classes: p.classes } : {}), ...(Array.isArray(p.tools) ? { tools: p.tools } : {}), ...(p.owner_event ? { by_person: true } : {}) });
    } else if (ev.kind === 'revoke') {
      for (const [h, t] of auth.tokens) if (p.hash ? h === p.hash : t.lane === p.lane) { t.revoked = true; t.revokedAt ??= ev.time; }
    } else if (ev.kind === 'setting') {
      if (!Object.hasOwn(SETTINGS, p.name)) return;
      if (ev.project === null || ev.project === ALL_FILMS) {
        if (p.inherit === true || p.value === null) auth.globalSettings.delete(p.name);
        else auth.globalSettings.set(p.name, p.value);
        settingsCache.clear();
      } else {
        if (p.inherit === true || p.value === null) auth.settings.get(ev.project)?.delete(p.name);
        else {
          if (!auth.settings.has(ev.project)) auth.settings.set(ev.project, new Map());
          auth.settings.get(ev.project).set(p.name, p.value);
        }
        settingsCache.delete(ev.project);
      }
    } else applyHold(auth.holds, p, ev);
  }

  function loadAuth() {
    const kinds = AUTH_KINDS.map((k) => `'${k}'`).join(', ');
    const rows = db.prepare(`SELECT id, time, kind, project, actor, payload FROM events WHERE kind IN (${kinds}) ORDER BY id`).all();
    auth.at++;
    auth.tokens.clear();
    auth.settings.clear();
    auth.globalSettings.clear();
    settingsCache.clear();
    auth.holds.clear();
    auth.passkey = false;
    for (const ev of rows) authApply(ev);
  }

  // A film's own setting always overrides the All Films default; unset keys inherit All Films.
  const settingOf = (project, name) => {
    const own = project ? auth.settings.get(project) : null;
    if (own?.has(name)) return own.get(name);
    return auth.globalSettings.get(name);
  };
  const ownSettingsOf = (project) => Object.fromEntries([...(auth.settings.get(project) ?? new Map())].sort(([a], [b]) => a.localeCompare(b)));
  const globalSettings = () => Object.fromEntries([...auth.globalSettings].sort(([a], [b]) => a.localeCompare(b)));
  const settingsOf = (project) => {
    let cached = settingsCache.get(project);
    if (!cached) {
      const merged = new Map(auth.globalSettings);
      for (const [k, v] of auth.settings.get(project) ?? []) merged.set(k, v);
      cached = Object.fromEntries([...merged].sort(([a], [b]) => a.localeCompare(b)));
      settingsCache.set(project, cached);
    }
    return { ...cached };
  };

  loadAuth();
  return { auth, authApply, loadAuth, settingOf, settingsOf, ownSettingsOf, globalSettings };
}

export function createChainLifecycle({
  db, q, file, key, hmacKey, realKeyDir, cpFile, fastCp, verifiedDv, leftAt, initialStale,
  asItIs, readOnly, asLeftFrom, onStep, log,
  getHead, getDepth, getTablesAt, setTablesAt, getTablesNow, writeCount, setVq, tx,
  keepHead, isHeadLate, readAgain, store,
}) {
  const fastPath = fastCp !== null;
  let stale = initialStale;
  let chainVerified = fastPath;
  let viewsVerified = fastPath;
  let checkpointBlocked = false;
  let cachedViewDigestsHash = fastCp ? fastCp.view_digests_hash : null;
  let cachedViewDigestsAt = fastCp ? fastCp.last_event_hash : null;
  let initialDataVersion = fastPath ? verifiedDv : leftAt?.others ?? null;
  // The log and the tables are as they were when all of it was checked last, but for what this cut0 wrote.
  let asLeft = leftAt !== null;
  let closed = false;

  let verified = fastCp ? { id: fastCp.last_event_id, hash: fastCp.last_event_hash, keyed: fastCp.keyed } : leftAt ? { id: leftAt.id, hash: leftAt.hash, keyed: leftAt.keyed } : { id: 0, hash: ZERO, keyed: false };
  // What is wrong with the log as last looked at: { event, line, saves }, or null; `saves` is whether
  // it is written to all the same. Nothing is added to a
  // log that does not hold together, unless the owner took it as it is (asItIs, --accept-log).
  let broken = null;

  let leftFiles = null;
  function notAsLeft() {
    asLeft = false;
    leftFiles = null;
    if (realKeyDir) try { removeLeft(realKeyDir); } catch { /* what it says is not so any more: it does not fit the files */ }
  }

  // after: an event that is known to be whole, like all before it, to go on from.
  function verifyChain({ incremental = false, after = null } = {}) {
    const res = verifyChainRows(db, q.verifyRows, hmacKey, after ?? verified, { incremental: incremental || !!after, initialDataVersion, onStep });
    if (!res.ok) {
      chainVerified = false;
      viewsVerified = false;
      notAsLeft();
      // What is asked next goes on from the last event that is whole, so it meets this one again.
      if (after || verified.id >= res.bad) {
        const whole = res.bad > 1 && db.prepare('SELECT id, hash FROM events WHERE id = ?').get(res.bad - 1);
        verified = whole ? { ...whole, keyed: (after ?? verified).keyed } : { id: 0, hash: ZERO, keyed: false };
      }
      const line = `the event log does not hold together at event ${res.bad}${asItIs ? '' : ', so cut0 writes nothing more to it'}. Stop cut0: cut0 doctor then says how to put it right.`;
      if (broken?.event !== res.bad) log(`THE LOG IS BROKEN: ${line}`);
      broken = { event: res.bad, line, saves: !!asItIs };
      return res;
    }
    broken = null;
    verified = res.verified;
    if (!incremental && !after) {
      chainVerified = true;
      // Something else wrote since the tables were looked at.
      if (initialDataVersion !== null && initialDataVersion !== res.dvStart) { viewsVerified = false; asLeft = false; }
      initialDataVersion = res.dvStart;
    }
    return { ok: true, events: res.events, head: res.head, keyed: res.keyed, ...(res.since ? { since: res.since } : {}) };
  }

  // An older cut0 started on this data folder by mistake, beside this one, makes the tables and
  // triggers again in its own shape before it finds its port taken. SQLite counts every such change:
  // a count that did not come from here means the tables are made again, from the log, as they are at a
  // start. Asked before a write and before each request (daemon.mjs).
  let othersAt = writeCount.get().data_version;
  let making = false;
  let told = null;
  function keepTables() {
    if (getDepth() || making || closed || db.isTransaction || getTablesNow() === getTablesAt()) return;
    const others = writeCount.get().data_version;
    if (others === othersAt) { setTablesAt(getTablesNow()); return; }
    making = true;
    try {
      const head = getHead();
      if (told !== getTablesNow()) log('Something else made the tables of this data folder again while cut0 was running, perhaps an older cut0 started on it. They are built from the log again now'
        + `${(q.head.get()?.id ?? 0) < head.id ? `, but the log itself ends earlier than it did: it had ${head.id} events and has ${q.head.get()?.id ?? 0}, as when an older copy is put in its place. What came after that is not in it; a backup may have it: cut0 restore` : ', and nothing is lost'}. If another cut0 still runs on this folder, stop it.`);
      told = getTablesNow();
      viewsVerified = false;
      // All of the log, as at a start: what reached for the tables may have reached for the events too.
      if (!verifyChain().ok && !asItIs) { setTablesAt(getTablesNow()); return; }
      ensureSchema(db, null, { log });
      readAgain();
      store.rebuild();
      othersAt = others;
    } finally { making = false; }
  }

  // Nothing but this cut0 wrote to the database since all of it was checked.
  const provable = () => (asLeft || (chainVerified && viewsVerified)) && !!hmacKey && !!realKeyDir && file !== ':memory:' && !broken && !asItIs && !checkpointBlocked && !readOnly && !getDepth() && !db.isTransaction
    && writeCount.get().data_version === initialDataVersion && getTablesNow() === getTablesAt();
  // SQLite counts what is written through it, and not bytes that somebody writes into the file itself. So files that
  // moved although this cut0 wrote nothing since they were last looked at are not taken for its own.
  const written = db.prepare('SELECT total_changes() AS n');
  let seen = null;
  function onlyOurs(files) {
    const at = `${written.get().n} ${timesEmptied(db)} ${getTablesNow()} ${writeCount.get().data_version}`;
    const ours = !files || !seen || seen.at !== at || sameFiles(files, seen.files);
    seen = files && { at, files };
    if (ours) return;
    log('The database file was written to while cut0 had nothing to write, and not in the way databases are. All of it is checked at the next start, before anything is shown.');
    chainVerified = false;
    viewsVerified = false;
    notAsLeft();
  }
  // Keeps how the two files are now, when they are not as kept. Asked every moment (daemon.mjs); true when it did.
  function keepLeft() {
    if (closed || asLeftFrom === Infinity) return false;
    const files = filesNow(file);
    onlyOurs(files);
    const head = getHead();
    if (head.id < asLeftFrom || !files || sameFiles(files, leftFiles) || !provable()) return false;
    writeLeft(realKeyDir, hmacKey, { head, keyed: verified.keyed || head.id > verified.id, files });
    leftFiles = files;
    return true;
  }

  // The check of a start whose log is long, by several threads while this one goes on (store-parts.mjs):
  // { chain, views } as verifyChain and rebuildViews say it, or null, when those are to be asked. Nothing
  // may write meanwhile; if anything did, it is asked again in one pass.
  let made = null;
  // Tables this cut0 emptied itself, to make them in its own way, were not changed by anybody.
  const changedOf = (changed) => { const own = stale; stale = false; return own ? [] : changed; };
  let ends = null;
  async function checkParts(o = {}) {
    if (!key || file === ':memory:') return null;
    const others = writeCount.get().data_version;
    const res = await checkInParts({ db, file, key, onStep, log, made: `${file}-made`, ...o });
    if (!res) return null;
    const head = getHead();
    if (closed || writeCount.get().data_version !== others || getTablesNow() !== getTablesAt() || (!res.bad && (head.id !== res.events || head.hash !== res.head))) { clearMade(res.made); return null; }
    // The one pass says which event is not whole, from the last one on that is known to be.
    if (res.bad) { const chain = verifyChain({ after: res.bad }); return chain.ok ? null : { chain }; }
    made = res.made;
    broken = null;
    verified = { id: res.events, hash: res.head, keyed: res.keyed };
    initialDataVersion = others;
    chainVerified = true;
    return {
      chain: { ok: true, events: res.events, head: res.head, keyed: res.keyed },
      // The tables that were not as the log says are put right; the others stay as they are.
      views() {
        if (res.fill.length || res.again.length) {
          try { fillTables(db, res, tx, onStep); } catch (e) {
            if (diskFull(e)) throw e;
            log(`The tables are made again from the log in one pass: filling them in parts ended with ${e?.message ?? e}.`);
            return store.rebuildViews();
          }
          setVq(prepApply(db));
          forgetAll(db);
        }
        made = null;
        viewsVerified = true;
        cachedViewDigestsHash = res.digestHash;
        cachedViewDigestsAt = getHead().hash;
        return { changed: changedOf(res.changed) };
      },
    };
  }

  // The same check for a log that was opened as it was left (asLeft), beside everything else: of all events and
  // tables as they are now, whatever is written meanwhile. Nothing may be written until it resolves. It gives
  // { done }, a promise of { ok, events, changed }, or of null when the check could not be made or cut0 was stopped
  // before its end; and it gives null when it could not be begun, and then all is to be checked first.
  async function checkBeside(o = {}) {
    if (!asLeft) return null;
    const at = { ...getHead() };
    let up = null;
    const begun = new Promise((resolve) => { up = resolve; });
    const all = checkInParts({ db, file, key, log, threads: BESIDE, from: asLeftFrom, ...o, onPinned: (end) => { ends = end; up(true); } });
    all.catch(() => {}).then(() => up(false));
    const others = initialDataVersion;
    if (!(await begun) || getHead().id !== at.id || writeCount.get().data_version !== others) { await stopBeside(); notAsLeft(); return null; }
    const done = all.catch(() => null).then((res) => {
      const stopped = !ends;
      ends = null;
      if (closed || stopped) return null;
      // It could not be made: nothing says any more that all of it was checked, so the next start does that first.
      if (!res) { notAsLeft(); return null; }
      if (res.bad || res.head !== at.hash) { const chain = readFrom(res.bad ?? null); notAsLeft(); return { ok: chain.ok, events: chain.events, changed: [] }; }
      const changed = [...res.changed];
      if (res.fill.length || res.again.length) {
        log(`The tables were not as the log says (${[...new Set([...changed, ...res.fill, ...res.again])].join(', ')}), so they are made again from it now. Until now cut0 showed them as they were.`);
        try { store.rebuildViews(); } catch (e) {
          log(`They could not be made again now: ${e?.message ?? e}. It is done at the next start.`);
          notAsLeft();
          return { ok: !broken, events: res.events, changed };
        }
      } else {
        cachedViewDigestsHash = res.digestHash;
        cachedViewDigestsAt = res.head;
      }
      // Something else wrote meanwhile: what was read is not all that is there now.
      if (writeCount.get().data_version !== others || initialDataVersion !== others) { notAsLeft(); return { ok: !broken, events: res.events, changed }; }
      if (broken) return { ok: false, events: res.events, changed };
      chainVerified = true;
      viewsVerified = true;
      return { ok: true, events: res.events, changed };
    });
    return { done };
  }

  // The log from an event on that is known to be whole, for the one pass to name the one that is not. One the disk does
  // not give back is no other: nothing is written after it.
  function readFrom(after) {
    try { return verifyChain({ after }); } catch (e) {
      if (after) verified = after;
      const event = (after?.id ?? 0) + 1;
      const line = `the event log cannot be read from event ${event} on (${e?.message ?? e}), so cut0 writes nothing more to it. Stop cut0: cut0 doctor then says how to put it right.`;
      log(`THE LOG IS BROKEN: ${line}`);
      broken = { event, line, saves: false };
      return { ok: false, events: event - 1 };
    }
  }
  async function stopBeside() { const end = ends; ends = null; await end?.(); }

  function snapshot() { return snapshotViews(db); }
  function rebuild() {
    tx(() => { setVq(rebuildAllViews(db, q.allEvents, onStep)); hide(db); forgetAll(db); });
    viewsVerified = true;
  }
  function rebuildViews() {
    const { changed, digestHash } = rebuildViewsDiff(db, () => store.rebuild(), onStep);
    cachedViewDigestsHash = digestHash;
    cachedViewDigestsAt = getHead().hash;
    return { changed: changedOf(changed) };
  }
  function invalidateCheckpoint() {
    checkpointBlocked = true;
    notAsLeft();
    chainVerified = false;
    viewsVerified = false;
    invalidateCpFile(cpFile);
  }
  function writeCheckpoint() {
    if (closed || !hmacKey || !realKeyDir || !cpFile || file === ':memory:' || !chainVerified || !viewsVerified || checkpointBlocked) {
      return { ok: false };
    }
    if (getTablesNow() !== getTablesAt()) return { ok: false };
    const head = getHead();
    const res = writeCleanCheckpoint({
      db, file, realKeyDir, cpFile, headStmt: q.head, head, verified, hmacKey,
      initialDataVersion, cachedViewDigestsHash, cachedViewDigestsAt,
    });
    if (res.ok) {
      cachedViewDigestsHash = res.viewHash;
      cachedViewDigestsAt = head.hash;
      return { ok: true, file: res.file, head: res.head };
    }
    return { ok: false };
  }
  function close() {
    if (closed) return;
    clearMade(made);
    try { store.activity?.flush?.(); } catch { /* db closing */ }
    if (isHeadLate()) keepHead();
    if (asLeftFrom !== Infinity) onlyOurs(filesNow(file));
    const head = getHead();
    const eligible = !!hmacKey && !!realKeyDir && !!cpFile && file !== ':memory:' && chainVerified && viewsVerified && !checkpointBlocked && getTablesNow() === getTablesAt();
    const left = head.id >= asLeftFrom && provable() ? { head, keyed: verified.keyed || head.id > verified.id } : null;
    // What stands beside the database goes into it, and nothing is written after the last look at the two files.
    let files = null;
    if (left) try { if (db.prepare('PRAGMA wal_checkpoint(TRUNCATE)').get().busy === 0) files = filesNow(file); if (writeCount.get().data_version !== initialDataVersion) files = null; } catch { files = null; }
    // Kept before the whole file is read for its digest, which takes seconds with a long log: macOS ends a cut0 that
    // takes too long to stop.
    const keep = () => { try { writeLeft(realKeyDir, hmacKey, { ...left, files }); } catch { /* the next start checks all of it first */ } };
    if (files) keep();
    closed = true;
    closeWithCheckpoint({
      db, file, realKeyDir, cpFile, headStmt: q.head, head, verified, hmacKey,
      initialDataVersion, cachedViewDigestsHash, cachedViewDigestsAt, eligible,
    });
  }

  return {
    fastPath,
    isMaking: () => making,
    isBroken: () => broken,
    isAsLeft: () => asLeft && !(chainVerified && viewsVerified),
    verifiedKeyed: () => verified.keyed,
    isStale: () => stale,
    clearStale: () => { stale = false; },
    clearDigestCache: () => { cachedViewDigestsHash = null; },
    keepTables,
    verifyChain,
    checkInParts: checkParts,
    checkBeside,
    stopBeside,
    keepLeft,
    snapshot,
    rebuild,
    rebuildViews,
    invalidateCheckpoint,
    writeCheckpoint,
    close,
  };
}
