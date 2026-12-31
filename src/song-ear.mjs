// Hears a song while it goes by: `cut0-voice song` (native/cut0-voice.swift), which is given the sound and answers with numbers alone.
// A file's sound comes from its decoded copy (extract.mjs), a page's as it plays (listen.mjs). No sound is written down.
//
//   startEar(bin)   { push(Float32Array), end() -> what the tool says (song-cutter.mjs, heardIn), stop() }
import { spawn } from 'node:child_process';
import { adopt } from './heavy/job.mjs';
import { jobSignalNow, killOnAbort } from './media.mjs';

export const EAR_RATE = 48000;
const PATIENCE_MS = 120000;

export function startEar(bin, { rate = EAR_RATE } = {}) {
  const [cmd, ...pre] = Array.isArray(bin) ? bin : [bin]; const child = spawn('nice', ['-n', '10', cmd, ...pre, 'song', '--rate', String(rate)], { stdio: ['pipe', 'pipe', 'pipe'] });
  adopt(child); const done = killOnAbort(child, jobSignalNow(), () => {}); const said = []; let err = ''; child.stdin.on('error', () => {}); child.stdout.on('data', (d) => said.push(d)); child.stderr.on('data', (d) => { err = (err + d).slice(-600); });
  const over = new Promise((go, no) => {
    child.on('error', no);
    child.on('close', (code) => { done(); try { if (code !== 0) throw new Error(err.trim().split('\n').pop() || `the ear for songs ended with ${code}`); go(JSON.parse(Buffer.concat(said).toString('utf8'))); } catch (e) { no(e); } });
  });
  over.catch(() => {});
  return {
    push(x) { if (x.length && !child.stdin.destroyed) child.stdin.write(Buffer.from(x.buffer.slice(x.byteOffset, x.byteOffset + x.byteLength))); },
    end() { child.stdin.end(); const late = setTimeout(() => child.kill('SIGKILL'), PATIENCE_MS); return over.finally(() => clearTimeout(late)); },
    stop() { if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL'); },
  };
}
