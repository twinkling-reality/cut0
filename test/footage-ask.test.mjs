// One plain sentence in the field of Footage, in the whole app in headless Chrome on the made-up weekend
// (ask-film-made.mjs): what was found with its seconds and why in a line, larger where it is few; the line over it only
// where it says what the field does not; and the one press that asks an agent where the moment could go. The panel is
// then the card of that moment alone and sends one ask with its address. What came of it stands under the clip, and there
// alone: the answer with the button that has it done, the wait under it, and the version once it is made, which opens there.
// What is typed in the panel is never a key of the page under it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { boardGet, mint, tool } from './helpers.mjs';
import { startAsked } from './ask-footage-score.mjs';
import { clipId } from './ask-film-made.mjs';
import { extractorActor } from '../src/store.mjs';
import { launchChrome, CHROME } from './cdp.mjs';
import { headOf, foundAt, pictureAt, withoutOf } from '../src/board/found.js';
import { answerWords } from '../src/board/kept.js';

const skip = process.env.CUT0_TEST_CHROME === '0' ? 'CUT0_TEST_CHROME=0' : !fs.existsSync(CHROME) && 'Google Chrome is not installed';
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
const KEYS = { ArrowRight: 39, a: 65, l: 76, r: 82, Enter: 13, Escape: 27 };

test('the line over what was found says how many only where they are not seen at once, and what was left out and why', () => {
  const clips = (n, more = {}) => ({ done: true, q: 'x', rows: Array.from({ length: n }, () => ({ clip: { type: 'video' } })), near: false, typed: [], left: [], unread: null, said: null, ...more });
  assert.equal(headOf({ done: false }), 'Searching');
  assert.deepEqual([1, 6].map((n) => headOf(clips(n))), ['', ''], 'a few are seen at once');
  const many = clips(8);
  many.rows[7].clip = { type: 'image' };
  assert.equal(headOf(many), '7 clips and 1 photo.');
  assert.equal(headOf(clips(2, { near: true })), 'Nothing fits all of it. These come close.');
  // Where few fit, those that come close are a group of their own under them: over those that fit nothing is said.
  assert.equal(headOf(clips(4, { near: true, fit: 1 })), '');
  assert.equal(headOf(clips(5, { near: true, fit: 0, emptied: [{ said: 'on the last evening', no_clip_has_it: true }] })), 'Nothing fits all of it. These come close. No clip has "on the last evening".');
  // The first piece without which some would fit is a thing to press, where the sentence is one without it.
  const night = clips(5, { near: true, fit: 0, emptied: [{ said: 'at night', without_it: 2, ask: 'two people' }, { said: 'two people', without_it: 3, ask: 'at night' }] });
  assert.equal(headOf(night), 'Nothing fits all of it. These come close.');
  assert.deepEqual(withoutOf(night), { said: '2 would fit without "at night"', ask: 'two people' });
  assert.deepEqual([withoutOf(clips(5, { near: true, fit: 0, emptied: [{ said: 'at night', without_it: 2 }, { said: 'kite', no_clip_has_it: true }] })), withoutOf(clips(3, { fit: 3, emptied: [] })), withoutOf({ done: false })], [null, null, null]);
  assert.equal(headOf(clips(8, { fit: 8, order: ['behind'] })), '8 clips. "behind" chooses only the order.');
  assert.equal(headOf(clips(0, { unread: '2 clips are not read yet.' })), 'Nothing found. 2 clips are not read yet.');
  // What is over in a moment: said where little of it was found.
  const short = 'Short events may be missed: 9 clips are known from stills about 5 s apart.';
  assert.deepEqual([clips(0, { short }), clips(1, { fit: 1, short }), clips(8, { fit: 8, short })].map(headOf), [`Nothing found. ${short}`, short, '8 clips.']);
  assert.equal(headOf(clips(3, { typed: ['water'], left: [{ said: 'a', because: 'nobody knows it' }, { said: 'b', because: 'nobody knows it' }, { said: 'c', because: 'faces are not looked for' }] })),
    'Read as "water". Left out "a" and "b": nobody knows it. Left out "c": faces are not looked for.');
  assert.equal(headOf(clips(3, { left: [{ said: 'kiosk', because: 'nobody knows it', pictures: 2 }] })), 'Looked for "kiosk" in the pictures alone.');
  assert.deepEqual([foundAt(null), foundAt({ in_s: 5.2, out_s: 12.4 }), foundAt({ in_s: 65, out_s: 65.3 })], [null, '0:05 to 0:12', 'at 1:05']);
  // The whole of a clip is called that, however few of its hundredths are left out; a photo has no seconds.
  assert.deepEqual([foundAt({ in_s: 0, out_s: 24.02 }, 24.3), foundAt({ in_s: 0, out_s: 12 }, 24.3), foundAt({ in_s: 8, out_s: 24.3 }, 24.3), foundAt(null, 24)], ['Whole clip \u00b7 0:24', '0:00 to 0:12', '0:08 to 0:24', null]);
  assert.deepEqual([pictureAt({ in_s: 5, out_s: 12 }), pictureAt({ in_s: 5, out_s: 5.4 })], [5.5, 5.2]);
  assert.deepEqual([{ status: 'open' }, { status: 'answered', answer_text: ' After it. ' }, { status: 'answered', answered_ref: 'b12' }, { status: 'answered', answered_ref: 'c3' }].map(answerWords), [null, 'After it.', 'Made a version for it.', 'Answered.']);
});

