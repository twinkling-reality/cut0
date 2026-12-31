// The address an agent hands the person (src/links.mjs, src/board/linked.js): it opens cut0 on the
// version, the comparison or the question it names, on the film these are in; it says when something
// newer has come and offers it, and when what it names is gone; it waits while the person signs in; and
// it holds ids alone. A running cut0 with a made-up film, and the real page in headless Chrome.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { launchChrome, CHROME } from './cdp.mjs';
import { board, boardGet, makeMedia, request, tmpDir, waitFor } from './helpers.mjs';
import { madeFilm, ok, CLIPS, P } from './loop-made.mjs';
import { idsOf, linkTo } from '../src/links.mjs';
import { DAEMON, extractorActor } from '../src/store.mjs';

const skip = process.env.CUT0_TEST_CHROME === '0' ? 'CUT0_TEST_CHROME=0' : !fs.existsSync(CHROME) && 'Google Chrome is not installed';
let f;
let chat;
const V = {};
const version = async (label, part, why = `${label} because`) => {
  const r = await f.ask(chat.token, 'propose', { project: P, branches: [{ label, scene: f.S[part], direction: `${label} does`, rationale: why, ranges: [{ asset: CLIPS.boat, in: Object.keys(V).length, out: Object.keys(V).length + 2 }] }] });
  V[label] = r.records.branches[0];
  return V[label];
};
const question = async (choice, text, scene) => (await f.ask(chat.token, 'propose', { project: P, decisions: [{ choice, question: text, scene, options: [{ id: 'sea', label: 'The sea' }, { id: 'gulls', label: 'The gulls' }] }] })).records.decisions[0];
const see = (to) => boardGet(f.d, `/api/board/link?${new URLSearchParams({ to })}`).then(ok);

before(async () => {
  f = await madeFilm('links', { parts: ['Opening', 'Market', 'Evening'] });
  // A newer film with something in it, which opens by itself when no address names another.
  f.d.store.createProject(DAEMON, { id: 'other', title: 'Another film' });
  chat = await f.chat();
  for (const n of ['one', 'two', 'three', 'four']) await version(`Opening ${n}`, 'Opening');
  await version('Market one', 'Market');
});
after(async () => { await f?.d.stop(); });

test('the address holds ids alone, and what it names is read as it is now', async () => {
  const [one, two, three, four] = ['one', 'two', 'three', 'four'].map((n) => V[`Opening ${n}`]);
  assert.equal(linkTo('http://localhost:5330', [two, three]), `http://localhost:5330/#/see/${two}-${three}`);
  assert.deepEqual(idsOf(`${two}-${three},${two}. /Volumes/Card/b7x.mov`), [two, three], 'each once, and nothing that is not an id');

  const r = await see(`${one}-${two}`);
  assert.equal(r.project, P);
  assert.deepEqual(r.things.map((x) => [x.id, x.kind, x.place]), [[one, 'version', 'Opening'], [two, 'version', 'Opening']]);
  assert.deepEqual(r.newer.map((x) => x.id), [four], 'the newest of that part, once');
  assert.match(r.line, /^A newer version has come since: Opening four, \d\d:\d\d\.$/);
  assert.deepEqual([(await see(four)).newer, (await see(four)).line], [[], null], 'nothing to say of the newest');

  const gone = await see('b99999');
  assert.deepEqual([gone.project, gone.things, gone.gone], [null, [], ['b99999']]);
  assert.equal(gone.line, 'That version is not in cut0 any more. This is the film as it is now.');
  assert.match((await see(`${four}-b99999`)).line, /^1 of the 2 versions is not in cut0 any more\.$/);
  assert.match((await see('../../x')).line, /^That address names nothing cut0 knows\./);
  assert.equal((await request(`http://127.0.0.1:${f.d.port}/api/board/link?to=${one}`)).status, 403, 'the owner alone reads it');
  assert.equal((await boardGet(f.d, '/api/board/link?to=b1&path=x')).status, 422);
});

