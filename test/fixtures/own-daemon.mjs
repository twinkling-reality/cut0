// A daemon in a process of its own, so a test sees whether a request ends it: the options as JSON in
// the first argument, and where to find it as the first line it prints.
import { startDaemon } from '../../src/daemon.mjs';

const d = await startDaemon(JSON.parse(process.argv[2]));
process.stdout.write(`${JSON.stringify({ port: d.port, leadToken: d.leadToken, ownerSession: d.ownerSession })}\n`);
process.on('SIGTERM', async () => { await d.stop(); process.exit(0); });
