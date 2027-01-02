// The page Taste (src/board/taste.js) as a person uses it: what they like and what they turned down over all their films, the place in hand
// playing with what happens in it, and each press they have there: the sentence in their own words, for all their films or this one alone, a
// rule or none, taken away and back again. Two made-up films with a movie of their own each. CUT0_TASTE_PAGE_SHOTS names a folder for pictures.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { CHROME, launchChrome } from './cdp.mjs';
import { boardGet, ownerPost, startTestDaemon, waitFor } from './helpers.mjs';
import { clipId, listFilm } from './list-film.mjs';
import { openPage, pause } from './next-page.mjs';
import { keptForAll } from '../src/loved.mjs';
import { allWays } from '../src/place-pages.mjs';
import { agentActor } from '../src/store.mjs';

const skip = process.env.CUT0_TEST_CHROME === '0' ? 'CUT0_TEST_CHROME=0' : !fs.existsSync(CHROME) && 'Google Chrome is not installed';
const AGENT = agentActor('harbour-edit');
const CUT = { Start: { shots: [['a', 0, 10], ['b', 0, 10]] }, Town: { shots: [['c', 0, 20], ['d', 0, 20]] }, Night: { shots: [['e', 0, 20], ['f', 0, 20]] }, Home: { shots: [['g', 0, 10], ['h', 0, 10]] } };
const SEEN = ['testsrc', 'smptehdbars', 'rgbtestsrc', 'pal100bars', 'testsrc2', 'yuvtestsrc'];
const WORKS = 'The radio is heard before anything is seen, so the picture answers a question';
const NOWHERE = 'Nothing before the cut leads to what comes after it';

// Two minutes, a picture of its own every twenty seconds and a tone from the second one on.
function movie(to) {
  const inputs = SEEN.flatMap((c) => ['-f', 'lavfi', '-t', '20', '-i', `${c}=s=640x360:r=24`]);
  execFileSync('ffmpeg', ['-nostdin', '-v', 'error', '-y', ...inputs, '-f', 'lavfi', '-i', 'aevalsrc=if(gte(t\\,6)\\,0.3*sin(1800*t)\\,0):s=48000:d=120', '-filter_complex', `${SEEN.map((_, i) => `[${i}]format=yuv420p,setsar=1[v${i}]`).join(';')};${SEEN.map((_, i) => `[v${i}]`).join('')}concat=n=${SEEN.length}:v=1:a=0[v]`, '-map', '[v]', '-map', `${SEEN.length}:a`, '-c:v', 'libx264', '-preset', 'ultrafast', '-g', '24', '-c:a', 'aac', to]);
}
// What the page shows: its groups, the ways in the middle, and what stands at the right.
const SHOWN = `const text = (e) => e?.textContent.replace(/\\s+/g, ' ').trim() ?? null; const all = (s, f = text) => [...document.querySelectorAll(s)].map(f);
  return { rows: all('.taste-page [data-row]', (e) => e.dataset.row + ' ' + (/\\d+$/.exec(text(e))?.[0] ?? '')), heads: all('.ts-mid .ts-kind'), works: all('.ts-way .ts-works'), places: all('.ts-place', (e) => text(e.querySelector('.ts-name')) + ', ' + text(e.querySelector('.ts-of')) + (e.classList.contains('on') ? ' *' : '')), quotes: all('.ts-mid .ts-quote'),
    title: text(document.querySelector('.ts-title')), film: text(document.querySelector('.ts-film')), why: text(document.querySelector('.ts-why')), said: all('.ts-said'), steps: all('.ts-step'), facts: all('.ts-facts dt'), on: all('.ts-opt.on'), acts: all('.ts-detail .ts-act'),
    cmds: all('.taste-page .frame-command'), line: text(document.querySelector('.taste-page .pg-said')), views: all('.taste-page .frame-view'), here: text(document.querySelector('.taste-page .frame-view[aria-current], .taste-page .frame-view.here')) };`;

