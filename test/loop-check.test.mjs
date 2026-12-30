// What an agent hears when it saves a version (src/agent-loop/faults.mjs): what the owner keeps that is
// gone, the rule broken and where, the shots with no reason and the missing movie; from the tool that
// wrote the file or from a script; once for each state of a version; and nothing it could not read.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { tool, tmpDir } from './helpers.mjs';
import { madeFilm, cut0, P, CLIPS, wordsIn } from './loop-made.mjs';
import { DAEMON } from '../src/store.mjs';

let f;
let chat;
const S = { session: 'aaaaaaaa-1' };
const step = (more = {}, who = S) => f.hear(chat.token, 'version_faults', { ...who, at: 'step', cwd: f.work, ...more });
const end = (who = S) => f.hear(chat.token, 'version_faults', { ...who, at: 'end', cwd: f.work });
before(async () => {
  f = await madeFilm('check', { parts: ['Opening', 'Market', 'Evening', 'Night', 'Dawn'] });
  chat = await f.chat();
  await f.look();
  await f.hear(chat.token, 'session_brief', S);
});
after(async () => { await f?.d.stop(); });

test('the moment a version is saved: what is wrong, where, in plain words; right again, one line; then nothing', async () => {
  const one = await f.save('opening-v1', f.cut(['boat', 0, 4], ['gull', 1, 4], ['net', 2, 5]));
  // Nothing is wrong with it yet, and a missing movie can still come. How its file says where the sound of
  // a shot starts is told to a chat once, with the first version that says nothing of it.
  const SOUND = "- When a shot's sound starts before its picture or runs on after it, write sound_in and sound_out.";
  assert.deepEqual((await step()).replace(/saved \d\d:\d\d/, 'saved now').split('\n'), [`cut0 checked ${one} (an agent's title: "Opening v1", part ${f.S.Opening}), saved now:`, SOUND]);
  assert.equal(await step(), '');
  const keep = (await f.owned('keep', { version: one, shot: 2 })).ref;
  await f.owned('rule', { text: 'Shots 4 s or shorter', level: 'work' });
  const rule = f.d.store.checksFor(P).at(-1).id;
  await f.hear(chat.token, 'turn_news', S);

  const file = f.write('opening-v2', f.cut(['boat', 0, 4], ['rope', 1, 7], ['lamp', 2, 5, { why: '' }]));
  const text = await step({ files: [file] });
  const two = f.branch('opening-v2');
  assert.deepEqual(text.replace(/saved \d\d:\d\d/, 'saved now').split('\n'), [
    `cut0 checked ${two} (an agent's title: "Opening v2", part ${f.S.Opening}), saved now:`,
    `- ${keep}: a shot the owner keeps is gone, 1 to 4 s of ${CLIPS.gull}. It was shot 2 of ${one}.`,
    `- ${rule}: the owner's rule "Shots 4 s or shorter" is broken at shot 2 (0:04.0).`,
    '- Shot 3 gives no reason. Write it in the file, in this form: in shot 3, "why": "<why shot 3 comes after shot 2>".',
  ]);
  assert.ok(wordsIn(text) < 80);
  assert.equal(await step({ files: [file] }), '', 'once for a state of a version');
  assert.equal(await step(), '');

  // Saved again with one of them put right: the rest is said by its name alone.
  f.write('opening-v2', f.cut(['boat', 0, 4], ['gull', 1, 4], ['rope', 1, 7], ['lamp', 2, 5, { why: '' }]));
  const again = await step({ files: [file] });
  assert.match(again, new RegExp(`- ${rule}: .*shot 3 \\(0:07\\.0\\)`));
  assert.doesNotMatch(again, new RegExp(`${keep}:`));
  f.write('opening-v2', f.cut(['boat', 0, 3.9], ['gull', 1, 4], ['rope', 1, 7], ['lamp', 2, 5, { why: '' }]));
  const third = await step({ files: [file] });
  assert.match(third, /Still as it was: reasons not given\./);
  assert.ok(wordsIn(third) < 45);
  f.write('opening-v2', f.cut(['boat', 0, 4], ['gull', 1, 4], ['rope', 1, 5], ['lamp', 2, 5]));
  assert.match(await step({ files: [file] }), new RegExp(`^cut0 checked ${two} .*: what it found before is put right\\.$`));
  assert.equal(await step({ files: [file] }), '');
});

