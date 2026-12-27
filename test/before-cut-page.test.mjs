// The Film page before there is a cut (src/board/before-cut.js), in headless Chrome on a real test daemon with a made-up
// film: the clips play where the film will be; the story beside them is typed where it stands and saved line by line,
// also when cut0 does not answer and after a reload; an agent's proposal waits for him; a question stands in the panel;
// the parts an agent has made stand there before there is a cut; and the first cut turns the page into the one with a cut with no reload, its boxes where these were. On a phone the
// story is first and nothing to press is lower than 44.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'node:child_process';
import { promisify } from 'node:util';
import fs from 'node:fs';
import path from 'node:path';
import { CHROME, launchChrome } from './cdp.mjs';
import { ROOT, boardGet, ownerPost, startTestDaemon, tool, waitFor } from './helpers.mjs';
import { change, kitFilmFolder } from './kit-film.mjs';
import { tempDir } from './temp-folder.mjs';
import { DAEMON, extractorActor } from '../src/store.mjs';
import { EDIT_TABLE_COLUMNS } from '../src/edit-table.mjs';
import { initFilmKit, partFileName } from '../src/kit/init.mjs';
import { buildKitPreview } from '../src/kit/preview.mjs';
import { saveProjectFormat } from '../src/work-folders/project-format.mjs';

const skip = process.env.CUT0_TEST_CHROME === '0' ? 'CUT0_TEST_CHROME=0' : !fs.existsSync(CHROME) && 'Google Chrome is not installed';
const FPS = 24;
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
const ff = (...args) => execFileSync('ffmpeg', ['-nostdin', '-v', 'error', '-y', ...args]);

