// The Film page once a cut was sent: the cut plays there with its shots under it and the other cuts beside it,
// and a shot is kept and spoken of on it. Under a part are its other versions, which play in its place and can be
// asked for. The film is made here, of clips of one colour each.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isDeepStrictEqual } from 'node:util';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { CHROME, launchChrome } from './cdp.mjs';
import { boardGet, startTestDaemon, tool, waitFor } from './helpers.mjs';
import { tempDir } from './temp-folder.mjs';
import { DAEMON, openStore } from '../src/store.mjs';
import { EDIT_TABLE_COLUMNS } from '../src/edit-table.mjs';
import { initFilmKit, partFileName } from '../src/kit/init.mjs';
import { buildKitPreview } from '../src/kit/preview.mjs';
import { keptShots } from '../src/kept-in-film.mjs';
import { saveProjectFormat } from '../src/work-folders/project-format.mjs';
import { listKey } from '../src/work-folders/version-file.mjs';

const FPS = 24;
const PARTS = ['Morning', 'The lake', 'Evening'];

test('a part is found by its list whatever its name is written with', () => {
  const names = ['The lake', 'Day 2 - Night', 'Rock & Roll', '\u00c9t\u00e9', 'E\u0301te\u0301', '\ube44 \uc624\ub294 \ub0a0', '\u96e8'];
  for (const n of names) assert.equal(listKey(partFileName(n).replace(/\.tsv$/, '')), listKey(n), n);
  assert.equal(new Set(names.map(partFileName)).size, names.length - 1, 'one list each, the same name written two ways being one');
});

