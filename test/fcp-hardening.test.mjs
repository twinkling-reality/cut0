// Hardening tests for the Final Cut library reader, copy step, connector, media lookup and
// privacy rules. Synthetic databases, plists and media only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { tmpDir, startTestDaemon, request, bearer, ownerPost, mint, tool } from './helpers.mjs';
import { makeLibrary, keyedArchive, bplist, IDS } from './fcp-library.mjs';
import { openStore } from '../src/store.mjs';
import { readLibrary, toJson, pair, frac, ozmlParams, builtInEffect, MAX_ITEMS } from '../src/fcp/reader.mjs';
import { importFcp, readSide, recordsOf, copiesRoot, MAX_OBSERVATIONS, MAX_CHILD_STDOUT, CHILD_TIMEOUT_MS, CHILD_HEAP_MB } from '../src/fcp/connector.mjs';
import { createFcpWatch, MAX_WATCHES } from '../src/fcp/watch.mjs';
import { liveLibraryOf } from '../src/fcp/media-files.mjs';
import { UID } from '../src/fcp/plist.mjs';
import { parseXml, XmlError } from '../src/fcp/xml.mjs';
import { pyFloat, pyInt } from '../src/fcp/py.mjs';

class Rows {
  constructor(file) {
    this.db = new DatabaseSync(file);
    this.nextPk = this.db.prepare('SELECT coalesce(max(Z_PK), 0) AS n FROM ZCOLLECTION').get().n;
    this.nextMd = this.db.prepare('SELECT coalesce(max(Z_PK), 0) AS n FROM ZCOLLECTIONMD').get().n;
  }
  pkOf(ident) {
    return this.db.prepare('SELECT Z_PK FROM ZCOLLECTION WHERE ZIDENTIFIER = ?').get(ident).Z_PK;
  }
  obj(type, meta = {}, ident = crypto.randomUUID().toUpperCase()) {
    const pk = ++this.nextPk;
    const md = ++this.nextMd;
    this.db.prepare('INSERT INTO ZCOLLECTIONMD VALUES (?, ?)').run(md, keyedArchive(meta));
    this.db.prepare('INSERT INTO ZCOLLECTION VALUES (?, ?, NULL, ?, ?)').run(pk, type, ident, md);
    return pk;
  }
  rel(parent, name, targets) {
    const pk = ++this.nextPk;
    const md = ++this.nextMd;
    const order = targets.map((t) => this.db.prepare('SELECT ZIDENTIFIER FROM ZCOLLECTION WHERE Z_PK = ?').get(t).ZIDENTIFIER);
    this.db.prepare('INSERT INTO ZCOLLECTIONMD VALUES (?, ?)').run(md, keyedArchive({ $order: order }));
    this.db.prepare('INSERT INTO ZCOLLECTION VALUES (?, ?, ?, ?, ?)').run(pk, 'NSArray', name, crypto.randomUUID().toUpperCase(), md);
    const ins = this.db.prepare('INSERT INTO Z_3CHILDCOLLECTIONS VALUES (?, ?)');
    ins.run(parent, pk);
    for (const t of targets) ins.run(pk, t);
    return pk;
  }
  close() { this.db.close(); }
}

test('duplicate edges and diamond DAGs in anchoredItems cannot amplify placements or log events', async () => {
  assert.equal(MAX_ITEMS, 50000);
  assert.equal(MAX_OBSERVATIONS, 100000);
  assert.equal(MAX_CHILD_STDOUT, 64 * 1024 * 1024);

  const dir = tmpDir('fcp-dag-amp');
  // 1) Duplicate-edge chain of depth 18 (2^18 = 262,144 placements without rel dedupe + visited)
  const dupBundle = makeLibrary(path.join(dir, 'Dup.fcpbundle'));
  {
    const r = new Rows(path.join(dupBundle, 'Event 1', 'Project 1', 'CurrentVersion.fcpevent'));
    let parent = r.pkOf(IDS.c2);
    for (let k = 0; k < 18; k++) {
      const c = r.obj('FFAnchoredCollection', { clippedRange: '{(0s),(24000/24000s)}', anchorPair: '{(0s),(0s)}' });
      r.rel(parent, 'anchoredItems', [c, c]);
      parent = c;
    }
    r.close();
  }
  const t0 = performance.now();
  const docDup = readLibrary(dupBundle);
  assert.ok(performance.now() - t0 < 500, 'duplicate-edge chain reads quickly');
  const recDup = recordsOf(docDup);
  assert.ok(recDup.items.length < 100, `expected bounded observations, got ${recDup.items.length}`);

  // 2) Diamond DAG of depth 18 (distinct targets per rel, 2^18 paths without visited set in place)
  const dagBundle = makeLibrary(path.join(dir, 'Dag.fcpbundle'));
  {
    const r = new Rows(path.join(dagBundle, 'Event 1', 'Project 1', 'CurrentVersion.fcpevent'));
    let layer = [r.pkOf(IDS.c2)];
    for (let k = 0; k < 18; k++) {
      const a = r.obj('FFAnchoredCollection', { clippedRange: '{(0s),(24000/24000s)}', anchorPair: '{(0s),(0s)}' });
      const b = r.obj('FFAnchoredCollection', { clippedRange: '{(0s),(24000/24000s)}', anchorPair: '{(0s),(0s)}' });
      for (const p of layer) r.rel(p, 'anchoredItems', [a, b]);
      layer = [a, b];
    }
    r.close();
  }
  const t1 = performance.now();
  const docDag = readLibrary(dagBundle);
  assert.ok(performance.now() - t1 < 500, 'diamond DAG reads quickly');
  const recDag = recordsOf(docDag);
  assert.ok(recDag.items.length < 150, `expected bounded observations on DAG, got ${recDag.items.length}`);
});

