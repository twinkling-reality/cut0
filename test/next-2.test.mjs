// What needs the owner next, in headless Chrome on the made-up film of ten parts (next-made.mjs) with
// 0, 1, 7 and 20 things waiting, at 1380 by 800, 1180 by 700 and 1728 by 1000. The corner names the
// next one, never a number; its key (J) or a press on it goes there and nowhere else by itself; the
// question is read whole with its answers on 1 and 2, everything inside the window and over the
// commands, four commands at most; the answer is one act, his answer stands where the question was,
// nothing on the screen moves, and the corner names the next; by the keyboard alone and by the
// pointer alone. Then: a refusal puts the question back in cut0's words; his own words on a post; a
// post's link; what an agent passed on; a page to listen to; a thing that arrives while he looks on;
// J from another view; and the Agents view's first section, where Return goes to the thing itself.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { launchChrome, CHROME } from './cdp.mjs';
import { serveReal } from './canvas-clean-made.mjs';
import { waitingFilm, agoIso, LONG_QUESTION } from './next-made.mjs';
import { openPage } from './next-page.mjs';

const skip = process.env.CUT0_TEST_CHROME === '0' ? 'CUT0_TEST_CHROME=0' : !fs.existsSync(CHROME) && 'Google Chrome is not installed';
const SIZES = [[1380, 800], [1180, 700], [1728, 1000]];

// Where everything on the film stands, but the words and the commands: nothing of it may move.
const PLACES = `return [...document.querySelectorAll('.card, .chapter-mark')].filter((e) => e.offsetParent && e.style.display !== 'none').map((e) => { const r = e.getBoundingClientRect(); return [e.className.replace(/ ?(chosen|waits)/g, ''), e.dataset.key ?? e.dataset.ver ?? e.dataset.part ?? '', Math.round(r.left), Math.round(r.top), Math.round(r.width)].join(' '); });`;
// Words that are cut though nothing says so, and boxes past the window.
const CUT = `return [...document.querySelectorAll('.reading-who, .reading-question, .reading-answer, .reading-plan li, .frame-command .frame-label')].filter((e) => e.scrollWidth > e.clientWidth + 1 && e.clientWidth > 0 || e.getBoundingClientRect().right > innerWidth).map((e) => e.textContent.slice(0, 60));`;

// What a test left open when it failed: closed, so the run ends and says so.
const left = new Set();
const closeAll = async () => { for (const d of left) await d.close(); left.clear(); };
async function film(chrome, n, size = SIZES[0], more = {}) {
  const f = waitingFilm(n);
  more.change?.(f);
  const d = await serveReal(f.story, { answers: f.answers, refuse: more.refuse ?? f.take });
  left.add(d);
  const p = await openPage(chrome, d.url, { width: size[0], height: size[1], ...(more.hash ? { hash: more.hash } : {}) });
  if (!more.quiet) await p.ready();
  return { f, d, p, async close() { assert.deepEqual(p.errors, []); await p.close(); left.delete(d); await d.close(); } };
}
const fits = (s, [W, H], at) => {
  assert.ok(s.ids.length <= 4, `${at}: at most four commands (${s.cmds})`);
  assert.ok(s.words.y >= 0 && s.words.b <= s.bar.y, `${at}: the words end over the commands (${s.words.b} and ${s.bar.y})`);
  assert.ok(s.bar.r <= W && s.bar.b <= H, `${at}: the commands are in the window`);
  for (const b of s.answerBoxes) assert.ok(b.x >= 0 && b.r <= W && b.b <= s.bar.y, `${at}: every answer is in view`);
  for (let i = 1; i < s.answerBoxes.length; i++) assert.ok(s.answerBoxes[i].y >= s.answerBoxes[i - 1].b - 0.5, `${at}: the answers do not touch`);
};