test('a question asked again opens as the newest, and one he answered with his answer', async () => {
  const q1 = await question('end', 'What is the last picture?', f.S.Evening);
  const q2 = await question('end', 'What is the very last picture?', f.S.Evening);
  const r = await see(q1);
  assert.deepEqual(r.things.map((x) => [x.id, x.again]), [[q2, q1]]);
  assert.equal(r.line, 'A newer one has come since: this is it.');
  await f.owned('story_pick', { choice: q2, option: 'gulls' });
  assert.equal((await see(q2)).things[0].answer.label, 'The gulls');
});

const SEEN = `const t = (s) => document.querySelector(s)?.textContent ?? null;
  const main = document.querySelector('main');
  const named = (e) => ([...e.querySelectorAll('.card-end:not(.waits)')].at(-1) ?? e.querySelector('.card-does')).textContent;
  const mark = [...document.querySelectorAll('.chapter-mark')].find((m) => m.style.display !== 'none' && /^vrow:/.test(m.dataset.key ?? ''));
  const marked = mark ? document.querySelector(\`.card.version[data-key="\${mark.dataset.key}"]\`) : null;
  return { film: t('.frame-title'), said: t('.reading-said') ?? t('.facts-said') ?? (t('.film-says') || null), focus: main?.dataset.focus, part: t('.card.part.open .card-name'), only: t('#board .only:not([data-opening])'),
    rows: Object.fromEntries([...document.querySelectorAll('.film-known .facts-rows dt')].map((e) => [e.textContent, e.nextElementSibling.textContent])),
    // The others under the part, by their own short names; the one in hand, by its card or by what is known of it.
    versions: [...document.querySelectorAll('.card.version')].map(named), small: t('.facts-small'), does: t('.facts-name'), use: !!document.querySelector('.film-known [data-command="use"]'),
    chosen: marked ? named(marked) : t('.facts-small')?.replace(/^(In the Film Now|Newest|Was in the Film|Not in the Film), /, '').split(', ')[0] ?? null,
    question: t('.reading-question'), who: t('.reading-who'), corner: t('.chapter-fixed .frame-command[data-command="next"] .frame-label'), hash: location.hash, views: document.querySelectorAll('[data-view]').length };`;

