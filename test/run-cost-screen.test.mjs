// What a run of cut0's own agent may cost, where the owner meets it, in headless Chrome on the made-up
// film of ten parts. Beside the ask box, before he sends: who answers, on whose account and up to how
// much, one line, in the engine's own words, only while it is cut0's own agent that is asked. At a plan
// that waits: what it cost and what is left; one that used up its limit goes on with a higher one. A run
// its limit ended says so, whatever it was for, and 1 asks the same again with more, once.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { launchChrome, CHROME } from './cdp.mjs';
import { serveReal } from './canvas-clean-made.mjs';
import { waitingFilm, agoIso } from './next-made.mjs';
import { openPage } from './next-page.mjs';
import { paidBy } from '../src/run-cost.mjs';

const skip = process.env.CUT0_TEST_CHROME === '0' ? 'CUT0_TEST_CHROME=0' : !fs.existsSync(CHROME) && 'Google Chrome is not installed';
const SIZES = [[1380, 800], [1180, 700]];
const SHOTS = process.env.CUT0_SETTINGS_SHOTS ?? null;
// What a check that fails leaves open: closed, so that the file ends and says so.
const left = new Set();
const closeAll = async () => { for (const d of left) await d.close(); left.clear(); };
const paid = (more = {}) => paidBy({ program: 'claude', limit_usd: 5, ...more });

// The panel: its lines, the commands in it, and whether the line of the cost is whole, on one line,
// inside it and right over the field.
const PANEL = `const el = document.querySelector('.chapter-ask'); if (el?.dataset.open !== '1') return null;
  const t = (s) => { const e = el.querySelector(s); return e && e.style.display !== 'none' ? e.textContent : null; };
  const c = el.querySelector('.ask-cost'); const r = c.getBoundingClientRect(); const f = el.querySelector('.chapter-ask-field').getBoundingClientRect(); const b = el.getBoundingClientRect();
  return { mine: t('.ask-mine'), by: t('.ask-by'), answer: t('.ask-answer'), cost: t('.ask-cost'), to: el.querySelector('.chapter-ask-field').placeholder, text: el.querySelector('.chapter-ask-field').value,
    choices: [...el.querySelectorAll('.ask-choices .frame-command')].map((e) => [e.querySelector('.frame-key').textContent, e.querySelector('.frame-label').textContent].join(' ')),
    fits: c.style.display === 'none' || (c.scrollWidth <= c.clientWidth && r.height <= 16 && r.right <= b.right && Math.round(f.top - r.bottom) === 4) };`;

async function film(chrome, things, size, change = () => {}) {
  const f = waitingFilm(things);
  f.cost = { project: 'film', can_start: true, paid: paid(), so_far: null };
  change(f);
  // One chat of the film can answer too, and has no name yet.
  const time = new Date().toISOString();
  const lanes = { lanes: [{ lane: 'lane-story', calls: 1, last_call: time, first_call: time, scopes: ['read'], tokens: { live: 1, revoked: 0, minted: time }, work: null }] };
  const d = await serveReal(f.story, { answers: { '/api/board/agents': { time, agents: [] }, '/api/board/lanes': lanes, ...f.answers, '/api/board/run-cost': () => f.cost }, refuse: (ops) => (f.no ? { line: f.no, status: 409 } : f.take(ops)) });
  left.add(d);
  const p = await openPage(chrome, d.url, { width: size[0], height: size[1] });
  await p.ready();
  const shot = async (name) => { if (SHOTS) { const r = await p.tab.send('Page.captureScreenshot', { format: 'png' }); fs.writeFileSync(`${SHOTS}/${size.join('x')}-${name}.png`, Buffer.from(r.data, 'base64')); } };
  return { f, d, p, shot, panel: () => p.ev(PANEL), async close() { assert.deepEqual(p.errors, []); await p.close(); left.delete(d); await d.close(); } };
}
const tab = async (p) => { await p.tab.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 }); await p.tab.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 }); await new Promise((r) => setTimeout(r, 300)); };