// A film with three clips and a song in it, and its page in a tab.
async function film(t, name) {
  const dir = tempDir(`cut0-${name}-`);
  const footage = path.join(dir, 'footage');
  fs.mkdirSync(footage);
  for (const c of ['navy', 'maroon', 'darkgreen']) ff('-f', 'lavfi', '-i', `color=c=${c}:s=320x180:r=${FPS}:d=6`, '-f', 'lavfi', '-i', 'sine=330:d=6', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', path.join(footage, `${c}.mp4`));
  ff('-f', 'lavfi', '-i', 'sine=440:d=65', '-c:a', 'pcm_s16le', '-ar', '8000', path.join(footage, 'Harbour Lights.wav'));
  const d = await startTestDaemon(name, { dataDir: path.join(dir, 'data'), keyDir: path.join(dir, 'keys'), workFolders: false, claudeCode: false, fcpWatch: false });
  t.after(() => d.stop());
  assert.equal((await tool(d, d.leadToken, 'ingest', { project: 'made', folder: footage, title: 'Made up' })).status, 200);
  await waitFor(() => d.store.listAssets('made').length === 4);
  const song = d.store.listAssets('made').find((a) => a.type === 'audio').id;
  await waitFor(() => !d.store.db.prepare("SELECT 1 FROM jobs WHERE ref = ? AND kind IN ('music','sound') AND status IN ('queued','running')").get(song));
  d.store.observe(d.store.startRun(extractorActor('music'), 'made', { asset: song }), [{ name: 'music.tempo', value: { bpm: 96, meter: 4, confidence: 0.9 } }]);
  const chrome = await launchChrome();
  t.after(() => chrome.close());
  const tab = await chrome.tab();
  const errors = [];
  tab.on('Runtime.exceptionThrown', (p) => errors.push(p.exceptionDetails?.exception?.description ?? p.exceptionDetails?.text));
  const ev = (js) => tab.evaluate(`(async () => { ${js} })()`);
  const p = {
    ev, errors, tab,
    size: (width, height, mobile = false) => tab.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile }),
    wait: (js) => waitFor(() => ev(`return ${js}`).catch(() => null), { timeoutMs: 30000 }).catch(async () => { throw new Error(`timed out waiting for: ${js}; the page: ${errors.join(' | ')} ${String(await ev('return document.body.innerText')).replace(/\s+/g, ' ').slice(0, 400)}`); }),
    async key(key, more = {}) { for (const type of ['keyDown', 'keyUp']) await tab.send('Input.dispatchKeyEvent', { type, key, code: key, windowsVirtualKeyCode: { Enter: 13, Escape: 27, Backspace: 8 }[key], ...more }); await pause(60); },
    type: async (text) => { await tab.send('Input.insertText', { text }); await pause(40); },
    // A press where it is on the screen, as his is.
    async press(sel) {
      const at = await waitFor(() => ev(`const e = document.querySelector(${JSON.stringify(sel)}); e.scrollIntoView({ block: 'nearest' }); const r = e.getBoundingClientRect(); const x = r.left + r.width / 2; const y = r.top + r.height / 2; return e.contains(document.elementFromPoint(x, y)) ? [x, y] : null`).catch(() => null), { timeoutMs: 15000 });
      for (const type of ['mousePressed', 'mouseReleased']) await tab.send('Input.dispatchMouseEvent', { type, x: at[0], y: at[1], button: 'left', clickCount: 1 });
      await pause(60);
    },
    open: async (more = '') => { await tab.navigate(`${new URL(d.bootstrap).origin}/?project=made${more}`); await p.wait("!!document.querySelector('.before .line-field')"); },
    lines: () => ev("return [...document.querySelectorAll('.lines .line-field')].filter((e) => !e.dataset.line.startsWith('new') && (e.value || e.checkVisibility())).map((e) => e.value)"),
    hand: () => ev("return document.activeElement?.placeholder ?? document.activeElement?.tagName"),
    boxes: () => ev("return ['.cut-player', '.cut-picture', '.cut-side'].map((s) => { const r = document.querySelector('.cut ' + s).getBoundingClientRect(); return [r.left, r.top, r.width, r.height].map(Math.round); })"),
  };
  await p.size(1440, 900);
  await tab.navigate(d.bootstrap);
  await p.wait("!!document.querySelector('.frame-line')");
  return { dir, footage, d, song, p, plan: async () => (await boardGet(d, '/api/board/story-plan?project=made')).json,
    // A chat he connected, that has read the film.
    async chat() { const token = /Bearer (cut0_[A-Za-z0-9_-]+)"/.exec((await ownerPost(d, 'connect', { project: 'made' })).json.connect.line)[1]; assert.equal((await tool(d, token, 'brief', { project: 'made' })).status, 200); return token; } };
}
const said = (plan) => ({ premise: plan.premise ?? null, parts: plan.parts.map((x) => [x.name, x.role ?? null]), songs: plan.songs.map((x) => [x.asset ?? x.title, x.part ?? null]) });

test('the story is written where it stands, and nothing typed is lost', { skip, timeout: 120000 }, async (t) => {
  const { d, song, p, plan } = await film(t, 'before-write');
  await p.open();
  assert.equal(await p.ev("return document.querySelectorAll('.cut-side .cut-title').length + document.querySelectorAll('.line-field').length"), 4, 'a heading, and the sentence, a part and a song to write');
  // The one line that looks like a field is where to begin, until it is written.
  const filled = () => p.ev("const b = getComputedStyle(document.querySelector('.story-premise .line-field')).backgroundColor; const i = document.createElement('i'); i.style.background = 'var(--button)'; document.querySelector('.cut').append(i); const f = getComputedStyle(i).backgroundColor; i.remove(); return b === f");
  assert.equal(await filled(), true);
  assert.ok(await p.ev("return document.querySelector('.story-premise .line-field').getBoundingClientRect().top >= document.querySelector('.lines').getBoundingClientRect().top"), 'and it is whole');
  // Return saves a line and goes to the next: the sentence, a part's name, what it is for, the next part.
  await p.press('.story-premise .line-field');
  await p.type('Two friends and the rain.');
  await p.key('Enter');
  assert.equal(await p.hand(), 'Add a part');
  for (const [name, role] of [['The ferry', 'We meet them.'], ['Rain', 'It goes wrong.']]) {
    await p.type(name);
    await p.key('Enter');
    assert.equal(await p.hand(), 'What is it for?');
    await p.type(role);
    await p.key('Enter');
    assert.equal(await p.hand(), 'Add a part');
  }
  await waitFor(async () => (await plan()).plan?.parts[1]?.role);
  assert.deepEqual([said((await plan()).plan), (await plan()).status], [{ premise: 'Two friends and the rain.', parts: [['The ferry', 'We meet them.'], ['Rain', 'It goes wrong.']], songs: [] }, 'confirmed']);
  assert.equal(await filled(), false);
  // What a part is moved by, and what takes it out, show without the pointer.
  const grips = () => p.ev("return [...document.querySelectorAll('[data-part] .line-move > .icon')].map((e) => Number(getComputedStyle(e).opacity))");
  await p.tab.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 5, y: 5 });
  await waitFor(async () => { const g = await grips(); return g.length > 1 && g.every((o) => o === 1); });
  assert.ok(await p.ev("return [...document.querySelectorAll('[data-part] .line-out')].every((e) => e.checkVisibility({ opacityProperty: true, visibilityProperty: true }) && e.offsetWidth >= 22)"));
  // One of the songs in the footage, by the letters of its name, and the part it is for.
  await p.key('Enter');
  assert.equal(await p.hand(), 'Add a song');
  assert.deepEqual(await p.ev("return [...document.querySelectorAll('.line-found button')].map((e) => e.innerText.replace(/\\s+/g, ' '))"), ['Harbour Lights 1:05, 96 BPM']);
  await p.type('harb');
  await p.key('Enter');
  assert.equal(await p.ev("return document.querySelector('.line-found')"), null, 'none is left to add');
  await p.ev("const s = document.querySelector('.line-of'); s.value = 'Rain'; s.dispatchEvent(new Event('change'))");
  await waitFor(async () => (await plan()).plan.songs[0]?.part === 'Rain');
  assert.equal((await plan()).plan.songs[0].asset, song);
  // The part named again, its song goes with it, also where the story is read again while he is in the line.
  await p.press('[data-part]:nth-of-type(2) .story-name');
  await p.ev("await (await import('/before-cut.js')).readBefore()");
  await p.key('Backspace', { commands: ['selectAll'] });
  await p.ev('document.activeElement.select()');
  await p.type('The storm');
  await p.key('Escape');
  await waitFor(async () => said((await plan()).plan).parts[1][0] === 'The storm');
  assert.deepEqual(said((await plan()).plan).songs, [[song, 'The storm']]);
  // Half a word typed stands in the field while the page draws itself again, and the caret with it.
  await p.press('[data-line="new:part"]');
  await p.type('Last');
  await p.ev("const { drawBefore } = await import('/before-cut.js'); drawBefore(); window.dispatchEvent(new Event('resize'))");
  await d.store.createProject(DAEMON, { id: 'other', title: 'Another' });
  await pause(500);
  await p.type(' light');
  assert.equal(await p.ev('return document.activeElement.value'), 'Last light');
  // With cut0 not there it says so in one line, keeps it, and saves it as the page is opened again.
  await p.ev("window.real = window.fetch; window.fetch = (u, o) => (String(u).includes('/api/owner/') ? Promise.reject(new TypeError('not there')) : window.real(u, o))");
  await p.key('Enter');
  await p.type('Nobody wants to leave.');
  await p.key('Escape');
  await p.wait("document.querySelector('.cut-wrong')?.textContent === 'Not saved yet: cut0 is not there.'");
  assert.equal((await plan()).plan.parts.length, 2);
  await p.open();
  await waitFor(async () => (await plan()).plan.parts.length === 3);
  assert.deepEqual(await p.lines(), ['Two friends and the rain.', 'The ferry', 'We meet them.', 'The storm', 'It goes wrong.', 'Last light', 'Nobody wants to leave.', 'Harbour Lights']);
  // Moved with the keys, taken out, and put back where it was.
  await p.press('[data-part]:nth-of-type(3) .story-name');
  await p.key('ArrowUp', { modifiers: 1 });
  await waitFor(async () => said((await plan()).plan).parts[1][0] === 'Last light');
  await p.key('Escape');
  await p.ev("document.querySelector('[data-part] .line-out').click()");
  await waitFor(async () => (await plan()).plan.parts.length === 2);
  await p.press('.line-back button');
  await waitFor(async () => (await plan()).plan.parts.length === 3);
  assert.deepEqual(said((await plan()).plan).parts.map(([n]) => n), ['The ferry', 'Last light', 'The storm']);
  // Dragged by its dot.
  const [a, b] = await p.ev("return [...document.querySelectorAll('[data-part] .line-move')].filter((_, i) => i !== 1).map((e) => { const r = e.getBoundingClientRect(); return [r.left + 12, r.top + 17]; })");
  await p.tab.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: a[0], y: a[1], button: 'left', clickCount: 1 });
  for (const y of [a[1] + 10, b[1], b[1] + 30]) await p.tab.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: a[0], y, button: 'left', buttons: 1 });
  await p.tab.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: a[0], y: b[1] + 30, button: 'left', clickCount: 1 });
  await waitFor(async () => said((await plan()).plan).parts[2][0] === 'The ferry');
  assert.deepEqual(p.errors, []);
});

