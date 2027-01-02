// The first minute, in headless Chrome on a real test daemon with a truly empty data folder, by the
// board's own link and the owner's own acts: nothing at all shows one empty place, Your footage, and
// one act, ADD FOOTAGE; its one field takes a folder's full path, a refusal stands there in cut0's
// words with the path still typed; a tool that is missing is named with its fix, and trying again is the
// one act until it is there; the first folder makes the film, named after it; a folder with
// nothing cut0 can read in it says so and is offered again with its path; the footage arrives with no
// reload, by the pointer alone; then the corner names the next act each time: connect a chat, or tell it
// what to make beside the story, which is written there; a question an agent asks before anything is cut is answered there;
// and the first part it plans brings the film. At 1380 by 800, 1180 by 700 and 1728 by 1000. Every
// folder, clip, name and chat is made up.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { launchChrome, CHROME } from './cdp.mjs';
import { tmpDir, startTestDaemon, makeMedia, request, bearer, tool, boardGet } from './helpers.mjs';
import { openPage, pause } from './next-page.mjs';
import { madeTools } from './made-tools.mjs';

const skip = process.env.CUT0_TEST_CHROME === '0' ? 'CUT0_TEST_CHROME=0' : !fs.existsSync(CHROME) && 'Google Chrome is not installed';
const LOOK = `const t = (s) => document.querySelector(s)?.textContent ?? null; const pn = document.querySelector('.chapter-ask'); const open = pn?.dataset.open === '1';
  const box = (e) => { const r = e.getBoundingClientRect(); return { x: r.left, y: r.top, r: r.right, b: r.bottom }; };
  return { state: document.querySelector('.plane.first, .before') ? document.querySelector('#board').dataset.first : 'film', title: t('.frame-title'), count: t('.before .cut-player .cut-name'), names: [...document.querySelectorAll('.chapter-name, .part .card-name')].map((e) => e.textContent), line: t('.chapter-count:not(.clip-words)'),
    pics: document.querySelectorAll('.item img, .before-clip img').length, told: t('.before .cut-told'), next: t('.before-go'), field: document.querySelector('.before .cut-field')?.placeholder ?? null, story: [...document.querySelectorAll('.lines .line-field')].filter((e) => e.checkVisibility()).map((e) => e.value || e.placeholder), words: [...document.querySelectorAll('.first-said, .chapter-chosen dt, .chapter-chosen dd, .film-known dt, .film-known dd, .reading-question, .reading-who')].map((e) => e.textContent), views: document.querySelectorAll('.frame-view').length,
    cmds: [...document.querySelectorAll('.frame-command')].map((c) => [...c.querySelectorAll('.frame-key')].map((k) => k.textContent).join('') + ' ' + c.querySelector('.frame-label').textContent), bar: document.querySelector('.frame-command') ? box(document.querySelector('.frame-commands')) : null,
    panel: open ? { fields: pn.querySelectorAll('input').length, typed: pn.querySelector('input').value, hint: pn.querySelector('input').placeholder, said: pn.querySelector('.ask-by').textContent, focus: document.activeElement === pn.querySelector('input'), box: box(pn), whole: pn.scrollHeight <= pn.clientHeight + 1 } : null,
    out: [...document.querySelectorAll('.card, .chapter-name, .chapter-count, .chapter-chosen, .film-known, .frame-command, .chapter-ask')].filter((e) => { const r = e.getBoundingClientRect(); return r.width && (r.right > innerWidth || r.bottom > innerHeight || r.left < 0 || r.top < 0); }).length };`;

