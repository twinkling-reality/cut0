// A made-up film in which every kind of record that can be private (class P) holds one private text,
// each with a word of its own that is nowhere else: PRIVATE and the name of the kind.
import fs from 'node:fs';
import path from 'node:path';
import { makeMedia, mint, ownerPost, tool } from './helpers.mjs';
import { contentId } from '../src/media.mjs';
import { keepHeard } from '../src/claude-code/heard.mjs';
import { DAEMON, extractorActor } from '../src/store.mjs';
import { EDIT_TABLE_COLUMNS } from '../src/edit-table.mjs';
import { keepAsBefore } from '../src/as-before-told.mjs';
import { asBefore } from '../src/kit/as-before.mjs';
import { saveProjectFormat } from '../src/work-folders/project-format.mjs';

export const PRIVATE = /quokka[a-z]+/gi;

// twin: the same film with other things said: every private text ends in other words, and every private
// choice goes the other way. Nothing an agent may not see should tell the two apart.
// faces: two people are seen in it, one in each clip, and the name is said of the face of one of them.
// film, title, mark, lanes: what the film is called, the word its texts begin with, and what the names of its
// lanes begin with, so that one cut0 can hold two of them. beside: the film next to it, null for none.
// open: the same texts with nothing private about them. softly: the word that all of them end in.
// cuts: two cuts of it were sent, whose lists have the part with the private name, and things were said of them there.
export async function makePrivateFilm(d, dir, { twin = false, faces = false, film = 'film', title = 'The film', mark = 'quokka', lanes = '', beside = 'other', open = false, identity = 'harbour', softly = 'softly', cuts = false } = {}) {
  const { store } = d;
  const word = (kind) => `${mark}${kind}`;
  const P = { class: open ? 'D' : 'P' };
  const media = await makeMedia(path.join(dir, 'media'), ['clip30.mp4', 'clip25.mov', 'tone.wav']);
  const [a, b, song] = await Promise.all(['clip30.mp4', 'clip25.mov', 'tone.wav'].map(async (n) => (await contentId(media[n])).id));
  const probe = extractorActor('probe', 'ffprobe', 'test');
  for (const p of [film, beside].filter(Boolean)) {
    store.createProject(DAEMON, { id: p, title: p === film ? title : 'Another film' });
    store.recordAsset(probe, p, { id: a, path: media['clip30.mp4'], type: 'video', probe: { duration: 4, rate: '30', width: 320, height: 180, sound: true } });
  }
  store.recordAsset(probe, film, { id: b, path: media['clip25.mov'], type: 'video', probe: { duration: 3, rate: '25', width: 320, height: 180, sound: true } });
  store.recordAsset(probe, film, { id: song, path: media['tone.wav'], type: 'audio', probe: { duration: 10, sound: true } });
  const range = (id, from, to) => `cut0://range/${id}/${from}-${to}`;

  const kinds = new Set();
  const say = (kind) => { kinds.add(word(kind)); return `${word(kind)} ${twin ? 'not a word of it' : `said ${softly}`}`; };
  const either = (one, other) => (twin ? other : one);
  const own = async (op, body) => {
    const r = await ownerPost(d, op, { project: film, ...body });
    if (r.status !== 201) throw new Error(`${op}: ${r.status} ${r.text}`);
    return r.json;
  };
  // What share.speech opens: what is said in the footage and nothing else. share.private opens the rest.
  // An ask to one lane reaches that lane alone, and an option's note only the lane that wrote it until
  // the owner picks.
  const ofSpeech = new Set(['speech'].map(word));
  const toOneLane = new Set(['asklane', 'askwhy', 'askback', 'optionnote'].map(word));
  const maker = await mint(d, `${lanes}maker`);
  const made = async (name, args, token = maker) => {
    const r = await tool(d, token, name, args);
    if (r.status > 201) throw new Error(`${name}: ${r.status} ${r.text}`);
    return r.json;
  };
  // Chats connected to the film before anything was decided, as the owner's Settings connect them, whose
  // programs have heard cut0 once: all that follows is news to them.
  const chats = [];
  for (const lane of [`${lanes}chat`, `${lanes}capped-chat`]) {
    const token = /Bearer (\S+?)"/.exec((await own('connect', { lane })).connect.line)[1];
    chats.push(token);
    await made('turn_news', { heard: (await made('session_brief', { session: 'zero' }, token)).heard }, token);
  }

  // What people say, and what was read of the film's library.
  const runs = ['1', '2'].map((version) => {
    const run = store.startRun(extractorActor('speech', 'SpeechAnalyzer', version), film, { asset: a, params: { muted: [], held: [] } });
    store.observe(run, [{ name: 'speech.text', ...P, about: { asset: a, in: '1', out: '2' }, value: { text: say('speech'), speaker: 'speaker-1', words: [[1, 1.5, word('speech')], [1.5, 2, either(softly, 'loudly')]] }, text: word('speech') }]);
    return run;
  });

  // The parts of the film, and versions of them, made by an agent.
  const scene = async (name, more = {}) => {
    await own('scene', { action: 'add', name, ...more });
    return store.db.prepare('SELECT id FROM scenes WHERE project = ? AND name = ?').get(film, name).id;
  };
  const opening = await scene('Opening');
  const hidden = await scene(say('scene'), P);
  await own('scene', { action: 'role', scene: opening, role: word('role'), ...P }); kinds.add(word('role'));
  await own('scene', { action: 'line', scene: opening, line: say('line'), ...P });
  const branch = (label, more = {}) => made('propose', { project: film, branches: [{ scene: opening, label, rationale: `it opens calmly, as ${label} does`, ranges: [range(a, 0, 2), range(b, 0, 1)], ...more }] }).then((r) => r.records.branches[0]);
  const v1 = await branch('First');
  const v2 = await branch('Second', { ranges: [range(a, 1, 3)], parent: v1 });
  const v3 = await branch('Third', { ranges: [range(b, 0, 2)], parent: v2 });
  const v4 = await branch('Fourth', { ranges: [range(b, 1, 2)] });
  const v5 = await branch('Fifth', { ranges: [range(b, 1, 3)] });
  const vp = await branch(say('version'), { ranges: [either(range(b, 0, 1), range(b, 0, 2))], ...P, direction: word('version') });

  // Two ways to end it, each with the reason of the agent that made it: kept from other agents until the
  // owner picks one.
  const ending = await scene('Ending');
  const reasons = new Set();
  const because = (kind) => { reasons.add(word(kind)); return `${word(kind)} spoken ${twin ? 'quietly' : 'loudly'}`; };
  for (const [n, kind] of [[1, 'reasonone'], [2, 'reasontwo']]) {
    const end = await branch(`Ending ${n}`, { scene: ending, ranges: [range(b, 0, n)], rationale: because(kind), why: because(`${kind}why`) });
    await made('propose', { project: film, scene: ending, steps: [{ do: 'Hold the last shot', why: because(`${kind}step`), check: 'it lands', branch: end }] });
  }

  // The part whose name is private has versions as any other: one is in the film, with a shot they keep,
  // locked as it stands, and the lane that made them says that it works there.
  const inHidden = await branch('Its first', { scene: hidden, ranges: [range(a, 0, 2), range(b, 1, 2)] });
  const second = await branch('Its second', { scene: hidden, ranges: [range(a, 0, 2), range(b, 0, 2)], parent: inHidden });
  await own('keep', { version: inHidden, shot: 2 });
  await own('lock', { version: inHidden });
  await own('precedent', { kind: 'pick', branches: [inHidden, second], pick: inHidden });
  await made('lane_checkpoint', { project: film, scene: hidden, done: 'a first one', next: 'a second one' });

  // What the owner said of them, kept to himself. The versions themselves are not private.
  await own('version_state', { branch: v1, row: say('row'), ...P });
  await own('verdict', { target: v1, verdict: either('cut', 'keep'), note: say('verdict'), ...P });
  await own('version_state', { branch: v2, held: say('held'), held_options: [{ id: 'A', label: word('heldoption'), note: word('heldnote') }, { id: 'B', label: 'the other' }], ...P });
  kinds.add(word('heldoption')); kinds.add(word('heldnote'));
  await own('version_state', { branch: v2, verdict: { status: either('cut', 'keep'), text: say('verdicttwo') }, ...P });
  await own('version_state', { branch: v3, held: 'Which end?', held_options: [{ id: 'A', label: 'one' }, { id: 'B', label: 'two' }] });
  await own('hold_answer', { branch: v3, option: either('A', 'B'), text: say('holdanswer'), ...P });
  for (const [branch, op, kind] of [[v4, 'hold_lift', 'holdlift'], [v5, 'hold_decline', 'holddecline']]) {
    await own('version_state', { branch, held: 'Wait?' });
    await own(op, { branch, text: say(kind), ...P });
  }
  await own('ask_agent', { text: say('ask'), scene: opening, ...P });
  await own('ask_agent', { text: say('asklane'), lane: `${lanes}maker`, ...P });
  await own('ask_agent', { shot_back: { version: v3, from: v2, shot: 1, why: say('askwhy') }, text: say('askback'), ...P });
  await own('precedent', { kind: 'rule', text: say('rule'), ...P });
  const note = await own('precedent', { kind: 'note', scene: opening, text: say('note'), ...P });
  await own('note_reopen', { note: note.ref, reason: say('reopen') });
  await own('precedent', { kind: 'pick', branches: [v1, v2], pick: either(v2, v1), rejected: [{ option: either(v1, v2), reason: say('reject') }], text: say('pick'), ...P });
  await own('precedent', { kind: 'rejection', branches: [v2, v3], rejected: [{ option: either(v3, v2), reason: say('rejecttwo') }], text: say('rejection'), ...P });
  await own('keep', { version: v1, shot: 1, text: say('keep'), ...P });
  await own('lock', { version: v2, text: say('lock'), ...P });
  await own('thread', { action: 'add', name: say('thread'), purpose: say('threadpurpose'), kind: 'song', spans: [{ scene: opening, line: say('threadline') }], ...P });
  await own('prior_route', { action: 'add', name: say('route'), why: say('routewhy'), pieces: [{ name: say('routepiece'), why: say('piecewhy'), replaced_by: opening }], ...P });
  await own('project_premise', { premise: say('premise'), ...P });
  await own('range_fact', { asset: a, from_s: either(0, 1), to_s: either(2, 3), kind: either('payoff', 'mood'), label: word('factlabel'), note: say('factnote'), value: word('factvalue'), ...P });
  await own('range_fact', { asset: a, from_s: 2, to_s: 3, kind: 'speech', label: word('speechfact'), note: say('speechnote'), ...P }); kinds.add(word('speechfact'));
  for (const k of ['factlabel', 'factvalue', 'person', 'place', 'clip']) kinds.add(word(k));
  if (faces) {
    for (const [asset, long, who] of [[a, 4, 0], [b, 3, 1]]) {
      const run = store.startRun(extractorActor('vision', 'vision', '1'), film, { asset, params: { every_s: 0.5 } });
      const at = Array.from({ length: long * 2 }, (_, i) => i / 2 + 0.25), print = Array.from({ length: 8 }, (_, k) => (k === who ? 1 : 0));
      store.observe(run, [
        { name: 'vision.faces', value: { frames: at.map((t) => ({ t, faces: [{ print, box: [0.1, 0.1, 0.2, 0.2] }] })) } },
        { name: 'vision.frames', value: { frames: at.map((t) => ({ t, people: 1, faces: 1, labels: [['boat', 0.9]] })) } },
      ]);
    }
    // Now, with the faces there: cut0 looks for those of a clip that has none by itself.
    await own('setting', { name: 'vision.faces', value: true });
    await own('setting', { name: 'presence.say', value: true });
  }
  await own('name_person', { person: either('person-1', 'person-2'), name: word('person') });
  await own('name_place', { cell: '37.8,-122.4', name: word('place') });
  await own('asset_label', { asset: a, label: word('clip') });
  await own('words', { text: say('words'), about: range(a, 0, 2), ...P });
  const promise = await own('setup', { range: either(range(a, 0, 1), range(b, 0, 1)), promise: say('setup'), ...P });
  await own('payoff', { range: range(b, 0, 1), setup: promise.ref, text: say('payoff'), ...P });
  await own('link', { from: `cut0://branch/${v1}`, to: 'j-cut', relation: 'uses', note: say('link'), ...P });

  // Private records agents made.
  await made('propose', {
    project: film, scene: opening,
    claims: [{ subject: either(range(a, 0, 1), range(b, 1, 2)), predicate: either('mood', 'place'), value: say('claim'), confidence: 0.5, ...P }, { subject: { scene: opening }, predicate: 'scene.role', value: word('claimrole'), confidence: 0.5, ...P },
      { subject: { scene: opening }, predicate: 'scene.line', value: say('claimline'), confidence: 0.5, ...P }, { subject: 'project', predicate: 'film.premise', value: say('claimpremise'), confidence: 0.5, ...P }],
    decisions: [{ choice: 'opening.song', scene: opening, question: say('question'), options: [{ id: 'A', label: word('option'), note: word('optionnote') }, { id: 'B', label: 'b' }], ...P }],
    steps: [{ do: say('step'), why: say('stepwhy'), check: 'the cut lands', branch: v2, ...P }],
    guides: [{ title: word('guide'), goal: say('guidegoal'), why: say('guidewhy'), subgoals: [{ label: 'cut', steps: [{ do: say('guidestep'), why: 'w', check: 'c' }] }], ...P }],
    facts: [{ asset: either(b, a), from_s: 0, to_s: 1, kind: either('mood', 'payoff'), label: word('lanefact'), confidence: 0.5, ...P }, { asset: b, from_s: 1, to_s: 2, kind: 'speech', label: word('lanespeech'), confidence: 0.5, ...P }],
  });
  for (const k of ['claimrole', 'option', 'optionnote', 'guide', 'lanefact', 'lanespeech']) kinds.add(word(k));

  // Records around them that are never private, so that their addresses have something to show.
  if (!store.getIdentity(identity)) await own('identity', { id: identity, title: 'Harbour' });
  await own('place', { identity });
  await own('batch', { action: 'start', title: 'Two checks', tasks: [{ key: 'a', mode: 'ask', text: 'ready?' }], policy: { auto_go: false } });

  if (cuts) await sendCuts({ store, own, made, chat: chats[0], dir: path.join(dir, `${twin ? 'twin' : film}-lists`), film, media, hidden, ids: { 'clip30.mp4': a, 'clip25.mov': b } });

  // A chat given work in the other film, with a key that is bound to none.
  if (beside) {
    await own('scene', { project: beside, action: 'add', name: 'Elsewhere' });
    await own('assign_work', { project: beside, lane: `${lanes}guest`, scene: store.db.prepare("SELECT id FROM scenes WHERE project = ? AND name = 'Elsewhere'").get(beside).id });
  }

  // What he typed in a chat of the film: its words have a rule of their own (heard.mjs), the name of the
  // private version they are about does not.
  keepHeard(store.db, { key: `made-up:${film}`, project: film, session: 'made-up', time: new Date().toISOString(), text: 'Make the ending longer.' });
  // Names of the owner's own in his Final Cut library.
  const fcp = extractorActor('fcp-library', 'test', '1');
  const seq = `a00000000000000${film === 'film' ? 'f1' : 'e1'}`;
  store.recordAsset(fcp, film, { id: seq.slice(0, 17), path: 'fcp://library/test/project/1', type: 'sequence', probe: { duration: 4, rate: '30' } });
  const read = store.startRun(fcp, film, { asset: seq.slice(0, 17), params: { library: 'test' } });
  const whole = { asset: seq.slice(0, 17), in: null, out: null };
  store.observe(read, [
    { name: 'fcp.sequence', about: whole, value: { project: '1', frame_duration: '1/30', fps: 30, duration: 4 } },
    { name: 'fcp.name', about: whole, value: { name: say('project'), of: 'project', event: say('event') }, text: word('project'), ...P },
    { name: 'fcp.placement', about: { asset: seq.slice(0, 17), in: '0', out: '2' }, value: { item: 'i1', kind: 'clip', lane: 0, connected_to: null, files: [range(a, 0, 2)], sources: [range(a, 0, 2)] } },
    { name: 'fcp.name', about: { asset: seq.slice(0, 17), in: '0', out: '2' }, value: { item: 'i1', name: say('item'), of: 'item' }, text: word('item'), ...P },
  ]);
  return { film, chats, a, b, song, sequence: seq.slice(0, 17), media, runs, kinds, reasons, ofSpeech, toOneLane, own, made, maker, opening, hidden, inHidden, v1, v2, v3, v4, v5, vp };
}