test('the clips play where the film will be, and what comes next stands at the foot', { skip, timeout: 120000 }, async (t) => {
  const { d, p, plan, chat } = await film(t, 'before-next');
  await p.open();
  await p.wait("document.querySelectorAll('.before-clip').length === 3");
  assert.equal(await p.ev("return document.querySelector('.cut-head .cut-name').innerText"), '3 clips');
  // They fill the picture, whole.
  assert.ok(await p.ev("const b = document.querySelector('.cut-picture').getBoundingClientRect(); const all = [...document.querySelectorAll('.before-clip')].map((e) => e.getBoundingClientRect()); return Math.abs(all.reduce((n, r) => n + r.width * r.height, 0) / (b.width * b.height) - 1) < 0.02"));
  const keys = () => p.ev("return [...document.querySelectorAll('.frame-command .frame-label')].filter((e) => e.checkVisibility()).map((e) => e.textContent)");
  assert.ok(!(await keys()).includes('Play'), 'nothing is chosen to play yet');
  await p.press('.before-clip');
  await p.wait("document.querySelector('.before video').currentTime > 0.1");
  assert.ok((await keys()).includes('Pause'));
  assert.match(await p.ev("return document.querySelector('.cut-clock').innerText"), /^0:0\d \/ 0:06$/);
  await p.key('Escape');
  assert.deepEqual(await p.ev("return [document.querySelector('.before video').hidden, document.querySelectorAll('.before-clip').length]"), [true, 3]);
  // Nobody is connected: that is next. J does it.
  assert.equal(await p.ev("return document.querySelector('.before-go').innerText"), 'Connect a chat');
  // An agent proposes a story: it says whose it is until he takes it.
  const token = await chat();
  assert.equal((await tool(d, token, 'propose', { project: 'made', story_plan: { premise: 'A week by the sea.', parts: [{ name: 'Arriving', role: 'Quiet' }] } })).status, 201);
  await p.open();
  await p.wait("document.querySelector('.before-go')?.innerText === 'Use this story'");
  assert.deepEqual([await p.ev("return document.querySelector('.before-by').innerText"), await p.lines()], ['Proposed by Chat 1', ['A week by the sea.', 'Arriving', 'Quiet']]);
  await p.key('j', { text: 'j' });
  await waitFor(async () => (await plan()).status === 'confirmed');
  assert.deepEqual(said((await plan()).plan), { premise: 'A week by the sea.', parts: [['Arriving', 'Quiet']], songs: [] });
  assert.equal(await p.ev("return document.querySelector('.before-by')"), null);
  // Then the chat is told what to make. It is called as the panel of his chats calls it.
  await p.wait("document.querySelector('.cut-say .cut-field')?.placeholder === 'Tell Chat 1 what to make'");
  await p.key('/', { text: '/' });
  await p.type('Two minutes, quiet at the start.');
  await p.key('Enter');
  const asks = async () => (await tool(d, token, 'board_inbox', { after: 0 })).text;
  await waitFor(async () => (await asks()).includes('Two minutes, quiet at the start.'));
  await p.wait("document.querySelector('.before-ask')?.innerText.includes('Two minutes, quiet at the start.')");
  assert.deepEqual(await p.ev("return [document.querySelector('.cut-field').value, document.querySelector('.before-ask .cut-under').innerText]"), ['', 'To Chat 1, just now']);
  // A question an agent asks before anything is cut stands in the place of the story, and is answered there.
  assert.equal((await tool(d, token, 'board_post', { project: 'made', kind: 'decision', title: 'Where it opens', made: { how: 'written', basis: 'judged' }, detail: { type: 'taste', question: 'Does it open on the boat or on the road?', answer: 'pick', options: [{ id: 'a', label: 'On the boat' }, { id: 'b', label: 'On the road' }] } })).status, 201);
  await p.wait("document.querySelector('.before-go')?.innerText === 'Answer a question'");
  await p.press('.before-go');
  await p.wait("document.querySelector('.before-asked')?.innerText.includes('Does it open on the boat or on the road?')");
  // In his own words, or with a press on one of the answers.
  await p.press('.reading-choice[data-answer="/"]');
  assert.equal(await p.hand(), 'In your own words');
  await p.type('On the');
  await p.key('Escape');
  assert.equal(await p.ev("return document.querySelector('.before .cut-field')"), null);
  await p.press('.reading-choice[data-answer="2"]');
  await waitFor(async () => (await boardGet(d, '/api/board/state')).json.posts[0].status === 'answered');
  await p.press('.story-back');
  await p.wait("!!document.querySelector('.lines')");
  assert.deepEqual(p.errors, []);
});

