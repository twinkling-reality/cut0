// A question can be heard and seen where it is asked, on a real test daemon and in headless Chrome: the
// answers of a decision with something to play stand in the row as pictures, and Space plays one. Every
// film, clip, song, name and word is made up, and the browser is muted. Set CUT0_NEXT_SHOTS to a folder for pictures.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { launchChrome, CHROME } from './cdp.mjs';
import { openPage, pause } from './next-page.mjs';
import { madeFilm } from './hear-made.mjs';

const skip = process.env.CUT0_TEST_CHROME === '0' ? 'CUT0_TEST_CHROME=0' : !fs.existsSync(CHROME) && 'Google Chrome is not installed';
const taken = (r) => { assert.ok(!r.json?.error && r.status < 300, JSON.stringify(r.json)); return r.json; };
const open = (chrome, d, size = [1380, 800]) => openPage(chrome, d.bootstrap, { width: size[0], height: size[1], hash: '', pictures: false, shots: process.env.CUT0_NEXT_SHOTS ?? null });
// The film on its daemon and the browser, both closed whatever happens.
async function onFilm(name, work) {
  const chrome = await launchChrome();
  let f = null;
  try { f = await madeFilm(name); await work(f, chrome); } finally { await chrome.close(); await f?.d.stop(); }
}
const ROW = `return { names: [...document.querySelectorAll('.version-label')].map((e) => [e.querySelector('.version-label-text').textContent.replace(/ ✓$/, ''), (e.querySelector('.version-state') ?? e.querySelector('.version-does'))?.textContent ?? '']),
  playing: document.querySelector('.chapter-large video')?.dataset.preview ?? null, status: document.querySelector('.reading-status')?.textContent ?? null };`;

test('the answers of a decision that show something stand in the row, and Space plays the one he is on', { skip, timeout: 180000 }, async () => {
  await onFilm('hear-clips', async (f, chrome) => {
    taken(await f.propose({ decisions: [{ scene: f.valley, choice: 'valley.end', question: 'What does the walk end on?', options: [
      { id: 'path', label: 'The path, close', media: [{ asset: f.ids.path, in: 2, out: 6 }] },
      { id: 'gate', label: 'The gate', media: [{ asset: f.ids.gate, in: 1, out: 5 }] },
      { id: 'none', label: 'Neither' }] }] }));
    const p = await open(chrome, f.d);
    await p.wait("return document.querySelector('.chapter-fixed .frame-command[data-command=\"next\"]')");
    await p.key('j', 700);
    assert.ok((await p.seen()).cmds.includes('Space Play'), 'J opens it on the first answer');
    await p.key('Up', 400);
    const at = await p.seen();
    assert.equal(at.question, 'What does the walk end on?');
    assert.deepEqual(at.answers, ['1 The path, close', '2 The gate', '3 Neither'], 'every answer under the question');
    assert.deepEqual((await p.ev(ROW)).names, [['The path, close', '4 s'], ['The gate', '4 s']], 'the two with something to play in the row');
    assert.ok(at.cmds.includes('↓ Answers'), at.cmds.join());
    await p.key('Down', 400);
    assert.ok((await p.seen()).cmds.includes('Space Play'), (await p.seen()).cmds.join());
    assert.ok((await p.seen()).cmds.length <= 4);
    await p.wait("return document.querySelectorAll('.item.vrow img').length === 2");
    await p.shot('hear-1-clips');
    await p.key('Space');
    await p.wait("return document.querySelector('.chapter-large video')?.currentTime > 0.2");
    const one = (await p.ev(ROW)).playing;
    await p.key('Esc');
    await p.key('Right');
    await p.key('Space');
    await p.wait(`return ![null, ${JSON.stringify(one)}].includes(document.querySelector('.chapter-large video')?.dataset.preview ?? null)`);
    await p.key('Esc');
    await p.key('Up');
    await p.key('1', 900);
    assert.equal((await p.seen()).question, 'The path, close', 'his answer stands, and its row with it');
    assert.equal((await p.ev(ROW)).names.length, 2);
    assert.deepEqual(p.errors, []);
    await p.close();
  });
});