// What a test left open when it failed: stopped, so the run ends and says so.
const left = new Set();
const stopAll = async () => { for (const d of left) await d.stop().catch(() => {}); left.clear(); };
async function empty(chrome, name, size, more = {}) {
  const dir = tmpDir(name);
  const d = await startTestDaemon(name, { dataDir: path.join(dir, 'data'), keyDir: path.join(dir, 'keys'), claudeProjects: path.join(dir, 'chats'), ...more });
  left.add(d);
  const p = await openPage(chrome, d.bootstrap, { width: size[0], height: size[1], hash: '', pictures: false });
  const look = () => p.ev(LOOK);
  const until = (state, ms = 60000) => p.wait(`const b = document.querySelector('#board'); return ${state === 'film' ? "!document.querySelector('.plane.first, .before') && !!document.querySelector('.part .card-name')" : `!!document.querySelector('.plane.first, .before') && b.dataset.first === '${state}'`}`, ms);
  // Right after the footage was added the act that takes it out again stands beside the next step.
  const corner = (label) => p.wait(`return [...document.querySelectorAll('.frame-command .frame-label, .before-go')].some((e) => e.textContent === ${JSON.stringify(label)})`);
  await until('nothing');
  // The page is never loaded again: what is set on its window stays to the end.
  await p.ev('window.same = true; return true;');
  return { dir, d, p, look, until, corner, async close() { assert.equal(await p.ev('return window.same'), true, 'the page was never loaded again'); assert.deepEqual(p.errors, []); await p.close(); left.delete(d); await d.stop(); } };
}

test('from nothing to footage, by the keyboard alone, with a refusal and a folder with nothing in it', { skip, timeout: 240000 }, async () => {
  const chrome = await launchChrome();
  try {
    for (const size of [[1380, 800], [1180, 700], [1728, 1000]]) {
      const at = size.join(' by ');
      const { dir, d, p, look, until, corner, close } = await empty(chrome, 'first-keys', size);
      const media = path.join(dir, 'Made-up trip');
      const notes = path.join(dir, 'Only notes');
      fs.mkdirSync(notes);
      fs.writeFileSync(path.join(notes, 'notes.txt'), 'nothing cut0 can read');
      const s = await look();
      assert.deepEqual([s.names, s.cmds, s.views, s.pics, s.words, s.panel], [['Your Footage'], ['J Add Footage'], 0, 0, [], null], `${at}: one place, one act, nothing else`);
      // What cut0 is stands where a film's name will, once there is one (asked below).
      const about = () => p.ev("return (document.querySelector('.frame-line-left .tab.on > .tab-in') ?? document.querySelector('.frame-line-left')).textContent");
      assert.equal(await about(), 'cut0The storytelling layer for AI video editing', `${at}: a stranger reads what this is`);
      // The act stands in the place it fills, in its middle, and not a second time in the corner; a press anywhere on the place does it.
      const where = () => p.ev("const e = document.querySelector('.item.empty'); const c = e.querySelector('.frame-command'); const r = e.getBoundingClientRect(); const q = c?.getBoundingClientRect(); return { act: c?.textContent ?? null, off: q ? [Math.round((q.left + q.right - r.left - r.right) / 2), Math.round((q.top + q.bottom - r.top - r.bottom) / 2)] : null, corner: document.querySelectorAll('.chapter-fixed .frame-commands .frame-command').length, edge: [r.left + 14, r.top + 14] };");
      const place = await where();
      assert.deepEqual([place.act, place.off, place.corner], ['JAdd Footage', [0, 0], 0], `${at}: the act in the middle of the place, once`);
      const [x, y] = place.edge;
      for (const type of ['mousePressed', 'mouseReleased']) await p.tab.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 });
      await p.wait("return document.querySelector('.chapter-ask')?.dataset.open === '1'");
      assert.deepEqual([(await where()).act, (await look()).cmds], [null, ['Return Add', 'Esc Cancel']], `${at}: pressed, the place is quiet and the field has its two keys`);
      assert.equal(await p.ev("return document.querySelectorAll('.ask-commands .frame-command').length"), 2, `${at}: beside the field, not in the corner`);
      await p.key('Esc', 400);
      await p.key('j');
      assert.deepEqual([(await look()).panel.fields, (await look()).panel.focus, (await look()).panel.hint], [1, true, "The folder's full path"], `${at}: one field, the keys in it`);
      await p.key('Return');
      assert.match((await look()).panel.said, /^Type the folder/);
      for (const [typed, said] of [['trip/footage', /^Refused: folder is the absolute path/], [path.join(dir, 'not there'), /^Refused: there is no folder at that path on this Mac/]]) {
        await p.ev("document.querySelector('.chapter-ask-field').select(); return true;");
        await p.type(typed);
        await p.key('Return', 600);
        const no = await look();
        assert.match(no.panel.said, said, `${at}: refused in cut0's words`);
        assert.equal(no.panel.typed, typed, `${at}: the path is still there`);
        assert.ok(no.panel.whole && no.out === 0, `${at}: the refusal stands whole in the window`);
      }
      assert.deepEqual((await boardGet(d, '/api/board/state')).json.projects, [], `${at}: a refusal makes nothing`);
      await p.ev("document.querySelector('.chapter-ask-field').select(); return true;");
      await p.type(notes);
      await p.key('Return');
      await until('wrong');
      const none = await look();
      assert.deepEqual([none.title, none.cmds, none.views], ['Only notes', ['J Add Footage', 'Z Take Out'], 4], `${at}: the film is there, with its views, the act again, and the folder can go`);
      assert.equal(await about(), 'Only notes', `${at}: the film's own name in its place`);
      assert.match(none.words.join(' '), /^No clips, stills or sound were found in the folder/);
      await p.key('j');
      assert.equal((await look()).panel.typed, fs.realpathSync.native(notes), `${at}: the same folder is there to add again`);
      await makeMedia(media, ['clip30.mp4', 'late.mp4', 'clip25.mov']);
      await p.type(`'${media}'`);
      await p.key('Return');
      await until('ready');
      await corner('Connect Chat');
      await p.wait("return document.querySelectorAll('.before-clip img').length === 3", 40000);
      const there = await look();
      assert.deepEqual([there.count, there.story, there.next, there.out, there.panel], ['3 clips', ['What is it about?', 'Add Part', 'Add Song'], 'Connect Chat', 0, null], `${at}: his own pictures, how many, the story to write, and what comes next`);
      const projects = (await boardGet(d, '/api/board/state')).json.projects;
      assert.deepEqual(projects.map((x) => [x.id, x.title]), [['only-notes', 'Only notes']], `${at}: one film`);
      await p.key('j', 900);
      assert.equal(await p.ev("return document.querySelector('.place .place-question')?.textContent"), 'No chat is connected to this film.', `${at}: J opens the panel, where a chat is connected`);
      await close();
    }
  } finally { await chrome.close(); await stopAll(); }
});