// The page in a browser, and what a person does on it: open() goes to Taste from the film.
async function pageOf(t, d) {
  const chrome = await launchChrome();
  t.after(() => chrome.close());
  const p = await openPage(chrome, d.bootstrap.replace('/#', '/?project=harbour#'), { width: 1440, height: 900, hash: '', pictures: false, shots: process.env.CUT0_TASTE_PAGE_SHOTS ?? null });
  const shown = () => p.ev(SHOWN);
  const until = async (what, f, ms = 20000) => { const from = Date.now(); for (;;) { const s = await shown().catch(() => null); if (s && f(s)) return s; if (Date.now() - from > ms) { await p.shot('failed'); assert.fail(`${what}: ${JSON.stringify(s)} ${p.errors.join(' | ')}`); } await pause(60); } };
  const press = (what, settle = 150) => p.pressOn(`[...document.querySelectorAll('.taste-page .taste button')].find((b) => b.offsetParent && (b.textContent.trim() === ${JSON.stringify(what)} || b.getAttribute('aria-label') === ${JSON.stringify(what)}))`, settle);
  const film = "[...document.querySelectorAll('.tab-all .tab-go')].filter((e) => e.offsetParent).at(-1)";
  await p.wait("return document.querySelector('.tab-all .tab-go')");
  const open = async () => {
    await p.pressOn(film, 300);
    await p.pressOn("[...document.querySelectorAll('.frame-view')].filter((e) => e.offsetParent).find((e) => /taste/i.test(e.textContent))", 0);
  };
  return { p, shown, until, press, open };
}

