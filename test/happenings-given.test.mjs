// What was written of a happening (how it feels, what it is good for, what comes back, the place, its moments) comes with the clips of it, wherever clips
// are handed out, and says who wrote each: the person, an agent who looked, or this Mac. Its title weighs most, and all of these words are searched.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { DAEMON, agentActor, extractorActor, OWNER } from '../src/store.mjs';
import { sheetsOf, writeForm } from '../src/happenings/write.mjs';
import { OWNER_READER } from '../src/footage/common.mjs';
import { madeTrip } from './happenings-made.mjs';
import { tempDir } from './temp-folder.mjs';
import { mint, startTestDaemon, tool } from './helpers.mjs';

const mine = { owner: false, seen: (p, cls) => cls === 'D', shown: () => true, speechSeen: () => false, lane: 'looker' };

test('find, moments, words said and kit footage --json give what was written of the happening with the clips, and who wrote it', { timeout: 120000 }, async () => {
  const base = fs.realpathSync(tempDir('cut0-happenings-given-')); const dir = path.join(base, 'clips'); fs.mkdirSync(dir); const data = path.join(base, 'data');
  const d = await startTestDaemon('happenings-given', { dataDir: data, keyDir: path.join(base, 'keys'), workFolders: false, claudeCode: false, fcpWatch: false }); const { store } = d;
  try {
    const made = madeTrip(store, 'trip', ['cabin', 'pier', 'walk'].map((name, i) => ({ name, at: `2024-06-0${i + 1}T1${i}:00:00+02:00`, clips: 3 }))); const [cabin, pier, walk] = ['cabin', 'pier', 'walk'].map(made.of); const looker = agentActor('looker', { tool: 'test' });
    const probe = extractorActor('probe', 'ffprobe', 'test');
    for (const x of made.clips) store.recordAsset(probe, 'trip', { id: x.id, path: path.join(dir, path.basename(x.file)), type: 'video', probe: { duration: x.long, width: 1920, height: 1080, fps: 25, rate: '25', audio: 'aac' } });
    const footage = () => new Promise((done, no) => { execFile(process.execPath, [path.join(import.meta.dirname, '../bin/cut0.mjs'), 'kit', 'footage', dir, '--project', 'trip', '--data', data, '--json'], { maxBuffer: 1e8 }, (e, out, err) => (e ? no(new Error(`${out}${err}`)) : done(JSON.parse(out)))); });
    const sheet = (a) => sheetsOf(store, 'trip', OWNER_READER).find((x) => x.h.clips.some((c) => c.asset === a)) ?? null; const [c, p] = [cabin, pier].map((x) => sheet(x[0]));
    writeForm(store, looker, 'trip', [`A ${c.h.id}.${c.code} | Playing cards | Three of them sit on the floor and one keeps cheating | close and silly | a rest before the storm | the red lamp, a torn map | the cabin`,
      'A1 | they deal the deck on the floor | 1.5', 'A2 | one hides an ace in a sleeve | 3', 'A3 | the lamp goes out | 2',
      `B ${p.h.id}.${p.code} | At the pier | They wait for the boat | restless | a way into the trip | a torn map | the pier`, 'B1 | a man is playing with a stack of cards while he waits | 1', 'B2 | they look at a map | 2', 'B3 | the boat comes in | 2'].join('\n'), mine);
    // The person says in their own words how it feels.
    store.addHappeningAct(OWNER, 'trip', { act: 'look', happening: c.h.id, clips: cabin, feels: 'like being twelve again' }, 'D');
    store.observe(store.startRun(extractorActor('segment', 'made', '1'), 'trip', { asset: cabin[1] }), [{ name: 'segment.moment', about: { asset: cabin[1], in: '0', out: '4' }, value: { why: ['start'], speech: 0.1, loudness: -14, motion: 4 } }]);
    const token = await mint(d, 'cutter', ['read']); const ask = async (name, args) => { const r = await tool(d, token, name, args); assert.equal(r.status, 200, r.text.slice(0, 600)); return r.json; };
    const find = (...phrasings) => ask('find', { project: 'trip', phrasings });

    // The title before a line of another clip that has the same words, and with it all that was written, each with its writer.
    const cards = await find('playing cards'); assert.ok(cabin.includes(cards.items[0].asset), JSON.stringify(cards.items.map((x) => [x.asset, x.shows]))); const [h] = cards.happenings;
    assert.deepEqual([h.id, h.title, h.feels, h.good_for, h.comes_back, h.place], [c.h.id, 'Playing cards', 'like being twelve again', 'a rest before the storm', ['the red lamp', 'a torn map'], 'the cabin']);
    assert.deepEqual(h.written_by, { title: 'an agent', what: 'an agent', feels: 'the person', good_for: 'an agent', comes_back: 'an agent', place: 'an agent' }); assert.equal(h.clips, 3); assert.ok(h.here.includes(cards.items[0].asset));
    assert.deepEqual(h.moments.map((m) => [m.asset, m.at_s, m.what, m.by]).sort(), [[cabin[0], 1.5, 'they deal the deck on the floor', 'an agent'], [cabin[1], 3, 'one hides an ace in a sleeve', 'an agent'], [cabin[2], 2, 'the lamp goes out', 'an agent']].sort());
    assert.equal(cards.happenings.find((x) => x.id === p.h.id)?.written_by, 'an agent');
    // Each of the other fields finds it too, and the same words typed as text lead to it.
    for (const [words, its] of [['twelve again', cabin], ['a rest before the storm', cabin], ['red lamp', cabin], ['restless', pier]]) { const r = await find(words); assert.ok(its.includes(r.items[0]?.asset), `${words}: ${JSON.stringify(r).slice(0, 400)}`); }
    const typed = await ask('find', { project: 'trip', text: 'playing cards' }); assert.equal(typed.happenings[0].id, c.h.id);
    // Of a happening nobody wrote anything of nothing is given.
    assert.ok(![...cards.happenings, ...typed.happenings].some((x) => x.here?.some((a) => walk.includes(a))));

    const m = await ask('read', { uri: 'cut0://moments/trip' }); assert.equal(m.happenings.find((x) => x.here.includes(cabin[1])).feels, 'like being twelve again');

    // With the words said, where the person shares them.
    store.observe(store.startRun(extractorActor('speech', 'made', '1'), 'trip', { asset: pier[2] }), [{ name: 'speech.text', about: { asset: pier[2], in: 1, out: 3 }, value: { text: 'there it comes at last', words: [[1, 1.4, 'there'], [1.4, 1.6, 'it'], [1.6, 2, 'comes'], [2, 2.3, 'at'], [2.3, 3, 'last']] }, class: 'P' }]);
    assert.equal((await ask('read', { uri: 'cut0://speech/trip?q=last' })).happenings, undefined); const yes = store.ownerBegin([{ op: 'setting', project: 'trip', name: 'share.speech', value: true }], null); store.ownerFinish({ challenge: yes.challenge, events: yes.events });
    const said = await ask('read', { uri: 'cut0://speech/trip?q=last' }); assert.deepEqual(said.happenings.map((x) => [x.id, x.here, x.feels]), [[p.h.id, [pier[2]], 'restless']]);

    // The kit: each clip has its happening, what happens in it and who says so; the happening stands once beside them.
    const out = await footage(); const clip = out.clips.find((x) => x.media === cabin[1]);
    assert.equal(clip.happening, c.h.id); assert.deepEqual(clip.what_happens, { what: 'one hides an ace in a sleeve', at_s: 3, by: 'an agent' });
    const its = out.happenings.find((x) => x.id === c.h.id); assert.deepEqual([its.feels, its.good_for, its.comes_back, its.place, its.written_by.feels, its.written_by.title], ['like being twelve again', 'a rest before the storm', ['the red lamp', 'a torn map'], 'the cabin', 'the person', 'an agent']); assert.deepEqual(its.clips.sort(), [...cabin].sort());
    // A clip that is held back stands in none of it, nor does what was written with it in sight.
    store.hold(DAEMON, { asset: cabin[1], hold: true, project: 'trip' }); const after = [await find('playing cards'), await ask('read', { uri: 'cut0://moments/trip' }), await footage()];
    for (const x of after) { assert.doesNotMatch(JSON.stringify(x), /hides an ace|keeps cheating|twelve again/); assert.ok(!JSON.stringify(x).includes(cabin[1])); }
  } finally { await d.stop(); }
});
