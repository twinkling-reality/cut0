// The links of a clip on Footage and on Story (src/board/link-rows.js), pressed in a real browser on a real cut0: what a clip goes with,
// why, and that a press goes there. CUT0_STORY_SHOTS names a folder for the shots.
// test-all: many programs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { agentActor, extractorActor } from '../src/store.mjs';
import { OWNER_READER } from '../src/footage/common.mjs';
import { readHappenings } from '../src/happenings.mjs';
import { onStory, pause, skip } from './story-open.mjs';

const P = 'made'; const DAYS = [3, 43, 10, 15, 20, 25, 30, 35]; const SEEN = ['this garden gnome stands on the wall', 'the same gnome sits on the dashboard', 'a hill', 'a road', 'the sea', 'a street', 'a table', 'trees'];
function filmed({ d, clips }) {
  clips.forEach((c, i) => {
    d.store.observe(d.store.startRun(extractorActor('vision', 'apple', 'test'), P, { asset: c.asset }), [{ name: 'meta.taken', about: { asset: c.asset }, value: { time: new Date(Date.UTC(2024, 0, 1 + DAYS[i], 12)).toISOString().replace('.000', '') } }]);
    d.store.addRangeFact(agentActor('looker', { tool: 'test' }), P, { asset: c.asset, from_s: 0, to_s: 3, kind: 'shot_description', label: SEEN[i], value: { happening: 'hp0123456789', at_s: 1 } });
  });
}

test('a clip says what it goes with and why, and a press goes there', { skip, timeout: 300000 }, () => onStory(async ({ d, tab, ev, wait, size, open, clips }) => {
  const shot = async (name) => { const dir = process.env.CUT0_STORY_SHOTS; if (!dir) return; fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, `${name}.png`), Buffer.from((await tab.send('Page.captureScreenshot', { format: 'png' })).data, 'base64')); };
  const rows = (box) => ev(`return [...document.querySelectorAll('${box} .link-row')].map((e) => [e.querySelector('b').innerText, e.dataset.link, e.querySelector('.link-why').innerText]);`); const fits = () => ev("return [...document.querySelectorAll('.link-row')].every((e) => { const r = e.getBoundingClientRect(); return r.width > 80 && r.right <= innerWidth + 1; });");
  const [one, other] = clips.map((c) => c.asset); const all = readHappenings(d.store, P, OWNER_READER).happenings; const [from, to] = [one, other].map((id) => all.find((h) => h.clips.some((c) => c.asset === id)).id);
  await open(); await ev(`document.querySelector('.sp-cell[data-happening="${from}"]').click();`); await wait("document.querySelector('.sp .link-row')"); const [row] = await rows('.sp'); assert.deepEqual(row.slice(0, 2), ['Comes Back', other]); assert.match(row[2], /^"gnome" comes back 40 days later\./); assert.ok(await fits()); await pause(400); await shot('links-story');
  await ev("document.querySelector('.sp .link-row').click();"); await wait(`document.querySelector('.sp-cell.on')?.dataset.happening === '${to}' && document.querySelector('.sp .link-row')?.dataset.link === '${one}'`);

  await ev("[...document.querySelectorAll('.frame-view')].find((e) => /footage/i.test(e.innerText)).click();"); await wait("document.querySelectorAll('.lib-cell').length >= 2"); await ev(`document.querySelector('.lib-cell[data-clip="${one}"]').click();`);
  await wait(`document.querySelector('.lib-words').dataset.clip === '${one}' && document.querySelector('.lib-words .link-row')`); assert.deepEqual((await rows('.lib-words'))[0].slice(0, 2), ['Comes Back', other]); assert.ok(await fits()); await pause(500); await shot('links-footage');
  await ev("document.querySelector('.lib-words .link-row').click();"); await wait(`document.querySelector('.lib-words').dataset.clip === '${other}' && document.querySelector('.lib-words .link-row')?.dataset.link === '${one}'`); assert.match(await ev("return document.querySelector('.lib-clip-sub').textContent"), /0:0\d/); await pause(300); await shot('links-footage-there');
  await size(390, 800, true); await pause(600); await ev(`document.querySelector('.lib-cell[data-clip="${one}"]').click();`); await wait("document.querySelector('.lib-words .link-row')?.getClientRects().length"); await pause(400); assert.ok(await fits()); await shot('links-phone');
}, { real: filmed }));
