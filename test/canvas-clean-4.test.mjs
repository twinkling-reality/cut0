// The small panel (src/board/chapters-ask.js) in headless Chrome on a stand-in
// daemon with a made-up film, a made-up agent working on the harbour, made-up asks
// (none, one waiting, one answered with a 300 character answer, three for one part, one the daemon
// refuses) and a made-up run of cut0's own agent. With a part open "/" opens the panel in the place of what is
// known of it, hanging from the same top edge, over no card of that row and over no command: the heading,
// his line right aligned, who answered with the model and when, the answer in ink, and the field LOWEST,
// its placeholder saying who gets it and the model that will answer at its right end (giving way to a
// long line). One exchange at a time, Up and Down step, "3 of 3" in the heading. Tab gives the ask
// to cut0's own agent: Return then starts one run (POST /api/owner/run, mode ask). Escape sends it
// back with nothing sent; Return on nothing sends nothing; Return with words sends exactly one
// ask_agent naming the chosen part (or the version chosen) and shows it waiting at once; the
// daemon's refusal shows in its own words. Nothing the page asks for is refused. Nothing here reaches
// a model or the network. Set CUT0_CLEAN_SHOTS to a folder for the shots.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { launchChrome, CHROME } from './cdp.mjs';
import { realFilm, PICS, NAMES, prose } from './canvas-clean-real.mjs';
import { serveReal, stillsFrom } from './canvas-clean-made.mjs';

const skip = process.env.CUT0_TEST_CHROME === '0' ? 'CUT0_TEST_CHROME=0' : !fs.existsSync(CHROME) && 'Google Chrome is not installed';
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
const SHOTS = process.env.CUT0_CLEAN_SHOTS ?? null;
const KEYS = { T: ['Tab', 'Tab', 9], A: ['a', 'KeyA', 65], L: ['ArrowLeft', 'ArrowLeft', 37], R: ['ArrowRight', 'ArrowRight', 39], U: ['ArrowUp', 'ArrowUp', 38], D: ['ArrowDown', 'ArrowDown', 40], S: [' ', 'Space', 32], E: ['Enter', 'Enter', 13], X: ['Escape', 'Escape', 27], '/': ['/', 'Slash', 191] };
const SIZES = [[1180, 700], [1380, 800], [1440, 900]];
const LANE = 'claude-code:5e1f0a2c.a7d39b11';
const TASK = 'Pacing pass on the harbour';

// The made-up asks, newest first as the daemon lists them, and the agents that answer them.
function madeAsks(now = Date.now()) {
  const ago = (min) => new Date(now - min * 60000).toISOString();
  let n = 20;
  const ask = (scene, text, min, answer = null) => ({
    id: `k${n--}`, event: 1000 + n, time: ago(min + 5), project: 'film', lane: null, role: null, scene, branch: null, text, class: 'D',
    status: answer ? 'answered' : 'open', answered_by: answer ? LANE : null, answered_event: answer ? 2000 + n : null, answered_time: answer ? ago(min) : null, answered_ref: null, answer_text: answer,
  });
  return [
    { ...ask('p5', 'Which harbour version keeps the engines?', 3, 'Harbour noise keeps them; it starts on the engines and cuts on the first rope.'), model: 'claude-sonnet-4-5' },
    ask('p3', 'Can the valley walk lose the second scene without the rain going?', 12),
    ask('p4', 'Is the drive north too long for the middle of the film as it stands now?', 40, prose(300, 'Yes, by about twenty seconds.')),
    ask('p5', 'Is the harbour too dark?', 90, 'No.'),
    ask('p5', 'Should the harbour come before the ferry?', 200, 'It plays better after.'),
    ask('p7', 'Tell me everything about market days.', 300, prose(3000, 'Market days carry the middle of the film.')),
  ];
}
function agentsAnswers(now = Date.now()) {
  const time = new Date(now - 60000).toISOString();
  return {
    '/api/board/agents': { time, agents: [{ role: 'film', name: 'Film', state: 'idle', doing: null, title: TASK, lane: LANE, works: 1 }] },
    '/api/board/agents/film': { role: 'film', name: 'Film', works: [{ event: 1, time, role: 'film', name: 'Film', lane: LANE, title: TASK, project: 'film', class: 'D' }] },
    '/api/board/lanes': { lanes: [{ lane: LANE, calls: 3, last_call: time, first_call: time, model: 'claude-sonnet-4-5', scopes: ['read'], tokens: { live: 1, revoked: 0, minted: time }, work: { project: 'film', scene: 'p5', scene_name: NAMES[4] } }] },
    '/api/board/activity': () => ({ items: [], more: false, before: null }),
    '/api/board/explain': { project: 'film', film: { arc: [] } },
  };
}