test('what needs him next: the corner, the way there, one act, the next', { skip, timeout: 400000 }, async (t) => {
  const chrome = await launchChrome();
  try {
    for (const size of SIZES) for (const n of [0, 1, 7, 20]) {
      const at = `${size.join(' by ')}, ${n} waiting`;
      const { d, p, close } = await film(chrome, n, size);
      const rest = await p.seen();
      assert.equal(rest.chosen, '0', `${at}: it opens on the first part, and goes nowhere by itself`);
      assert.ok(rest.ids.length <= 2, `${at}: at most two commands at rest`);
      if (!n) {
        assert.equal(rest.corner, null, `${at}: the corner is the ordinary commands`);
        assert.ok(!rest.counts.some(([, x]) => /waiting|confirm/i.test(x)), `${at}: nothing says it waits`);
        await p.key('j');
        assert.deepEqual((await p.seen()).marked, rest.marked, `${at}: J does nothing`);
        await close();
        continue;
      }
      assert.ok(rest.corner && rest.ids[0] === 'next' && !rest.ids.includes('escape'), `${at}: the corner itself names the next, and nothing is open to close (${rest.cmds})`);
      let label = rest.corner;
      // All twenty are answered at the first size; at the others seven of them, and the rest gone by.
      const to = size === SIZES[0] ? n : Math.min(n, 7);
      for (let i = 0; i < to; i++) {
        const way = `${at}, number ${i + 1} (${label})`;
        assert.doesNotMatch(label, /\d/, `${way}: never a number`);
        await p.key('j');
        const s = await p.seen();
        assert.ok(s.question && s.who, `${way}: one press, and what is asked and who asks stand there (${JSON.stringify(s)})`);
        assert.deepEqual(await p.ev(CUT), [], `${way}: no word is cut`);
        fits(s, size, way);
        if (s.marked) assert.ok(/^(part|vrow):/.test(s.marked), `${way}: the corner marks light the place`);
        if (i + 1 < n) assert.ok(s.corner && s.corner !== null, `${way}: the corner names the one after it`);
        else assert.equal(s.corner, null, `${way}: the last in hand, and nothing after it`);
        // A question with no answers given is answered in his words.
        if (!s.answers.length) { await p.key('/'); await p.type('The weather, and then a song'); const before = d.acts.length; await p.key('Return', 700); assert.equal(d.acts.length, before + 1, way); label = (await p.seen()).corner; continue; }
        assert.ok(s.answers[0].startsWith('1 '), `${way}: the answers are numbered`);
        const places = await p.ev(PLACES);
        const before = d.acts.length;
        await p.key('1', 700);
        assert.equal(d.acts.length, before + 1, `${way}: one press, one act`);
        const after = await p.seen();
        assert.equal(after.who, 'You, now', `${way}: his answer stands where the question was (${JSON.stringify(after)})`);
        assert.ok(after.asked, `${way}: with the question under it`);
        assert.deepEqual([after.chosen, after.focus, after.marked], [s.chosen, s.focus, s.marked], `${way}: he is where he was`);
        assert.ok(Math.abs(after.words.y - s.words.y) < 1, `${way}: the words stay in their place`);
        const moved = (await p.ev(PLACES)).filter((x) => !places.includes(x));
        assert.deepEqual(moved, [], `${way}: nothing moves`);
        label = after.corner;
        assert.equal(label === null, i + 1 === n, `${way}: the corner names the next while something waits`);
      }
      if (to < n) {
        for (let i = to; i < n; i++) { await p.key('j'); const s = await p.seen(); assert.ok(s.question, `${at}, gone by ${i + 1}`); assert.deepEqual(await p.ev(CUT), []); fits(s, size, `${at}, gone by ${i + 1}`); }
        assert.equal(d.acts.length, to, `${at}: going by sends nothing`);
        await close();
        continue;
      }
      await p.key('Right');
      const end = await p.seen();
      assert.equal(end.corner, null, `${at}: all answered, the corner is the ordinary commands`);
      assert.ok(!end.counts.some(([, x]) => /waiting|confirm/i.test(x)), `${at}: and nothing says it waits`);
      t.diagnostic(`${at}: ${n} answered, ${d.acts.length} acts`);
      await close();
    }
  } finally { await chrome.close(); await closeAll(); }
});

