// The questions about clips as the person has them (src/board/clip-questions.js), in headless Chrome on the real daemon with clips that
// are made here: the count on Footage and in the panel, the clip that plays beside the question with its sound, an answer in their own
// words, one that is pressed, one that is skipped, what then stands with the clip, and that all of it is in reach of a thumb at 390
// wide. ASKME_SHOTS=<folder> keeps a picture of each state, in light and dark.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { launchChrome, CHROME } from './cdp.mjs';
import { openPage, pause } from './next-page.mjs';
import { DAEMON, agentActor } from '../src/store.mjs';
import { UNSURE, madeFiles, madeQuestions } from './clip-questions-made.mjs';
import { boardGet, startTestDaemon } from './helpers.mjs';

const skip = process.env.CUT0_TEST_CHROME === '0' ? 'CUT0_TEST_CHROME=0' : !fs.existsSync(CHROME) && 'Google Chrome is not installed';
const SHOTS = process.env.ASKME_SHOTS ?? null;
let d; let c; let chrome; let p;
before(async () => {
  if (skip) return;
  d = await startTestDaemon('clip-questions-page', { workFolders: false, claudeCode: false, fcpWatch: false, loadLimit: 1000 }); await d.ingest.stop();
  const made = path.join(d.dataDir, 'made'); c = madeQuestions(d.store, 'lake', await madeFiles(made)); d.store.addFolder(DAEMON, 'lake', { path: made });
  chrome = await launchChrome();
  p = await openPage(chrome, `${d.origin}/`, { hash: '#code=none', pictures: false });
  await p.tab.send('Network.setCookies', { cookies: [{ name: `cut0_session_${d.port}`, value: d.ownerSession, domain: 'localhost', path: '/', httpOnly: true, sameSite: 'Strict' }] });
});
after(async () => { await chrome?.close(); await d?.stop(); });

const size = async (width, height, phone = false) => { await p.tab.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: phone ? 2 : 1, mobile: phone }); };
const shade = (value) => p.tab.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value }] });
async function shot(name) {
  if (!SHOTS) return;
  fs.mkdirSync(SHOTS, { recursive: true });
  for (const value of ['light', 'dark']) { await shade(value); await pause(350); const { data } = await p.tab.send('Page.captureScreenshot', { format: 'png' }); fs.writeFileSync(path.join(SHOTS, `${name}-${value}.png`), Buffer.from(data, 'base64')); }
  await shade('light');
}
const open = async () => { await p.tab.navigate(`${d.origin}/?project=lake&view=footage`); await p.wait("return document.querySelector('.lib-asks');", 30000); };
const asked = () => p.ev(`const t = (s) => document.querySelector('.asks ' + s)?.textContent ?? null; return { count: t('.asks-count'), question: t('.asks-question'), quote: t('.asks-quote'), said: t('.asks-said'), wrong: t('.asks-wrong'),
  answers: [...document.querySelectorAll('.asks-answer')].map((e) => [...e.children].slice(1).map((x) => x.textContent).join(' | ')), acts: [...document.querySelectorAll('.asks-act')].map((e) => e.textContent) };`);
const question = (text) => p.wait(`return document.querySelector('.asks-question')?.textContent === ${JSON.stringify(text)};`);
const plays = () => p.wait("const v = document.querySelector('.asks video'); return v && !v.hidden && !v.paused && v.currentTime > 0.2 && { muted: v.muted, volume: v.volume, long: v.duration, wide: v.videoWidth, high: v.videoHeight };", 40000);
const type = async (text) => { await p.ev("document.querySelector('.asks-field').focus();"); await p.type(text); };
const act = (name) => p.press(`.asks-act[data-act="${name}"]`, 300);
const GET = 'What do others need to know to get this joke?'; const HEARD = 'What is said here?'; const FUNNY = 'What is funny here?'; const WHO = 'Who is the man in a red hat?';

test('on a phone the clip plays above the question, and all that is pressed is large enough and in reach', { skip, timeout: 180000 }, async () => {
  await size(390, 844, true); await open();
  assert.equal(await p.ev("return document.querySelector('.lib-asks').textContent;"), '4 Questions');
  assert.equal(await p.ev("return document.querySelectorAll('.asks, dialog').length;"), 0, 'nothing opens by itself'); await shot('footage-390');
  await p.press('.lib-asks'); await question(GET);
  const v = await plays(); assert.deepEqual([v.muted, v.volume], [false, 1]);
  const all = await p.ev(`const dock = document.querySelector('.phone-dock').getBoundingClientRect().top; const wide = document.documentElement.scrollWidth;
    return { wide, dock, video: document.querySelector('.asks-picture').getBoundingClientRect().bottom, words: document.querySelector('.asks-question').getBoundingClientRect().top,
      press: [...document.querySelectorAll('.asks-side button, .asks-side textarea')].map((e) => { const r = e.getBoundingClientRect(); return [e.textContent || 'field', r.left, r.top, r.right, r.bottom]; }) };`);
  assert.equal(all.wide, 390); assert.ok(all.video <= all.words);
  for (const [name, left, top, right, bottom] of all.press) { assert.ok(bottom - top >= 43.5, `${name} is ${bottom - top} high`); assert.ok(left >= 0 && right <= 390 && bottom <= all.dock + 0.5, `${name} is in reach`); assert.ok(top > 844 * 0.4, `${name} is in the lower part`); }
  await shot('question-390');
  await act('Not Now'); assert.equal(await p.ev("return !!document.querySelector('.asks') || !document.querySelector('.footage-page, .page');"), false, 'Footage is there again');
  assert.equal((await boardGet(d, '/api/board/clip-questions?project=lake')).json.questions.length, 4, 'and nothing was stored');
});

