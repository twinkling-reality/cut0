// An answer the owner gave to a question on the board can be given again, in headless Chrome on the
// made-up film of ten parts (next-made.mjs). Where his answer stands, C (or a press on it) gives the
// question back with the answer he gave marked; another one is one act and stands in its place; the same
// one, or Esc, sends nothing and goes back; a refusal says so in cut0's words and keeps the question;
// one that takes only his own words goes straight to them. A decision in the story has no C: the engine
// takes another only once the first is reversed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { launchChrome, CHROME } from './cdp.mjs';
import { serveReal } from './canvas-clean-made.mjs';
import { waitingFilm } from './next-made.mjs';
import { openPage } from './next-page.mjs';

const skip = process.env.CUT0_TEST_CHROME === '0' ? 'CUT0_TEST_CHROME=0' : !fs.existsSync(CHROME) && 'Google Chrome is not installed';
const SIZES = [[1380, 800], [1180, 700]];
const SHOTS = process.env.CUT0_SETTINGS_SHOTS ?? null;
// What a check that fails leaves open: closed, so that the file ends and says so.
const left = new Set();
const closeAll = async () => { for (const d of left) await d.close(); left.clear(); };
const ON = `return [...document.querySelectorAll('.reading-choice.on')].map((e) => [e.dataset.answer, e.getAttribute('aria-pressed'), getComputedStyle(e.querySelector('.frame-key')).backgroundColor]);`;

// The film with some things waiting, served and opened; `d.f.no` refuses the next answer with a line.
async function film(chrome, things, size) {
  const f = waitingFilm(things);
  const d = await serveReal(f.story, { answers: f.answers, refuse: (ops) => (f.no ? { line: f.no, status: 409 } : f.take(ops)) });
  left.add(d);
  const p = await openPage(chrome, d.url, { width: size[0], height: size[1] });
  await p.ready();
  const shot = async (name) => { if (SHOTS) { const r = await p.tab.send('Page.captureScreenshot', { format: 'png' }); fs.writeFileSync(`${SHOTS}/${size.join('x')}-${name}.png`, Buffer.from(r.data, 'base64')); } };
  return { f, d, p, shot, async close() { assert.deepEqual(p.errors, []); await p.close(); left.delete(d); await d.close(); } };
}
const inside = (s, [W], at) => {
  assert.ok(s.ids.length <= 4, `${at}: at most four commands (${s.cmds})`);
  assert.ok(s.words.y >= 0 && s.words.b <= s.bar.y && s.bar.r <= W, `${at}: over the commands and in the window (${JSON.stringify([s.words, s.bar])})`);
};

test('a pick is changed where it stands, by the keys and by the pointer', { skip, timeout: 240000 }, async () => {
  const chrome = await launchChrome();
  try {
    for (const size of SIZES) {
      const at = size.join(' by ');
      const { f, d, p, shot, close } = await film(chrome, [3], size);
      await p.key('j');
      const asked = await p.seen();
      assert.deepEqual([asked.question, asked.answers, await p.ev(ON)], ['Which way into the market?', ['1 Through the fish stalls', '2 From above, then down'], []], `${at}: nothing is marked before he answers`);
      await p.key('1', 700);
      const given = await p.seen();
      assert.deepEqual([given.who, given.question, given.asked, given.answers], ['You, now', 'Through the fish stalls', 'Which way into the market?', ['C Change your answer']], at);
      inside(given, size, at);
      await shot('change-1-given');
      // The numbers do nothing while his answer stands.
      await p.key('2', 400);
      assert.equal(d.acts.length, 1, `${at}: a number pressed twice answers once`);
      await p.key('c', 400);
      const again = await p.seen();
      assert.deepEqual([again.question, again.answers], [asked.question, asked.answers], `${at}: the question is back`);
      assert.deepEqual((await p.ev(ON)).map(([k, pressed]) => [k, pressed]), [['1', 'true']], `${at}: with his answer marked`);
      assert.ok(again.cmds.includes('Esc Back'), `${at}: and a way back (${again.cmds})`);
      assert.ok(Math.abs(again.words.x - asked.words.x) < 1 && Math.abs(again.words.y - asked.words.y) < 1, `${at}: where it stood`);
      inside(again, size, at);
      await shot('change-2-again');
      // Esc, and the same answer again: nothing is sent, his answer is what he reads.
      for (const key of ['Esc', '1']) {
        await p.key(key, 400);
        const s = await p.seen();
        assert.deepEqual([s.his, s.answers, d.acts.length], ['You: Through the fish stalls', ['C Change your answer'], 1], `${at}, ${key}`);
        await p.key('c', 400);
      }
      f.no = 'The board is busy. Try again.';
      await p.key('2', 700);
      const refused = await p.seen();
      assert.deepEqual([refused.said, refused.question, (await p.ev(ON)).map(([k]) => k)], [f.no, asked.question, ['1']], `${at}: refused, the first answer still counts`);
      f.no = null;
      // By the pointer: one act, and it stands in the place of the first.
      await p.press('[data-answer="2"]', 700);
      const changed = await p.seen();
      assert.deepEqual([changed.who, changed.question, changed.answers], ['You, now', 'From above, then down', ['C Change your answer']], at);
      assert.deepEqual(d.acts.filter((a) => a.op === 'answer').map((a) => a.option), ['a', 'b', 'b'], `${at}: the first, the one refused, the one taken`);
      await p.press('[data-answer="C"]', 400);
      assert.deepEqual((await p.ev(ON)).map(([k]) => k), ['2'], `${at}: the newest is the one marked`);
      await close();
    }
  } finally { await chrome.close(); await closeAll(); }
});

test('an answer passed on, then changed; one in his own words; a story decision has no way back yet', { skip, timeout: 240000 }, async () => {
  const chrome = await launchChrome();
  try {
    const { d, p, shot, close } = await film(chrome, [5], SIZES[0]);
    await p.key('j');
    await p.key('1', 700);
    assert.equal(d.acts.at(-1).op, 'confirm');
    await p.key('c', 400);
    assert.deepEqual((await p.ev(ON)).map(([k]) => k), ['1'], 'the yes he confirmed is marked');
    await p.key('2', 700);
    assert.deepEqual([d.acts.at(-1), (await p.seen()).question], [{ op: 'answer', post: 'p32', yes: false }, 'No']);
    await close();

    const words = await film(chrome, [9], SIZES[0]);
    await words.p.key('j');
    await words.p.key('/');
    await words.p.type('The weather, and then a song');
    await words.p.key('Return', 700);
    assert.deepEqual((await words.p.seen()).answers, ['C Change your answer']);
    await words.p.key('c', 400);
    const open = await words.p.seen();
    assert.deepEqual([open.panel?.mode, open.his], ['answer', '“The weather, and then a song”'], 'straight to his own words, with those he gave above');
    await words.shot('change-3-words');
    await words.p.type('Only the weather');
    await words.p.key('Return', 700);
    assert.deepEqual([words.d.acts.at(-1), (await words.p.seen()).question], [{ op: 'answer', post: 'p33', text: 'Only the weather' }, 'Only the weather']);
    await words.close();

    const story = await film(chrome, [0], SIZES[0]);
    await story.p.key('j');
    await story.p.key('1', 700);
    assert.deepEqual([(await story.p.seen()).who, (await story.p.seen()).answers], ['You, now', []]);
    await story.p.key('c', 400);
    assert.deepEqual([(await story.p.seen()).who, story.d.acts.length], ['You, now', 1]);
    await story.close();
  } finally { await chrome.close(); await closeAll(); }
});
