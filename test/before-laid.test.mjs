// What stands against a cut before it is made (src/before-laid.mjs): an agent hears it as it lays, offers, exports and sends one, and the person
// sees the same lines on the cut. Nothing is held up by it.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { boardOf, P, standsFilm } from './stands-film.mjs';
import { boardGet, tool } from './helpers.mjs';
import { givesCause, seenBy } from '../src/before-laid.mjs';

test('a reason is one where it says something, and not where it only says that the shot is next', () => {
  for (const t of ['she heard the bark', 'the boat they spoke of', 'he answers her', 'then the rain starts']) assert.equal(givesCause(t), true, t);
  for (const t of ['', null, 'next', 'and then', 'transition', 'continues V4', 'b-roll', 'cut to the next shot', 'V5', 'follows', 'new version']) assert.equal(givesCause(t), false, String(t));
});

const STORY = `film 25 fps
# Harbour
navy, 1-9 | the boat waits
maroon, 1-9 | next
navy, 9-15 | then
darkgreen, 1-9 | they hear the horn
# Race
indigo, 1-9
teal, 1-9 | he saw the flag go up`;

test('an agent hears of a cut before it is made what is not settled in it, and the person sees the same lines on it', { timeout: 170000 }, async (t) => {
  const f = await standsFilm(t, 'before-laid'); const { d, id } = f;
  f.moved('navy'); f.moved('teal', [[0, 4]]);
  // Before a cut there are: a no to seconds of a clip, a doubt about others, and a no to a song.
  const said = await f.relay({ verdicts: [{ clip: id.darkgreen, in: 2, out: 6, verdict: 'no', text: 'too dark to see her' }, { clip: id.teal, in: 1, out: 5, verdict: 'unsure', text: 'maybe the flag' }, { verdict: 'no', text: 'Not Blue Water, it is too sweet' }] }); assert.equal(said.status, 201, said.text);

  const laid = await f.lay(`song Blue Water, 46 s\n${STORY}`); assert.ok(laid.ok, laid.text); const { before, line } = laid.json;
  // V2 says only that it is next, V3 is of another clip than V2 and says no more, V5 says nothing.
  assert.deepEqual([before.no_cause_given.none, before.no_cause_given.of, before.no_cause_given.at.map((x) => x.name)], [3, 6, ['V2', 'V3', 'V5']]);
  assert.deepEqual([before.never_in_motion.shots, before.never_in_motion.of, before.never_in_motion.at.map((x) => x.name)], [3, 6, ['V2', 'V4', 'V5']]);
  assert.deepEqual(before.turned_down.map((x) => [x.what, x.says, x.text]), [['song', 'no', 'Not Blue Water, it is too sweet'], ['moment', 'no', 'too dark to see her'], ['moment', 'unsure', 'maybe the flag']]);
  assert.match(line, /^Laid:/); assert.match(line, /Before it is made, and nothing is held up by it:\n {2}3 of 6 shots have no cause given \(V2 at 0:08/); assert.match(line, /They said no to 2 to 6 s of darkgreen\.mp4, at 0:22: "too dark to see her"/); assert.match(line, /They said no to the song Blue Water: "Not Blue Water, it is too sweet" \(\d+ [A-Z][a-z]+, t\d+\)\./);
  // A reason given to a shot that stands takes it off the list, and moves nothing.
  const why = await f.lay('V5: | the flag she waited for\nV2: | the crew runs to it'); assert.ok(why.ok, why.text); assert.deepEqual(why.json.before.no_cause_given.at.map((x) => x.name), ['V3']);

  const one = await f.kit('send', f.film, '--name', 'cut-1', '--told', 'The harbour and the race.'); assert.ok(one.ok, one.text); assert.equal(one.json.before.no_cause_given.none, 1); assert.match(one.json.line, /1 of 6 shots has no cause given/);
  // They turn the whole cut down: the next that is mostly the same says so, with their words.
  const no = await f.relay({ version: 'cut-1', verdicts: [{ verdict: 'no', text: 'nobody is waiting for anything' }] }); assert.equal(no.status, 201, no.text);
  const next = await f.lay('V6: 10-18 | he saw the flag go up'); assert.ok(next.ok, next.text); assert.deepEqual(next.json.before.turned_down.filter((x) => x.what === 'version').map((x) => [x.name, x.again, x.of, x.text]), [['cut-1', 5, 6, 'nobody is waiting for anything']]);
  const two = await f.kit('send', f.film, '--name', 'cut-2', '--told', 'The flag comes later.'); assert.ok(two.ok, two.text);

  // A version offered and a file made hear the same, each by the reasons it gives.
  const ranges = [{ asset: id.navy, in: 0, out: 4 }, { asset: id.maroon, in: 0, out: 4, note: 'next' }, { asset: id.darkgreen, in: 1, out: 7, note: 'they hear the horn' }];
  const offered = await tool(d, f.lane, 'propose', { project: P, scene: 'Harbour', branches: [{ scene: 'Harbour', label: 'Horn first', why: 'The horn wakes them before the boat moves', ranges }] }); assert.equal(offered.status, 201, offered.text); const [b] = offered.json.records.branches;
  assert.deepEqual([offered.json.before[b].no_cause_given.none, offered.json.before[b].never_in_motion.shots, offered.json.before[b].turned_down.map((x) => x.text)], [1, 2, ['too dark to see her']]);
  const dry = await tool(d, f.lane, 'export_fcpxml', { project: P, name: 'horn', dry_run: true, cut_list: { spine: ranges } }); assert.equal(dry.status, 200, dry.text); assert.equal(dry.json.before.no_cause_given.none, 1); assert.match(dry.json.line, /Against it, and nothing is held up by it/);

  // The person: at most three short lines, and where each is behind them.
  const { cut } = (await boardGet(d, `/api/board/film-cut?project=${P}`)).json; assert.equal(cut.name, 'cut-2');
  assert.deepEqual(cut.before.lines.map((l) => l.text), ['You said no to 3 things in it', '1 of 6 shots with no cause given', '3 of 6 shots from clips never seen in motion, none of them looked at']);
  assert.deepEqual(cut.before.places.map((p) => [p.heading, p.list.length]), [['Turned Down', 3], ['No Cause Given', 1], ['Never Seen in Motion', 3]]);
  const story = (await boardGet(d, `/api/board/story?project=${P}`)).json; const find = (n) => [...(n.choices ?? []).flatMap((c) => c.options), ...(n.children ?? []).flatMap(find)]; const horn = find(story.film).find((o) => o.label === 'Horn first'); assert.deepEqual(horn.before.lines.map((l) => l.kind), ['said', 'cause', 'still']);

  // How many of those nobody looked at stands in the same line, and alone where all of them were seen in motion.
  const told = (still, unlooked) => seenBy({ cause: { none: 0, at: [] }, still: { of: 9, at: [], ...still }, said: [], unlooked }).lines.map((l) => l.text);
  assert.deepEqual(told({ shots: 4, unlooked: 1 }, { shots: 1, of: 9 }), ['4 of 9 shots from clips never seen in motion, 1 of them not looked at']); assert.deepEqual(told({ shots: 4, unlooked: 0 }, null), ['4 of 9 shots from clips never seen in motion']); assert.deepEqual(told({ shots: 0, unlooked: 0 }, { shots: 2, of: 9 }), ['2 of 9 shots from clips nobody looked at']);

  const b1 = await boardOf(t, d); if (!b1) return; await b1.open();
  await b1.wait('!!document.querySelector(".cut-warned")'); assert.deepEqual(await b1.words('.cut-warned'), ['3 Warnings']); await b1.shot('film-1380-light');
  await b1.ev('document.querySelector(".cut-warned").click()'); assert.deepEqual(await b1.words('.stands-line'), cut.before.lines.map((l) => l.text)); await b1.shot('warnings-1380-light');
  await b1.ev('document.querySelector("[data-stands=cause]").click()'); assert.deepEqual(await b1.words('.stands-place'), ['0:16 Shot 3 · Harbour']);
  await b1.ev('document.querySelector(".stands-place").click()'); await b1.wait('Math.abs(document.querySelector(".cut video").currentTime - 16) < 0.5');
  await b1.ev('document.querySelector("[data-stands=said]").click()'); await b1.shot('warnings-open-1380-light');
  await b1.look({ dark: true }); await b1.shot('warnings-open-1380-dark');
  await b1.look({ width: 390, height: 844 }); await b1.shot('warnings-open-390-light'); await b1.look({ width: 390, height: 844, dark: true }); await b1.shot('warnings-open-390-dark');
  await b1.look(); await b1.open(); await b1.ev('[...document.querySelectorAll(".cut-side button")].find((x) => x.innerText.trim() === "Versions").click()'); await b1.wait('!!document.querySelector(".ver.now .ver-stands")');
  assert.deepEqual(await b1.words('.ver.now .ver-stands'), ['You said no to 2 things in it', '1 of 4 shots with no cause given', '2 of 4 shots from clips never seen in motion, none of them looked at']); await b1.shot('versions-1380-light');
  assert.deepEqual(b1.errors, []);
});
