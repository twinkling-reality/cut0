// Small first (src/first-minute.mjs): until the first minute of a film has a yes from the person, whoever would send, offer, write out or post all of it
// hears so with the call that sends that minute. Nothing is locked: sent again on purpose the whole goes out.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { boardOf, P, standsFilm } from './stands-film.mjs';
import { boardGet, tool } from './helpers.mjs';
import { endOf } from '../src/first-minute.mjs';
import { endsOf, framesOf, listTill } from '../src/kit/first-minute-lists.mjs';

test('a first minute stops at the end of the shot nearest to a minute, and where none is near at the minute', () => {
  assert.equal(endOf([10, 34, 58, 66, 90], 90), 58); assert.equal(endOf([10, 20, 88, 100], 100), 60); assert.equal(endOf([10, 40], 40), 40); assert.equal(endOf([12, 72.5, 120], 120), 72.5);
});

test('a list till a frame ends the rows that go on there, and leaves out what comes later with what was said of it', () => {
  const text = ['# why: calm', 'row\tkind\tfile\tsrc_in\tsrc_out\trec_in\trec_out\ttrans_out\tfade_out', '# said V1 [aa]: a', '# said V2 [bb]: b', 'V1\tpic\ta.mp4\t0\t4\t0\t100\tcut\t', 'V2\tpic\tb.mp4\t2\t6\t100\t200\tcut\t', 'S1\tsnd\tsong.wav\t0\t8\t0\t200\t\t'].join('\n');
  const out = listTill(text, 100, 25).split('\n'); assert.equal(framesOf(text), 200); assert.deepEqual(endsOf(text), [100, 200]);
  assert.deepEqual(out.filter((l) => !l.startsWith('#')).slice(1), ['V1\tpic\ta.mp4\t0\t4\t0\t100\tcut\t', 'S1\tsnd\tsong.wav\t0\t4\t0\t100\t\t13']); assert.ok(!out.some((l) => l.includes('said V2')));
});

const COLOUR = ['navy', 'maroon', 'darkgreen', 'indigo', 'teal', 'sienna'];
const SHOTS = Array.from({ length: 15 }, (_, i) => ({ clip: COLOUR[i % 6], from: 1 + 8 * Math.floor(i / 6) }));
const lines = (a, b) => SHOTS.slice(a, b).map((s) => `${s.clip}, ${s.from}-${s.from + 6} | they hear the horn and run`).join('\n');
const STORY = `film 25 fps\n# Harbour\n${lines(0, 7)}\n# Race\n${lines(7, 15)}`;

