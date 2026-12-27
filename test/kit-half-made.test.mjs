// What a program that was ended in the middle leaves beside the movies goes with the next one that makes something there,
// and nothing else does: not what another program is at, and nothing that only looks like it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { ROOT, tmpDir } from './helpers.mjs';
import { halfMade } from '../src/kit/half-made.mjs';

// A program that begins one, says where, and waits.
const begins = async (t, dir, kind) => {
  const child = spawn(process.execPath, ['--input-type=module', '-e', `import { halfMade } from ${JSON.stringify(pathToFileURL(path.join(ROOT, 'src/kit/half-made.mjs')).href)}; console.log(halfMade(${JSON.stringify(dir)}, ${JSON.stringify(kind)})); setInterval(() => {}, 1000);`], { stdio: ['ignore', 'pipe', 'inherit'] });
  t.after(() => child.kill('SIGKILL'));
  const [said] = await once(child.stdout, 'data');
  return { child, at: String(said).trim() };
};

test('what a program that was ended in the middle has left goes with the next one, and what another is at stays', async (t) => {
  const dir = tmpDir('half-made'); const has = () => fs.readdirSync(dir).sort();
  const ended = await begins(t, dir, 'join'); fs.writeFileSync(path.join(ended.at, 'whole.mp4'), 'a film');
  const works = await begins(t, dir, 'part-Day 2');
  assert.deepEqual(has().map((x) => x.replace(/-[A-Za-z0-9]{6}$/, '')), [`.kit-join-${ended.child.pid}`, `.kit-part-Day 2-${works.child.pid}`].sort(), 'both are there while both run');
  ended.child.kill('SIGKILL'); await once(ended.child, 'exit');
  // A name of a cut0 from before has no number: it is taken once it is a day old. The rest is not cut0's.
  const [old, late, theirs] = ['.kit-join-50THwm', '.kit-phone-a1B2c3', '.kit-join-notes-of-mine'].map((x) => path.join(dir, x)); for (const x of [old, late, theirs]) fs.mkdirSync(x);
  const before = new Date(Date.now() - 25 * 3600 * 1000); for (const x of [old, theirs]) fs.utimesSync(x, before, before);
  fs.writeFileSync(path.join(dir, `.kit-join-${ended.child.pid}-aaaaaa`), 'a file, and no folder');
  const mine = halfMade(dir, 'phone');
  assert.deepEqual(has(), [path.basename(works.at), path.basename(late), path.basename(theirs), path.basename(mine), `.kit-join-${ended.child.pid}-aaaaaa`].sort());
  // Its own, begun twice at once, stays as well.
  const two = halfMade(dir, 'join'); assert.ok(fs.existsSync(mine) && fs.existsSync(two));
});
