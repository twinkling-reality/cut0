// What a film shows twice, and what else the checks of a film find in a version: one rule for the same
// moment in every read, the shots inside a rendered piece, the film as it stands, and what an agent is
// told when it saves. Through the doors an agent and the owner use. Every film, clip and word is made up.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { startTestDaemon, boardGet, ownerPost, mint, tool, tmpDir, request, bearer, rng } from './helpers.mjs';
import { DAEMON, agentActor, extractorActor } from '../src/store.mjs';
import { filmUsesByAsset } from '../src/moments.mjs';

const P = 'made';
const id = (n) => `a${String(n).padStart(16, '0')}`;
// Clips of their own lengths. The small boat is another file of the boat: as long, it sounds the same and its pictures move the same.
const C = { boat: id(1), small: id(2), gull: id(3), lamp: id(4), rope: id(5), net: id(6), talk: id(7), loud: id(8), quiet: id(9) };
const LONG = { boat: 40, small: 40, gull: 41, lamp: 42, rope: 43, net: 44, talk: 45, loud: 46, quiet: 47 };
let d;
let maker;
let top;
let films = 0;

const ok = (r, status = [200, 201]) => { assert.ok([].concat(status).includes(r.status), `${r.status} ${r.text}`); return r.json; };
const look = async () => { d.workFolders.tick(); await d.workFolders.idle(); d.workFolders.tick(); };
// Shots one after the other at 24 frames a second, each [clip, in, out, more?]; place: how long it plays.
const cut = (...list) => { let at = 0; return list.map(([name, from, to, more = {}]) => { const { place = to - from, ...rest } = more; const n = Math.round(place * 24); const s = { media: `${name}.mov`, in: from, out: to, rec: [at, at + n], what: name, why: `made of ${name}`, ...rest }; at += n; return s; }); };

// A film of its own for a test: its parts, and a followed folder where save() writes its versions.
async function film(parts) {
  const project = `${P}-${++films}`;
  d.store.createProject(DAEMON, { id: project, title: 'A made-up film' });
  const probe = extractorActor('probe', 'ffprobe', 'test');
  const ear = extractorActor('loudness', 'ffmpeg', 'test');
  for (const [name, asset] of Object.entries(C)) d.store.recordAsset(probe, project, { id: asset, path: `/made/${project}/${name}.mov`, type: 'video', probe: { duration: LONG[name], width: 1920, height: 1080, fps: 24, rate: '24', audio: 'aac' } });
  const hear = (name, values) => { const run = d.store.startRun(ear, project, { asset: C[name], params: {} }); d.store.observe(run, [{ name: 'loudness.momentary', about: { asset: C[name] }, value: { t0: 0.4, step: 0.1, values, unit: 'LUFS' } }]); };
  const r = rng(11).next;
  const same = Array.from({ length: 396 }, () => -30 + r() * 20);
  const moved = Array.from({ length: 400 }, () => r() * 12);
  for (const name of ['boat', 'small']) {
    hear(name, same);
    const run = d.store.startRun(extractorActor('motion', 'ffmpeg', 'test'), project, { asset: C[name], params: {} });
    d.store.observe(run, [{ name: 'motion.ydif', about: { asset: C[name] }, value: { times: moved.map((_, i) => i / 10), values: moved, unit: 'YDIF' } }]);
  }
  const S = {};
  for (const name of parts) { ok(await ownerPost(d, 'scene', { project, action: 'add', name })); S[name] = d.store.sceneRows(project).find((x) => x.name === name).id; }
  const dir = path.join(top, project);
  fs.mkdirSync(dir, { recursive: true });
  ok(await ownerPost(d, 'work_folder', { project, folder: dir, on: true }));
  // Standing owner rules for repeat/adjacent/mid-word/level-jump checks on this test film.
  const ruleRef = ok(await ownerPost(d, 'precedent', { project, kind: 'rule', scope: 'rule', text: 'Flag repeats, adjacent clips, mid-word cuts, and sound level jumps.' })).ref;
  for (const measure of ['footage.repeat', 'clip.adjacent', 'word.cut', 'sound.level_jump']) {
    ok(await ownerPost(d, 'check', { project, precedent: ruleRef, measure, enabled: true }));
  }
  const f = {
    project, S, dir, hear,
    board: async (what, query = '') => ok(await boardGet(d, `/api/board/${what}?project=${project}${query}`)),
    read: async (uri) => ok(await request(`${d.api}/api/read?uri=${encodeURIComponent(uri)}`, { headers: bearer(maker) })),
    version: (part, version) => d.workFolders.status().versions.find((v) => v.part === part && v.version === version && v.scene === S[part]),
    async save(part, version, shots, more = {}) {
      fs.writeFileSync(path.join(dir, `${part.toLowerCase()}-${version}.json`), JSON.stringify({ part, version, fps: 24, ...more, shots }));
      await look();
      return f.version(part, version)?.branch ?? null;
    },
    pick: async (part, branch) => ok(await ownerPost(d, 'story_pick', { project, choice: `versions:${S[part]}`, option: branch })),
    // The moments each of the two reads says are shown twice: [clip, from, to, part, part].
    async twice() {
      const c = (await f.board('continuity')).duplicate_footage.map((x) => [x.asset, x.overlap.in_s, x.overlap.out_s, ...x.occurrences.map((o) => o.scene_name)]);
      const l = (await f.board('ledger', '&view=duplicates')).duplicate_uses.map((x) => [x.canonical_asset, x.overlap_in_s, x.overlap_out_s, ...x.occurrences.map((o) => o.scene_name)]);
      const sorted = (list) => list.sort((a, b) => JSON.stringify(a.slice(1)).localeCompare(JSON.stringify(b.slice(1))));
      return { continuity: sorted(c), ledger: sorted(l) };
    },
  };
  return f;
}
const nameOf = (asset) => Object.keys(C).find((k) => C[k] === asset);
const plain = (list) => list.map(([asset, ...rest]) => [nameOf(asset), ...rest]);

