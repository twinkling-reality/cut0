// What cut0 keeps in memory of a film, so that it is read once, may not end cut0 when many films are opened one
// after another over weeks: it is let go before the memory is full, and made again for the film that is read next.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fork } from 'node:child_process';
import { tmpDir } from './helpers.mjs';

const dir = tmpDir('memory-kept');
after(() => { fs.rmSync(dir, { recursive: true, force: true }); fs.rmSync(`${dir}-keys`, { recursive: true, force: true }); });

test('many films opened one after another do not fill the memory', async () => {
  const p = fork(new URL('./fixtures/many-films.mjs', import.meta.url), [dir, '20'], { execArgv: ['--max-old-space-size=400'], silent: true });
  let err = '';
  let end = null;
  p.stderr.on('data', (b) => { err += b; });
  p.on('message', (m) => { end = m; });
  const [code, signal] = await new Promise((r) => { p.on('exit', (...a) => r(a)); });
  assert.equal(end?.read, 20e6, `it ended with ${code ?? signal}: ${err.slice(0, 200)}`);
  assert.ok(end.said.length >= 1 && end.said.length < 20, end.said.join('\n'));
});