test('a version a script wrote is heard of at the next step, and by the end of the turn at the latest', async () => {
  f.write('market-v1', f.cut(['boat', 0, 9]));
  assert.equal(await step(), '', 'cut0 has not read the folder yet, and says nothing of it');
  const text = await end();
  assert.match(text, /broken at shot 1 \(0:00\.0\)/);
  assert.match(text, /no preview movie/);
  assert.equal(await end(), '');
  assert.equal(await step(), '');
  await f.save('market-v2', f.cut(['boat', 0, 8]));
  assert.match(await step(), /Market v2.*\n.*broken at shot 1/);
  // A kept shot cut short, and a part that is locked.
  const v3 = await f.save('market-v3', f.cut(['net', 0, 4], ['lamp', 1, 3]));
  const keep = (await f.owned('keep', { version: v3, shot: 1 })).ref;
  const lock = (await f.owned('lock', { version: v3 })).ref;
  await step();
  await f.save('market-v4', f.cut(['lamp', 1, 3], ['net', 1, 4]));
  const short = await step();
  assert.match(short, new RegExp(`- ${keep}: a shot the owner keeps is cut short, 0 to 4 s of ${CLIPS.net}\\. Shot 2 \\(0:02\\.0\\) loses 1 s at its start\\.`));
  assert.match(short, new RegExp(`- ${lock}: part ${f.S.Market}, named "Market", is locked as it stands in ${v3}; this version changes it: of its shots it `));
});

test('a script saves a version whose file names no part of the film: the next step says where it stands, and the end no more', async () => {
  await f.save('slip-v1', f.cut(['boat', 0, 3]));
  assert.match(await step(), /^No part of the film can take the version by the name in your file, so cut0 shows it in a new one, "slip"/);
  assert.doesNotMatch(await end(), /No part of the film/);
  fs.rmSync(f.file('slip-v1'));
  await f.look();
});

test('the files it could not use, the part it does not know, and one it may not say a word about', async () => {
  fs.writeFileSync(f.file('opening-v9'), '{"shots": [');
  assert.match(await step({ files: [f.file('opening-v9')] }), /^cut0 cannot use the version in that file: the file is not valid JSON/);
  f.write('harbor-v1', f.cut(['boat', 0, 3]));
  const text = await step({ files: [f.file('harbor-v1')] });
  assert.match(text, /No part of the film can take the version by the name in your file, so cut0 shows it in a new one, "harbor", after the others\. .* it moves there: "Opening", "Market"/);
  for (const n of ['opening-v9', 'harbor-v1']) fs.rmSync(f.file(n));

  // Outside a followed folder, whatever is there: the same words as for a file that is not there.
  const out = tmpDir('loop-outside');
  fs.writeFileSync(path.join(out, 'opening-v1.json'), fs.readFileSync(f.file('opening-v1')));
  fs.symlinkSync(path.join(out, 'opening-v1.json'), path.join(f.work, 'linked-v1.json'));
  const said = [];
  for (const file of [path.join(out, 'opening-v1.json'), path.join(out, 'none.json'), path.join(f.work, 'linked-v1.json'), '/etc/hosts.json']) {
    assert.equal(await step({ files: [file] }), '');
    said.push((await f.ask(chat.token, 'version_faults', { files: [file] })).text);
  }
  assert.equal(new Set(said).size, 1);
  fs.rmSync(path.join(f.work, 'linked-v1.json'));
  await f.look();
  assert.equal((await tool(f.d, chat.token, 'version_faults', { files: Array(9).fill('/a.json') })).status, 422);
});