before(async () => {
  top = path.join(tmpDir('repeats-work'), 'versions');
  d = await startTestDaemon('repeats', { workFolders: false, workFoldersSettleMs: 0, claudeCode: false, fcpWatch: false, dataDir: path.join(tmpDir('repeats-data'), 'data'), keyDir: tmpDir('repeats-keys'), claudeProjects: tmpDir('repeats-claude') });
  maker = await mint(d, 'lane-maker', ['read', 'propose']);
});
after(async () => { await d?.stop(); });

test('one rule for the same moment: the checks of the film and the ledger name the same ones, a copy of a clip among them, and neither names two shots that only meet', async () => {
  const f = await film(['Opening', 'Market']);
  // The boat comes back from its small copy. Two shots of the lamp share 2 frames where they meet.
  for (const [part, shots] of [['Opening', [['boat', 1, 4], ['lamp', 2, 5], ['rope', 3, 6]]], ['Market', [['small', 2, 5], ['lamp', 5 - 2 / 24, 7], ['net', 3, 6]]]]) {
    const add = (label, list) => d.store.addBranch(agentActor('lane-maker'), f.project, { scene: part, label, direction: 'as told', why: 'made', ranges: list.map(([name, from, to]) => ({ asset: C[name], in: from, out: to })) }).id;
    add(`${part} one`, [['gull', 20, 21]]);
    await f.pick(part, add(`${part} two`, shots));
  }
  const { continuity, ledger } = await f.twice();
  assert.deepEqual(ledger.map((x) => x.slice(1)), [[2, 4, 'Opening', 'Market']]);
  assert.deepEqual(continuity.map((x) => x.slice(1)), ledger.map((x) => x.slice(1)));
});

// ---------- inside a rendered piece ----------

const piece = (from, to, name, shots) => ({ from_s: from, to_s: to, file: `pieces/${name}.mov`, what: 'a rendered piece', ...(shots === undefined ? {} : { shots }) });

test('what a file says is inside a rendered piece is a use of its clips in every read; an unreadable list is named and loses nothing', async () => {
  const f = await film(['Opening', 'Market']);
  const seen = d.store.startRun(extractorActor('labels', 'test', '1'), f.project, { asset: C.gull, params: {} });
  d.store.observe(seen, [{ name: 'vision.labels', about: { asset: C.gull }, value: { labels: [['bird', 0.9]] } }]);
  await f.save('Opening', 'v0', cut(['gull', 20, 21]));
  await f.pick('Opening', await f.save('Opening', 'v1', cut(['boat', 1, 4], ['lamp', 2, 5])));
  await f.save('Market', 'v0', cut(['net', 20, 21]));
  // The piece is 2 s of the boat from its small copy and 2 s of the gull. Its place in the file is a still shot of the net.
  const shots = [...cut(['rope', 3, 6]), ...cut(['net', 10, 14])].map((s, i) => ({ ...s, rec: [[0, 72], [72, 168]][i] }));
  const inside = cut(['small', 2, 4], ['gull', 10, 12]);
  const id = await f.save('Market', 'v1', shots, { pieces: [piece(3, 7, 'map', inside)] });
  await f.pick('Market', id);

  const { continuity, ledger } = await f.twice();
  assert.deepEqual(ledger.map((x) => x.slice(1)), [[2, 4, 'Opening', 'Market']]);
  assert.deepEqual(continuity.map((x) => x.slice(1)), ledger.map((x) => x.slice(1)));
  const uses = (await f.board('ledger', `&view=version&version=${id}`)).version_uses.filter((u) => u.kind === 'clip').map((u) => [nameOf(u.asset), u.in_s, u.out_s, u.film_in_s]);
  assert.deepEqual(uses.map((u) => [u[0] === 'small' ? 'boat' : u[0], ...u.slice(1)]), [['rope', 3, 6, 0], ['boat', 2, 4, 3], ['gull', 10, 12, 5]], 'in the place of what lies under the piece');
  assert.equal((await f.board('presence', `&version=${id}`)).version.objects.find((o) => /bird/i.test(o.label))?.seconds, 2, 'who and what is in the film');
  assert.deepEqual(filmUsesByAsset(d.store, f.project).get(C.gull)?.ranges, [[10, 12]], 'what is used already');

  // Nothing in a file is lost with a list that cannot be read, and a piece with none counts as not known.
  for (const bad of ['a map', [], [{ what: 'black' }]]) {
    await f.save('Market', 'v1', shots, { pieces: [piece(3, 7, 'map', bad)] });
    const v = (await f.board('story')).film.children.flatMap((x) => x.choices).flatMap((c) => c.options).find((o) => o.branch === id);
    const left = d.workFolders.status().versions.find((x) => x.branch === id);
    assert.equal(left.pieces?.length ?? v.followed.pieces, 1);
    assert.ok((left.left_out ?? []).includes('pieces.shots'), JSON.stringify(left.left_out));
  }
  const told = (await f.read(`cut0://story/${f.project}`)).film.children.flatMap((x) => x.choices).flatMap((c) => c.options).find((o) => o.branch === id);
  assert.equal(told.followed.pieces_not_known, 1);
  assert.deepEqual((await f.twice()).ledger, []);
});

