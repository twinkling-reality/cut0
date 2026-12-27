// The model on this Mac fills the form where nobody looked (src/happenings/by-mac.mjs), and the step that does it when
// nothing else is to be done (src/ingest/handlers/look-here.mjs). The model is a stand-in here: no picture is read.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { shortOf } from '../src/door-tools/happenings.mjs';
import { lineFrom, lookNext, nextHere } from '../src/happenings/by-mac.mjs';
import { findLines } from '../src/happenings/search.mjs';
import { leftToLook, readHappenings } from '../src/happenings.mjs';
import { sheetsOf, writeForm } from '../src/happenings/write.mjs';
import { createLookHere } from '../src/ingest/handlers/look-here.mjs';
import { DAEMON, agentActor, openStore } from '../src/store.mjs';
import { madeTrip } from './happenings-made.mjs';
import { tempDir } from './temp-folder.mjs';

const reader = (store) => ({ owner: false, seen: (p, cls) => cls === 'D', shown: (x) => store.heldOf(x.asset) !== true, speechSeen: () => false, lane: 'looker' });
const film = (name) => { const dir = tempDir(name); const store = openStore(path.join(dir, 'cut0.db')); return { dir, store, made: madeTrip(store, 'trip'), read: reader(store) }; };
// What the stand-in was shown and asked; it answers as the model does, with a sentence of its own for each clip.
const model = (say = (n) => `the bald man in an orange jacket throws the ${n}. ball`) => {
  const m = { shown: [], asked: [] };
  m.stills = async ({ file, hold, times }) => { m.shown.push({ file, hold, times }); return { frames: times.map((t) => ({ t, path: 'none' })), cleanup: async () => {} }; };
  m.ask = async ({ frames, prompt }) => { m.asked.push(prompt); const n = m.shown.length; return frames.length ? `\`\`\`json\n${JSON.stringify({ what: say(n), at: frames.at(-1).t + 0.2, size: 'wide', camera: 'still', things: ['ball', 'Grass', 'none'], people: ['the bald man with a beard in an orange jacket'], wrong: 'none' })}\n\`\`\`` : JSON.stringify({ title: 'The man throws balls | in the grass.', what: 'He throws one after another.', comes_back: ['ball'] }); }; return m;
};
const look = (f, m, more = {}) => lookNext(f.store, 'trip', f.read, { fileOf: (a) => `/made/${a}`, stills: m.stills, ask: m.ask, ...more });

test('the model on this Mac writes one clip of each thing that was filmed first, then two more, then the rest, and it is said to be the model\'s', async () => {
  const f = film('mac-look'); const m = model(); const { store, read } = f; const n = [1, 1, 1, 1, 1, 1, 1, 2, 2, 2, 2, 2, 2, 2]; const did = []; for (const _ of n.slice(7)) did.push((await look(f, m)).clips);
  let hs = readHappenings(store, 'trip', read).happenings; assert.deepEqual(hs.map((h) => h.clips.filter((c) => c.what).length), [1, 1, 1, 1, 1, 1, 1], 'each thing can be found as soon as may be'); for (const _ of n.slice(7)) did.push((await look(f, m)).clips); assert.deepEqual(did, n); hs = readHappenings(store, 'trip', read).happenings; assert.deepEqual(hs.map((h) => h.clips.filter((c) => c.what).length), [3, 3, 3, 3, 3, 3, 3]); assert.ok(hs.every((h) => h.title === 'The man throws balls in the grass' && h.by.what === 'local' && h.seen === 'part'));
  assert.match(shortOf(hs[0]).by, /model on this Mac/); assert.equal(shortOf(hs[0]).looked_at, false, 'nobody looked at it'); assert.equal(leftToLook(hs).length, 7); const c = hs[0].clips.find((x) => x.what); assert.match(c.what, /^The bald man with a beard in an orange jacket throws/); assert.equal(c.by, 'local'); assert.deepEqual(c.words, ['ball', 'grass']); assert.equal(c.wrong, null); assert.ok(c.at_s > 0 && c.at_s < c.s); assert.deepEqual(hs[3].who.map((p) => p.key), ['p1'], 'one man over the whole film');
  let r; do { r = await look(f, m); } while (r); hs = readHappenings(store, 'trip', read).happenings; assert.ok(hs.every((h) => h.clips.every((x) => x.what))); assert.equal(m.shown.length, f.made.clips.length, 'each clip is looked at once'); assert.ok(findLines(store, 'trip', read, ['throws ball']).length); store.close();
});

