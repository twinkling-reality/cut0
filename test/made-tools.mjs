// The tools cut0 runs, as a test can take them away and put them back: a folder that is the whole
// PATH, with links to this Mac's own nice, ffmpeg and ffprobe, and a made-up Swift compiler that
// hands over the extractor the tests build once. Nothing on the Mac is removed or installed.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { tmpDir, BIN_DIR } from './helpers.mjs';
import { createExtractor } from '../src/extract.mjs';
import { runProgram } from '../src/doctor-probes.mjs';

const real = (name) => execFileSync('/usr/bin/which', [name], { encoding: 'utf8' }).trim();

export async function madeTools(name) {
  const bin = tmpDir(`${name}-bin`);
  const before = process.env.PATH;
  const extractor = await createExtractor({ binDir: BIN_DIR, workDir: path.join(bin, 'work') }).tool();
  const from = Object.fromEntries(['nice', 'ffmpeg', 'ffprobe'].map((n) => [n, real(n)]));
  const at = (n) => path.join(bin, n);
  const script = (n, text) => { fs.rmSync(at(n), { force: true }); fs.writeFileSync(at(n), `#!/bin/zsh\n${text}\n`, { mode: 0o755 }); };
  const ANSWER = "if [[ $1 == --version ]]; then print 'Apple Swift version 6.2 (made up)'; exit 0; fi";
  const t = {
    bin,
    take(n) { fs.rmSync(at(n), { force: true }); },
    put(n) { t.take(n); fs.symlinkSync(from[n], at(n)); },
    // A program that is there and does not start, as one built for another system.
    breaks(n) { script(n, `print -u2 "dyld[1]: Library not loaded: /made/up/lib.dylib"; exit 134`); },
    swift: {
      none() { t.take('swiftc'); },
      // It answers, and cannot compile the extractor.
      fails() { script('swiftc', `${ANSWER}\nprint -u2 "/made/up/cut0-extract.swift:1:1: error: cannot find 'SpeechTranscriber' in scope"; exit 1`); },
      works() { script('swiftc', `${ANSWER}\n/bin/cp ${JSON.stringify(extractor)} "\${@[-1]}"`); },
    },
    // For the doctor: what macOS itself answers, made up, and the rest from the folder above.
    macos: '26.1',
    doctor: {
      deps: {
        platform: 'darwin', statfs: async () => ({ bavail: 100n * 1024n * 1024n, bsize: 1024n }),
        run: async (cmd, args, o) => {
          const said = { '/usr/bin/sw_vers': () => t.macos, '/usr/bin/xcode-select': () => bin, '/usr/bin/xcrun': () => '26.0' }[cmd];
          return said ? { code: 0, stdout: `${said()}\n`, stderr: '' } : runProgram(cmd, args, o);
        },
      },
    },
    end() { process.env.PATH = before; fs.rmSync(bin, { recursive: true, force: true }); },
  };
  for (const n of Object.keys(from)) t.put(n);
  t.swift.works();
  process.env.PATH = bin;
  return t;
}