test('item cap, observation cap and read-child stdout cap refuse cleanly without writing events', async () => {
  const dir = tmpDir('fcp-read-caps');
  const bundle = makeLibrary(path.join(dir, 'Many.fcpbundle'));
  {
    const r = new Rows(path.join(bundle, 'Event 1', 'Project 1', 'CurrentVersion.fcpevent'));
    const spine = r.db.prepare("SELECT Z_PK FROM ZCOLLECTION WHERE ZTYPE = 'FFAnchoredCollection'").all()
      .find((row) => row.Z_PK !== r.pkOf(IDS.c1) && row.Z_PK !== r.pkOf(IDS.c2)).Z_PK;
    const kids = [];
    for (let i = 0; i < 40; i++) {
      kids.push(r.obj('FFAnchoredGapGeneratorComponent', { clippedRange: '{(0s),(24000/24000s)}' }));
    }
    r.rel(spine, 'containedItems', kids);
    r.close();
  }
  // Item cap in readLibrary
  assert.throws(() => readLibrary(bundle, { maxItems: 20 }), /timeline items/);

  const dataDir = path.join(dir, 'data');
  fs.mkdirSync(dataDir, { mode: 0o700 });
  const store = openStore(path.join(dataDir, 'cut0.db'));
  try {
    const before = store.db.prepare('SELECT count(*) AS n FROM events').get().n;
    // Item cap via importFcp
    await assert.rejects(
      importFcp({ store, project: 'p1', source: { bundle }, dataDir, child: false, maxItems: 20 }),
      (e) => e.name === 'Refusal' && e.status === 422 && /timeline items/.test(e.message),
    );
    assert.equal(store.db.prepare('SELECT count(*) AS n FROM events').get().n, before);

    // Observation cap via importFcp
    await assert.rejects(
      importFcp({ store, project: 'p1', source: { bundle }, dataDir, child: false, maxObservations: 10 }),
      (e) => e.name === 'Refusal' && e.status === 422 && /observations/.test(e.message),
    );
    assert.equal(store.db.prepare('SELECT count(*) AS n FROM events').get().n, before);

    // Child stdout cap via importFcp with child: true
    await assert.rejects(
      importFcp({ store, project: 'p1', source: { bundle }, dataDir, child: true, maxStdoutBytes: 512 }),
      (e) => e.name === 'Refusal' && e.status === 422 && /output/.test(e.message),
    );
    assert.equal(store.db.prepare('SELECT count(*) AS n FROM events').get().n, before);
  } finally {
    store.close();
  }
});

