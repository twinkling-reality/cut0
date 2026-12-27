// What the measure of the seconds takes for true (scripts/seconds-eval/truth.mjs): a trip that was drawn again has more
// than one maker, and what can be seen in its clips may be kept under any of them.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { ROOT, tmpDir } from './helpers.mjs';
import { DAEMON, extractorActor, openStore } from '../src/store.mjs';
import { coarse } from './clip-seconds-made.mjs';
import { ledOf } from '../src/clip-events.mjs';
import { truthOf } from '../scripts/seconds-eval/truth.mjs';

const spec = { id: 'c1', t0: 0, dur: 8, w: 1920, h: 1080, cam: 0, cams: [{ pos: [[0, 0, 1.5, 4]], at: [[0, 0, 1.5, 0]], fov: [[0, 60]] }], people: [{ who: 'one', path: [[0, 0, 0, 0]], face: [[0, 0]] }], things: [], faults: [] };
function drawn(keptUnder) {
  const dir = tmpDir('seconds-eval'); const put = (f, text) => { fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); fs.writeFileSync(path.join(dir, f), text); };
  put('truth.json', JSON.stringify({ clips: [{ id: 'c1', file: 'c1.mp4', dur: 8, seen: [], moments: [], sounds: [], says: [], faults: [] }] })); put('work/specs/k.json', JSON.stringify(spec));
  for (const m of ['maker-aaa', 'maker-bbb']) put(`work/bin/${m}`, '');
  const { cam: _cam, ...plain } = spec; const id = crypto.createHash('sha1').update(JSON.stringify([plain, keptUnder])).digest('hex').slice(0, 16);
  // Somebody looks at the camera from 2 to 5 s.
  put('work/facts.jsonl', `${JSON.stringify({ id, rows: Array.from({ length: 40 }, (_, k) => [k / 5, ...(k >= 10 && k <= 25 ? [['who:one', 0.2, 0.8, 0.4, 0.2, 0.6, 0.8]] : [])]) })}\n`);
  return dir;
}
const trip = (keptUnder) => truthOf(drawn(keptUnder), { ledOf })[0];

test('who looks at the camera is found under the maker that drew it, and is not known where no row is there', () => {
  for (const m of ['maker-aaa', 'maker-bbb']) { const c = trip(m); assert.equal(c.looks.length, 1, m); assert.ok(Math.abs(c.looks[0][0] - 1.9) < 0.21 && Math.abs(c.looks[0][1] - 5.1) < 0.21, `${m} ${c.looks}`); assert.equal(c.events['looks at the camera'].length, 1); }
  const none = trip('maker-ccc'); assert.equal(none.looks, null); assert.ok(!('looks at the camera' in none.events));
});

test('the film of a data folder that holds one need not be named, and of one that holds two it is said which there are', () => {
  const film = drawn('maker-aaa'); const data = tmpDir('seconds-eval-data'); const store = openStore(path.join(data, 'cut0.db')); const E = extractorActor('vision', 'made', '1');
  const put = (project) => { store.createProject(DAEMON, { id: project, title: project }); store.recordAsset(E, project, { id: 'a1', path: `${film}/c1.mp4`, reference: false, type: 'video', probe: { type: 'video', duration: 8, duration_exact: '8', rate: '30', width: 1920, height: 1080 } }); };
  put('trip'); store.observe(store.startRun(E, 'trip', { asset: 'a1' }), [{ name: 'vision.frames', about: { asset: 'a1' }, value: coarse().frames }]);
  const ask = (...more) => spawnSync(process.execPath, ['--no-warnings', path.join(ROOT, 'scripts/seconds-eval/run.mjs'), '--film', film, '--data', data, ...more], { encoding: 'utf8' });
  const one = ask(); assert.equal(one.status, 0, one.stderr); assert.match(one.stdout, /^1 clips/); assert.equal(ask('--project', 'trip').stdout.replace(/[\d.]+ ms/, ''), one.stdout.replace(/[\d.]+ ms/, ''));
  put('other'); store.close(); const two = ask(); assert.equal(two.status, 2); assert.match(two.stderr, /say --project, other or trip/); assert.equal(ask('--project', 'trip').status, 0); assert.match(ask('--project', 'trap').stderr, /has no trap: say --project, other or trip/);
});
