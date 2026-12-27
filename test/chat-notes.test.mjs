// A note by the clock of a film the owner was sent, from the chat to a shot that later cuts are checked for.
// The film is made here: four clips of one colour each, in two parts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { CHROME, launchChrome } from './cdp.mjs';
import { ROOT, boardGet, ownerPost, startTestDaemon, tool, waitFor } from './helpers.mjs';
import { tempDir } from './temp-folder.mjs';
import { DAEMON } from '../src/store.mjs';
import { EDIT_TABLE_COLUMNS } from '../src/edit-table.mjs';
import { initFilmKit } from '../src/kit/init.mjs';
import { buildKitPreview } from '../src/kit/preview.mjs';
import { saveProjectFormat } from '../src/work-folders/project-format.mjs';
import { keptShots } from '../src/kept-in-film.mjs';

const FPS = 24;
const ff = (...args) => execFileSync('ffmpeg', ['-nostdin', '-v', 'error', '-y', ...args], { encoding: 'utf8' });
const framesOf = (file) => Number(execFileSync('ffprobe', ['-v', 'error', '-count_frames', '-select_streams', 'v', '-show_entries', 'stream=nb_read_frames', '-of', 'csv=p=0', file], { encoding: 'utf8' }).trim());
// How light the corner is where the clock stands, 0 to 255, on a film of dark colours.
const lightest = (file, at) => Math.max(...execFileSync('ffmpeg', ['-nostdin', '-v', 'error', '-ss', String(at), '-i', file, '-frames:v', '1', '-vf', 'crop=200:90:0:0,format=gray', '-f', 'rawvideo', 'pipe:1']));

