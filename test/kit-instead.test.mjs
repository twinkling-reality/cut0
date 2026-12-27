// A cut that went out too early: another takes its place under its name, for as long as they have neither watched it nor said
// anything of it. The page has one of them then, and the lists of both stay. The film is plain colours made here.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { CHROME, launchChrome } from './cdp.mjs';
import { board, boardGet, mint, request, startTestDaemon, tool, waitFor } from './helpers.mjs';
import { change, kitFilmFolder, light, rowsOf, runKit } from './kit-film.mjs';
import { DAEMON } from '../src/store.mjs';
import { buildKitPreview } from '../src/kit/preview.mjs';
import { withQos } from '../src/media.mjs';
import { saveProjectFormat } from '../src/work-folders/project-format.mjs';

const P = 'made';
let d; let film; let chat;
const list = (part, dir = 'film/v1') => path.join(film, dir, `${part}.tsv`);
// Made as `cut0 kit` makes it: what waits behind everything else does not come to its turn on a busy Mac.
const send = (name, told, more = {}) => withQos('nice', () => buildKitPreview(film, { name, sent: true, told, store: d.store, project: P, ...more }));
const cuts = async () => (await boardGet(d, `/api/board/film-cut?project=${P}`)).json;
// The Opening's two shots, as long as this many pictures.
const opening = (...frames) => { let at = 0; change(list('OPENING'), (rows) => [...rows.filter((r) => r.kind === 'pic').map((r, i) => { const n = frames[i]; const o = { ...r, rec_in: at, rec_out: at + n, src_out: 1 + n / 24 }; at += n; return o; }), ...rows.filter((r) => r.kind === 'snd').map((r) => ({ ...r, src_out: at / 24, rec_out: at }))]); };
const watch = (name, project = P) => request(`${d.origin}/api/board/film-cut/opened`, { method: 'POST', headers: board(d), body: { project, name } });

before(async () => {
  film = kitFilmFolder();
  d = await startTestDaemon('kit-instead', { workFolders: false, claudeCode: false, fcpWatch: false });
  await tool(d, d.leadToken, 'ingest', { project: P, folder: path.join(film, 'Footage') });
  await waitFor(() => d.store.listAssets(P).length === 6);
  saveProjectFormat(d.store, DAEMON, P, { project_root: film, manifest: { path: 'film/v1/FILM.tsv' }, parts_dir: 'film/v1', sent_dir: 'film/v1/sent', last_sent_file: 'film/v1/LAST-SENT.txt', previews_dir: 'renders', fps: '24', duration_basis: 'frames' });
  chat = await mint(d, 'chat-one', ['read', 'propose', 'relay']);
});
after(() => d?.stop());

test('a cut that nobody has watched is sent anew under its name: the page has one, both lists stay', { timeout: 200000 }, async () => {
  await send('cut-1', 'The whole day.');
  const note = (await tool(d, chat, 'relay', { project: P, version: 'cut-1', verdicts: [{ text: 'the red is too long', verdict: 'no', t: '0:04' }] })).json.items[0].id;
  opening(48, 24);
  await send('cut-2', 'The gray one is shorter.', { replies: [{ note, at: '0:03', text: 'It is as it was, but comes sooner.' }] });
  opening(24, 24);
  await assert.rejects(() => send('cut-2', 'Both are shorter.'), /cut-2 was sent already, with other shots\. Give this cut another name\. Or, if cut-2 went out too early and they have not watched it, send this one with --instead: it takes the place of cut-2\./);
  await assert.rejects(() => send('cut-1', 'Both are shorter.', { instead: true }), /cut-1 is not the last one you sent: cut-2 is\. Nothing was made\. Give this cut a name of its own\./);
  await assert.rejects(() => send('cut-3', 'Both are shorter.', { instead: true }), /--instead sends this cut under the name of the last one, in its place: --name cut-2\. Nothing was made\./);
  await assert.rejects(() => buildKitPreview(film, { name: 'cut-2', instead: true }), /--instead goes with cut0 kit send/);
  const was = (await cuts()).cut;
  // What is said to have changed is held against what they saw last, which is cut-1.
  await assert.rejects(() => send(null, 'Both are shorter.', { instead: true, declared: 'Opening:44-52' }), /changed since cut-1 that you did not say/);
  const made = await send(null, 'Both are shorter.', { instead: true });
  assert.equal(made.name, 'cut-2');
  assert.match(made.line, /marked as sent, in the place of the cut-2 you sent before, whose lists are in film\/v1\/sent\/\.before\/cut-2-1\./);
  const now = await cuts();
  assert.deepEqual([now.newest, now.cuts.map((c) => [c.name, c.told])], ['cut-2', [['cut-2', 'Both are shorter.'], ['cut-1', 'The whole day.']]]);
  assert.deepEqual([was.duration_s, now.cut.duration_s], [11, 10]);
  assert.equal(light(made.preview.path).length, 240);
  assert.deepEqual([list('OPENING', 'film/v1/sent/cut-2'), list('OPENING', 'film/v1/sent/.before/cut-2-1')].map((f) => rowsOf(f).map((r) => Number(r.rec_out))), [[24, 48, 48], [48, 72, 72]]);
  // The reply goes with it, to the same moment of its shot.
  assert.deepEqual(now.cut.said.map((n) => [n.reply, n.t]), [['It is as it was, but comes sooner.', 2]]);
  assert.equal(JSON.parse(fs.readFileSync(path.join(film, 'film/v1/sent/cut-2/SENT.json'), 'utf8')).parent, 'cut-1');
});

