// A still that cannot be made, of a second at which a file that was cut off has no picture any more: tried a few times with longer waits, then
// left with its reason, and begun anew once the file is another. What asks for it is an open page, every few seconds.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { board, ownerPost, request, startTestDaemon, tmpDir, waitFor } from './helpers.mjs';
import { couldNot, mayTry, notMade, TRIES } from '../src/not-made.mjs';
import { shortClips } from './short-clips-made.mjs';

let d; after(() => d?.stop());

test('the waits grow, the last try is the last, and another file begins anew', () => {
  const dir = tmpDir('not-made'); const file = path.join(dir, 'x.none'); const from = path.join(dir, 'clip'); fs.writeFileSync(from, 'one'); const min = 60000; let x = null; let now = 0; const waits = [];
  for (let n = 1; n <= TRIES; n++) { assert.ok(mayTry(notMade(file, from), 5 * min, now)); x = couldNot(file, from, 'no picture', { now }); if (x.left) break; let w = 0; while (!mayTry(notMade(file, from), 5 * min, now + w)) w += min; waits.push(w / min); now += w; }
  assert.deepEqual([waits, x.left, mayTry(notMade(file, from), 5 * min, now + 1e12)], [[5, 30], true, false]);
  fs.writeFileSync(from, 'another'); assert.equal(notMade(file, from), null);
  assert.equal(couldNot(file, from, 'no', { forGood: true }).left, true);
});

test('a page that asks every moment has it tried three times in all, and is told once why there is none', async () => {
  const folder = path.join(tmpDir('still-left'), 'Trip'); fs.mkdirSync(folder); shortClips(folder, ['cut']);
  d = await startTestDaemon('still-left-d', { fcpWatch: false, stillRetryMs: 40 }); const { store } = d;
  assert.equal((await ownerPost(d, 'ingest', { project: 'film', folder, title: 'Film' })).status, 201);
  await waitFor(() => store.jobFor('scan', folder, 'film')?.status === 'done' && !store.listJobs({ project: 'film', limit: 1e4 }).some((j) => ['queued', 'running'].includes(j.status)), { timeoutMs: 90000 });
  const [clip] = store.listAssets('film'); const ask = async (at) => (await request(`${d.api}/api/board/stills`, { method: 'POST', body: { stills: [{ project: 'film', recipe: 'range', of: { asset: clip.id, in: String(at), out: '9.5' } }] }, headers: board(d) })).json.stills[0];
  const answers = []; await waitFor(async () => { const a = await ask(8); if (a.status !== answers.at(-1)?.status) answers.push(a); return a.final; }, { timeoutMs: 60000 });
  const { id: _, ...last } = answers.at(-1); assert.deepEqual(last, { status: 'none', why: 'no picture', final: true }, JSON.stringify(answers));
  const none = () => fs.readdirSync(path.join(d.dataDir, 'previews', 'stills')).filter((f) => f.endsWith('.none')).map((f) => JSON.parse(fs.readFileSync(path.join(d.dataDir, 'previews', 'stills', f), 'utf8')));
  assert.deepEqual(none().map((x) => x.tries), [TRIES]); const [{ at }] = none(); await new Promise((r) => { setTimeout(r, 400); });
  for (let i = 0; i < 5; i++) assert.equal((await ask(8)).final, true); assert.equal(none()[0].at, at, 'not tried again');
  // Another second of the clip is made as ever.
  await waitFor(async () => (await ask(2)).status === 'ready', { timeoutMs: 30000 });
});
