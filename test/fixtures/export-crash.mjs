// A daemon that dies at one step of an export's write, as a crash would: node export-crash.mjs
// <data folder> <step>, step "written" (the file written, not yet recorded) or "recorded" (recorded,
// not yet in place). Prints "PORT <n>" once it listens.
import { startTestDaemon } from '../helpers.mjs';

const [dataDir, at] = process.argv.slice(2);
const d = await startTestDaemon('export-crash', {
  dataDir,
  exportStep: (step) => { if (step === at) process.kill(process.pid, 'SIGKILL'); },
});
process.stdout.write(`PORT ${d.port}\n`);