test('what they like and what they turned down over all their films, and what they can do with each', { timeout: 400000, skip }, async (t) => {
  const d = await startTestDaemon('taste-page', { workFolders: false, claudeCode: false, fcpWatch: false, placesMs: 50 });
  t.after(() => d.stop());
  const one = listFilm(t, { name: 'taste-page', project: 'harbour', title: 'The Harbour', store: d.store });
  const two = listFilm(t, { name: 'taste-page-two', project: 'island', title: 'The Island', store: d.store });
  movie(path.join(one.root, 'renders/cut-1.mp4'));
  fs.copyFileSync(path.join(one.root, 'renders/cut-1.mp4'), path.join(two.root, 'renders/cut-1.mp4'));
  for (const film of [one, two]) film.send('cut-1', CUT);
  const say = (film, v) => film.relay(v).items[0].id;
  const write = (film, reason, place, more = {}) => d.store.addLevel(AGENT, 'reference', { project: film.project, level: 'work', reason, ai_made: false, place, ...more }).id;
  const love = say(one, { version: 'cut-1', t: '0:02 to 0:12', verdict: 'yes', text: 'I love how the radio opens it' });
  const radio = write(one, WORKS, { name: 'The Radio', cut: 'cut-1', from: 2, to: 12, said: [love], steps: [{ t: 2, what: 'Only the radio is heard' }, { t: 6, what: 'The camera comes closer' }], made: { with: 'Blender' } });
  // They keep it for all their films, and the ending of the other one is built like it.
  await ownerPost(d, 'keep_for_all', { project: 'harbour', place: radio });
  const [{ id: kept }] = keptForAll(d.store);
  const light = say(two, { version: 'cut-1', t: '1:50 to 2:00', verdict: 'yes', text: 'I love this ending so much' });
  write(two, 'The light hums before it is seen', { name: 'The Lighthouse', cut: 'cut-1', from: 110, to: 120, said: [light], like: kept });
  const noes = [say(one, { version: 'cut-1', t: 61, verdict: 'no', text: 'the night comes out of nowhere' }), ...['suddenly there is a boat', 'no reason at all to go to the market'].map((text) => say(one, { verdict: 'no', text, topics: ['transition'] }))];
  write(one, NOWHERE, { said: noes });
  say(one, { verdict: 'no', text: 'that ending is about nobody', topics: ['ending'] });
  await waitFor(() => allWays(d.store).liked[0].places.every((p) => p.copy), { timeoutMs: 120000 });

  const { p, shown, until, press, open } = await pageOf(t, d);
  const way = () => allWays(d.store).liked[0];

  await t.test('each way of telling a story stands once, with what makes it work and every place of it, and the first is in hand', async () => {
    await open();
    const s = await until('the places', (x) => x.places.length === 2);
    await p.wait("return document.querySelectorAll('.ts-pic img').length === 2");
    assert.deepEqual([s.views, s.here], [['Films', 'Taste'], 'Taste']);
    assert.deepEqual(s.rows, ['liked:all 1', 'liked:opening 1', 'liked:ending 1']);
    assert.deepEqual([s.works, s.places, s.heads], [[WORKS], ['The Radio, The Harbour *', 'The Lighthouse, The Island'], ['Openings']]);
    assert.deepEqual([s.title, s.film, s.why, s.facts, s.on], ['The Radio', 'The Harbour \u00b7 0:02 to 0:12', `${WORKS}Read by an agentCorrect`, ['Made With', 'Use In'], ['All Films']]);
    assert.ok(s.said.length === 1 && s.said[0].startsWith('\u201cI love how the radio opens it\u201d'));
    assert.deepEqual(s.steps, ['0:00Only the radio is heard', '0:04The camera comes closer']);
    await p.shot('liked');
  });

  await t.test('it moves without its sound until it is pressed, and a picture of what happens in it plays from there', async () => {
    const video = () => p.ev("const v = document.querySelector('.ts-video'); return { muted: v.muted, paused: v.paused, t: v.currentTime, long: v.duration }");
    await p.wait("const v = document.querySelector('.ts-video'); return v && !v.paused && v.currentTime > 0");
    assert.deepEqual([(await video()).muted, Math.round((await video()).long)], [true, 10]);
    await p.press('.ts-step[data-t="4"]', 300);
    let v = await video();
    assert.ok(!v.muted && v.t >= 4 && v.t < 5.5, JSON.stringify(v));
    await p.wait("return document.querySelector('.ts-step.now')?.dataset.t === '4'");
    await p.key('Space');
    v = await video();
    assert.ok(v.paused && !v.muted);
    await p.key('Right');
    const s = await until('the next one', (x) => x.title === 'The Lighthouse');
    assert.deepEqual([s.places, s.film, s.why], [['The Radio, The Harbour', 'The Lighthouse, The Island *'], 'The Island \u00b7 1:50 to 2:00', 'The light hums before it is seenRead by an agentCorrect']);
    await p.key('Left');
    await until('back', (x) => x.title === 'The Radio');
  });

  await t.test('what makes it work is told in their own words once they write them, and as it was when they take them back', async () => {
    await press('Correct');
    assert.equal(await p.ev("return document.activeElement.value"), WORKS);
    await p.ev("document.activeElement.select()");
    await p.type('You want to know where the sound comes from');
    await p.key('Return');
    const s = await until('their words', (x) => x.why?.includes('Your words'));
    assert.deepEqual([s.why, s.works], ['You want to know where the sound comes fromYour wordsCorrect', ['You want to know where the sound comes from']]);
    assert.deepEqual([way().works.by, keptForAll(d.store).map((x) => x.id)], ['them', [kept]], 'and nothing else is decided by it');
    await press('Correct');
    await p.key('Esc');
    assert.equal((await shown()).why, s.why, 'left as it was');
    await press('Correct');
    await p.ev("const f = document.activeElement; f.value = ''");
    await press('Save');
    await until('the reading again', (x) => x.why === `${WORKS}Read by an agentCorrect`);
  });

  await t.test('all films, this one alone, or neither', async () => {
    await press('The Lighthouse, The Island');
    const light = () => [way().places[1].far, keptForAll(d.store).length];
    await until('nobody asked them', (x) => x.title === 'The Lighthouse' && !x.on.length);
    await press('All Films');
    await until('for all', (x) => x.on.join() === 'All Films');
    assert.deepEqual(light(), ['all', 2]);
    await press('Only The Island');
    await until('here alone', (x) => x.on.join() === 'Only The Island');
    assert.deepEqual(light(), ['this', 1]);
    await press('Only The Island');
    await until('open again', (x) => !x.on.length);
    assert.deepEqual(light(), [null, 1]);
    await press('The Radio, The Harbour');
    await until('the first one', (x) => x.title === 'The Radio');
  });

  await t.test('what goes can be brought back for a few seconds, and is taken back for good when they leave', async () => {
    await press('Remove');
    let s = await until('it is away', (x) => x.places.length === 1);
    assert.deepEqual([s.line, s.cmds[0], s.title], ['Removed The Radio.', 'UUndo', 'The Lighthouse']);
    await p.key('u');
    s = await until('it is there again', (x) => x.places.length === 2);
    assert.deepEqual([s.title, way().places.length], ['The Radio', 2]);
  });

  await t.test('what they turned down stands by its reason, with how often, and is a rule where they say so', async () => {
    await p.press('.taste-page [data-section="turned_down"]', 200);
    const s = await until('the noes', (x) => x.works[0] === `${NOWHERE}3 times`);
    assert.deepEqual([s.places, s.quotes], [['Change, The Harbour *'], ['\u201cthat ending is about nobody\u201d']]);
    assert.deepEqual([s.why, s.facts, s.on], [`${NOWHERE}Read by an agentCorrect`, ['Avoid In'], []]);
    await p.shot('turned-down');
    await press('Only The Harbour');
    await until('a rule of this film', (x) => x.on.join() === 'Only The Harbour');
    await press('All Films');
    await until('a rule of all', (x) => x.on.join() === 'All Films');
    const { rule } = allWays(d.store).turned_down[0];
    assert.deepEqual([rule.level, rule.text], ['person', `No change like this: ${NOWHERE}`]);
    await press('All Films');
    await until('none', (x) => !x.on.length);
    assert.equal(allWays(d.store).turned_down[0].rule.id, null);
  });

  await t.test('what they say meanwhile is there by itself, and the name of a film leads to it', async () => {
    say(one, { version: 'cut-1', t: 62, verdict: 'no', text: 'and again there is no reason for the night' });
    await until('the new word', (x) => x.works[0] === `${NOWHERE}4 times` && x.said.length === 2);
    await p.press('.taste-page [data-section="liked"]', 200);
    await until('the ones they like', (x) => x.places.length === 2);
    await press('The Lighthouse, The Island');
    await until('the other film in hand', (x) => x.title === 'The Lighthouse');
    // On the way out of the page what was taken away is sent.
    await press('Remove');
    await until('away', (x) => x.places.length === 1);
    await p.press('.ts-film', 0);
    await p.wait("return !document.querySelector('.taste-page') && location.search.includes('project=harbour')");
    await waitFor(() => way().places.length === 1);
    assert.deepEqual(way().places.map((x) => x.name), ['The Radio']);
  });

  await t.test('on a phone it is behind the heading of their films: the list, then one of it', async () => {
    await p.tab.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
    await pause(400);
    await p.pressOn("[...document.querySelectorAll('.film-name')].filter((e) => e.offsetParent).at(-1)", 400);
    await p.wait("return document.querySelector('.films-taste')?.offsetParent").catch(async (e) => { await p.shot('failed'); throw e; });
    await p.pressOn("document.querySelector('.films-taste')", 0);
    await p.wait("return [...document.querySelectorAll('.taste-page .ts-place img')].some((e) => e.offsetParent)");
    await pause(300);
    await p.shot('phone-list');
    assert.equal(await p.ev("return [...document.querySelectorAll('.ts-detail')].some((e) => e.offsetParent && getComputedStyle(e).visibility !== 'hidden')"), false);
    await p.pressOn("document.querySelector('.taste-page .ts-place')", 400);
    await p.wait("const e = document.querySelector('.ts-detail'); return e?.offsetParent && e.getBoundingClientRect().left >= 0 && e.getBoundingClientRect().right <= innerWidth + 8");
    await p.shot('phone-one');
    await p.press('.taste-page .pg-at', 400);
    await p.wait("return document.querySelector('.taste-page .ts-place')?.offsetParent");
  });
  assert.deepEqual(p.errors, []);
});

