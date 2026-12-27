// Two made-up films with the owner's rules in them, on a real test daemon (its own store, engine and
// owner action), for the Techniques view's sections of rules: as many rules and suggestions as a
// test asks for, a rule of 200 letters, a quote of 400, rules broken by no shot, by one and by
// thirty. The pictures and the techniques come from the stand-in (techniques-made.mjs), which passes
// the reads and the owner action of the rules on to this daemon. Every word and clip is made up.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { startTestDaemon, ownerPost, boardGet, mint, tool, tmpDir } from './helpers.mjs';
import { DAEMON, extractorActor } from '../src/store.mjs';
import { madeTechniques, serveTechniques } from './techniques-made.mjs';

export const FILM = 'film';
export const OTHER = 'other';
export const LONG_RULE = 'Every part opens on the place before it shows a face, and stays on it long enough to read the light, the weather and the water, so that whoever is watching knows where we are and what time of day it is';
export const LONG_QUOTE = 'I keep saying this and it keeps coming back: when the drone goes up over the lake I do not want to sit there for ages, it is pretty but nothing happens, I get it after a few seconds and then I am bored, so cut it, cut all of them, show me the lake once and then go back to the people, because the people are the whole point of this trip and I do not want to lose them behind a lot of nice water shots again';
// Rules of the kind a person says over a cut. Nothing here measures most of them.
const SAID = ['End every part on water', 'Never the same song twice', 'Let the ferry horn be heard', 'No brass songs', 'Keep the jokes in', 'Start on a quiet shot', 'Faces in soft light', 'No text on the pictures',
  'One view of a place, then people', 'The dog is in every part', 'Leave room after a laugh', 'Cut on the step, not after it', 'No slow motion in the market', 'Keep the wind in the sound', 'Night stays dark',
  'Never open on the drone', 'Maps only when we move', 'Let the song end', 'No crossfades', 'Show the food before the faces', 'Hold on the last look', 'The road is always left to right', 'No filters', 'Keep their names out',
  'Rain is allowed to be grey', 'One joke a part', 'No music under the speech', 'Do not cut a wave', 'Let the train pass', 'Keep the shaky one by the bridge'];
const SUGGESTED = [['shot.length', { min: 0.8 }, 'those tiny cuts make me dizzy', 'the last opening was sent back for it'], ['motion.held', { max: 0 }, 'no frozen frames please', null], ['loudness.integrated', { target: -14 }, 'it is too quiet on my phone', 'two exports measured under -18'],
  ['person.run', { max: 4 }, 'the others want to be seen too', 'the market has one face six times running'], ['shot.length', { min: 1.2 }, 'let me see what it is first', null], ['export.duration', { max: 240 }, 'four minutes and not a second more', 'the last cut ran to 4:40'],
  ['shot.length', { max: 6 }, 'six seconds is the most I can take', null], ['scenery.reveal', { max: 2 }, 'two views of the lake is enough', 'the lake part shows it five times']];

const owned = async (d, what, body) => { const r = await ownerPost(d, what, body); assert.equal(r.status, 201, r.text); return r.json; };
export const rulesOf = async (d, project = FILM) => (await boardGet(d, `/api/board/rules?project=${project}`)).json;

