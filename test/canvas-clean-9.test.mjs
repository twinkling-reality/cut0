// The small panel while a run of cut0's own works (src/board/chapters-ask.js, app.js), in headless
// Chrome on a stand-in daemon with a made-up film. On the valley, a run asked of
// cut0's own agent is working: the line under his says who works and for how long, and in the
// answer's place ONE pale line says its newest step (GET /api/board/runs/<run>), replaced in place
// when a newer step comes; in the choices' place "1 STOP", drawn as a command. 1 sends run/stop once
// and only once; the exchange then reads "Stopped" with who and when, and the answer's place is
// empty. On the harbour a run building a version after GO shows the same line and STOP, and a
// refused stop is said in plain words in the panel's line. On the drive north an outside agent's
// ask waits: no STOP. No spinner, no dots, no bar; every text whole; two text sizes. Nothing here
// reaches a model or the network. Set CUT0_CLEAN_SHOTS to a folder for the shots.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { launchChrome, CHROME } from './cdp.mjs';
import { realFilm, PICS } from './canvas-clean-real.mjs';
import { serveReal, stillsFrom } from './canvas-clean-made.mjs';

const skip = process.env.CUT0_TEST_CHROME === '0' ? 'CUT0_TEST_CHROME=0' : !fs.existsSync(CHROME) && 'Google Chrome is not installed';
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
const SHOTS = process.env.CUT0_CLEAN_SHOTS ?? null;
const KEYS = { L: ['ArrowLeft', 'ArrowLeft', 37], R: ['ArrowRight', 'ArrowRight', 39], U: ['ArrowUp', 'ArrowUp', 38], X: ['Escape', 'Escape', 27], E: ['Enter', 'Enter', 13], '/': ['/', 'Slash', 191], 1: ['1', 'Digit1', 49] };
const SIZES = [[1180, 700], [1380, 800]];
const LANE = 'claude-code:5e1f0a2c.a7d39b11';

async function open(chrome, url, { width, height }) {
  const tab = await chrome.tab();
  const errors = [];
  const refused = [];
  await tab.send('Network.enable').catch(() => {});
  tab.on('Network.responseReceived', (p) => { if (p.response.status >= 400 && !/\/media\/fixture\/|\/favicon\.ico$/.test(p.response.url)) refused.push(`${p.response.status} ${new URL(p.response.url).pathname}`); });
  tab.on('Runtime.exceptionThrown', (p) => errors.push(p.exceptionDetails?.exception?.description ?? p.exceptionDetails?.text));
  await tab.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
  await tab.send('Page.addScriptToEvaluateOnNewDocument', { source: stillsFrom(PICS) });
  await tab.navigate(url);
  const ev = (js) => tab.evaluate(`(async () => { ${js} })()`);
  const wait = async (js, ms = 15000) => {
    for (let i = 0; i < ms / 100; i++) { const v = await ev(js).catch(() => null); if (v) return v; await pause(100); }
    throw new Error(`timed out waiting for: ${js}; the page: ${errors.join(' | ')}`);
  };
  const key = async (k, settle = 150) => {
    const [kk, code, vk] = KEYS[k];
    const text = kk.length === 1 ? { text: kk } : {};
    await tab.send('Input.dispatchKeyEvent', { type: 'keyDown', key: kk, code, windowsVirtualKeyCode: vk, ...text });
    await tab.send('Input.dispatchKeyEvent', { type: 'keyUp', key: kk, code, windowsVirtualKeyCode: vk });
    await pause(settle);
  };
  const shot = async (name) => {
    if (!SHOTS) return;
    fs.mkdirSync(SHOTS, { recursive: true });
    const { data } = await tab.send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(path.join(SHOTS, `${name}.png`), Buffer.from(data, 'base64'));
  };
  const choose = async (i) => {
    if (!(await ev("return !!document.querySelector('.card.part.open');"))) await key('E', 700);
    const now = Number(await ev("return document.querySelector('main').dataset.chosen ?? 0;"));
    for (let k = 0; k < Math.abs(i - now); k++) await key(i > now ? 'R' : 'L', 120);
    await wait(`return document.querySelector('main').dataset.chosen === '${i}' && document.querySelector('main').dataset.focus === 'film' && !document.getAnimations().length`);
    await pause(200);
  };
  return { tab, errors, refused, ev, wait, key, shot, choose, close: () => tab.send('Page.close').catch(() => {}) };
}

