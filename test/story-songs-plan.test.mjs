// Phase 2 proof: Story & Songs First workflow gate.
// Verifies full lifecycle:
//   1) Proposing cuts before agreeing on Story & Songs returns a soft advisory (never blocks).
//   2) Agent proposes a Story & Songs plan linked to an analyzed cut0 song map (zero lyrics).
//   3) Plan surfaces at the top of session_brief, cut0://story/<project>, and cut0://story-plan/<project>.
//   4) Owner confirms the plan on the Film page at desktop (1280x800) and phone (390x844).
//   5) Once confirmed, agents cannot overwrite the owner's plan, and subsequent cuts carry no missing-plan advisory.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { boardGet, makeMedia, ownerPost, startTestDaemon, tool, waitFor } from './helpers.mjs';
import { tempDir } from './temp-folder.mjs';
import { CHROME, launchChrome } from './cdp.mjs';
import { DAEMON, extractorActor } from '../src/store.mjs';
import { SCOPES } from '../src/door.mjs';

const skip = fs.existsSync(CHROME) && process.env.CUT0_TEST_CHROME !== '0' ? false : 'needs Google Chrome';

// A film with one song that was listened to, whose file is called `file`, and its Film page, which has its story to write, in a tab.
async function storyPage(t, name, { file = 'tone.wav', title = 'Next Film' } = {}) {
  const dir = tempDir(`cut0-${name}-`);
  const media = path.join(dir, 'media');
  fs.mkdirSync(media, { recursive: true });
  await makeMedia(media, ['tone.wav']);
  if (file !== 'tone.wav') fs.renameSync(path.join(media, 'tone.wav'), path.join(media, file));
  const d = await startTestDaemon(name, { dataDir: path.join(dir, 'data'), keyDir: path.join(dir, 'keys'), footage: [media], pollMs: 100 });
  t.after(() => d.stop());
  const { store } = d;
  assert.equal((await tool(d, d.leadToken, 'ingest', { project: 'next-film', folder: media, title })).status, 200);
  await waitFor(() => store.listAssets('next-film').length === 1, 10000);
  const song = store.listAssets('next-film')[0].id;
  await waitFor(() => !store.db.prepare("SELECT 1 FROM jobs WHERE ref = ? AND kind IN ('music','sound') AND status IN ('queued','running')").get(song), 15000);
  store.observe(store.startRun(extractorActor('music'), 'next-film', { asset: song }), [{ name: 'music.tempo', value: { bpm: 124, meter: 4, confidence: 0.94 } }]);
  assert.equal((await ownerPost(d, 'scene', { project: 'next-film', action: 'add', name: 'Opening' })).status, 201);
  const c = await launchChrome();
  t.after(() => c.close());
  let known = false;
  // The page at a window of this size, once the plan has been read.
  const open = async (width, height) => {
    const tab = await c.tab();
    await tab.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: width < 720 });
    const wait = (js) => waitFor(() => tab.evaluate(js).catch(() => null), { timeoutMs: 15000, everyMs: 100 });
    if (!known) { await tab.navigate(d.bootstrap); await wait('!!document.querySelector(".frame-title")'); known = true; }
    await tab.navigate(`${new URL(d.bootstrap).origin}/?project=next-film&view=story-plan`);
    await wait('!!document.querySelector(".before .line-field")');
    return { ev: (js) => tab.evaluate(js), wait };
  };
  return { d, song, open };
}