test('the page opens on what the address names, the newer one a press away, gone or not', { skip, timeout: 240000 }, async () => {
  const chrome = await launchChrome();
  try {
    const tab = await chrome.tab();
    const problems = [];
    tab.on('Runtime.exceptionThrown', ({ exceptionDetails: e }) => problems.push(e.exception?.description ?? e.text));
    await tab.send('Network.enable');
    await tab.send('Emulation.setDeviceMetricsOverride', { width: 1380, height: 800, deviceScaleFactor: 1, mobile: false });
    const ev = (code) => tab.evaluate(`(() => { ${code} })()`);
    const until = (what, done) => waitFor(async () => { const s = await ev(SEEN).catch(() => null); return s && done(s) ? s : null; }, { timeoutMs: 30000 }).catch(async (e) => { throw new Error(`${what}: ${e.message}; on the page: ${JSON.stringify(await ev(SEEN))} ${problems.join(' ')}`); });
    const key = async (k, code = k) => { for (const type of ['keyDown', 'keyUp']) await tab.send('Input.dispatchKeyEvent', { type, key: k, code }); };
    const open = async (ids) => { await tab.navigate('about:blank'); await tab.navigate(linkTo(f.d.boardUrl ?? `http://localhost:${f.d.port}`, ids)); };
    const [one, two, three] = ['one', 'two', 'three'].map((n) => V[`Opening ${n}`]);

    // Nobody is signed in: the one thing to do, and the address waits for it in this browser.
    await open([one, three]);
    const out = await until('the way in', (s) => s.only);
    assert.match(out.only, /^Sign in with a linkThis browser is not signed in\. Run a command in Terminal, then open the link it prints\..* board-link /);
    assert.doesNotMatch(JSON.stringify(await ev('return { ...localStorage }')), /\/|Opening|code/, 'what waits is ids alone');
    await tab.evaluate(`fetch('/api/session', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code: ${JSON.stringify(new URL(f.d.bootstrap).hash.slice(6))} }) }).then((r) => r.status)`);
    // It goes on by itself: the two it compares, and no others, with what the first does and why.
    const two3 = await until('the comparison', (s) => s.chosen);
    assert.deepEqual([two3.versions, two3.chosen, two3.focus], [['Three', 'One'], 'One', 'versions'], 'the newest first, as under every part');
    assert.deepEqual([two3.does, two3.rows.Why], ['Opening one does', 'Opening one because']);
    assert.match(two3.hash, /^#\/part\/[^/]+$/, 'and the address names the part that is open, no longer what it compared');
    assert.match(two3.said, /^A newer version has come since: Opening four, /);
    assert.equal(two3.corner, 'Look at Opening four');
    await key('ArrowLeft');
    assert.equal((await until('the second', (s) => s.chosen === 'Three')).said, null);
    await key('j', 'KeyJ');
    const newest = await until('the newer one', (s) => s.chosen === 'Four');
    assert.equal(newest.versions.length, 3, 'among all of them');
    assert.notEqual(newest.corner, 'Look at Opening four');

    // Signed in with the link of the terminal, in a tab of its own: that one goes on to it too.
    await ev(`localStorage.setItem('cut0.linked', JSON.stringify({ ids: ['${two}'], at: Date.now() }))`);
    await tab.navigate('about:blank');
    await tab.navigate(f.d.bootstrap);
    assert.equal((await until('after the sign-in link', (s) => s.chosen)).chosen, 'Two');
    assert.equal(await ev('return localStorage.getItem("cut0.linked")'), null, 'once');

    // A version and a question of another part: the version first, the question next in the corner.
    const q = await question('sound', 'Which sound opens the market?', f.S.Market);
    await open([V['Opening four'], q]);
    assert.equal((await until('the version', (s) => s.chosen === 'Four')).corner, 'Answer Market');
    await key('j', 'KeyJ');
    assert.equal((await until('the question', (s) => s.question)).question, 'Which sound opens the market?');
    await open([q]);
    await until('the question alone', (s) => s.question === 'Which sound opens the market?');
    await f.owned('story_pick', { choice: q, option: 'sea' });
    await open([q]);
    const done = await until('his answer', (s) => /^You, /.test(s.who ?? ''));
    assert.equal(done.question, 'The sea');

    // He uses the second while the page is still reading the film as it was before, and says why at once: the
    // words are on the one he used.
    await open([one, two, three]);
    await until('the three', (s) => s.chosen === 'One');
    await key('ArrowLeft');
    await until('the second of them', (s) => s.chosen === 'Two');
    const held = [];
    tab.on('Fetch.requestPaused', ({ requestId }) => held.push(requestId));
    const go = () => tab.send('Fetch.continueRequest', { requestId: held.shift() });
    await tab.send('Fetch.enable', { patterns: [{ urlPattern: '*/api/board/story*', requestStage: 'Response' }] });
    // The page hears of it once its stream is open.
    await waitFor(() => f.d.stream.clients().length, { timeoutMs: 15000 });
    await version('Opening five', 'Opening');
    await waitFor(() => held.length, { timeoutMs: 15000 });
    await key('u', 'KeyU');
    await waitFor(() => f.d.store.listPrecedents({ project: P }).some((p) => p.kind === 'pick' && JSON.stringify(p).includes(`"${two}"`)), { timeoutMs: 15000 });
    await go();
    await until('the film as it was before, read', (s) => !/^In the Film Now/.test(s.small));
    assert.equal((await ev(SEEN)).chosen, 'Two', 'still the one in his hand');
    await key('v', 'KeyV');
    await waitFor(() => ev('return document.querySelector(".chapter-ask-field")?.offsetParent != null'), { timeoutMs: 15000 });
    await key('1', 'Digit1');
    await tab.send('Input.insertText', { text: 'it opens on the sea' });
    await key('Enter');
    await waitFor(() => f.d.store.getBranch(two).verdict, { timeoutMs: 15000 });
    await tab.send('Fetch.disable');
    const used = await until('it is the one in the film', (s) => /^In the Film Now, Two/.test(s.small));
    assert.equal(used.chosen, 'Two');

    // The first the address names is in hand, also when another stands before it in the row.
    await open([three, one, two]);
    const inOrder = await until('the first it names', (s) => s.chosen);
    assert.deepEqual([inOrder.chosen, inOrder.versions], ['Three', ['Three', 'One']]);

    // Picked while its clips are still being read in: his pick, and in the film by itself once they are.
    const movie = (await makeMedia(tmpDir('links-movie'), ['clip30.mp4']))['clip30.mp4'];
    for (const n of ['evening-v1', 'evening-v2', 'evening-v3']) {
      fs.copyFileSync(movie, path.join(f.work, `${n}-preview.mp4`));
      await f.save(n, f.cut(['tide', 0, 3]));
      await waitFor(async () => { await f.look(); return f.d.store.getBranch(f.branch(n)).state === 'done'; }, { timeoutMs: 20000 });
    }
    await open([f.branch('evening-v1'), f.branch('evening-v2')]);
    assert.doesNotMatch((await until('the two', (s) => s.chosen)).small, /^In the Film/);
    // An arrow while one plays plays the next at once.
    const plays = () => ev("const e = document.querySelector('.film-player video'); return e && !e.paused ? e.dataset.preview : null");
    await key(' ', 'Space');
    const first = await waitFor(plays, { timeoutMs: 15000 });
    await key('ArrowLeft');
    await waitFor(async () => { const now = await plays(); return now && now !== first; }, { timeoutMs: 15000 });
    assert.equal((await ev(SEEN)).chosen, 'v2');
    await key('ArrowRight');
    await waitFor(async () => await plays() === first, { timeoutMs: 15000 });
    // With nothing to go to, it ends what plays.
    await key('ArrowRight');
    assert.equal(await ev("return document.querySelector('.film-player video')"), null);
    await key('u', 'KeyU');
    await until('his pick', (s) => !s.use);
    f.d.store.recordAsset(extractorActor('probe', 'ffprobe', 'test'), P, { id: 'a0000000000008810', path: '/made/late/tide.mov', type: 'video', probe: { duration: 20, width: 1920, height: 1080, fps: 25, rate: '25', audio: true } });
    f.d.store.db.prepare("INSERT INTO jobs (project, ref, kind, status, after, data, created) VALUES (?, '/made/late', 'scan', 'done', '[]', '{}', ?)").run(P, new Date().toISOString());
    await until('in the film', (s) => /^In the Film Now, /.test(s.small));

    // Made after the page has read the film and before its stream is open: it is there all the same.
    await tab.navigate('about:blank');
    held.length = 0;
    await tab.send('Fetch.enable', { patterns: [{ urlPattern: '*/api/owner/stream', requestStage: 'Request' }] });
    await open([V['Market one']]);
    assert.equal((await until('the only one of the market', (s) => s.chosen)).versions.length, 0);
    await waitFor(() => held.length, { timeoutMs: 15000 });
    await version('Market two', 'Market');
    await go();
    await until('the one made in between', (s) => s.versions.length === 1);
    await tab.send('Fetch.disable');

    // Gone: the film, with one line that says so.
    await open(['b99999']);
    const lost = await until('a thing that is gone', (s) => s.said);
    assert.equal(lost.said, 'That version is not in cut0 any more. This is the film as it is now.');
    assert.deepEqual(problems, []);
  } finally { await chrome.close(); }
});
