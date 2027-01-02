// Learned, the first part of Techniques (src/board/learned.js), in headless Chrome on a stand-in daemon with
// made-up entries: he is asked before anything is told; at his pick the moment plays once in both, its line in
// the picture of its sound; what he did stands as it happened, with no word of right or wrong.
// Opened by learned-open.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { READY, page, pause, skip } from './learned-open.mjs';

const day = (n) => `2026-01-${String(n).padStart(2, '0')}T10:00:00Z`;
const V = Object.fromEntries(Array.from({ length: 8 }, (_, i) => [`v${i + 1}`, { id: `b${i + 1}0`, label: `v${i + 1}` }]));
const side = (v, at_s = 2.5) => ({ version: V[v], clip: null, from_s: 0.5, to_s: 4, at_s });
const agents = (broke, check = { id: 'q1', says: 'No cut inside a spoken word', measure: 'word.cut' }) => ({
  rule: { id: 'q1', text: 'Never cut inside a word.' }, since: day(3), check, said: 2, broke: broke.map((v) => V[v].id), held_since: V.v6,
  versions: Object.entries(V).map(([k, v], i) => ({ ...v, part: 'Opening', broke: broke.includes(k), when: i < 2 ? 'before' : i === 2 ? 'note' : 'after', at: day(i + 1) })),
});
const note = (id, v, n, words) => ({ id, words, at: day(n), version: V[v], guess: false });
// Two he has not told apart, the older one first in the read; one he has; one a chat kept for him.
const made = () => ({
  entries: [
    { id: 't5', name: 'A shot too short to read', line: 'It is gone before the eye has found it.', see: 'picture', technique: null, from_film: { id: 'film', title: 'A made-up trip' }, note: note('k5', 'v2', 2, 'It is gone before I see it.'), wrong: side('v2'), right: side('v4'), you: [], agents: agents(['v2'], null) },
    { id: 't9', name: 'Hold', line: 'The shot stays.', see: 'picture', technique: 'hold', from_film: { id: 'film', title: 'A made-up trip' }, note: note('k9', 'v7', 9, 'Let it stay.'), wrong: side('v7'), right: side('v8'), you: [{ did: 'told-apart', at: day(9), right: true, where: { version: V.v8, shot: null, film: null } }], agents: agents(['v7']) },
    { id: 't1', name: 'A cut inside a word', line: 'The cut comes before the word is over.', see: 'sound', technique: null, from_film: { id: 'film', title: 'A made-up trip' }, note: note('k1', 'v3', 3, 'You cut him off in the middle of a word.'), wrong: side('v3'), right: side('v6'), you: [], agents: agents(['v3', 'v5']) },
    { id: 'p7', kept: true, name: 'J-cut', line: 'The sound comes first.', see: null, technique: 'j-cut', from_film: { id: 'film', title: 'A made-up trip' }, note: null, wrong: null, right: side('v8'), you: [{ did: 'asked', at: day(1) }], agents: null },
  ],
  offered: [],
  place: { version: V.v8, shot: 4, from_s: 0.5, to_s: 4, at_s: 2.5, so: true, word: 'harbour' },
  label: (id) => Object.values(V).find((v) => v.id === id)?.label ?? null,
  sound: (q) => {
    const cut = q.get('version') !== V.v6.id;
    const levels = Uint8Array.from({ length: 70 * 144 }, (_, i) => (i * 7) % 200);
    return { called: { name: 'Spectrogram', line: 'A picture of sound: time runs left to right.' }, lufs: -20, words_known: true, heard: cut ? [{ kind: 'music', in_s: 2.5, out_s: 4 }] : [],
      words: [{ text: 'the', in_s: 1.2, out_s: 1.6 }, { text: 'harbour', in_s: 2.2, out_s: 2.9, ...(cut ? { cut: true } : {}) }],
      cuts: cut ? [{ at_s: 2.5, word: { text: 'harbour', in_s: 2.2, out_s: 2.9 } }] : [],
      picture: { cols: 70, rows: 144, hop_s: 0.05, floor_db: -100, lowest_hz: 80, highest_hz: 7600, levels: Buffer.from(levels).toString('base64') } };
  },
});
const NAMES = "return [...document.querySelectorAll('.ln-card')].map((e) => e.textContent);";
const YOU = "return [...document.querySelectorAll('.ln-lesson[data-who=you] dl > div')].map((e) => [...e.children].map((x) => x.innerText.replace(/\\n/g, ' | ')));";
const acts = (d) => d.acts.filter((o) => o.op.startsWith('learned'));