test('a shot they keep for all their films without a word, and a reason read in words that are of no place', { timeout: 200000, skip }, async (t) => {
  const d = await startTestDaemon('taste-page-bare', { workFolders: false, claudeCode: false, fcpWatch: false, placesMs: 50 });
  t.after(() => d.stop());
  const one = listFilm(t, { name: 'taste-page-bare', project: 'harbour', title: 'The Harbour', store: d.store });
  one.send('cut-1', CUT);
  await ownerPost(d, 'keep', { project: 'harbour', asset: clipId('d'), in: 0, out: 10 });
  const [shot] = (await boardGet(d, '/api/board/film-cut?project=harbour')).json.cut.kept;
  await ownerPost(d, 'keep_for_all', { project: 'harbour', kept: shot.id });
  const said = ['I love when things match the beat', 'I like that the steps match the beat'].map((text) => one.relay({ verdict: 'yes', text, topics: ['opening'] }).items[0].id);
  const BEAT = 'What is seen moves on the beat';
  d.store.addLevel(AGENT, 'reference', { project: 'harbour', level: 'work', reason: BEAT, ai_made: false, place: { said } });
  const { p, until, press, open } = await pageOf(t, d);
  await open();
  let s = await until('both', (x) => x.rows.includes('liked:all 2') && x.title);
  assert.deepEqual([s.works, s.places], [[BEAT], ['Moment, The Harbour']], 'the shot has no heading: nothing was said of it');
  assert.deepEqual([s.title, s.film, s.why, s.said.length, s.facts], ['Opening', 'The Harbour', `${BEAT}Read by an agentCorrect`, 2, []]);
  await p.shot('bare');
  await press('Correct');
  await p.ev('document.activeElement.select()');
  await p.type('It is fun when the picture dances');
  await p.key('Return');
  s = await until('their words', (x) => x.why?.includes('Your words'));
  assert.equal(s.why, 'It is fun when the picture dancesYour wordsCorrect');
  // Said better, that takes the place of it, and an empty field takes it back: no two of them stand.
  const standing = () => d.store.listPrecedents({ project: 'harbour', status: 'standing', kind: ['note'] }).filter((x) => x.origin?.startsWith('works:')).map((x) => x.words.text);
  await press('Correct');
  await p.ev('document.activeElement.select()');
  await p.type('The picture dances');
  await p.key('Return');
  await until('said better', (x) => x.why === 'The picture dancesYour wordsCorrect');
  assert.deepEqual(standing(), ['The picture dances']);
  await press('Correct');
  await p.ev("const f = document.activeElement; f.value = ''");
  await press('Save');
  await until('the reading again', (x) => x.why === `${BEAT}Read by an agentCorrect`);
  assert.deepEqual(standing(), []);
  await press('Moment, The Harbour');
  s = await until('the shot', (x) => x.title === 'Moment');
  assert.deepEqual([s.why, s.said, s.on], ['Add Reason', [], ['All Films']]);
  await press('Remove');
  await until('away', (x) => !x.places.length && x.line === 'Removed Moment.');
  await p.key('u');
  await until('there again, and in hand', (x) => x.places.length === 1 && x.title === 'Moment');
  await press('Only The Harbour');
  // Of this film alone it is a shot they keep there, and nothing they said: it stands with the film, and here no more.
  await until('for this film alone', (x) => !x.places.length && x.title === 'Opening');
  assert.deepEqual([keptForAll(d.store).length, (await boardGet(d, '/api/board/film-cut?project=harbour')).json.cut.kept.map((x) => x.id)], [0, [shot.id]]);
  assert.deepEqual(p.errors, []);
});