test('the first cut takes its place with no reload, and nothing moves', { skip, timeout: 160000 }, async (t) => {
  const { dir, footage, d, p, chat } = await film(t, 'before-first');
  const kit = path.join(dir, 'film');
  initFilmKit(kit, { title: 'Made up', project: 'made', fps: String(FPS), parts: ['Morning', 'Evening'] });
  for (const [part, color] of [['Morning', 'navy'], ['Evening', 'maroon']]) {
    const row = { kind: 'pic', row: `${part[0]}1`, media: `${color}.mp4`, file: path.join(footage, `${color}.mp4`), src_in: 0, src_out: 3, rec_in: 0, rec_out: 3 * FPS, lane: 0, level_db: -12, framing: 'fill', scale: 100, speed: 100 };
    fs.writeFileSync(path.join(kit, 'film/v1', partFileName(part)), `${[EDIT_TABLE_COLUMNS, EDIT_TABLE_COLUMNS.map((c) => row[c] ?? '')].map((r) => r.join('\t')).join('\n')}\n`);
  }
  saveProjectFormat(d.store, DAEMON, 'made', { project_root: kit, manifest: { path: 'film/v1/FILM.tsv' }, parts_dir: 'film/v1', sent_dir: 'film/v1/sent', last_sent_file: 'film/v1/LAST-SENT.txt', previews_dir: 'renders', fps: String(FPS), duration_basis: 'frames' });
  await chat();
  await p.open();
  await p.ev('window.same = true');
  await p.press('.story-premise .line-field');
  await p.type('A day at home.');
  await p.key('Escape');
  await p.press('.cut-field');
  await p.type('And then');
  const before = await p.boxes();
  await buildKitPreview(kit, { name: 'cut-1', sent: true, told: 'The whole day.', store: d.store, project: 'made' });
  // He was typing as it came: the words he had not sent are in the field of the page with the cut.
  await p.wait("!document.querySelector('.before') && document.querySelectorAll('.cut-part').length === 2");
  await p.wait("document.querySelector('.cut video').videoWidth > 0");
  assert.deepEqual(await p.ev("return [window.same, document.querySelector('.cut-field').value]"), [true, 'And then']);
  await p.wait("document.querySelector('button.story-premise')?.innerText === 'A day at home.'");
  assert.deepEqual(await p.boxes(), before, 'the player, its picture and the story stand where they stood');
  // The sentence of the story opens it to be written, over the cut, and Esc is the way back.
  await p.press('button.story-premise');
  await p.wait("!!document.querySelector('.before .lines')");
  assert.equal((await p.lines())[0], 'A day at home.');
  await p.key('Escape');
  await p.wait("!document.querySelector('.before') && !!document.querySelector('.cut-strip')");
  assert.deepEqual(p.errors, []);
});

