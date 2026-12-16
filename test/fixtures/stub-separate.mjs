// A stand-in for tools/separate/separate_stream.py with the same protocol: each window comes back
// as speech at half the sound, music as the sound itself, and no effects. With --fail it stops
// after "ready", as a model that crashes would.
const fail = process.argv.includes('--fail');
process.stderr.write('ready\n');
let buf = Buffer.alloc(0);
process.stdin.on('data', (d) => {
  buf = Buffer.concat([buf, d]);
  for (;;) {
    if (buf.length < 4) return;
    const n = buf.readUInt32LE(0);
    if (n === 0) process.exit(0);
    if (fail) { process.stderr.write('the model failed\n'); process.exit(1); }
    if (buf.length < 4 + 4 * n) return;
    const x = new Float32Array(buf.buffer.slice(buf.byteOffset + 4, buf.byteOffset + 4 + 4 * n));
    buf = buf.subarray(4 + 4 * n);
    const head = Buffer.alloc(4);
    head.writeUInt32LE(n);
    process.stdout.write(head);
    process.stdout.write(Buffer.from(x.map((v) => v / 2).buffer));
    process.stdout.write(Buffer.from(x.buffer));
    process.stdout.write(Buffer.from(new Float32Array(n).buffer));
  }
});
process.stdin.on('end', () => process.exit(0));