test('he is asked before anything is told; at his pick the moment plays once in both; what he did stands as it happened', { skip, timeout: 240000 }, async () => {
  await page(made(), '?rule=learned:t1', async ({ d, ev, wait, key, press, shot, ran, words }) => {
    await wait(READY);
    // Not told apart first, the newest of them before the older; a name tells nothing yet.
    assert.deepEqual(await ev(NAMES), ['Your note on v3', 'Your note on v2', 'Hold', 'J-cut']);
    let said = await words();
    assert.match(said, /Listen to both\. Which one would you keep\?/);
    for (const no of ['A cut inside a word', 'before the word is over', 'v6', 'Cut', 'Never cut']) assert.ok(!said.includes(no), no);
    await shot('ask');
    // One press plays it whole; with the key, the other after it.
    await press('.ln-side .ln-play');
    await wait('return window.ran.length === 1 && !window.ran[0].open;');
    await ev('window.ran.length = 0;');
    await key('space');
    await wait('return window.ran.length >= 2 && window.ran[1].to > 1.6;');
    const [one, two] = await ran();
    assert.deepEqual([one.i, two.i], [0, 1]);
    assert.ok(one.from < 1.75 && one.to > 4.6, JSON.stringify(one));
    await key('space');
    // He keeps the first of them.
    await key('1');
    await key('space');
    await ev('window.ran.length = 0;');
    await key('enter');
    await wait("return document.querySelector('.ln-open')?.dataset.phase === 'told' && document.querySelectorAll('.ln-sound canvas').length === 2 && [...document.querySelectorAll('.ln-sound canvas')].every((c) => c.width > 10);");
    const [act] = acts(d);
    assert.deepEqual({ ...act, right: null, version: null }, { op: 'learned_did', project: 'film', entry: 't1', note: 'k1', did: 'told-apart', right: null, version: null });
    assert.equal(act.version, act.right ? V.v6.id : V.v3.id);
    // By itself, once: a second before the moment to a second after it, the one with the cut first.
    const strips = await ev("return [...document.querySelectorAll('.ln-side .ln-strip')].map((e) => e.innerText.trim());");
    const broken = strips.findIndex((s) => s.startsWith('v3'));
    await wait('return window.ran.length === 2 && !window.ran[1].open;');
    const shown = await ran();
    assert.deepEqual(shown.map((x) => x.i), [broken, 1 - broken]);
    for (const x of shown) assert.ok(x.from >= 2.4 && x.from < 2.8 && x.to > 4.2 && x.to < 4.75, JSON.stringify(x));
    await pause(600);
    assert.equal((await ran()).length, 2, 'once');
    said = await words();
    assert.match(said, /A cut inside a word/);
    assert.deepEqual(await ev("return [...document.querySelectorAll('.snd-name')].map((e) => e.textContent);"), ['Cut']);
    assert.deepEqual(await ev("return [...document.querySelectorAll('.snd-heard')].map((e) => e.textContent);"), ['Music']);
    const you = await ev(YOU);
    assert.equal(you[1][0], 'You Picked');
    assert.ok(you[1][1].startsWith(act.right ? 'v6, the one without the cut' : 'v3, the one with the cut'), you[1][1]);
    assert.equal(strips.filter((s) => s.includes('Your Pick')).length, 1);
    assert.ok(!/\b(right|wrong|correct|mistake|missed|score|streak|%)\b/i.test(said), said);
    assert.match(said, /At least twice/);
    assert.deepEqual(await ev(NAMES), ['A cut inside a word', 'Your note on v2', 'Hold', 'J-cut'], 'nothing moved from under him');
    await shot('told');
    // What such a picture is called, and what it is, in the place of the entry's words; again brings them back.
    await press('.ln-called');
    assert.match(await words(), /Spectrogram\s+A picture of sound/);
    await press('.ln-called');
    assert.match(await words(), /before the word is over/);
  });
});

