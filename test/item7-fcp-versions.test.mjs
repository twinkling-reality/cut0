// Final Cut projects that are renamed or moved, film parts, and what a version says:
// 1. Final Cut project id stability across project/event rename, event/library move
//    (re-linking when FFLibraryItem.identifier changes while storeUUID or sequenceUID stays),
//    diffCopies project.relinked pairing, bases.mjs matching, and duplicate isolation.
// 2. film_parts unlock: imported: true film arrangement and owner setting agent.film_parts: true
//    do not lock connected film lanes out, while true owner rulings (including branch verdicts) do.
// 3. Version date, verdict (owner verified vs agent unverified, anti-overwrite 409, anti-spoof 422),
//    and export (owner-only Class N file never leaks through agent door; x<n>, asset, plain label work),
//    with verifyChain() and rebuildViews() parity.
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { tmpDir, startTestDaemon, makeMedia, boardGet, ownerPost, tool, mint, request, bearer } from './helpers.mjs';
import { contentId } from '../src/media.mjs';
import { extractorActor, DAEMON } from '../src/store.mjs';
import { sequenceAssetId, recordsOf, priorFcpSequences, resolveProjectIds, EXTRACTOR, TOOL } from '../src/fcp/connector.mjs';
import { diffLibraryDocs } from '../src/fcp/diff.mjs';
import { createBases } from '../src/fcp/bases.mjs';
import { MODERN } from '../src/mcp.mjs';

const META = { 'io.modelcontextprotocol/protocolVersion': MODERN, 'io.modelcontextprotocol/clientInfo': { name: 'test', version: '1' }, 'io.modelcontextprotocol/clientCapabilities': {} };
const mcp = (d, token, method, params) => request(`${d.api}/mcp`, {
  method: 'POST',
  body: { jsonrpc: '2.0', id: 1, method, params: { ...params, _meta: META } },
  headers: {
    ...bearer(token),
    accept: 'application/json, text/event-stream',
    'mcp-protocol-version': MODERN,
    'mcp-method': method,
    ...(params?.name ? { 'mcp-name': params.name } : {}),
  },
});

const readUri = (d, token, uri) => request(`${d.api}/api/read?uri=${encodeURIComponent(uri)}`, { headers: bearer(token) });

function makeFcpDoc({ libraryID = 'LIB-1', projects = [], assets = [] } = {}) {
  return {
    library: { libraryID, storeUUID: 'LIB-STORE-1', name: 'Reel Library', backupDate: '2026-03-17T10:00:00Z' },
    assets: assets.length ? assets : [
      { uid: 'MEDIA-1', ref: 'ClipA.mov', uttype: 'public.mpeg-4', video: true, audio: true, duration: 20, durationR: '20s', startR: '0s', fps: 30, audioRate: 48000, audioChannels: 2 },
    ],
    projects,
    references: [],
    reader: { read_at: '2026-03-17T10:00:00Z', copy: 'c1', copyFolder: 'c1', portVersion: 1 },
  };
}

function makeProject({ id, storeUUID = id, sequenceUID, name = 'Main Edit', event = 'Day 1', clipEnd = 10, clipId = 'c-1' }) {
  return {
    id,
    storeUUID,
    sequenceUID,
    name,
    event,
    modDate: '2026-03-17 10:00:00 +0100',
    duration: clipEnd,
    durationR: `${clipEnd}s`,
    durationTC: `00:00:${String(clipEnd).padStart(2, '0')}:00`,
    frameDuration: '1/30s',
    frameDurationR: '1/30s',
    fps: 30,
    frameSize: [1920, 1080],
    markers: [],
    timeline: [
      {
        kind: 'clip',
        id: clipId,
        lane: 0,
        start: 0,
        startR: '0s',
        duration: clipEnd,
        durationR: `${clipEnd}s`,
        sourceStart: 0,
        sourceStartR: '0s',
        tc: '00:00:00:00',
        assetUIDs: ['MEDIA-1'],
      },
    ],
  };
}