test('what somebody saw is not asked again and lies over the model\'s words, also when it comes while the model looks', async () => {
  const f = film('mac-over'); const m = model(); const { store, read } = f; const [a] = sheetsOf(store, 'trip', read); await look(f, m); assert.equal(readHappenings(store, 'trip', read).happenings[0].by.what, 'local');
  writeForm(store, agentActor('looker', { tool: 'test' }), 'trip', [`A ${a.h.id}.${a.code} | They row out | They row and sing`, ...a.rows.map((r) => `A${r.n} | they row, the ${r.n}. time`)].join('\n'), read);
  const [h] = readHappenings(store, 'trip', read).happenings; assert.equal(h.title, 'They row out'); assert.ok(h.clips.every((c) => c.by === undefined || c.by === 'agent')); assert.notEqual(nextHere(store, 'trip', read).h.id, h.id);
  // Somebody writes while the model still looks: its answer is dropped.
  const b = sheetsOf(store, 'trip', read)[0]; const slow = model(); const ask = slow.ask; slow.ask = async (x) => { if (x.frames.length) writeForm(store, agentActor('looker', { tool: 'test' }), 'trip', [`A ${b.h.id}.${b.code} | They buy bread | They buy bread`, ...b.rows.map((r) => `A${r.n} | they buy, the ${r.n}. time`)].join('\n'), read); return ask(x); };
  assert.deepEqual(await look(f, slow), { happening: b.h.id, clips: 0 }); assert.equal(readHappenings(store, 'trip', read).happenings[1].title, 'They buy bread'); store.close();
});

test('the model is shown nothing that is held back, also when it is held back while it looks', async () => {
  const f = film('mac-held'); const { store, read, made } = f; const boat = made.of('boat'); store.hold(DAEMON, { asset: boat[0], hold: true }); store.hold(DAEMON, { asset: boat[1], hold: [[0, 2]] });
  const m = model(); const ask = m.ask; let once = true; m.ask = async (x) => { if (!x.frames.length && once) { once = false; store.hold(DAEMON, { asset: boat[2], hold: true }); } return ask(x); }; let r; do { r = await look(f, m); } while (r);
  assert.ok(!m.shown.some((s) => s.file.endsWith(boat[0]))); const part = m.shown.find((s) => s.file.endsWith(boat[1])); assert.ok(part.times.every((t) => t > 2)); assert.deepEqual(part.hold, [[0, 2]]);
  const lines = store.db.prepare("SELECT asset FROM range_facts WHERE kind = 'shot_description'").all().map((x) => x.asset); assert.ok(!lines.includes(boat[0])); assert.ok(!lines.includes(boat[2])); assert.ok(lines.includes(boat[1])); store.close();
});

test('what the model saw of a clip that is held back before it is written stands in no title and no line of another clip', async () => {
  for (const hold of [true, [[2, 4]]]) {
    const f = film('mac-title'); const { store, read } = f; const m = model((n) => (n === 8 ? 'a quokka weeps on the shore' : 'they row over the lake')); const ask = m.ask; let id = null;
    for (let i = 0; i < 7; i++) await look(f, m); m.ask = async (x) => { if (x.frames.length) { if (m.shown.length === 8) id = m.shown[7].file.split('/').at(-1); return ask(x); } if (!store.heldOf(id)) store.hold(DAEMON, { asset: id, hold }); return JSON.stringify({ title: /quokka/.test(x.prompt) ? 'A quokka weeps' : 'They row', what: 'On the lake', comes_back: [] }); };
    assert.deepEqual((await look(f, m)).clips, 0); assert.ok(!JSON.stringify(readHappenings(store, 'trip', read)).includes('quokka')); let r; do { r = await look(f, m); } while (r); assert.equal(readHappenings(store, 'trip', read).happenings[0].title, 'They row'); store.close();
  }
});