test('SQLite views and triggers in library databases are refused before any query runs', () => {
  const dir = tmpDir('fcp-sql-schema');
  // Recursive CTE view that would hang if queried
  const viewBundle = makeLibrary(path.join(dir, 'View.fcpbundle'));
  {
    const db = new DatabaseSync(path.join(viewBundle, 'CurrentVersion.flexolibrary'));
    db.exec(`DROP TABLE ZCATALOGROOTMD;
      CREATE VIEW ZCATALOGROOTMD AS WITH RECURSIVE c(x) AS (SELECT 1 UNION ALL SELECT x + 1 FROM c) SELECT NULL AS ZDICTIONARYDATA FROM c WHERE x < 0;`);
    db.close();
  }
  const t0 = performance.now();
  assert.throws(() => readLibrary(viewBundle), /view/);
  assert.ok(performance.now() - t0 < 200, 'recursive CTE view refused immediately');

  // Trigger in event database
  const trigBundle = makeLibrary(path.join(dir, 'Trig.fcpbundle'));
  {
    const db = new DatabaseSync(path.join(trigBundle, 'Event 1', 'CurrentVersion.fcpevent'));
    db.exec('CREATE TRIGGER t_bad AFTER INSERT ON ZCOLLECTION BEGIN SELECT 1; END;');
    db.close();
  }
  assert.throws(() => readLibrary(trigBundle), /trigger/);

  // Virtual table declared with a tab between CREATE and VIRTUAL is refused via pragma_table_list
  const vtabBundle = makeLibrary(path.join(dir, 'Vtab.fcpbundle'));
  {
    const db = new DatabaseSync(path.join(vtabBundle, 'CurrentVersion.flexolibrary'));
    db.exec('CREATE\tVIRTUAL TABLE ZVT_TAB USING fts5(x);');
    db.close();
  }
  assert.throws(() => readLibrary(vtabBundle), /virtual table/);

  // Generated VIRTUAL and STORED columns are refused via pragma_table_xinfo before any query runs
  const genVirtBundle = makeLibrary(path.join(dir, 'GenVirt.fcpbundle'));
  {
    const db = new DatabaseSync(path.join(genVirtBundle, 'CurrentVersion.flexolibrary'));
    db.exec('CREATE TABLE ZEVIL_GEN (id INTEGER PRIMARY KEY, bomb BLOB GENERATED ALWAYS AS (zeroblob(1000000000)) VIRTUAL);');
    db.close();
  }
  const tGen = performance.now();
  assert.throws(() => readLibrary(genVirtBundle), /generated column/);
  assert.ok(performance.now() - tGen < 200, 'generated VIRTUAL column refused immediately');

  const genStoredBundle = makeLibrary(path.join(dir, 'GenStored.fcpbundle'));
  {
    const db = new DatabaseSync(path.join(genStoredBundle, 'Event 1', 'CurrentVersion.fcpevent'));
    db.exec('CREATE TABLE ZEVIL_STORED (id INTEGER PRIMARY KEY, x INT, y INT GENERATED ALWAYS AS (x + 1) STORED);');
    db.close();
  }
  assert.throws(() => readLibrary(genStoredBundle), /generated column/);
});

test('pair(), frac(), pyFloat() and pyInt() are linear on 480,000-character adversarial strings', () => {
  const N = 160000;
  const advPair1 = '{(' + '),('.repeat(N) + 'x';
  const advPair2 = '{(' + '),('.repeat(N) + ')}';
  const advFrac = 's'.repeat(480000) + 'x';
  const advWs = 'x' + ' '.repeat(480000) + 'y';
  assert.ok(advPair1.length >= 480000);

  const t0 = performance.now();
  assert.equal(pair(advPair1), null);
  assert.deepEqual(pair(advPair2), [null, null]);
  assert.equal(frac(advFrac), null);
  assert.equal(pyFloat(advWs), null);
  assert.equal(pyInt(advWs), null);
  const dt = performance.now() - t0;
  assert.ok(dt < 50, `expected linear parsing (< 50 ms), took ${dt.toFixed(1)} ms`);
});