// Two agents working now, each declaring its own model, neither on a part of the six-part film.
function twoAgents(now = Date.now()) {
  const time = new Date(now - 60000).toISOString();
  const LANE2 = 'claude-code:5e1f0a2c.b0c1d2e3';
  return {
    '/api/board/agents': { time, agents: [{ role: 'film', name: 'Film', state: 'idle', doing: null, title: TASK, lane: LANE, works: 1 }, { role: 'sound', name: 'Sound', state: 'idle', doing: null, title: 'Sound pass', lane: LANE2, works: 1 }] },
    '/api/board/agents/film': { role: 'film', name: 'Film', works: [{ event: 1, time, role: 'film', name: 'Film', lane: LANE, title: TASK, project: 'film', class: 'D' }] },
    '/api/board/agents/sound': { role: 'sound', name: 'Sound', works: [{ event: 2, time, role: 'sound', name: 'Sound', lane: LANE2, title: 'Sound pass', project: 'film', class: 'D' }] },
    '/api/board/lanes': { lanes: [{ lane: LANE, calls: 3, last_call: time, first_call: time, model: 'claude-sonnet-4-5', scopes: ['read'], tokens: { live: 1, revoked: 0, minted: time }, work: null }, { lane: LANE2, calls: 2, last_call: time, first_call: time, model: 'kimi-k3', scopes: ['read'], tokens: { live: 1, revoked: 0, minted: time }, work: null }] },
    '/api/board/activity': () => ({ items: [], more: false, before: null }),
    '/api/board/explain': { project: 'film', film: { arc: [] } },
  };
}
const noAgents = { '/api/board/agents': { time: new Date().toISOString(), agents: [] }, '/api/board/lanes': { lanes: [] }, '/api/board/explain': { project: 'film', film: { arc: [] } }, '/api/board/asks': { project: 'film', asks: [] } };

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
    const text = kk === ' ' || kk === '/' ? { text: kk } : {};
    await tab.send('Input.dispatchKeyEvent', { type: 'keyDown', key: kk, code, windowsVirtualKeyCode: vk, ...text });
    await tab.send('Input.dispatchKeyEvent', { type: 'keyUp', key: kk, code, windowsVirtualKeyCode: vk });
    await pause(settle);
  };
  const type = async (text) => { await tab.send('Input.insertText', { text }); await pause(100); };
  const shot = async (name) => {
    if (!SHOTS) return;
    fs.mkdirSync(SHOTS, { recursive: true });
    const { data } = await tab.send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(path.join(SHOTS, `${name}.png`), Buffer.from(data, 'base64'));
  };
  const choose = async (i) => {
    if (await ev("return document.querySelector('main').dataset.focus === 'versions';")) await key('U', 150);
    if (!(await ev("return !!document.querySelector('.card.part.open');"))) await key('E', 700);
    const now = Number(await ev("return document.querySelector('main').dataset.chosen ?? 0;"));
    for (let k = 0; k < Math.abs(i - now); k++) await key(i > now ? 'R' : 'L', 120);
    await wait(`return document.querySelector('main').dataset.chosen === '${i}' && document.querySelector('main').dataset.focus === 'film' && !document.getAnimations().length`);
    await pause(200);
  };
  return { tab, errors, refused, ev, wait, key, type, shot, choose };
}

