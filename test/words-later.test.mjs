// A clip in which somebody talks, taken in while this Mac named no model of speech (none was there yet, or nobody was logged in),
// is heard at the next start where one is there: its words are not lost, and neither is somebody who asks in it to stay out.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { tmpDir, waitFor } from './helpers.mjs';
import { createIngest } from '../src/ingest.mjs';
import { NO_SPEECH_MODEL } from '../src/ingest/common.mjs';
import { DAEMON, extractorActor, openStore } from '../src/store.mjs';

const E = extractorActor('probe', 'ffprobe', 'test'); const id = (n) => `a${String(n).padStart(16, '0')}`;
const missing = `${NO_SPEECH_MODEL} (no speech model is installed for auto; cut0 never installs one); cut0 never installs one`;

function film(name, clips) {
  const dataDir = tmpDir(name); const store = openStore(path.join(dataDir, 'cut0.db')); store.createProject(DAEMON, { id: 'film', title: 'Film' });
  for (const [n, { file = true, notes = [missing] } = {}] of clips) {
    const p = path.join(dataDir, `clip_${n}.mov`); if (file) fs.writeFileSync(p, `clip ${n}`);
    store.recordAsset(E, 'film', { id: id(n), path: file ? p : `fcp://library/clip_${n}`, type: 'video', probe: { type: 'video', duration: 4, width: 640, height: 360, rate: '25' } });
    for (const note of notes) store.finishJob(store.enqueueJob({ project: 'film', ref: id(n), kind: 'speech' }).id, note === 'done' ? 'done' : 'skipped', { note });
    for (const kind of ['meta', 'prints', 'twin', 'shots', 'marks']) store.finishJob(store.enqueueJob({ project: 'film', ref: id(n), kind }).id, 'done');
  }
  const asked = []; const mac = { model: false }; const none = async () => { throw new Error('made up'); };
  const extractor = { info: none, meta: none, closeWorkers() {}, async speech(pieces) { asked.push(pieces.length); if (!mac.model) throw Object.assign(new Error('no speech model is installed for auto; cut0 never installs one'), { code: 3 }); return { locale: 'en-US', files: [] }; } };
  const said = []; const begin = () => { const i = createIngest({ store, extractor, dataDir, loadLimit: Infinity, pollMs: 20, pressure: async () => 1, log: (l) => said.push(l) }); i.start(); return i; };
  const jobs = (n) => store.listJobs({ project: 'film', ref: id(n) }).filter((j) => j.kind === 'speech').length;
  return { store, begin, asked, mac, said, jobs };
}

test('clips no word was heard of for want of a speech model are heard at the start that has one, and no other clip is', async () => {
  const f = film('words-later', [[1], [2, { notes: [missing, 'done'] }], [3, { notes: ['no speech heard by SoundAnalysis: not transcribed'] }], [4, { file: false }], [5], [6, { notes: ['done', missing] }]]);
  f.store.ownerFinish(f.store.ownerBegin([{ op: 'hold', asset: id(5), hold: true }]));
  const first = f.begin(); await waitFor(() => f.asked.length); await first.stop();
  assert.deepEqual(f.asked, [0], 'the Mac is asked once, about no clip'); assert.deepEqual([1, 6].map(f.jobs), [1, 2], 'without a model nothing is queued');
  f.mac.model = true; const second = f.begin(); await waitFor(() => f.said.some((l) => /words of 2 clips/.test(l))); await second.stop();
  assert.deepEqual([1, 2, 3, 4, 6].map(f.jobs), [2, 2, 1, 1, 3], 'those two, and none that was heard since, has no speech or has no file');
  assert.equal(f.store.listJobs({ project: 'film', ref: id(5) }).filter((j) => j.kind === 'speech' && j.status !== 'skipped').length, 0, 'what is held back is left alone');
  f.store.close();
});

test('where every clip was heard the Mac is not asked for a model', async () => {
  const f = film('words-all-there', [[1, { notes: ['done'] }]]); const ingest = f.begin(); await new Promise((r) => { setTimeout(r, 300); }); await ingest.stop();
  assert.deepEqual(f.asked, []); f.store.close();
});
