// The reading half of a Final Cut library import (copy, read, content ids, steps) in its own
// process: the daemon stays responsive, and the work runs at the QoS it was started under. Reads
// its input as JSON on stdin and writes { result }, { refusal } or { error } as JSON on stdout.
import { readSide } from './connector.mjs';
import { Refusal } from '../refusal.mjs';

const chunks = [];
for await (const c of process.stdin) chunks.push(c);
let msg;
try {
  const input = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  msg = { result: await readSide({ ...input, log: (line) => process.stderr.write(`${line}\n`) }) };
} catch (e) {
  msg = e instanceof Refusal ? { refusal: { problems: e.problems, status: e.status } } : { error: String(e?.message ?? e).split('\n')[0] };
}
process.stdout.write(JSON.stringify(msg));