test('a script puts old files there that name no part of the film: said as the turn ends, once, with the parts it has', async () => {
  const who = { session: 'cccccccc-3' };
  await f.hear(chat.token, 'session_brief', who);
  const old = Date.now() / 1000 - 30 * 86400;
  for (const n of ['jetty-v1', 'pier-v1']) fs.utimesSync(f.write(n, f.cut(['boat', 0, 3])), old, old);
  assert.equal(await step({}, who), '', 'no step names them');
  assert.equal(await end(who), '2 files you saved hold versions, but the parts they name are not parts of this film, so they are not in the film yet. Its parts are named "Opening", "Market", "Evening", "Night" and "Dawn".');
  assert.equal(await end(who), '');
  // Another state of the old one is said once more; saved now, it is shown in a part made for it, once too.
  fs.utimesSync(f.write('pier-v1', f.cut(['boat', 0, 4])), old, old);
  assert.match(await end(who), /^A file you saved holds a version, but the part it names is not a part of this film/);
  f.write('pier-v1', f.cut(['boat', 0, 2]));
  assert.match(await end(who), /^No part of the film can take the version by the name in your file, so cut0 shows it in a new one, "pier", after the others\. .*"Opening", "Market", "Evening", "Night" and "Dawn"\.\n/);
  assert.equal(await end(who), '');
  // One whose file was named at the save was told then.
  assert.match(await step({ files: [f.write('quay-v1', f.cut(['boat', 0, 3]))] }, who), /^No part of the film can take the version .*"quay"/);
  assert.doesNotMatch(await end(who), /No part of the film/);
  for (const n of ['jetty-v1', 'pier-v1', 'quay-v1']) fs.rmSync(f.file(n));
  await f.look();
});

test('each helper hears of what it saved, its parent of what it left, another chat of nothing of theirs', async () => {
  const one = { ...S, helper: 'h-one' };
  const two = { ...S, helper: 'h-two' };
  for (const h of [one, two]) await f.hear(chat.token, 'session_brief', h);
  const a = f.write('evening-v1', f.cut(['boat', 0, 9]));
  assert.match(await step({ files: [a] }, one), /Evening v1/);
  const b = f.write('night-v1', f.cut(['net', 0, 9]));
  assert.match(await step({ files: [b] }, two), /Night v1/);
  assert.equal(await step({}, one), '');
  // On a slow run it may hear here of what the owner decided in the tests above: that is its own to hear.
  assert.doesNotMatch(await step(), /Evening v1|Night v1/, 'the parent is not told at every step of a helper');
  assert.doesNotMatch(await end(one), /Night/);
  const parent = await end();
  assert.match(parent, /Evening v1/);
  assert.match(parent, /Night v1/);
  assert.match(parent, /broken at shot 1/);

  // Another session in the same folder, whose own chat cut0 knows by name, is told of none of it.
  const other = { session: 'bbbbbbbb-2' };
  await f.hear(chat.token, 'session_brief', other);
  assert.equal(await step({}, other), '');
  assert.equal(await end(other), '');
});