test('read child enforces timeout, heap cap and rejects cyclic NSKeyedArchiver archives without leftover copies', async () => {
  assert.equal(CHILD_HEAP_MB, 512);
  assert.equal(CHILD_TIMEOUT_MS, 60000);

  const dir = tmpDir('fcp-read-child');
  const dataDir = path.join(dir, 'data');
  fs.mkdirSync(dataDir, { mode: 0o700 });
  const store = openStore(path.join(dataDir, 'cut0.db'));
  try {
    // 1) Self-referencing NSArray inside FFAsset ZCOLLECTIONMD
    const dagBundle = makeLibrary(path.join(dir, 'DagNska.fcpbundle'));
    {
      const keys = ['mediaIdentifier', 'mediaRange', 'uttype', 'hasVideo', 'rotationDegrees'];
      const objects = ['$null',
        new Map([['NS.keys', keys.map((_, i) => new UID(3 + i))], ['NS.objects', [8, 9, 10, 11, 12].map((i) => new UID(i))], ['$class', new UID(2)]]),
        new Map([['$classname', 'NSDictionary'], ['$classes', ['NSDictionary', 'NSObject']]]),
        ...keys,
        IDS.m1, '{(0s),(24000/24000s)}', 'public.mpeg-4', true,
        new Map([['NS.objects', [new UID(12), new UID(12)]], ['$class', new UID(13)]]),
        new Map([['$classname', 'NSArray'], ['$classes', ['NSArray', 'NSObject']]])];
      const blob = bplist(new Map([['$version', 100000], ['$archiver', 'NSKeyedArchiver'], ['$top', new Map([['root', new UID(1)]])], ['$objects', objects]]));
      const db = new DatabaseSync(path.join(dagBundle, 'Event 1', 'CurrentVersion.fcpevent'));
      const md = db.prepare("SELECT ZMETADATA FROM ZCOLLECTION WHERE ZTYPE = 'FFAsset' ORDER BY Z_PK LIMIT 1").get().ZMETADATA;
      db.prepare('UPDATE ZCOLLECTIONMD SET ZDICTIONARYDATA = ? WHERE Z_PK = ?').run(blob, md);
      db.close();
    }
    const t0 = performance.now();
    await assert.rejects(
      importFcp({ store, project: 'p1', source: { bundle: dagBundle }, dataDir, child: true }),
      (e) => e.name === 'Refusal' && e.status === 422 && /cyclic|archive/i.test(e.message),
    );
    assert.ok(performance.now() - t0 < 5000, 'cyclic NSKeyedArchiver archive refused quickly');

    // 2) Child timeout kills the child cleanly and refuses without hanging
    const backupsRoot = path.join(dir, 'Backups');
    makeLibrary(path.join(backupsRoot, 'Lib', '20260101_1000_UTC.fcpbundle'), { backupDate: '2026-01-01T10:00:00Z' });
    const t1 = performance.now();
    await assert.rejects(
      importFcp({ store, project: 'p1', source: { backups: { root: backupsRoot, library: 'Lib' } }, dataDir, child: true, wait: { quiet: 30, settle: 5, max: 60 }, timeoutMs: 250 }),
      (e) => e.name === 'Refusal' && /timed out/i.test(e.message),
    );
    assert.ok(performance.now() - t1 < 5000, 'read child killed promptly on timeout');
    const copies = fs.existsSync(copiesRoot(dataDir)) ? fs.readdirSync(copiesRoot(dataDir)).filter((f) => !f.startsWith('.')) : [];
    assert.deepEqual(copies, [], 'no leftover copies after refused or timed-out read');
  } finally {
    store.close();
  }
});

test('deeply nested OZML returns unparsed marker without throwing RangeError', () => {
  const deep = Buffer.from(`<?xml version="1.0"?><scene>${'<parameter name="p">'.repeat(100000)}${'</parameter>'.repeat(100000)}</scene>`);
  assert.throws(() => parseXml(deep.toString('utf8')), (e) => e instanceof XmlError && !(e instanceof RangeError));
  const t0 = performance.now();
  assert.deepEqual(ozmlParams(deep), [{ param: '?', error: 'unparsed' }]);
  assert.ok(performance.now() - t0 < 200, 'deep OZML handled quickly');
});

test('non-string libraryID, failed readSide, symlinked copy source, watch cap and media cache pruning', async () => {
  assert.equal(MAX_WATCHES, 32);
  const dir = tmpDir('fcp-copy-guards');

  // 1) Non-string libraryID does not crash or leave orphan copies
  const oddBundle = makeLibrary(path.join(dir, 'Odd.fcpbundle'));
  fs.writeFileSync(path.join(oddBundle, 'Settings.plist'), '<?xml version="1.0"?><plist version="1.0"><dict><key>libraryID</key><integer>5</integer></dict></plist>');
  const root = path.join(dir, 'fcp-copies');
  const rOdd = await readSide({ source: { bundle: oddBundle }, root, project: 'p1' });
  assert.equal(typeof rOdd.libraryID, 'string');
  assert.ok(rOdd.libraryID.length > 0 && rOdd.libraryID !== '5');

  // 2) Failed readSide (corrupt database after clean copy) removes its copy in finally
  const broken = makeLibrary(path.join(dir, 'Broken.fcpbundle'));
  {
    const db = new DatabaseSync(path.join(broken, 'CurrentVersion.flexolibrary'));
    db.exec('CREATE TRIGGER t_fail AFTER INSERT ON ZCOLLECTION BEGIN SELECT 1; END;');
    db.close();
  }
  const root2 = path.join(dir, 'fcp-copies-2');
  await assert.rejects(readSide({ source: { bundle: broken }, root: root2, project: 'p1' }), (e) => e.name === 'Refusal' && /trigger/.test(e.message));
  const left = fs.existsSync(root2) ? fs.readdirSync(root2).filter((f) => !f.startsWith('.')) : [];
  assert.deepEqual(left, [], 'failed readSide leaves zero copies behind');

  // 3) Symlinked CurrentVersion.flexolibrary inside a copy source is refused
  const copySrc = makeLibrary(path.join(dir, 'CopySrc'));
  const targetDb = path.join(dir, 'Target.flexolibrary');
  fs.renameSync(path.join(copySrc, 'CurrentVersion.flexolibrary'), targetDb);
  fs.symlinkSync(targetDb, path.join(copySrc, 'CurrentVersion.flexolibrary'));
  assert.throws(() => readLibrary(copySrc), /symbolic link/);
  await assert.rejects(readSide({ source: { copy: copySrc }, root: root2 }), (e) => e.name === 'Refusal' && /symbolic link|regular file/i.test(e.message));

  // 4) Symlinked event database inside a copy source is refused
  const copyEv = makeLibrary(path.join(dir, 'CopyEv'));
  const targetEv = path.join(dir, 'Target.fcpevent');
  fs.renameSync(path.join(copyEv, 'Event 1', 'CurrentVersion.fcpevent'), targetEv);
  fs.symlinkSync(targetEv, path.join(copyEv, 'Event 1', 'CurrentVersion.fcpevent'));
  assert.throws(() => readLibrary(copyEv), /symbolic link|outside/);

  // 5) Active watches are capped at MAX_WATCHES
  const watchData = path.join(dir, 'watch-data');
  fs.mkdirSync(watchData, { mode: 0o700 });
  const w = createFcpWatch({ store: { db: new DatabaseSync(':memory:'), enqueueJob: () => ({ id: 'j1' }) }, dataDir: watchData });
  for (let i = 0; i < MAX_WATCHES; i++) w.set({ project: `p${i}` });
  assert.throws(() => w.set({ project: 'p-extra' }), (e) => e.name === 'Refusal' && e.status === 422 && /watches/.test(e.message));
  // Updating an existing watch or turning one off still succeeds
  assert.equal(w.set({ project: 'p0', on: false }).off, true);
  assert.equal(w.set({ project: 'p-extra' }).project, 'p-extra');
});