const rectJs = "const rect = (e) => { if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height, r: r.right, b: r.bottom }; };";
const overlap = (a, b) => a.x < b.x + b.w - 0.5 && b.x < a.x + a.w - 0.5 && a.y < b.y + b.h - 0.5 && b.y < a.y + a.h - 0.5;
const near = (a, b, d = 1) => Math.abs(a - b) <= d;
const PROBE = `${rectJs}
  const panel = document.querySelector('.chapter-ask');
  const open = !!panel && getComputedStyle(panel).display !== 'none';
  const field = panel?.querySelector('.chapter-ask-field');
  const main = document.querySelector('main');
  const shown = (sel) => { const e = panel?.querySelector(sel); return e && getComputedStyle(e).display !== 'none' ? e.textContent : null; };
  const kids = open ? [...panel.children].filter((e) => getComputedStyle(e).display !== 'none') : [];
  const model = panel?.querySelector('.ask-model');
  return {
    W: innerWidth, H: innerHeight, ink: getComputedStyle(document.body).color, open, panel: open ? rect(panel) : null, value: field?.value ?? null,
    focused: !!field && document.activeElement === field, cmd: rect(document.querySelector('.frame-commands')), line: rect(document.querySelector('.frame-line')),
    commands: [...document.querySelectorAll('.frame-commands .frame-command')].map((e) => e.dataset.command),
    labels: Object.fromEntries([...document.querySelectorAll('.frame-commands .frame-command')].map((e) => [e.dataset.command, e.querySelector('.frame-label')?.textContent ?? null])),
    namesB: document.querySelector('.card.part.open')?.getBoundingClientRect().bottom ?? 0,
    gaps: open ? (() => { const g = (sel) => { const e = panel.querySelector(sel); return getComputedStyle(e).display === 'none' ? null : e.getBoundingClientRect(); }; const m = g('.ask-mine'); const b = g('.ask-by'); const a = g('.ask-answer'); return { mineBy: m && b ? b.top - m.bottom : null, byAnswer: b && a ? a.top - b.bottom : null }; })() : null,
    answerBox: open ? (() => { const a = panel.querySelector('.ask-answer'); return { h: a.clientHeight, scrolls: a.scrollHeight > a.clientHeight + 1, line: parseFloat(getComputedStyle(a).lineHeight) }; })() : null,
    chosen: main.dataset.chosen, focus: main.dataset.focus, column: rect(document.querySelector('.film-known')),
    agents: !!document.querySelector('body > .place'),
    head: shown('.ask-head-name'), place: shown('.ask-head-place'), mine: shown('.ask-mine'), by: shown('.ask-by'), answer: shown('.ask-answer'),
    mineAlign: open ? getComputedStyle(panel.querySelector('.ask-mine')).textAlign : null,
    answerColor: open ? getComputedStyle(panel.querySelector('.ask-answer')).color : null,
    lowest: open ? !!kids.at(-1)?.classList.contains('ask-field-box') : null,
    pieces: kids.map((e) => e.className).join(' '),
    sizes: open ? [...new Set([...panel.querySelectorAll('*')].filter((e) => [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim()) || e === field).map((e) => getComputedStyle(e).fontSize))].sort() : [],
    placeholder: field?.placeholder ?? null, model: model?.textContent || null, modelShown: !!model?.textContent && getComputedStyle(model).visibility !== 'hidden',
    modelMeets: open && !!model?.textContent && getComputedStyle(model).visibility !== 'hidden' ? (() => { const c = document.createElement('canvas').getContext('2d'); c.font = getComputedStyle(field).font; const fr = field.getBoundingClientRect(); return fr.left + 12 + c.measureText(field.value).width > model.getBoundingClientRect().left; })() : false,
    fieldStyle: open ? (() => { const st = getComputedStyle(field); return { bg: st.backgroundColor, radius: st.borderTopLeftRadius, size: st.fontSize, border: st.borderTopWidth, h: field.getBoundingClientRect().height }; })() : null,
    video: !!document.querySelector('.chapters video'),
    knownShown: getComputedStyle(document.querySelector('.film-known') ?? document.body).visibility !== 'hidden',
    met: open ? (() => {
      const p = panel.getBoundingClientRect();
      const meets = (e) => { const r = e.getBoundingClientRect(); return r.width > 0 && getComputedStyle(e).visibility !== 'hidden' && r.left < p.right - 0.5 && p.left < r.right - 0.5 && r.top < p.bottom - 0.5 && p.top < r.bottom - 0.5; };
      const things = [...document.querySelectorAll('.card:not(.folded), .frame-commands, .frame-line')];
      return things.filter(meets).map((e) => e.className + ' ' + e.textContent.slice(0, 30));
    })() : [],
  };`;

