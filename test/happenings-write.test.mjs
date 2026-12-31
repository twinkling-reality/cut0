// Writing down what somebody saw who looked at the footage (src/happenings/write.mjs): all of a form or nothing, faults with
// their line, the people by how they look, happenings joined, parted and moved, and what the person wrote stays on top.
import assert from 'node:assert/strict';
import path from 'node:path';
import { test } from 'node:test';
import { happeningsForAgent } from '../src/door-tools/happenings.mjs';
import { lookAtHappenings, spanOf } from '../src/door-tools/look.mjs';
import { readForm } from '../src/happenings/form.mjs';
import { happeningNow, leftToLook, readHappenings } from '../src/happenings.mjs';
import { tieDescribed } from '../src/happenings/persons.mjs';
import { holdNow, rowsOf, sheetsOf, writeForm } from '../src/happenings/write.mjs';
import { SILENCE_MS, allLooking, doneLooking, nowLooking, workingOn } from '../src/happenings/working.mjs';
import { DAEMON, OWNER, agentActor, openStore } from '../src/store.mjs';
import { THINGS, madeTrip } from './happenings-made.mjs';
import { tempDir } from './temp-folder.mjs';

const reader = (store) => ({ owner: false, seen: (p, cls) => cls === 'D', shown: (x) => { const h = store.heldOf(x.asset); return !h || (Array.isArray(h) && x.in_s !== undefined && !h.some(([a, b]) => x.in_s < b && x.out_s > a)); }, speechSeen: () => false, lane: 'looker' });
const film = (name, things = THINGS) => { const store = openStore(path.join(tempDir(name), 'cut0.db')); const made = madeTrip(store, 'trip', things); const who = agentActor('looker', { tool: 'test' }); return { store, made, who, read: reader(store), write: (text, env = who, r = reader(store)) => writeForm(store, env, 'trip', text, r) }; };
const refused = (f) => { try { f(); } catch (e) { return e.problems; } return null; };
// A form that says something of every row: say(row) gives a line, or nothing for a plain one.
const filled = (s, letter, title, say = () => null) => [`${letter} ${s.h.id}.${s.code} | ${title} | They do it, and then it turns out otherwise | calm | an opening | mug | the shore`, ...s.rows.map((r) => `${letter}${r.n} | ${say(r.n) ?? `somebody does a thing of the ${title}, the ${r.n}. time`}`)].join('\n');
const count = (store) => store.db.prepare('SELECT COUNT(*) n FROM events').get().n;

test('a form is written down whole: the happening, a line for each clip, and the people under one key', () => {
  const { store, made, write, read } = film('look-write'); const [boat] = sheetsOf(store, 'trip', read);
  const out = write(`N1 = the bald bearded one in orange\nN2 = the woman in the yellow coat\n${filled(boat, 'A', 'N1 falls into the water', (n) => (n === 2 ? 'N1 hands a mug to N2 | 3.2 | wide; still | kettle, rope | blurred' : null))}`);
  assert.deepEqual(out.people, { N1: 'P1', N2: 'P2' }); assert.deepEqual(out.wrote, { happenings: 1, clips: 6 });
  const h = readHappenings(store, 'trip', read).happenings[0]; assert.equal(h.title, 'The bald bearded one in orange falls into the water'); assert.equal(h.seen, 'watched'); assert.equal(h.by.what, 'agent'); assert.deepEqual(h.who.map((p) => p.looks), ['the bald bearded one in orange', 'the woman in the yellow coat']);
  const c = h.clips[1]; assert.equal(c.asset, made.of('boat')[1]); assert.equal(c.what, 'The bald bearded one in orange hands a mug to the woman in the yellow coat'); assert.equal(c.at_s, 3.2); assert.deepEqual(c.words, ['kettle', 'rope']); assert.equal(c.wrong, 'blurred');
  assert.equal(store.getRangeFact(c.fact).source, 'agent'); assert.equal(store.getRangeFact(c.fact).checked, 'unverified', 'an agent\'s word, not the person\'s'); assert.equal(leftToLook(readHappenings(store, 'trip', read).happenings).length, 6); store.close();
});

