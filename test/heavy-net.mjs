// What goes past the gate of heavy work (src/heavy/gate.mjs), found by running: every heavy program that
// cut0 starts while no job holds it, with the line of cut0 that started it. A test asks for it itself
// (catchStrays), or the whole suite is listened to: with CUT0_STRAYS=<file> every test that starts a cut0
// in its own process writes there what went past, one line each, and none fails for it.
import fs from 'node:fs';
import path from 'node:path';
import { hearStray } from '../src/heavy/job.mjs';

// Over in a moment, whatever the file: a reading of what macOS or a file says, or of a tool's version.
const LIGHT = /(^|[\s/])(sysctl|ffprobe|lsof)\s|\s(-version|-decoders|-encoders|version|--info)$/;
// The first line of cut0 under the ones every tool is started through.
const starter = (stack) => stack.split('\n').map((l) => /(?:src|test|bin)\/[^\s()]+\.mjs:\d+/.exec(l)?.[0]).find((l) => l && !/heavy-net|src\/heavy\/|src\/media\.mjs/.test(l)) ?? 'somewhere in src/media.mjs';
const said = (child) => {
  const all = (child?.spawnargs ?? []).map(String);
  if (LIGHT.test(all.join(' '))) return null;
  // The tool itself, past what it is niced with. No file is named.
  const tool = all.map((a) => path.basename(a)).find((a) => /^(ffmpeg|sips|swiftc|llama|python|node|cut0)/.test(a)) ?? path.basename(all[0] ?? 'a program');
  const limit = Error.stackTraceLimit;
  Error.stackTraceLimit = 40;
  const { stack } = new Error('stray');
  Error.stackTraceLimit = limit;
  return `${tool} from ${starter(stack)}`;
};

// What went past since: an array that fills. What a test starts for itself is left out.
export function catchStrays() {
  const found = [];
  hearStray((child) => { const l = said(child); if (l && !/ from test\//.test(l)) found.push(l); });
  return found;
}
export function netFromEnv(file = process.env.CUT0_STRAYS) {
  if (!file) return;
  hearStray((child) => { const l = said(child); if (l && !/ from test\//.test(l)) fs.appendFileSync(file, `${l}  in ${path.basename(process.argv[1] ?? '')}\n`); });
}