test('a sentence in Footage: the moments with why, and an agent asked where one could go with one press', { skip, timeout: 300000 }, async () => {
  const { d } = await startAsked('footage-ask');
  const chrome = await launchChrome();
  try {
    const agent = await mint(d, 'editor', ['read', 'propose', 'post']);
    await tool(d, agent, 'brief', { project: 'film' });
    // One photo has its file and its picture, as every photo that was read has.
    const photo = path.join(d.ingest.dirs.posters, 'photo-of-the-lake.png');
    fs.mkdirSync(path.dirname(photo), { recursive: true });
    fs.writeFileSync(photo, Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64'));
    d.store.assetMedia(extractorActor('probe', 'ffprobe', '2'), clipId('photo_lake'), { status: 'ready', serve: photo, proxy: false, poster: photo, poster_status: 'ready' });
    const tab = await chrome.tab();
    const errors = [];
    tab.on('Runtime.exceptionThrown', (p) => errors.push(p.exceptionDetails?.exception?.description ?? p.exceptionDetails?.text));
    await tab.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
    await tab.navigate(d.bootstrap);
    const ev = (js) => tab.evaluate(`(async () => { ${js} })()`);
    const wait = async (js, what = js) => { for (const end = Date.now() + 60000; Date.now() < end;) { const v = await ev(js).catch(() => null); if (v) return v; await pause(50); } throw new Error(`never: ${what} (${errors})`); };
    const key = async (k) => { for (const type of ['keyDown', 'keyUp']) await tab.send('Input.dispatchKeyEvent', { type, key: k, code: k.length === 1 ? `Key${k.toUpperCase()}` : k, windowsVirtualKeyCode: KEYS[k], ...(type === 'keyDown' && k.length === 1 ? { text: k } : {}) }); };
    const ask = async (q) => {
      await ev("const s = document.querySelector('.pg-field'); s.focus(); s.value = '';");
      await tab.send('Input.insertText', { text: q });
      await key('Enter');
      return wait(`const t = (s) => document.querySelector(s)?.textContent ?? null; const head = t('.lib-results-head'); if (head === null || head === 'Searching') return null;
        const box = (e) => e.getBoundingClientRect(); const all = [...document.querySelectorAll('.lib-result')];
        return { head, n: all.length, first: all[0]?.dataset.clip ?? null, name: t('.lib-clip-name'), at: t('.lib-clip-sub'), why: t('.lib-why'), row: all.filter((e) => Math.abs(box(e).top - box(all[0]).top) < 2).length, without: t('.lib-without') };`, q);
    };
    const panel = () => ev(`const p = document.querySelector('.place'); if (!p) return null; const t = (s) => [...p.querySelectorAll(s)].filter((e) => e.offsetParent).map((e) => e.textContent);
      return { cards: t('.place-card').length, of: t('.place-of'), at: t('.place-asked .place-who'), press: t('.place-act'), mine: t('.place-mine'), quiet: t('.place-asked .place-quiet'), reply: t('.place-reply'), field: p.querySelector('.place-field').placeholder, to: t('.place-who-gets'), focus: document.activeElement === p.querySelector('.place-field') };`);
    await wait("return document.querySelector('.place-button')", 'the film');
    for (let i = 0; i < 40 && !(await ev("return !!document.querySelector('.page')")); i++) { await key('l'); await pause(500); }
    await wait("return document.querySelectorAll('.lib-cell').length > 8", 'the clips');

    // What stands in the middle from its top down: each row of clips with the words under each, and the lines between.
    const rows = () => ev(`const at = (e) => Math.round(e.getBoundingClientRect().top); const by = new Map();
      for (const e of document.querySelectorAll('.lib-result, .lib-results-head, .lib-results-close, .lib-without')) { const t = e.classList.contains('lib-result') ? e.querySelector('.lib-cell-name').textContent : e.textContent; if (t || e.classList.contains('lib-result')) by.set(at(e), [...by.get(at(e)) ?? [], [e.getBoundingClientRect().left, t]]); }
      return [...by].sort(([a], [b]) => a - b).map(([, l]) => l.sort((a, b) => a[0] - b[0]).map((x) => x[1]));`);

    // Few are two to a row, with the seconds and why. Nothing is said over those that fit; those that come close stand
    // under them in a group of their own, each with what it lacks in place of its name.
    const quiet = await ask('quiet moments by the water with two people, not used yet');
    // One of them is in the film with other seconds than these.
    assert.deepEqual([quiet.head, quiet.n, quiet.row, quiet.first, quiet.why], ['', 8, 2, clipId('lake_pair'), 'Two people, water, quieter than most, not in the film']);
    assert.match(quiet.at, /^Clip \d+ \u00b7 Whole clip \u00b7 0:\d\d$/, 'it was found at the whole of it');
    assert.equal(quiet.name, 'Alder Lake, Jon and Mia', 'said as somebody would say it');
    const groups = await rows();
    assert.deepEqual([groups.length, groups[0].length, groups[1].length, groups[2]], [6, 2, 1, ['These come close.']], JSON.stringify(groups));
    assert.match(groups[0][0], /^#\d+ \u00b7 Alder Lake, Jon and Mia/);
    const lacks = groups.slice(3).flat().map((x) => x.replace(/^#\d+ \u00b7 /, '')); // each after its number
    assert.ok(lacks.length === 5 && !lacks.includes('Already in the film') && lacks.includes('One person') && lacks.every((x) => !/^Water and rocks|\d{4}/.test(x)), JSON.stringify(lacks));
    // The arrows go on from the last that fits to the first that comes close; its name is on the right.
    const inHand = () => ev("const c = document.querySelector('.lib-result.chosen'); const m = c.parentNode.querySelector(':scope > .lib-mark').getBoundingClientRect(); const p = c.querySelector('.lib-pic').getBoundingClientRect(); return { on: Math.abs(m.left + 4 - p.left) < 1.5 && Math.abs(m.top + 4 - p.top) < 1.5, under: c.querySelector('.lib-cell-name').textContent, name: document.querySelector('.lib-clip-name').textContent, why: document.querySelector('.lib-why').textContent };");
    for (let i = 0; i < 3; i++) await key('ArrowRight');
    await wait("return document.querySelector('.lib-result.chosen .lib-cell-name').textContent && document.querySelectorAll('.lib-result')[3].classList.contains('chosen')", 'the first that comes close');
    const near = await inHand();
    assert.deepEqual([near.on, near.under], [true, groups.slice(3).flat()[0]]);
    assert.ok(near.name && near.name !== near.under && /, but /.test(near.why), JSON.stringify(near));
    const many = await ask('water');
    assert.match(many.head, /^\d+ clips and 1 photo\.$/, 'many: how many');
    assert.equal(many.row, 4);
    // Nothing fits: which piece keeps the most out is one press, which asks again without it.
    const none = await ask('an old man at the harbour');
    assert.deepEqual([none.head, none.without], ['Nothing fits all of it. These come close.', '1 would fit without "harbour"']);
    assert.ok((await rows()).slice(2).flat().every(Boolean), 'each says what it lacks');
    await ev("document.querySelector('.lib-without').click();");
    await wait("return document.querySelector('.lib-results-head')?.dataset.of === 'an old man'", 'asked again without it');
    assert.deepEqual(await ev("return [document.querySelector('.pg-field').value, document.querySelector('.lib-without'), document.activeElement === document.querySelector('.pg-field')];"), ['an old man', null, false]);
    assert.equal((await rows())[0].length, 1, 'the one that fits');
    // A photo stands large as itself, with nothing to play.
    assert.equal((await ask('the lake at night, not used yet')).first, clipId('photo_lake'));
    await wait("const i = document.querySelector('.lib-large img'); return i?.complete && i.naturalWidth === 1", 'the photo');
    assert.deepEqual(await ev("return [document.querySelector('.lib-large.plays, .lib-large button'), document.querySelector('.frame-command[data-command=play]')];"), [null, null]);
    assert.match((await ask('a snowman')).head, /^Nothing found\./);
    assert.match((await ask('watr for the opening')).head, /Read as "water"\. Left out "for the opening": nothing measures what a shot is good for/);

    // The one press: the card of the moment alone, its question ready to go.
    await ask('quiet moments by the water with two people, not used yet');
    const before = await rows();
    await key('a');
    await wait("return document.querySelector('.place-asked .place-act')", 'the panel');
    let p = await panel();
    assert.deepEqual([p.cards, p.of, p.at, p.press, p.field, p.to, p.focus], [1, [quiet.name], [quiet.at.replace(/^Clip \d+ \u00b7 /, '')], ['Where in the film could this go?'], 'Tell your agent', [], true], 'the clip, the question and the field, which says who gets it, and nothing else');
    // The one thing to do is ink, never the blue that marks where he is.
    assert.equal(await ev('return getComputedStyle(document.querySelector(".place-act.first")).backgroundColor'), 'rgb(17, 18, 18)');
    // What is typed is no key of the page: r is not Rename there.
    await key('r');
    assert.deepEqual(await ev("return [document.querySelector('.place-field').value, !!document.querySelector('.lib-rename')];"), ['r', false]);
    await ev("document.querySelector('.place-field').value = '';");
    const asks = async () => (await boardGet(d, '/api/board/asks?project=film&status=all')).json.asks;
    await key('Enter');
    let list = [];
    for (const end = Date.now() + 20000; !list.length && Date.now() < end; await pause(50)) list = await asks();
    assert.equal(list.length, 1, 'one ask');
    assert.match(list[0].text, new RegExp(`^${quiet.name}, 0:00 to 0:\\d\\d: Where in the film could this go\\? cut0://range/${clipId('lake_pair')}/[\\d.]+-[\\d.]+$`));
    // Sent, the card is gone: what he asked and who hears it stand under the clip.
    const under = () => ev(`const t = (s) => [...document.querySelectorAll(\`.lib-words \${s}\`)].map((e) => e.textContent.replace(/\\d\\d:\\d\\d/, 'then')); return { panel: !!document.querySelector('.place'), all: t('.lib-asked'), press: t('.lib-do'), made: t('.lib-made'), why: t('.lib-why') };`);
    const waits = 'Asked at then. Your agent will hear it.';
    await wait("return !document.querySelector('.place') && document.querySelector('.lib-asked')", 'under the clip');
    await wait("return / will hear it\\.$/.test(document.querySelector('.lib-asked').textContent)", 'who hears it');
    assert.deepEqual(await under(), { panel: false, all: [`Where in the film could this go? ${waits}`], press: [], made: [], why: ['Two people, water, quieter than most, not in the film'] });
    assert.equal((await asks()).length, 1, 'asked once');

    // What the agent says stands there with the button that has it done, and nowhere else: the card he opens again is to
    // say something more.
    const answer = `After the ferry, before the walk starts. ${'They have not been alone yet. '.repeat(12)}`.trim();
    assert.equal((await tool(d, agent, 'board_post', { project: 'film', kind: 'document', title: answer, body: 'It gives the ferry a rest.', made: { how: 'written', basis: 'judged' }, answers_asks: [list[0].id] })).status, 201);
    await wait("return document.querySelector('.lib-do')", 'the answer with its button');
    const told = ['Where in the film could this go?', `Your agent: ${answer}`];
    assert.deepEqual([(await under()).all, (await under()).press], [told, ['Put There']]);
    assert.equal(await ev('return getComputedStyle(document.querySelector(".lib-do")).backgroundColor'), 'rgb(17, 18, 18)');
    assert.deepEqual(await rows(), before, 'what was found stands as it stood');
    await key('a');
    await wait("return document.querySelector('.place-asked .place-of')", 'the card again');
    p = await panel();
    assert.deepEqual([p.cards, p.of, p.at, p.mine, p.reply, p.press, p.to], [1, [quiet.name], [quiet.at.replace(/^Clip \d+ \u00b7 /, '')], [], [], [], []]);
    await key('Escape');

    // Pressed, the answer stays and the wait stands under it.
    await ev("const b = document.querySelector('.lib-do'); b.click(); b.click();");
    for (const end = Date.now() + 20000; list.length < 2 && Date.now() < end; await pause(50)) list = await asks();
    const put = list.find((x) => /Put There/.test(x.text));
    assert.equal(put.lane, list.find((x) => x !== put).answered_by, 'to the agent that answered');
    assert.match(put.text, new RegExp(`^${quiet.name}, 0:00 to 0:\\d\\d: Put There, as you answered: "After the ferry, before the walk starts\\. [^"]{100,170}…" cut0://post/p\\d+ cut0://range/${clipId('lake_pair')}/[\\d.]+-[\\d.]+$`));
    await wait("return document.querySelectorAll('.lib-asked').length === 3", 'the wait');
    assert.deepEqual([(await under()).all, (await under()).press], [[...told, `Put There. ${waits}`], []]);
    assert.equal((await asks()).length, 2, 'sent once');
    // His own words go with the moment too, and hide neither.
    await key('a');
    await wait("return document.activeElement?.classList.contains('place-field')", 'the field');
    await tab.send('Input.insertText', { text: 'Take only the last three seconds.' });
    await key('Enter');
    for (const end = Date.now() + 20000; list.length < 3 && Date.now() < end; await pause(50)) list = await asks();
    const own = list.find((x) => new RegExp(`^${quiet.name}, 0:00 to 0:\\d\\d: Take only the last three seconds\\. cut0://range/`).test(x.text));
    assert.ok(own, JSON.stringify(list.map((x) => x.text)));
    await wait("return !document.querySelector('.place') && document.querySelectorAll('.lib-asked').length === 4", 'his own words under it');
    assert.deepEqual((await under()).all, [...told, `Put There. ${waits}`, `Take only the last three seconds. ${waits}`]);

    // The agent makes a version with it: said in one line where he pressed, by its part and its name. The clip is still not
    // in the film: nobody chose that version.
    const scene = d.store.sceneRows('film').find((r) => r.id !== 'film' && r.status === 'live').id;
    const made = await tool(d, agent, 'propose', { project: 'film', answers_asks: [put.id], branches: [{ scene, label: 'The weekend v2', rationale: 'The two of them by the water after the ferry.', ranges: [{ asset: clipId('lake_pair'), in: 8, out: 16 }] }] });
    assert.equal(made.status, 201, made.text);
    await wait("return /^Your agent put it in/.test(document.querySelector('.lib-made')?.textContent ?? '')", 'the version under the clip');
    assert.deepEqual([(await under()).all, (await under()).made], [[...told, `Take only the last three seconds. ${waits}`], ['Your agent put it in The weekend v2, not in the film yet.']]);
    assert.deepEqual([(await ask('quiet moments by the water with two people, not used yet')).first, (await under()).why], [clipId('lake_pair'), ['Two people, water, quieter than most, not in the film']]);
    // The line opens it, on the film.
    await ev("document.querySelector('.lib-made').click();");
    await wait("return !document.querySelector('.page') && document.querySelector('main').dataset.focus === 'versions' && /Not in the Film, v2/.test(document.querySelector('main').innerText)", 'that version, on the film');

    // Once he chose it the film has a piece of the clip: it comes after those that nobody used, by the seconds that are left.
    await ev("[...document.querySelectorAll('main button')].find((b) => b.textContent === 'Use This Version').click();");
    await wait("return /In the Film Now, v2/.test(document.querySelector('main').innerText)", 'his choice');
    for (let i = 0; i < 40 && !(await ev("return !!document.querySelector('.page')")); i++) { await key('l'); await pause(500); }
    await wait("return document.querySelectorAll('.lib-cell').length > 8", 'the clips again');
    assert.notEqual((await ask('quiet moments by the water with two people, not used yet')).first, clipId('lake_pair'));
    await ev(`document.querySelector('.lib-result[data-clip="${clipId('lake_pair')}"]').click();`);
    await wait("return document.querySelector('.lib-made')?.textContent === 'Your agent put it in The weekend v2, in the film now.'", 'the version, in the film');
    assert.deepEqual(await ev("return [document.querySelector('.lib-why').textContent, /Whole clip/.test(document.querySelector('.lib-clip-sub').textContent)]"), ['Two people, water, quieter than most, these seconds are not in the film', false]);

    // The button is of all his chats, as on every page.
    await ev("document.querySelector('.place-button').click();");
    await wait("return document.querySelector('.place [data-card=working], .place [data-card=chats]')", 'his chats');
    assert.deepEqual((await panel()).of, []);
    await key('Escape');

    // What stands under a clip in the cases this story does not come to: cut0's own agent, whose ask is a run and says no
    // place to put it; seconds other than those in hand; a version with a name, one without the clip; and a refused press.
    const cases = await ev(`const { momentAsk } = await import('/ask-moment.js');
      const WHERE = 'Where in the film could this go?'; const time = '2026-12-01T10:00:00.000Z'; const later = '2026-12-01T11:00:00.000Z';
      const at = (name, a, b, words) => name + ', 0:0' + a + ' to 0:' + b + ': ' + words + ' cut0://range/c1/' + a + '-' + b;
      const post = { by: 'l1', ref: 'p7', text: 'After it.' };
      const under = async ({ asks = [], runs = [], shots = [], act = async () => ({}) }, press = false) => {
        const part = { id: 's1', name: 'Harbour', versions: [{ id: 'v1', branch: 'b1', label: 'Harbour v1', current: true }, { id: 'v2', branch: 'b2', label: 'Slower', own: 'Slower' }] };
        const ask = momentAsk({ page: { drawSoon() {} }, project: 'x', runs: () => runs, film: () => ({ byId: new Map([['s1', part]]) }), nameOf: () => 'Ada', moment: () => ({ asset: 'c1', files: ['c1'], name: 'Boats', at: { in_s: 5, out_s: 12 }, says: '0:05 to 0:12' }),
          api: { act, read: async (u) => (/asks/.test(u) ? { asks } : /lanes/.test(u) ? { lanes: [] } : { shots }) } });
        const go = () => ask.under(['c1']); go(); await new Promise((r) => setTimeout(r, 20)); go(); await new Promise((r) => setTimeout(r, 20));
        if (press) { go().find((e) => e.className === 'lib-do').click(); await new Promise((r) => setTimeout(r, 20)); }
        return [ask.about().asks, ...go().map((e) => (e.className === 'lib-do' ? '[' + e.textContent + ']' : e.textContent.replace(/Asked at .*?\\d\\d:\\d\\d/, 'Asked at then')))];
      };
      const run = (more) => ({ run: 'r1', mode: 'ask', request: at('Boats', 5, 12, WHERE), time, status: 'done', ...more });
      const where = { id: 'k1', status: 'answered', time, answered_by: 'l1', text: at('Boats', 5, 12, WHERE), answers: [post] };
      const put = (ref) => ({ id: 'k2', status: 'answered', time: later, answered_by: 'l1', text: at('Boats', 5, 12, 'Put There, as you answered: "After it." cut0://post/p7'), answers: [{ by: 'l1', ref }] });
      return { nothing: await under({}), waits: await under({ runs: [run({ status: 'running' })] }), own: await under({ runs: [run({ reply_line: 'Before it.' })] }), ended: await under({ runs: [run({})] }),
        other: await under({ asks: [{ ...where, text: at('Boats: old name', 0, 30, WHERE) }] }), named: await under({ asks: [where, put('b2')], shots: [{ clip: 'c1' }] }), without: await under({ asks: [where, put('b1')], shots: [{ clip: 'c2' }] }), gone: await under({ asks: [where, put('b9')] }),
        refused: await under({ asks: [where], act: async () => { throw Object.assign(new Error('no'), { line: 'Refused: that chat is gone.' }); } }, true) };`);
    const WHERE = 'Where in the film could this go?';
    assert.deepEqual(cases, {
      nothing: [WHERE], waits: [null, `${WHERE} Asked at then. Waits for cut0's own agent.`], own: [null, WHERE, "cut0's own agent: Before it."], ended: [null, `${WHERE} Ended without an answer.`],
      other: [WHERE, `0:00 to 0:30: ${WHERE}`, 'Ada: After it.', '[Put There]'], named: [null, WHERE, 'Ada: After it.', 'Ada put it in "Slower", a version of Harbour, not in the film yet.'],
      without: [null, WHERE, 'Ada: After it.', 'Ada made Harbour v1, without this clip.'], gone: [null, WHERE, 'Ada: After it.', 'Ada made a version for it.'], refused: [null, WHERE, 'Ada: After it.', 'That chat is gone.', '[Put There]'],
    });

    // On a phone the whole sentence stands in the field, on two lines where one is too short, until he is in it.
    await tab.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
    const long = 'quiet moments by the water with two people in the evening, not used yet';
    await ask(long);
    const whole = () => ev("const w = document.querySelector('.pg-whole'); const i = document.querySelector('.pg-field'); const b = (e) => e.getBoundingClientRect(); return w && w.offsetParent ? { text: w.textContent, cut: w.scrollHeight > w.clientHeight + 1 || w.scrollWidth > w.clientWidth, over: b(w).bottom > b(document.querySelector('.pg-at')).top + 6, twice: getComputedStyle(i).color !== 'rgba(0, 0, 0, 0)' } : null;");
    assert.deepEqual(await whole(), { text: long, cut: false, over: false, twice: false });
    await ev("document.querySelector('.pg-field').focus();");
    await wait("return !document.querySelector('.pg-whole')?.offsetParent", 'one line while he types');
    await ask('water');
    assert.deepEqual(await whole(), { text: 'water', cut: false, over: false, twice: false });
    assert.equal(await ev("return document.querySelector('.pg-field').offsetHeight"), 32, 'a short one is a line high');
    assert.deepEqual(errors, []);
  } finally { await chrome.close(); await d.stop(); }
});