test('with one fault nothing is written, and every fault is told with its line', () => {
  const { store, write, read } = film('look-faults'); const [a, b] = sheetsOf(store, 'trip', read); const was = count(store);
  const text = `${filled(a, 'A', 'One', (n) => (n === 1 ? 'P4 comes in' : n === 3 ? 'late | 99' : null))}\n${filled(b, 'B', 'Two').split('\n').slice(0, -2).join('\n')}\nwhat is this`; const f = refused(() => write(text));
  assert.deepEqual(f.map((x) => x.field), ['line 2', 'line 4', 'line 11', 'line 12']); assert.match(f[0].fix, /P4.*N1/); assert.match(f[1].fix, /second 99/); assert.match(f[2].fix, /row 4 to 5/); assert.match(f[3].fix, /not read/); assert.equal(count(store), was);
  assert.match(refused(() => write(filled(a, 'A', 'One').replace(`.${a.code}`, '.0000')))[0].fix, /no longer what it was/); assert.equal(count(store), was); store.close();
});

test('two who look at once: new people get numbers of their own, one who is described the same is one, and two can be made one later', () => {
  const { store, write, read } = film('look-two'); const [a, b, c] = sheetsOf(store, 'trip', read);
  write(`N1 = the bald bearded one in orange\n${filled(a, 'A', 'Boat', () => 'N1 rows')}`); const second = write(`N1 = a man with a beard and an orange coat\nN2 = The bald bearded one in orange.\n${filled(b, 'A', 'Market', (n) => (n === 1 ? 'N1 buys bread' : 'N2 waits'))}`, agentActor('other', { tool: 'test' }));
  assert.deepEqual(second.people, { N1: 'P2', N2: 'P1' }); write('P2 = P1'); write(`${filled(c, 'A', 'Kite', () => 'P2 runs')}`);
  const hs = readHappenings(store, 'trip', read).happenings; assert.deepEqual(hs[1].who.map((p) => p.key), ['p1']); assert.equal(hs[1].clips[0].what, 'The bald bearded one in orange buys bread'); assert.equal(hs[2].clips[0].what, 'The bald bearded one in orange runs'); store.close();
});

test('who is described and not named by key is the one of that day it can only be, and nobody where it could be two or a stranger', () => {
  const { store, write, read } = film('look-described'); const [a, b] = sheetsOf(store, 'trip', read); const whos = (i) => readHappenings(store, 'trip', read).happenings[i].clips.map((c) => (c.who ?? []).join(' '));
  const says = ['the bald one in orange rows', 'the one with the blond ponytail in pink helps the man with no hair', 'the older one with the red bobble hat in blue and the one in pink laugh', 'the man in pink walks past', 'an orange boat by the red house', 'the one in the hat waves'];
  write(`N1 = the bald bearded man in orange\nN2 = the woman in pink with the green hat\nN3 = the older man in blue with the red hat\n${filled(a, 'A', 'The one in orange falls in', (n) => says[n - 1])}`);
  assert.deepEqual(whos(0), ['p1', 'p2', 'p3 p2', '', '', '']); assert.equal(readHappenings(store, 'trip', read).happenings[0].title, 'The bald bearded man in orange falls in');
  const out = write(`N1 = the grey-haired one with the red hat in blue\n${filled(b, 'B', 'Two', () => 'N1 pays')}`); assert.match(out.line, /P4 may be P3, the older man in blue with the red hat: if they are one, write P4 = P3\./); write('P4 = P3'); assert.deepEqual(new Set(whos(1)), new Set(['p3']));
  assert.equal(tieDescribed('the one in blue waves', [{ key: 'p3', looks: 'the man in blue with the red hat', near: false }]), 'the one in blue waves', 'of another day their colour alone says nothing'); store.close();
});