test('the small panel: the field lowest, one exchange at a time, who gets it, Return sends one ask or one run', { skip, timeout: 900000 }, async () => {
  const story = realFilm();
  // The harbour's versions as the daemon keeps them, branches named "b" and a number.
  const p5 = story.film.children.find((c) => c.id === 'p5');
  p5.choices[0].options.forEach((o, k) => { o.branch = `b50${k + 1}`; });
  const asks = madeAsks();
  // One run of cut0's own agent, answered, on the valley, through Fireworks.
  const runs = [{ run: 'run-3', mode: 'ask', project: 'film', scene: 'p3', branch: null, request: 'Does the valley need its second scene?', status: 'done', state: 'done', reply_line: 'No: the rain carries over without it.', model: 'accounts/fireworks/models/kimi-k3', served: 'Fireworks, Kimi K3', time: new Date(Date.now() - 3 * 60000).toISOString(), ended: new Date(Date.now() - 2 * 60000).toISOString() }];
  const answers = { ...agentsAnswers(), '/api/board/asks': (q) => ({ project: q.get('project'), asks: asks.filter((a) => !q.get('scene') || a.scene === q.get('scene')) }), '/api/board/runs': { runs } };
  const d = await serveReal(story, { answers, settings: { 'run.route': 'fireworks' }, refuse: (ops) => (ops.some((o) => o.op === 'ask_agent' && /refuse/.test(o.text)) ? { status: 422, line: 'text: asks about a part that plays nothing are refused here (made up).' } : null) });
  const d7 = await serveReal(realFilm({ six: true }), { answers: { ...twoAgents(), '/api/board/asks': { project: 'film', asks: [] } } });
  const d0 = await serveReal(realFilm({ six: true }), { answers: noAgents });
  const chrome = await launchChrome();
  try {
    for (const [w, h] of SIZES) {
      const size = `${w} by ${h}`;
      const sz = `${w}x${h}`;
      const shots = w === 1380 || w === 1180;
      const p = await open(chrome, `${d.url}#code=made-up`, { width: w, height: h });
      await p.wait("return document.querySelector('.frame-title') && document.querySelectorAll('.chapters .item img').length >= 1 && Number(document.querySelector('main').dataset.agents) > 0");
      await pause(600);
      const order = (await p.ev("return document.querySelector('main').dataset.parts;")).split(' ');
      const at = (id) => order.indexOf(id);
      const nodeOf = (id) => story.film.children.find((c) => c.id === id);
      const settle = () => p.wait("const e = document.querySelector('.chapter-ask'); return e && getComputedStyle(e).display !== 'none' && !e.getAnimations().length");
      const openAsk = async () => { await p.key('/', 300); await settle(); return p.ev(PROBE); };
      const closeAsk = async () => { await p.key('X', 300); await p.wait("const e = document.querySelector('.chapter-ask'); return !e || getComputedStyle(e).display === 'none'"); };
      // In the place of what is known of the version in hand: its left and top edge, whatever it holds, over the
      // commands and no card of the opened row; the field the lowest piece; two text sizes; the right end never empty.
      const placed = (s, name) => {
        assert.ok(s.open && s.panel, `${size}, ${name}: the panel is open`);
        assert.ok(near(s.panel.x, s.column.x, 0.5) && near(s.panel.y, s.column.y, 0.5) && s.panel.y >= s.namesB && s.panel.w <= 480 && s.panel.r <= s.line.r + 0.5 && s.panel.b <= s.cmd.y - 16 + 0.5, `${size}, ${name}: in the place of what is known (${JSON.stringify(s.panel)}, ${JSON.stringify(s.column)})`);
        assert.ok(s.lowest, `${size}, ${name}: the field is the lowest piece (${s.pieces})`);
        assert.ok(s.sizes.every((x) => x === '11px' || x === '13px'), `${size}, ${name}: two text sizes (${s.sizes})`);
        assert.deepEqual(s.met, [], `${size}, ${name}: it meets no picture, label, words or command`);
        assert.ok(!s.knownShown, `${size}, ${name}: what is known gives way to it`);
        assert.ok(!s.modelMeets, `${size}, ${name}: the typed line never reaches the model`);
        assert.ok(s.model, `${size}, ${name}: the field's right end is never empty`);
        if (s.gaps.mineBy !== null) assert.ok(near(s.gaps.mineBy, 12, 0.5), `${size}, ${name}: 12 between his line and who answered (${s.gaps.mineBy})`);
        if (s.gaps.byAnswer !== null) assert.ok(near(s.gaps.byAnswer, 4, 0.5), `${size}, ${name}: 4 between who answered and the answer (${s.gaps.byAnswer})`);
        if (s.answerBox.scrolls) assert.ok(near((s.answerBox.h / s.answerBox.line) % 1, 0.5, 0.01), `${size}, ${name}: a scrolling answer's box ends on a half line (${s.answerBox.h})`);
      };
      // At rest: no panel; ASK among the commands; ASKED beside the reading as facts rows.
      for (const id of order) {
        await p.choose(at(id));
        const s = await p.ev(PROBE);
        assert.ok(!s.open, `${size}, ${id}: no panel at rest`);
        assert.ok(s.commands.length <= 2, `${size}, ${id}: two commands at most (${s.commands})`);
      }
      // Part 1: nothing asked; no agent works on it.
      await p.choose(0);
      let s = await openAsk();
      placed(s, 'part 1');
      assert.equal(s.head, nodeOf(order[0]).name, `${size}: the heading, what it is about`);
      assert.deepEqual([s.place, s.mine, s.by, s.answer], [null, null, null, null], `${size}: nothing asked yet, nothing above the field but the heading`);
      assert.deepEqual([s.placeholder, s.model], [`Ask \u201c${TASK}\u201d`, 'Sonnet 4.5'], `${size}: no agent on this part: the only one of the film, and the model it declares`);
      assert.ok(s.focused && s.value === '', `${size}: "/" gives the field the keys ("/" not typed)`);
      assert.deepEqual(s.commands, ['send', 'cancel'], `${size}: SEND and CLOSE`);
      assert.ok(s.fieldStyle.size === '13px' && s.fieldStyle.border === '0px' && near(s.fieldStyle.h, 32, 0.5) && ['10px', '16px'].includes(s.fieldStyle.radius) && s.fieldStyle.bg === 'rgb(226, 226, 226)', `${size}: the Library's search field, in its typing fill (${JSON.stringify(s.fieldStyle)})`);
      if (shots) await p.shot(`${sz}-1-empty`);
      // Escape sends it back with nothing sent; Return on nothing sends nothing.
      const acts0 = d.acts.length;
      await p.type('Not this one');
      await closeAsk();
      s = await p.ev(PROBE);
      assert.ok(!s.open && !s.focused && d.acts.length === acts0 && !s.commands.includes('send'), `${size}: Escape closes it, nothing sent`);
      s = await openAsk();
      assert.equal(s.value, '', `${size}: it opens empty again`);
      await p.key('E', 300);
      assert.equal(d.acts.length, acts0, `${size}: Return on an empty field sends nothing`);
      await closeAsk();
      // The harbour: an agent works on it; three exchanges, the newest shown, Up and Down step.
      await p.choose(at('p5'));
      s = await openAsk();
      placed(s, 'part 5, newest');
      assert.equal(s.placeholder, `Ask \u201c${TASK}\u201d`, `${size}: who gets it, by task name`);
      assert.ok(s.model === 'Sonnet 4.5' && s.modelShown, `${size}: the model that will answer at the field's right end (${JSON.stringify([s.model, s.modelShown, s.placeholder, s.panel])})`);
      assert.deepEqual([s.place, s.mine], ['3 of 3', 'Which harbour version keeps the engines?'], `${size}: the newest of three`);
      assert.equal(s.mineAlign, 'right', `${size}: his line right aligned`);
      assert.match(s.by, new RegExp(`^${TASK}, Sonnet 4\\.5, (\\d+ min ago|\\d+ h ago)$`), `${size}: who answered, the model, when`);
      assert.equal(s.answer, 'Harbour noise keeps them; it starts on the engines and cuts on the first rope.');
      assert.equal(s.answerColor, s.ink, `${size}: the answer in ink`);
      if (shots) await p.shot(`${sz}-2-three-newest`);
      await p.key('U', 200); await p.key('U', 200); await p.key('U', 200);
      s = await p.ev(PROBE);
      placed(s, 'part 5, oldest');
      assert.deepEqual([s.place, s.mine, s.answer], ['1 of 3', 'Should the harbour come before the ferry?', 'It plays better after.'], `${size}: Up to the oldest, and no further`);
      assert.match(s.by, new RegExp(`^${TASK}, (\\d+ min ago|\\d+ h ago)$`), `${size}: no model named when the read names none`);
      if (shots) await p.shot(`${sz}-3-three-oldest`);
      await p.key('D', 200);
      s = await p.ev(PROBE);
      assert.deepEqual([s.place, s.mine], ['2 of 3', 'Is the harbour too dark?'], `${size}: Down to a newer one`);
      // A long line in the field: the model gives way.
      await p.type(prose(120, 'A long question about the harbour.'));
      s = await p.ev(PROBE);
      assert.ok(!s.modelShown && !s.modelMeets, `${size}: the model gives way to a long line`);
      // One panel at a time: A is typed in the field; the agents' card closes the panel.
      await p.type('a');
      assert.ok(!(await p.ev(PROBE)).agents, `${size}: A in the field opens no view`);
      await closeAsk();
      await p.key('A', 400);
      await p.wait("return !!document.querySelector('body > .place')");
      await p.key('X', 600);
      await p.wait("return !document.querySelector('body > .place')");
      s = await openAsk();
      assert.ok(s.open && !s.agents, `${size}: back on the film, the panel opens`);
      // Tab: cut0's own agent, its route and model at the field's right end; Return starts one run.
      await p.key('T', 200);
      s = await p.ev(PROBE);
      assert.deepEqual([s.placeholder, s.model], ["Ask cut0's own agent", 'Fireworks, Kimi K3'], `${size}: Tab gives it to cut0's own agent, its route and model from its last run`);
      if (shots) await p.shot(`${sz}-4-own-agent`);
      const acts1 = d.acts.length;
      await p.type('Is the harbour too long?');
      await p.key('E', 300);
      for (let i = 0; i < 50 && d.acts.length === acts1; i++) await pause(100);
      assert.deepEqual(d.acts.slice(acts1), [{ run: { mode: 'ask', project: 'film', text: 'Is the harbour too long?', scene: 'p5' } }], `${size}: one run of cut0's own agent, mode ask, on the part`);
      s = await p.ev(PROBE);
      assert.deepEqual([s.mine, s.by, s.answer], ['Is the harbour too long?', "Waiting for cut0's own agent", null], `${size}: waiting for it at once`);
      placed(s, 'own agent waiting');
      await p.key('T', 200);
      assert.equal((await p.ev(PROBE)).placeholder, `Ask \u201c${TASK}\u201d`, `${size}: Tab back`);
      await closeAsk();
      // The valley: cut0's own agent's answer names its route and model.
      await p.choose(at('p3'));
      s = await openAsk();
      placed(s, 'part 3');
      assert.deepEqual([s.mine, s.answer], ['Does the valley need its second scene?', 'No: the rain carries over without it.'], `${size}: the run's answer, newest`);
      assert.match(s.by, /^cut0's own agent, Fireworks, Kimi K3, (\d+ min ago|just now)$/, `${size}: who, the route and model, when`);
      if (shots) await p.shot(`${sz}-5-own-answer`);
      await closeAsk();
      // Part 4's long answer: whole, wrapping; the top never above the words.
      await p.choose(at('p4'));
      s = await openAsk();
      placed(s, 'part 4');
      assert.equal(s.answer, asks[2].answer_text, `${size}: the long answer whole`);
      if (shots) await p.shot(`${sz}-6-long-answer`);
      await closeAsk();
      // Arrows and Space typed in the field move nothing and play nothing; Return sends one ask and
      // shows it waiting at once, the panel open and the field empty.
      await p.choose(at('p2'));
      s = await openAsk();
      await p.type('Where');
      await p.key('L'); await p.key('R'); await p.key('S');
      await p.type('is the ferry?');
      s = await p.ev(PROBE);
      assert.ok(s.chosen === String(at('p2')) && !s.video && s.focus === 'film', `${size}: arrows and Space in the field move and play nothing`);
      assert.equal(s.value, 'Where is the ferry?', `${size}: Space types a space`);
      const acts2 = d.acts.length;
      await p.key('E', 300);
      for (let i = 0; i < 50 && d.acts.length === acts2; i++) await pause(100);
      assert.deepEqual(d.acts.slice(acts2), [{ op: 'ask_agent', project: 'film', text: 'Where is the ferry?', lane: LANE, scene: 'p2' }], `${size}: exactly one ask, to the one it names, about the chosen part`);
      s = await p.ev(PROBE);
      assert.ok(s.open && s.focused && s.value === '', `${size}: the panel stays, the field empty`);
      assert.deepEqual([s.mine, s.by, s.answer], ['Where is the ferry?', 'Waiting for the next chat that asks cut0', null], `${size}: waiting at once, for whoever asks next: no agent is on this part`);
      placed(s, 'waiting');
      if (shots) await p.shot(`${sz}-7-waiting`);
      await closeAsk();
      // The daemon's refusal in its own words, who refused on the line above it.
      await p.choose(at('p6'));
      await openAsk();
      await p.type('Please refuse this one');
      await p.key('E', 300);
      await p.wait("return document.querySelector('.chapter-ask .ask-answer.refused')");
      s = await p.ev(PROBE);
      assert.deepEqual([s.mine, s.by, s.answer], ['Please refuse this one', 'Refused by cut0', 'text: asks about a part that plays nothing are refused here (made up).'], `${size}: the refusal in the daemon's words`);
      placed(s, 'refused');
      if (shots) await p.shot(`${sz}-9-refused`);
      await closeAsk();
      // In a part's versions: about the version chosen, with its branch.
      await p.choose(at('p5'));
      await p.key('D', 300);
      await p.wait("return document.querySelector('main').dataset.focus === 'versions' && !document.getAnimations().length");
      await p.key('R', 200);
      const inHand = await p.ev("return [...document.querySelectorAll('.chapter-mark')].find((m) => m.style.display !== 'none').dataset.key;");
      const v = p5.choices[0].options.find((o) => `vrow:${o.id}` === inHand);
      s = await openAsk();
      placed(s, 'a version of part 5');
      assert.equal(s.head, v.label, `${size}: about the version in hand`);
      const acts3 = d.acts.length;
      await p.type('Why is this one darker?');
      await p.key('E', 300);
      for (let i = 0; i < 50 && d.acts.length === acts3; i++) await pause(100);
      assert.deepEqual(d.acts.slice(acts3), [{ op: 'ask_agent', project: 'film', text: 'Why is this one darker?', branch: v.branch }], `${size}: one ask, naming the version`);
      await closeAsk();
      // The last part, near the right edge; a part that only holds a question.
      await p.choose(order.length - 1);
      placed(await openAsk(), 'the last part');
      await closeAsk();
      await p.choose(at('p7'));
      s = await openAsk();
      placed(s, 'a question, the longest answer');
      assert.ok(s.answerBox.scrolls && s.panel.b >= s.cmd.y - 16 - s.answerBox.line - 0.5, `${size}: longer than the largest panel: as tall as it may be, the rest scrolls (${s.panel.b}, ${s.cmd.y})`);
      if (shots) await p.shot(`${sz}-6-long-answer-largest`);
      await closeAsk();
      assert.deepEqual(p.errors, [], `${size}: no page errors`);
      assert.ok(p.refused.every((r) => r === '422 /api/owner/begin'), `${size}: only the made-up refusal (${p.refused})`);
      // The stand-in keeps what was sent; the next size starts from the made-up asks again.
      d.acts.length = 0;
      await p.tab.send('Page.close').catch(() => {});
      // Seven versions in the row: the panel in the same place, meeting none of them.
      const q = await open(chrome, `${d7.url}#code=made-up`, { width: w, height: h });
      await q.wait("return document.querySelectorAll('.chapters .item img').length >= 1");
      await pause(400);
      const i7 = Number(await q.ev("return document.querySelector('main').dataset.parts.split(' ').indexOf('p6');"));
      await q.choose(i7);
      await q.key('D', 300);
      await q.wait("return document.querySelector('main').dataset.focus === 'versions' && !document.getAnimations().length");
      await q.key('/', 300);
      await q.wait("const e = document.querySelector('.chapter-ask'); return e && getComputedStyle(e).display !== 'none' && !e.getAnimations().length");
      s = await q.ev(PROBE);
      placed(s, 'seven versions');
      assert.deepEqual([s.placeholder, s.model], ['Leave it for the next chat that asks cut0', '2 chats'], `${size}: two agents, neither on this part: whichever asks first`);
      assert.equal(await q.ev("return document.querySelector('.card.older').textContent;"), '2 older', `${size}: four of them and how many more`);
      assert.deepEqual(q.errors, [], `${size}: no page errors, seven versions`);
      await q.tab.send('Page.close').catch(() => {});
      // No chat connected: cut0's own agent alone, and Return sends.
      const z = await open(chrome, `${d0.url}#code=made-up`, { width: w, height: h });
      await z.wait("return document.querySelectorAll('.chapters .item img').length >= 1");
      await pause(400);
      await z.choose(0);
      await z.key('/', 300);
      await z.wait("const e = document.querySelector('.chapter-ask'); return e && getComputedStyle(e).display !== 'none' && !e.getAnimations().length");
      s = await z.ev(PROBE);
      assert.deepEqual([s.placeholder, s.model], ["Ask cut0's own agent", 'Claude'], `${size}: none connected: cut0's own, and whose model it is`);
      if (shots) await z.shot(`${sz}-1-none-connected`);
      const before = d0.acts.length;
      await z.type('Anyone there?');
      await z.key('E', 300);
      for (let i = 0; i < 50 && d0.acts.length === before; i++) await pause(100);
      assert.equal(d0.acts.length, before + 1, `${size}: Return still sends`);
      s = await z.ev(PROBE);
      assert.deepEqual([s.mine, s.by], ['Anyone there?', "Waiting for cut0's own agent"], `${size}: it waits for who it said it goes to`);
      assert.equal(d0.acts.at(-1).run?.mode, 'ask', `${size}: a run of cut0's own`);
      assert.ok(!s.commands.includes('to'), `${size}: nobody else is there to switch to`);
      d0.acts.length = 0;
      await z.tab.send('Page.close').catch(() => {});
    }
  } finally {
    await chrome.close();
    await d.close();
    await d7.close();
    await d0.close();
  }
});
