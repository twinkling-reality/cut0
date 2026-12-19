// A post that cannot take a file says where it would be taken and what the owner does for it, the same
// whether the file is there or not, and names no folder.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test, { after, before } from 'node:test';
import { mint, startTestDaemon, tmpDir, tool } from './helpers.mjs';
import { DAEMON } from '../src/store.mjs';

let d; let token; let dir;
before(async () => {
  dir = tmpDir('post-files');
  d = await startTestDaemon('post-files', { workFolders: false, claudeCode: false, fcpWatch: false });
  d.store.createProject(DAEMON, { id: 'film', title: 'Film' });
  token = await mint(d, 'cutter', ['read', 'post']);
});
after(() => d?.stop());

test('a movie from a folder cut0 does not take files from is refused with the rule and the way', async () => {
  fs.writeFileSync(path.join(dir, 'cut-seven.mp4'), 'a made-up movie');
  const post = async (file) => tool(d, token, 'board_post', {
    project: 'film', kind: 'preview', title: 'The first minute', key: `try-${path.basename(file, '.mp4')}`, media: [{ path: file }],
    made: { how: 'script', basis: 'judged', rough: true, silent: true, unseen: 'no sound' },
  });
  const there = await post(path.join(dir, 'cut-seven.mp4'));
  assert.equal(there.status, 422, there.text);
  assert.equal(there.json.problems[0].field, 'media[0].path');
  const says = there.json.problems[0].fix;
  assert.match(says, /only from a folder the owner added as footage/);
  assert.match(says, /ask the owner to add its folder in cut0 \(Settings, Footage, Add footage\)/);
  assert.match(says, /version file in a followed folder, under the same name with -preview at the end/);
  assert.ok(!says.includes('\n') && !there.text.includes(path.basename(dir)) && !there.text.includes('cut-seven'), there.text);
  assert.equal((await post(path.join(dir, 'never-made.mp4'))).text, there.text);
});