test('beside the ask box, before he sends: who answers, on whose account, at most how much', { skip, timeout: 240000 }, async () => {
  const chrome = await launchChrome();
  try {
    for (const size of SIZES) {
      const at = size.join(' by ');
      const { f, d, p, shot, panel, close } = await film(chrome, 0, size);
      await p.key('/', 400);
      assert.deepEqual([(await panel()).cost, (await panel()).to], [null, 'Leave it for the next chat that asks cut0'], `${at}: his own chats cost what they cost him anyway`);
      await tab(p);
      const s = await panel();
      assert.deepEqual([s.to, s.cost, s.fits], ['Ask cut0\'s own agent', 'Claude answers, on your account, at most $5', true], at);
      await p.type('Is the ferry too long?');
      assert.equal((await panel()).cost, s.cost, `${at}: it stays while he types`);
      await shot('cost-2-ask-box');
      assert.deepEqual(d.acts, [], `${at}: nothing was sent yet`);
      await p.key('Return', 500);
      assert.deepEqual(d.acts.at(-1).run.text, 'Is the ferry too long?');
      await p.key('Esc', 300);
      // A higher limit he set, another provider, the example film, none that can start, and a read that fails.
      for (const [cost, words] of [
        [{ can_start: true, paid: paid({ limit_usd: 100, route: 'fireworks' }) }, 'Fireworks answers, on your account, at most $100'],
        [{ can_start: true, paid: paid({ free: true }) }, 'The example film\'s stand-in answers, at no cost'],
        // Where cut0 can start none, its own is not offered.
        [{ can_start: false, why: 'cut0 starts no agent here: whatever started it named none.' }, null],
        [null, 'What it may cost could not be read'],
      ]) {
        f.cost = cost;
        await p.key('/', 400);
        await tab(p);
        const now = await panel();
        assert.deepEqual([now.cost, now.fits], [words, true], at);
        await p.key('Esc', 300);
      }
      await close();
    }
  } finally { await chrome.close(); await closeAll(); }
});

test('at a plan that waits: what it cost and what is left, and a higher limit once it is used up', { skip, timeout: 240000 }, async () => {
  const chrome = await launchChrome();
  const plan = (p) => (f) => { f.answers['/api/board/runs/run-9'] = { ...f.runs[0], plan: { lines: ['Cut the second shower', 'End on the dry road'], versions: 1, estimate: 'It usually takes about 4 min.', paid: paid({ plan: true, ...p }) } }; };
  const LINES = "return [...document.querySelectorAll('.reading-plan li')].map((e) => e.textContent);";
  try {
    for (const size of SIZES) {
      const at = size.join(' by ');
      const a = await film(chrome, [4], size, plan({ spent_usd: 0.42 }));
      await a.p.key('j', 500);
      assert.deepEqual([await a.p.ev(LINES), (await a.p.seen()).answers], [['Cut the second shower', 'End on the dry road', 'It usually takes about 4 min.', 'The plan cost $0.42, at most $4.58 more'], ['1 Go ahead', '2 No']], at);
      await a.shot('cost-3-plan');
      await a.p.key('1', 500);
      assert.deepEqual(a.d.acts.at(-1), { op: 'run_go', run: 'run-9' });
      await a.close();
      const b = await film(chrome, [4], size, plan({ spent_usd: 5.2 }));
      await b.p.key('j', 500);
      assert.deepEqual([(await b.p.ev(LINES)).at(-1), (await b.p.seen()).answers], ['The plan cost $5.20, nothing is left', ['1 Go ahead, at most $11 in all', '2 No']], at);
      await b.shot('cost-4-plan-used-up');
      await b.p.key('1', 500);
      assert.deepEqual(b.d.acts.at(-1), { op: 'run_go', run: 'run-9', cost_max_usd: 11 });
      await b.close();
    }
  } finally { await chrome.close(); await closeAll(); }
});