test('the film page plays the newest cut, with what was said of it, what is liked, its versions and the cuts before it', { timeout: 110000 }, async (t) => {
  const dir = tempDir('cut0-film-cut-');
  const footage = path.join(dir, 'footage');
  const film = path.join(dir, 'film');
  fs.mkdirSync(footage);
  const clip = Object.fromEntries(['navy', 'maroon', 'darkgreen', 'indigo'].map((c) => {
    const file = path.join(footage, `${c}.mp4`);
    execFileSync('ffmpeg', ['-nostdin', '-v', 'error', '-y', '-f', 'lavfi', '-i', `color=c=${c}:s=320x180:r=${FPS}:d=6`, '-f', 'lavfi', '-i', 'sine=330:d=6', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', file]);
    return [c, file];
  }));
  initFilmKit(film, { title: 'Made up', project: 'made', fps: String(FPS), parts: PARTS });
  const write = (part, shots) => {
    let at = 0;
    const lines = shots.map(([color, from, to], i) => {
      const frames = (to - from) * FPS;
      const row = { kind: 'pic', row: `${part[0]}${i + 1}`, media: path.basename(clip[color]), file: clip[color], src_in: from, src_out: to, rec_in: at, rec_out: at + frames, lane: 0, level_db: -12, framing: 'fill', scale: 100, speed: 100, trans_out: 'cut', role: 'video' };
      at += frames;
      return EDIT_TABLE_COLUMNS.map((c) => row[c] ?? '').join('\t');
    });
    fs.writeFileSync(path.join(film, 'film/v1', partFileName(part)), `${[EDIT_TABLE_COLUMNS.join('\t'), ...lines].join('\n')}\n`);
  };
  const d = await startTestDaemon('film-cut', { dataDir: path.join(dir, 'data'), keyDir: path.join(dir, 'keys'), workFolders: false, claudeCode: false, fcpWatch: false });
  t.after(() => d.stop());
  assert.equal((await tool(d, d.leadToken, 'ingest', { project: 'made', folder: footage })).status, 200);
  await waitFor(() => d.store.listAssets('made').length === 4);
  saveProjectFormat(d.store, DAEMON, 'made', { project_root: film, manifest: { path: 'film/v1/FILM.tsv' }, parts_dir: 'film/v1', sent_dir: 'film/v1/sent', last_sent_file: 'film/v1/LAST-SENT.txt', previews_dir: 'renders', fps: String(FPS), duration_basis: 'frames' });
  const send = (name, told) => buildKitPreview(film, { name, sent: true, told, store: d.store, project: 'made' });
  // As an agent sends one: by cut0 kit, a process of its own beside the cut0 that runs.
  const sendByKit = (name, told) => execFileSync(process.execPath, [path.join(import.meta.dirname, '../bin/cut0.mjs'), 'kit', 'preview', film, '--name', name, '--sent', '--told', told, '--data', path.join(dir, 'data'), '--keys', path.join(dir, 'keys'), '--project', 'made'], { encoding: 'utf8' });
  const cutOf = async (name = '') => (await boardGet(d, `/api/board/film-cut?project=made${name && `&name=${name}`}`)).json;

  // Nothing was sent: there is no cut, and the page is the story's.
  assert.deepEqual(await cutOf(), { project: 'made', cuts: [], cut: null });

  write('Morning', [['navy', 0, 2]]);
  write('The lake', [['maroon', 1, 3], ['darkgreen', 0, 2]]);
  write('Evening', [['indigo', 2, 4]]);
  await send('cut-1', 'The whole day.');
  write('Morning', [['navy', 0, 1]]);
  await send('cut-2', 'Morning is shorter.');
  const relay = await tool(d, d.leadToken, 'relay', { project: 'made', version: 'cut-2', verdicts: [{ text: 'keep this', verdict: 'yes', t: '0:04' }, { text: 'too long', verdict: 'no', t: '0:00' }] });
  assert.equal(relay.status, 201, relay.text);
  assert.equal(relay.json.items[0].at.part, 'The lake', 'a part with a space in its name has its shots');

  const two = await cutOf();
  assert.equal(two.newest, 'cut-2');
  assert.deepEqual(two.cut.shots.map((s) => [s.part, s.in_s, s.out_s]), [['Morning', 0, 1], ['The lake', 1, 3], ['The lake', 3, 5], ['Evening', 5, 7]]);
  assert.deepEqual(two.cut.kept.map((k) => k.shot), [3]);
  assert.deepEqual(two.cut.said.map((n) => [n.t, n.kind, n.text]), [[0, 'rejection', 'too long'], [4, 'pick', 'keep this']]);
  assert.deepEqual(two.cuts.map((c) => [c.name, c.told, c.newest, c.changed]), [
    ['cut-2', 'Morning is shorter.', true, { first: false, shots: 1, parts: ['Morning'] }],
    ['cut-1', 'The whole day.', false, { first: true, shots: 0, parts: [] }],
  ]);
  // The copy without the running clock on a laptop, the small one on a phone.
  assert.match(two.cut.video_url, /&clean=1$/);
  assert.equal((await boardGet(d, two.cut.video_url)).status, 200);
  // Its pictures are frames of the cut, by an id that names no file.
  assert.ok([...two.cut.shots, ...two.cuts].every((x) => /^v[0-9a-f]{16}$/.test(x.picture)));
  assert.doesNotMatch(JSON.stringify(two), new RegExp(film));
  const [, , lake] = two.cut.shots;
  assert.deepEqual((await boardGet(d, '/api/board/film-cut/shot?project=made&name=cut-2&shot=3')).json, { why: null });
  assert.equal((await boardGet(d, '/api/board/film-cut?project=made&name=cut-9')).status, 404);

  if (!fs.existsSync(CHROME) || process.env.CUT0_TEST_CHROME === '0') return;
  const chrome = await launchChrome();
  t.after(() => chrome.close());
  const tab = await chrome.tab();
  const errors = [];
  tab.on('Runtime.exceptionThrown', (p) => errors.push(p.exceptionDetails?.exception?.description ?? p.exceptionDetails?.text));
  const size = (width, height, mobile = false) => tab.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile });
  const ev = (js) => tab.evaluate(`(async () => { ${js} })()`);
  const wait = (js) => waitFor(() => ev(`return ${js}`).catch(() => null), { timeoutMs: 15000 });
  const key = async (k, code = k) => { for (const type of ['keyDown', 'keyUp']) await tab.send('Input.dispatchKeyEvent', { type, key: k, code, ...(k === 'Enter' && type === 'keyDown' ? { text: '\r' } : {}) }); };
  const words = (sel) => ev(`return [...document.querySelectorAll(${JSON.stringify(sel)})].map((x) => x.innerText.replace(/\\s+/g, ' ').trim())`);
  // What was said of what plays, in the order it stands there; a plus where they like it, a star where it plays now.
  const comments = () => ev('return [...document.querySelectorAll(".cut-comment")].map((x) => x.innerText.replace(/\\s+/g, " ").trim() + (x.querySelector("[data-icon=liked]") ? " +" : "") + (x.classList.contains("now") ? " *" : ""))');
  // The page shows what they chose before it is saved: what it comes to is waited for.
  const becomes = async (now, is, why) => { await waitFor(async () => isDeepStrictEqual(await now(), is), { timeoutMs: 15000 }).catch(() => {}); assert.deepEqual(await now(), is, why); };
  const liked = (is) => wait(`document.querySelector("[data-act=like]")?.getAttribute("aria-pressed") === "${is}"`);
  const base = new URL(d.bootstrap).origin;
  const open = async () => { await tab.navigate(`${base}/?project=made`); await wait('document.querySelectorAll(".cut-part").length === 3'); };
  await size(1280, 800);
  await tab.navigate(d.bootstrap);
  await wait('!!document.querySelector(".frame-views")');
  await open();
  assert.deepEqual(await words('.cut-name, .cut-told'), ['Cut 2', 'Morning is shorter.']);
  assert.deepEqual(await words('.cut-part-name > :first-child'), PARTS);
  assert.deepEqual(await comments(), ['0:00 too long *', '0:04 keep this +']);
  assert.equal(await ev('return document.querySelectorAll(".cut-mark").length'), 2);

  // The arrows go from shot to shot. A heart stands where they like it: pressed, or L, it is taken off and put back.
  await key('ArrowRight'); await key('ArrowRight');
  await liked(true);
  assert.deepEqual(await comments(), ['0:00 too long', '0:04 keep this + *']);
  await key('l');
  await liked(false);
  await becomes(() => keptShots(d.store, 'made').length, 0);
  await ev('document.querySelector("[data-act=like]").click()');
  await liked(true);
  await becomes(() => keptShots(d.store, 'made').map((k) => [k.asset, k.in_s, k.out_s]), [[lake.asset, 0, 2]]);
  assert.deepEqual(await comments(), ['0:00 too long', '0:03 + *']);

  // What he types stays while the page draws itself again, and is said of the shot in hand.
  await key('/');
  await tab.send('Input.insertText', { text: 'hold this ' });
  await tab.send('Emulation.setDeviceMetricsOverride', { width: 1300, height: 800, deviceScaleFactor: 1, mobile: false });
  await wait('innerWidth === 1300');
  await tab.send('Input.insertText', { text: 'longer' });
  await key('Enter');
  await wait('[...document.querySelectorAll(".cut-comment")].some((x) => x.innerText.includes("hold this longer"))');
  assert.deepEqual(await comments(), ['0:00 too long', '0:03 + *', '0:03 hold this longer *']);
  const note = d.store.listPrecedents({ project: 'made' }).find((p) => p.words?.text === 'hold this longer');
  assert.equal(note.voice, 'owner');
  assert.match(note.origin, /^watch:cut-2:3\.05$/);
  await key('Escape'); await key('Escape');

  // The cuts are under the name of the one that plays. One pressed plays in the same place, and Esc is back at the newest.
  const day = new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
  assert.equal(await ev('return document.querySelector(".cut-menu").hidden'), true);
  await ev('document.querySelector("[data-act=cuts]").click()');
  await wait('!document.querySelector(".cut-menu").hidden');
  assert.deepEqual(await words('.cut-menu .cut-card'), ['Morning is shorter. Cut 2, in the film', `The whole day. Cut 1, ${day}`]);
  await ev('document.querySelector("[data-cut=cut-1] .cut-open").click()');
  await wait('document.querySelector(".cut-name").innerText === "Cut 1" && document.querySelector(".cut-menu").hidden');
  await key('Escape');
  await wait('document.querySelector(".cut-name").innerText === "Cut 2"');

  // What was checked of the film is under the cuts, and opens over them.
  await wait('!!document.querySelector("[data-act=cuts]")');
  await ev('document.querySelector("[data-act=cuts]").click()');
  await wait('!!document.querySelector(".cut-menu > .cut-more:last-child")');
  assert.match((await words('.cut-more'))[0], /^Review( \d+ checks?)?$/);
  await ev('document.querySelector(".cut-more").click()');
  await wait('!!document.querySelector(".review") && document.querySelector(".cut-menu").hidden');
  await key('Escape');
  await wait('!document.querySelector(".review:not(.leaving)") && !document.querySelector(".cut").hidden');

  // Another page stands over it and leaves it as it was.
  await ev('document.querySelector(".cut [data-view=footage]").click()');
  await wait('[...document.querySelectorAll(".frame-views")].some((x) => x.dataset.here === "footage")');
  await key('Escape');
  await wait('![...document.querySelectorAll(".frame-views")].some((x) => x.dataset.here === "footage") && !document.querySelector(".cut").hidden');

  // Before he has begun a newer cut without the kept shot takes the page over, and shows what it lost and where that was.
  await open();
  write('The lake', [['maroon', 1, 3]]);
  // The kit reads cut0's records beside it and writes nothing there: an event of its own would not be signed, and
  // cut0 would save nothing after it.
  const at = d.store.head().id;
  assert.match(sendByKit('cut-3', 'A shorter lake.'), /It loses a shot the owner keeps\. Gone, and they keep it: shot 3 in The lake, from 0:03 in cut-2/);
  assert.equal(d.store.head().id, at);
  const beside = openStore(path.join(dir, 'data/cut0.db'), { readOnly: true });
  assert.throws(() => beside.observe(beside.startRun(DAEMON, 'made', {}), []), /readonly/);
  beside.close();
  await wait('document.querySelector(".cut-name").innerText === "Cut 3"');
  assert.deepEqual(await comments(), ['Missing, was at 0:03 in cut 2 +']);

  // Each part's versions, the ones that play the same being one: those of the part in hand stand beside the picture, each over the one it came from.
  const versions = (await boardGet(d, '/api/board/film-cut/versions?project=made')).json;
  assert.equal(versions.name, 'cut-3');
  assert.deepEqual(versions.parts.map((p) => [p.name, p.cuts, p.others.map((o) => [o.id, o.cuts, o.play.from_s, o.play.to_s, o.shots])]), [
    ['Morning', ['cut-3', 'cut-2'], [['cut:cut-1', ['cut-1'], 0, 2, 1]]],
    ['The lake', ['cut-3'], [['cut:cut-2', ['cut-2', 'cut-1'], 1, 5, 2]]],
    ['Evening', ['cut-3', 'cut-2', 'cut-1'], []],
  ]);
  assert.doesNotMatch(JSON.stringify(versions), new RegExp(film));
  const ways = () => ev('return [...document.querySelectorAll(".ver-words")].map((x) => [...x.children].map((y) => y.innerText.replace(/\\n+/g, ", ")).join(" | "))');
  const panel = (name) => ev(`document.querySelector('[data-tab=${name}]').click()`);
  await wait('!!document.querySelector("[data-tab=versions]")');
  await panel('versions');
  await wait('!!document.querySelector(".vers [data-version=\'cut:cut-1\']")');
  assert.deepEqual(await words('.cut-part-head'), ['Morning 2 versions', 'The lake 2 versions', 'Evening']);
  await ev('[...document.querySelectorAll(".cut-part-name")].find((x) => x.innerText.startsWith("The lake")).click()');
  await wait('!!document.querySelector(".vers [data-version=\'cut:cut-2\']")');
  assert.deepEqual(await ways(), ['The second one, In the Film | A shorter lake. | 1 shot fewer and 2 s shorter than in the first one. | 1 of 1 shot from clips never seen in motion, nor looked at', 'The first one | 1 shot more and 2 s longer than in the film. | 1 of 2 shots with no cause given']);
  assert.equal(await ev('return document.querySelector(".cut-branch").hidden'), true);

  // One pressed plays at once in the place of its part, and no further than its own end.
  const film0 = () => ev('const v = document.querySelector(".cut video"); return { at: v.currentTime, stopped: v.paused, loud: v.volume, off: v.muted, speed: v.playbackRate, name: document.querySelector(".cut-name").innerText }');
  await ev('document.querySelectorAll(".ver-open")[1].click()');
  await wait('document.querySelector(".cut-name").innerText === "The lake, the first one" && document.querySelector(".cut video").currentTime > 1');
  // Its own shots stand under its part, the one the film has as well pale beside the one it does not have.
  await wait('document.querySelectorAll(".cut-branch .cut-frame").length === 2');
  assert.equal(await ev('return [...document.querySelectorAll(".cut-branch .cut-frame")].filter((x) => x.matches(".same")).length'), 1);
  await panel('comments');
  assert.deepEqual(await comments(), ['0:02 +', '0:02 hold this longer'], 'what they like of it has its heart there too');
  await waitFor(async () => (await film0()).stopped, { timeoutMs: 15000 });
  assert.ok(Math.abs((await film0()).at - 5) < 0.3, 'it stops where the part ends in that cut');
  // The heart is that of the shot it stands at there: taken off, and put back.
  await liked(true);
  await key('l');
  await liked(false);
  await becomes(async () => [keptShots(d.store, 'made').length, await comments()], [0, ['0:02 hold this longer']]);
  await key('l');
  await liked(true);
  await becomes(() => keptShots(d.store, 'made').map((k) => [k.asset, k.in_s, k.out_s, k.liked_in]), [[lake.asset, 0, 2, { cut: 'cut-2', part: 'The lake', shot: 3 }]]);

  // What is said there is said of that version, and an agent reads it so.
  await key('/');
  await tab.send('Input.insertText', { text: 'use this one' });
  await key('Enter');
  await wait('document.querySelectorAll(".cut-comment").length === 3');
  assert.match(d.store.listPrecedents({ project: 'made' }).find((p) => p.words?.text === 'use this one').origin, /^watch:cut-2:4\.9\d$/);
  assert.match(JSON.stringify((await tool(d, d.leadToken, 'brief', { project: 'made' })).json), /use this one/);
  await key('Escape');
  await panel('versions');
  // Another is chosen for the next cut, which agents are told, and the film's own keeps saying that it is in the film. What
  // comes of it is said for as long as it is so, by who does it, and here nobody is there who would. It is taken back by
  // choosing the film's own, or by the same press again.
  const wishes = () => d.store.listPrecedents({ project: 'made', status: 'standing' }).filter((p) => p.words?.text.startsWith('Use ')).map((p) => [p.voice, p.words.text, p.origin]);
  const rounds = () => ev('return [...document.querySelectorAll(".cut-choose")].map((x) => x.getAttribute("aria-pressed"))');
  const states = () => words('.ver-head');
  const nobody = ['No chat is connected to this film, so nobody takes the first one yet.'];
  assert.deepEqual([await rounds(), await states()], [['false'], ['The second one In the Film', 'The first one Was in cuts 1 and 2']]);
  await ev('document.querySelector(".cut-choose").click()');
  await wait('document.querySelectorAll(".cut-choose")[1]?.getAttribute("aria-pressed") === "true"');
  await wait('!!document.querySelector(".cut-chose")');
  await becomes(async () => [await rounds(), await words('.cut-chose'), await states()], [['false', 'true'], nobody, ['The second one In the Film', 'The first one In the Next Cut']]);
  assert.deepEqual(wishes(), [['owner', 'Use The lake from cut-2.', 'watch:cut-2:1.00']]);
  assert.match(JSON.stringify((await tool(d, d.leadToken, 'brief', { project: 'made' })).json), /Use The lake from cut-2\./);
  await panel('comments');
  assert.deepEqual(await comments(), ['0:02 +', '0:02 hold this longer', '0:03 use this one'], 'the choice is no comment');
  await panel('versions');
  assert.deepEqual(await words('.cut-chose'), nobody, 'said every time that part is in hand');
  await ev('document.querySelector("[data-act=back]").click()');
  await wait('document.querySelector(".cut-name").innerText === "Cut 3"');
  await ev('document.querySelector(".cut-name").click()');
  assert.deepEqual([await words('.cut-next'), (await words('.cut-menu .cut-under'))[0]], [['The next cut takes the first one in The lake.'], 'Cut 3, in the film']);
  await ev('document.querySelector(".cut-name").click()');
  await ev('document.querySelectorAll(".cut-choose")[0].click()');
  await wait('document.querySelectorAll(".cut-choose").length === 1');
  await becomes(async () => [wishes(), await rounds(), await words('.cut-chose')], [[], ['false'], ['The next cut keeps the second one.']]);
  await ev('document.querySelector(".cut-choose").click()');
  await wait('document.querySelectorAll(".cut-choose").length === 2');
  await ev('document.querySelectorAll(".cut-choose")[1].click()');
  await wait('document.querySelectorAll(".cut-choose").length === 1');
  await becomes(wishes, [], 'the same press again takes it back');
  await ev('document.querySelectorAll(".ver-open")[1].click()');
  await wait('document.querySelector(".cut-name").innerText === "The lake, the first one"');
  // To and fro at the same moment with one key, from the shot both have. A press on a shot under the strip goes to it.
  const moment = () => ev('const v = document.querySelector(".cut video"); return [document.querySelector(".cut-name").innerText, v.currentTime]');
  const stands = (name) => wait(`document.querySelector(".cut-name").innerText === "${name}" && document.querySelector(".cut video").paused && document.querySelector(".cut video").readyState > 1 && !document.querySelector(".cut video").seeking`);
  const under = async (share) => {
    await ev(`const r = document.querySelector(".cut-branch-row").getBoundingClientRect(); document.querySelector(".cut-branch .cut-bar").dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 1, clientX: r.left + r.width * ${share} }))`);
    await key(' ');
    await stands('The lake, the first one');
    return (await moment())[1];
  };
  const [first, second] = [await under(0.25), await under(0.75)];
  assert.ok(first < 3 && second > 3, `${first}, ${second}`);
  const both = await ev('return [...document.querySelectorAll(".cut-branch .cut-frame")].findIndex((x) => x.matches(".same"))');
  const there = await under(both ? 0.75 : 0.25);
  await key('c');
  await stands('Cut 3');
  assert.ok(Math.abs((await moment())[1] - (there - (both ? 2 : 0))) < 0.2, `${await moment()} for ${there}`);
  await key('c');
  await stands('The lake, the first one');
  assert.ok(Math.abs((await moment())[1] - there) < 0.2, `${await moment()} for ${there}`);
  // Back by the film's own row, which plays the part as the film has it.
  await ev('document.querySelector(".ver-open").click()');
  await wait('document.querySelector(".cut-name").innerText === "Cut 3"');
  await key(' ');

  // A shot of a version no cut has had is liked there, and stands there alone: no cut has lost it.
  const { asset } = d.store.db.prepare("SELECT asset FROM asset_paths WHERE project = 'made' AND path = ?").get(clip.indigo);
  const slow = await tool(d, d.leadToken, 'propose', { project: 'made', branches: [{ scene: 'The lake', label: 'A slow lake', rationale: 'It ends on the water.', ranges: [{ asset: lake.asset, in: 3, out: 5 }, { asset, in: 0, out: 1 }] }] });
  assert.equal(slow.status, 201, slow.text);
  const [branch] = slow.json.records.branches;
  await wait(`!!document.querySelector(".vers [data-version='made:${branch}']")`);
  const playSlow = async () => {
    await ev(`document.querySelector("[data-tab=versions]").click(); document.querySelector(".vers [data-version='made:${branch}'] .ver-open").click(); document.querySelector("[data-tab=comments]").click()`);
    await waitFor(async () => { const v = await film0(); return v.stopped && v.at > 2.5; }, { timeoutMs: 40000 });
  };
  // An address of it, as an agent gives it, opens it here, in the place of its part.
  await ev(`document.querySelector("[data-tab=comments]").click(); location.hash = '#/see/${branch}'`);
  await waitFor(async () => (await ev('return document.querySelector(".cut-name")?.innerText')) === 'The lake, A slow lake', { timeoutMs: 40000 });
  await wait(`!!document.querySelector(".vers .ver.now[data-version='made:${branch}']") && !!document.querySelector(".cut-branch")`);
  await waitFor(async () => { const v = await film0(); return v.stopped && v.at > 2.5; }, { timeoutMs: 40000 });
  await key('Escape');
  await wait('document.querySelector(".cut-name").innerText === "Cut 3"');
  await playSlow();
  await liked(false);
  await ev('document.querySelector("[data-act=like]").click()');
  await liked(true);
  assert.deepEqual(await comments(), ['0:02 +']);
  const last = keptShots(d.store, 'made').at(-1);
  assert.deepEqual([last.asset, last.in_s, last.out_s, last.liked_in], [asset, 0, 1, { version: branch, shot: 2 }]);
  await key('Escape');
  await wait('document.querySelector(".cut-name").innerText === "Cut 3"');
  assert.deepEqual(await comments(), ['Missing, was at 0:03 in cut 2 +']);
  const next = await buildKitPreview(film, { name: 'cut-4', store: d.store, project: 'made' });
  assert.deepEqual([next.kept_shots.lost.length, next.kept_shots.not_yet.map((x) => [x.id, x.state, x.liked_in])], [1, [[last.id, 'gone', { version: branch, shot: 2, label: 'A slow lake', part: 'The lake' }]]]);
  assert.match(next.line, new RegExp(`It loses a shot the owner keeps\\. Gone, .* Liked, and not in this cut: shot 2 of A slow lake \\(${branch}\\), a version of The lake\\. They want it in a coming cut\\.`));
  await playSlow();
  await key('l');
  await liked(false);
  await becomes(async () => [await comments(), keptShots(d.store, 'made').length], [[], 1]);
  await key('Escape');
  await wait('document.querySelector(".cut-name").innerText === "Cut 3"');

  // The sound, how fast and the full screen, by press and by key; they stay for the next one that plays.
  const signs = () => ev('return [...document.querySelectorAll(".cut-control:not([data-speed]), [data-speed].on")].map((x) => x.getAttribute("aria-label"))');
  const press = (id) => ev(`document.querySelector('[data-control=${id}]').click()`);
  // At rest four of them are seen. The speeds come out of the speed when it is pressed, how loud out of the sound when
  // it is pointed at.
  const seen = () => ev('return [...document.querySelectorAll(".cut-control")].filter((x) => getComputedStyle(x).visibility === "visible").length');
  const loud = () => ev('return document.querySelector(".cut-loud").getBoundingClientRect().width');
  assert.deepEqual([await seen(), await loud()], [4, 0]);
  const over = JSON.parse(await ev('const r = document.querySelector("[data-control=sound]").getBoundingClientRect(); return JSON.stringify([r.x + 20, r.y + 20])'));
  await tab.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: over[0], y: over[1] });
  await waitFor(async () => (await loud()) > 80);
  await press('speed][data-speed="1"');
  await wait('[...document.querySelectorAll("[data-speed]")].every((x) => getComputedStyle(x).visibility === "visible")');
  await press('speed][data-speed="1.5"');
  await waitFor(async () => (await seen()) === 4);
  await key('m');
  assert.deepEqual([(await film0()).speed, (await film0()).off, await signs()], [1.5, true, ['Play', 'Unmute', 'Speed 1.5x', 'Full Screen']]);
  await key('m');
  await ev('const x = document.querySelector(".cut-slide.loud"); x.value = "300"; x.dispatchEvent(new Event("input", { bubbles: true }))');
  await open();
  assert.deepEqual([(await film0()).speed, (await film0()).off, (await film0()).loud], [1.5, false, 0.3]);
  await key('f');
  await wait('!!document.fullscreenElement');
  await key('f');
  await wait('!document.fullscreenElement');

  // The one it lost goes to where it was.
  await ev('document.querySelector(".cut-comment").click()');
  await wait('document.querySelector(".cut-name").innerText === "Cut 2" && document.querySelector("[data-act=like]")?.getAttribute("aria-pressed") === "true"');

  // The same on a phone, one under another, nothing wider than it; its pages are along the foot.
  // In a low window too the list opens on the version in hand.
  await size(1440, 520);
  await open();
  await wait('!!document.querySelector("[data-tab=versions]")');
  await panel('versions');
  await wait('document.querySelectorAll(".vers [data-version]").length === 2');
  await ev('document.querySelectorAll(".ver-open")[1].click()');
  await wait('document.querySelector(".cut-name").innerText === "Morning, the first one"');
  await panel('comments');
  await wait('!document.querySelector(".vers")');
  await panel('versions');
  const outOfView = await ev('const list = document.querySelector(".vers"); return Math.round(list.querySelector(".ver.now").getBoundingClientRect().bottom - list.getBoundingClientRect().bottom)');
  assert.ok(outOfView <= 0, `${outOfView} px of it are out of view`);
  await panel('comments');
  await size(390, 844, true);
  await open();
  assert.equal(await ev('return document.documentElement.scrollWidth <= innerWidth'), true);
  assert.deepEqual(await ev('return [...document.querySelectorAll(".phone-dock button")].map((b) => b.dataset.dockView)'), ['story', 'film', 'footage', 'settings']);
  await ev('document.querySelector(".cut-comment").click()');
  await liked(true);
  await ev('document.querySelector("[data-act=like]").click()');
  await liked(false);
  await becomes(() => keptShots(d.store, 'made').length, 0);
  await open();
  assert.deepEqual(await comments(), []);
  // The field stands at the foot, over the pages, whatever is scrolled.
  assert.ok(await ev('const r = document.querySelector(".cut-field").getBoundingClientRect(); return r.bottom < innerHeight - 48 && r.bottom > innerHeight - 80'));
  await panel('versions');
  await wait('document.querySelectorAll(".vers [data-version]").length === 2');
  await ev('document.querySelectorAll(".ver-open")[1].click()');
  await wait('document.querySelector(".cut-name").innerText === "Morning, the first one"');
  assert.equal(await ev('return document.querySelector(".cut-now").hidden'), true);
  // While it plays, the first touch of the picture brings up what stands on it and stops nothing; the next press is of it.
  await tab.send('Emulation.setTouchEmulationEnabled', { enabled: true });
  await ev('document.querySelector(".cut-player").classList.remove("awake"); document.querySelector(".cut video").playbackRate = 0.1; document.querySelector(".cut-picture").scrollIntoView({ block: "nearest" })');
  const touch = async (sel) => {
    const [x, y] = await ev(`const r = document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]`);
    await tab.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
    await tab.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  };
  const upNow = () => ev('return [document.querySelector(".cut-player").classList.contains("awake"), document.querySelector(".cut video").paused, getComputedStyle(document.querySelector(".cut-flip")).opacity]');
  await ev('const v = document.querySelector(".cut video"); if (v.paused) await v.play()');
  await waitFor(async () => (await upNow())[2] === '0');
  await touch('.cut-picture');
  await waitFor(async () => String(await upNow()) === 'true,false,1');
  await touch('.cut-flip');
  await wait('document.querySelector(".cut-name").innerText === "Cut 3"');
  await touch('.cut-flip');
  await wait('document.querySelector(".cut-name").innerText === "Morning, the first one"');
  // However far down the list it is, the version that plays stays in view over the field, with its round.
  await size(390, 700, true);
  await wait('innerHeight === 700');
  const rowInHand = () => ev('document.querySelector(".cut").scrollTop = 0; const at = (x) => document.querySelector(x).getBoundingClientRect(); const place = document.querySelector(".ver:not(.now)").getBoundingClientRect(); return { round: at(".ver.now .cut-choose").bottom, foot: at(".cut-foot").top, place: place.bottom + 30 }');
  const stays = await rowInHand();
  assert.ok(stays.place > stays.foot && stays.round <= stays.foot, JSON.stringify(stays));
  await tab.send('Emulation.setTouchEmulationEnabled', { enabled: false });
  await ev('document.querySelector("[data-act=back]").click()');
  await wait('document.querySelector(".cut-name").innerText === "Cut 3"');
  assert.equal(await ev('return document.documentElement.scrollWidth <= innerWidth'), true);

  // A cut that comes with the version he has in hand takes its place, at the same moment. One that comes while he is
  // anywhere else in the film says in one line that it is here, and a press goes to it.
  await size(1280, 800);
  await open();
  await panel('versions');
  await ev('[...document.querySelectorAll(".cut-part-name")].find((x) => x.innerText.startsWith("The lake")).click()');
  await wait('!!document.querySelector(".vers [data-version=\'cut:cut-2\']")');
  await ev('document.querySelector(".vers [data-version=\'cut:cut-2\'] .ver-open").click()');
  const held = await under(0.75);
  write('The lake', [['maroon', 1, 3], ['darkgreen', 0, 2]]);
  sendByKit('cut-4', 'The longer lake is back.');
  await stands('Cut 4');
  assert.deepEqual(await words('.cut-chose'), []);
  assert.ok(Math.abs((await moment())[1] - held) < 0.2, `${await moment()} for ${held}`);
  write('Evening', [['indigo', 2, 3]]);
  sendByKit('cut-5', 'The evening is shorter.');
  await wait('!!document.querySelector("[data-act=newer]")');
  assert.deepEqual([(await moment())[0], await words('.cut-chose')], ['Cut 4', ['Cut 5 is here']]);
  assert.match(await ev('return document.querySelector(".cut-strip .cut-now").getAttribute("style")') ?? '', /translateX\([1-9]/, 'the line stays where he is');
  await ev('document.querySelector("[data-act=newer]").click()');
  await wait('document.querySelector(".cut-name").innerText === "Cut 5" && !document.querySelector(".cut-chose")');
  await stands('Cut 5');
  assert.ok(Math.abs((await moment())[1] - held) < 0.2, `the same part and moment: ${await moment()} for ${held}`);
  assert.deepEqual(errors, []);
});
