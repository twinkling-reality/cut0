// The story beside the film (src/board/cut-story.js): its parts in order with what each is for, the one it is in open as
// it plays with why the shot there is there, and a technique named on the picture when it happens, with every place of it
// a press away. What the story says is read once by src/film-story.mjs (film-story.test.mjs); here it is made up.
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
const PARTS = ['Morning', 'The lake', 'Evening'];
const SHOTS = { Morning: [['navy', 0, 2]], 'The lake': [['maroon', 0, 3], ['darkgreen', 0, 2]], Evening: [['navy', 3, 5]] };
const TELLS = {
  premise: 'A day nobody planned.',
  parts: { Morning: ['Waking up', 'It starts slowly.'], 'The lake': ['The reason', 'What they came for.'], Evening: [null, null] },
  why: { 1: 'Nobody is awake yet.', 2: 'Wide, before anything moves. The rest is measured against it.', 4: 'It ends where it began.' },
  techniques: [{ id: 'hold', label: 'Hold', what: 'It stays longer.', places: [{ shot: 2, at_s: 2.8, from_s: 2.2, to_s: 3.2, line: null }, { shot: 4, at_s: 8, from_s: 7, to_s: 8.6, line: null }] },
    // One they know already, and seldomer in this cut.
    { id: 'l-cut', label: 'L-cut', what: 'The sound goes on.', known: true, places: [{ shot: 2, at_s: 2.3, from_s: 1.5, to_s: 3, line: null }] }],
};