test('on a phone the story is first, and nothing to press is lower than a finger', { skip, timeout: 120000 }, async (t) => {
  const { d, song, p, chat } = await film(t, 'before-phone');
  await p.size(390, 844, true);
  await p.open();
  // The one thing to do next is under the story, as in a window.
  await p.wait("!!document.querySelector('.before-go')");
  const order = await p.ev("return ['.cut-title', '.lines', '.before-next', '.cut-player'].map((s) => document.querySelector('.before ' + s).getBoundingClientRect().top)");
  assert.deepEqual(order, order.toSorted((a, b) => a - b));
  await chat();
  assert.equal((await ownerPost(d, 'story_plan', { project: 'made', premise: 'A week by the sea.', parts: [{ name: 'Arriving', role: 'Quiet' }, { name: 'Leaving' }], songs: [{ asset: song, part: 'Leaving' }] })).status, 201);
  await p.size(390, 844, true);
  await p.open();
  await p.wait("document.querySelectorAll('.before-clip').length > 0 && !!document.querySelector('.cut-field')");
  const low = "[...document.querySelectorAll('.cut-side :is(button, textarea, select), .cut-player button')].filter((e) => e.checkVisibility({ visibilityProperty: true }) && !e.matches('.cut-told')).map((e) => [e.className, e.getBoundingClientRect().height]).filter(([, high]) => high < 44)";
  assert.deepEqual(await p.ev(`return ${low}`), []);
  // A name and what it is for read as one, as in a window: their words are a line apart.
  const apart = "const f = (s) => { const e = document.querySelector('[data-part] ' + s); const c = getComputedStyle(e); return e.getBoundingClientRect().top + parseFloat(c.borderTopWidth) + parseFloat(c.paddingTop); }; return Math.round(f('.story-line') - f('.story-name'))";
  assert.equal(await p.ev(apart), 22);
  assert.ok(await p.ev("return document.querySelector('.cut-side').getBoundingClientRect().top < document.querySelector('.cut-player').getBoundingClientRect().top && document.querySelector('.cut').scrollWidth <= innerWidth"));
  assert.deepEqual(await p.ev("const c = getComputedStyle(document.querySelector('.cut-field')); return [c.paddingLeft, c.fontSize]"), ['10px', '16px']);
  await p.press('[data-part] .story-name');
  assert.deepEqual(await p.ev(`return ${low}`), [], 'nor in the part he is in');
  await p.size(1440, 900);
  await p.open();
  assert.equal(await p.ev(apart), 22);
  assert.deepEqual(p.errors, []);
});

