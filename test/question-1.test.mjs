// One question, one look: whatever waits for the owner is the same block in every view that shows it
// (src/board/question.js), read off the page in headless Chrome on made-up films; skipped with a reason
// when Chrome is not installed, or with CUT0_TEST_CHROME=0.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { launchChrome, CHROME } from './cdp.mjs';
import { serveReal } from './canvas-clean-made.mjs';
import { PICS } from './canvas-clean-real.mjs';
import { waitingFilm } from './next-made.mjs';
import { openPage } from './next-page.mjs';
import { madeRules, serveRules } from './rules-made.mjs';
import { open, pause } from './rules-page.mjs';
import { wordsOf } from '../src/board/asking.js';

const skip = process.env.CUT0_TEST_CHROME === '0' ? 'CUT0_TEST_CHROME=0' : !fs.existsSync(CHROME) && 'Google Chrome is not installed';
// How each piece of the block is set, and the room between them.
const LOOK = `const q = document.querySelector('.question'); if (!q) return null; const s = (k, e = q.querySelector(k)) => { if (!e) return null; const c = getComputedStyle(e); return [c.fontSize, c.lineHeight, c.fontWeight, c.color, c.textTransform, c.textAlign].join(' '); };
  const key = q.querySelector('.reading-choice .frame-key'); const [a, b] = [...q.querySelectorAll('.reading-choice')].map((e) => e.getBoundingClientRect());
  return { who: s('.reading-who'), question: s('.reading-question'), key: s('.reading-choice .frame-key'), answer: s('.reading-choice .reading-answer'), said: s('.reading-his'), apart: Math.round(q.querySelector('.reading-question').getBoundingClientRect().top - q.querySelector('.reading-who').getBoundingClientRect().bottom),
    left: Math.round(q.querySelector('.reading-answer').getBoundingClientRect().left - key.getBoundingClientRect().right), under: Math.round(b.left - a.left), order: [...q.children].map((e) => e.className.split(' ')[0]) };`;

test('a suggested rule in the words of every question: the rule, then the words it rests on, then the answers', () => {
  const s = { id: 'y7', from: 'check', time: '2026-01-05T10:00:00Z', text: 'Shots 5 s or shorter', quote: 'it is pretty but nothing happens', by: 'Pacing', why: 'two lake shots were cut back', checked: [{ measure: 'shot.length', says: 'Shots 5 s or shorter' }], clashes: [{ text: 'No shot longer than 7 s' }], reach: { level: 'person' } };
  const w = wordsOf({ key: 'rule:y7', kind: 'rule', act: 'look', time: s.time, of: s }, { project: 'film' });
  assert.equal(w.who, 'Suggested by Pacing, 5 Jan');
  assert.deepEqual([w.question, w.said, w.notes, w.more], ['Shots 5 s or shorter', 'You said \u201cit is pretty but nothing happens\u201d', ['Will be checked on every version', 'Clashes with \u201cNo shot longer than 7 s\u201d'], 'Two lake shots were cut back']);
  assert.deepEqual(w.answers.map((a) => [a.label, a.send]), [
    ['Keep for this film', { op: 'rule', project: 'film', suggestion: 'y7', level: 'work' }],
    ['Keep for all my work', { op: 'rule', project: 'film', suggestion: 'y7', level: 'person' }],
    ['Drop', { op: 'rule', project: 'film', suggestion: 'y7', drop: true }]]);
});

test('a kept shot that is gone is shown, and a rule is asked as a question on the film is', { skip, timeout: 240000 }, async (t) => {
  const chrome = await launchChrome();
  const f = waitingFilm([0]);
  f.breaks('p7', 'b401');
  f.keeps.kept_shots[0].clip = Object.keys(PICS).find((k) => /^a/.test(k));
  const d = await serveReal(f.story, { answers: f.answers, refuse: f.take });
  const m = await madeRules('question-1', { suggested: 3 });
  const rules = await serveRules(m);
  t.after(async () => { await chrome.close(); await d.close(); await rules.close(); await m.close(); });
  const p = await openPage(chrome, d.url);
  await p.ready();
  await p.key('j');
  assert.equal((await p.seen()).question, 'Should the music start before the first boat is seen?');
  const onFilm = await p.ev(LOOK);
  assert.ok(onFilm, 'the question is the block');
  await p.key('j', 600);
  const s = await p.seen();
  assert.match(s.question, /^A kept shot is gone: The gull on the rail/);
  await p.wait("return !!document.querySelector('.question .reading-picture img');");
  await pause(300);
  const at = await p.ev(`const b = (e) => { const r = e.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height, b: r.bottom }; };
    const i = document.querySelector('.question .reading-picture img'); return { n: document.querySelectorAll('.question .reading-picture').length, pic: b(i.parentNode), own: i.naturalWidth > 0, q: b(document.querySelector('.reading-question')), row: Math.max(...[...document.querySelectorAll('.version-label')].map((e) => e.getBoundingClientRect().bottom)), words: b(document.querySelector('.chapter-chosen')) };`);
  assert.equal(at.n, 1);
  assert.ok(at.own && at.pic.w > 30 && at.pic.h > 60, `the shot is seen: ${JSON.stringify(at)}`);
  assert.ok(at.pic.b <= at.q.y, 'over the question');
  assert.ok(Math.abs(at.pic.x - at.q.x) < 1, 'on its left edge');
  assert.ok(at.pic.y >= at.row, 'under the names of the versions');
  assert.deepEqual(p.errors, []);
  await p.close();

  const r = await open(chrome, rules.url, [1380, 800]);
  await r.waiting();
  await r.wait("return !!document.querySelector('.question');");
  await pause(300);
  const inRules = await r.ev(LOOK);
  for (const k of ['who', 'question', 'key', 'answer', 'apart', 'left', 'under']) assert.deepEqual(inRules[k], onFilm[k], `${k}: the same in both`);
  assert.deepEqual(inRules.order.slice(0, 3), ['reading-who', 'reading-question', 'reading-his'], 'who suggests it, the rule, then the words it rests on');
  assert.equal(await r.ev("return document.querySelectorAll('.tq-panel').length;"), 0, 'no card');
  assert.deepEqual(r.errors, []);
  await r.close();
});