test('a press ends what plays by itself and does nothing else; what is seen is asked as seen', { skip, timeout: 240000 }, async () => {
  await page(made(), '?rule=learned:t5', async ({ d, ev, wait, key, press, ran, words }) => {
    await wait(READY);
    assert.match(await words(), /Watch both\. Which one would you keep\?/);
    await press('.ln-keep');
    await wait('return window.ran.some((x) => x.open);');
    const on = await ev("return document.querySelector('.ln-card.on').textContent;");
    await key('right');
    assert.equal((await ran()).at(-1).open, false);
    const n = (await ran()).length;
    await pause(1200);
    assert.equal((await ran()).length, n, 'the other one does not follow');
    assert.equal(await ev("return document.querySelector('.ln-card.on').textContent;"), on, 'the key that ended it did nothing else');
    await key('right');
    assert.notEqual(await ev("return document.querySelector('.ln-card.on').textContent;"), on);
    assert.equal(await ev("return document.querySelectorAll('.ln-sound:not([hidden])').length;"), 0);
    assert.equal(acts(d).length, 1);
  });
});

test('a place in the film as it is now: he says, then it is shown; a word a chat kept goes with one press', { skip, timeout: 240000 }, async () => {
  const learned = made();
  learned.entries[2].you.push({ did: 'told-apart', at: day(4), right: false, where: { version: V.v3, shot: null, film: null } });
  await page(learned, '?rule=learned:t1', async ({ d, ev, wait, key, press, shot, words }) => {
    await wait("return document.querySelector('[data-act=find]')?.textContent === 'Look for it in v8';");
    await press('[data-act=find]');
    await wait("return document.querySelector('.ln-open')?.dataset.phase === 'find' && document.querySelectorAll('.ln-side').length === 1;");
    assert.match(await words(), /Shot 4 of v8[^]*Does this cut go through a word\?/);
    assert.ok(!(await words()).includes('harbour'), 'nothing is told yet');
    await key('1');
    await wait("return document.querySelector('.ln-open')?.dataset.phase === 'found';");
    assert.match(await words(), /It does\s+The cut goes through \u201charbour\u201d/);
    assert.deepEqual(acts(d), [{ op: 'learned_did', project: 'film', entry: 't1', note: 'k1', did: 'found', right: true, version: V.v8.id, shot: 4 }]);
    await shot('found');
    await key('esc');
    const you = await ev(YOU);
    assert.deepEqual(you.map((x) => x[0]), ['Said', 'You Picked', 'Found']);
    assert.ok(you[2][1].startsWith('Shot 4 of v8'), you[2][1]);
    await press('.ln-card[data-id=p7]');
    await wait(READY);
    assert.deepEqual(await ev("return [...document.querySelectorAll('.ln-lesson h3')].map((e) => e.textContent);"), ['You']);
    await press('[data-act=drop]');
    await wait("return document.querySelectorAll('.ln-card').length === 3;");
    assert.deepEqual(acts(d).at(-1), { op: 'learned_drop', project: 'film', entry: 'p7' });
  });
});

