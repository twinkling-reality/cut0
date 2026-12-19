// A temp folder for a test that is taken away when the test file ends, whatever its outcome.
import fs from 'node:fs';
import { tmpDir } from './helpers.mjs';

const made = [];
export function tempDir(name) {
  const dir = tmpDir(name);
  made.push(dir);
  return dir;
}
process.on('exit', () => {
  for (const dir of made) try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* left for macOS to clear */ }
});
