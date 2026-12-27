// Tests for Priority 1: cut0 measures neutrally; only the owner's standing rules judge.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { tmpDir } from './helpers.mjs';
import { openStore, OWNER, DAEMON, agentActor, extractorActor } from '../src/store.mjs';
import { continuityOf } from '../src/continuity.mjs';
import { reviewVersion } from '../src/critic.mjs';
import { checkEditTables } from '../src/edit-table.mjs';
import { findRepeats } from '../src/repeat-finder.mjs';
import { evaluateMeasurements } from '../src/continuity/rules.mjs';
import { checkDraft } from '../src/learning.mjs';

const OWNER_READER = { owner: true, seen: () => true, shown: () => true };

function addOwnerCheck(store, project, input) {
  const payload = checkDraft(store.db, project, input);
  const [ev] = store.appendEvents([{ env: { ...OWNER, project, ref: (id) => `q${id}`, class: 'D' }, kind: 'check', payload }]);
  return { id: ev.ref, event: ev.id };
}

test('P1: zero owner rules -> neutral measurements and suggestions only, zero findings and critic passes', () => {
  const dir = tmpDir('p1-zero-rules');
  const store = openStore(path.join(dir, 'cut0.db'));
  store.createProject(DAEMON, { id: 'p1', title: 'P1 Film' });
  const probe = extractorActor('probe', 'ffprobe', 'test');
  const aid = 'a1111111111111111';
  store.recordAsset(probe, 'p1', { id: aid, path: path.join(dir, 'clip.mov'), type: 'video', probe: { duration: 10, rate: '24', width: 1920, height: 1080 } });

  // Duplicate range [0,2] twice in one branch.
  const b = store.addBranch(agentActor('lead'), 'p1', {
    scene: 'film',
    label: 'dup-test',
    rationale: 'testing duplicate measurement and owner-rule gating',
    ranges: [
      { asset: aid, in: 0, out: 2 },
      { asset: aid, in: 0, out: 2 },
    ],
  });

  // 1. Continuity measures the duplicate but emits 0 rule findings and 1 quiet suggestion.
  const cont = continuityOf(store, 'p1', { version: b.id, reader: OWNER_READER });
  assert.equal(cont.duplicate_footage.length, 1, 'duplicate is still measured neutrally');
  assert.equal(cont.findings.length, 0, 'zero findings without a standing owner rule');
  assert.equal(cont.counts.total_issues, 0, 'total_issues is 0 without owner rules');
  assert.ok(cont.counts.measured_notes >= 1, 'measured_notes tracks neutral measurements');
  assert.ok(cont.suggestions.some((s) => s.measure === 'footage.repeat' && /rule/i.test(s.prompt)), 'offers quiet suggestion');

  // 2. Critic passes when no standing owner rules are broken.
  const rev = reviewVersion(store, 'p1', b.id, { reader: OWNER_READER });
  assert.equal(rev.verdict, 'pass', 'critic never blocks without an owner rule');
  assert.equal(rev.blocking, 0);

  // 3. Edit table separates taste measurements from faults when no owner checks stand.
  const tbl = checkEditTables([{
    part: 'ARC-A',
    rows: [
      { kind: 'pic', row: '1', media: 'clip', asset: aid, src_in: 0, src_out: 2, rec_in: 0, rec_out: 48, lane: 0, speed: 100 },
      { kind: 'pic', row: '2', media: 'clip', asset: aid, src_in: 0, src_out: 2, rec_in: 48, rec_out: 96, lane: 0, speed: 100 },
      { kind: 'snd', row: '3', media: 'clip', asset: aid, src_in: 0, src_out: 2, rec_in: 0, rec_out: 48, lane: 1, role: 'dialogue', fade_in: 0, fade_out: 0, speed: 100 },
    ],
  }], { fps: 24 });
  assert.equal(tbl.ok, true, 'no taste faults without owner rules');
  assert.equal(tbl.fault_count, 0);
  assert.ok(tbl.measurement_count >= 2, 'clip_used_twice and speech_fade recorded as measurements');

  // 4. Repeat finder lists repeats neutrally without failing when no footage.repeat rule exists.
  const rep0 = findRepeats({
    uses: [
      { part: 'Intro', row: 'S1', asset: aid, media: 'clip', source_in_s: 0, source_out_s: 2, film_in_s: 0, film_out_s: 2 },
      { part: 'Credits', row: 'C1', asset: aid, media: 'clip', source_in_s: 0.5, source_out_s: 2.5, film_in_s: 60, film_out_s: 62 },
    ],
    store,
    project: 'p1',
  });
  assert.equal(rep0.ok, true, 'repeat finder does not fail without rule');
  assert.equal(rep0.status, 'measured');
  assert.equal(rep0.counts.overlaps, 1);
  assert.equal(rep0.findings.length, 0);

  // 5. Now owner adds a standing `footage.repeat` rule (cross_part: true, include_credits: false -> should NOT fail credits repeat).
  const chkNoCredits = addOwnerCheck(store, 'p1', {
    measure: 'footage.repeat',
    cross_part: true,
    include_credits: false,
    text: 'No moment twice outside credits',
  });
  const repExCredits = findRepeats({
    uses: [
      { part: 'Intro', row: 'S1', asset: aid, media: 'clip', source_in_s: 0, source_out_s: 2, film_in_s: 0, film_out_s: 2 },
      { part: 'Credits', row: 'C1', asset: aid, media: 'clip', source_in_s: 0.5, source_out_s: 2.5, film_in_s: 60, film_out_s: 62 },
    ],
    store,
    project: 'p1',
  });
  assert.equal(repExCredits.ok, true, 'include_credits: false exempts credits');

  // 6. Owner widens rule to include credits -> now fails!
  addOwnerCheck(store, 'p1', {
    measure: 'footage.repeat',
    cross_part: true,
    include_credits: true,
    exempt_marked_intent: true,
    supersedes: chkNoCredits.id,
    text: 'No moment twice anywhere, credits included',
  });
  const repFail = findRepeats({
    uses: [
      { part: 'Intro', row: 'S1', asset: aid, media: 'clip', source_in_s: 0, source_out_s: 2, film_in_s: 0, film_out_s: 2 },
      { part: 'Credits', row: 'C1', asset: aid, media: 'clip', source_in_s: 0.5, source_out_s: 2.5, film_in_s: 60, film_out_s: 62 },
    ],
    store,
    project: 'p1',
  });
  assert.equal(repFail.ok, false, 'standing owner rule fails matching repeat');
  assert.equal(repFail.findings.length, 1);

  // Continuity & Critic now fail and hold b!
  const contAfter = continuityOf(store, 'p1', { version: b.id, reader: OWNER_READER });
  assert.equal(contAfter.findings.length, 1);
  assert.equal(contAfter.findings[0].measure, 'footage.repeat');
  const revAfter = reviewVersion(store, 'p1', b.id, { reader: OWNER_READER });
  assert.equal(revAfter.verdict, 'hold');
  assert.equal(revAfter.blocking, 1);

  // 7. Agent marks intent on the range ("intended callback to shot 1") -> rule exempts it!
  store.addRangeFact(agentActor('lead'), 'p1', {
    asset: aid,
    from_s: 0,
    to_s: 2,
    kind: 'intent',
    label: 'callback',
    note: 'intended callback to shot 1',
    value: { ref_shot: 1, exempts: ['footage.repeat'] },
    class: 'D',
  });
  const contExempt = continuityOf(store, 'p1', { version: b.id, reader: OWNER_READER });
  assert.equal(contExempt.findings.length, 0, 'marked intent exempts the callback from footage.repeat');
  assert.equal(contExempt.exempted?.length, 1);
  const revExempt = reviewVersion(store, 'p1', b.id, { reader: OWNER_READER });
  assert.equal(revExempt.verdict, 'pass', 'critic passes once callback intent is marked');
});