test('a film he has said nothing of opens on what cut0 found: the two, the question, and one press makes it a rule', { skip, timeout: 240000 }, async () => {
  const learned = made();
  const e = { ...learned.entries[2], id: 'w30', found: true, note: null };
  e.agents = { ...e.agents, rule: null, since: null, said: 0, versions: e.agents.versions.map((v) => ({ ...v, when: 'before' })) };
  learned.entries = [e];
  learned.ruled = ([x]) => [{ ...x, id: 't77', found: false, agents: { ...agents(['v3', 'v5']), said: 1 } }];
  await page(learned, '?rule=learned', async ({ d, ev, wait, press, words, shot }) => {
    await wait(READY);
    assert.deepEqual(await ev(NAMES), ['Found in v3']);
    const said = await words();
    assert.match(said, /Listen to both\. Which one would you keep\?/);
    assert.ok(!said.includes('A cut inside a word'));
    await shot('found-by-cut0');
    await press('.ln-keep');
    await wait("return document.querySelector('[data-act=rule]')?.textContent === 'Make Rule';");
    assert.match(await words(), /A cut inside a word/);
    assert.deepEqual((await ev(YOU)).map((x) => x[0]), ['You Picked']);
    assert.deepEqual(await ev("return [...document.querySelectorAll('.ln-lesson[data-who=agents] dl > div')].map((x) => x.innerText.replace(/\\s+/g, ' ').trim());"), ['Found In v3 and v5'], 'nothing is broken or kept before it is a rule');
    await press('[data-act=rule]');
    await wait("return document.querySelector('.ln-card.on')?.dataset.id === 't77';");
    assert.deepEqual(d.acts.filter((o) => o.op === 'rule'), [{ op: 'rule', project: 'film', text: 'Never cut inside a word.', level: 'work' }]);
    assert.equal(await ev("return document.querySelector('.ln-open').dataset.phase;"), 'told', 'he is not asked again');
    assert.equal(await ev("return document.querySelectorAll('[data-act=rule]').length;"), 0);
  });
});

test('while cut0 still listens the page says so, then opens what it found, or the next group where it found nothing', { skip, timeout: 240000 }, async () => {
  const learned = { ...made(), looking: true };
  const found = { ...learned.entries[2], id: 'w30', found: true, note: null };
  learned.entries = [];
  await page(learned, '?rule=learned', async ({ ev, wait, words, shot }) => {
    await wait("return !!document.querySelector('.ln-looking');");
    assert.match(await words(), /^\s*Listening for a cut inside a word\s*$/);
    await shot('listening');
    Object.assign(learned, { entries: [found], looking: false });
    await wait(READY);
    assert.equal(await ev("return document.querySelectorAll('.ln-looking').length;"), 0);
    assert.deepEqual(await ev(NAMES), ['Found in v3']);
  });
  Object.assign(learned, { entries: [], looking: true });
  await page(learned, '?rule=learned', async ({ wait, words }) => {
    await wait("return !!document.querySelector('.ln-looking');");
    learned.looking = false;
    await wait("return document.querySelector('.grp-strip.open') && !document.querySelector('[data-section=learned]');");
    assert.equal(await words(), '');
  });
  // Whoever did not ask for it sees no heading that comes and goes again.
  Object.assign(learned, { entries: [], looking: true });
  await page(learned, '?rule=first', async ({ ev, wait }) => {
    await wait("return document.querySelector('.grp-strip.open');");
    await pause(1200);
    assert.equal(await ev("return document.querySelectorAll('[data-section=learned]').length;"), 0);
    Object.assign(learned, { entries: [found], looking: false });
    await wait("return document.querySelector('[data-section=learned]');");
  });
});

test('every version has its name under the line, clear of the next, and each break its own', { skip, timeout: 240000 }, async () => {
  const learned = made();
  const [, hold] = learned.entries;
  hold.agents = agents(['v3', 'v5']);
  for (const v of hold.agents.versions) v.label = v.label.replace('v', 'Opening ');
  hold.agents.held_since = { ...V.v6, label: 'Opening 6' };
  await page(learned, '?rule=learned:t9', async ({ ev, wait }) => {
    await wait("return document.querySelectorAll('.ln-versions text').length > 1;");
    const { names, box } = await ev("const r = (e) => { const b = e.getBoundingClientRect(); return [b.left, b.right]; }; return { names: [...document.querySelectorAll('.ln-versions text')].map((e) => [e.textContent, ...r(e)]).sort((a, b) => a[1] - b[1]), box: r(document.querySelector('.ln-versions')) };");
    assert.deepEqual(names.map(([n]) => n), Object.keys(V));
    names.forEach(([n, a, b], i) => { assert.ok(a >= box[0] - 1 && b <= box[1] + 1, `${n} is cut off`); if (i) assert.ok(a > names[i - 1][2] + 3, `${n} is on ${names[i - 1][0]}`); });
  });
});

