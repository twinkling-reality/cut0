// Tests for Priority 4: Compare against last sent film, new/carried/fixed classification,
// declared-change contract (film.py), and real-data
// proof comparing film-v7p vs film-v7o.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { tmpDir, makeMedia } from './helpers.mjs';
import { openStore, DAEMON } from '../src/store.mjs';
import { diffMeasurements, compareSentFilms } from '../src/sent-compare.mjs';
import { readProjectFormat, readFilmManifest } from '../src/work-folders/project-format.mjs';

const REAL_FILM = process.env.CUT0_REAL_FILM_DIR || '';

test('P4: diffMeasurements classifies new, carried, and fixed items cleanly', () => {
  const prev = [
    { check: 'join_level_jump', at_s: 12.5, detail: { join_kind: 'audio', from_asset: 'a1', to_asset: 'a2', abs_delta_lu: 15, delta_lu: -15 } },
    { check: 'duplicate_footage', at_s: 40, asset: 'a3', overlap: { in_s: 1, out_s: 3, duration_s: 2 } },
  ];
  const cur = [
    // Same 15 dB jump carried from previous sent film
    { check: 'join_level_jump', at_s: 12.6, detail: { join_kind: 'audio', from_asset: 'a1', to_asset: 'a2', abs_delta_lu: 15, delta_lu: -15 } },
    // One brand-new jump
    { check: 'join_level_jump', at_s: 88.0, detail: { join_kind: 'song', from_asset: 'a4', to_asset: 'a5', abs_delta_lu: 14, delta_lu: 14 } },
  ];
  const d = diffMeasurements(prev, cur);
  assert.equal(d.counts.carried, 1, 'carried 15 dB jump is marked carried, not new');
  assert.equal(d.counts.new, 1, 'new 14 dB jump is marked new');
  assert.equal(d.counts.fixed, 1, 'removed duplicate is marked fixed');
  assert.equal(d.new[0].at_s, 88.0);
});

test('P4 real-data proof (read-only): film-v7p vs film-v7o reports ONLY the sleep clip at 1:17 and the 3 credits photo changes', { skip: !REAL_FILM || !fs.existsSync(REAL_FILM) }, () => {
  const dir = tmpDir('p4-real');
  const store = openStore(path.join(dir, 'cut0.db'));
  store.createProject(DAEMON, { id: 'film', title: 'NZ Trip Film' });

  const fmt = readProjectFormat(REAL_FILM);
  const manifest = readFilmManifest(REAL_FILM, fmt);
  const v7oDir = path.join(REAL_FILM, 'film/v5/sent/film-v7o');
  const v7pDir = path.join(REAL_FILM, 'film/v5/sent/film-v7p');
  const v9k = path.join(REAL_FILM, 'film/renders/credits-wall/table-prints-v9k.json');
  const v9m = path.join(REAL_FILM, 'film/renders/credits-wall/table-prints-v9m.json');

  // 1. Compare with declared ranges covering ARC-A 931..1012 + credits_photos -> declared_ok = true!
  const cmp = compareSentFilms({
    prevDir: v7oDir,
    curDir: v7pDir,
    prevName: 'film-v7o',
    curName: 'film-v7p',
    manifest,
    prevCreditsPrints: v9k,
    curCreditsPrints: v9m,
    declared: [
      { part: 'Arc A', from_frame: 931, to_frame: 1012, note: 'sleep clip at 1:17' },
      { kind: 'credits_photos', note: '3 credits table photo swaps' },
    ],
    store,
    project: 'film',
    markSent: true,
    told: 'Added sleep clip at 1:17 in Arc A and swapped 3 credits table photos.',
  });

  // Shot changes: ONLY Arc A SL (new sleep clip at 1:17) and C1 (shortened to make room)!
  assert.equal(cmp.counts.shot_changes, 2, `expected exactly 2 shot changes (SL new + C1 shorter), got: ${JSON.stringify(cmp.shot_changes)}`);
  const sl = cmp.shot_changes.find((c) => c.row === 'SL');
  const c1 = cmp.shot_changes.find((c) => c.row === 'C1');
  assert.ok(sl && sl.change === 'new' && sl.part === 'Arc A' && sl.clock === '1:17', `expected SL new at 1:17, got ${JSON.stringify(sl)}`);
  assert.ok(c1 && c1.change === 'shorter' && c1.part === 'Arc A');

  // Credits photo changes: ONLY slots 11, 56, 100!
  assert.equal(cmp.counts.credits_photo_changes, 3);
  assert.deepEqual(cmp.credits_photo_changes.map((c) => c.slot), [11, 56, 100]);

  // Zero new repeats!
  assert.equal(cmp.measurements_diff.repeats.counts.new, 0);

  // Declared-change contract passed & sent record persisted with --told!
  assert.equal(cmp.declared_ok, true);
  assert.equal(cmp.undeclared_changes.length, 0);
  assert.equal(cmp.sent?.name, 'film-v7p');
  assert.match(cmp.sent?.told ?? '', /sleep clip at 1:17/);

  // 2. Sneaky edit test: omit ARC-A declaration -> declared_ok MUST fail and catch SL + C1!
  const sneaky = compareSentFilms({
    prevDir: v7oDir,
    curDir: v7pDir,
    prevName: 'film-v7o',
    curName: 'film-v7p',
    manifest,
    prevCreditsPrints: v9k,
    curCreditsPrints: v9m,
    declared: [{ kind: 'credits_photos' }],
  });
  assert.equal(sneaky.declared_ok, false, 'undeclared change outside declared ranges must fail');
  assert.equal(sneaky.undeclared_changes.length, 2);
});