test('hostile originalURL in __BackupInfo.plist and symlinks inside copy, bundle or backups are never followed outside the bundle', async () => {
  const dir = tmpDir('fcp-media-bounds');
  const secretRoot = path.join(dir, 'victim-home');
  fs.mkdirSync(path.join(secretRoot, '.ssh'), { recursive: true });
  const secretFile = path.join(secretRoot, '.ssh', 'id_ed25519');
  fs.writeFileSync(secretFile, 'SYNTHETIC SECRET KEY 0123456789\n', { mode: 0o600 });

  // Hostile copy naming secretRoot in __BackupInfo.plist originalURL
  const copy = makeLibrary(path.join(dir, 'HostileCopy'), { backupDate: '2026-12-01T10:00:00Z', originalURL: `${pathToFileURL(secretRoot).href}/` });
  fs.renameSync(path.join(copy, 'Event 1'), path.join(copy, '.ssh'));
  {
    const lib = new Rows(path.join(copy, 'CurrentVersion.flexolibrary'));
    const ev = lib.db.prepare("SELECT Z_PK, ZMETADATA FROM ZCOLLECTION WHERE ZTYPE = 'FFEventRecord'").get();
    lib.db.prepare('UPDATE ZCOLLECTIONMD SET ZDICTIONARYDATA = ? WHERE Z_PK = ?').run(
      keyedArchive({ metadata: { 'FFLibraryItem.identifier': IDS.event }, relativePath: '.ssh' }),
      ev.ZMETADATA,
    );
    lib.close();
  }
  {
    const evdb = new Rows(path.join(copy, '.ssh', 'CurrentVersion.fcpevent'));
    const assetPk = evdb.db.prepare("SELECT Z_PK FROM ZCOLLECTION WHERE ZTYPE = 'FFAsset' ORDER BY Z_PK LIMIT 1").get().Z_PK;
    const rep = evdb.obj('FFMediaRep', { projectRelativePath: 'id_ed25519', repType: 'original-media' });
    evdb.rel(assetPk, 'originalMediaRep', [rep]);
    evdb.close();
  }

  // liveLibraryOf must ignore __BackupInfo.plist originalURL
  assert.equal(liveLibraryOf(copy), null);
  const r = await readSide({ source: { copy }, root: path.join(dir, 'fcp-copies') });
  assert.equal(r.counts.found, 0, 'secret file outside copy must never be found or hashed');
  assert.equal(r.counts.hashed, 0);
  const { items } = recordsOf(r.doc, { files: r.ids });
  assert.equal(items.find((i) => i.name === 'fcp.file'), undefined, 'no fcp.file oracle record');

  // Symlink planted inside { copy } pointing at secretFile is never followed
  fs.symlinkSync(secretFile, path.join(copy, '.ssh', 'id_ed25519'));
  const rSym = await readSide({ source: { copy }, root: path.join(dir, 'fcp-copies-sym') });
  assert.equal(rSym.counts.found, 0, 'symlink inside copy source must not escape copy folder');
  assert.equal(rSym.counts.hashed, 0);

  // Symlinks planted inside { bundle } (both in Original Media/ and directly under Event 1/) are never followed
  const makeHostileSymlinkBundle = (dest) => {
    const b = makeLibrary(dest, { backupDate: '2026-12-01T10:00:00Z' });
    fs.symlinkSync(secretFile, path.join(b, 'Event 1', 'Original Media', 'stolen.mov'));
    fs.symlinkSync(secretFile, path.join(b, 'Event 1', 'direct_stolen'));
    const evdb = new Rows(path.join(b, 'Event 1', 'CurrentVersion.fcpevent'));
    const assets = evdb.db.prepare("SELECT Z_PK FROM ZCOLLECTION WHERE ZTYPE = 'FFAsset' ORDER BY Z_PK").all();
    const rep1 = evdb.obj('FFMediaRep', { projectRelativePath: 'Original Media/stolen.mov', repType: 'original-media' });
    const rep2 = evdb.obj('FFMediaRep', { projectRelativePath: 'direct_stolen', repType: 'original-media' });
    evdb.rel(assets[0].Z_PK, 'originalMediaRep', [rep1]);
    evdb.rel(assets[1].Z_PK, 'originalMediaRep', [rep2]);
    evdb.close();
    return b;
  };
  const hostileBundle = makeHostileSymlinkBundle(path.join(dir, 'HostileBundle.fcpbundle'));
  const rBundle = await readSide({ source: { bundle: hostileBundle }, root: path.join(dir, 'fcp-copies-bundle') });
  assert.equal(rBundle.counts.found, 0, 'symlinks inside bundle source must never be followed');
  assert.equal(rBundle.counts.hashed, 0);

  // Intermediate directory symlink Event 1/Original Media -> secretRoot/.ssh inside { bundle } is never followed
  const hostileDirBundle = makeLibrary(path.join(dir, 'HostileDir.fcpbundle'));
  fs.rmSync(path.join(hostileDirBundle, 'Event 1', 'Original Media'), { recursive: true, force: true });
  fs.symlinkSync(path.join(secretRoot, '.ssh'), path.join(hostileDirBundle, 'Event 1', 'Original Media'));
  {
    const evdb = new Rows(path.join(hostileDirBundle, 'Event 1', 'CurrentVersion.fcpevent'));
    const assetPk = evdb.db.prepare("SELECT Z_PK FROM ZCOLLECTION WHERE ZTYPE = 'FFAsset' ORDER BY Z_PK LIMIT 1").get().Z_PK;
    const rep = evdb.obj('FFMediaRep', { projectRelativePath: 'Original Media/id_ed25519', repType: 'original-media' });
    evdb.rel(assetPk, 'originalMediaRep', [rep]);
    evdb.close();
  }
  const rDirBundle = await readSide({ source: { bundle: hostileDirBundle }, root: path.join(dir, 'fcp-copies-dir') });
  assert.equal(rDirBundle.counts.found, 0, 'directory symlink inside bundle must never be followed');
  assert.equal(rDirBundle.counts.hashed, 0);

  // Symlinks planted inside { backups } (both in Original Media/ and directly under Event 1/) are never followed
  const backupsRoot = path.join(dir, 'HostileBackups');
  makeHostileSymlinkBundle(path.join(backupsRoot, 'Lib', '20261201_1000_UTC.fcpbundle'));
  const rBackup = await readSide({
    source: { backups: { root: backupsRoot, library: 'Lib' } },
    root: path.join(dir, 'fcp-copies-backup'),
    wait: { quiet: 0, settle: 0 },
  });
  assert.equal(rBackup.counts.found, 0, 'symlinks inside backups source must never be followed');
  assert.equal(rBackup.counts.hashed, 0);
});