test('by the pointer alone, then a chat, the film in a sentence, what to make, a question, a plan', { skip, timeout: 240000 }, async () => {
  const chrome = await launchChrome();
  try {
    const { dir, d, p, look, until, corner, close } = await empty(chrome, 'first-pointer', [1380, 800]);
    const media = path.join(dir, 'Made-up trip');
    await makeMedia(media, ['clip30.mp4', 'late.mp4']);
    await p.press('.item');
    await p.type(media);
    await p.press('.frame-command[data-command="send"]');
    await until('ready');
    assert.equal((await look()).title, 'Made-up trip');
    const token = (await request(`${d.api}/api/tokens`, { method: 'POST', headers: bearer(d.leadToken), body: { lane: 'lane-story', project: 'made-up-trip', role: 'Story', title: 'Story' } })).json.token;
    await p.wait("return document.querySelector('.before .cut-field')?.placeholder === 'Tell Story what to make'");
    assert.equal((await tool(d, token, 'brief', { project: 'made-up-trip' })).status, 200);
    await p.press('.story-premise .line-field');
    await p.type('Two people cross an island before the rain.');
    await p.key('Return', 600);
    assert.equal((await boardGet(d, '/api/board/story-plan?project=made-up-trip')).json.status, 'none', 'a sentence alone is no plan an agent has to keep to');
    await p.press('.before .cut-field');
    await p.type('Two minutes, quiet at the start.');
    await p.key('Return', 900);
    assert.deepEqual(await p.ev("return [document.querySelector('.before-ask .cut-told').textContent, document.querySelector('.before-ask .cut-under').textContent]"), ['Two minutes, quiet at the start.', 'To Story, just now']);
    assert.deepEqual((await look()).story[0], 'Two people cross an island before the rain.');
    const inbox = await tool(d, token, 'board_inbox', { after: 0 });
    assert.ok(inbox.text.includes('Two minutes, quiet at the start.'), 'the chat has it');
    // It asks him something before anything is cut.
    const made = { how: 'written', basis: 'judged' };
    assert.equal((await tool(d, token, 'board_post', { project: 'made-up-trip', kind: 'decision', title: 'Where it opens', made, detail: { type: 'taste', question: 'Does it open on the boat or on the road?', answer: 'pick', options: [{ id: 'a', label: 'On the boat' }, { id: 'b', label: 'On the road' }] } })).status, 201);
    await corner('Answer');
    await p.press('.before-go');
    assert.ok((await look()).words.includes('Does it open on the boat or on the road?'));
    await p.press('.reading-choice[data-answer="2"]', 900);
    const answered = await look();
    assert.deepEqual([answered.words[0], answered.words[1], answered.cmds], ['You, now', 'On the road', ['Esc Back']]);
    assert.equal((await boardGet(d, '/api/board/state')).json.posts[0].status, 'answered');
    await p.press('.frame-command[data-command="back"]');
    assert.equal((await look()).story[0], 'Two people cross an island before the rain.', 'back to his story');
    // The first part planned: the film is there, its place empty until something is cut.
    assert.equal((await tool(d, token, 'propose', { project: 'made-up-trip', branches: [{ scene: 'The boat', label: 'First idea', rationale: 'Opens quietly', state: 'not built', ranges: [] }] })).status, 201);
    await until('film');
    const film = await look();
    assert.deepEqual([film.names, film.out], [['The boat'], 0]);
    await close();
  } finally { await chrome.close(); await stopAll(); }
});