// Two cuts as cut0 kit leaves them, with the lists that are being worked on and a version of the hidden part that was tried.
// In that part they said not to touch a stretch, kept a shot that the second cut has not, and wrote of a third one.
async function sendCuts({ store, own, made, chat, dir, film, media, hidden, ids }) {
  const FPS = 25, at = path.join(dir, 'film');
  const name = store.db.prepare('SELECT name FROM scenes WHERE project = ? AND id = ?').get(film, hidden).name;
  const list = (rows) => {
    let rec = 0;
    const one = ([m, from, to], i) => { const row = { kind: 'pic', row: `V${i + 1}`, media: m, file: media[m], src_in: from, src_out: to, rec_in: rec, rec_out: rec += Math.round((to - from) * FPS), lane: 0, level_db: 0 }; return EDIT_TABLE_COLUMNS.map((k) => row[k] ?? '').join('\t'); };
    return `${[EDIT_TABLE_COLUMNS.join('\t'), ...rows.map(one)].join('\n')}\n`;
  };
  const long = (rows) => rows.reduce((n, [, from, to]) => n + Math.round((to - from) * FPS), 0);
  const write = (parts) => {
    fs.mkdirSync(at, { recursive: true });
    let starts = 0;
    const rows = Object.entries(parts).map(([part, shots]) => { fs.writeFileSync(path.join(at, `${part}.tsv`), list(shots)); starts += long(shots); return { name: part, starts: starts - long(shots), frames: long(shots) }; });
    fs.writeFileSync(path.join(at, 'FILM.tsv'), `${['part\ttable\tstart_f\tframes', ...rows.map((p) => `${p.name}\tfilm/${p.name}.tsv\t${p.starts}\t${p.frames}`)].join('\n')}\n`);
    return rows;
  };
  const send = (cut, day, parts, replies = []) => {
    const rows = write(parts);
    const to = path.join(at, 'sent', cut);
    fs.mkdirSync(to, { recursive: true });
    for (const part of Object.keys(parts)) fs.copyFileSync(path.join(at, `${part}.tsv`), path.join(to, `${part}.tsv`));
    fs.writeFileSync(path.join(to, 'SENT.json'), JSON.stringify({ name: cut, told: `${cut}, as it is.`, date: `2026-01-0${day}T10:00:00.000Z`, fps: FPS, parts: rows, replies }));
    fs.writeFileSync(path.join(at, 'LAST-SENT.txt'), `${cut}\n`);
  };
  const [A, B] = ['clip30.mp4', 'clip25.mov'];
  // Opening is 0 to 3 s of the first cut, the hidden part 3 to 9.
  send('harbour-v1', 1, { Opening: [[A, 0, 2], [B, 0, 1]], [name]: [[A, 0, 2], [B, 1, 2], [A, 2, 3], [B, 0, 2]], Ending: [[B, 0, 2]] });
  saveProjectFormat(store, DAEMON, film, { manifest: 'film/FILM.tsv', parts_dir: 'film', part_tables: 'film/*.tsv', fps: FPS, sent_dir: 'film/sent', last_sent_file: 'film/LAST-SENT.txt', project_root: dir });
  // One after the other: records of one moment are listed in either order.
  for (const v of [{ text: "don't touch it", verdict: 'lock', t: '0:03 to 0:05' }, { text: 'keep that one', verdict: 'yes', t: '0:06.5' }, { text: 'the music is too loud there', verdict: 'reversal', t: '0:04', lets_go: 'sound' }]) await made('relay', { project: film, verdicts: [v] }, chat);
  const note = await own('precedent', { kind: 'note', scope: 'item', origin: 'watch:harbour-v1:7.50', text: 'This shot is too long.' });
  send('harbour-v2', 2, { Opening: [[A, 1, 3]], [name]: [[A, 0, 2], [B, 0, 2]], Ending: [[B, 0, 1], [A, 0, 1]] }, [{ note: note.ref, text: 'It is shorter now.', at_s: 3 }]);
  // What of the second is as it was in the first is kept beside it, as the kit does when it is made, the part with the private name in it.
  const cut = (n) => ({ name: n, movie: null, parts: ['Opening', name, 'Ending'].map((p) => ({ name: p, table: path.join(at, 'sent', n, `${p}.tsv`) })) }); const held = await asBefore({ was: cut('harbour-v1'), now: cut('harbour-v2'), root: dir, fps: FPS });
  held.wrong.push({ of: 'sound', shot: `${name} V1`, at_s: 2.5, to_s: 4, what: 'late', says: `all of it comes later in ${name}` }); keepAsBefore(path.join(at, 'sent', 'harbour-v2'), held, { parts: ['Opening', name, 'Ending'], clipOf: (file) => ids[path.basename(file ?? '')] ?? null });
  await own('precedent', { kind: 'note', scope: 'item', origin: 'watch:harbour-v2:4.50', text: 'Make this shot shorter.' });
  // What is worked on now: the shot is longer again, and the stretch begins later.
  write({ Opening: [[A, 1, 3]], [name]: [[A, 0.5, 2], [B, 0, 2.5]], Ending: [[B, 0, 1], [A, 0, 1]] });
  fs.mkdirSync(path.join(at, 'tries', 'work'), { recursive: true });
  fs.writeFileSync(path.join(at, 'tries', 'calmer.tsv'), list([[A, 0, 3]]));
  fs.writeFileSync(path.join(at, 'tries', 'calmer.json'), JSON.stringify({ part: name, version: 'calmer', line: 'one shot alone' }));
  const begun = path.join(at, 'tries', 'work', 'faster.start.json');
  fs.writeFileSync(begun, JSON.stringify({ part: name, name: 'faster', why: 'three short shots' }));
  fs.utimesSync(begun, new Date(), new Date(Date.now() - 60000));
}
