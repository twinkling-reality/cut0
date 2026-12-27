// The Story page on cut0 itself, with nothing standing in for it: an agent looks at the footage and offers two stories over
// its own tools, the film opens on them, and what the person does there is what cut0 holds and their agent hears. Every clip
// is a colour, every name made up.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { boardGet, bearer, tool } from './helpers.mjs';
import { onStory, pause, skip } from './story-open.mjs';
import { extractorActor } from '../src/store.mjs';
import { sheetsOf } from '../src/happenings/write.mjs';

const P = 'made';
const OWNER_READER = { owner: true, seen: () => true, speechSeen: () => true, shown: () => true };
const TITLES = ['The boat will not start', 'A gull takes the bread', 'The motor runs', 'They eat on the quay', 'The rope snaps', 'The lamp is lit'];

// Six things that happened on two days: a clip each, hours apart, and two of them a clip more.
function filmed({ d, clips }) {
  const vision = extractorActor('vision', 'apple', 'test');
  clips.forEach((c, i) => {
    const n = i < 6 ? i : i - 6;
    const at = `2026-06-0${n < 3 ? 1 : 2}T${String(8 + (n % 3) * 4).padStart(2, '0')}:${i < 6 ? '00' : '01'}:00+02:00`;
    d.store.observe(d.store.startRun(vision, P, { asset: c.asset }), [{ name: 'meta.taken', about: { asset: c.asset }, value: { time: at } }]);
  });
}
const read = async (d) => (await boardGet(d, `/api/board/story/stories?project=${P}`)).json;
const happened = async (d) => (await boardGet(d, `/api/board/story/happenings?project=${P}`)).json.happenings;
const at = (h, job, feel, more = {}) => ({ happening: h.id, job, feel, why: `${job}, as it is seen there.`, ...more });