// The panel as he sees it: each piece's words, the answer's colour and whether it is cut to one
// line, the choices, the sizes used, any text cut, and anything that moves by itself.
const PROBE = `
  const panel = document.querySelector('.chapter-ask');
  const open = !!panel && getComputedStyle(panel).display !== 'none';
  const shown = (sel) => { const e = panel?.querySelector(sel); return e && getComputedStyle(e).display !== 'none' ? e.textContent : null; };
  const a = panel?.querySelector('.ask-answer');
  const cut = (e) => e.scrollWidth > e.clientWidth + 1;
  return {
    open, mine: shown('.ask-mine'), by: shown('.ask-by'), answer: shown('.ask-answer'),
    answerInk: a ? getComputedStyle(a).color : null, answerSize: a ? getComputedStyle(a).fontSize : null,
    oneLine: a && getComputedStyle(a).display !== 'none' ? Math.round(a.getBoundingClientRect().height) <= Math.ceil(parseFloat(getComputedStyle(a).lineHeight)) && getComputedStyle(a).whiteSpace === 'nowrap' && getComputedStyle(a).textOverflow === 'ellipsis' : null,
    choices: open && getComputedStyle(panel.querySelector('.ask-choices')).display !== 'none' ? [...panel.querySelectorAll('.ask-choices .frame-command')].map((b) => [...b.querySelectorAll('.frame-key')].map((k) => k.textContent).join(' ') + ' ' + b.querySelector('.frame-label').textContent) : [],
    stopLook: (() => { const b = panel?.querySelector('.ask-choices .frame-command'); const g = document.querySelector('.frame-commands .frame-command'); if (!b || !g) return null; const s = (e) => { const c = getComputedStyle(e); return [c.fontSize, c.color, c.textTransform, c.letterSpacing].join(' '); }; return { same: s(b.querySelector('.frame-label')) === s(g.querySelector('.frame-label')) && s(b.querySelector('.frame-key')) === s(g.querySelector('.frame-key')) }; })(),
    sizes: open ? [...new Set([...panel.querySelectorAll('*')].filter((e) => getComputedStyle(e).display !== 'none' && [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim())).map((e) => getComputedStyle(e).fontSize))].sort() : [],
    cutWords: open ? [...panel.querySelectorAll('.ask-head-name, .ask-mine, .ask-by, .frame-label')].filter((e) => getComputedStyle(e).display !== 'none' && cut(e)).map((e) => e.className + ': ' + e.textContent) : [],
    moving: open ? panel.getAnimations({ subtree: true }).filter((x) => x.playState === 'running' && x.effect?.getComputedTiming().iterations === Infinity).length : 0,
    ink: [getComputedStyle(document.body).getPropertyValue('--ink').trim(), getComputedStyle(document.body).getPropertyValue('--ink-3').trim()],
  };`;

