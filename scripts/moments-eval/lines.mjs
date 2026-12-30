#!/usr/bin/env node
// Whether cut0 says of a line that it is unsure, held against the same line drawn twice, clean and under wind (clips.mjs LINES): both are
// taken into a cut0 of their own and listened to, and what an agent and the page are told of each is held against what was planted.
//
//   node scripts/moments-eval/lines.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startTestDaemon, waitFor } from '../../test/helpers.mjs';
import { DAEMON } from '../../src/store.mjs';
import { OWNER_READER } from '../../src/footage/common.mjs';
import { doubtsOf, unsureOf } from '../../src/footage/doubt.mjs';
import { clipLine, knownLine, knownOf, knownOfClip } from '../../src/known.mjs';
import { LINES } from './clips.mjs';
import { draw } from './draw.mjs';

const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'cut0-lines-eval-'))); let d = null; let wrong = 0;
try {
  const film = path.join(dir, 'film'); await draw(film, LINES); d = await startTestDaemon('lines-eval', { dataDir: path.join(dir, 'data') }); const { store, ingest } = d;
  store.createProject(DAEMON, { id: 'film', title: 'Drawn' }); ingest.folder('film', film);
  await waitFor(() => store.listAssets('film').length === LINES.length && !store.listJobs({ project: 'film' }).some((j) => ['queued', 'running'].includes(j.status)), { timeoutMs: 120000 });
  const doubt = doubtsOf(store, 'film');
  for (const a of store.listAssets('film')) {
    const c = LINES.find((x) => x.id === path.basename(store.assetPaths(a.id, 'film')[0].path, '.mp4'));
    const lines = store.listObservations({ project: 'film', asset: a.id, name: 'speech.text', full: true }).map((o) => ({ text: o.value.text, clear: o.value.clear, unsure: unsureOf(o.value.clear, doubt(a.id, o.about.in_s, o.about.out_s)) }));
    const clearly = lines.length > 0 && lines.every((l) => !l.unsure); const right = clearly === c.clearly; if (!right) wrong += 1;
    console.log(`${right ? 'right' : 'WRONG'}  ${c.id.padEnd(6)} planted ${c.clearly ? 'clear' : 'unclear'}, told ${clearly ? 'heard clearly' : 'unsure'}`);
    for (const l of lines) console.log(`         "${l.text}" ${l.unsure ? `(unsure: ${l.unsure})` : ''} ${JSON.stringify(l.clear)}`);
    console.log(`         ${clipLine(knownOfClip(store, 'film', a.id, OWNER_READER))}`);
  }
  console.log(knownLine(knownOf(store, 'film', OWNER_READER)));
} finally { await d?.close?.(); fs.rmSync(dir, { recursive: true, force: true }); }
process.exit(wrong ? 1 : 0);