test('once they have watched it, or said something of it, it stays, and the next is a cut of its own', { timeout: 200000 }, async () => {
  opening(24, 36);
  assert.equal((await watch('cut-9')).status, 404);
  assert.equal((await watch('cut-2')).status, 200);
  const no = /They have watched cut-2 on their Film page\. Nothing was made\. Give this cut a name of its own\./;
  await assert.rejects(() => send('cut-2', 'The gray one is longer.', { instead: true }), no);
  await assert.rejects(() => send('cut-2', 'The gray one is longer.'), /cut-2 was sent already, with other shots\. They have watched cut-2 on their Film page\. Give this cut another name\.$/);
  await send('cut-3', 'The gray one is longer.');
  opening(36, 36);
  const r = await tool(d, chat, 'relay', { project: P, version: 'cut-3', verdicts: [{ text: 'much better', verdict: 'yes' }] });
  await assert.rejects(() => send('cut-3', 'Both are longer.', { instead: true }), new RegExp(`They have said something of cut-3 \\(${r.json.items[0].id}\\)\\. Nothing was made`));
  assert.deepEqual(rowsOf(list('OPENING', 'film/v1/sent/cut-3')).map((x) => Number(x.rec_out)), [24, 60, 60]);
  opening(24, 36);
});

test('laid with --instead and nothing they are told, nothing is laid', () => {
  const at = kitFilmFolder({ Opening: ['white', 'gray'] });
  const was = rowsOf(path.join(at, 'film/v1/OPENING.tsv'));
  for (const more of [[], ['--make']]) {
    const r = runKit(['lay', at, '--say', 'V2: 0:01-0:02', '--instead', ...more, '--project', P, '--data', d.dataDir]);
    assert.deepEqual([r.code, r.err.trim()], [2, '--instead sends this cut in the place of the last one, so it goes with --told "<what they are told of it>". Nothing was laid.']);
  }
  assert.deepEqual(rowsOf(path.join(at, 'film/v1/OPENING.tsv')), was);
});