test('P1: scoped sound.level_jump and export.black allow_head_s/allow_tail_s rules', () => {
  const dir = tmpDir('p1-scoped-rules');
  const store = openStore(path.join(dir, 'cut0.db'));
  store.createProject(DAEMON, { id: 'p2', title: 'Scoped Film' });

  // Owner wants song joins smooth (max 8 LU), NOT hard cuts after shouts.
  addOwnerCheck(store, 'p2', {
    measure: 'sound.level_jump',
    max_delta_lu: 8,
    boundary: 'song',
    text: 'Songs should not come in cold at full volume',
  });
  // Owner allows 3 s black head and 5 s black tail, rejects black mid-film.
  addOwnerCheck(store, 'p2', {
    measure: 'export.black',
    min_s: 0.25,
    allow_head_s: 3,
    allow_tail_s: 5,
    text: 'No black frames in the middle of the film',
  });

  const evalRes = evaluateMeasurements({
    store,
    project: 'p2',
    reader: OWNER_READER,
    totalDurationS: 100,
    rawFindings: [
      { check: 'join_level_jump', at_s: 12, detail: { join_kind: 'audio', abs_delta_lu: 18, delta_lu: -18 } },
      { check: 'join_level_jump', at_s: 40, detail: { join_kind: 'song', abs_delta_lu: 15, delta_lu: 15 } },
      { check: 'black_frames', at_s: 0, from_s: 0, to_s: 2.5, duration_s: 2.5 },
      { check: 'black_frames', at_s: 50, from_s: 50, to_s: 51, duration_s: 1.0 },
      { check: 'black_frames', at_s: 96, from_s: 96, to_s: 100, duration_s: 4.0 },
    ],
  });

  const ljFails = evalRes.findings.filter((f) => f.check === 'join_level_jump');
  assert.equal(ljFails.length, 1, 'only the song-boundary jump fails');
  assert.equal(ljFails[0].at_s, 40);

  const blackFails = evalRes.findings.filter((f) => f.check === 'black_frames');
  assert.equal(blackFails.length, 1, 'opening black head and credits fade-to-black are exempt');
  assert.equal(blackFails[0].at_s, 50);
});
