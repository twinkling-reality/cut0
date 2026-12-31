// A yes that leaves the footage off: the chat is connected and the film has no clip. The command that waited for the yes, the one that
// asks again and the page a first cut starts from all say so, until the person wants it in after all.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { boardGet, ownerPost, startTestDaemon, tmpDir, waitFor } from './helpers.mjs';
import { cut0, freePort } from './loop-made.mjs';

let d; const root = fs.realpathSync(tmpDir('left-off')); const film = path.join(root, 'Harbour film'); const at = ['--data', path.join(root, 'data'), '--keys', path.join(root, 'keys')];
const run = (...args) => cut0([...at, ...args], { cwd: film, env: { CLAUDECODE: '1' } }); const idIn = (text) => /#\/see\/(s\d+)/.exec(text)?.[1];
const press = async (offer, take) => { const { json } = await boardGet(d, `/api/board/setup?id=${offer}`); const r = await ownerPost(d, 'turn_on', { offer, seen: json.seen, take }); assert.equal(r.status, 201, JSON.stringify(r.json)); return r.json; };
const LEFT = /^The person said yes and left the footage off: 2 clips in Clips\. So cut0 has none of it\. Tell them so in one sentence, and ask for it again only when they want it in: .* use .*--again$/m;

before(async () => {
  fs.mkdirSync(path.join(film, 'Clips'), { recursive: true });
  for (const [n, c] of [['jetty', 'red'], ['boat', 'blue']]) execFileSync('ffmpeg', ['-nostdin', '-v', 'error', '-f', 'lavfi', '-i', `color=c=${c}:s=320x180:r=24:d=2`, '-pix_fmt', 'yuv420p', path.join(film, 'Clips', `${n}.mp4`)]);
  d = await startTestDaemon('left-off', { workFolders: false, claudeCode: false, fcpWatch: false, dataDir: at[1], keyDir: at[3], port: await freePort(), claudeProjects: tmpDir('left-off-claude'), binDir: path.join(root, 'bin') });
});
after(() => d?.stop());

test('the chat is told at once that the footage was left off, and no longer once it is in', async () => {
  const asked = await run('use'); const id = idIn(asked.out); assert.ok(id, asked.err); const waits = run('use', '--wait');
  await press(id, ['hear', 'follow']); const went = await waits; assert.equal(went.code, 0, went.err); assert.match(went.out, LEFT); assert.match(went.out, /^cut0 is on in this folder/m);
  assert.match((await run('use')).out, LEFT); const page = await run('kit', 'begin', '.'); assert.match(page.out, LEFT, page.err); assert.doesNotMatch(page.out, /None of the clips/);
  const again = idIn((await run('use', '--again')).out); assert.ok(again); const v = (await boardGet(d, `/api/board/setup?id=${again}`)).json; await press(again, v.items.map((x) => x.key).filter((k) => k.startsWith('footage:')));
  await waitFor(() => d.store.listAssets('harbour-film').length === 2, { timeoutMs: 60000 }); const now = await run('use'); assert.match(now.out, /^cut0 is on in this folder/m); assert.doesNotMatch(now.out, /left the footage off/);
});
