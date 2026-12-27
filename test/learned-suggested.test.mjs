// What a person asks for again and again, as it stands under Suggested in Settings: what and where, their own words, and one
// press that makes it a rule of this film. In headless Chrome, on a made-up film.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { CHROME, launchChrome } from './cdp.mjs';
import { boardGet, ownerPost, startTestDaemon, tmpDir, tool } from './helpers.mjs';
import { CLIPS, cutOf, faceAt, fourCuts, looked } from './faces-longer.mjs';
import { freePort } from './free-port.mjs';
import { listFilm } from './list-film.mjs';
import { openPage } from './next-page.mjs';

const P = 'made';
const skip = process.env.CUT0_TEST_CHROME === '0' ? 'CUT0_TEST_CHROME=0' : !fs.existsSync(CHROME) && 'Google Chrome is not installed';

test('what comes back stands under Suggested with their own words, and one press makes it a rule', { skip, timeout: 120000 }, async (t) => {
  const root = tmpDir('learned-suggested');
  const d = await startTestDaemon('learned-suggested', { workFolders: false, claudeCode: false, fcpWatch: false, dataDir: path.join(root, 'data'), keyDir: path.join(root, 'keys'), port: await freePort() });
  t.after(() => d.stop());
  const f = listFilm(t, { store: d.store, root: path.join(root, 'film'), clips: CLIPS });
  looked(d.store, P);
  const token = /Bearer (\S+?)"/.exec((await ownerPost(d, 'connect', { project: P })).json.connect.line)[1];
  await fourCuts(f, async (v) => (await tool(d, token, 'relay', { project: P, verdicts: [v] })).json.items[0].id);
  const chrome = await launchChrome();
  t.after(() => chrome.close());
  const p = await openPage(chrome, d.bootstrap, { hash: '', pictures: false, shots: process.env.CUT0_LEARNS_SHOTS ?? null });
  await p.wait('return (await (await fetch("/api/session/status")).json()).signed_in;');
  await p.tab.navigate(`${d.origin}/?project=${P}&view=settings&at=permissions`);
  const strip = ".pg-groups .grp-strip[data-section=suggested]";
  await p.wait(`return !!document.querySelector('${strip}');`);
  await p.ev(`const e = document.querySelector('${strip}'); (e.querySelector('button') ?? e).click();`);
  const said = await p.wait("return document.querySelector('.tq-asked .reading-his')?.textContent;");
  assert.equal(said, 'You said \u201cstay on this longer\u201d, \u201cthis goes by too fast, longer\u201d and \u201clonger please\u201d');
  assert.match(await p.ev("return document.querySelector('.tq-asked').innerText;"), /^You asked five times for longer shots with a face in them: in Lake, in Car and in Evening\s+Hold shots with a face in them longer/);
  await p.key('1');
  await p.wait(`return !document.querySelector('${strip}');`);
  const { rules, suggested } = (await boardGet(d, `/api/board/rules?project=${P}`)).json;
  assert.deepEqual([rules.map((r) => [r.text, r.reach.level]), suggested], [[['Hold shots with a face in them longer', 'work']], []]);

  // Twice the other way since: it stands with the rule, among what it says of itself.
  f.send('v5', cutOf(5, { faces: 4 }));
  for (const [i, text] of ['too long', 'this drags'].entries()) assert.ok((await tool(d, token, 'relay', { project: P, verdicts: [{ text, verdict: 'note', t: faceAt(i, 4), version: 'v5' }] })).status < 300);
  await p.tab.navigate(`${d.origin}/?project=${P}&view=settings&at=permissions`);
  await p.wait("return !!document.querySelector('.pg-groups .grp-strip[data-section=work]');");
  await p.ev("const e = document.querySelector('.grp-strip[data-section=work]'); if (!e.classList.contains('open')) (e.querySelector('button') ?? e).click();");
  await p.wait("return !!document.querySelector('.grp-row');");
  await p.ev("const e = [...document.querySelectorAll('.grp-row')].find((x) => /Hold shots/.test(x.textContent)); (e.querySelector('button') ?? e).click();");
  assert.match(await p.wait("return [...document.querySelectorAll('.tq-words dt')].find((x) => x.textContent === 'Since then')?.nextElementSibling.textContent;"), /^You asked twice for the opposite: .too long. at 0:04 of v5, .this drags. at 0:14 of v5\.$/);
  await p.shot('since-then');
  assert.deepEqual(p.errors, []);
});