test('a rule of an earlier film says what this film made of it under what that one did; what he told apart there is not asked again', { skip, timeout: 240000 }, async () => {
  const learned = made();
  const e = learned.entries[2];
  Object.assign(e, { from_film: { id: 'first', title: 'The film before' }, you: [{ did: 'told-apart', at: day(4), right: true, where: { version: V.v6, shot: null, film: { id: 'first', title: 'The film before' } } }] });
  e.agents.here = { versions: [1, 2, 3].map((n) => ({ id: `b9${n}`, label: `Arrival ${n}`, broke: false, at: day(20 + n) })), broke: [], kept: 3 };
  await page(learned, '?rule=learned:t1', async ({ d, ev, wait, words, shot }) => {
    await wait("return document.querySelector('.ln-here');");
    assert.equal(await ev("return document.querySelector('.ln-open').dataset.phase;"), 'told');
    assert.ok(!(await words()).includes('Which one would you keep'));
    assert.deepEqual(await ev("const t = (s) => [...document.querySelectorAll(s)].map((x) => x.textContent); return [t('.ln-lesson[data-who=agents] .ln-film'), t('.ln-here > p')];"), [['The film before', 'A made-up trip'], ['A made-up trip', 'Kept in all 3 versions']]);
    assert.equal(await ev("return document.querySelectorAll('.ln-versions').length;"), 2);
    assert.equal(await ev("return document.querySelectorAll('.ln-here .broke').length;"), 0);
    const you = await ev(YOU);
    assert.equal(you.filter(([k]) => k === 'You Picked').length, 1, JSON.stringify(you));
    assert.match(you[1][1], /The film before, \d+ Jan/);
    await shot('later-film');
    d.refused.length = 0; // The earlier film's own shots: the stand-in has one film.
  });
  e.you = [];
  await page(learned, '?rule=learned:t1', async ({ d, wait, words }) => {
    await wait("return document.querySelector('.ln-open')?.dataset.phase === 'ask';");
    assert.match(await words(), /Which one would you keep\?\s*From The film before/);
    d.refused.length = 0;
  });
});

test('where the files do not say where the sound is cut the line stays grey and it is said once', { skip, timeout: 240000 }, async () => {
  const learned = made();
  const e = learned.entries[1];
  Object.assign(e.agents, { broke: [], held_since: null, unsaid: 'The file does not say where the sound is cut.' });
  for (const v of e.agents.versions) Object.assign(v, { broke: null, unsaid: true });
  await page(learned, '?rule=learned:t9', async ({ ev, wait, words }) => {
    await wait(READY);
    assert.deepEqual(await ev("return [...new Set([...document.querySelectorAll('.ln-versions path')].map((p) => p.getAttribute('class')))];"), ['before']);
    assert.equal((await words()).split('The file does not say where the sound is cut.').length, 2);
    assert.ok(!/Broken In|Kept Since/.test(await words()));
  });
});

test('thirty of them stand in one row that scrolls in its place; an id that is gone opens the first', { skip, timeout: 240000 }, async () => {
  const learned = made();
  const [, hold] = learned.entries;
  learned.entries = Array.from({ length: 30 }, (_, i) => ({ ...hold, id: `t${100 + i}`, name: `Hold ${i + 1}`, note: { ...hold.note, at: day(i + 1) } }));
  await page(learned, '?rule=learned:t999', async ({ ev, wait, key }) => {
    await wait(READY);
    assert.deepEqual(await ev("const all = [...document.querySelectorAll('.ln-card')]; return [all.length, all[0].textContent, all.at(-1).textContent, all.findIndex((e) => e.classList.contains('on'))];"), [30, 'Hold 30', 'Hold 1', 0], 'the newest first');
    for (let i = 0; i < 12; i++) await key('right');
    const at = await ev("const on = document.querySelector('.ln-card.on'); const [a, b] = [on.getBoundingClientRect(), on.parentNode.getBoundingClientRect()]; return { name: on.textContent, inside: a.left >= b.left - 1 && a.right <= b.right + 1, page: document.documentElement.scrollWidth <= innerWidth, rows: new Set([...document.querySelectorAll('.ln-card')].map((e) => e.offsetTop)).size };");
    assert.deepEqual(at, { name: 'Hold 18', inside: true, page: true, rows: 1 });
  });
});
