// A version read from a folder is of the time its file was saved, for a list of shots in JSON and for an edit list
// alike: not of the day cut0 read it, which may be days later and in any order. The story says the time, the Film page
// makes the day of it where the person is, and the row of a part, "New", Shots and the address an agent hands over go by
// it. On a running cut0 in New York, in headless Chrome. Every film, clip and word is made up.
process.env.TZ = 'America/New_York';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { launchChrome, CHROME } from './cdp.mjs';
import { madeFilm, P } from './loop-made.mjs';
import { wide } from './edit-lists-made.mjs';
import { openPage, pause } from './next-page.mjs';
import { day } from '../src/local-time.mjs';

const skip = process.env.CUT0_TEST_CHROME === '0' ? 'CUT0_TEST_CHROME=0' : !fs.existsSync(CHROME) && 'Google Chrome is not installed';
// So many days ago at a time of the day, here.
const ago = (days, h, m) => { const d = new Date(); d.setDate(d.getDate() - days); d.setHours(h, m, 0, 0); return d; };
const dayIn = (d) => d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });

// The versions of Opening in the order cut0 reads them, which is not the order they were saved in: the newest first,
// saved late in the evening, when it is the next day in Greenwich.
const READ = [['v4', ago(1, 21, 7)], ['v2', ago(5, 15, 21)], ['v3', ago(3, 23, 40)], ['v1', ago(8, 9, 0)]];
const SAVED = new Map(READ);

async function film() {
  const f = await madeFilm('version-saved', { parts: ['Opening', 'Market', 'Evening'] });
  const save = async (name, text, at) => { fs.writeFileSync(path.join(f.work, name), text); fs.utimesSync(path.join(f.work, name), at, at); if (Date.now() - at < 1000) await pause(1000); for (let i = 0; i < 3; i++) { f.d.workFolders.tick(true); await f.d.workFolders.idle(); } };
  for (const [i, [v, at]] of READ.entries()) await save(`opening-${v}.json`, JSON.stringify({ fps: 25, line: `${v} is tried`, shots: f.cut(['boat', i, i + 4], ['gull', 2, 6]) }), at);
  await save('MARKET.tsv', wide([['net.mov', 1, 6, 'made up'], ['lamp.mov', 2, 4, 'made up']]), ago(2, 22, 30));
  // One saved again with nothing changed in it, after it was read.
  await save('evening-v1.json', JSON.stringify({ fps: 25, line: 'the last of it', shots: f.cut(['rope', 1, 4]) }), ago(4, 12, 0));
  f.read = Date.now();
  await pause(50);
  await save('evening-v1.json', fs.readFileSync(path.join(f.work, 'evening-v1.json'), 'utf8'), new Date());
  return f;
}

test('a version from a folder is of the time its file was saved, in the order they were saved', { timeout: 240000, skip }, async () => {
  const start = Date.now();
  const f = await film();
  const chrome = await launchChrome();
  try {
    const read = await f.board(`/api/board/story?project=${P}`);
    const options = (part) => read.film.children.find((c) => c.name === part).choices.flatMap((c) => c.options);
    const called = (v) => options('Opening').find((o) => o.label.includes(v));
    for (const [v, at] of READ) assert.deepEqual([called(v).time, called(v).date], [at.toISOString(), day(at)], v);
    assert.equal(options('Market')[0].time, ago(2, 22, 30).toISOString());
    // Never later than when cut0 read it.
    const last = Date.parse(options('Evening')[0].time);
    assert.ok(last >= start && last <= f.read, options('Evening')[0].time);

    // An address to an older one offers the newest, not the one read last; to the newest, nothing.
    const see = (v) => f.board(`/api/board/link?${new URLSearchParams({ to: called(v).id })}`);
    assert.deepEqual((await see('v2')).newer.map((x) => [x.id, x.time]), [[called('v4').id, SAVED.get('v4').toISOString()]]);
    assert.deepEqual((await see('v4')).newer, []);

    // The page, last looked at an hour ago: none of them is new.
    const p = await openPage(chrome, f.d.bootstrap, { hash: '', pictures: false, clock: `try { localStorage.setItem('cut0.seen', JSON.stringify({ ${P}: Date.now() - 3600e3 })); } catch { /* none yet */ }` });
    // Before the first cut the page is that of the footage, and the parts are behind their button.
    await p.wait("return !!document.querySelector('.cut.before')", 30000);
    await p.key('p', 700);
    await p.wait("return document.querySelectorAll('.card.part').length === 3", 30000);
    assert.equal(await p.ev('return Intl.DateTimeFormat().resolvedOptions().timeZone'), 'America/New_York');
    await pause(500);
    const open = (id) => p.press(`.card.part[data-key="part:${id}"]`, 900);
    const says = () => p.ev("const t = (s) => document.querySelector(s)?.textContent ?? null; return { small: t('.film-known .facts-small'), row: [...document.querySelectorAll('.card.version')].map((e) => e.innerText.replace(/\\s+/g, ' ')) }");
    await open(f.S.Opening);
    let s = await says();
    assert.ok(s.small.split(', ').includes(dayIn(SAVED.get('v4'))), s.small);
    assert.deepEqual(s.row.map((x) => /\bv\d\b/.exec(x)?.[0]), ['v3', 'v2', 'v1'], JSON.stringify(s.row));
    assert.ok(s.row.every((x) => !/\bNew\b/.test(x)), JSON.stringify(s.row));
    await p.press(`.card.version[data-key="vrow:${called('v3').id}"]`, 700);
    s = await says();
    assert.ok(s.small.split(', ').includes(dayIn(SAVED.get('v3'))), s.small);

    // Under Shots, the same day and the same order.
    await p.press('.film-known .act[data-command="shots"]', 900);
    await p.wait("return document.querySelector('.sv-rows dd')");
    const shots = await p.ev("return { rows: [...document.querySelectorAll('.sv-groups .grp-strip.open ~ * .grp-row .grp-text, .sv-groups .grp-row .grp-text')].map((e) => e.textContent), facts: Object.fromEntries([...document.querySelectorAll('.sv-rows dd')].map((d) => [d.previousSibling.textContent, d.textContent])) }");
    assert.equal(shots.facts.Saved, dayIn(SAVED.get('v3')), JSON.stringify(shots));
    assert.deepEqual(shots.rows.map((x) => /^v\d$/.exec(x)?.[0]).filter(Boolean).slice(0, 4), ['v4', 'v3', 'v2', 'v1'], JSON.stringify(shots.rows));
    await p.key('Esc', 600);
    await p.key('Esc', 600);
    await open(f.S.Market);
    s = await says();
    assert.ok(s.small.split(', ').includes(dayIn(ago(2, 22, 30))), s.small);
    assert.deepEqual(p.errors, []);
  } finally { await chrome.close(); await f.d.stop(); }
});