test('a shot that plays slower or shorter than its range is used for what is seen of it', async () => {
  const f = await film(['Opening', 'Market']);
  await f.save('Opening', 'v0', cut(['net', 20, 21]));
  // Half speed, 4 s long: 2 s of the rope are seen, from 4 on. The gull's range is longer than its place and says no more.
  await f.pick('Opening', await f.save('Opening', 'v1', cut(['rope', 4, 8, { speed: 50, place: 4 }], ['lamp', 1, 3])));
  await f.save('Market', 'v0', cut(['net', 20, 21]));
  await f.pick('Market', await f.save('Market', 'v1', cut(['rope', 6.5, 8], ['boat', 1, 3])));
  assert.deepEqual((await f.twice()).ledger, [], 'what is not seen of the rope is not used');
  await f.save('Market', 'v1', cut(['rope', 5, 7], ['boat', 1, 3]));
  await f.pick('Market', f.version('Market', 'v1').branch);
  assert.deepEqual((await f.twice()).ledger.map((x) => x.slice(1)), [[5, 6, 'Opening', 'Market']]);
});

// ---------- the film as it stands ----------

test('a part stands as the version the owner picked, else as its newest, though cut0 has not every clip of it and the film plays nothing there yet', async () => {
  const f = await film(['Opening', 'Market', 'Night']);
  await f.save('Opening', 'v1', cut(['gull', 1, 3], ['boat', 10, 14]));
  await f.save('Market', 'v1', cut(['boat', 11, 13], ['net', 1, 3]));
  // The rope is in nothing yet; the rendered piece is no clip of cut0's.
  const picked = await f.save('Night', 'v1', cut(['pieces/map', 0, 3], ['net', 2, 5]));
  const clocks = async () => (await f.board('continuity')).duplicate_footage.map((x) => x.occurrences.map((o) => [o.scene_name, o.part_in_s, o.film_in_s]));
  assert.deepEqual((await f.twice()).ledger.map((x) => [nameOf(x[0]), ...x.slice(1)]), [['boat', 11, 13, 'Opening', 'Market'], ['net', 2, 3, 'Market', 'Night']]);
  assert.deepEqual(await clocks(), [[['Opening', 2, null], ['Market', 0, null]], [['Market', 2, null], ['Night', 3, null]]], 'nothing plays yet: each at its time in its part');
  const said = (await f.board('continuity')).plain_findings.filter((x) => x.kind === 'duplicate_footage').map((x) => x.sentence);
  assert.deepEqual(said, ['The same shot appears twice, at 0:02 of Opening and 0:00 of Market.', 'The same shot appears twice, at 0:02 of Market and 0:03 of Night.']);

  // A newer version takes its place until the owner picks one: then that one stands.
  await f.save('Night', 'v2', cut(['rope', 1, 4]));
  assert.deepEqual((await f.twice()).continuity.map((x) => x[1]), [11]);
  await f.pick('Night', picked);
  assert.deepEqual((await f.twice()).continuity.map((x) => x[1]), [2, 11].sort());
  // What plays in the film has its time in the film, and each read of one version knows the rest.
  await f.save('Opening', 'v0', cut(['rope', 20, 21]));
  await f.pick('Opening', f.version('Opening', 'v1').branch);
  assert.deepEqual((await clocks())[0], [['Opening', 2, 2], ['Market', 0, null]]);
  const one = (await f.board('continuity', `&version=${f.version('Market', 'v1').branch}`));
  assert.deepEqual(one.duplicate_footage.map((x) => x.occurrences.map((o) => o.scene_name)), [['Market', 'Opening'], ['Market', 'Night']], 'the version asked about first');
  assert.equal(one.plain_findings[0].sentence, 'The same shot appears twice, at 0:00 and 0:02 of Opening.');
  // A version of the whole film shows its parts another way: they are no second showing.
  const whole = ok(await tool(d, maker, 'propose', { project: f.project, branches: [{ scene: 'film', label: 'All of it', direction: 'made up', rationale: 'made up', ranges: [{ asset: C.boat, in: 10, out: 14 }, { asset: C.net, in: 1, out: 3 }, { asset: C.boat, in: 13, out: 15 }] }] })).records.branches[0];
  assert.deepEqual((await f.board('continuity', `&version=${whole}`)).duplicate_footage.map((x) => [x.overlap.in_s, x.overlap.out_s, ...x.occurrences.map((o) => o.shot)]), [[13, 14, 1, 3]]);
});

// ---------- the other checks of the film, on a version followed from a folder ----------