test('cut0 check names a version or a file, says it whole, and says so when there is nothing wrong', async () => {
  const keys = ['--lane', chat.lane, '--keys', f.keyDir];
  await f.hooksOn(chat);
  const bad = await cut0(['check', f.file('evening-v1'), ...keys]);
  assert.equal(bad.code, 0);
  assert.match(bad.out, /broken at shot 1 \(0:00\.0\)/);
  assert.equal((await cut0(['check', f.branch('evening-v1'), ...keys])).out, bad.out, 'by its id, and as often as it is asked');
  // A stretch no other part shows.
  const id = await f.save('dawn-v1', f.cut(['lamp', 15, 18]));
  fs.writeFileSync(path.join(f.work, 'dawn-v1-preview.mp4'), 'made up');
  assert.match((await cut0(['check', 'dawn-v1.json', ...keys], { cwd: f.work })).out, new RegExp(`^cut0 finds nothing wrong with ${id} `));
  assert.match((await cut0(['check', 'b9999', ...keys])).out, /has no version b9999 that this key may read/);
  const none = await cut0(['check', ...keys]);
  assert.equal(none.code, 2);
  assert.match(none.err, /Name the version/);
  const gone = await cut0(['check', 'b1', '--token', chat.token, '--api', 'http://127.0.0.1:9']);
  assert.deepEqual([gone.code, gone.out, gone.err], [1, '', 'cut0 did not answer, so nothing was checked.\n']);
  // As a turn ends no words mean that nothing is wrong, so no answer says that it is none, and fails no program that runs it.
  const end = await cut0(['check', '--at', 'end', '--token', chat.token, '--api', 'http://127.0.0.1:9']);
  assert.deepEqual([end.code, end.out, end.err], [0, '', 'cut0 did not answer in time, so nothing was checked. Run it again with --wait.\n']);
  assert.equal((await cut0(['check', 'b1'])).code, 2);
});

test('more is wrong than fits: the rest is counted, with the one command that says them all', async () => {
  const many = Array.from({ length: 19 }, (_, i) => [['boat', 'gull', 'net', 'rope'][i % 4], i, i + 1]);
  const full = await f.save('opening-v30', f.cut(...many));
  for (let i = 1; i <= many.length; i++) await f.owned('keep', { version: full, shot: i });
  f.write('opening-v31', f.cut(['lamp', 0, 3]));
  const keys = ['--lane', chat.lane, '--keys', f.keyDir];
  await cut0(['brief', '--session', 'long', ...keys]);
  const r = await cut0(['check', '--at', 'step', '--session', 'long', f.file('opening-v31'), ...keys]);
  assert.ok(r.out.length < 1900, `${r.out.length} characters`);
  const rest = /^- (\d+) more: (\S+node) (\S+cut0\.mjs) (check b\d+ --lane \S+ --keys \S+)$/m.exec(r.out);
  assert.ok(rest, r.out);
  const all = await cut0(rest[4].split(' '));
  assert.ok(all.out.match(/a shot the owner keeps is gone/g).length > r.out.match(/a shot the owner keeps is gone/g).length, all.out);
  // Through the door itself no path goes out: it says the command by its name.
  const text = await f.hear(chat.token, 'version_faults', { session: 'long-two', cwd: f.work, at: 'step', files: [f.file('opening-v31')] });
  assert.match(text, /more: cut0 check b\d+ says them all\.$/m);
  assert.doesNotMatch(text, /withheld/);
});

test('two chats in one folder: each hears of what its own steps name, and neither of the other\'s', async () => {
  const [a, b] = [await f.chat(), await f.chat()];
  const of = (c, session) => (more = {}) => f.hear(c.token, 'version_faults', { session, cwd: f.work, at: 'step', ...more });
  const [one, two] = [of(a, 'side-a'), of(b, 'side-b')];
  await one();
  await two();
  f.write('night-v1', f.cut(['lamp', 0, 9]));
  f.write('dawn-v7', f.cut(['rope', 0, 9]));
  const [saidA, saidB] = await Promise.all([one({ files: [f.file('night-v1')] }), two({ files: [f.file('dawn-v7')] })]);
  assert.match(saidA, /Night v1/);
  assert.match(saidB, /Dawn v7/);
  assert.doesNotMatch(saidA, /Dawn v7/);
  assert.doesNotMatch(saidB, /Night v1/);
  assert.deepEqual([await one(), await two()], ['', '']);
  // One that no step named: kept back while its writer may still name it.
  await f.save('night-v2', f.cut(['lamp', 0, 8]));
  assert.deepEqual([await one(), await two()], ['', '']);
  assert.match(await two({ files: [f.file('night-v2')] }), /Night v2/);
  assert.doesNotMatch(await f.hear(a.token, 'version_faults', { session: 'side-a', cwd: f.work, at: 'end' }), /Night v2/);
});