test('nothing in the story stands on anything else, on a phone and on a wide screen', { skip }, async (t) => {
  const { d, song, open } = await storyPage(t, 'plan-room', { title: 'A Weekend by the Harbour' });
  assert.equal((await ownerPost(d, 'story_plan', { project: 'next-film', premise: 'A weekend by the harbour.', parts: [{ name: 'Opening' }, { name: 'Night' }], songs: [{ asset: song, title: 'Evening' }] })).status, 201);
  for (const [w, high] of [[390, 844], [430, 932], [1440, 900]]) {
    const page = await open(w, high);
    // Every word and field that shows, against every other that it is not inside of.
    const on = await page.ev(`(() => {
      const all = [...document.querySelectorAll('.cut.before *')].filter((e) => e.checkVisibility({ visibilityProperty: true }) && !e.closest('select') && e.getBoundingClientRect().width && (e.matches('input, textarea, button') || [...e.childNodes].some((n) => n.nodeType === 3 && n.data.trim()))).map((e) => ({ e, r: e.getBoundingClientRect() }));
      const cut = (e) => { const p = e.closest('.frame-line-left'); return p && e.getBoundingClientRect().top >= p.getBoundingClientRect().bottom; };
      const say = (e) => (e.textContent || e.placeholder || e.getAttribute('aria-label') || e.className).slice(0, 30);
      const out = all.length > 12 ? [] : ['the page is empty'];
      for (const [i, a] of all.entries()) for (const b of all.slice(i + 1)) {
        if (a.e.contains(b.e) || b.e.contains(a.e) || cut(a.e) || cut(b.e)) continue;
        if (Math.min(a.r.right, b.r.right) - Math.max(a.r.left, b.r.left) > 0.5 && Math.min(a.r.bottom, b.r.bottom) - Math.max(a.r.top, b.r.top) > 0.5) out.push(say(a.e) + ' on ' + say(b.e));
      }
      return out;
    })()`);
    assert.deepEqual(on, [], `${w} wide`);
    assert.ok(await page.ev('document.documentElement.scrollWidth <= innerWidth'), `${w} wide`);
  }
});

test('the story shows what the plan says, also after one of its parts is taken out', { skip }, async (t) => {
  const { d, open } = await storyPage(t, 'plan-says');
  assert.equal((await ownerPost(d, 'story_plan', { project: 'next-film', premise: 'A weekend by the harbour.', parts: [{ name: 'Opening', feel: 'Calm' }, { name: 'Night', feel: 'Loud' }] })).status, 201);
  const page = await open(1280, 800);
  const said = () => page.ev('[...document.querySelectorAll(".story-premise .line-field, [data-part] .line-field")].map((e) => e.value)');
  await page.wait('document.querySelectorAll("[data-part]").length === 2');
  assert.deepEqual(await said(), ['A weekend by the harbour.', 'Opening', '', 'Calm', 'Night', '', 'Loud']);
  await page.ev('document.querySelector("[data-part] .line-out").click()');
  assert.deepEqual(await said(), ['A weekend by the harbour.', 'Night', '', 'Loud']);
  await waitFor(async () => (await boardGet(d, '/api/board/story-plan?project=next-film')).json.plan.parts.length === 1);
});

test('the story calls a song by its name, and never shows its id', { skip }, async (t) => {
  const { d, song, open } = await storyPage(t, 'plan-names', { file: 'Harbour Lights.wav' });
  const { store } = d;
  // A song that nothing gave a name, and a plan from when the id stood in the title's place.
  const bare = `a${'5'.repeat(16)}`;
  store.recordAsset(extractorActor('fcp'), 'next-film', { id: bare, path: 'fcp://event/5', type: 'audio', probe: { duration: 185, sound: true } });
  store.observe(store.startRun(extractorActor('music'), 'next-film', { asset: bare }), [{ name: 'music.tempo', value: { bpm: 90, meter: 4, confidence: 0.9 } }]);
  assert.equal((await ownerPost(d, 'story_plan', { project: 'next-film', premise: 'A weekend.', songs: [{ asset: song, title: song }, { asset: song, title: 'Evening' }, { asset: bare }] })).status, 201);
  const page = await open(1280, 800);
  const songs = () => page.ev('[...document.querySelectorAll("[data-song]")].map((r) => [r.querySelector("textarea").value, r.querySelector(".line-facts")?.textContent ?? null])');
  const words = () => page.ev('document.querySelector(".cut.before").innerText + [...document.querySelectorAll(".cut.before :is(textarea, select)")].map((e) => e.value).join(" ")');
  await page.wait('document.querySelectorAll("[data-song]").length === 3');
  assert.deepEqual((await songs()).map(([title, about]) => [title, about.replace(/\d+:\d\d, /, '')]), [['Harbour Lights', '124 BPM'], ['Evening', 'Harbour Lights, 124 BPM'], ['', '90 BPM']]);
  assert.doesNotMatch(await words(), /a[0-9a-f]{16}/);

  // Added with a press it keeps its name here. What an agent reads has the id and no file's name.
  await page.ev('for (const b of document.querySelectorAll("[data-song] .line-out")) document.querySelector("[data-song] .line-out").click()');
  await page.ev('document.querySelector(\'[data-line="new:song"]\').focus()');
  assert.deepEqual((await page.ev('[...document.querySelectorAll("[data-add-song]")].map((e) => e.innerText.replace(/\\s+/g, " ").replace(/ \\d+:\\d\\d,/, ""))')).sort(), ['Harbour Lights 124 BPM', 'Untitled 90 BPM']);
  await page.ev(`document.querySelector('[data-add-song="${song}"]').click()`);
  await waitFor(async () => (await boardGet(d, '/api/board/story-plan?project=next-film')).json.plan.songs.length === 1);
  assert.deepEqual((await songs()).map(([title]) => title), ['Harbour Lights']);
  assert.doesNotMatch(await words(), /a[0-9a-f]{16}/);
  const { token } = store.mintToken(DAEMON, { lane: 'editor-1', scopes: SCOPES, project: 'next-film' });
  const read = await tool(d, token, 'read', { uri: 'cut0://story-plan/next-film' });
  assert.equal(read.json.plan.songs[0].asset, song);
  assert.doesNotMatch(read.text, /Harbour Lights/);
  // The name the owner gives it in cut0 goes before its file's.
  assert.equal((await ownerPost(d, 'asset_label', { project: 'next-film', asset: song, label: 'The harbour song' })).status, 201);
  assert.equal((await boardGet(d, '/api/board/story-plan?project=next-film')).json.plan.songs[0].name, 'The harbour song');
});