test('by the pointer alone, a refusal, his own words, a link, and what arrives', { skip, timeout: 300000 }, async () => {
  const chrome = await launchChrome();
  try {
    {
      const { d, p, close } = await film(chrome, 7);
      for (let i = 0; i < 7; i++) {
        await p.press('.frame-command[data-command="next"]');
        assert.ok((await p.seen()).question, `press ${i + 1}: there`);
        await p.press('.reading-choice[data-answer="2"], .reading-choice', 700);
        assert.equal((await p.seen()).who, 'You, now', `press ${i + 1}: answered`);
      }
      assert.equal(d.acts.length, 7);
      assert.equal((await p.seen()).corner, null);
      await close();
    }
    {
      // Refused: the question is back with cut0's words, and it still waits.
      const { p, close } = await film(chrome, [3], SIZES[0], { refuse: () => ({ status: 409, line: 'It was answered already.' }) });
      await p.key('j');
      const asked = (await p.seen()).question;
      await p.key('1', 700);
      const s = await p.seen();
      assert.deepEqual([s.question, s.said], [asked, 'It was answered already.']);
      await p.key('Left');
      assert.ok((await p.seen()).corner, 'the corner names it again');
      await close();
    }
    {
      // The 600 letters and the two answers of 80, whole at the smallest size, with W for the rest.
      const { p, close } = await film(chrome, [2], SIZES[1]);
      await p.key('j');
      const s = await p.seen();
      assert.equal(s.question, LONG_QUESTION);
      assert.equal(s.answers.length, 2);
      assert.ok(s.answers.every((a) => a.length === 82), 'each answer of 80 letters whole, after its number');
      fits(s, SIZES[1], 'the long question');
      await close();
    }
    {
      // His own words on a post that gives answers too; a comment on one that asks nothing.
      const note = { id: 'p40', project: 'film', kind: 'document', title: 'What the light does here', body: 'It goes after four.', scene: 'p1', lane: 'lane-story', by: { lane: 'lane-story', role: 'story', name: 'Story', mark: null }, time: agoIso(1), media: [], detail: null, made: { how: 'written', basis: 'judged' }, where: null, supersedes: null, superseded_by: null, status: null, answers: [], comments: [] };
      const { d, p, close } = await film(chrome, [3], SIZES[0], { change: (f) => { f.posts.push(note); f.answers['/api/board/post/p40'] = () => note; f.answers['/api/board/state'].posts = f.posts; } });
      const rest = await p.seen();
      assert.match(rest.corner, /^Answer /, 'a post that asks nothing is not in the corner');
      // What asks nothing is opened by the link its agent gives.
      await p.ev("location.hash = '#/p/p40';");
      await p.wait("return document.querySelector('.reading-question')?.textContent === 'What the light does here'");
      assert.equal((await p.seen()).question, 'What the light does here');
      await p.key('/'); await p.type('Use it at the end too.'); await p.key('Return', 700);
      assert.deepEqual(d.acts.at(-1), { op: 'comment', post: 'p40', text: 'Use it at the end too.' });
      await p.key('j');
      await p.key('/');
      assert.equal((await p.seen()).panel?.mode, 'answer');
      await p.type('Neither, start outside'); await p.key('Return', 700);
      assert.deepEqual(d.acts.at(-1), { op: 'answer', post: 'p31', text: 'Neither, start outside' });
      assert.deepEqual([(await p.seen()).who, (await p.seen()).question], ['You, now', 'Neither, start outside']);
      await close();
    }
    {
      // The link an agent gives for a post opens the film at that thing.
      const { d, p, close } = await film(chrome, 7);
      await p.tab.navigate(`${d.url}?from=chat#/p/p31`);
      await p.wait("return document.querySelector('.reading-question')?.textContent === 'Which way into the market?'");
      const s = await p.seen();
      assert.equal(s.part, 'p7');
      assert.equal(await p.ev('return location.hash'), '#/part/p7', 'and the address names the part that is open');
      await close();
    }
    {
      // An answer an agent passed on reads as that, and his press makes it his own.
      const { f, d, p, close } = await film(chrome, [5]);
      assert.match((await p.seen()).corner, /^Confirm Slowly down the/);
      await p.key('j');
      const s = await p.seen();
      assert.match(s.who, / passed on your answer, /);
      const k = s.answers.findIndex((a) => /Confirm: /.test(a)) + 1;
      assert.ok(k > 0, s.answers.join(' | '));
      await p.key(String(k), 700);
      assert.deepEqual(d.acts, [{ op: 'confirm', post: 'p32', event: f.posts[0].answers[0].id }]);
      await close();
    }
    {
      // A page to listen to is about no part: the film's own words, and no is as near as yes.
      const { d, p, close } = await film(chrome, [8]);
      await p.wait("return !!document.querySelector('.frame-command[data-command=\"next\"]')");
      await p.key('j');
      const s = await p.seen();
      assert.equal(s.marked, null, 'no part is chosen');
      assert.match(s.question, /^Let cut0 listen to /);
      await p.key('2', 700);
      assert.deepEqual(d.acts, [{ listen_stop: { listen: 'l1' } }]);
      await close();
    }
    {
      // A post that comes while he reads: the corner names it, and nothing else changes.
      const { f, d, p, close } = await film(chrome, 0);
      await p.key('Right');
      const before = await p.seen();
      const places = await p.ev(PLACES);
      const extra = waitingFilm([3]);
      f.posts.push(...extra.posts);
      f.answers['/api/board/post/p31'] = () => extra.posts[0];
      f.answers['/api/board/state'].posts = f.posts;
      d.say('event', { id: 4001, kind: 'post', ref: 'p31', project: 'film' });
      await p.wait("return !!document.querySelector('.frame-command[data-command=\"next\"]')");
      const after = await p.seen();
      assert.equal(after.corner, 'Answer Market days');
      assert.deepEqual([after.chosen, after.marked, after.question], [before.chosen, before.marked, before.question], 'he is where he was');
      assert.deepEqual((await p.ev(PLACES)).filter((x) => !places.includes(x)), [], 'nothing moves');
      await close();
    }
    {
      // From another view one press goes to it on the film; the panel of the one button has it first.
      const { p, close } = await film(chrome, 7);
      await p.key('l', 900);
      assert.ok(await p.ev("return !!document.querySelector('.footage-page')"));
      await p.key('j', 700);
      assert.equal(await p.ev("return !!document.querySelector('.footage-page')"), false);
      assert.equal((await p.seen()).question, 'Which song does the walk down end on?');
      await p.key('a', 1200);
      const list = () => p.ev("return { button: document.querySelector('.place-button').textContent, question: document.querySelector('.place [data-waits] .place-question')?.textContent ?? null, at: document.querySelector('.place-at')?.textContent ?? null }");
      const later = async (n) => { const all = [await list()]; for (let i = 1; i < n; i++) { await p.press('.place [data-act="Later"]', 150); all.push(await list()); } return all; };
      const v = await list();
      assert.deepEqual([v.button, v.at], ['7 questions', '1 of 7']);
      assert.equal(v.question, 'Which song does the walk down end on?', 'the first is in hand');
      const all = await later(7);
      assert.deepEqual([new Set(all.map((x) => x.question)).size, all.every((x) => x.question), all.at(-1).at], [7, true, '7 of 7'], 'each with what is asked');
      await p.key('Esc', 400);
      await p.key('a', 700);
      for (let i = all.findIndex((x) => /^Should the music start/.test(x.question)); i > 0; i--) await p.press('.place [data-act="Later"]', 150);
      assert.equal((await list()).question, 'Should the music start before the first boat is seen?');
      await p.press('.place [data-act="Show it in the film"]', 700);
      assert.equal(await p.ev("return !!document.querySelector('.place')"), false);
      assert.equal((await p.seen()).question, 'Should the music start before the first boat is seen?');
      await close();
    }
    {
      // Twenty: every one of them there.
      const { p, close } = await film(chrome, 20);
      await p.key('a', 1200);
      const seen = new Set();
      for (let i = 0; i < 20; i++) { seen.add(await p.ev("return document.querySelector('.place [data-card=needs] [data-waits]').dataset.waits")); await p.press('.place [data-act="Later"]', 60); }
      assert.deepEqual([seen.size, await p.ev("return !!document.querySelector('.place [data-card=needs]')")], [20, false], 'and after the last the field');
      await close();
    }
    {
      // Nothing waiting: no section at all.
      const { p, close } = await film(chrome, 0);
      await p.key('a', 1200);
      assert.equal(await p.ev("return !!document.querySelector('.place [data-card=needs]')"), false);
      await close();
    }
  } finally { await chrome.close(); await closeAll(); }
});

