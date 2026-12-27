// Tests for Priority 2: Project format descriptor, zero false notices on current film,
// backup/scratch ignoring, preview lookup from FILM.tsv, and presence opt-in.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { tmpDir } from './helpers.mjs';
import { openStore, DAEMON } from '../src/store.mjs';
import { readEditTable } from '../src/work-folders/edit-rows.mjs';
import { nameOfList } from '../src/work-folders/edit-names.mjs';
import { createLook } from '../src/work-folders/version-file.mjs';
import { isIgnoredPath, readProjectFormat, saveProjectFormat, readFilmManifest, previewForPart, listSentFilms } from '../src/work-folders/project-format.mjs';
import { askInFile } from '../src/says-why.mjs';
import { outstanding, filmSaid } from '../src/presence.mjs';
import { createTold } from '../src/agent-loop/told.mjs';

const REAL_FILM = process.env.CUT0_REAL_FILM_DIR || '';

test('P2: FILM.tsv manifest and PIECES-v*.tsv never produce unsure false alarms', () => {
  const filmTsv = [
    'part\tfile\tframes\tstarts',
    'Intro\tfilm/renders/intro-v5j-preview.mp4\t925\t0',
    'Arc A\tfilm/renders/arc-a-v5y-preview.mp4\t3380\t925',
  ].join('\n');
  const namedFilm = nameOfList({ rel: 'film/v5/FILM.tsv', parts: ['Intro', 'Arc A'] });
  const r1 = readEditTable(filmTsv, namedFilm.named);
  assert.deepEqual(r1, { no: true }, 'FILM.tsv is recognized as a part manifest, never unsure');

  const namedPieces = nameOfList({ rel: 'film/v5/old/PIECES-v7j.tsv', parts: ['Intro', 'Arc A'] });
  assert.equal(namedPieces.named.against, true, 'PIECES-v7j.tsv is recognized as a non-edit overlay list');
  const piecesTsv = 'part\tname\trec_in\trec_out\nArc A\tbanana\t100\t150\n';
  assert.deepEqual(readEditTable(piecesTsv, namedPieces.named), { no: true }, 'PIECES-v7j.tsv never asks for fps column');
});

test('P2: says-why respects table format and never asks for JSON syntax on TSVs', () => {
  const msg = askInFile({ line: false, shots: 10, missing: [2, 3], format: 'table', reasonColumn: 'note' });
  assert.ok(msg && msg.includes('note column') && !msg.includes('"why":'), `table message should mention note column without JSON syntax: ${msg}`);
  assert.equal(askInFile({ line: false, shots: 10, missing: [], format: 'table', reasonColumn: 'note' }), 'This version gives no reason. Write it as the first line of the file, in this form: # why: <why this version: what it is for>');
  assert.equal(askInFile({ line: true, shots: 10, missing: [], format: 'table', reasonColumn: 'note' }), null, 'a table with its reason and all notes filled is asked for nothing');
});

test('P2: project format descriptor stores in cut0 log, ignores backups, and suppresses presence noise by default', () => {
  const dir = tmpDir('p2-format');
  const store = openStore(path.join(dir, 'cut0.db'));
  store.createProject(DAEMON, { id: 'p2', title: 'Format Test' });

  saveProjectFormat(store, DAEMON, 'p2', {
    manifest: { path: 'film/v5/FILM.tsv' },
    parts_dir: 'film/v5',
    fps: '24000/1001',
    reason_column: 'note',
    ignore: ['work/', 'film/v5/old/', 'exports-old/'],
  });
  const fmt = readProjectFormat(dir, store, 'p2');
  assert.equal(fmt.source, 'store');
  assert.equal(fmt.reason_column, 'note');
  assert.equal(isIgnoredPath('work/v10/FILM-v7o.tsv', fmt), true);
  assert.equal(isIgnoredPath('film/v5/old/PIECES-v7j.tsv', fmt), true);
  assert.equal(isIgnoredPath('film/v5/ARC-A.tsv', fmt), false);

  // Presence counts stay quiet by default (opt-in via presence.say = true).
  assert.deepEqual(outstanding(store, 'p2', 'b1'), []);
  assert.deepEqual(filmSaid(store, 'p2'), []);

  // Notice acknowledgement & repeat folding in told.mjs.
  const told = createTold({ db: store.db });
  told.ignore('p2', 'FILM-v7o', 'backup, ignore');
  assert.equal(told.ignored('p2', 'FILM-v7o'), 'backup, ignore');
  told.looked('lead', 's1', 'b10', 1, ['preview']);
  assert.equal(told.saidOnBranch('lead', 'b10', 'preview'), true);
  assert.equal(told.saidOnBranch('lead', 'b10', 'other'), false);
});