test('a film with nothing cut opens on its stories once there are any, and what is done there is what cut0 holds', { timeout: 600000, skip }, () => onStory(async ({ d, tab, ev, wait, key, press, type, words, story, still, open, shot }) => {
  const inFront = () => ev('return document.querySelector(".frame-view.on, .frame-view[aria-current]")?.innerText ?? null');
  const front = async (name) => { await wait(`[...document.querySelectorAll(".frame-view")].some((x) => (x.classList.contains("on") || x.getAttribute("aria-current") || x.getAttribute("aria-selected") === "true") && /^${name}$/i.test(x.innerText.trim()))`); };
  // Nothing is told of it: the film is in front, and Story shows what was filmed, by its days.
  await open('');
  await front('Film');
  await open();
  await wait('document.querySelectorAll(".sp-cell").length === 6');
  assert.deepEqual(await words('.sp-date'), ['Mon 1 Jun', 'Tue 2 Jun']);
  assert.match((await words('.sp-title'))[0], /^Mon 1 Jun, 08:00$/);

  // An agent looks at it and writes it down: the page has the titles without being opened again.
  const token = d.leadToken;
  const said = async (name, body) => { const r = await tool(d, token, name, { project: P, ...body }); assert.ok(r.status < 300, `${name}: ${r.status} ${r.text}`); return r.json; };
  const sheets = sheetsOf(d.store, P, OWNER_READER);
  assert.equal(sheets.length, 6);
  await said('look_at_happenings', { form: `N1 = the tall one in the green jumper\n${sheets.map((s, i) => { const l = String.fromCharCode(65 + i); return [`${l} ${s.h.id}.${s.code} | ${TITLES[i]} | N1 is there, and then it turns out otherwise | calm | an opening | rope | the shore`, ...s.rows.map((r) => `${l}${r.n} | N1 stands there`)].join('\n'); }).join('\n')}` });
  await wait(`document.querySelector(".sp-cell").getAttribute("aria-label").startsWith("${TITLES[0]}")`);
  const h = await happened(d);
  assert.deepEqual(h.map((x) => x.title), TITLES);

  // It offers two stories: they stand there, and from now on the film opens on them.
  await said('propose', { stories: [
    { name: 'Will it run', does: 'We want them to get out, and wait with them.', costs: 'The evening is short.', moments: [at(h[0], 'The wish', -0.6, { technique: 'callback', sets_up: h[2].id, instead: [h[4].id] }), at(h[1], 'And worse', -0.8), at(h[3], 'They wait', 0.1), at(h[2], 'It runs', 0.9, { answers: h[0].id })] },
    { name: 'The evening', does: 'It is about being tired together.', costs: 'Nobody wonders whether they get out.', moments: [at(h[5], 'The last picture', -0.1), at(h[3], 'What it was for', 0.7), at(h[1], 'A laugh', 0.5), at(h[0], 'The work', 0.2)] }] });
  await wait('document.querySelectorAll(".sp-story").length === 2');
  await open('');
  await front('Story');
  await wait('document.querySelectorAll(".sp-moments .sp-moment:not([disabled])").length === 4');
  await still();
  let s = await story();
  assert.deepEqual([s.name, s.names, s.line], ['Will it run', ['Will it run', 'The evening'], [0, 1, 3, 2].map((i) => h[i].id)]);
  await shot('real');
  await open('&view=film');
  await front('Film');
  assert.equal(await ev('return !!document.querySelector(".sp")?.getClientRects().length'), false, 'who asks for Film gets Film');

  // Another in its place, one put in, one taken out, what a place is for, and how well it goes there.
  await open();
  await press(`.sp-moment[data-happening="${h[0].id}"]`);
  await press(`.sp-other[data-instead="${h[4].id}"]`);
  await still();
  const yours = async () => (await read(d)).stories.find((x) => x.state === 'yours');
  await wait('document.querySelectorAll(".sp-story").length === 3');
  assert.deepEqual((await yours()).moments.map((m) => m.happening), [4, 1, 3, 2].map((i) => h[i].id));
  await press(`.sp-cell[data-happening="${h[5].id}"]`);
  await key('Enter');
  await still();
  assert.deepEqual((await yours()).moments.map((m) => m.happening), [4, 5, 1, 3, 2].map((i) => h[i].id));
  await press('.sp-moment.on .sp-job');
  await wait('document.activeElement?.matches(".sp-job-field")');
  await type('A light');
  await key('Enter');
  await wait('document.querySelector(".sp-moment.on .sp-job").innerText === "A light"');
  await key('ArrowUp', 8);
  await pause(400);
  const lit = (await yours()).moments[1];
  assert.deepEqual([lit.job, lit.feel > -0.7], ['A light', true]);
  await press(`.sp-moment[data-happening="${h[1].id}"]`);
  await key('Backspace');
  await still();
  assert.deepEqual((await yours()).moments.map((m) => m.happening), [4, 5, 3, 2].map((i) => h[i].id));
  s = await story();
  assert.deepEqual([s.name, s.line], ['Yours', [4, 5, 3, 2].map((i) => h[i].id)]);
  assert.deepEqual((await read(d)).stories[0].moments.map((m) => m.happening), [0, 1, 3, 2].map((i) => h[i].id), "the agent's stays as it was");
  await key('z');
  await pause(400);
  assert.deepEqual((await yours()).moments.map((m) => m.happening), [4, 5, 1, 3, 2].map((i) => h[i].id));

  // What sets something up is moved behind it: what that does to the story is said over the line, until it is back.
  const costs = 'document.querySelector(".sp-cost").innerText';
  assert.doesNotMatch(await ev(`return ${costs}`), /it now/);
  await press(`.sp-moment[data-happening="${h[4].id}"]`);
  for (let i = 0; i < 4; i++) await key('ArrowRight', 8);
  await wait(`/^But \\u201cIt runs\\u201d answers \\u201cThe wish\\u201d, and stands before it now\\.(?!.*sets up)/s.test(${costs})`);
  // What is another in it than in the agent's is said in one sentence, and none of the steps.
  assert.match(await ev('return document.querySelector(".sp-story.on .sp-does").textContent'), /^Will it run, with \u201c.+\u201d and \u201c.+\u201d, without \u201c.+\u201d\.$/);
  assert.doesNotMatch(await ev('return document.querySelector(".sp-story.on .sp-does").textContent'), /\d/);
  for (let i = 0; i < 4; i++) { await key('z'); await pause(200); }
  await wait(`!/it now/.test(${costs})`);
  assert.deepEqual((await yours()).moments.map((m) => m.happening), [4, 5, 1, 3, 2].map((i) => h[i].id));

  // Said at a place, and chosen: that is what their agent hears.
  await press(`.sp-moment[data-happening="${h[3].id}"]`);
  await press('.sp-tell .cut-field');
  await type('Is it too long here?');
  await key('Enter');
  await wait('document.querySelector(".sp-asked")');
  await ev('document.activeElement.blur()');
  await press('[data-act="choose"]');
  await wait('document.querySelector(".sp-chosen")');
  const now = await read(d);
  const own = now.stories.find((x) => x.state === 'yours');
  assert.equal(now.chosen, own.id);
  assert.deepEqual(own.asks.map((a) => [a.text, a.happening]), [['Is it too long here?', h[3].id]]);

  // What happens there in their words, and somebody's name for the whole film: over what the agent wrote, and it is told so.
  const front1 = '.sp-side .sp-title .sp-write';
  await press(front1);
  await ev('document.activeElement.select(); return true;');
  await type('The long table');
  await key('Enter');
  await wait(`document.querySelector('.sp-cell[data-happening="${h[3].id}"]').getAttribute("aria-label").startsWith("The long table")`);
  await press('.sp-person');
  await wait('document.activeElement?.matches(".sp-naming")');
  await type('Ada');
  await key('Enter');
  await wait('document.querySelector(".sp-who").innerText === "In it: Ada"');
  await still();
  let told = await happened(d);
  assert.deepEqual([told[3].title, told[3].theirs, told.map((x) => x.who.map((w) => w.name).join())], ['The long table', ['title'], told.map(() => 'Ada')]);
  assert.deepEqual(await words('.sp-said'), [''], 'nothing was refused');
  // Emptied, what the agent wrote stands again.
  await press(front1);
  await ev('document.activeElement.select(); return true;');
  await key('Backspace');
  await key('Enter');
  await wait(`document.querySelector('.sp-side .sp-title .sp-write')?.value === "${TITLES[3]}"`);
  told = await happened(d);
  assert.deepEqual([told[3].title, told[3].theirs ?? null], [TITLES[3], null]);

  // And it is all there when the page is opened again.
  await open('');
  await front('Story');
  await wait('document.querySelectorAll(".sp-story").length === 3');
  assert.deepEqual((await story()).names, ['Will it run', 'Yours', 'The evening']);
  assert.equal(await ev('return document.querySelectorAll(".sp-chosen").length'), (await story()).name === 'Yours' ? 1 : 0);
  void [tab, inFront, bearer];
}, { real: filmed }));