test('a run its limit ended says so and goes on one way: the same again with more, once', { skip, timeout: 240000 }, async () => {
  const chrome = await launchChrome();
  // As the runs read gives one (runner.mjs): the question asked of the first part, or a change to it.
  const ended = (mode, n = 0) => ({ run: `run-${n + 3}`, mode, phase: mode === 'ask' ? null : 'make', project: 'film', scene: 'p1', request: 'Does the opening hold?', status: 'incomplete', state: 'ended', stopped_by: 'cost', cost_usd: 5.04, limit_usd: 5, model: 'claude-sonnet-4-5', time: agoIso(0.2 - n * 0.1), ended: agoIso(0.05 - n * 0.01),
    again: { op: { op: 'run_again', run: `run-${n + 3}`, cost_max_usd: 10 }, to: '/api/owner/run', least_usd: 6, most_usd: 100, body: { mode, project: 'film', text: 'Does the opening hold?', thread: 'r3', cost_max_usd: 10 } } });
  try {
    for (const size of SIZES) for (const mode of ['ask', 'agent']) {
      const at = `${size.join(' by ')}, ${mode}`;
      const { f, d, p, shot, panel, close } = await film(chrome, 0, size, (x) => { x.runs.push(ended(mode)); });
      const STOPPED = 'cut0\'s own agent stopped at its limit of $5, 3 min ago';
      assert.ok((await p.ev("return [...document.querySelectorAll('.chapter-asked dd')].map((e) => e.textContent);")).includes(STOPPED), `${at}: said beside the part, the panel closed`);
      await p.key('/', 400);
      const s = await panel();
      assert.deepEqual([s.mine, s.by, s.answer, s.choices], ['Does the opening hold?', STOPPED, null, ['1 Ask again, at most $10 more']], at);
      if (mode === 'ask') await shot('cost-5-stopped');
      // Refused, it says why and the way on is still there.
      f.no = 'two runs work already: wait for one to end.';
      await p.key('1', 500);
      assert.deepEqual([(await panel()).answer, (await panel()).by], [f.no, 'Refused by cut0'], at);
      await p.key('Up', 300);
      f.no = null;
      const before = d.acts.length;
      await p.key('1', 60);
      await p.key('1', 500);
      assert.deepEqual(d.acts.slice(before), [{ ...f.runs[0].again.op }], `${at}: pressed twice, asked again once, as cut0 gave it`);
      assert.deepEqual([(await panel()).by, (await panel()).choices], ['Waiting for cut0\'s own agent', []], at);
      // The new one ended as well: it is the newest, and the one before it offers nothing more.
      f.runs.push({ ...ended(mode, 4), cost_usd: 10.2, limit_usd: 10, again: { ...ended(mode).again, op: { op: 'run_again', run: 'run-7', cost_max_usd: 20 } } });
      await p.key('Esc', 300);
      await p.tab.send('Page.reload');
      await p.ready();
      await p.key('/', 400);
      assert.deepEqual((await panel()).choices, ['1 Ask again, at most $20 more'], at);
      await p.key('Up', 300);
      assert.deepEqual([(await panel()).by, (await panel()).choices], [STOPPED, []], at);
      // The new one broke instead: the first is the way on again.
      f.runs[1] = { ...f.runs[1], mode: 'ask', status: 'failed', stopped_by: undefined, again: undefined, cost_usd: 0 };
      await p.key('Esc', 300);
      await p.tab.send('Page.reload');
      await p.ready();
      await p.key('/', 400);
      assert.deepEqual((await panel()).choices, [], at);
      await p.key('Up', 300);
      assert.deepEqual([(await panel()).by, (await panel()).choices], [STOPPED, ['1 Ask again, at most $10 more']], at);
      await close();
    }
  } finally { await chrome.close(); await closeAll(); }
});