test('a first film made elsewhere opens by itself, and waits while his panel is open', { skip, timeout: 120000 }, async () => {
  const chrome = await launchChrome();
  try {
    const { d, p, look, close } = await empty(chrome, 'first-elsewhere', [1380, 800]);
    await p.key('j');
    await p.type('/half/typed');
    const { DAEMON } = await import('../src/store.mjs');
    d.store.createProject(DAEMON, { id: 'other', title: 'Made elsewhere' });
    await pause(1500);
    assert.equal((await look()).panel.typed, '/half/typed', 'nothing is taken from under his hands');
    await p.key('Esc');
    await p.wait("return document.querySelector('.frame-title')?.textContent === 'Made elsewhere'");
    assert.deepEqual((await look()).cmds, ['J Add Footage'], 'a film with no footage, the same one act');
    await close();
  } finally { await chrome.close(); await stopAll(); }
});

test('with ffmpeg missing the empty place tries the folder again, and goes on once it is there', { skip, timeout: 240000 }, async () => {
  const tools = await madeTools('first-tools');
  const chrome = await launchChrome();
  try {
    tools.take('ffmpeg');
    const { dir, p, look, until, corner, close } = await empty(chrome, 'first-tools', [1180, 700], { binDir: path.join(tmpDir('first-tools-bin'), 'bin'), doctor: tools.doctor, pressure: async () => 1 });
    const media = path.join(dir, 'Made-up trip');
    tools.put('ffmpeg');
    await makeMedia(media, ['clip30.mp4', 'still.jpg']);
    tools.take('ffmpeg');
    await p.key('j');
    await p.type(media);
    await p.key('Return');
    await corner('Try Again');
    const s = await look();
    assert.deepEqual([s.cmds, s.pics], [['J Try Again', 'Z Take Out'], 0]);
    assert.match(s.told, /^\d+ tasks failed: ffmpeg is missing\. Fix: brew install ffmpeg\.$/);
    await p.key('j');
    await p.wait("return document.querySelector('.before .cut-told')?.textContent.startsWith('Not tried.')");
    assert.deepEqual([(await look()).told, (await look()).cmds], [`Not tried. ${s.told}`, ['J Try Again']], 'what is wrong and its fix stay there');
    tools.put('ffmpeg');
    await p.key('j');
    await corner('Connect Chat');
    await p.wait("return document.querySelectorAll('.before-clip img').length > 0", 90000);
    await until('ready', 90000);
    // That it still goes through the folder may stand there a moment; then nothing does, as nothing is wrong any more.
    assert.doesNotMatch((await look()).told, /failed|missing|Not tried/);
    await p.wait("return document.querySelector('.before .cut-told')?.textContent === ''", 20000);
    await close();
  } finally {
    await stopAll();
    await chrome.close();
    tools.end();
  }
});