test('a version held for him is answered four ways, all under its question; a suggested rule comes last, in Settings', { skip, timeout: 200000 }, async () => {
  const chrome = await launchChrome();
  const weight = "return getComputedStyle(document.querySelector('.frame-command[data-command=\"next\"] .frame-label')).fontWeight";
  const here = (p) => p.ev("return document.querySelector('body > .settings-page:not(.leaving)') ? 'settings' : 'film'");
  try {
    for (const [keys, send] of [[['2'], { op: 'hold_answer', option: 'o2' }], [['g'], { op: 'hold_lift' }], [['x'], { op: 'hold_decline' }], [['/'], { op: 'hold_answer', text: 'Neither, let it be quiet' }]]) {
      const { d, p, close } = await film(chrome, [1, 0]);
      assert.equal(await p.ev(weight), '600', 'at rest the corner is the strong word of the row');
      await p.key('j');
      const s = await p.seen();
      assert.deepEqual(s.answers.map((a) => a.split(' ')[0]), ['1', '2', 'G', 'X'], 'every answer stands under the question, by its key');
      assert.deepEqual(s.answers.slice(2), ['G Go ahead without an answer', 'X Drop this version']);
      assert.ok(!s.ids.includes('lift') && !s.ids.includes('decline'), 'and none of them in the row of commands');
      assert.equal(await p.ev(weight), '400', 'with a question in hand the corner is as quiet as its row');
      for (const k of keys) await p.key(k, 700);
      if (keys[0] === '/') { assert.equal((await p.seen()).panel?.mode, 'answer'); await p.type(send.text); await p.key('Return', 700); }
      assert.deepEqual(d.acts, [{ project: 'film', branch: 'b303', ...send }].map(({ op, ...x }) => ({ op, ...x })));
      assert.equal((await p.seen()).who, 'You, now');
      assert.equal((await p.seen()).corner, 'Answer Harbour');
      await close();
    }
    {
      // A press on G is the same as its key.
      const { d, p, close } = await film(chrome, [1]);
      await p.press('.frame-command[data-command="next"]');
      await p.press('.reading-choice[data-answer="G"]', 700);
      assert.deepEqual(d.acts.map((a) => a.op), ['hold_lift']);
      await close();
    }
    {
      // A rule an agent suggests: after everything else, though it is older than all of it.
      const rule = { project: 'film', waiting: 2, since: agoIso(300), next: { id: 'y7', text: 'No shot under 1.5 seconds in the opening' } };
      const { f, p, close } = await film(chrome, [0], SIZES[0], { change: (x) => { x.answers['/api/board/rules/waiting'] = () => rule; } });
      assert.equal((await p.seen()).corner, 'Answer Harbour');
      await p.key('a', 1200);
      assert.deepEqual(await p.ev("return [...document.querySelectorAll('.place [data-waits] .place-question')].map((c) => c.textContent)"), ['Should the music start before the first boat is seen?'], 'a rule is no question: it is read in Settings');
      await p.key('Esc', 400);
      await p.key('j', 700);
      await p.key('1', 700);
      assert.equal((await p.seen()).corner, 'Look at a suggested rule');
      await p.key('j', 1200);
      assert.equal(await here(p), 'settings');
      // Answered there: gone from the corner when he is back.
      f.answers['/api/board/rules/waiting'] = () => ({ project: 'film', waiting: 0, since: null, next: null });
      await p.key('f', 100);
      await p.press('.page .frame-view', 1200);
      assert.equal(await here(p), 'film');
      assert.equal((await p.seen()).corner, null);
      await close();
    }
    {
      // A daemon that has no such read is asked once, and nothing else changes.
      const { d, p, close } = await film(chrome, [0], SIZES[0], { change: (x) => { x.answers['/api/board/rules/waiting'] = 'missing'; } });
      await p.key('j');
      await p.key('1', 900);
      assert.deepEqual([(await p.seen()).who, (await p.seen()).corner], ['You, now', null]);
      assert.equal(d.asked.length, 1);
      await close();
    }
  } finally { await chrome.close(); await closeAll(); }
});
