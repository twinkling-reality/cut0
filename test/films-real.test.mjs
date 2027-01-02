// What somebody does first with a second film, on a real cut0 with made-up clips: New film behind the name, a
// folder chosen, back to the first film while the new one is still read in, and to the new one again. The folder is
// chosen by a made-up program (made-chooser.cjs): no window opens. How long a film takes to open is said at the end.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { launchChrome, CHROME } from './cdp.mjs';
import { startTestDaemon, makeMedia, boardGet, ownerPost, mint, tool, waitFor } from './helpers.mjs';
import { tempDir } from './temp-folder.mjs';
import { openPage, pause } from './next-page.mjs';

const skip = process.env.CUT0_TEST_CHROME === '0' ? 'CUT0_TEST_CHROME=0' : !fs.existsSync(CHROME) && 'Google Chrome is not installed';
const SHOTS = process.env.CUT0_FILMS_SHOTS || null;
const SEEN = `const text = (s) => document.querySelector(s)?.textContent ?? null;
  return { title: text('.frame-title'), parts: document.querySelectorAll('.card.part').length, pics: document.querySelectorAll('.card.part .item img').length, first: document.querySelector('.plane.first, .before') ? document.querySelector('#board').dataset.first : null,
    films: [...document.querySelectorAll('.films .card, .films .film-new')].map((e) => e.querySelector('.card-name, .frame-label').textContent), where: location.search, loads: window.__loads, clips: document.querySelectorAll('.before-clip img').length };`;
const LOADS = 'window.__loads = Number(sessionStorage.getItem("loads") ?? 0) + 1; sessionStorage.setItem("loads", window.__loads);';