test('where the records that say whether they have watched it cannot be read, it stays', { timeout: 200000 }, async () => {
  const at = kitFilmFolder({ Opening: ['white', 'gray'] });
  const data = path.join(at, 'data'); fs.mkdirSync(data); fs.writeFileSync(path.join(data, 'cut0.db'), 'Made by another cut0.'.repeat(1000));
  await withQos('nice', () => buildKitPreview(at, { name: 'cut-1', sent: true, told: 'The whole day.', clock: false }));
  change(path.join(at, 'film/v1/OPENING.tsv'), (rows) => rows.map((r) => (r.row === 'V2' ? { ...r, src_in: 2, src_out: 4 } : r)));
  const r = runKit(['send', at, '--name', 'cut-1', '--told', 'The gray one is another moment of it.', '--instead', '--project', P, '--data', data]);
  assert.match(r.err, /cut0's records of made were not read, so whether they have watched the cut you sent is not known\. Nothing was made\./);
  assert.deepEqual([r.code === 0, fs.readdirSync(path.join(at, 'film/v1/sent')), Number(rowsOf(path.join(at, 'film/v1/sent/cut-1/OPENING.tsv'))[1].src_in)], [false, ['cut-1'], 1]);
});

test('one they begin to watch while the other is made stays whole: its movie, its copy for a phone and its lists', { timeout: 200000 }, async () => {
  opening(24, 30);
  await send('cut-soon', 'The gray one is a little shorter.');
  const renders = path.join(film, 'renders');
  const files = () => ['renders/cut-soon.mp4', 'renders/cut-soon-phone.mp4', 'film/v1/sent/cut-soon/SENT.json', 'film/v1/sent/cut-soon/OPENING.tsv'].map((f) => fs.readFileSync(path.join(film, f)).toString('base64'));
  const was = files();
  opening(24, 60);
  // The whole is joined and its copy for a phone is being made: only now do they press play.
  let watched = null;
  const look = setInterval(() => { if (!watched && fs.readdirSync(renders, { recursive: true }).some((f) => f.includes('.kit-phone-'))) watched = watch('cut-soon'); }, 2);
  await assert.rejects(() => send('cut-soon', 'The gray one is much longer.', { instead: true }), /They have watched cut-soon on their Film page\. Nothing was made\./).finally(() => clearInterval(look));
  assert.equal((await watched).status, 200);
  assert.deepEqual(files().map((x, i) => x === was[i]), [true, true, true, true]);
  assert.deepEqual(fs.readdirSync(renders).filter((f) => f.startsWith('.kit-')), []);
});

test('the page plays the one that came in its place, and says so once they watch it', { timeout: 200000, skip: !fs.existsSync(CHROME) || process.env.CUT0_TEST_CHROME === '0' }, async (t) => {
  opening(24, 48);
  await send('cut-4', 'The gray one is longer still.');
  const chrome = await launchChrome();
  t.after(() => chrome.close());
  const tab = await chrome.tab();
  const wait = (js) => waitFor(() => tab.evaluate(`(async () => ${js})()`).catch(() => null), { timeoutMs: 20000 });
  await tab.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
  await tab.navigate(d.bootstrap);
  await wait('!!document.querySelector(".frame-views")');
  await tab.navigate(`${d.origin}/?project=${P}`);
  await wait('document.querySelector(".cut-told")?.innerText === "The gray one is longer still." && Math.round(document.querySelector(".cut video").duration) === 11');
  opening(24, 72);
  await send('cut-4', 'The gray one is as long as it can be.', { instead: true });
  await wait('document.querySelector(".cut-told")?.innerText === "The gray one is as long as it can be." && Math.round(document.querySelector(".cut video").duration) === 12');
  await tab.evaluate('document.querySelector(".cut-picture").click()');
  await waitFor(() => d.store.db.prepare("SELECT 1 FROM cut_opened WHERE name = 'cut-4'").get(), { timeoutMs: 20000 });
  opening(24, 48);
  await assert.rejects(() => send('cut-4', 'Shorter again.', { instead: true }), /They have watched cut-4/);
});

// Not only play: a press on the strip shows them a moment of it, and what they then say is of the shot they see there.
test('a press on a shot of it, a word begun and its play in the Watch view are watching it too', { timeout: 200000, skip: !fs.existsSync(CHROME) || process.env.CUT0_TEST_CHROME === '0' }, async (t) => {
  const chrome = await launchChrome();
  t.after(() => chrome.close());
  const tab = await chrome.tab();
  const wait = (js) => waitFor(() => tab.evaluate(`(async () => ${js})()`).catch(() => null), { timeoutMs: 20000 });
  const opened = (name) => waitFor(() => d.store.db.prepare('SELECT 1 FROM cut_opened WHERE name = ?').get(name), { timeoutMs: 6000, label: `${name} counts as watched` });
  await tab.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
  await tab.navigate(d.bootstrap);
  await wait('!!document.querySelector(".frame-views")');
  const shows = async (n, told, at = '') => {
    opening(24, 24 + n);
    await send(`cut-${n}`, told);
    await tab.navigate(`${d.origin}/?project=${P}${at}`);
  };
  await shows(5, 'The gray one is short.');
  await wait('document.querySelector(".cut-told")?.innerText === "The gray one is short." && document.querySelector(".cut video").readyState > 0');
  const r = await tab.evaluate('(() => { const r = document.querySelector(".cut-bar").getBoundingClientRect(); return { x: r.left + r.width * 0.5, y: r.top + r.height / 2 }; })()');
  for (const type of ['mousePressed', 'mouseReleased']) await tab.send('Input.dispatchMouseEvent', { type, ...r, button: 'left', clickCount: 1 });
  await opened('cut-5');
  await shows(6, 'The gray one is a picture longer.');
  await wait('document.querySelector(".cut-told")?.innerText === "The gray one is a picture longer." && !!document.querySelector(".cut-field")');
  await tab.evaluate('document.querySelector(".cut-field").focus()');
  await tab.send('Input.insertText', { text: 'The first' });
  await opened('cut-6');
  await shows(7, 'The gray one is two pictures longer.', '&view=watch');
  await wait('document.querySelector("[data-testid=watch-video]")?.readyState > 0 && document.querySelector(".wp-told")?.innerText === "The gray one is two pictures longer."');
  assert.equal(d.store.db.prepare("SELECT 1 FROM cut_opened WHERE name = 'cut-7'").get(), undefined);
  await tab.evaluate('(() => { const v = document.querySelector("[data-testid=watch-video]"); v.muted = true; return v.play(); })()');
  await opened('cut-7');
  // And one they took away as a file, to watch it elsewhere.
  await tab.send('Browser.setDownloadBehavior', { behavior: 'deny' }).catch(() => tab.send('Page.setDownloadBehavior', { behavior: 'deny' }));
  await shows(8, 'The gray one is three pictures longer.', '&view=sent');
  await wait('!!document.querySelector(\'.sn-card a[download="cut-8.mp4"]\')');
  await tab.evaluate('document.querySelector(\'.sn-card a[download="cut-8.mp4"]\').click()');
  await opened('cut-8');
});