test('the parts an agent has made stand there before there is a cut, and a link to one plays it there', { skip, timeout: 240000 }, async (t) => {
  const folder = kitFilmFolder({ Opening: ['white', 'gray'], Ending: ['blue', 'yellow'] });
  const dir = path.dirname(folder);
  const d = await startTestDaemon('before-made', { dataDir: path.join(dir, 'data'), keyDir: path.join(dir, 'keys'), footage: [folder], workFolders: false, workFoldersSettleMs: 0, claudeCode: false, fcpWatch: false });
  t.after(() => d.stop());
  const look = async () => { for (let i = 0; i < 3; i++) { d.workFolders.tick(); await d.workFolders.idle(); } };
  const kit = async (sub, ...args) => {
    const seen = setInterval(() => d.workFolders.tick(), 300);
    try { return JSON.parse((await promisify(execFile)(process.execPath, [path.join(ROOT, 'bin/cut0.mjs'), 'kit', sub, folder, ...args, '--json', '--project', 'made', '--data', path.join(dir, 'data'), '--keys', path.join(dir, 'keys')], { maxBuffer: 1 << 26 })).stdout); } finally { clearInterval(seen); }
  };
  assert.equal((await tool(d, d.leadToken, 'ingest', { project: 'made', folder, title: 'Made up' })).status, 200);
  await waitFor(() => d.store.listAssets('made').length >= 7);
  await ownerPost(d, 'work_folder', { project: 'made', folder, on: true });
  await kit('preview', '--name', 'draft');
  const { list } = await kit('try', '--part', 'Ending', '--name', 'quieter', '--why', 'The last colour stays.');
  change(path.join(folder, list), (rows) => rows.map((r) => (r.kind === 'snd' ? { ...r, level_db: -10 } : r)));
  const made = await kit('try', '--part', 'Ending', '--name', 'quieter');
  await look();
  assert.deepEqual((await boardGet(d, '/api/board/film-cut?project=made')).json.cuts, [], 'no cut was sent');

  const chrome = await launchChrome();
  t.after(() => chrome.close());
  const tab = await chrome.tab();
  const errors = [];
  tab.on('Runtime.exceptionThrown', (p) => errors.push(p.exceptionDetails?.exception?.description ?? p.exceptionDetails?.text));
  const ev = (js) => tab.evaluate(`(async () => { ${js} })()`);
  const wait = (js) => waitFor(() => ev(`return ${js}`).catch(() => null), { timeoutMs: 30000 }).catch(async () => { throw new Error(`timed out waiting for: ${js}; the page: ${errors.join(' | ')} ${String(await ev('return document.body.innerText')).slice(0, 400)}`); });
  // Set CUT0_BEFORE_SHOTS to a folder for pictures of it.
  const shot = async (name) => { const to = process.env.CUT0_BEFORE_SHOTS; if (!to) return; await pause(500); fs.mkdirSync(to, { recursive: true }); fs.writeFileSync(path.join(to, `${name}.png`), Buffer.from((await tab.send('Page.captureScreenshot', { format: 'png' })).data, 'base64')); };
  await tab.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  await tab.navigate(d.bootstrap);
  await wait("!!document.querySelector('.frame-line')");
  await tab.navigate(`${new URL(d.bootstrap).origin}/?project=made`);
  await wait("document.querySelectorAll('.before.made .before-clip').length === 2");
  assert.deepEqual(await ev("return [...document.querySelectorAll('.before-clip')].map((e) => e.innerText)"), ['Opening', 'Ending']);
  await shot('made-laptop');
  assert.equal(await ev("return document.querySelector('.chapters .item')?.checkVisibility() ?? false"), false, 'the page of the parts is not under it');
  await ev("document.querySelector('.before-clip').click()");
  await wait("document.querySelector('.before video').videoWidth > 0 && document.querySelector('.before .cut-name').innerText === 'Opening'");
  // A press on Back has them all again; a link to the other ending plays that one, by its name.
  await ev("document.querySelector('.before .cut-name').click()");
  await wait("document.querySelectorAll('.before-clip').length === 2");
  await ev(`location.hash = '#/see/${made.version}'`);
  await wait("/^Ending, quieter$/.test(document.querySelector('.before .cut-name')?.innerText) && document.querySelector('.before video').videoWidth > 0");
  // What is typed while it plays is about that version, and the chat that made the film is told so.
  const token = /Bearer (cut0_[A-Za-z0-9_-]+)"/.exec((await ownerPost(d, 'connect', { project: 'made' })).json.connect.line)[1];
  assert.equal((await tool(d, token, 'brief', { project: 'made' })).status, 200);
  await wait("document.querySelector('.before .cut-field')?.placeholder.endsWith(' about Ending, quieter')");
  await shot('made-one-laptop');
  await ev("const f = document.querySelector('.before .cut-field'); f.value = 'Hold the last shot.'; f.dispatchEvent(new Event('input', { bubbles: true })); document.querySelector('.before .cut-send').click()");
  await wait("/Hold the last shot\\./.test(document.querySelector('.before-ask')?.innerText)");
  assert.deepEqual(d.store.listAsks('made').map((a) => [a.text, a.branch]), [['Hold the last shot.', made.version]]);
  // On a phone what is made comes first, and nothing is wider than the screen.
  await tab.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  await tab.navigate(`${new URL(d.bootstrap).origin}/?project=made`);
  await wait("document.querySelectorAll('.before.made.small .before-clip').length === 2");
  assert.ok(await ev("const y = (s) => document.querySelector('.before ' + s).getBoundingClientRect().top; return y('.cut-player') < y('.cut-side') && document.documentElement.scrollWidth <= 390"));
  await shot('made-phone');
  // The address an agent gives with a question for a permission opens Settings on its switch, and turns nothing.
  const switches = "[...document.querySelectorAll('.settings *')].some((e) => !e.children.length && e.textContent.trim() === 'Read what people say' && e.checkVisibility())";
  for (const [name, width, height, mobile] of [['permissions-phone', 390, 844, true], ['permissions-laptop', 1440, 900, false]]) {
    await tab.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile });
    await tab.navigate(`${new URL(d.bootstrap).origin}/?project=made&view=settings&at=permissions`);
    await wait(switches);
    await shot(name);
  }
  assert.equal(d.store.settingsOf('made')['share.speech'] ?? false, false);
  assert.deepEqual(errors, []);
});