test('an answer that cannot be read or says nothing leaves a clip without words, and is not asked for again and again', async () => {
  assert.equal(lineFrom('no idea', { s: 4, times: [1, 2] }), null); assert.equal(lineFrom('{"what":"none"}', { s: 4, times: [1, 2] }), null); assert.equal(lineFrom('{"what":"A dog | runs\\nfast"}', { s: 4, times: [1, 2] }).what, 'A dog runs fast');
  const f = film('mac-bad'); const m = model((n) => (n % 2 ? '' : 'a dog runs over the grass')); const skip = new Set(); let r; let n = 0; do { r = await look(f, m, { skip }); n++; } while (r && n < 60);
  assert.equal(r, null); assert.equal(m.shown.length, f.made.clips.length); assert.equal(skip.size, m.shown.filter((_, i) => !(i % 2)).length); f.store.close();
});

test('the step runs only where the person turned it on, makes room for other work, and lets the model go', async () => {
  const f = film('mac-step'); const { store, dir } = f; const m = model(); const models = path.join(dir, 'models', 'qwen3-vl-8b'); let back = null; let up = 0; let down = 0; let on = false; const was = store.settingOf; store.settingOf = (p, n) => (n === 'look.here' ? on : was(p, n));
  const h = createLookHere({ store, dataDir: dir, dirs: { work: dir }, log: () => {}, localFile: (p, a) => `/made/${a}` }, { stepBack: async () => back, start: async () => { up++; return { url: 'http://127.0.0.1:1', stop: async () => { down++; } }; }, call: async (x) => ({ text: await m.ask(x) }), stills: ({ file, hold, timestamps }) => m.stills({ file, hold, times: timestamps }) });
  const job = { id: 1, project: 'trip' }; assert.equal((await h.lookHere(job)).status, 'skipped'); assert.equal(h.queue('trip'), null, 'it is off'); on = true; assert.match((await h.lookHere(job)).note, /not on this Mac/);
  fs.mkdirSync(models, { recursive: true }); for (const x of ['Qwen3-VL-8B-Instruct-Q4_K_M.gguf', 'mmproj-F16.gguf']) fs.writeFileSync(path.join(models, x), ''); const queued = h.queue('trip'); assert.equal(queued.kind, 'look-here'); assert.equal(h.queue('trip').id, queued.id, 'one step for a film'); assert.equal(up, 0);
  back = 'first'; assert.match((await h.lookHere(job)).steppedBack, /nothing else/); assert.equal(up, 0, 'the model is not even begun'); back = null; const ask = m.ask; m.ask = async (x) => { if (m.shown.length > 7) back = 'memory'; return ask(x); }; assert.match((await h.lookHere(job)).steppedBack, /memory/); assert.deepEqual([up, down], [1, 1]); const had = m.shown.length; assert.ok(had >= 8 && had < 12, String(had));
  back = null; m.ask = ask; const old = store.enqueueJob({ project: 'trip', ref: f.made.clips[0].id, kind: 'prints', later: true }); assert.match((await h.lookHere(job)).steppedBack, /nothing else/, 'what is caught up on goes before it'); assert.equal(store.nextJob(['gpu', 'decode'], {})?.kind, 'prints'); store.db.prepare("UPDATE main.jobs SET status = 'done' WHERE id = ?").run(old.id); const done = await h.lookHere(job); assert.equal(done.data.clips + had, f.made.clips.length); assert.deepEqual([up, down], [2, 2]); assert.equal(store.nextJob(['gpu'], {})?.kind, 'look-here'); store.close();
});