test('a time said in chat finds its shot, is kept at once, and a later cut that loses it says so', async (t) => {
  const dir = tempDir('cut0-chat-notes-');
  const footage = path.join(dir, 'footage');
  const film = path.join(dir, 'film');
  fs.mkdirSync(footage);
  const clip = Object.fromEntries(['navy', 'maroon', 'darkgreen', 'indigo'].map((c) => {
    const file = path.join(footage, `secret-${c}.mp4`);
    ff('-f', 'lavfi', '-i', `color=c=${c}:s=320x180:r=${FPS}:d=6`, '-f', 'lavfi', '-i', 'sine=330:d=6', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', file);
    return [c, file];
  }));
  initFilmKit(film, { title: 'Made up', project: 'made', fps: String(FPS), parts: ['Opening', 'Ending'] });
  const write = (part, shots) => {
    let at = 0;
    const lines = shots.map(([color, from, to], i) => {
      const frames = Math.round((to - from) * FPS);
      const row = { kind: 'pic', row: `${part[0]}${i + 1}`, media: path.basename(clip[color]), file: clip[color], src_in: from, src_out: to, rec_in: at, rec_out: at + frames, lane: 0, level_db: -12, framing: 'fill', scale: 100, speed: 100, trans_out: 'cut', role: 'video' };
      at += frames;
      return EDIT_TABLE_COLUMNS.map((c) => row[c] ?? '').join('\t');
    });
    fs.writeFileSync(path.join(film, `film/v1/${part.toUpperCase()}.tsv`), `${[EDIT_TABLE_COLUMNS.join('\t'), ...lines].join('\n')}\n`);
  };

  const d = await startTestDaemon('chat-notes', { dataDir: path.join(dir, 'data'), keyDir: path.join(dir, 'keys'), workFolders: false, claudeCode: false, fcpWatch: false });
  t.after(() => d.stop());
  assert.equal((await tool(d, d.leadToken, 'ingest', { project: 'made', folder: footage })).status, 200);
  await waitFor(() => d.store.listAssets('made').length === 4);
  const asset = (c) => d.store.db.prepare("SELECT asset FROM asset_paths WHERE project = 'made' AND path LIKE ?").get(`%secret-${c}.mp4`).asset;
  saveProjectFormat(d.store, DAEMON, 'made', { project_root: film, manifest: { path: 'film/v1/FILM.tsv' }, parts_dir: 'film/v1', sent_dir: 'film/v1/sent', last_sent_file: 'film/v1/LAST-SENT.txt', previews_dir: 'renders', fps: String(FPS), delivery: { mode: 'kit', tool: 'cut0 kit export' } });
  const send = (name, told, replies = null) => buildKitPreview(film, { name, sent: true, told, store: d.store, project: 'made', replies });
  const relay = (verdicts, version = 'cut-1') => tool(d, d.leadToken, 'relay', { project: 'made', version, verdicts });
  // What is kept, however it was said: the clip and its range.
  const keeps = () => keptShots(d.store, 'made').map((k) => [k.asset, k.in_s, k.out_s]);
  const said = () => d.store.listPrecedents({ project: 'made', classes: ['D', 'P'] }).filter((p) => p.voice === 'relayed').length;

  // No film was sent yet: a time points at nothing, and nothing is written.
  const early = await relay([{ text: 'too long', verdict: 'no', t: '0:01' }]);
  assert.equal(early.status, 422);
  assert.match(early.text, /is no film that was sent/);

  // 0 to 2 navy, 2 to 3.4 maroon, 3.4 to 5 green; then the ending, 5 to 8 indigo.
  write('Opening', [['navy', 0, 2], ['maroon', 1, 2.4], ['darkgreen', 0, 1.6]].map(([c, a, b]) => [c, a, Math.round(b * FPS) / FPS]));
  write('Ending', [['indigo', 2, 5]]);
  const one = await send('cut-1', 'The first cut.');
  assert.equal(one.phone.clock, true);
  assert.equal(framesOf(one.phone.path), one.total_frames, 'the clock adds no frame');
  assert.ok(lightest(one.phone.path, 1.5) > 220, 'the phone copy has the clock');
  assert.ok(lightest(one.preview.path, 1.5) < 120, 'the film it is made from has none');
  assert.deepEqual(one.kept_shots, { kept: [], lost: [], not_yet: [] });

  // Two times in one message, and one that a cut falls in.
  const first = await relay([
    { text: 'too long', verdict: 'no', t: '0:01' },
    { text: 'keep this', verdict: 'yes', t: '0:06' },
    { text: 'what is this', verdict: 'note', t: '0:03' },
  ]);
  assert.equal(first.status, 201, first.text);
  assert.deepEqual(first.json.items.map((x) => [x.kind, x.at.clock, x.at.part, x.at.shot]), [['rejection', '0:01', 'Opening', 1], ['pick', '0:06', 'Ending', 4], ['note', '0:03', 'Opening', 3]]);
  assert.deepEqual(first.json.items[2].at.or, { part: 'Opening', shot: 2, row: 'O2', name: 'shot 2 in Opening' });
  assert.deepEqual(first.json.say_back, ['0:01: shot 1 in Opening, noted', '0:06: shot 4 in Ending, kept', '0:03: shot 3 in Opening (or shot 2 in Opening: a cut falls in that second), noted']);
  assert.doesNotMatch(first.text, /secret/, 'an agent is told no file name');
  // Saying so is enough: it is kept now, and nothing waits for a press.
  const ending = [asset('indigo'), 2, 5];
  assert.deepEqual(keeps(), [ending]);

  // The same message again is not a second note. Past the end nothing of the message is written.
  const again = await relay([{ text: 'keep this', verdict: 'yes', t: '0:06' }]);
  assert.equal(again.json.duplicates, 1);
  assert.equal(again.json.items[0].id, first.json.items[1].id);
  const past = await relay([{ text: 'fine', verdict: 'yes', t: '0:02' }, { text: 'cut this', verdict: 'no', t: '3:12' }]);
  assert.equal(past.status, 422);
  assert.match(past.text, /cut-1 is 0:08 long: 3:12 is past its end/);
  assert.equal(said(), 3);

  // A second cut starts its ending later. What is said of the first still means the first.
  write('Opening', [['navy', 0, 5], ['maroon', 1, 2], ['darkgreen', 0, 1]]);
  // They found it too long, so an opening that is longer still does not go out with nothing said of it.
  await assert.rejects(send('cut-2', 'A longer opening.'), /takes back 1 thing they asked for:\n- They said "too long"/);
  // A comment they keep to themselves is named as one with no reply, and its words are not told.
  const mine = (await relay([{ text: 'quokka softly', verdict: 'note', t: '0:06', class: 'P' }])).json.items[0].id;
  const two = await send('cut-2', 'A longer opening.', [{ note: first.json.items[0].id, text: 'It is longer, so that the boat reaches the land.' }]);
  assert.ok(two.sent.without_reply.some((x) => x.note === mine && x.text === null) && !JSON.stringify(two).includes('quokka'), JSON.stringify(two.sent.without_reply));
  assert.equal(two.total_frames, 10 * FPS);
  assert.deepEqual(two.kept_shots, { kept: [{ id: first.json.items[1].id, shot: 4, said: [first.json.items[1].id] }], lost: [], not_yet: [] });
  // A no to a kept shot is a note about it: only letting go lets go.
  const late = await relay([{ text: 'a bit long', verdict: 'no', t: '0:06' }]);
  assert.deepEqual(late.json.say_back, ['0:06: shot 4 in Ending, noted, and still kept']);
  // On a cut it is the shot that begins there.
  const onCut = await relay([{ text: 'and this one', verdict: 'yes', t: '0:06' }], 'cut-2');
  assert.deepEqual([onCut.json.items[0].at.part, onCut.json.items[0].at.shot], ['Opening', 3]);
  assert.deepEqual(keeps(), [ending, [asset('darkgreen'), 0, 1]]);

  // Said twice it is kept once, and one word lets it go, in the chat as it was kept there.
  await relay([{ text: 'love it', verdict: 'yes', t: '0:07' }]);
  assert.equal(keeps().length, 2);
  assert.deepEqual((await relay([{ text: 'actually no', verdict: 'reversal', t: '0:07' }])).json.say_back, ['0:07: shot 4 in Ending, not kept any more']);
  assert.deepEqual(keeps(), [[asset('darkgreen'), 0, 1]]);
  assert.equal((await relay([{ text: 'back in', verdict: 'yes', t: '0:07' }])).status, 201);
  const go = await relay([{ text: 'you can drop that one', verdict: 'reversal', t: '0:06' }], 'cut-2');
  assert.deepEqual(go.json.say_back, ['0:06: shot 3 in Opening, not kept any more']);
  assert.deepEqual(keeps(), [ending]);
  const none = await relay([{ text: 'drop it', verdict: 'reversal', t: '0:01' }]);
  assert.equal(none.status, 422);
  assert.match(none.text, /nothing is kept at 0:01 in cut-1/);
  // What they pressed themselves no agent takes back.
  assert.equal((await ownerPost(d, 'keep', { project: 'made', asset: asset('navy'), in: 0, out: 2 })).status, 201);
  const theirs = await relay([{ text: 'drop it', verdict: 'reversal', t: '0:01' }]);
  assert.equal(theirs.status, 422);
  assert.match(theirs.text, /they kept shot 1 in Opening in cut0 itself/);
  const pressed = keptShots(d.store, 'made').find((k) => !k.said?.includes(k.id));
  assert.equal((await ownerPost(d, 'keep', { project: 'made', let_go: pressed.id })).status, 201);

  // A cut that plays less of it, and one that plays none of it: said, not refused.
  write('Ending', [['indigo', 2, 4]]);
  const three = await send('cut-3', 'A shorter ending.');
  assert.equal(three.kept_shots.lost[0].state, 'shortened');
  assert.match(three.line, /Cut 1\.0 s shorter than they keep it: shot 4 in Ending, from 0:07 in cut-2/);
  write('Ending', [['maroon', 3, 5]]);
  const four = await send('cut-4', 'The ending holds on the water, with no boat in it.');
  assert.match(four.line, /loses a shot the owner keeps\. Gone, and they keep it: shot 4 in Ending, from 0:07 in cut-2\./);
  const shown = (await boardGet(d, '/api/board/sent-films/timeline?project=made&name=cut-4')).json.keeps;
  assert.deepEqual([shown.kept.length, shown.lost.length, shown.lost[0].text], [0, 1, 'back in']);
  assert.equal((await boardGet(d, '/api/board/sent-films/timeline?project=made&name=cut-1')).json.keeps.kept[0].shot, 4);

  if (!fs.existsSync(CHROME) || process.env.CUT0_TEST_CHROME === '0') return;
  const chrome = await launchChrome();
  t.after(() => chrome.close());
  const tab = await chrome.tab();
  const errors = [];
  tab.on('Runtime.exceptionThrown', (p) => errors.push(p.exceptionDetails?.exception?.description ?? p.exceptionDetails?.text));
  await tab.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  await tab.navigate(d.bootstrap);
  const ev = (js) => tab.evaluate(`(async () => { ${js} })()`);
  const wait = (js) => waitFor(() => ev(`return ${js}`).catch(() => null), { timeoutMs: 15000 });
  const base = new URL(d.bootstrap).origin;
  await wait('!!document.querySelector(".phone-dock")');

  // Watch says what the cut lost, and lets it go there.
  await tab.navigate(`${base}/?project=made&view=watch&version=cut-4`);
  await wait('/loses a shot you keep/.test(document.querySelector("[data-testid=watch-lost]")?.innerText ?? "")');
  await ev('document.querySelector("[data-testid=watch-lost] [data-let-go]").click()');
  await wait('!document.querySelector("[data-testid=watch-lost]")');
  assert.equal(keeps().length, 0);

  // Keep on Watch keeps the shot itself, and lets it go again.
  await ev('document.querySelector("[data-testid=watch-video]").currentTime = 1');
  await wait('document.querySelector("[data-testid=watch-video]").currentTime === 1');
  await ev('document.querySelector("[data-testid=tap-to-note-btn]").click()');
  await wait('/Opening/.test(document.querySelector("[data-testid=resolved-shot]")?.innerText ?? "")');
  await ev('document.querySelector("[data-chip=keep]").click()');
  await ev('document.querySelector("[data-testid=watch-save-btn]").click()');
  await wait('!!document.querySelector("[data-testid=shot-kept]") && /^Kept/.test(document.querySelector("[data-testid=watch-toast]")?.innerText ?? "")');
  assert.deepEqual(keeps(), [[asset('navy'), 0, 5]]);
  await ev('document.querySelector("[data-testid=shot-kept] [data-let-go]").click()');
  await wait('!document.querySelector("[data-testid=shot-kept]")');
  assert.equal(keeps().length, 0);

  // Nothing waits to be confirmed anywhere: no page of its own, and an old link to it is the film.
  await tab.navigate(`${base}/?project=made&view=relays`);
  await wait('!!document.querySelector(".phone-dock") && !document.querySelector(".watch")');
  assert.deepEqual(await ev('return [...document.querySelectorAll(".phone-dock button")].map((b) => b.dataset.dockView)'), ['story', 'film', 'footage', 'settings']);
  assert.deepEqual(errors, []);

  // Sent from the command line, the answer has the line for the person, with the address of the film.
  const sent = execFileSync(process.execPath, [path.join(ROOT, 'bin/cut0.mjs'), 'kit', 'send', film, '--name', 'cut-5', '--told', 'The same film once more, so the address of it is new.', '--data', path.join(dir, 'data'), '--keys', path.join(dir, 'keys')], { encoding: 'utf8' });
  assert.match(sent, new RegExp(`\\ncut-5 is ready to watch: http://localhost:${d.port}/\\?project=made\\n$`));
});