test('the story opens with the film, tells why each shot is there, and names a technique where it happens', { timeout: 80000 }, async (t) => {
  if (!fs.existsSync(CHROME) || process.env.CUT0_TEST_CHROME === '0') return;
  const dir = tempDir('cut0-film-story-page-');
  const footage = path.join(dir, 'footage');
  const film = path.join(dir, 'film');
  fs.mkdirSync(footage);
  for (const c of ['navy', 'maroon', 'darkgreen']) execFileSync('ffmpeg', ['-nostdin', '-v', 'error', '-y', '-f', 'lavfi', '-i', `color=c=${c}:s=320x180:r=${FPS}:d=6`, '-f', 'lavfi', '-i', 'sine=330:d=6', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', path.join(footage, `${c}.mp4`)]);
  initFilmKit(film, { title: 'Made up', project: 'made', fps: String(FPS), parts: PARTS });
  for (const part of PARTS) {
    let at = 0;
    const lines = SHOTS[part].map(([color, from, to], i) => {
      const row = { kind: 'pic', row: `${part[0]}${i + 1}`, media: `${color}.mp4`, file: path.join(footage, `${color}.mp4`), src_in: from, src_out: to, rec_in: at, rec_out: at + (to - from) * FPS, lane: 0, level_db: -12, framing: 'fill', scale: 100, speed: 100, trans_out: 'cut', role: 'video' };
      at = row.rec_out;
      return EDIT_TABLE_COLUMNS.map((c) => row[c] ?? '').join('\t');
    });
    fs.writeFileSync(path.join(film, 'film/v1', partFileName(part)), `${[EDIT_TABLE_COLUMNS.join('\t'), ...lines].join('\n')}\n`);
  }
  const d = await startTestDaemon('film-story-page', { dataDir: path.join(dir, 'data'), keyDir: path.join(dir, 'keys'), workFolders: false, claudeCode: false, fcpWatch: false });
  t.after(() => d.stop());
  assert.equal((await tool(d, d.leadToken, 'ingest', { project: 'made', folder: footage })).status, 200);
  await waitFor(() => d.store.listAssets('made').length === 3);
  saveProjectFormat(d.store, DAEMON, 'made', { project_root: film, manifest: { path: 'film/v1/FILM.tsv' }, parts_dir: 'film/v1', sent_dir: 'film/v1/sent', last_sent_file: 'film/v1/LAST-SENT.txt', previews_dir: 'renders', fps: String(FPS), duration_basis: 'frames' });
  await buildKitPreview(film, { name: 'cut-1', sent: true, told: 'The whole day.', store: d.store, project: 'made' });

  const chrome = await launchChrome();
  t.after(() => chrome.close());
  const tab = await chrome.tab();
  const errors = [];
  tab.on('Runtime.exceptionThrown', (p) => errors.push(p.exceptionDetails?.exception?.description ?? p.exceptionDetails?.text));
  const size = (width, height, mobile = false) => tab.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile });
  const ev = (js) => tab.evaluate(`(async () => { ${js} })()`);
  const wait = (js) => waitFor(() => ev(`return ${js}`).catch(() => null), { timeoutMs: 15000 });
  const key = async (k) => { for (const type of ['keyDown', 'keyUp']) await tab.send('Input.dispatchKeyEvent', { type, key: k, code: k }); };
  const words = (sel) => ev(`return [...document.querySelectorAll(${JSON.stringify(sel)})].map((x) => x.innerText.replace(/\\s+/g, ' ').trim())`);
  const at = () => ev('return document.querySelector(".cut video").currentTime');
  // The story of the cut as it is read, from the cut's own parts and shots; `none` where nobody said anything of it.
  const tells = (none = false) => tab.send('Page.addScriptToEvaluateOnNewDocument', { source: `(() => {
    const T = ${JSON.stringify(none ? { ...TELLS, premise: null, parts: {}, why: {}, techniques: [] } : TELLS)};
    const real = window.realFetch ??= window.fetch;
    window.fetch = async (url, how) => {
      if (!String(url).includes('/film-cut/story')) return real(url, how);
      const { cut } = await (await real('/api/board/film-cut?project=made', how)).json();
      return new Response(JSON.stringify({ project: 'made', name: cut.name, premise: T.premise, techniques: T.techniques.map((x) => ({ ...x, count: x.places.length })),
        parts: cut.parts.map((p) => ({ ...p, role: T.parts[p.name]?.[0] ?? null, line: T.parts[p.name]?.[1] ?? null })),
        shots: cut.shots.map((s) => ({ index: s.index, part: s.part, in_s: s.in_s, out_s: s.out_s, why: T.why[s.index] ?? null, techniques: T.techniques.filter((x) => x.places.some((p) => p.shot === s.index)).map((x) => x.id) })) }), { headers: { 'content-type': 'application/json' } });
    };
  })()` });
  const base = new URL(d.bootstrap).origin;
  const open = async () => { await tab.navigate(`${base}/?project=made`); await wait('document.querySelectorAll(".cut-part").length === 3'); };
  await size(1280, 800);
  await tab.navigate(d.bootstrap);
  await wait('!!document.querySelector(".frame-views")');

  // Nobody said anything of it: what was said of it stands alone.
  await tells(true);
  await open();
  assert.deepEqual([await words('.cut-title'), await words('.cut-tab')], [['Notes'], []]);

  // Before it begins the whole story is there.
  await tells();
  await open();
  await wait('document.querySelectorAll(".story-part").length === 3');
  assert.deepEqual(await words('.cut-tab'), ['Story', 'Notes']);
  assert.deepEqual(await words('.story-premise'), ['A day nobody planned.']);
  assert.deepEqual(await words('.story-part'), ['Morning It starts slowly.', 'The lake What they came for.', 'Evening']);

  // On a shot only its part is open, with why the shot is there; one without a reason says none.
  await key('ArrowRight');
  await wait('document.querySelector(".story-part.now")?.dataset.story === "The lake"');
  await wait('document.querySelector(".story-shot")?.dataset.shot === "2"');
  assert.deepEqual([await words('.story-n'), await words('.story-why'), await words('.story-named')], [['Shot 2'], ['Wide, before anything moves. The rest is measured against it.'], ['Hold It stays longer.']], 'what they have not met comes before what they know');
  assert.deepEqual(await words('.story-role'), [], 'a part that has its sentence has no second name');
  assert.equal(await ev('return document.querySelectorAll(".story-premise").length'), 0);
  await key('ArrowRight');
  await wait('!document.querySelector(".story-shot")');
  // A press on a part goes there.
  await ev('document.querySelector("[data-story=Morning] .story-head").click()');
  await wait('document.querySelector(".story-part.now")?.dataset.story === "Morning"');
  assert.ok(await at() < 0.2);

  // As it plays the next part opens by itself, and the technique's name stands on the picture where it happens.
  await ev('document.querySelector(".cut video").muted = true; window.named = []; setInterval(() => { const l = document.querySelector(".cut-named.on"); if (l && window.named.at(-1) !== l.dataset.id) window.named.push(l.dataset.id); }, 40)');
  await key(' ');
  await wait('document.querySelector(".story-part.now")?.dataset.story === "The lake"');
  // As much of the reason as can be read while the shot is there; stopped, there is all of it.
  await wait('document.querySelector(".story-why")?.innerText === "Wide, before anything moves."');
  await wait('document.querySelector(".cut-named.on")?.dataset.id === "hold"');
  await wait('window.named.length > 0');
  assert.deepEqual(await ev('return window.named'), ['hold'], 'one they know does not come up by itself');
  assert.ok(await at() >= 2.8);

  // Pressed, it says what it is (what it does comes later: craft-page.test.mjs), and plays this place of it to its end; the arrows play the others.
  await ev('document.querySelector(".cut-named").click()');
  await wait('!!document.querySelector(".story-technique")');
  assert.deepEqual([await words('.story-is'), await words('.story-back')], [['It stays longer.'], ['Hold']]);
  assert.deepEqual(await ev('return [document.querySelectorAll(".story-place").length, document.querySelectorAll(".cut-place").length]'), [2, 2]);
  await wait('document.querySelector(".cut video").paused');
  assert.ok(Math.abs(await at() - 3.2) < 0.3, `it stops at the end of the place, not at ${await at()}`);
  await key('ArrowRight');
  await wait('document.querySelector(".story-place.on")?.dataset.place === "1" && document.querySelector(".cut video").currentTime > 7');
  await wait('document.querySelector(".cut video").paused');
  await key('Escape');
  await wait('document.querySelector(".story-part.now")?.dataset.story === "Evening"');
  assert.deepEqual(await words('.story-why'), ['It ends where it began.']);

  // What was said of it is beside the story, and which of the two stands there stays as it was set.
  await ev('document.querySelector("[data-tab=comments]").click()');
  await wait('!!document.querySelector(".cut-comments") && !document.querySelector(".story")');
  await open();
  assert.deepEqual(await ev('return [...document.querySelectorAll(".cut-tab")].map((x) => x.getAttribute("aria-selected"))'), ['false', 'true']);
  await ev('document.querySelector("[data-tab=story]").click()');
  await wait('!!document.querySelector(".story.whole")');

  // On a phone it is right under the film, the field at the foot of the window, and nothing is wider than the phone.
  await size(390, 844, true);
  await open();
  await wait('document.querySelectorAll(".story-part").length === 3');
  await key('ArrowRight');
  await wait('!!document.querySelector(".story-why")');
  assert.deepEqual(await ev('const y = (s) => document.querySelector(s).getBoundingClientRect(); return [y(".story-why").bottom < innerHeight - 48, y(".cut-say").bottom < innerHeight - 48 && y(".cut-say").bottom > innerHeight - 80, document.documentElement.scrollWidth <= innerWidth]'), [true, true, true]);
  assert.deepEqual(errors, []);
});
