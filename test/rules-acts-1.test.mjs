// A suggestion that rests on what the owner did, on the Techniques page (src/board/rules.js), in
// headless Chrome, on a real test daemon holding a made-up film (test/rules-made.mjs):
//   - one line says what it rests on, where "You said" stands for one that rests on his words, and
//     both when it rests on both; counts and plain words, nothing new on the page
//   - the shots he acted on stand first, under what he did with them, then those it would catch
//   - taken, the rule says what it rests on, and once three versions of a part were measured, how many
//     shots broke it at first and how many do now; before that, that there are too few to say
// Set CUT0_RULES_SHOTS to a folder for the shots.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { launchChrome, CHROME } from './cdp.mjs';
import { ownerPost } from './helpers.mjs';
import { COMMANDS, FACTS, PANEL, QUIET, SHOT, factsOf, fine, open, panelIs, pause } from './rules-page.mjs';
import { madeRules, serveRules, rulesOf, FILM } from './rules-made.mjs';

const skip = process.env.CUT0_TEST_CHROME === '0' ? 'CUT0_TEST_CHROME=0' : !fs.existsSync(CHROME) && 'Google Chrome is not installed';
const SIZES = [[1380, 800], [1100, 700]];
// The middle from the top: each label over a kind of shots, each version's name, each shot's words.
const MIDDLE = "return [...document.querySelectorAll('.tq-space > .tq-kind, .tq-space > .tq-of, .tq-space > .tq-cell')].map((e) => [e.getBoundingClientRect().top, e.getBoundingClientRect().left, e.matches('.tq-cell') ? e.getAttribute('aria-label') : (e.matches('.tq-of') ? '- ' : '# ') + e.textContent]).sort((a, b) => Math.abs(a[0] - b[0]) < 2 ? a[1] - b[1] : a[0] - b[0]).map((x) => x[2]);";

test('what he did is what it rests on: one line, his shots first, and then and now once he takes it', { skip, timeout: 600000 }, async () => {
  const m = await madeRules('rules-acts', { rules: 3, suggested: 0, did: true });
  let s = null;
  let chrome = null;
  try {
    const kept = await m.from('shot.length', { min: 2.8 }, m.acts.kept, { why: '2.8 leaves room for a quick cut under the shortest one kept' });
    const mixed = await m.from('person.run', { max: 4 }, [m.acts.kept[2], m.acts.back, m.acts.picked, m.acts.locked], { quote: 'let the others have a turn' });
    s = await serveRules(m);
    chrome = await launchChrome();
    for (const size of SIZES) {
      const at = size.join('x');
      const p = await open(chrome, s.url, size);
      await p.waiting(`s:${kept}`);
      await panelIs(p, 'Suggested rule', 'Shots 2.8 s or longer');
      await p.wait("return document.querySelectorAll('.tq-cell').length >= 4");
      let panel = await p.ev(PANEL);
      assert.equal(panel.mine, 'You kept 4 shots like this, 4 to 5.9\u00a0s');
      assert.match(panel.by, /^Suggested by Pacing, \d+ \w{3}$/);
      assert.equal(panel.why, '2.8 leaves room for a quick cut under the shortest one kept');
      assert.deepEqual(panel.choices, ['1 Keep for this film', '2 Keep for all my work', '3 Drop']);
      const middle = await p.ev(MIDDLE);
      assert.deepEqual(middle.slice(0, 8), ['# Shots you kept', '- Night, held', 'Shot 3 of Night, held', '- The lake, long', 'Shot 5 of The lake, long', 'Shot 10 of The lake, long', '- Opening, first light', 'Shot 1 of Opening, first light']);
      assert.equal(middle[8], '# Shots that would break this rule');
      await fine(p, `kept ${at}`);
      await p.shot(`1-rests-on-kept-shots-${at}`);
      // A shot he kept taken in hand says which it is.
      await p.press('.tq-cell[data-id^="kept_shot:"]');
      await p.wait("return !document.querySelector('.tq-under').hidden");
      assert.equal((await p.ev(SHOT)).head, 'Shots you kept');
      assert.equal(await p.ev("return document.querySelector('.tq-under').textContent.replace(/\\u00a0/g, ' ');"), 'Shot 3 of Night, held, 5.9 s');
      assert.ok((await p.ev(COMMANDS)).length <= 4);
      await fine(p, `a kept shot in hand ${at}`);
      await p.shot(`2-a-kept-shot-in-hand-${at}`);
      // His words and what he did, in the same line.
      await p.waiting(`s:${mixed}`);
      await panelIs(p, 'Suggested rule');
      await p.wait("return document.querySelector('.tq-space .tq-kind')?.textContent === 'Shots you kept'");
      panel = await p.ev(PANEL);
      assert.equal(panel.mine, 'You kept 1 shot, asked back 1 shot, locked 1 part and picked 1 version like this and said \u201clet the others have a turn\u201d');
      assert.deepEqual((await p.ev(MIDDLE)).filter((x) => x.startsWith('#')), ['# Shots you kept', '# Shots you asked back', '# In parts you locked', '# In versions you picked']);
      await fine(p, `acts and words ${at}`);
      await p.shot(`3-rests-on-acts-and-words-${at}`);
      assert.deepEqual(p.errors, []);
      await p.close();
    }
    // Taken: the rule says it, and what it was and is as versions are measured.
    const p = await open(chrome, s.url, SIZES[0]);
    await p.waiting(`s:${kept}`);
    await panelIs(p, 'Suggested rule', 'Shots 2.8 s or longer');
    await pause(QUIET);
    await p.key('1');
    await panelIs(p, 'Suggested rule', 'No one person in more than 4 shots in a row');
    const rule = (await rulesOf(m.d)).rules.find((r) => r.text === 'Shots 2.8 s or longer');
    await p.close();
    for (const size of SIZES) {
      const q = await open(chrome, `${s.url}?rule=${rule.id}`, size);
      const facts = await factsOf(q, 'Shots 2.8 s or longer');
      if (size === SIZES[0]) assert.deepEqual([facts['Rests on'], facts['Then and now'], facts['You said']], ['4 shots you kept, 4 to 5.9\u00a0s', 'Too early to say: no part has 3 versions checked', undefined]);
      else assert.equal(facts['Then and now'], 'Opening: 2 shots in the first version, 1 in the newest');
      await fine(q, `taken ${size.join('x')}`);
      await q.shot(`${size === SIZES[0] ? '4-taken-too-few-versions' : '6-then-and-now'}-${size.join('x')}`);
      if (size === SIZES[0]) {
        await m.version(FILM, m.at.Opening, 'Opening, third', [4, 2.5, 3, 2]);
        await m.version(FILM, m.at.Opening, 'Opening, fourth', [4, 5, 3, 2]);
        await q.close();
        const r = await open(chrome, `${s.url}?rule=${rule.id}`, size);
        await factsOf(r, 'Shots 2.8 s or longer');
        assert.equal((await r.ev(FACTS))['Then and now'], 'Opening: 2 shots in the first version, 1 in the newest');
        await fine(r, 'then and now');
        await r.shot(`5-then-and-now-${size.join('x')}`);
        assert.deepEqual(r.errors, []);
        await r.close();
      } else await q.close();
    }
    // What it rested on that he let go is counted no more.
    await ownerPost(m.d, 'keep', { project: FILM, let_go: m.acts.kept[0] });
    assert.deepEqual((await rulesOf(m.d)).rules.find((r) => r.id === rule.id).acts, [{ act: 'kept_shot', count: 3 }]);
  } finally { await chrome?.close(); await s?.close(); await m.close(); }
});
