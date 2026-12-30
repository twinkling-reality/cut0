// The press that keeps a shot for all their films, where it stands: under a shot they like on the Film page, and among what was
// learned in another film, where it is taken back. The films are made here, of clips of one colour each.
// CUT0_LOVED_SHOTS names a folder for pictures of both.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { CHROME, launchChrome } from './cdp.mjs';
import { startTestDaemon, tool, waitFor } from './helpers.mjs';
import { tempDir } from './temp-folder.mjs';
import { DAEMON } from '../src/store.mjs';
import { EDIT_TABLE_COLUMNS } from '../src/edit-table.mjs';
import { initFilmKit, partFileName } from '../src/kit/init.mjs';
import { buildKitPreview } from '../src/kit/preview.mjs';
import { saveProjectFormat } from '../src/work-folders/project-format.mjs';

const FPS = 24;
const skip = process.env.CUT0_TEST_CHROME === '0' ? 'CUT0_TEST_CHROME=0' : !fs.existsSync(CHROME) && 'Google Chrome is not installed';
const SHOTS = process.env.CUT0_LOVED_SHOTS ?? null;

test('one press under a shot they like keeps it for all their films, and one in any film takes it back', { timeout: 170000, skip }, async (t) => {
  const dir = tempDir('cut0-kept-for-all-page-');
  const [footage, film] = [path.join(dir, 'footage'), path.join(dir, 'film')];
  fs.mkdirSync(footage);
  const clip = Object.fromEntries(['navy', 'maroon', 'darkgreen'].map((c) => {
    const file = path.join(footage, `${c}.mp4`);
    execFileSync('ffmpeg', ['-nostdin', '-v', 'error', '-y', '-f', 'lavfi', '-i', `color=c=${c}:s=320x180:r=${FPS}:d=6`, '-f', 'lavfi', '-i', 'sine=330:d=6', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', file]);
    return [c, file];
  }));
  initFilmKit(film, { title: 'The lagoon', project: 'lagoon', fps: String(FPS), parts: ['Opening', 'Lake'] });
  fs.mkdirSync(path.join(film, '3d'));
  fs.writeFileSync(path.join(film, '3d/opening.blend'), 'made up');
  const write = (part, shots) => {
    let at = 0;
    const lines = shots.map(([color, from, to], i) => {
      const frames = (to - from) * FPS;
      const row = { kind: 'pic', row: `${part[0]}${i + 1}`, media: path.basename(clip[color]), file: clip[color], src_in: from, src_out: to, rec_in: at, rec_out: at + frames, lane: 0, level_db: -12, framing: 'fill', scale: 100, speed: 100, trans_out: 'cut', role: 'video' };
      at += frames;
      return EDIT_TABLE_COLUMNS.map((c) => row[c] ?? '').join('\t');
    });
    fs.writeFileSync(path.join(film, 'film/v1', partFileName(part)), `${[EDIT_TABLE_COLUMNS.join('\t'), ...lines].join('\n')}\n`);
  };
  const d = await startTestDaemon('kept-for-all-page', { dataDir: path.join(dir, 'data'), keyDir: path.join(dir, 'keys'), workFolders: false, claudeCode: false, fcpWatch: false });
  t.after(() => d.stop());
  for (const [id, title] of [['lagoon', 'The lagoon'], ['fjord', 'The fjord']]) d.store.createProject(DAEMON, { id, title });
  assert.equal((await tool(d, d.leadToken, 'ingest', { project: 'lagoon', folder: footage })).status, 200);
  await waitFor(() => d.store.listAssets('lagoon').length === 3);
  saveProjectFormat(d.store, DAEMON, 'lagoon', { project_root: film, manifest: { path: 'film/v1/FILM.tsv' }, parts_dir: 'film/v1', sent_dir: 'film/v1/sent', last_sent_file: 'film/v1/LAST-SENT.txt', previews_dir: 'renders', fps: String(FPS), duration_basis: 'frames' });
  write('Opening', [['navy', 0, 2]]);
  write('Lake', [['maroon', 1, 3], ['darkgreen', 0, 2]]);
  await buildKitPreview(film, { name: 'cut-1', sent: true, told: 'A new opening.', store: d.store, project: 'lagoon' });
  const opening = d.store.db.prepare("SELECT asset FROM asset_paths WHERE project = 'lagoon' AND path = ?").get(clip.navy).asset;
  // What they said of it goes along: in the chat, on the cut that has it.
  const LOVED = 'This opening is exactly what I love';
  assert.equal((await tool(d, d.leadToken, 'relay', { project: 'lagoon', version: 'cut-1', verdicts: [{ text: LOVED, verdict: null, t: '0:01' }] })).status, 201);
  const guide = { title: 'Things of the trip in a 3D scene', goal: 'What they brought home drops into place', why: 'They asked for no list of clips.', subgoals: [{ label: 'The drop', steps: [{ do: 'Let them fall one after another', why: 'together they were a mess', check: 'each lands by itself' }] }], made: { clips: [opening], file: '3d/opening.blend', ai_made: true } };

  const chrome = await launchChrome();
  t.after(() => chrome.close());
  const tab = await chrome.tab();
  const errors = [];
  tab.on('Runtime.exceptionThrown', (p) => errors.push(p.exceptionDetails?.exception?.description ?? p.exceptionDetails?.text));
  await tab.send('Runtime.enable');
  const size = (width, height, mobile = false) => tab.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 2, mobile });
  const ev = (js) => tab.evaluate(`(async () => { ${js} })()`);
  const wait = (js) => waitFor(() => ev(`return ${js}`).catch(() => null), { timeoutMs: 20000 }).catch(async () => { await shot('failed'); assert.fail(`waited for ${js}; the page: ${await ev('return document.body.innerText')}; ${errors.join(' | ')}`); });
  const key = async (k) => { for (const type of ['keyDown', 'keyUp']) await tab.send('Input.dispatchKeyEvent', { type, key: k, code: k }); };
  const press = (act) => ev(`document.querySelector('[data-act="${act}"]').click()`);
  const line = () => ev('const x = document.querySelector(".cut-all"); return x && [...x.children].map((y) => y.innerText.trim())');
  const says = async (want) => { await waitFor(async () => JSON.stringify(await line()) === JSON.stringify(want), { timeoutMs: 20000 }).catch(() => {}); assert.deepEqual(await line(), want); };
  const shot = async (name) => { if (!SHOTS) return; await new Promise((r) => { setTimeout(r, 600); }); fs.mkdirSync(SHOTS, { recursive: true }); fs.writeFileSync(path.join(SHOTS, `${name}.png`), Buffer.from((await tab.send('Page.captureScreenshot', { format: 'png' })).data, 'base64')); };
  const base = new URL(d.bootstrap).origin;
  const open = async (query) => { await tab.navigate(`${base}/?project=${query}`); };
  await size(1280, 800);
  await tab.navigate(d.bootstrap);
  await wait('!!document.querySelector(".frame-views")');
  await open('lagoon');
  await wait('document.querySelectorAll(".cut-part").length === 2');

  // Nothing of it stands there before they like the shot, and nothing while the film plays.
  await key('Home');
  await wait('!!document.querySelector("[data-act=like]:not([hidden])")');
  assert.equal(await line(), null);
  await press('like');
  await says(['Keep For All Films']);
  await shot('film-1-press');
  await key('ArrowRight');
  await says(null);
  await key('ArrowLeft');
  await says(['Keep For All Films']);
  await ev('document.querySelector(".cut video").play()');
  await wait('!document.querySelector(".cut video").paused && !document.querySelector(".cut-all")');
  await ev('document.querySelector(".cut video").pause()');
  await key('ArrowLeft'); await key('ArrowLeft');
  await says(['Keep For All Films']);

  // Kept with what there is of it; what is written later of how it was made goes along with another press of theirs.
  await press('all-films');
  await says(['Kept for all films. How it was made is not written down yet.', 'Take Back']);
  await shot('film-2-kept');
  const made = await tool(d, d.leadToken, 'propose', { project: 'lagoon', guides: [guide] });
  assert.equal(made.status, 201, made.text);
  await says(['Kept for all films. How it was made is written down now.', 'Add It', 'Take Back']);
  await shot('film-3-more');
  await press('all-add');
  await says(['Kept for all films, with how it was made and its file.', 'Take Back']);
  await shot('film-4-with-how');
  await press('all-back');
  await says(['Keep For All Films']);
  await press('all-films');
  await says(['Kept for all films, with how it was made and its file.', 'Take Back']);

  // On a phone it stands over the field.
  await size(390, 844, true);
  await open('lagoon');
  await wait('!!document.querySelector(".cut-side .cut-all")');
  const at = await ev('const [a, f, b] = [".cut-all", ".cut-say", ".cut-set"].map((x) => document.querySelector(x).getBoundingClientRect()); return { over: a.bottom <= f.top + 1, in: a.left >= 0 && a.right <= innerWidth && f.bottom <= innerHeight + 1, high: b.height }');
  assert.deepEqual(at, { over: true, in: true, high: 44 });
  await shot('film-5-phone');

  // Another film has it among what was learned, with the film it is from, and one press there takes it back.
  await size(1280, 800);
  await open('fjord');
  await wait('!!document.querySelector(".frame-view[data-view=settings]")');
  await ev('document.querySelector(".frame-view[data-view=settings]").click()');
  await wait('[...document.querySelectorAll("button")].some((x) => /^learned/i.test(x.innerText.trim()))');
  await shot('learned-0-settings');
  await ev('[...document.querySelectorAll("button")].find((x) => /^learned/i.test(x.innerText.trim())).click()');
  await wait('!!document.querySelector(".mk-open[data-way=all-films] .mk-moment")');
  const words = (sel) => ev(`return [...document.querySelectorAll(${JSON.stringify(sel)})].map((x) => x.innerText.replace(/\\s+/g, ' ').trim())`);
  await wait('!!document.querySelector(".mk-open[data-way=all-films] .ln-pic > img")');
  assert.deepEqual(await words('.mk-card .ln-strip'), ['Kept for all films 1']);
  assert.deepEqual([await words('.mk-what'), await words('.mk-stands'), await words('.mk-keep')], [['Things of the trip in a 3D scene'], ['From The lagoon'], ['Take it back']]);
  assert.deepEqual(await words('.mk-head .mk-words'), ['In your other films your agents can offer such a thing, made of what those films have.']);
  assert.deepEqual(await words('.mk-told p'), [`They are told \u201c${LOVED}\u201d`, 'How it was made: Things of the trip in a 3D scene, in 3d/opening.blend']);
  assert.equal(await ev('const x = document.querySelector(".mk-stands"); return x.scrollWidth <= x.clientWidth'), true, 'the name of the film is whole');
  await shot('learned-1');
  await ev('document.querySelector(".mk-keep").click()');
  await wait('!document.querySelector(".mk-moment") && !document.querySelector(".ln-looking")');
  assert.equal(d.store.db.prepare("SELECT count(*) n FROM level_records WHERE kind = 'reference' AND status = 'standing'").get().n, 0);
  await shot('learned-2-gone');
  assert.deepEqual(errors, []);
});
