// What stays on a page that is drawn again (src/board/view.js fill) goes where the newest drawing has it,
// on the page as cut0 itself serves it: that page takes no style from an attribute (security.test.mjs).
// Skipped with a reason when Chrome is not installed, or with CUT0_TEST_CHROME=0.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { launchChrome, CHROME } from './cdp.mjs';
import { startTestDaemon } from './helpers.mjs';

const skip = process.env.CUT0_TEST_CHROME === '0' ? 'CUT0_TEST_CHROME=0' : !fs.existsSync(CHROME) && 'Google Chrome is not installed';

test('pictures that change places are drawn in their new ones, and lose what the new drawing does not say', { skip, timeout: 120000 }, async () => {
  const d = await startTestDaemon('fill-place');
  const chrome = await launchChrome();
  try {
    const tab = await chrome.tab();
    await tab.navigate(`http://localhost:${d.port}/`);
    const at = await tab.evaluate(`(async () => {
      const { h, fill } = await import('/view.js');
      const box = document.body.appendChild(document.createElement('div'));
      const one = (key, left, more = {}) => h('div', { 'data-key': key, style: { position: 'absolute', left: left + 'px', ...more } });
      const look = () => [...box.children].map((x) => [x.dataset.key, getComputedStyle(x).left, getComputedStyle(x).opacity]);
      fill(box, [one('a', 10, { opacity: '0.5' }), one('b', 20)]);
      const first = look();
      const stood = box.firstChild;
      const tall = one('b', 10);
      tall.style.setProperty('--r', '7px');
      fill(box, [tall, one('a', 20), one('c', 30)]);
      return { first, then: look(), same: box.children[1] === stood, r: getComputedStyle(box.firstChild).getPropertyValue('--r') };
    })()`);
    assert.deepEqual(at, { first: [['a', '10px', '0.5'], ['b', '20px', '1']], then: [['b', '10px', '1'], ['a', '20px', '1'], ['c', '30px', '1']], same: true, r: '7px' });
  } finally { await chrome.close(); await d.stop(); }
});
