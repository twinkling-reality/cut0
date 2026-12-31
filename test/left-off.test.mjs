// A yes that leaves the footage off: the chat is connected and the film has no clip. The command that waited for the yes, the one that
// asks again and the page a first cut starts from all say so, until the person wants it in after all.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { bearer, boardGet, ownerPost, request, startTestDaemon, tmpDir, waitFor } from './helpers.mjs';
import { cut0, freePort } from './loop-made.mjs';
import { beginIn } from '../src/kit/begin.mjs';
import { recounter } from '../src/setup/recount.mjs';

let d; let going = null; const root = fs.realpathSync(tmpDir('left-off')); const film = path.join(root, 'Harbour film'); const at = ['--data', path.join(root, 'data'), '--keys', path.join(root, 'keys')];
const run = (...args) => cut0([...at, ...args], { cwd: film, env: { CLAUDECODE: '1' } }); const idIn = (text) => /#\/see\/(s\d+)/.exec(text)?.[1];
const press = async (offer, take) => { const { json } = await boardGet(d, `/api/board/setup?id=${offer}`); const r = await ownerPost(d, 'turn_on', { offer, seen: json.seen, take }); assert.equal(r.status, 201, JSON.stringify(r.json)); return r.json; };
const leadPost = async (x, body) => { const r = await request(`http://localhost:${x.port}/api/setup`, { method: 'POST', body, headers: bearer(fs.readFileSync(path.join(at[1], 'lead.token'), 'utf8').trim()) }); assert.ok(r.status < 300, JSON.stringify(r.json)); return r.json; };
const LEFT = /^The person said yes and left the footage off: 2 clips in Clips\. So cut0 has none of it\. Tell them so in one sentence, and ask for it again only when they want it in: .* use .*--again$/m;

before(async () => {
  fs.mkdirSync(path.join(film, 'Clips'), { recursive: true });
  for (const [n, c] of [['jetty', 'red'], ['boat', 'blue']]) execFileSync('ffmpeg', ['-nostdin', '-v', 'error', '-f', 'lavfi', '-i', `color=c=${c}:s=320x180:r=24:d=2`, '-pix_fmt', 'yuv420p', path.join(film, 'Clips', `${n}.mp4`)]);
  d = await startTestDaemon('left-off', { workFolders: false, claudeCode: false, fcpWatch: false, dataDir: at[1], keyDir: at[3], port: await freePort(), claudeProjects: tmpDir('left-off-claude'), binDir: path.join(root, 'bin') });
});
after(() => d?.stop());

test('files that arrive while the question waits are counted in it, by the command that waits for the yes', async () => {
  const id = idIn((await run('use')).out); const card = async () => (await boardGet(d, `/api/board/setup?id=${id}`)).json; const n = async () => (await card()).items.find((x) => x.key === 'footage:0').both.clips; assert.equal(await n(), 2);
  const { time } = await card(); const third = path.join(film, 'Clips', 'gull.mp4'); fs.copyFileSync(path.join(film, 'Clips', 'boat.mp4'), third);
  const post = (body) => leadPost(d, body); const again = recounter(film, post, { everyMs: 0 });
  assert.equal(await again(), true); assert.equal(await n(), 3); assert.equal((await card()).time, time, 'it was asked when it was'); assert.equal(await again(), false, 'nothing came, so nothing is looked at');
  // The page a first cut starts from waits for the same yes, and does it too.
  const fourth = path.join(film, 'Clips', 'pier.mp4'); fs.copyFileSync(third, fourth); const page = await beginIn(film, { open: () => ({ store: null, records: d.store, close: () => {} }), recounts: async (folder) => recounter(folder, post, { everyMs: 0 }), waitMs: 100 });
  assert.match(page.line, /has not said yes yet/); assert.equal(await n(), 4); fs.rmSync(fourth);
  // Run again to wait it counts at once, and one that comes to a question that is answered or gone asks nothing.
  fs.rmSync(third); const waits = run('use', '--wait'); await waitFor(async () => (await n()) === 2, { timeoutMs: 20000 }); const other = path.join(root, 'Other'); fs.mkdirSync(other); assert.deepEqual(await post({ folder: other, counts: true, footage: [] }), { state: 'none' });
  assert.equal((await boardGet(d, '/api/board/setup')).json.offers.length, 1); waits.catch(() => {}); going = waits;
});

test('the chat is told at once that the footage was left off, and no longer once it is in', async () => {
  const asked = await run('use'); const id = idIn(asked.out); assert.ok(id, asked.err); const waits = going ?? run('use', '--wait');
  await press(id, ['hear', 'follow']); const went = await waits; assert.equal(went.code, 0, went.err); assert.match(went.out, LEFT); assert.match(went.out, /^cut0 is on in this folder/m);
  assert.match((await run('use')).out, LEFT); const page = await run('kit', 'begin', '.'); assert.match(page.out, LEFT, page.err); assert.doesNotMatch(page.out, /None of the clips/);
  const again = idIn((await run('use', '--again')).out); assert.ok(again); const v = (await boardGet(d, `/api/board/setup?id=${again}`)).json; await press(again, v.items.map((x) => x.key).filter((k) => k.startsWith('footage:')));
  await waitFor(() => d.store.listAssets('harbour-film').length === 2, { timeoutMs: 60000 }); const now = await run('use'); assert.match(now.out, /^cut0 is on in this folder/m); assert.doesNotMatch(now.out, /left the footage off/);
});