test('a version with no movie beside its file: the owner cannot play it only when its clips cannot stand in', async () => {
  const c = await f.chat();
  const who = { session: 'aaaaaaaa-movie' };
  await f.hear(c.token, 'session_brief', who);
  const said = async (n, shots) => {
    const id = await f.save(n, shots);
    const r = await f.hear(c.token, 'version_faults', { ...who, version: id });
    const all = [];
    JSON.stringify(await f.board(`/api/board/story?project=${P}`), (k, v) => { if (v?.branch === id && 'preview' in v) all.push(v); return v; });
    assert.ok(all.length, `${id} is in the story`);
    return { line: r.split('\n').find((l) => l.includes('no preview movie')), plays: all.every((v) => !!v.preview) };
  };
  assert.deepEqual(await said('dawn-v8', f.cut(['boat', 0, 3], ['net', 1, 3])), { line: '- It has no preview movie beside its file: the owner sees its clips one after the other, and nothing that only the movie has.', plays: true });
  assert.deepEqual(await said('dawn-v9', f.cut(['boat', 0, 3], ['title card', 0, 2])), { line: '- It has no preview movie beside its file, so the owner cannot play it.', plays: false });
});

test('how a file says where a sound starts is told once to each chat, and to none whose version says it', async () => {
  const who = await f.chat();
  const of = (session) => (n) => f.hear(who.token, 'version_faults', { session, cwd: f.work, at: 'step', files: [f.file(n)] });
  const [first, second] = [of('sound-one'), of('sound-two')];
  for (const s of ['sound-one', 'sound-two']) await f.hear(who.token, 'session_brief', { session: s });
  const SOUND = /\n- When a shot's sound starts before its picture/;
  await f.save('dawn-v20', f.cut(['net', 0, 3], ['boat', 5, 8, { sound_in: 4.5 }], ['net', 4, 6]));
  assert.doesNotMatch(await first('dawn-v20'), SOUND, 'this one says it already');
  await f.save('dawn-v21', f.cut(['net', 0, 3], ['boat', 5, 8], ['net', 4, 6]));
  assert.match(await first('dawn-v21'), SOUND);
  await f.save('dawn-v22', f.cut(['net', 0, 3], ['boat', 5, 7], ['net', 4, 6]));
  assert.doesNotMatch(await first('dawn-v22'), SOUND);
  assert.doesNotMatch(await second('dawn-v22'), SOUND, 'nor to the same chat in another window');
});

test('a clip cut0 does not have: while its footage is still coming in, the person is not asked for a folder', async () => {
  const c = await f.chat();
  const who = { session: 'aaaaaaaa-coming' };
  await f.hear(c.token, 'session_brief', who);
  const folder = path.join(f.root, 'Card');
  f.d.store.addFolder(DAEMON, P, { path: folder });
  const scan = (status) => f.d.store.db.prepare("INSERT INTO jobs (project, ref, kind, status, after, data, created) VALUES (?, ?, 'scan', ?, '[]', '{}', ?)").run(P, folder, status, new Date().toISOString());
  scan('running');
  const id = await f.save('dawn-v30', f.cut(['boat', 0, 3], ['ferry', 0, 2]));
  const said = await f.hear(c.token, 'version_faults', { ...who, version: id });
  assert.match(said, /Shot 2 cannot be matched to a clip and a range cut0 has yet: it is still finding the clips/);
  assert.doesNotMatch(said, /--footage/);
  scan('done');
  assert.match(await f.hear(c.token, 'version_faults', { ...who, version: id }), /Shot 2 cannot be matched[^]*cut0 use --footage <that folder> asks the person, once/);
});
