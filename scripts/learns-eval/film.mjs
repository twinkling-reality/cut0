// The part of learns-film.mjs that reads the film. It runs as a process of its own whose words go nowhere: what it has to say it sends as
// numbers under names that stand in this file, and the one who started it prints nothing else.
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { cloneData } from '../fits-eval/hide.mjs';
import { replay } from './replay.mjs';

const o = JSON.parse(process.env.CUT0_LEARNS_EVAL);
process.on('exit', () => fs.rmSync(o.work, { recursive: true, force: true }));
process.on('disconnect', () => process.exit(1));
const say = (m) => new Promise((ok) => { process.send(m, () => ok()); });
let stage = 'start';
const whereOf = (e) => [...String(e?.stack ?? '').split('\n').slice(1).join('\n').matchAll(/\/((?:src|scripts)\/[\w./-]+\.mjs):(\d+)/g)].slice(0, 4).map((m) => [m[1], Number(m[2])]);
class Stop extends Error { constructor(code) { super(code); this.code = code; } }

// What a way holds for, without the word it goes by.
const kindOf = (sign) => (!sign ? 'all' : sign.word ? 'a word' : sign.key.startsWith('seen ') ? 'a thing seen' : sign.key.startsWith('in ') ? 'a part' : ['face', 'people', 'speech', 'photo', 'opening', 'ending', 'begins', 'ends'].includes(sign.key) ? sign.key : 'other');

async function run() {
  const from = (file) => import(pathToFileURL(path.join(o.code, 'src', file)).href);
  stage = 'code';
  const [{ openStore }, { OWNER, occasionsOf }, by, { inferProjectRoot }] = await Promise.all(['store.mjs', 'learned-seen.mjs', 'learned-ways.mjs', 'sent-films.mjs'].map(from));
  const learned = await from('learned.mjs'); const { offered, waysOf } = by;
  stage = 'copy'; const store = openStore(cloneData(path.join(o.data, 'cut0.db'), path.join(o.work, 'data', 'cut0.db')), { asItIs: true });
  stage = 'film'; const project = o.project ?? store.db.prepare('SELECT project FROM assets a JOIN asset_paths p ON p.asset = a.id GROUP BY project ORDER BY count(*) DESC LIMIT 1').get()?.project ?? store.db.prepare('SELECT id FROM projects LIMIT 1').get()?.id;
  if (!project) throw new Stop('NO_FILM');
  const root = o.root ?? inferProjectRoot(store, project);
  stage = 'read'; const occ = occasionsOf(store, project, { root });
  const { list, cuts } = occ;
  const n = (f) => list.filter(f).length;
  const read = { cuts: cuts.length, cuts_with_shots: cuts.filter((c) => c.shots.length).length, shots_last: cuts.at(-1)?.shots.length ?? 0, said: n((x) => x.how === 'said'), kept_or_thrown_out: n((x) => x.how === 'did'), changed_by_hand: n((x) => x.how === 'changed' && x.by === 'person'), in_final_cut: n((x) => x.how === 'changed' && x.by === 'person' && !!x.kept), another_in_the_cuts: n((x) => x.how === 'changed' && x.by === 'agent'), of_those_after_a_note: n((x) => x.how === 'changed' && x.by === 'agent' && x.answered) };
  stage = 'replay';
  const only = ({ steps: _s, ...x }) => x;
  const mine = (x) => x.by === 'person'; const other = (x) => x.how === 'changed' && x.by === 'agent' && !x.answered;
  // Longer, louder and such by itself; and in or out by itself, where only what is in the shot can be told beforehand.
  const both = (name, of, opt) => [['how', (x) => x.axis !== 'in'], ['in', (x) => x.axis === 'in']].map(([k, is]) => [`${name}_${k}`, only(replay(occ, { ...opt, by, of: (x) => of(x) && is(x) }))]);
  const changes = { list: list.filter(other), cuts };
  const replays = [...both('said_by_person', mine, {}), ...both('said_changes_too', mine, { changed: 'all' }), ...[['how', (x) => x.axis !== 'in'], ['in', (x) => x.axis === 'in']].map(([k, is]) => [`changes_alone_${k}`, only(replay(changes, { changed: 'all', by, of: (x) => other(x) && is(x) }))])];
  stage = 'ways';
  const ways = [['person', waysOf(occ)], ['changes_too', waysOf(occ, { changed: 'all' })]].map(([name, l]) => [name, l.map((w) => ({ axis: w.axis, more: w.dir > 0, of: ['here', 'film', 'song', 'voice', 'sound', 'part'].includes(w.of) ? w.of : 'other', on: kindOf(w.sign), seen: w.seen, against: w.against, offered: offered(w) }))]);
  stage = 'told';
  const t0 = performance.now(); const told = learned.toldBefore(store, project, OWNER); const ms = performance.now() - t0;
  const letters = told.lines.reduce((a, l) => a + l.text.length + 1, 0) + (told.lines.length ? told.head.length + 1 : 0);
  await say({ end: true, read, replays, ways, told: { lines: told.lines.length, letters, asks: told.ask ? 1 : 0, ms: Math.round(ms), rules_gone_against: learned.outgrown(store, project).length } });
  store.close();
}
run().then(() => process.exit(0), async (e) => { await say({ stopped: e instanceof Stop ? e.code : e?.name === 'Refusal' ? 'REFUSED' : 'FAULT', stage, where: whereOf(e) }); process.exit(1); });