test('answers in their own words, by a press and by a skip follow one another, and can be gone back to', { skip, timeout: 240000 }, async () => {
  await size(1380, 800); await open(); await p.press('.lib-asks'); await question(GET); await plays(); await shot('question-1380');
  let a = await asked(); assert.equal(a.count, 'Question 1 of 4'); assert.match(a.answers[0], /lost a bet the day before\. \| A Guess/);
  await type('He bet that it would rain'); await shot('typed-1380'); await p.key('Return');
  await question(HEARD); a = await asked(); assert.equal(a.quote, `\u201c${UNSURE}\u201d`); assert.equal(a.answers[0], 'Right as Written');
  const v = await plays(); assert.ok(Math.abs(v.long - 3.88) < 0.3, `a second before to a second after: ${v.long}`); await shot('words-1380');
  // Pressed once it is over, it plays from its start.
  await p.wait("return document.querySelector('.asks video').ended;"); await p.press('.asks-picture'); await plays();
  await p.key('1'); await question(FUNNY); const up = await plays(); assert.ok(up.high > up.wide); await shot('upright-1380');
  await act('Previous'); a = await asked(); assert.equal(a.said, 'You answered this one.'); assert.ok(a.acts.includes('Take Back')); await shot('answered-1380');
  await size(390, 844, true); await pause(400); assert.equal(await p.ev("return getComputedStyle(document.querySelector('.asks-answer.on')).backgroundColor;"), 'rgb(30, 105, 254)', 'the chosen one is told on a phone too'); await shot('answered-390'); await size(1380, 800); await pause(400);
  await act('Next'); await act('Skip'); await question(WHO); a = await asked(); assert.ok(a.acts.includes('Skip')); await shot('person-1380');
  await p.key('Esc'); await p.wait("return !document.querySelector('.asks') && document.querySelector('.lib-asks')?.textContent === '1 Question';");
  assert.deepEqual((await boardGet(d, '/api/board/clip-questions?project=lake')).json.questions.map((q) => q.question), [WHO]);
});

test('the panel has the count too, and the end says what was saved', { skip, timeout: 120000 }, async () => {
  await p.press('.place-button'); await p.wait("return document.querySelector('[data-card=\"clip-questions\"] h2')?.textContent === '1 Question';"); await shot('panel-1380');
  await p.press('[data-card="clip-questions"] button'); await question(WHO); assert.equal(await p.ev("return !!document.querySelector('.place');"), false);
  await type('Ben'); await act('Save'); await question('No question is open.'); assert.equal(await p.ev("return document.querySelector('.asks-about').textContent;"), '1 answer was saved with your clips.'); await shot('end-1380');
  await act('Done'); await p.wait("return !document.querySelector('.asks') && document.querySelector('.library') && !document.querySelector('.lib-asks');");
});

test('what they said stands with the clip on Footage, and is changed and taken back there', { skip, timeout: 120000 }, async () => {
  const cell = `[data-clip="${c.bet}"]`; await p.wait(`return document.querySelector('${cell}');`); await p.press(cell);
  const box = '.lib-answer'; const said = () => p.ev(`return [...document.querySelectorAll('${box} .lib-wrote-text')].map((e) => e.textContent);`);
  await p.wait(`return document.querySelector('${box}');`); assert.deepEqual(await said(), ['He bet that it would rain']);
  assert.match(await p.ev(`return document.querySelector('${box}').textContent;`), /By you/); await shot('clip-1380');
  await p.press(`${box} [data-act="Change"]`); await p.ev(`const f = document.querySelector('.lib-answer-field'); f.focus(); f.select();`); await p.type('He lost a bet about the rain'); await p.key('Return');
  await p.wait(`return document.querySelector('${box} .lib-wrote-text')?.textContent === 'He lost a bet about the rain';`);
  await p.press(`${box} [data-act="Take Back"]`); await p.wait(`return !document.querySelector('${box}') && document.querySelector('.lib-asks')?.textContent === '1 Question';`);
  // What an agent asks comes to the page that stands open, as a count alone.
  d.store.addRangeFact(agentActor('looker'), 'lake', { asset: c.idle, from_s: 2, to_s: 4, kind: 'question', label: 'Which boat is it?' });
  await p.wait("return document.querySelector('.lib-asks')?.textContent === '2 Questions' && !document.querySelector('.asks');");
  assert.deepEqual(p.errors, []);
});
