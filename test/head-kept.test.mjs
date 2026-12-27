// The log head beside the key is written with every event and not flushed to the disk each time. A Mac that
// loses its power or crashes at that moment can leave the file there with nothing in it. cut0 then takes the
// head it flushed a moment before, checks the log against that, and says so. A head that is missing, or that
// says something else, still stops the start.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { startTestDaemon, tmpDir, waitFor } from './helpers.mjs';
import { DAEMON } from '../src/store.mjs';

const ROOT = tmpDir('head-kept');
after(() => fs.rmSync(ROOT, { recursive: true, force: true }));

let n = 0;
// A cut0 that wrote events, was stopped, and whose Mac crashed: nothing says that its start may be a short one.
async function crashed() {
  const dataDir = path.join(ROOT, `d${n++}`);
  const o = { dataDir, keyDir: `${dataDir}-keys`, headKeptMs: 20 };
  const d = await startTestDaemon('head-kept', o);
  d.store.createProject(DAEMON, { id: 'film', title: 'Film' });
  const kept = path.join(o.keyDir, 'head.before.json');
  try {
    await waitFor(() => fs.existsSync(kept) && JSON.parse(fs.readFileSync(kept, 'utf8')).id === d.store.head().id, { everyMs: 10, timeoutMs: 5000 });
    assert.equal(fs.statSync(kept).mode & 0o777, 0o600);
  } finally { await d.stop(); }
  fs.rmSync(path.join(o.keyDir, 'checkpoint.json'), { force: true });
  return { o, head: path.join(o.keyDir, 'head.json'), kept };
}
const starts = async (o) => {
  const said = [];
  const was = console.log;
  console.log = (...a) => said.push(a.join(' '));
  try { const d = await startTestDaemon('head-kept', { ...o, quiet: false }); await d.stop(); return said.join('\n'); } finally { console.log = was; }
};

test('a head that a crash left empty is taken from the one flushed before it, and that is said', async () => {
  for (const [what, left] of [['empty', ''], ['nothing but zeros', Buffer.alloc(77)]]) {
    const { o, head } = await crashed();
    const was = JSON.parse(fs.readFileSync(head, 'utf8'));
    fs.writeFileSync(head, left);
    const said = await starts(o);
    assert.match(said, /head\.json.*(crash|power).*event \d+/s, what);
    assert.ok(JSON.parse(fs.readFileSync(head, 'utf8')).id >= was.id, what);
    assert.doesNotMatch(await starts(o), /head\.json/, `${what}: said once`);
  }
});

test('events cut off from before the head that was flushed still stop the start', async () => {
  const { o, head, kept } = await crashed();
  fs.writeFileSync(head, '');
  const h = JSON.parse(fs.readFileSync(kept, 'utf8'));
  fs.writeFileSync(kept, JSON.stringify({ id: h.id + 5, hash: 'a'.repeat(64) }));
  await assert.rejects(starts(o), /events were cut off the end/);
  fs.writeFileSync(head, '');
  fs.writeFileSync(kept, JSON.stringify({ id: h.id, hash: 'a'.repeat(64) }));
  await assert.rejects(starts(o), /no longer matches the head/);
});

test('a head that is missing or says something else stops the start as before, and so does an empty one with none before it', async () => {
  for (const [what, change, why] of [
    ['missing', ({ head }) => fs.rmSync(head), /head kept in the key folder is missing/],
    ['other words', ({ head }) => fs.writeFileSync(head, '{"id":1}'), /unreadable/],
    ['cut in the middle', ({ head }) => fs.truncateSync(head, 20), /unreadable/],
    ['none before it', ({ head, kept }) => { fs.writeFileSync(head, ''); fs.rmSync(kept); }, /unreadable/],
    ['both empty', ({ head, kept }) => { fs.writeFileSync(head, ''); fs.writeFileSync(kept, ''); }, /unreadable/],
    ['a link', ({ head, kept }) => { fs.rmSync(head); fs.symlinkSync('/dev/null', head); assert.ok(fs.existsSync(kept)); }, /unreadable/],
  ]) {
    const at = await crashed();
    change(at);
    await assert.rejects(starts(at.o), why, what);
  }
});
