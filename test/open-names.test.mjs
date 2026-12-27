// The name of a file cut0 has open, as the Mac's own lsof tells it, until the Swift tool is built: names
// with accents, a backslash, a picture sign or a line's end are read, and one that cannot be read is never guessed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { tmpDir } from './helpers.mjs';
import { plainLsofName, lsofPath } from '../src/extract.mjs';

test('a name lsof wrote as bytes is turned back, and anything else escaped in it is not guessed', () => {
  assert.equal(plainLsofName('/f/plain 1.mp4'), '/f/plain 1.mp4');
  assert.equal(plainLsofName('/f/\\xc3\\xa9t\\xc3\\xa9 1.mp4'), '/f/été 1.mp4');
  assert.equal(plainLsofName('/f/a\\\\b.mp4'), '/f/a\\b.mp4');
  assert.equal(plainLsofName('/f/a\\\\xc3\\\\xa9.mp4'), '/f/a\\xc3\\xa9.mp4', 'a name that only looks escaped');
  assert.equal(plainLsofName('/f/a\\nb\\tc.mp4'), '/f/a\nb\tc.mp4', 'a name in two lines');
  assert.equal(plainLsofName('/f/a\\qb.mp4'), null);
});

test('an open file with an accent, a sign or a backslash in its name is told by its own path', async () => {
  const dir = fs.realpathSync(tmpDir('open-names'));
  for (const name of ['plain.mp4', 'été 1.mp4', 'Straße 🎬.mp4', 'a\\b.mp4', 'a\\xc3\\xa9.mp4', 'two\nlines.mp4', 'a\ttab.mp4', 'a\\n.mp4']) {
    const file = path.join(dir, name);
    fs.writeFileSync(file, name);
    const fd = fs.openSync(file, 'r');
    try {
      const told = await lsofPath(fd);
      assert.equal(told?.normalize('NFC'), file.normalize('NFC'), name);
    } finally { fs.closeSync(fd); }
  }
});