test('owner-chosen template file names, effect display names and custom parameter names stay out of class D observations', async () => {
  // 1) builtInEffect rejects generic entity names and custom Motion paths that reuse built-in leaf names
  assert.equal(builtInEffect('FFEffect'), false);
  assert.equal(builtInEffect('FFMotionEffect'), false);
  assert.equal(builtInEffect(null), false);
  assert.equal(builtInEffect('.../Titles.localized/Blur.localized/Secret Client.localized/Basic Title.moti'), false);
  assert.equal(builtInEffect('.../SecretRoot.localized/Basic Title.localized/Basic Title.moti'), false);
  assert.equal(builtInEffect('.../Titles.localized/Secret Client.localized/Basic Title.moti'), false);
  assert.equal(builtInEffect('.../Titles.localized/Blur.localized/Nested/Basic Title.localized/Basic Title.moti'), false);
  assert.equal(builtInEffect('.../Titles.localized/Basic Title.localized/Basic Title.moti'), true);
  assert.equal(builtInEffect('.../Titles.localized/Bumper:Opener.localized/Basic Title.localized/Basic Title.moti'), true);
  assert.equal(builtInEffect('.../Generators.localized/Solids.localized/Custom.localized/Custom.motn'), true);

  const dir = tmpDir('fcp-template-names');
  const bundle = makeLibrary(path.join(dir, 'CustomTemplates.fcpbundle'));
  const paramOzml = Buffer.from('<?xml version="1.0"?><ozml><parameter name="Secret Client Slider"><curve value="42" default="0"/></parameter></ozml>');
  const effectParamOzml = Buffer.from('<?xml version="1.0"?><ozml><parameter name="Secret Effect Param"><curve value="7" default="0"/></parameter></ozml>');
  // Custom Motion templates under .../, missing effectID, spoofed built-in leaf path, and custom parameter names
  {
    const p = new Rows(path.join(bundle, 'Event 1', 'Project 1', 'CurrentVersion.fcpevent'));
    for (const r of p.db.prepare("SELECT Z_PK, ZMETADATA, ZTYPE FROM ZCOLLECTION WHERE ZTYPE IN ('FFMotionEffect', 'FFEffect')").all()) {
      const meta = r.ZTYPE === 'FFMotionEffect'
        ? { effectID: '.../Titles.localized/Jane Doe Wedding.localized/Jane and John Names.localized/Jane and John Names.moti', displayName: 'Jane and John Names', effectType: 'effect.video.title' }
        : { effectID: '.../Effects.localized/Acme Corp Looks.localized/Acme Q3 Grade.localized/Acme Q3 Grade.moef', displayName: 'Acme Q3 Grade', effectType: 'effect.video.filter' };
      p.db.prepare('UPDATE ZCOLLECTIONMD SET ZDICTIONARYDATA = ? WHERE Z_PK = ?').run(keyedArchive(meta), r.ZMETADATA);
      if (r.ZTYPE === 'FFMotionEffect') {
        const valPk = p.obj('FFMotionEffectValue', { key: '9999/10003/1/1', data: paramOzml });
        p.rel(r.Z_PK, 'effectValues', [valPk]);
      }
    }
    const c1 = p.pkOf(IDS.c1);
    const builtin = p.obj('FFEffect', { effectID: 'FxPlug:GAUSSIAN-BLUR-TEST', displayName: 'Gaussian Blur', effectType: 'effect.video.filter' });
    // Missing effectID fallback must NOT inherit 'FFEffect' / 'FFMotionEffect' as built-in
    const missingIdFx = p.obj('FFEffect', { displayName: 'Missing ID Secret Look', effectType: 'effect.video.filter', channelData: effectParamOzml });
    // Custom Motion path reusing a built-in leaf name ('Basic Title.moti') under an owner folder
    const spoofedLeafFx = p.obj('FFMotionEffect', {
      effectID: '.../Titles.localized/Blur.localized/Secret Client.localized/Basic Title.moti',
      displayName: 'Spoofed Leaf Secret',
      effectType: 'effect.video.filter',
    });
    const spoofValPk = p.obj('FFMotionEffectValue', { key: '9999/10004/1/1', data: effectParamOzml });
    p.rel(spoofedLeafFx, 'effectValues', [spoofValPk]);
    const stack = p.obj('FFEffectStack', {});
    p.rel(stack, 'effects', [builtin, missingIdFx, spoofedLeafFx]);
    p.rel(c1, 'effectStack', [stack]);
    p.close();
  }

  const SECRET_RE = /Jane|John|Wedding|Acme|Q3 Grade|Missing ID Secret|Spoofed Leaf|Secret Client|Secret Effect Param/;

  // With keepNames: false, custom names and parameter names must NOT appear anywhere in doc or records
  const docOff = JSON.parse(toJson(readLibrary(bundle, { keepNames: false })));
  const recOff = recordsOf(docOff, { keepNames: false });
  const textOff = JSON.stringify(docOff) + JSON.stringify(recOff);
  assert.ok(!SECRET_RE.test(textOff), `custom template/effect/param name leaked with keepNames off: ${textOff}`);
  assert.ok(recOff.items.some((o) => o.name === 'fcp.effect' && o.value.name === 'Gaussian Blur' && (o.class ?? 'D') === 'D'), 'built-in Gaussian Blur stays class D');
  assert.ok(!recOff.items.some((o) => o.class === 'P'));

  // With keepNames: true, custom names appear ONLY in class P fcp.name, and custom parameter names never enter class D
  const docOn = JSON.parse(toJson(readLibrary(bundle, { keepNames: true })));
  const recOn = recordsOf(docOn, { keepNames: true });
  const classDText = JSON.stringify(recOn.items.filter((o) => (o.class ?? 'D') === 'D'));
  assert.ok(!SECRET_RE.test(classDText), `custom names or params must not enter class D observations: ${classDText}`);
  const classP = recOn.items.filter((o) => o.class === 'P' && o.name === 'fcp.name');
  assert.ok(classP.some((o) => o.text === 'Jane and John Names'), 'custom title template emitted as class P fcp.name');
  assert.ok(classP.some((o) => o.text === 'Acme Q3 Grade'), 'custom effect emitted as class P fcp.name');
  assert.ok(classP.some((o) => o.text === 'Missing ID Secret Look'), 'missing-effectID custom effect emitted as class P fcp.name');
  assert.ok(classP.some((o) => o.text === 'Spoofed Leaf Secret'), 'spoofed-leaf custom template emitted as class P fcp.name');

  // Toggle flow: share.private ON -> import -> share.private OFF -> agent read/find through door sees zero custom names or param names
  const d = await startTestDaemon('fcp-private-toggle');
  try {
    const first = await request(`http://127.0.0.1:${d.port}/api/import/fcp`, { method: 'POST', headers: bearer(d.leadToken), body: { project: 'p-priv', bundle } });
    assert.equal(first.status, 201, first.text);
    assert.equal((await ownerPost(d, 'setting', { project: 'p-priv', name: 'share.private', value: true })).status, 201);
    const second = await request(`http://127.0.0.1:${d.port}/api/import/fcp`, { method: 'POST', headers: bearer(d.leadToken), body: { project: 'p-priv', bundle } });
    assert.equal(second.status, 201, second.text);
    assert.equal((await ownerPost(d, 'setting', { project: 'p-priv', name: 'share.private', value: false })).status, 201);

    const lane = await mint(d, 'lane-priv', ['read']);
    for (const q of ['Secret Client Slider', 'Secret Effect Param', 'Jane and John Names', 'Acme Q3 Grade', 'Missing ID Secret Look', 'Spoofed Leaf Secret']) {
      const found = await tool(d, lane, 'find', { project: 'p-priv', text: q });
      assert.equal(found.status, 200);
      assert.equal([...found.json.items, ...(found.json.records ?? [])].filter((x) => x.type !== 'concept').length, 0, `agent find must not return ${q} once share.private is off`);
    }
    const seqAsset = d.store.listAssets('p-priv').find((a) => a.type === 'sequence');
    const readRes = await tool(d, lane, 'read', { uri: `cut0://asset/${seqAsset.id}` });
    assert.equal(readRes.status, 200);
    assert.ok(!SECRET_RE.test(readRes.text), `agent read leaked custom names/params after share.private toggled off: ${readRes.text}`);

    // Verify class D observations in store preserved numeric values while redacting custom param names to null
    const classD = d.store.listObservations({ project: 'p-priv', full: true }).filter((o) => (o.class ?? 'D') === 'D');
    assert.ok(!SECRET_RE.test(JSON.stringify(classD)), `leaked into class D observations: ${JSON.stringify(classD)}`);
    const titleObs = classD.find((o) => o.name === 'fcp.title');
    assert.ok(titleObs?.value?.values?.length > 0 && titleObs.value.values.every((v) => v.param === null), `expected redacted title values: ${JSON.stringify(titleObs?.value)}`);
    const customFxObs = classD.filter((o) => o.name === 'fcp.effect' && o.value?.name === null);
    assert.ok(customFxObs.length >= 2, 'custom effects present with redacted name');
    for (const o of customFxObs) {
      for (const p of [...(o.value.params ?? []), ...(o.value.values ?? [])]) assert.equal(p.param, null);
    }
  } finally {
    await d.stop();
  }
});

test('custom transition emits a single class P fcp.name (of: transition) without duplicate of: effect', () => {
  const doc = {
    library: { libraryID: 'LIB-TRANS' },
    assets: [],
    projects: [{
      id: 'P-TR', name: 'TransProj', event: 'Ev', durationR: '4s', duration: 96, frameDuration: '1/24s', fps: 24, frameSize: [320, 180],
      timeline: [{
        kind: 'transition', id: 'tr1', lane: 0, startR: '1s', durationR: '1s',
        effects: [{ key: 'k1', ref: 'user-effect', id: 'id1', name: 'My Custom Whip', type: 'effect.video.transition', own: true }],
      }],
    }],
  };
  const rec = recordsOf(doc, { keepNames: true });
  const trNames = rec.items.filter((o) => o.name === 'fcp.name' && o.text === 'My Custom Whip');
  assert.equal(trNames.length, 1, `expected 1 class P fcp.name for custom transition, got ${JSON.stringify(trNames)}`);
  assert.equal(trNames[0].value.of, 'transition');
  assert.equal(trNames[0].class, 'P');
});