test('the panel while cut0\'s own run works: who and how long, its newest step in one pale line, 1 STOP once, stopped, refused, and no STOP for another agent', { skip, timeout: 900000 }, async () => {
  const story = realFilm();
  const ago = (min) => new Date(Date.now() - min * 60000).toISOString();
  // Made up: a run asked about the valley, working 2 min; a run building the harbour's next version
  // after GO, working 7 min; an outside agent's ask waiting on the drive north.
  const runs = [
    { run: 'run-7', mode: 'ask', project: 'film', scene: 'p3', branch: null, request: 'Can the valley lose its second scene?', status: 'running', state: 'working', phase: 'answer', reply_line: null, model: 'claude-sonnet-4-5', served: 'Anthropic, model claude-sonnet-4-5', time: ago(2) },
    { run: 'run-8', mode: 'agent', project: 'film', scene: 'p5', branch: null, request: 'Cut the harbour to the engines', status: 'running', state: 'working', phase: 'build', reply_line: null, model: 'claude-opus-4-5', served: 'Anthropic, model claude-opus-4-5', time: ago(7) },
  ];
  const asks = [{ id: 'k1', event: 1001, time: ago(4), project: 'film', lane: null, role: null, scene: 'p4', branch: null, text: 'Is the drive north too long?', class: 'D', status: 'open', answered_by: null, answered_event: null, answered_time: null, answered_ref: null, answer_text: null }];
  // Each run's steps as the trace read gives them, in the daemon's own words; the test adds steps.
  const steps = {
    'run-7': [{ id: 11, kind: 'tool', line: 'Read the valley walk part' }],
    'run-8': [{ id: 21, kind: 'tool', line: 'Listed 9 harbour clips with speech' }, { id: 22, kind: 'tool', line: 'Matched 4 cuts to the beat at the end of the harbour part, then checked each join by ear' }],
  };
  const flight = { 'run-7': [], 'run-8': [] };
  const reads = { 'run-7': 0, 'run-8': 0 };
  const trace = (run) => (q) => {
    reads[run]++;
    const after = Number(q.get('after') ?? 0);
    const r = runs.find((x) => x.run === run);
    const out = steps[run].filter((s) => s.id > after);
    return { ...r, steps: out, running: flight[run], subagents: [], next: out.at(-1)?.id ?? after, more: false };
  };
  let refuseStop = false;
  const answers = {
    '/api/board/agents': { time: ago(1), agents: [{ role: 'film', name: 'Film', state: 'idle', doing: null, title: 'Pacing pass', lane: LANE, works: 1 }] },
    '/api/board/agents/film': { role: 'film', name: 'Film', works: [{ event: 1, time: ago(1), role: 'film', name: 'Film', lane: LANE, title: 'Pacing pass', project: 'film', class: 'D' }] },
    '/api/board/lanes': { lanes: [{ lane: LANE, calls: 3, last_call: ago(1), first_call: ago(9), model: 'claude-sonnet-4-5', work: null }] },
    '/api/board/explain': { project: 'film', film: { arc: [] } },
    '/api/board/asks': () => ({ project: 'film', asks }),
    '/api/board/runs': () => ({ runs }),
    '/api/board/runs/run-7': trace('run-7'),
    '/api/board/runs/run-8': trace('run-8'),
  };
  const d = await serveReal(story, { answers, refuse: (ops) => (refuseStop && ops.some((o) => o.op === 'run_stop') ? { status: 409, line: 'run-8 has ended already.' } : null) });
  const chrome = await launchChrome();
  try {
    for (const [w, h] of SIZES) {
      const size = `${w} by ${h}`;
      const sz = `${w}x${h}`;
      // Each size starts from the same made-up state.
      Object.assign(runs[0], { status: 'running', state: 'working', ended: undefined });
      Object.assign(runs[1], { status: 'running', state: 'working', ended: undefined });
      steps['run-7'] = [{ id: 11, kind: 'tool', line: 'Read the valley walk part' }];
      flight['run-7'] = [];
      refuseStop = false;
      d.acts.length = 0;
      const p = await open(chrome, `${d.url}#code=made-up`, { width: w, height: h });
      await p.wait("return document.querySelector('.frame-title') && document.querySelectorAll('.chapters .item img').length >= 1");
      await pause(600);
      const order = (await p.ev("return document.querySelector('main').dataset.parts;")).split(' ');
      const settle = () => p.wait("const e = document.querySelector('.chapter-ask'); return e && getComputedStyle(e).display !== 'none' && !e.getAnimations().length");
      const openAsk = async () => { await p.key('/', 300); await settle(); };
      const closeAsk = async () => { await p.key('X', 300); await p.wait("const e = document.querySelector('.chapter-ask'); return !e || getComputedStyle(e).display === 'none'"); };
      const calm = (s, name) => {
        assert.ok(s.sizes.every((x) => x === '11px' || x === '13px'), `${size}, ${name}: two text sizes (${s.sizes})`);
        assert.deepEqual(s.cutWords, [], `${size}, ${name}: no text cut`);
        assert.equal(s.moving, 0, `${size}, ${name}: nothing spins or pulses`);
      };
      const [INK] = (await p.ev(PROBE)).ink;
      const rgb = async (v) => p.ev(`const e = document.createElement('i'); e.style.color = '${v}'; document.body.append(e); const c = getComputedStyle(e).color; e.remove(); return c;`);
      const ink = await rgb(INK);
      // A step darker than on the page: the panel floats over the film (board.css --float).
      const ink3 = await rgb('#5c5d5d');

      // The valley: the run asked of cut0's own agent, working.
      await p.choose(order.indexOf('p3'));
      const before = reads['run-7'];
      await openAsk();
      await p.wait("return document.querySelector('.chapter-ask .ask-answer')?.textContent === 'Read the valley walk part'");
      let s = await p.ev(PROBE);
      assert.equal(s.mine, 'Can the valley lose its second scene?', `${size}: his line`);
      assert.equal(s.by, "cut0's own agent, Sonnet 4.5, working 2 min", `${size}: who works and for how long`);
      assert.ok(s.answerInk === ink3 && s.answerSize === '13px' && s.oneLine, `${size}: the newest step, one pale line in the text size, cut with an ellipsis`);
      assert.deepEqual(s.choices, ['1 Stop'], `${size}: one choice, 1 STOP`);
      assert.ok(s.stopLook?.same, `${size}: STOP drawn as GO and NO are, a command`);
      calm(s, 'working');
      assert.ok(reads['run-7'] > before, `${size}: the run is read while the panel is open on it`);
      await p.shot(`${sz}-1-working`);
      // A newer step replaces it in place; a call in flight is said before the last step.
      steps['run-7'].push({ id: 12, kind: 'tool', line: 'Listed the valley clips with rain on them' });
      await p.wait("return document.querySelector('.chapter-ask .ask-answer')?.textContent === 'Listed the valley clips with rain on them'", 8000);
      flight['run-7'] = [{ use_id: 'u1', tool: 'Read', line: 'Measuring loudness across the second scene of the valley walk, join by join, against the rain bed under it' }];
      await p.wait("return /^Measuring loudness/.test(document.querySelector('.chapter-ask .ask-answer')?.textContent ?? '')", 8000);
      s = await p.ev(PROBE);
      assert.ok(s.oneLine && s.answerInk === ink3, `${size}: a long step stays one pale line`);
      assert.equal(await p.ev("return document.querySelectorAll('.chapter-ask .ask-answer').length;"), 1, `${size}: one line, never a list`);
      calm(s, 'a newer step');
      await p.shot(`${sz}-2-newer-step`);
      // Reading stops when the panel closes.
      await closeAsk();
      const closed = reads['run-7'];
      await pause(3500);
      assert.equal(reads['run-7'], closed, `${size}: nothing read while the panel is closed`);
      // 1 stops it, once: a second 1 sends nothing more.
      await openAsk();
      await p.wait("return !!document.querySelector('.chapter-ask .ask-choices .frame-command')");
      runs[0].status = 'stopped'; runs[0].state = 'stopped'; runs[0].ended = new Date().toISOString();
      // 1, and at once a click on STOP while the stop is on its way: one stop is sent.
      await p.key('1', 0);
      await p.ev("document.querySelector('.chapter-ask .ask-choices .frame-command')?.click(); return true;");
      await p.wait("return /^Stopped, cut0's own agent, /.test(document.querySelector('.chapter-ask .ask-by')?.textContent ?? '')");
      await pause(400);
      assert.deepEqual(d.acts.filter((a) => a.stop), [{ stop: { run: 'run-7' } }], `${size}: run/stop sent once and only once, for that run`);
      s = await p.ev(PROBE);
      assert.ok(/^Stopped, cut0's own agent, (now|\d+ (s|min) ago)$/.test(s.by), `${size}: Stopped, with who and when (${s.by})`);
      assert.deepEqual([s.answer, s.choices], [null, []], `${size}: the answer's place empty, no STOP`);
      assert.equal(await p.ev("return document.querySelector('.chapter-ask-field').value;"), '', `${size}: the 1 was not typed`);
      calm(s, 'stopped');
      await p.shot(`${sz}-3-stopped`);
      await closeAsk();

      // The harbour: a run building a version after GO, the same line and STOP; its stop refused.
      await p.choose(order.indexOf('p5'));
      await openAsk();
      await p.wait("return /^Matched 4 cuts/.test(document.querySelector('.chapter-ask .ask-answer')?.textContent ?? '')");
      s = await p.ev(PROBE);
      assert.deepEqual([s.mine, s.by, s.choices], ['Cut the harbour to the engines', "cut0's own agent, Opus 4.5, working 7 min", ['1 Stop']], `${size}: a build after GO: who, how long, and STOP`);
      assert.ok(s.oneLine && s.answerInk === ink3, `${size}: its newest step, one pale line`);
      calm(s, 'building');
      await p.shot(`${sz}-4-building`);
      refuseStop = true;
      await p.ev("document.querySelector('.chapter-ask .ask-choices .frame-command').click(); return true;");
      await p.wait("return document.querySelector('.chapter-ask .ask-by')?.textContent === 'This run has ended already.'");
      s = await p.ev(PROBE);
      assert.deepEqual(d.acts.filter((a) => a.stop).map((a) => a.stop.run), ['run-7', 'run-8'], `${size}: the refused stop was sent once`);
      calm(s, 'refused');
      await p.shot(`${sz}-5-stop-refused`);
      await closeAsk();

      // The drive north: an outside agent's ask waits; cut0 cannot stop it.
      await p.choose(order.indexOf('p4'));
      await openAsk();
      s = await p.ev(PROBE);
      assert.equal(s.mine, 'Is the drive north too long?');
      assert.ok(s.by === 'No chat is connected' && s.choices.length === 0 && s.answer === null, `${size}: an outside agent's ask waits, with no STOP (${s.by})`);
      calm(s, 'outside');
      await p.shot(`${sz}-6-outside-waits`);
      await closeAsk();

      assert.ok(ink !== ink3, 'the two inks differ');
      assert.deepEqual(p.refused, ['409 /api/owner/run/stop'], `${size}: nothing refused but the made-up stop`);
      assert.deepEqual(p.errors, [], `${size}: no page errors`);
      await p.close();
    }
  } finally {
    await chrome.close?.();
    await d.close();
  }
});