test('P2 real-data proof (read-only): zero false notices on real film project', { skip: !REAL_FILM || !fs.existsSync(REAL_FILM) }, () => {
  const fmt = readProjectFormat(REAL_FILM);
  const manifest = readFilmManifest(REAL_FILM, fmt);
  assert.ok(manifest, 'FILM.tsv parsed');
  assert.equal(manifest.part_count, 6);
  // Sum directly from FILM.tsv so the test tracks live edits accurately.
  const expectedFrames = fs.readFileSync(path.join(REAL_FILM, 'film/v5/FILM.tsv'), 'utf8')
    .trim().split(/\r?\n/).slice(1)
    .reduce((sum, l) => sum + Number(l.split('\t')[2] || 0), 0);
  assert.equal(manifest.total_frames, expectedFrames);
  assert.ok(Math.abs(manifest.total_duration_s - expectedFrames / (24000 / 1001)) < 0.05);

  // Every single part preview in FILM.tsv resolves on disk!
  for (const p of manifest.parts) {
    const prev = previewForPart(REAL_FILM, p.name, fmt);
    assert.ok(prev && fs.existsSync(prev), `preview for ${p.name} must resolve from FILM.tsv`);
  }

  // Walking the film project with ignore rules skips work/, old/, test/, fcp/, boards/ completely.
  const found = createLook({ ignore: (rel) => isIgnoredPath(rel, fmt) })(REAL_FILM, { all: true });
  const badPaths = [...found.lists, ...found.json].filter((x) => /^(?:work|exports-old)\/|\/(?:old|test|fcp|boards)\//.test(x.rel));
  assert.equal(badPaths.length, 0, `no backup/scratch files walked; found: ${badPaths.map((x) => x.rel).join(', ')}`);

  // Check every current part TSV in film/v5/: zero unsure notices and zero missing notes!
  const partNames = manifest.parts.map((p) => p.name);
  const falseNotices = [];
  for (const p of manifest.parts) {
    if (!p.table_file) continue;
    const rel = path.relative(REAL_FILM, p.table_file);
    const named = nameOfList({ rel, parts: partNames });
    const raw = fs.readFileSync(p.table_file, 'utf8');
    const parsed = readEditTable(raw, named.named, { rate: fmt.fps });
    if (parsed.unsure) falseNotices.push(`${rel}: ${parsed.unsure}`);
    if (parsed.edit) {
      const noWhy = parsed.edit.shots.filter((s) => !s.why).length;
      if (noWhy > 0) falseNotices.push(`${rel}: ${noWhy} shots missing note`);
    }
  }
  // Also check FILM.tsv, PIECES.tsv, LIKED.tsv, REJECTED.tsv -> none should produce unsure!
  for (const aux of ['film/v5/FILM.tsv', 'film/v5/PIECES.tsv', 'film/v5/LIKED.tsv', 'film/v5/REJECTED.tsv']) {
    const full = path.join(REAL_FILM, aux);
    if (!fs.existsSync(full)) continue;
    const named = nameOfList({ rel: aux, parts: partNames });
    const parsed = readEditTable(fs.readFileSync(full, 'utf8'), named.named, { rate: fmt.fps });
    if (parsed.unsure) falseNotices.push(`${aux}: ${parsed.unsure}`);
  }
  assert.deepEqual(falseNotices, [], `expected ZERO false notices on current film, got: ${falseNotices.join('; ')}`);

  // Sent ledger check
  const sent = listSentFilms(REAL_FILM, fmt);
  assert.ok(sent.films.length >= 40, `expected at least 40 sent films, got ${sent.films.length}`);
  assert.ok(sent.last_sent && sent.films.some((f) => f.name === sent.last_sent));
});