// A daemon with both films. `rules` standing, about a third of them reaching all his work;
// `suggested` waiting; `broken` says whether one rule is broken by thirty shots and one by a single one.
// `picked`: the first Opening is in the film by his pick, so the newer one, which breaks a rule, is not.
// `did`: he kept, asked back, locked and picked there as well, and one suggestion rests on that.
// `saved`: a part followed from a folder, whose version he picked and whose file was saved again after:
// the film plays its shots of 8 and 9 seconds, the file one of 1 and one of 10.
export async function madeRules(name, opts = {}) {
  const data = madeTechniques({ labelled: true });
  const d = await startTestDaemon(name, { claudeProjects: tmpDir(`${name}-chats`), ...(opts.saved ? { workFolders: false, workFoldersSettleMs: 0 } : {}) });
  // A film that could not be made closes its cut0, or the test file would never end.
  try { return await makeOn(d, data, name, opts); } catch (e) { await d.stop(); throw e; }
}
async function makeOn(d, data, name, { rules = 3, suggested = 1, longest = false, picked = false, saved = false, did = false } = {}) {
  const lane = await mint(d, 'lane-made-up', ['read', 'propose']);
  const probe = extractorActor('probe', 'ffprobe', 'test');
  const clips = data.clips.filter((c, i) => c.type === 'video' && c.duration > 14 && i % 8 !== 4).slice(0, 48);
  for (const [p, title] of [[FILM, 'A made-up trip'], [OTHER, 'The orchard']]) {
    d.store.createProject(DAEMON, { id: p, title });
    for (const c of clips) d.store.recordAsset(probe, p, { id: c.id, path: `/made/${p}/${c.file_name}`, type: 'video', probe: { duration: c.duration, width: c.width, height: c.height, fps: 30, rate: '30', audio: 'aac' } });
  }
  const parts = ['Opening', 'Arrival', 'The lake', 'Night'];
  for (const part of parts) await owned(d, 'scene', { project: FILM, action: 'add', name: part });
  await owned(d, 'scene', { project: OTHER, action: 'add', name: 'Gate' });
  const kids = async (p) => (await boardGet(d, `/api/board/story?project=${p}`)).json.film.children.map((c) => c.id);
  const at = Object.fromEntries((await kids(FILM)).map((id, i) => [parts[i], id]));
  const [gate] = await kids(OTHER);
  let k = 0;
  const version = async (project, scene, label, lengths) => {
    const ranges = lengths.map((s) => { const c = clips[k++ % clips.length]; return { asset: c.id, in: 1 + (k % 4), out: 1 + (k % 4) + s }; });
    const r = await tool(d, lane, 'propose', { project, branches: [{ scene, label, rationale: `made up to hold ${label} longer`, ranges }] });
    assert.equal(r.status, 201, r.text);
    return r.json.records.branches[0];
  };
  const v = {};
  v.o3 = await version(FILM, at.Opening, 'Opening, first light', [4, 2.5, 3]);
  v.o4 = await version(FILM, at.Opening, 'Opening, on the ferry', [2, 8, 3, 2.5]);
  v.a = await version(FILM, at.Arrival, 'Arrival, quick', [1.5, 2, 2.5, 3, 1]);
  v.l = await version(FILM, at['The lake'], 'The lake, long', [...Array.from({ length: 29 }, (_, i) => 4.2 + (i % 5) * 0.4), 1.5, 2]);
  v.n = await version(FILM, at.Night, 'Night, held', [3, 2.5, 5.9]);
  v.g = await version(OTHER, gate, 'Gate, slow', [8.5, 1]);
  if (picked) await owned(d, 'story_pick', { project: FILM, choice: `versions:${at.Opening}`, option: v.o3 });
  if (saved) {
    await owned(d, 'scene', { project: FILM, action: 'add', name: 'Market' });
    const folder = path.join(tmpDir(`${name}-work`), 'versions');
    fs.mkdirSync(folder);
    const save = async (file, lengths) => {
      let from = 0;
      const shots = lengths.map((s, i) => { const x = { num: String(i + 1), rec: [from, from + s * 30], media: clips[i * 3 + lengths[0]].file_name, in: 2, out: 2 + s, what: 'made up', why: 'made up' }; from = x.rec[1]; return x; });
      fs.writeFileSync(path.join(folder, `${file}.json`), JSON.stringify({ fps: 30, shots }));
      d.workFolders.tick(); await d.workFolders.idle(); d.workFolders.tick();
    };
    await owned(d, 'work_folder', { project: FILM, folder, on: true });
    await save('market-v6', [2, 3]);
    await save('market-v7', [8, 9]);
    v.m = d.workFolders.status().versions.find((x) => x.file === 'market-v7.json').branch;
    await owned(d, 'story_pick', { project: FILM, choice: `versions:${d.store.getBranch(v.m).scene}`, option: v.m });
    await save('market-v7', [1, 10]);
  }

  // The rules, oldest first. Two of them a detector measures: broken by one shot, by thirty.
  const write = (text, level) => owned(d, 'rule', { project: FILM, text, level });
  const list = [];
  for (let i = 0; i < rules - Math.min(rules, 3); i++) list.push([i < SAID.length - 2 ? SAID[i + 2] : `${SAID[i % SAID.length]}, ${['also at night', 'in every film', 'when it rains'][i % 3]}`, i % 3 === 0 ? 'person' : 'work']);
  if (longest && list.length) list.splice(-1, 1, [LONG_RULE, 'work']);
  if (rules > 2) list.push([SAID[0], 'person']);
  if (rules > 1) list.push([rules > 9 ? 'No shot longer than 4 s' : 'Leave room after a laugh', 'work']);
  if (rules > 0) list.push(['No shot longer than 7 s', rules > 2 ? 'person' : 'work']);
  for (const [text, level] of list) await write(text, level);

  // What waits: an agent with a role, quoting words of his that are on record.
  d.store.joinRole({ role: 'Pacing', lane: 'lane-made-up', source: 'mint', title: 'made up' });
  const offer = async (measure, condition, quote, why) => {
    await owned(d, 'words', { project: FILM, text: quote });
    const r = await tool(d, lane, 'propose', { project: FILM, check_proposals: [{ measure, ...condition, quote, said: 'his notes', ...(why ? { why } : {}) }] });
    assert.equal(r.status, 201, r.text);
    return r.json.records.check_proposals[0];
  };
  const y = [];
  if (suggested > 0) y.push(await offer('shot.length', { max: 5 }, longest ? LONG_QUOTE : 'it is pretty but nothing happens, I get it after a few seconds', 'three lake shots were cut back this week'));
  for (const s of SUGGESTED.slice(0, Math.max(0, suggested - 1))) y.push(await offer(...s));
  const acts = {};
  if (did) {
    const act = async (what, body) => (await owned(d, what, { project: FILM, ...body })).ref;
    acts.kept = [];
    for (const [version_, shot] of [[v.l, 5], [v.l, 10], [v.o3, 1], [v.n, 3]]) acts.kept.push(await act('keep', { version: version_, shot }));
    acts.back = await act('ask_agent', { shot_back: { version: v.o4, from: v.o3, shot: 3 } });
    acts.picked = await act('story_pick', { choice: `versions:${at.Opening}`, option: v.o3, rejected: [{ option: v.o4 }] });
    acts.locked = await act('lock', { version: v.n });
  }
  // A suggestion that rests on acts of his, with words of his or none.
  const from = async (measure, condition, ids, { why, quote } = {}) => {
    if (quote) await owned(d, 'words', { project: FILM, text: quote });
    const r = await tool(d, lane, 'propose', { project: FILM, check_proposals: [{ measure, ...condition, acts: ids, ...(quote ? { quote, said: 'his notes' } : {}), ...(why ? { why } : {}) }] });
    assert.equal(r.status, 201, r.text);
    return r.json.records.check_proposals[0];
  };
  return { d, data, lane, at, v, y, offer, acts, from, version, close: () => d.stop() };
}

// The page over it: the stand-in with the techniques and the pictures, the rules from the daemon.
export const serveRules = (m, opts = {}) => serveTechniques(m.data, { real: m.d, ...opts });