test('which song: the same pictures play with each, at a part and at a version that waits; a shot plays', { skip, timeout: 240000 }, async () => {
  await onFilm('hear-songs', async (f, chrome) => {
    const { ids } = f;
    const songs = [{ id: 'slow', label: 'The slow one', song: { asset: ids.slow, song_in: 10, at: 12 } }, { id: 'ferry', label: 'The ferry one', song: { asset: ids.ferry, at: 12 } }, { id: 'none', label: 'No song' }];
    taken(await f.propose({ version_states: [{ branch: f.walk, held: 'Which song does the walk down end on?', held_options: songs }] }));
    const p = await open(chrome, f.d);
    const next = "return document.querySelector('.chapter-fixed .frame-command[data-command=\"next\"]')";
    const large = "document.querySelector('.chapter-large video')";
    await p.wait(next);
    await p.key('j', 700);
    let at = await p.seen();
    assert.equal(at.question, 'Which song does the walk down end on?');
    assert.deepEqual(at.answers.slice(0, 3), ['1 The slow one', '2 The ferry one', '3 No song']);
    assert.deepEqual((await p.ev(ROW)).names, [['The slow one', 'Song comes in at 0:12'], ['The ferry one', 'Song comes in at 0:12']]);
    assert.ok(at.cmds.includes('Space Play') && at.cmds.length <= 4 && at.cmds.filter((c) => c.startsWith('/')).length === 1, at.cmds.join());
    await p.wait("return document.querySelectorAll('.item.vrow img').length === 2");
    await p.shot('hear-2-songs');
    const began = Date.now();
    await p.key('Space', 0);
    const meanwhile = await p.ev(ROW);
    assert.deepEqual([meanwhile.names[0], meanwhile.status], [['The slow one', 'Plays once it is made'], null], 'said in the line under it, so that nothing moves');
    await p.shot('hear-3-being-made');
    await p.wait(`return ${large}?.currentTime > 0.05`);
    const took = Date.now() - began;
    console.log(`# the first Space on a version of 20 s: ${took} ms until it plays`);
    assert.ok(took < 15000, `${took} ms`);
    const one = await p.ev(`const v = ${large}; return [v.dataset.preview, v.duration, v.muted];`);
    assert.ok(Math.abs(one[1] - 20) < 0.2, String(one[1]));
    await p.shot('hear-4-playing');
    const beside = await p.ev(`const a = document.querySelector('.chapter-large').getBoundingClientRect(), b = document.querySelector('.chapter-chosen').getBoundingClientRect(); return { seen: getComputedStyle(document.querySelector('.chapter-chosen')).visibility, gap: b.left - a.right, ends: b.right, bold: [...document.querySelectorAll('.reading-answer.in-hand')].map((e) => e.textContent) };`);
    assert.ok(beside.seen === 'visible' && beside.gap >= 20 && beside.ends <= 1380, `the question stays beside what plays: ${JSON.stringify(beside)}`);
    assert.deepEqual(beside.bold, ['The slow one']);
    // Right goes on with the other one; the same pictures, its song.
    await p.key('Right');
    await p.wait(`return ${large}?.currentTime > 0.05 && ${large}.dataset.preview !== ${JSON.stringify(one[0])}`);
    assert.deepEqual(await p.ev("return [...document.querySelectorAll('.reading-answer.in-hand')].map((e) => e.textContent)"), ['The ferry one']);
    await p.key('Left');
    await p.wait(`return ${large}?.dataset.preview === ${JSON.stringify(one[0])} && ${large}.currentTime > 0.05`);
    await p.key('Esc');
    // Up is the version that waits, among the part's versions, and Down its answers again.
    await p.key('Up', 400);
    at = await p.seen();
    assert.deepEqual((await p.ev(ROW)).names.map((x) => x[0]), ['Walk', 'Path first'], 'each by its own name, without the part\'s (Valley)');
    assert.equal(at.question, 'Which song does the walk down end on?');
    assert.ok(at.cmds.includes('↓ Answers') && at.cmds.length <= 4, at.cmds.join());
    await p.shot('hear-5-version');
    await p.key('Down', 400);
    await p.key('2', 900);
    assert.equal((await p.seen()).question, 'The ferry one');
    const b = f.d.store.getBranch(f.walk);
    assert.deepEqual([b.held, b.hold_response.option], [null, 'ferry']);
    // A song he holds is not heard: the answer says so before he judges it by ear.
    taken(await f.propose({ version_states: [{ branch: f.walk, held: 'And with which one now?', held_options: songs }] }));
    await f.own('hold', { asset: ids.slow, hold: true });
    await p.wait(next);
    await p.key('j', 900);
    assert.deepEqual((await p.ev(ROW)).names, [['The slow one', 'Its song is on hold, not heard'], ['The ferry one', 'Song comes in at 0:12']]);
    await p.shot('hear-7-held-song');
    await f.own('release', { asset: ids.slow });
    taken(await f.propose({ version_states: [{ branch: f.walk, held: null }] }));
    // A question about a shot: the shot stands in the row and plays.
    taken(await f.propose({ decisions: [{ scene: f.harbour, choice: 'harbour.hold', question: 'Is this shot held long enough?', about: [{ asset: ids.gate, in: 1, out: 7 }], options: [{ id: 'yes', label: 'Yes' }, { id: 'no', label: 'Longer' }] }] }));
    await p.wait(next);
    await p.key('j', 700);
    at = await p.seen();
    assert.equal(at.question, 'Is this shot held long enough?');
    assert.deepEqual((await p.ev(ROW)).names, [['The shot', '6 s']]);
    assert.ok(at.cmds.includes('Space Play') && !at.cmds.some((c) => c.startsWith('← →')), at.cmds.join());
    await p.wait("return document.querySelectorAll('.item.vrow img').length === 1");
    await p.shot('hear-6-shot');
    await p.key('Space');
    await p.wait(`return ${large}?.currentTime > 0.05 && Math.abs(${large}.duration - 6) < 0.2`);
    await p.key('Esc');
    await p.key('Up', 400);
    assert.ok((await p.seen()).cmds.includes('↓ The shot'), (await p.seen()).cmds.join());
    assert.deepEqual(p.errors, []);
    await p.close();
  });
});
