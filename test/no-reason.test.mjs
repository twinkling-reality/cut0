// A reason that says nothing is none: a version an agent saves through cut0 is held to one of its own, and what was wrong
// with the one it gave is said with the form to give it in. What a folder holds is kept all the same (asks-why.test.mjs).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mint, startTestDaemon, tool } from './helpers.mjs';
import { madeFilm } from './loop-made.mjs';
import { DAEMON, extractorActor } from '../src/store.mjs';
import { noReason } from '../src/says-why.mjs';

let d;
let lane;
const P = 'lake';
const CLIP = 'a0000000000000001';
before(async () => {
  d = await startTestDaemon('no-reason', { workFolders: false, claudeCode: false, fcpWatch: false });
  d.store.createProject(DAEMON, { id: P, title: P });
  d.store.recordAsset(extractorActor('probe', 'ffprobe', 'test'), P, { id: CLIP, path: '/made-up/water.mov', type: 'video', probe: { type: 'video', bytes: 1000, width: 1920, height: 1080, duration: 60, duration_exact: '60', fps: 24, rate: '24', frames: 1440, codec: 'h264' } });
  lane = await mint(d, 'cutter', ['read', 'propose']);
});
after(async () => { await d?.stop(); });

test('what could be said of any version is no reason', () => {
  const at = { names: ['quieter', 'Ending'], before: { name: 'cut-1', reason: 'The song holds back, so the water is heard.' } };
  for (const [text, says] of [
    ['', /empty/], ['   ', /empty/], ['new version', /any version/], ['Updated as requested', /any version/], ['v3', /any version/], ["Per the owner's feedback at 0:31", /any version/],
    ['quieter', /only its name/], ['The quieter ending', /only its name/], ['<why this version: what it is for>', /form/],
    ['the song holds back so the water is heard', /reason of cut-1/],
  ]) assert.match(noReason(text, at) ?? 'a reason', says, text);
  for (const text of ['The song drops, so that the last words are heard', 'drops the pause', 'Tighter', '\u66f4\u5b89\u9759', 'Shorter: two shots said the same thing']) assert.equal(noReason(text, at), null, text);
});

test('propose refuses a version whose reason says nothing, and the form it shows works once filled in', async () => {
  const send = (o) => tool(d, lane, 'propose', { project: P, branches: [{ scene: 'Ending', label: 'Ending v1', ranges: [{ asset: CLIP, in: 0, out: 4 }], ...o }] });
  const first = await send({ rationale: 'It ends on the still water.' });
  assert.ok(first.status < 300, first.text);
  const [one] = first.json.records.branches;
  const count = () => d.store.listBranches({ project: P }).length;
  const n = count();
  const again = await send({ label: 'Ending v2', parent: one, rationale: 'New version of the ending' });
  assert.equal(again.status, 422);
  const said = JSON.stringify(again.json);
  assert.match(said, /branches\[0\]\.rationale/);
  assert.match(said, /only its name|any version/);
  assert.match(said, new RegExp(`what it does that ${one} does not`));
  const same = await send({ label: 'Ending v2', parent: one, rationale: 'it ends on the still water' });
  assert.equal(same.status, 422);
  assert.match(JSON.stringify(same.json), new RegExp(`the reason of ${one} word for word`));
  assert.equal(count(), n, 'nothing was saved');
  assert.equal((await send({ label: 'Ending v2', parent: one, rationale: 'The song drops, so that the last words are heard.' })).status, first.status);
  const many = await tool(d, lane, 'propose_many', { project: P, items: [{ branches: [{ scene: 'Ending', label: 'Ending v3', rationale: 'another try', ranges: [{ asset: CLIP, in: 0, out: 4 }] }] }] });
  assert.equal(many.status, 422, JSON.stringify(many.json));
});

test('a version found in a folder is kept without a reason, which is asked for at its save and again as each turn ends, until it is there', async (t) => {
  const f = await madeFilm('no-reason-file', { parts: ['Opening', 'Ending'] });
  t.after(() => f.d.stop());
  const chat = await f.chat();
  await f.look();
  const S = { session: 'aaaaaaaa-9' };
  await f.hear(chat.token, 'session_brief', S);
  await f.save('opening-v1', f.cut(['boat', 0, 4], ['gull', 1, 4]), { line: 'The boat leaves before anybody speaks.' });
  await f.hear(chat.token, 'version_faults', { ...S, at: 'step', cwd: f.work, files: [f.file('opening-v1')] });
  const end = () => f.hear(chat.token, 'version_faults', { ...S, at: 'end', cwd: f.work });
  await end();
  await f.hear(chat.token, 'turn_news', S);
  const file = f.write('opening-v2', f.cut(['boat', 0, 3], ['gull', 1, 4]), { after: 'v1', line: 'new version' });
  const text = await f.hear(chat.token, 'version_faults', { ...S, at: 'step', cwd: f.work, files: [file] });
  assert.match(text, /The reason of this version could be said of any version, so it is none\. Write it in the file, in this form: "line": "<why this version: what it does that b\d+ does not>"/);
  assert.equal(f.d.store.getBranch(f.branch('opening-v2'))?.label, 'Opening v2', 'the version itself is kept');
  const asks = /could be said of any version/;
  assert.match(await end(), asks, 'again as the turn ends');
  assert.doesNotMatch(await end(), asks, 'once in a turn');
  await f.hear(chat.token, 'turn_news', S);
  assert.match(await end(), asks, 'and as the next one ends');
  f.write('opening-v2', f.cut(['boat', 0, 3], ['gull', 1, 4]), { after: 'v1', line: 'The gull comes sooner, as the wait said nothing.' });
  await f.hear(chat.token, 'version_faults', { ...S, at: 'step', cwd: f.work, files: [file] });
  await f.hear(chat.token, 'turn_news', S);
  assert.doesNotMatch(await end(), /no reason|so it is none/);
  assert.match(f.d.store.getBranch(f.branch('opening-v2')).why, /The gull comes sooner/, 'the record says the reason the file gives now');
});