// A line of speech on the talk clip: its second word lasts from 2.5 to 3.5 s. Loud and quiet are 22 dB apart.
function voices(f) {
  f.hear('loud', Array(450).fill(-14));
  f.hear('quiet', Array(460).fill(-36));
  f.hear('talk', Array(440).fill(-20));
  const run = d.store.startRun(extractorActor('speech', 'test', '1'), f.project, { asset: C.talk, params: {} });
  d.store.observe(run, [{ name: 'speech.text', about: { asset: C.talk, in: '2', out: '6' }, value: { text: 'we should go tomorrow morning', words: [[2, 2.5, 'we'], [2.5, 3.5, 'should'], [3.5, 4, 'go'], [4, 4.7, 'tomorrow'], [4.7, 5.4, 'morning']] } }]);
}
const faulty = [['loud', 1, 4], ['quiet', 1, 4], ['talk', 1, 5, { sound_in: 1, sound_out: 5 }], ['loud', 2, 4]];

test('every check of a cut runs on a followed version, also with a rendered piece, a slowed shot or a clip cut0 has not; nothing is judged across what it cannot see', async () => {
  const f = await film(['Opening', 'Night']);
  voices(f);
  const found = async (branch) => {
    const c = await f.board('continuity', `&version=${branch}`);
    return { twice: c.duplicate_footage.length, word: c.mid_word_cut.map((x) => [x.clip.shot, x.edge, x.film_at_s]), level: c.join_level_jump.map((x) => [x.film_at_s, Math.round(x.delta_lu)]), gaps: c.gaps.length };
  };
  const wanted = { twice: 1, word: [[3, 'out', 10]], level: [[3, -22], [6, 16]], gaps: 0 };
  assert.deepEqual(await found(await f.save('Opening', 'v1', cut(...faulty))), wanted, 'every clip known');
  assert.deepEqual(await found(await f.save('Opening', 'v2', cut(...faulty, ['pieces/map', 0, 3]))), wanted, 'a shot that is a rendered piece');
  assert.deepEqual(await found(await f.save('Opening', 'v3', cut(...faulty, ['net', 1, 3, { speed: 50, place: 4 }]))), wanted, 'a slowed shot');
  assert.deepEqual(await found(await f.save('Opening', 'v4', cut(...faulty, ['gone', 1, 3]))), wanted, 'a clip cut0 has not');
  // The owner sees them where findings stand.
  const story = await f.board('story');
  const shown = story.film.children.find((x) => x.id === f.S.Opening).choices.flatMap((c) => c.options).find((o) => o.id === f.version('Opening', 'v4').branch);
  assert.ok(shown.checks.count >= 4, JSON.stringify(shown.checks));

  // With the quiet shot unknown, the loud one and the talk are not neighbours; a dissolve eases the sound;
  // a shot under a rendered piece is neither seen nor heard; a shot cut in two that runs on cuts no word.
  assert.deepEqual((await found(await f.save('Opening', 'v5', cut(['loud', 1, 4], ['gone', 1, 1.5], ['talk', 1, 4])))).level, []);
  assert.deepEqual((await found(await f.save('Opening', 'v6', cut(['loud', 1, 4, { trans_out: 'dissolve:12' }], ['quiet', 1, 4])))).level, []);
  assert.deepEqual((await found(await f.save('Opening', 'v7', cut(['loud', 1, 4], ['quiet', 1, 4], ['net', 1, 3]), { pieces: [{ from_s: 3, to_s: 6, file: 'map.mov', what: 'a map' }] }))).level, []);
  assert.deepEqual((await found(await f.save('Opening', 'v8', cut(['talk', 1, 3, { sound_in: 1, sound_out: 3 }], ['talk', 3, 6.5, { sound_in: 3, sound_out: 6.5 }])))).word, []);
  // Nor does the sound change at a cut that one sound goes over: the next one's, heard before its picture, or the last one's.
  assert.deepEqual((await found(await f.save('Opening', 'v9', cut(['loud', 1, 4], ['quiet', 1, 4, { sound_in: 0.5 }], ['loud', 1, 4])))).level.map(([t]) => t), [6]);
  const apart = await f.save('Opening', 'v10', cut(['loud', 1, 4, { sound_out: 5 }], ['quiet', 1, 4], ['loud', 1, 4, { sound_in: 0 }]));
  assert.deepEqual((await found(apart)).level, []);
  await f.pick('Opening', apart);
  assert.deepEqual((await f.board('continuity')).join_level_jump, [], 'in the film too');
});

// ---------- told as a version is saved ----------

const faults = async (args, who = maker) => ok(await tool(d, who, 'version_faults', args));
// As the program an agent runs in hears it when a step ends: once, and only once said to be printed.
const hear = async (session, who = maker) => { const r = await faults({ session, at: 'step' }, who); if (r.heard) ok(await tool(d, who, 'turn_news', { heard: r.heard })); return r.text; };