test('an agent hears that the first minute goes first, sends it with the call it was given, and the whole follows the yes', { timeout: 280000 }, async (t) => {
  const f = await standsFilm(t, 'first-minute'); const { d, id, film } = f; const cutNow = async () => (await boardGet(d, `/api/board/film-cut?project=${P}`)).json;
  const laid = await f.lay(STORY); assert.ok(laid.ok, laid.text); const listAt = (x) => fs.readFileSync(path.join(film, 'film/v1', x), 'utf8'); const lists = () => fs.readdirSync(path.join(film, 'film/v1')).filter((x) => x.endsWith('.tsv')).map((x) => [x, listAt(x)]);
  const before = lists();

  // The whole is held up with a plain line and the call, before anything is made.
  const no = await f.kit('send', film, '--name', 'cut-1', '--told', 'The harbour and the race.'); assert.equal(no.ok, false, no.text.slice(0, 1500));
  assert.match(no.text, /Small first\. They have not said yes to the first minute of cut-1 yet\. The whole is 1:30 long: show them 0:00 to 1:00 of it, and the rest once they say yes\. Nothing was sent\.\nThe first minute alone: cut0 kit send .* --first-minute --told "The harbour and the race\."\nAll of it, where they asked for that or you mean it: the same again with --whole\./);
  assert.deepEqual((await cutNow()).cuts, []);

  // The first minute alone: the lists stay as they are, and it is the newest cut, up to the end of a shot.
  const small = await f.kit('send', film, '--first-minute', '--told', 'The boat waits, and the race begins.'); assert.ok(small.ok, small.text); assert.deepEqual([small.json.name, small.json.duration_s, small.json.first_minute], ['first-minute', 60, { end_s: 60, whole_s: 90 }]); assert.deepEqual(lists(), before);
  assert.deepEqual(fs.readdirSync(path.join(film, 'film/v1/sent')), ['first-minute']);
  let now = await cutNow(); assert.equal(now.newest, 'first-minute'); assert.equal(now.cut.duration_s, 60); assert.deepEqual(now.cut.first_minute, { says: null, end_s: 60, origin: 'watch:first-minute:0.00-60.00' });

  // A version of the same shots, a file of them and a movie of them hear the same, and are there all the same.
  const ranges = SHOTS.map((s) => ({ asset: id[s.clip], in: s.from, out: s.from + 6, note: 'they hear the horn and run' }));
  const offered = await tool(d, f.lane, 'propose', { project: P, scene: 'Harbour', branches: [{ scene: 'Harbour', label: 'Whole', why: 'All of the day in one', ranges }] }); assert.equal(offered.status, 201, offered.text); const b = offered.json.records.branches[0];
  assert.match(offered.json.first_minute[b], /^Small first\. They have not said yes to the first minute of b\d+ yet/); const call = JSON.parse(/preview (\{.*?\}\}), then/.exec(offered.json.first_minute[b])[1]); assert.deepEqual(call, { project: P, recipe: 'range', of: { branch: b, in: 0, out: 60 } });
  const clip = await tool(d, f.lane, 'preview', call); assert.ok(clip.status < 300, clip.text);
  const dry = await tool(d, f.lane, 'export_fcpxml', { project: P, name: 'all', dry_run: true, version: b }); assert.equal(dry.status, 200, dry.text); assert.match(dry.json.line, /Small first/);

  const b1 = await boardOf(t, d);
  if (b1) {
    await b1.open(); await b1.wait('!!document.querySelector(".cut-minute")'); assert.deepEqual(await b1.words('.cut-minute button'), ['Yes', 'No']); await b1.shot('first-minute-1380-light'); await b1.look({ dark: true }); await b1.shot('first-minute-1380-dark');
    await b1.look({ width: 390, height: 844 }); await b1.shot('first-minute-390-light'); await b1.look({ width: 390, height: 844, dark: true }); await b1.shot('first-minute-390-dark'); await b1.look();
    // A no, and a yes in its place.
    await b1.ev('document.querySelector("[data-minute=no]").click()'); await b1.wait('document.querySelector("[data-minute=no]")?.getAttribute("aria-pressed") === "true"');
    const held = await f.kit('send', film, '--name', 'cut-1', '--told', 'The harbour and the race.'); assert.equal(held.ok, false); assert.match(held.text, /They said no to the first minute of cut-1: /);
    await b1.ev('document.querySelector("[data-minute=yes]").click()'); await b1.wait('document.querySelector("[data-minute=yes]")?.getAttribute("aria-pressed") === "true"'); await b1.shot('first-minute-yes-1380-light'); assert.deepEqual(b1.errors, []);
  } else { const y = await f.relay({ version: 'first-minute', verdicts: [{ verdict: 'yes', text: 'that minute is right' }] }); assert.equal(y.status, 201, y.text); }

  // With the yes the whole goes out, and nobody is asked again; nor is anything of it taken for new in a part that only goes on.
  const whole = await f.kit('send', film, '--name', 'cut-1', '--told', 'The harbour and the race.'); assert.ok(whole.ok, whole.text); assert.doesNotMatch(whole.json.line, /Small first/); assert.equal(whole.json.duration_s, 90);
  now = await cutNow(); assert.equal(now.newest, 'cut-1'); assert.equal(now.cut.first_minute, undefined);

  // The yes holds where only what comes later is another, and no more once the first minute is.
  const later = await f.lay('V15: 20-26 | they lose, and laugh about it'); assert.ok(later.ok, later.text); const same = await f.kit('send', film, '--name', 'cut-2', '--told', 'The end lies later in the evening.'); assert.ok(same.ok, same.text);
  const first = await f.lay('V2: 23-29 | they hear the horn and run'); assert.ok(first.ok, first.text); const other = await f.kit('send', film, '--name', 'cut-3', '--told', 'They run at once.'); assert.equal(other.ok, false); assert.match(other.text, /They said yes to the first minute of first-minute, and in cut-3 it is another one now\./);
  // Sent on purpose it goes, and the person is asked on the page.
  const meant = await f.kit('send', film, '--name', 'cut-3', '--told', 'They run at once.', '--whole'); assert.ok(meant.ok, meant.text); now = await cutNow(); assert.equal(now.cut.first_minute.says, null); assert.equal(now.cut.first_minute.end_s, 60);
  if (b1) { await b1.look(); await b1.open(); await b1.wait('!!document.querySelector(".cut-minute-name")'); await b1.shot('first-minute-whole-1380-light'); await b1.look({ width: 390, height: 844 }); await b1.shot('first-minute-whole-390-light'); }
  // The same cut once more, as for a reply, is not held up; and a movie of it on the board says it.
  const again = await f.kit('send', film, '--name', 'cut-3', '--told', 'They run at once.'); assert.ok(again.ok, again.text);
  const post = await tool(d, d.leadToken, 'board_post', { project: P, kind: 'preview', title: 'All of it', media: [{ path: path.join(film, 'renders', 'cut-3.mp4') }], made: { how: 'script', basis: 'judged', rough: true, silent: false, unseen: 'the final grade' } }); assert.equal(post.status, 201, post.text); assert.match(post.json.first_minute, /^Small first\. They said yes to the first minute of first-minute.*cut0 kit send \. --first-minute/);
  // Their yes to all of a cut is one to its first minute.
  const yes = await f.relay({ version: 'cut-3', verdicts: [{ verdict: 'yes', text: 'this is it' }] }); assert.equal(yes.status, 201, yes.text); const end = await f.lay('V15: 17-23 | they lose, and laugh about it'); assert.ok(end.ok, end.text);
  const last = await f.kit('send', film, '--name', 'cut-4', '--told', 'The end as it was at first.'); assert.ok(last.ok, last.text);
});