test('once the person says who it is, every line says so; an agent needs their words for it, and a private name stays with them', () => {
  const { store, write, read } = film('look-names'); const [a] = sheetsOf(store, 'trip', read); write(`N1 = the bald bearded one in orange\n${filled(a, 'A', 'Boat', () => 'N1 rows')}`);
  assert.match(refused(() => write('P1 is Teo'))[0].fix, /person's to give/); writeForm(store, OWNER, 'trip', 'P1 is Teo');
  assert.equal(readHappenings(store, 'trip').happenings[0].clips[0].what, 'Teo rows'); assert.ok(!JSON.stringify(readHappenings(store, 'trip', read)).includes('Teo'), 'not shared'); assert.equal(readHappenings(store, 'trip', { ...read, seen: () => true }).happenings[0].clips[0].what, 'Teo rows');
  const { store: s2, write: w2, read: r2 } = film('look-names-2'); const [b] = sheetsOf(s2, 'trip', r2); w2(`N1 = the bald bearded one in orange\n${filled(b, 'A', 'Boat', () => 'N1 rows')}`); w2('P1 is Teo: "that\'s Teo with the beard"'); assert.equal(readHappenings(s2, 'trip', r2).happenings[0].clips[0].what, 'Teo rows'); store.close(); s2.close();
});

test('happenings are joined, parted and clips moved in words, an old name still leads there, and what the person put together stays', () => {
  const { store, made, write, read } = film('look-arrange'); const of = (id) => readHappenings(store, 'trip', read).happenings.find((h) => h.clips.some((c) => c.asset === id)); const [a, b, c] = sheetsOf(store, 'trip', read);
  write(`join ${a.h.id} ${b.h.id}`); assert.equal(of(made.of('boat')[0]).clips.length, 11); assert.equal(happeningNow(store, 'trip', b.h.id).id, a.h.id);
  write(`A ${c.h.id}.${c.code}\npart A5`); assert.equal(of(made.of('kite')[0]).clips.length, 4); const later = of(made.of('kite')[6]); assert.equal(later.clips.length, 4); assert.notEqual(later.id, c.h.id);
  assert.match(refused(() => write(`A ${later.id}\nmove A1-2 to ${c.h.id}`))[0].fix, /which rows A has is not said/); assert.match(refused(() => write('A1 | they fly it'))[0].fix, /no line says which happening A is/);
  const code = (id) => `${id}.${sheetsOf(store, 'trip', read, { ids: [id] })[0].code}`; write(`A ${code(later.id)}\nmove A1-2 to ${c.h.id}`); assert.equal(of(made.of('kite')[5]).id, c.h.id); assert.equal(of(made.of('kite')[6]).clips.length, 2);
  writeForm(store, OWNER, 'trip', `join ${c.h.id} ${later.id}`); assert.equal(of(made.of('kite')[7]).clips.length, 8); assert.match(refused(() => write(`A ${code(c.h.id)}\npart A3`))[0].fix, /ask them/); store.close();
});

test('clips that come later are all that is left to look at, a later look goes on top, and what was written can be taken back', () => {
  const { store, made, write, read } = film('look-later'); for (const s of sheetsOf(store, 'trip', read)) write(filled(s, 'A', s.h.id)); assert.equal(sheetsOf(store, 'trip', read).length, 0);
  madeTrip(store, 'trip', [{ name: 'boat', at: '2024-06-01T09:03:30+02:00', clips: 2, cam: 'B', files: 'P' }], { seed: 8, first: 700, create: false, looks: made.looks });
  const [left, ...none] = sheetsOf(store, 'trip', read); assert.equal(none.length, 0); assert.equal(left.fresh, true); assert.equal(left.rows.length, 2); const out = write(`A ${left.h.id}.${left.code}\nA1-2 | the boat again, from the side`); assert.equal(out.wrote.clips, 2); assert.equal(sheetsOf(store, 'trip', read).length, 0);
  const [again] = sheetsOf(store, 'trip', read, { ids: [left.h.id] }); assert.equal(again.rows.length, 8); write(filled(again, 'A', 'A better title')); const now = () => readHappenings(store, 'trip', read).happenings[0]; assert.equal(now().title, 'A better title');
  write(`A ${left.h.id}\ntake back A`); assert.equal(now().title, left.h.id); write(`A ${left.h.id}.${again.code}\ntake back A3`); assert.equal(now().clips[2].what, null); assert.equal(now().seen, 'part'); assert.equal(sheetsOf(store, 'trip', read)[0].rows.length, 1);
  writeForm(store, OWNER, 'trip', `A ${left.h.id} | The day we rowed`); const [third] = sheetsOf(store, 'trip', read, { ids: [left.h.id] }); write(filled(third, 'A', 'Another title')); assert.equal(now().title, 'The day we rowed', 'the person\'s own words stay on top'); store.close();
});

test('what was written of a clip that is held back since is told to nobody but the person', () => {
  const { store, made, write, read } = film('look-held'); for (const s of sheetsOf(store, 'trip', read)) write(`N1 = the one in a quokka hat\n${filled(s, 'A', 'The kite crashes', (n) => (s.h.clips[n - 1].asset === made.of('kite')[2] ? 'N1 breaks it' : null))}`.replace(/^N1.*\n/, s.h.clips.some((c) => c.asset === made.of('kite')[2]) ? '$&' : ''));
  store.hold(DAEMON, { asset: made.of('kite')[2], hold: true }); const theirs = JSON.stringify(readHappenings(store, 'trip', read)); const kite = readHappenings(store, 'trip', read).happenings[2]; assert.equal(kite.clips.length, 7); assert.equal(kite.title, null); assert.ok(!/breaks it|quokka/.test(theirs)); assert.equal(readHappenings(store, 'trip').happenings[2].title, 'The kite crashes');
  assert.ok(!JSON.stringify(lookAtHappenings({ project: 'trip', most: 20, again: [kite.id] }, { store, env: null, reader: read })).includes('quokka')); store.close();
});

test('a form for a sheet from before something was held back is not taken, also where only some seconds of a clip are', () => {
  const { store, write, read } = film('look-held-since'); const [a] = sheetsOf(store, 'trip', read); const id = a.rows[1].clips[0].asset; store.hold(DAEMON, { asset: id, hold: [[2, 4]] });
  const text = (code) => `A ${a.h.id}.${code} | They row and somebody weeps\n${a.rows.map((r) => `A${r.n} | ${r.n === 2 ? 'a quokka weeps | 3' : 'they row'}`).join('\n')}`; assert.match(refused(() => write(text(a.code)))[0].fix, /held back/);
  assert.ok(!JSON.stringify(readHappenings(store, 'trip', read)).includes('quokka')); const now = sheetsOf(store, 'trip', read)[0]; assert.notEqual(now.code, a.code); assert.equal(write(text(now.code).replace('a quokka weeps | 3', 'she rows | 1')).wrote.clips, 6); store.close();
});

test('one of a hundred clips is looked at in parts of a few pages, in any order, and none of them is lost where another says that a clip could not be seen', () => {
  const dir = tempDir('look-party'); const store = openStore(path.join(dir, 'cut0.db')); madeTrip(store, 'trip', [{ name: 'feast', at: '2024-06-01T18:00:00Z', clips: 110, rest: 8 }]); const read = reader(store); const who = agentActor('looker', { tool: 'test' });
  const sheets = sheetsOf(store, 'trip', read); const clips = (s) => s.rows.flatMap((r) => r.clips.map((c) => c.asset)); assert.equal(new Set(sheets.map((s) => s.h.id)).size, 1); assert.ok(sheets.every((s) => clips(s).length <= 48 && !s.fresh)); assert.equal(new Set(sheets.flatMap(clips)).size, 110);
  const say = (s, title = null, unseen = 0) => writeForm(store, who, 'trip', [`A ${s.h.id}.${s.code}${title ? ` | ${title} | they eat` : ''}`, ...s.rows.map((r) => `A${r.n} | ${r.n <= unseen ? '?' : 'they dance'}`)].join('\n'), read);
  say(sheets[0], 'The feast', 2); say(sheets[2]); say(sheets[1]); const left = sheetsOf(store, 'trip', read); assert.equal(left.length, 1); assert.equal(left[0].fresh, true); assert.deepEqual(clips(left[0]), clips(sheets[0]).slice(0, 2)); store.close();
});

test('the tool gives what is left in shares that share nothing, and one happening says how it is changed', () => {
  const { store, read, who } = film('look-tool'); const ask = (a) => lookAtHappenings({ project: 'trip', ...a }, { store, env: who, reader: read }); const all = sheetsOf(store, 'trip', read);
  const hs = readHappenings(store, 'trip', read).happenings; const ids = all.map((x) => x.h.id); const [from, to] = [ids[2], ids[4]]; assert.deepEqual(spanOf(all, { from, to }, hs).map((x) => x.h.id), ids.slice(2, 5)); assert.throws(() => spanOf(all, { from: 'hp0000000000' }, hs));
  const next = ask({ most: 2, from, to }); assert.equal(next.happenings.length, 2); const text = next.happenings.map((h) => `${h.begins}A title | what | calm | open\n${Object.keys(h.rows).map((r) => `${r} | it goes on`).join('\n')}`).join('\n'); const done = ask({ form: text }); assert.equal(done.wrote.happenings, 2); assert.equal(done.left, 5);
  const one = happeningsForAgent(store, `cut0://happenings/trip/${all[0].h.id}`, read); assert.match(one.to_change, new RegExp(`${all[0].h.id}\\.${all[0].code}`)); assert.equal(one.clips[2].row, 'A3'); store.close();
});

test('the form is read as it is typed: letters, ranges, times of a minute, lists and signs around it', () => {
  const f = readForm('# a note\nA hp0123456789.ab12 (12 clips) | The kite | It crashes | - | none | kite, mug\n- A1-3 | they run | 1:05,5 | wide | rope; string | ok\nN1: the one in blue\nP3 is Ann: \u201cthat is Ann\u201d\njoin A and hp9876543210, B');
  assert.deepEqual(f.faults, []); assert.deepEqual(f.groups[0].said, { title: 'The kite', what: 'It crashes', feels: null, good_for: null, comes_back: ['kite', 'mug'], place: null }); assert.deepEqual({ ...f.rows[0], line: 0 }, { of: 'A', from: 1, to: 3, line: 0, what: 'they run', at_s: 65.5, how: 'wide', words: ['rope', 'string'], wrong: null });
  assert.deepEqual(f.says.map((s) => [s.act, s.key ?? s.of]), [['new', 'N1'], ['name', 'P3'], ['join', ['A', 'hp9876543210', 'B']]]); assert.equal(f.says[1].said, 'that is Ann');
});

test('in-work marks end when written or when the agent goes silent', () => {
  const { store, read } = film('look-working');
  const [a, b] = sheetsOf(store, 'trip', read);
  const t0 = Date.UTC(2026, 0, 1, 12, 0, 0);
  nowLooking(store, 'trip', [a.h.id, b.h.id], 'looker', { now: () => t0 });
  const active = workingOn(store, 'trip', a.h.id, { now: () => t0 + 1000 });
  assert.equal(active?.name, 'looker');
  assert.equal(active?.until, new Date(t0 + SILENCE_MS).toISOString());
  assert.equal(allLooking(store, 'trip', { now: () => t0 + 1000 }).size, 2);

  doneLooking(store, 'trip', [a.h.id]);
  assert.equal(workingOn(store, 'trip', a.h.id, { now: () => t0 + 2000 }), null);
  assert.equal(allLooking(store, 'trip', { now: () => t0 + 2000 }).size, 1);

  assert.equal(workingOn(store, 'trip', b.h.id, { now: () => t0 + SILENCE_MS + 1 }), null);
  assert.equal(allLooking(store, 'trip', { now: () => t0 + SILENCE_MS + 1 }).size, 0);
  store.close();
});

test('holdNow and rowsOf stay safe when a clip item is missing during ingest', () => {
  const { store, made } = film('look-missing-item');
  const id = made.of('boat')[0];
  assert.equal(holdNow(store, undefined), null);
  assert.equal(holdNow(store, undefined, id), null);
  store.hold(DAEMON, { asset: id, hold: true });
  assert.equal(holdNow(store, undefined, id), true);

  const many = Array.from({ length: 15 }, (_, i) => ({ asset: `a${i}` }));
  const rows = rowsOf(many, () => undefined);
  assert.equal(rows.length, 15);
  assert.deepEqual(rows.map((r) => r.n), Array.from({ length: 15 }, (_, i) => i + 1));
  store.close();
});

test('a happening with a line that is wrong is given back with what is wrong, and the others are written', () => {
  const { store, read, who } = film('look-put-right'); const [a, b, c] = sheetsOf(store, 'trip', read); const send = (form) => lookAtHappenings({ project: 'trip', form }, { store, env: who, reader: read });
  const second = (row) => filled(b, 'B', 'Second', (n) => (n === 2 ? row : null)); const text = (row) => ['N1 = the bald bearded one in orange', filled(a, 'A', 'First', (n) => (n === 1 ? 'N1 rows' : null)), second(row), filled(c, 'C', 'Third')].join('\n');
  for (const [row, why] of [['x'.repeat(321), /is 321 letters long, and at most 320/], ['the same as in IMG_0001.MOV', /has a file name or a path in it/]]) {
    const f = film('look-put-right-too'); const [, bb] = sheetsOf(f.store, 'trip', f.read); assert.equal(bb.code, b.code);
    const out = lookAtHappenings({ project: 'trip', form: text(row) }, { store: f.store, env: f.who, reader: f.read });
    assert.deepEqual([out.wrote, out.ids], [{ happenings: 2, clips: a.rows.length + c.rows.length }, [a.h.id, c.h.id]]); assert.equal(out.put_right[0].id, b.h.id); assert.match(out.put_right[0].lines[0].fix, why); assert.match(out.line, /Not written, send it again with this put right: B \(hp[0-9a-f.]+\): line 11 /);
    assert.ok(!out.line.includes('IMG_0001')); const [left] = sheetsOf(f.store, 'trip', f.read); assert.equal(left.h.id, b.h.id);
    // Whoever was described with it is the same one when it is sent again.
    const more = f.write(`N1 = the bald bearded one in orange\n${second('N1 buys bread')}`); assert.deepEqual(more.people, { N1: 'P1' }); f.store.close();
  }
  assert.ok(refused(() => send(second('x'.repeat(321)))), 'alone it is refused'); assert.ok(refused(() => send(`${text('fine')}\nwhat is this`)), 'a line that is nobody\'s');
  store.close();
});

test('when one scene changed in a multi-scene form, the others are kept and only that one is asked again', () => {
  const { store, write, read } = film('look-partial-stale');
  const [a, b, c] = sheetsOf(store, 'trip', read);
  store.hold(DAEMON, { asset: b.rows[0].clips[0].asset, hold: true });
  const text = [filled(a, 'A', 'First'), filled(b, 'B', 'Second'), filled(c, 'C', 'Third')].join('\n');
  const out = write(text);
  assert.equal(out.wrote.happenings, 2);
  assert.equal(out.wrote.clips, a.rows.length + c.rows.length);
  assert.deepEqual(out.ids, [a.h.id, c.h.id]);
  assert.deepEqual(out.again, [b.h.id]);
  assert.equal(out.skipped.length, 1);
  assert.equal(out.skipped[0].id, b.h.id);
  assert.match(out.line, new RegExp(`${b.h.id}\\.${b.code}.*ask again only for that one`));
  const leftIds = leftToLook(readHappenings(store, 'trip', read).happenings).map((x) => x.h.id);
  assert.ok(!leftIds.includes(a.h.id));
  assert.ok(leftIds.includes(b.h.id));
  assert.ok(!leftIds.includes(c.h.id));

  // A single-scene stale form still refuses cleanly with the existing message.
  assert.match(refused(() => write(filled(b, 'B', 'Second')))[0].fix, /no longer what it was/);
  store.close();
});

test('when a clip is added to one scene of a multi-scene form, the others are still written', () => {
  const { store, made, write, read } = film('look-partial-added');
  const [a, b, c] = sheetsOf(store, 'trip', read);
  madeTrip(store, 'trip', [{ name: 'market', at: '2024-06-01T11:03:00+02:00', clips: 1, cam: 'B', files: 'P' }], { seed: 9, first: 900, create: false, looks: made.looks });
  const text = [filled(a, 'A', 'First'), filled(b, 'B', 'Second'), filled(c, 'C', 'Third')].join('\n');
  const out = write(text);
  assert.equal(out.wrote.happenings, 2);
  assert.deepEqual(out.again, [b.h.id]);
  const hs = readHappenings(store, 'trip', read).happenings;
  assert.equal(hs.find((h) => h.id === a.h.id).title, 'First');
  assert.equal(hs.find((h) => h.id === b.h.id).title, null);
  assert.equal(hs.find((h) => h.id === c.h.id).title, 'Third');
  store.close();
});