test('Story & Songs First workflow: advisory -> propose -> owner confirm -> brief/story -> clean cut & review', async (t) => {
  const dir = tempDir('cut0-story-plan-');
  const mediaDir = path.join(dir, 'media');
  fs.mkdirSync(mediaDir, { recursive: true });
  await makeMedia(mediaDir, ['clip2398.mov', 'tone.wav']);
  const d = await startTestDaemon('story-plan', { dataDir: path.join(dir, 'data'), keyDir: path.join(dir, 'keys'), footage: [mediaDir], pollMs: 100 });
  t.after(async () => { await d.stop(); });

  const { store } = d;
  const ing = await tool(d, d.leadToken, 'ingest', { project: 'next-film', folder: mediaDir, title: 'Next Film' });
  assert.equal(ing.status, 200, ing.text);
  await waitFor(() => store.listAssets('next-film').length >= 2, 10000);
  const assets = store.listAssets('next-film');
  const clipA = assets.find((a) => a.type === 'video').id;
  const song1 = assets.find((a) => a.type === 'audio').id;
  await waitFor(() => !store.db.prepare("SELECT 1 FROM jobs WHERE ref = ? AND kind IN ('music','sound') AND status IN ('queued','running')").get(song1), 15000);

  // Record analyzed song map observations (tempo, beats, sections, vocal entries, phrase end; zero lyrics)
  const musicRun = store.startRun(extractorActor('music'), 'next-film', { asset: song1 });
  store.observe(musicRun, [
    { name: 'music.tempo', value: { bpm: 124, meter: 4, confidence: 0.94 } },
    { name: 'music.beats', value: { beats: [0.48, 0.96, 1.44, 1.92, 2.40, 2.88, 3.36, 3.84], downbeats: [0.48, 2.40] } },
    { name: 'music.section', about: { asset: song1, in: '0', out: '30' }, value: { n: 1, level_db: -21, confidence: 0.9 } },
    { name: 'music.section', about: { asset: song1, in: '30', out: '95' }, value: { n: 2, level_db: -12, confidence: 0.9 } },
    { name: 'music.phrase', about: { asset: song1, in: '29.8', out: '30.0' }, value: { label: 'phrase end 1', bar: 16 } },
    { name: 'sound.windows', value: { windows: [{ t: 0, d: 2, speech: 0.05 }, { t: 16, d: 4, speech: 0.72, top: [['Singing', 0.85]] }] } },
  ]);

  const ownerPart = await ownerPost(d, 'scene', { project: 'next-film', action: 'add', name: 'Opening' });
  assert.equal(ownerPart.status, 201);
  const openingId = store.sceneFor('next-film', 'opening').id;

  const { token: agentTok } = store.mintToken(DAEMON, { lane: 'editor-1', scopes: SCOPES, project: 'next-film' });
  const { token: chatTok } = store.mintToken(DAEMON, { lane: 'chat-1', scopes: SCOPES, project: 'next-film' });

  // 1) Proposing a draft cut BEFORE agreeing on Story & Songs succeeds with a non-blocking soft advisory
  const earlyCut = await tool(d, agentTok, 'propose', {
    project: 'next-film',
    branches: [{ scene: openingId, label: 'early-v1', ranges: [{ asset: clipA, in: 0, out: 1 }], rationale: 'The boats before anything is agreed' }],
  });
  assert.equal(earlyCut.status, 201, earlyCut.text);
  assert.equal(earlyCut.json.records.branches.length, 1);
  assert.ok(Array.isArray(earlyCut.json.advisories) && earlyCut.json.advisories.length === 1);
  assert.equal(earlyCut.json.advisories[0].kind, 'story_plan_missing');
  assert.equal(earlyCut.json.advisories[0].blocking, false);
  assert.equal(earlyCut.json.advisories[0].status, 'none');
  assert.match(earlyCut.json.line, /Advisory:/);

  // 2) Lyric guard rejects song lyrics in story_plan
  const lyricBad = await tool(d, agentTok, 'propose', {
    project: 'next-film',
    story_plan: { premise: 'Road trip film', songs: [{ asset: song1, title: 'Track 1', feel: 'verse lyrics here' }] },
  });
  assert.equal(lyricBad.status, 422);

  // 3) Agent proposes a Story & Songs plan linked to the analyzed song map
  const proposed = await tool(d, agentTok, 'propose', {
    project: 'next-film',
    story_plan: {
      premise: 'A two-part road trip film moving from calm morning arrival into an energetic sunset montage.',
      parts: [
        { order: 1, name: 'Opening', role: 'Establish the place and pace', feel: 'Calm, spacious' },
        { order: 2, name: 'Montage', role: 'Build energy into sunset', feel: 'Rhythmic, driving' },
      ],
      songs: [
        { asset: song1, title: 'Opening Track', part: 'Opening', role: 'Main bed', feel: 'Warm build' },
      ],
    },
  });
  assert.equal(proposed.status, 201);
  assert.ok(proposed.json.story_plan_event);

  // Verify cut0://story-plan/<project> returns analyzed song map fields
  const spRead = await tool(d, agentTok, 'read', { uri: 'cut0://story-plan/next-film' });
  assert.equal(spRead.status, 200);
  assert.equal(spRead.json.agreed, false);
  assert.equal(spRead.json.status, 'proposed');
  assert.equal(spRead.json.plan.parts.length, 2);
  assert.equal(spRead.json.plan.songs.length, 1);
  assert.equal(spRead.json.plan.songs[0].map.bpm, 124);
  assert.ok(spRead.json.plan.songs[0].map.real_starts.length >= 1);
  assert.ok(spRead.json.plan.songs[0].map.phrase_ends.length >= 1);
  assert.ok(spRead.json.plan.songs[0].map.vocal_entries.length >= 1);
  // Where the song is big is said against its own quiet, and not by how loud the file is.
  const [song] = (await tool(d, agentTok, 'read', { uri: `cut0://song-maps/next-film/${song1}` })).json.songs;
  assert.deepEqual([song.sections.map((x) => x.kind), song.biggest?.from_s, song.biggest?.over_quietest_db], [['head', 'chorus_or_full'], 30, 9]);

  // Verify cut0://story/<project> surfaces story_plan at the top
  const storyBefore = await tool(d, agentTok, 'read', { uri: 'cut0://story/next-film' });
  assert.equal(storyBefore.status, 200);
  assert.equal(storyBefore.json.story_plan.status, 'proposed');
  assert.equal(storyBefore.json.story_plan.songs[0].map.bpm, 124);

  // Verify session_brief surfaces Story & Songs plan near the top
  const sbBefore = await tool(d, chatTok, 'session_brief', { session: 'sp-before' });
  assert.equal(sbBefore.status, 200);
  const sbLines = sbBefore.json.text.split('\n');
  assert.match(sbLines[1], /Story & songs plan \(proposed, not yet confirmed\)/);

  // 4) Owner confirms the Story & Songs plan on the Film page in Chrome (desktop + phone)
  if (fs.existsSync(CHROME) && process.env.CUT0_TEST_CHROME !== '0') {
    const c = await launchChrome();
    t.after(() => c.close());
    const openTab = async (url, { width, height, mobile = false }) => {
      const tab = await c.tab();
      const errors = [];
      tab.on('Runtime.exceptionThrown', (p) => errors.push(p.exceptionDetails?.exception?.description ?? p.exceptionDetails?.text));
      tab.on('Runtime.consoleAPICalled', (p) => { if (p.type === 'error') errors.push(p.args?.map((a) => a.value ?? a.description).join(' ')); });
      await tab.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: mobile ? 2 : 1, mobile });
      await tab.navigate(url);
      const ev = (js) => tab.evaluate(`(async () => { ${js} })()`);
      const wait = async (js, ms = 15000) => {
        for (let i = 0; i < ms / 100; i++) {
          const v = await ev(js).catch(() => null);
          if (v) return v;
          await new Promise((r) => setTimeout(r, 100));
        }
        throw new Error(`timed out waiting for: ${js}; errors: ${errors.join(' | ')}`);
      };
      return { tab, errors, ev, wait };
    };

    const base = new URL(d.bootstrap).origin;
    const desk = await openTab(d.bootstrap, { width: 1280, height: 800 });
    await desk.wait('return !!document.querySelector(".frame-views")');
    await desk.tab.navigate(`${base}/?project=next-film&view=story-plan`);
    await desk.wait('return document.querySelector(".before-by")?.textContent === "Proposed by Editor 1" || document.querySelector(".before-by")?.textContent');
    assert.match(await desk.ev('return document.querySelector(".before-by").textContent'), /^Proposed by /);
    assert.match(await desk.ev('return document.querySelector(".line-facts").textContent'), /124 BPM/);
    // It is his once he takes it.
    assert.equal(await desk.ev('return document.querySelector(".before-go").textContent'), 'Use this story');
    await desk.ev('document.querySelector(".before-go").click()');
    await desk.wait('return !document.querySelector(".before-by")');
    await waitFor(() => store.db.prepare("SELECT 1 FROM story_plans WHERE status = 'confirmed'").get());
    assert.deepEqual(desk.errors, []);

    const phone = await openTab(`${base}/?project=next-film&view=story-plan`, { width: 390, height: 844, mobile: true });
    await phone.wait('return !!document.querySelector(".before .story-part[data-part]") && document.querySelector(\'[data-dock-view="film"]\').getAttribute("aria-current") === "true"');
    const overflow = await phone.ev('return document.documentElement.scrollWidth - window.innerWidth');
    assert.ok(overflow <= 2, `Expected zero phone overflow, got ${overflow}px`);
    assert.deepEqual(phone.errors, []);
  } else {
    const confirm = await ownerPost(d, 'story_plan', {
      project: 'next-film',
      premise: proposed.json.premise ?? 'A two-part road trip film moving from calm morning arrival into an energetic sunset montage.',
      parts: spRead.json.plan.parts,
      songs: [{ asset: song1, title: 'Opening Track', part: 'Opening', role: 'Main bed', feel: 'Warm build' }],
    });
    assert.equal(confirm.status, 201);
  }

  // 5) Owner confirmation locked against agent overwrite
  const overwrite = await tool(d, agentTok, 'propose', {
    project: 'next-film',
    story_plan: { premise: 'Agent tries to replace confirmed plan' },
  });
  assert.equal(overwrite.status, 422);

  // 6) session_brief and cut0://story/<project> now reflect agreed status
  const sbAfter = await tool(d, chatTok, 'session_brief', { session: 'sp-after' });
  assert.equal(sbAfter.status, 200);
  assert.match(sbAfter.json.text.split('\n')[1], /Story & songs plan \(agreed by owner\)/);

  const storyAfter = await tool(d, agentTok, 'read', { uri: 'cut0://story/next-film' });
  assert.equal(storyAfter.status, 200);
  assert.equal(storyAfter.json.story_plan.agreed, true);
  assert.equal(storyAfter.json.story_plan.status, 'confirmed');

  // 7) Subsequent cut proposal carries NO missing-plan advisory and passes review cleanly
  const cleanCut = await tool(d, agentTok, 'propose', {
    project: 'next-film',
    branches: [{ scene: openingId, label: 'agreed-v2', ranges: [{ asset: clipA, in: 0, out: 1 }], rationale: 'Cut aligned with agreed Story & Songs plan' }],
  });
  assert.equal(cleanCut.status, 201, cleanCut.text);
  assert.equal(cleanCut.json.advisories, undefined);
  assert.doesNotMatch(cleanCut.json.line, /No agreed story and songs plan/);

  const v2 = cleanCut.json.records.branches[0];
  const rev = await boardGet(d, `/api/board/findings?project=next-film&version=${v2}`);
  assert.equal(rev.status, 200);
  assert.ok(Array.isArray(rev.json.checks));
  assert.ok(rev.json.checks.every(([, n]) => n === 0));
});
