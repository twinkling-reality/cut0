// The newcomer's path on the screen, in headless Chrome on a real test daemon, with no reload and no
// asks of a version reaches it; a pick can be changed; a version's file is on the version. Every folder,
// clip and chat is made up.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { launchChrome, CHROME } from './cdp.mjs';
import { tmpDir, startTestDaemon, makeMedia, tool, request, bearer, boardGet } from './helpers.mjs';
import { openPage } from './next-page.mjs';

const skip = process.env.CUT0_TEST_CHROME === '0' ? 'CUT0_TEST_CHROME=0' : !fs.existsSync(CHROME) && 'Google Chrome is not installed';
const PROJECT = 'made-up-trip';
const KEY = /Bearer (cut0_[A-Za-z0-9_-]+)"/;
const SEEN = `const all = (s) => [...document.querySelectorAll(s)].map((e) => e.textContent);
  const pn = document.querySelector('.chapter-ask');
  return { rows: all('.chapter-chosen dt, .chapter-chosen dd'), names: all('.chapter-name'), versions: all('.version-name'), line: all('.chapter-said, .chapters-said').join(' '),
    cmds: [...document.querySelectorAll('.frame-command')].map((c) => [...c.querySelectorAll('.frame-key')].map((k) => k.textContent).join('') + ' ' + c.querySelector('.frame-label').textContent),
    ask: pn?.dataset.open === '1' ? pn.innerText : null, all: document.body.innerText };`;

// What a test left open when it failed: stopped, so the run ends and says so.
const left = new Set();
const stopAll = async () => { for (const d of left) await d.stop().catch(() => {}); left.clear(); };

// A cut0 with two clips in a film and nothing cut, its page open and never loaded again.
async function film(chrome, name) {
  const dir = tmpDir(name);
  const d = await startTestDaemon(name, { dataDir: path.join(dir, 'data'), keyDir: path.join(dir, 'keys'), claudeProjects: path.join(dir, 'chats') });
  left.add(d);
  const p = await openPage(chrome, d.bootstrap, { hash: '', pictures: false });
  await p.wait("return document.querySelector('#board')?.dataset.first === 'nothing'");
  await p.ev('window.same = true; return true;');
  const media = path.join(dir, 'Made-up trip');
  await makeMedia(media, ['clip30.mp4', 'late.mp4']);
  await p.key('j');
  await p.type(media);
  await p.key('Return');
  await p.wait("return document.querySelector('#board')?.dataset.first === 'ready'", 60000);
  const corner = (label) => p.wait(`return [...document.querySelectorAll('.frame-command .frame-label')].at(-1)?.textContent === ${JSON.stringify(label)}`);
  const seen = () => p.ev(SEEN);
  const connect = async () => {
    await corner('Connect a chat');
    await p.key('j', 600);
    await p.wait("return !!document.querySelector('.st-row')");
    await p.key('Return', 600);
    const text = await p.wait("return document.querySelector('.st-detail .st-line')?.textContent");
    await p.key('Esc');
    await p.press('.frame-view[data-view="film"]');
    return KEY.exec(text)[1];
  };
  const clips = async () => (await boardGet(d, `/api/board/media?project=${PROJECT}&kind=video&limit=10&offset=0`)).json.assets.map((a) => a.id);
  return { dir, d, p, corner, seen, connect, clips, async close() { assert.equal(await p.ev('return window.same'), true, 'the page was never loaded again'); assert.deepEqual(p.errors, []); await p.close(); left.delete(d); await d.stop(); } };
}

test('a chat connected in Settings moves the film on by itself: it is there at once, and heard from at its first call', { skip, timeout: 240000 }, async () => {
  const chrome = await launchChrome();
  try {
    const f = await film(chrome, 'newcomer-connect');
    const key = await f.connect();
    await f.corner('Say what the film is');
    assert.match((await f.seen()).all, /not heard from yet/);
    assert.equal((await tool(f.d, key, 'lane_resume')).status, 200);
    await f.p.wait("return /heard from just now/.test(document.querySelector('.chapter-chosen')?.textContent ?? '')");
    await f.close();
    // One connected from a terminal, with no title and no role, says nothing until it calls.
    const g = await film(chrome, 'newcomer-terminal');
    await g.corner('Connect a chat');
    const { token } = (await request(`${g.d.api}/api/tokens`, { method: 'POST', headers: bearer(g.d.leadToken), body: { lane: 'editor', project: PROJECT } })).json;
    assert.equal((await tool(g.d, token, 'lane_resume')).status, 200);
    await g.corner('Say what the film is');
    await g.close();
  } finally { await chrome.close(); await stopAll(); }
});