test('a second film on a real cut0: begun, left while it is read in, and come back to', { skip, timeout: 300000 }, async () => {
  const dir = tempDir('films-real');
  const file = path.join(dir, 'answer.json');
  const d = await startTestDaemon('films-real', { dataDir: path.join(dir, 'data'), keyDir: path.join(dir, 'keys'), claudeProjects: path.join(dir, 'chats'), chooser: { command: [process.execPath, new URL('./made-chooser.cjs', import.meta.url).pathname, file] } });
  const chrome = await launchChrome();
  const ok = (r) => { assert.ok(r.status < 300, `${r.status} ${r.text}`); return r.json; };
  try {
    // The first film: footage, two parts, a version of each.
    const one = path.join(dir, 'First days');
    await makeMedia(one, ['clip30.mp4', 'clip25.mov', 'late.mp4']);
    ok(await ownerPost(d, 'ingest', { project: 'first-days', folder: one, title: 'First days' }));
    const videos = async (p) => ok(await boardGet(d, `/api/board/media?project=${p}&kind=video`)).assets;
    const clips = await waitFor(async () => { const l = await videos('first-days'); return l.length === 3 && l; });
    const agent = await mint(d, 'lane-cuts', ['read', 'propose']);
    for (const name of ['Opening', 'Harbour']) {
      ok(await ownerPost(d, 'scene', { project: 'first-days', action: 'add', name }));
      const scene = d.store.sceneRows('first-days').find((r) => r.name === name).id;
      ok(await tool(d, agent, 'propose', { project: 'first-days', branches: [{ scene, label: `${name} v1`, rationale: 'Made up.', ranges: clips.map((c) => ({ asset: c.id, in: 0, out: 1.5 })) }] }));
    }
    const two = path.join(dir, 'Second days');
    await makeMedia(two, ['clip2398.mov', 'hlg.mov', 'interlaced.mpg', 'big4k.mov', 'held.mp4']);
    fs.writeFileSync(file, JSON.stringify({ folder: two }));

    const p = await openPage(chrome, d.bootstrap, { width: 1440, height: 900, hash: '', pictures: false, clock: LOADS, shots: SHOTS });
    const until = async (what, f, ms = 20000) => { const t = Date.now(); for (;;) { const s = await p.ev(SEEN); if (f(s)) return s; if (Date.now() - t > ms) assert.fail(`${what}: ${JSON.stringify(s)}`); await pause(50); } };
    await until('the first film', (s) => s.title === 'First days' && s.pics === 2, 60000);

    // New film, his folder, and back before it is read in.
    await p.press('.tab-all > .tab-go', 100);
    assert.deepEqual((await until('his films', (s) => s.films.length > 1)).films, ['First days', 'New Film']);
    await p.press('.film-new', 100);
    await until('the screen of a new film', (s) => s.first === 'nothing' && s.where === '?new=1');
    assert.equal(ok(await boardGet(d, '/api/board/state')).projects.length, 1, 'nothing is made yet');
    await p.press('.plane.first .item.empty', 0);
    await until('the new film', (s) => s.title === 'Second days' && s.where === '?project=second-days');
    const early = ok(await boardGet(d, '/api/board/folders?project=second-days')).folders[0];
    await p.press('.tab-all > .tab-go', 100);
    await until('both films', (s) => s.films.length === 3);
    await p.shot('real-second-film');
    await p.press('[data-key="film:first-days"]', 0);
    const back = await until('the first film again', (s) => s.title === 'First days' && s.parts === 2);
    // What comes in for the new one meanwhile changes nothing here.
    await waitFor(async () => (await videos('second-days')).length === 5, { timeoutMs: 120000 });
    await pause(1500);
    const still = await p.ev(SEEN);
    assert.deepEqual([still.title, still.parts, still.first, still.where, still.loads], ['First days', 2, null, '?project=first-days', back.loads]);

    // And to the new one again, once cut0 is done with it, however busy the Mac is: it has its clips now.
    await waitFor(async () => !['waiting', 'finding', 'reading'].includes(ok(await boardGet(d, '/api/board/folders?project=second-days')).folders[0].ingest.state), { timeoutMs: 180000 });
    await p.press('.tab-all > .tab-go', 100);
    await until('both films', (s) => s.films.length === 3);
    await p.press('[data-key="film:second-days"]', 0);
    const there = await until('the new film with its clips', (s) => s.title === 'Second days' && s.first === 'ready' && s.clips >= 4);
    assert.deepEqual([there.where, there.loads, there.parts], ['?project=second-days', 1, 0]);
    // The key back goes the way he came: the first film, then the new one as it was begun.
    await p.ev('history.back()');
    await until('back once', (s) => s.title === 'First days' && s.parts === 2);
    await p.ev('history.back()');
    await until('back twice', (s) => s.title === 'Second days');
    await p.ev('history.back()');
    await until('where he began', (s) => s.title === 'First days' && s.parts === 2);

    // A chat that is told to use cut0 for the other film brings it here, the page as it is; also where he has just
    // pressed New film.
    assert.equal(d.stream.show('second-days'), true);
    await until('the film of the chat', (s) => s.title === 'Second days' && s.where === '?project=second-days' && s.loads === 1);
    await p.press('.tab-all > .tab-go', 100);
    await until('his films over it', (s) => s.films.length === 3);
    await p.press('.film-new', 100);
    await until('a new film once more', (s) => s.first === 'nothing' && s.where === '?new=1');
    d.stream.show('first-days');
    await until('the first film by a chat', (s) => s.title === 'First days' && s.parts === 2 && s.loads === 1);

    // How long it takes, from the press to the parts and to their pictures, the reads warm.
    const took = [];
    for (const to of ['second-days', 'first-days', 'second-days', 'first-days']) {
      await p.press('.tab-all > .tab-go', 100);
      await until('the cards', (s) => s.films.length === 3);
      const t = await p.ev(`const was = document.querySelector('.frame-title').textContent; const t = performance.now(); document.querySelector('[data-key="film:${to}"]').click(); let name = 0;
        while (performance.now() - t < 5000) { await new Promise(requestAnimationFrame); if (!name && document.querySelector('.frame-title')?.textContent !== was) name = performance.now() - t; if (name && document.querySelectorAll('.card.part .item img, .plane.first .item img').length >= 2) break; } return [Math.round(name), Math.round(performance.now() - t)];`);
      if (to === 'first-days') took.push(t);
      await pause(300);
    }
    console.log(`# a film opened after ${took.map((t) => t[0]).join(' and ')} ms, its pictures after ${took.map((t) => t[1]).join(' and ')} ms; the new folder was ${early?.ingest?.status ?? 'unknown'} when he left it`);
    assert.ok(took.every((t) => t[0] < 1000), JSON.stringify(took));
    assert.deepEqual(p.errors, []);
    await p.close();
  } finally { await chrome.close(); await d.stop(); fs.rmSync(dir, { recursive: true, force: true }); }
});