function ingestFcpDoc(store, project, doc, { files = {} } = {}) {
  const prior = priorFcpSequences(store, project);
  const { assets, items, sequences } = recordsOf(doc, { keepNames: true, files, priorSequences: prior });
  const env = extractorActor(EXTRACTOR, TOOL, `${TOOL} test`);
  const runId = store.startRun(env, project, { params: { library: doc.library.libraryID, digest: `d-${Date.now()}-${Math.random()}`, names: true } });
  for (const a of assets) store.recordAsset(env, project, { id: a.id, path: a.path, reference: true, type: a.type, probe: a.probe });
  store.observe(runId, items);
  return { runId, sequences, assets, items };
}

test('FCP sequenceAssetId survives project/event rename, cross-event/library move via storeUUID or sequenceUID, and isolates duplicates', async () => {
  const dir = tmpDir('item7-fcp-ids');
  const d = await startTestDaemon('item7-fcp', { dataDir: path.join(dir, 'data'), fcpWatch: false });
  try {
    d.store.createProject(DAEMON, { id: 'demo', title: 'Demo Film' });
    const seqUidA = 'SEQ-UID-AAA-111';
    const seqUidB = 'SEQ-UID-BBB-222';
    const origIdA = 'FCP-PROJ-ORIG-A';
    const origIdB = 'FCP-PROJ-ORIG-B';
    const canonicalA = sequenceAssetId(origIdA);
    const canonicalB = sequenceAssetId(origIdB);

    // 1. Initial import with two projects.
    const doc1 = makeFcpDoc({
      projects: [
        makeProject({ id: origIdA, storeUUID: 'STORE-A', sequenceUID: seqUidA, name: 'Part 1 Old', event: 'Event Old', clipEnd: 10 }),
        makeProject({ id: origIdB, storeUUID: 'STORE-B', sequenceUID: seqUidB, name: 'Part 2 Old', event: 'Event Old', clipEnd: 8 }),
      ],
    });
    const r1 = ingestFcpDoc(d.store, 'demo', doc1);
    assert.deepEqual(r1.sequences.map((s) => s.id), [canonicalA, canonicalB]);

    // Attach scenes and versions to canonicalA and canonicalB.
    const tok = await mint(d, 'film-lead', ['read', 'propose']);
    const grouped = await tool(d, tok, 'film_parts', {
      project: 'demo',
      parts: [
        { name: 'Part 1', current: canonicalA, versions: [{ sequence: canonicalA, label: 'v1' }] },
        { name: 'Part 2', current: canonicalB, versions: [{ sequence: canonicalB, label: 'v1' }] },
      ],
    });
    assert.equal(grouped.status, 201, grouped.text);

    // 2. Rename project AND rename event: FFLibraryItem.identifier stays identical -> exact same asset id.
    const doc2 = makeFcpDoc({
      projects: [
        makeProject({ id: origIdA, storeUUID: 'STORE-A', sequenceUID: seqUidA, name: 'Part 1 Renamed', event: 'Event Renamed', clipEnd: 12 }),
        makeProject({ id: origIdB, storeUUID: 'STORE-B', sequenceUID: seqUidB, name: 'Part 2 Renamed', event: 'Event Renamed', clipEnd: 8 }),
      ],
    });
    const r2 = ingestFcpDoc(d.store, 'demo', doc2);
    assert.deepEqual(r2.sequences.map((s) => s.id), [canonicalA, canonicalB]);

    // 3. Move Part 1 so FFLibraryItem.identifier changes while storeUUID stays STORE-A;
    //    move Part 2 across libraries so BOTH identifier AND storeUUID change while sequenceUID stays SEQ-UID-BBB-222.
    const movedIdA = 'FCP-PROJ-MOVED-A';
    const movedIdB = 'FCP-PROJ-MOVED-B';
    const doc3 = makeFcpDoc({
      projects: [
        makeProject({ id: movedIdA, storeUUID: 'STORE-A', sequenceUID: 'SEQ-NEW-DIFF', name: 'Part 1 Moved', event: 'New Event', clipEnd: 14 }),
        makeProject({ id: movedIdB, storeUUID: 'STORE-B-NEW', sequenceUID: seqUidB, name: 'Part 2 Cross-Lib', event: 'Other Library Event', clipEnd: 9 }),
      ],
    });
    const r3 = ingestFcpDoc(d.store, 'demo', doc3);
    assert.equal(r3.sequences[0].id, canonicalA, 'storeUUID match keeps canonical sequenceAssetId');
    assert.equal(r3.sequences[0].relinked_from, origIdA);
    assert.equal(r3.sequences[1].id, canonicalB, 'sequenceUID match keeps canonical sequenceAssetId');
    assert.equal(r3.sequences[1].relinked_from, origIdB);

    // diffLibraryDocs pairs moved projects via storeUUID / sequenceUID and emits project.relinked + timeline diff (not removed + added!).
    const diff = diffLibraryDocs(doc2, doc3);
    assert.equal(diff.onlyOld.length, 0, 'moved projects are not reported as removed');
    assert.equal(diff.onlyNew.length, 0, 'moved projects are not reported as added');
    assert.equal(diff.relinked.length, 2, 'both moved projects appear in relinked');
    const relinkSteps = diff.library.filter((s) => s.step === 'project.relinked');
    assert.equal(relinkSteps.length, 2);
    const diffA = diff.projects.find((p) => p.project.new.id === movedIdA);
    assert.ok(diffA && diffA.steps.some((s) => s.step === 'clip.trimmed'), 'timeline trim preserved across relink');

    // Scene cuts and versions remain attached to canonicalA and canonicalB without detachment.
    const story = await boardGet(d, '/api/board/story?project=demo');
    assert.equal(story.status, 200, story.text);
    const topScenes = story.json.film.children;
    assert.equal(topScenes.length, 2);
    assert.equal(topScenes[0].choices[0].options[0].sequence, canonicalA);
    assert.equal(topScenes[1].choices[0].options[0].sequence, canonicalB);

    // 4. bases.mjs still matches an FCPXML carrying the original project uid / storeUUID / sequenceUID.
    const bases = createBases({ store: d.store, dataDir: path.join(dir, 'data') });
    const fcpxml = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE fcpxml>
<fcpxml version="1.11">
  <resources><format id="r1" frameDuration="1/30s" width="1920" height="1080"/></resources>
  <library><event name="New Event"><project name="Part 1 Moved" uid="STORE-A" modDate="2026-03-17 10:00:00 +0100">
    <sequence format="r1" duration="14s" tcStart="0s"><spine><gap name="Gap" offset="0s" duration="14s"/></spine></sequence>
  </project></event></library>
</fcpxml>`;
    const savedBase = await bases.take('demo', Buffer.from(fcpxml, 'utf8'), { name: 'part1.fcpxml' });
    assert.equal(savedBase.sequence, canonicalA, 'FCPXML base matches relinked sequence via store_uuid');

    // 5. Duplicate project: when BOTH movedIdA and a duplicate with the same sequenceUID/storeUUID exist,
    //    the duplicate MUST get its own fresh asset id instead of colliding with canonicalA.
    const dupId = 'FCP-PROJ-DUP-A';
    const doc4 = makeFcpDoc({
      projects: [
        makeProject({ id: movedIdA, storeUUID: 'STORE-A', sequenceUID: seqUidA, name: 'Part 1 Moved', event: 'New Event', clipEnd: 14 }),
        makeProject({ id: dupId, storeUUID: 'STORE-A', sequenceUID: seqUidA, name: 'Part 1 Copy', event: 'New Event', clipEnd: 14 }),
      ],
    });
    const prior4 = priorFcpSequences(d.store, 'demo');
    const resolved4 = resolveProjectIds(doc4.projects, prior4);
    assert.equal(resolved4.get(doc4.projects[0]).id, canonicalA, 'existing movedIdA keeps canonicalA');
    assert.equal(resolved4.get(doc4.projects[1]).id, sequenceAssetId(dupId), 'duplicate gets its own fresh id');
    assert.notEqual(resolved4.get(doc4.projects[1]).id, canonicalA);
  } finally {
    await d.stop();
  }
});

test('imported film arrangement and agent.film_parts setting unlock connected film_parts, while owner rulings still lock', async () => {
  const dir = tmpDir('item7-film-parts-unlock');
  const d = await startTestDaemon('item7-unlock', { dataDir: path.join(dir, 'data'), fcpWatch: false });
  try {
    const seq1 = sequenceAssetId('SEQ-1');
    const seq2 = sequenceAssetId('SEQ-2');
    const seq3 = sequenceAssetId('SEQ-3');
    const doc = makeFcpDoc({
      projects: [
        makeProject({ id: 'SEQ-1', storeUUID: 'ST-1', sequenceUID: 'SU-1', name: 'Intro v1', clipEnd: 10 }),
        makeProject({ id: 'SEQ-2', storeUUID: 'ST-2', sequenceUID: 'SU-2', name: 'Intro v2', clipEnd: 12 }),
        makeProject({ id: 'SEQ-3', storeUUID: 'ST-3', sequenceUID: 'SU-3', name: 'Middle v1', clipEnd: 15 }),
      ],
    });

    // Project A: auto-imported owner film arrangement (imported: true) must NOT lock connected film session.
    d.store.createProject(DAEMON, { id: 'auto-imp', title: 'Auto Imported' });
    ingestFcpDoc(d.store, 'auto-imp', doc);

    // Confirm /api/board/film suggested.parts_op includes imported: true.
    const choices = await boardGet(d, '/api/board/film?project=auto-imp');
    assert.equal(choices.status, 200, choices.text);
    assert.equal(choices.json.suggested?.parts_op?.imported, true, 'suggested.parts_op marks imported: true');

    // Apply owner film op with imported: true.
    const imp = await ownerPost(d, 'film', {
      project: 'auto-imp',
      imported: true,
      parts: [{ name: 'Imported Draft', current: seq1, versions: [seq1] }],
    });
    assert.equal(imp.status, 201, imp.text);

    const filmLead = await mint(d, 'film-v4', ['read', 'propose', 'post', 'export']);
    // Connected film session can replace/write parts cleanly!
    const agentGroup = await tool(d, filmLead, 'film_parts', {
      project: 'auto-imp',
      replace: true,
      parts: [
        { name: 'Intro', role: 'hook', current: seq2, versions: [{ sequence: seq1, label: 'v1' }, { sequence: seq2, label: 'v2' }] },
        { name: 'Middle', current: seq3, versions: [{ sequence: seq3, label: 'v1' }] },
      ],
    });
    assert.equal(agentGroup.status, 201, `imported arrangement must not lock film_parts: ${agentGroup.text}`);
    assert.equal(agentGroup.json.scenes.length, 2);

    // Once the owner actually rules on a version (branch verdict), ownerSceneLock DOES engage!
    const b1 = agentGroup.json.branches[0].id;
    const ownerVerdict = await ownerPost(d, 'verdict', { target: b1, verdict: 'cut', note: 'Too slow in the opening' });
    assert.equal(ownerVerdict.status, 201, ownerVerdict.text);
    const blocked = await tool(d, filmLead, 'film_parts', {
      project: 'auto-imp',
      patch: [{ op: 'upsert_part', scene: agentGroup.json.scenes[0].id, name: 'Should Refuse' }],
    });
    assert.equal(blocked.status, 409, `owner branch verdict must lock film_parts: ${blocked.text}`);

    // Project B: legacy unflagged owner film event locks by default,
    // then owner-signed setting `agent.film_parts: true` unlocks it, and `false` re-locks it.
    d.store.createProject(DAEMON, { id: 'legacy-imp', title: 'Legacy Imported' });
    ingestFcpDoc(d.store, 'legacy-imp', doc);
    const legacy = await ownerPost(d, 'film', {
      project: 'legacy-imp',
      parts: [{ name: 'Legacy Import Part', current: seq1, versions: [seq1] }],
    });
    assert.equal(legacy.status, 201, legacy.text);

    const lockedFirst = await tool(d, filmLead, 'film_parts', {
      project: 'legacy-imp',
      replace: true,
      parts: [{ name: 'Film Lead Part', current: seq2, versions: [seq2] }],
    });
    assert.equal(lockedFirst.status, 409, 'legacy unflagged owner film locks before setting');

    const enable = await ownerPost(d, 'setting', { project: 'legacy-imp', name: 'agent.film_parts', value: true });
    assert.equal(enable.status, 201, enable.text);

    const unlocked = await tool(d, filmLead, 'film_parts', {
      project: 'legacy-imp',
      replace: true,
      parts: [{ name: 'Film Lead Part', current: seq2, versions: [{ sequence: seq2, label: 'v2' }] }],
    });
    assert.equal(unlocked.status, 201, `agent.film_parts: true unlocks film_parts: ${unlocked.text}`);

    const disable = await ownerPost(d, 'setting', { project: 'legacy-imp', name: 'agent.film_parts', value: false });
    assert.equal(disable.status, 201, disable.text);

    const relocked = await tool(d, filmLead, 'film_parts', {
      project: 'legacy-imp',
      patch: [{ op: 'upsert_part', scene: unlocked.json.scenes[0].id, name: 'Blocked Again' }],
    });
    assert.equal(relocked.status, 409, 'agent.film_parts: false re-engages lock');
  } finally {
    await d.stop();
  }
});

test('version date, verdict (authority & privacy), and export (Class N file never leaks to agents) across film_parts, propose, owner ops, story, explain, and rebuildViews', async () => {
  const dir = tmpDir('item7-version-meta');
  const media = await makeMedia(path.join(dir, 'media'), ['clip30.mp4']);
  const clipId = (await contentId(media['clip30.mp4'])).id;
  const d = await startTestDaemon('item7-ver', { dataDir: path.join(dir, 'data'), fcpWatch: false });
  try {
    d.store.createProject(DAEMON, { id: 'reel', title: 'Reel Film' });
    const probe = extractorActor('probe', 'ffprobe', 'test');
    d.store.recordAsset(probe, 'reel', { id: clipId, path: media['clip30.mp4'], type: 'video', probe: { duration: 10, rate: '30', width: 1920, height: 1080, sound: true } });
    const seq1 = sequenceAssetId('REEL-SEQ-1');
    const seq2 = sequenceAssetId('REEL-SEQ-2');
    ingestFcpDoc(d.store, 'reel', makeFcpDoc({
      projects: [
        makeProject({ id: 'REEL-SEQ-1', storeUUID: 'TS-1', sequenceUID: 'TU-1', name: 'Opening v1', clipEnd: 10 }),
        makeProject({ id: 'REEL-SEQ-2', storeUUID: 'TS-2', sequenceUID: 'TU-2', name: 'Opening v2', clipEnd: 12 }),
      ],
    }));

    const lane = await mint(d, 'film-v4', ['read', 'propose', 'post', 'export']);
    // Create a real cut0 export so we can reference x<n> on a version!
    const exp = await tool(d, lane, 'export_fcpxml', {
      project: 'reel',
      name: 'Opening v1 Rough',
      ranges: [{ asset: clipId, in: 0, out: 4 }],
    });
    assert.equal(exp.status, 201, exp.text);
    const expId = exp.json.id;
    assert.match(expId, /^x\d+$/);

    // 1. Agent sets date, unverified verdict note, and safe export id via film_parts.
    const fp = await tool(d, lane, 'film_parts', {
      project: 'reel',
      parts: [
        {
          name: 'Opening',
          current: seq1,
          versions: [
            {
              sequence: seq1,
              label: 'v1',
              date: '2026-03-15',
              verdict: { status: 'revise', text: 'Owner asked to tighten beat 2' },
              export: { id: expId, name: 'Opening v1 Rough' },
            },
          ],
        },
      ],
    });
    assert.equal(fp.status, 201, fp.text);
    const scId = fp.json.scenes[0].id;
    const b1 = fp.json.branches[0].id;

    // Anti-spoof: agent cannot pass `by`/`verified` on verdict or raw `file`/path on export!
    const spoofVerdict = await tool(d, lane, 'film_parts', {
      project: 'reel',
      patch: [{ op: 'add_version', scene: scId, sequence: seq2, verdict: { status: 'keep', verified: true } }],
    });
    assert.equal(spoofVerdict.status, 422, spoofVerdict.text);

    const agentFileObj = await tool(d, lane, 'film_parts', {
      project: 'reel',
      patch: [{ op: 'add_version', scene: scId, sequence: seq2, export: { file: '/exports/demo/v2.mp4' } }],
    });
    assert.equal(agentFileObj.status, 422, agentFileObj.text);

    const agentFileStr = await tool(d, lane, 'film_parts', {
      project: 'reel',
      patch: [{ op: 'add_version', scene: scId, sequence: seq2, export: '/exports/demo/v2.mp4' }],
    });
    assert.equal(agentFileStr.status, 422, agentFileStr.text);

    // Agent adds v2 via film_parts patch with asset id export & timestamp date.
    const patchAdd = await tool(d, lane, 'film_parts', {
      project: 'reel',
      patch: [
        {
          op: 'add_version',
          scene: scId,
          sequence: seq2,
          label: 'v2',
          date: '2026-03-16T18:30:00Z',
          export: { asset: clipId, name: 'Opening v2 Master' },
        },
      ],
    });
    assert.equal(patchAdd.status, 201, patchAdd.text);
    const b2 = patchAdd.json.branches[0].id;

    // Agent proposes v3 via propose.branches + updates via propose.version_states.
    const prop = await tool(d, lane, 'propose', {
      project: 'reel',
      branches: [
        {
          scene: scId,
          label: 'v3',
          rationale: 'Tighter three-second cold open',
          date: '2026-03-17',
          export: 'Opening v3 Draft',
          ranges: [{ asset: clipId, in: 0, out: 3 }],
        },
      ],
    });
    assert.equal(prop.status, 201, prop.text);
    const b3 = prop.json.records.branches[0];

    // Check b1 via agent read (cut0://branch/<id>): date, unverified verdict, export id/name (no file path!).
    const b1Agent = await readUri(d, lane, `cut0://branch/${b1}`);
    assert.equal(b1Agent.status, 200, b1Agent.text);
    assert.equal(b1Agent.json.branch.date, '2026-03-15');
    assert.equal(b1Agent.json.branch.verdict.status, 'revise');
    assert.equal(b1Agent.json.branch.verdict.verified, false);
    assert.equal(b1Agent.json.branch.verdict.by, 'film-v4');
    assert.equal(b1Agent.json.branch.export.id, expId);
    assert.equal(b1Agent.json.branch.export.name, 'Opening v1 Rough');
    assert.equal(b1Agent.json.branch.export.file, undefined);

    // 2. Owner sets official verdict + Class N export file path on b2 (via version_state and owner verdict op).
    const secretExportPath = '/exports/owner/Trip_Opening_v2_FINAL.mp4';
    const ownerVs = await ownerPost(d, 'version_state', {
      project: 'reel',
      branch: b2,
      date: '2026-03-17T09:00:00Z',
      export: { id: expId, name: 'Opening v2 Export', file: secretExportPath },
    });
    assert.equal(ownerVs.status, 201, ownerVs.text);

    const ownerV = await ownerPost(d, 'verdict', {
      target: b2,
      verdict: 'keep',
      note: 'Music drop lands cleanly here',
    });
    assert.equal(ownerV.status, 201, ownerV.text);

    // Owner sees full metadata including Class N export.file and verified owner verdict on board story & explain!
    const storyOwner = await boardGet(d, '/api/board/story?project=reel');
    assert.equal(storyOwner.status, 200, storyOwner.text);
    const openingScene = storyOwner.json.film.children.find((s) => s.id === scId);
    const vChoice = openingScene.choices.find((c) => c.id === `versions:${scId}`);
    const v2Owner = vChoice.options.find((v) => v.branch === b2);
    assert.equal(v2Owner.date, '2026-03-17T09:00:00Z');
    assert.equal(v2Owner.verdict.status, 'keep');
    assert.equal(v2Owner.verdict.text, 'Music drop lands cleanly here');
    assert.equal(v2Owner.verdict.verified, true);
    assert.deepEqual(v2Owner.verdict.by, { owner: true });
    assert.equal(v2Owner.export.file, secretExportPath);
    assert.equal(v2Owner.export.id, expId);
    assert.equal(v2Owner.export.url, `/api/board/export/${expId}`, 'owner board view enriches export download url');

    const explainOwner = await boardGet(d, `/api/board/explain?project=reel&version=${b2}`);
    assert.equal(explainOwner.status, 200, explainOwner.text);
    const expVerOwner = explainOwner.json.film.arc[0].version;
    assert.equal(expVerOwner.date, '2026-03-17T09:00:00Z');
    assert.equal(expVerOwner.verdict.status, 'keep');
    assert.equal(expVerOwner.verdict.verified, true);
    assert.equal(expVerOwner.export.file, secretExportPath);

    // 3. Agent reads cut0://branch/<b2>, cut0://story/reel, cut0://explain/reel/<b2>:
    //    Class N export.file MUST NEVER leak!
    const b2Agent = await readUri(d, lane, `cut0://branch/${b2}`);
    assert.equal(b2Agent.status, 200, b2Agent.text);
    assert.equal(b2Agent.json.branch.date, '2026-03-17T09:00:00Z');
    assert.equal(b2Agent.json.branch.verdict.status, 'keep');
    assert.equal(b2Agent.json.branch.verdict.verified, true);
    assert.equal(b2Agent.json.branch.export.id, expId);
    assert.equal(b2Agent.json.branch.export.file, undefined, 'Class N export.file stripped from cut0://branch');
    assert.ok(!b2Agent.text.includes('Trip_Opening_v2_FINAL'), 'raw filename never appears in branch read');

    const storyAgent = await readUri(d, lane, 'cut0://story/reel');
    assert.equal(storyAgent.status, 200, storyAgent.text);
    assert.ok(!storyAgent.text.includes('Trip_Opening_v2_FINAL'), 'raw filename never appears in cut0://story');
    assert.ok(!storyAgent.text.includes('/exports/owner/'), 'raw path never appears in cut0://story');

    const explainAgent = await readUri(d, lane, `cut0://explain/reel/${b2}`);
    assert.equal(explainAgent.status, 200, explainAgent.text);
    const expVerAgent = explainAgent.json.film.arc[0].version;
    assert.equal(expVerAgent.date, '2026-03-17T09:00:00Z');
    assert.equal(expVerAgent.export.file, undefined);
    assert.ok(!explainAgent.text.includes('Trip_Opening_v2_FINAL'), 'raw filename never appears in cut0://explain');

    // 4. Agent cannot overwrite owner-verified verdict via propose.version_states (409)!
    const overwrite = await tool(d, lane, 'propose', {
      project: 'reel',
      version_states: [{ branch: b2, verdict: { status: 'cut', text: 'Overruled' } }],
    });
    assert.equal(overwrite.status, 409, `lane cannot overwrite owner verdict: ${overwrite.text}`);

    // Agent CAN update its own unverified branch b3 via propose.version_states.
    const selfUp = await tool(d, lane, 'propose', {
      project: 'reel',
      version_states: [{ branch: b3, date: '2026-03-17T12:00:00Z', verdict: 'maybe', export: expId }],
    });
    assert.equal(selfUp.status, 201, selfUp.text);
    const b3Agent = await readUri(d, lane, `cut0://branch/${b3}`);
    assert.equal(b3Agent.json.branch.date, '2026-03-17T12:00:00Z');
    assert.equal(b3Agent.json.branch.verdict.status, 'maybe');
    assert.equal(b3Agent.json.branch.verdict.verified, false);
    assert.equal(b3Agent.json.branch.export.id, expId);

    // 5. MCP tools/list exposes date, verdict, export on film_parts and propose (21 lane tools, 23 lead tools including read_many, propose_many, deliver, lay_shots, loved_and_refused & look_at_happenings).
    const mcpLaneList = await mcp(d, lane, 'tools/list', {});
    assert.equal(mcpLaneList.json.result.tools.length, 21, 'lane MCP tool count stays 21');
    const mcpList = await mcp(d, d.leadToken, 'tools/list', {});
    const tools = mcpList.json.result.tools;
    assert.equal(tools.length, 23, 'lead MCP tool count stays 23');
    // The list names the fields; the shape of each is read when it is needed.
    const shapeOf = async (field) => (await tool(d, lane, 'read', { uri: `cut0://ask/propose/${field}` })).json.shape.items.properties;
    assert.ok(tools.find((t) => t.name === 'propose').inputSchema.properties.branches);
    const branch = await shapeOf('branches');
    assert.ok(branch.date && branch.verdict && branch.export);
    assert.ok((await shapeOf('version_states')).verdict);

    // 6. verifyChain() and rebuildViews() parity.
    assert.equal(d.store.verifyChain().ok, true);
    const beforeRebuild = d.store.getBranch(b2);
    d.store.rebuildViews();
    const afterRebuild = d.store.getBranch(b2);
    assert.deepEqual(afterRebuild, beforeRebuild, 'branch metadata survives rebuildViews identically');
  } finally {
    await d.stop();
  }
});