test('as a version is saved, its agent is told what the film shows twice and what else the checks find, worst first, and only what the version before did not have', async () => {
  const f = await film(['Opening', 'Market']);
  voices(f);
  const agent = /Bearer (\S+?)"/.exec(ok(await ownerPost(d, 'connect', { project: f.project })).connect.line)[1];
  const session = 'cutter-1';
  await hear(session, agent);
  const lines = async () => (await hear(session, agent)).split('\n').slice(1).filter((x) => !/reason|preview/.test(x));
  const say = (part, name, at) => `part ${f.S[part]}, named "${name}" (${at})`;

  await f.save('Market', 'v1', cut(['rope', 1, 3], ['net', 1, 3], ['boat', 11, 13]));
  await hear(session, agent);
  await f.save('Opening', 'v1', cut(['net', 2, 4], ['loud', 1, 4], ['quiet', 1, 4], ['talk', 1, 5, { sound_in: 1, sound_out: 5 }], ['loud', 2, 4]));
  assert.deepEqual(await lines(), [
    `- Shown twice: 2 to 3 s of ${C.net} in shot 1 (0:00.0) and ${say('Market', 'Market', '0:02.0')}; 2 to 4 s of ${C.loud} in shot 2 (0:02.0) and shot 5 (0:12.0).`,
    '- Something about its spoken words is left out here: the owner does not share what is said with agents. The owner can share what people say in cut0: Settings, Permissions, "Read what people say".',
    '- The sound changes at a cut: falls 22 dB at shot 3 (0:05.0); rises 16 dB at shot 4 (0:08.0).',
  ]);
  assert.equal(await hear(session, agent), '', 'once for a state of a version');

  // The next version: what the one before had already is not told again, what is new is.
  await f.save('Opening', 'v2', cut(['net', 2, 4], ['loud', 1, 4], ['quiet', 1, 4], ['talk', 1, 5, { sound_in: 1, sound_out: 5 }], ['loud', 2, 4], ['boat', 12, 15]));
  assert.deepEqual(await lines(), [`- Shown twice: 12 to 13 s of ${C.boat} in shot 6 (0:14.0) and ${say('Market', 'Market', '0:04.0')}.`]);
  await f.save('Opening', 'v3', cut(['net', 2, 4], ['loud', 1, 4], ['quiet', 1, 4], ['talk', 1, 5, { sound_in: 1, sound_out: 5 }], ['loud', 2, 4], ['rope', 20, 22]));
  assert.deepEqual(await lines(), [], 'nothing new, nothing said');
  // Asked for a version, all of it is said; more than two of one kind are counted, with where they all are.
  const v4 = await f.save('Opening', 'v4', cut(['net', 2, 4], ['loud', 1, 4], ['quiet', 1, 4], ['talk', 1, 5, { sound_in: 1, sound_out: 5 }], ['loud', 2, 4], ['boat', 12, 15], ['rope', 1, 2]));
  const all = (await faults({ version: v4 }, agent)).text;
  assert.match(all, new RegExp(`Shown twice: .*; and 2 more: cut0://continuity/${f.project}\\?version=${v4}\\.`));
  assert.match(all, /The sound changes at a cut: /);
  ok(await request(`${d.api}/api/read?uri=${encodeURIComponent(`cut0://continuity/${f.project}?version=${v4}`)}`, { headers: bearer(agent) }));

  // With speech shared, where a word is cut; the words themselves are not repeated.
  ok(await ownerPost(d, 'setting', { project: f.project, name: 'share.speech', value: true }));
  const told = (await faults({ version: v4 }, agent)).text;
  assert.match(told, /- Cut inside a spoken word: the end of shot 4 \(0:12\.0\)\./);
  assert.doesNotMatch(told, /should|left out here/);
});

test('one clip again within a few shots is said, as a thing to know: not a cutaway over a take that ran on, not the clip a cut is built on, not one far off', async () => {
  const f = await film(['Opening']);
  const back = async (version, ...list) => {
    const c = await f.board('continuity', `&version=${await f.save('Opening', version, cut(...list))}`);
    return c.findings.filter((x) => x.check === 'adjacent_same_moment').map((x) => [x.severity, ...x.ranges.map((y) => y.shot)]);
  };
  assert.deepEqual(await back('v1', ['boat', 1, 3], ['gull', 1, 3], ['boat', 20, 22], ['net', 1, 3]), [['info', 1, 3]]);
  assert.deepEqual(await back('v2', ['boat', 1, 3], ['gull', 1, 3], ['net', 1, 3], ['small', 20, 22]), [['info', 1, 4]], 'a copy is the same clip');
  assert.deepEqual(await back('v3', ['boat', 1, 3], ['gull', 1, 3], ['net', 1, 3], ['lamp', 1, 3], ['boat', 20, 22]), [], 'three shots later');
  assert.deepEqual(await back('v4', ['boat', 1, 3], ['gull', 1, 3], ['boat', 5, 7]), [], 'the gull over a take that ran on');
  assert.deepEqual(await back('v5', ['boat', 1, 3], ['gull', 1, 3], ['boat', 9, 11], ['net', 1, 3], ['boat', 15, 17], ['rope', 1, 3], ['boat', 25, 27]), [], 'the cut is built on it');
  // A shot cut0 does not know counts as one between.
  assert.deepEqual(await back('v6', ['boat', 1, 3], ['gone', 1, 1.5], ['boat', 20, 22]), [['info', 1, 3]]);
  const agent = /Bearer (\S+?)"/.exec(ok(await ownerPost(d, 'connect', { project: f.project })).connect.line)[1];
  const text = (await faults({ version: f.version('Opening', 'v1').branch }, agent)).text;
  assert.match(text, /- The same clip again within a few shots: shot 1 \(0:00\.0\) and shot 3 \(0:04\.0\)\./);
});

// ---------- what is meant ----------

test('a moment that comes back on purpose is quiet: in a stretch its file lists as meant, kept in both its places, or in versions with the verdict keep; saved again as something else, it is said again', async () => {
  const f = await film(['Opening', 'Market']);
  const at = async (branch) => {
    const c = await f.board('continuity', branch ? `&version=${branch}` : '');
    assert.equal(c.counts.duplicate_footage, c.findings.filter((x) => x.check === 'duplicate_footage').length);
    assert.equal(c.counts.duplicate_footage, c.plain_findings.filter((x) => x.kind === 'duplicate_footage').length);
    assert.equal(c.counts.duplicate_footage, c.duplicate_footage.filter((x) => !x.meant).length);
    return c.duplicate_footage.map((x) => x.meant?.by ?? null);
  };
  const shots = cut(['boat', 1, 4], ['gull', 1, 3], ['boat', 1, 4], ['net', 5, 8]);
  const v1 = await f.save('Opening', 'v1', shots);
  assert.deepEqual(await at(v1), [null]);
  // Never as an error, and never that it is wrong.
  const [said] = (await f.board('continuity', `&version=${v1}`)).findings;
  assert.deepEqual([said.severity, said.message.endsWith('is shown twice in the same scene.')], ['warning', true]);
  const agent = /Bearer (\S+?)"/.exec(ok(await ownerPost(d, 'connect', { project: f.project })).connect.line)[1];
  assert.match((await faults({ version: v1 }, agent)).text, /- Shown twice: 1 to 4 s of /);

  // The version's own word: the third shot lies from 5 to 8 s, and the stretch is told in round numbers.
  const v2 = await f.save('Opening', 'v2', shots, { meant: [{ from_s: 4.9, to_s: 7.8, what: 'the boat again, as a refrain' }] });
  assert.deepEqual(await at(v2), ['version']);
  assert.match((await faults({ version: v2 }, agent)).text, /- Shown twice in a stretch its file says is meant: 1 moment\./);
  // The shot beside such a stretch is not in it.
  assert.deepEqual(await at(await f.save('Opening', 'v3', shots, { meant: [{ from_s: 3, to_s: 5.2, what: 'the gull' }] })), [null]);

  // The owner's: the shot kept in each of the two parts that show it.
  const v4 = await f.save('Opening', 'v4', cut(['boat', 1, 4], ['gull', 1, 3]));
  const m1 = await f.save('Market', 'v1', cut(['net', 1, 3], ['boat', 2, 5]));
  assert.deepEqual(await at(v4), [null]);
  // A stretch they keep with no version named says nothing of where it may come back.
  ok(await ownerPost(d, 'keep', { project: f.project, asset: C.lamp, in: 1, out: 3 }));
  assert.deepEqual(await at(v4), [null]);
  ok(await ownerPost(d, 'keep', { project: f.project, version: v4, shot: 1 }));
  assert.deepEqual(await at(v4), [null], 'kept in one of them: it has to stay there, and may come back too much');
  ok(await ownerPost(d, 'keep', { project: f.project, version: m1, shot: 2, scene: f.S.Market }));
  assert.deepEqual(await at(v4), ['owner']);
  assert.deepEqual(await at(null), ['owner']);
  assert.equal((await faults({ version: v4 }, agent)).text.includes('Shown twice'), false);

  // The verdict keep on a version that shows a moment twice by itself; saved again, the verdict is of what it was.
  const v5 = await f.save('Opening', 'v5', cut(['lamp', 1, 4], ['gull', 5, 8], ['lamp', 1, 4]));
  assert.deepEqual(await at(v5), [null]);
  ok(await ownerPost(d, 'verdict', { project: f.project, target: v5, verdict: 'keep' }));
  assert.deepEqual(await at(v5), ['owner']);
  await f.save('Opening', 'v5', cut(['lamp', 1, 4], ['gull', 5, 8], ['lamp', 2, 5]));
  assert.deepEqual(await at(v5), [null]);
});

test('a shot kept by its clip and its seconds, of no version and no part, takes no check of the film away', async () => {
  const f = await film(['Opening', 'Market']);
  ok(await ownerPost(d, 'keep', { project: f.project, asset: C.lamp, in: 1, out: 3 }));
  ok(await ownerPost(d, 'keep', { project: f.project, asset: C.boat, in: 10, out: 13 }));
  await f.save('Opening', 'v1', cut(['gull', 1, 3], ['boat', 10, 13]));
  const id = await f.save('Market', 'v1', cut(['boat', 10, 13], ['net', 1, 3]));
  assert.deepEqual(plain((await f.twice()).continuity), [['boat', 10, 13, 'Opening', 'Market']], 'to keep it is not to want it twice');
  const agent = /Bearer (\S+?)"/.exec(ok(await ownerPost(d, 'connect', { project: f.project })).connect.line)[1];
  assert.match(ok(await tool(d, agent, 'version_faults', { session: 'kept', version: id })).text, /^- Shown twice: 10 to 13 s of /m);
});

test('a moment shown five times is one finding with its five places, in every read; shown once more in the next version, it is new', async () => {
  const f = await film(['Opening', 'Market']);
  const list = [['boat', 1, 4], ['gull', 1, 3], ['boat', 1, 4], ['net', 1, 3], ['lamp', 1, 3], ['rope', 1, 3], ['boat', 1, 4]];
  await f.save('Market', 'v1', cut(['boat', 1, 4], ['net', 20, 22], ['quiet', 1, 2], ['boat', 1, 4]));
  const v1 = await f.save('Opening', 'v1', cut(...list));
  const c = await f.board('continuity', `&version=${v1}`);
  assert.deepEqual(c.duplicate_footage.map((x) => [x.times, x.occurrences.map((o) => [o.scene_name, o.shot])]), [[5, [['Opening', 1], ['Opening', 3], ['Opening', 7], ['Market', 1], ['Market', 4]]]]);
  assert.deepEqual([c.counts.duplicate_footage, c.findings.filter((x) => x.check === 'duplicate_footage').length], [1, 1]);
  assert.equal(c.plain_findings.find((x) => x.kind === 'duplicate_footage').sentence, 'The same shot appears 5 times, at 0:00, 0:05, 0:14 and 0:00 of Market, and 1 more.');
  assert.deepEqual((await f.board('ledger', '&view=duplicates')).duplicate_uses.map((x) => [x.times, x.occurrences.length]), [[5, 5]]);
  const agent = /Bearer (\S+?)"/.exec(ok(await ownerPost(d, 'connect', { project: f.project })).connect.line)[1];
  const session = 'five';
  await hear(session, agent);
  await f.save('Opening', 'v2', cut(...list, ['talk', 1, 3]));
  assert.doesNotMatch(await hear(session, agent), /Shown/);
  await f.save('Opening', 'v3', cut(...list, ['talk', 1, 3], ['boat', 1, 4]));
  assert.match(await hear(session, agent), /- Shown twice: 1 to 4 s of a0000000000000001 in shot 1 \(0:00\.0\), shot 3 \(0:05\.0\), shot 7 \(0:14\.0\), shot 9 \(0:19\.0\) and 2 more places\./);
});

test('one clip in four shots of other lengths is one finding with its four places, in every read, and two stretches of it that no shot joins are two', async () => {
  const f = await film(['Opening', 'Market']);
  await f.pick('Opening', await f.save('Opening', 'v1', cut(['boat', 1, 4], ['gull', 1, 3], ['boat', 1, 3], ['net', 1, 3], ['talk', 20, 22], ['rope', 1, 3], ['talk', 20, 23], ['net', 11, 12], ['talk', 1, 3])));
  await f.pick('Market', await f.save('Market', 'v1', cut(['small', 2, 6], ['lamp', 1, 3], ['boat', 5, 7], ['quiet', 1, 3], ['talk', 2, 4])));
  const { continuity, ledger } = await f.twice();
  assert.deepEqual(plain(continuity).map((x) => x.slice(1)), [[1, 6, 'Opening', 'Opening', 'Market', 'Market'], [2, 3, 'Opening', 'Market'], [20, 22, 'Opening', 'Opening']]);
  assert.deepEqual(ledger.map((x) => x.slice(1)), continuity.map((x) => x.slice(1)));
  const page = await f.board('findings', '&check=duplicate_footage');
  assert.deepEqual([page.total, page.findings[0].detail.times, page.findings[0].ranges.map((r) => r.film_in_s)], [3, 4, [0, 5, 19, 25]]);
});

test('a finding the owner says is fine as it is stays away, his reads and an agent\'s alike, until it changes; he can take it back', async () => {
  const f = await film(['Opening', 'Market']);
  f.hear('loud', Array(400).fill(-10));
  f.hear('quiet', Array(400).fill(-40));
  const opening = [['boat', 1, 4], ['gull', 1, 3], ['loud', 1, 3], ['quiet', 1, 3]];
  const save = async (part, version, ...list) => { const b = await f.save(part, version, cut(...list)); await f.pick(part, b); return b; };
  await save('Opening', 'v1', ...opening);
  await save('Market', 'v1', ['net', 1, 3], ['boat', 1, 3]);
  const now = async () => { const r = await f.board('findings'); const n = Object.fromEntries(r.checks); return [n.duplicate_footage, n.join_level_jump, r.fine]; };
  const listed = async (check) => (await f.board('findings', `&check=${check}`)).findings;
  const says = async (x, more = {}) => ownerPost(d, 'finding_fine', { project: f.project, check: x.check, mark: x.mark, ...more });
  assert.deepEqual(await now(), [1, 1, 0]);

  const [twice] = await listed('duplicate_footage');
  ok(await says(twice));
  assert.deepEqual(await now(), [0, 1, 1]);
  const [fine] = await listed('fine');
  assert.deepEqual([fine.check, fine.ranges.map((r) => r.scene_name)], ['duplicate_footage', ['Opening', 'Market']]);
  const c = await f.board('continuity');
  assert.deepEqual([c.counts.duplicate_footage, c.counts.fine, c.findings.some((x) => x.check === 'duplicate_footage'), c.duplicate_footage[0].meant], [0, 1, false, { by: 'owner' }]);
  const agent = /Bearer (\S+?)"/.exec(ok(await ownerPost(d, 'connect', { project: f.project })).connect.line)[1];
  assert.equal(ok(await request(`${d.api}/api/read?uri=${encodeURIComponent(`cut0://continuity/${f.project}`)}`, { headers: bearer(agent) })).counts.duplicate_footage, 0);
  // Said twice, or of a finding that is not there: nothing is written.
  assert.equal((await says(twice)).status, 409);
  assert.equal((await says({ check: 'duplicate_footage', mark: '0'.repeat(16) })).status, 409);

  // The same in a later version, and with less of it: still fine, at the save too.
  const v2 = await save('Opening', 'v2', ['lamp', 1, 3], ...opening);
  assert.deepEqual(await now(), [0, 1, 1]);
  assert.doesNotMatch((await faults({ version: v2 }, agent)).text, /Shown twice/);
  await save('Market', 'v2', ['net', 1, 3], ['boat', 1, 2.5]);
  assert.deepEqual(await now(), [0, 1, 1]);
  // More of it, and once more in the same part: it is there again.
  await save('Market', 'v3', ['net', 1, 3], ['boat', 1, 4]);
  assert.deepEqual(await now(), [1, 1, 0]);
  await save('Market', 'v4', ['net', 1, 3], ['boat', 1, 3], ['gull', 5, 7], ['boat', 1, 3]);
  assert.deepEqual(await now(), [1, 1, 0]);
  await save('Market', 'v5', ['net', 1, 3], ['boat', 1, 3]);
  assert.deepEqual(await now(), [0, 1, 1]);

  // A jump in level: fine as it is, and not once it is larger.
  ok(await says((await listed('join_level_jump'))[0]));
  assert.deepEqual([await now(), (await f.board('continuity')).loudness_jumps.length], [[0, 0, 2], 0]);
  f.hear('quiet', Array(400).fill(-46));
  assert.deepEqual(await now(), [0, 1, 1]);

  // Taken back.
  ok(await says((await listed('fine'))[0], { fine: false }));
  assert.deepEqual(await now(), [1, 1, 0]);
  // Written as an owner's event an older cut0 knows the kind of and reads past: it still starts on this log.
  const wrote = d.store.db.prepare("SELECT kind, class, payload FROM events WHERE payload LIKE '%\"mark\"%' AND actor_type = 'owner' ORDER BY id").all().map((e) => ({ ...e, payload: JSON.parse(e.payload) }));
  assert.deepEqual(wrote.map((e) => [e.kind, e.class, e.payload.source, e.payload.check, e.payload.fine]), [['connector', 'N', 'finding-fine', 'duplicate_footage', undefined], ['connector', 'N', 'finding-fine', 'join_level_jump', undefined], ['connector', 'N', 'finding-fine', 'duplicate_footage', false]]);
  assert.deepEqual(d.store.rebuildViews().changed, []);
});

test('the same words in two clips are asked about at the save, once, and are no finding; not where speech is not shared, and not where the owner kept both', async () => {
  const f = await film(['Opening', 'Market']);
  const says = (name, from, text) => {
    const words = text.split(' ').map((w, i) => [from + i / 2, from + i / 2 + 0.4, w]);
    const run = d.store.startRun(extractorActor('speech', 'test', '1'), f.project, { asset: C[name], params: {} });
    d.store.observe(run, [{ name: 'speech.text', about: { asset: C[name], in: String(from), out: String(words.at(-1)[1]) }, value: { text, words } }]);
  };
  says('talk', 2, 'Well, we took the long road over the hill.');
  says('lamp', 10, 'So we took the long road, over a bridge');
  says('rope', 5, 'and the long road was closed');
  const agent = /Bearer (\S+?)"/.exec(ok(await ownerPost(d, 'connect', { project: f.project })).connect.line)[1];
  const session = 'takes';
  await hear(session, agent);
  const m1 = await f.save('Market', 'v1', cut(['net', 1, 3], ['lamp', 10, 15]));
  await hear(session, agent);
  const told = async (id) => (await faults({ version: id }, agent)).text.split('\n').filter((x) => /same words/.test(x));
  const one = await f.save('Opening', 'v1', cut(['talk', 2, 7], ['rope', 5, 8]));
  assert.deepEqual(await told(one), [], 'what is said is not shared with agents');
  ok(await ownerPost(d, 'setting', { project: f.project, name: 'share.speech', value: true }));
  const line = (n, at) => `- To look at, the same words in two clips, which may be two takes of one moment: shot ${n} (${at}) and part ${f.S.Market}, named "Market" (0:02.0).`;
  assert.deepEqual(await told(one), [line(1, '0:00.0')], 'three words in a row are no more than a saying');
  const c = await f.board('continuity', `&version=${one}`);
  assert.deepEqual([c.same_words, c.findings.filter((x) => /words/.test(x.message)).length], [undefined, 0], 'a question is no finding');
  // New in the version that brings it in, and not told again by the next.
  await hear(session, agent);
  await f.save('Opening', 'v2', cut(['gull', 1, 3], ['net', 10, 12]));
  await hear(session, agent);
  await f.save('Opening', 'v3', cut(['gull', 1, 3], ['net', 10, 12], ['talk', 2, 7]));
  assert.match(await hear(session, agent), /- To look at, the same words in two clips/);
  const v4 = await f.save('Opening', 'v4', cut(['gull', 1, 4], ['net', 10, 12], ['talk', 2, 7]));
  assert.doesNotMatch(await hear(session, agent), /same words/);
  // The part of the sentence that is cut away is not said.
  assert.deepEqual(await told(await f.save('Opening', 'v5', cut(['talk', 2, 4]))), []);
  ok(await ownerPost(d, 'keep', { project: f.project, version: m1, shot: 2, scene: f.S.Market }));
  ok(await ownerPost(d, 'keep', { project: f.project, version: v4, shot: 3, scene: f.S.Opening }));
  assert.deepEqual(await told(v4), []);
});
